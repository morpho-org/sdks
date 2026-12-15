# ADR-2026-12-10: Leverage limits carry the account they were built for

| Field      | Value                       |
| ---------- | --------------------------- |
| **Date**   | 2026-12-10                  |
| **Author** | @Foulks-Plb                 |
| **Scope**  | `evm-simulation` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

ZeroExLeverageBundlesV1 acts on its caller's position, while `morpho-sdk` sizes a Lever, Delever or
Close from the position of the `userAddress` it is given. These flows have no signature requirement,
so nothing compares `userAddress` with the account that sends the call. Sent by another account, the
call's `maxLtv` and swap bounds still hold onchain but describe the wrong position: a Delever can
raise the sender's LTV, and a Close sells the sender's collateral against another position's debt.

A check in `getRequirements()` against the viem client's account would refuse the builders that
prepare a call for another submitter (a Safe owner, a backend relayer), which `morpho-sdk` 2.0.0
allowed on purpose. ADR-2026-12-02 made leverage limits reject `account`, so the simulation could
not be told which account the call was built for either. The product owner asked for the check there:
« la simulation doit accueillir en paramètre uniquement l'intent, or […] le userAddress fait partie
de l'intent » ("the simulation should take only the intent as parameter, and `userAddress` is part
of the intent").

## Decision

`blueLever`, `blueDelever` and `blueLeverageClose` limits require `account`: the builder's
`userAddress`. An omitted or invalid address fails request parsing with `SimulationValidationError`.
Before matching a call, compare the normalized address with the simulated direct bundle caller.
A mismatch fails with `LeverageOperationMismatchError`, `reason: "account"`, `field: "account"`.
For Safe and ERC-4337 calls, the expected address is the smart account itself, not the signer or
`tx.origin`. `receiver` stays rejected. This check applies only when the request declares a
leverage limit.

Earlier releases rejected `account`, so requiring it is breaking. On 2026-12-11, maintainer
Foulques Pellabeuf approved requiring it immediately in the 9.7.0 minor, without a coexistence
release. The [release exception](../EXCEPTIONS.md) must land independently before the
implementation and applies only to these three variants. The Actions Attestor must add the
expected builder account when it upgrades the dependency; it cannot send the new payload to
the old version.

Both `account` and each transaction's `from` come from the caller. The check proves they agree, not
that `from` is the account that will sign.

## Invariants

- A leverage limit whose `account` is not the sender fails before execution → matcher tests cover
  Lever, Delever and Close; the `simulate()` test covers Lever and asserts `eth_simulateV1` is never
  sent.
- Each leverage limit requires a valid `account` → the `simulate()` boundary tests reject missing
  and invalid addresses before any RPC request.
- Equivalent address casing does not change the result → matcher tests and a successful `simulate()`
  test cover normalization.

## References

- [ADR-2026-12-02-leverage-operation-types-in-simulation](./ADR-2026-12-02-leverage-operation-types-in-simulation.md):
  supersedes only its rejection of `account` on leverage limits.
