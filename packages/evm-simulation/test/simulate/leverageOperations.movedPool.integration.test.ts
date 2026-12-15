import { getChainAddress, getChainAddresses } from '@morpho-org/blue-sdk';
import {
  buildTransactions,
  leverageDeadline,
  morphoViemExtension,
  parseTransactionPlan,
  prepareBlueDelever,
  serializeTransactionPlan,
} from '@morpho-org/morpho-sdk';
import { blueAbi, zeroExAllowanceHolderAbi } from '@morpho-org/morpho-sdk/abis';
import { markets } from '@morpho-org/morpho-test';
import { type AnvilTestClient, BASE_LEVERAGE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { readFileSync } from 'node:fs';
import {
  type Address,
  decodeErrorResult,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  parseAbi,
  parseEther,
  parseUnits,
} from 'viem';
import { base } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import {
  type LeverageOperationLimit,
  type SimulationEffect,
  SimulationRevertedError,
  type SimulationTransaction,
  simulate,
} from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';
import { setZeroExQuoteDeadline } from './zeroExRecordedDeadline.js';

interface RecordedQuote {
  readonly blockNumber: string;
  readonly buyAmount: string;
  readonly sellAmount?: string;
  readonly maxSellAmount?: string;
  readonly estimatedNetSellAmount?: string;
  readonly transaction: { readonly to: string; readonly data: Hex };
}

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

/**
 * Real Base 0x allowance-holder quotes with every source but Uniswap_V3 excluded (slippagePpm 5000), read from
 * morpho-sdk's fixtures so both packages replay the same bytes at the Base leverage fork block: the user's
 * exact-output quote buying 100 USDC with WETH, taken by the registry's deployed bundle for the user 0x2222…, and a
 * 2,000 WETH sell from 0x3333… that moves the same pool past the user quote's slippage.
 */
const userQuote = readQuote('b-s29-delever-exact-output-user');
const moverQuote = readQuote('b-s29-delever-mover');

const settlerErrorsAbi = parseAbi([
  'error TooMuchSlippage(address token, uint256 expected, uint256 actual)',
]);

/** The registry's deployed bundle on Base, taker and recipient of the recorded quotes. */
const BUNDLE = getChainAddress(base.id, 'bundles.zeroExLeverageBundlesV1');
const USER = getAddress('0x2222222222222222222222222222222222222222');
const MOVER = getAddress('0x3333333333333333333333333333333333333333');
const market = markets[base.id].usdc_eth;
const { blue: MORPHO } = getChainAddresses(base.id);
const WETH = market.collateralToken;
const USDC = market.loanToken;
const COLLATERAL = parseEther('1');
const DEBT = parseUnits('500', 6);

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_LEVERAGE_FORK_BLOCK,
});

/** Sends `txs` from `from`, impersonated, one per block. */
const sendAs = async (
  client: AnvilTestClient<typeof base>,
  {
    from,
    txs,
  }: {
    readonly from: Address;
    readonly txs: readonly { readonly to: Address; readonly data: Hex }[];
  },
) => {
  await client.impersonateAccount({ address: from });
  await client.setBalance({ address: from, value: parseEther('10') });
  for (const { to, data } of txs) {
    await client.sendTransaction({ account: from, to, data, chain: base });
  }
  await client.stopImpersonatingAccount({ address: from });
};

const run = (
  client: AnvilTestClient<typeof base>,
  {
    limit,
    delever,
    effects,
  }: {
    readonly limit: LeverageOperationLimit;
    readonly delever: readonly SimulationTransaction[];
    readonly effects?: readonly SimulationEffect[];
  },
) =>
  simulate(
    simulationClientFor(client.transport.url, base, 60_000),
    { limits: { operations: [limit], effects }, transactions: delever },
    { timeoutMs: 60_000 },
  );

describe('simulate: an exact-output Delever whose 0x pool moves after the quote', () => {
  test("S-29 error: a pool move past the quote's slippage is reported as a revert", async ({
    client,
  }) => {
    // The registry's bundle is deployed at the leverage fork block: the test runs its code, not an etched copy.
    expect((await client.getCode({ address: BUNDLE }))?.length ?? 0).toBeGreaterThan(2);
    await client.deal({ erc20: WETH, account: USER, amount: COLLATERAL });
    await sendAs(client, {
      from: USER,
      txs: [
        {
          to: WETH,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [MORPHO, COLLATERAL],
          }),
        },
        {
          to: MORPHO,
          data: encodeFunctionData({
            abi: blueAbi,
            functionName: 'supplyCollateral',
            args: [market, COLLATERAL, USER, '0x'],
          }),
        },
        {
          to: MORPHO,
          data: encodeFunctionData({
            abi: blueAbi,
            functionName: 'borrow',
            args: [market, DEBT, 0n, USER, USER],
          }),
        },
      ],
    });

    const buyAmount = BigInt(userQuote.buyAmount);
    const maxSellAmount = BigInt(userQuote.maxSellAmount ?? 0);
    const exec = decodeFunctionData({
      abi: zeroExAllowanceHolderAbi,
      data: userQuote.transaction.data,
    });
    const [settler] = exec.args as readonly [Address, ...unknown[]];
    const leverageData = await client
      .extend(morphoViemExtension())
      .morpho.blue(market, base.id)
      .getLeverageData({ userAddress: USER });
    const slippage = 5_000_000_000_000_000n;
    const prepared = await prepareBlueDelever(client, {
      chainId: base.id,
      account: USER,
      marketParams: market,
      leverageData,
      now: leverageData.block.timestamp,
      slippage,
      quote: {
        chainId: base.id,
        taker: BUNDLE,
        txOrigin: USER,
        slippage,
        sellToken: WETH,
        buyToken: USDC,
        blockNumber: BigInt(userQuote.blockNumber),
        zid: 'recorded',
        mode: 'exactOutput',
        buyAmount,
        maxSellAmount,
        estimatedNetSellAmount: BigInt(userQuote.estimatedNetSellAmount ?? maxSellAmount),
        transaction: {
          to: getAddress(userQuote.transaction.to),
          data: setZeroExQuoteDeadline(userQuote.transaction.data, leverageDeadline(leverageData)),
          value: 0n,
        },
      },
    });
    const transactions = buildTransactions(
      parseTransactionPlan(serializeTransactionPlan(prepared)),
    );
    const [, built] = transactions;
    assert(built?.action.type === 'blueDelever');
    const signed = built.action.args;
    expect([signed.maxCollateralToSell, signed.minRepayAssets]).toEqual([maxSellAmount, buyAmount]);
    const limit: LeverageOperationLimit = {
      type: 'blueDelever',
      marketId: market.id,
      account: USER,
      zeroExQuote: {
        settler,
        sellToken: WETH,
        buyToken: USDC,
        mode: 'exactOutput',
        buyAmount,
        maxSellAmount,
      },
    };
    const delever = transactions.map((transaction) => ({
      from: USER,
      to: transaction.to,
      data: transaction.data,
      value: transaction.value,
    }));

    expect(transactions.map(({ action }) => action.type)).toEqual([
      'blueAuthorization',
      'blueDelever',
      'blueAuthorization',
    ]);
    const revoke: SimulationEffect = {
      type: 'blueAuthorization',
      authorizer: USER,
      authorized: BUNDLE,
      isAuthorized: false,
    };

    // Before the move, the Delever passes its limit and the last transaction revokes the bundle.
    const before = await run(client, { limit, delever, effects: [revoke] });
    assert(before.ok);
    const checked = before.result.verification.limits;
    assert(checked !== 'none');
    expect(checked.effects).toEqual([{ ...revoke, txIdx: transactions.length - 1 }]);

    const moverSell = BigInt(moverQuote.sellAmount ?? 0);
    const allowanceHolder = getAddress(moverQuote.transaction.to);
    await client.deal({ erc20: WETH, account: MOVER, amount: moverSell });
    await sendAs(client, {
      from: MOVER,
      txs: [
        {
          to: WETH,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [allowanceHolder, moverSell],
          }),
        },
        { to: allowanceHolder, data: moverQuote.transaction.data },
      ],
    });

    const after = await run(client, { limit, delever });
    assert(!after.ok);
    expect(after.failures).toHaveLength(1);
    const [failure] = after.failures;
    assert(failure instanceof SimulationRevertedError);
    // The Delever itself reverts on the Settler's floor: maxSellAmount no longer buys the quoted USDC.
    expect(failure.transactionIndex).toBe(1);
    assert(failure.revertData !== undefined);
    const { errorName, args } = decodeErrorResult({
      abi: settlerErrorsAbi,
      data: failure.revertData,
    });
    expect(errorName).toBe('TooMuchSlippage');
    const [token, expected, actual] = args;
    expect(token).toBe(USDC);
    expect(expected).toBe(buyAmount);
    expect(actual).toBeLessThan(buyAmount);
  });
});
