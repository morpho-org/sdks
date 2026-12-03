import {
  AccrualVaultV2,
  AccrualVaultV2MorphoMarketV1AdapterV2,
  type IVaultV2Allocation,
  Market,
  MarketParams,
  MathLib,
  VaultV2MorphoMarketV1AdapterV2,
} from "@morpho-org/blue-sdk";
import {
  getChainAddress,
  isShippedZeroExLeverageBundle,
} from "@morpho-org/morpho-ts";
import { createMockClient } from "@morpho-org/test/mock";
import {
  type Address,
  decodeFunctionData,
  erc20Abi,
  type Hash,
  isAddressEqual,
  maxUint256,
  numberToHex,
  toHex,
  zeroAddress,
} from "viem";
import { base, mainnet } from "viem/chains";
import { beforeAll, describe, expect, test, vi } from "vitest";
import {
  LEVER_SLIPPAGE,
  LEVER_TIMESTAMP,
  leverMarketParams,
  makeLeverData,
  makeLeverQuote,
  WETH_USDC_PRICE,
  wNativeLeverMarketParams,
} from "../../../test/fixtures/lever.js";
import {
  registerZeroExFixtureBundle,
  zeroExFixture,
} from "../../../test/fixtures/zeroExQuote.js";
import {
  shipZeroExLeverageBundle,
  unshipZeroExLeverageBundle,
} from "../../../test/helpers/shippedZeroExLeverageBundle.js";
import { zeroExLeverageBundlesV1Abi } from "../../abis.js";
import { blueLever } from "../../actions/blue/lever.js";
import { morphoViemExtension } from "../../client/index.js";
import { LEVERAGE_MAX_REALLOCATION_PENALTY } from "../../helpers/constant.js";
import {
  AccrualPositionUserMismatchError,
  ChainIdMismatchError,
  ExpiredDeadlineError,
  InvalidBigIntInputError,
  LeverageQuoteSlippageMismatchError,
  LeverageReallocationExceedsBorrowError,
  LeverageReallocationOutsideCapsError,
  LeverageSlippageAboveLimitError,
  LeverageWorstFillLtvError,
  MarketIdMismatchError,
  NegativeInputError,
  type VaultV2BlueReallocation,
  type ZeroExQuote,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTxOriginMismatchError,
} from "../../types/index.js";
import { VaultV2BlueReallocationData } from "../vaultV2BlueReallocationData.js";
import type { BlueLeverageData } from "./blue.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const { chainId, bundle, user } = zeroExFixture;
const vault: Address = "0x0000000000000000000000000000000000000456";
const adapter: Address = "0x0000000000000000000000000000000000000123";
const penalty = MathLib.WAD / 1_000n;

beforeAll(() => {
  registerZeroExFixtureBundle();
});

/**
 * Allocator state the leverage guard accepts for idle reallocations from `vault`, with a planner stub
 * that moves `plan(borrow)` from idle, half of the requested borrow by default.
 */
const plannerData = (plan = (borrow: bigint) => borrow / 2n) => {
  const planner = vi.fn(
    (
      _marketId: string,
      options: {
        readonly operation?: { readonly amount: bigint };
        readonly reallocatableVaults?: Iterable<Address>;
        readonly capAccrualBuffer?: unknown;
      },
    ) => ({
      reallocations: [
        {
          vault,
          from: { type: "idle" },
          to: { adapter },
          assets: plan(options.operation?.amount ?? 0n),
          penalty,
        },
      ] satisfies VaultV2BlueReallocation[],
      data: undefined,
    }),
  );
  const data = {
    chainId,
    vaults: { [vault]: {} },
    publicAllocatorConfigs: { [vault]: { canPullFromIdle: true, penalty } },
    activeAdapters: { [vault]: new Set([adapter]) },
    marketPublicAllocatorConfigs: {
      [vault]: {
        [VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
          adapter,
          leverMarketParams,
        )]: {
          vault,
          adapter,
          absoluteCap: 10n ** 15n,
          canPullFromMarket: false,
        },
      },
    },
    blueBalances: {},
    computeVaultV2BlueReallocations: planner,
    ...capStub(() => false),
  } as unknown as VaultV2BlueReallocationData;
  return { data, planner };
};

/** Cap replay stubs that refuse every leg whose amount `refuses` rejects, whatever the earlier legs. */
function capStub(refuses: (assets: bigint) => boolean) {
  return {
    findVaultV2BlueReallocationOutsideCaps: ({
      reallocations,
    }: {
      readonly reallocations: readonly VaultV2BlueReallocation[];
    }) => reallocations.find(({ assets }) => refuses(assets)),
    findVaultV2BlueReallocationFittingAssets: ({
      amounts,
    }: {
      readonly amounts: Iterable<bigint>;
    }) => {
      for (const assets of amounts) {
        if (!refuses(assets)) {
          return assets;
        }
      }
      return undefined;
    },
  };
}

/** Lever leverage data with `reallocationData` (no vaults by default) and `liquidity` left on the market. */
const makeLeverageData = (
  reallocationData?: VaultV2BlueReallocationData,
  liquidity?: bigint,
): BlueLeverageData => {
  const leverageData = makeLeverData({ liquidity });
  return {
    ...leverageData,
    bundle,
    market: leverageData.position.market,
    reallocationData:
      reallocationData ??
      ({ chainId, vaults: {} } as unknown as VaultV2BlueReallocationData),
  };
};

/**
 * Stub-planner Lever leverage data with `liquidity` of market liquidity (600 USDC by default), whose plan is a `marketAssets` leg from another market followed by an idle leg of the whole requested borrow.
 */
const mixedPlanData = (
  marketAssets: bigint,
  liquidity = 600_000_000n,
): BlueLeverageData => {
  const sourceParams = new MarketParams({
    ...leverMarketParams,
    collateralToken: "0x0000000000000000000000000000000000000789",
  });
  const capId = (params: MarketParams) =>
    VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(adapter, params);
  const { data } = plannerData();
  return makeLeverageData(
    {
      ...data,
      marketPublicAllocatorConfigs: {
        [vault]: {
          [capId(leverMarketParams)]: {
            vault,
            adapter,
            absoluteCap: 10n ** 15n,
            canPullFromMarket: false,
          },
          [capId(sourceParams)]: {
            vault,
            adapter,
            absoluteCap: 10n ** 15n,
            canPullFromMarket: true,
          },
        },
      },
      blueBalances: {},
      computeVaultV2BlueReallocations: (
        _marketId: string,
        options: { readonly operation: { readonly amount: bigint } },
      ) => ({
        reallocations: [
          {
            vault,
            from: { type: "market", adapter, marketParams: sourceParams },
            to: { adapter },
            assets: marketAssets,
            penalty,
          },
          {
            vault,
            from: { type: "idle" },
            to: { adapter },
            assets: options.operation.amount,
            penalty,
          },
        ] satisfies VaultV2BlueReallocation[],
        data: undefined,
      }),
    } as unknown as VaultV2BlueReallocationData,
    liquidity,
  );
};

/**
 * Real planner state for a Lever market with `liquidity` left (none by default): one Vault V2 with `idle` (10,000 USDC by default)
 * and `sourceSupply` supplied to another USDC market, both behind a `rate` penalty (0.1% by default), and Blue holding
 * `blueBalance` of the loan token. The adapter's own cap id, shared by both markets, has a
 * `sharedRelativeCap` (100% by default).
 */
const paidData = ({
  blueBalance,
  idle = 10_000_000_000n,
  sourceSupply = 0n,
  rate = penalty,
  liquidity = 0n,
  sharedRelativeCap = MathLib.WAD,
}: {
  readonly blueBalance: bigint;
  readonly idle?: bigint;
  readonly sourceSupply?: bigint;
  readonly rate?: bigint;
  readonly liquidity?: bigint;
  readonly sharedRelativeCap?: bigint;
}): BlueLeverageData => {
  const leverageData = makeLeverData({ liquidity });
  const { market } = leverageData.position;
  const sourceParams = new MarketParams({
    ...leverMarketParams,
    collateralToken: "0x0000000000000000000000000000000000000789",
  });
  const sourceMarket = new Market({
    params: sourceParams,
    totalSupplyAssets: sourceSupply,
    totalSupplyShares: sourceSupply * 1_000_000n,
    totalBorrowAssets: 0n,
    totalBorrowShares: 0n,
    lastUpdate: LEVER_TIMESTAMP,
    fee: 0n,
  });
  const vaultAdapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
    {
      address: adapter,
      parentVault: vault,
      skimRecipient: zeroAddress,
      marketIds: [market.id, sourceMarket.id],
      adaptiveCurveIrm: leverMarketParams.irm,
      supplyShares: {
        [market.id]: 0n,
        [sourceMarket.id]: sourceSupply * 1_000_000n,
      },
    },
    [market, sourceMarket],
  );
  const allocations: Record<Hash, IVaultV2Allocation> = {};
  const sourceIds = vaultAdapter.ids(sourceParams);
  for (const [params, allocation] of [
    [leverMarketParams, 0n],
    [sourceParams, sourceSupply],
  ] as const) {
    for (const id of vaultAdapter.ids(params)) {
      allocations[id] = {
        id,
        absoluteCap: 10n ** 15n,
        relativeCap:
          vaultAdapter.ids(leverMarketParams).includes(id) &&
          sourceIds.includes(id)
            ? sharedRelativeCap
            : MathLib.WAD,
        allocation: (allocations[id]?.allocation ?? 0n) + allocation,
      };
    }
  }
  const capId = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
    adapter,
    leverMarketParams,
  );
  const sourceCapId = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
    adapter,
    sourceParams,
  );
  const totalAssets = idle + sourceSupply;
  const reallocationData = new VaultV2BlueReallocationData({
    chainId,
    timestamp: LEVER_TIMESTAMP,
    blueBalances: { [leverMarketParams.loanToken]: blueBalance },
    markets: { [market.id]: market, [sourceMarket.id]: sourceMarket },
    vaults: {
      [vault]: new AccrualVaultV2(
        {
          address: vault,
          name: "Vault V2",
          symbol: "v2",
          decimals: 6,
          asset: leverMarketParams.loanToken,
          _totalAssets: totalAssets,
          totalSupply: totalAssets,
          virtualShares: 0n,
          // A vault below 100% on its shared cap accrues once in the Lever, so a penalty donation
          // lifts the cap.
          maxRate: sharedRelativeCap < MathLib.WAD ? MathLib.WAD : 0n,
          lastUpdate:
            sharedRelativeCap < MathLib.WAD
              ? LEVER_TIMESTAMP - 1n
              : LEVER_TIMESTAMP,
          liquidityAdapter: zeroAddress,
          liquidityData: "0x",
          liquidityAllocations: undefined,
          performanceFee: 0n,
          managementFee: 0n,
          performanceFeeRecipient: zeroAddress,
          managementFeeRecipient: zeroAddress,
        },
        undefined,
        [vaultAdapter],
        idle,
        {},
      ),
    },
    allocations: { [vault]: allocations },
    publicAllocatorConfigs: {
      [vault]: { vault, canPullFromIdle: true, penalty: rate },
    },
    activeAdapters: { [vault]: [adapter] },
    marketPublicAllocatorConfigs: {
      [vault]: {
        [capId]: {
          vault,
          adapter,
          adapterMarketCapId: capId,
          absoluteCap: 10n ** 15n,
          canPullFromMarket: false,
        },
        [sourceCapId]: {
          vault,
          adapter,
          adapterMarketCapId: sourceCapId,
          absoluteCap: 0n,
          canPullFromMarket: true,
        },
      },
    },
  });
  return { ...leverageData, bundle, market, reallocationData };
};

const setup = () => {
  const handle = createMockClient(base);
  const market = handle.client
    .extend(morphoViemExtension())
    .morpho.blue(leverMarketParams, base.id);
  return { handle, market };
};

const leverInputs = (leverageData: BlueLeverageData) => ({
  userAddress: user,
  leverageData,
  quote: makeLeverQuote(),
  slippage: LEVER_SLIPPAGE,
  collateralAssets: 1_000_000n,
  loanAssets: 0n,
  now: LEVER_TIMESTAMP,
});

const smartAccountOrigin =
  "0x00000000000000000000000000000000000000eE" as const;
const rpcCalls = (calls: readonly unknown[]) =>
  JSON.stringify(calls, (_, value) =>
    typeof value === "bigint" ? value.toString() : value,
  ).toLowerCase();

describe.sequential("MorphoBlue.lever", () => {
  test("behavior: forwards txOrigin to the quote check and keeps the transaction and requirement reads on userAddress", async () => {
    const leverageData = makeLeverageData();
    const inputs = {
      ...leverInputs(leverageData),
      quote: { ...makeLeverQuote(), txOrigin: smartAccountOrigin },
      txOrigin: smartAccountOrigin,
    };
    const { handle, market } = setup();
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_getCode") {
        return "0x6000";
      }
      if (call.method === "eth_chainId") {
        return toHex(base.id);
      }
      if (call.method === "eth_call") {
        return toHex(0n, { size: 32 });
      }
      throw new Error(`unexpected RPC ${call.method}`);
    });
    const lever = market.lever(inputs);

    expect(lever.buildTx()).toEqual(
      blueLever({
        market: { chainId, marketParams: leverMarketParams },
        args: { ...inputs, reallocations: [] },
      }),
    );
    expect(lever.buildTx()).toEqual(
      setup().market.lever(leverInputs(leverageData)).buildTx(),
    );
    expect(() =>
      setup().market.lever({ ...inputs, txOrigin: undefined }),
    ).toThrow(ZeroExQuoteTxOriginMismatchError);
    expect(
      (await lever.getRequirements()).map(({ action }) => action.type),
    ).toEqual(["erc20Approval", "blueAuthorization"]);
    const reads = rpcCalls(handle.request.mock.calls);
    expect(reads).toContain(user.slice(2).toLowerCase());
    expect(reads).not.toContain(smartAccountOrigin.slice(2).toLowerCase());
  });

  test("[S-32] behavior: getRequirements reads Morpho Blue's code but not the leverage bundle's", async () => {
    const { handle, market } = setup();
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_getCode") {
        return "0x6000";
      }
      if (call.method === "eth_chainId") {
        return toHex(base.id);
      }
      if (call.method === "eth_call") {
        return toHex(0n, { size: 32 });
      }
      throw new Error(`unexpected RPC ${call.method}`);
    });

    await market.lever(leverInputs(makeLeverageData())).getRequirements();

    const bundleCodeReads = handle.request.mock.calls
      .map(([call]) => call)
      .filter(
        ({ method, params }) =>
          method === "eth_getCode" &&
          isAddressEqual((params as readonly [Address])[0], bundle),
      );
    const codeTargets = handle.request.mock.calls
      .map(([call]) => call)
      .filter(({ method }) => method === "eth_getCode")
      .map(({ params }) => (params as readonly [Address])[0].toLowerCase());
    expect(codeTargets).toEqual([
      getChainAddress(base.id, "blue").toLowerCase(),
    ]);
    expect(bundleCodeReads).toEqual([]);
  });

  test("behavior: timestamp metadata encodes now, not the data block time", () => {
    const now = LEVER_TIMESTAMP + 60n;
    vi.useFakeTimers({
      now: Number(LEVER_TIMESTAMP + 600n) * 1_000,
      toFake: ["Date"],
    });
    try {
      const tx = createMockClient(base)
        .client.extend(
          morphoViemExtension({
            metadata: { origin: "deadbeef", timestamp: true },
          }),
        )
        .morpho.blue(leverMarketParams, base.id)
        .lever({ ...leverInputs(makeLeverageData()), now })
        .buildTx();

      expect(`0x${tx.data.slice(-16, -8)}`).toBe(numberToHex(now, { size: 4 }));
      expect(tx.data.slice(-8)).toBe("deadbeef");
    } finally {
      vi.useRealTimers();
    }
  });

  test("default: buildTx returns the pure builder's transaction, with no follow-up revoke", () => {
    const { market } = setup();
    const leverageData = makeLeverageData();
    const lever = market.lever(leverInputs(leverageData));

    expect(lever.buildTx()).toEqual(
      blueLever({
        market: { chainId, marketParams: leverMarketParams },
        args: { ...leverInputs(leverageData), reallocations: [] },
      }),
    );
    expect(Object.keys(lever).sort()).toEqual(["buildTx", "getRequirements"]);
  });

  test("error: ExpiredDeadlineError at creation when now is at or past the Lever deadline, before any read", () => {
    const { handle, market } = setup();
    const now = LEVER_TIMESTAMP + 3_600n;

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData()),
        now,
      }),
    ).toThrow(ExpiredDeadlineError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: ExpiredDeadlineError from getRequirements once the Lever deadline has passed, before any read", async () => {
    const { handle, market } = setup();
    vi.useFakeTimers({
      now: Number(LEVER_TIMESTAMP) * 1_000,
      toFake: ["Date"],
    });
    try {
      const { now: _, ...inputs } = leverInputs(makeLeverageData());
      const lever = market.lever(inputs);

      vi.setSystemTime(Number(lever.buildTx().action.args.deadline) * 1_000);
      await expect(lever.getRequirements()).rejects.toBeInstanceOf(
        ExpiredDeadlineError,
      );
      expect(handle.request).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test("error: ExpiredDeadlineError from getRequirements once the deadline has passed since a supplied now", async () => {
    const { handle, market } = setup();
    const deviceStart = LEVER_TIMESTAMP - 600n;
    vi.useFakeTimers({ now: Number(deviceStart) * 1_000, toFake: ["Date"] });
    try {
      const lever = market.lever(leverInputs(makeLeverageData()));
      const { deadline } = lever.buildTx().action.args;

      vi.setSystemTime(
        Number(deviceStart + deadline - LEVER_TIMESTAMP) * 1_000,
      );
      await expect(lever.getRequirements()).rejects.toBeInstanceOf(
        ExpiredDeadlineError,
      );
      expect(handle.request).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    [Number.NaN, InvalidBigIntInputError],
    ["1800000000", InvalidBigIntInputError],
    [-1n, NegativeInputError],
  ])(
    "error: a malformed now %s throws before the deadline check",
    (now, error) => {
      const { market } = setup();

      expect(() =>
        market.lever({
          ...leverInputs(makeLeverageData()),
          now: now as unknown as bigint,
        }),
      ).toThrow(error);
    },
  );

  test("behavior: getRequirements returns the unlimited collateral approval and the grant", async () => {
    const { handle, market } = setup();
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_getCode") {
        return "0x6000";
      }
      if (call.method === "eth_chainId") {
        return toHex(base.id);
      }
      if (call.method === "eth_call") {
        return toHex(0n, { size: 32 });
      }
      throw new Error(`unexpected RPC ${call.method}`);
    });
    const requirements = await market
      .lever(leverInputs(makeLeverageData()))
      .getRequirements();

    expect(requirements.map(({ action }) => action.type)).toEqual([
      "erc20Approval",
      "blueAuthorization",
    ]);
    const [approval] = requirements;
    expect(approval?.to).toBe(leverMarketParams.collateralToken);
    expect(
      decodeFunctionData({ abi: erc20Abi, data: approval!.data }).args,
    ).toEqual([bundle, maxUint256]);
  });

  test("behavior: getRequirements approves the market snapshot's token after the caller mutates its params", async () => {
    const handle = createMockClient(base);
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_getCode") {
        return "0x6000";
      }
      if (call.method === "eth_chainId") {
        return toHex(base.id);
      }
      if (call.method === "eth_call") {
        return toHex(0n, { size: 32 });
      }
      throw new Error(`unexpected RPC ${call.method}`);
    });
    const raw = new MarketParams(leverMarketParams);
    const lever = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(raw, base.id)
      .lever(leverInputs(makeLeverageData()));
    Object.assign(
      raw,
      new MarketParams({
        ...leverMarketParams,
        collateralToken: "0x0000000000000000000000000000000000000C01",
      }),
    );

    const [approval] = await lever.getRequirements();

    expect(approval?.action.type).toBe("erc20Approval");
    expect(approval?.to).toBe(leverMarketParams.collateralToken);
  });

  test("behavior: a Safe or ERC-4337 Lever sends nativeAmount as value from userAddress and still approves the whole wNative pull", async () => {
    const wNative = zeroExFixture.wNative;
    const position = makeLeverData({
      marketParams: wNativeLeverMarketParams,
      price: WETH_USDC_PRICE,
    });
    const leverageData: BlueLeverageData = {
      ...position,
      bundle,
      market: position.position.market,
      reallocationData: {
        chainId,
        vaults: {},
      } as unknown as VaultV2BlueReallocationData,
    };
    const handle = createMockClient(base);
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_getCode") {
        return "0x6000";
      }
      if (call.method === "eth_chainId") {
        return toHex(base.id);
      }
      if (call.method === "eth_call") {
        return toHex(0n, { size: 32 });
      }
      throw new Error(`unexpected RPC ${call.method}`);
    });
    const lever = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(wNativeLeverMarketParams, base.id)
      .lever({
        userAddress: user,
        txOrigin: smartAccountOrigin,
        leverageData,
        // 0.4 WETH for at most 1,206 USDC.
        quote: {
          ...makeLeverQuote({
            buyToken: wNative,
            buyAmount: 4n * 10n ** 17n,
            estimatedNetSellAmount: 1_200_000_000n,
          }),
          txOrigin: smartAccountOrigin,
        },
        slippage: LEVER_SLIPPAGE,
        collateralAssets: 2n * 10n ** 17n,
        loanAssets: 0n,
        nativeAmount: 2n * 10n ** 17n,
        now: LEVER_TIMESTAMP,
      });

    const tx = lever.buildTx();
    expect(tx.value).toBe(2n * 10n ** 17n);
    expect(
      decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data })
        .args?.[10],
    ).toBe(wNative);
    const requirements = await lever.getRequirements();
    expect(requirements.map(({ action }) => action.type)).toEqual([
      "erc20Approval",
      "blueAuthorization",
    ]);
    const [approval] = requirements;
    expect(approval?.to).toBe(wNative);
    expect(
      decodeFunctionData({ abi: erc20Abi, data: approval!.data }).args,
    ).toEqual([bundle, maxUint256]);
    expect(rpcCalls(handle.request.mock.calls)).not.toContain(
      smartAccountOrigin.toLowerCase(),
    );
  });

  test("behavior: a bundle only registered with registerCustomAddresses gets an exact approval of the pulled amount from lever().getRequirements()", async () => {
    const { handle, market } = setup();
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_getCode") {
        return "0x6000";
      }
      if (call.method === "eth_chainId") {
        return toHex(base.id);
      }
      if (call.method === "eth_call") {
        return toHex(0n, { size: 32 });
      }
      throw new Error(`unexpected RPC ${call.method}`);
    });
    const inputs = leverInputs(makeLeverageData());
    unshipZeroExLeverageBundle(chainId);
    try {
      expect(isShippedZeroExLeverageBundle(chainId, bundle)).toBe(false);
      const requirements = await market.lever(inputs).getRequirements();

      expect(requirements.map(({ action }) => action.type)).toEqual([
        "erc20Approval",
        "blueAuthorization",
      ]);
      const [approval] = requirements;
      expect(approval?.to).toBe(leverMarketParams.collateralToken);
      expect(
        decodeFunctionData({ abi: erc20Abi, data: approval!.data }).args,
      ).toEqual([bundle, inputs.collateralAssets]);
      expect(
        handle.request.mock.calls
          .map(([call]) => call)
          .filter(({ method }) => method === "eth_getCode")
          .map(({ params }) => (params as readonly [Address])[0].toLowerCase()),
      ).toContain(bundle.toLowerCase());
    } finally {
      shipZeroExLeverageBundle(chainId, bundle);
    }
  });

  test("behavior: plans once at the 1% penalty ceiling and trims to the borrow that includes the plan's penalty", () => {
    const { market } = setup();
    const { data, planner } = plannerData((borrow) => borrow);
    const tx = market.lever(leverInputs(makeLeverageData(data, 0n))).buildTx();

    // The penalty-free borrow is 1,005 USDC, so the plan is sized for 1,005 / 0.99. Moving the whole
    // borrow from idle at 0.1%, it is trimmed to the fixed point 1,005 + ceil(0.1% × borrow).
    expect(planner.mock.calls.map(([, options]) => options.operation)).toEqual([
      { type: "borrow", amount: 1_015_151_516n },
    ]);
    expect(tx.action.args).toMatchObject({
      reallocations: 1,
      penaltyAssets: 1_006_007n,
      maxBorrowAssets: 1_006_006_007n,
    });
    expect(planner.mock.calls[0]?.[1]).toMatchObject({
      timestamp: LEVER_TIMESTAMP,
      maxPenalty: LEVERAGE_MAX_REALLOCATION_PENALTY,
    });
  });

  test("behavior: a caller maxPenalty can only lower the 1% ceiling, and enabled: false skips planning", () => {
    const { market } = setup();
    const { data, planner } = plannerData();
    market.lever({
      ...leverInputs(makeLeverageData(data, 600_000_000n)),
      reallocationOptions: { maxPenalty: MathLib.WAD },
    });
    expect(planner.mock.calls[0]?.[1]).toMatchObject({
      maxPenalty: LEVERAGE_MAX_REALLOCATION_PENALTY,
    });

    planner.mockClear();
    const tx = market
      .lever({
        ...leverInputs(makeLeverageData(data)),
        reallocationOptions: { enabled: false },
      })
      .buildTx();
    expect(planner).not.toHaveBeenCalled();
    expect(tx.action.args.reallocations).toBe(0);
  });

  test("error: NegativeInputError on a negative maxPenalty even when the market covers the borrow", () => {
    const { market } = setup();
    const { data, planner } = plannerData();

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData(data)),
        reallocationOptions: { maxPenalty: -1n },
      }),
    ).toThrow(
      expect.objectContaining({
        name: "NegativeInputError",
        field: "reallocationOptions.maxPenalty",
      }),
    );
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: an out-of-range planner limit is refused even when the market covers the borrow", () => {
    const { market } = setup();
    const { data, planner } = plannerData();

    for (const [reallocationOptions, name, field] of [
      [{ capAccrualBuffer: -1n }, "NegativeInputError", "capAccrualBuffer"],
      [
        { allocatorCapHeadroom: MathLib.WAD + 1n },
        "InputExceedsMaxError",
        "allocatorCapHeadroom",
      ],
      [
        { maxWithdrawalUtilization: -1n },
        "NegativeInputError",
        "maxWithdrawalUtilization",
      ],
      [
        { maxWithdrawalUtilization: Number.NaN as unknown as bigint },
        "InvalidBigIntInputError",
        "reallocationOptions.maxWithdrawalUtilization",
      ],
      [
        { allocatorCapHeadroom: 1 as unknown as bigint },
        "InvalidBigIntInputError",
        "reallocationOptions.allocatorCapHeadroom",
      ],
      [
        { capAccrualBuffer: 1.5 },
        "InvalidBigIntInputError",
        "reallocationOptions.capAccrualBuffer",
      ],
      [
        { capAccrualBuffer: "1.5" },
        "InvalidBigIntInputError",
        "reallocationOptions.capAccrualBuffer",
      ],
      [
        { capAccrualBuffer: "two hours" },
        "InvalidBigIntInputError",
        "reallocationOptions.capAccrualBuffer",
      ],
      [{ capAccrualBuffer: "-1" }, "NegativeInputError", "capAccrualBuffer"],
    ] as const) {
      expect(() =>
        market.lever({
          ...leverInputs(makeLeverageData(data)),
          reallocationOptions,
        }),
      ).toThrow(expect.objectContaining({ name, field }));
    }
    expect(planner).not.toHaveBeenCalled();
  });

  test("behavior: any BigIntish capAccrualBuffer that BigInt converts builds like that bigint, as the shared planner reads it", () => {
    const { market } = setup();
    const build = (capAccrualBuffer: bigint | string | boolean) => {
      const { data, planner } = plannerData((borrow) => borrow);
      const outsideCaps = vi.fn(
        (_params: { readonly capAccrualBuffer?: unknown }) => undefined,
      );
      const tx = market
        .lever({
          ...leverInputs(
            makeLeverageData(
              {
                ...data,
                ...capStub(() => false),
                findVaultV2BlueReallocationOutsideCaps: outsideCaps,
              } as unknown as VaultV2BlueReallocationData,
              0n,
            ),
          ),
          reallocationOptions: { capAccrualBuffer },
        })
        .buildTx();

      expect(tx.action.args.reallocations).toBe(1);
      expect(planner).toHaveBeenCalled();
      expect(outsideCaps).toHaveBeenCalled();
      for (const [, options] of planner.mock.calls) {
        expect(options.capAccrualBuffer).toBe(capAccrualBuffer);
      }
      for (const [params] of outsideCaps.mock.calls) {
        expect(params.capAccrualBuffer).toBe(capAccrualBuffer);
      }
      return tx;
    };

    for (const capAccrualBuffer of ["7200", "+7200", "0x1c20"]) {
      expect(build(capAccrualBuffer)).toEqual(build(7_200n));
    }
    expect(build(false)).toEqual(build(0n));
    expect(build(true)).toEqual(build(1n));
  });

  test("behavior: a plan moving more than the borrow is trimmed to the borrow", () => {
    const { market } = setup();
    const { data } = plannerData((borrow) => borrow * 2n);
    const tx = market.lever(leverInputs(makeLeverageData(data, 0n))).buildTx();
    const reallocation = decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: tx.data,
    }).args?.[7]?.[0];

    expect(reallocation?.assets).toBe(tx.action.args.maxBorrowAssets);
  });

  test("behavior: a trimmed leg that breaks a vault cap is raised to the smallest amount the caps accept, below its planned amount", () => {
    const { market } = setup();
    const borrow = market.lever(leverInputs(makeLeverageData())).buildTx()
      .action.args.maxBorrowAssets;
    const { data, planner } = plannerData((amount) => (amount * 3n) / 4n);
    const outsideCaps = vi.fn(
      ({
        reallocations,
      }: {
        readonly reallocations: readonly VaultV2BlueReallocation[];
      }) => reallocations.find(({ assets }) => assets < (borrow * 3n) / 5n),
    );
    const tx = market
      .lever(
        leverInputs(
          makeLeverageData(
            {
              ...data,
              ...capStub((assets) => assets < (borrow * 3n) / 5n),
              findVaultV2BlueReallocationOutsideCaps: outsideCaps,
            } as unknown as VaultV2BlueReallocationData,
            borrow / 2n,
          ),
        ),
      )
      .buildTx();
    const reallocation = decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: tx.data,
    }).args?.[7]?.[0];

    expect(outsideCaps).toHaveBeenCalled();
    expect(reallocation?.assets).toBe((borrow * 3n) / 5n);
    expect(reallocation?.assets).toBeLessThan(
      planner.mock.results.at(-1)?.value.reallocations[0]?.assets ?? 0n,
    );
  });

  test("behavior: a real-planner leg trimmed below a shared cap's lower bound is raised to the smallest amount the cap accepts", () => {
    const { market } = setup();
    const liquidity = 800_000_000n;
    const leverageData = paidData({
      blueBalance: 10n ** 12n,
      idle: 0n,
      sourceSupply: 1_000_000_000n,
      liquidity,
      // The source's 1,000 USDC sits 0.021% over the shared cap: a 0.1% penalty on at least 210 USDC
      // lifts the cap above it.
      sharedRelativeCap:
        (MathLib.WAD * 1_000_000_000n) / (1_000_000_000n + 210_000n),
    });
    const tx = market.lever(leverInputs(leverageData)).buildTx();
    const [reallocation] =
      decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      }).args?.[7] ?? [];
    const leg = (assets: bigint): VaultV2BlueReallocation => ({
      vault,
      from: {
        type: "market",
        adapter,
        marketParams: new MarketParams({
          ...leverMarketParams,
          collateralToken: "0x0000000000000000000000000000000000000789",
        }),
      },
      to: { adapter },
      assets,
      penalty,
    });
    const outsideCaps = (assets: bigint) =>
      leverageData.reallocationData.findVaultV2BlueReallocationOutsideCaps({
        marketId: leverMarketParams.id,
        reallocations: [leg(assets)],
        timestamp: LEVER_TIMESTAMP,
      });

    expect(reallocation?.assets).toBe(210_000_001n);
    expect(outsideCaps(210_000_001n)).toBeUndefined();
    expect(outsideCaps(210_000_000n)).toBeDefined();
    expect(
      outsideCaps(tx.action.args.maxBorrowAssets - liquidity),
    ).toBeDefined();
  });

  test("behavior: a cap that refuses an amount between two it accepts still yields the smallest accepted amount", () => {
    const { market } = setup();
    const borrow = market.lever(leverInputs(makeLeverageData())).buildTx()
      .action.args.maxBorrowAssets;
    const bound = (borrow * 3n) / 5n;
    const { data } = plannerData((amount) => (amount * 3n) / 4n);
    const caps = capStub(
      (assets) =>
        assets < bound ||
        (assets < bound + 1_000n && (assets - bound) % 2n === 1n),
    );
    const fittingAssets = vi.fn(caps.findVaultV2BlueReallocationFittingAssets);
    const tx = market
      .lever(
        leverInputs(
          makeLeverageData(
            {
              ...data,
              ...caps,
              findVaultV2BlueReallocationFittingAssets: fittingAssets,
            } as unknown as VaultV2BlueReallocationData,
            borrow / 2n,
          ),
        ),
      )
      .buildTx();
    const reallocation = decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: tx.data,
    }).args?.[7]?.[0];

    expect(reallocation?.assets).toBe(bound);
    // The planned amount, one call per bisection step, and the whole scan in a single call.
    expect(fittingAssets.mock.calls.length).toBeLessThan(80);
  });

  test("error: LeverageReallocationExceedsBorrowError when the smallest amount a vault cap accepts moves more than the borrow", () => {
    const { market } = setup();
    const borrow = market.lever(leverInputs(makeLeverageData())).buildTx()
      .action.args.maxBorrowAssets;
    const { data } = plannerData((amount) => amount * 2n);

    expect(() =>
      market.lever(
        leverInputs(
          makeLeverageData(
            {
              ...data,
              ...capStub((assets) => assets < (borrow * 3n) / 2n),
            } as unknown as VaultV2BlueReallocationData,
            0n,
          ),
        ),
      ),
    ).toThrow(LeverageReallocationExceedsBorrowError);
  });

  test("error: LeverageReallocationOutsideCapsError when no amount up to the planned one fits a vault cap", () => {
    const { market } = setup();
    const borrow = market.lever(leverInputs(makeLeverageData())).buildTx()
      .action.args.maxBorrowAssets;
    const { data } = plannerData();

    expect(() =>
      market.lever(
        leverInputs(
          makeLeverageData(
            {
              ...data,
              ...capStub(() => true),
            } as unknown as VaultV2BlueReallocationData,
            (borrow * 3n) / 4n,
          ),
        ),
      ),
    ).toThrow(LeverageReallocationOutsideCapsError);
  });

  test("behavior: a one-shot vault allowlist reaches every planning round", () => {
    const { market } = setup();
    // With a zero penalty ceiling the plan is sized for the penalty-free borrow, but the stub's 0.1%
    // leg always needs a little more, so every round replans.
    const { data, planner } = plannerData((borrow) => borrow);
    function* allowlist() {
      yield vault;
    }
    market.lever({
      ...leverInputs(makeLeverageData(data, 0n)),
      reallocationOptions: { reallocatableVaults: allowlist(), maxPenalty: 0n },
    });

    expect(planner.mock.calls.length).toBeGreaterThan(1);
    for (const [, options] of planner.mock.calls) {
      expect([...(options.reallocatableVaults ?? [])]).toEqual([vault]);
    }
  });

  test("error: LeverageSlippageAboveLimitError, not a quote mismatch, before planning when the caller's slippage exceeds 10%", () => {
    const { market } = setup();
    const { data, planner } = plannerData();

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData(data, 0n)),
        slippage: (MathLib.WAD * 15n) / 100n,
      }),
    ).toThrow(LeverageSlippageAboveLimitError);
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: LeverageQuoteSlippageMismatchError before planning when the quote was fetched with another slippage", () => {
    const { market } = setup();
    const { data, planner } = plannerData();

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData(data, 0n)),
        slippage: LEVER_SLIPPAGE / 2n,
      }),
    ).toThrow(LeverageQuoteSlippageMismatchError);
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: InvalidBigIntInputError, not a slippage mismatch, when the quote carries no bigint slippage before planning", () => {
    const { market } = setup();
    const { data, planner } = plannerData();

    for (const quoteSlippage of [undefined, 5e15]) {
      expect(() =>
        market.lever({
          ...leverInputs(makeLeverageData(data, 0n)),
          quote: {
            ...makeLeverQuote(),
            slippage: quoteSlippage as unknown as bigint,
          },
        }),
      ).toThrow(new InvalidBigIntInputError("quote.slippage", quoteSlippage));
    }
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: InvalidBigIntInputError, not a quote mismatch, on a number slippage before planning", () => {
    const { market } = setup();
    const { data, planner } = plannerData();

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData(data)),
        slippage: Number(LEVER_SLIPPAGE) as unknown as bigint,
      }),
    ).toThrow(InvalidBigIntInputError);
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: ZeroExQuoteRequiredError, not a TypeError, when no quote is given, before planning or any read", () => {
    const { handle, market } = setup();
    const { data, planner } = plannerData();

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData(data)),
        quote: undefined as unknown as ZeroExQuote,
      }),
    ).toThrow(ZeroExQuoteRequiredError);
    expect(planner).not.toHaveBeenCalled();
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: InvalidBigIntInputError on a number intent amount before planning", () => {
    const { market } = setup();
    const { data, planner } = plannerData();

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData(data)),
        collateralAssets: 1_000_000 as unknown as bigint,
      }),
    ).toThrow(InvalidBigIntInputError);
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: InvalidBigIntInputError on a number maxPenalty before planning", () => {
    const { market } = setup();
    const { data, planner } = plannerData();

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData(data)),
        reallocationOptions: { maxPenalty: 0.005 as unknown as bigint },
      }),
    ).toThrow(InvalidBigIntInputError);
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: ChainIdMismatchError when the client is on another chain", () => {
    const handle = createMockClient(mainnet);
    const market = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(leverMarketParams, base.id);

    expect(() => market.lever(leverInputs(makeLeverageData()))).toThrow(
      ChainIdMismatchError,
    );
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("behavior: a Lever is planned even when Blue's loan-token balance could not fund a BlueBundlesV1 penalty flash loan", () => {
    const { market } = setup();
    // With Blue holding nothing and no deposit, the BlueBundlesV1 planner check would refuse this plan.
    const tx = market
      .lever(leverInputs(paidData({ blueBalance: 0n })))
      .buildTx();

    expect(tx.action.args.reallocations).toBe(1);
    expect(tx.action.args.penaltyAssets).toBeGreaterThan(0n);
  });

  test("behavior: a Lever whose idle liquidity cannot fund the 1% penalty ceiling is planned from the penalty-free borrow", () => {
    const { market } = setup();
    // 1,010 USDC of idle covers the ~1,006 USDC borrow but not the 1,015 USDC ceiling-sized request.
    const tx = market
      .lever(
        leverInputs(
          paidData({ blueBalance: 10_000_000n, idle: 1_010_000_000n }),
        ),
      )
      .buildTx();

    expect(tx.action.args.reallocations).toBe(1);
    expect(tx.action.args.maxBorrowAssets).toBeLessThanOrEqual(1_010_000_000n);
  });

  test("behavior: no reallocation when the market's liquidity covers the penalty-free borrow but not the padding", () => {
    const { market } = setup();
    // 1,010 USDC of liquidity covers the 1,005 USDC borrow but not the ~1,015 USDC padded request, so a
    // paid leg would only add a penalty the Lever does not need.
    const tx = market
      .lever(
        leverInputs(
          paidData({
            blueBalance: 2_000_000_000n,
            liquidity: 1_010_000_000n,
          }),
        ),
      )
      .buildTx();

    expect(tx.action.args).toMatchObject({
      reallocations: 0,
      penaltyAssets: 0n,
      maxBorrowAssets: 1_005_000_000n,
    });
  });

  test("behavior: reallocations fill only the shortfall the market's liquidity leaves", () => {
    const { market } = setup();
    // 600 USDC of liquidity leaves ~405 USDC of the borrow, plus the leg's own 0.1% penalty, to the
    // idle leg, and the leg moves nothing more.
    const tx = market
      .lever(
        leverInputs(
          paidData({ blueBalance: 2_000_000_000n, liquidity: 600_000_000n }),
        ),
      )
      .buildTx();
    const [reallocation] =
      decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data })
        .args?.[7] ?? [];

    expect(tx.action.args.reallocations).toBe(1);
    expect(600_000_000n + (reallocation?.assets ?? 0n)).toBe(
      tx.action.args.maxBorrowAssets,
    );
  });

  test("behavior: a plan whose first leg already covers the shortfall drops the legs after it", () => {
    const { market } = setup();
    // The 500 USDC market leg covers the ~405 USDC the 600 USDC of liquidity leaves, so the idle leg is dropped.
    const tx = market.lever(leverInputs(mixedPlanData(500_000_000n))).buildTx();
    const [marketLeg, ...rest] =
      decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data })
        .args?.[7] ?? [];

    expect(tx.action.args.reallocations).toBe(1);
    expect(marketLeg?.fromIdle).toBe(false);
    expect(rest).toEqual([]);
    expect(600_000_000n + (marketLeg?.assets ?? 0n)).toBe(
      tx.action.args.maxBorrowAssets,
    );
  });

  test("behavior: raising one leg to fit its cap leaves the other legs unchanged", () => {
    const { market } = setup();
    // The 100 USDC market leg stays whole and the idle leg covers the rest of the shortfall.
    const mixed = mixedPlanData(100_000_000n);
    const [marketLeg, idleLeg] =
      decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: market.lever(leverInputs(mixed)).buildTx().data,
      }).args?.[7] ?? [];
    expect(marketLeg?.fromIdle).toBe(false);
    expect(idleLeg?.fromIdle).toBe(true);
    const refused = idleLeg?.assets ?? 0n;
    const tx = market
      .lever(
        leverInputs({
          ...mixed,
          reallocationData: {
            ...mixed.reallocationData,
            ...capStub((assets) => assets === refused),
          } as unknown as VaultV2BlueReallocationData,
        }),
      )
      .buildTx();
    const [unchanged, raised] =
      decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data })
        .args?.[7] ?? [];

    expect(raised?.assets).toBe(refused + 1n);
    expect(unchanged?.assets).toBe(marketLeg?.assets);
  });

  test("behavior: idle liquidity just above the borrow funds the Lever when the padded plan does not fit", () => {
    const { market } = setup();
    // The Lever needs 1,006.006007 USDC; padded plans ask up to 1,006.015152 USDC, above the idle.
    const tx = market
      .lever(
        leverInputs(
          paidData({ blueBalance: 10_000_000n, idle: 1_006_007_000n }),
        ),
      )
      .buildTx();

    expect(tx.action.args.maxBorrowAssets).toBe(1_006_006_007n);
    expect(tx.action.args.penaltyAssets).toBe(1_006_007n);
  });

  test("behavior: idle liquidity exactly equal to the self-covering borrow funds the Lever", () => {
    const { market } = setup();
    // Buying 1 cbBTC at 0.1% slippage with 1 cbBTC deposited, the penalty-free borrow of 100,100 USDC
    // covers its own 0.5% penalty at exactly 100,603.015076 USDC, which is all the idle. Padded plans
    // never fit, and each unpadded plan only closes the gap two-hundredfold, so four rounds fall short.
    const slippage = MathLib.WAD / 1_000n;
    const tx = market
      .lever({
        ...leverInputs(
          paidData({
            blueBalance: 1_000_000_000n,
            idle: 100_603_015_076n,
            rate: MathLib.WAD / 200n,
          }),
        ),
        quote: makeLeverQuote({
          buyAmount: 100_000_000n,
          estimatedNetSellAmount: 100_000_000_000n,
          slippage,
        }),
        slippage,
        collateralAssets: 100_000_000n,
      })
      .buildTx();

    expect(tx.action.args.maxBorrowAssets).toBe(100_603_015_076n);
    expect(tx.action.args.penaltyAssets).toBe(503_015_076n);
  });

  test("behavior: one-unit legs ahead of a larger leg still converge, though each one-unit leg pays a whole unit of penalty", () => {
    const { market } = setup();
    const { data } = plannerData();
    const units = 5n;
    const planner = vi.fn(
      (
        _marketId: string,
        options: { readonly operation?: { readonly amount: bigint } },
      ) => {
        const amount = options.operation?.amount ?? 0n;
        return {
          reallocations: [
            ...Array.from({ length: Number(units) }, () => ({
              vault,
              from: { type: "idle" as const },
              to: { adapter },
              assets: 1n,
              penalty,
            })),
            {
              vault,
              from: { type: "idle" as const },
              to: { adapter },
              assets: amount - units,
              penalty,
            },
          ] satisfies VaultV2BlueReallocation[],
          data: undefined,
        };
      },
    );
    const tx = market
      .lever({
        ...leverInputs(
          makeLeverageData(
            {
              ...data,
              computeVaultV2BlueReallocations: planner,
            } as unknown as VaultV2BlueReallocationData,
            0n,
          ),
        ),
        reallocationOptions: { maxPenalty: penalty },
      })
      .buildTx();
    expect(planner.mock.calls.length).toBeGreaterThan(1);
    const legs =
      decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data })
        .args?.[7] ?? [];

    expect(legs.reduce((sum, { assets }) => sum + assets, 0n)).toBe(
      tx.action.args.maxBorrowAssets,
    );
    expect(tx.action.args.penaltyAssets).toBe(
      legs.reduce(
        (sum, { assets }) =>
          sum + MathLib.mulDivUp(assets, penalty, MathLib.WAD),
        0n,
      ),
    );
  });

  test("behavior: the Lever signs the final plan's borrow, not the padded plan's", () => {
    const { market } = setup();
    // The final borrow is 1,006.006007 USDC; the padded plan's was 1,006.015152 USDC.
    const tx = market
      .lever(leverInputs(paidData({ blueBalance: 10_000_000n })))
      .buildTx();

    expect(tx.action.args.maxBorrowAssets).toBe(1_006_006_007n);
  });

  test("error: AccrualPositionUserMismatchError before planning when the snapshot is another user's", () => {
    const { market } = setup();
    const { data, planner } = plannerData();
    const leverageData = {
      ...makeLeverageData(data),
      position: makeLeverData({
        user: "0x0000000000000000000000000000000000000B0b",
      }).position,
    };

    expect(() => market.lever(leverInputs(leverageData))).toThrow(
      AccrualPositionUserMismatchError,
    );
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: MarketIdMismatchError before planning when the snapshot's market tuple is another market's", () => {
    const { market } = setup();
    const { data, planner } = plannerData((borrow) => borrow);
    const leverageData = makeLeverageData(data, 0n);
    const otherParams = new MarketParams({
      ...leverMarketParams,
      oracle: "0x0000000000000000000000000000000000000023",
    });
    const nested = Object.assign(
      Object.create(Object.getPrototypeOf(leverageData.position.market)),
      leverageData.position.market,
      { params: otherParams },
    );
    const position = Object.assign(
      Object.create(Object.getPrototypeOf(leverageData.position)),
      leverageData.position,
      { _market: nested },
    ) as typeof leverageData.position;
    expect(position.marketId).toBe(leverMarketParams.id);

    expect(() =>
      market.lever(leverInputs({ ...leverageData, position })),
    ).toThrow(MarketIdMismatchError);
    expect(planner).not.toHaveBeenCalled();
  });

  test("error: guards throw at handle creation, before any request", () => {
    const { handle, market } = setup();

    expect(() =>
      market.lever({
        ...leverInputs(makeLeverageData()),
        collateralAssets: 172_000n,
        slippage: MathLib.WAD / 100n,
        quote: makeLeverQuote({ slippage: MathLib.WAD / 100n }),
      }),
    ).toThrow(LeverageWorstFillLtvError);
    expect(() =>
      market.lever(leverInputs({ ...makeLeverageData(), chainId: 1 })),
    ).toThrow(ChainIdMismatchError);
    expect(handle.request).not.toHaveBeenCalled();
  });
});
