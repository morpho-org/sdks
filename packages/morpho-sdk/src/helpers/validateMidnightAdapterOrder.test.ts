import { fc, test } from '@fast-check/vitest';
import { MathLib } from '@morpho-org/blue-sdk';
import { TickLib } from '@morpho-org/midnight-sdk';
import { describe, expect } from 'vitest';

import { midnightApiTake } from '../../test/fixtures/midnight.js';
import { MidnightAdapterPriceLimitTooLooseError } from '../types/index.js';
import { validateAdapterPriceLimit } from './validateMidnightAdapterOrder.js';
import { MIDNIGHT_MAX_SETTLEMENT_FEE } from './validateMidnightTakeBound.js';

const { WAD } = MathLib;
const UNITS = 1_000_000_000n;

const check = (
  side: 'buy' | 'sell',
  type: 'assets' | 'units',
  {
    amount,
    price,
    ticks,
    units = UNITS,
    shortfall = 0n,
  }: {
    readonly amount: bigint;
    readonly price: bigint;
    readonly ticks: readonly bigint[];
    /** Units of every offer, or of each one in order. */
    readonly units?: bigint | readonly bigint[];
    readonly shortfall?: bigint;
  },
) => {
  const takeableOffers = ticks.map((tick, index) => ({
    ...midnightApiTake({ buy: side === 'sell', tick }),
    units: typeof units === 'bigint' ? units : units[index]!,
  }));
  const size =
    type === 'assets'
      ? ({ type, assets: amount, maxUnfilledAssets: shortfall } as const)
      : ({ type, units: amount, maxUnfilledUnits: shortfall } as const);
  validateAdapterPriceLimit(
    side === 'buy'
      ? { side, target: { ...size, maxBuyerPrice: price }, takeableOffers }
      : { side, target: { ...size, minSellerPrice: price }, takeableOffers },
  );
};

describe('[INV-17] validateAdapterPriceLimit', () => {
  test.each([
    { side: 'buy', type: 'assets', ticks: [3_000n, 4_800n] },
    { side: 'buy', type: 'units', ticks: [3_000n, 4_800n] },
    { side: 'sell', type: 'assets', ticks: [4_800n, 2_800n] },
    { side: 'sell', type: 'units', ticks: [4_800n, 2_800n] },
  ] as const)(
    'default: a $side of $type the best offer covers accepts at most 10% off that offer',
    ({ side, type, ticks }) => {
      const gross = TickLib.tickToPrice(ticks[0]);
      const best =
        side === 'buy' ? gross + MIDNIGHT_MAX_SETTLEMENT_FEE : gross - MIDNIGHT_MAX_SETTLEMENT_FEE;
      const amount = MathLib.mulDivDown(UNITS / 2n, type === 'assets' ? best : WAD, WAD);
      const at = (percent: bigint) => () =>
        check(side, type, { amount, price: (best * percent) / 100n, ticks });

      expect(at(side === 'buy' ? 109n : 91n)).not.toThrow();
      expect(at(side === 'buy' ? 111n : 89n)).toThrow(MidnightAdapterPriceLimitTooLooseError);
    },
  );

  test.each([
    { side: 'buy', type: 'units', ticks: [3_371n, 3_372n, 4_800n], price: WAD },
    { side: 'buy', type: 'assets', ticks: [3_371n, 3_372n, 4_800n], price: WAD },
    { side: 'sell', type: 'units', ticks: [4_801n, 4_800n, 3_372n], price: WAD / 2n },
    { side: 'sell', type: 'assets', ticks: [4_801n, 4_800n, 3_372n], price: WAD / 2n },
  ] as const)(
    'error: MidnightAdapterPriceLimitTooLooseError when a wide shortfall accepts a small $side of $type, even behind a one-unit best offer',
    ({ side, type, ticks, price }) => {
      const amount = 1_000_000n;
      const order = { amount, price, ticks, units: [1n, 100_000n, 900_000n] };

      expect(() => check(side, type, order)).not.toThrow();
      expect(() => check(side, type, { ...order, shortfall: amount - 1n })).toThrow(
        MidnightAdapterPriceLimitTooLooseError,
      );
    },
  );

  test.prop(
    {
      side: fc.constantFrom('buy' as const, 'sell' as const),
      type: fc.constantFrom('assets' as const, 'units' as const),
      ticks: fc.array(fc.bigInt(1_000n, 5_000n), { minLength: 1, maxLength: 4 }),
      units: fc.bigInt(1n, 10n ** 24n),
      amount: fc.bigInt(1n, 10n ** 25n),
      shortfallPct: fc.bigInt(0n, 100n),
      price: fc.bigInt(1n, WAD),
    },
    { numRuns: 1_000 },
  )(
    'property: the reported limit is accepted, and one step looser is not',
    ({ side, type, price, shortfallPct, ...order }) => {
      const shortfall = ((order.amount - 1n) * shortfallPct) / 100n;
      const errorAt = (at: bigint) => {
        try {
          check(side, type, { ...order, shortfall, price: at });
        } catch (error) {
          return error;
        }
        return undefined;
      };
      const error = errorAt(price);
      fc.pre(error !== undefined);
      expect(error).toBeInstanceOf(MidnightAdapterPriceLimitTooLooseError);
      const { limit } = error as MidnightAdapterPriceLimitTooLooseError;

      expect(errorAt(limit)).toBeUndefined();
      expect(errorAt(side === 'buy' ? limit + 1n : limit - 1n)).toMatchObject({ limit });
    },
  );
});
