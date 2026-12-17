import { Market, MarketParams as BlueMarketParams } from '@morpho-org/blue-sdk';
import {
  getMidnightBlueBuyCallbackAddress,
  getMidnightBlueBuyCallbackData,
  prepareMidnightSupplyBlueMakeLend,
  quoteBlueParkingShares,
  type MidnightSupplyBlueMakeLendPlanParams,
  type TransactionPlanIntent,
} from '@morpho-org/morpho-sdk';
import { blueAbi } from '@morpho-org/morpho-sdk/abis';
import { fetchBlueMarket } from '@morpho-org/morpho-sdk/fetch';
import { MarketParams, Offer } from '@morpho-org/morpho-sdk/midnight/entities';
import { ChainId, getChainAddress } from '@morpho-org/morpho-ts';
import { type AnvilTestClient, BASE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  concatHex,
  erc20Abi,
  type Hex,
  padHex,
  parseUnits,
  toHex,
  zeroAddress,
} from 'viem';
import { base } from 'viem/chains';
import { afterEach, describe, expect, vi } from 'vitest';

import { simulateTransactionPlan, type TransactionPlanSimulationReport } from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';
import { seededMarketData } from '../setup.js';

const inflateFloor = vi.hoisted(() => ({ factor: 1n }));
vi.mock('../../src/simulate/backends/blue-market.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/simulate/backends/blue-market.js')>();
  return {
    readBlueMarket: async (...args: Parameters<typeof actual.readBlueMarket>) => {
      const market = await actual.readBlueMarket(...args);
      return inflateFloor.factor === 1n
        ? market
        : new Market({
            ...market,
            totalSupplyShares: market.totalSupplyShares * inflateFloor.factor,
          });
    },
  };
});

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_FORK_BLOCK,
  stepsTracing: false,
}).extend<{ client: AnvilTestClient<typeof base> }>({
  client: async ({ client }, use) => {
    await client.setCode({ address: client.account.address, bytecode: '0x' });
    await use(client);
  },
});

const TIMEOUT = 180_000;
const blue = getChainAddress(ChainId.BaseMainnet, 'blue');
const usdc = getChainAddress(ChainId.BaseMainnet, 'usdc');
const wNative = getChainAddress(ChainId.BaseMainnet, 'wNative');
const rateRatifierV1 = getChainAddress(ChainId.BaseMainnet, 'rateRatifierV1');
const oracle: Address = '0x0000000000000000000000000000000000080000';
const callbackSalt = `0x${'cc'.repeat(32)}` as Hex;
const blueMarket = {
  loanToken: usdc,
  collateralToken: wNative,
  oracle,
  irm: getChainAddress(ChainId.BaseMainnet, 'adaptiveCurveIrm'),
  lltv: 860000000000000000n,
};
const midnightMarket = new MarketParams({
  chainId: base.id,
  midnight: getChainAddress(ChainId.BaseMainnet, 'midnight'),
  loanToken: usdc,
  collateralParams: [
    { token: wNative, lltv: 770000000000000000n, liquidationCursor: 300000000000000000n, oracle },
  ],
  maturity: 2_000_041_200n,
  rcfThreshold: 0n,
  enterGate: zeroAddress,
  liquidatorGate: zeroAddress,
});
const validation = {
  apiUrl: 'https://api.example/base/',
  fetch: async () =>
    new Response(JSON.stringify({ data: { issues: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
};

const clientFor = (client: AnvilTestClient<typeof base>) =>
  simulationClientFor(client.transport.url, base, 30_000);

/** Creates and seeds the Blue parking market, and funds the maker with the parked USDC. */
async function setUp(client: AnvilTestClient<typeof base>, assetsToPark: bigint) {
  const account = client.account.address;
  await client.setCode({
    address: oracle,
    bytecode: concatHex(['0x7f', padHex(toHex(10n ** 36n), { size: 32 }), '0x60005260206000f3']),
  });
  const seedAssets = parseUnits('1', 6);
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'createMarket',
    args: [blueMarket],
  });
  await client.deal({ erc20: usdc, account, amount: seedAssets + assetsToPark });
  await client.writeContract({
    address: usdc,
    abi: erc20Abi,
    functionName: 'approve',
    args: [blue, seedAssets],
  });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'supply',
    args: [blueMarket, seedAssets, 0n, account, '0x'],
  });
  await seededMarketData(client as unknown as AnvilTestClient, new BlueMarketParams(blueMarket));
  const callback = getMidnightBlueBuyCallbackAddress({
    chainId: base.id,
    owner: account,
    salt: callbackSalt,
  });
  const { timestamp: now } = await client.getBlock();
  const params = {
    chainId: base.id,
    account,
    now,
    offers: {
      type: 'rateV1',
      entries: [
        {
          offer: Offer.create({
            market: midnightMarket,
            buy: true,
            maker: account,
            expiry: midnightMarket.maturity,
            tick: 5_000n,
            group: `0x${'aa'.repeat(32)}`,
            ratifier: rateRatifierV1,
            continuousFeeCap: 0n,
            receiverIfMakerIsSeller: zeroAddress,
            reduceOnly: false,
            maxUnits: 0n,
            maxAssets: parseUnits('1', 6),
            callback,
            callbackData: getMidnightBlueBuyCallbackData(blueMarket),
          }),
          rate: 1_000_000_000n,
        },
      ],
    },
    blueMarket,
    assetsToPark,
    callbackSalt,
    validation,
  } satisfies MidnightSupplyBlueMakeLendPlanParams;
  const plan = await prepareMidnightSupplyBlueMakeLend(client, params);
  const intent = { type: 'midnightSupplyBlueMakeLend', params } as TransactionPlanIntent;
  return { plan, intent, callback };
}

const failureOf = (report: TransactionPlanSimulationReport) =>
  report.ok ? undefined : report.failures[0];

describe.sequential('TransactionPlan Blue-funded lend publication — Base fork', () => {
  afterEach(() => {
    inflateFloor.factor = 1n;
  });

  test(
    'passes on the share floor read at the pinned block, the entity preview',
    { timeout: TIMEOUT },
    async ({ client }) => {
      const assetsToPark = parseUnits('2', 6);
      const { plan, intent } = await setUp(client, assetsToPark);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'erc20Approval',
        'midnightAuthorization',
        'midnightSupplyBlueMakeLend',
      ]);
      const pinned = await client.getBlock();
      const floor = quoteBlueParkingShares(
        await fetchBlueMarket(new BlueMarketParams(blueMarket).id, client, {
          blockNumber: pinned.number,
        }),
        { assets: assetsToPark, timestamp: pinned.timestamp },
      );
      const report = await simulateTransactionPlan(clientFor(client), {
        plan,
        intent,
        blockNumber: pinned.number,
      });
      if (!report.ok) throw report.failures[0];
      expect(report.warnings).toEqual([]);
      expect(report.result.verification.operations).toMatchObject([
        {
          operation: 'midnightSupplyBlueMakeLend',
          checkedLimits: { quote: { assetsPaid: assetsToPark, sharesMinted: floor } },
        },
      ]);
    },
  );

  test(
    'a floor above the shares the parking mints fails as a sharesMinted violation',
    { timeout: TIMEOUT },
    async ({ client }) => {
      const { plan, intent } = await setUp(client, parseUnits('2', 6));
      inflateFloor.factor = 2n;
      const failure = failureOf(await simulateTransactionPlan(clientFor(client), { plan, intent }));
      expect(failure).toBeDefined();
      expect(failure).toMatchObject({ code: 'CONSUMER_LIMIT_VIOLATION' });
      expect(failure?.message).toContain('sharesMinted');
    },
  );
});
