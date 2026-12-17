import { fc, test as propTest } from '@fast-check/vitest';
import { MathLib } from '@morpho-org/blue-sdk';
import { MAX_TICK, TickLib } from '@morpho-org/midnight-sdk';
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

  describe('size-aware reference', () => {
    const shallowUnits = parseEther('100');
    const shallowBest = [offer(WORSE_BUY_TICK), offer(BEST_TICK, shallowUnits)];
    const worsePrice = TickLib.tickToPrice(WORSE_BUY_TICK);
    const bestAssets = MathLib.mulDivDown(shallowUnits, price, MathLib.WAD);

    test('behavior: a sell that crosses past a shallow best offer is bounded by the walk', () => {
      const walked = shallowUnits + MathLib.mulDivUp(assets - bestAssets, MathLib.WAD, worsePrice);
      const limit = walked + tolerance(walked);
      expect(limit).toBeGreaterThan(sellAssetsLimit);
      const run = (maxUnits: bigint) =>
        sell({ takeableOffers: shallowBest, target: { type: 'assets', assets, maxUnits } });
      expect(() => run(walked)).not.toThrow();
      expect(() => run(limit)).not.toThrow();
      expect(() => run(limit + 1n)).toThrow(
        expect.objectContaining({ field: 'target.maxUnits', limit }),
      );
    });

    test('behavior: a units sell sums each offer up to its size', () => {
      const walked = bestAssets + MathLib.mulDivDown(units - shallowUnits, worsePrice, MathLib.WAD);
      const limit = walked - tolerance(walked);
      const run = (minSellerAssets: bigint) =>
        sell({ takeableOffers: shallowBest, target: { type: 'units', units, minSellerAssets } });
      expect(() => run(limit)).not.toThrow();
      expect(() => run(limit - 1n)).toThrow(
        expect.objectContaining({ field: 'target.minSellerAssets', limit }),
      );
    });

    test('behavior: buys walk the cheapest offers first', () => {
      const shallowSell = [offer(WORSE_SELL_TICK), offer(BEST_TICK, shallowUnits)];
      const worseSellPrice = TickLib.tickToPrice(WORSE_SELL_TICK);
      const cost =
        MathLib.mulDivUp(shallowUnits, price, MathLib.WAD) +
        MathLib.mulDivUp(units - shallowUnits, worseSellPrice, MathLib.WAD);
      const unitsLimit = cost + tolerance(cost);
      expect(() =>
        buy({
          takeableOffers: shallowSell,
          target: { type: 'units', units, maxBuyerAssets: unitsLimit },
        }),
      ).not.toThrow();
      expect(() =>
        buy({
          takeableOffers: shallowSell,
          target: { type: 'units', units, maxBuyerAssets: unitsLimit + 1n },
        }),
      ).toThrow(expect.objectContaining({ field: 'target.maxBuyerAssets', limit: unitsLimit }));

      const spentOnBest = MathLib.mulDivUp(shallowUnits, price, MathLib.WAD);
      const received =
        shallowUnits + MathLib.mulDivDown(assets - spentOnBest, MathLib.WAD, worseSellPrice);
      const assetsLimit = received - tolerance(received);
      expect(() =>
        buy({
          takeableOffers: shallowSell,
          target: { type: 'assets', assets, minUnits: assetsLimit - 1n },
        }),
      ).toThrow(expect.objectContaining({ field: 'target.minUnits', limit: assetsLimit }));
    });

    test('behavior: the calldata order of the offers does not change the reference', () => {
      const target = { type: 'assets', assets, maxUnits: maxUint256 - 1n } as const;
      const limitOf = (takeableOffers: ReturnType<typeof offer>[]) => {
        try {
          sell({ takeableOffers, target });
        } catch (error) {
          return (error as MidnightTakeBoundTooLooseError).limit;
        }
        return undefined;
      };
      expect(limitOf(shallowBest)).toBeDefined();
      expect(limitOf([...shallowBest].reverse())).toBe(limitOf(shallowBest));
    });

    test('behavior: a fill past the offers is priced at the best offer', () => {
      const tiny = [offer(WORSE_BUY_TICK, 1n), offer(BEST_TICK, 1n)];
      const walked =
        MathLib.mulDivDown(1n, price, MathLib.WAD) +
        MathLib.mulDivDown(1n, worsePrice, MathLib.WAD) +
        MathLib.mulDivDown(units - 2n, price, MathLib.WAD);
      const limit = walked - tolerance(walked);
      const run = (minSellerAssets: bigint) =>
        sell({ takeableOffers: tiny, target: { type: 'units', units, minSellerAssets } });
      expect(() => run(limit)).not.toThrow();
      expect(() => run(limit - 1n)).toThrow(
        expect.objectContaining({ field: 'target.minSellerAssets', limit }),
      );
    });

    test('behavior: an assets buy never counts more units than its last offer holds', () => {
      const oneUnit = [offer(3_000n, 1n)];
      expect(() =>
        buy({ takeableOffers: oneUnit, target: { type: 'assets', assets: 1n, minUnits: 1n } }),
      ).not.toThrow();
    });

    test('behavior: equal-priced offers give the same reference in any calldata order', () => {
      const target = { type: 'units', units: 102n, minSellerAssets: 0n } as const;
      const limitOf = (takeableOffers: ReturnType<typeof offer>[]) => {
        try {
          sell({ takeableOffers, target: { ...target, minSellerAssets: 0n } });
        } catch (error) {
          return (error as MidnightTakeBoundTooLooseError).limit;
        }
        return 0n;
      };
      const split = [offer(BEST_TICK, 1n), offer(BEST_TICK, 102n)];
      expect(limitOf(split)).toBe(limitOf([...split].reverse()));
      expect(limitOf(split)).toBe(limitOf([offer(BEST_TICK, 103n)]));
    });

    test('behavior: an assets buy counts tick-0 depth as capacity at the best price', () => {
      const settlementFee = MIDNIGHT_MAX_SETTLEMENT_FEE;
      const buyerPrice = price + settlementFee;
      const zeroDepth = [offer(BEST_TICK, 1n), offer(0n, parseEther('25000'))];
      const spent = MathLib.mulDivUp(1n, buyerPrice, MathLib.WAD);
      const received = 1n + MathLib.mulDivDown(assets - spent, MathLib.WAD, buyerPrice);
      const limit = received - tolerance(received);
      const run = (minUnits: bigint) =>
        buy({
          settlementFee,
          takeableOffers: zeroDepth,
          target: { type: 'assets', assets, minUnits },
        });
      expect(() => run(limit)).not.toThrow();
      expect(() => run(limit - 1n)).toThrow(
        expect.objectContaining({ field: 'target.minUnits', limit }),
      );
      expect(() => run(1n)).toThrow(MidnightTakeBoundTooLooseError);
    });

    test('behavior: a sell walks offers by gross price when the fee fallback applies', () => {
      const settlementFee = MIDNIGHT_MAX_SETTLEMENT_FEE;
      const aboveFee = 2_320n;
      const belowFee = 2_300n;
      expect(TickLib.tickToPrice(aboveFee)).toBeGreaterThan(settlementFee);
      expect(TickLib.tickToPrice(belowFee)).toBeLessThanOrEqual(settlementFee);
      const book = [offer(BEST_TICK, 1n), offer(belowFee, units), offer(aboveFee, units)];
      const bestNet = price - settlementFee;
      const walked =
        MathLib.mulDivDown(1n, bestNet, MathLib.WAD) +
        MathLib.mulDivDown(units - 1n, TickLib.tickToPrice(aboveFee) - settlementFee, MathLib.WAD);
      const limit = walked - tolerance(walked);
      expect(() =>
        sell({
          settlementFee,
          takeableOffers: book,
          target: { type: 'units', units, minSellerAssets: limit - 1n },
        }),
      ).toThrow(expect.objectContaining({ field: 'target.minSellerAssets', limit }));
    });

    const offersArb = fc.array(
      fc.record({
        units: fc.bigInt({ min: 1n, max: 10n ** 30n }),
        offer: fc.record({ tick: fc.bigInt({ min: 1n, max: BigInt(MAX_TICK) }) }),
      }),
      { minLength: 1, maxLength: 6 },
    );
    const amountArb = fc.bigInt({ min: 1n, max: 10n ** 30n });
    const feeArb = fc.constantFrom(0n, MIDNIGHT_MAX_SETTLEMENT_FEE);
    type Offers = { units: bigint; offer: { tick: bigint } }[];
    const limitOf = (run: () => void) => {
      try {
        run();
      } catch (error) {
        if (error instanceof MidnightTakeBoundTooLooseError) {
          return error.limit;
        }
        throw error;
      }
      return undefined;
    };
    // The limits of the best-price reference this PR replaced, computed independently of the walk.
    const bestPriceLimits = (takeableOffers: Offers, amount: bigint, settlementFee: bigint) => {
      const prices = takeableOffers
        .filter(({ units: offerUnits }) => offerUnits > 0n)
        .map(({ offer: { tick } }) => TickLib.tickToPrice(tick))
        .filter((tickPrice) => tickPrice > 0n);
      const bestSell = MathLib.max(...prices);
      const sellPrice = settlementFee >= bestSell ? bestSell : bestSell - settlementFee;
      const buyPrice = MathLib.min(MathLib.min(...prices) + settlementFee, MathLib.WAD);
      const total = takeableOffers.reduce((sum, { units: offerUnits }) => sum + offerUnits, 0n);
      const up = (value: bigint) => value + tolerance(value);
      const down = (value: bigint) => value - tolerance(value);
      return [
        up(MathLib.mulDivUp(amount, MathLib.WAD, sellPrice)),
        down(MathLib.mulDivDown(amount, sellPrice, MathLib.WAD)),
        up(MathLib.mulDivUp(amount, buyPrice, MathLib.WAD)),
        down(MathLib.min(MathLib.mulDivDown(amount, MathLib.WAD, buyPrice), total)),
      ];
    };

    propTest.prop([offersArb, amountArb, feeArb], { numRuns: 1_000 })(
      'property: the walk is never stricter than the whole target at the best offer',
      (takeableOffers, amount, settlementFee) => {
        fc.pre(takeableOffers.some(({ offer: { tick } }) => TickLib.tickToPrice(tick) > 0n));
        const cases = [
          (offers: Offers) => () =>
            sell({
              takeableOffers: offers,
              settlementFee,
              target: { type: 'assets', assets: amount, maxUnits: maxUint256 },
            }),
          (offers: Offers) => () =>
            sell({
              takeableOffers: offers,
              settlementFee,
              target: { type: 'units', units: amount, minSellerAssets: 0n },
            }),
          (offers: Offers) => () =>
            buy({
              takeableOffers: offers,
              settlementFee,
              target: { type: 'units', units: amount, maxBuyerAssets: maxUint256 },
            }),
          (offers: Offers) => () =>
            buy({
              takeableOffers: offers,
              settlementFee,
              target: { type: 'assets', assets: amount, minUnits: 0n },
            }),
        ];
        cases.forEach((build, index) => {
          const isMax = index === 0 || index === 2;
          // An accepted probe means the limit is at least maxUint256 or at most zero.
          const probe = isMax ? maxUint256 : 0n;
          const walked = limitOf(build(takeableOffers)) ?? probe;
          const best = bestPriceLimits(takeableOffers, amount, settlementFee)[index] ?? probe;
          if (isMax) {
            expect(walked).toBeGreaterThanOrEqual(best);
          } else {
            expect(walked).toBeLessThanOrEqual(best);
          }
        });
      },
    );
  });
});
