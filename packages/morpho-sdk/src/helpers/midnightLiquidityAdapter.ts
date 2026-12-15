import type { AccrualVaultV2 } from '@morpho-org/blue-sdk';

import { InputExceedsMaxError } from '../types/error.js';

/**
 * @internal Midnight adapters revert vault-initiated `allocate` (`SelfAllocationOnly`), so a vault
 * routing liquidity through one accepts no deposit, including a Vault V1 migration's deposit. Exits
 * are served from idle assets plus what the adapter's `withdrawToVault` path can withdraw from the
 * liquidity market.
 * @param vaultData - Accrual Vault V2 snapshot to inspect.
 * @returns Whether the vault's liquidity adapter is a Midnight adapter.
 */
export const isMidnightLiquidityAdapter = (vaultData: AccrualVaultV2) =>
  vaultData.accrualLiquidityAdapter?.type === 'VaultV2MidnightAdapter';

const midnightWithdrawLiquidity = (vaultData: AccrualVaultV2) =>
  vaultData.assetBalance +
  (vaultData.accrualLiquidityAdapter?.maxWithdraw(vaultData.liquidityData).value ?? 0n);

/** @internal Rejects funding a vault whose Midnight liquidity adapter cannot allocate deposits. */
export function validateMidnightVaultDeposit(
  vaultData: AccrualVaultV2,
  {
    field,
    assets,
  }: { readonly field: 'assets' | 'amount' | 'nativeAmount'; readonly assets: bigint },
): void {
  if (isMidnightLiquidityAdapter(vaultData)) {
    throw new InputExceedsMaxError({ field, value: assets, max: 0n });
  }
}

/** @internal Checks a withdrawal against the idle and withdrawable Midnight liquidity. */
export function validateMidnightVaultWithdraw(
  vaultData: AccrualVaultV2,
  { field, assets }: { readonly field: 'assets' | 'amount'; readonly assets: bigint },
): void {
  if (!isMidnightLiquidityAdapter(vaultData)) {
    return;
  }
  const available = midnightWithdrawLiquidity(vaultData);
  if (assets > available) {
    throw new InputExceedsMaxError({ field, value: assets, max: available });
  }
}

/** @internal Checks a redemption against liquidity after accruing to the reference timestamp. */
export function validateMidnightVaultRedeem(
  vaultData: AccrualVaultV2,
  { shares, now }: { readonly shares: bigint; readonly now: bigint },
): void {
  if (!isMidnightLiquidityAdapter(vaultData)) {
    return;
  }
  const { vault: accrued } = vaultData.accrueInterest(now);
  const liquidity = midnightWithdrawLiquidity(accrued);
  if (accrued.toAssets(shares) > liquidity) {
    throw new InputExceedsMaxError({
      field: 'shares',
      value: shares,
      max: accrued.toShares(liquidity + 1n, 'Up') - 1n,
    });
  }
}
