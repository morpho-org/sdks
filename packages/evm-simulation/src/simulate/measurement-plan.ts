import type { MarketId } from "@morpho-org/blue-sdk";
import type { Address, Hex } from "viem";
import type {
  BlueMarketOperationType,
  InputOperationLimit,
  OperationLimit,
  OperationType,
  SimulationOperationSubject,
  VaultOperationType,
} from "../limits.js";

type AssetMeasurementSource =
  | { readonly type: "token"; readonly token: Address }
  | {
      readonly type: "market";
      readonly marketId: MarketId;
      readonly asset: "loan" | "collateral";
    }
  | { readonly type: "vault"; readonly vault: Address }
  | {
      readonly type: "midnightCollateral";
      readonly marketId: Hex;
      readonly collateralIndex: bigint;
    }
  | { readonly type: "midnightLoan"; readonly marketId: Hex };

type ShareMeasurementSource =
  | {
      readonly type: "position";
      readonly marketId: MarketId;
      readonly shares: "supplyShares" | "borrowShares" | "collateral";
    }
  | { readonly type: "balance"; readonly token: Address }
  | {
      readonly type: "midnightCollateral";
      readonly marketId: Hex;
      readonly collateralIndex: bigint;
    }
  | { readonly type: "midnightCredit"; readonly marketId: Hex }
  | { readonly type: "midnightDebt"; readonly marketId: Hex }
  | { readonly type: "midnightNet"; readonly marketId: Hex };

interface OperationMeasurementPlan {
  readonly subject: SimulationOperationSubject;
  readonly assetsPaid?: AssetMeasurementSource;
  readonly assetsReceived?: AssetMeasurementSource;
  readonly sharesMinted?: ShareMeasurementSource;
  readonly sharesBurned?: ShareMeasurementSource;
  readonly collateralSupplied?: ShareMeasurementSource;
  readonly collateralWithdrawn?: ShareMeasurementSource;
  readonly creditRedeemed?: ShareMeasurementSource;
  readonly unitsSold?: ShareMeasurementSource;
  readonly unitsBought?: ShareMeasurementSource;
  readonly debtRepaid?: ShareMeasurementSource;
}

const market = (
  marketId: MarketId,
  asset: "loan" | "collateral",
): AssetMeasurementSource => ({ type: "market", marketId, asset });
const position = (
  marketId: MarketId,
  shares: "supplyShares" | "borrowShares" | "collateral",
): ShareMeasurementSource => ({ type: "position", marketId, shares });
const balance = (token: Address): ShareMeasurementSource => ({
  type: "balance",
  token,
});
const vault = (address: Address): AssetMeasurementSource => ({
  type: "vault",
  vault: address,
});

type MidnightMeasuredLimit = Exclude<
  OperationLimit | InputOperationLimit,
  {
    readonly type:
      | BlueMarketOperationType
      | VaultOperationType
      | "blueRefinance"
      | "vaultV1MigrateToV2";
  }
>;

/** Describe each quote field's evidence source with an exhaustive operation switch. @internal */
export function operationMeasurementPlan(
  limit: OperationLimit | InputOperationLimit,
): OperationMeasurementPlan {
  switch (limit.type) {
    case "blueSupply":
    case "blueWithdraw": {
      const shares = position(limit.marketId, "supplyShares");
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: market(limit.marketId, "loan"),
        assetsReceived: market(limit.marketId, "loan"),
        sharesMinted: shares,
        sharesBurned: shares,
      };
    }
    case "blueSupplyCollateral":
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: market(limit.marketId, "collateral"),
        assetsReceived: market(limit.marketId, "collateral"),
        collateralSupplied: position(limit.marketId, "collateral"),
      };
    case "blueWithdrawCollateral":
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: market(limit.marketId, "collateral"),
        assetsReceived: market(limit.marketId, "collateral"),
        collateralWithdrawn: position(limit.marketId, "collateral"),
      };
    case "blueBorrow":
    case "blueRepay": {
      const shares = position(limit.marketId, "borrowShares");
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: market(limit.marketId, "loan"),
        assetsReceived: market(limit.marketId, "loan"),
        sharesMinted: shares,
        sharesBurned: shares,
      };
    }
    case "blueSupplyCollateralBorrow": {
      const shares = position(limit.marketId, "borrowShares");
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: market(limit.marketId, "collateral"),
        assetsReceived: market(limit.marketId, "loan"),
        sharesMinted: shares,
        sharesBurned: shares,
        collateralSupplied: position(limit.marketId, "collateral"),
      };
    }
    case "blueRepayWithdrawCollateral": {
      const shares = position(limit.marketId, "borrowShares");
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: market(limit.marketId, "loan"),
        assetsReceived: market(limit.marketId, "collateral"),
        sharesMinted: shares,
        sharesBurned: shares,
        collateralWithdrawn: position(limit.marketId, "collateral"),
      };
    }
    case "blueRefinance":
      return {
        subject: {
          operation: limit.type,
          sourceMarketId: limit.sourceMarketId,
          targetMarketId: limit.targetMarketId,
        },
        assetsPaid: market(limit.sourceMarketId, "loan"),
        assetsReceived: market(limit.sourceMarketId, "loan"),
        sharesMinted: position(limit.targetMarketId, "borrowShares"),
        sharesBurned: position(limit.sourceMarketId, "borrowShares"),
      };
    case "vaultV1Deposit":
    case "vaultV2Deposit":
    case "vaultV1Withdraw":
    case "vaultV2Withdraw":
    case "vaultV1Redeem":
    case "vaultV2Redeem":
    case "vaultV2ForceWithdraw":
    case "vaultV2ForceRedeem":
    case "vaultV1InKindRedeem":
    case "vaultV2InKindRedeem":
      return {
        subject: {
          operation: limit.type,
          vault: limit.vault,
        },
        assetsPaid: vault(limit.vault),
        assetsReceived: vault(limit.vault),
        sharesMinted: balance(limit.vault),
        sharesBurned: balance(limit.vault),
      };
    case "vaultV1MigrateToV2":
      return {
        subject: {
          operation: limit.type,
          sourceVault: limit.sourceVault,
          targetVault: limit.targetVault,
        },
        assetsPaid: vault(limit.sourceVault),
        assetsReceived: vault(limit.sourceVault),
        sharesMinted: balance(limit.targetVault),
        sharesBurned: balance(limit.sourceVault),
      };
    default:
      return midnightMeasurementPlan(limit);
  }
}

/** Measurement sources of a Midnight operation. @internal */
function midnightMeasurementPlan(
  limit: MidnightMeasuredLimit,
): OperationMeasurementPlan {
  switch (limit.type) {
    case "midnightSupplyCollateral":
    case "midnightSupplyCollateralMakeBorrow": {
      const collateral = {
        type: "midnightCollateral",
        marketId: limit.marketId,
        collateralIndex: limit.collateralIndex,
      } as const;
      return {
        subject: {
          operation: limit.type,
          marketId: limit.marketId,
          collateralIndex: limit.collateralIndex,
        },
        assetsPaid: collateral,
        assetsReceived: collateral,
        collateralSupplied: collateral,
      };
    }
    case "midnightSupplyBlueMakeLend": {
      const loanToken: AssetMeasurementSource = {
        type: "token",
        token: limit.loanToken,
      };
      return {
        subject: {
          operation: limit.type,
          loanToken: limit.loanToken,
          marketId: limit.marketId,
          callbackSalt: limit.callbackSalt,
        },
        assetsPaid: loanToken,
        assetsReceived: loanToken,
        sharesMinted: position(limit.marketId, "supplyShares"),
      };
    }
    case "midnightRedeem": {
      const loan = { type: "midnightLoan", marketId: limit.marketId } as const;
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: loan,
        assetsReceived: loan,
        creditRedeemed: { type: "midnightCredit", marketId: limit.marketId },
      };
    }
    case "midnightAdapterSell":
      return {
        subject: {
          operation: limit.type,
          marketId: limit.marketId,
          adapter: limit.adapter,
        },
        assetsReceived: { type: "midnightLoan", marketId: limit.marketId },
        creditRedeemed: { type: "midnightCredit", marketId: limit.marketId },
      };
    case "midnightAdapterBuy":
      return {
        subject: {
          operation: limit.type,
          marketId: limit.marketId,
          adapter: limit.adapter,
          ...(limit.fundingWithdrawal === undefined
            ? {}
            : { fundingWithdrawal: limit.fundingWithdrawal }),
        },
        // The loan token is resolved for the adapter and vault check; the paid amount comes from Take events.
        assetsPaid: { type: "midnightLoan", marketId: limit.marketId },
        unitsBought: { type: "midnightNet", marketId: limit.marketId },
      };
    case "midnightTakeLend": {
      const loan = { type: "midnightLoan", marketId: limit.marketId } as const;
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: loan,
        unitsBought: { type: "midnightNet", marketId: limit.marketId },
      };
    }
    case "midnightTakeBorrow":
    case "midnightTakeWithdraw": {
      const loan = { type: "midnightLoan", marketId: limit.marketId } as const;
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: loan,
        assetsReceived: loan,
        ...(limit.type === "midnightTakeBorrow"
          ? {
              unitsSold: {
                type: "midnightNet",
                marketId: limit.marketId,
              },
            }
          : {
              creditRedeemed: {
                type: "midnightCredit",
                marketId: limit.marketId,
              },
            }),
      };
    }
    case "midnightSupplyCollateralTakeBorrow": {
      const loan = { type: "midnightLoan", marketId: limit.marketId } as const;
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsReceived: loan,
        unitsSold: { type: "midnightNet", marketId: limit.marketId },
      };
    }
    case "midnightSupplyCollateralBatch":
    case "midnightWithdrawCollateralBatch":
      return { subject: { operation: limit.type, marketId: limit.marketId } };
    case "midnightRepayWithdrawCollateral":
    case "midnightTakeRepayWithdrawCollateral":
      return {
        subject: { operation: limit.type, marketId: limit.marketId },
        assetsPaid: { type: "midnightLoan", marketId: limit.marketId },
        debtRepaid: { type: "midnightDebt", marketId: limit.marketId },
      };
    default: {
      const exhaustive: never = limit;
      return exhaustive;
    }
  }
}

/** The two quote fields that price an operation's conversion, with the adverse direction. @internal */
export interface SharePriceMeasurement {
  readonly assets: "assetsPaid" | "assetsReceived";
  readonly shares: "sharesMinted" | "sharesBurned";
  /** True when a higher realized assets-per-share rate is adverse for the caller. */
  readonly higherIsAdverse: boolean;
}

const PAY_PER_MINTED: SharePriceMeasurement = {
  assets: "assetsPaid",
  shares: "sharesMinted",
  higherIsAdverse: true,
};
const RECEIVE_PER_BURNED: SharePriceMeasurement = {
  assets: "assetsReceived",
  shares: "sharesBurned",
  higherIsAdverse: false,
};
const RECEIVE_PER_DEBT_MINTED: SharePriceMeasurement = {
  assets: "assetsReceived",
  shares: "sharesMinted",
  higherIsAdverse: false,
};
const PAY_PER_DEBT_BURNED: SharePriceMeasurement = {
  assets: "assetsPaid",
  shares: "sharesBurned",
  higherIsAdverse: true,
};

const SHARE_PRICE_MEASUREMENTS = {
  blueSupply: PAY_PER_MINTED,
  blueWithdraw: RECEIVE_PER_BURNED,
  blueSupplyCollateral: null,
  blueBorrow: RECEIVE_PER_DEBT_MINTED,
  blueSupplyCollateralBorrow: RECEIVE_PER_DEBT_MINTED,
  blueRepay: PAY_PER_DEBT_BURNED,
  blueWithdrawCollateral: null,
  blueRepayWithdrawCollateral: PAY_PER_DEBT_BURNED,
  blueRefinance: null,
  vaultV1Deposit: PAY_PER_MINTED,
  vaultV2Deposit: PAY_PER_MINTED,
  vaultV1Withdraw: RECEIVE_PER_BURNED,
  vaultV2Withdraw: RECEIVE_PER_BURNED,
  vaultV1Redeem: RECEIVE_PER_BURNED,
  vaultV2Redeem: RECEIVE_PER_BURNED,
  vaultV2ForceWithdraw: RECEIVE_PER_BURNED,
  vaultV2ForceRedeem: RECEIVE_PER_BURNED,
  vaultV1InKindRedeem: null,
  vaultV2InKindRedeem: null,
  vaultV1MigrateToV2: null,
  midnightSupplyCollateralBatch: null,
  midnightWithdrawCollateralBatch: null,
  midnightSupplyCollateral: null,
  midnightSupplyCollateralMakeBorrow: null,
  midnightSupplyBlueMakeLend: null,
  midnightRedeem: null,
  midnightTakeLend: null,
  midnightTakeBorrow: null,
  midnightTakeWithdraw: null,
  midnightAdapterSell: null,
  midnightAdapterBuy: null,
  midnightSupplyCollateralTakeBorrow: null,
  midnightRepayWithdrawCollateral: null,
  midnightTakeRepayWithdrawCollateral: null,
} as const satisfies Record<OperationType, SharePriceMeasurement | null>;

/**
 * The quote pair a `sharePrice` limit prices for an operation type, or
 * `undefined` when the operation's wallet deltas price no single conversion.
 * @internal
 */
export function sharePriceMeasurement(
  type: OperationType,
): SharePriceMeasurement | undefined {
  return SHARE_PRICE_MEASUREMENTS[type] ?? undefined;
}

/**
 * The market field a `position` bound reads for an operation, or `undefined`
 * when the operation's subject is not a single Blue position.
 * @internal
 */
export function positionBoundsMarketField(
  type: OperationType,
): "marketId" | "targetMarketId" | undefined {
  switch (type) {
    case "blueSupply":
    case "blueWithdraw":
    case "blueSupplyCollateral":
    case "blueBorrow":
    case "blueSupplyCollateralBorrow":
    case "blueRepay":
    case "blueWithdrawCollateral":
    case "blueRepayWithdrawCollateral":
      return "marketId";
    case "blueRefinance":
      return "targetMarketId";
    case "vaultV1Deposit":
    case "vaultV2Deposit":
    case "vaultV1Withdraw":
    case "vaultV2Withdraw":
    case "vaultV1Redeem":
    case "vaultV2Redeem":
    case "vaultV2ForceWithdraw":
    case "vaultV2ForceRedeem":
    case "vaultV1InKindRedeem":
    case "vaultV2InKindRedeem":
    case "vaultV1MigrateToV2":
    case "midnightSupplyCollateral":
    case "midnightSupplyCollateralMakeBorrow":
    case "midnightSupplyBlueMakeLend":
    case "midnightRedeem":
    case "midnightTakeLend":
    case "midnightTakeBorrow":
    case "midnightTakeWithdraw":
    case "midnightAdapterSell":
    case "midnightAdapterBuy":
    case "midnightSupplyCollateralTakeBorrow":
    case "midnightSupplyCollateralBatch":
    case "midnightWithdrawCollateralBatch":
    case "midnightRepayWithdrawCollateral":
    case "midnightTakeRepayWithdrawCollateral":
      return undefined;
    default: {
      const exhaustive: never = type;
      return exhaustive;
    }
  }
}

/**
 * The Blue market a `position` bound reads for an operation, or `undefined`
 * when the operation's subject is not a single Blue position. `blueRefinance`
 * bounds the target market, where the debt lands.
 * @internal
 */
export function positionBoundsMarketId(
  limit: OperationLimit | InputOperationLimit,
): MarketId | undefined {
  const marketField = positionBoundsMarketField(limit.type);
  if (marketField === "marketId") {
    return "marketId" in limit &&
      limit.type !== "midnightSupplyCollateralBatch" &&
      limit.type !== "midnightWithdrawCollateralBatch" &&
      limit.type !== "midnightSupplyCollateral" &&
      limit.type !== "midnightSupplyCollateralMakeBorrow" &&
      limit.type !== "midnightRedeem" &&
      limit.type !== "midnightTakeLend" &&
      limit.type !== "midnightTakeBorrow" &&
      limit.type !== "midnightTakeWithdraw" &&
      limit.type !== "midnightAdapterSell" &&
      limit.type !== "midnightAdapterBuy" &&
      limit.type !== "midnightSupplyCollateralTakeBorrow" &&
      limit.type !== "midnightRepayWithdrawCollateral" &&
      limit.type !== "midnightTakeRepayWithdrawCollateral"
      ? limit.marketId
      : undefined;
  }
  if (marketField === "targetMarketId") {
    return "targetMarketId" in limit ? limit.targetMarketId : undefined;
  }
  return undefined;
}
