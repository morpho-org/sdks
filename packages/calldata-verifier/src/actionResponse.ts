import type { Address } from 'viem';

import { deepFreeze } from '@morpho-org/morpho-ts';

import type {
  ActionProofInput,
  ActionResponseHeaders,
  ActionResponseInput,
  ActionResponseVerification,
  CalldataIntent,
} from './types.js';

import { authenticate, isCall, verifyExchange } from './actionProof.js';
import { readActionsDeprecation } from './actionsVersion.js';
import { isCallAddress, sameAddress } from './checks.js';
import {
  CalldataAmountError,
  CalldataCallError,
  CalldataChainError,
  CalldataProofError,
  CalldataRecipientError,
} from './errors.js';
import { verifySignatures } from './signatures.js';
import { verifyCalls } from './verifyCalldata.js';

const midnightWithdrawPath = /^\/v0\/actions\/midnight\/markets\/[^/]+\/withdraw$/;

function header(headers: ActionResponseHeaders, name: string): string {
  if (typeof headers.get === 'function') {
    const value: unknown = (headers as { get(name: string): unknown }).get(name);
    return typeof value === 'string' ? value : '';
  }
  const entry = Object.entries(headers as Readonly<Record<string, unknown>>).find(
    ([key]) => key.toLowerCase() === name,
  );
  return typeof entry?.[1] === 'string' ? entry[1] : '';
}

// The API answers a fully liquid exact Midnight withdrawal on the withdraw route with a redeem at face
// value. The requested amount and its absolute guard still bind the encoded units, so the calls are
// verified as that redeem; any other action substitution is a mismatch.
function boundIntent(
  intent: CalldataIntent,
  { action, path }: { action: unknown; path: string },
): CalldataIntent {
  if (action !== 'midnight.redeem' || intent.action !== 'midnight.withdraw') {
    return intent;
  }
  const unit = intent.amount?.unit;
  if (unit !== 'all' && unit !== 'units' && unit !== 'assets') {
    throw new CalldataAmountError('amount.unit');
  }
  if (
    intent.referral_fee === undefined &&
    ((unit === 'assets' && intent.guard?.type === 'max_units') ||
      (unit === 'units' && intent.guard?.type === 'min_assets')) &&
    midnightWithdrawPath.test(path)
  ) {
    return { ...intent, action };
  }
  return intent;
}

/**
 * Verifies everything a signed action decision of the Actions API returns before an app acts on it.
 * Handle unsigned HTTP errors, such as a `410` or a `422`, before calling it.
 *
 * 1. Authenticates the `Morpho-Action-Proof`: the ML-DSA-65 signature with a key from the trusted JWKS,
 *    the issuer, audience, freshness and signed `api_version`, and the binding to the exact request and
 *    response bytes, status, content types and request id.
 * 2. Binds the authenticated response to the intent: `action`, `chain_id` and `account` must match.
 * 3. For an `approved` response, requires an unexpired `expires_at` and checks every call against the
 *    intent: targets, selectors, amounts, recipients, fees and order.
 * 4. For a `signature_required` response, requires an unexpired `expires_at` and a nonempty
 *    `continuation` string, and checks every EIP-712 request: a `Permit` on the intent's chain, owned by the intent's account, for the token or vault
 *    the action funds and the registered bundle it targets, with a value the intent bounds; or a Blue
 *    `Authorization` granting BlueBundlesV1. Deadlines must be after `now` and at most the response's `expires_at` and the intent's, when set.
 *    `unsimulated` and `rejected` responses expose no calls and no signature requests.
 *
 * The returned `data` is the authenticated body without `calls` and `signatures`, read only from the
 * verified bytes: send only the returned checked `calls` and `signatures` to a wallet. Fields that calldata
 * and intent cannot prove, such as simulation results and resolved funding, are authenticated but not
 * compared with the intent. `deprecation` is the signed sunset notice from the same bytes, or `null`
 * on a current API version: warn with it, without parsing the response. Pure and synchronous: fetch the JWKS yourself from
 * `/.well-known/morpho-actions-jwks.json` on the trusted Actions origin and pass the current time.
 * Simulate before signing; a verified response does not prove current chain state.
 *
 * @param input - The exchange to verify and the trusted context.
 * @param input.intent - Original request plus action, target, chain and fee limit, built from what the user approved.
 * @param input.request - The request as sent: method, exact path, `Content-Type` and body bytes.
 * @param input.response - The response status, headers and body bytes after HTTP decompression, before parsing.
 * @param input.jwks - Trusted Actions API JWKS.
 * @param input.now - Current time in Unix seconds.
 * @param input.issuer - Optional trusted issuer; defaults to `https://api.morpho.org/v0/actions`.
 * @returns The signed decision with the authenticated `data` and `deprecation` notice; for `approved` the checked, decoded calls to send in order, and for `signature_required` the checked typed data to sign.
 * @throws {CalldataProofError} If the proof is missing or invalid, or does not authenticate this exchange; `field` names the check.
 * @throws {CalldataCallError} If the response action differs from the intent (field `response.action`), an approved or signature_required response has expired (field `response.expires_at`), a signature_required response has no nonempty `continuation` string (field `response.continuation`), its calls or signature requests are malformed, a signature deadline is out of bounds, or a call check fails.
 * @throws {CalldataChainError} If the response or a signature domain is for another chain, or the chain has no registry.
 * @throws {CalldataRecipientError} If the response account differs from the intent (field `response.account`), a call pays an unauthorized recipient, or a signature's owner, spender or authorized operator is not the expected one.
 * @throws {CalldataTargetError} If a call or signature domain targets an unexpected contract or market, or `market_params` do not match `market`.
 * @throws {CalldataDecodeError} If a call cannot be decoded with the contract ABI.
 * @throws {CalldataAmountError} If a call or permit amount exceeds or differs from the intended amount, or a Midnight withdraw intent answered as a redeem has no valid `amount.unit`.
 * @throws {CalldataFeeError} If a fee exceeds the limit or goes to an unauthorized recipient, or a repay permit's fee rate is 100%.
 * @throws {CalldataUnsupportedError} If a call or signature uses a case this version does not support, such as an unknown signature kind or a Blue permit without `market_params`.
 * @example
 * ```ts
 * import { verifyActionResponse, type CalldataIntent } from "@morpho-org/calldata-verifier";
 *
 * async function prepare(
 *   intent: CalldataIntent,
 *   path: string,
 *   requestBody: Uint8Array,
 *   response: Response,
 *   jwks: unknown,
 * ) {
 *   const result = verifyActionResponse({
 *     intent,
 *     request: { method: "POST", path, contentType: "application/json", body: requestBody },
 *     response: {
 *       status: response.status,
 *       headers: response.headers,
 *       body: new Uint8Array(await response.arrayBuffer()),
 *     },
 *     jwks,
 *     now: Math.floor(Date.now() / 1000),
 *   });
 *   if (result.deprecation) {
 *     console.warn(`Actions API ${result.deprecation.version} ends ${result.deprecation.sunset_at}`);
 *   }
 *   // Keep the whole result: send only `result.calls` of an approved one to a wallet, sign only the
 *   // `typedData` of `result.signatures`, and recheck `result.data.expires_at` before each send.
 *   return result;
 * }
 * ```
 */
export function verifyActionResponse(input: ActionResponseInput): ActionResponseVerification {
  const { intent, request, response, jwks, now, issuer } = input;
  if (intent === null || typeof intent !== 'object') {
    throw new CalldataCallError('action');
  }
  const proof: ActionProofInput = {
    header: header(response.headers, 'morpho-action-proof'),
    jwks,
    now,
    request,
    response: {
      status: response.status,
      contentType: header(response.headers, 'content-type'),
      requestId: header(response.headers, 'x-request-id'),
      body: response.body,
    },
    ...(issuer === undefined ? {} : { issuer }),
  };
  const { data, decision, body } = authenticate(() => verifyExchange(proof));
  if (typeof data.action_id !== 'string' || typeof data.action !== 'string') {
    throw new CalldataProofError('proof.response');
  }
  const bound = boundIntent(intent, { action: data.action, path: request.path });
  if (data.action !== bound.action) {
    throw new CalldataCallError('response.action');
  }
  if (!Number.isSafeInteger(data.chain_id) || data.chain_id !== intent.chain_id) {
    throw new CalldataChainError('response.chain_id');
  }
  if (
    typeof data.account !== 'string' ||
    !isCallAddress(data.account as Address) ||
    !isCallAddress(intent.account) ||
    !sameAddress(data.account as Address, intent.account)
  ) {
    throw new CalldataRecipientError('response.account');
  }
  // Calls and signature requests leave only through the checked fields, never through `data`.
  const frozen = deepFreeze(
    Object.fromEntries(
      Object.entries(data).filter(([key]) => key !== 'calls' && key !== 'signatures'),
    ),
  );
  const deprecation = deepFreeze(readActionsDeprecation(body));
  if (decision === 'unsimulated' || decision === 'rejected') {
    return Object.freeze({ decision, data: frozen, deprecation });
  }
  const { expires_at: expiresAt, calls } = data;
  if (
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Math.floor(now)
  ) {
    throw new CalldataCallError('response.expires_at');
  }
  if (decision === 'signature_required') {
    const { continuation } = data;
    if (typeof continuation !== 'string' || continuation === '') {
      throw new CalldataCallError('response.continuation');
    }
    const signatures = verifySignatures(bound, { signatures: data.signatures, expiresAt, now });
    return Object.freeze({
      decision,
      signatures,
      data: Object.freeze({ ...frozen, expires_at: expiresAt, continuation }),
      deprecation,
    });
  }
  if (!Array.isArray(calls) || !calls.every(isCall)) {
    throw new CalldataCallError('response.calls');
  }
  const checked = Object.freeze({ ...frozen, expires_at: expiresAt });
  return Object.freeze({
    decision,
    calls: verifyCalls(bound, calls, data.estimated_swap),
    data: checked,
    deprecation,
  });
}
