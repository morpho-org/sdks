import type { Address } from 'viem';

import { getChainAddresses } from '@morpho-org/morpho-ts';
import { marketParamsAbi } from '@morpho-org/morpho-ts/abis';
import { Buffer } from 'node:buffer';
import { encodeAbiParameters, hashTypedData, keccak256, maxUint256 } from 'viem';
import { describe, expect, expectTypeOf, test } from 'vitest';

import {
  CalldataAmountError,
  CalldataCallError,
  CalldataChainError,
  CalldataFeeError,
  type CalldataIntent,
  CalldataProofError,
  CalldataRecipientError,
  CalldataTargetError,
  CalldataUnsupportedError,
  verifyActionResponse,
} from './index.js';
import jwks from './test/action-proof-jwks.json' with { type: 'json' };
import vectors from './test/action-proof-vectors.json' with { type: 'json' };
import { signedAction } from './test/signedAction.js';

const chainId = 8453;
const chain = getChainAddresses(chainId);
const account: Address = '0x545b6Cc751F0C47C202694cf835db2E3C071400A';
const usdc: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const vault: Address = '0xbeef0e0834849aCC03f0089F01f4F1Eeb06873C9';
const other: Address = '0x0000000000000000000000000000000000000001';
const now = 1_800_000_000;
const expiresAt = now + 600;
const marketParams = {
  loan_token: usdc,
  collateral_token: '0x4200000000000000000000000000000000000006',
  oracle: '0x0000000000000000000000000000000000000002',
  irm: '0x0000000000000000000000000000000000000003',
  lltv: '860000000000000000',
} as const;
const market = keccak256(
  encodeAbiParameters(
    [marketParamsAbi],
    [
      {
        loanToken: marketParams.loan_token,
        collateralToken: marketParams.collateral_token,
        oracle: marketParams.oracle,
        irm: marketParams.irm,
        lltv: BigInt(marketParams.lltv),
      },
    ],
  ),
);

const deposit = {
  action: 'vault_v2.deposit',
  chain_id: chainId,
  account,
  vault,
  asset: usdc,
  max_fee_bps: 0,
  amount: { unit: 'assets', value: '1000000' },
  funding: { type: 'erc20' },
} as const satisfies CalldataIntent;

const permitTypes = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];

function permit(
  overrides: {
    domain?: Record<string, unknown>;
    message?: Record<string, unknown>;
    [key: string]: unknown;
  } = {},
) {
  const { domain, message, ...rest } = overrides;
  return {
    id: 'signature_0',
    kind: 'permit',
    typed_data: {
      domain: { name: 'USD Coin', version: '2', chainId, verifyingContract: usdc, ...domain },
      message: {
        owner: account,
        spender: chain.bundles?.vaultBundlesV1,
        value: '1000000',
        nonce: '0',
        deadline: String(expiresAt),
        ...message,
      },
      primaryType: 'Permit',
      types: { Permit: permitTypes },
    },
    ...rest,
  };
}

function authorization(message: Record<string, unknown> = {}) {
  return {
    id: 'signature_1',
    kind: 'authorization',
    typed_data: {
      domain: { chainId, verifyingContract: chain.blue },
      message: {
        authorizer: account,
        authorized: chain.bundles?.blueBundlesV1,
        isAuthorized: true,
        nonce: '3',
        deadline: String(expiresAt),
        ...message,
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
  };
}

function respond(
  intent: CalldataIntent,
  signatures: unknown,
  fields: Record<string, unknown> = {},
) {
  return verifyActionResponse(
    signedAction(
      {
        action: intent.action,
        action_id: 'act_1',
        account,
        chain_id: chainId,
        expires_at: expiresAt,
        status: 'signature_required',
        continuation: 'next',
        signatures,
        ...fields,
      },
      { intent, path: '/v0/actions/test', now },
    ),
  );
}

const blue = (action: string, fields: Record<string, unknown> = {}) =>
  ({
    action,
    chain_id: chainId,
    account,
    market,
    market_params: marketParams,
    max_fee_bps: 0,
    amount: { unit: 'assets', value: '1000' },
    funding: { type: 'erc20' },
    ...fields,
  }) as unknown as CalldataIntent;

describe('verifyActionResponse signature requests', () => {
  test('default', () => {
    const vector = vectors.proof_vectors.find(({ name }) => name === 'signature_required');
    if (!vector) throw new Error('Missing signature_required vector');
    const result = verifyActionResponse({
      intent: { ...deposit, slippage_bps: 50 },
      request: {
        method: vector.request.method,
        path: vector.request.path,
        contentType: vector.request.content_type,
        body: Buffer.from(vector.request.body_base64, 'base64'),
      },
      response: {
        status: vector.response.status,
        headers: vector.response.headers,
        body: Buffer.from(vector.response.body_base64, 'base64'),
      },
      jwks,
      now: vector.now,
    });
    expect(result.decision).toBe('signature_required');
    if (result.decision !== 'signature_required') return;
    expect(result.signatures).toHaveLength(1);
    expect(result.signatures[0]).toMatchObject({
      id: 'signature_0',
      kind: 'permit',
      typedData: {
        primaryType: 'Permit',
        domain: { chainId, verifyingContract: usdc, name: 'USD Coin', version: '2' },
        message: { owner: account, value: 1_000_000n, nonce: 106n },
      },
    });
    expect(Object.isFrozen(result.signatures[0]?.typedData.message)).toBe(true);
    expect(result.data).not.toHaveProperty('signatures');
    expect(result.data).not.toHaveProperty('calls');
    expect(result.signatures[0]?.typedData.types).toEqual({
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    });
    expect(hashTypedData(result.signatures[0]!.typedData)).toBe(
      '0x8b0c2fecac18f82d5c0e36a3bb40f875f7f102e07f9dce4a6e149f8bd7d43694',
    );
    expect(result.data.continuation).toBeTypeOf('string');
    expectTypeOf(result.data.continuation).toEqualTypeOf<string>();
  });

  test('behavior: accepts unlimited vault-share permits for the bundle the exit targets', () => {
    const shares = (spender: Address | undefined) =>
      permit({
        domain: { verifyingContract: vault },
        message: { spender, value: maxUint256.toString() },
      });
    const withdraw = {
      ...deposit,
      action: 'vault_v2.withdraw',
      amount: { unit: 'shares', value: '5' },
    };
    expect(
      respond(withdraw as CalldataIntent, [shares(chain.bundles?.vaultBundlesV1)]).decision,
    ).toBe('signature_required');
    const force = {
      ...deposit,
      action: 'vault_v2.force_withdraw',
      amount: { unit: 'assets', value: '5' },
    };
    expect(
      respond(force as CalldataIntent, [shares(chain.bundles?.vaultExitBundlesV1)]).decision,
    ).toBe('signature_required');
    expect(() => respond(force as CalldataIntent, [shares(chain.bundles?.vaultBundlesV1)])).toThrow(
      expect.objectContaining({ constructor: CalldataRecipientError, field: 'signatures.spender' }),
    );
  });

  test('behavior: checks Blue permits against the market parameters', () => {
    const spender = chain.bundles?.blueBundlesV1;
    const supply = blue('blue.supply');
    expect(respond(supply, [permit({ message: { spender, value: '1000' } })]).decision).toBe(
      'signature_required',
    );
    const collateral = blue('blue.supply_collateral');
    const weth = { verifyingContract: marketParams.collateral_token };
    expect(
      respond(collateral, [permit({ domain: weth, message: { spender, value: '1000' } })]).decision,
    ).toBe('signature_required');
    expect(() => respond(collateral, [permit({ message: { spender, value: '1000' } })])).toThrow(
      CalldataTargetError,
    );
    const borrow = blue('blue.borrow', { collateral_amount: { unit: 'assets', value: '7' } });
    const result = respond(borrow, [
      permit({ domain: weth, message: { spender, value: '7' } }),
      authorization(),
    ]);
    expect(result.decision).toBe('signature_required');
    if (result.decision !== 'signature_required') return;
    const granted = result.signatures[1]!.typedData;
    expect(granted.types).toEqual({
      Authorization: [
        { name: 'authorizer', type: 'address' },
        { name: 'authorized', type: 'address' },
        { name: 'isAuthorized', type: 'bool' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    });
    expect(hashTypedData(granted)).toBe(
      '0xa85d709eda5e2159c9beec6c940ef3c58b5117935cfd83562d7542f3ff6a63f0',
    );
  });

  test('error: CalldataUnsupportedError for a Blue permit with null market parameters', () => {
    const supply = blue('blue.supply', { market_params: null });
    expect(() =>
      respond(supply, [
        permit({ message: { spender: chain.bundles?.blueBundlesV1, value: '1000' } }),
      ]),
    ).toThrow(
      expect.objectContaining({ constructor: CalldataUnsupportedError, field: 'market_params' }),
    );
  });

  test('error: CalldataUnsupportedError for a Blue permit without market parameters', () => {
    const { market_params: _ignored, ...supply } = blue('blue.supply') as unknown as Record<
      string,
      unknown
    >;
    expect(() =>
      respond(supply as unknown as CalldataIntent, [
        permit({ message: { spender: chain.bundles?.blueBundlesV1, value: '1000' } }),
      ]),
    ).toThrow(
      expect.objectContaining({ constructor: CalldataUnsupportedError, field: 'market_params' }),
    );
  });

  test('error: CalldataTargetError for market parameters of another market', () => {
    const supply = blue('blue.supply', { market_params: { ...marketParams, lltv: '1' } });
    expect(() =>
      respond(supply, [
        permit({ message: { spender: chain.bundles?.blueBundlesV1, value: '1000' } }),
      ]),
    ).toThrow(
      expect.objectContaining({ constructor: CalldataTargetError, field: 'market_params' }),
    );
  });

  test.each([
    ['1005', true],
    ['1000', true],
    ['1006', false],
    ['999', false],
  ])('behavior: an asset-mode repay permit of %s is within the fee cap: %s', (value, ok) => {
    const repay = blue('blue.repay', {
      max_fee_bps: 50,
      referral_fee: { bps: 100, recipient: other },
    });
    const run = () =>
      respond(repay, [permit({ message: { spender: chain.bundles?.blueBundlesV1, value } })]);
    if (ok) {
      expect(run().decision).toBe('signature_required');
    } else {
      expect(run).toThrow(CalldataAmountError);
    }
  });

  test('error: CalldataFeeError for a repay permit at a 100% fee rate', () => {
    const repay = blue('blue.repay', {
      max_fee_bps: 10_000,
      referral_fee: { bps: 10_000, recipient: other },
    });
    expect(() =>
      respond(repay, [
        permit({ message: { spender: chain.bundles?.blueBundlesV1, value: '1000' } }),
      ]),
    ).toThrow(CalldataFeeError);
  });

  test('error: CalldataCallError for a Blue authorization on an action that does not use it', () => {
    expect(() => respond(blue('blue.supply'), [authorization()])).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'signatures' }),
    );
  });

  test.each([
    ['authorized', { authorized: other }, CalldataRecipientError],
    ['authorizer', { authorizer: other }, CalldataRecipientError],
    ['isAuthorized', { isAuthorized: false }, CalldataCallError],
  ] as const)('error: rejects an authorization with a tampered %s', (_name, message, error) => {
    expect(() => respond(blue('blue.withdraw'), [authorization(message)])).toThrow(error);
  });

  test.each([
    [
      'spender',
      permit({ message: { spender: other } }),
      CalldataRecipientError,
      'signatures.spender',
    ],
    ['owner', permit({ message: { owner: other } }), CalldataRecipientError, 'signatures.owner'],
    ['value', permit({ message: { value: '999999' } }), CalldataAmountError, 'signatures.value'],
    [
      'token',
      permit({ domain: { verifyingContract: other } }),
      CalldataTargetError,
      'signatures.typed_data.domain.verifyingContract',
    ],
    [
      'chain',
      permit({ domain: { chainId: 1 } }),
      CalldataChainError,
      'signatures.typed_data.domain.chainId',
    ],
    [
      'late deadline',
      permit({ message: { deadline: String(expiresAt + 1) } }),
      CalldataCallError,
      'signatures.deadline',
    ],
    [
      'past deadline',
      permit({ message: { deadline: String(now) } }),
      CalldataCallError,
      'signatures.deadline',
    ],
    ['kind', permit({ kind: 'permit2' }), CalldataUnsupportedError, 'signatures.kind'],
    ['extra field', permit({ extra: true }), CalldataCallError, 'response.signatures'],
  ] as const)('error: rejects a permit with a tampered %s', (_name, request, error, field) => {
    expect(() => respond(deposit, [request])).toThrow(
      expect.objectContaining({ constructor: error, field }),
    );
  });

  test('error: CalldataCallError for permit typed data with another primary type or fields', () => {
    const request = permit();
    const wrongType = {
      ...request,
      typed_data: { ...request.typed_data, primaryType: 'Transfer' },
    };
    const extraType = {
      ...request,
      typed_data: { ...request.typed_data, types: { Permit: permitTypes, Other: [] } },
    };
    const reordered = {
      ...request,
      typed_data: { ...request.typed_data, types: { Permit: [...permitTypes].reverse() } },
    };
    for (const tampered of [wrongType, extraType, reordered]) {
      expect(() => respond(deposit, [tampered])).toThrow(CalldataCallError);
    }
  });

  test.each([
    ['empty', []],
    ['missing', undefined],
  ])('error: CalldataCallError for %s signature requests', (_name, signatures) => {
    expect(() => respond(deposit, signatures)).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'response.signatures' }),
    );
  });

  test('error: CalldataCallError for duplicate ids or two permits', () => {
    expect(() => respond(deposit, [permit(), permit()])).toThrow(
      expect.objectContaining({ field: 'signatures.id' }),
    );
    expect(() => respond(deposit, [permit(), permit({ id: 'signature_9' })])).toThrow(
      expect.objectContaining({ field: 'signatures' }),
    );
  });

  test('error: CalldataCallError for a signature deadline after the intent expiry', () => {
    const cutoff = expiresAt - 100;
    const late = expect.objectContaining({
      constructor: CalldataCallError,
      field: 'signatures.deadline',
    });
    expect(() => respond({ ...deposit, expires_at: cutoff }, [permit()])).toThrow(late);
    expect(() => respond(blue('blue.withdraw', { expires_at: cutoff }), [authorization()])).toThrow(
      late,
    );
    const onTime = permit({ message: { deadline: String(cutoff) } });
    expect(respond({ ...deposit, expires_at: cutoff }, [onTime]).decision).toBe(
      'signature_required',
    );
    expect(() =>
      respond({ ...deposit, expires_at: 1.5 } as unknown as CalldataIntent, [onTime]),
    ).toThrow(expect.objectContaining({ constructor: CalldataCallError, field: 'expires_at' }));
  });

  test('error: CalldataCallError for an expired signature_required response', () => {
    expect(() => respond(deposit, [permit()], { expires_at: now })).toThrow(
      expect.objectContaining({ field: 'response.expires_at' }),
    );
  });

  test.each([
    ['missing', undefined],
    ['empty', ''],
    ['number', 1],
  ])('error: CalldataCallError for a %s continuation', (_name, continuation) => {
    expect(() => respond(deposit, [permit()], { continuation })).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'response.continuation' }),
    );
  });

  test('error: CalldataProofError for signature requests changed after signing', () => {
    const input = signedAction(
      {
        action: deposit.action,
        action_id: 'act_1',
        account,
        chain_id: chainId,
        expires_at: expiresAt,
        status: 'signature_required',
        signatures: [permit()],
      },
      { intent: deposit, path: '/v0/actions/test', now },
    );
    const body = Buffer.from(
      Buffer.from(input.response.body)
        .toString()
        .replace(chain.bundles?.vaultBundlesV1 ?? '', other),
    );
    expect(() => verifyActionResponse({ ...input, response: { ...input.response, body } })).toThrow(
      CalldataProofError,
    );
  });

  test('behavior: reads a zero-padded intent amount like the call checks', () => {
    const padded = { ...deposit, amount: { unit: 'assets', value: '01000000' } } as const;
    expect(respond(padded, [permit()]).decision).toBe('signature_required');
  });

  test('error: CalldataCallError for a share permit on a force-withdraw of all', () => {
    const force = { ...deposit, action: 'vault_v2.force_withdraw', amount: { unit: 'all' } };
    const shares = permit({
      domain: { verifyingContract: vault },
      message: { spender: chain.bundles?.vaultExitBundlesV1, value: maxUint256.toString() },
    });
    expect(() => respond(force as CalldataIntent, [shares])).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'signatures' }),
    );
  });

  test('error: CalldataCallError for signature requests when the intent sets signature_mode none', () => {
    expect(() => respond({ ...deposit, signature_mode: 'none' }, [permit()])).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'signature_mode' }),
    );
  });

  test('behavior: a Blue authorization is accepted for a repay only when it withdraws collateral', () => {
    expect(() => respond(blue('blue.repay'), [authorization()])).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'signatures' }),
    );
    const withdrawing = blue('blue.repay', { collateral_amount: { unit: 'assets', value: '5' } });
    expect(respond(withdrawing, [authorization()]).decision).toBe('signature_required');
  });

  test('error: CalldataCallError for an EIP712Domain declaration with a repeated or missing entry', () => {
    const request = permit();
    const declared = (entries: { name: string; type: string }[]) => ({
      ...request,
      typed_data: {
        ...request.typed_data,
        types: { ...request.typed_data.types, EIP712Domain: entries },
      },
    });
    const name = { name: 'name', type: 'string' };
    const version = { name: 'version', type: 'string' };
    const chainIdEntry = { name: 'chainId', type: 'uint256' };
    const contract = { name: 'verifyingContract', type: 'address' };
    expect(respond(deposit, [declared([name, version, chainIdEntry, contract])]).decision).toBe(
      'signature_required',
    );
    for (const entries of [
      [name, version, chainIdEntry, chainIdEntry],
      [name, version, chainIdEntry],
    ]) {
      expect(() => respond(deposit, [declared(entries)])).toThrow(
        expect.objectContaining({
          constructor: CalldataCallError,
          field: 'signatures.typed_data.types',
        }),
      );
    }
  });

  test('behavior: accepts market parameters in any address casing', () => {
    const mixed = { ...marketParams, loan_token: usdc.replace('fCD6', 'FCD6') };
    const supply = blue('blue.supply', { market_params: mixed });
    expect(
      respond(supply, [
        permit({ message: { spender: chain.bundles?.blueBundlesV1, value: '1000' } }),
      ]).decision,
    ).toBe('signature_required');
  });

  test('error: CalldataFeeError for a repay referral rate the call rule refuses, even when capped', () => {
    const repay = blue('blue.repay', {
      max_fee_bps: 50,
      referral_fee: { bps: 10_001, recipient: other },
    });
    expect(() =>
      respond(repay, [
        permit({ message: { spender: chain.bundles?.blueBundlesV1, value: '1000' } }),
      ]),
    ).toThrow(
      expect.objectContaining({ constructor: CalldataFeeError, field: 'referral_fee.bps' }),
    );
  });

  test('error: CalldataCallError for a repay authorization with a zero collateral amount', () => {
    const repay = blue('blue.repay', { collateral_amount: { unit: 'assets', value: '0' } });
    expect(() => respond(repay, [authorization()])).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'signatures' }),
    );
  });

  test('error: CalldataUnsupportedError for a permit on a full or share-mode repay', () => {
    const spender = chain.bundles?.blueBundlesV1;
    for (const amount of [{ unit: 'all' }, { unit: 'shares', value: '7' }]) {
      const repay = blue('blue.repay', { amount });
      expect(() => respond(repay, [permit({ message: { spender, value: '123456' } })])).toThrow(
        expect.objectContaining({ constructor: CalldataUnsupportedError, field: 'amount.unit' }),
      );
    }
  });

  test('error: CalldataAmountError for a zero share permit or fewer shares than an exact withdrawal', () => {
    const shares = (value: string) =>
      permit({ domain: { verifyingContract: vault }, message: { value } });
    const withdraw = {
      ...deposit,
      action: 'vault_v2.withdraw',
      amount: { unit: 'shares', value: '5' },
    } as unknown as CalldataIntent;
    expect(respond(withdraw, [shares('5')]).decision).toBe('signature_required');
    for (const value of ['4', '0']) {
      expect(() => respond(withdraw, [shares(value)])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'signatures.value' }),
      );
    }
  });

  test('error: CalldataFeeError for signature requests when max_fee_bps is out of range', () => {
    expect(() => respond({ ...deposit, max_fee_bps: 10_001 }, [permit()])).toThrow(
      expect.objectContaining({ constructor: CalldataFeeError, field: 'max_fee_bps' }),
    );
  });

  test('error: CalldataAmountError for a share permit on a zero or malformed vault exit amount', () => {
    const shares = permit({
      domain: { verifyingContract: vault },
      message: { value: maxUint256.toString() },
    });
    const exit = permit({
      domain: { verifyingContract: vault },
      message: { spender: chain.bundles?.vaultExitBundlesV1, value: maxUint256.toString() },
    });
    for (const [action, amount, request, field] of [
      ['vault_v2.withdraw', { unit: 'shares', value: '0' }, shares, 'amount'],
      ['vault_v2.withdraw', { unit: 'assets', value: '0' }, shares, 'amount'],
      ['vault_v2.force_withdraw', { unit: 'assets', value: '0' }, exit, 'amount'],
      ['vault_v2.redeem_in_kind', { unit: 'shares', value: '5' }, exit, 'amount.unit'],
    ] as const) {
      const intent = { ...deposit, action, amount } as unknown as CalldataIntent;
      expect(() => respond(intent, [request])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field }),
      );
    }
  });

  test('error: CalldataTargetError for a deposit permit without a vault', () => {
    for (const action of ['vault_v1.deposit', 'vault_v2.deposit']) {
      const { vault: _ignored, ...rest } = deposit as unknown as Record<string, unknown>;
      const intent = { ...rest, action } as unknown as CalldataIntent;
      expect(() => respond(intent, [permit()])).toThrow(
        expect.objectContaining({ constructor: CalldataTargetError, field: 'vault' }),
      );
    }
  });

  test('error: CalldataTargetError for a deposit permit on a zero or malformed vault', () => {
    for (const bad of ['0x0000000000000000000000000000000000000000', '0x1234']) {
      const intent = { ...deposit, vault: bad } as unknown as CalldataIntent;
      expect(() => respond(intent, [permit()])).toThrow(
        expect.objectContaining({ constructor: CalldataTargetError, field: 'vault' }),
      );
    }
  });

  test('error: CalldataFeeError for a repay permit with a null referral fee', () => {
    const repay = blue('blue.repay', { referral_fee: null });
    const spender = chain.bundles?.blueBundlesV1;
    expect(() => respond(repay, [permit({ message: { spender, value: '1000' } })])).toThrow(
      expect.objectContaining({ constructor: CalldataFeeError, field: 'referral_fee.bps' }),
    );
  });

  test('error: CalldataFeeError for a repay authorization with a referral rate the call rule refuses', () => {
    const collateral = { unit: 'assets', value: '5' };
    for (const [referral, maxFee, field] of [
      [null, 50, 'referral_fee.bps'],
      [{ bps: 10_001, recipient: account }, 50, 'referral_fee.bps'],
      [{ bps: 10_000, recipient: account }, 10_000, 'max_fee_bps'],
    ] as const) {
      const repay = blue('blue.repay', {
        collateral_amount: collateral,
        referral_fee: referral,
        max_fee_bps: maxFee,
      });
      expect(() => respond(repay, [authorization()])).toThrow(
        expect.objectContaining({ constructor: CalldataFeeError, field }),
      );
    }
  });

  test('error: CalldataAmountError for a Blue authorization on an amount the call rule refuses', () => {
    const collateral = { unit: 'assets', value: '5' };
    for (const [action, fields, field] of [
      [
        'blue.repay',
        { collateral_amount: collateral, amount: { unit: 'assets', value: '0' } },
        'amount',
      ],
      ['blue.withdraw', { amount: { unit: 'shares', value: '0' } }, 'amount'],
      ['blue.borrow', { amount: { unit: 'shares', value: '5' } }, 'amount.unit'],
      ['blue.borrow', { collateral_amount: { unit: 'assets', value: '0' } }, 'collateral_amount'],
    ] as const) {
      expect(() => respond(blue(action, fields), [authorization()])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field }),
      );
    }
  });

  test('error: CalldataTargetError for a permit on a zero token address', () => {
    const zero = '0x0000000000000000000000000000000000000000';
    const intent = { ...deposit, asset: zero } as unknown as CalldataIntent;
    expect(() => respond(intent, [permit({ domain: { verifyingContract: zero } })])).toThrow(
      expect.objectContaining({
        constructor: CalldataTargetError,
        field: 'signatures.typed_data.domain.verifyingContract',
      }),
    );
  });

  test('error: CalldataAmountError for a borrow collateral permit on a zero borrow amount', () => {
    const borrow = blue('blue.borrow', {
      amount: { unit: 'assets', value: '0' },
      collateral_amount: { unit: 'assets', value: '7' },
    });
    const request = permit({
      domain: { verifyingContract: marketParams.collateral_token },
      message: { spender: chain.bundles?.blueBundlesV1, value: '7' },
    });
    expect(() => respond(borrow, [request])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'amount' }),
    );
  });

  test('behavior: a repay authorization refuses the full-repay share sentinel and accepts all', () => {
    const collateral = { unit: 'assets', value: '5' };
    const sentinel = blue('blue.repay', {
      collateral_amount: collateral,
      amount: { unit: 'shares', value: maxUint256.toString() },
    });
    expect(() => respond(sentinel, [authorization()])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'amount' }),
    );
    const all = blue('blue.repay', { collateral_amount: collateral, amount: { unit: 'all' } });
    expect(respond(all, [authorization()]).decision).toBe('signature_required');
  });

  test('error: CalldataAmountError for a repay loan permit with a zero collateral amount', () => {
    const repay = blue('blue.repay', { collateral_amount: { unit: 'assets', value: '0' } });
    const request = permit({ message: { spender: chain.bundles?.blueBundlesV1, value: '1000' } });
    expect(() => respond(repay, [request])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'collateral_amount' }),
    );
  });

  test('error: CalldataTargetError for an authorization on another contract than Blue', () => {
    const request = authorization();
    const typed = { ...request.typed_data, domain: { chainId, verifyingContract: usdc } };
    const withdraw = blue('blue.withdraw');
    expect(() => respond(withdraw, [{ ...request, typed_data: typed }])).toThrow(
      expect.objectContaining({
        constructor: CalldataTargetError,
        field: 'signatures.typed_data.domain.verifyingContract',
      }),
    );
  });

  test('error: CalldataCallError for a permit nonce above uint256', () => {
    const request = permit({ message: { nonce: (maxUint256 + 1n).toString() } });
    expect(() => respond(deposit, [request])).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'signatures.nonce' }),
    );
  });

  // Same loan and collateral tokens at another LLTV: the builder refuses a refinance into the source market.
  const otherMarket = keccak256(
    encodeAbiParameters(
      [marketParamsAbi],
      [
        {
          loanToken: marketParams.loan_token,
          collateralToken: marketParams.collateral_token,
          oracle: marketParams.oracle,
          irm: marketParams.irm,
          lltv: 770000000000000000n,
        },
      ],
    ),
  );
  test.each([
    ['blue.refinance', { destination_market: `${chainId}:${otherMarket}` }],
    ['blue.withdraw_collateral', {}],
  ] as const)('behavior: %s returns the checked Blue authorization', (action, fields) => {
    const result = respond(blue(action, fields), [authorization()]);
    expect(result.decision).toBe('signature_required');
    if (result.decision !== 'signature_required') return;
    expect(result.signatures).toHaveLength(1);
    expect(result.signatures[0]).toMatchObject({
      id: 'signature_1',
      kind: 'authorization',
      typedData: {
        primaryType: 'Authorization',
        domain: { chainId, verifyingContract: chain.blue },
        message: {
          authorizer: account,
          authorized: chain.bundles?.blueBundlesV1,
          isAuthorized: true,
          nonce: 3n,
          deadline: BigInt(expiresAt),
        },
      },
    });
  });

  test('error: CalldataFeeError for a reallocation cap or referral rate the call rule refuses', () => {
    const refinance = { destination_market: `${chainId}:${market}` };
    for (const [intent, request] of [
      [blue('blue.borrow', { max_reallocation_penalty_bps: 201 }), authorization()],
      [blue('blue.withdraw', { max_reallocation_penalty_bps: 201 }), authorization()],
      [
        blue('blue.refinance', { ...refinance, max_reallocation_penalty_bps: 201 }),
        authorization(),
      ],
      [blue('blue.borrow', { max_reallocation_penalty_bps: null }), authorization()],
    ] as const) {
      expect(() => respond(intent, [request])).toThrow(
        expect.objectContaining({
          constructor: CalldataFeeError,
          field: 'max_reallocation_penalty_bps',
        }),
      );
    }
    const referral = { ...deposit, referral_fee: { bps: 10_001, recipient: account } };
    expect(() => respond(referral as unknown as CalldataIntent, [permit()])).toThrow(
      expect.objectContaining({ constructor: CalldataFeeError, field: 'referral_fee.bps' }),
    );
  });

  test('error: CalldataTargetError for a malformed market or destination market', () => {
    expect(() =>
      respond(blue('blue.withdraw', { market: 'not-a-market' }), [authorization()]),
    ).toThrow(expect.objectContaining({ constructor: CalldataTargetError, field: 'market' }));
    for (const destination of [`1:${market}`, `${chainId}:${market}:x`]) {
      const refinance = blue('blue.refinance', { destination_market: destination });
      expect(() => respond(refinance, [authorization()])).toThrow(
        expect.objectContaining({ constructor: CalldataTargetError, field: 'destination_market' }),
      );
    }
    const exit = permit({
      domain: { verifyingContract: vault },
      message: { spender: chain.bundles?.vaultExitBundlesV1, value: maxUint256.toString() },
    });
    for (const selector of [`1:${market}`, market, `${chainId}:${market}:x`]) {
      const redeem = {
        ...deposit,
        action: 'vault_v2.redeem_in_kind',
        market: selector,
      } as unknown as CalldataIntent;
      expect(() => respond(redeem, [exit])).toThrow(
        expect.objectContaining({ constructor: CalldataTargetError, field: 'market' }),
      );
    }
    const redeem = {
      ...deposit,
      action: 'vault_v2.redeem_in_kind',
      market: `${chainId}:${market.replace('0x', '0X')}`,
    } as unknown as CalldataIntent;
    expect(respond(redeem, [exit]).decision).toBe('signature_required');
    const uppercase = blue('blue.withdraw', { market: market.replace('0x', '0X') });
    expect(respond(uppercase, [authorization()]).decision).toBe('signature_required');
  });

  test('error: CalldataTargetError for a vault share permit on a malformed asset', () => {
    const shares = permit({
      domain: { verifyingContract: vault },
      message: { value: maxUint256.toString() },
    });
    const withdraw = {
      ...deposit,
      action: 'vault_v2.withdraw',
      asset: '0x1234',
      amount: { unit: 'all' },
    } as unknown as CalldataIntent;
    expect(() => respond(withdraw, [shares])).toThrow(
      expect.objectContaining({ constructor: CalldataTargetError, field: 'asset' }),
    );
  });

  test('behavior: a repay permit carries no referral fee without a valid fee recipient', () => {
    for (const referral of [{ bps: 100 }, { bps: 100, recipient: '0x1234' }]) {
      const repay = blue('blue.repay', { max_fee_bps: 50, referral_fee: referral });
      const run = (value: string) =>
        respond(repay, [permit({ message: { spender: chain.bundles?.blueBundlesV1, value } })]);
      expect(run('1000').decision).toBe('signature_required');
      expect(() => run('1005')).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'signatures.value' }),
      );
    }
  });

  test('error: CalldataChainError for a non-positive chain before the registry lookup', () => {
    for (const chain_id of [0, -1]) {
      const intent = { ...deposit, chain_id } as unknown as CalldataIntent;
      const error = (() => {
        try {
          respond(intent, [permit()], { chain_id });
        } catch (caught) {
          return caught;
        }
        return undefined;
      })();
      expect(error).toBeInstanceOf(CalldataChainError);
      expect(error).toMatchObject({ field: 'chain_id' });
      // Refused before the registry lookup, so no lookup failure is attached.
      expect((error as Error).cause).toBeUndefined();
    }
  });

  test('error: CalldataUnsupportedError for a full or share-mode repay permit without market parameters', () => {
    for (const amount of [{ unit: 'all' }, { unit: 'shares', value: '7' }]) {
      const { market_params: _ignored, ...repay } = blue('blue.repay', {
        amount,
      }) as unknown as Record<string, unknown>;
      const request = permit({ message: { spender: chain.bundles?.blueBundlesV1, value: '1000' } });
      expect(() => respond(repay as unknown as CalldataIntent, [request])).toThrow(
        expect.objectContaining({ constructor: CalldataUnsupportedError, field: 'amount.unit' }),
      );
    }
  });
});
