import {
  BASE_LEVERAGE_FORK_BLOCK,
  getErpcForkUrl,
  MAINNET_LEVERAGE_FORK_BLOCK,
} from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { type Chain, type Hex, hexToNumber, keccak256 } from 'viem';
import * as viemChains from 'viem/chains';
import { describe, expect, test } from 'vitest';

import { zeroExSettlerRegistryAbi } from '../src/abis.js';
import {
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
  ZERO_EX_SETTLER_REGISTRY_ADDRESS,
  ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE,
} from '../src/addresses.js';

const ALLOWANCE_HOLDER_CODE_HASH =
  '0x99f5e8edaceacfdd183eb5f1da8a7757b322495b80cf7928db289a1b1a09f799';

const FORK_BLOCKS: Record<number, bigint> = {
  1: MAINNET_LEVERAGE_FORK_BLOCK,
  10: 160_050_119n,
  56: 135_853_179n,
  130: 64_950_656n,
  137: 97_995_694n,
  143: 125_585_059n,
  480: 38_181_688n,
  999: 52_299_368n,
  4217: 50_915_337n,
  4663: 123_617_977n,
  5042: 33_251_409n,
  8453: BASE_LEVERAGE_FORK_BLOCK,
  42161: 527_734_823n,
  57073: 62_200_607n,
  59144: 32_716_430n,
};

/**
 * Unlike other hand-written fork suites, this one has no public RPC fallback for eRPC chains: without
 * `ERPC_SECRET` it checks only Ink and Linea, which the Morpho eRPC does not serve and which always fork
 * from their public RPCs, and warns with the skipped chains; in CI (`CI` set) a missing `ERPC_SECRET` fails the
 * suite instead. Set `ERPC_SECRET` to check every chain in ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS.
 */
const PUBLIC_RPC_CHAIN_IDS = new Set<number>([viemChains.ink.id, viemChains.linea.id]);

const chains: readonly Chain[] = Object.values(viemChains);

const readUpstreamChainId = async (url: string | undefined, chainId: string) => {
  if (url == null) {
    return undefined;
  }
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_chainId',
      params: [],
    }),
  });
  const { result, error } = (await response.json()) as {
    result?: Hex;
    error?: unknown;
  };
  expect(error, `eth_chainId on chain ${chainId}`).toBeUndefined();
  expect(result, `eth_chainId on chain ${chainId}`).toBeDefined();
  return hexToNumber(result!);
};

const skippedChainIds = Object.keys(FORK_BLOCKS)
  .map(Number)
  .filter(
    (chainId) =>
      !PUBLIC_RPC_CHAIN_IDS.has(chainId) &&
      getErpcForkUrl(chainId, process.env.ERPC_SECRET) == null,
  );

describe('0x AllowanceHolder chains', () => {
  test('behavior: skips no chain in CI, and names the chains it skips without ERPC_SECRET elsewhere', () => {
    if (process.env.CI) {
      expect(skippedChainIds, 'chains skipped without ERPC_SECRET').toEqual([]);
      return;
    }
    if (skippedChainIds.length > 0) {
      console.warn(
        `ERPC_SECRET is not set: skipping the 0x AllowanceHolder fork checks on chains ${skippedChainIds.join(', ')}.`,
      );
    }
  });

  test('behavior: pins a fork block for every AllowanceHolder chain', () => {
    expect(
      Object.keys(FORK_BLOCKS)
        .map(Number)
        .sort((a, b) => a - b),
    ).toEqual([...ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS].sort((a, b) => a - b));
  });

  for (const [chainId, forkBlockNumber] of Object.entries(FORK_BLOCKS)) {
    const chain = chains.find(({ id }) => id === Number(chainId));
    const usesPublicRpc = PUBLIC_RPC_CHAIN_IDS.has(Number(chainId));
    const forkUrl = usesPublicRpc
      ? chain?.rpcUrls.default.http[0]
      : getErpcForkUrl(Number(chainId), process.env.ERPC_SECRET);
    const chainTest = createViemTest(chain ?? viemChains.mainnet, {
      forkUrl,
      forkBlockNumber,
    });

    describe.skipIf(!usesPublicRpc && forkUrl == null)(
      `${chain?.name} (${chainId}) @ ${forkBlockNumber}`,
      () => {
        chainTest(
          'behavior: has AllowanceHolder, the Settler registry and a live taker Settler',
          async ({ client }) => {
            expect(chain).toBeDefined();
            expect(await readUpstreamChainId(forkUrl, chainId)).toBe(Number(chainId));

            const allowanceHolderCode = await client.getCode({
              address: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
            });
            expect(allowanceHolderCode).toBeDefined();
            expect(keccak256(allowanceHolderCode ?? '0x')).toBe(ALLOWANCE_HOLDER_CODE_HASH);
            expect(
              await client.getCode({
                address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
              }),
            ).toBeDefined();

            const settler = await client.readContract({
              address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
              abi: zeroExSettlerRegistryAbi,
              functionName: 'ownerOf',
              args: [ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE],
            });

            expect(await client.getCode({ address: settler })).toBeDefined();
          },
        );
      },
    );
  }
});
