import { type AccrualPosition, type MarketParams, MathLib } from '@morpho-org/blue-sdk';
import { isAddressEqual } from 'viem';

import {
  getBlueBundlesV1QuoteTimestamp,
  isUnboundedBlueBundlesV1Deadline,
} from '../../helpers/getBlueBundlesV1QuoteTimestamp.js';
import { getPositionHealthMaxLtv } from '../../helpers/validate.js';
import {
  NonPositiveInputError,
  RefinanceSameMarketError,
  RefinanceTokenMismatchError,
} from '../../types/index.js';
import { getBlueBundlesV1ReferralFeeAssets } from './common.js';

/** @internal Rejects an empty source debt or incompatible refinance markets. */
export function validateBlueRefinanceSource({
  sourceMarketParams,
  destinationMarketParams,
  borrowShares,
}: {
  readonly sourceMarketParams: MarketParams;
  readonly destinationMarketParams: MarketParams;
  readonly borrowShares: bigint;
}): void {
  if (borrowShares <= 0n) {
    throw new NonPositiveInputError('positionData.borrowShares', borrowShares);
  }
  // Reject same-market migrations and token mismatches before quoting.
  validateBlueRefinanceMarkets(sourceMarketParams, destinationMarketParams);
}

/** @internal Requires distinct markets with identical loan and collateral tokens. */
export function validateBlueRefinanceMarkets(
  sourceMarketParams: Pick<MarketParams, 'id' | 'loanToken' | 'collateralToken'>,
  destinationMarketParams: Pick<MarketParams, 'id' | 'loanToken' | 'collateralToken'>,
): void {
  if (sourceMarketParams.id === destinationMarketParams.id) {
    throw new RefinanceSameMarketError(sourceMarketParams.id);
  }
  if (
    !isAddressEqual(sourceMarketParams.loanToken, destinationMarketParams.loanToken) ||
    !isAddressEqual(sourceMarketParams.collateralToken, destinationMarketParams.collateralToken)
  ) {
    throw new RefinanceTokenMismatchError(sourceMarketParams.id, destinationMarketParams.id);
  }
}

/**
 * @internal Checks deadline-projected migration health, including destination debt from allocator penalties and
 * fees, and returns the destination `maxLtv` to sign.
 */
export function validateBlueRefinanceQuote({
  destinationMarketParams,
  sourcePosition,
  destinationPosition,
  penaltyAssets,
  referralFeePct,
  now,
  deadline,
}: {
  readonly destinationMarketParams: Pick<MarketParams, 'id' | 'lltv'>;
  readonly sourcePosition: Readonly<AccrualPosition>;
  readonly destinationPosition: Readonly<AccrualPosition>;
  readonly penaltyAssets: bigint;
  readonly referralFeePct: bigint;
  readonly now: bigint;
  readonly deadline?: bigint;
}): bigint {
  const horizon = {
    lastUpdate: MathLib.max(
      sourcePosition.market.lastUpdate,
      destinationPosition.market.lastUpdate,
    ),
    now,
    deadline,
  };
  const quoteTimestamp = getBlueBundlesV1QuoteTimestamp(horizon);
  const source = sourcePosition.accrueInterest(quoteTimestamp);
  const destination = destinationPosition.accrueInterest(quoteTimestamp);
  const feeAssets = getBlueBundlesV1ReferralFeeAssets(source.borrowAssets, referralFeePct);
  // Health is checked before authorizing or encoding the migration; the contract rechecks maxLtv.
  return getPositionHealthMaxLtv({
    positionData: destination,
    additionalCollateral: source.collateral,
    borrowAmount: source.borrowAssets + penaltyAssets + feeAssets,
    marketId: destinationMarketParams.id,
    lltv: destinationMarketParams.lltv,
    unboundedDeadline: isUnboundedBlueBundlesV1Deadline(horizon),
  });
}

/**
 * @internal Quotes a full migration's borrow shares: the source shares it burns, which are the
 * position's live shares, and a cap on the destination shares it mints. The cap converts the
 * source debt projected to the quote horizon, plus allocator penalties and the referral fee, at
 * the destination's earliest share price, rounding up, so it bounds any execution up to the horizon.
 * An expiry more than 365 days out sets the horizon two hours past the snapshots. The cap is a
 * snapshot estimate: a repay on the destination can lower its share price before execution.
 */
export function quoteBlueRefinanceShares({
  sourcePosition,
  destinationPosition,
  penaltyAssets,
  referralFeePct,
  now,
  deadline,
}: {
  readonly sourcePosition: Readonly<AccrualPosition>;
  readonly destinationPosition: Readonly<AccrualPosition>;
  readonly penaltyAssets: bigint;
  readonly referralFeePct: bigint;
  readonly now: bigint;
  readonly deadline?: bigint;
}): { readonly sharesBurned: bigint; readonly sharesMinted: bigint } {
  const quoteTimestamp = getBlueBundlesV1QuoteTimestamp({
    lastUpdate: MathLib.max(
      sourcePosition.market.lastUpdate,
      destinationPosition.market.lastUpdate,
    ),
    now,
    deadline,
  });
  const sourceDebt = sourcePosition.accrueInterest(quoteTimestamp).borrowAssets;
  const destination = destinationPosition.market.accrueInterest(
    MathLib.max(now, destinationPosition.market.lastUpdate),
  );
  const feeAssets = getBlueBundlesV1ReferralFeeAssets(sourceDebt, referralFeePct);
  return {
    sharesBurned: sourcePosition.borrowShares,
    sharesMinted: destination.toBorrowShares(sourceDebt + penaltyAssets + feeAssets, 'Up'),
  };
}
