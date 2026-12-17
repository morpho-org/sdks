import { MarketUtils as BlueMarketUtils } from '@morpho-org/blue-sdk';
import {
  buildTransactions,
  getMidnightRollBlueMarketParams,
  prepareMidnightRoll,
  prepareMidnightSetBlueFallbackRolling,
  type TransactionPlan,
} from '@morpho-org/morpho-sdk';
import { blueAbi } from '@morpho-org/morpho-sdk/abis';
import { midnightAbi } from '@morpho-org/morpho-sdk/midnight/abis';
import { MAX_TICK } from '@morpho-org/morpho-sdk/midnight/constants';
import { type MarketParams, Offer, Tree } from '@morpho-org/morpho-sdk/midnight/entities';
import { fetchAccrualPosition } from '@morpho-org/morpho-sdk/midnight/fetch';
import { MarketUtils } from '@morpho-org/morpho-sdk/midnight/utils';
import {
  createE2eMidnightMarket,
  E2E_MIDNIGHT_WALLETS,
  fundE2eMidnightWallets,
  getE2eTakeableOffers,
  postE2eSetterTree,
} from '@morpho-org/morpho-test/midnight';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { type AnvilTestClient, BASE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { type Chain, maxUint256, parseEther, zeroAddress } from 'viem';
import { base } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import { simulateTransactionPlan, type TransactionPlanSimulationReport } from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';

const chain: Chain = base;
const test = createViemTest(chain, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_FORK_BLOCK,
  stepsTracing: false,
});

const { A: borrower, B: lender, C: keeper } = E2E_MIDNIGHT_WALLETS;
const midnight = getChainAddress(base.id, 'midnight');
const blue = getChainAddress(base.id, 'blue');
const debt = parseEther('0.1');
const collateralAssets = parseEther('10');
const TIMEOUT = 180_000;

const clientFor = (client: AnvilTestClient<Chain>) =>
  simulationClientFor(client.transport.url, base, 30_000);

const passed = (report: TransactionPlanSimulationReport) => {
  if (!report.ok) throw report.failures[0];
  expect(report.warnings).toEqual([]);
  return report;
};

const failureOf = (report: TransactionPlanSimulationReport) =>
  report.ok ? undefined : report.failures[0];

/** The borrower holds `debt` borrowed from the lender against its first collateral. */
async function openPosition(client: AnvilTestClient<Chain>) {
  const { params: market } = await createE2eMidnightMarket(client, base.id);
  await fundE2eMidnightWallets(client, {
    market,
    wallets: { A: { collateralAssets }, B: { loanAssets: 3n * debt }, C: {}, D: {} },
    approve: midnight,
  });
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [MarketUtils.toStruct(market), 0n, collateralAssets, borrower],
  });
  const { timestamp } = await client.getBlock();
  const tree = Tree.create([
    Offer.create({
      market,
      buy: true,
      maker: lender,
      start: timestamp,
      expiry: timestamp + 7_200n,
      tick: MAX_TICK,
      ratifier: getChainAddress(base.id, 'setterRatifier'),
      maxUnits: debt,
      continuousFeeCap: maxUint256,
    }),
  ]);
  await postE2eSetterTree(client, { chainId: base.id, maker: lender, tree });
  const [seed] = getE2eTakeableOffers({ tree, units: debt });
  assert(seed);
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'take',
    args: [seed.offer, seed.ratifierData, seed.units, borrower, borrower, zeroAddress, '0x'],
  });
  return market;
}

/** Creates the Blue market the first collateral rolls into, with the lender's liquidity. */
async function createRollMarket(client: AnvilTestClient<Chain>, market: MarketParams) {
  const blueMarketParams = getMidnightRollBlueMarketParams({
    chainId: base.id,
    market,
    collateralIndex: 0n,
  });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'createMarket',
    args: [blueMarketParams],
  });
  await client.approve({ address: market.loanToken, account: lender, args: [blue, maxUint256] });
  await client.writeContract({
    account: lender,
    address: blue,
    abi: blueAbi,
    functionName: 'supply',
    args: [blueMarketParams, 2n * debt, 0n, lender, '0x'],
  });
  return blueMarketParams;
}

async function snapshot(client: AnvilTestClient<Chain>, market: MarketParams) {
  const block = await client.getBlock();
  const positionData = await fetchAccrualPosition(client, {
    marketId: MarketUtils.toId(market),
    user: borrower,
    blockNumber: block.number,
  });
  return { positionData, now: block.timestamp };
}

async function send(client: AnvilTestClient<Chain>, plan: TransactionPlan) {
  for (const { to, data, value } of buildTransactions(plan)) {
    const hash = await client.sendTransaction({ account: plan.account, to, data, value });
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe('success');
  }
}

describe.sequential('simulateTransactionPlan: BlueFallbackRolling plans on a Base fork', () => {
  test(
    'enabling rolling with both authorizations, then a self-roll of the whole debt, pass their derived limits',
    async ({ client }) => {
      const midnightMarket = await openPosition(client);
      const blueMarketParams = await createRollMarket(client, midnightMarket);
      const { timestamp: now } = await client.getBlock();
      const config = {
        start: now - 60n,
        end: now + 900n,
        incentiveAtStart: 0n,
        incentiveAtEnd: 0n,
        minRollableAssets: maxUint256,
      };
      const setParams = {
        chainId: base.id,
        account: borrower,
        midnightMarket: MarketUtils.toId(midnightMarket),
        blueMarket: BlueMarketUtils.getMarketId(blueMarketParams),
        config,
        enabled: true,
        now,
      };
      const enable = await prepareMidnightSetBlueFallbackRolling(client, setParams);
      expect(enable.steps.map(({ action }) => action.type)).toEqual([
        'midnightBlueFallbackRollingAuthorization',
        'midnightBlueFallbackRollingMorphoAuthorization',
        'midnightBlueFallbackRollingSetConfig',
      ]);
      const enabled = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan: enable,
          intent: { type: 'midnightSetBlueFallbackRolling', params: setParams },
        }),
      );
      expect(enabled.result.verification.operations).toEqual([]);
      expect(enabled.result.verification.limits).toMatchObject({
        effects: [
          { type: 'midnightAuthorization', txIdx: 0, isAuthorized: true },
          { type: 'blueAuthorization', txIdx: 1, isAuthorized: true },
          { type: 'midnightBlueFallbackRollingSetConfig', enabled: true },
        ],
      });

      const disable = await simulateTransactionPlan(clientFor(client), {
        plan: enable,
        intent: {
          type: 'midnightSetBlueFallbackRolling',
          params: { ...setParams, enabled: false },
        },
      });
      expect(failureOf(disable)).toMatchObject({ reason: 'intentMismatch' });

      await send(client, enable);

      const { positionData, now: rollNow } = await snapshot(client, midnightMarket);
      const rollParams = {
        chainId: base.id,
        account: borrower,
        midnightMarket,
        blueMarketParams,
        config,
        assets: positionData.debt,
        now: rollNow,
      };
      const roll = await prepareMidnightRoll(client, rollParams);
      const rolled = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan: roll,
          intent: { type: 'midnightRoll', params: rollParams },
        }),
      );
      expect(rolled.result.verification.operations).toMatchObject([
        {
          operation: 'midnightBlueFallbackRollingRoll',
          marketId: MarketUtils.toId(midnightMarket),
          blueMarketId: BlueMarketUtils.getMarketId(blueMarketParams),
          collateralIndex: 0n,
        },
      ]);

      const half = await simulateTransactionPlan(clientFor(client), {
        plan: roll,
        intent: { type: 'midnightRoll', params: { ...rollParams, assets: rollParams.assets / 2n } },
      });
      expect(failureOf(half)).toMatchObject({ reason: 'intentMismatch' });

      const thirdParty = await simulateTransactionPlan(clientFor(client), {
        plan: await prepareMidnightRoll(client, { ...rollParams, account: keeper, user: borrower }),
        intent: {
          type: 'midnightRoll',
          params: { ...rollParams, account: keeper, user: borrower },
        },
      });
      expect(failureOf(thirdParty)).toMatchObject({ reason: 'unsupportedLimits' });
    },
    TIMEOUT,
  );
});
