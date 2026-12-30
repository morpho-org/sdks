# `entities/blue/`

`MorphoBlue` implements `BlueActions`. Constructor:
`MorphoBlue(client, marketParams: MarketParams, chainId)`. Inherits
[`entities/AGENTS.md`](../AGENTS.md).

## State reads

- `getMarketData` / `getPositionData` fetch state via `fetchMarket` /
  `fetchAccrualPosition`.
- `AccrualPosition` exposes `maxBorrowAssets`, `ltv`, `isHealthy`, `borrowAssets`, `collateral`,
  `supplyShares`, and derived `supplyAssets`.
- `getVaultV2BlueReallocationData` is the shared-liquidity planning API.
- `getLeverageData` reads the ZeroExLeverageBundlesV1 inputs at one block: market and position
  as Blue stores them (never accrued here: callers accrue a copy for current debt or LTV, and the builders take the
  stored snapshot unchanged, so a Delever accrues once to the deadline), IRM borrow rate accrued to the block and Vault V2 public-allocator data; it reads no 0x Settler state. It refuses chains without a registered
  bundle or AllowanceHolder code with `LeverageUnsupportedChainError`.

## Write surface and routing

`client.morpho.blue(marketParams, chainId)` preserves the established high-level write surface:

- `supply`
- `withdraw`
- `supplyCollateral`
- `borrow`
- `supplyCollateralBorrow`
- `repay`
- `withdrawCollateral`
- `repayWithdrawCollateral`
- `refinance`
- `withdrawBuyCallback`
- `lever`
- `delever` (ZeroExLeverageBundlesV1 pay back with collateral)
- `close` (ZeroExLeverageBundlesV1 repay the whole debt with collateral)

`close` is a ZeroExLeverageBundlesV1 action, not a BlueBundlesV1 one: it takes the unmodified
`getLeverageData()` result, a 0x quote and the slippage, builds eagerly with `blueClose`, refuses leverage data whose deadline has passed, and returns `getRequirements()` (after checking the deadline, the bundle's
Morpho authorization, which persists after the Close) and `buildTx()`. With debt, Close takes an exact-output quote that buys the debt plus the interest buffer
and keeps the unsold collateral; it has no other mode. Close's own refusals (the floor, which also
gives requote advice, the input cap, a buy above the debt plus the buffer, and the missing
quote) name the
no-swap exits `repay`, `supplyCollateral` and `repayWithdrawCollateral`; the `close` JSDoc lists
them for every refusal.

Each lazy action except `withdrawBuyCallback`, `lever`, `delever` and `close` delegates to a pure encoder for one direct BlueBundlesV1 call; `delever` encodes one ZeroExLeverageBundlesV1 call. The entity does not
offer a route flag or parallel BlueBundlesV1 factory. Blue write inputs do not
include `slippageTolerance`, `minSharePrice`, or `maxSharePrice`.

`lever` validates eagerly, refuses leverage data whose deadline has passed, plans its Vault V2 reallocations from the leverage data's
`VaultV2BlueReallocationData` (caller reallocations are not accepted; penalty rate at most 1%; each
plan trimmed to the part of the borrow the market's liquidity leaves uncovered, so a market that
covers the borrow gets none; a
trimmed leg that breaks a vault cap when replayed is raised to the smallest amount the caps accept,
up to its planned amount, or the build throws), and encodes `blueLever` once, which refuses when the market's
liquidity plus the plan cannot fund the borrow. Its handle is a `LeverageActionOutput`:
`getRequirements()` checks the deadline again, then returns approvals for short allowances and the
authorization grant, and `buildTx()` takes no signatures. For the ZeroExLeverageBundlesV1 that morpho-ts
ships, the approvals are unlimited (`maxUint256`, capped per token) and persist after the Lever. For a
bundle registered with `registerCustomAddresses`, each approval is exactly the pulled amount, which the
Lever spends. In both cases the authorization persists after the Lever.

## LLTV buffer (safety guard, asserted in tests)

Borrow, collateral-withdraw, and migration legs enforce a buffer below LLTV:

- `maxSafeBorrow = collateralValue × getSafeLtv(LLTV)`, with `getSafeLtv(LLTV) = LLTV × (1 − DEFAULT_LLTV_BUFFER)`,
  where `collateralValue` uses `ORACLE_PRICE_SCALE = 1e36`.
- `DEFAULT_LLTV_BUFFER` is hardcoded at 0.5% (`WAD / 200`) and is not user-configurable.
- The signed `maxLtv` is the post-operation LTV, with the debt accrued to the quote timestamp, divided by
  `1 − DEFAULT_EXECUTION_LTV_BUFFER` (1%), at most `getSafeLtv(LLTV) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)` (half the LLTV
  buffer), as returned by the internal
  `getPositionHealthMaxLtv` and `getPositionHealthAfterWithdrawMaxLtv`. The public `validatePositionHealth` and
  `validatePositionHealthAfterWithdraw` only throw and return `void`. A deadline more than 365 days out has no
  horizon to project debt to and signs `getSafeLtv(LLTV) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)`. The buffer is the
  margin of the signed limit, not an execution guarantee: Blue's health check at the LLTV still applies. A
  withdrawal that leaves no debt signs `0`, which Blue's `maxLtv` check skips.
- `borrow` and `supplyCollateralBorrow` enforce the cap when `borrowAssets > 0n`.
- `withdrawCollateral` and `repayWithdrawCollateral` enforce it when `collateralAssets > 0n`.
- `refinance` enforces it on the destination position.
- Pure collateral supply and pure repay pass `maxUint256` to BlueBundlesV1, allowing an unhealthy
  position to improve incrementally.

The entity throws the existing typed health and market-price errors before encoding when the
required snapshot cannot prove the buffered position safe.

Each public write passes its whole raw params object to a private `parse*Params` constructor.
That constructor owns common validation, snapshot and health checks, allocation normalization,
funding and bounds in the established order; repay derives its cap from the supplied snapshot.
The private `*Prepared` implementation consumes only the completed operation object, never raw
params or separately validated fragments. ABI bounds and zero-derived-debt funding failures are
eager and can precede failures available only from later clock, RPC, requirement checks, or fresh
signatures supplied to `buildTx()`. Expiry and RPC facts remain checks at their own boundaries.

## Market liquidity

`withdraw` (assets or shares), `borrow` and `supplyCollateralBorrow` refuse an amount above the liquidity of
`positionData.market` plus the request's own reallocations with `InsufficientBlueLiquidityError`, as
`withdrawBuyCallback` does without reallocations. The TransactionPlan preparers share the check
(`validateBlueLiquidity`), and so does `planTransactionPlanIntent`, through which `evm-simulation` compiles
intents. It reads only the caller's snapshot: an old one can refuse an amount the market could now pay, or
accept one it no longer can, and liquidity added earlier in the same batch counts only if the snapshot
includes it. `refinance` has no such check.

## Requirements

`getRequirements()` returns only prerequisites used by the selected legs:

- `supply` funds the loan token.
- `supplyCollateral`, `borrow`, and `supplyCollateralBorrow` fund the collateral token when
  `collateralAssets > 0n` and request Morpho authorization when `borrowAssets > 0n`.
- `repay` and `repayWithdrawCollateral` fund the bounded loan-token amount derived from the
  selected repay mode, `positionData`, and deadline, and request Morpho authorization when
  `collateralAssets > 0n`. Share-mode deadlines cannot exceed the two-hour funding quote horizon.
  A full repay funds exactly the derived `maxRepayAssets` (deadline-accrued debt plus referral fee);
  classic approvals remain unlimited while the transaction's pull is bounded by that cap.
- `withdrawCollateral` delegates to the repay path with no repay leg, so it funds no loan token; it
  requests only Morpho authorization.
- `withdraw` and `refinance` request Morpho authorization.
- `withdrawBuyCallback` returns no requirement. It sends a direct Morpho Blue withdrawal of a
  BlueBuyCallback's whole supply position to its owner. The handle rejects an empty position or one
  larger than market liquidity; `getRequirements()` throws unless the registered factory created
  the callback, its `OWNER()` is the sender, and Blue still authorizes the sender for it.

Classic approvals name BlueBundlesV1 and request the unlimited token maximum, capped by
`MAX_TOKEN_APPROVALS`. ERC-2612 token permits remain exact because
the bundles contract submits the exact pull amount. Permit2 funding is no longer requested.
Native-only funding emits no token requirement and requires the funded token to be the chain's wNative.

Morpho authorization also names BlueBundlesV1. When `supportSignature` is
enabled, the entity returns a signable authorization `Requirement`; otherwise it returns the
standalone `morpho.setAuthorization(blueBundlesV1, true)` transaction. No requirement is returned
when the corresponding allowance or authorization is already sufficient.

`buildTx` accepts the collected `readonly RequirementSignature[]`, rejects duplicate or unused
signature kinds, and reshapes accepted signatures into the direct contract's token-permit and
signed-authorization structs. It stays synchronous and performs no reads.

- `delever` returns a `LeverageActionOutput`: `getRequirements()` returns the Morpho authorization of ZeroExLeverageBundlesV1 when missing (Delever pulls no token), `buildTx()` takes no signature and
  returns the transaction built eagerly at handle creation. The authorization persists after the
  Delever.

## Trusted leverage addresses

The `getRequirements()` of `lever`, `delever` and `close` reads no code at the ZeroExLeverageBundlesV1 that
morpho-ts ships (`isShippedZeroExLeverageBundle`), under the
[leverage bundle code-check exception](../../../../../docs/EXCEPTIONS.md#leverage-bundle-registry-code-check).
A bundle registered with `registerCustomAddresses` keeps the default rules: its code is checked with
`assertContractCode` before any read. Morpho Blue's code is always checked; the leverage data read checks
AllowanceHolder's.

## Reallocations

`borrow`, `supplyCollateralBorrow`, `withdraw`, and `refinance` accept only
`VaultV2BlueReallocation` inputs. The entity parses them once before the lazy output is returned and retains the parsed contract
structs for the internal encoder; `buildTx` does not normalize them again. BlueBundlesV1 executes their `PublicAllocations` unconditionally; allocator penalties are
accounted for in contract proceeds or destination debt. Penalties add no native value, but
BlueBundlesV1 flash-loans the aggregate penalty from Blue, so Blue's loan-token balance must cover
the operation transfer and any earlier market-leg withdrawals while that loan is outstanding;
`getVaultV2BlueReallocationData` supplies `blueBalances` for this check.
