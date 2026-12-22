import { ed25519 } from '@noble/curves/ed25519';
import { bytesToHex, sha256 } from 'viem';
import { describe, expect, test } from 'vitest';

import type { ZeroExTrustedSigningKeys } from '../types/zeroEx.js';

import {
  loadSignedResponse,
  RECORDED_KEY_ID,
  recordedSigningKeys,
  signedResponseNames,
} from '../../test/fixtures/zeroExSignedResponses.js';
import {
  ZeroExInvalidSigningKeyError,
  ZeroExQuoteError,
  ZeroExResponseDigestMismatchError,
  ZeroExResponseSignatureAlgorithmError,
  ZeroExResponseSignatureCoverageError,
  ZeroExResponseSignatureError,
  ZeroExResponseSignatureInvalidError,
  ZeroExResponseSignatureMalformedError,
  ZeroExResponseSignatureMissingError,
  ZeroExResponseSignatureStaleError,
  ZeroExResponseSignatureUnknownKeyError,
} from '../types/index.js';
import {
  buildZeroExSignatureBase,
  parseZeroExSignatureParams,
  validateZeroExSigningKeys,
  verifyEd25519,
  ZERO_EX_SIGNING_KEYS,
  verifyZeroExResponseSignature,
  ZERO_EX_SIGNATURE_MAX_AGE_SECONDS,
} from './zeroExResponseSignature.js';

const recorded = loadSignedResponse('signed-b-delever');
type VerifyParams = Parameters<typeof verifyZeroExResponseSignature>[0];
const verifyRecorded = (overrides: Partial<VerifyParams> = {}) =>
  verifyZeroExResponseSignature({
    url: recorded.url,
    status: recorded.status,
    headers: recorded.headers,
    body: recorded.body,
    trustedSigningKeys: recordedSigningKeys,
    now: recorded.created,
    ...overrides,
  });
const withHeader = (name: string, value: string | undefined) => {
  const { [name]: _, ...rest } = recorded.headers;
  return value === undefined ? rest : { ...rest, [name]: value };
};
const signatureInput = recorded.headers['signature-input'] ?? '';

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

// A second signer, standing for the key 0x publishes ahead of a rotation. The private key exists only in this test.
const NEXT_KEY_ID = '0x-signing-key-test-next';
const nextPrivateKey = new Uint8Array(32).fill(7);
const nextPublicKey = ed25519.getPublicKey(nextPrivateKey);
const TEST_URL = 'https://api.0x.org/swap/allowance-holder/quote?chainId=8453&sellAmount=1';
const TEST_CREATED = 1_800_000_000;

/** Signs a response the way 0x does, with the test key, over the components and parameters given. */
function sign({
  components = '"@status" "content-type" "content-digest" "@method";req "@authority";req "@path";req "@query";req',
  parameters = `;created=${TEST_CREATED};keyid="${NEXT_KEY_ID}";alg="ed25519";tag="0x-swap-api"`,
  extraHeaders = {},
}: {
  readonly components?: string;
  readonly parameters?: string;
  readonly extraHeaders?: Record<string, string>;
} = {}) {
  const body = new TextEncoder().encode('{"liquidityAvailable":false}');
  const signatureParams = `(${components})${parameters}`;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'content-digest': `sha-256=:${base64(sha256(body, 'bytes'))}:`,
    ...extraHeaders,
  };
  const signatureBase = buildZeroExSignatureBase({
    signatureInput: parseZeroExSignatureParams(signatureParams),
    request: { method: 'GET', url: new URL(TEST_URL) },
    status: 200,
    header: (name) => headers[name] ?? null,
  });
  const signature = ed25519.sign(new TextEncoder().encode(signatureBase), nextPrivateKey);
  return {
    url: TEST_URL,
    status: 200,
    body,
    headers: {
      ...headers,
      'signature-input': `sig=${signatureParams}`,
      signature: `sig=:${base64(signature)}:`,
    },
    now: TEST_CREATED,
  };
}

describe('[INV-18] ZERO_EX_SIGNING_KEYS', () => {
  test('default: holds the key 0x publishes, which verifies every recorded response', () => {
    expect(ZERO_EX_SIGNING_KEYS).toEqual(recordedSigningKeys);
    expect(validateZeroExSigningKeys(ZERO_EX_SIGNING_KEYS)).toBeUndefined();
    for (const name of signedResponseNames) {
      const response = loadSignedResponse(name);
      expect(
        verifyZeroExResponseSignature({
          ...response,
          trustedSigningKeys: ZERO_EX_SIGNING_KEYS,
          now: response.created,
        }).keyId,
      ).toBe(RECORDED_KEY_ID);
    }
  });

  test('behavior: is frozen at both levels, so no module can rewrite the default trust anchor', () => {
    expect(Object.isFrozen(ZERO_EX_SIGNING_KEYS)).toBe(true);
    for (const key of Object.values(ZERO_EX_SIGNING_KEYS)) {
      expect(Object.isFrozen(key)).toBe(true);
    }
  });
});

describe('[INV-18] verifyZeroExResponseSignature', () => {
  test.each(signedResponseNames)('default: accepts the recorded 0x response %s', (name) => {
    const response = loadSignedResponse(name);

    expect(
      verifyZeroExResponseSignature({
        url: response.url,
        status: response.status,
        headers: response.headers,
        body: response.body,
        trustedSigningKeys: recordedSigningKeys,
        now: response.created,
      }),
    ).toEqual({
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
    });
  });

  test('default: accepts a signed error response, which 0x signs when its API answers', () => {
    const response = loadSignedResponse('signed-err-400');

    expect(
      verifyZeroExResponseSignature({
        ...response,
        trustedSigningKeys: recordedSigningKeys,
        now: response.created,
      }),
    ).toMatchObject({ keyId: RECORDED_KEY_ID });
  });

  test('behavior: accepts a Headers object, header names in any case, a URL object, a hex body and a hex key', () => {
    const jwk = recordedSigningKeys[RECORDED_KEY_ID];
    const key = bytesToHex(Buffer.from(jwk.x, 'base64url'));

    expect(verifyRecorded({ headers: new Headers(recorded.headers) }).keyId).toBe(RECORDED_KEY_ID);
    expect(
      verifyRecorded({
        url: new URL(recorded.url),
        body: bytesToHex(recorded.body),
        headers: Object.fromEntries(
          Object.entries(recorded.headers).map(([name, value]) => [name.toUpperCase(), value]),
        ),
        trustedSigningKeys: { [RECORDED_KEY_ID]: key },
      }).keyId,
    ).toBe(RECORDED_KEY_ID);
  });

  test('failure: rejects a missing verifier clock', () => {
    expect(() => verifyRecorded({ now: undefined })).toThrow(ZeroExResponseSignatureStaleError);
  });

  test('failure: a flipped body byte is a digest mismatch', () => {
    const body = recorded.body.slice();
    body[body.length - 2] = (body[body.length - 2] ?? 0) ^ 1;

    expect(() => verifyRecorded({ body })).toThrow(ZeroExResponseDigestMismatchError);
  });

  test('failure: a body with a forged Content-Digest is an invalid signature', () => {
    const body = new TextEncoder().encode('{}');

    expect(() =>
      verifyRecorded({
        body,
        headers: withHeader('content-digest', `sha-256=:${base64(sha256(body, 'bytes'))}:`),
      }),
    ).toThrow(ZeroExResponseSignatureInvalidError);
  });

  test.each([
    [
      'query',
      recorded.url.replace('sellAmount=100000000000000000', 'sellAmount=200000000000000000'),
    ],
    ['query order', recorded.url.replace(/\?(chainId=\d+)&(sellToken=\w+)/, '?$2&$1')],
    ['path', recorded.url.replace('/allowance-holder/quote', '/allowance-holder/price')],
    ['host', recorded.url.replace('api.0x.org', 'api.0x.example')],
    ['port', recorded.url.replace('api.0x.org', 'api.0x.org:8443')],
  ])('failure: another request %s is an invalid signature', (_, url) => {
    expect(url).not.toBe(recorded.url);
    expect(() => verifyRecorded({ url })).toThrow(ZeroExResponseSignatureInvalidError);
  });

  test('failure: another status or content type is an invalid signature', () => {
    expect(() => verifyRecorded({ status: 201 })).toThrow(ZeroExResponseSignatureInvalidError);
    expect(() => verifyRecorded({ headers: withHeader('content-type', 'text/plain') })).toThrow(
      ZeroExResponseSignatureInvalidError,
    );
  });

  test('failure: a key id that is not trusted is refused, including one that names an Object.prototype member', () => {
    expect(() => verifyRecorded({ trustedSigningKeys: {} })).toThrow(
      ZeroExResponseSignatureUnknownKeyError,
    );
    const error = (() => {
      try {
        verifyRecorded({
          headers: withHeader(
            'signature-input',
            signatureInput.replace(RECORDED_KEY_ID, 'constructor'),
          ),
        });
      } catch (thrown) {
        return thrown;
      }
    })();
    expect(error).toBeInstanceOf(ZeroExResponseSignatureUnknownKeyError);
    expect(error).toMatchObject({ keyId: 'constructor' });
  });

  test('failure: the right key id with another public key is an invalid signature', () => {
    expect(() =>
      verifyRecorded({ trustedSigningKeys: { [RECORDED_KEY_ID]: bytesToHex(nextPublicKey) } }),
    ).toThrow(ZeroExResponseSignatureInvalidError);
  });

  test.each([
    [
      'another algorithm',
      signatureInput.replace('alg="ed25519"', 'alg="hmac-sha256"'),
      'hmac-sha256',
    ],
    ['no algorithm', signatureInput.replace(';alg="ed25519"', ''), null],
  ])('failure: %s is refused', (_, value, alg) => {
    const run = () => verifyRecorded({ headers: withHeader('signature-input', value) });

    expect(run).toThrow(ZeroExResponseSignatureAlgorithmError);
    expect(run).toThrow(expect.objectContaining({ alg }));
  });

  test('failure: a signature created more than 60 seconds from the clock, either way, is stale', () => {
    const max = ZERO_EX_SIGNATURE_MAX_AGE_SECONDS;

    expect(max).toBe(60);
    expect(verifyRecorded({ now: recorded.created + max }).created).toBe(recorded.created);
    expect(verifyRecorded({ now: recorded.created - max }).created).toBe(recorded.created);
    expect(() => verifyRecorded({ now: recorded.created + max + 1 })).toThrow(
      ZeroExResponseSignatureStaleError,
    );
    expect(() => verifyRecorded({ now: recorded.created - max - 1 })).toThrow(
      ZeroExResponseSignatureStaleError,
    );
    expect(() => verifyRecorded({ now: Number.NaN })).toThrow(ZeroExResponseSignatureStaleError);
  });

  test('failure: a rewritten created time is an invalid signature even at that time', () => {
    const created = recorded.created + 3600;

    expect(() =>
      verifyRecorded({
        now: created,
        headers: withHeader(
          'signature-input',
          signatureInput.replace(`created=${recorded.created}`, `created=${created}`),
        ),
      }),
    ).toThrow(ZeroExResponseSignatureInvalidError);
  });

  test.each([
    '"@status"',
    '"content-digest"',
    '"@method";req',
    '"@authority";req',
    '"@path";req',
    '"@query";req',
  ])('failure: a Signature-Input without the required component %s is refused', (component) => {
    const value = signatureInput.replace(`${component} `, '').replace(` ${component})`, ')');
    const run = () => verifyRecorded({ headers: withHeader('signature-input', value) });

    expect(value).not.toBe(signatureInput);
    expect(run).toThrow(ZeroExResponseSignatureCoverageError);
    expect(run).toThrow(expect.objectContaining({ component: component.replaceAll('"', '') }));
  });

  test('failure: a response-side component does not stand for the required request-side one', () => {
    const response = sign({
      components:
        '"@status" "content-digest" "@method";req "@authority";req "@path";req "content-type"',
    });

    expect(() =>
      verifyZeroExResponseSignature({
        ...response,
        trustedSigningKeys: { [NEXT_KEY_ID]: bytesToHex(nextPublicKey) },
      }),
    ).toThrow(ZeroExResponseSignatureCoverageError);
  });

  test('failure: dropping the optional content-type component from Signature-Input is an invalid signature', () => {
    expect(() =>
      verifyRecorded({
        headers: withHeader('signature-input', signatureInput.replace('"content-type" ', '')),
      }),
    ).toThrow(ZeroExResponseSignatureInvalidError);
  });

  test('failure: a truncated or altered signature is invalid', () => {
    const signature = recorded.headers.signature ?? '';
    const bytes = Buffer.from(signature.slice('sig=:'.length, -1), 'base64');
    const flipped = Buffer.from(bytes);
    flipped[10] = (flipped[10] ?? 0) ^ 1;

    for (const altered of [
      bytes.subarray(0, 63),
      bytes.subarray(0, 32),
      new Uint8Array(0),
      flipped,
    ]) {
      expect(() =>
        verifyRecorded({ headers: withHeader('signature', `sig=:${base64(altered)}:`) }),
      ).toThrow(ZeroExResponseSignatureInvalidError);
    }
  });

  test.each(['signature-input', 'signature', 'content-digest', 'content-type'])(
    'failure: a response without its %s header is refused as unsigned',
    (name) => {
      const run = () => verifyRecorded({ headers: withHeader(name, undefined) });

      expect(run).toThrow(ZeroExResponseSignatureMissingError);
      expect(run).toThrow(expect.objectContaining({ header: name }));
    },
  );

  test('failure: the unsigned response 0x sends without Accept-Signature is refused', () => {
    const response = loadSignedResponse('unsigned-no-accept-signature');

    expect(() =>
      verifyZeroExResponseSignature({
        ...response,
        trustedSigningKeys: recordedSigningKeys,
        now: TEST_CREATED,
      }),
    ).toThrow(ZeroExResponseSignatureMissingError);
  });

  test.each([
    ['another label', signatureInput.replace('sig=', 'sig2=')],
    ['a second member', `${signatureInput}, sig2=("@status");created=1;keyid="k"`],
    [
      'a component parameter other than req',
      signatureInput.replace('"content-digest"', '"content-digest";bs'),
    ],
    ['a repeated component', signatureInput.replace('"@status"', '"@status" "@status"')],
    ['a repeated parameter', `${signatureInput};keyid="${RECORDED_KEY_ID}"`],
    ['extra whitespace', signatureInput.replace('"@status" ', '"@status"  ')],
    ['no created time', signatureInput.replace(/;created=\d+/, '')],
    ['no key id', signatureInput.replace(/;keyid="[^"]+"/, '')],
    ['a created time that is a string', signatureInput.replace(/;created=(\d+)/, ';created="$1"')],
    ['no inner list', 'sig=;created=1'],
  ])('failure: a Signature-Input with %s is malformed', (_, value) => {
    expect(() => verifyRecorded({ headers: withHeader('signature-input', value) })).toThrow(
      ZeroExResponseSignatureMalformedError,
    );
  });

  test.each([
    ['signature', 'sig=abc'],
    ['signature', 'other=:AAAA:'],
    ['signature', 'sig=:!!!!:'],
    ['content-digest', 'sha-256=abc'],
    ['content-digest', 'sha-512=:AAAA:'],
  ])('failure: a %s header of %s is malformed', (name, value) => {
    expect(() => verifyRecorded({ headers: withHeader(name, value) })).toThrow(
      ZeroExResponseSignatureMalformedError,
    );
  });

  test('behavior: reads the sha-256 member of a Content-Digest that lists several digests', () => {
    const digest = recorded.headers['content-digest'] ?? '';
    const run = (value: string) => verifyRecorded({ headers: withHeader('content-digest', value) });

    // The header itself is signed, so the extended one is reached only after its digest check passed.
    expect(() => run(`sha-512=:AAAA:, ${digest}`)).toThrow(ZeroExResponseSignatureInvalidError);
    expect(() => run(`${digest}, sha-256=:AAAA:`)).toThrow(ZeroExResponseDigestMismatchError);
  });

  test('failure: a body given as a string that is not hex of whole bytes is malformed', () => {
    expect(() => verifyRecorded({ body: '{}' as unknown as VerifyParams['body'] })).toThrow(
      ZeroExResponseSignatureMalformedError,
    );
    expect(() => verifyRecorded({ body: '0xabc' })).toThrow(ZeroExResponseSignatureMalformedError);
  });

  test('behavior: reads a Headers that is not the global class, as an injected fetch may return', () => {
    const map = new Map(Object.entries(recorded.headers));
    const foreign = { get: (name: string) => map.get(name.toLowerCase()) ?? null };

    expect(verifyRecorded({ headers: foreign as unknown as VerifyParams['headers'] }).keyId).toBe(
      RECORDED_KEY_ID,
    );
  });

  test.each(['signature-input', 'signature', 'content-digest', 'content-type'])(
    'failure: a forwarded %s header that is not a string is malformed',
    (name) => {
      const headers = { ...recorded.headers, [name]: 1 } as unknown as VerifyParams['headers'];
      expect(() => verifyRecorded({ headers })).toThrow(ZeroExResponseSignatureMalformedError);
    },
  );

  test.each([null, 'headers', 1])('failure: headers of %j are malformed', (headers) => {
    expect(() =>
      verifyRecorded({ headers: headers as unknown as VerifyParams['headers'] }),
    ).toThrow(ZeroExResponseSignatureMalformedError);
  });

  test('failure: a URL that does not parse is malformed', () => {
    expect(() => verifyRecorded({ url: 'not a url' })).toThrow(
      ZeroExResponseSignatureMalformedError,
    );
  });

  test('behavior: every refusal is a ZeroExResponseSignatureError and a ZeroExQuoteError', () => {
    for (const error of [
      new ZeroExInvalidSigningKeyError({ keyId: 'k', reason: 'r' }),
      new ZeroExResponseSignatureMissingError({ header: 'signature' }),
      new ZeroExResponseSignatureMalformedError({ reason: 'r' }, { cause: new Error('cause') }),
      new ZeroExResponseSignatureUnknownKeyError({ keyId: 'k' }),
      new ZeroExResponseSignatureAlgorithmError({ alg: null }),
      new ZeroExResponseSignatureStaleError({ created: 1, now: 100 }),
      new ZeroExResponseSignatureCoverageError({ component: '@query;req' }),
      new ZeroExResponseDigestMismatchError(),
      new ZeroExResponseSignatureInvalidError({ keyId: 'k' }),
    ]) {
      expect(error).toBeInstanceOf(ZeroExResponseSignatureError);
      expect(error).toBeInstanceOf(ZeroExQuoteError);
      expect(error.name).toBe(error.constructor.name);
    }
  });
});

describe('[INV-18] 0x signing key rotation', () => {
  const next = sign();
  const both: ZeroExTrustedSigningKeys = {
    ...recordedSigningKeys,
    [NEXT_KEY_ID]: bytesToHex(nextPublicKey),
  };

  test('default: with the current and the next key trusted, a response signed by either verifies', () => {
    expect(verifyRecorded({ trustedSigningKeys: both }).keyId).toBe(RECORDED_KEY_ID);
    expect(verifyZeroExResponseSignature({ ...next, trustedSigningKeys: both }).keyId).toBe(
      NEXT_KEY_ID,
    );
  });

  test('behavior: once a key is removed from the trusted set, its signatures are refused as unknown', () => {
    const { [RECORDED_KEY_ID]: _, ...afterRotation } = both;

    expect(
      verifyZeroExResponseSignature({ ...next, trustedSigningKeys: afterRotation }).keyId,
    ).toBe(NEXT_KEY_ID);
    expect(() => verifyRecorded({ trustedSigningKeys: afterRotation })).toThrow(
      ZeroExResponseSignatureUnknownKeyError,
    );
    expect(() =>
      verifyZeroExResponseSignature({ ...next, trustedSigningKeys: recordedSigningKeys }),
    ).toThrow(ZeroExResponseSignatureUnknownKeyError);
  });

  test('failure: the key is selected by key id, never by trying each trusted key', () => {
    const response = sign({
      parameters: `;created=${TEST_CREATED};keyid="${RECORDED_KEY_ID}";alg="ed25519";tag="0x-swap-api"`,
    });

    expect(() => verifyZeroExResponseSignature({ ...response, trustedSigningKeys: both })).toThrow(
      ZeroExResponseSignatureInvalidError,
    );
  });
});

describe('components 0x may add without an SDK change', () => {
  const trustedSigningKeys = { [NEXT_KEY_ID]: bytesToHex(nextPublicKey) };

  test('behavior: another covered response header and other signature parameters verify', () => {
    const response = sign({
      components:
        '"@status" "content-type" "content-digest" "x-request-id" "@method";req "@authority";req "@path";req "@query";req',
      parameters: `;created=${TEST_CREATED};keyid="${NEXT_KEY_ID}";alg="ed25519";tag="0x-swap-api-v3";nonce="n";expires=${TEST_CREATED + 30}`,
      extraHeaders: { 'x-request-id': ' abc ' },
    });

    expect(verifyZeroExResponseSignature({ ...response, trustedSigningKeys }).components).toContain(
      'x-request-id',
    );
    expect(() =>
      verifyZeroExResponseSignature({
        ...response,
        headers: { ...response.headers, 'x-request-id': 'other' },
        trustedSigningKeys,
      }),
    ).toThrow(ZeroExResponseSignatureInvalidError);
    expect(() =>
      verifyZeroExResponseSignature({ ...response, now: TEST_CREATED + 31, trustedSigningKeys }),
    ).toThrow(ZeroExResponseSignatureStaleError);
  });

  test.each([
    ['a request header', '"content-digest";req'],
    ['an underivable component', '"@target-uri";req'],
    ['a request-side status', '"@status";req'],
    ['a response-side method', '"@method"'],
  ])('failure: a signature covering %s is refused rather than verified without it', (_, extra) => {
    const response = sign({
      components: `"@status" "content-digest" "@method";req "@authority";req "@path";req "@query";req`,
    });
    const headers = {
      ...response.headers,
      'signature-input': response.headers['signature-input'].replace(')', ` ${extra})`),
    };

    expect(() =>
      verifyZeroExResponseSignature({ ...response, headers, trustedSigningKeys }),
    ).toThrow(ZeroExResponseSignatureMalformedError);
  });
});

describe('validateZeroExSigningKeys', () => {
  test('default: accepts the JWK 0x publishes, with or without its kid, and 32 bytes of hex', () => {
    const { kid: _, ...withoutKid } = recordedSigningKeys[RECORDED_KEY_ID];

    expect(() =>
      validateZeroExSigningKeys({
        ...recordedSigningKeys,
        other: withoutKid,
        [NEXT_KEY_ID]: bytesToHex(nextPublicKey),
      }),
    ).not.toThrow();
    expect(() => validateZeroExSigningKeys({})).not.toThrow();
  });

  test.each([
    ['hex of another length', '0x1234'],
    ['hex of half a byte', `${bytesToHex(nextPublicKey)}0`],
    ['a string that is not hex', '19P3C981JsyQsqwVho8Tlabx51rslvdruSH59mGuWn0'],
    ['a JWK of another key type', { kty: 'EC', crv: 'Ed25519', x: 'AA' }],
    [
      'a JWK of another curve',
      { kty: 'OKP', crv: 'X25519', x: '19P3C981JsyQsqwVho8Tlabx51rslvdruSH59mGuWn0' },
    ],
    ['a JWK whose x is too short', { kty: 'OKP', crv: 'Ed25519', x: 'AAAA' }],
    [
      'a JWK whose x is not base64url',
      { kty: 'OKP', crv: 'Ed25519', x: '19P3C981JsyQsqwVho8Tlabx51rslvdruSH59mGuWn0=' },
    ],
    ['a JWK without x', { kty: 'OKP', crv: 'Ed25519' }],
    [
      'a JWK published under another kid',
      { ...recordedSigningKeys[RECORDED_KEY_ID], kid: 'other' },
    ],
    ['32 bytes that are not a curve point', `0x${'ff'.repeat(32)}`],
    ['a small-order point', `0x01${'00'.repeat(31)}`],
    ['null', null],
    ['a number', 1],
  ])('failure: refuses %s', (_, key) => {
    const keys = { [RECORDED_KEY_ID]: key } as unknown as ZeroExTrustedSigningKeys;
    const run = () => validateZeroExSigningKeys(keys);

    expect(run).toThrow(ZeroExInvalidSigningKeyError);
    expect(run).toThrow(expect.objectContaining({ keyId: RECORDED_KEY_ID }));
  });

  test.each([null, 'keys', 1, []])(
    'failure: refuses a trusted set of %j, which is not an object',
    (keys) => {
      const trustedSigningKeys = keys as unknown as ZeroExTrustedSigningKeys;
      const validate = () => validateZeroExSigningKeys(trustedSigningKeys);
      const verify = () => verifyRecorded({ trustedSigningKeys });

      for (const run of [validate, verify]) {
        expect(run).toThrow(ZeroExInvalidSigningKeyError);
        expect(run).toThrow(expect.objectContaining({ keyId: null }));
      }
    },
  );

  test('failure: the verifier refuses an invalid trusted key the signature names', () => {
    expect(() => verifyRecorded({ trustedSigningKeys: { [RECORDED_KEY_ID]: '0x1234' } })).toThrow(
      ZeroExInvalidSigningKeyError,
    );
  });
});

// Vectors of RFC 9421, https://www.rfc-editor.org/rfc/rfc9421.
describe('RFC 9421 vectors', () => {
  test('section 2.4: the signature base of a response that covers request components', () => {
    const requestDigest =
      'sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:';
    const responseHeaders: Record<string, string> = {
      'content-type': 'application/json',
      'content-digest':
        'sha-512=:0Y6iCBzGg5rZtoXS95Ijz03mslf6KAMCloESHObfwnHJDbkkWWQz6PhhU9kxsTbARtY2PTBOzq24uJFpHsMuAg==:',
    };
    const signatureParams =
      '("@status" "content-digest" "content-type" "@authority";req "@method";req "@path";req "content-digest";req);created=1618884479;keyid="test-key-ecc-p256"';

    expect(
      buildZeroExSignatureBase({
        signatureInput: parseZeroExSignatureParams(signatureParams),
        request: {
          method: 'POST',
          url: new URL('https://example.com/foo?param=Value&Pet=dog'),
          headers: { 'content-digest': requestDigest },
        },
        status: 503,
        header: (name) => responseHeaders[name] ?? null,
      }),
    ).toBe(
      [
        '"@status": 503',
        `"content-digest": ${responseHeaders['content-digest']}`,
        '"content-type": application/json',
        '"@authority";req: example.com',
        '"@method";req: POST',
        '"@path";req: /foo',
        `"content-digest";req: ${requestDigest}`,
        `"@signature-params": ${signatureParams}`,
      ].join('\n'),
    );
  });

  test('section 2.2.7: an absent query is signed as a lone question mark', () => {
    expect(
      buildZeroExSignatureBase({
        signatureInput: parseZeroExSignatureParams('("@query";req "@path";req)'),
        request: { method: 'GET', url: new URL('https://www.example.com') },
        status: 200,
        header: () => null,
      }),
    ).toBe('"@query";req: ?\n"@path";req: /\n"@signature-params": ("@query";req "@path";req)');
  });

  test('appendix B.2.6: the Ed25519 signature of test-key-ed25519 over its signature base', () => {
    const signatureBase = [
      '"date": Tue, 20 Apr 2021 02:07:55 GMT',
      '"@method": POST',
      '"@path": /foo',
      '"@authority": example.com',
      '"content-type": application/json',
      '"content-length": 18',
      '"@signature-params": ("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"',
    ].join('\n');
    const message = new TextEncoder().encode(signatureBase);
    const publicKey = Uint8Array.from(
      Buffer.from('JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs', 'base64url'),
    );
    const signature = Uint8Array.from(
      Buffer.from(
        'wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==',
        'base64',
      ),
    );

    expect(verifyEd25519({ signature, message, publicKey })).toBe(true);
    expect(
      verifyEd25519({
        signature,
        message: new TextEncoder().encode(`${signatureBase} `),
        publicKey,
      }),
    ).toBe(false);
    expect(verifyEd25519({ signature, message, publicKey: new Uint8Array(32).fill(255) })).toBe(
      false,
    );
  });
});
