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
 * that fills an offer priced at or below this fee: that offer is counted at its price before the fee,
 * capped at the best offer's net price, and the sell can be refused.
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
   * only over-rejects a sell that fills an offer priced at or below that fee.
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

const comparePrices = (a: bigint, b: bigint) => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

/**
 * Supplied offers sorted best price first, the best taker price, and the units of the supplied
 * offers that price no fill, such as tick-0 offers that fill only through the settlement fee.
 */
type TakerBook = {
  readonly fills: readonly TakerFill[];
  readonly bestPrice: bigint;
  readonly unpricedUnits: bigint;
};

/** A supplied offer as the taker fills it: the units it can give and the taker's price per unit. */
type TakerFill = { readonly units: bigint; readonly price: bigint };

/**
 * The supplied offers that price a fill, best taker price first: lowest buyer price for a buy,
 * highest gross price for a sell, and the deepest offer first among equal prices, so the result
 * does not depend on their calldata order. Each price is adjusted by `settlementFee` and never
 * better than the best one, so the walk is never stricter than pricing the whole target at the
 * best offer.
 * @internal
 */
export const getTakerFills = (
  params: Pick<MidnightTakeBoundParams, 'side' | 'takeableOffers' | 'settlementFee'>,
): TakerFill[] => {
  const priced = params.takeableOffers
    .filter(({ units, offer }) => units > 0n && offer.tick >= 0n && offer.tick <= MAX_TICK)
    .map(({ units, offer }) => ({ units, price: TickLib.tickToPrice(offer.tick) }))
    // A zero tick price only fills through the settlement fee, which is no market price.
    .filter(({ price }) => price > 0n);
  if (priced.length === 0) {
    return [];
  }
  const { settlementFee } = params;
  if (params.side === 'buy') {
    return priced
      .map(({ units, price }) => ({
        units,
        price: MathLib.min(price + settlementFee, MathLib.WAD),
      }))
      .sort((a, b) => comparePrices(a.price, b.price) || comparePrices(b.units, a.units));
  }
  // A fee at least the price leaves no net price; the price before the fee keeps the bound
  // checked, since the offer still fills when the real fee is lower than the one assumed.
  const net = (price: bigint) => (settlementFee >= price ? price : price - settlementFee);
  const bestNet = net(MathLib.max(...priced.map(({ price }) => price)));
  // Sorted before the fee, as makers price their offers, so an offer the fallback keeps at its
  // gross price does not jump ahead of better-priced depth.
  return priced
    .sort((a, b) => comparePrices(b.price, a.price) || comparePrices(b.units, a.units))
    .map(({ units, price }) => ({ units, price: MathLib.min(net(price), bestNet) }));
};

/**
 * Units a buy of `assets` receives taking the fills in order. Without `repayEnabled` the bundle
 * cannot buy more units than the offers hold: once the priced fills run out, the rest of the budget
 * buys at the best price, up to the units of the offers that price no fill.
 * @internal
 */
const walkBuyAssets = ({ fills, bestPrice, unpricedUnits }: TakerBook, assets: bigint) => {
  let remaining = assets;
  let units = 0n;
  for (const fill of fills) {
    const cost = MathLib.mulDivUp(fill.units, fill.price, MathLib.WAD);
    if (cost >= remaining) {
      // The cost rounds up, so the budget it covers can convert to more units than the offer holds.
      return (
        units + MathLib.min(fill.units, MathLib.mulDivDown(remaining, MathLib.WAD, fill.price))
      );
    }
    units += fill.units;
    remaining -= cost;
  }
  return units + MathLib.min(unpricedUnits, MathLib.mulDivDown(remaining, MathLib.WAD, bestPrice));
};

/**
 * Assets a buy of `units` costs taking the fills in order. Units past the offers' size are priced at
 * the best offer, the price the check used before it walked the offers.
 * @internal
 */
const walkBuyUnits = ({ fills, bestPrice }: TakerBook, units: bigint) => {
  let remaining = units;
  let assets = 0n;
  for (const fill of fills) {
    if (remaining === 0n) {
      break;
    }
    const taken = MathLib.min(fill.units, remaining);
    assets += MathLib.mulDivUp(taken, fill.price, MathLib.WAD);
    remaining -= taken;
  }
  return assets + MathLib.mulDivUp(remaining, bestPrice, MathLib.WAD);
};

/**
 * Gross assets a sell of `units` receives taking the fills in order. Units past the offers' size are
 * priced at the best offer.
 * @internal
 */
const walkSellUnits = ({ fills, bestPrice }: TakerBook, units: bigint) => {
  let remaining = units;
  let assets = 0n;
  for (const fill of fills) {
    if (remaining === 0n) {
      break;
    }
    const taken = MathLib.min(fill.units, remaining);
    assets += MathLib.mulDivDown(taken, fill.price, MathLib.WAD);
    remaining -= taken;
  }
  return assets + MathLib.mulDivDown(remaining, bestPrice, MathLib.WAD);
};

/**
 * Units a sell for gross `assets` gives up taking the fills in order. Assets past the offers' size
 * are priced at the best offer.
 * @internal
 */
const walkSellAssets = ({ fills, bestPrice }: TakerBook, assets: bigint) => {
  let remaining = assets;
  let units = 0n;
  for (const fill of fills) {
    const proceeds = MathLib.mulDivDown(fill.units, fill.price, MathLib.WAD);
    if (proceeds >= remaining) {
      return units + MathLib.mulDivUp(remaining, MathLib.WAD, fill.price);
    }
    units += fill.units;
    remaining -= proceeds;
  }
  return units + MathLib.mulDivUp(remaining, MathLib.WAD, bestPrice);
};

/** Returns the bound that is too loose with the tightest value still accepted. @internal */
const getLooseBound = (
  params: MidnightTakeBoundParams,
  book: TakerBook,
):
  | { readonly field: MidnightTakeBoundTooLooseError['field']; value: bigint; limit: bigint }
  | undefined => {
  const { referralFeePct } = params;
  if (params.side === 'buy') {
    const { target } = params;
    if (target.type === 'assets') {
      const netAssets =
        target.assets - MathLib.mulDivDown(target.assets, referralFeePct, MathLib.WAD);
      // The par repay fills whatever the offers leave, so par bounds the whole target.
      const limit = subTolerance(params.repayEnabled ? netAssets : walkBuyAssets(book, netAssets));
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
        netAssets: params.repayEnabled ? units : walkBuyUnits(book, units),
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
    const grossAssets = walkSellUnits(book, target.units);
    const limit = subTolerance(
      grossAssets - MathLib.mulDivDown(grossAssets, referralFeePct, MathLib.WAD),
    );
    return target.minSellerAssets < limit
      ? { field: 'target.minSellerAssets', value: target.minSellerAssets, limit }
      : undefined;
  }
  const limit = addTolerance(
    walkSellAssets(book, grossFromNetAssets({ netAssets: target.assets, referralFeePct })),
  );
  return target.maxUnits > limit
    ? { field: 'target.maxUnits', value: target.maxUnits, limit }
    : undefined;
};

/**
 * Rejects a Midnight take whose slippage bound is more than `MIDNIGHT_MAX_TAKE_SLIPPAGE` looser
 * than the outcome of filling it across the supplied offers, best price first.
 *
 * The reference walks the passed offers with positive units and a positive in-range tick price,
 * each adjusted by `settlementFee` and taken up to its `units`, as MidnightBundlesV2 and
 * MidnightAdapterBundlesV1 cap each fill. Sorting by price makes the reference the best outcome the
 * supplied offers allow, whatever their order in the calldata; a fill past the offers' size is
 * priced at the best offer. The walk is never stricter than pricing the whole target at the best
 * offer, and rounds in the caller's favour by at most one unit per offer. Pass only the offers that
 * can still fill when that is known. A buy with `repayEnabled` uses par, the price of its direct
 * repay; otherwise an assets buy expects no more units than the offers hold. Sells ignore credit
 * withdrawn at par, which only loosens the reference. The check is skipped when no offer prices a
 * fill, for a `units: maxUint256` buy without `debt`, and for a `units: maxUint256` sell.
 *
 * @param params - Offers, target, referral fee and the settlement fee to assume.
 * @returns Nothing when the bound is within the tolerance.
 * @throws {MidnightReferralFeePctExceededError} when `referralFeePct` is above the SDK cap, on every
 *   target type.
 * @throws {MidnightTakeBoundTooLooseError} when `minUnits` or `minSellerAssets` is below, or
 *   `maxBuyerAssets` or `maxUnits` is above, the outcome of the walk by more than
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
  const fills = getTakerFills(params);
  // A repay-enabled buy fills at par whatever the offers, so it is bounded without them.
  const bestPrice = params.side === 'buy' && params.repayEnabled ? MathLib.WAD : fills[0]?.price;
  if (bestPrice === undefined) {
    return;
  }
  const sumUnits = (offers: readonly { readonly units: bigint }[]) =>
    offers.reduce((total, { units }) => total + units, 0n);
  const unpricedUnits = sumUnits(params.takeableOffers) - sumUnits(fills);
  const loose = getLooseBound(params, { fills, bestPrice, unpricedUnits });
  if (loose) {
    throw new MidnightTakeBoundTooLooseError(loose);
  }
};
