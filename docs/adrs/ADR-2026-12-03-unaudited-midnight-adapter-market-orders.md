# ADR-2026-12-03: Unaudited Midnight adapter market orders on MidnightAdapterBundlesV1

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-12-03 |
| **Author** | @Foulks-Plb |
| **Scope**  | Packages and first versions: `morpho-sdk` 10.6.0, `morpho-ts` 4.6.0, `evm-simulation` 9.3.0, `calldata-verifier` 0.5.0 |

_Frozen after merge; only superseded-by entries in References change._

## Context

A Vault V2 allocator takes Midnight offers for the vault through the vault's MidnightAdapter, one
`take` per offer. MidnightAdapterBundlesV1 (morpho-org/bundles at `d40a9ad`, for MidnightAdapter
at vault-v2 `600b2cc`, whose `take` returns `(buyerAssets, sellerAssets)` since vault-v2 #1430)
turns a list of offers into one market order with a target and a slippage bound. It has four
entrypoints, buy or sell, each with a units target or an assets target. The caller must be an allocator of the adapter's
parent vault, and the bundle must itself be an allocator of that vault. The adapter needs a role
in that vault too, because it allocates or deallocates for each offer it takes: an allocator to
buy, and an allocator or sentinel to sell. The vault pays and
receives through the adapter, so the caller grants no approval and sends no native value, and the
bundle takes no referral fee. A sell first withdraws the adapter's repaid credit at par, then
sells the rest to buy offers; a units target of `maxUint256` sells all the adapter's credit. A buy
forwards `takerCallbackData = abi.encode(fundingAdapter, fundingData)` to the adapter, which
selects where the vault finds the assets it pays: its idle assets, a deallocation from another
adapter, or a withdrawal of repaid credit from another Midnight market of the same adapter.
The bundle has no reentrancy lock. A take can call out to the offer's maker, its ratifier and the
taker callback, and any of them can call the bundle again. That nested call passes only when its
caller is an allocator of the adapter's parent vault. It runs inside the same transaction.

The bundle was not audited and not deployed, and its interface could still change before it was.
Allocators needed it before then, while the SDK's integrators must never mistake it for audited
surface. The repository's rules pulled the other way: every action ships with evm-simulation and
calldata-verifier support, and every published symbol follows strict semver, so a break would
cost a major release while the contract was still moving.

## Decision

The SDK exposes MidnightAdapterBundlesV1 market orders as two intents, buy and sell, through a
dedicated `@morpho-org/morpho-sdk/unaudited` subpath only. Every symbol tied to the bundle in any
package is marked unaudited. Only the symbols, packages and version ranges listed in the
`docs/EXCEPTIONS.md` entry are exempt from the major-bump and deprecation steps until the bundle
is audited.

### Exposure

- `morpho-sdk` exports the bundle ABI, the two builders, their parameter, funding and action
  types, their errors and the allocator-checking entity only from
  `@morpho-org/morpho-sdk/unaudited`. The root barrel and every other subpath export none of them,
  and no root type union (such as `TransactionAction`) gains their action types. There is no
  runtime opt-in flag: importing the subpath is the opt-in.
- `evm-simulation`'s `toSimulationLimits` accepts `TransactionAction` or one of the two unaudited
  action types, through a type-only import from `/unaudited`, so callers derive limits for these
  actions without a cast. This is a scoped exception to the SDK's new-operation checklist, which
  asks for membership in `TransactionAction` and puts action types in `src/types` and errors in
  `error.ts`, both re-exported from the root barrel. The unaudited action types and errors live
  under `src/unaudited` instead.
- The JSDoc of every symbol tied to the bundle, in every package, states that the underlying
  MidnightAdapterBundlesV1 contract is not audited.
- The bundle's address is the optional registry key `bundles.midnightAdapterBundlesV1` in
  `morpho-ts`. It is absent on every chain until the bundle is deployed, and builders throw
  `UnknownAddressError` without it. Tests deploy the bundle from pinned bytecode on a fork and
  register its address for the test only.
- `evm-simulation` and `calldata-verifier` add the members their rules require to their existing
  unions: the operation types `midnightAdapterBuy` and `midnightAdapterSell`, and the action ids
  `vault_v2.midnight_adapter_buy` and `vault_v2.midnight_adapter_sell` with their intent types.
  `calldata-verifier` imports only the bundle ABI from `@morpho-org/morpho-sdk/unaudited` and
  defines its own intent types; `evm-simulation` imports only the two action types from it, as
  type-only imports. Neither imports them from the root barrel or `/abis`.

### One action per intent

Following ADR-2026-10-02-midnight-bundles-v2-sdk-actions, each intent has one pure builder whose
target type selects the entrypoint:

| Builder | Entrypoints | Target |
| --- | --- | --- |
| `midnightAdapterSell` | `midnightAdapterBundlesV1SellWith{Units,Assets}Target` | `MidnightSellTarget`; `units: maxUint256` sells all the adapter's credit |
| `midnightAdapterBuy` | `midnightAdapterBundlesV1BuyWith{Units,Assets}Target` | `MidnightBuyTarget`, plus `funding` and `maxContinuousFee` |

```ts
type MidnightAdapterBuyFunding =
  | { readonly type: "idle" }
  | { readonly type: "midnightMarket"; readonly market: MarketInput }
  | { readonly type: "morphoMarketV1Adapter"; readonly adapter: Address; readonly marketParams: MarketParams }
  | { readonly type: "morphoVaultV1Adapter"; readonly adapter: Address }
  | { readonly type: "midnightAdapter"; readonly adapter: Address; readonly market: MarketInput };
```

The SDK encodes `takerCallbackData` from this union and accepts no raw bytes: `idle` is
`(address(0), "")`, `midnightMarket` withdraws repaid credit from another market of the same
adapter as `(adapter, abi.encode(market))`, and the adapter variants deallocate from another
adapter of the vault with that adapter kind's deallocation data (`abi.encode(marketParams)`,
empty bytes, `abi.encode(market)`). The adapter routes on `fundingAdapter` alone, so the builders
reject a zero `adapter` and the order's own adapter in the three adapter variants: those addresses
would take the idle and same-adapter paths whatever the variant says. The order's own market is not a
valid `midnightMarket` funding market: its par withdrawal would lower the net position that a buy's
units check measures (see Measured accounts), so the builder and the verifier both reject it.

The calldata verifier decodes every variant and matches the funding address and its parameters
against the intent. Calldata cannot show that the address is an adapter of the declared kind on the
same vault. That is checked by what reads chain state: the vault's `deallocate` reverts for an
address that is not one of its adapters, and evm-simulation measures the order's effects.

### Position checks

evm-simulation checks the declared adapter's Midnight position as it checks the sender's. The
changes an order expects pass: a sell's `Take` and `Withdraw` events on the declared market, and a
buy's `Withdraw` of repaid credit on its funding market by the adapter that funds it: the order's
adapter for `midnightMarket` funding, or the funding adapter for `midnightAdapter` funding. That withdrawal pays out at par, so it is expected only up
to the `buyerAssets` the buys it funds paid in their `Take` events; withdrawn units above that total,
including a withdrawal no take spends, are a finding on the funding adapter. Any
other event that the sender check treats as shrinking a position (a seller-side `Take`, a
`Withdraw` or a `WithdrawCollateral`) and that shrinks the adapter's position, such as a withdrawal
on another market, is an `UNEXPECTED_POSITION_CHANGE` finding, and tests cover both the allowed funding withdrawal and a
withdrawal on an unrelated market. A nonzero buyer-side `Take` by a declared adapter on a market
that no buy of that adapter declares is a finding too, because the vault pays for it and no limit
measures it. These findings stay non-blocking warnings under the existing
owner-position-change exception, so one policy covers the sender and the adapter: the SDK reports
the evidence, and a signing service must reject non-empty `report.warnings` before it enables these
orders.

### Measured accounts

Slippage checks in evm-simulation measure the adapter and its vault, never the sender. The calldata
does not carry the vault, so each order takes the vault it is placed for and its limit names it;
before any measurement, simulation reads the adapter's `parentVault()` at the pinned block and fails
with a typed error when it differs. A sell's
units are the decrease in the adapter's Midnight credit, and its proceeds are the increase in the
vault's loan-token balance, which receives both the par withdrawal and the sale. That balance change
covers the whole bundle and cannot be attributed to one order, so a sell whose balance measurement
overlaps another operation's fails validation. A buy's units are
the increase in the adapter's net Midnight position, and its assets paid are the sum of
`buyerAssets` in the order's Midnight `Take` events on the declared market where the adapter is the
taker: a buy funded by another adapter or another market leaves the vault's idle balance unchanged,
so that balance cannot bound it. The tests include a buy funded by another adapter that pays more
than its quote, which simulation rejects.

These measurements, the position checks and the retention check all cover the whole simulated
transaction, so none of them relies on a reentrancy lock: a nested call into the bundle during a
take is checked like any other effect of the transaction. An effect that a declared operation or
funding withdrawal covers, for its adapter, market and direction, counts toward that operation's
limits; an effect on a declared adapter that nothing in the request covers is a position finding.
A nested order through an adapter the request does not declare is not checked on its own, and a
nested sell through another adapter of the same vault adds to the vault balance that a declared
sell's proceeds measure. Only an allocator of the vault can make such an order, and that allocator
could call the vault or its adapters directly even when the bundle had a lock, so it depends on
how far the vault trusts its allocators. The calldata verifier matches only the top-level call the
allocator signs.

### Allocator checks

Builders read no state. The entity follows the package's lazy-handle shape: creating a handle runs
the pure builder, so field errors come before any read; `getRequirements()` makes every read at one
block. It reads the adapter's parent vault and throws a typed error when it is not the entity's
vault, then checks three roles, throwing a typed error for each: the sender and the bundle
must be allocators of it, and the adapter must be an allocator for a buy, or an allocator or
sentinel for a sell that supplies offers. A sell without offers only withdraws at par through the
bundle, so it skips the adapter's role; a sell with offers checks it even when the par withdrawal
might cover the target, because that depends on state at execution. Last, it checks the balance the
order spends, with a typed error each: a sell needs the adapter's credit on the market, repaid credit
included, to cover a finite units target or an assets target, or to reach its `minSellerAssets` when
it sells all the credit, since a unit sells for at most one asset; a sell without offers also needs
the smaller of that credit and the market's `withdrawable` to cover the target, or the whole credit
when it sells all of it, because it fills only from the par withdrawal; an idle-funded buy of exact
assets needs the vault's loan-token balance to cover them. `buildTx()` returns the
builder's transaction without reading state. Because
`buildTx()` stays synchronous and shares no state with `getRequirements()`, the checks hold only
when the caller awaits `getRequirements()` before sending, as with the vault exit pre-flight checks.
These checks mirror the contract's own and never replace or relax them.

### Semver

While the bundle is unaudited, the symbols above may break in a minor release whose changeset
describes the break, without a major bump or deprecation steps. The scope is recorded in
`docs/EXCEPTIONS.md`: it starts at the first versions above and ends when the bundle is audited
or at each package's next major, whichever comes first; graduating a symbol then follows the normal
rules.

## Invariants

- Nothing tied to the bundle is reachable from the `morpho-sdk` root barrel or another subpath →
  a unit test that compares the root and subpath exports with the `/unaudited` export list.
- Every `/unaudited` export carries the unaudited note → a unit test that reads each exported
  declaration's JSDoc. The members outside `/unaudited` (the registry key, the operation types, the
  action ids and their intent types) are union members and object keys that such a scan cannot
  reach, so review checks their note.
- The SDK's MidnightAdapter ABI matches vault-v2 `600b2cc`, `take` outputs included → a `morpho-ts`
  unit test of those outputs, and fork tests that fill orders through the bundle against a
  MidnightAdapter factory built from that commit.
- Without `bundles.midnightAdapterBundlesV1`, every builder throws `UnknownAddressError` → builder
  unit tests.
- The ABI matches the pinned bundle commit → an ABI selector test, and the commit named next to the
  ABI. Revisit if the bundle's pull request moves past `d40a9ad`.
- Each funding variant encodes and decodes to the same source, and the adapter variants reject a
  zero address and the order's own adapter → builder and verifier unit tests, and a fork test per
  variant.
- An order for a vault that is not the adapter's parent vault fails before any measurement or role
  read → evm-simulation unit and fork tests, and an entity fork test.
- Each builder has an evm-simulation operation and a calldata-verifier rule in the same pull
  request → repository rule, checked in review.

## Rejected alternatives

- **Root exports with a runtime opt-in flag.** Rejected because a flag is set once and forgotten,
  while an import path names the risk at every call site.
- **Raw `takerCallbackData`, or idle funding only.** Raw bytes would leave the verifier unable to
  match the funding source against the intent; idle only would block funding sources the adapter
  supports.
- **A registry address before deployment.** Rejected because no address exists; an unregistered
  key fails closed with a typed error.

## References

- ADR-2026-10-02-midnight-bundles-v2-sdk-actions: one action per intent and the
  `MidnightBuyTarget` and `MidnightSellTarget` targets.
- ADR-2026-09-18-evm-simulation-calldata-verification: simulation and calldata verification for
  every action.
- ADR-2026-11-04-transaction-plan-format: precedent for a scoped semver exemption on beta APIs.
- Exposure through `/unaudited`, semver exemption, order targets, the credit check of a sell of all the credit, and the pinned bundle commit superseded by ADR-2026-12-28-midnight-adapter-bundle-price-limits.
