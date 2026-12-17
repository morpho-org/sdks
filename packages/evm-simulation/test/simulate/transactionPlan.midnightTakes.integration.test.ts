import { ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import {
  prepareMidnightSupplyCollateralTakeBorrow,
  prepareMidnightTakeBorrow,
  prepareMidnightTakeLend,
  prepareMidnightTakeRepayWithdrawCollateral,
  prepareMidnightTakeWithdraw,
} from '@morpho-org/morpho-sdk';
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
import { type Address, type Chain, maxUint256, parseEther, zeroAddress } from 'viem';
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

const { A: borrower, B: lender, C: maker, D: recipient } = E2E_MIDNIGHT_WALLETS;
const midnight = getChainAddress(base.id, 'midnight');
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

const operations = (report: TransactionPlanSimulationReport) =>
  report.ok ? report.result.verification.operations.map(({ operation }) => operation) : [];

/** A fresh market with funded wallets; `C` supplies collateral so it can sell credit. */
async function createMarket(client: AnvilTestClient<Chain>) {
  const { params } = await createE2eMidnightMarket(client, base.id);
  await fundE2eMidnightWallets(client, {
    market: params,
    wallets: {
      A: { collateralAssets, loanAssets: debt },
      B: { loanAssets: 2n * debt },
      C: { collateralAssets, loanAssets: debt },
      D: {},
    },
    approve: midnight,
  });
  await supplyCollateral(client, { market: params, account: maker });
  return params;
}

async function supplyCollateral(
  client: AnvilTestClient<Chain>,
  { market, account }: { market: MarketParams; account: Address },
) {
  await client.writeContract({
    account,
    address: midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [MarketUtils.toStruct(market), 0n, collateralAssets, account],
  });
}

async function postOffer(
  client: AnvilTestClient<Chain>,
  { market, account, buy }: { market: MarketParams; account: Address; buy: boolean },
) {
  const { timestamp } = await client.getBlock();
  const tree = Tree.create([
    Offer.create({
      market,
      buy,
      maker: account,
      start: timestamp,
      expiry: timestamp + 7_200n,
      tick: MAX_TICK,
      ratifier: getChainAddress(base.id, 'setterRatifier'),
      maxUnits: debt,
      continuousFeeCap: maxUint256,
    }),
  ]);
  await postE2eSetterTree(client, { chainId: base.id, maker: account, tree });
  return getE2eTakeableOffers({ tree, units: debt });
}

/** The borrower holds `debt` borrowed from the lender, so the lender holds `debt` of credit. */
async function openPosition(client: AnvilTestClient<Chain>, market: MarketParams) {
  await supplyCollateral(client, { market, account: borrower });
  const [seed] = await postOffer(client, { market, account: lender, buy: true });
  assert(seed);
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'take',
    args: [seed.offer, seed.ratifierData, seed.units, borrower, borrower, zeroAddress, '0x'],
  });
}

async function snapshot(client: AnvilTestClient<Chain>, user: Address, market: MarketParams) {
  const block = await client.getBlock();
  const positionData = await fetchAccrualPosition(client, {
    marketId: MarketUtils.toId(market),
    user,
    blockNumber: block.number,
  });
  return { positionData, now: block.timestamp };
}

describe.sequential('simulateTransactionPlan: Midnight take plans on a Base fork', () => {
  test(
    'TakeLend: passes its derived limit; a plan lending less fails as intentMismatch',
    async ({ client }) => {
      const market = await createMarket(client);
      const takeableOffers = await postOffer(client, { market, account: maker, buy: false });
      const { positionData, now } = await snapshot(client, lender, market);
      const intentParams = {
        chainId: base.id,
        account: lender,
        marketData: positionData.market,
        takeableOffers,
        target: { type: 'assets', assets: debt, minUnits: debt } as const,
        maxContinuousFee: 0n,
        now,
      };
      const intent = { type: 'midnightTakeLend', params: intentParams } as const;
      const plan = await prepareMidnightTakeLend(client, intentParams);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'erc20Approval',
        'midnightAuthorization',
        'midnightTakeLend',
      ]);
      const report = passed(await simulateTransactionPlan(clientFor(client), { plan, intent }));
      expect(operations(report)).toEqual(['midnightTakeLend']);

      const less = await prepareMidnightTakeLend(client, {
        ...intentParams,
        target: { type: 'assets', assets: debt / 2n, minUnits: debt / 2n },
      });
      const mismatch = await simulateTransactionPlan(clientFor(client), { plan: less, intent });
      expect(mismatch.ok ? undefined : mismatch.failures[0]).toMatchObject({
        reason: 'intentMismatch',
      });
    },
    TIMEOUT,
  );

  test(
    'TakeBorrow: a borrow against supplied collateral passes its derived limit',
    async ({ client }) => {
      const market = await createMarket(client);
      await supplyCollateral(client, { market, account: borrower });
      const takeableOffers = await postOffer(client, { market, account: lender, buy: true });
      const { positionData, now } = await snapshot(client, borrower, market);
      const intentParams = {
        chainId: base.id,
        account: borrower,
        marketData: positionData.market,
        positionData,
        collateralPrices: [ORACLE_PRICE_SCALE],
        takeableOffers,
        target: { type: 'assets', assets: debt, maxUnits: debt } as const,
        now,
      };
      const plan = await prepareMidnightTakeBorrow(client, intentParams);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'midnightAuthorization',
        'midnightTakeBorrow',
      ]);
      const report = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan,
          intent: { type: 'midnightTakeBorrow', params: intentParams },
        }),
      );
      expect(operations(report)).toEqual(['midnightTakeBorrow']);
    },
    TIMEOUT,
  );

  test(
    'SupplyCollateralTakeBorrow: supplies collateral through the bundle and borrows on its derived limit',
    async ({ client }) => {
      const market = await createMarket(client);
      const takeableOffers = await postOffer(client, { market, account: lender, buy: true });
      const { positionData, now } = await snapshot(client, borrower, market);
      const intentParams = {
        chainId: base.id,
        account: borrower,
        marketData: positionData.market,
        positionData,
        collateralPrices: [ORACLE_PRICE_SCALE],
        collateralSupplies: [{ collateralIndex: 0n, assets: collateralAssets }],
        takeableOffers,
        target: { type: 'assets', assets: debt, maxUnits: debt } as const,
        now,
      };
      const plan = await prepareMidnightSupplyCollateralTakeBorrow(client, intentParams);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'erc20Approval',
        'midnightAuthorization',
        'midnightSupplyCollateralTakeBorrow',
      ]);
      const report = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan,
          intent: { type: 'midnightSupplyCollateralTakeBorrow', params: intentParams },
        }),
      );
      expect(operations(report)).toEqual(['midnightSupplyCollateralTakeBorrow']);
    },
    TIMEOUT,
  );

  test(
    'TakeWithdraw: a lender exits credit to another receiver; a plan to itself fails as intentMismatch',
    async ({ client }) => {
      const market = await createMarket(client);
      await openPosition(client, market);
      await client.writeContract({
        account: borrower,
        address: midnight,
        abi: midnightAbi,
        functionName: 'repay',
        args: [MarketUtils.toStruct(market), debt / 10n, borrower, zeroAddress, '0x'],
      });
      const takeableOffers = await postOffer(client, { market, account: maker, buy: true });
      const { positionData, now } = await snapshot(client, lender, market);
      const intentParams = {
        chainId: base.id,
        account: lender,
        marketData: positionData.market,
        positionData,
        takeableOffers,
        target: { type: 'assets', assets: debt / 2n, maxUnits: debt / 2n } as const,
        receiver: recipient,
        now,
      };
      const intent = { type: 'midnightTakeWithdraw', params: intentParams } as const;
      const plan = await prepareMidnightTakeWithdraw(client, intentParams);
      const report = passed(await simulateTransactionPlan(clientFor(client), { plan, intent }));
      expect(operations(report)).toEqual(['midnightTakeWithdraw']);

      const toSelf = await prepareMidnightTakeWithdraw(client, {
        ...intentParams,
        receiver: lender,
      });
      const mismatch = await simulateTransactionPlan(clientFor(client), { plan: toSelf, intent });
      expect(mismatch.ok ? undefined : mismatch.failures[0]).toMatchObject({
        reason: 'intentMismatch',
      });
    },
    TIMEOUT,
  );

  test.for([
    {
      name: 'a partial repayment withdrawing collateral to another receiver',
      target: { type: 'assets', assets: debt / 2n, minUnits: debt / 2n } as const,
      repayEnabled: false,
      assets: parseEther('1'),
    },
    {
      name: 'a full repayment withdrawing all collateral',
      target: { type: 'units', units: maxUint256, maxBuyerAssets: (debt * 109n) / 100n } as const,
      repayEnabled: true,
      assets: maxUint256,
    },
  ])(
    'TakeRepayWithdrawCollateral: $name passes its derived limit',
    { timeout: TIMEOUT },
    async ({ target, repayEnabled, assets }, { client }) => {
      const market = await createMarket(client);
      await openPosition(client, market);
      const takeableOffers = await postOffer(client, { market, account: maker, buy: false });
      const { positionData, now } = await snapshot(client, borrower, market);
      const intentParams = {
        chainId: base.id,
        account: borrower,
        marketData: positionData.market,
        positionData,
        collateralPrices: [ORACLE_PRICE_SCALE],
        takeableOffers,
        target,
        repayEnabled,
        collateralWithdrawals: [{ collateralIndex: 0n, assets }],
        collateralReceiver: recipient,
        maxContinuousFee: 0n,
        now,
      };
      const plan = await prepareMidnightTakeRepayWithdrawCollateral(client, intentParams);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'erc20Approval',
        'midnightAuthorization',
        'midnightTakeRepayWithdrawCollateral',
      ]);
      const report = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan,
          intent: { type: 'midnightTakeRepayWithdrawCollateral', params: intentParams },
        }),
      );
      expect(operations(report)).toEqual(['midnightTakeRepayWithdrawCollateral']);
      expect(
        report.outcome.tokenDeltas.find(({ account }) => account === recipient)?.changes,
      ).toEqual([
        {
          token: market.collateralParams[0]?.token,
          diff: assets === maxUint256 ? collateralAssets : assets,
        },
      ]);
    },
  );
});
