# Morpho Calldata Verifier for Go

Check ordered Morpho Actions API wallet calls against the original intent
before signing. `VerifyActionResponse` returns the checked calls of an
authenticated response or a typed error. It is
synchronous and offline: it does not make HTTP or RPC requests, simulate, or
read chain state.

Requires Go 1.27.5 or newer. Go 1.27 added `crypto/mldsa`, which verifies
Action Proofs, and 1.27.5 fixes an `encoding/json` decoding vulnerability
reachable from the response bodies the verifier parses.

| Go version | Matching TypeScript verifier |
| --- | --- |
| `v0.12.0` onward | [`@morpho-org/calldata-verifier`](https://www.npmjs.com/package/@morpho-org/calldata-verifier) at the same version |
| `v0.10.0` | The `@morpho-org/calldata-verifier` source of the commit that releases it |
| `v0.9.0` | [`@morpho-org/calldata-verifier@0.9.0`](https://www.npmjs.com/package/@morpho-org/calldata-verifier/v/0.9.0) |

From `v0.10.0`, the Go module and the TypeScript verifier change in the same
PR. CI regenerates every fixture from the TypeScript suite of the same commit,
ML-DSA-65 proofs included, and runs both verifiers on them, so a Go release
matches the TypeScript verifier source it is released with on every captured
case.

Releases are tagged `packages/calldata-verifier-go/vX.Y.Z` in
[morpho-org/sdks](https://github.com/morpho-org/sdks).

```sh
go get github.com/morpho-org/sdks/packages/calldata-verifier-go
```

```go
import "github.com/morpho-org/sdks/packages/calldata-verifier-go"

// Keep this intent from your request and trusted vault data, not the response.
intent := calldataverifier.VaultCalldataIntent{
    CommonIntent: calldataverifier.CommonIntent{
        Action: "vault_v2.deposit",
        ChainID: 1,
        Account: account,
        MaxFeeBPS: 0,
    },
    Vault: vault,
    Asset: trustedUnderlyingAsset,
    Amount: calldataverifier.Amount{Unit: "assets", Value: "1000000"},
    Funding: &calldataverifier.Funding{Type: "erc20"},
}
now := float64(time.Now().Unix())
result, err := calldataverifier.VerifyActionResponse(calldataverifier.ActionResponseInput{
    Intent:   intent,
    Request:  request, // ActionProofRequest: method, exact path, Content-Type and body as sent
    Response: calldataverifier.ActionResponse{Status: res.StatusCode, Header: res.Header, Body: body},
    JWKS:     trustedJWKS, // fetched from the trusted Actions origin, never from the response
    Now:      &now,
})
if err != nil {
    return err // Do not sign.
}
if result.Decision == "approved" {
    // Use result.Calls[i].Call in order, on intent.ChainID from intent.Account.
}
```

Send only signed action decisions to `VerifyActionResponse`; see
[Verify an Actions API response](#verify-an-actions-api-response).

See the runnable [verification examples](example_test.go) for a prepared
response, typed errors, and a signed response.

### Supported chains

The table shows which contract roles are present in the
[shipped registry](testdata/sdk-snapshot.json). It describes local verification
coverage, not whether the API can prepare a particular action or whether it
will succeed on-chain.

<!-- chain-support:start -->
| Chain IDs | Vault deposits and withdrawals | Vault native deposits | Vault bundled exits | Blue bundle actions | Midnight bundles | Midnight native collateral supply | Midnight maker offers | Midnight core calls and cancellation | Midnight funding withdrawal | Blue leverage | Vault V2 Midnight adapter | Midnight BlueFallbackRolling |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1, 10, 130, 137, 143, 480, 4663, 8453, 42161 | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| 14, 25, 50, 56, 146, 239, 252, 714, 1135, 1329, 1672, 1868, 2741, 2818, 4326, 8217, 16661, 34443, 42220, 42793, 43111, 57073, 59144, 98866, 200901, 534352, 685689, 21000000, 123420001114 | — | — | — | — | — | — | — | — | Yes | — | — | — |
| 196 | Yes | Yes | Yes | Yes | — | — | — | — | Yes | — | — | — |
| 988, 29032 | Yes | — | Yes | Yes | Yes | — | Yes | Yes | Yes | — | Yes | Yes |
| 999 | Yes | Yes | Yes | Yes | — | — | — | — | Yes | Yes | — | — |
| 4217, 5042 | Yes | — | Yes | Yes | Yes | — | Yes | Yes | Yes | Yes | Yes | Yes |
| 747474 | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | — | Yes | Yes |
<!-- chain-support:end -->

Vault deposits with nonzero native value require a wrapped native token
(`WNative`) in the registry, and the deposit asset must match it.
Vault bundled exits are exact-asset force withdrawals and in-kind redemptions.
An `all` force withdrawal goes directly to the trusted Vault V2 address and
does not require a bundle deployment. Midnight funding withdrawals go directly
to Blue and do not require a Midnight deployment. Maker offers also require
the chain's `PriceRatifierV1` and `RateRatifierV1`, and variable-rate funded
`midnight.make_lend` the chain's `MidnightBlueBuyCallbackFactory`, `Midnight`
and `Blue`. A dash means a prerequisite is absent. Blue leverage requires
both a shipped bundle and the 0x Cancun AllowanceHolder. Vault V2 Midnight
adapter actions use the shipped `MidnightAdapterBundlesV1`; a chain without one
needs an independently trusted custom deployment. Remove a conflicting custom
registration on a chain with a shipped address.
Midnight BlueFallbackRolling actions require the chain's `BlueFallbackRolling`;
a chain without one returns `CalldataChainError` on `blueFallbackRolling`.

### Vault V2 Midnight allocator actions

For direct Vault V2 Midnight allocator calls, supply a trusted `VaultMidnightIntent` with `account` set to the allocator and `adapter` set to the credit owner and offer maker. Resolve the parent vault, asset, adapter membership and allocator permissions independently at the simulation block. Cancellation and publication omit the vault address from calldata.

- `vault_v2.midnight_deallocate` checks a single vault deallocation against the adapter, `market_id`, asset and resolved `units`. Calculate units from the adapter's updated credit and available liquidity before verification.
- `vault_v2.midnight_cancel` checks a single adapter call setting `group` consumption to the maximum uint128.
- `vault_v2.midnight_make_lend` checks the optional enablement against `is_sub_ratifier`, the allocator's root approval and the ordered rate entries in the mempool payload. Resolve each expected `tick` independently from `rate_wad`, start, maturity and trusted market tick spacing, rounding the lender price down. Supply the shared asset amount and a `funding_source` of `idle` or `variable_rate_market` with adapter and market ID. Check funding availability and the Blue adapter's vault membership separately.

### Supported Vault actions

| Intent | Amount | Static checks |
| --- | --- | --- |
| `vault_v1.deposit`, `vault_v2.deposit` | `assets` | Vault, underlying asset approval or permit encoding, amount, fee, and share-price ceiling shape. Native value must equal the deposit amount and fit the caller's original funding budget. |
| `vault_v1.withdraw`, `vault_v2.withdraw` | `assets`, `shares`, `all` | Vault, amount mode, share approval or permit, and fee. In `all` mode a nonzero fee must go to the intended account. |
| `vault_v2.force_withdraw` | `assets`, `all` | Exact-asset exits check the vault, amount, share-price floor shape, fee, and share approval or permit. An `all` exit checks each deallocation and the final redemption in order. |
| `vault_v2.redeem_in_kind` | `assets` | Vault, amount, share approval or permit, and one intended Blue market (`chain_id:market_hash`) with the trusted loan asset. |
| `vault_v2.midnight_adapter_buy` | `assets`, `units` | Vault, adapter, market, asset, fills, `max_price` guard, `MaxUnfilled`, funding source per fill, deadline, and required continuous-fee cap (`MaxContinuousFee`). |
| `vault_v2.midnight_adapter_sell` | `assets`, `units`, `all` | Vault, adapter, market, asset, fills, every offer's price after reserving 0.005 per unit against the encoded floor, `min_price` guard, `MaxUnfilled`, and deadline. |

Use `MidnightAdapterIntent` for these orders. On chains without a shipped address, add an independently trusted
`MidnightAdapterBundlesV1` deployment through `NewRegistry`. Price guards are
WAD-scaled average loan assets per unit. Adapter orders require `min_price` or `max_price` to bind it. Without `MaxUnfilled`, an order must fill its
whole target. Buys require, for each fill, the three-field callback data emitted by the SDK builder:
`abi.encode(fundingAdapter, fundingData, boundContract)`, with `boundContract`
set to the zero address. Static checks do not establish that an adapter
belongs to the vault or that the order can fill.

Use the original requested fee and recipient in `ReferralFee` when applicable;
`MaxFeeBPS` separately caps any fee. Pass a vault's independently known
underlying token as `Asset`. For native funding, set `Funding.Type` to
`"native"` or `"auto"` and supply the original `MaxNativeAssets` in base units.
Call labels (`Kind`) do not select the rule.

### Supported Morpho Blue actions

Use `BlueCalldataIntent` with the original market ID and the original amount,
funding policy, and referral terms where applicable.

| Intent | Amount and other inputs |
| --- | --- |
| `blue.supply`, `blue.supply_collateral`, `blue.withdraw_collateral` | Exact asset amount. |
| `blue.borrow` | Exact assets to borrow; optional `CollateralAmount` to supply. |
| `blue.repay` | Assets, shares, or all; optional `CollateralAmount` to withdraw. |
| `blue.withdraw` | Assets, shares, or all. |
| `blue.refinance` | Original market and `DestinationMarket` (`chain_id:market_hash`). |

The verifier binds the expected market, amount and authorized legs to the
bundle. It checks the encoded LTV guard, authorization and approval shape,
fee caps, and reallocation structure. It does not check actual positions,
liquidity, authorization state, or state-derived share and all-mode amounts.
Borrow, collateral withdrawal, and refinance accept a signed `maxLtv` up to
`ceil(floor(LLTV × 0.995) / 0.9975)` in WAD units, using the destination
market's LLTV for refinance. Whether the guard fits the live position is left
to simulation. When there is no market LTV bound, the guard must be
`type(uint256).max`.
Market-funded reallocations may repeat the same route. Idle-funded reallocations
must use distinct vault/adapter pairs. For `blue.borrow` (with or without
collateral), `blue.withdraw`, and `blue.refinance`, set
`MaxReallocationPenaltyBPS` (JSON `max_reallocation_penalty_bps`) from the
original intent to an integer from 0 to 200. Omission requires zero penalty.
Each leg's encoded rate must be at most the cap times 10^14. This does not cap
the total loan-token charge or validate the aggregate amount reallocated.

For `blue.lever`, `blue.delever`, and `blue.close`, use
`BlueLeverageCalldataIntent` with the original market ID, limits, and deadline.
Lever checks a fixed 100-bps cap on each reallocation leg and sums each leg's
rounded-up charge before computing the swap input. Delever refuses a signed
`maxLtv` at or above the market's LLTV, `type(uint256).max` included.

When the amounts come from a 0x quote you have not seen, use
`BlueLeverageRequestIntent`: the request as the Actions API takes it, plus
`Limits` computed from your own oracle price, position and slippage tolerance,
never from the response. The call must encode the requested amounts exactly and
stay within every limit; a missing limit of the action is refused.
`VerifyActionResponse` reads the 0x fee from the signed response, requires the
swap to pay that fee and no other, and refuses an encoded rate above
`MaxZeroExFeeBPS`. Its recipient is not checked. SDK-built calls sign one hour
after the block they were prepared at: set `MaxDeadline` to cover it. `VerifyCalldata` accepts no 0x fee with this intent.

Blue leverage works out of the box on the chains marked **Yes** above.
Only shipped bundles may receive unlimited approvals. On other chains where
0x deploys the Cancun AllowanceHolder, use `NewRegistry` to register an
independently trusted bundle; its approvals may not exceed the pull amounts.
Remove any conflicting custom registration on a chain that now ships a bundle.

Prerequisites come in order before the main call: for a Lever, one approval to
the bundle per pulled token, optionally preceded by a zero reset of the same
token; then at most one Morpho `setAuthorization(bundle, true)` for a Lever
that borrows, a Delever, or a Close. A final `setAuthorization(bundle, false)`
after the main call is accepted only when the sequence includes that matching
grant. Approvals must equal the pull when the sequence ends in that revoke or
the bundle is custom. Without a revoke, the shipped bundle may receive more
than the pull, because calldata alone cannot tell a plan that uses an existing
authorization from an entity sequence.
Supply `SwapFee` and `ZeroExFee` only from independently approved terms,
never from the calldata response. A positive buy-token 0x fee on Delever also
requires the approved quote's `buy_amount`. Static verification does not check
that the Settler is currently registered with 0x or that the swap will fill.

### Supported Midnight market actions

Use `MidnightMarketIntent` with the original market ID and requested amounts.

| Intent | Inputs |
| --- | --- |
| `midnight.lend`, `midnight.borrow` | Assets or units, with an optional amount guard. Borrow can include collateral supplies. |
| `midnight.repay` | `Type: "direct"`; assets or all, with optional collateral withdrawals. |
| `midnight.market_repay` | `Type: "market"`; assets or units, with optional collateral withdrawals and an amount guard. |
| `midnight.withdraw`, `midnight.redeem` | Assets, units, or all as supported by the call form. |
| `midnight.supply_collateral` | The collateral token and asset amount, with optional `Funding` for the native bundle route. |
| `midnight.withdraw_collateral` | Set `CollateralWithdrawals` (`collateral_withdrawals` in JSON), even for one token. Each entry specifies a collateral token and an amount with unit `"assets"` or `"all"`. In a multicall, use one entry per distinct token; repeated withdrawals of the same token are rejected. |

Standalone collateral supply supports direct Midnight `supplyCollateral` with
zero native value and no authorization prerequisite. For native funding, use
`Funding.Type` of `"native"` or `"auto"`. The bundle must supply the chain's
wrapped-native token and carry positive value no greater than either
`Funding.MaxNativeAssets` or the collateral amount. The bundle must have a
nonzero deadline, and its Blue parking, offer publication, and cancellation
fields must be empty. A wrapped-native approval and a bundle authorization
can precede the supply.

The verifier binds encoded market parameters and collateral indices to the
intent, and checks owners, receivers, fees, offer fill shape, and native funding
limits. Explicit amount guards are checked; rate guards are unsupported.
For `midnight.borrow`, `midnight.take_borrow`, and
`midnight.supply_collateral_take_borrow`, the encoded deadline must be at or
before market maturity minus two hours. This is an offline check; it does not
establish that the deadline is still in the future.
Slippage against a quote, live liquidity, and actual execution amounts need
external checks or simulation.

### Supported Midnight offer actions

- Use `MidnightTakeIntent` for `midnight.take_borrow`,
  `midnight.supply_collateral_take_borrow`, and `midnight.take_lend`.
  Supply the requested market ID, group, amount, and guard. If a maker was
  requested, the verifier checks every fill against it; otherwise all fills
  must use the same maker. A borrow-side sell offer must have a nonzero
  `receiverIfMakerIsSeller`. Reduce-only offers are unsupported for takes.
- Use `MidnightOfferManagementIntent` for `midnight.cancel_offers` and
  `midnight.withdraw_funding`. A cancellation must consume the requested groups
  in full. Funding withdrawals must be share-based Blue withdrawals from the
  requested owner and market to the intended account.
- Use `MidnightOfferManagementIntent` with `Offers` for `midnight.make_lend`,
  `midnight.make_borrow`, `midnight.make_repay`, and `midnight.make_withdraw`.
  The call must be `MidnightBundlesV2.midnightBundlesV2CancelAndMake` with the
  chain's `PriceRatifierV1` or `RateRatifierV1` for `Offers.Type`, no delegated
  root signature, no cancellations, a nonzero deadline, and no Blue parking
  unless `midnight.make_lend` is funded from a variable rate market. The
  verifier decompresses the offer payload, rebuilds the offer tree from it, and
  requires its root to equal the root the call activates, so the payload is
  exactly the set of activated offers. A payload with a trailing attribution
  suffix is rejected. Decoding stops at the number of `Offers.Entries`, so a
  payload with extra offers is rejected before its items are ABI-decoded.
- Each offer must match the request entry at the same index: `Account` as
  maker, the entry's `MarketID` on the intended chain and Midnight deployment,
  `StartsAt` and `ExpiresAt`, the entry's `Tick` when given (always for price
  offers), and for rate offers a ratified rate equal to `RateWAD`. On rate
  offers only `RateWAD` is binding: the root commits to the rate, not the tick,
  so a request `Tick` is only compared with the published payload. Use price
  offers when the exact tick matters. Lend and repay offers buy; borrow and
  withdraw offers sell and pay `Account`. Lend and borrow cap assets at
  `Amount` (unit `"assets"`), except variable-rate funded lend, whose offers
  carry an unbounded asset cap (`2^128 - 1`) because the parked Blue position
  bounds what the callback can fund; repay and withdraw are reduce-only and cap
  units at `Amount` (unit `"units"`). Offers carry no taker restriction or
  continuous-fee cap and, except on variable-rate funded lend, no callback, and
  share the group derived from their leaves.
- Lend and repay may approve the offers' loan token to Midnight, at least
  `Amount` for lend, and every make action may authorize the bundle. A
  `midnight.make_borrow` with `CollateralSupplies` must supply exactly that
  collateral on the offers' market, with native value up to the wrapped-native
  collateral amount and `Funding.MaxNativeAssets`; without it, the call must
  encode no collateral and no value.
- `midnight.make_lend` with `FundingSource.Type: "variable_rate_market"` must
  park exactly `Amount` on the Blue market whose ID is `FundingSource.MarketID`
  and whose loan token is the offers' loan token. Every offer must name the
  maker's `BlueBuyCallback` (the CREATE2 address the chain's
  `MidnightBlueBuyCallbackFactory` derives for `Account` and the calldata salt)
  with the ABI-encoded Blue market parameters as callback data. The verifier
  does not constrain which of the account's callbacks is used. Require EVM
  simulation with the `midnightSupplyBlueMakeLend` limit for the same maker, Blue
  market, and salt. The limit requires zero supply shares before the bundle but
  cannot detect a drained callback that still backs live offers. Before signing,
  check that the salt was generated or allowlisted for this publication, or
  confirm that no live offers reference the callback. The loan-token
  approval names `MidnightBundlesV2`, not Midnight, and covers at least
  `Amount`. Native value is accepted only on a wrapped-native loan token, up to
  `Amount` and `Funding.MaxNativeAssets`. Whether the Blue market exists is left
  to simulation. Any `FundingSource.Type` other than `"wallet"` or
  `"variable_rate_market"` returns `CalldataUnsupportedError`.
- A null entry in `Offers.Entries` decoded from JSON is rejected with
  `CalldataCallError` on `offers.entries`, like a hole in a TypeScript entry
  list.
- The verifier does not check whether offer markets exist, their tick
  spacing, whether the published group is already consumed or cancelled, or
  existing allowances. Midnight checks these at execution or when offers are
  taken.

### Supported Midnight BlueFallbackRolling actions

Use `MidnightRollingIntent` for the two standalone BlueFallbackRolling calls morpho-sdk
builds with `midnightBlueFallbackRollingSetConfig` and
`midnightBlueFallbackRollingRoll`. Both intents pass the Midnight market ID as
`Market`, the trusted Morpho Blue market ID as `BlueMarket` (`blue_market` in
JSON), and the configuration as `Config`: `Start`, `End`, `IncentiveAtStart`,
`IncentiveAtEnd` and `MinRollableAssets`, each a decimal string (Unix seconds
for the window, WAD for the incentives, loan-token base units for the minimum).
BlueFallbackRolling identifies a configuration by the hash of these values, so
every encoded value must equal the request exactly; a mismatched or malformed
value returns `CalldataAmountError` on `config.<name>`, for example
`config.min_rollable_assets`. Every call carries zero native value.

- `midnight.set_blue_fallback_rolling` also requires `Enabled`; a missing
  value returns `CalldataCallError` on `enabled`. With `Enabled` true, the
  calls may first include Midnight
  `setIsAuthorized(blueFallbackRolling, true, Account)` and then Morpho Blue
  `setAuthorization(blueFallbackRolling, true)`, each at most once and in that
  order; any other operator, owner, revocation or function is rejected. Then
  exactly one `setConfig` for `Account` on `Market` and `BlueMarket`, with
  `enabled` as requested. With `Enabled` false, the only call is that
  `setConfig`; it does not revoke the authorizations. Beyond the exact match,
  the verifier only rejects values `setConfig` itself reverts on
  (`start >= end`, a decreasing incentive or an incentive above 100%): it
  imposes no incentive cap or minimum, so check that the `Config` you approve
  pays callers what you intend.
- `midnight.roll` passes the borrower as `User` and the Midnight debt to roll
  as `Assets`, a decimal string. The only call is one `roll` whose Midnight
  market hashes to `Market` on the intended chain and Midnight deployment,
  whose Blue market parameters hash to `BlueMarket`, and whose `user`,
  configuration and `assets` equal the request. Anyone may send a roll and the
  caller earns the configured incentive, so `Account` is only the sender and
  is not compared with `User`.
- The verifier matches the market IDs, configuration, user and assets against
  the request; it does not derive them. Derive `BlueMarket` yourself
  (morpho-sdk's `getMidnightRollBlueMarketParams` pins the Midnight loan
  token, the collateral's token, oracle and LLTV, and the chain's Adaptive
  Curve IRM) rather than taking it from the API response, and choose a
  `Config` whose window ends by the Midnight market's maturity: `setConfig`
  carries only market IDs, so the calldata cannot show either.
- Whether a roll executes needs onchain state: whether `User` registered that
  configuration and authorized BlueFallbackRolling on Midnight and Morpho
  Blue, whether the current time is inside the window, whether `Assets` is at
  least `MinRollableAssets` or the whole debt, whether `User` has exactly one
  activated collateral matching the Blue market and is not locked for
  liquidation, whether the Blue market exists and can lend `Assets` plus the
  caller incentive, and whether the rolled position is healthy on Blue.
  Simulate the calls before signing.

For `midnight.roll_to_blue`, pass one `MidnightRollingIntent` as `Intent`,
with the whole exchange, to `VerifyActionResponse`. Send only the returned
`Calls` of an `approved` result, in order, and check `Data["expires_at"]` again
before each send. Supply the common fields,
`Market`, `BlueMarket`, and the decimal strings `Assets` (positive full debt in
loan-token base units) and `Start` (Unix seconds). Leave `Config`, `User` and
`Enabled` unset. After the optional authorizations in the order above, the
verifier requires one enabling `setConfig` followed by one `roll`, both for
`Account` and the requested markets. Both calls must use the window from
`Start` to `Start + 900`, zero incentives and the maximum uint256 minimum roll
size. Check current debt, prior authorizations and timing against chain state.

The default registry and ABIs are embedded from the TypeScript SDK source of
the commit that releases the module, generated by `generate-snapshot.ts`. For additional trusted deployments,
construct a `Registry` with `NewRegistry` and supply it in `VerifyOptions`.
Registry construction copies the input, does not affect other verifications,
and rejects any conflicting default address. Never populate the registry from
the response being verified.

### Intent field formats

- Pass amounts as decimal integer strings in the action's unit, not decimal
  token amounts (for example, `"1000000"` for one token with six decimals).
  Use raw asset, share, or Midnight position units as specified above. For
  `all`, omit `Value`. Fee caps in BPS use 100 basis points per 1%.
- Use the bare `0x`-prefixed market ID for a Blue source market, a Midnight
  market or take, a Midnight funding withdrawal, and both markets of a
  BlueFallbackRolling action. Use
  `<chain_id>:<market_hash>` for a Blue refinance destination or a Vault V2
  in-kind redemption. Cancellation groups are `0x`-prefixed 32-byte values.

### What a result means

`DecodedCalldataCall` contains a copy of the original call, the ABI function
name and ordered arguments, and decoded children when applicable. ABI arguments
use Go ABI types, including `*big.Int` for uint256 and `common.Address` for
addresses. Use `errors.As` with the typed errors (for example,
`*CalldataTargetError`) and inspect `Field` and the optional `CallID`.
`Field` identifies the check that failed; `CallID` is nil for an error not tied
to a call. Do not sign when any error is returned.

### Known limitations

- As in the matching TypeScript verifier, a Vault deposit with
  `Funding.Type: "native"` does not require a nonzero transaction `Value`.
  Nonzero value is checked against the funding budget and the deposit; if your
  policy requires payment in native currency, check the value separately.
- As in the TypeScript verifier, a Blue ERC-20 repay by shares or for all
  debt accepts any positive `maxRepayAssets` unless
  `BlueCalldataIntent.MaxRepayAssets` caps it. Set that field from your own
  market state, referral fee included. Without it, before signing, compare the
  decoded `Args[3]` of the verified `blueBundlesV1RepayAndWithdrawCollateral`
  call with a funding cap you chose independently. Apply this check whenever
  that call's `Value` is zero, including for requests that allowed native
  funding, because such requests don't have to use it. Simulating net spend
  does not bound the upfront pull, because unused funds can be refunded.

A successful check does not establish execution safety, prove current position
sizes or allowances, or read a vault's underlying token. Permit and
authorization signatures embedded in calldata are not cryptographically
verified. Without a proof input, the verifier does not authenticate the API
response. The verifier does not derive limits from
`slippage_bps` or read penalty rates. It enforces the ones you supply: a vault
or Blue call deadline after `ExpiresAt`, a share price worse than
`MaxSharePrice` or `MinSharePrice`, a penalty in `ForceDeallocatePenalties`
above `MaxPenaltyBPS`, and a vault, Blue or leverage call without the requested
`CalldataOrigin` are all refused. `MaxSharePrice` applies to deposits, `MinSharePrice`
to exact-asset force withdrawals and `ForceDeallocatePenalties` to in-kind
redemptions and `all` force withdrawals: on another vault action they return
`CalldataUnsupportedError`. An `all` force withdrawal encodes no deadline, so its
`ExpiresAt` is not compared.

More optional limits hold a call to what the user reviewed: `MaxLTV`,
`MaxReallocationAssets`, `MaxApprovalAssets`, `MinShares` and `MinAssets` on
`BlueCalldataIntent`, and
`MaxApprovalAssets`, `MinShares` and `ExitAdapter` on `VaultCalldataIntent`.
`MaxContinuousFee` on `MidnightMarketIntent` and `MidnightTakeIntent` caps the market fee per second of a lend,
take-lend or market repay.
A nil limit leaves its value unchecked, so an unlimited approval, a `maxLtv`
up to the market's cap or a partial withdrawal of `all` then passes. A limit on
an action or amount that cannot enforce it returns `CalldataUnsupportedError`,
also when the intent was decoded from JSON into a type without that field.
`MaxLTV` is optional on a Lever, on the intent or a request's `LeverageLimits`, and
refused on a Close. Decode each request into a fresh `VaultCalldataIntent` or `BlueCalldataIntent`: decoding keeps fields
you prefilled, so a reused variable would keep the previous request's limits.
The field comments list where each applies.

Independently derive those limits from
trusted state, bound deallocations, and simulate before signing. Approvals can persist beyond the action.

- The verifier binds `Asset` where it appears in deposit approvals, native
  funding, or an encoded Blue market. The deposit bundle reads
  `vault.asset()` at execution; its deposit and permit arguments do not carry
  an asset address. For a direct check, read `vault.asset()` at a pinned block.
- For deposits, set `MaxSharePrice` to a RAY-scaled ceiling derived from fee-net assets and the lower of current
  and deadline-accrued share previews, rounded down, and `ExpiresAt` to the
  deadline from your request or local policy.
- For an exact-asset force withdrawal, set `MinSharePrice` to an
  independent RAY-scaled floor from the original slippage tolerance, exit
  amount, signer, and deadline using pinned vault data. Account for
  deallocation penalties and fee shares minted to the signer, which reduce net
  shares burned. The bundle skips the onchain floor check at zero net burn.
  Set `ExpiresAt` to your deadline.
- For in-kind redemption and `all` force withdrawals, read each relevant
  adapter's onchain `forceDeallocatePenalty(adapter)` at a pinned block and
  pass the rates as `ForceDeallocatePenalties` with a `MaxPenaltyBPS` cap. A zero cap requires a zero
  rate. The rate can change before execution and is not bounded by calldata.
  Separately bound deallocation or proceeds through simulation. In-kind
  redemption should bound idle assets or Blue supply shares received, not
  rely on a simulated penalty quote.

### Verify an Actions API response

`VerifyActionResponse` is the entry point for every signed action decision of
the Actions API. HTTP errors carry no `Morpho-Action-Proof`, such as a `410`
for a retired API version or a `422` asking to restart a continuation: handle
them before verifying, as diagnostics, and never send anything to a wallet for
them.
Pass `ActionResponseInput` with the intent built from what the user approved,
the request as sent (`ActionProofRequest`), the response status, `http.Header`
and body bytes after HTTP decompression, the trusted JWKS JSON and the current
Unix time in seconds. It authenticates the `Morpho-Action-Proof` for every
decision, requires the signed `action`, `chain_id` and `account` to match the
intent, and for an approved response requires an unexpired `expires_at` and
runs every call check. For a `signature_required` response it requires an
unexpired `expires_at` and a nonempty `continuation` string, and checks every
signature request with the same rules
as the TypeScript package: a `Permit` on the intent's chain for the token or
vault the action funds, owned by the intent's account, for the registered
bundle that pulls the funds and a nonzero intended value (an asset-mode repay
permit may cover the referral fee capped at `max_fee_bps`, no repay permit may
exceed `MaxRepayAssets` when set, a permit for a repay in shares or `all`
returns `CalldataUnsupportedError` without that cap, and share permits may be unlimited but cover at least
the shares of an exact-shares withdrawal), or a
Blue `Authorization` from the intent's account to BlueBundlesV1 for withdraw,
withdraw_collateral, borrow, refinance and a repay that withdraws a positive
collateral amount.
A force-withdraw of `all` takes no permit, and an intent with `SignatureMode`
`none` refuses every `signature_required` response. Deadlines must be after
`Now` and at most the response's `expires_at` and the intent's `ExpiresAt`,
when set. A Blue permit needs `BlueCalldataIntent.MarketParams`,
whose id must equal `Market`. It returns the signed decision, the checked calls
when the decision is `approved`, the checked `Signatures` when it is
`signature_required`, and the authenticated `data` without `calls` and
`signatures`: send only the returned `Calls` to a wallet, and sign only the
returned `Signatures`' typed data. The verifier does not compare a permit
domain's `name`, `version` or `salt` with the token, or any `nonce` with its
live onchain value; it only checks that they are well formed. A wrong value
there makes the signature fail onchain rather than grant more, so let
simulation or the signer confirm them. A signature deadline only bounds when it
can be submitted. A permit allowance stays in place until it is spent or
revoked, and a Morpho Blue authorization stays in place after the action until
it is revoked. Fields in `Data` that
calldata and intent cannot prove, such as simulation results and resolved
funding, are authenticated but not compared with the intent. `Deprecation` is
the signed sunset notice from the same body, or nil on a current API version:
warn with it instead of parsing the response. `unsimulated` and
`rejected` responses return no calls and no signatures. Set `Registry` to use a registry from `NewRegistry` instead of the shipped
one, both for the call checks and for the permit spender, Blue contract and
authorization operator a signature request must name. Simulate before signing, and check `expires_at`
again before each send. The key and exchange rules below apply.

`VerifyCalldata` is deprecated in favor of `VerifyActionResponse` and is
removed at the next major version.

### Authenticate an Actions API response

Pass `VerifyOptions{Proof: &proof}` to verify the Actions API's ML-DSA-65
proof signature (FIPS 204, pure mode with an empty context) and authenticate
the response before the same static checks.
Populate `ActionProofInput` with the `Morpho-Action-Proof`
header, independently trusted issuer JWKS JSON, the current Unix time in
seconds, and the exact HTTP exchange. The issuer defaults to
`https://api.morpho.org/v0/actions`.

Keep the POST method, exact request target (path and query as sent),
`Content-Type`, and raw request body. From the response keep the status code,
`Content-Type`, `X-Request-Id`, `Morpho-Action-Proof`, and the response body
after HTTP transport decompression. Parse a copy or keep the original bytes
alongside the parsed values; do not reserialize either body. In Go, pass the
exact target as `ActionProofRequest.Path` (for an outbound request,
`req.URL.RequestURI()` gives the request target).

Fetch or provision the JWKS from an independently trusted issuer source,
outside the verifier. Pass the raw JWKS JSON in `ActionProofInput.JWKS` and
the current Unix time in seconds in `Now`. Do not use a key set supplied by
the response. See [the runnable proof example](example_test.go).

The key whose `kid` the proof names must appear once in the JWKS, with
`kty: "AKP"`, `alg: "ML-DSA-65"`, and a `pub` holding the raw 1952-byte
public key as unpadded, canonical base64url. Only `kid`, `use` (`sig`) and
`key_ops` (`["verify"]`) may accompany them. EC keys and ES256 proofs are
rejected: refresh cached keys before upgrading, and stay on `v0.9.0` for
ES256 proofs.

Only a signed prepared response with successful simulation can proceed. The
proof must bind the intended chain and all five fields of each call in order;
the static verifier still rejects calls that do not match the original intent.
An authentication error is a `CalldataProofError`; do not fall back to the
proof-free path if your application requires proof.

### Actions API version

Each release verifies one Actions API version, `ActionsAPIVersion`
(`2026-12-16`). Send the headers from `ActionsRequestHeaders()` on every
Actions API request: `Morpho-Actions-Version` selects that version, and
`Morpho-Calldata-Verifier: go/v<module version>` tells Morpho which verifier
release you run. The helper returns constants: it makes no network call and
needs no API key. See [the runnable example](example_test.go).

The proof signs the version that served the response as `api_version`. Proof
mode returns a `CalldataProofError` on `proof.api_version` when that claim
is missing or differs from `ActionsAPIVersion`; the comparison is exact. To
move to a newer API version, upgrade the module: the version is not
configurable.

On a deprecated version, the response body carries a `deprecation` object
that the proof covers. `ReadActionsDeprecation(body)` returns it (`Version`,
`Replacement`, `SunsetAt`, `MinVerifier`), or `nil` when the body has no
well-formed notice. `VerifyActionResponse` returns the same notice as
`Deprecation`, so its callers don't call this helper; on the deprecated
`VerifyCalldata` path, read it only from a body that call authenticated. Use it
to warn and plan the upgrade; it never blocks verification. After `SunsetAt`
the API answers the old version with `410`.

Only a breaking release moves to a new API version. While the module is 0.x,
that is a minor release, so check the changelog before upgrading a 0.x minor.

### Known differences from the TypeScript verifier

- Go takes typed intents and calls, not arbitrary JavaScript objects. If you
  decode JSON into those types, the Go decoder can reject inputs that
  TypeScript ignores or accepts, and malformed JSON can produce a decoding
  error before the verifier runs. Include `"max_fee_bps": 0` explicitly for a
  zero fee cap in JSON; a prefilled Go zero is indistinguishable from an unset cap.
- Go treats an empty `CollateralSupplies` on `midnight.make_borrow` like an
  absent one, because `omitempty` drops it from the request JSON. TypeScript
  treats an explicit `collateral_supplies: []` as a collateral request and
  rejects a no-collateral call with `CalldataTargetError` on `market`. The
  Actions API rejects `collateral_supplies: []`, so no valid response differs.
- For variable-rate funded `midnight.make_lend`, Go derives the callback from
  the resolved registry, so a `NewRegistry` chain that adds
  `MidnightBlueBuyCallbackFactory` is supported. A chain without one returns
  `CalldataUnsupportedError` on `funding_source`; TypeScript reads its own
  address registry and throws a non-calldata `UnknownAddressError` or
  `UnsupportedChainIdError`.
- Go decompresses make-offer payloads with `compress/gzip`, which rejects a
  gzip stream with a wrong checksum or size trailer, a truncated trailer, or
  trailing bytes after the last member. The TypeScript verifier's decompressor
  does not check these. The offers checked are the same either way, because
  the rebuilt tree must equal the activated root.
- Go's JSON decoder replaces unpaired UTF-16 surrogate escapes with U+FFFD;
  JavaScript preserves those code units. If interoperating between the two,
  use only well-formed Unicode strings in JSON, including in proof claims and
  metadata.

### Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for tests, parity replay, fixture
regeneration, and the opt-in Actions API test. See [CHANGELOG.md](CHANGELOG.md)
for releases and their matching TypeScript versions. Report vulnerabilities
privately as described in the repository's
[security policy](../../SECURITY.md#reporting-a-vulnerability).
