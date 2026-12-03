# ADR-2026-12-02: Leverage Close has no health refusal

| Field      | Value                                       |
| ---------- | ------------------------------------------- |
| **Date**   | 2026-12-02                                  |
| **Author** | @Foulks-Plb                                 |
| **Scope**  | Packages and target versions: `morpho-sdk` next minor (10.x) |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-11-25-zero-ex-leverage-sdk-actions gave `LeverageWorstFillLtvError` a Close variant: a
Close whose worst fill failed Blue's health check was to refuse with `check: "health"` (its
scenario S-11). A Close repays the position's whole debt by shares before it withdraws the
collateral, and Morpho Blue's `repay` subtracts the repaid shares from the position before it calls
`onMorphoRepay`
([Morpho.sol L286 and L293 at `e9df9fb`](https://github.com/morpho-org/morpho-blue/blob/e9df9fba6288dec1323ad10d57e915f9089098ec/src/Morpho.sol#L286-L293)).
The collateral withdrawal inside that callback therefore sees a position with no debt, and Blue's
health check in `withdrawCollateral` (L337) always passes. A fork test confirmed that a position past
its LLTV at the oracle still closes. The refusal could never be reached, and keeping it would have
told integrators to handle a failure that does not exist.

## Decision

- `LeverageWorstFillLtvError`'s operation is `"lever" | "delever"`. Close never throws it, and no
  Close input or market state maps to `check: "health"`.
- S-11 of ADR-2026-11-25-zero-ex-leverage-sdk-actions reads: Lever signs maxLtv = LLTV − 0.5%,
  never `type(uint256).max`; a worst-fill LTV above it refuses with `LeverageWorstFillLtvError` and
  `check: "maxLtv"`. A Close is not refused for its health, including past its LLTV at the oracle,
  because neither the SDK nor Blue checks health once the debt is repaid.
- Close keeps its other refusals, which this record does not change: its slippage and
  interest-buffer checks are those of ADR-2026-11-25-zero-ex-leverage-sdk-actions, and its quote and
  deadline checks follow that record as amended by ADR-2026-12-02-leverage-amm-only-quotes and
  ADR-2026-12-02-leverage-0x-quote-deadline.
- The leverage stack is unreleased, so narrowing the type is not a breaking change for any published
  version.

## Invariants

- Close never throws `LeverageWorstFillLtvError` → the type test rejects `operation: "close"`.
- A position past its LLTV at the oracle closes → the Close fork test "S-11 behavior: a position past
  its LLTV at the oracle still closes".
- Revisit if Morpho Blue's `repay` ever calls `onMorphoRepay` before it updates the borrow shares.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  its Close variant of `LeverageWorstFillLtvError` and the Close sentence of S-11 are superseded by
  this record.
