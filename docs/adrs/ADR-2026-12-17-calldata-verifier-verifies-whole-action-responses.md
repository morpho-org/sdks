# ADR-2026-12-17: The calldata verifier verifies whole Actions API responses

| Field      | Value                                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Date**   | 2026-12-17                                                                                                                 |
| **Author** | @Foulks-Plb                                                                                                                |
| **Scope**  | `calldata-verifier` and `calldata-verifier-go`: next 0.x minor adds and deprecates, next major removes the old entry point |

_Frozen after merge; only superseded-by entries in References change._

## Context

Apps that called the Actions API needed to check a response before acting on it: that Morpho
signed it, that it answered the user's request, and that its calls or EIP-712 signature requests did
only what the user asked. The calldata verifier checked calls with `verifyCalldata`, and checked the
`Morpho-Action-Proof` only for an approved response with calls. Every other part was left to each
app: Markets and Vaults ran their own proof verifier for `signature_required`, `unsimulated` and
`rejected` responses, compared the response's action, chain and account with the request, and
nobody checked the typed data of a `signature_required` response. Each consumer reimplemented the
same security checks, and a consumer that skipped one had no failing check to tell it.

## Decision

- `verifyActionResponse(input: ActionResponseInput): ActionResponseVerification` is the one entry
  point for an Actions API response. `input` holds the intent built from what the user approved,
  the request as sent (method, path, `Content-Type`, body bytes), the response (status, headers as a
  Fetch `Headers` or plain object, body bytes), the trusted JWKS, the caller's clock in Unix seconds,
  and an optional trusted issuer. It stays pure and synchronous. It checks calls against the same
  registry as `verifyCalldata`: the `morpho-ts` address registry in TypeScript, and in Go the
  optional caller-supplied `Registry` on its input, which defaults to the shipped one.
- For every decision it authenticates the proof (signature with a trusted key, claims, freshness,
  signed `api_version`, exact request and response binding) and requires the signed `action`,
  `chain_id` and `account` to match the intent. One substitution is accepted: a signed
  `midnight.redeem` answering a `midnight.withdraw` intent, only on the withdraw route, without a
  referral fee, for an exact amount whose guard binds the redemption (`assets` with `max_units`,
  or `units` with `min_assets`); its calls are checked as that redeem. Any other action throws.
- `approved`: requires an unexpired `expires_at` and runs every call rule; returns the decoded calls.
- `signature_required`: requires an unexpired `expires_at` and checks every signature request against
  the intent; returns the checked requests. Every request must be on the intent's chain, signed by
  the intent's account, with a deadline after the caller's clock and no later than the response's
  `expires_at`. Any other kind, a duplicate request id, or a request the action does not use throws,
  and an intent with `signature_mode: 'none'` refuses every `signature_required` response. An
  intent whose `max_fee_bps` the call rules refuse (not an integer from 0 to 10,000) throws
  `CalldataFeeError` before any request is read.
  - Every `permit` is a standard EIP-2612 `Permit` whose spender is a registered bundles deployment
    the action's calls target: BlueBundlesV1 for a Blue action, VaultBundlesV1 or
    VaultExitBundlesV1 for a vault action.
  - A token `permit` is for the token the action funds: the intent's asset for a vault deposit, or
    for a Blue action the loan or collateral token it moves. Its value must equal what the bundle
    pulls in that token, read from the intent field for that leg: `amount` for a supply,
    collateral supply or vault deposit, and `collateral_amount` for a `blue.borrow` funded with
    collateral. An asset-mode `blue.repay` permit's value may range from `amount` up to a cap,
    because the response carries no calls yet and the intent bounds the fee without fixing it.
    The cap is `amount` grossed up by the fee rate the repay call rule allows: the lower of
    `max_fee_bps` and the requested `referral_fee.bps`, or zero without a referral fee. A rate of
    100% throws `CalldataFeeError`, as the call rule refuses it, and a boundary test covers it. The
    approved response that follows is checked by that call rule, and the signer's simulation shows
    whether the permit covers what it pulls. A token permit whose leg is in shares or `all` throws,
    because calldata and intent give it no amount and ERC-2612 token permits stay exact
    (ADR-2026-10-21): a `blue.repay` in shares or `all` throws `CalldataUnsupportedError`, and its
    caller requests it with `signature_mode: 'none'` to fund it with an approval. Before signing
    that ERC-20-funded repay, the signer compares the decoded `maxRepayAssets` with a funding cap
    it chose independently, as the package README requires. The referral
    rate must be valid for the call rule (0 to 10,000 bps) before it is capped. A zero-value
    permit throws.
  - A vault-share `permit` is on the intent's vault. Its value may be `maxUint256`, as the SDK signs
    unlimited share permits; for an exact-shares withdrawal it is at least the requested shares.
    The exit amount must be one the call rule accepts (nonzero assets or shares, or `all` where the
    action allows it), or the permit throws `CalldataAmountError`.
  - Blue intents gain an optional `market_params` field (`loan_token`, `collateral_token`,
    `oracle`, `irm`, `lltv`), an additive minor change, whose id must equal the intent's `market`.
    A Blue token permit is checked against it; without it, a Blue `signature_required` response
    with a permit throws, and the verifier never returns that permit as checked.
  - An `authorization` is a Morpho Blue `Authorization` on the chain's registered Morpho, granting
    the registered BlueBundlesV1 deployment for the intent's account. A `blue.repay` takes one only
    when it withdraws a positive `collateral_amount`.
- `unsimulated` and `rejected` return no calls and no signature requests.
- Every result carries `data`, the authenticated body without its `calls` and `signatures`, deeply
  frozen in TypeScript. In Go it is a fresh copy the caller owns; a change the caller makes to it is
  not authenticated. Only the checked calls and signature requests in the result may be sent to a
  wallet. Body fields that calldata and intent cannot prove, such as simulation results, are
  authenticated but not checked.
- Every result also carries `deprecation`, the signed sunset notice read from the same
  authenticated bytes, or `null` without one, so callers never parse the response to warn that
  their API version is retiring.
- What stays with the signer: transport (no redirects, exact bytes), fetching the JWKS from the
  trusted Actions origin, the clock, simulation before signing, `expires_at` before each send,
  state-dependent bounds, and the signer-side checks named in the package's exceptions, such as the
  Midnight callback salt check.
- Verification without a proof ends with `verifyCalldata`. Every action decision the API returns
  carries a proof, so a caller that kept only `data.calls` keeps the exchange bytes and the JWKS
  instead. HTTP errors, such as a `410` for a retired version or a `422` asking to restart a
  continuation, carry none: callers handle them before verification, as non-executable diagnostics.
  A caller that simulates an `unsimulated` response itself gets no calls from the verifier: it
  requests the action again, or treats the response as not executable.
- `verifyActionResponse` and the signature rules ship in the same minor, which deprecates
  `verifyCalldata`, so every decision can migrate when the deprecation lands. `verifyCalldata`
  points to `verifyActionResponse`, keeps working for one minor, and is removed at the next major.
  Adding `verifyActionResponse` is a minor change; removing `verifyCalldata` is a major one.
- The Go port ships the same entry point as `VerifyActionResponse`, with the same rules and errors,
  in the release that matches the TypeScript minor, and deprecates `VerifyCalldata` on the same
  terms.

## Invariants

- No decision returns data that bypassed the proof → a test runs every rejected shared proof vector
  through `verifyActionResponse`, and for each decision a test takes a valid response with an
  invalid proof; each expects `CalldataProofError`.
- A non-approved response never exposes calls, and no result's `data` carries `calls` or
  `signatures` → tests on the `unsimulated` and `rejected` vectors and on a signed response with
  tampered calls, and tests on successful `approved` and `signature_required` results that assert
  `data` lacks both fields and only the checked payload is returned.
- A response answering another action, chain or account throws → one test per field. The one
  exception is the guarded `midnight.redeem` answering a `midnight.withdraw` intent on the withdraw
  route → in both ports, a passing test for each guard pair (`assets` with `max_units`, `units`
  with `min_assets`), and tests that each throw on `response.action` for another route, a referral
  fee, and a missing or non-binding guard.
- Every signature rule has a passing test and a tampered test.
- Revisit if the Actions API adds a signature kind, changes the typed data it returns, or stops
  tying signature deadlines to `expires_at`: the verifier fails closed until it is updated.

## Rejected alternatives

- **Keep proof and response checks in each app.** Rejected because every consumer repeated the same
  security checks, and skipping one failed silently.
- **Export a proof-only `verifyActionProof` beside `verifyCalldata`.** Rejected because it left the
  intent binding, the typed data and the combination of checks to each caller.
- **Keep a static calldata check without a proof.** Rejected because it lets a caller act on calls
  nobody proved came from Morpho, and the static check alone cannot bind them to the decision or
  the request; the API signs every action decision, so the proof is always available.
- **Fetch the JWKS and send the request inside the verifier.** Rejected because it would end the
  verifier's purity; transport stays with the caller or a separate client.

## References

- ADR-2026-10-21-unlimited-sdk-approvals
- ADR-2026-12-11-zero-ex-response-signatures
- The refusal of every `blue.repay` permit in shares or `all` superseded by ADR-2026-12-29-capped-repay-permits.
