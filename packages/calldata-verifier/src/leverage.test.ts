import { blueAbi } from '@morpho-org/blue-sdk-viem';
import {
  buildTransactions,
  DEFAULT_EXECUTION_CAP_BUFFER,
  getSafeLtv,
  parseTransactionPlan,
  prepareBlueClose,
  prepareBlueDelever,
  prepareBlueLever,
  serializeTransactionPlan,
} from '@morpho-org/morpho-sdk';
import { zeroExLeverageBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { MarketParams } from '@morpho-org/morpho-sdk/blue/entities';
import {
  addressesRegistry,
  getChainAddresses,
  registerCustomAddresses,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
} from '@morpho-org/morpho-ts';
import {
  type Address,
  concatHex,
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionData,
  encodeFunctionResult,
  erc20Abi,
  type Hex,
  maxUint256,
  zeroAddress,
} from 'viem';
import { base as baseChain } from 'viem/chains';
import { describe, expect, test, vi } from 'vitest';

import type { CalldataCall, CalldataIntent } from './types.js';

import {
  CalldataAmountError,
  CalldataCallError,
  CalldataDecodeError,
  CalldataFeeError,
  CalldataRecipientError,
  CalldataTargetError,
  verifyCalldata,
} from './index.js';
import {
  btcMarket,
  bundle,
  cbBtc,
  chainId,
  closeCall,
  closePlanParams,
  deadline,
  deleverCall,
  deleverExactOutputCall,
  deleverPlanParams,
  encodeSwapData,
  leverCall,
  leverPlanParams,
  nativeLeverCall,
  usdc,
  user,
  wethMarket,
  wNative,
} from './test/leverage.fixtures.js';
import { sdkCall } from './test/sdkCall.js';

// The fixture bundle is the one shipped on Base. Tests of the custom-bundle approval rule mark it as custom.
const shipped = vi.hoisted(() => ({ custom: undefined as string | undefined }));
vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@morpho-org/morpho-ts')>();
  return {
    ...actual,
    isShippedZeroExLeverageBundle: (id: number, address: string) =>
      shipped.custom?.toLowerCase() !== address.toLowerCase() &&
      actual.isShippedZeroExLeverageBundle(id, address),
  };
});

const { blue } = getChainAddresses(chainId);
const other = '0x0000000000000000000000000000000000000Bad' as Address;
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
const nativeLeverIntent = {
  ...base,
  action: 'blue.lever',
  market: wethMarket.id,
  collateral_assets: (10n ** 18n).toString(),
  loan_assets: '0',
  min_collateral_to_buy: (10n ** 17n).toString(),
  max_borrow_assets: '301500000',
  funding: { type: 'native', max_native_assets: (6n * 10n ** 17n).toString() },
} as const satisfies CalldataIntent;
const deleverIntent = {
  ...base,
  action: 'blue.delever',
  max_collateral_to_sell: '10000000',
  min_repay_assets: '9950000000',
  max_ltv: '449494949494949495',
} as const satisfies CalldataIntent;
const closeIntent = {
  ...base,
  action: 'blue.close',
  max_collateral_in: '51000000',
  min_loan_out: '50000000001',
} as const satisfies CalldataIntent;

const error = (errorClass: unknown, field: string) =>
  expect.objectContaining({ constructor: errorClass, field });

type LeverageFunction =
  | 'zeroExLeverageBundlesV1Lever'
  | 'zeroExLeverageBundlesV1Delever'
  | 'zeroExLeverageBundlesV1Close';

/** Re-encodes a leverage call with some arguments replaced, by index. */
function withArgs(call: CalldataCall, overrides: Record<number, unknown>): CalldataCall {
  const { functionName, args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data: call.data,
  });
  const next = [...(args as readonly unknown[])];
  for (const [index, value] of Object.entries(overrides)) {
    next[Number(index)] = value;
  }
  return {
    ...call,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: functionName as LeverageFunction,
      args: next as never,
    }),
  };
}

const leverSwap = (overrides: Partial<Parameters<typeof encodeSwapData>[0]>) =>
  encodeSwapData({
    token: usdc,
    amount: 1_005_000_000n,
    buyToken: cbBtc,
    minAmountOut: 1_000_000n,
    ...overrides,
  });

const approve = (
  token: Address,
  { amount, spender = bundle }: { amount: bigint; spender?: Address },
) => ({
  id: `approve-${token}-${amount}`,
  kind: 'approval',
  to: token,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [spender, amount],
  }),
  value: '0',
});

const authorize = ({ spender = bundle, isAuthorized = true } = {}, value = '0') => ({
  id: 'authorize',
  kind: 'authorization',
  to: blue,
  data: encodeFunctionData({
    abi: blueAbi,
    functionName: 'setAuthorization',
    args: [spender, isAuthorized],
  }),
  value,
});

const reallocation = (assets: bigint, penalty: bigint) => ({
  vault: other,
  adapter: other,
  marketParams: btcMarket,
  fromIdle: true,
  sourceAdapter: zeroAddress,
  sourceMarketParams: btcMarket,
  assets,
  penalty,
});

describe('blue.lever', () => {
  test('accepts the Lever plan, which ends with the Lever, and rejects a lower borrow cap', async () => {
    const plan = await prepareBlueLever(unauthorizedPlanClient(), leverPlanParams());
    const calls = buildTransactions(parseTransactionPlan(serializeTransactionPlan(plan))).map(
      (transaction, index) => ({
        ...sdkCall(transaction),
        id: String(index),
      }),
    );
    expect(verifyCalldata(leverIntent, calls).map(({ functionName }) => functionName)).toEqual([
      'approve',
      'approve',
      'setAuthorization',
      'zeroExLeverageBundlesV1Lever',
    ]);
    expect(() => verifyCalldata({ ...leverIntent, max_borrow_assets: '999999999' }, calls)).toThrow(
      CalldataAmountError,
    );
  });

  test('default: accepts the SDK-built Lever with its approvals and authorization', () => {
    const calls = [
      approve(cbBtc, { amount: 0n }),
      approve(cbBtc, { amount: 10_000_000n }),
      approve(usdc, { amount: 5_000_000n }),
      authorize(),
      leverCall(),
    ];
    const verified = verifyCalldata(leverIntent, calls);
    expect(verified.map(({ functionName }) => functionName)).toEqual([
      'approve',
      'approve',
      'approve',
      'setAuthorization',
      'zeroExLeverageBundlesV1Lever',
    ]);
    expect(Object.isFrozen(verified)).toBe(true);
  });

  test.each([10_000_001n, maxUint256])(
    'error: CalldataAmountError on an approval of %s above the pull to a custom-registered bundle',
    (amount) => {
      shipped.custom = bundle;
      try {
        expect(() =>
          verifyCalldata(leverIntent, [approve(cbBtc, { amount }), authorize(), leverCall()]),
        ).toThrow(error(CalldataAmountError, 'approval.amount'));
      } finally {
        shipped.custom = undefined;
      }
    },
  );

  describe('on a market whose collateral is its loan token', () => {
    const sameTokenMarket = new MarketParams({
      ...btcMarket,
      collateralToken: usdc,
    });
    const call = withArgs(leverCall(), {
      0: sameTokenMarket,
      5: leverSwap({ buyToken: usdc }),
    });
    const intent = { ...leverIntent, market: sameTokenMarket.id };

    test('behavior: accepts one approval covering both pulls', () => {
      expect(
        verifyCalldata(intent, [approve(usdc, { amount: 15_000_000n }), authorize(), call]),
      ).toHaveLength(3);
    });

    test.each([10_000_000n, 5_000_000n])(
      'error: CalldataAmountError on an approval of %s, one pull only',
      (amount) => {
        expect(() =>
          verifyCalldata(intent, [approve(usdc, { amount }), authorize(), call]),
        ).toThrow(error(CalldataAmountError, 'approval.amount'));
      },
    );
  });

  test('behavior: the shipped bundle may receive an unlimited approval, as the SDK requests', () => {
    expect(
      verifyCalldata(leverIntent, [
        approve(cbBtc, { amount: maxUint256 }),
        approve(usdc, { amount: maxUint256 }),
        authorize(),
        leverCall(),
      ]),
    ).toHaveLength(4);
  });

  test('behavior: the Lever selector is 0xa4cb68e2', () => {
    expect(leverCall().data.slice(0, 10)).toBe('0xa4cb68e2');
  });

  test('requires exact pulls for the shipped bundle when Lever ends in a revoke', () => {
    const remaining = [
      authorize(),
      leverCall(),
      { ...authorize({ isAuthorized: false }), id: 'revoke' },
    ];
    expect(
      verifyCalldata(leverIntent, [approve(cbBtc, { amount: 10_000_000n }), ...remaining]).map(
        ({ functionName }) => functionName,
      ),
    ).toEqual(['approve', 'setAuthorization', 'zeroExLeverageBundlesV1Lever', 'setAuthorization']);
    expect(() =>
      verifyCalldata(leverIntent, [approve(cbBtc, { amount: maxUint256 }), ...remaining]),
    ).toThrow(error(CalldataAmountError, 'approval.amount'));
  });

  test("behavior: accepts a Lever that wraps native ETH into the chain's wNative", () => {
    expect(
      verifyCalldata(nativeLeverIntent, [
        approve(wNative, { amount: 10n ** 18n }),
        authorize(),
        nativeLeverCall(),
      ]),
    ).toHaveLength(3);
  });

  test('behavior: accepts a paid reallocation whose penalty the swap cap absorbs', () => {
    const call = withArgs(leverCall(), {
      5: leverSwap({ amount: 1_000_000_000n }),
      7: [reallocation(500_000_000n, 10n ** 16n)],
      8: 5_000_000n,
    });
    expect(verifyCalldata(leverIntent, [call])).toHaveLength(1);
  });

  test('behavior: a Lever without a borrow takes no authorization', () => {
    const call = withArgs(leverCall(), { 2: 1_005_000_000n, 4: 0n });
    const intent = {
      ...leverIntent,
      loan_assets: '1005000000',
      max_borrow_assets: '0',
    };
    expect(verifyCalldata(intent, [call])).toHaveLength(1);
    expect(() => verifyCalldata(intent, [authorize(), call])).toThrow(
      error(CalldataCallError, 'authorization'),
    );
  });

  test.each([
    { field: 'collateral_assets', index: 1, value: 10_000_001n },
    { field: 'loan_assets', index: 2, value: 5_000_001n },
    { field: 'min_collateral_to_buy', index: 3, value: 999_999n },
    { field: 'max_borrow_assets', index: 4, value: 1_000_000_001n },
    { field: 'max_ltv', index: 6, value: 860_000_000_000_000_000n },
    { field: 'deadline', index: 9, value: deadline + 1n },
  ] as const)('error: CalldataAmountError when $field is tampered', ({ field, index, value }) => {
    expect(() => verifyCalldata(leverIntent, [withArgs(leverCall(), { [index]: value })])).toThrow(
      error(CalldataAmountError, field),
    );
  });

  test('error: CalldataAmountError on a maxUint256 maxLtv', () => {
    expect(() => verifyCalldata(leverIntent, [withArgs(leverCall(), { 6: maxUint256 })])).toThrow(
      error(CalldataAmountError, 'max_ltv'),
    );
  });

  test("behavior: accepts the SDK-built Lever's worst-fill maxLtv well below the cap", () => {
    const maxLtv = decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: leverCall().data,
    }).args[6] as bigint;
    expect(maxLtv).toBeLessThan(getSafeLtv(btcMarket.lltv));
    expect(verifyCalldata(leverIntent, [leverCall()])).toHaveLength(1);
  });

  test('behavior: accepts a maxLtv at the cap, getSafeLtv(LLTV) over (1 − ε_cap) rounded up, and refuses one above', () => {
    const wad = 10n ** 18n;
    const denominator = wad - DEFAULT_EXECUTION_CAP_BUFFER;
    const cap = (getSafeLtv(btcMarket.lltv) * wad + denominator - 1n) / denominator;
    expect(verifyCalldata(leverIntent, [withArgs(leverCall(), { 6: cap })])).toHaveLength(1);
    expect(() => verifyCalldata(leverIntent, [withArgs(leverCall(), { 6: cap + 1n })])).toThrow(
      error(CalldataAmountError, 'max_ltv'),
    );
  });

  test.each([
    { field: 'min_collateral_to_buy', value: '0' },
    { field: 'deadline', value: '0' },
    { field: 'loan_assets', value: '-1' },
  ] as const)(
    "error: CalldataAmountError when the intent's $field is $value",
    ({ field, value }) => {
      expect(() => verifyCalldata({ ...leverIntent, [field]: value }, [leverCall()])).toThrow(
        error(CalldataAmountError, field),
      );
    },
  );

  test('error: CalldataTargetError when the market is another one', () => {
    expect(() => verifyCalldata({ ...leverIntent, market: wethMarket.id }, [leverCall()])).toThrow(
      error(CalldataTargetError, 'market'),
    );
  });

  test('error: CalldataTargetError when the call is not to the registered bundle', () => {
    expect(() => verifyCalldata(leverIntent, [{ ...leverCall(), to: other }])).toThrow(
      error(CalldataTargetError, 'to'),
    );
    expect(() => verifyCalldata({ ...leverIntent, chain_id: 1 }, [leverCall()])).toThrow(
      error(CalldataTargetError, 'to'),
    );
  });

  test('error: CalldataCallError when the call runs another entry point', () => {
    expect(() => verifyCalldata(leverIntent, [deleverCall()])).toThrow(
      error(CalldataCallError, 'function'),
    );
    expect(() =>
      verifyCalldata(leverIntent, [
        {
          ...leverCall(),
          data: encodeFunctionData({
            abi: zeroExLeverageBundlesV1Abi,
            functionName: 'onMorphoRepay',
            args: [1n, '0x'],
          }),
        },
      ]),
    ).toThrow(error(CalldataCallError, 'function'));
  });

  test('error: CalldataDecodeError when the calldata does not decode', () => {
    expect(() => verifyCalldata(leverIntent, [{ ...leverCall(), data: '0xa4cb68e2' }])).toThrow(
      error(CalldataDecodeError, 'data'),
    );
  });

  test('error: CalldataCallError on a reallocation without a borrow', () => {
    const call = withArgs(leverCall(), {
      2: 1_005_000_000n,
      4: 0n,
      7: [reallocation(1n, 0n)],
    });
    expect(() =>
      verifyCalldata({ ...leverIntent, loan_assets: '1005000000', max_borrow_assets: '0' }, [call]),
    ).toThrow(error(CalldataCallError, 'reallocations'));
  });

  test('error: CalldataCallError on an idle allocation split across two entries to the same vault and adapter', () => {
    const split = withArgs(leverCall(), {
      7: [reallocation(250_000_000n, 0n), reallocation(250_000_000n, 0n)],
    });
    expect(() => verifyCalldata(leverIntent, [split])).toThrow(
      error(CalldataCallError, 'reallocations'),
    );
    const merged = withArgs(leverCall(), {
      7: [reallocation(500_000_000n, 0n)],
    });
    expect(verifyCalldata(leverIntent, [merged])).toHaveLength(1);
  });

  test('error: CalldataFeeError on a reallocation penalty above 1%', () => {
    const call = withArgs(leverCall(), {
      7: [reallocation(100n, 10n ** 16n + 1n)],
      8: 2n,
    });
    expect(() => verifyCalldata(leverIntent, [call])).toThrow(
      error(CalldataFeeError, 'reallocations.penalty'),
    );
  });

  test('error: CalldataAmountError when reallocations move more than the borrow', () => {
    const call = withArgs(leverCall(), {
      7: [reallocation(1_000_000_001n, 0n)],
    });
    expect(() => verifyCalldata(leverIntent, [call])).toThrow(
      error(CalldataAmountError, 'reallocations'),
    );
  });

  test("error: CalldataAmountError when penaltyAssets is not the reallocations' penalty", () => {
    const call = withArgs(leverCall(), {
      7: [reallocation(500_000_000n, 10n ** 16n)],
      8: 4_999_999n,
    });
    expect(() => verifyCalldata(leverIntent, [call])).toThrow(
      error(CalldataAmountError, 'penalty_assets'),
    );
    expect(() => verifyCalldata(leverIntent, [withArgs(leverCall(), { 8: 1n })])).toThrow(
      error(CalldataAmountError, 'penalty_assets'),
    );
  });

  test('error: CalldataAmountError on native value without native funding', () => {
    const { funding: _, ...intent } = nativeLeverIntent;
    expect(() => verifyCalldata(intent, [nativeLeverCall()])).toThrow(
      error(CalldataAmountError, 'value'),
    );
    expect(() =>
      verifyCalldata(
        {
          ...nativeLeverIntent,
          funding: { type: 'native', max_native_assets: '1' },
        },
        [nativeLeverCall()],
      ),
    ).toThrow(error(CalldataAmountError, 'value'));
  });

  test('error: CalldataAmountError when the native value exceeds the wNative pull', () => {
    const call = { ...nativeLeverCall(), value: (2n * 10n ** 18n).toString() };
    expect(() =>
      verifyCalldata(
        {
          ...nativeLeverIntent,
          funding: { type: 'native', max_native_assets: maxUint256.toString() },
        },
        [call],
      ),
    ).toThrow(error(CalldataAmountError, 'value'));
  });

  test('behavior: native value may fund a wNative loan-token pull', () => {
    const loanWethMarket = new MarketParams({
      ...btcMarket,
      loanToken: wNative,
    });
    const call = {
      ...leverCall(),
      value: '5',
      data: encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName: 'zeroExLeverageBundlesV1Lever',
        args: [
          loanWethMarket,
          0n,
          5n,
          1_000_000n,
          1_000n,
          encodeSwapData({
            token: wNative,
            amount: 1_005n,
            buyToken: cbBtc,
            minAmountOut: 1_000_000n,
          }),
          855_000_000_000_000_000n,
          [],
          0n,
          deadline,
          wNative,
        ],
      }),
    };
    const intent = {
      ...leverIntent,
      market: loanWethMarket.id,
      collateral_assets: '0',
      loan_assets: '5',
      max_borrow_assets: '1000',
      funding: { type: 'native', max_native_assets: '5' },
    } as const;
    expect(verifyCalldata(intent, [call])).toHaveLength(1);
    expect(() => verifyCalldata(intent, [{ ...call, value: '6' }])).toThrow(
      error(CalldataAmountError, 'value'),
    );
  });

  test("error: CalldataTargetError on a wrappedNative that is not the chain's wNative, or not zero without value", () => {
    expect(() => verifyCalldata(leverIntent, [withArgs(leverCall(), { 10: wNative })])).toThrow(
      error(CalldataTargetError, 'wrapped_native'),
    );
    expect(() =>
      verifyCalldata(nativeLeverIntent, [withArgs(nativeLeverCall(), { 10: other })]),
    ).toThrow(error(CalldataTargetError, 'wrapped_native'));
  });

  test('error: CalldataCallError when more calls than a Lever needs are supplied', () => {
    const call = leverCall();
    expect(() => verifyCalldata(leverIntent, [call, call, call, call, call, call, call])).toThrow(
      error(CalldataCallError, 'calls'),
    );
  });
});

describe('leverage swapData', () => {
  test.each([
    {
      name: 'undecodable exec',
      swapData: '0xdeadbeef' as Hex,
      errorClass: CalldataDecodeError,
      field: 'swap_data',
    },
    {
      name: 'malformed Settler action',
      swapData: leverSwap({ actions: [concatHex(['0x38c9c147', '0x01'])] }),
      errorClass: CalldataDecodeError,
      field: 'swap_data',
    },
    {
      name: 'operator that is not the target',
      swapData: leverSwap({ target: other }),
      errorClass: CalldataTargetError,
      field: 'swap_data',
    },
    {
      name: 'sell token that is not the loan token',
      swapData: leverSwap({ token: cbBtc }),
      errorClass: CalldataTargetError,
      field: 'swap_data',
    },
    {
      name: 'Settler output paid to someone else',
      swapData: leverSwap({ recipient: other }),
      errorClass: CalldataRecipientError,
      field: 'swap_data.recipient',
    },
    {
      name: 'pull above the swap cap',
      swapData: leverSwap({ amount: 1_005_000_001n }),
      errorClass: CalldataAmountError,
      field: 'swap_data.amount',
    },
    {
      name: 'pull below the swap cap',
      swapData: leverSwap({ amount: 1_004_999_999n }),
      errorClass: CalldataAmountError,
      field: 'swap_data.amount',
    },
    {
      name: 'Settler floor below minCollateralToBuy',
      swapData: leverSwap({ minAmountOut: 999_999n }),
      errorClass: CalldataAmountError,
      field: 'swap_data.min_amount_out',
    },
    {
      name: 'permit deadline before the signed deadline',
      swapData: leverSwap({ permitDeadline: deadline - 1n }),
      errorClass: CalldataCallError,
      field: 'swap_data',
    },
  ] as const)('error: refuses a swap with an $name', ({ swapData, errorClass, field }) => {
    expect(() => verifyCalldata(leverIntent, [withArgs(leverCall(), { 5: swapData })])).toThrow(
      error(errorClass, field),
    );
  });

  test('behavior: refused swaps keep the morpho-sdk error as their cause', () => {
    expect(() =>
      verifyCalldata(leverIntent, [withArgs(leverCall(), { 5: leverSwap({ recipient: other }) })]),
    ).toThrow(
      expect.objectContaining({
        cause: expect.objectContaining({
          name: 'ZeroExQuoteRecipientMismatchError',
        }),
      }),
    );
  });

  test('error: CalldataTargetError when the chain has a bundle but no AllowanceHolder', () => {
    const chain = Object.keys(addressesRegistry)
      .map(Number)
      .find((id) => !ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS.has(id)) as number;
    registerCustomAddresses({
      addresses: {
        [chain]: {
          bundles: {
            ...getChainAddresses(chain).bundles,
            zeroExLeverageBundlesV1: bundle,
          },
        },
      },
    });
    expect(() => verifyCalldata({ ...leverIntent, chain_id: chain }, [leverCall()])).toThrow(
      error(CalldataTargetError, 'to'),
    );
  });
});

describe('leverage prerequisites', () => {
  test.each([
    {
      name: 'approval of a token the Lever does not pull',
      prerequisites: [approve(other, { amount: 1n })],
      errorClass: CalldataCallError,
      field: 'approval',
    },
    {
      name: 'approval to another spender',
      prerequisites: [approve(cbBtc, { amount: 10_000_000n, spender: other })],
      errorClass: CalldataTargetError,
      field: 'approval.spender',
    },
    {
      name: 'approval below the pull',
      prerequisites: [approve(cbBtc, { amount: 9_999_999n })],
      errorClass: CalldataAmountError,
      field: 'approval.amount',
    },
    {
      name: 'second positive approval of a token',
      prerequisites: [
        approve(cbBtc, { amount: 10_000_000n }),
        approve(cbBtc, { amount: 10_000_000n }),
      ],
      errorClass: CalldataCallError,
      field: 'approval',
    },
    {
      name: 'zero reset not followed by its approval',
      prerequisites: [approve(cbBtc, { amount: 0n }), approve(usdc, { amount: 5_000_000n })],
      errorClass: CalldataCallError,
      field: 'approval',
    },
    {
      name: 'second zero reset',
      prerequisites: [
        approve(cbBtc, { amount: 0n }),
        approve(cbBtc, { amount: 0n }),
        approve(cbBtc, { amount: 10_000_000n }),
      ],
      errorClass: CalldataCallError,
      field: 'approval',
    },
    {
      name: 'approval after the authorization',
      prerequisites: [authorize(), approve(cbBtc, { amount: 10_000_000n })],
      errorClass: CalldataCallError,
      field: 'approval',
    },
    {
      name: 'authorization between a reset and its approval',
      prerequisites: [
        approve(cbBtc, { amount: 0n }),
        authorize(),
        approve(cbBtc, { amount: 10_000_000n }),
      ],
      errorClass: CalldataCallError,
      field: 'approval',
    },
    {
      name: 'second authorization',
      prerequisites: [authorize(), authorize()],
      errorClass: CalldataCallError,
      field: 'authorization',
    },
    {
      name: 'revoke instead of a grant',
      prerequisites: [authorize({ isAuthorized: false })],
      errorClass: CalldataCallError,
      field: 'authorization',
    },
    {
      name: 'authorization of another operator',
      prerequisites: [authorize({ spender: other })],
      errorClass: CalldataTargetError,
      field: 'authorization.spender',
    },
    {
      name: 'authorization with native value',
      prerequisites: [authorize({}, '1')],
      errorClass: CalldataAmountError,
      field: 'value',
    },
  ] as const)('error: refuses a Lever with a $name', ({ prerequisites, errorClass, field }) => {
    expect(() => verifyCalldata(leverIntent, [...prerequisites, leverCall()])).toThrow(
      error(errorClass, field),
    );
  });

  test('error: CalldataCallError when Morpho is called with anything but setAuthorization', () => {
    expect(() =>
      verifyCalldata(leverIntent, [
        {
          ...authorize(),
          data: encodeFunctionData({
            abi: blueAbi,
            functionName: 'setFeeRecipient',
            args: [other],
          }),
        },
        leverCall(),
      ]),
    ).toThrow(error(CalldataCallError, 'authorization'));
  });
});

const unauthorizedPlanClient = () =>
  createPublicClient({
    chain: baseChain,
    transport: custom({
      async request({ method }) {
        switch (method) {
          case 'eth_chainId':
            return '0x2105';
          case 'eth_getCode':
            return '0x01';
          case 'eth_call':
            // Both a missing authorization and a zero allowance encode as a zero ABI word.
            return encodeFunctionResult({ abi: erc20Abi, functionName: 'allowance', result: 0n });
          default:
            throw new Error(`Unexpected RPC: ${method}`);
        }
      },
    }),
  });

describe('blue.delever', () => {
  test('accepts a Delever TransactionPlan with its authorization and rejects a changed cap', async () => {
    const plan = await prepareBlueDelever(unauthorizedPlanClient(), deleverPlanParams());
    const calls = buildTransactions(parseTransactionPlan(serializeTransactionPlan(plan))).map(
      (transaction, index) => ({
        ...sdkCall(transaction),
        id: String(index),
      }),
    );
    expect(verifyCalldata(deleverIntent, calls).map(({ functionName }) => functionName)).toEqual([
      'setAuthorization',
      'zeroExLeverageBundlesV1Delever',
    ]);
    expect(() =>
      verifyCalldata({ ...deleverIntent, max_collateral_to_sell: '9999999' }, calls),
    ).toThrow(CalldataAmountError);
    expect(() =>
      verifyCalldata(deleverIntent, [deleverCall(), authorize({ isAuthorized: false })]),
    ).toThrow(error(CalldataCallError, 'authorization'));
    expect(() =>
      verifyCalldata(deleverIntent, [
        authorize(),
        deleverCall(),
        authorize({ isAuthorized: false, spender: other }),
      ]),
    ).toThrow(error(CalldataTargetError, 'authorization.spender'));
    expect(() => verifyCalldata(deleverIntent, [authorize(), deleverCall(), authorize()])).toThrow(
      error(CalldataCallError, 'authorization'),
    );
  });

  test('default: accepts the SDK-built Delever with its authorization', () => {
    expect(
      verifyCalldata(deleverIntent, [authorize(), deleverCall()]).map(
        ({ functionName }) => functionName,
      ),
    ).toEqual(['setAuthorization', 'zeroExLeverageBundlesV1Delever']);
  });

  test.each([
    { field: 'max_collateral_to_sell', index: 1, value: 10_000_001n },
    { field: 'min_repay_assets', index: 2, value: 9_949_999_999n },
    { field: 'max_ltv', index: 4, value: 449_494_949_494_949_496n },
    { field: 'deadline', index: 5, value: deadline - 1n },
  ] as const)('error: CalldataAmountError when $field is tampered', ({ field, index, value }) => {
    expect(() =>
      verifyCalldata(deleverIntent, [withArgs(deleverCall(), { [index]: value })]),
    ).toThrow(error(CalldataAmountError, field));
  });

  test('error: CalldataAmountError on a maxUint256 maxLtv even when the intent requests it', () => {
    expect(() =>
      verifyCalldata({ ...deleverIntent, max_ltv: maxUint256.toString() }, [
        withArgs(deleverCall(), { 4: maxUint256 }),
      ]),
    ).toThrow(error(CalldataAmountError, 'max_ltv'));
  });

  test('behavior: accepts an SDK-built Delever of a position past the LLTV, whose signed maxLtv is 1 wei below the LLTV', () => {
    // 87.2% LTV; selling 0.1 cbBTC for at least 9,950 USDC leaves a worst fill of about 85.83%, which over 1 − 1% is
    // about 86.70%, above the 86% LLTV: the SDK signs LLTV − 1 instead.
    const call = deleverCall({ debt: 87_200_000_000n });
    const maxLtv = decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: call.data,
    }).args[4] as bigint;
    expect(maxLtv).toBe(btcMarket.lltv - 1n);
    expect(verifyCalldata({ ...deleverIntent, max_ltv: maxLtv.toString() }, [call])).toHaveLength(
      1,
    );
  });

  test.each([
    { name: 'at the LLTV', maxLtv: btcMarket.lltv },
    { name: '1 wei above the LLTV', maxLtv: btcMarket.lltv + 1n },
    { name: '1 wei below maxUint256', maxLtv: maxUint256 - 1n },
  ])(
    'error: CalldataAmountError on a maxLtv $name even when the intent requests it',
    ({ maxLtv }) => {
      expect(() =>
        verifyCalldata({ ...deleverIntent, max_ltv: maxLtv.toString() }, [
          withArgs(deleverCall(), { 4: maxLtv }),
        ]),
      ).toThrow(error(CalldataAmountError, 'max_ltv'));
    },
  );

  test('behavior: accepts a maxLtv 1 wei below the LLTV, the highest value a Delever may sign', () => {
    const maxLtv = btcMarket.lltv - 1n;
    expect(
      verifyCalldata({ ...deleverIntent, max_ltv: maxLtv.toString() }, [
        withArgs(deleverCall(), { 4: maxLtv }),
      ]),
    ).toHaveLength(1);
  });

  test.each(['max_collateral_to_sell', 'min_repay_assets'] as const)(
    "error: CalldataAmountError when the intent's %s is zero",
    (field) => {
      expect(() => verifyCalldata({ ...deleverIntent, [field]: '0' }, [deleverCall()])).toThrow(
        error(CalldataAmountError, field),
      );
    },
  );

  test('error: CalldataAmountError on native value', () => {
    expect(() => verifyCalldata(deleverIntent, [{ ...deleverCall(), value: '1' }])).toThrow(
      error(CalldataAmountError, 'value'),
    );
  });

  test('error: CalldataCallError on an approval, since a Delever pulls nothing', () => {
    expect(() =>
      verifyCalldata(deleverIntent, [approve(cbBtc, { amount: 1n }), deleverCall()]),
    ).toThrow(error(CalldataCallError, 'approval'));
  });

  test('error: CalldataAmountError when the Settler floor is below minRepayAssets', () => {
    const swapData = encodeSwapData({
      token: cbBtc,
      amount: 10_000_000n,
      buyToken: usdc,
      minAmountOut: 9_949_999_999n,
    });
    expect(() => verifyCalldata(deleverIntent, [withArgs(deleverCall(), { 3: swapData })])).toThrow(
      error(CalldataAmountError, 'swap_data.min_amount_out'),
    );
  });
});

describe('blue.delever exact output', () => {
  const signedMaxLtv = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data: deleverExactOutputCall().data,
  }).args[4] as bigint;
  const intent = {
    ...deleverIntent,
    max_collateral_to_sell: '10050000',
    min_repay_assets: '10000000000',
    max_ltv: signedMaxLtv.toString(),
  } as const satisfies CalldataIntent;
  const buySwap = (overrides: Partial<Parameters<typeof encodeSwapData>[0]> = {}) =>
    encodeSwapData({
      token: cbBtc,
      amount: 10_050_000n,
      buyToken: usdc,
      minAmountOut: 10_000_000_000n,
      ...overrides,
    });

  test('default: accepts the SDK-built exact-output Delever with its authorization', () => {
    const call = deleverExactOutputCall();
    const [params, maxCollateralToSell, minRepayAssets, swapData, , signed] = decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: call.data,
    }).args as readonly [MarketParams, bigint, bigint, Hex, bigint, bigint];
    expect(params).toMatchObject({ collateralToken: cbBtc, loanToken: usdc });
    expect([maxCollateralToSell, minRepayAssets, signed]).toEqual([
      10_050_000n,
      10_000_000_000n,
      deadline,
    ]);
    expect(swapData.toLowerCase()).toBe(buySwap().toLowerCase());
    expect(
      verifyCalldata(intent, [authorize(), call]).map(({ functionName }) => functionName),
    ).toEqual(['setAuthorization', 'zeroExLeverageBundlesV1Delever']);
  });

  test.each([
    { field: 'max_collateral_to_sell', value: '10049999' },
    { field: 'min_repay_assets', value: '10000000001' },
    { field: 'max_ltv', value: (signedMaxLtv - 1n).toString() },
  ] as const)(
    "error: CalldataAmountError when the intent's $field differs from the signed bound",
    ({ field, value }) => {
      expect(() =>
        verifyCalldata({ ...intent, [field]: value }, [deleverExactOutputCall()]),
      ).toThrow(error(CalldataAmountError, field));
    },
  );

  test.each([
    { field: 'max_collateral_to_sell', index: 1, value: 10_050_001n },
    { field: 'min_repay_assets', index: 2, value: 9_999_999_999n },
  ] as const)(
    'error: CalldataAmountError when the signed $field is tampered',
    ({ field, index, value }) => {
      expect(() =>
        verifyCalldata(intent, [withArgs(deleverExactOutputCall(), { [index]: value })]),
      ).toThrow(error(CalldataAmountError, field));
    },
  );

  test('error: CalldataAmountError when the signed maxCollateralToSell exceeds the encoded AllowanceHolder pull', () => {
    expect(() =>
      verifyCalldata({ ...intent, max_collateral_to_sell: '10050001' }, [
        withArgs(deleverExactOutputCall(), { 1: 10_050_001n }),
      ]),
    ).toThrow(error(CalldataAmountError, 'swap_data.amount'));
  });

  test('error: CalldataAmountError when the encoded AllowanceHolder pull exceeds the signed maxCollateralToSell', () => {
    expect(() =>
      verifyCalldata(intent, [
        withArgs(deleverExactOutputCall(), {
          3: buySwap({ amount: 10_050_001n }),
        }),
      ]),
    ).toThrow(error(CalldataAmountError, 'swap_data.amount'));
  });

  test('error: CalldataAmountError when the Settler buys less than the signed minRepayAssets', () => {
    expect(() =>
      verifyCalldata(intent, [
        withArgs(deleverExactOutputCall(), {
          3: buySwap({ minAmountOut: 9_999_999_999n }),
        }),
      ]),
    ).toThrow(error(CalldataAmountError, 'swap_data.min_amount_out'));
  });
});

describe('blue.close', () => {
  test('accepts a Close TransactionPlan with its authorization and rejects a changed cap', async () => {
    const plan = await prepareBlueClose(unauthorizedPlanClient(), closePlanParams());
    const calls = buildTransactions(parseTransactionPlan(serializeTransactionPlan(plan))).map(
      (transaction, index) => ({
        ...sdkCall(transaction),
        id: String(index),
      }),
    );
    expect(verifyCalldata(closeIntent, calls).map(({ functionName }) => functionName)).toEqual([
      'setAuthorization',
      'zeroExLeverageBundlesV1Close',
    ]);
    expect(() => verifyCalldata({ ...closeIntent, max_collateral_in: '50999999' }, calls)).toThrow(
      CalldataAmountError,
    );
  });

  test('default: accepts the SDK-built Close with its authorization', () => {
    expect(verifyCalldata(closeIntent, [authorize(), closeCall()])).toHaveLength(2);
  });

  test.each([
    { field: 'max_collateral_in', index: 1, value: 51_000_001n },
    { field: 'min_loan_out', index: 2, value: 50_000_000_000n },
    { field: 'deadline', index: 4, value: deadline + 1n },
  ] as const)('error: CalldataAmountError when $field is tampered', ({ field, index, value }) => {
    expect(() => verifyCalldata(closeIntent, [withArgs(closeCall(), { [index]: value })])).toThrow(
      error(CalldataAmountError, field),
    );
  });

  test('error: [LeverageCloseWithoutDebtError] CalldataAmountError on a Close without debt, whose floor is zero', () => {
    const call = withArgs(closeCall(), {
      2: 0n,
      3: encodeSwapData({
        token: cbBtc,
        amount: 51_000_000n,
        buyToken: usdc,
        minAmountOut: 0n,
      }),
    });
    expect(() => verifyCalldata({ ...closeIntent, min_loan_out: '0' }, [call])).toThrow(
      error(CalldataAmountError, 'min_loan_out'),
    );
  });

  test('error: CalldataAmountError on a zero collateral cap', () => {
    expect(() => verifyCalldata({ ...closeIntent, max_collateral_in: '0' }, [closeCall()])).toThrow(
      error(CalldataAmountError, 'max_collateral_in'),
    );
  });

  test('error: CalldataTargetError when the swap sells the loan token', () => {
    const swapData = encodeSwapData({
      token: usdc,
      amount: 51_000_000n,
      buyToken: usdc,
      minAmountOut: 50_000_000_001n,
    });
    expect(() => verifyCalldata(closeIntent, [withArgs(closeCall(), { 3: swapData })])).toThrow(
      error(CalldataTargetError, 'swap_data'),
    );
  });

  test('error: CalldataAmountError on native value', () => {
    expect(() => verifyCalldata(closeIntent, [{ ...closeCall(), value: '1' }])).toThrow(
      error(CalldataAmountError, 'value'),
    );
  });
});
