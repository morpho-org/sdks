import type { MarketParams } from '@morpho-org/blue-sdk';

import { LEVERAGE_MAX_EXECUTION_LOSS } from '../../helpers/constant.js';
import { validateMidnightNativeAmount, validateUint256Field } from '../../helpers/validate.js';
import {
  InvalidBigIntInputError,
  LeverageQuoteSlippageMismatchError,
  LeverageSlippageAboveLimitError,
  NegativeInputError,
} from '../../types/index.js';

/**
 * Refuses a Lever intent amount that is not a bigint or does not fit in `uint256`, before any bigint
 * arithmetic mixes it with a number.
 *
 * @param field - Intent field name reported in the error.
 * @param value - Intent amount.
 * @throws {InvalidBigIntInputError} when `value` is not a bigint.
 * @throws {NegativeInputError} when `value` is negative.
 * @throws {InputExceedsMaxError} when `value` exceeds `uint256`.
 */
export const validateLeverageIntentAmount = (field: string, value: bigint) => {
  if (typeof value !== 'bigint') {
    throw new InvalidBigIntInputError(field, value);
  }
  validateUint256Field(field, value);
};

/**
 * Refuses a Lever slippage that is not a bigint, is negative or exceeds the Lever's 10% limit. Callers run it
 * before comparing the slippage with the quote's, so a requote advice never names a slippage the quote fetch
 * refuses.
 *
 * @param slippage - Caller slippage, WAD-scaled.
 * @throws {InvalidBigIntInputError} when `slippage` is not a bigint.
 * @throws {NegativeInputError} when `slippage` is negative.
 * @throws {LeverageSlippageAboveLimitError} when `slippage` exceeds `LEVERAGE_MAX_EXECUTION_LOSS.lever`.
 */
export const validateLeverSlippage = (slippage: bigint) => {
  if (typeof slippage !== 'bigint') {
    throw new InvalidBigIntInputError('slippage', slippage);
  }
  if (slippage < 0n) {
    throw new NegativeInputError('slippage', slippage);
  }
  if (slippage > LEVERAGE_MAX_EXECUTION_LOSS.lever) {
    throw new LeverageSlippageAboveLimitError({
      operation: 'lever',
      slippage,
      max: LEVERAGE_MAX_EXECUTION_LOSS.lever,
    });
  }
};

/**
 * Refuses a quote fetched with another slippage than the caller's. The quote's slippage is checked to be a bigint
 * first, so a missing or malformed value is reported as such rather than as a slippage mismatch.
 *
 * @param params.operation - Leverage action the quote is for.
 * @param params.slippage - Caller slippage, WAD-scaled, already validated.
 * @param params.quoteSlippage - Slippage the quote was fetched with.
 * @throws {InvalidBigIntInputError} when `quoteSlippage` is not a bigint (field `quote.slippage`).
 * @throws {LeverageQuoteSlippageMismatchError} when `quoteSlippage` is not `slippage`.
 */
export const validateLeverageQuoteSlippage = (params: {
  readonly operation: LeverageQuoteSlippageMismatchError['operation'];
  readonly slippage: bigint;
  readonly quoteSlippage: bigint;
}) => {
  const { operation, slippage, quoteSlippage } = params;
  if (typeof quoteSlippage !== 'bigint') {
    throw new InvalidBigIntInputError('quote.slippage', quoteSlippage);
  }
  if (quoteSlippage !== slippage) {
    throw new LeverageQuoteSlippageMismatchError({
      operation,
      slippage,
      quoteSlippage,
    });
  }
};

/**
 * Validates a Lever's `nativeAmount` and returns the transaction `value` and the `wrappedNative` argument. The bundle
 * wraps `nativeAmount` into the chain's wNative for the user before pulling `collateralAssets` and `loanAssets`.
 *
 * @param params.chainId - Chain used to resolve wNative.
 * @param params.marketParams - Market whose collateral and loan tokens the Lever pulls.
 * @param params.collateralAssets - Collateral pulled from the user.
 * @param params.loanAssets - Loan assets pulled from the user.
 * @param params.nativeAmount - Optional native token to wrap; omitted or zero sends no value.
 * @returns The transaction `value` and the `wrappedNative` Lever argument (`zeroAddress` without native).
 * @throws {InvalidBigIntInputError} when `nativeAmount` is given and is not a bigint.
 * @throws {NegativeInputError} when `nativeAmount` is negative.
 * @throws {ChainWNativeMissingError} when the chain has no wNative.
 * @throws {NativeAmountOnNonWNativeAssetError} when neither market token is wNative.
 * @throws {InputExceedsMaxError} when `nativeAmount` exceeds the wNative pull.
 */
export const validateLeverNativeAmount = ({
  chainId,
  marketParams,
  collateralAssets,
  loanAssets,
  nativeAmount,
}: {
  readonly chainId: number;
  readonly marketParams: Pick<MarketParams, 'collateralToken' | 'loanToken'>;
  readonly collateralAssets: bigint;
  readonly loanAssets: bigint;
  readonly nativeAmount?: bigint;
}) => {
  if (nativeAmount !== undefined) {
    validateLeverageIntentAmount('nativeAmount', nativeAmount);
  }
  return validateMidnightNativeAmount({
    chainId,
    nativeAmount,
    pulls: [
      { token: marketParams.collateralToken, assets: collateralAssets },
      { token: marketParams.loanToken, assets: loanAssets },
    ],
  });
};
