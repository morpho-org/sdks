# ADR-2026-12-29: A caller cap bounds the permit of a repay in shares or of all debt

| Field      | Value                                                       |
| ---------- | ----------------------------------------------------------- |
| **Date**   | 2026-12-29                                                  |
| **Author** | @Foulks-Plb                                                 |
| **Scope**  | `calldata-verifier` and `calldata-verifier-go`: next 0.x minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-12-17 made `verifyActionResponse` refuse the token permit of a `blue.repay` in shares or
`all`: the debt grows with interest, so neither the intent nor the calldata gave the permit an
amount. Its caller had to request `signature_mode: 'none'` and fund the repay with an approval.
Consumer apps already computed the most such a repay should pull from their own market state, but
had no way to pass it, so a full repay with a permit stayed outside the verifier.

BlueBundlesV1 uses one value, `maxRepayAssets`, both as the permit's amount and as the amount it
pulls, then refunds what it did not use. An unlimited permit is therefore not an option.

## Decision

- `blue.repay` intents gain an optional `max_repay_assets` (`MaxRepayAssets` in Go), in loan-token
  base units, referral fee included. The caller computes it from its own market state, never from
  the response. Adding it is a minor change.
- With the cap, a permit for a repay in shares or `all` is accepted for a value from 1 to the cap.
  A value below the debt can only make the repay revert; it cannot take more than the caller chose.
- Without the cap, that permit still throws `CalldataUnsupportedError`.
- The cap also bounds the encoded `maxRepayAssets` of every repay, and lowers the existing bound of
  an exact repay's permit.
- Zero, uint256-max and a malformed value throw `CalldataAmountError`, as does a cap below an exact
  repay's amount. All are refused before any permit or authorization is returned.
- The rest of ADR-2026-12-17 stands.

## Invariants

- No repay permit or encoded `maxRepayAssets` above the cap verifies → tests one unit above the cap
  and at uint256-max, in both ports.
- An uncapped permit for a repay in shares or `all` never verifies → a test in both ports.
- Revisit if a bundle separates the permit's amount from the amount it pulls.

## Rejected alternatives

- **Derive the cap from the response.** Rejected because the response would then bound itself.
- **Read the debt inside the verifier.** Rejected because the verifier stays pure and offline.

## References

- ADR-2026-12-17-calldata-verifier-verifies-whole-action-responses
- ADR-2026-10-21-unlimited-sdk-approvals
