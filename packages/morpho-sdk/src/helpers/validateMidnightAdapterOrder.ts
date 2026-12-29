import { MathLib } from '@morpho-org/blue-sdk';
import { TickLib } from '@morpho-org/midnight-sdk';
import { type Address, isAddressEqual, maxUint256 } from 'viem';

import type { MidnightTakeableOffer } from '../actions/midnight/types.js';
import type { MidnightAdapterBuyTarget } from '../types/index.js';
import type { MidnightAdapterSellTarget } from '../types/index.js';

import {
  InputExceedsMaxError,
  InvalidBigIntInputError,
  UnboundedMidnightTakeInputError,
} from '../types/index.js';
import {
  MidnightAdapterVaultMismatchError,
  MidnightAdapterOfferBelowMinPriceError,
  MidnightAdapterPriceLimitTooLooseError,
} from '../types/index.js';
import { MIDNIGHT_MAX_TAKE_SLIPPAGE } from './constant.js';
import { validateMidnightAddress } from './validateMidnightAccount.js';
import { validateMidnightUint128Field } from './validateMidnightBounds.js';
import { getTakerFills, MIDNIGHT_MAX_SETTLEMENT_FEE } from './validateMidnightTakeBound.js';
import { validatePositiveInput } from './validatePositiveInput.js';

/**
 * Rejects a non-bigint value before it reaches a comparison that would coerce it or an encoder that would fail opaquely.
 *
 * @internal
 */
export const requireAdapterBigInt = (field: string, value: unknown): void => {
  if (typeof value !== 'bigint') {
    throw new InvalidBigIntInputError(field, value);
  }
};

/**
 * Rejects a fill that takes zero units or a non-bigint amount, which calldata-verifier refuses. An empty list passes.
 *
 * @internal
 */
export const validateAdapterFillUnits = (
  takeableOffers: readonly Pick<MidnightTakeableOffer, 'units'>[],
): void => {
  for (const [index, { units }] of takeableOffers.entries()) {
    const field = `takeableOffers[${index}].units`;
    requireAdapterBigInt(field, units);
    validatePositiveInput(field, units);
  }
};

type AdapterOrder =
  | { readonly side: 'buy'; readonly target: MidnightAdapterBuyTarget }
  | { readonly side: 'sell'; readonly target: MidnightAdapterSellTarget };

/** Returns a target's amount and accepted shortfall with their field names. */
const targetAmounts = (target: AdapterOrder['target']) =>
  target.type === 'assets'
    ? ({
        amountField: 'target.assets',
        amount: target.assets,
        shortfallField: 'target.maxUnfilledAssets',
        shortfall: target.maxUnfilledAssets,
      } as const)
    : ({
        amountField: 'target.units',
        amount: target.units,
        shortfallField: 'target.maxUnfilledUnits',
        shortfall: target.maxUnfilledUnits,
      } as const);

const targetPrice = (order: AdapterOrder) =>
  order.side === 'buy'
    ? ({ field: 'target.maxBuyerPrice', price: order.target.maxBuyerPrice } as const)
    : ({ field: 'target.minSellerPrice', price: order.target.minSellerPrice } as const);

/**
 * Rejects an order amount, accepted shortfall or average price limit the bundle cannot protect the vault with. The
 * shortfall must stay below a finite target, or an order that fills nothing would succeed. A price is at most one
 * loan asset per unit, so a higher limit bounds nothing.
 *
 * @internal
 */
export const validateAdapterTarget = (order: AdapterOrder): void => {
  const { amountField, amount, shortfallField, shortfall } = targetAmounts(order.target);
  const { field: priceField, price } = targetPrice(order);
  requireAdapterBigInt(amountField, amount);
  requireAdapterBigInt(shortfallField, shortfall);
  requireAdapterBigInt(priceField, price);
  // `maxUint256` units is the bundle's sentinel for all the adapter's credit, which only a sell has.
  const sellAll = order.side === 'sell' && order.target.type === 'units' && amount === maxUint256;
  if (!sellAll) {
    if (order.target.type === 'units' && amount === maxUint256) {
      throw new UnboundedMidnightTakeInputError('target.units');
    }
    validatePositiveInput(amountField, amount);
    validateMidnightUint128Field(amountField, amount);
  }
  validateMidnightUint128Field(shortfallField, shortfall);
  if (!sellAll && shortfall >= amount) {
    throw new InputExceedsMaxError({ field: shortfallField, value: shortfall, max: amount - 1n });
  }
  validatePositiveInput(priceField, price);
  if (price > MathLib.WAD) {
    throw new InputExceedsMaxError({ field: priceField, value: price, max: MathLib.WAD });
  }
};

/**
 * Fill of `amount` of an order's target across the supplied offers, best price first: its units, and their WAD-scaled
 * loan-asset value. An order larger than its offers takes all of them. Undefined when no offer prices a fill.
 */
const referenceFill = (
  order: AdapterOrder,
  {
    takeableOffers,
    amount,
    maxUnits = maxUint256,
  }: {
    readonly takeableOffers: readonly MidnightTakeableOffer[];
    /** Part of the target the offers fill. */
    readonly amount: bigint;
    /** Most units the offers can take, such as the credit left after a par withdrawal. */
    readonly maxUnits?: bigint;
  },
): { readonly value: bigint; readonly units: bigint } | undefined => {
  const fills = getTakerFills({
    side: order.side,
    takeableOffers,
    settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE,
  });
  if (fills.length === 0) {
    return undefined;
  }
  const { WAD } = MathLib;
  const inAssets = order.target.type === 'assets';
  let remaining = amount;
  let value = 0n;
  let units = 0n;
  for (const fill of fills) {
    if (remaining <= 0n || units >= maxUnits) {
      break;
    }
    const taken = MathLib.min(
      MathLib.min(fill.units, maxUnits - units),
      inAssets ? MathLib.mulDivUp(remaining, WAD, fill.price) : remaining,
    );
    // Only sizes what is left to fill: `value` stays WAD-scaled, so rounding a tiny fill cannot distort its price.
    const paid =
      order.side === 'buy'
        ? MathLib.mulDivUp(taken, fill.price, WAD)
        : MathLib.mulDivDown(taken, fill.price, WAD);
    units += taken;
    value += taken * fill.price;
    remaining -= inAssets ? paid : taken;
  }
  return { value, units };
};

/**
 * Rejects an average price limit more than 10% looser than the reference fill of `amount`, and of the smallest fill the
 * shortfall accepts, which can need fewer and better offers. The error names the stricter of the two limits. Skipped
 * when no offer prices a fill.
 */
const requirePriceNear = (
  order: AdapterOrder,
  {
    takeableOffers,
    amount,
    maxUnits,
  }: {
    readonly takeableOffers: readonly MidnightTakeableOffer[];
    readonly amount: bigint;
    readonly maxUnits?: bigint;
  },
): void => {
  const smallest = MathLib.max(amount - targetAmounts(order.target).shortfall, 1n);
  const limits = [amount, smallest].flatMap((filled) => {
    const reference = referenceFill(order, { takeableOffers, amount: filled, maxUnits });
    if (reference === undefined) {
      return [];
    }
    const { value, units } = reference;
    return order.side === 'buy'
      ? MathLib.mulDivUp(value, MathLib.WAD + MIDNIGHT_MAX_TAKE_SLIPPAGE, units * MathLib.WAD)
      : MathLib.mulDivDown(value, MathLib.WAD - MIDNIGHT_MAX_TAKE_SLIPPAGE, units * MathLib.WAD);
  });
  if (limits.length === 0) {
    return;
  }
  const limit = order.side === 'buy' ? MathLib.min(...limits) : MathLib.max(...limits);
  const { field, price } = targetPrice(order);
  if (order.side === 'buy' ? price > limit : price < limit) {
    throw new MidnightAdapterPriceLimitTooLooseError({ field, value: price, limit });
  }
};

/**
 * Rejects an average price limit more than 10% looser than filling the order, or the smallest part of it the shortfall
 * accepts, across the supplied offers, best price first, at the largest settlement fee Midnight can charge. The
 * reference depends on the target and the offers only, never on the limit it judges. A sell of all the credit has no
 * known size here, so it is compared with all its offers. Skipped when no offer prices a fill, such as a sell without
 * offers, which only withdraws at par.
 *
 * @internal
 */
export const validateAdapterPriceLimit = (
  order: AdapterOrder & { readonly takeableOffers: readonly MidnightTakeableOffer[] },
): void =>
  requirePriceNear(order, {
    takeableOffers: order.takeableOffers,
    amount: targetAmounts(order.target).amount,
  });

/**
 * Rejects a sell offer priced below `minSellerPrice`. The bundle compares that floor with an average that counts credit
 * withdrawn at par at one asset per unit, so a repayment landing before execution can hide a sale below the floor. An
 * offer's price is fixed in the calldata. Reserve the maximum settlement fee even if the current fee is lower.
 *
 * @internal
 */
export const validateAdapterSellOfferPrices = ({
  target: { minSellerPrice },
  takeableOffers,
}: {
  readonly target: MidnightAdapterSellTarget;
  readonly takeableOffers: readonly MidnightTakeableOffer[];
}): void => {
  for (const [index, { offer }] of takeableOffers.entries()) {
    const price = MathLib.zeroFloorSub(
      TickLib.tickToPrice(offer.tick),
      MIDNIGHT_MAX_SETTLEMENT_FEE,
    );
    if (price < minSellerPrice) {
      throw new MidnightAdapterOfferBelowMinPriceError({ index, price, minSellerPrice });
    }
  }
};

/**
 * Repeats the 10% price check of a sell for the credit it can really sell to offers: what is left of the target and of
 * the credit after the par withdrawal, which can need fewer offers than the builder assumed. Skipped when par covers
 * the order or no offer prices a fill.
 *
 * @internal
 */
export const validateAdapterSellPriceForCredit = ({
  target,
  takeableOffers,
  credit,
  withdrawable,
}: {
  readonly target: MidnightAdapterSellTarget;
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  readonly credit: bigint;
  readonly withdrawable: bigint;
}): void => {
  const { amount: requested } = targetAmounts(target);
  const amount = requested === maxUint256 ? credit : requested;
  const par = MathLib.min(amount, credit, withdrawable);
  if (par === amount || par === credit) {
    return;
  }
  requirePriceNear(
    { side: 'sell', target },
    { takeableOffers, amount: amount - par, maxUnits: credit - par },
  );
};

/** Checks the order against the adapter's independently read parent vault. @internal */
export function validateAdapterParentVault(
  {
    vault,
    adapter,
    chainId,
  }: { readonly vault: Address; readonly adapter: Address; readonly chainId: number },
  parentVault: Address,
): void {
  validateMidnightAddress('parentVault', parentVault);
  if (!isAddressEqual(parentVault, vault)) {
    throw new MidnightAdapterVaultMismatchError({
      adapter,
      chainId,
      expected: vault,
      actual: parentVault,
    });
  }
}
