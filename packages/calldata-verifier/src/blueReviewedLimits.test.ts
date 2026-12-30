import {
  blueBorrow,
  blueRefinance,
  blueRepay,
  blueRepayWithdrawCollateral,
  blueSupply,
  blueSupplyCollateral,
  blueSupplyCollateralBorrow,
  blueWithdraw,
  blueWithdrawCollateral,
} from '@morpho-org/morpho-sdk';
import { blueBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { MarketParams } from '@morpho-org/morpho-sdk/blue/entities';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import {
  type Address,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  type Hex,
  maxUint256,
} from 'viem';
import { describe, expect, test } from 'vitest';

import type { CalldataCall } from './types.js';

import {
  CalldataAmountError,
  type CalldataIntent,
  CalldataUnsupportedError,
  verifyActionResponse,
  verifyCalldata,
} from './index.js';
import { sdkCall } from './test/sdkCall.js';
import { signedAction } from './test/signedAction.js';

const chainId = 8453;
const account = '0x1000000000000000000000000000000000000001';
const other = '0x2000000000000000000000000000000000000002';
const adapter = '0x3000000000000000000000000000000000000003';
const spender = getChainAddresses(chainId).bundles?.blueBundlesV1 as Address;
const deadline = 1_820_000_000;
const maxLtv = 300000000000000000n;
const params = {
  loanToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  collateralToken: '0x4200000000000000000000000000000000000006',
  oracle: other,
  irm: other,
  lltv: 860000000000000000n,
} as const;
const sourceParams = { ...params, lltv: 770000000000000000n } as const;
const marketParams = new MarketParams(params);
const market = { chainId, marketParams };
const args = { userAddress: account, deadline: BigInt(deadline) } as const;
const amount = { unit: 'assets', value: '100' } as const;
const base = {
  chain_id: chainId,
  account,
  market: marketParams.id as Hex,
  max_fee_bps: 0,
} as const;
const funding = { type: 'erc20' } as const;

const borrow = { ...base, action: 'blue.borrow', amount } as const satisfies CalldataIntent;
const borrowCall = sdkCall(blueBorrow({ market, args: { ...args, borrowAssets: 100n, maxLtv } }));
const withdraw = { ...base, action: 'blue.withdraw', amount } as const satisfies CalldataIntent;
const withdrawCall = sdkCall(
  blueWithdraw({ market, args: { ...args, withdrawAssets: 100n, withdrawShares: 0n } }),
);
const refinance = {
  ...base,
  market: new MarketParams(sourceParams).id as Hex,
  action: 'blue.refinance',
  destination_market: `${chainId}:${marketParams.id as Hex}`,
} as const satisfies CalldataIntent;
const refinanceCall = sdkCall(
  blueRefinance({
    market: {
      chainId,
      sourceMarketParams: new MarketParams(sourceParams),
      destinationMarketParams: marketParams,
    },
    args: { ...args, maxLtv },
  }),
);
const withdrawCollateral = {
  ...base,
  action: 'blue.withdraw_collateral',
  amount,
} as const satisfies CalldataIntent;
const withdrawCollateralCall = sdkCall(
  blueWithdrawCollateral({ market, args: { ...args, collateralAssets: 100n, maxLtv } }),
);
const repay = { ...base, action: 'blue.repay', amount, funding } as const satisfies CalldataIntent;
const repayCall = sdkCall(
  blueRepay({
    market,
    args: { ...args, repayAssets: 100n, repayShares: 0n, maxRepayAssets: 100n },
  }),
);
const closing = { ...repay, collateral_amount: amount } as const satisfies CalldataIntent;
const closingCall = sdkCall(
  blueRepayWithdrawCollateral({
    market,
    args: {
      ...args,
      repayAssets: 100n,
      repayShares: 0n,
      maxRepayAssets: 100n,
      collateralAssets: 100n,
      maxLtv,
    },
  }),
);
const supply = {
  ...base,
  action: 'blue.supply',
  amount,
  funding,
} as const satisfies CalldataIntent;
const supplyCall = sdkCall(blueSupply({ market, args: { ...args, assets: 100n } }));
const supplyCollateral = {
  ...base,
  action: 'blue.supply_collateral',
  amount,
  funding,
} as const satisfies CalldataIntent;
const supplyCollateralCall = sdkCall(
  blueSupplyCollateral({
    market,
    args: { ...args, collateralAssets: 100n },
  }),
);
const opening = {
  ...borrow,
  collateral_amount: amount,
  funding,
} as const satisfies CalldataIntent;
const openingCall = sdkCall(
  blueSupplyCollateralBorrow({
    market,
    args: { ...args, collateralAssets: 100n, borrowAssets: 100n, maxLtv },
  }),
);

const limited = (intent: CalldataIntent, limits: Record<string, unknown>) =>
  ({ ...intent, ...limits }) as unknown as CalldataIntent;
const refused = (field: string, constructor: unknown = CalldataAmountError) =>
  expect.objectContaining({ constructor, field });
const approve = (token: Address, value: bigint): CalldataCall => ({
  id: 'approval',
  kind: 'approval',
  to: token,
  value: '0',
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, value] }),
});
const reallocate = (call: CalldataCall, amounts: readonly bigint[]): CalldataCall => {
  const decoded = decodeFunctionData({ abi: blueBundlesV1Abi, data: call.data });
  const edited: unknown[] = [...(decoded.args ?? [])];
  const index = decoded.functionName === 'blueBundlesV1SupplyCollateralAndBorrow' ? 6 : 4;
  edited[index] = amounts.map((assets) => ({
    vault: other,
    adapter,
    marketParams: params,
    fromIdle: false,
    sourceAdapter: adapter,
    sourceMarketParams: sourceParams,
    assets,
    penalty: 0n,
  }));
  const data = encodeFunctionData({
    abi: blueBundlesV1Abi,
    functionName: decoded.functionName,
    args: edited,
  } as unknown as Parameters<typeof encodeFunctionData>[0]);
  return { ...call, data };
};

const unusable = [null, '', '-1', '0x1', 'x', maxUint256.toString(), (maxUint256 + 1n).toString()];

describe('max_ltv', () => {
  const cases = [
    ['borrow', borrow, borrowCall],
    ['refinance', refinance, refinanceCall],
    ['collateral withdrawal', withdrawCollateral, withdrawCollateralCall],
    ['repay with collateral', closing, closingCall],
  ] as const;

  test.each(cases)('default: %s signs at most the limit', (_, intent, call) => {
    expect(verifyCalldata(intent, [call])).toHaveLength(1);
    expect(verifyCalldata(limited(intent, { max_ltv: maxLtv.toString() }), [call])).toHaveLength(1);
    expect(() =>
      verifyCalldata(limited(intent, { max_ltv: (maxLtv - 1n).toString() }), [call]),
    ).toThrow(refused('max_ltv'));
  });

  test.each(cases)('error: %s refuses an unusable limit', (_, intent, call) => {
    for (const max_ltv of unusable) {
      expect(() => verifyCalldata(limited(intent, { max_ltv }), [call])).toThrow(
        refused('max_ltv'),
      );
    }
  });

  test('behavior: a zero limit accepts only a call that signs zero', () => {
    const exit = (signed: bigint) =>
      sdkCall(
        blueRepayWithdrawCollateral({
          market,
          args: {
            ...args,
            repayAssets: 0n,
            repayShares: maxUint256,
            maxRepayAssets: 100n,
            collateralAssets: 100n,
            maxLtv: signed,
          },
        }),
      );
    const zero = limited(closing, { amount: { unit: 'all' }, max_ltv: '0' });
    expect(verifyCalldata(zero, [exit(0n)])).toHaveLength(1);
    expect(() => verifyCalldata(zero, [exit(1n)])).toThrow(refused('max_ltv'));
  });

  test('behavior: a limit above the LLTV cap does not loosen it', () => {
    const decoded = decodeFunctionData({ abi: blueBundlesV1Abi, data: borrowCall.data });
    const edited: unknown[] = [...(decoded.args ?? [])];
    edited[3] = params.lltv;
    const data = encodeFunctionData({
      abi: blueBundlesV1Abi,
      functionName: decoded.functionName,
      args: edited,
    } as unknown as Parameters<typeof encodeFunctionData>[0]);
    expect(() =>
      verifyCalldata(limited(borrow, { max_ltv: params.lltv.toString() }), [
        { ...borrowCall, data },
      ]),
    ).toThrow(refused('max_ltv'));
  });
});

describe('max_reallocation_assets', () => {
  const cases = [
    ['borrow', borrow, borrowCall],
    ['withdraw', withdraw, withdrawCall],
    ['refinance', refinance, refinanceCall],
  ] as const;

  test.each(cases)('default: %s moves at most the limit in total', (_, intent, call) => {
    const moved = reallocate(call, [60n, 40n]);
    expect(verifyCalldata(intent, [moved])).toHaveLength(1);
    const cap = (max_reallocation_assets: string) => limited(intent, { max_reallocation_assets });
    expect(verifyCalldata(cap('100'), [moved])).toHaveLength(1);
    expect(() => verifyCalldata(cap('99'), [moved])).toThrow(refused('max_reallocation_assets'));
  });

  test.each(cases)('behavior: %s with a zero limit accepts no reallocation', (_, intent, call) => {
    const none = limited(intent, { max_reallocation_assets: '0' });
    expect(verifyCalldata(none, [call])).toHaveLength(1);
    expect(() => verifyCalldata(none, [reallocate(call, [1n])])).toThrow(
      refused('max_reallocation_assets'),
    );
  });

  test.each(cases)('error: %s refuses an unusable limit', (_, intent, call) => {
    for (const max_reallocation_assets of unusable) {
      expect(() => verifyCalldata(limited(intent, { max_reallocation_assets }), [call])).toThrow(
        refused('max_reallocation_assets'),
      );
    }
  });
});

describe('min_shares and min_assets on a withdrawal of all', () => {
  const all = { ...withdraw, amount: { unit: 'all' } } as const satisfies CalldataIntent;
  const sharesCall = sdkCall(
    blueWithdraw({ market, args: { ...args, withdrawAssets: 0n, withdrawShares: 100n } }),
  );
  const cases = [
    ['min_shares', sharesCall, { min_assets: '1' }],
    ['min_assets', withdrawCall, { min_shares: '1' }],
  ] as const;

  test.each(cases)('default: %s bounds the unit the call encodes', (field, call, otherFloor) => {
    expect(verifyCalldata(all, [call])).toHaveLength(1);
    expect(verifyCalldata(limited(all, { [field]: '100' }), [call])).toHaveLength(1);
    expect(verifyCalldata(limited(all, { ...otherFloor, [field]: '100' }), [call])).toHaveLength(1);
    expect(() => verifyCalldata(limited(all, { ...otherFloor, [field]: '101' }), [call])).toThrow(
      refused(field),
    );
  });

  test.each(cases)(
    'error: without %s, a floor in the other unit refuses the call',
    (field, call, otherFloor) => {
      expect(() => verifyCalldata(limited(all, otherFloor), [call])).toThrow(refused(field));
    },
  );

  test.each(cases)('error: %s refuses an unusable limit', (field, call, otherFloor) => {
    const otherField = 'min_assets' in otherFloor ? 'min_assets' : 'min_shares';
    for (const value of ['0', ...unusable]) {
      expect(() => verifyCalldata(limited(all, { [field]: value }), [call])).toThrow(
        refused(field),
      );
      expect(() =>
        verifyCalldata(limited(all, { [field]: '100', [otherField]: value }), [call]),
      ).toThrow(refused(otherField));
    }
  });
});

describe('max_approval_assets', () => {
  const cases = [
    ['supply', supply, supplyCall, params.loanToken],
    ['collateral supply', supplyCollateral, supplyCollateralCall, params.collateralToken],
    ['borrow with collateral', opening, openingCall, params.collateralToken],
    ['repay', repay, repayCall, params.loanToken],
    ['repay with collateral', closing, closingCall, params.loanToken],
  ] as const;

  test.each(cases)('default: %s approves at most the limit', (_, intent, call, token) => {
    expect(verifyCalldata(intent, [approve(token, maxUint256), call])).toHaveLength(2);
    const capped = limited(intent, { max_approval_assets: '100' });
    expect(verifyCalldata(capped, [call])).toHaveLength(1);
    expect(verifyCalldata(capped, [approve(token, 100n), call])).toHaveLength(2);
    expect(verifyCalldata(capped, [approve(token, 0n), approve(token, 100n), call])).toHaveLength(
      3,
    );
    for (const value of [101n, maxUint256]) {
      expect(() => verifyCalldata(capped, [approve(token, value), call])).toThrow(
        refused('max_approval_assets'),
      );
    }
  });

  test.each(cases)('error: %s refuses an unusable limit', (_, intent, call) => {
    for (const max_approval_assets of ['0', ...unusable]) {
      expect(() => verifyCalldata(limited(intent, { max_approval_assets }), [call])).toThrow(
        refused('max_approval_assets'),
      );
    }
  });
});

test.each([
  ['min_shares', withdraw, withdrawCall],
  ['min_assets', withdraw, withdrawCall],
  ['min_shares', repay, repayCall],
  ['min_assets', borrow, borrowCall],
  ['max_ltv', supply, supplyCall],
  ['max_ltv', supplyCollateral, supplyCollateralCall],
  ['max_ltv', withdraw, withdrawCall],
  ['max_ltv', repay, repayCall],
  ['max_reallocation_assets', supply, supplyCall],
  ['max_reallocation_assets', supplyCollateral, supplyCollateralCall],
  ['max_reallocation_assets', withdrawCollateral, withdrawCollateralCall],
  ['max_reallocation_assets', repay, repayCall],
  ['max_approval_assets', borrow, borrowCall],
  ['max_approval_assets', withdraw, withdrawCall],
  ['max_approval_assets', withdrawCollateral, withdrawCollateralCall],
  ['max_approval_assets', refinance, refinanceCall],
] as const)(
  'error: %s is refused on an action that cannot enforce it (%#)',
  (field, intent, call) => {
    expect(() => verifyCalldata(limited(intent, { [field]: '100' }), [call])).toThrow(
      refused(field, CalldataUnsupportedError),
    );
  },
);

test('signature: an unusable Blue limit is refused before an authorization is returned', () => {
  const respond = (intent: CalldataIntent) =>
    verifyActionResponse(
      signedAction(
        {
          action: intent.action,
          action_id: 'act_1',
          account,
          chain_id: chainId,
          expires_at: deadline,
          status: 'signature_required',
          continuation: 'next',
          signatures: [
            {
              id: 'signature_0',
              kind: 'authorization',
              typed_data: {
                domain: { chainId, verifyingContract: getChainAddresses(chainId).blue },
                message: {
                  authorizer: account,
                  authorized: spender,
                  isAuthorized: true,
                  nonce: '0',
                  deadline: String(deadline),
                },
                primaryType: 'Authorization',
                types: {
                  Authorization: [
                    { name: 'authorizer', type: 'address' },
                    { name: 'authorized', type: 'address' },
                    { name: 'isAuthorized', type: 'bool' },
                    { name: 'nonce', type: 'uint256' },
                    { name: 'deadline', type: 'uint256' },
                  ],
                },
              },
            },
          ],
        },
        { intent, path: '/v0/actions/test', now: deadline - 600 },
      ),
    );
  const usable = { max_ltv: '1', max_reallocation_assets: '0' };
  expect(respond(limited(borrow, usable)).decision).toBe('signature_required');
  expect(respond(limited(borrow, { max_ltv: '0' })).decision).toBe('signature_required');
  for (const [field, value] of [
    ['max_ltv', 'x'],
    ['max_ltv', null],
    ['max_reallocation_assets', 'x'],
    ['max_reallocation_assets', maxUint256.toString()],
  ] as const) {
    expect(() => respond(limited(borrow, { ...usable, [field]: value }))).toThrow(refused(field));
  }
  const floors = { amount: { unit: 'all' }, min_shares: '1', min_assets: '1' };
  expect(respond(limited(withdraw, floors)).decision).toBe('signature_required');
  for (const field of ['min_shares', 'min_assets']) {
    expect(() => respond(limited(withdraw, { ...floors, [field]: '0' }))).toThrow(refused(field));
  }
  expect(() => respond(limited(borrow, { max_approval_assets: '100' }))).toThrow(
    refused('max_approval_assets', CalldataUnsupportedError),
  );
  expect(() => respond(limited(opening, { max_approval_assets: '0' }))).toThrow(
    refused('max_approval_assets'),
  );
});
