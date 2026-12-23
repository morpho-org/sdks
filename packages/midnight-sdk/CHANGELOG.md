# @morpho-org/midnight-sdk

## 2.12.1

### Patch Changes

- Reject takeable Midnight offers whose expiry precedes their start, and require exactly one nonzero offer cap when building a take or restoring a take plan. Valid offer caps and time windows are unchanged.

## 2.12.0

### Minor Changes

- Register the deployed `BlueFallbackRolling` periphery, which rolls a borrower's Midnight debt and single activated collateral into a Morpho Blue market. `morpho-ts` adds the `blueFallbackRolling` address and its creation block on every chain with a Midnight deployment: Ethereum, Base, Arbitrum, Optimism, Polygon, World Chain, Unichain, Katana, Monad, Stable, Tempo, Robinhood, Arc and Alpen. The addresses come from the morpho-org/deployments address book at commit `a2921f15b4b4d0241d7b5fd462cf99656af06a81`. Each deployment's creation code matches `BlueFallbackRolling` built from morpho-org/midnight commit `06de6396563b98cabd710cc5ad6da9a8138e4996`, and each points `MIDNIGHT()` and `BLUE()` at the chain's registered Midnight and Morpho Blue. `midnight-sdk` exports `blueFallbackRollingAbi`, whose `roll` market tuples reuse the shared `midnightMarketAbi` and `marketParamsAbi` components, and `morpho-sdk` re-exports it as `midnightBlueFallbackRollingAbi` from `/abis` and as `blueFallbackRollingAbi` from `/midnight/abis`.

  Upgrade note: if you already pass `blueFallbackRolling` to `registerCustomAddresses` on one of these chains with a different address or block, the call now throws `RegistryValueAlreadyRegisteredError` and rejects all its entries. Remove those custom `blueFallbackRolling` entries before upgrading.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.10.0

## 2.11.1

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

## 2.11.0

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.5.x are no longer accepted because they lack `MidnightPositionLib`.

### Patch Changes

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base Midnight address is unchanged. Fork fixtures install a test factory; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/morpho-ts@4.6.0

## 2.11.0-next.3

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.5.x are no longer accepted because they lack `MidnightPositionLib`.

### Patch Changes

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/morpho-ts@4.6.0-next.4

## 2.11.0-next.2

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.5.x are no longer accepted because they lack `MidnightPositionLib`.

### Patch Changes

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/morpho-ts@4.6.0-next.3

## 2.11.0-next.1

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.5.x are no longer accepted because they lack `MidnightPositionLib`.

### Patch Changes

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/morpho-ts@4.6.0-next.2

## 2.11.0-next.0

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.5.x are no longer accepted because they lack `MidnightPositionLib`.

### Patch Changes

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/morpho-ts@4.6.0-next.1

## 2.10.0

### Minor Changes

- Add `Payload.decodeSync`, a synchronous `Payload.decode` that takes a caller-supplied gzip decompressor and applies the same wire, size and item checks. Add `getBlueBuyCallbackAddress`, which derives the CREATE2 address of a maker's `BlueBuyCallback` from the pinned creation bytecode and the address registry.

## 2.9.1

### Patch Changes

- Register the Optimism (10), Polygon (137), World Chain (480), Unichain (130),
  Katana (747474), Monad (143), and Stable (988) Midnight deployments from
  morpho-org/deployments address-book.json at commit 2ab1800: `midnight`,
  `midnightBundlesV2`, `midnightBlueBuyCallbackFactory`, `midnightMempool`,
  `ecrecoverAuthorizer`, `priceRatifierV1`, and `rateRatifierV1`, each with its
  deployment block in the registry. Addresses and deployment blocks were
  verified on-chain.
- Register the Alpen (29032) Midnight deployment: `midnight`,
  `midnightBundlesV2`, `midnightBlueBuyCallbackFactory`, `midnightMempool`,
  `ecrecoverAuthorizer`, `priceRatifierV1`, and `rateRatifierV1`, each with
  its deployment block in the registry. Addresses and deployment blocks were
  verified on-chain.
- Updated dependencies
  - @morpho-org/morpho-ts@4.5.1

## 2.9.0

### Minor Changes

- Reject missing, malformed (for example `1.5` or `"abc"`) or nonpositive API quote targets with `InvalidMidnightApiQuoteTargetError` before fetching. Malformed targets used to reach the server and fail with `MidnightApiError`, resolve, or throw a native `RangeError`/`SyntaxError`, so integrators handling those errors for bad targets should catch `InvalidMidnightApiQuoteTargetError` instead. Validate takeable offer uint string fields as non-negative decimal uint256 values.

## 2.8.0

### Minor Changes

- Ratifier tree validation now throws `InvalidTreeError` instead of `TypeError` for malformed trees with missing leaves. Quote rounding and encoded offers are unchanged.
- Price and Rate V1 ratifiers now reject snapshots with missing or null tree entries or leaf hashes with `InvalidTreeError`. These inputs could previously throw a `TypeError` or, for a missing padding entry, pass validation.
- Standard Ecrecover and Setter trees reject standalone offers from the same maker that repeat an explicit group ID instead of silently giving each its own cap. Pass a `Group.create` result as one tree entry to share a cap.
- Midnight offer, group, and tree builders now reject sell offers that direct proceeds to the zero address. Set a non-zero sell receiver or omit it when creating an offer to use the maker's address. Buy offers still require the zero address in the unused maker receiver field.

  Ratifier helpers that rebuild a tree from raw leaves or offers also reject zero sell receivers. Previously saved tree snapshots can still be resumed, and existing proofs can still be verified.

  In `@morpho-org/morpho-sdk`, maker flows reject a sell offer with a zero receiver in a tree creation request with `MidnightOfferSellerReceiverMismatchError` if the maker matches the account. This check now runs before offer-side validation, so it can take precedence over `MidnightOfferSideMismatchError` for an invalid sell offer passed to a buy-side flow such as `makeRepay`.

### Patch Changes

- Compare slippage quote guards on the API's fee-excluded tick-price surface so valid positive-settlement-fee quotes are not rejected. Preserve fee-adjusted absolute guards and bid settlement-fee validation. Document how to include settlement fees when deriving bundle spend and proceeds limits from slippage quotes.
- Reject takeable offers whose units are not non-negative uint256 decimal strings with `InvalidMidnightApiResponseError`, preventing negative units from bypassing quote price guards.

## 2.8.0-next.0

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.5.x are no longer accepted because they lack `MidnightPositionLib`.

- Ratifier tree validation now throws `InvalidTreeError` instead of `TypeError` for malformed trees with missing leaves. Quote rounding and encoded offers are unchanged.
- Price and Rate V1 ratifiers now reject snapshots with missing or null tree entries or leaf hashes with `InvalidTreeError`. These inputs could previously throw a `TypeError` or, for a missing padding entry, pass validation.

### Patch Changes

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/morpho-ts@4.6.0-next.0

## 2.7.0

### Minor Changes

- Expose the Router's per-take execution deadline as `validUntil: bigint` on Midnight API quotes and takeable offers. Reject missing or malformed `valid_until` values and bounds above the offer expiry.

## 2.7.0-next.1

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.4.x are no longer accepted because they lack `MidnightPositionLib`.

- Expose the Router's per-take execution deadline as `validUntil: bigint` on Midnight API quotes and takeable offers. Reject missing or malformed `valid_until` values and bounds above the offer expiry.

### Patch Changes

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  The Base `midnightAdapterFactory` registry entry still points at the pre-audit factory, which lacks `isCreated`; fetching adapters from that factory fails until the frozen factory is deployed and registered. `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Align morpho-ts peers with the 4.5.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.5.0-0`, accepting the planned `4.5.0-next` prereleases while rejecting stable 4.4.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.4.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.5.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.5 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts the matching Blue SDK 8.4, Test 2.14 and Midnight SDK 2.7 prereleases without dropping its older stable peer alternatives.

- Updated dependencies
  - @morpho-org/morpho-ts@4.5.0-next.1

## 2.7.0-next.0

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.4.x are no longer accepted because they lack `MidnightPositionLib`.

- Expose the Router's per-take execution deadline as `validUntil: bigint` on Midnight API quotes and takeable offers. Reject missing or malformed `valid_until` values and bounds above the offer expiry.

### Patch Changes

- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  The Base `midnightAdapterFactory` registry entry still points at the pre-audit factory, which lacks `isCreated`; fetching adapters from that factory fails until the frozen factory is deployed and registered. `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Align morpho-ts peers with the 4.5.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.5.0-0`, accepting the planned `4.5.0-next` prereleases while rejecting stable 4.4.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.4.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.5.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.5 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts the matching Blue SDK 8.4, Test 2.14 and Midnight SDK 2.7 prereleases without dropping its older stable peer alternatives.

- Updated dependencies
  - @morpho-org/morpho-ts@4.5.0-next.0

## 2.6.0

### Minor Changes

- Export the installed package version as a browser-safe `version` constant from the package root.

  If you `export *` from more than one Morpho package, their `version` exports conflict. Pick one with an explicit `export { version } from "@morpho-org/midnight-sdk"`, which takes precedence over the wildcards, and alias any others, for example `export { version as midnightSdkVersion } from "@morpho-org/midnight-sdk"`.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.4.0

## 2.5.1

### Patch Changes

- Register the Arbitrum (chain 42161) Midnight deployments from morpho-org/deployments
  address-book.json at commit 69e72fe: `midnight`, `midnightBundlesV2`,
  `midnightBlueBuyCallbackFactory`, `midnightMempool`, `ecrecoverAuthorizer`,
  `priceRatifierV1`, and `rateRatifierV1`, each with its deployment block in the
  registry. Addresses and deployment blocks were verified on-chain.
- Updated dependencies
  - @morpho-org/morpho-ts@4.3.1

## 2.5.0

### Minor Changes

- Add InvalidEcrecoverSignatureError, thrown by EcrecoverRatifier when a signature cannot be parsed or recovered. Preserve the original error as cause.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.3.0

## 2.5.0-next.0

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.3.0-0` (4.3.0 and its `4.3.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x and 4.0.x through 4.2.x are no longer accepted because they lack `MidnightPositionLib`.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.3.0-next.0

## 2.4.0

### Minor Changes

- `new AccrualPosition(position, market)` now throws `InvalidMarketParameterError` when `position` carries a `marketId` that differs from `market.id`, instead of silently rebinding the position to `market`. Inputs without a `marketId`, or with the same id in any letter case, behave as before.
- `MidnightApi` fetchers (`fetchBooks`, `fetchBook`, `fetchBookPriceLevels`, `fetchBookTakeableOffers`, `fetchBookQuote` and `fetchTakeableOffers`) now throw `InvalidMidnightApiResponseError` when a success response has a missing or non-object `data`, a non-string cursor, malformed price levels or takeable offers, or quote aggregates that are not integer strings. These responses previously surfaced as raw `TypeError` or `SyntaxError`, or passed through unchecked.
- Add `blueBuyCallbackAbi`, the ABI of the per-owner BlueBuyCallback contract (`OWNER`, `setAuthorization`, `skim`, `onBuy` and the rest).
- Add an optional `limit` to `MidnightApi.fetchBookQuote`, sent as the `limit` query param on `GET /books/{marketId}/{side}/quote`. It caps the offers the API walks (1 to 10,000, default 10,000). Omitting it sends no `limit`, as before.

### Patch Changes

- `OfferUtils.getConsumableUnits` and `Offer.getConsumableUnits` now return `0n` for offers Midnight `take` always rejects: an offer whose tick is not a multiple of the market's tick spacing, or a market whose loss factor is maxed out. They previously returned the offer's remaining cap, so quote and routing code could pick offers that revert onchain.
- Updated dependencies
  - @morpho-org/morpho-ts@4.2.0

## 2.4.0-next.0

### Minor Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major. morpho-sdk's `InvalidMidnightPosition*Error` facade exports and raw `/midnight/errors` names now come from `@morpho-org/morpho-ts` directly; they are the same classes.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.2.0-0` (4.2.0 and its `4.2.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x, 4.0.x and 4.1.x are no longer accepted because they lack `MidnightPositionLib`.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.2.0-next.1

## 2.3.0

### Minor Changes

- Add optional `taker` to `fetchBookQuote` so quotes leave out the taker's own offers.
- Check sender-granted Midnight `setIsAuthorized` grants against `limits.approvals` in `evm-simulation`, throwing `UnexpectedMidnightAuthorizationError` for grants outside the derived and explicit allowlist. Add `midnightEventsAbi` to `midnight-sdk` and the `morpho-sdk/abis` facade.
- Support EcrecoverAuthorizer authorization signatures in EVM simulation.

### Patch Changes

- Offer no longer memoizes group/hash/onchainHash; getters compute from the offer's readonly fields on each access

## 2.2.1

### Patch Changes

- MidnightApi takeable offers (`fetchBookTakeableOffers`, `fetchTakeableOffers`, `fetchBookQuote`) now return the embedded offer market's collaterals in canonical order, so offers forwarded to MidnightBundlesV2 take actions no longer revert with InconsistentMarket when the API lists collaterals out of order.
- Reject Midnight sell offers that send seller proceeds to the zero address:

  - `MidnightApi.fetchBookQuote`, `fetchBookTakeableOffers` and `fetchTakeableOffers` (static and instance) throw `InvalidMidnightApiResponseError` when a returned sell offer has `receiverIfMakerIsSeller` set to `zeroAddress`.
  - `takeLend` and `takeRepayWithdrawCollateral` (entity methods and `midnightTakeLend` / `midnightTakeRepayWithdrawCollateral` builders) throw the new `MidnightTakeableOfferZeroSellerReceiverError` for such an offer.

  With a token that accepts transfers to the zero address, taking such an offer burned the taker's principal while the protocol still recorded the position.

## 2.2.0

### Minor Changes

- `PriceRatifierV1` and `RateRatifierV1` now throw `InvalidOfferGroupError` from `buildDescriptor`, and from `buildProof`, `ratifierData` and `ratify` for raw leaf input, when an explicitly grouped offer breaks `OfferUtils.validateOfferGroup` rules, such as mixing unit and asset caps. Such groups were never valid: all their leaves share one onchain consumed counter. In `@morpho-org/morpho-sdk`, `MorphoMidnight.getOffersData` and the maker flows (`makeLend`, `makeBorrow`, `supplyBlueMakeLend`, `makeWithdraw`, `makeRepay`, `supplyCollateralMakeBorrow`) throw it as `InvalidMidnightOfferGroupError` when given a priceV1/rateV1 `Tree.create` request.

### Patch Changes

- Document that asks quotes by assets can include offers the MidnightBundlesV2 assets-target buy reverts on.

## 2.1.0

### Minor Changes

- Adds `OfferUtils.onchainHash`, `OfferUtils.onchainHashStruct`, and `Offer#onchainHash`: the `keccak256(abi.encode(offer))` hash Midnight emits in `Take` and uses to identify offers on-chain, distinct from `OfferUtils.hash`.

### Patch Changes

- Return the caller's average price guard when provided and reject takeable offers whose units exceed their offer `maxUnits`.
- Register the Tempo (chain 4217) `midnight`, `midnightBlueBuyCallbackFactory`,
  `midnightMempool`, `ecrecoverAuthorizer`, `priceRatifierV1` and `rateRatifierV1` deployments
  from morpho-org/deployments address-book.json at commit b2a17f1, with their deployment blocks
  in the registry. The addresses are sourced byte-for-byte from the canonical deployment registry
  and verified on-chain; each deployment block is the first Tempo block with code at that address.
- Updated dependencies
  - @morpho-org/morpho-ts@4.0.1

## 2.0.0

### Major Changes

- Remove the MidnightBundles (V1) contract symbols, per ADR-2026-10-02-midnight-bundles-v2-sdk-actions. `midnight-sdk` drops `midnightBundlesAbi`; `morpho-ts` drops the `midnightBundles` address and deployment-block keys, and `blue-sdk` re-exports the narrowed registries (it now peers on `morpho-ts` ^4). The `evm-simulation` bundle-retention guard restricts `midnightBundlesV2` instead of `midnightBundles` (see `docs/migrations/evm-simulation-v5-to-v6.md`). `blue-sdk-viem` and `morpho-test` widen their peer ranges to the new majors. Integrations that still use V1 stay on the previous majors.

### Minor Changes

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

- Add `client.morpho.midnight(chainId).supplyBlueMakeLend`: one MidnightBundlesV2 transaction parks loan assets in a Morpho Blue market for the maker's `BlueBuyCallback` and publishes lend offers funded by it, optionally cancelling replaced groups. Offers must use the derived callback and `abi.encode(blueMarket)` as callback data; markets with no supply shares or parked amounts that would mint zero shares are rejected. `midnightCancelAndMake` accepts `publication.blueSupply`. New exports: `getMidnightBlueBuyCallbackAddress` (computes the maker's callback address offline), `getMidnightBlueBuyCallbackData` (encodes the market params for offer callback data), `blueBuyCallbackFactoryAbi` (`midnightBlueBuyCallbackFactoryAbi` from `@morpho-org/morpho-sdk`), `MidnightSupplyBlueMakeLendParams`, `MidnightBlueSupply`, `MidnightOfferCallbackMismatchError`, `MidnightOfferCallbackDataMismatchError`, `EmptyBlueParkingMarketError`, `ZeroBlueParkingSharesError`.

### Patch Changes

- Register the Tempo (chain 4217) `midnightBundlesV2` deployment from morpho-org/deployments
  address-book.json at commit 357cdff, with its deployment block in the registry. The address is
  sourced byte-for-byte from the canonical deployment registry and verified on-chain; the deployment
  block is the first Tempo block with code at that address.
- Updated dependencies
  - @morpho-org/morpho-ts@4.0.0

## 1.8.0

### Minor Changes

- [#1111](https://github.com/morpho-org/sdks/pull/1111) [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723) Thanks [@jinmel](https://github.com/jinmel)! - Expose ratifier namespaces as `EcrecoverRatifier`, `SetterRatifier`, `PriceRatifierV1`, `RateRatifierV1`, and `Ratifier`, and rename their implementation files accordingly. Preserve all previous `*Utils` exports. Price V1, Rate V1, and Ratifier keep identity-preserving deprecated aliases. Ecrecover and Setter retain their deprecated legacy APIs alongside the new tagged-tree APIs, sharing the signing and encoding implementation.

  Expose the canonical names through `/midnight/utils` and their `Midnight`-qualified counterparts through `/utils`, retaining the `Midnight`-qualified facade aliases.

- [#1111](https://github.com/morpho-org/sdks/pull/1111) [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723) Thanks [@jinmel](https://github.com/jinmel)! - Add `RateRatifierV1Utils` and `PriceRatifierV1Utils` (leaf hashing, Merkle trees, ratifier data encoding/verification, rate price bounds, `setIsRootRatified` encoders), `priceRatifierV1Abi`/`rateRatifierV1Abi`, and V1 offer typehash constants. Add `TreeUtils.buildRootFromLeaves`/`verifyLeafProof` and the `MAX_TREE_HEIGHT` constant. Caller-provided V1 tree descriptors are fully re-validated before use, and negative rate/time bounds throw `InvalidRateRatifierV1RateError`/`InvalidRateRatifierV1TimeError`; sub-MIN_TICK rate leaves throw `InvalidRateRatifierV1TickError`, zero ratifier addresses throw `InvalidRatifierV1AddressError`, and disallowed takers throw `RatifierV1TakerNotAllowedError`. Add `TreeUtils.normalizeEntries`; `TreeUtils.mempoolValidate` and `Tree.from` also accept route-typed and V1 tree snapshots. Add `priceRatifierV1` and `rateRatifierV1` keys to `ChainAddresses` with Ethereum, Base, Arc and Robinhood mainnet registry entries, and expose the new Midnight symbols through the `morpho-sdk` facade. `mempoolValidate` on priceV1/rateV1 trees always encodes real V1 ratifier data, since the router decodes it to identify each offer. Snapshot descriptors whose padding exceeds `2**height` now throw `InvalidTreeError`, and `RateRatifierV1.priceBound` throws `RateRatifierV1BoundOverflowError` when bound arithmetic overflows uint256, matching the contract's checked math.

- [#971](https://github.com/morpho-org/sdks/pull/971) [`9ac0ea5`](https://github.com/morpho-org/sdks/commit/9ac0ea55b93225a62ddeabb1c625064319be728d) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reuse Merkle tree layers across proofs in `ratify()`; add `TreeUtils.buildProofs`. `TreeUtils.buildProof` and `TreeUtils.buildProofs` now throw `InvalidTreeError` for non-power-of-two leaf sets and `InvalidTreeHeightError` for trees above height 20.

- [#1111](https://github.com/morpho-org/sdks/pull/1111) [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723) Thanks [@jinmel](https://github.com/jinmel)! - Expose named Ecrecover, Setter, Price V1, and Rate V1 tree creation requests as the variants of `TreeCreateRequest`. The new tagged construction API no longer depends on the legacy array-based `TreeCreateParams` contract.

  Deprecate `TreeCreateParams` and the untagged `Tree.from` and `TreeUtils.buildDescriptor` overloads alongside the already-deprecated `Tree.create(entries)` overload. Keep the old and new construction interfaces available for Ecrecover and Setter without changing existing behavior. Re-export the new request types through the Midnight and qualified entity facades.

  Maintain independent tagged Ecrecover and Setter APIs alongside the deprecated `EcrecoverRatifierUtils` and `SetterRatifierUtils` legacy APIs. The new `*Request` contracts require matching tagged trees or portable snapshots; the old `*Params` contracts and untagged inputs remain available. Keep codec behavior and signature/payload bytes identical, and expose request types through the protocol and qualified type facades.

- [#1111](https://github.com/morpho-org/sdks/pull/1111) [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723) Thanks [@jinmel](https://github.com/jinmel)! - Add route-typed `Tree` construction for Ecrecover, Setter, PriceRatifierV1, and RateRatifierV1, with inferred leaf types, descriptor round-trips, and route-specific ratification and mempool validation. Preserve existing leaf hashes, roots, proofs, and ratifier payloads. Deprecate untagged `Tree.create(entries)` in favor of `Tree.create({ type, entries })`; existing untagged trees and ratifier descriptors remain supported.

  Expose the new tree types through the Midnight entity facade and its qualified counterparts.

  Preserve the original untagged `TreeLike`, `TreeInput`, `RatifierTreeInput`, and Price/Rate descriptor contracts. Add `TypedRatifierTreeInput<K>` for route-aware standard-ratifier inputs so existing wrapper functions continue to compile while new tagged trees receive route checks.

- [#1111](https://github.com/morpho-org/sdks/pull/1111) [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723) Thanks [@jinmel](https://github.com/jinmel)! - Derive `RateRatifierV1` and `PriceRatifierV1` default groups from the scheme's zero-group leaf hash so SDK payloads match the router's `group_identity` check. `buildDescriptor` now assigns the content-addressed singleton group (committing `rate` + `allowedTaker` for RateRatifierV1, `tick` + `allowedTaker` for PriceRatifierV1) to leaves whose offer has no explicit `group`.

  Generic content-addressed groups matching all payload leaves sharing them are re-derived with the ratifier's `groupId`; other explicit groups are committed as-is. Add `RateRatifierV1.memberHash`/`groupId`, `PriceRatifierV1.memberHash`/`groupId`, and the ratifier-agnostic `GroupUtils.hashMembers`.

  `RateRatifierV1.buildDescriptor` now throws `InvalidRateRatifierV1TickError` when a leaf offer commits a nominal `tick` below `RateRatifierV1.MIN_TICK` (3372, price 0.5 WAD): the router prices Rate offers from `rate` but its gatekeeper still rejects lower committed ticks as `min_tick`.

### Patch Changes

- Updated dependencies [[`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723)]:
  - @morpho-org/morpho-ts@3.1.0

## 1.7.0

### Minor Changes

- [#1116](https://github.com/morpho-org/sdks/pull/1116) [`3939507`](https://github.com/morpho-org/sdks/commit/39395072170d111956914669720e46e593f5b9ac) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `MidnightApi` takeable-offer mappers (`fetchBookQuote`, `fetchBookTakeableOffers`, `fetchTakeableOffers`) now reject offers that cannot be executed by the Midnight contract: caps must set exactly one non-zero `uint128` cap, `receiverIfMakerIsSeller` must be a well-formed address, and buy offers must carry a zero `receiverIfMakerIsSeller`. Such responses throw `InvalidMidnightApiResponseError` instead of being quoted and skipped onchain, which could otherwise fall through to worse-priced liquidity.

  `MidnightApi.fetchBookQuote` now throws the new `InvalidMidnightApiQuoteTargetError` when the runtime input does not set exactly one of `units` or `assets`, instead of sending both query parameters and silently evaluating the `units` branch. The error is re-exported from `@morpho-org/morpho-sdk/errors` and `@morpho-org/morpho-sdk/midnight/errors`.

### Patch Changes

- [#1120](https://github.com/morpho-org/sdks/pull/1120) [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarket` and `fetchAccrualVaultV2` now detect the Adaptive Curve IRM case-insensitively, so `rateAtTarget` is populated on deployments whose registry entry is not checksummed.

  `MidnightApi.fetchBook` / `fetchBooks` now return `collaterals` in the protocol's canonical order, so the array index matches the onchain `collateralIndex` used by Midnight actions.

- [#1125](https://github.com/morpho-org/sdks/pull/1125) [`047e86c`](https://github.com/morpho-org/sdks/commit/047e86cf02c2a4bdd2ef11d47510b8762b4f5447) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Correct `Offer.create` JSDoc for `continuousFeeCap`: the actual default is `0n` (fail-closed — no market continuous fee is accepted unless set explicitly), not `MAX_CONTINUOUS_FEE` as previously documented. No behavior change.

- [#1122](https://github.com/morpho-org/sdks/pull/1122) [`4ea5fe9`](https://github.com/morpho-org/sdks/commit/4ea5fe9845d9b9f1e736a33d37cd8aa4c045cb47) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject `MidnightApi.fetchBooks` results outside the requested filters. `fetchBooks` now throws `InvalidMidnightApiResponseError` when a returned book falls outside any supplied `chainIds`, `loanTokens`, `collateralTokens`, or `maturities` filter, extending the existing `marketIds` binding so a hostile or compromised API cannot return a coherent foreign market for a filtered listing. `morpho-sdk` re-exports this API via its `/midnight-api` facade and takes a matching patch.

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

- [#1121](https://github.com/morpho-org/sdks/pull/1121) [`e3e5893`](https://github.com/morpho-org/sdks/commit/e3e5893e0b90db7963d24176165ac82d5f79e7b8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Sort Midnight API book price levels best first (asks ascending tick, bids descending tick) instead of trusting API order.

- [#1061](https://github.com/morpho-org/sdks/pull/1061) [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350) Thanks [@jinmel](https://github.com/jinmel)! - Reject in-kind exit and permit deadlines outside uint256 before encoding or exposing approval requirements. Validate Vault V1 withdrawal utilization defaults and per-market overrides between zero and WAD. Pass market tick spacing in fixed-rate offer-chain examples.

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e)]:
  - @morpho-org/morpho-ts@3.0.0

## 1.7.0-next.0

### Minor Changes

- [#1116](https://github.com/morpho-org/sdks/pull/1116) [`3939507`](https://github.com/morpho-org/sdks/commit/39395072170d111956914669720e46e593f5b9ac) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `MidnightApi` takeable-offer mappers (`fetchBookQuote`, `fetchBookTakeableOffers`, `fetchTakeableOffers`) now reject offers that cannot be executed by the Midnight contract: caps must set exactly one non-zero `uint128` cap, `receiverIfMakerIsSeller` must be a well-formed address, and buy offers must carry a zero `receiverIfMakerIsSeller`. Such responses throw `InvalidMidnightApiResponseError` instead of being quoted and skipped onchain, which could otherwise fall through to worse-priced liquidity.

  `MidnightApi.fetchBookQuote` now throws the new `InvalidMidnightApiQuoteTargetError` when the runtime input does not set exactly one of `units` or `assets`, instead of sending both query parameters and silently evaluating the `units` branch. The error is re-exported from `@morpho-org/morpho-sdk/errors` and `@morpho-org/morpho-sdk/midnight/errors`.

### Patch Changes

- [#1120](https://github.com/morpho-org/sdks/pull/1120) [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarket` and `fetchAccrualVaultV2` now detect the Adaptive Curve IRM case-insensitively, so `rateAtTarget` is populated on deployments whose registry entry is not checksummed.

  `MidnightApi.fetchBook` / `fetchBooks` now return `collaterals` in the protocol's canonical order, so the array index matches the onchain `collateralIndex` used by Midnight actions.

- [#1125](https://github.com/morpho-org/sdks/pull/1125) [`047e86c`](https://github.com/morpho-org/sdks/commit/047e86cf02c2a4bdd2ef11d47510b8762b4f5447) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Correct `Offer.create` JSDoc for `continuousFeeCap`: the actual default is `0n` (fail-closed — no market continuous fee is accepted unless set explicitly), not `MAX_CONTINUOUS_FEE` as previously documented. No behavior change.

- [#1122](https://github.com/morpho-org/sdks/pull/1122) [`4ea5fe9`](https://github.com/morpho-org/sdks/commit/4ea5fe9845d9b9f1e736a33d37cd8aa4c045cb47) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject `MidnightApi.fetchBooks` results outside the requested filters. `fetchBooks` now throws `InvalidMidnightApiResponseError` when a returned book falls outside any supplied `chainIds`, `loanTokens`, `collateralTokens`, or `maturities` filter, extending the existing `marketIds` binding so a hostile or compromised API cannot return a coherent foreign market for a filtered listing. `morpho-sdk` re-exports this API via its `/midnight-api` facade and takes a matching patch.

- [#1121](https://github.com/morpho-org/sdks/pull/1121) [`e3e5893`](https://github.com/morpho-org/sdks/commit/e3e5893e0b90db7963d24176165ac82d5f79e7b8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Sort Midnight API book price levels best first (asks ascending tick, bids descending tick) instead of trusting API order.

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c)]:
  - @morpho-org/morpho-ts@3.0.0-next.1

## 1.6.0

### Minor Changes

- [#1102](https://github.com/morpho-org/sdks/pull/1102) [`d98eca5`](https://github.com/morpho-org/sdks/commit/d98eca535fdbf389b2a77e2d42f1dd10cb78139e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Register the Robinhood Chain (chain 4663) Midnight deployments from morpho-org/deployments
  address-book.json: `midnight`, `midnightBundles`, `midnightBlueBuyCallbackFactory`, `midnightMempool`,
  `ecrecoverRatifier`, `ecrecoverAuthorizer`, `setterRatifier`, each with its deployment block in the
  registry. `getChainAddress(ChainId.RobinhoodMainnet, ...)` now resolves these labels, so the Midnight
  SDK works on Robinhood Chain. Addresses are sourced byte-for-byte from the canonical deployment
  registry; deployment blocks were derived from the deployer contract creation receipts on Robinhood
  Chain.

### Patch Changes

- Updated dependencies [[`d98eca5`](https://github.com/morpho-org/sdks/commit/d98eca535fdbf389b2a77e2d42f1dd10cb78139e)]:
  - @morpho-org/morpho-ts@2.15.0

## 1.5.1-next.0

### Patch Changes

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

- [#1061](https://github.com/morpho-org/sdks/pull/1061) [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350) Thanks [@jinmel](https://github.com/jinmel)! - Reject in-kind exit and permit deadlines outside uint256 before encoding or exposing approval requirements. Validate Vault V1 withdrawal utilization defaults and per-market overrides between zero and WAD. Pass market tick spacing in fixed-rate offer-chain examples.

- Updated dependencies [[`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e)]:
  - @morpho-org/morpho-ts@3.0.0-next.0

## 1.5.0

### Minor Changes

- [#1092](https://github.com/morpho-org/sdks/pull/1092) [`ab6d1b9`](https://github.com/morpho-org/sdks/commit/ab6d1b9760debb944dcb4a24ce327e359528fee8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Register the remaining Arc (chain 5042) deployments from morpho-org/deployments address-book.json:
  the Vault V2 `BluePublicAllocator` (`vaultV2BluePublicAllocator`) and the full Midnight stack
  (`midnight`, `midnightBundles`, `midnightBlueBuyCallbackFactory`, `midnightMempool`,
  `ecrecoverRatifier`, `ecrecoverAuthorizer`, `setterRatifier`), each with its deployment block in the
  registry. `getChainAddress(ChainId.ArcMainnet, ...)` now resolves these labels, so Blue public
  allocations and the Midnight SDK work on Arc. Addresses are sourced byte-for-byte from the canonical
  deployment registry; deployment blocks were derived from the Arc archive node.

### Patch Changes

- Updated dependencies [[`2e899af`](https://github.com/morpho-org/sdks/commit/2e899af4063a70d37b2b48270dba85b4231d6cca), [`ab6d1b9`](https://github.com/morpho-org/sdks/commit/ab6d1b9760debb944dcb4a24ce327e359528fee8)]:
  - @morpho-org/morpho-ts@2.14.0

## 1.4.0

### Minor Changes

- [#1053](https://github.com/morpho-org/sdks/pull/1053) [`6a2b225`](https://github.com/morpho-org/sdks/commit/6a2b2254b9e851648956812afacc371ae16236d6) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Compute Midnight quote guards from rounded per-fill settlement amounts and an optional current settlement fee so returned offers cannot imply a worse aggregate price than the requested guard.

### Patch Changes

- [#1049](https://github.com/morpho-org/sdks/pull/1049) [`2c973f5`](https://github.com/morpho-org/sdks/commit/2c973f522e394722d056e808524dabe731ea0c6d) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `OfferUtils.getConsumableUnits` now validates the settlement fee against the offer price before returning unit-capped capacity, so a unit-capped buy offer whose fee exceeds its price throws `SettlementFeeExceedsPriceError` instead of being reported as consumable.

- [#1022](https://github.com/morpho-org/sdks/pull/1022) [`cadae0f`](https://github.com/morpho-org/sdks/commit/cadae0fb873aa9bdeb2676845bd81eda401e7d01) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Reject cached ratifier trees whose visible offers, padding, leaves, root, or height do not describe the same tree, and avoid revalidating the full tree for every ratified offer.

- Updated dependencies [[`5e09aa2`](https://github.com/morpho-org/sdks/commit/5e09aa2c2bb091c9ace4a5bda200e2ca520227b2)]:
  - @morpho-org/morpho-ts@2.11.2

## 1.4.0-next.0

### Minor Changes

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Compute Midnight quote guards from rounded per-fill settlement amounts and an optional current settlement fee so returned offers cannot imply a worse aggregate price than the requested guard.

### Patch Changes

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject cached ratifier trees whose visible offers, padding, leaves, root, or height do not describe the same tree, and avoid revalidating the full tree for every ratified offer.

## 1.3.1

### Patch Changes

- [#1006](https://github.com/morpho-org/sdks/pull/1006) [`014364e`](https://github.com/morpho-org/sdks/commit/014364ee2e9efd45f16ca5104780f4ab041c9d65) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Bind `MidnightApi.fetchBook` and `fetchBooks` results to the requested market. Both now recompute the market id from each returned book's own params with `MarketUtils.toId` and throw `InvalidMidnightApiResponseError` when it does not match the advertised `market_id`, so a hostile or compromised API cannot pair a trusted id with foreign market metadata. `fetchBook` additionally rejects a book whose id differs from the requested one, and `fetchBooks` rejects any book outside a supplied `marketIds` filter. This mirrors the derive-and-compare rebinding already enforced on the takeable-offers path. `morpho-sdk` re-exports this API via its `/midnight/api` facade and takes a matching patch so facade consumers resolve the fixed dependency.

- Updated dependencies [[`2601458`](https://github.com/morpho-org/sdks/commit/26014581bf7470bc090c4837bd9ed3cf6fc8f31b)]:
  - @morpho-org/morpho-ts@2.11.1

## 1.3.0

### Minor Changes

- [#903](https://github.com/morpho-org/sdks/pull/903) [`d8ec434`](https://github.com/morpho-org/sdks/commit/d8ec434fc82ba50f9d601e04c61351b8a9f5dc89) Thanks [@yum0e](https://github.com/yum0e)! - Expose known Midnight mempool validation rules and normalize the `min_offer_assets_usd` details. Preserve unknown rules and non-null detail shapes so router policy additions remain compatible with older SDK clients.

## 1.2.1

### Patch Changes

- [#888](https://github.com/morpho-org/sdks/pull/888) [`be008d6`](https://github.com/morpho-org/sdks/commit/be008d6ba2ad3a158b93b1cd201be8c29e56eef2) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Send the installed `@morpho-org/midnight-sdk` package version with Midnight API requests instead of a hardcoded SDK version.

  Keep the version lookup compatible with both ESM and CommonJS consumers, including through the Midnight API re-export from `@morpho-org/morpho-sdk`.

- [#888](https://github.com/morpho-org/sdks/pull/888) [`be008d6`](https://github.com/morpho-org/sdks/commit/be008d6ba2ad3a158b93b1cd201be8c29e56eef2) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Derive standalone Midnight offer group IDs with the router-compatible singleton group algorithm across trees, mempool validation, and ratifier helpers.

  **Breaking change:** remove the `TreeUtils.buildDescriptor` `preserveStandaloneGroups` option. This escape hatch produced router-incompatible standalone groups and should not have been part of the public API.

## 1.2.0

### Minor Changes

- [#815](https://github.com/morpho-org/sdks/pull/815) [`e7578c3`](https://github.com/morpho-org/sdks/commit/e7578c3c205c3559bf1b7498030d818a0cc04220) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Add `OfferChainUtils.buildLendFixedRateOfferChain`, `buildBorrowFixedRateOfferChain`, and `getMaxFixedRateOfferChainEndTimestamp` so the markets app can build adjacent, grouped offers that keep a maker's displayed fixed rate stable across a long selected window.

  Expose a Midnight accrued position's currently withdrawable credit capacity.

  Align Midnight positions with Blue's model: base positions require `user` and `marketId`, while accrued positions accept `user` plus a hydrated `market` and derive the market id. Retain both identifiers across local accrual so downstream transaction flows can bind snapshots to the correct account and market.

  This position input change intentionally ships in a minor release rather than forcing a major release because `@morpho-org/midnight-sdk` is still young and its public model is being stabilized around secure, owner-bound action flows.

  Move the position model and utilities into a dedicated `position` module matching Blue's source layout while preserving the package's root exports.

  Accept a single Midnight offer or group anywhere tree-shaped input is supported, including `Tree.from`, ratifier helpers, and mempool validation.

## 1.1.1

### Patch Changes

- [#849](https://github.com/morpho-org/sdks/pull/849) [`ca3d727`](https://github.com/morpho-org/sdks/commit/ca3d7276012f37238646f99212ee12416aba2b43) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Harden Midnight SDK API, fetch, offer, group, tree, and package-export behavior for Cantina audit findings.

- Updated dependencies [[`ca3d727`](https://github.com/morpho-org/sdks/commit/ca3d7276012f37238646f99212ee12416aba2b43)]:
  - @morpho-org/morpho-ts@2.8.0

## 1.1.0

### Minor Changes

- [#858](https://github.com/morpho-org/sdks/pull/858) [`bb031a8`](https://github.com/morpho-org/sdks/commit/bb031a83e4ed44d4568da0637a7250c507461b6c) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add EIP-712 digest and local ratifier-data verification utilities for Ecrecover and Setter payload items.

## 1.0.0

### Major Changes

- [#712](https://github.com/morpho-org/sdks/pull/712) [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4) Thanks [@0xbulma](https://github.com/0xbulma)! - Add `@morpho-org/midnight-sdk` as a Viem-based package for Morpho Midnight that exports protocol utilities, fetch helpers, and Midnight API utilities under a dedicated `@morpho-org/midnight-sdk/api` subpath.

  The initial surface includes pinned Midnight ABI literals, ABI-compatible market/position/offer values, `MarketParams.from`, `Market.from`, `Offer.create`, `Offer.from`, `Group`, `Group.from`, `Tree`, and `Tree.from` class APIs, object-compatible `MarketUtils`, `OfferUtils`, `GroupUtils`, and `TreeUtils` helpers, tree mempool validation through `Tree.mempoolValidate`, tick and units/assets math helpers, viem-backed fetch helpers with deployless position reads, ratifier classification, Ecrecover/Setter ratifier data codecs, local offer-proof verification, raw mempool payload encoding/decoding, and Midnight public API book/quote/takeable-offer/validation helpers.

  The payload codec rejects non-padding offer bytes unless exactly one of `maxUnits` and `maxAssets` is non-zero.

  The payload codec caps the full framed wire payload at 1,000,000 bytes and derives the compressed item budget after reserving the header and maximum attribution suffix.

  Offers include the protocol `continuousFeeCap` field in SDK types, API mappings, payload encoding/decoding, Merkle leaf hashing, and EIP-712 ratifier typed data so maker signatures match the current Midnight contracts.

  Payload collateral validation mirrors `Midnight.touchMarket` by rejecting zero collateral tokens and liquidation cursors whose computed max LIF violates protocol bounds.

  Payload and market construction reject LLTV values outside the protocol's fixed `[0, WAD]` range while still allowing dynamically configured LLTV tiers inside that range.

  Market hashing canonicalizes non-empty collateral params by token order while preserving raw empty-market hashing for protocol padding.

  `MarketParams` rejects empty collateral lists and duplicate collateral token entries, then normalizes collateral params into onchain token order before offer grouping, tree construction, or signing flows.

  `Market.getCollateralByIndex` and `MarketUtils.getCollateralByIndex` return configured collateral entries and throw `UnknownCollateralIndexError` when an index is unconfigured.

  Offer creation and payload validation reject `expiry` before `start` while allowing zero-duration time ranges that Midnight can take onchain.

  Ecrecover ratification supports direct maker signatures and delegated signer signatures, including mixed-maker trees when the same signer is authorized by every maker onchain.

  Ecrecover ratification accepts a viem client plus explicit signer account, infers a single EIP-712 domain chain id from the offer tree, rejects mixed-chain Ecrecover trees, checks the client is on that chain before signing, and validates client-produced or precomputed signatures against the tree root before producing payload items.

  Ecrecover client signing rejects typed-data signatures that do not recover to the requested signer account.

  `Tree.mempoolValidate` accepts optional ratification inputs so callers can validate final payload bytes with Ecrecover signature data or Setter proof data instead of only validating the pre-ratification tree with empty `ratifierData`.

  `OfferUtils.getConsumableUnits` and `Offer.getConsumableUnits` compute remaining units from hydrated market state plus a caller-provided `consumed` value, with examples inlining the single `Midnight.consumed(maker, group)` read.

  Asset-capped buy-offer consumable units mirror Midnight `take` cap checks by returning the largest unit amount whose rounded-down buyer assets fit within the remaining asset cap.

  Offer creation only accepts protocol-reachable tick spacings and offer groups require a shared cap mode and value, matching Midnight's tick accessibility and group consumption accounting.

  Tick math constants mirror the current Midnight protocol range and price quantum, with `TickLib.tickToApr` plus offer-level price, rate, and APR helpers for simple annualization over a market's time to maturity.

  The package exports `midnightBundlesAbi` for app-compatible Midnight Bundles taker and repay flows, with tuple components aligned to the current Midnight `Market` and `Offer` structs.

  The package consumes shared primitives, `MathLib`, typed errors, and registry data from `@morpho-org/morpho-ts`, and exposes a configurable `MidnightApi` client from `@morpho-org/midnight-sdk/api` with a `https://api.morpho.org/v0/midnight` default, optional string-or-`URL` `baseUrl` override, and parsed quote or takeable-offer payloads that can be passed directly to compatible bundle action inputs.

  `MidnightApi` uses explicit TypeScript interfaces with viem `Address`, `Hash`, and `Hex` primitives for the HTTP boundary; caller inputs are trusted at runtime and forwarded according to those types.

### Minor Changes

- [#824](https://github.com/morpho-org/sdks/pull/824) [`b8d721c`](https://github.com/morpho-org/sdks/commit/b8d721ca0f6701d26fd6a766640fdaf680ec5963) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Sync the SDK with `morpho-org/midnight@55db096af93a8f2bc85bb67f3ccc7b92e1bfab73`.

  Regenerate the pinned Midnight and ratifier ABIs from the updated onchain source. This picks up the configurator rename, enabled LLTV and liquidation cursor getters/setters, new market validation errors, updated ratifier ABI details, and removes the deleted `MidnightBundles` ABI surface.

  Update market params to match the new protocol struct: markets now carry `chainId` and the core `midnight` address, and each collateral uses `liquidationCursor` instead of `maxLif`. These fields are reflected across SDK types, API mappings, payload encoding/decoding, offer structs, EIP-712 typed data, market hashing, Merkle tree padding, fixtures, and documentation examples.

  Update `MarketUtils.toId` to mirror the new `IdLib.toId` behavior by encoding the full market struct and deriving the id with the embedded Midnight address and zero salt. Market hash and offer/tree signature fixtures were refreshed for the new type hashes.

  Mirror the new `Midnight.touchMarket` checks in SDK normalization and payload validation: reject malformed or negative chain ids, too many collaterals, invalid liquidation cursors, computed maximum LIF above `2 WAD`, and non-WAD LLTV values whose computed maximum LIF product exceeds the protocol bound.

### Patch Changes

- [#848](https://github.com/morpho-org/sdks/pull/848) [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Update Midnight ABI/hash helpers and register Base Midnight deployment addresses.

- Updated dependencies [[`1848eb4`](https://github.com/morpho-org/sdks/commit/1848eb47e794acbf50eedd4a10eb51fee8576a1b), [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1), [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4), [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb)]:
  - @morpho-org/morpho-ts@2.7.0
