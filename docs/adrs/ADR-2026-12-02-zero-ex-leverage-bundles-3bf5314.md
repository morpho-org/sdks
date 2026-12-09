# ADR-2026-12-02: Leverage actions on ZeroExLeverageBundlesV1 at bundles 3bf5314

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-12-02 |
| **Author** | @Foulks-Plb |
| **Scope**  | Packages and target versions: `morpho-sdk` next minor (10.x), `morpho-test` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

[`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md) pinned
the leverage actions to morpho-org/bundles main at `12a39e7`. Bundles main then moved to
`3bf53141455051f8fc7a85cd00cc15bd89459238`, and that build changed the contract the SDK encodes for.
Lever became `payable` and took a trailing `wrappedNative`, so it can wrap native ETH for the user
before pulling the deposits. Its output bound became a floor named `minCollateralToBuy`, and Delever's
input bound became a cap named `maxCollateralToSell`. A Close of a position without debt still withdraws
the collateral and then runs the signed 0x swap through AllowanceHolder. With the empty swap data the SDK
signed for that case, AllowanceHolder reverts, so a debt-free Close the SDK built could never land
([L180-L188](https://github.com/morpho-org/bundles/blob/3bf53141455051f8fc7a85cd00cc15bd89459238/src/leverage/ZeroExLeverageBundlesV1.sol#L180-L188)).
The product owner chose to refuse that Close rather than encode a swap for it: « Oui l'option 1 est bien,
revert si c'est un close sans dette. » ("Yes, option 1 is good: revert when it is a Close without debt.")

## Decision

- **Pin.** Every leverage action encodes ZeroExLeverageBundlesV1 at bundles `3bf5314`.
  `zeroExLeverageBundlesV1Abi` follows that build: Lever is `payable` with a trailing `wrappedNative`,
  and the errors gain `ZeroMinCollateralToBuy` and `InconsistentBorrowInput`. The pin moves only with a
  new ADR.
- **Bound names.** The action metadata fields `collateralToBuy` and `collateralToSell` become
  `minCollateralToBuy` and `maxCollateralToSell`, matching the contract. In
  `computeLeverageOracleDeviation`, the worst price of a Lever is `maxSwapIn / minCollateralToBuy` and that
  of a Delever is `minRepayAssets / maxCollateralToSell`; `deviation` is that worst price's WAD-scaled
  difference from the oracle price, positive when the fill costs the user.
- **Native Lever.** `lever` and `blueLever` take an optional `nativeAmount`. It is sent as the transaction
  `value` with the chain's wNative as `wrappedNative`, and the bundle wraps it for the user before pulling
  `collateralAssets` and `loanAssets`. It is refused unless the market's collateral or loan token is
  wNative, and unless it is at most that token's pull. The wNative approval still covers the whole pull.
  Without it, the Lever sends no value and `wrappedNative` is the zero address. Delever and Close take no
  native input.
- **Close without debt.** `close` and `blueClose` refuse a position with collateral and no debt with
  `LeverageCloseWithoutDebtError` before signing, with or without a quote. The error names
  `market.withdrawCollateral` (`blueWithdrawCollateral`) as the exit. Every Close the SDK builds therefore
  swaps: `LeverageActionOracleDeviation` loses its `"noSwap"` status, `BlueCloseMode` is
  `"keepCollateral"` only, and a Close's `settler` is never `null`. A position with neither debt nor
  collateral still refuses with `LeverageCloseEmptyPositionError`.
- **One call per transaction.** At `3bf5314` the bundle keeps its transient initiator set until the
  transaction ends (L36, L49), so a second Lever, Delever or Close in the same smart-account batch or
  ERC-4337 bundle reverts with `Reentrancy`. The SDK documents this and does not batch leverage actions.
- **Fork deployment.** `@morpho-org/morpho-test/leverage` deploys the same pinned build on a fork
  (`etchZeroExLeverageBundle`, `registerZeroExLeverageBundle`, `ZeroExLeverageBundleDeployError`,
  `zeroExLeverageBundlesV1Bytecode`, `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT`). It adds no runtime dependency
  to a published package.

Semver: the leverage actions are unreleased, so the renames and the removed `"noSwap"` status ship in the
same minor as the actions themselves.

## Invariants

- A Lever with `nativeAmount` sends exactly that `value` and names the chain's wNative as `wrappedNative`;
  on a Base fork the user's wNative balance drops by `loanAssets - nativeAmount` → native Lever fork tests.
- A Lever with `nativeAmount` on a market without wNative, or above the wNative pull, refuses before
  encoding → `validateLeverNativeAmount` unit tests.
- A Close of a position with collateral and no debt refuses with `LeverageCloseWithoutDebtError`, with or
  without a quote; on a Base fork the same Close encoded by hand reaches AllowanceHolder and reverts with
  nothing moved → Close unit and fork tests.
- Two Closes batched in one transaction revert with `Reentrancy` and move nothing → Close fork test.
- The ABI matches bundles `3bf5314` → every Lever, Delever and Close fork round trip runs against that
  build's bytecode from `@morpho-org/morpho-test/leverage`; revisit when bundles main changes the leverage
  contract.

## Rejected alternatives

- **Encode a swap for a Close without debt.** Rejected because no quote exists for a zero buy amount, and
  `withdrawCollateral` already exits the position without a swap.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md): this
  record supersedes its bundles pin, its `collateralToBuy` and `collateralToSell` names, its `"noSwap"`
  oracle-deviation status, and every rule on a Close without debt, including scenarios S-7, S-9, S-16 and
  S-17 where they cover it.
- Bundle pin and ABI provenance superseded by
  [ADR-2026-12-09-zero-ex-leverage-bundles-9fc07a3](./ADR-2026-12-09-zero-ex-leverage-bundles-9fc07a3.md).
