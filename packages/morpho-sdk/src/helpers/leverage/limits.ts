import {
  type AccrualPosition,
  MarketUtils,
  MathLib,
  ORACLE_PRICE_SCALE,
} from '@morpho-org/blue-sdk';

import {
  InputExceedsMaxError,
  InvalidBigIntInputError,
  InvalidLeverageOperationError,
  LeverageCloseFloorBelowDebtPlusBufferError,
  LeverageCloseInputExceedsCollateralError,
  LeverageOraclePriceDeviationError,
  LeverageOraclePriceUnavailableError,
  LeverageSlippageAboveLimitError,
  LeverageWorstFillLtvError,
  NegativeInputError,
  NonPositiveInputError,
  RepayExceedsDebtError,
  RepaySharesExceedDebtError,
  WithdrawExceedsCollateralError,
  ZeroExQuoteMinBuyAmountBelowSlippageError,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTypeMismatchError,
} from '../../types/index.js';
import {
  LEVERAGE_CLOSE_INTEREST_BUFFER_FACTOR,
  LEVERAGE_DEADLINE_WINDOW,
  LEVERAGE_DELEVER_MAX_LTV_MARGIN,
  LEVERAGE_MAX_EXECUTION_LOSS,
  LEVERAGE_MAX_ORACLE_DEVIATION,
} from '../constant.js';
import { getExecutionMaxLtv, getSafeLtv } from '../ltv.js';
import { validateDeadline, validateUint256Field } from '../validate.js';
import { readZeroExQuoteMode, toZeroExSlippagePpm, ZERO_EX_SLIPPAGE_PPM } from '../zeroExQuote.js';

/** Leverage action whose limits are computed. */
export type LeverageOperation = keyof typeof LEVERAGE_MAX_EXECUTION_LOSS;

/**
 * Amounts of a 0x allowance-holder quote that the leverage limits read, in each token's smallest
 * unit; a 0x quote of the same mode satisfies it. `exactInput` quotes (Delever)
 * sell exactly `sellAmount` for an expected `buyAmount`, before slippage, and at least `minBuyAmount` after it. `exactOutput` quotes
 * (Lever, Close, and a Delever sized by its repay) buy exactly `buyAmount` and spend at most `maxSellAmount`, which
 * already includes the slippage the caller passed to 0x: the Settler pulls that whole amount and
 * refunds the rest, so it is the swap's input cap as is. These amounts carry no slippage of their
 * own, so the limits cannot tell a quote fetched with another tolerance: pass amounts from a quote
 * fetched with the same `slippage`. The leverage builders check that on the full quote and throw
 * `LeverageQuoteSlippageMismatchError`.
 */
export type LeverageQuoteAmounts =
  | {
      readonly mode: 'exactInput';
      readonly sellAmount: bigint;
      readonly buyAmount: bigint;
      readonly minBuyAmount: bigint;
    }
  | {
      readonly mode: 'exactOutput';
      readonly maxSellAmount: bigint;
      readonly buyAmount: bigint;
    };

/**
 * One-block state the leverage limits read: the block timestamp, the user's position on the
 * action's market as stored at that block, not accrued to its timestamp, with the market's own oracle price
 * when it could be read (it may be absent), and the market's per-second
 * borrow rate at that block (WAD-scaled). Read all three at the same block:
 * `MorphoBlue.getLeverageData` returns a `BlueLeverageData`, which extends this type, or build
 * it as below.
 *
 * @example
 * ```ts
 * import { fetchAccrualPosition } from "@morpho-org/blue-sdk-viem";
 * import type { LeverageLimitsData } from "@morpho-org/morpho-sdk";
 * import type { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
 * import { createPublicClient, http, type Address } from "viem";
 * import { base } from "viem/chains";
 *
 * declare const userAddress: Address;
 * declare const wethUsdcMarketParams: MarketParams;
 * // The funded WETH/USDC position every leverage limits example reads: `userAddress` holds 30 WETH of
 * // collateral against 60,060 USDC of debt on the WETH/USDC market, at block timestamp 1_700_000_000n,
 * // and the market oracle reads 3,000 USDC per WETH.
 * const client = createPublicClient({ chain: base, transport: http() });
 * const block = await client.getBlock();
 * const fetched = await fetchAccrualPosition(
 *   userAddress,
 *   wethUsdcMarketParams.id,
 *   client,
 *   { blockNumber: block.number },
 * );
 * // Pass the position as stored, as `getLeverageData` does: the limits accrue it once from the market's last
 * // update, as Blue does. The borrow rate is read from a copy accrued to the block.
 * const leverageData: LeverageLimitsData = {
 *   block: { timestamp: block.timestamp },
 *   position: fetched,
 *   borrowRate: fetched.market
 *     .accrueInterest(block.timestamp)
 *     .getEndBorrowRate(block.timestamp),
 * };
 * ```
 */
export interface LeverageLimitsData {
  readonly block: { readonly timestamp: bigint };
  readonly position: AccrualPosition;
  readonly borrowRate: bigint;
}

/** Caller inputs shared by every leverage action. */
export interface LeverageLimitsInput {
  readonly quote: LeverageQuoteAmounts;
  readonly slippage: bigint;
  readonly leverageData: LeverageLimitsData;
}

/** Caller inputs of {@link computeLeverLimits}. */
export interface LeverLimitsParams extends LeverageLimitsInput {
  readonly intent: {
    readonly collateralAssets: bigint;
    readonly loanAssets: bigint;
  };
  readonly penaltyAssets: bigint;
}

/** Caller inputs of {@link computeDeleverLimits}: the quote's `sellAmount` is the collateral sold. */
export type DeleverLimitsParams = LeverageLimitsInput;

/** Caller inputs of {@link computeCloseLimits}: an exact-output quote buys the debt plus its interest buffer. */
export type CloseLimitsParams = LeverageLimitsInput;

/** Signed limits of a `zeroExLeverageBundlesV1Lever` call. */
export interface LeverLimits {
  readonly minCollateralToBuy: bigint;
  readonly maxBorrowAssets: bigint;
  readonly maxSwapIn: bigint;
  readonly penaltyAssets: bigint;
  readonly maxLtv: bigint;
  readonly deadline: bigint;
  /** Worst price against the oracle, from {@link computeLeverageOracleDeviation}; at most 15% above it. */
  readonly oracleDeviation: LeverageOracleDeviation;
}

/** Signed limits of a `zeroExLeverageBundlesV1Delever` call. */
export interface DeleverLimits {
  readonly maxCollateralToSell: bigint;
  readonly minRepayAssets: bigint;
  readonly maxLtv: bigint;
  readonly deadline: bigint;
  /** Worst fill against the oracle, from {@link computeLeverageOracleDeviation}; reported, never refused. */
  readonly oracleDeviation: LeverageOracleDeviation;
}

/** Signed limits of a `zeroExLeverageBundlesV1Close` call. */
export interface CloseLimits {
  readonly maxCollateralIn: bigint;
  readonly minLoanOut: bigint;
  readonly deadline: bigint;
  /** Worst fill against the oracle, from {@link computeLeverageOracleDeviation}; reported, never refused. */
  readonly oracleDeviation: LeverageOracleDeviation;
}

/** A leverage action's worst signed price against the market oracle, from {@link computeLeverageOracleDeviation}. */
export interface LeverageOracleDeviation {
  /** Worst price the action signs, loan-token units per collateral-token unit scaled by `ORACLE_PRICE_SCALE`, rounded down. */
  readonly worstPrice: bigint;
  /** Market oracle price at the data block, scaled by `ORACLE_PRICE_SCALE`. */
  readonly oraclePrice: bigint;
  /** Deviation from the oracle price, WAD-scaled, positive when it costs the user, rounded up. */
  readonly deviation: bigint;
}

/**
 * Oracle deviation a Lever, Delever or Close reports in its action metadata: `"measured"` with the worst price, the
 * oracle price and the deviation. Every one of them swaps, so every one measures it: a Close without debt refuses
 * with `LeverageCloseWithoutDebtError`.
 */
export type LeverageActionOracleDeviation = {
  readonly status: 'measured';
} & LeverageOracleDeviation;

const quoteSellCap = (quote: LeverageQuoteAmounts) =>
  quote.mode === 'exactOutput' ? quote.maxSellAmount : quote.sellAmount;

// A JavaScript caller can pass any type; refuse a non-bigint before any bigint arithmetic.
function assertBigInt(field: string, value: unknown): asserts value is bigint {
  if (typeof value !== 'bigint') {
    throw new InvalidBigIntInputError(field, value);
  }
}

const valueDown = (collateral: bigint, price: bigint) =>
  MathLib.mulDivDown(collateral, price, ORACLE_PRICE_SCALE);

const ltvOf = (borrowed: bigint, collateralValue: bigint) =>
  collateralValue === 0n ? MathLib.MAX_UINT_256 : MathLib.wDivUp(borrowed, collateralValue);

/**
 * Returns the deadline of a leverage action: the data block's timestamp plus
 * `LEVERAGE_DEADLINE_WINDOW` (1 hour). The caller cannot set it. It is the `deadline` to pass to
 * `fetchZeroExQuote` and `validateZeroExQuote`, so the quote's Settler permit carries the deadline the action signs.
 *
 * @param leverageData - One-block leverage data.
 * @returns Deadline in Unix seconds.
 * @throws {InvalidBigIntInputError} when the data block timestamp is not a bigint.
 * @throws {NonPositiveInputError} when the deadline is zero or negative.
 * @throws {InputExceedsMaxError} when the deadline exceeds `uint256`.
 * @example
 * ```ts
 * import { leverageDeadline, type LeverageLimitsData } from "@morpho-org/morpho-sdk";
 *
 * // `leverageData`: the funded WETH/USDC position of the `LeverageLimitsData` example.
 * declare const leverageData: LeverageLimitsData;
 * const deadline = leverageDeadline(leverageData);
 * // leverageData.block.timestamp === 1_700_000_000n
 * // deadline === 1_700_003_600n
 * ```
 */
export const leverageDeadline = (leverageData: LeverageLimitsData): bigint => {
  // A hand-built leverage data can carry a string timestamp, which `+` would concatenate.
  assertBigInt('leverageData.block.timestamp', leverageData.block.timestamp);
  const deadline = leverageData.block.timestamp + LEVERAGE_DEADLINE_WINDOW;
  validateDeadline(deadline);
  return deadline;
};

/**
 * Validates the caller inputs shared by every leverage action and returns the position accrued to
 * the data block. Slippage must be between zero and the action's
 * `LEVERAGE_MAX_EXECUTION_LOSS`, and the quote must fix the side the action requires with positive
 * amounts: exact output for Lever and Close, either side for Delever.
 *
 * @param params - Shared leverage inputs.
 * @param params.operation - Leverage action.
 * @param params.quote - Quote amounts.
 * @param params.slippage - Caller slippage, WAD-scaled.
 * @param params.leverageData - One-block leverage data.
 * @returns The leverage data position accrued to the data block's timestamp.
 * @throws {InvalidBigIntInputError} when `slippage`, `quote.buyAmount`, the quote's sell amount
 *   (`sellAmount`, or `maxSellAmount` for exact output), an exact-input quote's `minBuyAmount` or the data
 *   block timestamp is missing or not a bigint.
 * @throws {InvalidLeverageOperationError} when `operation` is missing or not `lever`, `delever` or `close`.
 * @throws {NegativeInputError} when `slippage` is negative.
 * @throws {LeverageSlippageAboveLimitError} when `slippage` exceeds the action's limit.
 * @throws {NonPositiveInputError} when the quote's sell amount or `buyAmount` is not positive.
 * @throws {ZeroExQuoteMinBuyAmountBelowSlippageError} when an exact-input quote's `minBuyAmount` is zero or below
 *   `buyAmount × (1 − slippage)`, the slippage rounded down to whole parts per million.
 * @throws {ZeroExQuoteRequiredError} when the quote is missing.
 * @throws {ZeroExQuoteInvalidModeError} when the quote mode is unrecognized.
 * @throws {ZeroExQuoteTypeMismatchError} when a Lever or Close receives an exact-input quote.
 * @throws {UnsupportedMarketIrmError} when accruing the position's debt needs an unsupported IRM.
 * @throws {BlueErrors.TotalOverflow} when accruing the market's interest overflows.
 * @example
 * ```ts
 * import { validateLeverageInputs, type LeverageLimitsData } from "@morpho-org/morpho-sdk";
 *
 * // `leverageData`: the funded WETH/USDC position of the `LeverageLimitsData` example.
 * declare const leverageData: LeverageLimitsData;
 * const accrued = validateLeverageInputs({
 *   operation: "delever",
 *   quote: {
 *     mode: "exactInput",
 *     sellAmount: 10n ** 19n,
 *     buyAmount: 29_970_000_000n,
 *     minBuyAmount: 29_820_150_000n,
 *   },
 *   slippage: 5_000_000_000_000_000n,
 *   leverageData,
 * });
 * ```
 */
export const validateLeverageInputs = (
  params: LeverageLimitsInput & {
    readonly operation: LeverageOperation;
  },
): AccrualPosition => {
  const { operation, quote, slippage, leverageData } = params;
  // A JavaScript caller can pass numbers or omit fields; refuse them before any bigint arithmetic.
  assertBigInt('slippage', slippage);
  assertBigInt('leverageData.block.timestamp', leverageData.block.timestamp);
  if (typeof operation !== 'string' || !Object.hasOwn(LEVERAGE_MAX_EXECUTION_LOSS, operation)) {
    throw new InvalidLeverageOperationError('operation', operation);
  }
  if (quote == null) {
    throw new ZeroExQuoteRequiredError({ operation });
  }
  if (slippage < 0n) {
    throw new NegativeInputError('slippage', slippage);
  }
  const max = LEVERAGE_MAX_EXECUTION_LOSS[operation];
  if (slippage > max) {
    throw new LeverageSlippageAboveLimitError({ operation, slippage, max });
  }
  const mode = readZeroExQuoteMode(quote.mode);
  if (operation !== 'delever' && mode !== 'exactOutput') {
    throw new ZeroExQuoteTypeMismatchError({
      expected: 'exactOutput',
      actual: mode,
    });
  }
  const sellCapField = quote.mode === 'exactOutput' ? 'quote.maxSellAmount' : 'quote.sellAmount';
  const sellCap = quoteSellCap(quote);
  assertBigInt(sellCapField, sellCap);
  assertBigInt('quote.buyAmount', quote.buyAmount);
  if (sellCap <= 0n) {
    throw new NonPositiveInputError(sellCapField, sellCap);
  }
  if (quote.buyAmount <= 0n) {
    throw new NonPositiveInputError('quote.buyAmount', quote.buyAmount);
  }
  if (quote.mode === 'exactInput') {
    assertBigInt('quote.minBuyAmount', quote.minBuyAmount);
    // 0x rounds its floor down from the whole-ppm slippage it was sent, so the same bound accepts its quotes.
    const slippageFloor = MathLib.mulDivDown(
      quote.buyAmount,
      ZERO_EX_SLIPPAGE_PPM - toZeroExSlippagePpm(slippage),
      ZERO_EX_SLIPPAGE_PPM,
    );
    if (quote.minBuyAmount <= 0n || quote.minBuyAmount < slippageFloor) {
      throw new ZeroExQuoteMinBuyAmountBelowSlippageError({
        buyAmount: quote.buyAmount,
        minBuyAmount: quote.minBuyAmount,
        slippage,
        slippageFloor,
      });
    }
  }
  return leverageData.position.accrueInterest(leverageData.block.timestamp);
};

const marketPrice = (position: AccrualPosition, operation: LeverageOperation) => {
  const { price } = position.market;
  // A hand-built position can carry a string price, which `<= 0n` lets through and bigint arithmetic rejects.
  if (price != null && typeof price !== 'bigint') {
    throw new InvalidBigIntInputError('leverageData.position.market.price', price);
  }
  if (price == null || price <= 0n) {
    throw new LeverageOraclePriceUnavailableError({
      operation,
      marketId: position.marketId,
      price: price ?? undefined,
    });
  }
  return price;
};

/** Inputs of {@link computeLeverageOracleDeviation}: a leverage action's signed swap bounds and the oracle price. */
export type LeverageOracleDeviationParams = { readonly oraclePrice: bigint } & (
  | {
      readonly operation: 'lever';
      readonly limits: Pick<LeverLimits, 'maxSwapIn' | 'minCollateralToBuy'>;
    }
  | {
      readonly operation: 'delever';
      readonly limits: Pick<DeleverLimits, 'maxCollateralToSell' | 'minRepayAssets'>;
    }
  | {
      readonly operation: 'close';
      readonly limits: Pick<CloseLimits, 'maxCollateralIn' | 'minLoanOut'>;
    }
);

/**
 * Computes how far a leverage action's worst signed execution price is from the market's oracle price, relative to
 * the oracle value of the collateral traded, WAD-scaled and signed so that a positive value costs the user.
 *
 * - Lever buys `minCollateralToBuy` for at most `maxSwapIn`: `(maxSwapIn × SCALE − minCollateralToBuy × price) /
 *   (minCollateralToBuy × price)`, positive when it pays more than the oracle value.
 * - Delever sells `maxCollateralToSell` for at least `minRepayAssets`, and Close sells at most `maxCollateralIn` for at
 *   least `minLoanOut`: `(collateral × price − loan × SCALE) / (collateral × price)`, positive when the worst fill
 *   returns less than the oracle value.
 *
 * `SCALE` is `ORACLE_PRICE_SCALE` (1e36): a Morpho oracle price is loan-token units per collateral-token unit, so
 * token decimals need no adjustment. The result is rounded up (towards the unfavourable side), so for any whole WAD
 * bound `max`, `deviation > max` exactly when the unrounded deviation exceeds it. Pure: reads nothing on chain.
 * Lever refuses a deviation above `LEVERAGE_MAX_ORACLE_DEVIATION` (15%); Delever and Close return it in their
 * limits and never refuse on it, so an app can warn or ask for confirmation at its own thresholds.
 *
 * @param params - The action, its signed swap bounds and the oracle price.
 * @param params.operation - `"lever"`, `"delever"` or `"close"`.
 * @param params.limits - Signed swap bounds, such as the action's limits or its `action.args`.
 * @param params.oraclePrice - Market oracle price, scaled by `ORACLE_PRICE_SCALE`.
 * @returns The worst price (rounded down), the oracle price and the deviation, WAD-scaled and rounded up:
 *   `150_000_000_000_000_000n` is 15% worse than the oracle, a negative value better.
 * @throws {InvalidBigIntInputError} when `oraclePrice` or a bound is missing or not a bigint.
 * @throws {NonPositiveInputError} when `oraclePrice` or the collateral bound is not positive.
 * @throws {NegativeInputError} when the loan-token bound is negative.
 * @throws {InvalidLeverageOperationError} when `operation` is not `lever`, `delever` or `close`.
 * @example
 * ```ts
 * import { computeLeverageOracleDeviation } from "@morpho-org/morpho-sdk";
 *
 * // Selling 10 WETH (18 decimals) for at least 27,000 USDC (6 decimals) with the oracle at 3,000 USDC per WETH.
 * const { deviation } = computeLeverageOracleDeviation({
 *   operation: "delever",
 *   limits: { maxCollateralToSell: 10n * 10n ** 18n, minRepayAssets: 27_000n * 10n ** 6n },
 *   oraclePrice: 3_000n * 10n ** 24n,
 * });
 * // deviation === 100_000_000_000_000_000n: the worst fill is 10% below the oracle value
 * ```
 */
export const computeLeverageOracleDeviation = (
  params: LeverageOracleDeviationParams,
): LeverageOracleDeviation => {
  const { oraclePrice } = params;
  // A JavaScript caller can pass any tag; refuse it with a typed error.
  const operation: unknown = params.operation;
  const [collateralField, loanField, buysCollateral] = (() => {
    switch (operation) {
      case 'lever':
        return ['minCollateralToBuy', 'maxSwapIn', true] as const;
      case 'delever':
        return ['maxCollateralToSell', 'minRepayAssets', false] as const;
      case 'close':
        return ['maxCollateralIn', 'minLoanOut', false] as const;
      default:
        throw new InvalidLeverageOperationError('operation', operation);
    }
  })();
  const limits = (params.limits ?? {}) as Readonly<Record<string, unknown>>;
  const collateral = limits[collateralField];
  const loan = limits[loanField];
  assertBigInt('oraclePrice', oraclePrice);
  assertBigInt(`limits.${collateralField}`, collateral);
  assertBigInt(`limits.${loanField}`, loan);
  if (oraclePrice <= 0n) {
    throw new NonPositiveInputError('oraclePrice', oraclePrice);
  }
  if (collateral <= 0n) {
    throw new NonPositiveInputError(`limits.${collateralField}`, collateral);
  }
  if (loan < 0n) {
    throw new NegativeInputError(`limits.${loanField}`, loan);
  }
  const oracleValue = collateral * oraclePrice;
  const quoteValue = loan * ORACLE_PRICE_SCALE;
  const excess = buysCollateral ? quoteValue - oracleValue : oracleValue - quoteValue;
  return {
    worstPrice: MathLib.mulDivDown(loan, ORACLE_PRICE_SCALE, collateral),
    oraclePrice,
    deviation:
      excess >= 0n
        ? MathLib.mulDivUp(excess, MathLib.WAD, oracleValue)
        : -MathLib.mulDivDown(-excess, MathLib.WAD, oracleValue),
  };
};

// Only a price above the oracle costs the user; a price below it is never refused. Rounded up, so exactly 15% passes.
const validateLeverOraclePrice = (params: {
  readonly maxSwapIn: bigint;
  readonly minCollateralToBuy: bigint;
  readonly price: bigint;
}) => {
  const result = computeLeverageOracleDeviation({
    operation: 'lever',
    limits: params,
    oraclePrice: params.price,
  });
  if (result.deviation <= LEVERAGE_MAX_ORACLE_DEVIATION) {
    return result;
  }
  throw new LeverageOraclePriceDeviationError({
    quotePrice: result.worstPrice,
    oraclePrice: result.oraclePrice,
    deviation: result.deviation,
    max: LEVERAGE_MAX_ORACLE_DEVIATION,
  });
};

const validateWorstFillLtv = (params: {
  readonly operation: Exclude<LeverageOperation, 'close'>;
  readonly check: 'maxLtv' | 'health';
  readonly borrowed: bigint;
  readonly collateral: bigint;
  readonly price: bigint;
  readonly maxLtv: bigint;
}) => {
  const collateralValue = valueDown(params.collateral, params.price);
  if (params.borrowed <= MathLib.wMulDown(collateralValue, params.maxLtv)) {
    return;
  }
  throw new LeverageWorstFillLtvError({
    operation: params.operation,
    check: params.check,
    ltv: ltvOf(params.borrowed, collateralValue),
    maxLtv: params.maxLtv,
  });
};

/**
 * Computes the signed limits of a Lever from an exact-output 0x quote.
 *
 * - `minCollateralToBuy` is the quote's `buyAmount`; the swap input cap `maxSwapIn` is the quote's
 *   `maxSellAmount`, which already carries the caller's slippage: the bundle approves exactly
 *   `maxSwapIn` and the Settler pulls the whole `maxSellAmount` before refunding, so a smaller cap
 *   would revert. No oracle enters a bound.
 * - The worst swap price, `maxSwapIn` per `minCollateralToBuy` scaled by `ORACLE_PRICE_SCALE`, must be at most
 *   `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the market's oracle price at the data block; exactly 15% is
 *   accepted, and a price below the oracle, which favours the user, is never refused. The comparison is exact (cross-multiplied, no rounding). It refuses the Lever and changes no
 *   signed bound. The price is the data block's; until the deadline only the signed `maxLtv` and Blue's health
 *   check guard execution. The deviation compares `maxSwapIn` alone: reallocation penalties
 *   (`penaltyAssets`, at most 1% each) are paid on top.
 * - `maxBorrowAssets = maxSwapIn + penaltyAssets − loanAssets`, so the contract's swap cap
 *   `loanAssets + maxBorrowAssets − penaltyAssets` equals the quote cap.
 * - The worst fill is the full `maxBorrowAssets` borrowed with exactly `minCollateralToBuy` received, with the debt
 *   accrued to the deadline, which is also the state Blue's health check sees mid-flow, before any surplus repays
 *   debt. It is checked with the contract's rounding (debt rounded up against collateral value, the bound rounded
 *   down), first against the LLTV (Blue's health check, `check: "health"`, also when the cap fails too, because the
 *   contract hits that check first), then against the safe cap `getSafeLtv(lltv)` (`check: "maxLtv"`).
 * - `maxLtv` is `getExecutionMaxLtv` of the worst fill's LTV under that cap, never `type(uint256).max`: the Lever
 *   passes the bundle's `maxLtv` check as long as the oracle drops by at most `DEFAULT_EXECUTION_LTV_BUFFER` (1%)
 *   while the worst fill stays under about 99.25% of the cap; above that the headroom shrinks to
 *   `DEFAULT_EXECUTION_CAP_BUFFER` (0.25%) at the cap.
 * - The deadline is the leverage data timestamp plus `LEVERAGE_DEADLINE_WINDOW`.
 *
 * @param params - Lever inputs.
 * @param params.intent - Collateral and loan assets the user deposits.
 * @param params.quote - Exact-output quote amounts; `buyAmount` is the collateral to buy.
 * @param params.slippage - Slippage the caller passed to 0x, WAD-scaled, at most 10%.
 * @param params.leverageData - One-block leverage data.
 * @param params.penaltyAssets - Total public-allocator penalty of the action's reallocations, summed
 *   per entry as the contract does (zero without reallocations).
 * @returns The Lever's signed limits.
 * @throws {InvalidBigIntInputError} when `slippage`, an intent amount, `penaltyAssets`, `quote.buyAmount`,
 *   `quote.maxSellAmount` or the data block timestamp is not a bigint.
 * @throws {NegativeInputError} when an intent amount, `penaltyAssets` or `slippage` is negative.
 * @throws {InputExceedsMaxError} when `loanAssets` exceeds `maxSwapIn + penaltyAssets`, which would
 *   lift the signed swap cap above the quote cap, or when an intent amount, `penaltyAssets`, a signed amount or
 *   the deadline exceeds the uint256 range.
 * @throws {LeverageWorstFillLtvError} with `check: "health"` when the worst fill fails Blue's mid-flow
 *   health check at the LLTV, or `check: "maxLtv"` when it passes that check but exceeds `getSafeLtv(lltv)`.
 * @throws {LeverageSlippageAboveLimitError} when `slippage` exceeds 10%.
 * @throws {ZeroExQuoteRequiredError} when the quote is missing.
 * @throws {ZeroExQuoteInvalidModeError} when the quote mode is unrecognized.
 * @throws {ZeroExQuoteTypeMismatchError} when the quote is exact input.
 * @throws {UnsupportedMarketIrmError} when accruing the position's debt needs an unsupported IRM.
 * @throws {BlueErrors.TotalOverflow} when accruing the market's interest overflows.
 * @throws {NonPositiveInputError} when a quote amount or the deadline is not positive.
 * @throws {LeverageOraclePriceUnavailableError} when the market's oracle price is unknown or zero; a present price
 *   that is not a bigint throws `InvalidBigIntInputError`.
 * @throws {LeverageOraclePriceDeviationError} when the worst swap price is more than
 *   `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the oracle price.
 * @example
 * ```ts
 * import { computeLeverLimits, type LeverageLimitsData } from "@morpho-org/morpho-sdk";
 *
 * // `leverageData`: the funded WETH/USDC position of the `LeverageLimitsData` example.
 * declare const leverageData: LeverageLimitsData;
 * const limits = computeLeverLimits({
 *   intent: { collateralAssets: 10n ** 19n, loanAssets: 0n },
 *   quote: { mode: "exactOutput", maxSellAmount: 60_360_300_000n, buyAmount: 2n * 10n ** 19n },
 *   slippage: 5_000_000_000_000_000n,
 *   leverageData,
 *   penaltyAssets: 0n,
 * });
 * // limits.maxBorrowAssets === 60_360_300_000n: the 30 WETH position grows to 60 WETH
 * ```
 */
export const computeLeverLimits = (params: LeverLimitsParams): LeverLimits => {
  const { intent, quote, penaltyAssets } = params;
  const position = validateLeverageInputs({
    ...params,
    operation: 'lever',
  });
  for (const [field, value] of [
    ['intent.collateralAssets', intent.collateralAssets],
    ['intent.loanAssets', intent.loanAssets],
    ['penaltyAssets', penaltyAssets],
  ] as const) {
    assertBigInt(field, value);
  }
  if (intent.collateralAssets < 0n) {
    throw new NegativeInputError('intent.collateralAssets', intent.collateralAssets);
  }
  if (intent.loanAssets < 0n) {
    throw new NegativeInputError('intent.loanAssets', intent.loanAssets);
  }
  if (penaltyAssets < 0n) {
    throw new NegativeInputError('penaltyAssets', penaltyAssets);
  }
  validateUint256Field('intent.collateralAssets', intent.collateralAssets);
  validateUint256Field('intent.loanAssets', intent.loanAssets);
  validateUint256Field('penaltyAssets', penaltyAssets);

  const minCollateralToBuy = quote.buyAmount;
  const maxSwapIn = quoteSellCap(quote);
  const spendable = maxSwapIn + penaltyAssets;
  if (intent.loanAssets > spendable) {
    throw new InputExceedsMaxError({
      field: 'intent.loanAssets',
      value: intent.loanAssets,
      max: spendable,
    });
  }
  const maxBorrowAssets = spendable - intent.loanAssets;
  validateUint256Field('minCollateralToBuy', minCollateralToBuy);
  validateUint256Field('maxSwapIn', maxSwapIn);
  validateUint256Field('maxBorrowAssets', maxBorrowAssets);

  const price = marketPrice(position, 'lever');
  const deadline = leverageDeadline(params.leverageData);
  // The contract can run up to the deadline, where the debt is highest, so the worst fill is checked there.
  const atDeadline = params.leverageData.position.accrueInterest(deadline);
  const { market } = atDeadline;
  const safeLtv = getSafeLtv(market.params.lltv);
  const borrowShares = MarketUtils.toBorrowShares(maxBorrowAssets, market, 'Up');
  const borrowed = MarketUtils.toBorrowAssets(
    atDeadline.borrowShares + borrowShares,
    {
      totalBorrowAssets: market.totalBorrowAssets + maxBorrowAssets,
      totalBorrowShares: market.totalBorrowShares + borrowShares,
    },
    'Up',
  );
  const collateral = position.collateral + intent.collateralAssets + minCollateralToBuy;
  validateWorstFillLtv({
    operation: 'lever',
    check: 'health',
    borrowed,
    collateral,
    price,
    maxLtv: market.params.lltv,
  });
  validateWorstFillLtv({
    operation: 'lever',
    check: 'maxLtv',
    borrowed,
    collateral,
    price,
    maxLtv: safeLtv,
  });
  const oracleDeviation = validateLeverOraclePrice({
    maxSwapIn,
    minCollateralToBuy,
    price,
  });

  return {
    minCollateralToBuy,
    maxBorrowAssets,
    maxSwapIn,
    penaltyAssets,
    maxLtv: getExecutionMaxLtv({
      ltv: ltvOf(borrowed, valueDown(collateral, price)),
      cap: safeLtv,
    }),
    deadline,
    oracleDeviation,
  };
};

/**
 * Computes the signed limits of a Delever (pay back with collateral) from a 0x quote and the caller's slippage.
 *
 * - Exact input: `maxCollateralToSell` is the quote's `sellAmount`; `minRepayAssets` is the quote's `minBuyAmount`
 *   as is, so 0x's floor is the one source of truth and a fill at it passes the bundle's output check. It must be
 *   positive and at least `buyAmount × (1 − slippage)`. That bound uses the whole-ppm slippage sent to 0x, which
 *   rounds the caller's slippage down and so raises the bound in the user's favour, and rounds the amount down as
 *   0x does, so every quote 0x builds for that slippage passes and one unit less is refused.
 * - Exact output: `minRepayAssets` is the quote's `buyAmount` and `maxCollateralToSell` its `maxSellAmount` as is,
 *   which already carries the slippage passed to 0x, as for Lever and Close: the bundle approves exactly that cap
 *   and the Settler pulls all of it before refunding, so a cap of `estimate × (1 + slippage)` could refuse or revert
 *   a valid quote. Unsold collateral is supplied back when the Settler's refund returns to the bundle, which the SDK
 *   does not check (INV-14); `maxCollateralToSell` still caps the collateral the Delever can lose.
 * - No oracle enters a bound in either mode, and the worst fill below is the same in both: all of
 *   `maxCollateralToSell` sold, only `minRepayAssets` repaid.
 * - The cap is the LTV of doing nothing: the position's LTV with its debt accrued to the deadline, at the data
 *   block's oracle price (rounded up, as Blue's `getLtv`). A position already past the LLTV buffer can still delever.
 *   The accrual is a projection from the leverage data block's market and IRM state, run once from the market's
 *   stored last update as Blue accrues it, so a fetched position must be passed unaccrued. The worst fill withdraws
 *   all of `maxCollateralToSell` and repays only `minRepayAssets` of the debt accrued to the deadline, the latest
 *   and costliest moment the contract can run; Blue checks health on that state before any surplus is repaid.
 *   Refuses when the worst fill fails Blue's health check or exceeds the cap, so a Delever never ends above the LTV
 *   of doing nothing at any oracle price: both scale with the price alike.
 * - `maxLtv` is `getExecutionMaxLtv` of the worst fill's LTV under that cap, and at most
 *   `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN` (1 wei below the LLTV): the Delever passes the bundle's
 *   `maxLtv` check as long as the oracle drops by at most `DEFAULT_EXECUTION_LTV_BUFFER` (1%) while the worst fill
 *   stays under about 99.25% of the cap; above that the headroom shrinks to `DEFAULT_EXECUTION_CAP_BUFFER` (0.25%) at
 *   the cap, and to nothing as the worst fill nears the LLTV, where Blue's health check would refuse the drop anyway.
 *   The LLTV bound never refuses a Delever here: a worst fill whose LTV rounds up to exactly the LLTV still builds,
 *   signs `LLTV − 1`, and reverts in the bundle when its final LTV, rounded up, is exactly the LLTV. The bundle
 *   enforces only that bound onchain: if the debt at inclusion exceeds the projection (for example, the owner borrows
 *   more first), a Delever can end up to `DEFAULT_EXECUTION_CAP_BUFFER` above the LTV of doing nothing, and still
 *   below the LLTV.
 *
 * @param params - Delever inputs.
 * @param params.quote - Quote amounts: exact input selling `sellAmount` of collateral, or exact output buying
 *   `buyAmount` of the debt for at most `maxSellAmount` of collateral.
 * @param params.slippage - Caller slippage, WAD-scaled, at most 10%.
 * @param params.leverageData - One-block leverage data.
 * @returns The Delever's signed limits.
 * @throws {ZeroExQuoteMinBuyAmountBelowSlippageError} when an exact-input `quote.minBuyAmount` is zero or below
 *   `buyAmount × (1 − slippage)`, the slippage rounded down to whole parts per million: the quote allows more
 *   slippage than the caller's. Fetch a new quote with the caller's slippage.
 * @throws {RepayExceedsDebtError} when `minRepayAssets` exceeds the debt; use Close instead.
 * @throws {RepaySharesExceedDebtError} when `minRepayAssets`, repaid by assets as the contract
 *   does, would burn more borrow shares than the position holds; use Close instead.
 * @throws {WithdrawExceedsCollateralError} when `maxCollateralToSell` exceeds the position's collateral.
 * @throws {LeverageWorstFillLtvError} when the worst fill fails Blue's health check or exceeds the LTV of doing
 *   nothing, or when the collateral is worth zero at the market price, which would make the cap unlimited.
 * @throws {LeverageSlippageAboveLimitError} when `slippage` exceeds 10%.
 * @throws {ZeroExQuoteRequiredError} when the quote is missing.
 * @throws {ZeroExQuoteInvalidModeError} when the quote mode is unrecognized.
 * @throws {UnsupportedMarketIrmError} when accruing the position's debt needs an unsupported IRM.
 * @throws {BlueErrors.TotalOverflow} when accruing the market's interest overflows.
 * @throws {InvalidBigIntInputError} when `slippage`, `quote.buyAmount`, an exact-input `quote.minBuyAmount`, the
 *   quote's sell amount or the data block timestamp is not a bigint.
 * @throws {NegativeInputError} when `slippage` is negative.
 * @throws {NonPositiveInputError} when the quote's sell amount (`sellAmount`, or `maxSellAmount` for exact output),
 *   `quote.buyAmount` or the deadline is not positive.
 * @throws {InputExceedsMaxError} when the deadline exceeds the uint256 range.
 * @throws {LeverageOraclePriceUnavailableError} when the market's oracle price is unknown or zero; a present price
 *   that is not a bigint throws `InvalidBigIntInputError`.
 * @example
 * ```ts
 * import { computeDeleverLimits, type LeverageLimitsData } from "@morpho-org/morpho-sdk";
 *
 * // `leverageData`: the funded WETH/USDC position of the `LeverageLimitsData` example.
 * declare const leverageData: LeverageLimitsData;
 * const limits = computeDeleverLimits({
 *   quote: {
 *     mode: "exactInput",
 *     sellAmount: 10n ** 19n,
 *     buyAmount: 29_970_000_000n,
 *     minBuyAmount: 29_820_150_000n,
 *   },
 *   slippage: 5_000_000_000_000_000n,
 *   leverageData,
 * });
 * // limits.minRepayAssets === 29_820_150_000n
 * ```
 */
export const computeDeleverLimits = (params: DeleverLimitsParams): DeleverLimits => {
  const { quote } = params;
  const position = validateLeverageInputs({
    ...params,
    operation: 'delever',
  });
  const { market } = position;
  const maxCollateralToSell = quoteSellCap(quote);
  // An exact-output quote buys exactly `buyAmount`; an exact-input quote guarantees only its `minBuyAmount`.
  const minRepayAssets = quote.mode === 'exactOutput' ? quote.buyAmount : quote.minBuyAmount;
  const debt = position.borrowAssets;
  if (minRepayAssets > debt) {
    throw new RepayExceedsDebtError({
      repayAmount: minRepayAssets,
      debt,
      market: market.id,
    });
  }
  if (maxCollateralToSell > position.collateral) {
    throw new WithdrawExceedsCollateralError({
      withdrawAmount: maxCollateralToSell,
      available: position.collateral,
      market: market.id,
    });
  }

  const price = marketPrice(position, 'delever');
  const collateralValue = valueDown(position.collateral, price);
  if (collateralValue === 0n) {
    throw new LeverageWorstFillLtvError({
      operation: 'delever',
      check: 'maxLtv',
      ltv: MathLib.MAX_UINT_256,
      maxLtv: market.params.lltv,
    });
  }
  // Interest accrued until the deadline only raises the LTV of doing nothing, so signing it keeps the
  // guarantee while a small Delever no longer reverts on interest that follows the projection. Blue
  // accrues once from its stored last update, so the projection does too: accruing the data-block
  // position again rounds each step down and can sign a cap below the debt Blue reaches.
  const deadline = leverageDeadline(params.leverageData);
  const atDeadline = params.leverageData.position.accrueInterest(deadline);
  const doNothingLtv = MathLib.wDivUp(atDeadline.borrowAssets, collateralValue);
  const repaidShares = MarketUtils.toBorrowShares(minRepayAssets, market, 'Down');
  if (repaidShares > position.borrowShares) {
    throw new RepaySharesExceedDebtError({
      repayShares: repaidShares,
      borrowShares: position.borrowShares,
      market: market.id,
    });
  }
  // The contract can run up to the deadline, where the debt is highest, so the worst fill is checked there.
  const repaidSharesAtDeadline = MarketUtils.toBorrowShares(
    minRepayAssets,
    atDeadline.market,
    'Down',
  );
  const borrowed = MarketUtils.toBorrowAssets(
    atDeadline.borrowShares - repaidSharesAtDeadline,
    {
      totalBorrowAssets: atDeadline.market.totalBorrowAssets - minRepayAssets,
      totalBorrowShares: atDeadline.market.totalBorrowShares - repaidSharesAtDeadline,
    },
    'Up',
  );
  const collateral = position.collateral - maxCollateralToSell;
  validateWorstFillLtv({
    operation: 'delever',
    check: 'health',
    borrowed,
    collateral,
    price,
    maxLtv: market.params.lltv,
  });
  validateWorstFillLtv({
    operation: 'delever',
    check: 'maxLtv',
    borrowed,
    collateral,
    price,
    maxLtv: doNothingLtv,
  });

  return {
    maxCollateralToSell,
    minRepayAssets,
    // The LTV of doing nothing can exceed the LLTV, and the execution headroom can too: the signed value never does.
    maxLtv: MathLib.min(
      getExecutionMaxLtv({
        ltv: ltvOf(borrowed, valueDown(collateral, price)),
        cap: doNothingLtv,
      }),
      market.params.lltv - LEVERAGE_DELEVER_MAX_LTV_MARGIN,
    ),
    deadline,
    oracleDeviation: computeLeverageOracleDeviation({
      operation: 'delever',
      limits: { maxCollateralToSell, minRepayAssets },
      oraclePrice: price,
    }),
  };
};

/**
 * Computes the signed limits of a Close with debt, from an exact-output 0x quote and the caller's
 * slippage. The Close keeps the collateral it does not sell.
 *
 * - `minLoanOut` is the quote's `buyAmount` and `maxCollateralIn` its `maxSellAmount`, which
 *   already carries the caller's slippage and must not exceed the position's collateral (the
 *   contract does not cap it). Unsold collateral returns to the wallet.
 * - `minLoanOut` must cover the debt at the data block plus `computeCloseInterestBuffer` (at
 *   least 1 wei), as headroom for the interest that accrues before execution. It is not a minimum returned to the
 *   user: `maxCollateralIn` can be the whole collateral, so a fill at the floor can sell all of it, repay the debt
 *   and return nothing. The buffer is an estimate at the
 *   data block's borrow rate: it reduces interest-driven reverts of a fill at the floor but does not
 *   rule them out if the rate jumps before execution. The debt is never used as the floor.
 * - Close has no `maxLtv`.
 * - This helper only checks that `minLoanOut` covers at least the debt plus the buffer. `blueClose` accepts only that
 *   exact size and refuses a larger `buyAmount` with `LeverageCloseBuyAboveDebtError`, so a caller that uses this
 *   helper directly must enforce the exact size itself.
 *
 * A Close without debt has no limits: this function refuses it, and `blueClose` refuses it earlier with
 * `LeverageCloseWithoutDebtError`.
 *
 * @param params - Close inputs.
 * @param params.quote - Exact-output quote amounts.
 * @param params.slippage - Caller slippage, WAD-scaled, at most 10%.
 * @param params.leverageData - One-block leverage data.
 * @returns The Close's signed limits.
 * @throws {NonPositiveInputError} when the position has no debt, or a quote amount or the deadline is not positive.
 * @throws {LeverageCloseInputExceedsCollateralError} when `maxCollateralIn` exceeds the collateral.
 * @throws {LeverageCloseFloorBelowDebtPlusBufferError} when `minLoanOut` is below the debt plus the interest buffer.
 * @throws {InputExceedsMaxError} when `minLoanOut` or the deadline exceeds the uint256 range.
 * @throws {LeverageSlippageAboveLimitError} when `slippage` exceeds 10%.
 * @throws {ZeroExQuoteRequiredError} when the quote is missing.
 * @throws {ZeroExQuoteInvalidModeError} when the quote mode is unrecognized.
 * @throws {ZeroExQuoteTypeMismatchError} when the quote is exact input.
 * @throws {UnsupportedMarketIrmError} when accruing the position's debt needs an unsupported IRM.
 * @throws {BlueErrors.TotalOverflow} when accruing the market's interest overflows.
 * @throws {InvalidBigIntInputError} when `slippage`, `quote.buyAmount`, the quote's sell amount or the data
 *   block timestamp is not a bigint, or when the position has debt and `leverageData.borrowRate` is not a bigint.
 * @throws {NegativeInputError} when `slippage` is negative, or when the position has debt and `leverageData.borrowRate` is
 *   negative.
 * @throws {LeverageOraclePriceUnavailableError} when the market's oracle price is unknown or zero; a present price
 *   that is not a bigint throws `InvalidBigIntInputError`.
 * @example
 * ```ts
 * import { computeCloseInterestBuffer, computeCloseLimits, type LeverageLimitsData } from "@morpho-org/morpho-sdk";
 *
 * // `leverageData`: the funded WETH/USDC position of the `LeverageLimitsData` example.
 * declare const leverageData: LeverageLimitsData;
 * // Size the exact-output quote from the same snapshot: the debt at the data block plus the interest buffer.
 * const buyAmount =
 *   leverageData.position.accrueInterest(leverageData.block.timestamp).borrowAssets +
 *   computeCloseInterestBuffer(leverageData);
 * const limits = computeCloseLimits({
 *   quote: { mode: "exactOutput", maxSellAmount: 205n * 10n ** 17n, buyAmount },
 *   slippage: 5_000_000_000_000_000n,
 *   leverageData,
 * });
 * // limits.minLoanOut === buyAmount: exactly the debt plus the buffer, the only size blueClose accepts
 * ```
 */
export const computeCloseLimits = (params: CloseLimitsParams): CloseLimits => {
  const { quote } = params;
  const position = validateLeverageInputs({
    ...params,
    operation: 'close',
  });
  const debt = position.borrowAssets;
  if (debt <= 0n) {
    throw new NonPositiveInputError('leverageData.position.borrowAssets', debt);
  }
  const maxCollateralIn = quoteSellCap(quote);
  const minLoanOut = quote.buyAmount;
  if (maxCollateralIn > position.collateral) {
    throw new LeverageCloseInputExceedsCollateralError({
      cap: maxCollateralIn,
      collateral: position.collateral,
    });
  }
  validateUint256Field('minLoanOut', minLoanOut);
  // The floor covers the estimated interest until the deadline, so a fill at the floor rarely falls short.
  const interestBuffer = computeCloseInterestBuffer(params.leverageData);
  if (minLoanOut < debt + interestBuffer) {
    throw new LeverageCloseFloorBelowDebtPlusBufferError({
      floor: minLoanOut,
      debt,
      interestBuffer,
    });
  }

  return {
    maxCollateralIn,
    minLoanOut,
    deadline: leverageDeadline(params.leverageData),
    oracleDeviation: computeLeverageOracleDeviation({
      operation: 'close',
      limits: { maxCollateralIn, minLoanOut },
      oraclePrice: marketPrice(position, 'close'),
    }),
  };
};

/**
 * Computes the interest buffer a Close floor must cover above the debt; a keep-collateral Close adds it to the debt when it asks 0x for an
 * exact output: `debt × borrowRate × LEVERAGE_DEADLINE_WINDOW × LEVERAGE_CLOSE_INTEREST_BUFFER_FACTOR`,
 * rounded up and at least 1 wei when there is debt, so `debt + buffer` always passes the floor
 * check of `computeCloseLimits` (a zero-rate market included), with the debt and the market's
 * per-second borrow rate at the data block. Not a
 * safety value: the contract returns any excess to the user as loan token, and a shortfall only
 * makes Blue's repay pull revert.
 *
 * @param leverageData - One-block leverage data.
 * @returns Interest buffer in loan-token assets.
 * @throws {InvalidBigIntInputError} when `leverageData.block.timestamp` is missing or not a bigint, or when the position
 *   has debt and `leverageData.borrowRate` is missing or not a bigint.
 * @throws {NegativeInputError} when the position has debt and `leverageData.borrowRate` is negative.
 * @throws {UnsupportedMarketIrmError} when accruing a debt needs an unsupported IRM.
 * @throws {BlueErrors.TotalOverflow} when accruing the market's interest overflows.
 * @example
 * ```ts
 * import { computeCloseInterestBuffer, type LeverageLimitsData } from "@morpho-org/morpho-sdk";
 *
 * // `leverageData`: the funded WETH/USDC position of the `LeverageLimitsData` example.
 * declare const leverageData: LeverageLimitsData;
 * const buffer = computeCloseInterestBuffer(leverageData);
 * const buyAmount =
 *   leverageData.position.accrueInterest(leverageData.block.timestamp).borrowAssets + buffer;
 * ```
 */
export const computeCloseInterestBuffer = (leverageData: LeverageLimitsData): bigint => {
  // Blue accrues to the market's lastUpdate when the timestamp is missing, which would undersize the buffer.
  assertBigInt('leverageData.block.timestamp', leverageData.block.timestamp);
  const position = leverageData.position.accrueInterest(leverageData.block.timestamp);
  if (position.borrowAssets === 0n) {
    return 0n;
  }
  assertBigInt('leverageData.borrowRate', leverageData.borrowRate);
  if (leverageData.borrowRate < 0n) {
    throw new NegativeInputError('leverageData.borrowRate', leverageData.borrowRate);
  }
  const buffer = MathLib.mulDivUp(
    position.borrowAssets,
    leverageData.borrowRate * LEVERAGE_DEADLINE_WINDOW * LEVERAGE_CLOSE_INTEREST_BUFFER_FACTOR,
    MathLib.WAD,
  );
  return buffer > 0n ? buffer : 1n;
};
