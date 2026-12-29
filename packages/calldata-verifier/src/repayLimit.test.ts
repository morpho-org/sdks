import type { Hex } from 'viem';

import { blueRepay, blueRepayWithdrawCollateral } from '@morpho-org/morpho-sdk';
import { blueBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { MarketParams } from '@morpho-org/morpho-sdk/blue/entities';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { decodeFunctionData, maxUint256 } from 'viem';
import { describe, expect, test } from 'vitest';

import {
  CalldataAmountError,
  CalldataFeeError,
  type CalldataIntent,
  CalldataRecipientError,
  CalldataTargetError,
  CalldataUnsupportedError,
  verifyActionResponse,
  verifyCalldata,
} from './index.js';
import { sdkCall } from './test/sdkCall.js';
import { signedAction } from './test/signedAction.js';

const chainId = 8453;
const account = '0x1000000000000000000000000000000000000001';
const other = '0x2000000000000000000000000000000000000002';
const spender = getChainAddresses(chainId).bundles?.blueBundlesV1;
const now = 1_800_000_000;
const expiresAt = now + 600;
const marketParams = new MarketParams({
  loanToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  collateralToken: '0x4200000000000000000000000000000000000006',
  oracle: other,
  irm: other,
  lltv: 860000000000000000n,
});
const intent = {
  action: 'blue.repay',
  chain_id: chainId,
  account,
  market: marketParams.id as Hex,
  market_params: {
    loan_token: marketParams.loanToken,
    collateral_token: marketParams.collateralToken,
    oracle: marketParams.oracle,
    irm: marketParams.irm,
    lltv: marketParams.lltv.toString(),
  },
  max_fee_bps: 0,
  amount: { unit: 'all' },
  funding: { type: 'erc20' },
  max_repay_assets: '1001',
} as const satisfies CalldataIntent;

const args = { userAddress: account, deadline: BigInt(expiresAt) } as const;
const market = { chainId, marketParams };
const repay = (amount: { repayShares: bigint } | { repayAssets: bigint }, maxRepayAssets: bigint) =>
  sdkCall(
    blueRepay({
      market,
      args: { ...args, repayAssets: 0n, repayShares: 0n, ...amount, maxRepayAssets },
    }),
  );

function respond(fields: Record<string, unknown>, value: string, message = {}, domain = {}) {
  const requested = { ...intent, ...fields } as unknown as CalldataIntent;
  return verifyActionResponse(
    signedAction(
      {
        action: 'blue.repay',
        action_id: 'act_1',
        account,
        chain_id: chainId,
        expires_at: expiresAt,
        status: 'signature_required',
        continuation: 'next',
        signatures: [
          {
            id: 'signature_0',
            kind: 'permit',
            typed_data: {
              domain: {
                name: 'USD Coin',
                version: '2',
                chainId,
                verifyingContract: marketParams.loanToken,
                ...domain,
              },
              message: {
                owner: account,
                spender,
                value,
                nonce: '0',
                deadline: String(expiresAt),
                ...message,
              },
              primaryType: 'Permit',
              types: {
                Permit: [
                  { name: 'owner', type: 'address' },
                  { name: 'spender', type: 'address' },
                  { name: 'value', type: 'uint256' },
                  { name: 'nonce', type: 'uint256' },
                  { name: 'deadline', type: 'uint256' },
                ],
              },
            },
          },
        ],
      },
      { intent: requested, path: '/v0/actions/test', now },
    ),
  );
}

describe('max_repay_assets on repay calls', () => {
  test('default', () => {
    for (const maximum of [1001n, 1n]) {
      const [call] = verifyCalldata(intent, [repay({ repayShares: maxUint256 }, maximum)]);
      expect(call?.args[3]).toBe(maximum);
    }
  });

  test('behavior: caps a repay in shares and one that withdraws collateral', () => {
    const shares = { ...intent, amount: { unit: 'shares', value: '7' } } as const;
    expect(verifyCalldata(shares, [repay({ repayShares: 7n }, 1001n)])).toHaveLength(1);
    expect(() => verifyCalldata(shares, [repay({ repayShares: 7n }, 1002n)])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'max_repay_assets' }),
    );
    const closing = { ...intent, collateral_amount: { unit: 'assets', value: '5' } } as const;
    const close = (maxRepayAssets: bigint) =>
      sdkCall(
        blueRepayWithdrawCollateral({
          market,
          args: {
            ...args,
            repayAssets: 0n,
            repayShares: maxUint256,
            maxRepayAssets,
            collateralAssets: 5n,
            maxLtv: marketParams.lltv / 2n,
          },
        }),
      );
    expect(verifyCalldata(closing, [close(1001n)])).toHaveLength(1);
    expect(() => verifyCalldata(closing, [close(1002n)])).toThrow(CalldataAmountError);
  });

  test.each([1002n, 50_000n, maxUint256])(
    'error: CalldataAmountError for a full repay that pulls %s above the cap',
    (maximum) => {
      const call = repay({ repayShares: maxUint256 }, maximum);
      expect(decodeFunctionData({ abi: blueBundlesV1Abi, data: call.data }).args?.[3]).toBe(
        maximum,
      );
      expect(() => verifyCalldata(intent, [call])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'max_repay_assets' }),
      );
    },
  );

  test('error: CalldataAmountError for an exact repay above the cap', () => {
    const exact = { ...intent, amount: { unit: 'assets', value: '1002' } } as const;
    expect(() => verifyCalldata(exact, [repay({ repayAssets: 1002n }, 1002n)])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'max_repay_assets' }),
    );
  });

  test.each(['0', '', '-1', '1.5', '0x10', maxUint256.toString(), (maxUint256 + 1n).toString()])(
    'error: CalldataAmountError for the unusable cap "%s"',
    (cap) => {
      expect(() =>
        verifyCalldata({ ...intent, max_repay_assets: cap }, [
          repay({ repayShares: maxUint256 }, 1n),
        ]),
      ).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'max_repay_assets' }),
      );
    },
  );

  test('error: CalldataAmountError for a null cap', () => {
    const nullable = { ...intent, max_repay_assets: null } as unknown as CalldataIntent;
    expect(() => verifyCalldata(nullable, [repay({ repayShares: maxUint256 }, 1n)])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'max_repay_assets' }),
    );
  });
});

describe('max_repay_assets on repay permits', () => {
  test('signature: a permit up to the cap is accepted for a repay in shares or all', () => {
    for (const amount of [{ unit: 'all' }, { unit: 'shares', value: '7' }]) {
      for (const value of ['1', '1001']) {
        expect(respond({ amount }, value).decision).toBe('signature_required');
      }
    }
  });

  test('signature: a permit of zero, above the cap or unlimited throws', () => {
    for (const amount of [{ unit: 'all' }, { unit: 'shares', value: '7' }]) {
      for (const value of ['0', '1002', '50000', maxUint256.toString()]) {
        expect(() => respond({ amount }, value)).toThrow(
          expect.objectContaining({ constructor: CalldataAmountError, field: 'signatures.value' }),
        );
      }
    }
  });

  test('signature: the cap also lowers the bound of an exact repay permit', () => {
    const exact = {
      amount: { unit: 'assets', value: '1000' },
      max_fee_bps: 50,
      referral_fee: { bps: 50, recipient: other },
    };
    expect(respond({ ...exact, max_repay_assets: '1002' }, '1002').decision).toBe(
      'signature_required',
    );
    for (const [cap, value] of [
      ['1002', '1003'],
      ['5000', '1006'],
    ] as const) {
      expect(() => respond({ ...exact, max_repay_assets: cap }, value)).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'signatures.value' }),
      );
    }
  });

  test('signature: a cap below an exact repay is refused before a permit or an authorization', () => {
    const exact = {
      ...intent,
      amount: { unit: 'assets', value: '1000' },
      collateral_amount: { unit: 'assets', value: '5' },
    } as const;
    const { blue } = getChainAddresses(chainId);
    const authorize = (cap: string) =>
      verifyActionResponse(
        signedAction(
          {
            action: 'blue.repay',
            action_id: 'act_1',
            account,
            chain_id: chainId,
            expires_at: expiresAt,
            status: 'signature_required',
            continuation: 'next',
            signatures: [
              {
                id: 'signature_0',
                kind: 'authorization',
                typed_data: {
                  domain: { chainId, verifyingContract: blue },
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
                  message: {
                    authorizer: account,
                    authorized: spender,
                    isAuthorized: true,
                    nonce: '3',
                    deadline: String(expiresAt),
                  },
                },
              },
            ],
          },
          { intent: { ...exact, max_repay_assets: cap }, path: '/v0/actions/test', now },
        ),
      );
    expect(authorize('1000').decision).toBe('signature_required');
    const refused = expect.objectContaining({
      constructor: CalldataAmountError,
      field: 'max_repay_assets',
    });
    expect(() => authorize('999')).toThrow(refused);
    expect(() => respond({ ...exact, max_repay_assets: '999' }, '1000')).toThrow(refused);
  });

  test('signature: a capped permit keeps every other permit check', () => {
    expect(() => respond({}, '1001', { spender: other })).toThrow(CalldataRecipientError);
    expect(() => respond({}, '1001', { owner: other })).toThrow(CalldataRecipientError);
    expect(() => respond({}, '1001', {}, { verifyingContract: other })).toThrow(
      CalldataTargetError,
    );
    expect(() => respond({ market_params: undefined }, '1001')).toThrow(
      expect.objectContaining({ constructor: CalldataUnsupportedError, field: 'market_params' }),
    );
    expect(() => respond({ max_repay_assets: undefined }, '1001')).toThrow(
      expect.objectContaining({ constructor: CalldataUnsupportedError, field: 'amount.unit' }),
    );
    expect(() =>
      respond({ max_fee_bps: 10_000, referral_fee: { bps: 10_000, recipient: other } }, '1001'),
    ).toThrow(expect.objectContaining({ constructor: CalldataFeeError, field: 'max_fee_bps' }));
    for (const cap of ['0', maxUint256.toString(), null]) {
      expect(() => respond({ max_repay_assets: cap }, '1')).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'max_repay_assets' }),
      );
    }
  });
});
