# ADR-2026-12-09: EVM simulation — Morpho authorizations from any authorizer

| Field      | Value                        |
| ---------- | ---------------------------- |
| **Date**   | 2026-12-09                   |
| **Author** | @Foulks-Plb                  |
| **Scope**  | `@morpho-org/evm-simulation` |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-10-22 checked only grants the simulation sender made, and let Morpho `SetAuthorization`
events from any other authorizer pass. A sender's BlueBuyCallback holds a Blue position of its own
and is controlled by the sender, so a bundle could have that callback authorize another account on
its position, and `simulate()` still accepted the bundle. Because the callback is a contract the
sender deploys, its grants never carry the sender's address as `authorizer`.

## Decision

Every Morpho Blue `SetAuthorization` grant (`newIsAuthorized` true) emitted by the registered
Morpho contract is checked against the operation-derived plus explicit approval allowlist, whatever
its `authorizer`. Revocations still pass.

- `midnightSupplyBlueMakeLend` derives the one grant a newly deployed BlueBuyCallback emits: the
  callback at the CREATE2 address computed from the registered `midnightBlueBuyCallbackFactory`,
  the sender and `callbackSalt` authorizing the sender. Without that factory in the chain registry
  `simulate()` fails closed with `UnsupportedChainError` before any RPC call; a custom registry that sets
  it to the zero address passes that preflight and fails closed with `ApprovalCheckUnavailableError`.
- Any other grant from an authorizer that isn't the sender needs an explicit `morphoAuthorization`
  entry in `limits.approvals`, which covers the whole bundle, or a granting `blueAuthorization`
  effect, which allows that pair only in the transaction it is bound to.
- Token, Permit2, ERC-721 and Midnight checks keep the owner rules of ADR-2026-10-22.
- `limits: "none"` still opts out of approval checks.
- No public symbol changes. A bundle that passed only because a non-sender grant was unchecked now
  fails with `UnexpectedMorphoAuthorizationError`, so this ships as an `evm-simulation` patch.

## Invariants

- A Morpho grant from an authorizer other than the sender, outside the allowlist, fails with
  `UnexpectedMorphoAuthorizationError` → approval-event unit tests and the
  `blueWithdrawBuyCallback` pinned-fork test.
- `midnightSupplyBlueMakeLend` allows only its own BlueBuyCallback, derived from the sender and
  `callbackSalt`, authorizing the sender; a mismatched salt or a missing factory fails →
  approval-limit unit tests; the derived grant passes in the `midnightSupplyBlueMakeLend`
  pinned-fork tests.
- Morpho revocations from any authorizer pass → approval-event unit tests.

## Rejected alternatives

- **Keep the sender-only filter and add the sender's callbacks as owners.** Rejected because the
  simulator would have to discover every contract the sender controls; checking all authorizers
  needs no discovery and fails closed.

## References

- [ADR-2026-10-22: EVM simulation — sender approval allowlist](./ADR-2026-10-22-evm-simulation-approval-allowlist.md) — this decision supersedes its sender-only rule for Morpho authorizations.
