# JSDoc style guide

This guide is the canonical shape for JSDoc on every exported symbol in this monorepo. It is the operational form of the rule in [`AGENTS.md`](../AGENTS.md) §6 and the AI-legibility commitment in [`MISSION.md`](../MISSION.md) goal #3.

The guide is repo-wide. Every package follows it. Per-package `AGENTS.md` files link here rather than restating the rules.

## What needs JSDoc

Every symbol re-exported from a package's `src/index.ts`:

- Functions and methods (including class methods, getters, static methods).
- Classes.
- Interfaces, type aliases, and discriminated unions.
- Constants.

Symbols that **do not** need JSDoc:

- Anything marked `@internal`.
- Anything not re-exported from `src/index.ts`.
- Test fixtures and helpers under `morpho-test` and `test`.
- Generated outputs (`packages/*/src/api/sdk.ts`, `packages/*/src/api/types.ts`).

## What goes in a JSDoc block, in order

Every line must say something the signature can't ([`AGENTS.md`](../AGENTS.md) §6). TypeScript already shows the names and types, so a summary, `@param` or `@returns` that only rewords them adds tokens without information. Say the unit or scale, the valid range or constraint, the default, the invariant or rounding direction, what it reads on-chain, its side effects, or what `null` means. When nothing is left to say, a required `@param` keeps the shortest accurate phrase: `@param owner - Owner address.` passes, `@param owner - The address of the owner.` doesn't.

| ❌ Restates the signature           | ✅ Says what the signature can't                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `@param marketId - The market id.`  | `@param marketId - Id of a market already created on Morpho Blue.`                       |
| `@param timestamp - The timestamp.` | ``@param timestamp - Unix timestamp in seconds; defaults to the market's `lastUpdate`.`` |
| `@returns The shares.`              | `@returns Supply shares minted, rounded down.`                                           |
| `Gets the vault.` (on `getVault`)   | `Reads the vault's config and total assets in one multicall.`                            |

### 1. First sentence

A complete, imperative sentence ending with a period. Describes what the symbol _is_ or _does_.

- Functions: imperative ("Prepares a borrow transaction…", "Fetches the market state…").
- Classes and types: declarative ("Represents a lending market on Morpho Blue.").
- Constants: declarative ("WAD scale used for fixed-point rates.").

Do not start with "This function…", "Used to…", or sentence fragments.

### 2. What it reads on-chain (entity layer only)

Required on every entity fetcher; forbidden on actions and pure helpers (per [`packages/morpho-sdk/AGENTS.md`](../packages/morpho-sdk/AGENTS.md#architecture): actions never read state, helpers are pure).

> "Reads `Morpho.market(id)` and `Morpho.idToMarketParams(id)` in a single multicall."

### 3. `@param`

One `@param` line per parameter. **No inline types** — TypeScript owns the type information; duplicating it in JSDoc creates drift.

For nested options bags, document every leaf field with dot notation. Do **not** collapse them under a single `@param params - The parameters.`

```ts
/**
 * @param params.vault.chainId - The chain the vault lives on.
 * @param params.vault.address - The VaultV1 contract address.
 * @param params.vault.asset - The vault's underlying ERC-20 asset.
 * @param params.args.amount - Asset amount to deposit, in the asset's smallest unit.
 * @param params.args.maxSharePrice - Maximum accepted vault share price, scaled by RAY.
 * @param params.args.recipient - Unsupported; shares are always minted to the transaction sender.
 * @param params.metadata - Optional analytics metadata attached to the bundle.
 */
```

If a parameter is optional, mark it in the description (`Optional…`) rather than the `@param` tag.

### 4. `@returns`

Describes the **shape** of the return, not just the type name.

For action builders, name `Readonly<Transaction<TAction>>` and call out that the result is `deepFreeze`d:

```ts
/**
 * @returns A deep-frozen `Transaction<VaultV1DepositAction>` with `to`, `value`, `data`, and the
 *   typed `action` discriminator the simulation layer consumes.
 */
```

For entity fetchers, name the entity class and the `null` cases:

```ts
/**
 * @returns The hydrated `Market` entity, or `null` if the market id is unknown to the protocol.
 */
```

### 5. `@throws`

One `@throws` line per **exported error class** the function may surface, in the order they can fire. Use class identity, not message text — error messages can change without notice; classes are public API per [`AGENTS.md`](../AGENTS.md) §3.

Format: `@throws {ErrorClass} when <condition that triggers it>.`

```ts
/**
 * @throws {NegativeInputError} when `amount < 0n`.
 * @throws {NonPositiveInputError} when `maxSharePrice <= 0n`.
 */
```

If the function can re-throw an error from a downstream call (e.g. an entity fetcher's RPC error), document the class. If the downstream class is from `viem` or another external package, document it qualified (`{viem.BaseError}`).

Adding a `@throws` class to an exported function is a minor change. Renaming or
removing one is a breaking change and must follow the §7 deprecation flow.
Throwing a different class for an input that already failed is also a minor
change.

### 6. `@example`

Exactly one `@example` block per exported function or method. The block contains **runnable** code: imports, client setup, the call, and the expected return shape.

Rules for examples:

- Use named protocol constants and fixture addresses; never embed `0x…` placeholders.
- Use placeholder transports (`http()` with no URL) — never a real RPC URL or API key.
- Never include any private key, even an obviously-throwaway one.
- Show the return type inline so a reader can verify the call without running it.
- In `morpho-ts` and `blue-sdk`, every `@example` has a fenced block, and every example that uses no `client` runs in `bun run test` (`scripts/jsdoc-examples/`). A value comment after a statement, on the same line or the next one, is checked against the logged argument (`console.log(x); // value`), the expression (`x; // value`) or the declared name (`const x = f(); // value`); so is a comment line `// x === value` (several comparisons separated by `;`). Only top-level code is checked: a value comment inside a block, loop, `try` or function fails the run. Any other comment that starts with a value or holds `===` fails the run. So does a `label: value` comment on the line after a `console.log`, and an output comment on a log of several values or a spread: log one explicit expression per line, such as `console.log(x)`. A `// x satisfies T` comment, on its own line or after a statement, is skipped by this run and by the typecheck below, so it is only a hint for readers; write `x satisfies T;` as code when the example should fail lint if the documented type changes. A top-level `throw` only constructs the error.
- Every fenced `@example` block in `packages/*/src` (tests excluded) is typechecked as its own module in `bun run lint` (`scripts/jsdoc-examples/typecheck.ts`), including examples that need a `client` and every block of an `@example` with several, so each block declares what it uses: imports, the client, and its inputs. A block that imports a module augmentation (an `/augment` path), declares one, or has a `/// <reference>` line is checked in its own program, so a block relying on an augmentation or referenced types must bring it in itself. A published `@example` with no ` ```ts ` fence, or with an empty one, fails lint, and so does a fence anywhere in a published JSDoc comment that is indented or inside a block quote or list item: start every fence at the beginning of the line. A `@ts-nocheck`, `@ts-ignore` or `@ts-expect-error` directive in an example fails lint too, since it would silence the check. Examples on `@internal` symbols are skipped: no entry point exports them and the published docs leave them out.
- Keep the snippet short — one call per example. If multiple call shapes exist, prefer multiple examples on different methods over a kitchen-sink example.

````ts
/**
 * @example
 * ```ts
 * import { vaults } from "@morpho-org/morpho-test";
 * import { createPublicClient, http, zeroAddress } from "viem";
 * import { mainnet } from "viem/chains";
 * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
 *
 * const client = createPublicClient({ chain: mainnet, transport: http() })
 *   .extend(morphoViemExtension());
 *
 * const vault = client.morpho.vaultV1(vaults[mainnet.id].steakUsdc.address, mainnet.id);
 * const vaultData = await vault.getData();
 * const { buildTx } = vault.deposit({
 *   userAddress: zeroAddress,
 *   amount: 1_000_000n,
 *   vaultData,
 * });
 * const tx = buildTx();
 * // tx satisfies Readonly<Transaction<VaultV1DepositAction>>
 * ```
 */
````

---

## Class, type, and constant JSDoc

Classes, interfaces, and type aliases need a short description. Class fields, getters, and methods each get their own JSDoc block.

```ts
/**
 * Represents a lending market on Morpho Blue.
 */
export class Market {
  /** Loan token, collateral token, oracle, IRM and LLTV; their hash is the market id. */
  public readonly params: MarketParams;

  /** Loan assets supplied in total, in loan-token base units, as of `lastUpdate`. */
  public totalSupplyAssets: bigint;
}
```

For exported constants, a one-line description suffices unless the value encodes protocol semantics (LLTV buffers, slippage caps, well-known addresses), in which case explain the units and the source.

```ts
/** Maximum slippage tolerance accepted on bundled paths, scaled by WAD. */
export const MAX_SLIPPAGE_TOLERANCE = 100_000_000_000_000_000n; // 10%
```

---

## Side-by-side: bad vs good

### ❌ Bad

```ts
/**
 * Borrow.
 * @param {Object} params - The borrow parameters.
 * @returns {any} The transaction.
 */
export const vaultV1Deposit = (params: VaultV1DepositParams) => { … };
```

What's wrong:

- Sentence fragment, not imperative.
- Inline types duplicate TypeScript.
- `@param` collapses the nested options bag into a single line.
- `@returns` uses `any` and says nothing about the shape.
- Missing `@throws` and `@example` entirely.

### ✅ Good

````ts
/**
 * Encodes a Vault V1 deposit through the registered VaultBundlesV1 contract.
 *
 * @param params.vault.chainId - Chain containing the vault and its registered VaultBundlesV1 contract.
 * @param params.vault.address - Vault V1 contract receiving the net deposit.
 * @param params.vault.asset - Underlying ERC-20 asset; must be the chain's wNative for native funding.
 * @param params.args.amount - Positive gross ERC-20 amount in asset base units, exclusive with `nativeAmount`.
 * @param params.args.nativeAmount - Positive gross native amount in wei, exclusive with `amount` and
 *   `requirementSignature`; sent as `tx.value` and wrapped by VaultBundlesV1.
 * @param params.args.maxSharePrice - Positive maximum asset base units per share base unit, scaled
 *   by RAY (1e27). Compute it for the net deposit after referral fees to bound slippage.
 * @param params.args.userAddress - Permit owner and transaction sender; VaultBundlesV1 mints shares to this account.
 * @param params.args.recipient - Unsupported; shares are always minted to the transaction sender.
 * @param params.args.requirementSignature - Optional ERC-2612 or Permit2 SignatureTransfer signature
 *   for the gross amount, vault asset, `userAddress`, and VaultBundlesV1 spender.
 * @param params.args.referralFeePct - Optional WAD-scaled fee in [0, 1e18), defaulting to zero.
 *   The fee is rounded down and deducted from gross assets before depositing.
 * @param params.args.referralFeeRecipient - Optional fee recipient; a nonzero address is required
 *   when `referralFeePct > 0n`.
 * @param params.args.deadline - Positive uint256 Unix timestamp in seconds after which execution
 *   reverts. The caller must supply it; the builder chooses no default.
 * @param params.metadata - Optional analytics metadata appended to the transaction calldata.
 * @param params.metadata.origin - Hex origin identifier of at most four bytes, with an optional `0x` prefix.
 * @param params.metadata.timestamp - Optional flag to append the current timestamp; defaults to false.
 * @returns A deep-frozen `Transaction<VaultV1DepositAction>` targeting VaultBundlesV1, with
 *   `to`, `value`, `data`, and gross/fee/net deposit action metadata.
 * @throws {MixedBundlesFundingError} when ERC-20 and native funding are both supplied.
 * @throws {NegativeInputError} when the selected funding amount or `referralFeePct` is negative.
 * @throws {NonPositiveInputError} when funding, `maxSharePrice`, or `deadline` is not positive.
 * @throws {ChainWNativeMissingError} when native funding is requested on a chain without wNative.
 * @throws {NativeAmountOnNonWNativeVaultError} when native funding targets a non-wNative vault.
 * @throws {ReferralFeePctExceededError} when `referralFeePct` is at least WAD; it extends
 *   {@link InputExceedsMaxError}, so either class catches it.
 * @throws {ReferralFeeRecipientMissingError} when a positive `referralFeePct` has no recipient.
 * @throws {UnexpectedRequirementSignatureError} when native funding carries a token permit.
 * @throws {InputExceedsMaxError} when funding, `maxSharePrice`, or `deadline` exceeds uint256.
 * @throws {DepositOwnerMismatchError} when the signed owner differs from `userAddress`.
 * @throws {DepositAssetMismatchError} when the signed asset differs from the vault asset.
 * @throws {DepositAmountMismatchError} when the signed amount differs from the gross funding amount.
 * @throws {DepositSpenderMismatchError} when the signed spender is not VaultBundlesV1.
 * @throws {BundlesRequirementSignatureMismatchError} when the signature deadline, nonce, or encoding is invalid.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when VaultBundlesV1 is not registered on the target chain.
 * @example
 * ```ts
 * import { vaults } from "@morpho-org/morpho-test";
 * import { vaultV1Deposit } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * export function buildSteakUsdcDeposit(
 *   userAddress: Address,
 *   maxSharePrice: bigint,
 *   deadline: bigint,
 * ) {
 *   const vault = vaults[mainnet.id].steakUsdc;
 *   const tx = vaultV1Deposit({
 *     vault: { chainId: mainnet.id, address: vault.address, asset: vault.asset },
 *     args: { amount: 1_000_000n, maxSharePrice, userAddress, deadline },
 *   });
 *   // tx satisfies Readonly<Transaction<VaultV1DepositAction>>
 *   return tx;
 * }
 * ```
 */
export const vaultV1Deposit = (params: VaultV1DepositParams) => { … };
````

The two cited reference exemplars in this repo are:

- `packages/morpho-sdk/src/actions/vaultV1/deposit.ts` — `vaultV1Deposit` (action builder with a nested options bag and native branch).
- `packages/morpho-sdk/src/actions/vaultV1/withdraw.ts` — `vaultV1Withdraw` (small direct-call action builder).

Copy from those files when in doubt.

---

## Operational rules

- **One concern per PR** ([`AGENTS.md`](../AGENTS.md) §8): JSDoc backfill PRs do not mix in feature work or refactors.
- **Changesets follow semver relevance** per [`AGENTS.md`](../AGENTS.md) §7. JSDoc-only changes to published package source may ship a patch changeset when maintainers want them visible in package release notes. Repo-meta-only PRs (ADR, style guide, root tooling) and tests-only changes do not need a changeset unless they accompany a behavior-affecting published package source change.
- **Coverage is observable**: run `bun run jsdoc:coverage` to print the per-package burndown table. Backfill PRs paste the new table into their PR description so reviewers see progress without reading the diff.
- **`@param` names are checked automatically**: `bun run lint:jsdoc-params` (part of `bun run lint`) fails when a `@param` tag names a parameter the function doesn't have. It resolves callable types declared once at the file's top level. A constant or property whose declared type it can't read as callable is skipped, so reviewers still check its tags: an imported alias, an alias declared inside a namespace or function, a name with another binding in the file (a second declaration, an import or a type parameter), an interface that extends another type, or an intersection. Reviewers and the burndown signal hold the line on the other rules.
