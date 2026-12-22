import type { Address } from 'viem';

import { readFileSync } from 'node:fs';

import type { ZeroExLeverageSwapKind, ZeroExTrustedSigningKeys } from '../../src/index.js';

/**
 * Key id and public key 0x documented for its response signatures on 2026-12-11.
 * Kept apart from `ZERO_EX_SIGNING_KEYS` so the tests that pass it keep
 * verifying the recordings after the SDK follows a 0x rotation; the constant's own tests change with the rotation.
 *
 * @see https://docs.0x.org/docs/developer-resources/response-signatures#public-keys
 */
export const RECORDED_KEY_ID = '0x-signing-key-prod-24092026';
export const recordedSigningKeys = {
  [RECORDED_KEY_ID]: {
    kty: 'OKP',
    crv: 'Ed25519',
    kid: RECORDED_KEY_ID,
    x: '19P3C981JsyQsqwVho8Tlabx51rslvdruSH59mGuWn0',
  },
} as const satisfies ZeroExTrustedSigningKeys;

/** Recorded quotes, each requested with the query `fetchZeroExQuote` builds for its `sdk` parameters. */
export const signedQuoteNames = [
  'signed-b-lever',
  'signed-b-delever',
  'signed-b-delever-fee2500',
  'signed-b-close',
  'signed-m-lever',
  'signed-m-delever',
] as const;

/** Signed quote requests, including the response without a fill. */
export const signedResponseNames = [...signedQuoteNames, 'signed-b-no-liquidity'] as const;

interface RecordedFile {
  readonly url: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly bodyBase64: string;
  readonly sdk: {
    readonly chainId: number;
    readonly kind: ZeroExLeverageSwapKind;
    readonly loanToken: Address;
    readonly collateralToken: Address;
    readonly userAddress: Address;
    readonly amount: string;
    readonly slippage: string;
    readonly deadline: string;
    readonly swapFeePct?: string;
    readonly swapFeeRecipient?: Address;
  } | null;
}

/**
 * Loads a response recorded from the 0x API: the request URL, the status, the
 * headers and the exact body bytes. `created` is the signature's own time, the clock the tests verify at.
 */
export function loadSignedResponse(
  name: (typeof signedResponseNames)[number] | 'signed-err-400' | 'unsigned-no-accept-signature',
) {
  const file = JSON.parse(
    readFileSync(new URL(`./zeroExSignedResponses/${name}.json`, import.meta.url), 'utf8'),
  ) as RecordedFile;
  const created = /;created=(\d+)/.exec(file.headers['signature-input'] ?? '')?.[1];
  return {
    url: file.url,
    status: file.status,
    headers: file.headers,
    body: Uint8Array.from(Buffer.from(file.bodyBase64, 'base64')),
    created: Number(created),
    sdk: file.sdk,
  };
}
