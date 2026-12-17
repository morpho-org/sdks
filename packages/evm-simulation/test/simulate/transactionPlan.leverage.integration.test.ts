import { getChainAddress, getChainAddresses } from '@morpho-org/blue-sdk';
import {
  leverageDeadline,
  morphoViemExtension,
  prepareBlueDelever,
  prepareBlueLever,
} from '@morpho-org/morpho-sdk';
import { blueAbi } from '@morpho-org/morpho-sdk/abis';
import { markets } from '@morpho-org/morpho-test';
import { type AnvilTestClient, BASE_LEVERAGE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { readFileSync } from 'node:fs';
import {
  type Address,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  isAddressEqual,
  parseEther,
  parseUnits,
} from 'viem';
import { base } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import { simulateTransactionPlan, type TransactionPlanSimulationReport } from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';
import { setZeroExQuoteDeadline } from './zeroExRecordedDeadline.js';

interface RecordedQuote {
  readonly blockNumber: string;
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly buyAmount: string;
  readonly maxSellAmount?: string;
  readonly estimatedNetSellAmount?: string;
  readonly transaction: { readonly to: Address; readonly data: Hex };
}

/** A 0x quote recorded for morpho-sdk's leverage round trips, with the registry's bundle as taker and recipient. */
const readQuote = (name: string): RecordedQuote =>
  (
    JSON.parse(
      readFileSync(
        new URL(
          `../../../morpho-sdk/test/fixtures/zeroExRegistryQuotes/${name}.json`,
          import.meta.url,
        ),
        'utf8',
      ),
    ) as { readonly response: RecordedQuote }
  ).response;

/** Base, 1 wstETH bought for at most 1.2567 WETH. */
const LEVER_QUOTE = readQuote('b-lever-high-impact-control');
/** Base, an exact-output WETH sale that buys the USDC repaying part of the debt. */
const DELEVER_QUOTE = readQuote('b-s29-delever-exact-output-user');

/** The registry's deployed bundle at the Base leverage fork block, taker of both recordings. */
const BUNDLE = getChainAddress(base.id, 'bundles.zeroExLeverageBundlesV1');
const USER = getAddress('0x2222222222222222222222222222222222222222');
const { blue: MORPHO } = getChainAddresses(base.id);
const SLIPPAGE = 5_000_000_000_000_000n;
/** A cold fork can take minutes to serve a 0x route's state. */
const SIMULATION_TIMEOUT_MS = 120_000;
const TEST_TIMEOUT = 300_000;

const test = createViemTest(base, {
  forkUrl: process.env.BASE_RPC_URL ?? getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_LEVERAGE_FORK_BLOCK,
});

const clientFor = (client: AnvilTestClient<typeof base>) =>
  simulationClientFor(client.transport.url, base, SIMULATION_TIMEOUT_MS);

const toQuote = (recorded: RecordedQuote, deadline: bigint) => {
  assert(recorded.maxSellAmount != null);
  return {
    chainId: base.id,
    taker: BUNDLE,
    txOrigin: USER,
    slippage: SLIPPAGE,
    sellToken: recorded.sellToken,
    buyToken: recorded.buyToken,
    blockNumber: BigInt(recorded.blockNumber),
    zid: 'recorded',
    mode: 'exactOutput',
    buyAmount: BigInt(recorded.buyAmount),
    maxSellAmount: BigInt(recorded.maxSellAmount),
    estimatedNetSellAmount: BigInt(recorded.estimatedNetSellAmount ?? recorded.maxSellAmount),
    transaction: {
      to: recorded.transaction.to,
      data: setZeroExQuoteDeadline(recorded.transaction.data, deadline),
      value: 0n,
    },
  } as const;
};

type Passing = Extract<TransactionPlanSimulationReport, { readonly ok: true }>;

const passed = (report: TransactionPlanSimulationReport): Passing => {
  if (!report.ok) throw report.failures[0];
  expect(report.warnings).toEqual([]);
  return report;
};

const userPosition = (report: Passing, marketId: Hex) =>
  report.outcome.bluePositions.find(
    (delta) => delta.marketId === marketId && isAddressEqual(delta.account, USER),
  );

/** Every grant the plan opened is closed again by the end of the bundle. */
const noGrantLeftOpen = (report: Passing) =>
  report.outcome.grants.length > 0 &&
  report.outcome.grants.every(({ after }) => after === false || after === 0n);

describe.sequential('simulateTransactionPlan: 0x leverage plans on a Base fork', () => {
  test(
    'Lever: passes its leverage limit, grows the position and closes the bundle grants',
    async ({ client }) => {
      expect((await client.getCode({ address: BUNDLE }))?.length ?? 0).toBeGreaterThan(2);
      const marketParams = markets[base.id].eth_wstEth;
      const collateralAssets = parseUnits('5', 18);
      await client.deal({
        erc20: marketParams.collateralToken,
        account: USER,
        amount: collateralAssets,
      });
      const leverageData = await client
        .extend(morphoViemExtension())
        .morpho.blue(marketParams, base.id)
        .getLeverageData({ userAddress: USER });
      const params = {
        chainId: base.id,
        account: USER,
        marketParams,
        leverageData,
        slippage: SLIPPAGE,
        quote: toQuote(LEVER_QUOTE, leverageDeadline(leverageData)),
        collateralAssets,
        loanAssets: 0n,
        now: leverageData.block.timestamp,
      };
      const plan = await prepareBlueLever(client, params);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'erc20Approval',
        'zeroExLeverageAuthorization',
        'blueLever',
        'zeroExLeverageRevocation',
      ]);

      const report = passed(
        await simulateTransactionPlan(
          clientFor(client),
          { plan, intent: { type: 'blueLever', params } },
          { timeoutMs: SIMULATION_TIMEOUT_MS },
        ),
      );

      expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
        'blueLever',
      ]);
      const position = userPosition(report, marketParams.id);
      expect(position?.collateral).toBeGreaterThan(collateralAssets);
      expect(position?.borrowShares).toBeGreaterThan(0n);
      expect(noGrantLeftOpen(report)).toBe(true);
      // The 0x route's liquidity source sells wstETH to the bundle.
      expect(
        report.outcome.tokenDeltas.some(
          ({ account, changes }) =>
            ![USER, BUNDLE, MORPHO].some((known) => isAddressEqual(account, known)) &&
            changes.some(
              ({ token, diff }) => isAddressEqual(token, marketParams.collateralToken) && diff < 0n,
            ),
        ),
      ).toBe(true);
    },
    TEST_TIMEOUT,
  );

  test(
    'Lever: a plan prepared from a different intent fails as intentMismatch before any RPC request',
    async ({ client }) => {
      const marketParams = markets[base.id].eth_wstEth;
      const collateralAssets = parseUnits('5', 18);
      await client.deal({
        erc20: marketParams.collateralToken,
        account: USER,
        amount: collateralAssets,
      });
      const leverageData = await client
        .extend(morphoViemExtension())
        .morpho.blue(marketParams, base.id)
        .getLeverageData({ userAddress: USER });
      const params = {
        chainId: base.id,
        account: USER,
        marketParams,
        leverageData,
        slippage: SLIPPAGE,
        quote: toQuote(LEVER_QUOTE, leverageDeadline(leverageData)),
        collateralAssets,
        loanAssets: 0n,
        now: leverageData.block.timestamp,
      };
      const plan = await prepareBlueLever(client, {
        ...params,
        collateralAssets: collateralAssets / 2n,
      });

      const report = await simulateTransactionPlan(
        clientFor(client),
        { plan, intent: { type: 'blueLever', params } },
        { timeoutMs: SIMULATION_TIMEOUT_MS },
      );

      // The plan's signed amounts are not the intent's: rejected before any RPC request.
      expect(report.ok ? undefined : report.failures[0]).toMatchObject({
        reason: 'intentMismatch',
        field: 'inputs.collateralAssets',
      });
    },
    TEST_TIMEOUT,
  );

  test(
    'Delever: sells collateral through 0x to repay debt, shrinks the position and closes the bundle grant',
    async ({ client }) => {
      expect((await client.getCode({ address: BUNDLE }))?.length ?? 0).toBeGreaterThan(2);
      const marketParams = markets[base.id].usdc_eth;
      const collateral = parseEther('1');
      await client.deal({ erc20: marketParams.collateralToken, account: USER, amount: collateral });
      await client.impersonateAccount({ address: USER });
      await client.setBalance({ address: USER, value: parseEther('10') });
      for (const { to, data } of [
        {
          to: marketParams.collateralToken,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [MORPHO, collateral],
          }),
        },
        {
          to: MORPHO,
          data: encodeFunctionData({
            abi: blueAbi,
            functionName: 'supplyCollateral',
            args: [marketParams, collateral, USER, '0x'],
          }),
        },
        {
          to: MORPHO,
          data: encodeFunctionData({
            abi: blueAbi,
            functionName: 'borrow',
            args: [marketParams, parseUnits('500', 6), 0n, USER, USER],
          }),
        },
      ]) {
        await client.sendTransaction({ account: USER, to, data });
      }
      const leverageData = await client
        .extend(morphoViemExtension())
        .morpho.blue(marketParams, base.id)
        .getLeverageData({ userAddress: USER });
      const params = {
        chainId: base.id,
        account: USER,
        marketParams,
        leverageData,
        now: leverageData.block.timestamp,
        slippage: SLIPPAGE,
        quote: toQuote(DELEVER_QUOTE, leverageDeadline(leverageData)),
      };
      const plan = await prepareBlueDelever(client, params);
      expect(plan.steps.map(({ action }) => action.type)).toEqual([
        'zeroExLeverageAuthorization',
        'blueDelever',
        'zeroExLeverageRevocation',
      ]);

      const report = passed(
        await simulateTransactionPlan(
          clientFor(client),
          { plan, intent: { type: 'blueDelever', params } },
          { timeoutMs: SIMULATION_TIMEOUT_MS },
        ),
      );

      expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
        'blueDelever',
      ]);
      const position = userPosition(report, marketParams.id);
      expect(position?.collateral).toBeLessThan(0n);
      expect(position?.borrowShares).toBeLessThan(0n);
      expect(noGrantLeftOpen(report)).toBe(true);

      const smallerQuote = toQuote(
        { ...DELEVER_QUOTE, buyAmount: String(BigInt(DELEVER_QUOTE.buyAmount) / 2n) },
        leverageDeadline(leverageData),
      );
      const otherPlan = await prepareBlueDelever(client, { ...params, quote: smallerQuote });
      const mismatch = await simulateTransactionPlan(
        clientFor(client),
        { plan: otherPlan, intent: { type: 'blueDelever', params } },
        { timeoutMs: SIMULATION_TIMEOUT_MS },
      );
      expect(mismatch.ok ? undefined : mismatch.failures[0]).toMatchObject({
        reason: 'intentMismatch',
      });
    },
    TEST_TIMEOUT,
  );
});
