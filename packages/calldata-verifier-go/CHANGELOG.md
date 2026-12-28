# @morpho-org/calldata-verifier-go

## 0.15.0

### Minor Changes

- Add `VerifyActionResponse`, the single entry point to verify an Actions API response before acting on it. For every decision it authenticates the `Morpho-Action-Proof` and checks that the response's `action`, `chain_id` and `account` match the intent. For an `approved` response it also requires an unexpired `expires_at` and runs every call check. It returns the signed decision, the checked calls for `approved`, the authenticated `data` without its `calls` and `signatures`, and the signed `Deprecation` notice, or nil on a current API version. For a `signature_required` response it requires an unexpired `expires_at`, checks every EIP-2612 `Permit` and Morpho Blue `Authorization` request against the intent with the same rules as the TypeScript package, and returns them as `Signatures`. Blue permits need the new optional `BlueCalldataIntent.MarketParams`. `unsimulated` and `rejected` responses return no calls and no signature requests. An optional `Registry` replaces the shipped registry for the call checks, as `VerifyOptions.Registry` does, and for the permit spender, Blue contract and authorization operator a signature request must name. A Midnight withdrawal answered on the withdraw route as a face-value redeem is verified as that redeem.

  `VerifyCalldata` is deprecated in favor of `VerifyActionResponse` and will be removed at the next major.

## 0.14.0

### Minor Changes

- Build Vault V2 Midnight allocator transactions and serializable TransactionPlans for credit redemption, offer group cancellation and single or multi-market rate lending. Simulate the adapter's credit and vault payout and verify the ordered calls in TypeScript and Go.

### Patch Changes

- Require a nonzero seller receiver for Midnight sell offer fills in the TypeScript and Go calldata verifiers.

## 0.13.0

### Minor Changes

- Verify a manual Midnight-to-Blue self-roll with one `midnight.roll_to_blue` intent. The verifier checks optional authorizations, an enabling configuration and the roll against the same account, markets and fixed 15-minute terms.

## 0.12.0

- Align the Go module version with `@morpho-org/calldata-verifier@0.12.0`. Both verifiers now use the same version number. Verification behavior is unchanged from Go `v0.10.0`.

## 0.10.0

### Minor Changes

- Verify the Midnight BlueFallbackRolling actions `midnight.set_blue_fallback_rolling` and `midnight.roll`, as the TypeScript verifier does.

  - The new `MidnightRollingIntent` carries the Midnight `Market`, the trusted Morpho Blue `BlueMarket` and the approved `Config` (`MidnightRollingConfig`); `midnight.set_blue_fallback_rolling` adds `Enabled`, and `midnight.roll` adds `User` and `Assets`. Every encoded value must equal the request exactly.
  - `midnight.set_blue_fallback_rolling` accepts one `setConfig`, preceded when enabling by at most one Midnight `setIsAuthorized` and one Morpho Blue `setAuthorization` of BlueFallbackRolling, in that order. `midnight.roll` accepts exactly one `roll`, from any sender.
  - `Deployment` gains `BlueFallbackRolling`, and the shipped registry carries the SDK's BlueFallbackRolling addresses. A chain without one returns `CalldataChainError` on `blueFallbackRolling`.

- Breaking change for proof verification: Action Proofs are now verified as ML-DSA-65 signatures for Actions API version `2026-12-16`. This release matches the TypeScript verifier source it is released with: CI replays every committed fixture, ML-DSA-65 proofs included, against `@morpho-org/calldata-verifier` built from the same commit.

  - The module now requires Go 1.27.5 or newer. Go 1.27 adds `crypto/mldsa`, and 1.27.5 fixes an `encoding/json` vulnerability reachable from the response bodies the verifier parses.
  - `VerifyCalldata` with `VerifyOptions.Proof` accepts only pure ML-DSA-65 signatures (FIPS 204, empty context) over the JWS signing input. The trusted JWKS key must have `kty: "AKP"`, `alg: "ML-DSA-65"` and a `pub` holding the raw 1952-byte public key as unpadded, canonical base64url. ES256 proofs and EC keys are rejected. Refresh your trusted JWKS before upgrading, and stay on `v0.9.0` for ES256 proofs.
  - Proof verification rejects a proof whose signed `api_version` is missing or differs from the new `ActionsAPIVersion` constant (`2026-12-16`), with a `CalldataProofError` on `proof.api_version`. Upgrade once the Actions API you call serves that version.
  - Send the headers from the new `ActionsRequestHeaders()` on every Actions API request so the API serves that version. `Morpho-Calldata-Verifier` reports `go/v<module version>`.
  - The new `ReadActionsDeprecation(body)` returns the signed deprecation notice of a response served on a deprecated version, or `nil`. Use it to warn; it never blocks verification.
  - Blue leverage verification accepts a final `setAuthorization(bundle, false)` that revokes the bundle authorization granted earlier in the same sequence, as morpho-sdk's Blue leverage TransactionPlans build it. A revoke without that grant is rejected, and a sequence that ends in a revoke must approve exactly the pulled amounts, even for the shipped bundle.

## 0.9.0

### Minor Changes

- First release of the module from the Morpho SDK monorepo. Its path is
  `github.com/morpho-org/sdks/packages/calldata-verifier-go`, and releases are
  tagged `packages/calldata-verifier-go/vX.Y.Z` in
  [morpho-org/sdks](https://github.com/morpho-org/sdks). The package name is
  `calldataverifier`.
- Matches [`@morpho-org/calldata-verifier@0.9.0`](https://www.npmjs.com/package/@morpho-org/calldata-verifier/v/0.9.0).
- Vault V2 Midnight adapter buys require three-field callback data with a zero
  `boundContract`. Legacy two-field data and nonzero bound contracts are
  rejected.
- Ships the SDK's ZeroExLeverageBundlesV1 addresses. Unlimited approvals are
  accepted only for shipped bundles. Remove conflicting custom registry
  entries on the newly supported chains.
- Adds an optional `max_reallocation_penalty_bps` cap of 0–200 basis points
  per Blue allocator leg for borrow (including with collateral), withdraw, and
  refinance. Omitting the cap still requires zero penalty.
- Rejects Midnight borrow and borrow-take deadlines later than two hours
  before maturity. A deadline exactly at the cutoff is accepted.
- Accepts repeated market-funded Blue reallocation routes while continuing
  to reject repeated idle-funded destinations.
- Verifies Midnight `make_lend`, `make_borrow`, `make_repay`, and
  `make_withdraw` calls against their decompressed offer payload, rebuilt offer
  tree, and activated root, including `make_lend` funded from a variable-rate
  Blue market.
- Adds `PriceRatifierV1`, `RateRatifierV1`, and
  `MidnightBlueBuyCallbackFactory` to `Deployment` and the shipped registry.
