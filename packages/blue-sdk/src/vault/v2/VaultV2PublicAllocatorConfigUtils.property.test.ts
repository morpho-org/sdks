import { fc, test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

import { amount } from '../../__test__/arbitraries.js';
import { MathLib } from '../../math/MathLib.js';
import { VaultV2BlueMarketPublicAllocatorConfigUtils } from './VaultV2BlueMarketPublicAllocatorConfigUtils.js';
import { VaultV2BluePublicAllocatorConfigUtils } from './VaultV2BluePublicAllocatorConfigUtils.js';

describe('VaultV2BlueMarketPublicAllocatorConfigUtils.getMaxIn', () => {
  test.prop([amount, amount], { numRuns: 1_000 })(
    'behavior: fills the allocator cap exactly, zero at or above it',
    (absoluteCap, allocation) => {
      const maxIn = VaultV2BlueMarketPublicAllocatorConfigUtils.getMaxIn(
        { absoluteCap },
        allocation,
      );

      expect(allocation + maxIn).toBe(allocation < absoluteCap ? absoluteCap : allocation);
    },
  );
});

describe('VaultV2BluePublicAllocatorConfigUtils.getPenaltyAssets', () => {
  test.prop([amount, amount, fc.bigInt({ min: 0n, max: MathLib.WAD })], { numRuns: 1_000 })(
    'behavior: rounds up, so splitting a reallocation never lowers the penalty',
    (first, second, penalty) => {
      const penaltyOf = (assets: bigint) =>
        VaultV2BluePublicAllocatorConfigUtils.getPenaltyAssets({ penalty }, assets);
      const charged = penaltyOf(first);

      expect(charged * MathLib.WAD).toBeGreaterThanOrEqual(first * penalty);
      expect((charged - 1n) * MathLib.WAD).toBeLessThan(first * penalty);
      expect(charged + penaltyOf(second)).toBeGreaterThanOrEqual(penaltyOf(first + second));
    },
  );
});
