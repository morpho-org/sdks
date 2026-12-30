import type { AnvilTestClient } from '@morpho-org/test';

import { Time } from '@morpho-org/morpho-ts';
import { parseEther } from 'viem';
import { describe, expect } from 'vitest';

import {
  InsufficientBlueLiquidityError,
  InsufficientSharedLiquidityError,
  type VaultV2BlueReallocation,
} from '../../src/index.js';
import {
  satisfyBlueBundlesV1Requirements,
  blueBundlesV1Test as test,
} from '../helpers/blueBundlesV1.js';
import { createScenario, destinationMarket } from '../helpers/penalizedReallocations.js';

/**
 * Incident: a supply-collateral-and-borrow whose reallocation was planned for a time after its snapshot reverted
 * with Panic(0x11). The plan counted interest the vault had not earned yet, so it withdrew more than the vault
 * held in the source market. Fix: #1885 takes at most what the vault holds at the snapshot. That doesn't
 * guarantee the transaction lands: rounding, another borrow or reallocation, or a loss can still change the result,
 * so simulate it before signing.
 */
describe('reallocation planned after its snapshot', () => {
  const planningDelay = Time.s.from.h(2n);

  const setUp = async (client: AnvilTestClient) => {
    const { source, destination, vaults, reallocationData } = await createScenario(client, [
      { assets: parseEther('1'), penalty: 0n, liquiditySource: 'market' },
    ]);
    const { adapter } = vaults[0]!;
    const snapshotTimestamp = reallocationData.timestamp!;
    const vaultPosition = await source.getPositionData(adapter);
    const positionData = await destination.getPositionData(client.account.address);
    const plan = (borrowAssets?: bigint) =>
      destination.getVaultV2BlueReallocations({
        reallocationData,
        options: {
          timestamp: snapshotTimestamp + planningDelay,
          maxWithdrawalUtilization: parseEther('1'),
          ...(borrowAssets !== undefined && {
            operation: { type: 'borrow', amount: borrowAssets },
          }),
        },
      }).reallocations;
    const send = async (
      borrowAssets: bigint,
      reallocations: readonly VaultV2BlueReallocation[],
    ) => {
      const collateralAssets = parseEther('1');
      await client.deal({ erc20: destinationMarket.collateralToken, amount: collateralAssets });
      const action = destination.supplyCollateralBorrow({
        userAddress: client.account.address,
        collateralAssets,
        borrowAssets,
        positionData,
        reallocations,
        now: snapshotTimestamp,
        deadline: snapshotTimestamp + Time.s.from.d(1n),
      });
      const signatures = await satisfyBlueBundlesV1Requirements(client, {
        requirements: await action.getRequirements(),
      });
      const balanceBefore = await client.balanceOf({ erc20: destinationMarket.loanToken });
      await client.sendTransaction(action.buildTx(signatures));
      return (await client.balanceOf({ erc20: destinationMarket.loanToken })) - balanceBefore;
    };
    return {
      held: vaultPosition.accrueInterest(snapshotTimestamp).supplyAssets,
      heldAhead: vaultPosition.accrueInterest(snapshotTimestamp + planningDelay).supplyAssets,
      liquidity: positionData.market.liquidity,
      plan,
      send,
    };
  };
  const total = (reallocations: readonly VaultV2BlueReallocation[]) =>
    reallocations.reduce((sum, { assets }) => sum + assets, 0n);

  test('behavior: a plan 2 hours ahead that empties the vault position moves what it holds now, and lands', async ({
    client,
  }) => {
    const { held, heldAhead, liquidity, plan, send } = await setUp(client as AnvilTestClient);
    const reallocations = plan();
    const borrowAssets = liquidity + held;

    expect(await send(borrowAssets, reallocations)).toBe(borrowAssets);
    expect(heldAhead).toBeGreaterThan(held);
    expect(total(reallocations)).toBe(held);
  });

  test('error: InsufficientSharedLiquidityError 2 hours ahead when the borrow needs interest the vault has not earned', async ({
    client,
  }) => {
    const { held, heldAhead, liquidity, plan, send } = await setUp(client as AnvilTestClient);

    expect(() => plan(liquidity + heldAhead)).toThrow(InsufficientSharedLiquidityError);
    expect(() => plan(liquidity + held + 1n)).toThrow(InsufficientSharedLiquidityError);

    const borrowAssets = liquidity + held;
    expect(await send(borrowAssets, plan(borrowAssets))).toBe(borrowAssets);
  });

  test('error: InsufficientBlueLiquidityError when a borrow counts on interest the reallocations leave out', async ({
    client,
  }) => {
    const { held, heldAhead, liquidity, plan, send } = await setUp(client as AnvilTestClient);
    const reallocations = plan();

    expect(heldAhead).toBeGreaterThan(held);
    await expect(send(liquidity + heldAhead, reallocations)).rejects.toBeInstanceOf(
      InsufficientBlueLiquidityError,
    );
    await expect(send(liquidity + held + 1n, reallocations)).rejects.toBeInstanceOf(
      InsufficientBlueLiquidityError,
    );
  });
});
