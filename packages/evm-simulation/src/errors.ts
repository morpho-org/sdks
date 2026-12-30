import type { MarketId } from '@morpho-org/blue-sdk';
import type { Address, Hex } from 'viem';

import type { SimulationAuthorization } from './authorizations.js';
import type { LeverageOperationType, OperationType, SlippageQuote } from './limits.js';
import type { Assertion, LogAssertion, RawLog } from './types.js';

import { classifySimulationRevert, type SimulationRevertReason } from './revert-reason.js';

/** Stable error codes thrown by this package, part of the public API. */
export const SIMULATION_ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNSUPPORTED_CHAIN',
  'RPC_TRANSPORT_ERROR',
  'SIMULATION_REVERTED',
  'SIMULATION_ASSERT_FAILED',
  'BLACKLIST_ERROR',
  'UNSUPPORTED_OPERATION',
  'INVALID_SIMULATION_RESPONSE',
  'SLIPPAGE_CHECK_UNAVAILABLE',
  'AUTHORIZATION_REQUEST_MISMATCH',
  'CONSUMER_LIMIT_VIOLATION',
  'UNEXPECTED_SIMULATION_ERROR',
  'LIMIT_ACCOUNT_MISMATCH',
  'MISSING_EXPECTED_QUOTE',
  'AMBIGUOUS_EXPECTED_QUOTE',
  'UNSUPPORTED_LIMIT_ACTION',
  'UNEXPECTED_TOKEN_APPROVAL',
  'UNEXPECTED_TOKEN_TRANSFER',
  'UNEXPECTED_POSITION_CHANGE',
  'UNEXPECTED_MORPHO_AUTHORIZATION',
  'UNEXPECTED_MIDNIGHT_AUTHORIZATION',
  'APPROVAL_CHECK_UNAVAILABLE',
  'UNUSED_AUTHORIZATION',
  'SIMULATION_EFFECT_FAILED',
  'LEVERAGE_ORACLE_DEVIATION',
  'MIDNIGHT_TAKE_BOUND_TOO_LOOSE',
  'LEVERAGE_ORACLE_PRICE_UNAVAILABLE',
  'LEVERAGE_OPERATION_MISMATCH',
  'LEVERAGE_LIMIT_VIOLATION',
  'ADAPTER_VAULT_MISMATCH',
  'MIDNIGHT_ROLL_MISMATCH',
  'UNEXPECTED_MIDNIGHT_ROLL_CONFIG',
  'INVALID_TRANSACTION_PLAN',
] as const;

/** Stable string discriminator for log aggregation and external mapping. */
export type SimulationErrorCode = (typeof SIMULATION_ERROR_CODES)[number];

/**
 * Classification of an SDK failure, compatible with common alert levels.
 * Every entry in `report.failures` blocks regardless of severity. A failed
 * report's `severity` is the highest of its failures', excluding warnings.
 */
export type SimulationErrorSeverity = 'fatal' | 'error' | 'warn';

/**
 * Base class for SDK failures, including wrapped RPC errors. Transport-agnostic — no HTTP status codes.
 * Consumers pattern-match with `instanceof` on the concrete subclass.
 */
export abstract class SimulationPackageError extends Error {
  /** Stable string discriminator for log aggregation and external mapping. */
  abstract readonly code: SimulationErrorCode;

  /**
   * Log level. Defaults to `"error"`; each of the four groups sets its own, and one class
   * (`UnusedAuthorizationError`) overrides its group's. A direct subclass outside the groups inherits
   * `"error"`.
   * Every failure blocks the bundle whatever its severity; it is for logging and alerting only and is
   * absent from the JSON error response. A failed report's `severity` is the highest of its failures'.
   */
  readonly severity: SimulationErrorSeverity = 'error';

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/**
 * Base class for failures where funds or permissions are at risk.
 * Every group blocks the bundle; groups say who acts, not how bad it is. Default severity: `"fatal"`.
 */
export abstract class SimulationSafetyError extends SimulationPackageError {
  /** Default log level of this group; every severity blocks the bundle. */
  readonly severity: SimulationErrorSeverity = 'fatal';
}

/** Missing/mismatched control-call evidence, unbound effects-only caller transactions, or positive sender outflow. */
export class SimulationEffectError extends SimulationSafetyError {
  override readonly name = 'SimulationEffectError';
  readonly code = 'SIMULATION_EFFECT_FAILED';
  readonly effectType: string;
  constructor(
    readonly transactionIndex: number,
    { effectType, reason }: { readonly effectType: string; readonly reason: string },
  ) {
    super(
      `Transaction "${transactionIndex}" ${effectType}: ${reason}. Check the effect and transaction before signing.`,
    );
    this.effectType = effectType;
  }
}

/**
 * Base class for failures where the user or caller acts.
 * Every group blocks the bundle; groups say who acts, not how bad it is. Default severity: `"warn"`.
 */
export abstract class SimulationExecutionError extends SimulationPackageError {
  /** Default log level of this group; every severity blocks the bundle. */
  readonly severity: SimulationErrorSeverity = 'warn';
}

/**
 * Base class for failures where the integrator fixes the request or configuration.
 * Every group blocks the bundle; groups say who acts, not how bad it is. Default severity: `"error"`.
 */
export abstract class SimulationInvalidRequestError extends SimulationPackageError {
  /** Default log level of this group; every severity blocks the bundle. */
  readonly severity: SimulationErrorSeverity = 'error';
}

/**
 * Base class for failures where the operator investigates the RPC/node or a check that could not run.
 * Every group blocks the bundle; groups say who acts, not how bad it is. Default severity: `"error"`.
 */
export abstract class SimulationInfrastructureError extends SimulationPackageError {
  /** Default log level of this group; every severity blocks the bundle. */
  readonly severity: SimulationErrorSeverity = 'error';
}

/** A final-mode signed request has no matching use event in the user transactions. Extends {@link SimulationExecutionError}. */
export class UnusedAuthorizationError extends SimulationExecutionError {
  override readonly name = 'UnusedAuthorizationError';
  readonly code = 'UNUSED_AUTHORIZATION';
  /** `"error"`, not the group's `"warn"`: the signed request stays valid and the integrator assembled the bundle wrong. */
  override readonly severity: SimulationErrorSeverity = 'error';

  /**
   * Identify the signed request whose event evidence is missing.
   * @param authorizationIndex - Zero-based index in the caller's authorizations.
   * @param authorization - Signed request that was not used.
   */
  constructor(
    public readonly authorizationIndex: number,
    public readonly authorization: Extract<
      SimulationAuthorization,
      {
        type: 'erc2612Permit' | 'blueAuthorizationSignature' | 'midnightAuthorizationSignature';
      }
    >,
  ) {
    const event = {
      erc2612Permit: 'Approval',
      blueAuthorizationSignature: 'IncrementNonce',
      midnightAuthorizationSignature: 'SetIsAuthorized',
    }[authorization.type];
    super(
      `Authorization "${authorizationIndex}" (${authorization.type}) has no matching ${event} event in the bundle. Include and execute the signed request in the final transactions.`,
    );
  }
}

/**
 * A preparation call, transaction, or bundle reverted. Never bypassable.
 * Read `message` for the decoded error and every argument; use `revertData`
 * with a contract ABI for programmatic inspection. Use `reason` for recognized
 * swap-bound reverts. Messages are not stable codes.
 *
 * Extends {@link SimulationExecutionError}.
 * @example
 * ```ts
 * import { SimulationRevertedError } from "@morpho-org/evm-simulation";
 *
 * const error = new SimulationRevertedError("Transaction 0 reverted", "0xdeadbeef");
 * console.log(error.code); // "SIMULATION_REVERTED"
 * console.log(error.message, error.revertData);
 * ```
 */
export class SimulationRevertedError extends SimulationExecutionError {
  override readonly name = 'SimulationRevertedError';
  readonly code = 'SIMULATION_REVERTED';

  /** Stable reason for a recognized revert; absent when not classified. */
  declare readonly reason?: SimulationRevertReason;

  /** Zero-based index in the caller's transactions; absent for preparation or node-level reverts. */
  readonly transactionIndex?: number;

  /**
   * Preserve the readable explanation, original revert bytes and optional cause.
   * @param message - Human-readable failure, including decoded arguments when available.
   * @param revertData - Exact node-returned revert bytes; absent when unavailable.
   * @param options - Original cause and optional zero-based user transaction index.
   */
  // oxlint-disable-next-line eslint/max-params -- approved public error constructor signature
  constructor(
    message: string,
    public readonly revertData?: Hex,
    options?: ErrorOptions & { readonly transactionIndex?: number },
  ) {
    super(message, options);
    const reason = classifySimulationRevert(revertData);
    if (reason !== undefined) {
      this.reason = reason;
    }
    this.transactionIndex = options?.transactionIndex;
  }
}

/**
 * A caller-supplied `assertBefore`/`assertAfter` check did not hold on simulated
 * state or its read reverted. The error includes a copy of the caller's
 * assertion (`to`, `data`, and `check`) and the read's raw return or revert data.
 *
 * Extends {@link SimulationExecutionError}.
 * @example
 * ```ts
 * import {
 *   nativeBalanceAssertion,
 *   SimulationAssertError,
 * } from "@morpho-org/evm-simulation";
 * import { zeroAddress } from "viem";
 *
 * const error = new SimulationAssertError("Native balance is below the minimum", {
 *   transactionIndex: 0,
 *   phase: "before",
 *   assertionIndex: 0,
 *   assertion: nativeBalanceAssertion({ account: zeroAddress, min: 1n }),
 *   returnData: "0x",
 * });
 * console.log(error.code); // "SIMULATION_ASSERT_FAILED"
 * console.log(error.phase, error.returnData); // "before", "0x"
 * ```
 */
export class SimulationAssertError extends SimulationExecutionError {
  override readonly name = 'SimulationAssertError';
  readonly code = 'SIMULATION_ASSERT_FAILED';
  /** Zero-based index in the caller's transactions. */
  readonly transactionIndex: number;
  /** Whether the check ran before or after that transaction. */
  readonly phase: 'before' | 'after';
  /** Index in that transaction's `assertBefore` or `assertAfter` list. */
  readonly assertionIndex: number;
  /** A copy of the caller's assertion (`to`, `data`, and `check`). */
  readonly assertion: Assertion;
  /** Return data from the simulated assertion call, or revert data if it reverted. */
  readonly returnData: Hex;

  /**
   * Preserve the failed assertion, its transaction coordinates, and raw data.
   * @param message - Human-readable assertion failure or read-revert explanation.
   * @param failure - Failed assertion, its transaction coordinates, and raw call data.
   * @param failure.transactionIndex - Zero-based index in the caller's transactions.
   * @param failure.phase - Whether the assertion ran before or after the transaction.
   * @param failure.assertionIndex - Zero-based index in that phase's assertion list.
   * @param failure.assertion - Copy of the caller's assertion (`to`, `data`, and `check`).
   * @param failure.returnData - Raw return data, or revert data if the read reverted.
   * @param options - Optional original error cause.
   * @param options.cause - Optional error thrown by `check` or node error from a reverted read.
   */
  // oxlint-disable-next-line eslint/max-params -- public error constructor signature
  constructor(
    message: string,
    failure: {
      readonly transactionIndex: number;
      readonly phase: 'before' | 'after';
      readonly assertionIndex: number;
      readonly assertion: Assertion;
      readonly returnData: Hex;
    },
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.transactionIndex = failure.transactionIndex;
    this.phase = failure.phase;
    this.assertionIndex = failure.assertionIndex;
    this.assertion = failure.assertion;
    this.returnData = failure.returnData;
  }
}

/**
 * A caller-supplied `assertLogs` check did not hold for a simulated
 * transaction's emitted logs.
 *
 * Extends {@link SimulationExecutionError}.
 * @example
 * ```ts
 * import {
 *   SimulationLogAssertError,
 *   type RawLog,
 * } from "@morpho-org/evm-simulation";
 *
 * const error = new SimulationLogAssertError("Approval event is missing", {
 *   transactionIndex: 0,
 *   assertionIndex: 0,
 *   assertion: { check: (_logs: readonly RawLog[]) => "Approval event is missing" },
 *   logs: [],
 * });
 * console.log(error.code); // "SIMULATION_ASSERT_FAILED"
 * console.log(error.transactionIndex, error.logs);
 * ```
 */
export class SimulationLogAssertError extends SimulationExecutionError {
  /** Stable discriminator used by consumers that inspect `error.name`. */
  override readonly name = 'SimulationLogAssertError';
  /** Shares the existing error code for read-assertion failures. */
  readonly code = 'SIMULATION_ASSERT_FAILED';
  /** Zero-based index in the caller's transactions. */
  readonly transactionIndex: number;
  /** Index in that transaction's `assertLogs` list. */
  readonly assertionIndex: number;
  /** A copy of the caller's log assertion. */
  readonly assertion: LogAssertion;
  /** Lowercase log values passed to the check, in emission order. */
  readonly logs: readonly RawLog[];

  /**
   * Preserve the failed log assertion, its transaction coordinates, and the lowercase log values passed to the check.
   * @param message - Human-readable assertion failure or check-thrown explanation.
   * @param failure - Failed assertion, its transaction coordinates, and logs.
   * @param failure.transactionIndex - Zero-based index in the caller's transactions.
   * @param failure.assertionIndex - Zero-based index in that transaction's log assertions.
   * @param failure.assertion - Copy of the caller's log assertion (`check`).
   * @param failure.logs - Lowercase log values passed to the check.
   * @param options - Optional original error cause.
   * @param options.cause - Optional error thrown by the caller's check.
   */
  // oxlint-disable-next-line eslint/max-params -- public error constructor signature
  constructor(
    message: string,
    failure: {
      readonly transactionIndex: number;
      readonly assertionIndex: number;
      readonly assertion: LogAssertion;
      readonly logs: readonly RawLog[];
    },
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.transactionIndex = failure.transactionIndex;
    this.assertionIndex = failure.assertionIndex;
    this.assertion = { ...failure.assertion };
    this.logs = [...failure.logs];
  }
}

/**
 * A MidnightBundlesV2 take signs a slippage bound more than the SDK's Midnight take maximum (10%) looser than the
 * outcome of filling it across the offers in its calldata, best price first, at the largest settlement fee. The SDK's take builders
 * refuse the same bound. Not bypassable. Extends {@link SimulationSafetyError}.
 */
export class MidnightTakeBoundTooLooseSimulationError extends SimulationSafetyError {
  override readonly name = 'MidnightTakeBoundTooLooseSimulationError';
  readonly code = 'MIDNIGHT_TAKE_BOUND_TOO_LOOSE';
  /** Zero-based index of the take in the caller's transactions. */
  readonly transactionIndex: number;
  /** Bound that is too loose, named as in the SDK's take targets. */
  readonly field:
    | 'target.minUnits'
    | 'target.minSellerAssets'
    | 'target.maxBuyerAssets'
    | 'target.maxUnits';
  /** Signed bound. */
  readonly value: bigint;
  /** Loosest bound accepted for the take's offers. */
  readonly limit: bigint;

  /**
   * @param transactionIndex - Zero-based index of the take in the caller's transactions.
   * @param bound - The loose bound, its signed value and the loosest accepted value.
   * @param bound.field - Bound that is too loose.
   * @param bound.value - Signed bound.
   * @param bound.limit - Loosest bound accepted for the take's offers.
   */
  constructor(
    transactionIndex: number,
    bound: {
      readonly field: MidnightTakeBoundTooLooseSimulationError['field'];
      readonly value: bigint;
      readonly limit: bigint;
    },
  ) {
    const isFloor = bound.field === 'target.minUnits' || bound.field === 'target.minSellerAssets';
    super(
      `Transaction "${transactionIndex}" signs a Midnight take whose "${bound.field}" "${bound.value}" is ${isFloor ? 'below' : 'above'} "${bound.limit}", the loosest bound within 10% of the outcome across its offers, best price first. Rebuild the take from a fresh quote with a tighter bound.`,
    );
    this.transactionIndex = transactionIndex;
    this.field = bound.field;
    this.value = bound.value;
    this.limit = bound.limit;
  }
}

/**
 * A ZeroExLeverageBundlesV1 Lever signs a worst swap price more than the shared leverage maximum (15%) above the
 * market oracle price at the simulation block: its swap input cap `loanAssets + maxBorrowAssets - penaltyAssets`
 * per collateral to buy, scaled by `ORACLE_PRICE_SCALE`. The SDK's Lever builder refuses the same deviation; a lower
 * price, which favours the user, never fails. Not bypassable. Extends {@link SimulationSafetyError}.
 */
export class LeverageOracleDeviationError extends SimulationSafetyError {
  override readonly name = 'LeverageOracleDeviationError';
  readonly code = 'LEVERAGE_ORACLE_DEVIATION';
  /** Zero-based index of the Lever in the caller's transactions. */
  readonly transactionIndex: number;
  /** Worst signed price, loan-token units per collateral-token unit scaled by `ORACLE_PRICE_SCALE`, rounded down. */
  readonly worstPrice: bigint;
  /** Market oracle price at the simulation block, scaled by `ORACLE_PRICE_SCALE`. */
  readonly oraclePrice: bigint;
  /** WAD-scaled deviation of the worst price above the oracle price, rounded up. */
  readonly deviation: bigint;
  /** WAD-scaled maximum deviation. */
  readonly max: bigint;

  /**
   * @param transactionIndex - Zero-based index of the Lever in the caller's transactions.
   * @param deviation - The worst signed price, the oracle price, the deviation and the maximum.
   * @param deviation.worstPrice - Worst signed price, scaled by `ORACLE_PRICE_SCALE`.
   * @param deviation.oraclePrice - Oracle price at the simulation block, scaled by `ORACLE_PRICE_SCALE`.
   * @param deviation.deviation - WAD-scaled deviation above the oracle price.
   * @param deviation.max - WAD-scaled maximum deviation.
   */
  constructor(
    transactionIndex: number,
    deviation: {
      readonly worstPrice: bigint;
      readonly oraclePrice: bigint;
      readonly deviation: bigint;
      readonly max: bigint;
    },
  ) {
    super(
      `Transaction "${transactionIndex}" signs a Lever whose worst swap price "${deviation.worstPrice}" is "${deviation.deviation}" (WAD) above the market oracle price "${deviation.oraclePrice}", more than the maximum "${deviation.max}". Rebuild the Lever from a fresh quote.`,
    );
    this.transactionIndex = transactionIndex;
    this.worstPrice = deviation.worstPrice;
    this.oraclePrice = deviation.oraclePrice;
    this.deviation = deviation.deviation;
    this.max = deviation.max;
  }
}

/**
 * The oracle of a ZeroExLeverageBundlesV1 Lever's market gives no usable price at the simulation block: `price()`
 * reverts, returns no data or data that does not decode, or returns zero. The Lever's oracle deviation cannot be
 * checked, so it fails as the SDK's Lever builder does. A read that fails at the transport level is
 * `RpcTransportError` or `InvalidSimulationResponseError` instead. Not bypassable. Extends {@link SimulationSafetyError}.
 */
export class LeverageOraclePriceUnavailableError extends SimulationSafetyError {
  override readonly name = 'LeverageOraclePriceUnavailableError';
  readonly code = 'LEVERAGE_ORACLE_PRICE_UNAVAILABLE';

  /**
   * @param transactionIndex - Zero-based index of the Lever in the caller's transactions.
   * @param oracle - The market oracle that gave no usable price.
   */
  constructor(
    readonly transactionIndex: number,
    readonly oracle: Address,
  ) {
    super(
      `Transaction "${transactionIndex}" signs a Lever whose market oracle "${oracle}" gives no usable price at the simulation block, so its price deviation cannot be checked. Retry once the oracle reports a price.`,
    );
  }
}

/** Why a {@link LeverageOperationMismatchError} was raised. */
export const LEVERAGE_OPERATION_MISMATCH_REASONS = [
  'account',
  'missingCall',
  'ambiguousCall',
  'wrongTarget',
  'calldata',
  'unsafeMaxLtv',
  'wrappedNative',
  'noDebt',
  'swapEvidence',
  'debtEvidence',
  'nativeTransfer',
  'swapFee',
] as const;

/**
 * Reason of a {@link LeverageOperationMismatchError}:
 * - `account`: the limit's `account`, the account the call was built for, is not the transaction sender, whose
 *   position the bundle acts on.
 * - `missingCall`: no sender call runs the operation's entry point on its market.
 * - `ambiguousCall`: several sender calls run it.
 * - `wrongTarget`: the call targets another contract than the chain's registered ZeroExLeverageBundlesV1.
 * - `calldata`: a signed amount, token, Settler or `msg.value` differs from the typed inputs or the 0x quote.
 * - `unsafeMaxLtv`: a Lever signs a `maxLtv` above `getSafeLtv(lltv)` divided by
 *   `1 − DEFAULT_EXECUTION_CAP_BUFFER` (`type(uint256).max` included), or a Delever signs a `maxLtv` above
 *   `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN`, 1 wei below the LLTV (`type(uint256).max` included).
 * - `wrappedNative`: a Lever wrapping native value names another wrapper than the chain's registered wNative.
 * - `noDebt`: a Close runs on a position without debt at the pinned block.
 * - `swapEvidence`: the call's logs lack the input-token approval to AllowanceHolder or its transfer out of the
 *   bundle.
 * - `debtEvidence`: a Morpho Blue `Borrow` or `Repay` log in the bundle does not decode, or the `Borrow` and
 *   `Repay` shares on the sender's behalf do not add up to its measured borrow-share change, so the debt change is
 *   unknown.
 * - `nativeTransfer`: the bundle sends native value other than a Lever's single wrap of `nativeAssets`.
 * - `swapFee`: the quote declares an integrator fee and the Settler does not transfer its `assets` of the input
 *   token, or one unit less, to its `recipient`. Also when a Transfer log of the input token is malformed, so the
 *   payment cannot be established. Also, before execution, when the fee's `recipient` is the leverage bundle, whose
 *   refunds from the Settler could not be told from a fee.
 */
export type LeverageOperationMismatchReason = (typeof LEVERAGE_OPERATION_MISMATCH_REASONS)[number];

/**
 * A ZeroExLeverageBundlesV1 Lever, Delever or Close does not match its operation limit: it was built for another
 * account than the sender, its call is missing,
 * ambiguous or sent to another contract, its calldata disagrees with the typed inputs or the 0x quote, or its
 * execution lacks the swap evidence the quote implies. Not bypassable. Extends {@link SimulationSafetyError}.
 */
export class LeverageOperationMismatchError extends SimulationSafetyError {
  override readonly name = 'LeverageOperationMismatchError';
  readonly code = 'LEVERAGE_OPERATION_MISMATCH';
  /** The leverage operation's limit type. */
  readonly operationType: LeverageOperationType;
  /** Why the operation does not match. */
  readonly reason: LeverageOperationMismatchReason;
  /** Zero-based index of the matched call in the caller's transactions, when one was matched. */
  readonly transactionIndex?: number;
  /** Calldata argument, quote field or log that differs, when one does. */
  readonly field?: string;

  /**
   * @param message - Human-readable failure naming the operation and the mismatch.
   * @param details - The operation type, the reason and, when known, the call and field.
   * @param details.operationType - The leverage operation's limit type.
   * @param details.reason - Why the operation does not match.
   * @param details.transactionIndex - Index of the matched call, when one was matched.
   * @param details.field - Calldata argument, quote field or log that differs.
   */
  constructor(
    message: string,
    details: {
      readonly operationType: LeverageOperationType;
      readonly reason: LeverageOperationMismatchReason;
      readonly transactionIndex?: number;
      readonly field?: string;
    },
  ) {
    super(message);
    this.operationType = details.operationType;
    this.reason = details.reason;
    this.transactionIndex = details.transactionIndex;
    this.field = details.field;
  }
}

/** Why a {@link MidnightRollMismatchError} was raised. */
export const MIDNIGHT_ROLL_MISMATCH_REASONS = [
  'account',
  'missingCall',
  'ambiguousCall',
  'wrongTarget',
  'calldata',
  'blueMarket',
  'noDebt',
  'debtEvidence',
  'position',
] as const;

/**
 * Reason of a {@link MidnightRollMismatchError}:
 * - `account`: the limit's `account`, the borrower it was built for, is not the transaction sender.
 * - `missingCall`: no sender call runs BlueFallbackRolling `roll` for the account on the limit's markets.
 * - `ambiguousCall`: several sender calls do.
 * - `wrongTarget`: the call targets another contract than the chain's registered BlueFallbackRolling.
 * - `calldata`: the call's collateral index, amount, configuration or `msg.value` differs from the limit.
 * - `blueMarket`: the call's Blue market is not the limit's, or does not lend the Midnight loan token against the
 *   rolled collateral's token, oracle and LLTV.
 * - `noDebt`: the account has no Midnight debt on the market at the pinned block.
 * - `debtEvidence`: a Morpho Blue `Borrow` or `Repay` log in the bundle does not decode, or the `Borrow` and
 *   `Repay` shares on the account's behalf do not add up to its measured borrow-share change.
 * - `position`: after execution, the Midnight debt or collateral, or the Blue collateral, borrow or supply shares
 *   moved by another amount than the roll implies; `field`, `expected` and `observed` name the side.
 */
export type MidnightRollMismatchReason = (typeof MIDNIGHT_ROLL_MISMATCH_REASONS)[number];

/**
 * A BlueFallbackRolling roll does not match its `midnightBlueFallbackRollingRoll` limit: it was built for another
 * account than the sender, its call is missing, ambiguous or sent to another contract, its calldata or Blue market
 * disagrees with the limit, or its execution moved the positions by other amounts than the roll implies.
 * Not bypassable. Extends {@link SimulationSafetyError}.
 *
 * @example
 * ```ts
 * import { MidnightRollMismatchError } from "@morpho-org/evm-simulation";
 *
 * declare const failure: unknown;
 * if (failure instanceof MidnightRollMismatchError && failure.reason === "position") {
 *   console.log(failure.field, failure.expected, failure.observed);
 * }
 * ```
 */
export class MidnightRollMismatchError extends SimulationSafetyError {
  override readonly name = 'MidnightRollMismatchError';
  readonly code = 'MIDNIGHT_ROLL_MISMATCH';
  /** Why the roll does not match. */
  readonly reason: MidnightRollMismatchReason;
  /**
   * Zero-based index of the matched call in the caller's transactions, set only on call-bound mismatches
   * (`wrongTarget`, `calldata`, `blueMarket`). `noDebt`, `debtEvidence` and `position` measure the whole bundle and
   * omit it.
   */
  readonly transactionIndex?: number;
  /** Calldata argument, position side or log that differs, when one does. */
  readonly field?: string;
  /** The value or bound the limit implies, for a numeric mismatch. */
  readonly expected?: bigint;
  /** The observed value or change, for a numeric mismatch. */
  readonly observed?: bigint;

  /**
   * @param message - Human-readable failure naming the mismatch.
   * @param details - The reason and, when known, the call, field and values.
   * @param details.reason - Why the roll does not match.
   * @param details.transactionIndex - Index of the matched call, when one was matched.
   * @param details.field - Calldata argument, position side or log that differs.
   * @param details.expected - The value or bound the limit implies.
   * @param details.observed - The observed value or change.
   */
  constructor(
    message: string,
    details: {
      readonly reason: MidnightRollMismatchReason;
      readonly transactionIndex?: number;
      readonly field?: string;
      readonly expected?: bigint;
      readonly observed?: bigint;
    },
  ) {
    super(message);
    this.reason = details.reason;
    this.transactionIndex = details.transactionIndex;
    this.field = details.field;
    this.expected = details.expected;
    this.observed = details.observed;
  }
}

/**
 * A simulated call enables a BlueFallbackRolling configuration for the sender that the request does not declare.
 * An enabled configuration lets anyone roll the sender's Midnight debt and collateral into Morpho Blue during its
 * window, paying its incentive from the sender's position, so it is authority like an authorization. Only a
 * `midnightBlueFallbackRollingRoll` limit with the same markets and configuration, or a
 * `midnightBlueFallbackRollingSetConfig` effect enabling it, declares one. The check runs only when the request
 * declares limits; `limits: "none"` checks execution only and never reports it. Disabling events are not checked.
 * Extends {@link SimulationSafetyError}.
 *
 * @example
 * ```ts
 * import { UnexpectedMidnightRollConfigError } from "@morpho-org/evm-simulation";
 *
 * declare const failure: unknown;
 * if (failure instanceof UnexpectedMidnightRollConfigError) {
 *   console.log(failure.user, failure.midnightMarket, failure.blueMarket);
 * }
 * ```
 */
export class UnexpectedMidnightRollConfigError extends SimulationSafetyError {
  override readonly name = 'UnexpectedMidnightRollConfigError';
  readonly code = 'UNEXPECTED_MIDNIGHT_ROLL_CONFIG';
  /** Borrower whose position the configuration lets others roll. */
  readonly user: Address;
  /** Midnight market id of the configuration. */
  readonly midnightMarket: Hex;
  /** Morpho Blue market id of the configuration. */
  readonly blueMarket: Hex;
  /** Zero-based index of the caller transaction that emitted it; omitted for a preview preparation. */
  readonly transactionIndex?: number;

  /**
   * @param params - The configuration's account, markets and, for a caller transaction, its index.
   * @param params.user - Borrower whose position the configuration lets others roll.
   * @param params.midnightMarket - Midnight market id of the configuration.
   * @param params.blueMarket - Morpho Blue market id of the configuration.
   * @param params.transactionIndex - Index of the caller transaction that emitted it.
   */
  constructor(params: {
    readonly user: Address;
    readonly midnightMarket: Hex;
    readonly blueMarket: Hex;
    readonly transactionIndex?: number;
  }) {
    super(
      `BlueFallbackRolling configuration for "${params.user}" from Midnight market "${params.midnightMarket}" to Blue market "${params.blueMarket}" is not part of the request. Do not sign this request; if the configuration is intended, declare it as a midnightBlueFallbackRollingSetConfig effect.`,
    );
    this.user = params.user;
    this.midnightMarket = params.midnightMarket;
    this.blueMarket = params.blueMarket;
    this.transactionIndex = params.transactionIndex;
  }
}

/**
 * A `midnightAdapterSell` or `midnightAdapterBuy` limit names a vault other than the adapter's `parentVault()` at
 * the pinned block. The report fails with it before any measurement or allowance check, since the order would move
 * another vault's assets.
 * Not bypassable. Extends {@link SimulationSafetyError}.
 *
 * @example
 * ```ts
 * import {
 *   AdapterVaultMismatchError,
 *   simulate,
 *   type SimulateParams,
 *   type SimulationClient,
 * } from "@morpho-org/evm-simulation";
 *
 * declare const client: SimulationClient;
 * declare const request: SimulateParams;
 * // `simulate` reports package errors in `report.failures` instead of throwing them.
 * const report = await simulate(client, request);
 * if (!report.ok) {
 *   for (const failure of report.failures) {
 *     if (failure instanceof AdapterVaultMismatchError) console.error(failure.expected, failure.actual);
 *   }
 * }
 * ```
 */
export class AdapterVaultMismatchError extends SimulationSafetyError {
  override readonly name = 'AdapterVaultMismatchError';
  readonly code = 'ADAPTER_VAULT_MISMATCH';
  /** Zero-based index of the operation limit naming the adapter. */
  readonly operationIndex: number;
  /** MidnightAdapter whose parent vault was read. */
  readonly adapter: Address;
  /** Vault the limit names. */
  readonly expected: Address;
  /** The adapter's `parentVault()` at the pinned block. */
  readonly actual: Address;

  /**
   * @param mismatch - The operation, the adapter and both vaults.
   * @param mismatch.operationIndex - Zero-based index of the operation limit naming the adapter.
   * @param mismatch.adapter - MidnightAdapter whose parent vault was read.
   * @param mismatch.expected - Vault the limit names.
   * @param mismatch.actual - The adapter's `parentVault()` at the pinned block.
   */
  constructor(mismatch: {
    readonly operationIndex: number;
    readonly adapter: Address;
    readonly expected: Address;
    readonly actual: Address;
  }) {
    super(
      `limits.operations[${mismatch.operationIndex}]: adapter "${mismatch.adapter}" belongs to vault "${mismatch.actual}", not "${mismatch.expected}". Pass the adapter of the vault the order is for.`,
    );
    this.operationIndex = mismatch.operationIndex;
    this.adapter = mismatch.adapter;
    this.expected = mismatch.expected;
    this.actual = mismatch.actual;
  }
}

/** Per-asset net retained amount keyed by restricted contract and token. */
export interface RetainedAsset {
  /** Restricted bundles contract, or 0x leverage swap intermediary, that ended up holding the token. */
  readonly address: Address;
  /** Token retained (native ETH uses viem's `ethAddress`). */
  readonly token: Address;
  /** Net balance increase in the token's base units; always positive. */
  readonly netRetained: bigint;
}

/**
 * Thrown when net value above the dust threshold is retained by a restricted bundles contract
 * (VaultExitBundlesV1, VaultBundlesV1, BlueBundlesV1, ZeroExLeverageBundlesV1,
 * MidnightBundlesV2 or MidnightAdapterBundlesV1 when registered), or, for a
 * transaction carrying a 0x leverage swap, by AllowanceHolder or a 0x Settler, after simulation;
 * pass-through flows and net outflows are allowed. Never bypassable.
 * Extends {@link SimulationSafetyError}.
 */
export class BlacklistViolationError extends SimulationSafetyError {
  override readonly name = 'BlacklistViolationError';
  readonly code = 'BLACKLIST_ERROR';

  // oxlint-disable-next-line eslint/max-params -- public error constructor signature
  constructor(
    message: string,
    /** Per-asset net retained amounts keyed by restricted contract and token. */
    public readonly assetChanges?: readonly RetainedAsset[],
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/**
 * An RPC request failed, including transport, timeout, or non-revert node errors.
 * The original viem error is preserved as `cause`. This does not imply retryability;
 * services requiring simulation must withhold transactions on this failure.
 * Extends {@link SimulationInfrastructureError}.
 */
export class RpcTransportError extends SimulationInfrastructureError {
  override readonly name = 'RpcTransportError';
  readonly code = 'RPC_TRANSPORT_ERROR';
}

/**
 * The endpoint said it can't run `eth_simulateV1` as the SDK sends it: it answered JSON-RPC
 * -32601 (method missing, blocked or not supported), or rejected `validation: false` as Monad
 * nodes before v0.17.0 do. Nothing was simulated, so this says nothing about the transaction.
 * The same request keeps failing on this endpoint; use one that supports it.
 *
 * Extends {@link RpcTransportError} and shares its `name` and `code`, so callers that match on
 * either still catch it; `instanceof RpcCapabilityError` tells the two apart. Any rejection the
 * SDK can't attribute to a missing capability stays a plain `RpcTransportError`. The original
 * viem error is preserved as `cause`.
 * @example
 * ```ts
 * import { RpcCapabilityError, simulate, type SimulateParams, type SimulationClient } from "@morpho-org/evm-simulation";
 *
 * declare const client: SimulationClient;
 * declare const params: SimulateParams;
 *
 * const report = await simulate(client, params);
 * if (!report.ok && report.failures.some((failure) => failure instanceof RpcCapabilityError)) {
 *   // The RPC can't simulate; the transaction was not tested. Switch endpoint, don't report a revert.
 * }
 * ```
 */
export class RpcCapabilityError extends RpcTransportError {}

/** Bad input or a preview authorization preparation that emits asset transfers. Not bypassable. Extends {@link SimulationInvalidRequestError}. */
export class SimulationValidationError extends SimulationInvalidRequestError {
  override readonly name = 'SimulationValidationError';
  readonly code = 'VALIDATION_ERROR';

  // oxlint-disable-next-line eslint/max-params -- public error constructor signature
  constructor(
    message: string,
    public readonly fieldErrors?: string[],
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/**
 * The request needs a Morpho contract address that Morpho's address registry
 * does not list for the client's chain. Not bypassable.
 * Extends {@link SimulationInvalidRequestError}.
 */
export class UnsupportedChainError extends SimulationInvalidRequestError {
  override readonly name = 'UnsupportedChainError';
  readonly code = 'UNSUPPORTED_CHAIN';

  constructor(
    public readonly chainId: number,
    options?: ErrorOptions,
  ) {
    super(
      `Chain ${chainId} lacks a Morpho address this simulation needs in Morpho's address registry. Simulate on a chain where the required Morpho contracts are deployed.`,
      options,
    );
  }
}

/**
 * An SDK requirement passed to `toSimulationAuthorizations` cannot be
 * converted into a simulation authorization.
 * Extends {@link SimulationInvalidRequestError}.
 */
export class UnsupportedOperationError extends SimulationInvalidRequestError {
  override readonly name = 'UnsupportedOperationError';
  readonly code = 'UNSUPPORTED_OPERATION';
}

/**
 * The simulation backend returned a response that cannot be parsed.
 * Extends {@link SimulationInfrastructureError}.
 */
export class InvalidSimulationResponseError extends SimulationInfrastructureError {
  override readonly name = 'InvalidSimulationResponseError';
  readonly code = 'INVALID_SIMULATION_RESPONSE';
}

/** Reasons a slippage check lacks usable evidence. */
export const SLIPPAGE_CHECK_UNAVAILABLE_REASONS = [
  /** A required state or derivation read is missing or failed. */
  'missingRead',
  /** A read or resolved subject has no usable data. */
  'emptyData',
  /** An active quote side derives to zero. */
  'zeroDerivedAmount',
  /** A required event is absent from the simulation logs. */
  'missingEvent',
  /** An observed event cannot be paired with the required operation evidence. */
  'unmatchedEvent',
  /** Observed evidence belongs to a different account. */
  'accountMismatch',
  /** Native funding needs a wrapped-native token that the chain has not registered. */
  'noRegisteredWrappedNative',
] as const;

/** Reason a slippage limit could not be checked. */
export type SlippageCheckUnavailableReason = (typeof SLIPPAGE_CHECK_UNAVAILABLE_REASONS)[number];

/** Structured facts a {@link SlippageCheckUnavailableError} repeats from its message. */
export interface SlippageCheckUnavailable {
  /** Zero-based index in `limits.operations`; absent for bundle-wide or shared reads. */
  readonly operationIndex?: number;
  /** The operation's limit type; absent for bundle-wide or shared reads. */
  readonly operationType?: OperationType;
  /** Quote side, subject input or read whose evidence is unavailable. */
  readonly field: string;
  /** Why the evidence cannot be used. */
  readonly reason: SlippageCheckUnavailableReason;
}

/**
 * A slippage limit could not be checked because its quoted amount could not be read or measured.
 * Fields are optional because the constructor accepts a message alone; every
 * instance the SDK creates sets the reason and field, plus operation coordinates
 * for operation-scoped failures.
 * Extends {@link SimulationInfrastructureError}.
 */
export class SlippageCheckUnavailableError extends SimulationInfrastructureError {
  override readonly name = 'SlippageCheckUnavailableError';
  readonly code = 'SLIPPAGE_CHECK_UNAVAILABLE';

  /** Zero-based index in `limits.operations`, when scoped to one operation. */
  readonly operationIndex?: number;
  /** The operation's limit type, when scoped to one operation. */
  readonly operationType?: OperationType;
  /** Quote side, subject input or read whose evidence is unavailable. */
  readonly field?: string;
  /** Why the evidence cannot be used. */
  readonly reason?: SlippageCheckUnavailableReason;

  /**
   * @param message - Human-readable failure, unchanged by the structured facts.
   * @param options - Optional cause and structured evidence failure.
   */
  constructor(message: string, options?: ErrorOptions & Partial<SlippageCheckUnavailable>) {
    super(message, options);
    this.operationIndex = options?.operationIndex;
    this.operationType = options?.operationType;
    this.field = options?.field;
    this.reason = options?.reason;
  }
}

/**
 * A sender outflow uses a token not spendable by the declared operations.
 * Converted to a plain `SimulationWarning` with severity `"warn"`, never a blocking failure.
 * Integrators gating signing must inspect report warnings.
 * Extends {@link SimulationSafetyError}.
 */
export class UnexpectedTokenTransferError extends SimulationSafetyError {
  override readonly name = 'UnexpectedTokenTransferError';
  readonly code = 'UNEXPECTED_TOKEN_TRANSFER';
  /** Token whose movements are not declared. */
  readonly token: Address;
  /** Simulation owner losing or forwarding tokens. */
  readonly sender: Address;
  /** Recipients observed in parsed transfer events. */
  readonly recipients: readonly Address[];

  /**
   * Identify the undeclared token, sender and observed recipients.
   * @param params.token - Token whose sender movements are not declared.
   * @param params.sender - Simulation owner losing or forwarding tokens.
   * @param params.recipients - Observed recipients, empty when unknown.
   */
  constructor({
    token,
    sender,
    recipients,
  }: {
    readonly token: Address;
    readonly sender: Address;
    readonly recipients: readonly Address[];
  }) {
    super(
      `Unexpected transfer of token "${token}" from sender "${sender}" to ${recipients.length === 0 ? 'an unknown recipient' : recipients.join(', ')}. Do not sign this request.`,
    );
    this.recipients = [...recipients];
    this.token = token;
    this.sender = sender;
  }
}

/**
 * A position belonging to the sender or a declared MidnightAdapter changes outside the
 * declared operation kinds and markets, or its event is malformed.
 * Converted to a plain `SimulationWarning` with severity `"warn"`, never a blocking failure.
 * Integrators gating signing must inspect report warnings.
 * Extends {@link SimulationSafetyError}.
 */
export class UnexpectedPositionChangeError extends SimulationSafetyError {
  override readonly name = 'UnexpectedPositionChangeError';
  readonly code = 'UNEXPECTED_POSITION_CHANGE';
  /** Registered protocol emitting the event. */
  readonly protocol: 'Blue' | 'Midnight';
  /** Position-decreasing event name. */
  readonly event: string;
  /** Market id, absent when the event could not be decoded. */
  readonly marketId?: Hex;
  /** Position owner: the transaction sender or the declared MidnightAdapter. */
  readonly owner: Address;

  /** Identify an undeclared position decrease or an undecodable matching event. */
  constructor(params: {
    readonly protocol: 'Blue' | 'Midnight';
    readonly event: string;
    readonly marketId?: Hex;
    readonly owner: Address;
    readonly cause?: unknown;
  }) {
    super(
      `Unexpected ${params.protocol} ${params.event} position change for owner "${params.owner}" on market "${params.marketId ?? 'unknown'}". Do not sign this request.`,
      params.cause === undefined ? undefined : { cause: params.cause },
    );
    this.protocol = params.protocol;
    this.event = params.event;
    this.marketId = params.marketId;
    this.owner = params.owner;
  }
}

/** A sender-granted token approval or permit is not allowed by the request. Extends {@link SimulationSafetyError}. */
export class UnexpectedTokenApprovalError extends SimulationSafetyError {
  override readonly name = 'UnexpectedTokenApprovalError';
  readonly code = 'UNEXPECTED_TOKEN_APPROVAL';
  /** Token or NFT collection that emitted or would receive the approval. */
  readonly token: Address;
  /** Account granting the approval. */
  readonly owner: Address;
  /** Account receiving approval authority. */
  readonly spender: Address;
  /** `"event"` is a grant in simulated logs; `"authorization"` is a pending preview request checked before `eth_simulateV1`. */
  readonly source: 'event' | 'authorization';
  /** Whether callers may add this permission to `limits.approvals`. */
  readonly allowlistable: boolean;

  constructor(params: {
    readonly token: Address;
    readonly owner: Address;
    readonly spender: Address;
    readonly source: 'event' | 'authorization';
    readonly allowlistable?: boolean;
  }) {
    super(
      params.allowlistable === false
        ? `Approval for "${params.token}" from "${params.owner}" to "${params.spender}" is not part of any supported operation and cannot be added to limits.approvals. Do not sign this request.`
        : `Token approval for "${params.token}" from "${params.owner}" to "${params.spender}" is not part of the requested operation. Do not sign this request; if the approval is intended, add it to limits.approvals.`,
    );
    this.token = params.token;
    this.owner = params.owner;
    this.spender = params.spender;
    this.source = params.source;
    this.allowlistable = params.allowlistable ?? true;
  }
}

/** A Morpho authorization, from the sender or any other authorizer, is not allowed by the request. Extends {@link SimulationSafetyError}. */
export class UnexpectedMorphoAuthorizationError extends SimulationSafetyError {
  override readonly name = 'UnexpectedMorphoAuthorizationError';
  readonly code = 'UNEXPECTED_MORPHO_AUTHORIZATION';
  /** Account granting Morpho authorization. */
  readonly authorizer: Address;
  /** Account receiving Morpho authorization. */
  readonly authorized: Address;
  /** `"event"` is a grant in simulated logs; `"authorization"` is a pending preview request checked before `eth_simulateV1`. */
  readonly source: 'event' | 'authorization';
  /** Whether callers may add this permission to `limits.approvals`. */
  readonly allowlistable: boolean;

  constructor(params: {
    readonly authorizer: Address;
    readonly authorized: Address;
    readonly source: 'event' | 'authorization';
    readonly allowlistable?: boolean;
  }) {
    super(
      params.allowlistable === false
        ? `Morpho authorization from "${params.authorizer}" to "${params.authorized}" is not part of any supported operation and cannot be added to limits.approvals. Do not sign this request.`
        : `Morpho authorization from "${params.authorizer}" to "${params.authorized}" is not part of the requested operation. Do not sign this request; if the authorization is intended, add it to limits.approvals.`,
    );
    this.authorizer = params.authorizer;
    this.authorized = params.authorized;
    this.source = params.source;
    this.allowlistable = params.allowlistable ?? true;
  }
}

/** A sender-granted Midnight authorization is not allowed by the request. Extends {@link SimulationSafetyError}. */
export class UnexpectedMidnightAuthorizationError extends SimulationSafetyError {
  override readonly name = 'UnexpectedMidnightAuthorizationError';
  readonly code = 'UNEXPECTED_MIDNIGHT_AUTHORIZATION';
  /** Midnight account whose control is granted. */
  readonly onBehalf: Address;
  /** Account receiving full control of `onBehalf`'s Midnight account. */
  readonly authorized: Address;
  /** Whether callers may add this permission to `limits.approvals`. */
  readonly allowlistable: boolean;

  constructor(params: {
    readonly onBehalf: Address;
    readonly authorized: Address;
    readonly allowlistable?: boolean;
  }) {
    super(
      params.allowlistable === false
        ? `Midnight authorization from "${params.onBehalf}" to "${params.authorized}" is not part of any supported operation and cannot be added to limits.approvals. Do not sign this request.`
        : `Midnight authorization from "${params.onBehalf}" to "${params.authorized}" is not part of the requested operation. Do not sign this request; if the authorization is intended, add it to limits.approvals.`,
    );
    this.onBehalf = params.onBehalf;
    this.authorized = params.authorized;
    this.allowlistable = params.allowlistable ?? true;
  }
}

/** Approval or authorization evidence for a valid request could not be resolved or decoded safely. Extends {@link SimulationInfrastructureError}. */
export class ApprovalCheckUnavailableError extends SimulationInfrastructureError {
  override readonly name = 'ApprovalCheckUnavailableError';
  readonly code = 'APPROVAL_CHECK_UNAVAILABLE';

  constructor(
    message = 'Approval checks could not be completed. Confirm the chain registry and token contracts are available, then try again.',
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** A pending authorization does not match the request it was prepared for. Extends {@link SimulationInvalidRequestError}. */
export class AuthorizationRequestMismatchError extends SimulationInvalidRequestError {
  override readonly name = 'AuthorizationRequestMismatchError';
  readonly code = 'AUTHORIZATION_REQUEST_MISMATCH';
}

/**
 * Kinds of check a {@link ConsumerLimitViolationError} reports in `check`:
 * - `slippageTolerance`: a quoted amount or share price is past its quote
 *   adjusted by the percentage tolerance.
 * - `derivedBound`: an amount is past a minimum or maximum derived from typed
 *   inputs, including the subject-share rounding allowance.
 * - `exactQuote`: an amount breaks an exact input or quote: it differs from it,
 *   or a Midnight collateral credit falls below it.
 * - `inactiveLeg`: an inactive combined-operation leg moved adversely.
 * - `noMovement`: a quoted position or share-price pair did not move.
 * - `unquotedMarket`: a force exit deallocated from a market the quote omits.
 * - `positionBound`: a post-bundle position is past its declared bound.
 * - `callbackAlreadyFunded`: the BlueBuyCallback has supply shares before the bundle.
 * - `unchangedState`: an undeclared position, debt or credit change on a side
 *   the operation must leave unchanged or must not move adversely.
 * - `shareTransfer`: an outgoing vault-share transfer would count toward an
 *   exact `sharesBurned`.
 */
export const CONSUMER_LIMIT_CHECKS = [
  'slippageTolerance',
  'derivedBound',
  'exactQuote',
  'inactiveLeg',
  'noMovement',
  'unquotedMarket',
  'positionBound',
  'callbackAlreadyFunded',
  'unchangedState',
  'shareTransfer',
] as const;

/** Kind of check a {@link ConsumerLimitViolationError} failed. */
export type ConsumerLimitCheck = (typeof CONSUMER_LIMIT_CHECKS)[number];

/**
 * Limit side a {@link ConsumerLimitViolationError} reports in `field`: a
 * {@link SlippageQuote} field, `sharePrice`, a `position.*` bound, a Blue
 * position side (`supplyShares`, `borrowShares`, `collateral`), Midnight
 * `debt` or `credit`, or `walletBalance` for a net wallet bound.
 */
export type ConsumerLimitField =
  | keyof SlippageQuote
  | 'sharePrice'
  | 'maxReallocationPenaltyBps'
  | 'reallocationPenalty'
  | 'position.maxBorrowShares'
  | 'position.minSupplyShares'
  | 'position.minCollateral'
  | 'position.maxCredit'
  | 'position.maxDebt'
  | 'position.maxCollateral'
  | 'supplyShares'
  | 'borrowShares'
  | 'collateral'
  | 'debt'
  | 'credit'
  | 'walletBalance';

/**
 * The failing entry of a quote or bound, named by the key the entry carries:
 * `marketId` for `positions`, `deallocations`, and `callbackAlreadyFunded`,
 * `collateralIndex` for `collateralSupplies`, `collateralWithdrawals` and
 * `position.maxCollateral`, `token` and `account` for `walletBalance`.
 */
export type ConsumerLimitEntry =
  | { readonly marketId: MarketId }
  | { readonly collateralIndex: bigint }
  | { readonly token: Address; readonly account: Address };

/** Structured facts a {@link ConsumerLimitViolationError} repeats from its message. */
export interface ConsumerLimitViolation {
  /** Zero-based index in `limits.operations`. */
  readonly operationIndex: number;
  /** The operation's limit type. */
  readonly operationType: OperationType;
  /** The limit side that failed. */
  readonly field: ConsumerLimitField;
  /** The kind of check that failed. */
  readonly check: ConsumerLimitCheck;
  /** The quoted, derived or declared value, or the value before the bundle for `unchangedState`; `0n` for `inactiveLeg`, `shareTransfer` and `unquotedMarket`. */
  readonly expected: bigint;
  /** The observed value; `0n` shares for a share-price `noMovement`. */
  readonly observed: bigint;
  /** WAD-scaled percentage tolerance the check applied, when it applies one. */
  readonly tolerance?: bigint;
  /** The allowed minimum or maximum the observed value was compared to, when the check applies one. */
  readonly bound?: bigint;
  /** The failing entry for a multi-entry quote or bound, or `{ marketId }` for `callbackAlreadyFunded`; undefined for other single-value checks. */
  readonly entry?: ConsumerLimitEntry;
}

/**
 * A consumer-supplied limit was violated. The fields repeat what the message
 * says. They are optional because the constructor accepts a message alone;
 * every instance `simulate` reports sets them.
 * Extends {@link SimulationExecutionError}.
 *
 * @example
 * ```ts
 * import { ConsumerLimitViolationError } from "@morpho-org/evm-simulation";
 *
 * const error = new ConsumerLimitViolationError("Limit operation 0 (vaultV1Deposit): ...", {
 *   operationIndex: 0,
 *   operationType: "vaultV1Deposit",
 *   field: "sharesMinted",
 *   check: "slippageTolerance",
 *   expected: 1000n,
 *   observed: 980n,
 *   tolerance: 10000000000000000n,
 *   bound: 990n,
 * });
 * console.log(error.code, error.check, error.field); // "CONSUMER_LIMIT_VIOLATION", "slippageTolerance", "sharesMinted"
 * ```
 */
export class ConsumerLimitViolationError extends SimulationExecutionError {
  override readonly name = 'ConsumerLimitViolationError';
  readonly code = 'CONSUMER_LIMIT_VIOLATION';

  /** Zero-based index in `limits.operations`. */
  readonly operationIndex?: number;
  /** The operation's limit type. */
  readonly operationType?: OperationType;
  /** The limit side that failed. */
  readonly field?: ConsumerLimitField;
  /** The kind of check that failed. */
  readonly check?: ConsumerLimitCheck;
  /** The quoted, derived or declared value the check compared against, or the value before the bundle for `unchangedState`. */
  readonly expected?: bigint;
  /** The observed value. */
  readonly observed?: bigint;
  /** WAD-scaled percentage tolerance the check applied, when it applies one. */
  readonly tolerance?: bigint;
  /** The allowed minimum or maximum, when the check applies one. */
  readonly bound?: bigint;
  /** The failing entry for a multi-entry quote or bound, or `{ marketId }` for `callbackAlreadyFunded`; undefined for other single-value checks. */
  readonly entry?: ConsumerLimitEntry;

  /**
   * @param message - Human-readable failure naming the operation, side and values.
   * @param options - Optional cause and the structured violation facts.
   */
  constructor(message: string, options?: ErrorOptions & Partial<ConsumerLimitViolation>) {
    super(message, options);
    this.operationIndex = options?.operationIndex;
    this.operationType = options?.operationType;
    this.field = options?.field;
    this.check = options?.check;
    this.expected = options?.expected;
    this.observed = options?.observed;
    this.tolerance = options?.tolerance;
    this.bound = options?.bound;
    this.entry = options?.entry;
  }
}

/** Structured facts a {@link LeverageLimitViolationError} repeats from its message. */
export type LeverageLimitViolation = Omit<
  ConsumerLimitViolation,
  'operationIndex' | 'operationType' | 'tolerance'
> & {
  /** The leverage operation's limit type. */
  readonly operationType: LeverageOperationType;
};

/**
 * A ZeroExLeverageBundlesV1 Lever, Delever or Close broke a position or wallet bound that its typed inputs and 0x
 * quote imply. `expected` and `bound` both hold the bound. Extends {@link SimulationExecutionError}.
 */
export class LeverageLimitViolationError extends SimulationExecutionError {
  override readonly name = 'LeverageLimitViolationError';
  readonly code = 'LEVERAGE_LIMIT_VIOLATION';
  /** The leverage operation's limit type. */
  readonly operationType: LeverageOperationType;
  /** The position or wallet side that failed. */
  readonly field: ConsumerLimitField;
  /** The kind of check that failed. */
  readonly check: ConsumerLimitCheck;
  /** The bound the observed change was compared to. */
  readonly expected: bigint;
  /** The observed change. */
  readonly observed: bigint;
  /** The allowed minimum or maximum. */
  readonly bound?: bigint;
  /** The failing token and account for a wallet bound; undefined for position sides. */
  readonly entry?: ConsumerLimitEntry;

  /**
   * @param message - Human-readable failure naming the operation, side and values.
   * @param details - The structured violation facts.
   */
  constructor(message: string, details: LeverageLimitViolation) {
    super(message);
    this.operationType = details.operationType;
    this.field = details.field;
    this.check = details.check;
    this.expected = details.expected;
    this.observed = details.observed;
    this.bound = details.bound;
    this.entry = details.entry;
  }
}

/** The simulation failed for a reason that fits no other code. Extends {@link SimulationInfrastructureError}. */
export class UnexpectedSimulationError extends SimulationInfrastructureError {
  override readonly name = 'UnexpectedSimulationError';
  readonly code = 'UNEXPECTED_SIMULATION_ERROR';
}

/**
 * An action's encoded recipient differs from the account `toSimulationLimits`
 * was asked to limit: `args.onBehalf` is not `owner`, or not
 * `options.onBehalf ?? owner` on `midnightSupplyCollateral` or `midnightRedeem`
 * (`field: "onBehalf"`),
 * `args.accountAddress` on `midnightSupplyCollateralWithNative` is not
 * `owner` (`field: "args.accountAddress"`),
 * `redeem.recipient` on `vaultV2ForceRedeem` is not `receiver ?? owner`
 * (`field: "redeem.recipient"`), a `receiver` other than `owner` is passed
 * for an action that encodes no distinct receiver (`field: "receiver"`),
 * `args.receiver` on `midnightRedeem`, `midnightTakeBorrow`,
 * `midnightSupplyCollateralTakeBorrow`, or `midnightTakeWithdraw` is not
 * `receiver ?? owner` (`field: "args.receiver"`),
 * `args.collateralReceiver` on `midnightRepayWithdrawCollateral` or
 * `midnightTakeRepayWithdrawCollateral` is not
 * `receiver ?? owner` (`field: "args.collateralReceiver"`),
 * `args.user` on `midnightBlueFallbackRollingSetConfig` or `midnightBlueFallbackRollingRoll` is not
 * `owner` (`field: "args.user"`),
 * or `onBehalf` other than `owner` is passed for an action other than
 * `midnightSupplyCollateral` or `midnightRedeem` (`field: "options.onBehalf"`).
 * Extends {@link SimulationInvalidRequestError}.
 */
export class LimitAccountMismatchError extends SimulationInvalidRequestError {
  override readonly name = 'LimitAccountMismatchError';
  readonly code = 'LIMIT_ACCOUNT_MISMATCH';

  /** The action arg or `toSimulationLimits` option carrying the mismatched address. */
  readonly field:
    | 'onBehalf'
    | 'receiver'
    | 'redeem.recipient'
    | 'options.onBehalf'
    | 'args.accountAddress'
    | 'args.receiver'
    | 'args.collateralReceiver'
    | 'args.user';
  /**
   * For Vault V2 Midnight redemption, the adapter for `options.onBehalf` and the vault for `receiver`.
   * Otherwise the address the limit would measure: `options.onBehalf ?? owner` for
   * `onBehalf` on `midnightSupplyCollateral` and `midnightRedeem`,
   * `options.receiver ?? owner` for `args.receiver` on Midnight redeem/sell
   * actions and `args.collateralReceiver` on Midnight repay-withdraw, otherwise
   * `owner` (or `receiver ?? owner` for `redeem.recipient`).
   */
  readonly expected: Address;
  /** The address the action encodes, or the passed option when `field` is `"receiver"` or `"options.onBehalf"`. */
  readonly actual: Address;

  constructor(mismatch: {
    /** The action arg or `toSimulationLimits` option carrying the mismatched address. */
    readonly field:
      | 'onBehalf'
      | 'receiver'
      | 'redeem.recipient'
      | 'options.onBehalf'
      | 'args.accountAddress'
      | 'args.receiver'
      | 'args.collateralReceiver'
      | 'args.user';
    /**
     * For Vault V2 Midnight redemption, the adapter for `options.onBehalf` and the vault for `receiver`.
     * Otherwise the address the limit would measure: `options.onBehalf ?? owner` for
     * `onBehalf` on `midnightSupplyCollateral` and `midnightRedeem`,
     * `options.receiver ?? owner` for `args.receiver` on Midnight redeem/sell
     * actions and `args.collateralReceiver` on Midnight repay-withdraw, otherwise
     * `owner` (or `receiver ?? owner` for `redeem.recipient`).
     */
    readonly expected: Address;
    /** The address the action encodes, or the passed option when `field` is `"receiver"` or `"options.onBehalf"`. */
    readonly actual: Address;
    /** The vault and adapter fix the redemption accounts independently of the sender. */
    readonly vaultMidnightRedeem?: boolean;
  }) {
    let message: string;
    if (mismatch.vaultMidnightRedeem) {
      message = `${mismatch.field}: "${mismatch.actual}" was passed. Omit the option or set it to "${mismatch.expected}" for Vault V2 Midnight redemption.`;
    } else if (mismatch.field === 'receiver') {
      message =
        `receiver: "${mismatch.actual}" was passed, but this action pays ` +
        `msg.sender, so the limit measures "${mismatch.expected}". Omit ` +
        `receiver or set it to owner; only vaultV2ForceRedeem, ` +
        `midnightRedeem, midnightTakeBorrow, ` +
        `midnightSupplyCollateralTakeBorrow, midnightTakeWithdraw and a ` +
        `collateral-withdrawing midnightRepayWithdrawCollateral or ` +
        `midnightTakeRepayWithdrawCollateral encode a distinct receiver.`;
    } else if (mismatch.field === 'options.onBehalf') {
      message =
        `onBehalf: "${mismatch.actual}" was passed, but this action ` +
        `credits msg.sender, so the limit measures "${mismatch.expected}". ` +
        `Omit onBehalf or set it to owner; only midnightSupplyCollateral ` +
        `and midnightRedeem act on a distinct account.`;
    } else if (mismatch.field === 'args.accountAddress') {
      message =
        `args.accountAddress: action specifies "${mismatch.actual}", but it ` +
        `must equal the simulation owner "${mismatch.expected}", the account ` +
        `that sends the transaction.`;
    } else {
      message =
        `${mismatch.field}: action encodes "${mismatch.actual}" but the ` +
        `limit measures "${mismatch.expected}". Build the action for the ` +
        `same account passed as owner/receiver, or as onBehalf on ` +
        `midnightSupplyCollateral or midnightRedeem`;
    }
    super(message);
    this.field = mismatch.field;
    this.expected = mismatch.expected;
    this.actual = mismatch.actual;
  }
}

/**
 * A quote side `toSimulationLimits` cannot derive from the action args and the
 * caller did not supply through `expected`.
 * Extends {@link SimulationInvalidRequestError}.
 */
export class MissingExpectedQuoteError extends SimulationInvalidRequestError {
  override readonly name = 'MissingExpectedQuoteError';
  readonly code = 'MISSING_EXPECTED_QUOTE';

  /** The action type whose limit lacks the field. */
  readonly actionType: string;
  /** The missing `SlippageQuote` field. */
  readonly field: keyof SlippageQuote;
  /** What the caller should compute and pass via `expected`. */
  readonly expectedHint: string;

  constructor(missing: {
    /** The action type whose limit lacks the field. */
    readonly actionType: string;
    /** The missing `SlippageQuote` field. */
    readonly field: keyof SlippageQuote;
    /** What the caller should compute and pass via `expected`. */
    readonly expectedHint: string;
  }) {
    super(
      `"${missing.actionType}": quote.${missing.field} cannot be derived from ` +
        `the action args; ${missing.expectedHint}`,
    );
    this.actionType = missing.actionType;
    this.field = missing.field;
    this.expectedHint = missing.expectedHint;
  }
}

/**
 * An expected quote cannot be assigned to each of a maker action's
 * per-collateral-index operations.
 * Extends {@link SimulationInvalidRequestError}.
 */
export class AmbiguousExpectedQuoteError extends SimulationInvalidRequestError {
  override readonly name = 'AmbiguousExpectedQuoteError';
  readonly code = 'AMBIGUOUS_EXPECTED_QUOTE';

  /** The action type whose expected quote is ambiguous. */
  readonly actionType: string;
  /** The number of independently verified collateral-index operations. */
  readonly operations: number;

  /**
   * @param ambiguity - The action type and number of operations that need separate quotes.
   */
  constructor(ambiguity: {
    /** The action type whose expected quote is ambiguous. */
    readonly actionType: string;
    /** The number of independently verified collateral-index operations. */
    readonly operations: number;
  }) {
    super(
      `"${ambiguity.actionType}": expected cannot be attributed: the action ` +
        `supplies ${ambiguity.operations} collateral indexes, each verified as ` +
        `its own operation. Omit expected, or build the limits by hand.`,
    );
    this.actionType = ambiguity.actionType;
    this.operations = ambiguity.operations;
  }
}

/** An action type `toSimulationLimits` has no {@link OperationType} for. Extends {@link SimulationInvalidRequestError}. */
export class UnsupportedLimitActionError extends SimulationInvalidRequestError {
  override readonly name = 'UnsupportedLimitActionError';
  readonly code = 'UNSUPPORTED_LIMIT_ACTION';

  /** The exported helper that builds this action type's limits instead, when one exists. */
  readonly use?: string;

  /**
   * @param actionType - The action type passed in.
   * @param options - Where to build this action type's limits instead.
   * @param options.use - Name of the exported helper that builds them, when one exists.
   */
  constructor(
    /** The action type passed in. */
    public readonly actionType: string,
    options?: { readonly use?: string },
  ) {
    super(
      options?.use === undefined
        ? `"${actionType}": no simulation limit exists for this action type. ` +
            `Pass limits built by hand, or "none" for transactions no operation type covers`
        : `"${actionType}": toSimulationLimits does not build this action type's limits. Call ${options.use} instead.`,
    );
    this.use = options?.use;
  }
}

/**
 * Why {@link TransactionPlanSimulationError} rejected a TransactionPlan.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export type TransactionPlanSimulationReason =
  /** The client's chain is not the plan's `chainId`. */
  | 'chainMismatch'
  /** Final mode only: a signature request a step references has no signature yet. */
  | 'pendingSignatures'
  /**
   * morpho-sdk cannot build the plan, it has no step, a step references a signature request the
   * plan does not hold, or the intent names another account than the plan's; `cause` holds any
   * morpho-sdk error.
   */
  | 'invalidPlan'
  /**
   * Thrown by `toTransactionPlanIntentLimits` and `simulateTransactionPlan`: the intent has no
   * derivation yet (Vault V2 force redeem, a BlueFallbackRolling roll of another borrower's
   * position), or, from `toTransactionPlanIntentLimits` only, its
   * limits need a block read (the Blue-funded Midnight lend publication, which
   * `simulateTransactionPlan` derives). Simulate such a plan with `simulate` and limits of your
   * own.
   */
  | 'unsupportedLimits'
  /**
   * The plan does not hold the terms its intent gives: another expiry, operation, signed amount,
   * price or LTV cap, fee, recipient, or a step or signature request the intent does not need.
   * `field` names the first difference and `stepIndex` its step. Checks of the plan itself run
   * first, so a signature request no step uses fails as `"invalidPlan"`.
   */
  | 'intentMismatch'
  /**
   * After a successful run, the outcome breaks one of the caller's additive `limits`; the report
   * keeps the outcome. `field` names the constraint.
   */
  | 'constraintViolated'
  /** The simulated block's timestamp is later than the plan's `expiresAt`. */
  | 'expired';

/**
 * A TransactionPlan request that `simulateTransactionPlan` cannot run as given. Every reason except
 * `"expired"` and `"constraintViolated"` is raised before any RPC request; those two check the
 * run's block timestamp and outcome.
 * Extends {@link SimulationInvalidRequestError}.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * @example
 * ```ts
 * import { TransactionPlanSimulationError, type TransactionPlanSimulationReport } from "@morpho-org/evm-simulation";
 *
 * declare const report: TransactionPlanSimulationReport;
 * const pending =
 *   !report.ok &&
 *   report.failures.some(
 *     (failure) => failure instanceof TransactionPlanSimulationError && failure.reason === "pendingSignatures",
 *   );
 * ```
 */
export class TransactionPlanSimulationError extends SimulationInvalidRequestError {
  override readonly name = 'TransactionPlanSimulationError';
  readonly code = 'INVALID_TRANSACTION_PLAN';

  /** Why the plan was rejected. */
  readonly reason: TransactionPlanSimulationReason;
  /** The first differing field for `"intentMismatch"`, or the broken constraint. */
  readonly field?: string;
  /** The index of the step holding `field`, when it is in a step. */
  readonly stepIndex?: number;

  constructor(
    rejection: {
      /** Why the plan was rejected. */
      readonly reason: TransactionPlanSimulationReason;
      /** What is wrong and how to fix it. */
      readonly message: string;
      /** The first differing field, or the broken constraint. */
      readonly field?: string;
      /** The index of the step holding `field`. */
      readonly stepIndex?: number;
    },
    options?: ErrorOptions,
  ) {
    super(rejection.message, options);
    this.reason = rejection.reason;
    if (rejection.field !== undefined) {
      this.field = rejection.field;
    }
    if (rejection.stepIndex !== undefined) {
      this.stepIndex = rejection.stepIndex;
    }
  }
}

const ERROR_NAME_BY_CODE: Readonly<Record<SimulationErrorCode, readonly string[]>> = Object.freeze({
  VALIDATION_ERROR: ['SimulationValidationError'],
  UNSUPPORTED_CHAIN: ['UnsupportedChainError'],
  RPC_TRANSPORT_ERROR: ['RpcTransportError'],
  SIMULATION_REVERTED: ['SimulationRevertedError'],
  SIMULATION_ASSERT_FAILED: ['SimulationAssertError', 'SimulationLogAssertError'],
  BLACKLIST_ERROR: ['BlacklistViolationError'],
  UNSUPPORTED_OPERATION: ['UnsupportedOperationError'],
  INVALID_SIMULATION_RESPONSE: ['InvalidSimulationResponseError'],
  SLIPPAGE_CHECK_UNAVAILABLE: ['SlippageCheckUnavailableError'],
  AUTHORIZATION_REQUEST_MISMATCH: ['AuthorizationRequestMismatchError'],
  CONSUMER_LIMIT_VIOLATION: ['ConsumerLimitViolationError'],
  UNEXPECTED_SIMULATION_ERROR: ['UnexpectedSimulationError'],
  LIMIT_ACCOUNT_MISMATCH: ['LimitAccountMismatchError'],
  MISSING_EXPECTED_QUOTE: ['MissingExpectedQuoteError'],
  AMBIGUOUS_EXPECTED_QUOTE: ['AmbiguousExpectedQuoteError'],
  UNSUPPORTED_LIMIT_ACTION: ['UnsupportedLimitActionError'],
  UNEXPECTED_TOKEN_APPROVAL: ['UnexpectedTokenApprovalError'],
  UNEXPECTED_TOKEN_TRANSFER: ['UnexpectedTokenTransferError'],
  UNEXPECTED_POSITION_CHANGE: ['UnexpectedPositionChangeError'],
  UNEXPECTED_MORPHO_AUTHORIZATION: ['UnexpectedMorphoAuthorizationError'],
  UNEXPECTED_MIDNIGHT_AUTHORIZATION: ['UnexpectedMidnightAuthorizationError'],
  APPROVAL_CHECK_UNAVAILABLE: ['ApprovalCheckUnavailableError'],
  UNUSED_AUTHORIZATION: ['UnusedAuthorizationError'],
  SIMULATION_EFFECT_FAILED: ['SimulationEffectError'],
  LEVERAGE_ORACLE_DEVIATION: ['LeverageOracleDeviationError'],
  MIDNIGHT_TAKE_BOUND_TOO_LOOSE: ['MidnightTakeBoundTooLooseSimulationError'],
  LEVERAGE_ORACLE_PRICE_UNAVAILABLE: ['LeverageOraclePriceUnavailableError'],
  LEVERAGE_OPERATION_MISMATCH: ['LeverageOperationMismatchError'],
  LEVERAGE_LIMIT_VIOLATION: ['LeverageLimitViolationError'],
  ADAPTER_VAULT_MISMATCH: ['AdapterVaultMismatchError'],
  MIDNIGHT_ROLL_MISMATCH: ['MidnightRollMismatchError'],
  UNEXPECTED_MIDNIGHT_ROLL_CONFIG: ['UnexpectedMidnightRollConfigError'],
  INVALID_TRANSACTION_PLAN: ['TransactionPlanSimulationError'],
});

/**
 * Structural guard for consumers where `instanceof` fails across bundles.
 *
 * @param value - Anything caught.
 * @returns `true` for package instances or objects carrying a message string,
 *   a known code and one of its matching class names. Subclass-specific fields
 *   are not checked. `severity` must be `"fatal"`, `"error"` or `"warn"`.
 * @example
 * ```ts
 * import { isSimulationPackageError } from "@morpho-org/evm-simulation";
 *
 * // An error from another bundled copy of this package, where `instanceof` fails.
 * // A worker's structured clone drops `code` and `severity`; post a plain object instead.
 * declare const received: unknown;
 * if (isSimulationPackageError(received)) {
 *   console.log(received.code, received.severity, received.message);
 * }
 * ```
 */
export function isSimulationPackageError(value: unknown): value is SimulationPackageError {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (value instanceof SimulationPackageError) {
    return true;
  }
  const { name, message, code } = value as {
    name?: unknown;
    message?: unknown;
    code?: unknown;
  };
  if (typeof message !== 'string') {
    return false;
  }
  if (typeof name !== 'string' || typeof code !== 'string') {
    return false;
  }
  if (!(SIMULATION_ERROR_CODES as readonly string[]).includes(code)) {
    return false;
  }
  if (!ERROR_NAME_BY_CODE[code as SimulationErrorCode].includes(name)) {
    return false;
  }
  const { severity } = value as { severity?: unknown };
  return severity === 'fatal' || severity === 'error' || severity === 'warn';
}
