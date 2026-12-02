import {
  InvalidPositionAccrualStateError as SharedInvalidPositionAccrualStateError,
  InvalidPositionAccrualTimestampError as SharedInvalidPositionAccrualTimestampError,
  InvalidPositionLossFactorError as SharedInvalidPositionLossFactorError,
} from "@morpho-org/morpho-ts";
import type { Address } from "viem";
import type { MempoolPayloadValidationIssue } from "./api/types.js";

/**
 * Thrown when a Midnight offer group violates protocol-level group mechanics.
 *
 * @example
 * ```ts
 * import { InvalidOfferGroupError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidOfferGroupError("All offers in a group must use the same maker.");
 * ```
 */
export class InvalidOfferGroupError extends Error {
  public constructor(reason: string) {
    super(`Invalid Midnight offer group. ${reason}`);
    this.name = "InvalidOfferGroupError";
  }
}

/**
 * Thrown when a tick exceeds the deployed TickLib range.
 *
 * @example
 * ```ts
 * import { TickOutOfRangeError } from "@morpho-org/midnight-sdk";
 *
 * const error = new TickOutOfRangeError(7000n, 6744n);
 * console.log(error.message);
 * ```
 */
export class TickOutOfRangeError extends Error {
  public constructor(tick: bigint, maxTick: bigint) {
    super(`Tick "${tick}" exceeds maximum tick "${maxTick}".`);
    this.name = "TickOutOfRangeError";
  }
}

/**
 * Thrown when a price is above the maximum WAD price accepted by TickLib.
 *
 * @example
 * ```ts
 * import { PriceGreaterThanOneError } from "@morpho-org/midnight-sdk";
 *
 * throw new PriceGreaterThanOneError(2n * 10n ** 18n);
 * ```
 */
export class PriceGreaterThanOneError extends Error {
  public constructor(price: bigint) {
    super(`Price "${price}" is greater than WAD.`);
    this.name = "PriceGreaterThanOneError";
  }
}

/**
 * Thrown when tick spacing is invalid or a tick is not aligned to it.
 *
 * @example
 * ```ts
 * import { InvalidTickSpacingError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidTickSpacingError(5n, 4n);
 * ```
 */
export class InvalidTickSpacingError extends Error {
  public constructor(spacing: bigint);
  public constructor(tick: bigint, spacing: bigint);
  public constructor(tickOrSpacing: bigint, spacing?: bigint) {
    super(
      spacing == null
        ? `Tick spacing "${tickOrSpacing}" is invalid. Use a positive spacing that divides the maximum tick.`
        : `Tick "${tickOrSpacing}" is not aligned to spacing "${spacing}". Use a tick aligned to the market spacing.`,
    );
    this.name = "InvalidTickSpacingError";
  }
}

/**
 * Thrown when a buy offer's settlement fee exceeds its tick price.
 *
 * @example
 * ```ts
 * import { SettlementFeeExceedsPriceError } from "@morpho-org/midnight-sdk";
 *
 * throw new SettlementFeeExceedsPriceError(10n, 9n);
 * ```
 */
export class SettlementFeeExceedsPriceError extends Error {
  public constructor(settlementFee: bigint, price: bigint) {
    super(
      `Settlement fee "${settlementFee}" exceeds offer price "${price}". Use a lower fee or a higher tick.`,
    );
    this.name = "SettlementFeeExceedsPriceError";
  }
}

// Temporary compatibility exception for these shared morpho-ts errors.
/**
 * Thrown when a local position accrual is requested for an impossible timestamp.
 *
 * @deprecated Import `InvalidPositionAccrualTimestampError` from `@morpho-org/morpho-ts`. Removed in the next major.
 */
export const InvalidPositionAccrualTimestampError =
  SharedInvalidPositionAccrualTimestampError;
/** @deprecated Import `InvalidPositionAccrualTimestampError` from `@morpho-org/morpho-ts`. Removed in the next major. */
export type InvalidPositionAccrualTimestampError =
  SharedInvalidPositionAccrualTimestampError;

/**
 * Thrown when a local position accrual sees a market loss factor older than the position.
 *
 * @deprecated Import `InvalidPositionLossFactorError` from `@morpho-org/morpho-ts`. Removed in the next major.
 */
export const InvalidPositionLossFactorError =
  SharedInvalidPositionLossFactorError;
/** @deprecated Import `InvalidPositionLossFactorError` from `@morpho-org/morpho-ts`. Removed in the next major. */
export type InvalidPositionLossFactorError =
  SharedInvalidPositionLossFactorError;

/**
 * Thrown when local position accrual inputs violate Midnight accounting invariants.
 *
 * @deprecated Import `InvalidPositionAccrualStateError` from `@morpho-org/morpho-ts`. Removed in the next major.
 */
export const InvalidPositionAccrualStateError =
  SharedInvalidPositionAccrualStateError;
/** @deprecated Import `InvalidPositionAccrualStateError` from `@morpho-org/morpho-ts`. Removed in the next major. */
export type InvalidPositionAccrualStateError =
  SharedInvalidPositionAccrualStateError;

/**
 * Thrown when a market parameter cannot satisfy Midnight protocol rules.
 *
 * @example
 * ```ts
 * import { InvalidMarketParameterError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidMarketParameterError({
 *   parameter: "collateralParams",
 *   value: 0,
 *   instruction: "Provide at least one collateral.",
 * });
 * ```
 * @param params.parameter - Invalid market parameter name.
 * @param params.value - Invalid market parameter value.
 * @param params.instruction - Optional instruction appended to the error message.
 * @param params.cause - Optional wrapped cause.
 */
export class InvalidMarketParameterError extends Error {
  /** Invalid market parameter name. */
  public readonly parameter: string;

  /** Invalid market parameter value. */
  public readonly value: unknown;

  public constructor(params: {
    readonly parameter: string;
    readonly value: unknown;
    readonly instruction?: string;
    readonly cause?: unknown;
  }) {
    super(
      `Invalid market parameter "${params.parameter}" with value "${String(params.value)}".${params.instruction == null ? "" : ` ${params.instruction}`}`,
      params.cause === undefined ? undefined : { cause: params.cause },
    );
    this.name = "InvalidMarketParameterError";
    this.parameter = params.parameter;
    this.value = params.value;
  }
}

/**
 * Thrown when a Midnight market collateral index is not configured.
 *
 * @example
 * ```ts
 * import { UnknownCollateralIndexError } from "@morpho-org/midnight-sdk";
 *
 * throw new UnknownCollateralIndexError({
 *   market: "0x1111111111111111111111111111111111111111111111111111111111111111",
 *   collateralIndex: 2n,
 * });
 * ```
 * @param params.market - Market id whose collateral list was queried.
 * @param params.collateralIndex - Missing collateral index.
 */
export class UnknownCollateralIndexError extends Error {
  /** Market id whose collateral list was queried. */
  public readonly market: string;

  /** Missing collateral index. */
  public readonly collateralIndex: bigint;

  public constructor(params: {
    readonly market: string;
    readonly collateralIndex: bigint;
  }) {
    super(
      `Midnight market "${params.market}" has no collateral at index "${params.collateralIndex}". Use a configured collateral index.`,
    );
    this.name = "UnknownCollateralIndexError";
    this.market = params.market;
    this.collateralIndex = params.collateralIndex;
  }
}

/**
 * Thrown when an offer builder receives a parameter that cannot satisfy Midnight protocol rules.
 *
 * @example
 * ```ts
 * import { InvalidOfferParameterError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidOfferParameterError({ parameter: "tick", value: 5821n });
 * ```
 * @param params.parameter - Invalid offer parameter name.
 * @param params.value - Invalid offer parameter value.
 * @param params.instruction - Optional instruction appended to the error message.
 * @param params.cause - Optional wrapped cause.
 */
export class InvalidOfferParameterError extends Error {
  /** Invalid offer parameter name. */
  public readonly parameter: string;

  /** Invalid offer parameter value. */
  public readonly value: unknown;

  public constructor(params: {
    readonly parameter: string;
    readonly value: unknown;
    readonly instruction?: string;
    readonly cause?: unknown;
  }) {
    super(
      `Invalid offer parameter "${params.parameter}" with value "${String(params.value)}".${params.instruction == null ? "" : ` ${params.instruction}`}`,
      params.cause === undefined ? undefined : { cause: params.cause },
    );
    this.name = "InvalidOfferParameterError";
    this.parameter = params.parameter;
    this.value = params.value;
  }
}

/**
 * Thrown when Midnight mempool payload bytes cannot be encoded or decoded.
 *
 * @example
 * ```ts
 * import { PayloadDecodeError } from "@morpho-org/midnight-sdk";
 *
 * throw new PayloadDecodeError("payload too short for header");
 * ```
 */
export class PayloadDecodeError extends Error {
  /** Machine-readable decode failure reason without the class message prefix. */
  public readonly reason: string;

  public constructor(reason: string, cause?: Error) {
    super(`Failed to decode payload: ${reason}`, cause ? { cause } : undefined);
    this.name = "PayloadDecodeError";
    this.reason = reason;
  }
}

/**
 * Thrown when a tree height exceeds the ratifier typehash table.
 *
 * @example
 * ```ts
 * import { InvalidTreeHeightError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidTreeHeightError(21);
 * ```
 */
export class InvalidTreeHeightError extends Error {
  public constructor(height: number) {
    super(`Tree height "${height}" is not supported.`);
    this.name = "InvalidTreeHeightError";
  }
}

/**
 * Thrown when a tree cannot be represented by the ratifiers.
 *
 * @example
 * ```ts
 * import { InvalidTreeError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidTreeError("Tree must not be empty.");
 * ```
 */
export class InvalidTreeError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "InvalidTreeError";
  }
}

/**
 * Thrown when a RateRatifierV1 leaf receives a negative rate.
 *
 * @example
 * ```ts
 * import { InvalidRateRatifierV1RateError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidRateRatifierV1RateError(-1n);
 * ```
 */
export class InvalidRateRatifierV1RateError extends Error {
  /** Negative rate that was rejected. */
  public readonly rate: bigint;

  public constructor(rate: bigint) {
    super(`Rate "${rate}" is negative. Use a non-negative WAD-scaled rate.`);
    this.name = "InvalidRateRatifierV1RateError";
    this.rate = rate;
  }
}

/**
 * Thrown when RateRatifierV1 price-bound arithmetic overflows uint256.
 *
 * @example
 * ```ts
 * import { RateRatifierV1BoundOverflowError } from "@morpho-org/midnight-sdk";
 *
 * throw new RateRatifierV1BoundOverflowError(2n ** 255n, 10n);
 * ```
 */
export class RateRatifierV1BoundOverflowError extends Error {
  /** Rate whose bound arithmetic overflowed. */
  public readonly rate: bigint;
  /** Time to maturity used in the overflowing bound. */
  public readonly timeToMaturity: bigint;

  public constructor(rate: bigint, timeToMaturity: bigint) {
    super(
      `Rate bound arithmetic overflows uint256 for rate "${rate}" and timeToMaturity "${timeToMaturity}". Lower the rate or time to maturity.`,
    );
    this.name = "RateRatifierV1BoundOverflowError";
    this.rate = rate;
    this.timeToMaturity = timeToMaturity;
  }
}

/**
 * Thrown when a RateRatifierV1 leaf offer commits a nominal tick below the
 * router's minimum takeable tick.
 *
 * @example
 * ```ts
 * import { InvalidRateRatifierV1TickError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidRateRatifierV1TickError(0n, 3372n);
 * ```
 */
export class InvalidRateRatifierV1TickError extends Error {
  /** Nominal tick that was rejected. */
  public readonly tick: bigint;

  /** Minimum accepted tick. */
  public readonly minTick: bigint;

  public constructor(tick: bigint, minTick: bigint) {
    super(
      `Offer tick "${tick}" is below the minimum "${minTick}" (price >= 0.5 WAD). RateRatifierV1 prices from \`rate\`, but the router still validates the committed tick; set a nominal tick of at least "${minTick}".`,
    );
    this.name = "InvalidRateRatifierV1TickError";
    this.tick = tick;
    this.minTick = minTick;
  }
}

/**
 * Thrown when a RateRatifierV1 time parameter is negative.
 *
 * @example
 * ```ts
 * import { InvalidRateRatifierV1TimeError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidRateRatifierV1TimeError(-1n, "timestamp");
 * ```
 */
export class InvalidRateRatifierV1TimeError extends Error {
  /** Negative time value that was rejected. */
  public readonly value: bigint;

  /** Parameter that carried the negative value. */
  public readonly field: "timeToMaturity" | "timestamp";

  public constructor(value: bigint, field: "timeToMaturity" | "timestamp") {
    super(
      `${field} "${value}" is negative. Use a non-negative number of seconds.`,
    );
    this.name = "InvalidRateRatifierV1TimeError";
    this.value = value;
    this.field = field;
  }
}

/**
 * Thrown when a V1 ratifier address is the zero address.
 *
 * @example
 * ```ts
 * import { InvalidRatifierV1AddressError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidRatifierV1AddressError(
 *   "0x0000000000000000000000000000000000000000",
 * );
 * ```
 */
export class InvalidRatifierV1AddressError extends Error {
  /** Zero ratifier address that was rejected. */
  public readonly ratifier: Address;

  public constructor(ratifier: Address) {
    super(
      `Ratifier address "${ratifier}" is the zero address. Use a deployed PriceRatifierV1 or RateRatifierV1 address.`,
    );
    this.name = "InvalidRatifierV1AddressError";
    this.ratifier = ratifier;
  }
}

/**
 * Thrown when a taker is not the allowed taker of a V1 ratifier leaf.
 *
 * @example
 * ```ts
 * import { RatifierV1TakerNotAllowedError } from "@morpho-org/midnight-sdk";
 *
 * throw new RatifierV1TakerNotAllowedError({
 *   taker: "0x0000000000000000000000000000000000000001",
 *   allowedTaker: "0x0000000000000000000000000000000000000002",
 * });
 * ```
 */
export class RatifierV1TakerNotAllowedError extends Error {
  /** Taker that attempted to take the offer. */
  public readonly taker: Address;

  /** Taker allowed by the ratified leaf. */
  public readonly allowedTaker: Address;

  public constructor(params: {
    readonly taker: Address;
    readonly allowedTaker: Address;
  }) {
    super(
      `Taker "${params.taker}" is not the allowed taker "${params.allowedTaker}". Use the allowed taker or an offer without a taker restriction.`,
    );
    this.name = "RatifierV1TakerNotAllowedError";
    this.taker = params.taker;
    this.allowedTaker = params.allowedTaker;
  }
}

/**
 * Thrown when a viem client's chain id does not match the chain id required by a signing flow.
 *
 * @example
 * ```ts
 * import { ChainIdMismatchError } from "@morpho-org/midnight-sdk";
 *
 * throw new ChainIdMismatchError(1, 8453n);
 * ```
 */
export class ChainIdMismatchError extends Error {
  /** Chain id reported by the viem client, when configured. */
  public readonly clientChainId: number | undefined;

  /** Chain id required by the data being signed. */
  public readonly expectedChainId: bigint;

  public constructor(
    clientChainId: number | undefined,
    expectedChainId: bigint,
  ) {
    super(
      `Client chain id "${clientChainId}" does not match expected chain id "${expectedChainId}". Switch the viem client to the offer market chain before signing.`,
    );
    this.name = "ChainIdMismatchError";
    this.clientChainId = clientChainId;
    this.expectedChainId = expectedChainId;
  }
}

/**
 * Thrown when the Midnight API rejects a tree during mempool policy validation.
 *
 * @example
 * ```ts
 * import { MidnightMempoolValidationError } from "@morpho-org/midnight-sdk";
 *
 * throw new MidnightMempoolValidationError([{ rule: "tick_spacing" }]);
 * ```
 */
export class MidnightMempoolValidationError extends Error {
  /** Validation issues returned by the Midnight API. */
  public readonly issues: readonly MempoolPayloadValidationIssue[];

  public constructor(issues: readonly MempoolPayloadValidationIssue[]) {
    super(
      `Midnight mempool validation failed with "${issues.length}" issue${issues.length === 1 ? "" : "s"}. Adjust the offer parameters and try again.`,
    );
    this.name = "MidnightMempoolValidationError";
    this.issues = issues;
  }
}

/**
 * Thrown when a typed-data signature does not recover to the expected signer.
 *
 * @example
 * ```ts
 * import { InvalidTypedDataSignatureError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidTypedDataSignatureError(
 *   "0x0000000000000000000000000000000000000001",
 * );
 * ```
 */
export class InvalidTypedDataSignatureError extends Error {
  /** Signer address the signature was expected to recover. */
  public readonly signer: Address;

  public constructor(signer: Address, cause?: unknown) {
    super(
      `Typed-data signature does not recover to signer "${signer}". Check the wallet account or signing transport.`,
      cause === undefined ? undefined : { cause },
    );
    this.name = "InvalidTypedDataSignatureError";
    this.signer = signer;
  }
}

/**
 * Thrown when an Ecrecover signature cannot be parsed or recovered.
 *
 * @example
 * ```ts
 * import { InvalidEcrecoverSignatureError } from "@morpho-org/midnight-sdk";
 *
 * const error = new InvalidEcrecoverSignatureError(new TypeError("Invalid recovery input"));
 * console.log(error.cause);
 * ```
 */
export class InvalidEcrecoverSignatureError extends Error {
  public constructor(cause: unknown) {
    super(
      "Ecrecover signature is malformed. Provide a valid ECDSA signature and try again.",
      { cause },
    );
    this.name = "InvalidEcrecoverSignatureError";
  }
}

/**
 * Thrown when decoded Ecrecover ratifier data contains a non-canonical signature `v` value.
 *
 * @example
 * ```ts
 * import { InvalidEcrecoverSignatureVError } from "@morpho-org/midnight-sdk";
 *
 * throw new InvalidEcrecoverSignatureVError(29);
 * ```
 */
export class InvalidEcrecoverSignatureVError extends Error {
  /** Invalid ECDSA recovery id. */
  public readonly v: number;

  public constructor(v: number) {
    super(
      `Ecrecover signature v "${v}" is invalid. Use canonical Ethereum v 27 or 28.`,
    );
    this.name = "InvalidEcrecoverSignatureVError";
    this.v = v;
  }
}

/**
 * Thrown when the Midnight API returns a non-2xx response.
 *
 * @example
 * ```ts
 * import { MidnightApiError } from "@morpho-org/midnight-sdk/api";
 *
 * throw new MidnightApiError({
 *   status: 400,
 *   code: "BAD_REQUEST",
 *   message: "Limit must be greater than 0.",
 *   details: [{ field: "limit", issue: "Limit must be greater than 0." }],
 *   requestId: "req-123",
 * });
 * ```
 */
export class MidnightApiError extends Error {
  /** HTTP response status from the API. */
  public readonly status: number;
  /** API error code, when the response body includes one. */
  public readonly code?: string;
  /** API error details, when the response body includes them. */
  public readonly details?: unknown;
  /** API request id, when the response body includes one. */
  public readonly requestId?: string;

  public constructor(params: {
    readonly status: number;
    readonly code?: string;
    readonly message?: string;
    readonly details?: unknown;
    readonly requestId?: string;
    readonly cause?: unknown;
  }) {
    super(
      params.message ??
        `Midnight API request failed with HTTP status "${params.status}".`,
      params.cause === undefined ? undefined : { cause: params.cause },
    );
    this.name = "MidnightApiError";
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
  }
}

/**
 * Thrown when the Midnight API returns a malformed successful response.
 *
 * @example
 * ```ts
 * import { InvalidMidnightApiResponseError } from "@morpho-org/midnight-sdk/api";
 *
 * throw new InvalidMidnightApiResponseError("API response is missing data.");
 * ```
 */
export class InvalidMidnightApiResponseError extends Error {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "InvalidMidnightApiResponseError";
  }
}

/**
 * Thrown when a Midnight API quote request does not target exactly one positive amount in `units` or `assets`.
 *
 * @example
 * ```ts
 * import { InvalidMidnightApiQuoteTargetError } from "@morpho-org/midnight-sdk/api";
 *
 * throw new InvalidMidnightApiQuoteTargetError();
 * ```
 */
export class InvalidMidnightApiQuoteTargetError extends Error {
  public constructor(options?: ErrorOptions) {
    super(
      "Midnight API quote requires exactly one of `units` or `assets`. Provide a single positive target amount.",
      options,
    );
    this.name = "InvalidMidnightApiQuoteTargetError";
  }
}
