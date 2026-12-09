# ADR-2026-12-09: Pin ZeroExLeverageBundlesV1 to the deployment build

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-12-09 |
| **Author** | @Foulks-Plb |
| **Scope**  | Packages and target versions: `morpho-sdk` 10.8.x, `morpho-test` 4.5.x |

_Frozen after merge; only superseded-by entries in References change._

## Context

The SDK and its fork tests were pinned to bundles `3bf5314`, but the deployment build prepared in
[morpho-org/deployments#350](https://github.com/morpho-org/deployments/pull/350) used `9fc07a3`.
The new runtime moved token approvals for Morpho Blue from the start of Lever to the paths that
need them: loan-token approval before the penalty flash loan or a surplus repayment, and
collateral-token approval before supply, including the flash-loan callback and surplus collateral.
Delever shares the new surplus-repayment approval; its approval before resupplying unsold
collateral is unchanged. So are the swap bounds and Close paths, including the onchain swap
for a debt-free position.

## Decision

Pin the SDK's leverage contract reference and fork bytecode to bundles
`9fc07a30ec2b490dcde8e2289e4e11351bba9f82`. Keep the published argument names in
`zeroExLeverageBundlesV1Abi` rather than adopting the contract's renamed parameters.
Names do not affect selectors or calldata encoding, but released `evm-simulation` (including
9.4.0) decodes by ABI input name and would reject valid Lever, Delever, and Close calls if it
received the renamed keys in an SDK patch. This pin does not register any deployment addresses.

## Invariants

- The fork fixture's creation bytecode has Keccak-256
  `0x80374d3db0a38cd51ffb04bf76ba7de5ecc8b1835969f7f982e865577735db71`, matching
  `ZERO_EX_LEVERAGE_BUNDLES_V1_INIT_CODE` from deployments#350. The fixture unit test checks
  this hash. When the pin changes, reproduce it and run the Lever, Delever, and Close fork tests.
  From the root of a `morpho-org/deployments` clone:

  ```sh
  git switch --detach 38bc794967517d0343a157632d64f0915fda297d &&
    git submodule update --init --recursive &&
    bytecode=$(forge inspect lib/bundles/src/leverage/ZeroExLeverageBundlesV1.sol:ZeroExLeverageBundlesV1 bytecode --use 0.8.34) &&
    cast keccak "$bytecode"
  ```
- The exported ABI retains the published names, argument types and order, and selectors →
  the leverage ABI tests check the declarations and selectors.

## References

- [ADR-2026-12-02-zero-ex-leverage-bundles-3bf5314](./ADR-2026-12-02-zero-ex-leverage-bundles-3bf5314.md):
  supersedes its bundle pin and ABI provenance; the SDK's action rules are unchanged.
- [Bundles diff from `3bf5314` to `9fc07a3`](https://github.com/morpho-org/bundles/compare/3bf53141455051f8fc7a85cd00cc15bd89459238...9fc07a30ec2b490dcde8e2289e4e11351bba9f82).
