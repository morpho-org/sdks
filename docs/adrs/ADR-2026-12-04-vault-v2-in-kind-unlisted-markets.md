# ADR-2026-12-04: Vault V2 in-kind redemption rejects markets outside the adapter's market list

| Field      | Value                       |
| ---------- | --------------------------- |
| **Date**   | 2026-12-04                  |
| **Author** | @foulques                   |
| **Scope**  | Packages: `morpho-sdk`      |

_Frozen after merge; only superseded-by entries in References change._

## Context

A `MorphoMarketV1AdapterV2` keeps an on-chain list of the markets it is allocated to, `marketIds`,
and drops a market from it once the market's allocation reaches zero. The adapter can still hold
supply shares in a dropped market: a deallocation that leaves less than one asset unit of shares
rounds the new allocation down to zero, and later interest makes those shares worth one unit or
more. The vault's per-market allocation is only written by allocations and deallocations, so it
stays at zero while the adapter's `expectedSupplyAssets` for that market becomes positive.

`vaultExitBundlesV1InKindRedemptionVaultV2` walks the caller's market list and force-deallocates
every market whose `expectedSupplyAssets` is positive. Vault V2 rejects a deallocation from a
market whose allocation is zero (`ZeroAllocation()`), so reaching such a market reverts the whole
exit.

The SDK's earlier in-kind decision treated a listed market absent from the adapter's market list
as contributing zero, on the assumption that the contract would also skip it. The SDK snapshot
does not read supply shares for markets outside that list, so it cannot tell a harmless entry
from one that reverts. In-kind exit exists to keep exits live for depositors of illiquid vaults,
so a quote that the SDK accepts but the chain rejects defeats its purpose.

## Decision

The Vault V2 `inKindRedeem` entity flow, and every flow that shares its quote, rejects a market
list that names any market absent from the snapshot adapter's `marketIds`, by throwing the typed
`InKindRedeemMarketNotInAdapterError` (carrying the adapter and the offending market id) before
any requirement or transaction is exposed.

- It supersedes the earlier rule that such markets contribute zero, wherever ADR-2026-07-27 states
  it: the Vault V2 "Unknown markets" entry of the V1/V2 differences table, the "entry silently
  contributes zero" validation-matrix row, the absent-market clause of its
  security-invariant tests, and the "Markets absent from the adapter snapshot contribute zero"
  assumption. The rest of the earlier in-kind decision stands.
- Callers can no longer pass a comprehensive ordered list that includes markets the adapter does
  not list yet, such as markets whose addition is still timelocked. Such an entry contributed zero
  to the quote's asset coverage and peak balance but stayed in the calldata, so it could supply
  assets if the vault allocated to that market before execution. Ending this forward-looking use is deliberate: the SDK cannot tell such an
  entry apart from a dropped market that still holds shares. Callers rebuild the list from the
  current snapshot instead.
- The check is on list membership, not on coverage: the entry is rejected wherever it sits in the
  list, because whether the on-chain loop reaches it depends on live state.
- The check only covers markets missing from `marketIds` when the quote is built. An allocator
  deallocation that rounds a listed market's allocation to zero before execution removes it from
  the list, and if the exit loop then reaches that market with leftover shares worth one unit or
  more, the exit still reverts with `ZeroAllocation()`. ADR-2026-07-27's drift section (timelocked
  removals, `panic 0x32`) does not describe this mechanism.
- The standalone `vaultV2InKindRedeem` action reads no state, so it cannot apply the check; its
  documentation states that callers must pass only markets in the adapter's market list.
- Vault V1 in-kind redemption is unaffected: the contract skips markets the vault has not enabled.
- Ships as a minor release of `morpho-sdk`, which the new exported error requires. The inputs
  rejected from now on contributed zero to the quote's asset coverage and peak balance (the
  share-allowance buffer counted every entry); on-chain they could revert the exit, do nothing, or
  supply assets after a later allocation.

## Invariants

- A Vault V2 in-kind quote never includes a market absent from the adapter's `marketIds` → an
  entity test passing such a market, alone or after covering markets, expects
  `InKindRedeemMarketNotInAdapterError`.
- Revisit if Vault V2 or the adapter stops rejecting deallocations from zero-allocation markets,
  or if snapshots start carrying supply shares for markets outside `marketIds`.

## References

- [`ADR-2026-07-27`](./ADR-2026-07-27-vault-exit-in-kind-redemption.md) — the in-kind redemption decision whose unlisted-market row this supersedes
