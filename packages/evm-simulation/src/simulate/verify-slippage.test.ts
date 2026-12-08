import {
  type MarketId,
  MarketParams,
  MarketUtils,
  MathLib,
} from "@morpho-org/blue-sdk";
import { blueSupplyCollateral } from "@morpho-org/morpho-sdk";
import {
  blueAbi,
  blueBundlesV1Abi,
  midnightEventsAbi,
  vaultV2Abi,
} from "@morpho-org/morpho-sdk/abis";
import { createMockClient, mockRead } from "@morpho-org/test/mock";
import {
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  ethAddress,
  getAbiItem,
  type Hex,
  parseAbiParameters,
  zeroAddress,
  zeroHash,
} from "viem";
import { mainnet } from "viem/chains";
import { describe, expect, test } from "vitest";
import {
  ConsumerLimitViolationError,
  InvalidSimulationResponseError,
  SlippageCheckUnavailableError,
} from "../errors.js";
import {
  OPERATION_TYPES,
  type OperationType,
  type SlippageQuote,
} from "../limits.js";
import { toSimulationLimits } from "../requirements/limits.js";
import type { RawLog, Transfer } from "../types.js";
import { resolveAssets } from "./backends/resolve-assets.js";
import type { CheckContext } from "./context.js";
import { deriveQuote } from "./derive-quote.js";
import { sharePriceMeasurement } from "./measurement-plan.js";
import type { ParsedOperationLimit } from "./request/parse-request.js";
import {
  planStateReads,
  type SlippageOperationReads,
  type StateValue,
} from "./state/read-state.js";
import { findOperationSlippageFailures } from "./verify-slippage.js";

type ParsedRepayWithdrawLimit = Extract<
  ParsedOperationLimit,
  {
    type:
      | "midnightRepayWithdrawCollateral"
      | "midnightTakeRepayWithdrawCollateral";
  }
>;

const owner: Address = "0x0000000000000000000000000000000000000001";
const vault: Address = "0x0000000000000000000000000000000000000002";
const receiver: Address = "0x0000000000000000000000000000000000000003";
const ctx: CheckContext = {
  chainId: 1,
  mode: "final",
  owner,
  limits: { operations: [] },
  block: {
    chainId: 1,
    stateBlockNumber: 1n,
    stateBlockHash: "0x00",
    stateBlockTimestamp: 1n,
    blockNumber: 2n,
    blockTimestamp: 2n,
  },
};
const limit: ParsedOperationLimit = {
  type: "vaultV2Deposit",
  vault,
  account: receiver,
  quote: { sharesMinted: 100n },
  slippageTolerance: 10_000000000000000n,
};

describe("Midnight direct collateral batches", () => {
  test.each([
    "midnightSupplyCollateralBatch",
    "midnightWithdrawCollateralBatch",
  ] as const)(
    "%s measures every index and one summed token balance",
    (type) => {
      const marketId: Hex = `0x${"11".repeat(32)}`;
      const entries = [
        { collateralIndex: 0n, assets: 10n },
        { collateralIndex: 1n, assets: 20n },
      ] as const;
      const midnightMarket = {
        chainId: 1n,
        midnight: vault,
        loanToken: owner,
        collateralParams: entries.map(() => ({
          token: receiver,
          lltv: 0n,
          liquidationCursor: 0n,
          oracle: zeroAddress,
        })),
        maturity: 2_000_000_000n,
        rcfThreshold: 0n,
        enterGate: zeroAddress,
        liquidatorGate: zeroAddress,
      };
      const operation: ParsedOperationLimit =
        type === "midnightSupplyCollateralBatch"
          ? {
              type,
              marketId,
              quote: { collateralSupplies: entries },
              slippageTolerance: 0n,
            }
          : {
              type,
              marketId,
              receiver,
              quote: { collateralWithdrawals: entries },
              slippageTolerance: 0n,
            };
      const plan = planStateReads({
        owner,
        morpho: zeroAddress,
        midnight: vault,
        operations: [
          {
            limit: operation,
            midnightMarket,
            midnightCollateralTokens: entries.map(({ collateralIndex }) => ({
              collateralIndex,
              token: receiver,
            })),
          },
        ],
      });
      const positions = plan.reads.filter(
        (read) => read.kind === "midnight.collateral",
      );
      const balances = plan.reads.filter(
        (read) => read.kind === "erc20.balance",
      );
      expect(positions).toHaveLength(2);
      expect(balances).toHaveLength(1);
      expect(plan.reads).toHaveLength(3);
      const before = new Map<string, StateValue>(
        plan.reads.map((read) => [read.id, 100n]),
      );
      const after = new Map(before);
      const direction = type === "midnightSupplyCollateralBatch" ? 1n : -1n;
      positions.forEach((read, index) =>
        after.set(read.id, 100n + direction * entries[index]!.assets),
      );
      after.set(balances[0]!.id, 100n - direction * 30n);
      const check = () =>
        verifySlippage({
          ctx,
          operations: plan.operations,
          before,
          after,
          transfers: [],
          logs: [],
          morpho: zeroAddress,
          requestTransactions: [],
        });
      expect(check()[0]?.checkedLimits.quote).toMatchObject(
        type === "midnightSupplyCollateralBatch"
          ? { collateralSupplies: entries }
          : { collateralWithdrawals: entries },
      );
      // Index 1 credits one unit less, or withdraws one unit more, than quoted.
      after.set(
        positions[1]!.id,
        type === "midnightSupplyCollateralBatch" ? 119n : 79n,
      );
      expect(check).toThrow(
        expect.objectContaining({
          field:
            type === "midnightSupplyCollateralBatch"
              ? "collateralSupplies"
              : "collateralWithdrawals",
          entry: { collateralIndex: 1n },
        }),
      );
      after.set(positions[1]!.id, 100n + direction * entries[1]!.assets);
      after.set(balances[0]!.id, 100n - direction * 30n - 1n);
      expect(check).toThrow(ConsumerLimitViolationError);
      if (type === "midnightWithdrawCollateralBatch")
        expect(check).toThrow(
          expect.objectContaining({
            field: "collateralWithdrawals",
            check: "slippageTolerance",
            expected: 30n,
            observed: 29n,
            bound: 30n,
            entry: { collateralIndex: 0n },
          }),
        );
      after.delete(positions[0]!.id);
      expect(check).toThrow(SlippageCheckUnavailableError);
    },
  );
});

const verifySlippage = (
  params: Parameters<typeof findOperationSlippageFailures>[0],
) => {
  const { failures, checked } = findOperationSlippageFailures(params);
  if (failures[0]) throw failures[0];
  return checked;
};

describe("Blue refinance allocator cost", () => {
  const run = (
    penalty: bigint,
    {
      maxReallocationPenaltyBps = 200,
      otherAccount,
    }: { maxReallocationPenaltyBps?: number; otherAccount?: Address } = {},
  ) => {
    const source = {
      loanToken: vault,
      collateralToken: receiver,
      oracle: owner,
      irm: zeroAddress,
      lltv: 0n,
    };
    const target = { ...source, irm: vault };
    const sourceMarketId = MarketUtils.getMarketId(source);
    const targetMarketId = MarketUtils.getMarketId(target);
    const refinanceLimit: ParsedOperationLimit = {
      type: "blueRefinance",
      sourceMarketId,
      targetMarketId,
      quote: { sharesBurned: 100n, sharesMinted: 102n },
      slippageTolerance: 0n,
      maxReallocationPenaltyBps: 200,
    };
    const plan = planStateReads({
      owner,
      morpho: vault,
      midnight: zeroAddress,
      operations: [
        { limit: { ...refinanceLimit, maxReallocationPenaltyBps } },
        ...(otherAccount === undefined
          ? []
          : [
              {
                limit: {
                  ...refinanceLimit,
                  account: otherAccount,
                  maxReallocationPenaltyBps,
                },
              },
            ]),
      ],
    });
    const before = new Map<string, StateValue>();
    const after = new Map<string, StateValue>();
    for (const read of plan.reads) {
      if (read.kind !== "morpho.position") continue;
      const isSource = read.marketId === sourceMarketId;
      before.set(read.id, {
        supplyShares: 0n,
        borrowShares: isSource ? 100n : 0n,
        collateral: 0n,
      });
      after.set(read.id, {
        supplyShares: 0n,
        borrowShares: isSource ? 0n : 102n,
        collateral: 0n,
      });
    }
    const entry = {
      marketParams: target,
      sourceMarketParams: target,
      fromIdle: true,
      vault,
      adapter: owner,
      sourceAdapter: zeroAddress,
      assets: 1n,
      penalty,
    };
    const data = encodeFunctionData({
      abi: blueBundlesV1Abi,
      functionName: "blueBundlesV1MigrateBorrowPosition",
      args: [
        source,
        target,
        0n,
        {
          nonce: 0n,
          deadline: 0n,
          signature: {
            v: 0,
            r: `0x${"00".repeat(32)}`,
            s: `0x${"00".repeat(32)}`,
          },
        },
        [entry, { ...entry, vault: receiver }],
        0n,
        zeroAddress,
        0n,
      ],
    });
    return findOperationSlippageFailures({
      ctx,
      operations: plan.operations,
      before,
      after,
      transfers: [],
      logs: [],
      morpho: vault,
      blueBundles: receiver,
      requestTransactions: [{ from: owner, to: receiver, data }],
    });
  };
  test("reports the per-leg rounded cost and checks the original rate cap", () => {
    const rate = 2n * 10n ** 16n;
    const result = run(rate);
    expect(result.failures).toEqual([]);
    expect(result.checked[0]?.reallocationPenaltyAssets).toBe(2n);
    expect(run(rate + 1n).failures).toContainEqual(
      expect.objectContaining({
        field: "maxReallocationPenaltyBps",
        expected: rate,
        observed: rate + 1n,
      }),
    );
    expect(run(rate, { maxReallocationPenaltyBps: 0 }).failures).toContainEqual(
      expect.objectContaining({
        field: "maxReallocationPenaltyBps",
        expected: 0n,
      }),
    );
  });

  test("does not credit a second account on the same Blue markets with another account's reallocation", () => {
    const rate = 2n * 10n ** 16n;
    const result = run(rate, { otherAccount: receiver });
    expect(result.failures).toEqual([
      expect.objectContaining({
        operationIndex: 1,
        field: "maxReallocationPenaltyBps",
        reason: "emptyData",
      }),
    ]);
    expect(
      result.checked.map(({ account, reallocationPenaltyAssets }) => ({
        account,
        reallocationPenaltyAssets,
      })),
    ).toEqual([
      { account: owner, reallocationPenaltyAssets: 2n },
      { account: receiver, reallocationPenaltyAssets: undefined },
    ]);
  });
});

test.each([
  { typed: false, active: true },
  { typed: true, active: true },
  { typed: false, active: false },
  { typed: true, active: false },
])(
  "collateral-only allocator evidence requires an inactive combined borrow (typed=$typed, active=$active)",
  ({ typed, active }) => {
    const market = new MarketParams({
      loanToken: vault,
      collateralToken: receiver,
      oracle: zeroAddress,
      irm: zeroAddress,
      lltv: 0n,
    });
    const tx = blueSupplyCollateral({
      market: { chainId: 1, marketParams: market },
      args: { userAddress: owner, collateralAssets: 10n, deadline: 1n },
    });
    const sharesMinted = active && !typed ? 10n : 1n;
    const combinedLimit: ParsedOperationLimit = {
      type: "blueSupplyCollateralBorrow",
      marketId: market.id,
      quote: {
        assetsPaid: 10n,
        collateralSupplied: 10n,
        sharesMinted,
        ...(active ? { assetsReceived: 10n } : {}),
      },
      slippageTolerance: 0n,
      maxReallocationPenaltyBps: 0,
      ...(typed
        ? {
            inputs: {
              collateralAssets: 10n,
              ...(active ? { borrowAssets: 10n } : {}),
            },
            ...(active ? {} : { inactiveFields: ["sharesMinted"] as const }),
          }
        : {}),
    };
    const plan = planStateReads({
      owner,
      morpho: vault,
      midnight: zeroAddress,
      operations: [
        { limit: combinedLimit, assetsPaid: receiver, assetsReceived: vault },
      ],
    });
    const before = new Map<string, StateValue>();
    const after = new Map<string, StateValue>();
    for (const read of plan.reads) {
      if (read.kind === "morpho.position") {
        before.set(read.id, {
          supplyShares: 0n,
          borrowShares: 0n,
          collateral: 0n,
        });
        after.set(read.id, {
          supplyShares: 0n,
          borrowShares: active ? sharesMinted : 0n,
          collateral: 10n,
        });
      } else if (read.kind === "erc20.balance") {
        const collateral = read.token === receiver;
        before.set(read.id, collateral ? 10n : 0n);
        after.set(read.id, !collateral && active ? 10n : 0n);
      }
    }
    const result = findOperationSlippageFailures({
      ctx,
      operations: plan.operations,
      before,
      after,
      logs: [],
      transfers: [],
      morpho: vault,
      blueBundles: tx.to,
      requestTransactions: [{ from: owner, to: tx.to, data: tx.data }],
    });
    expect(result.failures).toEqual(
      active
        ? [
            expect.objectContaining({
              field: "maxReallocationPenaltyBps",
              reason: "emptyData",
            }),
          ]
        : [],
    );
    expect(result.checked[0]?.reallocationPenaltyAssets).toBe(
      active ? undefined : 0n,
    );
  },
);

describe("Blue collateral caps", () => {
  const token: Address = "0x0000000000000000000000000000000000000004";
  const otherToken: Address = "0x0000000000000000000000000000000000000005";
  const marketId = `0x${"11".repeat(32)}` as MarketId;

  test.each(
    [false, true].flatMap((reverse) =>
      [
        {
          name: "exact funding",
          minted: 100n,
          pull: 10n,
          roundTrip: 0n,
          credit: 0n,
          sibling: true,
          observed: 10n,
        },
        {
          name: "excess pull",
          minted: 100n,
          pull: 110n,
          roundTrip: 0n,
          credit: 0n,
          sibling: true,
          observed: 110n,
        },
        {
          name: "no sibling",
          minted: 100n,
          pull: 10n,
          roundTrip: 0n,
          credit: 0n,
          sibling: false,
          observed: 110n,
        },
        {
          name: "round trip consumes wraps first",
          minted: 110n,
          pull: 10n,
          roundTrip: 10n,
          credit: 0n,
          sibling: true,
          observed: 10n,
        },
        {
          name: "round trip cannot hide excess pull",
          minted: 110n,
          pull: 110n,
          roundTrip: 10n,
          credit: 0n,
          sibling: true,
          observed: 110n,
        },
        {
          name: "burn without matched unwrap still counts",
          minted: 100n,
          pull: 10n,
          roundTrip: 0n,
          burn: 10n,
          credit: 10n,
          sibling: true,
          observed: 20n,
        },
        {
          name: "unwrap without burn cannot hide excess pull",
          minted: 110n,
          pull: 20n,
          roundTrip: 10n,
          burn: 0n,
          credit: 0n,
          sibling: true,
          observed: 20n,
        },
        {
          name: "partially matched burn still counts its remainder",
          minted: 110n,
          pull: 10n,
          roundTrip: 10n,
          burn: 20n,
          credit: 5n,
          sibling: true,
          observed: 20n,
        },
        {
          name: "external credit cannot hide excess",
          minted: 110n,
          pull: 110n,
          roundTrip: 10n,
          credit: 100n,
          sibling: true,
          observed: 110n,
        },
        {
          name: "external credit is not a mint",
          minted: 0n,
          pull: 10n,
          roundTrip: 0n,
          credit: 100n,
          sibling: true,
          observed: 110n,
        },
        {
          name: "offset cannot exceed mints",
          minted: 40n,
          pull: 10n,
          roundTrip: 0n,
          credit: 60n,
          sibling: true,
          observed: 70n,
        },
      ].map((scenario) => ({ burn: scenario.roundTrip, ...scenario, reverse })),
    ),
  )(
    "behavior: sibling native fallback and wrapped collateral: $name (reverse=$reverse)",
    ({ minted, pull, roundTrip, burn, credit, sibling, observed, reverse }) => {
      const secondaryMarketId = `0x${"22".repeat(32)}` as MarketId;
      const operations: Parameters<
        typeof planStateReads
      >[0]["operations"][number][] = [
        ...(sibling
          ? [
              {
                limit: {
                  type: "blueSupplyCollateral" as const,
                  marketId,
                  assetPaid: ethAddress,
                  quote: {
                    assetsPaid: credit === 0n ? 100n : 100n + roundTrip,
                    collateralSupplied: 100n,
                  },
                  slippageTolerance: 0n,
                },
                assetsPaid: ethAddress,
                approvalToken: token,
              },
            ]
          : []),
        {
          limit: {
            type: "blueSupplyCollateral" as const,
            marketId: secondaryMarketId,
            quote: { assetsPaid: 10n, collateralSupplied: pull },
            slippageTolerance: 0n,
          },
          assetsPaid: token,
          approvalToken: token,
        },
      ];
      if (reverse) operations.reverse();
      const plan = planStateReads({
        owner,
        morpho: vault,
        midnight: zeroAddress,
        wNative: token,
        nativeValueSent: sibling,
        operations,
      });
      if (sibling)
        expect(
          plan.operations.find(
            ({ limit: plannedLimit }) =>
              plannedLimit.type === "blueSupplyCollateral" &&
              plannedLimit.marketId === marketId,
          )?.measurements,
        ).toContainEqual({
          field: "assetsPaid",
          type: "native",
          account: owner,
          collateralPayInToken: ethAddress,
          nativeConversionWrapper: token,
        });
      const before = new Map<string, StateValue>();
      const after = new Map<string, StateValue>();
      for (const read of plan.reads) {
        if (read.kind === "morpho.position") {
          before.set(read.id, {
            supplyShares: 0n,
            borrowShares: 0n,
            collateral: 0n,
          });
          after.set(read.id, {
            supplyShares: 0n,
            borrowShares: 0n,
            collateral: read.marketId === marketId ? 100n : pull,
          });
        } else {
          before.set(read.id, 1000n);
          after.set(read.id, 1000n + minted + credit - 100n - pull - burn);
        }
      }
      const transfers: Transfer[] = [
        {
          token: ethAddress,
          from: owner,
          to: token,
          amount: 100n + roundTrip,
          txIdx: 0,
        },
        {
          token,
          from: zeroAddress,
          to: owner,
          amount: minted,
          txIdx: 0,
        },
        { token, from: owner, to: vault, amount: 100n, txIdx: 1 },
        { token, from: owner, to: vault, amount: pull, txIdx: 2 },
      ];
      if (credit > 0n)
        transfers.push({
          token,
          from: receiver,
          to: owner,
          amount: credit,
          txIdx: 2,
        });
      if (burn > 0n)
        transfers.push({
          token,
          from: owner,
          to: zeroAddress,
          amount: burn,
          txIdx: 2,
        });
      if (roundTrip > 0n)
        transfers.push({
          token: ethAddress,
          from: token,
          to: owner,
          amount: roundTrip,
          txIdx: 2,
        });
      const result = findOperationSlippageFailures({
        ctx,
        operations: plan.operations,
        before,
        after,
        transfers,
        logs: [],
        morpho: vault,
        requestTransactions: [
          { from: owner, value: 100n + roundTrip },
          { from: owner },
          { from: owner },
        ],
      });
      expect(result.failures).toEqual(
        observed === 10n
          ? []
          : [
              expect.objectContaining({
                operationIndex: sibling && !reverse ? 1 : 0,
                field: "assetsPaid",
                observed,
                bound: 10n,
              }),
            ],
      );
    },
  );

  test.each([50n, 100n])(
    "error: fallback cannot offset collateral wraps with borrowed wNative (%s)",
    (borrowed) => {
      const plan = planStateReads({
        owner,
        morpho: vault,
        midnight: zeroAddress,
        wNative: token,
        nativeValueSent: true,
        operations: [
          {
            limit: {
              type: "blueSupplyCollateralBorrow",
              marketId,
              assetPaid: ethAddress,
              quote: {
                assetsPaid: 100n,
                collateralSupplied: 150n,
                assetsReceived: 50n,
                sharesMinted: borrowed,
              },
              slippageTolerance: 0n,
            },
            assetsPaid: ethAddress,
            assetsReceived: token,
            approvalToken: token,
          },
        ],
      });
      const before = new Map<string, StateValue>();
      const after = new Map<string, StateValue>();
      for (const read of plan.reads) {
        before.set(
          read.id,
          read.kind === "morpho.position"
            ? { supplyShares: 0n, borrowShares: 0n, collateral: 0n }
            : 1000n,
        );
        after.set(
          read.id,
          read.kind === "morpho.position"
            ? { supplyShares: 0n, borrowShares: borrowed, collateral: 150n }
            : 1000n + borrowed - 50n,
        );
      }
      const result = findOperationSlippageFailures({
        ctx,
        operations: plan.operations,
        before,
        after,
        logs: [],
        morpho: vault,
        requestTransactions: [
          { from: owner, value: 150n },
          { from: owner, value: 0n },
          { from: owner, value: 0n },
          { from: owner, value: 0n },
        ],
        transfers: [
          { token: ethAddress, from: owner, to: token, amount: 150n, txIdx: 0 },
          { token, from: zeroAddress, to: owner, amount: 150n, txIdx: 0 },
          { token, from: owner, to: vault, amount: 150n, txIdx: 1 },
          { token, from: vault, to: owner, amount: borrowed, txIdx: 2 },
          { token, from: owner, to: zeroAddress, amount: 50n, txIdx: 3 },
          { token: ethAddress, from: token, to: owner, amount: 50n, txIdx: 3 },
        ],
      });
      expect(result.failures).toContainEqual(
        expect.objectContaining({
          field: "assetsPaid",
          observed: 150n,
          bound: 100n,
        }),
      );
      if (borrowed === 100n) expect(result.failures).toHaveLength(1);
    },
  );

  test.each(
    (["funding", "proceeds"] as const).flatMap((coverage) =>
      (
        [
          "round trip",
          "unmatched wrap",
          "plain refund",
          "forwarded unwrap",
          ...(coverage === "funding"
            ? ([
                "partial external credit",
                "partial credit within tolerance",
              ] as const)
            : []),
        ] as const
      ).map((conversion) => ({ coverage, conversion })),
    ),
  )(
    "behavior: ETH-only fallback with $coverage coverage: $conversion",
    ({ coverage, conversion }) => {
      const wrapped = token;
      const partialCredit =
        conversion === "partial external credit" ||
        conversion === "partial credit within tolerance";
      const withinTolerance = conversion === "partial credit within tolerance";
      const wrapAmount = partialCredit ? 10n : 1n;
      const secondaryMarketId = `0x${"22".repeat(32)}` as MarketId;
      const paid: ParsedOperationLimit = {
        type: "blueSupplyCollateral",
        marketId,
        assetPaid: ethAddress,
        quote: { assetsPaid: 100n, collateralSupplied: 100n },
        slippageTolerance: withinTolerance ? MathLib.WAD / 25n : 0n,
      };
      const secondary: ParsedOperationLimit =
        coverage === "funding"
          ? {
              type: "blueSupply",
              marketId: secondaryMarketId,
              quote: { assetsPaid: 10n, sharesMinted: 10n },
              slippageTolerance: 0n,
            }
          : {
              type: "blueBorrow",
              marketId: secondaryMarketId,
              quote: { assetsReceived: 10n, sharesMinted: 10n },
              slippageTolerance: 0n,
            };
      const plan = planStateReads({
        owner,
        morpho: vault,
        midnight: zeroAddress,
        wNative: wrapped,
        nativeValueSent: true,
        operations: [
          { limit: paid, assetsPaid: ethAddress, approvalToken: wrapped },
          {
            limit: secondary,
            ...(coverage === "funding"
              ? { assetsPaid: wrapped }
              : { assetsReceived: wrapped }),
          },
        ],
      });
      expect(
        plan.operations[0]?.measurements.find(
          ({ field }) => field === "assetsPaid",
        ),
      ).not.toHaveProperty("readId");
      const before = new Map<string, StateValue>();
      const after = new Map<string, StateValue>();
      const unwrap =
        conversion === "round trip" ||
        conversion === "forwarded unwrap" ||
        partialCredit;
      for (const read of plan.reads) {
        if (read.kind === "morpho.position") {
          before.set(read.id, {
            supplyShares: 0n,
            borrowShares: 0n,
            collateral: 0n,
          });
          after.set(read.id, {
            supplyShares:
              read.marketId === secondaryMarketId && coverage === "funding"
                ? 10n
                : 0n,
            borrowShares:
              read.marketId === secondaryMarketId && coverage === "proceeds"
                ? 10n
                : 0n,
            collateral: read.marketId === marketId ? 100n : 0n,
          });
        } else {
          before.set(read.id, 1000n);
          after.set(
            read.id,
            1000n +
              (coverage === "funding" ? -10n : 10n) +
              (unwrap ? 0n : 1n) +
              (partialCredit ? 4n : 0n),
          );
        }
      }
      const transfers: Transfer[] = [
        { token: ethAddress, from: owner, to: vault, amount: 100n, txIdx: 0 },
        {
          token: ethAddress,
          from: owner,
          to: wrapped,
          amount: wrapAmount,
          txIdx: 1,
        },
        {
          token: wrapped,
          from: zeroAddress,
          to: owner,
          amount: wrapAmount,
          txIdx: 1,
        },
        { token: wrapped, from: owner, to: owner, amount: 100n, txIdx: 1 },
        {
          token: wrapped,
          from: coverage === "proceeds" ? vault : owner,
          to: coverage === "proceeds" ? owner : vault,
          amount: 10n,
          txIdx: 0,
        },
      ];
      if (partialCredit)
        transfers.push({
          token: wrapped,
          from: receiver,
          to: owner,
          amount: 4n,
          txIdx: 1,
        });
      if (unwrap)
        transfers.push(
          {
            token: wrapped,
            from: owner,
            to: zeroAddress,
            amount: wrapAmount,
            txIdx: 2,
          },
          {
            token: ethAddress,
            from: wrapped,
            to: owner,
            amount: wrapAmount,
            txIdx: 2,
          },
        );
      if (conversion === "plain refund")
        transfers.push({
          token: ethAddress,
          from: vault,
          to: owner,
          amount: 1n,
          txIdx: 2,
        });
      if (conversion === "forwarded unwrap")
        transfers.push({
          token: ethAddress,
          from: owner,
          to: receiver,
          amount: 1n,
          txIdx: 3,
        });
      const result = findOperationSlippageFailures({
        ctx,
        operations: plan.operations,
        before,
        after,
        transfers,
        logs: [],
        morpho: vault,
        requestTransactions: [
          { from: owner, value: 100n },
          { from: owner, value: wrapAmount },
          ...(unwrap || conversion === "plain refund"
            ? [{ from: owner, value: 0n }]
            : []),
          ...(conversion === "forwarded unwrap"
            ? [{ from: owner, value: 1n }]
            : []),
        ],
      });
      if (
        (conversion === "round trip" && coverage === "funding") ||
        withinTolerance
      )
        expect(result.failures).toEqual([]);
      else
        expect(result.failures).toEqual([
          expect.objectContaining({
            field: "assetsPaid",
            observed: partialCredit
              ? 104n
              : conversion === "forwarded unwrap" && coverage === "proceeds"
                ? 102n
                : 101n,
            bound: 100n,
          }),
        ]);
    },
  );

  test("error: native refund does not hide an oversized collateral pull", () => {
    const operation: ParsedOperationLimit = {
      type: "blueSupplyCollateral",
      marketId,
      assetPaid: ethAddress,
      quote: { assetsPaid: 100n, collateralSupplied: 100n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      owner,
      morpho: vault,
      midnight: zeroAddress,
      operations: [{ limit: operation, assetsPaid: ethAddress }],
    });
    const before = new Map<string, StateValue>();
    const after = new Map<string, StateValue>();
    for (const read of plan.reads) {
      if (read.kind === "morpho.position") {
        before.set(read.id, {
          supplyShares: 0n,
          borrowShares: 0n,
          collateral: 0n,
        });
        after.set(read.id, {
          supplyShares: 0n,
          borrowShares: 0n,
          collateral: 100n,
        });
      }
    }
    const params: Parameters<typeof findOperationSlippageFailures>[0] = {
      ctx,
      operations: plan.operations,
      before,
      after,
      transfers: [
        { token: ethAddress, from: owner, to: vault, amount: 120n, txIdx: 0 },
        { token: ethAddress, from: vault, to: owner, amount: 20n, txIdx: 0 },
      ],
      logs: [],
      morpho: vault,
      requestTransactions: [{ from: owner, value: 120n }],
    };
    const result = findOperationSlippageFailures(params);
    expect(result.failures).toContainEqual(
      expect.objectContaining({
        field: "assetsPaid",
        observed: 120n,
        bound: 100n,
      }),
    );
    expect(
      findOperationSlippageFailures({ ...params, transfers: [] }).failures,
    ).toContainEqual(expect.any(SlippageCheckUnavailableError));
  });

  test.each([
    { generated: false, sent: 110n, refund: 10n },
    { generated: true, sent: 100n, refund: 0n },
  ])(
    "behavior: native funding within tolerance (generated=$generated)",
    (scenario) => {
      const wrapped: Address = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
      const bundler: Address = "0x000000000000000000000000000000000000000b";
      const action = blueSupplyCollateral({
        market: {
          chainId: 1,
          marketParams: new MarketParams({
            loanToken: otherToken,
            collateralToken: wrapped,
            oracle: zeroAddress,
            irm: zeroAddress,
            lltv: 0n,
          }),
        },
        args: {
          userAddress: owner,
          collateralAssets: 100n,
          nativeAmount: 100n,
          deadline: 1n,
        },
      }).action;
      const quoted = scenario.generated
        ? toSimulationLimits(action, {
            owner,
            slippageTolerance: MathLib.WAD / 10n,
          }).operations[0]!
        : {
            type: "blueSupplyCollateral" as const,
            marketId,
            assetPaid: ethAddress,
            quote: { assetsPaid: 100n, collateralSupplied: 100n },
          };
      expect(quoted.assetPaid).toBe(ethAddress);
      if (quoted.type !== "blueSupplyCollateral") {
        throw new Error("Expected a collateral supply limit");
      }
      const operation: ParsedOperationLimit = {
        ...quoted,
        type: "blueSupplyCollateral",
        slippageTolerance: MathLib.WAD / 10n,
      };
      const plan = planStateReads({
        owner,
        morpho: vault,
        midnight: zeroAddress,
        wNative: wrapped,
        operations: [{ limit: operation, assetsPaid: ethAddress }],
      });
      const before = new Map<string, StateValue>();
      const after = new Map<string, StateValue>();
      for (const read of plan.reads) {
        if (read.kind === "morpho.position") {
          before.set(read.id, {
            supplyShares: 0n,
            borrowShares: 0n,
            collateral: 0n,
          });
          after.set(read.id, {
            supplyShares: 0n,
            borrowShares: 0n,
            collateral: 100n,
          });
        }
      }
      const result = findOperationSlippageFailures({
        ctx,
        operations: plan.operations,
        before,
        after,
        transfers: scenario.generated
          ? [
              {
                token: ethAddress,
                from: owner,
                to: bundler,
                amount: 100n,
                txIdx: 0,
              },
              {
                token: ethAddress,
                from: bundler,
                to: wrapped,
                amount: 100n,
                txIdx: 0,
              },
              {
                token: wrapped,
                from: zeroAddress,
                to: bundler,
                amount: 100n,
                txIdx: 0,
              },
              {
                token: wrapped,
                from: bundler,
                to: vault,
                amount: 100n,
                txIdx: 0,
              },
            ]
          : [
              {
                token: ethAddress,
                from: owner,
                to: vault,
                amount: scenario.sent,
                txIdx: 0,
              },
              {
                token: ethAddress,
                from: vault,
                to: owner,
                amount: scenario.refund,
                txIdx: 0,
              },
            ],
        logs: [],
        morpho: vault,
        requestTransactions: [{ from: owner, value: scenario.sent }],
      });
      expect(result.failures).toEqual([]);
    },
  );

  test.each([
    { name: "unwrap-to-self passes", pull: 100n, nativeAlias: true },
    { name: "oversized pull fails", pull: 101n, nativeAlias: true },
    { name: "non-native burn remains capped", pull: 100n, nativeAlias: false },
  ])("behavior: Blue collateral native alias: $name", (scenario) => {
    const operation = deriveQuote(
      {
        type: "blueSupplyCollateral",
        marketId,
        inputs: { assets: 100n },
        ...(scenario.nativeAlias ? { assetPaid: ethAddress } : {}),
        quote: {},
        derivedFields: ["assetsPaid", "collateralSupplied"],
        slippageTolerance: 0n,
      },
      {},
    );
    const plan = planStateReads({
      owner,
      morpho: vault,
      midnight: zeroAddress,
      wNative: token,
      operations: [{ limit: operation, assetsPaid: token }],
    });
    const measurement = plan.operations[0]!.measurements.find(
      (entry) => entry.field === "assetsPaid",
    );
    expect(measurement).toMatchObject({
      type: scenario.nativeAlias ? "native" : "balance",
      collateralPayInToken: token,
      readId: expect.any(String),
    });
    const before = new Map<string, StateValue>();
    const after = new Map<string, StateValue>();
    for (const read of plan.reads) {
      before.set(
        read.id,
        read.kind === "morpho.position"
          ? { supplyShares: 0n, borrowShares: 0n, collateral: 0n }
          : 1000n,
      );
      after.set(
        read.id,
        read.kind === "morpho.position"
          ? { supplyShares: 0n, borrowShares: 0n, collateral: 100n }
          : scenario.nativeAlias
            ? 899n
            : 900n,
      );
    }
    const transfer = { token, from: owner, txIdx: 0 };
    const result = findOperationSlippageFailures({
      ctx,
      operations: plan.operations,
      before,
      after,
      logs: [],
      morpho: vault,
      requestTransactions: [],
      transfers: [
        { ...transfer, to: vault, amount: scenario.pull },
        { ...transfer, to: zeroAddress, amount: 1n },
        ...(scenario.nativeAlias
          ? [
              {
                token: ethAddress,
                from: token,
                to: owner,
                amount: 1n,
                txIdx: 0,
              },
            ]
          : []),
        ...(scenario.pull > 100n || !scenario.nativeAlias
          ? [{ token, from: vault, to: owner, amount: 1n, txIdx: 0 }]
          : []),
      ],
    });
    if (scenario.nativeAlias && scenario.pull === 100n) {
      expect(result.failures).toEqual([]);
    } else {
      expect(result.failures).toContainEqual(
        expect.objectContaining({
          field: "assetsPaid",
          check: "derivedBound",
          observed: 101n,
          bound: 100n,
        }),
      );
    }
  });

  test.each([
    {
      name: "unwrapped ETH outflows masked by same-token proceeds",
      burn: 200n,
      nativeIn: 200n,
      nativeOut: 200n,
      mint: 0n,
      pull: 0n,
      balance: 1050n,
      maximum: 200n,
    },
    {
      name: "unmatched burns masked by same-token proceeds",
      burn: 200n,
      nativeIn: 0n,
      nativeOut: 0n,
      mint: 0n,
      pull: 0n,
      balance: 1050n,
      maximum: 200n,
    },
    {
      name: "burn offset is limited to wrapper ETH receipts",
      burn: 300n,
      nativeIn: 100n,
      nativeOut: 0n,
      mint: 0n,
      pull: 0n,
      balance: 950n,
      maximum: 200n,
    },
    {
      name: "owner wrap before supply is not counted twice",
      burn: 0n,
      nativeIn: 0n,
      nativeOut: 100n,
      mint: 100n,
      pull: 100n,
      balance: 1250n,
    },
  ])("behavior: native-alias collateral: $name", (scenario) => {
    const operation: ParsedOperationLimit = {
      type: "blueSupplyCollateralBorrow",
      marketId,
      inputs: { collateralAssets: 100n, borrowAssets: 250n },
      assetPaid: ethAddress,
      quote: {
        assetsPaid: 100n,
        assetsReceived: 50n,
        collateralSupplied: 100n,
        sharesMinted: 250n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      owner,
      morpho: vault,
      midnight: zeroAddress,
      wNative: token,
      operations: [
        { limit: operation, assetsPaid: token, assetsReceived: token },
      ],
    });
    expect(
      plan.operations[0]!.measurements.find(
        (entry) => entry.field === "assetsPaid",
      ),
    ).toMatchObject({
      type: "native",
      collateralPayInToken: token,
      readId: expect.any(String),
    });
    const before = new Map<string, StateValue>();
    const after = new Map<string, StateValue>();
    for (const read of plan.reads) {
      before.set(
        read.id,
        read.kind === "morpho.position"
          ? { supplyShares: 0n, borrowShares: 0n, collateral: 0n }
          : 1000n,
      );
      after.set(
        read.id,
        read.kind === "morpho.position"
          ? { supplyShares: 0n, borrowShares: 250n, collateral: 100n }
          : scenario.balance,
      );
    }
    const result = findOperationSlippageFailures({
      ctx,
      operations: plan.operations,
      before,
      after,
      logs: [],
      morpho: vault,
      requestTransactions: [
        {
          from: owner,
          value: scenario.nativeOut,
        },
      ],
      transfers: [
        {
          token,
          from: owner,
          to: zeroAddress,
          amount: scenario.burn,
          txIdx: 0,
        },
        {
          token: ethAddress,
          from: token,
          to: owner,
          amount: scenario.nativeIn,
          txIdx: 0,
        },
        {
          token: ethAddress,
          from: owner,
          to: scenario.mint > 0n ? token : vault,
          amount: scenario.nativeOut,
          txIdx: 0,
        },
        {
          token,
          from: zeroAddress,
          to: owner,
          amount: scenario.mint,
          txIdx: 0,
        },
        { token, from: owner, to: vault, amount: scenario.pull, txIdx: 0 },
        { token, from: vault, to: owner, amount: 250n, txIdx: 0 },
      ].filter(({ amount }) => amount > 0n),
    });
    if (scenario.maximum === undefined) {
      expect(result.failures).toEqual([]);
    } else {
      expect(result.failures).toEqual([
        expect.objectContaining({
          field: "assetsPaid",
          observed: scenario.maximum,
          bound: 100n,
        }),
      ]);
    }
  });

  test.each([
    { collateral: 100n, pull: 0n },
    {
      collateral: 111n,
      pull: 0n,
      explicitCollateral: true,
      field: "collateralSupplied",
    },
    { collateral: -1n, pull: 0n, field: "collateralSupplied" },
    { collateral: 100n, pull: 2n, field: "assetsPaid" },
  ])(
    "behavior: borrow-only collateral movement $collateral with owner pull $pull",
    (scenario) => {
      const operation = deriveQuote(
        {
          type: "blueSupplyCollateralBorrow",
          marketId,
          inputs: { borrowAssets: 50n },
          quote: scenario.explicitCollateral
            ? { collateralSupplied: 100n }
            : {},
          derivedFields: [
            "assetsPaid",
            ...(scenario.explicitCollateral
              ? []
              : ["collateralSupplied" as const]),
            "assetsReceived",
            "sharesMinted",
          ],
          slippageTolerance: MathLib.WAD / 10n,
        },
        {
          market: {
            totalSupplyAssets: 1000n,
            totalSupplyShares: 1000n,
            totalBorrowAssets: 1000n,
            totalBorrowShares: 1000n,
          },
        },
      );
      expect(operation.inactiveFields).toContain("collateralSupplied");
      expect(operation.quote.assetsPaid).toBe(1n);
      const plan = planStateReads({
        owner,
        morpho: vault,
        midnight: zeroAddress,
        operations: [
          { limit: operation, assetsPaid: token, assetsReceived: token },
        ],
      });
      const before = new Map<string, StateValue>();
      const after = new Map<string, StateValue>();
      for (const read of plan.reads) {
        before.set(
          read.id,
          read.kind === "morpho.position"
            ? { supplyShares: 0n, borrowShares: 0n, collateral: 100n }
            : 1000n,
        );
        after.set(
          read.id,
          read.kind === "morpho.position"
            ? {
                supplyShares: 0n,
                borrowShares: operation.quote.sharesMinted!,
                collateral: 100n + scenario.collateral,
              }
            : 1050n,
        );
      }
      const result = findOperationSlippageFailures({
        ctx,
        operations: plan.operations,
        before,
        after,
        logs: [],
        morpho: vault,
        requestTransactions: [],
        transfers: [
          { token, from: otherToken, to: vault, amount: 100n, txIdx: 0 },
          { token, from: owner, to: vault, amount: scenario.pull, txIdx: 0 },
        ],
      });
      if (scenario.field === undefined) expect(result.failures).toEqual([]);
      else
        expect(result.failures).toContainEqual(
          expect.objectContaining({ field: scenario.field }),
        );
    },
  );

  test.each([false, true])(
    "behavior: typed same-token collateral borrow preserves net derivation, explicit pay-in override: %s",
    (explicitPayIn) => {
      const operation = deriveQuote(
        {
          type: "blueSupplyCollateralBorrow",
          marketId,
          inputs: { collateralAssets: 100n, borrowAssets: 50n },
          quote: explicitPayIn ? { assetsPaid: 50n } : {},
          derivedFields: [
            "collateralSupplied",
            "sharesMinted",
            "assetsReceived",
            ...(explicitPayIn ? [] : ["assetsPaid" as const]),
          ],
          slippageTolerance: 0n,
        },
        {
          netWalletAssets: true,
          market: {
            totalSupplyAssets: 1000n,
            totalSupplyShares: 1000n,
            totalBorrowAssets: 1000n,
            totalBorrowShares: 1000n,
          },
        },
      );
      expect(operation.quote.assetsPaid).toBe(50n);
      expect(operation.quote.assetsReceived).toBe(-50n);
      const plan = planStateReads({
        owner,
        morpho: vault,
        midnight: zeroAddress,
        operations: [
          { limit: operation, assetsPaid: token, assetsReceived: token },
        ],
      });
      expect(plan.operations[0]?.netWalletAssets).toBe(true);
      const before = new Map<string, StateValue>();
      const after = new Map<string, StateValue>();
      for (const read of plan.reads) {
        before.set(
          read.id,
          read.kind === "morpho.position"
            ? { supplyShares: 0n, borrowShares: 0n, collateral: 0n }
            : 1000n,
        );
        after.set(
          read.id,
          read.kind === "morpho.position"
            ? {
                supplyShares: 0n,
                borrowShares: operation.quote.sharesMinted!,
                collateral: 100n,
              }
            : 950n,
        );
      }
      const result = findOperationSlippageFailures({
        ctx,
        operations: plan.operations,
        before,
        after,
        logs: [],
        morpho: vault,
        requestTransactions: [],
        transfers: [
          { token, from: owner, to: vault, amount: 100n, txIdx: 0 },
          { token, from: vault, to: owner, amount: 50n, txIdx: 0 },
        ],
      });
      if (explicitPayIn) {
        expect(result.failures).toContainEqual(
          expect.objectContaining({ field: "assetsPaid" }),
        );
      } else {
        expect(result.failures).toEqual([]);
      }
    },
  );

  test.each([
    { name: "exact quote", pull: 100n, collateral: 100n },
    {
      name: "gross pull masked by proceeds",
      pull: 200n,
      collateral: 100n,
      field: "assetsPaid",
    },
    {
      name: "position increase above quote",
      pull: 100n,
      collateral: 200n,
      field: "collateralSupplied",
    },
    {
      name: "both caps exceeded",
      pull: 200n,
      collateral: 200n,
      field: "assetsPaid",
      positionFailure: true,
    },
    {
      name: "at tolerance",
      pull: 110n,
      collateral: 110n,
      tolerance: MathLib.WAD / 10n,
    },
    {
      name: "gross pull one wei over tolerance",
      pull: 111n,
      collateral: 100n,
      tolerance: MathLib.WAD / 10n,
      field: "assetsPaid",
    },
    {
      name: "position one wei over tolerance",
      pull: 100n,
      collateral: 111n,
      tolerance: MathLib.WAD / 10n,
      field: "collateralSupplied",
    },
    {
      name: "missing transfers retains net observation",
      pull: 200n,
      collateral: 100n,
      noTransfers: true,
    },
    {
      name: "missing transfers still enforces net cap",
      pull: 200n,
      collateral: 100n,
      noTransfers: true,
      proceeds: 0n,
      field: "assetsPaid",
    },
    {
      name: "different-token borrow",
      pull: 100n,
      collateral: 100n,
      differentToken: true,
    },
    {
      name: "different-token excessive pull",
      pull: 200n,
      collateral: 100n,
      differentToken: true,
      field: "assetsPaid",
    },
    {
      name: "refund does not erase gross pull",
      pull: 120n,
      collateral: 100n,
      refund: 20n,
      field: "assetsPaid",
    },
    {
      name: "refund within gross cap",
      pull: 100n,
      collateral: 90n,
      refund: 10n,
      tolerance: MathLib.WAD / 10n,
    },
    {
      name: "typed exact collateral retains exact failure",
      pull: 100n,
      collateral: 101n,
      typed: true,
      field: "collateralSupplied",
      check: "exactQuote",
    },
  ])("behavior: $name", (scenario) => {
    const loanToken = scenario.differentToken ? otherToken : token;
    const operation: ParsedOperationLimit = {
      type: "blueSupplyCollateralBorrow",
      marketId,
      quote: {
        assetsPaid: 100n,
        collateralSupplied: 100n,
        assetsReceived: 50n,
        sharesMinted: 400n,
      },
      slippageTolerance: scenario.tolerance ?? 0n,
      ...(scenario.typed
        ? {
            inputs: { collateralAssets: 100n, borrowAssets: 150n },
            derivedFields: ["collateralSupplied"],
            exactFields: ["collateralSupplied"],
          }
        : {}),
    };
    const plan = planStateReads({
      owner,
      morpho: vault,
      midnight: zeroAddress,
      operations: [
        { limit: operation, assetsPaid: token, assetsReceived: loanToken },
      ],
    });
    const proceeds = scenario.proceeds ?? 400n;
    const before = new Map<string, StateValue>();
    const after = new Map<string, StateValue>();
    for (const read of plan.reads) {
      if (read.kind === "morpho.position") {
        before.set(read.id, {
          supplyShares: 0n,
          borrowShares: 0n,
          collateral: 0n,
        });
        after.set(read.id, {
          supplyShares: 0n,
          borrowShares: 400n,
          collateral: scenario.collateral,
        });
      } else if (read.kind === "erc20.balance") {
        before.set(read.id, 1000n);
        after.set(
          read.id,
          1000n -
            (read.token === token
              ? scenario.pull - (scenario.refund ?? 0n)
              : 0n) +
            (read.token === loanToken ? proceeds : 0n),
        );
      }
    }
    const transfers: Transfer[] = scenario.noTransfers
      ? []
      : [
          { token, from: owner, to: receiver, amount: scenario.pull, txIdx: 0 },
          { token, from: receiver, to: vault, amount: scenario.pull, txIdx: 0 },
          { token, from: owner, to: owner, amount: 1000n, txIdx: 0 },
          {
            token: loanToken,
            from: vault,
            to: owner,
            amount: proceeds,
            txIdx: 0,
          },
          {
            token,
            from: receiver,
            to: owner,
            amount: scenario.refund ?? 0n,
            txIdx: 0,
          },
        ];
    const result = findOperationSlippageFailures({
      ctx,
      operations: plan.operations,
      before,
      after,
      transfers,
      logs: [],
      morpho: vault,
      requestTransactions: [],
    });
    if (scenario.field === undefined) {
      expect(result.failures).toEqual([]);
    } else {
      expect(result.failures).toContainEqual(
        expect.objectContaining({
          field: scenario.field,
          check: scenario.check ?? "slippageTolerance",
        }),
      );
      expect(
        result.failures.every(
          (failure) => failure instanceof ConsumerLimitViolationError,
        ),
      ).toBe(true);
      if (scenario.positionFailure) {
        expect(result.failures).toContainEqual(
          expect.objectContaining({ field: "collateralSupplied" }),
        );
      }
    }
  });

  test("behavior: direct Blue collateral supply counts owner pulls without double-counting forwarding", () => {
    const operation: ParsedOperationLimit = {
      type: "blueSupplyCollateral",
      marketId,
      quote: { assetsPaid: 100n, collateralSupplied: 100n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      owner,
      morpho: vault,
      midnight: zeroAddress,
      operations: [{ limit: operation, assetsPaid: token }],
    });
    const before = new Map<string, StateValue>();
    const after = new Map<string, StateValue>();
    for (const read of plan.reads) {
      before.set(
        read.id,
        read.kind === "morpho.position"
          ? { supplyShares: 0n, borrowShares: 0n, collateral: 0n }
          : 1000n,
      );
      after.set(
        read.id,
        read.kind === "morpho.position"
          ? { supplyShares: 0n, borrowShares: 0n, collateral: 100n }
          : 900n,
      );
    }
    const input = {
      ctx,
      operations: plan.operations,
      before,
      after,
      logs: [],
      morpho: vault,
      requestTransactions: [],
    };
    const transfer = {
      token,
      from: owner,
      to: receiver,
      amount: 100n,
      txIdx: 0,
    };
    expect(
      findOperationSlippageFailures({
        ...input,
        transfers: [transfer, { ...transfer, from: receiver, to: vault }],
      }).failures,
    ).toEqual([]);
    expect(
      findOperationSlippageFailures({
        ...input,
        transfers: [{ ...transfer, amount: 101n }],
      }).failures,
    ).toContainEqual(expect.objectContaining({ field: "assetsPaid" }));
  });
});

describe("verifySlippage", () => {
  test.each(
    (["blueSupplyCollateral", "blueSupplyCollateralBorrow"] as const).flatMap(
      (type) =>
        [
          { name: "separate wNative pull fails", wrappedDebit: 1n, fail: true },
          { name: "ETH-only exact funding" },
          { name: "wrap then supply", wrap: true },
          {
            name: "wrapped refund cannot hide a separate wrapped pull",
            wrappedDebit: 1n,
            wrappedCredit: 1n,
            fail: true,
          },
          ...[false, true].map((wrap) => ({
            name: `native refund cannot hide gross funding (wrap=${wrap})`,
            native: 110n,
            nativeRefund: 10n,
            wrap,
            fail: true,
          })),
          {
            name: "delegated wrapped funding retains gross native cap",
            mixed: true,
            typed: false,
            native: 110n,
            nativeRefund: 10n,
            wrappedDebit: 10n,
            fail: true,
          },
          { name: "wNative-only funding", native: 0n, wrappedDebit: 100n },
          {
            name: "unmeasured wNative credit cannot mask excess ETH",
            native: 110n,
            wrappedCredit: 10n,
            fail: true,
          },
          {
            name: "unmeasured wNative credit with exact ETH funding",
            wrappedCredit: 10n,
          },
          ...(type === "blueSupplyCollateralBorrow"
            ? [
                {
                  name: "same-token wNative proceeds cannot mask excess ETH",
                  sameToken: true,
                  native: 150n,
                  fail: true,
                },
                {
                  name: "same-token wNative exact native funding",
                  sameToken: true,
                },
                {
                  name: "same-token proceeds fallback retains gross native cap",
                  sameToken: true,
                  native: 110n,
                  nativeRefund: 10n,
                  fail: true,
                },
                {
                  name: "same-token wNative extra pull reduces proceeds",
                  sameToken: true,
                  wrappedDebit: 1n,
                  fail: true,
                  receivedFailure: true,
                },
              ]
            : [
                {
                  name: "same-token single-leg retains combined funding",
                  sameToken: true,
                },
                {
                  name: "same-token single-leg extra pull fails",
                  sameToken: true,
                  wrappedDebit: 1n,
                  fail: true,
                },
                ...[false, true].flatMap((reverse) =>
                  [false, true].map((fail) => ({
                    name: `cross-quote proceeds cannot mask ETH (reverse=${reverse}, excess=${fail})`,
                    sameToken: true,
                    crossQuote: true,
                    reverse,
                    native: fail ? 150n : 100n,
                    fail,
                  })),
                ),
              ]),
          {
            name: "multiple native collateral quotes retain funding coverage",
            duplicate: true,
          },
          {
            name: "multiple native collateral quotes reject extra pull",
            duplicate: true,
            wrappedDebit: 1n,
            fail: true,
          },
          {
            name: "mixed typed wNative funding",
            mixed: true,
            native: 0n,
            wrappedDebit: 10n,
          },
          {
            name: "mixed typed wNative extra pull fails",
            mixed: true,
            native: 0n,
            wrappedDebit: 11n,
            fail: true,
          },
          {
            name: "reversed mixed funding",
            mixed: true,
            reverse: true,
            native: 0n,
            wrappedDebit: 10n,
          },
          {
            name: "reversed mixed extra pull fails",
            mixed: true,
            reverse: true,
            native: 0n,
            wrappedDebit: 11n,
            fail: true,
          },
          {
            name: "mixed quote-only wNative funding",
            mixed: true,
            typed: false,
            native: 0n,
            wrappedDebit: 10n,
          },
          {
            name: "mixed quote-only extra pull fails",
            mixed: true,
            typed: false,
            native: 0n,
            wrappedDebit: 11n,
            fail: true,
          },
          {
            name: "ETH-funded mixed quote-only exact funding",
            mixed: true,
            typed: false,
            wrappedDebit: 10n,
          },
          {
            name: "ETH-funded mixed quote-only oversized native send fails",
            mixed: true,
            typed: false,
            native: 101n,
            wrappedDebit: 10n,
            fail: true,
          },
          {
            name: "ETH-funded mixed quote-only extra wNative pull fails",
            mixed: true,
            typed: false,
            wrappedDebit: 11n,
            fail: true,
          },
          { name: "within tolerance", wrappedDebit: 1n, tolerance: 10n ** 16n },
          {
            name: "above tolerance fails",
            wrappedDebit: 2n,
            tolerance: 10n ** 16n,
            fail: true,
          },
          { name: "missing wNative balance fails closed", missing: true },
          {
            name: "non-wNative collateral stays native-only",
            registered: false,
            wrappedDebit: 1n,
          },
          {
            name: "non-sentinel quote stays balance-only",
            nativeAlias: false,
            native: 0n,
            wrappedDebit: 100n,
          },
        ].map((scenario) => ({
          type,
          native: 100n,
          nativeRefund: 0n,
          wrappedDebit: 0n,
          wrappedCredit: 0n,
          tolerance: 0n,
          fail: false,
          wrap: false,
          missing: false,
          registered: true,
          nativeAlias: true,
          mixed: false,
          reverse: false,
          typed: true,
          duplicate: false,
          sameToken: false,
          crossQuote: false,
          receivedFailure: false,
          ...scenario,
        })),
    ),
  )(
    "behavior: Blue collateral quote $type: $name",
    async ({
      type,
      native,
      nativeRefund,
      wrappedDebit,
      wrappedCredit,
      tolerance,
      fail,
      wrap,
      missing,
      registered,
      nativeAlias,
      mixed,
      reverse,
      typed,
      duplicate,
      sameToken,
      crossQuote,
      receivedFailure,
    }) => {
      const wrapped: Address = "0x0000000000000000000000000000000000000004";
      const loan: Address = sameToken
        ? wrapped
        : "0x0000000000000000000000000000000000000005";
      const sameTokenBorrow =
        sameToken && (type === "blueSupplyCollateralBorrow" || crossQuote);
      const marketParams = {
        loanToken: loan,
        collateralToken: wrapped,
        oracle: zeroAddress,
        irm: zeroAddress,
        lltv: 0n,
      };
      const handle = createMockClient(mainnet);
      const fundingMarket = {
        ...marketParams,
        loanToken: wrapped,
        collateralToken: loan,
      };
      const fundingMarketId = MarketUtils.getMarketId(fundingMarket);
      mockRead(handle, {
        address: vault,
        abi: blueAbi,
        functionName: "idToMarketParams",
        result: [loan, wrapped, zeroAddress, zeroAddress, 0n],
      });
      const operation: ParsedOperationLimit = {
        type,
        marketId: MarketUtils.getMarketId(marketParams),
        assetPaid: nativeAlias ? ethAddress : wrapped,
        quote: {
          assetsPaid: 100n,
          collateralSupplied: 100n,
          ...(type === "blueSupplyCollateralBorrow"
            ? { assetsReceived: 50n, sharesMinted: 50n }
            : {}),
        },
        slippageTolerance: tolerance,
      };
      const wNative = registered ? wrapped : loan;
      const limits: ParsedOperationLimit[] = [operation];
      if (crossQuote) {
        limits.push({
          type: "blueSupplyCollateralBorrow",
          marketId: operation.marketId,
          assetPaid: ethAddress,
          quote: {
            assetsPaid: 150n,
            collateralSupplied: 100n,
            assetsReceived: 50n,
            sharesMinted: 50n,
          },
          slippageTolerance: 0n,
        });
      }
      if (duplicate) limits.push(operation);
      const operations = [
        ...(await resolveAssets({
          client: handle.client,
          morpho: vault,
          wNative,
          operations: limits,
          blockHash: `0x${"11".repeat(32)}`,
        })),
      ];
      if (mixed) {
        mockRead(handle, {
          address: vault,
          abi: blueAbi,
          functionName: "idToMarketParams",
          result: [wrapped, loan, zeroAddress, zeroAddress, 0n],
        });
        operations.push(
          ...(await resolveAssets({
            client: handle.client,
            morpho: vault,
            wNative,
            blockHash: `0x${"11".repeat(32)}`,
            operations: [
              {
                type: "blueSupply",
                marketId: fundingMarketId,
                ...(typed ? { inputs: { assets: 10n } } : {}),
                quote: { assetsPaid: 10n, sharesMinted: 10n },
                slippageTolerance: 0n,
              },
            ],
          })),
        );
      }
      if (reverse) operations.reverse();
      const plan = planStateReads({
        owner,
        morpho: vault,
        midnight: zeroAddress,
        wNative,
        operations,
        nativeValueSent: native > 0n,
      });
      const measurement = plan.operations
        .find(({ limit: plannedLimit }) => plannedLimit.type === type)
        ?.measurements.find(({ field }) => field === "assetsPaid");
      expect(measurement?.type).toBe(nativeAlias ? "native" : "balance");
      if (nativeAlias && registered && !mixed && !sameTokenBorrow) {
        expect(plan.reads).toContainEqual(
          expect.objectContaining({
            kind: "erc20.balance",
            token: wrapped,
            account: owner,
          }),
        );
        expect(measurement).toMatchObject({
          readId: expect.any(String),
          wrappedDebitOnly: true,
        });
      } else if (nativeAlias) {
        expect(measurement).toEqual({
          field: "assetsPaid",
          type: "native",
          account: owner,
          collateralPayInToken: ethAddress,
          ...(registered && (mixed || sameTokenBorrow)
            ? { nativeConversionWrapper: wrapped }
            : {}),
        });
      }
      const before = new Map<string, StateValue>();
      const after = new Map<string, StateValue>();
      for (const read of plan.reads) {
        before.set(
          read.id,
          read.kind === "morpho.position"
            ? { supplyShares: 0n, borrowShares: 0n, collateral: 0n }
            : 1000n,
        );
        after.set(
          read.id,
          read.kind === "morpho.position"
            ? mixed && read.marketId === fundingMarketId
              ? { supplyShares: 10n, borrowShares: 0n, collateral: 0n }
              : {
                  supplyShares: 0n,
                  borrowShares:
                    type === "blueSupplyCollateralBorrow" || crossQuote
                      ? 50n
                      : 0n,
                  collateral: 100n,
                }
            : read.kind === "erc20.balance" && read.token === wrapped
              ? 1000n +
                (sameTokenBorrow ? 50n : 0n) +
                wrappedCredit -
                wrappedDebit
              : 1050n,
        );
        if (
          missing &&
          read.kind === "erc20.balance" &&
          read.token === wrapped
        ) {
          after.delete(read.id);
        }
      }
      const result = findOperationSlippageFailures({
        ctx,
        operations: plan.operations,
        before,
        after,
        transfers: [
          {
            token: ethAddress,
            from: vault,
            to: owner,
            amount: nativeRefund,
            txIdx: 0,
          },
          {
            token: ethAddress,
            from: owner,
            to: wrap ? wrapped : vault,
            amount: sameTokenBorrow || wrappedCredit > 0n ? 100n : native,
            txIdx: 0,
          },
          ...(wrappedCredit > 0n
            ? [
                {
                  token: wrapped,
                  from: vault,
                  to: owner,
                  amount: wrappedCredit,
                  txIdx: 0,
                },
                {
                  token: ethAddress,
                  from: owner,
                  to: receiver,
                  amount: native - 100n,
                  txIdx: 0,
                },
              ]
            : []),
          ...(sameTokenBorrow
            ? [
                {
                  token: wrapped,
                  from: vault,
                  to: owner,
                  amount: 50n,
                  txIdx: 0,
                },
                {
                  token: ethAddress,
                  from: owner,
                  to: receiver,
                  amount: native - 100n,
                  txIdx: 0,
                },
              ]
            : []),
          {
            token: wrapped,
            from: owner,
            to: receiver,
            amount: wrappedDebit,
            txIdx: 0,
          },
          ...(wrap
            ? [
                {
                  token: wrapped,
                  from: zeroAddress,
                  to: owner,
                  amount: native,
                  txIdx: 0,
                },
                {
                  token: wrapped,
                  from: owner,
                  to: vault,
                  amount: native,
                  txIdx: 0,
                },
              ]
            : []),
        ],
        logs: [],
        morpho: vault,
        requestTransactions: [{ from: owner, value: native }],
      });
      if (missing) {
        expect(result.failures).toContainEqual(
          expect.any(SlippageCheckUnavailableError),
        );
      } else if (fail && sameTokenBorrow) {
        expect(result.failures).toContainEqual(
          expect.objectContaining({
            operationType: type,
            field: receivedFailure ? "assetsReceived" : "assetsPaid",
            observed: receivedFailure ? 50n - wrappedDebit : native,
            bound: receivedFailure ? 50n : 100n,
          }),
        );
      } else if (fail) {
        const supplyPaymentFailed = mixed && native <= 100n;
        expect(result.failures).toContainEqual(
          expect.objectContaining({
            operationType: supplyPaymentFailed ? "blueSupply" : type,
            field: "assetsPaid",
            observed: mixed
              ? supplyPaymentFailed
                ? wrappedDebit
                : native
              : native + wrappedDebit,
            bound: supplyPaymentFailed
              ? 10n
              : 100n + (100n * tolerance) / 10n ** 18n,
          }),
        );
        if (mixed && !typed) {
          expect(
            result.failures.filter(
              (failure) =>
                failure instanceof ConsumerLimitViolationError &&
                failure.field === "assetsPaid",
            ),
          ).toHaveLength(1);
        }
      } else {
        expect(result.failures).toEqual([]);
      }
    },
  );
  test.each([
    "vaultV1Withdraw",
    "vaultV2Withdraw",
    "vaultV1Redeem",
    "vaultV2Redeem",
    "vaultV2ForceWithdraw",
    "vaultV2ForceRedeem",
    "vaultV1InKindRedeem",
    "vaultV2InKindRedeem",
    "vaultV1MigrateToV2",
  ] as const)("behavior: quote-only %s keeps net balance semantics", (type) => {
    const operation: ParsedOperationLimit = {
      ...(type === "vaultV1MigrateToV2"
        ? { type, sourceVault: vault, targetVault: receiver }
        : { type, vault }),
      account: owner,
      quote: { sharesBurned: 80n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [{ limit: operation }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const id = plan.reads[0]!.id;
    expect(
      verifySlippage({
        ctx,
        operations: plan.operations,
        before: new Map([[id, 100n]]),
        after: new Map([[id, 20n]]),
        transfers: [
          { token: vault, from: zeroAddress, to: owner, amount: 20n, txIdx: 0 },
          { token: vault, from: owner, to: receiver, amount: 10n, txIdx: 0 },
        ],
        logs: [],
        morpho: zeroAddress,
        requestTransactions: [],
      })[0],
    ).toMatchObject({ checkedLimits: { quote: { sharesBurned: 80n } } });
  });
  test("behavior: exact vault burn adds back shares minted to the account", () => {
    const sharesBurned = 18790920560802140820882n;
    const minted = 22073456256335329336n;
    const operation: ParsedOperationLimit = {
      type: "vaultV2Withdraw",
      vault,
      account: owner,
      inputs: { assets: 100n },
      quote: { sharesBurned },
      derivedFields: ["sharesBurned"],
      exactFields: ["sharesBurned"],
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [{ limit: operation }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const id = plan.reads[0]!.id;
    const mint: Transfer = {
      token: vault,
      from: zeroAddress,
      to: owner,
      amount: minted,
      txIdx: 0,
    };
    const check = (transfers: readonly Transfer[]) =>
      verifySlippage({
        ctx,
        operations: plan.operations,
        before: new Map([[id, sharesBurned]]),
        after: new Map([[id, minted]]),
        transfers,
        logs: [],
        morpho: zeroAddress,
        requestTransactions: [],
      });
    expect(check([mint])[0]).toMatchObject({
      checkedLimits: { quote: { sharesBurned } },
    });
    const outgoing: Transfer = {
      token: vault,
      from: owner,
      to: receiver,
      amount: 10n,
      txIdx: 0,
    };
    expect(() => check([mint, outgoing])).toThrow(ConsumerLimitViolationError);
    for (const transfer of [
      { ...outgoing, to: zeroAddress },
      { ...outgoing, to: owner },
      { ...outgoing, from: receiver },
      { ...outgoing, token: receiver },
    ])
      expect(check([mint, transfer])).toHaveLength(1);
    for (const transfers of [
      [],
      [{ ...mint, to: receiver }],
      [{ ...mint, token: receiver }],
      [{ ...mint, from: receiver }],
    ])
      expect(() => check(transfers)).toThrow(ConsumerLimitViolationError);
  });
  test.each([
    { name: "exact burn plus an extra transfer", balanceAfter: 10n },
    { name: "smaller burn topped up by a transfer", balanceAfter: 20n },
  ])("typed vault burn rejects $name", ({ balanceAfter }) => {
    const operation: ParsedOperationLimit = {
      type: "vaultV2Redeem",
      vault,
      account: owner,
      inputs: { shares: 100n },
      quote: { sharesBurned: 100n },
      derivedFields: ["sharesBurned"],
      exactFields: ["sharesBurned"],
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [{ limit: operation }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const id = plan.reads[0]!.id;
    const check = () =>
      verifySlippage({
        ctx,
        operations: plan.operations,
        before: new Map([[id, 100n]]),
        after: new Map([[id, balanceAfter]]),
        transfers: [
          { token: vault, from: zeroAddress, to: owner, amount: 20n, txIdx: 0 },
          {
            token: vault,
            from: owner,
            to: zeroAddress,
            amount: balanceAfter === 10n ? 100n : 90n,
            txIdx: 0,
          },
          { token: vault, from: owner, to: receiver, amount: 10n, txIdx: 0 },
        ],
        logs: [],
        morpho: zeroAddress,
        requestTransactions: [],
      });
    expect(check).toThrow(ConsumerLimitViolationError);
    expect(check).toThrow(/outgoing vault-share transfer/);
    expect(check).toThrow(
      expect.objectContaining({
        field: "sharesBurned",
        check: "shareTransfer",
        expected: 0n,
        observed: 10n,
      }),
    );
  });
  test.each([
    "vaultV1Withdraw",
    "vaultV2Withdraw",
    "vaultV1Redeem",
    "vaultV2Redeem",
    "vaultV1MigrateToV2",
  ] as const)("typed %s adds subject share mints back exactly once", (type) => {
    const operation: ParsedOperationLimit = {
      ...(type === "vaultV1MigrateToV2"
        ? {
            type,
            sourceVault: vault,
            targetVault: owner,
            inputs: { shares: 100n },
          }
        : type === "vaultV1Withdraw" || type === "vaultV2Withdraw"
          ? { type, vault, inputs: { assets: 100n } }
          : { type, vault, inputs: { shares: 100n } }),
      account: receiver,
      quote: { sharesBurned: 100n },
      slippageTolerance: 0n,
      derivedFields: ["sharesBurned"],
      exactFields: ["sharesBurned"],
    };
    const plan = planStateReads({
      operations: [{ limit: operation }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const id = plan.reads[0]!.id;
    for (const minted of [0n, 15n, 120n]) {
      const transfers: Transfer[] = [
        {
          token: vault,
          from: zeroAddress,
          to: receiver,
          amount: minted / 2n,
          txIdx: 0,
        },
        {
          token: vault,
          from: zeroAddress,
          to: receiver,
          amount: minted - minted / 2n,
          txIdx: 0,
        },
        {
          token: owner,
          from: zeroAddress,
          to: receiver,
          amount: 999n,
          txIdx: 0,
        },
        { token: vault, from: zeroAddress, to: owner, amount: 999n, txIdx: 0 },
        { token: vault, from: owner, to: receiver, amount: 999n, txIdx: 0 },
      ];
      const params = {
        ctx,
        operations: plan.operations,
        before: new Map([[id, 200n]]),
        after: new Map([[id, 100n + minted]]),
        transfers,
        logs: [],
        morpho: zeroAddress,
        requestTransactions: [],
      };
      expect(verifySlippage(params)[0]?.checkedLimits.fieldChecks).toEqual({
        sharesBurned: "exact",
      });
      for (const actualBurn of [99n, 101n]) {
        expect(() =>
          verifySlippage({
            ...params,
            after: new Map([[id, 200n + minted - actualBurn]]),
          }),
        ).toThrow(ConsumerLimitViolationError);
      }
      expect(() =>
        verifySlippage({
          ...params,
          operations: [
            {
              ...plan.operations[0]!,
              limit: { ...operation, derivedFields: [], exactFields: [] },
            },
          ],
          after: new Map([[id, 99n + minted]]),
        }),
      ).toThrow(ConsumerLimitViolationError);
    }
  });

  test.each([
    "blueSupply",
    "blueWithdraw",
    "blueSupplyCollateral",
    "blueWithdrawCollateral",
    "blueBorrow",
    "blueRepay",
    "blueSupplyCollateralBorrow",
    "blueRepayWithdrawCollateral",
  ] as const)("typed %s rejects undeclared counter-side movement", (type) => {
    const marketId = `0x${"ab".repeat(32)}` as MarketId;
    const common = {
      marketId,
      account: receiver,
      quote: {},
      slippageTolerance: 0n,
    };
    const operation: ParsedOperationLimit =
      type === "blueSupplyCollateralBorrow"
        ? {
            ...common,
            type,
            inputs: { collateralAssets: 1n, borrowAssets: 1n },
          }
        : type === "blueRepayWithdrawCollateral"
          ? {
              ...common,
              type,
              inputs: { repay: { assets: 1n }, collateralAssets: 1n },
            }
          : { ...common, type, inputs: { assets: 1n } };
    const plan = planStateReads({
      operations: [{ limit: operation }],
      owner,
      morpho: vault,
      midnight: zeroAddress,
    });
    const counterSide = plan.operations[0]!.counterSide!;
    expect(counterSide.guards.map(({ field }) => field)).toEqual(
      type === "blueSupply" || type === "blueWithdraw"
        ? ["borrowShares", "collateral"]
        : type === "blueBorrow" || type === "blueRepay"
          ? ["collateral", "supplyShares"]
          : type === "blueSupplyCollateral" || type === "blueWithdrawCollateral"
            ? ["borrowShares", "supplyShares"]
            : ["supplyShares"],
    );
    expect(plan.reads).toHaveLength(1);
    expect(plan.reads[0]).toMatchObject({ owner: receiver, marketId });
    const position = { supplyShares: 50n, borrowShares: 10n, collateral: 100n };
    for (const guard of counterSide.guards) {
      const check = (
        change: bigint,
        { missing = false, quoteOnly = false } = {},
      ) =>
        verifySlippage({
          ctx,
          operations: quoteOnly
            ? planStateReads({
                operations: [
                  {
                    limit: {
                      type,
                      marketId,
                      account: receiver,
                      quote: {},
                      slippageTolerance: 0n,
                    },
                  },
                ],
                owner,
                morpho: vault,
                midnight: zeroAddress,
              }).operations
            : plan.operations,
          before: missing
            ? new Map()
            : new Map([[counterSide.readId, position]]),
          after: new Map([
            [
              counterSide.readId,
              {
                ...position,
                [guard.field]: position[guard.field] + change,
              },
            ],
          ]),
          transfers: [],
          logs: [],
          morpho: vault,
          requestTransactions: [],
        });
      const adverse = guard.direction === "increase" ? 1n : -1n;
      expect(() => check(0n)).not.toThrow();
      expect(() => check(-adverse)).not.toThrow();
      expect(() => check(adverse)).toThrow(
        expect.objectContaining({
          field: guard.field,
          check: "unchangedState",
          expected: position[guard.field],
          observed: position[guard.field] + adverse,
          bound: position[guard.field],
        }),
      );
      expect(() => check(adverse, { quoteOnly: true })).not.toThrow();
      expect(() => check(0n, { missing: true })).toThrow(
        SlippageCheckUnavailableError,
      );
    }
  });
  test.each(["assetPaid", "assetReceived"] as const)(
    "shared-wallet %s alias retains the aggregate native bound",
    (nativeOverride) => {
      const marketId = `0x${"ab".repeat(32)}` as MarketId;
      const operation: ParsedOperationLimit = {
        type: "blueSupplyCollateralBorrow",
        marketId,
        inputs: { collateralAssets: 10n, borrowAssets: 20n },
        [nativeOverride]: ethAddress,
        quote: { assetsPaid: 0n, assetsReceived: 10n },
        derivedFields: ["assetsPaid", "assetsReceived"],
        slippageTolerance: 0n,
      };
      const plan = planStateReads({
        operations: [
          { limit: operation, assetsPaid: receiver, assetsReceived: receiver },
        ],
        owner,
        morpho: vault,
        midnight: zeroAddress,
        wNative: receiver,
      });
      const position = {
        supplyShares: 50n,
        borrowShares: 10n,
        collateral: 100n,
      };
      const check = (nativePaid: bigint) =>
        verifySlippage({
          ctx,
          operations: plan.operations,
          before: new Map(
            plan.reads.map((read) => [
              read.id,
              read.kind === "morpho.position" ? position : 100n,
            ]),
          ),
          after: new Map(
            plan.reads.map((read) => [
              read.id,
              read.kind === "morpho.position" ? position : 120n,
            ]),
          ),
          transfers: [
            {
              token: ethAddress,
              from: owner,
              to: vault,
              amount: nativePaid,
              txIdx: 0,
            },
          ],
          logs: [],
          morpho: vault,
          requestTransactions: [],
        });
      expect(() => check(10n)).not.toThrow();
      expect(() => check(15n)).toThrow(ConsumerLimitViolationError);
    },
  );
  test.each(["assetsPaid", "assetsReceived"] as const)(
    "native input %s includes wrapped balance changes",
    (field) => {
      const wrapped = receiver;
      const operation: ParsedOperationLimit = {
        type: field === "assetsPaid" ? "vaultV2Deposit" : "vaultV2Withdraw",
        vault,
        inputs: { assets: 10n },
        ...(field === "assetsPaid"
          ? { assetPaid: ethAddress }
          : { assetReceived: ethAddress }),
        quote: { [field]: 10n },
        derivedFields: [field],
        exactFields: [field],
        slippageTolerance: 0n,
      };
      const plan = planStateReads({
        operations: [{ limit: operation, [field]: wrapped }],
        owner,
        morpho: vault,
        midnight: zeroAddress,
        wNative: wrapped,
      });
      const id = plan.reads[0]!.id;
      expect(plan.operations[0]!.measurements[0]).toMatchObject({
        type: "native",
        readId: id,
      });
      const paying = field === "assetsPaid";
      const check = (wrappedChange: bigint, missing = false) =>
        verifySlippage({
          ctx,
          operations: plan.operations,
          before: missing ? new Map() : new Map([[id, 100n]]),
          after: new Map([[id, 100n + wrappedChange]]),
          transfers: [
            {
              token: ethAddress,
              from: paying ? owner : vault,
              to: paying ? vault : owner,
              amount: 10n,
              txIdx: 0,
            },
          ],
          logs: [],
          morpho: vault,
          requestTransactions: [],
        });
      expect(() => check(0n)).not.toThrow();
      expect(() => check(-10n)).toThrow(ConsumerLimitViolationError);
      expect(() => check(10n)).toThrow(ConsumerLimitViolationError);
      expect(() => check(0n, true)).toThrow(SlippageCheckUnavailableError);
    },
  );
  test.each([true, false])(
    "input withdrawal rounding uses simulated evidence (explicit account: %s)",
    (explicit) => {
      const marketId = `0x${"aa".repeat(32)}` as MarketId;
      const account = explicit ? receiver : owner;
      const operation: ParsedOperationLimit = {
        type: "blueWithdraw",
        marketId,
        ...(explicit ? { account } : {}),
        inputs: { assets: 100n },
        quote: { sharesBurned: 100n },
        derivedFields: ["sharesBurned"],
        slippageTolerance: 0n,
      };
      const plan = planStateReads({
        operations: [{ limit: operation }],
        owner,
        morpho: vault,
        midnight: zeroAddress,
      });
      const id = plan.reads[0]!.id;
      const position = (supplyShares: bigint) => ({
        supplyShares,
        borrowShares: 0n,
        collateral: 0n,
      });
      const supply: RawLog = {
        address: vault,
        topics: encodeEventTopics({
          abi: blueAbi,
          eventName: "Supply",
          args: { id: marketId, caller: owner, onBehalf: owner },
        }).filter((topic): topic is Hex => typeof topic === "string"),
        data: encodeAbiParameters(parseAbiParameters("uint256, uint256"), [
          100n,
          100n,
        ]),
      };
      const withdrawal: RawLog = {
        address: vault,
        topics: encodeEventTopics({
          abi: blueAbi,
          eventName: "Withdraw",
          args: { id: marketId, onBehalf: account, receiver: account },
        }).filter((topic): topic is Hex => typeof topic === "string"),
        data: encodeAbiParameters(
          parseAbiParameters("address, uint256, uint256"),
          [account, 100n, 98n],
        ),
      };
      const check = (
        sharesBurned: bigint,
        evidence: {
          readonly logs: readonly (readonly RawLog[])[];
          readonly operations?: typeof plan.operations;
        },
      ) =>
        verifySlippage({
          ctx,
          logs: evidence.logs,
          morpho: vault,
          operations: evidence.operations ?? plan.operations,
          before: new Map([[id, position(200n)]]),
          after: new Map([[id, position(200n - sharesBurned)]]),
          transfers: [],
          requestTransactions: [],
        });
      const logs = [
        [supply, supply],
        [withdrawal, supply],
      ];
      expect(() => check(98n, { logs })).not.toThrow();
      expect(() => check(97n, { logs })).toThrow(ConsumerLimitViolationError);
      expect(() => check(99n, { logs: [[withdrawal]] })).toThrow(
        ConsumerLimitViolationError,
      );
      expect(() =>
        check(99n, { logs: [[{ ...supply, address: owner }, withdrawal]] }),
      ).toThrow(ConsumerLimitViolationError);
      const sharesMode = plan.operations.map((op) => ({
        ...op,
        limit: {
          ...operation,
          inputs: { shares: 100n },
          exactFields: ["sharesBurned"] as const,
        },
      }));
      expect(() => check(98n, { logs, operations: sharesMode })).toThrow(
        ConsumerLimitViolationError,
      );
    },
  );
  test("behavior: Midnight Blue parking requires exact sender debit despite tolerance", () => {
    const parkingLimit: ParsedOperationLimit = {
      type: "midnightSupplyBlueMakeLend",
      loanToken: vault,
      marketId:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
      callbackSalt:
        "0x2222222222222222222222222222222222222222222222222222222222222222" as Hex,
      quote: { assetsPaid: 100n, sharesMinted: 10n },
      slippageTolerance: 500_000000000000000n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: parkingLimit,
          assetsPaid: vault,
          blueBuyCallback: receiver,
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const readId = plan.reads[0]!.id;
    const positionReadId = plan.reads.find(
      ({ kind }) => kind === "morpho.position",
    )!.id;
    const input = {
      ctx,
      logs: [] as const,
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map<string, StateValue>([
        [readId, 1_000n],
        [
          positionReadId,
          { supplyShares: 0n, borrowShares: 0n, collateral: 0n },
        ],
      ]),
      after: new Map<string, StateValue>(),
      transfers: [],
      requestTransactions: [],
    };
    expect(
      verifySlippage({
        ...input,
        after: new Map<string, StateValue>([
          [readId, 900n],
          [
            positionReadId,
            { supplyShares: 7n, borrowShares: 0n, collateral: 0n },
          ],
        ]),
      })[0],
    ).toMatchObject({
      operation: "midnightSupplyBlueMakeLend",
      loanToken: vault,
    });
    expect(() =>
      verifySlippage({
        ...input,
        after: new Map<string, StateValue>([
          [readId, 900n],
          [
            positionReadId,
            { supplyShares: 0n, borrowShares: 0n, collateral: 0n },
          ],
        ]),
      }),
    ).toThrow(ConsumerLimitViolationError);
    expect(() =>
      verifySlippage({
        ...input,
        after: new Map<string, StateValue>([
          [readId, 900n],
          [
            positionReadId,
            { supplyShares: 0n, borrowShares: 0n, collateral: 0n },
          ],
        ]),
      }),
    ).toThrow("sharesMinted");
    for (const balance of [901n, 899n, 1_000n]) {
      expect(() =>
        verifySlippage({
          ...input,
          after: new Map<string, StateValue>([
            [readId, balance],
            [
              positionReadId,
              { supplyShares: 7n, borrowShares: 0n, collateral: 0n },
            ],
          ]),
        }),
      ).toThrow(ConsumerLimitViolationError);
      expect(() =>
        verifySlippage({
          ...input,
          after: new Map<string, StateValue>([
            [readId, balance],
            [
              positionReadId,
              { supplyShares: 7n, borrowShares: 0n, collateral: 0n },
            ],
          ]),
        }),
      ).toThrow(/midnightSupplyBlueMakeLend, loanToken/);
    }
  });

  test("default: no operations", () => {
    expect(
      verifySlippage({
        ctx,
        logs: [] as const,
        morpho: zeroAddress,
        operations: [],
        before: new Map(),
        after: new Map(),
        transfers: [],
        requestTransactions: [],
      }),
    ).toEqual([]);
  });
  test("behavior: recipient balance and inclusive percentage", () => {
    const plan = planStateReads({
      operations: [{ limit }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const id = plan.reads[0]!.id;
    const input = {
      ctx,
      logs: [] as const,
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map([[id, 20n]]),
      transfers: [],
      requestTransactions: [],
    };
    expect(
      verifySlippage({ ...input, after: new Map([[id, 119n]]) })[0],
    ).toMatchObject({
      account: receiver,
      checkedLimits: {
        quote: limit.quote,
        slippageTolerance: limit.slippageTolerance,
      },
    });
    expect(() =>
      verifySlippage({ ...input, after: new Map([[id, 118n]]) }),
    ).toThrow(ConsumerLimitViolationError);
    expect(() =>
      verifySlippage({ ...input, after: new Map([[id, 118n]]) }),
    ).toThrow(`Limit operation 0 (${limit.type}): slippage for`);
    expect(() =>
      verifySlippage({
        ...input,
        after: new Map([[`balance:${vault}:${owner}`, 10000n]]),
      }),
    ).toThrow(SlippageCheckUnavailableError);
    expect(() =>
      verifySlippage({
        ...input,
        after: new Map([[`balance:${vault}:${owner}`, 10000n]]),
      }),
    ).toThrow(`Limit operation 0 (${limit.type}): missing observation for`);
  });
  test("behavior: names the index of the failing operation", () => {
    const second: ParsedOperationLimit = { ...limit, vault: receiver };
    const plan = planStateReads({
      operations: [{ limit }, { limit: second }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const [first, failing] = plan.reads.map((read) => read.id);
    expect(() =>
      verifySlippage({
        ctx,
        operations: plan.operations,
        before: new Map([
          [first!, 20n],
          [failing!, 20n],
        ]),
        after: new Map([
          [first!, 119n],
          [failing!, 118n],
        ]),
        transfers: [],
        logs: [],
        morpho: zeroAddress,
        requestTransactions: [],
      }),
    ).toThrow(`Limit operation 1 (${second.type}): slippage for`);
  });
  test("behavior: native payments use net user traces and exclude other accounts/tokens", () => {
    const nativeLimit = {
      ...limit,
      quote: { assetsPaid: 10n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [{ limit: nativeLimit, assetsPaid: ethAddress }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const input = {
      ctx,
      logs: [] as const,
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map(),
      after: new Map(),
      transfers: [
        { token: ethAddress, from: owner, to: vault, amount: 12n, txIdx: 0 },
        { token: ethAddress, from: vault, to: owner, amount: 2n, txIdx: 0 },
        { token: vault, from: owner, to: receiver, amount: 1000n, txIdx: 0 },
        {
          token: ethAddress,
          from: receiver,
          to: vault,
          amount: 1000n,
          txIdx: 0,
        },
      ],
      requestTransactions: [],
    };
    expect(verifySlippage(input)[0]?.checkedLimits.quote).toEqual({
      assetsPaid: 10n,
    });
    expect(() =>
      verifySlippage({ ...input, transfers: input.transfers.slice(0, 1) }),
    ).toThrow(ConsumerLimitViolationError);
  });
  test("error: ConsumerLimitViolationError reports the observed bound violation", () => {
    const plan = planStateReads({
      operations: [{ limit }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const id = plan.reads[0]!.id;
    const error = (() => {
      try {
        verifySlippage({
          ctx,
          logs: [] as const,
          morpho: zeroAddress,
          operations: plan.operations,
          before: new Map([[id, 20n]]),
          after: new Map([[id, 118n]]),
          transfers: [],
          requestTransactions: [],
        });
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ConsumerLimitViolationError);
    expect((error as Error).message).toContain('allowed bound "99", got "98"');
    expect(error).toMatchObject({
      operationIndex: 0,
      check: "slippageTolerance",
      observed: 98n,
      bound: 99n,
    });
  });
  test("behavior: a native assetsReceived quote uses incoming traces", () => {
    const nativeLimit = {
      ...limit,
      receiver,
      quote: { assetsReceived: 10n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [{ limit: nativeLimit, assetsReceived: ethAddress }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const input = {
      ctx,
      logs: [] as const,
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map(),
      after: new Map(),
      requestTransactions: [] as { from: Address; value?: bigint }[],
    };
    expect(
      verifySlippage({
        ...input,
        transfers: [
          {
            token: ethAddress,
            from: vault,
            to: receiver,
            amount: 10n,
            txIdx: 0,
          },
        ],
      })[0]?.checkedLimits.quote,
    ).toEqual({ assetsReceived: 10n });
    const error = (() => {
      try {
        verifySlippage({ ...input, transfers: [] });
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ConsumerLimitViolationError);
    expect(error).not.toBeInstanceOf(SlippageCheckUnavailableError);
  });
  test("behavior: position shares use requested component and direction", () => {
    const operations = [
      {
        limit: {
          ...limit,
          quote: { sharesBurned: 10n },
          slippageTolerance: 0n,
        },
        measurements: [
          {
            field: "sharesBurned" as const,
            type: "position" as const,
            readId: "position",
            marketId:
              "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
            shares: "borrowShares" as const,
          },
        ],
      },
    ];
    const before = new Map<string, StateValue>([
      ["position", { supplyShares: 900n, borrowShares: 30n, collateral: 0n }],
    ]);
    const after = new Map<string, StateValue>([
      ["position", { supplyShares: 1n, borrowShares: 20n, collateral: 0n }],
    ]);
    expect(
      verifySlippage({
        ctx,
        logs: [] as const,
        morpho: zeroAddress,
        operations,
        before,
        after,
        transfers: [],
        requestTransactions: [],
      })[0]?.checkedLimits.quote,
    ).toEqual({ sharesBurned: 10n });
    expect(() =>
      verifySlippage({
        ctx,
        logs: [] as const,
        morpho: zeroAddress,
        operations,
        before,
        after: new Map(),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });
  test("behavior: debt shares minted are capped and debt shares burned are floored", () => {
    const borrow: ParsedOperationLimit = {
      type: "blueBorrow",
      marketId:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
      quote: { sharesMinted: 1000n },
      slippageTolerance: 10_000000000000000n,
    };
    const borrowOps = [
      {
        limit: borrow,
        measurements: [
          {
            field: "sharesMinted" as const,
            type: "position" as const,
            readId: "position",
            marketId:
              "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
            shares: "borrowShares" as const,
          },
        ],
      },
    ];
    const borrowBefore = new Map<string, StateValue>([
      ["position", { supplyShares: 0n, borrowShares: 0n, collateral: 0n }],
    ]);
    const input = {
      ctx,
      logs: [] as const,
      morpho: zeroAddress,
      operations: borrowOps,
      before: borrowBefore,
      transfers: [] as const,
      requestTransactions: [] as const,
    };
    // A debt `sharesMinted` quote is a cap, not a floor: +1011 exceeds the 1%
    // bound on 1000, +980 is inside it.
    expect(() =>
      verifySlippage({
        ...input,
        after: new Map([
          [
            "position",
            { supplyShares: 0n, borrowShares: 1011n, collateral: 0n },
          ],
        ]),
      }),
    ).toThrow(ConsumerLimitViolationError);
    expect(
      verifySlippage({
        ...input,
        after: new Map([
          [
            "position",
            { supplyShares: 0n, borrowShares: 980n, collateral: 0n },
          ],
        ]),
      })[0]?.checkedLimits.quote,
    ).toEqual({ sharesMinted: 1000n });

    const repay: ParsedOperationLimit = {
      type: "blueRepay",
      marketId:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
      quote: { sharesBurned: 1000n },
      slippageTolerance: 10_000000000000000n,
    };
    const repayOps = [
      {
        limit: repay,
        measurements: [
          {
            field: "sharesBurned" as const,
            type: "position" as const,
            readId: "position",
            marketId:
              "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
            shares: "borrowShares" as const,
          },
        ],
      },
    ];
    const repayBefore = new Map<string, StateValue>([
      ["position", { supplyShares: 0n, borrowShares: 2000n, collateral: 0n }],
    ]);
    // A debt `sharesBurned` quote is a floor: burning 980 is below the 1%
    // bound on 1000, burning 1000 satisfies it.
    expect(() =>
      verifySlippage({
        ctx,
        logs: [] as const,
        morpho: zeroAddress,
        operations: repayOps,
        before: repayBefore,
        after: new Map([
          [
            "position",
            { supplyShares: 0n, borrowShares: 1020n, collateral: 0n },
          ],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(ConsumerLimitViolationError);
    expect(
      verifySlippage({
        ctx,
        logs: [] as const,
        morpho: zeroAddress,
        operations: repayOps,
        before: repayBefore,
        after: new Map([
          [
            "position",
            { supplyShares: 0n, borrowShares: 1000n, collateral: 0n },
          ],
        ]),
        transfers: [],
        requestTransactions: [],
      })[0]?.checkedLimits.quote,
    ).toEqual({ sharesBurned: 1000n });
  });
  test("behavior: in-kind positions measure receiver supply shares per market", () => {
    const marketId =
      "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId;
    const inKindLimit: ParsedOperationLimit = {
      type: "vaultV2InKindRedeem",
      vault,
      quote: { positions: [{ marketId, supplyShares: 100n }] },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [{ limit: inKindLimit }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const id = plan.reads[0]!.id;
    const input = {
      ctx,
      logs: [] as const,
      morpho: zeroAddress,
      operations: plan.operations,
      transfers: [] as const,
      requestTransactions: [] as const,
    };
    expect(
      verifySlippage({
        ...input,
        before: new Map([
          [id, { supplyShares: 0n, borrowShares: 0n, collateral: 0n }],
        ]),
        after: new Map([
          [id, { supplyShares: 100n, borrowShares: 0n, collateral: 0n }],
        ]),
      })[0]?.checkedLimits.quote,
    ).toEqual({ positions: [{ marketId, supplyShares: 100n }] });
    expect(() =>
      verifySlippage({
        ...input,
        before: new Map([
          [id, { supplyShares: 0n, borrowShares: 0n, collateral: 0n }],
        ]),
        after: new Map([
          [id, { supplyShares: 99n, borrowShares: 0n, collateral: 0n }],
        ]),
      }),
    ).toThrow(ConsumerLimitViolationError);
    expect(() =>
      verifySlippage({
        ...input,
        before: new Map(),
        after: new Map(),
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });
  const forceExitTest = (
    type: "vaultV2ForceWithdraw" | "vaultV2ForceRedeem",
  ) => {
    const morpho: Address = "0x0000000000000000000000000000000000000004";
    const adapter: Address = "0x0000000000000000000000000000000000000005";
    const other: Address = "0x0000000000000000000000000000000000000006";
    const notMorpho: Address = "0x0000000000000000000000000000000000000007";
    const marketId =
      "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId;
    const otherMarket =
      "0x2222222222222222222222222222222222222222222222222222222222222222" as MarketId;
    const forceLimit: ParsedOperationLimit = {
      type,
      vault,
      quote: { penalty: 7n, deallocations: [{ marketId, assets: 993n }] },
      slippageTolerance: 0n,
    };
    const forceDeallocate = ({
      onBehalf,
      penaltyAssets,
      assets = 993n,
    }: {
      onBehalf: Address;
      penaltyAssets: bigint;
      assets?: bigint;
    }): RawLog => ({
      address: vault,
      topics: encodeEventTopics({
        abi: vaultV2Abi,
        eventName: "ForceDeallocate",
        args: { sender: owner, onBehalf },
      }).filter((topic): topic is Hex => typeof topic === "string"),
      data: encodeAbiParameters(
        parseAbiParameters(
          "address adapter, uint256 assets, bytes32[] ids, uint256 penaltyAssets",
        ),
        [adapter, assets, [marketId], penaltyAssets],
      ),
    });
    const vaultWithdraw = (logOwner: Address): RawLog => ({
      address: vault,
      topics: encodeEventTopics({
        abi: vaultV2Abi,
        eventName: "Withdraw",
        args: { sender: owner, receiver: owner, onBehalf: logOwner },
      }).filter((topic): topic is Hex => typeof topic === "string"),
      data: encodeAbiParameters(
        parseAbiParameters("uint256 assets, uint256 shares"),
        [1000n, 500n],
      ),
    });
    const withdraw = ({
      id,
      onBehalf,
      assets,
      emitter = morpho,
    }: {
      id: MarketId;
      onBehalf: Address;
      assets: bigint;
      emitter?: Address;
    }): RawLog => ({
      address: emitter,
      topics: encodeEventTopics({
        abi: blueAbi,
        eventName: "Withdraw",
        args: { id, onBehalf, receiver: vault },
      }).filter((topic): topic is Hex => typeof topic === "string"),
      data: encodeAbiParameters(
        parseAbiParameters("address caller, uint256 assets, uint256 shares"),
        [adapter, assets, 0n],
      ),
    });
    const input = {
      ctx,
      morpho,
      operations: [{ limit: forceLimit, measurements: [] as const }] as const,
      before: new Map<string, StateValue>(),
      after: new Map<string, StateValue>(),
      transfers: [] as const,
      requestTransactions: [] as const,
    };
    // Exact quote passes; a zero-penalty ForceDeallocate for another account
    // is ignored, and the liquidity withdrawal stays uncounted.
    expect(
      verifySlippage({
        ...input,
        logs: [
          [
            vaultWithdraw(owner),
            withdraw({ id: otherMarket, onBehalf: adapter, assets: 500n }),
            withdraw({ id: marketId, onBehalf: adapter, assets: 993n }),
            forceDeallocate({ onBehalf: other, penaltyAssets: 0n }),
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n }),
          ],
        ],
      })[0]?.checkedLimits.quote,
    ).toEqual({
      penalty: 7n,
      deallocations: [{ marketId, assets: 993n }],
    });
    expect(
      verifySlippage({
        ...input,
        operations: [
          {
            limit: { ...forceLimit, account: other },
            measurements: [] as const,
          },
        ],
        logs: [
          [
            vaultWithdraw(other),
            withdraw({ id: marketId, onBehalf: adapter, assets: 993n }),
            forceDeallocate({ onBehalf: other, penaltyAssets: 7n }),
          ],
        ],
      })[0]?.checkedLimits.quote,
    ).toEqual({
      penalty: 7n,
      deallocations: [{ marketId, assets: 993n }],
    });
    const summedLimit: ParsedOperationLimit = {
      ...forceLimit,
      quote: { deallocations: [{ marketId, assets: 200n }] },
    };
    const summedInput = {
      ...input,
      operations: [{ limit: summedLimit, measurements: [] as const }] as const,
      logs: [
        [
          vaultWithdraw(owner),
          withdraw({ id: marketId, onBehalf: adapter, assets: 80n }),
          forceDeallocate({
            onBehalf: owner,
            penaltyAssets: 1n,
            assets: 80n,
          }),
          withdraw({ id: marketId, onBehalf: adapter, assets: 120n }),
          forceDeallocate({
            onBehalf: owner,
            penaltyAssets: 2n,
            assets: 120n,
          }),
        ],
      ],
    };
    expect(verifySlippage(summedInput)[0]?.checkedLimits.quote).toEqual({
      deallocations: [{ marketId, assets: 200n }],
    });
    expect(() =>
      verifySlippage({
        ...summedInput,
        logs: [
          [
            vaultWithdraw(owner),
            withdraw({ id: marketId, onBehalf: adapter, assets: 80n }),
            forceDeallocate({
              onBehalf: owner,
              penaltyAssets: 1n,
              assets: 80n,
            }),
            withdraw({ id: marketId, onBehalf: adapter, assets: 121n }),
            forceDeallocate({
              onBehalf: owner,
              penaltyAssets: 2n,
              assets: 121n,
            }),
          ],
        ],
      }),
    ).toThrow(ConsumerLimitViolationError);
    // Realized penalty above the quote violates.
    expect(() =>
      verifySlippage({
        ...input,
        operations: [
          {
            limit: { ...forceLimit, quote: { penalty: 6n } },
            measurements: [] as const,
          },
        ],
        logs: [
          [
            vaultWithdraw(owner),
            withdraw({ id: marketId, onBehalf: adapter, assets: 993n }),
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n }),
          ],
        ],
      }),
    ).toThrow(ConsumerLimitViolationError);
    // Deallocating more than quoted violates.
    expect(() =>
      verifySlippage({
        ...input,
        logs: [
          [
            vaultWithdraw(owner),
            withdraw({ id: marketId, onBehalf: adapter, assets: 994n }),
            forceDeallocate({
              onBehalf: owner,
              penaltyAssets: 7n,
              assets: 994n,
            }),
          ],
        ],
      }),
    ).toThrow(ConsumerLimitViolationError);
    // A realized deallocation in an unquoted market violates.
    expect(() =>
      verifySlippage({
        ...input,
        logs: [
          [
            vaultWithdraw(owner),
            withdraw({ id: otherMarket, onBehalf: adapter, assets: 1n }),
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n, assets: 1n }),
          ],
        ],
      }),
    ).toThrow(ConsumerLimitViolationError);
    // A withdraw with a non-adapter onBehalf is ignored; a withdraw from a
    // non-Morpho emitter is ignored.
    expect(
      verifySlippage({
        ...input,
        logs: [
          [
            vaultWithdraw(owner),
            withdraw({ id: otherMarket, onBehalf: other, assets: 999n }),
            withdraw({
              id: otherMarket,
              onBehalf: adapter,
              assets: 999n,
              emitter: notMorpho,
            }),
            withdraw({ id: marketId, onBehalf: adapter, assets: 993n }),
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n }),
          ],
        ],
      })[0]?.checkedLimits.quote,
    ).toEqual({
      penalty: 7n,
      deallocations: [{ marketId, assets: 993n }],
    });
    // The vault's penalty pull can emit a same-adapter liquidity `Withdraw`
    // between the forced withdraw and the `ForceDeallocate`; the pair is the
    // preceding withdraw of the same amount, not the penalty leg.
    expect(
      verifySlippage({
        ...input,
        logs: [
          [
            withdraw({ id: marketId, onBehalf: adapter, assets: 993n }),
            withdraw({ id: otherMarket, onBehalf: adapter, assets: 7n }),
            vaultWithdraw(owner),
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n }),
          ],
        ],
      })[0]?.checkedLimits.quote,
    ).toEqual({
      penalty: 7n,
      deallocations: [{ marketId, assets: 993n }],
    });
    // A same-adapter withdraw in a different user call is not paired: the
    // force-deallocation stays unpaired and fails closed.
    expect(() =>
      verifySlippage({
        ...input,
        logs: [
          [
            vaultWithdraw(owner),
            withdraw({ id: marketId, onBehalf: adapter, assets: 993n }),
          ],
          [
            vaultWithdraw(owner),
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n }),
          ],
        ],
      }),
    ).toThrow(SlippageCheckUnavailableError);
    // A malformed matching withdraw log is an invalid response.
    expect(() =>
      verifySlippage({
        ...input,
        logs: [
          [
            vaultWithdraw(owner),
            {
              ...withdraw({ id: marketId, onBehalf: adapter, assets: 993n }),
              data: "0x12",
            },
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n }),
          ],
        ],
      }),
    ).toThrow(InvalidSimulationResponseError);
    // An unpaired ForceDeallocate (e.g. a non-Blue adapter) fails closed when
    // deallocations are quoted.
    expect(() =>
      verifySlippage({
        ...input,
        logs: [
          [
            vaultWithdraw(owner),
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n }),
          ],
        ],
      }),
    ).toThrow(SlippageCheckUnavailableError);
    // The vault's own Withdraw log must evidence the exit.
    expect(() =>
      verifySlippage({
        ...input,
        logs: [
          [
            withdraw({ id: marketId, onBehalf: adapter, assets: 993n }),
            forceDeallocate({ onBehalf: owner, penaltyAssets: 7n }),
          ],
        ],
      }),
    ).toThrow(SlippageCheckUnavailableError);
    // A pure idle exit: the vault Withdraw is present, no ForceDeallocate —
    // realized penalty is zero and a quoted market simply saw no deallocation.
    expect(
      verifySlippage({
        ...input,
        operations: [
          {
            limit: {
              ...forceLimit,
              quote: { penalty: 0n, deallocations: [{ marketId, assets: 1n }] },
            },
            measurements: [] as const,
          },
        ],
        logs: [[vaultWithdraw(owner)]],
      })[0]?.checkedLimits.quote,
    ).toEqual({ penalty: 0n, deallocations: [{ marketId, assets: 1n }] });
  };
  test.each(["vaultV2ForceWithdraw", "vaultV2ForceRedeem"] as const)(
    "behavior: force-exit penalty and deallocations come from event logs for %s",
    forceExitTest,
  );
  test("behavior: position bounds compare the absolute after-state", () => {
    const borrowLimit: ParsedOperationLimit = {
      type: "blueSupplyCollateralBorrow",
      marketId:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
      quote: { sharesMinted: 200n },
      slippageTolerance: 0n,
      position: { maxBorrowShares: 100n, minCollateral: 5n },
    };
    const plan = planStateReads({
      operations: [{ limit: borrowLimit }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const label = `Limit operation 0 (${borrowLimit.type})`;
    const id = plan.operations[0]!.positionBoundsReadId!;
    const input = {
      ctx,
      logs: [] as const,
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map<string, StateValue>([
        [id, { supplyShares: 0n, borrowShares: 50n, collateral: 3n }],
      ]),
      transfers: [] as const,
      requestTransactions: [] as const,
    };
    expect(
      verifySlippage({
        ...input,
        after: new Map<string, StateValue>([
          [id, { supplyShares: 0n, borrowShares: 100n, collateral: 5n }],
        ]),
      })[0]?.checkedLimits.position,
    ).toEqual({ maxBorrowShares: 100n, minCollateral: 5n });
    expect(() =>
      verifySlippage({
        ...input,
        after: new Map<string, StateValue>([
          [id, { supplyShares: 0n, borrowShares: 101n, collateral: 5n }],
        ]),
      }),
    ).toThrow(ConsumerLimitViolationError);
    expect(() =>
      verifySlippage({
        ...input,
        after: new Map<string, StateValue>([
          [id, { supplyShares: 0n, borrowShares: 101n, collateral: 5n }],
        ]),
      }),
    ).toThrow(
      `${label}: post-bundle position.maxBorrowShares "101" is above the maximum "100". Adjust the transaction or the bound.`,
    );
    const missingPositionPlan = planStateReads({
      operations: [
        {
          limit: { ...borrowLimit, quote: { assetsPaid: 1n } },
          assetsPaid: ethAddress,
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const missingPositionInput = {
      ...input,
      operations: missingPositionPlan.operations,
      before: new Map<string, StateValue>(),
      after: new Map<string, StateValue>(),
      transfers: [
        { token: ethAddress, from: owner, to: vault, amount: 1n, txIdx: 0 },
      ],
    };
    expect(() => verifySlippage(missingPositionInput)).toThrow(
      SlippageCheckUnavailableError,
    );
    expect(() => verifySlippage(missingPositionInput)).toThrow(
      `${label}: missing post-bundle position observation for "position"`,
    );
  });
  test("behavior: collateralSupplied is a floored minimum, collateralWithdrawn a cap", () => {
    const collateralLimit: ParsedOperationLimit = {
      type: "blueSupplyCollateral",
      marketId:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
      quote: { collateralSupplied: 1000n },
      slippageTolerance: 10_000000000000000n,
    };
    const collateralOps = [
      {
        limit: collateralLimit,
        measurements: [
          {
            field: "collateralSupplied" as const,
            type: "position" as const,
            readId: "position",
            marketId: collateralLimit.marketId,
            shares: "collateral" as const,
          },
        ],
      },
    ];
    const before = new Map<string, StateValue>([
      ["position", { supplyShares: 0n, borrowShares: 0n, collateral: 100n }],
    ]);
    const input = {
      ctx,
      logs: [] as const,
      morpho: zeroAddress,
      operations: collateralOps,
      before,
      transfers: [] as const,
      requestTransactions: [] as const,
    };
    // +1100 within 1% of 1000 passes; +989 is below the floor; no change fails.
    expect(
      verifySlippage({
        ...input,
        after: new Map([
          [
            "position",
            { supplyShares: 0n, borrowShares: 0n, collateral: 1100n },
          ],
        ]),
      })[0]?.checkedLimits.quote,
    ).toEqual({ collateralSupplied: 1000n });
    for (const after_ of [989n, 100n]) {
      expect(() =>
        verifySlippage({
          ...input,
          after: new Map([
            [
              "position",
              { supplyShares: 0n, borrowShares: 0n, collateral: after_ },
            ],
          ]),
        }),
      ).toThrow(ConsumerLimitViolationError);
    }

    const withdrawLimit: ParsedOperationLimit = {
      type: "blueWithdrawCollateral",
      marketId:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
      quote: { collateralWithdrawn: 1000n },
      slippageTolerance: 10_000000000000000n,
    };
    const withdrawOps = [
      {
        limit: withdrawLimit,
        measurements: [
          {
            field: "collateralWithdrawn" as const,
            type: "position" as const,
            readId: "position",
            marketId: withdrawLimit.marketId,
            shares: "collateral" as const,
          },
        ],
      },
    ];
    const withdrawBefore = new Map<string, StateValue>([
      ["position", { supplyShares: 0n, borrowShares: 0n, collateral: 2000n }],
    ]);
    // A cap: -1000 exactly passes; -1011 (989 left) is over the cap. A zero
    // withdrawal passes the cap — it is caught by the required assetsReceived
    // side instead (rejected at parse time).
    expect(
      verifySlippage({
        ctx,
        logs: [] as const,
        morpho: zeroAddress,
        operations: withdrawOps,
        before: withdrawBefore,
        after: new Map([
          [
            "position",
            { supplyShares: 0n, borrowShares: 0n, collateral: 1000n },
          ],
        ]),
        transfers: [],
        requestTransactions: [],
      })[0]?.checkedLimits.quote,
    ).toEqual({ collateralWithdrawn: 1000n });
    for (const after_ of [989n]) {
      expect(() =>
        verifySlippage({
          ctx,
          logs: [] as const,
          morpho: zeroAddress,
          operations: withdrawOps,
          before: withdrawBefore,
          after: new Map([
            [
              "position",
              { supplyShares: 0n, borrowShares: 0n, collateral: after_ },
            ],
          ]),
          transfers: [],
          requestTransactions: [],
        }),
      ).toThrow(ConsumerLimitViolationError);
    }
  });
  test("error: incoming native refund does not cover outgoing value evidence", () => {
    const nativeLimit = {
      ...limit,
      quote: { assetsPaid: 10n },
      slippageTolerance: 10_000000000000000n,
    };
    const plan = planStateReads({
      operations: [{ limit: nativeLimit, assetsPaid: ethAddress }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    expect(() =>
      verifySlippage({
        ctx,
        logs: [] as const,
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map(),
        after: new Map(),
        transfers: [
          {
            token: ethAddress,
            from: receiver,
            to: owner,
            amount: 2n,
            txIdx: 0,
          },
        ],
        requestTransactions: [{ from: owner, value: 10n }],
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });
});

describe("verifySlippage — Midnight collateral", () => {
  const midnight: Address = "0x0000000000000000000000000000000000000005";
  const token: Address = "0x0000000000000000000000000000000000000006";
  const marketId =
    "0x2222222222222222222222222222222222222222222222222222222222222222" as MarketId;
  const verify = (
    operationLimit: ParsedOperationLimit,
    after: { readonly spent: bigint; readonly credited: bigint },
  ) => {
    const plan = planStateReads({
      operations: [
        {
          limit: operationLimit,
          assetsPaid: token,
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const [balanceId, collateralId] = plan.reads.map((read) => read.id);
    return verifySlippage({
      ctx,
      logs: [],
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map([
        [balanceId!, 10_000n],
        [collateralId!, 5n],
      ]),
      after: new Map([
        [balanceId!, 10_000n - after.spent],
        [collateralId!, 5n + after.credited],
      ]),
      transfers: [],
      requestTransactions: [],
    });
  };
  const midnightLimit: ParsedOperationLimit = {
    type: "midnightSupplyCollateral",
    marketId,
    collateralIndex: 0n,
    account: receiver,
    quote: { assetsPaid: 1_000n, collateralSupplied: 1_000n },
    slippageTolerance: 0n,
  };

  test("behavior: checks sender debit and onBehalf credit and reports the indexed subject", () => {
    expect(verify(midnightLimit, { spent: 1_000n, credited: 1_000n })).toEqual([
      {
        operation: "midnightSupplyCollateral",
        marketId,
        collateralIndex: 0n,
        account: receiver,
        receiver: owner,
        checkedLimits: { quote: midnightLimit.quote, slippageTolerance: 0n },
      },
    ]);
  });
  test("behavior: two supplies in one bundle are checked against their aggregate quote", () => {
    const aggregate = {
      ...midnightLimit,
      quote: { assetsPaid: 3_000n, collateralSupplied: 3_000n },
    };
    expect(() =>
      verify(aggregate, { spent: 3_000n, credited: 3_000n }),
    ).not.toThrow();
    // Only one of the two supplies reached the account.
    expect(() =>
      verify(aggregate, { spent: 3_000n, credited: 1_000n }),
    ).toThrow(ConsumerLimitViolationError);
  });
  test("error: collateral credited to another owner fails the economic limit", () => {
    const error = (() => {
      try {
        verify(midnightLimit, { spent: 1_000n, credited: 0n });
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ConsumerLimitViolationError);
    expect((error as Error).message).toContain(
      'Limit operation 0 (midnightSupplyCollateral): slippage for "collateralSupplied"',
    );
  });
  test("error: a short receipt or an overspend exceeds tolerance", () => {
    expect(() =>
      verify(midnightLimit, { spent: 1_000n, credited: 999n }),
    ).toThrow(ConsumerLimitViolationError);
    expect(() =>
      verify(midnightLimit, { spent: 1_001n, credited: 1_000n }),
    ).toThrow(/slippage for "assetsPaid"/);
  });
  test.each([
    "midnightSupplyCollateral",
    "midnightSupplyCollateralMakeBorrow",
  ] as const)(
    "behavior: %s caps collateral credit at quote plus tolerance",
    (type) => {
      const operation: ParsedOperationLimit = {
        type,
        marketId,
        collateralIndex: 0n,
        account: owner,
        quote: midnightLimit.quote,
        slippageTolerance: MathLib.WAD / 10n,
      };
      expect(() =>
        verify(operation, { spent: 1000n, credited: 1100n }),
      ).not.toThrow();
      expect(() =>
        verify(operation, { spent: 1000n, credited: 1101n }),
      ).toThrow(
        expect.objectContaining({
          field: "collateralSupplied",
          check: "slippageTolerance",
          bound: 1100n,
        }),
      );
    },
  );
  test("error: a missing collateral observation fails closed", () => {
    const plan = planStateReads({
      operations: [
        {
          limit: midnightLimit,
          assetsPaid: token,
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const balanceId = plan.reads[0]!.id;
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([[balanceId, 10_000n]]),
        after: new Map([[balanceId, 9_000n]]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });
});

describe("verifySlippage — Midnight redeem", () => {
  const midnight: Address = "0x0000000000000000000000000000000000000005";
  const token: Address = "0x0000000000000000000000000000000000000006";
  const onBehalf: Address = "0x0000000000000000000000000000000000000007";
  const marketId: Hex =
    "0x3333333333333333333333333333333333333333333333333333333333333333";
  const midnightMarket = {
    chainId: 8453n,
    midnight,
    loanToken: token,
    collateralParams: [
      {
        token: "0x0000000000000000000000000000000000000009",
        lltv: 0n,
        liquidationCursor: 0n,
        oracle: zeroAddress,
      },
    ],
    maturity: 2_000_000_000n,
    rcfThreshold: 0n,
    enterGate: zeroAddress,
    liquidatorGate: zeroAddress,
  } as const;
  const redeemLimit: ParsedOperationLimit = {
    type: "midnightRedeem",
    marketId,
    account: onBehalf,
    receiver,
    quote: { assetsReceived: 1_234_567n, creditRedeemed: 1_234_567n },
    slippageTolerance: 0n,
  };
  // Accrued credit before the bundle (stored credit after fees and losses).
  const creditBefore = 5_000_003n;
  const verify = (
    operationLimit: ParsedOperationLimit,
    after: { readonly redeemed: bigint; readonly paid: bigint },
  ) => {
    const plan = planStateReads({
      operations: [
        { limit: operationLimit, assetsReceived: token, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const [creditId, balanceId] = plan.reads.map((read) => read.id);
    return verifySlippage({
      ctx,
      logs: [],
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map([
        [creditId!, creditBefore],
        [balanceId!, 7n],
      ]),
      after: new Map([
        [creditId!, creditBefore - after.redeemed],
        [balanceId!, 7n + after.paid],
      ]),
      transfers: [],
      requestTransactions: [],
    });
  };
  const violation = (run: () => unknown): Error => {
    try {
      run();
    } catch (caught) {
      return caught as Error;
    }
    throw new Error("expected a violation");
  };

  test("behavior: checks the exact accrued credit reduction and receiver payout", () => {
    expect(
      verify(redeemLimit, { redeemed: 1_234_567n, paid: 1_234_567n }),
    ).toEqual([
      {
        operation: "midnightRedeem",
        marketId,
        account: onBehalf,
        receiver,
        checkedLimits: { quote: redeemLimit.quote, slippageTolerance: 0n },
      },
    ]);
  });
  test("error: a short payout fails assetsReceived on the receiver", () => {
    const error = violation(() =>
      verify(redeemLimit, { redeemed: 1_234_567n, paid: 1_234_566n }),
    );
    expect(error).toBeInstanceOf(ConsumerLimitViolationError);
    expect(error.message).toContain(
      'Limit operation 0 (midnightRedeem): slippage for "assetsReceived"',
    );
  });
  test("error: a payout to another address leaves the intended receiver short", () => {
    expect(() =>
      verify(redeemLimit, { redeemed: 1_234_567n, paid: 0n }),
    ).toThrow(/slippage for "assetsReceived"/);
  });
  test("error: removing more credit than quoted fails creditRedeemed", () => {
    expect(() =>
      verify(redeemLimit, { redeemed: 1_234_568n, paid: 1_234_567n }),
    ).toThrow(/slippage for "creditRedeemed"/);
  });
  test("behavior: two redeems in one bundle are checked as one aggregate change", () => {
    const aggregate = {
      ...redeemLimit,
      quote: { assetsReceived: 2_000_001n, creditRedeemed: 2_000_001n },
    };
    expect(() =>
      verify(aggregate, { redeemed: 2_000_001n, paid: 2_000_001n }),
    ).not.toThrow();
    expect(() =>
      verify(aggregate, { redeemed: 2_000_001n, paid: 1_234_567n }),
    ).toThrow(ConsumerLimitViolationError);
  });
  test("behavior: maxCredit 0 requires the bundle to close the position", () => {
    const closing = {
      ...redeemLimit,
      quote: { assetsReceived: creditBefore, creditRedeemed: creditBefore },
      position: { maxCredit: 0n },
    };
    expect(
      verify(closing, { redeemed: creditBefore, paid: creditBefore })[0]
        ?.checkedLimits.position,
    ).toEqual({ maxCredit: 0n });
    const error = violation(() =>
      verify(
        { ...redeemLimit, position: { maxCredit: 0n } },
        { redeemed: 1_234_567n, paid: 1_234_567n },
      ),
    );
    expect(error).toBeInstanceOf(ConsumerLimitViolationError);
    expect(error.message).toContain(
      `post-bundle position.maxCredit "${creditBefore - 1_234_567n}" is above the maximum "0"`,
    );
  });
  test("error: a missing credit observation fails closed", () => {
    const plan = planStateReads({
      operations: [
        { limit: redeemLimit, assetsReceived: token, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const balanceId = plan.reads[1]!.id;
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([[balanceId, 0n]]),
        after: new Map([[balanceId, 1_234_567n]]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });
});

describe("verifySlippage — Midnight sells", () => {
  const midnight: Address = "0x0000000000000000000000000000000000000005";
  const token: Address = "0x0000000000000000000000000000000000000006";
  const marketId =
    "0x3333333333333333333333333333333333333333333333333333333333333333" as MarketId;
  const midnightMarket = {
    chainId: 8453n,
    midnight,
    loanToken: token,
    collateralParams: [
      {
        token: "0x0000000000000000000000000000000000000009",
        lltv: 0n,
        liquidationCursor: 0n,
        oracle: zeroAddress,
      },
    ],
    maturity: 2_000_000_000n,
    rcfThreshold: 0n,
    enterGate: zeroAddress,
    liquidatorGate: zeroAddress,
  } as const;
  const borrowLimit: ParsedOperationLimit = {
    type: "midnightTakeBorrow",
    marketId,
    receiver,
    quote: { unitsSold: 25n, assetsReceived: 10n },
    slippageTolerance: 0n,
  };
  const withdrawLimit: ParsedOperationLimit = {
    type: "midnightTakeWithdraw",
    marketId,
    receiver,
    quote: { creditRedeemed: 10n, assetsReceived: 10n },
    slippageTolerance: 0n,
  };
  test.for([
    ["within bounds", 10n, 9n, 5n, []],
    ["excess credit redeemed", 11n, 9n, 5n, ["creditRedeemed"]],
    ["short vault proceeds", 10n, 8n, 5n, ["assetsReceived"]],
    ["increased adapter debt", 10n, 9n, 6n, ["debt"]],
    ["decreased adapter debt", 10n, 9n, 4n, ["debt"]],
  ] as const)(
    "adapter sell: %s",
    ([_name, creditRedeemed, proceeds, debtAfter, fields]) => {
      const adapter = receiver;
      const plan = planStateReads({
        operations: [
          {
            limit: {
              type: "midnightAdapterSell",
              adapter,
              vault,
              marketId,
              quote: { creditRedeemed: 10n, assetsReceived: 9n },
              slippageTolerance: 0n,
            },
            assetsReceived: token,
            midnightMarket,
            parentVault: vault,
          },
        ],
        owner,
        morpho: zeroAddress,
        midnight,
      });
      const creditId = plan.reads.find(
        (read) => read.kind === "midnight.credit",
      )!.id;
      const debtId = plan.reads.find(
        (read) => read.kind === "midnight.debt",
      )!.id;
      const vaultBalanceId = plan.reads.find(
        (read) => read.kind === "erc20.balance",
      )!.id;
      const { failures, checked } = findOperationSlippageFailures({
        ctx,
        logs: [],
        morpho: zeroAddress,
        transfers: [],
        requestTransactions: [],
        operations: plan.operations,
        before: new Map([
          [creditId, 20n],
          [debtId, 5n],
          [vaultBalanceId, 100n],
        ]),
        after: new Map([
          [creditId, 20n - creditRedeemed],
          [debtId, debtAfter],
          [vaultBalanceId, 100n + proceeds],
        ]),
      });
      expect(failures).toHaveLength(fields.length);
      for (const [index, field] of fields.entries()) {
        expect(failures[index]).toBeInstanceOf(ConsumerLimitViolationError);
        expect(failures[index]).toMatchObject({ field });
      }
      if (fields.length === 0) {
        expect(checked[0]).toMatchObject({
          operation: "midnightAdapterSell",
          adapter,
          marketId,
          account: adapter,
          receiver: vault,
        });
      }
    },
  );
  describe("adapter buy", () => {
    const adapter = receiver;
    const takeEvent = getAbiItem({ abi: midnightEventsAbi, name: "Take" });
    const takeLog = (
      values: {
        readonly taker?: Address;
        readonly id_?: Hex;
        readonly offerIsBuy?: boolean;
        readonly buyerAssets?: bigint;
        readonly address?: Address;
      } = {},
    ): RawLog => {
      const args: Record<string, unknown> = {
        id_: marketId,
        maker: owner,
        taker: adapter,
        offerIsBuy: false,
        buyerAssets: 0n,
        ...values,
      };
      const data = takeEvent.inputs.filter((input) => !input.indexed);
      const fallback = (type: string) =>
        type === "address"
          ? zeroAddress
          : type === "bytes32"
            ? zeroHash
            : type === "bool"
              ? false
              : type === "bytes"
                ? "0x"
                : 0n;
      return {
        address: values.address ?? midnight,
        topics: encodeEventTopics({
          abi: [takeEvent],
          eventName: "Take",
          args: {
            id_: args.id_ as Hex,
            maker: owner,
            taker: args.taker as Address,
          },
        }) as Hex[],
        data: encodeAbiParameters(
          data,
          data.map(
            (input) => args[input.name] ?? fallback(input.type),
          ) as never,
        ),
      };
    };
    const run = ({
      logs,
      logsMissing,
      unitsBought = 10n,
    }: {
      readonly logs: readonly RawLog[];
      readonly logsMissing?: boolean;
      readonly unitsBought?: bigint;
    }) => {
      const plan = planStateReads({
        operations: [
          {
            limit: {
              type: "midnightAdapterBuy",
              adapter,
              vault,
              marketId,
              quote: { assetsPaid: 9n, unitsBought: 10n },
              slippageTolerance: 0n,
            },
            assetsPaid: token,
            midnightMarket,
            parentVault: vault,
          },
        ],
        owner,
        morpho: zeroAddress,
        midnight,
      });
      const creditId = plan.reads.find(
        (read) => read.kind === "midnight.credit",
      )!.id;
      const debtId = plan.reads.find(
        (read) => read.kind === "midnight.debt",
      )!.id;
      return findOperationSlippageFailures({
        ctx,
        logs: [logs.slice(0, 1), logs.slice(1)],
        ...(logsMissing === undefined ? {} : { logsMissing }),
        morpho: zeroAddress,
        transfers: [],
        requestTransactions: [],
        operations: plan.operations,
        before: new Map([
          [creditId, 20n],
          [debtId, 0n],
        ]),
        after: new Map([
          [creditId, 20n + unitsBought],
          [debtId, 0n],
        ]),
      });
    };
    const noise = [
      takeLog({ buyerAssets: 100n, id_: zeroHash }),
      takeLog({ buyerAssets: 100n, offerIsBuy: true }),
      takeLog({ buyerAssets: 100n, taker: owner }),
      takeLog({ buyerAssets: 100n, address: vault }),
      { address: midnight, topics: [], data: "0x" },
      { address: midnight, topics: [zeroHash], data: "0x" },
    ] satisfies RawLog[];

    test("default: sums the adapter's buy takes on the market across calls", () => {
      const { failures, checked } = run({
        logs: [
          takeLog({ buyerAssets: 5n }),
          ...noise,
          takeLog({ buyerAssets: 4n }),
        ],
      });
      expect(failures).toEqual([]);
      expect(checked[0]).toMatchObject({
        operation: "midnightAdapterBuy",
        adapter,
        marketId,
      });
    });

    test.for([
      ["overpaid takes", 10n, 10n, "assetsPaid"],
      ["short units", 9n, 9n, "unitsBought"],
    ] as const)(
      "error: %s violate the quote",
      ([_name, paid, unitsBought, field]) => {
        const { failures } = run({
          logs: [takeLog({ buyerAssets: paid })],
          unitsBought,
        });
        expect(failures).toHaveLength(1);
        expect(failures[0]).toBeInstanceOf(ConsumerLimitViolationError);
        expect(failures[0]).toMatchObject({ field });
      },
    );

    test("error: takes each under the cap overpay together", () => {
      const { failures } = run({
        logs: [
          takeLog({ buyerAssets: 5n }),
          ...noise,
          takeLog({ buyerAssets: 5n }),
        ],
      });
      expect(failures).toHaveLength(1);
      expect(failures[0]).toBeInstanceOf(ConsumerLimitViolationError);
      expect(failures[0]).toMatchObject({ field: "assetsPaid" });
    });

    test("error: missing transaction logs leave the payment unmeasured", () => {
      const { failures } = run({
        logs: [takeLog({ buyerAssets: 5n })],
        logsMissing: true,
      });
      expect(failures).toHaveLength(1);
      expect(failures[0]).toBeInstanceOf(SlippageCheckUnavailableError);
      expect(failures[0]).toMatchObject({
        field: "assetsPaid",
        reason: "missingEvent",
      });
    });

    test("error: an undecodable Take log leaves the payment unmeasured", () => {
      const malformed = { ...takeLog({ buyerAssets: 5n }), data: "0x" as Hex };
      const { failures } = run({ logs: [malformed] });
      expect(failures).toHaveLength(1);
      expect(failures[0]).toBeInstanceOf(SlippageCheckUnavailableError);
      expect(failures[0]).toMatchObject({
        field: "assetsPaid",
        reason: "unmatchedEvent",
      });
      expect(
        (failures[0] as SlippageCheckUnavailableError).cause,
      ).toBeDefined();
    });

    test.each([
      ["no logs", []],
      ["only non-matching logs", noise],
    ] as const)(
      "error: %s with no matching buy Take leave the payment unmeasured",
      (_case, logs) => {
        const { failures } = run({ logs });
        expect(failures).toHaveLength(1);
        expect(failures[0]).toBeInstanceOf(SlippageCheckUnavailableError);
        expect(failures[0]).toMatchObject({
          field: "assetsPaid",
          reason: "missingEvent",
        });
      },
    );

    test("behavior: a matching Take with zero buyerAssets passes", () => {
      expect(run({ logs: [takeLog(), ...noise] }).failures).toEqual([]);
    });
  });

  const runBorrow = (
    values: {
      creditBefore?: bigint;
      creditAfter?: bigint;
      debtBefore?: bigint;
      debtAfter?: bigint;
    } = {},
  ) => {
    const plan = planStateReads({
      operations: [
        { limit: borrowLimit, assetsReceived: token, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const creditId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )!.id;
    const debtId = plan.reads.find((read) => read.kind === "midnight.debt")!.id;
    const balanceId = plan.reads.find(
      (read) => read.kind === "erc20.balance",
    )!.id;
    return verifySlippage({
      ctx,
      logs: [],
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map([
        [creditId, values.creditBefore ?? 100n],
        [debtId, values.debtBefore ?? 50n],
        [balanceId, 20n],
      ]),
      after: new Map([
        [creditId, values.creditAfter ?? 75n],
        [debtId, values.debtAfter ?? 50n],
        [balanceId, 30n],
      ]),
      transfers: [],
      requestTransactions: [],
    });
  };

  test.each([
    [
      "credit-only",
      { creditBefore: 100n, creditAfter: 75n, debtBefore: 5n, debtAfter: 5n },
    ],
    [
      "debt-only",
      { creditBefore: 100n, creditAfter: 100n, debtBefore: 5n, debtAfter: 30n },
    ],
    [
      "crossing zero",
      { creditBefore: 50n, creditAfter: 0n, debtBefore: 40n, debtAfter: 10n },
    ],
  ])("behavior: computes net sold units for %s changes", (_name, values) => {
    expect(runBorrow(values)).toHaveLength(1);
  });

  test.each([
    [
      "debt-only overrun",
      { creditBefore: 100n, creditAfter: 100n, debtBefore: 5n, debtAfter: 31n },
    ],
    [
      "credit-to-debt overrun",
      { creditBefore: 50n, creditAfter: 0n, debtBefore: 40n, debtAfter: 66n },
    ],
  ])("error: rejects %s against the unitsSold quote", (_name, values) => {
    const verify = () => runBorrow(values);
    expect(verify).toThrow(ConsumerLimitViolationError);
    expect(verify).toThrow("unitsSold");
  });

  test("error: missing credit or debt observations fail closed", () => {
    const plan = planStateReads({
      operations: [
        { limit: borrowLimit, assetsReceived: token, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const balanceId = plan.reads.find(
      (read) => read.kind === "erc20.balance",
    )!.id;
    const creditId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )!.id;
    const debtId = plan.reads.find((read) => read.kind === "midnight.debt")!.id;
    const input = {
      ctx,
      logs: [],
      morpho: zeroAddress,
      operations: plan.operations,
      transfers: [],
      requestTransactions: [],
    } as const;
    expect(() =>
      verifySlippage({
        ...input,
        before: new Map([
          [debtId, 0n],
          [balanceId, 0n],
        ]),
        after: new Map([
          [debtId, 0n],
          [balanceId, 10n],
        ]),
      }),
    ).toThrow(SlippageCheckUnavailableError);
    expect(() =>
      verifySlippage({
        ...input,
        before: new Map([
          [creditId, 0n],
          [balanceId, 0n],
        ]),
        after: new Map([
          [creditId, 0n],
          [balanceId, 10n],
        ]),
      }),
    ).toThrow(SlippageCheckUnavailableError);

    const withdrawPlan = planStateReads({
      operations: [
        { limit: withdrawLimit, assetsReceived: token, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const withdrawCreditId = withdrawPlan.reads.find(
      (read) => read.kind === "midnight.credit",
    )!.id;
    const withdrawBalanceId = withdrawPlan.reads.find(
      (read) => read.kind === "erc20.balance",
    )!.id;
    expect(() =>
      verifySlippage({
        ...input,
        operations: withdrawPlan.operations,
        before: new Map([
          [withdrawCreditId, 10n],
          [withdrawBalanceId, 0n],
        ]),
        after: new Map([
          [withdrawCreditId, 0n],
          [withdrawBalanceId, 10n],
        ]),
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });

  test("behavior: combined collateral and loan-token pulls use one net bound with native funding", () => {
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [{ collateralIndex: 0n, token }],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
      wNative: token,
      nativeValue: 5n,
    });
    expect(plan.operations[0]?.walletBounds).toHaveLength(1);
    expect(plan.operations[0]?.walletBounds?.[0]).toMatchObject({
      token,
      account: owner,
      maxPulls: 25n,
      minProceeds: 20n,
    });
    expect(
      plan.reads.filter((read) => read.kind === "erc20.balance"),
    ).toHaveLength(1);
    const collateralReadId =
      plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
    const balanceReadId = plan.operations[0]?.walletBounds?.[0]?.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )?.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )?.id;
    expect(
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [collateralReadId!, 0n],
          [balanceReadId!, 100n],
          [creditReadId!, 100n],
          [debtReadId!, 20n],
        ]),
        after: new Map([
          [collateralReadId!, 30n],
          [balanceReadId!, 95n],
          [creditReadId!, 90n],
          [debtReadId!, 20n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toHaveLength(1);
  });

  test("error: wNative debit violates a zero-pull bound after native funding", () => {
    const wNativeToken: Address = "0x0000000000000000000000000000000000000009";
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [
            { collateralIndex: 0n, token: wNativeToken },
          ],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
      wNative: wNativeToken,
      nativeValue: 30n,
    });
    const wNativeReadId = plan.operations[0]?.walletBounds?.find(
      (bound) => bound.token === wNativeToken,
    )?.readId;
    const proceedsReadId = plan.operations[0]?.walletBounds?.find(
      (bound) => bound.token === token,
    )?.readId;
    const collateralReadId =
      plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )?.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )?.id;

    expect(
      plan.operations[0]?.walletBounds?.find(
        (bound) => bound.token === wNativeToken,
      ),
    ).toMatchObject({ maxPulls: 0n, minProceeds: 0n });
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [wNativeReadId!, 100n],
          [proceedsReadId!, 100n],
          [collateralReadId!, 0n],
          [creditReadId!, 100n],
          [debtReadId!, 20n],
        ]),
        after: new Map([
          [wNativeReadId!, 99n],
          [proceedsReadId!, 120n],
          [collateralReadId!, 30n],
          [creditReadId!, 90n],
          [debtReadId!, 20n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrowError(ConsumerLimitViolationError);
  });

  test.each([
    ["short proceeds", 94n],
    ["excess spend", 93n],
  ] as const)("error: combined limits reject %s", (_scenario, walletAfter) => {
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [{ collateralIndex: 0n, token }],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
      wNative: token,
      nativeValue: 5n,
    });
    const collateralReadId =
      plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
    const balanceReadId = plan.operations[0]?.walletBounds?.[0]?.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )?.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )?.id;
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [collateralReadId!, 0n],
          [balanceReadId!, 100n],
          [creditReadId!, 100n],
          [debtReadId!, 20n],
        ]),
        after: new Map([
          [collateralReadId!, 30n],
          [balanceReadId!, walletAfter],
          [creditReadId!, 90n],
          [debtReadId!, 20n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrowError(ConsumerLimitViolationError);
  });

  const tolerance = MathLib.WAD / 10n;
  const minimumNetChange = MathLib.wMulUp(20n, MathLib.WAD - tolerance) - 30n;

  test.each([
    [
      "at the minimum net change",
      { walletAfter: 100n + minimumNetChange, shouldThrow: false },
    ],
    [
      "one unit below the minimum",
      { walletAfter: 100n + minimumNetChange - 1n, shouldThrow: true },
    ],
  ] as const)(
    "behavior: combined same-token wallet bound handles %s",
    (_scenario, { walletAfter, shouldThrow }) => {
      const combinedLimit: ParsedOperationLimit = {
        type: "midnightSupplyCollateralTakeBorrow",
        marketId,
        receiver: owner,
        quote: {
          collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
          unitsSold: 10n,
          assetsReceived: 20n,
        },
        slippageTolerance: tolerance,
      };
      const plan = planStateReads({
        operations: [
          {
            limit: combinedLimit,
            assetsReceived: token,
            midnightMarket,
            midnightCollateralTokens: [{ collateralIndex: 0n, token }],
          },
        ],
        owner,
        morpho: zeroAddress,
        midnight,
      });
      const collateralReadId =
        plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
      const balanceReadId = plan.operations[0]?.walletBounds?.[0]?.readId;
      const creditReadId = plan.reads.find(
        (read) => read.kind === "midnight.credit",
      )?.id;
      const debtReadId = plan.reads.find(
        (read) => read.kind === "midnight.debt",
      )?.id;
      const verify = () =>
        verifySlippage({
          ctx,
          logs: [],
          morpho: zeroAddress,
          operations: plan.operations,
          before: new Map([
            [collateralReadId!, 0n],
            [balanceReadId!, 100n],
            [creditReadId!, 100n],
            [debtReadId!, 20n],
          ]),
          after: new Map([
            [collateralReadId!, 30n],
            [balanceReadId!, walletAfter],
            [creditReadId!, 90n],
            [debtReadId!, 20n],
          ]),
          transfers: [],
          requestTransactions: [],
        });
      if (shouldThrow) expect(verify).toThrowError(ConsumerLimitViolationError);
      else expect(verify).not.toThrow();
    },
  );

  test("error: tolerance does not widen a distinct collateral pull cap", () => {
    const distinctTokenTolerance = MathLib.WAD / 10n;
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: distinctTokenTolerance,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [{ collateralIndex: 0n, token: vault }],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const collateralReadId =
      plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
    const collateralBalanceReadId = plan.operations[0]?.walletBounds?.find(
      (bound) => bound.token === vault,
    )?.readId;
    const proceedsReadId = plan.operations[0]?.walletBounds?.find(
      (bound) => bound.token === token,
    )?.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )?.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )?.id;
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [collateralReadId!, 0n],
          [collateralBalanceReadId!, 100n],
          [proceedsReadId!, 100n],
          [creditReadId!, 100n],
          [debtReadId!, 20n],
        ]),
        after: new Map([
          [collateralReadId!, 30n],
          [collateralBalanceReadId!, 69n],
          [proceedsReadId!, 120n],
          [creditReadId!, 90n],
          [debtReadId!, 20n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrowError(ConsumerLimitViolationError);
  });

  test("error: a wallet-balance violation names its token and account", () => {
    const otherToken: Address = "0x0000000000000000000000000000000000000007";
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [
          { collateralIndex: 0n, assets: 30n },
          { collateralIndex: 1n, assets: 30n },
        ],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [
            { collateralIndex: 0n, token: vault },
            { collateralIndex: 1n, token: otherToken },
          ],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const supplyReads = plan.operations[0]?.collateralSupplyReads ?? [];
    const bounds = plan.operations[0]?.walletBounds ?? [];
    const readId = (wallet: Address) =>
      bounds.find((bound) => bound.token === wallet)!.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )!.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )!.id;
    // Both collateral pulls are capped at 30; only otherToken is overdrawn.
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          ...supplyReads.map((read) => [read.readId, 0n] as const),
          [readId(vault), 100n],
          [readId(otherToken), 100n],
          [readId(token), 100n],
          [creditReadId, 100n],
          [debtReadId, 20n],
        ]),
        after: new Map([
          ...supplyReads.map((read) => [read.readId, 30n] as const),
          [readId(vault), 70n],
          [readId(otherToken), 69n],
          [readId(token), 120n],
          [creditReadId, 90n],
          [debtReadId, 20n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(
      expect.objectContaining({
        field: "walletBalance",
        check: "slippageTolerance",
        expected: -30n,
        observed: -31n,
        entry: { token: otherToken, account: owner },
      }),
    );
  });

  test("error: combined limits reject a unitsSold overrun", () => {
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [{ collateralIndex: 0n, token }],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const collateralReadId =
      plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
    const balanceReadId = plan.operations[0]?.walletBounds?.[0]?.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )?.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )?.id;
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [collateralReadId!, 0n],
          [balanceReadId!, 100n],
          [creditReadId!, 100n],
          [debtReadId!, 20n],
        ]),
        after: new Map([
          [collateralReadId!, 30n],
          [balanceReadId!, 100n],
          [creditReadId!, 85n],
          [debtReadId!, 20n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrowError(ConsumerLimitViolationError);
  });

  test.each(["undefined", "empty"] as const)(
    "error: combined limits fail closed when wallet bounds are %s",
    (kind) => {
      const combinedLimit: ParsedOperationLimit = {
        type: "midnightSupplyCollateralTakeBorrow",
        marketId,
        receiver: owner,
        quote: {
          collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
          unitsSold: 10n,
          assetsReceived: 20n,
        },
        slippageTolerance: 0n,
      };
      const plan = planStateReads({
        operations: [
          {
            limit: combinedLimit,
            assetsReceived: token,
            midnightMarket,
            midnightCollateralTokens: [{ collateralIndex: 0n, token }],
          },
        ],
        owner,
        morpho: zeroAddress,
        midnight,
      });
      const plannedOperation = plan.operations[0]!;
      const operationWithoutWalletBounds =
        kind === "empty"
          ? { ...plannedOperation, walletBounds: [] }
          : (() => {
              const { walletBounds, ...operation } = plannedOperation;
              expect(walletBounds).toBeDefined();
              return operation;
            })();
      const state = new Map(plan.reads.map(({ id }) => [id, 100n] as const));
      expect(() =>
        verifySlippage({
          ctx,
          logs: [],
          morpho: zeroAddress,
          operations: [operationWithoutWalletBounds],
          before: state,
          after: state,
          transfers: [],
          requestTransactions: [],
        }),
      ).toThrow(SlippageCheckUnavailableError);
    },
  );

  test("error: combined limits fail closed when collateral evidence is missing", () => {
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [{ collateralIndex: 0n, token }],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map(),
        after: new Map(),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });

  test("error: combined limits fail closed when wallet evidence is missing", () => {
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [{ collateralIndex: 0n, token }],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const collateralReadId =
      plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )?.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )?.id;
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [collateralReadId!, 0n],
          [creditReadId!, 100n],
          [debtReadId!, 20n],
        ]),
        after: new Map([
          [collateralReadId!, 30n],
          [creditReadId!, 90n],
          [debtReadId!, 20n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });

  test("error: combined limits reject collateral credit below the exact quote", () => {
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 500_000000000000000n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [{ collateralIndex: 0n, token }],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const collateralReadId =
      plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )?.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )?.id;
    const walletReadId = plan.operations[0]?.walletBounds?.[0]?.readId;
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [collateralReadId!, 0n],
          [creditReadId!, 100n],
          [debtReadId!, 20n],
          [walletReadId!, 100n],
        ]),
        after: new Map([
          [collateralReadId!, 20n],
          [creditReadId!, 90n],
          [debtReadId!, 20n],
          [walletReadId!, 90n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(ConsumerLimitViolationError);
  });

  test("error: combined limits fail closed when only collateral evidence is missing", () => {
    const combinedLimit: ParsedOperationLimit = {
      type: "midnightSupplyCollateralTakeBorrow",
      marketId,
      receiver: owner,
      quote: {
        collateralSupplies: [{ collateralIndex: 0n, assets: 30n }],
        unitsSold: 10n,
        assetsReceived: 20n,
      },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        {
          limit: combinedLimit,
          assetsReceived: token,
          midnightMarket,
          midnightCollateralTokens: [{ collateralIndex: 0n, token }],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const collateralReadId =
      plan.operations[0]?.collateralSupplyReads?.[0]?.readId;
    const creditReadId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )?.id;
    const debtReadId = plan.reads.find(
      (read) => read.kind === "midnight.debt",
    )?.id;
    const walletReadId = plan.operations[0]?.walletBounds?.[0]?.readId;
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [creditReadId!, 100n],
          [debtReadId!, 20n],
          [walletReadId!, 100n],
        ]),
        after: new Map([
          [creditReadId!, 90n],
          [debtReadId!, 20n],
          [walletReadId!, 90n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(SlippageCheckUnavailableError);
    expect(collateralReadId).toBeDefined();
  });

  test("error: reduce-only sell rejects any bundle debt change", () => {
    const plan = planStateReads({
      operations: [
        { limit: withdrawLimit, assetsReceived: token, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const creditId = plan.reads.find(
      (read) => read.kind === "midnight.credit",
    )!.id;
    const debtId = plan.reads.find((read) => read.kind === "midnight.debt")!.id;
    const error = (() => {
      try {
        verifySlippage({
          ctx,
          logs: [],
          morpho: zeroAddress,
          operations: plan.operations,
          before: new Map([
            [creditId, 100n],
            [debtId, 20n],
          ]),
          after: new Map([
            [creditId, 90n],
            [debtId, 21n],
          ]),
          transfers: [],
          requestTransactions: [],
        });
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(ConsumerLimitViolationError);
    expect((error as Error).message).toContain(
      "Limit operation 0 (midnightTakeWithdraw)",
    );
    expect((error as Error).message).toContain("debt changed");
    expect(error).toMatchObject({
      field: "debt",
      check: "unchangedState",
      expected: 20n,
      observed: 21n,
    });
    expect((error as Error).message).not.toMatch(/transaction \d+/);
  });
});
describe("verifySlippage — Midnight buys", () => {
  const midnight: Address = "0x0000000000000000000000000000000000000005";
  const token: Address = "0x0000000000000000000000000000000000000006";
  const marketId =
    "0x4444444444444444444444444444444444444444444444444444444444444444" as MarketId;
  const midnightMarket = {
    chainId: 8453n,
    midnight,
    loanToken: token,
    collateralParams: [
      {
        token: "0x0000000000000000000000000000000000000009",
        lltv: 0n,
        liquidationCursor: 0n,
        oracle: zeroAddress,
      },
    ],
    maturity: 2_000_000_000n,
    rcfThreshold: 0n,
    enterGate: zeroAddress,
    liquidatorGate: zeroAddress,
  } as const;
  const buyLimit: ParsedOperationLimit = {
    type: "midnightTakeLend",
    marketId,
    quote: { assetsPaid: 10n, unitsBought: 25n },
    slippageTolerance: 0n,
  };
  const plan = planStateReads({
    operations: [{ limit: buyLimit, assetsPaid: token, midnightMarket }],
    owner,
    morpho: zeroAddress,
    midnight,
  });
  const creditId = plan.reads.find(
    (read) => read.kind === "midnight.credit",
  )!.id;
  const debtId = plan.reads.find((read) => read.kind === "midnight.debt")!.id;
  const balanceId = plan.reads.find(
    (read) => read.kind === "erc20.balance",
  )!.id;
  const verify = ({
    creditAfter = 125n,
    debtAfter = 50n,
    balanceAfter = 10n,
  }: {
    creditAfter?: bigint;
    debtAfter?: bigint;
    balanceAfter?: bigint;
  } = {}) =>
    verifySlippage({
      ctx,
      logs: [],
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map([
        [creditId, 100n],
        [debtId, 50n],
        [balanceId, 20n],
      ]),
      after: new Map([
        [creditId, creditAfter],
        [debtId, debtAfter],
        [balanceId, balanceAfter],
      ]),
      transfers: [],
      requestTransactions: [],
    });

  test("behavior: verifies the minimum net position increase and spend cap", () => {
    expect(verify()[0]).toMatchObject({
      operation: "midnightTakeLend",
      marketId,
      account: owner,
    });
  });
  test("error: fewer net units bought than quoted violates the buy subject", () => {
    expect(() => verify({ creditAfter: 124n })).toThrow(
      ConsumerLimitViolationError,
    );
    expect(() => verify({ creditAfter: 124n })).toThrow(
      "Limit operation 0 (midnightTakeLend): slippage for",
    );
  });
  test("error: spending over assetsPaid violates the spend cap", () => {
    expect(() => verify({ balanceAfter: 9n })).toThrow(
      ConsumerLimitViolationError,
    );
    expect(() => verify({ balanceAfter: 9n })).toThrow("assetsPaid");
  });
  test("error: missing net-position observations fail closed", () => {
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map([
          [balanceId, 20n],
          [debtId, 50n],
        ]),
        after: new Map([
          [balanceId, 10n],
          [debtId, 50n],
        ]),
        transfers: [],
        requestTransactions: [],
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });
});
describe("verifySlippage — Midnight repay-withdraw", () => {
  const midnight: Address = "0x0000000000000000000000000000000000000005";
  const token: Address = "0x0000000000000000000000000000000000000006";
  const collateralToken: Address = "0x0000000000000000000000000000000000000009";
  const marketId =
    "0x3333333333333333333333333333333333333333333333333333333333333333" as MarketId;
  const midnightMarket = {
    chainId: 8453n,
    midnight,
    loanToken: token,
    collateralParams: [
      {
        token: collateralToken,
        lltv: 0n,
        liquidationCursor: 0n,
        oracle: zeroAddress,
      },
    ],
    maturity: 2_000_000_000n,
    rcfThreshold: 0n,
    enterGate: zeroAddress,
    liquidatorGate: zeroAddress,
  } as const;
  const quote = {
    assetsPaid: 10n,
    debtRepaid: 10n,
    collateralWithdrawals: [{ collateralIndex: 0n, assets: 20n }],
  };
  const midnightLimit: ParsedRepayWithdrawLimit = {
    type: "midnightRepayWithdrawCollateral",
    marketId,
    receiver,
    quote,
    slippageTolerance: 0n,
  };
  const withdrawOnlyLimit: ParsedRepayWithdrawLimit = {
    ...midnightLimit,
    quote: {
      collateralWithdrawals: [{ collateralIndex: 0n, assets: 20n }],
    },
  };
  const run = (
    operationLimit: ParsedOperationLimit = midnightLimit,
    changes: {
      readonly debtAfter?: bigint;
      readonly creditAfter?: bigint;
      readonly collateralBefore?: bigint;
      readonly collateralAfter?: bigint;
      readonly receiverBefore?: bigint;
      readonly receiverAfter?: bigint;
      readonly paymentAfter?: bigint;
      readonly missing?:
        | "debt"
        | "credit"
        | "collateral"
        | "receiver"
        | "payment";
    } = {},
  ) => {
    const plan = planStateReads({
      operations: [
        {
          limit: operationLimit,
          assetsPaid: token,
          midnightMarket,
          midnightCollateralTokens: [
            { collateralIndex: 0n, token: collateralToken },
          ],
        },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
    });
    const before = new Map<string, bigint>();
    const after = new Map<string, bigint>();
    for (const read of plan.reads) {
      if (read.kind === "midnight.debt") {
        before.set(read.id, 100n);
        after.set(read.id, changes.debtAfter ?? 90n);
      } else if (read.kind === "midnight.credit") {
        before.set(read.id, 50n);
        after.set(read.id, changes.creditAfter ?? 50n);
      } else if (read.kind === "midnight.collateral") {
        before.set(read.id, changes.collateralBefore ?? 40n);
        after.set(read.id, changes.collateralAfter ?? 20n);
      } else if (read.kind === "erc20.balance" && read.token === token) {
        before.set(read.id, 100n);
        after.set(read.id, changes.paymentAfter ?? 90n);
      } else {
        before.set(read.id, changes.receiverBefore ?? 0n);
        after.set(read.id, changes.receiverAfter ?? 20n);
      }
    }
    if (changes.missing !== undefined) {
      const missingRead = plan.reads.find((read) => {
        if (changes.missing === "debt") return read.kind === "midnight.debt";
        if (changes.missing === "credit")
          return read.kind === "midnight.credit";
        if (changes.missing === "collateral")
          return read.kind === "midnight.collateral";
        if (changes.missing === "receiver")
          return (
            read.kind === "erc20.balance" && read.token === collateralToken
          );
        return read.kind === "erc20.balance" && read.token === token;
      });
      if (missingRead !== undefined) after.delete(missingRead.id);
    }
    return verifySlippage({
      ctx,
      logs: [],
      morpho: zeroAddress,
      operations: plan.operations,
      before,
      after,
      transfers: [],
      requestTransactions: [],
    });
  };

  test("behavior: checks repayment, debt reduction, collateral reduction, and receiver delivery", () => {
    expect(run()).toMatchObject([
      {
        operation: "midnightRepayWithdrawCollateral",
        checkedLimits: { quote, slippageTolerance: 0n },
      },
    ]);
  });

  test("error: withdraw-only repayment cannot increase sender debt", () => {
    expect(() => run(withdrawOnlyLimit, { debtAfter: 101n })).toThrowError(
      new ConsumerLimitViolationError(
        'Limit operation 0 (midnightRepayWithdrawCollateral): Midnight debt increased from "100" to "101"; a repay-withdraw without a debtRepaid quote must not increase debt. Remove the debt-increasing transaction from the bundle.',
        {
          operationIndex: 0,
          operationType: "midnightRepayWithdrawCollateral",
          field: "debt",
          check: "unchangedState",
          expected: 100n,
          observed: 101n,
          bound: 100n,
        },
      ),
    );
  });

  test("behavior: full repayment without a debtRepaid quote cannot increase sender debt", () => {
    const fullRepayLimit: ParsedRepayWithdrawLimit = {
      ...midnightLimit,
      quote: { assetsPaid: 100n },
      position: { maxDebt: 0n },
    };
    expect(() => run(fullRepayLimit, { debtAfter: 150n })).toThrowError(
      new ConsumerLimitViolationError(
        'Limit operation 0 (midnightRepayWithdrawCollateral): Midnight debt increased from "100" to "150"; a repay-withdraw without a debtRepaid quote must not increase debt. Remove the debt-increasing transaction from the bundle.',
        {
          operationIndex: 0,
          operationType: "midnightRepayWithdrawCollateral",
          field: "debt",
          check: "unchangedState",
          expected: 100n,
          observed: 150n,
          bound: 100n,
        },
      ),
    );
  });

  test("behavior: take repayment without a debtRepaid quote cannot increase sender debt", () => {
    const takeRepayLimit: ParsedRepayWithdrawLimit = {
      ...midnightLimit,
      type: "midnightTakeRepayWithdrawCollateral",
      quote: { assetsPaid: 100n },
      position: { maxDebt: 200n },
    };
    expect(() => run(takeRepayLimit, { debtAfter: 150n })).toThrowError(
      new ConsumerLimitViolationError(
        'Limit operation 0 (midnightTakeRepayWithdrawCollateral): Midnight debt increased from "100" to "150"; a repay-withdraw without a debtRepaid quote must not increase debt. Remove the debt-increasing transaction from the bundle.',
        {
          operationIndex: 0,
          operationType: "midnightTakeRepayWithdrawCollateral",
          field: "debt",
          check: "unchangedState",
          expected: 100n,
          observed: 150n,
          bound: 100n,
        },
      ),
    );
  });

  test("behavior: withdraw-only repayment allows unchanged or decreased debt", () => {
    expect(run(withdrawOnlyLimit, { debtAfter: 100n })).toHaveLength(1);
    expect(run(withdrawOnlyLimit, { debtAfter: 90n })).toHaveLength(1);
  });

  test("error: withdraw-only repayment without a debt observation fails closed", () => {
    expect(() => run(withdrawOnlyLimit, { missing: "debt" })).toThrow(
      SlippageCheckUnavailableError,
    );
  });

  test("error: debt reduction below the quote fails the whole-bundle minimum", () => {
    expect(() => run(midnightLimit, { debtAfter: 91n })).toThrow(
      /Limit operation 0 \(midnightRepayWithdrawCollateral\).*debtRepaid/,
    );
  });

  test("error: a residual final debt violates maxDebt zero after repayment", () => {
    const fullRepay: ParsedRepayWithdrawLimit = {
      ...midnightLimit,
      quote: { assetsPaid: 100n },
      position: { maxDebt: 0n },
    };
    expect(() => run(fullRepay, { debtAfter: 1n, paymentAfter: 0n })).toThrow(
      /post-bundle position\.maxDebt/,
    );
  });

  test("error: missing final debt observation for full repayment fails closed", () => {
    const fullRepay: ParsedRepayWithdrawLimit = {
      ...midnightLimit,
      quote: { assetsPaid: 100n },
      position: { maxDebt: 0n },
    };
    const runWithMissingDebt = () => run(fullRepay, { missing: "debt" });
    expect(runWithMissingDebt).toThrow(SlippageCheckUnavailableError);
    expect(runWithMissingDebt).toThrow(/missing observation for Midnight debt/);
  });

  test("behavior: exact collateral tolerance cap and minimum pass", () => {
    const tolerantLimit: ParsedOperationLimit = {
      ...midnightLimit,
      quote: {
        ...quote,
        collateralWithdrawals: [{ collateralIndex: 0n, assets: 10_000n }],
      },
      slippageTolerance: 10_000_000_000_000_000n,
    };

    expect(
      run(tolerantLimit, {
        collateralBefore: 20_000n,
        collateralAfter: 9_900n,
        receiverAfter: 9_900n,
      }),
    ).toHaveLength(1);
  });

  test.each([
    {
      name: "position decrease above the cap",
      changes: { collateralBefore: 20_000n, collateralAfter: 9_899n },
    },
    {
      name: "receiver delivery below the minimum",
      changes: {
        collateralBefore: 20_000n,
        collateralAfter: 9_900n,
        receiverAfter: 9_899n,
      },
    },
  ])("error: rejects $name beyond the 1% tolerance", ({ changes }) => {
    const tolerantLimit: ParsedOperationLimit = {
      ...midnightLimit,
      quote: {
        ...quote,
        collateralWithdrawals: [{ collateralIndex: 0n, assets: 10_000n }],
      },
      slippageTolerance: 10_000_000_000_000_000n,
    };

    expect(() => run(tolerantLimit, changes)).toThrow(
      ConsumerLimitViolationError,
    );
  });

  test("behavior: native-funded wNative repayment counts ETH and net wNative", () => {
    const wNative: Address = "0x000000000000000000000000000000000000000A";
    const operationLimit: ParsedOperationLimit = {
      ...midnightLimit,
      quote: { assetsPaid: 100n, debtRepaid: 100n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        { limit: operationLimit, assetsPaid: wNative, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
      wNative,
    });
    const before = new Map<string, bigint>();
    const after = new Map<string, bigint>();
    for (const read of plan.reads) {
      if (read.kind === "midnight.debt") {
        before.set(read.id, 100n);
        after.set(read.id, 0n);
      } else if (read.kind === "midnight.credit") {
        before.set(read.id, 50n);
        after.set(read.id, 50n);
      } else {
        before.set(read.id, 1_000n);
        after.set(read.id, 1_000n);
      }
    }
    expect(
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before,
        after,
        transfers: [
          {
            token: ethAddress,
            from: owner,
            to: zeroAddress,
            amount: 100n,
            txIdx: 0,
          },
        ],
        requestTransactions: [],
      }),
    ).toHaveLength(1);
  });

  test("error: missing wNative repayment observation fails closed", () => {
    const wNative: Address = "0x000000000000000000000000000000000000000A";
    const operationLimit: ParsedOperationLimit = {
      ...midnightLimit,
      quote: { assetsPaid: 100n, debtRepaid: 100n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        { limit: operationLimit, assetsPaid: wNative, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
      wNative,
    });
    const before = new Map<string, bigint>();
    const after = new Map<string, bigint>();
    for (const read of plan.reads) {
      if (read.kind === "midnight.debt") {
        before.set(read.id, 100n);
        after.set(read.id, 0n);
      } else if (read.kind === "midnight.credit") {
        before.set(read.id, 50n);
        after.set(read.id, 50n);
      } else {
        before.set(read.id, 1_000n);
        after.set(read.id, 900n);
      }
    }
    const wNativeRead = plan.reads.find(
      (read) => read.kind === "erc20.balance" && read.token === wNative,
    );
    expect(wNativeRead).toBeDefined();
    before.delete(wNativeRead!.id);

    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before,
        after,
        transfers: [
          {
            token: ethAddress,
            from: owner,
            to: zeroAddress,
            amount: 100n,
            txIdx: 0,
          },
        ],
        requestTransactions: [],
      }),
    ).toThrow(SlippageCheckUnavailableError);
  });

  test("error: wNative plus native repayment above the quote violates the cap", () => {
    const wNative: Address = "0x000000000000000000000000000000000000000A";
    const operationLimit: ParsedOperationLimit = {
      ...midnightLimit,
      quote: { assetsPaid: 100n, debtRepaid: 100n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        { limit: operationLimit, assetsPaid: wNative, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
      wNative,
    });
    const before = new Map<string, bigint>();
    const after = new Map<string, bigint>();
    for (const read of plan.reads) {
      if (read.kind === "midnight.debt") {
        before.set(read.id, 100n);
        after.set(read.id, 0n);
      } else if (read.kind === "midnight.credit") {
        before.set(read.id, 50n);
        after.set(read.id, 50n);
      } else {
        before.set(read.id, 1_000n);
        after.set(read.id, 939n);
      }
    }
    expect(() =>
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before,
        after,
        transfers: [
          {
            token: ethAddress,
            from: owner,
            to: zeroAddress,
            amount: 40n,
            txIdx: 0,
          },
        ],
        requestTransactions: [],
      }),
    ).toThrow(ConsumerLimitViolationError);
  });

  test("behavior: non-wNative repayment remains ERC-20-only", () => {
    const wNative: Address = "0x000000000000000000000000000000000000000A";
    const operationLimit: ParsedOperationLimit = {
      ...midnightLimit,
      quote: { assetsPaid: 100n, debtRepaid: 100n },
      slippageTolerance: 0n,
    };
    const plan = planStateReads({
      operations: [
        { limit: operationLimit, assetsPaid: token, midnightMarket },
      ],
      owner,
      morpho: zeroAddress,
      midnight,
      wNative,
    });
    expect(plan.operations[0]?.measurements).toContainEqual(
      expect.objectContaining({ field: "assetsPaid", type: "balance" }),
    );
    const before = new Map<string, bigint>();
    const after = new Map<string, bigint>();
    for (const read of plan.reads) {
      if (read.kind === "midnight.debt") {
        before.set(read.id, 100n);
        after.set(read.id, 0n);
      } else if (read.kind === "midnight.credit") {
        before.set(read.id, 50n);
        after.set(read.id, 50n);
      } else {
        before.set(read.id, 1_000n);
        after.set(read.id, 900n);
      }
    }
    expect(
      verifySlippage({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before,
        after,
        transfers: [],
        requestTransactions: [],
      }),
    ).toHaveLength(1);
  });

  test("error: later debt increase in the bundle violates the final debt bound", () => {
    const fullRepay: ParsedRepayWithdrawLimit = {
      ...midnightLimit,
      quote: { assetsPaid: 100n },
      position: { maxDebt: 0n },
    };
    expect(() => run(fullRepay, { debtAfter: 5n, paymentAfter: 0n })).toThrow(
      /post-bundle position\.maxDebt/,
    );
  });

  test("error: withdraw-all requires an empty final collateral position", () => {
    const withdrawAll: ParsedRepayWithdrawLimit = {
      ...midnightLimit,
      quote: {
        collateralWithdrawals: [{ collateralIndex: 0n, assets: 40n }],
      },
      position: { maxCollateral: [{ collateralIndex: 0n, assets: 0n }] },
    };
    expect(() =>
      run(withdrawAll, { collateralAfter: 1n, receiverAfter: 40n }),
    ).toThrow(/post-bundle position\.maxCollateral for index "0"/);
  });

  test.each([
    {
      name: "short receiver delivery",
      changes: { receiverAfter: 19n },
      message: "collateral index",
    },
    {
      name: "over-withdrawal",
      changes: { collateralAfter: 19n },
      message: "collateral index",
    },
    {
      name: "changed credit",
      changes: { creditAfter: 49n },
      message: "credit changed",
      fields: {
        field: "credit",
        check: "unchangedState",
        expected: 50n,
        observed: 49n,
      },
    },
    {
      name: "missing debt",
      changes: { missing: "debt" },
      message: "midnightRepayWithdrawCollateral",
    },
    {
      name: "missing credit",
      changes: { missing: "credit" },
      message: "midnightRepayWithdrawCollateral",
    },
    {
      name: "missing collateral position",
      changes: { missing: "collateral" },
      message: "midnightRepayWithdrawCollateral",
    },
    {
      name: "missing receiver balance",
      changes: { missing: "receiver" },
      message: "midnightRepayWithdrawCollateral",
    },
    {
      name: "missing payment balance",
      changes: { missing: "payment" },
      message: "midnightRepayWithdrawCollateral",
    },
  ] as const)("error: rejects $name", (testCase) => {
    const { changes, message } = testCase;
    const error = (() => {
      try {
        run(midnightLimit, changes);
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(
      changes.missing === undefined
        ? ConsumerLimitViolationError
        : SlippageCheckUnavailableError,
    );
    expect((error as Error).message).toContain(message);
    if ("fields" in testCase && testCase.fields !== undefined)
      expect(error).toMatchObject(testCase.fields);
  });
});

describe("findOperationSlippageFailures", () => {
  const base = {
    ctx,
    before: new Map<string, StateValue>(),
    after: new Map<string, StateValue>(),
    transfers: [],
    logs: [],
    morpho: zeroAddress,
    requestTransactions: [],
  } as const;

  test("returns empty failures and checked operations for empty and successful requests", () => {
    expect(findOperationSlippageFailures({ ...base, operations: [] })).toEqual({
      failures: [],
      checked: [],
    });
    const params = {
      ...base,
      operations: [{ limit: { ...limit, quote: {} }, measurements: [] }],
    };
    const result = findOperationSlippageFailures(params);
    expect(result.failures).toEqual([]);
    expect(result.checked).toEqual(verifySlippage(params));
    expect(result.checked).toHaveLength(1);
  });

  test("returns mixed failures in operation and field check order with unchanged facts", () => {
    const params = {
      ...base,
      before: new Map<string, StateValue>([
        ["assets", 0n],
        ["shares", 0n],
      ]),
      after: new Map<string, StateValue>([
        ["assets", -20n],
        ["shares", 1n],
      ]),
      operations: [
        {
          limit: {
            ...limit,
            quote: { assetsPaid: 10n, sharesMinted: 5n },
            slippageTolerance: 0n,
            sharePrice: { expected: MathLib.RAY, tolerance: 0n },
          },
          measurements: [
            { type: "balance", field: "assetsPaid", readId: "assets" },
            { type: "balance", field: "sharesMinted", readId: "shares" },
          ],
        },
        {
          limit: {
            ...limit,
            quote: { assetsPaid: 10n, sharesMinted: 5n },
            slippageTolerance: 0n,
          },
          measurements: [],
        },
      ] as const,
    };
    const { failures } = findOperationSlippageFailures(params);
    expect(failures).toEqual([
      expect.objectContaining({
        operationIndex: 0,
        operationType: limit.type,
        field: "assetsPaid",
        check: "slippageTolerance",
        expected: 10n,
        observed: 20n,
        tolerance: 0n,
        bound: 10n,
      }),
      expect.objectContaining({
        operationIndex: 0,
        operationType: limit.type,
        field: "sharesMinted",
        check: "slippageTolerance",
        expected: 5n,
        observed: 1n,
        tolerance: 0n,
        bound: 5n,
      }),
      expect.objectContaining({
        operationIndex: 0,
        operationType: limit.type,
        field: "sharePrice",
        check: "slippageTolerance",
        expected: MathLib.RAY,
        observed: 20n * MathLib.RAY,
        tolerance: 0n,
        bound: MathLib.RAY,
      }),
      expect.objectContaining({
        operationIndex: 1,
        operationType: limit.type,
        field: "assetsPaid",
        reason: "missingRead",
      }),
      expect.objectContaining({
        operationIndex: 1,
        operationType: limit.type,
        field: "sharesMinted",
        reason: "missingRead",
      }),
    ]);
    expect(failures[0]).toBeInstanceOf(ConsumerLimitViolationError);
    expect(failures[3]).toBeInstanceOf(SlippageCheckUnavailableError);
    expect(() => verifySlippage(params)).toThrowError(failures[0]);
  });

  test("skips dependent quote and share-price checks after a missing measurement", () => {
    const params = {
      ...base,
      operations: [
        {
          limit: {
            ...limit,
            quote: { sharesMinted: 5n },
            sharePrice: { expected: MathLib.RAY, tolerance: 0n },
          },
          measurements: [
            { type: "balance", field: "sharesMinted", readId: "missing" },
          ],
        },
      ] as const,
    };
    const { failures } = findOperationSlippageFailures(params);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      operationIndex: 0,
      operationType: limit.type,
      field: "sharesMinted",
      reason: "missingRead",
    });
    expect(() => verifySlippage(params)).toThrowError(failures[0]);
  });

  test("continues collecting across an undecodable Blue event", () => {
    const params = {
      ...base,
      morpho: vault,
      before: new Map<string, StateValue>([["shares", 0n]]),
      after: new Map<string, StateValue>([["shares", 1n]]),
      logs: [
        [
          {
            address: vault,
            topics: encodeEventTopics({
              abi: blueAbi,
              eventName: "Supply",
            }) as Hex[],
            data: "0x" as Hex,
          },
        ],
      ],
      operations: [
        {
          limit,
          measurements: [
            { type: "balance", field: "sharesMinted", readId: "shares" },
          ],
        },
        {
          limit: {
            type: "blueWithdraw",
            marketId: `0x${"11".repeat(32)}` as MarketId,
            inputs: { assets: 1n },
            quote: {},
            slippageTolerance: 0n,
          },
          measurements: [],
        },
        {
          limit,
          measurements: [
            { type: "balance", field: "sharesMinted", readId: "shares" },
          ],
        },
      ],
    } as const;
    const { failures, checked } = findOperationSlippageFailures(params);
    expect(failures).toHaveLength(3);
    expect(failures[0]).toBeInstanceOf(ConsumerLimitViolationError);
    expect(failures[0]).toMatchObject({ operationIndex: 0 });
    expect(failures[1]).toBeInstanceOf(InvalidSimulationResponseError);
    expect(failures[2]).toBeInstanceOf(ConsumerLimitViolationError);
    expect(failures[2]).toMatchObject({ operationIndex: 2 });
    expect(checked).toHaveLength(3);
    expect(() => verifySlippage(params)).toThrow(ConsumerLimitViolationError);
    expect(() =>
      verifySlippage({ ...params, operations: [params.operations[1]] }),
    ).toThrow(InvalidSimulationResponseError);
  });

  test("behavior: an undecodable Blue event still checks the withdrawal's other bounds", () => {
    const params = {
      ...base,
      morpho: vault,
      before: new Map<string, StateValue>([["received", 0n]]),
      after: new Map<string, StateValue>([["received", 1n]]),
      logs: [
        [
          {
            address: vault,
            topics: encodeEventTopics({
              abi: blueAbi,
              eventName: "Supply",
            }) as Hex[],
            data: "0x" as Hex,
          },
        ],
      ],
      operations: [
        {
          limit: {
            type: "blueWithdraw",
            marketId: `0x${"11".repeat(32)}` as MarketId,
            inputs: { assets: 1n },
            quote: { assetsReceived: 10n },
            slippageTolerance: 0n,
          },
          measurements: [
            { type: "balance", field: "assetsReceived", readId: "received" },
          ],
        },
      ],
    } as const;
    const { failures } = findOperationSlippageFailures(params);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toBeInstanceOf(InvalidSimulationResponseError);
    expect(failures[1]).toBeInstanceOf(ConsumerLimitViolationError);
    expect(failures[1]).toMatchObject({ field: "assetsReceived" });
  });

  test("collects an earlier limit failure and a later undecodable event once each", () => {
    const malformed: RawLog = {
      address: vault,
      topics: encodeEventTopics({
        abi: vaultV2Abi,
        eventName: "Withdraw",
      }) as Hex[],
      data: "0x",
    };
    const params = {
      ...base,
      before: new Map<string, StateValue>([["shares", 0n]]),
      after: new Map<string, StateValue>([["shares", 1n]]),
      logs: [[malformed]],
      operations: [
        {
          limit,
          measurements: [
            { type: "balance", field: "sharesMinted", readId: "shares" },
          ],
        },
        {
          limit: {
            type: "vaultV2ForceRedeem",
            vault,
            quote: { penalty: 1n },
            slippageTolerance: 0n,
          },
          measurements: [],
        },
      ] as const,
    };
    const collected = findOperationSlippageFailures(params).failures;
    expect(collected).toHaveLength(2);
    expect(collected[0]).toBeInstanceOf(ConsumerLimitViolationError);
    expect(
      collected.some(
        (failure) => failure instanceof InvalidSimulationResponseError,
      ),
    ).toBe(true);
    expect(() => verifySlippage(params)).toThrow(ConsumerLimitViolationError);
    expect(() =>
      verifySlippage({ ...params, operations: [params.operations[1]] }),
    ).toThrow(InvalidSimulationResponseError);
  });
});

test("slippage collection keeps independent collateral delivery checks when the position read is missing", () => {
  const params = {
    ctx,
    logs: [],
    transfers: [],
    morpho: zeroAddress,
    requestTransactions: [],
    before: new Map<string, StateValue>([
      ["debt", 0n],
      ["credit", 0n],
      ["receiver", 0n],
    ]),
    after: new Map<string, StateValue>([
      ["debt", 0n],
      ["credit", 0n],
      ["receiver", 0n],
    ]),
    operations: [
      {
        limit: {
          type: "midnightRepayWithdrawCollateral",
          marketId: `0x${"11".repeat(32)}` as Hex,
          quote: {
            collateralWithdrawals: [{ collateralIndex: 0n, assets: 10n }],
          },
          slippageTolerance: 0n,
          position: { maxCollateral: [{ collateralIndex: 0n, assets: 5n }] },
        },
        measurements: [],
        debtReadId: "debt",
        creditReadId: "credit",
        collateralReads: [
          {
            collateralIndex: 0n,
            positionReadId: "position",
            receiverBalanceReadId: "receiver",
          },
        ],
      },
    ],
  } as const;
  const { failures } = findOperationSlippageFailures(params);
  expect(failures).toEqual([
    expect.objectContaining({
      operationIndex: 0,
      operationType: "midnightRepayWithdrawCollateral",
      field: "collateralWithdrawals",
      reason: "missingRead",
    }),
    expect.objectContaining({
      operationIndex: 0,
      operationType: "midnightRepayWithdrawCollateral",
      field: "collateralWithdrawals",
      check: "slippageTolerance",
      expected: 10n,
      observed: 0n,
      tolerance: 0n,
      bound: 10n,
    }),
  ]);
  expect(() => verifySlippage(params)).toThrowError(failures[0]);
});

describe("findOperationSlippageFailures with a skipped derivation", () => {
  test("behavior: a skipped operation still reports its violated position bound", () => {
    const borrowLimit: ParsedOperationLimit = {
      type: "blueSupplyCollateralBorrow",
      marketId:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
      quote: { sharesMinted: 200n },
      slippageTolerance: 0n,
      position: { maxBorrowShares: 100n },
    };
    const plan = planStateReads({
      operations: [{ limit: borrowLimit }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    const id = plan.operations[0]!.positionBoundsReadId!;
    const { failures, checked } = findOperationSlippageFailures({
      ctx,
      logs: [],
      morpho: zeroAddress,
      operations: plan.operations,
      before: new Map(),
      after: new Map<string, StateValue>([
        [id, { supplyShares: 0n, borrowShares: 101n, collateral: 5n }],
      ]),
      transfers: [],
      requestTransactions: [],
      skippedOperationIndices: new Set([0]),
    });
    expect(checked).toEqual([]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(ConsumerLimitViolationError);
    expect(failures[0]).toMatchObject({ field: "position.maxBorrowShares" });
  });

  test("behavior: a skipped operation reports no quote or missing-bound failure", () => {
    const borrowLimit: ParsedOperationLimit = {
      type: "blueSupplyCollateralBorrow",
      marketId:
        "0x1111111111111111111111111111111111111111111111111111111111111111" as MarketId,
      quote: { sharesMinted: 200n },
      slippageTolerance: 0n,
      position: { maxBorrowShares: 100n },
    };
    const plan = planStateReads({
      operations: [{ limit: borrowLimit }],
      owner,
      morpho: zeroAddress,
      midnight: zeroAddress,
    });
    expect(
      findOperationSlippageFailures({
        ctx,
        logs: [],
        morpho: zeroAddress,
        operations: plan.operations,
        before: new Map(),
        after: new Map(),
        transfers: [],
        requestTransactions: [],
        skippedOperationIndices: new Set([0]),
      }),
    ).toEqual({ failures: [], checked: [] });
  });
});

describe("shared-read position bounds", () => {
  const marketId = `0x${"11".repeat(32)}` as MarketId;
  const entries = [
    { collateralIndex: 0n, assets: 1n },
    { collateralIndex: 1n, assets: 1n },
  ];
  const quotes = {
    blueSupply: { assetsPaid: 1n, sharesMinted: 1n },
    blueWithdraw: { assetsReceived: 1n, sharesBurned: 1n },
    blueSupplyCollateral: { assetsPaid: 1n, collateralSupplied: 1n },
    blueBorrow: { assetsReceived: 1n, sharesMinted: 1n },
    blueSupplyCollateralBorrow: {
      assetsPaid: 1n,
      assetsReceived: 1n,
      sharesMinted: 1n,
      collateralSupplied: 1n,
    },
    blueRepay: { assetsPaid: 1n, sharesBurned: 1n },
    blueWithdrawCollateral: { assetsReceived: 1n, collateralWithdrawn: 1n },
    blueRepayWithdrawCollateral: {
      assetsPaid: 1n,
      assetsReceived: 1n,
      sharesBurned: 1n,
      collateralWithdrawn: 1n,
    },
    blueRefinance: { sharesBurned: 1n, sharesMinted: 1n },
    vaultV1Deposit: { assetsPaid: 1n, sharesMinted: 1n },
    vaultV2Deposit: { assetsPaid: 1n, sharesMinted: 1n },
    vaultV1Withdraw: { assetsReceived: 1n, sharesBurned: 1n },
    vaultV2Withdraw: { assetsReceived: 1n, sharesBurned: 1n },
    vaultV1Redeem: { assetsReceived: 1n, sharesBurned: 1n },
    vaultV2Redeem: { assetsReceived: 1n, sharesBurned: 1n },
    vaultV2ForceWithdraw: { assetsReceived: 1n, sharesBurned: 1n },
    vaultV2ForceRedeem: { assetsReceived: 1n, sharesBurned: 1n },
    vaultV1InKindRedeem: {
      sharesBurned: 1n,
      positions: [{ marketId, supplyShares: 1n }],
    },
    vaultV2InKindRedeem: {
      sharesBurned: 1n,
      positions: [{ marketId, supplyShares: 1n }],
    },
    vaultV1MigrateToV2: { sharesBurned: 1n, sharesMinted: 1n },
    midnightSupplyCollateral: { assetsPaid: 1n, collateralSupplied: 1n },
    midnightSupplyCollateralBatch: { collateralSupplies: entries },
    midnightWithdrawCollateralBatch: { collateralWithdrawals: entries },
    midnightSupplyCollateralMakeBorrow: {
      assetsPaid: 1n,
      collateralSupplied: 1n,
    },
    midnightSupplyBlueMakeLend: { assetsPaid: 1n, sharesMinted: 1n },
    midnightRedeem: { assetsReceived: 1n, creditRedeemed: 1n },
    midnightTakeLend: { assetsPaid: 1n, unitsBought: 1n },
    midnightTakeBorrow: { assetsReceived: 1n, unitsSold: 1n },
    midnightTakeWithdraw: { assetsReceived: 1n, creditRedeemed: 1n },
    midnightAdapterSell: { assetsReceived: 1n, creditRedeemed: 1n },
    midnightAdapterBuy: { assetsPaid: 1n, unitsBought: 1n },
    midnightSupplyCollateralTakeBorrow: {
      assetsReceived: 1n,
      unitsSold: 1n,
      collateralSupplies: entries,
    },
    midnightRepayWithdrawCollateral: {
      assetsPaid: 1n,
      debtRepaid: 1n,
      collateralWithdrawals: entries,
    },
    midnightTakeRepayWithdrawCollateral: {
      assetsPaid: 1n,
      debtRepaid: 1n,
      collateralWithdrawals: entries,
    },
  } satisfies Record<OperationType, SlippageQuote>;

  describe.each(OPERATION_TYPES)("planned %s missing reads", (type) => {
    const takeInputs = getAbiItem({
      abi: midnightEventsAbi,
      name: "Take",
    }).inputs.filter((input) => !input.indexed);
    const adapterBuyTake: RawLog = {
      address: vault,
      topics: encodeEventTopics({
        abi: midnightEventsAbi,
        eventName: "Take",
        args: { id_: marketId, maker: receiver, taker: owner },
      }) as Hex[],
      data: encodeAbiParameters(takeInputs, [
        zeroAddress,
        zeroHash,
        false,
        zeroHash,
        zeroAddress,
        "0x",
        1n,
        0n,
        0n,
        0n,
        0n,
        0n,
        0n,
        zeroAddress,
        zeroAddress,
      ]),
    };
    test.each(["before", "after", "both"] as const)(
      "reports each read once when %s is missing",
      (missing) => {
        const operationLimit = {
          type,
          marketId,
          sourceMarketId: marketId,
          targetMarketId: `0x${"22".repeat(32)}` as MarketId,
          vault,
          adapter: owner,
          sourceVault: vault,
          targetVault: receiver,
          collateralIndex: 0n,
          loanToken: owner,
          callbackSalt: marketId,
          quote: quotes[type],
          slippageTolerance: 0n,
          ...(sharePriceMeasurement(type) === undefined
            ? {}
            : { sharePrice: { expected: MathLib.RAY, tolerance: 0n } }),
          ...(type.startsWith("blue")
            ? { position: { maxBorrowShares: 5n } }
            : type === "midnightRedeem"
              ? { position: { maxCredit: 5n } }
              : type === "midnightRepayWithdrawCollateral" ||
                  type === "midnightTakeRepayWithdrawCollateral"
                ? { position: { maxDebt: 5n, maxCollateral: entries } }
                : {}),
        } as ParsedOperationLimit;
        const plan = planStateReads({
          operations: [
            {
              limit: operationLimit,
              parentVault: vault,
              assetsPaid: vault,
              assetsReceived: receiver,
              blueBuyCallback: receiver,
              midnightMarket: {
                chainId: 1n,
                midnight: vault,
                loanToken: owner,
                collateralParams: entries.map(() => ({
                  token: receiver,
                  lltv: 0n,
                  liquidationCursor: 0n,
                  oracle: zeroAddress,
                })),
                maturity: 2_000_000_000n,
                rcfThreshold: 0n,
                enterGate: zeroAddress,
                liquidatorGate: zeroAddress,
              },
              midnightCollateralTokens: entries.map(({ collateralIndex }) => ({
                collateralIndex,
                token: receiver,
              })),
            },
          ],
          owner,
          morpho: zeroAddress,
          midnight: vault,
        });
        expect(plan.reads.length).toBeGreaterThan(0);
        for (const read of plan.reads) {
          if (read.kind === "morpho.marketParams") continue;
          const before = new Map<string, StateValue>(
            plan.reads.map((entry) => [
              entry.id,
              entry.kind === "morpho.position"
                ? { supplyShares: 10n, borrowShares: 10n, collateral: 10n }
                : 10n,
            ]),
          );
          const after = new Map(before);
          const params = {
            ctx,
            before,
            after,
            operations: plan.operations,
            logs: type === "midnightAdapterBuy" ? [[adapterBuyTake]] : [],
            transfers: [],
            morpho: zeroAddress,
            requestTransactions: [],
          };
          const baseline = findOperationSlippageFailures(params).failures;
          expect(
            baseline.filter(
              (failure) => failure instanceof SlippageCheckUnavailableError,
            ),
          ).toEqual([]);
          if (missing !== "after") before.delete(read.id);
          if (missing !== "before") after.delete(read.id);
          const { failures } = findOperationSlippageFailures(params);
          expect(() => verifySlippage(params)).toThrowError(failures[0]);
          expect(
            failures.filter(
              (failure) =>
                failure instanceof SlippageCheckUnavailableError &&
                failure.reason === "missingRead",
            ),
            `${type}: ${read.id}, missing ${missing}`,
          ).toHaveLength(1);
          if (missing === "before")
            expect(
              failures.filter(
                (failure) =>
                  failure instanceof ConsumerLimitViolationError &&
                  failure.check === "positionBound",
              ),
            ).toEqual(
              baseline.filter(
                (failure) =>
                  failure instanceof ConsumerLimitViolationError &&
                  failure.check === "positionBound",
              ),
            );
        }
      },
    );
  });

  test.each(["before", "after", "both"] as const)(
    "deduplicates a planned read shared across operations with missing %s",
    (missing) => {
      const plan = planStateReads({
        operations: (
          ["blueSupplyCollateralBorrow", "blueRepayWithdrawCollateral"] as const
        ).map((type) => ({
          limit: { type, marketId, quote: quotes[type], slippageTolerance: 0n },
          assetsPaid: vault,
          assetsReceived: receiver,
        })),
        owner,
        morpho: zeroAddress,
        midnight: vault,
      });
      const read = plan.reads.find(
        (entry) => entry.kind === "morpho.position",
      )!;
      const before = new Map<string, StateValue>(
        plan.reads.map((entry) => [
          entry.id,
          entry.kind === "morpho.position"
            ? { supplyShares: 10n, borrowShares: 10n, collateral: 10n }
            : 10n,
        ]),
      );
      const after = new Map(before);
      if (missing !== "after") before.delete(read.id);
      if (missing !== "before") after.delete(read.id);
      const params = {
        ctx,
        before,
        after,
        operations: plan.operations,
        logs: [],
        transfers: [],
        morpho: zeroAddress,
        requestTransactions: [],
      };
      const { failures } = findOperationSlippageFailures(params);
      expect(
        failures.filter(
          (failure) =>
            failure instanceof SlippageCheckUnavailableError &&
            failure.reason === "missingRead",
        ),
      ).toHaveLength(1);
      expect(failures[0]).toEqual(
        expect.objectContaining({
          operationIndex: 0,
          field: "sharesMinted",
          reason: "missingRead",
        }),
      );
      expect(() => verifySlippage(params)).toThrowError(failures[0]);
    },
  );
  test.each(["before", "after", "both"] as const)(
    "reports a planned Blue position read once when %s state is missing",
    (missing) => {
      const plan = planStateReads({
        operations: [
          {
            limit: {
              type: "blueSupply",
              marketId,
              inputs: { assets: 1n },
              quote: { assetsPaid: 1n, sharesMinted: 1n },
              slippageTolerance: 0n,
              sharePrice: { expected: MathLib.RAY, tolerance: 0n },
              position: { maxBorrowShares: 5n },
            },
            assetsPaid: vault,
          },
        ],
        owner,
        morpho: zeroAddress,
        midnight: zeroAddress,
      });
      const operation = plan.operations[0]!;
      const readId = operation.counterSide!.readId;
      expect(operation.measurements).toContainEqual(
        expect.objectContaining({
          type: "position",
          field: "sharesMinted",
          readId,
        }),
      );
      expect(operation.positionBoundsReadId).toBe(readId);
      const before = new Map<string, StateValue>(
        plan.reads.map((read) => [
          read.id,
          read.id === readId
            ? { supplyShares: 0n, borrowShares: 10n, collateral: 0n }
            : 10n,
        ]),
      );
      const after = new Map<string, StateValue>(
        plan.reads.map((read) => [
          read.id,
          read.id === readId
            ? { supplyShares: 1n, borrowShares: 10n, collateral: 0n }
            : 9n,
        ]),
      );
      if (missing !== "after") before.delete(readId);
      if (missing !== "before") after.delete(readId);
      const params = {
        ctx,
        before,
        after,
        operations: plan.operations,
        logs: [],
        transfers: [],
        morpho: zeroAddress,
        requestTransactions: [],
      };
      const { failures } = findOperationSlippageFailures(params);
      expect(failures).toEqual([
        expect.objectContaining({
          operationIndex: 0,
          operationType: "blueSupply",
          field: "position",
          reason: "missingRead",
        }),
        ...(missing === "before"
          ? [
              expect.objectContaining({
                operationIndex: 0,
                operationType: "blueSupply",
                field: "position.maxBorrowShares",
                check: "positionBound",
                expected: 5n,
                observed: 10n,
                bound: 5n,
              }),
            ]
          : []),
      ]);
      expect(() => verifySlippage(params)).toThrowError(failures[0]);
    },
  );

  const cases: readonly {
    readonly name: string;
    readonly operation: SlippageOperationReads;
    readonly value: StateValue;
    readonly unavailableField: string;
    readonly boundField: string;
  }[] = [
    {
      name: "Blue counter-side position",
      operation: {
        limit: {
          type: "blueSupply",
          marketId,
          inputs: { assets: 1n },
          quote: {},
          slippageTolerance: 0n,
          position: { maxBorrowShares: 5n },
        },
        measurements: [],
        counterSide: {
          readId: "shared",
          guards: [{ field: "borrowShares", direction: "increase" }],
        },
        positionBoundsReadId: "shared",
      },
      value: { supplyShares: 0n, borrowShares: 10n, collateral: 0n },
      unavailableField: "position",
      boundField: "position.maxBorrowShares",
    },
    {
      name: "Midnight debt-increase check",
      operation: {
        limit: {
          type: "midnightRepayWithdrawCollateral",
          marketId,
          quote: {},
          slippageTolerance: 0n,
          position: { maxDebt: 5n },
        },
        measurements: [],
        debtReadId: "shared",
        creditReadId: "credit",
      },
      value: 10n,
      unavailableField: "debt",
      boundField: "position.maxDebt",
    },
    {
      name: "Midnight credit-redeemed measurement",
      operation: {
        limit: {
          type: "midnightRedeem",
          marketId,
          quote: { creditRedeemed: 1n },
          slippageTolerance: 0n,
          position: { maxCredit: 5n },
        },
        measurements: [
          { type: "balance", field: "creditRedeemed", readId: "shared" },
        ],
        creditReadId: "shared",
        positionBoundsReadId: "shared",
      },
      value: 10n,
      unavailableField: "creditRedeemed",
      boundField: "position.maxCredit",
    },
  ];

  describe.each(cases)(
    "$name",
    ({ operation, value, unavailableField, boundField }) => {
      test.each(["before", "after", "both", "neither"] as const)(
        "missing %s state suppresses only dependent unavailable bounds",
        (missing) => {
          const before = new Map<string, StateValue>([["credit", 0n]]);
          const after = new Map<string, StateValue>([["credit", 0n]]);
          if (missing !== "before" && missing !== "both")
            before.set("shared", value);
          if (missing !== "after" && missing !== "both")
            after.set("shared", value);
          const params = {
            ctx,
            before,
            after,
            operations: [operation],
            logs: [],
            transfers: [],
            morpho: zeroAddress,
            requestTransactions: [],
          };
          const { failures } = findOperationSlippageFailures(params);
          const expected = [];
          if (missing !== "neither")
            expected.push(
              expect.objectContaining({
                operationIndex: 0,
                operationType: operation.limit.type,
                field: unavailableField,
                reason: "missingRead",
              }),
            );
          if (missing === "before" || missing === "neither")
            expected.push(
              expect.objectContaining({
                operationIndex: 0,
                operationType: operation.limit.type,
                field: boundField,
                check: "positionBound",
                expected: 5n,
                observed: 10n,
                bound: 5n,
              }),
            );
          expect(failures).toEqual(expected);
          expect(() => verifySlippage(params)).toThrowError(failures[0]);
        },
      );
    },
  );

  test("does not suppress a bound backed by a different missing read", () => {
    const operation = cases[0]!.operation;
    const params = {
      ctx,
      before: new Map<string, StateValue>(),
      after: new Map<string, StateValue>(),
      operations: [{ ...operation, positionBoundsReadId: "different" }],
      logs: [],
      transfers: [],
      morpho: zeroAddress,
      requestTransactions: [],
    };
    const { failures } = findOperationSlippageFailures(params);
    expect(failures).toHaveLength(2);
    expect(
      failures.map((failure) =>
        "field" in failure ? failure.field : undefined,
      ),
    ).toEqual(["position", "position"]);
    expect(() => verifySlippage(params)).toThrowError(failures[0]);
  });
});
