import { midnightAbi } from '@morpho-org/midnight-sdk';
import { midnightAdapterAbi, vaultV2Abi } from '@morpho-org/morpho-ts/abis';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { type Address, erc20Abi } from 'viem';
import { base } from 'viem/chains';

import type { BuilderFixture } from './types.js';

import { MorphoVaultV2MidnightAdapter } from '../../../src/entities/index.js';
import { midnightAdapterBuy, midnightAdapterSell } from '../../../src/index.js';
import * as legacy from '../../../src/unaudited/index.js';
import { midnightApiTake, midnightMarket } from '../midnight.js';

const chainId = base.id;
const now = 1_000n;
const deadline = 1_600n;
const adapter: Address = '0x000000000000000000000000000000000000ada0';
const vault: Address = '0x000000000000000000000000000000000000fA11';
const allocator: Address = '0x0000000000000000000000000000000000005e11';
const { midnight, loanToken } = midnightMarket;

/** A Base client where every account is an allocator and the adapter and vault hold ample funds. */
function client() {
  const handle = createMockClient(base);
  for (const [functionName, result] of [
    ['parentVault', vault],
    ['marketData', [0n, 0n, 0, 0, false, false, 0n]],
    ['marketIdsLength', 0n],
    ['maxMarkets', 256n],
  ] as const) {
    mockRead(handle, { address: adapter, abi: midnightAdapterAbi, functionName, result });
  }
  for (const [functionName, result] of [
    ['isAllocator', true],
    ['isSentinel', false],
  ] as const) {
    mockRead(handle, { address: vault, abi: vaultV2Abi, functionName, result });
  }
  for (const [functionName, result] of [
    ['updatePositionView', [1_000_000n, 0n, 0n]],
    ['withdrawable', 1_000_000n],
    ['tickSpacing', 4],
    ['continuousFee', 7],
    ['defaultContinuousFee', 0],
  ] as const) {
    mockRead(handle, { address: midnight, abi: midnightAbi, functionName, result });
  }
  mockRead(handle, {
    address: loanToken,
    abi: erc20Abi,
    functionName: 'balanceOf',
    result: 1_000_000n,
  });
  const serve = handle.request.getMockImplementation();
  handle.request.mockImplementation(async (call) =>
    call.method === 'eth_blockNumber' ? '0x1' : serve?.(call),
  );
  return handle.client;
}

const entity = () => new MorphoVaultV2MidnightAdapter(client(), { chainId, adapter, vault });

const sell = {
  market: midnightMarket,
  target: {
    type: 'units',
    units: 1_000n,
    maxUnfilledUnits: 900n,
    minSellerPrice: 990_000_000_000_000_000n,
  },
  takeableOffers: [midnightApiTake({ buy: true })],
  deadline,
} as const;
const buy = {
  market: midnightMarket,
  target: {
    type: 'units',
    units: 1_000n,
    maxUnfilledUnits: 900n,
    maxBuyerPrice: 990_000_000_000_000_000n,
  },
  funding: { type: 'idle' },
  takeableOffers: [midnightApiTake({ buy: false })],
  maxContinuousFee: 7n,
  deadline,
} as const;

/** Market orders through MidnightAdapterBundlesV1. */
export const midnightAdapterFixtures: readonly BuilderFixture[] = [
  {
    operation: 'Midnight adapter sell',
    now,
    sender: allocator,
    builders: {
      'MorphoVaultV2MidnightAdapter.sell': () =>
        entity().sell({ ...sell, now, userAddress: allocator }),
      midnightAdapterSell: () =>
        midnightAdapterSell({ ...sell, parentVault: vault, chainId, vault, adapter }),
      'unaudited/MorphoVaultV2MidnightAdapter.sell': () =>
        new legacy.MorphoVaultV2MidnightAdapter(client(), { chainId, adapter, vault }).sell({
          ...sell,
          now,
          userAddress: allocator,
        }),
      'unaudited/midnightAdapterSell': () =>
        legacy.midnightAdapterSell({ ...sell, chainId, vault, adapter }),
    },
  },
  {
    operation: 'Midnight adapter buy',
    now,
    sender: allocator,
    builders: {
      'MorphoVaultV2MidnightAdapter.buy': () =>
        entity().buy({ ...buy, now, userAddress: allocator }),
      midnightAdapterBuy: () =>
        midnightAdapterBuy({
          ...buy,
          parentVault: vault,
          continuousFee: 7n,
          chainId,
          vault,
          adapter,
        }),
      'unaudited/MorphoVaultV2MidnightAdapter.buy': () =>
        new legacy.MorphoVaultV2MidnightAdapter(client(), { chainId, adapter, vault }).buy({
          ...buy,
          now,
          userAddress: allocator,
        }),
      'unaudited/midnightAdapterBuy': () =>
        legacy.midnightAdapterBuy({ ...buy, chainId, vault, adapter }),
    },
  },
];
