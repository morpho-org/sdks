import { fc, test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

import { inKindVaultV2Data } from '../../test/fixtures/inKindRedeem.js';
import { withMidnightAdapter } from '../../test/fixtures/vaultV2Midnight.js';
import { InputExceedsMaxError } from '../types/error.js';
import { validateMidnightVaultRedeem } from './midnightLiquidityAdapter.js';

const MAX = 10n ** 30n;
const assets = fc.oneof(fc.constantFrom(0n, 1n), fc.bigInt({ min: 0n, max: MAX }));

describe('validateMidnightVaultRedeem', () => {
  test.prop(
    [
      fc.record({
        assetBalance: assets,
        credit: assets,
        withdrawable: assets,
        totalSupply: fc.bigInt({ min: 1n, max: MAX }),
        virtualShares: fc.constantFrom(1n, 10n ** 6n, 10n ** 12n, 10n ** 18n),
      }),
    ],
    { numRuns: 1_000 },
  )(
    'behavior: the reported maximum is the largest redemption the liquidity covers',
    ({ credit, withdrawable, ...state }) => {
      const vaultData = withMidnightAdapter(
        inKindVaultV2Data({ ...state, supplyShares: 0n, totalAssets: state.assetBalance }),
        { liquidity: true, sole: true, credit, withdrawable },
      );
      const redeem = (shares: bigint) => () =>
        validateMidnightVaultRedeem(vaultData, { shares, now: vaultData.lastUpdate });
      const reported = () => {
        try {
          redeem(MAX ** 3n)();
        } catch (error) {
          if (error instanceof InputExceedsMaxError) return error.max;
          throw error;
        }
        throw new Error('expected a refusal');
      };
      const max = reported();

      expect(redeem(max)).not.toThrow();
      expect(redeem(max + 1n)).toThrow(InputExceedsMaxError);
    },
  );
});
