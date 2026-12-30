# `actions/blue/`

Blue (Morpho Blue) transaction builders. Inherits all rules from
[`actions/AGENTS.md`](../AGENTS.md) and
[`packages/morpho-sdk/AGENTS.md`](../../../AGENTS.md).

Per-function call signatures and validation live as JSDoc on each action. This file is the
canonical routing and ordering summary.

## Routing

The established high-level methods on `client.morpho.blue(marketParams, chainId)` map to five
direct calls on the chain's registered BlueBundlesV1 deployment:

| Blue method                                              | BlueBundlesV1 operation                                                        |
| -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `supply`                                                 | Supply loan assets.                                                            |
| `supplyCollateral`, `borrow`, `supplyCollateralBorrow`   | Supply collateral, borrow, or perform both legs atomically.                    |
| `repay`, `withdrawCollateral`, `repayWithdrawCollateral` | Repay, withdraw collateral, or perform both legs in that order.                |
| `withdraw`                                               | Withdraw supplied loan assets by assets or shares.                             |
| `refinance`                                              | Move the caller's full debt and collateral to a compatible destination market. |

There is no second `client.morpho.blueBundlesV1(...)` extension.

`blueLever` is outside this table too: it encodes `zeroExLeverageBundlesV1Lever` on the chain's
registered ZeroExLeverageBundlesV1, never BlueBundlesV1. Its bounds come from `computeLeverLimits`,
its reallocations must come from the `VaultV2BlueReallocationData` planner and pass
`validateLeverageReallocations`, and its quote must pass `validateZeroExQuote`; every refusal
throws before encoding.
`delever` is outside this table too: `blueDelever` encodes ZeroExLeverageBundlesV1
`zeroExLeverageBundlesV1Delever` on the chain's registered leverage bundle. Its bounds come from
`computeDeleverLimits` and a 0x quote, exact input (kind `delever`) or exact output (kind
`deleverExactOutput`), which it validates again with `validateZeroExQuote`; `maxLtv` is the worst fill's
LTV, capped by the LTV of doing nothing until the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, at most
that cap divided by `1 − DEFAULT_EXECUTION_CAP_BUFFER` and at most `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN`, 1 wei
below the LLTV.
It takes no referral fee, reallocation or signature.

`withdrawBuyCallback` is outside this table: `blueWithdrawBuyCallback` encodes a direct Morpho Blue
`withdraw(marketParams, 0, shares, callback, owner)` for a BlueBuyCallback's owner, who is
authorized on Blue by the callback. It takes no deadline, referral fee, reallocation or signature.

`close` is outside this table too: `blueClose` encodes one `zeroExLeverageBundlesV1Close` call on
the chain's ZeroExLeverageBundlesV1 deployment, which swaps collateral through 0x to repay the debt.

## Contract-owned composition

BlueBundlesV1 owns each operation's sequencing:

- `supply` pulls or wraps the loan token, deducts the referral fee, and supplies the remainder.
- `supplyCollateralBorrow` consumes optional Morpho authorization, pulls or wraps collateral,
  supplies it, executes optional Vault V2 public allocations, borrows, and pays net proceeds.
- `repayWithdrawCollateral` consumes optional Morpho authorization, pulls or wraps the maximum
  repay funding, repays before withdrawing collateral, charges the fee on assets actually repaid,
  and refunds unused funding.
- `withdraw` consumes optional Morpho authorization, executes optional Vault V2 public allocations,
  withdraws from Blue, then deducts allocator penalties and the referral fee from proceeds.
- `refinance` consumes optional Morpho authorization and moves the caller's full live
  debt and collateral. Optional Vault V2 allocator penalties and referral fees increase the
  destination debt.

Every call carries a contract execution deadline and optional referral-fee configuration. Action
public builders parse raw inputs once, then call internal encoders shared with the entity handles.
Each operation-specific constructor accepts the complete raw public object and owns normalization,
field/error context, defaults, funding and cross-field constraints in the established error order.
Its complete readonly result carries one private operation witness, not scalar or stage witnesses.
Simple wrappers set inactive-leg defaults inside their constructor and refine the complete combined
contract with literal-zero inactive legs. Their prepared consumers require those refinements so
combined or sibling inputs cannot be relabelled as another intent.
Entity constructors additionally own snapshot and health checks and derive repay funding caps.
Internal handle implementations consume only these completed objects. Build-time signature binders
validate fresh signatures independently without reparsing static inputs, then include the bound
signatures in the complete object passed to the shared encode-only functions. None of these types
proves future clock or RPC state.
Markets retain owned, frozen plain tuple/id snapshots, including migration destinations and
reallocation markets; requirements and encoding never depend on later caller mutations.
Eager entity ABI-bound errors may precede errors from signatures first supplied in a later
`buildTx()` call; standalone builders preserve input/signature precedence within their single call.

## Permit, native, and authorization rules

- Classic ERC-20 approvals and ERC-2612 permits name BlueBundlesV1 as spender.
- Permit2 funding is no longer requested. Builders still accept previously collected signatures.
- Native funding is available only when the funded token is the chain's wNative. It is exclusive
  with an ERC-20 token permit, and `tx.value` must equal the funded amount.
- Morpho authorization names BlueBundlesV1. A signed authorization is encoded
  in the direct entrypoint; otherwise the user submits the standalone requirement first.

## Mode, safety, and reallocation rules

- `supplyCollateralBorrow` and `repayWithdrawCollateral` require at least one non-zero leg.
  The simple `supplyCollateral`, `borrow`, `repay`, and `withdrawCollateral` builders delegate to
  the internal combined encoders with parsed inputs and the inactive leg set to zero.
  Repay accepts assets or shares; full repay uses the contract's saturated shares value. Withdraw
  accepts assets or shares.
- Borrow, collateral-withdraw, and migration legs enforce the SDK's buffered LLTV cap; entities and plans sign
  the projected LTV divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, at most `getSafeLtv(LLTV) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)`. Standalone builders encode the caller's `maxLtv`. Pure
  collateral supply and pure repay pass `maxUint256`, allowing an unhealthy position to improve
  without an oracle-dependent LTV rejection.
- High-level Blue writes expose no `slippageTolerance`, `minSharePrice`, or `maxSharePrice` input.
- Write reallocations are Vault V2 `VaultV2BlueReallocation` calls only. They map to the contract's
  `PublicAllocations` and execute unconditionally.

Requirement details live in [`entities/blue/AGENTS.md`](../../entities/blue/AGENTS.md). Reallocation
mapping is canonical in
[`actions/AGENTS.md`](../AGENTS.md#shared-liquidity--reallocations-canonical-statement).
