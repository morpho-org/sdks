import { ed25519 } from '@noble/curves/ed25519';
import { bytesToHex, type Hex, hexToBytes, isHex, sha256 } from 'viem';

import type {
  ZeroExSigningKey,
  ZeroExTrustedSigningKeys,
  ZeroExVerifiedSignature,
} from '../types/zeroEx.js';

import {
  ZeroExInvalidSigningKeyError,
  ZeroExResponseDigestMismatchError,
  ZeroExResponseSignatureAlgorithmError,
  ZeroExResponseSignatureCoverageError,
  ZeroExResponseSignatureInvalidError,
  ZeroExResponseSignatureMalformedError,
  ZeroExResponseSignatureMissingError,
  ZeroExResponseSignatureStaleError,
  ZeroExResponseSignatureUnknownKeyError,
} from '../types/zeroExResponseSignatureError.js';

/**
 * Most seconds a 0x response signature's `created` time may differ from the verifier's clock, in either direction, as
 * 0x documents. A signed response can be replayed for an identical request during that window only.
 *
 * @see https://docs.0x.org/docs/developer-resources/response-signatures#verifying-a-response
 * @example
 * ```ts
 * import { ZERO_EX_SIGNATURE_MAX_AGE_SECONDS } from "@morpho-org/morpho-sdk";
 *
 * ZERO_EX_SIGNATURE_MAX_AGE_SECONDS; // 60
 * ```
 */
export const ZERO_EX_SIGNATURE_MAX_AGE_SECONDS = 60;

/**
 * 0x response-signing keys the SDK trusts by default, by key id, as 0x publishes them. `fetchZeroExQuote` verifies
 * every quote against this set unless the caller passes its own `trustedSigningKeys` or opts out. 0x rotates its keys
 * rarely and publishes the next one beside the current one before a rotation: a patch release then adds it here, and
 * removes a key once 0x retires it. Until an upgrade lands, a caller passes the new set as `trustedSigningKeys`, for
 * example `{ ...ZERO_EX_SIGNING_KEYS, [nextKeyId]: nextKey }`.
 *
 * @see https://docs.0x.org/docs/developer-resources/response-signatures#public-keys
 * @example
 * ```ts
 * import { ZERO_EX_SIGNING_KEYS } from "@morpho-org/morpho-sdk";
 *
 * Object.keys(ZERO_EX_SIGNING_KEYS); // ["0x-signing-key-prod-24092026"]
 * ```
 */
export const ZERO_EX_SIGNING_KEYS: ZeroExTrustedSigningKeys = Object.freeze({
  // Frozen at both levels: it is the default trust anchor, and a module that rewrote it would disable verification.
  '0x-signing-key-prod-24092026': Object.freeze({
    kty: 'OKP',
    crv: 'Ed25519',
    kid: '0x-signing-key-prod-24092026',
    x: '19P3C981JsyQsqwVho8Tlabx51rslvdruSH59mGuWn0',
  } as const),
});

/** Components 0x documents as required on a signed response to a request without a body. */
const REQUIRED_COMPONENTS = [
  '@status',
  'content-digest',
  '@method;req',
  '@authority;req',
  '@path;req',
  '@query;req',
] as const;

const ED25519_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;

// The one Signature-Input member 0x sends, in the canonical serialisation of RFC 8941: an inner list of quoted
// component names, each optionally flagged `;req`, then parameters holding integers or quoted strings. Anything else
// (another label, a second member, other component parameters, extra whitespace) is refused, so the text after
// `sig=` is also the `@signature-params` value of the signature base without being serialised again.
const SIGNATURE_INPUT =
  /^sig=(\(((?:"[a-z0-9@!#$%&'*+.^_`|~-]+"(?:;req)?(?: "[a-z0-9@!#$%&'*+.^_`|~-]+"(?:;req)?)*)?)\)((?:;[a-z*][a-z0-9_.*-]*=(?:"[\x20\x21\x23-\x5b\x5d-\x7e]*"|\d{1,15}))*))$/;
const SIGNATURE = /^sig=:([A-Za-z0-9+/]*={0,2}):$/;
const DIGEST_MEMBER = /^([a-z0-9-]+)=:([A-Za-z0-9+/]*={0,2}):$/;

function decodeBase64(value: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function readSigningKey(keyId: string, key: ZeroExSigningKey): Uint8Array {
  let bytes: Uint8Array | null;
  if (typeof key === 'string') {
    bytes = isHex(key, { strict: true }) && key.length % 2 === 0 ? hexToBytes(key) : null;
  } else {
    // A value read from configuration is not bound by the type: check the shape before reading it.
    const jwk: Partial<Record<'kty' | 'crv' | 'x' | 'kid', unknown>> | null = key;
    if (jwk === null || typeof jwk !== 'object' || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519') {
      throw new ZeroExInvalidSigningKeyError({
        keyId,
        reason: 'it is neither hex nor a JWK with kty "OKP" and crv "Ed25519"',
      });
    }
    if (jwk.kid !== undefined && jwk.kid !== keyId) {
      throw new ZeroExInvalidSigningKeyError({
        keyId,
        reason: `its kid "${String(jwk.kid)}" differs from the key id`,
      });
    }
    bytes =
      typeof jwk.x === 'string' && /^[A-Za-z0-9_-]+$/.test(jwk.x)
        ? decodeBase64(jwk.x.replaceAll('-', '+').replaceAll('_', '/'))
        : null;
  }
  if (bytes?.length !== ED25519_KEY_BYTES) {
    throw new ZeroExInvalidSigningKeyError({
      keyId,
      reason: `it does not hold ${ED25519_KEY_BYTES} bytes`,
    });
  }
  // Bytes that decode to no curve point, or to a small-order one, verify nothing: refuse them as configuration, not
  // later as an invalid signature.
  let usable: boolean;
  try {
    usable = !ed25519.ExtendedPoint.fromHex(bytes).isSmallOrder();
  } catch {
    usable = false;
  }
  if (!usable) {
    throw new ZeroExInvalidSigningKeyError({
      keyId,
      reason: 'its bytes are not a valid Ed25519 public key',
    });
  }
  return bytes;
}

// A set read from configuration is not bound by the type: anything but a record is refused as a key error, not as
// the TypeError its enumeration or lookup would throw.
function assertSigningKeyMap(trustedSigningKeys: unknown) {
  if (
    typeof trustedSigningKeys !== 'object' ||
    trustedSigningKeys === null ||
    Array.isArray(trustedSigningKeys)
  ) {
    throw new ZeroExInvalidSigningKeyError({
      keyId: null,
      reason: 'the trusted signing keys are not an object keyed by key id',
    });
  }
}

/**
 * Checks that every trusted 0x signing key is a valid 32-byte Ed25519 public key in one of the accepted encodings.
 * `fetchZeroExQuote` runs it before the request, so a misconfigured key fails without spending a quote.
 *
 * @param trustedSigningKeys - Trusted keys by key id.
 * @throws {ZeroExInvalidSigningKeyError} when the set is not an object, or a key is neither 32 bytes of hex nor an Ed25519 JWK with a 32-byte
 *   `x`, its bytes are not a point of the curve or are a small-order point, or its `kid` differs from its key id.
 * @example
 * ```ts
 * import { validateZeroExSigningKeys } from "@morpho-org/morpho-sdk";
 *
 * // The key 0x published on 2026-12-11, as an example: read the current keys from 0x's documentation.
 * validateZeroExSigningKeys({
 *   "0x-signing-key-prod-24092026": { kty: "OKP", crv: "Ed25519", x: "19P3C981JsyQsqwVho8Tlabx51rslvdruSH59mGuWn0" },
 * });
 * ```
 */
export function validateZeroExSigningKeys(trustedSigningKeys: ZeroExTrustedSigningKeys): void {
  assertSigningKeyMap(trustedSigningKeys);
  for (const [keyId, key] of Object.entries(trustedSigningKeys)) {
    // Called for its throw on an invalid key; the decoded bytes are not needed here.
    readSigningKey(keyId, key);
  }
}

interface SignatureInput {
  /** Covered components in signing order. */
  readonly components: readonly { readonly name: string; readonly req: boolean }[];
  /** Text after the label: the `@signature-params` value. */
  readonly signatureParams: string;
  readonly params: ReadonlyMap<string, string | number>;
}

function componentIdentifier({ name, req }: SignatureInput['components'][number]): string {
  return req ? `${name};req` : name;
}

function parseSignatureInput(header: string): SignatureInput {
  const match = SIGNATURE_INPUT.exec(header.trim());
  if (match === null) {
    throw new ZeroExResponseSignatureMalformedError({
      reason: 'Signature-Input is not a single "sig" member in canonical form',
    });
  }
  const [, signatureParams = '', list = '', parameters = ''] = match;
  const components = [...list.matchAll(/"([^"]+)"(;req)?/g)].map(([, name = '', req]) => ({
    name,
    req: req !== undefined,
  }));
  const identifiers = components.map(componentIdentifier);
  if (new Set(identifiers).size !== identifiers.length) {
    throw new ZeroExResponseSignatureMalformedError({
      reason: 'Signature-Input covers a component twice',
    });
  }
  const params = new Map<string, string | number>();
  for (const [, name = '', text, integer] of parameters.matchAll(/;([^=]+)=(?:"([^"]*)"|(\d+))/g)) {
    if (params.has(name)) {
      throw new ZeroExResponseSignatureMalformedError({
        reason: `Signature-Input repeats the parameter "${name}"`,
      });
    }
    params.set(name, text ?? Number(integer));
  }
  return { components, signatureParams, params };
}

/**
 * Rebuilds the signature base of RFC 9421 section 2.5 for a signed response.
 *
 * @internal Exported for the RFC 9421 vectors in the tests; not part of the package's public API.
 * @param params - Signed message.
 * @param params.signatureInput - Parsed `Signature-Input`.
 * @param params.request - Request the response answers: method, URL and, for covered request fields, headers by
 *   lowercase name.
 * @param params.status - Response status.
 * @param params.header - Reads a response header by lowercase name, `null` when absent.
 * @returns The signature base, lines joined by a line feed.
 */
export function buildZeroExSignatureBase(params: {
  readonly signatureInput: SignatureInput;
  readonly request: {
    readonly method: string;
    readonly url: URL;
    readonly headers?: Readonly<Record<string, string>>;
  };
  readonly status: number;
  readonly header: (name: string) => string | null;
}): string {
  const { request } = params;
  const lines = params.signatureInput.components.map(({ name, req }) => {
    let value: string | null | undefined;
    if (!name.startsWith('@')) {
      value = req ? request.headers?.[name] : params.header(name);
      if (value == null) {
        if (!req) {
          throw new ZeroExResponseSignatureMissingError({ header: name });
        }
        throw new ZeroExResponseSignatureMalformedError({
          reason: `the signature covers the request header "${name}", which the request did not send`,
        });
      }
      value = value.trim();
    } else if (name === '@status' && !req) {
      value = String(params.status);
    } else if (name === '@method' && req) {
      value = request.method.toUpperCase();
    } else if (name === '@authority' && req) {
      value = request.url.host.toLowerCase();
    } else if (name === '@path' && req) {
      value = request.url.pathname;
    } else if (name === '@query' && req) {
      value = request.url.search === '' ? '?' : request.url.search;
    } else {
      throw new ZeroExResponseSignatureMalformedError({
        reason: `the signature covers the unsupported component "${name}"${req ? ';req' : ''}`,
      });
    }
    return `"${name}"${req ? ';req' : ''}: ${value}`;
  });
  lines.push(`"@signature-params": ${params.signatureInput.signatureParams}`);
  return lines.join('\n');
}

/** Parses a signature-input value given without its label. @internal Exported for the RFC 9421 vectors in the tests. */
export const parseZeroExSignatureParams = (signatureParams: string): SignatureInput =>
  parseSignatureInput(`sig=${signatureParams}`);

/**
 * Verifies an Ed25519 signature strictly (RFC 8032, no ZIP-215 leniency).
 *
 * @internal Exported for the RFC 9421 vectors in the tests; not part of the package's public API.
 * @param params - Signature to check.
 * @param params.signature - 64-byte signature.
 * @param params.message - Signed bytes.
 * @param params.publicKey - 32-byte public key.
 * @returns Whether the signature is valid; `false` as well when the key or the signature does not decode.
 */
export function verifyEd25519(params: {
  readonly signature: Uint8Array;
  readonly message: Uint8Array;
  readonly publicKey: Uint8Array;
}): boolean {
  try {
    return ed25519.verify(params.signature, params.message, params.publicKey, { zip215: false });
  } catch {
    return false;
  }
}

const isHeaders = (headers: unknown): headers is Pick<Headers, 'get'> =>
  typeof headers === 'object' &&
  headers !== null &&
  typeof (headers as { readonly get?: unknown }).get === 'function';

// Headers received from another service are not bound by the type: anything but a record is refused as malformed.
function readHeaderRecord(headers: unknown): (name: string) => unknown {
  if (typeof headers !== 'object' || headers === null) {
    throw new ZeroExResponseSignatureMalformedError({
      reason: 'the headers are neither a Headers nor a record by name',
    });
  }
  const record = new Map<string, unknown>(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return (name) => record.get(name);
}

function assertBodyDigest(contentDigest: string, body: Uint8Array) {
  let expected: string | undefined;
  for (const member of contentDigest.split(',')) {
    const match = DIGEST_MEMBER.exec(member.trim());
    if (match === null) {
      throw new ZeroExResponseSignatureMalformedError({
        reason: 'Content-Digest is not a dictionary of byte sequences',
      });
    }
    if (match[1] === 'sha-256') {
      expected = match[2];
    }
  }
  const digest = expected === undefined ? null : decodeBase64(expected);
  if (digest === null) {
    throw new ZeroExResponseSignatureMalformedError({
      reason: 'Content-Digest has no readable sha-256 member',
    });
  }
  if (bytesToHex(digest) !== sha256(body)) {
    throw new ZeroExResponseDigestMismatchError();
  }
}

/**
 * Verifies that 0x signed a response for exactly the given `GET` request, running every check 0x documents for its
 * RFC 9421 response signatures, in this order: the signature names a trusted key id and the `ed25519` algorithm; its
 * `created` time is within {@link ZERO_EX_SIGNATURE_MAX_AGE_SECONDS} of `now` and its `expires` time, if any, has
 * not passed; it covers `@status`, `content-digest` and the request's `@method`, `@authority`, `@path` and `@query`;
 * the sha-256 of `body` equals the response's `Content-Digest`; and the Ed25519 signature is valid over the signature
 * base rebuilt from `url`, `status` and the covered response headers. It makes no request. It proves where the bytes
 * come from and which request they answer, nothing about the quote inside:
 * parse the verified bytes and pass the quote to `validateZeroExQuote`. A verifier that receives `url` from another
 * party must also check that it is the request the action needs, and must pass that party's fields by name rather than
 * spread its object into these parameters, so that forwarded data can never set `now`.
 *
 * @see https://docs.0x.org/docs/developer-resources/response-signatures
 * @param params - Response to verify.
 * @param params.url - URL the request was sent to, as sent. Only its host, path and query are signed.
 * @param params.status - HTTP status of the response.
 * @param params.headers - Response headers: a `Headers` (any object with a `get` method, whatever its class), or a
 *   record by name in any letter case. Read:
 *   `signature-input`, `signature`, and each response header the signature covers.
 * @param params.body - Exact bytes of the response body as received, or the same bytes as hex.
 * @param params.trustedSigningKeys - 0x signing keys to trust, by key id: `ZERO_EX_SIGNING_KEYS` for the keys the SDK
 *   ships.
 * @param params.now - Current Unix time in seconds from the verifier's own clock.
 * @returns The key id and creation time of the accepted signature, and the components it covers.
 * @throws {ZeroExInvalidSigningKeyError} when `trustedSigningKeys` is not an object, or the trusted key the signature
 *   names is not an Ed25519 public key.
 * @throws {ZeroExResponseSignatureMissingError} when `signature-input`, `signature` or a covered response header is
 *   absent.
 * @throws {ZeroExResponseSignatureMalformedError} when `headers` is not a `Headers` or a record, a header that is
 *   read is not a string, a signature header, `Content-Digest`, `url` or a hex `body` cannot be read, `created` or `keyid` is absent, or the signature covers a component that cannot be derived.
 * @throws {ZeroExResponseSignatureUnknownKeyError} when the key id is not in `trustedSigningKeys`.
 * @throws {ZeroExResponseSignatureAlgorithmError} when `alg` is not `ed25519`.
 * @throws {ZeroExResponseSignatureStaleError} when `created` is more than 60 seconds from `now`, or `expires` has
 *   passed.
 * @throws {ZeroExResponseSignatureCoverageError} when a required component is not covered.
 * @throws {ZeroExResponseDigestMismatchError} when `body` does not hash to the response's `Content-Digest`.
 * @throws {ZeroExResponseSignatureInvalidError} when the signature does not verify.
 * @example
 * ```ts
 * import { verifyZeroExResponseSignature, type ZeroExTrustedSigningKeys } from "@morpho-org/morpho-sdk";
 *
 * declare const trustedSigningKeys: ZeroExTrustedSigningKeys; // from configuration, never from the 0x API host
 * declare const url: string; // the quote URL that was requested
 * declare const response: Response; // requested with an Accept-Signature header
 *
 * const body = new Uint8Array(await response.arrayBuffer());
 * const { keyId, created } = verifyZeroExResponseSignature({
 *   url,
 *   status: response.status,
 *   headers: response.headers,
 *   body,
 *   trustedSigningKeys,
 *   now: Math.floor(Date.now() / 1000),
 * });
 * const quote: unknown = JSON.parse(new TextDecoder().decode(body)); // parse only the verified bytes
 * ```
 */
export function verifyZeroExResponseSignature(params: {
  readonly url: string | URL;
  readonly status: number;
  readonly headers: Headers | Readonly<Record<string, string>>;
  readonly body: Uint8Array | Hex;
  readonly trustedSigningKeys: ZeroExTrustedSigningKeys;
  readonly now: number;
}): ZeroExVerifiedSignature {
  const { headers, trustedSigningKeys, now } = params;
  assertSigningKeyMap(trustedSigningKeys);
  // A Headers is told by its `get` method, not its class: an injected fetch may return one from a polyfill or
  // another realm, which `instanceof` misses and `Object.entries` reads as empty.
  const lookup: (name: string) => unknown = isHeaders(headers)
    ? (name) => headers.get(name)
    : readHeaderRecord(headers);
  const header = (name: string): string | null => {
    const value = lookup(name);
    if (value != null && typeof value !== 'string') {
      throw new ZeroExResponseSignatureMalformedError({
        reason: `the "${name}" header is not a string`,
      });
    }
    return value ?? null;
  };
  const required = (name: string): string => {
    const value = header(name);
    if (value === null) {
      throw new ZeroExResponseSignatureMissingError({ header: name });
    }
    return value;
  };

  const signatureInput = parseSignatureInput(required('signature-input'));
  const signatureMatch = SIGNATURE.exec(required('signature').trim());
  const signature = signatureMatch === null ? null : decodeBase64(signatureMatch[1] ?? '');
  if (signature === null) {
    throw new ZeroExResponseSignatureMalformedError({
      reason: 'Signature is not a single "sig" byte sequence',
    });
  }

  const keyId = signatureInput.params.get('keyid');
  const created = signatureInput.params.get('created');
  if (typeof keyId !== 'string' || typeof created !== 'number') {
    throw new ZeroExResponseSignatureMalformedError({
      reason: 'Signature-Input lacks a keyid string or a created time',
    });
  }
  // An own property only: a key id such as "constructor" must not resolve through the prototype.
  const key = Object.hasOwn(trustedSigningKeys, keyId) ? trustedSigningKeys[keyId] : undefined;
  if (key === undefined) {
    throw new ZeroExResponseSignatureUnknownKeyError({ keyId });
  }
  const publicKey = readSigningKey(keyId, key);
  const alg = signatureInput.params.get('alg');
  if (alg !== 'ed25519') {
    throw new ZeroExResponseSignatureAlgorithmError({
      alg: alg === undefined ? null : String(alg),
    });
  }

  const expires = signatureInput.params.get('expires');
  if (
    !Number.isFinite(now) ||
    Math.abs(now - created) > ZERO_EX_SIGNATURE_MAX_AGE_SECONDS ||
    (expires !== undefined && (typeof expires !== 'number' || now > expires))
  ) {
    throw new ZeroExResponseSignatureStaleError({ created, now });
  }

  const components = signatureInput.components.map(componentIdentifier);
  for (const component of REQUIRED_COMPONENTS) {
    if (!components.includes(component)) {
      throw new ZeroExResponseSignatureCoverageError({ component });
    }
  }

  if (typeof params.body === 'string' && !(isHex(params.body) && params.body.length % 2 === 0)) {
    throw new ZeroExResponseSignatureMalformedError({
      reason: 'the body is neither bytes nor hex of whole bytes',
    });
  }
  const body = typeof params.body === 'string' ? hexToBytes(params.body) : params.body;
  assertBodyDigest(required('content-digest'), body);

  let url: URL;
  try {
    url = new URL(params.url);
  } catch (error) {
    throw new ZeroExResponseSignatureMalformedError(
      { reason: 'the request URL does not parse' },
      { cause: error },
    );
  }
  const base = buildZeroExSignatureBase({
    signatureInput,
    request: { method: 'GET', url },
    status: params.status,
    header,
  });
  if (
    signature.length !== ED25519_SIGNATURE_BYTES ||
    !verifyEd25519({ signature, message: new TextEncoder().encode(base), publicKey })
  ) {
    throw new ZeroExResponseSignatureInvalidError({ keyId });
  }
  return { keyId, created, components };
}
