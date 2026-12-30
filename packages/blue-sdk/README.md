# @morpho-org/blue-sdk

<a href="https://www.npmjs.com/package/@morpho-org/blue-sdk">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/v/@morpho-org/blue-sdk?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/v/@morpho-org/blue-sdk?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="Version">
    </picture>
</a>
<a href="https://github.com/morpho-org/sdks/blob/main/LICENSE">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/l/@morpho-org/blue-sdk?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/l/@morpho-org/blue-sdk?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="MIT License">
    </picture>
</a>
<a href="https://www.npmjs.com/package/@morpho-org/blue-sdk">
    <picture>
        <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/npm/dm/@morpho-org/blue-sdk?colorA=21262d&colorB=21262d&style=flat">
        <img src="https://img.shields.io/npm/dm/@morpho-org/blue-sdk?colorA=f6f8fa&colorB=f6f8fa&style=flat" alt="Downloads per month">
    </picture>
</a>
<br />
<br />

## Overview

Framework-agnostic package that defines Morpho Blue and vault entity classes:

- [**`MarketParams`**](./src/market/MarketParams.ts): the immutable configuration of a Morpho Blue market
- [**`Market`**](./src/market/Market.ts): the state of a Morpho Blue market
- [**`Position`**, **`AccrualPosition`**](./src/position/Position.ts): a user's position on a market, raw or with its market for accrual and health checks
- [**`Token`**](./src/token/Token.ts): an ERC-20 token, with [wrapped-token](./src/token/WrappedToken.ts) and [vault-token](./src/token/VaultToken.ts) variants
- [**`User`**](./src/user/User.ts): a user of Morpho
- [**`Holding`**](./src/holding/Holding.ts): a user's balance and allowances for a token
- [**`VaultConfig`**](./src/vault/VaultConfig.ts), [**`Vault`**](./src/vault/Vault.ts): the configuration and state of a Vault V1 (MetaMorpho)
- [**`VaultUser`**](./src/vault/VaultUser.ts): the state of a user on a Vault V1
- [**`VaultMarketConfig`**](./src/vault/VaultMarketConfig.ts), [**`VaultMarketAllocation`**](./src/vault/VaultMarketAllocation.ts): a Vault V1's configuration and allocation on a market
- [**`VaultV2`**](./src/vault/v2/VaultV2.ts): the state of a Vault V2, with its [adapters](./src/vault/v2/)
- [**`MathLib`**](./src/math/MathLib.ts), [**`SharesMath`**](./src/math/SharesMath.ts), [**`AdaptiveCurveIrmLib`**](./src/math/AdaptiveCurveIrmLib.ts): protocol math

Upgrading? Read the [v7 → v8 migration guide](./MIGRATION-v7-to-v8.md). Older guide: [v6 → v7](./MIGRATION-v6-to-v7.md).

## Installation

```bash
npm install @morpho-org/blue-sdk
```

```bash
yarn add @morpho-org/blue-sdk
```

## Usage

### Instance of the immutable configuration of a specific market

Leverage the [`MarketParams`](./src/market/MarketParams.ts) class to manipulate a given market's immutable configuration:

```typescript
import { MarketParams } from "@morpho-org/blue-sdk";

const config = new MarketParams({
  loanToken: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
  collateralToken: "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0", // wstETH
  oracle: "0x2a01EB9496094dA03c4E364Def50f5aD1280AD72",
  irm: "0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC", // AdaptiveCurveIrm
  lltv: 94_5000000000000000n, // 94.5%
});

config.liquidationIncentiveFactor; // e.g. 1_090000000000000000n (109%).
```

### Instance of a specific market

Leverage the [`Market`](./src/market/Market.ts) class to manipulate a specific market:

```typescript
import { Market, MarketParams } from "@morpho-org/blue-sdk";
import { Time } from "@morpho-org/morpho-ts";

const market = new Market({
  config: new MarketParams({
    loanToken: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
    collateralToken: "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0", // wstETH
    oracle: "0x2a01EB9496094dA03c4E364Def50f5aD1280AD72",
    irm: "0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC", // AdaptiveCurveIrm
    lltv: 94_5000000000000000n, // 94.5%
  }),
  totalSupplyAssets: 1000_000000000000000000n,
  totalBorrowAssets: 920_000000000000000000n,
  totalSupplyShares: 1000_000000000000000000000000n,
  totalBorrowShares: 920_000000000000000000000000n,
  lastUpdate: 1721000000n,
  fee: 0n,
  price: 1_100000000000000000000000000000000000n,
  rateAtTarget: 94850992095n,
});

market.utilization; // e.g. 92_0000000000000000n (92%).
market.liquidity; // e.g. 80_000000000000000000n (in loan assets).
market.apyAtTarget; // e.g. 3_0000000000000000n (3%).

const accruedMarket = market.accrueInterest(Time.timestamp()); // Accrue interest to the latest's timestamp.

accruedMarket.toSupplyAssets(shares); // Convert supply shares to assets.
```

Accrual never throws solely because the requested timestamp is in the past.
`Market.accrueInterest` and position accrual return unchanged copies when the
timestamp is at or before the market's `lastUpdate`, without projecting the IRM
or rewinding state. Rate helpers evaluate earlier timestamps at `lastUpdate`;
requesting an unsupported IRM's rate still throws `UnsupportedMarketIrmError`.

`AccrualVaultV2.accrueInterest` likewise returns an unchanged vault copy and zero
fee shares before the vault's own `lastUpdate`. At `lastUpdate`, it still
realizes losses with zero fee shares. At or after `lastUpdate`, vault accrual
also accrues contributing nested adapters, markets, and positions to the same
timestamp; newer nested markets, zero-share or zero-allocation nested state,
and adapters without `accrueInterest` keep their snapshots. Adapters wrapping a
Vault V2 keep their asset snapshot and accrue only the wrapped vault's capacity
state (`accrualVaultV2`) when it was fetched. The liquidity adapter reuses the accrued registered adapter
instance and is never accrued
independently; an unregistered liquidity adapter keeps its snapshot. Vault V1 has no
vault-wide timestamp: it still reconciles losses and fees using its nested snapshots, including any
that need no interest accrual.

To quote a Vault V1 deposit limit, accrue the vault to the intended timestamp
before calling `maxDeposit`. For example, on an `AccrualVault` snapshot:

```typescript
const limit = vault.accrueInterest(block.timestamp).maxDeposit(1_000_000n);
```

### Instance of the position of a specific user on a specific market

Leverage the [`Position`](./src/position/Position.ts) class to manipulate the position of a user on a given market:

```typescript
import { AccrualPosition, Position } from "@morpho-org/blue-sdk";
import { Time } from "@morpho-org/morpho-ts";

const position = new AccrualPosition(
  new Position({
    user,
    marketId: market.id,
    supplyShares: 0n,
    borrowShares: 20_000000000000000000000000n,
    collateral: 27_000000000000000000n,
  }),
  market
);

position.borrowAssets; // e.g. 20_000000000000000000n (in loan assets).
position.isHealthy; // e.g. true.
position.maxBorrowableAssets; // e.g. 2100_000000000000000000n (in loan assets).

const accruedPosition = position.accrueInterest(Time.timestamp()); // Accrue interest to the latest's timestamp.

accruedPosition.borrowAssets; // e.g. 20_400000000000000000n (in loan assets).
```

### Addresses customization

#### `registerCustomAddresses`

Extends the default address registry and unwrapped token mapping for known or custom chains. Useful for testing or adding support for new networks.

> [!Note]
>
> - Custom addresses should be registered statically, at the root level.
> - Custom addresses can't be removed nor changed.

##### ✅ Use Cases

- Injecting additional or missing contract addresses on known chains.
- Providing a full set of addresses for an unknown (custom) chain.
- Registering mappings of wrapped → unwrapped tokens per chain (e.g., WETH → ETH).

---

##### **Function Signature**

```ts
registerCustomAddresses(options?: {
  addresses?: Record<number, ChainAddresses>; // Can be a subset of ChainAddresses if chain is known
  unwrappedTokens?: Record<number, Record<Address, Address>>;
}): void
```

---

##### **Parameters**

- `addresses` _(optional)_  
  A map of `chainId → ChainAddresses`.
  - For **known chains**, partial overrides are allowed (e.g., add a missing adapter).
  - For **unknown chains**, a complete `ChainAddresses` object with required addresses must be provided.
  - Throws an error if you attempt to override an existing address.
  - Throws `InvalidAddressError` for malformed or mis-checksummed mixed-case addresses.

- `unwrappedTokens` _(optional)_  
  A map of `chainId → { wrapped → unwrapped }`.
  - Throws an error if you attempt to override an existing mapping.
  - Throws `InvalidAddressError` for malformed or mis-checksummed mixed-case addresses.

---

##### **Behavior**

- Merges user-provided addresses and unwrapped tokens into the internal registries.
- Stores every registered address and unwrapped-token key/value in **EIP-55 checksum form**; pass valid EIP-55 or single-case (all-lowercase/all-uppercase) addresses.
- Uses a deep merge with custom logic to **prevent overwriting existing values**.
- Updates internal constants: `addressesRegistry`, `addresses`, and `unwrappedTokensMapping`.
- Applies `Object.freeze()` to ensure immutability.

---

##### **Example**

```ts
registerCustomAddresses({
  addresses: {
    // 20-byte hex placeholders — use real contract addresses.
    8453: { stEth: "0x0000000000000000000000000000000000000001" }, // provide stEth address on base
    31337: {
      blue: "0x0000000000000000000000000000000000000002",
      adaptiveCurveIrm: "0x0000000000000000000000000000000000000003",
      ...
    }, // registers a new local test chain
  },
  unwrappedTokens: {
    31337: {
      "0x0000000000000000000000000000000000000004": "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" // e.g., WETH → ETH
    }
  }
});
```

## Development

Contribute from the monorepo root. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for setup, checks, and package workflow. Report vulnerabilities through [SECURITY.md](../../SECURITY.md).

## License

MIT. See [LICENSE](./LICENSE).
