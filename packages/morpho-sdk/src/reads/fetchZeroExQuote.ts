import type { MarketParams } from '@morpho-org/blue-sdk';

import { _try } from '@morpho-org/morpho-ts';
import {
  type Address,
  bytesToHex,
  type Hex,
  isAddress,
  isAddressEqual,
  isHex,
  maxUint256,
} from 'viem';

import type {
  ZeroExLeverageSwapKind,
  ZeroExQuote,
  ZeroExQuoteFee,
  ZeroExQuoteFees,
  ZeroExSignatureVerification,
  ZeroExSignedResponse,
  ZeroExSwapFee,
  ZeroExTrustedSigningKeys,
} from '../types/zeroEx.js';

import {
  validateDeadline,
  validateSlippageTolerance,
  validateUint256Field,
} from '../helpers/validate.js';
import {
  getZeroExLeverageBundle,
  getZeroExSwapFeeAssets,
  getZeroExSwapRoute,
  resolveZeroExTxOrigin,
  toZeroExSlippagePpm,
  toZeroExSwapFeePpm,
  validateZeroExExactOutputPair,
  validateZeroExSwapFee,
} from '../helpers/zeroExQuote.js';
import {
  validateZeroExSigningKeys,
  verifyZeroExResponseSignature,
  ZERO_EX_SIGNING_KEYS,
} from '../helpers/zeroExResponseSignature.js';
import {
  InvalidBigIntInputError,
  NonPositiveInputError,
  ZeroExQuoteMalformedResponseError,
  ZeroExQuoteNoLiquidityError,
  ZeroExQuoteRequestError,
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteTypeMismatchError,
} from '../types/index.js';

const ZERO_EX_QUOTE_URL = 'https://api.0x.org/swap/allowance-holder/quote';
const ZERO_EX_API_VERSION = 'v2';
/**
 * 0x liquidity sources `fetchZeroExQuote` excludes from every leverage quote, on every chain, as the `excludedSources`
 * request parameter. The `deadline` parameter does not filter RFQ and other short-lived sources (`0x_RFQ`, `Bebop`,
 * `Swaap_V2` and `Native_V2`): their fills carry the maker's own expiry. 0x also confirmed that the propAMMs
 * `Kipseli` and `Metric_V2` update prices each block and their quotes can expire within seconds, before a
 * user can sign and submit the transaction. `validateZeroExQuote` refuses signed orders and short time bounds it can
 * read from calldata, but cannot detect expiry for venues that go stale without encoding a time bound.
 * `LunarBase` rejects the swap on Base when the transaction has already called Morpho Blue, as every leverage swap has.
 *
 * @example
 * ```ts
 * import { ZERO_EX_LEVERAGE_EXCLUDED_SOURCES } from "@morpho-org/morpho-sdk";
 *
 * ZERO_EX_LEVERAGE_EXCLUDED_SOURCES; // "0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2,LunarBase"
 * ```
 */
export const ZERO_EX_LEVERAGE_EXCLUDED_SOURCES =
  '0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2,LunarBase';

type JsonObject = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readObject(body: JsonObject, field: string): JsonObject {
  const value = body[field];
  if (!isObject(value)) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} is not an object`,
    });
  }
  return value;
}

function readString(body: JsonObject, field: string): string {
  const value = body[field];
  if (typeof value !== 'string') {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} is not a string`,
    });
  }
  return value;
}

const UINT256_MAX_DIGITS = maxUint256.toString().length;

function readAmount(body: JsonObject, field: string): bigint {
  const value = readString(body, field);
  if (!/^\d+$/.test(value)) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} "${value}" is not a non-negative integer string`,
    });
  }
  if (value.length > UINT256_MAX_DIGITS) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: field + ' has more than ' + UINT256_MAX_DIGITS + ' digits',
    });
  }
  const amount = BigInt(value);
  if (amount > maxUint256) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: field + ' exceeds uint256',
    });
  }
  return amount;
}

function readAddress(body: JsonObject, field: string): Address {
  const value = readString(body, field);
  if (!isAddress(value, { strict: false })) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} "${value}" is not an address`,
    });
  }
  return value;
}

function readHex(body: JsonObject, field: string): Hex {
  const value = readString(body, field);
  // isHex accepts an odd number of digits, which is no calldata: it must hold whole bytes.
  if (!isHex(value) || value.length % 2 !== 0) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} is not hex data of whole bytes`,
    });
  }
  return value;
}

// Checks the integrator fee 0x reports (`fees.integratorFee`, and `fees.integratorFees` when present) against the
// requested one: none without a request, else one fee in the sell token of `floor(swapInput * pct / WAD)`, which 0x
// reports rounded to the nearest unit, so one unit above the floor is accepted. This reads 0x's own summary;
// `validateZeroExQuote` checks what the calldata pays.
function assertResponseSwapFee(
  body: JsonObject,
  {
    swapFee,
    sellToken,
    swapInput,
  }: {
    readonly swapFee: ZeroExSwapFee | undefined;
    readonly sellToken: Address;
    readonly swapInput: bigint;
  },
) {
  const fees = isObject(body.fees) ? body.fees : {};
  // Omitted or null summaries mean no fee; one that is present in another shape is refused, not read as absent.
  const malformed =
    (body.fees != null && !isObject(body.fees)) ||
    (fees.integratorFees != null && !Array.isArray(fees.integratorFees)) ||
    (fees.integratorFee != null && !isObject(fees.integratorFee));
  if (malformed) {
    throw new ZeroExQuoteSwapFeeMismatchError({
      field: 'amount',
      expected:
        swapFee === undefined ? 'none' : String(getZeroExSwapFeeAssets(swapInput, swapFee.pct)),
      actual: 'unknown',
    });
  }
  const list = Array.isArray(fees.integratorFees) ? fees.integratorFees : [];
  const reported = fees.integratorFee ?? list[0] ?? null;
  if (swapFee === undefined) {
    if (reported !== null || list.length > 0) {
      throw new ZeroExQuoteSwapFeeMismatchError({
        field: 'amount',
        expected: 'none',
        actual:
          isObject(reported) && typeof reported.amount === 'string' ? reported.amount : 'unknown',
      });
    }
    return;
  }
  const expected = getZeroExSwapFeeAssets(swapInput, swapFee.pct);
  // A list that is present must hold the one fee: not several, and not none beside a reported `integratorFee`.
  const listed = Array.isArray(fees.integratorFees);
  if (!isObject(reported) || list.length > 1 || (listed && list.length === 0)) {
    throw new ZeroExQuoteSwapFeeMismatchError({
      field: 'amount',
      expected: String(expected),
      actual: reported === null ? 'none' : `${list.length} fees`,
    });
  }
  // 0x reports the fee twice, as `integratorFee` and as the one entry of `integratorFees`: both must match.
  for (const entry of [reported, ...list]) {
    if (!isObject(entry)) {
      throw new ZeroExQuoteSwapFeeMismatchError({
        field: 'amount',
        expected: String(expected),
        actual: 'unknown',
      });
    }
    const token = readAddress(entry, 'token');
    if (!isAddressEqual(token, sellToken)) {
      throw new ZeroExQuoteSwapFeeMismatchError({
        field: 'token',
        expected: sellToken,
        actual: token,
      });
    }
    const amount = readAmount(entry, 'amount');
    // Both summaries describe the same fee, so they must agree before the rounding tolerance applies.
    const first = readAmount(reported, 'amount');
    if (amount < expected || amount > expected + 1n || amount !== first) {
      throw new ZeroExQuoteSwapFeeMismatchError({
        field: 'amount',
        expected: String(expected),
        actual:
          amount === first ? String(amount) : `integratorFee ${first}, integratorFees ${amount}`,
      });
    }
  }
}

// Reads one fee of 0x's summary; null or omitted means none, and any other shape is refused rather than dropped.
function readQuoteFee(value: unknown, field: string): ZeroExQuoteFee | null {
  if (value == null) {
    return null;
  }
  if (!isObject(value)) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `fees.${field} is not an object`,
    });
  }
  return {
    amount: readAmount(value, 'amount'),
    token: readAddress(value, 'token'),
    type: readString(value, 'type'),
  };
}

// Runs after assertResponseSwapFee, which has already checked the integrator fee entries' token and amount and the
// summary's shape. Both integrator fee copies are read, so a `type` they disagree on is refused rather than shown.
function readQuoteFees(body: JsonObject): ZeroExQuoteFees {
  const fees = isObject(body.fees) ? body.fees : {};
  const list = Array.isArray(fees.integratorFees) ? fees.integratorFees : [];
  const integratorFee = readQuoteFee(fees.integratorFee, 'integratorFee');
  const listed = readQuoteFee(list[0], 'integratorFees[0]');
  if (integratorFee !== null && listed !== null && integratorFee.type !== listed.type) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `fees.integratorFee type "${integratorFee.type}" differs from fees.integratorFees[0] type "${listed.type}"`,
    });
  }
  return {
    integratorFee: integratorFee ?? listed,
    zeroExFee: readQuoteFee(fees.zeroExFee, 'zeroExFee'),
    gasFee: readQuoteFee(fees.gasFee, 'gasFee'),
  };
}

async function readBody(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    throw new ZeroExQuoteRequestError(
      { status: response.ok ? null : response.status, code: null },
      { cause: error },
    );
  }
}

async function requestQuote(
  { url, requestSignature }: { readonly url: URL; readonly requestSignature: boolean },
  params: {
    readonly apiKey: string;
    readonly fetch?: typeof fetch;
    readonly signal?: AbortSignal;
  },
): Promise<Response> {
  let response: Response;
  try {
    response = await (params.fetch ?? fetch)(url, {
      headers: {
        '0x-api-key': params.apiKey,
        '0x-version': ZERO_EX_API_VERSION,
        // 0x signs a response only on request; the value is not read.
        ...(requestSignature && { 'Accept-Signature': 'sig=()' }),
      },
      redirect: 'error',
      signal: params.signal,
    });
  } catch (error) {
    throw new ZeroExQuoteRequestError({ status: null, code: null }, { cause: error });
  }
  if (!response.ok) {
    const text = await readBody(response);
    const body = _try(() => parseJson(text), ZeroExQuoteMalformedResponseError);
    throw new ZeroExQuoteRequestError({
      status: response.status,
      code: isObject(body) && typeof body.name === 'string' ? body.name : null,
    });
  }
  return response;
}

// Reads a 2xx response. With trusted signing keys, the signature is verified on the bytes received, against the URL
// that was requested, before anything is decoded: an unverified body is never parsed.
async function readQuoteBody(
  response: Response,
  {
    url,
    trustedSigningKeys,
  }: { readonly url: URL; readonly trustedSigningKeys: ZeroExTrustedSigningKeys | undefined },
): Promise<{ readonly text: string; readonly signedResponse?: ZeroExSignedResponse }> {
  if (trustedSigningKeys === undefined) {
    return { text: await readBody(response) };
  }
  let body: Uint8Array;
  try {
    body = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new ZeroExQuoteRequestError({ status: null, code: null }, { cause: error });
  }
  const verified = verifyZeroExResponseSignature({
    url,
    status: response.status,
    headers: response.headers,
    body,
    trustedSigningKeys,
    now: Math.floor(Date.now() / 1000),
  });
  const headers: Record<string, string> = {};
  const coveredResponseHeaders = verified.components.filter(
    (name) => !name.startsWith('@') && !name.includes(';'),
  );
  for (const name of ['signature-input', 'signature', ...coveredResponseHeaders]) {
    const value = response.headers.get(name);
    if (value !== null) {
      headers[name] = value;
    }
  }
  return {
    text: new TextDecoder().decode(body),
    signedResponse: {
      ...verified,
      url: url.href,
      status: response.status,
      headers,
      body: bytesToHex(body),
    },
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ZeroExQuoteMalformedResponseError({ reason: 'body is not JSON' }, { cause: error });
  }
}

type ZeroExQuoteRequest = {
  readonly chainId: number;
  readonly kind: ZeroExLeverageSwapKind;
  readonly marketParams: Pick<MarketParams, 'loanToken' | 'collateralToken'>;
  readonly userAddress: Address;
  readonly txOrigin?: Address;
  readonly amount: bigint;
  readonly slippage: bigint;
  readonly deadline: bigint;
  readonly swapFeePct?: bigint;
  readonly swapFeeRecipient?: Address;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
};

/**
 * Fetches the 0x allowance-holder quote for the swap of a ZeroExLeverageBundlesV1 action.
 *
 * The request is fixed by the action: taker and recipient the chain's leverage bundle, txOrigin the user unless
 * `txOrigin` names the sender of the outer onchain transaction (a Safe's executing owner, an ERC-4337 bundler), the
 * amount field the kind fixes (`buyAmount` in collateral units for Lever, in loan-token units for the keep-collateral
 * Close, `sellAmount` in collateral units for kind `delever`, and `buyAmount` in loan-token units, the least debt to
 * repay, for kind `deleverExactOutput`), and the caller's
 * slippage passed to 0x (rounded down to 0x's parts-per-million) as the tolerance 0x should quote with: a nonzero
 * slippage below one part per million (under 1e12, WAD-scaled) is sent as `slippagePpm` 0 without an error, so 0x
 * quotes it with no tolerance. It always sends {@link ZERO_EX_LEVERAGE_EXCLUDED_SOURCES} as `excludedSources`, the
 * listed RFQ and other short-lived sources, including propAMMs whose quotes can expire within seconds, and LunarBase.
 * It sends `deadline`, which 0x writes as the deadline of the permit its
 * Settler actions pull the sell token with, instead of its default of the quote block's timestamp plus 300 seconds,
 * and as the router deadlines of its AMM calls. Neither request parameter is
 * the guarantee on its own: `validateZeroExQuote` refuses a quote whose Settler actions fill a signed order or show a
 * time bound short of `deadline`. TideFi is eligible for routing. If its per-block price updates stop,
 * a swap can revert within seconds even when the calldata passes validation.
 * The fetch
 * never checks the response's amounts against an action bound: 0x applies that tolerance to its own minimum or
 * sell cap, and the action's swap input cap and output floor are enforced separately.
 * The response is parsed and checked against the request, but it stays untrusted: pass it to
 * `validateZeroExQuote`, which the leverage builders also run. The response's `blockNumber` and `zid` are kept
 * but never checked: the SDK sets no limit on a quote's age, and the only time bound is the leverage deadline the
 * builders sign (the leverage data block plus one hour). This is the one network boundary of the
 * leverage flow; the API key is only sent in the request header and never stored.
 *
 * By default, a 2xx response is accepted only if 0x signed it, with a key of {@link ZERO_EX_SIGNING_KEYS} or of the
 * caller's `trustedSigningKeys`, for the exact URL that was requested, checked on the bytes received before they are
 * parsed. The signature proves where the quote comes from, not that its content is safe, which stays
 * `validateZeroExQuote`'s job. Verification reads the system clock: the signature's `created` time must be within
 * `ZERO_EX_SIGNATURE_MAX_AGE_SECONDS` (60) of it, so the host clock must be synchronized, or every quote is refused
 * as stale.
 *
 * @param params - Request parameters.
 * @param params.chainId - Chain of the action.
 * @param params.kind - Swap the action needs.
 * @param params.marketParams - Market of the action.
 * @param params.userAddress - Account whose position the action changes; the 0x `txOrigin` unless `txOrigin` is given.
 * @param params.txOrigin - Sender of the outer onchain transaction (its `tx.origin`), when it is not `userAddress`:
 *   the owner EOA that executes a Safe transaction, or the bundler that submits an ERC-4337 UserOperation, not the
 *   wallet's signer. Defaults to `userAddress`; build the action with the same value.
 * @param params.amount - Exact amount: the buy amount for exact-output swaps, the sell amount otherwise.
 * @param params.slippage - Slippage tolerance, WAD-scaled.
 * @param params.deadline - Permit deadline 0x writes into the quote, in seconds: the deadline the builder signs, the
 *   leverage data's block timestamp plus one hour, which `validateZeroExQuote` checks the quote against. 0x does not
 *   document this parameter. If 0x stops honoring it, `validateZeroExQuote` refuses every quote whose permit carries
 *   another deadline with `ZeroExQuoteDeadlineMismatchError`.
 * @param params.swapFeePct - Optional integrator fee, as a WAD-scaled share of the swap input: a multiple of `1e12`
 *   (0x charges whole parts per million), at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Zero or omitted requests no fee.
 *   The expected fee is `floor(swapInput * swapFeePct / WAD)` in the sell token (`swapFeeToken`), where
 *   `swapInput` is the quote's `maxSellAmount` (exact output) or `sellAmount` (exact input). The quote's bounds
 *   already include the fee. This function accepts a reported fee amount equal to the floor or one base unit
 *   above it. Build the action with the same fee so the builder checks the calldata separately.
 * @param params.swapFeeRecipient - Account 0x pays the fee to; required with a positive `swapFeePct`.
 * @param params.apiKey - 0x API key, sent as the `0x-api-key` header.
 * @param params.trustedSigningKeys - 0x response-signing keys to trust, by key id, instead of
 *   {@link ZERO_EX_SIGNING_KEYS}, the default. The request asks 0x to sign its response, and a 2xx response is verified
 *   with `verifyZeroExResponseSignature` on the bytes received, against the URL that was requested, before it is
 *   parsed; a response that fails any check is refused and nothing of it is returned. The set replaces the default
 *   rather than extending it: to trust a key 0x announced before an SDK release ships it, pass
 *   `{ ...ZERO_EX_SIGNING_KEYS, [nextKeyId]: nextKey }`. An empty set trusts no key and refuses every response. A
 *   non-2xx response is reported as `ZeroExQuoteRequestError` without verification either way: 0x does not sign the
 *   refusals of its gateway, so its `status` and `code` are never proven to come from 0x.
 * @param params.unsafeSkipSignatureVerification - Security downgrade. Pass `true`, without `trustedSigningKeys`, to
 *   send no `Accept-Signature` and accept the response unverified: nothing then proves that the quote comes from 0x
 *   or answers this request, so anyone on the path to 0x can substitute it. When `trustedSigningKeys` is also given,
 *   the keys win and the response is verified.
 * @param params.fetch - Fetch implementation. Defaults to the global `fetch`. For signed quotes, preserve the
 *   body bytes, `signature`, `signature-input`, and every response header named in `Signature-Input`
 *   (currently `content-digest` and `content-type`).
 * @param params.signal - Optional abort signal for the request. The fetch sets no timeout of its own, so pass one,
 *   e.g. `signal: AbortSignal.timeout(10_000)`.
 * @returns The parsed quote with its request context, and in `fees` the integrator, 0x and gas fees the response
 *   reports, each `null` when it reports none. Unless verification was skipped, also `signedResponse`: the request URL
 *   and the verified status, signature headers and body bytes, which another verifier can check again within 60
 *   seconds of the signature's `created` time.
 * @throws {LeverageUnsupportedChainError} when the chain has no AllowanceHolder at its Cancun address or no
 *   registered leverage bundle.
 * @throws {InvalidBigIntInputError} when `amount`, `slippage` or `deadline` is missing or not a bigint.
 * @throws {NonPositiveInputError} when `amount` or `deadline` is not positive.
 * @throws {ZeroExInvalidTxOriginError} when `txOrigin` is given and is not a valid address.
 * @throws {InputExceedsMaxError} when `amount` or `deadline` exceeds `uint256`.
 * @throws {NegativeInputError} when `slippage` is negative.
 * @throws {ExcessiveSlippageToleranceError} when `slippage` is above `MAX_SLIPPAGE_TOLERANCE`.
 * @throws {ZeroExExactOutputUnsupportedError} when an exact-output swap trades a native and wrapped-native pair.
 * @throws {ZeroExUnknownSwapKindError} when `kind` is not one of the four leverage swap kinds.
 * @throws {ZeroExQuoteRequestError} when the request fails, or 0x answers with a non-2xx status. A body that
 *   fails to download, with the failure (such as the caller's abort) as `cause`, reports `status: null` on a 2xx
 *   response and keeps the status, with `code: null`, on a non-2xx one.
 * @throws {ZeroExInvalidSigningKeyError} when a trusted signing key is not an Ed25519 public key; thrown before any
 *   request.
 * @throws {ZeroExResponseSignatureStaleError} unless verification was skipped, when the signature's `created` time is
 *   more than 60 seconds from the system clock. Every quote fails this way on a host whose clock is off by more than
 *   a minute: fix the clock rather than requoting.
 * @throws {ZeroExResponseSignatureError} unless verification was skipped, when a 2xx response fails a signature check,
 *   including one signed with a key the trusted set does not hold (`ZeroExResponseSignatureUnknownKeyError`, after
 *   a 0x rotation the installed SDK does not know yet): one of its subclasses, as `verifyZeroExResponseSignature`
 *   documents.
 * @throws {ZeroExQuoteNoLiquidityError} when 0x reports no liquidity.
 * @throws {ZeroExQuoteMalformedResponseError} when the response does not have the documented shape, does not
 *   echo the requested amount, reports a 0x or gas fee that is not an object with an `amount`, a `token` and a
 *   `type`, or reports an integrator fee copy (`integratorFee` or the `integratorFees` entry) without a `type`, or
 *   two copies whose `type` differs.
 * @throws {ZeroExQuoteTypeMismatchError} when 0x answers in another quote mode.
 * @throws {ZeroExQuoteTokenMismatchError} when 0x answers for other tokens.
 * @throws {ZeroExSwapFeePctExceededError} when `swapFeePct` is negative or above `LEVERAGE_MAX_SWAP_FEE_PCT`.
 * @throws {ZeroExSwapFeePrecisionError} when `swapFeePct` is not a whole number of parts per million.
 * @throws {ZeroExSwapFeeRecipientMissingError} when a positive `swapFeePct` has no recipient, or its recipient is
 *   the zero address, the leverage bundle or a value that is not an address.
 * @throws {ZeroExQuoteSwapFeeMismatchError} when 0x reports an integrator fee in another token (`token`) or an
 *   amount outside the accepted rounding range (`amount`), several integrator fees, two copies that disagree,
 *   an integrator fee when none was requested, or no integrator fee when one was requested;
 *   also, with `actual: "unknown"`, when `fees` or `integratorFee` is present and not an object, `integratorFees` is
 *   present and not a list, or its entry is not an object.
 * @example
 * ```ts
 * import { fetchZeroExQuote } from "@morpho-org/morpho-sdk";
 * import { isBlueZeroExLeverageChain } from "@morpho-org/morpho-sdk/addresses";
 *
 * declare const marketParams: { loanToken: `0x${string}`; collateralToken: `0x${string}` };
 * declare const userAddress: `0x${string}`;
 * // Deadline the action signs, in seconds: the leverage builders sign the leverage data's block timestamp plus one hour.
 * declare const deadline: bigint;
 *
 * // Leverage needs a ZeroExLeverageBundlesV1 registered on the chain. Base ships one; on a chain that ships none,
 * // register a verified one with `registerCustomAddresses` first, or the call throws LeverageUnsupportedChainError
 * // before any request.
 * if (!isBlueZeroExLeverageChain(8453)) throw new Error("No leverage bundle is registered on Base.");
 * const quote = await fetchZeroExQuote({
 *   chainId: 8453,
 *   kind: "delever",
 *   marketParams,
 *   userAddress,
 *   amount: 10n ** 18n,
 *   slippage: 5_000_000_000_000_000n,
 *   deadline,
 *   apiKey: process.env.ZEROEX_API_KEY!,
 *   signal: AbortSignal.timeout(10_000), // the fetch sets no timeout of its own
 * });
 * ```
 */
export async function fetchZeroExQuote(
  params: ZeroExQuoteRequest & ZeroExSignatureVerification,
): Promise<ZeroExQuote> {
  const { chainId, userAddress, amount, slippage, deadline } = params;
  const taker = getZeroExLeverageBundle(chainId);
  const txOrigin = resolveZeroExTxOrigin(params.txOrigin, userAddress);
  if (typeof amount !== 'bigint') {
    throw new InvalidBigIntInputError('amount', amount);
  }
  if (amount <= 0n) {
    throw new NonPositiveInputError('amount', amount);
  }
  validateUint256Field('amount', amount);
  if (typeof slippage !== 'bigint') {
    throw new InvalidBigIntInputError('slippage', slippage);
  }
  validateSlippageTolerance(slippage);
  if (typeof deadline !== 'bigint') {
    throw new InvalidBigIntInputError('deadline', deadline);
  }
  validateDeadline(deadline);
  const swapFee = validateZeroExSwapFee(params, taker);
  // Only the literal `true` opts out, and keys given beside it still win. Any value but `undefined`, `null`
  // included, is taken as the caller's keys and validated, never replaced by the default.
  let trustedSigningKeys = params.trustedSigningKeys;
  if (trustedSigningKeys === undefined && params.unsafeSkipSignatureVerification !== true) {
    trustedSigningKeys = ZERO_EX_SIGNING_KEYS;
  }
  if (trustedSigningKeys !== undefined) {
    // Called for its throw: a key that cannot verify anything is refused before a quote is spent.
    validateZeroExSigningKeys(trustedSigningKeys);
  }
  const route = getZeroExSwapRoute(params.kind, params.marketParams);
  validateZeroExExactOutputPair({ chainId, ...route });

  const url = new URL(ZERO_EX_QUOTE_URL);
  url.search = new URLSearchParams({
    chainId: String(chainId),
    sellToken: route.sellToken,
    buyToken: route.buyToken,
    [route.mode === 'exactOutput' ? 'buyAmount' : 'sellAmount']: String(amount),
    taker,
    recipient: taker,
    txOrigin,
    slippagePpm: String(toZeroExSlippagePpm(slippage)),
    excludedSources: ZERO_EX_LEVERAGE_EXCLUDED_SOURCES,
    deadline: String(deadline),
    // The sell token, so the fee is a fixed share of the amount the bundle approves; see `swapFeePct`.
    ...(swapFee !== undefined && {
      swapFeeRecipient: swapFee.recipient,
      swapFeePpm: String(toZeroExSwapFeePpm(swapFee.pct)),
      swapFeeToken: route.sellToken,
    }),
  }).toString();

  const response = await requestQuote(
    { url, requestSignature: trustedSigningKeys !== undefined },
    params,
  );
  const { text, signedResponse } = await readQuoteBody(response, { url, trustedSigningKeys });
  const body = parseJson(text);
  if (!isObject(body)) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: 'body is not an object',
    });
  }
  if (body.liquidityAvailable !== true) {
    if (body.liquidityAvailable === false) {
      throw new ZeroExQuoteNoLiquidityError(route);
    }
    throw new ZeroExQuoteMalformedResponseError({
      reason: 'liquidityAvailable is not a boolean',
    });
  }

  const mode = readString(body, 'mode');
  if (mode !== 'exact-in' && mode !== 'exact-out') {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `mode "${mode}" is neither exact-in nor exact-out`,
    });
  }
  const quoteMode = mode === 'exact-out' ? 'exactOutput' : 'exactInput';
  if (quoteMode !== route.mode) {
    throw new ZeroExQuoteTypeMismatchError({
      expected: route.mode,
      actual: quoteMode,
    });
  }
  const sellToken = readAddress(body, 'sellToken');
  const buyToken = readAddress(body, 'buyToken');
  for (const [field, actual] of [
    ['sellToken', sellToken],
    ['buyToken', buyToken],
  ] as const) {
    if (!isAddressEqual(actual, route[field])) {
      throw new ZeroExQuoteTokenMismatchError({
        field,
        expected: route[field],
        actual,
      });
    }
  }
  const amountField = route.mode === 'exactOutput' ? 'buyAmount' : 'sellAmount';
  const returnedAmount = readAmount(body, amountField);
  if (returnedAmount !== amount) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${amountField} "${returnedAmount}" differs from the requested "${amount}"`,
    });
  }

  const transaction = readObject(body, 'transaction');
  const base = {
    chainId,
    taker,
    txOrigin,
    slippage,
    sellToken,
    buyToken,
    blockNumber: readAmount(body, 'blockNumber'),
    zid: readString(body, 'zid'),
    transaction: {
      to: readAddress(transaction, 'to'),
      data: readHex(transaction, 'data'),
      value: readAmount(transaction, 'value'),
    },
    ...(swapFee !== undefined && { swapFee }),
  };
  const quote: ZeroExQuote =
    route.mode === 'exactOutput'
      ? {
          ...base,
          mode: 'exactOutput',
          buyAmount: amount,
          maxSellAmount: readAmount(body, 'maxSellAmount'),
          estimatedNetSellAmount: readAmount(body, 'estimatedNetSellAmount'),
        }
      : {
          ...base,
          mode: 'exactInput',
          sellAmount: amount,
          buyAmount: readAmount(body, 'buyAmount'),
          minBuyAmount: readAmount(body, 'minBuyAmount'),
        };
  assertResponseSwapFee(body, {
    swapFee,
    sellToken: route.sellToken,
    swapInput: quote.mode === 'exactOutput' ? quote.maxSellAmount : quote.sellAmount,
  });
  return {
    ...quote,
    fees: readQuoteFees(body),
    ...(signedResponse !== undefined && { signedResponse }),
  };
}
