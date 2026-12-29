import { ChainId, MathLib } from '@morpho-org/blue-sdk';
import { vaults } from '@morpho-org/morpho-test';
import { maxUint256, zeroAddress } from 'viem';
import { describe, expect } from 'vitest';

import { fetchAccrualVault, fetchVault, metaMorphoAbi } from '../src/index.js';
import { test, testTreehouseEth, vaultV1DepositTest } from './setup.js';

const { steakUsdc } = vaults[ChainId.EthMainnet];

describe('AccrualVault', () => {
  test('should accrue same totalAssets', async ({ client }) => {
    const block = await client.getBlock();
    const [vault, accrualVault] = await Promise.all([
      fetchVault(steakUsdc.address, client, { blockNumber: block.number }),
      fetchAccrualVault(steakUsdc.address, client, {
        blockNumber: block.number,
      }),
    ]);
    const accruedVault = accrualVault.accrueInterest(block.timestamp);

    expect(vault.totalAssets).toEqual(accruedVault.totalAssets);
    expect(accrualVault.totalAssets).not.toEqual(accruedVault.totalAssets);
  });

  testTreehouseEth('should match onchain V1.1 lost-asset accounting', async ({ client }) => {
    const block = await client.getBlock();
    const address = '0x51056b3F809f4cFE17E1A8715B82f5dbbCA5a5A1';
    const [vault, accrualVault] = await Promise.all([
      fetchVault(address, client, { blockNumber: block.number }),
      fetchAccrualVault(address, client, { blockNumber: block.number }),
    ]);
    const allocatedAssets = [...accrualVault.allocations.values()].reduce(
      (total, { position }) => total + position.supplyAssets,
      0n,
    );
    const accruedVault = accrualVault.accrueInterest(block.timestamp);
    const accruedAllocatedAssets = [...accruedVault.allocations.values()].reduce(
      (total, { position }) => total + position.supplyAssets,
      0n,
    );
    const reaccruedVault = accruedVault.accrueInterest(block.timestamp);

    expect(vault.lostAssets).toBeGreaterThan(0n);
    expect(accrualVault.lostAssets).toBe(vault.lostAssets);
    const assetsWithStoredLosses = allocatedAssets + (vault.lostAssets ?? 0n);
    expect(accrualVault.totalAssets).toBe(
      assetsWithStoredLosses < vault.lastTotalAssets
        ? vault.lastTotalAssets
        : assetsWithStoredLosses,
    );
    expect(accruedVault.totalAssets).toBe(vault.totalAssets);
    expect(accruedVault.totalAssets).toBe(accruedAllocatedAssets + (accruedVault.lostAssets ?? 0n));
    expect(reaccruedVault.totalAssets).toBe(accruedVault.totalAssets);
    expect(reaccruedVault.totalSupply).toBe(accruedVault.totalSupply);
  });
});

describe('AccrualVault.maxDeposit', () => {
  // `roundedDown` is how far the limit would exceed the contract's if supplied assets were rounded down.
  vaultV1DepositTest.for([
    {
      name: 'V1.0, 1 market',
      address: '0xf24608E0CCb972b0b0f4A6446a0BBf58c701a026',
      queue: 1,
      roundedDown: 0n,
    },
    {
      name: 'V1.0, 2 markets',
      address: '0xc1256Ae5FF1cf2719D4937adb3bbCCab2E00A2Ca',
      queue: 2,
      roundedDown: 1n,
    },
    {
      name: 'V1.0, 6 markets',
      address: '0xbeeF010f9cb27031ad51e3333f9aF9C6B1228183',
      queue: 6,
      roundedDown: 5n,
    },
    {
      name: 'V1.1, 1 market',
      address: '0x6e6fcac197ee06d0164c0fBA218c7BcB878f9B5C',
      queue: 1,
      roundedDown: 0n,
    },
    {
      name: 'V1.1, 3 markets',
      address: '0x5435BC53f2C61298167cdB11Cdf0Db2BFa259ca0',
      queue: 3,
      roundedDown: 3n,
    },
    {
      name: 'V1.1, 6 markets',
      address: '0xBEEFE94c8aD530842bfE7d8B397938fFc1cb83b2',
      queue: 6,
      roundedDown: 5n,
    },
  ] as const)(
    'should match the onchain limit: $name',
    async ({ address, queue, roundedDown }, { client }) => {
      const { number: blockNumber, timestamp } = await client.getBlock();
      const vault = (await fetchAccrualVault(address, client, { blockNumber })).accrueInterest(
        timestamp,
      );
      const onchain = await client.readContract({
        address,
        abi: metaMorphoAbi,
        functionName: 'maxDeposit',
        args: [zeroAddress],
        blockNumber,
      });
      const roundedDownLimit = vault.supplyQueue.reduce((total, marketId) => {
        const { config, position } = vault.allocations.get(marketId)!;
        return total + MathLib.zeroFloorSub(config.cap, position.supplyAssets);
      }, 0n);

      expect(vault.supplyQueue).toHaveLength(queue);
      expect(roundedDownLimit - onchain).toBe(roundedDown);
      expect(vault.maxDeposit(maxUint256).value).toBe(onchain);
    },
  );

  vaultV1DepositTest.for([
    { name: 'V1.0', address: '0xbeeF010f9cb27031ad51e3333f9aF9C6B1228183' },
    { name: 'V1.1', address: '0x5435BC53f2C61298167cdB11Cdf0Db2BFa259ca0' },
  ] as const)(
    'should be depositable in full and not one unit more: $name',
    async ({ address }, { client }) => {
      const timestamp = (await client.getBlock()).timestamp + 12n;
      const vault = (await fetchAccrualVault(address, client)).accrueInterest(timestamp);
      const { value: limit } = vault.maxDeposit(maxUint256);
      const deposit = (assets: bigint) =>
        ({
          address,
          abi: metaMorphoAbi,
          functionName: 'deposit',
          args: [assets, client.account.address],
        }) as const;

      await client.deal({ erc20: vault.asset, amount: limit + 1n });
      await client.approve({ address: vault.asset, args: [address, limit + 1n] });
      await client.setNextBlockTimestamp({ timestamp });
      await client.mine({ blocks: 1 });

      await expect(client.simulateContract(deposit(limit + 1n))).rejects.toThrow('AllCapsReached');

      await client.setNextBlockTimestamp({ timestamp });
      const hash = await client.writeContract(deposit(limit));
      const receipt = await client.waitForTransactionReceipt({ hash });
      const { timestamp: depositTimestamp } = await client.getBlock({
        blockNumber: receipt.blockNumber,
      });

      expect(depositTimestamp).toBe(timestamp);
      expect(receipt.status).toBe('success');
      expect(
        await client.readContract({
          address,
          abi: metaMorphoAbi,
          functionName: 'maxDeposit',
          args: [zeroAddress],
        }),
      ).toBe(0n);
    },
  );
});
