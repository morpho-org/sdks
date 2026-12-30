# ADR-2026-12-28: A Delever signs a maxLtv below the LLTV

| Field      | Value                                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Date**   | 2026-12-28                                                                                                                    |
| **Author** | @Foulks-Plb                                                                                                                   |
| **Scope**  | `morpho-sdk` next minor, `evm-simulation` next minor, `calldata-verifier` next minor, `calldata-verifier-go` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-11-25 capped a Delever's signed `maxLtv` at the LTV of doing nothing until the deadline,
not at the LLTV buffer, so that a position close to or past liquidation could still reduce risk.
The execution buffer added later divided that cap by `1 − DEFAULT_EXECUTION_CAP_BUFFER`. For a
position within 0.25% of the LLTV, or past it, the signed value therefore reached or exceeded the
LLTV: on an 86% LLTV market, a position at 85.828% selling 0.1% of its collateral signed
86.0431%. `evm-simulation` and the calldata verifiers accepted any Delever `maxLtv` except
`type(uint256).max`.

No loss followed from it: Blue refuses a withdrawal that leaves a position unhealthy, whatever the
bundle's `maxLtv`. But above the LLTV the signed limit bounded nothing, and the product owner had
asked that a signed LTV limit stay strictly below the liquidation LTV, and that a Delever never be
refused because of where its position starts.

The bundle's `maxLtv` check and Blue's health check round alike:
`borrowed ≤ collateral.mulDivDown(price, 1e36).mulDivDown(x, 1e18)`, with `x` the signed `maxLtv`
for the bundle and the LLTV for Blue, and the debt rounded up in both. At `maxLtv = LLTV` the two
checks are the same check.

## Decision

A Delever's signed `maxLtv` is the lower of the value ADR-2026-11-25 and the execution buffer give
and `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN`. The margin is 1 wei in WAD units, a fixed exported
`morpho-sdk` constant with no caller option, so the signed value is at most `LLTV − 1`, the largest
value strictly below the LLTV.

- The bound reads no oracle value and no position state.
- The bound never refuses a Delever. The builder's refusals are unchanged: a worst fill that fails
  Blue's health check or raises the LTV of doing nothing. A position at or past the LLTV whose
  worst fill ends healthy still builds.
- `evm-simulation` fails a `blueDelever` whose signed `maxLtv` is above `LLTV − 1` with
  `LeverageOperationMismatchError` (`reason: "unsafeMaxLtv"`), and `calldata-verifier` and
  `calldata-verifier-go` refuse a `blue.delever` whose `maxLtv` is at or above the calldata's LLTV
  with their `max_ltv` amount error, even when the intent requests that value. Both rules include
  `type(uint256).max`.
- Lever and Close are unchanged.

What the bound costs. The bundle checks the final position, after the repay. A position that
passes its check at `LLTV − 1` passes Blue's health check at the same price. The reverse fails for
a final debt above `floor(V × (LLTV − 1) / 1e18)` and at most `floor(V × LLTV / 1e18)`, with `V`
the value of the collateral left in loan units: a final LTV that, rounded up, is exactly the LLTV.
How many loan units of debt that band holds depends on `V`, through the rounding of those two
floors: none or one while `V` is under 1e18 units, about `V / 1e18` above. A Delever that ends in
it still builds, signs `LLTV − 1`, and reverts in the bundle with `LtvExceeded`; it executed before
this record. Blue checks health at the withdrawal, before any swap surplus is repaid, so with one
oracle price for both checks a fill ends in the band only when its surplus over the signed floor
is smaller than the band. If the price the bundle reads after the repay is lower than the one Blue
read at the withdrawal, the bound also refuses a position that is at or above the LLTV at that
last read, which a signed value above the LLTV let through. Example on an 86% LLTV market at a
price of 1, 18 decimals on both sides: collateral 1,000,000, debt 860,140 (86.014%), selling 1,000
for exactly 1,000 leaves a debt of 859,140 on a collateral worth 999,000, exactly 86%. Blue
accepts it; the bundle's limit at `LLTV − 1` is 999,000 wei of debt lower, so it reverts, and a
fill that repays 999,000 wei more executes.

What the bound does not do. It adds no margin over Blue's health check: a Delever can still end
one unit away from liquidation. It does not protect a position from a price drop after execution or
from an oracle that lags the market. It is a second, independent enforcement of the same limit in
the bundle, and it makes a signed value at or above the LLTV a sign of calldata the SDK did not
build.

Semver: additive for `morpho-sdk` (one exported constant; no signature, error class or refusal
changes). `evm-simulation` and the verifiers refuse, with error classes they already raised for
this field, a Delever `maxLtv` at or above the LLTV that they accepted before; calldata built by an
earlier `morpho-sdk` for a position within 0.25% of the LLTV or past it is refused by them.

## Invariants

- No Delever signs a `maxLtv` at or above the LLTV, in either quote mode → security-invariant
  property test over positions from 90% of the LLTV to 1% past it, and fork tests of both modes on
  the registry bundle.
- The signed `maxLtv` equals the earlier rule whenever that rule gives a value below the LLTV, and
  the set of Delevers that build is the earlier set → the same property test, which recomputes the
  earlier rule and its refusals.
- At one oracle price, the only final states the bound refuses and Blue accepts are those whose
  LTV, rounded up, is exactly the LLTV → fork test on the registry bundle, on a position where
  that band is one loan unit: there the Delever reverts with `LtvExceeded`, executes with `maxLtv`
  at the LLTV, executes unchanged when the collateral is worth one loan unit more, and fails Blue's
  own check when it is worth one unit less. Revisit if the bundle's or Blue's rounding changes.
- `evm-simulation`, `calldata-verifier` and `calldata-verifier-go` accept `LLTV − 1` and refuse the
  LLTV → unit tests in each, and the TypeScript cases replayed against the Go verifier.

## Rejected alternatives

- **Cap at the LLTV exactly.** No Delever that executed would stop executing, since the bundle's
  check would be Blue's. Rejected because the signed value could still equal the liquidation LTV,
  against the product owner's "strictly below".
- **A wider margin, such as Lever's cap `getSafeLtv(lltv) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)`.**
  Rejected because it reverts every exit that ends between that cap and the LLTV, which Blue
  accepts: the position at 85.828% above could no longer delever by 0.1%.
- **Refuse to build when the worst fill's LTV rounds to exactly the LLTV.** Rejected because it
  adds a refusal on an exit, where a rare onchain revert of an already unhealthy position's exact
  worst fill costs less.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  its Delever `maxLtv` rule and invariant, which this record bounds at `LLTV − 1`.
- [`ADR-2026-12-02-leverage-operation-types-in-simulation`](./ADR-2026-12-02-leverage-operation-types-in-simulation.md):
  the simulation's leverage checks this extends.
- [ZeroExLeverageBundlesV1 `requireMaxLtv` at `9fc07a3`](https://github.com/morpho-org/bundles/blob/9fc07a30ec2b490dcde8e2289e4e11351bba9f82/src/leverage/ZeroExLeverageBundlesV1.sol#L376-L397).
- [Morpho Blue `_isHealthy` at `0190874`](https://github.com/morpho-org/morpho-blue/blob/019087435a57416792e0d6f074f65ca01c394a90/src/Morpho.sol#L523-L539).
