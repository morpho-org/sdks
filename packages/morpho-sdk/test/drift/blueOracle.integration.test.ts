import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams, MathLib } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { BASE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { parseUnits } from 'viem';
import { base, mainnet } from 'viem/chains';
import { describe, expect } from 'vitest';

import { blueBorrow, getSafeLtv, morphoViemExtension } from '../../src/index.js';
import { WethUsdsBlue } from '../fixtures/blue.js';
import { supplyCollateral, supplyLoan } from '../helpers/blue.js';
import {
  satisfyBlueBundlesV1Requirements,
  blueBundlesV1Test as test,
} from '../helpers/blueBundlesV1.js';
import { setUpLltvMarket } from '../helpers/lltvMarket.js';
import {
  collateralAssets,
  getCollateralAt,
  getCollateralValue,
  openPosition,
} from './bluePosition.js';
import {
  dropOraclePrice,
  expectRevert,
  mover,
  pct,
  readOraclePrice,
  setOraclePrice,
  warpTo,
} from './drift.js';

const market = WethUsdsBlue;

/** Every Blue action that signs a `maxLtv`, prepared so that it ends at `ltv` if nothing moves. */
const operations = {
  borrow: async (client: AnvilTestClient<typeof mainnet>, ltv: bigint) => {
    const { blue, ...common } = await openPosition(client, { ltv: pct('10') });
    const { positionData, deadline } = common;
    const debt = positionData.accrueInterest(deadline).borrowAssets;
    const target = MathLib.wMulDown(getCollateralValue(collateralAssets, positionData), ltv);
    return blue.borrow({ ...common, borrowAssets: target - debt - 1n });
  },
  supplyCollateralBorrow: async (client: AnvilTestClient<typeof mainnet>, ltv: bigint) => {
    const { blue, ...common } = await openPosition(client, { ltv: pct('10') });
    const { positionData, deadline } = common;
    const debt = positionData.accrueInterest(deadline).borrowAssets;
    await client.deal({ erc20: market.collateralToken, amount: collateralAssets });
    const target = MathLib.wMulDown(getCollateralValue(collateralAssets * 2n, positionData), ltv);
    return blue.supplyCollateralBorrow({
      ...common,
      collateralAssets,
      borrowAssets: target - debt - 1n,
    });
  },
  withdrawCollateral: async (client: AnvilTestClient<typeof mainnet>, ltv: bigint) => {
    const { blue, ...common } = await openPosition(client, { ltv: pct('30') });
    const { positionData, deadline } = common;
    const debt = positionData.accrueInterest(deadline).borrowAssets;
    return blue.withdrawCollateral({
      ...common,
      collateralAssets: collateralAssets - getCollateralAt(ltv, { debt, positionData }),
    });
  },
  repayWithdrawCollateral: async (client: AnvilTestClient<typeof mainnet>, ltv: bigint) => {
    const { blue, ...common } = await openPosition(client, { ltv: pct('30') });
    const { positionData, deadline } = common;
    const repayAssets = positionData.borrowAssets / 2n;
    await client.deal({ erc20: market.loanToken, amount: repayAssets });
    const debt = positionData.accrueInterest(deadline).borrowAssets - repayAssets;
    return blue.repayWithdrawCollateral({
      ...common,
      repayAssets,
      collateralAssets: collateralAssets - getCollateralAt(ltv, { debt, positionData }),
    });
  },
  refinance: async (client: AnvilTestClient<typeof mainnet>, ltv: bigint) => {
    const source = await setUpLltvMarket(client, {
      marketParams: market,
      lltv: parseUnits('0.915', 18),
      liquidity: parseUnits('100000', 18),
    });
    // The debt migrated at the deadline carries up to an hour of interest: start a hundred-thousandth below.
    const { blue, ...common } = await openPosition(client, {
      params: source,
      ltv: ltv - ltv / 100_000n,
    });
    const destination = client.extend(morphoViemExtension()).morpho.blue(market, mainnet.id);
    await supplyLoan({
      client,
      chainId: mainnet.id,
      market,
      supplyAmount: parseUnits('100000', 18),
    });
    return blue.refinance({
      ...common,
      destination: {
        marketParams: market,
        positionData: await destination.getPositionData(client.account.address),
      },
    });
  },
} as const;

// The percentages are the documented tolerances, written out instead of imported: changing a constant must fail here.
const tolerances = [
  {
    constant: 'DEFAULT_EXECUTION_LTV_BUFFER',
    position: 'far from the cap',
    ltv: pct('50'),
    within: '0.99',
    beyond: '1.01',
  },
  {
    constant: 'DEFAULT_EXECUTION_CAP_BUFFER',
    position: 'at the cap',
    ltv: getSafeLtv(market.lltv),
    within: '0.24',
    beyond: '0.26',
  },
] as const;

for (const operation of Object.keys(operations) as (keyof typeof operations)[]) {
  for (const { constant, position, ltv, within, beyond } of tolerances) {
    test(`[${constant}] ${operation} ${position} lands after a ${within}% oracle drop and reverts with LtvExceeded after ${beyond}%`, async ({
      client,
    }) => {
      const action = await operations[operation](client, ltv);
      const signatures = await satisfyBlueBundlesV1Requirements(client, {
        requirements: await action.getRequirements(),
      });
      const tx = action.buildTx(signatures);
      const snapshot = await client.snapshot();

      await dropOraclePrice(client, { oracle: market.oracle, drop: pct(beyond) });
      await expectRevert(client, { tx, error: 'LtvExceeded()' });

      await client.revert({ id: snapshot });
      await dropOraclePrice(client, { oracle: market.oracle, drop: pct(within) });
      await client.sendTransaction(tx);

      const after = await client
        .extend(morphoViemExtension())
        .morpho.blue(market, mainnet.id)
        .getPositionData(client.account.address);
      const ltvAfter = MathLib.wDivUp(
        after.borrowAssets,
        getCollateralValue(after.collateral, after),
      );
      expect(ltvAfter).toBeGreaterThan(ltv);
      expect(ltvAfter).toBeLessThan(market.lltv);
    });
  }
}

test('[DEFAULT_LLTV_BUFFER] a position borrowed at the cap is not liquidatable after a 0.49% oracle drop, and is after 0.51%', async ({
  client,
}) => {
  const action = await operations.borrow(client, getSafeLtv(market.lltv));
  const signatures = await satisfyBlueBundlesV1Requirements(client, {
    requirements: await action.getRequirements(),
  });
  await client.sendTransaction(action.buildTx(signatures));
  const blue = getChainAddress(mainnet.id, 'blue');
  await client.impersonateAccount({ address: mover });
  await client.setBalance({ address: mover, value: parseUnits('1', 18) });
  await client.deal({ erc20: market.loanToken, account: mover, amount: parseUnits('100000', 18) });
  await client.approve({
    account: mover,
    address: market.loanToken,
    args: [blue, MathLib.MAX_UINT_256],
  });
  const liquidate = () =>
    client.simulateContract({
      account: mover,
      address: blue,
      abi: blueAbi,
      functionName: 'liquidate',
      args: [market, client.account.address, parseUnits('0.1', 18), 0n, '0x'],
    });
  const snapshot = await client.snapshot();

  await dropOraclePrice(client, { oracle: market.oracle, drop: pct('0.49') });
  await expect(liquidate()).rejects.toThrow('position is healthy');

  await client.revert({ id: snapshot });
  await dropOraclePrice(client, { oracle: market.oracle, drop: pct('0.51') });
  await expect(liquidate()).resolves.toBeDefined();
});

describe('production incident: a borrower at 24.90% LTV on Base cbBTC/EURC (LLTV 86%)', () => {
  const incidentMarket = new MarketParams({
    loanToken: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
    collateralToken: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
    oracle: '0xA857411CB2231a6A87a3bEF987a4cED8A067d799',
    irm: '0x46415998764C29aB2a25CbeA6254146D50D22687',
    lltv: parseUnits('0.86', 18),
  });
  const baseTest = createViemTest(base, {
    forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
    forkBlockNumber: BASE_FORK_BLOCK,
    stepsTracing: false,
  });

  baseTest(
    '[DEFAULT_EXECUTION_LTV_BUFFER] a 0.34% oracle drop during a two-minute wait reverted three attempts in a row with the former 0.25% buffer, and no longer does',
    async ({ client: baseClient }) => {
      const client = baseClient as AnvilTestClient;
      await client.setCode({ address: client.account.address, bytecode: '0x' });
      const { oracle } = incidentMarket;
      await setOraclePrice(client, { oracle, price: await readOraclePrice(client, oracle) });
      await supplyLoan({
        client,
        chainId: base.id,
        market: incidentMarket,
        supplyAmount: parseUnits('100000', 6),
      });
      await supplyCollateral({
        client,
        chainId: base.id,
        market: incidentMarket,
        collateralAmount: parseUnits('1', 8),
      });
      const blue = client.extend(morphoViemExtension()).morpho.blue(incidentMarket, base.id);
      const userAddress = client.account.address;

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const { timestamp: now } = await client.getBlock();
        const positionData = await blue.getPositionData(userAddress);
        const borrowAssets = MathLib.wMulDown(
          getCollateralValue(positionData.collateral, positionData),
          pct('24.9'),
        );
        const action = blue.borrow({
          now,
          userAddress,
          positionData,
          borrowAssets,
          deadline: now + 7_200n,
        });
        const signatures = await satisfyBlueBundlesV1Requirements(client, {
          requirements: await action.getRequirements(),
        });
        const tx = action.buildTx(signatures);
        const { maxLtv, deadline } = tx.action.args;
        const formerTx = blueBorrow({
          market: { chainId: base.id, marketParams: incidentMarket },
          args: {
            userAddress,
            borrowAssets,
            deadline,
            // The same projected LTV over 1 − 0.25% instead of 1 − 1%.
            maxLtv: MathLib.mulDivUp(maxLtv, pct('99'), pct('99.75')),
          },
        });

        await warpTo(client, now + 120n);
        await expect(client.call({ ...formerTx, account: client.account })).resolves.toBeDefined();
        await dropOraclePrice(client, { oracle, drop: pct('0.34') });

        await expectRevert(client, { tx: formerTx, error: 'LtvExceeded()' });
        if (attempt === 3) {
          await client.sendTransaction(tx);
        } else {
          await expect(client.call({ ...tx, account: client.account })).resolves.toBeDefined();
        }
      }

      const after = await blue.getPositionData(userAddress);
      expect(after.ltv).toBeGreaterThan(pct('24.9'));
      expect(after.ltv).toBeLessThan(pct('25'));
    },
  );
});
