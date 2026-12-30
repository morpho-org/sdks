# @morpho-org/calldata-verifier

## 0.18.0

### Minor Changes

- Expose `routing` from the package root and manifest. Compare it with `@morpho-org/morpho-sdk`'s `routing` to see whether the verifier was tested against the same routing counter. If they differ, review the SDK changelog for changes to the actions you use.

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

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.18.0
  - @morpho-org/blue-sdk-viem@7.11.0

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

- Updated dependencies
  - @morpho-org/morpho-sdk@10.17.0
  - @morpho-org/morpho-ts@4.12.0

## 0.15.0

### Minor Changes

- Add `verifyActionResponse`, the single entry point to verify an Actions API response before acting on it. For every decision it authenticates the `Morpho-Action-Proof` (ML-DSA-65 signature, claims, freshness, signed `api_version` and the exact request and response binding) and checks that the response's `action`, `chain_id` and `account` match the intent. For an `approved` response it also requires an unexpired `expires_at` and runs every call check. It reads response headers from a Fetch `Headers` object or a plain object, and returns the signed decision with the deeply frozen authenticated `data` (without its `calls` and `signatures`) and the signed `deprecation` notice, or `null` on a current API version, plus the decoded calls for `approved`. For a `signature_required` response it requires an unexpired `expires_at`, checks every EIP-2612 `Permit` and Morpho Blue `Authorization` request against the intent (chain, token or vault, owner, registered bundle spender, value, deadline and exact typed-data shape), and returns the checked typed data ready for `signTypedData`. Blue permits need the new optional `market_params` field on Blue intents. `unsimulated` and `rejected` responses return no calls and no signature requests. A Midnight withdrawal answered on the withdraw route as a face-value redeem is verified as that redeem.

  `verifyCalldata` is deprecated in favor of `verifyActionResponse` and will be removed at the next major.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.11.0
  - @morpho-org/morpho-sdk@10.16.1
  - @morpho-org/blue-sdk-viem@7.10.1

## 0.14.0

### Minor Changes

- Build Vault V2 Midnight allocator transactions and serializable TransactionPlans for credit redemption, offer group cancellation and single or multi-market rate lending. Simulate the adapter's credit and vault payout and verify the ordered calls in TypeScript and Go.

### Patch Changes

- Require a nonzero seller receiver for Midnight sell offer fills in the TypeScript and Go calldata verifiers.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.16.0
  - @morpho-org/midnight-sdk@2.12.1

## 0.13.0

### Minor Changes

- Verify a manual Midnight-to-Blue self-roll with one `midnight.roll_to_blue` intent. The verifier checks optional authorizations, an enabling configuration and the roll against the same account, markets and fixed 15-minute terms.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.15.2

## 0.12.0

### Minor Changes

- Verify the two `BlueFallbackRolling` actions, which roll a borrower's Midnight debt and single activated collateral into a Morpho Blue market. `midnight.set_blue_fallback_rolling` registers or removes a rolling configuration for the account: when enabling, it accepts optional Midnight and Morpho Blue authorizations of `BlueFallbackRolling` before exactly one `setConfig`; when disabling, the `setConfig` must be the only call. `midnight.roll` must be exactly one `roll` call and may be sent by any account. Both intents carry the trusted Midnight `market` and Blue `blue_market` ids and the `config` (window, caller incentives and minimum roll size); `midnight.roll` also carries the rolled `user` and `assets`. Every encoded value must match the request exactly.
- Breaking change for proof verification. Actions API version `2026-12-16` signs responses with ML-DSA-65. Upgrade once your endpoint serves this version, send `actionsRequestHeaders()` on every request and refresh your trusted JWKS to include the matching AKP key. Stay on 0.11.0 for ES256 proofs from `2026-12-02`.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.10.0
  - @morpho-org/midnight-sdk@2.12.0
  - @morpho-org/morpho-sdk@10.14.0

## 0.11.0

### Minor Changes

- Breaking for proof mode: pin the Actions API version this release verifies. Proof verification now rejects a proof whose signed `api_version` is missing or differs from the new `ACTIONS_API_VERSION` (`2026-12-02`), with `CalldataProofError` field `proof.api_version`. Send the headers from the new `actionsRequestHeaders()` on every Actions API request so the API serves that version. The new `readActionsDeprecation(body)` returns the signed deprecation notice of a response served on a deprecated version, or `null`. Upgrade only once the Actions API you call signs `2026-12-02`; proofs signed `v1` or without a version are rejected.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.13.0

## 0.10.0

### Minor Changes

- Add experimental Blue delever TransactionPlans for exact-input and exact-output 0x quotes. When the leverage bundle is not yet authorized, the plan grants access before the action and revokes it afterward. The calldata verifier recognizes the paired revoke.

  Blue leverage plans verify the RPC chain ID before reading allowances or authorization.

  A plan's revoke step still builds for the original bundle after the registry changes.

### Patch Changes

- Update fflate to 0.8.4 to improve streaming decompression of Midnight maker payloads.
- Report deposit and withdraw capacity for Vault V2 fee wrappers, whose `MorphoVaultV1Adapter` wraps another Vault V2.

  - `blue-sdk`: `AccrualVaultV2MorphoVaultV1Adapter` takes an optional fourth constructor argument and exposes it as `accrualVaultV2`, the wrapped Vault V2's capacity state. When it is set, the adapter's `maxDeposit` and `maxWithdraw` delegate to that vault (its idle assets, liquidity adapter and allocation caps) instead of returning zero, and `accrueInterest` accrues it to the requested timestamp. Until the adapter is accrued, withdraw capacity values the shares at the onchain redeemable value in `underlyingVaultV2Assets`; after `accrueInterest`, at the projected wrapped vault. Valuation still uses `underlyingVaultV2Assets`. Without it, capacity stays zero as before.
  - `blue-sdk-viem`: `fetchAccrualVaultV2` reads the Vault V2 wrapped by the liquidity adapter at the same block, in both the deployless and the direct-read paths, so `AccrualVaultV2.maxDeposit` and `maxWithdraw` reflect the wrapped vault's capacity. It reads one level only. A wrapped vault whose read reverts, with an unsupported adapter, with a legacy `MorphoMarketV1Adapter` liquidity adapter, or with a send or receive gate that blocks or reverts for the wrapper's adapter, keeps the earlier zero capacity instead of failing the read, and so does a `pending` read. `safe`, `finalized` and `earliest` tags are now resolved to one block number on the direct-read path and for fee wrappers. Requires the matching `blue-sdk` release to take effect.
  - `morpho-sdk`, `evm-simulation`, `calldata-verifier` and `wdk-protocol-lending-morpho-evm`: depend on the updated `blue-sdk` and `blue-sdk-viem`, so `vaultV2().getData()` and the other Vault V2 reads report fee wrapper capacity.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.12.0
  - @morpho-org/morpho-ts@4.9.0
  - @morpho-org/blue-sdk-viem@7.10.0

## 0.9.0

### Minor Changes

- Encode Midnight adapter buy callback data in the deployed adapter's format.

  - `morpho-sdk/unaudited`: `midnightAdapterBuy` encodes `takerCallbackData` as
    `abi.encode(fundingAdapter, fundingData, boundContract)`, the format the
    deployed MidnightAdapter decodes, with `boundContract` the zero address, so
    the adapter's `buyerAssetsBound` returns `type(uint256).max` instead of
    forwarding to an address read from the funding data's length.
    `MorphoVaultV2MidnightAdapter.buy(...).getRequirements()` also reads the
    adapter's `maxMarkets` and throws the new `MidnightAdapterTooManyMarketsError`
    when the buy enters a market the adapter does not hold while it holds
    `maxMarkets` markets, which includes every buy of a new adapter. Onchain, the
    bundle reports that case as `OutOfOffers`. Buys now require an adapter built
    from vault-v2@d3fd441 (the deployed Base factory) or later: on earlier
    adapters, which have no `maxMarkets()`, `getRequirements()` fails on that
    read.
  - `calldata-verifier`: `vault_v2.midnight_adapter_buy` requires the
    three-field `takerCallbackData` with a zero `boundContract`; the previous
    two-field encoding throws `CalldataDecodeError` and a nonzero `boundContract`
    throws `CalldataUnsupportedError`.
  - `test`: `classifyError` from `@morpho-org/test/chaos` classifies
    `MidnightAdapterTooManyMarketsError` as `config`.

### Patch Changes

- Register the Midnight adapter factory and its V1 rate and price ratifiers, with
  their deployment blocks, on Ethereum, Base, Arbitrum, Optimism, Polygon, World
  Chain, Unichain, Katana, Monad, Stable, Tempo, Robinhood Chain, Arc, and Alpen.

  When upgrading, remove any custom `registerCustomAddresses` entries for
  `midnightAdapterFactory`, `midnightAdapterRateRatifierV1`, and
  `midnightAdapterPriceRatifierV1`, including their deployment blocks, on the 14
  chains listed above. Use the shipped values instead. A different address or
  deployment block now throws `RegistryValueAlreadyRegisteredError` and rejects
  the entire registration call, including unrelated entries in the same call.
  Vault V2 adapter discovery checks the shipped factory, so it will no longer
  recognize Midnight adapters created by a different factory.

- Expose the deployed Midnight adapter's `maxMarkets` and `minNetForceSellPrice`.

  - `blue-sdk`: `VaultV2MidnightAdapter` gains `maxMarkets`, the number of distinct
    markets the adapter can hold (0 on a new adapter, at most 256). It is
    `undefined` when the snapshot was built without it. Market data gains
    `minNetForceSellPrice`, the deployed adapter's name for the force-sell price
    floor, and `VaultV2MidnightAdapter` always sets it, as a non-enumerable
    property until the next major, so a spread copy of a row that overrides only
    `minForceSellPrice` still takes the new price. `minForceSellPrice` keeps
    the same value and is deprecated. Both published market-data interfaces keep
    their earlier shape, with `minNetForceSellPrice` added as an optional field.
    The constructors take the new `IVaultV2MidnightAdapterInput`, whose
    `IVaultV2MidnightAdapterMarketDataInput` market data accepts either price
    name; data with neither throws the new
    `VaultV2Errors.MissingMidnightMinNetForceSellPrice`.
  - `blue-sdk-viem`: the Midnight adapter fetchers, deployless and direct, read
    `maxMarkets`, falling back to `MAX_MARKETS` on pre-release adapters, and fill
    both price field names so earlier `blue-sdk` releases keep working.
  - `morpho-sdk`: re-exports `IVaultV2MidnightAdapterInput` and
    `IVaultV2MidnightAdapterMarketDataInput` from its entity subpaths.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.11.0
  - @morpho-org/morpho-ts@4.8.0
  - @morpho-org/blue-sdk-viem@7.9.0
  - @morpho-org/midnight-sdk@2.11.1

## 0.8.0

### Minor Changes

- Accept 0x quotes that pay 0x's own fee in the buy token, as every Delever and Close does on a key 0x charges a volume fee, and some Levers. The fee is accepted as one Settler transfer in the sell or the buy token, at a rate of at most 10%, on every leverage chain and for every kind; its recipient is not checked, as before. A sell-token fee must still match the reported amount within one unit; a buy-token fee within 1% plus one base unit, because 0x estimates that amount offchain. The signed output floor stays net of the fee. A reported 0x fee that no transfer pays is refused with the new `ZeroExQuoteUnpaidZeroExFeeError` (`CalldataFeeError` field `zero_ex_fee` in the verifier). The calldata verifier requires the approved quote's `buyAmount` as `zero_ex_fee.buy_amount` for a buy-token fee on a Delever intent, exact-input or exact-output; without it that fee is refused. `validateZeroExSwapData` requires it only for an exact-input Delever.

### Patch Changes

- Align the 0x leverage bundle fork bytecode with the build prepared for deployment. The SDK ABI retains its published parameter names and function selectors so existing simulation releases can decode leverage calls.

  Update the Midnight adapter factory fixture's source pin. The factory bytecode and `Sell` event topic are unchanged, and decoded logs still expose `shortfall`. No chain addresses are added or changed.

- Accept Blue-funded Midnight lend offers whose callback salt is not derived from the offer hash. The verifier still requires each offer to use the account's callback derived from the calldata salt and the requested Blue market parameters.

  Before signing, require the verified publication to pass EVM simulation with the `midnightSupplyBlueMakeLend` limit for the same maker, Blue market, and calldata salt. This limit rejects callbacks with existing supply shares in that market, but cannot detect a drained callback still referenced by live offers. Do not trust the API to choose a fresh salt: check that the calldata uses a salt you generated or allowlisted for this publication, or confirm that no live offers reference the callback.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.9.0
  - @morpho-org/morpho-ts@4.6.1

## 0.7.0

### Minor Changes

- Accept a 0x leverage quote's own fee when it is one sell-token Settler `BASIC` transfer immediately after the pull of the full input or the declared integrator fee. The fee rate and reported amount are capped at 10% of the input, and the nominal amount (`floor(swapInput × ppm / 1,000,000)`) must match `quote.fees.zeroExFee` within one base unit. The same check applies to signed calldata via the optional `zero_ex_fee` intent field, which must come from the quote the signer independently approved. Other direct third-party transfers of either swap token still fail with `ZeroExQuoteUndeclaredPayoutError` (`CalldataFeeError` with field `swap_data.payout` in the verifier).

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.8.0

## 0.6.0

### Minor Changes

- Verify Morpho Blue leverage calls. `verifyCalldata` accepts the new `blue.lever`, `blue.delever` and `blue.close` variants of the `CalldataIntent` union for ZeroExLeverageBundlesV1 calls built by `blueLever`, `blueDelever` and `blueClose`: it checks the registered bundle, the entry point, the market, the request's deadline and amounts, the Lever's LTV cap, reallocations, penalty and native wrap, the approval and authorization prerequisites, and the 0x `swapData`, refusing anything else with the existing `Calldata*Error` classes. The morpho-ts registry ships no ZeroExLeverageBundlesV1 address yet, so these intents throw `CalldataTargetError` until you register an independently verified bundle address with `registerCustomAddresses`; never register one taken from the response you are verifying. Registration only helps on chains where `isZeroExLeverageChain(chainId)` returns `true`; elsewhere 0x has no AllowanceHolder and the intents still throw `CalldataTargetError`. morpho-sdk adds `validateZeroExSwapData` and the `ValidatedZeroExSwapData` type: the calldata half of `validateZeroExQuote`, which checks a leverage call's AllowanceHolder `exec` and Settler payload against the action's tokens, swap cap, minimum output and deadline without a quote.
- Verify the 0x integrator fee of a Morpho Blue leverage call. The `blue.lever`, `blue.delever` and `blue.close` intents of `verifyCalldata` take an optional `swap_fee` (`ppm`, `recipient`, `token`, `assets`). It must come from the fee terms the signer approved, never from the response being verified, because the intent is the only reference the check has. A signer that built the action locally with the SDK converts its `args.swapFee`: `ppm` is `pct / 1e12` as a number, `assets` is the amount as a decimal string, and `recipient` and `token` are copied. `null` reads as no fee. The call verifies only when its `swapData` encodes exactly that fee: at most 100,000 parts per million (10%), to that recipient (not the zero address, the bundle or the Settler), in the swap's input token, as the Settler action right after the pull of the whole input. `assets` must equal the fee's share of the signed swap input, rounded down: the most the fee takes from that input, not the recipient's exact payout. The Settler pays from its balance, so the recipient can receive one unit less, or more when the Settler already holds the token; `@morpho-org/evm-simulation` checks the actual payout. The fee `swap_fee` names is the one `BASIC` or `BASIC_PUSH` Settler action allowed to call `transfer` on the input or output token for an account other than the bundle or the Settler. Any other such transfer throws `CalldataFeeError`, with or without `swap_fee`: a fee the intent does not name, an extra fee, or a second transfer to the same recipient. A recipient encoded any other way, such as inside a pool call or as the recipient of the first `TRANSFER_FROM` when no fee is declared, is not checked: only the signed input cap and minimum output bound it. In morpho-sdk, `validateZeroExSwapData` takes the same optional `swapFeePct` and `swapFeeRecipient` as `validateZeroExQuote` and returns `sellToken` and `swapFeeAssets`.
- Verify Vault V2 Midnight adapter buy calldata against a units or assets target and the requested funding source: idle assets, repaid credit on a Midnight market, or another adapter of the vault. Set the optional `max_continuous_fee` to cap the encoded `maxContinuousFee`. Like the SDK builder, it rejects a borrow-side offer with no `receiverIfMakerIsSeller`. Under a `slippage` guard, it rejects a zero bound or one above `uint128`, which the SDK builder never encodes. The underlying MidnightAdapterBundlesV1 contract is unaudited.
- Verify Vault V2 Midnight adapter sell calldata against a units target, an assets target, or a request to sell all adapter credit. Under a `slippage` guard, it rejects a bound the SDK builder never encodes: a zero floor or cap, one above `uint128`, a floor above the units sold, or a cap below the assets received. The underlying MidnightAdapterBundlesV1 contract is unaudited.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.7.0
  - @morpho-org/blue-sdk-viem@7.8.0
  - @morpho-org/midnight-sdk@2.11.0
  - @morpho-org/morpho-ts@4.6.0

## 0.6.0-next.0

### Minor Changes

- Verify Morpho Blue leverage calls. `verifyCalldata` accepts the new `blue.lever`, `blue.delever` and `blue.close` variants of the `CalldataIntent` union for ZeroExLeverageBundlesV1 calls built by `blueLever`, `blueDelever` and `blueClose`: it checks the registered bundle, the entry point, the market, the request's deadline and amounts, the Lever's LTV cap, reallocations, penalty and native wrap, the approval and authorization prerequisites, and the 0x `swapData`, refusing anything else with the existing `Calldata*Error` classes. The morpho-ts registry ships no ZeroExLeverageBundlesV1 address yet, so these intents throw `CalldataTargetError` until you register an independently verified bundle address with `registerCustomAddresses`; never register one taken from the response you are verifying. Registration only helps on chains where `isZeroExLeverageChain(chainId)` returns `true`; elsewhere 0x has no AllowanceHolder and the intents still throw `CalldataTargetError`. morpho-sdk adds `validateZeroExSwapData` and the `ValidatedZeroExSwapData` type: the calldata half of `validateZeroExQuote`, which checks a leverage call's AllowanceHolder `exec` and Settler payload against the action's tokens, swap cap, minimum output and deadline without a quote.
- Verify the 0x integrator fee of a Morpho Blue leverage call. The `blue.lever`, `blue.delever` and `blue.close` intents of `verifyCalldata` take an optional `swap_fee` (`ppm`, `recipient`, `token`, `assets`). It must come from the fee terms the signer approved, never from the response being verified, because the intent is the only reference the check has. A signer that built the action locally with the SDK converts its `args.swapFee`: `ppm` is `pct / 1e12` as a number, `assets` is the amount as a decimal string, and `recipient` and `token` are copied. `null` reads as no fee. The call verifies only when its `swapData` encodes exactly that fee: at most 100,000 parts per million (10%), to that recipient (not the zero address, the bundle or the Settler), in the swap's input token, as the Settler action right after the pull of the whole input. `assets` must equal the fee's share of the signed swap input, rounded down: the most the fee takes from that input, not the recipient's exact payout. The Settler pays from its balance, so the recipient can receive one unit less, or more when the Settler already holds the token; `@morpho-org/evm-simulation` checks the actual payout. The fee `swap_fee` names is the one `BASIC` or `BASIC_PUSH` Settler action allowed to call `transfer` on the input or output token for an account other than the bundle or the Settler. Any other such transfer throws `CalldataFeeError`, with or without `swap_fee`: a fee the intent does not name, an extra fee, or a second transfer to the same recipient. A recipient encoded any other way, such as inside a pool call or as the recipient of the first `TRANSFER_FROM` when no fee is declared, is not checked: only the signed input cap and minimum output bound it. In morpho-sdk, `validateZeroExSwapData` takes the same optional `swapFeePct` and `swapFeeRecipient` as `validateZeroExQuote` and returns `sellToken` and `swapFeeAssets`.
- Verify Vault V2 Midnight adapter buy calldata against a units or assets target and the requested funding source: idle assets, repaid credit on a Midnight market, or another adapter of the vault. Set the optional `max_continuous_fee` to cap the encoded `maxContinuousFee`. Like the SDK builder, it rejects a borrow-side offer with no `receiverIfMakerIsSeller`. Under a `slippage` guard, it rejects a zero bound or one above `uint128`, which the SDK builder never encodes. The underlying MidnightAdapterBundlesV1 contract is unaudited.
- Verify Vault V2 Midnight adapter sell calldata against a units target, an assets target, or a request to sell all adapter credit. Under a `slippage` guard, it rejects a bound the SDK builder never encodes: a zero floor or cap, one above `uint128`, a floor above the units sold, or a cap below the assets received. The underlying MidnightAdapterBundlesV1 contract is unaudited.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.7.0-next.0
  - @morpho-org/blue-sdk-viem@7.8.0-next.1
  - @morpho-org/midnight-sdk@2.11.0-next.3
  - @morpho-org/morpho-ts@4.6.0-next.4

## 0.5.0

### Minor Changes

- Allow an explicit per-leg Blue Public Allocator penalty cap up to 200 basis points when verifying Actions API calldata. Omitted intent caps still require zero penalty. Simulation can check the rate for direct Blue bundle calls matching the operation's market and position owner and reports the aggregate allocator penalty in loan-token base units, including for refinance.

  For typed-input Blue borrow, withdraw, and supply-collateral-and-borrow limits, the declared `reallocationPenalty` (default `0n`) must exactly match the simulated charge for matching bundle calls, summed after rounding up each leg. This check applies even without a rate cap.

## 0.5.0-next.2

### Minor Changes

- Verify Morpho Blue leverage calls. `verifyCalldata` accepts the new `blue.lever`, `blue.delever` and `blue.close` variants of the `CalldataIntent` union for ZeroExLeverageBundlesV1 calls built by `blueLever`, `blueDelever` and `blueClose`: it checks the registered bundle, the entry point, the market, the request's deadline and amounts, the Lever's LTV cap, reallocations, penalty and native wrap, the approval and authorization prerequisites, and the 0x `swapData`, refusing anything else with the existing `Calldata*Error` classes. The morpho-ts registry ships no ZeroExLeverageBundlesV1 address yet, so these intents throw `CalldataTargetError` until you register an independently verified bundle address with `registerCustomAddresses`; never register one taken from the response you are verifying. Registration only helps on chains where `isZeroExLeverageChain(chainId)` returns `true`; elsewhere 0x has no AllowanceHolder and the intents still throw `CalldataTargetError`. morpho-sdk adds `validateZeroExSwapData` and the `ValidatedZeroExSwapData` type: the calldata half of `validateZeroExQuote`, which checks a leverage call's AllowanceHolder `exec` and Settler payload against the action's tokens, swap cap, minimum output and deadline without a quote.
- Verify the 0x integrator fee of a Morpho Blue leverage call. The `blue.lever`, `blue.delever` and `blue.close` intents of `verifyCalldata` take an optional `swap_fee` (`ppm`, `recipient`, `token`, `assets`). It must come from the fee terms the signer approved, never from the response being verified, because the intent is the only reference the check has. A signer that built the action locally with the SDK converts its `args.swapFee`: `ppm` is `pct / 1e12` as a number, `assets` is the amount as a decimal string, and `recipient` and `token` are copied. `null` reads as no fee. The call verifies only when its `swapData` encodes exactly that fee: at most 100,000 parts per million (10%), to that recipient (not the zero address, the bundle or the Settler), in the swap's input token, as the Settler action right after the pull of the whole input. `assets` must equal the fee's share of the signed swap input, rounded down: the most the fee takes from that input, not the recipient's exact payout. The Settler pays from its balance, so the recipient can receive one unit less, or more when the Settler already holds the token; `@morpho-org/evm-simulation` checks the actual payout. The fee `swap_fee` names is the one `BASIC` or `BASIC_PUSH` Settler action allowed to call `transfer` on the input or output token for an account other than the bundle or the Settler. Any other such transfer throws `CalldataFeeError`, with or without `swap_fee`: a fee the intent does not name, an extra fee, or a second transfer to the same recipient. A recipient encoded any other way, such as inside a pool call or as the recipient of the first `TRANSFER_FROM` when no fee is declared, is not checked: only the signed input cap and minimum output bound it. In morpho-sdk, `validateZeroExSwapData` takes the same optional `swapFeePct` and `swapFeeRecipient` as `validateZeroExQuote` and returns `sellToken` and `swapFeeAssets`.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.3

## 0.5.0-next.1

### Minor Changes

- Verify Vault V2 Midnight adapter buy calldata against a units or assets target and the requested funding source: idle assets, repaid credit on a Midnight market, or another adapter of the vault. Set the optional `max_continuous_fee` to cap the encoded `maxContinuousFee`. Like the SDK builder, it rejects a borrow-side offer with no `receiverIfMakerIsSeller`. Under a `slippage` guard, it rejects a zero bound or one above `uint128`, which the SDK builder never encodes. The underlying MidnightAdapterBundlesV1 contract is unaudited.
- Verify Vault V2 Midnight adapter sell calldata against a units target, an assets target, or a request to sell all adapter credit. Under a `slippage` guard, it rejects a bound the SDK builder never encodes: a zero floor or cap, one above `uint128`, a floor above the units sold, or a cap below the assets received. The underlying MidnightAdapterBundlesV1 contract is unaudited.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.2
  - @morpho-org/blue-sdk-viem@7.8.0-next.0
  - @morpho-org/midnight-sdk@2.11.0-next.2
  - @morpho-org/morpho-ts@4.6.0-next.3

## 0.4.1-next.0

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.0
  - @morpho-org/blue-sdk-viem@7.7.0-next.1
  - @morpho-org/midnight-sdk@2.11.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.2

## 0.4.0

### Minor Changes

- `verifyCalldata` now rejects Midnight `midnight.borrow`, `midnight.take_borrow` and `midnight.supply_collateral_take_borrow` calls whose encoded deadline is later than two hours before the market's maturity, with `CalldataAmountError` on the `deadline` field. This matches the SDK's maturity buffer. The verifier has no clock, so post-maturity borrow sells are rejected too; use `midnight.withdraw` to sell credit.

### Patch Changes

- Accept Blue reallocations that draw from the same market-funded route more than once. Each leg is still checked independently, and duplicate idle-funded legs are still rejected.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.5.0

## 0.3.1-next.0

### Patch Changes

- Accept Blue reallocations that draw from the same market-funded route more than once. Each leg is still checked independently, and duplicate idle-funded legs are still rejected.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.5.0-next.0
  - @morpho-org/blue-sdk-viem@7.7.0-next.0
  - @morpho-org/midnight-sdk@2.11.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.1

## 0.3.0

### Minor Changes

- Verify `midnight.make_lend`, `midnight.make_borrow`, `midnight.make_repay` and `midnight.make_withdraw` calldata. The verifier decompresses the published offer payload, checks that it rebuilds the activated root, and checks every offer against the request. `midnight.make_lend` funded from a variable-rate market is verified too: the Blue market, the parked amount, the callback salt, and each offer's `BlueBuyCallback` address and data.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.4.0
  - @morpho-org/midnight-sdk@2.10.0

## 0.2.0

### Minor Changes

- Support native funding (`funding` and `MidnightBundlesV2.midnightBundlesV2CancelAndMake`) on `midnight.supply_collateral` while preserving direct Midnight core `supplyCollateral` verification.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.5.1
  - @morpho-org/midnight-sdk@2.9.1
  - @morpho-org/morpho-sdk@10.3.1

## 0.1.0

### Minor Changes

- Optionally authenticate Morpho Actions API proofs and bind the signed calls and chain ID to static calldata verification. Proof verification requires a caller-supplied current time in Unix seconds. Existing two-argument verification remains synchronous and does not require a proof.
- Verify Morpho Blue market actions, including compound collateral flows and refinancing. Verify native funding, the liquidation buffer, and the shape of embedded ERC-2612 permits.

  Reject unknown units in Blue action amounts.

  Reject malformed embedded Morpho authorization signatures.

  Reject duplicate idle reallocations regardless of unused source market parameters.

  Require an included Blue approval to cover the encoded token pull. Existing onchain allowance is not checked.

  Reject zero exact position amounts and require the unused amount slot to be zero.

- Verify Midnight market borrow, lend, repay, withdraw and collateral calls, including explicit minimum and maximum amount guards. Reject rate guards that cannot be verified from calldata.

  Reject unsupported units in Midnight collateral and repayment requests.

  Check direct repayment minimum units, reject approvals on collateral-only repays, and enforce explicit amount guards on primary bundle targets and direct core withdrawals.

  Require explicit native-capable funding, and return typed errors for missing amounts and malformed collateral requests.

  A Midnight approval, if included, must cover the encoded token pull.

  Reject Midnight amount guards that do not match the action side, and reject unknown guard types.

  Reject zero exact Midnight amounts, except a zero direct repayment that withdraws collateral.

  Reject zero encoded withdrawals in Midnight `"all"` mode without comparing the amount to a live balance.

  Accept a zero collateral receiver on a repay with no collateral withdrawals.

- Verify Midnight offer takes, cancellations, and funding withdrawals. Reject maker actions and takes of reduce-only offers with a typed unsupported error.
- Add `verifyCalldata` to check Vault V1 and V2 action calldata against user intent before signing, including that approval spenders match the bundle target.

  Require a trusted underlying `asset` address for Vault intents. Check it against deposit approval targets, the chain's wrapped native token for native deposits, and underlying tokens encoded in Vault V2 exit markets.

  Malformed non-object call entries throw `CalldataCallError`.

  Reject non-array call inputs and unknown withdrawal units. Accept SDK-generated empty adapter data on Vault V2 forced redemptions and a same-token zero-reset approval before a positive deposit approval.

  Reject wrong units on fixed-asset routes, malformed call metadata, and unpaired zero approvals.

  Require explicit native-capable funding for nonzero value, validate embedded deposit permit encoding, and report malformed withdrawal amounts and in-kind markets with typed errors.

  Check explicit deposit approvals against the encoded assets. For share-unit and `"all"` withdrawals, check explicit approvals and share permits against the encoded shares.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.3.0
