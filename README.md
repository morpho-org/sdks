# Morpho SDKs

[![npm version](https://img.shields.io/npm/v/@morpho-org/morpho-sdk.svg)](https://www.npmjs.com/package/@morpho-org/morpho-sdk)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

![Morpho SDKs](./assets/banner.png)

<p align="center"><i>A collection of Software Development Kits to ease interactions with the Morpho protocol and Morpho Vaults.</i></p>
<br />

## Getting Started

### ⭐ [`@morpho-org/morpho-sdk`](./packages/morpho-sdk/) — the recommended entry point

**Start here.** `@morpho-org/morpho-sdk` is the abstraction layer that simplifies the Morpho protocol: it reads on-chain state and builds ready-to-send transactions for **Midnight** (fixed-rate markets), **Blue** (Morpho Blue), **VaultV2**, and **VaultV1** (MetaMorpho) on every chain with the required deployments.

---

### Secondary packages

The packages below are lower-level building blocks. Use them only if `@morpho-org/morpho-sdk` does not cover your use case. `@morpho-org/morpho-sdk` is the single recommended entry point for all integrations, including read-only ones — it covers both reads and transaction building, and long term is the package we converge on (with tree-shaking and dedicated export paths so read-only consumers don't pay for the transaction-building surface).

#### Viem

- [**`@morpho-org/midnight-sdk`**](./packages/midnight-sdk/): Viem-based package for Morpho Midnight that exports protocol utilities, offer construction and signing, fetch helpers, and Midnight API utilities
- [**`@morpho-org/blue-sdk-viem`**](./packages/blue-sdk-viem/): Viem-based augmentation of `@morpho-org/blue-sdk` that exports (and optionally injects) viem-based fetch methods

#### WDK (Tether Wallet Development Kit)

- [**`@morpho-org/wdk-protocol-lending-morpho-evm`**](./packages/wdk-protocol-lending-morpho-evm/) `(Apache-2.0)` — **Deprecated.** Source removal is planned no earlier than **2027-01-11** (at least one month after the npm deprecation notice covers all published versions). WDK lending module that bridges WDK EVM accounts (`@tetherto/wdk-wallet-evm`, `@tetherto/wdk-wallet-evm-erc-4337`) to `@morpho-org/morpho-sdk`, exposing vault and market flows (`supply`, `withdraw`, `borrow`, `repay`, collateral): supply and withdraw use `prepareSupply` / `prepareWithdraw` prepared-operation handles, while borrow, repay, and collateral flows keep matching `quote*` / `get*Requirements`. Ships a Bare runtime entry alongside Node.

#### Core

- [**`@morpho-org/blue-sdk`**](./packages/blue-sdk/): Framework-agnostic package that defines Morpho Blue and vault entity classes (such as `Market`, `Position`, `Token`, `Vault`, `VaultV2`)
- [**`@morpho-org/morpho-ts`**](./packages/morpho-ts/): Shared primitives used by every package: address and deployment registries, fixed-point math, typed errors, time conversion and numeric formatting
- [**`@morpho-org/evm-simulation`**](./packages/evm-simulation/): EVM simulation engine for Morpho transactions, backed by `eth_simulateV1`, signature authorization handling, and bundle-periphery retention checks
- [**`@morpho-org/calldata-verifier`**](./packages/calldata-verifier/): TypeScript verifier for whole Morpho Actions API responses, including the response proof and any calls or signature requests
- [**`calldata-verifier-go`**](./packages/calldata-verifier-go/): Go port for verifying the same Morpho Actions API responses

### Testing

- [**`@morpho-org/test`**](./packages/test/): Viem-based package that exports utilities to build Vitest & Playwright fixtures that spawn anvil forks as child processes
- [**`@morpho-org/morpho-test`**](./packages/morpho-test/): Framework-agnostic extension of `@morpho-org/blue-sdk` that exports fork test fixtures (Blue and Midnight) and registry-driven E2E chain matrices

### Test coverage

1. Install `lcov`: `sudo apt install lcov`
2. Generate coverage info: `bun run test:coverage`
3. Generate hierarchical coverage report: `bun run coverage:report`

## Developer

### Contributing

For a local checkout, run `bun run install:checked` to validate the entire lockfile before a frozen install. The repository's Bun security scanner also checks publication ages before raw Bun commands install dependencies.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, contribution workflow, and the inline checklist for listing a new chain to support.

### Security

See [SECURITY.md](./SECURITY.md) for vulnerability reporting and supported security scope.
See [THREAT_MODEL.md](./THREAT_MODEL.md) for what the SDKs trust, including the RPC trust model.

## Debugging

Here's a tutorial on how to link a specific package to debug at runtime:

1. From `packages/blue-sdk`, register the package with `bun link`. Then, from the repository in which you want to link it, run `bun link @morpho-org/blue-sdk`.

```diff
-    "@morpho-org/blue-sdk": "5.0.0",
+    "@morpho-org/blue-sdk": "link:../../../sdks/packages/blue-sdk",
```

2. Modify `blue-sdk` [package.json](./packages/blue-sdk/package.json) to use js main & js files:

```diff
-  "main": "src/index.ts",
+  "main": "lib/index.js",
+  "types": "lib/index.d.ts"
```

3. In a separate process, start: `bun run --cwd packages/blue-sdk build --watch`

## Authors

- [@Foulks-Plb](https://github.com/Foulks-Plb) ([Twitter](https://x.com/FoulkPlb))
- [@0xbulma](https://github.com/0xbulma)
- [@jinsuk](https://github.com/jinsuk)

## License

MIT — see [LICENSE](./LICENSE).

Exception: `packages/wdk-protocol-lending-morpho-evm` ships under Apache-2.0 (see its [LICENSE](./packages/wdk-protocol-lending-morpho-evm/LICENSE)).
