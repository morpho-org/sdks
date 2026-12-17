import {
  prepareMidnightMakeBorrow,
  prepareMidnightMakeLend,
  prepareMidnightMakeRepay,
  prepareMidnightMakeWithdraw,
  prepareMidnightSupplyCollateralMakeBorrow,
  type MidnightMakeLendPlanParams,
  type TransactionPlan,
  type TransactionPlanIntent,
} from '@morpho-org/morpho-sdk';
import { midnightAbi } from '@morpho-org/morpho-sdk/midnight/abis';
import { MAX_TICK } from '@morpho-org/morpho-sdk/midnight/constants';
import { type MarketParams, Offer, Tree } from '@morpho-org/morpho-sdk/midnight/entities';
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
import { type Chain, maxUint128, maxUint256, numberToHex, parseEther, zeroAddress } from 'viem';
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

const { A: maker, B: counterparty } = E2E_MIDNIGHT_WALLETS;
const midnight = getChainAddress(base.id, 'midnight');
const units = parseEther('0.1');
const loanAssets = 1_000_000n;
const oldGroups = [numberToHex(1, { size: 32 }), numberToHex(4, { size: 32 })] as const;
const newGroup = numberToHex(2, { size: 32 });
const TIMEOUT = 180_000;

const clientFor = (client: AnvilTestClient<Chain>) =>
  simulationClientFor(client.transport.url, base, 30_000);

const passed = (report: TransactionPlanSimulationReport) => {
  if (!report.ok) throw report.failures[0];
  expect(report.warnings).toEqual([]);
  return report;
};

const firstFailure = (report: TransactionPlanSimulationReport) =>
  report.ok ? undefined : report.failures[0];

type Kind =
  | 'midnightMakeBorrow'
  | 'midnightMakeLend'
  | 'midnightMakeRepay'
  | 'midnightMakeWithdraw';

const PREPARE = {
  midnightMakeBorrow: prepareMidnightMakeBorrow,
  midnightMakeLend: prepareMidnightMakeLend,
  midnightMakeRepay: prepareMidnightMakeRepay,
  midnightMakeWithdraw: prepareMidnightMakeWithdraw,
} as const;

/** Gives the maker debt (repay) or credit (withdraw) from one fill against the counterparty. */
async function seedPosition(
  client: AnvilTestClient<Chain>,
  { market, kind }: { market: MarketParams; kind: 'midnightMakeRepay' | 'midnightMakeWithdraw' },
) {
  const collateral = parseEther('10');
  const [borrower, lender] =
    kind === 'midnightMakeRepay' ? [maker, counterparty] : [counterparty, maker];
  await fundE2eMidnightWallets(client, {
    market,
    wallets:
      kind === 'midnightMakeRepay'
        ? { A: { collateralAssets: collateral }, B: { loanAssets: units } }
        : { A: { loanAssets: units }, B: { collateralAssets: collateral } },
    approve: midnight,
  });
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [MarketUtils.toStruct(market), 0n, collateral, borrower],
  });
  const { timestamp } = await client.getBlock();
  const tree = Tree.create([
    Offer.create({
      market,
      maker: lender,
      buy: true,
      start: timestamp,
      expiry: timestamp + 7_200n,
      tick: MAX_TICK,
      ratifier: getChainAddress(base.id, 'setterRatifier'),
      maxUnits: units,
      continuousFeeCap: maxUint256,
    }),
  ]);
  await postE2eSetterTree(client, { chainId: base.id, maker: lender, tree });
  const [fill] = getE2eTakeableOffers({ tree, units });
  assert(fill);
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'take',
    args: [fill.offer, fill.ratifierData, fill.units, borrower, borrower, zeroAddress, '0x'],
  });
}

/** A fresh market, the maker's position for `kind`, and the publication intent for `type`. */
async function setUp(
  client: AnvilTestClient<Chain>,
  { kind, type, maxUnits = units }: { kind: Kind; type: 'priceV1' | 'rateV1'; maxUnits?: bigint },
) {
  const { timestamp: now } = await client.getBlock();
  const { params: market } = await createE2eMidnightMarket(client, base.id, {
    maturity: (now / 86_400n + 365n) * 86_400n + 15n * 3_600n,
  });
  if (kind === 'midnightMakeRepay' || kind === 'midnightMakeWithdraw') {
    await seedPosition(client, { market, kind });
  } else {
    await fundE2eMidnightWallets(client, {
      market,
      wallets: { A: kind === 'midnightMakeLend' ? { loanAssets } : {} },
    });
  }
  const { timestamp } = await client.getBlock();
  return { market, intent: intentFor({ kind, type, market, now: timestamp, maxUnits }) };
}

function intentFor({
  kind,
  type,
  market,
  now,
  maxUnits,
  cancelled = oldGroups,
}: {
  kind: Kind;
  type: 'priceV1' | 'rateV1';
  market: MarketParams;
  now: bigint;
  maxUnits: bigint;
  cancelled?: readonly `0x${string}`[];
}): {
  readonly type: Kind;
  readonly params: MidnightMakeLendPlanParams & { readonly now: bigint };
} {
  const buy = kind === 'midnightMakeLend' || kind === 'midnightMakeRepay';
  const offer = Offer.create({
    market,
    maker,
    ratifier: getChainAddress(base.id, type === 'priceV1' ? 'priceRatifierV1' : 'rateRatifierV1'),
    buy,
    reduceOnly: kind === 'midnightMakeRepay' || kind === 'midnightMakeWithdraw',
    start: now - 100n,
    expiry: now + 1_800n,
    tick: buy && type === 'rateV1' ? 4_000n : MAX_TICK,
    ...(kind === 'midnightMakeLend' ? { maxAssets: loanAssets } : { maxUnits }),
    group: newGroup,
  });
  const offers =
    type === 'priceV1'
      ? Tree.create({ type, entries: [{ offer }] })
      : Tree.create({ type, entries: [{ offer, rate: 1_000_000_000n }] });
  return {
    type: kind,
    params: {
      chainId: base.id,
      account: maker,
      now,
      offers,
      cancellations: cancelled.map((group) => ({ group, maxConsumed: maxUint128 })),
      validation: false as const,
      ...(buy && { loanToken: market.loanToken, loanAssets }),
    } as MidnightMakeLendPlanParams & { readonly now: bigint },
  };
}

const prepare = (client: AnvilTestClient<Chain>, intent: ReturnType<typeof intentFor>) =>
  (PREPARE[intent.type] as (c: typeof client, p: typeof intent.params) => Promise<TransactionPlan>)(
    client,
    intent.params,
  );

describe.sequential('simulateTransactionPlan: Midnight maker publications on a Base fork', () => {
  test.for(
    (['priceV1', 'rateV1'] as const).flatMap((type) =>
      (
        [
          'midnightMakeBorrow',
          'midnightMakeLend',
          'midnightMakeRepay',
          'midnightMakeWithdraw',
        ] as const
      ).map((kind) => ({ type, kind })),
    ),
  )(
    '$kind with a $type tree: passes as an exact publication effect',
    { timeout: TIMEOUT },
    async ({ type, kind }, { client }) => {
      const { intent } = await setUp(client, { kind, type });
      const plan = await prepare(client, intent);
      const report = passed(
        await simulateTransactionPlan(clientFor(client), {
          plan,
          intent: intent as TransactionPlanIntent,
        }),
      );
      expect(
        (
          report.result.verification.limits as { readonly effects?: readonly unknown[] }
        ).effects?.at(-1),
      ).toMatchObject({
        type: 'midnightPublication',
        onBehalf: maker,
        root: (intent.params.offers as { readonly root: `0x${string}` }).root,
        cancelledGroups: [...oldGroups],
      });
      expect(
        report.outcome.tokenDeltas.find(({ account }) => account === maker)?.changes ?? [],
      ).toEqual([]);
    },
  );

  test(
    'a plan publishing another leaf fails as intentMismatch',
    { timeout: TIMEOUT },
    async ({ client }) => {
      const { market, intent } = await setUp(client, {
        kind: 'midnightMakeBorrow',
        type: 'priceV1',
      });
      const other = intentFor({
        kind: 'midnightMakeBorrow',
        type: 'priceV1',
        market,
        now: intent.params.now,
        maxUnits: units * 2n,
      });
      const plan = await prepare(client, other);
      expect(
        firstFailure(
          await simulateTransactionPlan(clientFor(client), {
            plan,
            intent: intent as TransactionPlanIntent,
          }),
        ),
      ).toMatchObject({
        reason: 'intentMismatch',
        field: 'inputs.root',
      });
    },
  );

  test(
    'a payload for another tree under the intended root fails as intentMismatch',
    { timeout: TIMEOUT },
    async ({ client }) => {
      const { market, intent } = await setUp(client, {
        kind: 'midnightMakeBorrow',
        type: 'priceV1',
      });
      const plan = await prepare(client, intent);
      const other = await prepare(
        client,
        intentFor({
          kind: 'midnightMakeBorrow',
          type: 'priceV1',
          market,
          now: intent.params.now,
          maxUnits: units * 2n,
        }),
      );
      const otherStep = other.steps.at(-1);
      assert(otherStep);
      const otherPayload = (otherStep.action.inputs as { payload: `0x${string}` }).payload;
      const operation = plan.steps.at(-1);
      assert(operation);
      const swapped = {
        ...plan,
        steps: [
          ...plan.steps.slice(0, -1),
          {
            ...operation,
            action: {
              ...operation.action,
              inputs: { ...operation.action.inputs, payload: otherPayload },
            },
          },
        ],
      } as TransactionPlan;
      expect(
        firstFailure(
          await simulateTransactionPlan(clientFor(client), {
            plan: swapped,
            intent: intent as TransactionPlanIntent,
          }),
        ),
      ).toMatchObject({
        reason: 'intentMismatch',
        field: expect.stringMatching(/^inputs\.payload/),
      });
    },
  );

  test(
    'a plan cancelling only part of the intended groups fails as intentMismatch',
    { timeout: TIMEOUT },
    async ({ client }) => {
      const { market, intent } = await setUp(client, {
        kind: 'midnightMakeBorrow',
        type: 'priceV1',
      });
      const partial = intentFor({
        kind: 'midnightMakeBorrow',
        type: 'priceV1',
        market,
        now: intent.params.now,
        maxUnits: units,
        cancelled: [oldGroups[0]],
      });
      const plan = await prepare(client, partial);
      expect(
        firstFailure(
          await simulateTransactionPlan(clientFor(client), {
            plan,
            intent: intent as TransactionPlanIntent,
          }),
        ),
      ).toMatchObject({
        reason: 'intentMismatch',
        field: 'inputs.cancellations',
      });
    },
  );

  test(
    'a plan missing the bundle grant fails in simulation, not as a mismatch',
    { timeout: TIMEOUT },
    async ({ client }) => {
      const { intent } = await setUp(client, { kind: 'midnightMakeBorrow', type: 'priceV1' });
      const plan = await prepare(client, intent);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'midnightAuthorization',
        'midnightMakeBorrow',
      ]);
      const withoutGrant = { ...plan, steps: plan.steps.slice(1) } as TransactionPlan;
      const failure = firstFailure(
        await simulateTransactionPlan(clientFor(client), {
          plan: withoutGrant,
          intent: intent as TransactionPlanIntent,
        }),
      );
      expect(failure).toBeDefined();
      expect(failure).not.toMatchObject({ reason: 'intentMismatch' });
    },
  );
  test(
    'SupplyCollateralMakeBorrow: collateral supply and publication pass on the derived operation; another tree fails',
    { timeout: TIMEOUT },
    async ({ client }) => {
      const collateralAssets = parseEther('10');
      const { timestamp: now } = await client.getBlock();
      const { params: market } = await createE2eMidnightMarket(client, base.id, {
        maturity: (now / 86_400n + 365n) * 86_400n + 15n * 3_600n,
      });
      await fundE2eMidnightWallets(client, { market, wallets: { A: { collateralAssets } } });
      const { timestamp } = await client.getBlock();
      const borrow = intentFor({
        kind: 'midnightMakeBorrow',
        type: 'priceV1',
        market,
        now: timestamp,
        maxUnits: units,
      });
      const params = {
        ...borrow.params,
        collateral: { market, supplies: [{ collateralIndex: 0n, assets: collateralAssets }] },
      };
      const intent = {
        type: 'midnightSupplyCollateralMakeBorrow',
        params,
      } as unknown as TransactionPlanIntent;
      const plan = await prepareMidnightSupplyCollateralMakeBorrow(client, params);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'erc20Approval',
        'midnightAuthorization',
        'midnightSupplyCollateralMakeBorrow',
      ]);
      const report = passed(await simulateTransactionPlan(clientFor(client), { plan, intent }));
      expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
        'midnightSupplyCollateralMakeBorrow',
      ]);
      expect(report.outcome.tokenDeltas.find(({ account }) => account === maker)?.changes).toEqual([
        { token: market.collateralParams[0]?.token, diff: -collateralAssets },
      ]);

      const other = await prepareMidnightSupplyCollateralMakeBorrow(client, {
        ...params,
        offers: intentFor({
          kind: 'midnightMakeBorrow',
          type: 'priceV1',
          market,
          now: timestamp,
          maxUnits: units * 2n,
        }).params.offers,
      });
      expect(
        firstFailure(await simulateTransactionPlan(clientFor(client), { plan: other, intent })),
      ).toMatchObject({ reason: 'intentMismatch', field: 'inputs.root' });
    },
  );
});
