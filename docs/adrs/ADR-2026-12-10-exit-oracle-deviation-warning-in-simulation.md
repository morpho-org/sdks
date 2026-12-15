# ADR-2026-12-10: Delever and Close oracle deviation warning in evm-simulation

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-12-10 |
| **Author** | @Foulks-Plb |
| **Scope**  | Packages and target versions: `evm-simulation` next minor, `morpho-sdk` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-12-02 made evm-simulation fail a Lever whose signed worst price was more than 15% above its
market oracle, and left Delever and Close unchecked: the simulation read no oracle for them, because
refusing an exit keeps the user exposed. The only signal of a badly priced exit was the
`oracleDeviation` the morpho-sdk Delever and Close builders returned on the action, which a signing
service that receives raw calldata never sees. A security review of the leverage flow then found that
an exact-output quote's `maxSellAmount` was compared with no estimate, so an exit could sign a swap far
below the oracle price and reach a signer with no report-level signal. The product owner asked for the
simulation to report it as a warning, without blocking the exit, and set the threshold at 15%.

## Decision

`simulate()` adds a non-blocking warning to `report.warnings` for a Delever or a Close whose signed
worst swap price is too far below its market oracle price, or cannot be compared with it.

- **Calls.** Each direct top-level call to the registered ZeroExLeverageBundlesV1 Delever or Close
  entry point, on a chain where the bundle is registered.
- **Formula and threshold.** The deviation is the one morpho-sdk's `computeLeverageOracleDeviation`
  returns for the signed bounds (`minRepayAssets` per `maxCollateralToSell`, `minLoanOut` per
  `maxCollateralIn`) against the oracle's `price()` at the simulation block. The threshold is the new
  morpho-sdk export `LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING`, 15% WAD-scaled: more than 15% below the
  oracle warns, exactly 15% does not, a price above the oracle never does. evm-simulation declares
  neither. The threshold is above the 10% slippage ceiling, which only bounds what an exact-input
  Delever signs: its `minRepayAssets` is the quote's `minBuyAmount`, unchanged, and that may be as
  low as `buyAmount × (1 − slippage)`. Whether an exit warns therefore depends on the quote's
  `minBuyAmount`, not on the slippage setting alone: a quote at that floor that matches the oracle
  signs 10% below it, which leaves 5% for price impact and 0x fees before the warning, and a
  tighter one leaves more.
- **Warning.** Code `LEVERAGE_EXIT_ORACLE_DEVIATION`, with `operation`, `txIdx`, `oracle`,
  `worstPrice`, `oraclePrice`, `deviation` and `threshold`. When the deviation cannot be measured
  (arguments that do not decode, no collateral cap, `price()` that reverts, returns no usable data or
  returns zero), the same warning is returned with `oracle` (when the arguments do not decode),
  `worstPrice`, `oraclePrice` and `deviation` set to `null`.
- **Never a failure.** The warning never changes `ok`, and is returned on a report that fails for
  another reason. A read of the oracle that fails in transport stays `RpcTransportError`, as every
  other read of the simulation.
- **Not covered.** The Lever rule of ADR-2026-12-02 is unchanged. The Delever and Close builders still
  never refuse on the deviation. An exit nested in another contract's call is not found, an oracle
  move after the simulation block is not rechecked, and the read sees onchain state rather than caller
  `stateOverrides`. `maxSellAmount` is still compared with no quote estimate.

The warning code and the constant are additive; a signing service that rejects every warning now
refuses such an exit: an `evm-simulation` minor and a `morpho-sdk` minor.

## Invariants

- A Delever or a Close more than 15% below the oracle warns, exactly 15% does not, a favourable price
  does not → unit tests of the exit oracle warning and a Base fork test at 85% of the oracle price and
  below.
- The warning never fails the simulation → unit tests of `simulate()` asserting `ok` with the warning,
  and the fork test.
- The threshold and the formula come from morpho-sdk → revisit if evm-simulation declares its own
  deviation constant or formula.
- An unmeasurable deviation warns rather than passing silently → unit tests with arguments that do not
  decode and with a missing or zero oracle price.

## Rejected alternatives

- **Fail the exit above the threshold.** Rejected for the reason of ADR-2026-11-25 and ADR-2026-12-02:
  a refused exit keeps the user exposed.
- **Bound `maxSellAmount` by the quote's estimate and slippage.** Rejected because 0x documents no
  formula for the cap, 94 of 96 recorded exact-output quotes exceeded estimate × (1 + slippage), and
  the estimate is as self-declared as the cap.
- **Turn an oracle transport failure into an unmeasured warning.** Rejected because every other
  simulation read reports a transport failure as `RpcTransportError`, and a caller retries it.

## References

- [`ADR-2026-12-02-lever-oracle-deviation-in-simulation`](./ADR-2026-12-02-lever-oracle-deviation-in-simulation.md):
  its statement that Delever and Close read no oracle, and its rejected alternative "Recheck Delever
  and Close too" as far as a non-blocking warning goes, are superseded by this record. Its Lever rule
  and its invariant that Delever and Close are never failed on deviation stand.
- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  unchanged; the builders still return `oracleDeviation` and never refuse an exit on it.
