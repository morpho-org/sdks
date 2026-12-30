# @morpho-org/calldata-verifier-go

## 0.18.0

## 0.17.0

### Minor Changes

- A Blue Delever now signs a `maxLtv` at most 1 wei below the market's LLTV. `computeDeleverLimits`, `MorphoBlue.delever` and `prepareBlueDelever` sign the lower of the previous value and `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN`, a new exported constant (1 wei, WAD-scaled). Before, a position within 0.25% of the LLTV, or past it, signed a value at or above the LLTV: at 85.828% on an 86% LLTV market, 86.0431%. The Delevers that build are unchanged, and a position at or past the LLTV can still reduce risk. At an identical oracle price in the bundle's check and in Morpho Blue's, only a Delever whose final LTV, rounded up, is exactly the LLTV, which Morpho Blue accepts, now reverts in the bundle with `LtvExceeded`; if the price the bundle reads at the end is lower, it also refuses a final LTV at or above the LLTV at that read.

  `simulate()` in `@morpho-org/evm-simulation` now fails a `blueDelever` whose signed `maxLtv` is at or above the LLTV with `LeverageOperationMismatchError` (`reason: "unsafeMaxLtv"`), and `@morpho-org/calldata-verifier` and the Go verifier refuse a `blue.delever` whose `maxLtv` is at or above the LLTV with their `max_ltv` amount error. They previously refused only `type(uint256).max`, so they now refuse a near-liquidation Delever built by an earlier `@morpho-org/morpho-sdk`, a stored plan included: build it again with this version, and upgrade a service that rebuilds a transaction to compare it together with the one that builds it. Transactions already signed are not affected onchain.

  The bound adds no margin over Morpho Blue's health check, and does not protect a position from a price drop after execution or from a lagging oracle.

- Add an optional `max_continuous_fee` limit to `midnight.lend`, `midnight.take_lend` and `midnight.market_repay`: the largest market continuous fee per second the order may accept. `"0"` accepts none. Read it from your own market data, never from the API response. Intents without it verify as before.

  Any other action refuses the limit with `CalldataUnsupportedError`, except `vault_v2.midnight_adapter_sell`, which ignores it as before.

- Add optional limits that hold a transaction to what the user reviewed:

  - `max_ltv`: highest `maxLtv` a Blue borrow, refinance, collateral withdrawal or Lever may sign. A Lever request takes it under `limits`.
  - `max_reallocation_assets`: most loan token the reallocations of a Blue borrow, refinance or withdrawal may move in total. `"0"` refuses any reallocation.
  - `max_approval_assets`: largest ERC-20 approval a vault deposit or a Blue supply, collateral supply or repay may ask for.
  - `min_shares`: fewest shares a vault withdrawal, a force withdrawal or a Blue withdrawal of `all` may take.
  - `min_assets`: fewest loan-token assets a Blue withdrawal of `all` may take. Such a call encodes shares or assets, so set both floors.
  - `exit_adapter`: the only adapter an exact-asset Vault V2 force withdrawal may exit.

  Compute each limit from your own state, never from the API response. Intents without these fields verify as before. A limit on an action that cannot enforce it is refused with `CalldataUnsupportedError`.

  The same refusal now applies to `max_share_price`, `min_share_price` and `force_deallocate_penalties` on Blue, leverage and Midnight actions, which ignored them before, and to `limits.max_ltv` on a Close request.

## 0.16.0

### Minor Changes

- Verify a Blue leverage request without knowing its 0x quote. `blue.lever`, `blue.delever` and `blue.close` intents now also accept the request as the Actions API takes it, with `limits` the caller computes: the most it borrows or sells, the least it repays or buys, the highest LTV, the latest deadline and the highest 0x fee rate (`BlueLeverageRequestIntent` in Go). The call must encode the requested amounts exactly and stay within every limit, then passes the same checks as an exact intent. `verifyActionResponse` reads the 0x fee from the signed response and refuses it above the caller's rate. Exact leverage intents are unchanged.
- **Breaking for Midnight adapter orders:** match the interface of the deployed
  `MidnightAdapterBundlesV1`. Orders built with the previous interface revert on it.

  - `midnightAdapterSell` and `midnightAdapterBuy` targets replace `minSellerAssets`, `maxUnits`,
    `maxBuyerAssets` and `minUnits` with an average price limit (`minSellerPrice` or `maxBuyerPrice`,
    WAD-scaled loan assets per unit) and a required accepted shortfall (`maxUnfilledUnits` or
    `maxUnfilledAssets`; pass `0n` to fill the target or revert). A price limit more than 10% looser
    than the supplied offers, for the full target or the smallest fill the shortfall accepts, throws `MidnightAdapterPriceLimitTooLooseError`.
  - `midnightAdapterSell` reserves the maximum settlement fee of 0.005 per unit and refuses an offer priced below `minSellerPrice` with `MidnightAdapterOfferBelowMinPriceError`,
    so a repayment before execution cannot hide a cheap sale in the average price.
  - Root builders require the adapter’s `parentVault` and buys also require the effective market `continuousFee`.
  - In `/entities`, `MorphoVaultV2MidnightAdapter` orders replace `buildTx()` with `buildCheckedTx()`, which runs `getRequirements()` and returns the
    transaction only once it passes. `getRequirements()` refuses a sell whose `minSellerPrice` is too loose for the credit left to sell, a units target above the credit, and a buy whose `maxContinuousFee` is below the
    market's fee or more than 10% above it.
  - `toSimulationLimits` requires both `expected.creditRedeemed` and `expected.assetsReceived` for a
    sell of all the credit.
  - The `vault_v2.midnight_adapter_sell` and `vault_v2.midnight_adapter_buy` intents take `min_price`
    and `max_price` guards instead of amount or slippage guards, and an optional `max_unfilled`. Buys must
    set `max_continuous_fee`. Buys without offers and sells with an offer priced below the encoded floor are rejected.
  - The contract is audited, so its symbols leave `@morpho-org/morpho-sdk/unaudited`: import the builders,
    types and errors from `@morpho-org/morpho-sdk`, `midnightAdapterBundlesV1Abi` from `/abis` and
    `MorphoVaultV2MidnightAdapter` from `/entities`. The deprecated entry point keeps
    synchronous `buildTx()` and accepts builder calls without vault and fee snapshots until the next major.
    Those calls skip the corresponding state checks. Migrate the target on both paths.
  - `TransactionAction` includes `MidnightAdapterBuyAction` and `MidnightAdapterSellAction`.

  The `morpho-test` bundle fixture runs the deployed build.

- Add an optional `max_repay_assets` limit to `blue.repay` intents (`MaxRepayAssets` in Go). Set it to the most loan token the repay may pull, computed from your own market state. A repay permit or an encoded `maxRepayAssets` above it is refused, and `verifyActionResponse` now accepts a permit for a repay in shares or of the whole debt when this limit is set. Without it, those permits still throw `CalldataUnsupportedError`.
- Check more of what the request fixes, so apps no longer compare it themselves:

  - `expires_at`: a vault or Blue bundle call whose deadline is later is refused.
  - `calldata_origin`: a vault, Blue or Blue leverage call that does not carry the requested tag is refused.
  - `max_share_price` (deposits) and `min_share_price` (exact-asset Vault V2 force withdrawals): new optional RAY-scaled limits on the encoded share price.
  - `force_deallocate_penalties`: new optional list of penalty rates read onchain. Every adapter that an in-kind redemption or a force withdrawal of `all` exits must be listed at a rate of at most `max_penalty_bps`.

  Intents that already set `expires_at` or `calldata_origin` get the first two checks without any change.

### Patch Changes

- Register `MidnightAdapterBundlesV1` on Ethereum, Base, Arbitrum,
  Optimism, Polygon, World Chain, Unichain, Katana, Monad, Stable, Tempo,
  Robinhood Chain, Arc, and Alpen. The TypeScript registry includes the deployment
  blocks, and the Go calldata verifier recognizes the shipped addresses.

  Remove any custom registration of a different bundle address or deployment
  block on these chains before upgrading. Registries reject values that conflict
  with a shipped deployment.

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
