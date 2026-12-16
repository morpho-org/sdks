import { describe, expect, test, vi } from 'vitest';

import {
  encodeZeroExSwapData,
  registerZeroExFixtureBundle,
  zeroExExactInputResponse,
  zeroExExactOutputResponse,
  zeroExFixture,
} from '../../test/fixtures/zeroExQuote.js';
import { validateZeroExQuote } from '../helpers/zeroExQuote.js';
import {
  ZeroExQuoteMalformedResponseError,
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExSwapFeePctExceededError,
  ZeroExSwapFeePrecisionError,
  ZeroExSwapFeeRecipientMissingError,
} from '../types/index.js';
import { fetchZeroExQuote } from './fetchZeroExQuote.js';

// Tests of the path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../../test/helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const { chainId, bundle, user, settler, loanToken, collateralToken } = zeroExFixture;
registerZeroExFixtureBundle();

const recipient = '0x3333333333333333333333333333333333333333' as const;
const PPM = 10n ** 12n;
const onePercent = 10_000n * PPM;

function createJsonFetch(body: unknown) {
  const urls: URL[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    urls.push(new URL(String(input)));
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { urls, fetch };
}

const leverRequest = {
  chainId,
  kind: 'lever' as const,
  marketParams: { loanToken, collateralToken },
  userAddress: user,
  amount: 1_000_000n,
  slippage: 10_000_000_000_000_000n,
  deadline: zeroExFixture.deadline,
  apiKey: 'test-key',
  unsafeSkipSignatureVerification: true as const, // the fixture response is unsigned
  swapFeePct: onePercent,
  swapFeeRecipient: recipient,
} as const;

/** The Lever fixture response as 0x answers a 1% sell-token fee: 1% of the 1,010 USDC `maxSellAmount`. */
const leverFeeResponse = (
  fees: unknown = {
    integratorFee: { amount: '10100000', token: loanToken, type: 'volume' },
    integratorFees: [{ amount: '10100000', token: loanToken, type: 'volume' }],
    zeroExFee: null,
  },
) => ({
  ...zeroExExactOutputResponse,
  fees,
  transaction: {
    ...zeroExExactOutputResponse.transaction,
    data: encodeZeroExSwapData({
      operator: settler,
      token: loanToken,
      amount: 1_010_000_000n,
      target: settler,
      recipient: bundle,
      buyToken: collateralToken,
      minAmountOut: 1_000_000n,
      swapFee: { recipient, ppm: 10_000n },
    }),
  },
});

describe('fetchZeroExQuote swap fee', () => {
  test('default: a Lever fee is requested in parts per million, in the loan token the swap sells, and kept on the quote', async () => {
    const { urls, fetch } = createJsonFetch(leverFeeResponse());

    const quote = await fetchZeroExQuote({ ...leverRequest, fetch });

    const params = Object.fromEntries((urls[0] as URL).searchParams);
    expect(params).toMatchObject({
      swapFeeRecipient: recipient,
      swapFeePpm: '10000',
      swapFeeToken: loanToken,
    });
    expect(params).not.toHaveProperty('swapFeeBps');
    expect(quote.swapFee).toEqual({ pct: onePercent, recipient });
    expect(quote.fees).toEqual({
      integratorFee: { amount: 10_100_000n, token: loanToken, type: 'volume' },
      zeroExFee: null,
      gasFee: null,
    });
    const swap = validateZeroExQuote({
      quote,
      kind: 'lever',
      chainId,
      marketParams: leverRequest.marketParams,
      userAddress: user,
      maxSwapInput: 1_010_000_000n,
      deadline: zeroExFixture.deadline,
      swapFeePct: onePercent,
      swapFeeRecipient: recipient,
    });
    expect(swap.swapFeeAssets).toBe(10_100_000n);
  });

  test.each(['delever', 'deleverExactOutput', 'closeKeepCollateral'] as const)(
    'behavior: a %s fee is requested in the collateral token the swap sells',
    async (kind) => {
      const exactInput = kind === 'delever';
      const { urls, fetch } = createJsonFetch({
        ...(exactInput ? zeroExExactInputResponse : zeroExExactOutputResponse),
        sellToken: collateralToken,
        buyToken: loanToken,
        fees: {
          integratorFee: {
            amount: exactInput ? '10000' : '10100000',
            token: collateralToken,
            type: 'volume',
          },
        },
      });

      const quote = await fetchZeroExQuote({ ...leverRequest, kind, fetch });

      expect((urls[0] as URL).searchParams.get('swapFeeToken')).toBe(collateralToken);
      expect(quote.swapFee).toEqual({ pct: onePercent, recipient });
      expect(quote.fees?.integratorFee).toEqual({
        amount: exactInput ? 10_000n : 10_100_000n,
        token: collateralToken,
        type: 'volume',
      });
    },
  );

  test('behavior: a fee 0x reports only in integratorFees is kept on the quote as its integratorFee', async () => {
    const { fetch } = createJsonFetch(
      leverFeeResponse({
        integratorFee: null,
        integratorFees: [{ amount: '10100001', token: loanToken, type: 'volume' }],
        zeroExFee: null,
      }),
    );

    const quote = await fetchZeroExQuote({ ...leverRequest, fetch });

    expect(quote.fees?.integratorFee).toEqual({
      amount: 10_100_001n,
      token: loanToken,
      type: 'volume',
    });
  });

  test('behavior: without a fee, or with a zero fee, no fee parameter is sent and the quote carries none', async () => {
    for (const fee of [
      { swapFeePct: undefined, swapFeeRecipient: undefined },
      { swapFeePct: 0n, swapFeeRecipient: recipient },
    ]) {
      const { urls, fetch } = createJsonFetch(zeroExExactOutputResponse);

      const quote = await fetchZeroExQuote({ ...leverRequest, ...fee, fetch });

      const names = [...(urls[0] as URL).searchParams.keys()];
      expect(names.filter((name) => name.startsWith('swapFee'))).toEqual([]);
      expect(quote).not.toHaveProperty('swapFee');
      expect(quote.fees?.integratorFee).toBeNull();
    }
  });

  test('behavior: the smallest fee is one part per million and the largest 100,000', async () => {
    for (const [swapFeePct, ppm, amount] of [
      [PPM, '1', '1010'],
      [100_000n * PPM, '100000', '101000000'],
    ] as const) {
      const { urls, fetch } = createJsonFetch(
        leverFeeResponse({
          integratorFee: { amount, token: loanToken, type: 'volume' },
        }),
      );

      await fetchZeroExQuote({ ...leverRequest, swapFeePct, fetch });

      expect((urls[0] as URL).searchParams.get('swapFeePpm')).toBe(ppm);
    }
  });

  test("behavior: 0x's reported amount may be the floor or one unit above it, as it rounds to the nearest unit", async () => {
    // 1% of a 1,010.000050 USDC maxSellAmount is 10,100,000.5: the calldata pays 10,100,000, 0x reports 10,100,001.
    for (const amount of ['10100000', '10100001']) {
      const { fetch } = createJsonFetch({
        ...leverFeeResponse({
          integratorFee: { amount, token: loanToken, type: 'volume' },
        }),
        maxSellAmount: '1010000050',
      });

      await expect(fetchZeroExQuote({ ...leverRequest, fetch })).resolves.toMatchObject({
        maxSellAmount: 1_010_000_050n,
      });
    }
  });

  test.each([
    {
      label: '0x reports no fee',
      fees: { integratorFee: null, integratorFees: null, zeroExFee: null },
      field: 'amount',
    },
    { label: 'the fees object is empty', fees: {}, field: 'amount' },
    {
      label: 'the fee is in the buy token',
      fees: {
        integratorFee: {
          amount: '10100000',
          token: collateralToken,
          type: 'volume',
        },
      },
      field: 'token',
    },
    {
      label: 'the fee is one unit below the floor',
      fees: {
        integratorFee: { amount: '10099999', token: loanToken, type: 'volume' },
      },
      field: 'amount',
    },
    {
      label: 'the fee is two units above the floor',
      fees: {
        integratorFee: { amount: '10100002', token: loanToken, type: 'volume' },
      },
      field: 'amount',
    },
    {
      label: '0x reports two fees',
      fees: {
        integratorFee: { amount: '10100000', token: loanToken, type: 'volume' },
        integratorFees: [
          { amount: '10100000', token: loanToken, type: 'volume' },
          { amount: '5050000', token: loanToken, type: 'volume' },
        ],
      },
      field: 'amount',
    },
    {
      label: 'the fee list names another amount than the fee',
      fees: {
        integratorFee: { amount: '10100000', token: loanToken, type: 'volume' },
        integratorFees: [{ amount: '20200000', token: loanToken, type: 'volume' }],
      },
      field: 'amount',
    },
    {
      label: 'the fee list is one unit above the fee, both within the tolerance',
      fees: {
        integratorFee: { amount: '10100000', token: loanToken, type: 'volume' },
        integratorFees: [{ amount: '10100001', token: loanToken, type: 'volume' }],
      },
      field: 'amount',
    },
    {
      label: 'the fee list is empty beside a reported fee',
      fees: {
        integratorFee: { amount: '10100000', token: loanToken, type: 'volume' },
        integratorFees: [],
      },
      field: 'amount',
    },
    {
      label: 'the fee list is not an array',
      fees: {
        integratorFee: { amount: '10100000', token: loanToken, type: 'volume' },
        integratorFees: { amount: '10100000', token: loanToken },
      },
      field: 'amount',
    },
    {
      label: 'the fee is not an object',
      fees: { integratorFee: '10100000' },
      field: 'amount',
    },
    {
      label: 'the fees summary is not an object',
      fees: 'none',
      field: 'amount',
    },
    {
      label: 'the fee list names another token than the fee',
      fees: {
        integratorFee: { amount: '10100000', token: loanToken, type: 'volume' },
        integratorFees: [{ amount: '10100000', token: collateralToken, type: 'volume' }],
      },
      field: 'token',
    },
  ])('error: ZeroExQuoteSwapFeeMismatchError when $label', async ({ fees, field }) => {
    const { fetch } = createJsonFetch(leverFeeResponse(fees));

    const error = await fetchZeroExQuote({ ...leverRequest, fetch }).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(ZeroExQuoteSwapFeeMismatchError);
    expect((error as ZeroExQuoteSwapFeeMismatchError).field).toBe(field);
  });

  test('error: ZeroExQuoteSwapFeeMismatchError when the integratorFees entry is not an object', async () => {
    const { fetch } = createJsonFetch(
      leverFeeResponse({
        integratorFee: { amount: '10100000', token: loanToken, type: 'volume' },
        integratorFees: ['10100000'],
      }),
    );

    await expect(fetchZeroExQuote({ ...leverRequest, fetch })).rejects.toMatchObject({
      constructor: ZeroExQuoteSwapFeeMismatchError,
      field: 'amount',
      expected: '10100000',
      actual: 'unknown',
    });
  });

  test('error: ZeroExQuoteSwapFeeMismatchError names both amounts when the two summaries disagree within the tolerance', async () => {
    const { fetch } = createJsonFetch(
      leverFeeResponse({
        integratorFee: { amount: '10100001', token: loanToken, type: 'volume' },
        integratorFees: [{ amount: '10100000', token: loanToken, type: 'volume' }],
      }),
    );

    const error = await fetchZeroExQuote({ ...leverRequest, fetch }).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(ZeroExQuoteSwapFeeMismatchError);
    expect(error).toMatchObject({
      field: 'amount',
      expected: '10100000',
      actual: 'integratorFee 10100001, integratorFees 10100000',
    });
  });

  test.each([
    {
      label: 'a different type',
      listed: { amount: '10100000', token: loanToken, type: 'gas' },
    },
    {
      label: 'no type',
      listed: { amount: '10100000', token: loanToken },
    },
  ])(
    'error: ZeroExQuoteMalformedResponseError when the integratorFees entry has $label',
    async ({ listed }) => {
      const { fetch } = createJsonFetch(
        leverFeeResponse({
          integratorFee: {
            amount: '10100000',
            token: loanToken,
            type: 'volume',
          },
          integratorFees: [listed],
        }),
      );

      await expect(fetchZeroExQuote({ ...leverRequest, fetch })).rejects.toBeInstanceOf(
        ZeroExQuoteMalformedResponseError,
      );
    },
  );

  test.each([
    {
      label: 'integratorFee',
      fees: {
        integratorFee: { amount: '1', token: loanToken, type: 'volume' },
      },
    },
    {
      label: 'integratorFees',
      fees: {
        integratorFee: null,
        integratorFees: [{ amount: '1', token: loanToken, type: 'volume' }],
      },
    },
    {
      label: 'a malformed integratorFees',
      fees: { integratorFee: null, integratorFees: 'none' },
    },
    { label: 'a malformed integratorFee', fees: { integratorFee: 1 } },
    {
      label: 'an integratorFee whose amount cannot be printed',
      fees: { integratorFee: { amount: { toString: 1 }, token: loanToken } },
    },
  ])(
    'error: ZeroExQuoteSwapFeeMismatchError when 0x reports a fee in $label and none was requested',
    async ({ fees }) => {
      const { fetch } = createJsonFetch({ ...zeroExExactOutputResponse, fees });

      await expect(
        fetchZeroExQuote({
          ...leverRequest,
          swapFeePct: undefined,
          swapFeeRecipient: undefined,
          fetch,
        }),
      ).rejects.toBeInstanceOf(ZeroExQuoteSwapFeeMismatchError);
    },
  );

  test.each([
    {
      label: 'ZeroExSwapFeePctExceededError one part per million above 10%',
      fee: { swapFeePct: 100_001n * PPM },
      error: ZeroExSwapFeePctExceededError,
    },
    {
      label: 'ZeroExSwapFeePrecisionError on a fraction of a part per million',
      fee: { swapFeePct: PPM / 2n },
      error: ZeroExSwapFeePrecisionError,
    },
    {
      label: 'ZeroExSwapFeeRecipientMissingError without a recipient',
      fee: { swapFeeRecipient: undefined },
      error: ZeroExSwapFeeRecipientMissingError,
    },
    {
      label: 'ZeroExSwapFeeRecipientMissingError with the leverage bundle as recipient',
      fee: { swapFeeRecipient: bundle },
      error: ZeroExSwapFeeRecipientMissingError,
    },
  ])('error: $label, before any request', async ({ fee, error }) => {
    const { urls, fetch } = createJsonFetch(leverFeeResponse());

    await expect(fetchZeroExQuote({ ...leverRequest, ...fee, fetch })).rejects.toBeInstanceOf(
      error,
    );
    expect(urls).toHaveLength(0);
  });
});
