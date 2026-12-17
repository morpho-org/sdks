import { ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import {
  prepareMidnightCancelOffers,
  prepareMidnightRedeem,
  prepareMidnightRepayWithdrawCollateral,
  prepareMidnightWithdrawCollateral,
} from '@morpho-org/morpho-sdk';
import { midnightAbi } from '@morpho-org/morpho-sdk/midnight/abis';
import { MAX_TICK } from '@morpho-org/morpho-sdk/midnight/constants';
import { Offer, Tree } from '@morpho-org/morpho-sdk/midnight/entities';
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
import { type Address, type Chain, type Hex, maxUint256, parseEther, zeroAddress } from 'viem';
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

const { A: borrower, B: lender, D: recipient } = E2E_MIDNIGHT_WALLETS;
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

/** A borrower with collateral and `debt` borrowed from the lender's offer, on a fresh market. */
async function openPosition(client: AnvilTestClient<Chain>) {
  const { params } = await createE2eMidnightMarket(client, base.id);
  const market = MarketUtils.toStruct(params);
  await fundE2eMidnightWallets(client, {
    market: params,
    wallets: {
      A: { collateralAssets, loanAssets: debt },
      B: { loanAssets: debt },
      D: {},
    },
    approve: midnight,
  });
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [market, 0n, collateralAssets, borrower],
  });
  const { timestamp } = await client.getBlock();
  const tree = Tree.create([
    Offer.create({
      market: params,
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
  return params;
}

async function snapshot(client: AnvilTestClient<Chain>, user: Address, marketId: Hex) {
  const block = await client.getBlock();
  const positionData = await fetchAccrualPosition(client, {
    marketId,
    user,
    blockNumber: block.number,
  });
  return { positionData, now: block.timestamp };
}

describe.sequential('simulateTransactionPlan: direct Midnight plans on a Base fork', () => {
  test(
    'WithdrawCollateral: passes its derived limit to another receiver; a plan for another receiver fails',
    async ({ client }) => {
      const params = await openPosition(client);
      const { positionData, now } = await snapshot(client, borrower, MarketUtils.toId(params));
      const intentParams = {
        chainId: base.id,
        account: borrower,
        marketData: positionData.market,
        positionData,
        collateralPrices: [ORACLE_PRICE_SCALE],
        assets: parseEther('1'),
        receiver: recipient,
        now,
      };
      const plan = await prepareMidnightWithdrawCollateral(client, intentParams);
      const report = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan,
          intent: { type: 'midnightWithdrawCollateral', params: intentParams },
        }),
      );
      expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
        'midnightWithdrawCollateralBatch',
      ]);
      expect(
        report.outcome.tokenDeltas.find(({ account }) => account === recipient)?.changes,
      ).toEqual([{ token: params.collateralParams[0]?.token, diff: parseEther('1') }]);

      const toSelf = await prepareMidnightWithdrawCollateral(client, {
        ...intentParams,
        receiver: borrower,
      });
      const mismatch = await simulateTransactionPlan(clientFor(client), {
        plan: toSelf,
        intent: { type: 'midnightWithdrawCollateral', params: intentParams },
      });
      expect(mismatch.ok ? undefined : mismatch.failures[0]).toMatchObject({
        reason: 'intentMismatch',
        field: 'inputs.receiver',
      });
    },
    TIMEOUT,
  );

  test(
    'RepayWithdrawCollateral: a partial repayment with its approval and bundle authorization passes',
    async ({ client }) => {
      const params = await openPosition(client);
      const { positionData, now } = await snapshot(client, borrower, MarketUtils.toId(params));
      const intentParams = {
        chainId: base.id,
        account: borrower,
        marketData: positionData.market,
        positionData,
        collateralPrices: [ORACLE_PRICE_SCALE],
        repay: { type: 'assets', assets: debt / 2n } as const,
        collateralWithdrawals: [{ collateralIndex: 0n, assets: parseEther('1') }],
        now,
      };
      await client.approve({
        account: borrower,
        address: params.loanToken,
        args: [getChainAddress(base.id, 'midnightBundlesV2'), 0n],
      });
      const plan = await prepareMidnightRepayWithdrawCollateral(client, intentParams);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'erc20Approval',
        'midnightAuthorization',
        'midnightRepayWithdrawCollateral',
      ]);
      const intent = { type: 'midnightRepayWithdrawCollateral', params: intentParams } as const;
      const report = passed(await simulateTransactionPlan(clientFor(client), { plan, intent }));
      expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
        'midnightRepayWithdrawCollateral',
      ]);

      const larger = await prepareMidnightRepayWithdrawCollateral(client, {
        ...intentParams,
        repay: { type: 'assets', assets: debt },
      });
      const mismatch = await simulateTransactionPlan(clientFor(client), { plan: larger, intent });
      expect(mismatch.ok ? undefined : mismatch.failures[0]).toMatchObject({
        reason: 'intentMismatch',
      });
    },
    TIMEOUT,
  );

  test(
    'RepayWithdrawCollateral: a full repayment withdrawing all collateral passes on the snapshot quote',
    async ({ client }) => {
      const params = await openPosition(client);
      const { positionData, now } = await snapshot(client, borrower, MarketUtils.toId(params));
      const intentParams = {
        chainId: base.id,
        account: borrower,
        marketData: positionData.market,
        positionData,
        collateralPrices: [ORACLE_PRICE_SCALE],
        repay: { type: 'full', maxBuyerAssets: (debt * 11n) / 10n } as const,
        collateralWithdrawals: [{ collateralIndex: 0n, assets: maxUint256 }],
        now,
      };
      const plan = await prepareMidnightRepayWithdrawCollateral(client, intentParams);
      const report = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan,
          intent: { type: 'midnightRepayWithdrawCollateral', params: intentParams },
        }),
      );
      expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
        'midnightRepayWithdrawCollateral',
      ]);
      expect(
        report.outcome.tokenDeltas.find(({ account }) => account === borrower)?.changes,
      ).toContainEqual({ token: params.collateralParams[0]?.token, diff: collateralAssets });
    },
    TIMEOUT,
  );

  test(
    'Redeem: a lender redeems repaid credit to another receiver on its derived limit',
    async ({ client }) => {
      const params = await openPosition(client);
      await client.writeContract({
        account: borrower,
        address: midnight,
        abi: midnightAbi,
        functionName: 'repay',
        args: [MarketUtils.toStruct(params), debt, borrower, zeroAddress, '0x'],
      });
      const { positionData, now } = await snapshot(client, lender, MarketUtils.toId(params));
      expect(positionData.credit).toBeGreaterThan(0n);
      const intentParams = {
        chainId: base.id,
        account: lender,
        positionData,
        units: debt / 4n,
        receiver: recipient,
        now,
      };
      const plan = await prepareMidnightRedeem(client, intentParams);
      const report = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan,
          intent: { type: 'midnightRedeem', params: intentParams },
        }),
      );
      expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
        'midnightRedeem',
      ]);
    },
    TIMEOUT,
  );

  test(
    'CancelOffers: the intended groups pass as an exact effect; an injected group fails',
    async ({ client }) => {
      const groups = [`0x${'aa'.repeat(32)}`, `0x${'bb'.repeat(32)}`] as const;
      const { timestamp: now } = await client.getBlock();
      const intentParams = { chainId: base.id, account: lender, groups, now };
      const plan = await prepareMidnightCancelOffers(client, intentParams);
      const intent = { type: 'midnightCancelOffers', params: intentParams } as const;
      const report = passed(await simulateTransactionPlan(clientFor(client), { plan, intent }));
      expect(report.result.verification.operations).toEqual([]);

      const injected = await prepareMidnightCancelOffers(client, {
        ...intentParams,
        groups: [...groups, `0x${'cc'.repeat(32)}`],
      });
      const mismatch = await simulateTransactionPlan(clientFor(client), {
        plan: injected,
        intent,
      });
      expect(mismatch.ok ? undefined : mismatch.failures[0]).toMatchObject({
        reason: 'intentMismatch',
      });
    },
    TIMEOUT,
  );
});
