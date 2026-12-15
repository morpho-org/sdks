# ADR-2026-12-02: Lever oracle deviation rechecked in evm-simulation

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-12-02 |
| **Author** | @Foulks-Plb |
| **Scope**  | Packages and target versions: `evm-simulation` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-11-25 made the 15% Lever oracle deviation an SDK-only refusal: the Lever builder refused a
quote whose worst price was more than `LEVERAGE_MAX_ORACLE_DEVIATION` above the market oracle, and
neither the evm-simulation verifier nor the Actions API attestor recomputed it. A Lever built without
the SDK, or from modified one-block data, therefore reached a signer with no oracle check: the bundle
has none. The product owner then asked for the simulation to block it too, with the builder's own
constant: « Ok fais le coté simulation aussi, il faut bloquer la simulation s'il y a un price impact
supérieur à 15%, utilise la même variable centralisée pour le builder et la simulation » ("OK, do the
simulation side too: block the simulation when the price impact is above 15%, using the same
centralized variable for the builder and the simulation").

## Decision

`simulate()` fails a ZeroExLeverageBundlesV1 Lever whose signed worst swap price is more than
`LEVERAGE_MAX_ORACLE_DEVIATION` above its market oracle price at the simulation block.

- **Which calls.** A transaction whose top-level `to` is the chain's registered
  ZeroExLeverageBundlesV1, on a chain where `isZeroExLeverageChain` holds, and whose selector, in any
  hex case, is the Lever entry point. The check runs under any `limits`, including `"none"`, because
  it guards calldata the consumer did not build.
- **Which price.** The bounds the calldata signs, decoded with the ABI morpho-sdk pins: the swap input
  cap `loanAssets + maxBorrowAssets - penaltyAssets` per `minCollateralToBuy`. The oracle is the one named
  in the Lever's `marketParams`, read with `price()` at the pinned block hash with
  `requireCanonical: true`.
- **Which rule.** The deviation is morpho-sdk's `computeLeverageOracleDeviation` and the maximum is
  morpho-sdk's `LEVERAGE_MAX_ORACLE_DEVIATION`, the function and constant the builder uses;
  evm-simulation defines neither and imports neither from morpho-ts.
  Exactly the maximum passes and a price below the oracle never fails, as in the builder.
- **Failures.** All are typed failures before `eth_simulateV1`, never warnings, reported with the 0x
  Settler warnings already known: `LeverageOracleDeviationError` (`LEVERAGE_ORACLE_DEVIATION`) above
  the maximum; `LeverageOraclePriceUnavailableError` (`LEVERAGE_ORACLE_PRICE_UNAVAILABLE`) when
  `price()` reverts, returns no usable data or returns zero; `RpcTransportError` when the read fails
  otherwise; `SimulationValidationError` when the Lever's arguments do not decode, sign no collateral to
  buy, or a penalty above the loan and borrow it funds.
- **Not covered.** Delever and Close never fail on their deviation and read no oracle, as the builder
  never refuses an exit on it. A Lever nested in another contract's call is not found, an oracle move
  after the simulation block is not rechecked, and the read, outside `eth_simulateV1`, sees onchain
  state rather than caller `stateOverrides`. The Actions API attestor still does not recompute the
  deviation itself.

The two error classes and their codes are additive, and a Lever that used to pass can now fail: an
`evm-simulation` minor.

## Invariants

- A Lever more than 15% above the oracle fails, exactly 15% passes, a favourable price passes → unit
  tests of the Lever oracle check, tagged `[INV-16]`, and a Base fork test at 115% and 116% of the
  oracle price.
- The maximum and the formula come from morpho-sdk → revisit if evm-simulation declares its own
  deviation constant or formula; a mutation of the comparison fails the unit and fork tests.
- Delever and Close are never failed on deviation → a fork test with an exit selling far below the
  oracle.
- An unreadable oracle fails the Lever, and a transport failure stays `RpcTransportError` → unit tests
  of the oracle reader and of `simulate()`.

## Rejected alternatives

- **Report the deviation as a warning.** Rejected because the product owner asked to block the
  simulation; a warning would leave the decision to each signer.
- **Recheck Delever and Close too.** Rejected because a refused exit keeps the user exposed, the reason
  ADR-2026-11-25 never refuses an exit on its deviation.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  its decision that the evm-simulation verifier does not recompute the oracle deviation, and the
  evm-simulation part of its rejected alternative "Recompute the oracle deviation in the evm-simulation
  verifier and the Actions API attestor", are superseded by this record.
- "Delever and Close read no oracle" and the rejected alternative "Recheck Delever and Close too", as
  far as a non-blocking warning goes, superseded by
  [`ADR-2026-12-10-exit-oracle-deviation-warning-in-simulation`](./ADR-2026-12-10-exit-oracle-deviation-warning-in-simulation.md).
