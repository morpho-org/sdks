import type { AnvilTestClient } from '@morpho-org/test';

import { maxUint256, parseUnits } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect } from 'vitest';

import { morphoViemExtension } from '../../../src/index.js';
import { WethUsdsBlue } from '../../fixtures/blue.js';
import { leaveLiquidity, supplyLoan } from '../../helpers/blue.js';
import {
  satisfyBlueBundlesV1Requirements,
  blueBundlesV1Test as test,
} from '../../helpers/blueBundlesV1.js';

test('supplyCollateralBorrow executes through BlueBundlesV1', async ({ client }) => {
  const collateralAssets = parseUnits('10', 18);
  const borrowAssets = parseUnits('100', 18);
  await supplyLoan({
    client,
    chainId: mainnet.id,
    market: WethUsdsBlue,
    supplyAmount: borrowAssets * 2n,
  });
  await client.deal({
    erc20: WethUsdsBlue.collateralToken,
    amount: collateralAssets,
  });

  const market = client.extend(morphoViemExtension()).morpho.blue(WethUsdsBlue, mainnet.id);
  const positionData = await market.getPositionData(client.account.address);
  const action = market.supplyCollateralBorrow({
    userAddress: client.account.address,
    collateralAssets,
    borrowAssets,
    positionData,
    deadline: maxUint256,
  });
  const signatures = await satisfyBlueBundlesV1Requirements(client, {
    requirements: await action.getRequirements(),
  });

  await client.sendTransaction(action.buildTx(signatures));

  const position = await market.getPositionData(client.account.address);
  expect(position.collateral).toBe(collateralAssets);
  expect(position.borrowShares).toBeGreaterThan(0n);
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

  test('behavior: 1 wei above the market liquidity builds and reverts onchain', async ({
    client,
  }) => {
    const { tx } = await prepare(client, liquidity + 1n);

    await expect(client.sendTransaction(tx)).rejects.toThrow(/insufficient liquidity/);
  });
});
