import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

import type { ActionProofInput, CalldataCall, MidnightRollToBlueIntent } from '../types.js';

import { ACTIONS_API_VERSION } from '../actionsVersion.js';
import jwks from './action-proof-jwks.json' with { type: 'json' };

/**
 * Signs a deterministic manual-roll exchange with the public test-vector key for both parity suites.
 * `data` adds response data fields, such as the `account` and `expires_at` `verifyActionResponse` requires.
 */
export function rollProof(
  intent: MidnightRollToBlueIntent,
  calls: readonly CalldataCall[],
  data: Readonly<Record<string, unknown>> = {},
): ActionProofInput {
  const now = Number(intent.start) + 120;
  const kid = 'morpho-actions-test-vectors';
  const { secretKey } = ml_dsa65.keygen(createHash('sha256').update(kid).digest());
  const requestId = 'req_roll';
  const action = { action_id: 'act_roll', action: intent.action };
  const path = `/v0/actions/midnight/markets/${intent.chain_id}:${intent.market}/roll-to-blue`;
  const contentType = 'application/json';
  const request = {
    method: 'POST',
    path,
    contentType,
    body: Buffer.from(
      JSON.stringify({
        account: intent.account,
        blue_market: intent.blue_market,
        assets: intent.assets,
        start: intent.start,
      }),
    ),
  };
  const response = {
    status: 200,
    contentType,
    requestId,
    body: Buffer.from(
      JSON.stringify({
        data: {
          ...action,
          chain_id: intent.chain_id,
          status: 'prepared',
          simulation: { status: 'success' },
          ...data,
          calls,
        },
      }),
    ),
  };
  const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('base64url');
  const claims = {
    iss: 'https://api.morpho.org/v0/actions',
    aud: 'morpho-actions-client',
    sub: 'action-response',
    iat: now,
    exp: now + 60,
    api_version: ACTIONS_API_VERSION,
    request_id: requestId,
    decision: 'approved',
    ...action,
    request: {
      method: request.method,
      target: path,
      content_type: contentType,
      body_sha256: hash(request.body),
    },
    response: {
      status: response.status,
      content_type: contentType,
      body_sha256: hash(response.body),
    },
  };
  const encode = (part: unknown) => Buffer.from(JSON.stringify(part)).toString('base64url');
  const message = `${encode({ alg: 'ML-DSA-65', typ: 'morpho-action-proof+jwt', kid })}.${encode(claims)}`;
  const signature = ml_dsa65.sign(Buffer.from(message), secretKey, { extraEntropy: false });
  return {
    header: `${message}.${Buffer.from(signature).toString('base64url')}`,
    jwks,
    now,
    request,
    response,
  };
}
