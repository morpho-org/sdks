import type { AccrualVaultV2 } from "@morpho-org/blue-sdk";

/**
 * @internal Midnight adapters revert vault-initiated `allocate` (`SelfAllocationOnly`), so a vault
 * routing liquidity through one accepts no deposit, including a Vault V1 migration's deposit. Exits
 * are served from idle assets plus what the adapter's `withdrawToVault` path can withdraw from the
 * liquidity market.
 * @param vaultData - Accrual Vault V2 snapshot to inspect.
 * @returns Whether the vault's liquidity adapter is a Midnight adapter.
 */
export const isMidnightLiquidityAdapter = (vaultData: AccrualVaultV2) =>
  vaultData.accrualLiquidityAdapter?.type === "VaultV2MidnightAdapter";
