# @morpho-org/evm-simulation

## 9.12.0

### Minor Changes

- A Blue Delever now signs a `maxLtv` at most 1 wei below the market's LLTV. `computeDeleverLimits`, `MorphoBlue.delever` and `prepareBlueDelever` sign the lower of the previous value and `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN`, a new exported constant (1 wei, WAD-scaled). Before, a position within 0.25% of the LLTV, or past it, signed a value at or above the LLTV: at 85.828% on an 86% LLTV market, 86.0431%. The Delevers that build are unchanged, and a position at or past the LLTV can still reduce risk. At an identical oracle price in the bundle's check and in Morpho Blue's, only a Delever whose final LTV, rounded up, is exactly the LLTV, which Morpho Blue accepts, now reverts in the bundle with `LtvExceeded`; if the price the bundle reads at the end is lower, it also refuses a final LTV at or above the LLTV at that read.

  `simulate()` in `@morpho-org/evm-simulation` now fails a `blueDelever` whose signed `maxLtv` is at or above the LLTV with `LeverageOperationMismatchError` (`reason: "unsafeMaxLtv"`), and `@morpho-org/calldata-verifier` and the Go verifier refuse a `blue.delever` whose `maxLtv` is at or above the LLTV with their `max_ltv` amount error. They previously refused only `type(uint256).max`, so they now refuse a near-liquidation Delever built by an earlier `@morpho-org/morpho-sdk`, a stored plan included: build it again with this version, and upgrade a service that rebuilds a transaction to compare it together with the one that builds it. Transactions already signed are not affected onchain.

  The bound adds no margin over Morpho Blue's health check, and does not protect a position from a price drop after execution or from a lagging oracle.

- `simulate` and `simulateTransactionPlan` report more malformed RPC replies as `InvalidSimulationResponseError`. Every reply that changes class already failed the simulation, and none that passed now fails.

  With viem 2.58.1 and later, viem rejects an unbatched HTTP reply whose JSON body has neither `result` nor `error`. The SDK reported that rejection as `RpcTransportError`, like an outage. It is now `InvalidSimulationResponseError`.

  These replies also change class, and are the full list with viem before 2.58.1:

  - Block lookup answered without a `result`: `RpcTransportError` before, `InvalidSimulationResponseError` now. A `"result": null` reply, which a lagging node sends, stays `RpcTransportError`.
  - Contract-code lookup answered without a `result`: `SimulationValidationError` before, `InvalidSimulationResponseError` now.
  - Token, market, oracle or 0x Settler registry read answered with a body that is not JSON or is the JSON value `null`: `RpcTransportError` before, `InvalidSimulationResponseError` now. For token and market reads, a plain-text body containing "execution reverted" was `SlippageCheckUnavailableError` or `ApprovalCheckUnavailableError`.
  - HTTP batch reply that is not an array answering every request: `RpcTransportError` before, `InvalidSimulationResponseError` now.
  - JSON-RPC error `-32603` with the exact message "Missing response for request." and no HTTP failure status: `RpcTransportError` before, `InvalidSimulationResponseError` now. viem 2.58 makes up this error for a request that a batch reply leaves out, and the SDK cannot tell it from a provider's own. With an HTTP failure status, such as 503, it stays `RpcTransportError`.

  These replies are not covered, and keep the behavior they had:

  - One item without a `result` inside an HTTP batch, on a token, market, oracle or registry read, reads as empty return data on every viem version. So does an unbatched one with viem before 2.58.1. A required read still fails. A 0x Settler registry read, or the oracle read of a Delever or Close, only adds a warning, so the simulation can pass.
  - A block with a value viem cannot format, such as a `number` that is not a quantity, gives `RpcTransportError`.
  - A required token or market read answered with an HTTP error can fail as `SlippageCheckUnavailableError` or `ApprovalCheckUnavailableError` instead of `RpcTransportError`, for example when the error's text contains "execution reverted".

  viem gives these rejections no error code, so the SDK recognises them by viem's wording. A later viem release can reword them and bring `RpcTransportError` back; the simulation still fails.

  During a provider outage, an HTML error page served as `application/json` now also gives `InvalidSimulationResponseError` on token, market, oracle and registry reads, because viem drops its HTTP status. An app that lets users continue past `RpcTransportError` blocks them there until the provider recovers or the app uses another RPC. To keep `RpcTransportError`, pass the README's `fetchFn`, which drops `content-type` from non-2xx responses.

  Connection errors from an app's own provider, passed through viem's `custom()` transport, can change class too. When the provider rejects with a `TypeError`, a token, market, oracle or 0x Settler registry read gave `RpcTransportError` before and gives `InvalidSimulationResponseError` now, for example for `terminated` or `The network connection was lost.`. It stays `RpcTransportError` when the message starts with `fetch failed`, `Failed to fetch`, `Load failed`, `NetworkError when attempting` or `Network request failed`. Block, code and simulation requests already gave `InvalidSimulationResponseError` for every such `TypeError`.

  Other network failures, timeouts, HTTP error replies and JSON-RPC errors are reported as before, including network failures of viem's `http()` transport.

  When your app requires simulation, block signing on both `RpcTransportError` and `InvalidSimulationResponseError`: with either one, the transaction was not verified.

  `classifyError` in `@morpho-org/test/chaos` classifies viem 2.58's error for a body without `result` or `error` as `integrity` instead of `infra`.

- Blue Lever, Delever and Close TransactionPlans now request the same prerequisites as the Blue entity for the ZeroExLeverageBundlesV1 shipped in the SDK registry. Lever approvals are unlimited, capped per token by `MAX_TOKEN_APPROVALS`, with a zero reset first for approve-once tokens. A missing bundle authorization is granted before the action and left in place, so the action is the last step. For a bundle registered with `registerCustomAddresses`, plans keep exact approvals and still revoke the grant after the action. Plans stored by earlier versions still restore and build.

  `simulateTransactionPlan` accepts a leverage plan that grants the shipped bundle without revoking it, still accepts a stored plan that revokes it, and still requires the revoke after a grant to a registered bundle.

### Patch Changes

- Refuse a Morpho Blue withdrawal or borrow the market cannot pay before anything is signed, with `InsufficientBlueLiquidityError`. It used to build a transaction that reverted onchain with `insufficient liquidity`.

  - `client.morpho.blue(...)`: `withdraw` (by assets or by shares), `borrow` and `supplyCollateralBorrow`.
  - TransactionPlan: `prepareBlueWithdraw`, `prepareBlueBorrow`, `prepareBlueSupplyCollateralBorrow`, and `planTransactionPlanIntent` for the same three intents.
  - `wdk-protocol-lending-morpho-evm`: `borrow`, `quoteBorrow` and `getBorrowRequirements`. The package now exports the error class.
  - `evm-simulation`: `toTransactionPlanIntentLimits(intent)` and `toSimulationLimits({ intent })` throw `SimulationValidationError` for such an intent, and `simulateTransactionPlan` reports it in `failures` before any RPC request, with `InsufficientBlueLiquidityError` as the `cause`. This includes a plan that an older `morpho-sdk` prepared.

  The limit is the liquidity of the market in the position snapshot you pass, plus the assets of the reallocations in the same request. An amount equal to the limit is accepted, and one base unit more is refused. A withdrawal by shares is checked on the assets those shares are worth in the snapshot, rounded down. The calldata of accepted requests is unchanged.

  The check reads only that snapshot:

  - An old snapshot can be wrong both ways: the SDK can refuse an amount the market could now pay, or accept one it no longer can. After a refusal, fetch the position again and rebuild. Blue still enforces liquidity when the transaction executes.
  - Liquidity that an earlier call of the same batch adds, such as a supply or a repayment, isn't seen. If your app does this, pass a snapshot that already includes it, but not the reallocations you pass with the request, which the SDK adds itself.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.18.0

## 9.11.0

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

- Add `RpcCapabilityError`, reported when an endpoint can't run `eth_simulateV1`: it answers JSON-RPC -32601, or rejects `validation: false` as Monad nodes before v0.17.0 do. It means the transaction was never simulated, not that it reverted. It extends `RpcTransportError` and keeps its `name`, `code` and JSON response, so existing handling still catches it; use `instanceof RpcCapabilityError` to tell the two apart. The original error stays in `cause`.

### Patch Changes

- Register `MidnightAdapterBundlesV1` on Ethereum, Base, Arbitrum,
  Optimism, Polygon, World Chain, Unichain, Katana, Monad, Stable, Tempo,
  Robinhood Chain, Arc, and Alpen. The TypeScript registry includes the deployment
  blocks, and the Go calldata verifier recognizes the shipped addresses.

  Remove any custom registration of a different bundle address or deployment
  block on these chains before upgrading. Registries reject values that conflict
  with a shipped deployment.

- Updated dependencies
  - @morpho-org/blue-sdk@8.9.1
  - @morpho-org/morpho-sdk@10.17.0
  - @morpho-org/morpho-ts@4.12.0

## 9.10.0

### Minor Changes

- Build Vault V2 Midnight allocator transactions and serializable TransactionPlans for credit redemption, offer group cancellation and single or multi-market rate lending. Simulate the adapter's credit and vault payout and verify the ordered calls in TypeScript and Go.

### Patch Changes

- Correct wrapped-native transfer accounting for Gensyn Mainnet.
- Measure gross share burns for typed vault exit limits independently of incoming vault shares. Quote-only limits still use the net balance change.
- Require each public allocation in a typed Blue Lever simulation to target the declared market.
- Include Blue and Midnight liquidations in unexpected position-change warnings.
- Allow Vault V1 and V2 exact-asset withdrawal plans to use a caller-selected WAD-scaled share-allowance tolerance. Omit it to keep the 3 bps default, or pass `0n` to disable the buffer. This does not impose an on-chain slippage limit or change the stored plan format.

  Upgrade `@morpho-org/morpho-sdk` and `@morpho-org/evm-simulation` together before using a custom withdrawal tolerance with `simulateTransactionPlan`. The simulator rebuilds the allowance quote from the intent and must resolve an SDK that honors the same tolerance.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.16.0

## 9.9.1

### Patch Changes

- Check a Midnight take's slippage bound against the outcome of filling it across the supplied offers, best price first and each offer up to its `units`, instead of the whole target at the best offer's price. A take whose best offer is smaller than its target and whose next offers are more than 10% worse was refused with `MidnightTakeBoundTooLooseError` even when its bound matched its exact fill; it now builds. `validateMidnightTakeBound` sorts the offers itself, prices any part of the target the offers cannot fill at the best offer, and never refuses a bound it accepted before. `simulate()` applies the same check to MidnightBundlesV2 takes.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.15.2

## 9.9.0

### Minor Changes

- `planTransactionPlanIntent` now resolves `blueRefinance` and `blueWithdrawBuyCallback` with no RPC read, and `TransactionPlanIntentResolution` gains `quote`: the amounts the operation's execution resolves, quoted from the intent's snapshots. A refinance quotes every source borrow share as burned and caps the destination borrow shares minted at the source debt projected to the quote horizon, plus the referral fee and allocator penalties, converted up at the destination's snapshot share price; a BlueBuyCallback withdrawal quotes every callback share and its snapshot assets. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` derive both intents' limits instead of failing as `unsupportedLimits`, passing that quote to `toSimulationLimits(action, options)` as `expected` and measuring a BlueBuyCallback withdrawal on the callback. Prepared plans are unchanged.
- `simulateTransactionPlan` now derives the limits of a `midnightSupplyBlueMakeLend` plan instead of failing as `unsupportedLimits`: the exact parked amount as `assetsPaid`, and as `sharesMinted` the Blue supply shares that amount converts to (rounded down) in the market read and accrued at the pinned block, the floor `prepareMidnightSupplyBlueMakeLend` checks. `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })`, which read nothing, still fail it as `unsupportedLimits`. morpho-sdk adds `quoteBlueParkingShares(market, { assets, timestamp })`, the preparer's share-floor quote, and `planTransactionPlanIntent` resolves the intent with no RPC read. Prepared plans are unchanged.
- `planTransactionPlanIntent` now resolves `vaultV2ForceWithdraw` with no RPC read, returning the share allowance pulled through VaultExitBundlesV1 and a `quote` whose `assetsReceived` is `previewVaultV2ForceWithdraw`'s net assets for the exit. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` derive its limits from it instead of failing as `unsupportedLimits`; the burn cap still comes from the signed share-price floor. `vaultV2ForceRedeem` still fails closed. Prepared plans are unchanged.
- `planTransactionPlanIntent` now resolves `vaultV1InKindRedeem` and `vaultV2InKindRedeem` with no RPC read, returning the share allowance pulled through VaultExitBundlesV1 and a `quote`: that allowance as a cap on the shares burned, the vault's idle assets as the wallet payout, and `positions`, a floor on the Blue supply shares delivered per market. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` derive both in-kind exits' limits from it instead of failing as `unsupportedLimits`. The cap and floors are checked within the default slippage tolerance. Prepared plans are unchanged.
- `simulateTransactionPlan` now requires `intent` and checks that the plan holds exactly the terms its intent gives before any RPC request: the same expiry and calldata origin, one operation step with the intent's signed amounts, price and LTV caps, fees and recipients, before it only approvals of the pulled token to its spender and the Morpho authorizations the intent needs, and every signature request used by the operation. The first difference fails as the new `intentMismatch` reason, with `field` and `stepIndex` on `TransactionPlanSimulationError`. The intent's `params.now` must be the time the plan was prepared; the new `normalizeTransactionPlanIntent(intent, now)` fixes it once before preparing. `limits` now only tighten the intent's limits: `tokenDeltas` bounds the account's net change of a token (`ethAddress` for native ETH) and `bluePosition` its Blue position change, checked against the outcome and failing as the new `constraintViolated` reason with the outcome kept. `"none"`, `simulate`'s own limits and unknown keys are rejected; simulate other limits with `simulate` directly. `toTransactionPlanIntentLimits` returns `{ kind: "intent", intent, plan, operations }`. A referral fee paid back to the intent's account no longer fails as `unsupportedLimits`; it derives the same limit `simulate` gets for the entity-built transaction. New types: `TransactionPlanConstraints`, `TransactionPlanBound`, `IntentSimulationLimits`.
- `simulateTransactionPlan` takes the original `intent` the plan was prepared from, `{ type, params }` with the morpho-sdk prepare function's name without `prepare` and the `params` passed to it, and `limits` becomes optional. Without `limits`, the new `toTransactionPlanIntentLimits(intent)` derives the `simulate` limits from the intent alone, never from the plan's steps, so a plan that does not do what the user asked fails its checks. Vault deposit, withdraw, redeem and V1-to-V2 migration intents and Blue supply, withdraw, collateral, borrow, repay and combined intents derive typed-input limits. Leverage, refinance, BlueBuyCallback withdrawal, in-kind redeem, Vault V2 force exit and Midnight intents fail as `unsupportedLimits`; pass explicit `limits` for them, built with `simulate`'s own limit types or `toSimulationLimits`. Passed `limits` replace the derived ones. An intent for another chain or account than the plan's fails as `chainMismatch` or `invalidPlan`. New types: `TransactionPlanIntent`, `TransactionPlanIntentParams`.
- `simulateTransactionPlan` and `toTransactionPlanIntentLimits` now derive the limits of Lever, Delever and Close intents instead of failing as `unsupportedLimits`: the `LeverageOperationLimit` of the swap bounds, Settler and fee morpho-sdk rebuilds from the intent's quote and leverage snapshot, the same limit an entity-built transaction gets. The quote is trusted as the caller's input, as on the entity path. A leverage plan may approve each token its bundle pulls to that bundle and authorize the bundle on Morpho before the operation, in which case exactly one revocation of the same bundle must follow it; a plan signing other amounts or bounds than the intent's fails as `intentMismatch` before any RPC request. New overload `toSimulationLimits({ intent })` returns those intent-derived `SimulationInputLimits` for any intent with a derivation, so an entity-built Lever, Delever or Close can be simulated with `simulate` without writing its leverage limit by hand; the two-argument `toSimulationLimits(action, options)` is unchanged, even for an action that carries an `intent` property. `normalizeTransactionPlanIntent` now also copies a Lever's `reallocationOptions.reallocatableVaults` iterable into an array, so the plan and its rebuild read the same vaults.
- `planTransactionPlanIntent` now resolves `midnightSupplyCollateralMakeBorrow` with no RPC read, returning each collateral token's summed pull to MidnightBundlesV2, the bundle authorization and the publication's payload items. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` derive its limits instead of failing as `unsupportedLimits`: the `midnightSupplyCollateralMakeBorrow` operation `toSimulationLimits(action, { owner, market })` gives the rebuilt publication, and the plan's payload must decode to the intent's offer tree. Prepared plans are unchanged.
- `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` now derive the limits of direct Midnight intents instead of failing as `unsupportedLimits`: collateral supply (ERC-20, native and batch), collateral withdrawal (single and batch), redeem, repay-and-withdraw-collateral and offer cancellation. Each gets the limits `toSimulationLimits(action, options)` gives the operation morpho-sdk rebuilds from the intent, with the receiver and market struct taken from that rebuilt action; a cancellation gets its exact cancellation effect. A plan may approve each token the operation pulls to its spender and authorize MidnightBundlesV2 on Midnight before the operation when it needs to; a plan with another amount, receiver, collateral index or cancelled group fails as `intentMismatch` before any RPC request. `IntentSimulationLimits` gains `effects`.
- Unfunded Midnight maker publications are now simulated as an exact control effect. `SimulationEffect` gains `midnightPublication` (`onBehalf`, `ratifier`, `root`, `cancelledGroups`): the bound transaction must be one unfunded `midnightBundlesV2CancelAndMake` to the registered MidnightBundlesV2, the registered ratifier must emit `SetIsRootRatified(maker, root, true)`, every cancelled group must be consumed to `maxUint128`, only the ratifier may be authorized on Midnight, and nothing may leave the wallet. `toSimulationLimits(action, options)` derives it for such a `midnightCancelAndMake` instead of throwing `UnsupportedLimitActionError`. `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` now derive it for `midnightMakeLend`, `midnightMakeBorrow`, `midnightMakeRepay` and `midnightMakeWithdraw`, and `simulateTransactionPlan` fails as `intentMismatch` when the plan's payload does not decode to the intent's offer tree. Each approval or authorization step before an effects-only operation is bound to its exact control effect.
- `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` now derive the limits of the Midnight take intents instead of failing as `unsupportedLimits`: lend, borrow, collateral-supply-and-borrow, credit withdrawal and repay-and-withdraw-collateral. Each gets the limits `toSimulationLimits(action, options)` gives the take morpho-sdk rebuilds from the intent, including its take bound checks; a plan with another target, offer, receiver or withdrawal fails as `intentMismatch` before any RPC request. Midnight maker intents still fail as `unsupportedLimits`.
- Add experimental `simulateTransactionPlan`, which simulates every step of a signed morpho-sdk TransactionPlan in order from the plan's account and returns its decoded outcome: net token changes per account, Blue position changes, the signer's Midnight position changes, the allowances and authorizations the plan grants before and after, and the calls each step made. It takes `simulate`'s own `limits` (plan step `i` is transaction `i`, so effects bind to step indexes) and passes them to `simulate` unchanged, so `"none"` and malformed limits behave as they do there. It rejects unsigned, unbuildable, wrong-chain and expired plans with `TransactionPlanSimulationError`.
- `simulateTransactionPlan` accepts `preview: true` to simulate a plan before it is signed, through `simulate`'s `mode: "preview"`. Each step is built without its signature references, and each permit or Morpho authorization request is passed to `simulate` as an `erc2612Permit` or `blueAuthorizationSignature` authorization, which it prepares as a simulated approval or `setAuthorization` call from the signer before the steps, checks against the limits' approval allowlist, and lists in `result.verification.authorizations`. A step referencing a request the plan does not hold fails as `invalidPlan`. The final run now also passes the plan's signed requests to `simulate`, which requires each to be used by the steps. Preparations run before every step, so simulate the signed plan before sending it: an approval step on a permit's allowance, or two permits on one allowance, can make preview revert where the signed run passes, and a Morpho authorization already set onchain makes its prepared `setAuthorization` revert.
- `simulateTransactionPlan` accepts optional `reads` and `readsBefore`, view calls (`{ to, data }`, at most 64 each) run after the last step and before the first step of the simulated plan, and returns their results as `reads` and `readsBefore` (`{ success, returnData }[]`, in input order) on `ok` reports and on failed reports that reached them. Each list runs as one Multicall3 `aggregate3` call with `allowFailure`, so a reverting read reports `success: false` instead of failing the run, and `msg.sender` is Multicall3. View calls take no part in limits, the outcome or the approval allowlist; a call that writes state is not prevented and can change what the limits measure, so pass only trusted view calls. New types: `TransactionPlanReadCall`, `TransactionPlanReadResult`.
- `simulateTransactionPlan`, `toTransactionPlanIntentLimits` and `toSimulationLimits({ intent })` now derive the limits of BlueFallbackRolling plans instead of failing as `unsupportedLimits`. A `midnightSetBlueFallbackRolling` intent gets its exact `midnightBlueFallbackRollingSetConfig` effect, and the Midnight and Morpho Blue authorizations of BlueFallbackRolling the plan adds before an enabling `setConfig` each get their exact authorization effect; any other step before it fails as `intentMismatch`. A `midnightRoll` intent of the account's own position gets the roll limit `toMidnightRollSimulationLimits` gives its rebuilt action; a roll of another borrower's position still fails as `unsupportedLimits`. `planTransactionPlanIntent` resolves both intents with no RPC read and returns `rolling.authorized` for an enabling `setConfig`. Prepared plans are unchanged.

### Patch Changes

- Send `validation: false` on Monad to prevent simulation fees on balance and position reads from causing insufficient balance errors. Use a Monad RPC that supports this setting. Older nodes that reject it return an RPC failure.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.15.0

## 9.8.0

### Minor Changes

- Support Midnight BlueFallbackRolling, whose two calls `setConfig` and `roll` move a borrower's Midnight debt and one collateral into a Morpho Blue market.

  - A `midnightBlueFallbackRollingSetConfig` control effect checks the `SetConfig` event that registers or removes a roll configuration; `toSimulationLimits` builds it from the morpho-sdk action.
  - A `midnightBlueFallbackRollingRoll` input operation checks a borrower's own `roll`: the call must match the limit and target a Blue market that lends the Midnight loan token against the rolled collateral's token, oracle and LLTV. After execution, the Midnight debt and the pro-rata collateral must move into the Blue position by exactly the rolled amounts, with the Blue debt bounded by the configured incentive. Build it with the new `toMidnightRollSimulationLimits`; `toSimulationLimits` throws `UnsupportedLimitActionError`, whose new optional `use` field names that function, for a roll action.
  - Mismatches fail with the new `MidnightRollMismatchError` (`MIDNIGHT_ROLL_MISMATCH`). Only call-bound mismatches (`wrongTarget`, `calldata`, `blueMarket`) carry the roll call's `transactionIndex`; failures measured across the bundle (`noDebt`, `debtEvidence`, `position`) carry none.
  - When the request declares limits, an enabling roll configuration for the sender that neither a roll limit (up to and including the roll transaction) nor a setConfig effect (in its own transaction) declares fails with the new `UnexpectedMidnightRollConfigError` (`UNEXPECTED_MIDNIGHT_ROLL_CONFIG`). Like the approval and outflow checks, it does not run under `limits: "none"`, which checks execution only.
  - Chains without a registered BlueFallbackRolling report `UnsupportedChainError` for roll limits and setConfig effects.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-ts@4.10.0
  - @morpho-org/morpho-sdk@10.14.0

## 9.7.0

### Minor Changes

- `simulate()` adds a non-blocking `LEVERAGE_EXIT_ORACLE_DEVIATION` warning to `report.warnings` for a ZeroExLeverageBundlesV1 Delever or Close, called directly on the registered bundle, whose signed worst swap price is more than 15% below its market oracle price at the simulation block, or cannot be compared with it. The exit still simulates and the warning leaves `ok` unchanged, but an oracle read that fails in transport ends the run with `ok: false` and `RpcTransportError` before execution, like every other simulation read; a signing service that rejects every warning now refuses such an exit. `morpho-sdk` exports the threshold as `LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING`. The simulation reads one more oracle `price()` per distinct market oracle of a direct Delever or Close.
- **Breaking change in this minor release:** Explicit `blueLever`, `blueDelever` and `blueLeverageClose` simulation limits require `account`. Update the package and the limit objects together: previous releases rejected this field. Pass the SDK builder's `userAddress` as `account` and the immediate bundle caller as the simulated `from`. A missing or invalid address fails with `SimulationValidationError`; a different address fails before execution with `LeverageOperationMismatchError` and `reason: "account"`.
- Refuse a Midnight take whose slippage bound gives no real protection. The MidnightBundlesV2 take builders, the unaudited MidnightAdapterBundlesV1 buy and sell builders, the Midnight entity take methods and the TransactionPlan take preparers now throw `MidnightTakeBoundTooLooseError` when `minUnits`, `minSellerAssets`, `maxBuyerAssets` or `maxUnits` is more than `MIDNIGHT_MAX_TAKE_SLIPPAGE` (10%) looser than the outcome at the best price among the supplied offers. The entity methods and preparers also throw `MidnightContinuousFeeCeilingTooLooseError` when a buy's `maxContinuousFee` is more than 10% above the market's continuous fee, so `maxUint256` is no longer accepted there: pass `BigInt(marketData.continuousFee)`. Export `validateMidnightTakeBound` and `MIDNIGHT_MAX_SETTLEMENT_FEE`. `simulate()` fails a direct MidnightBundlesV2 take whose signed bound breaks the same rule with `MidnightTakeBoundTooLooseSimulationError` (`MIDNIGHT_TAKE_BOUND_TOO_LOOSE`).

### Patch Changes

- Report deposit and withdraw capacity for Vault V2 fee wrappers, whose `MorphoVaultV1Adapter` wraps another Vault V2.

  - `blue-sdk`: `AccrualVaultV2MorphoVaultV1Adapter` takes an optional fourth constructor argument and exposes it as `accrualVaultV2`, the wrapped Vault V2's capacity state. When it is set, the adapter's `maxDeposit` and `maxWithdraw` delegate to that vault (its idle assets, liquidity adapter and allocation caps) instead of returning zero, and `accrueInterest` accrues it to the requested timestamp. Until the adapter is accrued, withdraw capacity values the shares at the onchain redeemable value in `underlyingVaultV2Assets`; after `accrueInterest`, at the projected wrapped vault. Valuation still uses `underlyingVaultV2Assets`. Without it, capacity stays zero as before.
  - `blue-sdk-viem`: `fetchAccrualVaultV2` reads the Vault V2 wrapped by the liquidity adapter at the same block, in both the deployless and the direct-read paths, so `AccrualVaultV2.maxDeposit` and `maxWithdraw` reflect the wrapped vault's capacity. It reads one level only. A wrapped vault whose read reverts, with an unsupported adapter, with a legacy `MorphoMarketV1Adapter` liquidity adapter, or with a send or receive gate that blocks or reverts for the wrapper's adapter, keeps the earlier zero capacity instead of failing the read, and so does a `pending` read. `safe`, `finalized` and `earliest` tags are now resolved to one block number on the direct-read path and for fee wrappers. Requires the matching `blue-sdk` release to take effect.
  - `morpho-sdk`, `evm-simulation`, `calldata-verifier` and `wdk-protocol-lending-morpho-evm`: depend on the updated `blue-sdk` and `blue-sdk-viem`, so `vaultV2().getData()` and the other Vault V2 reads report fee wrapper capacity.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.12.0
  - @morpho-org/morpho-ts@4.9.0
  - @morpho-org/blue-sdk@8.8.0

## 9.6.1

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
  - @morpho-org/morpho-ts@4.8.0
  - @morpho-org/blue-sdk@8.7.0

## 9.6.0

### Minor Changes

- Report `reason: "slippage"` on `SimulationRevertedError` and its JSON response for recognized leverage bundle or 0x Settler swap-bound reverts. The error code and raw bytes are unchanged. Export `classifySimulationRevert` to classify the same payloads from traces, and pin the 0x Settler `TooMuchSlippage` error ABI in morpho-sdk.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.10.0

## 9.5.1

### Patch Changes

- Reject unexpected Morpho Blue `SetAuthorization` grants whatever their authorizer. A bundle could previously have the sender's BlueBuyCallback authorize another account on the callback's Blue position and still pass `simulate()`. `midnightSupplyBlueMakeLend` now derives the grant its BlueBuyCallback emits on deployment, from the sender and `callbackSalt`, so callers add no `limits.approvals` entry.

## 9.5.0

### Minor Changes

- Reject `midnightSupplyBlueMakeLend` simulations if the Blue callback already has supply shares in the selected market before the bundle. This prevents accepting a new publication that pools with an existing supply position. A zero balance does not rule out live offers referencing that callback.

### Patch Changes

- Align the 0x leverage bundle fork bytecode with the build prepared for deployment. The SDK ABI retains its published parameter names and function selectors so existing simulation releases can decode leverage calls.

  Update the Midnight adapter factory fixture's source pin. The factory bytecode and `Sell` event topic are unchanged, and decoded logs still expose `shortfall`. No chain addresses are added or changed.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.9.0
  - @morpho-org/morpho-ts@4.6.1

## 9.4.0

### Minor Changes

- A `blueDelever` operation limit accepts an exact-output `zeroExQuote` (`buyAmount` and `maxSellAmount`), as `blueDelever` now builds from one. Its signed `maxCollateralToSell` must equal the quote's `maxSellAmount` and its `minRepayAssets` the quote's `buyAmount`; after execution the collateral may fall by at most `maxSellAmount` and the debt must fall by at least `buyAmount`. Exact-input Delever limits are unchanged.
- Fail a ZeroExLeverageBundlesV1 `lever` whose signed worst swap price is more than 15% above its market oracle price at the simulation block. The check uses morpho-sdk's `LEVERAGE_MAX_ORACLE_DEVIATION` and `computeLeverageOracleDeviation`, the same limit and math the Lever builder enforces, so a Lever built without the SDK is held to it too. It reports `LeverageOracleDeviationError` above the limit and `LeverageOraclePriceUnavailableError` when the oracle gives no usable price, before `eth_simulateV1` runs. Delever and Close are never failed on their deviation.
- `blueLever` and `blueDelever` now check the `maxLtv` their call signs before execution. A Lever whose `maxLtv` is above its market's LLTV minus `DEFAULT_LLTV_BUFFER` (0.5%), `type(uint256).max` included, or a Delever whose `maxLtv` is `type(uint256).max`, which turns the bundle's LTV check off, fails with `LeverageOperationMismatchError` and the new reason `unsafeMaxLtv` (added to `LEVERAGE_OPERATION_MISMATCH_REASONS`). Calldata the SDK builders sign still passes, including a Delever of a position inside the buffer or at or past the LLTV.
- Add the `blueLever`, `blueDelever` and `blueLeverageClose` input operation types for ZeroExLeverageBundlesV1 (`LeverageOperationLimit`, `ZeroExLeverageQuote`, `LEVERAGE_OPERATION_TYPES`). Given the user's typed inputs and the 0x quote the call was built from, `simulate` checks before execution that the one sender call runs the matching entry point on the registered bundle with the signed amounts, Settler, input token, input amount and native value they imply, and after execution bounds the sender's collateral, debt and wallet changes. A disagreement fails with the new `LeverageOperationMismatchError` (`LEVERAGE_OPERATION_MISMATCH`) and its `reason` (exported as `LEVERAGE_OPERATION_MISMATCH_REASONS`); a broken bound fails with the new `LeverageLimitViolationError` (`LEVERAGE_LIMIT_VIOLATION`, exported type `LeverageLimitViolation`), so `ConsumerLimitViolationError.operationType` keeps its type. A passing operation is reported in `verification.operations` of the input result (new `LeverageOperationSubject`, `SimulationInputOperationSubject` and `SimulatedInputOperation`; the quote-only `SimulatedOperation` is unchanged) and in `verification.limits.operations` (new `CheckedLeverageOperationLimit`, with the call's `transactionIndex`). A leverage operation must be the request's only operation, always requires its quote, and a Close requires debt.
- Check the 0x Settler of every ZeroExLeverageBundlesV1 `lever`, `delever` and `close` swap at the simulation block, for transactions that call the bundle registered for the chain directly, on chains where `isZeroExLeverageChain` holds (calls nested in a Safe, a multicall or a batch are not checked, so signing services relying on the check must require direct calls). `simulate` decodes the AllowanceHolder `exec` call in the transaction's `swapData` and the Settler payload it forwards, reads the 0x Settler registry's `ownerOf(2)` and `prev(2)` at the pinned block, and still runs `eth_simulateV1`: each doubt is reported as a new `ZERO_EX_SETTLER_UNVERIFIED` entry in `report.warnings`, never as a failure. Its `reason` is `malformedSwapData` (the call or its `swapData` does not decode), `settlerUndecodable` (the Settler payload does not decode as Settler `execute`), `paused`, `registryUnreadable` (a registry lookup returns no data or data too short to decode), `notOfficial` (the operator is neither the current nor the previous Settler) or `operatorTargetMismatch`, alongside the transaction index, `operator` and `target`. Integrators that sign only verified swaps must reject reports carrying this warning. A registry read that fails for another reason fails the run with `RpcTransportError`. The check runs under any `limits`, including `"none"`, and a request without a leverage swap sends no extra read. Also exports the `ZeroExSettlerUnverifiedReason` type.
- Extend the retention check to the 0x intermediaries of every ZeroExLeverageBundlesV1 `lever`, `delever` and `close` swap: AllowanceHolder, the Settler each decoded AllowanceHolder `exec` call targets, and the Settlers the 0x registry approves at the simulation block. A net increase above the dust threshold on any of them fails the report with `BlacklistViolationError`. When a swap's `exec` does not decode or the registry is unreadable, the known intermediaries are still checked and report-level `verification` is omitted.
- Leverage operation limits accept the quote's integrator fee as `zeroExQuote.swapFee`: the SDK action's `args.swapFee` can be passed as is. `recipient` and `assets` are checked against the execution, the optional `token` must be the quote's `sellToken`, and the optional `pct` is accepted without a check. When declared, the Settler must transfer `assets` of the quote's input token to `recipient` in the operation's call, or one unit less; otherwise, including when the Settler pays more out of tokens it already held, the simulation fails with `LeverageOperationMismatchError` and the new reason `swapFee`. The fee comes out of the quote's input, so the position and wallet bounds are unchanged. A call with a malformed `Transfer` log of the input token also fails with that reason. A fee whose `recipient` is the leverage bundle fails with that reason before execution, since a Settler refund to the bundle could not be told from a fee. A malformed fee (a `recipient` that is the zero address or the quote's `settler`, an amount not below the quote's input, a `token` other than the quote's `sellToken`, or an unknown key) is a `SimulationValidationError`.
- Simulate an unaudited MidnightAdapterBundlesV1 buy with `midnightAdapterBuy` limits. Like a sell, each limit names the `vault` it buys for, and an adapter whose `parentVault()` differs fails with `AdapterVaultMismatchError` before any measurement. The simulation caps the loan assets the adapter's Midnight takes pay, whatever source funds them, checks the minimum increase in the adapter's net position, and warns about undeclared adapter position decreases and about an adapter's buyer-side Midnight takes on a market no buy of that adapter declares. The retention check reads each restricted intermediary's loan-token balance before and after the buy. Set `fundingWithdrawal` to the adapter and Midnight market whose repaid credit funds the buy; that adapter's `Withdraw` on that market is then expected, up to the `buyerAssets` the buys it funds paid in their takes; any excess, including a withdrawal no take spends, still warns. Validation rejects buys of one adapter on one market with different funding, a funding withdrawal on the adapter and market of a sell in the same request, and a buy for the vault of a sell in the same request, whose measured proceeds the buy's payment would offset. A request with a buy limit rejects positive `value` on every transaction. `toSimulationLimits` sets it from the action, and its `expected` override for a buy takes only `assetsPaid` and `unitsBought`.
- Simulate an unaudited MidnightAdapterBundlesV1 sell with `midnightAdapterSell` limits. Each limit names the adapter and the `vault` it sells for; when the adapter's `parentVault()` at the pinned block differs, the report fails with the new `AdapterVaultMismatchError` (`ADAPTER_VAULT_MISMATCH`) before any measurement. Proceeds cannot yet be attributed to one order, so an adapter sell whose balance measurement overlaps another operation's (such as two sells into the same vault and loan token) fails with `SimulationValidationError`. The simulation checks loan-token proceeds on the parent vault, credit spent and unchanged debt on the adapter, and warns about undeclared adapter position decreases. When deriving limits for an all-credit sale, supply a concrete `expected.creditRedeemed` cap. `toSimulationLimits` accepts only `creditRedeemed` and `assetsReceived` in a sell's `expected` and throws `SimulationValidationError` for any other field. On a chain that registers `bundles.midnightAdapterBundlesV1`, the existing net-retention check also covers that bundle: it fails when the bundle's balance of a token grows by more than dust during the simulated bundle, and does not prove that the bundle ends up empty.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base Midnight address is unchanged. Fork fixtures install a test factory; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.7.0
  - @morpho-org/blue-sdk@8.6.0
  - @morpho-org/morpho-ts@4.6.0

## 9.4.0-next.0

### Minor Changes

- A `blueDelever` operation limit accepts an exact-output `zeroExQuote` (`buyAmount` and `maxSellAmount`), as `blueDelever` now builds from one. Its signed `maxCollateralToSell` must equal the quote's `maxSellAmount` and its `minRepayAssets` the quote's `buyAmount`; after execution the collateral may fall by at most `maxSellAmount` and the debt must fall by at least `buyAmount`. Exact-input Delever limits are unchanged.
- Fail a ZeroExLeverageBundlesV1 `lever` whose signed worst swap price is more than 15% above its market oracle price at the simulation block. The check uses morpho-sdk's `LEVERAGE_MAX_ORACLE_DEVIATION` and `computeLeverageOracleDeviation`, the same limit and math the Lever builder enforces, so a Lever built without the SDK is held to it too. It reports `LeverageOracleDeviationError` above the limit and `LeverageOraclePriceUnavailableError` when the oracle gives no usable price, before `eth_simulateV1` runs. Delever and Close are never failed on their deviation.
- `blueLever` and `blueDelever` now check the `maxLtv` their call signs before execution. A Lever whose `maxLtv` is above its market's LLTV minus `DEFAULT_LLTV_BUFFER` (0.5%), `type(uint256).max` included, or a Delever whose `maxLtv` is `type(uint256).max`, which turns the bundle's LTV check off, fails with `LeverageOperationMismatchError` and the new reason `unsafeMaxLtv` (added to `LEVERAGE_OPERATION_MISMATCH_REASONS`). Calldata the SDK builders sign still passes, including a Delever of a position inside the buffer or at or past the LLTV.
- Add the `blueLever`, `blueDelever` and `blueLeverageClose` input operation types for ZeroExLeverageBundlesV1 (`LeverageOperationLimit`, `ZeroExLeverageQuote`, `LEVERAGE_OPERATION_TYPES`). Given the user's typed inputs and the 0x quote the call was built from, `simulate` checks before execution that the one sender call runs the matching entry point on the registered bundle with the signed amounts, Settler, input token, input amount and native value they imply, and after execution bounds the sender's collateral, debt and wallet changes. A disagreement fails with the new `LeverageOperationMismatchError` (`LEVERAGE_OPERATION_MISMATCH`) and its `reason` (exported as `LEVERAGE_OPERATION_MISMATCH_REASONS`); a broken bound fails with the new `LeverageLimitViolationError` (`LEVERAGE_LIMIT_VIOLATION`, exported type `LeverageLimitViolation`), so `ConsumerLimitViolationError.operationType` keeps its type. A passing operation is reported in `verification.operations` of the input result (new `LeverageOperationSubject`, `SimulationInputOperationSubject` and `SimulatedInputOperation`; the quote-only `SimulatedOperation` is unchanged) and in `verification.limits.operations` (new `CheckedLeverageOperationLimit`, with the call's `transactionIndex`). A leverage operation must be the request's only operation, always requires its quote, and a Close requires debt.
- Check the 0x Settler of every ZeroExLeverageBundlesV1 `lever`, `delever` and `close` swap at the simulation block, for transactions that call the bundle registered for the chain directly, on chains where `isZeroExLeverageChain` holds (calls nested in a Safe, a multicall or a batch are not checked, so signing services relying on the check must require direct calls). `simulate` decodes the AllowanceHolder `exec` call in the transaction's `swapData` and the Settler payload it forwards, reads the 0x Settler registry's `ownerOf(2)` and `prev(2)` at the pinned block, and still runs `eth_simulateV1`: each doubt is reported as a new `ZERO_EX_SETTLER_UNVERIFIED` entry in `report.warnings`, never as a failure. Its `reason` is `malformedSwapData` (the call or its `swapData` does not decode), `settlerUndecodable` (the Settler payload does not decode as Settler `execute`), `paused`, `registryUnreadable` (a registry lookup returns no data or data too short to decode), `notOfficial` (the operator is neither the current nor the previous Settler) or `operatorTargetMismatch`, alongside the transaction index, `operator` and `target`. Integrators that sign only verified swaps must reject reports carrying this warning. A registry read that fails for another reason fails the run with `RpcTransportError`. The check runs under any `limits`, including `"none"`, and a request without a leverage swap sends no extra read. Also exports the `ZeroExSettlerUnverifiedReason` type.
- Extend the retention check to the 0x intermediaries of every ZeroExLeverageBundlesV1 `lever`, `delever` and `close` swap: AllowanceHolder, the Settler each decoded AllowanceHolder `exec` call targets, and the Settlers the 0x registry approves at the simulation block. A net increase above the dust threshold on any of them fails the report with `BlacklistViolationError`. When a swap's `exec` does not decode or the registry is unreadable, the known intermediaries are still checked and report-level `verification` is omitted.
- Leverage operation limits accept the quote's integrator fee as `zeroExQuote.swapFee`: the SDK action's `args.swapFee` can be passed as is. `recipient` and `assets` are checked against the execution, the optional `token` must be the quote's `sellToken`, and the optional `pct` is accepted without a check. When declared, the Settler must transfer `assets` of the quote's input token to `recipient` in the operation's call, or one unit less; otherwise, including when the Settler pays more out of tokens it already held, the simulation fails with `LeverageOperationMismatchError` and the new reason `swapFee`. The fee comes out of the quote's input, so the position and wallet bounds are unchanged. A call with a malformed `Transfer` log of the input token also fails with that reason. A fee whose `recipient` is the leverage bundle fails with that reason before execution, since a Settler refund to the bundle could not be told from a fee. A malformed fee (a `recipient` that is the zero address or the quote's `settler`, an amount not below the quote's input, a `token` other than the quote's `sellToken`, or an unknown key) is a `SimulationValidationError`.
- Simulate an unaudited MidnightAdapterBundlesV1 buy with `midnightAdapterBuy` limits. Like a sell, each limit names the `vault` it buys for, and an adapter whose `parentVault()` differs fails with `AdapterVaultMismatchError` before any measurement. The simulation caps the loan assets the adapter's Midnight takes pay, whatever source funds them, checks the minimum increase in the adapter's net position, and warns about undeclared adapter position decreases and about an adapter's buyer-side Midnight takes on a market no buy of that adapter declares. The retention check reads each restricted intermediary's loan-token balance before and after the buy. Set `fundingWithdrawal` to the adapter and Midnight market whose repaid credit funds the buy; that adapter's `Withdraw` on that market is then expected, up to the `buyerAssets` the buys it funds paid in their takes; any excess, including a withdrawal no take spends, still warns. Validation rejects buys of one adapter on one market with different funding, a funding withdrawal on the adapter and market of a sell in the same request, and a buy for the vault of a sell in the same request, whose measured proceeds the buy's payment would offset. A request with a buy limit rejects positive `value` on every transaction. `toSimulationLimits` sets it from the action, and its `expected` override for a buy takes only `assetsPaid` and `unitsBought`.
- Simulate an unaudited MidnightAdapterBundlesV1 sell with `midnightAdapterSell` limits. Each limit names the adapter and the `vault` it sells for; when the adapter's `parentVault()` at the pinned block differs, the report fails with the new `AdapterVaultMismatchError` (`ADAPTER_VAULT_MISMATCH`) before any measurement. Proceeds cannot yet be attributed to one order, so an adapter sell whose balance measurement overlaps another operation's (such as two sells into the same vault and loan token) fails with `SimulationValidationError`. The simulation checks loan-token proceeds on the parent vault, credit spent and unchanged debt on the adapter, and warns about undeclared adapter position decreases. When deriving limits for an all-credit sale, supply a concrete `expected.creditRedeemed` cap. `toSimulationLimits` accepts only `creditRedeemed` and `assetsReceived` in a sell's `expected` and throws `SimulationValidationError` for any other field. On a chain that registers `bundles.midnightAdapterBundlesV1`, the existing net-retention check also covers that bundle: it fails when the bundle's balance of a token grows by more than dust during the simulated bundle, and does not prove that the bundle ends up empty.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.7.0-next.0
  - @morpho-org/blue-sdk@8.6.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.4

## 9.3.0

### Minor Changes

- Allow an explicit per-leg Blue Public Allocator penalty cap up to 200 basis points when verifying Actions API calldata. Omitted intent caps still require zero penalty. Simulation can check the rate for direct Blue bundle calls matching the operation's market and position owner and reports the aggregate allocator penalty in loan-token base units, including for refinance.

  For typed-input Blue borrow, withdraw, and supply-collateral-and-borrow limits, the declared `reallocationPenalty` (default `0n`) must exactly match the simulated charge for matching bundle calls, summed after rounding up each leg. This check applies even without a rate cap.

## 9.3.0-next.5

### Minor Changes

- Leverage operation limits accept the quote's integrator fee as `zeroExQuote.swapFee`: the SDK action's `args.swapFee` can be passed as is. `recipient` and `assets` are checked against the execution, the optional `token` must be the quote's `sellToken`, and the optional `pct` is accepted without a check. When declared, the Settler must transfer `assets` of the quote's input token to `recipient` in the operation's call, or one unit less; otherwise, including when the Settler pays more out of tokens it already held, the simulation fails with `LeverageOperationMismatchError` and the new reason `swapFee`. The fee comes out of the quote's input, so the position and wallet bounds are unchanged. A call with a malformed `Transfer` log of the input token also fails with that reason. A fee whose `recipient` is the leverage bundle fails with that reason before execution, since a Settler refund to the bundle could not be told from a fee. A malformed fee (a `recipient` that is the zero address or the quote's `settler`, an amount not below the quote's input, a `token` other than the quote's `sellToken`, or an unknown key) is a `SimulationValidationError`.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.3

## 9.3.0-next.4

### Minor Changes

- A `blueDelever` operation limit accepts an exact-output `zeroExQuote` (`buyAmount` and `maxSellAmount`), as `blueDelever` now builds from one. Its signed `maxCollateralToSell` must equal the quote's `maxSellAmount` and its `minRepayAssets` the quote's `buyAmount`; after execution the collateral may fall by at most `maxSellAmount` and the debt must fall by at least `buyAmount`. Exact-input Delever limits are unchanged.
- Fail a ZeroExLeverageBundlesV1 `lever` whose signed worst swap price is more than 15% above its market oracle price at the simulation block. The check uses morpho-sdk's `LEVERAGE_MAX_ORACLE_DEVIATION` and `computeLeverageOracleDeviation`, the same limit and math the Lever builder enforces, so a Lever built without the SDK is held to it too. It reports `LeverageOracleDeviationError` above the limit and `LeverageOraclePriceUnavailableError` when the oracle gives no usable price, before `eth_simulateV1` runs. Delever and Close are never failed on their deviation.
- `blueLever` and `blueDelever` now check the `maxLtv` their call signs before execution. A Lever whose `maxLtv` is above its market's LLTV minus `DEFAULT_LLTV_BUFFER` (0.5%), `type(uint256).max` included, or a Delever whose `maxLtv` is `type(uint256).max`, which turns the bundle's LTV check off, fails with `LeverageOperationMismatchError` and the new reason `unsafeMaxLtv` (added to `LEVERAGE_OPERATION_MISMATCH_REASONS`). Calldata the SDK builders sign still passes, including a Delever of a position inside the buffer or at or past the LLTV.
- Add the `blueLever`, `blueDelever` and `blueLeverageClose` input operation types for ZeroExLeverageBundlesV1 (`LeverageOperationLimit`, `ZeroExLeverageQuote`, `LEVERAGE_OPERATION_TYPES`). Given the user's typed inputs and the 0x quote the call was built from, `simulate` checks before execution that the one sender call runs the matching entry point on the registered bundle with the signed amounts, Settler, input token, input amount and native value they imply, and after execution bounds the sender's collateral, debt and wallet changes. A disagreement fails with the new `LeverageOperationMismatchError` (`LEVERAGE_OPERATION_MISMATCH`) and its `reason` (exported as `LEVERAGE_OPERATION_MISMATCH_REASONS`); a broken bound fails with the new `LeverageLimitViolationError` (`LEVERAGE_LIMIT_VIOLATION`, exported type `LeverageLimitViolation`), so `ConsumerLimitViolationError.operationType` keeps its type. A passing operation is reported in `verification.operations` of the input result (new `LeverageOperationSubject`, `SimulationInputOperationSubject` and `SimulatedInputOperation`; the quote-only `SimulatedOperation` is unchanged) and in `verification.limits.operations` (new `CheckedLeverageOperationLimit`, with the call's `transactionIndex`). A leverage operation must be the request's only operation, always requires its quote, and a Close requires debt.
- Check the 0x Settler of every ZeroExLeverageBundlesV1 `lever`, `delever` and `close` swap at the simulation block, for transactions that call the bundle registered for the chain directly, on chains where `isZeroExLeverageChain` holds (calls nested in a Safe, a multicall or a batch are not checked, so signing services relying on the check must require direct calls). `simulate` decodes the AllowanceHolder `exec` call in the transaction's `swapData` and the Settler payload it forwards, reads the 0x Settler registry's `ownerOf(2)` and `prev(2)` at the pinned block, and still runs `eth_simulateV1`: each doubt is reported as a new `ZERO_EX_SETTLER_UNVERIFIED` entry in `report.warnings`, never as a failure. Its `reason` is `malformedSwapData` (the call or its `swapData` does not decode), `settlerUndecodable` (the Settler payload does not decode as Settler `execute`), `paused`, `registryUnreadable` (a registry lookup returns no data or data too short to decode), `notOfficial` (the operator is neither the current nor the previous Settler) or `operatorTargetMismatch`, alongside the transaction index, `operator` and `target`. Integrators that sign only verified swaps must reject reports carrying this warning. A registry read that fails for another reason fails the run with `RpcTransportError`. The check runs under any `limits`, including `"none"`, and a request without a leverage swap sends no extra read. Also exports the `ZeroExSettlerUnverifiedReason` type.
- Extend the retention check to the 0x intermediaries of every ZeroExLeverageBundlesV1 `lever`, `delever` and `close` swap: AllowanceHolder, the Settler each decoded AllowanceHolder `exec` call targets, and the Settlers the 0x registry approves at the simulation block. A net increase above the dust threshold on any of them fails the report with `BlacklistViolationError`. When a swap's `exec` does not decode or the registry is unreadable, the known intermediaries are still checked and report-level `verification` is omitted.
- Simulate an unaudited MidnightAdapterBundlesV1 buy with `midnightAdapterBuy` limits. Like a sell, each limit names the `vault` it buys for, and an adapter whose `parentVault()` differs fails with `AdapterVaultMismatchError` before any measurement. The simulation caps the loan assets the adapter's Midnight takes pay, whatever source funds them, checks the minimum increase in the adapter's net position, and warns about undeclared adapter position decreases and about an adapter's buyer-side Midnight takes on a market no buy of that adapter declares. The retention check reads each restricted intermediary's loan-token balance before and after the buy. Set `fundingWithdrawal` to the adapter and Midnight market whose repaid credit funds the buy; that adapter's `Withdraw` on that market is then expected, up to the `buyerAssets` the buys it funds paid in their takes; any excess, including a withdrawal no take spends, still warns. Validation rejects buys of one adapter on one market with different funding, a funding withdrawal on the adapter and market of a sell in the same request, and a buy for the vault of a sell in the same request, whose measured proceeds the buy's payment would offset. A request with a buy limit rejects positive `value` on every transaction. `toSimulationLimits` sets it from the action, and its `expected` override for a buy takes only `assetsPaid` and `unitsBought`.
- Simulate an unaudited MidnightAdapterBundlesV1 sell with `midnightAdapterSell` limits. Each limit names the adapter and the `vault` it sells for; when the adapter's `parentVault()` at the pinned block differs, the report fails with the new `AdapterVaultMismatchError` (`ADAPTER_VAULT_MISMATCH`) before any measurement. Proceeds cannot yet be attributed to one order, so an adapter sell whose balance measurement overlaps another operation's (such as two sells into the same vault and loan token) fails with `SimulationValidationError`. The simulation checks loan-token proceeds on the parent vault, credit spent and unchanged debt on the adapter, and warns about undeclared adapter position decreases. When deriving limits for an all-credit sale, supply a concrete `expected.creditRedeemed` cap. `toSimulationLimits` accepts only `creditRedeemed` and `assetsReceived` in a sell's `expected` and throws `SimulationValidationError` for any other field. On a chain that registers `bundles.midnightAdapterBundlesV1`, the existing net-retention check also covers that bundle: it fails when the bundle's balance of a token grows by more than dust during the simulated bundle, and does not prove that the bundle ends up empty.
- Make the LLTV buffer relative and sign every Blue `maxLtv` with an execution buffer.

  `DEFAULT_LLTV_BUFFER` (0.5%) now scales the LLTV down instead of being subtracted from it: the SDK refuses any borrow, collateral withdrawal, migration or Lever whose projected LTV exceeds `getSafeLtv(lltv) = lltv × (1 − DEFAULT_LLTV_BUFFER)`. The Midnight health checks and `getMidnightMaxSafeDebt` use the same relative cap.

  Blue borrow, supplyCollateralBorrow, withdrawCollateral, repayWithdrawCollateral, refinance, Lever and Delever no longer sign the cap itself as `maxLtv`. They sign the projected LTV after the operation, with the debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%). That buffer is the margin the signed LTV limit adds: the `maxLtv` check passes after an oracle drop of up to 0.25% and fails beyond it, while Blue's own health check still applies at the LLTV. A deadline more than 365 days out (an unlimited sentinel such as `maxUint256`) has no horizon to project debt to, so those flows then sign `getSafeLtv(lltv)` over the same buffer, which tolerates a larger drop for a position below the cap. Delever caps its projected LTV at the LTV of doing nothing; with the buffer, a Delever can end up to 0.25% above that LTV if the debt at inclusion exceeds the projection, for example after the owner borrows more. A collateral withdrawal from a position without debt signs `0`, which Blue's check skips. Lever now checks its worst fill with the debt accrued to the deadline.

  New exports: `DEFAULT_EXECUTION_LTV_BUFFER`, `getSafeLtv` (pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK checks against; subtract the debt accrued to the deadline and one unit of rounding to get the amount a borrower can add) and `getExecutionMaxLtv`.

  The calldata verifier now accepts any Blue `maxLtv` up to `LLTV × (1 − 0.5%) / (1 − 0.25%)` instead of requiring exactly `LLTV − 0.5%`.

  In evm-simulation, a `blueLever` now fails with `unsafeMaxLtv` only when its signed `maxLtv` is above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, the highest value the SDK signs, instead of above the LLTV minus 0.5%.

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.2
  - @morpho-org/blue-sdk@8.6.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.3

## 9.3.0-next.3

### Minor Changes

- `blueLever` and `blueDelever` now check the `maxLtv` their call signs before execution. A Lever whose `maxLtv` is above its market's LLTV minus `DEFAULT_LLTV_BUFFER` (0.5%), `type(uint256).max` included, or a Delever whose `maxLtv` is `type(uint256).max`, which turns the bundle's LTV check off, fails with `LeverageOperationMismatchError` and the new reason `unsafeMaxLtv` (added to `LEVERAGE_OPERATION_MISMATCH_REASONS`). Calldata the SDK builders sign still passes, including a Delever of a position inside the buffer or at or past the LLTV.

## 9.3.0-next.2

### Minor Changes

- A `blueDelever` operation limit accepts an exact-output `zeroExQuote` (`buyAmount` and `maxSellAmount`), as `blueDelever` now builds from one. Its signed `maxCollateralToSell` must equal the quote's `maxSellAmount` and its `minRepayAssets` the quote's `buyAmount`; after execution the collateral may fall by at most `maxSellAmount` and the debt must fall by at least `buyAmount`. Exact-input Delever limits are unchanged.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.1

## 9.3.0-next.1

### Minor Changes

- Fail a ZeroExLeverageBundlesV1 `lever` whose signed worst swap price is more than 15% above its market oracle price at the simulation block. The check uses morpho-sdk's `LEVERAGE_MAX_ORACLE_DEVIATION` and `computeLeverageOracleDeviation`, the same limit and math the Lever builder enforces, so a Lever built without the SDK is held to it too. It reports `LeverageOracleDeviationError` above the limit and `LeverageOraclePriceUnavailableError` when the oracle gives no usable price, before `eth_simulateV1` runs. Delever and Close are never failed on their deviation.
- Add the `blueLever`, `blueDelever` and `blueLeverageClose` input operation types for ZeroExLeverageBundlesV1 (`LeverageOperationLimit`, `ZeroExLeverageQuote`, `LEVERAGE_OPERATION_TYPES`). Given the user's typed inputs and the 0x quote the call was built from, `simulate` checks before execution that the one sender call runs the matching entry point on the registered bundle with the signed amounts, Settler, input token, input amount and native value they imply, and after execution bounds the sender's collateral, debt and wallet changes. A disagreement fails with the new `LeverageOperationMismatchError` (`LEVERAGE_OPERATION_MISMATCH`) and its `reason` (exported as `LEVERAGE_OPERATION_MISMATCH_REASONS`); a broken bound fails with the new `LeverageLimitViolationError` (`LEVERAGE_LIMIT_VIOLATION`, exported type `LeverageLimitViolation`), so `ConsumerLimitViolationError.operationType` keeps its type. A passing operation is reported in `verification.operations` of the input result (new `LeverageOperationSubject`, `SimulationInputOperationSubject` and `SimulatedInputOperation`; the quote-only `SimulatedOperation` is unchanged) and in `verification.limits.operations` (new `CheckedLeverageOperationLimit`, with the call's `transactionIndex`). A leverage operation must be the request's only operation, always requires its quote, and a Close requires debt.
- Check the 0x Settler of every ZeroExLeverageBundlesV1 `lever`, `delever` and `close` swap at the simulation block, for transactions that call the bundle registered for the chain directly, on chains where `isZeroExLeverageChain` holds (calls nested in a Safe, a multicall or a batch are not checked, so signing services relying on the check must require direct calls). `simulate` decodes the AllowanceHolder `exec` call in the transaction's `swapData` and the Settler payload it forwards, reads the 0x Settler registry's `ownerOf(2)` and `prev(2)` at the pinned block, and still runs `eth_simulateV1`: each doubt is reported as a new `ZERO_EX_SETTLER_UNVERIFIED` entry in `report.warnings`, never as a failure. Its `reason` is `malformedSwapData` (the call or its `swapData` does not decode), `settlerUndecodable` (the Settler payload does not decode as Settler `execute`), `paused`, `registryUnreadable` (a registry lookup returns no data or data too short to decode), `notOfficial` (the operator is neither the current nor the previous Settler) or `operatorTargetMismatch`, alongside the transaction index, `operator` and `target`. Integrators that sign only verified swaps must reject reports carrying this warning. A registry read that fails for another reason fails the run with `RpcTransportError`. The check runs under any `limits`, including `"none"`, and a request without a leverage swap sends no extra read. Also exports the `ZeroExSettlerUnverifiedReason` type.
- Extend the retention check to the 0x intermediaries of every ZeroExLeverageBundlesV1 `lever`, `delever` and `close` swap: AllowanceHolder, the Settler each decoded AllowanceHolder `exec` call targets, and the Settlers the 0x registry approves at the simulation block. A net increase above the dust threshold on any of them fails the report with `BlacklistViolationError`. When a swap's `exec` does not decode or the registry is unreadable, the known intermediaries are still checked and report-level `verification` is omitted.

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.6.0-next.0
  - @morpho-org/blue-sdk@8.5.0-next.2
  - @morpho-org/morpho-ts@4.6.0-next.2

## 9.2.3-next.0

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.5.0-next.0
  - @morpho-org/blue-sdk@8.5.0-next.1
  - @morpho-org/morpho-ts@4.6.0-next.1

## 9.2.2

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
  - @morpho-org/morpho-sdk@10.3.1

## 9.2.1

### Patch Changes

- Accrue BlueBundlesV1 position-health checks through realistic finite action deadlines instead of a fixed two-hour horizon, consistently across entity builders and TransactionPlan preparers. Deadlines more than 365 days beyond the current time or market snapshot are treated as unlimited sentinels and retain the legacy two-hour projection, avoiding interest-accrual overflow for maxUint256-style callers. Borrow, collateral withdrawal, and refinance checks retain the LLTV buffer and never accrue backwards. Repay-only calls do not use the withdrawal-health projection, and debt-free withdrawals skip market-interest projection while retaining collateral-amount validation. Share-repay funding keeps its existing two-hour deadline limit. Long finite deadlines can make health quotes for borrows, collateral withdrawals with debt, and refinances throw `TotalOverflow` on markets near the uint128 limit before any transaction is built; a shorter deadline avoids this overflow.
- Cap Blue collateral pay-ins, including native-ETH quotes, gross of same-token proceeds and refunds when transfer evidence is available, except derived same-token net pay-in quotes. Reject scalar `collateralSupplied` increases above the quote plus tolerance on `blueSupplyCollateral`, `blueSupplyCollateralBorrow`, `midnightSupplyCollateral` and `midnightSupplyCollateralMakeBorrow`, except derived exact or inactive fields. Explicit quotes on inactive legs remain capped. Per-index Midnight `collateralSupplies` remain lower-bound only.

  For native-ETH Blue collateral quotes on registered wrapped-native collateral, measure `assetsPaid` as the larger of the existing net payment and gross owner-originated ETH plus wrapped-native outflows, and check it against the quote plus tolerance, offsetting only matching wrap/unwrap conversion receipts. ETH-only fallbacks retain the gross ETH outflow cap, so refunds cannot hide oversized funding. In those fallbacks, ETH sent to the wrapper is offset only by matching ETH returned on unwrap, after subtracting external wrapped-native credits to the owner (excluding mints and self-transfers) from the eligible unwrap amount.

  For Blue collateral quotes using the combined ETH-plus-wrapped-native payment measurement, helpers that wrap owner ETH and return wrapped native to the owner before pulling it as collateral are unsupported: both the ETH send and the wrapped-native pull count as funding. If a quote already measures the owner's wrapped-native proceeds, payment falls back to ETH-only and the wrapped pull reduces measured net proceeds instead of increasing the native payment cap. Blue SDK flows wrap inside BlueBundlesV1 instead. Midnight native collateral supply retains its net ETH-plus-wrapped-native payment measurement and supports its bundle's routed wrap.

  When a sibling Blue collateral quote measures wrapped native as an ERC-20, exclude matching wrapped-native mints funded by ETH still charged to the native quote's ETH-only fallback from the sibling's gross pulls. Wraps already offset by that fallback cannot count toward this mint credit. Also exclude owner-to-zero wrapped-native burns up to the fallback's matched unwrap offset; unmatched burns and ordinary transfers still count. No such offsets apply without a sibling fallback, and external wrapped-native credits do not count as mints.

- Reject vault deposit and V1-to-V2 migration deadlines more than seven days after the reference time with `InputExceedsMaxError`, including TransactionPlan preparation. A reference time `now` that is not a bigint is rejected with `InvalidBigIntInputError` before the window is computed. Export `VAULT_DEPOSIT_MAX_DEADLINE_SECONDS` from the package root and `/constants` so callers can select a supported expiry. This bounds the forward accrual used for maximum share-price protection; the default two-hour expiry is unchanged.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.2.0

## 9.2.0

### Minor Changes

- Check bundles retention against token state, not only simulated logs. For every ERC-20 token the operations measure, `simulate` now reads each restricted intermediary's (`bundles` contracts and `MidnightBundlesV2`) `balanceOf` before and after the bundle in the same `eth_simulateV1` block, and reports `BlacklistViolationError` when that balance grows above dust even if the reported `Transfer` logs net to zero. Simulations with operations now send these extra in-block reads. A malformed `Transfer` log stays a non-blocking `MALFORMED_TRANSFER_LOG` warning, but no longer hides retention: the balance check runs on state regardless of discarded logs.

  Without `callGasLimit` or `blockOverrides.gasLimit`, the read-only balance and position reads the SDK inserts now carry at most 1,000,000 `gas` each and, together, 15,000,000 or half the pinned block's gas limit, whichever is less (15,000,000 when the node's block response omits `gasLimit`; none, the node default, when the reads would get under 100,000 each: more than 150 reads in a 30M block, more than 15 in HyperEVM's 3M small blocks), so nodes that reserve a large default per call (Monad: 150M) or reject explicit call gas above the block gas limit (reth) keep room for user transactions. Callers that set `callGasLimit` or `blockOverrides.gasLimit` send more calls than before: `callGasLimit` (or Monad's 150M default under a block override) now applies to each retention read too, so on Monad keep calls × per-call gas under the 1.6B simulation cap, or leave both unset. Three cases can still fail the request or a call, never pass a bad bundle: on reth-style nodes, which split the leftover block gas among calls without `gas`, the reads' explicit gas (up to half the block) leaves less for user transactions than before, and the added retention reads shrink each call's share in plans whose reads carry no SDK gas; on geth-style nodes, explicit read gas above the gas left after near-block-filling transactions gets the request rejected. Split such bundles or set `callGasLimit` or `blockOverrides.gasLimit`. A report omits `verification` and fails when a planned retention balance read cannot be used: `SlippageCheckUnavailableError` when it reverts or returns empty data, `InvalidSimulationResponseError` when its data does not decode or its call result is missing.

- Add transaction-bound `SimulationEffect` expectations for exact ERC-20 approvals, Blue and Midnight authorizations, and direct Midnight offer cancellations. Effects require the last event per permission pair or cancellation group to match and block positive sender outflow in their transaction. Empty operations are accepted only with non-empty validated effects. Omitted `txIdx` binds to the last caller transaction; the converter accepts `txIdx` and requires the transaction's `to` as `token` for ERC-20 approvals.

  Successful reports include the frozen checked effects with resolved transaction indices in `verification.limits.effects`.

  Validation diagnostics distinguish missing or non-array operations from empty operations without effects and explain the effects-only form.

  Blue authorization and ERC-20 approval effects require a registered Blue deployment and fail with `UnsupportedChainError` before any RPC on unsupported chains.

  Effects also reject positive bound-transaction native value to another address and fail closed when sender ETH debit traces do not cover the declared value, including alongside operation limits.

  Effects-only requests require an effect for every caller transaction (excluding simulation preparations) and restrict them to the declared control contracts and calls, including Midnight cancellation multicalls with no economic subcalls. Caller requirement transactions need their own indexed effects or must be simulated separately. Calldata inspection restricts execution without inferring permissions. Revocations do not implicitly allow grants, and control-effect conversion retains owner-only account-intent validation.

- Use `supplyCollateralWithNative` to wrap part or all of a Midnight collateral deposit in one transaction without borrowing. This method requires a positive `nativeAmount` and a `deadline`, and credits the sender's position. `supplyCollateral` still deposits ERC-20 collateral directly through Midnight. Simulation verifies indexed collateral credit and total payment for both routes.

  Existing Midnight builders `midnightCancelAndMake`, `midnightTakeLend`, `midnightSupplyCollateralTakeBorrow`, `midnightRepayWithdrawCollateral`, and `midnightTakeRepayWithdrawCollateral` now reject non-bigint `nativeAmount` with `InvalidMidnightNativeAmountTypeError`. To disable native funding in those builders, pass `0n` or omit the field.

  The standalone native builder and entity also reject non-bigint collateral amounts with `InvalidBigIntInputError`, identifying the field as `assets` or `collateralAssets`, respectively. The entity also rejects non-bigint `reservedCollateralAssets` with the same error before computing the allowance threshold.

- Pin code and metadata reads to the same canonical block hash as the simulation, including with older viem versions, without falling back to the block number on RPC rejection.

  Metadata and approval-token reads that fail with a data-less JSON-RPC `-32603` error now report `RPC_TRANSPORT_ERROR` instead of `SLIPPAGE_CHECK_UNAVAILABLE` or `APPROVAL_CHECK_UNAVAILABLE` when there is no explicit execution-revert signal.

- Report undeclared Morpho position decreases as non-blocking `UNEXPECTED_POSITION_CHANGE` warnings in `report.warnings`. Other simulation failures remain blocking.
- Support `midnightWithdrawCollateral` in `toSimulationLimits` by deriving a one-entry `midnightWithdrawCollateralBatch` limit with the same receiver and tolerance checks. Reject delegated withdrawals with `LimitAccountMismatchError` because batch verification measures the transaction sender.

### Patch Changes

- Include only the sender's net wrapped-native debit in native-ETH Blue collateral quotes when the market collateral is the chain's registered wrapped-native token: `assetsPaid = max(0, net ETH sent + max(0, wrappedBefore - wrappedAfter))`, where net ETH sent subtracts ETH the sender receives back. Wrapped credits never reduce the ETH payment. Separate wrapped-token debits now count against `assetsPaid`, while wrapping and supplying the quoted ETH is not double-counted. Other collateral tokens and non-native-sentinel quotes are unchanged.

  When another operation already checks the same sender wrapped-native balance, keep that operation's funding bound instead of adding an overlapping balance measurement to the native quote. Existing native-wallet overlap restrictions remain unchanged.

  If any operation's proceeds measure that same wrapped-native wallet balance, including another native collateral quote, keep payment ETH-only so borrow proceeds cannot offset ETH funding. Extra wrapped-native debits reduce the measured proceeds and are checked against their minimum. Native collateral quotes' combined payment reads do not remove one another's coverage. This exception does not apply to a different token or receiver, and typed same-token net measurements remain unchanged.

- Start the calldata-target contract-code check and quoted-asset resolution together at the pinned block, removing one serial RPC round trip before `eth_simulateV1`. Both checks must still succeed before planning or simulation; when both fail, the contract-code error is reported. Simulation sends no `eth_chainId` probe.
- Select `eth_simulateV1` state using the pinned block hash with `requireCanonical: true` (EIP-1898), including same-height Anvil responses and Stable simulations without parent-hash checks. This requests rejection of retained non-canonical blocks. Selector rejection fails closed as a typed RPC error without a number-selector fallback. Caller-supplied block fields are bound by one hash lookup before code or asset reads; mismatches and missing blocks fail closed. SDK-resolved pins keep their request count. Probes on 2026-11-19 accepted the flag on all 22 live dev-eRPC chains serving the method and local Anvil, but enforcement against a retained non-canonical block was not demonstrated; seven chains without `eth_simulateV1` remain unverified.
- Strengthen internal simulation request types to preserve validated sender and quote invariants without repeating input checks. Public simulation inputs and validation behavior are unchanged.
- Stop reporting `WRAPPED_NATIVE_DEDUP_MISS` for native wraps and unwraps on Arbitrum, Plume and Robinhood, whose wrapped-native tokens emit only a zero-address `Transfer` and no `Deposit`/`Withdrawal`. These transfers are kept as the wrapped-native mint/burn, as before.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.1.0

## 9.1.1-next.0

### Patch Changes

- Retarget the prerelease-only Vault V2 Midnight adapter integration from vault-v2 `e7821fd` to `de2b5116eba5c03fb8e8ecfa9708569bc25c5ce1`. This updates the new Midnight surface before its first stable release; existing stable Blue adapter APIs are unchanged.

  `VaultV2MidnightAdapter.familyCapId` and `VaultV2MidnightAdapterUtils.familyCapId` now require `enterGate` alongside `collateralParams`, `rcfThreshold`, and `liquidatorGate`. They use the `"collateralParams/rcfThreshold/liquidatorGate/enterGate"` domain and include `enterGate` in the encoded tuple. Markets with different enter gates no longer share family caps. Recompute stored family-cap IDs; the previous `"family"` IDs target the old contracts, even for ungated markets.

  The canonical `midnightAdapterAbi` and its re-exported facades now reflect the pinned contract. Replace `setMinNetBuyRate`, `setMaxNetSellRate`, and `setShortfallAllowance` with their increase/decrease variants. Rate arguments remain absolute targets; shortfall allowance arguments are deltas. Submit and execute `decreaseMinNetBuyRate`, `increaseMaxNetSellRate`, and `increaseShortfallAllowance` through the adapter timelock, even when its delay is zero. Their counterparts are immediate curator calls. Updated events and rate-bound errors are included.

  The Base registry now points to the vault-v2 `bbeda7b` deployment of the Midnight adapter factory and its rate and price ratifiers, with their deployment blocks. The Base Midnight address is unchanged. Adapters created by the previous factory are not recognized by the new factory. Fork fixtures install the new factory at its registry address because their pinned block predates the deployment; deterministic fixture adapter addresses change. Upgrade the maintained packages together when using the new Midnight surface.

- Updated dependencies
  - @morpho-org/morpho-sdk@10.1.0-next.0
  - @morpho-org/blue-sdk@8.5.0-next.0
  - @morpho-org/morpho-ts@4.6.0-next.0

## 9.1.0

### Minor Changes

- Reject fetched Midnight market metadata whose derived ID differs from the requested market, preventing slippage and approval checks from using another market's tokens.

  For Midnight collateral supplies with explicit `assetPaid`, an all-zero fetched market now reports `APPROVAL_CHECK_UNAVAILABLE` instead of `VALIDATION_ERROR`.

- Replace SDK logging with structured simulation warnings. Deprecate `options.logger` and the exported `SimulationLogger` type without removing them: the option is accepted but ignored, and no logger method is invoked. Keep both through at least one coexistence minor before removal in a future major.

  Both report variants always include `warnings: readonly SimulationWarning[]`: frozen plain data discriminated by `code`, with severity `"warn"` and chain-specific context. Undeclared sender outflows never enter `failures`; warnings are non-blocking. `simulate` now returns `ok: true` when these are the only findings. Other diagnostics cover skipped retention, swept intermediary balances, malformed transfer logs and wrapped-native event mismatches. All other failures remain blocking, and verified paired emitters retain their chain-scoped exception.

  Read `report.verification.retention` for `"checked"` or `"skipped-unsupported-chain"`. It is present on successes and failures that reached retention with complete user-transaction logs and no discarded transfer records, and omitted for any `MALFORMED_TRANSFER_LOG` warning, when user logs are missing (unlike explicit empty `logs: []`), on early failures, reverts or unusable transfer evidence. Warnings and blocking findings from remaining evidence are preserved. Skips also produce `RETENTION_CHECK_SKIPPED` warnings.

  Transfer-signature logs must have three topics, except that four-topic ERC-721 events with empty data (`"0x"`) remain silently ignored as out of scope. Other topic counts, including four-topic events with non-empty data, produce `MALFORMED_TRANSFER_LOG` and omit report-level `verification`.

  Migration: stop relying on `logger` (deprecated and ignored) and handle diagnostics in your own application. Existing callers may keep the option during migration. Signing callers must update an `ok`-only gate, for example:

  ```ts
  const report = await simulate(client, params);
  if (!report.ok) throw new Error("Simulation failed");
  if (report.warnings.length > 0)
    throw new Error("Simulation warnings require review");
  if (report.verification?.retention !== "checked")
    throw new Error("Retention was not checked");
  return report.result.simulationTxs;
  ```

  See the [structured warnings migration guide](https://github.com/morpho-org/sdks/blob/main/docs/migrations/evm-simulation-structured-warnings.md).

### Patch Changes

- Ignore all transfers from verified paired emitters when their primary token is spendable on the same chain: legacy EURe's EURe v2 emitter on Ethereum, wstHYPE's stHYPE emitter on HyperEVM, and USDC's native mirror on Arc mainnet. No primary transfer evidence or transaction, participant, amount or event-count matching is required. Preserve primary-token checks and all transfer evidence in reports; other undeclared outflows still fail.
- Updated dependencies
  - @morpho-org/morpho-sdk@10.0.2

## 9.0.0

### Major Changes

- `simulate` now returns a report instead of throwing SDK failures: `{ ok: true, result }` or `{ ok: false, failures }`, typed `SimulationReport` for quote-only params and `SimulationInputReport` for typed-input params (`SimulationFailure` is the shared failure branch). `failures` lists every SDK failure of the run, flat, in check order. A transaction revert is terminal: the failures are the assertion failures evaluated before it, then the revert. A pre-execution failure (invalid request, unsupported chain, RPC failure) is reported alone. With approval limits (any `limits` other than `"none"`), missing transaction logs are reported as `ApprovalCheckUnavailableError` and the slippage checks, which would read incomplete transfers, are skipped; if that transaction also declares `assertLogs`, the report also holds an `InvalidSimulationResponseError` for the log checks that could not run. With `limits: "none"` the approval check does not run, so missing logs are reported only by `assertLogs` or the final-mode signed-authorization use check, and a run with neither can return `ok: true`. An operation whose quote cannot be derived still reports its `position` bound violations. `simulate` rejects only with `UnexpectedSimulationError`, for failures the SDK did not classify. `toSimulationLimits` still throws.

  Migrate `try { const result = await simulate(...) } catch (err) { ... }` to `const report = await simulate(...); if (!report.ok) { ... }`, then read `report.result`. Map each failure with `toSimulationErrorResponse`, which is unchanged and handles one failure. This change keeps the error classes, codes, messages and JSON response; later 9.0.0 entries list the classes and messages that change. A bare `await simulate(...)` that relied on a throw to stop still compiles but now continues after a failed run: find each one and branch on `ok`.

  `findings`, added in 8.8.0, is removed: read `report.failures` instead, which lists every failure in check order, so the error 8.8.0 threw is not necessarily first.

- `simulate(client, params, options?)` takes a viem client you own, with `chain` set, instead of `SimulationConfig`; the simulated chain is `client.chain.id`. Migrating from 8.9.0, pass each `config.chains` entry's `{ client }` as the first argument; for a `simulateV1Url` entry, create a viem client with `chain` set and `http(url)`. The SDK's own client dropped `content-type` from non-2xx replies and yours keeps it, so a non-JSON error body labeled `application/json` is now reported as `InvalidSimulationResponseError` instead of `RpcTransportError`, unless your transport's `fetchFn` drops `content-type` on non-2xx replies. `params.chainId`, `SimulationConfig`, `ChainSimulationConfig`, `ChainSimulationClientConfig`, `ChainSimulationConfigEntry`, `simulateV1Url` and `InvalidChainIdError` are removed. `options` holds `logger`, `timeoutMs`, `blockOverrides`, `callGasLimit` and `parentHashCheck`; `timeoutMs` keeps its whole-simulation deadline (default 5000 ms), which does not abort a request already sent, so set the transport's `timeout` to at most this value. The SDK no longer probes `eth_chainId`; a node rejecting the chain ID reports `RpcTransportError`. `UnsupportedChainError` is now reported only when Morpho's address registry lacks an address the simulation needs, and its message changed (its code did not). Retries and endpoints are your transport's: a single-endpoint `http()` with `retryCount: 0` is recommended, and a `fallback()` or retrying transport is accepted but not enforced against. `simulate` runs every request on its own copy of your client with CCIP-Read off, so `OffchainLookup` reverts cannot trigger URL fetches whatever your client's `ccipRead` setting; your client is not changed, and a client without `ccipRead: false` is no longer rejected.

  `simulate` rejects an unknown `options` key, such as 8.x's `chainId`, with a `SimulationValidationError` before any RPC call, so stale 8.x settings fail instead of being ignored.

- Add a required `severity` (`"fatal"`, `"error"` or `"warn"`, exported as `SimulationErrorSeverity`) to every simulation error and to the failed simulation report. Safety errors are `"fatal"`, execution errors `"warn"` (except `UnusedAuthorizationError`, `"error"`), and invalid-request and infrastructure errors `"error"`. A failed report's `severity` is the highest of its failures' (`fatal` > `error` > `warn`), so `logger[report.severity](...)` logs a run with one call. Severity is for logging only: every failure blocks the bundle, and the JSON error response does not include it. `isSimulationPackageError` now rejects structural objects without a known `severity`, so `toSimulationErrorResponse` maps such an error, for example one from an 8.x copy of the package, to the generic `UNEXPECTED_SIMULATION_ERROR` response instead of keeping its `code` and `message`.

  `SimulationPackageError` defaults `severity` to `"error"`, so an existing direct subclass outside the four groups still compiles and inherits `"error"`.

- Rename the error group `SimulationRejectedError`, added in 8.8.0, to `SimulationExecutionError`, with no alias. The same concrete classes extend it, and their codes, messages and severities are unchanged. Replace `instanceof SimulationRejectedError` with `instanceof SimulationExecutionError` and update imports.

### Minor Changes

- Reject undeclared sender token outflows when operation limits are supplied, including transfers returned later and full balance sweeps. Add the fatal `UnexpectedTokenTransferError` with code `UNEXPECTED_TOKEN_TRANSFER`. Spendable tokens come from declared operation subjects and their resolved tokens, not explicit approvals or unrelated quote-token overrides. This includes Midnight Blue parking's declared `loanToken` and the existing first-market collateral `assetPaid` fallback when no validated market struct is supplied. `limits: "none"` retains its existing behavior for funded bundles and does not protect sender balances.

### Patch Changes

- Add Alpen mainnet (chain 29032) metadata and Morpho Blue, Vault V2, adapter factory, allocator, oracle factory, pre-liquidation and standalone bundle deployments with their creation blocks. Pin an Alpen fork block for registry-driven tests. Midnight, a Vault V1 factory, wrapped-native tokens and Permit2 are not registered on Alpen.

  Patch maintained direct runtime dependents of morpho-ts so their latest releases resolve the new registry entry. Raise blue-sdk's morpho-ts peer floor to 4.5.0 so re-exported registry reads also resolve Alpen.

- Reject withdrawals and repayments that burn more shares than the market holds instead of returning negative share totals.

  Withdrawals above the market's total supply, including through `AccrualPosition.withdraw`, now throw `NegativeValueError` instead of `BlueErrors.InsufficientLiquidity`. Position withdrawals and repayments that burn more than the market's total shares now throw `NegativeValueError` instead of `BlueErrors.InsufficientPosition`.

- Reject supplies and borrows that would push market asset or share totals past uint128 with `BlueErrors.TotalOverflow`, matching Morpho's onchain limits. Reduce the operation amount when this error occurs.
- `toSimulationLimits` rejects a `midnightCancelOffers` action, the direct Midnight cancellation `morpho-sdk` now builds, with `UnsupportedLimitActionError`, as it does for a cancel-only bundle: a cancellation moves no value, so pass `limits: "none"` to simulate it.
- Clarify control flow with explicit blocks and remove non-null assertions without changing public behavior.
- Add `prepareVaultV1Redeem` for serializable exact-share redemption plans with required `shareToken: Token`, direct unlimited share approvals or ERC-2612 permits selected by `supportSignature`, without Permit2. No accrual snapshot is required, and the stored vault remains the token address. Omit the ineffective `deployless` option. Reuse the existing VaultBundlesV1 redemption encoder and preserve the lazy handle API. Expose the missing dependency `kind` on `IncompleteTransactionPlanError`.

  New plans use stored format 2.
  V1 and V2 redemptions share preparation and validation. They and ordinary withdrawals share
  concurrent authorization reads, with chain validation before allowance/nonce reads.
  The shared share-spending helper takes `shareToken: Token`. Stable entity flows are unchanged.

- Split large internal simulation functions into smaller helpers without changing simulation results or the public API.
- Reject interest accrual that would push market asset or supply share totals past uint128 with `BlueErrors.TotalOverflow`, matching Morpho's onchain limits. Accrual at or before the market snapshot remains unchanged.
- Add `prepareVaultV2ForceWithdraw` to prepare serializable forced-exit transaction plans with direct unlimited vault-share approvals or ERC-2612 permits, without Permit2. Preserve VaultExitBundlesV1 routing and snapshot-derived share-price protection.

  The preparer and stored inputs use penalty-inclusive `assets`. Optional `slippageTolerance`
  derives the stored `minSharePriceE27` bound through shared pure helpers, using the entity's default when omitted.
  Share approval inputs use `shares`. New plans use stored format 2.
  Pass the caller-fetched `vault: AccrualVaultV2` snapshot once; the stored vault remains its address.
  The preparer has no `deployless` option because its requirement reads do not use deployless calls.

- Updated dependencies
  - @morpho-org/morpho-ts@4.5.0
  - @morpho-org/blue-sdk@8.4.0
  - @morpho-org/morpho-sdk@10.0.0

## 9.0.0-next.1

### Major Changes

- `simulate` now returns a report instead of throwing SDK failures: `{ ok: true, result }` or `{ ok: false, failures }`, typed `SimulationReport` for quote-only params and `SimulationInputReport` for typed-input params (`SimulationFailure` is the shared failure branch). `failures` lists every SDK failure of the run, flat, in check order. A transaction revert is terminal: the failures are the assertion failures evaluated before it, then the revert. A pre-execution failure (invalid request, unsupported chain, RPC failure) is reported alone. With approval limits (any `limits` other than `"none"`), missing transaction logs are reported as `ApprovalCheckUnavailableError` and the slippage checks, which would read incomplete transfers, are skipped; if that transaction also declares `assertLogs`, the report also holds an `InvalidSimulationResponseError` for the log checks that could not run. With `limits: "none"` the approval check does not run, so missing logs are reported only by `assertLogs` or the final-mode signed-authorization use check, and a run with neither can return `ok: true`. An operation whose quote cannot be derived still reports its `position` bound violations. `simulate` rejects only with `UnexpectedSimulationError`, for failures the SDK did not classify. `toSimulationLimits` still throws.

  Migrate `try { const result = await simulate(...) } catch (err) { ... }` to `const report = await simulate(...); if (!report.ok) { ... }`, then read `report.result`. Map each failure with `toSimulationErrorResponse`, which is unchanged and handles one failure. This change keeps the error classes, codes, messages and JSON response; later 9.0.0 entries list the classes and messages that change. A bare `await simulate(...)` that relied on a throw to stop still compiles but now continues after a failed run: find each one and branch on `ok`.

  `findings`, added in 8.8.0, is removed: read `report.failures` instead, which lists every failure in check order, so the error 8.8.0 threw is not necessarily first.

- `simulate(client, params, options?)` takes a viem client you own, with `chain` set, instead of `SimulationConfig`; the simulated chain is `client.chain.id`. Migrating from 8.9.0, pass each `config.chains` entry's `{ client }` as the first argument; for a `simulateV1Url` entry, create a viem client with `chain` set and `http(url)`. The SDK's own client dropped `content-type` from non-2xx replies and yours keeps it, so a non-JSON error body labeled `application/json` is now reported as `InvalidSimulationResponseError` instead of `RpcTransportError`, unless your transport's `fetchFn` drops `content-type` on non-2xx replies. `params.chainId`, `SimulationConfig`, `ChainSimulationConfig`, `ChainSimulationClientConfig`, `ChainSimulationConfigEntry`, `simulateV1Url` and `InvalidChainIdError` are removed. `options` holds `logger`, `timeoutMs`, `blockOverrides`, `callGasLimit` and `parentHashCheck`; `timeoutMs` keeps its whole-simulation deadline (default 5000 ms), which does not abort a request already sent, so set the transport's `timeout` to at most this value. The SDK no longer probes `eth_chainId`; a node rejecting the chain ID reports `RpcTransportError`. `UnsupportedChainError` is now reported only when Morpho's address registry lacks an address the simulation needs, and its message changed (its code did not). Retries and endpoints are your transport's: a single-endpoint `http()` with `retryCount: 0` is recommended, and a `fallback()` or retrying transport is accepted but not enforced against. `simulate` runs every request on its own copy of your client with CCIP-Read off, so `OffchainLookup` reverts cannot trigger URL fetches whatever your client's `ccipRead` setting; your client is not changed, and a client without `ccipRead: false` is no longer rejected.

  `simulate` rejects an unknown `options` key, such as 8.x's `chainId`, with a `SimulationValidationError` before any RPC call, so stale 8.x settings fail instead of being ignored.

- Add a required `severity` (`"fatal"`, `"error"` or `"warn"`, exported as `SimulationErrorSeverity`) to every simulation error and to the failed simulation report. Safety errors are `"fatal"`, execution errors `"warn"` (except `UnusedAuthorizationError`, `"error"`), and invalid-request and infrastructure errors `"error"`. A failed report's `severity` is the highest of its failures' (`fatal` > `error` > `warn`), so `logger[report.severity](...)` logs a run with one call. Severity is for logging only: every failure blocks the bundle, and the JSON error response does not include it. `isSimulationPackageError` now rejects structural objects without a known `severity`, so `toSimulationErrorResponse` maps such an error, for example one from an 8.x copy of the package, to the generic `UNEXPECTED_SIMULATION_ERROR` response instead of keeping its `code` and `message`.

  `SimulationPackageError` defaults `severity` to `"error"`, so an existing direct subclass outside the four groups still compiles and inherits `"error"`.

- Rename the error group `SimulationRejectedError`, added in 8.8.0, to `SimulationExecutionError`, with no alias. The same concrete classes extend it, and their codes, messages and severities are unchanged. Replace `instanceof SimulationRejectedError` with `instanceof SimulationExecutionError` and update imports.

### Patch Changes

- `toSimulationLimits` rejects a `midnightCancelOffers` action, the direct Midnight cancellation `morpho-sdk` now builds, with `UnsupportedLimitActionError`, as it does for a cancel-only bundle: a cancellation moves no value, so pass `limits: "none"` to simulate it.
- Updated dependencies
  - @morpho-org/blue-sdk@8.4.0-next.2

## 8.9.1-next.0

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
  - @morpho-org/morpho-sdk@10.0.0-next.0
  - @morpho-org/morpho-ts@4.5.0-next.1
  - @morpho-org/blue-sdk@8.4.0-next.1

## 8.9.0

### Minor Changes

- Add consumer-owned viem clients and deprecate `simulateV1Url`, which remains supported until the next major. Migrate each chain entry from `{ simulateV1Url: url }` to `{ client: createPublicClient({ ccipRead: false, transport: http(url, { retryCount: 0, timeout: 5000 }) }) }`. Supplying both keys, fallback transports, enabled or unspecified CCIP-Read, nonzero or missing transport retry counts, and mismatched configured client chains are rejected before RPC.

  The deprecated `ChainSimulationConfig` remains an extensible interface with a required string `simulateV1Url`. Use `ChainSimulationClientConfig` for the client form; `SimulationConfig.chains` accepts the `ChainSimulationConfigEntry` union of both interfaces.

  The SDK retains the whole-pipeline `timeoutMs` deadline. It does not abort in-flight consumer transport requests; set the transport timeout at or below `timeoutMs`. For identical HTTP error classification on malformed JSON-typed non-2xx responses, use the recommended `fetchFn` in the README's Client configuration section. The deprecated URL path retains its signal-bound transport and status-preserving `fetchFn`.

### Patch Changes

- Disable CCIP-Read on the internal simulation client so OffchainLookup reverts cannot trigger arbitrary URL fetches. Require viem >=2.9.2 (within v2), the first version that supports the client-level `ccipRead: false` setting; earlier versions ignore it.
- Updated dependencies
  - @morpho-org/morpho-sdk@9.9.0

## 8.8.1-next.1

### Patch Changes

- Disable CCIP-Read on the internal simulation client so OffchainLookup reverts cannot trigger arbitrary URL fetches. Require viem >=2.9.2 (within v2), the first version that supports the client-level `ccipRead: false` setting; earlier versions ignore it.
- Updated dependencies
  - @morpho-org/morpho-sdk@9.9.0-next.1

## 8.8.1-next.0

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@9.9.0-next.0
  - @morpho-org/morpho-ts@4.5.0-next.0
  - @morpho-org/blue-sdk@8.4.0-next.0

## 8.8.0

### Minor Changes

- Export four abstract error group classes: `SimulationSafetyError`, `SimulationRejectedError`, `SimulationInvalidRequestError` and `SimulationInfrastructureError`. Every concrete simulation error extends one group so integrators can handle failures with `instanceof`, while messages, codes and concrete class names remain unchanged. All groups reject; they are not a severity scale.

  Add a readonly `findings` list for other failure instances from the same simulation. It is optional on the type in 8.x for legacy structural objects, always set to a frozen empty array on package instances until collection lands, and becomes required in 9.0.0. The structural error guard narrows to `SimulationPackageError`, accepts objects with or without findings, and validates findings arrays and their entries; read `error.findings ?? []` after the guard. The JSON error response is unchanged.

- Export the installed package version as a browser-safe `version` constant from the package root.

  If you `export *` from more than one Morpho package, their `version` exports conflict. Pick one with an explicit `export { version } from "@morpho-org/evm-simulation"`, which takes precedence over the wildcards, and alias any others, for example `export { version as evmSimulationVersion } from "@morpho-org/evm-simulation"`.

- `ConsumerLimitViolationError` now names what failed as fields, so integrators no longer parse its message: `operationIndex`, `operationType`, `field`, `check`, `expected` and `observed`, plus `tolerance` or `bound` when the check applies one. When a quote or bound has several entries, `entry` (`ConsumerLimitEntry`) names the one that failed: `{ marketId }` for `positions` and `deallocations`, `{ collateralIndex }` for `collateralSupplies`, `collateralWithdrawals` and `position.maxCollateral`, `{ token, account }` for `walletBalance`; it is undefined for single-value sides. `check` is one of the exported `CONSUMER_LIMIT_CHECKS`. The fields are optional in the type for 8.x, and `simulate` always sets them. Messages are unchanged.
- Expose `reason` and `field` on `SlippageCheckUnavailableError`, with `operationIndex` and `operationType` for operation-scoped failures. Use the exported `SLIPPAGE_CHECK_UNAVAILABLE_REASONS` to distinguish missing evidence without parsing messages. The seven reasons describe unavailable evidence. Caller-input conflicts and combined flows that cannot be measured separately now throw `SimulationValidationError` with operation-scoped `fieldErrors` instead. Approval-token resolution also uses `SimulationValidationError` for zero vault subjects or Blue parking loan tokens, absent Midnight collateral indices, and missing `assetPaid` on first-market collateral supplies. The fields remain optional for 8.x constructor compatibility; SDK failures populate them without changing existing messages.

  Missing-wNative diagnostics identify `assetsPaid` for native-funded Midnight repay-withdraw operations and `collateralWithdrawals` for batch withdrawals. Public helper and overload documentation distinguishes invalid caller requests from unavailable chain evidence.

  Caller-mistake validation also runs for complete quotes without asset overrides, before quote metadata failures can hide it. Transport failures, unknown reverts and unusable market metadata remain unavailable-evidence errors.

### Patch Changes

- Check simulated call outcomes (preparation reverts, transaction assertions and reverts, and state reads) in a separate step after parsing the `eth_simulateV1` response. Errors, their order and results are unchanged.
- Restructure post-execution simulation checks internally. The errors surfaced to callers, their order, and their messages are unchanged.
- Restructure slippage checks internally while preserving the errors, messages, and order reported by `simulate`.
- Updated dependencies
  - @morpho-org/morpho-sdk@9.8.0
  - @morpho-org/blue-sdk@8.3.0
  - @morpho-org/morpho-ts@4.4.0

## 8.7.1

### Patch Changes

- Register the Arbitrum (chain 42161) Midnight deployments from morpho-org/deployments
  address-book.json at commit 69e72fe: `midnight`, `midnightBundlesV2`,
  `midnightBlueBuyCallbackFactory`, `midnightMempool`, `ecrecoverAuthorizer`,
  `priceRatifierV1`, and `rateRatifierV1`, each with its deployment block in the
  registry. Addresses and deployment blocks were verified on-chain.
- Add experimental, static, serializable `TransactionPlan` preparation for Vault V2 deposits and withdrawals alongside the existing entity handles. The public TransactionPlan APIs, types and dedicated errors ship with `@experimental` tags during beta; breaking changes may ship in minor releases. Existing entity flows remain the recommended stable path during the shadow-mode rollout. Preparers take a plain viem client and a caller-fetched `vaultData` snapshot, resolve their remaining reads, and return self-contained actions and permit requests. The SDK never signs. `supportSignature` defaults to false; insufficient allowance requires a direct approval or, when enabled and supported, an ERC-2612 permit. TransactionPlan has no Permit2 route; entity flows retain their behavior and Permit2 support.

  `applySignatures(plan, signatures)` synchronously verifies every supplied signature before attaching it, with no client or RPC. It validates all requests against their referencing actions, rejects unknown and duplicate input IDs with `TransactionPlanSignatureMismatchError` (`field: "reference"` or `"duplicate"`), and uses the bundle builders' `normalizeBundlesSignature` parser. Compact 64-byte and serialized 65-byte ECDSA signatures are accepted and stored in serialized form; unsupported encodings throw `BundlesPermitMismatchError`. Local secp256k1 recovery verifies the EIP-712 typed-data hash and owner; high-s signatures, recovery failures and wrong signers throw `InvalidSignatureError`. The EIP-712 domain binds the signature to the action chain. Empty input validates requests and returns the original plan; omitted IDs retain their signatures. The direct `@noble/curves` dependency enables synchronous recovery and reuses viem's version. Contract wallets should use `supportSignature: false` for direct approvals because deployed bundles consume ECDSA `v/r/s`, not arbitrary ERC-1271 or ERC-6492 signatures.

  Only deposit parameters accept `slippageTolerance`, which controls the on-chain maximum share price. Withdrawal plans use `DEFAULT_SLIPPAGE_TOLERANCE` internally for their share-allowance quote and expose no slippage input, since withdrawal calldata enforces no share-price or maximum-shares bound. Insufficient share allowance results in unlimited (`maxUint256`) direct approvals or ERC-2612 share permits. Stored version-1 finite share permits covering the required minimum remain buildable without changing their signed value. Deposit asset permits sign the exact pull amount.

  Pending signature selection and signature attachment reject a permit deadline that differs from any referencing action's deadline before signing, with `TransactionPlanSignatureMismatchError` (`field: "args.deadline"`). Parsing applies the same check and reports `InvalidTransactionPlanError` at the request's `args.deadline` path. Builders retain their `BundlesPermitMismatchError` (`field: "deadline"`) check for this mismatch.

  Plan-interpreting helpers reject unsupported versions with `UnsupportedTransactionPlanVersionError` and unknown action types with `UnsupportedTransactionPlanActionError` before inspecting requests or signature updates, including empty inputs and prototype-property action names. Builders run action-layer validators, including registered approval-spender, amount, share-price, deadline and referral-fee checks. `buildTransaction(plan, step)` and `buildTransactions(plan)` return frozen SDK transactions (`{ to, data, value, action }`), without step IDs or kinds, and append optional `calldataOrigin` bytes.

  `parseTransactionPlan` revives bigints and validates supported versions/actions, field shapes and uint256 ranges, unique IDs, references, action chain/account agreement and permit/action consistency, including already-signed requests. Extra keys remain allowed. Malformed JSON, fields or consistency violations throw the exported `InvalidTransactionPlanError`, exposing the first failure's JSON `path` and `reason`; unsupported versions and action types keep their existing typed errors. Serialization remains unchecked. Parsing is pure: expiry, live state, signature ownership and action-layer business constraints are not checked. It does not prove authenticity or intent; tampered-but-well-formed, internally consistent plans pass, so stored plans must still be protected. Builders do not reverify restored signatures. Missing signatures throw `IncompleteTransactionPlanError`; request consistency mismatches throw `TransactionPlanSignatureMismatchError`, while builders retain the separate permit/action deadline check described above. Preparation rejects malformed inputs before RPC reads, including zero accounts, invalid calldata origins and unsafe integer expiry or fee values. Update maintained direct runtime dependents to resolve the new SDK version; the deprecated liquidity SDK retains its v5 peer range.

- Updated dependencies
  - @morpho-org/morpho-ts@4.3.1
  - @morpho-org/blue-sdk@8.2.3
  - @morpho-org/morpho-sdk@9.7.0

## 8.7.0

### Minor Changes

- Support `midnightSupplyCollateralBatch` and `midnightWithdrawCollateralBatch` with per-collateral measurements, per-token supply approval limits, and receiver token balance checks.

### Patch Changes

- Correct withdrawable collateral rounding to return the maximum amount that preserves position health under Morpho's onchain check, preventing withdrawals that would revert because too little collateral remains.
- Include projected lost assets in newly constructed MetaMorpho v1.1 accrual vault totals, so asset and share conversions account for losses before interest accrual is requested. Preserve loss accounting during subsequent accrual without counting losses twice.

  For freshly constructed v1.1 vaults with losses, allocation proportions and APY now use the loss-inclusive total, as accrued vaults already did. Allocation proportions can sum to less than 100%, and the weighted yield rate reflects the ratio of real assets to total assets. Exact onchain parity requires underlying markets accrued to the current timestamp; share conversions also require pending vault fees to be accrued.

- Updated dependencies
  - @morpho-org/blue-sdk@8.2.2
  - @morpho-org/morpho-sdk@9.6.0
  - @morpho-org/morpho-ts@4.3.0

## 8.6.1

### Patch Changes

- Count vault shares minted to the measured account during the bundle (vault fee accrual) toward typed-input limits' observed `sharesBurned`. Reject outgoing vault-share transfers to other nonzero accounts, so neither an exact burn with an extra transfer nor a smaller burn supplemented by a transfer can pass. Quote-only limits keep the net balance change.
- Updated dependencies
  - @morpho-org/morpho-sdk@9.5.1

## 8.6.1-next.0

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@9.6.0-next.0
  - @morpho-org/morpho-ts@4.3.0-next.0
  - @morpho-org/blue-sdk@8.3.0-next.0

## 8.6.0

### Minor Changes

- Support `blueWithdrawBuyCallback` in `toSimulationLimits` using Blue withdrawal verification. Pass the intended callback as `onBehalf` and `expected.assetsReceived` to check the callback's supply-share burn and the owner's wallet proceeds separately.

### Patch Changes

- Updated dependencies
  - @morpho-org/blue-sdk@8.2.1
  - @morpho-org/morpho-sdk@9.5.0

## 8.5.1

### Patch Changes

- Allow market loan-token approval events from the sender to BlueBundlesV1 during collateral withdrawals, including zero-amount repayment pulls. Resolve the loan token at the pinned block and continue rejecting unrelated tokens and spenders.

## 8.5.0

### Minor Changes

- Accept caller-provided `stateOverrides` on `simulate()` and forward them to `eth_simulateV1`. Overrides use JSON-RPC account maps for code, balance, nonce and storage; consumers validate their contents, which the SDK forwards without runtime validation or normalization. Calldata-target checks honor explicit code overrides. Targets with EIP-7702 delegation also require code at their delegate: existing onchain delegations trigger an additional pinned `eth_getCode` read and reject code-less delegates with `SimulationValidationError`, even without overrides.

### Patch Changes

- Round constant wrapped-token exact-amount-out conversions up so callers receive at least their requested token amount.
- Match liquidation-price calculations to Morpho Blue's two-step health-check rounding so returned thresholds remain exact at integer boundaries.
- Keep caller-provided market inputs unchanged when calculating liquidation, withdrawable collateral, and loan-to-value values. These helpers now accept frozen inputs without throwing when normalizing numeric strings.
- Account for debt-share rounding when calculating the maximum assets that can be borrowed while keeping a Morpho Blue position healthy.
- Realize Vault V2 adapter losses during zero-elapsed accrual, matching the onchain `accrueInterestView` behavior.
- Borrows through BlueBundlesV1 no longer fail simulation when the collateral token re-emits an Approval on a zero-amount transferFrom.
- Mark blue-sdk and morpho-ts modules as side-effect-free so bundlers can omit unused modules while preserving initialization of imported utilities and registries.
- Updated dependencies
  - @morpho-org/blue-sdk@8.2.0
  - @morpho-org/morpho-sdk@9.4.0
  - @morpho-org/morpho-ts@4.2.0

## 8.4.1-next.0

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@9.3.0-next.0
  - @morpho-org/morpho-ts@4.2.0-next.1
  - @morpho-org/blue-sdk@8.2.0-next.0

## 8.4.0

### Minor Changes

- Add the `midnightSupplyCollateralMakeBorrow` operation limit. Ratifier grants
  (`priceRatifierV1`, `rateRatifierV1`) are now allowed only for it and
  `midnightSupplyBlueMakeLend`, so plain `midnightSupplyCollateral` limits reject
  them with `UnexpectedMidnightAuthorizationError`. `toSimulationLimits` emits
  the new type for maker bundles that publish a borrow offer; hand-written limits
  for that flow must switch to it.

  A supplied `account` on `midnightSupplyCollateralMakeBorrow` must equal the
  bundle sender.

- Reject sender-granted approvals and pending authorizations outside the derived and explicit allowlist.

  - New optional `limits.approvals` field (`ApprovalLimit[]`) allows extra sender approvals.
  - `simulate()` can throw `UnexpectedTokenApprovalError` (`UNEXPECTED_TOKEN_APPROVAL`), `UnexpectedMorphoAuthorizationError` (`UNEXPECTED_MORPHO_AUTHORIZATION`) and `ApprovalCheckUnavailableError` (`APPROVAL_CHECK_UNAVAILABLE`).
  - `limits: "none"` skips the check.

- Check sender-granted Midnight `setIsAuthorized` grants against `limits.approvals` in `evm-simulation`, throwing `UnexpectedMidnightAuthorizationError` for grants outside the derived and explicit allowlist. Add `midnightEventsAbi` to `midnight-sdk` and the `morpho-sdk/abis` facade.
- Support EcrecoverAuthorizer authorization signatures in EVM simulation.
- Accept authorization descriptors in final mode and require matching user-call Approval events for ERC-2612 permits and IncrementNonce events for Blue signatures. Throw UnusedAuthorizationError with the request index when the evidence is missing, even with limits disabled. Preview preparation is unchanged.

### Patch Changes

- Native-funded Midnight collateral supply limits now count ETH sent plus the sender's net wNative change.
  Sending native value with `midnightSupplyCollateral` limits now throws `SlippageCheckUnavailableError` when no supplied collateral is wNative or the chain has no registered wNative.
- Updated dependencies
  - @morpho-org/morpho-sdk@9.2.0
  - @morpho-org/blue-sdk@8.1.0

## 8.3.0

### Minor Changes

- Add per-transaction log assertions to simulated EVM transactions.

### Patch Changes

- Reject Blue market params that do not hash to the requested market id before resolving quoted assets.
- Run state and assertion reads from the bundle owner so caller-sensitive token views cannot hide debits from quoted slippage checks.
- Reject preview authorization preparations that emit asset transfers with `SimulationValidationError`. Simulate such authorizations as transactions in final mode to check their flows; public transfer indices remain unchanged.
- Zero-address wNative transfers are kept on verified non-mirroring wrappers. Elsewhere, each `Deposit`/`Withdrawal` now cancels at most one matching zero-address `Transfer`.
- Updated dependencies
  - @morpho-org/morpho-sdk@9.1.0
  - @morpho-org/blue-sdk@8.0.2

## 8.2.0

### Minor Changes

- Add typed user-input limits with independent pinned-block vault previews and accrued Blue share math, including Vault V1-to-V2 migration. Typed asset overrides must match the canonical subject token; native aliases net ETH and wNative wallet changes. Separate counter-side position-delta guards reject multi-operation input bundles that increase undeclared debt or decrease undeclared collateral or supply shares; use supported combined operations or quote-only limits with explicit position bounds. Derived sides use no percentage tolerance; explicitly quoted sides retain it. Support declared referral fees and absolute reallocation penalties on Blue borrow and withdrawal routes, deducted before referral fees. Enforce exact subject shares for borrow and vault withdrawal/migration source legs; assets-mode Blue withdrawals allow one share wei below the derived shares per earlier subject-market supply evidenced in the simulation. Preserve quote-based `OperationLimit` and `toSimulationLimits` without deprecation; quote-only behavior is unchanged. Inputs are preferred where supported, while refinance, in-kind redeems, force exits and Midnight operations still require quotes.

  Typed sender-side wNative measurements also include native value sent by the request without an explicit alias.
  Requests that send native value with typed inputs must have that value covered by a measured native or wNative side; otherwise simulation throws `SlippageCheckUnavailableError`.
  Typed Blue inputs pre-accrue their market, so per-call logs omit that market's `AccrueInterest` event and `gasUsed` excludes accrual; quote-only limits do not accrue.

  Preserve the existing quote-only `SimulateParams`, `SimulationLimits`, `CheckedOperationLimit`, and result types, including `typeof simulate` return-type helpers. Add `SimulateInputParams`, `SimulationInputLimits`, checked input-limit/result types, and overloads at the `simulate()` boundary. Input-based checked limits report `fieldChecks`; inactive combined legs reject adverse subject-position movement even when explicit quotes override derivations. Explicit collateral quotes retain the declared-market movement guard. Combined same-token operations derive signed net wallet amounts when the sender and receiver match, retaining their subject-position checks. Reject overlapping cross-operation wallet measurements involving typed inputs; split the bundle or use quote-only limits with bundle-wide wallet quotes.

### Patch Changes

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
- Updated dependencies
  - @morpho-org/morpho-sdk@9.0.0

## 8.1.0

### Minor Changes

- Build verified per-index collateral limits for funded Midnight maker publications produced by `supplyCollateralMakeBorrow`, while keeping Blue-parking bundles that also supply collateral and other unsupported maker actions unsupported.

  If a maker action supplies at multiple collateral indexes, a defined `expected` field throws `AmbiguousExpectedQuoteError` (`AMBIGUOUS_EXPECTED_QUOTE`). Maker collateral is always attributed to `owner`, so `onBehalf` must equal it.

  Maintained dependents of `@morpho-org/evm-simulation`: none (no workspace package declares it).

- Add the `midnightRedeem` operation type. Its limit names the Midnight market (`marketId`), the credit owner (`account`) and the payout `receiver`, and quotes `creditRedeemed` (a cap on the drop in `account`'s credit returned by `Midnight.updatePositionView`, so accrued continuous fees and realized losses are not counted as redeemed) and `assetsReceived` (a minimum on the receiver's loan-token balance delta), both measured over the whole bundle. `position.maxCredit` (`MidnightPositionBounds`) caps the credit left after the bundle; `0n` requires the bundle to close the position. The `midnightRedeem` limit takes `position?: MidnightPositionBounds`; `CheckedSlippageLimits.position` gains an optional `maxCredit`, so existing Blue readers keep compiling. `SimulationOperationSubject` gains `MidnightRedeemSubject`. `toSimulationLimits` derives both sides from a `midnightRedeem` action's `units` and accepts `onBehalf` and `receiver` for it; a mismatch with the encoded `args.onBehalf` or `args.receiver` throws `LimitAccountMismatchError` (`field: "onBehalf"` or the new `"args.receiver"`); a `receiver` option rejected on an action that pays `msg.sender` still reports `field: "receiver"`. Maintained dependents of `@morpho-org/evm-simulation`: none (no workspace package declares it).
- Add whole-bundle limits for Midnight `midnightRepayWithdrawCollateral`. Direct
  repayment checks loan-token payment and net debt reduction; collateral
  withdrawals check both position reduction and receiver delivery. The operation
  also requires Midnight credit to remain unchanged and supports exact final debt
  and collateral bounds. Native-funded repayment counts the ETH sent plus the
  net wNative change.

  Exports `MidnightRepayWithdrawCollateralSubject`, `MidnightDebtPositionBounds`,
  and `MidnightCollateralAmount`; expected quote fields include `debtRepaid` and
  `collateralWithdrawals`, and `LimitAccountMismatchError.field` may be
  `"args.collateralReceiver"`.

  Maintained dependents of `@morpho-org/evm-simulation`: none.

  Without a `debtRepaid` quote (withdraw-only or full repay), the sender's
  Midnight debt must not increase across the bundle; a missing debt read throws
  `SlippageCheckUnavailableError`.

- Add whole-bundle limits for Midnight `midnightTakeBorrow` and
  `midnightTakeWithdraw` sells. The borrow quote caps net position reduction
  (`credit - debt`) with `unitsSold`; the reduce-only quote caps accrued credit
  reduction with `creditRedeemed`. Both also require the receiver's net loan-token
  proceeds, measured on the encoded receiver. Reduce-only limits reject any
  bundle that changes debt. Explicit receivers are supported, and default
  slippage tolerance applies in addition to the target's bounds; use
  `slippageTolerance: 0n` for exact bounds.

  Maintained dependents of `@morpho-org/evm-simulation`: none.

- Add the `midnightSupplyCollateral` operation type. Its limit names the Midnight market (`marketId`) and `collateralIndex`, and quotes `collateralSupplied` (a minimum on `Midnight.collateral(marketId, account, collateralIndex)`) and `assetsPaid` (a cap on the sender's balance of the collateral token, resolved from `Midnight.toMarket(marketId)`), both measured over the whole bundle. `SimulationOperationSubject` gains `MidnightCollateralOperationSubject`. `toSimulationLimits` derives both sides from a `midnightSupplyCollateral` action and takes an optional `onBehalf` for the collateral owner (defaults to `owner`); a mismatch with `args.onBehalf`, or `onBehalf` other than `owner` on any other action, throws `LimitAccountMismatchError`. Other Midnight actions still throw `UnsupportedLimitActionError`. Maintained dependents of `@morpho-org/evm-simulation`: none (no workspace package declares it).
- Add whole-bundle limits for Midnight `midnightSupplyCollateralTakeBorrow`. Limits verify exact minimum collateral credit at each supplied index, cap the reduction in net Midnight position units, and require loan-token proceeds. Wallet pulls and proceeds are combined into one net balance bound per token and account; collateral credit and pull caps are not widened by percentage tolerance. Owner native value from all bundle transactions, including unrelated ones, is subtracted from the owner's wNative pull cap, which is the quoted wNative collateral. Native value exceeding that cap fails closed with `SlippageCheckUnavailableError`, including when the cap is `0n` (for example, when the owner receives wNative loan proceeds but no quoted collateral is wNative). Native value sent on a chain without registered wNative fails closed with `SlippageCheckUnavailableError`; otherwise, if the operation has no owner wNative bound, native value is not checked. The combined operation throws `SimulationValidationError` when its wallet bounds overlap another operation's wallet balance reads or wallet bounds, or when its Midnight collateral, credit, or debt reads overlap another operation's Midnight position reads.

  Maintained dependents of `@morpho-org/evm-simulation`: none.

- Add whole-bundle economic limits for Midnight takeLend actions.
- Add whole-bundle limits for Midnight `midnightTakeRepayWithdrawCollateral`.
  Repayment through offers and the optional direct fallback reuse the
  repay-withdraw checks: loan-token spend is checked against the target and
  debt reduction against the target units, both within `slippageTolerance`
  (the `maxUint256` full-debt target must close the debt instead); credit must
  stay unchanged, and collateral withdrawals must reach the receiver. A
  take-repay limit without a repayment leg is rejected.

  Maintained dependents of `@morpho-org/evm-simulation`: none.

- Add exact sender-wallet spending limits for Midnight Blue parking bundles.
  Blue parking combined with collateral supplies is unsupported.
  The quote is always the full parked amount; wNative measurements add ETH sent
  to the net wNative balance change, so native funding needs no adjustment.
- Verify BlueBuyCallback supply shares when simulating Midnight Blue parking.
- Allow Midnight limit inputs to carry a market struct when the bundle creates the market.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@8.4.0

## 8.0.1

### Patch Changes

- Add X Layer (chain id 196) to the shared chain and address registries.

  Register the `ChainId.XLayerMainnet` enum member, its explorer and native-currency (OKB) metadata, and its era-3 Morpho Blue, AdaptiveCurveIrm, bundles (VaultBundlesV1, VaultExitBundlesV1, BlueBundlesV1), BluePublicAllocator, VaultV2, adapter-factory, registry and oracle-factory addresses (sourced from the `morpho-org/deployments` address book), plus Permit2 and the WOKB wrapped-native token, with their deployment blocks.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entry.

- Updated dependencies
  - @morpho-org/morpho-ts@4.1.0
  - @morpho-org/morpho-sdk@8.3.0

## 8.0.0

### Major Changes

- `simulate()` now fails closed on limits. `SimulateParams.limits` is required: pass `SimulationLimits` or the literal `"none"` (reserved for transactions no operation type covers — Merkl reward claims, Midnight actions, approval/authorization-only bundles) — an omitted `limits` or an empty `limits.operations` array throws `SimulationValidationError`. `slippageTolerance` is optional and defaults to blue-sdk's `DEFAULT_SLIPPAGE_TOLERANCE` (0.03%); a supplied tolerance must be below `1e18`. Quote amounts must be greater than zero. Every `OperationLimit` must quote the sides in its operation table. Minimums: `assetsReceived` on payout ops; `sharesMinted` for `blueSupply`, `vaultV1Deposit`, `vaultV2Deposit`, `vaultV1MigrateToV2`; `sharesBurned` for `blueRepay`, `blueRefinance`; `collateralSupplied` for `blueSupplyCollateral`. Caps: `assetsPaid` on every pay-in op (`blueSupply`, `blueSupplyCollateral`, `blueRepay`, `vaultV1Deposit`, `vaultV2Deposit`, and unconditionally on both combined ops); `sharesBurned` on supply/vault exits; `sharesMinted` on `blueBorrow`, `blueSupplyCollateralBorrow` and the `blueRefinance` target market; `collateralWithdrawn` on `blueWithdrawCollateral` and `blueRepayWithdrawCollateral`. `blueWithdraw`, `blueBorrow`, `blueWithdrawCollateral`, `blueRepayWithdrawCollateral`'s collateral leg, and every vault withdraw/redeem/force-exit also require `assetsReceived`; `vaultV1MigrateToV2` requires both share sides; in-kind redeems must quote `positions` (the per-market Blue supply shares delivered to the receiver) or `assetsReceived` (the idle wallet portion) on top of the `sharesBurned` cap, and the collateral a refinance moves is unverified. Each combined op requires the any-of minimum plus its other-leg cap (`sharesMinted`, `collateralWithdrawn`) and the unconditional `assetsPaid` cap — a single-leg use quotes a small positive cap such as `1n` on each inactive leg, and an active leg on either side (cap above `1n`) also requires that leg's other side (`assetsReceived` on an active borrow/collateral leg, `collateralSupplied`/`sharesBurned` on an active pay-in leg). `SlippageQuote` gains `collateralSupplied`/`collateralWithdrawn`, measured on the Blue position's `collateral` — `collateralSupplied` a minimum, `collateralWithdrawn` a cap; both are rejected on non-collateral operations. `checkedLimits.slippageTolerance` always reports the applied tolerance. `verification.limits` reports `"none"` back for an opted-out run instead of an empty limit set, and is typed `CheckedSimulationLimits | "none"`; `CheckedSimulationLimits`, `CheckedOperationLimit` and `CheckedSlippageLimits` are new root exports. See `docs/migrations/evm-simulation-v7-to-v8.md`. Maintained dependents of `@morpho-org/evm-simulation`: none (no workspace package declares it).

### Minor Changes

- Add `toSimulationLimits`, a pure builder that produces the `SimulationLimits` of a morpho-sdk action transaction (`tx.action`). `account` is always the passed `owner`; an action encoding a different `onBehalf` (or `redeem.recipient` on `vaultV2ForceRedeem`) throws `LimitAccountMismatchError`. Quote sides the args fix are derived — deposits quote `assetsPaid` and `sharesMinted` from `netAssets`/`maxSharePrice`, Blue legs net out referral fees and reallocation penalties via the new `referralFeeAssets` action metadata, collateral ops quote their collateral side, and native-funded actions mark `assetPaid` with `ethAddress` — while `expected` fields override derived values (a caller-passed `0n` passes through so `simulate()` rejects it). Sides the args cannot fix must be supplied via `expected` or `MissingExpectedQuoteError` names the field and what to compute; Midnight and action types without an operation throw `UnsupportedLimitActionError`.

### Patch Changes

- Updated dependencies
  - @morpho-org/morpho-sdk@8.2.0

## 7.0.0

### Major Changes

- Simplify simulation errors to stable SDK codes and standard Error fields. Remove
  `SimulationPackageError.context` and its exported stage/context types. Replace
  `SimulationRevertedError.reason`, `reasonCode`, and untyped `details` with
  `message` and optional `revertData`, and remove `SimulationExecutionReason`.
  The revert constructor is now `(message, revertData?, options?)`; other context
  constructor arguments become standard `ErrorOptions`.

  Revert messages include every decoded custom-error argument, Solidity reason
  string, and panic code. Original bytes are preserved even for unknown/malformed
  payloads; original node exceptions remain `cause`. Consumers branch on SDK
  class/code or decode `revertData` with their ABI, never on message text.

  Remove the unused `chainId`, `mode`, and `blockNumber` inputs from
  `toSimulationAuthorizations`; it now takes `{ owner, requirements }`. Decode
  custom errors from every pinned ABI exported by `@morpho-org/morpho-sdk/abis`.

  See `docs/migrations/evm-simulation-v6-to-v7.md` for the constructor and Actions
  API forwarding migration. No workspace runtime/peer dependents require a bump.

  Rename `ExternalServiceError` / `EXTERNAL_SERVICE_ERROR` to `RpcTransportError` /
  `RPC_TRANSPORT_ERROR`. RPC failures preserve original viem errors as `cause`. Other unexpected failures from `simulate`, including local viem errors, are wrapped in
  `UnexpectedSimulationError` with their original cause. Add
  `toSimulationErrorResponse` and `SimulationErrorResponse` for JSON-safe public
  failure fields, with generic responses for infrastructure/unexpected failures.
  Slippage error messages start with the failing `limits.operations` entry, e.g. `Limit operation 1 (vaultV2Deposit): …`.
  Rename `MissingVerificationEvidenceError` / `MISSING_VERIFICATION_EVIDENCE` to `SlippageCheckUnavailableError` / `SLIPPAGE_CHECK_UNAVAILABLE`; it is thrown when a slippage limit cannot be checked.
  Document mandatory simulation handling for services returning transactions.

  Revert messages use decoded contract data, an SDK funding message for node
  insufficient-funds rejections (viem `InsufficientFundsError` or JSON-RPC
  `-38014`) whose revert bytes are absent or undecodable, or a generic fallback, never provider message
  text. Preserve per-call provider diagnostics as `cause`. Add optional
  `transactionIndex` to `SimulationRevertedError` and its JSON response, using the
  zero-based caller transaction index and omitting it for preparation/node reverts.
  Supply it through the revert constructor's options alongside `cause`.

### Minor Changes

- Add optional `ChainSimulationConfig.callGasLimit`, sent to `eth_simulateV1` as `gas` on every simulated call. Without it, requests are unchanged; a value that is not a positive bigint throws `SimulationValidationError`.
- Fail closed on missing contract code: Blue, VaultV1 and VaultV2 `getRequirements()` now throw `MissingContractCodeError` when a registered bundles or protocol target holds no code, and `simulate()` rejects calldata transactions to code-less addresses with `SimulationValidationError` before `eth_simulateV1`. `@morpho-org/test` classifies the new error as `config`, `classifyError` now maps `BlacklistViolationError` to `config` and `ConsumerLimitViolationError` to `revert` where both were previously `unknown`, and `createMockClient` now answers `eth_getCode` with non-empty bytecode by default. `getBundlesTokenRequirements`, `getVaultBundlesSharesRequirements` and `getBlueAuthorizationRequirement` accept an optional `now` timestamp override for their deadline checks and pass it through to the signature encoders; `resolveBundlesTokenRequirements`, `encodeErc20Permit`, `encodeErc20Permit2SignatureTransfer`, `encodeVaultSharesPermit` and `encodeBlueSignatureAuthorization` accept the same optional `now` (additive). Migrate with packages/morpho-sdk/MIGRATION-v7-to-v8.md.
- Add caller-supplied per-transaction assertions (`to`, `data`, `check`) with `erc20BalanceAssertion`, `nativeBalanceAssertion`, and `maxDepositAssertion` helpers. Bounds are inclusive `min`/`max`. Failure throws `SimulationAssertError` (`SIMULATION_ASSERT_FAILED`) with `transactionIndex`, `phase`, `assertionIndex`, `assertion`, and `returnData`.
- Verify in-kind redeem position deliveries: `vaultV1InKindRedeem` and `vaultV2InKindRedeem` limits accept a `positions` quote of expected Blue supply shares delivered to the receiver per market, checked as a minimum under the operation's slippage tolerance.
- Bound the realized share price: operation limits accept a `sharePrice` quote `{ expected, tolerance }` (RAY-scaled assets per share and a WAD fraction) checked against the realized conversion rate from the operation's priced asset/share pair, and returned in `checkedLimits`.
- Vault V2 force exits can now quote the realized `penalty` and per-market `deallocations`, checked from the vault's `ForceDeallocate` and Morpho `Withdraw` events in the simulated calls' logs.
- Add `position` bounds on operation limits: callers may bound the subject's absolute Blue position after the bundle (max borrow shares, min supply shares, min collateral).

### Patch Changes

- An RPC endpoint connected to the wrong chain now fails closed instead of serving another chain's state.

  - `@morpho-org/morpho-sdk`: entity reads (`getMarketData`, `getPositionData`, `getVaultV2BlueReallocationData`, `getData`, `supplyBlueMakeLend`) and requirement resolvers (`getRequirements()`, `getBundlesTokenRequirements`, `getUnusedPermit2Nonce`, `getBlueAuthorizationRequirement`, the Midnight requirement resolvers and the exported `encodeErc20Permit`) each send their own uncached `eth_chainId` request (a `getRequirements()` that runs several of these resolvers sends one request per resolver) and throw `ChainIdMismatchError(observed, expected)` before any state read when the endpoint serves another chain. Previously only `client.chain?.id` was compared. The new `validateClientChainId(client, chainId)` performs both checks and is available from the `morpho-sdk/utils` subpath. Synchronous builders (`buildTx`) still compare only the declared chain. Breaking: these calls can now throw `ChainIdMismatchError` for the RPC's chain and viem errors from `eth_chainId`; migrate with packages/morpho-sdk/MIGRATION-v7-to-v8.md.
  - `@morpho-org/evm-simulation`: after an `RpcTransportError` from the block lookup, metadata reads or `eth_simulateV1`, or a `SlippageCheckUnavailableError` from quoted-asset resolution or a failed planned state read parsed by `executePlan`, `simulate()` probes `eth_chainId` once and throws `InvalidChainIdError` when the endpoint serves another chain (for example a `blockNumber` or `block` above that chain's head). A successful simulation still sends no `eth_chainId` request.

- `fetchToken` no longer defaults `decimals` to 0: it throws `UnknownTokenError` when `decimals()` is absent or out of range, and propagates transport errors from every metadata read instead of returning undefined fields. `getPermitTypedData` throws `MissingPermitDomainNameError` when neither `name()` nor `eip712Domain()` is available. `name`, `symbol` and `eip712Domain` resolve to `undefined` only on revert or no code; a malformed `eip712Domain()` or `bytes32` result throws the new `MalformedTokenMetadataError`. With `useSimplePermit`, transport errors from the ERC-2612 `nonces()` probe now propagate; fallback is limited to recognized reverts or undecodable return data. Adds the `isUndecodableResultError` helper. Migrate with packages/blue-sdk-viem/MIGRATION-v6-to-v7.md, packages/morpho-sdk/MIGRATION-v7-to-v8.md and packages/wdk-protocol-lending-morpho-evm/MIGRATION.md.
- `simulate()` no longer reports two failures as an RPC transport failure. A node-level revert reported as `-32000 "execution reverted"` (geth, Erigon) or Nethermind's `VM execution error` now throws `SimulationRevertedError`, like a code `3` revert. A non-JSON 2xx response from block lookup (`eth_getBlock*`), `eth_getCode` or `eth_simulateV1` throws `InvalidSimulationResponseError`; a JSON `null` from block lookup or `eth_getCode` does too, as does JSON that is not a JSON-RPC object from `eth_simulateV1`. Quoted-asset metadata reads in `resolveAssets` still throw `RpcTransportError` on a non-JSON 2xx response. Other JSON block responses without an RPC result remain missing-block `RpcTransportError`s, while a code response without a result is treated as no code and causes `SimulationValidationError` for calldata targets. An HTTP error status stays `RpcTransportError`, even when its body is typed as JSON but cannot be parsed; a well-formed JSON-RPC error body is classified by its code and message whatever the status. A plain-text body never becomes `SimulationRevertedError`, whatever its wording: it stays `RpcTransportError` (`InvalidSimulationResponseError` under a 2xx), unless it reads as a chain-ID rejection, which is `InvalidChainIdError`. When several `eth_getCode` reads fail, a non-transport failure wins over an outage.
- Register the Tempo (chain 4217) `midnight`, `midnightBlueBuyCallbackFactory`,
  `midnightMempool`, `ecrecoverAuthorizer`, `priceRatifierV1` and `rateRatifierV1` deployments
  from morpho-org/deployments address-book.json at commit b2a17f1, with their deployment blocks
  in the registry. The addresses are sourced byte-for-byte from the canonical deployment registry
  and verified on-chain; each deployment block is the first Tempo block with code at that address.
- Updated dependencies
  - @morpho-org/morpho-sdk@8.0.0
  - @morpho-org/morpho-ts@4.0.1
  - @morpho-org/blue-sdk@8.0.1

## 6.0.0

### Major Changes

- Remove the MidnightBundles (V1) contract symbols, per ADR-2026-10-02-midnight-bundles-v2-sdk-actions. `midnight-sdk` drops `midnightBundlesAbi`; `morpho-ts` drops the `midnightBundles` address and deployment-block keys, and `blue-sdk` re-exports the narrowed registries (it now peers on `morpho-ts` ^4). The `evm-simulation` bundle-retention guard restricts `midnightBundlesV2` instead of `midnightBundles` (see `docs/migrations/evm-simulation-v5-to-v6.md`). `blue-sdk-viem` and `morpho-test` widen their peer ranges to the new majors. Integrations that still use V1 stay on the previous majors.

### Minor Changes

- `simulate()` no longer calls `eth_chainId` before simulating or re-fetches the state block after `eth_simulateV1` to check for a reorg. The new optional `block` parameter (`{ number, hash, timestamp }`, exported as `StateBlock`) skips the block lookup, so a simulation without quoted-asset metadata reads sends only `eth_simulateV1`. `block` cannot be combined with `blockNumber`. Every call inside `eth_simulateV1` now carries the request's `chainId`, so nodes that check it reject an endpoint on another chain without an extra RPC request; that rejection throws the new `InvalidChainIdError`, a subclass of `InvalidSimulationResponseError` that shares its `name` and `code`, so existing `instanceof` handlers and `code === "INVALID_SIMULATION_RESPONSE"` matches keep working unchanged — `instanceof InvalidChainIdError` is how to tell the two apart.

### Patch Changes

- Register the Tempo (chain 4217) `midnightBundlesV2` deployment from morpho-org/deployments
  address-book.json at commit 357cdff, with its deployment block in the registry. The address is
  sourced byte-for-byte from the canonical deployment registry and verified on-chain; the deployment
  block is the first Tempo block with code at that address.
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
  - @morpho-org/morpho-ts@4.0.0
  - @morpho-org/blue-sdk@8.0.0
  - @morpho-org/morpho-sdk@7.0.0

## 5.1.0

### Minor Changes

- [#1303](https://github.com/morpho-org/sdks/pull/1303) [`4a52357`](https://github.com/morpho-org/sdks/commit/4a5235786fcbb29f2e144cba41d32e273577c160) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add optional `ChainSimulationConfig.blockOverrides.gasLimit`, sent to `eth_simulateV1` as the simulated block's `blockOverrides.gasLimit`. Without it, requests are unchanged; a value that is not a positive bigint throws `SimulationValidationError`, as does a `parentHashCheck` that is not a boolean. Add optional `ChainSimulationConfig.parentHashCheck` to turn on or off the check that the simulated block's `parentHash` is the pinned block hash. It defaults to off on Stable (chain 988), whose nodes report a `parentHash` that never matches the pinned block, and on everywhere else. The block number, timestamp and reorg checks always apply.

## 5.0.1

### Patch Changes

- [#1298](https://github.com/morpho-org/sdks/pull/1298) [`e9c3ca8`](https://github.com/morpho-org/sdks/commit/e9c3ca83c150a786ebdd795caed62880c3b47405) Thanks [@0xbulma](https://github.com/0xbulma)! - Fix Monad (chain 143) simulations, which all failed under 5.0.0. Monad nodes reject `eth_simulateV1` with `validation: false` ("not supported yet"), so Monad now sends `validation: true`; its simulated block has base fee 0, so gas is still not charged and native balance movements stay free of gas. Monad's `latest` block is not final: simulating at its number runs on another parent, which failed the pinned-block check, so Monad now pins to `finalized` when no `blockNumber` is given. On Monad, `gasUsed` reports the call's gas limit rather than the gas consumed.

- Updated dependencies [[`1e11c9d`](https://github.com/morpho-org/sdks/commit/1e11c9db3f6dd7f961f777a9129727d8625a1720), [`a3a136d`](https://github.com/morpho-org/sdks/commit/a3a136d8a75ede41a22db0f9aa0ea308767ceba0)]:
  - @morpho-org/morpho-sdk@6.6.0
  - @morpho-org/morpho-ts@3.2.1

## 5.0.0

### Major Changes

- [#1172](https://github.com/morpho-org/sdks/pull/1172) [`c39880f`](https://github.com/morpho-org/sdks/commit/c39880f3d2048eabacbc7e09c7ef42a164d7ba5a) Thanks [@jinmel](https://github.com/jinmel)! - Cut `simulate()` over to the v5 public types and a pinned `eth_simulateV1` boundary.

  BREAKING CHANGES:

  - `SimulateParams` is now an options object with `mode`; `authorizations` are accepted only in `"preview"` and `"pending"` block tags are rejected at runtime. `SimulationAuthorization` is now the union of the five typed variants (`erc20Approval`, `erc2612Permit`, `permit2SignatureTransfer`, `blueAuthorization`, `blueAuthorizationSignature`); the legacy `{type: "approval"}` and `{type: "signature"}` variants are removed.
  - `SimulationTransaction` fields and `SimulateParams` inputs are `readonly`; `simulationTxs` echoes exactly the caller's normalized transactions (`txIdx` in `transfers` and `calls` indexes user transactions).
  - `parseRequest` rejects unknown keys on `SimulateParams`, transactions, authorizations and limits with `SimulationValidationError` (`<path>.<key>: unknown field`); v4 ignored extra properties.
  - `value` transfers are funded by the sender's real native balance (no balance inflation); `validation: false` keeps gas uncharged so gas stays separated from economic effects.
  - `blockNumber` no longer accepts `"pending"`.
  - `InvalidSimulationResponseError` (non-bypassable) replaces `ExternalServiceError` for a malformed `eth_simulateV1` block envelope and a call-count mismatch. New checks that v4 did not perform (it returned success) also throw it: an endpoint whose `eth_chainId` disagrees with the configured chain, a simulated block that is neither the pinned state block nor its immediate successor (with matching `parentHash`), a block timestamp earlier than the pinned block's, a per-call result that fails normalization (non-quantity `gasUsed`, a present but non-array `logs`, or a log whose `topics`/`address`/`data` are malformed), and a pinned state block whose hash changed, or that the node no longer serves, mid-simulation.
  - Node-level code `3`/"insufficient funds" `eth_simulateV1` failures are `SimulationRevertedError`: `details` is a URL-free `{ code, shortMessage }` record for a node-level revert (the viem error rides on `cause`), or the frozen `{ transactionIndex, result }[]` of the user transactions when one of them reverted.

- [#1204](https://github.com/morpho-org/sdks/pull/1204) [`9c97230`](https://github.com/morpho-org/sdks/commit/9c9723081adc91831027204cebc58fdea647db08) Thanks [@jinmel](https://github.com/jinmel)! - Retire the Tenderly RPC backend. `eth_simulateV1` is now the sole simulation backend: there is no provider fallback and `timeoutMs` (default 5000) is the abort budget for the `eth_simulateV1` call.

  **Breaking:** `ChainSimulationConfig` now requires `simulateV1Url` for every configured chain and no longer accepts `tenderlyRpc`; the `TenderlyRpcConfig` type is removed. Migrate by replacing `tenderlyRpc: { rpcUrl }` entries with `simulateV1Url` pointing at a JSON-RPC node that supports `eth_simulateV1`. The unused `zod` runtime dependency is dropped.

- [#1240](https://github.com/morpho-org/sdks/pull/1240) [`347c115`](https://github.com/morpho-org/sdks/commit/347c115f3c2c5cac825a827e2aed58373c2b443a) Thanks [@jinmel](https://github.com/jinmel)! - Add optional caller-supplied slippage checks to the v5 simulation pipeline. Each action/subject entry supplies a quote (assets received/paid or shares minted/burned) and a WAD-scaled percentage tolerance. No calldata is decoded and no quotes or tolerances are inferred or defaulted. Results identify the quote and tolerance checked over the whole bundle. Remove separate penalty and refund checks.

  Replace the single asset override with separate `assetPaid` and `assetReceived` fields so each leg of a two-asset operation can use its own token.

  Keep SDK requirements conversion and preview preparation, without authorization-policy or permission/nonce read-back checks. Preparation and user transaction reverts propagate. Preview success applies to simulated permissions, not future signatures.

  Replace the earlier unreleased per-action limits and default-policy constants with SlippageLimits. Remove transaction indices from bundle-wide limit observations. See the v4-to-v5 migration guide for the input and result changes.

  Remove the unreleased broad state snapshots/diffs and their public types. Plan only reads required by quotes: ERC-20 balances and Blue position shares, with native amounts taken from transfer traces. Remove vault/market reporting, factory discovery, full entity fetching, and the interest-accrual model. Omitted limits produce no slippage reads. Existing transfer reporting and retention checks remain unchanged.

- [#1168](https://github.com/morpho-org/sdks/pull/1168) [`02bf56d`](https://github.com/morpho-org/sdks/commit/02bf56d60e6fea5eb7bc304935e1a2eefb56a111) Thanks [@jinmel](https://github.com/jinmel)! - Add typed error classes for simulation verification (`UnsupportedOperationError`, `InvalidSimulationResponseError`, `MissingVerificationEvidenceError`, `AuthorizationRequestMismatchError`, `ConsumerLimitViolationError`, `UnexpectedSimulationError`), each extending `SimulationPackageError` directly and accepting an optional frozen `SimulationErrorContext`, as do the existing errors.

  Export the simulation error contract: `SIMULATION_ERROR_CODES` / `SimulationErrorCode`, `SimulationErrorContext` (readonly union of the per-stage `SimulationValidationContext`, `SimulationPreparationContext`, `SimulationExecutionContext`, `SimulationVerificationContext` and `SimulationTransportContext`, every stage carrying `mode`, `chainId` and `blockNumber`; verification contexts bound to a limit keyed by `operation`, which fixes the subject fields — `marketId`, `sourceMarketId`/`targetMarketId`, `vault`, `sourceVault`/`targetVault`; unbound verification contexts carry only a `field` string, and caller-transaction or node reverts carry no context), `SimulationStage`, `BLUE_MARKET_OPERATION_TYPES` / `BlueMarketOperationType`, `VAULT_OPERATION_TYPES` / `VaultOperationType`, `SimulationOperationSubject` with its members `BlueMarketOperationSubject`, `BlueRefinanceSubject`, `VaultOperationSubject`, `VaultV1MigrateToV2Subject` (the operation-keyed subject union shared with simulation error contexts), `SimulationExecutionReason`, `isSimulationPackageError` (structural guard narrowing to `SimulationPackageError`; plain objects must carry the class `name` owning their `code`), `RetainedAsset`, `SIMULATION_MODES` / `SimulationMode` and `OPERATION_TYPES` / `OperationType`.

  `SimulationRevertedError.reasonCode: SimulationExecutionReason` is the machine-readable cause of an execution failure (defaults to `"UNKNOWN_REVERT"`); `reason` stays a human-readable message that consumers must not parse.

  `SimulationRevertedError` carries a structured `details` payload.

  **Breaking:** `BlacklistViolationError.assetChanges` entries are `{ address: Address; token: Address; netRetained: bigint }` (previously optional string addresses and a decimal-string amount). `SimulationPackageError.code` is typed as `SimulationErrorCode` and the base class declares `readonly context?: SimulationErrorContext`. Built-in errors now declare a literal `name` class field paired with their `code`, so a subclass of a built-in error (e.g. `class MyError extends SimulationValidationError`) reports the built-in `name` rather than its own (previously `this.constructor.name`). Direct subclasses of `SimulationPackageError` still get `new.target.name`. Only literal name/code pairs are recognized by `isSimulationPackageError` on plain objects. `SimulateParams` is now the v5 input (`chainId`, `transactions`, `mode?: SimulationMode`, `authorizations?: SimulationAuthorization[]`, `blockNumber?`, `limits?: SimulationLimits`); the pre-v5 shape is no longer exported. `SimulationAuthorization`, `SimulationLimits`, `OperationLimit`, `VerifiedSimulationResult`, `SimulationVerification` and their member types are exported from the package root.

  Migrate by passing the v5 `SimulateParams` shape to `simulate()` (see `docs/migrations/evm-simulation-v4-to-v5.md`); use `netRetained.toString()` where a decimal string is still needed and drop `undefined` checks on `assetChanges[].address` / `.token`.

### Minor Changes

- [#1174](https://github.com/morpho-org/sdks/pull/1174) [`8e2b8fb`](https://github.com/morpho-org/sdks/commit/8e2b8fb66ebe8f0d41f826012147613edb3fc42d) Thanks [@jinmel](https://github.com/jinmel)! - Add `toSimulationAuthorizations({ chainId, mode, blockNumber, owner, requirements })`, a pure adapter that maps morpho-sdk `ActionRequirement[]` (from `ActionOutput.getRequirements()`) onto ordered `SimulationAuthorization[]` descriptors — no validation lives in the adapter; `simulate()`'s request parser validates each authorization's shape and semantics. ERC-20 approval and Blue authorization call requirements map `action.args` (the approval token is the requirement's `to`); `permit`, `permit2SignatureTransfer`, and `authorization` signature requirements pass their EIP-712 payload through unchanged. A signature requirement without `typedData` or an unknown requirement type throws a typed error (`AuthorizationRequestMismatchError` / `UnsupportedOperationError`).

### Patch Changes

- Updated dependencies [[`a6911ee`](https://github.com/morpho-org/sdks/commit/a6911ee1cd598d5f3c9bbf694f78c4e441c0ccb6)]:
  - @morpho-org/morpho-sdk@6.5.0

## 4.2.1

### Patch Changes

- [#1111](https://github.com/morpho-org/sdks/pull/1111) [`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723) Thanks [@jinmel](https://github.com/jinmel)! - Add `RateRatifierV1Utils` and `PriceRatifierV1Utils` (leaf hashing, Merkle trees, ratifier data encoding/verification, rate price bounds, `setIsRootRatified` encoders), `priceRatifierV1Abi`/`rateRatifierV1Abi`, and V1 offer typehash constants. Add `TreeUtils.buildRootFromLeaves`/`verifyLeafProof` and the `MAX_TREE_HEIGHT` constant. Caller-provided V1 tree descriptors are fully re-validated before use, and negative rate/time bounds throw `InvalidRateRatifierV1RateError`/`InvalidRateRatifierV1TimeError`; sub-MIN_TICK rate leaves throw `InvalidRateRatifierV1TickError`, zero ratifier addresses throw `InvalidRatifierV1AddressError`, and disallowed takers throw `RatifierV1TakerNotAllowedError`. Add `TreeUtils.normalizeEntries`; `TreeUtils.mempoolValidate` and `Tree.from` also accept route-typed and V1 tree snapshots. Add `priceRatifierV1` and `rateRatifierV1` keys to `ChainAddresses` with Ethereum, Base, Arc and Robinhood mainnet registry entries, and expose the new Midnight symbols through the `morpho-sdk` facade. `mempoolValidate` on priceV1/rateV1 trees always encodes real V1 ratifier data, since the router decodes it to identify each offer. Snapshot descriptors whose padding exceeds `2**height` now throw `InvalidTreeError`, and `RateRatifierV1.priceBound` throws `RateRatifierV1BoundOverflowError` when bound arithmetic overflows uint256, matching the contract's checked math.

- Updated dependencies [[`cb863fd`](https://github.com/morpho-org/sdks/commit/cb863fd37b02af080dd26aa9701568d1aa913723), [`5894246`](https://github.com/morpho-org/sdks/commit/5894246106cab21e635848d82720ad080bf2b8d5)]:
  - @morpho-org/morpho-ts@3.1.0
  - @morpho-org/blue-sdk@7.1.0

## 4.2.0

### Minor Changes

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

- [#1128](https://github.com/morpho-org/sdks/pull/1128) [`1d32278`](https://github.com/morpho-org/sdks/commit/1d322787b8ca26d7012835e69e0730ec78e7a97d) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Guard `MidnightBundlesV1` with the simulation retention check so bundles that leave token value on the transient router fail closed with `BlacklistViolationError`.

- [#1123](https://github.com/morpho-org/sdks/pull/1123) [`35f6ea6`](https://github.com/morpho-org/sdks/commit/35f6ea603c7aecff3d4d962c098bddaa80cb1985) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `parseTransfers` now lowercases log `topics` and `data` before signature dispatch and WETH9 pair matching, so mixed-case hex from a backend can no longer drop a transfer from the parsed output or the retention check.

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`0e72b04`](https://github.com/morpho-org/sdks/commit/0e72b0439aa46c7a7d6b4e6fad6d2d9c79c2e45e), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e)]:
  - @morpho-org/morpho-ts@3.0.0
  - @morpho-org/blue-sdk@7.0.0

## 4.2.0-next.2

### Patch Changes

- [#1128](https://github.com/morpho-org/sdks/pull/1128) [`1d32278`](https://github.com/morpho-org/sdks/commit/1d322787b8ca26d7012835e69e0730ec78e7a97d) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Guard `MidnightBundlesV1` with the simulation retention check so bundles that leave token value on the transient router fail closed with `BlacklistViolationError`.

- [#1123](https://github.com/morpho-org/sdks/pull/1123) [`35f6ea6`](https://github.com/morpho-org/sdks/commit/35f6ea603c7aecff3d4d962c098bddaa80cb1985) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - `parseTransfers` now lowercases log `topics` and `data` before signature dispatch and WETH9 pair matching, so mixed-case hex from a backend can no longer drop a transfer from the parsed output or the retention check.

- Updated dependencies [[`800f2e1`](https://github.com/morpho-org/sdks/commit/800f2e1f0523de39fe9055b2f077ebf5f72e5d57), [`a8167e7`](https://github.com/morpho-org/sdks/commit/a8167e7505cc6ca1baa789e239e0f944d5a6e47c), [`468422d`](https://github.com/morpho-org/sdks/commit/468422d90019029b3d18ac239bf6fbb19748c22e)]:
  - @morpho-org/morpho-ts@3.0.0-next.1
  - @morpho-org/blue-sdk@7.0.0-next.2

## 4.2.0-next.1

### Minor Changes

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

## 4.1.10

### Patch Changes

- [#1102](https://github.com/morpho-org/sdks/pull/1102) [`d98eca5`](https://github.com/morpho-org/sdks/commit/d98eca535fdbf389b2a77e2d42f1dd10cb78139e) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Register the Robinhood Chain (chain 4663) Midnight deployments from morpho-org/deployments
  address-book.json: `midnight`, `midnightBundles`, `midnightBlueBuyCallbackFactory`, `midnightMempool`,
  `ecrecoverRatifier`, `ecrecoverAuthorizer`, `setterRatifier`, each with its deployment block in the
  registry. `getChainAddress(ChainId.RobinhoodMainnet, ...)` now resolves these labels, so the Midnight
  SDK works on Robinhood Chain. Addresses are sourced byte-for-byte from the canonical deployment
  registry; deployment blocks were derived from the deployer contract creation receipts on Robinhood
  Chain.
- Updated dependencies [[`d98eca5`](https://github.com/morpho-org/sdks/commit/d98eca535fdbf389b2a77e2d42f1dd10cb78139e)]:
  - @morpho-org/morpho-ts@2.15.0
  - @morpho-org/blue-sdk@6.11.0

## 4.1.9

### Patch Changes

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
- Updated dependencies [[`2e899af`](https://github.com/morpho-org/sdks/commit/2e899af4063a70d37b2b48270dba85b4231d6cca), [`ab6d1b9`](https://github.com/morpho-org/sdks/commit/ab6d1b9760debb944dcb4a24ce327e359528fee8)]:
  - @morpho-org/morpho-ts@2.14.0
  - @morpho-org/blue-sdk@6.10.0

## 4.1.9-next.0

### Patch Changes

- [#1078](https://github.com/morpho-org/sdks/pull/1078) [`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fail closed when positive debt requires an unsupported nonzero interest-rate model, while preserving exact zero-interest and zero-exposure calculations.

  Treat accrual timestamps at or before a Blue market or Vault V2 snapshot's last update as a no-op: preserve its state and timestamp without projecting its IRM or charging new fees. Positions and Vault V1 allocations inherit the market behavior, while Vault V1 retains its existing loss and fee reconciliation. Rate and APY helpers evaluate earlier timestamps at the snapshot's last update.

  Skip Vault V1 sources with zero allocator withdrawal capacity and Vault V1/V2 destinations with no remaining deposit capacity before projecting source interest.

  Check Vault V2 minimum share minting requirements, supply-share limits, and every target absolute or zero relative cap before source projection when the candidate withdrawal cannot reduce that cap. Preserve shared-cap withdrawals and deposits whose allocation does not increase after rounding.

- Updated dependencies [[`d3b43f3`](https://github.com/morpho-org/sdks/commit/d3b43f36464ee09d985e327037d4ca0f321f36c1)]:
  - @morpho-org/blue-sdk@6.10.0-next.0

## 4.1.8

### Patch Changes

- [#1080](https://github.com/morpho-org/sdks/pull/1080) [`616b457`](https://github.com/morpho-org/sdks/commit/616b4578edd3509ff3cf4e666f958f16e3bcdcab) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Deprecate all Vault V1 PublicAllocator surfaces, including raw ABIs, address and deployment registry fields, configuration models, fetchers, augmentation methods, and the liquidity loader. The existing V1 planning and transaction-composition deprecations continue to apply. Use Vault V2 BluePublicAllocator configurations and fetchers, `MorphoBlue.getVaultV2BlueReallocationData`, and `MorphoBlue.getVaultV2BlueReallocations` for new integrations.

  Deprecate the legacy `morphoToken` address and the MORPHO legacy wrapping entries in `ethereumGeneralAdapter1Abi`. Use the current MORPHO token directly.

  All deprecated exports, signatures, addresses, and transaction behavior remain available for compatibility until the next major release. General Vault V1 operations, Vault V2 allocator APIs, and other token wrapping flows remain supported.

  Patch maintained runtime dependents so their next releases resolve the updated packages. Existing internal peer ranges accept these backward-compatible minor releases and require no changes.

- [#1025](https://github.com/morpho-org/sdks/pull/1025) [`297e948`](https://github.com/morpho-org/sdks/commit/297e94823b86359d4bbeda2d70dd79abac0c1a8a) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fail closed when positive debt requires an unsupported nonzero interest-rate model, while preserving exact zero-interest and zero-exposure calculations.

  Treat accrual timestamps at or before a Blue market or Vault V2 snapshot's last update as a no-op: preserve its state and timestamp without projecting its IRM or charging new fees. Positions and Vault V1 allocations inherit the market behavior, while Vault V1 retains its existing loss and fee reconciliation. Rate and APY helpers evaluate earlier timestamps at the snapshot's last update.

  Skip Vault V1 sources with zero allocator withdrawal capacity and Vault V1/V2 destinations with no remaining deposit capacity before projecting source interest.

  Check Vault V2 minimum share minting requirements, supply-share limits, and every target absolute or zero relative cap before source projection when the candidate withdrawal cannot reduce that cap. Preserve shared-cap withdrawals and deposits whose allocation does not increase after rounding.

- Updated dependencies [[`616b457`](https://github.com/morpho-org/sdks/commit/616b4578edd3509ff3cf4e666f958f16e3bcdcab), [`297e948`](https://github.com/morpho-org/sdks/commit/297e94823b86359d4bbeda2d70dd79abac0c1a8a)]:
  - @morpho-org/blue-sdk@6.9.0
  - @morpho-org/morpho-ts@2.13.0

## 4.1.7

### Patch Changes

- [#1063](https://github.com/morpho-org/sdks/pull/1063) [`ebaba84`](https://github.com/morpho-org/sdks/commit/ebaba84e28832c2d1935c9f21ab3b37d037b18dd) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add the canonical Permit2 contract address (`0x000000000022D473030F116dDEE9F6B43aC78BA3`) to the Monad (chain id 143) and Stable (chain id 988) entries in the shared address registry, enabling Permit2 approval flows (Bundler3 and Midnight periphery) on both chains.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entries.

- Updated dependencies [[`ebaba84`](https://github.com/morpho-org/sdks/commit/ebaba84e28832c2d1935c9f21ab3b37d037b18dd)]:
  - @morpho-org/morpho-ts@2.12.0

## 4.1.6

### Patch Changes

- [#1010](https://github.com/morpho-org/sdks/pull/1010) [`000d92b`](https://github.com/morpho-org/sdks/commit/000d92bc88f6b9370d16dcc3069ffd81fbd85fe8) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Extend the simulation retention check to also guard the standalone `bundles` periphery contracts (`VaultExitBundlesV1`, `VaultBundlesV1`, `BlueBundlesV1`) from the blue-sdk address registry, alongside the existing `bundler3` executor and adapters. Net `(address, token)` retention above `DUST_THRESHOLD` in any of these restricted contracts now raises `BlacklistViolationError`. Chains are skipped only when blue-sdk catalogs neither a `bundler3` nor a `bundles` config.

- [#1005](https://github.com/morpho-org/sdks/pull/1005) [`890d2e3`](https://github.com/morpho-org/sdks/commit/890d2e33855e04d51e93b2133455d68dfc78455f) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Normalize the native-ETH sentinel case-insensitively when mapping Tenderly asset changes. A sentinel carried (checksummed or otherwise non-lowercase) in `assetInfo.contractAddress` was previously `getAddress`-checksummed and no longer matched the lowercase `ethAddress` key used by `assertNoBundlerRetention`, so a retained Bundler3 native residual could escape the retention gate and return a false-safe simulation. The transfer-log parser and the Tenderly asset-change mapper now share a single `normalizeAssetToken` helper, removing the drift between the two normalization paths.

- [#1029](https://github.com/morpho-org/sdks/pull/1029) [`9decd4b`](https://github.com/morpho-org/sdks/commit/9decd4b7da0867c01a9240fd0c7658739490b6f2) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Use chain registry metadata when parsing WETH9 `Deposit` and `Withdrawal` logs: accept only the registered wrapped-native token, reject them on known tokenless chains, and retain legacy signature-based parsing on unknown custom chains.

- [#1050](https://github.com/morpho-org/sdks/pull/1050) [`28f49d7`](https://github.com/morpho-org/sdks/commit/28f49d7da6ebd9c86669d06b03a43044fdffaade) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Map a node-level viem `ExecutionRevertedError` thrown by `eth_simulateV1` to `SimulationRevertedError` instead of `ExternalServiceError`, so a reverting bundle is never classified as a fallback-eligible service failure.

- Updated dependencies [[`5e09aa2`](https://github.com/morpho-org/sdks/commit/5e09aa2c2bb091c9ace4a5bda200e2ca520227b2), [`0a3e9a3`](https://github.com/morpho-org/sdks/commit/0a3e9a32b184164ed774d6aae35868987e622597), [`6ad775f`](https://github.com/morpho-org/sdks/commit/6ad775fc794b1b164fef5defaf10f2d32a889fd1)]:
  - @morpho-org/morpho-ts@2.11.2
  - @morpho-org/blue-sdk@6.8.0

## 4.1.6-next.0

### Patch Changes

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Extend the simulation retention check to also guard the standalone `bundles` periphery contracts (`VaultExitBundlesV1`, `VaultBundlesV1`, `BlueBundlesV1`) from the blue-sdk address registry, alongside the existing `bundler3` executor and adapters. Net `(address, token)` retention above `DUST_THRESHOLD` in any of these restricted contracts now raises `BlacklistViolationError`. Chains are skipped only when blue-sdk catalogs neither a `bundler3` nor a `bundles` config.

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Normalize the native-ETH sentinel case-insensitively when mapping Tenderly asset changes. A sentinel carried (checksummed or otherwise non-lowercase) in `assetInfo.contractAddress` was previously `getAddress`-checksummed and no longer matched the lowercase `ethAddress` key used by `assertNoBundlerRetention`, so a retained Bundler3 native residual could escape the retention gate and return a false-safe simulation. The transfer-log parser and the Tenderly asset-change mapper now share a single `normalizeAssetToken` helper, removing the drift between the two normalization paths.

- [#1056](https://github.com/morpho-org/sdks/pull/1056) [`c4b4467`](https://github.com/morpho-org/sdks/commit/c4b44677e7a6881072eca0fe5eba54c3d9761b60) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Use chain registry metadata when parsing WETH9 `Deposit` and `Withdrawal` logs: accept only the registered wrapped-native token, reject them on known tokenless chains, and retain legacy signature-based parsing on unknown custom chains.

## 4.1.5

### Patch Changes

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

- Updated dependencies [[`17f430b`](https://github.com/morpho-org/sdks/commit/17f430b15c25c50129ff461a7315a7e1acaa64b1)]:
  - @morpho-org/morpho-ts@2.11.0
  - @morpho-org/blue-sdk@6.7.0

## 4.1.4

### Patch Changes

- [#936](https://github.com/morpho-org/sdks/pull/936) [`cde4052`](https://github.com/morpho-org/sdks/commit/cde4052c5f72e8345aae1b4ae863290e7c5b7f66) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Synchronize maintained chain address and deployment-block registries with the current deployments repository.

- Updated dependencies [[`402175b`](https://github.com/morpho-org/sdks/commit/402175b32cc37e0da9e7b33495080a695941fa71), [`cde4052`](https://github.com/morpho-org/sdks/commit/cde4052c5f72e8345aae1b4ae863290e7c5b7f66)]:
  - @morpho-org/morpho-ts@2.10.0
  - @morpho-org/blue-sdk@6.6.0

## 4.1.3

### Patch Changes

- [#910](https://github.com/morpho-org/sdks/pull/910) [`61eb721`](https://github.com/morpho-org/sdks/commit/61eb721a5e112d164df40dfa501acd7929407914) Thanks [@devin-ai-integration](https://github.com/apps/devin-ai-integration)! - Document `gasUsed` semantics and per-call propagation without changing behavior.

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

- Updated dependencies [[`2c76ea5`](https://github.com/morpho-org/sdks/commit/2c76ea50ee1f29d2c3a5a74f9bddd9e34910378a)]:
  - @morpho-org/morpho-ts@2.9.0
  - @morpho-org/blue-sdk@6.5.0

## 4.1.2

### Patch Changes

- [#865](https://github.com/morpho-org/sdks/pull/865) [`2aeb19d`](https://github.com/morpho-org/sdks/commit/2aeb19ddf2e727ed544e47416660b06b14b57e1c) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - fix(evm-simulation): detect native ETH retained by bundler3 on the Tenderly backend

  `assertNoBundlerRetention` only inspected parsed `Transfer` logs, so native ETH
  retained by a bundler3 address slipped through the guard on the Tenderly primary
  backend — native ETH emits no event log, and Tenderly derives it into
  `assetChanges` rather than synthetic transfer logs (Cantina finding 1440).

  The retention check now also reads native ETH from `assetChanges` (the
  cross-backend source of truth), while ERC20/WETH retention keeps coming from
  transfer logs. Native transfer logs (the `eth_simulateV1` synthetic sentinel)
  are only used as a fallback for bundler addresses absent from `assetChanges`, so
  native moves are never double-counted on `eth_simulateV1`.

## 4.1.1

### Patch Changes

- [#862](https://github.com/morpho-org/sdks/pull/862) [`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Fix published CJS/ESM package entrypoint metadata so legacy main/type resolution and conditional exports point at built files.

- Updated dependencies [[`5a39d63`](https://github.com/morpho-org/sdks/commit/5a39d6314afb5a8a236242090ec3c40623aebf57)]:
  - @morpho-org/blue-sdk@6.3.1

## 4.1.0

### Minor Changes

- [#803](https://github.com/morpho-org/sdks/pull/803) [`7157a55`](https://github.com/morpho-org/sdks/commit/7157a5526af51fe7fc817f39e2cc4a799b3ae483) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Enable `traceTransfers` on the `eth_simulateV1` backend so native-ETH moves — including ETH moved through internal calls (e.g. a `WETH.withdraw` refund) — are captured in `assetChanges`. The node synthesizes native transfers as `Transfer` logs from the native sentinel, which `parseTransfers` normalizes to viem's `ethAddress`. Native ETH is now derived entirely from these logs instead of the top-level transaction `value`, closing the prior coverage gap where the `eth_simulateV1` path missed internally-moved ETH (Tenderly already reported it). Both backends now report the full net native-ETH delta.

  The sender ETH balance override now uses half of `uint256` instead of the `uint256` ceiling, leaving headroom for inbound native ETH. Pinning the sender at `maxUint256` overflowed the recipient balance whenever the simulated calls paid native ETH back to the sender (e.g. a `WETH.withdraw` refund), reverting the value transfer.

### Patch Changes

- [#841](https://github.com/morpho-org/sdks/pull/841) [`1848eb4`](https://github.com/morpho-org/sdks/commit/1848eb47e794acbf50eedd4a10eb51fee8576a1b) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Add Robinhood Chain (chain id 4663) to the shared chain and address registries.

  Register the `ChainId.RobinhoodMainnet` enum member, its explorer/native-currency metadata, and its era-2 Morpho Blue, AdaptiveCurveIrm, Bundler3, VaultV2, adapter-factory, registry, oracle-factory, pre-liquidation-factory, and wrapped-native addresses (sourced from the `morpho-org/deployments` address book).

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entry.

- [#828](https://github.com/morpho-org/sdks/pull/828) [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add World Chain USDC with permit version 2 support to the shared address registry.

  Normalize fallback Circle permit token address checks so known USDC/EURC addresses use permit domain version `"2"` regardless of caller-provided address casing.

  Patch maintained packages with direct runtime dependencies on `@morpho-org/morpho-ts` so their latest releases resolve the new registry entry.

- [#712](https://github.com/morpho-org/sdks/pull/712) [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4) Thanks [@0xbulma](https://github.com/0xbulma)! - Move shared Blue and Midnight SDK primitives to `@morpho-org/morpho-ts`: chain metadata, address/deployment registries, fixed-point math helpers, shared bigint types, typed registry/math errors, `ORACLE_PRICE_SCALE`, `assertNonNegative`, and `_try`.

  Expose shared ABI literals through `@morpho-org/morpho-ts/abis` so root utility imports do not load the ABI table.

  Model addresses as a unified flat Morpho registry so Blue and Midnight addresses live on the same chain entry and resolve through the protocol-agnostic `getChainAddresses`, `getChainAddress`, and `registerCustomAddresses` helpers.

  Keep `@morpho-org/blue-sdk` compatible by re-exporting the extracted chain, address, math, `_try`, and error surfaces from `@morpho-org/morpho-ts`, and remove the now-unused lodash registry merge dependencies from `@morpho-org/blue-sdk`.

  Expose the shared address registry helpers and registry types through `@morpho-org/morpho-sdk` so integrators can import the cross-protocol address surface from the main SDK package.

  Update maintained dependents of `@morpho-org/blue-sdk` and `@morpho-org/morpho-ts`, including peer dependents, so published packages resolve the extracted shared primitives used by the Blue SDK compatibility layer.

- [#848](https://github.com/morpho-org/sdks/pull/848) [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Update Midnight ABI/hash helpers and register Base Midnight deployment addresses.

- Updated dependencies [[`1848eb4`](https://github.com/morpho-org/sdks/commit/1848eb47e794acbf50eedd4a10eb51fee8576a1b), [`830c27e`](https://github.com/morpho-org/sdks/commit/830c27ecfde39d371f406475e3a7edb79ae41da1), [`93f0c1a`](https://github.com/morpho-org/sdks/commit/93f0c1a2f923d0047c421049f7ffab8f0d66d0c4), [`8baeac7`](https://github.com/morpho-org/sdks/commit/8baeac71ff62689407b5f9bf2fcb839326de0bcb)]:
  - @morpho-org/morpho-ts@2.7.0
  - @morpho-org/blue-sdk@6.3.0

## 4.0.1

### Patch Changes

- [#752](https://github.com/morpho-org/sdks/pull/752) [`229fa2e`](https://github.com/morpho-org/sdks/commit/229fa2ed33e2a55fc597dca96220ec4666fc481c) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add Morph and MegaETH chain metadata, deployment addresses, deployment block lower bounds, and wrapped-native mappings.

  Patch maintained packages that depend directly on `@morpho-org/blue-sdk` so their latest releases resolve the new address registry.

- [#792](https://github.com/morpho-org/sdks/pull/792) [`bbec0e8`](https://github.com/morpho-org/sdks/commit/bbec0e8a8784dd8438ec510cd7f79c4f91386c81) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Warn, but do not block, when a simulated bundle sweeps a pre-existing bundler balance.

- Updated dependencies [[`229fa2e`](https://github.com/morpho-org/sdks/commit/229fa2ed33e2a55fc597dca96220ec4666fc481c), [`fab0186`](https://github.com/morpho-org/sdks/commit/fab018666faef372a7f695edcd4b54e658f73118)]:
  - @morpho-org/blue-sdk@6.2.0

## 4.0.0

### Major Changes

- [#764](https://github.com/morpho-org/sdks/pull/764) [`c3d62ba`](https://github.com/morpho-org/sdks/commit/c3d62ba42f87e1930f721c1ce91a98944288f2f5) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Harmonize `assetChanges` across both simulation backends into a single canonical
  shape, exposed as `SimulationResult.assetChanges`.

  - New exported types: `AssetChange` (`{ token, symbol?, decimals?, diff }`, a
    single asset's net delta; native ETH uses viem's `ethAddress` sentinel as
    `token`) and `AccountAssetChanges` (`{ account, changes }`). `assetChanges` is
    now the net per-token balance change **grouped by account** over the whole
    bundle — the sender and every counterparty (the zero address is kept for
    mints/burns), sorted by address for deterministic, cross-backend output.
  - `eth_simulateV1` derives `assetChanges` from the emitted transfer logs plus
    native ETH from each transaction's top-level `value` (payer debited, recipient
    credited, under `ethAddress`); previously `assetChanges` was Tenderly-only and
    lost on the fallback path. Native ETH moved through internal calls (e.g. a
    `WETH.withdraw` refund) emits no log and is not captured on the fallback path —
    use Tenderly for full native-ETH accounting.
  - Tenderly's per-transfer `assetChanges` payload is now schema-validated and
    reduced to the same `AccountAssetChanges[]`.

  **Breaking:** the opaque per-call `SimulationCall.assetChanges?: unknown` field is
  removed. Read the bundle-level `SimulationResult.assetChanges` instead.

## 3.0.0

### Major Changes

- [#754](https://github.com/morpho-org/sdks/pull/754) [`e17a050`](https://github.com/morpho-org/sdks/commit/e17a0507ceaa348ec23e4f6884441723c080a7bf) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Remove the address screening surface. The `screenAddresses` function, the `AddressScreeningError` class, and the bundled static sanctioned-addresses list are no longer exported. Callers that need compliance screening should run it externally on the `simulationTxs` and `transfers` returned by `simulate()`.

- [#756](https://github.com/morpho-org/sdks/pull/756) [`ea25f7f`](https://github.com/morpho-org/sdks/commit/ea25f7fcad8f82bb59a7ab0edbc2867ebb908aaf) Thanks [@Foulks-Plb](https://github.com/Foulks-Plb)! - Replace the Tenderly REST API backend with the Tenderly Node RPC
  (`tenderly_simulateTransaction` and `tenderly_simulateBundle`).

  - `TenderlyRestConfig` is removed; use `TenderlyRpcConfig` (`{ rpcUrl }`)
    embedded per-chain in `ChainSimulationConfig`. The chain-level type is now
    a discriminated union enforcing at least one of `tenderlyRpc` (primary) or
    `simulateV1Url` (fallback).
  - `SimulationConfig.tenderlyRest` (and its `supportedChainIds`) is removed —
    Tenderly support is declared per chain.
  - The `shareable` option on `simulate()` and the `tenderlyUrl` field on
    `SimulationResult` are removed; Tenderly Node RPC has no persistence /
    shareable-URL concept.

### Patch Changes

- [#746](https://github.com/morpho-org/sdks/pull/746) [`401cf32`](https://github.com/morpho-org/sdks/commit/401cf3244b32fcb00f6c7676b2a43e34a0283cad) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Add Arc chain metadata, deployment addresses, deployment block lower bounds, and native-token mapping.

  Patch maintained packages that depend directly on `@morpho-org/blue-sdk` so their latest releases resolve the new address registry.

- Updated dependencies [[`401cf32`](https://github.com/morpho-org/sdks/commit/401cf3244b32fcb00f6c7676b2a43e34a0283cad), [`738421e`](https://github.com/morpho-org/sdks/commit/738421e4a428ce361d2fe551746b0c406a0fe31f), [`6d59b5a`](https://github.com/morpho-org/sdks/commit/6d59b5abdcdab7f5da3df826ea4556899a5b765d), [`43e6cfc`](https://github.com/morpho-org/sdks/commit/43e6cfcf7eaab0355dccbe3f9f55c59cdac72f0a)]:
  - @morpho-org/blue-sdk@6.1.0
  - @morpho-org/morpho-ts@2.6.0

## 2.0.2

### Patch Changes

- [#742](https://github.com/morpho-org/sdks/pull/742) [`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7) Thanks [@Rubilmax](https://github.com/Rubilmax)! - Fix npm source metadata by publishing full repository URLs and monorepo package directories.

- Updated dependencies [[`25ba440`](https://github.com/morpho-org/sdks/commit/25ba440e708a95770959af425f60ce82fdc553c7)]:
  - @morpho-org/blue-sdk@6.0.1
  - @morpho-org/morpho-ts@2.5.3

## 2.0.1

### Patch Changes

- Updated dependencies [[`c9796ab`](https://github.com/morpho-org/sdks/commit/c9796ab033c7fe3ac7241542f3b1a85d17e9b987)]:
  - @morpho-org/blue-sdk@6.0.0

## 2.0.0

### Major Changes

- [#635](https://github.com/morpho-org/sdks/pull/635) [`bb6d04a`](https://github.com/morpho-org/sdks/commit/bb6d04a0dd42666b29e79dd4c728810d500cafba) Thanks [@jinmel](https://github.com/jinmel)! - `SimulationResult` now carries per-transaction backend output and transfers
  include the originating transaction index.

  - New required field `calls: readonly SimulationCall[]` —
    `calls[i]` corresponds 1:1 with `simulationTxs[i]` and exposes the raw
    `logs`, `status`, `returnData`, `gasUsed`, and (Tenderly only) `assetChanges`
    for that transaction.
  - New required field `txIdx: number` on every `Transfer` — index into
    `simulationTxs` of the emitting transaction.
  - Removed the lossy top-level `assetChanges?: unknown` field. Use
    `calls[i].assetChanges` (per tx) instead. The previous top-level field
    only surfaced the last transaction's payload in bundle simulations.
  - New public type exports: `RawLog`, `SimulationCall`.
  - `SimulationResult.simulationTxs` and `SimulationResult.transfers` are now
    `readonly` arrays.

  **Migration:** consumers reading `result.assetChanges` should switch to
  `result.calls.at(-1)?.assetChanges`, or iterate `result.calls`
  when bundle-wide visibility is needed. Consumers reading `result.transfers`
  gain `txIdx` automatically; mapping a transfer back to its tx is
  `result.simulationTxs[transfer.txIdx]`.

### Patch Changes

- [#648](https://github.com/morpho-org/sdks/pull/648) [`1481e91`](https://github.com/morpho-org/sdks/commit/1481e91fd7e3382145b22d98c5156887c2b6496e) Thanks [@prd-carapulse](https://github.com/apps/prd-carapulse)! - Refresh packages that need a release after direct dependency, peer dependency, or source compatibility changes.

  - Update direct runtime dependency ranges for packages using `@noble/hashes`, `zod`, `@velora-dex/sdk`, `mutative`, `viem-deal`, and `viem-tracer`.
  - Widen React and TypeScript peer ranges in the Wagmi adapters only where the updated development dependencies require it, while preserving the previous lower-bound support.
  - Keep the SDK source compatible with the refreshed toolchain and libraries, including TypeScript 6, `@noble/hashes` 2.x subpath imports, TanStack Query/Wagmi inference changes, and viem error formatting; related tests/assertions were updated to match the refreshed dependencies.

- Updated dependencies [[`9dce8b7`](https://github.com/morpho-org/sdks/commit/9dce8b7047266badf7c7c813074a08f51ccb8c0a), [`1481e91`](https://github.com/morpho-org/sdks/commit/1481e91fd7e3382145b22d98c5156887c2b6496e)]:
  - @morpho-org/blue-sdk@5.23.3
