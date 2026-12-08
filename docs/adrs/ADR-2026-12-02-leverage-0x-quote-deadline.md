# ADR-2026-12-02: Leverage 0x quotes carry the bundle deadline

| Field      | Value                                       |
| ---------- | ------------------------------------------- |
| **Date**   | 2026-12-02                                  |
| **Author** | @Foulks-Plb                                 |
| **Scope**  | Packages and target versions: `morpho-sdk` next minor (10.x) |

_Frozen after merge; only superseded-by entries in References change._

## Context

A leverage action signs one deadline, the leverage data block plus one hour (`leverageDeadline`).
The 0x swap inside it carries a second one: on the AllowanceHolder path, the Settler action that
pulls the sell token takes the taker's `PermitTransferFrom`, and Settler reverts with
`SignatureExpired(uint256)` (selector `0xcd21db4f`) once `block.timestamp` is past its deadline
([Permit2Payment.sol L484 at `243fb92`](https://github.com/0xProject/0x-settler/blob/243fb921232caedc27eb84f1f5820e84618dcd8b/src/core/Permit2Payment.sol#L484)).
0x sets that permit deadline to its quote block's timestamp plus 300 seconds; every one of the ten
original recordings of S-5 of ADR-2026-11-25-zero-ex-leverage-sdk-actions shows exactly that. So a
leverage transaction sent more than five minutes after its quote reverts while the bundle's own
deadline still allows it.

0x's allowance-holder quote API accepts a `deadline` query parameter, in unix seconds, that 0x does
not document. Requested live on Base, `deadline=1999999999` put `1999999999` in the permit
deadline; `expiry` was ignored. The project owner approved using it with the one-hour bundle
deadline: « go pour le paramètre deadline de 0x avec 1h ».

The Settler actions that pull the sell token under the taker-submitted `execute` are `TRANSFER_FROM`
and the `*_VIP` actions `UNISWAPV4_VIP`, `BALANCERV3_VIP`, `PANCAKE_INFINITY_VIP`, `UNISWAPV3_VIP`,
`CURVE_TRICRYPTO_VIP` and `EKUBOV3_VIP`
([ISettlerActions.sol at `243fb92`](https://github.com/0xProject/0x-settler/blob/243fb921232caedc27eb84f1f5820e84618dcd8b/src/ISettlerActions.sol)).
Each takes `address recipient` and then the static `PermitTransferFrom`
`((address token, uint256 amount), uint256 nonce, uint256 deadline)`, so the deadline is the fifth
ABI word after the selector.

## Decision

- `fetchZeroExQuote` takes a required `deadline: bigint`, in Unix seconds, and sends it as the
  `deadline` query parameter. Callers pass the
  deadline the builder signs, `leverageDeadline(leverageData)`.
- `validateZeroExQuote` takes the same required `deadline: bigint` and, in the walk of
  ADR-2026-12-02-leverage-amm-only-quotes:
  - accepts a permit action listed above only as the first top-level action, where Settler runs it,
    and refuses one elsewhere with `ZeroExQuoteUnsupportedActionError`;
  - refuses that permit when its deadline is not equal to `deadline`, with
    `ZeroExQuoteDeadlineMismatchError`, a `ZeroExQuoteError` whose fallback is a new quote fetched
    with the bundle deadline;
  - accepts `NATIVE_CHECK` and `ATTEST` only at the top level, with a deadline at least `deadline`,
    refusing an earlier one with `ZeroExQuoteDeadlineMismatchError`;
  - refuses an opaque `BASIC` or `BASIC_PUSH` call that carries a word inside the window before
    `deadline` with `ZeroExQuoteShortTimeBoundError`; a word equal to `deadline` passes.
  A decoded `execute` with no permit action has no permit deadline to check. A layer that does not
  decode is refused for every bundle.
- The Lever, Delever and Close builders check the quote against the deadline they sign.
- S-5's ten original recordings are not re-recorded; each keeps the permit deadline 0x wrote, its
  quote block plus 300 seconds. How each scenario meets the permit check:
  - The validation cases of S-5 of ADR-2026-11-25-zero-ex-leverage-sdk-actions, as amended by
    ADR-2026-12-02-leverage-amm-only-quotes, pass each unmodified recording the deadline its own
    permit carries. The six of its ten recordings that ADR-2026-12-02-leverage-amm-only-quotes
    accepts, named there, pass on that deadline.
  - Every fork round trip that builds from an original recording, the fork cases of S-5, S-8 and
    S-28 included, fetches through `fetchZeroExQuote` with the leverage deadline,
    served by a test fetch that rewrites the recording the way 0x writes a requested deadline:
    every 32-byte word of its Settler actions equal to the recorded permit deadline becomes the
    requested one. Those builds pass the permit check on `leverageDeadline(leverageData)` and
    execute.
  - An unmodified original recording checked against any other deadline, the leverage deadline
    included, is
    refused with `ZeroExQuoteDeadlineMismatchError`; a recorded test checks one against its permit
    deadline plus 3,300 seconds.
- Quotes recorded live with the `deadline` parameter are neither rewritten nor refused: each is
  validated as recorded against the deadline it was requested with. Two of them, on Base and on
  mainnet, show 0x writing the requested deadline into the permit, and so ground the fork rewrite;
  the eight time-bound recordings of ADR-2026-12-02-leverage-amm-only-quotes are the others.
- The leverage stack is unreleased, so the new required parameters are not a breaking change for
  any published version.

## Invariants

- Every quote request sends the caller's deadline → the `fetchZeroExQuote` request tests read
  `deadline` from the URL.
- A permit whose deadline differs from the bundle deadline, or a time check before it, refuses → the
  `validateZeroExQuote` deadline and Settler-action tests and the recorded-quote deadline-mismatch
  test.
- 0x writes a requested deadline into the permit → the recorded live-deadline quote tests.
- A Lever whose permit deadline is the bundle deadline executes until that deadline and reverts with
  `SignatureExpired` after it → the Lever fork test.
- A Base AMM-only Lever and Delever quoted with the bundle deadline land one second past 0x's default
  permit deadline → the Lever and Delever fork tests.
- The parameter is undocumented. If 0x stops honoring it, the quote's permit comes back with its
  default deadline and validation refuses it: the failure is loud. A venue whose validity depends on
  an offchain keeper or oracle feed carries no time bound in the calldata, so this record does not
  cover it; only the exclusion list of ADR-2026-12-02-leverage-amm-only-quotes keeps such a source
  out, and only for quotes fetched through `fetchZeroExQuote`: an integrator who supplies raw quotes
  must request them with the same exclusions.
  Revisit if 0x documents, renames or removes the parameter, or Settler adds a permit action.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  the leverage deadline and the quote validation this record extends.
- [`ADR-2026-12-02-leverage-amm-only-quotes`](./ADR-2026-12-02-leverage-amm-only-quotes.md): the
  Settler action walk these rules are part of, and the exclusion list.
