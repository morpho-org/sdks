# ADR-2026-12-10: Classify known swap-bound reverts in EVM simulation

| Field      | Value                                    |
| ---------- | ---------------------------------------- |
| **Date**   | 2026-12-10                               |
| **Author** | @Foulks-Plb                               |
| **Scope**  | `@morpho-org/evm-simulation` (next minor) |

_Frozen after merge; only superseded-by entries in References change._

## Context

Leverage consumers needed to tell users when increasing slippage could help, without giving that
advice for failures such as an exceeded LTV or an expired deadline. Simulations and mined
transaction traces both supplied raw revert bytes, but consumers had to maintain their own
selector lists. A general revert taxonomy was still unreliable: bytes alone did not establish
which contract emitted an error or what caused an unrelated failure.

## Decision

Expose an optional `reason?: 'slippage'` on `SimulationRevertedError` and its JSON response.
Expose the same classification to trace consumers as
`classifySimulationRevert(data?: Hex): SimulationRevertReason | undefined`. This is an additive
minor API change. It makes a narrow exception to the prior rules against classifying revert
reasons without restoring a general taxonomy. Failure grouping and ordering are unchanged.
The JSON response gains only the optional `reason` field.

## Invariants

- Classify only exact ABI encodings of the leverage bundle's `InsufficientOutput()` and
  `ExcessiveInput()` and 0x Settler's `TooMuchSlippage(address,uint256,uint256)`. Inspect the
  raw bytes without checking the emitter or unwrapping nested errors. Missing, malformed and
  unrecognized bytes stay unclassified. Verify the accepted and rejected encodings in classifier tests.
- Simulation, JSON responses and trace callers agree on the reason for the same bytes. A classified
  revert still fails with `SIMULATION_REVERTED` and preserves the original bytes. Verify the
  simulation and JSON paths without relying on message text.
- Before adding a selector or a reason, verify a tested swap route that emits the selector and
  cover its classification. Record any change to this decision in a superseding ADR and ship
  SDK behavior changes with the required semver changeset.

## References

- [ADR-2026-10-12](./ADR-2026-10-12-evm-simulation-simplify-errors-without-deprecation.md) —
  supersedes the prohibitions on public `reason` and on a typed decoded-revert API or category
  mapping only for the known swap-bound revert allowlist, including through the exported
  `classifySimulationRevert`.
- [ADR-2026-11-11](./ADR-2026-11-11-evm-simulation-error-types-and-findings.md) —
  supersedes the rule and invariant that revert reasons stay unclassified and the rule and
  invariant that the JSON response and its test expectations stay unchanged, only for the
  optional `reason` on known swap-bound reverts.
- [ADR-2026-11-17](./ADR-2026-11-17-evm-simulation-failure-report.md) —
  supersedes the rule that revert reasons stay unclassified and the rule and invariant that the
  JSON response and its test expectations stay unchanged, only for the optional `reason` on known
  swap-bound reverts.
