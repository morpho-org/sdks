import { ZeroExQuoteError } from './leverageError.js';

/**
 * Base class for refusals of a 0x response whose signature `verifyZeroExResponseSignature` could not accept. The
 * response is not parsed and no quote is returned. It is a {@link ZeroExQuoteError}: fetch a new quote, except for
 * {@link ZeroExResponseSignatureUnknownKeyError} and {@link ZeroExInvalidSigningKeyError}, which need the trusted
 * signing keys fixed first.
 *
 * @example
 * ```ts
 * import {
 *   ZeroExInvalidSigningKeyError,
 *   ZeroExResponseSignatureError,
 *   ZeroExResponseSignatureUnknownKeyError,
 * } from "@morpho-org/morpho-sdk";
 *
 * declare const error: unknown;
 * if (
 *   error instanceof ZeroExResponseSignatureUnknownKeyError ||
 *   error instanceof ZeroExInvalidSigningKeyError
 * ) {
 *   // Fix the trusted keys first: add the key 0x publishes for an unknown error.keyId (0x rotated its key), or
 *   // correct the invalid one. Requoting with the same keys is refused again.
 * } else if (error instanceof ZeroExResponseSignatureError) {
 *   // The response is not proven to come from 0x for this request: drop it and fetch a new quote.
 * }
 * ```
 */
export abstract class ZeroExResponseSignatureError extends ZeroExQuoteError {}

/**
 * Thrown when a trusted 0x signing key is not an Ed25519 public key: a hex value that is not 32 bytes, a JWK that is
 * not `kty: "OKP"`, `crv: "Ed25519"` with a base64url `x` of 32 bytes, 32 bytes that are not a point of the curve or
 * are a small-order point, or a JWK whose `kid` differs from the key id it is trusted under; or when the set of trusted keys is
 * not an object. `fetchZeroExQuote` throws it before any request.
 *
 * @example
 * ```ts
 * import { ZeroExInvalidSigningKeyError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExInvalidSigningKeyError({ keyId: "0x-signing-key-prod-24092026", reason: "x is not 32 bytes" });
 * ```
 */
export class ZeroExInvalidSigningKeyError extends ZeroExResponseSignatureError {
  /**
   * @param params - Refused key.
   * @param params.keyId - Key id the key is trusted under, or `null` when the set of trusted keys itself is not an
   *   object keyed by key id.
   * @param params.reason - What is wrong with the key.
   */
  public constructor(params: { readonly keyId: string | null; readonly reason: string }) {
    super(
      params.keyId === null
        ? `Trusted 0x signing keys are invalid: ${params.reason}. Pass an object from each key id to the Ed25519 public key 0x publishes for it.`
        : `Trusted 0x signing key "${params.keyId}" is invalid: ${params.reason}. Pass the Ed25519 public key 0x publishes for this key id, as its JWK or as 32 bytes of hex.`,
    );
    this.keyId = params.keyId;
    this.reason = params.reason;
    this.name = 'ZeroExInvalidSigningKeyError';
  }

  /** Key id the key is trusted under, or `null` when the set of trusted keys itself is not an object. */
  public readonly keyId: string | null;
  /** What is wrong with the key. */
  public readonly reason: string;
}

/**
 * Thrown when a 0x response that must be signed lacks a header the verification needs: `Signature-Input`,
 * `Signature`, `Content-Digest` or a response header the signature covers. 0x does not sign a response rejected before
 * its API (an invalid API key, a rate limit) or a request sent without `Accept-Signature`.
 *
 * @example
 * ```ts
 * import { ZeroExResponseSignatureMissingError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExResponseSignatureMissingError({ header: "signature-input" });
 * ```
 */
export class ZeroExResponseSignatureMissingError extends ZeroExResponseSignatureError {
  /**
   * @param params - Missing header.
   * @param params.header - Lowercase name of the response header that is absent.
   */
  public constructor(params: { readonly header: string }) {
    super(
      `0x response is not signed: it has no "${params.header}" header. Fetch a new allowance-holder quote. If it fails the same way, check that your transport sends Accept-Signature and keeps the "${params.header}" response header.`,
    );
    this.header = params.header;
    this.name = 'ZeroExResponseSignatureMissingError';
  }

  /** Lowercase name of the response header that is absent. */
  public readonly header: string;
}

/**
 * Thrown when a signature header of a 0x response cannot be read: a `Signature-Input` that is not the single
 * `sig` member 0x documents, in canonical form, with a `created` time and a `keyid`; a `Signature` that is not one
 * base64 byte sequence labelled `sig`; a `Content-Digest` without a readable `sha-256` member; a covered component the
 * verification cannot derive; or a request URL that does not parse.
 *
 * @example
 * ```ts
 * import { ZeroExResponseSignatureMalformedError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExResponseSignatureMalformedError({ reason: "Signature-Input is not a single sig member" });
 * ```
 */
export class ZeroExResponseSignatureMalformedError extends ZeroExResponseSignatureError {
  /**
   * @param params - Parsing details.
   * @param params.reason - What could not be read.
   * @param options - Standard error options; `cause` carries the underlying failure.
   */
  public constructor(params: { readonly reason: string }, options?: ErrorOptions) {
    super(
      `0x response signature is malformed: ${params.reason}. Fetch a new allowance-holder quote.`,
      options,
    );
    this.reason = params.reason;
    this.name = 'ZeroExResponseSignatureMalformedError';
  }

  /** What could not be read. */
  public readonly reason: string;
}

/**
 * Thrown when a 0x response is signed with a key id that is not among the trusted signing keys. 0x rotates its signing
 * keys and publishes the new one ahead of the rotation: add it to the trusted keys, which needs no SDK release.
 *
 * @see https://docs.0x.org/docs/developer-resources/response-signatures#key-rotation
 * @example
 * ```ts
 * import { ZeroExResponseSignatureUnknownKeyError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExResponseSignatureUnknownKeyError({ keyId: "0x-signing-key-prod-01012027" });
 * ```
 */
export class ZeroExResponseSignatureUnknownKeyError extends ZeroExResponseSignatureError {
  /**
   * @param params - Refused signature.
   * @param params.keyId - Key id the signature names.
   */
  public constructor(params: { readonly keyId: string }) {
    super(
      `0x response is signed with key "${params.keyId}", which is not a trusted 0x signing key. Add the key 0x publishes for that key id to the trusted signing keys, then fetch a new quote.`,
    );
    this.keyId = params.keyId;
    this.name = 'ZeroExResponseSignatureUnknownKeyError';
  }

  /** Key id the signature names. */
  public readonly keyId: string;
}

/**
 * Thrown when a 0x response signature declares an algorithm other than `ed25519`, or none.
 *
 * @example
 * ```ts
 * import { ZeroExResponseSignatureAlgorithmError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExResponseSignatureAlgorithmError({ alg: "hmac-sha256" });
 * ```
 */
export class ZeroExResponseSignatureAlgorithmError extends ZeroExResponseSignatureError {
  /**
   * @param params - Refused signature.
   * @param params.alg - Algorithm the signature declares, or `null` when it declares none.
   */
  public constructor(params: { readonly alg: string | null }) {
    super(
      `0x response signature declares algorithm "${params.alg ?? 'none'}", not "ed25519". Fetch a new allowance-holder quote.`,
    );
    this.alg = params.alg;
    this.name = 'ZeroExResponseSignatureAlgorithmError';
  }

  /** Algorithm the signature declares, or `null` when it declares none. */
  public readonly alg: string | null;
}

/**
 * Thrown when a 0x response signature is not fresh: its `created` time is more than
 * `ZERO_EX_SIGNATURE_MAX_AGE_SECONDS` (60) from the verifier's clock, in the past or in the future, or its `expires`
 * time has passed. A verifier that receives the response from another service must run within that window.
 *
 * @example
 * ```ts
 * import { ZeroExResponseSignatureStaleError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExResponseSignatureStaleError({ created: 1_796_996_457, now: 1_796_996_600 });
 * ```
 */
export class ZeroExResponseSignatureStaleError extends ZeroExResponseSignatureError {
  /**
   * @param params - Refused signature.
   * @param params.created - Signature creation time, in Unix seconds.
   * @param params.now - Verifier's clock, in Unix seconds.
   */
  public constructor(params: { readonly created: number; readonly now: number }) {
    super(
      `0x response signature created at ${params.created} is not fresh at ${params.now}. Fetch a new allowance-holder quote, and check the verifier's clock if this repeats.`,
    );
    this.created = params.created;
    this.now = params.now;
    this.name = 'ZeroExResponseSignatureStaleError';
  }

  /** Signature creation time, in Unix seconds. */
  public readonly created: number;
  /** Verifier's clock, in Unix seconds. */
  public readonly now: number;
}

/**
 * Thrown when a 0x response signature does not cover a component 0x documents as required: `@status`,
 * `content-digest` or the request's `@method`, `@authority`, `@path` and `@query`. Such a signature does not bind the
 * body to the request that was sent.
 *
 * @example
 * ```ts
 * import { ZeroExResponseSignatureCoverageError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExResponseSignatureCoverageError({ component: "@query;req" });
 * ```
 */
export class ZeroExResponseSignatureCoverageError extends ZeroExResponseSignatureError {
  /**
   * @param params - Refused signature.
   * @param params.component - Required component the signature leaves out, with its `;req` flag.
   */
  public constructor(params: { readonly component: string }) {
    super(
      `0x response signature does not cover "${params.component}". Fetch a new allowance-holder quote.`,
    );
    this.component = params.component;
    this.name = 'ZeroExResponseSignatureCoverageError';
  }

  /** Required component the signature leaves out, with its `;req` flag. */
  public readonly component: string;
}

/**
 * Thrown when the sha-256 of a 0x response body differs from the response's `Content-Digest`: the body is not the
 * one the signature covers.
 *
 * @example
 * ```ts
 * import { ZeroExResponseDigestMismatchError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExResponseDigestMismatchError();
 * ```
 */
export class ZeroExResponseDigestMismatchError extends ZeroExResponseSignatureError {
  public constructor() {
    super(
      '0x response body does not match its Content-Digest. Fetch a new allowance-holder quote.',
    );
    this.name = 'ZeroExResponseDigestMismatchError';
  }
}

/**
 * Thrown when the Ed25519 signature of a 0x response does not verify, under the trusted key its `keyid` names, over
 * the signature base rebuilt from the request that was sent and the response that was received: the status, a covered
 * header or the request's URL differs from what 0x signed, or the signature is not 0x's.
 *
 * @example
 * ```ts
 * import { ZeroExResponseSignatureInvalidError } from "@morpho-org/morpho-sdk";
 *
 * const error = new ZeroExResponseSignatureInvalidError({ keyId: "0x-signing-key-prod-24092026" });
 * ```
 */
export class ZeroExResponseSignatureInvalidError extends ZeroExResponseSignatureError {
  /**
   * @param params - Refused signature.
   * @param params.keyId - Key id the signature names.
   */
  public constructor(params: { readonly keyId: string }) {
    super(
      `0x response signature is invalid for key "${params.keyId}" and the request that was sent. Fetch a new allowance-holder quote.`,
    );
    this.keyId = params.keyId;
    this.name = 'ZeroExResponseSignatureInvalidError';
  }

  /** Key id the signature names. */
  public readonly keyId: string;
}
