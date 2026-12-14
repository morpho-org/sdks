import type { Address } from 'viem';

import { ChainId, getChainAddress } from '@morpho-org/morpho-ts';
import { midnightAdapterAbi, midnightAdapterFactoryAbi } from '@morpho-org/morpho-ts/abis';
import { getErpcForkUrl } from '@morpho-org/test';
import {
  BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  createVaultV2MidnightAdapterFixture,
  MAX_MIDNIGHT_ADAPTER_MARKETS,
} from '@morpho-org/test/midnight';
import { createViemTest } from '@morpho-org/test/vitest';
import { keccak256 } from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  redactForkUrl: true,
});

const preDeploymentTest = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: 52_513_513n,
  redactForkUrl: true,
});

const factory: Address = '0x5ed176dcB65921A99F3b3883B14B7b1d3289cBf3';
// keccak256 of `MidnightAdapterFactory.deployedBytecode` from `forge build --locked` at
// morpho-org/deployments@a2921f15b4b4d0241d7b5fd462cf99656af06a81 (vault-v2@d3fd4417faddc0104590d9704496a4289c445a25),
// with both immutable references to `midnight` filled with the registered Base Midnight address.
const FACTORY_RUNTIME_CODE_HASH =
  '0xff79de0774fbf0abf252cec6fcc7fe45c3b5fcd2691ee634eaa1b25d079d3b30';

describe('Base MidnightAdapterFactory', () => {
  test('default: runs the deployments a2921f1 build bound to the registered Midnight', async ({
    client,
  }) => {
    const code = await client.getCode({ address: factory });

    expect(code).toBeDefined();
    expect(keccak256(code ?? '0x')).toBe(FACTORY_RUNTIME_CODE_HASH);
    expect(
      await client.readContract({
        address: factory,
        abi: midnightAdapterFactoryAbi,
        functionName: 'midnight',
      }),
    ).toBe(getChainAddress(ChainId.BaseMainnet, 'midnight'));
  });

  test('behavior: the fixture creates its adapters through the deployed factory', async ({
    client,
  }) => {
    const { adapters } = await createVaultV2MidnightAdapterFixture({
      client,
      asset: getChainAddress(ChainId.BaseMainnet, 'usdc'),
      salts: [`0x${'01'.padStart(64, '0')}`],
    });

    expect(keccak256((await client.getCode({ address: factory })) ?? '0x')).toBe(
      FACTORY_RUNTIME_CODE_HASH,
    );
    for (const { address } of adapters) {
      expect(
        await client.readContract({
          address: factory,
          abi: midnightAdapterFactoryAbi,
          functionName: 'isCreated',
          args: [address],
        }),
      ).toBe(true);
      expect(
        await client.readContract({ address, abi: midnightAdapterAbi, functionName: 'maxMarkets' }),
      ).toBe(BigInt(MAX_MIDNIGHT_ADAPTER_MARKETS));
    }
  });
});

describe('createVaultV2MidnightAdapterFixture before the factory deployment', () => {
  preDeploymentTest(
    'behavior: installs the pre-release factory at the deployed address',
    async ({ client }) => {
      expect(await client.getCode({ address: factory })).toBeUndefined();

      const first = await createVaultV2MidnightAdapterFixture({
        client,
        asset: getChainAddress(ChainId.BaseMainnet, 'usdc'),
        salts: [`0x${'01'.padStart(64, '0')}`],
      });
      const second = await createVaultV2MidnightAdapterFixture({
        client,
        asset: getChainAddress(ChainId.BaseMainnet, 'usdc'),
        vaultSalt: `0x${'02'.padStart(64, '0')}`,
        salts: [`0x${'03'.padStart(64, '0')}`],
      });
      const adapters = [...first.adapters, ...second.adapters];

      expect(second.vault).not.toBe(first.vault);
      expect(keccak256((await client.getCode({ address: factory })) ?? '0x')).not.toBe(
        FACTORY_RUNTIME_CODE_HASH,
      );
      for (const { address } of adapters) {
        expect(
          await client.readContract({
            address: factory,
            abi: midnightAdapterFactoryAbi,
            functionName: 'isCreated',
            args: [address],
          }),
        ).toBe(true);
      }
    },
  );
});
