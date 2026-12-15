import { MathLib } from '@morpho-org/blue-sdk';
import { MAX_SETTLEMENT_FEES, MAX_TICK, type OfferStruct, TickLib } from '@morpho-org/midnight-sdk';
import { maxUint256 } from 'viem';

import {
  type MidnightBuyTarget,
  type MidnightSellTarget,
  MidnightTakeBoundTooLooseError,
} from '../types/index.js';
import { MIDNIGHT_MAX_TAKE_SLIPPAGE } from './constant.js';
import { grossFromNetAssets } from './referralFee.js';
import { validateMidnightReferralFeeCap } from './validateMidnightBounds.js';

/**
 * Largest WAD-scaled settlement fee Midnight can charge. Builders without a market snapshot assume
 * it, so their slippage check never refuses a bound the exact fee would accept, except for a sell
 * whose best offer is priced at or below this fee: that sell is checked against the price before the
 * fee and can be refused.
 */
export const MIDNIGHT_MAX_SETTLEMENT_FEE = MathLib.max(...MAX_SETTLEMENT_FEES);

/** Inputs of {@link validateMidnightTakeBound}. */
export type MidnightTakeBoundParams = {
  /** Offers supplied by the caller; only `units` and `offer.tick` are read. */
  readonly takeableOffers: readonly {
    readonly units: bigint;
    readonly offer: Pick<OfferStruct, 'tick'>;
  }[];
  /** WAD-scaled referral fee; rejected above the SDK cap. */
  readonly referralFeePct: bigint;
  /** Settlement fee assumed for every fill. Pass the largest possible fee so the check
   * only over-rejects a sell whose best offer is priced at or below that fee.
   */
  readonly settlementFee: bigint;
} & (
  | {
      readonly side: 'buy';
      readonly target: MidnightBuyTarget;
      /** Whether the bundle repays the unfilled remainder at par, which makes par a legitimate price. */
      readonly repayEnabled: boolean;
      /** Units a `units: maxUint256` whole-debt target resolves to; the check is skipped without it. */
      readonly debt?: bigint;
    }
  | {
      readonly side: 'sell';
      readonly target: MidnightSellTarget;
    }
);

const addTolerance = (value: bigint) =>
  value + MathLib.mulDivUp(value, MIDNIGHT_MAX_TAKE_SLIPPAGE, MathLib.WAD);
const subTolerance = (value: bigint) =>
  value - MathLib.mulDivUp(value, MIDNIGHT_MAX_TAKE_SLIPPAGE, MathLib.WAD);

/** Best taker price among the supplied offers, or `undefined` when none prices a fill. @internal */
const getBestTakerPrice = (params: MidnightTakeBoundParams): bigint | undefined => {
  const prices = params.takeableOffers
    .filter(({ units, offer }) => units > 0n && offer.tick >= 0n && offer.tick <= MAX_TICK)
    .map(({ offer }) => TickLib.tickToPrice(offer.tick))
    // A zero tick price only fills through the settlement fee, which is no market price.
    .filter((price) => price > 0n);
  if (params.side === 'buy') {
    if (params.repayEnabled) {
      return MathLib.WAD;
    }
    if (prices.length === 0) {
      return undefined;
    }
    const buyerPrice = MathLib.min(MathLib.min(...prices) + params.settlementFee, MathLib.WAD);
    return buyerPrice === 0n ? undefined : buyerPrice;
  }
  if (prices.length === 0) {
    return undefined;
  }
  const best = MathLib.max(...prices);
  // A fee at least the best price leaves no net price; the price before the fee keeps the bound
  // checked, since the offer still fills when the real fee is lower than the one assumed.
  return params.settlementFee >= best ? best : best - params.settlementFee;
};

/** Returns the bound that is too loose with the tightest value still accepted. @internal */
const getLooseBound = (
  params: MidnightTakeBoundParams,
  price: bigint,
):
  | { readonly field: MidnightTakeBoundTooLooseError['field']; value: bigint; limit: bigint }
  | undefined => {
  const { referralFeePct } = params;
  if (params.side === 'buy') {
    const { target } = params;
    if (target.type === 'assets') {
      const netAssets =
        target.assets - MathLib.mulDivDown(target.assets, referralFeePct, MathLib.WAD);
      const unitsAtPrice = MathLib.mulDivDown(netAssets, MathLib.WAD, price);
      // Offers cannot sell more than their units; the par repay has no such cap.
      const limit = subTolerance(
        params.repayEnabled
          ? unitsAtPrice
          : MathLib.min(
              unitsAtPrice,
              params.takeableOffers.reduce((total, { units }) => total + units, 0n),
            ),
      );
      return target.minUnits < limit
        ? { field: 'target.minUnits', value: target.minUnits, limit }
        : undefined;
    }
    const units = target.units === maxUint256 ? params.debt : target.units;
    if (units === undefined) {
      return undefined;
    }
    const limit = addTolerance(
      grossFromNetAssets({
        netAssets: MathLib.mulDivUp(units, price, MathLib.WAD),
        referralFeePct,
      }),
    );
    return target.maxBuyerAssets > limit
      ? { field: 'target.maxBuyerAssets', value: target.maxBuyerAssets, limit }
      : undefined;
  }
  const { target } = params;
  if (target.type === 'units') {
    // `maxUint256` sells all the adapter's credit, which a clock-free builder cannot size.
    if (target.units === maxUint256) {
      return undefined;
    }
    const grossAssets = MathLib.mulDivDown(target.units, price, MathLib.WAD);
    const limit = subTolerance(
      grossAssets - MathLib.mulDivDown(grossAssets, referralFeePct, MathLib.WAD),
    );
    return target.minSellerAssets < limit
      ? { field: 'target.minSellerAssets', value: target.minSellerAssets, limit }
      : undefined;
  }
  const limit = addTolerance(
    MathLib.mulDivUp(
      grossFromNetAssets({ netAssets: target.assets, referralFeePct }),
      MathLib.WAD,
      price,
    ),
  );
  return target.maxUnits > limit
    ? { field: 'target.maxUnits', value: target.maxUnits, limit }
    : undefined;
};

/**
 * Rejects a Midnight take whose slippage bound is more than `MIDNIGHT_MAX_TAKE_SLIPPAGE` looser
 * than the outcome at the best price among the supplied offers.
 *
 * The reference is the best tick among the passed offers with positive units and a positive in-range tick price,
 * adjusted by `settlementFee`; pass only the offers that can still fill when that is known. A buy with `repayEnabled` uses par,
 * the price of its direct repay; otherwise an assets buy expects no more units than the offers hold. Sells ignore credit withdrawn at par, which only loosens the
 * reference. The check is skipped when no offer prices a fill, for a `units: maxUint256` buy
 * without `debt`, and for a `units: maxUint256` sell.
 *
 * @param params - Offers, target, referral fee and the settlement fee to assume.
 * @returns Nothing when the bound is within the tolerance.
 * @throws {MidnightReferralFeePctExceededError} when `referralFeePct` is above the SDK cap, on every
 *   target type.
 * @throws {MidnightTakeBoundTooLooseError} when `minUnits` or `minSellerAssets` is below, or
 *   `maxBuyerAssets` or `maxUnits` is above, the outcome at the best offer price by more than
 *   `MIDNIGHT_MAX_TAKE_SLIPPAGE`.
 * @example
 * ```ts
 * import { MIDNIGHT_MAX_SETTLEMENT_FEE, validateMidnightTakeBound } from "@morpho-org/morpho-sdk";
 *
 * declare const takeableOffers: { units: bigint; offer: { tick: bigint } }[];
 *
 * validateMidnightTakeBound({
 *   side: "sell",
 *   target: { type: "units", units: 1_000n, minSellerAssets: 950n },
 *   takeableOffers,
 *   referralFeePct: 0n,
 *   settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE,
 * });
 * ```
 */
export const validateMidnightTakeBound = (params: MidnightTakeBoundParams): void => {
  validateMidnightReferralFeeCap(params.referralFeePct);
  const price = getBestTakerPrice(params);
  if (price === undefined) {
    return;
  }
  const loose = getLooseBound(params, price);
  if (loose) {
    throw new MidnightTakeBoundTooLooseError(loose);
  }
};
