import { Time } from '@morpho-org/morpho-ts';
import { maxUint256 } from 'viem';
import { expect } from 'vitest';

import { WethUsdsBlue } from '../fixtures/blue.js';
import {
  satisfyBlueBundlesV1Requirements,
  blueBundlesV1Test as test,
} from '../helpers/blueBundlesV1.js';
import { collateralAssets, getCollateralAt, openPosition } from './bluePosition.js';
import { drainLiquidity, dropOraclePrice, expectRevert, pct, warpTo } from './drift.js';

const market = WethUsdsBlue;
const month = Time.s.from.d(30n);

type Client = Parameters<typeof openPosition>[0];

/** Builds a collateral withdrawal that ends at 50% LTV with the debt accrued to a deadline in `horizon` seconds. */
const buildWithdrawCollateral = async (client: Client, horizon: bigint) => {
  const { blue, ...common } = await openPosition(client, { ltv: pct('30'), horizon });
  const { positionData, deadline } = common;
  const debt = positionData.accrueInterest(deadline).borrowAssets;
  const action = blue.withdrawCollateral({
    ...common,
    collateralAssets: collateralAssets - getCollateralAt(pct('50'), { debt, positionData }),
  });
  const signatures = await satisfyBlueBundlesV1Requirements(client, {
    requirements: await action.getRequirements(),
  });
  return { ...common, blue, tx: action.buildTx(signatures) };
};

test('[DEFAULT_EXECUTION_LTV_BUFFER] a month of interest at the built rate leaves the whole 1% to the oracle, until the deadline', async ({
  client,
}) => {
  const { tx, deadline, positionData } = await buildWithdrawCollateral(client, month);
  expect(positionData.accrueInterest(deadline).borrowAssets).toBeGreaterThan(
    positionData.borrowAssets,
  );
  const snapshot = await client.snapshot();

  await warpTo(client, deadline);
  await dropOraclePrice(client, { oracle: market.oracle, drop: pct('1.01') });
  await expectRevert(client, { tx, error: 'LtvExceeded()' });

  await client.revert({ id: snapshot });
  const secondSnapshot = await client.snapshot();
  await warpTo(client, deadline + 1n);
  await expectRevert(client, { tx, error: 'DeadlinePassed()' });

  await client.revert({ id: secondSnapshot });
  await dropOraclePrice(client, { oracle: market.oracle, drop: pct('0.99') });
  await client.setNextBlockTimestamp({ timestamp: deadline });
  await client.sendTransaction(tx);
});

test('[DEFAULT_EXECUTION_LTV_BUFFER] the 1% absorbs an hour of interest once the market is fully utilized, and a month of it reverts with LtvExceeded', async ({
  client,
}) => {
  const { tx, now, blue, userAddress, deadline } = await buildWithdrawCollateral(client, month);
  await drainLiquidity(client, { market, liquidity: 0n });
  const snapshot = await client.snapshot();

  await warpTo(client, deadline);
  await expectRevert(client, { tx, error: 'LtvExceeded()' });
  const { ltv } = (await blue.getPositionData(userAddress)).accrueInterest(deadline);
  expect(ltv).toBeLessThan(market.lltv);

  await client.revert({ id: snapshot });
  await warpTo(client, now + 3_600n);
  await client.sendTransaction(tx);
});

test('[maxRepayAssets] a full repay covers two hours of interest at the built rate, or ten minutes once the market is fully utilized, and reverts when interest passes that', async ({
  client,
}) => {
  const { blue, ...common } = await openPosition(client, {
    ltv: pct('50'),
    horizon: Time.s.from.h(2n),
  });
  const { now, deadline, userAddress } = common;
  const action = blue.repay({ ...common, repayShares: maxUint256 });
  const signatures = await satisfyBlueBundlesV1Requirements(client, {
    requirements: await action.getRequirements(),
    approvalFundingToken: market.loanToken,
  });
  const tx = action.buildTx(signatures);
  const readBorrowShares = async () => (await blue.getPositionData(userAddress)).borrowShares;
  const snapshot = await client.snapshot();

  await client.setNextBlockTimestamp({ timestamp: deadline });
  await client.sendTransaction(tx);
  expect(await readBorrowShares()).toBe(0n);

  await client.revert({ id: snapshot });
  await drainLiquidity(client, { market, liquidity: 0n });
  const drained = await client.snapshot();
  await warpTo(client, deadline);
  // Blue pulls the whole debt from the bundle, which holds only the signed `maxRepayAssets`.
  await expectRevert(client, { tx, error: 'transferFrom reverted' });

  await client.revert({ id: drained });
  await client.setNextBlockTimestamp({ timestamp: now + 600n });
  await client.sendTransaction(tx);
  expect(await readBorrowShares()).toBe(0n);
});
