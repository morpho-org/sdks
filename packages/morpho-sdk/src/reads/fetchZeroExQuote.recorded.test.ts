import { ChainId, MathLib } from '@morpho-org/morpho-ts';
import { readFileSync } from 'node:fs';
import { decodeFunctionData, type Hex, isAddressEqual, zeroAddress } from 'viem';
import { describe, expect, test, vi } from 'vitest';

import type { ZeroExLeverageSwapKind } from '../types/zeroEx.js';

import { readZeroExPermitDeadline } from '../../test/fixtures/zeroExQuote.js';
import {
  baseExactInputResponse,
  baseExactOutputResponse,
  mainnetExactInputResponse,
  mainnetExactOutputResponse,
  zeroExRecording,
} from '../../test/fixtures/zeroExRecordedQuotes.js';
import { zeroExAllowanceHolderAbi, zeroExSettlerAbi } from '../abis.js';
import { MAX_SLIPPAGE_TOLERANCE } from '../helpers/constant.js';
import { validateZeroExQuote } from '../helpers/zeroExQuote.js';
import {
  ZeroExQuoteAmountExceedsCapError,
  ZeroExQuoteDeadlineMismatchError,
} from '../types/index.js';
import { fetchZeroExQuote, ZERO_EX_LEVERAGE_EXCLUDED_SOURCES } from './fetchZeroExQuote.js';

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@morpho-org/morpho-ts')>();
  const { zeroExRecording: recording } =
    await import('../../test/fixtures/zeroExRecordedQuotes.js');
  const recordedChainIds = new Set<number>([
    original.ChainId.EthMainnet,
    original.ChainId.BaseMainnet,
  ]);
  return {
    ...original,
    isZeroExLeverageChain: (chainId: number) =>
      recordedChainIds.has(chainId) || original.isZeroExLeverageChain(chainId),
    getChainAddresses: (chainId: number) => {
      const addresses = original.getChainAddresses(chainId);
      if (!recordedChainIds.has(chainId)) {
        return addresses;
      }
      return {
        ...addresses,
        bundles: {
          ...addresses.bundles,
          zeroExLeverageBundlesV1: recording.bundle,
        },
      };
    },
  };
});

const { bundle, user, slippage } = zeroExRecording;
const ONE_WETH = 10n ** 18n;
/** Swap input cap a Lever buying 1 WETH signs in these tests: 1,700 USDC, set independently of the quotes. */
const LEVER_MAX_SWAP_INPUT = 1_700_000_000n;

type RecordedChainId = ChainId.EthMainnet | ChainId.BaseMainnet;

async function fetchRecorded(params: {
  readonly chainId: RecordedChainId;
  readonly kind: ZeroExLeverageSwapKind;
  readonly response: { readonly transaction: { readonly data: Hex } };
}) {
  const { usdc, weth } = zeroExRecording[params.chainId];
  const urls: URL[] = [];
  const quote = await fetchZeroExQuote({
    chainId: params.chainId,
    kind: params.kind,
    marketParams: { loanToken: usdc, collateralToken: weth },
    userAddress: user,
    amount: ONE_WETH,
    slippage,
    deadline: readZeroExPermitDeadline(params.response.transaction.data),
    apiKey: 'test-key',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: async (input) => {
      urls.push(new URL(String(input)));
      return new Response(JSON.stringify(params.response), { status: 200 });
    },
  });
  return { quote, url: urls[0] };
}

function decodeSettlerRecipient(data: `0x${string}`) {
  const [, , , , settlerData] = decodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    data,
  }).args;
  const [{ recipient }] = decodeFunctionData({
    abi: zeroExSettlerAbi,
    data: settlerData,
  }).args;
  return recipient;
}

describe('fetchZeroExQuote and validateZeroExQuote on recorded 0x quotes', () => {
  for (const [label, chainId, response] of [
    ['Ethereum', ChainId.EthMainnet, mainnetExactOutputResponse],
    ['Base', ChainId.BaseMainnet, baseExactOutputResponse],
  ] as const) {
    test(`default: ${label} exact-output quote pays the bundle within the Lever's swap input cap`, async () => {
      const { usdc, weth, settler } = zeroExRecording[chainId];
      const { quote, url } = await fetchRecorded({
        chainId,
        kind: 'lever',
        response,
      });

      expect(Object.fromEntries(url?.searchParams ?? [])).toEqual({
        chainId: String(chainId),
        sellToken: usdc,
        buyToken: weth,
        buyAmount: String(ONE_WETH),
        taker: bundle,
        recipient: bundle,
        txOrigin: user,
        slippagePpm: '5000',
        excludedSources: ZERO_EX_LEVERAGE_EXCLUDED_SOURCES,
        deadline: String(readZeroExPermitDeadline(response.transaction.data)),
      });
      if (quote.mode !== 'exactOutput') {
        throw new Error('expected an exact-output quote');
      }
      expect(quote.maxSellAmount).toBe(BigInt(response.maxSellAmount));
      expect(quote.estimatedNetSellAmount).toBe(BigInt(response.estimatedNetSellAmount));
      expect(isAddressEqual(decodeSettlerRecipient(quote.transaction.data), bundle)).toBe(true);

      const swap = validateZeroExQuote({
        quote,
        kind: 'lever',
        chainId,
        marketParams: { loanToken: usdc, collateralToken: weth },
        userAddress: user,
        maxSwapInput: LEVER_MAX_SWAP_INPUT,
        deadline: readZeroExPermitDeadline(quote.transaction.data),
      });

      expect(swap.settler).toBe(settler);
      expect(swap.swapInput).toBe(quote.maxSellAmount);
      expect(swap.swapInput).toBeLessThanOrEqual(LEVER_MAX_SWAP_INPUT);
      expect(swap.swapInput).toBeLessThanOrEqual(
        MathLib.wMulDown(quote.estimatedNetSellAmount, MathLib.WAD + MAX_SLIPPAGE_TOLERANCE),
      );
      expect(swap.settlerMinAmountOut).toBe(ONE_WETH);
    });

    test(`error: ZeroExQuoteAmountExceedsCapError on the ${label} exact-output quote below its maxSellAmount`, async () => {
      const { usdc, weth } = zeroExRecording[chainId];
      const { quote } = await fetchRecorded({
        chainId,
        kind: 'lever',
        response,
      });

      expect(() =>
        validateZeroExQuote({
          quote,
          kind: 'lever',
          chainId,
          marketParams: { loanToken: usdc, collateralToken: weth },
          userAddress: user,
          maxSwapInput: BigInt(response.maxSellAmount) - 1n,
          deadline: readZeroExPermitDeadline(quote.transaction.data),
        }),
      ).toThrow(ZeroExQuoteAmountExceedsCapError);
    });
  }

  test('behavior: Base exact-input quote pays the bundle and sells exactly the requested amount', async () => {
    const chainId = ChainId.BaseMainnet;
    const { usdc, weth, settler } = zeroExRecording[chainId];
    const { quote, url } = await fetchRecorded({
      chainId,
      kind: 'delever',
      response: baseExactInputResponse,
    });

    expect(url?.searchParams.get('sellAmount')).toBe(String(ONE_WETH));
    expect(isAddressEqual(decodeSettlerRecipient(quote.transaction.data), bundle)).toBe(true);

    const swap = validateZeroExQuote({
      quote,
      kind: 'delever',
      chainId,
      marketParams: { loanToken: usdc, collateralToken: weth },
      userAddress: user,
      maxSwapInput: ONE_WETH,
      deadline: readZeroExPermitDeadline(quote.transaction.data),
    });

    expect(swap.settler).toBe(settler);
    expect(swap.swapInput).toBe(ONE_WETH);
    expect(swap.settlerMinAmountOut).toBe(BigInt(baseExactInputResponse.minBuyAmount));
  });

  test('behavior: accepts the Ethereum single-action quote with an empty Settler slippage, leaving the output check to the bundle', async () => {
    const chainId = ChainId.EthMainnet;
    const { usdc, weth } = zeroExRecording[chainId];
    const { quote } = await fetchRecorded({
      chainId,
      kind: 'delever',
      response: mainnetExactInputResponse,
    });

    expect(decodeSettlerRecipient(quote.transaction.data)).toBe(zeroAddress);
    const swap = validateZeroExQuote({
      quote,
      kind: 'delever',
      chainId,
      marketParams: { loanToken: usdc, collateralToken: weth },
      userAddress: user,
      maxSwapInput: ONE_WETH,
      deadline: readZeroExPermitDeadline(quote.transaction.data),
    });

    expect(swap.swapInput).toBe(ONE_WETH);
    expect(swap.settlerMinAmountOut).toBe(0n);
  });

  test('error: [INV-14] ZeroExQuoteDeadlineMismatchError on the Base exact-output quote checked against another deadline', async () => {
    const chainId = ChainId.BaseMainnet;
    const { usdc, weth } = zeroExRecording[chainId];
    const { quote } = await fetchRecorded({
      chainId,
      kind: 'lever',
      response: baseExactOutputResponse,
    });
    const permitDeadline = readZeroExPermitDeadline(quote.transaction.data);

    let error: unknown;
    try {
      validateZeroExQuote({
        quote,
        kind: 'lever',
        chainId,
        marketParams: { loanToken: usdc, collateralToken: weth },
        userAddress: user,
        maxSwapInput: LEVER_MAX_SWAP_INPUT,
        deadline: permitDeadline + 3_300n,
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(ZeroExQuoteDeadlineMismatchError);
    expect(error).toMatchObject({
      expected: permitDeadline + 3_300n,
      actual: permitDeadline,
      action: 'TRANSFER_FROM',
    });
  });
});

/** A live 0x request and its verbatim response, recorded with a deadline set from the local clock before the request. */
interface RecordedDeadlineQuote {
  readonly requestedAt: string;
  readonly request: Readonly<Record<string, string>>;
  readonly response: { readonly transaction: { readonly data: Hex } };
}

const readDeadlineQuote = (name: string): RecordedDeadlineQuote =>
  JSON.parse(
    readFileSync(
      new URL(`../../test/fixtures/zeroExDeadlineQuotes/${name}.json`, import.meta.url),
      'utf8',
    ),
  );

describe('fetchZeroExQuote on live quotes requested with their own deadline', () => {
  for (const [label, chainId, name] of [
    ['Ethereum', ChainId.EthMainnet, 'mainnet-lever'],
    ['Base', ChainId.BaseMainnet, 'base-lever'],
  ] as const) {
    test(`deadline: 0x writes the requested deadline, an hour after the request, into the ${label} quote's Settler permit`, async () => {
      const { requestedAt, request, response } = readDeadlineQuote(name);
      const { usdc, weth } = zeroExRecording[chainId];
      const deadline = BigInt(request.deadline ?? '');
      const urls: URL[] = [];
      const quote = await fetchZeroExQuote({
        chainId,
        kind: 'lever',
        marketParams: { loanToken: usdc, collateralToken: weth },
        userAddress: user,
        amount: ONE_WETH,
        slippage,
        deadline,
        apiKey: 'test-key',
        unsafeSkipSignatureVerification: true, // the fixture response is unsigned
        fetch: async (input) => {
          urls.push(new URL(String(input)));
          return new Response(JSON.stringify(response), { status: 200 });
        },
      });

      expect(Object.fromEntries(urls[0]?.searchParams ?? [])).toEqual({
        ...request,
        excludedSources: ZERO_EX_LEVERAGE_EXCLUDED_SOURCES,
      });
      expect(deadline).toBe(BigInt(requestedAt) + 3_600n);
      expect(readZeroExPermitDeadline(quote.transaction.data)).toBe(deadline);
      if (quote.mode !== 'exactOutput') {
        throw new Error('expected an exact-output quote');
      }
      expect(
        validateZeroExQuote({
          quote,
          kind: 'lever',
          chainId,
          marketParams: { loanToken: usdc, collateralToken: weth },
          userAddress: user,
          maxSwapInput: quote.maxSellAmount,
          deadline,
        }).swapInput,
      ).toBe(quote.maxSellAmount);
    });
  }
});
