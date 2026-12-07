# morpho-test Conventions

- Keep fixtures framework-agnostic; test runners should consume them, not live here.
- Export fixture groups from `src/fixtures/index.ts` through `src/index.ts`.
- Registry-matrix helpers in `src/e2e/` stay pure: they read the address registry and an injected `env`, and test runners build suites from their output.
- Fork-setup and Midnight fixtures take an injected `AnvilTestClient` and mutate fork state. Midnight fixtures are exposed only through `@morpho-org/morpho-test/midnight`, which requires the optional midnight-sdk peer; keep the root barrel independent of midnight-sdk.
- ZeroExLeverageBundlesV1 fork fixtures (the pinned creation bytecode, its fork deploy and its registry registration) are exposed only through `@morpho-org/morpho-test/leverage`, shared by the `morpho-sdk` and `evm-simulation` fork tests. When the bundle's pinned commit moves, replace the bytecode and `ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT` together.
- MidnightAdapterBundlesV1 fork fixtures (the pinned creation bytecode, its fork etch, its registry registration and its Vault V2 allocator role) are exposed only through `@morpho-org/morpho-test/midnightAdapterBundle`. The contract is unaudited, so every export's JSDoc says so. When the bundle's pinned commit moves, replace the bytecode and `MIDNIGHT_ADAPTER_BUNDLES_V1_COMMIT` together.
- Fixture files are static protocol data grouped by entity type: markets, tokens, and vaults.
- Use concrete chain keys, e.g. `markets[ChainId.EthMainnet]`.
- Keep fixture data typed with `blue-sdk` models and IDs.
- Use `parseUnits("94.5", 16)` for LLTV percentages in market fixtures.
- Prefer deterministic, parameterized fixture helpers, e.g. `randomMarket({ loanToken })`.
- Keep token capability sets explicit, e.g. `withSimplePermit[ChainId.EthMainnet]`.

## Continuous Improvement

- Keep this package framework-agnostic; runner-specific glue belongs in dedicated test adapter packages.
- Existing code may predate current conventions; do not widen divergence when touching it.
- Prefer deleting unclear helpers, dependencies, exports, or duplicated logic before adding abstractions.
- If a convention cannot yet be met, record the exception in [docs/EXCEPTIONS.md](../../docs/EXCEPTIONS.md), point to it from this file, and make the touched surface closer to the target design.
