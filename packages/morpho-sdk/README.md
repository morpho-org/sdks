# @morpho-org/morpho-sdk

[![npm version](https://img.shields.io/npm/v/@morpho-org/morpho-sdk.svg)](https://www.npmjs.com/package/@morpho-org/morpho-sdk)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![CI](https://github.com/morpho-org/morpho-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/morpho-org/morpho-sdk/actions/workflows/ci.yml)

> 📖 **Full documentation → [docs.morpho.org/developers/sdks/morpho-sdk](https://docs.morpho.org/developers/sdks/morpho-sdk/)**

Build transactions for Morpho's **Midnight** fixed-rate markets, **Blue** markets, **VaultV2**, and **VaultV1** (MetaMorpho) on chains with the required protocol and periphery deployments. Custom deployments can be added with `registerCustomAddresses` from `@morpho-org/morpho-sdk/addresses`.

## Installation

```bash
npm install @morpho-org/morpho-sdk
```

Read [Dead-share validators](./DEAD-SHARE-PROTECTION.md) for the exported checks. Builders do not
enforce the dead-deposit rule; integrators should validate their snapshot before building.
Snapshot-free Blue `supply` remains deprecated.

Upgrading? Read the [v9 → v10 migration guide](./MIGRATION-v9-to-v10.md). Older guides:
[v8 → v9](./MIGRATION-v8-to-v9.md), [v7 → v8](./MIGRATION-v7-to-v8.md),
[v6 → v7](./MIGRATION-v6-to-v7.md), [v5 → v6](./MIGRATION-v5-to-v6.md).

## Routing counter

A release has two numbers. Its version follows SemVer and describes the TypeScript API. Its routing
counter is an integer that describes where transactions go: it rises by one each time a change to
the package alters, for an action that already existed,

- the contract a call targets or a signature is for, and for a contract you pass in, such as a
  token or a vault, which input it is,
- the function a call makes,
- the calls and signatures the action asks for, or their order, or
- the address of one of those contracts on a chain.

It also rises when a change removes an existing action, or the address of one of those contracts
on a chain. A release that carries several such changes raises it by as many. Amounts, limits,
deadlines and other argument values don't change it. Neither does a new action, a new chain, or a
major version. It never goes down.

When the counters of two versions differ, the changelog entries that start with `Routing` between
them say what changed:

```text
Routing 6 → 7: `blue.borrow` changes bundle.
```

The counter can rise without a call moving, when an input that names a contract is renamed. The
entry then says so.

Read the counter of a published version without installing it. A version published before the
counter prints nothing.

```bash
npm view @morpho-org/morpho-sdk@<version> routing
```

Or read it from code, next to the version:

```ts
import { routing, version } from "@morpho-org/morpho-sdk";

console.log(`morpho-sdk ${version}, routing ${routing}`);
```

### What an equal counter tells you

An equal counter means that no routing change was found between two versions, in the examples the
package stores for each action. It isn't proof that there is none:

- **Dependencies.** The counter describes a release installed with the `@morpho-org` dependency
  versions it was built with, the lowest its manifest accepts. Contract addresses come from
  `@morpho-org/morpho-ts`, which the manifest accepts in a caret range, so the same `morpho-sdk`
  version can resolve a newer `morpho-ts` in which a contract moved, and its counter stays the
  same. When you compare two installs, also compare the versions of `morpho-ts` and the other
  `@morpho-org` packages each resolves (`npm ls @morpho-org/morpho-ts`). An address you set with
  `registerCustomAddresses` is outside the counter.
- **Release channel.** Compare versions of one channel: stable with stable, `next` prereleases
  with each other. Each channel counts its own changes, so a stable version and a prerelease can
  carry the same counter for different routes.
- **Coverage.** The counter is raised in the pull request that changes a route. A check on every
  pull request compares stored examples of every action, built through the entity methods and
  through TransactionPlan where the action has them, with the base branch, and fails when one
  changed or disappeared and the counter didn't rise. It can't see what a called contract does
  inside, the addresses passed as arguments, which token of a list a call targets, or a route
  that only other inputs take, such as native funding of a vault deposit. It also can't tell a
  removed action from a renamed one when the same pull request adds an action with the same
  calls: it then reports the pair and leaves it to review. For those, the raise depends on the
  author and on review.

## Actions

Each entity exposes a set of actions. Midnight takes and makes call MidnightBundlesV2, Blue writes
call BlueBundlesV1, common vault writes call VaultBundlesV1, and the remaining rows identify their
destination.

| Entity                   | Actions                                                                                                                                             | Route                                                                                                                                                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Midnight**             | `takeLend`, `takeBorrow`, `supplyCollateralTakeBorrow`, `takeRepayWithdrawCollateral`, `repayWithdrawCollateral`, `takeWithdraw`                    | MidnightBundlesV2 (every chain with a registered `midnightBundlesV2`)                                                                                                                                                                      |
|                          | `supplyCollateral`                                                                                                                                  | Midnight Core; ERC-20 only, no wrapping                                                                                                                                                                                                    |
|                          | `supplyCollateralWithNative`                                                                                                                        | MidnightBundlesV2 `midnightBundlesV2CancelAndMake`; wraps a positive `nativeAmount` into registered wNative (unavailable on chains without one, such as Alpen), requires a `deadline`, and uses bundle approval and Midnight authorization |
|                          | `withdrawCollateral`, `redeem`                                                                                                                      | Direct Midnight call                                                                                                                                                                                                                       |
|                          | `supplyCollateralBatch`, `withdrawCollateralBatch`                                                                                                  | Midnight multicall                                                                                                                                                                                                                         |
|                          | `cancelOffers`                                                                                                                                      | Direct call for one group (`setConsumed`), Midnight multicall for several; every Midnight chain                                                                                                                                            |
|                          | `makeLend`, `makeBorrow`, `makeWithdraw`, `makeRepay`, `supplyCollateralMakeBorrow`, `supplyBlueMakeLend`                                           | MidnightBundlesV2 (every chain with a registered `midnightBundlesV2`)                                                                                                                                                                      |
| **Blue**                 | `supply`, `withdraw`, `supplyCollateral`, `borrow`, `supplyCollateralBorrow`, `repay`, `withdrawCollateral`, `repayWithdrawCollateral`, `refinance` | BlueBundlesV1                                                                                                                                                                                                                              |
|                          | `withdrawBuyCallback`                                                                                                                               | Morpho Blue (direct `withdraw` for a BlueBuyCallback's owner)                                                                                                                                                                              |
|                          | `lever`                                                                                                                                             | ZeroExLeverageBundlesV1 (borrow and buy collateral through a 0x swap)                                                                                                                                                                      |
|                          | `delever`                                                                                                                                           | ZeroExLeverageBundlesV1 (pay back with collateral through a 0x swap)                                                                                                                                                                       |
|                          | `close`                                                                                                                                             | ZeroExLeverageBundlesV1 (repay the whole debt with collateral through a 0x swap)                                                                                                                                                           |
| **VaultV2**              | `deposit`, `withdraw`, `redeem`                                                                                                                     | VaultBundlesV1                                                                                                                                                                                                                             |
|                          | `forceWithdraw`                                                                                                                                     | VaultExitBundlesV1                                                                                                                                                                                                                         |
|                          | `forceRedeem` (deprecated; use `forceWithdraw`)                                                                                                     | Vault multicall                                                                                                                                                                                                                            |
|                          | `inKindRedeem`                                                                                                                                      | VaultExitBundlesV1                                                                                                                                                                                                                         |
| **VaultV1** (MetaMorpho) | `deposit`, `withdraw`, `redeem`, `migrateToV2`                                                                                                      | VaultBundlesV1                                                                                                                                                                                                                             |
|                          | `inKindRedeem`                                                                                                                                      | VaultExitBundlesV1                                                                                                                                                                                                                         |

`makeBorrow` publishes without collateral; `supplyCollateralMakeBorrow` requires collateral and
supplies it in the same transaction.

`makeWithdraw` publishes reduce-only sell offers for lend limit exits. `makeRepay` publishes
reduce-only buy offers for borrow limit exits; its `loanAssets` input only sets the
minimum Midnight allowance that `getRequirements()` checks (the approval it returns is
unlimited), while the signed offer caps bound fills.
Both preserve the supplied offer tree and use `midnightCancelAndMake`; neither executes a fill
or withdraws collateral during publication. Send their approval/authorization requirements first,
then call `buildTx()` without a separate root signature.

`VaultExitBundlesV1`, `VaultBundlesV1`, and `BlueBundlesV1` are registered on Ethereum, Base,
Arbitrum, Optimism, Polygon, World Chain, Unichain, HyperEVM, Katana, Monad, Stable, Tempo,
Robinhood Chain, Arc, X Layer, and Alpen. Alpen has no registered Vault V1 factory, wrapped-native
token, or Permit2; native-token funding is not enabled there. Custom deployments can still be
configured with `registerCustomAddresses`.

### Sizing a Delever

`delever` takes a 0x quote in either mode. Fetch it with kind `delever` and the collateral to sell as `amount` (exact
input), or with kind `deleverExactOutput` and the debt to repay as `amount` (exact output). Both build the same
bundle call and the same worst fill: all of `maxCollateralToSell` sold, only `minRepayAssets` repaid. With exact
output, `minRepayAssets` is the quote's `buyAmount`, the least the Delever repays (any swap output above it repays
more debt), and `maxCollateralToSell` its `maxSellAmount`, the signed cap on the collateral sold. The Settler pulls
all of `maxSellAmount` and refunds the input it did not use; the bundle resupplies that unsold collateral to the
position when the refund comes back to the bundle, as it does on the recorded route. The SDK refuses direct Settler
transfers of either swap token to third parties other than the validated fees (INV-14). A pool-call recipient
is not checked, so do not promise users the resupply for every quote. `action.args.swapMode` records which mode
the Delever was built from.

The signed `maxLtv` is the worst fill's LTV divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (1%), at most the
position's LTV with its debt accrued to the deadline divided by `1 − DEFAULT_EXECUTION_CAP_BUFFER` (0.25%), and at
most `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN`, 1 wei below the LLTV: a Delever never signs a `maxLtv` at or above
the liquidation LTV. That last bound never refuses a Delever, so a position close to the LLTV or past it still
builds when its worst fill lowers its LTV and leaves it healthy. Near the LLTV the signed limit leaves little or no
room for an oracle drop before inclusion, and Blue's health check would refuse that drop anyway. The bundle's check
rounds as Blue's does, so the bound adds no margin over Blue's health check: at an identical oracle price in both checks, only a Delever
whose final LTV, rounded up, is exactly the LLTV, which Blue accepts, reverts in the bundle with `LtvExceeded`. If
the price the bundle reads at the end is lower than the one Blue read at the withdrawal, the bundle also refuses a
final LTV at or above the LLTV at that last read. It does not protect the position from a price drop after
execution or from a lagging oracle.

### Integrator fee on a leverage swap

ZeroExLeverageBundlesV1 has no fee argument: an integrator charges through 0x, inside the swap. Pass the same
`swapFeePct` (WAD-scaled, a whole number of parts per million, at most `LEVERAGE_MAX_SWAP_FEE_PCT`, 10%) and
`swapFeeRecipient` to `fetchZeroExQuote` and to `lever`, `delever` or `close`. One recipient, and no choice of token:
the fee is always paid in the token the swap sells. The recipient cannot be the leverage bundle or the Settler:
a transfer to either reads as a refund, so such a fee is refused with `ZeroExSwapFeeRecipientMissingError`.

| Flow                    | Fee token  | `swapInput`                                         |
| ----------------------- | ---------- | --------------------------------------------------- |
| `lever`                 | loan token | `maxSwapIn` (the quote's `maxSellAmount`)           |
| `delever`, exact input  | collateral | `maxCollateralToSell` (the quote's `sellAmount`)    |
| `delever`, exact output | collateral | `maxCollateralToSell` (the quote's `maxSellAmount`) |
| `close`                 | collateral | `maxCollateralIn` (the quote's `maxSellAmount`)     |

`fetchZeroExQuote` also returns the fees 0x reports, as `quote.fees`, for display before the action is built:
`integratorFee`, `zeroExFee` and `gasFee`, each `{ amount, token, type }` or `null`. The SDK checks `integratorFee`
against the requested fee (the floor below, or one unit above it, as 0x rounds) and shows the other two as 0x
reports them; on allowance-holder quotes 0x documents `gasFee` only for exact input, and returns it as `null`.
The calldata check uses the declared integrator fee and the reported `zeroExFee` as separate terms.

0x's own fee, when the API key is charged one, is paid by one top-level `BASIC` transfer of the sell or the buy
token, on any leverage swap. The SDK accepts one such transfer, at a rate of at most 10%, when
`quote.fees.zeroExFee` reports it. It does not check who receives it: 0x publishes no record of the account it
pays, and the rate and the signed bounds limit what the transfer takes whoever receives it.

- In the sell token, the transfer follows the full-input `TRANSFER_FROM` or the validated integrator fee, and the
  reported amount must be `floor(swapInput × ppm / 1,000,000)` within one base unit.
- In the buy token, the transfer sits just before output settlement, and the reported amount must be the calldata
  rate of `buyAmount` plus the fee within 1% plus one base unit. 0x estimates that amount offchain from an output the quote does not
  carry, so it cannot be matched to the unit; in recorded quotes the two differ by up to 0.04%.

The 10% is a hard cap only. What binds the rate is the amount check: the calldata cannot charge more than the
reported fee implies, within one unit in the sell token and 1% plus one unit in the buy token. On a fee of a few base units that one
unit is more than 1% of it; the overpayment is still at most one base unit.

`fees.zeroExFee.amount` is an estimate for display, not the payout: Settler pays the calldata rate of its balance
when the transfer runs. On an exact-output swap that balance is the whole output before the excess is swapped
back, so 0x usually receives more than the reported amount (up to 0.9% more when the Ethereum recordings were
replayed on a fork). The signed bounds do not move: `minBuyAmount` and `buyAmount` are what the bundle receives
after 0x's fee and `maxSellAmount` includes it, Settler checks its output after paying it, and the bundle checks
what it receives. A reported fee that no such transfer pays is refused with `ZeroExQuoteUnpaidZeroExFeeError`.

The fee is `floor(swapInput × swapFeePct / WAD)`, reported before signing as `action.args.swapFee`
(`recipient`, `token`, `assets`, `pct`). That amount is the most the fee takes from the swap input. Settler pays
its share of the balance it holds minus one unit, so the recipient receives exactly `assets` when the Settler
already holds its usual one unit of the token (as on the recorded routes), one unit less at most when it holds
none, and more only out of tokens someone else left in the Settler. The Settler pulls the whole `swapInput` from the bundle and pays the fee
from it first, so the fee is part of the amount the transaction already caps, never on top. The builder signs the
bounds of the quote that includes the fee and adds nothing to them: `minCollateralToBuy`, `minRepayAssets`,
`minLoanOut`, the swap input cap and the signed `maxLtv` come from that quote's amounts exactly as they would
without a fee, and the worst fill they describe already includes it. Those amounts are not the ones of a quote
requested without a fee: on an exact-output quote 0x raises `maxSellAmount` when a fee is requested (see below), and on an exact-input
Delever the sell amount is unchanged and 0x lowers `minBuyAmount`, the repayment floor. When a fee is declared,
the second top-level Settler action must pay it as specified and no other `BASIC` or `BASIC_PUSH` transfer of either
swap token may pay that recipient. Other direct `BASIC` or `BASIC_PUSH` transfers of either swap token to third
parties are refused unless they match the 0x fee exception. Recipients encoded inside pool calls are not checked
(see INV-14 in `SECURITY.md`).

What the fee costs, as measured on an Ethereum fork against quotes fetched seconds apart with and without a fee
(WETH/USDC market, 0.5% slippage):

- In the recorded fill the user's extra cost was the fee. Lever at 1%: the recipient received 14,873,285 units of
  USDC, exactly `floor(maxSwapIn × 1%)`, the same collateral was bought, and the debt ended 14,867,220 higher than
  without a fee. That is a measurement, not a guarantee: the builder never compares the quote with a no-fee one.
  Separately, the fee-bearing quote's signed cap was 29,319,933 units above the no-fee quote's. That is the increase
  in the signed cap, not a limit on the extra debt: each fill borrows up to its own cap, and how far below it
  depends on the swap. Show users the fee together with the signed bounds of the fee-bearing quote.
- On an exact-output quote the fee is a share of the signed cap, not of what the swap ends up spending. With a fee,
  0x raises `maxSellAmount` by about `(1 + f) / (1 − f)` and the cap keeps its slippage headroom, so against the
  amount actually spent the fee is slightly above the rate: 1.015% of the Lever's spend at 1%, 10.95% at 10%. Show
  users `swapFee.assets`, not the rate applied to an estimate. An exact-input Delever has no headroom: its fee is
  exactly the rate on the collateral sold.
- A Lever refuses a quote whose worst price is more than 15% above the oracle price, and the fee raises that worst
  price by about `(1 + f) / (1 − f)`. A 10% fee is refused on that market (`LeverageOraclePriceDeviationError`);
  for a swap at the oracle price with 0.5% slippage, that ratio puts the highest fee a Lever accepts near 6.5%
  (derived from the ratio, not measured).

Compared with the BlueBundlesV1 referral fee, which is `floor((borrowAssets − penaltyAssets) × pct / WAD)` in the
loan token on a borrow (the borrow net of reallocation penalties) and `repayAssets × pct / (WAD − pct)` on a repay:

- A Lever funded only by the borrow (`loanAssets` zero) has `maxSwapIn` equal to `maxBorrowAssets − penaltyAssets`,
  so the swap fee is the BlueBundlesV1 borrow fee at the same rate on a borrow of `maxBorrowAssets`, with the same
  rounding, with or without a reallocation penalty. The Lever borrows less than that cap when the swap refunds
  unused input; the fee stays on the cap.
- A Lever that also swaps `loanAssets` from the wallet pays the fee on them too: `floor(maxSwapIn × pct / WAD)`,
  where `maxSwapIn` is `maxBorrowAssets + loanAssets − penaltyAssets` (a reallocation penalty is paid before the
  swap). That is about `pct × loanAssets` more than a BlueBundlesV1 fee on the borrow. The rate
  closest to that fee at a rate `p` is `pct = p × (maxBorrowAssets − penaltyAssets) / maxSwapIn`, rounded down to a
  part per million. It is approximate: only whole parts per million are accepted and the fee rounds down, so it
  never charges more than BlueBundlesV1 would and can charge less, by under one part per million of `maxSwapIn`
  plus one unit (about 1,487 units on the recorded Lever). It is also a check on the final quote, not a one-step recipe: `maxSwapIn` comes from the quote, and
  the quote depends on the rate requested (0x raises `maxSellAmount` with the fee), so a rate worked out from a
  no-fee or earlier quote gives a slightly different fee. Compare `args.swapFee.assets` on the built action with the
  amount you target before signing.
- A Delever or a Close pays in collateral, where BlueBundlesV1 charges its repay fee in the loan token. The swap
  sells `swapInput − fee`, so at the swap's price the fee is worth `pct / (1 − pct)` of the loan token the swap
  buys: the repay-fee formula, in another token. On an exact-input Delever that is exact. On an exact-output
  Delever and on a Close the base is the cap, so it also covers the slippage headroom and, on a Close, the
  interest buffer added to the debt (`pct / (1 − pct) × buffer` at the swap's price).

### Verifying 0x response signatures

0x signs its API responses on request ([RFC 9421](https://www.rfc-editor.org/rfc/rfc9421), Ed25519): a valid signature
proves that the quote comes from 0x and answers the exact request that was sent.
`fetchZeroExQuote` verifies every quote by default: it sends `Accept-Signature` and verifies a 2xx response on the
bytes it received, against the URL it requested, before parsing anything, with the keys the SDK ships in
`ZERO_EX_SIGNING_KEYS`. A response that fails a check is refused with a `ZeroExResponseSignatureError` and nothing of
it is returned.

```ts
import { fetchZeroExQuote } from "@morpho-org/morpho-sdk";

declare const request: Omit<
  Parameters<typeof fetchZeroExQuote>[0],
  "trustedSigningKeys" | "unsafeSkipSignatureVerification"
>;
const quote = await fetchZeroExQuote(request);
quote.signedResponse; // the request URL, status, signature headers and body bytes that were verified
```

> [!CAUTION]
> `unsafeSkipSignatureVerification: true` explicitly accepts unverified quotes when no keys are supplied. No signature is
> requested or checked, so nothing proves that the quote comes from 0x or answers your request, and anyone on the
> path to 0x can substitute it. `validateZeroExQuote` still checks the calldata, but not where it comes from. Use it
> only where the path to 0x is trusted or the quote is not acted on, such as replaying unsigned fixtures in tests.

**Key rotation.** 0x rotates its signing keys rarely: it publishes the next key beside the current one before a
rotation, and removes a retired key. A signature names its key id (`keyid`), and the key is selected by that id:

1. When 0x publishes a new key, an SDK patch release adds it to `ZERO_EX_SIGNING_KEYS` next to the current one.
   Responses signed by either key verify, so upgrade before 0x switches to the new key.
2. If 0x switches before you can upgrade, pass the set yourself. `trustedSigningKeys` replaces the shipped keys rather
   than extending it, so spread them in:

   ```ts
   import { ZERO_EX_SIGNING_KEYS, type ZeroExTrustedSigningKeys } from "@morpho-org/morpho-sdk";

   // The key 0x announced, from https://docs.0x.org/docs/developer-resources/response-signatures#public-keys
   declare const nextKeyId: string;
   declare const nextKey: `0x${string}`;
   const trustedSigningKeys: ZeroExTrustedSigningKeys = { ...ZERO_EX_SIGNING_KEYS, [nextKeyId]: nextKey };
   ```

3. When 0x removes the old key from its page, a later release removes it from `ZERO_EX_SIGNING_KEYS`. A response signed
   with a key id that is not trusted is refused with `ZeroExResponseSignatureUnknownKeyError`, whose `keyId` names the
   key to add.

Load your own keys from where you keep configuration, not from the 0x API host: a key fetched over the connection the
signature is meant to distrust proves nothing. 0x documents no key discovery endpoint.

The checks are the ones 0x documents: a trusted key id and the `ed25519` algorithm, a `created` time within 60
seconds of the clock, coverage of the status, the body digest and the request's method, host, path and query, a body
that hashes to `Content-Digest`, and a valid signature. Each failure has its own error class under
`ZeroExResponseSignatureError`, itself a `ZeroExQuoteError`.

0x signs the full request URL, including `excludedSources`. SDK versions with different exclusion lists
rebuild different URLs, so signature verification fails across those versions. Upgrade quoting and replaying
services together, or have the receiving service fetch a fresh quote and rebuild the action during rollout.

A service that receives a quote from another one must not trust the quote that travels beside the proof: the proof
only shows that `signedResponse.body` is what 0x answered for `signedResponse.url`. Replay it through
`fetchZeroExQuote` with the action's own parameters and a `fetch` that returns the recorded response. The SDK then
rebuilds the URL from those parameters, verifies the signature against it, and parses the quote from the verified
bytes, with no network call:

```ts
import { fetchZeroExQuote, ZERO_EX_SIGNING_KEYS, type ZeroExSignedResponse } from "@morpho-org/morpho-sdk";
import { hexToBytes } from "viem";

declare const proof: ZeroExSignedResponse; // received from the other service
// The parameters of the action this service is asked to act on, never ones read from the proof.
declare const action: Omit<Parameters<typeof fetchZeroExQuote>[0], "apiKey" | "trustedSigningKeys" | "unsafeSkipSignatureVerification" | "fetch">;

const quote = await fetchZeroExQuote({
  ...action,
  apiKey: "", // nothing is sent
  // Set after the spread, so fields slipped into the received data cannot change the signature policy.
  trustedSigningKeys: ZERO_EX_SIGNING_KEYS, // or this service's own key set
  unsafeSkipSignatureVerification: false,
  fetch: async () =>
    new Response(Uint8Array.from(hexToBytes(proof.body)), { status: proof.status, headers: proof.headers }),
});
// Use this quote, not the one that was forwarded.
```

`verifyZeroExResponseSignature` runs the same signature checks without fetching. Pass it the proof's `url`,
`status`, `headers` and `body` by name. Supply your own `trustedSigningKeys` and set `now` to
`Math.floor(Date.now() / 1000)` on the receiving service. A forwarded clock could let a stale response pass.
The standalone verifier leaves two checks to the
receiver: that `proof.url` is the request its action needs, and that the quote it acts on is parsed from
`proof.body`. Either path must run within 60 seconds of the signature's `created` time, on a
synchronized clock: after that the same proof is refused with `ZeroExResponseSignatureStaleError`.

A signature proves origin and request binding, nothing about the quote's content: `validateZeroExQuote` still checks
the calldata. A non-2xx response is reported as `ZeroExQuoteRequestError` without verification, because 0x does not
sign what its gateway rejects (an invalid API key, a rate limit).

If you supply a custom `fetch`, preserve the exact body bytes, `Signature`, `Signature-Input`, and every response
header named in `Signature-Input`, currently including `Content-Digest` and `Content-Type`.

### Leverage refusals and fallbacks

`lever`, `delever` and `close` refuse before building when a check fails. Check each specific error before
its base class, in the order of this table.

| Refusal                                                                                                                                                                                                                                                             | What to do                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ExpiredLeverageDeadlineError` (an `ExpiredDeadlineError`)                                                                                                                                                                                                          | Read the leverage data again. Lever and Delever: fetch a new 0x quote and rebuild. Close: do the same if debt is left; if only collateral is left, use `withdrawCollateral`.                                                |
| `ZeroExQuoteNoLiquidityError`                                                                                                                                                                                                                                       | Offer a smaller amount, or a no-swap exit.                                                                                                                                                                                  |
| `ZeroExExactOutputUnsupportedError`, `ZeroExUnknownSwapKindError`, `ZeroExInvalidTxOriginError`, `ZeroExSwapFeePctExceededError`, `ZeroExSwapFeePrecisionError`, `ZeroExSwapFeeRecipientMissingError`, a `ZeroExQuoteRequestError` with a 4xx status other than 429 | Fix the request (pair, kind, `txOrigin`, fee rate or recipient, API key); a new quote alone does not help.                                                                                                                  |
| `ZeroExQuoteShortTimeBoundError`                                                                                                                                                                                                                                    | Fetch a new 0x quote once. If it refuses again on the same word, the flagged value may be your own amount: offer a different amount, retry later, or a no-swap exit (`repayWithdrawCollateral` to leave at once).           |
| `ZeroExResponseSignatureUnknownKeyError`, `ZeroExInvalidSigningKeyError`                                                                                                                                                                                            | 0x may have rotated its key: upgrade the SDK, or pass `{ ...ZERO_EX_SIGNING_KEYS, [keyId]: key }` as `trustedSigningKeys` with the key 0x publishes, then fetch a new quote. Requoting with the same keys is refused again. |
| `ZeroExResponseSignatureMissingError` again on a new quote                                                                                                                                                                                                          | A proxy or custom `fetch` drops a signature header: make the transport send `Accept-Signature` and keep the response header named in `error.header`. A new quote fails the same way until the transport is fixed.           |
| `ZeroExResponseSignatureStaleError` again on a new quote                                                                                                                                                                                                            | The host clock is off by more than 60 seconds: synchronize it. A new quote fails the same way until the clock is fixed.                                                                                                     |
| Any other `ZeroExQuoteError`                                                                                                                                                                                                                                        | Fetch a new 0x quote and rebuild.                                                                                                                                                                                           |
| `LeverageSlippageAboveLimitError`                                                                                                                                                                                                                                   | Lower the slippage to `error.max` or less, with a new quote if the action swaps.                                                                                                                                            |
| `LeverageUnsupportedChainError`                                                                                                                                                                                                                                     | Only the no-swap exits are available, where Blue is.                                                                                                                                                                        |
| `LeverageCloseEmptyPositionError`                                                                                                                                                                                                                                   | Nothing to close.                                                                                                                                                                                                           |
| `LeverageCloseWithoutDebtError`                                                                                                                                                                                                                                     | The position has collateral but no debt: withdraw it with `withdrawCollateral`. A Close would revert in its 0x swap.                                                                                                        |
| `LeverageOraclePriceUnavailableError`                                                                                                                                                                                                                               | Lever: read the leverage data again once the oracle answers. Delever and Close: a no-swap exit.                                                                                                                             |
| `RepayExceedsDebtError` from `delever`                                                                                                                                                                                                                              | Repay the whole debt with `close`.                                                                                                                                                                                          |
| Any other `LeverageLimitError`                                                                                                                                                                                                                                      | Offer a smaller action, or a no-swap exit.                                                                                                                                                                                  |
| `LeverageReallocationError`                                                                                                                                                                                                                                         | Lever with other vaults, or without reallocations (`reallocationOptions`).                                                                                                                                                  |

The no-swap exits are the Blue methods `repay` and `supplyCollateral`, which reduce risk, and
`repayWithdrawCollateral`, which leaves the position.

Send each `lever`, `delever` or `close` in its own transaction: ZeroExLeverageBundlesV1 accepts one call per
transaction, so a smart-account batch or an ERC-4337 bundle with a second one reverts with `Reentrancy`.

TideFi relies on per-block price updates. If updates stop, a swap can revert within seconds even after validation.
Advancing a fork's clock leaves prices frozen. To test a delayed swap, replay it against a later Base block
that includes intervening updates.
`fetchZeroExQuote` asks 0x to exclude
`ZERO_EX_LEVERAGE_EXCLUDED_SOURCES`, and `validateZeroExQuote` refuses a quote in which it finds a
signed-order fill (`ZeroExQuoteSignedOrderActionError`), a time bound before the action's deadline
(`ZeroExQuoteShortTimeBoundError`), a Settler action it does not accept
(`ZeroExQuoteUnsupportedActionError`) or calldata that does not decode
(`ZeroExQuoteUndecodableCalldataError`). Each is a `ZeroExQuoteError`: fetch a new quote, except as the table says for
`ZeroExQuoteShortTimeBoundError`. A
`SELECT` that does not decode refuses with `ZeroExQuoteMalformedCalldataError`.

## How it works

Actions that pull tokens or touch a position return `{ buildTx, getRequirements }`. All Blue
writes use this lazy shape while still encoding one direct BlueBundlesV1 call, except
`withdrawBuyCallback`, which encodes one direct Morpho Blue `withdraw`, and `lever`, `delever` and
`close`, which each encode one ZeroExLeverageBundlesV1 call; their Morpho authorization of that
bundle, which `lever` requests only when it borrows, persists after the action. Vault deposits,
`withdraw`, and `redeem` use the same shape for token or vault-share authorization to
VaultBundlesV1. Vault `inKindRedeem` and `forceWithdraw` use it so callers can await
`getRequirements()` to check share authorization to VaultExitBundlesV1 — and, for `inKindRedeem`,
live Blue liquidity — before invoking `buildTx()`. Calling `buildTx()` directly skips those
RPC-backed pre-flight checks. `forceRedeem` remains a direct Vault V2 multicall without
prerequisites. It is deprecated because its calldata bounds neither the assets received nor the
execution time; use `forceWithdraw`, whose derived exit share-price floor VaultExitBundlesV1 enforces onchain.
`forceWithdraw` takes an asset amount rather than shares, pays the submitting account, and
supports only vaults with a single `MorphoMarketV1AdapterV2`; multi-adapter and legacy-adapter
vaults have no bounded replacement yet.

- **`getRequirements()`** — async; the on-chain prerequisites to satisfy first: ERC-20 approvals, ERC-2612 permit signatures, Morpho authorization, or (for Midnight) operator authorization.
- **`buildTx(signatures?)`** — synchronous; the final, deep-frozen viem transaction. Pass any signatures collected from the requirements.

Every transaction carries `tx.action` — typed metadata describing the encoded call (`type` plus
the normalized `args`, including `referralFeeAssets`: the exact referral-fee amount the
BlueBundlesV1 call charges, where derivable; it is omitted in exact-shares mode
(`blueWithdraw`, `blueRepay` and `blueRepayWithdrawCollateral` with a shares input),
where the underlying amount is resolved at execution. On the repay actions it is set
only for an exact-assets repay (`repayAssets > 0n`), so it is also omitted when
`blueRepayWithdrawCollateral` has no repay leg).
`@morpho-org/evm-simulation`'s `toSimulationLimits` consumes this metadata
for quote-based limits. For operations covered by `OperationInputs`, prefer
independently chosen `inputs` in `simulate()` limits rather than bounds derived
from action metadata. Refinance, in-kind redeems, force exits and Midnight
operations still require quotes.
Leverage actions get no automatic limits: `toSimulationLimits` throws
`UnsupportedLimitActionError` for `blueLever`, `blueDelever` and `blueClose`.

```typescript
const vaultData = await vault.getData();
const { buildTx, getRequirements } = vault.deposit({ amount, userAddress, vaultData });

const requirements = await getRequirements();
// Send each approval tx and collect each signature, then:
const tx = buildTx([permitSignature]);
```

Enable off-chain approvals (ERC-2612 permits) with `morphoViemExtension({ supportSignature: true })`. Pass `getRequirements({ useSimplePermit: false })` to force direct ERC-20 approvals; unsupported tokens also fall back to direct approvals.

Token funding checks the bundles allowance first on every route. If it already covers the amount,
no token requirement is returned and ERC-2612 support is not probed.

### `userAddress` is the eventual submitter

`userAddress` must be the account that eventually signs and sends the transaction. A connected
builder account may prepare a direct bundles call for a different submitter; signature helpers
enforce the expected identity at `sign()`. VaultBundlesV1 and BlueBundlesV1 always operate on
`msg.sender`.

Blue `lever`, `delever` and `close` return no signature requirement, so nothing in this package
compares their `userAddress` with the sender. ZeroExLeverageBundlesV1 acts on its caller's position:
sent by another account, the call's `maxLtv` and swap bounds still hold onchain but were sized for
`userAddress`'s position. A Delever can leave the sender at a higher LTV than before, and a Close
sells the sender's collateral against a debt bound computed for another position, or reverts. To
refuse such a request before signing, simulate it with `@morpho-org/evm-simulation`, passing
`userAddress` as the explicit leverage limit's required `account` and the bundle's immediate caller as each
transaction's `from`: the smart account itself for a Safe or ERC-4337 wallet, not its owner or
bundler. This compares the addresses supplied to simulation; it does not verify who will sign.

## Usage

```typescript
import {
  morphoViemExtension,
  isRequirementSignature,
} from "@morpho-org/morpho-sdk";
import { createPublicClient, createWalletClient, custom, http } from "viem";
import { mainnet } from "viem/chains";

// Reads on-chain state, extended with the `morpho` namespace.
const client = createPublicClient({ chain: mainnet, transport: http() }).extend(
  morphoViemExtension(),
);

// Signs permits and sends the approval / authorization transactions.
const walletClient = createWalletClient({
  account: "0xUser...",
  chain: mainnet,
  transport: custom(window.ethereum), // any EIP-1193 provider
});
```

Create an entity — every factory takes a chain ID as its last argument:

- `client.morpho.midnight(chainId)`
- `client.morpho.blue(marketParams, chainId)`
- `client.morpho.vaultV2(address, chainId)` / `client.morpho.vaultV1(address, chainId)`

### Vault deposit / withdraw

Deposit calls VaultBundlesV1 and may require an approval or permit. ERC-20 approvals and ERC-2612
permits authorize VaultBundlesV1.

```typescript
const vault = client.morpho.vaultV2("0xVault...", 1);
const vaultData = await vault.getData();
const { buildTx, getRequirements } = vault.deposit({
  amount: 1000000000000000000n,
  userAddress: "0xUser...",
  vaultData,
});
const requirements = await getRequirements();
const tx = buildTx([permitSignature]);
```

Withdraw is a VaultBundlesV1 call that burns the caller's shares. Any existing allowance at or
above the required share amount is reused; otherwise, `getRequirements()` returns an unlimited
approval or permit:

```typescript
import { morphoViemExtension } from "@morpho-org/morpho-sdk";
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  type EIP1193Provider,
} from "viem";
import { mainnet } from "viem/chains";

async function withdrawUsdc(provider: EIP1193Provider, supportSignature = false) {
  const client = createPublicClient({ chain: mainnet, transport: http() }).extend(
    morphoViemExtension({ supportSignature }),
  );
  const walletClient = createWalletClient({ chain: mainnet, transport: custom(provider) });
  const [userAddress] = await walletClient.requestAddresses();
  if (!userAddress) throw new Error("Connect a wallet account before withdrawing.");
  const vault = client.morpho.vaultV2("0x04422053aDDbc9bB2759b248B574e3FCA76Bc145", mainnet.id);
  const vaultData = await vault.getData();
  const withdrawal = vault.withdraw({ amount: 500_000n, userAddress, vaultData });
  const requirements = await withdrawal.getRequirements();
  const requirement = requirements[0];

  if (requirement && "sign" in requirement) {
    // With signature support enabled, sign the vault-share permit for this handle.
    const signedPermit = await requirement.sign(walletClient, userAddress);
    return walletClient.sendTransaction({
      ...withdrawal.buildTx([signedPermit]),
      account: userAddress,
    });
  }

  for (const approval of requirements) {
    if ("to" in approval) {
      const hash = await walletClient.sendTransaction({ ...approval, account: userAddress });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The share approval reverted.");
    }
  }
  // Approval is confirmed, or the required allowance was already satisfied.
  return walletClient.sendTransaction({ ...withdrawal.buildTx(), account: userAddress });
}
// await withdrawUsdc(provider) returns the withdrawal transaction hash.
// Pass true as the second argument to use a signed share permit instead of an approval.
```

For wNative vaults, pass `nativeAmount` instead of `amount`. The transaction sends that amount as
`tx.value` to VaultBundlesV1, which wraps it internally; native deposits require no token permit.

### Midnight: take a fixed-rate offer

```typescript
const midnight = client.morpho.midnight(8453);
const marketData = await midnight.getMarketData(marketId);

const output = midnight.takeLend({
  accountAddress: lender,
  marketData,
  target: { type: "assets", assets: 1_000_000n, minUnits: (expectedUnits * 99n) / 100n },
  takeableOffers: quote.data.takeableOffers,
  maxContinuousFee: BigInt(marketData.continuousFee),
  deadline,
});

const requirements = await output.getRequirements();
const tx = output.buildTx();
```

`expectedUnits` is the units the quote expects for these assets. Derive `minUnits` from it: a floor
more than 10% below the outcome of filling the assets across the supplied offers, best price
first, throws `MidnightTakeBoundTooLooseError`.

### Vault V2: sell Midnight adapter credit

Import `midnightAdapterSell` from `@morpho-org/morpho-sdk`. The builder targets
MidnightAdapterBundlesV1 and
throws `UnknownAddressError` unless the chain registry supplies a bundle address.
The vault, not the allocator, receives the proceeds. Both the sender and the
bundle must be allocators of the adapter's parent vault. To fill offers, the
adapter must also be an allocator or sentinel of that vault, and it must be
built from vault-v2 #1430 or later (the SDK pins 600b2cc), whose `take` returns
`(buyerAssets, sellerAssets)`. Adapters built before that change return nothing
from `take`, so a sell that fills offers fails with them. No approvals or ETH
are needed.
Pass the `vault` the order sells for: the calldata does not carry it, and
`toSimulationLimits` hands it to evm-simulation, which fails the sell with
`AdapterVaultMismatchError` when the adapter's `parentVault()` differs.

Choose a units target (including `units: maxUint256` to sell all credit) or an
assets target. Both take `minSellerPrice`, the lowest average price per unit
sold (WAD-scaled, at most `10n ** 18n`), and an accepted shortfall,
`maxUnfilledUnits` or `maxUnfilledAssets`: how far below the target the order
may stop. Pass `0n` to fill the target or revert. The bundle counts credit
withdrawn at par in that average, so a repayment landing before execution could
hide a cheap sale. The builder therefore throws
`MidnightAdapterOfferBelowMinPriceError` for any offer priced below
`minSellerPrice`: drop those offers from the quote. If the rest cannot fill the
target, reduce the target or split the order by price: lowering the floor
instead can fail the 10% check below. The SDK subtracts the largest settlement fee
(0.005 per unit) from each offer price before comparing it with the floor.
The bundle takes offers in
the order given, so sort them best price first. Repaid credit
is withdrawn at par before taking lend-side offers; either target may use an
empty offer list if the repaid credit covers it. The calldata-verifier rule
`vault_v2.midnight_adapter_sell` accepts fills from one group and one maker
only, and rejects reduce-only offers and offers made by the sending allocator,
the adapter or the vault. A book quote can mix all of these, so when the call
must pass the rule, keep only the offers of one group and one maker and drop
reduce-only offers and those made by the allocator, the adapter or the vault.

### Vault V2: buy Midnight credit through an adapter

Import `midnightAdapterBuy` from `@morpho-org/morpho-sdk`. The builder targets
MidnightAdapterBundlesV1 and
throws `UnknownAddressError` unless the chain registry supplies a bundle address.
The vault, not the allocator, pays. Both the sender and the bundle must be
allocators of the adapter's parent vault. The adapter must be an allocator of
that vault too, and it must be built from vault-v2@d3fd441 (the deployed Base
factory) or later, which decodes the three-field `takerCallbackData` and has
`maxMarkets()`. Adapters built before vault-v2 #1430 return nothing from `take`,
so a buy fails with them, and `MorphoVaultV2MidnightAdapter.buy(...)
.getRequirements()` fails on the `maxMarkets()` read on adapters built before
d3fd441.
No approvals or ETH are needed.

Choose an assets target or a units target, plus at least one borrow-side offer
and a `maxContinuousFee`. Both targets take `maxBuyerPrice`, the highest average
price per unit bought (WAD-scaled, settlement fee included, at most
`10n ** 18n`), and an accepted shortfall, `maxUnfilledAssets` or
`maxUnfilledUnits`. Both builders throw `MidnightAdapterPriceLimitTooLooseError`
when the price limit is more than 10% looser than the average price of filling
the target, or the smallest part of it the shortfall accepts, across the
supplied offers. When their prices differ widely, narrow the shortfall or split
the order. The bundle takes one funding source per offer; the builder
encodes the order's `funding` for each. `funding` says where the vault finds the assets: its idle
balance (`idle`), repaid credit the same adapter withdraws from a market of the
same loan token (`midnightMarket`), or a
deallocation from another adapter of the vault (`morphoMarketV1Adapter`,
`morphoVaultV1Adapter` or `midnightAdapter`). The adapter variants reject the
zero address and the order's own adapter. Whether a funding adapter belongs to
the vault is checked onchain.
`midnightMarket` funding on the order's own market throws
`MidnightAdapterSameMarketFundingError`: the par withdrawal would lower the net
position that the units check measures. Pass the `vault` the order buys for: the
calldata does not carry it, and evm-simulation fails the buy with
`AdapterVaultMismatchError` when the adapter's `parentVault()` differs.
The calldata-verifier rule `vault_v2.midnight_adapter_buy` accepts fills from
one group and one maker only, and rejects reduce-only offers and offers made by
the sending allocator, the adapter or the vault. A book quote can mix all of these, and its
price guard covers the whole quote, not the subset you keep. The example below
keeps the acceptable offers of the first quoted maker and group, sizes the
target to the units you want (each takeable offer carries its full cap), and
checks the cost of those fills, settlement fee included, against the cap
before building the order.

```ts
import { MidnightApi } from "@morpho-org/morpho-sdk/midnight-api";
import { midnightAdapterBuy } from "@morpho-org/morpho-sdk";
import { MidnightTakeAmountsLib } from "@morpho-org/morpho-sdk/utils";
import { isAddressEqual } from "viem";

const WAD = 10n ** 18n;
const wantedUnits = 1_000_000n;
// Highest average buyer price per unit the vault accepts, settlement fee included.
const maxPrice = 990_000_000_000_000_000n;
const { timestamp: now } = await client.getBlock();
const settlementFee = marketData.getSettlementFee(marketData.params.maturity - now);

const quote = await new MidnightApi().fetchBookQuote({
  marketId,
  side: "asks",
  units: wantedUnits,
  taker: adapter,
  settlementFee,
  averageWorstPrice: maxPrice,
});
const offers = quote.data.takeableOffers.filter(
  ({ offer }) =>
    !offer.reduceOnly &&
    ![allocator, adapter, vault].some((excluded) => isAddressEqual(offer.maker, excluded)),
);
const first = offers[0];
if (first === undefined) throw new Error("No offer to take.");
const takeableOffers = offers.filter(
  ({ offer }) => offer.group === first.offer.group && isAddressEqual(offer.maker, first.offer.maker),
);

let units = 0n;
let cost = 0n;
for (const { units: cap, offer } of takeableOffers) {
  const take = cap < wantedUnits - units ? cap : wantedUnits - units;
  const { buyerPrice } = MidnightTakeAmountsLib.prices({ offer, settlementFee });
  units += take;
  cost += (take * buyerPrice + WAD - 1n) / WAD;
}
if (cost > (units * maxPrice) / WAD) throw new Error("This maker's offers cost more than maxPrice.");
// Expire the order no later than the last moment every kept take can execute.
const deadline = takeableOffers.reduce(
  (earliest, { validUntil }) => (validUntil < earliest ? validUntil : earliest),
  now + 600n,
);
// Seconds you need to sign and submit; quote again when the takes expire sooner.
const submitWindow = 60n;
// The quote took time, so check the window against a fresh block.
const { timestamp: submitAt } = await client.getBlock();
if (deadline < submitAt + submitWindow) throw new Error("The kept offers expire too soon.");

// Read parentVault() on the adapter independently and use the effective fee of this market.
const tx = midnightAdapterBuy({
  parentVault,
  continuousFee: BigInt(marketData.continuousFee),
  chainId: 8453,
  vault,
  adapter,
  market: marketData.params,
  target: { type: "units", units, maxUnfilledUnits: 0n, maxBuyerPrice: maxPrice },
  funding: { type: "idle" },
  takeableOffers,
  maxContinuousFee: 0n,
  deadline,
});
```

### Vault V2: check Midnight adapter allocators before an order

Import `MorphoVaultV2MidnightAdapter` from `@morpho-org/morpho-sdk/entities`. The
entity takes your viem client, the chain id, the adapter and the vault the
orders allocate for. A malformed `vault` throws `MidnightCalldataEncodingError`
and a zero `vault` throws `MidnightAdapterZeroAddressError` from the
constructor. Its `sell` and
`buy` take the builders' parameters without `chainId`, `adapter`, `vault`, `parentVault` or `continuousFee`, plus
the `userAddress` that will send the order and `now`, the latest block's
timestamp. They build the order at once with `midnightAdapterSell` or
`midnightAdapterBuy`, so invalid fields, a deadline that is not after `now` and
one more than an hour after it (`MidnightTakeDeadlineTooFarError`, as for the
other Midnight takes)
throw before any RPC call. So does a buy whose offers have all expired by
`now` (`MidnightTakeableOffersNotFillableError`): unlike a sell, it cannot fill
at par. They return a lazy `{ getRequirements, buildCheckedTx }` handle.

`getRequirements()` checks the deadline, and a buy's offer expiries, again
against the same `now`, so it
catches a deadline that has passed since the handle was built only when `now`
is omitted and the device clock is used. When you pass `now`, build a new
handle from a fresh block timestamp before sending a delayed order. It then reads
the latest block number and makes every read at that block so the checks agree
with each other: it throws `MissingContractCodeError` when the registered bundle
has no code, then reads the adapter's parent vault and throws
`MidnightAdapterVaultMismatchError` (`adapter`, `expected`, `actual`,
`chainId`) when it is not the entity's `vault`, before any role read. It then
checks the three roles the contracts require.
The sender and the bundle must be allocators of the vault. The adapter allocates for
each offer a buy takes, so it must be an allocator for a buy, and it
deallocates for each offer a sell takes, so it must be an allocator or a
sentinel for a sell with offers; a sell without offers skips this check. A
sell with offers always checks it, even when the par withdrawal could cover the
whole target, because that depends on state at execution: pass an empty offer
list for a par-only sell. It
throws `MidnightAdapterSenderNotAllocatorError`,
`MidnightAdapterBundleNotAllocatorError` or
`MidnightAdapterNotAllocatorError`, in that order, each carrying `vault`,
`account` and `chainId`.

Last, once every role check has passed, it reads and checks the balance the
order spends, so a failing balance read never hides a missing role. A sell reads the adapter's credit
on the order's market with Midnight's `updatePositionView`, net of fees and
losses and including the repaid credit the bundle withdraws at par first, and
throws `MidnightAdapterInsufficientCreditError` (`adapter`, `marketId`,
`required`, `available`, `chainId`) when it is below the target minus its
accepted shortfall, since a unit sells for at most one asset, or zero for a
sell of all the credit (`units: maxUint256`). Without offers the
bundle withdraws only the smaller of that credit and the market's
`withdrawable` repaid liquidity, so once its credit suffices, a sell with
empty `takeableOffers` also reads `withdrawable` and throws `MidnightAdapterInsufficientParLiquidityError`
(`adapter`, `marketId`, `required`, `available`, `chainId`) when that smaller
amount is below the target, or the whole credit for a sell of all the credit,
minus the accepted shortfall. A sell with offers also reads `withdrawable`: a
units target above the credit throws `MidnightAdapterInsufficientCreditError`
unless par covers it or the offers hold no more than the credit left, and a
`minSellerPrice` more than 10% below the average price of selling that credit
left to the offers, best price first, throws
`MidnightAdapterPriceLimitTooLooseError`, whose `limit` is the lowest floor
accepted. Raise the floor and drop the offers priced below it. A buy first compares
`maxContinuousFee` with the market's continuous fee and throws
`MidnightContinuousFeeAboveMaxError` below it, or
`MidnightContinuousFeeCeilingTooLooseError` more than 10% above it. A buy with an assets target and `{ type: "idle" }`
funding reads the vault's balance of the market's loan token and throws
`MidnightAdapterInsufficientIdleError` (`vault`, `token`, `required`,
`available`, `chainId`) when it is below
`target.assets - target.maxUnfilledAssets`; a units target and
other funding are not checked. Otherwise it resolves to `[]`: the order needs no
approval. A malformed `userAddress` throws `MidnightCalldataEncodingError`, and
a zero `userAddress` throws `MidnightAdapterZeroAddressError`, both before any
RPC call.
To sign, use `buildCheckedTx()`: it runs `getRequirements()` and returns the
transaction only once it passes. The root builders require the adapter's
`parentVault` and, for buys, the effective market `continuousFee`. Read both
at the same block. The builders trust those snapshots. The checks mirror the contracts' own: a role or a
balance can still change before the order executes. `getRequirements()` does not check
which offers the calldata-verifier rules accept, so build `takeableOffers` and
the target as in the builder example above.

Until the next major, the deprecated `/unaudited` entry point accepts the new targets
with the old calling convention. Its `buildTx()` skips RPC checks. Await
`getRequirements()` before using it or switch to `await order.buildCheckedTx()`.
Its direct builders check each supplied snapshot and skip checks for omitted ones.
Simulate legacy transactions against the intended vault and verify the effective fee before signing.

```ts
import { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";

const midnightAdapter = new MorphoVaultV2MidnightAdapter(client, {
  chainId: 8453,
  adapter,
  vault,
});
const { timestamp: now } = await client.getBlock();
const order = midnightAdapter.buy({
  userAddress: allocator,
  market: marketData.params,
  // units, maxPrice, takeableOffers and deadline as built in the adapter buy example.
  target: { type: "units", units, maxUnfilledUnits: 0n, maxBuyerPrice: maxPrice },
  funding: { type: "idle" },
  takeableOffers,
  maxContinuousFee: 0n,
  deadline,
  now,
});

const tx = await order.buildCheckedTx();
```

### Midnight: collateral batches

`supplyCollateralBatch` and `withdrawCollateralBatch` move several collaterals of one position in
one transaction: a Midnight core `multicall` of direct `supplyCollateral` or `withdrawCollateral`
calls that reverts as a whole. Pass one entry per collateral index; duplicates throw
`DuplicateMidnightCollateralIndexError`, unlike the bundle flows, which sum them.

A supply batch returns one unlimited Midnight approval per collateral token whose allowance is
below that token's total:

```typescript
const supply = midnight.supplyCollateralBatch({
  accountAddress: user,
  marketData,
  collateralSupplies: [
    { collateralIndex: 0n, assets: 1_000_000n },
    { collateralIndex: 1n, assets: 2_000_000_000_000_000_000n },
  ],
});

for (const approval of await supply.getRequirements()) {
  const hash = await walletClient.sendTransaction({ ...approval, account: user });
  await client.waitForTransactionReceipt({ hash });
}
await walletClient.sendTransaction({ ...supply.buildTx(), account: user });
```

A withdraw batch checks every entry against `positionData` and, when the position has debt, checks
the remaining collateral against the LLTV buffer using `collateralPrices`. `maxUint256` withdraws
that index's whole balance. It needs no requirements:

```typescript
import { blueOracleAbi } from "@morpho-org/morpho-sdk/abis";
import { maxUint256 } from "viem";

const positionData = await midnight.getPositionData({ marketId, accountAddress: user });
const collateralPrices = await Promise.all(
  marketData.params.collateralParams.map(({ oracle }) =>
    client.readContract({ address: oracle, abi: blueOracleAbi, functionName: "price" }),
  ),
);

const withdrawal = midnight.withdrawCollateralBatch({
  accountAddress: user,
  marketData,
  positionData,
  collateralPrices,
  collateralWithdrawals: [
    { collateralIndex: 0n, assets: 500_000n },
    { collateralIndex: 1n, assets: maxUint256 },
  ],
  receiver: user,
});
await walletClient.sendTransaction({ ...withdrawal.buildTx(), account: user });
```

### Blue: BlueBundlesV1 writes

```typescript
const market = client.morpho.blue(
  {
    loanToken: "0xLoan...",
    collateralToken: "0xCollateral...",
    oracle: "0xOracle...",
    irm: "0xIrm...",
    lltv: 860000000000000000n,
  },
  1,
);

const { buildTx, getRequirements } = market.supplyCollateralBorrow({
  userAddress: "0xUser...",
  collateralAssets: 1_000_000n,
  borrowAssets: 0n,
  deadline: 1_900_000_000n,
});

// Satisfy each BlueBundlesV1 approval or signature requirement, then pass every
// collected signature to buildTx.
const signatures = [];
for (const requirement of await getRequirements()) {
  if (isRequirementSignature(requirement)) {
    signatures.push(await requirement.sign(walletClient, "0xUser..."));
  } else {
    await walletClient.sendTransaction(requirement); // approval / authorization tx
  }
}

const tx = buildTx(signatures);
```

Set `borrowAssets` to a non-zero amount and provide `positionData` to combine collateral supply and
borrowing. That path may also require Morpho authorization for BlueBundlesV1. Optional
`reallocations` are Vault V2 only, and the LLTV buffer guards the resulting position against
instant liquidation. Blue writes do not accept `slippageTolerance`, `minSharePrice`, or
`maxSharePrice` because BlueBundlesV1 has no share-price-bound inputs.

The resulting LTV may reach `getSafeLtv(lltv)`, the LLTV reduced by the relative
`DEFAULT_LLTV_BUFFER` (0.5%). The signed `maxLtv` is that resulting LTV divided by
`1 − DEFAULT_EXECUTION_LTV_BUFFER` (1%), at most `getSafeLtv(lltv)` divided by
`1 − DEFAULT_EXECUTION_CAP_BUFFER` (0.25%), so it stays below the LLTV: that margin lets the `maxLtv` check
pass after an oracle drop of up to 1% before inclusion (0.25% for a position at the cap), and Blue's own
health check still applies at the LLTV. A deadline more than 365 days out has no horizon to project debt
to, so the signed `maxLtv` is then `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_CAP_BUFFER`, which
tolerates a larger drop for a position below the cap.

To offer a maximum borrow that the SDK accepts, start from the debt capacity at the same cap. It is a
total, not an amount to add: subtract the position's debt accrued to the deadline and one more unit,
which the SDK reserves for share-to-asset rounding:

```typescript
import { getSafeLtv } from "@morpho-org/morpho-sdk";

const capacity = market.getMaxBorrowAssets(collateral, {
  maxLtv: getSafeLtv(market.params.lltv),
});
// `accruedPosition` is the position accrued to the transaction's deadline.
// `capacity` is undefined when the collateral has no price: offer no borrow then.
const maxBorrowAssets =
  capacity !== undefined && capacity > accruedPosition.borrowAssets + 1n
    ? capacity - accruedPosition.borrowAssets - 1n
    : 0n;
```

### TransactionPlan: sign and verify permits

> **Beta:** TransactionPlan is experimental; breaking changes may ship in minor releases.
> Existing entity flows remain the recommended stable path during the shadow-mode rollout.

Preparers emit stored format `version: 2`. Parsing rejects a version that is missing or not a safe integer
with `InvalidTransactionPlanError` and any other safe-integer version with `UnsupportedTransactionPlanVersionError`.

Prepare a Vault V2 deposit, withdrawal, force-withdraw or exact-share redemption plan, or a Vault V1 deposit or withdrawal plan with
`prepareVaultV1Deposit` or `prepareVaultV1Withdraw` and a `fetchAccrualVault` snapshot, then sign its pending requests with your wallet.
Deposit and withdrawal preparers take `assets`; redemption takes `shares`. Stored operation inputs
use the same names, except native-funded deposits store `nativeAssets` instead of `assets`.
Stored ERC-20 approval inputs likewise use `assets` for underlying-token approvals or `shares`
for vault-share approvals. See the [TransactionPlan format notes](./src/transactionPlan/README.md).
Pass the caller-fetched `AccrualVault` (V1) or `AccrualVaultV2` (V2) once as `vault` for deposits,
and the matching snapshot as `vault` for withdrawals;
the contract address comes from `vault.address`. Only deposit preparation accepts `deployless`.

V1 and V2 deposits share preparation and validation; use `assets` for either preparer and
`nativeAssets` in stored native funding. The snapshot is not retained in the stored plan.

V1 and V2 withdrawal plans also share preparation and validation: both prepare and store gross
`assets`, alongside the stored `requiredShareAllowance` quote. Neither accepts a slippage override.

`prepareVaultV1Redeem` prepares a Vault V1 exact-share redemption. Its required `shareToken: Token`
supplies the vault address and share-permit domain metadata; no accrual snapshot is required.

V1 and V2 redemptions both prepare and store exact `shares`. Their shared authorization resolver
also serves ordinary withdrawals: chain checks, code checks and requirements run concurrently,
while the requirements helper checks the RPC chain before allowance or nonce reads.

Migration plans take exactly one of `assets` or `shares`, store `vault: sourceVault` and derived
`maxSharePrice`, and translate that bound to the entity/ABI `maxSharePriceVaultV2` argument.
Pass the caller-fetched source and target snapshots once each, as `sourceVault: AccrualVault` and
`targetVault: AccrualVaultV2`. Their assets must match and their addresses must differ.

`applySignatures(plan, signatures)` synchronously verifies every supplied signature before attaching
it, without a client or RPC. It validates all requests against their actions, including permit/action
deadline agreement, rejects unknown or duplicate input IDs, and recovers the permit owner from the
EIP-712 typed-data hash. The domain
binds the signature to its chain. Only low-s ECDSA permits encodable as `v/r/s` are supported
(64-byte compact or 65-byte serialized signatures, stored in serialized form). Contract wallets
should use `supportSignature: false` for direct approvals: deployed bundles do not consume
arbitrary ERC-1271 or ERC-6492 signatures.

`planTransactionPlanIntent({ type, params })` (experimental) rebuilds, with no RPC read and no
clock, the terms a plan prepared from that intent must hold: its header, operation action, and the
token pull and Morpho authorization it needs, and for a Lever, Delever or Close the leverage bundle,
the tokens it pulls and whether it must be authorized on Morpho, and for a direct Midnight operation the tokens it pulls with their spender and the address it must authorize on Midnight. `type` is the prepare function's name without
`prepare`, and `params` must include `now`, the time the plan was prepared. It covers the Vault V1
and V2 deposit, withdraw and redeem, V1-to-V2 migration and Blue supply, withdraw, collateral,
borrow, repay and combined intents, the Blue Lever, Delever and Close intents, and the Midnight collateral supply, collateral withdrawal, redeem, repay-and-withdraw-collateral, offer-cancellation and take (lend, borrow, collateral-supply-and-borrow, credit withdrawal and repay-and-withdraw-collateral) intents, and the unfunded lend, borrow, repay and withdraw maker publications and the collateral-funded borrow publication, whose action omits `payload` and whose `publication.items` give the payload's decoded items, and the Blue refinance, BlueBuyCallback withdrawal, Vault V1 and V2 in-kind exits and Vault V2 force withdrawal, whose `quote` gives the shares, payout and delivered positions their snapshots quote; other types throw `InvalidTransactionPlanError` at `$.type`.
A simulator compares its result with a plan to check the plan was prepared from the intent.

`parseTransactionPlan` revives bigint tags and validates supported versions/actions, field shapes
and uint256 ranges, unique IDs, references, action chain/account agreement and permit consistency,
including requests with existing signatures. It allows extra keys. Malformed JSON, shapes or
references throw `InvalidTransactionPlanError` with a JSON `path` and `reason`; unsupported versions
and action types retain their dedicated errors. Serialization remains unchecked. Parsing verifies
stored signatures against their expected signers offline and rejects signatures from the wrong
signer. Midnight maker publications, `midnightSupplyCollateralTakeBorrow` and
`midnightTakeRepayWithdrawCollateral` also rerun their builders' static input checks on restore, so
a stored recipe that fails those checks throws `InvalidTransactionPlanError` there. Building can
still fail on a restored plan: deployment lookups such as the Midnight bundle address run only in
`buildTransactions`. Parsing uses no clock or RPC and does not check expiry, live state or other
action-layer business constraints. A successful parse does not prove intent or protect unsigned
fields, so integrators must still protect stored plans.

Supported action types are `erc20Approval`, `morphoAuthorization`, `zeroExLeverageAuthorization`, `zeroExLeverageRevocation`, `blueSupply`,
`blueSupplyCollateral`, `blueBorrow`, `blueSupplyCollateralBorrow`, `blueRepay`, `blueWithdraw`,
`blueWithdrawCollateral`, `blueWithdrawBuyCallback`, `blueRepayWithdrawCollateral`, `blueRefinance`, `blueDelever`, `blueClose`, `blueLever`, `vaultV1Deposit`, `vaultV1Withdraw`,
`vaultV1Redeem`, `vaultV1InKindRedeem`, `vaultV1MigrateToV2`,
`vaultV2Deposit`, `vaultV2Withdraw`, `vaultV2Redeem`,
`vaultV2ForceWithdraw`, `vaultV2ForceRedeem`, `vaultV2InKindRedeem`,
`vaultV2MidnightRedeem`, `vaultV2MidnightCancel`, `vaultV2MidnightEnable`, `vaultV2MidnightApprove`, `vaultV2MidnightPost`,
`midnightAuthorization`,
`midnightTakeLend`, `midnightTakeBorrow`, `midnightSupplyCollateralTakeBorrow`, `midnightTakeWithdraw`, `midnightTakeRepayWithdrawCollateral`, `midnightSupplyCollateral`, `midnightSupplyCollateralWithNative`, `midnightSupplyCollateralBatch`, `midnightWithdrawCollateral`, `midnightWithdrawCollateralBatch`, `midnightRedeem`, `midnightCancelOffers`, `midnightRepayWithdrawCollateral`, `midnightMakeBorrow`, `midnightMakeLend`, `midnightMakeWithdraw`, `midnightMakeRepay`, `midnightSupplyCollateralMakeBorrow` and `midnightSupplyBlueMakeLend`. Builders return plain `Readonly<Transaction>` objects without step metadata.

| Prepare function                             | Operation                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `prepareBlueSupply`                          | Supply loan assets to a Blue market                                                                           |
| `prepareBlueSupplyCollateral`                | Supply collateral to a Blue market without borrowing                                                          |
| `prepareBlueBorrow`                          | Borrow from a Blue market against existing collateral                                                         |
| `prepareBlueSupplyCollateralBorrow`          | Supply collateral, borrow, or perform both atomically on Blue                                                 |
| `prepareBlueRepay`                           | Repay Blue debt by assets or shares                                                                           |
| `prepareBlueWithdraw`                        | Withdraw supplied loan assets from a Blue market                                                              |
| `prepareBlueWithdrawCollateral`              | Withdraw collateral from a Blue market                                                                        |
| `prepareBlueWithdrawBuyCallback`             | Withdraw a BlueBuyCallback's whole supply position to its owner                                               |
| `prepareBlueRepayWithdrawCollateral`         | Repay, withdraw collateral, or perform both atomically on Blue                                                |
| `prepareBlueRefinance`                       | Move a Blue borrow position to another market                                                                 |
| `prepareBlueDelever`                         | Repay Blue debt with collateral using an exact-input or exact-output 0x quote                                 |
| `prepareBlueClose`                           | Close a Blue debt position by swapping collateral for the loan asset with 0x                                  |
| `prepareBlueLever`                           | Increase Blue leverage by borrowing against collateral and swapping through 0x                                |
| `prepareMidnightTakeLend`                    | Lend at a fixed rate on Midnight by taking caller-quoted borrow offers                                        |
| `prepareMidnightSupplyCollateral`            | Supply the selected collateral directly to a Midnight market                                                  |
| `prepareMidnightSupplyCollateralBatch`       | Supply several collaterals atomically to a Midnight market                                                    |
| `prepareMidnightSupplyCollateralWithNative`  | Supply wNative collateral to a Midnight market, funded partly or fully with native ETH                        |
| `prepareMidnightRedeem`                      | Redeem credit from a caller-fetched Midnight position                                                         |
| `prepareMidnightWithdrawCollateral`          | Withdraw one collateral directly from a caller-fetched Midnight position                                      |
| `prepareMidnightWithdrawCollateralBatch`     | Withdraw several collaterals atomically from a caller-fetched Midnight position                               |
| `prepareMidnightTakeBorrow`                  | Borrow from lend-side Midnight offers against an existing position                                            |
| `prepareMidnightSupplyCollateralTakeBorrow`  | Supply collateral and borrow from lend-side Midnight offers atomically                                        |
| `prepareMidnightMakeBorrow`                  | Publish resting Midnight borrow offers without supplying collateral                                           |
| `prepareMidnightSupplyCollateralMakeBorrow`  | Supply collateral and publish resting Midnight borrow offers atomically                                       |
| `prepareMidnightMakeLend`                    | Publish resting Midnight lend offers funded by the maker when filled                                          |
| `prepareMidnightSupplyBlueMakeLend`          | Supply loan assets to the maker's BlueBuyCallback and publish resting Midnight lend offers atomically         |
| `prepareMidnightMakeWithdraw`                | Publish resting Midnight reduce-only sell offers against existing credit                                      |
| `prepareMidnightMakeRepay`                   | Publish resting Midnight reduce-only buy offers against existing debt                                         |
| `prepareMidnightTakeWithdraw`                | Withdraw Midnight credit using lend-side offers without opening debt                                          |
| `prepareMidnightTakeRepayWithdrawCollateral` | Repay Midnight debt by taking borrow offers, optionally repaying the rest directly and withdrawing collateral |
| `prepareMidnightCancelOffers`                | Cancel Midnight offer groups in full with a direct Midnight call                                              |
| `prepareMidnightRepayWithdrawCollateral`     | Repay Midnight debt directly or withdraw collateral without filling offers                                    |
| `prepareVaultV2MidnightRedeem`               | Call Vault V2 `deallocate` to redeem adapter credit into the vault                                            |
| `prepareVaultV2MidnightCancel`               | Call MidnightAdapter `setConsumed` to cancel an offer group                                                   |
| `prepareVaultV2MidnightMakeLend`             | MidnightAdapter (if needed) → AdapterRateRatifierV1 → Midnight mempool for single or multi-market rate lends  |
| `prepareVaultV2Deposit`                      | Deposit assets into Vault V2                                                                                  |
| `prepareVaultV2Withdraw`                     | Withdraw assets from Vault V2                                                                                 |
| `prepareVaultV2Redeem`                       | Redeem an exact number of Vault V2 shares                                                                     |
| `prepareVaultV2ForceWithdraw`                | Force-withdraw a penalty-inclusive asset amount from Vault V2                                                 |
| `prepareVaultV2ForceRedeem`                  | Force-deallocate and redeem an exact number of Vault V2 shares                                                |
| `prepareVaultV2InKindRedeem`                 | Exit a penalty-inclusive asset amount from Vault V2 in kind (idle assets and Blue supply positions)           |
| `prepareVaultV1Deposit`                      | Deposit assets into Vault V1                                                                                  |
| `prepareVaultV1Withdraw`                     | Withdraw assets from Vault V1                                                                                 |
| `prepareVaultV1Redeem`                       | Redeem an exact number of Vault V1 shares                                                                     |
| `prepareVaultV1InKindRedeem`                 | Redeem Vault V1 shares in kind                                                                                |
| `prepareVaultV1MigrateToV2`                  | Migrate exclusive `assets` or `shares` from Vault V1 into Vault V2                                            |

`prepareBlueSupply` and `prepareBlueSupplyCollateral` accept a `BlueSupplyMarketSnapshot`:
`{ chainId, market: { id, params } }` with the market's immutable ID and parameters. A full market
snapshot still works. This smaller input is only for standalone supply and collateral supply.

With insufficient ERC-20 allowance, `prepareBlueSupply` requests an unlimited approval or an
exact-amount ERC-2612 permit for BlueBundlesV1.
Native funding is available only when the loan token is the chain's wrapped native token (wNative)
and requires neither an approval nor a permit. Like deposit preparers, supply preparation takes
`assets` with `funding: { type: "native" }`; the stored supply action retains gross `assets` and
records the native funding as `nativeAssets`.

`prepareBlueSupplyCollateral` takes `collateralAssets`.
With insufficient ERC-20 allowance, it requests an unlimited approval or an exact-amount ERC-2612
permit for BlueBundlesV1. Native funding is available only for wNative collateral, needs neither
approval nor permit, and stores `nativeAssets` equal to `collateralAssets`.

`prepareMidnightSupplyCollateralBatch` supplies a nonempty ordered list of `collateralSupplies`, one
per index, in one Midnight core multicall. For each token whose allowance is below that token's total,
it adds the approval steps to Midnight core that the token requires (usually one unlimited approval,
possibly a reset to zero first or a capped amount). It needs no authorization or signature request;
`expiresAt` is not an on-chain deadline.

`prepareMidnightSupplyCollateralWithNative` supplies `collateralAssets` of the wNative collateral at
`collateralIndex` through MidnightBundlesV2. A positive `nativeAmount`, at most `collateralAssets`, is
sent as transaction value and wrapped to the account; the bundle then pulls the full
`collateralAssets` as wNative, so the wallet's own wNative balance covers only
`collateralAssets - nativeAmount`. It adds an unlimited wNative approval to MidnightBundlesV2 when the
allowance is below `collateralAssets`, and a Midnight authorization of the bundle when it is missing.
Unlike the entity, it takes no `reservedCollateralAssets`, so the allowance check keeps no reserve
for a later maker operation. Simulate the whole sequence before asking the wallet for either
permission. It needs no signature requests, and `expiresAt` is the on-chain bundle deadline.

`prepareBlueWithdrawBuyCallback` takes the callback's market and position snapshots and
`callbackAddress`; `account` must be the callback's owner. It fixes every supply share in the
snapshot on one `blueWithdrawBuyCallback` step, a direct Morpho Blue `withdraw` with no approval,
authorization or signature request. Preparation rejects a callback the registered factory did not
create, another owner, or a revoked Blue authorization. It takes no referral fee, `supportSignature`
or `deployless`, and `expiresAt` is plan metadata only. Those checks run only at preparation:
`parseTransactionPlan` and `buildTransactions` are offline, and the built `withdraw` pays
`plan.account`. Restore only plans from a trusted source, send only from `plan.account` (reject a
plan whose `account` is not the connected wallet), and simulate before sending. The step withdraws
the snapshot's share count, not the position at send time: shares added later stay in the callback,
and a smaller position makes the withdrawal revert.

`prepareMidnightRedeem` takes a caller-fetched `positionData: AccrualPosition` bound to the
plan account and market. It fixes explicit `units` or defaults to the accrued face value.
`receiver` defaults to the account. This direct withdrawal needs no approvals or signature
requests, and `expiresAt` is plan metadata, not an on-chain deadline.

`prepareMidnightWithdrawCollateral` takes the sender's market and position snapshots from one
block, plus `collateralPrices` when the position has debt. It applies the entity
`withdrawCollateral` checks: `assets: maxUint256` withdraws the snapshot balance at
`collateralIndex`, and the remaining collateral must cover the debt at `getSafeLtv(lltv)`, the
LLTV reduced by the relative `DEFAULT_LLTV_BUFFER`. `receiver` defaults to the account. The direct Midnight call needs no
approvals, authorizations or signature requests, and `expiresAt` is not an on-chain deadline.
`prepareMidnightWithdrawCollateralBatch` does the same for a nonempty ordered list of
`collateralWithdrawals`, one per index, in one Midnight core multicall to a shared `receiver`.

To withdraw credit into lend offers instead, fetch the owner-bound position at the reference
block and request a quote on the bid side. Pass the offers from `quote.data.takeableOffers`;
if the quote is empty, preparation throws `EmptyMidnightTakeableOffersError`.

```ts
import { buildTransactions, prepareMidnightTakeWithdraw, type TransactionPlan } from "@morpho-org/morpho-sdk";
import { fetchMidnightAccrualPosition } from "@morpho-org/morpho-sdk/fetch";
import { MidnightApi } from "@morpho-org/morpho-sdk/midnight-api";
import { type Address, type Hash, createPublicClient, http } from "viem";
import { base } from "viem/chains";

async function prepareWithdrawal(account: Address, marketId: Hash) {
  const client = createPublicClient({ chain: base, transport: http() });
  const block = await client.getBlock();
  const positionData = await fetchMidnightAccrualPosition(client, {
    marketId,
    user: account,
    blockNumber: block.number,
  });
  const marketData = positionData.market;
  const assets = 1_000_000n;
  const maxUnits = 1_100_000n;
  // Quote the unit ceiling: fees come out of the proceeds, so fills sized to the net
  // assets could not deliver them.
  const quote = await new MidnightApi().fetchBookQuote({
    marketId,
    side: "bids",
    units: maxUnits,
    taker: account,
  });
  const plan: TransactionPlan = await prepareMidnightTakeWithdraw(client, {
    chainId: base.id,
    account,
    marketData,
    positionData,
    now: block.timestamp,
    target: { type: "assets", assets, maxUnits },
    takeableOffers: quote.data.takeableOffers,
  });
  // Simulate, then send in order from plan.account on plan.chainId.
  return buildTransactions(plan);
}
```

`prepareMidnightMakeBorrow` publishes caller-created PriceRatifierV1 or RateRatifierV1 sell offers
without supplying collateral or borrowing immediately. It needs no token approval or root
signature. See the [TransactionPlan guide](src/transactionPlan/README.md#midnight-maker-borrow-offers)
for a tree example, offline restoration, and which authorizations persist.

`prepareMidnightMakeLend` publishes caller-created buy offers without moving loan tokens.
Midnight core pulls the maker's tokens when someone fills the offers, so the plan may add a
core token approval for the offered and reserved budget. It never approves the bundle to spend
tokens or uses native ETH. See the [TransactionPlan guide](src/transactionPlan/README.md#midnight-maker-lend-offers)
for a tree example and the lifetime of the approval and grants.

`prepareMidnightMakeWithdraw` publishes caller-created PriceRatifierV1 or RateRatifierV1
reduce-only sell offers against existing maker credit. It does not withdraw funds or
decrease credit on publication. See the [TransactionPlan guide](src/transactionPlan/README.md#midnight-maker-withdrawal-offers)
for a tree example, offline restoration, and which authorizations persist.

`prepareMidnightMakeRepay` publishes caller-created PriceRatifierV1 or RateRatifierV1
reduce-only buy offers against existing maker debt. It may add a core token approval for
later fills but does not repay debt or move tokens on publication. See the
[TransactionPlan guide](src/transactionPlan/README.md#midnight-maker-repayment-offers)
for a tree example, offline restoration, and which approvals and authorizations persist.

`prepareMidnightSupplyCollateralMakeBorrow` supplies collateral and activates the maker's
PriceRatifierV1 or RateRatifierV1 sell-offer root in one bundle. It does not fill an offer,
create debt, or disburse loan assets. Collateral indexes are zero-based positions
in ascending collateral token address order. See the [TransactionPlan guide](src/transactionPlan/README.md#midnight-collateral-backed-maker-borrow-offers)
for a tree example, wrapped-native funding, and which approvals and authorizations persist.

`prepareMidnightSupplyBlueMakeLend` parks loan assets on Blue for the maker's BlueBuyCallback
and activates the maker's lend-offer root in the same bundle, without filling an offer. See
the [TransactionPlan guide](src/transactionPlan/README.md#midnight-blue-backed-maker-lend-offers)
for the callback-bound tree, offline restoration, and persistent approvals and authorizations.

`prepareMidnightRepayWithdrawCollateral` takes the sender's market and position snapshots from
the same block.
Use `repay: { type: "assets", assets }` for an exact repayment (zero for a collateral-only
withdrawal), or `repay: { type: "full", maxBuyerAssets }` to close the debt under a finite cap.
Both amounts are in the loan token's smallest units. Withdrawals are optional and go to the
sender unless you set `collateralReceiver`. There are no offer fills, referral fees, or signature
requests. The bundle requires allowance for the full pull even if you provide `nativeAmount`
in wei for a wrapped-native loan, plus a standalone authorization if not already granted.
If allowance is insufficient, the plan requests an unlimited (`maxUint256`, subject to
`MAX_TOKEN_APPROVALS`) ERC-20 approval to MidnightBundlesV2. Once granted, the approval does
not expire with the plan.
See the [TransactionPlan guide](src/transactionPlan/README.md#midnight-repayment-and-collateral-withdrawal)
for a repayment example, collateral indexes, oracle prices, and expiry defaults.

`prepareMidnightCancelOffers` takes `account` and a nonempty list of distinct 32-byte `groups`,
fixed on one `midnightCancelOffers` step with no approvals, authorization or signature requests.
One group builds a bare Midnight `setConsumed(group, maxUint128, account)`; two or more build one
Midnight core `multicall`. It never targets MidnightBundlesV2, and `account` or a Midnight-authorized
operator must send it. `expiresAt` is plan metadata only, not an onchain deadline.

`prepareVaultV2ForceRedeem` takes `vaultAddress` and top-level `shares`, with no snapshot.
Caller-supplied `deallocations[].assets` and `shares` are fixed on one `vaultV2ForceRedeem` step
with no approvals or signature requests. It accepts neither `supportSignature` nor `deployless`.
`expiresAt` is plan metadata only, not an onchain deadline.

`prepareVaultV2Deposit` and `prepareVaultV2Withdraw` take one `vault: AccrualVaultV2` snapshot.
`prepareVaultV1MigrateToV2` takes `sourceVault: AccrualVault` and `targetVault: AccrualVaultV2` snapshots.

Preparers with token authorization default to `supportSignature: false`. With `true`, ERC-2612 tokens use permits and other
tokens fall back to direct approval; no Permit2 or fetch requests are generated. Callers fetch
snapshots before preparation. Builders return plain SDK transactions without step IDs or kinds.

When existing allowance is insufficient, withdrawal, redemption and migration plans request an unlimited (`maxUint256`)
ERC-2612 vault-share permit or direct share approval. The quote's `requiredShareAllowance` remains
the minimum needed for that exit; later exits reuse sufficient allowance without a
new signature. Deposit asset permits must instead sign the exact pull amount, not an unlimited
value. Finite format-2 withdrawal permits that cover the quoted minimum allowance remain valid;
this finite-permit compatibility does not apply to force-withdraw plans.

Deposit and migration plans accept `slippageTolerance`, which sets their on-chain maximum share price.
`vaultV1Withdraw` and `vaultV2Withdraw` plans also accept optional WAD-scaled `slippageTolerance`
(`1e18` = 100%), but use it only for the share-allowance quote. It defaults to 3 bps; `0n` disables
the buffer. Vault V1 snapshots with `lostAssets` use the vault's loss clamp instead of adding a buffer.
These withdrawals have no on-chain share-price or maximum-shares bound, so a price drop before
inclusion can burn more shares than quoted.

`vaultV1InKindRedeem` and `vaultV2InKindRedeem` are also asset-denominated, with no on-chain share-price or maximum-shares
bound. A price drop before inclusion can burn more shares than quoted.
Each preparer takes one caller-fetched `vault` snapshot (`AccrualVault` for V1, `AccrualVaultV2`
for V2) and no `deployless` option.
V1 and V2 prepare and stored in-kind quantities use `assets`; builders translate to the stable entity/ABI
`amount`. Share approvals store `shares`, while ERC-2612 typed data retains `value`.

Use `prepareVaultV2ForceWithdraw` with one caller-fetched `vault: AccrualVaultV2` snapshot for a
penalty-inclusive asset exit; it accepts no `deployless` option. Prepare and stored `assets`
include the penalty. Optional `slippageTolerance` derives the stored on-chain `minSharePriceE27`
floor from the snapshot, using the entity default when omitted; plans accept no raw floor override.
Share allowances and permits target VaultExitBundlesV1, and any permit
must be unlimited (`maxUint256`).

`prepareVaultV2ForceRedeem` takes `vaultAddress`, top-level `shares`, and ordered deallocations
with `assets`. It creates a native vault multicall with no `supportSignature` or `deployless`
option. Stored inputs retain `vault` and `redeem.shares`; the entity method is unchanged.

Use `prepareVaultV2Redeem(client, { shareToken, chainId, account, shares, supportSignature })`
to burn exactly `shares`; pass the account's share balance for a full redemption.
`supportSignature` defaults to `false` (direct approval); `true` uses an ERC-2612 share
permit when allowance is insufficient. No Permit2 is used. Exact-share redemption needs
no quote: `shareToken: Token` is required, but an address-only `new Token({ address })` is sufficient.
With an address-only token, preparation checks the vault's configured liquidity adapter only on
chains with a registered Midnight adapter factory, and fetches accrued vault state only for a
recognized Midnight adapter. Pass an `AccrualVaultV2`
snapshot to skip those reads. Redemption sets no minimum assets received and accepts
neither `slippageTolerance` nor `deployless`.
Plans are serializable data; `buildTransaction` and `buildTransactions` return plain
frozen SDK transactions without step `id` or `kind` fields.

```typescript
import {
  buildTransactions,
  getPendingSignatureRequests,
  applySignatures,
  type TransactionPlan,
} from "@morpho-org/morpho-sdk";
import type { WalletClient } from "viem";
import { signTypedData } from "viem/actions";

async function finalize(wallet: WalletClient, plan: TransactionPlan) {
  const signatures = await Promise.all(
    getPendingSignatureRequests(plan).map(async ({ id, typedData }) => ({
      id,
      signature: await signTypedData(wallet, { ...typedData, account: plan.account }),
    })),
  );
  return buildTransactions(applySignatures(plan, signatures));
}
```

Parsing, inspection and builders reverify stored signatures offline against their requests and
actions. Permits bind owner, token, spender, value, nonce, deadline and chain; Morpho authorizations
bind owner, authorized address, nonce, deadline and chain, not operation amounts, markets or referral
fees/recipients. Integrators must protect those unsigned fields and check that the plan matches their
intent. Empty signature input still validates all requests and returns the original plan; omitted
IDs retain their existing signatures. Supplied IDs can replace invalid stored signatures, but every
replacement is verified.

### Import paths

Protocol-specific names are qualified in shared facades, for example `fetchBluePosition` and `fetchMidnightPosition` from `@morpho-org/morpho-sdk/fetch`. Canonical raw upstream names remain available under `/blue/{abis,addresses,constants,entities,errors,fetch,types,utils}` and `/midnight/{abis,constants,entities,errors,fetch,types,utils}`.

See the [documentation](https://docs.morpho.org/developers/sdks/morpho-sdk/) for the full API:
native wrapping, Vault V2 BluePublicAllocator reallocations, borrow-position migration, vault V1 →
V2 migration, force withdraw/redeem, and Midnight maker flows.

## Architecture

```mermaid
graph LR
    MC["client.morpho<br/>(morphoViemExtension)"]

    MC -->|.midnight| MN1
    MC -->|.blue| MM1
    MC -->|.vaultV2| MV2
    MC -->|.vaultV1| MV1

    subgraph VaultV1 Flow
        MV1[MorphoVaultV1]
        MV1 --> V1D[vaultV1Deposit]
        MV1 --> V1W[vaultV1Withdraw]
        MV1 --> V1R[vaultV1Redeem]
        MV1 --> V1IKR[vaultV1InKindRedeem]
        MV1 --> V1M[vaultV1MigrateToV2]

        V1D --> VBV1[VaultBundlesV1]
        V1W --> VBV1
        V1R --> VBV1
        V1M --> VBV1
        V1IKR -->|direct call| VEB[VaultExitBundlesV1]
    end

    subgraph VaultV2 Flow
        MV2[MorphoVaultV2]
        MV2 --> V2D[vaultV2Deposit]
        MV2 --> V2W[vaultV2Withdraw]
        MV2 --> V2R[vaultV2Redeem]
        MV2 --> V2IKR[vaultV2InKindRedeem]
        MV2 --> V2FW[vaultV2ForceWithdraw]
        MV2 --> V2FR[vaultV2ForceRedeem]
        V2ALLOC[Vault V2 allocator] --> V2MR[vaultV2MidnightRedeem]
        V2ALLOC --> V2MC[vaultV2MidnightCancel]
        V2ALLOC --> V2ML[vaultV2MidnightMakeLend]

        V2D --> VBV1
        V2W --> VBV1
        V2R --> VBV1
        V2IKR -->|direct call| VEB
        V2FW -->|direct call| VEB
        V2FR -->|multicall| V2C[VaultV2 Contract]
        V2MR -->|deallocate| V2C
        V2MC -->|setConsumed| MNA[MidnightAdapter]
        V2ML -->|setIsSubRatifier if needed| MNA
        V2ML -->|setIsRootRatified| MNRR[AdapterRateRatifierV1] --> MNMP[Midnight mempool]
        MNAE[MorphoVaultV2MidnightAdapter] --> V2MO[midnightAdapterBuy / midnightAdapterSell]
        V2MO --> MNAB[MidnightAdapterBundlesV1]
    end

    subgraph Midnight Flow
        MN1[MorphoMidnight]
        MN1 --> MNT[fixed-rate taker actions]
        MN1 --> MNM[maker offer submission]
        MN1 --> MNR[repayWithdrawCollateral]
        MN1 --> MNP[ERC-20 collateral supply / redeem]
        MN1 --> MNS[native collateral supply]
        MN1 --> MNCB[collateral batches]
        MNT --> MNB2[MidnightBundlesV2]
        MNM --> MNB2
        MNR --> MNB2
        MNS --> MNB2
        MNP --> MNC[Midnight]
        MNCB -->|multicall| MNC
    end

    subgraph Blue Flow
        MM1[MorphoBlue]
        MM1 --> M1S[supply]
        MM1 --> M1SC[supplyCollateral]
        MM1 --> M1B[borrow]
        MM1 --> M1SCB[supplyCollateralBorrow]
        MM1 --> M1R[repay]
        MM1 --> M1WC[withdrawCollateral]
        MM1 --> M1RW[repayWithdrawCollateral]
        MM1 --> M1W[withdraw]
        MM1 --> M1M[refinance]
        MM1 --> M1WBC[withdrawBuyCallback]

        M1S --> BBV1[BlueBundlesV1]
        M1SC --> BBV1
        M1B --> BBV1
        M1SCB --> BBV1
        M1R --> BBV1
        M1WC --> BBV1
        M1RW --> BBV1
        M1W --> BBV1
        M1M --> BBV1

        M1WBC -->|direct call| MB[Morpho Blue]
        BBV1 -.->|reallocate / allocateFromIdle| BPA[Blue Public Allocator]
    end


    subgraph Shared
        REQ[getRequirements]
    end

    MV1 -.->|approval / permit| REQ
    MV2 -.->|approval / permit| REQ
    MM1 -.->|approval / permit / authorization| REQ
    MN1 -.->|approval / authorization| REQ

    style VBV1 fill:#e8f5e9,stroke:#4caf50
    style BBV1 fill:#e8f5e9,stroke:#4caf50
    style VEB fill:#fff3e0,stroke:#ff9800
    style V2C fill:#e3f2fd,stroke:#2196f3
    style REQ fill:#f3e5f5,stroke:#9c27b0
    style BPA fill:#fff9c4,stroke:#f9a825
```

## Development

Link this package to your app for local debugging:

```bash
# In this morpho-sdk project
bun run build
bun link
```

```bash
# In your other project
bun link @morpho-org/morpho-sdk
```

Contribute from the monorepo root. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for setup, checks, and package workflow. Report vulnerabilities through [SECURITY.md](../../SECURITY.md).

## License

MIT. See [LICENSE](./LICENSE).
