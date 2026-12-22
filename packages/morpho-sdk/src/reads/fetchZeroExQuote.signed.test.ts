import { ed25519 } from '@noble/curves/ed25519';
import { bytesToHex, hexToBytes, sha256 } from 'viem';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { ZeroExTrustedSigningKeys } from '../types/zeroEx.js';

import {
  loadSignedResponse,
  RECORDED_KEY_ID,
  recordedSigningKeys,
  signedQuoteNames,
} from '../../test/fixtures/zeroExSignedResponses.js';
import {
  buildZeroExSignatureBase,
  parseZeroExSignatureParams,
  verifyZeroExResponseSignature,
  ZERO_EX_SIGNING_KEYS,
} from '../helpers/zeroExResponseSignature.js';
import {
  ZeroExInvalidSigningKeyError,
  ZeroExQuoteNoLiquidityError,
  ZeroExQuoteRequestError,
  ZeroExResponseDigestMismatchError,
  ZeroExResponseSignatureInvalidError,
  ZeroExResponseSignatureMissingError,
  ZeroExResponseSignatureStaleError,
  ZeroExResponseSignatureUnknownKeyError,
} from '../types/index.js';
import { fetchZeroExQuote } from './fetchZeroExQuote.js';

// The responses were recorded with the substitute bundle of the other recorded 0x fixtures as taker.
const { RECORDED_BUNDLE } = vi.hoisted(() => ({
  RECORDED_BUNDLE: '0x1111111111111111111111111111111111111111' as const,
}));

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@morpho-org/morpho-ts')>();
  const recordedChainIds = new Set<number>([
    original.ChainId.EthMainnet,
    original.ChainId.BaseMainnet,
  ]);
  return {
    ...original,
    isZeroExLeverageChain: (chainId: number) =>
      recordedChainIds.has(chainId) || original.isZeroExLeverageChain(chainId),
    getChainAddresses: (chainId: number) => {
      const addresses = original.getChainAddresses(chainId);
      if (!recordedChainIds.has(chainId)) {
        return addresses;
      }
      return {
        ...addresses,
        bundles: {
          ...addresses.bundles,
          zeroExLeverageBundlesV1: RECORDED_BUNDLE,
        },
      };
    },
  };
});

type Recorded = ReturnType<typeof loadSignedResponse>;
type QuoteParams = Parameters<typeof fetchZeroExQuote>[0];

function fetchQuoteWithUncheckedOptions(
  params: Omit<QuoteParams, 'trustedSigningKeys' | 'unsafeSkipSignatureVerification'> & {
    readonly trustedSigningKeys?: unknown;
    readonly unsafeSkipSignatureVerification?: unknown;
  },
) {
  return fetchZeroExQuote(params as unknown as QuoteParams);
}

/** Answers with the recorded response, whatever is asked, and keeps what was asked. */
function replay(recorded: Pick<Recorded, 'status' | 'headers' | 'body'>) {
  const calls: { readonly url: string; readonly headers: Headers }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) });
    return new Response(recorded.body.slice(), {
      status: recorded.status,
      headers: recorded.headers,
    });
  });
  return { fetch, calls };
}

function request(recorded: Recorded) {
  const { sdk } = recorded;
  if (sdk === null) {
    throw new Error('The recording holds no SDK request.');
  }
  return {
    chainId: sdk.chainId,
    kind: sdk.kind,
    marketParams: { loanToken: sdk.loanToken, collateralToken: sdk.collateralToken },
    userAddress: sdk.userAddress,
    amount: BigInt(sdk.amount),
    slippage: BigInt(sdk.slippage),
    deadline: BigInt(sdk.deadline),
    ...(sdk.swapFeePct !== undefined && {
      swapFeePct: BigInt(sdk.swapFeePct),
      swapFeeRecipient: sdk.swapFeeRecipient,
    }),
    apiKey: 'test-key',
  };
}

// Sequential: the tests set the system clock the signature's freshness is checked against; a shared clock would race.
describe.sequential('[INV-18] fetchZeroExQuote response signature verification', () => {
  const recorded = loadSignedResponse('signed-b-delever');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(recorded.created * 1000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each(signedQuoteNames)(
    'with keys: requests, verifies and returns the recorded signed response %s',
    async (name) => {
      const response = loadSignedResponse(name);
      vi.setSystemTime(response.created * 1000);
      const { fetch, calls } = replay(response);

      const quote = await fetchZeroExQuote({
        ...request(response),
        trustedSigningKeys: recordedSigningKeys,
        fetch,
      });

      // The SDK built, from the action's parameters alone, the exact URL 0x signed.
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(response.url);
      expect(calls[0]?.headers.get('accept-signature')).toBe('sig=()');
      expect(quote.signedResponse).toEqual({
        keyId: RECORDED_KEY_ID,
        created: response.created,
        components: [
          '@status',
          'content-type',
          'content-digest',
          '@method;req',
          '@authority;req',
          '@path;req',
          '@query;req',
        ],
        url: response.url,
        status: 200,
        headers: {
          'signature-input': response.headers['signature-input'],
          signature: response.headers.signature,
          'content-type': response.headers['content-type'],
          'content-digest': response.headers['content-digest'],
        },
        body: `0x${Buffer.from(response.body).toString('hex')}`,
      });
      const body = JSON.parse(Buffer.from(response.body).toString('utf8')) as {
        transaction: { data: string };
      };
      expect(quote.transaction.data).toBe(body.transaction.data);
    },
  );

  test('behavior: a downstream verifier accepts the returned signed response, and rebuilds the same quote from it', async () => {
    const quote = await fetchZeroExQuote({
      ...request(recorded),
      trustedSigningKeys: recordedSigningKeys,
      fetch: replay(recorded).fetch,
    });
    const { signedResponse } = quote;
    if (signedResponse === undefined) {
      throw new Error('The quote holds no signed response.');
    }

    vi.setSystemTime((recorded.created + 59) * 1000);
    expect(
      verifyZeroExResponseSignature({
        ...signedResponse,
        trustedSigningKeys: recordedSigningKeys,
        now: recorded.created + 59,
      }),
    ).toEqual({
      keyId: signedResponse.keyId,
      created: signedResponse.created,
      components: signedResponse.components,
    });
    // Replaying the proof through the fetch ties it to the request the action's parameters build, with no network.
    const rebuilt = await fetchZeroExQuote({
      ...request(recorded),
      apiKey: '',
      trustedSigningKeys: recordedSigningKeys,
      fetch: async () =>
        new Response(Uint8Array.from(hexToBytes(signedResponse.body)), {
          status: signedResponse.status,
          headers: signedResponse.headers,
        }),
    });
    expect(rebuilt).toEqual(quote);

    expect(() =>
      verifyZeroExResponseSignature({
        ...signedResponse,
        trustedSigningKeys: recordedSigningKeys,
        now: recorded.created + 61,
      }),
    ).toThrow(ZeroExResponseSignatureStaleError);
  });

  test.each(signedQuoteNames)(
    'default: without options, verifies the recorded signed response %s against the shipped keys',
    async (name) => {
      const response = loadSignedResponse(name);
      vi.setSystemTime(response.created * 1000);
      const { fetch, calls } = replay(response);

      const quote = await fetchZeroExQuote({ ...request(response), fetch });

      expect(calls[0]?.headers.get('accept-signature')).toBe('sig=()');
      expect(quote.signedResponse?.keyId).toBe(RECORDED_KEY_ID);
    },
  );

  test('failure: a throwing transport getter preserves the request error and its cause', async () => {
    const cause = new Error('Transport unavailable');
    await expect(
      fetchZeroExQuote({
        ...request(recorded),
        get fetch(): typeof globalThis.fetch {
          throw cause;
        },
      }),
    ).rejects.toMatchObject({ name: 'ZeroExQuoteRequestError', status: null, cause });
  });

  test('behavior: preserves transport options inherited from a prototype', async () => {
    const { fetch, calls } = replay(recorded);
    const { apiKey, ...quote } = request(recorded);
    const { signal } = new AbortController();
    class Transport {
      get fetch() {
        return fetch;
      }
      get apiKey() {
        return apiKey;
      }
      get signal() {
        return signal;
      }
    }

    await fetchZeroExQuote(Object.assign(new Transport(), quote));

    expect(calls[0]?.headers.get('0x-api-key')).toBe(apiKey);
    expect(fetch.mock.calls[0]?.[1]?.signal).toBe(signal);
  });

  test.each([false, 'true', 'false', 1, null])(
    'failure: unsafeSkipSignatureVerification = %j still requires a signature',
    async (unsafeSkipSignatureVerification) => {
      const unsigned = loadSignedResponse('unsigned-no-accept-signature');
      const { fetch, calls } = replay(unsigned);

      await expect(
        fetchQuoteWithUncheckedOptions({
          ...request(unsigned),
          unsafeSkipSignatureVerification,
          fetch,
        }),
      ).rejects.toThrow(ZeroExResponseSignatureMissingError);
      expect(calls[0]?.headers.get('accept-signature')).toBe('sig=()');
    },
  );

  test.each([undefined, recordedSigningKeys])(
    'failure: verifies the recorded 0x no-liquidity response with keys %s',
    async (trustedSigningKeys) => {
      const response = loadSignedResponse('signed-b-no-liquidity');
      vi.setSystemTime(response.created * 1000);
      const { fetch, calls } = replay(response);

      await expect(
        fetchZeroExQuote({ ...request(response), trustedSigningKeys, fetch }),
      ).rejects.toThrow(ZeroExQuoteNoLiquidityError);
      expect(calls[0]?.url).toBe(response.url);
      expect(calls[0]?.headers.get('accept-signature')).toBe('sig=()');
    },
  );

  test('failure: a verified no-liquidity response still throws ZeroExQuoteNoLiquidityError', async () => {
    const privateKey = new Uint8Array(32).fill(9);
    const keyId = '0x-signing-key-test-no-liquidity';
    const body = new TextEncoder().encode('{"liquidityAvailable":false}');
    const signatureParams = `("@status" "content-type" "content-digest" "@method";req "@authority";req "@path";req "@query";req);created=${recorded.created};keyid="${keyId}";alg="ed25519";tag="0x-swap-api"`;
    const headers = {
      'content-type': 'application/json',
      'content-digest': `sha-256=:${Buffer.from(sha256(body, 'bytes')).toString('base64')}:`,
    };
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const signatureBase = buildZeroExSignatureBase({
        signatureInput: parseZeroExSignatureParams(signatureParams),
        request: { method: 'GET', url: new URL(String(input)) },
        status: 200,
        header: (name) => headers[name as keyof typeof headers] ?? null,
      });
      const signature = ed25519.sign(new TextEncoder().encode(signatureBase), privateKey);
      return new Response(body, {
        status: 200,
        headers: {
          ...headers,
          'signature-input': `sig=${signatureParams}`,
          signature: `sig=:${Buffer.from(signature).toString('base64')}:`,
        },
      });
    });

    await expect(
      fetchZeroExQuote({
        ...request(recorded),
        trustedSigningKeys: { [keyId]: bytesToHex(ed25519.getPublicKey(privateKey)) },
        fetch,
      }),
    ).rejects.toThrow(ZeroExQuoteNoLiquidityError);
  });

  test('failure: without options, an unsigned 2xx response is refused', async () => {
    const unsigned = loadSignedResponse('unsigned-no-accept-signature');
    const { fetch } = replay(unsigned);

    await expect(fetchZeroExQuote({ ...request(unsigned), fetch })).rejects.toThrow(
      ZeroExResponseSignatureMissingError,
    );
  });

  test('behavior: trusted keys replace the shipped keys rather than extend them', async () => {
    const run = (trustedSigningKeys: ZeroExTrustedSigningKeys) =>
      fetchZeroExQuote({ ...request(recorded), trustedSigningKeys, fetch: replay(recorded).fetch });
    const nextKey = { 'next-key': `0x${'11'.repeat(32)}` } as const;

    await expect(run(nextKey)).rejects.toThrow(ZeroExResponseSignatureUnknownKeyError);
    await expect(run({ ...ZERO_EX_SIGNING_KEYS, ...nextKey })).resolves.toHaveProperty(
      'signedResponse.keyId',
      RECORDED_KEY_ID,
    );
  });

  test('behavior: the explicit opt-out requests, checks and returns no signature', async () => {
    vi.setSystemTime((recorded.created + 3600) * 1000);
    const { fetch, calls } = replay(recorded);

    const quote = await fetchZeroExQuote({
      ...request(recorded),
      unsafeSkipSignatureVerification: true,
      fetch,
    });

    expect(calls[0]?.headers.has('accept-signature')).toBe(false);
    expect([...(calls[0]?.headers.keys() ?? [])].sort()).toEqual(['0x-api-key', '0x-version']);
    expect(quote).not.toHaveProperty('signedResponse');
  });

  test('behavior: trusted keys win over the opt-out, so the response is still verified', async () => {
    const unsigned = loadSignedResponse('unsigned-no-accept-signature');
    const run = (response: Parameters<typeof replay>[0]) =>
      fetchQuoteWithUncheckedOptions({
        ...request(recorded),
        trustedSigningKeys: recordedSigningKeys,
        unsafeSkipSignatureVerification: true,
        fetch: replay(response).fetch,
      });

    await expect(run(unsigned)).rejects.toThrow(ZeroExResponseSignatureMissingError);
    await expect(run(recorded)).resolves.toHaveProperty('signedResponse');
  });

  test('failure: a response signed for another request is refused', async () => {
    const run = (overrides: Partial<ReturnType<typeof request>>) =>
      fetchZeroExQuote({
        ...request(recorded),
        ...overrides,
        trustedSigningKeys: recordedSigningKeys,
        fetch: replay(recorded).fetch,
      });

    await expect(run({ amount: BigInt(recorded.sdk?.amount ?? 0) + 1n })).rejects.toThrow(
      ZeroExResponseSignatureInvalidError,
    );
    await expect(run({ slippage: 6_000_000_000_000_000n })).rejects.toThrow(
      ZeroExResponseSignatureInvalidError,
    );
    await expect(run({ deadline: BigInt(recorded.sdk?.deadline ?? 0) + 1n })).rejects.toThrow(
      ZeroExResponseSignatureInvalidError,
    );
    await expect(
      run({ txOrigin: '0x4444444444444444444444444444444444444444' } as never),
    ).rejects.toThrow(ZeroExResponseSignatureInvalidError);
  });

  test('failure: an altered body is refused before it is parsed', async () => {
    // Valid JSON of a valid quote, with one calldata digit changed: only the signature check can tell.
    const text = Buffer.from(recorded.body).toString('utf8');
    const altered = text.replace(/"data":"0x([0-9a-f]{20})/, (_, head: string) => {
      const digit = head.startsWith('0') ? '1' : '0';
      return `"data":"0x${digit}${head.slice(1)}`;
    });
    expect(altered).not.toBe(text);
    expect(altered).toHaveLength(text.length);
    const parse = vi.spyOn(JSON, 'parse');

    await expect(
      fetchZeroExQuote({
        ...request(recorded),
        trustedSigningKeys: recordedSigningKeys,
        fetch: replay({ ...recorded, body: new TextEncoder().encode(altered) }).fetch,
      }),
    ).rejects.toThrow(ZeroExResponseDigestMismatchError);
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  test('failure: an unsigned 2xx response is refused', async () => {
    const unsigned = loadSignedResponse('unsigned-no-accept-signature');

    await expect(
      fetchZeroExQuote({
        ...request(recorded),
        trustedSigningKeys: recordedSigningKeys,
        fetch: replay(unsigned).fetch,
      }),
    ).rejects.toThrow(ZeroExResponseSignatureMissingError);
  });

  test('failure: a stale signed response is refused', async () => {
    vi.setSystemTime((recorded.created + 61) * 1000);

    await expect(
      fetchZeroExQuote({
        ...request(recorded),
        trustedSigningKeys: recordedSigningKeys,
        fetch: replay(recorded).fetch,
      }),
    ).rejects.toThrow(ZeroExResponseSignatureStaleError);
  });

  test('failure: an empty trusted set asks for a signature and refuses every response', async () => {
    const { fetch, calls } = replay(recorded);

    await expect(
      fetchZeroExQuote({ ...request(recorded), trustedSigningKeys: {}, fetch }),
    ).rejects.toThrow(ZeroExResponseSignatureUnknownKeyError);
    expect(calls[0]?.headers.get('accept-signature')).toBe('sig=()');
  });

  test('failure: an invalid trusted key is refused before any request', async () => {
    const { fetch } = replay(recorded);

    for (const next of ['0x1234', `0x${'ff'.repeat(32)}`] as const) {
      await expect(
        fetchZeroExQuote({
          ...request(recorded),
          trustedSigningKeys: { ...recordedSigningKeys, next },
          fetch,
        }),
      ).rejects.toThrow(ZeroExInvalidSigningKeyError);
    }
    await expect(
      fetchQuoteWithUncheckedOptions({ ...request(recorded), trustedSigningKeys: null, fetch }),
    ).rejects.toThrow(ZeroExInvalidSigningKeyError);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('behavior: a non-2xx response is a request error, signed or not, and is not verified', async () => {
    const signedError = loadSignedResponse('signed-err-400');
    vi.setSystemTime((signedError.created + 3600) * 1000);

    await expect(
      fetchZeroExQuote({
        ...request(recorded),
        trustedSigningKeys: recordedSigningKeys,
        fetch: replay(signedError).fetch,
      }),
    ).rejects.toMatchObject({
      name: 'ZeroExQuoteRequestError',
      status: 400,
      code: 'INPUT_INVALID',
    });
    await expect(
      fetchZeroExQuote({
        ...request(recorded),
        trustedSigningKeys: recordedSigningKeys,
        fetch: replay({
          status: 401,
          headers: { 'content-type': 'application/json' },
          body: new TextEncoder().encode('{"message":"Unauthorized"}'),
        }).fetch,
      }),
    ).rejects.toThrow(ZeroExQuoteRequestError);
  });

  test('failure: a 2xx body that fails to download is a request error with its cause', async () => {
    const cause = new Error('aborted');
    const response = new Response(null, { status: 200 });
    vi.spyOn(response, 'arrayBuffer').mockRejectedValue(cause);

    await expect(
      fetchZeroExQuote({
        ...request(recorded),
        trustedSigningKeys: recordedSigningKeys,
        fetch: async () => response,
      }),
    ).rejects.toMatchObject({ name: 'ZeroExQuoteRequestError', status: null, cause });
  });
});
