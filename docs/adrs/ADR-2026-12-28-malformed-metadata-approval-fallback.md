# ADR-2026-12-28: Token funding falls back to an approval on malformed token metadata

| Field      | Value                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------- |
| **Date**   | 2026-12-28                                                                                          |
| **Author** | @Foulks-Plb                                                                                         |
| **Scope**  | Packages and target versions: `morpho-sdk` next patch, `wdk-protocol-lending-morpho-evm` next patch |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-10-13 made a token metadata read throw `MalformedTokenMetadataError` when `name()`,
`symbol()` or `eip712Domain()` answered with data that did not decode, because the SDK had built
permits for a guessed domain from such answers. It also ruled out falling back to an approval on
that error. With signatures enabled, an operation funded with such a token therefore failed while
resolving its requirements, unless the allowance already covered it. stETH is one: its
`eip712Domain()` returned four fields instead of the seven of EIP-5267. Its approvals worked, and the
same operation succeeded with signatures disabled.
Every other reason not to use a token's permit domain (no name, another chain, another token,
unsupported extensions, a separator that did not match) already led to an approval.

## Decision

A token whose metadata is malformed has no usable permit, so an operation funded with it requests an
ERC-20 approval. The same holds when a failing node garbles the answer, which the SDK cannot tell
apart.

- **Covered.** `getBundlesTokenRequirements`, the `getRequirements()` of the vault and Blue operations
  that pull a token, the TransactionPlan preparers with `supportSignature: true`, and the
  `wdk-protocol-lending-morpho-evm` methods built on them.
- **No permit from malformed metadata.** As under ADR-2026-10-13, the SDK never builds permit typed
  data from metadata it cannot decode, even when `DOMAIN_SEPARATOR` would confirm a domain.
- **Still rejected.** `fetchToken`, `Token.fetch`, `encodeErc20Permit` and vault share-token reads throw
  `MalformedTokenMetadataError`. Requirement resolution still rejects on an unusable `decimals()` and
  on transport failures, unless the same metadata read also finds malformed data. That error can hide
  the others, and the approval uses none of the metadata.
- **Semver.** Patch: no signature changes, and only inputs that were rejected now resolve.

## Invariants

- An operation funded with a token whose `eip712Domain()` is malformed requests an approval and no
  signature → `morpho-sdk` requirement tests, which run the same case through the entity and
  TransactionPlan flows with a name and a `DOMAIN_SEPARATOR` that would allow a permit.
- Reading that token's metadata still throws `MalformedTokenMetadataError` → the token metadata tests
  ADR-2026-10-13 names.
- Revisit if an approval comes to depend on token metadata.

## Rejected alternatives

- **Keep rejecting.** Rejected because an approval uses none of the metadata, so the error blocked a
  token that could fund the operation without protecting the user from anything.
- **Ignore the malformed `eip712Domain()` and sign the domain that `DOMAIN_SEPARATOR` confirms.**
  Rejected because it would bring back permits built next to metadata the SDK cannot decode, to save
  one transaction on one known token.

## References

- ADR-2026-10-13-malformed-token-metadata-error
- ADR-2026-10-09-fail-closed-errors-without-deprecation
