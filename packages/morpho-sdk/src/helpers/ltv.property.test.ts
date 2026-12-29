import { fc, test } from '@fast-check/vitest';
import { MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { describe, expect } from 'vitest';

import { UINT128_MAX } from '../../test/fixtures/properties.js';
import { getExecutionMaxLtv, getLtv, getSafeLtv } from './ltv.js';

const { WAD } = MathLib;

// The two LLTV buffers differ by 0.25%, so from 201 wei the gap they leave under the LLTV is wider than
// what getSafeLtv and getExecutionMaxLtv round away. LLTVs enabled on Blue and Midnight start above 1e17.
const MIN_BUFFERED_LLTV = 201n;
const lltvArbitrary = fc.oneof(
  fc.constantFrom(
    MIN_BUFFERED_LLTV,
    385_000_000_000_000_000n,
    625_000_000_000_000_000n,
    770_000_000_000_000_000n,
    860_000_000_000_000_000n,
    915_000_000_000_000_000n,
    945_000_000_000_000_000n,
    965_000_000_000_000_000n,
    980_000_000_000_000_000n,
    WAD - 1n,
  ),
  fc.bigInt({ min: MIN_BUFFERED_LLTV, max: 10_000n }),
  fc.bigInt({ min: MIN_BUFFERED_LLTV, max: WAD - 1n }),
);
const projectedLtv = fc.oneof(
  fc.constantFrom(0n, 1n, WAD, MathLib.MAX_UINT_256),
  fc.bigInt({ min: 0n, max: 2n * WAD }),
);

describe('getSafeLtv', () => {
  test.prop([lltvArbitrary], { numRuns: 1_000 })(
    'behavior: is the largest LTV at least 0.5% under the LLTV, always below it',
    (lltv) => {
      const safeLtv = getSafeLtv(lltv);
      expect(safeLtv).toBeLessThan(lltv);
      expect(safeLtv * 1_000n).toBeLessThanOrEqual(lltv * 995n);
      expect((safeLtv + 1n) * 1_000n).toBeGreaterThan(lltv * 995n);
    },
  );
});

describe('getLtv', () => {
  // bundles requireMaxLtv: borrowed(up) <= collateral.mulDivDown(price, 1e36).mulDivDown(maxLtv, 1e18).
  test.prop(
    [
      fc.record({
        borrowAssets: fc.bigInt({ min: 1n, max: UINT128_MAX }),
        collateral: fc.bigInt({ min: 0n, max: UINT128_MAX }),
        price: fc.bigInt({ min: 1n, max: ORACLE_PRICE_SCALE * 10n ** 12n }),
      }),
    ],
    { numRuns: 1_000 },
  )('behavior: is the smallest maxLtv the onchain check accepts', (position) => {
    const collateralValue = (position.collateral * position.price) / ORACLE_PRICE_SCALE;
    const ltv = getLtv(position);
    if (collateralValue === 0n) {
      expect(ltv).toBe(MathLib.MAX_UINT_256);
      return;
    }
    expect((collateralValue * ltv) / WAD).toBeGreaterThanOrEqual(position.borrowAssets);
    expect((collateralValue * (ltv - 1n)) / WAD).toBeLessThan(position.borrowAssets);
  });
});

describe('[INV-03] getExecutionMaxLtv', () => {
  test.prop([lltvArbitrary, projectedLtv], { numRuns: 1_000 })(
    'behavior: capped at the safe LTV, is always below the LLTV',
    (lltv, ltv) => {
      expect(getExecutionMaxLtv({ ltv, cap: getSafeLtv(lltv) })).toBeLessThan(lltv);
    },
  );

  // SDK divergence: both divisions round up, so at an LLTV of 200 wei or less the limit reaches the LLTV.
  test.fails.prop([fc.bigInt({ min: 2n, max: MIN_BUFFERED_LLTV - 1n })], {
    numRuns: 1_000,
    examples: [[2n], [200n]],
  })('behavior: capped at the safe LTV, is below an LLTV of 200 wei or less', (lltv) => {
    const cap = getSafeLtv(lltv);
    expect(getExecutionMaxLtv({ ltv: cap, cap })).toBeLessThan(lltv);
  });

  test.prop([lltvArbitrary, projectedLtv, projectedLtv], { numRuns: 1_000 })(
    'behavior: covers an accepted projected LTV, adds at most the execution buffer and never decreases with the LTV',
    (lltv, first, second) => {
      const cap = getSafeLtv(lltv);
      const accepted = MathLib.min(first, cap);
      const maxLtv = getExecutionMaxLtv({ ltv: accepted, cap });
      expect(maxLtv).toBeGreaterThanOrEqual(accepted);
      // maxLtv = ceil(ltv / 0.99) at most, so (maxLtv - 1) * 0.99 is below the projected LTV.
      expect((maxLtv - 1n) * 99n).toBeLessThan(accepted * 100n);
      const [low, high] = first < second ? [first, second] : [second, first];
      expect(getExecutionMaxLtv({ ltv: low, cap })).toBeLessThanOrEqual(
        getExecutionMaxLtv({ ltv: high, cap }),
      );
    },
  );
});
