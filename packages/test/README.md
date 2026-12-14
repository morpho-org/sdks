# @morpho-org/test

<a href="https://www.npmjs.com/package/@morpho-org/test">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/v/@morpho-org/test?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/v/@morpho-org/test?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="Version">
    </picture>
</a>
<a href="https://github.com/morpho-org/sdks/blob/main/LICENSE">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/l/@morpho-org/test?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/l/@morpho-org/test?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="MIT License">
    </picture>
</a>
<a href="https://www.npmjs.com/package/@morpho-org/test">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/dm/@morpho-org/test?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/dm/@morpho-org/test?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="Downloads per month">
    </picture>
</a>
<br />
<br />

## Overview

Viem-based package that exports utilities to build Vitest & Playwright fixtures that spawn anvil forks as child processes.

Heavily inspired by [`prool`](https://github.com/wevm/prool), but lighter & faster.

## Installation

```bash
npm install @morpho-org/test
```

```bash
yarn add @morpho-org/test
```

## Usage

Forks disable opportunistic block access list cache prefill by default. This
requires an Anvil that supports `--no-bal` (CI uses Foundry v1.10.1). Set
`noBal: false` in the fork arguments to avoid the flag on older Anvil versions
and retain Foundry's prefill.

### Vitest (viem)

Export an extended vitest `test`:

```typescript
import { createViemTest } from "@morpho-org/test/vitest";
import { mainnet } from "viem/chains";

export const test = createViemTest(mainnet, {
  forkUrl: "https://<your-mainnet-rpc>",
  forkBlockNumber: 19_530_000,
});
```

See more on its internal usage for [viem-based E2E tests here](../blue-sdk-viem/test/).

### Playwright

Export an extended Playwright `test`:

```typescript
import { createViemTest } from "@morpho-org/test/playwright";
import { mainnet } from "viem/chains";

export const test = createViemTest(mainnet, {
  forkUrl: "https://<your-mainnet-rpc>",
  forkBlockNumber: 19_530_000,
});
```

### Spawn anvil instances

```typescript
import { mainnet } from "viem/chains";
import { spawnAnvil } from "@morpho-org/test";
import { createPublicClient, http } from "viem";

const { rpcUrl, stopAndWait } = await spawnAnvil({
  chainId: mainnet.id,
  forkUrl: "https://<your-mainnet-rpc>",
  forkBlockNumber: 19_750_000,
});

try {
  const client = createPublicClient({ chain: mainnet, transport: http(rpcUrl) });
  await client.getBlockNumber();
} finally {
  await stopAndWait();
}
```

### Vault V2 Midnight adapter fixture

The Base-fork fixture that deploys a Vault V2 with a Midnight adapter lives under its own subpath and needs `@morpho-org/morpho-ts` 4.6 or later (including 4.6.0 prereleases; the optional peer); it uses the deployed Base Midnight adapter factory, so fork Base at `BASE_MIDNIGHT_FORK_BLOCK_NUMBER` or later, and avoid morpho-ts prereleases that register a different Base factory; the root, `/fixtures`, `/vitest`, `/mock`, `/chaos` and `/playwright` entrypoints do not import morpho-ts.

```typescript
import {
  BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  createVaultV2MidnightAdapterFixture,
} from "@morpho-org/test/midnight";
```

## Development

Contribute from the monorepo root. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for setup, checks, and package workflow. Report vulnerabilities through [SECURITY.md](../../SECURITY.md).

## License

MIT. See [LICENSE](./LICENSE).
