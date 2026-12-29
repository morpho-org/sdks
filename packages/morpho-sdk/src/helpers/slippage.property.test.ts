import { fc, test } from '@fast-check/vitest';
import { type AccrualVault, AccrualVaultV2, MathLib } from '@morpho-org/blue-sdk';
import { describe, expect } from 'vitest';

import { UINT128_MAX } from '../../test/fixtures/properties.js';
import { MAX_ABSOLUTE_SHARE_PRICE, MAX_SLIPPAGE_TOLERANCE } from './constant.js';
import {
  computeMinForceWithdrawSharePrice,
  computeVaultMaxShareAllowance,
  computeVaultMaxSharePrice,
} from './slippage.js';

const { RAY, WAD } = MathLib;
const RAY_PER_WAD = RAY / WAD;
const DEADLINE = 1_900_000_000n;

const positive = fc.oneof(
  fc.constantFrom(1n, UINT128_MAX),
  fc.bigInt({ min: 1n, max: UINT128_MAX }),
);
const tolerance = fc.oneof(
  fc.constantFrom(0n, MAX_SLIPPAGE_TOLERANCE),
  fc.bigInt({ min: 0n, max: MAX_SLIPPAGE_TOLERANCE }),
);
const versions = ['MetaMorpho 1.0', 'MetaMorpho 1.1', 'Vault V2'] as const;
const version = fc.constantFrom(...versions);

/** Vault whose share preview is `current` in the snapshot and `accrued` at the deadline. */
const vault = (
  type: (typeof versions)[number],
  { current, accrued }: { readonly current: bigint; readonly accrued: bigint },
) =>
  type === 'Vault V2'
    ? (Object.assign(Object.create(AccrualVaultV2.prototype), {
        lastUpdate: 1_800_000_000n,
        toShares: () => current,
        accrueInterest: () => ({ vault: { toShares: () => accrued } }),
      }) as AccrualVaultV2)
    : ({
        lostAssets: type === 'MetaMorpho 1.1' ? 0n : undefined,
        toShares: () => current,
        accrueInterest: () => ({ toShares: () => accrued }),
      } as unknown as AccrualVault);

// VaultBundlesV1: require(assets.mulDivUp(1e27, shares) <= maxSharePriceE27).
describe('computeVaultMaxSharePrice', () => {
  test.prop([positive, positive, positive, tolerance, version], { numRuns: 1_000 })(
    'behavior: is the tolerated price at the fewest previewed shares rounded up, capped at 100 RAY',
    (assets, current, accrued, slippageTolerance, type) => {
      const maxSharePrice = computeVaultMaxSharePrice({
        vaultData: vault(type, { current, accrued }),
        deadline: DEADLINE,
        assets,
        slippageTolerance,
      });
      expect(maxSharePrice).toBeLessThanOrEqual(MAX_ABSOLUTE_SHARE_PRICE);
      const shares = MathLib.min(current, accrued);
      const tolerated = assets * (WAD + slippageTolerance) * RAY_PER_WAD;
      expect((maxSharePrice - 1n) * shares).toBeLessThan(tolerated);
      if (maxSharePrice === MAX_ABSOLUTE_SHARE_PRICE) {
        return;
      }
      expect(maxSharePrice * shares).toBeGreaterThanOrEqual(tolerated);
      for (const minted of [current, accrued]) {
        expect(MathLib.mulDivUp(assets, RAY, minted)).toBeLessThanOrEqual(maxSharePrice);
      }
    },
  );
});

describe('computeVaultMaxShareAllowance', () => {
  test.prop([positive, positive, positive, tolerance, version], { numRuns: 1_000 })(
    'behavior: is the smallest allowance covering the most previewed shares at the tolerated price',
    (assets, current, accrued, slippageTolerance, type) => {
      const allowance = computeVaultMaxShareAllowance({
        vaultData: vault(type, { current, accrued }),
        deadline: DEADLINE,
        assets,
        slippageTolerance,
      });
      const shares = MathLib.max(current, accrued);
      if (type === 'MetaMorpho 1.1') {
        expect(allowance).toBe(shares);
        return;
      }
      const priceFloor = WAD - slippageTolerance;
      expect(allowance * priceFloor).toBeGreaterThanOrEqual(shares * WAD);
      expect((allowance - 1n) * priceFloor).toBeLessThan(shares * WAD);
    },
  );
});

// VaultExitBundlesV1: require(withdrawn.mulDivDown(1e27, sharesBurnt) >= minSharePriceE27).
describe('computeMinForceWithdrawSharePrice', () => {
  test.prop([positive, positive, tolerance], { numRuns: 1_000 })(
    'behavior: is the tolerated price rounded down, never above the realized price',
    (withdrawnAssets, sharesBurnt, slippageTolerance) => {
      const tolerated = withdrawnAssets * (WAD - slippageTolerance) * RAY_PER_WAD;
      fc.pre(tolerated >= sharesBurnt);
      const minSharePrice = computeMinForceWithdrawSharePrice({
        withdrawnAssets,
        sharesBurnt,
        slippageTolerance,
      });
      expect(minSharePrice * sharesBurnt).toBeLessThanOrEqual(tolerated);
      expect((minSharePrice + 1n) * sharesBurnt).toBeGreaterThan(tolerated);
      expect(minSharePrice).toBeLessThanOrEqual(
        MathLib.mulDivDown(withdrawnAssets, RAY, sharesBurnt),
      );
    },
  );
});
