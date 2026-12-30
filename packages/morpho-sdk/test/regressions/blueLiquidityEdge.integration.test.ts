import type { AnvilTestClient } from '@morpho-org/test';

import { maxUint256, parseEther, parseUnits } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect } from 'vitest';

import {
  InsufficientBlueLiquidityError,
  morphoViemExtension,
  type VaultV2BlueReallocation,
  WithdrawExceedsSupplyError,
} from '../../src/index.js';
import { WethUsdsBlue } from '../fixtures/blue.js';
import { leaveLiquidity, supplyLoan } from '../helpers/blue.js';
import {
  satisfyBlueBundlesV1Requirements,
  blueBundlesV1Test as test,
} from '../helpers/blueBundlesV1.js';
import { createScenario, destinationMarket } from '../helpers/penalizedReallocations.js';

/**
 * Incident: the vaults app logged Panic(0x11) preview reverts on `blueBundlesV1Withdraw` and
 * `blueBundlesV1SupplyCollateralAndBorrow`, for amounts past what the position or the market could pay.
 * Fix: a withdrawal above the supplied assets, which reverts with that panic, is refused by `validateWithdrawAmount`
 * with `WithdrawExceedsSupplyError`; #1617 (9f3b22dbf) added these edges on a fork. A withdrawal or borrow above the
 * market's liquidity, which Blue reverts with `insufficient liquidity`, is refused by `validateBlueLiquidity` with
 * `InsufficientBlueLiquidityError`; #1883 added that check. The borrow panic itself reproduces only from other causes,
 * which this file doesn't cover: a collateral token that panics on a short balance or allowance, and a reallocation
 * that moves more than the vault holds in the source market.
 */
describe('withdraw at the supply and liquidity edges', () => {
  const suppliedAssets = parseUnits('1000', 18);

  test('behavior: withdraws exactly the supplied assets', async ({ client }) => {
    await supplyLoan({
      client,
      chainId: mainnet.id,
      market: WethUsdsBlue,
      supplyAmount: suppliedAssets,
    });
    const market = client.extend(morphoViemExtension()).morpho.blue(WethUsdsBlue, mainnet.id);
    const before = await market.getPositionData(client.account.address);
    const action = market.withdraw({
      userAddress: client.account.address,
      positionData: before,
      assets: before.supplyAssets,
      deadline: maxUint256,
    });
    const signatures = await satisfyBlueBundlesV1Requirements(client, {
      requirements: await action.getRequirements(),
    });
    const balanceBefore = await client.balanceOf({ erc20: WethUsdsBlue.loanToken });

    await client.sendTransaction(action.buildTx(signatures));

    expect(await client.balanceOf({ erc20: WethUsdsBlue.loanToken })).toBe(
      balanceBefore + before.supplyAssets,
    );
  });

  test('error: WithdrawExceedsSupplyError for 1 wei above the supplied assets', async ({
    client,
  }) => {
    await supplyLoan({
      client,
      chainId: mainnet.id,
      market: WethUsdsBlue,
      supplyAmount: suppliedAssets,
    });
    const market = client.extend(morphoViemExtension()).morpho.blue(WethUsdsBlue, mainnet.id);
    const positionData = await market.getPositionData(client.account.address);

    expect(() =>
      market.withdraw({
        userAddress: client.account.address,
        positionData,
        assets: positionData.supplyAssets + 1n,
        deadline: maxUint256,
      }),
    ).toThrow(WithdrawExceedsSupplyError);
  });

  test('behavior: withdraws exactly the market liquidity', async ({ client }) => {
    const liquidity = suppliedAssets / 2n;
    await supplyLoan({
      client,
      chainId: mainnet.id,
      market: WethUsdsBlue,
      supplyAmount: suppliedAssets,
    });
    expect(
      await leaveLiquidity({ client, chainId: mainnet.id, market: WethUsdsBlue, liquidity }),
    ).toBe(liquidity);
    const market = client.extend(morphoViemExtension()).morpho.blue(WethUsdsBlue, mainnet.id);
    const action = market.withdraw({
      userAddress: client.account.address,
      positionData: await market.getPositionData(client.account.address),
      assets: liquidity,
      deadline: maxUint256,
    });
    const signatures = await satisfyBlueBundlesV1Requirements(client, {
      requirements: await action.getRequirements(),
    });

    await client.sendTransaction(action.buildTx(signatures));

    const after = await market.getPositionData(client.account.address);
    expect(after.market.liquidity).toBe(0n);
  });

  test('error: InsufficientBlueLiquidityError for 1 wei above the market liquidity', async ({
    client,
  }) => {
    const liquidity = suppliedAssets / 2n;
    await supplyLoan({
      client,
      chainId: mainnet.id,
      market: WethUsdsBlue,
      supplyAmount: suppliedAssets,
    });
    expect(
      await leaveLiquidity({ client, chainId: mainnet.id, market: WethUsdsBlue, liquidity }),
    ).toBe(liquidity);
    const market = client.extend(morphoViemExtension()).morpho.blue(WethUsdsBlue, mainnet.id);
    const positionData = await market.getPositionData(client.account.address);

    expect(() =>
      market.withdraw({
        userAddress: client.account.address,
        positionData,
        assets: liquidity + 1n,
        deadline: maxUint256,
      }),
    ).toThrow(InsufficientBlueLiquidityError);
  });
});

describe('supplyCollateralBorrow at the liquidity edge', () => {
  const collateralAssets = parseUnits('10', 18);
  const liquidity = parseUnits('100', 18);

  const prepare = async (client: AnvilTestClient, borrowAssets: bigint) => {
    expect(
      await leaveLiquidity({ client, chainId: mainnet.id, market: WethUsdsBlue, liquidity }),
    ).toBe(liquidity);
    await client.deal({ erc20: WethUsdsBlue.collateralToken, amount: collateralAssets });
    const market = client.extend(morphoViemExtension()).morpho.blue(WethUsdsBlue, mainnet.id);
    const before = await market.getPositionData(client.account.address);
    const action = market.supplyCollateralBorrow({
      userAddress: client.account.address,
      collateralAssets,
      borrowAssets,
      positionData: before,
      deadline: maxUint256,
    });
    const signatures = await satisfyBlueBundlesV1Requirements(client, {
      requirements: await action.getRequirements(),
    });
    return { market, before, tx: action.buildTx(signatures) };
  };

  test('behavior: borrows exactly the market liquidity', async ({ client }) => {
    const { market, before, tx } = await prepare(client, liquidity);
    const balanceBefore = await client.balanceOf({ erc20: WethUsdsBlue.loanToken });

    await client.sendTransaction(tx);

    expect(await client.balanceOf({ erc20: WethUsdsBlue.loanToken })).toBe(
      balanceBefore + liquidity,
    );
    const after = await market.getPositionData(client.account.address);
    expect(after.market.liquidity).toBe(0n);
    expect(after.collateral).toBe(before.collateral + collateralAssets);
  });

  test('error: InsufficientBlueLiquidityError for 1 wei above the market liquidity', async ({
    client,
  }) => {
    await expect(prepare(client, liquidity + 1n)).rejects.toBeInstanceOf(
      InsufficientBlueLiquidityError,
    );
  });

  test('behavior: borrows exactly the market liquidity plus the reallocated assets, and 1 wei more is refused', async ({
    client,
  }) => {
    const penalty = 10n ** 16n;
    const { destination, vaults } = await createScenario(client, [
      { assets: parseEther('2'), penalty },
    ]);
    const { vault, adapter } = vaults[0]!;
    const reallocation: VaultV2BlueReallocation = {
      vault,
      from: { type: 'idle' },
      to: { adapter },
      assets: parseEther('1'),
      penalty,
    };
    const positionData = await destination.getPositionData(client.account.address);
    const borrowAssets = positionData.market.liquidity + reallocation.assets;
    await client.deal({ erc20: destinationMarket.collateralToken, amount: collateralAssets });
    const params = {
      userAddress: client.account.address,
      collateralAssets,
      positionData,
      reallocations: [reallocation],
      maxPenalty: penalty,
      deadline: maxUint256,
    };

    expect(() =>
      destination.supplyCollateralBorrow({ ...params, borrowAssets: borrowAssets + 1n }),
    ).toThrow(InsufficientBlueLiquidityError);

    const action = destination.supplyCollateralBorrow({ ...params, borrowAssets });
    const signatures = await satisfyBlueBundlesV1Requirements(client, {
      requirements: await action.getRequirements(),
    });
    await client.sendTransaction(action.buildTx(signatures));

    const after = await destination.getPositionData(client.account.address);
    expect(after.market.liquidity).toBe(0n);
  });
});
