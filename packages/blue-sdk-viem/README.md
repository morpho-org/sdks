# @morpho-org/blue-sdk-viem

<a href="https://www.npmjs.com/package/@morpho-org/blue-sdk-viem">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/v/@morpho-org/blue-sdk-viem?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/v/@morpho-org/blue-sdk-viem?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="Version">
    </picture>
</a>
<a href="https://github.com/morpho-org/sdks/blob/main/LICENSE">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/l/@morpho-org/blue-sdk-viem?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/l/@morpho-org/blue-sdk-viem?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="MIT License">
    </picture>
</a>
<a href="https://www.npmjs.com/package/@morpho-org/blue-sdk-viem">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/dm/@morpho-org/blue-sdk-viem?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/dm/@morpho-org/blue-sdk-viem?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="Downloads per month">
    </picture>
</a>
<br />
<br />

## Overview

Viem-based augmentation of [`@morpho-org/blue-sdk`](../blue-sdk/) that exports (and optionally injects) viem-based fetch methods.

Upgrading? Read the [v6 → v7 migration guide](./MIGRATION-v6-to-v7.md). Older guide: [v5 → v6](./MIGRATION-v5-to-v6.md).

## Installation

```bash
npm install @morpho-org/blue-sdk-viem
```

```bash
yarn add @morpho-org/blue-sdk-viem
```

## Usage

### Augment blue-sdk entity classes with fetchers

Opt in classes augmentation to easily fetch an entire Morpho Blue or vault entity using viem:

```typescript
// Granular, opt-in, per-entity class augmentation:
import "@morpho-org/blue-sdk-viem/augment/Holding";
import "@morpho-org/blue-sdk-viem/augment/Market";
import "@morpho-org/blue-sdk-viem/augment/MarketParams";
// Also augments `AccrualPosition` (whose `fetchPreLiquidation` returns a `PreLiquidationPosition`).
import "@morpho-org/blue-sdk-viem/augment/Position";
import "@morpho-org/blue-sdk-viem/augment/Token";
import "@morpho-org/blue-sdk-viem/augment/User";
import "@morpho-org/blue-sdk-viem/augment/VaultConfig";
import "@morpho-org/blue-sdk-viem/augment/Vault";
import "@morpho-org/blue-sdk-viem/augment/VaultUser";
import "@morpho-org/blue-sdk-viem/augment/VaultMarketAllocation";
import "@morpho-org/blue-sdk-viem/augment/VaultMarketConfig";

// Or full, opt-in class augmentation:
import "@morpho-org/blue-sdk-viem/augment";
```

### Fetch the config of a specific market

Leverage the [`MarketParams`](../blue-sdk/src/market/MarketParams.ts) class to fetch information on a given market's immutable configuration:

```typescript
import { MarketId } from "@morpho-org/blue-sdk";
// /!\ Import MarketParams from the augmentation file (or simply import the file)
import { MarketParams } from "@morpho-org/blue-sdk-viem/augment/MarketParams";

const config = await MarketParams.fetch(
  "0xb323495f7e4148be5643a4ea4a8221eef163e4bccfdedc2a6f4696baacbc86cc" as MarketId,
  client // viem client.
);

config.collateralToken; // e.g. 0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0.
```

### Fetch data of a specific market

Leverage the [`Market`](../blue-sdk/src/market/Market.ts) class to fetch information on a specific market:

```typescript
import { Time } from "@morpho-org/morpho-ts";
import { MarketId } from "@morpho-org/blue-sdk";
// /!\ Import Market from the augmentation file (or simply import the file)
import { Market } from "@morpho-org/blue-sdk-viem/augment/Market";

const market = await Market.fetch(
  "0xb323495f7e4148be5643a4ea4a8221eef163e4bccfdedc2a6f4696baacbc86cc" as MarketId,
  client // viem client.
);

market.utilization; // e.g. 92% (scaled by WAD).
market.liquidity; // e.g. 23_000000n (in loan assets).

const accruedMarket = market.accrueInterest(Time.timestamp()); // Accrue interest to the latest's timestamp.

accruedMarket.toSupplyAssets(shares); // Convert supply shares to assets.
accruedMarket.apyAtTarget; // e.g. 0.03 (3%, as a number).
accruedMarket.borrowApy; // e.g. 0.08 (8%, as a number).
```

### Fetch data on the position of a specific user on a specific market

Leverage the [`Position`](../blue-sdk/src/position/Position.ts) class to fetch the position of a user on a given market:

```typescript
import { Time } from "@morpho-org/morpho-ts";
import { MarketId } from "@morpho-org/blue-sdk";
// /!\ Import AccrualPosition from the augmentation file (or simply import the file)
import { AccrualPosition } from "@morpho-org/blue-sdk-viem/augment/Position";

const position = await AccrualPosition.fetch(
  "0x7f65e7326F22963e2039734dDfF61958D5d284Ca",
  "0xb323495f7e4148be5643a4ea4a8221eef163e4bccfdedc2a6f4696baacbc86cc" as MarketId,
  client // viem client.
);

position.borrowAssets; // e.g. 23_000000n (in loan assets).
position.isHealthy; // e.g. true.
position.maxBorrowableAssets; // e.g. 2100_000000n (in loan assets).

const accruedPosition = position.accrueInterest(Time.timestamp()); // Accrue interest to the latest's timestamp.

accruedPosition.borrowAssets; // e.g. 23_500000n (in loan assets).
```

### Diagnose an unsupported Vault V2 adapter

When a Vault V2 fetch throws `UnsupportedVaultV2AdapterError`, its optional
`factory` is what the adapter's own `factory()` returns. The diagnostic read
reuses the fetch's block selector and is pinned only with an explicit block number.
The reported address does not prove which factory deployed the adapter.

If a fetch recognizes a first-generation `MorphoMarketV1Adapter`, it checks
the factory against the chain registry. `AccrualVaultV2.maxDeposit` cannot
compute capacity when that adapter provides the vault's liquidity because
the fetcher does not load its liquidity caps. The resulting
`VaultV2Errors.UnsupportedLiquidityAdapter` names the registry-checked factory
when the fetcher recorded it.

## Development

Contribute from the monorepo root. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for setup, checks, and package workflow. Report vulnerabilities through [SECURITY.md](../../SECURITY.md).

## License

MIT. See [LICENSE](./LICENSE).
