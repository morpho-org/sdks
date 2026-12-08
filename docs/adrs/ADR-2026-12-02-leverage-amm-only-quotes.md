# ADR-2026-12-02: Leverage quotes exclude short-lived liquidity and fail closed

| Field      | Value                                       |
| ---------- | ------------------------------------------- |
| **Date**   | 2026-12-02                                  |
| **Author** | @Foulks-Plb                                 |
| **Scope**  | Packages and target versions: `morpho-sdk` next minor (10.x) |

_Frozen after merge; only superseded-by entries in References change._

## Context

ADR-2026-11-25-zero-ex-leverage-sdk-actions lets a leverage swap take any 0x route: validation never
depends on which Settler actions the route uses, and its scenario S-5 accepts all ten recorded quotes.
Two of them carry an RFQ fill, a market maker's signed order rather than onchain pool liquidity, as
a candidate of a `SELECT` action: the Ethereum cbBTC to USDC small exact input, whose route lists the
`0x_RFQ` source, and the Ethereum 500 WETH to USDC exact input, whose route does not list it.
`SELECT` runs the first of its candidate action lists that delivers enough
([ISettlerActions.sol L274 at `243fb92`](https://github.com/0xProject/0x-settler/blob/243fb921232caedc27eb84f1f5820e84618dcd8b/src/ISettlerActions.sol#L274)),
so either quote may settle through the RFQ order. The
project owner asked for AMM routes only: « Peux-tu exclure RFQ des possibilités de quotes et avoir que
des AMM-only routes » ("Can you exclude RFQ from the possible quotes and have AMM-only routes only").
Asked next whether validation should also refuse calldata it cannot read or class, for the shipped
bundle too, the owner answered: « Exclu aussi PMM et Bebop et ce type de swap qui expire courtement.
Assure toi que ça fonctionne et que le système de deadline fonctionne bien. » ("Also exclude PMM,
Bebop and this kind of short-expiring swap. Make sure it works and that the deadline system works
properly."), approving fail-closed decoding as the way to make the deadline hold.

A signed order is not the only short-lived fill. A leverage action signs a deadline one hour after its
data block, but some venues carry their own, shorter, bound:

- 0x confirmed that `0x_RFQ`, `Bebop`, `Swaap_V2` and `Native_V2` are its only
  request-for-quote or otherwise short-lived sources, that this list is exhaustive, and that the
  quote's `deadline` parameter does not filter them: their fills carry the maker's own expiry.
- `Kipseli` is not on that list, but the recorded Base cbBTC to USDC quotes that route through it
  carry a time bound in the data of a `BASIC` call, before the leverage deadline; replayed on a fork,
  the fill reverts from ten seconds after the quote.
- A replayed Base quote filled through `BEBOP` reverts with `OrderExpired()` from 59 seconds after the
  quote, and a `Native_V2` fill carries its bound as a word of an opaque `BASIC` call.
- `Metric_V2` is an oracle-fed venue, also not on 0x's list. Our fork replay of a live Base quote
  routed only through it succeeds two seconds after the quote and reverts with `FeedStalled()` from
  ten seconds after it, and its calldata carries no time bound that validation could read.

The Swap API's `excludedSources` parameter removes a named source from routing on every chain and
accepts a name a chain does not list. Settler fills a signed order through the `RFQ`, `RFQ_VIP`,
`BEBOP` and `METATXN_*` actions, checks a time bound itself in `NATIVE_CHECK` and `ATTEST`, and
reaches any other venue through an opaque `BASIC` or `BASIC_PUSH` call
([ISettlerActions.sol at `243fb92`](https://github.com/0xProject/0x-settler/blob/243fb921232caedc27eb84f1f5820e84618dcd8b/src/ISettlerActions.sol)).

## Decision

The rule is a static, 0x-confirmed exclusion list on the request plus fail-closed validation of the
calldata.

- `fetchZeroExQuote` always sends `excludedSources` set to the exported
  `ZERO_EX_LEVERAGE_EXCLUDED_SOURCES`, `0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2`, on every
  chain: the four sources 0x confirmed, Kipseli for its recorded time bound, and Metric_V2 for its fork
  evidence. It is not a caller option and the SDK makes no `/sources` request.
- `validateZeroExQuote` walks Settler `execute`'s actions and every candidate of a `SELECT` action,
  down to three levels, classing each action by its selector:
  - a signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN_*` action) is refused at any
    depth with `ZeroExQuoteSignedOrderActionError`, which replaces `ZeroExQuoteRfqActionError`;
  - an opaque `BASIC` or `BASIC_PUSH` call is refused with `ZeroExQuoteShortTimeBoundError` when
    any 32-byte word of its data lies from one hour and one day before the leverage deadline up to,
    but not including, that deadline. The scan cannot tell a deadline from another value, so an
    ordinary amount that falls in that window also refuses. A new quote clears that only when it
    returns different calldata: a word that depends on the route, such as a minimum output, may move,
    but a fixed value such as the caller's own amount refuses again on every quote for up to a day,
    so the remedies are a different amount, a later retry, or the direct exit on Morpho Blue below;
  - a permit action, a `NATIVE_CHECK` or an `ATTEST` out of the place
    ADR-2026-12-02-leverage-0x-quote-deadline allows, or an action the SDK does not class, is refused
    with `ZeroExQuoteUnsupportedActionError`;
  - the AMM actions, which carry no time bound, are accepted.
- A `SELECT` whose arguments do not decode, and a `SELECT` nested more than three levels deep, refuse
  with `ZeroExQuoteMalformedCalldataError`, so a walk that cannot read or stops early never passes.
- A layer that does not decode refuses with `ZeroExQuoteUndecodableCalldataError` for every leverage
  bundle, the shipped one included, so the validated swap always names its Settler and
  `undecodedLayers` is removed. This replaces the tolerant decoding of a shipped bundle.
- Refusing an action the SDK does not class and a layer that does not decode reverses two
  alternatives ADR-2026-11-25-zero-ex-leverage-sdk-actions rejected, "Decode and allowlist the
  Settler's actions" and "Refuse any 0x calldata that does not decode", and takes on the cost they
  named: a 0x calldata format change or a new Settler action makes every Lever, Delever and Close
  quote refuse until an SDK release, exits included. Until then a user leaves a position without
  the bundle, repaying with their own loan tokens and withdrawing directly on Morpho Blue.
- Each refusal is a `ZeroExQuoteError` whose fallback is a new quote. Validation also covers a raw
  quote that never went through `fetchZeroExQuote`; the exclusion list does not, since it acts only
  on the request `fetchZeroExQuote` sends. An integrator who supplies raw quotes must request them
  with the same `excludedSources`.
- A venue whose validity depends on an offchain keeper or oracle feed, with no time bound in the
  calldata, passes validation: only the exclusion list keeps such a source, such as `Metric_V2`, out,
  and only for quotes fetched through `fetchZeroExQuote`.
- The recorded-quote outcomes sentence of S-5 of ADR-2026-11-25-zero-ex-leverage-sdk-actions reads:
  six of the ten recorded quotes pass validation in the SDK and in the calldata verifier, the
  Ethereum wstETH to WETH exact input, WETH to wstETH exact output, WBTC to USDC exact input and
  USDT to WETH exact output, and the Base WETH to wstETH exact output and WETH to USDC small exact
  input, among them the `SELECT` route, the wstETH wrap through `BASIC` and the `UNISWAPV3_VIP`
  route with an empty `AllowedSlippage`. The two quotes with an RFQ candidate
  are refused with `ZeroExQuoteSignedOrderActionError`, and the two Base cbBTC to USDC quotes through
  Kipseli with `ZeroExQuoteShortTimeBoundError`, before any transaction is built. The verifier does
  not inspect Settler actions, so those quotes pass its checks as before. The rest of S-5 stands
  except the tolerant decoding of a layer that does not decode, which now refuses for every bundle,
  and its sentence that a route containing an action selector absent from the cited Settler
  revision passes: such a route still passes the calldata verifier, but the SDK refuses it with
  `ZeroExQuoteUnsupportedActionError`.
- In S-3 of ADR-2026-11-25-zero-ex-leverage-sdk-actions, the clause "and so does every recorded
  exact-input quote" no longer holds: the refused quotes include exact-input quotes. S-3's
  slippage-floor boundary cases stand.
- The leverage stack is unreleased, so the new refusals and the removed `undecodedLayers` are not a
  breaking change for any published version.

## Invariants

- Every quote request excludes the listed sources → the `fetchZeroExQuote` request test reads
  `excludedSources` from the URL, and a unit test asserts the exact
  `ZERO_EX_LEVERAGE_EXCLUDED_SOURCES` string.
- Each walk rule refuses at the depths it names, for the shipped and a custom bundle alike → the
  `validateZeroExQuote` Settler-action tests.
- Recorded quotes with a `BEBOP` fill, a `Native_V2` word, a `Kipseli` word or an RFQ candidate
  refuse, and eight further AMM-only quotes, recorded live with the one-hour deadline apart from
  S-5's ten and landed on a fork after 0x's default permit deadline, are accepted → the recorded
  time-bound tests.
- A Base AMM-only Lever and Delever quoted with the bundle deadline land one second past the permit
  deadline 0x writes by default → the Lever and Delever fork tests.
- Revisit if Settler adds an action or 0x changes its calldata format: validation refuses the new
  action or layer, so leverage quotes stop until an SDK release.
- Revisit if 0x adds or renames a short-lived source. A source whose bound the calldata shows refuses
  on that bound, but one with no readable bound, like Metric_V2, passes validation and can revert
  onchain once its own bound expires, silently, until the exclusion list is updated.

## References

- [`ADR-2026-11-25-zero-ex-leverage-sdk-actions`](./ADR-2026-11-25-zero-ex-leverage-sdk-actions.md):
  its invariant that validation never depends on which Settler actions the route uses, its tolerant
  decoding of a shipped bundle and `undecodedLayers`, the recorded-quote outcomes sentence of S-5,
  S-5's sentence that a route with an unknown action selector passes, for the SDK, S-3's clause that
  every recorded exact-input quote builds, and its rejected alternatives "Decode and allowlist the
  Settler's actions" and "Refuse any 0x calldata that does not decode" are superseded by this
  record. The rest of S-5 and S-3 stands.
- [`ADR-2026-12-02-leverage-0x-quote-deadline`](./ADR-2026-12-02-leverage-0x-quote-deadline.md): the
  permit, `NATIVE_CHECK` and `ATTEST` rules the walk applies.
- The 0x Swap API allowance-holder quote endpoint: its `excludedSources` query parameter removes the
  named liquidity sources from routing.
