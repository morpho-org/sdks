# ADR-2026-12-03: Delever accepts exact-output 0x quotes

| Field      | Value                                       |
| ---------- | ------------------------------------------- |
| **Date**   | 2026-12-03                                  |
| **Author** | @Foulks-Plb                                 |
| **Scope**  | Packages and target versions: `morpho-sdk` and `evm-simulation` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-11-25-zero-ex-leverage-sdk-actions gave Delever one quote mode, exact input: the user picks
the collateral to sell, and the debt repaid follows from the fill. A user who wants to repay a given
amount of debt had no direct way to size a Delever, and ADR-2026-12-02-leverage-operation-types-in-simulation
mapped the `blueDelever` simulation limit to the exact-input fields only. ZeroExLeverageBundlesV1's
`delever` takes `maxCollateralToSell` and `minRepayAssets` whatever the swap's mode
([ZeroExLeverageBundlesV1.sol at `3bf5314`](https://github.com/morpho-org/bundles/blob/3bf53141455051f8fc7a85cd00cc15bd89459238/src/leverage/ZeroExLeverageBundlesV1.sol)),
so an exact-output swap needs no contract change.

## Decision

- `blueDelever` and `MorphoBlue.delever` take an exact-input or an exact-output quote and route on
  `quote.mode`; there is no second Delever builder.
- An exact-input quote is unchanged: `maxCollateralToSell` is its `sellAmount` and `minRepayAssets`
  its `minBuyAmount`.
- An exact-output quote signs `maxCollateralToSell` = `maxSellAmount` and `minRepayAssets` =
  `buyAmount`, both as is. `buyAmount` is the least the Delever repays: any swap output above it
  repays more debt. Its slippage is checked as for Lever and Close: the quote's slippage must equal the
  caller's, and `maxSellAmount` is not compared with an estimate.
- `fetchZeroExQuote` gains the swap kind `deleverExactOutput` (sell collateral, buy the loan token,
  `amount` the loan assets to repay); kind `delever` is unchanged.
- `BlueDeleverAction` args gain `swapMode`. A Delever quote in neither mode is refused with
  `ZeroExQuoteTypeMismatchError`, whose `expected` lists both modes.
- In `evm-simulation`, a `blueDelever` limit accepts the exact-output quote shape
  (`maxSellAmount`, `buyAmount`): collateral falls by at most `maxSellAmount` and debt by at least
  `buyAmount`. The exact-input bounds are unchanged.
- Every other Delever rule of the records above (worst-fill LTV, signed maxLtv, oracle deviation
  reporting, the 10% slippage ceiling, the repay-above-debt refusal) applies to both modes unchanged.

## Invariants

- An exact-input Delever builds the same calldata as before → the existing Delever lifecycle vectors.
- An exact-output Delever signs `minRepayAssets = buyAmount` and `maxCollateralToSell = maxSellAmount`
  → the `[INV-14]` exact-output Delever tests and the Base fork round trip.
- The simulation bounds an exact-output Delever by `maxSellAmount` and `buyAmount` → the
  exact-output Delever fork tests in `leverageOperations.integration.test.ts`.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  its exact-input-only Delever quote mode is superseded by this record.
- [`ADR-2026-12-02-leverage-operation-types-in-simulation`](./ADR-2026-12-02-leverage-operation-types-in-simulation.md):
  its exact-input-only `blueDelever` quote fields and bounds are superseded by this record.
- Delever refusal for an unrecognized quote mode superseded by [ADR-2026-12-05-leverage-invalid-quote-mode](./ADR-2026-12-05-leverage-invalid-quote-mode.md).
