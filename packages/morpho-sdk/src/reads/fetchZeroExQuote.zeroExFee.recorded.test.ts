import {
  type Address,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  isAddressEqual,
} from 'viem';
import { describe, expect, test, vi } from 'vitest';

import { zeroExRecording } from '../../test/fixtures/zeroExRecordedQuotes.js';
import {
  type RecordedZeroExSwapFeeQuote,
  readZeroExSwapFeeQuote,
  zeroExSwapFeeRecording,
} from '../../test/fixtures/zeroExSwapFeeQuotes.js';
import { zeroExAllowanceHolderAbi, zeroExSettlerAbi, zeroExSettlerBasicAbi } from '../abis.js';
import { validateZeroExQuote } from '../helpers/zeroExQuote.js';
import {
  ZeroExQuoteUndeclaredPayoutError,
  ZeroExQuoteUnpaidZeroExFeeError,
} from '../types/index.js';
import { fetchZeroExQuote, ZERO_EX_LEVERAGE_EXCLUDED_SOURCES } from './fetchZeroExQuote.js';

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@morpho-org/morpho-ts')>();
  // The recording's substitute bundle, as in test/fixtures/zeroExRecordedQuotes.ts.
  const recordedBundle = '0x1111111111111111111111111111111111111111';
  const recordedChainIds = new Set<number>([
    original.ChainId.EthMainnet,
    original.ChainId.BaseMainnet,
  ]);
  return {
    ...original,
    isZeroExLeverageChain: (chainId: number) =>
      recordedChainIds.has(chainId) || original.isZeroExLeverageChain(chainId),
    // The recorded bundle stands in for the shipped one.
    isShippedZeroExLeverageBundle: (chainId: number, address: string) =>
      (recordedChainIds.has(chainId) && address.toLowerCase() === recordedBundle) ||
      original.isShippedZeroExLeverageBundle(chainId, address),
    getChainAddresses: (chainId: number) => {
      const addresses = original.getChainAddresses(chainId);
      if (!recordedChainIds.has(chainId)) {
        return addresses;
      }
      return {
        ...addresses,
        bundles: {
          ...addresses.bundles,
          zeroExLeverageBundlesV1: recordedBundle,
        },
      };
    },
  };
});

/**
 * The 32 `zx-*` quotes recorded on 2026-12-09 with a 0x key that is charged 0x's own volume fee, with the query
 * `fetchZeroExQuote` sends: on Ethereum (`zx-m-`) and Base (`zx-b-`), two markets each, as a Delever exact input,
 * a Close or Delever exact output and a Lever, at two sizes and with a 25 bps integrator fee (`-fee2500`).
 */
const { user, slippage } = zeroExRecording;
const { recipient } = zeroExSwapFeeRecording;
const zeroExFeeRecipient = getAddress('0xaD01C20d5886137e056775af56915de824c8fCe5');
const ZERO_EX_FEE_PPM = 1_500n;
const PPM = 10n ** 12n;

const markets = ['zx-b-weth-usdc', 'zx-b-cbbtc-usdc', 'zx-m-weth-usdc', 'zx-m-wsteth-weth'];
const shapes = [
  ['delever-in', 'delever'],
  ['delever-in-small', 'delever'],
  ['delever-in-fee2500', 'delever'],
  ['exit-out', 'closeKeepCollateral'],
  ['exit-out', 'deleverExactOutput'],
  ['exit-out-small', 'closeKeepCollateral'],
  ['exit-out-small', 'deleverExactOutput'],
  ['exit-out-fee2500', 'closeKeepCollateral'],
  ['exit-out-fee2500', 'deleverExactOutput'],
  ['lever', 'lever'],
  ['lever-fee2500', 'lever'],
] as const;
const quotes = markets.flatMap((market) =>
  shapes.map(([shape, kind]) => {
    const recorded = readZeroExSwapFeeQuote(`${market}-${shape}`, kind);
    return { label: `${recorded.name} as ${kind}`, recorded };
  }),
);

type Fees = {
  readonly zeroExFee: { readonly amount: string; readonly token: Address } | null;
};
const reportedFee = (recorded: RecordedZeroExSwapFeeQuote) => {
  const { zeroExFee } = (recorded.response as unknown as { readonly fees: Fees }).fees;
  if (zeroExFee === null) {
    throw new Error(`${recorded.name} reports no 0x fee`);
  }
  return { token: getAddress(zeroExFee.token), amount: BigInt(zeroExFee.amount) };
};

const declaredFee = (recorded: RecordedZeroExSwapFeeQuote) =>
  recorded.ppm === undefined ? {} : { swapFeePct: recorded.ppm * PPM, swapFeeRecipient: recipient };

const validate = async (recorded: RecordedZeroExSwapFeeQuote, response = recorded.response) => {
  const fee = declaredFee(recorded);
  const urls: URL[] = [];
  const quote = await fetchZeroExQuote({
    chainId: recorded.chainId,
    kind: recorded.kind,
    marketParams: recorded.marketParams,
    userAddress: user,
    amount: recorded.amount,
    slippage,
    deadline: recorded.deadline,
    apiKey: 'test-key',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: async (input) => {
      urls.push(new URL(String(input)));
      return new Response(JSON.stringify(response), { status: 200 });
    },
    ...fee,
  });
  const swap = validateZeroExQuote({
    quote,
    kind: recorded.kind,
    chainId: recorded.chainId,
    marketParams: recorded.marketParams,
    userAddress: user,
    maxSwapInput: quote.mode === 'exactOutput' ? quote.maxSellAmount : quote.sellAmount,
    deadline: recorded.deadline,
    ...fee,
  });
  return { quote, swap, request: Object.fromEntries((urls[0] as URL).searchParams.entries()) };
};

const readActions = (data: Hex) => {
  const exec = decodeFunctionData({ abi: zeroExAllowanceHolderAbi, data }).args;
  const [slippageCheck, actions, zid] = decodeFunctionData({
    abi: zeroExSettlerAbi,
    data: exec[4],
  }).args;
  return { exec, slippageCheck, actions, zid };
};

// Every top-level BASIC `transfer` to 0x's fee recipient, with its position, token and rate.
const readZeroExFeePayouts = (data: Hex) =>
  readActions(data).actions.flatMap((action, index) => {
    try {
      const [token, ppm, pool, , call] = decodeFunctionData({
        abi: zeroExSettlerBasicAbi,
        data: action,
      }).args;
      const [to] = decodeFunctionData({ abi: erc20Abi, data: call }).args as [Address, bigint];
      return isAddressEqual(to, zeroExFeeRecipient) && isAddressEqual(token, pool)
        ? [{ index, token, ppm }]
        : [];
    } catch {
      return [];
    }
  });

// The recorded response with its Settler actions replaced by `change(actions, feeIndex)`.
const withActions = (
  recorded: RecordedZeroExSwapFeeQuote,
  change: (actions: readonly Hex[], feeIndex: number) => readonly Hex[],
) => {
  const { exec, slippageCheck, actions, zid } = readActions(recorded.response.transaction.data);
  const [payout] = readZeroExFeePayouts(recorded.response.transaction.data);
  const data = encodeFunctionData({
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
        args: [slippageCheck, change(actions, (payout as { index: number }).index), zid],
      }),
    ],
  });
  return {
    ...recorded.response,
    transaction: { ...recorded.response.transaction, data },
  };
};

const payTo = (action: Hex, { to, ppm }: { to?: Address; ppm?: bigint }) => {
  const [token, rate, pool, offset, call] = decodeFunctionData({
    abi: zeroExSettlerBasicAbi,
    data: action,
  }).args;
  const [payee, amount] = decodeFunctionData({ abi: erc20Abi, data: call }).args as [
    Address,
    bigint,
  ];
  return encodeFunctionData({
    abi: zeroExSettlerBasicAbi,
    functionName: 'BASIC',
    args: [
      token,
      ppm ?? rate,
      pool,
      offset,
      encodeFunctionData({
        abi: erc20Abi,
        functionName: 'transfer',
        args: [to ?? payee, amount],
      }),
    ],
  });
};

describe('validateZeroExQuote on the 2026-12-09 recorded quotes that pay 0x its own fee', () => {
  test.each(quotes)(
    '[INV-14] default: accepts $label, with its signed output floor net of the 0x fee',
    async ({ recorded }) => {
      const { quote, swap, request } = await validate(recorded);

      // The recorded query matches the current request apart from the source exclusions.
      expect(request).toEqual({
        ...recorded.request,
        excludedSources: ZERO_EX_LEVERAGE_EXCLUDED_SOURCES,
      });
      // One payout to 0x's recipient, of 1,500 ppm of the token the quote reports its fee in.
      const fee = reportedFee(recorded);
      expect(readZeroExFeePayouts(swap.swapData)).toEqual([
        { index: expect.any(Number), token: fee.token, ppm: ZERO_EX_FEE_PPM },
      ]);
      expect([swap.sellToken, swap.buyToken]).toContain(fee.token);
      // The floor Settler enforces after every fee is the quote's own net amount: nothing is subtracted again.
      expect(swap.settlerMinAmountOut).toBe(
        quote.mode === 'exactOutput' ? quote.buyAmount : quote.minBuyAmount,
      );
      // The integrator fee, when declared, is its share of the swap input, which already includes it.
      expect(swap.swapFeeAssets).toBe((swap.swapInput * (recorded.ppm ?? 0n)) / 1_000_000n);
    },
  );

  test('behavior: the reported amount is an estimate of 1,500 ppm, exact on the swap input and within 0.04% on the output', () => {
    const deviations = quotes.map(({ recorded }) => {
      const fee = reportedFee(recorded);
      const { response } = recorded;
      const sellTokenFee = isAddressEqual(
        fee.token,
        getAddress(recorded.request.sellToken as string),
      );
      const basis = sellTokenFee
        ? BigInt((response.sellAmount ?? response.maxSellAmount) as string)
        : BigInt(response.buyAmount) + fee.amount;
      const nominal = (basis * ZERO_EX_FEE_PPM) / 1_000_000n;
      const gap = fee.amount > nominal ? fee.amount - nominal : nominal - fee.amount;
      return { sellTokenFee, gap, amount: fee.amount };
    });

    for (const { sellTokenFee, gap, amount } of deviations) {
      expect(gap).toBeLessThanOrEqual(sellTokenFee ? 1n : (amount * 4n) / 10_000n + 1n);
    }
    // Not exact on the output: the SDK cannot rebuild the buy-token amount from the quote.
    expect(deviations.some(({ sellTokenFee, gap }) => !sellTokenFee && gap > 1n)).toBe(true);
  });

  const mutated = [
    readZeroExSwapFeeQuote('zx-b-weth-usdc-delever-in', 'delever'),
    readZeroExSwapFeeQuote('zx-b-weth-usdc-exit-out-fee2500', 'closeKeepCollateral'),
    readZeroExSwapFeeQuote('zx-m-wsteth-weth-lever', 'lever'),
    readZeroExSwapFeeQuote('zx-m-weth-usdc-lever-fee2500', 'lever'),
  ].map((recorded) => ({ label: `${recorded.name} as ${recorded.kind}`, recorded }));

  test.each(mutated)(
    '[INV-14] error: refuses $label once its 0x payout changes rate, is repeated, or is not reported',
    async ({ recorded }) => {
      const refused = async (response: RecordedZeroExSwapFeeQuote['response']) =>
        expect(validate(recorded, response)).rejects.toThrow(ZeroExQuoteUndeclaredPayoutError);
      const replaced = (change: Parameters<typeof payTo>[1]) =>
        withActions(recorded, (actions, index) =>
          actions.map((action, at) => (at === index ? payTo(action, change) : action)),
        );

      // Unchanged, the rebuilt calldata still validates.
      await expect(validate(recorded, replaced({}))).resolves.toBeDefined();
      // 2% above the reported rate. The 10% rate cap has its own cases in zeroExQuote.swapFee.test.ts.
      await refused(replaced({ ppm: 1_530n }));
      // The 0x payout's recipient is not checked: paid to another account, the quote still validates.
      await expect(
        validate(recorded, replaced({ to: '0x4444444444444444444444444444444444444444' })),
      ).resolves.toBeDefined();
      await refused(
        withActions(recorded, (actions, index) => [
          ...actions.slice(0, index + 1),
          actions[index] as Hex,
          ...actions.slice(index + 1),
        ]),
      );
      const { fees } = recorded.response as unknown as { readonly fees: Fees };
      await refused({ ...recorded.response, fees: { ...fees, zeroExFee: null } } as never);
    },
  );

  test.each(mutated)(
    '[INV-14] error: refuses $label when the reported fee is paid by no Settler action',
    async ({ recorded }) => {
      await expect(
        validate(
          recorded,
          withActions(recorded, (actions, index) => actions.filter((_, at) => at !== index)),
        ),
      ).rejects.toThrow(ZeroExQuoteUnpaidZeroExFeeError);
    },
  );
});
