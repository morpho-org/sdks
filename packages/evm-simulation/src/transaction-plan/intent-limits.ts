import {
  computeLeveragePenaltyAssets,
  planTransactionPlanIntent,
  type BlueRepayPlanParams,
  type TransactionPlan,
  type TransactionPlanIntent,
  type TransactionPlanIntentParams,
  type TransactionPlanIntentResolution,
} from '@morpho-org/morpho-sdk';
import { isAddress, isAddressEqual, maxUint256 } from 'viem';

import type {
  InputOperationLimit,
  LeverageOperationLimit,
  MidnightRollOperationLimit,
  OperationLimit,
  RepayInputs,
  SimulationEffect,
} from '../limits.js';

import { SimulationValidationError, TransactionPlanSimulationError } from '../errors.js';
import { toActionOperationLimits } from './action-limits.js';
import { type LeveragePlanAction, toLeverageOperationLimit } from './leverage-limit.js';

export type { TransactionPlanIntent, TransactionPlanIntentParams };

/**
 * What a TransactionPlan prepared from an intent must hold and do, compiled from the intent alone:
 * the terms morpho-sdk rebuilds from it (`plan`), which the plan's header, steps and signature
 * requests must match, and the typed-input operation limits `simulate` checks its run against.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface IntentSimulationLimits {
  readonly kind: 'intent';
  /** The intent the recipe was compiled from. */
  readonly intent: TransactionPlanIntent;
  /** The header, operation action and permissions morpho-sdk rebuilds from the intent. */
  readonly plan: TransactionPlanIntentResolution;
  /**
   * The `simulate` operation limits of the intent: a typed-input limit resolved against
   * pinned-block state, or for a Lever, Delever or Close the leverage limit of its rebuilt swap
   * bounds.
   */
  readonly operations: readonly (
    | InputOperationLimit
    | LeverageOperationLimit
    | MidnightRollOperationLimit
    | OperationLimit
  )[];
  /**
   * For a Midnight offer cancellation or a BlueFallbackRolling `setConfig`: the exact cancellation
   * or configuration effect, in place of an operation.
   */
  readonly effects?: readonly SimulationEffect[];
}

/**
 * How limits derive from an intent type: `input` for a typed-input limit read from its params,
 * `leverage` for the leverage limit of the swap bounds morpho-sdk rebuilds from its quote, `action`
 * for the limits `toSimulationLimits` gives the operation morpho-sdk rebuilds from it, `pinned`
 * for those limits with a quote only state at the simulation's pinned block gives (the Blue share
 * floor of a Blue-funded lend publication), and `unsupported` for a type with no derivation yet.
 * @internal
 */
export const INTENT_LIMIT_KINDS = {
  vaultV1Deposit: 'input',
  vaultV2Deposit: 'input',
  vaultV1Withdraw: 'input',
  vaultV2Withdraw: 'input',
  vaultV1Redeem: 'input',
  vaultV2Redeem: 'input',
  vaultV1MigrateToV2: 'input',
  blueSupply: 'input',
  blueWithdraw: 'input',
  blueSupplyCollateral: 'input',
  blueWithdrawCollateral: 'input',
  blueBorrow: 'input',
  blueRepay: 'input',
  blueSupplyCollateralBorrow: 'input',
  blueRepayWithdrawCollateral: 'input',
  vaultV1InKindRedeem: 'action',
  vaultV2InKindRedeem: 'action',
  vaultV2MidnightRedeem: 'action',
  vaultV2MidnightCancel: 'execution',
  vaultV2MidnightMakeLend: 'execution',
  vaultV2ForceRedeem: 'unsupported',
  vaultV2ForceWithdraw: 'action',
  blueRefinance: 'action',
  blueWithdrawBuyCallback: 'action',
  blueLever: 'leverage',
  blueDelever: 'leverage',
  blueClose: 'leverage',
  midnightSupplyCollateral: 'action',
  midnightSupplyCollateralWithNative: 'action',
  midnightSupplyCollateralBatch: 'action',
  midnightWithdrawCollateral: 'action',
  midnightWithdrawCollateralBatch: 'action',
  midnightRedeem: 'action',
  midnightTakeLend: 'action',
  midnightTakeBorrow: 'action',
  midnightTakeWithdraw: 'action',
  midnightSupplyCollateralTakeBorrow: 'action',
  midnightRepayWithdrawCollateral: 'action',
  midnightTakeRepayWithdrawCollateral: 'action',
  midnightSupplyCollateralMakeBorrow: 'action',
  midnightMakeBorrow: 'action',
  midnightMakeLend: 'action',
  midnightMakeRepay: 'action',
  midnightMakeWithdraw: 'action',
  midnightSupplyBlueMakeLend: 'pinned',
  midnightCancelOffers: 'action',
  midnightSetBlueFallbackRolling: 'action',
  midnightRoll: 'action',
} as const satisfies {
  readonly [T in keyof TransactionPlanIntentParams]:
    | 'input'
    | 'leverage'
    | 'action'
    | 'pinned'
    | 'execution'
    | 'unsupported';
};

type InputIntent = Extract<
  TransactionPlanIntent,
  {
    readonly type: {
      [T in keyof typeof INTENT_LIMIT_KINDS]: (typeof INTENT_LIMIT_KINDS)[T] extends 'input'
        ? T
        : never;
    }[keyof typeof INTENT_LIMIT_KINDS];
  }
>;

/** A quote read at the simulation's pinned block: a Blue-funded lend publication's share floor. @internal */
export interface PinnedQuote {
  readonly sharesMinted: bigint;
}

const WAD_PER_BASIS_POINT = 10n ** 14n;

/**
 * Compiles what a TransactionPlan prepared from `intent` must hold and do, from the intent alone,
 * never from the plan's own steps or calldata. `plan` holds the header, operation action and
 * permissions morpho-sdk rebuilds from the intent with no RPC read; `simulateTransactionPlan`
 * requires the plan to match them exactly, so another amount, price cap, fee, recipient, funding
 * source or extra step fails before the run. `operations` holds the typed-input limit of the
 * intent's amounts, referral fee and allocator legs, which `simulate` resolves against pinned-block
 * state and checks the run against, as for an entity-built transaction. For a Lever, Delever or
 * Close it holds the `LeverageOperationLimit` of the swap bounds, Settler and fee morpho-sdk
 * rebuilds from the intent's quote and snapshot; the quote is the caller's input, as on the entity
 * path. For a Midnight intent, a Blue refinance, a BlueBuyCallback withdrawal, an in-kind exit or a
 * force withdrawal it holds the limits `toSimulationLimits(action, options)` gives the operation
 * morpho-sdk rebuilds from the intent, with the shares, payout and positions morpho-sdk quotes
 * from the intent's snapshots as `expected`, and for an offer cancellation or a BlueFallbackRolling
 * `setConfig` `effects` holds its exact cancellation or configuration effect instead. A
 * BlueFallbackRolling roll of the account's own position holds the roll limit
 * `toMidnightRollSimulationLimits` gives its rebuilt action.
 *
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * @param intent - The prepare function's intent type and the `params` passed to it, with
 *   `params.now` set to the time it ran (see {@link normalizeTransactionPlanIntent}).
 * @returns The intent's rebuilt plan terms and its `simulate` operation limits.
 * @throws {TransactionPlanSimulationError} `"unsupportedLimits"` for a Vault V2 force redeem,
 *   whose limits need the quote its prepare function computes (simulate it with `simulate` and
 *   limits of your own), and for a Blue-funded Midnight lend publication, whose Blue share floor
 *   is read at the simulation's pinned block (simulate it with `simulateTransactionPlan`), and for a
 *   BlueFallbackRolling roll of another borrower's position, which has no limit form.
 * @throws {SimulationValidationError} When the intent is not `{ type, params }` with a known type,
 *   or its params cannot be read or rebuilt: a missing field or `params.now`, a negative leg
 *   amount, a fractional fee, `reallocations` that are not an array, or params the prepare
 *   function would reject. For a Blue withdrawal or borrow above the liquidity of the intent's
 *   position snapshot plus its reallocations, `cause` is morpho-sdk's `InsufficientBlueLiquidityError`.
 * @example
 * ```ts
 * import type { VaultV2DepositPlanParams } from "@morpho-org/morpho-sdk";
 * import { toTransactionPlanIntentLimits } from "@morpho-org/evm-simulation";
 *
 * declare const params: VaultV2DepositPlanParams;
 * const limits = toTransactionPlanIntentLimits({ type: "vaultV2Deposit", params });
 * ```
 */
export function toTransactionPlanIntentLimits(
  intent: TransactionPlanIntent,
): IntentSimulationLimits {
  if (intent?.type === 'vaultV2MidnightCancel' || intent?.type === 'vaultV2MidnightMakeLend') {
    throw new TransactionPlanSimulationError({
      reason: 'unsupportedLimits',
      message:
        'For execution-only allocator calls use simulateTransactionPlan or toVaultV2MidnightSimulationLimits.',
    });
  }
  return compileIntentLimits(intent);
}

/**
 * {@link toTransactionPlanIntentLimits}, given for a `pinned` intent the quote read at the
 * simulation's pinned block, or `"termsOnly"` to rebuild only the plan terms the plan must match
 * before that read, with no operation limit. @internal
 */
export function compileIntentLimits(
  intent: TransactionPlanIntent,
  pinned?: PinnedQuote | 'termsOnly',
): IntentSimulationLimits {
  assertIntentShape(intent);
  const kind = INTENT_LIMIT_KINDS[intent.type];
  if (kind === 'pinned' && pinned === undefined) {
    throw new TransactionPlanSimulationError({
      reason: 'unsupportedLimits',
      message: `The intent is a "${intent.type}", whose Blue share floor is read from the Blue market at the simulation's pinned block. Simulate the plan with simulateTransactionPlan.`,
    });
  }
  if (intent.type === 'midnightRoll' && !rollsOwnPosition(intent.params)) {
    throw new TransactionPlanSimulationError({
      reason: 'unsupportedLimits',
      message: `The intent is a "midnightRoll" of another borrower's position, which has no limit form: a roll limit checks the sender's own position. Simulate it with simulate and limits of your own.`,
    });
  }
  if (kind === 'unsupported') {
    throw new TransactionPlanSimulationError({
      reason: 'unsupportedLimits',
      message: `The intent is a "${intent.type}", whose simulation limits cannot be derived from its intent yet. Simulate it with simulate and limits of your own, for example toSimulationLimits on the built step's action.`,
    });
  }
  try {
    const plan = planTransactionPlanIntent(intent);
    if (kind === 'execution' || pinned === 'termsOnly') {
      return Object.freeze({ kind: 'intent', intent, plan, operations: Object.freeze([]) });
    }
    if (kind === 'action' || kind === 'pinned') {
      const { operations, effects } = toActionOperationLimits(
        pinned === undefined ? plan : { ...plan, quote: { ...plan.quote, ...pinned } },
        intent,
      );
      return Object.freeze({
        kind: 'intent',
        intent,
        plan,
        operations: Object.freeze([...operations]),
        ...(effects !== undefined && { effects: Object.freeze([...effects]) }),
      });
    }
    return Object.freeze({
      kind: 'intent',
      intent,
      plan,
      operations: Object.freeze([
        kind === 'leverage'
          ? toLeverageOperationLimit(plan.action as LeveragePlanAction, plan.account)
          : inputLimit(intent as InputIntent),
      ]),
    });
  } catch (cause) {
    throw new SimulationValidationError(
      `intent.params: cannot rebuild the "${intent.type}" plan from the intent: ${cause instanceof Error ? cause.message : String(cause)}. Pass the params given to the morpho-sdk prepare function, with params.now set to the time it ran.`,
      undefined,
      { cause },
    );
  }
}

/** The intent fields {@link normalizeTransactionPlanIntent} reads. @internal */
interface IntentTimeAndLegs {
  readonly now?: bigint;
  readonly reallocations?: unknown;
  readonly reallocationOptions?: unknown;
}

/**
 * The params of a normalized intent: `now` is set, and an iterable `reallocations` or
 * `reallocationOptions.reallocatableVaults` is an array.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export type NormalizedTransactionPlanIntentParams<P> = P extends unknown
  ? Omit<P, 'now' | 'reallocations' | 'reallocationOptions'> & {
      readonly now: bigint;
    } & ('reallocations' extends keyof P
        ? {
            readonly reallocations?: NonNullable<P['reallocations']> extends Iterable<infer E>
              ? readonly E[]
              : P['reallocations'];
          }
        : unknown) &
      ('reallocationOptions' extends keyof P
        ? {
            readonly reallocationOptions?: NormalizedReallocationOptions<P['reallocationOptions']>;
          }
        : unknown)
  : never;

/** Reallocation options whose iterable `reallocatableVaults` is an array. @internal */
type NormalizedReallocationOptions<O> = O extends { readonly reallocatableVaults?: infer V }
  ? Omit<O, 'reallocatableVaults'> & {
      readonly reallocatableVaults?: NonNullable<V> extends Iterable<infer E> ? readonly E[] : V;
    }
  : O;

/**
 * An intent returned by {@link normalizeTransactionPlanIntent}: the same `type`, with its params'
 * time and allocator legs fixed.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export type NormalizedTransactionPlanIntent<T extends TransactionPlanIntent> = T extends unknown
  ? {
      readonly type: T['type'];
      readonly params: NormalizedTransactionPlanIntentParams<T['params']>;
    }
  : never;

/**
 * Fixes what an intent leaves to the moment it is prepared, so the same intent can rebuild the
 * plan later: `params.now`, when missing, becomes `now`, and an iterable `reallocations` becomes
 * an array. Call it once before preparing, and pass its result to both the prepare function and
 * `simulateTransactionPlan`. The function is pure; `intent` is not modified.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * @param intent - The prepare function's intent type and the `params` to pass to it.
 * @param now - The reference time in Unix seconds, normally the latest block's timestamp.
 * @returns The intent with its time and allocator legs fixed.
 * @throws {SimulationValidationError} When the intent is not `{ type, params }`, or `now` is not a
 *   non-negative bigint.
 * @example
 * ```ts
 * import { prepareVaultV2Deposit, type VaultV2DepositPlanParams } from "@morpho-org/morpho-sdk";
 * import { normalizeTransactionPlanIntent } from "@morpho-org/evm-simulation";
 * import type { Client } from "viem";
 *
 * declare const client: Client;
 * declare const params: VaultV2DepositPlanParams;
 * declare const now: bigint;
 * const intent = normalizeTransactionPlanIntent({ type: "vaultV2Deposit", params }, now);
 * const plan = await prepareVaultV2Deposit(client, intent.params);
 * ```
 */
export function normalizeTransactionPlanIntent<T extends TransactionPlanIntent>(
  intent: T,
  now: bigint,
): NormalizedTransactionPlanIntent<T> {
  assertIntentShape(intent);
  if (typeof now !== 'bigint' || now < 0n) {
    throw new SimulationValidationError(
      `now: expected a non-negative bigint of Unix seconds, got "${String(now)}".`,
    );
  }
  const params: IntentTimeAndLegs = intent.params;
  const { reallocations, reallocationOptions } = params;
  const vaults =
    typeof reallocationOptions === 'object' && reallocationOptions !== null
      ? (reallocationOptions as { readonly reallocatableVaults?: unknown }).reallocatableVaults
      : undefined;
  const normalized: TransactionPlanIntent = {
    ...intent,
    params: {
      ...intent.params,
      now: params.now ?? now,
      ...(isOneShotIterable(reallocations) && { reallocations: [...reallocations] }),
      ...(isOneShotIterable(vaults) && {
        reallocationOptions: {
          ...(reallocationOptions as object),
          reallocatableVaults: [...vaults],
        },
      }),
    },
  } as TransactionPlanIntent;
  return normalized as NormalizedTransactionPlanIntent<T>;
}

/** An iterable that is not an array, which preparing the plan may use up before the rebuild. */
function isOneShotIterable(value: unknown): value is Iterable<unknown> {
  return (
    value !== undefined &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Iterable<unknown>)[Symbol.iterator] === 'function'
  );
}

/**
 * Checks that the intent names the plan's chain and account, so a plan prepared for another
 * intent is rejected before any RPC request. @internal
 * @throws {TransactionPlanSimulationError} `"chainMismatch"` or `"invalidPlan"` on a mismatch.
 */
export function assertIntentMatchesPlan(
  intent: TransactionPlanIntent,
  plan: TransactionPlan,
): void {
  assertIntentShape(intent);
  const { chainId, account } = intent.params as {
    readonly chainId: unknown;
    readonly account: unknown;
  };
  if (chainId !== plan.chainId) {
    throw new TransactionPlanSimulationError({
      reason: 'chainMismatch',
      message: `The intent is for chain "${String(chainId)}", but the plan is for chain "${plan.chainId}". Pass the intent the plan was prepared from.`,
    });
  }
  if (
    typeof account !== 'string' ||
    !isAddress(account, { strict: false }) ||
    !isAddressEqual(account, plan.account)
  ) {
    throw new TransactionPlanSimulationError({
      reason: 'invalidPlan',
      message: `The intent's account "${String(account)}" is not the plan's account "${plan.account}". Pass the intent the plan was prepared from.`,
    });
  }
}

/** Whether a roll intent rolls the sending account's own position (`user` omitted or equal to it). */
function rollsOwnPosition(params: unknown): boolean {
  const { account, user } = params as { readonly account?: unknown; readonly user?: unknown };
  return (
    user === undefined ||
    (typeof user === 'string' &&
      typeof account === 'string' &&
      isAddress(user, { strict: false }) &&
      isAddress(account, { strict: false }) &&
      isAddressEqual(user, account))
  );
}

function assertIntentShape(intent: unknown): asserts intent is TransactionPlanIntent {
  if (
    typeof intent !== 'object' ||
    intent === null ||
    !('type' in intent) ||
    typeof intent.type !== 'string' ||
    !Object.hasOwn(INTENT_LIMIT_KINDS, intent.type) ||
    !('params' in intent) ||
    typeof intent.params !== 'object' ||
    intent.params === null
  ) {
    throw new SimulationValidationError(
      'intent: expected { type, params }, where type names the morpho-sdk prepare function without "prepare" (e.g. "vaultV2Deposit") and params is the object passed to it.',
    );
  }
}

function referralFee(params: { readonly referralFee?: { readonly bps: number } }): bigint {
  const bps = params.referralFee?.bps ?? 0;
  if (!Number.isSafeInteger(bps)) {
    throw new TypeError(`referralFee.bps must be a safe integer, got ${String(bps)}`);
  }
  return BigInt(bps) * WAD_PER_BASIS_POINT;
}

/**
 * The allocator charge of the intent's legs. A one-shot iterable would already be spent by the
 * prepare call, so only an array counts.
 */
function penalty(
  reallocations: Iterable<{ readonly penalty: bigint; readonly assets: bigint }> | undefined,
): bigint {
  if (reallocations !== undefined && !Array.isArray(reallocations)) {
    throw new TypeError('reallocations must be an array to be read again after preparing the plan');
  }
  return computeLeveragePenaltyAssets(reallocations ?? []);
}

function nonNegative(field: string, value: bigint | undefined): void {
  if (value !== undefined && value < 0n) {
    throw new TypeError(`${field} must not be negative`);
  }
}

function withdrawInputs(params: object): { assets: bigint } | { shares: bigint } {
  const assets = 'assets' in params ? params.assets : undefined;
  const shares = 'shares' in params ? params.shares : undefined;
  const assetsActive = typeof assets === 'bigint' && assets > 0n;
  const sharesActive = typeof shares === 'bigint' && shares > 0n;
  if (assetsActive === sharesActive) {
    throw new TypeError('exactly one of assets and shares must be positive');
  }
  return sharesActive ? { shares: shares as bigint } : { assets: assets as bigint };
}

function repayInputs(mode: BlueRepayPlanParams['mode']): RepayInputs {
  switch (mode.type) {
    case 'full':
      return 'full';
    case 'shares':
      return mode.amount === maxUint256 ? 'full' : { shares: mode.amount };
    case 'assets':
      return { assets: mode.amount };
  }
}

function inputLimit(intent: InputIntent): InputOperationLimit {
  switch (intent.type) {
    case 'vaultV1Deposit':
    case 'vaultV2Deposit': {
      const { params } = intent;
      return {
        type: intent.type,
        vault: params.vault.address,
        inputs: { assets: params.assets },
        referralFee: referralFee(params),
        ...(params.slippageTolerance !== undefined && {
          slippageTolerance: params.slippageTolerance,
        }),
      };
    }
    case 'vaultV1Withdraw':
    case 'vaultV2Withdraw':
      return {
        type: intent.type,
        vault: intent.params.vault.address,
        inputs: { assets: intent.params.assets },
        referralFee: referralFee(intent.params),
      };
    case 'vaultV1Redeem':
    case 'vaultV2Redeem':
      return {
        type: intent.type,
        vault: intent.params.shareToken.address,
        inputs: { shares: intent.params.shares },
        referralFee: referralFee(intent.params),
      };
    case 'vaultV1MigrateToV2': {
      const { params } = intent;
      return {
        type: intent.type,
        sourceVault: params.sourceVault.address,
        targetVault: params.targetVault.address,
        inputs:
          'shares' in params && params.shares !== undefined
            ? { shares: params.shares }
            : { assets: (params as { readonly assets: bigint }).assets },
        referralFee: referralFee(params),
      };
    }
    default:
      return blueInputLimit(intent);
  }
}

type BlueInputIntent = Exclude<InputIntent, { readonly type: `vault${string}` }>;

function blueInputLimit(intent: BlueInputIntent): InputOperationLimit {
  const { marketId } = intent.params;
  switch (intent.type) {
    case 'blueSupply':
      return {
        type: intent.type,
        marketId,
        inputs: { assets: intent.params.assets },
        referralFee: referralFee(intent.params),
      };
    case 'blueWithdraw': {
      const { params } = intent;
      return {
        type: intent.type,
        marketId,
        inputs: withdrawInputs(params),
        referralFee: referralFee(params),
        reallocationPenalty: penalty(params.reallocations),
      };
    }
    case 'blueSupplyCollateral':
      return {
        type: intent.type,
        marketId,
        inputs: { assets: intent.params.collateralAssets },
      };
    case 'blueWithdrawCollateral':
      return {
        type: intent.type,
        marketId,
        inputs: { assets: intent.params.collateralAssets },
      };
    case 'blueBorrow':
      return {
        type: intent.type,
        marketId,
        inputs: { assets: intent.params.borrowAssets },
        referralFee: referralFee(intent.params),
        reallocationPenalty: penalty(intent.params.reallocations),
      };
    case 'blueRepay': {
      const { mode } = intent.params;
      return {
        type: intent.type,
        marketId,
        inputs: repayInputs(mode),
        referralFee: referralFee(intent.params),
      };
    }
    case 'blueSupplyCollateralBorrow': {
      const { collateralAssets, borrowAssets, reallocations } = intent.params;
      nonNegative('collateralAssets', collateralAssets);
      nonNegative('borrowAssets', borrowAssets);
      return {
        type: intent.type,
        marketId,
        inputs:
          borrowAssets > 0n
            ? { borrowAssets, ...(collateralAssets > 0n && { collateralAssets }) }
            : { collateralAssets },
        referralFee: referralFee(intent.params),
        ...(borrowAssets > 0n && { reallocationPenalty: penalty(reallocations) }),
      };
    }
    case 'blueRepayWithdrawCollateral': {
      const { collateralAssets, repayAssets, repayShares } = intent.params;
      nonNegative('collateralAssets', collateralAssets);
      nonNegative('repayAssets', repayAssets);
      nonNegative('repayShares', repayShares);
      let repay: RepayInputs | undefined;
      if (repayShares === maxUint256) {
        repay = 'full';
      } else if (repayShares !== undefined && repayShares > 0n) {
        repay = { shares: repayShares };
      } else if (repayAssets !== undefined && repayAssets > 0n) {
        repay = { assets: repayAssets };
      }
      return {
        type: intent.type,
        marketId,
        inputs:
          repay === undefined
            ? { collateralAssets }
            : { repay, ...(collateralAssets > 0n && { collateralAssets }) },
        referralFee: referralFee(intent.params),
      };
    }
  }
}
