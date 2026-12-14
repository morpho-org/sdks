import { fc, test as propTest } from '@fast-check/vitest';
import { MathLib } from '@morpho-org/blue-sdk';
import {
  addressesRegistry,
  ChainId,
  getChainAddresses,
  isZeroExLeverageChain,
  registerCustomAddresses,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
} from '@morpho-org/morpho-ts';
import {
  type Address,
  concatHex,
  encodeAbiParameters,
  type Hex,
  maxUint256,
  parseAbiParameters,
  toFunctionSelector,
  zeroAddress,
} from 'viem';
import { describe, expect, test, vi } from 'vitest';

import type { ZeroExExactOutputQuote } from '../types/zeroEx.js';

import {
  encodeSettlerBasicTransfer,
  encodeSettlerPermitAction,
  encodeZeroExSwapData,
  registerZeroExFixtureBundle,
  SETTLER_TRANSFER_FROM_SELECTOR,
  zeroExFixture,
} from '../../test/fixtures/zeroExQuote.js';
import {
  InvalidBigIntInputError,
  ZeroExQuoteMalformedCalldataError,
  ZeroExQuoteMinAmountOutMismatchError,
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExQuoteUndeclaredPayoutError,
  ZeroExQuoteUnpaidZeroExFeeError,
  ZeroExSwapFeePctExceededError,
  ZeroExSwapFeePrecisionError,
  ZeroExSwapFeeRecipientMissingError,
} from '../types/index.js';
import { LEVERAGE_MAX_SWAP_FEE_PCT } from './constant.js';
import {
  getZeroExSwapFeeAssets,
  toZeroExSwapFeePpm,
  validateZeroExQuote,
  validateZeroExSwapData,
  validateZeroExSwapFee,
} from './zeroExQuote.js';

// Tests of the path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../../test/helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const { chainId, bundle, user, settler, loanToken, collateralToken, deadline } = zeroExFixture;
registerZeroExFixtureBundle();

const recipient: Address = '0x3333333333333333333333333333333333333333';
const other: Address = '0x4444444444444444444444444444444444444444';
// Account 0x's own fee is paid to in the recorded Ethereum and Base quotes. The validator does not check it.
const volumeRecipient: Address = '0xaD01C20d5886137e056775af56915de824c8fCe5';
const PPM = 10n ** 12n;
const onePercent = 10_000n * PPM;
const swapInput = 1_010_000_000n;

const swapData = {
  operator: settler,
  token: loanToken,
  amount: swapInput,
  target: settler,
  recipient: bundle,
  buyToken: collateralToken,
  minAmountOut: 1_000_000n,
};

const quoteWith = (
  data: Hex,
  swapFee?: ZeroExExactOutputQuote['swapFee'],
): ZeroExExactOutputQuote => ({
  chainId,
  taker: bundle,
  txOrigin: user,
  slippage: 10_000_000_000_000_000n,
  sellToken: loanToken,
  buyToken: collateralToken,
  blockNumber: 38_123_456n,
  zid: '0x0123456789abcdef01234567',
  transaction: { to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, data, value: 0n },
  mode: 'exactOutput',
  buyAmount: 1_000_000n,
  maxSellAmount: swapInput,
  estimatedNetSellAmount: 1_000_000_000n,
  ...(swapFee !== undefined && { swapFee }),
});

const declared = { swapFeePct: onePercent, swapFeeRecipient: recipient };
const quotedFee = { pct: onePercent, recipient };

const validate = (
  quote: ZeroExExactOutputQuote,
  feeParams: { swapFeePct?: bigint; swapFeeRecipient?: Address } = declared,
) =>
  validateZeroExQuote({
    quote,
    kind: 'lever',
    chainId,
    marketParams: { loanToken, collateralToken },
    userAddress: user,
    maxSwapInput: swapInput,
    deadline,
    ...feeParams,
  });

const pull = (overrides: { token?: Address; amount?: bigint; to?: Address }) =>
  encodeSettlerPermitAction({
    selector: SETTLER_TRANSFER_FROM_SELECTOR,
    recipient: overrides.to ?? settler,
    deadline,
    token: overrides.token ?? loanToken,
    amount: overrides.amount ?? swapInput,
  });
const refund = encodeSettlerBasicTransfer({ token: loanToken, to: bundle });
const fee = (overrides: Partial<Parameters<typeof encodeSettlerBasicTransfer>[0]> = {}) =>
  encodeSettlerBasicTransfer({
    token: loanToken,
    to: recipient,
    ppm: 10_000n,
    ...overrides,
  });
const withActions = (actions: readonly Hex[]) =>
  quoteWith(encodeZeroExSwapData({ ...swapData, actions }), quotedFee);

const select = (candidates: readonly (readonly Hex[])[]) =>
  concatHex([
    toFunctionSelector('SELECT(uint256,address,uint256[],bytes[][])'),
    encodeAbiParameters(parseAbiParameters('uint256, address, uint256[], bytes[][]'), [
      0n,
      collateralToken,
      candidates.map(() => 0n),
      candidates,
    ]),
  ]);

describe('validateZeroExSwapFee', () => {
  test('default: a fee within the cap with a recipient is returned as declared', () => {
    expect(validateZeroExSwapFee(declared)).toEqual(quotedFee);
  });

  test('behavior: an omitted or zero fee is no fee, whatever the recipient', () => {
    expect(validateZeroExSwapFee({})).toBeUndefined();
    expect(validateZeroExSwapFee({ swapFeeRecipient: recipient })).toBeUndefined();
    expect(validateZeroExSwapFee({ swapFeePct: 0n })).toBeUndefined();
    expect(
      validateZeroExSwapFee({ swapFeePct: 0n, swapFeeRecipient: zeroAddress }),
    ).toBeUndefined();
  });

  test('behavior: the cap is inclusive at exactly 10%, and one part per million is the smallest fee', () => {
    expect(
      validateZeroExSwapFee({
        swapFeePct: LEVERAGE_MAX_SWAP_FEE_PCT,
        swapFeeRecipient: recipient,
      })?.pct,
    ).toBe(MathLib.WAD / 10n);
    expect(validateZeroExSwapFee({ swapFeePct: PPM, swapFeeRecipient: recipient })?.pct).toBe(PPM);
  });

  test.each([
    ['one part per million above 10%', LEVERAGE_MAX_SWAP_FEE_PCT + PPM],
    ['one wei above 10%', LEVERAGE_MAX_SWAP_FEE_PCT + 1n],
    ['100%', MathLib.WAD],
    ['a negative fee', -PPM],
  ])('error: ZeroExSwapFeePctExceededError on %s', (_, swapFeePct) => {
    expect(() => validateZeroExSwapFee({ swapFeePct, swapFeeRecipient: recipient })).toThrow(
      ZeroExSwapFeePctExceededError,
    );
  });

  test.each([
    ['one wei', 1n],
    ['one wei above a part per million', PPM + 1n],
    ['one wei below 10%', LEVERAGE_MAX_SWAP_FEE_PCT - 1n],
  ])('error: ZeroExSwapFeePrecisionError on %s', (_, swapFeePct) => {
    expect(() => validateZeroExSwapFee({ swapFeePct, swapFeeRecipient: recipient })).toThrow(
      ZeroExSwapFeePrecisionError,
    );
  });

  test.each([
    ['no recipient', undefined],
    ['the zero address', zeroAddress],
    ['a malformed address', '0x1234' as Address],
    ['a non-string', 42 as unknown as Address],
  ])('error: ZeroExSwapFeeRecipientMissingError on %s', (_, swapFeeRecipient) => {
    expect(() => validateZeroExSwapFee({ swapFeePct: onePercent, swapFeeRecipient })).toThrow(
      ZeroExSwapFeeRecipientMissingError,
    );
  });

  test('error: InvalidBigIntInputError on a number', () => {
    expect(() =>
      validateZeroExSwapFee({
        swapFeePct: 0.01 as unknown as bigint,
        swapFeeRecipient: recipient,
      }),
    ).toThrow(InvalidBigIntInputError);
  });
});

/** A valid fee: a whole number of parts per million from one to 100,000 (10%), WAD-scaled. */
const feePct = fc.bigInt({ min: 1n, max: 100_000n }).map((ppm) => ppm * PPM);
/** Swap inputs from one base unit to beyond any token supply. */
const input = fc.oneof(
  fc.bigInt({ min: 1n, max: 10n ** 9n }),
  fc.bigInt({ min: 1n, max: 10n ** 30n }),
  fc.bigInt({ min: 1n, max: maxUint256 / MathLib.WAD }),
);

describe('getZeroExSwapFeeAssets', () => {
  test('default: 1% of a 6-decimal and of an 18-decimal input, rounded down', () => {
    expect(getZeroExSwapFeeAssets(1_487_328_597n, onePercent)).toBe(14_873_285n);
    expect(getZeroExSwapFeeAssets(1_281_556_769_140_079_906n, onePercent)).toBe(
      12_815_567_691_400_799n,
    );
  });

  // Transfers measured by replaying the recorded quotes of test/fixtures/zeroExSwapFeeQuotes on an Ethereum fork at
  // block 26579856: [swap input, fee in parts per million, sell-token amount the recipient received].
  test.each([
    {
      label: 'Lever, 1%, USDC',
      pulled: 1_487_328_597n,
      ppm: 10_000n,
      measured: 14_873_285n,
    },
    {
      label: 'Lever, 10%, USDC',
      pulled: 1_783_312_697n,
      ppm: 100_000n,
      measured: 178_331_269n,
    },
    {
      label: 'Lever, 1 bps, 1.46 USDC',
      pulled: 1_460_987n,
      ppm: 100n,
      measured: 146n,
    },
    {
      label: 'Lever, 1%, WETH',
      pulled: 1_281_556_769_140_079_906n,
      ppm: 10_000n,
      measured: 12_815_567_691_400_799n,
    },
    {
      label: 'Delever, 1%, WETH',
      pulled: 10n ** 18n,
      ppm: 10_000n,
      measured: 10n ** 16n,
    },
    {
      label: 'Close, 1%, WETH',
      pulled: 706_905_573_709_530_961n,
      ppm: 10_000n,
      measured: 7_069_055_737_095_309n,
    },
  ])('behavior: equals the transfer measured on a fork: $label', ({ pulled, ppm, measured }) => {
    expect(getZeroExSwapFeeAssets(pulled, ppm * PPM)).toBe(measured);
  });

  test.each([
    {
      label: 'a fee that rounds to zero',
      pulled: 99n,
      pct: 100n * PPM,
      paid: 0n,
    },
    {
      label: 'the first unit of fee',
      pulled: 10_000n,
      pct: 100n * PPM,
      paid: 1n,
    },
    {
      label: 'one base unit at 10%',
      pulled: 1n,
      pct: LEVERAGE_MAX_SWAP_FEE_PCT,
      paid: 0n,
    },
    {
      label: 'ten base units at 10%',
      pulled: 10n,
      pct: LEVERAGE_MAX_SWAP_FEE_PCT,
      paid: 1n,
    },
    {
      label: 'nineteen base units at 10%',
      pulled: 19n,
      pct: LEVERAGE_MAX_SWAP_FEE_PCT,
      paid: 1n,
    },
  ])('behavior: rounds down on $label', ({ pulled, pct, paid }) => {
    expect(getZeroExSwapFeeAssets(pulled, pct)).toBe(paid);
  });

  propTest.prop([input, feePct], { numRuns: 1_000 })(
    "property: the fee is Settler's `balance * ppm / 1e6`, rounded down, never above the declared share",
    (pulled, pct) => {
      const assets = getZeroExSwapFeeAssets(pulled, pct);
      expect(assets).toBe((pulled * toZeroExSwapFeePpm(pct)) / 1_000_000n);
      // Rounded down: at most the exact share, and less than one base unit below it.
      expect(assets * MathLib.WAD).toBeLessThanOrEqual(pulled * pct);
      expect((assets + 1n) * MathLib.WAD).toBeGreaterThan(pulled * pct);
      // At the cap, the fee is at most a tenth of what the bundle approves.
      expect(assets * 10n).toBeLessThanOrEqual(pulled);
    },
  );

  propTest.prop([fc.tuple(input, input), feePct], { numRuns: 1_000 })(
    'property: the fee never decreases with the swap input, and a larger input pays at most its own share more',
    ([a, b], pct) => {
      const [low, high] = a < b ? [a, b] : [b, a];
      const extra = getZeroExSwapFeeAssets(high, pct) - getZeroExSwapFeeAssets(low, pct);
      expect(extra).toBeGreaterThanOrEqual(0n);
      expect(extra).toBeLessThanOrEqual(getZeroExSwapFeeAssets(high - low, pct) + 1n);
    },
  );

  propTest.prop([fc.tuple(input, fc.bigInt({ min: 0n, max: 10n ** 24n })), feePct], {
    numRuns: 1_000,
  })(
    'property: on a fully borrowed Lever the fee is the BlueBundlesV1 borrow fee on the same gross borrow',
    ([maxSwapIn, penaltyAssets], pct) => {
      // Lever: maxBorrowAssets = maxSwapIn - loanAssets + penaltyAssets, with loanAssets = 0.
      const maxBorrowAssets = maxSwapIn + penaltyAssets;
      // BlueBundlesV1.sol:100 at bundles 9726ac4: mulDivDown(borrowAssets - penalties, referralFeePct, WAD).
      const bundleBorrowFee = MathLib.mulDivDown(maxBorrowAssets - penaltyAssets, pct, MathLib.WAD);
      expect(getZeroExSwapFeeAssets(maxSwapIn, pct)).toBe(bundleBorrowFee);
    },
  );
});

/** Runs `build` and returns the `field` of the ZeroExQuoteSwapFeeMismatchError it throws. */
const mismatchField = (build: () => unknown) => {
  try {
    build();
  } catch (error) {
    expect(error).toBeInstanceOf(ZeroExQuoteSwapFeeMismatchError);
    return (error as ZeroExQuoteSwapFeeMismatchError).field;
  }
  return undefined;
};

describe('validateZeroExQuote swap fee', () => {
  test('default: a declared fee the calldata pays right after the pull validates, with its amount', () => {
    const swap = validate(
      quoteWith(
        encodeZeroExSwapData({
          ...swapData,
          swapFee: { recipient, ppm: 10_000n },
        }),
        quotedFee,
      ),
    );
    expect(swap.swapFeeAssets).toBe(10_100_000n);
    expect(swap.swapFee).toEqual(quotedFee);
    expect(swap.swapInput).toBe(swapInput);
  });

  test('behavior: the returned transaction and swapData are the calldata checked, for a quote whose data changes between reads', () => {
    const checked = encodeZeroExSwapData({
      ...swapData,
      swapFee: { recipient, ppm: 10_000n },
    });
    const plain = quoteWith(checked, quotedFee);
    let reads = 0;
    const swap = validate({
      ...plain,
      transaction: {
        ...plain.transaction,
        get data() {
          reads += 1;
          return reads === 1 ? checked : encodeZeroExSwapData(swapData);
        },
      },
    });
    expect(swap.swapData).toBe(checked);
    expect(swap.transaction).toEqual({ ...plain.transaction, data: checked });
    expect(swap.transaction.data).toBe(checked);
  });

  test('behavior: without a fee the swap reports zero fee assets', () => {
    expect(validate(quoteWith(encodeZeroExSwapData(swapData)), {}).swapFeeAssets).toBe(0n);
  });

  test('behavior: the fee recipient compares case-insensitively', () => {
    const swap = validate(
      quoteWith(
        encodeZeroExSwapData({
          ...swapData,
          swapFee: { recipient, ppm: 10_000n },
        }),
        {
          pct: onePercent,
          recipient: recipient.toUpperCase().replace('0X', '0x') as Address,
        },
      ),
    );
    expect(swap.swapFeeAssets).toBe(10_100_000n);
  });

  test.each([
    {
      label: 'the quote was requested without a fee',
      quoted: undefined,
      field: 'pct',
    },
    {
      label: 'the quote was requested at another rate',
      quoted: { pct: 2n * onePercent, recipient },
      field: 'pct',
    },
    {
      label: 'the quote was requested for another recipient',
      quoted: { pct: onePercent, recipient: other },
      field: 'recipient',
    },
  ])('error: ZeroExQuoteSwapFeeMismatchError when $label', ({ quoted, field }) => {
    const data = encodeZeroExSwapData({
      ...swapData,
      swapFee: { recipient, ppm: 10_000n },
    });
    expect(mismatchField(() => validate(quoteWith(data, quoted)))).toBe(field);
  });

  test('error: ZeroExQuoteSwapFeeMismatchError when the quote carries a fee the action does not declare', () => {
    const data = encodeZeroExSwapData({
      ...swapData,
      swapFee: { recipient, ppm: 10_000n },
    });
    expect(() => validate(quoteWith(data, quotedFee), {})).toThrow(ZeroExQuoteSwapFeeMismatchError);
  });

  test.each([
    { quoted: null, feeParams: {}, expected: 'none' },
    { quoted: 1, feeParams: {}, expected: 'none' },
    { quoted: [quotedFee], feeParams: {}, expected: 'none' },
    { quoted: null, feeParams: declared, expected: String(onePercent) },
    { quoted: [quotedFee], feeParams: declared, expected: String(onePercent) },
  ])(
    'error: ZeroExQuoteSwapFeeMismatchError when the quote carries $quoted as its fee and the action expects $expected',
    ({ quoted, feeParams, expected }) => {
      const quote = quoteWith(encodeZeroExSwapData(swapData), quoted as never);
      expect(() => validate(quote, feeParams)).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteSwapFeeMismatchError,
          field: 'pct',
          expected,
          actual: 'unknown',
        }),
      );
    },
  );

  test('[INV-14] error: ZeroExQuoteMalformedCalldataError for a BASIC token transfer whose arguments do not decode', () => {
    const truncated = fee({ data: '0xa9059cbb' });
    expect(() => validate(withActions([pull({}), truncated, refund]))).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteMalformedCalldataError,
        reason: 'Settler BASIC token transfer does not decode',
      }),
    );
  });

  test('[INV-14] error: refuses calldata that pays a third party when neither the quote nor the action declares a fee', () => {
    const data = encodeZeroExSwapData({
      ...swapData,
      swapFee: { recipient, ppm: 10_000n },
    });
    expect(() => validate(quoteWith(data), {})).toThrow(ZeroExQuoteUndeclaredPayoutError);
  });

  test.each([
    ['sell', loanToken],
    ['buy', collateralToken],
  ])(
    '[INV-14] error: refuses a BASIC_PUSH action paying the %s token to a third party when no fee is declared',
    (_, token) => {
      const data = encodeZeroExSwapData({
        ...swapData,
        actions: [
          pull({}),
          fee({
            token,
            to: other,
            selector: toFunctionSelector('BASIC_PUSH(address,uint256,address,uint256,bytes)'),
          }),
          refund,
        ],
      });
      expect(() => validate(quoteWith(data), {})).toThrow(ZeroExQuoteUndeclaredPayoutError);
    },
  );

  test.each([
    {
      label: 'without a declared fee',
      actions: [pull({}), fee({ to: volumeRecipient, ppm: 1_500n }), refund],
      params: {},
      quoted: undefined,
    },
    {
      label: 'after the declared fee',
      actions: [pull({}), fee(), fee({ to: volumeRecipient, ppm: 1_500n }), refund],
      params: declared,
      quoted: quotedFee,
    },
  ])(
    '[INV-14] behavior: accepts a synthetic quote that reports a 0x fee and pays it by a Settler transfer, $label',
    ({ actions, params, quoted }) => {
      const quote = quoteWith(encodeZeroExSwapData({ ...swapData, actions }), quoted);
      const zeroExFee = {
        amount: 1_515_001n,
        token: loanToken,
        type: 'volume',
      };
      expect(
        validate({ ...quote, fees: { integratorFee: null, zeroExFee, gasFee: null } }, params)
          .swapFeeAssets,
      ).toBe(quoted === undefined ? 0n : 10_100_000n);
    },
  );

  test.each(
    (
      [
        ['a wrong amount', [pull({}), fee({ to: volumeRecipient, ppm: 1_501n }), refund]],
        [
          'two transfers',
          [
            pull({}),
            fee({ to: volumeRecipient, ppm: 1_500n }),
            fee({ to: volumeRecipient, ppm: 1_500n }),
            refund,
          ],
        ],
        [
          'a nested transfer',
          [pull({}), select([[fee({ to: volumeRecipient, ppm: 1_500n })]]), refund],
        ],
        [
          'a buy-token transfer',
          [pull({}), fee({ token: collateralToken, to: volumeRecipient, ppm: 1_500n }), refund],
        ],
        ['a misplaced transfer', [pull({}), refund, fee({ to: volumeRecipient, ppm: 1_500n })]],
        [
          'a partial input pull',
          [pull({ amount: swapInput - 1n }), fee({ to: volumeRecipient, ppm: 1_500n }), refund],
        ],
        [
          'a payment before the integrator fee',
          [pull({}), fee({ to: volumeRecipient, ppm: 1_500n }), fee(), refund],
          loanToken,
          1_515_000n,
          true,
        ],
        [
          'a buy-token fee report',
          [pull({}), fee({ to: volumeRecipient, ppm: 1_500n }), refund],
          collateralToken,
        ],
        [
          'a BASIC_PUSH payment',
          [
            pull({}),
            fee({
              to: other,
              ppm: 1_500n,
              selector: toFunctionSelector('BASIC_PUSH(address,uint256,address,uint256,bytes)'),
            }),
            refund,
          ],
        ],
        [
          'a fee above the cap',
          [pull({}), fee({ to: volumeRecipient, ppm: 100_001n }), refund],
          loanToken,
          101_001_010n,
        ],
      ] as const
    ).map(([label, actions, token = loanToken, amount = 1_515_000n, integrator = false]) => ({
      label,
      actions,
      token,
      amount,
      integrator,
    })),
  )(
    '[INV-14] error: refuses an expected 0x fee with $label',
    ({ actions, token, amount, integrator }) => {
      const quote = quoteWith(
        encodeZeroExSwapData({ ...swapData, actions }),
        integrator ? quotedFee : undefined,
      );
      const zeroExFee = { token, amount, type: 'volume' };
      expect(() =>
        validate(
          { ...quote, fees: { integratorFee: null, zeroExFee, gasFee: null } },
          integrator ? declared : {},
        ),
      ).toThrow(ZeroExQuoteUndeclaredPayoutError);
    },
  );

  test('[INV-14] error: ZeroExQuoteSwapFeeMismatchError when the calldata pays no fee', () => {
    expect(
      mismatchField(() => validate(quoteWith(encodeZeroExSwapData(swapData), quotedFee))),
    ).toBe('calldata');
  });

  test.each([
    ['one part per million more', [pull({}), fee({ ppm: 10_001n }), refund]],
    ['one part per million less', [pull({}), fee({ ppm: 9_999n }), refund]],
    ['the whole balance', [pull({}), fee({ ppm: 1_000_000n }), refund]],
    ['the buy token', [pull({}), fee({ token: collateralToken }), refund]],
    [
      'the buy token transferred by a share of the sell-token balance',
      [pull({}), fee({ token: collateralToken, sellToken: loanToken }), refund],
    ],
    [
      "another token's balance as the share base",
      [pull({}), fee({ sellToken: collateralToken }), refund],
    ],
    [
      'BASIC_PUSH',
      [
        pull({}),
        fee({
          selector: toFunctionSelector('BASIC_PUSH(address,uint256,address,uint256,bytes)'),
        }),
        refund,
      ],
    ],
    ['a pull of less than the swap input', [pull({ amount: swapInput - 1n }), fee(), refund]],
    ['a pull of another token', [pull({ token: collateralToken }), fee(), refund]],
    ['a pull to another account than the Settler', [pull({ to: bundle }), fee(), refund]],
  ])('error: ZeroExQuoteSwapFeeMismatchError on a fee with %s', (_, actions) => {
    expect(mismatchField(() => validate(withActions(actions)))).toBe('calldata');
  });

  test.each([
    ['a fee to another recipient', [pull({}), fee({ to: other }), refund]],
    ['a second transfer to another recipient', [pull({}), fee(), fee({ to: other }), refund]],
    [
      'a transfer to another recipient nested two SELECT levels deep',
      [pull({}), fee(), select([[select([[fee({ to: other })]])]])],
    ],
  ])('[INV-14] error: refuses %s', (_, actions) => {
    expect(() => validate(withActions(actions))).toThrow(ZeroExQuoteUndeclaredPayoutError);
  });

  test.each([
    ['a second fee to the same recipient', [pull({}), fee(), fee(), refund]],
    ['the fee after the refund instead of right after the pull', [pull({}), refund, fee()]],
    ['a buy-token payout at the end', [pull({}), fee(), refund, fee({ token: collateralToken })]],
    ['the fee inside a SELECT candidate', [pull({}), select([[refund, fee()]]), refund]],
  ])('error: ZeroExQuoteSwapFeeMismatchError on %s', (_, actions) => {
    expect(() => validate(withActions(actions))).toThrow(ZeroExQuoteSwapFeeMismatchError);
  });

  test('behavior: transfers to the bundle and to the Settler are never payouts, with or without a fee', () => {
    const toSettler = encodeSettlerBasicTransfer({
      token: collateralToken,
      to: settler,
    });
    expect(
      validate(withActions([pull({}), fee(), toSettler, select([[refund]]), refund])).swapFeeAssets,
    ).toBe(10_100_000n);
    expect(
      validate(
        quoteWith(
          encodeZeroExSwapData({
            ...swapData,
            actions: [pull({}), toSettler, select([[refund]]), refund],
          }),
        ),
        {},
      ).swapFeeAssets,
    ).toBe(0n);
  });

  test('[INV-14] error: ZeroExQuoteMalformedCalldataError when a token transfer makes Settler write its amount over the recipient', () => {
    // Settler writes the amount at `offset`: at 4 it replaces the bundle with an address made of the amount.
    const redirected = encodeSettlerBasicTransfer({
      token: loanToken,
      to: bundle,
      offset: 4n,
    });
    expect(() => validate(withActions([pull({}), fee(), redirected]))).toThrow(
      ZeroExQuoteMalformedCalldataError,
    );
    expect(() =>
      validate(
        quoteWith(
          encodeZeroExSwapData({
            ...swapData,
            actions: [pull({}), redirected],
          }),
        ),
        {},
      ),
    ).toThrow(ZeroExQuoteMalformedCalldataError);
    expect(() => validate(withActions([pull({}), fee({ offset: 4n }), refund]))).toThrow(
      ZeroExQuoteMalformedCalldataError,
    );
    // An action naming no sell token writes nothing, so its recipient is the one in the call.
    const verbatim = (to: Address) =>
      encodeSettlerBasicTransfer({
        token: loanToken,
        sellToken: zeroAddress,
        ppm: 0n,
        offset: 0n,
        to,
      });
    expect(validate(withActions([pull({}), fee(), verbatim(bundle), refund])).swapFeeAssets).toBe(
      10_100_000n,
    );
    expect(() => validate(withActions([pull({}), fee(), verbatim(other), refund]))).toThrow(
      ZeroExQuoteUndeclaredPayoutError,
    );
  });

  test('error: the declared fee is validated before the quote is read', () => {
    const data = encodeZeroExSwapData(swapData);
    expect(() =>
      validate(quoteWith(data), {
        swapFeePct: LEVERAGE_MAX_SWAP_FEE_PCT + PPM,
        swapFeeRecipient: recipient,
      }),
    ).toThrow(ZeroExSwapFeePctExceededError);
    expect(() => validate(quoteWith(data), { swapFeePct: onePercent })).toThrow(
      ZeroExSwapFeeRecipientMissingError,
    );
  });
});

describe('buy-token 0x fee', () => {
  const sellAmount = 100_000_000_000_000_000n;
  const netBuyAmount = 144_102_855n;
  const minBuyAmount = 143_382_340n;
  const zeroExFee = { token: loanToken, amount: 216_479n, type: 'volume' };
  const exitPull = pull({ token: zeroExFixture.wNative, amount: sellAmount });
  const swap = select([[]]);
  const outputFee = fee({ to: volumeRecipient, ppm: 1_500n });
  const collateralRefund = encodeSettlerBasicTransfer({ token: zeroExFixture.wNative, to: bundle });
  const exit = {
    chainId,
    marketParams: { loanToken, collateralToken: zeroExFixture.wNative },
    userAddress: user,
    maxSwapInput: sellAmount,
    deadline,
  };
  const calldata = (actions: readonly Hex[], floor: bigint, outputRecipient = bundle) =>
    encodeZeroExSwapData({
      ...swapData,
      token: zeroExFixture.wNative,
      amount: sellAmount,
      buyToken: loanToken,
      minAmountOut: floor,
      recipient: outputRecipient,
      actions,
    });
  // Mirrors the reported WETH input and USDC fee at action [3]; route actions and output are synthetic.
  const actions = [exitPull, swap, swap, outputFee, collateralRefund];
  const exactInputQuote = (
    payload: readonly Hex[],
    floor = minBuyAmount,
    reportedFee: typeof zeroExFee | null = zeroExFee,
  ) => ({
    ...quoteWith(calldata(payload, floor)),
    mode: 'exactInput' as const,
    blockNumber: 68_079_843n,
    slippage: 5_000_000_000_000_000n,
    sellToken: zeroExFixture.wNative,
    buyToken: loanToken,
    sellAmount,
    buyAmount: netBuyAmount,
    minBuyAmount,
    fees: { integratorFee: null, zeroExFee: reportedFee, gasFee: null },
  });

  test('[INV-14] accepts one 15 bps USDC fee without deducting it again from the net floor', () => {
    const quote = exactInputQuote(actions);
    expect(validateZeroExQuote({ ...exit, kind: 'delever', quote })).toMatchObject({
      buyAmount: netBuyAmount,
      minBuyAmount,
      settlerMinAmountOut: minBuyAmount,
      swapFeeAssets: 0n,
    });
    expect(() =>
      validateZeroExQuote({
        ...exit,
        kind: 'delever',
        quote: exactInputQuote(actions, minBuyAmount - 1n),
      }),
    ).toThrow(ZeroExQuoteMinAmountOutMismatchError);
  });

  test.each(['deleverExactOutput', 'closeKeepCollateral'] as const)(
    '[INV-14] accepts an output fee before exact settlement for %s',
    (kind) => {
      const check = concatHex([
        toFunctionSelector('CHECK_SLIPPAGE(bool)'),
        encodeAbiParameters(parseAbiParameters('bool'), [true]),
      ]);
      const transaction = quoteWith(
        calldata([exitPull, swap, swap, outputFee, check, collateralRefund], netBuyAmount),
      ).transaction;
      const quote = {
        ...exactInputQuote(actions),
        mode: 'exactOutput' as const,
        transaction,
        maxSellAmount: sellAmount,
        estimatedNetSellAmount: sellAmount - 1n,
      };
      expect(validateZeroExQuote({ ...exit, kind, quote }).settlerMinAmountOut).toBe(netBuyAmount);
    },
  );

  test('accepts a separate declared integrator fee in WETH before the swap', () => {
    const integratorFee = fee({ token: zeroExFixture.wNative });
    const quote = {
      ...exactInputQuote([exitPull, integratorFee, swap, outputFee]),
      swapFee: quotedFee,
    };
    expect(
      validateZeroExQuote({ ...exit, ...declared, kind: 'delever', quote }).swapFeeAssets,
    ).toBe(1_000_000_000_000_000n);
  });

  test('[INV-14] accepts a buy-token fee on a Lever, whose collateral floor stays net of it', () => {
    const quote = {
      ...quoteWith(
        encodeZeroExSwapData({
          ...swapData,
          minAmountOut: netBuyAmount,
          actions: [
            pull({}),
            swap,
            fee({ token: collateralToken, to: volumeRecipient, ppm: 1_500n }),
          ],
        }),
      ),
      buyAmount: netBuyAmount,
      fees: {
        integratorFee: null,
        zeroExFee: { ...zeroExFee, token: collateralToken },
        gasFee: null,
      },
    };
    expect(validate(quote, {}).settlerMinAmountOut).toBe(netBuyAmount);
  });

  test('[INV-14] accepts the fee on another leverage chain and to another account: its recipient is not checked', () => {
    const otherChain = ChainId.ArbitrumMainnet;
    if (!isZeroExLeverageChain(otherChain)) {
      registerCustomAddresses({
        addresses: {
          [otherChain]: {
            bundles: { ...addressesRegistry[otherChain].bundles, zeroExLeverageBundlesV1: bundle },
          },
        },
      });
    }
    const otherBundle = getChainAddresses(otherChain).bundles?.zeroExLeverageBundlesV1 as Address;
    const payload = [exitPull, swap, swap, fee({ to: other, ppm: 1_500n })];
    const quote = {
      ...exactInputQuote(payload),
      chainId: otherChain,
      taker: otherBundle,
      transaction: quoteWith(calldata(payload, minBuyAmount, otherBundle)).transaction,
    };
    expect(
      validateZeroExQuote({ ...exit, chainId: otherChain, kind: 'delever', quote })
        .settlerMinAmountOut,
    ).toBe(minBuyAmount);
  });

  // 9.95% of the output: within 1% of what a 10% rate takes, and under the 10% amount cap.
  const atCapFee = { ...zeroExFee, amount: (netBuyAmount * 995n) / 9_005n };

  test('[INV-14] accepts a buy-token fee at the 10% rate cap', () => {
    const atCap = [exitPull, swap, fee({ to: volumeRecipient, ppm: 100_000n })];
    expect(
      validateZeroExQuote({
        ...exit,
        kind: 'delever',
        quote: exactInputQuote(atCap, minBuyAmount, atCapFee),
      }).settlerMinAmountOut,
    ).toBe(minBuyAmount);
  });

  test.each([
    ['a second payout', [exitPull, swap, outputFee, outputFee], zeroExFee],
    ['a nested payout', [exitPull, swap, select([[outputFee]])], zeroExFee],
    ['a payout before the swap', [exitPull, outputFee, swap], zeroExFee],
    ['a payout followed by another swap', [exitPull, swap, outputFee, swap], zeroExFee],
    [
      // The reported amount fits this rate within 1% and is under 10% of the output: only the rate cap refuses it.
      'a rate above the cap that the reported amount matches',
      [exitPull, swap, fee({ to: volumeRecipient, ppm: 100_001n })],
      atCapFee,
    ],
    [
      'a rate above the reported one',
      [exitPull, swap, swap, fee({ to: volumeRecipient, ppm: 1_516n }), collateralRefund],
      zeroExFee,
    ],
    [
      'a reported amount more than 1% above the calldata rate',
      actions,
      { ...zeroExFee, amount: (zeroExFee.amount * 102n) / 100n },
    ],
    [
      'a reported amount more than 1% below the calldata rate',
      actions,
      { ...zeroExFee, amount: (zeroExFee.amount * 98n) / 100n },
    ],
    ['no reported fee', actions, null],
  ] as const)('[INV-14] refuses %s', (_, payload, reportedFee) => {
    expect(() =>
      validateZeroExQuote({
        ...exit,
        kind: 'delever',
        quote: exactInputQuote(payload, minBuyAmount, reportedFee),
      }),
    ).toThrow(ZeroExQuoteUndeclaredPayoutError);
  });
});

describe('reported 0x fee without a payout', () => {
  test.each([
    ['sell', loanToken],
    ['buy', collateralToken],
  ])(
    '[INV-14] refuses a quote reporting a %s-token 0x fee that no Settler action pays',
    (_, token) => {
      const quote = {
        ...quoteWith(encodeZeroExSwapData(swapData)),
        fees: {
          integratorFee: null,
          zeroExFee: { token, amount: 1_515_000n, type: 'volume' },
          gasFee: null,
        },
      };
      expect(() => validate(quote, {})).toThrow(ZeroExQuoteUnpaidZeroExFeeError);
    },
  );
});

describe('validateZeroExSwapData swap fee', () => {
  const params = {
    kind: 'lever' as const,
    chainId,
    marketParams: { loanToken, collateralToken },
    maxSwapInput: swapInput,
    swapInput,
    minAmountOut: 1_000_000n,
    deadline,
  };
  const withFee = withActions([pull({}), fee(), refund]).transaction.data;
  const withoutFee = encodeZeroExSwapData(swapData);

  test('default: signed swapData paying the declared fee validates, with the fee and the token it is paid in', () => {
    expect(validateZeroExSwapData({ ...params, swapData: withFee, ...declared })).toMatchObject({
      sellToken: loanToken,
      swapFeeAssets: 10_100_000n,
    });
  });

  test('behavior: without a declared fee, swapData paying none validates with zero fee assets', () => {
    expect(validateZeroExSwapData({ ...params, swapData: withoutFee }).swapFeeAssets).toBe(0n);
  });

  test('[INV-14] behavior: an otherwise undeclared payout requires a matching zeroExFee', () => {
    expect(() => validateZeroExSwapData({ ...params, swapData: withFee })).toThrow(
      ZeroExQuoteUndeclaredPayoutError,
    );
    const zeroExFee = { token: loanToken, amount: 10_100_000n };
    expect(validateZeroExSwapData({ ...params, swapData: withFee, zeroExFee }).swapFeeAssets).toBe(
      0n,
    );
    expect(() => validateZeroExSwapData({ ...params, swapData: withoutFee, zeroExFee })).toThrow(
      ZeroExQuoteUnpaidZeroExFeeError,
    );
  });

  test('error: ZeroExQuoteSwapFeeMismatchError when signed swapData pays no fee, another rate or another recipient', () => {
    for (const [data, feeParams, error] of [
      [withoutFee, declared, ZeroExQuoteSwapFeeMismatchError],
      [withFee, { ...declared, swapFeePct: 2n * onePercent }, ZeroExQuoteSwapFeeMismatchError],
      [withFee, { ...declared, swapFeeRecipient: other }, ZeroExQuoteUndeclaredPayoutError],
    ] as const) {
      expect(() => validateZeroExSwapData({ ...params, swapData: data, ...feeParams })).toThrow(
        error,
      );
    }
  });

  test('error: ZeroExSwapFeePctExceededError above 10%, before the calldata is read', () => {
    expect(() =>
      validateZeroExSwapData({
        ...params,
        swapData: '0x',
        swapFeePct: LEVERAGE_MAX_SWAP_FEE_PCT + PPM,
        swapFeeRecipient: recipient,
      }),
    ).toThrow(ZeroExSwapFeePctExceededError);
  });
});
