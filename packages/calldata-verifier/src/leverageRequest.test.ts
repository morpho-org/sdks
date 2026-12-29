import {
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
  zeroExSettlerAbi,
} from '@morpho-org/morpho-sdk/abis';
import { readFileSync } from 'node:fs';
import {
  type Address,
  decodeFunctionData,
  encodeFunctionData,
  type Hex,
  hexToBigInt,
  maxUint256,
  sliceHex,
} from 'viem';
import { describe, expect, test } from 'vitest';

import type { CalldataCall, CalldataIntent } from './types.js';

import {
  CalldataAmountError,
  CalldataCallError,
  CalldataFeeError,
  CalldataTargetError,
  verifyActionResponse,
  verifyCalldata,
} from './index.js';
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
  nativeLeverCall,
  pullAction,
  transferAction,
  usdc,
  user,
  wethMarket,
  wNative,
} from './test/leverage.fixtures.js';
import { signedAction } from './test/signedAction.js';

const other = '0x0000000000000000000000000000000000000Bad' as Address;
const assets = (value: string) => ({ unit: 'assets', value }) as const;
const base = { chain_id: chainId, account: user, market: btcMarket.id, max_fee_bps: 0 } as const;
const terms = { max_deadline: deadline.toString(), max_zero_ex_fee_bps: 0 } as const;

const lever = {
  ...base,
  action: 'blue.lever',
  collateral_to_buy: assets('1000000'),
  collateral_assets: assets('10000000'),
  loan_assets: assets('5000000'),
  limits: { ...terms, max_borrow_assets: '1000000000' },
} as const satisfies CalldataIntent;
const nativeLever = {
  ...base,
  action: 'blue.lever',
  market: wethMarket.id,
  collateral_to_buy: assets((10n ** 17n).toString()),
  collateral_assets: assets((10n ** 18n).toString()),
  funding: { type: 'native', max_native_assets: (6n * 10n ** 17n).toString() },
  limits: { ...terms, max_borrow_assets: '301500000' },
} as const satisfies CalldataIntent;
const delever = {
  ...base,
  action: 'blue.delever',
  collateral_to_sell: assets('10000000'),
  limits: { ...terms, min_repay_assets: '9950000000', max_ltv: '449494949494949495' },
} as const satisfies CalldataIntent;
const deleverExactOutput = {
  ...base,
  action: 'blue.delever',
  loan_assets_to_repay: assets('10000000000'),
  limits: { ...terms, max_collateral_to_sell: '10050000', max_ltv: '500000000000000000' },
} as const satisfies CalldataIntent;
const close = {
  ...base,
  action: 'blue.close',
  limits: { ...terms, max_collateral_in: '51000000', min_loan_out: '50000000000' },
} as const satisfies CalldataIntent;

const error = (errorClass: unknown, field: string) =>
  expect.objectContaining({ constructor: errorClass, field });

/** Re-encodes a leverage call with some arguments replaced, by index. */
function withArgs(call: CalldataCall, overrides: Record<number, unknown>): CalldataCall {
  const { functionName, args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data: call.data,
  });
  return {
    ...call,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName,
      args: (args as readonly unknown[]).map((arg, index) => overrides[index] ?? arg),
    } as never),
  };
}

const flows = [
  { name: 'Lever', intent: lever, call: leverCall },
  { name: 'native Lever', intent: nativeLever, call: nativeLeverCall },
  { name: 'exact-input Delever', intent: delever, call: deleverCall },
  { name: 'exact-output Delever', intent: deleverExactOutput, call: deleverExactOutputCall },
  { name: 'Close', intent: close, call: closeCall },
] as const;

test.each(flows)('default: accepts an SDK-built $name at its limits', ({ intent, call }) => {
  expect(verifyCalldata(intent, [call()])).toHaveLength(1);
});

test.each([
  [
    'every limit is looser',
    {
      ...lever,
      limits: { ...lever.limits, max_deadline: '9999999999', max_borrow_assets: '2000000000' },
    },
    leverCall,
  ],
  [
    'the request carries terms the limits replace',
    { ...lever, slippage_bps: 50, tx_origin: other, swap_fee: null },
    leverCall,
  ],
] as const)('behavior: accepts a call when %s', (_, intent, call) => {
  expect(verifyCalldata(intent, [call()])).toHaveLength(1);
});

test.each([
  [
    'Lever buys less',
    { ...lever, collateral_to_buy: assets('1000001') },
    leverCall,
    'collateral_to_buy',
  ],
  [
    'Lever buys more',
    { ...lever, collateral_to_buy: assets('999999') },
    leverCall,
    'collateral_to_buy',
  ],
  [
    'Lever pulls another collateral amount',
    { ...lever, collateral_assets: assets('9999999') },
    leverCall,
    'collateral_assets',
  ],
  [
    'Lever pulls collateral nobody asked for',
    { ...lever, collateral_assets: undefined },
    leverCall,
    'collateral_assets.unit',
  ],
  [
    'Lever pulls another loan amount',
    { ...lever, loan_assets: assets('4999999') },
    leverCall,
    'loan_assets',
  ],
  [
    'Lever pulls loan token nobody asked for',
    { ...lever, loan_assets: undefined },
    leverCall,
    'loan_assets.unit',
  ],
  [
    'Delever sells more',
    { ...delever, collateral_to_sell: assets('9999999') },
    deleverCall,
    'collateral_to_sell',
  ],
  [
    'Delever sells less',
    { ...delever, collateral_to_sell: assets('10000001') },
    deleverCall,
    'collateral_to_sell',
  ],
  [
    'Delever repays another amount',
    { ...deleverExactOutput, loan_assets_to_repay: assets('10000000001') },
    deleverExactOutputCall,
    'loan_assets_to_repay',
  ],
  [
    'Delever request names both amounts',
    { ...delever, loan_assets_to_repay: assets('9950000000') },
    deleverCall,
    'amount',
  ],
  [
    'Delever request names no amount',
    { ...delever, collateral_to_sell: undefined },
    deleverCall,
    'amount',
  ],
  [
    'requested amount is zero',
    { ...lever, collateral_to_buy: assets('0') },
    leverCall,
    'collateral_to_buy',
  ],
  [
    'requested amount is in shares',
    { ...lever, collateral_to_buy: { unit: 'shares', value: '1000000' } },
    leverCall,
    'collateral_to_buy.unit',
  ],
] as const)('error: CalldataAmountError when a %s', (_, intent, call, field) => {
  expect(() => verifyCalldata(intent as unknown as CalldataIntent, [call()])).toThrow(
    error(CalldataAmountError, field),
  );
});

describe('limits', () => {
  test.each([
    ['max_borrow_assets', lever, leverCall, '999999999'],
    ['min_repay_assets', delever, deleverCall, '9950000001'],
    ['max_ltv', delever, deleverCall, '449494949494949494'],
    ['max_collateral_to_sell', deleverExactOutput, deleverExactOutputCall, '10049999'],
    ['max_collateral_in', close, closeCall, '50999999'],
    ['min_loan_out', close, closeCall, '50000000002'],
  ] as const)(
    'error: CalldataAmountError when %s is passed or unusable',
    (field, intent, call, value) => {
      for (const limit of [value, maxUint256.toString(), '', '0x1', undefined]) {
        const limited = { ...intent, limits: { ...intent.limits, [field]: limit } };
        expect(() => verifyCalldata(limited as unknown as CalldataIntent, [call()])).toThrow(
          error(CalldataAmountError, `limits.${field}`),
        );
      }
    },
  );

  test('error: refuses a deadline after the limit and an unusable limit', () => {
    const limited = (max_deadline: string | undefined) =>
      ({ ...close, limits: { ...close.limits, max_deadline } }) as unknown as CalldataIntent;
    expect(() => verifyCalldata(limited((deadline - 1n).toString()), [closeCall()])).toThrow(
      error(CalldataCallError, 'limits.max_deadline'),
    );
    for (const limit of ['0', maxUint256.toString(), undefined]) {
      expect(() => verifyCalldata(limited(limit), [closeCall()])).toThrow(
        error(CalldataAmountError, 'limits.max_deadline'),
      );
    }
  });

  test('error: refuses a null limits object', () => {
    expect(() =>
      verifyCalldata({ ...close, limits: null } as unknown as CalldataIntent, [closeCall()]),
    ).toThrow(error(CalldataCallError, 'limits'));
  });
});

describe('what the limits do not name', () => {
  test.each(flows)(
    'error: refuses a $name on another market or entry point',
    ({ intent, call }) => {
      const market = `0x${'11'.repeat(32)}` as const;
      expect(() => verifyCalldata({ ...intent, market }, [call()])).toThrow(
        error(CalldataTargetError, 'market'),
      );
      const wrong = intent.action === 'blue.close' ? leverCall() : closeCall();
      expect(() => verifyCalldata(intent, [wrong])).toThrow(error(CalldataCallError, 'function'));
    },
  );

  test('error: refuses an unlimited Lever LTV, an uncounted penalty and an unrequested native value', () => {
    expect(() => verifyCalldata(lever, [withArgs(leverCall(), { 6: maxUint256 })])).toThrow(
      CalldataAmountError,
    );
    expect(() => verifyCalldata(lever, [withArgs(leverCall(), { 8: 1n })])).toThrow(
      error(CalldataAmountError, 'penalty_assets'),
    );
    expect(() =>
      verifyCalldata({ ...nativeLever, funding: undefined }, [nativeLeverCall()]),
    ).toThrow();
  });

  test('error: refuses a swap sent elsewhere or selling another amount', () => {
    const swap = (overrides: Partial<Parameters<typeof encodeSwapData>[0]>) =>
      withArgs(closeCall(), {
        3: encodeSwapData({
          token: cbBtc,
          amount: 51_000_000n,
          buyToken: usdc,
          minAmountOut: 50_000_000_001n,
          ...overrides,
        }),
      });
    expect(verifyCalldata(close, [swap({})])).toHaveLength(1);
    expect(() => verifyCalldata(close, [swap({ recipient: other })])).toThrow();
    expect(() => verifyCalldata(close, [swap({ amount: 51_000_001n })])).toThrow(
      error(CalldataAmountError, 'swap_data.amount'),
    );
    expect(() => verifyCalldata(close, [swap({ buyToken: wNative })])).toThrow(
      error(CalldataTargetError, 'swap_data'),
    );
    expect(() => verifyCalldata(close, [swap({ minAmountOut: 1n })])).toThrow(
      error(CalldataAmountError, 'swap_data.min_amount_out'),
    );
  });
});

describe('swap_fee', () => {
  const recipient = '0x00000000000000000000000000000000000000fe' as Address;
  const fee = { pct: 10n ** 16n, recipient };
  test.each([
    { intent: lever, call: leverCall },
    { intent: deleverExactOutput, call: deleverExactOutputCall },
    { intent: close, call: closeCall },
  ] as const)('behavior: $intent.action pays exactly the requested fee', ({ intent, call }) => {
    const swap_fee = { bps: 100, recipient };
    expect(verifyCalldata({ ...intent, swap_fee }, [call(fee)])).toHaveLength(1);
    expect(() => verifyCalldata(intent, [call(fee)])).toThrow(
      error(CalldataFeeError, 'swap_data.payout'),
    );
    for (const wrong of [
      { bps: 99, recipient },
      { bps: 101, recipient },
      { bps: 100, recipient: other },
    ]) {
      expect(() => verifyCalldata({ ...intent, swap_fee: wrong }, [call(fee)])).toThrow(
        CalldataFeeError,
      );
    }
    expect(() => verifyCalldata({ ...intent, swap_fee }, [call()])).toThrow(CalldataFeeError);
  });

  test('error: CalldataFeeError on a rate outside 1 to 1,000 basis points or a bad recipient', () => {
    for (const bps of [0, -1, 1_001]) {
      expect(() =>
        verifyCalldata({ ...lever, swap_fee: { bps, recipient } }, [leverCall()]),
      ).toThrow(error(CalldataFeeError, 'swap_fee.bps'));
    }
    expect(() =>
      verifyCalldata({ ...lever, swap_fee: { bps: 100, recipient: '0x' } }, [leverCall(fee)]),
    ).toThrow(error(CalldataFeeError, 'swap_fee.recipient'));
  });
});

describe('0x fee of a signed response', () => {
  const now = Number(deadline) - 60;
  const zeroEx = '0xaD01C20d5886137e056775af56915de824c8fCe5' as Address;
  const respond = (
    intent: CalldataIntent,
    { call, estimated_swap }: { call: CalldataCall; estimated_swap?: unknown },
  ) =>
    verifyActionResponse(
      signedAction(
        {
          action_id: 'act_1',
          action: intent.action,
          chain_id: chainId,
          account: user,
          status: 'prepared',
          simulation: { status: 'success' },
          expires_at: Number(deadline),
          calls: [call],
          estimated_swap,
        },
        { intent, path: '/v0/actions/test', now },
      ),
    );
  /** The Lever fixture paying 15 bps of its input to 0x. */
  const paying = (ppm: bigint) =>
    withArgs(leverCall(), {
      5: encodeSwapData({
        token: usdc,
        amount: 1_005_000_000n,
        buyToken: cbBtc,
        minAmountOut: 1_000_000n,
        actions: [
          pullAction({ token: usdc, amount: 1_005_000_000n }),
          transferAction({ token: usdc, to: zeroEx, ppm }),
          transferAction({ token: usdc, to: bundle }),
        ],
      }),
    });
  const report = (amount: string, token: Address = usdc, buy_assets = '1000000') => ({
    buy_assets,
    fees: [{ kind: 'swap_provider', token_address: token, amount }],
  });
  const capped = (bps: unknown) =>
    ({
      ...lever,
      limits: { ...lever.limits, max_zero_ex_fee_bps: bps },
    }) as unknown as CalldataIntent;

  test('behavior: accepts a reported fee within the cap that the swap pays', () => {
    const accepted = respond(capped(15), {
      call: paying(1_500n),
      estimated_swap: report('1507500'),
    });
    expect(accepted.decision).toBe('approved');
    expect(respond(lever, { call: leverCall() }).decision).toBe('approved');
    expect(respond(lever, { call: leverCall(), estimated_swap: report('0') }).decision).toBe(
      'approved',
    );
  });

  test('error: refuses a fee above the cap, unreported, understated or unpaid', () => {
    const rejected = (bps: unknown, call: CalldataCall, estimated_swap?: unknown) =>
      expect(() => respond(capped(bps), { call, estimated_swap }));
    rejected(14, paying(1_500n), report('1507500')).toThrow(
      error(CalldataFeeError, 'limits.max_zero_ex_fee_bps'),
    );
    rejected(0, paying(1n), report('1005')).toThrow(
      error(CalldataFeeError, 'limits.max_zero_ex_fee_bps'),
    );
    // One part per million above 15 basis points, reported as such.
    rejected(15, paying(1_501n), report('1508505')).toThrow(
      error(CalldataFeeError, 'limits.max_zero_ex_fee_bps'),
    );
    rejected(15, paying(1_500n)).toThrow(error(CalldataFeeError, 'swap_data.payout'));
    rejected(15, paying(100_000n), report('1507500')).toThrow(
      error(CalldataFeeError, 'swap_data.payout'),
    );
    rejected(15, leverCall(), report('1507500')).toThrow(error(CalldataFeeError, 'zero_ex_fee'));
    for (const bps of [undefined, -1, 1_001]) {
      rejected(bps, leverCall()).toThrow(error(CalldataFeeError, 'limits.max_zero_ex_fee_bps'));
    }
  });

  test('error: refuses a signature request: the leverage bundle takes none', () => {
    const data = {
      action_id: 'act_1',
      action: lever.action,
      chain_id: chainId,
      account: user,
      status: 'signature_required',
      expires_at: Number(deadline),
      continuation: 'next',
      signatures: [
        {
          id: 'signature_0',
          kind: 'permit',
          typed_data: {
            domain: { name: 'USD Coin', version: '2', chainId, verifyingContract: usdc },
            types: {
              Permit: [
                { name: 'owner', type: 'address' },
                { name: 'spender', type: 'address' },
                { name: 'value', type: 'uint256' },
                { name: 'nonce', type: 'uint256' },
                { name: 'deadline', type: 'uint256' },
              ],
            },
            primaryType: 'Permit',
            message: {
              owner: user,
              spender: bundle,
              value: '5000000',
              nonce: '0',
              deadline: deadline.toString(),
            },
          },
        },
      ],
    };
    expect(() =>
      verifyActionResponse(signedAction(data, { intent: lever, path: '/v0/actions/test', now })),
    ).toThrow(error(CalldataCallError, 'signatures'));
  });

  test('error: refuses a malformed fee report', () => {
    const [fee] = report('1507500').fees;
    for (const fees of [null, {}, [null], [fee, fee], [{ ...fee, token_address: '0x' }]]) {
      expect(() =>
        respond(capped(15), {
          call: paying(1_500n),
          estimated_swap: { buy_assets: '1000000', fees },
        }),
      ).toThrow(error(CalldataFeeError, 'zero_ex_fee'));
    }
    expect(() =>
      respond(capped(15), { call: paying(1_500n), estimated_swap: report('-1') }),
    ).toThrow(error(CalldataAmountError, 'zero_ex_fee.amount'));
    expect(() =>
      respond(capped(15), { call: paying(1_500n), estimated_swap: report('1507500', usdc, 'x') }),
    ).toThrow(error(CalldataAmountError, 'zero_ex_fee.buy_amount'));
  });

  test('behavior: a recorded buy-token fee of 15 basis points fits a cap of 15', () => {
    const { response } = JSON.parse(
      readFileSync(
        new URL(
          '../../morpho-sdk/test/fixtures/zeroExSwapFeeQuotes/zx-b-cbbtc-usdc-delever-in.json',
          import.meta.url,
        ),
        'utf8',
      ).replaceAll('1111111111111111111111111111111111111111', bundle.slice(2).toLowerCase()),
    ) as {
      readonly response: {
        readonly sellAmount: string;
        readonly buyAmount: string;
        readonly minBuyAmount: string;
        readonly fees: { readonly zeroExFee: { readonly amount: string } };
        readonly transaction: { readonly data: Hex };
      };
    };
    const { sellAmount, buyAmount, minBuyAmount, fees, transaction } = response;
    const settlerData = decodeFunctionData({
      abi: zeroExAllowanceHolderAbi,
      data: transaction.data,
    }).args[4];
    const [first] = decodeFunctionData({ abi: zeroExSettlerAbi, data: settlerData }).args[1];
    const recordedDeadline = hexToBigInt(sliceHex(first as Hex, 4 + 4 * 32, 4 + 5 * 32));
    const call = withArgs(deleverCall(), {
      1: BigInt(sellAmount),
      2: BigInt(minBuyAmount),
      3: transaction.data,
      5: recordedDeadline,
    });
    const intent = (max_zero_ex_fee_bps: number) =>
      ({
        ...delever,
        collateral_to_sell: assets(sellAmount),
        limits: {
          ...delever.limits,
          min_repay_assets: minBuyAmount,
          max_deadline: recordedDeadline.toString(),
          max_zero_ex_fee_bps,
        },
      }) as const;
    const estimated_swap = report(fees.zeroExFee.amount, usdc, buyAmount);
    expect(respond(intent(15), { call, estimated_swap }).decision).toBe('approved');
    expect(() => respond(intent(14), { call, estimated_swap })).toThrow(
      error(CalldataFeeError, 'limits.max_zero_ex_fee_bps'),
    );
  });

  test('behavior: a buy-token fee on a Delever is measured on the quoted buy amount', () => {
    const buyTokenFee = (ppm: bigint) =>
      withArgs(deleverCall(), {
        3: encodeSwapData({
          token: cbBtc,
          amount: 10_000_000n,
          buyToken: usdc,
          minAmountOut: 9_950_000_000n,
          actions: [
            pullAction({ token: cbBtc, amount: 10_000_000n }),
            transferAction({ token: cbBtc, to: bundle }),
            transferAction({ token: usdc, to: zeroEx, ppm }),
          ],
        }),
      });
    const cap = (bps: number) =>
      ({ ...delever, limits: { ...delever.limits, max_zero_ex_fee_bps: bps } }) as const;
    const reported = report('15022533', usdc, '10000000000');
    expect(respond(cap(15), { call: buyTokenFee(1_500n), estimated_swap: reported }).decision).toBe(
      'approved',
    );
    expect(() => respond(cap(14), { call: buyTokenFee(1_500n), estimated_swap: reported })).toThrow(
      error(CalldataFeeError, 'limits.max_zero_ex_fee_bps'),
    );
    expect(() =>
      respond(cap(15), { call: buyTokenFee(50_000n), estimated_swap: reported }),
    ).toThrow(error(CalldataFeeError, 'swap_data.payout'));
    // 1,515 ppm still matches the reported amount within its tolerance, but not the cap.
    expect(() => respond(cap(15), { call: buyTokenFee(1_515n), estimated_swap: reported })).toThrow(
      error(CalldataFeeError, 'limits.max_zero_ex_fee_bps'),
    );
    // A buy amount inflated to hide a larger fee only lowers the rate the swap may charge.
    const inflated = report('526315789', usdc, '1000000000000');
    expect(() =>
      respond(cap(15), { call: buyTokenFee(50_000n), estimated_swap: inflated }),
    ).toThrow(error(CalldataFeeError, 'swap_data.payout'));
  });
});
