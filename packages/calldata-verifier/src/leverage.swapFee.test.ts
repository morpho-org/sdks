import { zeroExLeverageBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { type Address, decodeFunctionData, encodeFunctionData, type Hex } from 'viem';
import { describe, expect, test } from 'vitest';

import type { CalldataCall, CalldataIntent } from './types.js';

import { CalldataFeeError, verifyCalldata } from './index.js';
import {
  btcMarket,
  bundle,
  cbBtc,
  chainId,
  closeCall,
  deadline,
  deleverCall,
  deleverExactOutputCall,
  encodeSwapData,
  leverCall,
  pullAction,
  type SwapFee,
  transferAction,
  usdc,
  user,
} from './test/leverage.fixtures.js';

const recipient: Address = '0x3333333333333333333333333333333333333333';
const other: Address = '0x4444444444444444444444444444444444444444';
const onePercent: SwapFee = { pct: 10n ** 16n, recipient };

const base = {
  chain_id: chainId,
  account: user,
  market: btcMarket.id,
  max_fee_bps: 0,
  deadline: deadline.toString(),
} as const;
const leverIntent = {
  ...base,
  action: 'blue.lever',
  collateral_assets: '10000000',
  loan_assets: '5000000',
  min_collateral_to_buy: '1000000',
  max_borrow_assets: '1000000000',
} as const satisfies CalldataIntent;
const leverFee = {
  ppm: 10_000,
  recipient,
  token: usdc,
  // 1% of the 1,005 USDC the Lever lets the swap pull.
  assets: '10050000',
} as const;

/** Signed `maxLtv` of an SDK-built Delever, which the intent must repeat. */
const maxLtv = (call: CalldataCall) =>
  (
    decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: call.data }).args[4] as bigint
  ).toString();

/** Each flow built by the SDK with a 1% fee and without, the intent that matches it, and the fee it pays. */
const flows = [
  {
    name: 'Lever',
    call: leverCall,
    intent: leverIntent,
    fee: leverFee,
  },
  {
    name: 'exact-input Delever',
    call: (swapFee?: SwapFee) => deleverCall({ swapFee }),
    intent: {
      ...base,
      action: 'blue.delever',
      max_collateral_to_sell: '10000000',
      min_repay_assets: '9950000000',
      max_ltv: maxLtv(deleverCall()),
    },
    fee: { ppm: 10_000, recipient, token: cbBtc, assets: '100000' },
  },
  {
    name: 'exact-output Delever',
    call: deleverExactOutputCall,
    intent: {
      ...base,
      action: 'blue.delever',
      max_collateral_to_sell: '10050000',
      min_repay_assets: '10000000000',
      max_ltv: maxLtv(deleverExactOutputCall()),
    },
    fee: { ppm: 10_000, recipient, token: cbBtc, assets: '100500' },
  },
  {
    name: 'Close',
    call: closeCall,
    intent: {
      ...base,
      action: 'blue.close',
      max_collateral_in: '51000000',
      min_loan_out: '50000000001',
    },
    fee: { ppm: 10_000, recipient, token: cbBtc, assets: '510000' },
  },
] as const satisfies readonly {
  name: string;
  call: (swapFee?: SwapFee) => CalldataCall;
  intent: CalldataIntent;
  fee: NonNullable<
    CalldataIntent extends infer I ? (I extends { swap_fee?: infer F } ? F : never) : never
  >;
}[];

const error = (field: string) => expect.objectContaining({ constructor: CalldataFeeError, field });

/** Replaces the Lever's `swapData`, its sixth argument. */
function withLeverSwap(call: CalldataCall, swapData: Hex): CalldataCall {
  const { args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data: call.data,
  });
  const next = [...(args as readonly unknown[])];
  next[5] = swapData;
  return {
    ...call,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Lever',
      args: next as never,
    }),
  };
}

const leverSwap = (actions: readonly Hex[]) =>
  encodeSwapData({
    token: usdc,
    amount: 1_005_000_000n,
    buyToken: cbBtc,
    minAmountOut: 1_000_000n,
    actions,
  });
const pull = pullAction({ token: usdc, amount: 1_005_000_000n });
const feeTo = (to: Address, ppm = 10_000n) => transferAction({ token: usdc, to, ppm });
const refund = transferAction({ token: usdc, to: bundle });

describe.each(flows)('leverage swap fee: $name', ({ call, intent, fee }) => {
  test('default: accepts the SDK-built call with the fee the intent names', () => {
    expect(verifyCalldata({ ...intent, swap_fee: fee }, [call(onePercent)])).toHaveLength(1);
  });

  test('behavior: still accepts the SDK-built call without a fee', () => {
    expect(verifyCalldata(intent, [call()])).toHaveLength(1);
  });

  test('[INV-14] error: refuses a call paying a third party the intent does not name', () => {
    expect(() => verifyCalldata(intent, [call(onePercent)])).toThrow(error('swap_data.payout'));
  });

  test('error: CalldataFeeError when the intent names a fee the call does not pay', () => {
    expect(() => verifyCalldata({ ...intent, swap_fee: fee }, [call()])).toThrow(error('swap_fee'));
  });

  test("error: CalldataFeeError when the call pays another recipient than the intent's", () => {
    expect(() =>
      verifyCalldata({ ...intent, swap_fee: fee }, [call({ ...onePercent, recipient: other })]),
    ).toThrow(error('swap_data.payout'));
  });

  test("error: CalldataFeeError when the call pays another rate than the intent's", () => {
    expect(() =>
      verifyCalldata({ ...intent, swap_fee: fee }, [
        call({ ...onePercent, pct: 2n * onePercent.pct }),
      ]),
    ).toThrow(error('swap_fee'));
  });

  test("error: CalldataFeeError when the intent's amount or token is not the fee the call pays", () => {
    const signed = [call(onePercent)];
    for (const assets of [
      (BigInt(fee.assets) + 1n).toString(),
      (BigInt(fee.assets) - 1n).toString(),
    ]) {
      expect(() => verifyCalldata({ ...intent, swap_fee: { ...fee, assets } }, signed)).toThrow(
        error('swap_fee.assets'),
      );
    }
    expect(() =>
      verifyCalldata(
        {
          ...intent,
          swap_fee: { ...fee, token: fee.token === usdc ? cbBtc : usdc },
        },
        signed,
      ),
    ).toThrow(error('swap_fee.token'));
  });
});

describe('leverage swap fee cap and shape', () => {
  test('behavior: accepts the largest fee, 10% of the swap input', () => {
    const tenPercent = { pct: 10n ** 17n, recipient };
    expect(
      verifyCalldata(
        {
          ...leverIntent,
          swap_fee: { ...leverFee, ppm: 100_000, assets: '100500000' },
        },
        [leverCall(tenPercent)],
      ),
    ).toHaveLength(1);
  });

  test.each([100_001, 0, -1, 0.5, Number.NaN])(
    'error: CalldataFeeError on a rate of %s parts per million',
    (ppm) => {
      expect(() =>
        verifyCalldata({ ...leverIntent, swap_fee: { ...leverFee, ppm } }, [leverCall(onePercent)]),
      ).toThrow(error('swap_fee.ppm'));
    },
  );

  test('behavior: a `null` fee reads as no fee', () => {
    expect(verifyCalldata({ ...leverIntent, swap_fee: null }, [leverCall()])).toHaveLength(1);
    expect(() =>
      verifyCalldata({ ...leverIntent, swap_fee: null }, [leverCall(onePercent)]),
    ).toThrow(error('swap_data.payout'));
  });

  test.each([
    ['swap_fee', '1%'],
    ['swap_fee', [leverFee]],
    ['swap_fee.assets', { ...leverFee, assets: 1005 }],
    ['swap_fee.assets', { ...leverFee, assets: '-1' }],
    ['swap_fee.assets', { ...leverFee, assets: '0x10' }],
    ['swap_fee.assets', { ...leverFee, assets: null }],
    ['swap_fee.recipient', { ...leverFee, recipient: null }],
    ['swap_fee.recipient', { ...leverFee, recipient: '0x33' }],
    ['swap_fee.token', { ...leverFee, token: 1 }],
  ])('error: CalldataFeeError on %s for the malformed fee %j', (field, fee) => {
    expect(() =>
      verifyCalldata({ ...leverIntent, swap_fee: fee as never }, [leverCall(onePercent)]),
    ).toThrow(error(field));
  });

  test('error: CalldataFeeError when the calldata pays more than 10%, whatever the intent names', () => {
    const signed = withLeverSwap(
      leverCall(),
      leverSwap([pull, feeTo(recipient, 100_001n), refund]),
    );
    expect(() =>
      verifyCalldata({ ...leverIntent, swap_fee: { ...leverFee, ppm: 100_000 } }, [signed]),
    ).toThrow(error('swap_fee'));
  });

  test('error: CalldataFeeError on a fee paid to the zero address', () => {
    expect(() =>
      verifyCalldata(
        {
          ...leverIntent,
          swap_fee: {
            ...leverFee,
            recipient: '0x0000000000000000000000000000000000000000',
          },
        },
        [leverCall(onePercent)],
      ),
    ).toThrow(error('swap_fee.recipient'));
  });

  test('error: CalldataFeeError on a fee paid to the leverage bundle, whose transfers read as refunds', () => {
    expect(() =>
      verifyCalldata({ ...leverIntent, swap_fee: { ...leverFee, recipient: bundle } }, [
        leverCall(onePercent),
      ]),
    ).toThrow(error('swap_fee.recipient'));
  });

  test.each([
    [
      'a second transfer to another recipient after the declared fee',
      [pull, feeTo(recipient), feeTo(other), refund],
    ],
    [
      'a buy-token transfer to a third party',
      [pull, feeTo(recipient), transferAction({ token: cbBtc, to: other }), refund],
    ],
    [
      'a refund paid to a third party',
      [pull, feeTo(recipient), transferAction({ token: usdc, to: other })],
    ],
  ])('[INV-14] error: refuses %s', (_, actions) => {
    expect(() =>
      verifyCalldata({ ...leverIntent, swap_fee: leverFee }, [
        withLeverSwap(leverCall(), leverSwap(actions)),
      ]),
    ).toThrow(error('swap_data.payout'));
  });

  test('error: CalldataFeeError on a second fee to the same recipient', () => {
    expect(() =>
      verifyCalldata({ ...leverIntent, swap_fee: leverFee }, [
        withLeverSwap(leverCall(), leverSwap([pull, feeTo(recipient), feeTo(recipient), refund])),
      ]),
    ).toThrow(error('swap_fee'));
  });

  test('error: CalldataFeeError when the fee is not right after a pull of the whole swap input', () => {
    for (const actions of [
      [pull, refund, feeTo(recipient)],
      [pullAction({ token: usdc, amount: 1_004_999_999n }), feeTo(recipient), refund],
    ]) {
      expect(() =>
        verifyCalldata({ ...leverIntent, swap_fee: leverFee }, [
          withLeverSwap(leverCall(), leverSwap(actions)),
        ]),
      ).toThrow(CalldataFeeError);
    }
  });

  test('behavior: a refused fee keeps the morpho-sdk error as its cause', () => {
    expect(() => verifyCalldata({ ...leverIntent, swap_fee: leverFee }, [leverCall()])).toThrow(
      expect.objectContaining({
        cause: expect.objectContaining({
          name: 'ZeroExQuoteSwapFeeMismatchError',
        }),
      }),
    );
  });
});

describe('leverage 0x fee', () => {
  // Account 0x's own fee is paid to in morpho-sdk's recorded Ethereum and Base quotes; the check does not bind it.
  const zeroExFeeRecipient = '0xaD01C20d5886137e056775af56915de824c8fCe5';
  const payout = feeTo(zeroExFeeRecipient, 1_500n);
  const zeroExFee = { token: usdc, amount: '1507500' };

  test.each([false, true])(
    '[INV-14] behavior: verifies a matching 0x fee (integrator fee: %s)',
    (integrator) => {
      const actions = integrator
        ? [pull, feeTo(recipient), payout, refund]
        : [pull, payout, refund];
      const call = withLeverSwap(leverCall(), leverSwap(actions));
      const intent = integrator ? { ...leverIntent, swap_fee: leverFee } : leverIntent;
      expect(verifyCalldata({ ...intent, zero_ex_fee: zeroExFee }, [call])).toHaveLength(1);
      expect(() => verifyCalldata(intent, [call])).toThrow(error('swap_data.payout'));
      expect(() =>
        verifyCalldata({ ...intent, zero_ex_fee: { ...zeroExFee, amount: '1507502' } }, [call]),
      ).toThrow(error('swap_data.payout'));
      const unpaid = withLeverSwap(
        leverCall(),
        leverSwap(actions.filter((action) => action !== payout)),
      );
      expect(() => verifyCalldata({ ...intent, zero_ex_fee: zeroExFee }, [unpaid])).toThrow(
        error('zero_ex_fee'),
      );
      const toOther = withLeverSwap(
        leverCall(),
        leverSwap(actions.map((action) => (action === payout ? feeTo(other, 1_500n) : action))),
      );
      // The 0x fee's recipient is not checked.
      expect(verifyCalldata({ ...intent, zero_ex_fee: zeroExFee }, [toOther])).toHaveLength(1);
    },
  );

  test.each([
    ['zero_ex_fee', []],
    ['zero_ex_fee.token', { ...zeroExFee, token: '0x' }],
    ['zero_ex_fee.amount', { ...zeroExFee, amount: '0x1' }],
  ])('error: refuses a malformed intent field %s', (field, fee) => {
    expect(() =>
      verifyCalldata({ ...leverIntent, zero_ex_fee: fee as never }, [leverCall()]),
    ).toThrow(error(field));
  });

  test('[INV-14] verifies a Delever buy-token fee against the independently approved quote', () => {
    const original = deleverCall();
    const { args } = decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: original.data,
    });
    const [market, sell, floor, , ltv, expiration] = args as readonly [
      typeof btcMarket,
      bigint,
      bigint,
      Hex,
      bigint,
      bigint,
    ];
    const buyTokenFee = (to: Address) => {
      const swapData = encodeSwapData({
        token: cbBtc,
        amount: sell,
        buyToken: usdc,
        minAmountOut: floor,
        actions: [
          pullAction({ token: cbBtc, amount: sell }),
          transferAction({ token: cbBtc, to: bundle }),
          transferAction({ token: usdc, to, ppm: 1_500n }),
        ],
      });
      return {
        ...original,
        data: encodeFunctionData({
          abi: zeroExLeverageBundlesV1Abi,
          functionName: 'zeroExLeverageBundlesV1Delever',
          args: [market, sell, floor, swapData, ltv, expiration],
        }),
      };
    };
    const call = buyTokenFee(zeroExFeeRecipient);
    const { intent } = flows[1];
    const approvedFee = { token: usdc, amount: '15022533', buy_amount: '10000000000' };
    expect(verifyCalldata({ ...intent, zero_ex_fee: approvedFee }, [call])).toHaveLength(1);
    expect(() => verifyCalldata(intent, [call])).toThrow(error('swap_data.payout'));
    expect(
      verifyCalldata({ ...intent, zero_ex_fee: approvedFee }, [buyTokenFee(other)]),
    ).toHaveLength(1);
    expect(() =>
      verifyCalldata({ ...intent, zero_ex_fee: { ...approvedFee, buy_amount: '0x1' } }, [call]),
    ).toThrow(error('zero_ex_fee.buy_amount'));
    // Without the approved buy amount the fee would be measured against the lower signed floor: refused.
    expect(() =>
      verifyCalldata({ ...intent, zero_ex_fee: { token: usdc, amount: approvedFee.amount } }, [
        call,
      ]),
    ).toThrow(error('zero_ex_fee.buy_amount'));
    // A zero fee reports no payout: it needs no buy amount and authorizes none.
    const zeroFee = { token: usdc, amount: '0' };
    expect(verifyCalldata({ ...intent, zero_ex_fee: zeroFee }, [flows[1].call()])).toHaveLength(1);
    expect(() => verifyCalldata({ ...intent, zero_ex_fee: zeroFee }, [call])).toThrow(
      error('swap_data.payout'),
    );
  });
});
