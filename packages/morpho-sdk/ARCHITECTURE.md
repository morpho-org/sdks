# Architecture

This document explains the design decisions, protocol context, and internal structure of the Morpho Consumer SDK.

## Purpose and Philosophy

The Consumer SDK is a TypeScript abstraction layer over the Morpho Protocol. Its job is to
build **ready-to-send transactions** for Morpho protocol operations on EVM-compatible chains.

**Design principles:**

- **Deterministic transaction building.** Given the same inputs and on-chain state, the SDK
  always produces the same `Transaction` object. No simulation, no gas estimation, no
  sending — the consumer handles those concerns.
- **Predictable developer experience.** Operations with prerequisites return lazy
  `{ buildTx, getRequirements }` handles; direct vault operations with no prerequisites return
  `{ buildTx }`. `getRequirements()` owns reads and `buildTx()` stays synchronous.
- **Immutability.** Every returned `Transaction` is deep-frozen via `@morpho-org/morpho-ts`'s
  `deepFreeze`. Once built, a transaction object cannot be mutated.
- **No `any`.** Strict TypeScript throughout, with discriminated unions for action types and
  dedicated error classes for every failure mode.

The SDK intentionally does **not** simulate or execute transactions. It produces the calldata;
the consuming application decides when and how to send it.

## Layered Architecture

```mermaid
graph TD
    APP[Consumer App] --> CLIENT[client.morpho on a viem Client]
    CLIENT -->|vaultV1| V1[MorphoVaultV1]
    CLIENT -->|vaultV2| V2[MorphoVaultV2]
    CLIENT -->|blue| BLUE[MorphoBlue]
    CLIENT -->|midnight| MIDNIGHT[MorphoMidnight]
    V1 --> ACTIONS[Pure action functions]
    V2 --> ACTIONS
    BLUE --> ACTIONS
    MIDNIGHT --> ACTIONS
```

### Why this layering exists

Each layer has a single responsibility and a strict boundary:

| Layer      | Responsibility                                                                                                                                                                                           | What it must NOT do                                 |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Client** | Wrap a viem `Client`, normalize SDK options (`supportSignature`, `metadata`, `supportDeployless`), produce vault, Blue, and Midnight entities                                                            | Call actions directly, hold mutable state           |
| **Entity** | Fetch on-chain data (vault accrual data for V1/V2, market/position data for Blue and Midnight), compute derived values (for example vault `maxSharePrice` and the Blue LLTV buffer), delegate to actions | Encode calldata, know about contract-call internals |
| **Action** | Validate inputs, encode calldata, deep-freeze the result, return a `Transaction<TAction>`                                                                                                                | Fetch data, hold state, mutate anything             |

**Calls flow strictly downward**: Client → Entity → Action. An action never calls an entity;
an entity never instantiates a client.

## VaultV1 vs VaultV2: Technical Differences

Both vault versions are ERC-4626 compliant and share the same deposit/withdraw/redeem interface
at the SDK level. The differences are at the protocol layer:

### VaultV1 (MetaMorpho)

- **Market allocation**: A curator-managed set of Morpho Blue markets. The vault allocates
  deposits across these markets according to a supply queue.
- **Roles**: Owner, guardian, curator, allocator. The curator manages market lists and caps;
  allocators can reallocate between markets.
- **Fee structure**: A single performance fee set by the owner, applied to interest earned.
- **Withdrawal**: Users withdraw from a withdraw queue of markets. If a market is illiquid,
  the withdrawal may be partial — there is no mechanism to force liquidity out.
- **Contract**: Uses `metaMorphoAbi` from `@morpho-org/blue-sdk-viem`.
- **SDK data**: Fetched via `fetchVault` / `fetchAccrualVault`.

### VaultV2

- **Adapter-based allocation**: Instead of directly allocated markets, V2 uses an
  **adapter system**. Each adapter is a contract that interfaces with a specific yield source
  (Morpho Blue markets, other V1 vaults, etc.). The vault allocates to adapters, not directly
  to markets.
- **Roles**: Expanded role system with more granular permissions.
- **Fee structure**: More flexible fee configuration.
- **Gate system**: V2 can gate deposits and withdrawals behind configurable conditions.
- **Force deallocation**: The key V2 innovation for the SDK. When liquidity is locked in
  adapters, any user can call `forceDeallocate` to pull assets back into the vault's idle
  balance — at the cost of a penalty (share burn). This enables withdrawals even when the
  vault's idle liquidity is insufficient.
- **Native multicall**: V2 contracts expose a `multicall` function, allowing multiple
  operations (N `forceDeallocate` + 1 `withdraw`/`redeem`) to execute atomically in a single
  transaction.
- **Contract**: Uses `vaultV2Abi` from `@morpho-org/blue-sdk-viem`.
- **SDK data**: Fetched via `fetchVaultV2` / `fetchAccrualVaultV2`.

### Blue (Morpho Blue)

- **Market-based lending**: Blue (a.k.a. Morpho Blue) is Morpho's immutable, variable-rate
  lending primitive — isolated markets whose borrow rate floats with utilization via the market's
  IRM. Each market has a loan token, collateral token, oracle, IRM, and LLTV (liquidation
  loan-to-value). Formerly referred to as "MarketV1" in this SDK.
- **Write routing**: `client.morpho.blue(marketParams, chainId)` preserves `supply`, `withdraw`,
  `supplyCollateral`, `borrow`, `supplyCollateralBorrow`, `repay`, `withdrawCollateral`,
  `repayWithdrawCollateral`, and `refinance`. These methods map to the five registered
  BlueBundlesV1 entrypoints. There is no second BlueBundlesV1 entity.
- **Contract-owned composition**: BlueBundlesV1 enforces token pulls, optional native wrapping,
  operation ordering, Morpho authorization consumption, referral fees, refunds, and residue
  handling. Combined methods support either non-zero leg or both legs.
- **LLTV buffer**: Borrow, collateral-withdraw, and migration legs validate that the resulting
  position stays below `getSafeLtv(LLTV) = LLTV × (1 − buffer)` (default 0.5%), and sign the
  projected LTV divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (1%), at most `getSafeLtv(LLTV) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)` (0.25%), as `maxLtv`. Pure collateral supply and pure repay disable
  the onchain LTV cap so they can improve an unhealthy position.
- **No Blue share-price slippage input**: BlueBundlesV1 has no `minSharePrice` / `maxSharePrice`
  checks, so high-level Blue writes do not accept `slippageTolerance`.
- **V2-only write reallocations**: Optional high-level Blue reallocations are
  `VaultV2BlueReallocation` calls mapped to BlueBundlesV1 `PublicAllocations`. PublicAllocator V1
  APIs and low-level composition helpers were removed in v6; direct Vault V1 flows remain.
- **SDK data**: Fetched via `fetchBlueMarket` / `fetchBlueAccrualPosition`.
  `BlueAccrualPosition` provides health metrics: `maxBorrowAssets`, `ltv`, `isHealthy`,
  `borrowAssets`, `collateral`.

### Midnight

- **Fixed-rate markets**: Midnight represents lending and borrowing through signed or
  contract-ratified offers with prices fixed until market maturity.
- **Taker routing**: Fixed-rate takes, including `takeRepayWithdrawCollateral`, call the
  `MidnightBundlesV2` buy/sell entrypoints with an assets or units target;
  `repayWithdrawCollateral` encodes a reduce-only V2 buy with no offer fills; collateral supply and
  credit redemption call Midnight directly. Collateral supply and withdrawal batches encode
  one Midnight core `multicall`, including single-entry batches.
- **Cancel routing**: `cancelOffers` calls Midnight directly through the `midnightCancelOffers`
  builder on every chain with a Midnight deployment, never `MidnightBundlesV2`. One group encodes a
  bare `setConsumed(group, maxUint128, account)`; two or more encode one Midnight `multicall` of
  those calls. It needs no authorization, approval or deadline, and only the single-group call is
  matchable by a wallet policy that allows `setConsumed` by method name.
- **Maker routing**: `makeLend`, `makeBorrow`, and
  `supplyCollateralMakeBorrow` validate a PriceRatifierV1 or RateRatifierV1 offer tree, then encode
  one `midnightBundlesV2CancelAndMake` call that cancels replaced groups, activates the root and
  publishes the payload. Each method shares the internal `midnightCancelAndMake` encoder. `makeBorrow` takes no
  collateral; `supplyCollateralMakeBorrow` requires and supplies it.
  `supplyBlueMakeLend` uses the same call to park loan assets in a Morpho Blue market for the
  maker's `BlueBuyCallback`, which funds the lend offers when they are taken. The entity derives the
  callback from the factory, requires every offer to use it with `abi.encode(blueMarket)`, and
  rejects Blue markets with no supply because the contract does not check supply share-price slippage.
- **Maker limit exits**: `makeWithdraw` (lend exit) and `makeRepay` (borrow exit) require reduce-only
  offers on the matching side (`buy = false` / `buy = true`) and reuse the shared maker publication
  logic. Non-exit `makeLend`, `makeBorrow`, `supplyCollateralMakeBorrow`, and
  `supplyBlueMakeLend` reject reduce-only offers.
- **SDK data**: `MorphoMidnight` fetches hydrated market and position snapshots and exposes
  the same lazy `{ getRequirements, buildTx }` contract as the other entities.
- **Complete inputs**: Standalone actions and entity preparation each construct complete readonly
  operation inputs once, preserving their validation order and owning plain calldata snapshots
  without freezing caller-owned classes. Entity handles retain these inputs and call shared
  internal encoders rather than reparsing public params. RPC-backed publication and take feasibility
  checks remain at the entity layer; fresh signatures and encoder overrides are checked when used.

### Force Deallocation (V2 only)

Force deallocation solves the liquidity problem: when vault assets are
locked in adapters (e.g. lent in a Morpho Blue market with no available liquidity), a user can
force the vault to pull assets back to vault level and withdraw/redeem after.

## Contract Routing

Vaults, Blue, and Midnight use fixed, protocol-owned bundle contracts directly.

### Vault deposits: Direct VaultBundlesV1 calls

Both vault versions call `vaultBundlesV1Deposit` on the chain's registered
`bundles.vaultBundlesV1` deployment. The contract atomically:

1. Pulls the gross ERC-20 `amount`, consuming an optional ERC-2612 or Permit2 SignatureTransfer
   permit, or wraps the exclusive `nativeAmount` supplied as `tx.value`.
2. Deducts `referralFeeAssets = amount * referralFeePct / WAD`, rounded down.
3. Deposits the remaining `netAssets` into the vault, minting shares to the transaction sender
   and enforcing `maxSharePrice` and the execution `deadline`.

The entity computes `maxSharePrice` from the net deposit assets and the supplied vault snapshot
accrued through the deadline, including slippage tolerance and vault share rounding. The
VaultBundlesV1 share-price check provides atomic protection against ERC-4626 inflation attacks.
High-level deposits must preserve this guard.

Funding accepts exactly one of `amount` or `nativeAmount`. Native funding requires the vault asset
to be the chain's wrapped-native token, otherwise `NativeAmountOnNonWNativeVaultError` is thrown.
It needs no token approval or permit; `tx.value` is the full gross native amount and wrapping
happens inside VaultBundlesV1.

Classic approvals and ERC-2612 permits name VaultBundlesV1 as spender. Permit2 funding is no
longer requested; builders retain support for previously collected signatures.
Each chain must have a registered VaultBundlesV1 deployment; missing deployments throw
`UnknownAddressError`. Check the [migration guide](./MIGRATION-v5-to-v6.md) for chain availability.

Vault V1 `migrateToV2` uses the same fixed contract: it exits the source by assets or shares, then
deposits net assets into Vault V2 with a destination `maxSharePrice`. The asset-mode source leg has
no on-chain share-price or max-shares bound; a share-price drop before inclusion can burn more
shares than quoted when the share allowance is unlimited. The shares-mode source leg burns its fixed
share amount.

### Withdrawals and redemptions: VaultBundlesV1

**Withdraw (V1 & V2)** routes through the chain's registered **VaultBundlesV1** periphery
contract rather than the vault directly. VaultBundlesV1 burns `msg.sender`'s vault shares and pays
out the requested `assets`, minus an optional referral fee. `withdraw()` derives the required share
amount from the caller-supplied `vaultData`, deadline, and slippage tolerance. `getRequirements()`
re-reads the live allowance against that fixed amount; any allowance at or above it is sufficient.
When it is insufficient, the SDK returns an unlimited classic approval or, when
`supportSignature` is enabled, an unlimited ERC-2612 shares permit. Asset-mode withdrawals have no
on-chain share-price or max-shares bound: a share-price drop before inclusion can burn more shares
than quoted when the allowance is unlimited.

**Redeem (V1 & V2)** also routes through VaultBundlesV1. Any share allowance at or above the
requested redemption amount suffices; when it is insufficient, the SDK returns an unlimited
classic approval or, when `supportSignature` is enabled, an unlimited embedded ERC-2612 permit.
The fixed call redeems the specified shares and pays the proceeds, minus an optional referral fee,
to the submitting account. Shares-mode redemption burns the specified fixed amount; it has no
minimum-assets bound.

### Force Withdrawals (V2 only): VaultExitBundlesV1

`forceWithdraw` calls the standalone **VaultExitBundlesV1** periphery — not the bundler, and no
longer the vault's own `multicall`. The contract computes its own `forceDeallocate` sequence by
walking the sole adapter's market list, withdraws idle assets and liquidity-adapter liquidity
penalty-free first, and bounds the realized exit share price with `minSharePriceE27`. The caller
supplies an amount, not a plan.

**New prerequisite:** because the periphery burns the user's shares rather than `msg.sender`'s own,
`forceWithdraw` requires a vault-share allowance or ERC-2612 permit to VaultExitBundlesV1, and the
vault's `receiveAssetsGate` must allow that periphery as an asset recipient. The transaction's
`minSharePriceE27` bounds the realized exit share price. `tx.to` is VaultExitBundlesV1, not the
vault.

### Force Redeems (V2 only): VaultV2 multicall

`forceRedeem` uses the VaultV2 contract's native `multicall` — not the bundler. The multicall bundles
N caller-supplied `forceDeallocate` calls + 1 `redeem` into a single atomic transaction on the vault
contract itself. It has no on-chain share-price bound, and the caller plans the deallocations.

### Blue writes: direct BlueBundlesV1 calls

The Blue methods build direct BlueBundlesV1 transactions. Requirements authorize the actual
puller/operator: classic approvals and ERC-2612 permits target BlueBundlesV1;
Morpho authorization grants BlueBundlesV1 operator rights.

BlueBundlesV1 entrypoints own the atomic ordering. Vault V2 public allocations are encoded inside
the fixed call. Blue writes therefore have no PublicAllocator V1 plan or share-price-bound input.

### Summary

| Operation                                                       | Route               | Why                                                                                                                                |
| --------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Deposit (V1 & V2)                                               | VaultBundlesV1      | `maxSharePrice` enforcement, exclusive ERC-20/native funding, referral fee, and deadline.                                          |
| Withdraw (V1 & V2)                                              | VaultBundlesV1      | Asset-mode exit has no on-chain share-price or max-shares bound; share-price drops can burn more shares than quoted.               |
| Redeem (V1 & V2)                                                | VaultBundlesV1      | Exact shares with an allowance at least that large, or an unlimited vault-share permit                                             |
| Force Withdraw (V2)                                             | VaultExitBundlesV1  | Contract-computed deallocations + `minSharePriceE27` bound; insufficient share allowance requires an unlimited approval or permit. |
| Force Redeem (V2)                                               | VaultV2 `multicall` | Atomic deallocation + redemption on the vault contract                                                                             |
| `supply` (Blue)                                                 | BlueBundlesV1       | Pull or wrap loan assets, charge an optional fee, and supply the remainder.                                                        |
| `supplyCollateral`, `borrow`, `supplyCollateralBorrow` (Blue)   | BlueBundlesV1       | Execute either leg or both; optional Vault V2 allocations on borrow; buffered LLTV on borrow.                                      |
| `repay`, `withdrawCollateral`, `repayWithdrawCollateral` (Blue) | BlueBundlesV1       | Repay before collateral withdrawal; refund unused bounded repay funding.                                                           |
| `withdraw` (Blue)                                               | BlueBundlesV1       | Withdraw by assets or shares; optional Vault V2 allocations.                                                                       |
| `refinance` (Blue)                                              | BlueBundlesV1       | Move the caller's full compatible debt-and-collateral position.                                                                    |

## Dependency Map

The SDK builds on the Morpho TypeScript ecosystem. Each dependency has a specific role:

```
morpho-sdk
├── @morpho-org/blue-sdk           Core protocol constants and math
├── @morpho-org/blue-sdk-viem      On-chain data fetching and ABIs
├── @morpho-org/midnight-sdk       Midnight market models, offer trees, math, and ABIs
├── @morpho-org/morpho-ts          Shared utilities (deepFreeze, Time)
└── viem                           Ethereum client and ABI encoding
```

### `@morpho-org/blue-sdk`

Provides protocol-level constants and math:

- **`getChainAddresses(chainId)`** — resolves contract addresses for the target chain, including
  `bundles.blueBundlesV1`, `bundles.vaultBundlesV1`, `permit2`, and others.
- **`MathLib`** — fixed-point arithmetic (`mulDivUp`, `wToRay`, `min`, `WAD`, `RAY`).
- **`DEFAULT_SLIPPAGE_TOLERANCE`** — the default 0.03% slippage used for deposit `maxSharePrice`.
- **`MarketParams`** and **`marketParamsAbi`** — used when encoding force-deallocation data
  for Morpho Market V1 adapters.

### `@morpho-org/blue-sdk-viem`

On-chain data fetching and contract ABIs:

- **ABIs**: `metaMorphoAbi` (V1) is used for entity-layer reads (the V1 `MORPHO()` read in
  `src/entities/vaultV1/vaultV1.ts`); `vaultV2Abi` (V2) encodes the V2 `forceRedeem` multicall /
  `forceDeallocate` write calldata (`src/actions/vaultV2/forceRedeem.ts`,
  `src/helpers/encodeDeallocation.ts`). V1/V2 bundles write calldata uses the local
  `vaultBundlesV1Abi`/`vaultExitBundlesV1Abi` from `src/abis.ts`.
- **Fetchers**: `fetchVault`, `fetchAccrualVault` (V1), `fetchVaultV2`, `fetchAccrualVaultV2`
  (V2) — read vault state from the blockchain.
- **`fetchHolding`** — reads a user's token allowances, EIP-2612 nonce, and Permit2 state.
  Exposed via the fetch facade/augment only; the requirements resolver reads allowance and nonce
  state itself via raw `readContract`.
- **`fetchToken`** — token metadata lookups.
- **Typed data helpers**: `getPermitTypedData` and `getPermit2TransferFromTypedData` — used to build
  EIP-712 signing payloads for ERC-2612 and Permit2 SignatureTransfer flows.

### Local VaultBundlesV1 ABI

`vaultBundlesV1Abi` is pinned in this package's [`src/abis.ts`](./src/abis.ts) and exported from
`@morpho-org/morpho-sdk/abis`. Both vault deposit builders use this local ABI to encode
`vaultBundlesV1Deposit`.

### `@morpho-org/morpho-ts`

Shared utilities:

- **`deepFreeze`** — recursively freezes objects. Applied to every returned `Transaction`.
- **`Time`** — timestamp helpers used for permit deadlines and metadata timestamps.
- **`isDefined`** — type-narrowing utility used in the requirements decision tree.

## Requirements System

Before a token-funded action, the user may need an approval or signature. The requirements system
resolves only the prerequisites consumed by the selected route.

### Vault requirements target VaultBundlesV1

Vault deposits flow: **user → VaultBundlesV1 → vault**. Requirements cover the gross funding
amount, before the referral fee. Native deposits return no token requirements.

For ERC-20 deposits, `getBundlesTokenRequirements` checks the direct allowance to VaultBundlesV1
first. An allowance to canonical Permit2 does not count toward this check. The first applicable
route below determines the requirements:

| Route                                                                                                          | Prerequisites                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All routes                                                                                                     | Check ERC-20 allowance to VaultBundlesV1 first; return no token requirement when it already covers the amount.                                                                                                         |
| Insufficient allowance, `supportSignature: false` (default)                                                    | Return an unlimited approval, preceded by a zero reset for tokens that require it.                                                                                                                                     |
| Insufficient allowance, `supportSignature: true`, `useSimplePermit` omitted or true, compatible ERC-2612 token | Read the token nonce and metadata; return a signable permit naming VaultBundlesV1 only when DOMAIN_SEPARATOR matches the signing domain. Missing, malformed, mismatched, or unsupported domains fall back to approval. |
| Insufficient allowance, no available signature route                                                           | Return a classic VaultBundlesV1 approval using the allowance already read.                                                                                                                                             |

The signing domain is the token's EIP-5267 domain. For a token without one, it is the token's
`name()` with whichever of its `version()`, `"1"` and `"2"` hashes to `DOMAIN_SEPARATOR`, so the
token need not be in the address registry. `version()` alone isn't enough: many permit tokens lack it,
and some return a release number.

A matching domain isn't enough either: DAI, and tokens that copied its permit such as USDD, CHAI and
RAI, use a standard domain but a permit struct of their own, which the bundles contracts can't submit.
A token whose `PERMIT_TYPEHASH` is not ERC-2612's therefore gets an approval. Most permit tokens don't
expose `PERMIT_TYPEHASH`, and those keep their permit.

`version()` and `PERMIT_TYPEHASH` are read in parallel with `DOMAIN_SEPARATOR`, so a client with
`batch.multicall` sends all three in one `eth_call`. BlueBundlesV1 funding uses the same checks.

Concurrent `getRequirements()` calls share one in-flight read and its first caller's options.
After that read settles, the next call refreshes allowance and nonce state using its own options.
`buildTx()` validates token permits against the exact pull amount and vault-share permits against
the minimum required share amount, alongside the immutable spender, deadline, and the data carried
on the signature itself, so a requirement prepared on one handle can be
finalized on any handle built from identical params — or on a handle resumed from serialized
state. The handle retains its original deadline and share-price bound.

Withdrawals, redemptions, and V1-to-V2 migrations resolve source-vault share authorization. The
allowance must meet or exceed the resolved share amount; any larger allowance is reused. Asset-mode
withdrawals re-read allowance on every `getRequirements()` call while keeping their required amount
fixed. Share approvals and permits use the same VaultBundlesV1 spender. ERC-2612 token permits remain
exact because the bundle calls `permit` with the pull amount. Legacy Permit2 signatures remain
accepted by builders with exact pull amounts. Vault-share permits are unlimited because the exit bundle passes `permit.value`
separately from the exit operation.

In-kind redemption and the asset-mode `migrateToV2` source leg also have no on-chain share-price or
max-shares bound. A price drop before inclusion can burn more shares than quoted with unlimited
allowance. Vault V2 `forceWithdraw` retains `minSharePriceE27`; shares-mode redemption is fixed to
the requested number of shares, and deposit and migration-destination legs retain `maxSharePrice`.

### BlueBundlesV1 requirement decision

Blue token requirements resolve against the direct contract route:

- For all routes, check the ERC-20 allowance to BlueBundlesV1 first and return no token
  requirement when it already covers the amount.
- With insufficient allowance and no signature support, return a classic approval.
- With insufficient allowance and signature support, use ERC-2612 by default unless `useSimplePermit: false`; its
  spender is BlueBundlesV1. The token's DOMAIN_SEPARATOR must match the signing domain;
  missing, malformed, mismatched, or unsupported domains fall back to approval.
- Otherwise, fall back to a classic BlueBundlesV1 approval. Permit2 funding is no longer requested;
  the legacy `permit2Nonce` option is deprecated and ignored.

Loan-asset withdrawal, borrow, collateral-withdraw, and migration legs also check
`Morpho.isAuthorized(userAddress, blueBundlesV1)`. Depending on `supportSignature`, the missing
authorization is returned as a standalone Morpho transaction or a signable requirement consumed
inside the BlueBundlesV1 call.

### How signatures flow into fixed bundles

Call `requirement.sign(walletClient, userAddress)` for a signable requirement and pass the result
to `buildTx([signature])` on any handle built from identical params. Submit any approval
transactions and wait for their receipts before sending the deposit transaction.

```
getRequirements() → Requirement { sign() } → RequirementSignature → buildTx([signature])
```

The builder reshapes the accepted ERC-2612 or Permit2 SignatureTransfer signature into the
`TokenPermit` struct inside `vaultBundlesV1Deposit`. The signature's owner, asset, amount,
spender, and deadline must match the operation's; its signed nonce is checked against the nonce carried on the
requirement's action when present and otherwise verified onchain by the spender. With classic
approval, `buildTx()` encodes an empty token permit and VaultBundlesV1 pulls the approved assets. Native funding also
uses an empty permit and rejects token signatures.

Direct BlueBundlesV1 writes use the same lazy collection workflow. Their builders additionally
reshape Morpho authorization signatures into fixed BlueBundlesV1 ABI structs.

Vault exits and migrations encode an ERC-2612 share permit in the fixed VaultBundlesV1 call.

### Guard functions

Three type guards distinguish requirement types in application code:

- `isRequirementApproval(r)` — true when `r` is a `Transaction<ERC20ApprovalAction>` (send as tx).
- `isRequirementSignature(r)` — true when `r` is a `Requirement` (needs signing first).
- `isRequirementBlueAuthorization(r)` — true when `r` is a `Transaction<BlueAuthorizationAction>` (send as tx).
