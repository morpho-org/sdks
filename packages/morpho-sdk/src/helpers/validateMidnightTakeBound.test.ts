import { MathLib } from '@morpho-org/blue-sdk';
import { TickLib } from '@morpho-org/midnight-sdk';
import { maxUint256, parseEther } from 'viem';
import { describe, expect, test } from 'vitest';

import { MidnightTakeBoundTooLooseError } from '../types/index.js';
import { MIDNIGHT_MAX_TAKE_SLIPPAGE } from './constant.js';
import {
  MIDNIGHT_MAX_SETTLEMENT_FEE,
  validateMidnightTakeBound,
} from './validateMidnightTakeBound.js';

const BEST_TICK = 4_000n;
const WORSE_SELL_TICK = 5_000n;
const WORSE_BUY_TICK = 3_000n;
const price = TickLib.tickToPrice(BEST_TICK);
const units = parseEther('1000');
const assets = parseEther('500');

const offer = (tick: bigint, offerUnits = units * 10n) => ({ units: offerUnits, offer: { tick } });
const sellOffers = [offer(WORSE_SELL_TICK), offer(BEST_TICK)];
const buyOffers = [offer(WORSE_BUY_TICK), offer(BEST_TICK)];

const tolerance = (value: bigint) =>
  MathLib.mulDivUp(value, MIDNIGHT_MAX_TAKE_SLIPPAGE, MathLib.WAD);

const buyUnitsLimit = (() => {
  const atPrice = MathLib.mulDivUp(units, price, MathLib.WAD);
  return atPrice + tolerance(atPrice);
})();
const buyAssetsLimit = (() => {
  const atPrice = MathLib.mulDivDown(assets, MathLib.WAD, price);
  return atPrice - tolerance(atPrice);
})();
const sellUnitsLimit = (() => {
  const atPrice = MathLib.mulDivDown(units, price, MathLib.WAD);
  return atPrice - tolerance(atPrice);
})();
const sellAssetsLimit = (() => {
  const atPrice = MathLib.mulDivUp(assets, MathLib.WAD, price);
  return atPrice + tolerance(atPrice);
})();

const buy = (
  overrides: Partial<Extract<Parameters<typeof validateMidnightTakeBound>[0], { side: 'buy' }>>,
) =>
  validateMidnightTakeBound({
    side: 'buy',
    target: { type: 'units', units, maxBuyerAssets: buyUnitsLimit },
    takeableOffers: sellOffers,
    referralFeePct: 0n,
    settlementFee: 0n,
    repayEnabled: false,
    ...overrides,
  });

const sell = (
  overrides: Partial<Extract<Parameters<typeof validateMidnightTakeBound>[0], { side: 'sell' }>>,
) =>
  validateMidnightTakeBound({
    side: 'sell',
    target: { type: 'units', units, minSellerAssets: sellUnitsLimit },
    takeableOffers: buyOffers,
    referralFeePct: 0n,
    settlementFee: 0n,
    ...overrides,
  });

describe('[INV-17] validateMidnightTakeBound', () => {
  test('default: accepts each bound exactly 10% from the best offer price', () => {
    expect(() => buy({})).not.toThrow();
    expect(() =>
      buy({ target: { type: 'assets', assets, minUnits: buyAssetsLimit } }),
    ).not.toThrow();
    expect(() => sell({})).not.toThrow();
    expect(() =>
      sell({ target: { type: 'assets', assets, maxUnits: sellAssetsLimit } }),
    ).not.toThrow();
  });

  test.each([
    {
      field: 'target.maxBuyerAssets',
      limit: buyUnitsLimit,
      run: (value: bigint) => buy({ target: { type: 'units', units, maxBuyerAssets: value } }),
      loose: buyUnitsLimit + 1n,
    },
    {
      field: 'target.minUnits',
      limit: buyAssetsLimit,
      run: (value: bigint) => buy({ target: { type: 'assets', assets, minUnits: value } }),
      loose: buyAssetsLimit - 1n,
    },
    {
      field: 'target.minSellerAssets',
      limit: sellUnitsLimit,
      run: (value: bigint) => sell({ target: { type: 'units', units, minSellerAssets: value } }),
      loose: sellUnitsLimit - 1n,
    },
    {
      field: 'target.maxUnits',
      limit: sellAssetsLimit,
      run: (value: bigint) => sell({ target: { type: 'assets', assets, maxUnits: value } }),
      loose: sellAssetsLimit + 1n,
    },
  ] as const)('error: $field one wei past the 10% limit', ({ field, limit, run, loose }) => {
    expect(() => run(loose)).toThrow(MidnightTakeBoundTooLooseError);
    expect(() => run(loose)).toThrow(expect.objectContaining({ field, value: loose, limit }));
  });

  test('error: the bounds of the reported finding', () => {
    expect(() => sell({ target: { type: 'units', units, minSellerAssets: 1n } })).toThrow(
      'Midnight "target.minSellerAssets" "1" is below',
    );
    expect(() => buy({ target: { type: 'assets', assets, minUnits: 1n } })).toThrow(
      MidnightTakeBoundTooLooseError,
    );
    expect(() =>
      buy({ target: { type: 'units', units, maxBuyerAssets: maxUint256 - 1n } }),
    ).toThrow(MidnightTakeBoundTooLooseError);
    expect(() => sell({ target: { type: 'assets', assets, maxUnits: maxUint256 - 1n } })).toThrow(
      MidnightTakeBoundTooLooseError,
    );
  });

  test('edge: a bound sized on a worse offer in the list is refused', () => {
    const atWorse = MathLib.mulDivDown(units, TickLib.tickToPrice(WORSE_BUY_TICK), MathLib.WAD);
    expect(atWorse).toBeLessThan(sellUnitsLimit);
    expect(() => sell({ target: { type: 'units', units, minSellerAssets: atWorse } })).toThrow(
      MidnightTakeBoundTooLooseError,
    );
  });

  test('edge: the settlement fee and the referral fee loosen the limit', () => {
    const maxBuyerAssets = buyUnitsLimit + 1n;
    const target = { type: 'units', units, maxBuyerAssets } as const;
    expect(() => buy({ target, settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE })).not.toThrow();
    expect(() => buy({ target, referralFeePct: parseEther('0.01') })).not.toThrow();
    const minSellerAssets = sellUnitsLimit - 1n;
    expect(() =>
      sell({
        target: { type: 'units', units, minSellerAssets },
        settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE,
      }),
    ).not.toThrow();
  });

  test('edge: a sell stays bounded when the settlement fee is at least the best price', () => {
    const settlementFee = TickLib.tickToPrice(BEST_TICK);
    expect(() =>
      sell({ settlementFee, target: { type: 'units', units, minSellerAssets: 1n } }),
    ).toThrow(MidnightTakeBoundTooLooseError);
    expect(() =>
      sell({ settlementFee, target: { type: 'units', units, minSellerAssets: sellUnitsLimit } }),
    ).not.toThrow();
  });

  test('edge: a repay-enabled buy is bounded against par', () => {
    const parLimit = units + tolerance(units);
    expect(() =>
      buy({ repayEnabled: true, target: { type: 'units', units, maxBuyerAssets: parLimit } }),
    ).not.toThrow();
    expect(() =>
      buy({
        repayEnabled: true,
        target: { type: 'units', units, maxBuyerAssets: parLimit + 1n },
      }),
    ).toThrow(MidnightTakeBoundTooLooseError);
  });

  test('edge: an assets buy expects no more units than the offers hold', () => {
    const held = 100n;
    expect(() =>
      buy({
        takeableOffers: [offer(BEST_TICK, held)],
        target: { type: 'assets', assets, minUnits: held - tolerance(held) },
      }),
    ).not.toThrow();
  });

  test('edge: skipped when no offer prices a fill or the size is unknown', () => {
    expect(() =>
      sell({ takeableOffers: [], target: { type: 'units', units, minSellerAssets: 1n } }),
    ).not.toThrow();
    expect(() =>
      sell({
        takeableOffers: [offer(BEST_TICK, 0n)],
        target: { type: 'units', units, minSellerAssets: 1n },
      }),
    ).not.toThrow();
    expect(() =>
      sell({ target: { type: 'units', units: maxUint256, minSellerAssets: 1n } }),
    ).not.toThrow();
    expect(() =>
      buy({ target: { type: 'units', units: maxUint256, maxBuyerAssets: maxUint256 - 1n } }),
    ).not.toThrow();
  });

  test('edge: a full-debt buy is sized on the supplied debt', () => {
    expect(() =>
      buy({
        debt: units,
        target: { type: 'units', units: maxUint256, maxBuyerAssets: buyUnitsLimit + 1n },
      }),
    ).toThrow(expect.objectContaining({ field: 'target.maxBuyerAssets', limit: buyUnitsLimit }));
  });
});
