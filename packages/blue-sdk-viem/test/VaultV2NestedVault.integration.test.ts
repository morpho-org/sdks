import { AccrualVaultV2MorphoVaultV1Adapter, addressesRegistry } from '@morpho-org/blue-sdk';
import { getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { type Address, createPublicClient, custom, erc20Abi } from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

import { QUERY_ADDRESS } from '../src/deployless.js';
import {
  fetchAccrualVaultV2,
  fetchAccrualVaultV2MorphoVaultV1Adapter,
  fetchVaultV2MorphoVaultV1Adapter,
  morphoVaultV1AdapterAbi,
  morphoVaultV1AdapterFactoryAbi,
  vaultV2Abi,
  vaultV2FactoryAbi,
} from '../src/index.js';

const parentVault = '0xefA40C84F1F2335a8599dD7686A28D2b6263B6ef';
const underlyingVault = '0x050cE30b927Da55177A4914EC73480238BAD56f0';
const blockNumber = 65_695_369n;

const test = createViemTest(base, {
  forkUrl: process.env.BASE_RPC_URL ?? getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: blockNumber,
  pruneHistory: false,
});

describe('MorphoVaultV1Adapter wrapping a Vault V2', () => {
  test.for([true, 'force', false, 'creation bytecode'] as const)(
    'reads the parent with deployless: %s',
    async (mode, { client }) => {
      const calls: { to?: Address }[] = [];
      const readClient =
        mode === 'creation bytecode'
          ? createPublicClient({
              chain: client.chain,
              transport: custom(
                {
                  async request({ method, params }) {
                    if (method === 'eth_call') {
                      calls.push(params?.[0]);
                      if (params?.[2]) {
                        throw Object.assign(new Error('state overrides not supported'), {
                          code: -32602,
                        });
                      }
                    }
                    return client.request({ method, params });
                  },
                },
                { retryCount: 0 },
              ),
            })
          : client;
      const adapterAddress = await client.readContract({
        address: addressesRegistry[base.id].morphoVaultV1AdapterFactory,
        abi: morphoVaultV1AdapterFactoryAbi,
        functionName: 'morphoVaultV1Adapter',
        args: [parentVault, underlyingVault],
        blockNumber,
      });
      const realAssets = await client.readContract({
        address: adapterAddress,
        abi: morphoVaultV1AdapterAbi,
        functionName: 'realAssets',
        blockNumber,
      });

      const vault = await fetchAccrualVaultV2(parentVault, readClient, {
        deployless: mode === 'creation bytecode' ? 'force' : mode,
        blockNumber,
      });
      if (mode === 'creation bytecode') {
        // The wrapper query retries with creation bytecode; the cached verdict sends the
        // wrapped vault's query straight to creation bytecode, then its four gates are read.
        expect(calls).toHaveLength(7);
        expect(calls[0]).toMatchObject({ to: QUERY_ADDRESS });
        expect(calls[1]).not.toHaveProperty('to');
        expect(calls[2]).not.toHaveProperty('to');
        for (const call of calls.slice(3)) {
          expect(call?.to?.toLowerCase()).toBe(underlyingVault.toLowerCase());
        }
      }
      const adapter = vault.accrualAdapters.find(({ address }) => address === adapterAddress);
      const { timestamp } = await client.getBlock({ blockNumber });
      expect(vault.address).toBe(parentVault);
      expect(adapter?.realAssets(timestamp)).toBe(realAssets);
      expect(adapter).toBeInstanceOf(AccrualVaultV2MorphoVaultV1Adapter);
      expect(adapter).toMatchObject({ underlyingVaultV2Assets: realAssets });
      expect(vault.accrualLiquidityAdapter).toBe(adapter);
      expect(adapter).toMatchObject({ accrualVaultV2: { address: underlyingVault } });
      expect(adapter?.maxWithdraw('0x').value).toBeGreaterThan(0n);
    },
  );

  test('deposits and redeems up to the reported capacity', async ({ client }) => {
    const vault = await fetchAccrualVaultV2(parentVault, client);
    const assets = vault.maxDeposit(10n ** 7n).value;
    expect(assets).toBe(10n ** 7n);

    await client.deal({ erc20: vault.asset, amount: assets });
    await client.approve({ address: vault.asset, args: [parentVault, assets] });
    await client.writeContract({
      address: parentVault,
      abi: vaultV2Abi,
      functionName: 'deposit',
      args: [assets, client.account.address],
    });

    const shares = await client.readContract({
      address: parentVault,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [client.account.address],
    });
    const after = await fetchAccrualVaultV2(parentVault, client);
    const { value: withdrawable } = after.maxWithdraw(shares);
    expect(withdrawable).toBeGreaterThan(0n);
    expect(withdrawable).toBe(after.toAssets(shares));

    await client.writeContract({
      address: parentVault,
      abi: vaultV2Abi,
      functionName: 'withdraw',
      args: [withdrawable, client.account.address, client.account.address],
    });
    expect(
      await client.readContract({
        address: vault.asset,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [client.account.address],
      }),
    ).toBe(withdrawable);
  });

  test('reads the adapter directly', async ({ client }) => {
    const { morphoVaultV1AdapterFactory, vaultV2Factory } = addressesRegistry[base.id];
    const adapterAddress = await client.readContract({
      address: morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'morphoVaultV1Adapter',
      args: [parentVault, underlyingVault],
      blockNumber,
    });
    expect(
      await client.readContract({
        address: vaultV2Factory,
        abi: vaultV2FactoryAbi,
        functionName: 'isVaultV2',
        args: [underlyingVault],
        blockNumber,
      }),
    ).toBe(true);
    const adapter = await fetchVaultV2MorphoVaultV1Adapter(adapterAddress, client, { blockNumber });
    expect(adapter.morphoVaultV1).toBe(underlyingVault);

    const accrualAdapter = await fetchAccrualVaultV2MorphoVaultV1Adapter(adapterAddress, client, {
      blockNumber,
    });
    expect(accrualAdapter.realAssets()).toBe(
      await client.readContract({
        address: adapterAddress,
        abi: morphoVaultV1AdapterAbi,
        functionName: 'realAssets',
        blockNumber,
      }),
    );
  });
});
