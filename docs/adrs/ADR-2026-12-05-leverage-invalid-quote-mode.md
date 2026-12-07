# ADR-2026-12-05: Distinguish invalid quote modes from incompatible modes

| Field      | Value                   |
| ---------- | ----------------------- |
| **Date**   | 2026-12-05              |
| **Author** | @Foulks-Plb             |
| **Scope**  | `morpho-sdk` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

Delever accepted both recognized quote modes, so it could not receive a recognized
but incompatible mode. Yet a malformed quote from JavaScript produced a mismatch
error whose `actual` field promised a recognized mode. Consumers could not rely
on that type when handling the error.

## Decision

For caller-supplied SDK quotes, an unrecognized mode throws
`ZeroExQuoteInvalidModeError(actual: unknown)`, a `ZeroExQuoteError` whose
`readonly actual: unknown` preserves the supplied value. A recognized mode that
does not fit the action still throws `ZeroExQuoteTypeMismatchError`. The new
public error requires a minor release. Accepted quotes, their calldata and the
classification of malformed HTTP responses do not change.

## Invariants

- An unrecognized mode retains its original value → malformed quote tests cover strings and numbers.
- A recognized but incompatible mode reports the required and supplied modes → mismatch tests check both fields.

## References

- [ADR-2026-12-03-leverage-delever-exact-output-quotes](./ADR-2026-12-03-leverage-delever-exact-output-quotes.md): supersedes only its refusal for a Delever quote in neither mode.
