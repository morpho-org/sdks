# @morpho-org/morpho-test

## 4.7.0

### Minor Changes

- Set `MORPHO_TEST_CI_RPC=1` to select Morpho's CI pool for authenticated fork tests. The default endpoint stays the same.
  Pass the flag in the environment supplied to `getE2eRuns` with `@morpho-org/test` 2.20 or later.

### Patch Changes

- Updated dependencies
  - @morpho-org/test@2.20.0

## 4.6.0

### Minor Changes

- Add `E2E_UNREACHABLE_CHAINS`, the chains the Morpho eRPC or Anvil can't fork, each with its reason. With `E2E_SKIP_UNREACHABLE=1` and no `E2E_CHAINS`, `getE2eRuns` returns them as skipped with that reason. Without the variable, nothing changes.

### Patch Changes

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

- Updated dependencies
  - @morpho-org/blue-sdk@8.9.1
  - @morpho-org/morpho-ts@4.12.0

## 4.5.2

### Patch Changes

- `E2E_FORK_BLOCKS` pins Cronos at block 114,000,000. Its registered USDC was deployed after the contracts the registry scenarios require, so forking at their deployment blocks found no USDC.
- Updated dependencies
  - @morpho-org/morpho-ts@4.11.0
  - @morpho-org/blue-sdk@8.9.0

## 4.5.1

### Patch Changes

- Align the 0x leverage bundle fork bytecode with the build prepared for deployment. The SDK ABI retains its published parameter names and function selectors so existing simulation releases can decode leverage calls.

  Update the Midnight adapter factory fixture's source pin. The factory bytecode and `Sell` event topic are unchanged, and decoded logs still expose `shortfall`. No chain addresses are added or changed.

- Updated dependencies
  - @morpho-org/morpho-ts@4.6.1

## 4.5.0

### Minor Changes

- Realign the leverage actions to ZeroExLeverageBundlesV1 at morpho-org/bundles `3bf5314`. `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` and takes a trailing `wrappedNative`, its output bound is the floor `minCollateralToBuy`, Delever caps the collateral it sells with `maxCollateralToSell`, and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The action metadata fields `collateralToBuy` and `collateralToSell` become `minCollateralToBuy` and `maxCollateralToSell`.

  `lever` and `blueLever` take an optional `nativeAmount`: it is sent as the transaction `value`, which the bundle wraps into the chain's wNative for the user before pulling the deposits. It is refused unless the market's collateral or loan token is wNative and the amount is at most that token's pull (`NativeAmountOnNonWNativeAssetError`, `InputExceedsMaxError`, `ChainWNativeMissingError`); `getRequirements()` still approves the whole wNative pull. Without it the Lever sends no value and `wrappedNative` is the zero address.

  `close` and `blueClose` now refuse a position with collateral and no debt with `LeverageCloseWithoutDebtError` before signing, since the bundle runs the 0x swap even without debt and AllowanceHolder reverts on its empty calldata; withdraw such collateral with `market.withdrawCollateral`. `LeverageActionOracleDeviation` loses its `"noSwap"` status, and a Close's `settler` is no longer nullable.

  `@morpho-org/morpho-test/leverage` exports `etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`, `zeroExLeverageBundlesV1Bytecode` and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`, so fork tests deploy the same bundle build on a Base fork.

- Rebuild the MidnightAdapter factory fixture from morpho-org/vault-v2 `600b2ccbcae528d2e75325552f9efecfaa243cb5`, whose `take` returns `(buyerAssets, sellerAssets)`, and add a `@morpho-org/morpho-test/midnightAdapterBundle` entry point that deploys MidnightAdapterBundlesV1 (not audited) on an Anvil fork, registers its address for the test chain and makes it an allocator of a Vault V2. That entry point needs a `@morpho-org/morpho-ts` release with the `bundles.midnightAdapterBundlesV1` address slot; the other entry points are unaffected.

### Patch Changes

- Morpho Test also accepts the Test 2.16 and Midnight SDK 2.11 prereleases as peers, so it installs alongside the `next` releases of both packages.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.11.0
  - @morpho-org/blue-sdk@8.6.0
  - @morpho-org/morpho-ts@4.6.0
  - @morpho-org/test@2.17.0

## 4.5.0-next.4

### Minor Changes

- Realign the leverage actions to ZeroExLeverageBundlesV1 at morpho-org/bundles `3bf5314`. `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` and takes a trailing `wrappedNative`, its output bound is the floor `minCollateralToBuy`, Delever caps the collateral it sells with `maxCollateralToSell`, and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The action metadata fields `collateralToBuy` and `collateralToSell` become `minCollateralToBuy` and `maxCollateralToSell`.

  `lever` and `blueLever` take an optional `nativeAmount`: it is sent as the transaction `value`, which the bundle wraps into the chain's wNative for the user before pulling the deposits. It is refused unless the market's collateral or loan token is wNative and the amount is at most that token's pull (`NativeAmountOnNonWNativeAssetError`, `InputExceedsMaxError`, `ChainWNativeMissingError`); `getRequirements()` still approves the whole wNative pull. Without it the Lever sends no value and `wrappedNative` is the zero address.

  `close` and `blueClose` now refuse a position with collateral and no debt with `LeverageCloseWithoutDebtError` before signing, since the bundle runs the 0x swap even without debt and AllowanceHolder reverts on its empty calldata; withdraw such collateral with `market.withdrawCollateral`. `LeverageActionOracleDeviation` loses its `"noSwap"` status, and a Close's `settler` is no longer nullable.

  `@morpho-org/morpho-test/leverage` exports `etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`, `zeroExLeverageBundlesV1Bytecode` and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`, so fork tests deploy the same bundle build on a Base fork.

- Rebuild the MidnightAdapter factory fixture from morpho-org/vault-v2 `600b2ccbcae528d2e75325552f9efecfaa243cb5`, whose `take` returns `(buyerAssets, sellerAssets)`, and add a `@morpho-org/morpho-test/midnightAdapterBundle` entry point that deploys MidnightAdapterBundlesV1 (not audited) on an Anvil fork, registers its address for the test chain and makes it an allocator of a Vault V2. That entry point needs a `@morpho-org/morpho-ts` release with the `bundles.midnightAdapterBundlesV1` address slot; the other entry points are unaffected.

### Patch Changes

- Morpho Test also accepts the Test 2.16 and Midnight SDK 2.11 prereleases as peers, so it installs alongside the `next` releases of both packages.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.11.0-next.3
  - @morpho-org/blue-sdk@8.6.0-next.1
  - @morpho-org/test@2.17.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.4

## 4.5.0-next.3

### Minor Changes

- Realign the leverage actions to ZeroExLeverageBundlesV1 at morpho-org/bundles `3bf5314`. `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` and takes a trailing `wrappedNative`, its output bound is the floor `minCollateralToBuy`, Delever caps the collateral it sells with `maxCollateralToSell`, and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The action metadata fields `collateralToBuy` and `collateralToSell` become `minCollateralToBuy` and `maxCollateralToSell`.

  `lever` and `blueLever` take an optional `nativeAmount`: it is sent as the transaction `value`, which the bundle wraps into the chain's wNative for the user before pulling the deposits. It is refused unless the market's collateral or loan token is wNative and the amount is at most that token's pull (`NativeAmountOnNonWNativeAssetError`, `InputExceedsMaxError`, `ChainWNativeMissingError`); `getRequirements()` still approves the whole wNative pull. Without it the Lever sends no value and `wrappedNative` is the zero address.

  `close` and `blueClose` now refuse a position with collateral and no debt with `LeverageCloseWithoutDebtError` before signing, since the bundle runs the 0x swap even without debt and AllowanceHolder reverts on its empty calldata; withdraw such collateral with `market.withdrawCollateral`. `LeverageActionOracleDeviation` loses its `"noSwap"` status, and a Close's `settler` is no longer nullable.

  `@morpho-org/morpho-test/leverage` exports `etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`, `zeroExLeverageBundlesV1Bytecode` and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`, so fork tests deploy the same bundle build on a Base fork.

- Rebuild the MidnightAdapter factory fixture from morpho-org/vault-v2 `600b2ccbcae528d2e75325552f9efecfaa243cb5`, whose `take` returns `(buyerAssets, sellerAssets)`, and add a `@morpho-org/morpho-test/midnightAdapterBundle` entry point that deploys MidnightAdapterBundlesV1 (not audited) on an Anvil fork, registers its address for the test chain and makes it an allocator of a Vault V2. That entry point needs a `@morpho-org/morpho-ts` release with the `bundles.midnightAdapterBundlesV1` address slot; the other entry points are unaffected.

### Patch Changes

- Morpho Test also accepts the Test 2.16 and Midnight SDK 2.11 prereleases as peers, so it installs alongside the `next` releases of both packages.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.11.0-next.2
  - @morpho-org/blue-sdk@8.6.0-next.0
  - @morpho-org/test@2.17.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.3

## 4.5.0-next.2

### Minor Changes

- Realign the leverage actions to ZeroExLeverageBundlesV1 at morpho-org/bundles `3bf5314`. `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` and takes a trailing `wrappedNative`, its output bound is the floor `minCollateralToBuy`, Delever caps the collateral it sells with `maxCollateralToSell`, and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The action metadata fields `collateralToBuy` and `collateralToSell` become `minCollateralToBuy` and `maxCollateralToSell`.

  `lever` and `blueLever` take an optional `nativeAmount`: it is sent as the transaction `value`, which the bundle wraps into the chain's wNative for the user before pulling the deposits. It is refused unless the market's collateral or loan token is wNative and the amount is at most that token's pull (`NativeAmountOnNonWNativeAssetError`, `InputExceedsMaxError`, `ChainWNativeMissingError`); `getRequirements()` still approves the whole wNative pull. Without it the Lever sends no value and `wrappedNative` is the zero address.

  `close` and `blueClose` now refuse a position with collateral and no debt with `LeverageCloseWithoutDebtError` before signing, since the bundle runs the 0x swap even without debt and AllowanceHolder reverts on its empty calldata; withdraw such collateral with `market.withdrawCollateral`. `LeverageActionOracleDeviation` loses its `"noSwap"` status, and a Close's `settler` is no longer nullable.

  `@morpho-org/morpho-test/leverage` exports `etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`, `zeroExLeverageBundlesV1Bytecode` and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`, so fork tests deploy the same bundle build on a Base fork.

### Patch Changes

- Morpho Test also accepts the Test 2.16 and Midnight SDK 2.11 prereleases as peers, so it installs alongside the `next` releases of both packages.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.11.0-next.1
  - @morpho-org/blue-sdk@8.5.0-next.2
  - @morpho-org/test@2.16.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.2

## 4.4.1-next.1

### Patch Changes

- Morpho Test also accepts the Test 2.16 and Midnight SDK 2.11 prereleases as peers, so it installs alongside the `next` releases of both packages.
- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.11.0-next.0
  - @morpho-org/blue-sdk@8.5.0-next.1
  - @morpho-org/test@2.16.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.1

## 4.4.1-next.0

### Patch Changes

- Align morpho-ts peers with the 4.6.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.6.0-0`, accepting the planned `4.6.0-next` prereleases while rejecting stable 4.5.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.5.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.6.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.6 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts Blue SDK 8.5, Test 2.15 and Midnight SDK 2.7 and 2.8 prereleases. Its Test peer is `^2.14.0 || ^2.15.0-0`: stable 2.14.0 contains the registry constants used by the shared fixtures, but the 2.14.0 prereleases do not.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.8.0-next.0
  - @morpho-org/blue-sdk@8.5.0-next.0
  - @morpho-org/test@2.15.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.0

## 4.4.0

### Minor Changes

- `fundE2eMidnightWallets` now throws `InvalidMarketParameterError` instead of a `TypeError` when collateral funding is requested for a market with no collateral parameters.

### Patch Changes

- Add Alpen mainnet (chain 29032) metadata and Morpho Blue, Vault V2, adapter factory, allocator, oracle factory, pre-liquidation and standalone bundle deployments with their creation blocks. Pin an Alpen fork block for registry-driven tests. Midnight, a Vault V1 factory, wrapped-native tokens and Permit2 are not registered on Alpen.

  Patch maintained direct runtime dependents of morpho-ts so their latest releases resolve the new registry entry. Raise blue-sdk's morpho-ts peer floor to 4.5.0 so re-exported registry reads also resolve Alpen.

- Export shared chain fork-block constants from `@morpho-org/test` and derive the E2E registry's Ethereum, Base, Optimism and Tempo targets from them. Require `@morpho-org/test` 2.14.0 or newer for the constants. Public Vitest and Playwright default fork blocks are unchanged.
- Updated dependencies
  - @morpho-org/morpho-ts@4.5.0
  - @morpho-org/blue-sdk@8.4.0
  - @morpho-org/test@2.14.0

## 4.3.1-next.1

### Patch Changes

- Align morpho-ts peers with the 4.5.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.5.0-0`, accepting the planned `4.5.0-next` prereleases while rejecting stable 4.4.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.4.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.5.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.5 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts the matching Blue SDK 8.4, Test 2.14 and Midnight SDK 2.7 prereleases without dropping its older stable peer alternatives.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.7.0-next.1
  - @morpho-org/test@2.14.0-next.1
  - @morpho-org/morpho-ts@4.5.0-next.1
  - @morpho-org/blue-sdk@8.4.0-next.1

## 4.3.1-next.0

### Patch Changes

- Align morpho-ts peers with the 4.5.0 release line containing the shared Midnight ABIs and `MidnightPositionLib`. Blue SDK, Blue SDK Viem and Midnight SDK require `^4.5.0-0`, accepting the planned `4.5.0-next` prereleases while rejecting stable 4.4.0, which lacks these exports. Blue SDK Viem requires `@morpho-org/blue-sdk` `^8.4.0-0` for the Midnight adapter entities.

  The test packages retain their older stable morpho-ts alternatives and explicitly accept `4.5.0-next` prereleases. Only `@morpho-org/test/midnight` requires the new 4.5 exports; the root and `/fixtures` entrypoints remain independent of morpho-ts. Morpho Test also accepts the matching Blue SDK 8.4, Test 2.14 and Midnight SDK 2.7 prereleases without dropping its older stable peer alternatives.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.7.0-next.0
  - @morpho-org/test@2.14.0-next.0
  - @morpho-org/morpho-ts@4.5.0-next.0
  - @morpho-org/blue-sdk@8.4.0-next.0

## 4.3.0

### Minor Changes

- Export the installed package version as a browser-safe `version` constant from the package root.

  If you `export *` from more than one Morpho package, their `version` exports conflict. Pick one with an explicit `export { version } from "@morpho-org/morpho-test"`, which takes precedence over the wildcards, and alias any others, for example `export { version as morphoTestVersion } from "@morpho-org/morpho-test"`.

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk@8.3.0
  - @morpho-org/midnight-sdk@2.6.0
  - @morpho-org/morpho-ts@4.4.0
  - @morpho-org/test@2.13.0

## 4.2.1

### Patch Changes

- Keep synthetic WETH9 E2E asset balances backed by native currency when funding wallets, including Midnight collateral. Repeated funding and balance decreases now preserve total supply and allow withdrawals on compatible Anvil chains.
- Remove mainnet DAI from the simple-permit token fixtures because it supports only the legacy DAI permit format, not ERC-2612.
- Correct the mainnet bbUsdc vault fixture's asset to USDC instead of WETH so tests using the fixture reference the vault's actual underlying token.
- Updated dependencies
  - @morpho-org/morpho-ts@4.3.1
  - @morpho-org/blue-sdk@8.2.3
  - @morpho-org/midnight-sdk@2.5.1

## 4.2.0

### Minor Changes

- Expose shared Midnight E2E market, wallet funding and readonly offer fixtures through `@morpho-org/morpho-test/midnight`, requiring the optional midnight-sdk ^2.2.0 peer. Share asset setup helpers through the root entrypoint without loading Midnight SDK.

### Patch Changes

- Updated dependencies
  - @morpho-org/midnight-sdk@2.3.0
  - @morpho-org/blue-sdk@8.1.0
  - @morpho-org/test@2.12.0

## 4.1.0

### Minor Changes

- Add a fork-installed WETH9 asset for chains without registered wNative, with the `getE2eAsset`,
  `E2E_ASSET`, `E2E_ASSET_BYTECODE`, and `E2E_ASSET_STORAGE` exports. Tempo is omitted from default
  E2E runs (its fork block is kept) and reported as skipped when selected, until Anvil can mine its
  Blue createMarket transaction.
- Add registry-driven E2E eligibility helpers. `getE2eEligibility`, `getE2eMatrix` and `getE2eRuns` decide which chains an E2E scenario runs on from the labels it requires in the canonical address registry (e.g. `bundles.vaultBundlesV1`, `midnight`), so registering a deployment enables the matching scenarios on that chain without editing tests. Each target forks at the highest of `E2E_FORK_BLOCKS[chainId]` and the required labels' deployment blocks, using the Morpho eRPC (`getErpcForkUrl` from `@morpho-org/test`, which this release requires at `^2.11.0`) when `ERPC_SECRET` is set. Required deployments with no registered block are listed in `undatedDeployments` for the harness to check onchain. `E2E_CHAINS` restricts the run to some chains and throws `E2eUnknownChainError` on an unknown entry and `E2eErpcSecretUnsetError` when a selected chain has no `ERPC_SECRET`; without a secret, unselected eligible chains are skipped. A registered scenario without a fork block throws `E2eForkBlockMissingError`.

### Patch Changes

- Return Tempo to the E2E matrix, superseding the Tempo omission in `e2e-fallback-asset`.
  `createViemTest` from `@morpho-org/test/vitest` now funds the test account's pathUSD fee-token
  balance on Tempo and throws `AnvilFeeTokenFundingError` if the write does not produce the expected
  balance.
  `@morpho-org/morpho-test` now requires `@morpho-org/test` `^2.11.0`.
- Updated dependencies
  - @morpho-org/test@2.11.0
  - @morpho-org/morpho-ts@4.0.1
  - @morpho-org/blue-sdk@8.0.1

## 4.0.5

### Patch Changes

- Remove the MidnightBundles (V1) contract symbols, per ADR-2026-10-02-midnight-bundles-v2-sdk-actions. `midnight-sdk` drops `midnightBundlesAbi`; `morpho-ts` drops the `midnightBundles` address and deployment-block keys, and `blue-sdk` re-exports the narrowed registries (it now peers on `morpho-ts` ^4). The `evm-simulation` bundle-retention guard restricts `midnightBundlesV2` instead of `midnightBundles` (see `docs/migrations/evm-simulation-v5-to-v6.md`). `blue-sdk-viem` and `morpho-test` widen their peer ranges to the new majors. Integrations that still use V1 stay on the previous majors.
- Updated dependencies
  - @morpho-org/morpho-ts@4.0.0
  - @morpho-org/blue-sdk@8.0.0

## 4.0.4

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

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e)]:
  - @morpho-org/morpho-ts@3.0.0
  - @morpho-org/blue-sdk@7.0.0

## 4.0.4-next.0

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

- Updated dependencies [[`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e)]:
  - @morpho-org/morpho-ts@3.0.0-next.0
  - @morpho-org/blue-sdk@7.0.0-next.1

## 4.0.3

### Patch Changes

- [#862](https://github.com/morpho-org/sdks/pull/862) [`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Fix published CJS/ESM package entrypoint metadata so legacy main/type resolution and conditional exports point at built files.

- Updated dependencies [[`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57)]:
  - @morpho-org/blue-sdk@6.3.1

## 4.0.2

### Patch Changes

- [#712](https://github.com/morpho-org/sdks/pull/712) [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4) Thanks [@0xbulma](https://github.com/0xbulma)! - Move shared Blue and Midnight SDK primitives to `@morpho-org/morpho-ts`: chain metadata, address/deployment registries, fixed-point math helpers, shared bigint types, typed registry/math errors, `ORACLE_PRICE_SCALE`, `assertNonNegative`, and `_try`.

  Expose shared ABI literals through `@morpho-org/morpho-ts/abis` so root utility imports do not load the ABI table.

  Model addresses as a unified flat Morpho registry so Blue and Midnight addresses live on the same chain entry and resolve through the protocol-agnostic `getChainAddresses`, `getChainAddress`, and `registerCustomAddresses` helpers.

  Keep `@morpho-org/blue-sdk` compatible by re-exporting the extracted chain, address, math, `_try`, and error surfaces from `@morpho-org/morpho-ts`, and remove the now-unused lodash registry merge dependencies from `@morpho-org/blue-sdk`.

  Expose the shared address registry helpers and registry types through `@morpho-org/morpho-sdk` so integrators can import the cross-protocol address surface from the main SDK package.

  Update maintained dependents of `@morpho-org/blue-sdk` and `@morpho-org/morpho-ts`, including peer dependents, so published packages resolve the extracted shared primitives used by the Blue SDK compatibility layer.

- Updated dependencies [[`1848eb4`](https://github.com/morpho-org/sdks/commit/1848eb47e794acbf50eedd4a10eb51fee8576a1b), [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1), [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4), [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb)]:
  - @morpho-org/morpho-ts@2.7.0
  - @morpho-org/blue-sdk@6.3.0

## 4.0.1

### Patch Changes

- [#742](https://github.com/morpho-org/sdks/pull/742) [`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fix npm source metadata by publishing full repository URLs and monorepo package directories.

- Updated dependencies [[`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7)]:
  - @morpho-org/blue-sdk@6.0.1
  - @morpho-org/morpho-ts@2.5.3
  - @morpho-org/test@2.8.1

## 4.0.0

### Patch Changes

- Updated dependencies [[`79443e5`](https://github.com/morpho-org/sdks/commit/79443e5814e939428b7e5bbeb30729903305cf81), [`79443e5`](https://github.com/morpho-org/sdks/commit/79443e5814e939428b7e5bbeb30729903305cf81)]:
  - @morpho-org/test@2.8.0

## 3.0.0

### Patch Changes

- Updated dependencies [[`c9796ab`](https://github.com/morpho-org/sdks/commit/c9796ab033c7fe3ac7241542f3b1a85d17e9b987)]:
  - @morpho-org/blue-sdk@6.0.0
