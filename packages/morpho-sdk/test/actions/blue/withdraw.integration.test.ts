import { maxUint256, parseUnits } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect } from 'vitest';

import { morphoViemExtension, WithdrawExceedsSupplyError } from '../../../src/index.js';
import { CbbtcUsdcBlue, WethUsdsBlue } from '../../fixtures/blue.js';
import { leaveLiquidity, supplyLoan } from '../../helpers/blue.js';
import {
  satisfyBlueBundlesV1Requirements,
  blueBundlesV1Test as test,
} from '../../helpers/blueBundlesV1.js';

test('withdraw executes through BlueBundlesV1', async ({ client }) => {
  const suppliedAssets = parseUnits('1000', 6);
  await supplyLoan({
    client,
    chainId: mainnet.id,
    market: CbbtcUsdcBlue,
    supplyAmount: suppliedAssets,
  });

  const market = client.extend(morphoViemExtension()).morpho.blue(CbbtcUsdcBlue, mainnet.id);
  const before = await market.getPositionData(client.account.address);
  const action = market.withdraw({
    userAddress: client.account.address,
    positionData: before,
    assets: suppliedAssets / 2n,
    deadline: maxUint256,
  });
  const signatures = await satisfyBlueBundlesV1Requirements(client, {
    requirements: await action.getRequirements(),
  });

  await client.sendTransaction(action.buildTx(signatures));

  const after = await market.getPositionData(client.account.address);
  expect(after.supplyShares).toBeLessThan(before.supplyShares);
});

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

  test('behavior: 1 wei above the market liquidity builds and reverts onchain', async ({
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
    const action = market.withdraw({
      userAddress: client.account.address,
      positionData: await market.getPositionData(client.account.address),
      assets: liquidity + 1n,
      deadline: maxUint256,
    });
    const signatures = await satisfyBlueBundlesV1Requirements(client, {
      requirements: await action.getRequirements(),
    });

    await expect(client.sendTransaction(action.buildTx(signatures))).rejects.toThrow(
      /insufficient liquidity/,
    );
  });
});
