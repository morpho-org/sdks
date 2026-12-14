# @morpho-org/wdk-protocol-lending-morpho-evm

> [!WARNING]
> `@morpho-org/wdk-protocol-lending-morpho-evm` is deprecated. Its source is planned for removal from the SDKs repository no earlier than **2027-01-11** (at least one month after the npm deprecation notice covers all published versions). Published versions will remain installable from npm.
>
> No drop-in WDK adapter replacement is planned. For direct Morpho integrations, use [`@morpho-org/morpho-sdk`](https://www.npmjs.com/package/@morpho-org/morpho-sdk).

A WDK lending module for Morpho on EVM chains. It keeps the same package shape as the Aave WDK lending module, but delegates Morpho vault and market transaction construction to `@morpho-org/morpho-sdk`.

## About WDK

This module follows Wallet Development Kit lending protocol conventions and accepts WDK-compatible EVM wallet accounts.

## Features

- Deposit into Morpho Vault V2 earn targets.
- Withdraw from Morpho Vaults V2.
- Supply and withdraw collateral in a Morpho Blue market through BlueBundlesV1.
- Borrow and repay from a configured Morpho Blue market through BlueBundlesV1.
- Opt into Vault V2 BluePublicAllocator reallocations for borrow liquidity.
- Expose Morpho SDK approval/signature/authorization requirements.
- Quote costs before sending.
- Works with standard EVM accounts and ERC-4337 smart accounts.

## Installation

```bash
npm install @morpho-org/wdk-protocol-lending-morpho-evm viem
```

`viem` is a peer dependency.

For local development from a checkout of [`morpho-org/sdks`](https://github.com/morpho-org/sdks):

```bash
bun run install:checked
bun run --filter @morpho-org/wdk-protocol-lending-morpho-evm test
```

## Quick Start

```javascript
import MorphoProtocolEvm from '@morpho-org/wdk-protocol-lending-morpho-evm'
import { createPublicClient, createWalletClient, custom, http } from 'viem'
import { mainnet } from 'viem/chains'

// Use any WDK-compatible EVM wallet account and its EIP-1193 provider.
const userAddress = await account.getAddress()
const publicClient = createPublicClient({ chain: mainnet, transport: http() })
const walletClient = createWalletClient({
  account: userAddress,
  chain: mainnet,
  transport: custom(provider)
})
const morpho = new MorphoProtocolEvm(account, {
  presets: {
    earn: 'sky-money-usdt-savings',
    borrow: 'wsteth'
  },
  supportSignature: true
})

// Prepare the deposit once, then reuse the same handle for requirements and submission.
const prepared = await morpho.prepareSupply({
  token: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
  amount: 1000000n
})
// Send approvals and retain any ERC-2612 permit signature for this prepared handle.
let requirementSignature
for (const requirement of await prepared.getRequirements()) {
  if ('sign' in requirement) {
    requirementSignature = await requirement.sign(walletClient, userAddress)
  } else {
    const { hash } = await account.sendTransaction({
      to: requirement.to,
      value: requirement.value,
      data: requirement.data
    })
    await publicClient.waitForTransactionReceipt({ hash })
  }
}

// Submit through the same handle so its captured requirement matches the signature.
await prepared.submit(requirementSignature)
```

## Configuration

```javascript
new MorphoProtocolEvm(account, options)
```

Options:

- `chainId` (number | bigint): required when using explicit Morpho targets; validates reads, requirements, quotes, and sends against provider/target chain mismatches and switches.
- `earnVaultAddress` (string): explicit Morpho vault address.
- `borrowMarketParams` (object): explicit Morpho Blue market params.
- `borrowMarketId` (string): explicit market id; market params are fetched on-chain.
- `presets` (object): `{ earn?: string, borrow?: string }`.
- `slippageTolerance` (bigint): applied to Morpho Vault V2 flows only. BlueBundlesV1 market writes do not expose share-price bounds.
- `supportSignature` (boolean): enable SDK ERC-2612 permit requirements by default; pass `useSimplePermit: false` to `getRequirements` to force direct ERC-20 approvals. Unsupported tokens fall back to direct approvals.
- `supportDeployless` (boolean): enable SDK deployless reads.

Built-in presets already carry their expected chain id. If you use `earnVaultAddress`, `borrowMarketParams`, or `borrowMarketId` directly, pass `chainId` so the adapter checks the provider at the start and terminal boundary of each operation. EOA transactions are signed for that chain and verified before broadcast; ERC-4337 preparation, signing, and broadcast execute atomically through WDK with the signing chain bound to the validated context.

ERC-4337 accounts cache chain-bound UserOperation state. If an account has already cached another chain, create a fresh wallet account and `MorphoProtocolEvm` adapter before continuing.

Prepared vault deposits accept `MorphoExclusiveSupplyOptions` and Blue collateral methods accept `MorphoCollateralSupplyOptions`; both types require exactly one of `amount` or `nativeAmount`. `nativeAmount` is only valid when the configured vault asset or collateral token is the wrapped native token for the chain.

## Methods

| Method                                       | Description                                                                                                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supply(options, config?)`                   | Deposit through VaultBundlesV1 using existing approvals or native funding                                                                                              |
| `quoteSupply(options, config?)`              | Quote a VaultBundlesV1 deposit using existing approvals or native funding                                                                                              |
| `prepareSupply(options)`                     | Prepare one vault deposit handle exposing `getRequirements`, `submit`, and `quote`                                                                                     |
| `withdraw(options, config?)`                 | Withdraw assets from the configured vault; throws `UnresolvedVaultWithdrawRequirementsError` only when the VaultBundlesV1 share allowance is below the required amount |
| `prepareWithdraw(options)`                   | Prepare one vault withdrawal handle exposing `getRequirements`, `submit`, and `quote`                                                                                  |
| `quoteWithdraw(options, config?)`            | Quote vault withdrawal when the VaultBundlesV1 share allowance meets or exceeds the required amount                                                                    |
| `supplyCollateral(options, config?)`         | Supply collateral to the configured market                                                                                                                             |
| `getSupplyCollateralRequirements(options)`   | Return SDK requirements for collateral supply                                                                                                                          |
| `quoteSupplyCollateral(options, config?)`    | Quote collateral supply                                                                                                                                                |
| `borrow(options, config?)`                   | Borrow from the configured market                                                                                                                                      |
| `getBorrowRequirements(options)`             | Return BlueBundlesV1 authorization requirements                                                                                                                        |
| `quoteBorrow(options, config?)`              | Quote borrow                                                                                                                                                           |
| `repay(options, config?)`                    | Repay by assets, or pass `amount: 'max'` to repay current borrow shares                                                                                                |
| `getRepayRequirements(options)`              | Return SDK requirements for repay                                                                                                                                      |
| `quoteRepay(options, config?)`               | Quote repay                                                                                                                                                            |
| `withdrawCollateral(options, config?)`       | Withdraw collateral from the configured market                                                                                                                         |
| `getWithdrawCollateralRequirements(options)` | Return BlueBundlesV1 authorization requirements for collateral withdrawal                                                                                              |
| `quoteWithdrawCollateral(options, config?)`  | Quote collateral withdrawal                                                                                                                                            |
| `getVaultPosition(account?)`                 | Read configured vault position                                                                                                                                         |
| `getMarketPosition(account?)`                | Read configured market position                                                                                                                                        |
| `getAccountData(account?)`                   | Read combined configured vault and market position                                                                                                                     |

## Presets

Earn presets target Ethereum mainnet USDT vaults:

| Preset                     | Vault                       |
| -------------------------- | --------------------------- |
| `sky-money-usdt-savings`   | sky.money USDT Savings V2   |
| `steakhouse-prime-instant` | Steakhouse Prime Instant V2 |

This module only builds Morpho Vault V2 earn flows. `bun run check:vault-v2` verifies that code, docs, and tests do not reintroduce Morpho Vault V1 usage or an earn-flow selector.

Borrow presets target Ethereum mainnet USDT loan markets:

| Preset   | Collateral |
| -------- | ---------- |
| `susds`  | sUSDS      |
| `wsteth` | wstETH     |
| `wbtc`   | WBTC       |
| `xaut`   | XAUt       |

## Vault deposits

Use `prepareSupply` to deposit through VaultBundlesV1. Supply exactly one of `amount` or
`nativeAmount`, resolve requirements on the returned handle, then call its `submit` or `quote`.
The standard WDK `supply` and `quoteSupply` methods use the same VaultBundlesV1 route for
approved ERC-20 assets or native funding; signed deposits use the prepared handle.
ERC-20 approvals and ERC-2612 permits target VaultBundlesV1. See [MIGRATION.md](./MIGRATION.md) for upgrade notes.

## Morpho SDK Requirements

Morpho SDK actions can require approvals, ERC-2612 permit signatures, or Morpho authorization before the final action. This module exposes those requirements through `get*Requirements` methods — and, for vault deposits, through the `prepareSupply` handle's own `getRequirements` — rather than reimplementing allowance or authorization logic.

Unsupported ERC-2612 tokens fall back to direct ERC-20 approvals.

Token funding checks the bundles allowance first on every route. If it already covers the amount,
no token requirement is returned and ERC-2612 support is not probed.

For ERC-4337 accounts you can choose to batch the returned requirement transactions with the final transaction using your account-level flow. For EOA accounts, send requirements before the final operation.

The adapter serializes its own EOA sends per chain and address within one loaded copy of the package, so concurrent `submit()`, `supply()`, `borrow()`, and other adapter writes get consecutive nonces. This does not cover transactions sent outside the adapter, including requirement transactions sent with `account.sendTransaction`, other processes, other wallets for the same key, or another copy of the package loaded in the same process (for example its ESM and CJS builds side by side, or two installed versions); serialize those yourself or wait for each send before starting the next.

Each queued send still reads the account's pending nonce from the RPC after the previous send was broadcast. If the provider is load-balanced or fails over between nodes, the node answering that read may not count the previous transaction yet and returns the same nonce, so the second send can still fail with "replacement transaction underpriced". Point the account at a single RPC node, or one whose pending nonce is consistent across its backends, when you send concurrently.

Requirement entries are one of:

- Approval transaction: send the returned transaction before the final action.
- Morpho authorization transaction: send the returned `setAuthorization` transaction before a borrow or collateral withdrawal that requires BlueBundlesV1 authorization.
- Signature request: call the returned requirement's `sign(client, userAddress)` method, then pass the resulting `requirementSignature` to the corresponding `repay`, `supplyCollateral`, `borrow`, or `withdrawCollateral` call. Prepared vault deposits take theirs on the handle's `submit(requirementSignature)` or `quote(requirementSignature)`.
- Vault-share approval or permit: vault withdrawals route through VaultBundlesV1, so `prepareWithdraw(options).getRequirements()` returns an unlimited share approval or a signable ERC-2612 share permit when `supportSignature` is enabled, only when the current allowance is below the required share amount.
- BlueBundlesV1 calls use a two-hour deadline; signed calls reuse the requirement signature's deadline as long as it is within two hours (plus a 300-second clock-skew allowance) of submission — a longer deadline throws `BlueBundlesV1DeadlineExceedsWindowError`. Unsigned calls default to a two-hour deadline.

For withdrawal quotes, keep the same prepared handle: confirm its approval before `prepared.quote()`,
or pass its signed share permit to `prepared.quote(signedPermit)`. Both `quoteWithdraw()` and unsigned
`prepared.quote()` throw `UnresolvedVaultWithdrawRequirementsError` only when the share allowance is
below the required amount. Any larger leftover allowance also satisfies the requirement. Quoting does not execute approvals
or consume permits. Every prepared-withdrawal method rechecks the provider chain and throws
`ChainIdMismatchError` if the wallet has switched away from the configured vault chain.

The WDK adapter exposes only asset-mode `VaultBundlesV1` withdrawals through `quoteWithdraw()` and
`prepareWithdraw()`. These withdrawals have no on-chain share-price or max-shares bound; with an
unlimited share allowance, a share-price drop before inclusion can burn more shares than quoted.

For these withdrawals, `slippageTolerance` only sizes the minimum share allowance and does not add
an on-chain burn bound. Migration and in-kind redemption are morpho-sdk flows; see the
[v8-to-v9 migration guide](../morpho-sdk/MIGRATION-v8-to-v9.md).

Morpho SDK enforces a builder/executor invariant for bundled actions. For that reason, `onBehalfOf` and vault/collateral withdrawal `to` must equal the connected wallet address in this WDK adapter.

Borrow reallocations use Vault V2 BluePublicAllocator exclusively. Positive WAD-scaled penalties require
an explicit `maxPenalty`; the bound defaults to zero:

```typescript
import type { MorphoBorrowOptions } from '@morpho-org/wdk-protocol-lending-morpho-evm'

const options = {
  token: usdc,
  amount: 1_000_000n,
  maxPenalty: 1_000_000_000_000_000n,
  reallocations: [{
    vault,
    from: { type: 'idle' },
    to: { adapter },
    assets: 1_000_000n,
    penalty: 1_000_000_000_000_000n
  }]
} satisfies MorphoBorrowOptions

const requirements = await morpho.getBorrowRequirements(options)
```

Collateral withdrawal now has the same explicit authorization flow:

```typescript
const requirements = await morpho.getWithdrawCollateralRequirements({
  token: collateralToken,
  amount: 1_000_000n
})
```

See [Migrating to 2.0](./MIGRATION.md) for the complete breaking-change checklist.

## Fork E2E Test

The colocated unit suite runs as part of the workspace's `bun run test` command. The Anvil-fork integration suite under `test/` uses `*.integration.test.ts` names and is gated on `ERPC_SECRET` being set; the corresponding tests are skipped otherwise. To execute the real vault deposit path against a mainnet fork:

```bash
ERPC_SECRET=<key> bun run test --project wdk-protocol-lending-morpho-evm-fork
```

The fork test impersonates a USDT holder, funds the local test wallet, sends SDK requirements, and executes a Morpho Vault V2 deposit against forked mainnet state.
