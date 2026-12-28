import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';

import type { ActionResponseInput, CalldataIntent } from '../types.js';

import { ACTIONS_API_VERSION } from '../actionsVersion.js';

const signingKey = generateKeyPairSync('ml-dsa-65');
const kid = 'test-actions';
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
export function signedAction(
  data: Record<string, unknown>,
  { intent, path, now }: { intent: CalldataIntent; path: string; now: number },
): ActionResponseInput {
  const requestBody = Buffer.from('{}');
  const body = Buffer.from(JSON.stringify({ data }));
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
    intent,
    request: { method: 'POST', path, contentType: 'application/json', body: requestBody },
    response: {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'X-Request-Id': 'req_1',
        'Morpho-Action-Proof': `${input}.${signature}`,
      },
      body,
    },
    jwks: { keys: [{ ...signingKey.publicKey.export({ format: 'jwk' }), kid }] },
    now,
  };
}
