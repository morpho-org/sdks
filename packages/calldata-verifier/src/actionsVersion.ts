import { version } from './version.js';

/**
 * Actions API version this release verifies, sent as `Morpho-Actions-Version`.
 *
 * Each release of the verifier verifies exactly one API version, and only a breaking release
 * changes it (a major, or a minor while the package is 0.x). A proof whose signed `api_version`
 * differs is rejected, so upgrade the verifier to move to a newer API version.
 *
 * @example
 * ```ts
 * import { ACTIONS_API_VERSION } from "@morpho-org/calldata-verifier";
 *
 * console.info(`Verifying Actions API ${ACTIONS_API_VERSION}`); // "2026-12-16"
 * ```
 */
export const ACTIONS_API_VERSION = '2026-12-16';

/** Request headers that select the Actions API version this release verifies. */
export type ActionsRequestHeaders = {
  /** {@link ACTIONS_API_VERSION}. The API signs it into the proof as `api_version`. */
  readonly 'Morpho-Actions-Version': string;
  /** `ts/<package version>`. The API logs it per API key and never routes on it. */
  readonly 'Morpho-Calldata-Verifier': string;
};

/** Signed notice in an Actions API response served on a deprecated version. */
export interface ActionsDeprecation {
  /** Deprecated `YYYY-MM-DD` version that served the response. */
  readonly version: string;
  /** `YYYY-MM-DD` version that replaces it. */
  readonly replacement: string;
  /** ISO 8601 time after which the API answers this version with `410`. */
  readonly sunset_at: string;
  /** Oldest verifier releases that verify the replacement version. */
  readonly min_verifier: {
    /** `@morpho-org/calldata-verifier` release, such as `2.0.0`. */
    readonly ts: string;
    /** `calldata-verifier-go` module release, such as `v2.0.0`. */
    readonly go: string;
  };
}

/**
 * Returns the headers to send on every Actions API request so the API serves the version this
 * release verifies. Pure: no network access, API key or configuration.
 *
 * @returns A fresh object with `Morpho-Actions-Version` set to {@link ACTIONS_API_VERSION} and
 * `Morpho-Calldata-Verifier` set to `ts/<package version>`.
 *
 * @example
 * ```ts
 * import { actionsRequestHeaders } from "@morpho-org/calldata-verifier";
 *
 * const apiKey = process.env.MORPHO_API_KEY ?? "";
 * const vault = "0xbeef0e0834849aCC03f0089F01f4F1Eeb06873C9";
 * const response = await fetch(`https://api.morpho.org/v0/actions/vaults-v2/8453:${vault}/deposit`, {
 *   method: "POST",
 *   headers: { "content-type": "application/json", "x-api-key": apiKey, ...actionsRequestHeaders() },
 *   body: JSON.stringify({
 *     account: "0x545b6Cc751F0C47C202694cf835db2E3C071400A",
 *     amount: { unit: "assets", value: "1000000" },
 *     funding: { type: "erc20" },
 *     slippage_bps: 50,
 *   }),
 *   redirect: "error",
 * });
 * ```
 */
export function actionsRequestHeaders(): ActionsRequestHeaders {
  return {
    'Morpho-Actions-Version': ACTIONS_API_VERSION,
    'Morpho-Calldata-Verifier': `ts/${version}`,
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reads the deprecation notice from a parsed Actions API response body. The notice is covered
 * by the proof's response hash, so read it only from an authenticated body. `verifyActionResponse`
 * already returns it as `deprecation`; this helper serves the deprecated `verifyCalldata` path.
 * Use it to warn: it never blocks verification, and the API itself answers `410` after the
 * sunset.
 *
 * @param body - Parsed JSON response body, `{ data, deprecation? }`.
 * @returns The notice, or `null` when the response has no well-formed `deprecation` object,
 * which is the case on the current version.
 *
 * @example
 * ```ts
 * import {
 *   type ActionProofInput,
 *   type CalldataIntent,
 *   readActionsDeprecation,
 *   verifyCalldata,
 * } from "@morpho-org/calldata-verifier";
 *
 * declare const intent: CalldataIntent;
 * declare const proof: ActionProofInput; // built from the exact request and response bytes
 *
 * const body = JSON.parse(new TextDecoder().decode(proof.response.body));
 * verifyCalldata(intent, body.data.calls, { proof }); // throws unless the bytes are authenticated
 * const notice = readActionsDeprecation(body);
 * if (notice) console.warn(`Actions API ${notice.version} ends ${notice.sunset_at}`);
 * ```
 */
export function readActionsDeprecation(body: unknown): ActionsDeprecation | null {
  const deprecation = isObject(body) ? body.deprecation : undefined;
  if (!isObject(deprecation)) {
    return null;
  }
  const { version: deprecated, replacement, sunset_at, min_verifier } = deprecation;
  if (
    typeof deprecated !== 'string' ||
    typeof replacement !== 'string' ||
    typeof sunset_at !== 'string' ||
    !isObject(min_verifier) ||
    typeof min_verifier.ts !== 'string' ||
    typeof min_verifier.go !== 'string'
  ) {
    return null;
  }
  return {
    version: deprecated,
    replacement,
    sunset_at,
    min_verifier: { ts: min_verifier.ts, go: min_verifier.go },
  };
}
