# blue-sdk Conventions

- Keep this package framework-agnostic: do not use viem clients, transports, or RPC in `src`. Pure viem utilities and types are allowed (e.g. `decodeAbiParameters`, `formatEther`, `formatUnits`, `isAddressEqual`, `parseEther`, and `zeroAddress`). Vault V2 cap-id ABI encoding and hashing are implemented only in `VaultV2Utils`; other modules must use its helpers rather than import viem encoders for cap ids.
- Model protocol state as `I*` interfaces plus classes, e.g. `interface IMarket` and `class Market`.
- Constructors accept plain inputs and normalize nested classes, e.g. `new MarketParams(params)`.
- Use getters for derived state, e.g. `get utilization()`, and methods for parameterized math.
- Keep all protocol amounts as `bigint`; accept `BigIntish` only at API edges.
- Address registries are immutable and additive; custom addresses must not override existing values.
- Use `MathLib` rounding helpers; spell rounding as `"Up"` or `"Down"`.
- Accrual must never throw solely because a timestamp precedes a snapshot. Market and position accrual at or before the market's `lastUpdate` returns an unchanged copy without IRM projection or timestamp rewind. Rate helpers evaluate earlier timestamps at `lastUpdate`; unsupported IRM rate queries still throw rather than invent a rate.
- Vault V2 accrual before its own `lastUpdate` returns an unchanged copy and zero fee shares. Accrual exactly at `lastUpdate` caps total assets at real assets, realizing losses with zero fee shares. At or after `lastUpdate`, vault accrual also projects contributing nested adapters, markets, and positions to the requested timestamp; nested markets already at or beyond it, zero-share or zero-allocation nested state, adapters without `accrueInterest` keep their snapshots, and adapters wrapping a Vault V2 keep their asset snapshot while accruing only their optional `accrualVaultV2` capacity state. The liquidity adapter reuses the accrued registered adapter instance (matched by `isAddressEqual`) and is never accrued independently. Vault V1 has no vault-wide timestamp and must retain normal loss and fee reconciliation against unchanged nested snapshots.
- Use `_try(accessor, UnknownError)` for optional domain lookups, not broad `catch`.
- Protocol entity folders (`market/`, `vault/`, `token/`, `position/`, `holding/`, `user/`) own their classes and folder barrels.
- Getters may throw typed `Unknown*Error`; nullable lookup paths should use `_try` or `tryGet*`-style helpers deliberately.
- Vault V2 absolute/relative allocation-cap math is canonical in `VaultV2Utils.allocationHeadroom`; consumers such as `AccrualVaultV2.maxDeposit` and shared-liquidity simulation delegate to it.
- Vault V2 cap-id ABI encoding and hashing (viem `encodeAbiParameters`/`keccak256`) live only in `VaultV2Utils` (internal `capId` plus typed public helpers); adapters and other modules compute cap ids through those helpers and must not import viem encoders for them.
- Vault V2 BluePublicAllocator configs are hydrated classes with plain-object-compatible `I*` inputs and math delegated to dedicated `*Utils` namespaces. Vault-wide config computes penalties; market config computes max-in capacity from its absolute cap and effective allocation. The allocator is canonical per chain and comes from the address registry; adapter activation is normalized separately as a vault-keyed set of adapter addresses.
- `marketParamsAbi` is owned by `@morpho-org/morpho-ts/abis/marketParams`, re-exported from `@morpho-org/morpho-ts/abis`, and re-exported from `MarketParams.ts` for backward compatibility; do not define a second copy in this package.

## Continuous Improvement

- Keep this package small, deterministic, dependency-light, and framework-free.
- Existing code may predate current conventions; do not widen divergence when touching it.
- Prefer deleting unclear helpers, dependencies, exports, or duplicated logic before adding abstractions.
- If a convention cannot yet be met, record the exception in [docs/EXCEPTIONS.md](../../docs/EXCEPTIONS.md), point to it from this file, and make the touched surface closer to the target design.
