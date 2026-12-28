# ADR-2026-12-18: Unlimited approvals to registry spenders by default

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-12-18 |
| **Author** | @jinmel |
| **Scope**  | Repo-wide: the approval policy of `morpho-sdk`, `wdk-protocol-lending-morpho-evm` and the review rules that grade SDK approvals |

_Frozen after merge; only superseded-by entries in References change._

## Context

[ADR-2026-10-21-unlimited-sdk-approvals](./ADR-2026-10-21-unlimited-sdk-approvals.md) made SDK
approvals unlimited for an enumerated list of spenders, and
[ADR-2026-11-25-zero-ex-leverage-sdk-actions](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md)
added the shipped ZeroExLeverageBundlesV1 to that list. The review rules still told agents and
reviewers to prefer exact-amount approvals for single-shot operations, and graded an unlimited
approval to any spender outside the list as a widening that needed its own decision record or
exception. Each new registered bundle therefore reopened a decision the team had already made, and a
new code path outside a waiver's literal scope fell back to exact approvals. The SDK team's standing
agreement is that SDK approvals are unlimited by default.

## Decision

Unlimited approvals are the default for every spender the SDK ships in its address registry.

- A classic ERC-20 approval the SDK generates for a spender shipped in the `morpho-ts` address
  registry, and accepted by the spender allowlist of that flow, requests the maximum allowed by
  `MAX_TOKEN_APPROVALS` when the current allowance is below the amount the action pulls. A
  vault-share approval or ERC-2612 share permit to such a spender authorizes `maxUint256`.
- The default rests on one property of each covered spender: it moves an account's tokens only in a
  call that account makes, or within terms the owner approved, by signing them or by approving them
  onchain in the owner's own transaction. The bundles pull only from their caller. Midnight pulls a
  lend maker's tokens only when a taker fills an offer that a ratifier the maker authorized accepts,
  within the offer's terms and cap: either a root the maker approved onchain, as `makeLend` publishes,
  or an offer signed by the maker or a signer the maker authorized, accepted by the Ecrecover ratifier. Permit2 moves tokens only within a signed permit.
- This covers the spenders already listed by the earlier records and any Morpho bundle or adapter
  shipped in the registry later. Adding one needs no further decision record or `docs/EXCEPTIONS.md`
  entry for its approval amount, but it needs the provenance the address rules require and evidence of
  the property above before it joins the registry: a review of its reference revision's token pulls
  and a pinned-block fork test on the deployment.
- Exact amounts are no longer preferred for single-shot operations. An unlimited approval within this
  default is not a review finding. A flow that approves an exact amount today is not wrong, and
  switching it is a product change made in its own PR.
- These safety rules stay: the spender allowlist (an approval to a caller-supplied or unregistered
  spender is still rejected), the per-token caps in `MAX_TOKEN_APPROVALS`, the zero reset for tokens
  that need one, and exact ERC-2612 token permits and Permit2 SignatureTransfer values, which the
  deployed bundles tie to the pull amount.
- Not covered: an address an integrator registers with `registerCustomAddresses` keeps the rules its
  flow already applies (exact approvals for an integrator-registered ZeroExLeverageBundlesV1);
  approvals to spenders outside the registry, such as an ERC-4337 paymaster; and Morpho
  authorizations or any other operator grant. This record does not change authorization policy.
- No public API changes, so there is no semver consequence.

## Invariants

- In flows that use the default, insufficient allowances to registry spenders request the capped
  maximum, and sufficient ones return no requirement → approval and allowance-threshold unit tests.
  Flows that still approve exact amounts are outside this check until they switch.
- An approval to a spender outside the flow's allowlist throws
  `UnsupportedErc20ApprovalSpenderError` → spender validation unit tests.
- Per-token caps and zero reset hold → approval encoder unit tests.
- Token permits and Permit2 SignatureTransfer stay exact → bundle permit tests.
- Every covered spender moves an account's tokens only in that account's call or within terms the
  owner approved by signature or onchain → reference-revision review and pinned-block fork test before the spender joins
  the registry; revisit if a spender can make an arbitrary call that spends an allowance granted to it.

## Rejected alternatives

- **Keep the enumerated spender list and extend it per bundle.** Rejected because every new bundle
  repeated the same decision, and flows outside a waiver's literal scope fell back to exact approvals.
- **Extend the default to integrator-registered addresses.** Rejected because the SDK cannot establish
  the identity of an address it does not ship.

## References

- [`ADR-2026-10-21-unlimited-sdk-approvals`](./ADR-2026-10-21-unlimited-sdk-approvals.md): its
  covered-spender list is superseded by this record.
- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  its approvals to the shipped leverage bundle fall under this default.
- [`docs/EXCEPTIONS.md`](../EXCEPTIONS.md): the approval part of the leverage bundle entry is
  retired by this record.
