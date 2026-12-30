# @morpho-org/wdk-protocol-lending-morpho-evm

## 4.8.0

### Minor Changes

- Refuse a Morpho Blue withdrawal or borrow the market cannot pay before anything is signed, with `InsufficientBlueLiquidityError`. It used to build a transaction that reverted onchain with `insufficient liquidity`.

  - `client.morpho.blue(...)`: `withdraw` (by assets or by shares), `borrow` and `supplyCollateralBorrow`.
  - TransactionPlan: `prepareBlueWithdraw`, `prepareBlueBorrow`, `prepareBlueSupplyCollateralBorrow`, and `planTransactionPlanIntent` for the same three intents.
  - `wdk-protocol-lending-morpho-evm`: `borrow`, `quoteBorrow` and `getBorrowRequirements`. The package now exports the error class.
  - `evm-simulation`: `toTransactionPlanIntentLimits(intent)` and `toSimulationLimits({ intent })` throw `SimulationValidationError` for such an intent, and `simulateTransactionPlan` reports it in `failures` before any RPC request, with `InsufficientBlueLiquidityError` as the `cause`. This includes a plan that an older `morpho-sdk` prepared.

  The limit is the liquidity of the market in the position snapshot you pass, plus the assets of the reallocations in the same request. An amount equal to the limit is accepted, and one base unit more is refused. A withdrawal by shares is checked on the assets those shares are worth in the snapshot, rounded down. The calldata of accepted requests is unchanged.

  The check reads only that snapshot:

  - An old snapshot can be wrong both ways: the SDK can refuse an amount the market could now pay, or accept one it no longer can. After a refusal, fetch the position again and rebuild. Blue still enforces liquidity when the transaction executes.
  - Liquidity that an earlier call of the same batch adds, such as a supply or a repayment, isn't seen. If your app does this, pass a snapshot that already includes it, but not the reallocations you pass with the request, which the SDK adds itself.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.18.0
  - @morpho-org/blue-sdk-viem@7.11.0

## 4.7.5

### Patch Changes

- With signatures enabled, request an approval instead of rejecting with `MalformedTokenMetadataError` when the token funding an operation returns malformed metadata, such as stETH, whose `eip712Domain()` does not follow EIP-5267. This covers `getBundlesTokenRequirements`, the `getRequirements()` of vault and Blue operations, TransactionPlan preparers and the `wdk-protocol-lending-morpho-evm` requirement methods. The SDK still never requests a permit for such a token, and `fetchToken` and `encodeErc20Permit` still throw `MalformedTokenMetadataError`.
- Updated dependencies
  - @morpho-org/blue-sdk@8.9.1
  - @morpho-org/morpho-sdk@10.17.0

## 4.7.4

### Patch Changes

- Report deposit and withdraw capacity for Vault V2 fee wrappers, whose `MorphoVaultV1Adapter` wraps another Vault V2.

  - `blue-sdk`: `AccrualVaultV2MorphoVaultV1Adapter` takes an optional fourth constructor argument and exposes it as `accrualVaultV2`, the wrapped Vault V2's capacity state. When it is set, the adapter's `maxDeposit` and `maxWithdraw` delegate to that vault (its idle assets, liquidity adapter and allocation caps) instead of returning zero, and `accrueInterest` accrues it to the requested timestamp. Until the adapter is accrued, withdraw capacity values the shares at the onchain redeemable value in `underlyingVaultV2Assets`; after `accrueInterest`, at the projected wrapped vault. Valuation still uses `underlyingVaultV2Assets`. Without it, capacity stays zero as before.
  - `blue-sdk-viem`: `fetchAccrualVaultV2` reads the Vault V2 wrapped by the liquidity adapter at the same block, in both the deployless and the direct-read paths, so `AccrualVaultV2.maxDeposit` and `maxWithdraw` reflect the wrapped vault's capacity. It reads one level only. A wrapped vault whose read reverts, with an unsupported adapter, with a legacy `MorphoMarketV1Adapter` liquidity adapter, or with a send or receive gate that blocks or reverts for the wrapper's adapter, keeps the earlier zero capacity instead of failing the read, and so does a `pending` read. `safe`, `finalized` and `earliest` tags are now resolved to one block number on the direct-read path and for fee wrappers. Requires the matching `blue-sdk` release to take effect.
  - `morpho-sdk`, `evm-simulation`, `calldata-verifier` and `wdk-protocol-lending-morpho-evm`: depend on the updated `blue-sdk` and `blue-sdk-viem`, so `vaultV2().getData()` and the other Vault V2 reads report fee wrapper capacity.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.12.0
  - @morpho-org/blue-sdk@8.8.0
  - @morpho-org/blue-sdk-viem@7.10.0

## 4.7.3

### Patch Changes

- Add a deprecation notice to the `@morpho-org/wdk-protocol-lending-morpho-evm` README. Source removal is planned no earlier than **2027-01-11** (at least one month after the npm deprecation notice covers all published versions).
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
  - @morpho-org/blue-sdk@8.7.0
  - @morpho-org/blue-sdk-viem@7.9.0

## 4.7.2

### Patch Changes

- Align the 0x leverage bundle fork bytecode with the build prepared for deployment. The SDK ABI retains its published parameter names and function selectors so existing simulation releases can decode leverage calls.

  Update the Midnight adapter factory fixture's source pin. The factory bytecode and `Sell` event topic are unchanged, and decoded logs still expose `shortfall`. No chain addresses are added or changed.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.9.0

## 4.7.1

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base Midnight address is unchanged. Fork fixtures install a test factory; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.7.0
  - @morpho-org/blue-sdk-viem@7.8.0
  - @morpho-org/blue-sdk@8.6.0

## 4.7.1-next.3

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.7.0-next.0
  - @morpho-org/blue-sdk-viem@7.8.0-next.1
  - @morpho-org/blue-sdk@8.6.0-next.1

## 4.7.1-next.2

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.2
  - @morpho-org/blue-sdk-viem@7.8.0-next.0
  - @morpho-org/blue-sdk@8.6.0-next.0

## 4.7.1-next.1

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.0
  - @morpho-org/blue-sdk-viem@7.7.0-next.1
  - @morpho-org/blue-sdk@8.5.0-next.2

## 4.7.1-next.0

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.5.0-next.0
  - @morpho-org/blue-sdk-viem@7.7.0-next.0
  - @morpho-org/blue-sdk@8.5.0-next.1

## 4.7.0

### Minor Changes

- Require explicit consent to positive Vault V2 reallocation penalties on Blue borrow, collateral-supply-and-borrow, loan-asset withdrawal, and refinance actions, including their TransactionPlan preparers and stored-plan builders. These actions now reject penalties above `maxPenalty`, which defaults to zero only when omitted and accepts bigint WAD-scaled values from zero through WAD. Planning and fresh-action preparation/building share runtime type and range validation; non-bigint bounds throw `InvalidBigIntInputError`, including through WDK borrow options. `parseTransactionPlan` rejects serialized `maxPenalty` values that fail the uint256 schema with `InvalidTransactionPlanError`. In-memory plans passed directly to `buildTransaction` or `buildTransactions` use the shared validator: non-bigint bounds throw `InvalidBigIntInputError`, negative bounds throw `NegativeInputError`, and bounds above WAD throw `InputExceedsMaxError`. A parsed uint256 bound above WAD also throws `InputExceedsMaxError` when built. Pass the same explicit `maxPenalty` used to plan paid reallocations when building the action. TransactionPlans preserve this bound through serialization and rebuilding. WDK borrow options also forward this bound. Format-2 TransactionPlans saved by an earlier release do not carry `maxPenalty`, so a saved plan with a positive-penalty reallocation now throws `InputExceedsMaxError` from `buildTransaction`; re-prepare such plans, or rebuild them with an explicit `maxPenalty` from a trusted source.

### Patch Changes

- Accrue BlueBundlesV1 position-health checks through realistic finite action deadlines instead of a fixed two-hour horizon, consistently across entity builders and TransactionPlan preparers. Deadlines more than 365 days beyond the current time or market snapshot are treated as unlimited sentinels and retain the legacy two-hour projection, avoiding interest-accrual overflow for maxUint256-style callers. Borrow, collateral withdrawal, and refinance checks retain the LLTV buffer and never accrue backwards. Repay-only calls do not use the withdrawal-health projection, and debt-free withdrawals skip market-interest projection while retaining collateral-amount validation. Share-repay funding keeps its existing two-hour deadline limit. Long finite deadlines can make health quotes for borrows, collateral withdrawals with debt, and refinances throw `TotalOverflow` on markets near the uint128 limit before any transaction is built; a shorter deadline avoids this overflow.
- Reject vault deposit and V1-to-V2 migration deadlines more than seven days after the reference time with `InputExceedsMaxError`, including TransactionPlan preparation. A reference time `now` that is not a bigint is rejected with `InvalidBigIntInputError` before the window is computed. Export `VAULT_DEPOSIT_MAX_DEADLINE_SECONDS` from the package root and `/constants` so callers can select a supported expiry. This bounds the forward accrual used for maximum share-price protection; the default two-hour expiry is unchanged.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.2.0
  - @morpho-org/blue-sdk-viem@7.6.0

## 4.6.2-next.0

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.1.0-next.0
  - @morpho-org/blue-sdk-viem@7.6.0-next.2
  - @morpho-org/blue-sdk@8.5.0-next.0

## 4.6.1

### Patch Changes

- Reject withdrawals and repayments that burn more shares than the market holds instead of returning negative share totals.

  Withdrawals above the market's total supply, including through `AccrualPosition.withdraw`, now throw `NegativeValueError` instead of `BlueErrors.InsufficientLiquidity`. Position withdrawals and repayments that burn more than the market's total shares now throw `NegativeValueError` instead of `BlueErrors.InsufficientPosition`.

- Reject supplies and borrows that would push market asset or share totals past uint128 with `BlueErrors.TotalOverflow`, matching Morpho's onchain limits. Reduce the operation amount when this error occurs.
- `client.morpho.midnight(chainId).cancelOffers` now cancels offer groups with a direct call to Midnight instead of MidnightBundlesV2, so a wallet policy can approve a cancellation by method name. One group builds a bare `Midnight.setConsumed(group, maxUint128, accountAddress)`; two or more groups build one `Midnight.multicall` of those calls, which cancels every group or none. Only the single-group transaction is matchable by a `setConsumed` method-name policy, so cancel one group per transaction in MPC wallet flows.

  Breaking migration: `cancelOffers` takes `{ accountAddress, groups }`. `cancellations`, `maxConsumed` and `deadline` are removed, and `getRequirements()` always resolves to an empty list: the Midnight authorization of MidnightBundlesV2 is no longer needed to cancel. Cancellation is always full. The transaction's action is `{ type: "midnightCancelOffers", args: { groups, onBehalf } }` and its target is Midnight, on every chain with a Midnight deployment.

  ```ts
  // Before
  midnight.cancelOffers({
    accountAddress: maker,
    cancellations: [{ group, maxConsumed: maxUint128 }],
    deadline,
  });

  // After
  midnight.cancelOffers({ accountAddress: maker, groups: [group] });
  ```

  The maker or an operator it authorized on Midnight can send the transaction. A transaction sent from any other account now reverts instead of cancelling the sender's own groups. See `MIGRATION-v9-to-v10.md`.

  Add the pure `midnightCancelOffers` action and the `MidnightCancelOffersParams` and `MidnightCancelOffersAction` types. `midnightCancelAndMake` and the maker flows are unchanged and still cancel replaced groups inside the MidnightBundlesV2 call.

  Maintained dependents are updated for the new `morpho-sdk` major.

- Add `prepareVaultV1Redeem` for serializable exact-share redemption plans with required `shareToken: Token`, direct unlimited share approvals or ERC-2612 permits selected by `supportSignature`, without Permit2. No accrual snapshot is required, and the stored vault remains the token address. Omit the ineffective `deployless` option. Reuse the existing VaultBundlesV1 redemption encoder and preserve the lazy handle API. Expose the missing dependency `kind` on `IncompleteTransactionPlanError`.

  New plans use stored format 2.
  V1 and V2 redemptions share preparation and validation. They and ordinary withdrawals share
  concurrent authorization reads, with chain validation before allowance/nonce reads.
  The shared share-spending helper takes `shareToken: Token`. Stable entity flows are unchanged.

- Reject interest accrual that would push market asset or supply share totals past uint128 with `BlueErrors.TotalOverflow`, matching Morpho's onchain limits. Accrual at or before the market snapshot remains unchanged.
- Add `prepareVaultV2ForceWithdraw` to prepare serializable forced-exit transaction plans with direct unlimited vault-share approvals or ERC-2612 permits, without Permit2. Preserve VaultExitBundlesV1 routing and snapshot-derived share-price protection.

  The preparer and stored inputs use penalty-inclusive `assets`. Optional `slippageTolerance`
  derives the stored `minSharePriceE27` bound through shared pure helpers, using the entity's default when omitted.
  Share approval inputs use `shares`. New plans use stored format 2.
  Pass the caller-fetched `vault: AccrualVaultV2` snapshot once; the stored vault remains its address.
  The preparer has no `deployless` option because its requirement reads do not use deployless calls.

- Updated dependencies
  - @morpho-org/blue-sdk@8.4.0
  - @morpho-org/morpho-sdk@10.0.0
  - @morpho-org/blue-sdk-viem@7.5.1

## 4.6.1-next.1

### Patch Changes

- `client.morpho.midnight(chainId).cancelOffers` now cancels offer groups with a direct call to Midnight instead of MidnightBundlesV2, so a wallet policy can approve a cancellation by method name. One group builds a bare `Midnight.setConsumed(group, maxUint128, accountAddress)`; two or more groups build one `Midnight.multicall` of those calls, which cancels every group or none. Only the single-group transaction is matchable by a `setConsumed` method-name policy, so cancel one group per transaction in MPC wallet flows.

  Breaking migration: `cancelOffers` takes `{ accountAddress, groups }`. `cancellations`, `maxConsumed` and `deadline` are removed, and `getRequirements()` always resolves to an empty list: the Midnight authorization of MidnightBundlesV2 is no longer needed to cancel. Cancellation is always full. The transaction's action is `{ type: "midnightCancelOffers", args: { groups, onBehalf } }` and its target is Midnight, on every chain with a Midnight deployment.

  ```ts
  // Before
  midnight.cancelOffers({
    accountAddress: maker,
    cancellations: [{ group, maxConsumed: maxUint128 }],
    deadline,
  });

  // After
  midnight.cancelOffers({ accountAddress: maker, groups: [group] });
  ```

  The maker or an operator it authorized on Midnight can send the transaction. A transaction sent from any other account now reverts instead of cancelling the sender's own groups. See `MIGRATION-v9-to-v10.md`.

  Add the pure `midnightCancelOffers` action and the `MidnightCancelOffersParams` and `MidnightCancelOffersAction` types. `midnightCancelAndMake` and the maker flows are unchanged and still cancel replaced groups inside the MidnightBundlesV2 call.

  In `evm-simulation`, `toSimulationLimits` rejects a `midnightCancelOffers` action with `UnsupportedLimitActionError`, as it does for a cancel-only bundle: a cancellation moves no value, so pass `limits: "none"` to simulate it. Maintained dependents are updated for the new `morpho-sdk` major.

- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.6.0-next.1
  - @morpho-org/morpho-sdk@10.0.0-next.0
  - @morpho-org/blue-sdk@8.4.0-next.1

## 4.6.1-next.0

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.6.0-next.0
  - @morpho-org/morpho-sdk@9.9.0-next.0
  - @morpho-org/blue-sdk@8.4.0-next.0

## 4.6.0

### Minor Changes

- Export the installed package version as a browser-safe `version` constant from the package root.

  If you `export *` from more than one Morpho package, their `version` exports conflict. Pick one with an explicit `export { version } from "@morpho-org/wdk-protocol-lending-morpho-evm"`, which takes precedence over the wildcards, and alias any others, for example `export { version as wdkProtocolLendingMorphoEvmVersion } from "@morpho-org/wdk-protocol-lending-morpho-evm"`.

### Patch Changes

- Cap deployless token metadata staticcalls at 60,000 gas for ERC20 fields and 100,000 gas for EIP-5267. Isolate direct reads from shared multicall batches with a separate 2,000,000 gas allowance that accommodates intrinsic gas and L2 overhead, so gas-exhausting tokens cannot fail unrelated reads. Direct-read error classification is unchanged, including propagation of out-of-gas errors. Deployless stipend exhaustion now degrades optional name, symbol, and EIP-5267 domain fields to undefined.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.5.0
  - @morpho-org/morpho-sdk@9.8.0
  - @morpho-org/blue-sdk@8.3.0

## 4.5.3

### Patch Changes

- Add experimental, static, serializable `TransactionPlan` preparation for Vault V2 deposits and withdrawals alongside the existing entity handles. The public TransactionPlan APIs, types and dedicated errors ship with `@experimental` tags during beta; breaking changes may ship in minor releases. Existing entity flows remain the recommended stable path during the shadow-mode rollout. Preparers take a plain viem client and a caller-fetched `vaultData` snapshot, resolve their remaining reads, and return self-contained actions and permit requests. The SDK never signs. `supportSignature` defaults to false; insufficient allowance requires a direct approval or, when enabled and supported, an ERC-2612 permit. TransactionPlan has no Permit2 route; entity flows retain their behavior and Permit2 support.

  `applySignatures(plan, signatures)` synchronously verifies every supplied signature before attaching it, with no client or RPC. It validates all requests against their referencing actions, rejects unknown and duplicate input IDs with `TransactionPlanSignatureMismatchError` (`field: "reference"` or `"duplicate"`), and uses the bundle builders' `normalizeBundlesSignature` parser. Compact 64-byte and serialized 65-byte ECDSA signatures are accepted and stored in serialized form; unsupported encodings throw `BundlesPermitMismatchError`. Local secp256k1 recovery verifies the EIP-712 typed-data hash and owner; high-s signatures, recovery failures and wrong signers throw `InvalidSignatureError`. The EIP-712 domain binds the signature to the action chain. Empty input validates requests and returns the original plan; omitted IDs retain their signatures. The direct `@noble/curves` dependency enables synchronous recovery and reuses viem's version. Contract wallets should use `supportSignature: false` for direct approvals because deployed bundles consume ECDSA `v/r/s`, not arbitrary ERC-1271 or ERC-6492 signatures.

  Only deposit parameters accept `slippageTolerance`, which controls the on-chain maximum share price. Withdrawal plans use `DEFAULT_SLIPPAGE_TOLERANCE` internally for their share-allowance quote and expose no slippage input, since withdrawal calldata enforces no share-price or maximum-shares bound. Insufficient share allowance results in unlimited (`maxUint256`) direct approvals or ERC-2612 share permits. Stored version-1 finite share permits covering the required minimum remain buildable without changing their signed value. Deposit asset permits sign the exact pull amount.

  Pending signature selection and signature attachment reject a permit deadline that differs from any referencing action's deadline before signing, with `TransactionPlanSignatureMismatchError` (`field: "args.deadline"`). Parsing applies the same check and reports `InvalidTransactionPlanError` at the request's `args.deadline` path. Builders retain their `BundlesPermitMismatchError` (`field: "deadline"`) check for this mismatch.

  Plan-interpreting helpers reject unsupported versions with `UnsupportedTransactionPlanVersionError` and unknown action types with `UnsupportedTransactionPlanActionError` before inspecting requests or signature updates, including empty inputs and prototype-property action names. Builders run action-layer validators, including registered approval-spender, amount, share-price, deadline and referral-fee checks. `buildTransaction(plan, step)` and `buildTransactions(plan)` return frozen SDK transactions (`{ to, data, value, action }`), without step IDs or kinds, and append optional `calldataOrigin` bytes.

  `parseTransactionPlan` revives bigints and validates supported versions/actions, field shapes and uint256 ranges, unique IDs, references, action chain/account agreement and permit/action consistency, including already-signed requests. Extra keys remain allowed. Malformed JSON, fields or consistency violations throw the exported `InvalidTransactionPlanError`, exposing the first failure's JSON `path` and `reason`; unsupported versions and action types keep their existing typed errors. Serialization remains unchecked. Parsing is pure: expiry, live state, signature ownership and action-layer business constraints are not checked. It does not prove authenticity or intent; tampered-but-well-formed, internally consistent plans pass, so stored plans must still be protected. Builders do not reverify restored signatures. Missing signatures throw `IncompleteTransactionPlanError`; request consistency mismatches throw `TransactionPlanSignatureMismatchError`, while builders retain the separate permit/action deadline check described above. Preparation rejects malformed inputs before RPC reads, including zero accounts, invalid calldata origins and unsafe integer expiry or fee values. Update maintained direct runtime dependents to resolve the new SDK version; the deprecated liquidity SDK retains its v5 peer range.

- Updated dependencies
  - @morpho-org/blue-sdk@8.2.3
  - @morpho-org/morpho-sdk@9.7.0

## 4.5.2

### Patch Changes

- Correct withdrawable collateral rounding to return the maximum amount that preserves position health under Morpho's onchain check, preventing withdrawals that would revert because too little collateral remains.
- Include projected lost assets in newly constructed MetaMorpho v1.1 accrual vault totals, so asset and share conversions account for losses before interest accrual is requested. Preserve loss accounting during subsequent accrual without counting losses twice.

  For freshly constructed v1.1 vaults with losses, allocation proportions and APY now use the loss-inclusive total, as accrued vaults already did. Allocation proportions can sum to less than 100%, and the weighted yield rate reflects the ratio of real assets to total assets. Exact onchain parity requires underlying markets accrued to the current timestamp; share conversions also require pending vault fees to be accrued.

- Updated dependencies
  - @morpho-org/blue-sdk@8.2.2
  - @morpho-org/morpho-sdk@9.6.0

## 4.5.1

### Patch Changes

- Return independent nested EIP-712 type schemas for Morpho authorization, ERC-2612 permits, Permit2 allowances, and Permit2 signature transfers. ERC-2612 permit domains are also copied from fetched token metadata. Modifying one signing payload no longer changes the domains, schemas, or signing hashes produced by later calls. These copies do not require a runtime `structuredClone` global.
- Permit2 allowance and signature-transfer typed-data helpers now throw `UnknownAddressError` when a supported chain has no registered Permit2 contract, instead of returning a signable payload without a verifying contract. Unsupported chains continue to throw `UnsupportedChainIdError`. Use another approval path when Permit2 is unavailable.
- Reject empty ABI output names in `restructure` and `readContractRestructured` with `UnnamedAbiOutputsError`, just like missing names. This prevents tuple values from being silently overwritten under an empty object key. Name every ABI output or read the tuple positionally instead.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.4.0
  - @morpho-org/morpho-sdk@9.5.1

## 4.5.1-next.0

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.4.0-next.0
  - @morpho-org/morpho-sdk@9.6.0-next.0
  - @morpho-org/blue-sdk@8.3.0-next.0

## 4.5.0

### Minor Changes

- Stop requesting Permit2 funding: reuse sufficient bundles allowances first; otherwise `supportSignature: true` attempts ERC-2612 permits with a matching on-chain domain separator by default, while unsupported tokens or domains and `useSimplePermit: false` use direct ERC-20 approvals to the bundles contract.

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk@8.2.1
  - @morpho-org/morpho-sdk@9.5.0

## 4.4.0

### Minor Changes

- Validation failures now expose named error classes: InvalidAmountTypeError, UnsafeAmountError, InvalidAddressError, InvalidProtocolOptionError, MissingMorphoTargetError, ReadOnlyAccountError, MarketTokenMismatchError, and InsufficientTokenBalanceError. Integrators can match these failures with instanceof instead of parsing messages. Existing adapter errors now also set their name property.

  Owner and collateral-recipient mismatches use AddressMismatchError; nonpositive amounts use NonPositiveInputError. These reused SDK errors use their standard messages. Other validation messages are unchanged, and every error remains instanceof Error.

### Patch Changes

- Round constant wrapped-token exact-amount-out conversions up so callers receive at least their requested token amount.
- Match liquidation-price calculations to Morpho Blue's two-step health-check rounding so returned thresholds remain exact at integer boundaries.
- Keep caller-provided market inputs unchanged when calculating liquidation, withdrawable collateral, and loan-to-value values. These helpers now accept frozen inputs without throwing when normalizing numeric strings.
- Account for debt-share rounding when calculating the maximum assets that can be borrowed while keeping a Morpho Blue position healthy.
- Realize Vault V2 adapter losses during zero-elapsed accrual, matching the onchain `accrueInterestView` behavior.
- Mark blue-sdk and morpho-ts modules as side-effect-free so bundlers can omit unused modules while preserving initialization of imported utilities and registries.
- Updated dependencies
  - @morpho-org/blue-sdk@8.2.0
  - @morpho-org/morpho-sdk@9.4.0
  - @morpho-org/blue-sdk-viem@7.3.0

## 4.3.0

### Minor Changes

- Deposit, migration, protected Blue supply and Midnight parking-supply builders no longer reject targets without a sufficient dead deposit; the validators, thresholds and error classes stay exported so integrators can run the check themselves; `supplyBlueMakeLend` throws `EmptyBlueParkingMarketError` again on an empty parking market.

  If you moved empty-parking-market handling to `InsufficientDeadSharesError` for 9.2.0, catch `EmptyBlueParkingMarketError` again.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@9.3.0

## 4.2.1-next.0

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.3.0-next.0
  - @morpho-org/morpho-sdk@9.3.0-next.0
  - @morpho-org/blue-sdk@8.2.0-next.0

## 4.2.0

### Minor Changes

- Rejects snapshot-taking supply and deposit flows into targets without a sufficient dead deposit, to protect against share-price inflation in nearly empty markets and vaults.

  - Blue `supply` adds a protected overload taking `marketData` (fetch it with `getMarketData()`); it throws `MarketIdMismatchError` when the snapshot belongs to another market. The snapshot-free overload is deprecated but keeps working without dead-deposit protection for one minor; removal requires the next major.
  - Blue `supply` with `marketData`, Vault V1 and V2 `deposit`, Vault V1 `migrateToV2` (target vault) and Midnight `supplyBlueMakeLend` (parking market) throw `InsufficientDeadSharesError` when the target, or a market or Vault V1 it can allocate to, fails the rule, and `MissingDeadSharesDataError` when the snapshot lacks dead-share data. Hand-built or API-sourced snapshots now fail closed; fetch them with `@morpho-org/blue-sdk-viem`.
  - `supplyBlueMakeLend` no longer throws `EmptyBlueParkingMarketError`; the class stays exported and is deprecated.
  - Adds the pure validators `validateBlueMarketDeadShares`, `validateVaultV1DeadShares` and `validateVaultV2DeadShares`, and the thresholds `MIN_DEAD_SHARES` (1e9) and `MIN_VAULT_V2_DEAD_ASSETS` (1e6).
  - `@morpho-org/wdk-protocol-lending-morpho-evm` re-exports `InsufficientDeadSharesError` and `MissingDeadSharesDataError`, which `supply` now throws.

- Revalidate the wallet chain before ERC-4337 UserOperation signing and again before bundler submission. Chain switches during WDK's build or signing now abort with `ChainIdMismatchError` instead of submitting the prepared operation. Fail closed with WDK's `UnsupportedOperationError` if its signing hook is unavailable, and re-export that error for integrators to handle.

### Patch Changes

- Morpho WDK protocol no longer caches viem/Morpho clients or market params across calls; each operation builds clients for the current account and chain and resolves market params fresh.
- Updated dependencies
  - @morpho-org/morpho-sdk@9.2.0
  - @morpho-org/blue-sdk-viem@7.2.0
  - @morpho-org/blue-sdk@8.1.0

## 4.1.0

### Minor Changes

- Reject ERC-4337 token-paymaster operations whose fee-token approval targets a spender other than the configured `paymasterAddress`. Write methods now throw the new `PaymasterApprovalSpenderMismatchError` before signing. If the installed WDK or AbstractionKit no longer exposes the hooks this check relies on, token-paymaster writes throw `PaymasterApprovalGuardUnavailableError` instead of skipping it.

  WDK checked only the paymaster in the final paymaster response, while the approval spender came from the earlier paymaster quote, so a quote naming another address could still receive the Safe's fee-token allowance.

- On Optimism and Base, EOA submissions whose execution, L1 data, and operator fees exceed `transactionMaxFee` throw the re-exported `MaximumFeeExceededError`. Invalid `transactionMaxFee` configuration is rejected with `InvalidTransactionMaxFeeError`.

### Patch Changes

- Concurrent EOA writes from the same account are now sent one at a time so each gets its own nonce instead of reusing the pending one.
- `fetchAccrualVaultV2` now pins its sequential fallback reads (`deployless: false`, or after an eligible deployless failure) to one block when no `blockNumber` and no non-`"latest"` `blockTag` is passed, so the returned `AccrualVaultV2` is block-consistent. This costs one extra `eth_blockNumber` call on that path; the default deployless read is unchanged.

  `MorphoVaultV2.getData` with `supportDeployless: false` gets the same block-consistent snapshot, so `forceWithdraw` derives its `minSharePriceE27` from one block.

  WDK Vault V2 flows with `supportDeployless: false` get the same block-consistent snapshot.

- Updated dependencies
  - @morpho-org/morpho-sdk@9.1.0
  - @morpho-org/blue-sdk-viem@7.1.0
  - @morpho-org/blue-sdk@8.0.2

## 4.0.0

### Major Changes

- Classic ERC-20 and vault-share approvals now request `maxUint256`, subject to the existing
  token-specific caps and zero-reset behavior; vault-share permits are also unlimited. Larger existing
  vault-share allowances are reused. ERC-2612 token permits remain exact because the bundle's `permit`
  call uses the pull amount; Permit2 SignatureTransfer remains exact because the bundle derives both
  the permitted and requested amounts from that same pull amount. The `approvalAmount` option and
  `ApprovalAmountLessThanSpendAmountError` are removed; migrate callers by dropping the option and
  error handling. See `MIGRATION-v8-to-v9.md` for the removed API and migration details. WDK
  withdrawals no longer reject larger existing share allowances. Asset-mode exits without an
  on-chain share-price or max-shares bound no longer have an SDK share-allowance ceiling, so a
  share-price drop before inclusion can burn more shares than quoted.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@9.0.0

## 3.0.0

### Major Changes

- Fail closed on missing contract code: Blue, VaultV1 and VaultV2 `getRequirements()` now throw `MissingContractCodeError` when a registered bundles or protocol target holds no code, and `simulate()` rejects calldata transactions to code-less addresses with `SimulationValidationError` before `eth_simulateV1`. `@morpho-org/test` classifies the new error as `config`, `classifyError` now maps `BlacklistViolationError` to `config` and `ConsumerLimitViolationError` to `revert` where both were previously `unknown`, and `createMockClient` now answers `eth_getCode` with non-empty bytecode by default. `getBundlesTokenRequirements`, `getVaultBundlesSharesRequirements` and `getBlueAuthorizationRequirement` accept an optional `now` timestamp override for their deadline checks and pass it through to the signature encoders; `resolveBundlesTokenRequirements`, `encodeErc20Permit`, `encodeErc20Permit2SignatureTransfer`, `encodeVaultSharesPermit` and `encodeBlueSignatureAuthorization` accept the same optional `now` (additive). Migrate with packages/morpho-sdk/MIGRATION-v7-to-v8.md.
- `fetchToken` no longer defaults `decimals` to 0: it throws `UnknownTokenError` when `decimals()` is absent or out of range, and propagates transport errors from every metadata read instead of returning undefined fields. `getPermitTypedData` throws `MissingPermitDomainNameError` when neither `name()` nor `eip712Domain()` is available. `name`, `symbol` and `eip712Domain` resolve to `undefined` only on revert or no code; a malformed `eip712Domain()` or `bytes32` result throws the new `MalformedTokenMetadataError`. With `useSimplePermit`, transport errors from the ERC-2612 `nonces()` probe now propagate; fallback is limited to recognized reverts or undecodable return data. Adds the `isUndecodableResultError` helper. Migrate with packages/blue-sdk-viem/MIGRATION-v6-to-v7.md, packages/morpho-sdk/MIGRATION-v7-to-v8.md and packages/wdk-protocol-lending-morpho-evm/MIGRATION.md.

### Minor Changes

- Normalize WDK provider transport failures, reconcile failover rejections that may follow an earlier accepted broadcast, and expose typed errors for uncertain EOA broadcasts (including gateway errors) and malformed transaction hashes, classifying invalid hashes as integrity failures.

  Provider errors follow viem's own retry rules. Network and timeout failures, JSON-RPC codes -32005 and -32603, HTTP 429, and retryable HTTP statuses are still retried; other JSON-RPC codes, such as -32000 ("header not found"), now fail immediately instead of after viem retries. See MIGRATION.md under "Migrating to 3.0" for the provider and submission error changes.

### Patch Changes

- An RPC endpoint connected to the wrong chain now fails closed instead of serving another chain's state.

  - `@morpho-org/morpho-sdk`: entity reads (`getMarketData`, `getPositionData`, `getVaultV2BlueReallocationData`, `getData`, `supplyBlueMakeLend`) and requirement resolvers (`getRequirements()`, `getBundlesTokenRequirements`, `getUnusedPermit2Nonce`, `getBlueAuthorizationRequirement`, the Midnight requirement resolvers and the exported `encodeErc20Permit`) each send their own uncached `eth_chainId` request (a `getRequirements()` that runs several of these resolvers sends one request per resolver) and throw `ChainIdMismatchError(observed, expected)` before any state read when the endpoint serves another chain. Previously only `client.chain?.id` was compared. The new `validateClientChainId(client, chainId)` performs both checks and is available from the `morpho-sdk/utils` subpath. Synchronous builders (`buildTx`) still compare only the declared chain. Breaking: these calls can now throw `ChainIdMismatchError` for the RPC's chain and viem errors from `eth_chainId`; migrate with packages/morpho-sdk/MIGRATION-v7-to-v8.md.
  - `@morpho-org/evm-simulation`: after an `RpcTransportError` from the block lookup, metadata reads or `eth_simulateV1`, or a `SlippageCheckUnavailableError` from quoted-asset resolution or a failed planned state read parsed by `executePlan`, `simulate()` probes `eth_chainId` once and throws `InvalidChainIdError` when the endpoint serves another chain (for example a `blockNumber` or `block` above that chain's head). A successful simulation still sends no `eth_chainId` request.

- Export `isContractRevertError`, `catchRevertOnly`, and `isTransportError` from `blue-sdk-viem`, and re-export them from the `morpho-sdk` `/blue/utils` and `/utils` subpaths.

  Fetchers that previously returned partial entities when RPC infrastructure failed now reject with the original viem error. For transport failures, its cause chain contains `HttpRequestError`, `TimeoutError`, `LimitExceededRpcError`, `SocketClosedError`, or `WebSocketRequestError`; use `isTransportError` to detect them. Deployless reads no longer fall back after transport errors.

- `RequirementSignature`, which this package re-exports from `@morpho-org/morpho-sdk`, no longer includes `MidnightOfferRootSignature` now that this package depends on morpho-sdk 7. This release stays a patch because this package never builds Midnight actions, so none of its methods could return that variant. If your code names `MidnightOfferRootSignature` through this package's `RequirementSignature`, for example as a case in an exhaustive `switch`, delete that branch.
- Updated dependencies
  - @morpho-org/morpho-sdk@8.0.0
  - @morpho-org/blue-sdk-viem@7.0.0
  - @morpho-org/blue-sdk@8.0.1

## 2.0.2

### Patch Changes

- Add Midnight `makeWithdraw` and `makeRepay` methods for reduce-only lender and borrower limit exits through MidnightBundlesV2. Both preserve the supplied offer tree and reject offers with the wrong side or without reduceOnly. New error: `MidnightOfferNotReduceOnlyError`.
- Add guarded batch offer-group cancellation through MidnightBundlesV2. `midnight-sdk` exports `midnightBundlesV2Abi` (bundles commit `07f293b3`), `morpho-ts` registers the `midnightBundlesV2` address and deployment block on Ethereum, Base, Arc, and Robinhood (`blue-sdk` now requires `morpho-ts` `^4.0.0` as a peer), and `morpho-sdk` adds `client.morpho.midnight(chainId).cancelOffers({ accountAddress, cancellations, deadline })` and the `midnightCancelAndMake` builder. Each `{ group, maxConsumed }` entry marks the group fully consumed for `msg.sender`; the whole transaction reverts with `ConsumedAboveMax` if any group's consumption exceeds its ceiling. No root is published, no assets are parked, and no collateral moves. MidnightBundlesV2 is also accepted as a Midnight authorization target. New errors: `EmptyMidnightGroupCancellationsError`, `DuplicateMidnightGroupCancellationError`.

  Breaking migration: `cancelOffer` is replaced by `cancelOffers`. The new call goes through MidnightBundlesV2, so `getRequirements()` first returns a Midnight authorization of `midnightBundlesV2`, and `deadline` is required (`maxUint256` for no expiry). `maxConsumed: maxUint128` cancels the group however much of it is already filled.

  ```ts
  // before
  midnight.cancelOffer({ group, accountAddress });
  // after
  midnight.cancelOffers({
    accountAddress,
    cancellations: [{ group, maxConsumed: maxUint128 }],
    deadline,
  });

  // before
  midnightCancelOffer({ chainId, group, onBehalf, amount });
  // after
  midnightCancelAndMake({
    chainId,
    cancellations: [{ group, maxConsumed: maxUint128 }],
    deadline,
  });
  ```

  `onBehalf` and the partial `amount` have no replacement: MidnightBundlesV2 always acts for `msg.sender` and marks each cancelled group fully consumed.

  `cancelOffer`, `midnightCancelOffer`, `MidnightCancelOfferAction`, `MidnightCancelOfferParams`, and `MidnightAmountExceedsMaxOfferCapError` are removed.

- Publish Midnight maker offers atomically through MidnightBundlesV2. `makeLend`, `makeBorrow`, and `supplyCollateralMakeBorrow` keep their names and publish atomically with optional cancellations. `makeBorrow` uses its existing offers params without collateral; `supplyCollateralMakeBorrow` requires collateral. One transaction cancels the replaced groups under `maxConsumed` guards, activates a PriceRatifierV1 or RateRatifierV1 root, and publishes the payload for `msg.sender`. The pure `midnightCancelAndMake` builder accepts an optional nested publication, including an explicit delegated root signature. The MidnightMempool and SetterRatifier maker routes, Ecrecover offer-root signatures, and their exported types and errors are removed. New errors: `MidnightOfferRatifierMismatchError`, `MidnightReplacementGroupCancelledError`, `EmptyMidnightCollateralSuppliesError`, `MidnightOfferReduceOnlyError`. The three maker methods reject `reduceOnly` offers. See `MIGRATION-v6-to-v7.md`.

  The pure `midnightCancelAndMake` builder accepts only the chain's registered `priceRatifierV1` or `rateRatifierV1` and throws `UnsupportedMidnightAuthorizationTargetError` otherwise; `UnknownMidnightRatifierError` is removed.

  `midnight-sdk` exports the `MidnightBundlesV2` `CollateralTransfer` and `GroupCancellation` struct types; `morpho-sdk` re-exports them from `/midnight/types` and as `MidnightCollateralTransfer`/`MidnightGroupCancellation` from `/types`.

- Updated dependencies
  - @morpho-org/blue-sdk@8.0.0
  - @morpho-org/morpho-sdk@7.0.0
  - @morpho-org/blue-sdk-viem@6.2.1

## 2.0.1

### Patch Changes

- [#1254](https://github.com/morpho-org/sdks/pull/1254) [`8f6cdad`](https://github.com/morpho-org/sdks/commit/8f6cdad73e43ee680afe5ea6e048195f26a457ce) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Vault V1/V2 `withdraw` and asset-mode Vault V1 `migrateToV2` no longer request a new share approval when the live VaultBundlesV1 allowance is above the computed cap by at most one slippage tolerance (`cap <= allowance <= cap / (1 - slippageTolerance)`). A Safe approval that executes after the app has re-prepared the exit from a fresher vault snapshot previously missed the slightly different cap, so the app kept asking for a new approval. Allowances above that range are still reset to the exact cap, and share-denominated exits (`redeem`, shares-mode `migrateToV2`) still require an exact match.

- Updated dependencies [[`88e3383`](https://github.com/morpho-org/sdks/commit/88e3383fb3a305afa8322a1eda792ca80f29f3ec), [`8f6cdad`](https://github.com/morpho-org/sdks/commit/8f6cdad73e43ee680afe5ea6e048195f26a457ce)]:
  - @morpho-org/morpho-sdk@6.4.0
  - @morpho-org/blue-sdk@7.2.0

## 2.0.0

### Major Changes

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Route Blue collateral supply, borrow, repay, and collateral withdrawal flows through the compatible
  BlueBundlesV1 combined entrypoints. Preserve established names and migrate the WDK adapter.

  Normalize token addresses to their EIP-55 checksum before resolving the per-token approval cap, so a
  differently-cased loan token still caps the `MAX_TOKEN_APPROVALS` tokens (UNI/ONDO/COMP/FLUID) at
  `uint96` instead of emitting a `maxUint256` approval those tokens reject. Reject oversized (`> uint256`)
  and inconsistent withdrawal-only funding inputs in the combined builders with the SDK's typed
  `InputExceedsMaxError`. Forward a caller-supplied reusable `approvalAmount` from
  `getRequirements(...)` on the Blue collateral-supply and repay prerequisite paths (previously
  dropped), while keeping the saturated-repay token cap. Mark the new Blue action argument shapes, the
  combined-builder parameter interfaces, the `BlueActions` entity write-method parameter shapes (and
  the shared `AssetsOrSharesArgs`), the `BlueTokenRequirementsParams` and
  `GetBlueBundlesV1TokenRequirementsParams` prerequisite options, the `Erc2612RequirementSignature`
  and `Permit2AllowanceRequirementSignature` signed-requirement shapes, and the WDK Blue-write option
  types `readonly`.

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Accept only Vault V2 BluePublicAllocator reallocations in high-level Morpho Blue write inputs.
  Remove Vault V1 shared-liquidity planners, data, inputs, validation, and explicit low-level Bundler3
  composition from morpho-sdk v6. Update the WDK borrow input for the next major. Direct Vault V1
  flows remain; Vault V1 PublicAllocator ABI, address, fetch, and config exports are removed.

  Remove the now-vestigial `reallocationFee` field from the `blueBorrow`, `blueWithdraw`,
  `blueSupplyCollateralBorrow`, and `blueRefinance` action outputs (it only ever carried Vault V1
  native allocator fees, which high-level writes no longer emit; V2 penalties are reported via
  `reallocationPenaltyAssets`). Remove the now-unused `BlueReallocationPlan` type.

  Remove morpho-sdk's previously deprecated compatibility exports, including ambiguous unprefixed
  Blue and Midnight facade aliases, operation-specific scalar/native/refinance error aliases, and
  deprecated upstream ABI, constant, typed-data helper, and utility-type aliases. Canonical qualified
  facade names, generic errors, and canonical raw protocol exports remain.

  Remove `InvalidReallocationShapeError`; malformed Vault V2 entries now throw
  `InvalidVaultV2BlueReallocationShapeError`.

- [#1015](https://github.com/morpho-org/sdks/pull/1015) [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Remove all deprecated public symbols from the next majors of morpho-sdk, morpho-ts, blue-sdk,
  blue-sdk-viem, and WDK. This includes Vault V1 PublicAllocator addresses, ABIs, models, fetchers,
  augmentation, planners, action inputs, and compatibility aliases; deprecated utility, URL, permit,
  deployless-fetch, capacity, adapter-id, error, signature, and facade aliases; and the deprecated WDK
  requirement type. Use Vault V2 BluePublicAllocator APIs and each symbol's canonical replacement.

  Remove morpho-sdk's low-level Bundler3 composition surface and the residual Bundler3 executor,
  adapter, migration-adapter, address, deployment, action, requirement, ABI, and error exports from
  morpho-sdk and morpho-ts, including the registry and ABI re-exports in blue-sdk and blue-sdk-viem.
  This completes removal of the old migration-sdk-viem implementation, including its Aave and
  Compound migration adapters. Remove the legacy MORPHO token/wrapper addresses and wrapper ABI
  entries. The standalone BlueBundlesV1, VaultBundlesV1, and VaultExitBundlesV1 routes remain
  supported. evm-simulation now checks retention only on those standalone bundle contracts; legacy
  Bundler3 and adapter addresses are no longer guarded.

  Remove Bundler3-specific Blue state too: `Holding` no longer exposes the GeneralAdapter ERC-20 or
  Permit2 allowance, and `User` no longer exposes `isBundlerAuthorized`; their viem fetchers stop
  reading those contracts. These fields and the low-level Bundler3 surfaces were stable APIs without
  a published deprecation.

  Some removals did not receive a published deprecation window: the stable low-level Bundler3 and
  migration-adapter surfaces (including registry and ABI re-exports), compatibility errors, signature
  helpers, types, and the WDK requirement alias first deprecated only during the v6 prerelease, and the
  five v5 partial-refinance error classes. This is an intentional one-time lifecycle deviation;
  consumers must migrate to the standalone bundle actions and canonical exports or stay on the
  previous major versions. The deviation and its symbol scope are recorded in
  `docs/tibs/TIB-2026-09-17-remove-bundler3-primitives-without-deprecation.md` and the matching
  AGENTS.md release exception.

  Keep liquidity-sdk-viem on its final Vault V1 PublicAllocator release, tested against morpho-sdk
  v5.9.0. Patch maintained dependents and update internal peer ranges for the new morpho-ts, blue-sdk,
  and blue-sdk-viem majors.

  Add `UnsupportedRequirementSignatureError`, thrown by `selectRequirementSignatures` and
  `getBundlesTokenPermit` when a requirement signature carries an action type the v6 flows do not
  support (e.g. a stale v5 `permit2` signature). `getBundlesTokenPermit` previously threw
  `UnexpectedRequirementSignatureError("permit")` for that case.

- [#998](https://github.com/morpho-org/sdks/pull/998) [`1c3be9a`](https://github.com/morpho-org/sdks/commit/1c3be9a4c696c63e3a011801864abd1ccc1d6a59) Thanks [@jinmel](https://github.com/jinmel)! - Route Vault V1 and Vault V2 deposits through VaultBundlesV1, including exclusive ERC-20/native funding, referral fees, prepared requirement handles, and fixed-bundle token signatures.

  Native vault deposits reject token permits with `UnexpectedRequirementSignatureError`. WDK
  collateral supply, requirement, and quote methods consistently reject mixed funding with
  `MixedBlueCollateralFundingError`.

  Refresh prepared vault requirements after each settled read while deduplicating concurrent calls.
  WDK prepared supplies revalidate the live provider chain before resolving requirements, quoting,
  or submitting, and expose the shared `ChainIdMismatchError` for chain mismatches.

  Remove the WDK Bundler3 vault-supply compatibility route, `getSupplyRequirements`, and
  the `MorphoSupplyOptions`,
  `MorphoErc20SupplyOptions`, `MorphoNativeSupplyOptions`, and `ApprovalOrSignatureRequirement`
  exports. The standard WDK `supply` and `quoteSupply` methods now use VaultBundlesV1 with
  exclusive funding and existing approvals. Use `MorphoExclusiveSupplyOptions` with
  `prepareSupply` and its `getRequirements`,
  `submit`, and `quote` methods. Existing GeneralAdapter1 approvals, additive ERC-20/native funding,
  and Permit2 AllowanceTransfer signatures are no longer supported for vault deposits.

  Reject vault deposit funding and share-price bounds above uint256 with `InputExceedsMaxError`.
  Prepared Vault V1/V2 deposits reject oversized native amounts before returning requirements.

  WDK prepared supplies reject zero ERC-20/native funding with `NonPositiveInputError` and negative
  funding with `NegativeInputError` before fetching vault data or constructing the deposit.

  WDK `prepareSupply` throws `VaultAssetMismatchError` when the supplied token differs from the
  configured vault asset.

- [#997](https://github.com/morpho-org/sdks/pull/997) [`c58f155`](https://github.com/morpho-org/sdks/commit/c58f155d46c89338727c7783bfbeec4ed255f23e) Thanks [@jinmel](https://github.com/jinmel)! - Generalize the fixed-bundles token requirement surface shared by BlueBundlesV1 and VaultBundlesV1,
  including the distinct Permit2 SignatureTransfer discriminator, explicit unordered nonces, canonical
  Permit2 approvals, referral-fee math, vault bounds, and registered-spender validation.

  Reject out-of-range uint256 pull amounts in the standalone requirement resolver. Expose the
  canonical `BundleSharesPermit` tuple as the single shares-permit shape (no compatibility aliases).

  Update the WDK's public token requirement signatures to `BundlesTokenRequirementSignature` from
  the new morpho-sdk major.

- [#999](https://github.com/morpho-org/sdks/pull/999) [`daf9eeb`](https://github.com/morpho-org/sdks/commit/daf9eebf1f01e2509fba9f41cf1b5f69461cc57c) Thanks [@jinmel](https://github.com/jinmel)! - Route Vault V1 and Vault V2 asset withdrawals through VaultBundlesV1 with exact share-allowance requirements, deadline-aware share caps, referral fees, and reusable prepared withdrawal handles. The share allowance is the only onchain cap on the burn, so an allowance that does not equal the derived cap — including a larger leftover approval — is replaced instead of reused, and `getRequirements()` re-reads the live share allowance and re-validates the deadline on every call, so an approval executed between calls is no longer reported as outstanding. The WDK adapter forwards its configured `slippageTolerance` to vault withdrawals, and its immediate `withdraw(options)` now resolves that requirement before submitting, throwing the new `UnresolvedVaultWithdrawRequirementsError` unless the exact allowance is already in place.

  WDK prepared withdrawals recheck the live provider chain before resolving requirements, quoting, or submitting. Unsigned withdrawal quotes validate the exact share allowance before estimating gas and throw `UnresolvedVaultWithdrawRequirementsError` when it is missing or oversized. Satisfy the requirements and quote through the same prepared handle, passing its signed share permit when using signatures.

  Prepared withdrawal requirements expose only approvals or ERC-2612 permits, so signed requirements can be passed directly to `submit` and `quote` without narrowing a legacy Permit2 union.

  Withdrawal builders reject asset amounts above uint256 with `InputExceedsMaxError` before encoding. WDK withdrawal options are readonly, including their inherited fields.

  Vault withdrawal entities also reject amounts above uint256 before creating a handle or reading requirements. Each handle captures the requested amount and share owner at creation, so later mutation of the caller's options cannot change the approved cap, permit owner, or encoded withdrawal.

  WDK withdrawal requirements expose the named `VaultSharesApprovalOrSignatureRequirement` type. Recipient and vault-asset mismatches throw the existing `AddressMismatchError` and `VaultAssetMismatchError` classes, respectively; both are re-exported from the WDK adapter for typed error handling.

### Minor Changes

- [#1158](https://github.com/morpho-org/sdks/pull/1158) [`b52411c`](https://github.com/morpho-org/sdks/commit/b52411c837d15f576eb653d8ed84cabb6c6800d9) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject caller-supplied `requirementSignature` deadlines beyond the adapter's bounded execution
  window. When `signature.args.deadline` exceeds `now + BLUE_BUNDLES_V1_DEADLINE_WINDOW_SECONDS`
  (2h) plus a 300-second clock-skew allowance (`now + 2h + 300s`), borrow, repay, collateral-supply,
  and collateral-withdraw flows (and their `quote*` / `get*Requirements` counterparts) now throw the
  exported `BlueBundlesV1DeadlineExceedsWindowError` instead of building a bundle with an effectively
  unbounded onchain execution window.

- [#1072](https://github.com/morpho-org/sdks/pull/1072) [`c053164`](https://github.com/morpho-org/sdks/commit/c053164cdeae02a5e63ef0972898c4f0f32ab3ca) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Max repay requirements keep a reusable approval default for stateless adapter flows, with `requirementOptions.approvalAmount` available for explicit approval control.

### Patch Changes

- [#1064](https://github.com/morpho-org/sdks/pull/1064) [`6fa3c54`](https://github.com/morpho-org/sdks/commit/6fa3c54245c3c762d6df0bc74028cc9a4630afeb) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Resolve the Permit2 SignatureTransfer nonce automatically in `getBundlesTokenRequirements` (and every entity `getRequirements()`) when no `permit2Nonce` is passed, using the lowest unused nonce from `getUnusedPermit2Nonce`. `getRequirements()` now throws `NoUnusedPermit2NonceError` (when every nonce is consumed) instead of the removed `MissingPermit2SignatureTransferNonceError` / `MissingPermit2TransferFromNonceError`.

  The WDK adapter's `get*Requirements` and `prepareSupply(...).getRequirements` inherit the default nonce resolution; `permit2Nonce` in `RequirementOptions` is now optional and its docs are updated accordingly.

- [#1120](https://github.com/morpho-org/sdks/pull/1120) [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarket` and `fetchAccrualVaultV2` now detect the Adaptive Curve IRM case-insensitively, so `rateAtTarget` is populated on deployments whose registry entry is not checksummed.

  `MidnightApi.fetchBook` / `fetchBooks` now return `collaterals` in the protocol's canonical order, so the array index matches the onchain `collateralIndex` used by Midnight actions.

- [#1061](https://github.com/morpho-org/sdks/pull/1061) [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350) Thanks [@jinmel](https://github.com/jinmel)! - Reject in-kind exit and permit deadlines outside uint256 before encoding or exposing approval requirements. Validate Vault V1 withdrawal utilization defaults and per-market overrides between zero and WAD. Pass market tick spacing in fixed-rate offer-chain examples.

- [#1054](https://github.com/morpho-org/sdks/pull/1054) [`91a6e29`](https://github.com/morpho-org/sdks/commit/91a6e291c8bf7d1c919436eba7bede023cabe8aa) Thanks [@jinmel](https://github.com/jinmel)! - Reuse the shared bundles permit converter for VaultExitBundlesV1 in-kind redemptions with strict
  permit validation.

  Use `computeVaultMaxShareAllowance` for VaultV1 in-kind redemption requirements. The cap rounds
  shares up, includes pending performance-fee dilution, and adds the default 0.03% loss buffer for
  MetaMorpho 1.0 while preserving MetaMorpho 1.1's lost-assets clamp. Both approval and permit
  requirements use this cap. In-kind redemptions continue to call VaultExitBundlesV1.

- [#1148](https://github.com/morpho-org/sdks/pull/1148) [`f100c95`](https://github.com/morpho-org/sdks/commit/f100c95cffbd51e1a4c00e8e840d5d894b487f0b) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - VaultV1/VaultV2 `deposit`, `withdraw`, `redeem` and `migrateToV2` handles no longer share state between `getRequirements()` and `buildTx()`: `buildTx()` validates the supplied signature against the handle's immutable spender/amount/deadline and the data carried on the signature, so a requirement prepared on one handle can be finalized on another (or after serialize/resume). The permit2 nonce is no longer cross-checked against the last `getRequirements()` call; Permit2 verifies it onchain. `withdraw()` now requires a `vaultData` snapshot (like `deposit()`), from which the share cap is derived at handle creation and enforced in `buildTx()`. An ERC-2612 permit whose nonce was consumed no longer fails to encode — the spender skips it onchain and proceeds under the live allowance (a consumed Permit2 SignatureTransfer nonce reverts onchain), so callers must execute every requirement returned by the latest `getRequirements()` (including allowance resets) before submitting. The WDK adapter now forwards its fetched vault snapshot as `vaultData` to Vault V1/V2 withdrawals so the share cap is fixed at handle creation.

- [#911](https://github.com/morpho-org/sdks/pull/911) [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Forward `AccrualVaultV2.accrueInterest` now also accrues contributing nested adapters, markets, and positions, using an optional backward-compatible `accrueInterest(timestamp)` method on `IAccrualVaultV2Adapter` implemented by built-in adapters. Adapters without it, zero-share or zero-allocation nested state, and markets already ahead of the timestamp keep their snapshots. Vault-level totals and fee shares are computed exactly as before.

  Accrual at or before the vault's `lastUpdate` returns an unchanged copy without touching nested adapters.

- [#1153](https://github.com/morpho-org/sdks/pull/1153) [`8af3ac1`](https://github.com/morpho-org/sdks/commit/8af3ac1c3c96d4236f8a5e0c5df42e4b06414679) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Consolidate the collateral supply, withdraw collateral, and repay option normalizers into one shared requirement-signature snapshot helper without type assertions.

- Updated dependencies [[`6fa3c54`](https://github.com/morpho-org/sdks/commit/6fa3c54245c3c762d6df0bc74028cc9a4630afeb), [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903), [`1ee9b2a`](https://github.com/morpho-org/sdks/commit/1ee9b2a9ed6ad7727a1683a7573548f190424027), [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903), [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903), [`b8c944c`](https://github.com/morpho-org/sdks/commit/b8c944c44251c48985cb7411310884eb2548208c), [`9687977`](https://github.com/morpho-org/sdks/commit/9687977607b85c4db8a2a91e61e50facb6f30cc9), [`000afdd`](https://github.com/morpho-org/sdks/commit/000afddd06a2bd55d22b452985975d4b02a541e8), [`8cdfa51`](https://github.com/morpho-org/sdks/commit/8cdfa51ceee5b08314aec136072d2202a8be35a8), [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903), [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1), [`21e557c`](https://github.com/morpho-org/sdks/commit/21e557cc81ba1a7d638975010c1bb74e75943f5f), [`85a0932`](https://github.com/morpho-org/sdks/commit/85a09327c5a269153bbda94b83f30efd4493c45a), [`3939507`](https://github.com/morpho-org/sdks/commit/39395072170d111956914669720e46e593f5b9ac), [`4ea5fe9`](https://github.com/morpho-org/sdks/commit/4ea5fe9845d9b9f1e736a33d37cd8aa4c045cb47), [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e), [`f5f0acb`](https://github.com/morpho-org/sdks/commit/f5f0acbb5c9d05dd08f64e411884d1b89f5c876e), [`a953009`](https://github.com/morpho-org/sdks/commit/a953009d2821bfcc036b391439e9180408852cec), [`7991d97`](https://github.com/morpho-org/sdks/commit/7991d979c98d77d306338eeae7342f3abb3fbbfa), [`e3e5893`](https://github.com/morpho-org/sdks/commit/e3e5893e0b90db7963d24176165ac82d5f79e7b8), [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350), [`1c3be9a`](https://github.com/morpho-org/sdks/commit/1c3be9a4c696c63e3a011801864abd1ccc1d6a59), [`ab2bc02`](https://github.com/morpho-org/sdks/commit/ab2bc0254a56f8c9084c2a5bccdc5d50d2e1743d), [`c58f155`](https://github.com/morpho-org/sdks/commit/c58f155d46c89338727c7783bfbeec4ed255f23e), [`5b2009e`](https://github.com/morpho-org/sdks/commit/5b2009eb27dbe6bed0b1a10dacb3715b3ac64c91), [`daf9eeb`](https://github.com/morpho-org/sdks/commit/daf9eebf1f01e2509fba9f41cf1b5f69461cc57c), [`91a6e29`](https://github.com/morpho-org/sdks/commit/91a6e291c8bf7d1c919436eba7bede023cabe8aa), [`b52411c`](https://github.com/morpho-org/sdks/commit/b52411c837d15f576eb653d8ed84cabb6c6800d9), [`f100c95`](https://github.com/morpho-org/sdks/commit/f100c95cffbd51e1a4c00e8e840d5d894b487f0b), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e), [`e2a5a40`](https://github.com/morpho-org/sdks/commit/e2a5a409f1aecf05a5ebe992f6ecaf6dfd65bbbf), [`8bfc8b3`](https://github.com/morpho-org/sdks/commit/8bfc8b38b641ec2b21ceb2e6f3533ffbc8166bc7)]:
  - @morpho-org/morpho-sdk@6.0.0
  - @morpho-org/blue-sdk-viem@6.0.0
  - @morpho-org/blue-sdk@7.0.0

## 2.0.0-next.4

### Patch Changes

- [#1120](https://github.com/morpho-org/sdks/pull/1120) [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarket` and `fetchAccrualVaultV2` now detect the Adaptive Curve IRM case-insensitively, so `rateAtTarget` is populated on deployments whose registry entry is not checksummed.

  `MidnightApi.fetchBook` / `fetchBooks` now return `collaterals` in the protocol's canonical order, so the array index matches the onchain `collateralIndex` used by Midnight actions.

- [#911](https://github.com/morpho-org/sdks/pull/911) [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Forward `AccrualVaultV2.accrueInterest` now also accrues contributing nested adapters, markets, and positions, using an optional backward-compatible `accrueInterest(timestamp)` method on `IAccrualVaultV2Adapter` implemented by built-in adapters. Adapters without it, zero-share or zero-allocation nested state, and markets already ahead of the timestamp keep their snapshots. Vault-level totals and fee shares are computed exactly as before.

  Accrual at or before the vault's `lastUpdate` returns an unchanged copy without touching nested adapters.

- Updated dependencies [[`8cdfa51`](https://github.com/morpho-org/sdks/commit/8cdfa51ceee5b08314aec136072d2202a8be35a8), [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`3939507`](https://github.com/morpho-org/sdks/commit/39395072170d111956914669720e46e593f5b9ac), [`4ea5fe9`](https://github.com/morpho-org/sdks/commit/4ea5fe9845d9b9f1e736a33d37cd8aa4c045cb47), [`a953009`](https://github.com/morpho-org/sdks/commit/a953009d2821bfcc036b391439e9180408852cec), [`7991d97`](https://github.com/morpho-org/sdks/commit/7991d979c98d77d306338eeae7342f3abb3fbbfa), [`e3e5893`](https://github.com/morpho-org/sdks/commit/e3e5893e0b90db7963d24176165ac82d5f79e7b8), [`ab2bc02`](https://github.com/morpho-org/sdks/commit/ab2bc0254a56f8c9084c2a5bccdc5d50d2e1743d), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e), [`e2a5a40`](https://github.com/morpho-org/sdks/commit/e2a5a409f1aecf05a5ebe992f6ecaf6dfd65bbbf)]:
  - @morpho-org/blue-sdk-viem@6.0.0-next.1
  - @morpho-org/morpho-sdk@6.0.0-next.4
  - @morpho-org/blue-sdk@7.0.0-next.2

## 2.0.0-next.3

### Major Changes

- [#1015](https://github.com/morpho-org/sdks/pull/1015) [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Remove all deprecated public symbols from the next majors of morpho-sdk, morpho-ts, blue-sdk,
  blue-sdk-viem, and WDK. This includes Vault V1 PublicAllocator addresses, ABIs, models, fetchers,
  augmentation, planners, action inputs, and compatibility aliases; deprecated utility, URL, permit,
  deployless-fetch, capacity, adapter-id, error, signature, and facade aliases; and the deprecated WDK
  requirement type. Use Vault V2 BluePublicAllocator APIs and each symbol's canonical replacement.

  Remove morpho-sdk's low-level Bundler3 composition surface and the residual Bundler3 executor,
  adapter, migration-adapter, address, deployment, action, requirement, ABI, and error exports from
  morpho-sdk and morpho-ts, including the registry and ABI re-exports in blue-sdk and blue-sdk-viem.
  This completes removal of the old migration-sdk-viem implementation, including its Aave and
  Compound migration adapters. Remove the legacy MORPHO token/wrapper addresses and wrapper ABI
  entries. The standalone BlueBundlesV1, VaultBundlesV1, and VaultExitBundlesV1 routes remain
  supported. evm-simulation now checks retention only on those standalone bundle contracts; legacy
  Bundler3 and adapter addresses are no longer guarded.

  Remove Bundler3-specific Blue state too: `Holding` no longer exposes the GeneralAdapter ERC-20 or
  Permit2 allowance, and `User` no longer exposes `isBundlerAuthorized`; their viem fetchers stop
  reading those contracts. These fields and the low-level Bundler3 surfaces were stable APIs without
  a published deprecation.

  Some removals did not receive a published deprecation window: the stable low-level Bundler3 and
  migration-adapter surfaces (including registry and ABI re-exports), compatibility errors, signature
  helpers, types, and the WDK requirement alias first deprecated only during the v6 prerelease, and the
  five v5 partial-refinance error classes. This is an intentional one-time lifecycle deviation;
  consumers must migrate to the standalone bundle actions and canonical exports or stay on the
  previous major versions. The deviation and its symbol scope are recorded in
  `docs/tibs/TIB-2026-09-17-remove-bundler3-primitives-without-deprecation.md` and the matching
  AGENTS.md release exception.

  Keep liquidity-sdk-viem on its final Vault V1 PublicAllocator release, tested against morpho-sdk
  v5.9.0. Patch maintained dependents and update internal peer ranges for the new morpho-ts, blue-sdk,
  and blue-sdk-viem majors.

  Add `UnsupportedRequirementSignatureError`, thrown by `selectRequirementSignatures` and
  `getBundlesTokenPermit` when a requirement signature carries an action type the v6 flows do not
  support (e.g. a stale v5 `permit2` signature). `getBundlesTokenPermit` previously threw
  `UnexpectedRequirementSignatureError("permit")` for that case.

### Minor Changes

- [#1072](https://github.com/morpho-org/sdks/pull/1072) [`c053164`](https://github.com/morpho-org/sdks/commit/c053164cdeae02a5e63ef0972898c4f0f32ab3ca) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Max repay requirements keep a reusable approval default for stateless adapter flows, with `requirementOptions.approvalAmount` available for explicit approval control.

### Patch Changes

- [#1061](https://github.com/morpho-org/sdks/pull/1061) [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350) Thanks [@jinmel](https://github.com/jinmel)! - Reject in-kind exit and permit deadlines outside uint256 before encoding or exposing approval requirements. Validate Vault V1 withdrawal utilization defaults and per-market overrides between zero and WAD. Pass market tick spacing in fixed-rate offer-chain examples.

- Updated dependencies [[`000afdd`](https://github.com/morpho-org/sdks/commit/000afddd06a2bd55d22b452985975d4b02a541e8), [`21e557c`](https://github.com/morpho-org/sdks/commit/21e557cc81ba1a7d638975010c1bb74e75943f5f), [`85a0932`](https://github.com/morpho-org/sdks/commit/85a09327c5a269153bbda94b83f30efd4493c45a), [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e), [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350)]:
  - @morpho-org/morpho-sdk@6.0.0-next.3
  - @morpho-org/blue-sdk@7.0.0-next.1
  - @morpho-org/blue-sdk-viem@6.0.0-next.0

## 2.0.0-next.2

### Patch Changes

- [#1064](https://github.com/morpho-org/sdks/pull/1064) [`6fa3c54`](https://github.com/morpho-org/sdks/commit/6fa3c54245c3c762d6df0bc74028cc9a4630afeb) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Resolve the Permit2 SignatureTransfer nonce automatically in `getBundlesTokenRequirements` (and every entity `getRequirements()`) when no `permit2Nonce` is passed, using the lowest unused nonce from `getUnusedPermit2Nonce`. `getRequirements()` now throws `NoUnusedPermit2NonceError` (when every nonce is consumed) instead of the removed `MissingPermit2SignatureTransferNonceError` / `MissingPermit2TransferFromNonceError`.

  The WDK adapter's `get*Requirements` and `prepareSupply(...).getRequirements` inherit the default nonce resolution; `permit2Nonce` in `RequirementOptions` is now optional and its docs are updated accordingly.

- [#1078](https://github.com/morpho-org/sdks/pull/1078) [`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fail closed when positive debt requires an unsupported nonzero interest-rate model, while preserving exact zero-interest and zero-exposure calculations.

  Treat accrual timestamps at or before a Blue market or Vault V2 snapshot's last update as a no-op: preserve its state and timestamp without projecting its IRM or charging new fees. Positions and Vault V1 allocations inherit the market behavior, while Vault V1 retains its existing loss and fee reconciliation. Rate and APY helpers evaluate earlier timestamps at the snapshot's last update.

  Skip Vault V1 sources with zero allocator withdrawal capacity and Vault V1/V2 destinations with no remaining deposit capacity before projecting source interest.

  Check Vault V2 minimum share minting requirements, supply-share limits, and every target absolute or zero relative cap before source projection when the candidate withdrawal cannot reduce that cap. Preserve shared-cap withdrawals and deposits whose allocation does not increase after rounding.

- Updated dependencies [[`6fa3c54`](https://github.com/morpho-org/sdks/commit/6fa3c54245c3c762d6df0bc74028cc9a4630afeb), [`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1), [`f5f0acb`](https://github.com/morpho-org/sdks/commit/f5f0acbb5c9d05dd08f64e411884d1b89f5c876e), [`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1), [`8bfc8b3`](https://github.com/morpho-org/sdks/commit/8bfc8b38b641ec2b21ceb2e6f3533ffbc8166bc7)]:
  - @morpho-org/morpho-sdk@6.0.0-next.2
  - @morpho-org/blue-sdk@6.10.0-next.0

## 2.0.0-next.1

### Major Changes

- [#998](https://github.com/morpho-org/sdks/pull/998) [`1c3be9a`](https://github.com/morpho-org/sdks/commit/1c3be9a4c696c63e3a011801864abd1ccc1d6a59) Thanks [@jinmel](https://github.com/jinmel)! - Route Vault V1 and Vault V2 deposits through VaultBundlesV1, including exclusive ERC-20/native funding, referral fees, prepared requirement handles, and fixed-bundle token signatures.

  Native vault deposits reject token permits with `UnexpectedRequirementSignatureError`. WDK
  collateral supply, requirement, and quote methods consistently reject mixed funding with
  `MixedBlueCollateralFundingError`.

  Refresh prepared vault requirements after each settled read while deduplicating concurrent calls.
  WDK prepared supplies revalidate the live provider chain before resolving requirements, quoting,
  or submitting, and expose the shared `ChainIdMismatchError` for chain mismatches.

  Remove the WDK Bundler3 vault-supply compatibility route, `getSupplyRequirements`, and
  the `MorphoSupplyOptions`,
  `MorphoErc20SupplyOptions`, `MorphoNativeSupplyOptions`, and `ApprovalOrSignatureRequirement`
  exports. The standard WDK `supply` and `quoteSupply` methods now use VaultBundlesV1 with
  exclusive funding and existing approvals. Use `MorphoExclusiveSupplyOptions` with
  `prepareSupply` and its `getRequirements`,
  `submit`, and `quote` methods. Existing GeneralAdapter1 approvals, additive ERC-20/native funding,
  and Permit2 AllowanceTransfer signatures are no longer supported for vault deposits.

  Reject vault deposit funding and share-price bounds above uint256 with `InputExceedsMaxError`.
  Prepared Vault V1/V2 deposits reject oversized native amounts before returning requirements.

  WDK prepared supplies reject zero ERC-20/native funding with `NonPositiveInputError` and negative
  funding with `NegativeInputError` before fetching vault data or constructing the deposit.

  WDK `prepareSupply` throws `VaultAssetMismatchError` when the supplied token differs from the
  configured vault asset.

- [#997](https://github.com/morpho-org/sdks/pull/997) [`c58f155`](https://github.com/morpho-org/sdks/commit/c58f155d46c89338727c7783bfbeec4ed255f23e) Thanks [@jinmel](https://github.com/jinmel)! - Generalize the fixed-bundles token requirement surface shared by BlueBundlesV1 and VaultBundlesV1,
  including the distinct Permit2 SignatureTransfer discriminator, explicit unordered nonces, canonical
  Permit2 approvals, referral-fee math, vault bounds, and registered-spender validation.

  Reject out-of-range uint256 pull amounts in the standalone requirement resolver. Share the
  canonical `BundleSharesPermit` tuple through the `BundlesSharesPermit` and
  `VaultExitBundlesV1PermitStruct` compatibility aliases.

  Update the WDK's public token requirement signatures to `BundlesTokenRequirementSignature` from
  the new morpho-sdk major.

- [#999](https://github.com/morpho-org/sdks/pull/999) [`daf9eeb`](https://github.com/morpho-org/sdks/commit/daf9eebf1f01e2509fba9f41cf1b5f69461cc57c) Thanks [@jinmel](https://github.com/jinmel)! - Route Vault V1 and Vault V2 asset withdrawals through VaultBundlesV1 with exact share-allowance requirements, deadline-aware share caps, referral fees, and reusable prepared withdrawal handles. The share allowance is the only onchain cap on the burn, so an allowance that does not equal the derived cap — including a larger leftover approval — is replaced instead of reused, and `getRequirements()` re-reads the live share allowance and re-validates the deadline on every call, so an approval executed between calls is no longer reported as outstanding. The WDK adapter forwards its configured `slippageTolerance` to vault withdrawals, and its immediate `withdraw(options)` now resolves that requirement before submitting, throwing the new `UnresolvedVaultWithdrawRequirementsError` unless the exact allowance is already in place.

  WDK prepared withdrawals recheck the live provider chain before resolving requirements, quoting, or submitting. Unsigned withdrawal quotes validate the exact share allowance before estimating gas and throw `UnresolvedVaultWithdrawRequirementsError` when it is missing or oversized. Satisfy the requirements and quote through the same prepared handle, passing its signed share permit when using signatures.

  Prepared withdrawal requirements expose only approvals or ERC-2612 permits, so signed requirements can be passed directly to `submit` and `quote` without narrowing a legacy Permit2 union.

  Withdrawal builders reject asset amounts above uint256 with `InputExceedsMaxError` before encoding. WDK withdrawal options are readonly, including their inherited fields.

  Vault withdrawal entities also reject amounts above uint256 before creating a handle or reading requirements. Each handle captures the requested amount and share owner at creation, so later mutation of the caller's options cannot change the approved cap, permit owner, or encoded withdrawal.

  WDK withdrawal requirements expose the named `VaultSharesApprovalOrSignatureRequirement` type. Recipient and vault-asset mismatches throw the existing `AddressMismatchError` and `VaultAssetMismatchError` classes, respectively; both are re-exported from the WDK adapter for typed error handling.

### Minor Changes

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Validate reads, requirements, quotes, and sends against the provider chain at operation boundaries, bind ERC-4337 signing to that validated context, and preserve configured provider failover. Export `ChainIdMismatchError` and `MissingWalletProviderError` for callers handling validation failures.

### Patch Changes

- [#1054](https://github.com/morpho-org/sdks/pull/1054) [`91a6e29`](https://github.com/morpho-org/sdks/commit/91a6e291c8bf7d1c919436eba7bede023cabe8aa) Thanks [@jinmel](https://github.com/jinmel)! - Reuse the shared bundles permit converter for VaultExitBundlesV1 in-kind redemptions while
  preserving `VaultExitBundlesV1PermitMismatchError`. Deprecate
  `getVaultExitBundlesV1PermitStruct`, `GetVaultExitBundlesV1PermitStructParams`, and
  `VaultExitBundlesV1PermitStruct` in favor of `getBundlesSharesPermit` and `BundleSharesPermit`.

  Use `computeVaultMaxShareAllowance` for VaultV1 in-kind redemption requirements. The cap rounds
  shares up, includes pending performance-fee dilution, and adds the default 0.03% loss buffer for
  MetaMorpho 1.0 while preserving MetaMorpho 1.1's lost-assets clamp. Both approval and permit
  requirements use this cap. In-kind redemptions continue to call VaultExitBundlesV1.

- Updated dependencies [[`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60), [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60), [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60), [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60), [`1c3be9a`](https://github.com/morpho-org/sdks/commit/1c3be9a4c696c63e3a011801864abd1ccc1d6a59), [`c58f155`](https://github.com/morpho-org/sdks/commit/c58f155d46c89338727c7783bfbeec4ed255f23e), [`5b2009e`](https://github.com/morpho-org/sdks/commit/5b2009eb27dbe6bed0b1a10dacb3715b3ac64c91), [`daf9eeb`](https://github.com/morpho-org/sdks/commit/daf9eebf1f01e2509fba9f41cf1b5f69461cc57c), [`91a6e29`](https://github.com/morpho-org/sdks/commit/91a6e291c8bf7d1c919436eba7bede023cabe8aa)]:
  - @morpho-org/morpho-sdk@6.0.0-next.1
  - @morpho-org/blue-sdk-viem@5.5.1-next.0

## 2.0.0-next.0

### Major Changes

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Route Blue collateral supply, borrow, repay, and collateral withdrawal flows through the compatible
  BlueBundlesV1 combined entrypoints. Preserve established names and migrate the WDK adapter.

  Normalize token addresses to their EIP-55 checksum before resolving the per-token approval cap, so a
  differently-cased loan token still caps the `MAX_TOKEN_APPROVALS` tokens (UNI/ONDO/COMP/FLUID) at
  `uint96` instead of emitting a `maxUint256` approval those tokens reject. Reject oversized (`> uint256`)
  and inconsistent withdrawal-only funding inputs in the combined builders with the SDK's typed
  `InputExceedsMaxError`. Forward a caller-supplied reusable `approvalAmount` from
  `getRequirements(...)` on the Blue collateral-supply and repay prerequisite paths (previously
  dropped), while keeping the saturated-repay token cap. Mark the new Blue action argument shapes, the
  combined-builder parameter interfaces, the `BlueActions` entity write-method parameter shapes (and
  the shared `AssetsOrSharesArgs`), the `BlueTokenRequirementsParams` and
  `GetBlueBundlesV1TokenRequirementsParams` prerequisite options, the `Erc2612RequirementSignature`
  and `Permit2AllowanceRequirementSignature` signed-requirement shapes, and the WDK Blue-write option
  types `readonly`.

  The `@morpho-org/liquidity-sdk-viem` dependent bump for this `morpho-sdk` major — a `minor` that
  widens its `morpho-sdk` peer range to `^5.4.0 || ^6.0.0` — is declared in the
  `blue-v2-only-reallocations` changeset that performs the widening.

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Accept only Vault V2 BluePublicAllocator reallocations in high-level Morpho Blue write inputs.
  Vault V1 planners and explicit low-level Bundler3 composition remain available. Update the WDK
  borrow input and widen liquidity-sdk-viem's morpho-sdk peer range for the next major.

  Remove the now-vestigial `reallocationFee` field from the `blueBorrow`, `blueWithdraw`,
  `blueSupplyCollateralBorrow`, and `blueRefinance` action outputs (it only ever carried Vault V1
  native allocator fees, which high-level writes no longer emit; V2 penalties are reported via
  `reallocationPenaltyAssets`). Remove the now-unused `BlueReallocationPlan` type.

### Patch Changes

- Updated dependencies [[`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903), [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903), [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903), [`b8c944c`](https://github.com/morpho-org/sdks/commit/b8c944c44251c48985cb7411310884eb2548208c), [`9687977`](https://github.com/morpho-org/sdks/commit/9687977607b85c4db8a2a91e61e50facb6f30cc9), [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903), [`8df3e02`](https://github.com/morpho-org/sdks/commit/8df3e02865961b9be15ca7cd130a6693bf3f37ab)]:
  - @morpho-org/morpho-sdk@6.0.0-next.0

## 1.3.2

### Patch Changes

- [#995](https://github.com/morpho-org/sdks/pull/995) [`4eb0da6`](https://github.com/morpho-org/sdks/commit/4eb0da65dbf8684ebefbb8ebeed506086a792b73) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Bump the pinned Tether WDK ERC-4337 stack to the release that validates the token-paymaster
  address (`@tetherto/wdk-wallet-evm-erc-4337` `1.0.0-beta.14` → `1.0.0-beta.17`, and its siblings
  `@tetherto/wdk-wallet` `1.0.0-beta.15` → `1.0.0-beta.17` and `@tetherto/wdk-wallet-evm`
  `1.0.0-beta.16` → `1.0.0-beta.18` to keep the tree on a single WDK version). beta.17 rejects any
  token-mode paymaster whose on-chain address returned by the paymaster RPC does not match the
  configured `paymasterAddress`, so the auto-generated ERC-20 approval can no longer target an
  unexpected spender when the paymaster endpoint is misrouted or compromised. This package is a
  pass-through and carries none of that logic itself; the fix lives entirely in the pinned
  dependency.
- Updated dependencies [[`2e899af`](https://github.com/morpho-org/sdks/commit/2e899af4063a70d37b2b48270dba85b4231d6cca), [`ab6d1b9`](https://github.com/morpho-org/sdks/commit/ab6d1b9760debb944dcb4a24ce327e359528fee8)]:
  - @morpho-org/blue-sdk@6.10.0
  - @morpho-org/morpho-sdk@5.12.0

## 1.3.1

### Patch Changes

- [#1080](https://github.com/morpho-org/sdks/pull/1080) [`616b457`](https://github.com/morpho-org/sdks/commit/616b4578edd3509ff3cf4e666f958f16e3bcdcab) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Deprecate all Vault V1 PublicAllocator surfaces, including raw ABIs, address and deployment registry fields, configuration models, fetchers, augmentation methods, and the liquidity loader. The existing V1 planning and transaction-composition deprecations continue to apply. Use Vault V2 BluePublicAllocator configurations and fetchers, `MorphoBlue.getVaultV2BlueReallocationData`, and `MorphoBlue.getVaultV2BlueReallocations` for new integrations.

  Deprecate the legacy `morphoToken` address and the MORPHO legacy wrapping entries in `ethereumGeneralAdapter1Abi`. Use the current MORPHO token directly.

  All deprecated exports, signatures, addresses, and transaction behavior remain available for compatibility until the next major release. General Vault V1 operations, Vault V2 allocator APIs, and other token wrapping flows remain supported.

  Patch maintained runtime dependents so their next releases resolve the updated packages. Existing internal peer ranges accept these backward-compatible minor releases and require no changes.

- [#1025](https://github.com/morpho-org/sdks/pull/1025) [`297e948`](https://github.com/morpho-org/sdks/commit/297e94823b86359d4bbeda2d70dd79abac0c1a8a) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fail closed when positive debt requires an unsupported nonzero interest-rate model, while preserving exact zero-interest and zero-exposure calculations.

  Treat accrual timestamps at or before a Blue market or Vault V2 snapshot's last update as a no-op: preserve its state and timestamp without projecting its IRM or charging new fees. Positions and Vault V1 allocations inherit the market behavior, while Vault V1 retains its existing loss and fee reconciliation. Rate and APY helpers evaluate earlier timestamps at the snapshot's last update.

  Skip Vault V1 sources with zero allocator withdrawal capacity and Vault V1/V2 destinations with no remaining deposit capacity before projecting source interest.

  Check Vault V2 minimum share minting requirements, supply-share limits, and every target absolute or zero relative cap before source projection when the candidate withdrawal cannot reduce that cap. Preserve shared-cap withdrawals and deposits whose allocation does not increase after rounding.

- Updated dependencies [[`616b457`](https://github.com/morpho-org/sdks/commit/616b4578edd3509ff3cf4e666f958f16e3bcdcab), [`a7ac734`](https://github.com/morpho-org/sdks/commit/a7ac734e11bc1a20ef78cac1cfceb61422eaaea0), [`297e948`](https://github.com/morpho-org/sdks/commit/297e94823b86359d4bbeda2d70dd79abac0c1a8a), [`a43aa31`](https://github.com/morpho-org/sdks/commit/a43aa318e08897dfdad7eb79c21f185c429195ba)]:
  - @morpho-org/blue-sdk@6.9.0
  - @morpho-org/blue-sdk-viem@5.7.0
  - @morpho-org/morpho-sdk@5.11.0

## 1.3.0

### Minor Changes

- [#1024](https://github.com/morpho-org/sdks/pull/1024) [`8f5000f`](https://github.com/morpho-org/sdks/commit/8f5000f829d86de5b59a42917d0e17321741abe8) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Validate reads, requirements, quotes, and sends against the provider chain at operation boundaries, bind ERC-4337 signing to that validated context, and preserve configured provider failover. Export `ChainIdMismatchError` and `MissingWalletProviderError` for callers handling validation failures.

### Patch Changes

- Updated dependencies [[`f4a0ee8`](https://github.com/morpho-org/sdks/commit/f4a0ee8a0b7be960574246b35c8fb7ec2d2858b3), [`5e09aa2`](https://github.com/morpho-org/sdks/commit/5e09aa2c2bb091c9ace4a5bda200e2ca520227b2), [`2c973f5`](https://github.com/morpho-org/sdks/commit/2c973f522e394722d056e808524dabe731ea0c6d), [`b26a427`](https://github.com/morpho-org/sdks/commit/b26a427ea98c314e0fec761e6ffec7f439f35891), [`0a3e9a3`](https://github.com/morpho-org/sdks/commit/0a3e9a32b184164ed774d6aae35868987e622597), [`6a2b225`](https://github.com/morpho-org/sdks/commit/6a2b2254b9e851648956812afacc371ae16236d6), [`b293635`](https://github.com/morpho-org/sdks/commit/b293635fca0ff8fcc9c3817db4e231b2e07a3142), [`6ad775f`](https://github.com/morpho-org/sdks/commit/6ad775fc794b1b164fef5defaf10f2d32a889fd1), [`cadae0f`](https://github.com/morpho-org/sdks/commit/cadae0fb873aa9bdeb2676845bd81eda401e7d01)]:
  - @morpho-org/morpho-sdk@5.10.0
  - @morpho-org/blue-sdk-viem@5.6.0
  - @morpho-org/blue-sdk@6.8.0

## 1.2.0

### Minor Changes

- [#985](https://github.com/morpho-org/sdks/pull/985) [`94dbd38`](https://github.com/morpho-org/sdks/commit/94dbd387337f31a522f339958881d0c5d2326af2) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Publish the pinned BlueBundlesV1 ABI and deprecate all Vault V1 shared-liquidity algorithm and
  Bundler3 composition surfaces in Morpho SDK, plus the WDK Vault V1 borrow input. Use Vault V2
  BluePublicAllocator reallocations for new integrations; all deprecated Vault V1 surfaces will be
  removed in the next major.

### Patch Changes

- Updated dependencies [[`be2ad49`](https://github.com/morpho-org/sdks/commit/be2ad49eb1cde99f5b68528616c244bee590f782), [`55d0ade`](https://github.com/morpho-org/sdks/commit/55d0ade66c7e48aeae478f40df3d2bf2e9b61c0e), [`94dbd38`](https://github.com/morpho-org/sdks/commit/94dbd387337f31a522f339958881d0c5d2326af2), [`014364e`](https://github.com/morpho-org/sdks/commit/014364ee2e9efd45f16ca5104780f4ab041c9d65), [`94dbd38`](https://github.com/morpho-org/sdks/commit/94dbd387337f31a522f339958881d0c5d2326af2)]:
  - @morpho-org/morpho-sdk@5.9.0
  - @morpho-org/blue-sdk-viem@5.5.0

## 1.1.0

### Minor Changes

- [#919](https://github.com/morpho-org/sdks/pull/919) [`402175b`](https://github.com/morpho-org/sdks/commit/402175b32cc37e0da9e7b33495080a695941fa71) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add canonical `vaultV1PublicAllocatorAbi` and `vaultV2BluePublicAllocatorAbi` exports plus per-chain `vaultV1PublicAllocator` and `vaultV2BluePublicAllocator` registry entries to `morpho-ts`, preserving `publicAllocatorAbi` and `publicAllocator` as deprecated V1 aliases. Move the shared `marketParamsAbi` source of truth to its `abis/marketParams` leaf export while preserving the aggregate `abis` and `blue-sdk` re-exports, and raise the `blue-sdk` peer range to the introducing `morpho-ts` minor. Add Vault V2 allocation-cap helpers and the updated `canPullFromIdle`/`canPullFromMarket`/WAD-scaled penalty config types to `blue-sdk`, accept iterable active-adapter, vault-allowlist, and reallocation-plan inputs while materializing them before repeated use, add chain-registry-backed deployless and fallback reads to `blue-sdk-viem`, and expose Vault V2 shared-liquidity discovery, planning, metrics, maximum-penalty filtering, and flat market/idle reallocations through `morpho-sdk` Blue flows.

  V2 bundles now reject chains without a registered BluePublicAllocator before exposing requirements, pull the proportional loan-token penalty through GeneralAdapter1, grant the allocator an exact non-skippable allowance from Bundler3 after first resetting it to zero, pass the configured `uint64 penalty` in calldata, and keep the nonpayable allocator calls out of `tx.value`. `VaultV2BluePublicAllocatorConfig` is hydrated as a class with exact per-call penalty calculation, `VaultV2BlueMarketPublicAllocatorConfig` computes max-in capacity from its absolute cap, and plan totals stay local to their consumers. The planner mirrors contract execution order for penalties, source deallocation, first vault accrual (including zero-elapsed loss recognition), and target allocation; freezes the resulting relative-cap denominator across later calls for that vault; separates shared-ID validation from non-shared upper-bound search, may exceed an operation's preferred ceiling when a penalty donation imposes a higher shared-cap lower bound, and conservatively omits max-failing shared-cap candidates instead of scanning non-monotonic base-unit amounts; keeps every adapter coherent with one canonical simulated state per Morpho market; preserves supplied address casing while matching vaults and adapters case-insensitively; rejects incomplete allocator snapshots instead of silently reporting no liquidity; rejects non-positive operation amounts and same-market moves across adapters; and uses the latest timestamp in its complete input snapshot by default.

  Use coherent protocol-specific names across the V1 and V2 reallocation APIs, including `VaultV1ReallocationData`, `VaultV2BlueReallocationData`, `computeVaultV1Reallocations`, `VaultV2BluePublicAllocatorOptions`, `VaultV2BluePublicAllocatorConfig`, its fetcher family, and Vault V2-prefixed Bundler actions. Add `MorphoBlue.getVaultV1ReallocationData`, `getVaultV1Reallocations`, `getVaultV2BlueReallocationData`, and `getVaultV2BlueReallocations`; preserve the published unversioned `getReallocationData` and `getReallocations` as deprecated V1 aliases. Both versioned planners reject reallocation snapshots from another chain. Keep V1's `defaultMaxWithdrawalUtilization` configurable, and add V2's scalar `maxWithdrawalUtilization` for its friendly phase while retaining the 100% adversarial fallback.

  Compatibility note: this minor intentionally accepts four breaking changes. `VaultV2MorphoMarketV1Adapter.ids()` and `VaultV2MorphoMarketV1AdapterV2.ids()` now return the labeled readonly tuple `readonly [adapterCapId: Hash, collateralCapId: Hash, adapterMarketCapId: Hash]` instead of mutable `Hash[]`, while `VaultV2MorphoVaultV1Adapter.ids()` now returns `readonly [adapterCapId: Hash]`; `MorphoBlue.withdraw`, `borrow`, and `refinance` may now return `Transaction<ERC20ApprovalAction>` from `getRequirements()` for Vault V2 penalty funding; `BlueWithdrawAction`, `BlueBorrowAction`, `BlueSupplyCollateralBorrowAction`, and `BlueRefinanceAction` now require `reallocationPenaltyAssets`; and Vault V2 reallocation discovery now accepts only zero-penalty vaults by default. Runtime ordering for `ids()` is unchanged. Consumers should spread `ids()` when a mutable array is required, handle approval transactions in exhaustive requirement consumers, set `reallocationPenaltyAssets: 0n` in handwritten V1 or no-penalty action descriptors, and explicitly set `maxPenalty` when opting into a nonzero Vault V2 allocator penalty. Explicit and hand-built penalties remain supported up to WAD (100%), preserving the existing maximum.

  Name allocation-cap helpers `adapterCapId`, `collateralCapId`, and `adapterMarketCapId`. Preserve the published `adapterId`, `collateralId`, and `marketParamsId` helpers as deprecated aliases.

  Add an explicit `MorphoBorrowWithVaultV2ReallocationsOptions` WDK opt-in for Vault V2 reallocations and their possible approval requirement while preserving the legacy Vault V1-only `MorphoBorrowOptions` input and authorization-only requirement result type. Reallocation plans must use exactly one vault version per transaction.

### Patch Changes

- Updated dependencies [[`402175b`](https://github.com/morpho-org/sdks/commit/402175b32cc37e0da9e7b33495080a695941fa71), [`007eebf`](https://github.com/morpho-org/sdks/commit/007eebf49ca9e67039eeac1445a5c74f7a64841f), [`cde4052`](https://github.com/morpho-org/sdks/commit/cde4052c5f72e8345aae1b4ae863290e7c5b7f66)]:
  - @morpho-org/blue-sdk@6.6.0
  - @morpho-org/blue-sdk-viem@5.3.0
  - @morpho-org/morpho-sdk@5.6.0

## 1.0.6

### Patch Changes

- [#914](https://github.com/morpho-org/sdks/pull/914) [`d45fffa`](https://github.com/morpho-org/sdks/commit/d45fffad3b2d6f5182b1a0d31a7d8a55cf4eaad2) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Refresh SDK dependencies and update TypeScript configuration and test helper types for TypeScript 7. No peer range widening was required; GraphQL remains on the latest compatible v16 because its direct consumers do not support v17. Remove the obsolete ox compatibility patch now fixed upstream.

- Updated dependencies [[`2c76ea5`](https://github.com/morpho-org/sdks/commit/2c76ea50ee1f29d2c3a5a74f9bddd9e34910378a)]:
  - @morpho-org/blue-sdk@6.5.0
  - @morpho-org/morpho-sdk@5.5.0

## 1.0.5

### Patch Changes

- [#866](https://github.com/morpho-org/sdks/pull/866) [`fd9809c`](https://github.com/morpho-org/sdks/commit/fd9809c7004e08c529b59399a626fef7874fbf98) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Default the shared-liquidity target utilization to 90% and deprecate all
  customization of it. This is non-breaking: the tuning surface stays in place and
  explicit overrides are still honored until the next major.

  **`@morpho-org/morpho-sdk`**:

  - `DEFAULT_SUPPLY_TARGET_UTILIZATION` and `DEFAULT_WITHDRAWAL_TARGET_UTILIZATION`
    are now both 90% (previously 90.5% and 92%). Callers that pass no explicit
    override now trigger reallocations at 90% and cap phase-1 source-market
    withdrawals at 90%. The aggressive fallback still drains to 100% as a last resort.
  - `PublicAllocatorOptions.maxWithdrawalUtilization` /
    `defaultMaxWithdrawalUtilization` and
    `ReallocationComputeOptions.supplyTargetUtilization` /
    `defaultSupplyTargetUtilization` are now `@deprecated`. They remain fully
    functional and will be removed in the next major.

  **`@morpho-org/liquidity-sdk-viem`**:

  - `LiquidityParameters` and the `LiquidityLoader` `parameters` constructor
    argument are now `@deprecated`. The source-market withdrawal ceiling defaults to
    90% and the Morpho API's `targetWithdrawUtilization` field is no longer
    consulted; explicitly passed `parameters` overrides are still honored until the
    next major.
  - The `@morpho-org/morpho-sdk` peer range moves to `^5.4.0`: the 90% default
    ceiling lives in `morpho-sdk`'s `DEFAULT_WITHDRAWAL_TARGET_UTILIZATION`, so an
    older peer would silently fall back to the previous 92% default now that the
    API value is no longer consulted.

- Updated dependencies [[`fd9809c`](https://github.com/morpho-org/sdks/commit/fd9809c7004e08c529b59399a626fef7874fbf98)]:
  - @morpho-org/morpho-sdk@5.4.0

## 1.0.4

### Patch Changes

- [#891](https://github.com/morpho-org/sdks/pull/891) [`6c14469`](https://github.com/morpho-org/sdks/commit/6c14469d3532d379139d74bcf5dd710e43544fa0) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Respect Vault V2 receive-share gates when accruing performance and management fees, including in fetched accrual state and downstream transaction share-price bounds.

- Updated dependencies [[`be008d6`](https://github.com/morpho-org/sdks/commit/be008d6ba2ad3a158b93b1cd201be8c29e56eef2), [`be008d6`](https://github.com/morpho-org/sdks/commit/be008d6ba2ad3a158b93b1cd201be8c29e56eef2), [`6c14469`](https://github.com/morpho-org/sdks/commit/6c14469d3532d379139d74bcf5dd710e43544fa0)]:
  - @morpho-org/morpho-sdk@5.3.2
  - @morpho-org/blue-sdk@6.4.0
  - @morpho-org/blue-sdk-viem@5.2.1

## 1.0.3

### Patch Changes

- [#875](https://github.com/morpho-org/sdks/pull/875) [`e3bcaf5`](https://github.com/morpho-org/sdks/commit/e3bcaf59b7a774996f02d9ba5e97365405c692bb) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Consolidate Vault, Blue, and Midnight scalar input validation into two protocol-agnostic errors: `NegativeInputError` for inputs that must be non-negative and `NonPositiveInputError` for inputs that must be positive. Both errors expose the invalid `field` and `value` as readonly properties.

  This replaces the operation-specific scalar-bound error implementations with deprecated aliases to the two canonical classes, preserving imports and `instanceof` checks during the deprecation window:

  - `NonPositiveAssetAmountError`, `NonPositiveSharesAmountError`, `NonPositiveMaxSharePriceError`, `ZeroDepositAmountError`, `NonPositiveBorrowAmountError`, `ZeroCollateralAmountError`, `NonPositiveReallocationAmountError`, `NonPositiveRepayAmountError`, `NonPositiveRepayMaxSharePriceError`, `NonPositiveWithdrawCollateralAmountError`, `ZeroSupplyAmountError`, and `NonPositiveWithdrawAmountError` alias `NonPositiveInputError`.
  - `NegativeSlippageToleranceError`, `NegativeNativeAmountError`, `NegativeReallocationFeeError`, `NonPositiveMinBorrowSharePriceError`, `NegativeSupplyAmountError`, `NegativeSupplyMaxSharePriceError`, `NegativeWithdrawMinSharePriceError`, `NegativeMinSharePriceError`, `NegativeBorrowSharesError`, and `NegativeMaxRepaySharePriceError` alias `NegativeInputError`.

  The previously deprecated `NonPositiveTransferAmountError` and `NativeAmountExceedsTransferAmountError` exports are removed. The unreleased Midnight-specific scalar errors are superseded directly by the canonical errors.

  Compatibility warning (acknowledged): this minor release intentionally changes the constructor signatures, constructor identity, and `name` property observed through the deprecated aliases. Negative values previously matched by a legacy `NonPositive*Error` may now match `NegativeInputError` instead. It also removes the two previously deprecated exports named above. These compatibility risks are explicitly accepted for this release despite their normally breaking nature.

  Consumers should replace handlers for these classes with the shared input error matching the documented constraint of each field.

  State-independent validation is now repeated at both public boundaries: Blue entities and pure actions reject the same malformed scalar modes and reallocations, while Midnight entities and pure actions reject the same malformed amounts, market chains, collateral indexes, and empty offer submissions.

  Patch maintained direct dependents so their published releases resolve and are validated against this `@morpho-org/morpho-sdk` minor. The existing `^5.0.0` peer range in `@morpho-org/liquidity-sdk-viem` already accepts the new v5 minor and does not require widening.

  Domain-specific errors for conflicting modes, mismatched data, exceeded balances, unsupported native assets, and unsafe positions remain unchanged.

- Updated dependencies [[`e7578c3`](https://github.com/morpho-org/sdks/commit/e7578c3c205c3559bf1b7498030d818a0cc04220), [`e3bcaf5`](https://github.com/morpho-org/sdks/commit/e3bcaf59b7a774996f02d9ba5e97365405c692bb)]:
  - @morpho-org/morpho-sdk@5.3.0

## 1.0.2

### Patch Changes

- [#862](https://github.com/morpho-org/sdks/pull/862) [`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Fix published CJS/ESM package entrypoint metadata so legacy main/type resolution and conditional exports point at built files.

- Updated dependencies [[`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57)]:
  - @morpho-org/blue-sdk@6.3.1
  - @morpho-org/blue-sdk-viem@5.1.3
  - @morpho-org/morpho-sdk@5.1.2

## 1.0.1

### Patch Changes

- [#840](https://github.com/morpho-org/sdks/pull/840) [`878a5bc`](https://github.com/morpho-org/sdks/commit/878a5bc4a442d677637497f30378f28fa32ac38c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add native (wNative) wrapping to the Blue repay flows and reshape their amount args, matching the `blueSupply` devex.

  `MorphoBlue.repay` / `repayWithdrawCollateral` (entity) now take:

  - **assets mode** — `{ amount, nativeAmount? }`. Additive like `blueSupply`: the repaid assets are `amount + nativeAmount`, the ERC-20 pulled is `amount`, and `nativeAmount` is wrapped into wNative.
  - **shares mode** — `{ shares, nativeAmount? }`. Repays exact shares; the entity derives the ERC-20 pulled as `toBorrowAssets(shares) − nativeAmount` from live market state, wraps `nativeAmount`, and skims residual loan tokens back to `receiver`.

  `blueRepay` / `blueRepayWithdrawCollateral` (action) take a **flat, pre-resolved** shape `{ amount?, shares?, nativeAmount?, transferAmount }` — the action does no amount arithmetic. Assets mode repays `transferAmount` (= `amount + nativeAmount`) and pulls `amount`; shares mode repays `shares` and pulls `transferAmount` ERC-20 (already net of native).

  `nativeAmount` requires the market's loan token to be the chain's wNative. A fully-native repay pulls no ERC-20 and emits no approval requirement.

  **Breaking changes (migration):**

  - Assets mode renames `assets` → `amount`: replace `repay({ assets })` with `repay({ amount })`.
  - The action args of `blueRepay` / `blueRepayWithdrawCollateral` are now the flat `RepayActionAmountArgs` (`{ amount?, shares?, nativeAmount?, transferAmount }`) instead of `{ assets, shares, transferAmount }`. Assets mode: pass `{ amount, transferAmount: amount + nativeAmount }`. Shares mode: pass `{ shares, transferAmount }` where `transferAmount` is the ERC-20 to pull (net of native).
  - `RepayAmountArgs` is no longer a deprecated alias of `AssetsOrSharesArgs`; it is now the native-aware repay union (entity surface, `DepositAmountArgs | { shares }`). A new `RepayActionAmountArgs` is the flat action-layer shape. `AssetsOrSharesArgs` is unchanged and still used by `withdraw`.
  - The `validateRepayParams` helper is removed; amount resolution now lives in the entity, and the action validates only its cheap invariants. Negative repay amounts are rejected consistently: a negative `amount` (assets mode) or a negative shares-mode `transferAmount` now throws `NonPositiveRepayAmountError` from both `getRequirements` and `buildTx`, instead of the entity leaking a negative approval.
  - New exported error `NativeAmountExceedsTransferAmountError`, thrown when a shares-mode `nativeAmount` exceeds the loan assets to repay. The action layer validates its pre-resolved funding: assets mode requires `transferAmount === amount + nativeAmount` (`TransferAmountNotEqualToAssetsError`), shares mode requires positive funding (`transferAmount + nativeAmount > 0n`). `NonPositiveTransferAmountError` is retained as exported API but no longer thrown (deprecated, slated for removal in a future major).

  `@morpho-org/wdk-protocol-lending-morpho-evm` is updated to the renamed `amount` field for its Morpho repay path.

  `@morpho-org/liquidity-sdk-viem` bumps its `@morpho-org/morpho-sdk` peer dependency range to `^5.0.0` to track the new major.

- Updated dependencies [[`878a5bc`](https://github.com/morpho-org/sdks/commit/878a5bc4a442d677637497f30378f28fa32ac38c)]:
  - @morpho-org/morpho-sdk@5.1.0

## 1.0.0

### Major Changes

- [#829](https://github.com/morpho-org/sdks/pull/829) [`4d85d35`](https://github.com/morpho-org/sdks/commit/4d85d3579ce03669ddd6d40b02c6490c907b9b77) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Rename Blue requirement entrypoints and isolate Blue-specific requirement modules.

  The public GeneralAdapter requirement entrypoint is now `getGeneralAdapterRequirements`, and `getMorphoAuthorizationRequirement` is now `getBlueAuthorizationRequirement`. GeneralAdapter token permit requirement entrypoints are exported as `getGeneralAdapterRequirementsPermit` and `getGeneralAdapterRequirementsPermit2`, and the Permit2 approval encoder is exported as `encodeErc20Permit2Approve`. Protocol-agnostic approval and EIP-2612 encoding utilities remain exported from the common requirements barrel.

  Token signature requirement callers now pass the supported spender explicitly to `encodeErc20Permit`, while ERC-20 permit and approval encoding reject spenders outside the supported chain registry entries for the target chain.

  Token-pull builders now preserve Permit2 transfer routing even when the existing Permit2-managed allowance is already sufficient and no fresh Permit2 signature requirement is returned.

  High-level `buildTx` flows that pull tokens now reject unsigned transfers until `getRequirements()` has resolved whether to route through ERC-20 allowance or Permit2 allowance.

  Blue authorization requirement metadata is now protocol-prefixed as `BlueAuthorizationAction` with `action.type === "blueAuthorization"`. The previous `MorphoAuthorizationAction` type, `"morphoAuthorization"` discriminator, and `isRequirementAuthorization` guard are removed in favor of `isRequirementBlueAuthorization`.

  DAI-specific permit support is removed from maintained Morpho SDK action-flow surfaces. DAI now follows the same token-pull policy as other tokens that are incompatible with the SDK's standard ERC-2612 encoder: Blue requirement flows route DAI to Permit2, or to classic approval when Permit2 is unavailable, even when `useSimplePermit` is enabled and `nonces(owner)` is readable. The `getDaiPermitTypedData` re-export is removed from `@morpho-org/morpho-sdk/utils`.

  Update the WDK Morpho lending adapter to consume the renamed Blue authorization action metadata.

  Update `@morpho-org/liquidity-sdk-viem` to accept the new `@morpho-org/morpho-sdk` peer major used for reallocation data helpers.

### Minor Changes

- [#833](https://github.com/morpho-org/sdks/pull/833) [`e99bd39`](https://github.com/morpho-org/sdks/commit/e99bd39c760ead2779bf72ffa39ef3d93ae258f4) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add offchain `setAuthorizationWithSig` support for Morpho Blue bundled paths and switch entity `buildTx` to accept an array of signatures.

  When the client opts into offchain signatures (`supportSignature: true`), `getRequirements()` on the authorization-bearing Blue paths (`borrow`, `withdraw`, `supplyCollateralBorrow`, `repayWithdrawCollateral`, `refinance`) now returns a signable `Requirement` instead of a standalone `setAuthorization` transaction. Signing it yields an `AuthorizationRequirementSignature` that `buildTx` folds into the bundle as a `setAuthorizationWithSig` call, so GeneralAdapter1 is authorized in-bundle with no separate onchain transaction.

  **Breaking:** every entity `buildTx` now accepts an array of signatures (`buildTx(signatures?: readonly RequirementSignature[])`) instead of a single optional signature. Pass `buildTx([permitSignature])` where you previously passed `buildTx(permitSignature)`; combine the permit and authorization signatures in the same array for paths that need both (e.g. `supplyCollateralBorrow`). The array is split internally via the new `selectRequirementSignatures` helper (built on the `isPermitSignature` / `isAuthorizationSignature` type guards). `RequirementSignature` is now the discriminated union `PermitRequirementSignature | AuthorizationRequirementSignature`, and `Requirement<T>` is generic over the signature it produces.

  **Hardening of the signature array:** `buildTx` now rejects a `signatures` array that carries more than one signature of the same kind, or a signature kind the path does not consume, instead of silently keeping only the first — surfaced as the new `AmbiguousRequirementSignaturesError` / `UnexpectedRequirementSignatureError`. The authorization path is also pinned to the chain's GeneralAdapter1: `getBlueAuthorizationAction(chainId, signature)` now takes the `chainId` and throws `BundlerErrors.UnexpectedSignature` unless `authorized` is exactly GeneralAdapter1, so a bundle can never grant Morpho operator rights to an unintended address.

  New public surface: `AuthorizationAction`, `AuthorizationSignatureArgs`, `AuthorizationRequirementSignature`, `PermitRequirementSignature`, `isPermitSignature`, `isAuthorizationSignature`, `selectRequirementSignatures`, `SelectedRequirementSignatures`, `encodeBlueSignatureAuthorization`, `getBlueAuthorizationAction` (now `(chainId, signature)`), the `morphoSetAuthorizationWithSig` bundler action, `BundlerErrors.UnexpectedSignature`, `AmbiguousRequirementSignaturesError`, and `UnexpectedRequirementSignatureError`. `getBlueAuthorizationRequirement` gains a `supportSignature` option.

  **Breaking rename:** the previously-exported `getRequirementsAction` helper is renamed to `getTokenRequirementActions` and exported from the signature action surface. Its return type is `Action[]`; the new name reflects that it encodes the token permit / permit2 requirement into a list of bundler actions. Update imports of `getRequirementsAction` to `getTokenRequirementActions`.

  `@morpho-org/wdk-protocol-lending-morpho-evm` is updated to pass single signatures as arrays to `buildTx` and widens `getBorrowRequirements` to surface the new signable authorization requirement. `MorphoBorrowOptions` gains a `requirementSignature` field, plumbed through `borrow` / `quoteBorrow`, so a signed authorization fetched via `getBorrowRequirements` (when `supportSignature: true`) can be folded into the bundle as `setAuthorizationWithSig` instead of requiring a separate `setAuthorization` transaction.

  `@morpho-org/liquidity-sdk-viem` bumps its `@morpho-org/morpho-sdk` peer-dependency range to `^5.0.0` to track the new major (the previous `^3.0.0` range no longer matched the published version).

### Patch Changes

- [#712](https://github.com/morpho-org/sdks/pull/712) [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4) Thanks [@0xbulma](https://github.com/0xbulma)! - Move shared Blue and Midnight SDK primitives to `@morpho-org/morpho-ts`: chain metadata, address/deployment registries, fixed-point math helpers, shared bigint types, typed registry/math errors, `ORACLE_PRICE_SCALE`, `assertNonNegative`, and `_try`.

  Expose shared ABI literals through `@morpho-org/morpho-ts/abis` so root utility imports do not load the ABI table.

  Model addresses as a unified flat Morpho registry so Blue and Midnight addresses live on the same chain entry and resolve through the protocol-agnostic `getChainAddresses`, `getChainAddress`, and `registerCustomAddresses` helpers.

  Keep `@morpho-org/blue-sdk` compatible by re-exporting the extracted chain, address, math, `_try`, and error surfaces from `@morpho-org/morpho-ts`, and remove the now-unused lodash registry merge dependencies from `@morpho-org/blue-sdk`.

  Expose the shared address registry helpers and registry types through `@morpho-org/morpho-sdk` so integrators can import the cross-protocol address surface from the main SDK package.

  Update maintained dependents of `@morpho-org/blue-sdk` and `@morpho-org/morpho-ts`, including peer dependents, so published packages resolve the extracted shared primitives used by the Blue SDK compatibility layer.

- [#823](https://github.com/morpho-org/sdks/pull/823) [`e0208c2`](https://github.com/morpho-org/sdks/commit/e0208c299fa68552cc2b93adbd93b5d30ecaff5c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix the deployless `GetVault` query reverting on all MetaMorpho vaults.

  `fetchVault` (and `fetchAccrualVault`) silently fell back to multicall because the deployless query reverted while decoding the EIP-5267 domain: reading the high-level `eip712Domain()` struct return hits a Solidity via-IR decoding regression that reverts on valid domains. The query now decodes the raw `eip712Domain()` returndata as a tuple, the same workaround already used by `GetToken`. `deployless: "force"` no longer throws and the deployless fast path is restored (one RPC round-trip instead of a full multicall).

  The deployless query now also reads `lostAssets` (MetaMorpho V1.1), so the deployless and multicall paths return identical `Vault` state.

- [#846](https://github.com/morpho-org/sdks/pull/846) [`6cac91f`](https://github.com/morpho-org/sdks/commit/6cac91f546db8cfe42bb1e9c103028db59c41429) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Refresh the WDK runtime dependency pins to the latest age-eligible 1.x beta releases as part of the weekly non-deprecated SDK dependency update.

  No peer range widening or source compatibility changes were required for this package.

- [#808](https://github.com/morpho-org/sdks/pull/808) [`c5b2752`](https://github.com/morpho-org/sdks/commit/c5b2752c69f1af6e0e087abc3e9e0f68c8f1f383) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Refresh non-deprecated SDK dependencies.

  - Update runtime dependencies in `@morpho-org/wdk-protocol-lending-morpho-evm`.

- Updated dependencies [[`1848eb4`](https://github.com/morpho-org/sdks/commit/1848eb47e794acbf50eedd4a10eb51fee8576a1b), [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1), [`4d85d35`](https://github.com/morpho-org/sdks/commit/4d85d3579ce03669ddd6d40b02c6490c907b9b77), [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4), [`e0208c2`](https://github.com/morpho-org/sdks/commit/e0208c299fa68552cc2b93adbd93b5d30ecaff5c), [`e99bd39`](https://github.com/morpho-org/sdks/commit/e99bd39c760ead2779bf72ffa39ef3d93ae258f4), [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb), [`cdff8c4`](https://github.com/morpho-org/sdks/commit/cdff8c458445d4ad7ff596ec316a5a8e8c0a12f3)]:
  - @morpho-org/morpho-sdk@5.0.0
  - @morpho-org/blue-sdk-viem@5.1.2
  - @morpho-org/blue-sdk@6.3.0

## 0.0.6

### Patch Changes

- [#752](https://github.com/morpho-org/sdks/pull/752) [`229fa2e`](https://github.com/morpho-org/sdks/commit/229fa2ed33e2a55fc597dca96220ec4666fc481c) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add Morph and MegaETH chain metadata, deployment addresses, deployment block lower bounds, and wrapped-native mappings.

  Patch maintained packages that depend directly on `@morpho-org/blue-sdk` so their latest releases resolve the new address registry.

- [#767](https://github.com/morpho-org/sdks/pull/767) [`ce4f5dc`](https://github.com/morpho-org/sdks/commit/ce4f5dc855b3d28d5d5f4f9857e6a7b0670fdb59) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Track the `morpho-sdk` `MarketV1` → `Blue` rename: the internal Morpho market entity is now obtained via `client.blue(...)` instead of `client.marketV1(...)`. No public API change.

- [#763](https://github.com/morpho-org/sdks/pull/763) [`d79a788`](https://github.com/morpho-org/sdks/commit/d79a7884bdf7a7eed7c38efa4e8456b859e2bc4f) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Consume `@morpho-org/morpho-sdk` through the viem extension (`client.extend(morphoViemExtension(...)).morpho`) instead of the removed `MorphoClient` class. No change to the protocol adapter's public behavior.

- [#782](https://github.com/morpho-org/sdks/pull/782) [`bb82f64`](https://github.com/morpho-org/sdks/commit/bb82f6488986e91b228469dca12444a962922c84) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Refresh direct runtime dependencies as part of the weekly SDK dependency update.

  Updated the WDK wallet/runtime dependencies for `@morpho-org/wdk-protocol-lending-morpho-evm`. Peer dependency ranges did not require widening for the updated devDependencies. Deprecated packages stayed frozen. The Biome schema was synchronized with the updated Biome devDependency, and checksum-address lint refreshed `@morpho-org/blue-sdk-viem` source examples for the updated `viem` checksum output.

- Updated dependencies [[`229fa2e`](https://github.com/morpho-org/sdks/commit/229fa2ed33e2a55fc597dca96220ec4666fc481c), [`ce4f5dc`](https://github.com/morpho-org/sdks/commit/ce4f5dc855b3d28d5d5f4f9857e6a7b0670fdb59), [`d79a788`](https://github.com/morpho-org/sdks/commit/d79a7884bdf7a7eed7c38efa4e8456b859e2bc4f), [`fab0186`](https://github.com/morpho-org/sdks/commit/fab018666faef372a7f695edcd4b54e658f73118), [`bb82f64`](https://github.com/morpho-org/sdks/commit/bb82f6488986e91b228469dca12444a962922c84)]:
  - @morpho-org/blue-sdk@6.2.0
  - @morpho-org/morpho-sdk@4.0.0
  - @morpho-org/blue-sdk-viem@5.1.1

## 0.0.5

### Patch Changes

- [#746](https://github.com/morpho-org/sdks/pull/746) [`401cf32`](https://github.com/morpho-org/sdks/commit/401cf3244b32fcb00f6c7676b2a43e34a0283cad) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add Arc chain metadata, deployment addresses, deployment block lower bounds, and native-token mapping.

  Patch maintained packages that depend directly on `@morpho-org/blue-sdk` so their latest releases resolve the new address registry.

- Updated dependencies [[`401cf32`](https://github.com/morpho-org/sdks/commit/401cf3244b32fcb00f6c7676b2a43e34a0283cad), [`738421e`](https://github.com/morpho-org/sdks/commit/738421e4a428ce361d2fe551746b0c406a0fe31f), [`95b07ef`](https://github.com/morpho-org/sdks/commit/95b07ef56b8146f1084a35834243df4a7399a51d), [`43e6cfc`](https://github.com/morpho-org/sdks/commit/43e6cfcf7eaab0355dccbe3f9f55c59cdac72f0a), [`797928c`](https://github.com/morpho-org/sdks/commit/797928cd09234c98ac3259f7a07e7961eb670755)]:
  - @morpho-org/blue-sdk@6.1.0
  - @morpho-org/morpho-sdk@3.1.1
  - @morpho-org/blue-sdk-viem@5.1.0

## 0.0.4

### Patch Changes

- [#742](https://github.com/morpho-org/sdks/pull/742) [`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fix npm source metadata by publishing full repository URLs and monorepo package directories.

- [#717](https://github.com/morpho-org/sdks/pull/717) [`3035fb0`](https://github.com/morpho-org/sdks/commit/3035fb0864857db8434805eeb0076acc8e6eae90) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Align the package on the monorepo conventions: migrate sources and tests from JavaScript + JSDoc to TypeScript (`src/index.ts`, `src/morpho-presets.ts`, `src/morpho-protocol-evm.ts`, colocated `src/morpho-protocol-evm.test.ts`, `tests/integration/module.test.ts`), drop the hand-written `types/` declaration directory, replace the legacy `tsconfig.json` with the standard root-extending pair plus dual ESM/CJS `tsconfig.build.{esm,cjs}.json`, restructure `package.json` to use `main: src/index.ts` and `publishConfig.exports` for dual publish, and re-enable Biome on the package (`biome.json` no longer skips it). The published surface and runtime behaviour are unchanged: `default` and named `MorphoProtocolEvm` exports, the `bare` runtime entry, the `MORPHO_VAULT_PRESETS`/`MORPHO_MARKET_PRESETS` tables, and every method signature stay byte-compatible — only the source language and build pipeline change.

- Updated dependencies [[`49b24e7`](https://github.com/morpho-org/sdks/commit/49b24e7e8ffc9e1ff6ea1381b81873de7cccdd83), [`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7), [`49b24e7`](https://github.com/morpho-org/sdks/commit/49b24e7e8ffc9e1ff6ea1381b81873de7cccdd83)]:
  - @morpho-org/morpho-sdk@3.1.0
  - @morpho-org/blue-sdk@6.0.1
  - @morpho-org/blue-sdk-viem@5.0.1

## 0.0.3

### Patch Changes

- Updated dependencies [[`42c27ae`](https://github.com/morpho-org/sdks/commit/42c27ae6cdc6c58426b1d08e6646fd91886a46c0), [`42c27ae`](https://github.com/morpho-org/sdks/commit/42c27ae6cdc6c58426b1d08e6646fd91886a46c0), [`42c27ae`](https://github.com/morpho-org/sdks/commit/42c27ae6cdc6c58426b1d08e6646fd91886a46c0)]:
  - @morpho-org/morpho-sdk@3.0.0

## 0.0.2

### Patch Changes

- [#680](https://github.com/morpho-org/sdks/pull/680) [`0ff6191`](https://github.com/morpho-org/sdks/commit/0ff619140fcf6c1367662610ac5ebde602be29fe) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Bump pinned `@tetherto/*` runtime dependencies to the latest 1.x betas: `@tetherto/wdk-wallet` `1.0.0-beta.7` → `1.0.0-beta.8`, `@tetherto/wdk-wallet-evm` `1.0.0-beta.11` → `1.0.0-beta.12` (kept on the 1.x track; `2.0.0-rc.1` is the next major and out of scope). Also bumps the `viem` devDependency floor from `^2.49.3` to `^2.50.4` so the lockfile picks up the latest 2.x release; the `^2.0.0` peer range is unchanged. `cross-env@^7.0.3` and `jest@^29.7.0` are already at the latest release on their respective majors.

- [#680](https://github.com/morpho-org/sdks/pull/680) [`0ff6191`](https://github.com/morpho-org/sdks/commit/0ff619140fcf6c1367662610ac5ebde602be29fe) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Migrate `@morpho-org/wdk-protocol-lending-morpho-evm` into the `morpho-org/sdks` monorepo (TIB-2026-05-18). The package keeps its published name and public API unchanged; ownership, releases, and security review now follow the monorepo's Changesets + Cantina cadence. Workspace `@morpho-org/*` dependencies are now resolved via `workspace:^` ranges, and the existing jest unit + Anvil-fork integration suites run in CI on every push.

  **Note for downstream consumers:** `viem` moves from `dependencies` to `peerDependencies` (`^2.0.0`) to align with the rest of the monorepo's framework adapters. Consumers who already pull `@morpho-org/morpho-sdk` are unaffected since it already requires viem as a peer; any consumer that installed this package without viem will now need to add it explicitly. The dead per-package `overrides` block (axios bump for `@gelatonetwork/relay-sdk`) is removed — it had no effect at the sub-package level under pnpm and was already not applied in this monorepo's lockfile.

- [#680](https://github.com/morpho-org/sdks/pull/680) [`0ff6191`](https://github.com/morpho-org/sdks/commit/0ff619140fcf6c1367662610ac5ebde602be29fe) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Address Codex review feedback on the package migration:

  - Reject unsafe number amounts in `supply`/`withdraw`/`borrow`/`repay` inputs. When callers pass `amount` or `nativeAmount` as a `number` above `Number.MAX_SAFE_INTEGER`, JavaScript may already have rounded the value before `BigInt(amount)` ran, so the SDK could build a transaction for a different amount than requested. The normalizer now throws `'<field>' must be a safe integer; pass a bigint for values above Number.MAX_SAFE_INTEGER.` for those inputs.
  - Stop declaring the whole package as side-effect-free. `bare.js` has a top-level `import 'bare-node-runtime/global'` that installs runtime globals, and a blanket `"sideEffects": false` could let bundlers drop that polyfill. The field is now `"sideEffects": ["./bare.js"]`.
  - Pin `bare-node-runtime` to the exact `1.3.1` rather than `^1.1.4`. `bare.js` runs `import 'bare-node-runtime/global'` at module load, so a floating range could pull unreviewed upstream releases into consumers and change runtime behavior without a repo change.
