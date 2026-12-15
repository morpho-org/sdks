# ADR-2026-12-02: Leverage operation types in evm-simulation

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-12-02 |
| **Author** | @Foulks-Plb |
| **Scope**  | Packages and target versions: `evm-simulation` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-11-25 decided that `evm-simulation` gains Lever, Delever and Close operation types in its
input-based form and listed the checks they run. Building them against ZeroExLeverageBundlesV1 at
bundles 3bf5314, which added a payable Lever that wraps native value into a caller-named
`wrappedNative`, showed parts of that section that no longer fit the contract or the product
owner's later calls: he asked that a Close without debt be refused (« Oui l'option 1 est bien,
revert si c'est un close sans dette », "Yes, option 1 is fine, revert if it is a Close without
debt"), and that the native wrap be checked against the registered wNative.

## Decision

`blueLever`, `blueDelever` and `blueLeverageClose` are `LeverageOperationLimit` entries of
`SimulationInputLimits.operations`, in input form only, as ADR-2026-11-25 decides, with these
differences from its Simulation section:

- **One operation per request.** A leverage operation must be the request's only operation; any
  other entry beside it is a `SimulationValidationError`. Each is keyed by `marketId`, measures the
  transaction sender and rejects `account` and `receiver`.
- **The quote is always required.** A Close requires debt at the pinned block and fails without it
  (`LeverageOperationMismatchError`, `reason: "noDebt"`). The pinned debt is read with the
  execution, so the check runs after `eth_simulateV1`: a debt-free Close that also reverts
  reports `SimulationRevertedError` instead. ADR-2026-11-25's exception for a Close
  with no swap data and zero pinned debt is withdrawn.
- **Native wrap.** A Lever declares `inputs.nativeAssets` (zero when omitted). Its `msg.value` must
  equal it, its decoded `wrappedNative` must be the chain's registered wNative when it is above
  zero, and the bundle may send exactly one native transfer, of `nativeAssets` to that wNative;
  ADR-2026-11-25's "no native-transfer log from the bundle" holds for every other case. The wallet
  bound nets the wrap in the sender's wNative balance, so ETH and wNative cannot be counted twice.
- **One mismatch error.** Every pre-execution disagreement between the call and the operation, and
  every missing swap evidence, is a `LeverageOperationMismatchError`
  (`LEVERAGE_OPERATION_MISMATCH`, a `SimulationSafetyError`) with a `reason`: `missingCall`,
  `ambiguousCall`, `wrongTarget`, `calldata`, `wrappedNative`, `noDebt`, `swapEvidence`,
  `debtEvidence` (a Morpho `Borrow` or `Repay` log that does not decode, or `Borrow` and `Repay`
  shares that do not add up to the measured borrow-share change) or `nativeTransfer`,
  rather than one class per check. A position or wallet bound that fails is a
  `LeverageLimitViolationError` (`LEVERAGE_LIMIT_VIOLATION`, a `SimulationExecutionError`), so that
  `ConsumerLimitViolationError.operationType` keeps its quote-only type.
- **Calldata checks.** The `swapData` checks against the quote are the Settler (as `operator` and
  `target`), the input token, the input amount and the entry point. `AllowedSlippage` is not
  decoded or checked; the position and wallet bounds bind the outcome instead. The quote is a
  simulation-local `ZeroExLeverageQuote` with no `txOrigin`, so request consistency on
  `txOrigin` stays with the SDK's quote validation.
- **Unsupported chains.** A leverage operation on a chain where `isZeroExLeverageChain` is false
  fails with `UnsupportedChainError`.

The bounds are ADR-2026-11-25's, at bundles 3bf5314: a Lever adds at least
`collateralAssets + buyAmount` collateral and at most `maxSellAmount - loanAssets + reallocationPenalty`
debt; a Delever removes at most `sellAmount` collateral and at least `minBuyAmount` debt, with the
decoded `maxCollateralToSell` and `minRepayAssets` equal to the quote's `sellAmount` and
`minBuyAmount`; a Close ends with no borrow shares and no collateral and pays the sender at least
`buyAmount` minus the debt repaid, plus the collateral the swap may not take. Every operation keeps
the sender's supply shares from falling.

The new types, `LeverageOperationMismatchError` and its code are additive: an `evm-simulation`
minor.

## Invariants

- A Close on a position without debt fails → a unit test and a Base fork test of a debt-free Close.
- A native wrap into another wrapper, or a second native transfer from the bundle, fails → unit tests
  of the native evidence and a Base fork test with another `wrappedNative`.
- A call to another copy of the bundle, a quote whose amounts differ from the signed call, and an
  approval to another spender fail → Base fork tests.
- A leverage operation beside another operation is rejected → request parser unit tests.

## Rejected alternatives

- **Accept a debt-free Close without a quote.** Rejected on the product owner's call: a Close without
  debt is not a leverage exit, and refusing it keeps one checked path.
- **One error class per check.** Rejected because integrators act the same way on each (do not sign)
  and the `reason` already tells them which check failed.
- **Mix leverage operations with other operations.** Rejected because the leverage wallet and
  position bounds assume the bundle call is the only thing moving the sender's market position and
  wallet tokens.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  the parts of its Simulation section named in the Decision above (the debt-free Close exception, the
  native-transfer rule, one typed error per check, and the `AllowedSlippage` and `txOrigin` checks
  in the simulation) are superseded by this record.
- [`ADR-2026-12-02-lever-oracle-deviation-in-simulation`](./ADR-2026-12-02-lever-oracle-deviation-in-simulation.md):
  the Lever oracle check that runs beside these operations.
- Delever quote mode superseded by ADR-2026-12-03-leverage-delever-exact-output-quotes.
- Rejection of `account` superseded by ADR-2026-12-10-leverage-limit-account.
