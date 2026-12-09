# `types/`

Centralized type definitions and error classes. Barrel-exported via `index.ts`. Inherits [`packages/morpho-sdk/AGENTS.md`](../../AGENTS.md).

## Core types

- `BaseAction<TType, TArgs>` — discriminated union base, keyed on `type`.
- `Transaction<TAction>` — immutable `{ to, value, data, action }`. Returned from every action; deep-frozen.
- `Requirement` / `RequirementSignature` — prerequisite signing flow for ERC-2612, Permit2
  SignatureTransfer, and Morpho authorization.
- `ActionOutput` — lazy entity output with `getRequirements()` plus synchronous `buildTx(...)`.
- `Metadata` — optional `{ origin, timestamp? }` for calldata tracing.
- `BundlesFundingArgs` — exclusive `{ amount } | { nativeAmount }` funding used by fixed BlueBundlesV1 and VaultBundlesV1 calls.
- `AssetsOrSharesArgs` — discriminated union `{ assets } | { shares }`. Used by withdraw (supply-side).
- Repay funding is expressed with the operation-specific `repayAssets` / `repayShares` inputs, mutually exclusive (`repayShares = maxUint256` requests a saturated full repay); the entity surface pairs them with a `maxRepayAssets` funding cap and optional `nativeAmount`, deriving every amount from live market state, and the flat action arg shapes (the internal, non-exported `BlueRepayWithdrawCollateralActionArgs`) carry the pre-resolved `{ repayAssets, repayShares, maxRepayAssets, collateralAssets, maxLtv }` so the action does no arithmetic. The former `RepayAmountArgs` / `RepayActionAmountArgs` shapes were removed with the BlueBundlesV1 migration.
- `MarketParams` — Morpho Blue market params (`loanToken`, `collateralToken`, `oracle`, `irm`, `lltv`).
- `BlueAuthorizationAction` — used for `morpho.setAuthorization()` prerequisite transactions.
  Blue writes authorize BlueBundlesV1.
- `Midnight*Action` — Midnight fixed-rate action metadata for bundled taker flows, direct collateral/credit flows, maker-offer submission, and maker prerequisite transactions.

## Shared liquidity (`sharedLiquidity.ts`)

- `VaultV2BlueReallocation` — BluePublicAllocator vault/source/target-adapter/assets/WAD-scaled-penalty input; maps 1:1 to `reallocate()` or `allocateFromIdle()` while deriving target market params from the enclosing Blue action.
- `VaultV2BluePublicAllocatorOptions` — canonical Vault V2 discovery and planner options for timestamp, enablement, vault allowlisting, friendly source-market utilization, and the maximum proportional penalty.

## Errors (`error.ts`)

One class per error case. Never throw a generic `Error` from SDK source.

- **Generic input bounds:** `NegativeInputError` for values that must be non-negative, `NonPositiveInputError` for values that must be positive, and `InputExceedsMaxError` for protocol upper bounds such as BluePublicAllocator's `uint128` assets and WAD-scaled `uint64` penalty. `InvalidBigIntInputError` rejects a missing or non-bigint value before those range checks, and `NonBooleanInputError` a missing or non-boolean flag such as a leverage reallocation's `fromIdle`. All expose the invalid `field` and `value`; reuse them across Vault, Blue, and Midnight instead of adding operation-specific scalar-bound errors.
- **Market-specific:** `BorrowExceedsSafeLtvError`, `MissingMarketPriceError`, `NativeAmountOnNonWNativeAssetError`, `MutuallyExclusiveWithdrawAmountsError`, `WithdrawExceedsSupplyError`, `WithdrawSharesExceedSupplyError`.
- **Reallocation-specific:** `InvalidVaultV2BlueReallocationShapeError` when a reallocation entry passed to a high-level Blue write is not a valid Vault V2 reallocation, `InvalidReallocationAddressError` for malformed BluePublicAllocator vault or adapter addresses, `InvalidReallocationSourceTypeError` for an absent, incomplete, or unknown BluePublicAllocator source, `InconsistentReallocationPenaltyError` for conflicting penalties on one vault, `ReallocationWithdrawalOnTargetMarketError`, and `ReallocationWithdrawExceedsMarketSupplyError`.
- **Leverage (`leverageError.ts`):** every ZeroExLeverageBundlesV1 refusal extends one of three abstract bases, so a caller picks its fallback from the base: `ZeroExQuoteError` (fetch a new quote, except for the eight refusals a new quote alone does not clear, which callers check before the base: `ZeroExExactOutputUnsupportedError`, which offers the no-swap exits, `ZeroExQuoteNoLiquidityError`, which offers a smaller amount or the no-swap exits, `ZeroExQuoteRequestError`, which a retry clears only when `status` is `null` (no response, or a 2xx response whose body failed to download), 429 or 5xx, and never after the caller's own abort signal fired, `ZeroExUnknownSwapKindError`, which needs a valid action kind, `ZeroExInvalidTxOriginError`, which needs a valid `txOrigin`, and `ZeroExSwapFeePctExceededError`, `ZeroExSwapFeePrecisionError` and `ZeroExSwapFeeRecipientMissingError`, which need a valid integrator fee rate or recipient; the `ZeroExQuoteError` JSDoc example shows the order; `ZeroExSettlerPausedError` and `ZeroExSettlerNotOfficialError` are never thrown by the builders, and the evm-simulation 0x Settler registry check reports the same conditions as non-blocking `ZERO_EX_SETTLER_UNVERIFIED` entries in `report.warnings` with `reason` `"paused"` or `"notOfficial"`, never as instances of these classes), `LeverageLimitError` (offer a no-swap exit, a smaller action or a new quote, except for five refusals callers check before the base: `LeverageSlippageAboveLimitError`, where the SDK ceiling depends on neither the size nor the quote, so the caller lowers the slippage to `error.max` or less and builds again, fetching a new quote only if the action swaps, `LeverageCloseEmptyPositionError`, where the position has nothing to close, so no fallback applies, `LeverageCloseWithoutDebtError`, where the position has collateral but no debt, so the fallback is `withdrawCollateral`, `LeverageUnsupportedChainError`, where only the no-swap actions can apply, and only if Blue is available on the chain, and `LeverageOraclePriceUnavailableError`, where a smaller action or a new quote fails the same way: a Lever reads the leverage data again once the oracle answers, a Delever or a Close offers only the no-swap exits; the `LeverageLimitError` JSDoc example shows the order) and `LeverageReallocationError` (change or drop the reallocations; callers also catch the reused `InconsistentReallocationPenaltyError`, `ReallocationLoanTokenMismatchError` and `ReallocationWithdrawalOnTargetMarketError`, which extend `Error` directly, the same way, as the `LeverageReallocationError` JSDoc example shows). Add a new leverage refusal under one of them; concepts that already have a class keep it (`RepayExceedsDebtError`, `ExpiredDeadlineError`, `NonPositiveInputError`). `ExpiredLeverageDeadlineError` extends `ExpiredDeadlineError`, outside the three bases: its fallback is to read the leverage data again and rebuild, fetching a new 0x quote for the rebuilt action. Input-shape errors are not refusals and stay outside the bases: an error that rejects an argument shape the caller builds (an unknown operation tag, or an amount that is not a `bigint`) extends `Error` and lives in `error.ts` beside the generic input-bound errors (`InvalidBigIntInputError`, `InvalidLeverageOperationError`), never in `leverageError.ts`, whose only direct `Error` subclasses are the three bases; no base's fallback fits a caller bug. `ZeroExUnknownSwapKindError`, `ZeroExInvalidTxOriginError` and the three fee-input errors (`ZeroExSwapFeePctExceededError`, `ZeroExSwapFeePrecisionError`, `ZeroExSwapFeeRecipientMissingError`) are the exceptions: they reject an argument the caller builds, but they extend `ZeroExQuoteError` because the quote fetch throws them beside its other refusals, and callers check them first in that branch. Keep them under `ZeroExQuoteError` and add no duplicate class in `error.ts`. Malformed data inside a 0x quote is still a refusal and goes under its base (`ZeroExQuoteMalformedCalldataError` under `ZeroExQuoteError`). A leverage limit or builder check refuses a missing or non-`bigint` field with `InvalidBigIntInputError` before any bound or policy check on it, so a caller's type mistake is never reported as a bound violation or as a raw `TypeError`. The leverage requirement helpers are the one exception: they check a whole operation the caller assembles, so a missing or unknown operation and a Lever amount, approval amount or allowance that is not a `bigint` all throw `InvalidLeverageOperationError`, never `InvalidBigIntInputError`.

## Adding a new operation

1. Add the action interface here, extending `BaseAction<TType, TArgs>`.
2. Extend the `TransactionAction` union.
3. Reuse the generic input-bound errors for scalar validation; add a dedicated class in `error.ts` only for a distinct domain failure mode.

   The unaudited Midnight adapter actions skip the public placement in steps 1 to 3: their action
   types and errors live under `src/unaudited`, outside `TransactionAction`. See
   [this exception](../../../../docs/EXCEPTIONS.md#unaudited-midnight-adapter-actions-outside-transactionaction).

4. Mark all properties `readonly`.
5. Add [EVM simulation](../../../evm-simulation/AGENTS.md) support in the same PR. Add a fork test in
   [`evm-simulation/test/e2e/`](../../../evm-simulation/test/e2e/) that builds the SDK transaction
   and checks that `simulate` returns `ok: true`. The `sendE2eSimulated` helper already checks this.
   Derive operation limits with `toSimulationLimits`. Use `limits: "none"` only when no operation
   in the simulated bundle needs limits.
