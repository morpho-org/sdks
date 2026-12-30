# Calldata verifier

Verify Morpho Actions API calls against the user's original intent before signing. Supports Vault V1/V2, Morpho Blue and Midnight market actions, including sells through the Vault V2 Midnight adapter bundle.

## Scope

`verifyCalldata` is a static check, not an execution verifier. It uses only calldata, intent, and the local chain registry to check targets and selectors, vault or market, requested amounts where comparable, encoded owners and recipients, and encoded referral fees against `max_fee_bps`. Unknown, malformed, or unexpected calls are rejected.

When a referral fee is requested, the verifier checks its recipient and caps the encoded fee at the lower of `referral_fee.bps` and `max_fee_bps`.

Use [`@morpho-org/evm-simulation`](../evm-simulation) for execution-dependent checks. Outside the static scope:

- Whether Vault share-price bounds match `slippage_bps`. The verifier enforces the RAY-scaled limits you derive: set `max_share_price` on a deposit and `min_share_price` on an exact-asset Vault V2 force withdrawal, and a worse encoded price throws. Regardless of whether it is supplied, the verifier rejects Vault V1/V2 deposit ceilings of zero or `maxUint256` and exact-asset Vault V2 force-withdraw floors of zero. To enforce the tolerance, derive a RAY-scaled bound from trusted vault data at a pinned block. For deposits, take the projection deadline from your original request or local policy, not the API response, and set the request's `expires_at` so that a later decoded deadline throws. Follow the [SDK calculation](../morpho-sdk/src/helpers/slippage.ts): deduct any referral fee, use the lower of the current and deadline-accrued share previews (both rounded down), and pass the resulting ceiling as `max_share_price`. A raw share-price ratio can be too strict, especially at zero slippage.
- For exact-asset Vault V2 force withdrawals, use the public Morpho SDK's `client.morpho.vaultV2(vault, chainId).forceWithdraw(...).buildTx()` to derive an independent floor without signing or sending anything. Use pinned vault data, the block timestamp as `now`, and the exit amount, signer, slippage tolerance, and deadline from your request or local policy. To rely on this floor comparison, set `slippage_bps` explicitly in your request instead of relying on a default. Pass `BigInt(slippage_bps) * 10n ** 14n` as the SDK's WAD-scaled `slippageTolerance`. Pass `tx.action.args.minSharePriceE27.toString()` as `min_share_price` and your deadline as `expires_at`: a lower floor or a later deadline throws. The SDK's internal quote accounts for deallocation penalties and net shares burned: fee shares minted to the signer as a management or performance fee recipient offset shares burned. The public `computeVaultV2ForceWithdrawFeeSharesMinted` helper projects those mints to the trusted deadline but does not compute the floor. The bundle skips its onchain floor check when `totalSharesBurnt == 0`; do not rely on the floor if the SDK rejects the projection because fee mints can erase the burn.
- Vault V2 penalty rates, which are onchain state. Read `forceDeallocatePenalty(adapter)` at a pinned block for the vault's adapters and pass the WAD-scaled rates as `force_deallocate_penalties`: every adapter that an in-kind redemption or a force withdrawal of `all` exits must then be listed at a rate of at most `max_penalty_bps`, or the verifier throws `CalldataFeeError`. Without that list, compare the rates yourself as follows.
- For `vault_v2.redeem_in_kind`, the verifier checks the optional `max_penalty_bps` cap only against `force_deallocate_penalties`, and `@morpho-org/evm-simulation` rejects `quote.penalty` for in-kind redemption. If `max_penalty_bps !== undefined`, read the vault's WAD-scaled `forceDeallocatePenalty(adapter)` at a pinned block before signing and require `penalty <= BigInt(max_penalty_bps) * 10n ** 14n`. An omitted cap skips this comparison; a cap of `0` requires zero penalty. This read checks the rate only at that block: the calldata carries no penalty limit, so the vault charges the rate in effect when the transaction executes. If you need the cap to hold at execution, also watch for pending penalty changes or limit how long a signed transaction can wait before inclusion. Separately, use minimum `quote.positions` (Blue supply shares) or `quote.assetsReceived` (idle assets paid to the wallet), accounting for simulation tolerance, to bound proceeds; these bounds do not verify the penalty rate.
- For `vault_v2.force_withdraw` with `amount.unit: "all"`, the verifier checks that `forceDeallocate` legs are well-formed, use the requested account, and encode positive amounts. To check the rate cap before signing, read the vault's WAD-scaled `forceDeallocatePenalty(adapter)` at a pinned block for each adapter in the verified legs and require `penalty <= BigInt(max_penalty_bps) * 10n ** 14n`. This read checks the rate only at that block: the calldata carries no penalty limit, so the vault charges the rate in effect when the transaction executes. If you need the cap to hold at execution, also watch for pending penalty changes or limit how long a signed transaction can wait before inclusion. Separately, simulation's `quote.penalty` bounds total penalty assets and `quote.deallocations` bounds amounts by observed Blue market, accounting for simulation tolerance; neither checks the penalty rate. If a leg emits no matching Blue `Withdraw` event (for example, a Vault V1 adapter or a non-Blue leg with empty adapter data), simulation fails closed when `quote.deallocations` is supplied; use `quote.penalty` to bound the penalty cost across all legs, or derive your own per-leg limits.
- Actual balances and amounts derived for `amount.unit: "all"`. For a Vault withdrawal, read the account's share balance and pass it as `min_shares`; a force withdrawal burns penalty shares first, so pass the balance net of them. A `blue.withdraw` of `all` encodes shares for a full exit, or assets when liquidity limits it, so set both `min_shares` and `min_assets`: with only one, a call in the other unit throws.
- Whether the caller-supplied Vault `asset` matches the actual `vault.asset()`. Read `vault.asset()` at the pinned block and compare it with `asset`. For deposits and standard withdrawals or redemptions, typed-input simulation can establish an exact match if you pass a canonical ERC-20 address as the token override (`assetPaid` for deposits, `assetReceived` for exits). Simulation also accepts `ethAddress` for a vault whose asset is the chain's wrapped-native token, so use the pinned read if your source might supply a native alias. Force withdrawals, force redemptions, and in-kind redemptions do not support typed inputs; use the pinned read for those. Quote-only limits can accept a token override without comparing it with `vault.asset()`.
- Whether existing onchain allowances suffice and whether a call succeeds or reverts.
- Blue ERC-20 repay by shares or for all debt without `max_repay_assets`: set that field to the most loan token the repay may pull, computed from your own market state, and the verifier refuses a permit or an encoded `maxRepayAssets` above it. Without it, before signing, compare the decoded `maxRepayAssets`, which is `args[3]` of the verified `blueBundlesV1RepayAndWithdrawCollateral` call, against an independently chosen funding cap. Apply this check whenever that call's `value` is zero, including for requests that allowed native funding, because such requests don't have to use it. Simulating net spend does not bound the upfront pull because unused funds can be refunded.
- Blue public-allocator reallocations: for `blue.borrow` (with or without collateral), `blue.withdraw`, and `blue.refinance`, the verifier checks each leg's encoded penalty against the original intent's optional `max_reallocation_penalty_bps` (integer from 0 to 200, default 0). This is a per-leg rate, not a bound on the total loan-token cost; set `max_reallocation_assets` to bound the total moved, and with it the total penalty. Each leg must match the destination market and loan token, carry a positive amount, and use nonzero vault and destination adapter addresses. Market-funded legs require a nonzero source adapter and may revisit a route. Idle-funded legs require a zero source adapter and must be unique per vault and destination adapter. Adapter eligibility, whether a reallocation is needed, and appropriate aggregate assets require onchain and simulation checks: a route can move more than an exact action amount to reach target utilization, while shares, all withdrawals, and refinance resolve their assets at execution.
- Blue embedded Morpho authorizations: the verifier checks signature structure. The bundle supplies the transaction sender and its own address as the authorizer and authorized spender; signature validity, nonce and expiry are execution checks.
- Midnight full direct repays, and units-target lends, market repays and `midnight.take_lend` takes: compare the decoded `maxBuyerAssets` against an independently chosen upfront funding cap before signing. For full direct repays, this applies to ERC-20, native, and auto funding: when ETH is sent, the bundle wraps it to the signer's balance and then pulls the encoded `maxBuyerAssets` from that wrapped-native balance. `max_native_assets` caps only the ETH sent, not the token pull. For the units-target cases, you can instead set a `max_assets` guard to enforce the upfront funding cap. Simulation's `assetsPaid` measures net spend after refunds, not the upfront pull.
- Midnight buy bundles for lend, market repay and `midnight.take_lend`: the verifier does not bound the encoded `maxContinuousFee`. Compare it with an independently chosen ceiling. `vault_v2.midnight_adapter_buy` requires that ceiling as `max_continuous_fee`. To check the market's actual fee against that ceiling, read Midnight's `continuousFee(marketId)` at the simulation block or use a simulation `assertBefore` view call.
- Midnight fill prices under a `slippage` guard: the secondary bound and offer ticks depend on the onchain price. Check the resulting fill price in simulation.
- Midnight borrow takes withdraw available existing credit first and may succeed without filling the requested offer. If a fill is required, verify it in simulation.
- Midnight take ratification: for takes, the verifier does not check roots, proofs, or ratifier data. Midnight checks ratification at execution.
- Midnight adapter sells: calldata does not identify the parent vault, the adapter's underlying asset, or the caller's and bundle's allocator permissions. Use a pinned simulation and compare `adapter.parentVault()` with the intended vault and `adapter.asset()` with the intended loan token. Verify that both the sender and the bundle are allocators of that vault. The available repaid credit and which offers actually fill also depend on state.
- Midnight adapter buys: calldata does not identify the parent vault, its asset, or the caller's and bundle's allocator permissions, and it cannot show that a funding adapter is an adapter of that vault of the requested kind. Use a pinned simulation and compare `adapter.parentVault()` with the intended vault and that vault's `asset()` with the intended loan token. Verify that both the sender and the bundle are allocators of that vault. The vault's `deallocate` reverts for an address that is not one of its adapters; whether the funding source holds enough assets, and which offers fill, depend on state.
- Midnight maker state: whether offer markets exist, their tick spacing, whether the published group is already consumed or cancelled, and existing allowances. Midnight checks these at execution or when offers are taken.
- Blue leverage (`blue.lever`, `blue.delever`, `blue.close`): whether the 0x Settler named in `swapData` is one the 0x registry approves at the simulated block (simulate at a recent trusted block, or omit `block` and `blockNumber` to use the simulator's default block, since a clean report from an older block can miss a Settler rotated or paused since), whether the quoted price is within the Lever's oracle bound, and whether a Close still has debt to repay. These need onchain state; `@morpho-org/evm-simulation` checks them for its `blueLever`, `blueDelever` and `blueLeverageClose` operations. Simulation reports a Settler it cannot vouch for as a `ZERO_EX_SETTLER_UNVERIFIED` warning on a report that can still be `ok: true`, so refuse to sign a leverage transaction whenever `report.warnings` is non-empty. The verifier also does not derive `max_ltv`, the deadline or the amounts from market data: it requires the calldata to match the values in your request.
- Midnight BlueFallbackRolling (`midnight.set_blue_fallback_rolling`, `midnight.roll`, `midnight.roll_to_blue`): the verifier matches the encoded market ids against the trusted ids in your request. Both standalone actions require the exact requested `config`. `midnight.roll` also checks `user` and `assets` against the request. For manual self-rolls it derives the configuration from `start` and uses `account` as the borrower. Derive `blue_market` yourself (morpho-sdk's `getMidnightRollBlueMarketParams` pins the Midnight loan token, the collateral's token, oracle and LLTV, and the chain's Adaptive Curve IRM) rather than taking it from the API response, and choose a window that ends by the Midnight market's maturity: `setConfig` carries only market ids, so the calldata cannot show either. Whether a roll executes needs onchain state: whether the borrower registered that configuration and authorized BlueFallbackRolling on Midnight and Morpho Blue, whether the current time is inside the window, whether `assets` is at least `min_rollable_assets` or the whole debt, whether the borrower has exactly one activated collateral matching the Blue market and is not locked for liquidation, whether the Blue market exists and can lend `assets` plus the caller incentive, and whether the rolled position is healthy on Blue. Simulate the calls before signing.

## Vault V2 Midnight allocator actions

For direct Vault V2 Midnight allocator calls, supply a trusted `CalldataIntent` with `account` set to the allocator and `adapter` set to the credit owner and offer maker. Resolve the parent vault, asset, adapter membership and allocator permissions independently at the simulation block. Cancellation and publication omit the vault address from calldata.

- `vault_v2.midnight_deallocate` checks a single vault deallocation against the adapter, `market_id`, asset and resolved `units`. Calculate units from the adapter's updated credit and available liquidity before verification.
- `vault_v2.midnight_cancel` checks a single adapter call setting `group` consumption to the maximum uint128.
- `vault_v2.midnight_make_lend` checks the optional enablement against `is_sub_ratifier`, the allocator's root approval and the ordered rate entries in the mempool payload. Resolve each expected `tick` independently from `rate_wad`, start, maturity and trusted market tick spacing, rounding the lender price down. Supply the shared asset amount and a `funding_source` of `idle` or `variable_rate_market` with adapter and market ID. Check funding availability and the Blue adapter's vault membership separately.

## Midnight adapter sell

`vault_v2.midnight_adapter_sell` targets MidnightAdapterBundlesV1. The verifier accepts one zero-value call to the bundle registered on the intended chain. An unregistered bundle, another selector, and an approval or authorization prefix are rejected. Trailing bytes after the canonical call, such as the SDK's optional analytics metadata, are accepted as for the other top-level rules.

- The encoded adapter must match `adapter`, be nonzero, and differ from `account`. The verifier checks the market's chain, Midnight deployment, collateral order, `market_id`, and loan token (`asset`).
- With a units target, `amount` must match the encoded units. Only `{ unit: "all" }` can authorize the `maxUint256` units sentinel. With an assets target, `amount` must match the encoded assets.
- A `min_price` guard is the lowest average loan assets received per unit sold, as a WAD-scaled decimal string; the encoded `minSellerPrice` must not be below it. Every offer must also be priced at or above the encoded `minSellerPrice` after reserving the maximum settlement fee of 0.005 per unit. A repayment at par can otherwise hide a cheap sale in the average. The guard and encoded price must both be positive and at most one asset per unit. A `slippage` guard alone is rejected.
- `max_unfilled` is the largest shortfall below the target the order may accept, as a decimal string in the amount's unit (units for `all`). Without it, the encoded shortfall must be zero. A shortfall as large as the target is always rejected. For `all`, the target is the credit at execution, so the order can succeed without selling if that credit is at or below the shortfall; omit `max_unfilled` when the sell must make progress.
- Every fill must take a non-reduce-only lend offer in the same market and `group` for a nonzero number of units. Makers must match `maker` if provided, or the first maker otherwise, and cannot be the caller, the adapter, or the vault. Either selector can have no offers: the bundle may withdraw repaid credit at par.
- The deadline must be neither zero nor `maxUint256`. Compare it with your own expiry policy: the verifier checks neither the clock nor `expires_at`. Neither selector takes a receiver or referral fee. The verifier still validates the request's `max_fee_bps`.

## Midnight adapter buy

`vault_v2.midnight_adapter_buy` targets MidnightAdapterBundlesV1. The verifier accepts one zero-value call to the bundle registered on the intended chain, with the same target, selector, trailing-byte and deadline rules as an adapter sell.

- The encoded adapter must match `adapter`, be nonzero, and differ from `account`. The verifier checks the market's chain, Midnight deployment, collateral order, `market_id`, and loan token (`asset`).
- With a units target, `amount` must match the encoded units; with an assets target, the encoded assets. `{ unit: "all" }` is rejected.
- A `max_price` guard is the highest average loan assets paid per unit bought, settlement fee included, as a WAD-scaled decimal string; the encoded `maxBuyerPrice` must not exceed it. The `slippage` guard, price range, unsupported guards and `max_unfilled` follow the adapter sell rules.
- Every fill must take a non-reduce-only borrow offer in the same market and `group` for a nonzero number of units, with a nonzero `receiverIfMakerIsSeller`, as the SDK builder requires. Makers must match `maker` if provided, or the first maker otherwise, and cannot be the caller, the adapter, or the vault. An empty offer list is rejected.
- `takerCallbackData` must hold one entry per offer, each the canonical `abi.encode(fundingAdapter, fundingData, boundContract)` of the requested `funding`, with `boundContract` the zero address as the SDK builder encodes it; any other `boundContract` throws `CalldataUnsupportedError`:

  | `funding.type`             | `fundingAdapter`      | `fundingData`                                     |
  | -------------------------- | --------------------- | ------------------------------------------------- |
  | `idle`                     | zero address          | empty                                             |
  | `midnight_market`          | the order's `adapter` | the Midnight market with id `market_id`           |
  | `midnight_adapter`         | `funding.adapter`     | the Midnight market with id `market_id`           |
  | `morpho_market_v1_adapter` | `funding.adapter`     | the Morpho Blue market params with id `market_id` |
  | `morpho_vault_v1_adapter`  | `funding.adapter`     | empty                                             |

  A funding market must use the order's loan token, and a Midnight funding market must be on the intended chain and Midnight deployment. `midnight_market` funding from the order's own market throws `CalldataUnsupportedError`, as the SDK builder does: the par withdrawal would lower the net position that simulation's units check measures. The adapter variants reject the zero address and the order's own adapter, which the MidnightAdapter would route as idle or same-adapter funding.

- The selectors take no receiver or referral fee. The request must set `max_continuous_fee` (a decimal string), chosen independently of the calldata; the encoded `maxContinuousFee` must not exceed it. The verifier still validates the request's `max_fee_bps`.

## Compare routing with morpho-sdk

Each verifier release records the SDK routing counter it was tested against. Read it from the package manifest or compare the two exports when upgrading.

```ts
import { routing as verifierRouting } from '@morpho-org/calldata-verifier';
import { routing as sdkRouting } from '@morpho-org/morpho-sdk';

const sameRouting = sdkRouting === verifierRouting;
```

If the counters differ, check the SDK changelog entries starting with `Routing` for the actions you use. Compare releases from the same channel with their build dependencies. New actions can share the same counter, so check support for them separately. Older releases without a counter give no comparison.

## Usage

Verify each Actions API response with `verifyActionResponse`, as [Verify an Actions API response](#verify-an-actions-api-response) shows. The intent is the original request body plus the action, chain and target:

```ts
const intent = {
  ...requestBody,
  action: "vault_v2.deposit",
  chain_id: 8453,
  vault,
  asset,
  max_fee_bps: 0,
} as const satisfies CalldataIntent;
```

Pass the original request body, not values copied from the response. An approved response returns the decoded calls; a mismatch throws. The rules below apply to those calls.

Every Vault intent requires `asset`, the underlying token address from a source independent of the calldata response. The verifier checks it against deposit approvals (including zero resets), the chain's wrapped native token for native deposits, and any encoded Blue market loan token in in-kind redemptions and force-redeem deallocation legs. Standard withdrawals, exact-asset force withdrawals, and empty adapter data do not encode the underlying token. Deposit bundle arguments and ERC-2612 or Permit2 payloads do not encode a token address either; the bundle reads `vault.asset()` at execution.

For Blue and Midnight, pass the market ID as `market` and the chain separately as `chain_id`. Keep the API's chain-qualified `destination_market` in the Blue refinance request body.

- Submit only the verified calls, in order, from `account` on `chain_id`. Calldata does not identify the signer or the network; some Vault calls pay the caller directly.
- For `amount.unit: "all"`, the owner and every recipient (including any referral recipient) must be `account`. Without `min_shares`, the verifier does not compare a concrete share or asset amount, so a withdrawal may return less than the full balance.
- An approval's spender must match the main call's target, except where an action's section names another spender (Midnight maker lend and repay approve Midnight core). A positive approval included in the response must cover the encoded pull where the amount is available: at least the encoded assets on Vault deposits, or at least the encoded shares on share-unit and `"all"` Vault withdrawals. An unlimited approval is accepted unless `max_approval_assets` caps it. A zero reset must immediately precede a positive approval for the same token and spender.
- Nonzero native value must be authorized by the request's `funding.max_native_assets`. The verifier does not require a native-capable request to use native funds.
- Blue borrow, collateral-withdraw, refinance and Lever calls must sign a `maxLtv` at most `LLTV × (1 − 0.5%) / (1 − 0.25%)`, rounded up, using the market's LLTV (the destination's for refinance). The SDK signs the position's projected LTV over `1 − 1%`, clamped to that cap, so a lower value is accepted. That cap is the market's, not the user's: a call for a position at 30% passes with a `maxLtv` close to the LLTV unless `max_ltv` sets a lower limit. For a Lever request, set it under `limits`. Whether the value fits the live position is an onchain check left to simulation. Pure collateral supply and pure repay must sign `type(uint256).max`.
- Midnight accepts `slippage` or no guard, and checks explicit `min_units`/`max_assets` on buys and `max_units`/`min_assets` on sells and direct withdrawals. Unknown and wrong-side guards throw `CalldataUnsupportedError`.
- For Midnight, an approval, if included, must cover the encoded loan-token or collateral pull.
- When a Midnight take fills a borrow-side sell offer, the offer must have a nonzero `receiverIfMakerIsSeller`.
- Midnight borrows (`midnight.borrow`, `midnight.take_borrow` and `midnight.supply_collateral_take_borrow`) are rejected when the encoded deadline is later than two hours before the market's maturity, matching the SDK's `MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY`. The verifier has no clock, so this also rejects post-maturity borrow sells, which the SDK allows; sell credit with `midnight.withdraw` instead.
- Standalone `midnight.supply_collateral` accepts direct Midnight `supplyCollateral` (zero native value, no authorization prerequisite) or native-funded `MidnightBundlesV2.midnightBundlesV2CancelAndMake` (positive native value on the chain's wrapped-native collateral up to `funding.max_native_assets` and the collateral amount, with all Blue-parking, offer-publication, and cancellation fields zero or empty, plus optional wrapped-native approval and `MidnightBundlesV2` authorization prerequisites).
- Midnight `min_rate` and `max_rate` guards throw `CalldataUnsupportedError`: the rate is not encoded directly in the bundle, and its conversion depends on the quote and execution context.
- Midnight core withdrawals transfer one loan asset per unit withdrawn after the contract updates the account's credit for losses. The verifier accepts exact asset and exact unit requests for this route.
- `max_share_price` applies to deposits, `min_share_price` to exact-asset force withdrawals and `force_deallocate_penalties` to in-kind redemptions and force withdrawals of `all`. On any other vault action the limit throws `CalldataUnsupportedError` instead of being ignored.
- More optional limits hold the call to what the user reviewed. Compute each from your own state, never from the response:

  | Field                     | Applies to                                                                                                       | Refuses                                                                        |
  | ------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
  | `max_ltv`                 | `blue.borrow`, `blue.refinance`, `blue.withdraw_collateral`, `blue.repay` with `collateral_amount`, `blue.lever` | a WAD-scaled `maxLtv` above it; `"0"` accepts only an exit that leaves no debt |
  | `max_reallocation_assets` | `blue.borrow`, `blue.refinance`, `blue.withdraw`                                                                 | reallocations that move more loan token in total; `"0"` refuses any            |
  | `max_approval_assets`     | Vault deposits, `blue.supply`, `blue.supply_collateral`, `blue.repay`, `blue.borrow` with `collateral_amount`    | a larger or unlimited ERC-20 approval                                          |
  | `max_continuous_fee`      | `midnight.lend`, `midnight.take_lend`, `midnight.market_repay`; required on `vault_v2.midnight_adapter_buy`      | a higher market fee per second, encoded as `maxContinuousFee`                  |
  | `min_shares`              | Vault withdrawals and force withdrawals of `all`, `blue.withdraw` of `all`                                       | a withdrawal of fewer shares                                                   |
  | `min_assets`              | `blue.withdraw` of `all`                                                                                         | a withdrawal of fewer loan-token assets                                        |
  | `exit_adapter`            | exact-asset Vault V2 force withdrawals                                                                           | an exit through another adapter                                                |

  Omitting a limit leaves its value unchecked. On any action or amount outside its row, Midnight and leverage included, a limit throws `CalldataUnsupportedError` (`blue.delever` keeps its own required `max_ltv`); an unusable value throws, for a `signature_required` response before any signature request is returned.

- When the intent sets `expires_at`, a vault or Blue bundle call whose deadline is later throws `CalldataCallError('deadline')`. A force withdrawal of `all` encodes no deadline, so its `expires_at` is not compared. When it sets `calldata_origin`, a vault, Blue or leverage call that does not carry that tag throws `CalldataCallError('calldata_origin')`. For other actions, apart from the Midnight borrow maturity cutoff, the verifier does not check slippage, expiry or attribution tags. `verifyCalldata` does not verify typed-data signing requests.

### Blue leverage

`blue.lever`, `blue.delever` and `blue.close` verify a ZeroExLeverageBundlesV1 call built by morpho-sdk's `blueLever`, `blueDelever` and `blueClose`. The call must target the chain's registered ZeroExLeverageBundlesV1, run the action's entry point on `market`, and encode the request's `deadline` and amounts exactly:

- Lever: `collateral_assets`, `loan_assets`, `min_collateral_to_buy` (nonzero) and `max_borrow_assets`. `maxLtv` must be at most the Blue cap above, `LLTV × (1 − 0.5%) / (1 − 0.25%)` rounded up; the SDK signs the worst-fill LTV capped there, so any lower value is accepted unless the optional `max_ltv` is below it, and `maxUint256` is refused. Reallocations follow the route and idle-uniqueness rules of the Blue reallocations in Scope, so idle-funded legs must be unique per vault and destination adapter (pass one merged idle allocation instead of splitting it). Instead of a caller-supplied cap, the Lever uses a fixed cap of 100 basis points (1%) per leg. Reallocations also need a borrow, must target the market and move at most `max_borrow_assets`, and `penaltyAssets` must equal their total penalty as the SDK computes it. Native value needs `funding.max_native_assets`, the chain's wNative as `wrappedNative`, and may fund only wNative pulls (the collateral, the loan token or both); without value, `wrappedNative` must be zero.
- Delever: `max_collateral_to_sell`, `min_repay_assets` (both nonzero) and `max_ltv`. `maxLtv` must be below the calldata's LLTV: at most `LLTV − 1`, so `maxUint256` never verifies. It is not capped by the LLTV buffer: the SDK signs the worst fill's LTV over `1 − 1%`, at most the position's current LTV over `1 − 0.25%` and at most `LLTV − 1`, rather than `getSafeLtv(LLTV)`, so a position near or past liquidation can still delever.
- Close: `max_collateral_in` and `min_loan_out`, both nonzero. A zero `min_loan_out` is refused; whether debt remains at the signing block is a state check left to simulation (see Scope).

The `swapData` is checked with morpho-sdk's `validateZeroExSwapData`, the same decoder the builders use: an AllowanceHolder `exec` whose operator is its target, whose AllowanceHolder amount, the action's input token, equals the bundle's swap cap (`loanAssets + maxBorrowAssets - penaltyAssets` for a Lever, `maxCollateralToSell` or `maxCollateralIn` otherwise), with a Settler payload of AMM-only actions whose permit deadline is the signed deadline, and, when the Settler slippage is set, the bundle as recipient, the action's output token and the signed minimum. Its refusals map to `CalldataDecodeError`, `CalldataTargetError`, `CalldataRecipientError`, `CalldataAmountError` or, for any other refusal (a permit deadline other than the signed one, a Settler action outside the AMM set, a non-positive swap cap), `CalldataCallError`, with the morpho-sdk error as `cause`.

Integrator fee: a leverage intent may carry `swap_fee` (`ppm`, `recipient`, `token`, `assets`). It must come from the fee terms the signer approved, never from the response being verified: the intent is the only reference the check has, so a `swap_fee` copied from the response that supplies the `swapData` only proves that the response agrees with itself. A signer that built the action locally with the SDK converts its `args.swapFee` (`ppm` is `pct / 1e12` as a number, `assets` a decimal string); `null` reads as no fee and any malformed field throws `CalldataFeeError` for that field. `ppm` must be an integer from 1 to 100,000 (10%); `max_fee_bps` does not apply to it. `recipient` cannot be the zero address, the leverage bundle or the Settler. The `swapData` must then pay that fee the way 0x encodes it: the Settler's first action pulls the whole AllowanceHolder amount into the Settler and its second action transfers exactly `ppm` of the Settler's balance of the input token to `recipient`. `token` must be the swap's input token (the loan token for a Lever, the collateral for a Delever or a Close) and `assets` the AllowanceHolder amount times `ppm` over 1,000,000, rounded down: the most the fee takes from the swap input (it is not the exact payout: the Settler pays from the balance it holds at execution, so the recipient can receive one unit less, or more if the Settler already holds the token; `@morpho-org/evm-simulation` checks the actual payout). A call that omits or misencodes the declared fee or makes an extra transfer of either swap token to the declared recipient throws `CalldataFeeError` (`swap_fee`, `swap_fee.ppm`, `swap_fee.recipient`, `swap_fee.token` or `swap_fee.assets`). Other direct `BASIC` or `BASIC_PUSH` transfers of either swap token to third parties throw `CalldataFeeError` with field `swap_data.payout` unless they match the 0x fee exception. Pool-call recipients and the recipient of the first `TRANSFER_FROM` when neither fee is being validated are not checked by this rule.

0x fee: an intent may carry `zero_ex_fee` (`token`, `amount` as a decimal string in that token's base units) from the quote the signer independently approved, not the response being verified. Omit it or pass `null` to refuse this payout. It requires one top-level `BASIC` paying that fee, at a rate of at most 10% and to a recipient that is not checked: a sell-token `BASIC` directly after the full-input pull or the validated integrator fee, whose `amount` must be that rate of the swap input within one base unit, or a buy-token `BASIC` just before output settlement, whose `amount` must be that rate of the quoted buy amount plus the fee within 1% plus one base unit, because 0x estimates a buy-token fee offchain. A buy-token fee on a Delever requires the independently approved quote's net `buyAmount` as `buy_amount`, and throws `CalldataFeeError` with field `zero_ex_fee.buy_amount` without it: an exact-input Delever signs an output floor below the quoted amount by the slippage, which cannot stand in for it, and a Delever intent does not say which mode the signer approved, so the amount is required for both modes. For a Lever and a Close the signed floor is the quoted `buyAmount` and `buy_amount` can be omitted. A `zero_ex_fee` that no such transfer pays throws `CalldataFeeError` with field `zero_ex_fee`. The recipient of the 0x fee is not verified: the intent names no payee, so whoever builds the transaction can direct that one transfer to any account, 0x or not. Only its amount is bound, by the approved fee and the 10% cap, and the signed floor stays net of it. The exact payout, that rate of Settler's balance at execution, is not verified either.

#### Verify a leverage request before you know the quote

The amounts above come from a 0x quote, so an app that prepares the action through the Actions API does not know them. Pass the request instead, with `limits` you compute from your own oracle price, position and slippage tolerance, never from the response:

```ts
const intent = {
  action: "blue.lever",
  chain_id: 8453,
  account,
  market,
  max_fee_bps: 0,
  collateral_to_buy: { unit: "assets", value: "1000000000000000000" }, // 1 WETH
  limits: {
    max_borrow_assets: "3000000000", // at most 3,000 USDC
    max_deadline: String(now + 3_900), // the hour SDK-built calls sign, plus a clock margin
    max_zero_ex_fee_bps: 15,
  },
} as const satisfies CalldataIntent;
```

| Action         | Requested amounts, encoded exactly                                                 | Limits, besides `max_deadline` and `max_zero_ex_fee_bps` |
| -------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `blue.lever`   | `collateral_to_buy`, and `collateral_assets` and `loan_assets` (zero when omitted) | `max_borrow_assets`, optionally `max_ltv`                |
| `blue.delever` | `collateral_to_sell`                                                               | `min_repay_assets`, `max_ltv`                            |
| `blue.delever` | `loan_assets_to_repay`                                                             | `max_collateral_to_sell`, `max_ltv`                      |
| `blue.close`   | none                                                                               | `max_collateral_in`, `min_loan_out`                      |

Every limit in the row is required, except the Lever's `max_ltv`. A call past a limit, or an unusable limit (missing, malformed or `maxUint256`), throws with field `limits.<name>`: `CalldataAmountError` for amounts and for an unusable deadline, `CalldataCallError` for a late deadline, `CalldataFeeError` for the fee cap. The call then goes through every other check of this section.

`swap_fee` is the request's `{ bps, recipient }`, from 1 to 1,000 basis points. The swap must pay exactly that. The 0x fee is the one term read from the signed response: `verifyActionResponse` takes the `swap_provider` entry of `estimated_swap.fees`, requires the swap to pay that fee, within the rounding described above, and no other, and refuses an encoded rate above `max_zero_ex_fee_bps`. Its recipient is still not checked. `verifyCalldata` has no response to read, so it accepts no 0x fee with this form. `slippage_bps` and `tx_origin` may stay in the intent; they are not checked.

The morpho-ts registry ships a ZeroExLeverageBundlesV1 address on some chains; on a chain that ships none, these three intents throw `CalldataTargetError` with the default registry. To verify them there, first register the bundle address for your chain with `registerCustomAddresses`, using an address you have verified independently; a chain that already ships one rejects a different address with `RegistryValueAlreadyRegisteredError`. Never register an address taken from the response you are verifying, because the target check would then accept whatever contract that response names. Registration only helps on a chain where 0x deploys AllowanceHolder, that is where `isZeroExLeverageChain(chainId)` from `@morpho-org/morpho-ts` returns `true` after registering; elsewhere the intents still throw `CalldataTargetError`.

Prerequisites, in order before the main call: for a Lever, one approval to the bundle per pulled token, optionally preceded by a zero reset of the same token; then at most one Morpho `setAuthorization(bundle, true)` for a Lever that borrows, a Delever or a Close. A final `setAuthorization(bundle, false)` is accepted only when the sequence includes that matching grant. Approvals must equal the pull for a sequence with a final revoke or for a custom bundle. For the shipped bundle without a revoke, approvals may cover more than the pull (including unlimited entity approvals); calldata alone cannot distinguish plans using existing authorization from entity sequences. Value must be zero for Delever and Close.

### Authenticate an Actions API response

Pass `{ proof }` as the optional third argument to require a valid `Morpho-Action-Proof` header. Fetch the JWKS yourself from `/.well-known/morpho-actions-jwks.json` on your independently trusted Actions origin. The verifier never fetches keys. The expected issuer defaults to `https://api.morpho.org/v0/actions`; override it only for a different trusted environment.

Follow Morpho's [response verification guide](https://docs.morpho.org/api/actions/verify-responses/): send requests to your keyed origin without following redirects, cache its JWKS for at most 60 seconds, and refetch on an unknown `kid`. The wallet integration must check the action's `expires_at` separately from the proof expiry. `verifyCalldata` does not check signature-required continuations or typed-data contents: use `verifyActionResponse` for `signature_required` responses.

Retain the exact request body bytes as sent and the response body bytes after HTTP decompression, before parsing JSON. Do not reserialize either body. Pass the exact request path and content type, response status and content type, response `X-Request-Id`, and the current time in Unix seconds as `now`. The verifier does not read the clock. For example, given your original `intent`, sent `request`, received `response`, and `trustedJwks`:

```ts
const responseBytes = new Uint8Array(await response.arrayBuffer());
const { data } = JSON.parse(new TextDecoder().decode(responseBytes));
const verified = verifyCalldata(intent, data.calls, {
  proof: {
    header: response.headers.get("Morpho-Action-Proof") ?? "",
    jwks: trustedJwks,
    now: Math.floor(Date.now() / 1000),
    request, // { method, path, contentType, body: Uint8Array }
    response: {
      status: response.status,
      contentType: response.headers.get("Content-Type") ?? "",
      requestId: response.headers.get("X-Request-Id") ?? "",
      body: responseBytes,
    },
  },
});
```

Verification stays synchronous and throws `CalldataProofError` if the signature, freshness, exchange, or supplied calls do not match, or if the signed response is not prepared with a successful simulation and an approved decision. The signed response must include a `chain_id` matching the intent. A valid proof authenticates the bytes as attested by Morpho; it does not bind the host or prevent replay within the proof's short validity window. It does not establish transaction safety or current chain state. Proof mode still runs the static checks; use simulation and independent state-dependent bounds before signing.

### Verify an Actions API response

`verifyActionResponse` is the entry point for every signed action decision of the Actions API. HTTP errors carry no `Morpho-Action-Proof`, such as a `410` for a retired API version or a `422` asking to restart a continuation: handle them before verifying, as diagnostics, and never send anything to a wallet for them. Pass the intent built from what the user approved, the exact request and response bytes, the trusted JWKS and the current time. It authenticates the `Morpho-Action-Proof` for every decision, checks that the response answers your intent (`action`, `chain_id`, `account`), and for an approved response requires an unexpired `expires_at` and runs every call check. It returns the decision with the authenticated `data`, plus the decoded calls when the decision is `approved` and the checked typed data when it is `signature_required`. `unsimulated` and `rejected` decisions return neither. Any failure throws a typed error.

For a `signature_required` response it requires an unexpired `expires_at` and a nonempty `continuation` string, and checks every signature request before returning its typed data:

- **Permit** (EIP-2612): the domain's `chainId` is the intent's chain and its `verifyingContract` is the token or vault the action funds: the vault's `asset` for a vault deposit, the vault itself for a withdraw, `force_withdraw` (except of `all`, which never calls the exit bundle) or `redeem_in_kind`, and the loan or collateral token of `market_params` for a Blue supply, collateral supply, borrow (collateral) or repay. `owner` is the intent's account, `spender` is the registered bundle that pulls the funds (VaultBundlesV1, VaultExitBundlesV1 for exits, BlueBundlesV1), and `value` equals the intended assets. An asset-mode repay permit may also cover the referral fee, capped at `max_fee_bps`, and never above `max_repay_assets` when the intent sets it. A permit for a repay in shares or `all` must have a value of at most `max_repay_assets`; without that cap it throws `CalldataUnsupportedError`, as nothing in the intent bounds it. `max_repay_assets` is a nonzero decimal string below `maxUint256`: compute it from your own market state, such as the debt accrued to the action's deadline, plus the referral fee on it and a small margin, never from the response. Share permits may be unlimited, and cover at least the requested shares of an exact-shares withdrawal. A zero-value permit throws.
- **Authorization** (Morpho Blue): only for `blue.withdraw`, `withdraw_collateral`, `borrow`, `refinance`, and a `repay` that withdraws a positive `collateral_amount`, on the Blue contract of the intent's chain, from the intent's account to BlueBundlesV1, with `isAuthorized: true`.
- Every deadline is after `now` and at most the response's `expires_at` and the intent's `expires_at`, when set; an intent `expires_at` that is not a non-negative safe integer throws `CalldataCallError('expires_at')`. The typed data must have exactly the expected types and fields. An intent with `signature_mode: 'none'` refuses every `signature_required` response. At most one permit and one authorization; any other kind throws `CalldataUnsupportedError`.

A Blue permit needs `market_params` on the intent (the trusted parameters of `market`, whose id must equal `market`); without them the response throws `CalldataUnsupportedError` with field `market_params`.

```ts
import { verifyActionResponse } from "@morpho-org/calldata-verifier";

if (!response.headers.has("Morpho-Action-Proof")) {
  // An unsigned HTTP error (410, 422, ...): report or recover; no wallet action.
  throw new Error(`Actions API error ${response.status}`);
}
const result = verifyActionResponse({
  intent,
  request, // { method, path, contentType, body: Uint8Array } as sent
  response: {
    status: response.status,
    headers: response.headers, // Fetch Headers or a plain object
    body: new Uint8Array(await response.arrayBuffer()),
  },
  jwks: trustedJwks,
  now: Math.floor(Date.now() / 1000),
});
if (result.decision === "approved") {
  // Send result.calls in order; check `expires_at` again before each send.
} else if (result.decision === "signature_required") {
  // Sign each result.signatures[i].typedData with viem's signTypedData and send it back under its id.
}
```

The returned `data` is read only from the authenticated bytes and leaves out `calls` and `signatures`: send only the checked `calls` of the result to a wallet, and sign only the checked `signatures`. Fields that calldata and intent cannot prove, such as simulation results and resolved funding, are authenticated but not compared with your intent. `deprecation` is the signed sunset notice from the same bytes, or `null` on a current API version: warn with it instead of parsing the response.

The verifier proves who a permit or authorization grants, to whom, how much, and the deadline. The deadline only bounds when the signature can be submitted. A permit allowance stays in place until it is spent or revoked, and a Morpho Blue authorization stays in place after the action until it is revoked. The permit spender, the Blue contract and the authorization operator come from the morpho-ts registry, including addresses added with `registerCustomAddresses`: register only addresses you have verified independently, because they decide who receives a permit or an operator grant. It does not compare a permit domain's `name`, `version` or `salt` with the token, or any `nonce` with its live onchain value: it only checks that they are well formed. A wrong value there makes the signature fail onchain rather than grant more. Let simulation or the signer confirm these values.

`verifyCalldata` is deprecated in favor of `verifyActionResponse` and will be removed at the next major.

### Actions API version

This release requires ML-DSA-65 proofs. The matching key in the trusted JWKS must have `kty: "AKP"`, `alg: "ML-DSA-65"` and a `pub` containing the raw 1952-byte public key encoded as unpadded base64url. Refresh cached keys before upgrading. Keep using 0.11.0 for ES256 proofs on `2026-12-02`.

Each release verifies one Actions API version, exported as `ACTIONS_API_VERSION` (`2026-12-16`). Send the headers from `actionsRequestHeaders()` on every Actions API request: `Morpho-Actions-Version` selects that version, and `Morpho-Calldata-Verifier: ts/<package version>` tells Morpho which verifier release you run. The helper returns constants: it makes no network call and needs no API key.

```ts
import { actionsRequestHeaders, readActionsDeprecation, verifyCalldata } from "@morpho-org/calldata-verifier";

const path = `/v0/actions/vaults-v2/8453:${vault}/deposit`;
const requestBytes = new TextEncoder().encode(
  JSON.stringify({ account, amount: { unit: "assets", value: "1000000" }, funding: { type: "erc20" }, slippage_bps: 50 }),
);
const response = await fetch(`https://api.morpho.org${path}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-api-key": apiKey, ...actionsRequestHeaders() },
  body: requestBytes,
  redirect: "error",
});
if (response.status === 410) throw new Error("Actions API version retired: upgrade @morpho-org/calldata-verifier.");
if (!response.ok) throw new Error(`Actions API request failed with status ${response.status}.`);
const responseBytes = new Uint8Array(await response.arrayBuffer());
const body = JSON.parse(new TextDecoder().decode(responseBytes));
verifyCalldata(intent, body.data.calls, {
  proof: {
    header: response.headers.get("Morpho-Action-Proof") ?? "",
    jwks: trustedJwks,
    now: Math.floor(Date.now() / 1000),
    request: { method: "POST", path, contentType: "application/json", body: requestBytes },
    response: {
      status: response.status,
      contentType: response.headers.get("Content-Type") ?? "",
      requestId: response.headers.get("X-Request-Id") ?? "",
      body: responseBytes,
    },
  },
});

// Read the notice only from the bytes the proof just authenticated.
const notice = readActionsDeprecation(body);
if (notice) logger.warn(`Actions API ${notice.version} ends ${notice.sunset_at}`);
```

The proof signs the version it was served under as `api_version`. Proof mode throws `CalldataProofError` with field `proof.api_version` when that claim is missing or differs from `ACTIONS_API_VERSION`; the comparison is exact. To move to a newer API version, upgrade the verifier: the version is not configurable.

On a deprecated version, the response body carries a `deprecation` object covered by the proof. `readActionsDeprecation(body)` returns it (`version`, `replacement`, `sunset_at`, `min_verifier`) or `null` when the body has no well-formed notice. Use it to warn and plan the upgrade; it never blocks verification. After `sunset_at` the API answers the old version with `410`. `verifyActionResponse` returns the same notice as `deprecation`, so its callers don't call this helper.

Release policy: only a breaking release moves to a new API version (a breaking calldata or proof change). From 1.0.0 that is a major release; while the package is 0.x, it is a minor release, and 0.11.0 is the first release that requires `2026-12-02`, rejecting proofs signed `v1` or without a version. Other releases add actions, chains or optional fields, or fix bugs, under the same version. Check the changelog before upgrading a 0.x minor.

### Midnight BlueFallbackRolling

`midnight.set_blue_fallback_rolling` and `midnight.roll` verify the two BlueFallbackRolling calls morpho-sdk builds with `midnightBlueFallbackRollingSetConfig` and `midnightBlueFallbackRollingRoll`. Both intents pass the Midnight market ID as `market`, the trusted Morpho Blue market ID as `blue_market`, and the configuration as `config` (`start`, `end`, `incentive_at_start`, `incentive_at_end` and `min_rollable_assets`, each a decimal string: Unix seconds for the window, WAD for the incentives, loan-token base units for the minimum). BlueFallbackRolling identifies a configuration by the hash of these values, so every encoded value must equal the request exactly; a mismatched or malformed value throws `CalldataAmountError` with field `config.<name>`. Every call carries zero native value, and a chain without BlueFallbackRolling throws `CalldataChainError`.

- `midnight.set_blue_fallback_rolling` also passes `enabled`. With `enabled: true`, the calls may first include Midnight `setIsAuthorized(blueFallbackRolling, true, account)` and then Morpho Blue `setAuthorization(blueFallbackRolling, true)`, each at most once and in that order; any other operator, owner, revocation or function is rejected. Then exactly one `setConfig` for `account` on `market` and `blue_market`, with `enabled` as requested. With `enabled: false`, the only call is that `setConfig`; it does not revoke the authorizations. Beyond the exact match, the verifier only rejects values `setConfig` itself reverts on (`start >= end`, a decreasing incentive or an incentive above 100%): it imposes no incentive cap or minimum, so check that the `config` you approve pays callers what you intend.
- `midnight.roll` passes the borrower as `user` and the Midnight debt to roll as `assets`, a decimal string. The only call is one `roll` whose Midnight market hashes to `market` on the intended chain and Midnight deployment, whose Blue market params hash to `blue_market`, and whose `user`, configuration and `assets` equal the request. Anyone may send a roll and the caller earns the configured incentive, so `account` is only the sender and is not compared with `user`.

For a manual self-roll, pass the whole exchange to `verifyActionResponse` with this intent, and send only the calls it returns:

```ts
const intent = {
  action: "midnight.roll_to_blue",
  chain_id: chainId,
  account,
  market: midnightMarketId,
  blue_market: blueMarketId,
  assets: debt.toString(),
  start: windowStart.toString(),
  max_fee_bps: 0,
} as const satisfies CalldataIntent;
const result = verifyActionResponse({ intent, request, response, jwks: trustedJwks, now });
if (result.decision === "approved") {
  // Send result.calls in order; check result.data.expires_at again before each send.
}
```

Use the reviewed full debt in loan-token base units for `assets` (positive) and Unix seconds for `start`. The optional Midnight and Blue authorizations follow the enabling order above. Exactly one enabling `setConfig` and one `roll` must follow, both for `account` and the requested markets. Both calls must use the same window from `start` to `start + 900`, zero incentives and the maximum uint256 minimum roll size. The verifier derives these terms. Check current debt, prior authorizations, timing and execution against chain state separately.

### Midnight offers

- For takes, pass `group` from the original path and `market_id` from the request. Group IDs are scoped to a maker: without `maker`, the group alone does not identify the offer, and the verifier only checks that all fills use one maker. Takes without a caller-known market ID or with a reduce-only maker fill throw `CalldataUnsupportedError`. Use an explicit amount guard to enforce a minimum or maximum on the other side of the trade.
- Funding withdrawals must pay `account` from the original `funding_address` and `funding_market`. The request has no amount: the verifier checks for a positive share withdrawal, not that it empties the position.
- `midnight.make_lend`, `make_borrow`, `make_repay` and `make_withdraw` must call `MidnightBundlesV2.midnightBundlesV2CancelAndMake` with the chain's `priceRatifierV1` or `rateRatifierV1` for `offers.type`, no delegated root signature, no cancellations, a nonzero deadline, and no Blue parking unless `make_lend` is funded from a variable-rate market. The verifier decompresses the published payload, rebuilds the offer tree from it, and requires its root to equal the activated root, so the payload is exactly the set of offers the call activates. A payload with an attribution suffix is rejected. Decoding stops at the number of request entries, so a payload with extra offers is rejected before its items are ABI-decoded.
- Each published offer must match the request entry at the same index: `account` as maker, the entry's `market_id` on the intended chain and Midnight deployment, `starts_at` and `expires_at`, the entry's `tick` when given, and for rate offers a ratified rate equal to `rate_wad`. On rate offers only `rate_wad` is binding: the root commits to the rate, not the tick, so a request `tick` is only compared with the published payload. Use price offers when the exact tick matters. Lend and repay offers buy; borrow and withdraw offers sell and pay `account`. Lend and borrow cap `maxAssets` at `amount`, except variable-rate funded lend, whose offers carry an unbounded `maxAssets` (`2^128 - 1`) because the parked Blue position bounds what the callback can fund; repay and withdraw are reduce-only and cap `maxUnits` at `amount`. Offers carry no taker restriction or continuous-fee cap and, except on variable-rate funded lend, no callback, and share the group derived from their leaves.
- Lend and repay may include an approval of the offers' loan token to Midnight, at least `amount` for lend. `make_borrow` with `collateral_supplies` must supply exactly that collateral on the offers' market, with native value up to the wrapped-native collateral amount and `funding.max_native_assets`; without it, the call must encode no collateral and no value.
- `make_lend` with `funding_source.type: "variable_rate_market"` must park exactly `amount` on the Blue market whose id is `funding_source.market_id` and whose loan token is the offers' loan token. Every offer must name the maker's `BlueBuyCallback` (the CREATE2 address the chain's `midnightBlueBuyCallbackFactory` derives for `account` and the calldata salt) with `abi.encode(blueMarket)` as callback data. The verifier does not constrain which of the account's callbacks is used. Under the [drained Blue callback reuse exception](../../docs/EXCEPTIONS.md#drained-blue-callback-reuse-in-midnight-lend-publications), signers must require the verified publication to pass EVM simulation with the [`midnightSupplyBlueMakeLend` limit](../evm-simulation/README.md) using the same maker, Blue market, and calldata salt. The limit requires zero supply shares before the bundle but cannot detect a drained callback that still backs live offers. Before signing, do not rely on the API to choose a fresh salt: check that the calldata uses a salt you generated or allowlisted for this publication, or confirm that no live offers reference the callback. The loan-token approval names `MidnightBundlesV2`, not Midnight, and covers at least `amount`: the bundle wraps the native value for the maker and still pulls the full parked amount. Native value is accepted only on a wrapped-native loan token, up to `amount` and `funding.max_native_assets`. Whether the Blue market exists is left to EVM simulation. Any other `funding_source.type` throws `CalldataUnsupportedError`.
