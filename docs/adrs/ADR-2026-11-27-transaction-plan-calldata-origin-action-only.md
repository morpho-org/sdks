# ADR-2026-11-27: TransactionPlan calldata origin on action transactions only

| Field | Value |
| --- | --- |
| **Date** | 2026-11-27 |
| **Author** | @jinmel |
| **Scope** | `morpho-sdk`; experimental TransactionPlan building |

_Frozen after merge; only superseded-by entries in References change._

## Context

TransactionPlan appended `calldataOrigin` verbatim to every built transaction, including the
ERC-20 approvals, Morpho authorizations and Midnight authorizations a plan builds before its
operation. Entity flows appended `metadata.origin` only to the operation transaction and left
those prerequisites untagged, so the two paths produced different approval and authorization
calldata for the same intent. The origin attributes the operation an integrator routes, so it
belongs on operation steps whichever contract they call, including direct calls to Morpho or
Midnight core such as Midnight's `cancelOffers`. Approval and authorization steps only grant the
access an operation needs; tagging them adds no attribution, and trailing bytes on token
approvals add compatibility risk.

## Decision

When a plan carries `calldataOrigin`, building appends it verbatim only to the plan's operation
transactions. `erc20Approval`, `morphoAuthorization` and `midnightAuthorization` steps build
without it, matching the entity path. Permits and Morpho authorization signatures are off-chain
and are unaffected.

Preparation, validation and the stored format are unchanged: preparation still requires a
non-empty, byte-aligned hex `calldataOrigin`, and stored plans keep following the header rules of
ADR-2026-11-19-transaction-plan-validation-boundary. The stored format version does not change.
Stored plans that carry an origin, including format-2 recipes saved before this change, build the
same operation calldata but untagged prerequisites, so the fixed-byte guarantee for stored recipes
no longer covers the prerequisite steps of plans that carry an origin. The changed bytes are a
documented break of the experimental TransactionPlan output, so they ship in a minor release with a
changeset that describes the break, as the experimental TransactionPlan policy requires.

## Invariants

- Every action type has an explicit role, prerequisite or operation, so a new type does not
  compile until its role is chosen → the TypeScript compiler, through an exhaustive role
  classification in the TransactionPlan builder.
- Only `erc20Approval`, `morphoAuthorization` and `midnightAuthorization` build without the
  origin, by step type rather than position, and operation steps end with the origin byte for
  byte → TransactionPlan builder tests, including a Midnight take-lend plan with an origin.
- For the same inputs and an origin both paths accept (byte-aligned, at most 4 bytes, and no
  entity metadata timestamp), the Blue and Vault plan and entity paths build identical
  prerequisite and operation calldata → parity tests. Midnight alignment rests on the Midnight
  entity's approval and authorization requirement builders taking no metadata. This decision
  changes which steps carry the origin, not which origins each path accepts. The entity path
  drops origins longer than 4 bytes, while a plan appends any valid origin unchanged → a parity
  test pins that difference. The entity path can also add a metadata timestamp, which plans
  never carry → the metadata helper unit tests.

## Rejected alternatives

- **Tag prerequisites on the entity path too.** Rejected because it changes the stable path's
  calldata for every integrator to align with an experimental one.
- **Bump the stored format to 3, or keep tagging prerequisites of plans saved before this
  change.** ADR-2026-11-17 bumped the version rather than reinterpret a supported format.
  Rejected here because the stored shape and every field are unchanged, and the rebuilt
  prerequisites differ only by dropping trailing bytes: selector, spender, amount, authorized
  address and `onBehalf` are identical, and the operation calldata is unchanged. A new version
  would force every integrator to migrate stored plans whose recipe and ABI arguments stay the
  same, and a second build rule for old plans would keep the token-compatibility risk alive. The
  rebuilt approval bytes do differ, though: a token that rejected an approval because of its
  trailing origin can accept the rebuilt one, so an earlier simulation of that approval may no
  longer hold. The changeset tells integrators who compare rebuilt bytes that stored plans
  rebuild with untagged prerequisites.

## References

- ADR-2026-11-04-transaction-plan-format: supersedes its rule that `calldataOrigin` is
  appended to every built transaction, and its guarantee that a supported version's stored recipes
  build to the same bytes, for the prerequisite steps of plans that carry an origin.
- ADR-2026-11-17-transaction-plan-format-v2: supersedes its guarantee that format-2 stored recipes
  restore to committed fixed transaction bytes, for the prerequisite steps of plans that carry an
  origin.
- ADR-2026-11-19-transaction-plan-validation-boundary: supersedes its invariant that valid plans
  retain their calldata, for the prerequisite steps of plans that carry an origin; its header
  rules for stored `calldataOrigin` are unchanged.
