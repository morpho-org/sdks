import { getChainAddresses } from '@morpho-org/blue-sdk';
import { computeDeleverLimits, morphoViemExtension } from '@morpho-org/morpho-sdk';
import {
  blueAbi,
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
  zeroExSettlerAbi,
  zeroExSettlerBasicAbi,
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
  isAddressEqual,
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
  readonly minBuyAmount?: string;
  readonly sellAmount?: string;
  readonly maxSellAmount?: string;
  readonly fees: { readonly zeroExFee: { readonly amount: string; readonly token: Address } };
  readonly transaction: { readonly to: string; readonly data: Hex };
}

const readQuote = (name: string): RecordedQuote =>
  (
    JSON.parse(
      readFileSync(new URL(`../fixtures/zeroExOwnFee/${name}.json`, import.meta.url), 'utf8'),
    ) as { readonly response: RecordedQuote }
  ).response;

/**
 * Real Base 0x allowance-holder quotes recorded on 2026-12-09 with a key 0x charges its own volume fee
 * (slippagePpm 5000, the SDK's excluded sources), taken by the bundle at 0x1111… for the user 0x2222…: an
 * exact-output quote buying 300 USDC with WETH and an exact-input quote selling 0.1 WETH. Each pays 0x 1,500 ppm of
 * the USDC the Settler holds, in one transfer to `ZERO_EX_FEE_RECIPIENT`, before the Settler checks its output.
 */
const exactOutputQuote = readQuote('zx-b-weth-usdc-exit-out');
const exactInputQuote = readQuote('zx-b-weth-usdc-delever-in');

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
const ZERO_EX_FEE_RECIPIENT = getAddress('0xaD01C20d5886137e056775af56915de824c8fCe5');
const market = markets[base.id].usdc_eth;
const { blue: MORPHO } = getChainAddresses(base.id);
const WETH = market.collateralToken;
const USDC = market.loanToken;
const COLLATERAL = parseEther('1');
const DEBT = parseUnits('500', 6);
/** 50 bps, the slippage the quotes were requested with. */
const SLIPPAGE = parseUnits('0.005', 18);

const forkAt = (quote: RecordedQuote) =>
  createViemTest(base, {
    forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
    chainId: base.id,
    forkBlockNumber: BigInt(quote.blockNumber),
  });

/** Opens the user's position and authorizes the bundle, one transaction per block. */
const openPosition = async (client: AnvilTestClient<typeof base>) => {
  await etchZeroExLeverageBundle(client as unknown as AnvilTestClient, BUNDLE);
  await client.deal({ erc20: WETH, account: USER, amount: COLLATERAL });
  await client.impersonateAccount({ address: USER });
  await client.setBalance({ address: USER, value: parseEther('10') });
  for (const { to, data } of [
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
  ]) {
    await client.sendTransaction({ account: USER, to, data, chain: base });
  }
  await client.stopImpersonatingAccount({ address: USER });
};

/** The Delever the SDK signs for `quote`, with `swapData` as its swap, and the limit that describes the quote. */
const buildDelever = async (
  client: AnvilTestClient<typeof base>,
  {
    quote,
    swapData = quote.transaction.data,
  }: { readonly quote: RecordedQuote; readonly swapData?: Hex },
) => {
  const [settler] = decodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    data: quote.transaction.data,
  }).args;
  const buyAmount = BigInt(quote.buyAmount);
  const amounts =
    quote.maxSellAmount === undefined
      ? ({
          mode: 'exactInput',
          sellAmount: BigInt(quote.sellAmount ?? 0),
          minBuyAmount: BigInt(quote.minBuyAmount ?? 0),
        } as const)
      : ({ mode: 'exactOutput', buyAmount, maxSellAmount: BigInt(quote.maxSellAmount) } as const);
  const signed = computeDeleverLimits({
    quote: amounts.mode === 'exactInput' ? { ...amounts, buyAmount } : amounts,
    slippage: SLIPPAGE,
    leverageData: await client
      .extend(morphoViemExtension())
      .morpho.blue(market, base.id)
      .getLeverageData({ userAddress: USER }),
  });
  const limit: LeverageOperationLimit = {
    type: 'blueDelever',
    marketId: market.id,
    zeroExQuote: { settler, sellToken: WETH, buyToken: USDC, ...amounts },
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
        swapData,
        signed.maxLtv,
        signed.deadline,
      ],
    }),
  };
  return { signed, limit, delever };
};

const run = (
  client: AnvilTestClient<typeof base>,
  {
    limit,
    delever,
  }: { readonly limit: LeverageOperationLimit; readonly delever: SimulationTransaction },
) =>
  simulate(
    simulationClientFor(client.transport.url, base, 60_000),
    { limits: { operations: [limit] }, transactions: [delever] },
    { timeoutMs: 60_000 },
  );

/** Whether `action` is the Settler `BASIC` transfer that pays 0x its fee. */
const paysZeroEx = (action: Hex) => {
  try {
    const [, , , , call] = decodeFunctionData({ abi: zeroExSettlerBasicAbi, data: action }).args;
    const [to] = decodeFunctionData({ abi: erc20Abi, data: call }).args as [Address, bigint];
    return isAddressEqual(to, ZERO_EX_FEE_RECIPIENT);
  } catch {
    return false;
  }
};

/** `action`, a Settler `BASIC`, paying `ppm` of the Settler's balance instead of its own rate. */
const payout = (action: Hex, ppm: bigint) => {
  const [token, , pool, offset, call] = decodeFunctionData({
    abi: zeroExSettlerBasicAbi,
    data: action,
  }).args;
  return encodeFunctionData({
    abi: zeroExSettlerBasicAbi,
    functionName: 'BASIC',
    args: [token, ppm, pool, offset, call],
  });
};

/** The quote's swap calldata with a second transfer to 0x's recipient, of `ppm` of the Settler's USDC, after its fee. */
const withSecondZeroExPayout = (data: Hex, ppm: bigint): Hex => {
  const exec = decodeFunctionData({ abi: zeroExAllowanceHolderAbi, data }).args;
  const [slippage, actions, zid] = decodeFunctionData({
    abi: zeroExSettlerAbi,
    data: exec[4],
  }).args;
  return encodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    functionName: 'exec',
    args: [
      exec[0],
      exec[1],
      exec[2],
      exec[3],
      encodeFunctionData({
        abi: zeroExSettlerAbi,
        functionName: 'execute',
        args: [
          slippage,
          actions.flatMap((action) =>
            paysZeroEx(action) ? [action, payout(action, ppm)] : [action],
          ),
          zid,
        ],
      }),
    ],
  });
};

describe('simulate: a Delever whose 0x quote pays 0x its own fee in the buy token', () => {
  for (const [label, quote] of [
    ['exact output', exactOutputQuote],
    ['exact input', exactInputQuote],
  ] as const) {
    forkAt(quote)(
      `default: an ${label} Delever passes its limit with the net amounts the SDK signs, and 0x is paid`,
      async ({ client }) => {
        await openPosition(client);
        const { signed, limit, delever } = await buildDelever(client, { quote });
        // The signed floor is the quote's own net amount: the 0x fee is not deducted from it again.
        expect(signed.minRepayAssets).toBe(
          BigInt(quote.maxSellAmount === undefined ? (quote.minBuyAmount ?? 0) : quote.buyAmount),
        );

        const report = await run(client, { limit, delever });

        assert(report.ok, JSON.stringify(report.ok ? [] : report.failures.map(String)));
        // The payout to 0x is a Settler transfer, not a sender outflow: it is reported and blocks nothing.
        const paid = report.result.transfers.filter(
          (transfer) =>
            isAddressEqual(transfer.token, USDC) &&
            isAddressEqual(transfer.to, ZERO_EX_FEE_RECIPIENT),
        );
        expect(paid).toHaveLength(1);
        const reported = BigInt(quote.fees.zeroExFee.amount);
        const [zeroExTransfer] = paid;
        assert(zeroExTransfer !== undefined);
        expect(zeroExTransfer.amount * 100n).toBeGreaterThanOrEqual(reported * 99n);
        expect(zeroExTransfer.amount * 100n).toBeLessThanOrEqual(reported * 101n);
      },
      120_000,
    );
  }

  forkAt(exactOutputQuote)(
    'behavior: only the signed bounds bind a second payout to 0x: 10% of the output reverts on the Settler floor, 15 bps passes',
    async ({ client }) => {
      await openPosition(client);
      const withSecondPayout = (ppm: bigint) =>
        buildDelever(client, {
          quote: exactOutputQuote,
          swapData: withSecondZeroExPayout(exactOutputQuote.transaction.data, ppm),
        });

      const large = await run(client, await withSecondPayout(100_000n));

      assert(!large.ok);
      const [failure] = large.failures;
      assert(failure instanceof SimulationRevertedError);
      assert(failure.revertData !== undefined);
      const { errorName, args } = decodeErrorResult({
        abi: settlerErrorsAbi,
        data: failure.revertData,
      });
      expect(errorName).toBe('TooMuchSlippage');
      expect(args[0]).toBe(USDC);
      expect(args[2]).toBeLessThan(BigInt(exactOutputQuote.buyAmount));

      // An exact-output route buys more than `buyAmount` and swaps the excess back, so a small second payout comes
      // out of that excess: the user still repays `buyAmount` and sells at most `maxSellAmount`. Refusing it before
      // signing is morpho-sdk's `validateZeroExQuote`, not the simulation.
      const small = await run(client, await withSecondPayout(1_500n));
      expect(small.ok).toBe(true);
    },
    120_000,
  );
});
