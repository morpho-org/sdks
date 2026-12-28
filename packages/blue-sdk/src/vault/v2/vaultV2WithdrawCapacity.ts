import { zeroAddress } from 'viem';

import type { AccrualVaultV2 } from './VaultV2.js';

import { type CapacityLimit, CapacityLimitReason } from '../../utils.js';

/**
 * Limits an already-valued Vault V2 exit by the idle assets and the configured liquidity adapter.
 *
 * @param vault - Vault V2 snapshot supplying the withdrawal liquidity.
 * @param assets - Assets represented by the shares, valued by the caller.
 * @returns Withdrawable assets, with `balance` winning ties with liquidity.
 * @internal
 */
export function limitVaultV2Withdrawal(
  {
    assetBalance,
    liquidityAdapter,
    accrualLiquidityAdapter,
    liquidityData,
  }: Readonly<
    Pick<
      AccrualVaultV2,
      'assetBalance' | 'liquidityAdapter' | 'accrualLiquidityAdapter' | 'liquidityData'
    >
  >,
  assets: bigint,
): CapacityLimit {
  let liquidity = assetBalance;
  if (liquidityAdapter !== zeroAddress && accrualLiquidityAdapter != null) {
    liquidity += accrualLiquidityAdapter.maxWithdraw(liquidityData).value;
  }

  return assets > liquidity
    ? { value: liquidity, limiter: CapacityLimitReason.liquidity }
    : { value: assets, limiter: CapacityLimitReason.balance };
}
