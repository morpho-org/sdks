import type { MarketId } from '@morpho-org/blue-sdk';
import type { Address, Hex } from 'viem';

type LeverageOperation = 'lever' | 'delever' | 'close';

const CLOSE_NO_SWAP_EXITS =
  'Or exit without a swap: repay or supplyCollateral to reduce risk, repayWithdrawCollateral to leave the position.';

/**
 * Base class for leverage refusals caused by an unusable 0x quote or swap calldata.
 * Fallback: fetch a new 0x quote and build again, except for eight errors a new quote alone does not clear:
 * {@link ZeroExExactOutputUnsupportedError}, refused before any request for a
 * native and wrapped-native exact-output pair, {@link ZeroExQuoteNoLiquidityError}, which calls for a smaller
 * amount or a no-swap exit, {@link ZeroExQuoteRequestError}, which a retry clears only when no response arrived,
 * a 2xx response's body failed to download, or 0x answered 429 or 5xx, {@link ZeroExUnknownSwapKindError}, refused for an invalid action kind, and
 * {@link ZeroExInvalidTxOriginError}, refused for a malformed `txOrigin`, and the three refusals of the caller's own
 * integrator fee, {@link ZeroExSwapFeePctExceededError}, {@link ZeroExSwapFeePrecisionError} and
 * {@link ZeroExSwapFeeRecipientMissingError}, which need a valid `swapFeePct` or `swapFeeRecipient`. Handle them
 * before the generic requote branch. The response-signature refusals of `fetchZeroExQuote` (`ZeroExResponseSignatureError`)
 * add two more: `ZeroExResponseSignatureUnknownKeyError` and `ZeroExInvalidSigningKeyError`, which need the trusted
 * signing keys fixed. The leverage builders never throw {@link ZeroExSettlerPausedError} or {@link ZeroExSettlerNotOfficialError}:
 * the `@morpho-org/evm-simulation` 0x Settler registry check reports the same conditions as non-blocking
 * `ZERO_EX_SETTLER_UNVERIFIED` entries in `report.warnings`, with `reason` `"paused"` or `"notOfficial"`, read from
 * the registry at the simulation block. The simulation still runs, and it returns no instance of these classes: read
 * the warning's `code` and `reason`, not `instanceof`.
 *
 * @example
 * ```ts
 * import {
 *   ZeroExExactOutputUnsupportedError,
 *   ZeroExInvalidSigningKeyError,
 *   ZeroExInvalidTxOriginError,
 *   ZeroExQuoteChainMismatchError,
 *   ZeroExQuoteError,
 *   ZeroExQuoteNoLiquidityError,
 *   ZeroExQuoteRequestError,
 *   ZeroExQuoteShortTimeBoundError,
 *   ZeroExResponseSignatureUnknownKeyError,
 *   ZeroExSwapFeePctExceededError,
 *   ZeroExSwapFeePrecisionError,
 *   ZeroExSwapFeeRecipientMissingError,
 *   ZeroExUnknownSwapKindError,
 * } from "@morpho-org/morpho-sdk";
 *
 * const controller = new AbortController(); // the caller aborts it to cancel the quote request
 *
 * function build(): never {
 *   throw new ZeroExQuoteChainMismatchError({ expected: 1, actual: 8453 });
 * }
 *
 * try {
 *   build();
 * } catch (error) {
 *   if (controller.signal.aborted) {
 *     // The caller cancelled the request (a fetch then fails with status null): do not retry.
 *   } else if (error instanceof ZeroExExactOutputUnsupportedError) {
 *     // 0x cannot buy an exact amount across a native and wrapped-native pair: offer an exit that needs no swap.
 *   } else if (error instanceof ZeroExQuoteNoLiquidityError) {
 *     // 0x has no route for this size: offer a smaller amount or an exit that needs no swap.
 *   } else if (
 *     error instanceof ZeroExQuoteRequestError &&
 *     error.status !== null &&
 *     error.status !== 429 &&
 *     error.status < 500
 *   ) {
 *     // 0x refused the request itself: fix the API key or the request; requoting hits the same refusal.
 *   } else if (error instanceof ZeroExUnknownSwapKindError) {
 *     // Fix the action kind; requoting hits the same refusal.
 *   } else if (error instanceof ZeroExInvalidTxOriginError) {
 *     // Pass a valid txOrigin, or omit it; requoting hits the same refusal.
 *   } else if (
 *     error instanceof ZeroExResponseSignatureUnknownKeyError ||
 *     error instanceof ZeroExInvalidSigningKeyError
 *   ) {
 *     // Compare the trusted signing keys with the keys 0x publishes and fix them (0x may have rotated its key);
 *     // requoting with the same keys hits the same refusal.
 *   } else if (
 *     error instanceof ZeroExSwapFeePctExceededError ||
 *     error instanceof ZeroExSwapFeePrecisionError ||
 *     error instanceof ZeroExSwapFeeRecipientMissingError
 *   ) {
 *     // Fix the integrator fee rate or its recipient; requoting hits the same refusal.
 *   } else if (error instanceof ZeroExQuoteShortTimeBoundError) {
 *     // Fetch a new 0x quote; if the same word is refused again, offer a different amount, retry later or an exit
 *     // that needs no swap.
 *   } else if (error instanceof ZeroExQuoteError) {
 *     // Fetch a new 0x quote and build again.
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export abstract class ZeroExQuoteError extends Error {}

/**
 * Base class for leverage refusals where the action is unsafe at current prices or outside an SDK bound.
 * Fallback: offer a no-swap exit (`repay` or `supplyCollateral`), a smaller action or a new quote. Five
 * subclasses are exceptions: for {@link LeverageSlippageAboveLimitError}, the limit depends on neither the size
 * nor the quote, so lower the slippage to `error.max` or less and build again, fetching a new quote with that
 * slippage. For {@link LeverageCloseEmptyPositionError}, the position holds nothing, so there is no transaction to
 * offer: tell the user there is nothing to close. For {@link LeverageCloseWithoutDebtError}, the position has
 * collateral but no debt: offer `withdrawCollateral` instead. For {@link LeverageUnsupportedChainError},
 * leverage is not available on the chain: offer only the no-swap actions, if Blue is available on the chain. For
 * {@link LeverageOraclePriceUnavailableError}, the market has no usable oracle price, so a smaller action or a new
 * quote fails the same way: on a Lever, read the leverage data again once the oracle answers; on a Delever or a
 * Close, offer only the no-swap exits.
 *
 * @example
 * ```ts
 * import {
 *   InsufficientSharedLiquidityError,
 *   LeverageCloseEmptyPositionError,
 *   LeverageCloseWithoutDebtError,
 *   LeverageLimitError,
 *   LeverageOraclePriceUnavailableError,
 *   LeverageSlippageAboveLimitError,
 *   LeverageUnsupportedChainError,
 * } from "@morpho-org/morpho-sdk";
 *
 * function build(): never {
 *   throw new LeverageSlippageAboveLimitError({
 *     operation: "lever",
 *     slippage: 20_000_000_000_000_000n,
 *     max: 10_000_000_000_000_000n,
 *   });
 * }
 *
 * try {
 *   build();
 * } catch (error) {
 *   if (error instanceof LeverageSlippageAboveLimitError) {
 *     // Lower the slippage to error.max or less and build again; fetch a new quote only if the action swaps.
 *   } else if (error instanceof LeverageCloseEmptyPositionError) {
 *     // Nothing to close: tell the user instead of offering another transaction.
 *   } else if (error instanceof LeverageCloseWithoutDebtError) {
 *     // Collateral but no debt: offer withdrawCollateral instead of a Close.
 *   } else if (error instanceof LeverageUnsupportedChainError) {
 *     // No leverage on this chain: if Blue is available here, offer repay, supplyCollateral or withdrawCollateral.
 *   } else if (error instanceof LeverageOraclePriceUnavailableError) {
 *     // No oracle price: on a Lever, read the leverage data again once the oracle answers; on a Delever or a
 *     // Close, offer only repay, supplyCollateral or repayWithdrawCollateral.
 *   } else if (error instanceof LeverageLimitError) {
 *     // Offer a smaller action, a no-swap exit or a new quote.
 *   } else if (error instanceof InsufficientSharedLiquidityError) {
 *     // Outside this base: a Lever's planned reallocations cannot fund the borrow, the shortfall the pure
 *     // builder reports as LeverageInsufficientLiquidityError. Offer a smaller Lever or other reallocations.
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export abstract class LeverageLimitError extends Error {}

/**
 * Base class for leverage refusals caused by an unsafe public-allocator liquidity route.
 * Fallback: drop or replace the reallocations and build again.
 *
 * @example
 * ```ts
 * import {
 *   InconsistentReallocationPenaltyError,
 *   LeverageReallocationError,
 *   LeverageReallocationExceedsBorrowError,
 *   ReallocationLoanTokenMismatchError,
 *   ReallocationWithdrawalOnTargetMarketError,
 * } from "@morpho-org/morpho-sdk";
 *
 * function build(): never {
 *   throw new LeverageReallocationExceedsBorrowError({
 *     total: 101n,
 *     maxBorrowAssets: 100n,
 *   });
 * }
 *
 * try {
 *   build();
 * } catch (error) {
 *   // Three existing classes outside this base also call for other reallocations: a penalty that differs
 *   // from the vault's configured one, a source market with another loan token, and a source that is
 *   // the Lever's own market.
 *   if (
 *     !(error instanceof LeverageReallocationError) &&
 *     !(error instanceof InconsistentReallocationPenaltyError) &&
 *     !(error instanceof ReallocationLoanTokenMismatchError) &&
 *     !(error instanceof ReallocationWithdrawalOnTargetMarketError)
 *   ) {
 *     throw error;
 *   }
 *   // Build again with other reallocations or none.
 * }
 * ```
 */
export abstract class LeverageReallocationError extends Error {}

/**
 * Thrown when a 0x quote was built for another chain than the leverage action's market.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteChainMismatchError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteChainMismatchError({ expected: 1, actual: 8453 });
 * ```
 */
export class ZeroExQuoteChainMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Chain comparison.
   * @param params.expected - Chain id of the action's market.
   * @param params.actual - Chain id of the quote.
   */
  public constructor(params: { readonly expected: number; readonly actual: number }) {
    super(
      `0x quote is for chain "${params.actual}", but the action runs on chain "${params.expected}". Fetch a new quote for chain "${params.expected}".`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteChainMismatchError';
  }

  /** Chain id of the action's market. */
  public readonly expected: number;
  /** Chain id of the quote. */
  public readonly actual: number;
}

/**
 * Thrown when a 0x quote sells or buys another token than the leverage action swaps, in its `sellToken` or `buyToken`
 * field or in its calldata: the AllowanceHolder sell token or Settler's buy token.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteTokenMismatchError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const weth: Address;
 * declare const quotedSellToken: Address;
 * const error = new ZeroExQuoteTokenMismatchError({
 *   field: "sellToken",
 *   expected: weth,
 *   actual: quotedSellToken,
 * });
 * ```
 */
export class ZeroExQuoteTokenMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Token comparison.
   * @param params.field - Swap side that differs: the input (`sellToken`) or output (`buyToken`), in the quote's fields or
   *   its calldata.
   * @param params.expected - Token the action swaps on that side.
   * @param params.actual - Token the quote's fields or calldata use on that side.
   */
  public constructor(params: {
    readonly field: 'sellToken' | 'buyToken';
    readonly expected: Address;
    readonly actual: Address;
  }) {
    super(
      `0x quote ${params.field === 'sellToken' ? 'sells' : 'buys'} "${params.actual}" in its ${params.field} field or its calldata, expected "${params.expected}". Fetch a new quote for the action's tokens.`,
    );
    this.field = params.field;
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteTokenMismatchError';
  }

  /** Swap side that differs, in the quote's fields or its calldata. */
  public readonly field: 'sellToken' | 'buyToken';
  /** Token the action swaps on that side. */
  public readonly expected: Address;
  /** Token the quote's fields or calldata use on that side. */
  public readonly actual: Address;
}

/**
 * Thrown when a caller supplies a 0x quote without a recognized SDK mode.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteInvalidModeError } from "@morpho-org/morpho-sdk";
 * const error = new ZeroExQuoteInvalidModeError(42);
 * ```
 */
export class ZeroExQuoteInvalidModeError extends ZeroExQuoteError {
  /** @param actual - Unrecognized mode supplied by the caller. */
  public constructor(public readonly actual: unknown) {
    super('Unrecognized 0x quote mode. Supply an "exactInput" or "exactOutput" quote.');
    this.name = 'ZeroExQuoteInvalidModeError';
  }
}

/**
 * Thrown when a 0x quote fixes the wrong side of the swap for the leverage action:
 * Lever and Close need an exact-output (`buyAmount`) quote, Delever an exact-input
 * (`sellAmount`) or an exact-output quote.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteTypeMismatchError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteTypeMismatchError({
 *   expected: "exactOutput",
 *   actual: "exactInput",
 * });
 * ```
 */
export class ZeroExQuoteTypeMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Quote type comparison.
   * @param params.expected - Quote type the action requires, or every type it accepts.
   * @param params.actual - Quote type supplied.
   */
  public constructor(params: {
    readonly expected: 'exactInput' | 'exactOutput' | readonly ('exactInput' | 'exactOutput')[];
    readonly actual: 'exactInput' | 'exactOutput';
  }) {
    const expected =
      typeof params.expected === 'string'
        ? `"${params.expected}"`
        : params.expected.map((mode) => `"${mode}"`).join(' or ');
    super(
      `0x quote is "${params.actual}", but the action requires ${expected}. Fetch a new 0x quote of that type for this action.`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteTypeMismatchError';
  }

  /** Quote type the action requires, or every type it accepts. */
  public readonly expected:
    | 'exactInput'
    | 'exactOutput'
    | readonly ('exactInput' | 'exactOutput')[];
  /** Quote type supplied. */
  public readonly actual: 'exactInput' | 'exactOutput';
}

/**
 * Thrown when a 0x quote's taker is not the leverage bundle that executes the swap.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteTakerMismatchError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const zeroExLeverageBundle: Address;
 * declare const quotedTaker: Address;
 * const error = new ZeroExQuoteTakerMismatchError({
 *   expected: zeroExLeverageBundle,
 *   actual: quotedTaker,
 * });
 * ```
 */
export class ZeroExQuoteTakerMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Taker comparison.
   * @param params.expected - Leverage bundle address.
   * @param params.actual - Taker the quote was built for.
   */
  public constructor(params: { readonly expected: Address; readonly actual: Address }) {
    super(
      `0x quote taker is "${params.actual}", expected the leverage bundle "${params.expected}". Fetch a new quote with the bundle as taker.`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteTakerMismatchError';
  }

  /** Leverage bundle address. */
  public readonly expected: Address;
  /** Taker the quote was built for. */
  public readonly actual: Address;
}

/**
 * Thrown when a 0x quote's transaction carries native value; leverage swaps are ERC-20 only.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteNonZeroValueError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteNonZeroValueError(1n);
 * ```
 */
export class ZeroExQuoteNonZeroValueError extends ZeroExQuoteError {
  /**
   * @param value - Native value carried by the quote's transaction.
   */
  public constructor(public readonly value: bigint) {
    super(
      `0x quote transaction carries value "${value}", expected "0". Fetch a new ERC-20 quote without native value.`,
    );
    this.name = 'ZeroExQuoteNonZeroValueError';
  }
}

/**
 * Thrown when a 0x quote's transaction does not call the chain's AllowanceHolder.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteTargetMismatchError } from "@morpho-org/morpho-sdk";
 * import { ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from "@morpho-org/morpho-sdk/addresses";
 * import type { Address } from "viem";
 *
 * declare const quotedTarget: Address;
 * const error = new ZeroExQuoteTargetMismatchError({
 *   expected: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
 *   actual: quotedTarget,
 * });
 * ```
 */
export class ZeroExQuoteTargetMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Transaction target comparison.
   * @param params.expected - AllowanceHolder address.
   * @param params.actual - Address the quote's transaction calls.
   */
  public constructor(params: { readonly expected: Address; readonly actual: Address }) {
    super(
      `0x quote transaction calls "${params.actual}", expected AllowanceHolder "${params.expected}". Fetch a new allowance-holder quote.`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteTargetMismatchError';
  }

  /** AllowanceHolder address. */
  public readonly expected: Address;
  /** Address the quote's transaction calls. */
  public readonly actual: Address;
}

/**
 * Raised when the AllowanceHolder call's operator is not a Settler the 0x registry names for the taker
 * feature (current, or previous during rotation). The leverage builders never throw it: the
 * `@morpho-org/evm-simulation` 0x Settler registry check reports the same condition as a non-blocking
 * `ZERO_EX_SETTLER_UNVERIFIED` entry in `report.warnings` with `reason: "notOfficial"`, from the registry state at
 * the simulation block, not as an instance of this class; the simulation still runs. A new quote clears it once the registry names an eligible
 * Settler; reading the leverage data again does not, because the leverage data holds no registry state.
 *
 * @example
 * ```ts
 * import { ZeroExSettlerNotOfficialError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const quotedOperator: Address;
 * declare const currentSettler: Address;
 * const error = new ZeroExSettlerNotOfficialError({
 *   field: "operator",
 *   actual: quotedOperator,
 *   official: [currentSettler],
 * });
 * ```
 */
export class ZeroExSettlerNotOfficialError extends ZeroExQuoteError {
  /**
   * @param params - Settler comparison.
   * @param params.field - AllowanceHolder `exec` argument that differs.
   * @param params.actual - Address found in the calldata.
   * @param params.official - Settlers the registry accepts at the block it was read.
   */
  public constructor(params: {
    readonly field: 'operator';
    readonly actual: Address;
    readonly official: readonly Address[];
  }) {
    super(
      params.official.length === 0
        ? `0x swap ${params.field} "${params.actual}" is not an official Settler, and the registry names no eligible Settler. Fetch a new quote only once the 0x registry names an eligible Settler.`
        : `0x swap ${params.field} "${params.actual}" is not an official Settler, expected one of "${params.official.join('", "')}". Fetch a new quote.`,
    );
    this.field = params.field;
    this.actual = params.actual;
    this.official = params.official;
    this.name = 'ZeroExSettlerNotOfficialError';
  }

  /** AllowanceHolder `exec` argument that differs. */
  public readonly field: 'operator';
  /** Address found in the calldata. */
  public readonly actual: Address;
  /** Settlers the registry accepts at the block it was read. */
  public readonly official: readonly Address[];
}

/**
 * Thrown when the AllowanceHolder call's target is not its operator: an address mismatch only. Neither
 * address is checked against the 0x Settler registry here, so this refusal says nothing about whether the
 * operator is an official Settler. Fetch a new quote.
 *
 * @example
 * ```ts
 * import { ZeroExSettlerOperatorTargetMismatchError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const currentSettler: Address;
 * declare const previousSettler: Address;
 * const error = new ZeroExSettlerOperatorTargetMismatchError({
 *   operator: currentSettler,
 *   target: previousSettler,
 * });
 * ```
 */
export class ZeroExSettlerOperatorTargetMismatchError extends ZeroExQuoteError {
  /**
   * @param params - AllowanceHolder `exec` arguments.
   * @param params.operator - Settler AllowanceHolder approves for the swap.
   * @param params.target - Contract AllowanceHolder calls.
   */
  public constructor(params: { readonly operator: Address; readonly target: Address }) {
    super(
      `0x swap target "${params.target}" is not its operator "${params.operator}": AllowanceHolder must call the Settler it approves. Fetch a new quote.`,
    );
    this.operator = params.operator;
    this.target = params.target;
    this.name = 'ZeroExSettlerOperatorTargetMismatchError';
  }

  /** Settler AllowanceHolder approves for the swap. */
  public readonly operator: Address;
  /** Contract AllowanceHolder calls. */
  public readonly target: Address;
}

/**
 * Raised when the 0x registry lookup for the taker Settler reverts, which means 0x paused it. The leverage
 * builders never throw it: the `@morpho-org/evm-simulation` 0x Settler registry check reports the same condition as
 * a non-blocking `ZERO_EX_SETTLER_UNVERIFIED` entry in `report.warnings` with `reason: "paused"`, from the registry
 * state at the simulation block, not as an instance of this class; the simulation still runs. Unlike the other
 * {@link ZeroExQuoteError} subclasses, a new quote cannot clear it. Offer the no-swap exits instead (`repay`,
 * `supplyCollateral`, `repayWithdrawCollateral`), or retry the swap once the registry shows 0x resumed it.
 *
 * @example
 * ```ts
 * import { ZeroExSettlerPausedError } from "@morpho-org/morpho-sdk";
 * import { ZERO_EX_SETTLER_REGISTRY_ADDRESS } from "@morpho-org/morpho-sdk/addresses";
 *
 * const error = new ZeroExSettlerPausedError({
 *   registry: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
 * });
 * ```
 */
export class ZeroExSettlerPausedError extends ZeroExQuoteError {
  /**
   * @param params - Registry details.
   * @param params.registry - 0x Settler registry address whose lookup reverted.
   * @param options - Standard error options; `cause` carries the revert.
   */
  public constructor(params: { readonly registry: Address }, options?: ErrorOptions) {
    super(
      `0x Settler registry "${params.registry}" reverted for the taker Settler, so 0x has paused swaps and no new quote can clear it. Exit without a swap with repay, supplyCollateral or repayWithdrawCollateral, or retry once the 0x registry shows swaps resumed.`,
      options,
    );
    this.registry = params.registry;
    this.name = 'ZeroExSettlerPausedError';
  }

  /** 0x Settler registry address whose lookup reverted. */
  public readonly registry: Address;
}

/**
 * Thrown when the 0x swap pays its output to anyone but the leverage bundle.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteRecipientMismatchError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const zeroExLeverageBundle: Address;
 * declare const quotedRecipient: Address;
 * const error = new ZeroExQuoteRecipientMismatchError({
 *   expected: zeroExLeverageBundle,
 *   actual: quotedRecipient,
 * });
 * ```
 */
export class ZeroExQuoteRecipientMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Recipient comparison.
   * @param params.expected - Leverage bundle address.
   * @param params.actual - Recipient found in the swap calldata. A zero recipient means the Settler slippage is only
   *   partly zero (a nonzero buy token or minimum output), since only an all-zero slippage skips the recipient check;
   *   the message says so.
   */
  public constructor(params: { readonly expected: Address; readonly actual: Address }) {
    super(
      /^0x0{40}$/i.test(params.actual)
        ? `0x swap's Settler slippage has a zero recipient but a nonzero buy token or minimum output, so it pays "${params.actual}", expected the leverage bundle "${params.expected}". Fetch a new quote that pays the leverage bundle.`
        : `0x swap pays "${params.actual}", expected the leverage bundle "${params.expected}". Fetch a new quote that pays the leverage bundle.`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteRecipientMismatchError';
  }

  /** Leverage bundle address. */
  public readonly expected: Address;
  /** Recipient found in the swap calldata. */
  public readonly actual: Address;
}

/**
 * Thrown when the amount the AllowanceHolder call may pull exceeds the action's swap input cap.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteAmountExceedsCapError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteAmountExceedsCapError({ amount: 101n, cap: 100n });
 * ```
 */
export class ZeroExQuoteAmountExceedsCapError extends ZeroExQuoteError {
  /**
   * @param params - Amount comparison.
   * @param params.amount - Amount in the AllowanceHolder `exec` call.
   * @param params.cap - Largest swap input the action signs.
   */
  public constructor(params: { readonly amount: bigint; readonly cap: bigint }) {
    super(
      `0x swap amount "${params.amount}" exceeds the action's swap input cap "${params.cap}". Fetch a new quote for the action's amounts.`,
    );
    this.amount = params.amount;
    this.cap = params.cap;
    this.name = 'ZeroExQuoteAmountExceedsCapError';
  }

  /** Amount in the AllowanceHolder `exec` call. */
  public readonly amount: bigint;
  /** Largest swap input the action signs. */
  public readonly cap: bigint;
}

/**
 * Thrown when the amount the AllowanceHolder call pulls is not the amount the quote sells: `sellAmount` for an
 * exact-input quote, `maxSellAmount` for an exact-output quote. The calldata does not match the quote's amounts.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteSellAmountMismatchError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteSellAmountMismatchError({ expected: 100n, actual: 99n });
 * ```
 */
export class ZeroExQuoteSellAmountMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Amount comparison.
   * @param params.expected - Sell amount the quote reports.
   * @param params.actual - Amount in the AllowanceHolder `exec` call.
   */
  public constructor(params: { readonly expected: bigint; readonly actual: bigint }) {
    super(
      `0x swap pulls "${params.actual}" of the sell token, expected the quote's sell amount "${params.expected}". Fetch a new quote.`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteSellAmountMismatchError';
  }

  /** Sell amount the quote reports. */
  public readonly expected: bigint;
  /** Amount in the AllowanceHolder `exec` call. */
  public readonly actual: bigint;
}

/**
 * Thrown when the Settler `execute` slippage asks for a minimum output that is zero or below the quote's own floor:
 * `minBuyAmount` for an exact-input quote, `buyAmount` for an exact-output quote. An all-zero slippage struct is not
 * this error: Settler then checks nothing and the bundle's onchain output check protects the swap.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteMinAmountOutMismatchError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteMinAmountOutMismatchError({ expected: 100n, actual: 0n });
 * ```
 */
export class ZeroExQuoteMinAmountOutMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Minimum output comparison.
   * @param params.expected - Smallest minimum output the quote allows.
   * @param params.actual - Minimum output in the Settler `execute` slippage.
   */
  public constructor(params: { readonly expected: bigint; readonly actual: bigint }) {
    super(
      params.actual === 0n
        ? "0x swap's Settler minimum output is zero, so Settler checks no output. Fetch a new quote."
        : `0x swap's Settler minimum output "${params.actual}" is below the quote's floor "${params.expected}". Fetch a new quote.`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteMinAmountOutMismatchError';
  }

  /** Smallest minimum output the quote allows. */
  public readonly expected: bigint;
  /** Minimum output in the Settler `execute` slippage. */
  public readonly actual: bigint;
}

/**
 * Thrown when a Delever quote's `minBuyAmount` is zero or below `buyAmount × (1 − slippage)`, with the caller's
 * slippage rounded down to whole parts per million as 0x rounds it. The Delever signs the quote's `minBuyAmount`
 * as is, so a lower floor would let the swap lose more than the caller's slippage. 0x builds its floor from the
 * slippage it was sent: fetch a new quote with the caller's slippage.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteMinBuyAmountBelowSlippageError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteMinBuyAmountBelowSlippageError({
 *   buyAmount: 1_658_936n,
 *   minBuyAmount: 1_650_640n,
 *   slippage: 5_000_000_000_000_000n,
 *   slippageFloor: 1_650_641n,
 * });
 * ```
 */
export class ZeroExQuoteMinBuyAmountBelowSlippageError extends ZeroExQuoteError {
  /**
   * @param params - Floor comparison, in the buy token's smallest unit.
   * @param params.buyAmount - Quote's expected output before slippage.
   * @param params.minBuyAmount - Quote's minimum output.
   * @param params.slippage - Slippage supplied by the caller, WAD-scaled.
   * @param params.slippageFloor - Smallest `minBuyAmount` the caller's slippage accepts: `buyAmount` reduced by
   *   the slippage rounded down to whole parts per million, rounded down.
   */
  public constructor(params: {
    readonly buyAmount: bigint;
    readonly minBuyAmount: bigint;
    readonly slippage: bigint;
    readonly slippageFloor: bigint;
  }) {
    super(
      `Delever quote's minBuyAmount "${params.minBuyAmount}" is below "${params.slippageFloor}", its buyAmount "${params.buyAmount}" less the caller's slippage "${params.slippage}" (WAD), or is zero. Fetch a new quote with the caller's slippage.`,
    );
    this.buyAmount = params.buyAmount;
    this.minBuyAmount = params.minBuyAmount;
    this.slippage = params.slippage;
    this.slippageFloor = params.slippageFloor;
    this.name = 'ZeroExQuoteMinBuyAmountBelowSlippageError';
  }

  /** Quote's expected output before slippage. */
  public readonly buyAmount: bigint;
  /** Quote's minimum output. */
  public readonly minBuyAmount: bigint;
  /** Slippage supplied by the caller, WAD-scaled. */
  public readonly slippage: bigint;
  /** Smallest `minBuyAmount` the caller's slippage accepts. */
  public readonly slippageFloor: bigint;
}

/**
 * Thrown when 0x quote calldata decodes as a call the leverage bundle cannot run, such as a Settler entry point
 * other than the taker-submitted `execute` (`executeWithPermit` or a metatransaction). It is also thrown for a
 * Settler `SELECT` that does not decode or is nested more than three levels deep, since its candidates would go
 * unchecked, and for a time-bound action (`BASIC`, `BASIC_PUSH`, a permit action, `NATIVE_CHECK` or `ATTEST`) too
 * short or malformed to read. `validateZeroExQuote` throws {@link ZeroExQuoteUndecodableCalldataError} instead for a
 * calldata layer that does not decode at all.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteMalformedCalldataError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteMalformedCalldataError({
 *   reason: "Settler entry point is executeWithPermit, not execute",
 * });
 * ```
 */
export class ZeroExQuoteMalformedCalldataError extends ZeroExQuoteError {
  /**
   * @param params - Decoding details.
   * @param params.reason - What failed to decode.
   * @param options - Standard error options; `cause` carries the decoding error.
   */
  public constructor(params: { readonly reason: string }, options?: ErrorOptions) {
    super(
      `0x quote calldata is malformed: ${params.reason}. Fetch a new allowance-holder quote.`,
      options,
    );
    this.reason = params.reason;
    this.name = 'ZeroExQuoteMalformedCalldataError';
  }

  /** What failed to decode. */
  public readonly reason: string;
}

/**
 * Thrown when a layer of 0x quote calldata does not decode, whichever leverage bundle takes the quote: calldata the SDK
 * cannot read cannot be shown to carry no signed order or short time bound, so every layer must decode.
 * `layer` is `"allowanceHolder"` when the calldata is not an AllowanceHolder `exec` call, `"settler"` when the
 * `exec` data is not a Settler `execute` call.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteUndecodableCalldataError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteUndecodableCalldataError({
 *   layer: "settler",
 *   bundle: "0x000000000000000000000000000000000000bE01",
 * });
 * ```
 */
export class ZeroExQuoteUndecodableCalldataError extends ZeroExQuoteError {
  /**
   * @param params - Decoding details.
   * @param params.layer - Calldata layer that does not decode.
   * @param params.bundle - Leverage bundle taking the quote.
   * @param options - Standard error options.
   */
  public constructor(
    params: {
      readonly layer: 'allowanceHolder' | 'settler';
      readonly bundle: Address;
    },
    options?: ErrorOptions,
  ) {
    super(
      `0x quote ${params.layer === 'allowanceHolder' ? 'AllowanceHolder' : 'Settler'} calldata does not decode, so it cannot be checked for leverage bundle "${params.bundle}". Fetch a new allowance-holder quote.`,
      options,
    );
    this.layer = params.layer;
    this.bundle = params.bundle;
    this.name = 'ZeroExQuoteUndecodableCalldataError';
  }

  /** Calldata layer that does not decode. */
  public readonly layer: 'allowanceHolder' | 'settler';
  /** Leverage bundle taking the quote. */
  public readonly bundle: Address;
}

/**
 * Thrown when decoded 0x Settler calldata fills a signed order instead of onchain AMM liquidity: an RFQ order (`RFQ`,
 * `RFQ_VIP`), a Bebop order (`BEBOP`) or any metatransaction action (`METATXN_*`), at the top level of Settler's
 * `execute` or in a candidate of a `SELECT` action at any depth. A signed order carries its maker's own expiry, which
 * can fall before the leverage deadline, so the SDK refuses the quote. `path` names the action: `[1]` is
 * the second top-level action, `[1].candidates[0][2]` the third action of the first candidate of that `SELECT`.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteSignedOrderActionError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteSignedOrderActionError({ action: "BEBOP", path: "[1]" });
 * ```
 */
export class ZeroExQuoteSignedOrderActionError extends ZeroExQuoteError {
  /**
   * @param params - Signed-order action details.
   * @param params.action - Settler action that fills the signed order.
   * @param params.path - Position of the action in Settler's `execute` actions and `SELECT` candidates.
   */
  public constructor(params: { readonly action: string; readonly path: string }) {
    super(
      `0x quote fills a signed order through Settler action ${params.action} at ${params.path}, whose expiry can fall before the leverage deadline. Fetch a new quote with fetchZeroExQuote, which excludes 0x's short-lived sources.`,
    );
    this.action = params.action;
    this.path = params.path;
    this.name = 'ZeroExQuoteSignedOrderActionError';
  }

  /** Settler action that fills the signed order. */
  public readonly action: string;
  /** Position of the action in Settler's `execute` actions and `SELECT` candidates. */
  public readonly path: string;
}

/**
 * Thrown when a decoded 0x Settler `BASIC` or `BASIC_PUSH` action, an opaque call to a venue, holds a 32-byte word
 * that looks like a deadline shorter than the leverage deadline: a value from one hour and one day before `deadline`
 * up to, but not including, `deadline`. The SDK cannot tell whether the word is a deadline. 0x writes router
 * deadlines equal to `deadline`, so such a word may be a venue's own expiry, such as a signed quote, after which the
 * swap would revert; the SDK refuses it as one. An ordinary value that falls in that window, such as an amount, is
 * refused too. A new quote clears it only when it returns different calldata: a word that depends on the route,
 * such as a minimum output, may move, but a fixed value such as the caller's own amount keeps refusing for up to a
 * day, so offer a different amount, a retry later, or a no-swap exit. `word` is the index of the word in the call's
 * data after its selector.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteShortTimeBoundError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteShortTimeBoundError({
 *   path: "[5]",
 *   word: 7,
 *   value: 1_700_000_060n,
 *   deadline: 1_700_003_600n,
 * });
 * ```
 */
export class ZeroExQuoteShortTimeBoundError extends ZeroExQuoteError {
  /**
   * @param params - Time bound details.
   * @param params.path - Position of the action in Settler's `execute` actions and `SELECT` candidates.
   * @param params.word - Index of the word in the call's data after its selector.
   * @param params.value - Value of the word, in seconds.
   * @param params.deadline - Leverage bundle deadline the action signs, in seconds.
   */
  public constructor(params: {
    readonly path: string;
    readonly word: number;
    readonly value: bigint;
    readonly deadline: bigint;
  }) {
    super(
      `0x quote's Settler call at ${params.path} holds "${params.value}" in word ${params.word}, which looks like a deadline before the bundle deadline "${params.deadline}". Fetch a new quote with fetchZeroExQuote, which excludes 0x's short-lived sources. If the same word is refused again, offer a different amount, retry later, or exit without a swap.`,
    );
    this.path = params.path;
    this.word = params.word;
    this.value = params.value;
    this.deadline = params.deadline;
    this.name = 'ZeroExQuoteShortTimeBoundError';
  }

  /** Position of the action in Settler's `execute` actions and `SELECT` candidates. */
  public readonly path: string;
  /** Index of the word in the call's data after its selector. */
  public readonly word: number;
  /** Value of the word, in seconds. */
  public readonly value: bigint;
  /** Leverage bundle deadline the action signs, in seconds. */
  public readonly deadline: bigint;
}

/**
 * Thrown when decoded 0x Settler calldata holds an action leverage does not accept where it stands: a selector that is
 * no AMM, permit, time-check or opaque-call action of the deployed Settlers, a permit action anywhere but the first
 * top-level action (Settler only runs one there), or a `NATIVE_CHECK` or `ATTEST` inside a `SELECT` candidate.
 * Leverage refuses what it cannot classify rather than pass it unchecked.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteUnsupportedActionError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteUnsupportedActionError({ selector: "0xdeadbeef", path: "[2]" });
 * ```
 */
export class ZeroExQuoteUnsupportedActionError extends ZeroExQuoteError {
  /**
   * @param params - Action details.
   * @param params.selector - Four-byte selector of the action.
   * @param params.path - Position of the action in Settler's `execute` actions and `SELECT` candidates.
   */
  public constructor(params: { readonly selector: Hex; readonly path: string }) {
    super(
      `0x quote's Settler action ${params.selector} at ${params.path} is not one leverage accepts there. Fetch a new quote with fetchZeroExQuote.`,
    );
    this.selector = params.selector;
    this.path = params.path;
    this.name = 'ZeroExQuoteUnsupportedActionError';
  }

  /** Four-byte selector of the action. */
  public readonly selector: Hex;
  /** Position of the action in Settler's `execute` actions and `SELECT` candidates. */
  public readonly path: string;
}

/**
 * Thrown when a decoded Settler time bound does not match the leverage bundle deadline the action signs: the permit
 * of the first top-level action (`TRANSFER_FROM` or a `*_VIP` action) must equal it, and a top-level `NATIVE_CHECK`
 * or `ATTEST` deadline must be at least it. Settler reverts once either has passed, so the quote must be fetched with
 * `deadline` set to the bundle deadline; 0x otherwise sets the permit deadline to its quote block's timestamp plus
 * 300 seconds.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteDeadlineMismatchError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteDeadlineMismatchError({
 *   expected: 1_700_003_600n,
 *   actual: 1_700_000_300n,
 *   action: "UNISWAPV3_VIP",
 * });
 * ```
 */
export class ZeroExQuoteDeadlineMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Deadline comparison.
   * @param params.expected - Leverage bundle deadline the action signs, in seconds.
   * @param params.actual - Deadline in the Settler action, in seconds.
   * @param params.action - Settler action that carries the deadline.
   */
  public constructor(params: {
    readonly expected: bigint;
    readonly actual: bigint;
    readonly action: string;
  }) {
    super(
      `0x quote's Settler ${params.action} deadline is "${params.actual}", which does not match the bundle deadline "${params.expected}". Fetch a new quote with fetchZeroExQuote and deadline set to the bundle deadline.`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.action = params.action;
    this.name = 'ZeroExQuoteDeadlineMismatchError';
  }

  /** Leverage bundle deadline the action signs, in seconds. */
  public readonly expected: bigint;
  /** Deadline in the Settler action, in seconds. */
  public readonly actual: bigint;
  /** Settler action that carries the deadline. */
  public readonly action: string;
}

/**
 * Thrown when the 0x quote was requested for another transaction origin than the action expects: the
 * `txOrigin` the action is built with, or the user when none is given.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteTxOriginMismatchError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const userAddress: Address;
 * declare const quotedTxOrigin: Address;
 * const error = new ZeroExQuoteTxOriginMismatchError({
 *   expected: userAddress,
 *   actual: quotedTxOrigin,
 * });
 * ```
 */
export class ZeroExQuoteTxOriginMismatchError extends ZeroExQuoteError {
  /**
   * @param params - txOrigin comparison.
   * @param params.expected - Expected transaction origin: the action's `txOrigin`, or the user by default.
   * @param params.actual - txOrigin the quote was requested for.
   */
  public constructor(params: { readonly expected: Address; readonly actual: Address }) {
    super(
      `0x quote txOrigin "${params.actual}" is not the expected transaction origin "${params.expected}". Fetch a new quote with the same txOrigin the action is built with (the user by default).`,
    );
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteTxOriginMismatchError';
  }

  /** Expected transaction origin: the action's `txOrigin`, or the user by default. */
  public readonly expected: Address;
  /** txOrigin the quote was requested for. */
  public readonly actual: Address;
}

/**
 * Thrown when a leverage action's optional `txOrigin` is not a valid address. No new quote clears it: pass a
 * valid address, or omit it to use the user.
 *
 * @example
 * ```ts
 * import { ZeroExInvalidTxOriginError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExInvalidTxOriginError("0x1234");
 * ```
 */
export class ZeroExInvalidTxOriginError extends ZeroExQuoteError {
  /**
   * @param txOrigin - Value passed as `txOrigin`.
   */
  public constructor(txOrigin: unknown) {
    super(
      `txOrigin ${typeof txOrigin === 'string' ? `"${txOrigin}"` : `of type ${typeof txOrigin}`} is not a valid address. Pass the sender of the outer onchain transaction (a Safe's executing owner or an ERC-4337 bundler), or omit it to use the user.`,
    );
    this.txOrigin = txOrigin;
    this.name = 'ZeroExInvalidTxOriginError';
  }

  /** Value passed as `txOrigin`. */
  public readonly txOrigin: unknown;
}

/**
 * Thrown when an exact-output quote is requested for a native and wrapped-native pair, which 0x does not support.
 *
 * @example
 * ```ts
 * import { ZeroExExactOutputUnsupportedError } from "@morpho-org/morpho-sdk";
 * import { NATIVE_ADDRESS } from "@morpho-org/morpho-sdk/addresses";
 * import type { Address } from "viem";
 *
 * declare const weth: Address;
 * const error = new ZeroExExactOutputUnsupportedError({
 *   sellToken: NATIVE_ADDRESS,
 *   buyToken: weth,
 * });
 * ```
 */
export class ZeroExExactOutputUnsupportedError extends ZeroExQuoteError {
  /**
   * @param params - Pair details.
   * @param params.sellToken - Token the swap sells.
   * @param params.buyToken - Token the swap buys.
   */
  public constructor(params: { readonly sellToken: Address; readonly buyToken: Address }) {
    super(
      `0x does not support exact-output quotes between "${params.sellToken}" and "${params.buyToken}", a native and wrapped-native pair. Use a market whose tokens are not a native and wrapped-native pair. ${CLOSE_NO_SWAP_EXITS}`,
    );
    this.sellToken = params.sellToken;
    this.buyToken = params.buyToken;
    this.name = 'ZeroExExactOutputUnsupportedError';
  }

  /** Token the swap sells. */
  public readonly sellToken: Address;
  /** Token the swap buys. */
  public readonly buyToken: Address;
}

/**
 * Thrown when a 0x swap is requested for a value that is not a leverage swap kind, before any request or
 * validation runs.
 *
 * @example
 * ```ts
 * import { ZeroExUnknownSwapKindError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExUnknownSwapKindError({ kind: "leverage" });
 * ```
 */
export class ZeroExUnknownSwapKindError extends ZeroExQuoteError {
  /**
   * @param params - Swap kind details.
   * @param params.kind - Value supplied as the swap kind.
   */
  public constructor(params: { readonly kind: unknown }) {
    super(
      `Swap kind ${typeof params.kind === 'string' ? `"${params.kind}"` : `of type ${typeof params.kind}`} is not a leverage swap kind. Use "lever", "delever", "deleverExactOutput" or "closeKeepCollateral".`,
    );
    this.kind = params.kind;
    this.name = 'ZeroExUnknownSwapKindError';
  }

  /** Value supplied as the swap kind. */
  public readonly kind: unknown;
}

/**
 * Thrown when the 0x quote request fails: a network error or a non-2xx response from the 0x API.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteRequestError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteRequestError({ status: 400, code: "INPUT_INVALID" });
 * ```
 */
export class ZeroExQuoteRequestError extends ZeroExQuoteError {
  /**
   * @param params - Request failure.
   * @param params.status - HTTP status, or `null` when no response arrived or a 2xx response's body failed to
   *   download. A non-2xx response keeps its status, with `code: null` when its body could not be read.
   * @param params.code - 0x error name from the response body, or `null` when it has none.
   * @param options - Standard error options; `cause` carries the underlying failure.
   */
  public constructor(
    params: { readonly status: number | null; readonly code: string | null },
    options?: ErrorOptions,
  ) {
    const retryable = params.status === null || params.status === 429 || params.status >= 500;
    super(
      `0x quote request failed with status "${params.status ?? 'no response or an incomplete response'}" and code "${params.code ?? 'none'}". ${retryable ? 'Fetch the quote again.' : 'Check the API key and the request, then fetch the quote again.'}`,
      options,
    );
    this.status = params.status;
    this.code = params.code;
    this.name = 'ZeroExQuoteRequestError';
  }

  /** HTTP status, or `null` when no response arrived or a 2xx response's body failed to download. */
  public readonly status: number | null;
  /** 0x error name from the response body, or `null` when it has none. */
  public readonly code: string | null;
}

/**
 * Thrown when 0x reports no liquidity for the requested swap.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteNoLiquidityError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const weth: Address;
 * declare const usdc: Address;
 * const error = new ZeroExQuoteNoLiquidityError({
 *   sellToken: weth,
 *   buyToken: usdc,
 * });
 * ```
 */
export class ZeroExQuoteNoLiquidityError extends ZeroExQuoteError {
  /**
   * @param params - Pair details.
   * @param params.sellToken - Token the swap sells.
   * @param params.buyToken - Token the swap buys.
   */
  public constructor(params: { readonly sellToken: Address; readonly buyToken: Address }) {
    super(
      `0x has no liquidity to swap "${params.sellToken}" for "${params.buyToken}". Try a smaller amount or exit without a swap.`,
    );
    this.sellToken = params.sellToken;
    this.buyToken = params.buyToken;
    this.name = 'ZeroExQuoteNoLiquidityError';
  }

  /** Token the swap sells. */
  public readonly sellToken: Address;
  /** Token the swap buys. */
  public readonly buyToken: Address;
}

/**
 * Thrown when a 0x quote response does not have the documented allowance-holder quote shape, or does not answer the request that was sent.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteMalformedResponseError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteMalformedResponseError({ reason: "buyAmount is not an integer string" });
 * ```
 */
export class ZeroExQuoteMalformedResponseError extends ZeroExQuoteError {
  /**
   * @param params - Parsing details.
   * @param params.reason - What is wrong with the response.
   * @param options - Standard error options; `cause` carries the underlying failure.
   */
  public constructor(params: { readonly reason: string }, options?: ErrorOptions) {
    super(
      `0x quote response is malformed: ${params.reason}. Fetch a new allowance-holder quote.`,
      options,
    );
    this.reason = params.reason;
    this.name = 'ZeroExQuoteMalformedResponseError';
  }

  /** What is wrong with the response. */
  public readonly reason: string;
}

/**
 * Thrown when a leverage action that swaps is built without a 0x quote, such as a Close of a
 * position that still has debt.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteRequiredError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteRequiredError({ operation: "close" });
 * ```
 */
export class ZeroExQuoteRequiredError extends ZeroExQuoteError {
  /**
   * @param params - Refused action.
   * @param params.operation - Leverage action that needs a quote.
   */
  public constructor(params: { readonly operation: LeverageOperation }) {
    super(
      `${params.operation} needs a 0x quote ${params.operation === 'lever' ? 'to buy collateral with the borrowed assets' : 'to swap collateral for the debt it repays'}. Fetch a quote with fetchZeroExQuote and build again.${params.operation === 'close' ? ` ${CLOSE_NO_SWAP_EXITS}` : ''}`,
    );
    this.operation = params.operation;
    this.name = 'ZeroExQuoteRequiredError';
  }

  /** Leverage action that needs a quote. */
  public readonly operation: LeverageOperation;
}

/**
 * Thrown when the caller's slippage exceeds the SDK's execution-loss limit for the action.
 *
 * @example
 * ```ts
 * import { LeverageSlippageAboveLimitError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageSlippageAboveLimitError({
 *   operation: "lever",
 *   slippage: 20_000_000_000_000_000n,
 *   max: 10_000_000_000_000_000n,
 * });
 * ```
 */
export class LeverageSlippageAboveLimitError extends LeverageLimitError {
  /**
   * @param params - Slippage comparison, WAD-scaled.
   * @param params.operation - Leverage action refused.
   * @param params.slippage - Slippage supplied by the caller.
   * @param params.max - Largest slippage the SDK accepts for the action.
   */
  public constructor(params: {
    readonly operation: LeverageOperation;
    readonly slippage: bigint;
    readonly max: bigint;
  }) {
    super(
      `${params.operation} slippage "${params.slippage}" exceeds the SDK limit "${params.max}" (WAD). Lower the slippage.`,
    );
    this.operation = params.operation;
    this.slippage = params.slippage;
    this.max = params.max;
    this.name = 'LeverageSlippageAboveLimitError';
  }

  /** Leverage action refused. */
  public readonly operation: LeverageOperation;
  /** Slippage supplied by the caller, WAD-scaled. */
  public readonly slippage: bigint;
  /** Largest slippage the SDK accepts for the action, WAD-scaled. */
  public readonly max: bigint;
}

/**
 * Thrown when the 0x quote was fetched with a slippage other than the one the caller passes. The
 * quote and the build must use the same slippage, or the transaction would carry a tolerance the
 * caller did not choose. For an exact-output quote (Lever, Close) the signed swap
 * cap is the quote's `maxSellAmount`, which carries the quote's own slippage. A Delever quote's
 * `minBuyAmount` below the caller's slippage throws {@link ZeroExQuoteMinBuyAmountBelowSlippageError} instead.
 *
 * @example
 * ```ts
 * import { LeverageQuoteSlippageMismatchError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageQuoteSlippageMismatchError({
 *   operation: "lever",
 *   slippage: 5_000_000_000_000_000n,
 *   quoteSlippage: 8_000_000_000_000_000n,
 * });
 * ```
 */
export class LeverageQuoteSlippageMismatchError extends LeverageLimitError {
  /**
   * @param params - Slippage comparison, WAD-scaled.
   * @param params.operation - Leverage action refused.
   * @param params.slippage - Slippage supplied by the caller.
   * @param params.quoteSlippage - Slippage the quote was fetched with.
   */
  public constructor(params: {
    readonly operation: LeverageOperation;
    readonly slippage: bigint;
    readonly quoteSlippage: bigint;
  }) {
    super(
      `${params.operation} quote was fetched with slippage "${params.quoteSlippage}", not the caller's "${params.slippage}" (WAD). Fetch the quote with the same slippage.`,
    );
    this.operation = params.operation;
    this.slippage = params.slippage;
    this.quoteSlippage = params.quoteSlippage;
    this.name = 'LeverageQuoteSlippageMismatchError';
  }

  /** Leverage action refused. */
  public readonly operation: LeverageOperation;
  /** Slippage supplied by the caller, WAD-scaled. */
  public readonly slippage: bigint;
  /** Slippage the quote was fetched with, WAD-scaled. */
  public readonly quoteSlippage: bigint;
}

/**
 * Thrown when a Lever's or a Delever's position LTV at the worst fill exceeds a bound: the LTV cap the signed
 * `maxLtv` derives from (`check: "maxLtv"`), `getSafeLtv(lltv)` for a Lever and the LTV of doing nothing for a
 * Delever, or the market LLTV at Blue's health check, which the contract
 * runs before repaying any surplus (`check: "health"`). Close never throws it: it signs no `maxLtv`, and Blue
 * clears the borrow shares before the repay callback withdraws the collateral, so that withdrawal's health check
 * always passes.
 *
 * @example
 * ```ts
 * import { LeverageWorstFillLtvError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageWorstFillLtvError({
 *   operation: "lever",
 *   check: "maxLtv",
 *   ltv: 860_000_000_000_000_000n,
 *   maxLtv: 855_000_000_000_000_000n,
 * });
 * ```
 */
export class LeverageWorstFillLtvError extends LeverageLimitError {
  /**
   * @param params - LTV comparison, WAD-scaled.
   * @param params.operation - Leverage action refused.
   * @param params.check - Bound exceeded: the LTV cap the signed `maxLtv` derives from, or Blue's mid-flow
   *   health check.
   * @param params.ltv - Position LTV at the worst fill.
   * @param params.maxLtv - Bound for that check.
   */
  public constructor(params: {
    readonly operation: 'lever' | 'delever';
    readonly check: 'maxLtv' | 'health';
    readonly ltv: bigint;
    readonly maxLtv: bigint;
  }) {
    const bound = params.check === 'maxLtv' ? 'LTV cap' : "LLTV at Blue's health check";
    const fallback = {
      lever: 'Lever a smaller amount or add collateral.',
      delever:
        'Fetch a better quote, or reduce risk without a swap with repay or supplyCollateral.',
    }[params.operation];
    super(
      `${params.operation} worst-fill LTV "${params.ltv}" exceeds the ${bound} "${params.maxLtv}" (WAD). ${fallback}`,
    );
    this.operation = params.operation;
    this.check = params.check;
    this.ltv = params.ltv;
    this.maxLtv = params.maxLtv;
    this.name = 'LeverageWorstFillLtvError';
  }

  /** Leverage action refused. */
  public readonly operation: 'lever' | 'delever';
  /** Bound exceeded: the LTV cap the signed `maxLtv` derives from, or Blue's mid-flow health check. */
  public readonly check: 'maxLtv' | 'health';
  /** Position LTV at the worst fill, WAD-scaled. */
  public readonly ltv: bigint;
  /** Bound for that check, WAD-scaled. */
  public readonly maxLtv: bigint;
}

/**
 * Thrown when a Lever's worst swap price, the signed `maxSwapIn` per `minCollateralToBuy`, is more than
 * `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the market's oracle price. A price below the oracle favours the user
 * and is never refused. Both prices are
 * loan-token units per collateral-token unit scaled by `ORACLE_PRICE_SCALE` (1e36), as Morpho oracles report
 * them, so token decimals are already accounted for. Only Lever checks it; Delever and Close do not. The worst price
 * uses `maxSwapIn`, which already includes the caller's slippage, so the room left for a gap between 0x's price and
 * the oracle is about 15% minus that slippage (5% at the 10% ceiling).
 *
 * @example
 * ```ts
 * import { LeverageOraclePriceDeviationError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageOraclePriceDeviationError({
 *   quotePrice: 3_500n * 10n ** 24n,
 *   oraclePrice: 3_000n * 10n ** 24n,
 *   deviation: 166_666_666_666_666_667n,
 *   max: 150_000_000_000_000_000n,
 * });
 * ```
 */
export class LeverageOraclePriceDeviationError extends LeverageLimitError {
  /**
   * @param params - Price comparison.
   * @param params.quotePrice - Worst swap price the Lever signs, scaled by `ORACLE_PRICE_SCALE`, rounded down.
   * @param params.oraclePrice - Market oracle price at the data block, scaled by `ORACLE_PRICE_SCALE`.
   * @param params.deviation - How far the quote price is above the oracle price, relative to it, WAD-scaled, rounded up.
   * @param params.max - Largest deviation accepted, WAD-scaled.
   */
  public constructor(params: {
    readonly quotePrice: bigint;
    readonly oraclePrice: bigint;
    readonly deviation: bigint;
    readonly max: bigint;
  }) {
    super(
      `lever quote price "${params.quotePrice}" exceeds the oracle price "${params.oraclePrice}" by "${params.deviation}", above the limit "${params.max}" (WAD). Fetch a new quote, or lever a smaller amount.`,
    );
    this.quotePrice = params.quotePrice;
    this.oraclePrice = params.oraclePrice;
    this.deviation = params.deviation;
    this.max = params.max;
    this.name = 'LeverageOraclePriceDeviationError';
  }

  /** Worst swap price the Lever signs, scaled by `ORACLE_PRICE_SCALE`. */
  public readonly quotePrice: bigint;
  /** Market oracle price at the data block, scaled by `ORACLE_PRICE_SCALE`. */
  public readonly oraclePrice: bigint;
  /** Deviation from the oracle price, WAD-scaled. */
  public readonly deviation: bigint;
  /** Largest deviation accepted, WAD-scaled. */
  public readonly max: bigint;
}

/**
 * Thrown when a Lever, a Delever or a Close with debt is built from leverage data without a usable oracle price: the
 * oracle call reverted or returned zero. Without it the SDK can derive neither the oracle deviation nor `maxLtv` and
 * the worst-fill checks, so it never signs such a swap. A Close without debt refuses with `LeverageCloseWithoutDebtError` first. For an
 * exit, the fallback is a no-swap exit, which needs no price once the debt is repaid.
 *
 * @example
 * ```ts
 * import { LeverageOraclePriceUnavailableError } from "@morpho-org/morpho-sdk";
 * import type { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
 *
 * declare const marketParams: MarketParams;
 * const error = new LeverageOraclePriceUnavailableError({
 *   operation: "delever",
 *   marketId: marketParams.id,
 *   price: undefined,
 * });
 * ```
 */
export class LeverageOraclePriceUnavailableError extends LeverageLimitError {
  /**
   * @param params - Missing price.
   * @param params.operation - Leverage action refused.
   * @param params.marketId - Market whose oracle price is missing.
   * @param params.price - Price the leverage data holds: `undefined` when the oracle call reverted, else zero.
   */
  public constructor(params: {
    readonly operation: LeverageOperation;
    readonly marketId: MarketId;
    readonly price: bigint | undefined;
  }) {
    super(
      `${params.operation} needs the oracle price of market "${params.marketId}", but the leverage data holds "${params.price}". ${params.operation === 'lever' ? 'Read the leverage data again once the oracle answers.' : 'Exit without a swap: repay or supplyCollateral to reduce risk, repayWithdrawCollateral to leave the position.'}`,
    );
    this.operation = params.operation;
    this.marketId = params.marketId;
    this.price = params.price;
    this.name = 'LeverageOraclePriceUnavailableError';
  }

  /** Leverage action refused. */
  public readonly operation: LeverageOperation;
  /** Market whose oracle price is missing. */
  public readonly marketId: MarketId;
  /** Price the leverage data holds: `undefined` when the oracle call reverted, else zero. */
  public readonly price: bigint | undefined;
}

/**
 * Thrown when a Close's quote-based `minLoanOut` floor does not exceed the debt, or is below the debt
 * plus the interest buffer. The debt is never used as the floor.
 *
 * @example
 * ```ts
 * import { LeverageCloseFloorBelowDebtPlusBufferError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageCloseFloorBelowDebtPlusBufferError({ floor: 100n, debt: 100n });
 * ```
 */
export class LeverageCloseFloorBelowDebtPlusBufferError extends LeverageLimitError {
  /**
   * @param params - Floor comparison, in loan-token assets.
   * @param params.floor - Quote-based `minLoanOut`.
   * @param params.debt - Position's debt.
   * @param params.interestBuffer - Interest buffer the floor must also cover.
   */
  public constructor(params: {
    readonly floor: bigint;
    readonly debt: bigint;
    readonly interestBuffer?: bigint;
  }) {
    super(
      `Close output floor "${params.floor}" ${params.interestBuffer === undefined ? `does not exceed debt "${params.debt}"` : `is below debt "${params.debt}" plus the interest buffer "${params.interestBuffer}"`}. Fetch a quote buying exactly the accrued debt plus the interest buffer, from the current leverage data. ${CLOSE_NO_SWAP_EXITS}`,
    );
    this.floor = params.floor;
    this.debt = params.debt;
    this.interestBuffer = params.interestBuffer;
    this.name = 'LeverageCloseFloorBelowDebtPlusBufferError';
  }

  /** Quote-based `minLoanOut`, in loan-token assets. */
  public readonly floor: bigint;
  /** Position's debt, in loan-token assets. */
  public readonly debt: bigint;
  /**
   * Interest buffer the floor must also cover, in loan-token assets (`computeCloseInterestBuffer`).
   * `computeCloseLimits` and `blueClose` always set it.
   */
  public readonly interestBuffer: bigint | undefined;
}

/**
 * Thrown when a keep-collateral Close's exact-output quote buys more than the debt plus the
 * interest buffer. The extra loan token would come back to the user, but selling the collateral
 * for it costs price impact and fees, and gives up the collateral exposure the mode keeps. The
 * required amount moves whenever the leverage data does: a repay, accrued interest or a change in the borrow
 * rate (which scales the buffer) can raise or lower it, and a quote sized for another position usually
 * won't match it. Fetch a new quote for exactly `debt + interestBuffer` from the current leverageData.
 *
 * @example
 * ```ts
 * import { LeverageCloseBuyAboveDebtError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageCloseBuyAboveDebtError({ buyAmount: 70n, debt: 20n, interestBuffer: 1n });
 * ```
 */
export class LeverageCloseBuyAboveDebtError extends LeverageLimitError {
  /**
   * @param params - Buy comparison, in loan-token assets.
   * @param params.buyAmount - Quote's exact-output `buyAmount`.
   * @param params.debt - Position's accrued debt.
   * @param params.interestBuffer - Interest buffer from `computeCloseInterestBuffer`.
   */
  public constructor(params: {
    readonly buyAmount: bigint;
    readonly debt: bigint;
    readonly interestBuffer: bigint;
  }) {
    super(
      `Keep-collateral Close quote buys "${params.buyAmount}" but the debt plus the interest buffer is "${params.debt + params.interestBuffer}". Fetch a quote buying exactly that amount. ${CLOSE_NO_SWAP_EXITS}`,
    );
    this.buyAmount = params.buyAmount;
    this.debt = params.debt;
    this.interestBuffer = params.interestBuffer;
    this.name = 'LeverageCloseBuyAboveDebtError';
  }

  /** Quote's exact-output `buyAmount`, in loan-token assets. */
  public readonly buyAmount: bigint;
  /** Position's accrued debt, in loan-token assets. */
  public readonly debt: bigint;
  /** Interest buffer the quote may add to the debt, in loan-token assets. */
  public readonly interestBuffer: bigint;
}

/**
 * Thrown when a Close targets a position with neither debt nor collateral. The bundle would
 * withdraw zero collateral, which Morpho Blue rejects, so the transaction could only revert.
 *
 * @example
 * ```ts
 * import type { MarketId } from "@morpho-org/blue-sdk";
 * import { LeverageCloseEmptyPositionError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const userAddress: Address;
 * const error = new LeverageCloseEmptyPositionError({
 *   marketId: "0x3b3769cfca57be2eaed03fcc5299c25691b77781a1e124e7a8d520eb9a7eabb5" as MarketId,
 *   user: userAddress,
 * });
 * ```
 */
export class LeverageCloseEmptyPositionError extends LeverageLimitError {
  /**
   * @param params - The empty position.
   * @param params.marketId - Market of the position.
   * @param params.user - Owner of the position.
   */
  public constructor(params: { readonly marketId: MarketId; readonly user: Address }) {
    super(
      `Position of "${params.user}" on market "${params.marketId}" has no debt and no collateral, so there is nothing to close.`,
    );
    this.marketId = params.marketId;
    this.user = params.user;
    this.name = 'LeverageCloseEmptyPositionError';
  }

  /** Market of the position. */
  public readonly marketId: MarketId;
  /** Owner of the position. */
  public readonly user: Address;
}

/**
 * Thrown when a Close targets a position that has collateral but no debt. ZeroExLeverageBundlesV1 still runs the
 * swap on such a position, and 0x AllowanceHolder reverts on the empty swap calldata a Close without debt would
 * sign, so the transaction could only revert. Withdraw the collateral with `market.withdrawCollateral` (`blueWithdrawCollateral`) instead.
 *
 * @see https://github.com/morpho-org/bundles/blob/9fc07a30ec2b490dcde8e2289e4e11351bba9f82/src/leverage/ZeroExLeverageBundlesV1.sol#L180-L188
 * @example
 * ```ts
 * import type { MarketId } from "@morpho-org/blue-sdk";
 * import { LeverageCloseWithoutDebtError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const userAddress: Address;
 * const error = new LeverageCloseWithoutDebtError({
 *   marketId: "0x3b3769cfca57be2eaed03fcc5299c25691b77781a1e124e7a8d520eb9a7eabb5" as MarketId,
 *   user: userAddress,
 *   collateral: 10n ** 18n,
 * });
 * ```
 */
export class LeverageCloseWithoutDebtError extends LeverageLimitError {
  /**
   * @param params - The position without debt.
   * @param params.marketId - Market of the position.
   * @param params.user - Owner of the position.
   * @param params.collateral - Collateral of the position, in collateral-token assets.
   */
  public constructor(params: {
    readonly marketId: MarketId;
    readonly user: Address;
    readonly collateral: bigint;
  }) {
    super(
      `Position of "${params.user}" on market "${params.marketId}" has no debt, so a Close would revert in its 0x swap. Withdraw its "${params.collateral}" collateral with market.withdrawCollateral (blueWithdrawCollateral) instead.`,
    );
    this.marketId = params.marketId;
    this.user = params.user;
    this.collateral = params.collateral;
    this.name = 'LeverageCloseWithoutDebtError';
  }

  /** Market of the position. */
  public readonly marketId: MarketId;
  /** Owner of the position. */
  public readonly user: Address;
  /** Collateral of the position, in collateral-token assets. */
  public readonly collateral: bigint;
}

/**
 * Thrown when a Close's quote-based `maxCollateralIn` cap exceeds the position's collateral.
 *
 * @example
 * ```ts
 * import { LeverageCloseInputExceedsCollateralError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageCloseInputExceedsCollateralError({ cap: 101n, collateral: 100n });
 * ```
 */
export class LeverageCloseInputExceedsCollateralError extends LeverageLimitError {
  /**
   * @param params - Cap comparison, in collateral-token assets.
   * @param params.cap - Quote-based `maxCollateralIn`.
   * @param params.collateral - Position's collateral.
   */
  public constructor(params: { readonly cap: bigint; readonly collateral: bigint }) {
    super(
      `Close input cap "${params.cap}" exceeds position collateral "${params.collateral}". Fetch a quote selling at most the position's collateral. ${CLOSE_NO_SWAP_EXITS}`,
    );
    this.cap = params.cap;
    this.collateral = params.collateral;
    this.name = 'LeverageCloseInputExceedsCollateralError';
  }

  /** Quote-based `maxCollateralIn`, in collateral-token assets. */
  public readonly cap: bigint;
  /** Position's collateral, in collateral-token assets. */
  public readonly collateral: bigint;
}

/**
 * Thrown when leverage is requested on a chain without a registered leverage bundle, or whose
 * AllowanceHolder is not at its Cancun address (excluded by the SDK's chain list, or no code at
 * the data block).
 *
 * @example
 * ```ts
 * import { LeverageUnsupportedChainError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageUnsupportedChainError({ chainId: 56, reason: "noBundle" });
 * ```
 */
export class LeverageUnsupportedChainError extends LeverageLimitError {
  /**
   * @param params - Chain details.
   * @param params.chainId - Chain id requested.
   * @param params.reason - `noBundle` when no leverage bundle is registered; `noAllowanceHolder` when AllowanceHolder is not at its Cancun address on the chain, either because the SDK's chain list excludes the chain or because a code read at the data block found none.
   */
  public constructor(params: {
    readonly chainId: number;
    readonly reason: 'noBundle' | 'noAllowanceHolder';
  }) {
    const detail =
      params.reason === 'noBundle'
        ? 'has no registered leverage bundle'
        : 'has no AllowanceHolder at its Cancun address';
    super(`Chain "${params.chainId}" ${detail}. Offer leverage only on supported chains.`);
    this.chainId = params.chainId;
    this.reason = params.reason;
    this.name = 'LeverageUnsupportedChainError';
  }

  /** Chain id requested. */
  public readonly chainId: number;
  /** Why the chain is unsupported. */
  public readonly reason: 'noBundle' | 'noAllowanceHolder';
}

/**
 * Thrown when a leverage reallocation targets another market than the action's market.
 * The contract checks only the loan token, so the SDK requires the exact market.
 *
 * @example
 * ```ts
 * import { LeverageReallocationMarketMismatchError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 * import type { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
 *
 * declare const vaultAddress: Address;
 * declare const leverMarketParams: MarketParams;
 * declare const reallocationMarketParams: MarketParams;
 * const error = new LeverageReallocationMarketMismatchError({
 *   vault: vaultAddress,
 *   expected: leverMarketParams.id,
 *   actual: reallocationMarketParams.id,
 * });
 * ```
 */
export class LeverageReallocationMarketMismatchError extends LeverageReallocationError {
  /**
   * @param params - Market comparison.
   * @param params.vault - Vault whose reallocation targets the wrong market.
   * @param params.expected - Action's market id.
   * @param params.actual - Market id the reallocation targets.
   */
  public constructor(params: {
    readonly vault: Address;
    readonly expected: MarketId;
    readonly actual: MarketId;
  }) {
    super(
      `Reallocation from vault "${params.vault}" targets market "${params.actual}", expected the action's market "${params.expected}". Reallocate only into the action's market.`,
    );
    this.vault = params.vault;
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'LeverageReallocationMarketMismatchError';
  }

  /** Vault whose reallocation targets the wrong market. */
  public readonly vault: Address;
  /** Action's market id. */
  public readonly expected: MarketId;
  /** Market id the reallocation targets. */
  public readonly actual: MarketId;
}

/**
 * Thrown when a leverage reallocation's route is unavailable at the data block: the vault has no
 * public-allocator flow into the action's market, or the selected idle or source-market leg cannot be
 * pulled. Another source in the same vault may still work.
 *
 * @example
 * ```ts
 * import { LeverageReallocationNoFlowError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 * import type { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
 *
 * declare const vaultAddress: Address;
 * declare const leverMarketParams: MarketParams;
 * const error = new LeverageReallocationNoFlowError({
 *   vault: vaultAddress,
 *   marketId: leverMarketParams.id,
 * });
 * ```
 */
export class LeverageReallocationNoFlowError extends LeverageReallocationError {
  /**
   * @param params - Flow details.
   * @param params.vault - Vault whose selected route is unavailable.
   * @param params.marketId - Action's market id.
   */
  public constructor(params: { readonly vault: Address; readonly marketId: MarketId }) {
    super(
      `Vault "${params.vault}" has no usable public-allocator route into market "${params.marketId}" from the selected source. Choose another source in this vault, or reallocate from another vault.`,
    );
    this.vault = params.vault;
    this.marketId = params.marketId;
    this.name = 'LeverageReallocationNoFlowError';
  }

  /** Vault whose selected route is unavailable. */
  public readonly vault: Address;
  /** Action's market id. */
  public readonly marketId: MarketId;
}

/**
 * Thrown when a leverage reallocation's penalty rate exceeds the SDK's ceiling.
 *
 * @example
 * ```ts
 * import { LeverageReallocationPenaltyAboveLimitError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const vaultAddress: Address;
 * const error = new LeverageReallocationPenaltyAboveLimitError({
 *   vault: vaultAddress,
 *   penalty: 20_000_000_000_000_000n,
 *   max: 10_000_000_000_000_000n,
 * });
 * ```
 */
export class LeverageReallocationPenaltyAboveLimitError extends LeverageReallocationError {
  /**
   * @param params - Penalty comparison, WAD-scaled.
   * @param params.vault - Vault charging the penalty.
   * @param params.penalty - Vault's penalty rate.
   * @param params.max - SDK penalty ceiling.
   */
  public constructor(params: {
    readonly vault: Address;
    readonly penalty: bigint;
    readonly max: bigint;
  }) {
    super(
      `Penalty "${params.penalty}" of vault "${params.vault}" exceeds the SDK ceiling "${params.max}" (WAD). Drop this vault's reallocation.`,
    );
    this.vault = params.vault;
    this.penalty = params.penalty;
    this.max = params.max;
    this.name = 'LeverageReallocationPenaltyAboveLimitError';
  }

  /** Vault charging the penalty. */
  public readonly vault: Address;
  /** Vault's penalty rate, WAD-scaled. */
  public readonly penalty: bigint;
  /** SDK penalty ceiling, WAD-scaled. */
  public readonly max: bigint;
}

/**
 * Thrown when leverage reallocations together move more liquidity than the action's borrow cap
 * (`maxBorrowAssets`).
 *
 * @example
 * ```ts
 * import { LeverageReallocationExceedsBorrowError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageReallocationExceedsBorrowError({
 *   total: 101n,
 *   maxBorrowAssets: 100n,
 * });
 * ```
 */
export class LeverageReallocationExceedsBorrowError extends LeverageReallocationError {
  /**
   * @param params - Liquidity comparison, in loan-token assets.
   * @param params.total - Assets moved by all reallocations.
   * @param params.maxBorrowAssets - Action's signed borrow cap.
   */
  public constructor(params: { readonly total: bigint; readonly maxBorrowAssets: bigint }) {
    super(
      `Reallocations move "${params.total}", more than the borrow cap "${params.maxBorrowAssets}". Reallocate only the liquidity the borrow needs.`,
    );
    this.total = params.total;
    this.maxBorrowAssets = params.maxBorrowAssets;
    this.name = 'LeverageReallocationExceedsBorrowError';
  }

  /** Assets moved by all reallocations. */
  public readonly total: bigint;
  /** Action's signed borrow cap (`maxBorrowAssets`), in loan-token assets. */
  public readonly maxBorrowAssets: bigint;
}

/**
 * Thrown when the market's liquidity at the data block plus the assets the reallocations move
 * into it cannot fund the action's borrow (`maxBorrowAssets`), so the transaction would revert.
 *
 * @example
 * ```ts
 * import { LeverageInsufficientLiquidityError } from "@morpho-org/morpho-sdk";
 *
 * const error = new LeverageInsufficientLiquidityError({
 *   liquidity: 40n,
 *   reallocatedAssets: 50n,
 *   maxBorrowAssets: 100n,
 * });
 * ```
 */
export class LeverageInsufficientLiquidityError extends LeverageLimitError {
  /**
   * @param params - Liquidity comparison, in loan-token assets.
   * @param params.liquidity - Market liquidity at the data block.
   * @param params.reallocatedAssets - Assets moved into the market by all reallocations.
   * @param params.maxBorrowAssets - Action's signed borrow cap.
   */
  public constructor(params: {
    readonly liquidity: bigint;
    readonly reallocatedAssets: bigint;
    readonly maxBorrowAssets: bigint;
  }) {
    super(
      `Market liquidity "${params.liquidity}" plus reallocated assets "${params.reallocatedAssets}" cannot fund the borrow "${params.maxBorrowAssets}". Borrow less or reallocate more liquidity into the market.`,
    );
    this.liquidity = params.liquidity;
    this.reallocatedAssets = params.reallocatedAssets;
    this.maxBorrowAssets = params.maxBorrowAssets;
    this.name = 'LeverageInsufficientLiquidityError';
  }

  /** Market liquidity at the data block, in loan-token assets. */
  public readonly liquidity: bigint;
  /** Assets moved into the market by all reallocations, in loan-token assets. */
  public readonly reallocatedAssets: bigint;
  /** Action's signed borrow cap (`maxBorrowAssets`), in loan-token assets. */
  public readonly maxBorrowAssets: bigint;
}

/**
 * Thrown when a Lever's planned reallocations, replayed in order at the data block, leave a
 * target cap of the market's vault over its cap: a leg trimmed below the amount the planner chose
 * failed the cap check, and the planner's own amounts no longer fit once trimming dropped other
 * legs. Executing the plan would revert.
 *
 * @example
 * ```ts
 * import { LeverageReallocationOutsideCapsError } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const vaultAddress: Address;
 * const error = new LeverageReallocationOutsideCapsError({
 *   vault: vaultAddress,
 *   assets: 100n,
 * });
 * ```
 */
export class LeverageReallocationOutsideCapsError extends LeverageReallocationError {
  /**
   * @param params - Leg that breaks a cap.
   * @param params.vault - Vault the leg reallocates from.
   * @param params.assets - Assets the leg moves, in loan-token assets.
   */
  public constructor(params: { readonly vault: Address; readonly assets: bigint }) {
    super(
      `Reallocating "${params.assets}" from vault "${params.vault}" leaves one of its target caps exceeded. Borrow a different amount or exclude this vault from reallocatableVaults.`,
    );
    this.vault = params.vault;
    this.assets = params.assets;
    this.name = 'LeverageReallocationOutsideCapsError';
  }

  /** Vault the leg reallocates from. */
  public readonly vault: Address;
  /** Assets the leg moves, in loan-token assets. */
  public readonly assets: bigint;
}

/**
 * Thrown when a leverage action's `swapFeePct` is negative or above `LEVERAGE_MAX_SWAP_FEE_PCT`, 10% of the swap
 * input.
 *
 * @example
 * ```ts
 * import { ZeroExSwapFeePctExceededError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExSwapFeePctExceededError({ pct: 2n * 10n ** 17n, max: 10n ** 17n });
 * ```
 */
export class ZeroExSwapFeePctExceededError extends ZeroExQuoteError {
  /**
   * @param params - Fee comparison.
   * @param params.pct - Fee passed as `swapFeePct`, WAD-scaled.
   * @param params.max - Largest fee accepted, WAD-scaled.
   */
  public constructor(params: { readonly pct: bigint; readonly max: bigint }) {
    super(
      `swapFeePct "${params.pct}" is outside the accepted range, from "0" to "${params.max}" (10% of the swap input) inclusive. Pass a fee within that range.`,
    );
    this.pct = params.pct;
    this.max = params.max;
    this.name = 'ZeroExSwapFeePctExceededError';
  }

  /** Fee passed as `swapFeePct`, WAD-scaled. */
  public readonly pct: bigint;
  /** Largest fee accepted, WAD-scaled. */
  public readonly max: bigint;
}

/**
 * Thrown when a leverage action's `swapFeePct` is not a whole number of parts per million, the unit 0x charges in:
 * the fee charged would differ from the fee declared.
 *
 * @example
 * ```ts
 * import { ZeroExSwapFeePrecisionError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExSwapFeePrecisionError(1_500_000_000_001n);
 * ```
 */
export class ZeroExSwapFeePrecisionError extends ZeroExQuoteError {
  /**
   * @param pct - Fee passed as `swapFeePct`, WAD-scaled.
   */
  public constructor(pct: bigint) {
    super(
      `swapFeePct "${pct}" is not a multiple of "1000000000000" (one part per million, WAD-scaled), the smallest step 0x charges. Round the fee to a whole part per million.`,
    );
    this.pct = pct;
    this.name = 'ZeroExSwapFeePrecisionError';
  }

  /** Fee passed as `swapFeePct`, WAD-scaled. */
  public readonly pct: bigint;
}

/**
 * Thrown when a leverage action has a positive `swapFeePct` and no usable `swapFeeRecipient`: none, the zero
 * address, the leverage bundle, the quote's Settler, or a value that is not an address.
 *
 * @example
 * ```ts
 * import { ZeroExSwapFeeRecipientMissingError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExSwapFeeRecipientMissingError(undefined);
 * ```
 */
export class ZeroExSwapFeeRecipientMissingError extends ZeroExQuoteError {
  /**
   * @param recipient - Value passed as `swapFeeRecipient`.
   */
  public constructor(recipient: unknown) {
    super(
      `A positive swapFeePct requires a swapFeeRecipient other than the zero address, the leverage bundle and the Settler, got ${typeof recipient === 'string' ? `"${recipient}"` : `a value of type ${typeof recipient}`}. Provide another recipient or set swapFeePct to zero.`,
    );
    this.recipient = recipient;
    this.name = 'ZeroExSwapFeeRecipientMissingError';
  }

  /** Value passed as `swapFeeRecipient`. */
  public readonly recipient: unknown;
}

/**
 * Thrown when the integrator fee of a 0x quote is not the one the action declares. `field` names what differs:
 * `pct` or `recipient` when the quote was requested with another fee (or with none), `token` when 0x's response
 * reports a fee in another token, `amount` when the reported fee is outside the accepted range (from the calculated
 * floor through one base unit above it), 0x reports no fee when one was requested or a fee when none was requested,
 * the fee list contains several entries or is empty alongside a reported fee, or the two fee copies' amounts
 * differ. The `amount` field also applies when non-null `fees` or `integratorFee` is not an object, non-null
 * `integratorFees` is not an array, or a fee list entry is not an object. The field is `calldata`
 * when the swap calldata does not encode exactly the declared fee: the Settler action after the sell-token pull
 * must transfer the declared share of the sell token to the declared recipient, and no quote without a declared fee
 * may carry one.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteSwapFeeMismatchError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteSwapFeeMismatchError({
 *   field: "pct",
 *   expected: "5000000000000000",
 *   actual: "10000000000000000",
 * });
 * ```
 */
export class ZeroExQuoteSwapFeeMismatchError extends ZeroExQuoteError {
  /**
   * @param params - Fee comparison.
   * @param params.field - Part of the fee that differs.
   * @param params.expected - Value the action declares, as text; `none` without a fee.
   * @param params.actual - Value the quote, the response or the calldata carries, as text; `none` without a fee.
   */
  public constructor(params: {
    readonly field: 'pct' | 'recipient' | 'token' | 'amount' | 'calldata';
    readonly expected: string;
    readonly actual: string;
  }) {
    super(
      `0x quote swap fee ${params.field} "${params.actual}" is not the expected "${params.expected}". Fetch a new quote with the same swapFeePct and swapFeeRecipient the action is built with.`,
    );
    this.field = params.field;
    this.expected = params.expected;
    this.actual = params.actual;
    this.name = 'ZeroExQuoteSwapFeeMismatchError';
  }

  /** Part of the fee that differs. */
  public readonly field: 'pct' | 'recipient' | 'token' | 'amount' | 'calldata';
  /** Value the action declares, as text; `none` without a fee. */
  public readonly expected: string;
  /** Value the quote, the response or the calldata carries, as text; `none` without a fee. */
  public readonly actual: string;
}

/**
 * A Settler `BASIC` or `BASIC_PUSH` transfer of a swap token to a third party matches neither the declared
 * integrator fee nor the single `BASIC` allowed for an expected 0x fee. Recipients encoded inside pool
 * calls are not checked.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteUndeclaredPayoutError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteUndeclaredPayoutError({
 *   token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
 *   recipient: "0x3333333333333333333333333333333333333333",
 *   path: "[1]",
 * });
 * ```
 */
export class ZeroExQuoteUndeclaredPayoutError extends ZeroExQuoteError {
  /**
   * @param params - Payout found.
   * @param params.token - Token the action transfers.
   * @param params.recipient - Account the action pays.
   * @param params.path - Position of the Settler action, such as `[1]` or `[2].candidates[0][3]`.
   * @param params.zeroExFeeReported - Whether an expected 0x fee was supplied. Defaults to `false`.
   */
  public constructor(params: {
    readonly token: Address;
    readonly recipient: Address;
    readonly path: string;
    readonly zeroExFeeReported?: boolean;
  }) {
    super(
      `0x quote Settler action ${params.path} makes an undeclared payout of "${params.token}" to "${params.recipient}". ${
        params.zeroExFeeReported === true
          ? 'The transfer does not match the permitted 0x fee transfer or its expected position. Fetch another quote.'
          : 'Fetch a new quote whose route has no such transfer. If the transfer is a swap fee you intend to pay, fetch the quote again with that fee and declare it.'
      }`,
    );
    this.zeroExFeeReported = params.zeroExFeeReported === true;
    this.token = params.token;
    this.recipient = params.recipient;
    this.path = params.path;
    this.name = 'ZeroExQuoteUndeclaredPayoutError';
  }

  /** Token the action transfers. */
  public readonly token: Address;
  /** Account the action pays. */
  public readonly recipient: Address;
  /** Position of the Settler action. */
  public readonly path: string;
  /** Whether an expected 0x fee was supplied. */
  public readonly zeroExFeeReported: boolean;
}

/**
 * The quote reports a 0x fee, or the caller expects one, that no checked Settler action pays: the fee would be taken
 * somewhere the validator does not read, such as inside a pool call.
 *
 * @example
 * ```ts
 * import { ZeroExQuoteUnpaidZeroExFeeError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExQuoteUnpaidZeroExFeeError({
 *   token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
 *   amount: 215831n,
 * });
 * ```
 */
export class ZeroExQuoteUnpaidZeroExFeeError extends ZeroExQuoteError {
  /**
   * @param params - Reported fee.
   * @param params.token - Token the fee is reported in.
   * @param params.amount - Reported fee, in the token's base units.
   */
  public constructor(params: { readonly token: unknown; readonly amount: bigint }) {
    super(
      `0x quote reports a 0x fee of ${params.amount} that no top-level Settler BASIC transfer pays. Fetch another quote.`,
    );
    this.token = params.token;
    this.amount = params.amount;
    this.name = 'ZeroExQuoteUnpaidZeroExFeeError';
  }

  /** Token the fee is reported in, as the quote or the caller gave it. */
  public readonly token: unknown;
  /** Reported fee, in the token's base units. */
  public readonly amount: bigint;
}
