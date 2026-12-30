# ADR-2026-11-25: Leverage actions on ZeroExLeverageBundlesV1 with SDK-owned swap limits

| Field      | Value |
| ---------- | ----- |
| **Date**   | 2026-11-25; revised 2026-11-30 and 2026-12-02 |
| **Author** | @Foulks-Plb |
| **Scope**  | Packages and target versions: `morpho-sdk` next minor (10.x), `morpho-ts` next minor, `evm-simulation` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

ZeroExLeverageBundlesV1 lets a Morpho Blue borrower lever up, repay debt with collateral and close a
position in one transaction, swapping through 0x AllowanceHolder. The contract enforces only the
limits its caller signs: an input cap, an output floor, a maxLtv checked against the market oracle,
and a deadline. It does not decode the 0x calldata, never compares the swap price with any reference,
disables its LTV check for `maxLtv = type(uint256).max`, and executes every public-allocator
reallocation whose loan token matches, paying its penalty to the vault named. A call with loose limits
can therefore lose most of a levered user's equity and still succeed.

The limits the bundle does enforce have to be chosen off chain, in the code that builds the call. This
record sets the SDK's rules for them: swap bounds taken from the 0x quote, LTV and reallocation limits,
and checks on the route; it sets no bound on the swap's price, which stays with the quote (see Accepted
price exposure). The Actions API builds
every executable call with an exactly pinned official SDK and has its attestor re-derive the result, so
the SDK's limit rules become the rules every Morpho surface enforces. The SDK also has to stay pure and
synchronous, with `viem` as its only peer dependency, while consuming a third-party quote and a Settler
address that 0x rotates.

The reference contract is morpho-org/bundles main at `12a39e7`; every contract citation below is at
that revision. The bundle has no official deployment yet. The product owner made fifteen decisions that
shape this record:

- On Close: « Supprime le mode sell all, je veux que le mode keepCollateral. » ("Remove the sell-all
  mode, I want the keepCollateral mode.")
- On the bundle address: « à la fin l'adresse sera dans la registry donc pas besoin de
  checker, pour le moment tous les tests doivent tourner le bundle déployé uniquement dans les tests
  car le bundle n'a pas encore été déployé officiellement » ("in the end the address will be in the
  registry, so no need to check; for now every test must run the bundle deployed only in the tests,
  because the bundle has not been officially deployed yet").
- On quote validation: « Choisis l'option 3, vérifie les éléments les plus importants,
  en essayant d'avoir le plus possible de vérifications pour la sécurité du swap, avec une solution qui
  scale. » ("Choose option 3: check the most important elements, with as many checks as possible for
  the swap's safety, in a solution that scales.") Run against ten recorded 0x quotes on Base and
  Ethereum mainnet, a decoder that allowlists Settler actions refused five of them: three `SELECT`
  routes, one wstETH wrap made through a `BASIC` action, and one `UNISWAPV3_VIP` route with an empty
  `AllowedSlippage`. Those refusals blocked exits as well as entries, and the list would need an SDK
  release for every new 0x action.
- On the reference price: « Tu peux supprimer le price reference blocker dans le sdk, cela sera coté
  produit avec un simple warning. » ("You can remove the reference-price blocker from the SDK; it will be
  a simple warning on the product side.")
- On slippage: « Le fetch accepte 10 % de slippage, les builders 5 %. aligne sur 10% partout dans le
  fetch et le builder » ("The fetch accepts 10% slippage, the builders 5%; align on 10% everywhere, in
  the fetch and the builder").
- On the Settler check: « uniqueent dans la simualtion evm et pas dans le getLEverageData() » ("only in
  the EVM simulation, not in getLeverageData()").
- On Delever's floor: « Gardons directement le `minBuyAmount` fourni par 0x comme `minRepayAssets`, sans
  le recalculer. Cela permet d'avoir une seule source de vérité et d'éviter les écarts d'arrondi. »
  ("Keep the `minBuyAmount` 0x provides as `minRepayAssets` directly, without recomputing it. That gives
  one source of truth and avoids rounding gaps.") He asked only that it respect the user's slippage and
  be above zero.
- On a Settler change after the simulation: « Oui le risque est accepté pour: Risque résiduel sur le
  Settler avec le changement si il arrive après la simualtion, ne fait aucun changement. tant que la
  verification est bien faite coté simulation. » ("Yes, the risk is accepted for the residual Settler
  risk when the change happens after the simulation; make no change, as long as the check is done in
  the simulation.")
- On Lever's price: « Implemente un blocker (revert) de transaction si le prix diffère de plus de 15% par
  rapport à l'oracle price uniquement sur leverage et pas sur deleverage. » ("Implement a transaction
  blocker if the price differs from the oracle price by more than 15%, only on leverage and not on
  deleverage.") And then: « Protege et bloque uniquement le cas defavorable » ("Protect and block only
  the unfavorable case.") The bundle has no oracle check, so the blocker is an SDK refusal before the
  transaction is built, and it refuses only a price unfavorable to the user.
- On calldata decoding and the oracle: « ok fais le: décodage AllowanceHolder non bloquant, décodage
  Settler tolérant (un échec de décodage ne bloque pas, une incohérence décodée bloque), et la protection
  économique contre l'oracle comme contrôle principal, dans le SDK et dans l'attestor. » ("OK, do it:
  non-blocking AllowanceHolder decoding, tolerant Settler decoding (a decode failure does not block, a
  decoded inconsistency blocks), and the economic protection against the oracle as the primary control,
  in the SDK and in the attestor.") It answers a review concern about coupling: a 0x calldata upgrade
  must not break the flow, because the bundle's signed input cap and output floor bound the swap anyway.
  He then narrowed the oracle part: « oui ne fait rien coté backend, l'implementation est juste coté
  SDK » ("yes, do nothing on the backend side, the implementation is only on the SDK side"), so the
  attestor does not recompute the deviation. Shown that tolerant AllowanceHolder decoding leaves the
  official-Settler check unable to run on undecodable calldata, and offered a strict AllowanceHolder
  layer or a blocking simulation instead, he chose the blocking simulation: « Je choisis B. » ("I choose B."): the SDK
  decodes tolerantly, and the simulation fails when it cannot read the `operator`.
- On grants: approvals to the leverage bundle are unlimited (« Tu peux approve infinite »), and the
  Morpho authorization of the bundle persists like them.
- On integrator-registered bundles: asked whether to restrict the leverage exceptions (no bundle code
  check, unlimited approvals and tolerant 0x decoding) to bundle addresses shipped in the SDK registry,
  he answered « 1. oui » ("1. yes"). An address an integrator registers gets the default rules.
- On the simulation's Settler check: "The Settler verification in the EVM simulation should
  be non-blocking. If the verification fails, it should only emit a warning and allow the simulation to
  proceed." Every Settler check in the simulation becomes a warning, for shipped and integrator-registered
  bundles alike; this supersedes the simulation failing when it cannot read the `operator`.
- On reallocation vaults and tighter price bounds: « 1, les le front end qui met cette
  liste. 2, c'est interressant ne faisons rien pour le moment mais a garder pour plus tard. » ("1, the
  front end sets this list. 2, it's interesting; let's do nothing for now but keep it for later.") The
  integrator supplies the vaults a Lever reallocates from, and a caller-tightened oracle deviation,
  per-pair slippage and a security note on showing the deviation are deferred.
- On a Close's sell side: « Oui pour A ne bloque rien coté SDK, c'est coté produit qu'il y
  aura des warning » ("Yes to A, block nothing on the SDK side; the warnings will be on the product
  side"). A Close never refuses on its oracle deviation, and its sale is bounded only by the
  position's collateral.

## Decision

The SDK builds leverage calls only through three Blue methods whose swap bounds come from the 0x quote
and the caller's slippage alone; the 0x Settler is checked against the registry only by the
evm-simulation verifier, before signing, and a failed check is a warning that does not stop the simulation. The SDK fixes every execution
limit itself and takes from the caller only the intent, the quote, the slippage and the market data. It
takes no reference price. Its primary economic control is the comparison of each swap's worst signed
price with the market oracle: a Lever more than 15% unfavorable is refused, and an exit exposes its
deviation for the product to confirm. For a bundle shipped in the registry it decodes 0x calldata tolerantly: a layer that does not
decode is flagged, not refused, and a decoded inconsistency is refused. For an integrator-registered
bundle it decodes strictly.

**Public surface (additive, semver minor).**

| Blue method | Pure builder | Entry point | Quote |
| --- | --- | --- | --- |
| `lever` | `blueLever` | `zeroExLeverageBundlesV1Lever` | exact output (buy) |
| `delever` | `blueDelever` | `zeroExLeverageBundlesV1Delever` | exact input (sell) |
| `close` | `blueClose` | `zeroExLeverageBundlesV1Close` | exact output with debt, none without debt |

Signatures, all additive exports of `@morpho-org/morpho-sdk`. `leverageData` is the one-block snapshot
`getLeverageData` returns; every action and builder takes it unmodified. Close is the only input whose
`quote` may be omitted, and only for a position without debt.

```ts
// client.morpho.blue(marketParams, chainId)
getLeverageData(params: { readonly userAddress: Address; readonly vaultAddresses?: Iterable<Address>; readonly blockNumber?: bigint }): Promise<BlueLeverageData>;
lever(params: { readonly userAddress: Address; readonly txOrigin?: Address; readonly leverageData: BlueLeverageData; readonly quote: ZeroExQuote; readonly slippage: bigint; readonly collateralAssets: bigint; readonly loanAssets: bigint; readonly reallocationOptions?: Omit<VaultV2BluePublicAllocatorOptions, "timestamp"> } & ReferenceTimestampParams): LeverageActionOutput<BlueLeverAction>;
delever(params: { readonly userAddress: Address; readonly txOrigin?: Address; readonly leverageData: BlueLeverageData; readonly quote: ZeroExQuote; readonly slippage: bigint } & ReferenceTimestampParams): LeverageActionOutput<BlueDeleverAction>;
close(params: { readonly userAddress: Address; readonly txOrigin?: Address; readonly leverageData: BlueLeverageData; readonly quote?: ZeroExQuote; readonly slippage: bigint } & ReferenceTimestampParams): LeverageActionOutput<BlueCloseAction>;

interface LeverageActionOutput<TAction extends BaseAction> {
  readonly getRequirements: () => Promise<readonly Readonly<Transaction<ERC20ApprovalAction | BlueAuthorizationAction>>[]>;
  readonly buildTx: () => Readonly<Transaction<TAction>>;
}

// Pure builders: market is { chainId: number; marketParams: MarketParams }, args the entity method's inputs
// without now; a Lever takes planned reallocations instead of reallocationOptions.
function blueLever(params: BlueLeverParams): Readonly<Transaction<BlueLeverAction>>;
function blueDelever(params: BlueDeleverParams): Readonly<Transaction<BlueDeleverAction>>;
function blueClose(params: BlueCloseParams): Readonly<Transaction<BlueCloseAction>>;

type ZeroExLeverageSwapKind = "lever" | "delever" | "closeKeepCollateral";
function fetchZeroExQuote(params: { readonly chainId: number; readonly kind: ZeroExLeverageSwapKind; readonly marketParams: Pick<MarketParams, "loanToken" | "collateralToken">; readonly userAddress: Address; readonly txOrigin?: Address; readonly amount: bigint; readonly slippage: bigint; readonly apiKey: string; readonly fetch?: typeof fetch; readonly signal?: AbortSignal }): Promise<ZeroExQuote>;
function computeCloseInterestBuffer(leverageData: BlueLeverageData): bigint;
function validateZeroExQuote(params: { readonly quote: ZeroExQuote; readonly kind: ZeroExLeverageSwapKind; readonly chainId: number; readonly marketParams: Pick<MarketParams, "loanToken" | "collateralToken">; readonly userAddress: Address; readonly txOrigin?: Address; readonly maxSwapInput: bigint }): ValidatedZeroExSwap;
```

- `client.morpho.blue(marketParams, chainId)` gains `getLeverageData({ userAddress })`, named like
  `getMarketData`, `getPositionData` and `getData`. It reads market, position, oracle price, IRM borrow
  rate, AllowanceHolder code and vault
  flows and penalties at one block, and returns that block's number and timestamp and its source `chainId`, so the quote fetch
  and the build use the same values without a second read. The entity also gains `lever`, `delever`
  and `close` with the existing lazy shape: `getRequirements()` returns the prerequisites, sent
  before, and `buildTx()` is synchronous and encode-only. Nothing is sent after the action. No separate
  leverage entity or extension is added.
- `fetchZeroExQuote` fetches the 0x allowance-holder quote for an action with the caller's API key:
  taker the bundle, recipient the bundle, txOrigin the caller's `txOrigin` (the sender of the outer
  transaction, such as a Safe owner or an ERC-4337 bundler), defaulting to the user, `buyAmount` for exact output and
  `sellAmount` for exact input, and the caller's slippage. It is the one way the Actions API and apps
  get a quote; its result still goes through the validator, and builders stay pure and never fetch.
- `validateZeroExQuote` turns a raw quote into a branded validated swap; builders take the raw
  `ZeroExQuote` and run the same validation themselves (see Quote validation).
- Builders return a frozen transaction and its action metadata, and no simulation limits. A caller
  builds the leverage simulation input from its own intent and the quote it passed to the builder,
  never from the transaction being checked (see Simulation).
- No-swap exits are the existing Blue methods: `repay` and `supplyCollateral` reduce risk, and
  `repayWithdrawCollateral` leaves the position. No leverage-specific exit is added.

**Quote validation.** `validateZeroExQuote` checks the boundaries of the 0x route and does not
allowlist its Settler actions, so a route through an action the SDK has never seen builds when these
checks pass. It has two kinds of check, and each failure throws its own `ZeroExQuoteError`.

Envelope checks read no decoded calldata and are always strict:

- **Outer call.** The transaction goes to AllowanceHolder at its Cancun address with zero value.
- **Request consistency.** The quote's chain, taker, txOrigin (the supplied `txOrigin`, defaulting to
  the user), sell token, buy token and quote type equal what the SDK requests for the action, and its
  sell and buy amount fields are present. `validateZeroExQuote` caps the amount AllowanceHolder may pull
  at `maxSwapInput`, the largest amount of the sell token the action lets the swap spend. A `ZeroExQuote`
  records the slippage it was fetched with (`quote.slippage`), and each builder refuses a quote whose
  slippage differs from the caller's, which is itself at most 10%. The quote sets the swap amount of a
  Lever (its buy amount) and of a Delever (its sell amount), within the caps above. For a Close with debt
  the builder requires the buy amount to equal exactly the position's debt accrued to the data's block
  timestamp plus `computeCloseInterestBuffer(leverageData)`, the amount `fetchZeroExQuote` requests. The
  buffer is at least 1 wei whenever there is debt, a zero-rate market included. Any other amount refuses
  under `LeverageLimitError`: `LeverageCloseBuyAboveDebtError` above it, `LeverageCloseFloorNotAboveDebtError`
  below it.
  `fetchZeroExQuote` refuses a 0x response whose amount differs from the requested `amount` with
  `ZeroExQuoteMalformedResponseError`, under `ZeroExQuoteError`; no later SDK step sees that request. A quote built outside `fetchZeroExQuote` carries whatever
  slippage it states: for an exact-output quote nothing in the response proves it, and the signed
  `maxSellAmount` is bounded only by the caps above.
  The quote's recipient is checked only through a decoded non-empty `AllowedSlippage`.

Decoded checks run on each calldata layer that decodes. Decoding is tolerant: a layer that fails to
decode does not throw, and the validated swap records it in `undecodedLayers` (`"allowanceHolder"`,
`"settler"` or both, empty when both decode), which builders return in the action metadata. A layer
that decodes must pass every check on it, and a decoded value that disagrees throws. When the
AllowanceHolder layer does not decode, the Settler layer inside it is not reached and both are
recorded.

- **AllowanceHolder layer.** The data decodes as `exec(operator, token, amount, target, data)`. Then
  `operator` and `target` are equal, `token` is the action's swap input token, and `amount` equals the
  quote's sell amount: `maxSellAmount` for an exact-output quote, `sellAmount` for an exact-input
  quote. Any other amount, even a smaller one, throws `ZeroExQuoteSellAmountMismatchError`. The
  validator does not check that `target` is an official Settler or that the 0x registry is unpaused;
  only the evm-simulation verifier does, as a warning (see Simulation).
- **Settler layer.** The inner `data` decodes as the Settler's taker-submitted
  `execute(AllowedSlippage slippage, bytes[] actions, bytes32)`
  ([Settler.sol:120-133](https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/src/Settler.sol#L120-L133)).
  Inner data that decodes as another recognized Settler entry point, such as `executeWithPermit` or a
  metatransaction, is a decoded inconsistency and throws; data that decodes as no recognized entry
  point is a decode failure and is recorded. When `execute` decodes, its `AllowedSlippage` is checked:
  one whose `recipient`, `buyToken` and `minAmountOut` are all zero is empty and is accepted.
  Otherwise its `recipient` is the bundle, its `buyToken` is the action's output token, and its
  `minAmountOut` is at least the quote's own floor (`minBuyAmount` for an exact-input quote,
  `buyAmount` for an exact-output quote); a zero or lower minimum throws
  `ZeroExQuoteMinAmountOutMismatchError`. The Settler skips its final check only when `buyToken` and
  `minAmountOut` are both zero, and otherwise pays the recipient after checking `minAmountOut`
  ([SettlerBase.sol:105-128](https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/src/SettlerBase.sol#L105-L128),
  [ISettlerBase.sol:7-11](https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/src/interfaces/ISettlerBase.sol#L7-L11)).

The [leverage 0x calldata exception](../EXCEPTIONS.md#leverage-0x-calldata-tolerant-decoding) records
this rule's conditions in the SDK, and the
[leverage simulation Settler warnings exception](../EXCEPTIONS.md#leverage-simulation-settler-checks-as-warnings)
records the verifier's. Tolerant decoding applies only when the action's bundle is a ZeroExLeverageBundlesV1 address shipped
in the registry; with an integrator-registered bundle, a layer that does not decode refuses in the
validator and the builders, and the verifier adds a warning as below. For a shipped bundle, the same rule holds in
`validateZeroExQuote` and the builders: a decode failure on either layer never
throws and is flagged by the layer it left unchecked; a decoded inconsistency always throws (an
`operator` that differs from `target`, a token or amount mismatch, a non-empty `AllowedSlippage` whose
recipient is not the bundle, whose `buyToken` differs or whose `minAmountOut` is under the floor); and
the envelope checks stay strict. The evm-simulation verifier refuses none of these Settler cases: for either bundle, an
AllowanceHolder or Settler layer that does not decode adds a `ZERO_EX_SETTLER_UNVERIFIED` warning and the
simulation proceeds (see Simulation).

Accepted gap: when the Settler layer does not decode, nothing checks its `AllowedSlippage` or entry
point. Since the decision on the simulation's Settler check quoted in Context, the simulation's Settler checks only warn, so
nothing blocks an unofficial or paused Settler or undecodable AllowanceHolder calldata, whether or not
the caller runs the simulation: the simulation reports each as a `ZERO_EX_SETTLER_UNVERIFIED` warning,
which a signing service that rejects non-empty warnings refuses. The protections that block are the bundle's signed input cap and output floor (see What protects the swap beyond these checks),
the SDK-side decoding of every layer that decodes, and, for a Lever built by the SDK, the 15% oracle
refusal. The product owner accepted the undecoded-layer gap with it in view (decision quoted in
Context), so that a 0x calldata change does not stop leverage until an SDK release.

For an exact-input quote, the SDK refuses a `minBuyAmount` that is zero or below
`buyAmount × (1 − slippage)`, with a `ZeroExQuoteError`, because that quote does not respect the slippage
the user asked for. The comparison uses the same slippage the fetch sent to 0x, in whole parts per million (`slippagePpm`, rounded down), and rounds the
computed minimum down, so it adds no rounding gap of its own.

**Bounds.** For an exact-output quote, the swap input cap is the quote's `maxSellAmount` as is: Lever's
`maxSwapIn` and Close's `maxCollateralIn`. For an exact-input quote, Delever's `minRepayAssets` is the
quote's `minBuyAmount`, used as is, so the signed floor and 0x's own floor are one value with no
rounding gap. No oracle enters a bound, so no oracle can loosen one. The caller's
slippage, capped by the SDK's ceiling, is what 0x prices `maxSellAmount` with and what sets the exact-input floor.
The SDK takes no reference price. Apart from the Lever refusal under Oracle deviation below, it refuses
no build for its price. The slippage ceiling is the same for every
action; a refused Delever or Close points to the no-swap exits. The one-block data is an input the SDK cannot verify: pure builders trust it,
so callers must pass the unmodified `getLeverageData` result for the same chain. The market's own oracle is used to predict LTV and health,
because the contract and Blue check those with it, and for the oracle deviation.

**Oracle deviation.** The oracle comparison is the SDK's primary economic control. One exported helper,
`computeLeverageOracleDeviation`, used by every leverage builder, compares the
worst price an action signs with the market oracle price, in loan token per collateral token with
decimals normalized: `maxSwapIn / collateralToBuy` for a Lever, `minRepayAssets / collateralToSell`
for a Delever, and the exact buy target over `maxCollateralIn` for a Close with debt. It returns the
worst price, the oracle price and the deviation as a signed WAD fraction of the oracle price, positive
when the worst price is unfavorable to the user (above the oracle for a Lever, below it for an exit) and
rounded toward positive infinity, so an unfavorable deviation is never understated. A Close without
debt swaps nothing and has no deviation. When the one-block data holds no oracle price, because the
oracle call reverted, or holds a zero price, no comparison is possible, and neither maxLtv nor the worst-fill LTV and health checks can be derived:
Lever, Delever and a Close with debt each refuse with `LeverageOraclePriceUnavailableError`, whose
fallback for an exit is the no-swap exits, which need no price once the debt is repaid. A Close without
debt needs no price and builds. The exit's metadata gives its `oracleDeviation` a `status` of
`"measured"` with the values above, or `"noSwap"` for a Close without debt; no exit builds without a
measured deviation.

- **Lever.** The builder refuses with `LeverageOraclePriceDeviationError` only when the deviation is
  unfavorable by more than `LEVERAGE_MAX_ORACLE_DEVIATION` (15%): the user would pay that much more loan
  token per collateral token than the oracle. A worst price exactly 15% above the oracle builds, and a
  worst price below the oracle, however far, is favorable and never refused. The refusal compares exact
  bigint cross-products, not the rounded fraction.
- **Delever and Close.** No deviation refuses an exit, because a refused exit keeps the user exposed.
  The builders return the deviation in the action metadata, so the product can ask the user to confirm
  before signing. Morpho apps ask for one confirmation above 5% and a stronger one above 15%; those
  thresholds are app policy, not SDK constants.

This is not the removed reference-price check: the caller supplies no price, and the oracle is the
market's own. The builders read the oracle from the one-block data, so, like the LTV checks, their result
holds only for current, unmodified `getLeverageData` output. Neither the evm-simulation verifier nor the
Actions API attestor recomputes the deviation, as the product owner decided in Context: the SDK helper
and the builders are the whole implementation. The deviation is a refusal or a reported value, never a
bound: no oracle value enters a signed amount.

**Accepted price exposure.** Only the 0x quote limits the price a swap fills at. The oracle deviation
keeps a Lever's worst allowed price at most 15% above the market oracle, and reports an exit's
deviation without bounding it. For Lever and Delever, maxLtv also bounds the resulting position; for
Close, the exact-output quote's `maxSellAmount` comes from 0x and only the cap at the position's
collateral bounds what is sold: a Close never refuses on its oracle deviation, and warning the user is
the product's job (decision quoted in Context). The slippage ceiling limits the
slippage the SDK forwards to 0x, not how far the quote's `maxSellAmount` can exceed its estimate. So a
badly priced exit quote that passes validation builds and executes, and on a Close it can sell most of
the collateral. Every consumer that shows a leverage exit to a user, Morpho apps and integrators
alike, must make the exit's oracle deviation available to the user before signing and ask for
confirmation under its own thresholds; Morpho apps' 5% and 15% thresholds are one such policy. The SDK
reports no loss or equity value, so computing and showing them is the product's job. The product owner
accepted this exposure in the decisions quoted in Context.

**What protects the swap beyond these checks.** The bundle calls only its constant AllowanceHolder
([Z:42](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L42), [Z:393](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L393)). It approves AllowanceHolder for at most the signed input bound and resets the
approval after the call ([Z:392](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L392), [Z:399](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L399)). It then measures its own balances: more input spent
than the bound reverts with `ExcessiveInput` ([Z:403](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L403)), and less output received than the signed floor
reverts with `InsufficientOutput` ([Z:406-407](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L406-L407)). So a route that delivers less than the signed floor
to the bundle, through an empty `AllowedSlippage` or an action's own recipient, reverts and moves
nothing. A route can still send output above the floor somewhere else, and nothing caps or detects how
much. What holds is the user's result: it is never worse than the signed floor, and the route spends at most the signed input bound, from the bundle's own input only. The bundle
measures balance deltas ([Z:389-406](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L389-L406)), so a balance of the input token it already held counts
toward what the swap spends; it never lets the swap spend more than the signed bound.
These checks are the reference bundle's; a custom bundle registration relies on them only if its
deployment enforces the same checks, which the SDK does not verify.

**Values.** The maximum slippage is 10% for Lever, Delever and Close, the same in the quote fetch and the builders; the Lever oracle deviation limit is 15% unfavorable, and exits have none; the deadline is the block timestamp plus 1 hour; each
reallocation's penalty rate is at most 1%; the Close interest margin is ×4. They are SDK constants and
change only through a reviewed SDK release.

**LTV.** maxLtv is set by the SDK for Lever and Delever, never `type(uint256).max`: the LLTV minus the
SDK's existing LLTV buffer for Lever, and for Delever the position's LTV with its debt accrued to the deadline at the data block's oracle price, so a position past the buffer
can still reduce risk. For Delever the worst fill is computed with the same debt accrued to the deadline,
so the comparison is like for like: a Delever never ends above the LTV of doing nothing until the
deadline. The worst fill must stay within it and must also pass Blue's health check at the
point the contract runs it, before any surplus is repaid. Close carries no maxLtv: the contract has none
for it. Builders return only the signed limits (amounts, swap cap, floor, maxLtv and deadline); the
SDK reports no worst-case loss or equity, which the product computes and shows. It does report the
oracle deviation (see Oracle deviation).

**Close.** A Close with debt keeps the remaining collateral. It buys exactly the debt plus an interest
buffer the SDK computes in loan-token units (debt × borrow rate from the data × the deadline window ×
the margin) with an exact-output quote, caps `maxCollateralIn` at the position's collateral, and leaves
the unsold collateral and any unused loan token with the user. The buffer is exported as
`computeCloseInterestBuffer(leverageData)`, so a caller fetches the Close quote with `amount` equal to
the position's debt accrued to the data's block timestamp
(`leverageData.position.accrueInterest(leverageData.block.timestamp).borrowAssets`) plus that buffer,
the only buy amount the builder accepts. The buffer is linear in the borrow rate at the data's block, so a
rate that jumps before execution can leave it short and the Close reverts at Blue's repay; the remedy is
rebuilding the Close from fresh data. A Close without debt withdraws all the
collateral with no swap and needs no quote. The Close intent has no mode.

**Reallocations.** `penaltyAssets` is the sum of each reallocation's penalty rounded up per entry. Each
reallocation must target the action's market exactly and come from a vault with a public-allocator flow
for that market at the data's block, with a penalty rate of at most 1%, and the reallocations together
move no more than the borrow. A Lever whose borrow
exceeds the market's liquidity at the data's block plus the reallocated assets refuses. The SDK keeps
no vault allowlist: the integrator chooses the vaults, passed directly or as the planner's input
(decision quoted in Context). The checks prove a flow for the market, not who runs the vault, so an
integrator that passes a vault it has not curated can pay that vault up to the 1% penalty on the
reallocated assets, an accepted residual risk.

**Safe by default.** Every limit the SDK sets is an SDK constant or a value it computes from the quote
and the one-block data, so an integrator cannot loosen it (the unmodified data is the trust assumption
above). None of them bounds the swap's price; that exposure is stated under Accepted price exposure. The caller passes only the intent (amounts), the quote, the
slippage and the one-block data, plus three optional inputs: `txOrigin`, the sender of the outer
transaction, which only selects the quote that is accepted and never changes the transaction;
`now`, which only the entity methods take: they refuse a deadline already past against `now`, or
the device clock when it is omitted, and never set the deadline from it. The pure builders read no
clock and make no expiry check, so a direct builder call past its deadline is refused only onchain,
where the bundle reverts; and, for a Lever,
`reallocationOptions`, which steer which vaults the planner draws from. Slippage above the SDK's maximum refuses before the quote is
fetched. The SDK fixes the maximum slippage, the Lever oracle deviation limit, maxLtv, the deadline window and the reallocation
rules, with no option for any of them: whatever `reallocationOptions` sets, `maxPenalty` included, no
reallocation above the 1% penalty ceiling or outside the reallocation rules is ever built. Market eligibility, market classes, size caps and the confirmations
shown for an exit's oracle deviation are consumer policy, not SDK concerns.

**No override.** Invariants and hard ceilings are SDK constants, documented in JSDoc and the security
invariants table. No parameter, option, environment variable or subclass hook disables an invariant or
raises a ceiling; a caller input can only move within its bound. Changing a ceiling is a reviewed SDK
release that consumers adopt by changing their pin.

**Deferred.** Kept for later, not decided against (decision quoted in Context): an optional caller limit
that can only tighten the Lever oracle deviation below 15%, tighter slippage ceilings per market pair,
and a `SECURITY.md` line telling integrators to show the oracle deviation before signing. Until then
the constants under Values apply to every pair.

**Typed errors.** Every leverage-specific refusal is a named, exported class under one of three
abstract bases, so a caller can decide its fallback from the base alone; three existing classes are the only
refusals outside them: the two named at the end of this section, and `MissingContractCodeError`, which
`getRequirements()` throws for an integrator-registered bundle with no deployed code, before returning
any grant; its fallback is fixing the bundle registration:

- `ZeroExQuoteError`: the quote or its calldata is unusable; fetch a new quote. Covers a 0x response
  whose amount differs from the request (`ZeroExQuoteMalformedResponseError`), chain, token,
  quote-type, taker, txOrigin, value, target, recipient, buy-token, sell-amount and
  minimum-amount mismatches, an exact-input `minBuyAmount` of zero or below the slippage floor, and a
  decoded Settler entry point other than `execute`. For a shipped bundle, calldata that does not decode is
  recorded in `undecodedLayers`, not thrown; for an integrator-registered bundle it throws
  `ZeroExQuoteUndecodableCalldataError`, naming the layer. No builder and no
  simulation throws a Settler error: the simulation reports a Settler it cannot verify as a
  `ZERO_EX_SETTLER_UNVERIFIED` warning (see Simulation), whose `reason` gives the fallback. For `"paused"` and
  `"registryUnreadable"`, no quote clears it: exit without a swap (`repay`, `supplyCollateral`,
  `repayWithdrawCollateral`), or rebuild once 0x resumes swaps. For every other reason, request a new
  quote, and exit without a swap if it does not clear the warning.
- `LeverageLimitError`: the action is outside a bound; offer a no-swap exit, a smaller action or a new
  quote. Covers slippage above the SDK's maximum (`LeverageSlippageAboveLimitError`), a quote fetched with another slippage than the caller's
  (`LeverageQuoteSlippageMismatchError`), a Close buy amount other than exactly the accrued debt plus the buffer
  (`LeverageCloseBuyAboveDebtError`, `LeverageCloseFloorNotAboveDebtError`), a Lever whose worst price is more than 15% above
  the market oracle (`LeverageOraclePriceDeviationError`, carrying the quote price, the oracle
  price, the deviation and the maximum), a swapping action with no usable oracle
  price (`LeverageOraclePriceUnavailableError`, whose exit fallback is the no-swap exits), worst-fill LTV, Close input above collateral (`LeverageCloseInputExceedsCollateralError`), a borrow
  the market's liquidity cannot fund (`LeverageInsufficientLiquidityError`), and an unsupported chain.
  `LeverageWorstFillLtvError`'s `check` is `"maxLtv"` when the worst fill exceeds maxLtv and
  `"health"` when it fails Blue's mid-flow health check, and `"health"` when both fail, since the
  contract hits that check first. On Close, which signs no maxLtv, its type admits only `"health"`.
- `LeverageReallocationError`: the requested liquidity route is unsafe. Covers target market
  mismatch, a vault with no allocator flow for the market, a penalty rate above the 1% ceiling
  (`LeverageReallocationPenaltyAboveLimitError`), and liquidity beyond the borrow.

Input-shape errors are not refusals and stay outside the bases, because no base's fallback fits a
caller bug: an error that rejects an argument shape the caller builds, such as an unknown operation tag
or an amount that is not a `bigint`, extends `Error` beside the generic input-bound errors.
Reallocations run the shared Vault V2 reallocation validator first, and every error it throws stays an
input-shape error; a missing type check belongs inside that validator, after its entry-shape check and
before its bound checks. Only leverage policy checks, which compare a valid list with the action or
the market, run after it, under `LeverageReallocationError`. Before deriving any limit, each builder
refuses data read on another chain than the action's with `ChainIdMismatchError`, then checks the data's position with `validateAccrualPosition` against the action's market and borrower, as
Blue's repay and withdraw flows do; a mismatch throws `MarketIdMismatchError` or
`AccrualPositionUserMismatchError`, also input-shape errors. Two existing classes keep their meaning
outside the bases: a Delever repaying more than the debt raises `RepayExceedsDebtError` (fallback:
Close), and an expired deadline raises `ExpiredDeadlineError` (fallback: rebuild).

**Permissions.** This record adds a ZeroExLeverageBundlesV1 address shipped in the registry to the
bundles whose classic ERC-20 approvals request
the maximum allowed by `MAX_TOKEN_APPROVALS` when the current allowance is below the amount the action
pulls, with the existing per-token caps and zero-reset behavior. The leverage bundle takes no permit,
so this is its only approval path. The Morpho authorization of the bundle that Lever, Delever and Close
need is a `getRequirements()` prerequisite and persists after the action like the approvals; the SDK
returns no revoke. Both standing grants are safe at the reference revision because only the granting
account's own call can use them:

- The bundle pulls tokens in one place, Lever, from `msg.sender`, for the `collateralAssets` and
  `loanAssets` it is called with ([Z:89-94](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L89-L94)). Its one arbitrary call sends the 0x calldata to the
  constant AllowanceHolder ([Z:392-393](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L392-L393)), never to a token, so swap calldata cannot spend a user's
  allowance to the bundle.
- Every entry point acts on its caller's position: Lever, Delever and Close pass `msg.sender` as the
  position owner to Blue and to their callbacks ([Z:95-120](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L95-L120), [Z:140-156](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L140-L156), [Z:177-195](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L177-L195)), and the
  callbacks accept calls only from Blue ([Z:202](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L202), [Z:208](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L208), [Z:221](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L221)), which calls back only the
  contract that called it. So another account cannot make the bundle borrow against, withdraw from or
  repay a position whose owner authorized it.

A bug that broke either property would expose the user's whole balance of each approved token and every
Blue position of the user. Remaining grants are visible to allowance and authorization revocation tools,
and a grant already given stays live until the user revokes it, also if the SDK stops using that
deployment. An audit of the deployed bytecode is when this decision is revisited, not when the exposure
ends.

**Bundle address.** For a ZeroExLeverageBundlesV1 address shipped in the `morpho-ts` registry,
`getRequirements()` does not check that the address has code and throws no `MissingContractCodeError`
for it, under the
[leverage bundle registry code check](../EXCEPTIONS.md#leverage-bundle-registry-code-check) exception.
A shipped address is registered only after its runtime bytecode matches the build of `12a39e7` and S-31
passes on it. An address an integrator registers for ZeroExLeverageBundlesV1 gets none of the leverage
exceptions, as the product owner decided in Context: `getRequirements()` checks its code and throws
`MissingContractCodeError` when it has none, before returning any grant; its token approvals request
the exact amount the action pulls; and the 0x calldata of its flows is decoded strictly (see Quote
validation). Such an address with code still receives those exact approvals and the Morpho
authorization the action needs, as integrator configuration like any other registry entry. Every other
check on these flows is unchanged, including the AllowanceHolder code check at the data's block.

`morpho-ts` does not yet expose whether a registry value is shipped or integrator-registered, so the
implementation adds that distinction. Until the official deployment, no shipped registry entry points to
a leverage bundle, so the SDK's own tests deploy the bundle from the reference build on their fork. Tests
of the shipped path add that deployment to the shipped table through test code only, never through a
switch in published code; tests of the integrator path register it as an integrator would.

**Simulation.** `evm-simulation` gains Lever, Delever and Close operation types in the input-based form
of ADR-2026-10-22: the consumer gives the user's inputs (deposit and collateral to buy, collateral to
sell, and Close's position) and the quote. `simulate()` derives the expected collateral and debt
changes from chain state at the pinned block and checks no price against a reference. On the swap side, an exact-output swap's cap is the
supplied quote's `maxSellAmount` with no second slippage adjustment, and an exact-input swap's floor is
the supplied quote's `minBuyAmount`. It fails closed without a quote, except a Close whose decoded bundle call
carries no swap data and whose pinned debt is zero. For the approval allowlist of ADR-2026-10-22, each leverage
operation adds entries for the registered ZeroExLeverageBundlesV1 address to the allowlist that
combines every operation's derived entries with the caller's `limits.approvals`: the Morpho
authorization of the bundle for Lever, Delever and Close, and, for Lever only, token approvals to the
bundle derived from the operation's typed inputs, never from calldata: the collateral token when its
collateral deposit input is above zero, and the loan token when its loan-token deposit input is above
zero. Delever and Close add no token approval. A pending grant missing from the combined allowlist fails
closed, as ADR-2026-10-22 decides. Retention covers the bundle and AllowanceHolder for every operation
and, for a bundle call that carries swap data, the Settler the transaction calls and every Settler the
registry approves at the pinned block (the current one, and the previous one during rotation): none may
retain a net increase of the action's tokens above the
simulator's dust threshold. A balance already held before the call is not retention. When one of these
Settler sets is unknown, retention checks every address the verifier did resolve and the report does
not present the missing set as checked: with `exec` undecodable, the target is unknown and the
`"malformedSwapData"` warning records it; with the registry unreadable, the approved Settlers are
unknown and the `"registryUnreadable"` warning records it.

The verifier also runs the quote-validation checks, each failure being its own typed
`SimulationSafetyError` in `report.failures`, so `simulate()` returns a failed report instead of
throwing. The checks that read 0x calldata (Settler, input token, input amount, entry point and
`AllowedSlippage`) run on the `swapData` decoded from the simulated bundle call's arguments, not on the
separately supplied quote. Every 0x Settler check is a warning, never a failure, for a shipped and an
integrator-registered bundle alike (the product owner's decision on the simulation's Settler check, quoted in Context). Each of
these outcomes adds one `ZERO_EX_SETTLER_UNVERIFIED` warning to `report.warnings`, with `reason`, `txIdx`,
`operator` and `target` (both `null` when `exec` does not decode), and the simulation still runs
`eth_simulateV1` and every other check:

- `"malformedSwapData"`: the AllowanceHolder data does not decode as `exec`;
- `"operatorTargetMismatch"`: the decoded `operator` differs from `target`;
- `"notOfficial"`: the decoded `operator` is neither the registry's current taker Settler nor its
  previous one during 0x's dwell;
- `"settlerUndecodable"`: the Settler payload does not decode;
- `"paused"`: the registry is paused;
- `"registryUnreadable"`: the registry call reverts or returns data that does not decode.

A registry read that fails at the transport level or runs past the simulation deadline is not a warning:
`simulate()` returns a failed report (`ok: false`) with an `RpcTransportError`. A check that needs a
layer that did not decode is skipped, and the warning says why. Any other decoded value that disagrees
(input token, input amount, entry point, `AllowedSlippage`) still fails. The bundle
call's own arguments are always decoded strictly;
for a Delever, the `minRepayAssets` decoded from the bundle call must equal the supplied quote's
`minBuyAmount`, so a transaction signed with a lower floor is refused before execution even when the fill
at the pinned block is good; and its input amount must equal the supplied quote's sell amount, so a transaction built from a larger or
smaller quote is refused before execution. Spending less than that amount stays valid after execution. For every bundle call that carries swap data, whatever the pinned debt, the verifier re-reads the 0x
registry at the simulation block; it is the only place the SDK checks the Settler against it. A Close
whose decoded bundle call carries no swap data and whose pinned debt is zero makes no registry read, for
these checks or for retention, and adds no Settler warning. Every signing service must reject a
non-empty `report.warnings` before release, as the security invariants and the sender-outflow exception
require (the Actions API attestor is one), so it refuses these transactions, and the warning's `reason`
gives the fallback (see Typed errors). A `swapData` Settler that differs from the one the supplied quote names, even when
the registry accepts both during a rotation, is a separate quote-validation failure before execution;
its fallback is a rebuild from a new quote.


Every leverage check above applies only when the simulated transaction's `to` is the chain's registered
ZeroExLeverageBundlesV1 address; a transaction with the same calldata sent to any other contract fails
before execution. Wrapped execution, where the outer transaction goes to a Safe or the ERC-4337
EntryPoint, is outside this verifier's coverage: it fails like any other target, so a signing service
that relies on this verifier rejects it, and `txOrigin` support covers only the SDK's quote
acceptance. Request consistency is checked
on the supplied quote against the operation inputs, which carry the expected `txOrigin`, defaulting to
the user. The `swapData` bytes carry no destination or value,
and the `eth_simulateV1` backend returns logs and native-transfer logs, not call frames. So the verifier
takes its evidence for the internal swap call from the simulated logs: the input token's `Approval` with
the bundle as owner and AllowanceHolder as spender ([Z:392](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L392)), a `Transfer` of the input token out of
the bundle, and no native-transfer log from the bundle; it fails when that evidence is missing. For the
reference bundle this establishes the destination and value, because it always makes the call to its
constant AllowanceHolder with no value ([Z:42](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L42), [Z:393](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L393)). For a custom bundle registration the
forwarding is trusted, not verified.

Accepted consequence: `getLeverageData`, `validateZeroExQuote` and the builders read no Settler registry,
so an integrator that signs without running this simulation gets no check that the swap target is an
official Settler or that 0x has not paused it. The bundle then forwards the calldata to AllowanceHolder
with whatever `target` it names, and the bundle's input cap and output floor are the only protection
left. The Actions API runs the simulation before signing. This follows the product owner's decision on
the Settler check quoted in Context. A consumer that runs the simulation gets warnings, not refusals,
for a Settler it cannot verify.

Accepted residual risk: 0x can pause or rotate the Settler after the simulation has passed and before
the transaction executes. The SDK does not detect this and no onchain or SDK change is planned for it.
What bounds the loss is the bundle's signed input cap and output floor and the deadline, as for any
swap (see What protects the swap beyond these checks), not the user's slippage percentage. A Settler
paused after the simulation may still execute a transaction signed before the pause, and a rotation
leaves the previous Settler usable during 0x's dwell or makes the swap revert. The product owner accepted this risk on the condition that the simulation
check was in place. Since the decision on the simulation's Settler check quoted in Context, that check is warn-only: the
simulation reports an unofficial, paused or unreadable Settler and still passes. The protections left
against a Settler the registry does not vouch for are the bundle's signed input cap and output floor,
the Lever block above 15% unfavorable to the oracle, and the SDK-side decoding in
`validateZeroExQuote` and the builders.

**Chains.** Leverage is offered only on chains where the registry holds a bundle address (a verified
one for a shipped entry, or a custom registration) and AllowanceHolder is at its Cancun address with
code at the read block.

Not covered: the confirmations shown for an exit's oracle deviation, price warnings beyond it, choosing the markets offered, size caps, batching or sending
transactions, and any swap venue other than 0x.

## Invariants

- No Lever or Delever signs `maxLtv = type(uint256).max`; no Lever signs a maxLtv above the LLTV minus
  the buffer; no Delever signs a maxLtv above the position's LTV with its debt accrued to the deadline → tagged security-invariant property test
  over 6, 8 and 18 decimals.
- An exact-output cap equals the quote's `maxSellAmount`, an exact-input floor equals the quote's
  `minBuyAmount`, which is above zero and at least `buyAmount × (1 − slippage)`, and no oracle value
  changes either → tagged property test over
  generated quotes and oracle prices.
- No builder, validator or simulation input takes a reference price, and only a Lever refuses on price
  deviation, against the market oracle → a type test that no exported input names a reference price.
- A Lever whose worst price is more than 15% above the market oracle never yields a transaction, a Lever whose worst price is below the oracle is never refused on price, and no
  Delever or Close refuses on price but each reports its deviation; every builder uses the one helper →
  S-9's boundary cases.
- The market oracle feeds only LTV and health maths and the oracle deviation → review of the limits module and a test that
  changing it alone never changes a swap bound.
- No quote yields an SDK transaction unless it goes to AllowanceHolder with zero value. When its data
  decodes as `exec`, `operator` equals `target`, the token is the action's input token and the amount
  equals the quote's sell amount; when the inner data decodes as a recognized Settler entry point, it is
  `execute`. For a shipped bundle, in the SDK a layer that does not decode is recorded and flagged,
  never refused; for an integrator-registered bundle it refuses in the SDK. In the verifier, for either
  bundle, an undecodable layer and a decoded `operator` that differs from `target` add a
  `ZERO_EX_SETTLER_UNVERIFIED` warning; any other
  decoded mismatch is refused → S-5's tagged mutation and undecodable cases, each with a security-invariant row. The
  verifier enforces the same for the reference bundle; a custom bundle's forwarding is trusted, not
  verified.
- No simulation of a bundle call that carries swap data passes without a `ZERO_EX_SETTLER_UNVERIFIED` warning
  while the registry is paused or unreadable at the simulation block, when a 0x layer does not decode,
  or when the swap target differs from `operator` or is not the registry's current or previous Settler,
  and none of these is a failure; only a
  Close whose decoded call carries no swap data and whose pinned debt is zero makes no registry read; `getLeverageData`, `validateZeroExQuote` and the builders
  make no registry call → S-6.
- A decoded non-empty `AllowedSlippage` that pays anyone but the bundle, names another buy token, or sets a
  minimum below the quote's floor never yields a transaction → S-5's tagged mutation tests.
- Validation never depends on which Settler actions the route uses → S-5's unknown-selector case and
  the ten recorded quotes.
- A route that delivers less than the signed floor to the bundle moves nothing → S-5's fork case,
  which diverts the whole output. Nothing caps or detects output sent elsewhere above the floor.
- Lever and a Close with debt accept only exact-output quotes, Delever only exact-input → unit tests per
  action; no exported type names a Close mode → type test.
- Every reallocation targets the action's market from a vault with an allocator flow for it, and
  `penaltyAssets` equals the per-entry rounded sum → tagged unit and fuzz tests including cases where
  the two roundings differ.
- Approvals to a shipped leverage bundle request the capped maximum and approvals to an
  integrator-registered one the exact pull, a sufficient allowance returns no approval, the Morpho authorization is a prerequisite, and no revoke or follow-up call is returned →
  requirement tests and a type test that the action has no follow-up method.
- The bundle pulls tokens only from `msg.sender`, only in Lever and only for the amounts passed, acts
  only on its caller's position, and its only arbitrary call targets AllowanceHolder → S-31 on each
  shipped deployment and with S-33's rerun; revisit this record if the audit or a new revision breaks
  any of these.
- No leverage requirement resolver reads a shipped bundle address's code, and every one refuses a
  code-less integrator-registered bundle before returning any grant → S-32's unit cases.
- Each leverage refusal extends the base named above, input-shape errors extend none, and no builder
  derives a limit from data read on another chain or whose position belongs to another borrower or market → error hierarchy
  unit tests and S-7's mismatch cases.
- The caller can set only the intent, quote, slippage, one-block data, `txOrigin`, `now` and a
  Lever's `reallocationOptions`, and none of them loosens an SDK limit → a type test that
  `reallocationOptions` is the only exported option naming a limit, a test that a `maxPenalty` above 1%
  builds no reallocation above 1%, and boundary tests at each SDK limit.
- Slippage above the SDK's maximum never yields a transaction → boundary unit tests.
- A leverage simulation without the user's inputs, or without a quote unless it is a Close whose decoded
  bundle call carries no swap data and whose pinned debt is zero, fails closed; a net increase above the dust threshold on the bundle, AllowanceHolder or
  Settler fails it, while a balance held before the call does not → evm-simulation unit and fork tests.
- Builders are synchronous and deterministic for identical inputs → the existing builder lint rules and
  a repeated-build equality test.
- Revisit if the contract starts decoding swap calldata or checking price on chain, if 0x changes how
  the Settler is registered, `execute`'s signature or the meaning of `AllowedSlippage`, if the bundle
  stops measuring its own balance deltas, if an audit covers the deployed commit (standing grants), if
  the audited or deployed commit differs from `12a39e7`, when the official deployment ships in the
  registry, or when an integrator is known to run leverage in production through a custom bundle
  registration.

**Test scenarios.** S-1 to S-32 must pass before the actions are promoted from `next` to `latest`.
S-31 must also pass against a deployment before any published version, `next` prereleases included,
registers that deployment. S-33 runs when the audit lands. Together they cover the whole flow, from the
quote to the final position, so that no step can lose user funds unnoticed. The project plan maps each
scenario to the work that covers it.

_Quote fetch and swapData_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-1 | Lever and a Close with debt fetch an exact-output quote (`buyAmount`); Delever fetches an exact-input quote (`sellAmount`). A quote of the other type refuses with `ZeroExQuoteTypeMismatchError`, including an exact-input quote passed to a Close with debt. | unit, recorded quotes |
| S-2 | The fetch sets taker = bundle, recipient = bundle and txOrigin = the supplied `txOrigin`, defaulting to the user; a different `txOrigin` changes only which quote is accepted, never the transaction. A 0x response with another quote type, tokens or an amount other than the requested one refuses in `fetchZeroExQuote`; a supplied quote with another taker, txOrigin, chain, sell token, buy token or quote type refuses in validation; a quote whose `slippage` differs from the caller's refuses in the builder with `LeverageQuoteSlippageMismatchError`; a Close quote whose buy amount is not exactly the accrued debt plus the buffer refuses in the builder, one wei above and one wei below. A supplied quote whose txOrigin alone differs from the expected one (the supplied `txOrigin`, else the user), with the transaction calldata unchanged, refuses in the SDK with a `ZeroExQuoteError` and fails the verifier before execution. | unit, recorded quotes |
| S-3 | The fetch passes the caller's slippage to 0x as `slippagePpm`, rounded down to a whole part per million. An exact-input quote whose `minBuyAmount` is zero, or one wei below `buyAmount × (1 − slippage)` rounded down, refuses with a `ZeroExQuoteError`; one exactly at it builds, and so does every recorded exact-input quote; with a slippage that is not a whole number of parts per million, the same two cases use the rounded-down value the fetch sent. A quote whose `minBuyAmount` is strictly above that minimum builds and signs that higher value unchanged as `minRepayAssets`, and a verifier unit case that passes an observed fill between the two values directly to the output-limit check fails it on the limit taken from the quote's `minBuyAmount` (a lower encoded floor is refused before execution, as S-27 covers). | unit, recorded quotes, fork |
| S-4 | An exact-output action on a native/wrapped pair refuses before any fetch, because 0x does not support `buyAmount` there. | unit |
| S-5 | All ten recorded quotes pass validation, including the three `SELECT` routes, the wstETH wrap through `BASIC` and the `UNISWAPV3_VIP` route with an empty `AllowedSlippage`, in the SDK and in the calldata verifier. A route containing an action selector absent from the cited Settler revision passes. Each mutation refuses with its own error: in the SDK, a quote transaction not to AllowanceHolder or with non-zero value; in the SDK only, `operator` different from `target`, which the verifier reports as an `"operatorTargetMismatch"` warning (S-6); in both, an input token different from the action's, an amount different from the quote's sell amount (one above it and one below it), an inner call that decodes as `executeWithPermit` or a metatransaction, a non-empty `AllowedSlippage` paying anyone but the bundle, naming another buy token, or with a `minAmountOut` of zero or one wei below the quote's floor, and a chain, taker, txOrigin, token or quote type different from the request; the requested amount is checked only by the fetch (S-2). An all-zero `AllowedSlippage` passes. With a shipped bundle, data that does not decode as `exec`, and inner data that decodes as no recognized Settler entry point, each pass in the SDK, which returns `undecodedLayers` naming the layer (both when `exec` does not decode). In the verifier, with either bundle, data that does not decode as `exec` and undecodable Settler data each run with exactly one `ZERO_EX_SETTLER_UNVERIFIED` warning, `reason` `"malformedSwapData"` or `"settlerUndecodable"`, and no Settler entry in `report.failures`; with an integrator-registered bundle, the same two payloads each refuse in the SDK with `ZeroExQuoteUndecodableCalldataError` naming the layer; a transaction carrying valid leverage calldata but sent to a contract other than the registered bundle, a Safe or EntryPoint wrapper included, fails before execution; and on a fork, a transaction whose Settler data does not decode moves nothing beyond the signed bounds. Each verifier failure case asserts its typed failure in a failed `simulate()` report, and each warning case asserts its warning in a passing one; the request cases change the supplied quote, and the calldata cases keep the supplied quote fixed and change only the `swapData` embedded in the bundle transaction. In the verifier, a valid swap passes through the real `eth_simulateV1` backend, and a simulated execution without the bundle's `Approval` to AllowanceHolder, one without a `Transfer` of the input token out of the bundle, and one with a native transfer from the bundle each fail with their own typed failure. A transaction whose `operator` is a Settler that left the registry before the pinned block runs with a `"notOfficial"` warning, and one that differs from the Settler the quote names, with both addresses accepted by the registry, fails before execution with the quote-validation failure. On a fork, a quote whose route sends the whole output to another address with an empty `AllowedSlippage` reverts with the bundle's `InsufficientOutput` and leaves the position and balances unchanged, and a recorded `SELECT` route and the recorded `UNISWAPV3_VIP` route each execute. | tagged mutation tests, recorded quotes, fork |
| S-6 | In the evm-simulation verifier only, at the simulation block, for a shipped and an integrator-registered bundle alike: the registry's current Settler passes with no Settler warning, and so does the previous one during 0x's dwell. Each of these runs `eth_simulateV1` and adds exactly one `ZERO_EX_SETTLER_UNVERIFIED` warning to `report.warnings`, with its `reason`, `txIdx`, `operator` and `target`, and no Settler entry in `report.failures`: any other `operator` (`"notOfficial"`), an `operator` that differs from `target` (`"operatorTargetMismatch"`), a paused registry (`"paused"`), a registry call that reverts or returns data that does not decode (`"registryUnreadable"`), data that does not decode as `exec` (`"malformedSwapData"`, with `operator` and `target` `null`) and an undecodable Settler payload (`"settlerUndecodable"`). A registry read that fails at the transport level or runs past the simulation deadline returns a failed report (`ok: false`) with an `RpcTransportError`, not a warning. A transaction sent to a contract other than the registered bundle still fails before execution. `validateZeroExQuote` and the builders accept the same quotes whatever the registry returns, and `getLeverageData` makes no registry call. | evm-simulation unit, fork |

_One-block data_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-7 | `getLeverageData` reads market, position, oracle, IRM rate, AllowanceHolder code and vault flows at one block and returns its number and timestamp. An unsupported chain or missing AllowanceHolder code refuses. Data whose position belongs to another borrower refuses with `AccrualPositionUserMismatchError`, data from another market with `MarketIdMismatchError`, and data read on another chain than the action's with `ChainIdMismatchError`, for Lever, Delever, a Close with debt and a Close without debt, before any limit is derived. | unit, fork |

_Bounds and slippage_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-8 | An exact-output cap equals the quote's `maxSellAmount`, and an exact-input floor equals the quote's `minBuyAmount`. A recorded mainnet exact-output quote whose `maxSellAmount` exceeds its estimate × (1 + slippage) builds with that cap and executes on a fork. The property test includes quotes whose `maxSellAmount` is below estimate × (1 + slippage), where the cap still equals `maxSellAmount`. Changing only the market oracle never changes a bound. | unit, property test, fork |
| S-9 | Slippage above the SDK's maximum refuses before any fetch, and slippage exactly at it builds. A Lever whose `maxSwapIn / collateralToBuy` is exactly 15% above the market oracle price builds; one wei beyond refuses with `LeverageOraclePriceDeviationError` carrying the quote price, oracle price, deviation and maximum, checked with 6, 8 and 18 decimals. A Lever whose worst price is 15% below the oracle, and one wei further below, and one far below, each build, since a favorable deviation is never refused. A Lever quote whose estimated sell amount is within the limit but whose `maxSellAmount` puts `maxSwapIn / collateralToBuy` just more than 15% above the oracle refuses, so the check uses the signed cap. A Lever, a Delever and a Close with debt whose one-block data holds no oracle price, or a zero price, each refuse with `LeverageOraclePriceUnavailableError` before any maxLtv is derived, so none signs `maxLtv = type(uint256).max`, and the exits' error names the no-swap exits; a Close without debt on the same data builds with `oracleDeviation.status` `"noSwap"`. A Delever and a Close with debt at a deviation above 15% in either direction build, and their metadata carries the deviation, positive when unfavorable; a Close without debt carries none. | unit |
| S-10 | A refused Delever or Close names the no-swap exits in its error: `repay` and `supplyCollateral` to reduce risk, and `repayWithdrawCollateral` to exit. | unit |

_LTV and health_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-11 | Lever signs maxLtv = LLTV − 0.5%, never `type(uint256).max`. A worst-fill LTV above it refuses with `LeverageWorstFillLtvError` and `check: "maxLtv"`. A Close whose worst fill fails Blue's health check refuses with `check: "health"`, and the type rejects `"maxLtv"` for Close. | INV property test, unit, type test |
| S-12 | A Lever whose full borrow fails Blue's health check before the surplus repays debt refuses, even though the final position would be healthy. The error's `check` is `"health"`, also when maxLtv fails too. | unit, fork |
| S-13 | A Delever of a position already above LLTV − 0.5% builds when its worst fill lowers the LTV, and refuses when the fill, with the debt accrued to the deadline, would end above the LTV of doing nothing until the deadline, including by one wei. | unit, fork |
| S-14 | A Delever whose repay would exceed the debt refuses and points to Close. | unit |

_Close_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-15 | A Close with debt caps maxCollateralIn at the position's collateral, and a larger cap refuses. The exact buy target is the debt plus the buffer (debt × rate × 1 hour × 4, in loan-token units) that `computeCloseInterestBuffer` returns, with the debt accrued to the data's block timestamp, checked on a debt large enough for the buffer to show and on a market whose last update is older than the deadline window. One wei above and one wei below that amount each refuse. On a zero-rate market the buffer is 1 wei and the Close builds. The buffer covers accrual, and the leftover returns to the user as loan token. | unit, fork |
| S-16 | Neither the Close intent's type nor the simulation's Close input type admits a Close mode, and a Close with debt always builds the keep-collateral path; a Close without debt ignores any quote. | unit, type test |
| S-17 | Close of a position with no debt builds with no swap and withdraws all the collateral. | unit |

_Reallocations and liquidity_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-18 | A reallocation into another market with the same loan token refuses. | unit |
| S-19 | A penalty rate above 1%, a vault without an allocator flow for the market, or a total above the borrow each refuses. The 90%-penalty review PoC refuses. | unit |
| S-20 | penaltyAssets equals the per-entry rounded-up sum, including cases where Σceil ≠ ceilΣ. | fuzz test |
| S-21 | A Lever whose borrow exceeds the market's liquidity at the data's block plus the reallocated assets refuses with `LeverageInsufficientLiquidityError`, and builds when the reallocations close the gap. | unit |

_Inputs, deadline and grants_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-22 | collateralToBuy of zero refuses. An unknown operation tag or a non-`bigint` amount throws an input-shape error that extends none of the three bases. | unit |
| S-23 | The deadline is the data's block timestamp + 1 hour. On a fork, the transaction reverts once that deadline has passed. | unit, fork |
| S-24 | Approvals to the leverage bundle cover three cases. From a zero allowance, one capped-maximum approval, with no reset even for a zero-reset token. From a nonzero allowance below the pull, the capped-maximum approval, preceded by `approve(0)` only for a zero-reset token. From an allowance that covers the pull, no approval. For an integrator-registered bundle, each case requests the exact pull instead of the capped maximum. Every action that needs the Morpho authorization returns it among the prerequisites when it is missing and returns nothing when it is already granted; no action returns a revoke or exposes a follow-up method. | requirement tests, type test |

_Simulation_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-25 | Simulation fails closed without the user's inputs, or without a quote unless the decoded bundle call carries no swap data and the pinned debt is zero. A no-debt Close with no swap data passes without a quote; the same Close with debt fails, and a zero-debt Close whose bundle call carries well-formed swap calldata to the registry's current Settler, with the registry unpaused and no quote supplied, fails before execution with the missing-quote request failure, a `SimulationInvalidRequestError`, rather than any later execution failure or registry warning. While the 0x registry is paused, a no-debt Close with no swap data still passes and makes no registry read, while a Close with debt and a zero-debt Close whose bundle call still carries swap calldata, each supplied with a valid quote so that the registry check is reached, each run with a `ZERO_EX_SETTLER_UNVERIFIED` warning whose `reason` is `"paused"`. A transaction built for amount A and simulated with inputs for amount B fails. For a first-use Lever, Delever and Close, the prerequisites that `getRequirements()` returns pass the approval allowlist: the bundle's Morpho authorization for each, and approvals to the bundle for exactly the tokens Lever pulls. A grant missing from the combined allowlist fails: an approval or authorization to an unrelated spender, and a token approval to the bundle on Delever or Close, while a grant another operation or `limits.approvals` allows still passes. A Lever whose inputs declare a collateral-only deposit, in a transaction that also pulls the loan token, fails before execution when a loan-token approval to the bundle is pending in preview mode, and fails at the post-execution approval-event check when the transaction itself approves the loan token; each test asserts the refusal at its own stage. On a standing maximum loan-token allowance with no new approval, on a fixture token whose `transferFrom` emits no `Approval`, the report carries the sender-outflow `UNEXPECTED_TOKEN_TRANSFER` warning, which stays non-blocking under the documented exception and which signing services, the Actions API attestor included, reject before release; on a token that emits a decrement `Approval` when it spends a finite allowance that stays positive after the pull, the same case fails at the approval-event check. | unit, fork |
| S-26 | A net increase above the dust threshold on the bundle, AllowanceHolder or Settler fails the simulation, while a balance one of them held before the call does not. During rotation, a net increase left only on the previous Settler fails whichever Settler the swap targets. With `exec` undecodable, a net increase on the bundle, AllowanceHolder or a registry Settler still fails, and the report carries the `"malformedSwapData"` warning; with the registry unreadable, a net increase on the bundle, AllowanceHolder or the decoded target still fails, and the report carries the `"registryUnreadable"` warning. | unit, fork |
| S-27 | For a Lever and a Close with debt, the test passes the quote and a nonzero slippage through the public `simulate()` call without overriding the cap. A fill above estimate × (1 + slippage) but within the quote's `maxSellAmount` passes. A transaction built from a larger quote than the one supplied is refused before execution by the input cap, and a unit case that supplies the observed spend directly shows that slippage does not loosen the post-execution spend cap. Separately from S-3, a Delever transaction whose encoded `minRepayAssets` is below the supplied quote's `minBuyAmount` is refused before execution, even with a fill at the pinned block that would meet both floors. | evm-simulation unit, fork |

_End to end on Anvil forks of mainnet and Base_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-28 | Lever (with and without reallocation), Delever and Close each execute against a bundle deployed from the reference build with recorded 0x quotes, and a no-debt Close builds and executes without fetching any quote. The final position matches the computed one, the swap stays within the signed bounds, and no residue remains in the bundle, AllowanceHolder or the Settler. | fork |
| S-29 | When the pool moves between quote and execution so that an exact-output swap would spend more than the signed `maxSellAmount`, or an exact-input swap would return less than its floor, the transaction reverts with no swap executed and no change to the position, whichever component reverts first. An exact-output fill above estimate × (1 + slippage) but within `maxSellAmount` succeeds. | fork |
| S-30 | When the Settler rotates between simulation and execution, the swap succeeds through the previous Settler during 0x's dwell, or reverts with no partial state. | fork |

_Bundle grants and address_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-31 | On a fork pinned at each shipped deployment, account A's Lever leaves a nonzero standing allowance on each token it pulls and the bundle's authorization on A, checked before account B acts. Account B then sends a Lever, a Delever and a Close on its own position, each also with crafted swap calldata. Each of B's ordinary calls succeeds and makes the expected change to B's position, and every call of B, ordinary or crafted, leaves A's allowance, balance and position unchanged. A valid Lever pulls exactly the `collateralAssets` and `loanAssets` it passes. A Delever, a Close and a no-debt Close, each run from an account holding a standing approval, succeed, leave that account's allowance unchanged and pull no token from it. Every case asserts on transfer events and the call trace, not only on net balances: each `transferFrom` that the bundle calls as spender on an approved token takes `from` equal to the caller and occurs only in Lever for the amounts passed, and every call from the bundle that carries caller-supplied calldata goes to AllowanceHolder. Each case that carries crafted swap calldata must also show in the trace that the bundle reached its AllowanceHolder call, even when the swap reverts after it. The bundle has one Close path whatever the quote type ([Z:333-350](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol#L333-L350)), so the Close case with crafted calldata exercises the code a direct exact-input Close call reaches. For each callback (`onMorphoSupplyCollateral`, `onMorphoRepay` and `onMorphoFlashLoan`), account B calling it directly with crafted data reverts with the bundle's `UnauthorizedCallback` at the callback's caller check, shown in the trace before any other call, and leaves A's allowance, balance and position unchanged. The deployment's runtime bytecode matches the build of the reference revision. | fork |
| S-32 | `getRequirements()` for Lever, Delever and Close never reads the code at a shipped bundle address and does not throw `MissingContractCodeError` for it. For an integrator-registered bundle address with no code, each throws `MissingContractCodeError` and returns no grant; with code, Lever returns exact-amount approvals for its pay-ins when the allowance is too low, Delever and Close return no token approval, and undecodable 0x calldata on its flows refuses in the validator and the builders and adds a `ZERO_EX_SETTLER_UNVERIFIED` warning in the verifier. Until the official deployment, every leverage fork scenario runs against a bundle deployed from the reference build inside the test, with its address registered for that test. | unit, fork |

_After the audit_

| # | Scenario and expected result | Test |
| --- | --- | --- |
| S-33 | Every scenario above reruns against the audited commit, and each audit finding is mapped to the control it touches. | review, fork |

## Rejected alternatives

- **A separate leverage entity or extension.** Rejected because Blue writes have one entry point and
  reallocation planning already lives on the Blue entity; a second route would split both.
- **Callers build their own 0x request.** Rejected because each consumer would set taker, txOrigin,
  quote type and slippage itself, and a mistake yields a quote that bounds the wrong side.
- **Bounds from the stricter of quote and oracle.** Rejected because it puts the oracle inside the signed
  bound, so a stale or manipulated oracle can loosen or break it, and it mixes slippage with price
  deviation in one number.
- **An SDK refusal when the worst execution price deviates from a caller-supplied reference price.**
  Rejected by the product owner's decision quoted in Context: price deviation is a plain warning in the
  product. The SDK could not verify the caller's reference, so a wrong one would have widened what passed
  while a correct one blocked exits.
- **An exact-output cap of estimate × (1 + slippage), or the larger of that and `maxSellAmount`.**
  Rejected because the Settler pulls the whole `maxSellAmount`, which can be larger, so a smaller cap
  reverts on the bundle's approval, and the larger of the two signs a looser cap than the quote needs.
- **Caller-defined slippage ceilings.** Rejected because an integrator could set them unsafely; the SDK
  protects consumers by fixing every limit itself.
- **A looser slippage ceiling for exits than for Lever.** Rejected by the product owner's decision quoted
  in Context: one 10% ceiling applies to every action.
- **SDK-owned tolerances per market class, or a market allowlist in the SDK.** Rejected because the SDK
  cannot classify markets without a list, and which markets are offered is the consumer's decision; one
  slippage ceiling needs neither.
- **A Close that sells all the collateral, as a mode beside keep-collateral.** Rejected by the product
  owner's decision quoted in Context; it would add an exact-input Close quote and its own floor rules to
  the public surface.
- **Recompute the exact-input floor as `buyAmount × (1 − slippage)`.** Rejected by the product owner's
  decision quoted in Context: 0x's `minBuyAmount` keeps one source of truth and avoids rounding gaps
  between the SDK's floor and 0x's.
- **Rely on the bundle's `InsufficientOutput` alone for the Settler minimum and the sell amount.**
  Rejected because both checks cost nothing offline, while the onchain revert costs the user a failed
  transaction's gas.
- **Decode and allowlist the Settler's actions.** Rejected because it refused half of the recorded
  quotes, exits included, every new 0x action would need an SDK release, and `BASIC` and `SELECT` carry
  arbitrary calls, so admitting them by signature adds no safety over the boundary checks.
- **Refuse any 0x calldata that does not decode.** Rejected by the product owner's decision quoted in
  Context: it couples every leverage flow to 0x's calldata format, so a 0x upgrade would stop entries and
  exits until an SDK release, while the bundle's signed input cap and output floor bound the swap
  anyway. A decoded inconsistency still refuses.
- **A strict AllowanceHolder layer in the SDK too.** Rejected by the product owner's decision quoted in
  Context: for a shipped bundle the SDK decodes every layer tolerantly, and the simulation reports an unreadable
  `operator` as a `"malformedSwapData"` warning.
- **A simulation that skips the official-Settler check when `operator` cannot be read.** Rejected because a
  passing report would then hide which Settler runs; the simulation instead adds a
  `"malformedSwapData"` warning.
- **Recompute the oracle deviation in the evm-simulation verifier and the Actions API attestor.**
  Rejected by the product owner's decision quoted in Context: the implementation is SDK-only, so the
  deviation rests on the caller passing unmodified one-block data, like the LTV checks.
- **Exact approvals, and a revoke of the authorization after each action.** Both would narrow what a bug
  in the unaudited bundle could reach, at the cost of one more call per action, or one more transaction
  on a wallet that cannot batch. Rejected as an accepted trade by the product owner: the grants persist,
  resting on S-31 showing that only the granting account's own call uses them.
- **Keep the bundle code check of ADR-2026-10-09 for the leverage bundle.** Rejected by the product
  owner's decision quoted in Context: a shipped registry entry is verified when it is added, so the
  check repeats that work on every call. The check still runs for an integrator-registered address, which the
  exception does not cover.
- **Reference revision `9726ac4`.** Rejected because the deployment will be built from main at
  `12a39e7`, so tests against `9726ac4` would not test the bundle users call.

## References

- The Close variant of `LeverageWorstFillLtvError` and the Close sentence of S-11 superseded by
  [`ADR-2026-12-02-leverage-close-no-health-refusal`](./ADR-2026-12-02-leverage-close-no-health-refusal.md).
- The invariant that validation never depends on which Settler actions the route uses, and the
  recorded-quote outcomes sentence of S-5 (all ten recorded quotes pass), superseded by
  [`ADR-2026-12-02-leverage-amm-only-quotes`](./ADR-2026-12-02-leverage-amm-only-quotes.md).
- S-3's clause "and so does every recorded exact-input quote" superseded by
  [`ADR-2026-12-02-leverage-amm-only-quotes`](./ADR-2026-12-02-leverage-amm-only-quotes.md); S-3's
  slippage-floor boundary cases stand.
- The SDK's tolerant decoding of a layer that does not decode for a shipped bundle, and `undecodedLayers`,
  superseded by [`ADR-2026-12-02-leverage-amm-only-quotes`](./ADR-2026-12-02-leverage-amm-only-quotes.md):
  such a layer now refuses for every bundle.
- The leverage 0x calldata exception this record cites is retired by
  [`ADR-2026-12-02-leverage-amm-only-quotes`](./ADR-2026-12-02-leverage-amm-only-quotes.md).
- S-5's sentence that a route containing an action selector absent from the cited Settler revision
  passes, for the SDK, superseded by
  [`ADR-2026-12-02-leverage-amm-only-quotes`](./ADR-2026-12-02-leverage-amm-only-quotes.md): the SDK
  refuses such a route, and the calldata verifier still lets it pass.
- The rejected alternatives "Decode and allowlist the Settler's actions" and "Refuse any 0x calldata
  that does not decode", reversed by
  [`ADR-2026-12-02-leverage-amm-only-quotes`](./ADR-2026-12-02-leverage-amm-only-quotes.md) on the
  product owner's later decision quoted there.
- The `fetchZeroExQuote` and `validateZeroExQuote` signatures in the Decision's API listing, which
  gain a required `deadline: bigint` in Unix seconds, superseded by
  [`ADR-2026-12-02-leverage-0x-quote-deadline`](./ADR-2026-12-02-leverage-0x-quote-deadline.md).
- The bundles pin, the `collateralToBuy` and `collateralToSell` names, the `"noSwap"` oracle-deviation
  status and every rule on a Close without debt superseded by
  [`ADR-2026-12-02-zero-ex-leverage-bundles-3bf5314`](./ADR-2026-12-02-zero-ex-leverage-bundles-3bf5314.md).
- [`ADR-2026-08-25-blue-bundles-v1-sdk-actions`](./ADR-2026-08-25-blue-bundles-v1-sdk-actions.md): Blue
  method routing and the lazy action shape this extends.
- [`ADR-2026-09-18-evm-simulation-calldata-verification`](./ADR-2026-09-18-evm-simulation-calldata-verification.md).
- [`ADR-2026-10-01-evm-simulation-quoted-slippage-limits`](./ADR-2026-10-01-evm-simulation-quoted-slippage-limits.md):
  its never-decodes-calldata rule, for the ZeroExLeverageBundlesV1 call's arguments and the leverage
  swap's AllowanceHolder `exec` and Settler `execute` only, is superseded by this record.
- [`ADR-2026-10-09-fail-closed-errors-without-deprecation`](./ADR-2026-10-09-fail-closed-errors-without-deprecation.md):
  its missing-contract-code rule, for a ZeroExLeverageBundlesV1 address shipped in the registry in the
  leverage flows, is superseded by this record.
- [`ADR-2026-10-21-unlimited-sdk-approvals`](./ADR-2026-10-21-unlimited-sdk-approvals.md): its
  covered-bundles list is superseded by this record, which adds ZeroExLeverageBundlesV1 addresses shipped
  in the registry.
- [`docs/EXCEPTIONS.md`](../EXCEPTIONS.md): the leverage bundle registry code check, tolerant 0x
  calldata decoding and leverage simulation Settler checks as warnings entries this record relies on. This record's Permissions decision lists
  ZeroExLeverageBundlesV1 among the covered spenders with its standing authorization, which meets the
  removal condition of the leverage bundle approvals entry, so that entry can be retired.
- [`ADR-2026-10-22-evm-simulation-limits-from-user-inputs`](./ADR-2026-10-22-evm-simulation-limits-from-user-inputs.md).
- Its decision that the evm-simulation verifier does not recompute the oracle deviation, and the evm-simulation part of the rejected alternative "Recompute the oracle deviation in the evm-simulation verifier and the Actions API attestor", superseded by ADR-2026-12-02-lever-oracle-deviation-in-simulation.
- Its Simulation section's debt-free Close exception, its rule of no native transfer from the bundle, one typed error per check, and the `AllowedSlippage` and `txOrigin` checks in the simulation, superseded by ADR-2026-12-02-leverage-operation-types-in-simulation.
- Delever quote mode superseded by ADR-2026-12-03-leverage-delever-exact-output-quotes.
- Delever `maxLtv` rule and its invariant, for a value at or above the LLTV, superseded by ADR-2026-12-28-delever-max-ltv-below-lltv.
- [ZeroExLeverageBundlesV1 at the reference revision](https://github.com/morpho-org/bundles/blob/12a39e7726b719e4a77d79b3e0be3425a8d0b429/src/leverage/ZeroExLeverageBundlesV1.sol)
- [0x Settler at the cited revision](https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/README.md),
  with the registry and AllowanceHolder addresses.
