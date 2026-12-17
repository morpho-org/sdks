# ADR-2026-12-17: Midnight take bounds checked against the walked fill

| Field      | Value                                                                              |
| ---------- | ---------------------------------------------------------------------------------- |
| **Date**   | 2026-12-17                                                                         |
| **Author** | @Foulks-Plb                                                                        |
| **Scope**  | Packages and target versions: `morpho-sdk` next patch, `evm-simulation` next patch |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-12-10 refused a Midnight take whose slippage bound was more than 10% looser than the
outcome of the whole target at the best price among the supplied offers. MidnightBundlesV2 and
MidnightAdapterBundlesV1 take each offer only up to its `units`, so that outcome was one the
supplied offers could not deliver when the best offer was smaller than the target. A take whose
average fill price was about 10% worse than its best offer was refused even with a bound at its
exact fill. A borrow of 790 loan tokens against 100 units at 0.90 and deeper liquidity at 0.70 needs
about 1,100 units, but the limit was about 971. A small offer priced well above the rest blocked
every larger take on the market until someone filled it. The 10% rule only exists to stop a
consumer from signing a bound that does not protect the quote it built.

## Decision

The reference outcome of `validateMidnightTakeBound` is the supplied offers filled best price first,
each up to its `units`, which is the best outcome those offers allow.

- **Walk.** Offers with positive `units` and a positive in-range tick price are sorted by taker
  price: lowest buyer price first for a buy, highest seller price first for a sell. Each is filled
  up to its `units` at its own price, adjusted by the settlement fee as ADR-2026-12-10 adjusts the
  best price, so an offer priced at or below the assumed fee counts at its price before the fee and
  can over-reject the take. No offer is priced better than the best one. Equal prices take the
  deepest offer first, so calldata order does not change the reference.
- **Past the offers.** An assets buy without `repayEnabled` expects no more units than the offers
  hold, as before: once the priced offers run out, the rest of its budget buys at the best price, up
  to the units of the supplied offers that price no fill, such as tick-0 offers. For the other
  targets, the part of the target the priced offers cannot fill is priced at the best offer.
- **Order.** A sell sorts its offers by price before the fee, so an offer the fee fallback keeps at
  its gross price does not move ahead of better-priced depth.
- **Never stricter.** The walked reference is at most as strict as pricing the whole target at the
  best offer, so every bound accepted under ADR-2026-12-10 is still accepted. Per-offer rounding
  favours the caller by at most one unit per offer.
- **Unchanged.** `MIDNIGHT_MAX_TAKE_SLIPPAGE`, the settlement-fee rules, par for a buy with
  `repayEnabled`, the skipped cases, the continuous-fee ceiling, where the check runs (builders,
  entity methods, TransactionPlan preparers and `simulate()`), `MidnightTakeBoundTooLooseError`
  and `MidnightTakeBoundTooLooseSimulationError`.
- **Not covered.** The reference still trusts the caller's offers and their `units`. A list whose
  deeper offers are badly priced loosens the reference only for the part of the target those
  offers must fill.
- **Semver.** Patch in both packages: no signature changes, and only bounds refused before are now
  accepted.

## Invariants

- A bound more than 10% looser than the walked fill never builds → tests tagged `[INV-17]` in
  `morpho-sdk` and `evm-simulation`; `SECURITY.md` INV-17.
- The walked reference is never stricter than the best-price reference → property test in
  `morpho-sdk` comparing the two on random offers and targets.
- Builders and simulation use one implementation → the simulation imports
  `validateMidnightTakeBound`.
- Revisit if a Midnight periphery stops capping each fill at the offer fill's `units`.

## Rejected alternatives

- **Keep the best-price reference.** Rejected because it refuses takes the supplied offers can
  fill at a bound that exactly matches their fill.
- **Walk the offers in calldata order.** Rejected because a consumer could loosen the reference by
  putting worse offers first; sorting keeps the reference at the best outcome the offers allow.
- **Price the unfilled part of the target at the worst supplied offer.** Rejected because a dust
  offer at a bad price would loosen the reference for the whole remainder.
- **Raise `MIDNIGHT_MAX_TAKE_SLIPPAGE`.** Rejected because it loosens every take instead of the ones
  that cross several prices.

## References

- ADR-2026-12-10-midnight-take-bound-tightness
