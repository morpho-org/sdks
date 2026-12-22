# ADR-2026-12-21: Permit TideFi in 0x leverage quotes

| Field      | Value                                                           |
| ---------- | --------------------------------------------------------------- |
| **Date**   | 2026-12-21                                                      |
| **Author** | @milanmorpho                                                    |
| **Scope**  | Packages and target versions: `morpho-sdk` next patch (10.x) |

_Frozen after merge; only superseded-by entries in References change._

## Context

The SDK excluded TideFi after replays of Base quotes on a fork succeeded at one second
and consistently reverted at six and ten seconds. The experiment held calldata and
chain state fixed at the quote block and advanced only the clock. It showed the risk
of trading against a stale price. It could never include the fresh prices TideFi
posted in subsequent live blocks, so it established no six-second expiry for a live
quote. The blanket exclusion also removed TideFi liquidity when updates arrived on time.

A replay of the same swap calldata from [a Base transaction](https://basescan.org/tx/0xbf1de669dd138946ad84781eb7ead745850664bbaa50198065141e33752f8623)
emitted a TideFi event on forks of blocks 73,405,653 and 73,405,703, each two seconds
after its block timestamp. At the later execution time the earlier state reverted
with `0x08f8d789`. The swap could still fill after that delay. The whole chain state
advanced between forks, so the replay could not isolate the effect of a price update.

## Decision

Permit 0x to route through TideFi on every supported chain for Lever, exact-input
Delever, exact-output Delever and Close. Under INV-14, remove only `TideFi` from
`ZERO_EX_LEVERAGE_EXCLUDED_SOURCES`. This patch restores access to that liquidity
without changing any function signature. Services that verify a signed response
must reconstruct the same request URL as the quoting service, including the exact
exclusion list. Coordinate their upgrade because the two lists produce different URLs.

We accept the risk that a missing or stale update prevents a fill, or that a fresh
price moves beyond the signed slippage bounds. Either can revert the transaction
before the action deadline. The user pays gas for a mined revert and a failed
Delever or Close leaves the position exposed. Request a fresh quote and simulate
again before retrying. If exits keep failing, a user with loan tokens can repay
directly on Morpho Blue and withdraw collateral as position health allows.

## Invariants

- `fetchZeroExQuote` sends `0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2` as
  `excludedSources` → assert the exact list in the shared request builder's tests.
- TideFi receives no validation exception → INV-14 tests must still reject invalid
  calldata, signed orders, short time bounds and invalid fees. The bundle enforces
  the signed input cap and output floor (INV-13). Default response verification
  must reject a signature bound to a different query (INV-18).
- Revisit TideFi eligibility if live fills regularly fail during normal signing
  and inclusion delays, or if TideFi stops refreshing prices each block.

## References

- ADR-2026-12-02-leverage-amm-only-quotes
- ADR-2026-12-03-leverage-delever-exact-output-quotes
- ADR-2026-12-11-zero-ex-response-signatures
