# ADR-2026-12-10: Midnight take bounds checked against the supplied offers

| Field      | Value                                                                              |
| ---------- | ---------------------------------------------------------------------------------- |
| **Date**   | 2026-12-10                                                                         |
| **Author** | @Foulks-Plb                                                                        |
| **Scope**  | Packages and target versions: `morpho-sdk` next minor, `evm-simulation` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

A Midnight take signs a slippage bound chosen by the integrator: `minUnits` or `maxBuyerAssets` on a
buy, `minSellerAssets` or `maxUnits` on a sell, plus `maxContinuousFee` on a buy. The SDK checked
only that each was positive, in range and not `maxUint256`, and that the offers could reach it. A
sell with `minSellerAssets: 1n` was built, and two builder examples showed
`maxContinuousFee: maxUint256`. Each fill stayed priced by its offer's tick, so the exposure was a
badly priced offer in the supplied list, or a market fee raised before execution, that the bound did
not stop. A security review of the MidnightBundlesV2 and MidnightAdapterBundlesV1 flows reported it
as a mistake an integrator could make without noticing.

## Decision

A Midnight take is refused when its slippage bound is more than `MIDNIGHT_MAX_TAKE_SLIPPAGE` looser
than the outcome at the best price among the offers supplied with it.

- **Constant.** `MIDNIGHT_MAX_TAKE_SLIPPAGE` equals `MAX_SLIPPAGE_TOLERANCE` (10%). It is not
  configurable.
- **Reference price.** The lowest tick price among the offers for a buy, plus the settlement fee and
  capped at par; the highest tick price for a sell, minus the settlement fee, or that price before
  the fee when the fee is at least as large, so the bound is never left unchecked. Only offers with
  positive units and a positive tick price count. A buy with `repayEnabled` uses par, the price of
  its direct repay. The referral fee is applied as the bundle applies it.
- **If** the bound is looser than the outcome at that price by more than 10%, **then** the take
  throws `MidnightTakeBoundTooLooseError` with `field`, `value` and `limit`. A bound exactly 10%
  away passes; rounding favours the caller by at most one unit.
- **Where.** The MidnightBundlesV2 take builders and the unaudited MidnightAdapterBundlesV1 builders
  stay pure: they check every supplied offer at `MIDNIGHT_MAX_SETTLEMENT_FEE`, the largest fee the
  protocol can charge, so they never refuse a bound the exact fee accepts, except a sell whose best
  offer is priced at or below that fee (0.5% of par): it is checked against the price before the
  fee and can be refused, which fails closed. The Midnight entity take
  methods and the TransactionPlan take preparers check the offers live at `now` at the market's
  settlement fee, after the builder check has run on every supplied offer: an expired offer priced
  more than 10% better than the live ones still refuses the take, and the caller refreshes the
  quote. Rebuilding a saved TransactionPlan runs the builder check again, so a saved plan with a
  bound this rule refuses no longer rebuilds. `validateMidnightTakeBound` is exported for both.
- **Skipped.** When no supplied offer prices a fill, and in the builders for a `units: maxUint256`
  target, whose size needs a position or credit snapshot.
- **Continuous fee.** The entity methods and preparers throw
  `MidnightContinuousFeeCeilingTooLooseError` when a buy's `maxContinuousFee` is more than 10% above
  the market's continuous fee. With a zero market fee only `0n` passes. The builders do not bound
  `maxContinuousFee`: they have no market fee, and the protocol caps it.
- **Simulation.** `simulate()` applies `validateMidnightTakeBound` at `MIDNIGHT_MAX_SETTLEMENT_FEE`
  to every transaction sent directly to the registered MidnightBundlesV2 whose selector is a take
  entry point, under any `limits`, and fails with `MidnightTakeBoundTooLooseSimulationError`
  (`MIDNIGHT_TAKE_BOUND_TOO_LOOSE`).
- **Not covered.** The reference is the caller's own offers: a quote whose every offer is badly
  priced passes. The simulation does not check MidnightAdapterBundlesV1 calls, nested calls or
  `maxContinuousFee`.
- **Semver.** Minor in both packages: new exports, and inputs that were accepted are now refused as
  a security fix. A caller passing `maxContinuousFee: maxUint256` to an entity method or preparer
  must pass the market fee instead.

## Invariants

- A bound more than 10% looser than the best supplied offer never builds → tests tagged `[INV-17]`
  in `morpho-sdk` and `evm-simulation`; `SECURITY.md` INV-17.
- Builders and simulation use one implementation and one constant → the simulation imports
  `validateMidnightTakeBound`; revisit if it needs market state.
- Builders stay synchronous and read no state → existing Action-layer purity rule.
- Revisit the 10% threshold if production books on a listed market are wider than 10% between the
  best offer and the offers a normal take must cross.

## Rejected alternatives

- **Bound against the worst supplied offer.** Rejected because the bound would never bind: it forbids
  `1n` and stops nothing else.
- **Bound against the expected fill, walking the offers in order.** Rejected because it depends on
  consumed onchain state the pure builders cannot read.
- **Refuse `maxContinuousFee` above the protocol maximum in the builders.** Rejected because the
  protocol already enforces that maximum, so it adds no protection.

## References

- ADR-2026-10-02-midnight-bundles-v2-sdk-actions
- ADR-2026-12-03-unaudited-midnight-adapter-market-orders
- Reference price superseded by ADR-2026-12-17-midnight-take-bound-walked-fill.
