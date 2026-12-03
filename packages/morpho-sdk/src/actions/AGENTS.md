# `actions/`

Pure synchronous transaction builders. Each action returns a deep-frozen `Transaction<TAction>` and follows the rules in [`packages/morpho-sdk/AGENTS.md`](../../AGENTS.md).

## Sub-layers

- `vaultV1/` — VaultV1 (MetaMorpho) `deposit` / `withdraw` / `redeem` / `migrateToV2` encode one
  direct VaultBundlesV1 call; `inKindRedeem` encodes the standalone VaultExitBundlesV1 periphery.
- `vaultV2/` — VaultV2 `deposit` / `withdraw` / `redeem` encode one direct VaultBundlesV1 call;
  `inKindRedeem` and `forceWithdraw` target VaultExitBundlesV1; `forceRedeem` remains a vault multicall.
- `blue/` — direct BlueBundlesV1 write encoders backing the established `supply`, `withdraw`,
  `supplyCollateral`, `borrow`, `supplyCollateralBorrow`, `repay`, `withdrawCollateral`,
  `repayWithdrawCollateral`, and `refinance` methods on `client.morpho.blue(...)`.
- `bundles/` — shared funding and permit resolution helpers used by the vault and Blue builders:
  `resolveBundlesFunding`, `getBundlesTokenPermit`, `getBundlesSharesPermit`, and the
  `BundlesPermitKind` discriminator; plus `resolveBundlesTokenRequirements`, consumed by the
  entity-layer resolver `entities/requirements/getBundlesTokenRequirements.ts`.
- `midnight/` — Midnight fixed-rate direct and bundled transaction encoders plus take normalization for fixed-rate API quote outputs.
  `midnightSupplyCollateralBatch` and `midnightWithdrawCollateralBatch` take one entry per
  collateral index and reject duplicates (`DuplicateMidnightCollateralIndexError`), unlike the
  bundle flows, which sum them. They always encode a Midnight core `multicall`, even for one entry.
  `midnightCancelOffers` (behind `cancelOffers`) is also a direct Midnight call and never targets
  MidnightBundlesV2: one group encodes a bare `setConsumed(group, maxUint128, onBehalf)` and must
  not be wrapped, because only the bare call is matchable by a wallet method-name policy; two or
  more groups encode one Midnight core `multicall` of those calls. Decision record:
  [`ADR-2026-11-17-midnight-direct-offer-cancellation`](../../../../docs/adrs/ADR-2026-11-17-midnight-direct-offer-cancellation.md).
- `requirements/` — async resolvers that read on-chain state and return what the user must do/sign before an action: token approvals, ERC-2612 permit signature requests, Morpho authorization, and Midnight authorization.

## Common builder pattern

1. Pass each Blue, Vault or Midnight operation's complete raw params to its constructor. The constructor
   owns field validation, defaults and cross-field rules and returns one complete readonly internal
   object; entity handles retain that object and share the internal encoders with standalone builders.
   Midnight includes direct cancellation and collateral batches. Static inputs do not certify dynamic
   feasibility, signatures or encoder overrides: check these when used. Other builders validate inputs
   with dedicated errors from `src/types/error.ts` (`assets > 0`, `shares > 0`, `maxSharePrice > 0`, `nativeAmount >= 0`).
2. Encode calldata. **Vault V1 and Vault V2 write paths** encode one registered
   `VaultBundlesV1` entrypoint directly. **Blue write paths**
   encode one registered `BlueBundlesV1` entrypoint directly, except `withdrawBuyCallback`, a
   direct Morpho Blue `withdraw` for a BlueBuyCallback's owner, and `delever`, one
   ZeroExLeverageBundlesV1 `zeroExLeverageBundlesV1Delever` call. **Midnight bundle paths** encode one
   `MidnightBundlesV2` entrypoint call directly (see
   [MidnightBundlesV2](#midnightbundlesv2-canonical-statement)). Other **direct calls** (Midnight
   collateral supply / withdrawCollateral / redeem / single-group offer cancellation) encode their
   target contract call directly; the Midnight collateral batches and multi-group offer
   cancellations wrap those direct calls in one Midnight core `multicall`. Vault `inKindRedeem` and
   `vaultV2/forceWithdraw` actions encode VaultExitBundlesV1 directly;
   `vaultV2/forceRedeem` stays on `VaultV2.multicall`.
3. Call `addTransactionMetadata` only when `metadata` is provided.
4. `deepFreeze` the return value: `{ to, value, data, action: { type, args } }`.

## Native funding (canonical statement)

Native funding is valid only for assets/collateral configured as wNative; reject it on any other
asset with the dedicated error. On direct **VaultBundlesV1 vault deposits**, encode the gross native amount as
the deposit assets and send that same amount as `tx.value` to `vaultBundlesV1Deposit`; the
standalone contract wraps the value internally, so these paths do not add a token permit.
Direct BlueBundlesV1 funding sends the native amount as `tx.value`; it is exclusive with an ERC-20
token permit and must equal the funded entrypoint amount. `refinance` moves an existing on-chain
position and takes no native funding.

## MidnightBundlesV2 (canonical statement)

Decision record: [`ADR-2026-10-02-midnight-bundles-v2-sdk-actions`](../../../../docs/adrs/ADR-2026-10-02-midnight-bundles-v2-sdk-actions.md).
Its cancel route is superseded: `cancelOffers` no longer uses MidnightBundlesV2 (see `midnight/`
above). The cancellation lists below are those of `midnightCancelAndMake` and the maker flows.

- **One action per intent, not per entrypoint.** V2 has one maker entrypoint
  (`midnightBundlesV2CancelAndMake`) and four taker entrypoints; the arguments select the intent
  (empty lists, zero `newRoot`, `assetsToPark`, `reduceOnly`, `repayEnabled`, empty `offerFills`).
  Each taker builder fixes its intent-selecting arguments and exposes only the inputs that vary
  within that intent; never expose them as free inputs. Reject inputs that would make one intent
  encode another intent's call (for example an empty collateral list on a collateral flow) with a
  typed error. Maker entities enforce their per-intent rules and parse once
  through `parseMidnightCancelAndMake`. They share `encodeMidnightCancelAndMake` with the
  validating standalone `midnightCancelAndMake` wrapper, which mirrors the contract call and
  does not guard intents.
- **Standalone native collateral supply.** `midnightSupplyCollateralWithNative` encodes
  `midnightBundlesV2CancelAndMake` directly with one collateral supply and a zero root:
  `midnightCancelAndMake`'s publication validator rejects a zero root. This route does not
  publish or cancel offers.
- **Every entrypoint acts for `msg.sender`.** Inputs name that account `accountAddress`; there is no
  `taker`, `onBehalf` or `maker` distinct from it, and maker offers must have
  `maker === accountAddress`.
- **Requirements.** Token requirements are plain ERC-20 approvals from `accountAddress` to
  `midnightBundlesV2`, returned when the allowance is below the pulled assets and set to an
  unlimited allowance (`maxUint256`, capped per token by `MAX_TOKEN_APPROVALS`), plus, for lend
  makers, a likewise unlimited approval to `midnight` when the allowance is below
  `loanAssets + reservedLoanAssets`, a threshold not checked against the signed offer caps that
  bound fills (Blue-funded lend makers need none:
  their `BlueBuyCallback` pays Midnight); V2 takes no inline permit, so never produce
  ERC-2612 or Permit2 requirements. Every V2 action requires Midnight authorization of
  `midnightBundlesV2`, resolved lazily at the entity layer.
- **Encoding.** Target `getChainAddress(chainId, "midnightBundlesV2")`. Pass every positional
  argument, labelling each with its contract parameter name in a trailing comment. Arguments of a
  skipped step get zero values (all-zero `blueMarket` / `market` structs, `zeroHash`, `[]`, `"0x"`);
  the contract does not read them.
- **Group cancellations** are `{ group, maxConsumed }` lists: reject negative or above-`uint128`
  ceilings and duplicate groups. Replacement offers must use groups not in the cancellation list.
- **Root activation**: the pure `midnightCancelAndMake` builder accepts only the chain's registered
  `priceRatifierV1` or `rateRatifierV1` and throws
  `UnsupportedMidnightAuthorizationTargetError` otherwise; maker entity methods pick that ratifier
  from the tree type. They encode all-zero root-signature fields for every maker and rely on the
  `MidnightBundlesV2` authorization; only the pure `midnightCancelAndMake` builder accepts an
  explicit delegated signature (see [`ADR-2026-10-02-midnight-bundles-v2-sdk-actions`](../../../../docs/adrs/ADR-2026-10-02-midnight-bundles-v2-sdk-actions.md)).
- **Native funding.** V2 flows that can pull wNative generally accept an optional `nativeAmount`, sent as
  `tx.value` with the chain's registered wNative as `wrappedNative`. It cannot exceed the call's
  total wNative pull, and the wNative approval to `midnightBundlesV2` still covers the full pull.
  An omitted or zero amount encodes `value = 0` and `wrappedNative = zeroAddress`, as do flows that
  pull nothing, such as a cancel-only `midnightCancelAndMake`. The standalone
  `midnightSupplyCollateralWithNative` builder instead requires a positive bigint `nativeAmount`.

## Shared liquidity / reallocations (canonical statement)

High-level Blue write reallocations are V2-only. `borrow`, `supplyCollateralBorrow`, `withdraw`,
and `refinance` accept `VaultV2BlueReallocation` entries, which map to BlueBundlesV1
`PublicAllocations` and then to `reallocate(...)` for a market source or `allocateFromIdle(...)` for
idle liquidity. The enclosing action supplies the target market, the input supplies adapters, the
chain registry supplies the allocator, and each call passes the vault's configured WAD-scaled
`penalty` — the allocator donates `ceil(assets × penalty / WAD)` of the target loan token per call.
BluePublicAllocator sources are not sorted and idle uses no synthetic zero-address
market. BlueBundlesV1 executes every allocation unconditionally; aggregate penalties reduce borrow
or withdrawal proceeds, and those builders reject an aggregate penalty above `borrowAssets` (or, in
withdraw assets mode, the withdrawn amount). Migration instead adds penalties to destination debt,
which the entity health check and encoded `maxLtv` bound. Penalties add no native value, but
BlueBundlesV1 flash-loans the aggregate penalty from Blue, so Blue's loan-token balance must cover
the operation transfer and any earlier market-leg withdrawals while that loan is outstanding;
`getVaultV2BlueReallocationData` supplies `blueBalances` for this check.

## Discriminated unions

All action interfaces extend `BaseAction<TType, TArgs>` and discriminate on `type`. To add a new operation, see [`types/AGENTS.md`](../types/AGENTS.md#adding-a-new-operation).
