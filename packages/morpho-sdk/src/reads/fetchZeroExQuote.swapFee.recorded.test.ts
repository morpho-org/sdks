import { readFileSync } from 'node:fs';
import { type Address, decodeFunctionData, encodeFunctionData, erc20Abi, type Hex } from 'viem';
import { describe, expect, test, vi } from 'vitest';

import { zeroExRecording } from '../../test/fixtures/zeroExRecordedQuotes.js';
import {
  type RecordedZeroExSwapFeeQuote,
  readZeroExSwapFeeQuote,
  zeroExSwapFeeRecording,
} from '../../test/fixtures/zeroExSwapFeeQuotes.js';
import { zeroExAllowanceHolderAbi, zeroExSettlerAbi, zeroExSettlerBasicAbi } from '../abis.js';
import { getZeroExSwapFeeAssets, validateZeroExQuote } from '../helpers/zeroExQuote.js';
import {
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExQuoteUndeclaredPayoutError,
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

const { user, slippage } = zeroExRecording;
const { recipient, secondRecipient } = zeroExSwapFeeRecording;
const PPM = 10n ** 12n;

type Fee = {
  readonly swapFeePct?: bigint;
  readonly swapFeeRecipient?: Address;
};

/** The fee the recording was requested with, as the SDK declares it. */
const recordedFee = (recorded: RecordedZeroExSwapFeeQuote): Fee =>
  recorded.ppm === undefined ? {} : { swapFeePct: recorded.ppm * PPM, swapFeeRecipient: recipient };

const fetchRecorded = (recorded: RecordedZeroExSwapFeeQuote, fee: Fee) =>
  fetchZeroExQuote({
    chainId: recorded.chainId,
    kind: recorded.kind,
    marketParams: recorded.marketParams,
    userAddress: user,
    amount: recorded.amount,
    slippage,
    deadline: recorded.deadline,
    apiKey: 'test-key',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: async () => new Response(JSON.stringify(recorded.response), { status: 200 }),
    ...fee,
  });

const fetchAndValidate = async (
  recorded: RecordedZeroExSwapFeeQuote,
  fee: Fee = recordedFee(recorded),
) => {
  const quote = await fetchRecorded(recorded, fee);
  return validateZeroExQuote({
    quote,
    kind: recorded.kind,
    chainId: recorded.chainId,
    marketParams: recorded.marketParams,
    userAddress: user,
    maxSwapInput: quote.mode === 'exactOutput' ? quote.maxSellAmount : quote.sellAmount,
    deadline: recorded.deadline,
    ...fee,
  });
};

/**
 * Sell-token fee quotes, with the amount the fee recipient received when each swap was replayed through
 * AllowanceHolder on a fork at the quote's block (Ethereum 26579856). The Base quote did not replay on a public RPC
 * and has no measurement.
 */
const sellTokenFeeQuotes = [
  {
    recorded: readZeroExSwapFeeQuote('m-weth-usdc-lever-fee100-loan', 'lever'),
    measured: 14_873_285n,
  },
  {
    // `swapFeeToken` omitted: 0x chose the sell token itself.
    recorded: {
      ...readZeroExSwapFeeQuote('m-weth-usdc-lever-fee100-default', 'lever'),
      ppm: 10_000n,
    },
    measured: 14_873_285n,
  },
  {
    recorded: readZeroExSwapFeeQuote('m-weth-usdc-lever-fee1000-loan', 'lever'),
    measured: 178_331_269n,
  },
  {
    recorded: readZeroExSwapFeeQuote('m-weth-usdc-lever-tiny-fee1-loan', 'lever'),
    measured: 146n,
  },
  {
    recorded: readZeroExSwapFeeQuote('m-wsteth-weth-lever-fee100-loan', 'lever'),
    measured: 12_815_567_691_400_799n,
  },
  {
    recorded: readZeroExSwapFeeQuote('m-weth-usdc-delever-fee100-coll', 'delever'),
    measured: 10_000_000_000_000_000n,
  },
  {
    recorded: readZeroExSwapFeeQuote('m-weth-usdc-close-fee100-coll', 'closeKeepCollateral'),
    measured: 7_069_055_737_095_309n,
  },
  {
    recorded: readZeroExSwapFeeQuote('m-weth-usdc-close-fee100-coll', 'deleverExactOutput'),
    measured: 7_069_055_737_095_309n,
  },
  {
    recorded: readZeroExSwapFeeQuote('b-weth-usdc-lever-fee100-loan', 'lever'),
    measured: undefined,
  },
].map((entry) => ({
  ...entry,
  label: `${entry.recorded.name} as ${entry.recorded.kind}`,
}));

const controls = [
  readZeroExSwapFeeQuote('m-weth-usdc-lever-nofee', 'lever'),
  readZeroExSwapFeeQuote('m-weth-usdc-delever-nofee', 'delever'),
  readZeroExSwapFeeQuote('m-weth-usdc-close-nofee', 'closeKeepCollateral'),
];

describe('fetchZeroExQuote and validateZeroExQuote on Base Lever quotes from the Markets key', () => {
  test.each([
    {
      name: 'markets-base-lever-nofee',
      zeroExFee: '21541',
      swapFeeAssets: 0n,
    },
    {
      name: 'markets-base-lever-ppm1234',
      zeroExFee: '21594',
      swapFeeAssets: 17_764n,
    },
  ])(
    'behavior: accepts $name with a 0x fee and validates any declared integrator fee',
    async ({ name, zeroExFee, swapFeeAssets }) => {
      const recorded = readZeroExSwapFeeQuote(name, 'lever');
      const fee = recordedFee(recorded);
      expect(recorded.response).toHaveProperty('fees.zeroExFee', {
        amount: zeroExFee,
        token: recorded.marketParams.loanToken.toLowerCase(),
        type: 'volume',
      });

      const swap = await fetchAndValidate(recorded, fee);

      expect(swap.swapFeeAssets).toBe(swapFeeAssets);
      expect(swap.swapFee).toEqual(
        fee.swapFeePct === undefined ? undefined : { pct: fee.swapFeePct, recipient },
      );
    },
  );
});

describe('fetchZeroExQuote and validateZeroExQuote on the 2026-12-07 recorded 0x fee quotes', () => {
  test.each(sellTokenFeeQuotes)(
    'default: accepts $label and returns the fee its calldata pays',
    async ({ recorded, measured }) => {
      const swap = await fetchAndValidate(recorded);

      expect(swap.swapFee).toEqual({
        pct: (recorded.ppm as bigint) * PPM,
        recipient,
      });
      expect(swap.swapFeeAssets).toBe(
        getZeroExSwapFeeAssets(swap.swapInput, swap.swapFee?.pct as bigint),
      );
      if (measured !== undefined) {
        expect(swap.swapFeeAssets).toBe(measured);
      }
      // The fee is taken from the swap input the bundle approves, never added to it.
      expect(swap.swapFeeAssets).toBeLessThan(swap.swapInput);
    },
  );

  test.each(controls.map((recorded) => ({ recorded, label: recorded.name })))(
    'behavior: accepts the no-fee control $label with zero fee assets',
    async ({ recorded }) => {
      expect((await fetchAndValidate(recorded)).swapFeeAssets).toBe(0n);
    },
  );

  test.each(sellTokenFeeQuotes)(
    'error: the fetch and the calldata check both refuse $label when no fee is declared',
    async ({ recorded }) => {
      // The fetch refuses on 0x's reported fee.
      await expect(fetchRecorded(recorded, {})).rejects.toBeInstanceOf(
        ZeroExQuoteSwapFeeMismatchError,
      );
      // Stripping the declaration does not authorize the transfer in the calldata.
      const { swapFee: _, ...stripped } = await fetchRecorded(recorded, recordedFee(recorded));
      expect(() =>
        validateZeroExQuote({
          quote: stripped,
          kind: recorded.kind,
          chainId: recorded.chainId,
          marketParams: recorded.marketParams,
          userAddress: user,
          maxSwapInput:
            stripped.mode === 'exactOutput' ? stripped.maxSellAmount : stripped.sellAmount,
          deadline: recorded.deadline,
        }),
      ).toThrow(ZeroExQuoteUndeclaredPayoutError);
    },
  );

  test.each(sellTokenFeeQuotes)(
    'error: refuses $label under another rate or another recipient',
    async ({ recorded }) => {
      const fee = recordedFee(recorded);
      const quote = await fetchRecorded(recorded, fee);
      const validate = (declared: Fee, quoted = quote) =>
        validateZeroExQuote({
          quote: quoted,
          kind: recorded.kind,
          chainId: recorded.chainId,
          marketParams: recorded.marketParams,
          userAddress: user,
          maxSwapInput: quote.mode === 'exactOutput' ? quote.maxSellAmount : quote.sellAmount,
          deadline: recorded.deadline,
          ...declared,
        });
      const lower = { ...fee, swapFeePct: (fee.swapFeePct as bigint) - PPM };
      const elsewhere = { ...fee, swapFeeRecipient: secondRecipient };

      // Against the quote as fetched, and against a quote object rewritten to agree with the declaration.
      for (const declared of [lower, elsewhere]) {
        expect(() => validate(declared)).toThrow(ZeroExQuoteSwapFeeMismatchError);
        expect(() =>
          validate(declared, {
            ...quote,
            swapFee: {
              pct: declared.swapFeePct as bigint,
              recipient: declared.swapFeeRecipient as Address,
            },
          }),
        ).toThrow(
          declared === elsewhere
            ? ZeroExQuoteUndeclaredPayoutError
            : ZeroExQuoteSwapFeeMismatchError,
        );
      }
    },
  );

  test.each([
    readZeroExSwapFeeQuote('m-weth-usdc-lever-fee100-coll', 'lever'),
    readZeroExSwapFeeQuote('m-weth-usdc-delever-fee100-loan', 'delever'),
    readZeroExSwapFeeQuote('m-weth-usdc-close-fee100-loan', 'closeKeepCollateral'),
  ])(
    'error: refuses $name, whose fee is in the buy token and charged on what the swap buys',
    async (recorded) => {
      // 0x reports the fee in the buy token, so the fetch refuses.
      const error = await fetchRecorded(recorded, recordedFee(recorded)).catch(
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(ZeroExQuoteSwapFeeMismatchError);
      expect((error as ZeroExQuoteSwapFeeMismatchError).field).toBe('token');
    },
  );

  test('error: refuses the quote that splits its fee between two recipients', async () => {
    const recorded = {
      ...readZeroExSwapFeeQuote('m-weth-usdc-lever-fee-split', 'lever'),
      // The first of its two fees: 50 bps to the first recipient.
      ppm: 5_000n,
    };

    await expect(fetchRecorded(recorded, recordedFee(recorded))).rejects.toBeInstanceOf(
      ZeroExQuoteSwapFeeMismatchError,
    );
  });

  test.each([
    ['sdk-lever-ppm10000', 'lever'],
    ['sdk-lever-ppm1234', 'lever'],
    ['sdk-lever-ppm1', 'lever'],
    ['sdk-delever-ppm10000', 'delever'],
    ['sdk-close-ppm10000', 'closeKeepCollateral'],
    ['sdk-close-ppm10000', 'deleverExactOutput'],
  ] as const)(
    'default: %s matches the quote request for a %s apart from source exclusions, and pays the declared fee',
    async (name, kind) => {
      const recorded = readZeroExSwapFeeQuote(name, kind);
      const fee = recordedFee(recorded);
      const urls: URL[] = [];
      const quote = await fetchZeroExQuote({
        chainId: recorded.chainId,
        kind,
        marketParams: recorded.marketParams,
        userAddress: user,
        amount: recorded.amount,
        slippage,
        deadline: recorded.deadline,
        apiKey: 'test-key',
        unsafeSkipSignatureVerification: true, // the fixture response is unsigned
        fetch: async (input) => {
          urls.push(new URL(String(input)));
          return new Response(JSON.stringify(recorded.response), {
            status: 200,
          });
        },
        ...fee,
      });

      // Every query parameter, the fee's included: `swapFeePpm`, with the sell token as `swapFeeToken`.
      expect(Object.fromEntries((urls[0] as URL).searchParams.entries())).toEqual({
        ...recorded.request,
        excludedSources: ZERO_EX_LEVERAGE_EXCLUDED_SOURCES,
      });
      expect(recorded.request).toMatchObject({
        swapFeePpm: String(recorded.ppm),
        swapFeeToken: recorded.request.sellToken,
      });
      const swapInput = quote.mode === 'exactOutput' ? quote.maxSellAmount : quote.sellAmount;
      expect(
        validateZeroExQuote({
          quote,
          kind,
          chainId: recorded.chainId,
          marketParams: recorded.marketParams,
          userAddress: user,
          maxSwapInput: swapInput,
          deadline: recorded.deadline,
          ...fee,
        }).swapFeeAssets,
      ).toBe((swapInput * (recorded.ppm as bigint)) / 1_000_000n);
    },
  );

  test('behavior: the no-fee control of those recordings was requested without any fee parameter, as fetchZeroExQuote does', async () => {
    const recorded = readZeroExSwapFeeQuote('sdk-lever-nofee', 'lever');
    const urls: URL[] = [];
    await fetchZeroExQuote({
      chainId: recorded.chainId,
      kind: 'lever',
      marketParams: recorded.marketParams,
      userAddress: user,
      amount: recorded.amount,
      slippage,
      deadline: recorded.deadline,
      apiKey: 'test-key',
      unsafeSkipSignatureVerification: true, // the fixture response is unsigned
      fetch: async (input) => {
        urls.push(new URL(String(input)));
        return new Response(JSON.stringify(recorded.response), { status: 200 });
      },
    });

    expect(recorded.ppm).toBeUndefined();
    expect(Object.fromEntries((urls[0] as URL).searchParams.entries())).toEqual({
      ...recorded.request,
      excludedSources: ZERO_EX_LEVERAGE_EXCLUDED_SOURCES,
    });
    expect(Object.keys(recorded.request).filter((key) => key.startsWith('swapFee'))).toEqual([]);
  });

  test('behavior: 0x honors `swapFeePpm`, the parameter fetchZeroExQuote sends, below one basis point of precision', () => {
    // Recorded with `swapFeePpm=1234` (12.34 bps) and the fee in the buy token, so the SDK itself refuses the quote:
    // it only shows what 0x does with the parameter. The Settler calldata charges exactly 1,234 parts per million.
    const { request, status, response } = JSON.parse(
      readFileSync(
        new URL(
          '../../test/fixtures/zeroExSwapFeeQuotes/m-weth-usdc-delever-feeppm-loan.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as {
      request: Record<string, string>;
      status: number;
      response: { transaction: { data: Hex } };
    };
    expect(status).toBe(200);
    expect(request).toMatchObject({ swapFeePpm: '1234' });
    expect(request).not.toHaveProperty('swapFeeBps');
    const [, , , , settlerData] = decodeFunctionData({
      abi: zeroExAllowanceHolderAbi,
      data: response.transaction.data,
    }).args;
    const [, actions] = decodeFunctionData({
      abi: zeroExSettlerAbi,
      data: settlerData,
    }).args;
    const feeTransfer = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [recipient, 0n],
    });
    const charged = actions.flatMap((action) => {
      try {
        const [, ppm, , , data] = decodeFunctionData({
          abi: zeroExSettlerBasicAbi,
          data: action,
        }).args;
        return data.toLowerCase() === feeTransfer.toLowerCase() ? [ppm] : [];
      } catch {
        return [];
      }
    });
    expect(charged).toEqual([1_234n]);
  });
});
