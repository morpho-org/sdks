# `packages/morpho-sdk/`

Transaction builders for VaultV1, VaultV2, Blue, and Midnight, plus shared requirement helpers used by protocol flows. Subfolders carry the layer-scoped detail; this file is the package overview + glossary.

> Repo-wide architecture, type, test, doc and release rules apply per the [root `AGENTS.md`](../../AGENTS.md). Subfolder rules: see each `src/<layer>/AGENTS.md`.

> **Dependency facade:** apply root §4 on every `blue-sdk`, `blue-sdk-viem`, or `midnight-sdk` surface change. Canonical raw upstream names live under `/blue/{abis,addresses,constants,entities,errors,fetch,types,utils}` and `/midnight/{abis,constants,entities,errors,fetch,types,utils}`; Midnight has no address surface. The corresponding unprefixed facade qualifies protocol-specific names with `Blue` or `Midnight` and keeps shared infrastructure unqualified. Extend these categories only where an equivalent facade already exists; do not add parity-only upstream internals.

> **TransactionPlan:** the public API and stored plan types are experimental during beta; breaking changes follow the scoped [experimental TransactionPlan exception](../../docs/EXCEPTIONS.md#experimental-transactionplan-apis). Existing entity flows remain the recommended stable path during the shadow-mode rollout. Plans never use Permit2, and the SDK never signs; see [TransactionPlan format ADR](../../docs/adrs/ADR-2026-11-04-transaction-plan-format.md).

> **Deprecated subpath:** `@morpho-org/morpho-sdk/unaudited` keeps the previous synchronous order handles and optional snapshots for compatibility, sharing the encoders, checks, ABI and errors with the new entry points. Add no new symbols to it; it is removed in the next major. See [ADR-2026-12-28-midnight-adapter-bundle-price-limits](../../docs/adrs/ADR-2026-12-28-midnight-adapter-bundle-price-limits.md).

## Architecture

`Client → Entity → Action`. Dependencies point one way; lower layers never reach back into higher ones.

| Layer                             | Reads state? | Encodes calldata?                                                 | Async? | Returns                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------- | ------------ | ----------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Client**                        | no           | no                                                                | no     | factory for entities                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Entity**                        | yes (RPC)    | no                                                                | yes    | lazy `{ buildTx, getRequirements }`                                                                                                                                                                                                                                                                                                                                                                                      |
| **Action**                        | no           | yes                                                               | **no** | deep-frozen `Transaction`                                                                                                                                                                                                                                                                                                                                                                                                |
| **Internal reads** (`src/reads/`) | yes (RPC)    | no                                                                | yes    | validated data shared by Entity and TransactionPlan flows, never handles or requirements; the one public export is `fetchZeroExQuote`, the leverage flow's HTTP boundary to the 0x API, which verifies the 0x response signature by default (INV-18); its `unsafeSkipSignatureVerification` opt-out is the scoped [0x signature opt-out exception](../../docs/EXCEPTIONS.md#0x-response-signature-opt-out-in-morpho-sdk) |
| **Helpers**                       | no           | encode-only helpers (ABI-only); validators and constants are pure | no     | per-function contract                                                                                                                                                                                                                                                                                                                                                                                                    |

Cross-layer leaks (entities encoding calldata, actions reading state, helpers depending on entities) are an API design failure, not an implementation detail. Redesign the boundary; do not add a shortcut.

- `morphoViemExtension()` rides on top of a viem client the integrator owns, exposing a stateless `morpho` namespace under `client.morpho` plus readonly options. No `init()`, no cache, no warm-up — those couple us to a host runtime and break statelessness.
- **Entity flows are stateless: no in-memory state may be shared between `getRequirements()`/`sign()` and `buildTx()`.** An `ActionOutput` must not close over a mutable cache (a `Map`, `Set`, array, or object mutated during signing) that `buildTx` later reads. Everything `buildTx` needs must be derivable from the arguments it is handed — including the payloads and derived data carried on the `RequirementSignature` objects passed to it. This keeps `prepare-on-instance-A → finalize-on-instance-B` (and serialize-then-resume) flows correct: the signature is the transport, not a shared closure. If a builder needs a value that only signing can compute (e.g. an encoded offer-root payload), put it on the signature's `args`, not in a side Map. The only mutable binding a handle may hold is an in-flight `getRequirements()` promise shared between concurrent callers and cleared on settlement; `buildTx` never touches it. Decision and acceptance checklist: [`ADR-2026-09-23-stateless-entity-flows`](../../docs/adrs/ADR-2026-09-23-stateless-entity-flows.md); every flow that consumes a signature carries a cross-handle test (prepare on A, finalize identically on a fresh B).
- **The entity flow and the TransactionPlan preparer of an action agree:** same calls, amounts and refusals for the same request. A change to one makes the same change in the other, preferably in a helper both call. The PR explains any difference it leaves. A refusal missing from one path, an extra or reordered call, or a larger or looser amount, allowance or limit also needs an ADR or `docs/EXCEPTIONS.md` entry accepted earlier, except a new call tracked under `KNOWN_DIFFERENCES` (see [Tests](#tests)) whose ticket names that call, when the other path has no call with the same target, function and spender.
- Actions and transaction builders are synchronous and pure: no `async`, clocks, randomness, network reads, or signing (root §2 rule 3). Every returned `Transaction` is `deepFreeze`d.
- Adding or modifying an action or transaction builder must include the corresponding updates in both [`evm-simulation`](../evm-simulation/AGENTS.md) and [`calldata-verifier`](../calldata-verifier/AGENTS.md) (the decoder) in the same PR.
- No lint rule bans cross-layer imports or `async` in actions; both are review-time rules and binding regardless.

> Applied by personas: [`module-api-architecture`](../../.agents/pr-review-engine/agents/module-api-architecture.md) (layering, matching build paths), [`web3-security`](../../.agents/pr-review-engine/agents/web3-security.md) (Action-layer purity), [`test-coverage`](../../.agents/pr-review-engine/agents/test-coverage.md) (cross-handle statelessness tests, and the drift tests under [Tests](#tests)).

## Routing summary

- **VaultV1 and VaultV2 writes** route directly through the registered VaultBundlesV1 entrypoints:
  `deposit` enforces `maxSharePrice`, while `withdraw` / `redeem` burn the submitting account's
  approved shares. Vault V1 `migrateToV2` exits the source before enforcing the destination Vault V2
  `maxSharePrice`. Deposit funding supports exclusive ERC-20 or native input; exits use unlimited
  vault-share approvals or permits when the existing allowance is insufficient, and reuse any
  larger allowance. Vault V2 `forceRedeem` still uses `multicall` with
  caller-supplied `forceDeallocate` calls before the final redeem. Vault V2 `forceWithdraw` and
  VaultV1/V2 `inKindRedeem` handles validate their supplied snapshots eagerly and call the standalone
  VaultExitBundlesV1 periphery directly; `forceWithdraw` additionally derives its own
  `minSharePriceE27` bound and needs no caller-supplied deallocations. Optional RPC-backed pre-flight
  checks run only when the caller awaits `getRequirements()`; pure actions and `buildTx()` remain
  synchronous.
- **Blue writes** stay on `client.morpho.blue(marketParams, chainId)` and preserve the established
  high-level methods: `supply`, `withdraw`, `supplyCollateral`, `borrow`,
  `supplyCollateralBorrow`, `repay`, `withdrawCollateral`, `repayWithdrawCollateral`, and
  `refinance`. They map to the five registered `BlueBundlesV1` entrypoints directly; there is no
  `client.morpho.blueBundlesV1(...)` or route flag. Token
  approvals, ERC-2612 permits, and Morpho authorization therefore
  target BlueBundlesV1. Blue
  write calls accept no share-price bounds or `slippageTolerance` input. Optional write
  reallocations are Vault V2 BluePublicAllocator calls only.
  `withdrawBuyCallback` is the one direct Morpho Blue call: a BlueBuyCallback's owner withdraws
  the callback's whole supply position to their wallet with `withdraw(..., onBehalf = callback,
  receiver = owner)`, because BlueBundlesV1 cannot act for the callback.
  `lever` is another exception: it calls ZeroExLeverageBundlesV1, which is both its token spender
  and its Morpho authorization operator.
  `delever` is another exception: it calls ZeroExLeverageBundlesV1, and its Morpho authorization
  names that bundle.
  `close` also targets ZeroExLeverageBundlesV1: it repays the debt by swapping collateral through 0x
  and names that bundle in its Morpho authorization.
- **Midnight paths** expose lazy action outputs under `client.morpho.midnight(chainId)`. Fixed-rate taker flows route through MidnightBundlesV2 with an assets or units target; `takeRepayWithdrawCollateral` is a reduce-only buy that repays debt via borrow-side offers, repays the remainder directly when `repayEnabled` is set, then withdraws collateral to `collateralReceiver`. `repayWithdrawCollateral` routes through a reduce-only MidnightBundlesV2 buy with `repayEnabled` and no offer fills (assets-target entrypoint for an `assets` repay, units-target with `targetUnits = maxUint256` for a `full` repay); `withdrawCollateral` and `redeem` route directly through Midnight. `supplyCollateral` routes directly through Midnight; `supplyCollateralWithNative` requires a positive `nativeAmount` and a deadline and uses `MidnightBundlesV2.midnightBundlesV2CancelAndMake` with approval for the full collateral pull to the bundle and Midnight authorization of the bundle. Both entity routes credit `accountAddress`; the low-level direct builder also accepts an `onBehalf` that has authorized the sender. `supplyCollateralBatch` and `withdrawCollateralBatch` route through one Midnight core `multicall` of those direct collateral calls. `cancelOffers` is a direct Midnight call on every chain with a Midnight deployment and never targets MidnightBundlesV2: one group encodes a bare `setConsumed(group, maxUint128, accountAddress)`, never wrapped, so a wallet policy can allow it by method name, and two or more groups encode one Midnight core `multicall` of those calls; it returns no requirements (decision record: [`ADR-2026-11-17-midnight-direct-offer-cancellation`](../../docs/adrs/ADR-2026-11-17-midnight-direct-offer-cancellation.md); its v10 retyping without a deprecation period is the scoped [`cancelOffers` exception](../../docs/EXCEPTIONS.md#midnight-canceloffers-retyping-in-morpho-sdk-v10)). The `makeLend`/`makeBorrow`/`makeWithdraw`/`makeRepay`/`supplyCollateralMakeBorrow`/`supplyBlueMakeLend` maker flows route through MidnightBundlesV2 on every chain with a registered `midnightBundlesV2`; native funding also needs a registered wNative, which Alpen lacks. Maker flows accept PriceRatifierV1 or RateRatifierV1 trees and publish the root and payload in one transaction for `msg.sender`; `makeBorrow` takes no collateral, while `supplyCollateralMakeBorrow` requires it. Each maker flow shares the internal encoder with the validating standalone `midnightCancelAndMake` wrapper. `makeWithdraw` and `makeRepay` require reduce-only sell and buy offers, then share the borrow-side and lend-side publication logic of `makeBorrow` and `makeLend`, which reject reduce-only offers. Both preserve the supplied tree and publish resting exits without executing a fill. `setBlueFallbackRolling` and `roll` map 1:1 to `BlueFallbackRolling.setConfig` and `roll`, with no default window or incentive and no position checks: `setBlueFallbackRolling` returns the missing Midnight and Morpho Blue authorizations of `BlueFallbackRolling` as requirements when `enabled` is true (none when false), and `roll` returns none; `getMidnightRollBlueMarketParams` derives the Blue market that matches a Midnight collateral. Requirement helpers under `src/actions/requirements/midnight` resolve Midnight authorization and token-pull requirements.
- **Bundle composition, native wrapping, and reallocation rules** are canonical in [`src/actions/AGENTS.md`](./src/actions/AGENTS.md).

## Tests

Per root §5, unit tests are colocated as `src/**/*.test.ts`. Fork and integration tests are named `*.integration.test.ts` and live under `packages/morpho-sdk/test/`; test-only helper units stay beside their helper there. Use parameterized fixtures (`randomMarket(...)`); never weaken assertions to make a test pass.

Past production failures on money paths each keep one file under `test/regressions/`: `*.integration.test.ts` on a fork, `*.test.ts` in the unit project (root §5).

Security invariants are tests (root §5): deposit routing, inflation-attack guard, LLTV buffer, bounded slippage, `chainId` validation, authorization, accounting, bounded referral fees, and the Midnight maturity buffer each keep an `[INV-NN]`-tagged test that fails if the invariant is removed. [`SECURITY.md`](../../SECURITY.md) holds the table.

A new or changed limit constant, wherever it is defined, that must still hold when the transaction executes needs a drift test, titled with the constant in brackets; [`test/drift/README.md`](./test/drift/README.md) says how to write one and which limits need none.

Every exported builder needs a fixture in `test/fixtures/builders/`: `test/determinism/builders.test.ts` lists the builders from the package's types, runs each at one explicit time, then again under another device clock and random seed, in the same SDK instance and in a freshly loaded one, and fails when the bytes differ or a fixture is missing. Its `CLOCK_READERS` tracks the builders that still read the device clock when given a time; never add one whose own code could use that time instead.

`test/corpus/calldata/` stores each action's inputs, calls and typed data, one JSON file per action. `test/corpus/calldata.test.ts` fails when the entity method or the plan preparer gives anything else, or when an action has no file; the calldata verifiers' tests read the same files. When a calldata change is intended, run `bun run calldata-corpus:update`, then `bun packages/calldata-verifier-go/generate-snapshot.ts`, and review the JSON diff. CI never rewrites the corpus. A call marked `only` is made by one of the two paths: `KNOWN_DIFFERENCES` tracks those actions, and no other may be added without a ticket.

`test/corpus/summaries/` says in words what each stored action asks for: permissions given, taken back and left open, then token, position and limit changes, then every argument. The same command regenerates it, so a PR that changes calldata shows the effects before and after in its own diff: read those files first. Never edit one by hand. `test/corpus/summaries.test.ts` fails when a summary doesn't match its stored calls. Summaries read the stored calls and typed data only, never the inputs. When it reports `NO EFFECT RULE`, describe the new function in `test/helpers/calldataSummary/effects.ts` from the contract at the commit its ABI is pinned to.

## Glossary

Protocol terms used across this package's docs and JSDoc:

### Contracts and adapters

- **Blue / Morpho Blue** — Morpho's immutable, **variable-rate** lending primitive (formerly called "MarketV1" in this SDK). Each market is an isolated pair whose borrow rate floats with utilization, driven by the market's IRM. A market is identified by `MarketParams { loanToken, collateralToken, oracle, irm, lltv }`. Exposed via `client.morpho.blue(marketParams, chainId) → MorphoBlue`. This is the canonical definition of "Blue" for the whole package; other docs link here rather than redefine it.
- **VaultV1 / MetaMorpho** — ERC-4626 vault layered on top of Blue.
- **VaultV2** — successor vault with adapter-based liquidity routing and `forceDeallocate`.
- **BlueBundlesV1** — the protocol-owned periphery called directly by the high-level Blue
  write methods. It owns operation ordering, token pulls, optional native wrapping, Morpho
  authorization consumption, referral fees, refunds, and BluePublicAllocator execution.
- **VaultBundlesV1** — standalone protocol-owned fixed periphery for VaultV1/VaultV2 deposits,
  asset withdrawals, share redemptions, and V1-to-V2 migration. Deposits approve or permit the
  gross underlying assets to VaultBundlesV1 (ERC-2612 permits or ERC-20 approvals), which pulls
  those assets, deducts any referral fee, and enforces `maxSharePrice`. Withdrawals and redemptions
  burn the transaction sender's vault shares and pay the net assets to that sender; asset
  withdrawals require a vault-share allowance at least as large as the SDK-derived share amount.
  Insufficient allowances are raised by an unlimited classic approval or ERC-2612 share permit.
  Registered per chain as `bundles.vaultBundlesV1`; its canonical ABI export is
  `vaultBundlesV1Abi`.
- **BluePublicAllocator** — the single canonical Vault V2 allocator registered per chain, which moves one source market or vault idle liquidity into the enclosing Blue action's target market via `reallocate(...)` or `allocateFromIdle(...)`. The caller supplies adapter addresses; the SDK resolves the allocator from the chain registry. Each call passes the vault's configured WAD-scaled `uint64 penalty`; BlueBundlesV1 funds and executes these calls as part of the direct write. Its canonical ABI export is `vaultV2BluePublicAllocatorAbi`.
- **VaultExitBundlesV1** — standalone periphery for exiting an illiquid VaultV1 or single-adapter VaultV2 into idle underlying assets and/or Morpho Blue supply positions. Its `vaultExitBundlesV1ForceWithdrawVaultV2` entry point additionally force-withdraws into the underlying asset, computing its own deallocations, bounding the realized exit share price with `minSharePriceE27`, and optionally routing a referral fee.
  In-kind redemptions require a vault-share allowance at least as large as the computed minimum;
  insufficient allowances are raised by an unlimited approval or embedded permit.

### Constants and conventions

- **wNative** — the chain's wrapped-native token (e.g. WETH). The only asset/collateral for which native wrapping bundles are valid.
- **WAD** — fixed-point scale `1e18`. Used for rates, slippage tolerances, LTVs.
- **`ORACLE_PRICE_SCALE`** — `1e36`, the scale Morpho uses for `price * collateral / WAD = collateralValueInLoanToken`.
- **LLTV / LLTV buffer** — Liquidation-LTV. The hardcoded `DEFAULT_LLTV_BUFFER` (0.5%) is relative: `getSafeLtv(lltv) = lltv × (1 − 0.5%)` caps each market or collateral LTV when validating combined BlueBundlesV1 borrow, withdrawal, and migration legs and the Midnight flows (`takeBorrow`, `supplyCollateralTakeBorrow`, `takeRepayWithdrawCollateral`, `repayWithdrawCollateral`, `withdrawCollateral`, and `withdrawCollateralBatch`). Midnight `makeBorrow` and `supplyCollateralMakeBorrow` intentionally skip it because debt only appears when someone fills the offer. Pure Blue collateral supply and repay disable the onchain LTV cap.
- **Execution buffer** — `DEFAULT_EXECUTION_LTV_BUFFER` (1%) and `DEFAULT_EXECUTION_CAP_BUFFER` (half the LLTV buffer, 0.25%): every signed `maxLtv` (Blue borrow, collateral-withdraw and migration legs, Lever, Delever) comes from `getExecutionMaxLtv`: the projected post-operation LTV, with debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, at most the cap divided by `1 − DEFAULT_EXECUTION_CAP_BUFFER`, so with the cap `getSafeLtv(lltv)` it stays below the LLTV. A Blue deadline more than 365 days out has no horizon to project debt to and signs `getSafeLtv(lltv) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)` instead. The buffer is the margin of the signed limit, not an execution guarantee: the `maxLtv` check passes after an oracle drop of up to 1% (0.25% for a position at the cap), while Blue's health check at the LLTV still applies separately. The internal `getPositionHealthMaxLtv` and `getPositionHealthAfterWithdrawMaxLtv` return the Blue bound; the public `validatePositionHealth` and `validatePositionHealthAfterWithdraw` only throw and return `void`. `DEFAULT_EXECUTION_CAP_BUFFER` must stay below `DEFAULT_LLTV_BUFFER`.
- **Maturity buffer** — `MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY` (2 hours): the Midnight `takeBorrow` and `supplyCollateralTakeBorrow` entity flows and TransactionPlan preparers reject a borrow prepared at or before maturity whose deadline is less than this before it, because unpaid debt becomes liquidatable at maturity. The check ignores the position's credit, because these sells are not reduce-only; credit-only sales use `takeWithdraw`. Maker borrow offers and raw builders skip it.
- **`minSharePrice` / `maxSharePrice`** — slippage bounds used by vault deposits and the destination
  leg of Vault V1-to-V2 migration. VaultBundlesV1 enforces the
  deposit-side maximum directly. The high-level Blue write methods do not accept share-price bounds
  or `slippageTolerance` because BlueBundlesV1 cannot enforce them.
- **Permit** — ERC-2612 signature-based token allowances name the contract that pulls the token.
  Unsupported tokens use direct ERC-20 approvals. Permit2 funding is no longer requested; legacy
  encoders and transaction builders retain compatibility with previously collected signatures.
