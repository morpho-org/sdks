import type { AnvilTestClient } from '@morpho-org/test';

import { getChainAddress, MathLib } from '@morpho-org/blue-sdk';
import { vaultV2BluePublicAllocatorAbi } from '@morpho-org/blue-sdk-viem';
import { Time } from '@morpho-org/morpho-ts';
import { parseEther } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect } from 'vitest';

import {
  InsufficientSharedLiquidityError,
  type VaultV2BluePublicAllocatorOptions,
} from '../../src/index.js';
import {
  satisfyBlueBundlesV1Requirements,
  blueBundlesV1Test as test,
} from '../helpers/blueBundlesV1.js';
import {
  createScenario,
  destinationMarket,
  sourceMarket,
} from '../helpers/penalizedReallocations.js';
import { drainLiquidity, expectRevert, pct, warpTo } from './drift.js';

const allocator = getChainAddress(mainnet.id, 'vaultV2BluePublicAllocator');

/**
 * Deploys a Vault V2 whose public allocator may move its assets into the destination market up to `cap`, seeds the
 * vault's position there, and returns a borrow builder that funds itself with the plan of `options`.
 */
const setUpAllocator = async (
  client: AnvilTestClient,
  {
    cap,
    seed,
    liquiditySource,
  }: {
    readonly cap: bigint;
    readonly seed: bigint;
    readonly liquiditySource?: 'idle' | 'market';
  },
) => {
  const { source, destination, vaults } = await createScenario(client, [
    { assets: parseEther('10'), penalty: 0n, liquiditySource },
  ]);
  const { vault, adapter } = vaults[0]!;
  await client.writeContract({
    address: allocator,
    abi: vaultV2BluePublicAllocatorAbi,
    functionName: 'setAbsoluteCap',
    args: [vault, adapter, destinationMarket, cap],
  });
  /** Moves idle assets into the destination market, as any account can do before the user's transaction. */
  const allocate = (assets: bigint) =>
    client.writeContract({
      address: allocator,
      abi: vaultV2BluePublicAllocatorAbi,
      functionName: 'allocateFromIdle',
      args: [vault, adapter, destinationMarket, assets, 0n],
    });
  if (seed > 0n) {
    await allocate(seed);
  }
  const buildBorrow = async (
    options: VaultV2BluePublicAllocatorOptions & {
      readonly borrowAssets: bigint;
      readonly planned: boolean;
    },
  ) => {
    const { borrowAssets, planned, ...rest } = options;
    const block = await client.getBlock();
    const reallocationData = await destination.getVaultV2BlueReallocationData({
      vaultAddresses: [vault],
      block,
    });
    const { reallocations } = destination.getVaultV2BlueReallocations({
      reallocationData,
      options: {
        ...rest,
        ...(planned ? { operation: { type: 'borrow', amount: borrowAssets } } : {}),
      },
    });
    const action = destination.borrow({
      now: block.timestamp,
      userAddress: client.account.address,
      positionData: await destination.getPositionData(client.account.address, {
        blockNumber: block.number,
      }),
      borrowAssets,
      reallocations,
      deadline: block.timestamp + Time.s.from.d(1n),
    });
    const signatures = await satisfyBlueBundlesV1Requirements(client, {
      requirements: await action.getRequirements(),
    });
    return {
      tx: action.buildTx(signatures),
      now: block.timestamp,
      reallocated: reallocations.reduce((total, { assets }) => total + assets, 0n),
    };
  };
  return { vault, source, destination, allocate, buildBorrow };
};

describe('[DEFAULT_ALLOCATOR_CAP_HEADROOM]', () => {
  const cap = parseEther('0.05');

  /** Builds a borrow that needs `share` of the allocator cap to bring the market back to 90% utilization. */
  const buildAt = async (client: AnvilTestClient, share: bigint) => {
    const { destination, allocate, buildBorrow } = await setUpAllocator(client, { cap, seed: 0n });
    const { market } = await destination.getPositionData(client.account.address);
    const supplyAssets = market.totalSupplyAssets + MathLib.wMulDown(cap, share);
    const borrowAssets = MathLib.wMulDown(supplyAssets, pct('90')) - market.totalBorrowAssets;
    const shortfall = borrowAssets - market.liquidity;
    return { ...(await buildBorrow({ borrowAssets, planned: true })), allocate, shortfall };
  };

  test('[DEFAULT_ALLOCATOR_CAP_HEADROOM] a borrow reallocating 98.99% of the allocator cap lands after other allocations take 0.9% of it, and reverts after 1.1%', async ({
    client: baseClient,
  }) => {
    const client = baseClient as AnvilTestClient;
    const { tx, allocate } = await buildAt(client, pct('98.99'));
    const snapshot = await client.snapshot();

    await allocate(MathLib.wMulDown(cap, pct('1.1')));
    await expectRevert(client, { tx, error: 'AbsoluteCapExceeded()' });

    await client.revert({ id: snapshot });
    await allocate(MathLib.wMulDown(cap, pct('0.9')));
    await client.sendTransaction(tx);
  });

  test('[DEFAULT_ALLOCATOR_CAP_HEADROOM] a borrow that would reallocate 99.01% of the allocator cap moves only its shortfall, and lands after other allocations take 1.1%', async ({
    client: baseClient,
  }) => {
    const client = baseClient as AnvilTestClient;
    const { tx, allocate, reallocated, shortfall } = await buildAt(client, pct('99.01'));
    // The plan accrues a few more seconds of interest than the position read above.
    expect(MathLib.abs(reallocated - shortfall)).toBeLessThan(shortfall / 10_000n);

    await allocate(MathLib.wMulDown(cap, pct('1.1')));
    await client.sendTransaction(tx);
  });
});

test('[DEFAULT_CAP_ACCRUAL_BUFFER] a reallocation that fills the allocator cap lands two hours after the quote, and reverts after two and a half', async ({
  client: baseClient,
}) => {
  const client = baseClient as AnvilTestClient;
  const cap = parseEther('2');
  const { buildBorrow } = await setUpAllocator(client, { cap, seed: parseEther('0.5') });
  const { tx, now } = await buildBorrow({
    borrowAssets: parseEther('0.1'),
    planned: false,
  });
  const snapshot = await client.snapshot();

  await warpTo(client, now + Time.s.from.min(150n));
  await expectRevert(client, { tx, error: 'AbsoluteCapExceeded()' });

  await client.revert({ id: snapshot });
  await client.setNextBlockTimestamp({ timestamp: now + Time.s.from.h(2n) });
  await client.sendTransaction(tx);
});

test('[DEFAULT_SUPPLY_TARGET_UTILIZATION] a borrow reallocated to 90% utilization lands after another borrower takes the 10% left, and reverts with insufficient liquidity one wei past it', async ({
  client: baseClient,
}) => {
  const client = baseClient as AnvilTestClient;
  const { destination, buildBorrow } = await setUpAllocator(client, {
    cap: parseEther('5'),
    seed: 0n,
  });
  const borrowAssets = parseEther('0.15');
  const { tx, reallocated } = await buildBorrow({ borrowAssets, planned: true });
  const { market } = await destination.getPositionData(client.account.address);
  const spare = market.liquidity + reallocated - borrowAssets;
  expect(MathLib.wDivDown(spare, market.totalSupplyAssets + reallocated)).toBeGreaterThanOrEqual(
    pct('10'),
  );
  expect(MathLib.wDivDown(spare, market.totalSupplyAssets + reallocated)).toBeLessThan(
    pct('10.01'),
  );
  const snapshot = await client.snapshot();

  await drainLiquidity(client, {
    market: destinationMarket,
    liquidity: market.liquidity - spare - 1n,
  });
  await expectRevert(client, { tx, error: 'insufficient liquidity' });

  await client.revert({ id: snapshot });
  await drainLiquidity(client, { market: destinationMarket, liquidity: market.liquidity - spare });
  await client.sendTransaction(tx);
  expect((await destination.getPositionData(client.account.address)).market.liquidity).toBe(0n);
});

test('[DEFAULT_WITHDRAWAL_TARGET_UTILIZATION] a borrow funded from another market lands after another borrower takes the 10% left there, and reverts with insufficient liquidity one wei past it', async ({
  client: baseClient,
}) => {
  const client = baseClient as AnvilTestClient;
  const { source, buildBorrow } = await setUpAllocator(client, {
    cap: parseEther('20'),
    seed: 0n,
    liquiditySource: 'market',
  });
  const readSource = async () => (await source.getPositionData(client.account.address)).market;
  // Leaves about 5 WETH above the 10% of supply that a reallocation may not take, half of what the vault has there.
  const { totalSupplyAssets } = await readSource();
  await drainLiquidity(client, {
    market: sourceMarket,
    liquidity: MathLib.wMulDown(totalSupplyAssets, pct('10')) + parseEther('4.5'),
  });
  const { tx, reallocated } = await buildBorrow({
    borrowAssets: parseEther('0.5'),
    planned: false,
  });
  const market = await readSource();
  const spare = market.liquidity - reallocated;
  expect(MathLib.wDivDown(spare, market.totalSupplyAssets - reallocated)).toBeGreaterThanOrEqual(
    pct('9.99'),
  );
  expect(MathLib.wDivDown(spare, market.totalSupplyAssets - reallocated)).toBeLessThan(
    pct('10.01'),
  );
  const snapshot = await client.snapshot();

  await drainLiquidity(client, { market: sourceMarket, liquidity: reallocated - 1n });
  await expectRevert(client, { tx, error: 'insufficient liquidity' });

  await client.revert({ id: snapshot });
  await drainLiquidity(client, { market: sourceMarket, liquidity: reallocated });
  await client.sendTransaction(tx);
});

test('[DEFAULT_MAX_REALLOCATION_PENALTY] a free reallocation has no room for a penalty: it reverts with IncorrectPenalty once the vault sets one', async ({
  client: baseClient,
}) => {
  const client = baseClient as AnvilTestClient;
  const { vault, buildBorrow } = await setUpAllocator(client, { cap: parseEther('5'), seed: 0n });
  const { tx, reallocated } = await buildBorrow({
    borrowAssets: parseEther('0.15'),
    planned: true,
  });
  expect(reallocated).toBeGreaterThan(0n);
  const snapshot = await client.snapshot();

  await client.writeContract({
    address: allocator,
    abi: vaultV2BluePublicAllocatorAbi,
    functionName: 'setPenalty',
    args: [vault, 1n],
  });
  await expectRevert(client, { tx, error: 'IncorrectPenalty()' });
  // A plan made now ignores that vault, as the default accepts no penalty at all.
  await expect(
    buildBorrow({ borrowAssets: parseEther('0.15'), planned: true }),
  ).rejects.toBeInstanceOf(InsufficientSharedLiquidityError);

  await client.revert({ id: snapshot });
  await client.sendTransaction(tx);
});
