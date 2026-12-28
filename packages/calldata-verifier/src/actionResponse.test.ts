import type { Hex } from 'viem';

import { MarketUtils } from '@morpho-org/midnight-sdk';
import { midnightRedeem } from '@morpho-org/morpho-sdk';
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, test } from 'vitest';

import {
  ACTIONS_API_VERSION,
  type ActionResponseInput,
  CalldataAmountError,
  CalldataCallError,
  CalldataChainError,
  type CalldataIntent,
  CalldataProofError,
  CalldataRecipientError,
  verifyActionResponse,
} from './index.js';
import jwks from './test/action-proof-jwks.json' with { type: 'json' };
import vectors from './test/action-proof-vectors.json' with { type: 'json' };
import { account, chainId, market } from './test/midnightSdk.js';
import { sdkCall } from './test/sdkCall.js';

type Vector = (typeof vectors.proof_vectors)[number];

const intent = {
  action: 'vault_v2.deposit',
  account: '0x545b6Cc751F0C47C202694cf835db2E3C071400A',
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  vault: '0xbeef0e0834849aCC03f0089F01f4F1Eeb06873C9',
  chain_id: 8453,
  max_fee_bps: 0,
  amount: { unit: 'assets', value: '1000000' },
  funding: { type: 'erc20' },
  slippage_bps: 50,
} as const satisfies CalldataIntent;

function fromVector(
  vector: Vector,
  overrides: Partial<ActionResponseInput> = {},
): ActionResponseInput {
  return {
    intent,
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
    jwks: vector.jwks ?? jwks,
    now: vector.now,
    ...overrides,
  };
}

function findVector(name: string): Vector {
  const found = vectors.proof_vectors.find((entry) => entry.name === name);
  if (!found) throw new Error(`Missing vector ${name}`);
  return found;
}

const signingKey = generateKeyPairSync('ml-dsa-65');
const kid = 'test-actions';
const now = 1_800_000_000;
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('base64url');

function decisionOf(data: Record<string, unknown>) {
  const simulation = (data.simulation as { status?: unknown } | undefined)?.status;
  if (data.status === 'signature_required') return 'signature_required';
  if (data.status === 'prepared' && simulation === 'success') return 'approved';
  if (data.status === 'simulation_unavailable' && simulation === 'unavailable')
    return 'unsimulated';
  return 'rejected';
}

/** Signs an exchange with a throwaway ML-DSA-65 key, so a test controls every response field. */
function signed(
  data: Record<string, unknown>,
  {
    path = findVector('approved_prepared_success').request.path,
    requestBody = Buffer.from('{}'),
    actionIntent = intent as CalldataIntent,
    extra = {},
  }: {
    path?: string;
    requestBody?: Uint8Array;
    actionIntent?: CalldataIntent;
    extra?: Record<string, unknown>;
  } = {},
): ActionResponseInput {
  const body = Buffer.from(JSON.stringify({ data, ...extra }));
  const header = encode({ alg: 'ML-DSA-65', typ: 'morpho-action-proof+jwt', kid });
  const payload = encode({
    iss: 'https://api.morpho.org/v0/actions',
    aud: 'morpho-actions-client',
    sub: 'action-response',
    iat: now,
    exp: now + 60,
    request_id: 'req_1',
    action_id: data.action_id,
    action: data.action,
    decision: decisionOf(data),
    api_version: ACTIONS_API_VERSION,
    request: {
      method: 'POST',
      target: path,
      content_type: 'application/json',
      body_sha256: digest(requestBody),
    },
    response: { status: 200, content_type: 'application/json', body_sha256: digest(body) },
  });
  const input = `${header}.${payload}`;
  const signature = sign(null, Buffer.from(input), signingKey.privateKey).toString('base64url');
  return {
    intent: actionIntent,
    request: { method: 'POST', path, contentType: 'application/json', body: requestBody },
    response: {
      status: 200,
      headers: new Headers({
        'Content-Type': 'application/json',
        'X-Request-Id': 'req_1',
        'Morpho-Action-Proof': `${input}.${signature}`,
      }),
      body,
    },
    jwks: { keys: [{ ...signingKey.publicKey.export({ format: 'jwk' }), kid }] },
    now,
  };
}

const approvedData = (): Record<string, unknown> => {
  const { data } = JSON.parse(
    Buffer.from(findVector('approved_prepared_success').response.body_base64, 'base64').toString(),
  ) as { data: Record<string, unknown> };
  return { ...data, expires_at: now + 600 };
};

describe('verifyActionResponse', () => {
  test('default', () => {
    const input = fromVector(findVector('approved_prepared_success'));
    const result = verifyActionResponse(input);
    const { data } = JSON.parse(Buffer.from(input.response.body).toString()) as {
      data: { calls: { data: Hex }[]; expires_at: number };
    };

    expect(result.decision).toBe('approved');
    if (result.decision !== 'approved') return;
    expect(result.calls.map(({ call }) => call.data)).toEqual(data.calls.map((call) => call.data));
    expect(Object.isFrozen(result.data)).toBe(true);
    const expiresAt: number = result.data.expires_at;
    expect(expiresAt).toBe(data.expires_at);
    expect(Object.isFrozen(result.data.simulation)).toBe(true);
    expect(result.data).not.toHaveProperty('calls');
    expect(result.data).not.toHaveProperty('signatures');
  });

  test('behavior: reads headers from a Fetch Headers object', () => {
    const input = fromVector(findVector('approved_prepared_success'));
    const headers = new Headers(input.response.headers as Record<string, string>);
    expect(
      verifyActionResponse({ ...input, response: { ...input.response, headers } }).decision,
    ).toBe('approved');
  });

  test.each(['rejected_simulation_failed', 'unsimulated_calldata'])(
    'behavior: %s exposes no calls',
    (name) => {
      const result = verifyActionResponse(fromVector(findVector(name)));
      expect(result.decision).toBe(findVector(name).expected.decision);
      expect(result).not.toHaveProperty('calls');
      expect(result.data).not.toHaveProperty('calls');
      expect(result.data.action_id).toBeTypeOf('string');
    },
  );

  test('behavior: verifies a Midnight withdraw answered as a face-value redeem', () => {
    const withdraw = {
      chain_id: chainId,
      account,
      market: MarketUtils.toId(market) as Hex,
      max_fee_bps: 0,
      action: 'midnight.withdraw',
      amount: { unit: 'units', value: '10' },
      guard: { type: 'min_assets', value: '9' },
    } as const satisfies CalldataIntent;
    const path = `/v0/actions/midnight/markets/${chainId}:${withdraw.market}/withdraw`;
    const data = {
      action: 'midnight.redeem',
      action_id: 'act_1',
      account,
      chain_id: chainId,
      expires_at: now + 600,
      status: 'prepared',
      simulation: { status: 'success' },
      calls: [sdkCall(midnightRedeem({ chainId, market, units: 10n, onBehalf: account }))],
    };

    expect(verifyActionResponse(signed(data, { path, actionIntent: withdraw })).decision).toBe(
      'approved',
    );
    const exactAssets = {
      ...withdraw,
      amount: { unit: 'assets', value: '10' },
      guard: { type: 'max_units', value: '10' },
    } as const satisfies CalldataIntent;
    expect(verifyActionResponse(signed(data, { path, actionIntent: exactAssets })).decision).toBe(
      'approved',
    );
    expect(() =>
      verifyActionResponse(
        signed(data, { path: path.replace('/withdraw', '/redeem'), actionIntent: withdraw }),
      ),
    ).toThrow(expect.objectContaining({ name: 'CalldataCallError', field: 'response.action' }));
    const { guard: _guard, ...unguarded } = withdraw;
    for (const unbound of [
      { ...withdraw, referral_fee: { bps: 10, recipient: account } },
      unguarded,
      { ...withdraw, guard: { type: 'max_units', value: '10' } },
    ]) {
      expect(() =>
        verifyActionResponse(
          signed(data, { path, actionIntent: unbound as unknown as CalldataIntent }),
        ),
      ).toThrow(expect.objectContaining({ name: 'CalldataCallError', field: 'response.action' }));
    }
  });

  test.each(vectors.proof_vectors.filter(({ expected }) => !expected.accepted))(
    'error: CalldataProofError for $name',
    (entry) => {
      expect(() => verifyActionResponse(fromVector(entry))).toThrow(CalldataProofError);
    },
  );

  test('behavior: an unsimulated response with signed calls returns none of them', () => {
    const result = verifyActionResponse(
      signed({
        ...approvedData(),
        status: 'simulation_unavailable',
        simulation: { status: 'unavailable' },
      }),
    );
    expect(result.decision).toBe('unsimulated');
    expect(result).not.toHaveProperty('calls');
    expect(result.data).not.toHaveProperty('calls');
  });

  test('error: CalldataProofError for calls tampered after signing', () => {
    const input = signed(approvedData());
    const { data } = JSON.parse(Buffer.from(input.response.body).toString()) as {
      data: { calls: { to: string }[] };
    };
    data.calls[0] = { ...data.calls[0], to: '0x0000000000000000000000000000000000000001' };
    expect(() =>
      verifyActionResponse({
        ...input,
        response: { ...input.response, body: Buffer.from(JSON.stringify({ data })) },
      }),
    ).toThrow(CalldataProofError);
  });

  test('error: CalldataProofError without a proof header', () => {
    const input = signed(approvedData());
    const headers = new Headers(input.response.headers as Headers);
    headers.delete('Morpho-Action-Proof');
    expect(() =>
      verifyActionResponse({ ...input, response: { ...input.response, headers } }),
    ).toThrow(CalldataProofError);
  });

  test('error: CalldataCallError when the response answers another action', () => {
    expect(() =>
      verifyActionResponse(
        fromVector(findVector('approved_prepared_success'), {
          intent: { ...intent, action: 'vault_v2.withdraw' } as CalldataIntent,
        }),
      ),
    ).toThrow(expect.objectContaining({ name: 'CalldataCallError', field: 'response.action' }));
  });

  test('error: CalldataChainError when the response is for another chain', () => {
    expect(() =>
      verifyActionResponse(
        fromVector(findVector('approved_prepared_success'), { intent: { ...intent, chain_id: 1 } }),
      ),
    ).toThrow(expect.objectContaining({ name: 'CalldataChainError', field: 'response.chain_id' }));
  });

  test('error: CalldataRecipientError when the response is for another account', () => {
    expect(() =>
      verifyActionResponse(
        fromVector(findVector('approved_prepared_success'), {
          intent: { ...intent, account: '0x0000000000000000000000000000000000000001' },
        }),
      ),
    ).toThrow(
      expect.objectContaining({ constructor: CalldataRecipientError, field: 'response.account' }),
    );
  });

  test.each([now, now - 1, undefined, now + 0.5])(
    'error: CalldataCallError for an approved response expiring at %s',
    (expiresAt) => {
      expect(() =>
        verifyActionResponse(signed({ ...approvedData(), expires_at: expiresAt })),
      ).toThrow(
        expect.objectContaining({ name: 'CalldataCallError', field: 'response.expires_at' }),
      );
    },
  );

  test.each([undefined, 'calls', [{ id: 'call_0' }]])(
    'error: CalldataCallError for malformed calls %j',
    (calls) => {
      expect(() => verifyActionResponse(signed({ ...approvedData(), calls }))).toThrow(
        expect.objectContaining({ name: 'CalldataCallError', field: 'response.calls' }),
      );
    },
  );

  test('error: a signed call that exceeds the intent fails the call checks', () => {
    const input = signed(approvedData());
    expect(() =>
      verifyActionResponse({
        ...input,
        intent: { ...intent, amount: { unit: 'assets', value: '999999' } },
      }),
    ).toThrow(CalldataAmountError);
  });

  test('behavior: a signature request returns its checked typed data and no raw signatures', () => {
    const result = verifyActionResponse(fromVector(findVector('signature_required')));
    expect(result.decision).toBe('signature_required');
    expect(result.data).not.toHaveProperty('signatures');
  });

  test('error: CalldataChainError rejects a non-integer signed chain', () => {
    expect(() => verifyActionResponse(signed({ ...approvedData(), chain_id: '8453' }))).toThrow(
      CalldataChainError,
    );
  });

  test('error: CalldataCallError is not raised for proof failures', () => {
    const input = signed(approvedData());
    expect(() => verifyActionResponse({ ...input, jwks: { keys: [] } })).toThrow(
      CalldataProofError,
    );
    expect(() => verifyActionResponse({ ...input, jwks: { keys: [] } })).not.toThrow(
      CalldataCallError,
    );
  });

  test.each([
    'approved_prepared_success',
    'signature_required',
    'unsimulated_calldata',
    'rejected_simulation_failed',
  ])('error: CalldataProofError for %s with an invalid signature', (name) => {
    const input = fromVector(findVector(name));
    const headers = new Headers(input.response.headers as Record<string, string>);
    const proof = headers.get('Morpho-Action-Proof') ?? '';
    const flipped = proof.endsWith('A') ? 'B' : 'A';
    headers.set('Morpho-Action-Proof', `${proof.slice(0, -1)}${flipped}`);
    expect(() =>
      verifyActionResponse({ ...input, response: { ...input.response, headers } }),
    ).toThrow(expect.objectContaining({ name: 'CalldataProofError', field: 'proof.signature' }));
  });

  test.each([undefined, null])(
    'error: CalldataAmountError for a Midnight withdraw answered as a redeem with amount %s',
    (amount) => {
      const withdraw = {
        chain_id: chainId,
        account,
        market: MarketUtils.toId(market) as Hex,
        max_fee_bps: 0,
        action: 'midnight.withdraw',
        amount,
      } as unknown as CalldataIntent;
      const path = `/v0/actions/midnight/markets/${chainId}:${MarketUtils.toId(market)}/withdraw`;
      const data = {
        action: 'midnight.redeem',
        action_id: 'act_1',
        account,
        chain_id: chainId,
        expires_at: now + 600,
        status: 'prepared',
        simulation: { status: 'success' },
        calls: [],
      };
      expect(() => verifyActionResponse(signed(data, { path, actionIntent: withdraw }))).toThrow(
        expect.objectContaining({ name: 'CalldataAmountError', field: 'amount.unit' }),
      );
    },
  );

  test('behavior: returns the signed deprecation notice, or null on a current version', () => {
    const notice = {
      version: '2026-12-16',
      replacement: '2027-03-01',
      sunset_at: '2027-06-01T00:00:00Z',
      min_verifier: { ts: '1.0.0', go: 'v1.0.0' },
    };
    const result = verifyActionResponse(signed(approvedData(), { extra: { deprecation: notice } }));
    expect(result.deprecation).toEqual(notice);
    expect(Object.isFrozen(result.deprecation?.min_verifier)).toBe(true);
    expect(verifyActionResponse(signed(approvedData())).deprecation).toBeNull();
  });

  test('behavior: an approved response with signature requests returns data without them', () => {
    const result = verifyActionResponse(
      signed({ ...approvedData(), signatures: [{ id: 'signature_0' }] }),
    );
    expect(result.decision).toBe('approved');
    expect(result.data).not.toHaveProperty('signatures');
  });
});
