import { fc, test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';

import { amount, total } from '../__test__/arbitraries.js';
import {
  accrualPosition,
  marketParams,
  vaultInput,
  vaultMarketConfig,
} from '../__test__/fixtures.js';
import { min, toAssetsDown, toAssetsUp } from '../__test__/morphoModel.js';
import { AccrualVault, Vault } from './Vault.js';
import { VaultUtils } from './VaultUtils.js';

// MetaMorpho.sol: previewDeposit / previewMint / previewWithdraw rounding.
describe('Vault', () => {
  test.prop([amount, total, total, fc.bigInt({ min: 0n, max: 18n })], {
    numRuns: 1_000,
  })('default', (value, totalAssets, totalSupply, decimalsOffset) => {
    const vault = new Vault(vaultInput({ totalAssets, totalSupply, decimalsOffset }));
    const totals = { totalAssets, totalSupply, decimalsOffset };

    expect(vault.toAssets(value)).toBe(VaultUtils.toAssets(value, totals, 'Down'));
    expect(vault.toShares(value)).toBe(VaultUtils.toShares(value, totals, 'Up'));
  });

  test.prop([amount, total, total, fc.bigInt({ min: 0n, max: 18n })], {
    numRuns: 1_000,
  })(
    'behavior: wrapped conversions use preview rounding',
    (value, totalAssets, totalSupply, decimalsOffset) => {
      const vault = new Vault(vaultInput({ totalAssets, totalSupply, decimalsOffset }));
      const totals = { totalAssets, totalSupply, decimalsOffset };

      expect(vault.toWrappedExactAmountIn(value)).toBe(VaultUtils.toShares(value, totals, 'Down'));
      expect(vault.toUnwrappedExactAmountIn(value)).toBe(
        VaultUtils.toAssets(value, totals, 'Down'),
      );
      expect(vault.toWrappedExactAmountOut(value)).toBe(VaultUtils.toAssets(value, totals, 'Up'));
      expect(vault.toUnwrappedExactAmountOut(value)).toBe(VaultUtils.toShares(value, totals, 'Up'));
    },
  );
});

const allocation = fc
  .record({
    totalSupplyAssets: total,
    totalSupplyShares: total,
    borrowRaw: total,
    sharesRaw: total,
    cap: amount,
    queued: fc.boolean(),
  })
  .map(({ borrowRaw, sharesRaw, ...state }) => ({
    ...state,
    totalBorrowAssets: borrowRaw % (state.totalSupplyAssets + 1n),
    supplyShares: sharesRaw % (state.totalSupplyShares + 1n),
  }));
type Allocation = typeof allocation extends fc.Arbitrary<infer T> ? T : never;
const allocations = fc.array(allocation, { minLength: 1, maxLength: 3 });

const accrualVault = (entries: readonly Allocation[], totalSupply = 0n) => {
  const markets = entries.map((entry, index) => {
    const position = accrualPosition(
      { supplyShares: entry.supplyShares, borrowShares: 0n },
      {
        params: marketParams({ lltv: BigInt(index + 1) }),
        totalSupplyAssets: entry.totalSupplyAssets,
        totalSupplyShares: entry.totalSupplyShares,
        totalBorrowAssets: entry.totalBorrowAssets,
      },
    );
    return {
      position,
      queued: entry.queued,
      config: vaultMarketConfig(position.marketId, { cap: entry.cap }),
    };
  });
  return new AccrualVault(
    vaultInput({
      totalSupply,
      supplyQueue: markets.flatMap(({ queued, config }) => (queued ? [config.marketId] : [])),
    }),
    markets,
  );
};

// MetaMorpho.sol _supplyMorpho: toSupply = cap.zeroFloorSub(supplyShares.toAssetsUp(...)) per queued market.
const onchainMaxDeposit = (entries: readonly Allocation[]) =>
  entries.reduce((sum, { queued, cap, ...state }) => {
    const supplied = toAssetsUp(
      state.supplyShares,
      state.totalSupplyAssets,
      state.totalSupplyShares,
    );
    return sum + (queued && cap > supplied ? cap - supplied : 0n);
  }, 0n);

describe('AccrualVault.maxDeposit', () => {
  test.prop([allocations, amount], {
    numRuns: 1_000,
    examples: [
      [
        [
          {
            totalSupplyAssets: 100n,
            totalSupplyShares: 99_000_000n,
            totalBorrowAssets: 0n,
            supplyShares: 1_500_000n,
            cap: 10n,
            queued: true,
          },
        ],
        10n,
      ],
    ],
  })(
    'behavior: is exactly what the contract accepts, up to the requested amount',
    (entries, assets) => {
      expect(accrualVault(entries).maxDeposit(assets).value).toBe(
        min(assets, onchainMaxDeposit(entries)),
      );
    },
  );
});

// MetaMorpho.sol _withdrawMorpho: min(position rounded down, market liquidity) per market.
describe('AccrualVault.maxWithdraw', () => {
  test.prop([allocations, total, amount], { numRuns: 1_000 })(
    'behavior: is the shares rounded down, capped by what the markets can release',
    (entries, totalSupply, shares) => {
      const vault = accrualVault(entries, totalSupply);
      const releasable = entries.reduce(
        (sum, { supplyShares, totalSupplyAssets, totalSupplyShares, totalBorrowAssets }) =>
          sum +
          min(
            toAssetsDown(supplyShares, totalSupplyAssets, totalSupplyShares),
            totalSupplyAssets - totalBorrowAssets,
          ),
        0n,
      );
      const assets = VaultUtils.toAssets(shares, vault, 'Down');
      const { value } = vault.maxWithdraw(shares);

      expect(value).toBe(min(assets, releasable));
      expect(vault.toShares(value)).toBeLessThanOrEqual(shares);
    },
  );
});
