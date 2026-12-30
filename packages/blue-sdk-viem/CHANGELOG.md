# @morpho-org/blue-sdk-viem

## 7.11.0

### Minor Changes

- `isTransportError` recognizes an HTTP 408, 429 or 5xx response whose body is a JSON-RPC error. The SDK could take such a provider failure for a contract revert: `fetchMarket` returned a market without its `price`, `fetchToken` returned a token without its `name` or threw `UnknownTokenError`, and `getRequirements()` asked for an approval instead of a permit. These reads now reject with viem's error, as for any other provider failure, and a deployless query that fails this way is no longer retried as separate reads. This needs viem 2.57.12 or later, which reports the status of such a response.

## 7.10.1

### Patch Changes

- `VaultV2Errors.UnsupportedLiquidityAdapter` takes an optional second `factory` argument, exposed as the readonly `factory` field. When it is set, the message names that factory and says the SDK can't compute `maxDeposit` for adapters from it. `VaultV2MorphoMarketV1Adapter` and `AccrualVaultV2MorphoMarketV1Adapter` gain an optional readonly `factory` field, kept by `accrueInterest`. `AccrualVaultV2.maxDeposit` passes the liquidity adapter's `factory` to the error when the vault's liquidity adapter is a first-generation `MorphoMarketV1Adapter`, which the SDK does not support as a liquidity adapter.

  The `@morpho-org/blue-sdk-viem` fetchers that hydrate a first-generation `MorphoMarketV1Adapter` (`fetchVaultV2MorphoMarketV1Adapter`, `fetchVaultV2Adapter`, `fetchAccrualVaultV2Adapter` and `fetchAccrualVaultV2`) set its `factory` to the chain's registered `morphoMarketV1AdapterFactory`, which they already check created the adapter. No extra call is made.

  `@morpho-org/morpho-sdk` keeps the adapter's `factory` when it clones Vault V2 adapters for BluePublicAllocator reallocation data.

- `UnsupportedVaultV2AdapterError` takes an optional second `factory` argument, exposed as the readonly `factory` field: the address the adapter's own `factory()` returns, which nothing verifies. Its message names that factory when known.

  When `fetchVaultV2`, `fetchAccrualVaultV2`, `fetchVaultV2Adapter` or `fetchAccrualVaultV2Adapter` in `@morpho-org/blue-sdk-viem` throws `UnsupportedVaultV2AdapterError`, the message now says how to fix the read: a MorphoVaultV1 liquidity adapter is read only when the vault's liquidity data is empty, and any other adapter needs an upgraded SDK or a factory registered for the chain. Before throwing, these fetchers read the adapter's `factory()` with CCIP-Read disabled: at the block `fetchAccrualVaultV2` pinned for its sequential reads, otherwise with the caller's block parameters, so with a moving tag such as `latest` the read can land on a later block. The error's `cause` is the original rejection. The read is best-effort: if it fails for any reason, the error is thrown without the factory, so these fetchers fail with the same error classes as before. Reads that succeed, including a fee wrapper whose wrapped vault uses an unsupported adapter, make no extra call. With `@morpho-org/blue-sdk` older than this release, the error is thrown without the factory.

- Updated dependencies
  - @morpho-org/morpho-ts@4.11.0
  - @morpho-org/blue-sdk@8.9.0

## 7.10.0

### Minor Changes

- Report deposit and withdraw capacity for Vault V2 fee wrappers, whose `MorphoVaultV1Adapter` wraps another Vault V2.

  - `blue-sdk`: `AccrualVaultV2MorphoVaultV1Adapter` takes an optional fourth constructor argument and exposes it as `accrualVaultV2`, the wrapped Vault V2's capacity state. When it is set, the adapter's `maxDeposit` and `maxWithdraw` delegate to that vault (its idle assets, liquidity adapter and allocation caps) instead of returning zero, and `accrueInterest` accrues it to the requested timestamp. Until the adapter is accrued, withdraw capacity values the shares at the onchain redeemable value in `underlyingVaultV2Assets`; after `accrueInterest`, at the projected wrapped vault. Valuation still uses `underlyingVaultV2Assets`. Without it, capacity stays zero as before.
  - `blue-sdk-viem`: `fetchAccrualVaultV2` reads the Vault V2 wrapped by the liquidity adapter at the same block, in both the deployless and the direct-read paths, so `AccrualVaultV2.maxDeposit` and `maxWithdraw` reflect the wrapped vault's capacity. It reads one level only. A wrapped vault whose read reverts, with an unsupported adapter, with a legacy `MorphoMarketV1Adapter` liquidity adapter, or with a send or receive gate that blocks or reverts for the wrapper's adapter, keeps the earlier zero capacity instead of failing the read, and so does a `pending` read. `safe`, `finalized` and `earliest` tags are now resolved to one block number on the direct-read path and for fee wrappers. Requires the matching `blue-sdk` release to take effect.
  - `morpho-sdk`, `evm-simulation`, `calldata-verifier` and `wdk-protocol-lending-morpho-evm`: depend on the updated `blue-sdk` and `blue-sdk-viem`, so `vaultV2().getData()` and the other Vault V2 reads report fee wrapper capacity.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.9.0
  - @morpho-org/blue-sdk@8.8.0

## 7.9.0

### Minor Changes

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

- Updated dependencies
  - @morpho-org/morpho-ts@4.8.0
  - @morpho-org/blue-sdk@8.7.0

## 7.8.0

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.6.0-0`, the first release line with both the Vault V2 Midnight adapter classes and nested Vault V2 snapshot support.
- Stop defaulting to the older Base Vault V2 Midnight adapter factory and its rate and price ratifiers. Their addresses remain optional and their ABIs are still available. To fetch a Midnight adapter, register the address of a compatible factory with `registerCustomAddresses`; without one, the dedicated fetchers return a typed `UnknownFactory` error. Fork fixtures register a test-only factory address.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base Midnight address is unchanged. Fork fixtures install a test factory; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/blue-sdk@8.6.0
  - @morpho-org/morpho-ts@4.6.0

## 7.8.0-next.1

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.6.0-0`, the first release line with both the Vault V2 Midnight adapter classes and nested Vault V2 snapshot support.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/blue-sdk@8.6.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.4

## 7.8.0-next.0

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.6.0-0`, the first release line with both the Vault V2 Midnight adapter classes and nested Vault V2 snapshot support.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/blue-sdk@8.6.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.3

## 7.7.0

### Minor Changes

- Fix Vault V2 snapshots failing when a MorphoVaultV1Adapter wraps a factory-registered Vault V2.
  The adapter exposes its onchain asset value at the read block as `underlyingVaultV2Assets`.
  This value is not projected to future blocks and does not establish liquidity or validate the nested vault's deposit safety. Parents whose liquidity adapter wraps a Vault V2 report zero deposit capacity and withdrawals limited to the parent's idle assets.
  For these adapters, read `underlyingVaultV2Assets` instead of `accrualVaultV1`, which throws `VaultV2Errors.UnderlyingVaultIsVaultV2`.
  The `@morpho-org/blue-sdk` peer range for `@morpho-org/blue-sdk-viem` is now `^8.5.0` (minimum 8.5.0), which supports the adapter constructor that accepts this snapshot. Projects that must stay on an older `@morpho-org/blue-sdk` should pin `@morpho-org/blue-sdk-viem@~7.6`.

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk@8.5.0

## 7.7.0-next.1

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.5.0-0`, the first release line with the Vault V2 Midnight adapter classes.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/blue-sdk@8.5.0-next.2
  - @morpho-org/morpho-ts@4.6.0-next.2

## 7.7.0-next.0

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.5.0-0`, the first release line with the Vault V2 Midnight adapter classes.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/blue-sdk@8.5.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.1

## 7.6.0

### Minor Changes

- Vault V2 fallback reads keep required-state and share-token metadata requests concurrent, but required-state errors take precedence over non-transport metadata errors when both fail. Unless a metadata read first fails with a transport error (such as HTTP 429), a code-less vault therefore rejects with `ContractFunctionExecutionError` regardless of response order. Metadata transport errors propagate immediately; other metadata errors still propagate when required-state reads succeed.

### Patch Changes

- Run deployless queries through runtime bytecode state overrides to avoid EIP-170 return-size limits and reduce execution gas. Providers that do not support state overrides retain the creation-bytecode fallback.

  The state-override attempt has a 5 s deadline. After that deadline, the read retries with creation bytecode and races its outcome against a successfully decoded late override result. If the override succeeds before creation settles, its result is returned, even if creation would fail. Late override rejections, empty results and reverts never replace the creation outcome. Once creation settles, later override results are ignored for the read, but still update their own verdict as before. This race also applies to reads with caller state overrides. Creation results remain limited to 24,576 bytes; when creation wins with a size-limit failure, default mode falls back to direct reads, while `deployless: "force"` throws.

  A transport `TimeoutError` raised on the state-override attempt retries the creation-bytecode call once without caching an unsupported verdict; any error from that retry, timeouts included, propagates as before.

  Reads with non-empty caller state overrides still retry creation bytecode when eligible, but never write a client-wide unsupported verdict, including on deadline expiry. On a provider that hangs on overrides, such reads therefore pay the 5 s deadline on every read unless a plain read has already set the client's verdict.

  Unsupported overrides are remembered per client for ten minutes. Empty results and the override deadline are cached immediately. RPC rejections and data-less reverts are cached only if creation bytecode succeeds or fails differently; the same query revert on both paths leaves overrides enabled. Subsequent reads on that client skip directly to creation bytecode until the verdict expires, avoiding repeated failed attempts in nested reads. Concurrent queries already in progress may each pay one attempt. Decoded override reverts and transport failures such as rate limits, server errors and transport timeouts do not cache an unsupported verdict. A hanging provider adds up to 5 s for the initial attempt, not each subsequent read during the cache interval.

  A deadline verdict is provisional: if the original, uncancelled override later returns successfully decoded data, its own verdict is cleared immediately. A deadline does not replace another read's still-active verdict. A timed-out probe sharing a deadline may clear that deadline's provisional verdict or its subsequent transport backoff on late decoded success, but its failures cannot shorten the other probe's verdict. An on-time decoded success from a plain probe also clears a provisional or backoff verdict written while it was in flight, but never a definitive verdict; reads with non-empty caller overrides do not clear verdicts. Definitive verdicts remain protected; late settlements cannot clear unrelated deadlines. A late non-timeout transport error (such as a rate limit, server error or closed socket) replaces its own verdict with a 30 s backoff capped at the original expiry, suppressing repeated probes during transient failures without renewing expired verdicts. Late empty results, data-less or decoded reverts, and transport timeouts retain the full ten-minute verdict. Providers whose override calls never settle retain the same deadline, fallback and cache behavior.

## 7.6.0-next.2

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.5.0-0`, the first release line with the Vault V2 Midnight adapter classes.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/blue-sdk@8.5.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.0

## 7.6.0-next.1

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.4.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.4.0-0` (8.4.0 and its `8.4.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.3.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  The Base `midnightAdapterFactory` registry entry still points at the pre-audit factory, which lacks `isCreated`; fetching adapters from that factory fails until the frozen factory is deployed and registered. `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.4.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.4.0-0`, the first release line with the Vault V2 Midnight adapter classes.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Align morpho-ts peers with the 4.5.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.5.0-0`, accepting the planned `4.5.0-next` prereleases while rejecting stable 4.4.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.4.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.5.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.5 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts the matching Blue SDK 8.4, Test 2.14 and Midnight SDK 2.7 prereleases without dropping its older stable peer alternatives.

- Updated dependencies
  - @morpho-org/morpho-ts@4.5.0-next.1
  - @morpho-org/blue-sdk@8.4.0-next.1

## 7.6.0-next.0

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.4.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.4.0-0` (8.4.0 and its `8.4.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.3.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  The Base `midnightAdapterFactory` registry entry still points at the pre-audit factory, which lacks `isCreated`; fetching adapters from that factory fails until the frozen factory is deployed and registered. `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.4.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.4.0-0`, the first release line with the Vault V2 Midnight adapter classes.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Align morpho-ts peers with the 4.5.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.5.0-0`, accepting the planned `4.5.0-next` prereleases while rejecting stable 4.4.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.4.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.5.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.5 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts the matching Blue SDK 8.4, Test 2.14 and Midnight SDK 2.7 prereleases without dropping its older stable peer alternatives.

- Updated dependencies
  - @morpho-org/morpho-ts@4.5.0-next.0
  - @morpho-org/blue-sdk@8.4.0-next.0

## 7.5.1

### Patch Changes

- Enforce source lint rules and split long fetchers into smaller helpers without changing their public types or behavior.
- Updated dependencies
  - @morpho-org/morpho-ts@4.5.0
  - @morpho-org/blue-sdk@8.4.0

## 7.5.0

### Minor Changes

- Export the installed package version as a browser-safe `version` constant from the package root.

  If you `export *` from more than one Morpho package, their `version` exports conflict. Pick one with an explicit `export { version } from "@morpho-org/blue-sdk-viem"`, which takes precedence over the wildcards, and alias any others, for example `export { version as blueSdkViemVersion } from "@morpho-org/blue-sdk-viem"`.

### Patch Changes

- Cap deployless token metadata staticcalls at 60,000 gas for ERC20 fields and 100,000 gas for EIP-5267. Isolate direct reads from shared multicall batches with a separate 2,000,000 gas allowance that accommodates intrinsic gas and L2 overhead, so gas-exhausting tokens cannot fail unrelated reads. Direct-read error classification is unchanged, including propagation of out-of-gas errors. Deployless stipend exhaustion now degrades optional name, symbol, and EIP-5267 domain fields to undefined.
- Updated dependencies
  - @morpho-org/blue-sdk@8.3.0
  - @morpho-org/morpho-ts@4.4.0

## 7.4.0

### Minor Changes

- Permit2 allowance and signature-transfer typed-data helpers now throw `UnknownAddressError` when a supported chain has no registered Permit2 contract, instead of returning a signable payload without a verifying contract. Unsupported chains continue to throw `UnsupportedChainIdError`. Use another approval path when Permit2 is unavailable.

### Patch Changes

- Return independent nested EIP-712 type schemas for Morpho authorization, ERC-2612 permits, Permit2 allowances, and Permit2 signature transfers. ERC-2612 permit domains are also copied from fetched token metadata. Modifying one signing payload no longer changes the domains, schemas, or signing hashes produced by later calls. These copies do not require a runtime `structuredClone` global.
- Reject empty ABI output names in `restructure` and `readContractRestructured` with `UnnamedAbiOutputsError`, just like missing names. This prevents tuple values from being silently overwritten under an empty object key. Name every ABI output or read the tuple positionally instead.

## 7.4.0-next.0

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.3.0-0` (4.3.0 and its `4.3.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.2.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.3.0-0` (8.3.0 and its `8.3.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.2.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x, pin `@morpho-org/blue-sdk-viem@~7.3`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.3.0-0` (4.3.0 and its `4.3.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.2.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x should pin `@morpho-org/blue-sdk-viem@~7.3`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.3.0-0`, the first release with the Vault V2 Midnight adapter classes.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Updated dependencies
  - @morpho-org/morpho-ts@4.3.0-next.0
  - @morpho-org/blue-sdk@8.3.0-next.0

## 7.3.0

### Minor Changes

- Export ERC-3643 ABIs and report whether the account is a verified recipient in `fetchHolding`. Both deployless and individual reads reject malformed non-empty identity-registry responses and report undefined eligibility when a deployed registry's verification read reverts or returns no data.

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk@8.2.0
  - @morpho-org/morpho-ts@4.2.0

## 7.3.0-next.0

### Minor Changes

- Add deployless accrual support for Vault V2 Midnight adapters.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.2.0-0` (4.2.0 and its `4.2.0-next` prereleases, within 4.x); morpho-ts 3.x, 4.0.x and 4.1.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.1.0-0` (8.1.0 and its `8.1.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x are no longer accepted because they lack the Midnight entities.

  If you are still on `@morpho-org/blue-sdk` 7.x/8.0.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x, pin `@morpho-org/blue-sdk-viem@~7.0`. The 7.0.x line is the last to accept these ranges.

- Add deployless reads for Vault V2 Midnight adapters.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.2.0-0` (4.2.0 and its `4.2.0-next` prereleases, within 4.x). Morpho-ts 3.x, 4.0.x and 4.1.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 7.x/8.0.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x should pin `@morpho-org/blue-sdk-viem@~7.0`. The 7.0.x line is the last to accept these ranges.

### Patch Changes

- Require `@morpho-org/blue-sdk` `^8.2.0-0`, the first release with the Vault V2 Midnight adapter classes.
- `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` now rethrow transport errors (rate limits, timeouts) from the deployless read instead of falling back to per-market reads.
- Preserve the configured absolute cap for Midnight liquidity adapters in deployless fetches.
- Updated dependencies
  - @morpho-org/morpho-ts@4.2.0-next.1
  - @morpho-org/blue-sdk@8.2.0-next.0

## 7.2.0

### Minor Changes

- `fetchMarket`, `fetchVault`, `fetchVaultV2` and `fetchAccrualVaultV2` now read the dead-deposit state of what they fetch, in both the deployless query and the multicall fallback: the supply shares `DEAD_ADDRESS` holds in a Blue market, the vault shares it holds in Vault V1 and V2, and those V2 shares converted to assets. `fetchAccrualVaultV2` also returns the absolute cap of every adapter and adapter market, and fills the same dead-share fields on nested markets and Vault V1 snapshots. When a market-adapter liquidity adapter has no allocation in the liquidity market, `fetchAccrualVaultV2` adds that market (or the adapter's empty position in it) and its cap to the snapshot, since deposits are allocated there; those reads are pinned to the vault's block, so without a `blockNumber` the deployless query is repeated at the latest block. Otherwise the deployless query is still a single `eth_call`; the multicall fallback adds one read per field.
  The `@morpho-org/blue-sdk` peer range is now `^8.1.0`, which has these fields. Projects that must stay on `@morpho-org/blue-sdk` 7 should pin `@morpho-org/blue-sdk-viem@~7.1`.

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk@8.1.0

## 7.1.0

### Minor Changes

- `getPermit2PermitTypedData` now throws `Permit2ExpirationOutOfRangeError` when `expiration` is not an integer in the uint48 range, instead of silently capping it. Omitting `expiration` still signs the maximum uint48.

### Patch Changes

- `fetchAccrualVaultV2` now pins its sequential fallback reads (`deployless: false`, or after an eligible deployless failure) to one block when no `blockNumber` and no non-`"latest"` `blockTag` is passed, so the returned `AccrualVaultV2` is block-consistent. This costs one extra `eth_blockNumber` call on that path; the default deployless read is unchanged.

  `MorphoVaultV2.getData` with `supportDeployless: false` gets the same block-consistent snapshot, so `forceWithdraw` derives its `minSharePriceE27` from one block.

  WDK Vault V2 flows with `supportDeployless: false` get the same block-consistent snapshot.

- Updated dependencies
  - @morpho-org/blue-sdk@8.0.2

## 7.0.0

### Major Changes

- `fetchToken` no longer defaults `decimals` to 0: it throws `UnknownTokenError` when `decimals()` is absent or out of range, and propagates transport errors from every metadata read instead of returning undefined fields. `getPermitTypedData` throws `MissingPermitDomainNameError` when neither `name()` nor `eip712Domain()` is available. `name`, `symbol` and `eip712Domain` resolve to `undefined` only on revert or no code; a malformed `eip712Domain()` or `bytes32` result throws the new `MalformedTokenMetadataError`. With `useSimplePermit`, transport errors from the ERC-2612 `nonces()` probe now propagate; fallback is limited to recognized reverts or undecodable return data. Adds the `isUndecodableResultError` helper. Migrate with packages/blue-sdk-viem/MIGRATION-v6-to-v7.md, packages/morpho-sdk/MIGRATION-v7-to-v8.md and packages/wdk-protocol-lending-morpho-evm/MIGRATION.md.

### Minor Changes

- Export `isContractRevertError`, `catchRevertOnly`, and `isTransportError` from `blue-sdk-viem`, and re-export them from the `morpho-sdk` `/blue/utils` and `/utils` subpaths.

  Fetchers that previously returned partial entities when RPC infrastructure failed now reject with the original viem error. For transport failures, its cause chain contains `HttpRequestError`, `TimeoutError`, `LimitExceededRpcError`, `SocketClosedError`, or `WebSocketRequestError`; use `isTransportError` to detect them. Deployless reads no longer fall back after transport errors.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.0.1
  - @morpho-org/blue-sdk@8.0.1

## 6.2.1

### Patch Changes

- Remove the MidnightBundles (V1) contract symbols, per ADR-2026-10-02-midnight-bundles-v2-sdk-actions. `midnight-sdk` drops `midnightBundlesAbi`; `morpho-ts` drops the `midnightBundles` address and deployment-block keys, and `blue-sdk` re-exports the narrowed registries (it now peers on `morpho-ts` ^4). The `evm-simulation` bundle-retention guard restricts `midnightBundlesV2` instead of `midnightBundles` (see `docs/migrations/evm-simulation-v5-to-v6.md`). `blue-sdk-viem` and `morpho-test` widen their peer ranges to the new majors. Integrations that still use V1 stay on the previous majors.
- Updated dependencies
  - @morpho-org/morpho-ts@4.0.0
  - @morpho-org/blue-sdk@8.0.0

## 6.2.0

### Minor Changes

- [#1265](https://github.com/morpho-org/sdks/pull/1265) [`a6911ee`](https://github.com/morpho-org/sdks/commit/a6911ee1cd598d5f3c9bbf694f78c4e441c0ccb6) Thanks [@devin-ai-integration](https://github.com/apps/devin-ai-integration)! - `restructure` and `readContractRestructured` now throw named errors instead of a bare `Error`: `UnknownAbiFunctionError` when the ABI has no function with the requested name, `UnnamedAbiOutputsError` when the function's outputs are not all named, and `NonTupleReturnValueError` when the read returns a single value. Each extends `Error` and exposes `functionName`, so existing `catch` blocks keep working; only the message text changes. `morpho-sdk` re-exports the three errors under the same names from `/blue/errors` and `/errors`.

## 6.1.0

### Minor Changes

- [#1202](https://github.com/morpho-org/sdks/pull/1202) [`dbde9b9`](https://github.com/morpho-org/sdks/commit/dbde9b9a6570d83fc7e4e669ac04723a49874506) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarketParams` and `fetchMarket` (and callers that go through them) now throw `MarketParamsIdMismatchError` when RPC-returned market params do not hash to the requested id; all-zero params for uncreated markets remain accepted. Markets built directly from Vault V2 deployless query results are not covered by this check yet. `morpho-sdk` re-exports the error as `MarketParamsIdMismatchError` from `/blue/errors` and `BlueMarketParamsIdMismatchError` from `/errors`.

## 6.0.0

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

- [#1132](https://github.com/morpho-org/sdks/pull/1132) [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deprecate all pre-liquidation logic. Every pre-liquidation export is now marked `@deprecated` and will be removed in the next major; there is no successor.

  - `blue-sdk`: `PreLiquidationParams`, `IPreLiquidationParams`, `PreLiquidationPosition`, `IPreLiquidationPosition`, `defaultPreLiquidationParamsRegistry`, `getDefaultPreLiquidationParams`, and `UnsupportedPreLiquidationParamsError`.
  - `blue-sdk-viem`: `fetchPreLiquidationParams`, `fetchPreLiquidationPosition`, `AccrualPosition.fetchPreLiquidation`, `preLiquidationAbi`, and `preLiquidationFactoryAbi`.
  - `morpho-sdk`: the matching `/blue/*` raw re-exports and the `Blue`-qualified facade aliases (`BluePreLiquidationParams`, `IBluePreLiquidationParams`, `BluePreLiquidationPosition`, `IBluePreLiquidationPosition`, `fetchBluePreLiquidationParams`, `fetchBluePreLiquidationPosition`, `UnsupportedBluePreLiquidationParamsError`, `bluePreLiquidationAbi`, `bluePreLiquidationFactoryAbi`, `blueDefaultPreLiquidationParamsRegistry`, `getBlueDefaultPreLiquidationParams`, and `BlueAccrualPosition.fetchPreLiquidation`).
  - `morpho-ts`: the `preLiquidationFactory` chain-address field.

  Runtime behavior is unchanged; this only adds `@deprecated` JSDoc.

- [#1125](https://github.com/morpho-org/sdks/pull/1125) [`a953009`](https://github.com/morpho-org/sdks/commit/a953009d2821bfcc036b391439e9180408852cec) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `safeParseUnits` now validates the whole input against an anchored decimal grammar (`/^[-+]?(\d+\.?\d*|\.\d+)$/`) before parsing, so malformed strings such as `"100.00.999"`, `"1e5"`, or `"abc1"` throw `InvalidNumberError` (exported from `@morpho-org/blue-sdk-viem` and the `morpho-sdk` errors facades) instead of being silently truncated to a different amount. Sign handling is normalized before calling `parseUnits`, and fractional truncation to `decimals` is unchanged.

### Patch Changes

- [#1125](https://github.com/morpho-org/sdks/pull/1125) [`8cdfa51`](https://github.com/morpho-org/sdks/commit/8cdfa51ceee5b08314aec136072d2202a8be35a8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Expose the documented augmentation subpaths: `package.json` now exports `./augment` and `./augment/*` (dev exports map to `src/augment`, `publishConfig.exports` and `publishConfig.typesVersions` to `lib/{esm,cjs}/augment`), so `import "@morpho-org/blue-sdk-viem/augment/Market"` and friends resolve instead of throwing `ERR_PACKAGE_PATH_NOT_EXPORTED`. The `sideEffects` manifest field now protects the augmentation modules from tree-shaking, and the README uses the new subpaths (dropping the non-existent `augment/AccrualPosition` entry — `augment/Position` augments `Position` and `AccrualPosition` — and adding the missing `augment/User`).

- [#1120](https://github.com/morpho-org/sdks/pull/1120) [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarket` and `fetchAccrualVaultV2` now detect the Adaptive Curve IRM case-insensitively, so `rateAtTarget` is populated on deployments whose registry entry is not checksummed.

  `MidnightApi.fetchBook` / `fetchBooks` now return `collaterals` in the protocol's canonical order, so the array index matches the onchain `collateralIndex` used by Midnight actions.

- [#911](https://github.com/morpho-org/sdks/pull/911) [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Forward `AccrualVaultV2.accrueInterest` now also accrues contributing nested adapters, markets, and positions, using an optional backward-compatible `accrueInterest(timestamp)` method on `IAccrualVaultV2Adapter` implemented by built-in adapters. Adapters without it, zero-share or zero-allocation nested state, and markets already ahead of the timestamp keep their snapshots. Vault-level totals and fee shares are computed exactly as before.

  Accrual at or before the vault's `lastUpdate` returns an unchanged copy without touching nested adapters.

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e)]:
  - @morpho-org/morpho-ts@3.0.0
  - @morpho-org/blue-sdk@7.0.0

## 6.0.0-next.1

### Minor Changes

- [#1132](https://github.com/morpho-org/sdks/pull/1132) [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deprecate all pre-liquidation logic. Every pre-liquidation export is now marked `@deprecated` and will be removed in the next major; there is no successor.

  - `blue-sdk`: `PreLiquidationParams`, `IPreLiquidationParams`, `PreLiquidationPosition`, `IPreLiquidationPosition`, `defaultPreLiquidationParamsRegistry`, `getDefaultPreLiquidationParams`, and `UnsupportedPreLiquidationParamsError`.
  - `blue-sdk-viem`: `fetchPreLiquidationParams`, `fetchPreLiquidationPosition`, `AccrualPosition.fetchPreLiquidation`, `preLiquidationAbi`, and `preLiquidationFactoryAbi`.
  - `morpho-sdk`: the matching `/blue/*` raw re-exports and the `Blue`-qualified facade aliases (`BluePreLiquidationParams`, `IBluePreLiquidationParams`, `BluePreLiquidationPosition`, `IBluePreLiquidationPosition`, `fetchBluePreLiquidationParams`, `fetchBluePreLiquidationPosition`, `UnsupportedBluePreLiquidationParamsError`, `bluePreLiquidationAbi`, `bluePreLiquidationFactoryAbi`, `blueDefaultPreLiquidationParamsRegistry`, `getBlueDefaultPreLiquidationParams`, and `BlueAccrualPosition.fetchPreLiquidation`).
  - `morpho-ts`: the `preLiquidationFactory` chain-address field.

  Runtime behavior is unchanged; this only adds `@deprecated` JSDoc.

- [#1125](https://github.com/morpho-org/sdks/pull/1125) [`a953009`](https://github.com/morpho-org/sdks/commit/a953009d2821bfcc036b391439e9180408852cec) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `safeParseUnits` now validates the whole input against an anchored decimal grammar (`/^[-+]?(\d+\.?\d*|\.\d+)$/`) before parsing, so malformed strings such as `"100.00.999"`, `"1e5"`, or `"abc1"` throw `InvalidNumberError` (exported from `@morpho-org/blue-sdk-viem` and the `morpho-sdk` errors facades) instead of being silently truncated to a different amount. Sign handling is normalized before calling `parseUnits`, and fractional truncation to `decimals` is unchanged.

### Patch Changes

- [#1125](https://github.com/morpho-org/sdks/pull/1125) [`8cdfa51`](https://github.com/morpho-org/sdks/commit/8cdfa51ceee5b08314aec136072d2202a8be35a8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Expose the documented augmentation subpaths: `package.json` now exports `./augment` and `./augment/*` (dev exports map to `src/augment`, `publishConfig.exports` and `publishConfig.typesVersions` to `lib/{esm,cjs}/augment`), so `import "@morpho-org/blue-sdk-viem/augment/Market"` and friends resolve instead of throwing `ERR_PACKAGE_PATH_NOT_EXPORTED`. The `sideEffects` manifest field now protects the augmentation modules from tree-shaking, and the README uses the new subpaths (dropping the non-existent `augment/AccrualPosition` entry — `augment/Position` augments `Position` and `AccrualPosition` — and adding the missing `augment/User`).

- [#1120](https://github.com/morpho-org/sdks/pull/1120) [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarket` and `fetchAccrualVaultV2` now detect the Adaptive Curve IRM case-insensitively, so `rateAtTarget` is populated on deployments whose registry entry is not checksummed.

  `MidnightApi.fetchBook` / `fetchBooks` now return `collaterals` in the protocol's canonical order, so the array index matches the onchain `collateralIndex` used by Midnight actions.

- [#911](https://github.com/morpho-org/sdks/pull/911) [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Forward `AccrualVaultV2.accrueInterest` now also accrues contributing nested adapters, markets, and positions, using an optional backward-compatible `accrueInterest(timestamp)` method on `IAccrualVaultV2Adapter` implemented by built-in adapters. Adapters without it, zero-share or zero-allocation nested state, and markets already ahead of the timestamp keep their snapshots. Vault-level totals and fee shares are computed exactly as before.

  Accrual at or before the vault's `lastUpdate` returns an unchanged copy without touching nested adapters.

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e)]:
  - @morpho-org/morpho-ts@3.0.0-next.1
  - @morpho-org/blue-sdk@7.0.0-next.2

## 6.0.0-next.0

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

### Patch Changes

- Updated dependencies [[`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e)]:
  - @morpho-org/morpho-ts@3.0.0-next.0
  - @morpho-org/blue-sdk@7.0.0-next.1

## 5.7.0

### Minor Changes

- [#1080](https://github.com/morpho-org/sdks/pull/1080) [`616b457`](https://github.com/morpho-org/sdks/commit/616b4578edd3509ff3cf4e666f958f16e3bcdcab) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Deprecate all Vault V1 PublicAllocator surfaces, including raw ABIs, address and deployment registry fields, configuration models, fetchers, augmentation methods, and the liquidity loader. The existing V1 planning and transaction-composition deprecations continue to apply. Use Vault V2 BluePublicAllocator configurations and fetchers, `MorphoBlue.getVaultV2BlueReallocationData`, and `MorphoBlue.getVaultV2BlueReallocations` for new integrations.

  Deprecate the legacy `morphoToken` address and the MORPHO legacy wrapping entries in `ethereumGeneralAdapter1Abi`. Use the current MORPHO token directly.

  All deprecated exports, signatures, addresses, and transaction behavior remain available for compatibility until the next major release. General Vault V1 operations, Vault V2 allocator APIs, and other token wrapping flows remain supported.

  Patch maintained runtime dependents so their next releases resolve the updated packages. Existing internal peer ranges accept these backward-compatible minor releases and require no changes.

### Patch Changes

- Updated dependencies [[`616b457`](https://github.com/morpho-org/sdks/commit/616b4578edd3509ff3cf4e666f958f16e3bcdcab), [`297e948`](https://github.com/morpho-org/sdks/commit/297e94823b86359d4bbeda2d70dd79abac0c1a8a)]:
  - @morpho-org/blue-sdk@6.9.0
  - @morpho-org/morpho-ts@2.13.0

## 5.6.1

### Patch Changes

- [#1045](https://github.com/morpho-org/sdks/pull/1045) [`c6756ed`](https://github.com/morpho-org/sdks/commit/c6756eddc5c4f9b60f966e5ab2eb0403000a6874) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deployless `fetchVault` now reports `publicAllocatorConfig` as `undefined` when the vault has not enabled the chain's PublicAllocator as an allocator, matching the multicall path. Previously the deployless path returned a zeroed `{ admin, fee, accruedFee }` config whenever the chain had a PublicAllocator, which made Vault V1 shared-liquidity planning treat the vault as reallocatable. The generated `GetVault` query ABI gains a `hasPublicAllocator` flag.

- Updated dependencies [[`ebaba84`](https://github.com/morpho-org/sdks/commit/ebaba84e28832c2d1935c9f21ab3b37d037b18dd)]:
  - @morpho-org/morpho-ts@2.12.0

## 5.6.0

### Minor Changes

- [#1027](https://github.com/morpho-org/sdks/pull/1027) [`6ad775f`](https://github.com/morpho-org/sdks/commit/6ad775fc794b1b164fef5defaf10f2d32a889fd1) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Preserve immutable Blue collateral projections and direct onchain Vault V1 fetch results, project Vault V1 market, loss, and fee accounting when computing migration bounds, deprecate cached collateral-allocation proportions and the positional nested-vault parent-allocation constructor argument, and ignore residual nested-vault shares when their parent allocation is zero.

### Patch Changes

- [#1042](https://github.com/morpho-org/sdks/pull/1042) [`5e09aa2`](https://github.com/morpho-org/sdks/commit/5e09aa2c2bb091c9ace4a5bda200e2ca520227b2) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Compare token addresses case-insensitively: `getUnwrappedToken` resolves lowercased wrapped-token addresses against the checksummed registry (and re-registering the same mapping under a different casing no longer creates a duplicate key), while `fetchHolding`/`fetchToken` now detect permissioned Backed/wrapper tokens, wstETH, and the native token regardless of the caller's address casing.

- [#1041](https://github.com/morpho-org/sdks/pull/1041) [`b26a427`](https://github.com/morpho-org/sdks/commit/b26a427ea98c314e0fec761e6ffec7f439f35891) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Stop mutating caller-owned fetch `parameters` objects: every fetcher now defaults `chainId`/`deployless` on its own copy, so a shared options object reused across clients or chains is no longer silently pinned to the first resolved chain id.

- Updated dependencies [[`5e09aa2`](https://github.com/morpho-org/sdks/commit/5e09aa2c2bb091c9ace4a5bda200e2ca520227b2), [`0a3e9a3`](https://github.com/morpho-org/sdks/commit/0a3e9a32b184164ed774d6aae35868987e622597), [`6ad775f`](https://github.com/morpho-org/sdks/commit/6ad775fc794b1b164fef5defaf10f2d32a889fd1)]:
  - @morpho-org/morpho-ts@2.11.2
  - @morpho-org/blue-sdk@6.8.0

## 5.5.1-next.0

### Patch Changes

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Stop mutating caller-owned fetch `parameters` objects: every fetcher now defaults `chainId`/`deployless` on its own copy, so a shared options object reused across clients or chains is no longer silently pinned to the first resolved chain id.

## 5.5.0

### Minor Changes

- [#1007](https://github.com/morpho-org/sdks/pull/1007) [`55d0ade`](https://github.com/morpho-org/sdks/commit/55d0ade66c7e48aeae478f40df3d2bf2e9b61c0e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deprecate `getDaiPermitTypedData` and `DaiPermitArgs`. The SDK routes DAI approvals through Permit2 / classic approval internally — DAI's non-standard boolean permit (any positive `allowance` authorizes `type(uint256).max`, not the passed amount) is incompatible with the ERC-2612 simple-permit path — so this standalone helper is unused by every SDK flow. It stays exported for one more minor and will be removed in the next major; prefer the Permit2 flow. The `morpho-sdk` facade re-exports (`utils`, `/blue/utils`, `/blue/types`) carry the same `@deprecated` annotation.

### Patch Changes

- [#985](https://github.com/morpho-org/sdks/pull/985) [`94dbd38`](https://github.com/morpho-org/sdks/commit/94dbd387337f31a522f339958881d0c5d2326af2) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Clamp Permit2 SignatureTransfer allowances to the full uint256 range instead of the uint160
  AllowanceTransfer limit.
- Updated dependencies [[`2601458`](https://github.com/morpho-org/sdks/commit/26014581bf7470bc090c4837bd9ed3cf6fc8f31b)]:
  - @morpho-org/morpho-ts@2.11.1

## 5.4.0

### Minor Changes

- [#949](https://github.com/morpho-org/sdks/pull/949) [`67399ed`](https://github.com/morpho-org/sdks/commit/67399ed6eb1b7ffa062828e1f5d970795adce03a) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Expose Vault V2 allocator entities, fetchers, and utilities, plus omitted in-kind redemption and Midnight surfaces. Add raw Blue and Midnight protocol subpaths, qualify protocol-specific exports in the shared facades, and expose the error identities, revert classifiers, permit builders, MetaMorpho encoders, allowance metadata, and PreLiquidation defaults required by those surfaces. Deprecate ambiguous protocol-specific names, Blue's custom fetch `chainId` override, and the redundant deployless-only Vault V2 fetcher.

## 5.3.0

### Minor Changes

- [#919](https://github.com/morpho-org/sdks/pull/919) [`402175b`](https://github.com/morpho-org/sdks/commit/402175b32cc37e0da9e7b33495080a695941fa71) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add canonical `vaultV1PublicAllocatorAbi` and `vaultV2BluePublicAllocatorAbi` exports plus per-chain `vaultV1PublicAllocator` and `vaultV2BluePublicAllocator` registry entries to `morpho-ts`, preserving `publicAllocatorAbi` and `publicAllocator` as deprecated V1 aliases. Move the shared `marketParamsAbi` source of truth to its `abis/marketParams` leaf export while preserving the aggregate `abis` and `blue-sdk` re-exports, and raise the `blue-sdk` peer range to the introducing `morpho-ts` minor. Add Vault V2 allocation-cap helpers and the updated `canPullFromIdle`/`canPullFromMarket`/WAD-scaled penalty config types to `blue-sdk`, accept iterable active-adapter, vault-allowlist, and reallocation-plan inputs while materializing them before repeated use, add chain-registry-backed deployless and fallback reads to `blue-sdk-viem`, and expose Vault V2 shared-liquidity discovery, planning, metrics, maximum-penalty filtering, and flat market/idle reallocations through `morpho-sdk` Blue flows.

  V2 bundles now reject chains without a registered BluePublicAllocator before exposing requirements, pull the proportional loan-token penalty through GeneralAdapter1, grant the allocator an exact non-skippable allowance from Bundler3 after first resetting it to zero, pass the configured `uint64 penalty` in calldata, and keep the nonpayable allocator calls out of `tx.value`. `VaultV2BluePublicAllocatorConfig` is hydrated as a class with exact per-call penalty calculation, `VaultV2BlueMarketPublicAllocatorConfig` computes max-in capacity from its absolute cap, and plan totals stay local to their consumers. The planner mirrors contract execution order for penalties, source deallocation, first vault accrual (including zero-elapsed loss recognition), and target allocation; freezes the resulting relative-cap denominator across later calls for that vault; separates shared-ID validation from non-shared upper-bound search, may exceed an operation's preferred ceiling when a penalty donation imposes a higher shared-cap lower bound, and conservatively omits max-failing shared-cap candidates instead of scanning non-monotonic base-unit amounts; keeps every adapter coherent with one canonical simulated state per Morpho market; preserves supplied address casing while matching vaults and adapters case-insensitively; rejects incomplete allocator snapshots instead of silently reporting no liquidity; rejects non-positive operation amounts and same-market moves across adapters; and uses the latest timestamp in its complete input snapshot by default.

  Use coherent protocol-specific names across the V1 and V2 reallocation APIs, including `VaultV1ReallocationData`, `VaultV2BlueReallocationData`, `computeVaultV1Reallocations`, `VaultV2BluePublicAllocatorOptions`, `VaultV2BluePublicAllocatorConfig`, its fetcher family, and Vault V2-prefixed Bundler actions. Add `MorphoBlue.getVaultV1ReallocationData`, `getVaultV1Reallocations`, `getVaultV2BlueReallocationData`, and `getVaultV2BlueReallocations`; preserve the published unversioned `getReallocationData` and `getReallocations` as deprecated V1 aliases. Both versioned planners reject reallocation snapshots from another chain. Keep V1's `defaultMaxWithdrawalUtilization` configurable, and add V2's scalar `maxWithdrawalUtilization` for its friendly phase while retaining the 100% adversarial fallback.

  Compatibility note: this minor intentionally accepts four breaking changes. `VaultV2MorphoMarketV1Adapter.ids()` and `VaultV2MorphoMarketV1AdapterV2.ids()` now return the labeled readonly tuple `readonly [adapterCapId: Hash, collateralCapId: Hash, adapterMarketCapId: Hash]` instead of mutable `Hash[]`, while `VaultV2MorphoVaultV1Adapter.ids()` now returns `readonly [adapterCapId: Hash]`; `MorphoBlue.withdraw`, `borrow`, and `refinance` may now return `Transaction<ERC20ApprovalAction>` from `getRequirements()` for Vault V2 penalty funding; `BlueWithdrawAction`, `BlueBorrowAction`, `BlueSupplyCollateralBorrowAction`, and `BlueRefinanceAction` now require `reallocationPenaltyAssets`; and Vault V2 reallocation discovery now accepts only zero-penalty vaults by default. Runtime ordering for `ids()` is unchanged. Consumers should spread `ids()` when a mutable array is required, handle approval transactions in exhaustive requirement consumers, set `reallocationPenaltyAssets: 0n` in handwritten V1 or no-penalty action descriptors, and explicitly set `maxPenalty` when opting into a nonzero Vault V2 allocator penalty. Explicit and hand-built penalties remain supported up to WAD (100%), preserving the existing maximum.

  Name allocation-cap helpers `adapterCapId`, `collateralCapId`, and `adapterMarketCapId`. Preserve the published `adapterId`, `collateralId`, and `marketParamsId` helpers as deprecated aliases.

  Add an explicit `MorphoBorrowWithVaultV2ReallocationsOptions` WDK opt-in for Vault V2 reallocations and their possible approval requirement while preserving the legacy Vault V1-only `MorphoBorrowOptions` input and authorization-only requirement result type. Reallocation plans must use exactly one vault version per transaction.

### Patch Changes

- Updated dependencies [[`402175b`](https://github.com/morpho-org/sdks/commit/402175b32cc37e0da9e7b33495080a695941fa71), [`cde4052`](https://github.com/morpho-org/sdks/commit/cde4052c5f72e8345aae1b4ae863290e7c5b7f66)]:
  - @morpho-org/morpho-ts@2.10.0
  - @morpho-org/blue-sdk@6.6.0

## 5.2.1

### Patch Changes

- [#891](https://github.com/morpho-org/sdks/pull/891) [`6c14469`](https://github.com/morpho-org/sdks/commit/6c14469d3532d379139d74bcf5dd710e43544fa0) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Respect Vault V2 receive-share gates when accruing performance and management fees, including in fetched accrual state and downstream transaction share-price bounds.

- Updated dependencies [[`6c14469`](https://github.com/morpho-org/sdks/commit/6c14469d3532d379139d74bcf5dd710e43544fa0)]:
  - @morpho-org/blue-sdk@6.4.0

## 5.2.0

### Minor Changes

- [#845](https://github.com/morpho-org/sdks/pull/845) [`966bdc4`](https://github.com/morpho-org/sdks/commit/966bdc413e54f1cef65fffed7da92479f1322baf) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add `fetchAccrualVaultV2Deployless`, a deployless-only reader that fetches the full VaultV2 accrual tree in a single `eth_call`.

  `fetchAccrualVaultV2` chains sequential reads dictated by the VaultV2 architecture — the vault, then each adapter (resolving its type), then each adapter's Morpho Blue markets or wrapped MetaMorpho V1 vault. The new `fetchAccrualVaultV2Deployless` traverses the entire tree on-chain through a new deployless `GetAccrualVaultV2` query and returns the hydrated `AccrualVaultV2` from one round-trip. It has no multicall fallback (equivalent to `deployless: "force"`) and requires every configured adapter factory to be deployed at the queried block.

  The returned entity is byte-for-byte identical to `fetchAccrualVaultV2` — same `maxDeposit`, `maxWithdraw`, `accrueInterest`, and per-adapter `realAssets`, and the nested MetaMorpho V1 vault of a `MorphoVaultV1Adapter` carries the same optional fields the multicall path reads: its EIP-5267 domain (`eip5267Domain`) and PublicAllocator config (`publicAllocatorConfig`, both vault-level and per-market). These are read in the same single `eth_call`, so the default path drops no field.

  `fetchAccrualVaultV2` now uses this single deployless call by default and only falls back to its previous sequential multicall reads when the call fails (or when `deployless` is `false`). Its signature and results are unchanged; it just issues far fewer RPC round-trips.

### Patch Changes

- [#873](https://github.com/morpho-org/sdks/pull/873) [`552ab7b`](https://github.com/morpho-org/sdks/commit/552ab7b9d00e8bb0ec8c6718c798ccc1943d76d4) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - fix(blue-sdk-viem): stop the deployless holding query from reverting on chains without Permit2

  The deployless `GetHolding` query called `permit2.allowance(...)` unconditionally. On
  chains that have no Permit2 deployment, `fetchHolding` passes `address(0)`, so the
  external call reverted (an addressless contract), forcing every deployless holding read
  to fall back to multicall — and throwing outright under `deployless: "force"`. The query
  now skips the Permit2 call when the address is zero and leaves `permit2BundlerAllowance`
  at its zero default, matching the multicall fallback.

## 5.1.3

### Patch Changes

- [#862](https://github.com/morpho-org/sdks/pull/862) [`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Fix published CJS/ESM package entrypoint metadata so legacy main/type resolution and conditional exports point at built files.

- Updated dependencies [[`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57)]:
  - @morpho-org/blue-sdk@6.3.1

## 5.1.2

### Patch Changes

- [#828](https://github.com/morpho-org/sdks/pull/828) [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add World Chain USDC with permit version 2 support to the shared address registry.

  Normalize fallback Circle permit token address checks so known USDC/EURC addresses use permit domain version `"2"` regardless of caller-provided address casing.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entry.

- [#712](https://github.com/morpho-org/sdks/pull/712) [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4) Thanks [@0xbulma](https://github.com/0xbulma)! - Move shared Blue and Midnight SDK primitives to `@morpho-org/morpho-ts`: chain metadata, address/deployment registries, fixed-point math helpers, shared bigint types, typed registry/math errors, `ORACLE_PRICE_SCALE`, `assertNonNegative`, and `_try`.

  Expose shared ABI literals through `@morpho-org/morpho-ts/abis` so root utility imports do not load the ABI table.

  Model addresses as a unified flat Morpho registry so Blue and Midnight addresses live on the same chain entry and resolve through the protocol-agnostic `getChainAddresses`, `getChainAddress`, and `registerCustomAddresses` helpers.

  Keep `@morpho-org/blue-sdk` compatible by re-exporting the extracted chain, address, math, `_try`, and error surfaces from `@morpho-org/morpho-ts`, and remove the now-unused lodash registry merge dependencies from `@morpho-org/blue-sdk`.

  Expose the shared address registry helpers and registry types through `@morpho-org/morpho-sdk` so integrators can import the cross-protocol address surface from the main SDK package.

  Update maintained dependents of `@morpho-org/blue-sdk` and `@morpho-org/morpho-ts`, including peer dependents, so published packages resolve the extracted shared primitives used by the Blue SDK compatibility layer.

- [#823](https://github.com/morpho-org/sdks/pull/823) [`e0208c2`](https://github.com/morpho-org/sdks/commit/e0208c299fa68552cc2b93adbd93b5d30ecaff5c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix the deployless `GetVault` query reverting on all MetaMorpho vaults.

  `fetchVault` (and `fetchAccrualVault`) silently fell back to multicall because the deployless query reverted while decoding the EIP-5267 domain: reading the high-level `eip712Domain()` struct return hits a Solidity via-IR decoding regression that reverts on valid domains. The query now decodes the raw `eip712Domain()` returndata as a tuple, the same workaround already used by `GetToken`. `deployless: "force"` no longer throws and the deployless fast path is restored (one RPC round-trip instead of a full multicall).

  The deployless query now also reads `lostAssets` (MetaMorpho V1.1), so the deployless and multicall paths return identical `Vault` state.

- Updated dependencies [[`1848eb4`](https://github.com/morpho-org/sdks/commit/1848eb47e794acbf50eedd4a10eb51fee8576a1b), [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1), [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4), [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb)]:
  - @morpho-org/morpho-ts@2.7.0
  - @morpho-org/blue-sdk@6.3.0

## 5.1.1

### Patch Changes

- [#782](https://github.com/morpho-org/sdks/pull/782) [`bb82f64`](https://github.com/morpho-org/sdks/commit/bb82f6488986e91b228469dca12444a962922c84) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Refresh direct runtime dependencies as part of the weekly SDK dependency update.

  Updated the WDK wallet/runtime dependencies for `@morpho-org/wdk-protocol-lending-morpho-evm`. Peer dependency ranges did not require widening for the updated devDependencies. Deprecated packages stayed frozen. The Biome schema was synchronized with the updated Biome devDependency, and checksum-address lint refreshed `@morpho-org/blue-sdk-viem` source examples for the updated `viem` checksum output.

- Updated dependencies [[`229fa2e`](https://github.com/morpho-org/sdks/commit/229fa2ed33e2a55fc597dca96220ec4666fc481c), [`fab0186`](https://github.com/morpho-org/sdks/commit/fab018666faef372a7f695edcd4b54e658f73118)]:
  - @morpho-org/blue-sdk@6.2.0

## 5.1.0

### Minor Changes

- [#758](https://github.com/morpho-org/sdks/pull/758) [`95b07ef`](https://github.com/morpho-org/sdks/commit/95b07ef56b8146f1084a35834243df4a7399a51d) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Add public JSDoc coverage for blue-sdk-viem exports.

### Patch Changes

- Updated dependencies [[`401cf32`](https://github.com/morpho-org/sdks/commit/401cf3244b32fcb00f6c7676b2a43e34a0283cad), [`738421e`](https://github.com/morpho-org/sdks/commit/738421e4a428ce361d2fe551746b0c406a0fe31f), [`6d59b5a`](https://github.com/morpho-org/sdks/commit/6d59b5abdcdab7f5da3df826ea4556899a5b765d), [`43e6cfc`](https://github.com/morpho-org/sdks/commit/43e6cfcf7eaab0355dccbe3f9f55c59cdac72f0a)]:
  - @morpho-org/blue-sdk@6.1.0
  - @morpho-org/morpho-ts@2.6.0

## 5.0.1

### Patch Changes

- [#742](https://github.com/morpho-org/sdks/pull/742) [`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fix npm source metadata by publishing full repository URLs and monorepo package directories.

- Updated dependencies [[`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7)]:
  - @morpho-org/blue-sdk@6.0.1
  - @morpho-org/morpho-ts@2.5.3

## 5.0.0

### Major Changes

- [#681](https://github.com/morpho-org/sdks/pull/681) [`c9796ab`](https://github.com/morpho-org/sdks/commit/c9796ab033c7fe3ac7241542f3b1a85d17e9b987) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - **`blue-sdk`** — Fix `VaultV2._wrap` / `_unwrap` (and everything layered on them: `toAssets`, `toShares`, `maxWithdraw`, plus `previewWithdrawShares` in `deallocation.ts`) overstating assets whenever management or performance fees are pending. The previous math paired **post-accrue** `totalAssets` (from `accrueInterestView`) with **pre-accrue** `totalSupply` (still missing the fee shares the next accrual will mint), overshooting the share price by `~ pendingFeeShares / totalSupply`. Conversions now pair stored `_totalAssets` with stored `totalSupply` — both pre-accrue, internally consistent. Call `AccrualVaultV2.accrueInterest(timestamp)` for post-accrue math; it rolls `_totalAssets` forward and mints pending fee shares into `totalSupply` atomically. `AccrualVaultV2.maxDeposit`'s relative-cap check now reads `_totalAssets` instead of `totalAssets`.

  **Breaking:** `VaultV2.totalAssets` is removed (it always equalled `_totalAssets` after the fix). Read `_totalAssets` instead.

  **`blue-sdk-viem`** — `fetchVaultV2` no longer calls `vault.totalAssets()` (deployless and multicall paths), saving one RPC read per fetch.

  **`morpho-sdk`** — `MorphoVaultV2.deposit` and `MorphoVaultV1.migrateToV2` previously sized `maxSharePrice` from `vaultData.toShares(amount)` directly. With the conversion fix above, that share count is now pre-accrue, so the bound was below the actual onchain share price at execution and every bundled deposit reverted with `SlippageExceeded` (`0x8199f5f3`) inside `GeneralAdapter1`. Both entities now forward-accrue the target VaultV2 by 2h before computing the bound, mirroring `MorphoMarketV1.repay`'s shares-mode pattern.

### Patch Changes

- Updated dependencies [[`c9796ab`](https://github.com/morpho-org/sdks/commit/c9796ab033c7fe3ac7241542f3b1a85d17e9b987)]:
  - @morpho-org/blue-sdk@6.0.0

## 4.6.6

### Patch Changes

- [#652](https://github.com/morpho-org/sdks/pull/652) [`81825a8`](https://github.com/morpho-org/sdks/commit/81825a8864d8c4228c8476380d1ad7e76a5ee1c0) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Reject EIP-5267 permit domains that advertise unsupported extension fields before requesting a signature.

- Updated dependencies [[`9dce8b7`](https://github.com/morpho-org/sdks/commit/9dce8b7047266badf7c7c813074a08f51ccb8c0a), [`1481e91`](https://github.com/morpho-org/sdks/commit/1481e91fd7e3382145b22d98c5156887c2b6496e)]:
  - @morpho-org/blue-sdk@5.23.3
