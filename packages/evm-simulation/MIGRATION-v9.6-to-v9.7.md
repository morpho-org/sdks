# EVM simulation 9.6 → 9.7

## Pass the expected leverage account

All explicit `blueLever`, `blueDelever` and `blueLeverageClose` limits now
require `account`. Set it to the `userAddress` used to build the transaction
and size the leverage bounds. Use the immediate caller of ZeroExLeverageBundlesV1
as the simulated direct call's `from`. For Safe and ERC-4337 wallets, use the
smart account address, not its owner or bundler.

```diff
 {
   type: "blueLever",
   marketId,
+  account: userAddress,
   inputs,
   zeroExQuote,
 }
```

This is a breaking change in a minor release. Upgrade the package and update
all call sites together: earlier releases that support these limits reject
this field, and 9.7 rejects requests without it, including requests from
JavaScript or decoded JSON. If your version range would otherwise pick up
9.7, add a `<9.7.0` upper bound until you can update your call sites. Keep
your existing minimum version; no downgrade from a compatible 9.6.x patch is needed.

Do not default `account` to the request's `from`; retain the builder's address
so the comparison catches a mismatch.

Missing or invalid addresses return `SimulationValidationError` for
`limits.operations[i].account`. A valid but different address returns
`LeverageOperationMismatchError` with `reason: "account"` and `field: "account"`
before execution. Add `"account"` to any exhaustive handling of
`LeverageOperationMismatchReason`; the checked limit now includes the normalized
`account`.

Requests without an explicit leverage limit are unchanged by this check.
Simulation compares caller-supplied addresses; it does not verify who will
sign or determine the caller of a nested bundle invocation.
