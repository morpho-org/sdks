import { getChainAddresses } from '@morpho-org/blue-sdk';
import { computeDeleverLimits, morphoViemExtension } from '@morpho-org/morpho-sdk';
import {
  blueAbi,
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
} from '@morpho-org/morpho-sdk/abis';
import { markets } from '@morpho-org/morpho-test';
import { etchZeroExLeverageBundle } from '@morpho-org/morpho-test/leverage';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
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
import { assert, describe, expect, vi } from 'vitest';

import {
  type LeverageOperationLimit,
  SimulationRevertedError,
  type SimulationTransaction,
  simulate,
} from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';

interface RecordedQuote {
  readonly blockNumber: string;
  readonly buyAmount: string;
  readonly sellAmount?: string;
  readonly maxSellAmount?: string;
  readonly transaction: { readonly to: string; readonly data: Hex };
}

const readQuote = (name: string): RecordedQuote =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/zeroExMovedPool/${name}.json`, import.meta.url), 'utf8'),
  );

/**
 * Real Base 0x allowance-holder quotes recorded at block 65652479 with every source but Uniswap_V3 excluded
 * (slippagePpm 5000): the user's exact-output quote buying 100 USDC with WETH, taken by the bundle at 0x1111… for
 * the user 0x2222…, and a 2,000 WETH sell from 0x3333… that moves the same pool past the user quote's slippage.
 */
const userQuote = readQuote('b-s29-delever-exact-output-user');
const moverQuote = readQuote('b-s29-delever-exact-output-mover-2000weth');

const settlerErrorsAbi = parseAbi([
  'error TooMuchSlippage(address token, uint256 expected, uint256 actual)',
]);

const BUNDLE = getAddress('0x1111111111111111111111111111111111111111');

// The recorded quotes name BUNDLE as taker and recipient, so the registry resolves it as Base's bundle.
vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withZeroExLeverageBundle } =
    await import('../../src/test-helpers/zero-ex-leverage-registry.js');
  return withZeroExLeverageBundle({
    actual: await importOriginal(),
    chainId: 8453,
    bundle: '0x1111111111111111111111111111111111111111',
  });
});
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
  forkBlockNumber: BigInt(userQuote.blockNumber),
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
  }: {
    readonly limit: LeverageOperationLimit;
    readonly delever: SimulationTransaction;
  },
) =>
  simulate(
    simulationClientFor(client.transport.url, base, 60_000),
    { limits: { operations: [limit] }, transactions: [delever] },
    { timeoutMs: 60_000 },
  );

describe('simulate: an exact-output Delever whose 0x pool moves after the quote', () => {
  test("S-29 error: a pool move past the quote's slippage is reported as a revert", async ({
    client,
  }) => {
    await etchZeroExLeverageBundle(client as unknown as AnvilTestClient, BUNDLE);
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
        {
          to: MORPHO,
          data: encodeFunctionData({
            abi: blueAbi,
            functionName: 'setAuthorization',
            args: [BUNDLE, true],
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
    const signed = computeDeleverLimits({
      quote: { mode: 'exactOutput', buyAmount, maxSellAmount },
      slippage: 0n,
      leverageData: await client
        .extend(morphoViemExtension())
        .morpho.blue(market, base.id)
        .getLeverageData({ userAddress: USER }),
    });
    expect([signed.maxCollateralToSell, signed.minRepayAssets]).toEqual([maxSellAmount, buyAmount]);
    const limit: LeverageOperationLimit = {
      type: 'blueDelever',
      marketId: market.id,
      zeroExQuote: {
        settler,
        sellToken: WETH,
        buyToken: USDC,
        mode: 'exactOutput',
        buyAmount,
        maxSellAmount,
      },
    };
    const delever: SimulationTransaction = {
      from: USER,
      to: BUNDLE,
      data: encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName: 'zeroExLeverageBundlesV1Delever',
        args: [
          market,
          signed.maxCollateralToSell,
          signed.minRepayAssets,
          userQuote.transaction.data,
          signed.maxLtv,
          signed.deadline,
        ],
      }),
    };

    // Before the move, the Delever passes its limit.
    const before = await run(client, { limit, delever });
    expect(before.ok).toBe(true);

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
    expect(failure.transactionIndex).toBe(0);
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
