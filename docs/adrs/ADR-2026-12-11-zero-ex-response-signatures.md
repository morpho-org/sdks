# ADR-2026-12-11: 0x response signatures are verified by default against keys the SDK ships

| Field      | Value                                                       |
| ---------- | ----------------------------------------------------------- |
| **Date**   | 2026-12-11                                                  |
| **Author** | @Foulks-Plb                                                 |
| **Scope**  | `morpho-sdk` 10.x minor: verification on by default          |

_Frozen after merge; only superseded-by entries in References change._

## Context

The leverage flow took its swap calldata from one HTTP response of the 0x API, and nothing proved
that the response came from 0x or answered the request that was sent: a party on the path between
the caller and 0x, or between two services that pass a quote along, could substitute another quote.
0x started signing responses on request with RFC 9421 HTTP Message Signatures and Ed25519. The
signature covered the response status, content type and body digest, and the request's method,
authority, path and query. 0x documented that its signing keys rotate: the next key is published
beside the current one before a rotation, a retired key is removed, and no discovery endpoint
exists; the current keys are listed on a documentation page, and 0x's own example pins the key in
source. On 2026-12-15 that page listed one key, `0x-signing-key-prod-24092026`, dated 24 September
2026, with no rotation since and no published rotation schedule.

## Decision

- The SDK ships the keys 0x publishes as `ZERO_EX_SIGNING_KEYS`, a frozen `ZeroExTrustedSigningKeys`
  record from key id to `ZeroExSigningKey` (the Ed25519 JWK 0x publishes, or the same 32 bytes as
  hex). Several keys may be trusted at once. The verification key is selected by the signature's
  `keyid`, never by trying each key.
- `fetchZeroExQuote` verifies by default. Without options, the request carries `Accept-Signature`,
  and a 2xx response is verified against `ZERO_EX_SIGNING_KEYS` on the bytes received, against the
  URL the SDK built, before any byte is decoded or parsed; the returned quote carries
  `signedResponse` (`ZeroExSignedResponse`: URL, status, signature headers, body bytes), which a
  second verifier can check within the freshness window.
- `trustedSigningKeys` replaces the shipped set rather than extending it, so a caller can trust a
  key 0x announced before an SDK release ships it (`{ ...ZERO_EX_SIGNING_KEYS, [keyId]: key }`), or
  run its own key configuration. Invalid trusted keys are refused before the request
  (`ZeroExInvalidSigningKeyError`). An empty set trusts no key.
- `unsafeSkipSignatureVerification: true` is the one opt-out: no signature is requested or checked
  and no `signedResponse` is returned. Only the literal `true` opts out, and keys given beside it
  still win.
- `verifyZeroExResponseSignature({ url, status, headers, body, trustedSigningKeys, now })` is the
  one verifier. The caller supplies its own clock in Unix seconds. `fetchZeroExQuote` reads it
  after receiving the body. The verifier refuses, with one error class per cause under
  `ZeroExResponseSignatureError` (a `ZeroExQuoteError`): missing signature headers, unreadable
  headers, a key id that is not trusted, an algorithm other than `ed25519`, a `created` time more
  than `ZERO_EX_SIGNATURE_MAX_AGE_SECONDS` (60) from `now` in either direction or a passed
  `expires`, missing coverage of `@status`, `content-digest` or the request's `@method`,
  `@authority`, `@path` and `@query`, a body that does not hash to `Content-Digest`, and an
  invalid signature over the RFC 9421 signature base. The freshness bound is not configurable.
- The covered components are read from `Signature-Input`, not assumed: a response header 0x adds to
  the coverage verifies without an SDK change. A covered component the verifier cannot derive is
  refused, never skipped.
- A non-2xx response is not verified: 0x does not sign what is rejected before its API, so
  requiring a signature there would turn every invalid key or rate limit into a signature error.
  It carries no quote; its status and code are diagnostics only.
- This ships in a 10.x minor: the call shape is unchanged, and the new refusals are new `@throws`
  classes on an existing export, which root `AGENTS.md` §7 counts as minor.
- SDK maintainers check the 0x public keys page manually. When 0x publishes the next key,
  maintainers add it alongside the current key in a patch release and remove the old key in a
  later release once 0x retires it. The live round trips run manually with `ZEROEX_API_KEY`
  and the default keys, outside CI. They fail with
  `ZeroExResponseSignatureUnknownKeyError` once 0x signs with a key the SDK does not ship.
- Not covered: the content of the quote (still `validateZeroExQuote`), POST endpoints and their
  request digests, and any other 0x endpoint.

## Invariants

- Without options, an unverified 2xx body is never parsed → the `[INV-18]` fetch tests, which
  replay every recorded signed 0x response without options and refuse an unsigned one.
- With trusted keys, an unverified 2xx body is never parsed → the `[INV-18]` fetch tests, which
  replay recorded 0x responses and assert `JSON.parse` is not reached for an altered body.
- `ZERO_EX_SIGNING_KEYS` is the key 0x publishes, and frozen → the `[INV-18]` constant tests,
  which verify every recorded response with it and check it cannot be rewritten.
- `trustedSigningKeys` replaces the default → a fetch test where a set without the shipped key
  refuses the recorded response, and the same set spread over `ZERO_EX_SIGNING_KEYS` accepts it.
- The opt-out is explicit → the fetch tests: `unsafeSkipSignatureVerification: true` sends no
  `Accept-Signature` and returns no `signedResponse`; keys given beside it still verify.
- Each documented check refuses with its own error → the `[INV-18]` verifier tests, which mutate
  recorded 0x responses one field at a time under a fixed clock.
- Several keys cross a rotation → the rotation tests: two trusted keys, a response signed by
  either verifies, and a removed key is refused as unknown.
- The signature base follows RFC 9421 → the tests on the RFC's section 2.4 base and appendix B.2.6
  Ed25519 vector, and the recorded 0x responses, which verify under the key 0x published.
- The SDK builds the URL 0x signs → the fetch tests compare the requested URL with the recorded one.
  Revisit if 0x changes how it derives `@query` or `@authority`.
- Revisit if 0x rotates its keys often enough that patch releases lag, publishes a key discovery
  mechanism outside its API host, changes the signature label or the freshness window, or signs
  gateway refusals.

## Rejected alternatives

- **Caller-supplied keys only, with the SDK shipping none.** Rejected because it left verification
  off for every caller that did not configure keys, so turning it on by default needed a major and
  a deprecation period, while 0x rotates rarely and announces the next key ahead. Shipping the key
  matches root `AGENTS.md` §7, which pins ABIs and addresses in-package; `trustedSigningKeys`
  keeps a rotation from waiting on a release.
- **Fetching the keys from 0x at run time.** Rejected because 0x documents no discovery endpoint,
  and a key fetched from the host the signature is meant to distrust proves nothing.
- **Merging `trustedSigningKeys` into the shipped set.** Rejected because a caller could then never
  stop trusting a shipped key, for example one 0x revoked before an SDK release removes it.
- **Verification with no opt-out.** Rejected because replaying unsigned fixtures, and callers on a
  path they already trust, need a way to state that choice; the option name makes it greppable.
- **A configurable freshness window.** Rejected because the window is the replay bound 0x documents;
  a caller that needs more time should fetch a new quote.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  the quote fetch and validation this record adds to.
- [0x response signatures](https://docs.0x.org/docs/developer-resources/response-signatures): the
  published keys and rotation procedure.
