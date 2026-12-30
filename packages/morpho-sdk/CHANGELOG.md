# @morpho-org/morpho-sdk

## 10.18.0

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

- Prepare standalone Blue supply and collateral supply plans with cached market parameters using the new `BlueSupplyMarketSnapshot` type. Full market snapshots still work as inputs.

  In the beta `BlueSupplyPlanParams` and `BlueSupplyCollateralPlanParams` types, `marketData.market` now exposes only `id` and `params`. If you read market totals through either type, keep the full snapshot separately and read totals from it.

- A Blue Delever now signs a `maxLtv` at most 1 wei below the market's LLTV. `computeDeleverLimits`, `MorphoBlue.delever` and `prepareBlueDelever` sign the lower of the previous value and `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN`, a new exported constant (1 wei, WAD-scaled). Before, a position within 0.25% of the LLTV, or past it, signed a value at or above the LLTV: at 85.828% on an 86% LLTV market, 86.0431%. The Delevers that build are unchanged, and a position at or past the LLTV can still reduce risk. At an identical oracle price in the bundle's check and in Morpho Blue's, only a Delever whose final LTV, rounded up, is exactly the LLTV, which Morpho Blue accepts, now reverts in the bundle with `LtvExceeded`; if the price the bundle reads at the end is lower, it also refuses a final LTV at or above the LLTV at that read.

  `simulate()` in `@morpho-org/evm-simulation` now fails a `blueDelever` whose signed `maxLtv` is at or above the LLTV with `LeverageOperationMismatchError` (`reason: "unsafeMaxLtv"`), and `@morpho-org/calldata-verifier` and the Go verifier refuse a `blue.delever` whose `maxLtv` is at or above the LLTV with their `max_ltv` amount error. They previously refused only `type(uint256).max`, so they now refuse a near-liquidation Delever built by an earlier `@morpho-org/morpho-sdk`, a stored plan included: build it again with this version, and upgrade a service that rebuilds a transaction to compare it together with the one that builds it. Transactions already signed are not affected onchain.

  The bound adds no margin over Morpho Blue's health check, and does not protect a position from a price drop after execution or from a lagging oracle.

- `isTransportError` recognizes an HTTP 408, 429 or 5xx response whose body is a JSON-RPC error. The SDK could take such a provider failure for a contract revert: `fetchMarket` returned a market without its `price`, `fetchToken` returned a token without its `name` or threw `UnknownTokenError`, and `getRequirements()` asked for an approval instead of a permit. These reads now reject with viem's error, as for any other provider failure, and a deployless query that fails this way is no longer retried as separate reads. This needs viem 2.57.12 or later, which reports the status of such a response.
- Add the routing counter. `routing`, a top-level field of the package manifest and a constant exported from the package root, starts at 1 and rises by one each time a change to the package alters where an existing action sends a transaction: the contract or function it calls or signs for, its calls and signatures or their order, or the address of a contract it names, or removes the action. A release that carries several such changes raises it by as many. Read it with `npm view @morpho-org/morpho-sdk@<version> routing`; a changelog entry that starts with `Routing` says what changed. An equal counter between two versions means that no routing change was found, for the `@morpho-org` dependency versions each release was built with and within one release channel: the README says how to read it.
- Blue Lever, Delever and Close TransactionPlans now request the same prerequisites as the Blue entity for the ZeroExLeverageBundlesV1 shipped in the SDK registry. Lever approvals are unlimited, capped per token by `MAX_TOKEN_APPROVALS`, with a zero reset first for approve-once tokens. A missing bundle authorization is granted before the action and left in place, so the action is the last step. For a bundle registered with `registerCustomAddresses`, plans keep exact approvals and still revoke the grant after the action. Plans stored by earlier versions still restore and build.

  `simulateTransactionPlan` accepts a leverage plan that grants the shipped bundle without revoking it, still accepts a stored plan that revokes it, and still requires the revoke after a grant to a registered bundle.

### Patch Changes

- Plan Vault V2 reallocations that never take more from a source market than the vault holds there at the snapshot. When `options.timestamp` was later than the snapshot, `getVaultV2BlueReallocations` and `computeVaultV2BlueReallocations` counted interest the vault had not earned yet, so a plan that emptied the vault's position reverted with `Panic(0x11)` if it was included before that time. `getPublicReallocationLiquidity`, `getAvailableLiquidityToUtilization`, `findVaultV2BlueReallocationOutsideCaps` and `findVaultV2BlueReallocationFittingAssets` apply the same limit.

  Plans made at the snapshot's `timestamp` keep the same amounts. Two cases that could land before change.

  First, a plan made for a later time that empties a vault's position, and is included at or after that time, now moves slightly less. It takes the rest from other markets or vaults within your `maxPenalty`, or throws `InsufficientSharedLiquidityError` when the operation needs the missing interest.

  Second, a `VaultV2BlueReallocationData` you build yourself without `timestamp` counts as read at the latest market or vault update it contains. Planning it at the time of the block you read it at can then also move slightly less, or throw `InsufficientSharedLiquidityError`, although the vault already holds that interest. To avoid this, set the snapshot's `timestamp` to that block's timestamp. Snapshots from `getVaultV2BlueReallocationData` already have it.

  Pass the snapshot block's timestamp as `options.timestamp`, or leave it out, and fetch a new snapshot shortly before submitting. Don't plan again from the `data` returned by a plan made for a later time: it is the simulated state at that time, so the limit doesn't apply to interest counted there. The limit is computed on the snapshot and doesn't guarantee that the transaction lands: rounding, another borrow or reallocation, or a loss can still change the result, so simulate the transaction before signing.

- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.11.0

## 10.17.0

### Minor Changes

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

- `validateZeroExSwapData` now also returns `zeroExFeePpm`, the rate of the matched 0x fee as the swap encodes it. Compare a fee cap with this rate: the amount a quote reports for a buy-token fee is only an estimate.

### Patch Changes

- `AccrualVault.maxDeposit` now returns exactly what a MetaMorpho 1.0 or 1.1 vault accepts at the timestamp the vault is accrued to. It rounded the assets already supplied to each market down where the contract rounds them up, so the limit could be up to one base unit too high per market in the supply queue, and depositing it reverted with `AllCapsReached`. Vault V2 limits that go through a MetaMorpho vault are corrected too. Call `accrueInterest` on a freshly fetched vault first: the contract counts pending interest against the caps. Interest earned after that timestamp and before the deposit lands still uses up room.
- With signatures enabled, request an approval instead of rejecting with `MalformedTokenMetadataError` when the token funding an operation returns malformed metadata, such as stETH, whose `eip712Domain()` does not follow EIP-5267. This covers `getBundlesTokenRequirements`, the `getRequirements()` of vault and Blue operations, TransactionPlan preparers and the `wdk-protocol-lending-morpho-evm` requirement methods. The SDK still never requests a permit for such a token, and `fetchToken` and `encodeErc20Permit` still throw `MalformedTokenMetadataError`.
- Register `MidnightAdapterBundlesV1` on Ethereum, Base, Arbitrum,
  Optimism, Polygon, World Chain, Unichain, Katana, Monad, Stable, Tempo,
  Robinhood Chain, Arc, and Alpen. The TypeScript registry includes the deployment
  blocks, and the Go calldata verifier recognizes the shipped addresses.

  Remove any custom registration of a different bundle address or deployment
  block on these chains before upgrading. Registries reject values that conflict
  with a shipped deployment.

- With signatures enabled, request an approval instead of an ERC-2612 permit for tokens whose `PERMIT_TYPEHASH` is not ERC-2612's, such as USDD, CHAI and RAI, which copied DAI's permit. The SDK requested a signature that these tokens refuse, so the transaction reverted. Requirement helpers and TransactionPlan preparers now read `PERMIT_TYPEHASH` in parallel with `DOMAIN_SEPARATOR`; a token that does not expose it keeps its permit. A client with `batch.multicall` sends these reads in one `eth_call` on chains where viem knows Multicall3; otherwise the lookup makes one more call. `encodeErc20Permit` and `getPermitTypedData`, which do not read `PERMIT_TYPEHASH`, still build an ERC-2612 permit for any token.
- Updated dependencies
  - @morpho-org/blue-sdk@8.9.1
  - @morpho-org/morpho-ts@4.12.0

## 10.16.1

### Patch Changes

- Register Circle's USDC on Cronos, XDC, Sonic, X Layer, Pharos, Morph and Arc, and its EURC on Cronos, Arc and Ink. Direct calls to `getPermitTypedData` and `encodeErc20Permit` now use permit version `"2"` for these tokens, which reject the `"1"` they got before.

  Correct Plume's USDC to `0x222365EF19F7947e5484218551B56bb3965Aa7aF`, the token Circle lists. The registry held `0xc98E8c6cB80AC48E4bbD3B56f5895DD64dA7d10a`, the implementation contract behind it, which has no supply, symbol or decimals.

  Upgrade note: if you already pass a different `usdc` or `eurc` to `registerCustomAddresses` on one of these chains, such as the bridged USDC.e on X Layer, the call now throws `RegistryValueAlreadyRegisteredError` and rejects all its entries. Remove those entries before upgrading.

- `VaultV2Errors.UnsupportedLiquidityAdapter` takes an optional second `factory` argument, exposed as the readonly `factory` field. When it is set, the message names that factory and says the SDK can't compute `maxDeposit` for adapters from it. `VaultV2MorphoMarketV1Adapter` and `AccrualVaultV2MorphoMarketV1Adapter` gain an optional readonly `factory` field, kept by `accrueInterest`. `AccrualVaultV2.maxDeposit` passes the liquidity adapter's `factory` to the error when the vault's liquidity adapter is a first-generation `MorphoMarketV1Adapter`, which the SDK does not support as a liquidity adapter.

  The `@morpho-org/blue-sdk-viem` fetchers that hydrate a first-generation `MorphoMarketV1Adapter` (`fetchVaultV2MorphoMarketV1Adapter`, `fetchVaultV2Adapter`, `fetchAccrualVaultV2Adapter` and `fetchAccrualVaultV2`) set its `factory` to the chain's registered `morphoMarketV1AdapterFactory`, which they already check created the adapter. No extra call is made.

  `@morpho-org/morpho-sdk` keeps the adapter's `factory` when it clones Vault V2 adapters for BluePublicAllocator reallocation data.

- With signatures enabled, request an ERC-2612 permit instead of an approval for tokens whose EIP-712 domain version is not the one the address registry implies, such as USDC on X Layer and Arc, cbBTC and cbETH. For a token without an EIP-5267 domain, requirement helpers and TransactionPlan preparers now read its `version()` in parallel with `DOMAIN_SEPARATOR` and sign whichever of that version, `"1"` and `"2"` matches the separator. A client with `batch.multicall` sends both reads in one `eth_call` on chains where viem knows Multicall3; otherwise the lookup makes one more call. `encodeErc20Permit` and `getPermitTypedData`, which do not read `DOMAIN_SEPARATOR`, still take the version from the registry.
- Updated dependencies
  - @morpho-org/morpho-ts@4.11.0
  - @morpho-org/blue-sdk@8.9.0
  - @morpho-org/blue-sdk-viem@7.10.1

## 10.16.0

### Minor Changes

- Allow Vault V1 and V2 exact-asset withdrawal plans to use a caller-selected WAD-scaled share-allowance tolerance. Omit it to keep the 3 bps default, or pass `0n` to disable the buffer. This does not impose an on-chain slippage limit or change the stored plan format.

  Upgrade `@morpho-org/morpho-sdk` and `@morpho-org/evm-simulation` together before using a custom withdrawal tolerance with `simulateTransactionPlan`. The simulator rebuilds the allowance quote from the intent and must resolve an SDK that honors the same tolerance.

- Reject a market's entry gate as a Midnight asset or referral fee recipient. The existing `MidnightContractReceiverError` identifies the blocked destination as `enterGate`.
- Reject takeable Midnight offers whose expiry precedes their start, and require exactly one nonzero offer cap when building a take or restoring a take plan. Valid offer caps and time windows are unchanged.
- Build Vault V2 Midnight allocator transactions and serializable TransactionPlans for credit redemption, offer group cancellation and single or multi-market rate lending. Simulate the adapter's credit and vault payout and verify the ordered calls in TypeScript and Go.

### Patch Changes

- Exclude LunarBase from 0x quotes for Lever, Delever and Close. On Base, LunarBase rejects the swap when the transaction has already called Morpho Blue, so the transaction reverts. Upgrade services that share signed quotes together or fetch a fresh quote on the receiving service because the signed URL has changed.
- Updated dependencies
  - @morpho-org/midnight-sdk@2.12.1

## 10.15.3

### Patch Changes

- Allow 0x to route Lever, Delever and Close quotes through TideFi again. Swaps can revert if price updates stop. Upgrade services that share signed quotes together or fetch a fresh quote on the receiving service because the signed URL has changed.

## 10.15.2

### Patch Changes

- Check a Midnight take's slippage bound against the outcome of filling it across the supplied offers, best price first and each offer up to its `units`, instead of the whole target at the best offer's price. A take whose best offer is smaller than its target and whose next offers are more than 10% worse was refused with `MidnightTakeBoundTooLooseError` even when its bound matched its exact fill; it now builds. `validateMidnightTakeBound` sorts the offers itself, prices any part of the target the offers cannot fill at the best offer, and never refuses a bound it accepted before. `simulate()` applies the same check to MidnightBundlesV2 takes.
- Allow 0x to route Lever, Delever and Close quotes through Hanji again.

## 10.15.1

### Patch Changes

- Exclude Hanji from 0x quotes for Lever, Delever and Close. On Base, Hanji can return no liquidity and cause the swap to revert after the transaction has already called Morpho Blue.

## 10.15.0

### Minor Changes

- `planTransactionPlanIntent` now resolves `blueLever`, `blueDelever` and `blueClose` intents, with no RPC read and no clock, and `TransactionPlanIntentResolution` gains `leverage`: the ZeroExLeverageBundlesV1 the operation calls, the ERC-20 pulls it makes from the account, and whether the bundle must be authorized on Morpho. `prepareBlueLever`, `prepareBlueDelever` and `prepareBlueClose` build their operation step from the same resolution, so the plan and the resolved terms share one formula.
- `planTransactionPlanIntent` now resolves the direct Midnight intents, with no RPC read and no clock: `midnightSupplyCollateral`, `midnightSupplyCollateralWithNative`, `midnightSupplyCollateralBatch`, `midnightWithdrawCollateral`, `midnightWithdrawCollateralBatch`, `midnightRedeem`, `midnightRepayWithdrawCollateral` and `midnightCancelOffers`. `TransactionPlanIntentResolution` gains `midnight`: the tokens the operation pulls with their spender, and the address the account must authorize on Midnight. The prepare functions build their operation step from the same resolution, so prepared plans are unchanged.
- `planTransactionPlanIntent` now resolves the unfunded Midnight maker publications, with no RPC read and no clock: `midnightMakeLend`, `midnightMakeBorrow`, `midnightMakeRepay` and `midnightMakeWithdraw`. Their action omits the compressed `payload`; `TransactionPlanIntentResolution` gains `publication.items`, the `(offer, ratifierData)` items the payload must decode to. A lend or repay publication returns the loan-token allowance to Midnight in `midnight.tokenPulls`, and every publication returns MidnightBundlesV2 as `midnight.authorized`. Prepared plans are unchanged.
- `planTransactionPlanIntent` now resolves the Midnight take intents, with no RPC read and no clock: `midnightTakeLend`, `midnightTakeBorrow`, `midnightSupplyCollateralTakeBorrow`, `midnightTakeWithdraw` and `midnightTakeRepayWithdrawCollateral`. Each returns `midnight`: the tokens the take pulls with MidnightBundlesV2 as spender (none for a credit withdrawal), and MidnightBundlesV2 as the address the account must authorize on Midnight. The prepare functions build their take step from the same resolution, so prepared plans are unchanged.
- New experimental `planTransactionPlanIntent(intent)` rebuilds, with no RPC read and no clock, the terms a TransactionPlan prepared from an intent must hold: its header, operation action and the token pull and Morpho authorization it needs. It covers Vault V1 and V2 deposit, withdraw and redeem, Vault V1 to V2 migration and the Blue supply, withdraw, collateral, borrow, repay and combined intents, and requires `params.now`. New types: `TransactionPlanIntent`, `TransactionPlanIntentParams`, `TransactionPlanIntentResolution`. The vault and Blue prepare functions run the same pure resolution, so their plans are unchanged.
- `planTransactionPlanIntent` now resolves `blueRefinance` and `blueWithdrawBuyCallback` with no RPC read, and `TransactionPlanIntentResolution` gains `quote`: the amounts the operation's execution resolves, quoted from the intent's snapshots. A refinance quotes every source borrow share as burned and caps the destination borrow shares minted at the source debt projected to the quote horizon, plus the referral fee and allocator penalties, converted up at the destination's snapshot share price; a BlueBuyCallback withdrawal quotes every callback share and its snapshot assets. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` derive both intents' limits instead of failing as `unsupportedLimits`, passing that quote to `toSimulationLimits(action, options)` as `expected` and measuring a BlueBuyCallback withdrawal on the callback. Prepared plans are unchanged.
- `simulateTransactionPlan` now derives the limits of a `midnightSupplyBlueMakeLend` plan instead of failing as `unsupportedLimits`: the exact parked amount as `assetsPaid`, and as `sharesMinted` the Blue supply shares that amount converts to (rounded down) in the market read and accrued at the pinned block, the floor `prepareMidnightSupplyBlueMakeLend` checks. `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })`, which read nothing, still fail it as `unsupportedLimits`. morpho-sdk adds `quoteBlueParkingShares(market, { assets, timestamp })`, the preparer's share-floor quote, and `planTransactionPlanIntent` resolves the intent with no RPC read. Prepared plans are unchanged.
- `planTransactionPlanIntent` now resolves `vaultV2ForceWithdraw` with no RPC read, returning the share allowance pulled through VaultExitBundlesV1 and a `quote` whose `assetsReceived` is `previewVaultV2ForceWithdraw`'s net assets for the exit. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` derive its limits from it instead of failing as `unsupportedLimits`; the burn cap still comes from the signed share-price floor. `vaultV2ForceRedeem` still fails closed. Prepared plans are unchanged.
- `planTransactionPlanIntent` now resolves `vaultV1InKindRedeem` and `vaultV2InKindRedeem` with no RPC read, returning the share allowance pulled through VaultExitBundlesV1 and a `quote`: that allowance as a cap on the shares burned, the vault's idle assets as the wallet payout, and `positions`, a floor on the Blue supply shares delivered per market. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` derive both in-kind exits' limits from it instead of failing as `unsupportedLimits`. The cap and floors are checked within the default slippage tolerance. Prepared plans are unchanged.
- `planTransactionPlanIntent` now resolves `midnightSupplyCollateralMakeBorrow` with no RPC read, returning each collateral token's summed pull to MidnightBundlesV2, the bundle authorization and the publication's payload items. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` derive its limits instead of failing as `unsupportedLimits`: the `midnightSupplyCollateralMakeBorrow` operation `toSimulationLimits(action, { owner, market })` gives the rebuilt publication, and the plan's payload must decode to the intent's offer tree. Prepared plans are unchanged.
- `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` now derive the limits of BlueFallbackRolling plans instead of failing as `unsupportedLimits`. A `midnightSetBlueFallbackRolling` intent gets its exact `midnightBlueFallbackRollingSetConfig` effect, and the Midnight and Morpho Blue authorizations of BlueFallbackRolling the plan adds before an enabling `setConfig` each get their exact authorization effect; any other step before it fails as `intentMismatch`. A `midnightRoll` intent of the account's own position gets the roll limit `toMidnightRollSimulationLimits` gives its rebuilt action; a roll of another borrower's position still fails as `unsupportedLimits`. `planTransactionPlanIntent` resolves both intents with no RPC read and returns `rolling.authorized` for an enabling `setConfig`. Prepared plans are unchanged.

## 10.14.0

### Minor Changes

- Register the deployed `BlueFallbackRolling` periphery, which rolls a borrower's Midnight debt and single activated collateral into a Morpho Blue market. `morpho-ts` adds the `blueFallbackRolling` address and its creation block on every chain with a Midnight deployment: Ethereum, Base, Arbitrum, Optimism, Polygon, World Chain, Unichain, Katana, Monad, Stable, Tempo, Robinhood, Arc and Alpen. The addresses come from the morpho-org/deployments address book at commit `a2921f15b4b4d0241d7b5fd462cf99656af06a81`. Each deployment's creation code matches `BlueFallbackRolling` built from morpho-org/midnight commit `06de6396563b98cabd710cc5ad6da9a8138e4996`, and each points `MIDNIGHT()` and `BLUE()` at the chain's registered Midnight and Morpho Blue. `midnight-sdk` exports `blueFallbackRollingAbi`, whose `roll` market tuples reuse the shared `midnightMarketAbi` and `marketParamsAbi` components, and `morpho-sdk` re-exports it as `midnightBlueFallbackRollingAbi` from `/abis` and as `blueFallbackRollingAbi` from `/midnight/abis`.

  Upgrade note: if you already pass `blueFallbackRolling` to `registerCustomAddresses` on one of these chains with a different address or block, the call now throws `RegistryValueAlreadyRegisteredError` and rejects all its entries. Remove those custom `blueFallbackRolling` entries before upgrading.

- Add Midnight to Morpho Blue fallback rolling, mapped 1:1 to the `BlueFallbackRolling` contract. `client.morpho.midnight(chainId).setBlueFallbackRolling(...)` encodes `setConfig(user, midnightMarket, blueMarket, start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets, enabled)` exactly as given; with `enabled: true`, `getRequirements()` returns the missing Midnight and Morpho Blue authorizations of `BlueFallbackRolling`. `client.morpho.midnight(chainId).roll(...)` encodes `roll(midnightMarket, blueMarketParams, user, start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets, assets)` for any sender, with no requirements. Neither applies a default window or incentive or checks the position; simulate before sending. New low-level builders `midnightBlueFallbackRollingSetConfig` and `midnightBlueFallbackRollingRoll`, the helper `getMidnightRollBlueMarketParams`, which derives the Blue market that matches a Midnight collateral, the `midnightBlueFallbackRollingSetConfig` and `midnightBlueFallbackRollingRoll` action types, and the typed errors `InvalidBlueFallbackRollingConfigError` and `MidnightRollBlueMarketMismatchError`. The Midnight authorization helpers accept `blueFallbackRolling` as a target.

  `BlueFallbackRolling` was audited by Blackthorn and Trust Security; the reports are in the morpho-org/midnight repository under `audits/`.

- Add TransactionPlan preparers for Midnight to Morpho Blue fallback rolling. `prepareMidnightSetBlueFallbackRolling` plans `BlueFallbackRolling.setConfig` for the submitting account; when enabling, it reads the Midnight and Morpho Blue authorizations of `BlueFallbackRolling` and adds a `midnightBlueFallbackRollingAuthorization` and a `midnightBlueFallbackRollingMorphoAuthorization` step for each one that is missing. `prepareMidnightRoll` plans one `BlueFallbackRolling.roll` for any sender, with `user` defaulting to the sender. Both plans serialize, restore and build through the standard TransactionPlan functions; simulate against current state before sending.
- `fetchZeroExQuote` now verifies 0x response signatures (RFC 9421, Ed25519) by default. It asks 0x to sign the response, checks the signature against the exact request before parsing it, and returns the verified bytes in `quote.signedResponse`. A response that fails a check throws a `ZeroExResponseSignatureError` subclass. The SDK trusts the keys 0x publishes, exported as `ZERO_EX_SIGNING_KEYS`; pass `trustedSigningKeys` to replace them, for example to add a key 0x announced before an SDK release ships it, or `unsafeSkipSignatureVerification: true` to accept unverified quotes. If you pass a custom `fetch`, keep the response's `Content-Type`, `Content-Digest`, `Signature-Input` and `Signature` headers and exact body bytes. `verifyZeroExResponseSignature` runs the same checks on a response you already hold, within 60 seconds of signing.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.10.0
  - @morpho-org/midnight-sdk@2.12.0

## 10.13.0

### Minor Changes

- Widen the execution LTV buffer to 1% so signed Blue, Lever and Delever `maxLtv` limits tolerate an oracle drop of up to 1% between signing and execution, up from 0.25%. `getExecutionMaxLtv` now returns `min(min(ltv, cap) / (1 − DEFAULT_EXECUTION_LTV_BUFFER), cap / (1 − DEFAULT_EXECUTION_CAP_BUFFER))`, so headroom shrinks from 1% to 0.25% as the LTV nears the cap. For Blue and Lever, whose cap is `getSafeLtv(lltv)`, a signed `maxLtv` is still at most `getSafeLtv(lltv) / (1 − 0.25%)`, strictly below the LLTV; a Delever caps at the LTV of doing nothing and relies on Blue's health check. `DEFAULT_EXECUTION_LTV_BUFFER` is now 1% and the new `DEFAULT_EXECUTION_CAP_BUFFER` (0.25%) is exported. The LLTV buffer stays at 0.5%.

  Migration: a verifier that bounds the signed `maxLtv` with `getSafeLtv(lltv) / (1 − DEFAULT_EXECUTION_LTV_BUFFER)` now accepts values above the LLTV. Use `DEFAULT_EXECUTION_CAP_BUFFER` in that formula, or `getExecutionMaxLtv({ ltv: cap, cap })`.

## 10.12.0

### Minor Changes

- `simulate()` adds a non-blocking `LEVERAGE_EXIT_ORACLE_DEVIATION` warning to `report.warnings` for a ZeroExLeverageBundlesV1 Delever or Close, called directly on the registered bundle, whose signed worst swap price is more than 15% below its market oracle price at the simulation block, or cannot be compared with it. The exit still simulates and the warning leaves `ok` unchanged, but an oracle read that fails in transport ends the run with `ok: false` and `RpcTransportError` before execution, like every other simulation read; a signing service that rejects every warning now refuses such an exit. `morpho-sdk` exports the threshold as `LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING`. The simulation reads one more oracle `price()` per distinct market oracle of a direct Delever or Close.
- Refuse a Midnight take whose slippage bound gives no real protection. The MidnightBundlesV2 take builders, the unaudited MidnightAdapterBundlesV1 buy and sell builders, the Midnight entity take methods and the TransactionPlan take preparers now throw `MidnightTakeBoundTooLooseError` when `minUnits`, `minSellerAssets`, `maxBuyerAssets` or `maxUnits` is more than `MIDNIGHT_MAX_TAKE_SLIPPAGE` (10%) looser than the outcome at the best price among the supplied offers. The entity methods and preparers also throw `MidnightContinuousFeeCeilingTooLooseError` when a buy's `maxContinuousFee` is more than 10% above the market's continuous fee, so `maxUint256` is no longer accepted there: pass `BigInt(marketData.continuousFee)`. Export `validateMidnightTakeBound` and `MIDNIGHT_MAX_SETTLEMENT_FEE`. `simulate()` fails a direct MidnightBundlesV2 take whose signed bound breaks the same rule with `MidnightTakeBoundTooLooseSimulationError` (`MIDNIGHT_TAKE_BOUND_TOO_LOOSE`).
- Add experimental Blue close TransactionPlans for exact-output 0x quotes. The plan revokes authorization it granted and leaves pre-existing authorization unchanged.
- Add experimental Blue delever TransactionPlans for exact-input and exact-output 0x quotes. When the leverage bundle is not yet authorized, the plan grants access before the action and revokes it afterward. The calldata verifier recognizes the paired revoke.

  Blue leverage plans verify the RPC chain ID before reading allowances or authorization.

  A plan's revoke step still builds for the original bundle after the registry changes.

- Add experimental Blue lever TransactionPlans with exact-output 0x quotes and automatic Vault V2 reallocations. The plan retains entity native funding, issues exact approvals for missing allowances, and revokes any Morpho authorization it grants.
- Apply the Vault V2 entity's Midnight liquidity checks when preparing deposit, withdrawal and redemption TransactionPlans. Address-only redemption checks the liquidity adapter only on chains with a registered Midnight adapter factory and fetches accrued vault state only when the factory recognizes the adapter. Passing an accrued vault snapshot skips the adapter and vault-state reads. The Midnight redemption `InputExceedsMaxError` from both the entity and the plans now reports as `max` the largest share amount that fits within the available liquidity; the entity previously reported a lower value.

### Patch Changes

- Report deposit and withdraw capacity for Vault V2 fee wrappers, whose `MorphoVaultV1Adapter` wraps another Vault V2.

  - `blue-sdk`: `AccrualVaultV2MorphoVaultV1Adapter` takes an optional fourth constructor argument and exposes it as `accrualVaultV2`, the wrapped Vault V2's capacity state. When it is set, the adapter's `maxDeposit` and `maxWithdraw` delegate to that vault (its idle assets, liquidity adapter and allocation caps) instead of returning zero, and `accrueInterest` accrues it to the requested timestamp. Until the adapter is accrued, withdraw capacity values the shares at the onchain redeemable value in `underlyingVaultV2Assets`; after `accrueInterest`, at the projected wrapped vault. Valuation still uses `underlyingVaultV2Assets`. Without it, capacity stays zero as before.
  - `blue-sdk-viem`: `fetchAccrualVaultV2` reads the Vault V2 wrapped by the liquidity adapter at the same block, in both the deployless and the direct-read paths, so `AccrualVaultV2.maxDeposit` and `maxWithdraw` reflect the wrapped vault's capacity. It reads one level only. A wrapped vault whose read reverts, with an unsupported adapter, with a legacy `MorphoMarketV1Adapter` liquidity adapter, or with a send or receive gate that blocks or reverts for the wrapper's adapter, keeps the earlier zero capacity instead of failing the read, and so does a `pending` read. `safe`, `finalized` and `earliest` tags are now resolved to one block number on the direct-read path and for fee wrappers. Requires the matching `blue-sdk` release to take effect.
  - `morpho-sdk`, `evm-simulation`, `calldata-verifier` and `wdk-protocol-lending-morpho-evm`: depend on the updated `blue-sdk` and `blue-sdk-viem`, so `vaultV2().getData()` and the other Vault V2 reads report fee wrapper capacity.

- Updated dependencies
  - @morpho-org/morpho-ts@4.9.0
  - @morpho-org/blue-sdk@8.8.0
  - @morpho-org/blue-sdk-viem@7.10.0

## 10.11.0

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

- Clarify the rounding accepted in 0x integrator fee summaries and distinguish the projected LTV cap from the signed execution limit. Runtime behavior is unchanged.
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
  - @morpho-org/blue-sdk-viem@7.9.0
  - @morpho-org/midnight-sdk@2.11.1

## 10.10.0

### Minor Changes

- Report `reason: "slippage"` on `SimulationRevertedError` and its JSON response for recognized leverage bundle or 0x Settler swap-bound reverts. The error code and raw bytes are unchanged. Export `classifySimulationRevert` to classify the same payloads from traces, and pin the 0x Settler `TooMuchSlippage` error ABI in morpho-sdk.

## 10.9.1

### Patch Changes

- Exclude TideFi from 0x leverage quotes so Lever, Delever, and Close do not use TideFi prices that can expire within seconds of quoting.
- Updated dependencies
  - @morpho-org/morpho-ts@4.7.0

## 10.9.0

### Minor Changes

- Accept 0x quotes that pay 0x's own fee in the buy token, as every Delever and Close does on a key 0x charges a volume fee, and some Levers. The fee is accepted as one Settler transfer in the sell or the buy token, at a rate of at most 10%, on every leverage chain and for every kind; its recipient is not checked, as before. A sell-token fee must still match the reported amount within one unit; a buy-token fee within 1% plus one base unit, because 0x estimates that amount offchain. The signed output floor stays net of the fee. A reported 0x fee that no transfer pays is refused with the new `ZeroExQuoteUnpaidZeroExFeeError` (`CalldataFeeError` field `zero_ex_fee` in the verifier). The calldata verifier requires the approved quote's `buyAmount` as `zero_ex_fee.buy_amount` for a buy-token fee on a Delever intent, exact-input or exact-output; without it that fee is refused. `validateZeroExSwapData` requires it only for an exact-input Delever.

### Patch Changes

- Align the 0x leverage bundle fork bytecode with the build prepared for deployment. The SDK ABI retains its published parameter names and function selectors so existing simulation releases can decode leverage calls.

  Update the Midnight adapter factory fixture's source pin. The factory bytecode and `Sell` event topic are unchanged, and decoded logs still expose `shortfall`. No chain addresses are added or changed.

- Updated dependencies
  - @morpho-org/morpho-ts@4.6.1

## 10.8.0

### Minor Changes

- Accept a 0x leverage quote's own fee when it is one sell-token Settler `BASIC` transfer immediately after the pull of the full input or the declared integrator fee. The fee rate and reported amount are capped at 10% of the input, and the nominal amount (`floor(swapInput × ppm / 1,000,000)`) must match `quote.fees.zeroExFee` within one base unit. The same check applies to signed calldata via the optional `zero_ex_fee` intent field, which must come from the quote the signer independently approved. Other direct third-party transfers of either swap token still fail with `ZeroExQuoteUndeclaredPayoutError` (`CalldataFeeError` with field `swap_data.payout` in the verifier).

## 10.7.0

### Minor Changes

- Add Morpho Blue leverage: `client.morpho.blue(...).lever(...)` and the pure `blueLever` builder encode a ZeroExLeverageBundlesV1 Lever from the one-block leverage data, an exact-output 0x quote and the caller's slippage. Every bound is computed by the SDK: the swap cap is the quote's `maxSellAmount` and the borrow follows from it, `maxLtv` at the LLTV minus the 0.5% buffer, the deadline one hour after the data block, and `penaltyAssets` from public-allocator reallocations the SDK plans itself, capped at a 1% penalty rate. The build refuses with typed errors when the quote was fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`), when the full borrow fails Blue's health check or `maxLtv`, when the quote's worst price is more than 15% above the market's oracle price (`LeverageOraclePriceDeviationError`), when a reallocation fails the leverage guard, when a plan trimmed to the borrow breaks a vault cap and no larger amount up to the planner's fits (`LeverageReallocationOutsideCapsError`), when the market's liquidity plus the reallocations cannot fund the borrow (`LeverageInsufficientLiquidityError`; on the entity path, `InsufficientSharedLiquidityError` from the allocator planner when no plan can fund the unpadded borrow, which is not a `LeverageLimitError`), or when the quote's calldata does not match. Inputs that are not bigints throw `InvalidBigIntInputError`. The entity's `lever` takes an optional `now`, stamps it as the `timestamp` metadata, and throws `ExpiredDeadlineError` at creation, and again in `getRequirements()`, when the leverage data is more than one hour old; `getRequirements()` checks the deadline against that `now` plus the device time elapsed since the handle was built, or against the device clock when no `now` was supplied. The handle's `getRequirements()` returns approvals for short allowances and the authorization grant, which persists after the Lever. For the ZeroExLeverageBundlesV1 that morpho-ts ships, the approvals are unlimited (capped per token) and persist after the Lever; for a bundle registered with `registerCustomAddresses`, each approval is exactly the pulled amount, which the Lever spends. It first checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Adds the `BlueLeverAction` and `LeverageActionOutput` types. `action.args` carries `oracleDeviation` (`LeverageActionOracleDeviation`, the same shape as Delever and Close), with status `"measured"` and the worst price, the oracle price and their deviation (at most 15%). Leverage data without a usable oracle price refuses with `LeverageOraclePriceUnavailableError`. Fetch the Lever's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Lever signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add `close` to the Morpho Blue entity and the pure `blueClose` builder for ZeroExLeverageBundlesV1 Close. It keeps the unsold collateral: an exact-output 0x quote of kind `closeKeepCollateral` buys the debt plus an interest buffer, and the collateral it may sell is capped at the position's collateral. A position with collateral but no debt throws `LeverageCloseWithoutDebtError`, which names `market.withdrawCollateral` (`blueWithdrawCollateral`) as the way out, and a position with neither debt nor collateral throws `LeverageCloseEmptyPositionError`. Bounds come from the quote and the slippage only; the build refuses a quote fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`) or one whose buy amount is not exactly the debt accrued to the data block plus the interest buffer, both from the same leverage data (`LeverageCloseFloorBelowDebtPlusBufferError` below it, `LeverageCloseBuyAboveDebtError` above it, which names the expected amount; a refreshed leverageData can also cause it, so fetch a new quote for the current leverage data), and validates the quote's calldata. The entity's `close` takes an optional `now` and throws `ExpiredDeadlineError` at creation, and again in `getRequirements()`, when the leverage data is more than one hour old. `getRequirements()` returns the bundle's Morpho authorization when missing; it persists after the Close. It first checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Refused Closes name the no-swap exits: `repay` or `supplyCollateral` to reduce risk, `repayWithdrawCollateral` to leave the position. Also adds the `BlueCloseAction`, `BlueCloseMode` and `BlueCloseData` types. `action.args` carries `oracleDeviation`, with status `"measured"` and the worst price, the oracle price and their deviation (`computeLeverageOracleDeviation`, positive when it costs the user). A Close with debt whose leverage data has no usable oracle price refuses with `LeverageOraclePriceUnavailableError`, pointing to the no-swap exits. Fetch a Close's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Close signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add `getLeverageData` to the Morpho Blue entity. It reads, at one block, the onchain inputs a ZeroExLeverageBundlesV1 action is checked against: the market with its oracle price and the user's position as Blue stores them (accrue a copy for current debt or LTV; the leverage builders take them unchanged and accrue once: Lever and Close to the data block, Delever to the deadline), the IRM borrow rate, and Vault V2 public-allocator flows and penalties, and returns the block number and timestamp with them. If the oracle cannot be read, `getLeverageData` returns data without an oracle price instead of throwing. Lever, Delever and Close reject data without a usable oracle price with `LeverageOraclePriceUnavailableError`. Close requires debt; use `withdrawCollateral` for a collateral-only position. `getLeverageData` throws `LeverageUnsupportedChainError` when the chain has no registered bundle or AllowanceHolder has no code at its Cancun address. Exports the `BlueLeverageData` type.
- Verify Morpho Blue leverage calls. `verifyCalldata` accepts the new `blue.lever`, `blue.delever` and `blue.close` variants of the `CalldataIntent` union for ZeroExLeverageBundlesV1 calls built by `blueLever`, `blueDelever` and `blueClose`: it checks the registered bundle, the entry point, the market, the request's deadline and amounts, the Lever's LTV cap, reallocations, penalty and native wrap, the approval and authorization prerequisites, and the 0x `swapData`, refusing anything else with the existing `Calldata*Error` classes. The morpho-ts registry ships no ZeroExLeverageBundlesV1 address yet, so these intents throw `CalldataTargetError` until you register an independently verified bundle address with `registerCustomAddresses`; never register one taken from the response you are verifying. Registration only helps on chains where `isZeroExLeverageChain(chainId)` returns `true`; elsewhere 0x has no AllowanceHolder and the intents still throw `CalldataTargetError`. morpho-sdk adds `validateZeroExSwapData` and the `ValidatedZeroExSwapData` type: the calldata half of `validateZeroExQuote`, which checks a leverage call's AllowanceHolder `exec` and Settler payload against the action's tokens, swap cap, minimum output and deadline without a quote.
- Verify the 0x integrator fee of a Morpho Blue leverage call. The `blue.lever`, `blue.delever` and `blue.close` intents of `verifyCalldata` take an optional `swap_fee` (`ppm`, `recipient`, `token`, `assets`). It must come from the fee terms the signer approved, never from the response being verified, because the intent is the only reference the check has. A signer that built the action locally with the SDK converts its `args.swapFee`: `ppm` is `pct / 1e12` as a number, `assets` is the amount as a decimal string, and `recipient` and `token` are copied. `null` reads as no fee. The call verifies only when its `swapData` encodes exactly that fee: at most 100,000 parts per million (10%), to that recipient (not the zero address, the bundle or the Settler), in the swap's input token, as the Settler action right after the pull of the whole input. `assets` must equal the fee's share of the signed swap input, rounded down: the most the fee takes from that input, not the recipient's exact payout. The Settler pays from its balance, so the recipient can receive one unit less, or more when the Settler already holds the token; `@morpho-org/evm-simulation` checks the actual payout. The fee `swap_fee` names is the one `BASIC` or `BASIC_PUSH` Settler action allowed to call `transfer` on the input or output token for an account other than the bundle or the Settler. Any other such transfer throws `CalldataFeeError`, with or without `swap_fee`: a fee the intent does not name, an extra fee, or a second transfer to the same recipient. A recipient encoded any other way, such as inside a pool call or as the recipient of the first `TRANSFER_FROM` when no fee is declared, is not checked: only the signed input cap and minimum output bound it. In morpho-sdk, `validateZeroExSwapData` takes the same optional `swapFeePct` and `swapFeeRecipient` as `validateZeroExQuote` and returns `sellToken` and `swapFeeAssets`.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- `blueDelever` and `client.morpho.blue(...).delever` accept an exact-output 0x quote, so a Delever can be sized by the debt to repay instead of the collateral to sell. Fetch it with the new `fetchZeroExQuote` kind `deleverExactOutput`, whose `amount` is the loan assets to repay (the quote's `buyAmount`); it uses the same token pair and mode as `closeKeepCollateral`. With an exact-output quote, `minRepayAssets` is the quote's `buyAmount` and `maxCollateralToSell` its `maxSellAmount` as is, which already carries the slippage, as for Lever and Close; the quote must have been fetched with the caller's slippage (`LeverageQuoteSlippageMismatchError`). The bundle call, the worst fill, the health and `maxLtv` checks and every refusal are those of an exact-input Delever, and an exact-output swap between the native and wrapped-native token is refused with `ZeroExExactOutputUnsupportedError`. `BlueDeleverAction` args gain `swapMode`, the quote's mode. Kind `delever` and exact-input Delevers are unchanged.
- Leverage actions, limit calculations and `validateZeroExQuote` now throw `ZeroExQuoteInvalidModeError` for an unrecognized quote mode. Its `actual` field preserves the supplied value as `unknown`. A recognized mode that does not match the action still throws `ZeroExQuoteTypeMismatchError`.
- Realign the leverage actions to ZeroExLeverageBundlesV1 at morpho-org/bundles `3bf5314`. `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` and takes a trailing `wrappedNative`, its output bound is the floor `minCollateralToBuy`, Delever caps the collateral it sells with `maxCollateralToSell`, and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The action metadata fields `collateralToBuy` and `collateralToSell` become `minCollateralToBuy` and `maxCollateralToSell`.

  `lever` and `blueLever` take an optional `nativeAmount`: it is sent as the transaction `value`, which the bundle wraps into the chain's wNative for the user before pulling the deposits. It is refused unless the market's collateral or loan token is wNative and the amount is at most that token's pull (`NativeAmountOnNonWNativeAssetError`, `InputExceedsMaxError`, `ChainWNativeMissingError`); `getRequirements()` still approves the whole wNative pull. Without it the Lever sends no value and `wrappedNative` is the zero address.

  `close` and `blueClose` now refuse a position with collateral and no debt with `LeverageCloseWithoutDebtError` before signing, since the bundle runs the 0x swap even without debt and AllowanceHolder reverts on its empty calldata; withdraw such collateral with `market.withdrawCollateral`. `LeverageActionOracleDeviation` loses its `"noSwap"` status, and a Close's `settler` is no longer nullable.

  `@morpho-org/morpho-test/leverage` exports `etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`, `zeroExLeverageBundlesV1Bytecode` and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`, so fork tests deploy the same bundle build on a Base fork.

- Add Delever (pay back with collateral) through ZeroExLeverageBundlesV1: the pure `blueDelever` builder, which takes `{ market: { chainId, marketParams }, args, metadata }` like `blueLever`, and the `delever` method on `client.morpho.blue(...)`, plus the `BlueDeleverAction` type. The build withdraws the quote's collateral and lets the swap sell at most that amount (any unsold collateral is supplied back to the position), repays at least the quote's output minus slippage, repays the remaining debt with any output above that and sends what is left above the debt to the user's wallet, and signs as `maxLtv` the position's LTV with its debt accrued to the deadline, so a position past the LLTV buffer can still delever. It refuses with a typed error instead of building when the leverage data was read on another chain (`ChainIdMismatchError`) or for another market (`MarketIdMismatchError`), the quote was fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`), the quote's `minBuyAmount` is zero or below its `buyAmount` less the caller's slippage rounded down to whole parts per million (`ZeroExQuoteMinBuyAmountBelowSlippageError`), the repay exceeds the debt, the worst fill would raise the LTV, or the quote calldata does not match. `action.args` carries `oracleDeviation`, with status `"measured"` and the worst price, the oracle price and their deviation (`computeLeverageOracleDeviation`, positive when it costs the user), which the Delever reports but never refuses, so an app can warn or ask for confirmation. Leverage data without a usable oracle price refuses with `LeverageOraclePriceUnavailableError`, pointing to the no-swap exits. Its `getRequirements()` checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Fetch the Delever's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Delever signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add the leverage error classes: the `ZeroExQuoteError`, `LeverageLimitError` and `LeverageReallocationError` bases, which tell a caller whether to fetch a new 0x quote, offer a smaller action or a no-swap exit, or change the reallocations, and a named subclass for each refusal. A new quote clears none of `ZeroExExactOutputUnsupportedError`, `ZeroExQuoteNoLiquidityError` (offer a smaller amount or a no-swap exit), `ZeroExUnknownSwapKindError` and `ZeroExInvalidTxOriginError`, nor a `ZeroExQuoteRequestError` with a 4xx status other than 429, `LeverageSlippageAboveLimitError` needs the slippage lowered to `error.max` or less before building again, with a new quote only if the action swaps, `LeverageUnsupportedChainError` leaves only the no-swap actions if Blue is available on the chain, and `LeverageCloseEmptyPositionError` has no fallback: check them before their base.

  `ZeroExSettlerPausedError` and `ZeroExSettlerNotOfficialError` are not thrown by the leverage builders; the evm-simulation 0x Settler registry check reports the same conditions as non-blocking `ZERO_EX_SETTLER_UNVERIFIED` entries in `report.warnings` (`reason` `"paused"` or `"notOfficial"`), not as instances of these classes, and lets the simulation proceed.

  Adds `LeverageOraclePriceDeviationError`, a `LeverageLimitError` thrown when a Lever's worst swap price is too far from the market's oracle price, and `LeverageOraclePriceUnavailableError`, thrown when a swapping action has no usable oracle price; check it before its base too, since a smaller action or a new quote fails the same way: a Lever reads the leverage data again once the oracle answers, a Delever or a Close offers only the no-swap exits.

  `LeverageQuoteSlippageMismatchError` refuses a quote fetched with another slippage than the caller's. A Delever quote whose `minBuyAmount` is zero or below its `buyAmount` less the caller's slippage, rounded down to whole parts per million, throws `ZeroExQuoteMinBuyAmountBelowSlippageError`, a `ZeroExQuoteError` that carries `buyAmount`, `minBuyAmount`, `slippage` and `slippageFloor`: fetch a new quote with the caller's slippage.

  A leverage limit or builder check throws the existing `InvalidBigIntInputError` for an input that must be a bigint and is missing or of another type. The leverage requirement helpers are the exception: a missing or unknown operation, and a Lever amount, approval amount or allowance that is not a bigint, throw `InvalidLeverageOperationError`. Also adds `InvalidLeverageOperationError`, thrown for a malformed leverage requirement request. `InvalidLeverageOperationError` reports the rejected string as `value` and the rejected value's type as `valueType`, so `value` is `undefined` for a value that is not a string.

  Adds `ExpiredLeverageDeadlineError`, an `ExpiredDeadlineError` whose message asks the caller to read the leverage data again and rebuild, fetching a new 0x quote only if the action swaps, since a leverage caller cannot choose the deadline. Adds `NonBooleanInputError`, thrown when an input that must be a boolean, such as a leverage reallocation's `fromIdle`, is missing or of another type.

  Adds `ZeroExQuoteDeadlineMismatchError`, a `ZeroExQuoteError` thrown when a 0x quote's Settler permit deadline is not the deadline the leverage action signs, or a `NATIVE_CHECK` or `ATTEST` deadline falls before it: fetch a new quote with `fetchZeroExQuote` and `deadline` set to the action's deadline.

  Adds three `ZeroExQuoteError` subclasses for a 0x Settler route leverage does not take; each asks for a new quote. `ZeroExQuoteSignedOrderActionError` (`action`, `path`) is thrown for a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN_*` action) at the top level or in a `SELECT` candidate. `ZeroExQuoteShortTimeBoundError` (`path`, `word`, `value`, `deadline`) is thrown when an opaque `BASIC` or `BASIC_PUSH` call holds a word that looks like a deadline before the leverage deadline; the SDK cannot tell whether it is one, so a new quote clears it only when its calldata differs: if the same word is refused again, offer a different amount, retry later or exit without a swap. `ZeroExQuoteUnsupportedActionError` (`selector`, `path`) is thrown for an action leverage cannot classify, or one outside the position where it may run. `ZeroExQuoteUndecodableCalldataError` is thrown when a calldata layer does not decode, whichever leverage bundle takes the quote.

- Add the leverage limit helpers `computeLeverLimits`, `computeDeleverLimits` and `computeCloseLimits`, which derive ZeroExLeverageBundlesV1 swap bounds from a 0x quote and the caller's slippage, refuse a slippage above the SDK limit (10% for Lever, Delever and Close, the same `MAX_SLIPPAGE_TOLERANCE` the fetch enforces), and set `maxLtv` and the deadline. They take no reference price. `computeLeverageOracleDeviation` returns a Lever's, Delever's or Close's worst signed price, the market's oracle price and their deviation, WAD-scaled and positive when it costs the user, in exact bigint arithmetic rounded towards the unfavourable side; every limits result carries it as `oracleDeviation`. Without a usable oracle price (missing or zero), the Lever, Delever and Close limits refuse with `LeverageOraclePriceUnavailableError`. `computeLeverLimits` also refuses, with `LeverageOraclePriceDeviationError`, a Lever whose worst swap price (`maxSwapIn` per `minCollateralToBuy`) is more than `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the market's oracle price; exactly 15% is accepted, and a price below the oracle, which favours the user, is never refused. Delever and Close are never refused on it; they only report it, so an app can warn or ask for confirmation at its own thresholds. Delever's `maxLtv` uses the debt accrued to its deadline in one step from the market's stored last update, as Blue accrues it, and its worst fill is checked against that same debt. `computeCloseLimits` takes an exact-output quote that buys the debt plus the interest buffer and requires its floor to cover both. A mid-flow health failure is reported with `check: "health"`. Also adds `validateLeverageInputs`, `computeCloseInterestBuffer`, `leverageDeadline` and the `LEVERAGE_*` constants, `LEVERAGE_MAX_ORACLE_DEVIATION` included.
- Add the leverage reallocation guard: `validateLeverageReallocations` refuses a ZeroExLeverageBundlesV1 Lever's public-allocator reallocations unless each one targets exactly the Lever's market, comes from a vault with an allocator flow into it, and charges at most `LEVERAGE_MAX_REALLOCATION_PENALTY` (1%), and unless together they move no more than the borrow. `computeLeveragePenaltyAssets` returns the `penaltyAssets` the bundle expects, rounded up per reallocation. Also adds two `VaultV2BlueReallocationData` methods: `findVaultV2BlueReallocationOutsideCaps` replays a reallocation plan against the vaults' caps and returns the first leg outside them, or the first market-sourced leg its source market can no longer fund, and `findVaultV2BlueReallocationFittingAssets` returns the first candidate amount at which a leg fits after the earlier legs. `computeVaultV2BlueReallocations`, `getVaultV2BlueReallocations` and the read-only liquidity metrics `getPublicReallocationLiquidity` and `getAvailableLiquidityToUtilization` now check a candidate leg's relative caps at the plan's requested timestamp instead of the target market's last update, so for an explicit timestamp earlier than that update the plans and estimates can move either way: no longer counting vault growth that has not happened yet can refuse a plan with `InsufficientSharedLiquidityError` or shrink a metric, while a timestamp earlier than the vault's own `lastUpdate` no longer caps its total assets at its real assets, so after a loss a plan the SDK used to refuse can pass preflight, then revert once the vault recognizes the loss onchain, and a metric can report more liquidity. Plan at the snapshot's timestamp for any transaction you intend to send; results at the default timestamp are unchanged.
- Add the ZeroExLeverageBundlesV1 requirements. `getLeverageRequirements` resolves the ERC-20 approvals Lever needs and the Morpho Blue authorization that Lever with a borrow, Delever and Close need. `getLeverageRequirementsApproval` computes the approval to the leverage bundle; like the other bundles' approvals, it is unlimited (`maxUint256`, capped per token) for the leverage bundle the SDK ships. A leverage bundle registered with `registerCustomAddresses` falls back to the default rules: `getLeverageRequirements` checks its code before any read and throws `MissingContractCodeError` when it has none, and its approvals, including those from `getRequirementsApproval`, are exactly the pulled amount, with the zero reset approve-once tokens need. `encodeErc20Approval` and `getRequirementsApproval` accept the leverage bundle as a spender. `encodeLeverageAuthorization` encodes the grant, or the revoke with `isAuthorized: false`; the authorization persists after the action. The revoke skips the 0x AllowanceHolder check, so a user can still clear an authorization on a chain dropped from the leverage chain list; a revoke can also name the `operator` to clear, such as a bundle the registry no longer lists or now lists at another address; without one it revokes the registered bundle and throws `LeverageUnsupportedChainError` when none is registered. `getLeverageRequirements` throws `InvalidLeverageOperationError` for an operation other than lever, delever or close, or for a Lever amount that is not a bigint.
- Add an optional 0x integrator fee to the Blue leverage flows. `fetchZeroExQuote`, `blueLever`, `blueDelever`, `blueClose` and the entity's `lever`, `delever` and `close` take `swapFeePct` (WAD-scaled, a whole number of parts per million, at most the new `LEVERAGE_MAX_SWAP_FEE_PCT`, 10%) and `swapFeeRecipient`. 0x pays the fee inside the swap, to one recipient, in the token the swap sells: the loan token on a Lever, the collateral on a Delever and a Close. The fee takes at most `floor(swapInput × swapFeePct / WAD)` from the swap input (that amount is a cap on the input, not a guaranteed payout: the Settler pays from the balance it holds at execution, so the recipient can receive one unit less, or more when the Settler already holds the token, and `simulate()` in `@morpho-org/evm-simulation` checks the actual payout), with `swapInput` the amount the bundle approves (the quote's `maxSellAmount`, or `sellAmount` for an exact-input Delever), so it sits inside the signed swap input cap. The builder signs the bounds of the quote that includes the fee and adds nothing to them; those bounds differ from a quote requested without a fee: on an exact-output quote 0x raises `maxSellAmount`, and on an exact-input Delever the sell amount is unchanged and 0x lowers `minBuyAmount`, which the builder signs as the repayment floor. The action reports it as `action.args.swapFee` (`LeverageActionSwapFee`). On an exact-output quote the fee is a share of the cap, slippage headroom included, not of the amount the swap ends up spending. A fee above the cap throws `ZeroExSwapFeePctExceededError`, one finer than a part per million `ZeroExSwapFeePrecisionError`, and one without a recipient `ZeroExSwapFeeRecipientMissingError`. A quote whose response or calldata does not carry exactly the declared fee (another rate, recipient or token, a fee summary split between several recipients, or a fee the quote's response reports and the action does not declare) throws `ZeroExQuoteSwapFeeMismatchError`. A fee transfer found only in the calldata, with no fee in the response and none declared, throws `ZeroExQuoteUndeclaredPayoutError`, and so does a second fee transfer after the declared one, to another recipient or to the same one. The leverage builders now also refuse, with `ZeroExQuoteUndeclaredPayoutError`, any quote in which a `BASIC` or `BASIC_PUSH` Settler action calls `transfer` on the sell or the buy token to pay an account other than the bundle or the Settler. The one transfer allowed is the declared fee; a quote for an action that declares no fee may carry none. A recipient encoded any other way, such as inside a pool call, is still not checked. The fee recipient cannot be the leverage bundle or the Settler (`ZeroExSwapFeeRecipientMissingError`). Adds the `ZeroExSwapFee` type. `validateZeroExSwapData` applies the same checks to signed `swapData`: it takes optional `swapFeePct` and `swapFeeRecipient`, refuses the same third-party transfers with `ZeroExQuoteUndeclaredPayoutError` and a fee that differs from the declared one with `ZeroExQuoteSwapFeeMismatchError`, and its result (`ValidatedZeroExSwapData`) gains `sellToken` and `swapFeeAssets`. A quote on which 0x charges its own fee is not supported: when the quote reports `fees.zeroExFee` and the calldata pays a third party, `ZeroExQuoteUndeclaredPayoutError` says so and sets its new `zeroExFeeReported` field. This is a behavior change for integrators whose 0x plan charges a fee, whose quotes built before; it is not verified against a real quote carrying a 0x fee, only against a synthetic one.
- Add shared Midnight position accrual helpers and errors.
- Check Vault V2 Midnight adapter allocators before a market order with `MorphoVaultV2MidnightAdapter` from `@morpho-org/morpho-sdk/unaudited`. The entity takes the chain id, the adapter and the vault the orders allocate for; a malformed or zero `vault` throws `MidnightCalldataEncodingError` or `MidnightAdapterZeroAddressError` with `field: "vault"`. Its `sell` and `buy` build the order with `midnightAdapterSell` or `midnightAdapterBuy`, reject a deadline that is not after `now` with `ExpiredDeadlineError` and one more than an hour after it with `MidnightTakeDeadlineTooFarError`, as the other Midnight takes do, reject a buy whose offers have all expired by `now` with `MidnightTakeableOffersNotFillableError`, and return a lazy handle. Its `getRequirements()` checks the deadline again, reads the latest block number and makes every read at that block: it throws `MissingContractCodeError` when MidnightAdapterBundlesV1 has no code there, reads the adapter's parent vault and throws the new `MidnightAdapterVaultMismatchError` when it is not the entity's vault, then throws the new `MidnightAdapterSenderNotAllocatorError` or `MidnightAdapterBundleNotAllocatorError` when the sender or the bundle is not an allocator of it, or the new `MidnightAdapterNotAllocatorError` when the adapter is not an allocator of it for a buy, or neither an allocator nor a sentinel for a sell that takes offers. Last, once the roles pass, it throws the new `MidnightAdapterInsufficientCreditError` when the adapter's credit on the order's market, read with Midnight's `updatePositionView` and including repaid credit, is below a sell's `target.units` or `target.assets`, or below `target.minSellerAssets` for a sell of all the credit, the new `MidnightAdapterInsufficientParLiquidityError` when a sell without offers needs more than the smaller of that credit and the market's `withdrawable`, which is all the bundle can withdraw at par, and the new `MidnightAdapterInsufficientIdleError` when a buy of exact assets funded from idle assets pays more than the vault's loan-token balance. A malformed `userAddress` throws `MidnightCalldataEncodingError`, and a zero `userAddress` throws `MidnightAdapterZeroAddressError` with `field: "userAddress"`, both before any RPC call. `buildTx()` returns the builder's transaction unchanged. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Add the groundwork for Midnight adapter market orders on MidnightAdapterBundlesV1, which is not audited: an optional `bundles.midnightAdapterBundlesV1` address slot (not registered on any chain until the bundle is deployed) and a new `@morpho-org/morpho-sdk/unaudited` entry point exporting `midnightAdapterBundlesV1Abi`, pinned to morpho-org/bundles `d40a9ade513b9c525f494281004859c202cffed0`. Nothing in `/unaudited` is exported from the root entry point or another subpath, and until the bundle is audited its symbols may change in a minor release.
- Build a Vault V2 Midnight adapter buy with `midnightAdapterBuy` from `@morpho-org/morpho-sdk/unaudited`. Set a minimum of units bought for an assets target, or a maximum payment for a units target, and choose where the vault finds the assets: its idle balance, repaid credit on a Midnight market of the same adapter, or a deallocation from another adapter of the vault. The new `MidnightAdapterSelfFundingError`, `MidnightAdapterFundingLoanTokenMismatchError` and `MidnightAdapterSameMarketFundingError` reject funding that would route elsewhere, revert, or withdraw from the order's own market, and `MidnightAdapterZeroAddressError` now reports `funding.adapter` too. Pass the `vault` the order buys for, which `toSimulationLimits` hands to evm-simulation. An unknown `target.type` or `funding.type` throws `MidnightAdapterInvalidVariantError`, a non-bigint amount throws `InvalidBigIntInputError`, and every fill must take a positive number of units. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Build a Vault V2 Midnight adapter sell with `midnightAdapterSell` from `@morpho-org/morpho-sdk/unaudited`. Set a minimum payout for a units target (including all adapter credit), or a maximum credit spend for an assets target. Pass the `vault` the order sells for; it is not encoded, but `toSimulationLimits` hands it to evm-simulation, and a zero vault throws `MidnightAdapterZeroAddressError`. Every fill must take a positive number of units (an empty offer list still sells at par), every amount must be a bigint (`InvalidBigIntInputError`), and an unknown `target.type` throws `MidnightAdapterInvalidVariantError`. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add the ZeroExLeverageBundlesV1 groundwork for Morpho Blue leverage: the `zeroExLeverageBundlesV1Abi`, pinned 0x AllowanceHolder `exec`, Settler `execute` and Settler registry `ownerOf`/`prev` ABI fragments, an optional `bundles.zeroExLeverageBundlesV1` address slot (not registered on any chain yet), the 0x AllowanceHolder and Settler registry constants, and `isZeroExLeverageChain` (exported by Morpho SDK as `isBlueZeroExLeverageChain` from its `addresses` entry and under its raw name from `blue/addresses`), which allows leverage only on chains with a registered bundle where AllowanceHolder sits at its Cancun address. `isShippedZeroExLeverageBundle(chainId, address)` tells whether an address is the ZeroExLeverageBundlesV1 morpho-ts ships for a chain, as opposed to one registered with `registerCustomAddresses`; `shippedAddressesRegistry` is the frozen registry as shipped, before any custom registration.

  Blue SDK re-exports the new 0x constants and `isZeroExLeverageChain` from morpho-ts, so its morpho-ts peer now requires `^4.6.0-next.2`: `4.6.0-next.1`, already on `next`, does not export them, so the next prerelease is the first that does.

- Add 0x quote fetching and swap validation for Morpho Blue leverage. `fetchZeroExQuote` requests the 0x allowance-holder quote a Lever, Delever or Close swap needs: the leverage bundle as taker, exact output for Lever and Close, exact input for Delever, with the caller's API key and slippage.

  `validateZeroExQuote` checks the quote against the action, and refuses a route only for the decoding, signed-order, time-bound and permit-deadline rules described below: the quote matches the action's chain, tokens, quote mode, taker and txOrigin; its calldata goes to AllowanceHolder with no native value; when it decodes as AllowanceHolder `exec`, that call has the same Settler as operator and target, the sell token, and an amount within the action's cap and equal to the quote's sell amount (`ZeroExQuoteSellAmountMismatchError` otherwise); and when its data decodes as Settler `execute`, that call's slippage must pay the leverage bundle in the buy token with a minimum output of at least the quote's floor (`ZeroExQuoteMinAmountOutMismatchError` otherwise).

  For every leverage bundle, the shipped one included, decoding is strict: a layer that does not decode throws `ZeroExQuoteUndecodableCalldataError`, so the returned Settler, swap input and Settler minimum output are always set. A Settler call that decodes as `executeWithPermit` or `executeMetaTxn` is refused with `ZeroExQuoteMalformedCalldataError`.

  An all-zero slippage, which 0x sends for some single-pool routes, is accepted: the leverage bundle's own output check then binds the swap. Both functions take an optional `txOrigin`, the sender of the outer onchain transaction when it is not the user, such as a Safe's executing owner or an ERC-4337 bundler; it defaults to the user and changes nothing else, and a `txOrigin` that is not an address throws `ZeroExInvalidTxOriginError` before any request.

  It does not check that the Settler is 0x's official one or unpaused; the bundle's own `spent <= maxIn` and `received >= minOut` checks bound what the swap can lose. Also adds `getZeroExSwapRoute`, the quote types, and three exports from `@morpho-org/morpho-sdk/abis`: `zeroExSettlerOtherEntryPointsAbi`, the pinned `executeWithPermit` and `executeMetaTxn` fragments whose calldata `validateZeroExQuote` refuses, `zeroExSettlerSelectAbi`, the pinned Settler `SELECT` action it decodes, and `zeroExSettlerBasicAbi`, the pinned `BASIC` and `BASIC_PUSH` actions whose data it scans for short time bounds.

  Leverage keeps short-lived quotes out: `fetchZeroExQuote` always asks 0x to exclude `ZERO_EX_LEVERAGE_EXCLUDED_SOURCES` (`0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2`): the four sources 0x confirmed short-lived; Kipseli, whose recorded quotes carry a time bound in their calldata; and Metric*V2, an oracle-fed venue whose replayed Base quote reverts with `FeedStalled()` from ten seconds after the quote, with no time bound in its calldata. `validateZeroExQuote` then walks every decoded Settler action and every `SELECT` candidate down to three levels: a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN*\*`action) throws`ZeroExQuoteSignedOrderActionError`, an opaque `BASIC`or`BASIC_PUSH`call with a word that looks like a time bound before the deadline throws`ZeroExQuoteShortTimeBoundError`, and an action it does not know, or a permit, `NATIVE_CHECK`or`ATTEST`action out of place, throws`ZeroExQuoteUnsupportedActionError`. A `SELECT`that does not decode, or one nested more than three levels deep, is refused with`ZeroExQuoteMalformedCalldataError`. A venue whose validity depends on an offchain keeper or oracle feed, with no time bound in the calldata, passes validation and is kept out only by the excluded sources.

  Both functions take a required `deadline`, the deadline the leverage action signs, in seconds: the leverage data's block timestamp plus one hour. `fetchZeroExQuote` sends it to 0x, which writes it as the deadline of the permit its Settler pulls the sell token with instead of its default of five minutes after the quote block. `validateZeroExQuote` accepts a permit action (`TRANSFER_FROM` and the `*_VIP` actions) only as the first top-level action with that deadline, and refuses another permit deadline with `ZeroExQuoteDeadlineMismatchError`; a top-level `NATIVE_CHECK` or `ATTEST` must carry a deadline at least the action's. 0x does not document the parameter: if it stops honoring it, the quote is refused this way rather than expiring before the bundle's own deadline.

- `fetchZeroExQuote` now keeps the fees 0x reports on the quote it returns, as `quote.fees` (`ZeroExQuoteFees`): `integratorFee`, `zeroExFee` and `gasFee`, each a `ZeroExQuoteFee` (`amount`, `token`, `type`) or `null` when 0x reports none, so an integrator can show them before building the action. The integrator fee is read from `integratorFee` or from the single `integratorFees` entry and is already checked against the requested fee, with both copies required to agree on its `type`; the 0x and gas fees are shown as 0x reports them and are not checked against the calldata. A 0x or gas fee that is present but is not an object with an `amount`, a `token` and a `type` throws `ZeroExQuoteMalformedResponseError`. `fees` is optional on `ZeroExQuote`, so quotes built by hand still type-check. Adds the `ZeroExQuoteFee` and `ZeroExQuoteFees` types.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- Stop defaulting to the older Base Vault V2 Midnight adapter factory and its rate and price ratifiers. Their addresses remain optional and their ABIs are still available. To fetch a Midnight adapter, register the address of a compatible factory with `registerCustomAddresses`; without one, the dedicated fetchers return a typed `UnknownFactory` error. Fork fixtures register a test-only factory address.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base Midnight address is unchanged. Fork fixtures install a test factory; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Reject a Vault V1 to Vault V2 migration into a vault whose liquidity adapter is a Midnight adapter. `MorphoVaultV1.migrateToV2` and `prepareVaultV1MigrateToV2` now throw `InputExceedsMaxError` with `max: 0n` on the selected `assets` or `shares` before resolving any approval or permit, as `MorphoVaultV2.deposit` already does. The destination deposit of such a migration reverts onchain with `SelfAllocationOnly`.
- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.8.0
  - @morpho-org/midnight-sdk@2.11.0
  - @morpho-org/blue-sdk@8.6.0
  - @morpho-org/morpho-ts@4.6.0

## 10.7.0-next.0

### Minor Changes

- Add Morpho Blue leverage: `client.morpho.blue(...).lever(...)` and the pure `blueLever` builder encode a ZeroExLeverageBundlesV1 Lever from the one-block leverage data, an exact-output 0x quote and the caller's slippage. Every bound is computed by the SDK: the swap cap is the quote's `maxSellAmount` and the borrow follows from it, `maxLtv` at the LLTV minus the 0.5% buffer, the deadline one hour after the data block, and `penaltyAssets` from public-allocator reallocations the SDK plans itself, capped at a 1% penalty rate. The build refuses with typed errors when the quote was fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`), when the full borrow fails Blue's health check or `maxLtv`, when the quote's worst price is more than 15% above the market's oracle price (`LeverageOraclePriceDeviationError`), when a reallocation fails the leverage guard, when a plan trimmed to the borrow breaks a vault cap and no larger amount up to the planner's fits (`LeverageReallocationOutsideCapsError`), when the market's liquidity plus the reallocations cannot fund the borrow (`LeverageInsufficientLiquidityError`; on the entity path, `InsufficientSharedLiquidityError` from the allocator planner when no plan can fund the unpadded borrow, which is not a `LeverageLimitError`), or when the quote's calldata does not match. Inputs that are not bigints throw `InvalidBigIntInputError`. The entity's `lever` takes an optional `now`, stamps it as the `timestamp` metadata, and throws `ExpiredDeadlineError` at creation, and again in `getRequirements()`, when the leverage data is more than one hour old; `getRequirements()` checks the deadline against that `now` plus the device time elapsed since the handle was built, or against the device clock when no `now` was supplied. The handle's `getRequirements()` returns approvals for short allowances and the authorization grant, which persists after the Lever. For the ZeroExLeverageBundlesV1 that morpho-ts ships, the approvals are unlimited (capped per token) and persist after the Lever; for a bundle registered with `registerCustomAddresses`, each approval is exactly the pulled amount, which the Lever spends. It first checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Adds the `BlueLeverAction` and `LeverageActionOutput` types. `action.args` carries `oracleDeviation` (`LeverageActionOracleDeviation`, the same shape as Delever and Close), with status `"measured"` and the worst price, the oracle price and their deviation (at most 15%). Leverage data without a usable oracle price refuses with `LeverageOraclePriceUnavailableError`. Fetch the Lever's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Lever signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add `close` to the Morpho Blue entity and the pure `blueClose` builder for ZeroExLeverageBundlesV1 Close. It keeps the unsold collateral: an exact-output 0x quote of kind `closeKeepCollateral` buys the debt plus an interest buffer, and the collateral it may sell is capped at the position's collateral. A position with collateral but no debt throws `LeverageCloseWithoutDebtError`, which names `market.withdrawCollateral` (`blueWithdrawCollateral`) as the way out, and a position with neither debt nor collateral throws `LeverageCloseEmptyPositionError`. Bounds come from the quote and the slippage only; the build refuses a quote fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`) or one whose buy amount is not exactly the debt accrued to the data block plus the interest buffer, both from the same leverage data (`LeverageCloseFloorBelowDebtPlusBufferError` below it, `LeverageCloseBuyAboveDebtError` above it, which names the expected amount; a refreshed leverageData can also cause it, so fetch a new quote for the current leverage data), and validates the quote's calldata. The entity's `close` takes an optional `now` and throws `ExpiredDeadlineError` at creation, and again in `getRequirements()`, when the leverage data is more than one hour old. `getRequirements()` returns the bundle's Morpho authorization when missing; it persists after the Close. It first checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Refused Closes name the no-swap exits: `repay` or `supplyCollateral` to reduce risk, `repayWithdrawCollateral` to leave the position. Also adds the `BlueCloseAction`, `BlueCloseMode` and `BlueCloseData` types. `action.args` carries `oracleDeviation`, with status `"measured"` and the worst price, the oracle price and their deviation (`computeLeverageOracleDeviation`, positive when it costs the user). A Close with debt whose leverage data has no usable oracle price refuses with `LeverageOraclePriceUnavailableError`, pointing to the no-swap exits. Fetch a Close's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Close signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add `getLeverageData` to the Morpho Blue entity. It reads, at one block, the onchain inputs a ZeroExLeverageBundlesV1 action is checked against: the market with its oracle price and the user's position as Blue stores them (accrue a copy for current debt or LTV; the leverage builders take them unchanged and accrue once: Lever and Close to the data block, Delever to the deadline), the IRM borrow rate, and Vault V2 public-allocator flows and penalties, and returns the block number and timestamp with them. When the oracle cannot be read the leverage data has no oracle price instead of throwing, so a Close without debt can still build; Lever, Delever and a Close with debt refuse such leverage data. It throws `LeverageUnsupportedChainError` when the chain has no registered bundle or AllowanceHolder has no code at its Cancun address. Exports the `BlueLeverageData` type.
- Verify Morpho Blue leverage calls. `verifyCalldata` accepts the new `blue.lever`, `blue.delever` and `blue.close` variants of the `CalldataIntent` union for ZeroExLeverageBundlesV1 calls built by `blueLever`, `blueDelever` and `blueClose`: it checks the registered bundle, the entry point, the market, the request's deadline and amounts, the Lever's LTV cap, reallocations, penalty and native wrap, the approval and authorization prerequisites, and the 0x `swapData`, refusing anything else with the existing `Calldata*Error` classes. The morpho-ts registry ships no ZeroExLeverageBundlesV1 address yet, so these intents throw `CalldataTargetError` until you register an independently verified bundle address with `registerCustomAddresses`; never register one taken from the response you are verifying. Registration only helps on chains where `isZeroExLeverageChain(chainId)` returns `true`; elsewhere 0x has no AllowanceHolder and the intents still throw `CalldataTargetError`. morpho-sdk adds `validateZeroExSwapData` and the `ValidatedZeroExSwapData` type: the calldata half of `validateZeroExQuote`, which checks a leverage call's AllowanceHolder `exec` and Settler payload against the action's tokens, swap cap, minimum output and deadline without a quote.
- Verify the 0x integrator fee of a Morpho Blue leverage call. The `blue.lever`, `blue.delever` and `blue.close` intents of `verifyCalldata` take an optional `swap_fee` (`ppm`, `recipient`, `token`, `assets`). It must come from the fee terms the signer approved, never from the response being verified, because the intent is the only reference the check has. A signer that built the action locally with the SDK converts its `args.swapFee`: `ppm` is `pct / 1e12` as a number, `assets` is the amount as a decimal string, and `recipient` and `token` are copied. `null` reads as no fee. The call verifies only when its `swapData` encodes exactly that fee: at most 100,000 parts per million (10%), to that recipient (not the zero address, the bundle or the Settler), in the swap's input token, as the Settler action right after the pull of the whole input. `assets` must equal the fee's share of the signed swap input, rounded down: the most the fee takes from that input, not the recipient's exact payout. The Settler pays from its balance, so the recipient can receive one unit less, or more when the Settler already holds the token; `@morpho-org/evm-simulation` checks the actual payout. The fee `swap_fee` names is the one `BASIC` or `BASIC_PUSH` Settler action allowed to call `transfer` on the input or output token for an account other than the bundle or the Settler. Any other such transfer throws `CalldataFeeError`, with or without `swap_fee`: a fee the intent does not name, an extra fee, or a second transfer to the same recipient. A recipient encoded any other way, such as inside a pool call or as the recipient of the first `TRANSFER_FROM` when no fee is declared, is not checked: only the signed input cap and minimum output bound it. In morpho-sdk, `validateZeroExSwapData` takes the same optional `swapFeePct` and `swapFeeRecipient` as `validateZeroExQuote` and returns `sellToken` and `swapFeeAssets`.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- `blueDelever` and `client.morpho.blue(...).delever` accept an exact-output 0x quote, so a Delever can be sized by the debt to repay instead of the collateral to sell. Fetch it with the new `fetchZeroExQuote` kind `deleverExactOutput`, whose `amount` is the loan assets to repay (the quote's `buyAmount`); it uses the same token pair and mode as `closeKeepCollateral`. With an exact-output quote, `minRepayAssets` is the quote's `buyAmount` and `maxCollateralToSell` its `maxSellAmount` as is, which already carries the slippage, as for Lever and Close; the quote must have been fetched with the caller's slippage (`LeverageQuoteSlippageMismatchError`). The bundle call, the worst fill, the health and `maxLtv` checks and every refusal are those of an exact-input Delever, and an exact-output swap between the native and wrapped-native token is refused with `ZeroExExactOutputUnsupportedError`. `BlueDeleverAction` args gain `swapMode`, the quote's mode. Kind `delever` and exact-input Delevers are unchanged.
- Leverage actions, limit calculations and `validateZeroExQuote` now throw `ZeroExQuoteInvalidModeError` for an unrecognized quote mode. Its `actual` field preserves the supplied value as `unknown`. A recognized mode that does not match the action still throws `ZeroExQuoteTypeMismatchError`.
- Realign the leverage actions to ZeroExLeverageBundlesV1 at morpho-org/bundles `3bf5314`. `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` and takes a trailing `wrappedNative`, its output bound is the floor `minCollateralToBuy`, Delever caps the collateral it sells with `maxCollateralToSell`, and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The action metadata fields `collateralToBuy` and `collateralToSell` become `minCollateralToBuy` and `maxCollateralToSell`.

  `lever` and `blueLever` take an optional `nativeAmount`: it is sent as the transaction `value`, which the bundle wraps into the chain's wNative for the user before pulling the deposits. It is refused unless the market's collateral or loan token is wNative and the amount is at most that token's pull (`NativeAmountOnNonWNativeAssetError`, `InputExceedsMaxError`, `ChainWNativeMissingError`); `getRequirements()` still approves the whole wNative pull. Without it the Lever sends no value and `wrappedNative` is the zero address.

  `close` and `blueClose` now refuse a position with collateral and no debt with `LeverageCloseWithoutDebtError` before signing, since the bundle runs the 0x swap even without debt and AllowanceHolder reverts on its empty calldata; withdraw such collateral with `market.withdrawCollateral`. `LeverageActionOracleDeviation` loses its `"noSwap"` status, and a Close's `settler` is no longer nullable.

  `@morpho-org/morpho-test/leverage` exports `etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`, `zeroExLeverageBundlesV1Bytecode` and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`, so fork tests deploy the same bundle build on a Base fork.

- Add Delever (pay back with collateral) through ZeroExLeverageBundlesV1: the pure `blueDelever` builder, which takes `{ market: { chainId, marketParams }, args, metadata }` like `blueLever`, and the `delever` method on `client.morpho.blue(...)`, plus the `BlueDeleverAction` type. The build withdraws the quote's collateral and lets the swap sell at most that amount (any unsold collateral is supplied back to the position), repays at least the quote's output minus slippage, repays the remaining debt with any output above that and sends what is left above the debt to the user's wallet, and signs as `maxLtv` the position's LTV with its debt accrued to the deadline, so a position past the LLTV buffer can still delever. It refuses with a typed error instead of building when the leverage data was read on another chain (`ChainIdMismatchError`) or for another market (`MarketIdMismatchError`), the quote was fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`), the quote's `minBuyAmount` is zero or below its `buyAmount` less the caller's slippage rounded down to whole parts per million (`ZeroExQuoteMinBuyAmountBelowSlippageError`), the repay exceeds the debt, the worst fill would raise the LTV, or the quote calldata does not match. `action.args` carries `oracleDeviation`, with status `"measured"` and the worst price, the oracle price and their deviation (`computeLeverageOracleDeviation`, positive when it costs the user), which the Delever reports but never refuses, so an app can warn or ask for confirmation. Leverage data without a usable oracle price refuses with `LeverageOraclePriceUnavailableError`, pointing to the no-swap exits. Its `getRequirements()` checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Fetch the Delever's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Delever signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add the leverage error classes: the `ZeroExQuoteError`, `LeverageLimitError` and `LeverageReallocationError` bases, which tell a caller whether to fetch a new 0x quote, offer a smaller action or a no-swap exit, or change the reallocations, and a named subclass for each refusal. A new quote clears none of `ZeroExExactOutputUnsupportedError`, `ZeroExQuoteNoLiquidityError` (offer a smaller amount or a no-swap exit), `ZeroExUnknownSwapKindError` and `ZeroExInvalidTxOriginError`, nor a `ZeroExQuoteRequestError` with a 4xx status other than 429, `LeverageSlippageAboveLimitError` needs the slippage lowered to `error.max` or less before building again, with a new quote only if the action swaps, `LeverageUnsupportedChainError` leaves only the no-swap actions if Blue is available on the chain, and `LeverageCloseEmptyPositionError` has no fallback: check them before their base.

  `ZeroExSettlerPausedError` and `ZeroExSettlerNotOfficialError` are not thrown by the leverage builders; the evm-simulation 0x Settler registry check reports the same conditions as non-blocking `ZERO_EX_SETTLER_UNVERIFIED` entries in `report.warnings` (`reason` `"paused"` or `"notOfficial"`), not as instances of these classes, and lets the simulation proceed.

  Adds `LeverageOraclePriceDeviationError`, a `LeverageLimitError` thrown when a Lever's worst swap price is too far from the market's oracle price, and `LeverageOraclePriceUnavailableError`, thrown when a swapping action has no usable oracle price; check it before its base too, since a smaller action or a new quote fails the same way: a Lever reads the leverage data again once the oracle answers, a Delever or a Close offers only the no-swap exits.

  `LeverageQuoteSlippageMismatchError` refuses a quote fetched with another slippage than the caller's. A Delever quote whose `minBuyAmount` is zero or below its `buyAmount` less the caller's slippage, rounded down to whole parts per million, throws `ZeroExQuoteMinBuyAmountBelowSlippageError`, a `ZeroExQuoteError` that carries `buyAmount`, `minBuyAmount`, `slippage` and `slippageFloor`: fetch a new quote with the caller's slippage.

  A leverage limit or builder check throws the existing `InvalidBigIntInputError` for an input that must be a bigint and is missing or of another type. The leverage requirement helpers are the exception: a missing or unknown operation, and a Lever amount, approval amount or allowance that is not a bigint, throw `InvalidLeverageOperationError`. Also adds `InvalidLeverageOperationError`, thrown for a malformed leverage requirement request. `InvalidLeverageOperationError` reports the rejected string as `value` and the rejected value's type as `valueType`, so `value` is `undefined` for a value that is not a string.

  Adds `ExpiredLeverageDeadlineError`, an `ExpiredDeadlineError` whose message asks the caller to read the leverage data again and rebuild, fetching a new 0x quote only if the action swaps, since a leverage caller cannot choose the deadline. Adds `NonBooleanInputError`, thrown when an input that must be a boolean, such as a leverage reallocation's `fromIdle`, is missing or of another type.

  Adds `ZeroExQuoteDeadlineMismatchError`, a `ZeroExQuoteError` thrown when a 0x quote's Settler permit deadline is not the deadline the leverage action signs, or a `NATIVE_CHECK` or `ATTEST` deadline falls before it: fetch a new quote with `fetchZeroExQuote` and `deadline` set to the action's deadline.

  Adds three `ZeroExQuoteError` subclasses for a 0x Settler route leverage does not take; each asks for a new quote. `ZeroExQuoteSignedOrderActionError` (`action`, `path`) is thrown for a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN_*` action) at the top level or in a `SELECT` candidate. `ZeroExQuoteShortTimeBoundError` (`path`, `word`, `value`, `deadline`) is thrown when an opaque `BASIC` or `BASIC_PUSH` call holds a word that looks like a deadline before the leverage deadline; the SDK cannot tell whether it is one, so a new quote clears it only when its calldata differs: if the same word is refused again, offer a different amount, retry later or exit without a swap. `ZeroExQuoteUnsupportedActionError` (`selector`, `path`) is thrown for an action leverage cannot classify, or one outside the position where it may run. `ZeroExQuoteUndecodableCalldataError` is thrown when a calldata layer does not decode, whichever leverage bundle takes the quote.

- Add the leverage limit helpers `computeLeverLimits`, `computeDeleverLimits` and `computeCloseLimits`, which derive ZeroExLeverageBundlesV1 swap bounds from a 0x quote and the caller's slippage, refuse a slippage above the SDK limit (10% for Lever, Delever and Close, the same `MAX_SLIPPAGE_TOLERANCE` the fetch enforces), and set `maxLtv` and the deadline. They take no reference price. `computeLeverageOracleDeviation` returns a Lever's, Delever's or Close's worst signed price, the market's oracle price and their deviation, WAD-scaled and positive when it costs the user, in exact bigint arithmetic rounded towards the unfavourable side; every limits result carries it as `oracleDeviation`. Without a usable oracle price (missing or zero), the Lever, Delever and Close limits refuse with `LeverageOraclePriceUnavailableError`. `computeLeverLimits` also refuses, with `LeverageOraclePriceDeviationError`, a Lever whose worst swap price (`maxSwapIn` per `minCollateralToBuy`) is more than `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the market's oracle price; exactly 15% is accepted, and a price below the oracle, which favours the user, is never refused. Delever and Close are never refused on it; they only report it, so an app can warn or ask for confirmation at its own thresholds. Delever's `maxLtv` uses the debt accrued to its deadline in one step from the market's stored last update, as Blue accrues it, and its worst fill is checked against that same debt. `computeCloseLimits` takes an exact-output quote that buys the debt plus the interest buffer and requires its floor to cover both. A mid-flow health failure is reported with `check: "health"`. Also adds `validateLeverageInputs`, `computeCloseInterestBuffer`, `leverageDeadline` and the `LEVERAGE_*` constants, `LEVERAGE_MAX_ORACLE_DEVIATION` included.
- Add the leverage reallocation guard: `validateLeverageReallocations` refuses a ZeroExLeverageBundlesV1 Lever's public-allocator reallocations unless each one targets exactly the Lever's market, comes from a vault with an allocator flow into it, and charges at most `LEVERAGE_MAX_REALLOCATION_PENALTY` (1%), and unless together they move no more than the borrow. `computeLeveragePenaltyAssets` returns the `penaltyAssets` the bundle expects, rounded up per reallocation. Also adds two `VaultV2BlueReallocationData` methods: `findVaultV2BlueReallocationOutsideCaps` replays a reallocation plan against the vaults' caps and returns the first leg outside them, or the first market-sourced leg its source market can no longer fund, and `findVaultV2BlueReallocationFittingAssets` returns the first candidate amount at which a leg fits after the earlier legs. `computeVaultV2BlueReallocations`, `getVaultV2BlueReallocations` and the read-only liquidity metrics `getPublicReallocationLiquidity` and `getAvailableLiquidityToUtilization` now check a candidate leg's relative caps at the plan's requested timestamp instead of the target market's last update, so for an explicit timestamp earlier than that update the plans and estimates can move either way: no longer counting vault growth that has not happened yet can refuse a plan with `InsufficientSharedLiquidityError` or shrink a metric, while a timestamp earlier than the vault's own `lastUpdate` no longer caps its total assets at its real assets, so after a loss a plan the SDK used to refuse can pass preflight, then revert once the vault recognizes the loss onchain, and a metric can report more liquidity. Plan at the snapshot's timestamp for any transaction you intend to send; results at the default timestamp are unchanged.
- Add the ZeroExLeverageBundlesV1 requirements. `getLeverageRequirements` resolves the ERC-20 approvals Lever needs and the Morpho Blue authorization that Lever with a borrow, Delever and Close need. `getLeverageRequirementsApproval` computes the approval to the leverage bundle; like the other bundles' approvals, it is unlimited (`maxUint256`, capped per token) for the leverage bundle the SDK ships. A leverage bundle registered with `registerCustomAddresses` falls back to the default rules: `getLeverageRequirements` checks its code before any read and throws `MissingContractCodeError` when it has none, and its approvals, including those from `getRequirementsApproval`, are exactly the pulled amount, with the zero reset approve-once tokens need. `encodeErc20Approval` and `getRequirementsApproval` accept the leverage bundle as a spender. `encodeLeverageAuthorization` encodes the grant, or the revoke with `isAuthorized: false`; the authorization persists after the action. The revoke skips the 0x AllowanceHolder check, so a user can still clear an authorization on a chain dropped from the leverage chain list; a revoke can also name the `operator` to clear, such as a bundle the registry no longer lists or now lists at another address; without one it revokes the registered bundle and throws `LeverageUnsupportedChainError` when none is registered. `getLeverageRequirements` throws `InvalidLeverageOperationError` for an operation other than lever, delever or close, or for a Lever amount that is not a bigint.
- Add an optional 0x integrator fee to the Blue leverage flows. `fetchZeroExQuote`, `blueLever`, `blueDelever`, `blueClose` and the entity's `lever`, `delever` and `close` take `swapFeePct` (WAD-scaled, a whole number of parts per million, at most the new `LEVERAGE_MAX_SWAP_FEE_PCT`, 10%) and `swapFeeRecipient`. 0x pays the fee inside the swap, to one recipient, in the token the swap sells: the loan token on a Lever, the collateral on a Delever and a Close. The fee takes at most `floor(swapInput × swapFeePct / WAD)` from the swap input (that amount is a cap on the input, not a guaranteed payout: the Settler pays from the balance it holds at execution, so the recipient can receive one unit less, or more when the Settler already holds the token, and `simulate()` in `@morpho-org/evm-simulation` checks the actual payout), with `swapInput` the amount the bundle approves (the quote's `maxSellAmount`, or `sellAmount` for an exact-input Delever), so it sits inside the signed swap input cap. The builder signs the bounds of the quote that includes the fee and adds nothing to them; those bounds differ from a quote requested without a fee: on an exact-output quote 0x raises `maxSellAmount`, and on an exact-input Delever the sell amount is unchanged and 0x lowers `minBuyAmount`, which the builder signs as the repayment floor. The action reports it as `action.args.swapFee` (`LeverageActionSwapFee`). On an exact-output quote the fee is a share of the cap, slippage headroom included, not of the amount the swap ends up spending. A fee above the cap throws `ZeroExSwapFeePctExceededError`, one finer than a part per million `ZeroExSwapFeePrecisionError`, and one without a recipient `ZeroExSwapFeeRecipientMissingError`. A quote whose response or calldata does not carry exactly the declared fee (another rate, recipient or token, a fee summary split between several recipients, or a fee the quote's response reports and the action does not declare) throws `ZeroExQuoteSwapFeeMismatchError`. A fee transfer found only in the calldata, with no fee in the response and none declared, throws `ZeroExQuoteUndeclaredPayoutError`, and so does a second fee transfer after the declared one, to another recipient or to the same one. The leverage builders now also refuse, with `ZeroExQuoteUndeclaredPayoutError`, any quote in which a `BASIC` or `BASIC_PUSH` Settler action calls `transfer` on the sell or the buy token to pay an account other than the bundle or the Settler. The one transfer allowed is the declared fee; a quote for an action that declares no fee may carry none. A recipient encoded any other way, such as inside a pool call, is still not checked. The fee recipient cannot be the leverage bundle or the Settler (`ZeroExSwapFeeRecipientMissingError`). Adds the `ZeroExSwapFee` type. `validateZeroExSwapData` applies the same checks to signed `swapData`: it takes optional `swapFeePct` and `swapFeeRecipient`, refuses the same third-party transfers with `ZeroExQuoteUndeclaredPayoutError` and a fee that differs from the declared one with `ZeroExQuoteSwapFeeMismatchError`, and its result (`ValidatedZeroExSwapData`) gains `sellToken` and `swapFeeAssets`. A quote on which 0x charges its own fee is not supported: when the quote reports `fees.zeroExFee` and the calldata pays a third party, `ZeroExQuoteUndeclaredPayoutError` says so and sets its new `zeroExFeeReported` field. This is a behavior change for integrators whose 0x plan charges a fee, whose quotes built before; it is not verified against a real quote carrying a 0x fee, only against a synthetic one.
- Add shared Midnight position accrual helpers and errors.
- Check Vault V2 Midnight adapter allocators before a market order with `MorphoVaultV2MidnightAdapter` from `@morpho-org/morpho-sdk/unaudited`. The entity takes the chain id, the adapter and the vault the orders allocate for; a malformed or zero `vault` throws `MidnightCalldataEncodingError` or `MidnightAdapterZeroAddressError` with `field: "vault"`. Its `sell` and `buy` build the order with `midnightAdapterSell` or `midnightAdapterBuy`, reject a deadline that is not after `now` with `ExpiredDeadlineError` and one more than an hour after it with `MidnightTakeDeadlineTooFarError`, as the other Midnight takes do, reject a buy whose offers have all expired by `now` with `MidnightTakeableOffersNotFillableError`, and return a lazy handle. Its `getRequirements()` checks the deadline again, reads the latest block number and makes every read at that block: it throws `MissingContractCodeError` when MidnightAdapterBundlesV1 has no code there, reads the adapter's parent vault and throws the new `MidnightAdapterVaultMismatchError` when it is not the entity's vault, then throws the new `MidnightAdapterSenderNotAllocatorError` or `MidnightAdapterBundleNotAllocatorError` when the sender or the bundle is not an allocator of it, or the new `MidnightAdapterNotAllocatorError` when the adapter is not an allocator of it for a buy, or neither an allocator nor a sentinel for a sell that takes offers. Last, once the roles pass, it throws the new `MidnightAdapterInsufficientCreditError` when the adapter's credit on the order's market, read with Midnight's `updatePositionView` and including repaid credit, is below a sell's `target.units` or `target.assets`, or below `target.minSellerAssets` for a sell of all the credit, the new `MidnightAdapterInsufficientParLiquidityError` when a sell without offers needs more than the smaller of that credit and the market's `withdrawable`, which is all the bundle can withdraw at par, and the new `MidnightAdapterInsufficientIdleError` when a buy of exact assets funded from idle assets pays more than the vault's loan-token balance. A malformed `userAddress` throws `MidnightCalldataEncodingError`, and a zero `userAddress` throws `MidnightAdapterZeroAddressError` with `field: "userAddress"`, both before any RPC call. `buildTx()` returns the builder's transaction unchanged. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Add the groundwork for Midnight adapter market orders on MidnightAdapterBundlesV1, which is not audited: an optional `bundles.midnightAdapterBundlesV1` address slot (not registered on any chain until the bundle is deployed) and a new `@morpho-org/morpho-sdk/unaudited` entry point exporting `midnightAdapterBundlesV1Abi`, pinned to morpho-org/bundles `d40a9ade513b9c525f494281004859c202cffed0`. Nothing in `/unaudited` is exported from the root entry point or another subpath, and until the bundle is audited its symbols may change in a minor release.
- Build a Vault V2 Midnight adapter buy with `midnightAdapterBuy` from `@morpho-org/morpho-sdk/unaudited`. Set a minimum of units bought for an assets target, or a maximum payment for a units target, and choose where the vault finds the assets: its idle balance, repaid credit on a Midnight market of the same adapter, or a deallocation from another adapter of the vault. The new `MidnightAdapterSelfFundingError`, `MidnightAdapterFundingLoanTokenMismatchError` and `MidnightAdapterSameMarketFundingError` reject funding that would route elsewhere, revert, or withdraw from the order's own market, and `MidnightAdapterZeroAddressError` now reports `funding.adapter` too. Pass the `vault` the order buys for, which `toSimulationLimits` hands to evm-simulation. An unknown `target.type` or `funding.type` throws `MidnightAdapterInvalidVariantError`, a non-bigint amount throws `InvalidBigIntInputError`, and every fill must take a positive number of units. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Build a Vault V2 Midnight adapter sell with `midnightAdapterSell` from `@morpho-org/morpho-sdk/unaudited`. Set a minimum payout for a units target (including all adapter credit), or a maximum credit spend for an assets target. Pass the `vault` the order sells for; it is not encoded, but `toSimulationLimits` hands it to evm-simulation, and a zero vault throws `MidnightAdapterZeroAddressError`. Every fill must take a positive number of units (an empty offer list still sells at par), every amount must be a bigint (`InvalidBigIntInputError`), and an unknown `target.type` throws `MidnightAdapterInvalidVariantError`. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add the ZeroExLeverageBundlesV1 groundwork for Morpho Blue leverage: the `zeroExLeverageBundlesV1Abi`, pinned 0x AllowanceHolder `exec`, Settler `execute` and Settler registry `ownerOf`/`prev` ABI fragments, an optional `bundles.zeroExLeverageBundlesV1` address slot (not registered on any chain yet), the 0x AllowanceHolder and Settler registry constants, and `isZeroExLeverageChain` (exported by Morpho SDK as `isBlueZeroExLeverageChain` from its `addresses` entry and under its raw name from `blue/addresses`), which allows leverage only on chains with a registered bundle where AllowanceHolder sits at its Cancun address. `isShippedZeroExLeverageBundle(chainId, address)` tells whether an address is the ZeroExLeverageBundlesV1 morpho-ts ships for a chain, as opposed to one registered with `registerCustomAddresses`; `shippedAddressesRegistry` is the frozen registry as shipped, before any custom registration.

  Blue SDK re-exports the new 0x constants and `isZeroExLeverageChain` from morpho-ts, so its morpho-ts peer now requires `^4.6.0-next.2`: `4.6.0-next.1`, already on `next`, does not export them, so the next prerelease is the first that does.

- Add 0x quote fetching and swap validation for Morpho Blue leverage. `fetchZeroExQuote` requests the 0x allowance-holder quote a Lever, Delever or Close swap needs: the leverage bundle as taker, exact output for Lever and Close, exact input for Delever, with the caller's API key and slippage.

  `validateZeroExQuote` checks the quote against the action, and refuses a route only for the decoding, signed-order, time-bound and permit-deadline rules described below: the quote matches the action's chain, tokens, quote mode, taker and txOrigin; its calldata goes to AllowanceHolder with no native value; when it decodes as AllowanceHolder `exec`, that call has the same Settler as operator and target, the sell token, and an amount within the action's cap and equal to the quote's sell amount (`ZeroExQuoteSellAmountMismatchError` otherwise); and when its data decodes as Settler `execute`, that call's slippage must pay the leverage bundle in the buy token with a minimum output of at least the quote's floor (`ZeroExQuoteMinAmountOutMismatchError` otherwise).

  For every leverage bundle, the shipped one included, decoding is strict: a layer that does not decode throws `ZeroExQuoteUndecodableCalldataError`, so the returned Settler, swap input and Settler minimum output are always set. A Settler call that decodes as `executeWithPermit` or `executeMetaTxn` is refused with `ZeroExQuoteMalformedCalldataError`.

  An all-zero slippage, which 0x sends for some single-pool routes, is accepted: the leverage bundle's own output check then binds the swap. Both functions take an optional `txOrigin`, the sender of the outer onchain transaction when it is not the user, such as a Safe's executing owner or an ERC-4337 bundler; it defaults to the user and changes nothing else, and a `txOrigin` that is not an address throws `ZeroExInvalidTxOriginError` before any request.

  It does not check that the Settler is 0x's official one or unpaused; the bundle's own `spent <= maxIn` and `received >= minOut` checks bound what the swap can lose. Also adds `getZeroExSwapRoute`, the quote types, and three exports from `@morpho-org/morpho-sdk/abis`: `zeroExSettlerOtherEntryPointsAbi`, the pinned `executeWithPermit` and `executeMetaTxn` fragments whose calldata `validateZeroExQuote` refuses, `zeroExSettlerSelectAbi`, the pinned Settler `SELECT` action it decodes, and `zeroExSettlerBasicAbi`, the pinned `BASIC` and `BASIC_PUSH` actions whose data it scans for short time bounds.

  Leverage keeps short-lived quotes out: `fetchZeroExQuote` always asks 0x to exclude `ZERO_EX_LEVERAGE_EXCLUDED_SOURCES` (`0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2`): the four sources 0x confirmed short-lived; Kipseli, whose recorded quotes carry a time bound in their calldata; and Metric*V2, an oracle-fed venue whose replayed Base quote reverts with `FeedStalled()` from ten seconds after the quote, with no time bound in its calldata. `validateZeroExQuote` then walks every decoded Settler action and every `SELECT` candidate down to three levels: a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN*\*`action) throws`ZeroExQuoteSignedOrderActionError`, an opaque `BASIC`or`BASIC_PUSH`call with a word that looks like a time bound before the deadline throws`ZeroExQuoteShortTimeBoundError`, and an action it does not know, or a permit, `NATIVE_CHECK`or`ATTEST`action out of place, throws`ZeroExQuoteUnsupportedActionError`. A `SELECT`that does not decode, or one nested more than three levels deep, is refused with`ZeroExQuoteMalformedCalldataError`. A venue whose validity depends on an offchain keeper or oracle feed, with no time bound in the calldata, passes validation and is kept out only by the excluded sources.

  Both functions take a required `deadline`, the deadline the leverage action signs, in seconds: the leverage data's block timestamp plus one hour. `fetchZeroExQuote` sends it to 0x, which writes it as the deadline of the permit its Settler pulls the sell token with instead of its default of five minutes after the quote block. `validateZeroExQuote` accepts a permit action (`TRANSFER_FROM` and the `*_VIP` actions) only as the first top-level action with that deadline, and refuses another permit deadline with `ZeroExQuoteDeadlineMismatchError`; a top-level `NATIVE_CHECK` or `ATTEST` must carry a deadline at least the action's. 0x does not document the parameter: if it stops honoring it, the quote is refused this way rather than expiring before the bundle's own deadline.

- `fetchZeroExQuote` now keeps the fees 0x reports on the quote it returns, as `quote.fees` (`ZeroExQuoteFees`): `integratorFee`, `zeroExFee` and `gasFee`, each a `ZeroExQuoteFee` (`amount`, `token`, `type`) or `null` when 0x reports none, so an integrator can show them before building the action. The integrator fee is read from `integratorFee` or from the single `integratorFees` entry and is already checked against the requested fee, with both copies required to agree on its `type`; the 0x and gas fees are shown as 0x reports them and are not checked against the calldata. A 0x or gas fee that is present but is not an object with an `amount`, a `token` and a `type` throws `ZeroExQuoteMalformedResponseError`. `fees` is optional on `ZeroExQuote`, so quotes built by hand still type-check. Adds the `ZeroExQuoteFee` and `ZeroExQuoteFees` types.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.8.0-next.1
  - @morpho-org/midnight-sdk@2.11.0-next.3
  - @morpho-org/blue-sdk@8.6.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.4

## 10.6.0

### Minor Changes

- Deprecate Vault V2 force redeem: `MorphoVaultV2.forceRedeem`, `vaultV2ForceRedeem`, `VaultV2ForceRedeemParams`, `prepareVaultV2ForceRedeem` and `VaultV2ForceRedeemPlanParams`. The vault multicall they encode bounds neither the assets received nor the execution time, so a share-price drop before inclusion pays out less without reverting. Use `MorphoVaultV2.forceWithdraw` or `prepareVaultV2ForceWithdraw`, which derive a minimum exit share price that VaultExitBundlesV1 enforces onchain; the raw `vaultV2ForceWithdraw` builder is bounded only when `minSharePriceE27` is positive. `forceWithdraw` takes an asset amount rather than shares, pays the submitting account, and supports only vaults with a single `MorphoMarketV1AdapterV2`, so multi-adapter and legacy-adapter vaults have no bounded replacement yet. The deprecated exports keep working and will be removed in the next major.
- `MorphoVaultV2.inKindRedeem` and `prepareVaultV2InKindRedeem` now throw `InKindRedeemMarketNotInAdapterError` when `marketParamsList` names a market absent from the adapter's `marketIds`. The adapter can keep supply shares in a market it removed at zero allocation, and Vault V2 reverts the exit with `ZeroAllocation()` when VaultExitBundlesV1 tries to deallocate them. Such markets were previously counted as zero coverage and left in the calldata. The standalone `vaultV2InKindRedeem` action reads no state; callers must pass only markets from the adapter's `marketIds`.

## 10.6.0-next.3

### Minor Changes

- Verify Morpho Blue leverage calls. `verifyCalldata` accepts the new `blue.lever`, `blue.delever` and `blue.close` variants of the `CalldataIntent` union for ZeroExLeverageBundlesV1 calls built by `blueLever`, `blueDelever` and `blueClose`: it checks the registered bundle, the entry point, the market, the request's deadline and amounts, the Lever's LTV cap, reallocations, penalty and native wrap, the approval and authorization prerequisites, and the 0x `swapData`, refusing anything else with the existing `Calldata*Error` classes. The morpho-ts registry ships no ZeroExLeverageBundlesV1 address yet, so these intents throw `CalldataTargetError` until you register an independently verified bundle address with `registerCustomAddresses`; never register one taken from the response you are verifying. Registration only helps on chains where `isZeroExLeverageChain(chainId)` returns `true`; elsewhere 0x has no AllowanceHolder and the intents still throw `CalldataTargetError`. morpho-sdk adds `validateZeroExSwapData` and the `ValidatedZeroExSwapData` type: the calldata half of `validateZeroExQuote`, which checks a leverage call's AllowanceHolder `exec` and Settler payload against the action's tokens, swap cap, minimum output and deadline without a quote.
- Verify the 0x integrator fee of a Morpho Blue leverage call. The `blue.lever`, `blue.delever` and `blue.close` intents of `verifyCalldata` take an optional `swap_fee` (`ppm`, `recipient`, `token`, `assets`). It must come from the fee terms the signer approved, never from the response being verified, because the intent is the only reference the check has. A signer that built the action locally with the SDK converts its `args.swapFee`: `ppm` is `pct / 1e12` as a number, `assets` is the amount as a decimal string, and `recipient` and `token` are copied. `null` reads as no fee. The call verifies only when its `swapData` encodes exactly that fee: at most 100,000 parts per million (10%), to that recipient (not the zero address, the bundle or the Settler), in the swap's input token, as the Settler action right after the pull of the whole input. `assets` must equal the fee's share of the signed swap input, rounded down: the most the fee takes from that input, not the recipient's exact payout. The Settler pays from its balance, so the recipient can receive one unit less, or more when the Settler already holds the token; `@morpho-org/evm-simulation` checks the actual payout. The fee `swap_fee` names is the one `BASIC` or `BASIC_PUSH` Settler action allowed to call `transfer` on the input or output token for an account other than the bundle or the Settler. Any other such transfer throws `CalldataFeeError`, with or without `swap_fee`: a fee the intent does not name, an extra fee, or a second transfer to the same recipient. A recipient encoded any other way, such as inside a pool call or as the recipient of the first `TRANSFER_FROM` when no fee is declared, is not checked: only the signed input cap and minimum output bound it. In morpho-sdk, `validateZeroExSwapData` takes the same optional `swapFeePct` and `swapFeeRecipient` as `validateZeroExQuote` and returns `sellToken` and `swapFeeAssets`.
- Leverage actions, limit calculations and `validateZeroExQuote` now throw `ZeroExQuoteInvalidModeError` for an unrecognized quote mode. Its `actual` field preserves the supplied value as `unknown`. A recognized mode that does not match the action still throws `ZeroExQuoteTypeMismatchError`.
- Add an optional 0x integrator fee to the Blue leverage flows. `fetchZeroExQuote`, `blueLever`, `blueDelever`, `blueClose` and the entity's `lever`, `delever` and `close` take `swapFeePct` (WAD-scaled, a whole number of parts per million, at most the new `LEVERAGE_MAX_SWAP_FEE_PCT`, 10%) and `swapFeeRecipient`. 0x pays the fee inside the swap, to one recipient, in the token the swap sells: the loan token on a Lever, the collateral on a Delever and a Close. The fee takes at most `floor(swapInput × swapFeePct / WAD)` from the swap input (that amount is a cap on the input, not a guaranteed payout: the Settler pays from the balance it holds at execution, so the recipient can receive one unit less, or more when the Settler already holds the token, and `simulate()` in `@morpho-org/evm-simulation` checks the actual payout), with `swapInput` the amount the bundle approves (the quote's `maxSellAmount`, or `sellAmount` for an exact-input Delever), so it sits inside the signed swap input cap. The builder signs the bounds of the quote that includes the fee and adds nothing to them; those bounds differ from a quote requested without a fee: on an exact-output quote 0x raises `maxSellAmount`, and on an exact-input Delever the sell amount is unchanged and 0x lowers `minBuyAmount`, which the builder signs as the repayment floor. The action reports it as `action.args.swapFee` (`LeverageActionSwapFee`). On an exact-output quote the fee is a share of the cap, slippage headroom included, not of the amount the swap ends up spending. A fee above the cap throws `ZeroExSwapFeePctExceededError`, one finer than a part per million `ZeroExSwapFeePrecisionError`, and one without a recipient `ZeroExSwapFeeRecipientMissingError`. A quote whose response or calldata does not carry exactly the declared fee (another rate, recipient or token, a fee summary split between several recipients, or a fee the quote's response reports and the action does not declare) throws `ZeroExQuoteSwapFeeMismatchError`. A fee transfer found only in the calldata, with no fee in the response and none declared, throws `ZeroExQuoteUndeclaredPayoutError`, and so does a second fee transfer after the declared one, to another recipient or to the same one. The leverage builders now also refuse, with `ZeroExQuoteUndeclaredPayoutError`, any quote in which a `BASIC` or `BASIC_PUSH` Settler action calls `transfer` on the sell or the buy token to pay an account other than the bundle or the Settler. The one transfer allowed is the declared fee; a quote for an action that declares no fee may carry none. A recipient encoded any other way, such as inside a pool call, is still not checked. The fee recipient cannot be the leverage bundle or the Settler (`ZeroExSwapFeeRecipientMissingError`). Adds the `ZeroExSwapFee` type. `validateZeroExSwapData` applies the same checks to signed `swapData`: it takes optional `swapFeePct` and `swapFeeRecipient`, refuses the same third-party transfers with `ZeroExQuoteUndeclaredPayoutError` and a fee that differs from the declared one with `ZeroExQuoteSwapFeeMismatchError`, and its result (`ValidatedZeroExSwapData`) gains `sellToken` and `swapFeeAssets`. A quote on which 0x charges its own fee is not supported: when the quote reports `fees.zeroExFee` and the calldata pays a third party, `ZeroExQuoteUndeclaredPayoutError` says so and sets its new `zeroExFeeReported` field. This is a behavior change for integrators whose 0x plan charges a fee, whose quotes built before; it is not verified against a real quote carrying a 0x fee, only against a synthetic one.
- `fetchZeroExQuote` now keeps the fees 0x reports on the quote it returns, as `quote.fees` (`ZeroExQuoteFees`): `integratorFee`, `zeroExFee` and `gasFee`, each a `ZeroExQuoteFee` (`amount`, `token`, `type`) or `null` when 0x reports none, so an integrator can show them before building the action. The integrator fee is read from `integratorFee` or from the single `integratorFees` entry and is already checked against the requested fee, with both copies required to agree on its `type`; the 0x and gas fees are shown as 0x reports them and are not checked against the calldata. A 0x or gas fee that is present but is not an object with an `amount`, a `token` and a `type` throws `ZeroExQuoteMalformedResponseError`. `fees` is optional on `ZeroExQuote`, so quotes built by hand still type-check. Adds the `ZeroExQuoteFee` and `ZeroExQuoteFees` types.

## 10.6.0-next.2

### Minor Changes

- Add Morpho Blue leverage: `client.morpho.blue(...).lever(...)` and the pure `blueLever` builder encode a ZeroExLeverageBundlesV1 Lever from the one-block leverage data, an exact-output 0x quote and the caller's slippage. Every bound is computed by the SDK: the swap cap is the quote's `maxSellAmount` and the borrow follows from it, `maxLtv` at the LLTV minus the 0.5% buffer, the deadline one hour after the data block, and `penaltyAssets` from public-allocator reallocations the SDK plans itself, capped at a 1% penalty rate. The build refuses with typed errors when the quote was fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`), when the full borrow fails Blue's health check or `maxLtv`, when the quote's worst price is more than 15% above the market's oracle price (`LeverageOraclePriceDeviationError`), when a reallocation fails the leverage guard, when a plan trimmed to the borrow breaks a vault cap and no larger amount up to the planner's fits (`LeverageReallocationOutsideCapsError`), when the market's liquidity plus the reallocations cannot fund the borrow (`LeverageInsufficientLiquidityError`; on the entity path, `InsufficientSharedLiquidityError` from the allocator planner when no plan can fund the unpadded borrow, which is not a `LeverageLimitError`), or when the quote's calldata does not match. Inputs that are not bigints throw `InvalidBigIntInputError`. The entity's `lever` takes an optional `now`, stamps it as the `timestamp` metadata, and throws `ExpiredDeadlineError` at creation, and again in `getRequirements()`, when the leverage data is more than one hour old; `getRequirements()` checks the deadline against that `now` plus the device time elapsed since the handle was built, or against the device clock when no `now` was supplied. The handle's `getRequirements()` returns approvals for short allowances and the authorization grant, which persists after the Lever. For the ZeroExLeverageBundlesV1 that morpho-ts ships, the approvals are unlimited (capped per token) and persist after the Lever; for a bundle registered with `registerCustomAddresses`, each approval is exactly the pulled amount, which the Lever spends. It first checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Adds the `BlueLeverAction` and `LeverageActionOutput` types. `action.args` carries `oracleDeviation` (`LeverageActionOracleDeviation`, the same shape as Delever and Close), with status `"measured"` and the worst price, the oracle price and their deviation (at most 15%). Leverage data without a usable oracle price refuses with `LeverageOraclePriceUnavailableError`. Fetch the Lever's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Lever signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add `close` to the Morpho Blue entity and the pure `blueClose` builder for ZeroExLeverageBundlesV1 Close. It keeps the unsold collateral: an exact-output 0x quote of kind `closeKeepCollateral` buys the debt plus an interest buffer, and the collateral it may sell is capped at the position's collateral. A position with collateral but no debt throws `LeverageCloseWithoutDebtError`, which names `market.withdrawCollateral` (`blueWithdrawCollateral`) as the way out, and a position with neither debt nor collateral throws `LeverageCloseEmptyPositionError`. Bounds come from the quote and the slippage only; the build refuses a quote fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`) or one whose buy amount is not exactly the debt accrued to the data block plus the interest buffer, both from the same leverage data (`LeverageCloseFloorBelowDebtPlusBufferError` below it, `LeverageCloseBuyAboveDebtError` above it, which names the expected amount; a refreshed leverageData can also cause it, so fetch a new quote for the current leverage data), and validates the quote's calldata. The entity's `close` takes an optional `now` and throws `ExpiredDeadlineError` at creation, and again in `getRequirements()`, when the leverage data is more than one hour old. `getRequirements()` returns the bundle's Morpho authorization when missing; it persists after the Close. It first checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Refused Closes name the no-swap exits: `repay` or `supplyCollateral` to reduce risk, `repayWithdrawCollateral` to leave the position. Also adds the `BlueCloseAction`, `BlueCloseMode` and `BlueCloseData` types. `action.args` carries `oracleDeviation`, with status `"measured"` and the worst price, the oracle price and their deviation (`computeLeverageOracleDeviation`, positive when it costs the user). A Close with debt whose leverage data has no usable oracle price refuses with `LeverageOraclePriceUnavailableError`, pointing to the no-swap exits. Fetch a Close's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Close signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add `getLeverageData` to the Morpho Blue entity. It reads, at one block, the onchain inputs a ZeroExLeverageBundlesV1 action is checked against: the market with its oracle price and the user's position as Blue stores them (accrue a copy for current debt or LTV; the leverage builders take them unchanged and accrue once: Lever and Close to the data block, Delever to the deadline), the IRM borrow rate, and Vault V2 public-allocator flows and penalties, and returns the block number and timestamp with them. When the oracle cannot be read the leverage data has no oracle price instead of throwing, so a Close without debt can still build; Lever, Delever and a Close with debt refuse such leverage data. It throws `LeverageUnsupportedChainError` when the chain has no registered bundle or AllowanceHolder has no code at its Cancun address. Exports the `BlueLeverageData` type.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- `blueDelever` and `client.morpho.blue(...).delever` accept an exact-output 0x quote, so a Delever can be sized by the debt to repay instead of the collateral to sell. Fetch it with the new `fetchZeroExQuote` kind `deleverExactOutput`, whose `amount` is the loan assets to repay (the quote's `buyAmount`); it uses the same token pair and mode as `closeKeepCollateral`. With an exact-output quote, `minRepayAssets` is the quote's `buyAmount` and `maxCollateralToSell` its `maxSellAmount` as is, which already carries the slippage, as for Lever and Close; the quote must have been fetched with the caller's slippage (`LeverageQuoteSlippageMismatchError`). The bundle call, the worst fill, the health and `maxLtv` checks and every refusal are those of an exact-input Delever, and an exact-output swap between the native and wrapped-native token is refused with `ZeroExExactOutputUnsupportedError`. `BlueDeleverAction` args gain `swapMode`, the quote's mode. Kind `delever` and exact-input Delevers are unchanged.
- Realign the leverage actions to ZeroExLeverageBundlesV1 at morpho-org/bundles `3bf5314`. `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` and takes a trailing `wrappedNative`, its output bound is the floor `minCollateralToBuy`, Delever caps the collateral it sells with `maxCollateralToSell`, and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The action metadata fields `collateralToBuy` and `collateralToSell` become `minCollateralToBuy` and `maxCollateralToSell`.

  `lever` and `blueLever` take an optional `nativeAmount`: it is sent as the transaction `value`, which the bundle wraps into the chain's wNative for the user before pulling the deposits. It is refused unless the market's collateral or loan token is wNative and the amount is at most that token's pull (`NativeAmountOnNonWNativeAssetError`, `InputExceedsMaxError`, `ChainWNativeMissingError`); `getRequirements()` still approves the whole wNative pull. Without it the Lever sends no value and `wrappedNative` is the zero address.

  `close` and `blueClose` now refuse a position with collateral and no debt with `LeverageCloseWithoutDebtError` before signing, since the bundle runs the 0x swap even without debt and AllowanceHolder reverts on its empty calldata; withdraw such collateral with `market.withdrawCollateral`. `LeverageActionOracleDeviation` loses its `"noSwap"` status, and a Close's `settler` is no longer nullable.

  `@morpho-org/morpho-test/leverage` exports `etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`, `zeroExLeverageBundlesV1Bytecode` and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`, so fork tests deploy the same bundle build on a Base fork.

- Add Delever (pay back with collateral) through ZeroExLeverageBundlesV1: the pure `blueDelever` builder, which takes `{ market: { chainId, marketParams }, args, metadata }` like `blueLever`, and the `delever` method on `client.morpho.blue(...)`, plus the `BlueDeleverAction` type. The build withdraws the quote's collateral and lets the swap sell at most that amount (any unsold collateral is supplied back to the position), repays at least the quote's output minus slippage, repays the remaining debt with any output above that and sends what is left above the debt to the user's wallet, and signs as `maxLtv` the position's LTV with its debt accrued to the deadline, so a position past the LLTV buffer can still delever. It refuses with a typed error instead of building when the leverage data was read on another chain (`ChainIdMismatchError`) or for another market (`MarketIdMismatchError`), the quote was fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`), the quote's `minBuyAmount` is zero or below its `buyAmount` less the caller's slippage rounded down to whole parts per million (`ZeroExQuoteMinBuyAmountBelowSlippageError`), the repay exceeds the debt, the worst fill would raise the LTV, or the quote calldata does not match. `action.args` carries `oracleDeviation`, with status `"measured"` and the worst price, the oracle price and their deviation (`computeLeverageOracleDeviation`, positive when it costs the user), which the Delever reports but never refuses, so an app can warn or ask for confirmation. Leverage data without a usable oracle price refuses with `LeverageOraclePriceUnavailableError`, pointing to the no-swap exits. Its `getRequirements()` checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Fetch the Delever's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Delever signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add the leverage error classes: the `ZeroExQuoteError`, `LeverageLimitError` and `LeverageReallocationError` bases, which tell a caller whether to fetch a new 0x quote, offer a smaller action or a no-swap exit, or change the reallocations, and a named subclass for each refusal. A new quote clears none of `ZeroExExactOutputUnsupportedError`, `ZeroExQuoteNoLiquidityError` (offer a smaller amount or a no-swap exit), `ZeroExUnknownSwapKindError` and `ZeroExInvalidTxOriginError`, nor a `ZeroExQuoteRequestError` with a 4xx status other than 429, `LeverageSlippageAboveLimitError` needs the slippage lowered to `error.max` or less before building again, with a new quote only if the action swaps, `LeverageUnsupportedChainError` leaves only the no-swap actions if Blue is available on the chain, and `LeverageCloseEmptyPositionError` has no fallback: check them before their base.

  `ZeroExSettlerPausedError` and `ZeroExSettlerNotOfficialError` are not thrown by the leverage builders; the evm-simulation 0x Settler registry check reports the same conditions as non-blocking `ZERO_EX_SETTLER_UNVERIFIED` entries in `report.warnings` (`reason` `"paused"` or `"notOfficial"`), not as instances of these classes, and lets the simulation proceed.

  Adds `LeverageOraclePriceDeviationError`, a `LeverageLimitError` thrown when a Lever's worst swap price is too far from the market's oracle price, and `LeverageOraclePriceUnavailableError`, thrown when a swapping action has no usable oracle price; check it before its base too, since a smaller action or a new quote fails the same way: a Lever reads the leverage data again once the oracle answers, a Delever or a Close offers only the no-swap exits.

  `LeverageQuoteSlippageMismatchError` refuses a quote fetched with another slippage than the caller's. A Delever quote whose `minBuyAmount` is zero or below its `buyAmount` less the caller's slippage, rounded down to whole parts per million, throws `ZeroExQuoteMinBuyAmountBelowSlippageError`, a `ZeroExQuoteError` that carries `buyAmount`, `minBuyAmount`, `slippage` and `slippageFloor`: fetch a new quote with the caller's slippage.

  A leverage limit or builder check throws the existing `InvalidBigIntInputError` for an input that must be a bigint and is missing or of another type. The leverage requirement helpers are the exception: a missing or unknown operation, and a Lever amount, approval amount or allowance that is not a bigint, throw `InvalidLeverageOperationError`. Also adds `InvalidLeverageOperationError`, thrown for a malformed leverage requirement request. `InvalidLeverageOperationError` reports the rejected string as `value` and the rejected value's type as `valueType`, so `value` is `undefined` for a value that is not a string.

  Adds `ExpiredLeverageDeadlineError`, an `ExpiredDeadlineError` whose message asks the caller to read the leverage data again and rebuild, fetching a new 0x quote only if the action swaps, since a leverage caller cannot choose the deadline. Adds `NonBooleanInputError`, thrown when an input that must be a boolean, such as a leverage reallocation's `fromIdle`, is missing or of another type.

  Adds `ZeroExQuoteDeadlineMismatchError`, a `ZeroExQuoteError` thrown when a 0x quote's Settler permit deadline is not the deadline the leverage action signs, or a `NATIVE_CHECK` or `ATTEST` deadline falls before it: fetch a new quote with `fetchZeroExQuote` and `deadline` set to the action's deadline.

  Adds three `ZeroExQuoteError` subclasses for a 0x Settler route leverage does not take; each asks for a new quote. `ZeroExQuoteSignedOrderActionError` (`action`, `path`) is thrown for a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN_*` action) at the top level or in a `SELECT` candidate. `ZeroExQuoteShortTimeBoundError` (`path`, `word`, `value`, `deadline`) is thrown when an opaque `BASIC` or `BASIC_PUSH` call holds a word that looks like a deadline before the leverage deadline; the SDK cannot tell whether it is one, so a new quote clears it only when its calldata differs: if the same word is refused again, offer a different amount, retry later or exit without a swap. `ZeroExQuoteUnsupportedActionError` (`selector`, `path`) is thrown for an action leverage cannot classify, or one outside the position where it may run. `ZeroExQuoteUndecodableCalldataError` is thrown when a calldata layer does not decode, whichever leverage bundle takes the quote.

- Add the leverage limit helpers `computeLeverLimits`, `computeDeleverLimits` and `computeCloseLimits`, which derive ZeroExLeverageBundlesV1 swap bounds from a 0x quote and the caller's slippage, refuse a slippage above the SDK limit (10% for Lever, Delever and Close, the same `MAX_SLIPPAGE_TOLERANCE` the fetch enforces), and set `maxLtv` and the deadline. They take no reference price. `computeLeverageOracleDeviation` returns a Lever's, Delever's or Close's worst signed price, the market's oracle price and their deviation, WAD-scaled and positive when it costs the user, in exact bigint arithmetic rounded towards the unfavourable side; every limits result carries it as `oracleDeviation`. Without a usable oracle price (missing or zero), the Lever, Delever and Close limits refuse with `LeverageOraclePriceUnavailableError`. `computeLeverLimits` also refuses, with `LeverageOraclePriceDeviationError`, a Lever whose worst swap price (`maxSwapIn` per `minCollateralToBuy`) is more than `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the market's oracle price; exactly 15% is accepted, and a price below the oracle, which favours the user, is never refused. Delever and Close are never refused on it; they only report it, so an app can warn or ask for confirmation at its own thresholds. Delever's `maxLtv` uses the debt accrued to its deadline in one step from the market's stored last update, as Blue accrues it, and its worst fill is checked against that same debt. `computeCloseLimits` takes an exact-output quote that buys the debt plus the interest buffer and requires its floor to cover both. A mid-flow health failure is reported with `check: "health"`. Also adds `validateLeverageInputs`, `computeCloseInterestBuffer`, `leverageDeadline` and the `LEVERAGE_*` constants, `LEVERAGE_MAX_ORACLE_DEVIATION` included.
- Add the leverage reallocation guard: `validateLeverageReallocations` refuses a ZeroExLeverageBundlesV1 Lever's public-allocator reallocations unless each one targets exactly the Lever's market, comes from a vault with an allocator flow into it, and charges at most `LEVERAGE_MAX_REALLOCATION_PENALTY` (1%), and unless together they move no more than the borrow. `computeLeveragePenaltyAssets` returns the `penaltyAssets` the bundle expects, rounded up per reallocation. Also adds two `VaultV2BlueReallocationData` methods: `findVaultV2BlueReallocationOutsideCaps` replays a reallocation plan against the vaults' caps and returns the first leg outside them, or the first market-sourced leg its source market can no longer fund, and `findVaultV2BlueReallocationFittingAssets` returns the first candidate amount at which a leg fits after the earlier legs. `computeVaultV2BlueReallocations`, `getVaultV2BlueReallocations` and the read-only liquidity metrics `getPublicReallocationLiquidity` and `getAvailableLiquidityToUtilization` now check a candidate leg's relative caps at the plan's requested timestamp instead of the target market's last update, so for an explicit timestamp earlier than that update the plans and estimates can move either way: no longer counting vault growth that has not happened yet can refuse a plan with `InsufficientSharedLiquidityError` or shrink a metric, while a timestamp earlier than the vault's own `lastUpdate` no longer caps its total assets at its real assets, so after a loss a plan the SDK used to refuse can pass preflight, then revert once the vault recognizes the loss onchain, and a metric can report more liquidity. Plan at the snapshot's timestamp for any transaction you intend to send; results at the default timestamp are unchanged.
- Add the ZeroExLeverageBundlesV1 requirements. `getLeverageRequirements` resolves the ERC-20 approvals Lever needs and the Morpho Blue authorization that Lever with a borrow, Delever and Close need. `getLeverageRequirementsApproval` computes the approval to the leverage bundle; like the other bundles' approvals, it is unlimited (`maxUint256`, capped per token) for the leverage bundle the SDK ships. A leverage bundle registered with `registerCustomAddresses` falls back to the default rules: `getLeverageRequirements` checks its code before any read and throws `MissingContractCodeError` when it has none, and its approvals, including those from `getRequirementsApproval`, are exactly the pulled amount, with the zero reset approve-once tokens need. `encodeErc20Approval` and `getRequirementsApproval` accept the leverage bundle as a spender. `encodeLeverageAuthorization` encodes the grant, or the revoke with `isAuthorized: false`; the authorization persists after the action. The revoke skips the 0x AllowanceHolder check, so a user can still clear an authorization on a chain dropped from the leverage chain list; a revoke can also name the `operator` to clear, such as a bundle the registry no longer lists or now lists at another address; without one it revokes the registered bundle and throws `LeverageUnsupportedChainError` when none is registered. `getLeverageRequirements` throws `InvalidLeverageOperationError` for an operation other than lever, delever or close, or for a Lever amount that is not a bigint.
- Add shared Midnight position accrual helpers and errors.
- Check Vault V2 Midnight adapter allocators before a market order with `MorphoVaultV2MidnightAdapter` from `@morpho-org/morpho-sdk/unaudited`. The entity takes the chain id, the adapter and the vault the orders allocate for; a malformed or zero `vault` throws `MidnightCalldataEncodingError` or `MidnightAdapterZeroAddressError` with `field: "vault"`. Its `sell` and `buy` build the order with `midnightAdapterSell` or `midnightAdapterBuy`, reject a deadline that is not after `now` with `ExpiredDeadlineError` and one more than an hour after it with `MidnightTakeDeadlineTooFarError`, as the other Midnight takes do, reject a buy whose offers have all expired by `now` with `MidnightTakeableOffersNotFillableError`, and return a lazy handle. Its `getRequirements()` checks the deadline again, reads the latest block number and makes every read at that block: it throws `MissingContractCodeError` when MidnightAdapterBundlesV1 has no code there, reads the adapter's parent vault and throws the new `MidnightAdapterVaultMismatchError` when it is not the entity's vault, then throws the new `MidnightAdapterSenderNotAllocatorError` or `MidnightAdapterBundleNotAllocatorError` when the sender or the bundle is not an allocator of it, or the new `MidnightAdapterNotAllocatorError` when the adapter is not an allocator of it for a buy, or neither an allocator nor a sentinel for a sell that takes offers. Last, once the roles pass, it throws the new `MidnightAdapterInsufficientCreditError` when the adapter's credit on the order's market, read with Midnight's `updatePositionView` and including repaid credit, is below a sell's `target.units` or `target.assets`, or below `target.minSellerAssets` for a sell of all the credit, the new `MidnightAdapterInsufficientParLiquidityError` when a sell without offers needs more than the smaller of that credit and the market's `withdrawable`, which is all the bundle can withdraw at par, and the new `MidnightAdapterInsufficientIdleError` when a buy of exact assets funded from idle assets pays more than the vault's loan-token balance. A malformed `userAddress` throws `MidnightCalldataEncodingError`, and a zero `userAddress` throws `MidnightAdapterZeroAddressError` with `field: "userAddress"`, both before any RPC call. `buildTx()` returns the builder's transaction unchanged. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Add the groundwork for Midnight adapter market orders on MidnightAdapterBundlesV1, which is not audited: an optional `bundles.midnightAdapterBundlesV1` address slot (not registered on any chain until the bundle is deployed) and a new `@morpho-org/morpho-sdk/unaudited` entry point exporting `midnightAdapterBundlesV1Abi`, pinned to morpho-org/bundles `d40a9ade513b9c525f494281004859c202cffed0`. Nothing in `/unaudited` is exported from the root entry point or another subpath, and until the bundle is audited its symbols may change in a minor release.
- Build a Vault V2 Midnight adapter buy with `midnightAdapterBuy` from `@morpho-org/morpho-sdk/unaudited`. Set a minimum of units bought for an assets target, or a maximum payment for a units target, and choose where the vault finds the assets: its idle balance, repaid credit on a Midnight market of the same adapter, or a deallocation from another adapter of the vault. The new `MidnightAdapterSelfFundingError`, `MidnightAdapterFundingLoanTokenMismatchError` and `MidnightAdapterSameMarketFundingError` reject funding that would route elsewhere, revert, or withdraw from the order's own market, and `MidnightAdapterZeroAddressError` now reports `funding.adapter` too. Pass the `vault` the order buys for, which `toSimulationLimits` hands to evm-simulation. An unknown `target.type` or `funding.type` throws `MidnightAdapterInvalidVariantError`, a non-bigint amount throws `InvalidBigIntInputError`, and every fill must take a positive number of units. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Build a Vault V2 Midnight adapter sell with `midnightAdapterSell` from `@morpho-org/morpho-sdk/unaudited`. Set a minimum payout for a units target (including all adapter credit), or a maximum credit spend for an assets target. Pass the `vault` the order sells for; it is not encoded, but `toSimulationLimits` hands it to evm-simulation, and a zero vault throws `MidnightAdapterZeroAddressError`. Every fill must take a positive number of units (an empty offer list still sells at par), every amount must be a bigint (`InvalidBigIntInputError`), and an unknown `target.type` throws `MidnightAdapterInvalidVariantError`. The underlying MidnightAdapterBundlesV1 contract has not been audited.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add the ZeroExLeverageBundlesV1 groundwork for Morpho Blue leverage: the `zeroExLeverageBundlesV1Abi`, pinned 0x AllowanceHolder `exec`, Settler `execute` and Settler registry `ownerOf`/`prev` ABI fragments, an optional `bundles.zeroExLeverageBundlesV1` address slot (not registered on any chain yet), the 0x AllowanceHolder and Settler registry constants, and `isZeroExLeverageChain` (exported by Morpho SDK as `isBlueZeroExLeverageChain` from its `addresses` entry and under its raw name from `blue/addresses`), which allows leverage only on chains with a registered bundle where AllowanceHolder sits at its Cancun address. `isShippedZeroExLeverageBundle(chainId, address)` tells whether an address is the ZeroExLeverageBundlesV1 morpho-ts ships for a chain, as opposed to one registered with `registerCustomAddresses`; `shippedAddressesRegistry` is the frozen registry as shipped, before any custom registration.

  Blue SDK re-exports the new 0x constants and `isZeroExLeverageChain` from morpho-ts, so its morpho-ts peer now requires `^4.6.0-next.2`: `4.6.0-next.1`, already on `next`, does not export them, so the next prerelease is the first that does.

- Add 0x quote fetching and swap validation for Morpho Blue leverage. `fetchZeroExQuote` requests the 0x allowance-holder quote a Lever, Delever or Close swap needs: the leverage bundle as taker, exact output for Lever and Close, exact input for Delever, with the caller's API key and slippage.

  `validateZeroExQuote` checks the quote against the action, and refuses a route only for the decoding, signed-order, time-bound and permit-deadline rules described below: the quote matches the action's chain, tokens, quote mode, taker and txOrigin; its calldata goes to AllowanceHolder with no native value; when it decodes as AllowanceHolder `exec`, that call has the same Settler as operator and target, the sell token, and an amount within the action's cap and equal to the quote's sell amount (`ZeroExQuoteSellAmountMismatchError` otherwise); and when its data decodes as Settler `execute`, that call's slippage must pay the leverage bundle in the buy token with a minimum output of at least the quote's floor (`ZeroExQuoteMinAmountOutMismatchError` otherwise).

  For every leverage bundle, the shipped one included, decoding is strict: a layer that does not decode throws `ZeroExQuoteUndecodableCalldataError`, so the returned Settler, swap input and Settler minimum output are always set. A Settler call that decodes as `executeWithPermit` or `executeMetaTxn` is refused with `ZeroExQuoteMalformedCalldataError`.

  An all-zero slippage, which 0x sends for some single-pool routes, is accepted: the leverage bundle's own output check then binds the swap. Both functions take an optional `txOrigin`, the sender of the outer onchain transaction when it is not the user, such as a Safe's executing owner or an ERC-4337 bundler; it defaults to the user and changes nothing else, and a `txOrigin` that is not an address throws `ZeroExInvalidTxOriginError` before any request.

  It does not check that the Settler is 0x's official one or unpaused; the bundle's own `spent <= maxIn` and `received >= minOut` checks bound what the swap can lose. Also adds `getZeroExSwapRoute`, the quote types, and three exports from `@morpho-org/morpho-sdk/abis`: `zeroExSettlerOtherEntryPointsAbi`, the pinned `executeWithPermit` and `executeMetaTxn` fragments whose calldata `validateZeroExQuote` refuses, `zeroExSettlerSelectAbi`, the pinned Settler `SELECT` action it decodes, and `zeroExSettlerBasicAbi`, the pinned `BASIC` and `BASIC_PUSH` actions whose data it scans for short time bounds.

  Leverage keeps short-lived quotes out: `fetchZeroExQuote` always asks 0x to exclude `ZERO_EX_LEVERAGE_EXCLUDED_SOURCES` (`0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2`): the four sources 0x confirmed short-lived; Kipseli, whose recorded quotes carry a time bound in their calldata; and Metric*V2, an oracle-fed venue whose replayed Base quote reverts with `FeedStalled()` from ten seconds after the quote, with no time bound in its calldata. `validateZeroExQuote` then walks every decoded Settler action and every `SELECT` candidate down to three levels: a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN*\*`action) throws`ZeroExQuoteSignedOrderActionError`, an opaque `BASIC`or`BASIC_PUSH`call with a word that looks like a time bound before the deadline throws`ZeroExQuoteShortTimeBoundError`, and an action it does not know, or a permit, `NATIVE_CHECK`or`ATTEST`action out of place, throws`ZeroExQuoteUnsupportedActionError`. A `SELECT`that does not decode, or one nested more than three levels deep, is refused with`ZeroExQuoteMalformedCalldataError`. A venue whose validity depends on an offchain keeper or oracle feed, with no time bound in the calldata, passes validation and is kept out only by the excluded sources.

  Both functions take a required `deadline`, the deadline the leverage action signs, in seconds: the leverage data's block timestamp plus one hour. `fetchZeroExQuote` sends it to 0x, which writes it as the deadline of the permit its Settler pulls the sell token with instead of its default of five minutes after the quote block. `validateZeroExQuote` accepts a permit action (`TRANSFER_FROM` and the `*_VIP` actions) only as the first top-level action with that deadline, and refuses another permit deadline with `ZeroExQuoteDeadlineMismatchError`; a top-level `NATIVE_CHECK` or `ATTEST` must carry a deadline at least the action's. 0x does not document the parameter: if it stops honoring it, the quote is refused this way rather than expiring before the bundle's own deadline.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.8.0-next.0
  - @morpho-org/midnight-sdk@2.11.0-next.2
  - @morpho-org/blue-sdk@8.6.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.3

## 10.6.0-next.1

### Minor Changes

- `blueDelever` and `client.morpho.blue(...).delever` accept an exact-output 0x quote, so a Delever can be sized by the debt to repay instead of the collateral to sell. Fetch it with the new `fetchZeroExQuote` kind `deleverExactOutput`, whose `amount` is the loan assets to repay (the quote's `buyAmount`); it uses the same token pair and mode as `closeKeepCollateral`. With an exact-output quote, `minRepayAssets` is the quote's `buyAmount` and `maxCollateralToSell` its `maxSellAmount` as is, which already carries the slippage, as for Lever and Close; the quote must have been fetched with the caller's slippage (`LeverageQuoteSlippageMismatchError`). The bundle call, the worst fill, the health and `maxLtv` checks and every refusal are those of an exact-input Delever, and an exact-output swap between the native and wrapped-native token is refused with `ZeroExExactOutputUnsupportedError`. `BlueDeleverAction` args gain `swapMode`, the quote's mode. Kind `delever` and exact-input Delevers are unchanged.

## 10.6.0-next.0

### Minor Changes

- Add Morpho Blue leverage: `client.morpho.blue(...).lever(...)` and the pure `blueLever` builder encode a ZeroExLeverageBundlesV1 Lever from the one-block leverage data, an exact-output 0x quote and the caller's slippage. Every bound is computed by the SDK: the swap cap is the quote's `maxSellAmount` and the borrow follows from it, `maxLtv` at the LLTV minus the 0.5% buffer, the deadline one hour after the data block, and `penaltyAssets` from public-allocator reallocations the SDK plans itself, capped at a 1% penalty rate. The build refuses with typed errors when the quote was fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`), when the full borrow fails Blue's health check or `maxLtv`, when the quote's worst price is more than 15% above the market's oracle price (`LeverageOraclePriceDeviationError`), when a reallocation fails the leverage guard, when a plan trimmed to the borrow breaks a vault cap and no larger amount up to the planner's fits (`LeverageReallocationOutsideCapsError`), when the market's liquidity plus the reallocations cannot fund the borrow (`LeverageInsufficientLiquidityError`; on the entity path, `InsufficientSharedLiquidityError` from the allocator planner when no plan can fund the unpadded borrow, which is not a `LeverageLimitError`), or when the quote's calldata does not match. Inputs that are not bigints throw `InvalidBigIntInputError`. The entity's `lever` takes an optional `now`, stamps it as the `timestamp` metadata, and throws `ExpiredDeadlineError` at creation, and again in `getRequirements()`, when the leverage data is more than one hour old; `getRequirements()` checks the deadline against that `now` plus the device time elapsed since the handle was built, or against the device clock when no `now` was supplied. The handle's `getRequirements()` returns approvals for short allowances and the authorization grant, which persists after the Lever. For the ZeroExLeverageBundlesV1 that morpho-ts ships, the approvals are unlimited (capped per token) and persist after the Lever; for a bundle registered with `registerCustomAddresses`, each approval is exactly the pulled amount, which the Lever spends. It first checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Adds the `BlueLeverAction` and `LeverageActionOutput` types. `action.args` carries `oracleDeviation` (`LeverageActionOracleDeviation`, the same shape as Delever and Close), with status `"measured"` and the worst price, the oracle price and their deviation (at most 15%). Leverage data without a usable oracle price refuses with `LeverageOraclePriceUnavailableError`. Fetch the Lever's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Lever signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add `close` to the Morpho Blue entity and the pure `blueClose` builder for ZeroExLeverageBundlesV1 Close. It keeps the unsold collateral: an exact-output 0x quote of kind `closeKeepCollateral` buys the debt plus an interest buffer, and the collateral it may sell is capped at the position's collateral. A position with collateral but no debt throws `LeverageCloseWithoutDebtError`, which names `market.withdrawCollateral` (`blueWithdrawCollateral`) as the way out, and a position with neither debt nor collateral throws `LeverageCloseEmptyPositionError`. Bounds come from the quote and the slippage only; the build refuses a quote fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`) or one whose buy amount is not exactly the debt accrued to the data block plus the interest buffer, both from the same leverage data (`LeverageCloseFloorBelowDebtPlusBufferError` below it, `LeverageCloseBuyAboveDebtError` above it, which names the expected amount; a refreshed leverageData can also cause it, so fetch a new quote for the current leverage data), and validates the quote's calldata. The entity's `close` takes an optional `now` and throws `ExpiredDeadlineError` at creation, and again in `getRequirements()`, when the leverage data is more than one hour old. `getRequirements()` returns the bundle's Morpho authorization when missing; it persists after the Close. It first checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Refused Closes name the no-swap exits: `repay` or `supplyCollateral` to reduce risk, `repayWithdrawCollateral` to leave the position. Also adds the `BlueCloseAction`, `BlueCloseMode` and `BlueCloseData` types. `action.args` carries `oracleDeviation`, with status `"measured"` and the worst price, the oracle price and their deviation (`computeLeverageOracleDeviation`, positive when it costs the user). A Close with debt whose leverage data has no usable oracle price refuses with `LeverageOraclePriceUnavailableError`, pointing to the no-swap exits. Fetch a Close's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Close signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add `getLeverageData` to the Morpho Blue entity. It reads, at one block, the onchain inputs a ZeroExLeverageBundlesV1 action is checked against: the market with its oracle price and the user's position as Blue stores them (accrue a copy for current debt or LTV; the leverage builders take them unchanged and accrue once: Lever and Close to the data block, Delever to the deadline), the IRM borrow rate, and Vault V2 public-allocator flows and penalties, and returns the block number and timestamp with them. When the oracle cannot be read the leverage data has no oracle price instead of throwing, so a Close without debt can still build; Lever, Delever and a Close with debt refuse such leverage data. It throws `LeverageUnsupportedChainError` when the chain has no registered bundle or AllowanceHolder has no code at its Cancun address. Exports the `BlueLeverageData` type.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Realign the leverage actions to ZeroExLeverageBundlesV1 at morpho-org/bundles `3bf5314`. `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` and takes a trailing `wrappedNative`, its output bound is the floor `minCollateralToBuy`, Delever caps the collateral it sells with `maxCollateralToSell`, and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The action metadata fields `collateralToBuy` and `collateralToSell` become `minCollateralToBuy` and `maxCollateralToSell`.

  `lever` and `blueLever` take an optional `nativeAmount`: it is sent as the transaction `value`, which the bundle wraps into the chain's wNative for the user before pulling the deposits. It is refused unless the market's collateral or loan token is wNative and the amount is at most that token's pull (`NativeAmountOnNonWNativeAssetError`, `InputExceedsMaxError`, `ChainWNativeMissingError`); `getRequirements()` still approves the whole wNative pull. Without it the Lever sends no value and `wrappedNative` is the zero address.

  `close` and `blueClose` now refuse a position with collateral and no debt with `LeverageCloseWithoutDebtError` before signing, since the bundle runs the 0x swap even without debt and AllowanceHolder reverts on its empty calldata; withdraw such collateral with `market.withdrawCollateral`. `LeverageActionOracleDeviation` loses its `"noSwap"` status, and a Close's `settler` is no longer nullable.

  `@morpho-org/morpho-test/leverage` exports `etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`, `zeroExLeverageBundlesV1Bytecode` and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`, so fork tests deploy the same bundle build on a Base fork.

- Add Delever (pay back with collateral) through ZeroExLeverageBundlesV1: the pure `blueDelever` builder, which takes `{ market: { chainId, marketParams }, args, metadata }` like `blueLever`, and the `delever` method on `client.morpho.blue(...)`, plus the `BlueDeleverAction` type. The build withdraws the quote's collateral and lets the swap sell at most that amount (any unsold collateral is supplied back to the position), repays at least the quote's output minus slippage, repays the remaining debt with any output above that and sends what is left above the debt to the user's wallet, and signs as `maxLtv` the position's LTV with its debt accrued to the deadline, so a position past the LLTV buffer can still delever. It refuses with a typed error instead of building when the leverage data was read on another chain (`ChainIdMismatchError`) or for another market (`MarketIdMismatchError`), the quote was fetched with another slippage than the caller's (`LeverageQuoteSlippageMismatchError`), the quote's `minBuyAmount` is zero or below its `buyAmount` less the caller's slippage rounded down to whole parts per million (`ZeroExQuoteMinBuyAmountBelowSlippageError`), the repay exceeds the debt, the worst fill would raise the LTV, or the quote calldata does not match. `action.args` carries `oracleDeviation`, with status `"measured"` and the worst price, the oracle price and their deviation (`computeLeverageOracleDeviation`, positive when it costs the user), which the Delever reports but never refuses, so an app can warn or ask for confirmation. Leverage data without a usable oracle price refuses with `LeverageOraclePriceUnavailableError`, pointing to the no-swap exits. Its `getRequirements()` checks that Morpho Blue holds code (`MissingContractCodeError`), and checks the leverage bundle's code only when it was registered with `registerCustomAddresses` rather than shipped. Fetch the Delever's 0x quote with `deadline: leverageDeadline(leverageData)`, the deadline the Delever signs: a quote whose Settler permit carries another deadline throws `ZeroExQuoteDeadlineMismatchError`.
- Add the leverage error classes: the `ZeroExQuoteError`, `LeverageLimitError` and `LeverageReallocationError` bases, which tell a caller whether to fetch a new 0x quote, offer a smaller action or a no-swap exit, or change the reallocations, and a named subclass for each refusal. A new quote clears none of `ZeroExExactOutputUnsupportedError`, `ZeroExQuoteNoLiquidityError` (offer a smaller amount or a no-swap exit), `ZeroExUnknownSwapKindError` and `ZeroExInvalidTxOriginError`, nor a `ZeroExQuoteRequestError` with a 4xx status other than 429, `LeverageSlippageAboveLimitError` needs the slippage lowered to `error.max` or less before building again, with a new quote only if the action swaps, `LeverageUnsupportedChainError` leaves only the no-swap actions if Blue is available on the chain, and `LeverageCloseEmptyPositionError` has no fallback: check them before their base.

  `ZeroExSettlerPausedError` and `ZeroExSettlerNotOfficialError` are not thrown by the leverage builders; the evm-simulation 0x Settler registry check reports the same conditions as non-blocking `ZERO_EX_SETTLER_UNVERIFIED` entries in `report.warnings` (`reason` `"paused"` or `"notOfficial"`), not as instances of these classes, and lets the simulation proceed.

  Adds `LeverageOraclePriceDeviationError`, a `LeverageLimitError` thrown when a Lever's worst swap price is too far from the market's oracle price, and `LeverageOraclePriceUnavailableError`, thrown when a swapping action has no usable oracle price; check it before its base too, since a smaller action or a new quote fails the same way: a Lever reads the leverage data again once the oracle answers, a Delever or a Close offers only the no-swap exits.

  `LeverageQuoteSlippageMismatchError` refuses a quote fetched with another slippage than the caller's. A Delever quote whose `minBuyAmount` is zero or below its `buyAmount` less the caller's slippage, rounded down to whole parts per million, throws `ZeroExQuoteMinBuyAmountBelowSlippageError`, a `ZeroExQuoteError` that carries `buyAmount`, `minBuyAmount`, `slippage` and `slippageFloor`: fetch a new quote with the caller's slippage.

  A leverage limit or builder check throws the existing `InvalidBigIntInputError` for an input that must be a bigint and is missing or of another type. The leverage requirement helpers are the exception: a missing or unknown operation, and a Lever amount, approval amount or allowance that is not a bigint, throw `InvalidLeverageOperationError`. Also adds `InvalidLeverageOperationError`, thrown for a malformed leverage requirement request. `InvalidLeverageOperationError` reports the rejected string as `value` and the rejected value's type as `valueType`, so `value` is `undefined` for a value that is not a string.

  Adds `ExpiredLeverageDeadlineError`, an `ExpiredDeadlineError` whose message asks the caller to read the leverage data again and rebuild, fetching a new 0x quote only if the action swaps, since a leverage caller cannot choose the deadline. Adds `NonBooleanInputError`, thrown when an input that must be a boolean, such as a leverage reallocation's `fromIdle`, is missing or of another type.

  Adds `ZeroExQuoteDeadlineMismatchError`, a `ZeroExQuoteError` thrown when a 0x quote's Settler permit deadline is not the deadline the leverage action signs, or a `NATIVE_CHECK` or `ATTEST` deadline falls before it: fetch a new quote with `fetchZeroExQuote` and `deadline` set to the action's deadline.

  Adds three `ZeroExQuoteError` subclasses for a 0x Settler route leverage does not take; each asks for a new quote. `ZeroExQuoteSignedOrderActionError` (`action`, `path`) is thrown for a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN_*` action) at the top level or in a `SELECT` candidate. `ZeroExQuoteShortTimeBoundError` (`path`, `word`, `value`, `deadline`) is thrown when an opaque `BASIC` or `BASIC_PUSH` call holds a word that looks like a deadline before the leverage deadline; the SDK cannot tell whether it is one, so a new quote clears it only when its calldata differs: if the same word is refused again, offer a different amount, retry later or exit without a swap. `ZeroExQuoteUnsupportedActionError` (`selector`, `path`) is thrown for an action leverage cannot classify, or one outside the position where it may run. `ZeroExQuoteUndecodableCalldataError` is thrown when a calldata layer does not decode, whichever leverage bundle takes the quote.

- Add the leverage limit helpers `computeLeverLimits`, `computeDeleverLimits` and `computeCloseLimits`, which derive ZeroExLeverageBundlesV1 swap bounds from a 0x quote and the caller's slippage, refuse a slippage above the SDK limit (10% for Lever, Delever and Close, the same `MAX_SLIPPAGE_TOLERANCE` the fetch enforces), and set `maxLtv` and the deadline. They take no reference price. `computeLeverageOracleDeviation` returns a Lever's, Delever's or Close's worst signed price, the market's oracle price and their deviation, WAD-scaled and positive when it costs the user, in exact bigint arithmetic rounded towards the unfavourable side; every limits result carries it as `oracleDeviation`. Without a usable oracle price (missing or zero), the Lever, Delever and Close limits refuse with `LeverageOraclePriceUnavailableError`. `computeLeverLimits` also refuses, with `LeverageOraclePriceDeviationError`, a Lever whose worst swap price (`maxSwapIn` per `minCollateralToBuy`) is more than `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the market's oracle price; exactly 15% is accepted, and a price below the oracle, which favours the user, is never refused. Delever and Close are never refused on it; they only report it, so an app can warn or ask for confirmation at its own thresholds. Delever's `maxLtv` uses the debt accrued to its deadline in one step from the market's stored last update, as Blue accrues it, and its worst fill is checked against that same debt. `computeCloseLimits` takes an exact-output quote that buys the debt plus the interest buffer and requires its floor to cover both. A mid-flow health failure is reported with `check: "health"`. Also adds `validateLeverageInputs`, `computeCloseInterestBuffer`, `leverageDeadline` and the `LEVERAGE_*` constants, `LEVERAGE_MAX_ORACLE_DEVIATION` included.
- Add the leverage reallocation guard: `validateLeverageReallocations` refuses a ZeroExLeverageBundlesV1 Lever's public-allocator reallocations unless each one targets exactly the Lever's market, comes from a vault with an allocator flow into it, and charges at most `LEVERAGE_MAX_REALLOCATION_PENALTY` (1%), and unless together they move no more than the borrow. `computeLeveragePenaltyAssets` returns the `penaltyAssets` the bundle expects, rounded up per reallocation. Also adds two `VaultV2BlueReallocationData` methods: `findVaultV2BlueReallocationOutsideCaps` replays a reallocation plan against the vaults' caps and returns the first leg outside them, or the first market-sourced leg its source market can no longer fund, and `findVaultV2BlueReallocationFittingAssets` returns the first candidate amount at which a leg fits after the earlier legs. `computeVaultV2BlueReallocations`, `getVaultV2BlueReallocations` and the read-only liquidity metrics `getPublicReallocationLiquidity` and `getAvailableLiquidityToUtilization` now check a candidate leg's relative caps at the plan's requested timestamp instead of the target market's last update, so for an explicit timestamp earlier than that update the plans and estimates can move either way: no longer counting vault growth that has not happened yet can refuse a plan with `InsufficientSharedLiquidityError` or shrink a metric, while a timestamp earlier than the vault's own `lastUpdate` no longer caps its total assets at its real assets, so after a loss a plan the SDK used to refuse can pass preflight, then revert once the vault recognizes the loss onchain, and a metric can report more liquidity. Plan at the snapshot's timestamp for any transaction you intend to send; results at the default timestamp are unchanged.
- Add the ZeroExLeverageBundlesV1 requirements. `getLeverageRequirements` resolves the ERC-20 approvals Lever needs and the Morpho Blue authorization that Lever with a borrow, Delever and Close need. `getLeverageRequirementsApproval` computes the approval to the leverage bundle; like the other bundles' approvals, it is unlimited (`maxUint256`, capped per token) for the leverage bundle the SDK ships. A leverage bundle registered with `registerCustomAddresses` falls back to the default rules: `getLeverageRequirements` checks its code before any read and throws `MissingContractCodeError` when it has none, and its approvals, including those from `getRequirementsApproval`, are exactly the pulled amount, with the zero reset approve-once tokens need. `encodeErc20Approval` and `getRequirementsApproval` accept the leverage bundle as a spender. `encodeLeverageAuthorization` encodes the grant, or the revoke with `isAuthorized: false`; the authorization persists after the action. The revoke skips the 0x AllowanceHolder check, so a user can still clear an authorization on a chain dropped from the leverage chain list; a revoke can also name the `operator` to clear, such as a bundle the registry no longer lists or now lists at another address; without one it revokes the registered bundle and throws `LeverageUnsupportedChainError` when none is registered. `getLeverageRequirements` throws `InvalidLeverageOperationError` for an operation other than lever, delever or close, or for a Lever amount that is not a bigint.
- Add shared Midnight position accrual helpers and errors.
- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add the ZeroExLeverageBundlesV1 groundwork for Morpho Blue leverage: the `zeroExLeverageBundlesV1Abi`, pinned 0x AllowanceHolder `exec`, Settler `execute` and Settler registry `ownerOf`/`prev` ABI fragments, an optional `bundles.zeroExLeverageBundlesV1` address slot (not registered on any chain yet), the 0x AllowanceHolder and Settler registry constants, and `isZeroExLeverageChain` (exported by Morpho SDK as `isBlueZeroExLeverageChain` from its `addresses` entry and under its raw name from `blue/addresses`), which allows leverage only on chains with a registered bundle where AllowanceHolder sits at its Cancun address. `isShippedZeroExLeverageBundle(chainId, address)` tells whether an address is the ZeroExLeverageBundlesV1 morpho-ts ships for a chain, as opposed to one registered with `registerCustomAddresses`; `shippedAddressesRegistry` is the frozen registry as shipped, before any custom registration.

  Blue SDK re-exports the new 0x constants and `isZeroExLeverageChain` from morpho-ts, so its morpho-ts peer now requires `^4.6.0-next.2`: `4.6.0-next.1`, already on `next`, does not export them, so the next prerelease is the first that does.

- Add 0x quote fetching and swap validation for Morpho Blue leverage. `fetchZeroExQuote` requests the 0x allowance-holder quote a Lever, Delever or Close swap needs: the leverage bundle as taker, exact output for Lever and Close, exact input for Delever, with the caller's API key and slippage.

  `validateZeroExQuote` checks the quote against the action, and refuses a route only for the decoding, signed-order, time-bound and permit-deadline rules described below: the quote matches the action's chain, tokens, quote mode, taker and txOrigin; its calldata goes to AllowanceHolder with no native value; when it decodes as AllowanceHolder `exec`, that call has the same Settler as operator and target, the sell token, and an amount within the action's cap and equal to the quote's sell amount (`ZeroExQuoteSellAmountMismatchError` otherwise); and when its data decodes as Settler `execute`, that call's slippage must pay the leverage bundle in the buy token with a minimum output of at least the quote's floor (`ZeroExQuoteMinAmountOutMismatchError` otherwise).

  For every leverage bundle, the shipped one included, decoding is strict: a layer that does not decode throws `ZeroExQuoteUndecodableCalldataError`, so the returned Settler, swap input and Settler minimum output are always set. A Settler call that decodes as `executeWithPermit` or `executeMetaTxn` is refused with `ZeroExQuoteMalformedCalldataError`.

  An all-zero slippage, which 0x sends for some single-pool routes, is accepted: the leverage bundle's own output check then binds the swap. Both functions take an optional `txOrigin`, the sender of the outer onchain transaction when it is not the user, such as a Safe's executing owner or an ERC-4337 bundler; it defaults to the user and changes nothing else, and a `txOrigin` that is not an address throws `ZeroExInvalidTxOriginError` before any request.

  It does not check that the Settler is 0x's official one or unpaused; the bundle's own `spent <= maxIn` and `received >= minOut` checks bound what the swap can lose. Also adds `getZeroExSwapRoute`, the quote types, and three exports from `@morpho-org/morpho-sdk/abis`: `zeroExSettlerOtherEntryPointsAbi`, the pinned `executeWithPermit` and `executeMetaTxn` fragments whose calldata `validateZeroExQuote` refuses, `zeroExSettlerSelectAbi`, the pinned Settler `SELECT` action it decodes, and `zeroExSettlerBasicAbi`, the pinned `BASIC` and `BASIC_PUSH` actions whose data it scans for short time bounds.

  Leverage keeps short-lived quotes out: `fetchZeroExQuote` always asks 0x to exclude `ZERO_EX_LEVERAGE_EXCLUDED_SOURCES` (`0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2`): the four sources 0x confirmed short-lived; Kipseli, whose recorded quotes carry a time bound in their calldata; and Metric*V2, an oracle-fed venue whose replayed Base quote reverts with `FeedStalled()` from ten seconds after the quote, with no time bound in its calldata. `validateZeroExQuote` then walks every decoded Settler action and every `SELECT` candidate down to three levels: a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN*\*`action) throws`ZeroExQuoteSignedOrderActionError`, an opaque `BASIC`or`BASIC_PUSH`call with a word that looks like a time bound before the deadline throws`ZeroExQuoteShortTimeBoundError`, and an action it does not know, or a permit, `NATIVE_CHECK`or`ATTEST`action out of place, throws`ZeroExQuoteUnsupportedActionError`. A `SELECT`that does not decode, or one nested more than three levels deep, is refused with`ZeroExQuoteMalformedCalldataError`. A venue whose validity depends on an offchain keeper or oracle feed, with no time bound in the calldata, passes validation and is kept out only by the excluded sources.

  Both functions take a required `deadline`, the deadline the leverage action signs, in seconds: the leverage data's block timestamp plus one hour. `fetchZeroExQuote` sends it to 0x, which writes it as the deadline of the permit its Settler pulls the sell token with instead of its default of five minutes after the quote block. `validateZeroExQuote` accepts a permit action (`TRANSFER_FROM` and the `*_VIP` actions) only as the first top-level action with that deadline, and refuses another permit deadline with `ZeroExQuoteDeadlineMismatchError`; a top-level `NATIVE_CHECK` or `ATTEST` must carry a deadline at least the action's. 0x does not document the parameter: if it stops honoring it, the quote is refused this way rather than expiring before the bundle's own deadline.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.7.0-next.1
  - @morpho-org/midnight-sdk@2.11.0-next.1
  - @morpho-org/blue-sdk@8.5.0-next.2
  - @morpho-org/morpho-ts@4.6.0-next.2

## 10.5.1

### Patch Changes

- Fix Vault V2 snapshots failing when a MorphoVaultV1Adapter wraps a factory-registered Vault V2.
  The adapter exposes its onchain asset value at the read block as `underlyingVaultV2Assets`.
  This value is not projected to future blocks and does not establish liquidity or validate the nested vault's deposit safety. Parents whose liquidity adapter wraps a Vault V2 report zero deposit capacity and withdrawals limited to the parent's idle assets.
  For these adapters, read `underlyingVaultV2Assets` instead of `accrualVaultV1`, which throws `VaultV2Errors.UnderlyingVaultIsVaultV2`.
  The `@morpho-org/blue-sdk` peer range for `@morpho-org/blue-sdk-viem` is now `^8.5.0` (minimum 8.5.0), which supports the adapter constructor that accepts this snapshot. Projects that must stay on an older `@morpho-org/blue-sdk` should pin `@morpho-org/blue-sdk-viem@~7.6`.
- Updated dependencies
  - @morpho-org/blue-sdk@8.5.0
  - @morpho-org/blue-sdk-viem@7.7.0

## 10.5.0

### Minor Changes

- Blue withdrawal plans snapshot reallocations before validation and no longer replace cached market parameters while building. The stored source market type now exposes the five ABI tuple fields; derive the market ID from that tuple if needed. Collateral withdrawal plans honor getter-backed options, and combined repay-and-withdraw plans validate the same position they quote.
- Midnight `takeBorrow` and `supplyCollateralTakeBorrow`, and the experimental `prepareMidnightTakeBorrow` and `prepareMidnightSupplyCollateralTakeBorrow`, now throw `MidnightBorrowTooCloseToMaturityError` when a borrow prepared at or before maturity has a deadline less than two hours before the market's maturity. Debt still open at maturity becomes liquidatable, so these borrows could be liquidated soon after they execute. The check applies even when the position's credit covers the target, because these sells are not reduce-only; use `takeWithdraw` to sell credit only inside that window, and `supplyCollateral` separately if needed. The two-hour window is exported as `MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY`.
- TransactionPlan now appends `calldataOrigin` only to the action transaction. ERC-20 approval, Morpho authorization and Midnight authorization steps build without it, matching the entity path. Integrators that relied on the origin suffix on approval or authorization calldata will no longer see it there. Plans saved with a `calldataOrigin` before this release rebuild with the same operation calldata and untagged approval and authorization calldata; the stored format version is unchanged.

### Patch Changes

- Correct SDK JSDoc that describes outdated parameter names and withdrawal limits. Runtime behavior is unchanged.
- The standalone Midnight taker builders (`midnightTakeLend`, `midnightTakeBorrow`, `midnightTakeWithdraw`, `midnightTakeRepayWithdrawCollateral` and `midnightSupplyCollateralTakeBorrow`) now read the top-level `market`, `target` and `takeableOffers` fields once and validate and encode those same objects, and read `metadata` directly. A params object that exposes these fields as getters, such as a class instance, no longer throws a `TypeError` or silently drops `metadata`. Entity take methods already passed plain objects and are unchanged.
- Every Blue and Vault TransactionPlan now writes its header as `version`,
  `chainId`, `account`, `expiresAt`, and Blue repay and repay-withdraw-collateral
  plans omit `calldataOrigin` when none was given instead of carrying it as
  `undefined`. Serialized plans from the 8 account-first preparers change key
  order; parsing, built transactions and signatures are unchanged. Plans parsed
  from storage keep the key order they were saved with.
- Updated dependencies
  - @morpho-org/blue-sdk@8.4.2

## 10.5.0-next.0

### Minor Changes

- Blue withdrawal plans snapshot reallocations before validation and no longer replace cached market parameters while building. The stored source market type now exposes the five ABI tuple fields; derive the market ID from that tuple if needed. Collateral withdrawal plans honor getter-backed options, and combined repay-and-withdraw plans validate the same position they quote.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add shared Midnight position accrual helpers and errors.
- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- TransactionPlan now appends `calldataOrigin` only to the action transaction. ERC-20 approval, Morpho authorization and Midnight authorization steps build without it, matching the entity path. Integrators that relied on the origin suffix on approval or authorization calldata will no longer see it there. Plans saved with a `calldataOrigin` before this release rebuild with the same operation calldata and untagged approval and authorization calldata; the stored format version is unchanged.
- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- Correct SDK JSDoc that describes outdated parameter names and withdrawal limits. Runtime behavior is unchanged.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Every Blue and Vault TransactionPlan now writes its header as `version`,
  `chainId`, `account`, `expiresAt`, and Blue repay and repay-withdraw-collateral
  plans omit `calldataOrigin` when none was given instead of carrying it as
  `undefined`. Serialized plans from the 8 account-first preparers change key
  order; parsing, built transactions and signatures are unchanged. Plans parsed
  from storage keep the key order they were saved with.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.7.0-next.0
  - @morpho-org/midnight-sdk@2.11.0-next.0
  - @morpho-org/blue-sdk@8.5.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.1

## 10.4.0

### Minor Changes

- Add experimental `prepareMidnightCancelOffers` to prepare a serializable plan that cancels Midnight offer groups through a direct Midnight call, with no authorization or signature request.
- Add the experimental `prepareMidnightMakeBorrow` API for publishing PriceRatifierV1 or RateRatifierV1 borrow offers without adding collateral. Save and restore the resulting TransactionPlan to build the publication offline without a root signature.

  The bundle deadline defaults to two hours after preparation or one second before the earliest offer expiry, whichever comes first. Explicit deadlines must also precede every offer expiry.

  Preparation rejects a malformed cancellation (a group that is not bytes32 hex, a repeated group, a `maxConsumed` outside uint128, or a group in the new tree) before any RPC or API call. Entity outputs and errors are unchanged.

- Add experimental `prepareMidnightMakeLend` to publish resting Midnight lend offers
  from a serializable TransactionPlan. The plan checks loan-token allowance to Midnight
  core for the offered and reserved assets and publishes without moving the maker's funds.
  Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightMakeRepay` to publish resting reduce-only buy
  offers from a serializable TransactionPlan. The maker needs existing Midnight
  debt and loan-token allowance to Midnight core for later fills. Publication does
  not repay debt or move tokens. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightMakeWithdraw` to publish resting reduce-only sell
  offers from a serializable TransactionPlan. The maker needs existing Midnight
  credit, but publication does not reduce that credit or move loan tokens.
  Entity outputs and errors are unchanged.
- Add experimental Midnight redemption transaction plans. Prepare a direct redemption from an accrued position snapshot, then serialize and rebuild the transaction without RPC. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightRepayWithdrawCollateral` for direct Midnight repayment and optional collateral withdrawal, including wrapped-native funding. Restore and build a saved plan offline with token approval and standalone bundle authorization only when needed. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightSupplyBlueMakeLend` plans to supply Blue liquidity to a maker's callback and publish resting Midnight lend offers atomically. The plan runs the entity `supplyBlueMakeLend` checks through its own plan-side constructor, rejects callback, loan-token and native funding errors and deadlines already past at `now` before any RPC read or mempool API call, checks the deadline again against the pinned block's timestamp after reading that block and before the mempool API call, and reads the Blue market for the parking-share preview at the block of the offer-state reads. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightSupplyCollateralBatch` plans that supply several collaterals atomically to a Midnight market in one Midnight core multicall, adding, for each collateral token whose allowance is below its total, the approval steps that token requires (usually one unlimited approval, possibly a reset to zero first or a capped amount). Run every returned step in order. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightSupplyCollateralMakeBorrow` to supply collateral
  and publish Midnight borrow offers atomically without filling them. It applies the
  entity `supplyCollateralMakeBorrow` checks through its own plan-side constructor, and
  rejects market, collateral and native funding errors before any RPC read or mempool
  API call. The saved TransactionPlan includes any necessary token approvals and bundle
  authorization; it can be built offline without signatures. Midnight maker
  TransactionPlan preparers also reject a deadline already reached at the pinned block
  before any contract read while every offer is still live. When an offer has also
  expired, they skip that early check and read Midnight state, then validate the offers in
  tree order, so an earlier offer's error can be thrown before `MidnightOfferExpiredError`.
  Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightSupplyCollateral` plans that deposit collateral directly into Midnight and include a separate ERC-20 approval to Midnight core when needed.
- Add experimental TransactionPlan preparation for supplying collateral and borrowing from a Midnight quote in one bundle. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightSupplyCollateralWithNative` plans that supply wNative collateral to a Midnight market through MidnightBundlesV2, funded partly or fully with native currency, adding the wNative approval and bundle authorization only when missing. Entity outputs and errors are unchanged.
- Add the experimental `prepareMidnightTakeBorrow` API to prepare, serialize, and build fixed-rate Midnight borrows with standalone bundle authorization when needed and no signature requests. Entity outputs and errors are unchanged.
- Add the experimental `prepareMidnightTakeLend` API to prepare, serialize, and build fixed-rate Midnight lends from a `marketData` snapshot with ordinary token approvals and bundle authorization, without signing requests. Preparation validates inputs and fill feasibility like the entity `takeLend`, and also rejects a malformed takeable-offer field (an address, `uint256`, `group`, `callbackData`, `ratifierData`, `reduceOnly` or fill `units`) before any read with a `MidnightCalldataEncodingError` whose `input` names the field, such as `takeableOffers[0].offer.maker`. Entity outputs and errors are unchanged.
- Add experimental TransactionPlan preparation for repaying Midnight debt through borrow offers, optionally repaying the remainder directly and withdrawing collateral in the same bundle. The plan uses the same buy-budget check as the entity `takeRepayWithdrawCollateral`. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightTakeWithdraw` for reduce-only withdrawals of Midnight credit into lend offers. Build a saved plan offline with standalone bundle authorization when needed and no signature requests. It throws the new experimental `MidnightTakeCreditInsufficientError` when the target needs more units than the position's accrued credit. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightWithdrawCollateralBatch` plans that withdraw several collaterals atomically from a Midnight position in one Midnight core multicall, checked against a caller-supplied position snapshot. Entity outputs and errors are unchanged.
- Add experimental `prepareMidnightWithdrawCollateral` plans that withdraw one collateral directly from a Midnight position, checked against a caller-supplied position snapshot. Entity outputs and errors are unchanged.
- Expose midnight-sdk's `getBlueBuyCallbackAddress` from `@morpho-org/morpho-sdk/midnight/utils`. `getMidnightBlueBuyCallbackAddress` now delegates to it and returns the same addresses.
- Add `prepareBlueWithdrawBuyCallback`, the TransactionPlan counterpart of `client.morpho.blue(...).withdrawBuyCallback`. It prepares one `blueWithdrawBuyCallback` step: a direct Morpho Blue `withdraw` of a BlueBuyCallback's whole supply position to its owner, after checking the factory, the callback's owner and its Blue authorization.

### Patch Changes

- Updated dependencies
  - @morpho-org/midnight-sdk@2.10.0

## 10.3.1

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
  - @morpho-org/blue-sdk@8.4.1
  - @morpho-org/midnight-sdk@2.9.1

## 10.3.0

### Minor Changes

- Export the bundle token permit kinds and payload ABI parameters from `@morpho-org/morpho-sdk/abis`.

## 10.2.0

### Minor Changes

- Cap Vault and Blue referral fees at 10%, matching Midnight. Exactly 10% is accepted. Action builders, refinance planning, and `grossFromNetAssets` now throw `MidnightReferralFeePctExceededError` for WAD-scaled fees above 10% but below 100%. TransactionPlan preparation rejects fees above 1,000 basis points with `InputExceedsMaxError` before making RPC calls. `ReferralFeePctExceededError`, still thrown for fees of 100% or more, now reports `max` as the 10% cap (`WAD / 10n`) instead of `WAD - 1n`.

  If your integration configures larger referral fees, lower them to 10% or less before upgrading and recreate any stored plans with fees above the cap before building transactions from them.

- Require explicit consent to positive Vault V2 reallocation penalties on Blue borrow, collateral-supply-and-borrow, loan-asset withdrawal, and refinance actions, including their TransactionPlan preparers and stored-plan builders. These actions now reject penalties above `maxPenalty`, which defaults to zero only when omitted and accepts bigint WAD-scaled values from zero through WAD. Planning and fresh-action preparation/building share runtime type and range validation; non-bigint bounds throw `InvalidBigIntInputError`, including through WDK borrow options. `parseTransactionPlan` rejects serialized `maxPenalty` values that fail the uint256 schema with `InvalidTransactionPlanError`. In-memory plans passed directly to `buildTransaction` or `buildTransactions` use the shared validator: non-bigint bounds throw `InvalidBigIntInputError`, negative bounds throw `NegativeInputError`, and bounds above WAD throw `InputExceedsMaxError`. A parsed uint256 bound above WAD also throws `InputExceedsMaxError` when built. Pass the same explicit `maxPenalty` used to plan paid reallocations when building the action. TransactionPlans preserve this bound through serialization and rebuilding. WDK borrow options also forward this bound. Format-2 TransactionPlans saved by an earlier release do not carry `maxPenalty`, so a saved plan with a positive-penalty reallocation now throws `InputExceedsMaxError` from `buildTransaction`; re-prepare such plans, or rebuild them with an explicit `maxPenalty` from a trusted source.
- Reject vault deposit and V1-to-V2 migration deadlines more than seven days after the reference time with `InputExceedsMaxError`, including TransactionPlan preparation. A reference time `now` that is not a bigint is rejected with `InvalidBigIntInputError` before the window is computed. Export `VAULT_DEPOSIT_MAX_DEADLINE_SECONDS` from the package root and `/constants` so callers can select a supported expiry. This bounds the forward accrual used for maximum share-price protection; the default two-hour expiry is unchanged.

### Patch Changes

- Accrue BlueBundlesV1 position-health checks through realistic finite action deadlines instead of a fixed two-hour horizon, consistently across entity builders and TransactionPlan preparers. Deadlines more than 365 days beyond the current time or market snapshot are treated as unlimited sentinels and retain the legacy two-hour projection, avoiding interest-accrual overflow for maxUint256-style callers. Borrow, collateral withdrawal, and refinance checks retain the LLTV buffer and never accrue backwards. Repay-only calls do not use the withdrawal-health projection, and debt-free withdrawals skip market-interest projection while retaining collateral-amount validation. Share-repay funding keeps its existing two-hour deadline limit. Long finite deadlines can make health quotes for borrows, collateral withdrawals with debt, and refinances throw `TotalOverflow` on markets near the uint128 limit before any transaction is built; a shorter deadline avoids this overflow.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.6.0
  - @morpho-org/midnight-sdk@2.9.0

## 10.1.0

### Minor Changes

- Add experimental Blue borrow transaction plans from market and position snapshots, with Morpho authorization and optional Vault V2 public allocations.
- Add experimental Blue collateral withdrawal transaction plans with snapshot-based health checks and Morpho authorization prerequisites.
- Add experimental `prepareBlueRefinance` to prepare and resume a full Blue borrow-position migration from caller-fetched snapshots, with optional Vault V2 reallocations and Morpho authorization.
- Add experimental Blue repayment TransactionPlans for asset, share and full repayments with direct approvals, ERC-2612 permits and native funding.
- Add experimental `prepareBlueSupplyCollateral` to prepare a serializable Morpho Blue collateral supply plan from a caller-fetched market snapshot.
- Add experimental Blue loan-asset supply transaction plans with direct approvals, ERC-2612 permits, native funding, and serializable build inputs.
- Add experimental Blue snapshot inputs, `validateBlueMarketSnapshot`, and a direct `morphoAuthorization` step that calls `setAuthorization` in TransactionPlan. This also adds the `morphoAuthorization` signature request and its validation. Signed authorization becomes usable once a Blue operation references the request; this release does not add a Blue lending operation.

  `SignatureRequest` is now a discriminated union on `kind`; consumers must narrow to `kind === "permit"` before reading permit-specific `args`.

  Collateral withdrawal health validation now accepts market IDs that differ only in hex casing.

- Add experimental Blue withdrawal transaction plans with assets or shares inputs, Morpho authorization prerequisites, and optional Vault V2 public reallocations.
- Fix Blue withdrawal plans to quote share proceeds from the position snapshot and ignore unknown stored fields when encoding collateral-only withdrawals. Combined repay-withdraw plans can withdraw collateral from debt-free positions without projecting an unsupported interest-rate model and report `NonPositiveInputError` when a full repayment has no debt to repay.
- Add experimental TransactionPlan preparation for atomic Blue collateral supply and borrow, with ERC-2612 permits, Morpho authorization, native funding and Vault V2 public allocations.
- Standard Ecrecover and Setter trees reject standalone offers from the same maker that repeat an explicit group ID instead of silently giving each its own cap. Pass a `Group.create` result as one tree entry to share a cap.
- Midnight offer, group, and tree builders now reject sell offers that direct proceeds to the zero address. Set a non-zero sell receiver or omit it when creating an offer to use the maker's address. Buy offers still require the zero address in the unused maker receiver field.

  Ratifier helpers that rebuild a tree from raw leaves or offers also reject zero sell receivers. Previously saved tree snapshots can still be resumed, and existing proofs can still be verified.

  In `@morpho-org/morpho-sdk`, maker flows reject a sell offer with a zero receiver in a tree creation request with `MidnightOfferSellerReceiverMismatchError` if the maker matches the account. This check now runs before offer-side validation, so it can take precedence over `MidnightOfferSideMismatchError` for an invalid sell offer passed to a buy-side flow such as `makeRepay`.

- Use `supplyCollateralWithNative` to wrap part or all of a Midnight collateral deposit in one transaction without borrowing. This method requires a positive `nativeAmount` and a `deadline`, and credits the sender's position. `supplyCollateral` still deposits ERC-20 collateral directly through Midnight. Simulation verifies indexed collateral credit and total payment for both routes.

  Existing Midnight builders `midnightCancelAndMake`, `midnightTakeLend`, `midnightSupplyCollateralTakeBorrow`, `midnightRepayWithdrawCollateral`, and `midnightTakeRepayWithdrawCollateral` now reject non-bigint `nativeAmount` with `InvalidMidnightNativeAmountTypeError`. To disable native funding in those builders, pass `0n` or omit the field.

  The standalone native builder and entity also reject non-bigint collateral amounts with `InvalidBigIntInputError`, identifying the field as `assets` or `collateralAssets`, respectively. The entity also rejects non-bigint `reservedCollateralAssets` with the same error before computing the allowance threshold.

- Add experimental Blue repayWithdrawCollateral TransactionPlan preparation with embedded token permits and Morpho authorization signatures. Native funding uses `funding: { type: "native" }` and automatically covers the computed repayment cap.
- Quote experimental Blue repayWithdrawCollateral TransactionPlans from the position snapshot's embedded market, matching `MorphoBlue.repayWithdrawCollateral`, and reject a market snapshot whose state differs from it with the new `BlueSnapshotStateMismatchError`.
- Reverify stored TransactionPlan signatures offline and share header, deadline and single-use request validation across parsing, inspection and transaction building. Clarify the integrator's responsibility to protect unsigned plan fields.

### Patch Changes

- Parse each Blue operation's complete raw parameter object once and share internal encoders between entity handles and standalone actions. Public types and valid transaction outputs are unchanged. Operation-specific constructors own normalization, defaults, field context, and cross-field constraints while preserving each public call's established input and signature error precedence. Entity ABI-bound errors and derived zero-debt repay funding failures are reported eagerly; these may precede errors available only from later clock, RPC, requirement checks, or signatures first supplied to `buildTx()`.

  Named validated inputs retain immutable market snapshots, so later mutations of caller-owned markets do not change an existing handle's reads, reallocation planning, requirements or calldata. Reallocation-bearing Blue actions throw `MarketIdMismatchError` when a source market's supplied ID is stale or inconsistent with its tuple fields, as well as when the target market's ID is inconsistent. Internal collateral-supply, borrow, repay and collateral-withdrawal inputs also encode their inactive legs as literal zero types, preventing prepared consumers from accepting combined or sibling operation inputs.

  Declared referral fields are read directly, including inherited or non-enumerable values. Zero-leg collateral-and-borrow calls fail before touching reallocations, and shared reallocation errors precede refinance-plan format validation.

- Check distinct deployment targets concurrently and report failures in target order without waiting for stalled later reads. Observe every read's rejection immediately, including reads that fail after an earlier error is returned. Missing code still triggers one diagnostic chain-id probe: a wrong-chain error takes precedence, while an unavailable probe preserves the missing-code error.
- Share one lazy `validateClientChainId` preflight within each public entity read or requirements invocation, without reusing the check across invocations. Downstream fetchers retain their own chain-ID lookups.
- Parse Midnight maker publication and cancellation inputs once and share internal encoders between entity handles and standalone builders. Preserve publication state checks, root payloads and delegated activation signatures.
- Construct complete validated Midnight operation params from raw public inputs, including defaults, field context and cross-field constraints. Direct, taker, maker and cancellation entity bodies consume the complete result rather than assembling individually branded fields or stages. Preserve owned market and offer snapshots, standalone validation, typed-error ordering, dynamic state checks and shared synchronous encoders.
- Compare slippage quote guards on the API's fee-excluded tick-price surface so valid positive-settlement-fee quotes are not rejected. Preserve fee-adjusted absolute guards and bid settlement-fee validation. Document how to include settlement fees when deriving bundle spend and proceeds limits from slippage quotes.
- Validate the RPC chain when resolving native-funded Blue and vault deposit requirements, even when no token approval or authorization is needed.
- Parse Vault V1 and Vault V2 builder inputs once when creating entity handles and share internal encoders with standalone builders. Keep signature validation at build time.

  Invalid static inputs previously checked by `buildTx()` may now fail when the entity handle is created. Force-redeem reads each deallocation once and uses that snapshot for both calldata and action metadata.

- Centralize requirement-resolver validation and defaults in complete-operation constructors, with checked internal approval and permit encoders. Preserve public validation, error precedence, explicit reference timestamps, legacy Permit2 compatibility, and existing RPC scheduling without requesting new Permit2 funding. Entity handles still enter the public requirement resolvers; this does not remove every repeated SDK check.

  Capture declared params fields, including inherited properties and prototype getters, before validation so internal encoders retain the checked values.

- Updated dependencies
  - @morpho-org/midnight-sdk@2.8.0

## 10.1.0-next.0

### Minor Changes

- Add experimental Blue borrow transaction plans from market and position snapshots, with Morpho authorization and optional Vault V2 public allocations.
- Add experimental Blue collateral withdrawal transaction plans with snapshot-based health checks and Morpho authorization prerequisites.
- Add experimental `prepareBlueRefinance` to prepare and resume a full Blue borrow-position migration from caller-fetched snapshots, with optional Vault V2 reallocations and Morpho authorization.
- Add experimental Blue repayment TransactionPlans for asset, share and full repayments with direct approvals, ERC-2612 permits and native funding.
- Add experimental `prepareBlueSupplyCollateral` to prepare a serializable Morpho Blue collateral supply plan from a caller-fetched market snapshot.
- Add experimental Blue loan-asset supply transaction plans with direct approvals, ERC-2612 permits, native funding, and serializable build inputs.
- Add experimental Blue snapshot inputs, `validateBlueMarketSnapshot`, and a direct `morphoAuthorization` step that calls `setAuthorization` in TransactionPlan. This also adds the `morphoAuthorization` signature request and its validation. Signed authorization becomes usable once a Blue operation references the request; this release does not add a Blue lending operation.

  `SignatureRequest` is now a discriminated union on `kind`; consumers must narrow to `kind === "permit"` before reading permit-specific `args`.

  Collateral withdrawal health validation now accepts market IDs that differ only in hex casing.

- Add experimental Blue withdrawal transaction plans with assets or shares inputs, Morpho authorization prerequisites, and optional Vault V2 public reallocations.
- Add experimental TransactionPlan preparation for atomic Blue collateral supply and borrow, with ERC-2612 permits, Morpho authorization, native funding and Vault V2 public allocations.
- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.5.0-0` (8.5.0 and its `8.5.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.4.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add shared Midnight position accrual helpers and errors.
- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add experimental Blue repayWithdrawCollateral TransactionPlan preparation with embedded token permits and Morpho authorization signatures. Native funding uses `funding: { type: "native" }` and automatically covers the computed repayment cap.
- Quote experimental Blue repayWithdrawCollateral TransactionPlans from the position snapshot's embedded market, matching `MorphoBlue.repayWithdrawCollateral`, and reject a market snapshot whose state differs from it with the new `BlueSnapshotStateMismatchError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.6.0-0` (4.6.0 and its `4.6.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.5.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Reverify stored TransactionPlan signatures offline and share header, deadline and single-use request validation across parsing, inspection and transaction building. Clarify the integrator's responsibility to protect unsigned plan fields.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.6.0-next.2
  - @morpho-org/midnight-sdk@2.8.0-next.0
  - @morpho-org/blue-sdk@8.5.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.0

## 10.0.2

### Patch Changes

- Building a Vault V2 force-redeem transaction no longer freezes the caller’s deallocations or their market parameters. The returned transaction remains frozen, with unchanged calldata.

## 10.0.1

### Patch Changes

- Expose the Router's per-take execution deadline as `validUntil: bigint` on Midnight API quotes and takeable offers. Reject missing or malformed `valid_until` values and bounds above the offer expiry.
- Updated dependencies
  - @morpho-org/midnight-sdk@2.7.0

## 10.0.0

### Major Changes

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

### Minor Changes

- Reject withdrawals and repayments that burn more shares than the market holds instead of returning negative share totals.

  Withdrawals above the market's total supply, including through `AccrualPosition.withdraw`, now throw `NegativeValueError` instead of `BlueErrors.InsufficientLiquidity`. Position withdrawals and repayments that burn more than the market's total shares now throw `NegativeValueError` instead of `BlueErrors.InsufficientPosition`.

- Reject supplies and borrows that would push market asset or share totals past uint128 with `BlueErrors.TotalOverflow`, matching Morpho's onchain limits. Reduce the operation amount when this error occurs.
- Deprecate `CryptoUnavailableError`, which is never thrown by the SDK and will be removed in the next major version.
- Break the Vault V2 TransactionPlan amount fields to make their denomination explicit.
  SDK 9.7.0 shipped deposit and withdrawal preparation. Their preparers now take `assets`, and
  callers replace `vault` plus `vaultData` with a single `vault: AccrualVaultV2` snapshot.
  Withdrawals no longer accept the unused `deployless` option; deposits retain it for token
  metadata reads. Stored format-2 `inputs.vault` remains an address. Stored deposit inputs use
  `assets` or `nativeAssets` instead of `amount` or `nativeAmount`, withdrawal inputs use `assets`,
  underlying-token approval inputs use `assets`, and withdrawal vault-share approval inputs use
  `shares`.

  Vault V2 redemption preparation, new in this release, takes `shares` and a required `shareToken: Token` as its initial inputs; an
  address-only `new Token({ address })` is sufficient, without an accrual snapshot. Stored
  redemption inputs and vault-share approval inputs use `shares`.

  Preparers now emit stored format `version: 2`. Version 1 plans, including plans saved with SDK
  9.7.0, are rejected with `UnsupportedTransactionPlanVersionError` before interpreting their fields.
  There is no legacy parser. Update preparation calls and migrate trusted stored plans to the new
  field names and version before restoring them with this release.
  ERC-2612 request arguments and typed data, encoded calldata, and stable entity APIs are unchanged.
  This breaking change ships as a minor release under the TransactionPlan exception in
  `docs/EXCEPTIONS.md`.

- `getLocaleSymbols` and the locale helpers that call it now throw `MissingLocalePartError` when Intl omits the decimal or group separator, where before they threw a `TypeError`. Re-export `MissingLocalePartError` from `@morpho-org/morpho-sdk/errors`.
- Add serializable Vault V1 withdrawal plans with unlimited share approvals or optional ERC-2612 permits, self-contained actions, and signature verification through the TransactionPlan API.

  The preparer takes one caller-fetched `vault: AccrualVault` snapshot and gross `assets`, storing
  the vault address and asset quantity. Share approval inputs use `shares`. It has no `deployless`
  option because the authorization reads do not use deployless calls. New plans use stored format 2. V1 and V2 withdrawals share
  preparation and validation, preserving snapshot-based allowance quotes and V1 permit metadata.

- Add `prepareVaultV1Redeem` for serializable exact-share redemption plans with required `shareToken: Token`, direct unlimited share approvals or ERC-2612 permits selected by `supportSignature`, without Permit2. No accrual snapshot is required, and the stored vault remains the token address. Omit the ineffective `deployless` option. Reuse the existing VaultBundlesV1 redemption encoder and preserve the lazy handle API. Expose the missing dependency `kind` on `IncompleteTransactionPlanError`.

  New plans use stored format 2.
  V1 and V2 redemptions share preparation and validation. They and ordinary withdrawals share
  concurrent authorization reads, with chain validation before allowance/nonce reads.
  The shared share-spending helper takes `shareToken: Token`. Stable entity flows are unchanged.

- Add experimental `prepareVaultV1InKindRedeem` plans with fixed market inputs, unlimited direct share approvals or ERC-2612 permits, and offline transaction building through VaultExitBundlesV1. Plans never use Permit2.

  Preparation accepts one caller-fetched `vault: AccrualVault` snapshot and derives its stored
  address. It accepts no ineffective `deployless` option and introduces no redundant
  address/snapshot mismatch check.

  New plans use stored format 2. Prepare and stored quantities use `assets`.
  Stable entity and ABI arguments remain `amount`. The asset-denominated exit has no on-chain
  share-price or maximum-shares bound.

- Add prepareVaultV2ForceRedeem to create static TransactionPlans using the vault's native force-redeem multicall with caller-supplied deallocations and no approval or signature requirements.

  The preparer takes `vaultAddress`, top-level `shares`, and ordered deallocations whose quantities
  are named `assets`. It accepts neither `supportSignature` nor `deployless`, since neither affects
  this flow. Stored format-2 inputs retain `vault` and `redeem.shares` alongside those deallocations.
  Stable entity and low-level action deallocations still use `amount`.

- Reject interest accrual that would push market asset or supply share totals past uint128 with `BlueErrors.TotalOverflow`, matching Morpho's onchain limits. Accrual at or before the market snapshot remains unchanged.
- Add experimental `prepareVaultV2InKindRedeem` plans for Vault V2 exits into idle assets and Blue supply positions through VaultExitBundlesV1. Plans preserve ordered market routing across serialization, use direct approvals or ERC-2612 share permits without Permit2, and build without RPC.

  Preparation takes one caller-fetched `vault: AccrualVaultV2` snapshot, deriving the stored vault
  address from it. It accepts no ineffective `deployless` option and introduces no redundant
  address/snapshot mismatch check.

  New plans use stored format 2. Prepare and stored in-kind quantities use `assets`.
  Stable entity and ABI arguments retain `amount`. The exit is asset-denominated and has no
  on-chain share-price or maximum-shares bound.

- Add prepareVaultV1MigrateToV2 for serializable, snapshot-quoted TransactionPlan migrations. Default to unlimited direct source-share approvals, or opt into unlimited ERC-2612 share permits with supportSignature. Migration requests support synchronous signature verification and attachment with applySignatures, and build plain SDK transactions without fetch requests or Permit2.

  New migration plans use stored format 2 with a `maxSharePrice` bound and `vault` equal to `sourceVault`.
  Migration takes caller-fetched `sourceVault: AccrualVault` and `targetVault: AccrualVaultV2`
  snapshots once each and uses their addresses in stored inputs. It validates matching assets and
  distinct vault addresses, then resolves concurrent share-spending requirements after fixing its quote.

- Use `assets` for V1 deposit preparation and stored ERC-20 funding, or `nativeAssets` for stored
  native funding. New plans use stored format 2. V1 and V2 deposits share preparation and validation.
  `VaultAddressMismatchError` exposes readonly `expected` (targeted vault) and `actual` (snapshot vault)
  fields without changing its constructor order or message format.

  Add `prepareVaultV1Deposit(client, params)`, which prepares a Vault V1 (MetaMorpho) deposit through VaultBundlesV1 as a `TransactionPlan`. It takes a caller-fetched `vault: AccrualVault` snapshot once, alongside intent fields including the effective `deployless` metadata-read option. It fixes the asset and the deadline-accrued `maxSharePrice` on a `vaultV1Deposit` step at preparation, stores the vault address, and builds the same calldata as the existing `vaultV1(...).deposit(...)` handle. With `supportSignature: true`, an ERC-2612 token gets an exact-amount permit; any other token gets a direct approval. The plan helpers accept the `vaultV1Deposit` action type.

- Add `prepareVaultV2ForceWithdraw` to prepare serializable forced-exit transaction plans with direct unlimited vault-share approvals or ERC-2612 permits, without Permit2. Preserve VaultExitBundlesV1 routing and snapshot-derived share-price protection.

  The preparer and stored inputs use penalty-inclusive `assets`. Optional `slippageTolerance`
  derives the stored `minSharePriceE27` bound through shared pure helpers, using the entity's default when omitted.
  Share approval inputs use `shares`. New plans use stored format 2.
  Pass the caller-fetched `vault: AccrualVaultV2` snapshot once; the stored vault remains its address.
  The preparer has no `deployless` option because its requirement reads do not use deployless calls.

- Add `prepareVaultV2Redeem` for serializable exact-share redemption plans with direct share approvals or ERC-2612 permits, without Permit2.

### Patch Changes

- Add Alpen mainnet (chain 29032) metadata and Morpho Blue, Vault V2, adapter factory, allocator, oracle factory, pre-liquidation and standalone bundle deployments with their creation blocks. Pin an Alpen fork block for registry-driven tests. Midnight, a Vault V1 factory, wrapped-native tokens and Permit2 are not registered on Alpen.

  Patch maintained direct runtime dependents of morpho-ts so their latest releases resolve the new registry entry. Raise blue-sdk's morpho-ts peer floor to 4.5.0 so re-exported registry reads also resolve Alpen.

- Refactor internal Midnight publication reads, Vault V2 force-withdraw quoting, and Blue reallocation planning into smaller helpers without changing behavior.
- Replace negated ternary conditions with positive conditions without changing transactions, error messages, or public types. Enforce the negated-if-else lint rule in morpho-sdk source and warn in other packages' source, excluding tests.
- Harden the internal vault-share requirement resolver by validating deadline range before reading state, including when the existing allowance is sufficient. Token requirement resolution and Permit2 signature-transfer encoding reuse `validateDeadline`. Public error behavior is unchanged.
- Updated dependencies
  - @morpho-org/morpho-ts@4.5.0
  - @morpho-org/blue-sdk@8.4.0
  - @morpho-org/blue-sdk-viem@7.5.1

## 10.0.0-next.0

### Major Changes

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

### Minor Changes

- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.4.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.4.0-0` (8.4.0 and its `8.4.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.3.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add shared Midnight position accrual helpers and errors.
- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  The Base `midnightAdapterFactory` registry entry still points at the pre-audit factory, which lacks `isCreated`; fetching adapters from that factory fails until the frozen factory is deployed and registered. `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.4.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Expose the Router's per-take execution deadline as `validUntil: bigint` on Midnight API quotes and takeable offers. Reject missing or malformed `valid_until` values and bounds above the offer expiry.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.6.0-next.1
  - @morpho-org/midnight-sdk@2.7.0-next.1
  - @morpho-org/morpho-ts@4.5.0-next.1
  - @morpho-org/blue-sdk@8.4.0-next.1

## 9.9.0

### Minor Changes

- Accept an optional `now` reference timestamp on transaction flows, including the Vault V2 deposit and withdrawal TransactionPlan builders, so deadlines, funding quotes, accrual and permit validation can use the latest chain block's timestamp instead of the device clock. Pass `(await client.getBlock()).timestamp` as `now` when preparing transactions. Omitting it retains the existing device-clock behavior; this fallback is deprecated and `now` will be required in the next major.

  For entity transaction metadata, configure `metadata.timestamp: true` in `morphoViemExtension` client options and pass a fresh `now` to each flow: the metadata records that flow's reference timestamp. Only the device-clock fallback (`timestamp: true` without a flow `now`) is deprecated. Callers using actions or `addTransactionMetadata` directly can instead pass an explicit bigint timestamp per transaction; do not store a per-transaction block timestamp in long-lived client options. Bigint timestamps must be uint32 seconds (0 through 2^32 - 1, inclusive); out-of-range values fail with typed input errors.

### Patch Changes

- Replace nested ternaries with explicit branches without changing transactions, error messages, or public types. Enforce the nested-ternary lint rule in morpho-sdk source and warn in other packages' source, excluding tests.
- Simplify internal entity validation and amount calculations; no behavior change.
- Simplify internal Vault V2 reallocation planning and validation helpers; no behavior change.
- Replace non-null assertions in Midnight maker publication and Vault V2 reallocation code with narrowed values and existing named errors.

## 9.9.0-next.1

### Patch Changes

- Replace nested ternaries with explicit branches without changing transactions, error messages, or public types. Enforce the nested-ternary lint rule in morpho-sdk source and warn in other packages' source, excluding tests.
- Simplify internal entity validation and amount calculations; no behavior change.
- Simplify internal Vault V2 reallocation planning and validation helpers; no behavior change.
- Replace non-null assertions in Midnight maker publication and Vault V2 reallocation code with narrowed values and existing named errors.

## 9.9.0-next.0

### Minor Changes

- Accept an optional `now` reference timestamp on transaction flows, including the Vault V2 deposit and withdrawal TransactionPlan builders, so deadlines, funding quotes, accrual and permit validation can use the latest chain block's timestamp instead of the device clock. Pass `(await client.getBlock()).timestamp` as `now` when preparing transactions. Omitting it retains the existing device-clock behavior; this fallback is deprecated and `now` will be required in the next major.

  For entity transaction metadata, configure `metadata.timestamp: true` in `morphoViemExtension` client options and pass a fresh `now` to each flow: the metadata records that flow's reference timestamp. Only the device-clock fallback (`timestamp: true` without a flow `now`) is deprecated. Callers using actions or `addTransactionMetadata` directly can instead pass an explicit bigint timestamp per transaction; do not store a per-transaction block timestamp in long-lived client options. Bigint timestamps must be uint32 seconds (0 through 2^32 - 1, inclusive); out-of-range values fail with typed input errors.

- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.4.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.4.0-0` (8.4.0 and its `8.4.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.3.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x, pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add shared Midnight position accrual helpers and errors.
- Align the Vault V2 Midnight adapter integration with the frozen `MidnightAdapter` interface (morpho-org/vault-v2@e7821fd). The adapter, factory and ratifier ABIs are regenerated, so the factory detects adapters with `isCreated`, `createMidnightAdapter` takes per-adapter `durations` and an `enterGateFactory`, and `maxTtm` changes through `increaseMaxTtm` and `decreaseMaxTtm`.

  `VaultV2MidnightAdapter` replaces `minRate`, `noSalesWithShortfall` and `noSalesBelowFaceValue` with `minNetBuyRate`, `maxNetSellRate` and `shortfallAllowance`, and adds `enterGateFactory`. Market data renames `rate` to `netRate` and adds `forceRemoved` and `minForceSellPrice`. `VaultV2MidnightAdapterUtils` returns the frozen cap ids (adapter, `familyCapId`, then one collateral-token id per collateral; duration ids use the `"this/duration"` tag) and values markets from live Midnight net credit once a market has a loss factor. The `VaultV2MidnightAdapterUtils` helpers `collateralParamsCapId`, `gateCapId` and `rcfThresholdCapId`, and the `VaultV2MidnightAdapter` statics `collateralParamsCapId`, `enterGateCapId`, `liquidatorGateCapId` and `rcfThresholdCapId`, are removed; use `familyCapId` and `collateralTokenCapId` instead.

  Vault exits through a Midnight liquidity adapter now follow the frozen adapter's `withdrawToVault` path. When `liquidityData` encodes a held, non-force-removed market of the vault asset, `AccrualVaultV2MidnightAdapter.maxWithdraw` returns the adapter's accrued credit capped by the market's `withdrawable` liquidity (limiter `liquidity`) instead of zero. Accrual snapshots carry the market's `withdrawable` liquidity (fetched from Midnight `marketState`), `VaultV2MidnightAdapterUtils` adds `marketId` and `maxWithdraw`, and morpho-sdk `withdraw` and `redeem` accept exits up to idle assets plus that amount. Deposits through a Midnight liquidity adapter still have zero capacity. `@morpho-org/morpho-ts` adds `MidnightMarketLib.id` (and `InvalidHexError`), the shared SSTORE2/CREATE2 market-id hash that both `VaultV2MidnightAdapterUtils.marketId` and midnight-sdk's `MarketUtils.toId` now call.

  The Base `midnightAdapterFactory` registry entry still points at the pre-audit factory, which lacks `isCreated`; fetching adapters from that factory fails until the frozen factory is deployed and registered. `@morpho-org/test` adds `installMidnightAdapterFactory` (throwing `MidnightAdapterFactoryDeploymentError` or `MidnightAdapterFactoryCodeError`) and `MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA` for fork tests.

- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.5.0-0` (4.5.0 and its `4.5.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.4.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x/4.3.x should pin `@morpho-org/blue-sdk-viem@~7.4`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Expose the Router's per-take execution deadline as `validUntil: bigint` on Midnight API quotes and takeable offers. Reject missing or malformed `valid_until` values and bounds above the offer expiry.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.6.0-next.0
  - @morpho-org/midnight-sdk@2.7.0-next.0
  - @morpho-org/morpho-ts@4.5.0-next.0
  - @morpho-org/blue-sdk@8.4.0-next.0

## 9.8.0

### Minor Changes

- Export the installed package version as a browser-safe `version` constant from the package root.

  If you `export *` from more than one Morpho package, their `version` exports conflict. Pick one with an explicit `export { version } from "@morpho-org/morpho-sdk"`, which takes precedence over the wildcards, and alias any others, for example `export { version as morphoSdkVersion } from "@morpho-org/morpho-sdk"`.

### Patch Changes

- Cap deployless token metadata staticcalls at 60,000 gas for ERC20 fields and 100,000 gas for EIP-5267. Isolate direct reads from shared multicall batches with a separate 2,000,000 gas allowance that accommodates intrinsic gas and L2 overhead, so gas-exhausting tokens cannot fail unrelated reads. Direct-read error classification is unchanged, including propagation of out-of-gas errors. Deployless stipend exhaustion now degrades optional name, symbol, and EIP-5267 domain fields to undefined.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.5.0
  - @morpho-org/blue-sdk@8.3.0
  - @morpho-org/midnight-sdk@2.6.0
  - @morpho-org/morpho-ts@4.4.0

## 9.7.0

### Minor Changes

- Add experimental, static, serializable `TransactionPlan` preparation for Vault V2 deposits and withdrawals alongside the existing entity handles. The public TransactionPlan APIs, types and dedicated errors ship with `@experimental` tags during beta; breaking changes may ship in minor releases. Existing entity flows remain the recommended stable path during the shadow-mode rollout. Preparers take a plain viem client and a caller-fetched `vaultData` snapshot, resolve their remaining reads, and return self-contained actions and permit requests. The SDK never signs. `supportSignature` defaults to false; insufficient allowance requires a direct approval or, when enabled and supported, an ERC-2612 permit. TransactionPlan has no Permit2 route; entity flows retain their behavior and Permit2 support.

  `applySignatures(plan, signatures)` synchronously verifies every supplied signature before attaching it, with no client or RPC. It validates all requests against their referencing actions, rejects unknown and duplicate input IDs with `TransactionPlanSignatureMismatchError` (`field: "reference"` or `"duplicate"`), and uses the bundle builders' `normalizeBundlesSignature` parser. Compact 64-byte and serialized 65-byte ECDSA signatures are accepted and stored in serialized form; unsupported encodings throw `BundlesPermitMismatchError`. Local secp256k1 recovery verifies the EIP-712 typed-data hash and owner; high-s signatures, recovery failures and wrong signers throw `InvalidSignatureError`. The EIP-712 domain binds the signature to the action chain. Empty input validates requests and returns the original plan; omitted IDs retain their signatures. The direct `@noble/curves` dependency enables synchronous recovery and reuses viem's version. Contract wallets should use `supportSignature: false` for direct approvals because deployed bundles consume ECDSA `v/r/s`, not arbitrary ERC-1271 or ERC-6492 signatures.

  Only deposit parameters accept `slippageTolerance`, which controls the on-chain maximum share price. Withdrawal plans use `DEFAULT_SLIPPAGE_TOLERANCE` internally for their share-allowance quote and expose no slippage input, since withdrawal calldata enforces no share-price or maximum-shares bound. Insufficient share allowance results in unlimited (`maxUint256`) direct approvals or ERC-2612 share permits. Stored version-1 finite share permits covering the required minimum remain buildable without changing their signed value. Deposit asset permits sign the exact pull amount.

  Pending signature selection and signature attachment reject a permit deadline that differs from any referencing action's deadline before signing, with `TransactionPlanSignatureMismatchError` (`field: "args.deadline"`). Parsing applies the same check and reports `InvalidTransactionPlanError` at the request's `args.deadline` path. Builders retain their `BundlesPermitMismatchError` (`field: "deadline"`) check for this mismatch.

  Plan-interpreting helpers reject unsupported versions with `UnsupportedTransactionPlanVersionError` and unknown action types with `UnsupportedTransactionPlanActionError` before inspecting requests or signature updates, including empty inputs and prototype-property action names. Builders run action-layer validators, including registered approval-spender, amount, share-price, deadline and referral-fee checks. `buildTransaction(plan, step)` and `buildTransactions(plan)` return frozen SDK transactions (`{ to, data, value, action }`), without step IDs or kinds, and append optional `calldataOrigin` bytes.

  `parseTransactionPlan` revives bigints and validates supported versions/actions, field shapes and uint256 ranges, unique IDs, references, action chain/account agreement and permit/action consistency, including already-signed requests. Extra keys remain allowed. Malformed JSON, fields or consistency violations throw the exported `InvalidTransactionPlanError`, exposing the first failure's JSON `path` and `reason`; unsupported versions and action types keep their existing typed errors. Serialization remains unchecked. Parsing is pure: expiry, live state, signature ownership and action-layer business constraints are not checked. It does not prove authenticity or intent; tampered-but-well-formed, internally consistent plans pass, so stored plans must still be protected. Builders do not reverify restored signatures. Missing signatures throw `IncompleteTransactionPlanError`; request consistency mismatches throw `TransactionPlanSignatureMismatchError`, while builders retain the separate permit/action deadline check described above. Preparation rejects malformed inputs before RPC reads, including zero accounts, invalid calldata origins and unsafe integer expiry or fee values. Update maintained direct runtime dependents to resolve the new SDK version; the deprecated liquidity SDK retains its v5 peer range.

### Patch Changes

- Register the Arbitrum (chain 42161) Midnight deployments from morpho-org/deployments
  address-book.json at commit 69e72fe: `midnight`, `midnightBundlesV2`,
  `midnightBlueBuyCallbackFactory`, `midnightMempool`, `ecrecoverAuthorizer`,
  `priceRatifierV1`, and `rateRatifierV1`, each with its deployment block in the
  registry. Addresses and deployment blocks were verified on-chain.
- Updated dependencies
  - @morpho-org/morpho-ts@4.3.1
  - @morpho-org/blue-sdk@8.2.3
  - @morpho-org/midnight-sdk@2.5.1

## 9.6.0

### Minor Changes

- Add Midnight withdrawCollateralBatch to withdraw multiple collateral assets atomically through one multicall, with full-balance resolution and buffered end-state health checks. Direct batches reject duplicate collateral indexes.
- Normalize malformed signature verification failures into typed SDK errors while preserving their causes. Add MalformedSignatureError (extending InvalidSignatureError) with redacted signature diagnostics, without changing the existing mismatch message or wrapping wallet signing errors.

  Re-export `InvalidEcrecoverSignatureError` as `InvalidMidnightEcrecoverSignatureError` from `/errors` and as `InvalidEcrecoverSignatureError` from `/midnight/errors`.

- Add Midnight supplyCollateralBatch to supply multiple collateral assets atomically through one multicall, with per-token unlimited approval requirements and optional reserved allowance thresholds. Direct batches reject duplicate collateral indexes.

### Patch Changes

- Correct withdrawable collateral rounding to return the maximum amount that preserves position health under Morpho's onchain check, preventing withdrawals that would revert because too little collateral remains.
- Include projected lost assets in newly constructed MetaMorpho v1.1 accrual vault totals, so asset and share conversions account for losses before interest accrual is requested. Preserve loss accounting during subsequent accrual without counting losses twice.

  For freshly constructed v1.1 vaults with losses, allocation proportions and APY now use the loss-inclusive total, as accrued vaults already did. Allocation proportions can sum to less than 100%, and the weighted yield rate reflects the ratio of real assets to total assets. Exact onchain parity requires underlying markets accrued to the current timestamp; share conversions also require pending vault fees to be accrued.

- Flatten the action builders that had the highest cognitive complexity (Blue, bundles, Midnight and Vault V1 migration actions) to a score of 15 or lower using guard clauses, `switch` statements and shared internal validators. Transactions, errors and their order are unchanged.
- Updated dependencies
  - @morpho-org/blue-sdk@8.2.2
  - @morpho-org/midnight-sdk@2.5.0
  - @morpho-org/morpho-ts@4.3.0

## 9.6.0-next.0

### Minor Changes

- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block. On the direct-read path, `fetchVaultV2MidnightAdapter` and `fetchAccrualVaultV2MidnightAdapter` first resolve the requested block tag to a block number and throw the new `UnresolvedBlockNumberError` (also exported from `@morpho-org/morpho-sdk/errors`) when the tag, for example `pending`, yields no block number.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.3.0-0` (4.3.0 and its `4.3.0-next` prereleases, within 4.x); morpho-ts 3.x and 4.0.x through 4.2.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.3.0-0` (8.3.0 and its `8.3.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x through 8.2.x are no longer accepted because they lack the Vault V2 Midnight adapter entities.

  If you are still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x, pin `@morpho-org/blue-sdk-viem@~7.3`, the last line that accepts them. If you are still on `@morpho-org/blue-sdk` 7.x or 8.0.x, pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

- Add shared Midnight position accrual helpers and errors.
- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), `withdraw` throws it when the requested assets exceed the vault's idle assets, and `redeem` throws it from `getRequirements()` when the accrued value of the shares exceeds the idle assets, in both cases before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.3.0-0` (4.3.0 and its `4.3.0-next` prereleases, within 4.x). Morpho-ts 3.x and 4.0.x through 4.2.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 8.1.x/8.2.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x/4.2.x should pin `@morpho-org/blue-sdk-viem@~7.3`, the last line that accepts them; projects still on `@morpho-org/blue-sdk` 7.x or 8.0.x should pin `@morpho-org/blue-sdk-viem@~7.1`, the last line whose peer range (`^7.0.0 || ^8.0.0`) accepts them.

### Patch Changes

- The `InvalidMidnightPositionAccrualStateError`, `InvalidMidnightPositionAccrualTimestampError` and `InvalidMidnightPositionLossFactorError` facade exports, and the raw names under `/midnight/errors`, now come from `@morpho-org/morpho-ts` directly. They are the same classes `@morpho-org/midnight-sdk` re-exports, so `instanceof` checks keep working across both packages.
- The unprefixed `@morpho-org/morpho-sdk/errors` facade exports the block-tag resolution error as `UnresolvedBlockNumberError` instead of `BlueUnresolvedBlockNumberError`, since it is protocol-neutral like the other generic errors there, and no longer exports the bare Midnight position-accrual error names (`InvalidPositionAccrualStateError`, `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError`). Use the `InvalidMidnightPosition*Error` names from `/errors`, or the raw names from `/midnight/errors`.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.4.0-next.0
  - @morpho-org/midnight-sdk@2.5.0-next.0
  - @morpho-org/morpho-ts@4.3.0-next.0
  - @morpho-org/blue-sdk@8.3.0-next.0

## 9.5.1

### Patch Changes

- Return independent nested EIP-712 type schemas for Morpho authorization, ERC-2612 permits, Permit2 allowances, and Permit2 signature transfers. ERC-2612 permit domains are also copied from fetched token metadata. Modifying one signing payload no longer changes the domains, schemas, or signing hashes produced by later calls. These copies do not require a runtime `structuredClone` global.
- Permit2 allowance and signature-transfer typed-data helpers now throw `UnknownAddressError` when a supported chain has no registered Permit2 contract, instead of returning a signable payload without a verifying contract. Unsupported chains continue to throw `UnsupportedChainIdError`. Use another approval path when Permit2 is unavailable.
- Reject empty ABI output names in `restructure` and `readContractRestructured` with `UnnamedAbiOutputsError`, just like missing names. This prevents tuple values from being silently overwritten under an empty object key. Name every ABI output or read the tuple positionally instead.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.4.0

## 9.5.0

### Minor Changes

- Stop requesting Permit2 funding: reuse sufficient bundles allowances first; otherwise `supportSignature: true` attempts ERC-2612 permits with a matching on-chain domain separator by default, while unsupported tokens or domains and `useSimplePermit: false` use direct ERC-20 approvals to the bundles contract.

### Patch Changes

- Reduce avoidable rounded penalties in Blue reallocation plans by comparing the existing plan with a physical-balance-seeded retry when an explicit Blue balance is available. Keep the retry only when it passes the existing funding checks and charges a strictly smaller total penalty; preserve the original plan otherwise. This bounded refinement does not guarantee globally minimal penalties.
- Updated dependencies
  - @morpho-org/blue-sdk@8.2.1

## 9.4.0

### Minor Changes

- Add `client.morpho.blue(marketParams, chainId).withdrawBuyCallback({ userAddress, callbackAddress, positionData })` and its pure builder `blueWithdrawBuyCallback`. A BlueBuyCallback's owner withdraws the callback's whole Blue supply position to their wallet with a direct Morpho Blue `withdraw`. `getRequirements()` checks that the registered factory created the callback, that its `OWNER()` is `userAddress` and that Blue authorizes `userAddress` for it. Also export `midnightBlueBuyCallbackAbi` (and `blueBuyCallbackAbi` from `/midnight/abis`) and the new errors `EmptyBlueSupplyPositionError`, `InsufficientBlueLiquidityError`, `NotBlueBuyCallbackError`, `BlueBuyCallbackOwnerMismatchError` and `BlueBuyCallbackUnauthorizedError`.
- Re-export `RetriesExhaustedError` and `RetryStoppedError` from `@morpho-org/morpho-sdk/errors`. `retryPromiseLinearBackoff`, re-exported from `@morpho-org/morpho-sdk/utils`, now throws these errors with the last operation failure in `cause` and the total number of attempts in `attempts`: check the error class instead of matching the old `too many retries` and `stopped retrying` messages.
- Re-export the ERC-3643 token and identity-registry ABIs from the Blue ABI facades.

### Patch Changes

- Round constant wrapped-token exact-amount-out conversions up so callers receive at least their requested token amount.
- Match liquidation-price calculations to Morpho Blue's two-step health-check rounding so returned thresholds remain exact at integer boundaries.
- Keep caller-provided market inputs unchanged when calculating liquidation, withdrawable collateral, and loan-to-value values. These helpers now accept frozen inputs without throwing when normalizing numeric strings.
- Account for debt-share rounding when calculating the maximum assets that can be borrowed while keeping a Morpho Blue position healthy.
- Realize Vault V2 adapter losses during zero-elapsed accrual, matching the onchain `accrueInterestView` behavior.
- Mark blue-sdk and morpho-ts modules as side-effect-free so bundlers can omit unused modules while preserving initialization of imported utilities and registries.
- Skip token permits and Permit2 approvals when the existing direct bundler allowance covers the required amount, while preserving independent Morpho authorization signatures.
- Updated dependencies
  - @morpho-org/blue-sdk@8.2.0
  - @morpho-org/morpho-ts@4.2.0
  - @morpho-org/midnight-sdk@2.4.0
  - @morpho-org/blue-sdk-viem@7.3.0

## 9.3.0

### Minor Changes

- Add direct Midnight collateral withdrawals without bundle authorization or token pulls, with snapshot balance and health checks.
- Deposit, migration, protected Blue supply and Midnight parking-supply builders no longer reject targets without a sufficient dead deposit; the validators, thresholds and error classes stay exported so integrators can run the check themselves; `supplyBlueMakeLend` throws `EmptyBlueParkingMarketError` again on an empty parking market.

  If you moved empty-parking-market handling to `InsufficientDeadSharesError` for 9.2.0, catch `EmptyBlueParkingMarketError` again.

### Patch Changes

- Fix Midnight maker offer-state reads on Tempo and Arc by reading contracts without requiring Multicall3 metadata in the viem chain definition. All reads remain pinned to one block and propagate failures.

## 9.3.0-next.0

### Minor Changes

- Add direct and accrued Vault V2 Midnight adapter fetchers with reads pinned to one resolved block.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.2.0-0` (4.2.0 and its `4.2.0-next` prereleases, within 4.x); morpho-ts 3.x, 4.0.x and 4.1.x are no longer accepted because they lack the Midnight ABIs. It also peers `@morpho-org/blue-sdk` at `^8.1.0-0` (8.1.0 and its `8.1.0-next` prereleases, within 8.x); blue-sdk 7.x and 8.0.x are no longer accepted because they lack the Midnight entities.

  If you are still on `@morpho-org/blue-sdk` 7.x/8.0.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x, pin `@morpho-org/blue-sdk-viem@~7.0`. The 7.0.x line is the last to accept these ranges.

- Add direct Midnight collateral withdrawals without bundle authorization or token pulls, with snapshot balance and health checks.
- Add shared Midnight position accrual helpers and errors.
- Add `AccrualVaultV2MidnightAdapter`, which values a Vault V2 Midnight adapter's markets (live net credit discounted to maturity at each market's rate, rounded down per market) and accrues them forward in time. Add `VaultV2MidnightAdapterUtils.validateMarkets`, `realAssets` and `accrueMarkets`, and the `InvalidVaultV2MidnightAdapterMarketsError` error (exported from morpho-sdk `/errors` as `InvalidBlueVaultV2MidnightAdapterMarketsError`). Add `CapacityLimitReason.midnightSelfAllocation`: `maxDeposit` and `maxWithdraw` through a Midnight adapter return 0 because the adapter only accepts allocations it initiates itself (`SelfAllocationOnly`), so the vault cannot allocate or deallocate through it. Code that switches exhaustively on `CapacityLimitReason` must handle the new member.
- Support Vault V2 vaults that hold Midnight adapters. `VaultV2BlueReallocationData` now clones vaults that mix Blue and Midnight adapters instead of throwing `UnsupportedVaultV2AdapterError`, and BluePublicAllocator plans never source from or target a Midnight adapter. A Midnight adapter reverts vault-initiated allocations (`SelfAllocationOnly`), so when it is the vault's liquidity adapter `MorphoVaultV2.deposit` throws `InputExceedsMaxError` (`max: 0n`), and `withdraw` and `redeem` (from `getRequirements()`) throw it when the exit exceeds the vault's idle assets, before a reverting transaction is built. `inKindRedeem` and `forceWithdraw` keep rejecting vaults with a Midnight adapter with `VaultV2SingleAdapterRequiredError` or `VaultV2UnsupportedExitAdapterError`.
- Add the Vault V2 Midnight adapter ABIs and Base deployment addresses to the SDK facades, plus the shared Midnight tuple ABI literals (`midnightMarketAbi`, `midnightCollateralParamsAbi`, `midnightOfferAbi`) in `morpho-ts` `abis` and the `abis/midnight` subpath.

  `@morpho-org/blue-sdk-viem` now peers `@morpho-org/morpho-ts` at `^4.2.0-0` (4.2.0 and its `4.2.0-next` prereleases, within 4.x). Morpho-ts 3.x, 4.0.x and 4.1.x are no longer accepted because they lack the new Midnight ABIs.

  Projects still on `@morpho-org/blue-sdk` 7.x/8.0.x or `@morpho-org/morpho-ts` 3.x/4.0.x/4.1.x should pin `@morpho-org/blue-sdk-viem@~7.0`. The 7.0.x line is the last to accept these ranges.

### Patch Changes

- Delegate Midnight position accrual to `MidnightPositionLib` from morpho-ts. `InvalidPositionAccrualTimestampError`, `InvalidPositionLossFactorError` and `InvalidPositionAccrualStateError` are now the morpho-ts classes, re-exported as deprecated aliases (a temporary exception to the rule against re-exporting morpho-ts primitives); import them from `@morpho-org/morpho-ts`. They will be removed in the next major. morpho-sdk's `InvalidMidnightPosition*Error` facade exports and raw `/midnight/errors` names now come from `@morpho-org/morpho-ts` directly; they are the same classes.

  `@morpho-org/midnight-sdk` now peers `@morpho-org/morpho-ts` at `^4.2.0-0` (4.2.0 and its `4.2.0-next` prereleases, within 4.x); morpho-ts 2.x, 3.x, 4.0.x and 4.1.x are no longer accepted because they lack `MidnightPositionLib`.

- Fix Midnight maker offer-state reads on Tempo and Arc by reading contracts without requiring Multicall3 metadata in the viem chain definition. All reads remain pinned to one block and propagate failures.
- Updated dependencies
  - @morpho-org/blue-sdk-viem@7.3.0-next.0
  - @morpho-org/midnight-sdk@2.4.0-next.0
  - @morpho-org/morpho-ts@4.2.0-next.1
  - @morpho-org/blue-sdk@8.2.0-next.0

## 9.2.0

### Minor Changes

- Penalized Vault V2 reallocation plans now account for BlueBundlesV1 flash-loaning the penalty from Blue's loan-token balance. The optional `blueBalances` input is populated by `getVaultV2BlueReallocationData`. Hand-built data without it uses summed snapshot-market liquidity as a conservative lower bound for sizing only and may make plans larger.
  When Blue's balance is supplied, plans that cannot fund the penalty flash loan, an earlier market-sourced withdrawal, or the final transfer now throw `InsufficientSharedLiquidityError` instead of returning a plan that reverts.
  Borrow and withdraw plans that otherwise cover their shortfall but whose planned penalty exceeds the operation amount now throw `InputExceedsMaxError`.
  `InsufficientSharedLiquidityError.params.shortfall` now reports the reallocated assets the operation requires, comparable to `available`, and includes Blue's balance deficit when `blueBalances` is supplied.
- Check sender-granted Midnight `setIsAuthorized` grants against `limits.approvals` in `evm-simulation`, throwing `UnexpectedMidnightAuthorizationError` for grants outside the derived and explicit allowlist. Add `midnightEventsAbi` to `midnight-sdk` and the `morpho-sdk/abis` facade.
- Support EcrecoverAuthorizer authorization signatures in EVM simulation.
- Re-exports `DEAD_ADDRESS` from `@morpho-org/morpho-sdk/constants` and `@morpho-org/morpho-sdk/blue/constants`.
- Rejects snapshot-taking supply and deposit flows into targets without a sufficient dead deposit, to protect against share-price inflation in nearly empty markets and vaults.

  - Blue `supply` adds a protected overload taking `marketData` (fetch it with `getMarketData()`); it throws `MarketIdMismatchError` when the snapshot belongs to another market. The snapshot-free overload is deprecated but keeps working without dead-deposit protection for one minor; removal requires the next major.
  - Blue `supply` with `marketData`, Vault V1 and V2 `deposit`, Vault V1 `migrateToV2` (target vault) and Midnight `supplyBlueMakeLend` (parking market) throw `InsufficientDeadSharesError` when the target, or a market or Vault V1 it can allocate to, fails the rule, and `MissingDeadSharesDataError` when the snapshot lacks dead-share data. Hand-built or API-sourced snapshots now fail closed; fetch them with `@morpho-org/blue-sdk-viem`.
  - `supplyBlueMakeLend` no longer throws `EmptyBlueParkingMarketError`; the class stays exported and is deprecated.
  - Adds the pure validators `validateBlueMarketDeadShares`, `validateVaultV1DeadShares` and `validateVaultV2DeadShares`, and the thresholds `MIN_DEAD_SHARES` (1e9) and `MIN_VAULT_V2_DEAD_ASSETS` (1e6).
  - `@morpho-org/wdk-protocol-lending-morpho-evm` re-exports `InsufficientDeadSharesError` and `MissingDeadSharesDataError`, which `supply` now throws.

### Patch Changes

- Add the optional `IAccrualVaultV2Adapter.pendingAllocationIncrease` method, implemented by the Morpho Market V1 adapters and the Vault V1 adapter. Vault V2 `maxDeposit` now counts pending liquidity-adapter interest in cap headroom as of the vault's accrual timestamp.
- Updated dependencies
  - @morpho-org/midnight-sdk@2.3.0
  - @morpho-org/blue-sdk-viem@7.2.0
  - @morpho-org/blue-sdk@8.1.0

## 9.1.0

### Minor Changes

- The `MorphoBlue` constructor and the Blue action builders (`blueSupply`, `blueSupplyCollateral`, `blueBorrow`, `blueSupplyCollateralBorrow`, `blueRepay`, `blueWithdrawCollateral`, `blueRepayWithdrawCollateral`, `blueWithdraw`, `blueRefinance`) now throw `MarketIdMismatchError` when a `MarketParams` `id` does not hash from its tuple fields, matching the existing check in `client.morpho.blue(...)`. Previously such an object made the action metadata name one market while the calldata targeted another.
- Add an optional `timestamp` to `VaultV2BlueReallocationData` and keep the fetched block timestamp on snapshots from `getVaultV2BlueReallocationData`, so planning without `options.timestamp` runs at the fetched block by default.
- Reject Midnight sell offers that send seller proceeds to the zero address:

  - `MidnightApi.fetchBookQuote`, `fetchBookTakeableOffers` and `fetchTakeableOffers` (static and instance) throw `InvalidMidnightApiResponseError` when a returned sell offer has `receiverIfMakerIsSeller` set to `zeroAddress`.
  - `takeLend` and `takeRepayWithdrawCollateral` (entity methods and `midnightTakeLend` / `midnightTakeRepayWithdrawCollateral` builders) throw the new `MidnightTakeableOfferZeroSellerReceiverError` for such an offer.

  With a token that accepts transfers to the zero address, taking such an offer burned the taker's principal while the protocol still recorded the position.

- Use free Vault V2 liquidity before penalized reallocations and size penalized legs to the remaining shortfall. Add a `refinance` operation (`amount`, optional WAD-scaled `referralFeePct`) to Vault V2 reallocation planning; destination debt includes the referral fee and planned allocator penalties.
- `getPermit2PermitTypedData` now throws `Permit2ExpirationOutOfRangeError` when `expiration` is not an integer in the uint48 range, instead of silently capping it. Omitting `expiration` still signs the maximum uint48.

### Patch Changes

- Clarify that `loanAssets` in `makeLend` and `makeRepay` is only the minimum Midnight allowance `getRequirements()` checks; signed offer caps bound fills.
- MidnightApi takeable offers (`fetchBookTakeableOffers`, `fetchTakeableOffers`, `fetchBookQuote`) now return the embedded offer market's collaterals in canonical order, so offers forwarded to MidnightBundlesV2 take actions no longer revert with InconsistentMarket when the API lists collaterals out of order.
- `MorphoVaultV2.forceRedeem` now copies its `deallocations` and `redeem` inputs when the handle is created, so changes made before `buildTx()` are not encoded.
- `fetchAccrualVaultV2` now pins its sequential fallback reads (`deployless: false`, or after an eligible deployless failure) to one block when no `blockNumber` and no non-`"latest"` `blockTag` is passed, so the returned `AccrualVaultV2` is block-consistent. This costs one extra `eth_blockNumber` call on that path; the default deployless read is unchanged.

  `MorphoVaultV2.getData` with `supportDeployless: false` gets the same block-consistent snapshot, so `forceWithdraw` derives its `minSharePriceE27` from one block.

  WDK Vault V2 flows with `supportDeployless: false` get the same block-consistent snapshot.

- No-op Vault V2 operation planning now returns a post-state accrued to the requested timestamp instead of the input snapshot.
- Updated dependencies
  - @morpho-org/midnight-sdk@2.2.1
  - @morpho-org/blue-sdk-viem@7.1.0
  - @morpho-org/blue-sdk@8.0.2

## 9.0.0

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

## 8.4.0

### Minor Changes

- Expose native funding amount in Midnight maker action metadata.
- Midnight builders and entity methods reject a zero account and report encoding failures as typed errors, and every SDK error class sets a stable `name`:

  - Midnight entity methods other than `cancelOffers`, `supplyCollateral` and `redeem` throw `MidnightZeroAccountError` when `accountAddress` is the zero address, and `getMidnightApprovalRequirements` / `getMidnightAuthorizationRequirement` throw it for a zero `owner`. Every direct builder with an `onBehalf` (`midnightSupplyCollateral`, `midnightRedeem` and now `midnightSetIsAuthorized`) throws `MidnightZeroOnBehalfError` for a zero `onBehalf`, as do `MorphoMidnight.redeem` and both `getRequirements()` and `buildTx()` of `MorphoMidnight.supplyCollateral` for a zero `accountAddress`. `cancelOffers` throws `MidnightInvalidAccountAddressError` when `accountAddress` is malformed or zero. Midnight reverts `Unauthorized()` for these transactions.
  - Midnight action builders, `MorphoMidnight` methods and `getMidnightApprovalRequirements` / `getMidnightAuthorizationRequirement` throw `MidnightCalldataEncodingError` (viem's error kept as `cause`) instead of raw viem errors for malformed `bytes32`, out-of-range integers, unencodable offers or markets, and malformed addresses, including mixed-case addresses with invalid checksums. `error.input` names what failed: the contract function, `"offers"` (offer-tree hashing), `"marketId"` (market-id hashing) or the name of the malformed address input, such as `"accountAddress"`, `"onBehalf"`, `"owner"`, `"receiver"`, `"collateralReceiver"`, `"referralFeeRecipient"`, `"market.midnight"`, `"authorized"`, `"publication.ratifier"`, `"loanToken"`, `"market.loanToken"`, `"market.collateralParams[i].token"`, `"positionData.user"`, `"spender"` or `"token"` (a token pulled with native funding, or the token checked by `getMidnightApprovalRequirements`). `"blueMarket"` reports the Blue market encoding in `supplyBlueMakeLend`: a malformed address or an out-of-range `lltv`.
  - Every exported SDK error class, including the Blue, Vault and requirement errors and not only the Midnight ones, now sets `.name` to its class name instead of `"Error"`. This is the only change in this release note that reaches beyond Midnight.
  - Midnight JSDoc states that `accountAddress` must send the transaction for flows where Midnight acts on `msg.sender`.

  Code that caught viem's encoding errors from Midnight builders can read `error.cause`; code that compared `error.name` with `"Error"` should use `instanceof` or the class name.

- `PriceRatifierV1` and `RateRatifierV1` now throw `InvalidOfferGroupError` from `buildDescriptor`, and from `buildProof`, `ratifierData` and `ratify` for raw leaf input, when an explicitly grouped offer breaks `OfferUtils.validateOfferGroup` rules, such as mixing unit and asset caps. Such groups were never valid: all their leaves share one onchain consumed counter. In `@morpho-org/morpho-sdk`, `MorphoMidnight.getOffersData` and the maker flows (`makeLend`, `makeBorrow`, `supplyBlueMakeLend`, `makeWithdraw`, `makeRepay`, `supplyCollateralMakeBorrow`) throw it as `InvalidMidnightOfferGroupError` when given a priceV1/rateV1 `Tree.create` request.

### Patch Changes

- Midnight sell docs now state that an assets-target sell pays the receiver exactly `target.assets` and adds the referral fee on top.
- Remove a redundant receiver address check from the Midnight `takeBorrow` and `supplyCollateralTakeBorrow` builders; behavior is unchanged.
- Updated dependencies
  - @morpho-org/midnight-sdk@2.2.0

## 8.3.0

### Minor Changes

- `midnightSupplyCollateral` and `midnightRedeem` (and `MorphoMidnight.supplyCollateral` / `redeem`) now throw the new `MidnightZeroOnBehalfError` when `onBehalf` is the zero address. For `redeem` with a zero `onBehalf` and no `receiver`, this replaces the `MidnightZeroReceiverError` previously thrown for the defaulted zero receiver.

### Patch Changes

- Add X Layer (chain id 196) to the shared chain and address registries.

  Register the `ChainId.XLayerMainnet` enum member, its explorer and native-currency (OKB) metadata, and its era-3 Morpho Blue, AdaptiveCurveIrm, bundles (VaultBundlesV1, VaultExitBundlesV1, BlueBundlesV1), BluePublicAllocator, VaultV2, adapter-factory, registry and oracle-factory addresses (sourced from the `morpho-org/deployments` address book), plus Permit2 and the WOKB wrapped-native token, with their deployment blocks.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entry.

- Updated dependencies
  - @morpho-org/morpho-ts@4.1.0

## 8.2.0

### Minor Changes

- Blue action metadata now exposes `args.referralFeeAssets`: the exact loan-token referral-fee amount the encoded BlueBundlesV1 call charges. `blueSupply` reports the fee deducted from `assets` before supplying (`floor(assets * referralFeePct / WAD)`); `blueSupplyCollateral`, `blueBorrow` and `blueSupplyCollateralBorrow` report the fee deducted from net borrow proceeds (`floor((borrowAssets - reallocationPenaltyAssets) * referralFeePct / WAD)`); `blueWithdraw` reports it only in exact-assets mode (omitted in exact-shares mode, where the withdrawn amount is resolved at execution); `blueRepay` / `blueRepayWithdrawCollateral` report it only for an exact-assets repay (`repayAssets > 0n`, omitted in exact-shares mode or when there is no repay leg). `@morpho-org/evm-simulation`'s `toSimulationLimits` consumes this metadata.
- Midnight take flows now reject, before building, takes that `MidnightBundlesV2` would always revert:

  - `takeLend`, `takeBorrow`, `takeWithdraw`, `supplyCollateralTakeBorrow` and `takeRepayWithdrawCollateral` throw `MidnightTakeableOffersNotFillableError` when every offer is expired, cannot start before the deadline, was made by `accountAddress`, has a `continuousFeeCap` below the market fee, has zero units, has a tick outside `[0, MAX_TICK]`, is a buy offer with a non-zero `receiverIfMakerIsSeller`, or would open debt after maturity with no credit left to sell, and the flow has no withdraw or repay fallback, or every offer is dropped as described below (assets targets on buys, any target on sells), even when a withdraw or repay fallback exists. They throw `MidnightTakeTargetUnreachableError` when the offers plus that fallback cannot hold the target's units or a buy assets target's `minUnits`, or a buy units target's `maxBuyerAssets` cannot pay the cheapest fill plus the referral fee.
  - `takeLend` and `takeRepayWithdrawCollateral` throw `MidnightContinuousFeeAboveMaxError` when `maxContinuousFee` is below `marketData.continuousFee`, and on an assets target drop sell offers whose tick is outside `[0, MAX_TICK]` or whose buyer price is zero or above one, which used to revert the whole bundle with `Panic(0x12)` or `PriceGreaterThanOne()`.
  - `takeBorrow`, `takeWithdraw` and `supplyCollateralTakeBorrow` drop buy offers whose tick is outside `[0, MAX_TICK]`, whose price is zero, or whose price stays below the settlement fee until the deadline (at or below it on an assets target), which used to revert the whole bundle with `Panic(0x12)` or an arithmetic underflow.
  - `takeRepayWithdrawCollateral` and `repayWithdrawCollateral` throw `MidnightRepayExceedsDebtError` when the repay target exceeds `positionData.debt`; a full `repayWithdrawCollateral` throws `MidnightTakeTargetUnreachableError` when `maxBuyerAssets` is below the debt.
  - The `midnightTakeBorrow`, `midnightTakeWithdraw` and `midnightSupplyCollateralTakeBorrow` builders throw `MidnightTakeTargetUnreachableError` when `minSellerAssets` exceeds `units` minus the referral fee, or `maxUnits` is below `assets` plus the referral fee.

  Each check uses only the inputs, the market and position snapshots, and the current time; offers that are dead while another offer can fill are still passed through.

### Patch Changes

- Operation reallocation plans now treat idle legs that together take (nearly) all of a source vault's idle, within `allocatorCapHeadroom`, as liquidity-bound like a leg filling an allocator cap. A borrow or withdrawal without shortfall whose plan draws only on such idle no longer plans it. When other vaults' legs stay unbound, the reduced plan can still take that idle.

## 8.1.0

### Minor Changes

- `midnightCancelAndMake` snapshots its inputs, including `collateral.market`, and rejects malformed or oversized payloads and non-32-byte roots, publication groups, cancellation groups, Blue callback salts, and root-signature `r`/`s` with `InvalidMidnightHexInputError`. `MorphoMidnight.cancelOffers` rejects malformed or zero `accountAddress` values with `MidnightInvalidAccountAddressError`.
- Midnight maker flows and `getOffersData` accept `validation: false` to skip the Midnight mempool validation API call; local maker checks still run.

## 8.0.0

### Major Changes

- Fail closed on missing contract code: Blue, VaultV1 and VaultV2 `getRequirements()` now throw `MissingContractCodeError` when a registered bundles or protocol target holds no code, and `simulate()` rejects calldata transactions to code-less addresses with `SimulationValidationError` before `eth_simulateV1`. `@morpho-org/test` classifies the new error as `config`, `classifyError` now maps `BlacklistViolationError` to `config` and `ConsumerLimitViolationError` to `revert` where both were previously `unknown`, and `createMockClient` now answers `eth_getCode` with non-empty bytecode by default. `getBundlesTokenRequirements`, `getVaultBundlesSharesRequirements` and `getBlueAuthorizationRequirement` accept an optional `now` timestamp override for their deadline checks and pass it through to the signature encoders; `resolveBundlesTokenRequirements`, `encodeErc20Permit`, `encodeErc20Permit2SignatureTransfer`, `encodeVaultSharesPermit` and `encodeBlueSignatureAuthorization` accept the same optional `now` (additive). Migrate with packages/morpho-sdk/MIGRATION-v7-to-v8.md.
- An RPC endpoint connected to the wrong chain now fails closed instead of serving another chain's state.

  - `@morpho-org/morpho-sdk`: entity reads (`getMarketData`, `getPositionData`, `getVaultV2BlueReallocationData`, `getData`, `supplyBlueMakeLend`) and requirement resolvers (`getRequirements()`, `getBundlesTokenRequirements`, `getUnusedPermit2Nonce`, `getBlueAuthorizationRequirement`, the Midnight requirement resolvers and the exported `encodeErc20Permit`) each send their own uncached `eth_chainId` request (a `getRequirements()` that runs several of these resolvers sends one request per resolver) and throw `ChainIdMismatchError(observed, expected)` before any state read when the endpoint serves another chain. Previously only `client.chain?.id` was compared. The new `validateClientChainId(client, chainId)` performs both checks and is available from the `morpho-sdk/utils` subpath. Synchronous builders (`buildTx`) still compare only the declared chain. Breaking: these calls can now throw `ChainIdMismatchError` for the RPC's chain and viem errors from `eth_chainId`; migrate with packages/morpho-sdk/MIGRATION-v7-to-v8.md.
  - `@morpho-org/evm-simulation`: after an `RpcTransportError` from the block lookup, metadata reads or `eth_simulateV1`, or a `SlippageCheckUnavailableError` from quoted-asset resolution or a failed planned state read parsed by `executePlan`, `simulate()` probes `eth_chainId` once and throws `InvalidChainIdError` when the endpoint serves another chain (for example a `blockNumber` or `block` above that chain's head). A successful simulation still sends no `eth_chainId` request.

- `fetchToken` no longer defaults `decimals` to 0: it throws `UnknownTokenError` when `decimals()` is absent or out of range, and propagates transport errors from every metadata read instead of returning undefined fields. `getPermitTypedData` throws `MissingPermitDomainNameError` when neither `name()` nor `eip712Domain()` is available. `name`, `symbol` and `eip712Domain` resolve to `undefined` only on revert or no code; a malformed `eip712Domain()` or `bytes32` result throws the new `MalformedTokenMetadataError`. With `useSimplePermit`, transport errors from the ERC-2612 `nonces()` probe now propagate; fallback is limited to recognized reverts or undecodable return data. Adds the `isUndecodableResultError` helper. Migrate with packages/blue-sdk-viem/MIGRATION-v6-to-v7.md, packages/morpho-sdk/MIGRATION-v7-to-v8.md and packages/wdk-protocol-lending-morpho-evm/MIGRATION.md.
- Midnight `takeWithdraw` (entity method and the `midnightTakeWithdraw` builder) now throws `MidnightZeroReceiverError` when `receiver` is the zero address, instead of building a transaction that sends the withdrawn loan assets to `0x0`. See MIGRATION-v7-to-v8.md.
- Midnight `takeBorrow`, `supplyCollateralTakeBorrow`, `takeRepayWithdrawCollateral`, and
  `repayWithdrawCollateral` now require `positionData` and `collateralPrices` for buffered health
  checks using the SDK's fixed `DEFAULT_LLTV_BUFFER`. They can throw
  `BorrowExceedsSafeLtvError`, `WithdrawMakesPositionUnhealthyError`, `WithdrawExceedsCollateralError`,
  `MissingMarketPriceError`, `UnknownCollateralIndexError`, `AccrualPositionUserMismatchError`, and
  `MarketIdMismatchError`. See
  `packages/morpho-sdk/MIGRATION-v7-to-v8.md`.

  Before: `takeBorrow({ marketData, target, ... })`
  After: `takeBorrow({ marketData, positionData, collateralPrices, target, ... })`

### Minor Changes

- Midnight `redeem` now checks `units`, and picks its default face value, after applying realized losses and continuous fees accrued since the `positionData` snapshot, instead of building a transaction that reverts with `Panic(0x11)`. Inconsistent hand-built snapshots now throw `InvalidMidnightPositionLossFactorError` or `InvalidMidnightPositionAccrualStateError`.
- Reject out-of-range Midnight amounts and collateral totals, and cap Midnight referral fees at 10% with `MidnightReferralFeePctExceededError`.
- Midnight `makeLend`, `makeBorrow`, `supplyBlueMakeLend`, `makeWithdraw`, `makeRepay`, `supplyCollateralMakeBorrow`, `repayWithdrawCollateral`, and `cancelOffers` now throw `ExpiredDeadlineError` when `deadline` is at or before the current time, before any API read, instead of building a transaction that reverts with `DeadlinePassed()`. A zero or negative `deadline` on these methods now throws `ExpiredDeadlineError` instead of `NonPositiveInputError`. Transaction builders stay clock-free.
- Midnight maker flows now throw typed errors before publication for expired offers, expiries after maturity, exhausted offer groups, inaccessible ticks, market fees above an offer's cap, zero-price sells, unreachable Rate V1 bounds, reduce-only offers without debt or credit, and invalid uncreated-market maturity, LLTV, liquidation cursor, or oracle settings. `makeLend`, `makeBorrow`, `makeWithdraw`, `makeRepay`, and `supplyCollateralMakeBorrow` also reject offers with a nonzero callback, and every maker flow rejects wrong-side offers before calling the mempool API. This affects `getOffersData`, `makeLend`, `makeBorrow`, `supplyBlueMakeLend`, `makeWithdraw`, `makeRepay`, and `supplyCollateralMakeBorrow`.
- Adds `OfferUtils.onchainHash`, `OfferUtils.onchainHashStruct`, and `Offer#onchainHash`: the `keccak256(abi.encode(offer))` hash Midnight emits in `Take` and uses to identify offers on-chain, distinct from `OfferUtils.hash`.
- Midnight builders and their `MorphoMidnight` entity methods now reject receivers that strand funds permanently. `midnightTakeBorrow`, `midnightSupplyCollateralTakeBorrow`, `midnightTakeWithdraw`, `midnightTakeRepayWithdrawCollateral`, `midnightRepayWithdrawCollateral`, `midnightRedeem`, `midnightTakeLend`, throw `MidnightContractReceiverError` when `receiver`, `collateralReceiver` (with withdrawals), or `referralFeeRecipient` (with a positive fee) is a Midnight protocol contract (`midnight`, `midnightBundlesV2`, `midnightBlueBuyCallbackFactory`, `midnightMempool`, `ecrecoverRatifier`, `ecrecoverAuthorizer`, `setterRatifier`, `priceRatifierV1`, `rateRatifierV1`) or a market loan/collateral token contract. `midnightRedeem` and `MorphoMidnight.redeem` additionally throw `MidnightZeroReceiverError` for a zero `receiver`, and `MorphoMidnight.redeem` now builds its transaction eagerly so these errors throw on the method call.
- Export `isContractRevertError`, `catchRevertOnly`, and `isTransportError` from `blue-sdk-viem`, and re-export them from the `morpho-sdk` `/blue/utils` and `/utils` subpaths.

  Fetchers that previously returned partial entities when RPC infrastructure failed now reject with the original viem error. For transport failures, its cause chain contains `HttpRequestError`, `TimeoutError`, `LimitExceededRpcError`, `SocketClosedError`, or `WebSocketRequestError`; use `isTransportError` to detect them. Deployless reads no longer fall back after transport errors.

- Midnight `repayWithdrawCollateral` and `takeRepayWithdrawCollateral` (entity methods and the `midnightRepayWithdrawCollateral` / `midnightTakeRepayWithdrawCollateral` builders) now throw `MidnightZeroReceiverError` when collateral withdrawals are requested and `collateralReceiver` is the zero address, instead of building a transaction that transfers the collateral to `0x0`. Calls without withdrawals still accept a zero receiver. `MidnightZeroReceiverError.field` is widened from `"receiver"` to `"receiver" | "collateralReceiver"`; code that switches exhaustively on `field` must handle the new value.

### Patch Changes

- Vault V1 `inKindRedeem` and Vault V2 `inKindRedeem` and `forceWithdraw` `getRequirements()` now read allowances, nonces and balances with separate `eth_call`s instead of viem `multicall`. They no longer throw `ChainDoesNotSupportContract` on chains whose viem definition has no `multicall3` contract, such as Arc.
- Return the caller's average price guard when provided and reject takeable offers whose units exceed their offer `maxUnits`.
- Register the Tempo (chain 4217) `midnight`, `midnightBlueBuyCallbackFactory`,
  `midnightMempool`, `ecrecoverAuthorizer`, `priceRatifierV1` and `rateRatifierV1` deployments
  from morpho-org/deployments address-book.json at commit b2a17f1, with their deployment blocks
  in the registry. The addresses are sourced byte-for-byte from the canonical deployment registry
  and verified on-chain; each deployment block is the first Tempo block with code at that address.
- Updated dependencies
  - @morpho-org/midnight-sdk@2.1.0
  - @morpho-org/blue-sdk-viem@7.0.0
  - @morpho-org/morpho-ts@4.0.1
  - @morpho-org/blue-sdk@8.0.1

## 7.0.0

### Major Changes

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

- Remove MidnightBundles (V1) support: `midnightBundlesAbi` is no longer re-exported, `"midnightBundles"` is dropped from `RequirementSpenderKey` and from the approval, permit and Midnight authorization allowlists, and `UnsupportedErc20ApprovalSpenderError` loses its `midnightBundles` field, and `PermitKind` / `MidnightTokenPermit` are removed (V2 takes no inline token permits). See `MIGRATION-v6-to-v7.md`.
- Publish Midnight maker offers atomically through MidnightBundlesV2. `makeLend`, `makeBorrow`, and `supplyCollateralMakeBorrow` keep their names and publish atomically with optional cancellations. `makeBorrow` uses its existing offers params without collateral; `supplyCollateralMakeBorrow` requires collateral. One transaction cancels the replaced groups under `maxConsumed` guards, activates a PriceRatifierV1 or RateRatifierV1 root, and publishes the payload for `msg.sender`. The pure `midnightCancelAndMake` builder accepts an optional nested publication, including an explicit delegated root signature. The MidnightMempool and SetterRatifier maker routes, Ecrecover offer-root signatures, and their exported types and errors are removed. New errors: `MidnightOfferRatifierMismatchError`, `MidnightReplacementGroupCancelledError`, `EmptyMidnightCollateralSuppliesError`, `MidnightOfferReduceOnlyError`. The three maker methods reject `reduceOnly` offers. See `MIGRATION-v6-to-v7.md`.

  The pure `midnightCancelAndMake` builder accepts only the chain's registered `priceRatifierV1` or `rateRatifierV1` and throws `UnsupportedMidnightAuthorizationTargetError` otherwise; `UnknownMidnightRatifierError` is removed.

  `midnight-sdk` exports the `MidnightBundlesV2` `CollateralTransfer` and `GroupCancellation` struct types; `morpho-sdk` re-exports them from `/midnight/types` and as `MidnightCollateralTransfer`/`MidnightGroupCancellation` from `/types`.

- Midnight `repayWithdrawCollateral` now routes through MidnightBundlesV2 for the sender. It takes `repay: { type: "assets", assets }` (`0n` only withdraws) or `repay: { type: "full", maxBuyerAssets }` (repays the whole debt at execution, pulling the finite `maxBuyerAssets` upfront and refunding the rest, so the sender must hold the full cap; reverts with `Panic(0x11)` if the debt at execution exceeds it), a `collateralWithdrawals` list (`assets: maxUint256` withdraws the whole balance) and an optional `collateralReceiver`. `MidnightRepayWithdrawCollateralAction.args` now exposes `repay` and the withdrawal list. `repayAssets`, `withdrawCollateralAssets`, `collateralIndex` and `onBehalf` are removed. See `MIGRATION-v6-to-v7.md`.
- Route Midnight `takeLend`, `takeBorrow` and `supplyCollateralTakeBorrow` through MidnightBundlesV2 for `msg.sender`. Each takes a `target` union that selects the assets-target or units-target entrypoint (`MidnightBuyTarget` for lends, `MidnightSellTarget` for borrows) instead of `assets`/`minUnits` or `loanAssets`/`maxUnits`; the `taker` input is removed. `takeLend` requires `maxContinuousFee`; all three accept an optional referral fee, and the borrows an optional `receiver`. `supplyCollateralTakeBorrow` takes a non-empty `collateralSupplies` list. Requirements approve tokens to and authorize MidnightBundlesV2. `MidnightCollateralSupply` is removed. See `MIGRATION-v6-to-v7.md`.
- Midnight `getRequirements()` and `getMidnightApprovalRequirements` now return unlimited (`maxUint256`) ERC-20 approvals — capped per token by `MAX_TOKEN_APPROVALS` — instead of the exact pulled amount, because all of an account's offers and bundle calls share one allowance per token. Callers can pass `getRequirements({ approvalAmount })` (or `approvalAmount` on `getMidnightApprovalRequirements`) to set a different allowance.

### Minor Changes

- Add Midnight `makeWithdraw` and `makeRepay` methods for reduce-only lender and borrower limit exits through MidnightBundlesV2. Both preserve the supplied offer tree and reject offers with the wrong side or without reduceOnly. New error: `MidnightOfferNotReduceOnlyError`.
- Add optional native ETH funding to Midnight Bundles V2 flows that pull wNative.
- Add Midnight `takeRepayWithdrawCollateral` and the `midnightTakeRepayWithdrawCollateral` builder: a reduce-only MidnightBundlesV2 buy that repays debt through borrow-side offers, optionally repays the remainder directly (`repayEnabled`), then withdraws collateral.
- Add Midnight `takeWithdraw` and the `midnightTakeWithdraw` builder: a reduce-only MidnightBundlesV2 sell that redeems the sender's credit first, then sells the rest of the target to lend-side offers, without opening debt.
- Reject unsafe Midnight maker offers, non-positive taker bounds, unbounded targets and take deadlines, zero receivers, and take deadlines beyond one hour.
- Add `client.morpho.midnight(chainId).supplyBlueMakeLend`: one MidnightBundlesV2 transaction parks loan assets in a Morpho Blue market for the maker's `BlueBuyCallback` and publishes lend offers funded by it, optionally cancelling replaced groups. Offers must use the derived callback and `abi.encode(blueMarket)` as callback data; markets with no supply shares or parked amounts that would mint zero shares are rejected. `midnightCancelAndMake` accepts `publication.blueSupply`. New exports: `getMidnightBlueBuyCallbackAddress` (computes the maker's callback address offline), `getMidnightBlueBuyCallbackData` (encodes the market params for offer callback data), `blueBuyCallbackFactoryAbi` (`midnightBlueBuyCallbackFactoryAbi` from `@morpho-org/morpho-sdk`), `MidnightSupplyBlueMakeLendParams`, `MidnightBlueSupply`, `MidnightOfferCallbackMismatchError`, `MidnightOfferCallbackDataMismatchError`, `EmptyBlueParkingMarketError`, `ZeroBlueParkingSharesError`.

### Patch Changes

- Register the Tempo (chain 4217) `midnightBundlesV2` deployment from morpho-org/deployments
  address-book.json at commit 357cdff, with its deployment block in the registry. The address is
  sourced byte-for-byte from the canonical deployment registry and verified on-chain; the deployment
  block is the first Tempo block with code at that address.
- Vault V1 and V2 `withdraw().buildTx()` accept a vault-share permit signed for any amount between the share cap and the cap divided by `1 - slippageTolerance`, the same range already accepted for an onchain allowance, so a permit signed against an earlier snapshot stays usable after re-preparing.
- Bump the `zod` dev dependency from 4.4.3 to 4.6.5 to clear three low-severity advisories on 4.4.3. `zod` is only used by the package's tests, so the published package is unchanged.
- Updated dependencies
  - @morpho-org/morpho-ts@4.0.0
  - @morpho-org/blue-sdk@8.0.0
  - @morpho-org/midnight-sdk@2.0.0
  - @morpho-org/blue-sdk-viem@6.2.1

## 6.6.0

### Minor Changes

- [#1273](https://github.com/morpho-org/sdks/pull/1273) [`1e11c9d`](https://github.com/morpho-org/sdks/commit/1e11c9db3f6dd7f961f777a9129727d8625a1720) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Operation reallocation plans no longer fill a BluePublicAllocator target cap. When a plan toward the 90% utilization target would come within `allocatorCapHeadroom` of that cap (new option; `DEFAULT_ALLOCATOR_CAP_HEADROOM` is 1% of the cap), the plan moves only the operation's absolute shortfall, or what vaults below their cap were already moving if that is more. It uses the full cap only when the shortfall needs it. The kept headroom prevents `AbsoluteCapExceeded()` reverts when another allocation of up to that size lands on the market between quote and inclusion. A shortfall-only plan leaves the market fully utilized, so a competing borrow or withdraw landing first can still make it revert.

### Patch Changes

- Updated dependencies [[`a3a136d`](https://github.com/morpho-org/sdks/commit/a3a136d8a75ede41a22db0f9aa0ea308767ceba0)]:
  - @morpho-org/morpho-ts@3.2.1

## 6.5.0

### Minor Changes

- [#1265](https://github.com/morpho-org/sdks/pull/1265) [`a6911ee`](https://github.com/morpho-org/sdks/commit/a6911ee1cd598d5f3c9bbf694f78c4e441c0ccb6) Thanks [@devin-ai-integration](https://github.com/apps/devin-ai-integration)! - `restructure` and `readContractRestructured` now throw named errors instead of a bare `Error`: `UnknownAbiFunctionError` when the ABI has no function with the requested name, `UnnamedAbiOutputsError` when the function's outputs are not all named, and `NonTupleReturnValueError` when the read returns a single value. Each extends `Error` and exposes `functionName`, so existing `catch` blocks keep working; only the message text changes. `morpho-sdk` re-exports the three errors under the same names from `/blue/errors` and `/errors`.

### Patch Changes

- Updated dependencies [[`a6911ee`](https://github.com/morpho-org/sdks/commit/a6911ee1cd598d5f3c9bbf694f78c4e441c0ccb6)]:
  - @morpho-org/blue-sdk-viem@6.2.0

## 6.4.0

### Minor Changes

- [#1186](https://github.com/morpho-org/sdks/pull/1186) [`88e3383`](https://github.com/morpho-org/sdks/commit/88e3383fb3a305afa8322a1eda792ca80f29f3ec) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add EIP-55 helpers `getChecksumAddress`, `isChecksumAddress`, `isAddress` and `InvalidAddressError`, backed by `@noble/hashes` (now a runtime dependency of `@morpho-org/morpho-ts`, at the same `^2.4.0` range as `@morpho-org/blue-sdk`). `registerCustomAddresses` now stores every custom address and unwrapped-token entry in EIP-55 form and throws `InvalidAddressError` for malformed or mis-checksummed inputs, so registry lookups compare canonical strings regardless of caller casing.

  **Behavior change:** `registerCustomAddresses` now throws `InvalidAddressError` for malformed or mis-checksummed mixed-case addresses, and lowercase registrations are returned in EIP-55 casing from registry lookups. Pass valid EIP-55 checksummed or single-case (all-lowercase/all-uppercase) addresses. `InvalidAddressError` is re-exported from `@morpho-org/blue-sdk` and `@morpho-org/morpho-sdk`, and `@morpho-org/blue-sdk` now requires `@morpho-org/morpho-ts@^3.2.0` as a peer dependency.

### Patch Changes

- [#1254](https://github.com/morpho-org/sdks/pull/1254) [`8f6cdad`](https://github.com/morpho-org/sdks/commit/8f6cdad73e43ee680afe5ea6e048195f26a457ce) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Vault V1/V2 `withdraw` and asset-mode Vault V1 `migrateToV2` no longer request a new share approval when the live VaultBundlesV1 allowance is above the computed cap by at most one slippage tolerance (`cap <= allowance <= cap / (1 - slippageTolerance)`). A Safe approval that executes after the app has re-prepared the exit from a fresher vault snapshot previously missed the slightly different cap, so the app kept asking for a new approval. Allowances above that range are still reset to the exact cap, and share-denominated exits (`redeem`, shares-mode `migrateToV2`) still require an exact match.

- Updated dependencies [[`88e3383`](https://github.com/morpho-org/sdks/commit/88e3383fb3a305afa8322a1eda792ca80f29f3ec)]:
  - @morpho-org/morpho-ts@3.2.0
  - @morpho-org/blue-sdk@7.2.0

## 6.3.1

### Patch Changes

- [#1239](https://github.com/morpho-org/sdks/pull/1239) [`e2a77d2`](https://github.com/morpho-org/sdks/commit/e2a77d2c720368df509351fb05eaad9651ff6691) Thanks [@devin-ai-integration](https://github.com/apps/devin-ai-integration)! - Account the target allocation as at least the requested assets after each accepted Vault V2 Blue reallocation leg, so a leg sized to an absolute cap leaves no rounding headroom and the planner no longer emits a 1-wei follow-up leg that reverts with AbsoluteCapExceeded().

  Deposits whose allocation does not increase after rounding are no longer treated as eligible under full absolute or zero relative target caps.

## 6.3.0

### Minor Changes

- [#1230](https://github.com/morpho-org/sdks/pull/1230) [`3c5e1c8`](https://github.com/morpho-org/sdks/commit/3c5e1c84abfc656adcefd8c95a866b153c85029f) Thanks [@devin-ai-integration](https://github.com/apps/devin-ai-integration)! - Reserve a forward interest-accrual buffer (`capAccrualBuffer` option, default 2h; `0n` restores the previous sizing) when planning Vault V2 Blue reallocations: target-market absolute and relative cap checks account for interest the vault's existing allocation accrues before inclusion, including source-position interest on cap ids shared with the target for market-source reallocations, with reserves carried across every leg of a multi-leg plan, so transactions included after the quote block no longer revert with `AbsoluteCapExceeded`. Default reallocation amounts are slightly smaller when a cap binds. Adds `DEFAULT_CAP_ACCRUAL_BUFFER`.

## 6.2.0

### Minor Changes

- [#1202](https://github.com/morpho-org/sdks/pull/1202) [`dbde9b9`](https://github.com/morpho-org/sdks/commit/dbde9b9a6570d83fc7e4e669ac04723a49874506) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarketParams` and `fetchMarket` (and callers that go through them) now throw `MarketParamsIdMismatchError` when RPC-returned market params do not hash to the requested id; all-zero params for uncreated markets remain accepted. Markets built directly from Vault V2 deployless query results are not covered by this check yet. `morpho-sdk` re-exports the error as `MarketParamsIdMismatchError` from `/blue/errors` and `BlueMarketParamsIdMismatchError` from `/errors`.

### Patch Changes

- [#1198](https://github.com/morpho-org/sdks/pull/1198) [`919e159`](https://github.com/morpho-org/sdks/commit/919e159e3fda3b1f79e924f9d296241cdb851c84) Thanks [@devin-ai-integration](https://github.com/apps/devin-ai-integration)! - Move `zod` from runtime `dependencies` to `devDependencies`; it is only used by the test environment loader, so consumers no longer install it.

- Updated dependencies [[`dbde9b9`](https://github.com/morpho-org/sdks/commit/dbde9b9a6570d83fc7e4e669ac04723a49874506)]:
  - @morpho-org/blue-sdk-viem@6.1.0

## 6.1.0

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

- Updated dependencies [[`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723), [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723), [`9ac0ea5`](https://github.com/morpho-org/sdks/commit/9ac0ea55b93225a62ddeabb1c625064319be728d), [`5894246`](https://github.com/morpho-org/sdks/commit/5894246106cab21e635848d82720ad080bf2b8d5), [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723), [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723), [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723)]:
  - @morpho-org/midnight-sdk@1.8.0
  - @morpho-org/morpho-ts@3.1.0
  - @morpho-org/blue-sdk@7.1.0

## 6.0.0

### Major Changes

- [#1064](https://github.com/morpho-org/sdks/pull/1064) [`6fa3c54`](https://github.com/morpho-org/sdks/commit/6fa3c54245c3c762d6df0bc74028cc9a4630afeb) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Resolve the Permit2 SignatureTransfer nonce automatically in `getBundlesTokenRequirements` (and every entity `getRequirements()`) when no `permit2Nonce` is passed, using the lowest unused nonce from `getUnusedPermit2Nonce`. `getRequirements()` now throws `NoUnusedPermit2NonceError` (when every nonce is consumed) instead of the removed `MissingPermit2SignatureTransferNonceError` / `MissingPermit2TransferFromNonceError`.

  The WDK adapter's `get*Requirements` and `prepareSupply(...).getRequirements` inherit the default nonce resolution; `permit2Nonce` in `RequirementOptions` is now optional and its docs are updated accordingly.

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

- [#990](https://github.com/morpho-org/sdks/pull/990) [`b8c944c`](https://github.com/morpho-org/sdks/commit/b8c944c44251c48985cb7411310884eb2548208c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Route the established Blue refinance flow through BlueBundlesV1 as a full compatible-position
  migration. Replace partial migration inputs while preserving the method and builder names.
  `userAddress` identifies the intended transaction sender and, when used, Morpho authorization
  signer. The migration operates on the `msg.sender` position, so on-behalf refinance is no longer
  supported. Builders cannot enforce this alignment because `userAddress` is not encoded in calldata.
  The v5 partial-migration error classes (`BorrowAmountAndSharesExclusiveError`,
  `RefinanceExceedsCollateralError`, `RefinanceExceedsBorrowSharesError`,
  `RefinanceExceedsBorrowAssetsError`, `RefinanceSharesMissingBorrowAssetsError`) are removed in v6.
  These classes shipped without a published deprecation window. Their removal is an intentional,
  one-time lifecycle deviation because partial and collateral-only refinance modes no longer exist;
  consumers pattern-matching them must remove those branches or stay on v5.

- [#989](https://github.com/morpho-org/sdks/pull/989) [`9687977`](https://github.com/morpho-org/sdks/commit/9687977607b85c4db8a2a91e61e50facb6f30cc9) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Route the established Blue supply and withdraw flows directly through BlueBundlesV1. Update their
  inputs, requirement targets, and transaction metadata while preserving method and builder names.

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

- Route the referral-fee, deadline, and ECDSA-signature guards shared by the direct BlueBundlesV1 writes and the VaultExitBundlesV1 force withdrawal through single helpers instead of per-call-site copies.

  The referral-fee failure mode is one canonical class — `ReferralFeeRecipientMissingError` — because both peripheries transfer the fee unconditionally. `validateReferralFee` owns the `[0, WAD)` bound (throwing `ReferralFeePctExceededError`) plus the recipient check, `validateDeadline` owns the positive-`uint256` deadline bound, and the shared `normalizeBundlesSignature` owns the 64-byte EIP-2098 / 65-byte parse and the `yParity` → `v` widening for every periphery permit and authorization struct. The three remaining hand-rolled `uint256` bounds (`blueSupply`'s `assets`, and the fixed-bundles token requirement resolver's `amount` and `permit2Nonce`) now call the existing `validateUint256Field` like their siblings.

  Beyond the referral-fee error's canonical rename and removal of its legacy alias, encoded calldata and requirement shapes are unchanged, with one deliberate behavior addition: `vaultV1InKindRedeem` and `vaultV2InKindRedeem` had no upper bound on `deadline` at all, so routing them through the shared guard means an out-of-`uint256` deadline now throws `InputExceedsMaxError` instead of viem's `IntegerOutOfRangeError` at encode time, matching their `vaultV2ForceWithdraw` sibling on the same periphery.

  `MorphoVaultV1.inKindRedeem`, `MorphoVaultV2.inKindRedeem`, and `MorphoVaultV2.forceWithdraw` apply the same bound at handle creation, and `MorphoVaultV2.forceWithdraw` extends it to `exitAssets` and to the effective `minSharePriceE27` (supplied or derived). Previously each entity checked only that the deadline was in the future, so an out-of-`uint256` override was accepted and could walk a caller through a vault-share approval or an EIP-712 permit before `buildTx()` finally refused to encode it.

  That also reclassifies one error on those three methods: a non-positive `deadline` now throws `NonPositiveInputError` where it previously threw `ExpiredDeadlineError`. The contracts read `0` as "unset" rather than "expired", and the underlying actions already classified it this way, so the handles now agree with them. Pattern-match on `NonPositiveInputError` for a zero or negative deadline.

  The derived Vault V2 force-withdraw share allowance is saturated at `maxUint256`. A very small accepted price floor scaled it past the ABI slot, and because the approval encoder clamps what it emits, the requirement sat permanently above any allowance a user could grant — so `getRequirements()` returned the same approval forever.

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

- [#1067](https://github.com/morpho-org/sdks/pull/1067) [`f5f0acb`](https://github.com/morpho-org/sdks/commit/f5f0acbb5c9d05dd08f64e411884d1b89f5c876e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Expose the EIP-712 payload of every signature `Requirement` as `action.typedData`, so integrators
  can inspect or display the exact typed data before it is signed by the built-in
  `Requirement.sign(client, userAddress)`.

  Each signable requirement action — ERC-2612 permit (`PermitAction`), Permit2 SignatureTransfer
  (`Permit2SignatureTransferAction`), Morpho authorization (`AuthorizationAction`), and the Midnight
  offer-root (`MidnightOfferRootSignatureAction`) — now carries a `typedData` field holding the exact
  viem `TypedDataDefinition` that `sign()` signs. On the `Requirement` returned by `getRequirements()`
  the field is typed as required (`RequirementTypedData`) so
  `requirement.action.typedData` type-checks under strict TypeScript; it stays optional on the
  standalone action interfaces so hand-built action metadata (e.g. test fixtures) need not supply it.
  The payload is deep-frozen.

  Because the permit/authorization payload embeds the owner, and it is now built when the requirement
  is created, two low-level exported encoders take a new required `owner` parameter:
  `encodeErc20Permit` and `encodeBlueSignatureAuthorization`. Their `sign()` now also rejects a signer
  that differs from `owner`. All in-SDK requirement resolvers already supply the owner, so high-level
  flows are unaffected.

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

- [#1000](https://github.com/morpho-org/sdks/pull/1000) [`5b2009e`](https://github.com/morpho-org/sdks/commit/5b2009eb27dbe6bed0b1a10dacb3715b3ac64c91) Thanks [@jinmel](https://github.com/jinmel)! - Route Vault V1 and Vault V2 share redemptions and Vault V1-to-V2 migrations through VaultBundlesV1 with exact share requirements, referral fees, deadlines, and destination price protection.

  Snapshot redemption shares and owner at handle creation so later input mutations cannot change the transaction or invalidate its approval or permit requirements.

  Refresh redemption allowances and permit nonces on every requirements call, discard stale permits after satisfied requirements, and snapshot migration identities and permit domains at handle creation.

- [#999](https://github.com/morpho-org/sdks/pull/999) [`daf9eeb`](https://github.com/morpho-org/sdks/commit/daf9eebf1f01e2509fba9f41cf1b5f69461cc57c) Thanks [@jinmel](https://github.com/jinmel)! - Route Vault V1 and Vault V2 asset withdrawals through VaultBundlesV1 with exact share-allowance requirements, deadline-aware share caps, referral fees, and reusable prepared withdrawal handles. The share allowance is the only onchain cap on the burn, so an allowance that does not equal the derived cap — including a larger leftover approval — is replaced instead of reused, and `getRequirements()` re-reads the live share allowance and re-validates the deadline on every call, so an approval executed between calls is no longer reported as outstanding. The WDK adapter forwards its configured `slippageTolerance` to vault withdrawals, and its immediate `withdraw(options)` now resolves that requirement before submitting, throwing the new `UnresolvedVaultWithdrawRequirementsError` unless the exact allowance is already in place.

  WDK prepared withdrawals recheck the live provider chain before resolving requirements, quoting, or submitting. Unsigned withdrawal quotes validate the exact share allowance before estimating gas and throw `UnresolvedVaultWithdrawRequirementsError` when it is missing or oversized. Satisfy the requirements and quote through the same prepared handle, passing its signed share permit when using signatures.

  Prepared withdrawal requirements expose only approvals or ERC-2612 permits, so signed requirements can be passed directly to `submit` and `quote` without narrowing a legacy Permit2 union.

  Withdrawal builders reject asset amounts above uint256 with `InputExceedsMaxError` before encoding. WDK withdrawal options are readonly, including their inherited fields.

  Vault withdrawal entities also reject amounts above uint256 before creating a handle or reading requirements. Each handle captures the requested amount and share owner at creation, so later mutation of the caller's options cannot change the approved cap, permit owner, or encoded withdrawal.

  WDK withdrawal requirements expose the named `VaultSharesApprovalOrSignatureRequirement` type. Recipient and vault-asset mismatches throw the existing `AddressMismatchError` and `VaultAssetMismatchError` classes, respectively; both are re-exported from the WDK adapter for typed error handling.

- [#957](https://github.com/morpho-org/sdks/pull/957) [`8bfc8b3`](https://github.com/morpho-org/sdks/commit/8bfc8b38b641ec2b21ceb2e6f3533ffbc8166bc7) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Migrate Vault V2 `forceWithdraw` from `VaultV2.multicall` to `VaultExitBundlesV1`.

  `vaultV2ForceWithdraw` and `MorphoVaultV2.forceWithdraw` now encode
  `vaultExitBundlesV1ForceWithdrawVaultV2` instead of a `VaultV2.multicall` of caller-supplied
  `forceDeallocate` calls. The contract computes its own deallocations by walking the adapter's market
  list, withdraws the vault's idle assets and liquidity-adapter liquidity without a penalty first, and
  bounds the realized exit share price. `forceRedeem` is unchanged and stays on the vault multicall.

  **Breaking changes**

  - `MorphoVaultV2.forceWithdraw` takes `{ exitAssets, vaultData, userAddress, adapter?, deadline?,
slippageTolerance?, minSharePriceE27?, referralFeePct?, referralFeeRecipient? }` instead of
    `{ deallocations, withdraw: { amount }, userAddress }`. `vaultData` is now required.
  - It returns an `ActionOutput` — `{ getRequirements(), buildTx(signatures?) }` — instead of
    `{ buildTx() }`. `buildTx` stays synchronous.
  - **`exitAssets` is penalty-inclusive**, where `withdraw.amount` was the net payout. The assets
    delivered are `assetsToWithdraw + floor((exitAssets - assetsToWithdraw) * WAD / (WAD + penalty))`
    minus the referral fee. Use the new `previewVaultV2ForceWithdraw` to quote the split.
  - `tx.to` is now VaultExitBundlesV1 rather than the vault.
  - **New prerequisite: a vault-share allowance or ERC-2612 permit to VaultExitBundlesV1.** The
    multicall path needed none because the vault burned `msg.sender`'s own shares.
  - `forceWithdraw` `buildTx` validates the permit against the operation's spender, amount, and
    deadline only; it no longer requires `getRequirements()` on the same handle.
  - `VaultV2ForceWithdrawAction.args` is reshaped: `deallocations` and `withdraw` are gone; `adapter`,
    `exitAssets`, `minSharePriceE27`, `referralFeePct`, `referralFeeRecipient`, and `deadline` are new.
  - The caller no longer chooses markets or their order.
  - The vault must have exactly one `MorphoMarketV1AdapterV2` and route liquidity through that same
    adapter or none at all. Multi-adapter vaults and vaults on the legacy positions-based
    `MorphoMarketV1Adapter` or a `MorphoVaultV1Adapter` must use `forceRedeem` or a plain `withdraw`.
  - The vault's `receiveAssetsGate` must allow VaultExitBundlesV1 as an asset recipient.
  - Only one VaultExitBundlesV1 call can execute per transaction (its `initiator` guard is transient
    and never cleared).
  - `InKindRedeemRequiresSingleAdapterError` and `UnsupportedInKindAdapterError` are removed. Use
    `VaultV2SingleAdapterRequiredError` and `VaultV2UnsupportedExitAdapterError`.

  **Additions**

  - `minSharePriceE27` is derived from the vault snapshot and `slippageTolerance` (default
    `DEFAULT_SLIPPAGE_TOLERANCE`, capped by `MAX_SLIPPAGE_TOLERANCE`) and overridable. The multicall
    path had no slippage bound at all; the derived one rejects a share-price drop, a penalty increase,
    and liquidity shifting from the penalty-free leg to the penalised leg. It does not cover the
    referral fee, which the contract deducts after the check.
  - The derived bound's denominator is the larger of the raw `lastUpdate` snapshot burn and the burn
    accrued to **`now`** (execution time) net of the fee shares minted to the user at `now`
    (`max(sharesBurntRaw, sharesBurntNow - feeSharesNow)`), so the floor never exceeds either the
    un-projected or the projected share price. The raw snapshot alone underestimates the burn a stale
    fee-bearing vault realizes on its first withdrawal, while the `now` projection alone can
    overestimate the realized price over a long window — hence the max; accruing to `now`, not the
    caller-chosen `deadline`, tracks execution without letting a long deadline weaken the guard.
    `slippageTolerance` absorbs the residual drift.
  - A supplied `minSharePriceE27` override must be positive: the contract reads `0` as "no bound", so
    an override can no longer opt out of the slippage check. A non-positive override throws
    `NonPositiveInputError`.
  - Referral-fee inputs are validated eagerly at handle creation, before any RPC: `referralFeePct < 0`
    throws `NegativeInputError`, `referralFeePct >= WAD` throws `ReferralFeePctExceededError` (which
    extends `InputExceedsMaxError`), and a positive pct with a missing or zero recipient throws
    `ReferralFeeRecipientMissingError`.
  - `previewVaultV2ForceWithdraw(vaultData, params)` returns the penalty-free leg, penalised leg,
    penalty, referral fee, net payout, and `maxExitAssets`, with no RPC.
  - `resolveVaultV2ForceWithdrawEligibility`, `computeVaultV2ForceWithdrawPlan`,
    `computeVaultV2ForceWithdrawSharesBurnt`, and `computeMinForceWithdrawSharePrice` expose the pure
    planning core. The share-burn bound charges one share per _additional_ withdrawal leg that moves a
    positive amount, rather than one per call: a zero-amount leg burns `toShares(0, "Up") == 0` and
    rounds nothing, and since this value is the slippage denominator, counting it would widen the price
    drop the bound accepts — worst on a dust exit, where phantom shares dominate the real burn. For the
    same reason `penaltyAssets` carries no per-leg rounding slack at a zero penalty, where every chunk
    charges exactly nothing. `maxExitAssets` reports `0` for a snapshot with no exitable capacity
    instead of rounding up to `1`, which is not actually exitable.
  - `computeVaultV2ForceWithdrawFeeSharesMinted`, `computeVaultV2ForceWithdrawMinSharesBurnt`, and
    `VaultV2ForceWithdrawFeeSharesExceedBurnError` account for fee-recipient share mints during
    force-withdraw planning. A fee-recipient `userAddress` gets a floor from the net share burn and
    a safety guard projected through the accepted deadline, plus an allowance including its projected
    fee shares. The lower burn bound is independent of how the exit splits between the penalty-free
    and penalised legs at inclusion. Deadlines beyond the one-year fee-projection horizon are rejected.
  - `previewVaultV2ForceWithdraw` accepts optional `userAddress`, `feeProjectionTimestamp`, and
    `referralFeeRecipient` values to mirror fee-recipient mints and referral payouts; when the
    referral fee is paid to `userAddress` itself, `netAssets` includes that self-paid fee. It rejects
    exits when fee shares are minted to `userAddress` and reach the lower burn bound, when a positive
    referral fee has no non-zero recipient, or when its derived default floor does not fit `uint256`.
    Deadlines beyond one year after handle creation are rejected so accepted execution windows remain
    covered by the fee-share guard and allowance.
  - New errors: `VaultV2ForceWithdrawCoverageError` (replaces the contract's raw `panic 0x32` when the
    adapter's markets cannot cover the exit), `VaultV2ForceWithdrawZeroWithdrawalError`,
    `VaultV2ForceWithdrawZeroSharePriceError`, `VaultV2UnsupportedLiquidityAdapterError`, and
    `VaultV2UndecodableLiquidityDataError`. `VaultV2ForceWithdrawZeroSharePriceError` closes the last
    path to an unbounded exit: positive `withdrawnAssets` and `sharesBurnt` are not sufficient, because
    their ratio can still round down to `0` on a vault whose share price has collapsed below `1e-27`
    assets per share — and the contract reads a zero floor as no bound at all. The
    referral-fee guard reuses the canonical `ReferralFeeRecipientMissingError` this major also
    introduces for the direct BlueBundlesV1 writes. `VaultV2UndecodableLiquidityDataError` reports a
    `liquidityData` blob that does not decode as `MarketParams` — the case the contract's `abi.decode`
    reverts on — separately from `VaultV2UnsupportedLiquidityAdapterError`, which now covers only a
    liquidity adapter that is not the vault's sole adapter.
  - The new share allowance is
    `max(mulDivUp(exitAssets, RAY, max(min(mulDivDown(minSharePriceE27, WAD - slippageTolerance, WAD),
minSharePriceE27 - 1), 1)), mulDivUp(exitAssets, RAY, minSharePriceE27) + 1)` plus the fee shares
    projected through `deadline`, saturated at `maxUint256`. It is a spend cap, not the price
    protection: it covers a burn at least one `slippageTolerance` step below the floor whenever the
    floor exceeds one RAY unit and, in any case, at least one share above the burn at the floor, so a
    price within that headroom below the floor reverts on the bundle's own `SlippageExceeded` check
    rather than on the allowance; a deeper drop can still surface as an ERC-20 allowance underflow. This is a bound on a **newly required**
    approval, not a replacement for one: the multicall path needed no approval at all, because the
    vault burned `msg.sender`'s own shares.

  See `docs/tibs/TIB-2026-08-28-vault-exit-force-withdraw.md` for the full decision record.

### Minor Changes

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Harden the direct BlueBundlesV1 Permit2 SignatureTransfer path and add a nonce helper.

  - `encodeErc20Permit2TransferFrom` now rejects a chain with no registered canonical Permit2 — its
    EIP-712 domain builds `verifyingContract` from `getChainAddresses(chainId).permit2`, so on a chain
    that registers BlueBundlesV1 but no Permit2 the wallet would otherwise sign a domain-less
    separator Permit2 can never accept — and rejects an already-expired `deadline`. Both guards match
    what the sibling `encodeErc20Permit` and the `getBlueBundlesV1TokenRequirements` resolver already
    enforce, so a direct caller that bypasses the resolver is protected too.
  - Add `getUnusedPermit2Nonce(client, { owner, chainId, startNonce? })`, which scans the Permit2
    nonce bitmap and returns the lowest unused unordered nonce, so integrators no longer reimplement
    the scan before requesting a SignatureTransfer signature. Adds the `NoUnusedPermit2NonceError`
    typed error.
  - Route the repeated uint256 bound checks in the Blue write builders through a shared
    `validateUint256Field` helper and give the BlueBundlesV1 token-permit `kind` discriminator named
    members; no behavior change from those internal cleanups.

- [#1132](https://github.com/morpho-org/sdks/pull/1132) [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deprecate all pre-liquidation logic. Every pre-liquidation export is now marked `@deprecated` and will be removed in the next major; there is no successor.

  - `blue-sdk`: `PreLiquidationParams`, `IPreLiquidationParams`, `PreLiquidationPosition`, `IPreLiquidationPosition`, `defaultPreLiquidationParamsRegistry`, `getDefaultPreLiquidationParams`, and `UnsupportedPreLiquidationParamsError`.
  - `blue-sdk-viem`: `fetchPreLiquidationParams`, `fetchPreLiquidationPosition`, `AccrualPosition.fetchPreLiquidation`, `preLiquidationAbi`, and `preLiquidationFactoryAbi`.
  - `morpho-sdk`: the matching `/blue/*` raw re-exports and the `Blue`-qualified facade aliases (`BluePreLiquidationParams`, `IBluePreLiquidationParams`, `BluePreLiquidationPosition`, `IBluePreLiquidationPosition`, `fetchBluePreLiquidationParams`, `fetchBluePreLiquidationPosition`, `UnsupportedBluePreLiquidationParamsError`, `bluePreLiquidationAbi`, `bluePreLiquidationFactoryAbi`, `blueDefaultPreLiquidationParamsRegistry`, `getBlueDefaultPreLiquidationParams`, and `BlueAccrualPosition.fetchPreLiquidation`).
  - `morpho-ts`: the `preLiquidationFactory` chain-address field.

  Runtime behavior is unchanged; this only adds `@deprecated` JSDoc.

- [#1073](https://github.com/morpho-org/sdks/pull/1073) [`21e557c`](https://github.com/morpho-org/sdks/commit/21e557cc81ba1a7d638975010c1bb74e75943f5f) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Bound Vault V2 force-withdraw `minSharePriceE27` overrides by the SDK's maximum-slippage floor so overrides cannot disable meaningful share-price protection.

- [#1116](https://github.com/morpho-org/sdks/pull/1116) [`3939507`](https://github.com/morpho-org/sdks/commit/39395072170d111956914669720e46e593f5b9ac) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `MidnightApi` takeable-offer mappers (`fetchBookQuote`, `fetchBookTakeableOffers`, `fetchTakeableOffers`) now reject offers that cannot be executed by the Midnight contract: caps must set exactly one non-zero `uint128` cap, `receiverIfMakerIsSeller` must be a well-formed address, and buy offers must carry a zero `receiverIfMakerIsSeller`. Such responses throw `InvalidMidnightApiResponseError` instead of being quoted and skipped onchain, which could otherwise fall through to worse-priced liquidity.

  `MidnightApi.fetchBookQuote` now throws the new `InvalidMidnightApiQuoteTargetError` when the runtime input does not set exactly one of `units` or `assets`, instead of sending both query parameters and silently evaluating the `units` branch. The error is re-exported from `@morpho-org/morpho-sdk/errors` and `@morpho-org/morpho-sdk/midnight/errors`.

- [#1125](https://github.com/morpho-org/sdks/pull/1125) [`a953009`](https://github.com/morpho-org/sdks/commit/a953009d2821bfcc036b391439e9180408852cec) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `safeParseUnits` now validates the whole input against an anchored decimal grammar (`/^[-+]?(\d+\.?\d*|\.\d+)$/`) before parsing, so malformed strings such as `"100.00.999"`, `"1e5"`, or `"abc1"` throw `InvalidNumberError` (exported from `@morpho-org/blue-sdk-viem` and the `morpho-sdk` errors facades) instead of being silently truncated to a different amount. Sign handling is normalized before calling `parseUnits`, and fractional truncation to `decimals` is unchanged.

- [#1054](https://github.com/morpho-org/sdks/pull/1054) [`91a6e29`](https://github.com/morpho-org/sdks/commit/91a6e291c8bf7d1c919436eba7bede023cabe8aa) Thanks [@jinmel](https://github.com/jinmel)! - Reuse the shared bundles permit converter for VaultExitBundlesV1 in-kind redemptions with strict
  permit validation.

  Use `computeVaultMaxShareAllowance` for VaultV1 in-kind redemption requirements. The cap rounds
  shares up, includes pending performance-fee dilution, and adds the default 0.03% loss buffer for
  MetaMorpho 1.0 while preserving MetaMorpho 1.1's lost-assets clamp. Both approval and permit
  requirements use this cap. In-kind redemptions continue to call VaultExitBundlesV1.

- [#911](https://github.com/morpho-org/sdks/pull/911) [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Forward `AccrualVaultV2.accrueInterest` now also accrues contributing nested adapters, markets, and positions, using an optional backward-compatible `accrueInterest(timestamp)` method on `IAccrualVaultV2Adapter` implemented by built-in adapters. Adapters without it, zero-share or zero-allocation nested state, and markets already ahead of the timestamp keep their snapshots. Vault-level totals and fee shares are computed exactly as before.

  Accrual at or before the vault's `lastUpdate` returns an unchanged copy without touching nested adapters.

### Patch Changes

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject an invalid or already-expired caller-supplied `deadline` in
  `encodeBlueSignatureAuthorization` before it prompts the wallet to sign. Previously the encoder
  forwarded any `deadline` straight into the EIP-712 authorization, so a direct caller passing a past
  or out-of-range deadline was walked through a signing prompt for an authorization Morpho would
  reject with `SIGNATURE_EXPIRED`. It now throws `NonPositiveInputError`, `InputExceedsMaxError`, or
  `ExpiredDeadlineError` up front — matching the sibling `encodeErc20Permit2TransferFrom` encoder and
  the `getBlueAuthorizationRequirement` resolver, which already enforced this on every in-SDK route.
  An omitted `deadline` still defaults to two hours from now.

- [#1147](https://github.com/morpho-org/sdks/pull/1147) [`1ee9b2a`](https://github.com/morpho-org/sdks/commit/1ee9b2a9ed6ad7727a1683a7573548f190424027) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Pin the `authorized` operator to the chain's registered BlueBundlesV1 deployment in
  `encodeBlueSignatureAuthorization`. Previously the encoder embedded any caller-supplied
  `authorized` address into the Morpho `Authorization` EIP-712 payload, so a direct caller could be
  walked through signing an authorization that grants an arbitrary address full control over the
  signer's Morpho positions. It now throws `UnsupportedAuthorizationOperatorError` up front —
  matching the `getBlueAuthorizationRequirement` resolver, which already enforced this on every
  in-SDK route — for grant and revocation payloads alike.

- [#1072](https://github.com/morpho-org/sdks/pull/1072) [`000afdd`](https://github.com/morpho-org/sdks/commit/000afddd06a2bd55d22b452985975d4b02a541e8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Full repay now defaults its classic approval to the exact `maxRepayAssets` pull instead of the token's reusable maximum or `maxUint256`; pass `approvalAmount` to keep a reusable allowance.

- [#1120](https://github.com/morpho-org/sdks/pull/1120) [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarket` and `fetchAccrualVaultV2` now detect the Adaptive Curve IRM case-insensitively, so `rateAtTarget` is populated on deployments whose registry entry is not checksummed.

  `MidnightApi.fetchBook` / `fetchBooks` now return `collaterals` in the protocol's canonical order, so the array index matches the onchain `collateralIndex` used by Midnight actions.

- [#1078](https://github.com/morpho-org/sdks/pull/1078) [`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Add JSDoc to the core public transaction primitives `BaseAction`, `TransactionAction`, `Transaction`, `PermitArgs`, and `Permit2Args`, and correct the `validateUserAddress` helper's JSDoc to name its actual callers (`signAndVerifyTypedData` and `encodeVaultSharesPermit`). Documentation-only; no runtime or type changes.

- [#1071](https://github.com/morpho-org/sdks/pull/1071) [`85a0932`](https://github.com/morpho-org/sdks/commit/85a09327c5a269153bbda94b83f30efd4493c45a) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Require exact vault-share allowances for Vault V1 and Vault V2 in-kind redemptions, replacing oversized allowances with onchain approvals and strictly validating embedded permits.

- [#1122](https://github.com/morpho-org/sdks/pull/1122) [`4ea5fe9`](https://github.com/morpho-org/sdks/commit/4ea5fe9845d9b9f1e736a33d37cd8aa4c045cb47) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject `MidnightApi.fetchBooks` results outside the requested filters. `fetchBooks` now throws `InvalidMidnightApiResponseError` when a returned book falls outside any supplied `chainIds`, `loanTokens`, `collateralTokens`, or `maturities` filter, extending the existing `marketIds` binding so a hostile or compromised API cannot return a coherent foreign market for a filtered listing. `morpho-sdk` re-exports this API via its `/midnight-api` facade and takes a matching patch.

- [#1117](https://github.com/morpho-org/sdks/pull/1117) [`7991d97`](https://github.com/morpho-org/sdks/commit/7991d979c98d77d306338eeae7342f3abb3fbbfa) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject a vault-share permit whose supplied `action.args.nonce` disagrees with `args.nonce` in `getBundlesSharesPermit` with `BundlesPermitMismatchError`, matching the existing amount and deadline cross-checks, so a malformed requirement signature can never forward a lower nonce that the bundles peripheries' shared `TokenLib.submitPermit` (VaultBundlesV1 and VaultExitBundlesV1) would treat as an already-consumed permit.

- [#1121](https://github.com/morpho-org/sdks/pull/1121) [`e3e5893`](https://github.com/morpho-org/sdks/commit/e3e5893e0b90db7963d24176165ac82d5f79e7b8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Sort Midnight API book price levels best first (asks ascending tick, bids descending tick) instead of trusting API order.

- [#1061](https://github.com/morpho-org/sdks/pull/1061) [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350) Thanks [@jinmel](https://github.com/jinmel)! - Reject in-kind exit and permit deadlines outside uint256 before encoding or exposing approval requirements. Validate Vault V1 withdrawal utilization defaults and per-market overrides between zero and WAD. Pass market tick spacing in fixed-rate offer-chain examples.

- [#1118](https://github.com/morpho-org/sdks/pull/1118) [`ab2bc02`](https://github.com/morpho-org/sdks/commit/ab2bc0254a56f8c9084c2a5bccdc5d50d2e1743d) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reset an oversized vault-share allowance for VaultBundlesV1 with an onchain `erc20Approval` even
  when `supportSignature` is enabled. `MorphoVaultV1`/`MorphoVaultV2` `withdraw()`, `redeem()`, and
  `migrateToV2()` previously returned an ERC-2612 permit lowering the allowance to the computed cap;
  VaultBundlesV1 skips a permit whose nonce was already consumed, so a stale permit submission left
  the oversized allowance as the effective share-burn cap. A permit is now only requested when the
  current allowance is below the cap, matching the in-kind redemption handles.

- [#1158](https://github.com/morpho-org/sdks/pull/1158) [`b52411c`](https://github.com/morpho-org/sdks/commit/b52411c837d15f576eb653d8ed84cabb6c6800d9) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Harden vault reads and the vault-shares permit encoder:

  - `MorphoVaultV1.getData()` and `MorphoVaultV2.getData()` now use strict `validateChainId`, so a
    client constructed without a `chain` (or connected to another chain) throws
    `ChainIdMismatchError` before any onchain read instead of silently fetching from whatever chain
    the transport targets.
  - `encodeVaultSharesPermit` validates its explicit `deadline` like its sibling permit encoders:
    `NonPositiveInputError` on a non-positive value, `InputExceedsMaxError` above uint256, and
    `ExpiredDeadlineError` when it is not in the future.

- [#1148](https://github.com/morpho-org/sdks/pull/1148) [`f100c95`](https://github.com/morpho-org/sdks/commit/f100c95cffbd51e1a4c00e8e840d5d894b487f0b) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - VaultV1/VaultV2 `deposit`, `withdraw`, `redeem` and `migrateToV2` handles no longer share state between `getRequirements()` and `buildTx()`: `buildTx()` validates the supplied signature against the handle's immutable spender/amount/deadline and the data carried on the signature, so a requirement prepared on one handle can be finalized on another (or after serialize/resume). The permit2 nonce is no longer cross-checked against the last `getRequirements()` call; Permit2 verifies it onchain. `withdraw()` now requires a `vaultData` snapshot (like `deposit()`), from which the share cap is derived at handle creation and enforced in `buildTx()`. An ERC-2612 permit whose nonce was consumed no longer fails to encode — the spender skips it onchain and proceeds under the live allowance (a consumed Permit2 SignatureTransfer nonce reverts onchain), so callers must execute every requirement returned by the latest `getRequirements()` (including allowance resets) before submitting. The WDK adapter now forwards its fetched vault snapshot as `vaultData` to Vault V1/V2 withdrawals so the share cap is fixed at handle creation.

- [#1105](https://github.com/morpho-org/sdks/pull/1105) [`e2a5a40`](https://github.com/morpho-org/sdks/commit/e2a5a409f1aecf05a5ebe992f6ecaf6dfd65bbbf) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix `VaultV2.forceWithdraw` deriving a `minSharePriceE27` floor above the vault's realized share price and coupling the share allowance exactly to it.

  - The floor is now priced off the larger of the raw snapshot burn and the burn accrued to `now` net of the fee shares minted to the user at `now` (each endpoint netted before the max, so a fee-recipient exit is not credited a `now` fee mint against the raw burn), so it never exceeds either the un-projected share price or the projected one (after `slippageTolerance`). Previously a long elapsed window on a fee-bearing vault projected the price up while the chain realized a lower price, and the resulting floor sat above the realized price.
  - The approved / permitted share allowance now covers a burn at least one `slippageTolerance` step below the floor whenever the floor exceeds one RAY unit and, in any case, at least one share above the burn at the floor, so a price within that headroom below the floor reverts on the bundle's `minSharePriceE27` check rather than underflowing `_spendAllowance` (`panic 0x11`) on the final `withdraw` leg; a deeper drop can still surface as an ERC-20 allowance underflow. Still saturated at `maxUint256`.
  - `previewVaultV2ForceWithdraw` mirrors the new denominator for its zero-floor screen.

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`8cdfa51`](https://github.com/morpho-org/sdks/commit/8cdfa51ceee5b08314aec136072d2202a8be35a8), [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`3939507`](https://github.com/morpho-org/sdks/commit/39395072170d111956914669720e46e593f5b9ac), [`047e86c`](https://github.com/morpho-org/sdks/commit/047e86cf02c2a4bdd2ef11d47510b8762b4f5447), [`4ea5fe9`](https://github.com/morpho-org/sdks/commit/4ea5fe9845d9b9f1e736a33d37cd8aa4c045cb47), [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e), [`a953009`](https://github.com/morpho-org/sdks/commit/a953009d2821bfcc036b391439e9180408852cec), [`e3e5893`](https://github.com/morpho-org/sdks/commit/e3e5893e0b90db7963d24176165ac82d5f79e7b8), [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e)]:
  - @morpho-org/morpho-ts@3.0.0
  - @morpho-org/blue-sdk-viem@6.0.0
  - @morpho-org/midnight-sdk@1.7.0
  - @morpho-org/blue-sdk@7.0.0

## 6.0.0-next.4

### Minor Changes

- [#1132](https://github.com/morpho-org/sdks/pull/1132) [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deprecate all pre-liquidation logic. Every pre-liquidation export is now marked `@deprecated` and will be removed in the next major; there is no successor.

  - `blue-sdk`: `PreLiquidationParams`, `IPreLiquidationParams`, `PreLiquidationPosition`, `IPreLiquidationPosition`, `defaultPreLiquidationParamsRegistry`, `getDefaultPreLiquidationParams`, and `UnsupportedPreLiquidationParamsError`.
  - `blue-sdk-viem`: `fetchPreLiquidationParams`, `fetchPreLiquidationPosition`, `AccrualPosition.fetchPreLiquidation`, `preLiquidationAbi`, and `preLiquidationFactoryAbi`.
  - `morpho-sdk`: the matching `/blue/*` raw re-exports and the `Blue`-qualified facade aliases (`BluePreLiquidationParams`, `IBluePreLiquidationParams`, `BluePreLiquidationPosition`, `IBluePreLiquidationPosition`, `fetchBluePreLiquidationParams`, `fetchBluePreLiquidationPosition`, `UnsupportedBluePreLiquidationParamsError`, `bluePreLiquidationAbi`, `bluePreLiquidationFactoryAbi`, `blueDefaultPreLiquidationParamsRegistry`, `getBlueDefaultPreLiquidationParams`, and `BlueAccrualPosition.fetchPreLiquidation`).
  - `morpho-ts`: the `preLiquidationFactory` chain-address field.

  Runtime behavior is unchanged; this only adds `@deprecated` JSDoc.

- [#1116](https://github.com/morpho-org/sdks/pull/1116) [`3939507`](https://github.com/morpho-org/sdks/commit/39395072170d111956914669720e46e593f5b9ac) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `MidnightApi` takeable-offer mappers (`fetchBookQuote`, `fetchBookTakeableOffers`, `fetchTakeableOffers`) now reject offers that cannot be executed by the Midnight contract: caps must set exactly one non-zero `uint128` cap, `receiverIfMakerIsSeller` must be a well-formed address, and buy offers must carry a zero `receiverIfMakerIsSeller`. Such responses throw `InvalidMidnightApiResponseError` instead of being quoted and skipped onchain, which could otherwise fall through to worse-priced liquidity.

  `MidnightApi.fetchBookQuote` now throws the new `InvalidMidnightApiQuoteTargetError` when the runtime input does not set exactly one of `units` or `assets`, instead of sending both query parameters and silently evaluating the `units` branch. The error is re-exported from `@morpho-org/morpho-sdk/errors` and `@morpho-org/morpho-sdk/midnight/errors`.

- [#1125](https://github.com/morpho-org/sdks/pull/1125) [`a953009`](https://github.com/morpho-org/sdks/commit/a953009d2821bfcc036b391439e9180408852cec) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `safeParseUnits` now validates the whole input against an anchored decimal grammar (`/^[-+]?(\d+\.?\d*|\.\d+)$/`) before parsing, so malformed strings such as `"100.00.999"`, `"1e5"`, or `"abc1"` throw `InvalidNumberError` (exported from `@morpho-org/blue-sdk-viem` and the `morpho-sdk` errors facades) instead of being silently truncated to a different amount. Sign handling is normalized before calling `parseUnits`, and fractional truncation to `decimals` is unchanged.

- [#911](https://github.com/morpho-org/sdks/pull/911) [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Forward `AccrualVaultV2.accrueInterest` now also accrues contributing nested adapters, markets, and positions, using an optional backward-compatible `accrueInterest(timestamp)` method on `IAccrualVaultV2Adapter` implemented by built-in adapters. Adapters without it, zero-share or zero-allocation nested state, and markets already ahead of the timestamp keep their snapshots. Vault-level totals and fee shares are computed exactly as before.

  Accrual at or before the vault's `lastUpdate` returns an unchanged copy without touching nested adapters.

### Patch Changes

- [#1120](https://github.com/morpho-org/sdks/pull/1120) [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `fetchMarket` and `fetchAccrualVaultV2` now detect the Adaptive Curve IRM case-insensitively, so `rateAtTarget` is populated on deployments whose registry entry is not checksummed.

  `MidnightApi.fetchBook` / `fetchBooks` now return `collaterals` in the protocol's canonical order, so the array index matches the onchain `collateralIndex` used by Midnight actions.

- [#1122](https://github.com/morpho-org/sdks/pull/1122) [`4ea5fe9`](https://github.com/morpho-org/sdks/commit/4ea5fe9845d9b9f1e736a33d37cd8aa4c045cb47) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject `MidnightApi.fetchBooks` results outside the requested filters. `fetchBooks` now throws `InvalidMidnightApiResponseError` when a returned book falls outside any supplied `chainIds`, `loanTokens`, `collateralTokens`, or `maturities` filter, extending the existing `marketIds` binding so a hostile or compromised API cannot return a coherent foreign market for a filtered listing. `morpho-sdk` re-exports this API via its `/midnight-api` facade and takes a matching patch.

- [#1117](https://github.com/morpho-org/sdks/pull/1117) [`7991d97`](https://github.com/morpho-org/sdks/commit/7991d979c98d77d306338eeae7342f3abb3fbbfa) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject a vault-share permit whose supplied `action.args.nonce` disagrees with `args.nonce` in `getBundlesSharesPermit` with `BundlesPermitMismatchError`, matching the existing amount and deadline cross-checks, so a malformed requirement signature can never forward a lower nonce that the bundles peripheries' shared `TokenLib.submitPermit` (VaultBundlesV1 and VaultExitBundlesV1) would treat as an already-consumed permit.

- [#1121](https://github.com/morpho-org/sdks/pull/1121) [`e3e5893`](https://github.com/morpho-org/sdks/commit/e3e5893e0b90db7963d24176165ac82d5f79e7b8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Sort Midnight API book price levels best first (asks ascending tick, bids descending tick) instead of trusting API order.

- [#1118](https://github.com/morpho-org/sdks/pull/1118) [`ab2bc02`](https://github.com/morpho-org/sdks/commit/ab2bc0254a56f8c9084c2a5bccdc5d50d2e1743d) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reset an oversized vault-share allowance for VaultBundlesV1 with an onchain `erc20Approval` even
  when `supportSignature` is enabled. `MorphoVaultV1`/`MorphoVaultV2` `withdraw()`, `redeem()`, and
  `migrateToV2()` previously returned an ERC-2612 permit lowering the allowance to the computed cap;
  VaultBundlesV1 skips a permit whose nonce was already consumed, so a stale permit submission left
  the oversized allowance as the effective share-burn cap. A permit is now only requested when the
  current allowance is below the cap, matching the in-kind redemption handles.

- [#1105](https://github.com/morpho-org/sdks/pull/1105) [`e2a5a40`](https://github.com/morpho-org/sdks/commit/e2a5a409f1aecf05a5ebe992f6ecaf6dfd65bbbf) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix `VaultV2.forceWithdraw` deriving a `minSharePriceE27` floor above the vault's realized share price and coupling the share allowance exactly to it.

  - The floor is now priced off the larger of the raw snapshot burn and the burn accrued to `now` net of the fee shares minted to the user at `now` (each endpoint netted before the max, so a fee-recipient exit is not credited a `now` fee mint against the raw burn), so it never exceeds either the un-projected share price or the projected one (after `slippageTolerance`). Previously a long elapsed window on a fee-bearing vault projected the price up while the chain realized a lower price, and the resulting floor sat above the realized price.
  - The approved / permitted share allowance now covers a burn at least one `slippageTolerance` step below the floor whenever the floor exceeds one RAY unit and, in any case, at least one share above the burn at the floor, so a price within that headroom below the floor reverts on the bundle's `minSharePriceE27` check rather than underflowing `_spendAllowance` (`panic 0x11`) on the final `withdraw` leg; a deeper drop can still surface as an ERC-20 allowance underflow. Still saturated at `maxUint256`.
  - `previewVaultV2ForceWithdraw` mirrors the new denominator for its zero-floor screen.

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`8cdfa51`](https://github.com/morpho-org/sdks/commit/8cdfa51ceee5b08314aec136072d2202a8be35a8), [`c9c8fbd`](https://github.com/morpho-org/sdks/commit/c9c8fbdcb4683e902a2c484efb52e1f58cb2cfcc), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`3939507`](https://github.com/morpho-org/sdks/commit/39395072170d111956914669720e46e593f5b9ac), [`047e86c`](https://github.com/morpho-org/sdks/commit/047e86cf02c2a4bdd2ef11d47510b8762b4f5447), [`4ea5fe9`](https://github.com/morpho-org/sdks/commit/4ea5fe9845d9b9f1e736a33d37cd8aa4c045cb47), [`a953009`](https://github.com/morpho-org/sdks/commit/a953009d2821bfcc036b391439e9180408852cec), [`e3e5893`](https://github.com/morpho-org/sdks/commit/e3e5893e0b90db7963d24176165ac82d5f79e7b8), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e)]:
  - @morpho-org/morpho-ts@3.0.0-next.1
  - @morpho-org/blue-sdk-viem@6.0.0-next.1
  - @morpho-org/midnight-sdk@1.7.0-next.0
  - @morpho-org/blue-sdk@7.0.0-next.2

## 6.0.0-next.3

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

- [#1073](https://github.com/morpho-org/sdks/pull/1073) [`21e557c`](https://github.com/morpho-org/sdks/commit/21e557cc81ba1a7d638975010c1bb74e75943f5f) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Bound Vault V2 force-withdraw `minSharePriceE27` overrides by the SDK's maximum-slippage floor so overrides cannot disable meaningful share-price protection.

### Patch Changes

- [#1072](https://github.com/morpho-org/sdks/pull/1072) [`000afdd`](https://github.com/morpho-org/sdks/commit/000afddd06a2bd55d22b452985975d4b02a541e8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Full repay now defaults its classic approval to the exact `maxRepayAssets` pull instead of the token's reusable maximum or `maxUint256`; pass `approvalAmount` to keep a reusable allowance.

- [#1071](https://github.com/morpho-org/sdks/pull/1071) [`85a0932`](https://github.com/morpho-org/sdks/commit/85a09327c5a269153bbda94b83f30efd4493c45a) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Require exact vault-share allowances for Vault V1 and Vault V2 in-kind redemptions, replacing oversized allowances with onchain approvals and strictly validating embedded permits.

- [#1061](https://github.com/morpho-org/sdks/pull/1061) [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350) Thanks [@jinmel](https://github.com/jinmel)! - Reject in-kind exit and permit deadlines outside uint256 before encoding or exposing approval requirements. Validate Vault V1 withdrawal utilization defaults and per-market overrides between zero and WAD. Pass market tick spacing in fixed-rate offer-chain examples.

- Updated dependencies [[`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e), [`8d74feb`](https://github.com/morpho-org/sdks/commit/8d74feb2ca41210d70fb0a593641da4a4994e350)]:
  - @morpho-org/morpho-ts@3.0.0-next.0
  - @morpho-org/blue-sdk@7.0.0-next.1
  - @morpho-org/blue-sdk-viem@6.0.0-next.0
  - @morpho-org/midnight-sdk@1.5.1-next.0

## 6.0.0-next.2

### Major Changes

- [#1064](https://github.com/morpho-org/sdks/pull/1064) [`6fa3c54`](https://github.com/morpho-org/sdks/commit/6fa3c54245c3c762d6df0bc74028cc9a4630afeb) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Resolve the Permit2 SignatureTransfer nonce automatically in `getBundlesTokenRequirements` (and every entity `getRequirements()`) when no `permit2Nonce` is passed, using the lowest unused nonce from `getUnusedPermit2Nonce`. `getRequirements()` now throws `NoUnusedPermit2NonceError` (when every nonce is consumed) instead of the removed `MissingPermit2SignatureTransferNonceError` / `MissingPermit2TransferFromNonceError`.

  The WDK adapter's `get*Requirements` and `prepareSupply(...).getRequirements` inherit the default nonce resolution; `permit2Nonce` in `RequirementOptions` is now optional and its docs are updated accordingly.

- Route the referral-fee, deadline, and ECDSA-signature guards shared by the direct BlueBundlesV1 writes and the VaultExitBundlesV1 force withdrawal through single helpers instead of per-call-site copies.

  The referral-fee failure mode is one canonical class — `ReferralFeeRecipientMissingError`, with the legacy `MissingReferralFeeRecipientError` name kept as a `@deprecated` alias — because both peripheries transfer the fee unconditionally. `validateReferralFee` owns the `[0, WAD)` bound (throwing `ReferralFeePctExceededError`) plus the recipient check, `validateDeadline` owns the positive-`uint256` deadline bound, and the shared `normalizeBundlesSignature` owns the 64-byte EIP-2098 / 65-byte parse and the `yParity` → `v` widening for every periphery permit and authorization struct. The three remaining hand-rolled `uint256` bounds (`blueSupply`'s `assets`, and the fixed-bundles token requirement resolver's `amount` and `permit2Nonce`) now call the existing `validateUint256Field` like their siblings.

  Beyond the referral-fee error's canonical rename this is internal maintenance — the thrown error identities (preserved through the retained aliases), encoded calldata, and requirement shapes are unchanged — with one deliberate behavior addition: `vaultV1InKindRedeem` and `vaultV2InKindRedeem` had no upper bound on `deadline` at all, so routing them through the shared guard means an out-of-`uint256` deadline now throws `InputExceedsMaxError` instead of viem's `IntegerOutOfRangeError` at encode time, matching their `vaultV2ForceWithdraw` sibling on the same periphery.

  `MorphoVaultV1.inKindRedeem`, `MorphoVaultV2.inKindRedeem`, and `MorphoVaultV2.forceWithdraw` apply the same bound at handle creation, and `MorphoVaultV2.forceWithdraw` extends it to `exitAssets` and to the effective `minSharePriceE27` (supplied or derived). Previously each entity checked only that the deadline was in the future, so an out-of-`uint256` override was accepted and could walk a caller through a vault-share approval or an EIP-712 permit before `buildTx()` finally refused to encode it.

  That also reclassifies one error on those three methods: a non-positive `deadline` now throws `NonPositiveInputError` where it previously threw `ExpiredDeadlineError`. The contracts read `0` as "unset" rather than "expired", and the underlying actions already classified it this way, so the handles now agree with them. Pattern-match on `NonPositiveInputError` for a zero or negative deadline.

  The derived Vault V2 force-withdraw share allowance is saturated at `maxUint256`. A very small accepted price floor scaled it past the ABI slot, and because the approval encoder clamps what it emits, the requirement sat permanently above any allowance a user could grant — so `getRequirements()` returned the same approval forever.

- [#1067](https://github.com/morpho-org/sdks/pull/1067) [`f5f0acb`](https://github.com/morpho-org/sdks/commit/f5f0acbb5c9d05dd08f64e411884d1b89f5c876e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Expose the EIP-712 payload of every signature `Requirement` as `action.typedData`, so integrators
  can inspect or display the exact typed data before it is signed by the built-in
  `Requirement.sign(client, userAddress)`.

  Each signable requirement action — ERC-2612 permit (`PermitAction`), Permit2 AllowanceTransfer
  (`Permit2Action`), Permit2 SignatureTransfer (`Permit2SignatureTransferAction`), Morpho
  authorization (`AuthorizationAction`), and the Midnight offer-root
  (`MidnightOfferRootSignatureAction`) — now carries a `typedData` field holding the exact viem
  `TypedDataDefinition` that `sign()` signs. On the `Requirement` returned by `getRequirements()`
  the field is typed as required (`RequirementTypedData`) so
  `requirement.action.typedData` type-checks under strict TypeScript; it stays optional on the
  standalone action interfaces so hand-built action metadata (e.g. test fixtures) need not supply it.
  The payload is deep-frozen.

  Because the permit/authorization payload embeds the owner, and it is now built when the requirement
  is created, two low-level exported encoders take a new required `owner` parameter:
  `encodeErc20Permit` and `encodeBlueSignatureAuthorization` (and `getGeneralAdapterRequirementsPermit`
  forwards it). Their `sign()` now also rejects a signer that differs from `owner`. All in-SDK
  requirement resolvers already supply the owner, so high-level flows are unaffected.

- [#957](https://github.com/morpho-org/sdks/pull/957) [`8bfc8b3`](https://github.com/morpho-org/sdks/commit/8bfc8b38b641ec2b21ceb2e6f3533ffbc8166bc7) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Migrate Vault V2 `forceWithdraw` from `VaultV2.multicall` to `VaultExitBundlesV1`.

  `vaultV2ForceWithdraw` and `MorphoVaultV2.forceWithdraw` now encode
  `vaultExitBundlesV1ForceWithdrawVaultV2` instead of a `VaultV2.multicall` of caller-supplied
  `forceDeallocate` calls. The contract computes its own deallocations by walking the adapter's market
  list, withdraws the vault's idle assets and liquidity-adapter liquidity without a penalty first, and
  bounds the realized exit share price. `forceRedeem` is unchanged and stays on the vault multicall.

  **Breaking changes**

  - `MorphoVaultV2.forceWithdraw` takes `{ exitAssets, vaultData, userAddress, adapter?, deadline?,
slippageTolerance?, minSharePriceE27?, referralFeePct?, referralFeeRecipient? }` instead of
    `{ deallocations, withdraw: { amount }, userAddress }`. `vaultData` is now required.
  - It returns an `ActionOutput` — `{ getRequirements(), buildTx(signatures?) }` — instead of
    `{ buildTx() }`. `buildTx` stays synchronous.
  - **`exitAssets` is penalty-inclusive**, where `withdraw.amount` was the net payout. The assets
    delivered are `assetsToWithdraw + floor((exitAssets - assetsToWithdraw) * WAD / (WAD + penalty))`
    minus the referral fee. Use the new `previewVaultV2ForceWithdraw` to quote the split.
  - `tx.to` is now VaultExitBundlesV1 rather than the vault.
  - **New prerequisite: a vault-share allowance or ERC-2612 permit to VaultExitBundlesV1.** The
    multicall path needed none because the vault burned `msg.sender`'s own shares.
  - `forceWithdraw` `buildTx` validates the permit against the operation's spender, amount, and
    deadline only; it no longer requires `getRequirements()` on the same handle.
  - `VaultV2ForceWithdrawAction.args` is reshaped: `deallocations` and `withdraw` are gone; `adapter`,
    `exitAssets`, `minSharePriceE27`, `referralFeePct`, `referralFeeRecipient`, and `deadline` are new.
  - The caller no longer chooses markets or their order.
  - The vault must have exactly one `MorphoMarketV1AdapterV2` and route liquidity through that same
    adapter or none at all. Multi-adapter vaults and vaults on the legacy positions-based
    `MorphoMarketV1Adapter` or a `MorphoVaultV1Adapter` must use `forceRedeem` or a plain `withdraw`.
  - The vault's `receiveAssetsGate` must allow VaultExitBundlesV1 as an asset recipient.
  - Only one VaultExitBundlesV1 call can execute per transaction (its `initiator` guard is transient
    and never cleared).
  - `InKindRedeemRequiresSingleAdapterError` and `UnsupportedInKindAdapterError` are deprecated aliases
    of the new canonical `VaultV2SingleAdapterRequiredError` and `VaultV2UnsupportedExitAdapterError`;
    `instanceof` keeps working for both names.

  **Additions**

  - `minSharePriceE27` is derived from the vault snapshot and `slippageTolerance` (default
    `DEFAULT_SLIPPAGE_TOLERANCE`, capped by `MAX_SLIPPAGE_TOLERANCE`) and overridable. The multicall
    path had no slippage bound at all; the derived one rejects a share-price drop, a penalty increase,
    and liquidity shifting from the penalty-free leg to the penalised leg. It does not cover the
    referral fee, which the contract deducts after the check.
  - The derived bound's denominator is the share burn accrued to **`now`** (execution time). The raw
    `lastUpdate` snapshot would underestimate the burn a stale fee-bearing vault realizes on its first
    withdrawal and lift the floor above the faithful price, tripping `SlippageExceeded`; accruing to
    `now` — not the caller-chosen `deadline` — tracks execution without letting a long deadline weaken
    the guard. `slippageTolerance` absorbs the residual drift.
  - A supplied `minSharePriceE27` override must be positive: the contract reads `0` as "no bound", so
    an override can no longer opt out of the slippage check. A non-positive override throws
    `NonPositiveInputError`.
  - Referral-fee inputs are validated eagerly at handle creation, before any RPC: `referralFeePct < 0`
    throws `NegativeInputError`, `referralFeePct >= WAD` throws `ReferralFeePctExceededError` (which
    extends `InputExceedsMaxError`), and a positive pct with a missing or zero recipient throws
    `ReferralFeeRecipientMissingError` (aliased as the legacy `MissingReferralFeeRecipientError`).
  - `previewVaultV2ForceWithdraw(vaultData, params)` returns the penalty-free leg, penalised leg,
    penalty, referral fee, net payout, and `maxExitAssets`, with no RPC.
  - `resolveVaultV2ForceWithdrawEligibility`, `computeVaultV2ForceWithdrawPlan`,
    `computeVaultV2ForceWithdrawSharesBurnt`, and `computeMinForceWithdrawSharePrice` expose the pure
    planning core. The share-burn bound charges one share per _additional_ withdrawal leg that moves a
    positive amount, rather than one per call: a zero-amount leg burns `toShares(0, "Up") == 0` and
    rounds nothing, and since this value is the slippage denominator, counting it would widen the price
    drop the bound accepts — worst on a dust exit, where phantom shares dominate the real burn. For the
    same reason `penaltyAssets` carries no per-leg rounding slack at a zero penalty, where every chunk
    charges exactly nothing. `maxExitAssets` reports `0` for a snapshot with no exitable capacity
    instead of rounding up to `1`, which is not actually exitable.
  - `computeVaultV2ForceWithdrawFeeSharesMinted`, `computeVaultV2ForceWithdrawMinSharesBurnt`, and
    `VaultV2ForceWithdrawFeeSharesExceedBurnError` account for fee-recipient share mints during
    force-withdraw planning. A fee-recipient `userAddress` gets a floor from the net share burn and
    a safety guard projected through the accepted deadline, plus an allowance including its projected
    fee shares. The lower burn bound is independent of how the exit splits between the penalty-free
    and penalised legs at inclusion. Deadlines beyond the one-year fee-projection horizon are rejected.
  - `previewVaultV2ForceWithdraw` accepts optional `userAddress`, `feeProjectionTimestamp`, and
    `referralFeeRecipient` values to mirror fee-recipient mints and referral payouts; when the
    referral fee is paid to `userAddress` itself, `netAssets` includes that self-paid fee. It rejects
    exits when fee shares are minted to `userAddress` and reach the lower burn bound, when a positive
    referral fee has no non-zero recipient, or when its derived default floor does not fit `uint256`.
    Deadlines beyond one year after handle creation are rejected so accepted execution windows remain
    covered by the fee-share guard and allowance.
  - New errors: `VaultV2ForceWithdrawCoverageError` (replaces the contract's raw `panic 0x32` when the
    adapter's markets cannot cover the exit), `VaultV2ForceWithdrawZeroWithdrawalError`,
    `VaultV2ForceWithdrawZeroSharePriceError`, `VaultV2UnsupportedLiquidityAdapterError`, and
    `VaultV2UndecodableLiquidityDataError`. `VaultV2ForceWithdrawZeroSharePriceError` closes the last
    path to an unbounded exit: positive `withdrawnAssets` and `sharesBurnt` are not sufficient, because
    their ratio can still round down to `0` on a vault whose share price has collapsed below `1e-27`
    assets per share — and the contract reads a zero floor as no bound at all. The
    referral-fee guard reuses the canonical `ReferralFeeRecipientMissingError` this major also
    introduces for the direct BlueBundlesV1 writes. `VaultV2UndecodableLiquidityDataError` reports a
    `liquidityData` blob that does not decode as `MarketParams` — the case the contract's `abi.decode`
    reverts on — separately from `VaultV2UnsupportedLiquidityAdapterError`, which now covers only a
    liquidity adapter that is not the vault's sole adapter.
  - The new share allowance is bounded to the largest burn the on-chain price check can accept —
    `mulDivUp(exitAssets, RAY, minSharePriceE27)`, since `withdrawn <= exitAssets` and
    `withdrawn / burnt >= minSharePriceE27`. Deriving it from the price floor (not the snapshot plan)
    keeps a within-tolerance price drop from reverting on allowance and silently nullifying the
    advertised `slippageTolerance`. This is a bound on a **newly required** approval, not a replacement
    for one: the multicall path needed no approval at all, because the vault burned `msg.sender`'s own
    shares.

  See `docs/tibs/TIB-2026-08-28-vault-exit-force-withdraw.md` for the full decision record.

### Minor Changes

- [#1078](https://github.com/morpho-org/sdks/pull/1078) [`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fail closed when positive debt requires an unsupported nonzero interest-rate model, while preserving exact zero-interest and zero-exposure calculations.

  Treat accrual timestamps at or before a Blue market or Vault V2 snapshot's last update as a no-op: preserve its state and timestamp without projecting its IRM or charging new fees. Positions and Vault V1 allocations inherit the market behavior, while Vault V1 retains its existing loss and fee reconciliation. Rate and APY helpers evaluate earlier timestamps at the snapshot's last update.

  Skip Vault V1 sources with zero allocator withdrawal capacity and Vault V1/V2 destinations with no remaining deposit capacity before projecting source interest.

  Check Vault V2 minimum share minting requirements, supply-share limits, and every target absolute or zero relative cap before source projection when the candidate withdrawal cannot reduce that cap. Preserve shared-cap withdrawals and deposits whose allocation does not increase after rounding.

### Patch Changes

- [#1078](https://github.com/morpho-org/sdks/pull/1078) [`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Add JSDoc to the core public transaction primitives `BaseAction`, `TransactionAction`, `Transaction`, `PermitArgs`, and `Permit2Args`, and correct the `validateUserAddress` helper's JSDoc to name its actual callers (`signAndVerifyTypedData` and `encodeVaultSharesPermit`). Documentation-only; no runtime or type changes.

- Updated dependencies [[`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1)]:
  - @morpho-org/blue-sdk@6.10.0-next.0

## 6.0.0-next.1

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

- [#1000](https://github.com/morpho-org/sdks/pull/1000) [`5b2009e`](https://github.com/morpho-org/sdks/commit/5b2009eb27dbe6bed0b1a10dacb3715b3ac64c91) Thanks [@jinmel](https://github.com/jinmel)! - Route Vault V1 and Vault V2 share redemptions and Vault V1-to-V2 migrations through VaultBundlesV1 with exact share requirements, referral fees, deadlines, and destination price protection.

  Snapshot redemption shares and owner at handle creation so later input mutations cannot change the transaction or invalidate its approval or permit requirements.

  Refresh redemption allowances and permit nonces on every requirements call, discard stale permits after satisfied requirements, and snapshot migration identities and permit domains at handle creation.

- [#999](https://github.com/morpho-org/sdks/pull/999) [`daf9eeb`](https://github.com/morpho-org/sdks/commit/daf9eebf1f01e2509fba9f41cf1b5f69461cc57c) Thanks [@jinmel](https://github.com/jinmel)! - Route Vault V1 and Vault V2 asset withdrawals through VaultBundlesV1 with exact share-allowance requirements, deadline-aware share caps, referral fees, and reusable prepared withdrawal handles. The share allowance is the only onchain cap on the burn, so an allowance that does not equal the derived cap — including a larger leftover approval — is replaced instead of reused, and `getRequirements()` re-reads the live share allowance and re-validates the deadline on every call, so an approval executed between calls is no longer reported as outstanding. The WDK adapter forwards its configured `slippageTolerance` to vault withdrawals, and its immediate `withdraw(options)` now resolves that requirement before submitting, throwing the new `UnresolvedVaultWithdrawRequirementsError` unless the exact allowance is already in place.

  WDK prepared withdrawals recheck the live provider chain before resolving requirements, quoting, or submitting. Unsigned withdrawal quotes validate the exact share allowance before estimating gas and throw `UnresolvedVaultWithdrawRequirementsError` when it is missing or oversized. Satisfy the requirements and quote through the same prepared handle, passing its signed share permit when using signatures.

  Prepared withdrawal requirements expose only approvals or ERC-2612 permits, so signed requirements can be passed directly to `submit` and `quote` without narrowing a legacy Permit2 union.

  Withdrawal builders reject asset amounts above uint256 with `InputExceedsMaxError` before encoding. WDK withdrawal options are readonly, including their inherited fields.

  Vault withdrawal entities also reject amounts above uint256 before creating a handle or reading requirements. Each handle captures the requested amount and share owner at creation, so later mutation of the caller's options cannot change the approved cap, permit owner, or encoded withdrawal.

  WDK withdrawal requirements expose the named `VaultSharesApprovalOrSignatureRequirement` type. Recipient and vault-asset mismatches throw the existing `AddressMismatchError` and `VaultAssetMismatchError` classes, respectively; both are re-exported from the WDK adapter for typed error handling.

### Minor Changes

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Compute Midnight quote guards from rounded per-fill settlement amounts and an optional current settlement fee so returned offers cannot imply a worse aggregate price than the requested guard.

- [#1054](https://github.com/morpho-org/sdks/pull/1054) [`91a6e29`](https://github.com/morpho-org/sdks/commit/91a6e291c8bf7d1c919436eba7bede023cabe8aa) Thanks [@jinmel](https://github.com/jinmel)! - Reuse the shared bundles permit converter for VaultExitBundlesV1 in-kind redemptions while
  preserving `VaultExitBundlesV1PermitMismatchError`. Deprecate
  `getVaultExitBundlesV1PermitStruct`, `GetVaultExitBundlesV1PermitStructParams`, and
  `VaultExitBundlesV1PermitStruct` in favor of `getBundlesSharesPermit` and `BundleSharesPermit`.

  Use `computeVaultMaxShareAllowance` for VaultV1 in-kind redemption requirements. The cap rounds
  shares up, includes pending performance-fee dilution, and adds the default 0.03% loss buffer for
  MetaMorpho 1.0 while preserving MetaMorpho 1.1's lost-assets clamp. Both approval and permit
  requirements use this cap. In-kind redemptions continue to call VaultExitBundlesV1.

### Patch Changes

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Correct Midnight taker examples to preserve the caller's requested asset target and explicit unit guard while forwarding the complete fallback offer list.

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject cached ratifier trees whose visible offers, padding, leaves, root, or height do not describe the same tree, and avoid revalidating the full tree for every ratified offer.

- Updated dependencies [[`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60), [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60), [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60)]:
  - @morpho-org/blue-sdk-viem@5.5.1-next.0
  - @morpho-org/midnight-sdk@1.4.0-next.0

## 6.0.0-next.0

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

- [#990](https://github.com/morpho-org/sdks/pull/990) [`b8c944c`](https://github.com/morpho-org/sdks/commit/b8c944c44251c48985cb7411310884eb2548208c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Route the established Blue refinance flow through BlueBundlesV1 as a full compatible-position
  migration. Replace partial migration inputs while preserving the method and builder names.
  `userAddress` identifies the intended transaction sender and, when used, Morpho authorization
  signer. The migration operates on the `msg.sender` position, so on-behalf refinance is no longer
  supported. Builders cannot enforce this alignment because `userAddress` is not encoded in calldata.
  The v5 partial-migration error classes (`BorrowAmountAndSharesExclusiveError`,
  `RefinanceExceedsCollateralError`, `RefinanceExceedsBorrowSharesError`,
  `RefinanceExceedsBorrowAssetsError`, `RefinanceSharesMissingBorrowAssetsError`) are deprecated rather
  than removed and stay exported through v6 for pattern-matching consumers.

- [#989](https://github.com/morpho-org/sdks/pull/989) [`9687977`](https://github.com/morpho-org/sdks/commit/9687977607b85c4db8a2a91e61e50facb6f30cc9) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Route the established Blue supply and withdraw flows directly through BlueBundlesV1. Update their
  inputs, requirement targets, and transaction metadata while preserving method and builder names.

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Accept only Vault V2 BluePublicAllocator reallocations in high-level Morpho Blue write inputs.
  Vault V1 planners and explicit low-level Bundler3 composition remain available. Update the WDK
  borrow input and widen liquidity-sdk-viem's morpho-sdk peer range for the next major.

  Remove the now-vestigial `reallocationFee` field from the `blueBorrow`, `blueWithdraw`,
  `blueSupplyCollateralBorrow`, and `blueRefinance` action outputs (it only ever carried Vault V1
  native allocator fees, which high-level writes no longer emit; V2 penalties are reported via
  `reallocationPenaltyAssets`). Remove the now-unused `BlueReallocationPlan` type.

### Minor Changes

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Harden the direct BlueBundlesV1 Permit2 SignatureTransfer path and add a nonce helper.

  - `encodeErc20Permit2TransferFrom` now rejects a chain with no registered canonical Permit2 — its
    EIP-712 domain builds `verifyingContract` from `getChainAddresses(chainId).permit2`, so on a chain
    that registers BlueBundlesV1 but no Permit2 the wallet would otherwise sign a domain-less
    separator Permit2 can never accept — and rejects an already-expired `deadline`. Both guards match
    what the sibling `encodeErc20Permit` and the `getBlueBundlesV1TokenRequirements` resolver already
    enforce, so a direct caller that bypasses the resolver is protected too.
  - Add `getUnusedPermit2Nonce(client, { owner, chainId, startNonce? })`, which scans the Permit2
    nonce bitmap and returns the lowest unused unordered nonce, so integrators no longer reimplement
    the scan before requesting a SignatureTransfer signature. Adds the `NoUnusedPermit2NonceError`
    typed error.
  - Route the repeated uint256 bound checks in the Blue write builders through a shared
    `validateUint256Field` helper and give the BlueBundlesV1 token-permit `kind` discriminator named
    members; no behavior change from those internal cleanups.

### Patch Changes

- [#988](https://github.com/morpho-org/sdks/pull/988) [`76762e3`](https://github.com/morpho-org/sdks/commit/76762e3f54831ff9a65d09567c213defced97903) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Reject an invalid or already-expired caller-supplied `deadline` in
  `encodeBlueSignatureAuthorization` before it prompts the wallet to sign. Previously the encoder
  forwarded any `deadline` straight into the EIP-712 authorization, so a direct caller passing a past
  or out-of-range deadline was walked through a signing prompt for an authorization Morpho would
  reject with `SIGNATURE_EXPIRED`. It now throws `NonPositiveInputError`, `InputExceedsMaxError`, or
  `ExpiredDeadlineError` up front — matching the sibling `encodeErc20Permit2TransferFrom` encoder and
  the `getBlueAuthorizationRequirement` resolver, which already enforced this on every in-SDK route.
  An omitted `deadline` still defaults to two hours from now.

- [#972](https://github.com/morpho-org/sdks/pull/972) [`8df3e02`](https://github.com/morpho-org/sdks/commit/8df3e02865961b9be15ca7cd130a6693bf3f37ab) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Route the `MorphoVaultV1` and `MorphoVaultV2` action-method chain checks through the shared `validateChainId` helper instead of inlining the `ChainIdMismatchError` guard at each call site. Pure internal maintenance: the thrown error class and arguments are unchanged, and the `getData` guards keep their intentional chainless-client tolerance.

## 5.13.0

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
  - @morpho-org/blue-sdk@6.11.0
  - @morpho-org/midnight-sdk@1.6.0

## 5.12.0

### Minor Changes

- [#1088](https://github.com/morpho-org/sdks/pull/1088) [`2e899af`](https://github.com/morpho-org/sdks/commit/2e899af4063a70d37b2b48270dba85b4231d6cca) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Register the canonical `VaultExitBundlesV1`, `VaultBundlesV1`, and `BlueBundlesV1` deployments in the
  `bundles` group of `ChainAddresses` for Arc (chain 5042), matching the layout already exposed on the
  other supported chains. `getChainAddress(ChainId.ArcMainnet, "bundles.vaultExitBundlesV1")`,
  `getChainAddress(ChainId.ArcMainnet, "bundles.vaultBundlesV1")`, and
  `getChainAddress(ChainId.ArcMainnet, "bundles.blueBundlesV1")` now resolve the new entries, and the
  deployment-block registry records the `VaultExitBundlesV1` creation block. Addresses are sourced
  byte-for-byte from the canonical deployment registry (morpho-org/deployments address-book.json).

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
  - @morpho-org/blue-sdk@6.10.0
  - @morpho-org/midnight-sdk@1.5.0

## 5.11.0

### Minor Changes

- [#1080](https://github.com/morpho-org/sdks/pull/1080) [`616b457`](https://github.com/morpho-org/sdks/commit/616b4578edd3509ff3cf4e666f958f16e3bcdcab) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Deprecate all Vault V1 PublicAllocator surfaces, including raw ABIs, address and deployment registry fields, configuration models, fetchers, augmentation methods, and the liquidity loader. The existing V1 planning and transaction-composition deprecations continue to apply. Use Vault V2 BluePublicAllocator configurations and fetchers, `MorphoBlue.getVaultV2BlueReallocationData`, and `MorphoBlue.getVaultV2BlueReallocations` for new integrations.

  Deprecate the legacy `morphoToken` address and the MORPHO legacy wrapping entries in `ethereumGeneralAdapter1Abi`. Use the current MORPHO token directly.

  All deprecated exports, signatures, addresses, and transaction behavior remain available for compatibility until the next major release. General Vault V1 operations, Vault V2 allocator APIs, and other token wrapping flows remain supported.

  Patch maintained runtime dependents so their next releases resolve the updated packages. Existing internal peer ranges accept these backward-compatible minor releases and require no changes.

- [#1025](https://github.com/morpho-org/sdks/pull/1025) [`297e948`](https://github.com/morpho-org/sdks/commit/297e94823b86359d4bbeda2d70dd79abac0c1a8a) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fail closed when positive debt requires an unsupported nonzero interest-rate model, while preserving exact zero-interest and zero-exposure calculations.

  Treat accrual timestamps at or before a Blue market or Vault V2 snapshot's last update as a no-op: preserve its state and timestamp without projecting its IRM or charging new fees. Positions and Vault V1 allocations inherit the market behavior, while Vault V1 retains its existing loss and fee reconciliation. Rate and APY helpers evaluate earlier timestamps at the snapshot's last update.

  Skip Vault V1 sources with zero allocator withdrawal capacity and Vault V1/V2 destinations with no remaining deposit capacity before projecting source interest.

  Check Vault V2 minimum share minting requirements, supply-share limits, and every target absolute or zero relative cap before source projection when the candidate withdrawal cannot reduce that cap. Preserve shared-cap withdrawals and deposits whose allocation does not increase after rounding.

### Patch Changes

- [#960](https://github.com/morpho-org/sdks/pull/960) [`a7ac734`](https://github.com/morpho-org/sdks/commit/a7ac734e11bc1a20ef78cac1cfceb61422eaaea0) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add JSDoc to the core public transaction primitives `BaseAction`, `TransactionAction`, `Transaction`, `PermitArgs`, and `Permit2Args`, and correct the `validateUserAddress` helper's JSDoc to name its actual callers (`signAndVerifyTypedData` and `encodeVaultSharesPermit`). Documentation-only; no runtime or type changes.

- [#1077](https://github.com/morpho-org/sdks/pull/1077) [`a43aa31`](https://github.com/morpho-org/sdks/commit/a43aa318e08897dfdad7eb79c21f185c429195ba) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Make Midnight maker offer submission stateless: `buildSubmitOffersTx` now reads the encoded offer-root payload from the `RequirementSignature` it is handed (`signature.args.payload`) instead of an in-memory `Map` that `sign()` had to populate on the same entity instance. This lets a maker offer-root requirement be signed on one `MorphoMidnight` instance and submitted from another (prepare-on-A → finalize-on-B), which previously threw `UnpreparedMidnightOfferRootSignatureError`. That error is now thrown only when the supplied signature carries no payload.

- Updated dependencies [[`616b457`](https://github.com/morpho-org/sdks/commit/616b4578edd3509ff3cf4e666f958f16e3bcdcab), [`297e948`](https://github.com/morpho-org/sdks/commit/297e94823b86359d4bbeda2d70dd79abac0c1a8a)]:
  - @morpho-org/blue-sdk@6.9.0
  - @morpho-org/blue-sdk-viem@5.7.0
  - @morpho-org/morpho-ts@2.13.0

## 5.10.1

### Patch Changes

- [#1045](https://github.com/morpho-org/sdks/pull/1045) [`c6756ed`](https://github.com/morpho-org/sdks/commit/c6756eddc5c4f9b60f966e5ab2eb0403000a6874) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deployless `fetchVault` now reports `publicAllocatorConfig` as `undefined` when the vault has not enabled the chain's PublicAllocator as an allocator, matching the multicall path. Previously the deployless path returned a zeroed `{ admin, fee, accruedFee }` config whenever the chain had a PublicAllocator, which made Vault V1 shared-liquidity planning treat the vault as reallocatable. The generated `GetVault` query ABI gains a `hasPublicAllocator` flag.

- [#1063](https://github.com/morpho-org/sdks/pull/1063) [`ebaba84`](https://github.com/morpho-org/sdks/commit/ebaba84e28832c2d1935c9f21ab3b37d037b18dd) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add the canonical Permit2 contract address (`0x000000000022D473030F116dDEE9F6B43aC78BA3`) to the Monad (chain id 143) and Stable (chain id 988) entries in the shared address registry, enabling Permit2 approval flows (Bundler3 and Midnight periphery) on both chains.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entries.

- Updated dependencies [[`c6756ed`](https://github.com/morpho-org/sdks/commit/c6756eddc5c4f9b60f966e5ab2eb0403000a6874), [`ebaba84`](https://github.com/morpho-org/sdks/commit/ebaba84e28832c2d1935c9f21ab3b37d037b18dd)]:
  - @morpho-org/blue-sdk-viem@5.6.1
  - @morpho-org/morpho-ts@2.12.0

## 5.10.0

### Minor Changes

- [#1053](https://github.com/morpho-org/sdks/pull/1053) [`6a2b225`](https://github.com/morpho-org/sdks/commit/6a2b2254b9e851648956812afacc371ae16236d6) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Compute Midnight quote guards from rounded per-fill settlement amounts and an optional current settlement fee so returned offers cannot imply a worse aggregate price than the requested guard.

- [#1027](https://github.com/morpho-org/sdks/pull/1027) [`6ad775f`](https://github.com/morpho-org/sdks/commit/6ad775fc794b1b164fef5defaf10f2d32a889fd1) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Preserve immutable Blue collateral projections and direct onchain Vault V1 fetch results, project Vault V1 market, loss, and fee accounting when computing migration bounds, deprecate cached collateral-allocation proportions and the positional nested-vault parent-allocation constructor argument, and ignore residual nested-vault shares when their parent allocation is zero.

### Patch Changes

- [#1020](https://github.com/morpho-org/sdks/pull/1020) [`f4a0ee8`](https://github.com/morpho-org/sdks/commit/f4a0ee8a0b7be960574246b35c8fb7ec2d2858b3) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Correct Midnight taker examples to preserve the caller's requested asset target and explicit unit guard while forwarding the complete fallback offer list.

- [#1042](https://github.com/morpho-org/sdks/pull/1042) [`5e09aa2`](https://github.com/morpho-org/sdks/commit/5e09aa2c2bb091c9ace4a5bda200e2ca520227b2) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Compare token addresses case-insensitively: `getUnwrappedToken` resolves lowercased wrapped-token addresses against the checksummed registry (and re-registering the same mapping under a different casing no longer creates a duplicate key), while `fetchHolding`/`fetchToken` now detect permissioned Backed/wrapper tokens, wstETH, and the native token regardless of the caller's address casing.

- [#1049](https://github.com/morpho-org/sdks/pull/1049) [`2c973f5`](https://github.com/morpho-org/sdks/commit/2c973f522e394722d056e808524dabe731ea0c6d) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `OfferUtils.getConsumableUnits` now validates the settlement fee against the offer price before returning unit-capped capacity, so a unit-capped buy offer whose fee exceeds its price throws `SettlementFeeExceedsPriceError` instead of being reported as consumable.

- [#1048](https://github.com/morpho-org/sdks/pull/1048) [`0a3e9a3`](https://github.com/morpho-org/sdks/commit/0a3e9a32b184164ed774d6aae35868987e622597) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Floor `totalBorrowAssets` at zero in `Market.repay` when a full-share repayment rounds borrow assets up above the market total, instead of throwing a `bigint` underflow. Mirrors the protocol's `zeroFloorSub` accounting.

- [#1047](https://github.com/morpho-org/sdks/pull/1047) [`b293635`](https://github.com/morpho-org/sdks/commit/b293635fca0ff8fcc9c3817db4e231b2e07a3142) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Preserve canonical empty calldata when adding transaction metadata so value-bearing calls keep their `receive()` semantics.

- [#1022](https://github.com/morpho-org/sdks/pull/1022) [`cadae0f`](https://github.com/morpho-org/sdks/commit/cadae0fb873aa9bdeb2676845bd81eda401e7d01) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Reject cached ratifier trees whose visible offers, padding, leaves, root, or height do not describe the same tree, and avoid revalidating the full tree for every ratified offer.

- Updated dependencies [[`5e09aa2`](https://github.com/morpho-org/sdks/commit/5e09aa2c2bb091c9ace4a5bda200e2ca520227b2), [`2c973f5`](https://github.com/morpho-org/sdks/commit/2c973f522e394722d056e808524dabe731ea0c6d), [`b26a427`](https://github.com/morpho-org/sdks/commit/b26a427ea98c314e0fec761e6ffec7f439f35891), [`0a3e9a3`](https://github.com/morpho-org/sdks/commit/0a3e9a32b184164ed774d6aae35868987e622597), [`6a2b225`](https://github.com/morpho-org/sdks/commit/6a2b2254b9e851648956812afacc371ae16236d6), [`6ad775f`](https://github.com/morpho-org/sdks/commit/6ad775fc794b1b164fef5defaf10f2d32a889fd1), [`cadae0f`](https://github.com/morpho-org/sdks/commit/cadae0fb873aa9bdeb2676845bd81eda401e7d01)]:
  - @morpho-org/morpho-ts@2.11.2
  - @morpho-org/blue-sdk-viem@5.6.0
  - @morpho-org/blue-sdk@6.8.0
  - @morpho-org/midnight-sdk@1.4.0

## 5.9.0

### Minor Changes

- [#1007](https://github.com/morpho-org/sdks/pull/1007) [`55d0ade`](https://github.com/morpho-org/sdks/commit/55d0ade66c7e48aeae478f40df3d2bf2e9b61c0e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deprecate `getDaiPermitTypedData` and `DaiPermitArgs`. The SDK routes DAI approvals through Permit2 / classic approval internally — DAI's non-standard boolean permit (any positive `allowance` authorizes `type(uint256).max`, not the passed amount) is incompatible with the ERC-2612 simple-permit path — so this standalone helper is unused by every SDK flow. It stays exported for one more minor and will be removed in the next major; prefer the Permit2 flow. The `morpho-sdk` facade re-exports (`utils`, `/blue/utils`, `/blue/types`) carry the same `@deprecated` annotation.

- [#985](https://github.com/morpho-org/sdks/pull/985) [`94dbd38`](https://github.com/morpho-org/sdks/commit/94dbd387337f31a522f339958881d0c5d2326af2) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Publish the pinned BlueBundlesV1 ABI and deprecate all Vault V1 shared-liquidity algorithm and
  Bundler3 composition surfaces in Morpho SDK, plus the WDK Vault V1 borrow input. Use Vault V2
  BluePublicAllocator reallocations for new integrations; all deprecated Vault V1 surfaces will be
  removed in the next major.

### Patch Changes

- [#959](https://github.com/morpho-org/sdks/pull/959) [`be2ad49`](https://github.com/morpho-org/sdks/commit/be2ad49eb1cde99f5b68528616c244bee590f782) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Route the `MorphoVaultV1` and `MorphoVaultV2` action-method chain checks through the shared `validateChainId` helper instead of inlining the `ChainIdMismatchError` guard at each call site. Pure internal maintenance: the thrown error class and arguments are unchanged, and the `getData` guards keep their intentional chainless-client tolerance.

- [#1006](https://github.com/morpho-org/sdks/pull/1006) [`014364e`](https://github.com/morpho-org/sdks/commit/014364ee2e9efd45f16ca5104780f4ab041c9d65) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Bind `MidnightApi.fetchBook` and `fetchBooks` results to the requested market. Both now recompute the market id from each returned book's own params with `MarketUtils.toId` and throw `InvalidMidnightApiResponseError` when it does not match the advertised `market_id`, so a hostile or compromised API cannot pair a trusted id with foreign market metadata. `fetchBook` additionally rejects a book whose id differs from the requested one, and `fetchBooks` rejects any book outside a supplied `marketIds` filter. This mirrors the derive-and-compare rebinding already enforced on the takeable-offers path. `morpho-sdk` re-exports this API via its `/midnight/api` facade and takes a matching patch so facade consumers resolve the fixed dependency.

- [#985](https://github.com/morpho-org/sdks/pull/985) [`94dbd38`](https://github.com/morpho-org/sdks/commit/94dbd387337f31a522f339958881d0c5d2326af2) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Clamp Permit2 SignatureTransfer allowances to the full uint256 range instead of the uint160
  AllowanceTransfer limit.
- Updated dependencies [[`55d0ade`](https://github.com/morpho-org/sdks/commit/55d0ade66c7e48aeae478f40df3d2bf2e9b61c0e), [`2601458`](https://github.com/morpho-org/sdks/commit/26014581bf7470bc090c4837bd9ed3cf6fc8f31b), [`014364e`](https://github.com/morpho-org/sdks/commit/014364ee2e9efd45f16ca5104780f4ab041c9d65), [`94dbd38`](https://github.com/morpho-org/sdks/commit/94dbd387337f31a522f339958881d0c5d2326af2)]:
  - @morpho-org/blue-sdk-viem@5.5.0
  - @morpho-org/morpho-ts@2.11.1
  - @morpho-org/midnight-sdk@1.3.1

## 5.8.0

### Minor Changes

- [#953](https://github.com/morpho-org/sdks/pull/953) [`17f430b`](https://github.com/morpho-org/sdks/commit/17f430b15c25c50129ff461a7315a7e1acaa64b1) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Register the canonical `VaultBundlesV1` and `BlueBundlesV1` deployments in the `bundles` group of
  `ChainAddresses`, alongside the existing `bundles.vaultExitBundlesV1` entry. The `AddressLabel`
  union gains `bundles.vaultBundlesV1` and `bundles.blueBundlesV1`, so
  `getChainAddress(chainId, "bundles.vaultBundlesV1")`,
  `getChainAddress(chainId, "bundles.blueBundlesV1")`, and `registerCustomAddresses` resolve the new
  entries like any other registry address. Both fields are optional so chains that only expose
  `vaultExitBundlesV1` remain valid.

  Addresses are sourced from the canonical deployment registry
  (`morpho-org/deployments` `address-book.json`) and cover Ethereum, Base, Arbitrum, Optimism,
  Polygon, World Chain, Unichain, HyperEVM, Katana, Monad, Stable, Tempo, and Robinhood Chain — the
  same thirteen chains that already register `VaultExitBundlesV1`.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their
  latest releases resolve the new registry entries.

### Patch Changes

- Updated dependencies [[`17f430b`](https://github.com/morpho-org/sdks/commit/17f430b15c25c50129ff461a7315a7e1acaa64b1)]:
  - @morpho-org/morpho-ts@2.11.0
  - @morpho-org/blue-sdk@6.7.0

## 5.7.0

### Minor Changes

- [#949](https://github.com/morpho-org/sdks/pull/949) [`67399ed`](https://github.com/morpho-org/sdks/commit/67399ed6eb1b7ffa062828e1f5d970795adce03a) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Expose Vault V2 allocator entities, fetchers, and utilities, plus omitted in-kind redemption and Midnight surfaces. Add raw Blue and Midnight protocol subpaths, qualify protocol-specific exports in the shared facades, and expose the error identities, revert classifiers, permit builders, MetaMorpho encoders, allowance metadata, and PreLiquidation defaults required by those surfaces. Deprecate ambiguous protocol-specific names, Blue's custom fetch `chainId` override, and the redundant deployless-only Vault V2 fetcher.

### Patch Changes

- [#949](https://github.com/morpho-org/sdks/pull/949) [`67399ed`](https://github.com/morpho-org/sdks/commit/67399ed6eb1b7ffa062828e1f5d970795adce03a) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Bound Vault V2 shared-cap operation searches so non-monotonic rounding cannot produce reallocations far above the requested liquidity.

- Updated dependencies [[`67399ed`](https://github.com/morpho-org/sdks/commit/67399ed6eb1b7ffa062828e1f5d970795adce03a)]:
  - @morpho-org/blue-sdk-viem@5.4.0

## 5.6.0

### Minor Changes

- [#919](https://github.com/morpho-org/sdks/pull/919) [`402175b`](https://github.com/morpho-org/sdks/commit/402175b32cc37e0da9e7b33495080a695941fa71) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add canonical `vaultV1PublicAllocatorAbi` and `vaultV2BluePublicAllocatorAbi` exports plus per-chain `vaultV1PublicAllocator` and `vaultV2BluePublicAllocator` registry entries to `morpho-ts`, preserving `publicAllocatorAbi` and `publicAllocator` as deprecated V1 aliases. Move the shared `marketParamsAbi` source of truth to its `abis/marketParams` leaf export while preserving the aggregate `abis` and `blue-sdk` re-exports, and raise the `blue-sdk` peer range to the introducing `morpho-ts` minor. Add Vault V2 allocation-cap helpers and the updated `canPullFromIdle`/`canPullFromMarket`/WAD-scaled penalty config types to `blue-sdk`, accept iterable active-adapter, vault-allowlist, and reallocation-plan inputs while materializing them before repeated use, add chain-registry-backed deployless and fallback reads to `blue-sdk-viem`, and expose Vault V2 shared-liquidity discovery, planning, metrics, maximum-penalty filtering, and flat market/idle reallocations through `morpho-sdk` Blue flows.

  V2 bundles now reject chains without a registered BluePublicAllocator before exposing requirements, pull the proportional loan-token penalty through GeneralAdapter1, grant the allocator an exact non-skippable allowance from Bundler3 after first resetting it to zero, pass the configured `uint64 penalty` in calldata, and keep the nonpayable allocator calls out of `tx.value`. `VaultV2BluePublicAllocatorConfig` is hydrated as a class with exact per-call penalty calculation, `VaultV2BlueMarketPublicAllocatorConfig` computes max-in capacity from its absolute cap, and plan totals stay local to their consumers. The planner mirrors contract execution order for penalties, source deallocation, first vault accrual (including zero-elapsed loss recognition), and target allocation; freezes the resulting relative-cap denominator across later calls for that vault; separates shared-ID validation from non-shared upper-bound search, may exceed an operation's preferred ceiling when a penalty donation imposes a higher shared-cap lower bound, and conservatively omits max-failing shared-cap candidates instead of scanning non-monotonic base-unit amounts; keeps every adapter coherent with one canonical simulated state per Morpho market; preserves supplied address casing while matching vaults and adapters case-insensitively; rejects incomplete allocator snapshots instead of silently reporting no liquidity; rejects non-positive operation amounts and same-market moves across adapters; and uses the latest timestamp in its complete input snapshot by default.

  Use coherent protocol-specific names across the V1 and V2 reallocation APIs, including `VaultV1ReallocationData`, `VaultV2BlueReallocationData`, `computeVaultV1Reallocations`, `VaultV2BluePublicAllocatorOptions`, `VaultV2BluePublicAllocatorConfig`, its fetcher family, and Vault V2-prefixed Bundler actions. Add `MorphoBlue.getVaultV1ReallocationData`, `getVaultV1Reallocations`, `getVaultV2BlueReallocationData`, and `getVaultV2BlueReallocations`; preserve the published unversioned `getReallocationData` and `getReallocations` as deprecated V1 aliases. Both versioned planners reject reallocation snapshots from another chain. Keep V1's `defaultMaxWithdrawalUtilization` configurable, and add V2's scalar `maxWithdrawalUtilization` for its friendly phase while retaining the 100% adversarial fallback.

  Compatibility note: this minor intentionally accepts four breaking changes. `VaultV2MorphoMarketV1Adapter.ids()` and `VaultV2MorphoMarketV1AdapterV2.ids()` now return the labeled readonly tuple `readonly [adapterCapId: Hash, collateralCapId: Hash, adapterMarketCapId: Hash]` instead of mutable `Hash[]`, while `VaultV2MorphoVaultV1Adapter.ids()` now returns `readonly [adapterCapId: Hash]`; `MorphoBlue.withdraw`, `borrow`, and `refinance` may now return `Transaction<ERC20ApprovalAction>` from `getRequirements()` for Vault V2 penalty funding; `BlueWithdrawAction`, `BlueBorrowAction`, `BlueSupplyCollateralBorrowAction`, and `BlueRefinanceAction` now require `reallocationPenaltyAssets`; and Vault V2 reallocation discovery now accepts only zero-penalty vaults by default. Runtime ordering for `ids()` is unchanged. Consumers should spread `ids()` when a mutable array is required, handle approval transactions in exhaustive requirement consumers, set `reallocationPenaltyAssets: 0n` in handwritten V1 or no-penalty action descriptors, and explicitly set `maxPenalty` when opting into a nonzero Vault V2 allocator penalty. Explicit and hand-built penalties remain supported up to WAD (100%), preserving the existing maximum.

  Name allocation-cap helpers `adapterCapId`, `collateralCapId`, and `adapterMarketCapId`. Preserve the published `adapterId`, `collateralId`, and `marketParamsId` helpers as deprecated aliases.

  Add an explicit `MorphoBorrowWithVaultV2ReallocationsOptions` WDK opt-in for Vault V2 reallocations and their possible approval requirement while preserving the legacy Vault V1-only `MorphoBorrowOptions` input and authorization-only requirement result type. Reallocation plans must use exactly one vault version per transaction.

### Patch Changes

- [#939](https://github.com/morpho-org/sdks/pull/939) [`007eebf`](https://github.com/morpho-org/sdks/commit/007eebf49ca9e67039eeac1445a5c74f7a64841f) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Include Vault V2 per-market rounding headroom in bounded in-kind redeem share permits and approvals.

- [#936](https://github.com/morpho-org/sdks/pull/936) [`cde4052`](https://github.com/morpho-org/sdks/commit/cde4052c5f72e8345aae1b4ae863290e7c5b7f66) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Synchronize maintained chain address and deployment-block registries with the current deployments repository.

- Updated dependencies [[`402175b`](https://github.com/morpho-org/sdks/commit/402175b32cc37e0da9e7b33495080a695941fa71), [`cde4052`](https://github.com/morpho-org/sdks/commit/cde4052c5f72e8345aae1b4ae863290e7c5b7f66)]:
  - @morpho-org/morpho-ts@2.10.0
  - @morpho-org/blue-sdk@6.6.0
  - @morpho-org/blue-sdk-viem@5.3.0

## 5.5.0

### Minor Changes

- [#915](https://github.com/morpho-org/sdks/pull/915) [`2c76ea5`](https://github.com/morpho-org/sdks/commit/2c76ea50ee1f29d2c3a5a74f9bddd9e34910378a) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Add a `bundles` group to `ChainAddresses` for standalone bundle periphery contracts, starting with
  `bundles.vaultExitBundlesV1`. The `AddressLabel` union gains `bundles.vaultExitBundlesV1`, so
  `getChainAddress(chainId, "bundles.vaultExitBundlesV1")` and `registerCustomAddresses` resolve the
  new entry like any other registry address. Register the canonical `VaultExitBundlesV1` deployments
  and deployment blocks on Ethereum, Base, Arbitrum, Optimism, Polygon, World Chain, Unichain,
  HyperEVM, Katana, Monad, Stable, Tempo, and Robinhood Chain.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their
  latest releases resolve the new registry entry.

  Add Vault V1 and Vault V2 in-kind redemption actions and entity methods backed by
  VaultExitBundlesV1, including bounded share permit/approval requirements, Vault V2's two-field
  permit domain, snapshot coverage validation, and Morpho Blue balance checks.
  Vault V2's `toShares` now accepts an optional rounding direction so callers can reproduce its
  rounded-up withdrawal preview without duplicating share-conversion math.
  Vault V1 exits also reject vaults configured as Morpho Blue's fee recipient, which the periphery
  cannot safely account for when protocol fee shares accrue.
  Add a minimal Vault V2 preview helper for frontend eligibility, market capacity, and proceeds.
  Match the deployed contract at upstream commit `9994e6abe5b18d5f7e0d6bd666f85eb259e3312f`,
  including its idle-assets-first Vault V2 exit behavior. The deployed ABI is unchanged. Fork tests
  now use the canonical Ethereum deployment directly.

### Patch Changes

- Updated dependencies [[`2c76ea5`](https://github.com/morpho-org/sdks/commit/2c76ea50ee1f29d2c3a5a74f9bddd9e34910378a)]:
  - @morpho-org/morpho-ts@2.9.0
  - @morpho-org/blue-sdk@6.5.0

## 5.4.1

### Patch Changes

- [#903](https://github.com/morpho-org/sdks/pull/903) [`d8ec434`](https://github.com/morpho-org/sdks/commit/d8ec434fc82ba50f9d601e04c61351b8a9f5dc89) Thanks [@yum0e](https://github.com/yum0e)! - Expose known Midnight mempool validation rules and normalize the `min_offer_assets_usd` details. Preserve unknown rules and non-null detail shapes so router policy additions remain compatible with older SDK clients.

- Updated dependencies [[`d8ec434`](https://github.com/morpho-org/sdks/commit/d8ec434fc82ba50f9d601e04c61351b8a9f5dc89)]:
  - @morpho-org/midnight-sdk@1.3.0

## 5.4.0

### Minor Changes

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

## 5.3.4

### Patch Changes

- [#901](https://github.com/morpho-org/sdks/pull/901) [`a7dfeed`](https://github.com/morpho-org/sdks/commit/a7dfeed9dcd1498dfdb6e33b64d9b94bbd472575) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Simplify and correct the README: add a link to the full documentation, replace the two duplicate action tables with a single concise one, and trim the usage examples to a few accurate flows.

## 5.3.3

### Patch Changes

- [#893](https://github.com/morpho-org/sdks/pull/893) [`0460ea0`](https://github.com/morpho-org/sdks/commit/0460ea08ecbd8a8634a743b6b411c49a6c560fe5) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix loan-asset supply reverting on quiet markets. `MorphoBlue.supply` now
  derives `maxSharePrice` from the 2h-forward-accrued market instead of the raw
  `marketData` snapshot.

  Previously the supply path computed the slippage bound from the un-accrued
  `marketData` snapshot (as of the market's on-chain `lastUpdate`), while on-chain
  `morphoSupply` accrues interest `lastUpdate → execution` before enforcing the
  bound. Accrual raises the supply share price, so on a market that hasn't accrued
  recently the accrued price rose past the default 0.03% `slippageTolerance`
  ceiling and the bundle reverted on `maxSharePrice` — e.g. at ~10% APR / 90%
  utilization, ~0.03% is only a few days of accrual, so a quiet market reverted
  systematically. This is the supply counterpart of the repay fix; the
  `withdraw` / `borrow` paths use a lower `minSharePrice` bound that accrual only
  relaxes, so they were unaffected.

## 5.3.2

### Patch Changes

- [#888](https://github.com/morpho-org/sdks/pull/888) [`be008d6`](https://github.com/morpho-org/sdks/commit/be008d6ba2ad3a158b93b1cd201be8c29e56eef2) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Send the installed `@morpho-org/midnight-sdk` package version with Midnight API requests instead of a hardcoded SDK version.

  Keep the version lookup compatible with both ESM and CommonJS consumers, including through the Midnight API re-export from `@morpho-org/morpho-sdk`.

- [#888](https://github.com/morpho-org/sdks/pull/888) [`be008d6`](https://github.com/morpho-org/sdks/commit/be008d6ba2ad3a158b93b1cd201be8c29e56eef2) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Derive standalone Midnight offer group IDs with the router-compatible singleton group algorithm across trees, mempool validation, and ratifier helpers.

  **Breaking change:** remove the `TreeUtils.buildDescriptor` `preserveStandaloneGroups` option. This escape hatch produced router-incompatible standalone groups and should not have been part of the public API.

- [#891](https://github.com/morpho-org/sdks/pull/891) [`6c14469`](https://github.com/morpho-org/sdks/commit/6c14469d3532d379139d74bcf5dd710e43544fa0) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Respect Vault V2 receive-share gates when accruing performance and management fees, including in fetched accrual state and downstream transaction share-price bounds.

- Updated dependencies [[`be008d6`](https://github.com/morpho-org/sdks/commit/be008d6ba2ad3a158b93b1cd201be8c29e56eef2), [`be008d6`](https://github.com/morpho-org/sdks/commit/be008d6ba2ad3a158b93b1cd201be8c29e56eef2), [`6c14469`](https://github.com/morpho-org/sdks/commit/6c14469d3532d379139d74bcf5dd710e43544fa0)]:
  - @morpho-org/midnight-sdk@1.2.1
  - @morpho-org/blue-sdk@6.4.0
  - @morpho-org/blue-sdk-viem@5.2.1

## 5.3.1

### Patch Changes

- [#886](https://github.com/morpho-org/sdks/pull/886) [`b12f8a2`](https://github.com/morpho-org/sdks/commit/b12f8a2511a27cb42738366ec9d295414ced5b6a) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix assets-mode repay reverting on quiet markets. `MorphoBlue.repay` and
  `MorphoBlue.repayWithdrawCollateral` now derive `maxSharePrice` from the
  2h-forward-accrued market in **both** repay modes, not just shares mode.

  Previously the assets path computed the slippage bound from the un-accrued
  `positionData.market` snapshot (as of the market's on-chain `lastUpdate`),
  while on-chain `morphoRepay` accrues interest `lastUpdate → execution` before
  enforcing the bound. On a market that hasn't accrued recently, the accrued
  borrow share price rose past the default 0.03% `slippageTolerance` ceiling and
  the bundle reverted — e.g. at ~8% APR, 0.03% is only ~1.3 days of accrual, so a
  quiet market reverted systematically. Direct core `repay` (no bundler, no
  bound) was unaffected, which is why the fallback path succeeded while
  app.morpho.org did not.

## 5.3.0

### Minor Changes

- [#815](https://github.com/morpho-org/sdks/pull/815) [`e7578c3`](https://github.com/morpho-org/sdks/commit/e7578c3c205c3559bf1b7498030d818a0cc04220) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Add first-iteration Midnight action flows under `client.morpho.midnight(chainId)`, expose Midnight SDK API helpers through `morpho-sdk/midnight-api` and shared ABI/constant/error/utility entrypoints, and expose pure Midnight transaction builders for the markets-app taker, maker, redeem, repay/withdraw, and cancel flows.

  The Midnight entity returns lazy action outputs with `getRequirements()` and synchronous `buildTx(...)` methods, matching the existing `morpho-sdk` action pattern while accepting fixed-rate API quote takeable offers directly. UI labels, rate display logic, and offer-chain presentation stay on the integrator side.

  Midnight market transaction builders are synchronous and consume caller-provided `marketData` state, while `redeem` consumes a single caller-provided `positionData` snapshot that includes its hydrated market. Maker-offer action builders consume caller-provided `offersData` from `getOffersData(...)`, which creates the tree from the same entries accepted by `Tree.create(...)` and runs mempool validation. `getMarketData(...)`, `getPositionData(...)`, and `getOffersData(...)` remain async helpers so integrators can prepare state once, compose UI/validation around it, and then build transactions without hidden reads. Callers can pin several reads to one externally fetched block by forwarding its `blockNumber` through the fetch parameters.

  Midnight Bundles token pulls use approval-based execution in this first iteration: `getRequirements()` returns ERC20 approval calls, and encoded bundle calls pass `PermitKind.None`. ERC2612 token permits, Permit2 SignatureTransfer token pulls, unit-target take helpers, exposed taker `reduceOnly`, referral fee controls, max-continuous-fee controls, and generic collateral withdrawal lists are left to follow-up work.

  Allow fork tests to select Anvil's Osaka hardfork so deployed Midnight bytecode using the `CLZ` opcode can be exercised end to end.

  Borrow-side flows are explicit: `takeBorrow` and `makeBorrow` borrow without supplying collateral, while `supplyCollateralTakeBorrow` and `supplyCollateralMakeBorrow` perform collateral-supply plus borrow flows. Public maker flows are exposed through async entity methods such as `makeLend`, `makeBorrow`, and `supplyCollateralMakeBorrow`; they accept raw offer or group inputs, prepare and validate `offersData` internally, then return lazy requirement and transaction handles. Maker submit metadata exposes all submitted group ids, and the ratifier helpers enforce that the submitted tree uses one ratifier.

  Named take transaction builders validate that their takeable offers match the expected maker side, and named maker entity flows validate that prepared maker trees match the expected maker side. Borrow takes require a positive `maxUnits`, repayment-withdrawal flows reject unknown collateral indexes before exposing requirements, and partial group cancellation rejects amounts outside the onchain offer-cap range. `getOffersData(...)` stays side-agnostic so callers can prepare any valid tree.

  Validation runs before requirements are exposed: takeable offers must match the requested flow, redemption cannot exceed position credit, approval amounts and operators are checked before allowance short-circuits, and market inputs must belong to the selected Midnight deployment. Maker preparation also preserves caller-owned offer group arrays.

  Bind security-sensitive flow artifacts to their preparation context: Ecrecover submissions use the canonical payload retained for the signed tree instead of trusting payload bytes supplied to `buildTx`, typed-data signing rejects wallets on another chain, and redemption accepts only owner-bound position snapshots for the requested account.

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

### Patch Changes

- Updated dependencies [[`e7578c3`](https://github.com/morpho-org/sdks/commit/e7578c3c205c3559bf1b7498030d818a0cc04220)]:
  - @morpho-org/midnight-sdk@1.2.0

## 5.2.0

### Minor Changes

- [#871](https://github.com/morpho-org/sdks/pull/871) [`36e9607`](https://github.com/morpho-org/sdks/commit/36e9607bfe40f442e9fce174df8bfcc6ff94f73f) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix Blue shares-mode repay so a `nativeAmount` that covers the full debt no longer emits a spurious loan-token approval requirement.

  `MorphoBlue.repay` / `repayWithdrawCollateral` derive the ERC-20 pulled in shares mode from the 2h-forward-accrued, rounded-up `toBorrowAssets(shares)`. Previously the entity threw `NativeAmountExceedsTransferAmountError` when `nativeAmount` exceeded that upper bound and always computed `erc20Amount = borrowAssets - nativeAmount`, so a repay funded entirely by native ETH left a tiny positive residual and `getRequirements()` returned a wNative approval/permit requirement that was never actually needed.

  The ERC-20 pulled is now clamped: `erc20Amount = max(0, borrowAssets - nativeAmount)`. When native covers (or exceeds) the borrow assets, nothing is pulled as ERC-20 — the bundle wraps the native and skims any residual wNative back to the receiver (the existing shares-mode skim) — so a fully-native shares repay emits no loan-token approval requirement.

  `NativeAmountExceedsTransferAmountError` is now deprecated (no longer thrown) and will be removed in the next major.

### Patch Changes

- Updated dependencies [[`552ab7b`](https://github.com/morpho-org/sdks/commit/552ab7b9d00e8bb0ec8c6718c798ccc1943d76d4), [`966bdc4`](https://github.com/morpho-org/sdks/commit/966bdc413e54f1cef65fffed7da92479f1322baf)]:
  - @morpho-org/blue-sdk-viem@5.2.0

## 5.1.2

### Patch Changes

- [#862](https://github.com/morpho-org/sdks/pull/862) [`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Fix published CJS/ESM package entrypoint metadata so legacy main/type resolution and conditional exports point at built files.

- Updated dependencies [[`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57)]:
  - @morpho-org/blue-sdk@6.3.1
  - @morpho-org/blue-sdk-viem@5.1.3

## 5.1.1

### Patch Changes

- [#849](https://github.com/morpho-org/sdks/pull/849) [`ca3d727`](https://github.com/morpho-org/sdks/commit/ca3d7276012f37238646f99212ee12416aba2b43) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Harden Midnight SDK API, fetch, offer, group, tree, and package-export behavior for Cantina audit findings.

- Updated dependencies [[`ca3d727`](https://github.com/morpho-org/sdks/commit/ca3d7276012f37238646f99212ee12416aba2b43)]:
  - @morpho-org/morpho-ts@2.8.0

## 5.1.0

### Minor Changes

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

## 5.0.0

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

- [#833](https://github.com/morpho-org/sdks/pull/833) [`e99bd39`](https://github.com/morpho-org/sdks/commit/e99bd39c760ead2779bf72ffa39ef3d93ae258f4) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add offchain `setAuthorizationWithSig` support for Morpho Blue bundled paths and switch entity `buildTx` to accept an array of signatures.

  When the client opts into offchain signatures (`supportSignature: true`), `getRequirements()` on the authorization-bearing Blue paths (`borrow`, `withdraw`, `supplyCollateralBorrow`, `repayWithdrawCollateral`, `refinance`) now returns a signable `Requirement` instead of a standalone `setAuthorization` transaction. Signing it yields an `AuthorizationRequirementSignature` that `buildTx` folds into the bundle as a `setAuthorizationWithSig` call, so GeneralAdapter1 is authorized in-bundle with no separate onchain transaction.

  **Breaking:** every entity `buildTx` now accepts an array of signatures (`buildTx(signatures?: readonly RequirementSignature[])`) instead of a single optional signature. Pass `buildTx([permitSignature])` where you previously passed `buildTx(permitSignature)`; combine the permit and authorization signatures in the same array for paths that need both (e.g. `supplyCollateralBorrow`). The array is split internally via the new `selectRequirementSignatures` helper (built on the `isPermitSignature` / `isAuthorizationSignature` type guards). `RequirementSignature` is now the discriminated union `PermitRequirementSignature | AuthorizationRequirementSignature`, and `Requirement<T>` is generic over the signature it produces.

  **Hardening of the signature array:** `buildTx` now rejects a `signatures` array that carries more than one signature of the same kind, or a signature kind the path does not consume, instead of silently keeping only the first — surfaced as the new `AmbiguousRequirementSignaturesError` / `UnexpectedRequirementSignatureError`. The authorization path is also pinned to the chain's GeneralAdapter1: `getBlueAuthorizationAction(chainId, signature)` now takes the `chainId` and throws `BundlerErrors.UnexpectedSignature` unless `authorized` is exactly GeneralAdapter1, so a bundle can never grant Morpho operator rights to an unintended address.

  New public surface: `AuthorizationAction`, `AuthorizationSignatureArgs`, `AuthorizationRequirementSignature`, `PermitRequirementSignature`, `isPermitSignature`, `isAuthorizationSignature`, `selectRequirementSignatures`, `SelectedRequirementSignatures`, `encodeBlueSignatureAuthorization`, `getBlueAuthorizationAction` (now `(chainId, signature)`), the `morphoSetAuthorizationWithSig` bundler action, `BundlerErrors.UnexpectedSignature`, `AmbiguousRequirementSignaturesError`, and `UnexpectedRequirementSignatureError`. `getBlueAuthorizationRequirement` gains a `supportSignature` option.

  **Breaking rename:** the previously-exported `getRequirementsAction` helper is renamed to `getTokenRequirementActions` and exported from the signature action surface. Its return type is `Action[]`; the new name reflects that it encodes the token permit / permit2 requirement into a list of bundler actions. Update imports of `getRequirementsAction` to `getTokenRequirementActions`.

  `@morpho-org/wdk-protocol-lending-morpho-evm` is updated to pass single signatures as arrays to `buildTx` and widens `getBorrowRequirements` to surface the new signable authorization requirement. `MorphoBorrowOptions` gains a `requirementSignature` field, plumbed through `borrow` / `quoteBorrow`, so a signed authorization fetched via `getBorrowRequirements` (when `supportSignature: true`) can be folded into the bundle as `setAuthorizationWithSig` instead of requiring a separate `setAuthorization` transaction.

  `@morpho-org/liquidity-sdk-viem` bumps its `@morpho-org/morpho-sdk` peer-dependency range to `^5.0.0` to track the new major (the previous `^3.0.0` range no longer matched the published version).

- [#839](https://github.com/morpho-org/sdks/pull/839) [`cdff8c4`](https://github.com/morpho-org/sdks/commit/cdff8c458445d4ad7ff596ec316a5a8e8c0a12f3) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Remove the deprecated `ReallocationData.getAvailableLiquidityToTargetUtilization` alias. Use `getAvailableLiquidityToUtilization` instead — it has the same signature and behavior; only the method name (and its `targetUtilization` parameter, now `utilization`) changed.

### Minor Changes

- [#712](https://github.com/morpho-org/sdks/pull/712) [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4) Thanks [@0xbulma](https://github.com/0xbulma)! - Move shared Blue and Midnight SDK primitives to `@morpho-org/morpho-ts`: chain metadata, address/deployment registries, fixed-point math helpers, shared bigint types, typed registry/math errors, `ORACLE_PRICE_SCALE`, `assertNonNegative`, and `_try`.

  Expose shared ABI literals through `@morpho-org/morpho-ts/abis` so root utility imports do not load the ABI table.

  Model addresses as a unified flat Morpho registry so Blue and Midnight addresses live on the same chain entry and resolve through the protocol-agnostic `getChainAddresses`, `getChainAddress`, and `registerCustomAddresses` helpers.

  Keep `@morpho-org/blue-sdk` compatible by re-exporting the extracted chain, address, math, `_try`, and error surfaces from `@morpho-org/morpho-ts`, and remove the now-unused lodash registry merge dependencies from `@morpho-org/blue-sdk`.

  Expose the shared address registry helpers and registry types through `@morpho-org/morpho-sdk` so integrators can import the cross-protocol address surface from the main SDK package.

  Update maintained dependents of `@morpho-org/blue-sdk` and `@morpho-org/morpho-ts`, including peer dependents, so published packages resolve the extracted shared primitives used by the Blue SDK compatibility layer.

### Patch Changes

- [#841](https://github.com/morpho-org/sdks/pull/841) [`1848eb4`](https://github.com/morpho-org/sdks/commit/1848eb47e794acbf50eedd4a10eb51fee8576a1b) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add Robinhood Chain (chain id 4663) to the shared chain and address registries.

  Register the `ChainId.RobinhoodMainnet` enum member, its explorer/native-currency metadata, and its era-2 Morpho Blue, AdaptiveCurveIrm, Bundler3, VaultV2, adapter-factory, registry, oracle-factory, pre-liquidation-factory, and wrapped-native addresses (sourced from the `morpho-org/deployments` address book).

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entry.

- [#828](https://github.com/morpho-org/sdks/pull/828) [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add World Chain USDC with permit version 2 support to the shared address registry.

  Normalize fallback Circle permit token address checks so known USDC/EURC addresses use permit domain version `"2"` regardless of caller-provided address casing.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entry.

- [#823](https://github.com/morpho-org/sdks/pull/823) [`e0208c2`](https://github.com/morpho-org/sdks/commit/e0208c299fa68552cc2b93adbd93b5d30ecaff5c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix the deployless `GetVault` query reverting on all MetaMorpho vaults.

  `fetchVault` (and `fetchAccrualVault`) silently fell back to multicall because the deployless query reverted while decoding the EIP-5267 domain: reading the high-level `eip712Domain()` struct return hits a Solidity via-IR decoding regression that reverts on valid domains. The query now decodes the raw `eip712Domain()` returndata as a tuple, the same workaround already used by `GetToken`. `deployless: "force"` no longer throws and the deployless fast path is restored (one RPC round-trip instead of a full multicall).

  The deployless query now also reads `lostAssets` (MetaMorpho V1.1), so the deployless and multicall paths return identical `Vault` state.

- [#848](https://github.com/morpho-org/sdks/pull/848) [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Update Midnight ABI/hash helpers and register Base Midnight deployment addresses.

- Updated dependencies [[`1848eb4`](https://github.com/morpho-org/sdks/commit/1848eb47e794acbf50eedd4a10eb51fee8576a1b), [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1), [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4), [`e0208c2`](https://github.com/morpho-org/sdks/commit/e0208c299fa68552cc2b93adbd93b5d30ecaff5c), [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb)]:
  - @morpho-org/morpho-ts@2.7.0
  - @morpho-org/blue-sdk-viem@5.1.2
  - @morpho-org/blue-sdk@6.3.0

## 4.2.0

### Minor Changes

- [#813](https://github.com/morpho-org/sdks/pull/813) [`3af165a`](https://github.com/morpho-org/sdks/commit/3af165a3c3c12e66308e6aa77750e6f28d1ab2fe) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add `ReallocationData.getAvailableLiquidityToUtilization` (with a `utilization` parameter) and deprecate the previous `getAvailableLiquidityToTargetUtilization` / `targetUtilization` naming.

  The `target utilization` wording wrongly suggested a market's configured supply-target utilization, whereas the argument is just an arbitrary utilization ceiling the caller wants to bring the market to. The old method is kept as a `@deprecated` alias that delegates to the new one (to be removed in the next major), so existing consumers keep working. Behavior is unchanged.

## 4.1.0

### Minor Changes

- [#796](https://github.com/morpho-org/sdks/pull/796) [`2936ffa`](https://github.com/morpho-org/sdks/commit/2936ffa5ed4c435b1593fb3e99537a95afbb12ad) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add two read-only public-allocator liquidity metrics as `ReallocationData` methods.

  - `ReallocationData.getPublicReallocationLiquidity(marketId, options?)`: total reallocatable liquidity into a market from sibling markets via the PublicAllocator. Never throws on insufficiency (returns `0n`).
  - `ReallocationData.getAvailableLiquidityToTargetUtilization(marketId, targetUtilization?, options?)`: liquidity available to bring a market to `targetUtilization` (default `DEFAULT_SUPPLY_TARGET_UTILIZATION`) — the max borrow keeping post-borrow utilization at or below the target on the post-reallocation supply, i.e. `getBorrowToUtilization({ supply + L, borrow }, targetUtilization)`. Returns only the market's own borrow headroom when `supplyTargetUtilization > targetUtilization`, and `0n` when the market is already at or above the target and the reallocatable liquidity is too small to bring it back under.

## 4.0.0

### Major Changes

- [#767](https://github.com/morpho-org/sdks/pull/767) [`ce4f5dc`](https://github.com/morpho-org/sdks/commit/ce4f5dc855b3d28d5d5f4f9857e6a7b0670fdb59) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Rename the `MarketV1` market abstraction to `Blue` (Morpho Blue, Morpho's immutable variable-rate lending primitive). This is a breaking change to the public surface — every `MarketV1` identifier is now `Blue`:

  - Client factory: `client.marketV1(marketParams, chainId)` → `client.blue(marketParams, chainId)` (and `client.morpho.blue(...)` on the viem extension).
  - Entity: `MorphoMarketV1` → `MorphoBlue`.
  - Actions interface: `MarketV1Actions` → `BlueActions`.
  - Transaction action types and their `type` discriminants: `MarketV1SupplyAction`/`"marketV1Supply"`, `MarketV1WithdrawAction`/`"marketV1Withdraw"`, `MarketV1SupplyCollateralAction`/`"marketV1SupplyCollateral"`, `MarketV1BorrowAction`/`"marketV1Borrow"`, `MarketV1SupplyCollateralBorrowAction`/`"marketV1SupplyCollateralBorrow"`, `MarketV1RepayAction`/`"marketV1Repay"`, `MarketV1WithdrawCollateralAction`/`"marketV1WithdrawCollateral"`, `MarketV1RepayWithdrawCollateralAction`/`"marketV1RepayWithdrawCollateral"`, `MarketV1RefinanceAction`/`"marketV1Refinance"` → the corresponding `Blue…Action` / `"blue…"` names.

  Integrators must update factory calls, type imports, and any `switch`/pattern-matching on action `type` discriminants. The unrelated Vault V2 adapter types that mirror the on-chain `MorphoMarketV1Adapter` contract (`VaultV2MorphoMarketV1Adapter`, `VaultV2MorphoMarketV1AdapterV2`, their `IAccrual…`/`I…` interfaces, and `morphoMarketV1Adapter*Abi`) are unchanged — they keep matching the deployed contract names.

- [#763](https://github.com/morpho-org/sdks/pull/763) [`d79a788`](https://github.com/morpho-org/sdks/commit/d79a7884bdf7a7eed7c38efa4e8456b859e2bc4f) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Remove the deprecated `MorphoClient` class. The only supported entry point is now the viem extension `morphoViemExtension()`, which adds a stateless `morpho` namespace to a viem client.

  Migrate by extending your viem client instead of wrapping it:

  ```ts
  // Before
  import { MorphoClient } from "@morpho-org/morpho-sdk";
  const morpho = new MorphoClient(client, { supportSignature: true });
  const vault = morpho.vaultV1(vaultAddress, 1);

  // After
  import { morphoViemExtension } from "@morpho-org/morpho-sdk";
  const extended = client.extend(
    morphoViemExtension({ supportSignature: true })
  );
  const vault = extended.morpho.vaultV1(vaultAddress, 1);
  ```

  The entity factories (`vaultV1`, `vaultV2`, `marketV1`), their signatures, and the `MorphoClientType` structural type are unchanged — they now live under `client.morpho`.

### Patch Changes

- [#752](https://github.com/morpho-org/sdks/pull/752) [`229fa2e`](https://github.com/morpho-org/sdks/commit/229fa2ed33e2a55fc597dca96220ec4666fc481c) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add Morph and MegaETH chain metadata, deployment addresses, deployment block lower bounds, and wrapped-native mappings.

  Patch maintained packages that depend directly on `@morpho-org/blue-sdk` so their latest releases resolve the new address registry.

- Updated dependencies [[`229fa2e`](https://github.com/morpho-org/sdks/commit/229fa2ed33e2a55fc597dca96220ec4666fc481c), [`fab0186`](https://github.com/morpho-org/sdks/commit/fab018666faef372a7f695edcd4b54e658f73118), [`bb82f64`](https://github.com/morpho-org/sdks/commit/bb82f6488986e91b228469dca12444a962922c84)]:
  - @morpho-org/blue-sdk@6.2.0
  - @morpho-org/blue-sdk-viem@5.1.1

## 3.2.0

### Minor Changes

- [#749](https://github.com/morpho-org/sdks/pull/749) [`6fc29ef`](https://github.com/morpho-org/sdks/commit/6fc29ef1dcfe2bfabd829f334e0ccb5cb42d459a) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add `MarketV1.refinance()` to migrate a position (collateral + debt) atomically from one Morpho Blue market to another sharing the same loan and collateral tokens. Implemented as a flash-collateral bundle via `onMorphoSupplyCollateral`: GA1 deposits on the target, borrows inside the callback, repays the source, then withdraws the source collateral to settle the deferred transfer — no user-side prefunding required. Shares mode is immune to mid-tx accrual; collat-only and partial migrations are supported. Optional `targetReallocations` propagates PublicAllocator `reallocateTo` calls onto the target market so the in-callback borrow can find on-chain liquidity (parity with `borrow()` / `supplyCollateralBorrow()`). Adds nine typed errors (`NegativeBorrowSharesError`, `BorrowAmountAndSharesExclusiveError`, `NegativeMaxRepaySharePriceError`, `RefinanceSameMarketError`, `RefinanceTokenMismatchError`, `RefinanceExceedsCollateralError`, `RefinanceExceedsBorrowSharesError`, `RefinanceExceedsBorrowAssetsError`, `RefinanceSharesMissingBorrowAssetsError`) and the `MarketV1RefinanceAction` discriminant (now including `reallocationFee`).

## 3.1.1

### Patch Changes

- [#746](https://github.com/morpho-org/sdks/pull/746) [`401cf32`](https://github.com/morpho-org/sdks/commit/401cf3244b32fcb00f6c7676b2a43e34a0283cad) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add Arc chain metadata, deployment addresses, deployment block lower bounds, and native-token mapping.

  Patch maintained packages that depend directly on `@morpho-org/blue-sdk` so their latest releases resolve the new address registry.

- [#736](https://github.com/morpho-org/sdks/pull/736) [`797928c`](https://github.com/morpho-org/sdks/commit/797928cd09234c98ac3259f7a07e7961eb670755) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Clarify Bundler3 Morpho Blue share-price guard names in the bundler action surface.

- Updated dependencies [[`401cf32`](https://github.com/morpho-org/sdks/commit/401cf3244b32fcb00f6c7676b2a43e34a0283cad), [`738421e`](https://github.com/morpho-org/sdks/commit/738421e4a428ce361d2fe551746b0c406a0fe31f), [`95b07ef`](https://github.com/morpho-org/sdks/commit/95b07ef56b8146f1084a35834243df4a7399a51d), [`6d59b5a`](https://github.com/morpho-org/sdks/commit/6d59b5abdcdab7f5da3df826ea4556899a5b765d), [`43e6cfc`](https://github.com/morpho-org/sdks/commit/43e6cfcf7eaab0355dccbe3f9f55c59cdac72f0a)]:
  - @morpho-org/blue-sdk@6.1.0
  - @morpho-org/blue-sdk-viem@5.1.0
  - @morpho-org/morpho-ts@2.6.0

## 3.1.0

### Minor Changes

- [#684](https://github.com/morpho-org/sdks/pull/684) [`49b24e7`](https://github.com/morpho-org/sdks/commit/49b24e7e8ffc9e1ff6ea1381b81873de7cccdd83) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Adds `morphoSupply` and `morphoWithdraw` to the local Bundler3 action subset (action types, encoder functions, and `encode` dispatch), used by `marketV1Supply` / `marketV1Withdraw`. This keeps `@morpho-org/bundler-sdk-viem` a devDependency only — the published `morpho-sdk` tarball no longer imports it at runtime.

- [#684](https://github.com/morpho-org/sdks/pull/684) [`49b24e7`](https://github.com/morpho-org/sdks/commit/49b24e7e8ffc9e1ff6ea1381b81873de7cccdd83) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add `marketV1Supply` and `marketV1Withdraw` for the loan asset of a Morpho Blue market, routed through bundler3 / GeneralAdapter1. `marketV1Supply` mirrors `marketV1SupplyCollateral` with `maxSharePrice` (anti-inflation) and optional native wrapping when `loanToken === wNative`. `marketV1Withdraw` mirrors `marketV1Borrow` with `minSharePrice` (slippage) and optional PublicAllocator reallocations to top up market liquidity. Withdraw is signer-bound (no `onBehalf` arg; the bundler uses the transaction initiator, matching `marketV1Borrow`); it supports both `assets` and `shares` modes (via the new generic `AssetsOrSharesArgs` type; `RepayAmountArgs` kept as a deprecated alias). New entity methods `MorphoMarketV1.supply()` (validates `marketData.id === marketParams.id`) and `MorphoMarketV1.withdraw()` expose the same surface. `computeReallocations` takes a canonical `{ operation: "borrow" | "withdraw", amount }` shape (single source of truth for shared-liquidity planning); `MorphoMarketV1.getReallocations` keeps a `{ borrowAmount }` alias for back-compat at the entity boundary. Merges `validateNativeCollateral` and `validateNativeLoan` into a single action-agnostic `validateNativeAsset(chainId, asset)`; the corresponding error class is now `NativeAmountOnNonWNativeAssetError` (`NativeAmountOnNonWNativeCollateralError` is kept as a deprecated alias). New typed errors: `NegativeSupplyAmountError`, `NegativeSupplyMaxSharePriceError`, `ZeroSupplyAmountError`, `NonPositiveWithdrawAmountError`, `NegativeWithdrawMinSharePriceError`, `MutuallyExclusiveWithdrawAmountsError`, `WithdrawExceedsSupplyError`, `WithdrawSharesExceedSupplyError`, `ReallocationWithdrawExceedsMarketSupplyError` (raised by `computeReallocations` when a `"withdraw"` `amount` exceeds the target market's total supply — blocks fee-bearing reallocations on an on-chain-unreachable call).

### Patch Changes

- [#742](https://github.com/morpho-org/sdks/pull/742) [`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fix npm source metadata by publishing full repository URLs and monorepo package directories.

- Updated dependencies [[`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7)]:
  - @morpho-org/blue-sdk@6.0.1
  - @morpho-org/blue-sdk-viem@5.0.1
  - @morpho-org/morpho-ts@2.5.3

## 3.0.0

### Major Changes

- [#655](https://github.com/morpho-org/sdks/pull/655) [`42c27ae`](https://github.com/morpho-org/sdks/commit/42c27ae6cdc6c58426b1d08e6646fd91886a46c0) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Replace public allocator planning inputs with `ReallocationData`, moving reallocation computation off `simulation-sdk` state and adding explicit timestamp-driven reallocation options.

  `ReallocationData.getMarketPublicReallocations` does not carry over the legacy `SimulationState.getMarketPublicReallocations` one-hour `delay` margin. It evaluates target-market vault headroom at `options.timestamp` (or the target market's `lastUpdate` when omitted), so callers that need inclusion-time safety should pass a future timestamp or reserve their own headroom.

### Minor Changes

- [#655](https://github.com/morpho-org/sdks/pull/655) [`42c27ae`](https://github.com/morpho-org/sdks/commit/42c27ae6cdc6c58426b1d08e6646fd91886a46c0) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Extract the Bundler3 action encoding surface needed by morpho-sdk so it no longer depends on @morpho-org/bundler-sdk-viem.

  `BundlerAction.encodeBundle` now computes the native `tx.value` required by value-carrying Bundler3 calls, including `reallocateTo` fees in top-level and callback actions.

- [#655](https://github.com/morpho-org/sdks/pull/655) [`42c27ae`](https://github.com/morpho-org/sdks/commit/42c27ae6cdc6c58426b1d08e6646fd91886a46c0) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Re-export consolidated blue-sdk, blue-sdk-viem, and utility surfaces from morpho-sdk through canonical root and subpath entrypoints.

  New root action type imports from `@morpho-org/morpho-sdk`:

  - `MarketV1Actions` from `@morpho-org/morpho-sdk`
  - `VaultV1Actions` from `@morpho-org/morpho-sdk`
  - `VaultV2Actions` from `@morpho-org/morpho-sdk`

  New imports from `@morpho-org/morpho-sdk/types`:

  - `BigIntish` from `@morpho-org/morpho-sdk/types`
  - `ChainMetadata` from `@morpho-org/morpho-sdk/types`
  - `CollateralAllocation` from `@morpho-org/morpho-sdk/types`
  - `DeploylessFetchParameters` from `@morpho-org/morpho-sdk/types`
  - `Eip712Field` from `@morpho-org/morpho-sdk/types`
  - `Erc20AllowanceRecipient` from `@morpho-org/morpho-sdk/types`
  - `Failable` from `@morpho-org/morpho-sdk/types`
  - `Fetchable` from `@morpho-org/morpho-sdk/types`
  - `FetchParameters` from `@morpho-org/morpho-sdk/types`
  - `InputMarketParams` from `@morpho-org/morpho-sdk/types`
  - `IPermit2Allowance` from `@morpho-org/morpho-sdk/types`
  - `Loadable` from `@morpho-org/morpho-sdk/types`
  - `MarketId` from `@morpho-org/morpho-sdk/types`
  - `MaxBorrowOptions` from `@morpho-org/morpho-sdk/types`
  - `MaxPositionCapacities` from `@morpho-org/morpho-sdk/types`
  - `MaxWithdrawCollateralOptions` from `@morpho-org/morpho-sdk/types`
  - `Pending` from `@morpho-org/morpho-sdk/types`
  - `Permit2Allowance` from `@morpho-org/morpho-sdk/types`

  New error imports from `@morpho-org/morpho-sdk/errors`:

  - `_try` from `@morpho-org/morpho-sdk/errors`
  - `BlueErrors` from `@morpho-org/morpho-sdk/errors`
  - `InvalidMarketParamsError` from `@morpho-org/morpho-sdk/errors`
  - `UnknownDataError` from `@morpho-org/morpho-sdk/errors`
  - `UnknownFactory` from `@morpho-org/morpho-sdk/errors`
  - `UnknownMarketParamsError` from `@morpho-org/morpho-sdk/errors`
  - `UnknownOfFactory` from `@morpho-org/morpho-sdk/errors`
  - `UnknownTokenError` from `@morpho-org/morpho-sdk/errors`
  - `UnknownTokenPriceError` from `@morpho-org/morpho-sdk/errors`
  - `UnknownVaultConfigError` from `@morpho-org/morpho-sdk/errors`
  - `UnsupportedChainIdError` from `@morpho-org/morpho-sdk/errors`
  - `UnsupportedPreLiquidationParamsError` from `@morpho-org/morpho-sdk/errors`
  - `UnsupportedVaultV2AdapterError` from `@morpho-org/morpho-sdk/errors`
  - `VaultV2Errors` from `@morpho-org/morpho-sdk/errors`

  New error type imports from `@morpho-org/morpho-sdk/errors`:

  - `ErrorClass` from `@morpho-org/morpho-sdk/errors`

  New address imports from `@morpho-org/morpho-sdk/addresses`:

  - `addresses` from `@morpho-org/morpho-sdk/addresses`
  - `addressesRegistry` from `@morpho-org/morpho-sdk/addresses`
  - `convexWrapperTokens` from `@morpho-org/morpho-sdk/addresses`
  - `deployments` from `@morpho-org/morpho-sdk/addresses`
  - `erc20WrapperTokens` from `@morpho-org/morpho-sdk/addresses`
  - `getChainAddresses` from `@morpho-org/morpho-sdk/addresses`
  - `getPermissionedCoinbaseTokens` from `@morpho-org/morpho-sdk/addresses`
  - `getUnwrappedToken` from `@morpho-org/morpho-sdk/addresses`
  - `NATIVE_ADDRESS` from `@morpho-org/morpho-sdk/addresses`
  - `permissionedBackedTokens` from `@morpho-org/morpho-sdk/addresses`
  - `permissionedCoinbaseTokens` from `@morpho-org/morpho-sdk/addresses`
  - `permissionedWrapperTokens` from `@morpho-org/morpho-sdk/addresses`
  - `registerCustomAddresses` from `@morpho-org/morpho-sdk/addresses`
  - `unwrappedTokensMapping` from `@morpho-org/morpho-sdk/addresses`

  New address type imports from `@morpho-org/morpho-sdk/addresses`:

  - `AddressLabel` from `@morpho-org/morpho-sdk/addresses`
  - `ChainAddresses` from `@morpho-org/morpho-sdk/addresses`
  - `ChainDeployments` from `@morpho-org/morpho-sdk/addresses`

  New constants imports from `@morpho-org/morpho-sdk/constants`:

  - `APPROVE_ONLY_ONCE_TOKENS` from `@morpho-org/morpho-sdk/constants`
  - `BLUE_API_BASE_URL` from `@morpho-org/morpho-sdk/constants`
  - `BLUE_API_GRAPHQL_URL` from `@morpho-org/morpho-sdk/constants`
  - `CDN_BASE_URL` from `@morpho-org/morpho-sdk/constants`
  - `ChainId` from `@morpho-org/morpho-sdk/constants`
  - `ChainUtils` from `@morpho-org/morpho-sdk/constants`
  - `DEFAULT_LLTV_BUFFER` from `@morpho-org/morpho-sdk/constants`
  - `DEFAULT_SUPPLY_TARGET_UTILIZATION` from `@morpho-org/morpho-sdk/constants`
  - `DEFAULT_SLIPPAGE_TOLERANCE` from `@morpho-org/morpho-sdk/constants`
  - `DEFAULT_WITHDRAWAL_TARGET_UTILIZATION` from `@morpho-org/morpho-sdk/constants`
  - `DOCS_BASE_URL` from `@morpho-org/morpho-sdk/constants`
  - `EIP_712_FIELDS` from `@morpho-org/morpho-sdk/constants`
  - `isMarketId` from `@morpho-org/morpho-sdk/constants`
  - `LIQUIDATION_CURSOR` from `@morpho-org/morpho-sdk/constants`
  - `MAX_ABSOLUTE_SHARE_PRICE` from `@morpho-org/morpho-sdk/constants`
  - `MAX_LIQUIDATION_INCENTIVE_FACTOR` from `@morpho-org/morpho-sdk/constants`
  - `MAX_SLIPPAGE_TOLERANCE` from `@morpho-org/morpho-sdk/constants`
  - `MAX_TOKEN_APPROVALS` from `@morpho-org/morpho-sdk/constants`
  - `MORPHO_DOMAIN` from `@morpho-org/morpho-sdk/constants`
  - `OPTIMIZERS_API_BASE_URL` from `@morpho-org/morpho-sdk/constants`
  - `OPTIMIZERS_BASE_URL` from `@morpho-org/morpho-sdk/constants`
  - `ORACLE_PRICE_SCALE` from `@morpho-org/morpho-sdk/constants`
  - `REWARDS_BASE_URL` from `@morpho-org/morpho-sdk/constants`
  - `SECONDS_PER_YEAR` from `@morpho-org/morpho-sdk/constants`
  - `TransactionType` from `@morpho-org/morpho-sdk/constants`
  - `ZERO_ADDRESS` from `@morpho-org/morpho-sdk/constants`

  New entity imports from `@morpho-org/morpho-sdk/entities`:

  - `AccrualPosition` from `@morpho-org/morpho-sdk/entities`
  - `AccrualVault` from `@morpho-org/morpho-sdk/entities`
  - `AccrualVaultV2` from `@morpho-org/morpho-sdk/entities`
  - `AccrualVaultV2MorphoMarketV1Adapter` from `@morpho-org/morpho-sdk/entities`
  - `AccrualVaultV2MorphoMarketV1AdapterV2` from `@morpho-org/morpho-sdk/entities`
  - `AccrualVaultV2MorphoVaultV1Adapter` from `@morpho-org/morpho-sdk/entities`
  - `AssetBalances` from `@morpho-org/morpho-sdk/entities`
  - `ConstantWrappedToken` from `@morpho-org/morpho-sdk/entities`
  - `Eip5267Domain` from `@morpho-org/morpho-sdk/entities`
  - `ExchangeRateWrappedToken` from `@morpho-org/morpho-sdk/entities`
  - `Holding` from `@morpho-org/morpho-sdk/entities`
  - `Market` from `@morpho-org/morpho-sdk/entities`
  - `MarketParams` from `@morpho-org/morpho-sdk/entities`
  - `MorphoMarketV1` from `@morpho-org/morpho-sdk/entities`
  - `MorphoVaultV1` from `@morpho-org/morpho-sdk/entities`
  - `MorphoVaultV2` from `@morpho-org/morpho-sdk/entities`
  - `Position` from `@morpho-org/morpho-sdk/entities`
  - `PreLiquidationParams` from `@morpho-org/morpho-sdk/entities`
  - `PreLiquidationPosition` from `@morpho-org/morpho-sdk/entities`
  - `ReallocationData` from `@morpho-org/morpho-sdk/entities`
  - `Token` from `@morpho-org/morpho-sdk/entities`
  - `User` from `@morpho-org/morpho-sdk/entities`
  - `Vault` from `@morpho-org/morpho-sdk/entities`
  - `VaultConfig` from `@morpho-org/morpho-sdk/entities`
  - `VaultMarketAllocation` from `@morpho-org/morpho-sdk/entities`
  - `VaultMarketConfig` from `@morpho-org/morpho-sdk/entities`
  - `VaultMarketPublicAllocatorConfig` from `@morpho-org/morpho-sdk/entities`
  - `VaultToken` from `@morpho-org/morpho-sdk/entities`
  - `VaultUser` from `@morpho-org/morpho-sdk/entities`
  - `VaultV2` from `@morpho-org/morpho-sdk/entities`
  - `VaultV2Adapter` from `@morpho-org/morpho-sdk/entities`
  - `VaultV2MorphoMarketV1Adapter` from `@morpho-org/morpho-sdk/entities`
  - `VaultV2MorphoMarketV1AdapterV2` from `@morpho-org/morpho-sdk/entities`
  - `VaultV2MorphoVaultV1Adapter` from `@morpho-org/morpho-sdk/entities`
  - `WrappedToken` from `@morpho-org/morpho-sdk/entities`

  New entity type imports from `@morpho-org/morpho-sdk/entities`:

  - `IAccrualPosition` from `@morpho-org/morpho-sdk/entities`
  - `IAccrualVault` from `@morpho-org/morpho-sdk/entities`
  - `IAccrualVaultV2` from `@morpho-org/morpho-sdk/entities`
  - `IAccrualVaultV2Adapter` from `@morpho-org/morpho-sdk/entities`
  - `IAccrualVaultV2MorphoMarketV1Adapter` from `@morpho-org/morpho-sdk/entities`
  - `IAccrualVaultV2MorphoMarketV1AdapterV2` from `@morpho-org/morpho-sdk/entities`
  - `IAccrualVaultV2MorphoVaultV1Adapter` from `@morpho-org/morpho-sdk/entities`
  - `IAssetBalances` from `@morpho-org/morpho-sdk/entities`
  - `IEip5267Domain` from `@morpho-org/morpho-sdk/entities`
  - `IHolding` from `@morpho-org/morpho-sdk/entities`
  - `IMarket` from `@morpho-org/morpho-sdk/entities`
  - `IMarketParams` from `@morpho-org/morpho-sdk/entities`
  - `InputReallocationData` from `@morpho-org/morpho-sdk/entities`
  - `IPosition` from `@morpho-org/morpho-sdk/entities`
  - `IPreLiquidationParams` from `@morpho-org/morpho-sdk/entities`
  - `IPreLiquidationPosition` from `@morpho-org/morpho-sdk/entities`
  - `IToken` from `@morpho-org/morpho-sdk/entities`
  - `IVault` from `@morpho-org/morpho-sdk/entities`
  - `IVaultConfig` from `@morpho-org/morpho-sdk/entities`
  - `IVaultMarketAllocation` from `@morpho-org/morpho-sdk/entities`
  - `IVaultMarketConfig` from `@morpho-org/morpho-sdk/entities`
  - `IVaultMarketPublicAllocatorConfig` from `@morpho-org/morpho-sdk/entities`
  - `IVaultToken` from `@morpho-org/morpho-sdk/entities`
  - `IVaultUser` from `@morpho-org/morpho-sdk/entities`
  - `IVaultV2` from `@morpho-org/morpho-sdk/entities`
  - `IVaultV2Adapter` from `@morpho-org/morpho-sdk/entities`
  - `IVaultV2Allocation` from `@morpho-org/morpho-sdk/entities`
  - `IVaultV2MorphoMarketV1Adapter` from `@morpho-org/morpho-sdk/entities`
  - `IVaultV2MorphoMarketV1AdapterV2` from `@morpho-org/morpho-sdk/entities`
  - `IVaultV2MorphoVaultV1Adapter` from `@morpho-org/morpho-sdk/entities`
  - `PeripheralBalance` from `@morpho-org/morpho-sdk/entities`
  - `PeripheralBalanceType` from `@morpho-org/morpho-sdk/entities`
  - `VaultPublicAllocatorConfig` from `@morpho-org/morpho-sdk/entities`

  New fetch imports from `@morpho-org/morpho-sdk/fetch`:

  - `fetchAccrualPosition` from `@morpho-org/morpho-sdk/fetch`
  - `fetchAccrualVault` from `@morpho-org/morpho-sdk/fetch`
  - `fetchAccrualVaultV2` from `@morpho-org/morpho-sdk/fetch`
  - `fetchAccrualVaultV2Adapter` from `@morpho-org/morpho-sdk/fetch`
  - `fetchAccrualVaultV2MorphoMarketV1Adapter` from `@morpho-org/morpho-sdk/fetch`
  - `fetchAccrualVaultV2MorphoMarketV1AdapterV2` from `@morpho-org/morpho-sdk/fetch`
  - `fetchAccrualVaultV2MorphoVaultV1Adapter` from `@morpho-org/morpho-sdk/fetch`
  - `fetchHolding` from `@morpho-org/morpho-sdk/fetch`
  - `fetchMarket` from `@morpho-org/morpho-sdk/fetch`
  - `fetchMarketParams` from `@morpho-org/morpho-sdk/fetch`
  - `fetchPosition` from `@morpho-org/morpho-sdk/fetch`
  - `fetchPreLiquidationParams` from `@morpho-org/morpho-sdk/fetch`
  - `fetchPreLiquidationPosition` from `@morpho-org/morpho-sdk/fetch`
  - `fetchToken` from `@morpho-org/morpho-sdk/fetch`
  - `fetchUser` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVault` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultConfig` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultMarketAllocation` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultMarketConfig` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultMarketPublicAllocatorConfig` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultUser` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultV2` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultV2Adapter` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultV2MorphoMarketV1Adapter` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultV2MorphoMarketV1AdapterV2` from `@morpho-org/morpho-sdk/fetch`
  - `fetchVaultV2MorphoVaultV1Adapter` from `@morpho-org/morpho-sdk/fetch`

  New format imports from `@morpho-org/morpho-sdk/format`:

  - `BaseFormatter` from `@morpho-org/morpho-sdk/format`
  - `CommasFormatter` from `@morpho-org/morpho-sdk/format`
  - `CommonFormatter` from `@morpho-org/morpho-sdk/format`
  - `convertNumStrFromEffectiveTo` from `@morpho-org/morpho-sdk/format`
  - `convertNumStrToLocal` from `@morpho-org/morpho-sdk/format`
  - `createFormat` from `@morpho-org/morpho-sdk/format`
  - `Format` from `@morpho-org/morpho-sdk/format`
  - `format` from `@morpho-org/morpho-sdk/format`
  - `formatEnumeration` from `@morpho-org/morpho-sdk/format`
  - `formatLongString` from `@morpho-org/morpho-sdk/format`
  - `formatUnion` from `@morpho-org/morpho-sdk/format`
  - `getEffectiveLocale` from `@morpho-org/morpho-sdk/format`
  - `getEnUSNumberToLocalParts` from `@morpho-org/morpho-sdk/format`
  - `getLocaleSymbols` from `@morpho-org/morpho-sdk/format`
  - `HexFormatter` from `@morpho-org/morpho-sdk/format`
  - `LocaleParts` from `@morpho-org/morpho-sdk/format`
  - `NumberFormatter` from `@morpho-org/morpho-sdk/format`
  - `PercentFormatter` from `@morpho-org/morpho-sdk/format`
  - `ShortFormatter` from `@morpho-org/morpho-sdk/format`

  New ABI imports from `@morpho-org/morpho-sdk/abis`:

  - `aaveV2MigrationAdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `aaveV3MigrationAdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `aaveV3OptimizerMigrationAdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `adaptiveCurveIrmAbi` from `@morpho-org/morpho-sdk/abis`
  - `blueAbi` from `@morpho-org/morpho-sdk/abis`
  - `blueOracleAbi` from `@morpho-org/morpho-sdk/abis`
  - `bundler3Abi` from `@morpho-org/morpho-sdk/abis`
  - `compoundV2MigrationAdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `compoundV3MigrationAdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `coreAdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `erc20WrapperAdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `erc2612Abi` from `@morpho-org/morpho-sdk/abis`
  - `erc5267Abi` from `@morpho-org/morpho-sdk/abis`
  - `ethereumGeneralAdapter1Abi` from `@morpho-org/morpho-sdk/abis`
  - `generalAdapter1Abi` from `@morpho-org/morpho-sdk/abis`
  - `marketParamsAbi` from `@morpho-org/morpho-sdk/abis`
  - `metaMorphoAbi` from `@morpho-org/morpho-sdk/abis`
  - `metaMorphoFactoryAbi` from `@morpho-org/morpho-sdk/abis`
  - `morphoMarketV1AdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `morphoMarketV1AdapterFactoryAbi` from `@morpho-org/morpho-sdk/abis`
  - `morphoMarketV1AdapterV2Abi` from `@morpho-org/morpho-sdk/abis`
  - `morphoMarketV1AdapterV2FactoryAbi` from `@morpho-org/morpho-sdk/abis`
  - `morphoVaultV1AdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `morphoVaultV1AdapterFactoryAbi` from `@morpho-org/morpho-sdk/abis`
  - `paraswapAdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `permissionedErc20WrapperAbi` from `@morpho-org/morpho-sdk/abis`
  - `permit2Abi` from `@morpho-org/morpho-sdk/abis`
  - `preLiquidationAbi` from `@morpho-org/morpho-sdk/abis`
  - `preLiquidationFactoryAbi` from `@morpho-org/morpho-sdk/abis`
  - `publicAllocatorAbi` from `@morpho-org/morpho-sdk/abis`
  - `vaultV1AdapterAbi` from `@morpho-org/morpho-sdk/abis`
  - `vaultV1AdapterFactoryAbi` from `@morpho-org/morpho-sdk/abis`
  - `vaultV2Abi` from `@morpho-org/morpho-sdk/abis`
  - `vaultV2FactoryAbi` from `@morpho-org/morpho-sdk/abis`
  - `whitelistControllerAggregatorV2Abi` from `@morpho-org/morpho-sdk/abis`
  - `wrappedBackedTokenAbi` from `@morpho-org/morpho-sdk/abis`
  - `wstEthAbi` from `@morpho-org/morpho-sdk/abis`

  New utility imports from `@morpho-org/morpho-sdk/utils`:

  - `AdaptiveCurveIrmLib` from `@morpho-org/morpho-sdk/utils`
  - `addTransactionMetadata` from `@morpho-org/morpho-sdk/utils`
  - `ArrayElementType` from `@morpho-org/morpho-sdk/utils`
  - `bigIntComparator` from `@morpho-org/morpho-sdk/utils`
  - `CapacityLimit` from `@morpho-org/morpho-sdk/utils`
  - `CapacityLimitReason` from `@morpho-org/morpho-sdk/utils`
  - `computeMaxRepaySharePrice` from `@morpho-org/morpho-sdk/utils`
  - `computeMinBorrowSharePrice` from `@morpho-org/morpho-sdk/utils`
  - `computeReallocations` from `@morpho-org/morpho-sdk/utils`
  - `createGetValue` from `@morpho-org/morpho-sdk/utils`
  - `createHasValue` from `@morpho-org/morpho-sdk/utils`
  - `decodeBytes32String` from `@morpho-org/morpho-sdk/utils`
  - `deepFreeze` from `@morpho-org/morpho-sdk/utils`
  - `DeepPartial` from `@morpho-org/morpho-sdk/utils`
  - `DottedKeys` from `@morpho-org/morpho-sdk/utils`
  - `entries` from `@morpho-org/morpho-sdk/utils`
  - `FieldType` from `@morpho-org/morpho-sdk/utils`
  - `filterDefined` from `@morpho-org/morpho-sdk/utils`
  - `fromEntries` from `@morpho-org/morpho-sdk/utils`
  - `getAuthorizationTypedData` from `@morpho-org/morpho-sdk/utils`
  - `getDaiPermitTypedData` from `@morpho-org/morpho-sdk/utils`
  - `getLast` from `@morpho-org/morpho-sdk/utils`
  - `getLastDefined` from `@morpho-org/morpho-sdk/utils`
  - `getPermit2PermitTypedData` from `@morpho-org/morpho-sdk/utils`
  - `getPermit2TransferFromTypedData` from `@morpho-org/morpho-sdk/utils`
  - `getPermitTypedData` from `@morpho-org/morpho-sdk/utils`
  - `getSubdomainBaseUrl` from `@morpho-org/morpho-sdk/utils`
  - `getValue` from `@morpho-org/morpho-sdk/utils`
  - `hasValue` from `@morpho-org/morpho-sdk/utils`
  - `isDefined` from `@morpho-org/morpho-sdk/utils`
  - `isNotNull` from `@morpho-org/morpho-sdk/utils`
  - `isNotUndefined` from `@morpho-org/morpho-sdk/utils`
  - `keys` from `@morpho-org/morpho-sdk/utils`
  - `MarketUtils` from `@morpho-org/morpho-sdk/utils`
  - `mergeEntries` from `@morpho-org/morpho-sdk/utils`
  - `MathLib` from `@morpho-org/morpho-sdk/utils`
  - `optionalBoolean` from `@morpho-org/morpho-sdk/utils`
  - `PartialDottedKeys` from `@morpho-org/morpho-sdk/utils`
  - `readContractRestructured` from `@morpho-org/morpho-sdk/utils`
  - `retryPromiseLinearBackoff` from `@morpho-org/morpho-sdk/utils`
  - `restructure` from `@morpho-org/morpho-sdk/utils`
  - `safeGetAddress` from `@morpho-org/morpho-sdk/utils`
  - `safeParseNumber` from `@morpho-org/morpho-sdk/utils`
  - `safeParseUnits` from `@morpho-org/morpho-sdk/utils`
  - `RoundingDirection` from `@morpho-org/morpho-sdk/utils`
  - `SharesMath` from `@morpho-org/morpho-sdk/utils`
  - `Time` from `@morpho-org/morpho-sdk/utils`
  - `transformValue` from `@morpho-org/morpho-sdk/utils`
  - `validateAccrualPosition` from `@morpho-org/morpho-sdk/utils`
  - `validateChainId` from `@morpho-org/morpho-sdk/utils`
  - `validateNativeCollateral` from `@morpho-org/morpho-sdk/utils`
  - `validatePositionHealth` from `@morpho-org/morpho-sdk/utils`
  - `validatePositionHealthAfterWithdraw` from `@morpho-org/morpho-sdk/utils`
  - `validateReallocations` from `@morpho-org/morpho-sdk/utils`
  - `validateRepayAmount` from `@morpho-org/morpho-sdk/utils`
  - `validateRepayParams` from `@morpho-org/morpho-sdk/utils`
  - `validateRepayShares` from `@morpho-org/morpho-sdk/utils`
  - `validateSlippageTolerance` from `@morpho-org/morpho-sdk/utils`
  - `validateUserAddress` from `@morpho-org/morpho-sdk/utils`
  - `VaultUtils` from `@morpho-org/morpho-sdk/utils`
  - `values` from `@morpho-org/morpho-sdk/utils`
  - `WithId` from `@morpho-org/morpho-sdk/utils`
  - `WithIndex` from `@morpho-org/morpho-sdk/utils`

  New augmentation imports:

  - side-effect import `@morpho-org/morpho-sdk/augment` to augment every supported symbol
  - `AccrualPosition` from `@morpho-org/morpho-sdk/augment/AccrualPosition`
  - `AccrualVault` from `@morpho-org/morpho-sdk/augment/AccrualVault`
  - `Holding` from `@morpho-org/morpho-sdk/augment/Holding`
  - `Market` from `@morpho-org/morpho-sdk/augment/Market`
  - `MarketParams` from `@morpho-org/morpho-sdk/augment/MarketParams`
  - `Position` from `@morpho-org/morpho-sdk/augment/Position`
  - `Token` from `@morpho-org/morpho-sdk/augment/Token`
  - `User` from `@morpho-org/morpho-sdk/augment/User`
  - `Vault` from `@morpho-org/morpho-sdk/augment/Vault`
  - `VaultConfig` from `@morpho-org/morpho-sdk/augment/VaultConfig`
  - `VaultMarketAllocation` from `@morpho-org/morpho-sdk/augment/VaultMarketAllocation`
  - `VaultMarketConfig` from `@morpho-org/morpho-sdk/augment/VaultMarketConfig`
  - `VaultMarketPublicAllocatorConfig` from `@morpho-org/morpho-sdk/augment/VaultMarketPublicAllocatorConfig`
  - `VaultUser` from `@morpho-org/morpho-sdk/augment/VaultUser`

  Remove the formatter's String prototype mutation so the morpho-sdk utils entrypoint can re-export morpho-ts utilities without adding a top-level side effect.

  `ReallocationData` and `InputReallocationData` are intentionally exposed from `@morpho-org/morpho-sdk/entities`. Moving them there is not a breaking change in this re-export changeset because they are introduced by the pending `extract-public-reallocation-data` changeset and have not been published as root-level `morpho-sdk` imports.

### Patch Changes

- Updated dependencies [[`42c27ae`](https://github.com/morpho-org/sdks/commit/42c27ae6cdc6c58426b1d08e6646fd91886a46c0)]:
  - @morpho-org/morpho-ts@2.5.2

## 2.1.1

### Patch Changes

- [#596](https://github.com/morpho-org/sdks/pull/596) [`79443e5`](https://github.com/morpho-org/sdks/commit/79443e5814e939428b7e5bbeb30729903305cf81) Thanks [@0xbulma](https://github.com/0xbulma)! - `addTransactionMetadata` now strips a leading `"0x"` from `metadata.origin` before validating and appending it. Previously, passing `"0xcafe"` and `"cafe"` produced different calldata: `"0xcafe"` was rejected by the upstream `isHex` check (which receives the raw fragment) while `"cafe"` was accepted. With this change, both inputs produce the same 4-byte origin appended to `tx.data`. Length validation (max 8 hex chars) is applied to the raw fragment, so `"0xdeadbeef00"` (10 raw hex chars) is still rejected.

## 2.1.0

### Minor Changes

- [#677](https://github.com/morpho-org/sdks/pull/677) [`0f71108`](https://github.com/morpho-org/sdks/commit/0f71108d40854e1bb9186e52c6ce94aa4ab91912) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Export `getRequirementsAction` on the public surface. The helper encodes a pre-signed permit / permit2 requirement followed by a transfer to an arbitrary `recipient`, and was previously `@internal` (reachable only via deep dist paths). Exposing it lets action builders outside this package — e.g. the Aave V3 → Vault V2 migration in `morpho-apps` — route the pulled asset to a non-default recipient such as `AaveV3CoreMigrationAdapter`, without copying the permit/permit2 encoding logic.

  Also exports `Permit2ExpirationMissingError`, the typed error `getRequirementsAction` now throws when a `permit2` requirement signature is missing `args.expiration` (previously a generic `Error`).

### Patch Changes

- [#578](https://github.com/morpho-org/sdks/pull/578) [`e27f9bd`](https://github.com/morpho-org/sdks/commit/e27f9bdffccdfe950104b0507c5252fa3d15ab27) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Fix MarketV1 share-mode `repay` and `repayWithdrawCollateral` reverting on dormant markets: `transferAmount` and `maxSharePrice` are now sized from the accrued market snapshot instead of the stale `lastUpdate` state, so full-repay matches its accrual-immune contract.

- [#681](https://github.com/morpho-org/sdks/pull/681) [`c9796ab`](https://github.com/morpho-org/sdks/commit/c9796ab033c7fe3ac7241542f3b1a85d17e9b987) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - **`blue-sdk`** — Fix `VaultV2._wrap` / `_unwrap` (and everything layered on them: `toAssets`, `toShares`, `maxWithdraw`, plus `previewWithdrawShares` in `deallocation.ts`) overstating assets whenever management or performance fees are pending. The previous math paired **post-accrue** `totalAssets` (from `accrueInterestView`) with **pre-accrue** `totalSupply` (still missing the fee shares the next accrual will mint), overshooting the share price by `~ pendingFeeShares / totalSupply`. Conversions now pair stored `_totalAssets` with stored `totalSupply` — both pre-accrue, internally consistent. Call `AccrualVaultV2.accrueInterest(timestamp)` for post-accrue math; it rolls `_totalAssets` forward and mints pending fee shares into `totalSupply` atomically. `AccrualVaultV2.maxDeposit`'s relative-cap check now reads `_totalAssets` instead of `totalAssets`.

  **Breaking:** `VaultV2.totalAssets` is removed (it always equalled `_totalAssets` after the fix). Read `_totalAssets` instead.

  **`blue-sdk-viem`** — `fetchVaultV2` no longer calls `vault.totalAssets()` (deployless and multicall paths), saving one RPC read per fetch.

  **`morpho-sdk`** — `MorphoVaultV2.deposit` and `MorphoVaultV1.migrateToV2` previously sized `maxSharePrice` from `vaultData.toShares(amount)` directly. With the conversion fix above, that share count is now pre-accrue, so the bound was below the actual onchain share price at execution and every bundled deposit reverted with `SlippageExceeded` (`0x8199f5f3`) inside `GeneralAdapter1`. Both entities now forward-accrue the target VaultV2 by 2h before computing the bound, mirroring `MorphoMarketV1.repay`'s shares-mode pattern.

- Updated dependencies [[`c9796ab`](https://github.com/morpho-org/sdks/commit/c9796ab033c7fe3ac7241542f3b1a85d17e9b987)]:
  - @morpho-org/blue-sdk@6.0.0
  - @morpho-org/blue-sdk-viem@5.0.0
  - @morpho-org/simulation-sdk@4.0.0
  - @morpho-org/bundler-sdk-viem@5.0.0

## 2.0.0

### Major Changes

- [#631](https://github.com/morpho-org/sdks/pull/631) [`2520c09`](https://github.com/morpho-org/sdks/commit/2520c093ddbfb284805c02b375d35493e32d3f25) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Rename VaultV1 and VaultV2 deposit parameters from `accrualVault` to `vaultData`.

- [#666](https://github.com/morpho-org/sdks/pull/666) [`c4d5a28`](https://github.com/morpho-org/sdks/commit/c4d5a28120a1bf764478023720d8fc30b6e91286) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Stop hard-enforcing `userAddress` matches the connected client account on
  transaction builders. `MorphoMarketV1` (`supplyCollateral`, `borrow`,
  `repay`, `withdrawCollateral`, `repayWithdrawCollateral`,
  `supplyCollateralBorrow`) and `MorphoVaultV1.migrateToV2` no longer call
  `validateUserAddress` at the builder layer — callers may now build a tx
  for any `userAddress` regardless of the client's connected account (or
  with a public client that has no account at all).

  The builder = signer invariant is now enforced exclusively at `sign()`
  time on the signature requirements. `Requirement.sign` and
  `ERC20PermitAction.sign` are typed against viem's `WalletClient` instead
  of the more permissive `Client` — **this is a TypeScript-breaking
  surface change** and is the reason this release is marked `major`.
  Downstream code that previously passed a value typed as `Client` to
  `sign()` will no longer compile and must switch to a `WalletClient`
  (e.g. `createWalletClient(...)` or `publicClient.extend(walletActions)`).
  Runtime behavior is unchanged for callers already passing a wallet
  client with the matching account.

  `encodeErc20Permit` / `encodeErc20Permit2` call `validateUserAddress`
  internally to reject any `sign(client, userAddress)` where the client
  account is missing or differs from `userAddress` with
  `MissingClientPropertyError` / `AddressMismatchError`. Signing on behalf
  of a different address is the only path where the divergence is a real
  security concern, so the check stays exactly there.

  `validateUserAddress` remains exported from `@morpho-org/morpho-sdk` and
  is no longer dead code — it is the canonical check used by the signature
  requirements above.

### Minor Changes

- [#656](https://github.com/morpho-org/sdks/pull/656) [`5584ce5`](https://github.com/morpho-org/sdks/commit/5584ce5e5c70ef19d35304cc1e74b106a08821d7) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Deprecate `MorphoClient` in favor of `morphoViemExtension`. Extend a viem public (or wallet) client with `morphoViemExtension(...)` and use `client.morpho.vaultV1 / vaultV2 / marketV1` instead of constructing `MorphoClient` directly. `MorphoClient` will be removed in the next major release.

### Patch Changes

- [#654](https://github.com/morpho-org/sdks/pull/654) [`217ba29`](https://github.com/morpho-org/sdks/commit/217ba29c1a80284795a9d01250e55750ad9d0f00) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Internal: `getRequirementsAction` now takes the transfer recipient as an
  explicit `recipient` parameter instead of resolving it from `chainId`. The
  function is `@internal` and not part of the public surface; all in-repo
  callers (`marketV1` supply/repay paths, `vaultV1`/`vaultV2` deposit, and
  `vaultV1` migrate-to-v2) have been updated to pass `recipient: generalAdapter1`
  directly. No behavior change — same destination address, just no longer
  hard-coded inside the helper.

- [#648](https://github.com/morpho-org/sdks/pull/648) [`1481e91`](https://github.com/morpho-org/sdks/commit/1481e91fd7e3382145b22d98c5156887c2b6496e) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Refresh packages that need a release after direct dependency, peer dependency, or source compatibility changes.

  - Update direct runtime dependency ranges for packages using `@noble/hashes`, `zod`, `@velora-dex/sdk`, `mutative`, `viem-deal`, and `viem-tracer`.
  - Widen React and TypeScript peer ranges in the Wagmi adapters only where the updated development dependencies require it, while preserving the previous lower-bound support.
  - Keep the SDK source compatible with the refreshed toolchain and libraries, including TypeScript 6, `@noble/hashes` 2.x subpath imports, TanStack Query/Wagmi inference changes, and viem error formatting; related tests/assertions were updated to match the refreshed dependencies.

- Updated dependencies [[`9dce8b7`](https://github.com/morpho-org/sdks/commit/9dce8b7047266badf7c7c813074a08f51ccb8c0a), [`81825a8`](https://github.com/morpho-org/sdks/commit/81825a8864d8c4228c8476380d1ad7e76a5ee1c0), [`1481e91`](https://github.com/morpho-org/sdks/commit/1481e91fd7e3382145b22d98c5156887c2b6496e)]:
  - @morpho-org/blue-sdk@5.23.3
  - @morpho-org/blue-sdk-viem@4.6.6
  - @morpho-org/simulation-sdk@3.4.4
