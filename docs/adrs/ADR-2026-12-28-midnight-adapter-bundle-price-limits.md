# ADR-2026-12-28: Average price limits for Midnight adapter market orders

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-12-28 |
| **Author** | @Foulks-Plb |
| **Scope**  | `morpho-sdk` 10.x, `evm-simulation` 9.x, `calldata-verifier` 0.x and its Go port |

_Frozen after merge; only superseded-by entries in References change._

## Context

MidnightAdapterBundlesV1 was deployed from morpho-org/bundles `a1f71b7`, whose interface differed
from the `d40a9ad` build the SDK encoded. Its four market orders no longer took a bound on total
assets or units. They took a limit on the average price of what was filled and the largest
shortfall below the target the order might leave. Buys took one funding source per offer. The protocol
team confirmed that the deployed bundle was audited, which ended the reason to keep its symbols behind
`@morpho-org/morpho-sdk/unaudited`.

## Decision

The builders take the contract's own limits instead of converting a total into a price:

```ts
type MidnightAdapterSellTarget =
  | { type: "assets"; assets: bigint; maxUnfilledAssets: bigint; minSellerPrice: bigint }
  | { type: "units"; units: bigint; maxUnfilledUnits: bigint; minSellerPrice: bigint };
type MidnightAdapterBuyTarget =
  | { type: "assets"; assets: bigint; maxUnfilledAssets: bigint; maxBuyerPrice: bigint }
  | { type: "units"; units: bigint; maxUnfilledUnits: bigint; maxBuyerPrice: bigint };
```

- Prices are loan assets per unit, WAD-scaled, above zero and at most one. The shortfall is
  required, and stays below a finite target.
- A price more than 10% looser than the average across the supplied offers is refused. An order
  larger than its offers is compared with the average price of all of them. A builder knows neither the
  credit nor how much of it is repaid, so `getRequirements()` repeats the check of a sell for the credit left
  after the par withdrawal.
- A sell offer priced below `minSellerPrice` is refused by the builder and by both calldata verifiers. The bundle
  counts the par withdrawal at one asset per unit in its average, so a repayment after any onchain check could hide a
  cheap sale; offer prices are fixed in the calldata. They are compared after reserving 0.005 per unit for settlement.
- The new `/entities` entry point exposes `buildCheckedTx()`, which runs `getRequirements()` and then returns the transaction, because the
  vault, roles and fee checks must run on every request. Root builders require independent snapshots of the
  adapter parent and effective buy fee. Both verifiers require an explicit price bound.
- The 10% check also covers the smallest fill the shortfall accepts, which can need only the best offers.
- A buy keeps one `funding`, encoded for every offer.
- Simulation derives the worst fill the contract accepts. A sell of all the credit has no size in
  the action, so the caller supplies both `creditRedeemed` and `assetsReceived`.
- The calldata verifiers take `min_price` or `max_price` guards and an optional `max_unfilled`;
  without it, the order must fill its whole target. A buy must state `max_continuous_fee`. They check the funding source of every offer.
- These breaks ship in one minor release per package, under a scoped exception, because orders built for
  the previous build revert on every chain.
- The symbols move to the normal entry points: builders, types and errors to the root, the ABI to `/abis`,
  the entity to `/entities`, and the two action types into `TransactionAction`. The deprecated `/unaudited` path keeps synchronous
  `buildTx()` and accepts calls without snapshots until the next major. These callers must still migrate
  the target. They share the static price checks and encoders, but must run preflight separately.
  Supplied snapshots are checked. The ABI and error constructors are shared across entry points.

This does not cover the bundle's entrypoint that cancels and publishes offers.

## Invariants

- The ABI matches the deployed build → selector tests and fork tests that run its bytecode.
- An order that fills nothing cannot succeed on a finite target → builder and verifier unit tests.
- No sell offer below the floor can be signed → builder and verifier unit tests, and a fork test that repays between
  the checks and the execution.
- A buy whose funding sources do not all match the intent is rejected → verifier unit tests.

## Rejected alternatives

- **Judge a sell's floor on the credit repaid when it is checked.** Rejected because a later repayment changes the
  average the bundle compares, and the signed order stays valid.
- **Make `buildTx()` throw until `getRequirements()` has resolved.** Rejected because an order checked on one instance
  could not be built on another (ADR-2026-09-23-stateless-entity-flows).
- **Keep total bounds and derive the price.** Rejected because a sell of all the credit has no
  known size, so its total has no equivalent price.
- **Remove `/unaudited` at once.** Rejected because published `calldata-verifier` releases load
  their ABI from it and accept any later `morpho-sdk` 10.x, so they would fail to load.
- **One funding source per offer in the builder.** Rejected for now because simulation attributes
  a buy's funding withdrawal to a single source.

## References

- ADR-2026-12-03-unaudited-midnight-adapter-market-orders: supersedes its exposure through
  `/unaudited`, its semver exemption, its order targets, the credit
  check of a sell of all the credit, and its pinned bundle commit.
- ADR-2026-12-17-midnight-take-bound-walked-fill: the reference price walk.
