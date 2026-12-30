import type { MarketId } from '@morpho-org/blue-sdk';
import type { Payload } from '@morpho-org/midnight-sdk';
import type { Address, Hex } from 'viem';

import type { BlueBorrowPlanParams } from './blue/borrow.js';
import type { BlueClosePlanParams } from './blue/close.js';
import type { BlueDeleverPlanParams } from './blue/delever.js';
import type { BlueLeverPlanParams } from './blue/lever.js';
import type { BlueRefinancePlanParams } from './blue/refinance.js';
import type { BlueRepayPlanParams } from './blue/repay.js';
import type { BlueRepayWithdrawCollateralPlanParams } from './blue/repayWithdrawCollateral.js';
import type { BlueSupplyPlanParams } from './blue/supply.js';
import type { BlueSupplyCollateralPlanParams } from './blue/supplyCollateral.js';
import type { BlueSupplyCollateralBorrowPlanParams } from './blue/supplyCollateralBorrow.js';
import type { BlueWithdrawPlanParams } from './blue/withdraw.js';
import type { BlueWithdrawBuyCallbackPlanParams } from './blue/withdrawBuyCallback.js';
import type { BlueWithdrawCollateralPlanParams } from './blue/withdrawCollateral.js';
import type {
  MidnightRollPlanParams,
  MidnightSetBlueFallbackRollingPlanParams,
} from './midnight/blueFallbackRolling.js';
import type { MidnightCancelOffersPlanParams } from './midnight/cancelOffers.js';
import type { MidnightMakeBorrowPlanParams } from './midnight/makeBorrow.js';
import type { MidnightMakeLendPlanParams } from './midnight/makeLend.js';
import type { MidnightMakeRepayPlanParams } from './midnight/makeRepay.js';
import type { MidnightMakeWithdrawPlanParams } from './midnight/makeWithdraw.js';
import type { MidnightRedeemPlanParams } from './midnight/redeem.js';
import type { MidnightRepayWithdrawCollateralPlanParams } from './midnight/repayWithdrawCollateral.js';
import type { MidnightSupplyBlueMakeLendPlanParams } from './midnight/supplyBlueMakeLend.js';
import type { MidnightSupplyCollateralPlanParams } from './midnight/supplyCollateral.js';
import type { MidnightSupplyCollateralBatchPlanParams } from './midnight/supplyCollateralBatch.js';
import type { MidnightSupplyCollateralMakeBorrowPlanParams } from './midnight/supplyCollateralMakeBorrow.js';
import type { MidnightSupplyCollateralWithNativePlanParams } from './midnight/supplyCollateralWithNative.js';
import type {
  MidnightSupplyCollateralTakeBorrowPlanParams,
  MidnightTakeBorrowPlanParams,
} from './midnight/takeBorrow.js';
import type { MidnightTakeLendPlanParams } from './midnight/takeLend.js';
import type { MidnightTakeRepayWithdrawCollateralPlanParams } from './midnight/takeRepayWithdrawCollateral.js';
import type { MidnightTakeWithdrawPlanParams } from './midnight/takeWithdraw.js';
import type { MidnightWithdrawCollateralPlanParams } from './midnight/withdrawCollateral.js';
import type { MidnightWithdrawCollateralBatchPlanParams } from './midnight/withdrawCollateralBatch.js';
import type { PlanAction, PlanResolution } from './resolution.js';
import type { VaultV1DepositPlanParams } from './vaultv1/deposit.js';
import type { VaultV1InKindRedeemPlanParams } from './vaultv1/inKindRedeem.js';
import type { VaultV1MigrateToV2PlanParams } from './vaultv1/migrateToV2.js';
import type { VaultV1RedeemPlanParams } from './vaultv1/redeem.js';
import type { VaultV1WithdrawPlanParams } from './vaultv1/withdraw.js';
import type { VaultV2DepositPlanParams } from './vaultv2/deposit.js';
import type { VaultV2ForceRedeemPlanParams } from './vaultv2/forceRedeem.js';
import type { VaultV2ForceWithdrawPlanParams } from './vaultv2/forceWithdraw.js';
import type { VaultV2InKindRedeemPlanParams } from './vaultv2/inKindRedeem.js';
import type { VaultV2RedeemPlanParams } from './vaultv2/redeem.js';
import type { VaultV2WithdrawPlanParams } from './vaultv2/withdraw.js';

import { resolveBlueBorrowPlan } from './blue/borrow.js';
import { resolveBlueClosePlan } from './blue/close.js';
import { resolveBlueDeleverPlan } from './blue/delever.js';
import { resolveBlueLeverPlan } from './blue/lever.js';
import { resolveBlueRefinancePlan } from './blue/refinance.js';
import { resolveBlueRepayPlan } from './blue/repay.js';
import { resolveBlueRepayWithdrawCollateralPlan } from './blue/repayWithdrawCollateral.js';
import { resolveBlueSupplyPlan } from './blue/supply.js';
import { resolveBlueSupplyCollateralPlan } from './blue/supplyCollateral.js';
import { resolveBlueSupplyCollateralBorrowPlan } from './blue/supplyCollateralBorrow.js';
import { resolveBlueWithdrawPlan } from './blue/withdraw.js';
import { resolveBlueWithdrawBuyCallbackPlan } from './blue/withdrawBuyCallback.js';
import { resolveBlueWithdrawCollateralPlan } from './blue/withdrawCollateral.js';
import { resolveVaultDepositPlan } from './deposit.js';
import { InvalidTransactionPlanError } from './error.js';
import {
  resolveMidnightRollPlan,
  resolveMidnightSetBlueFallbackRollingPlan,
} from './midnight/blueFallbackRolling.js';
import { resolveMidnightCancelOffersPlan } from './midnight/cancelOffers.js';
import { resolveMidnightMakerPublicationPlan } from './midnight/makerPublication.js';
import { resolveMidnightRedeemPlan } from './midnight/redeem.js';
import { resolveMidnightRepayWithdrawCollateralPlan } from './midnight/repayWithdrawCollateral.js';
import { resolveMidnightSupplyBlueMakeLendPlan } from './midnight/supplyBlueMakeLend.js';
import { resolveMidnightSupplyCollateralPlan } from './midnight/supplyCollateral.js';
import { resolveMidnightSupplyCollateralBatchPlan } from './midnight/supplyCollateralBatch.js';
import { resolveMidnightSupplyCollateralMakeBorrowPlan } from './midnight/supplyCollateralMakeBorrow.js';
import { resolveMidnightSupplyCollateralWithNativePlan } from './midnight/supplyCollateralWithNative.js';
import {
  resolveMidnightSupplyCollateralTakeBorrowPlan,
  resolveMidnightTakeBorrowPlan,
} from './midnight/takeBorrow.js';
import { resolveMidnightTakeLendPlan } from './midnight/takeLend.js';
import { resolveMidnightTakeRepayWithdrawCollateralPlan } from './midnight/takeRepayWithdrawCollateral.js';
import { resolveMidnightTakeWithdrawPlan } from './midnight/takeWithdraw.js';
import { resolveMidnightWithdrawCollateralPlan } from './midnight/withdrawCollateral.js';
import { resolveMidnightWithdrawCollateralBatchPlan } from './midnight/withdrawCollateralBatch.js';
import { resolveVaultRedeemPlan } from './redeem.js';
import { resolveVaultV1InKindRedeemPlan } from './vaultv1/inKindRedeem.js';
import { resolveVaultV1MigrateToV2Plan } from './vaultv1/migrateToV2.js';
import { resolveVaultV2ForceWithdrawPlan } from './vaultv2/forceWithdraw.js';
import { resolveVaultV2InKindRedeemPlan } from './vaultv2/inKindRedeem.js';
import {
  resolveVaultMidnightMakeLend,
  type VaultV2MidnightMakeLendPlanParams,
} from './vaultv2/midnight.js';
import {
  resolveVaultMidnightCancel,
  type VaultV2MidnightCancelPlanParams,
} from './vaultv2/midnight.js';
import {
  resolveVaultMidnightRedeem,
  type VaultV2MidnightRedeemPlanParams,
} from './vaultv2/midnight.js';
import { resolveVaultWithdrawPlan } from './withdraw.js';

/**
 * The `params` each morpho-sdk prepare function takes, keyed by the intent `type`, which is the
 * prepare function's name without `prepare` (`prepareVaultV2Deposit` → `"vaultV2Deposit"`).
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanIntentParams {
  readonly vaultV1Deposit: VaultV1DepositPlanParams;
  readonly vaultV2Deposit: VaultV2DepositPlanParams;
  readonly vaultV1Withdraw: VaultV1WithdrawPlanParams;
  readonly vaultV2Withdraw: VaultV2WithdrawPlanParams;
  readonly vaultV1Redeem: VaultV1RedeemPlanParams;
  readonly vaultV2Redeem: VaultV2RedeemPlanParams;
  readonly vaultV1MigrateToV2: VaultV1MigrateToV2PlanParams;
  readonly vaultV1InKindRedeem: VaultV1InKindRedeemPlanParams;
  readonly vaultV2InKindRedeem: VaultV2InKindRedeemPlanParams;
  readonly vaultV2MidnightRedeem: VaultV2MidnightRedeemPlanParams;
  readonly vaultV2MidnightCancel: VaultV2MidnightCancelPlanParams;
  readonly vaultV2MidnightMakeLend: VaultV2MidnightMakeLendPlanParams;
  readonly vaultV2ForceRedeem: VaultV2ForceRedeemPlanParams;
  readonly vaultV2ForceWithdraw: VaultV2ForceWithdrawPlanParams;
  readonly blueSupply: BlueSupplyPlanParams;
  readonly blueWithdraw: BlueWithdrawPlanParams;
  readonly blueSupplyCollateral: BlueSupplyCollateralPlanParams;
  readonly blueWithdrawCollateral: BlueWithdrawCollateralPlanParams;
  readonly blueBorrow: BlueBorrowPlanParams;
  readonly blueRepay: BlueRepayPlanParams;
  readonly blueSupplyCollateralBorrow: BlueSupplyCollateralBorrowPlanParams;
  readonly blueRepayWithdrawCollateral: BlueRepayWithdrawCollateralPlanParams;
  readonly blueRefinance: BlueRefinancePlanParams;
  readonly blueWithdrawBuyCallback: BlueWithdrawBuyCallbackPlanParams;
  readonly blueLever: BlueLeverPlanParams;
  readonly blueDelever: BlueDeleverPlanParams;
  readonly blueClose: BlueClosePlanParams;
  readonly midnightSupplyCollateral: MidnightSupplyCollateralPlanParams;
  readonly midnightSupplyCollateralWithNative: MidnightSupplyCollateralWithNativePlanParams;
  readonly midnightSupplyCollateralBatch: MidnightSupplyCollateralBatchPlanParams;
  readonly midnightWithdrawCollateral: MidnightWithdrawCollateralPlanParams;
  readonly midnightWithdrawCollateralBatch: MidnightWithdrawCollateralBatchPlanParams;
  readonly midnightRedeem: MidnightRedeemPlanParams;
  readonly midnightTakeLend: MidnightTakeLendPlanParams;
  readonly midnightTakeBorrow: MidnightTakeBorrowPlanParams;
  readonly midnightTakeWithdraw: MidnightTakeWithdrawPlanParams;
  readonly midnightSupplyCollateralTakeBorrow: MidnightSupplyCollateralTakeBorrowPlanParams;
  readonly midnightRepayWithdrawCollateral: MidnightRepayWithdrawCollateralPlanParams;
  readonly midnightTakeRepayWithdrawCollateral: MidnightTakeRepayWithdrawCollateralPlanParams;
  readonly midnightSupplyCollateralMakeBorrow: MidnightSupplyCollateralMakeBorrowPlanParams;
  readonly midnightMakeBorrow: MidnightMakeBorrowPlanParams;
  readonly midnightMakeLend: MidnightMakeLendPlanParams;
  readonly midnightMakeRepay: MidnightMakeRepayPlanParams;
  readonly midnightMakeWithdraw: MidnightMakeWithdrawPlanParams;
  readonly midnightSupplyBlueMakeLend: MidnightSupplyBlueMakeLendPlanParams;
  readonly midnightCancelOffers: MidnightCancelOffersPlanParams;
  readonly midnightSetBlueFallbackRolling: MidnightSetBlueFallbackRollingPlanParams;
  readonly midnightRoll: MidnightRollPlanParams;
}

/**
 * The original intent a TransactionPlan was prepared from: the morpho-sdk prepare function's
 * name without `prepare`, and the `params` passed to it.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export type TransactionPlanIntent = {
  [T in keyof TransactionPlanIntentParams]: {
    readonly type: T;
    readonly params: TransactionPlanIntentParams[T];
  };
}[keyof TransactionPlanIntentParams];

/**
 * The terms a TransactionPlan prepared from an intent must hold, rebuilt from the intent alone by
 * the same pure code its prepare function runs before any RPC read: the plan header, the operation
 * step's action without signature references, and the ERC-20 pull and Morpho authorization the
 * operation needs. Approval and authorization steps, and the requests that replace them, depend on
 * onchain state and are not part of it.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanIntentResolution {
  readonly chainId: number;
  readonly account: Address;
  readonly expiresAt: number;
  readonly calldataOrigin?: Hex;
  /** The operation step's action, as the plan stores it when the step references no request. */
  readonly action: PlanAction;
  /** The ERC-20 pull the operation makes from `account`, which approvals and permits fund. */
  readonly tokenPull?: {
    readonly token: Address;
    readonly spender: Address;
    readonly amount: bigint;
  };
  /** The Morpho Blue authorization the operation needs, granted by a step or a signature. */
  readonly authorization?: { readonly authorized: Address };
  /**
   * For a Lever, Delever or Close: the ZeroExLeverageBundlesV1 it calls, the ERC-20 pulls the
   * bundle makes from `account` (each approved to the bundle before the operation), and whether
   * the bundle must be authorized on Morpho Blue, which the plan grants before the operation when
   * the account has not already authorized it. A grant to the shipped bundle stays in place; a grant
   * to an integrator-registered bundle is revoked after the operation.
   */
  readonly leverage?: {
    readonly bundle: Address;
    readonly tokenPulls: readonly { readonly token: Address; readonly amount: bigint }[];
    readonly authorization: boolean;
  };
  /**
   * For a Midnight operation: the ERC-20 pulls it makes from `account`, each with the spender the
   * plan approves before the operation (Midnight core or MidnightBundlesV2), and the address the
   * account must authorize on Midnight, which the plan authorizes before the operation when the
   * account has not already.
   */
  readonly midnight?: {
    readonly tokenPulls: readonly {
      readonly token: Address;
      readonly spender: Address;
      readonly amount: bigint;
    }[];
    readonly authorized?: Address;
  };
  /**
   * For a BlueFallbackRolling `setConfig` that enables a configuration: the BlueFallbackRolling
   * contract the account must authorize on Midnight and on Morpho Blue, which the plan authorizes
   * before the `setConfig` step for each one the account has not already.
   */
  readonly rolling?: { readonly authorized: Address };
  /**
   * For a Midnight maker publication: the `(offer, ratifierData)` items the plan's gzip-compressed
   * `payload` must decode to, in order. `action.inputs` omits `payload`.
   */
  readonly publication?: {
    readonly items: readonly Payload.Item[];
    readonly isSubRatifier?: boolean;
  };
  /**
   * For an operation whose execution resolves amounts its action does not fix, those amounts as
   * the intent's snapshots quote them: what an entity caller computes and passes to a simulator as
   * its expected quote. A Blue refinance quotes the source borrow shares it burns and a cap on the
   * destination borrow shares it mints; a BlueBuyCallback withdrawal quotes the callback's supply
   * shares and its snapshot payout as a floor; an in-kind exit quotes a cap on the shares it burns,
   * its idle payout and a floor on the Blue supply shares it delivers per market.
   */
  readonly quote?: {
    /** Shares the operation burns. */
    readonly sharesBurned?: bigint;
    /** Upper bound on the shares the operation mints. */
    readonly sharesMinted?: bigint;
    /** Lower bound on the assets the operation pays its receiver. */
    readonly assetsReceived?: bigint;
    /** For an in-kind exit: lower bounds on the Blue supply shares it delivers, per market. */
    readonly positions?: readonly { readonly marketId: MarketId; readonly supplyShares: bigint }[];
  };
}

type Resolver<T extends keyof TransactionPlanIntentParams> = (
  params: TransactionPlanIntentParams[T],
  now: bigint,
) => PlanResolution;

const RESOLVERS: { readonly [T in keyof TransactionPlanIntentParams]?: Resolver<T> } = {
  vaultV1Deposit: (params, now) =>
    resolveVaultDepositPlan({ ...params, type: 'vaultV1Deposit' }, now),
  vaultV2Deposit: (params, now) =>
    resolveVaultDepositPlan({ ...params, type: 'vaultV2Deposit' }, now),
  vaultV1Withdraw: (params, now) =>
    resolveVaultWithdrawPlan({ ...params, type: 'vaultV1Withdraw' }, now),
  vaultV2Withdraw: (params, now) =>
    resolveVaultWithdrawPlan({ ...params, type: 'vaultV2Withdraw' }, now),
  vaultV1Redeem: (params, now) => resolveVaultRedeemPlan({ ...params, type: 'vaultV1Redeem' }, now),
  vaultV2Redeem: (params, now) => resolveVaultRedeemPlan({ ...params, type: 'vaultV2Redeem' }, now),
  vaultV1MigrateToV2: resolveVaultV1MigrateToV2Plan,
  blueBorrow: resolveBlueBorrowPlan,
  blueRefinance: resolveBlueRefinancePlan,
  blueWithdrawBuyCallback: resolveBlueWithdrawBuyCallbackPlan,
  blueClose: resolveBlueClosePlan,
  blueDelever: resolveBlueDeleverPlan,
  blueLever: resolveBlueLeverPlan,
  blueRepay: resolveBlueRepayPlan,
  blueRepayWithdrawCollateral: resolveBlueRepayWithdrawCollateralPlan,
  blueSupply: resolveBlueSupplyPlan,
  blueSupplyCollateral: resolveBlueSupplyCollateralPlan,
  blueSupplyCollateralBorrow: resolveBlueSupplyCollateralBorrowPlan,
  blueWithdraw: resolveBlueWithdrawPlan,
  blueWithdrawCollateral: resolveBlueWithdrawCollateralPlan,
  vaultV1InKindRedeem: resolveVaultV1InKindRedeemPlan,
  vaultV2InKindRedeem: resolveVaultV2InKindRedeemPlan,
  vaultV2ForceWithdraw: resolveVaultV2ForceWithdrawPlan,
  midnightCancelOffers: resolveMidnightCancelOffersPlan,
  vaultV2MidnightRedeem: resolveVaultMidnightRedeem,
  vaultV2MidnightCancel: resolveVaultMidnightCancel,
  vaultV2MidnightMakeLend: resolveVaultMidnightMakeLend,
  midnightRedeem: resolveMidnightRedeemPlan,
  midnightRepayWithdrawCollateral: resolveMidnightRepayWithdrawCollateralPlan,
  midnightSupplyCollateral: resolveMidnightSupplyCollateralPlan,
  midnightSupplyCollateralBatch: resolveMidnightSupplyCollateralBatchPlan,
  midnightSupplyCollateralWithNative: resolveMidnightSupplyCollateralWithNativePlan,
  midnightWithdrawCollateral: resolveMidnightWithdrawCollateralPlan,
  midnightWithdrawCollateralBatch: resolveMidnightWithdrawCollateralBatchPlan,
  midnightTakeLend: resolveMidnightTakeLendPlan,
  midnightSupplyCollateralMakeBorrow: resolveMidnightSupplyCollateralMakeBorrowPlan,
  midnightSupplyBlueMakeLend: resolveMidnightSupplyBlueMakeLendPlan,
  midnightMakeLend: (params, now) =>
    resolveMidnightMakerPublicationPlan(params, { now, type: 'midnightMakeLend' }),
  midnightMakeRepay: (params, now) =>
    resolveMidnightMakerPublicationPlan(params, { now, type: 'midnightMakeRepay' }),
  midnightMakeBorrow: (params, now) =>
    resolveMidnightMakerPublicationPlan(params, { now, type: 'midnightMakeBorrow' }),
  midnightMakeWithdraw: (params, now) =>
    resolveMidnightMakerPublicationPlan(params, { now, type: 'midnightMakeWithdraw' }),
  midnightTakeBorrow: resolveMidnightTakeBorrowPlan,
  midnightTakeWithdraw: resolveMidnightTakeWithdrawPlan,
  midnightSupplyCollateralTakeBorrow: resolveMidnightSupplyCollateralTakeBorrowPlan,
  midnightTakeRepayWithdrawCollateral: resolveMidnightTakeRepayWithdrawCollateralPlan,
  midnightSetBlueFallbackRolling: resolveMidnightSetBlueFallbackRollingPlan,
  midnightRoll: resolveMidnightRollPlan,
};

/**
 * Rebuilds the terms a TransactionPlan prepared from `intent` must hold, with no RPC read and no
 * clock: the same pure code the prepare function runs before reading which permissions are
 * granted. A simulator compares them with a plan to check that it was prepared from this intent.
 * `params.now` is required, as the reference time the plan was prepared at: it fixes the default
 * expiry and every time-dependent bound.
 * @param intent - The prepare function's name without `prepare`, and the params passed to it.
 * @returns The plan header, operation action and permissions the intent implies.
 * @throws {InvalidTransactionPlanError} When `params.now` is missing, or the intent type has no
 *   pure planner yet (`path: "$.type"`).
 * @throws The prepare function's own validation errors, for params it would reject.
 * @throws {InsufficientBlueLiquidityError} For a `blueWithdraw`, `blueBorrow`,
 *   `blueSupplyCollateralBorrow` or `blueWithdrawBuyCallback` intent whose amount is above the liquidity
 *   of its position snapshot's market plus its reallocated assets.
 * @example
 * ```ts
 * import { planTransactionPlanIntent, type VaultV2DepositPlanParams } from "@morpho-org/morpho-sdk";
 *
 * declare const params: VaultV2DepositPlanParams;
 * const { action, tokenPull } = planTransactionPlanIntent({ type: "vaultV2Deposit", params });
 * ```
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export function planTransactionPlanIntent(
  intent: TransactionPlanIntent,
): TransactionPlanIntentResolution {
  const resolve = RESOLVERS[intent.type] as Resolver<typeof intent.type> | undefined;
  if (resolve === undefined) {
    throw new InvalidTransactionPlanError({
      path: '$.type',
      reason: `"${intent.type}" has no pure planner yet`,
    });
  }
  const { now } = intent.params as { readonly now?: bigint };
  if (now === undefined) {
    throw new InvalidTransactionPlanError({
      path: '$.params.now',
      reason:
        'expected the reference time the plan was prepared at, which fixes its expiry and bounds',
    });
  }
  const {
    intent: resolved,
    action,
    tokenPull,
    authorization,
    leverage,
    midnight,
    rolling,
    publication,
    quote,
  } = resolve(intent.params as never, now);
  return {
    chainId: intent.params.chainId,
    account: intent.params.account,
    expiresAt: resolved.expiresAt,
    ...(resolved.calldataOrigin !== undefined && { calldataOrigin: resolved.calldataOrigin }),
    action,
    ...(tokenPull !== undefined && { tokenPull }),
    ...(authorization !== undefined && { authorization }),
    ...(leverage !== undefined && { leverage }),
    ...(midnight !== undefined && { midnight }),
    ...(rolling !== undefined && { rolling }),
    ...(publication !== undefined && { publication }),
    ...(quote !== undefined && { quote }),
  };
}
