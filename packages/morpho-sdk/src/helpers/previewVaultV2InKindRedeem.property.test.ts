import { fc, test } from '@fast-check/vitest';
import { MathLib } from '@morpho-org/blue-sdk';
import { describe, expect } from 'vitest';

import { inKindVaultV2Data } from '../../test/fixtures/inKindRedeem.js';
import { previewVaultV2InKindRedeem } from './previewVaultV2InKindRedeem.js';

const { WAD } = MathLib;
const MAX = 10n ** 30n;
// vault-v2 ConstantsLib.sol MAX_FORCE_DEALLOCATE_PENALTY = 0.02e18.
const MAX_PENALTY = WAD / 50n;

// VaultV2.sol forceDeallocate: the exit pays assets plus assets.mulDivUp(penalty, WAD).
describe('previewVaultV2InKindRedeem', () => {
  test.prop(
    [
      fc.record({
        marketTotalAssets: fc.oneof(fc.constant(1n), fc.bigInt({ min: 1n, max: MAX })),
        adapterBps: fc.oneof(fc.constant(10_000n), fc.bigInt({ min: 1n, max: 10_000n })),
        assetBalance: fc.oneof(fc.constant(0n), fc.bigInt({ min: 0n, max: MAX })),
        penalty: fc.oneof(
          fc.constantFrom(0n, MAX_PENALTY),
          fc.bigInt({ min: 0n, max: MAX_PENALTY }),
        ),
      }),
    ],
    { numRuns: 1_000 },
  )(
    'behavior: maxExitAssets is the largest exit the idle assets and allocation cover, penalty included',
    ({ marketTotalAssets, adapterBps, assetBalance, penalty }) => {
      const marketTotalSupplyShares = marketTotalAssets * 10n ** 6n;
      const supplyShares = (marketTotalSupplyShares * adapterBps) / 10_000n;
      const allocation = MathLib.mulDivDown(
        supplyShares,
        marketTotalAssets + 1n,
        marketTotalSupplyShares + 10n ** 6n,
      );
      fc.pre(allocation > 0n);
      const vaultData = inKindVaultV2Data({
        supplyShares,
        penalty,
        assetBalance,
        totalAssets: assetBalance + allocation,
        marketTotalAssets,
        marketTotalBorrowAssets: 0n,
        marketTotalSupplyShares,
      });
      const [preview] = previewVaultV2InKindRedeem(vaultData, {
        requestedExitAssets: 4n * MAX,
        timestamp: 0n,
      });
      const { maxExitAssets, netAssets, feeAssets, idleAssets } = preview!;
      expect(idleAssets).toBe(assetBalance);
      expect(netAssets).toBe(allocation);
      expect(feeAssets).toBe(MathLib.mulDivUp(netAssets, penalty, WAD));
      expect(idleAssets + netAssets + feeAssets).toBeLessThanOrEqual(maxExitAssets);
      expect(
        MathLib.mulDivDown(maxExitAssets + 1n - assetBalance, WAD, WAD + penalty),
      ).toBeGreaterThan(allocation);
    },
  );
});
