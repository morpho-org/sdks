import {
  AccrualPosition,
  Market,
  type MarketParams,
  ORACLE_PRICE_SCALE,
} from "@morpho-org/blue-sdk";
import { maxUint256 } from "viem";
import { mainnet, polygon } from "viem/chains";
import { afterEach, assert, beforeEach, describe, test, vi } from "vitest";
import { morphoViemExtension } from "../../src/client/index.js";
import { MIN_DEAD_SHARES } from "../../src/helpers/index.js";
import {
  prepareBlueBorrow,
  prepareBlueRefinance,
  prepareBlueRepay,
  prepareBlueRepayWithdrawCollateral,
  prepareBlueSupply,
  prepareBlueSupplyCollateral,
  prepareBlueSupplyCollateralBorrow,
  prepareBlueWithdraw,
  prepareBlueWithdrawCollateral,
} from "../../src/transactionPlan/index.js";
import { CbbtcUsdcBlue } from "../fixtures/blue.js";
import {
  type BlueSpentToken,
  expectBlueParity,
  expectBothReject,
  mockBlueChain,
} from "../helpers/parity.js";
import { signerAddress } from "../helpers/signer.js";
import {
  type BlueCase,
  type BluePositionInput,
  type BlueRepayInput,
  blueParityNow,
  blueRejectedCases,
  blueValidCases,
} from "./cases/blue.js";

const now = blueParityNow;

function positionOf(market: MarketParams, input: BluePositionInput = {}) {
  const params = input.market ?? market;
  const totals = input.totals ?? {
    supplyAssets: 10n ** 24n,
    supplyShares: 10n ** 24n,
    borrowAssets: 10n ** 24n / 2n,
    borrowShares: 10n ** 24n / 2n,
  };
  return new AccrualPosition(
    {
      user: input.user ?? signerAddress,
      supplyShares: input.supplyShares ?? 10n ** 21n,
      borrowShares: input.borrowShares ?? 10n ** 18n,
      collateral: input.collateral ?? 10n ** 24n,
    },
    new Market({
      params,
      totalSupplyAssets: totals.supplyAssets,
      totalSupplyShares: totals.supplyShares,
      totalBorrowAssets: totals.borrowAssets,
      totalBorrowShares: totals.borrowShares,
      lastUpdate: now - (input.age ?? 600n),
      fee: 0n,
      price: ORACLE_PRICE_SCALE,
      rateAtTarget:
        input.rateAtTarget === null
          ? undefined
          : (input.rateAtTarget ?? 3_170_979_198n),
      deadSupplyShares: input.deadSupplyShares ?? MIN_DEAD_SHARES,
    }),
  );
}

const snapshots = (market: MarketParams, position: AccrualPosition) => ({
  marketId: market.id,
  marketData: { chainId: mainnet.id, market: position.market },
  positionData: { chainId: mainnet.id, position },
});

const planRepay = ({ assets, shares }: BlueRepayInput) => {
  if (assets !== undefined && shares !== undefined) {
    return { repayAssets: assets, repayShares: shares } as unknown as {
      readonly repayAssets: bigint;
    };
  }
  return shares === undefined
    ? { repayAssets: assets ?? 0n }
    : { repayShares: shares };
};

const entityRepay = (repay: BlueRepayInput) =>
  repay.assets === undefined && repay.shares === undefined
    ? {}
    : planRepay(repay);

const repayMode = ({ assets, shares }: BlueRepayInput) => {
  if (shares === maxUint256) {
    return { type: "full" } as const;
  }
  return shares === undefined
    ? ({ type: "assets", amount: assets ?? 0n } as const)
    : ({ type: "shares", amount: shares } as const);
};

function spentOf(operation: BlueCase["operation"]): readonly BlueSpentToken[] {
  switch (operation.action) {
    case "supply":
    case "repay":
      return ["loanToken"];
    case "supplyCollateral":
      return ["collateralToken"];
    case "repayWithdrawCollateral":
      return operation.repay.assets === undefined &&
        operation.repay.shares === undefined
        ? []
        : ["loanToken"];
    case "supplyCollateralBorrow":
      return operation.collateralAssets === 0n ? [] : ["collateralToken"];
    default:
      return [];
  }
}

function maxRepayAssetsOf(testCase: BlueCase): bigint {
  const { operation } = testCase;
  const { args } = sidesOf({
    ...testCase,
    intent: { ...testCase.intent, prerequisites: "none", allowance: undefined },
    operation:
      operation.action === "repay" ||
      operation.action === "repayWithdrawCollateral"
        ? { ...operation, native: false }
        : operation,
  })
    .entity()
    .buildTx().action;
  assert("maxRepayAssets" in args);
  return args.maxRepayAssets;
}

function allowanceOf(testCase: BlueCase): bigint {
  const { prerequisites = "none", allowance } = testCase.intent ?? {};
  if (allowance === undefined) {
    return prerequisites === "none" ? maxUint256 : 0n;
  }
  return typeof allowance === "bigint"
    ? allowance
    : maxRepayAssetsOf(testCase) - allowance.belowMaxRepayAssets;
}

function sidesOf(testCase: BlueCase) {
  const {
    market = CbbtcUsdcBlue,
    position: positionInput,
    intent = {},
    operation,
  } = testCase;
  const position = positionOf(market, positionInput);
  const prerequisites = intent.prerequisites ?? "none";
  const supportSignature = prerequisites === "signatures";
  const env = {
    allowance: allowanceOf(testCase),
    authorized: prerequisites === "none",
    chain: intent.wrongClientChain ? polygon : mainnet,
    servedChainId: intent.servedChainId,
  };
  const deadline = intent.deadline ?? now + 3_600n;
  const planIntent = {
    chainId: mainnet.id,
    account: signerAddress,
    now,
    expiresAt: Number(deadline),
    supportSignature,
    ...(intent.referral && { referralFee: intent.referral }),
    ...(intent.calldataOrigin && { calldataOrigin: intent.calldataOrigin }),
  };
  const entityIntent = {
    userAddress: signerAddress,
    now,
    deadline,
    ...(intent.referral && {
      referralFeePct: BigInt(intent.referral.bps) * 10n ** 14n,
      referralFeeRecipient: intent.referral.recipient,
    }),
  };
  const client = () =>
    mockBlueChain(market, {
      ...env,
      spent: spentOf(operation),
      permitDomain: intent.permitDomain,
    }).client;
  const blue = () =>
    client()
      .extend(
        morphoViemExtension({
          supportSignature,
          supportDeployless: false,
          ...(intent.calldataOrigin && {
            metadata: { origin: intent.calldataOrigin },
          }),
        }),
      )
      .morpho.blue(market, mainnet.id);
  const marketSnapshots = snapshots(market, position);
  const native = { funding: { type: "native" } } as const;
  const nativeRepayOf = ({ assets, shares }: BlueRepayInput) =>
    shares === maxUint256 ? maxRepayAssetsOf(testCase) : (assets ?? 0n);
  switch (operation.action) {
    case "supply":
      return {
        plan: () =>
          prepareBlueSupply(client(), {
            ...planIntent,
            deployless: false,
            marketId: marketSnapshots.marketId,
            marketData: marketSnapshots.marketData,
            assets: operation.assets,
            ...(operation.native && native),
          }),
        entity: () =>
          blue().supply({
            ...entityIntent,
            marketData: position.market,
            assets: operation.assets,
            ...(operation.native && { nativeAmount: operation.assets }),
          }),
      };
    case "withdraw": {
      const { action: _action, assets, shares, ...shared } = operation;
      const amounts = {
        ...shared,
        ...(shares === undefined ? { assets: assets ?? 0n } : { shares }),
      };
      return {
        plan: () =>
          prepareBlueWithdraw(client(), {
            ...planIntent,
            deployless: false,
            ...marketSnapshots,
            ...amounts,
          }),
        entity: () =>
          blue().withdraw({
            ...entityIntent,
            positionData: position,
            ...amounts,
          }),
      };
    }
    case "supplyCollateral":
      return {
        plan: () =>
          prepareBlueSupplyCollateral(client(), {
            ...planIntent,
            deployless: false,
            ...marketSnapshots,
            collateralAssets: operation.collateralAssets,
            ...(operation.native && native),
          }),
        entity: () =>
          blue().supplyCollateral({
            ...entityIntent,
            collateralAssets: operation.collateralAssets,
            ...(operation.native && {
              nativeAmount: operation.collateralAssets,
            }),
          }),
      };
    case "withdrawCollateral":
      return {
        plan: () =>
          prepareBlueWithdrawCollateral(client(), {
            ...planIntent,
            deployless: false,
            ...marketSnapshots,
            collateralAssets: operation.collateralAssets,
          }),
        entity: () =>
          blue().withdrawCollateral({
            ...entityIntent,
            positionData: position,
            collateralAssets: operation.collateralAssets,
          }),
      };
    case "borrow": {
      const { action: _action, ...amounts } = operation;
      return {
        plan: () =>
          prepareBlueBorrow(client(), {
            ...planIntent,
            deployless: false,
            ...marketSnapshots,
            ...amounts,
          }),
        entity: () =>
          blue().borrow({
            ...entityIntent,
            positionData: position,
            ...amounts,
          }),
      };
    }
    case "repay":
      return {
        plan: () =>
          prepareBlueRepay(client(), {
            ...planIntent,
            deployless: false,
            ...marketSnapshots,
            mode: repayMode(operation.repay),
            ...(operation.native && native),
          }),
        entity: () =>
          blue().repay({
            ...entityIntent,
            positionData: position,
            ...planRepay(operation.repay),
            ...(operation.native && {
              nativeAmount: nativeRepayOf(operation.repay),
            }),
          }),
      };
    case "repayWithdrawCollateral":
      return {
        plan: () =>
          prepareBlueRepayWithdrawCollateral(client(), {
            ...planIntent,
            deployless: false,
            ...marketSnapshots,
            ...planRepay(operation.repay),
            collateralAssets: operation.collateralAssets,
            ...(operation.native && native),
          }),
        entity: () =>
          blue().repayWithdrawCollateral({
            ...entityIntent,
            positionData: position,
            ...entityRepay(operation.repay),
            collateralAssets: operation.collateralAssets,
            ...(operation.native && {
              nativeAmount: nativeRepayOf(operation.repay),
            }),
          }),
      };
    case "supplyCollateralBorrow": {
      const { action: _action, native: isNative, ...amounts } = operation;
      return {
        plan: () =>
          prepareBlueSupplyCollateralBorrow(client(), {
            ...planIntent,
            deployless: false,
            ...marketSnapshots,
            ...amounts,
            ...(isNative && native),
          }),
        entity: () =>
          blue().supplyCollateralBorrow({
            ...entityIntent,
            positionData: position,
            ...amounts,
            ...(isNative && { nativeAmount: amounts.collateralAssets }),
          }),
      };
    }
    case "refinance": {
      const { action: _action, destination, ...shared } = operation;
      const destinationPosition = positionOf(
        destination.market,
        destination.position,
      );
      return {
        plan: () =>
          prepareBlueRefinance(client(), {
            ...planIntent,
            source: marketSnapshots,
            destination: snapshots(destination.market, destinationPosition),
            ...shared,
          }),
        entity: () =>
          blue().refinance({
            ...entityIntent,
            positionData: position,
            destination: {
              marketParams: destination.market,
              positionData: destinationPosition,
            },
            ...shared,
          }),
      };
    }
  }
}

describe.sequential("Blue TransactionPlan and entity parity: entity input combinations", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Number(now) * 1_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each(blueValidCases)("accepts: $name", async (testCase) => {
    const { plan, entity } = sidesOf(testCase);
    await expectBlueParity({
      plan: await plan(),
      entity: entity(),
      expected: testCase.expected,
    });
  });

  test.each(blueRejectedCases)("rejects: $name", async (testCase) => {
    await expectBothReject(sidesOf(testCase), testCase.errors);
  });
});
