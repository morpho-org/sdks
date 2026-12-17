# ADR-2026-12-15: TransactionPlan simulation checks the plan against the caller's original intent and derives its limits from it, and preview uses simulate's preview mode

| Field      | Value                                                                                |
| ---------- | ------------------------------------------------------------------------------------ |
| **Date**   | 2026-12-15                                                                           |
| **Author** | @jinmel                                                                              |
| **Scope**  | `evm-simulation` next minor; experimental `simulateTransactionPlan` and its types    |

_Frozen after merge; only superseded-by entries in References change._

## Context

A TransactionPlan held what a prepare function built: ordered steps and the signature requests
they consume. Apps wanted one call that simulated a plan before the user signed or sent it and
told them what would happen. Two earlier designs were abandoned before merge. One derived limits
from the built calldata, which only compared the plan with itself. The other recorded the user's
intent inside the plan, which put every preparer's parameters into the stored format and coupled
simulation to it. Both previewed unsigned plans by building a separate preview transaction, which
drifted from what the user eventually sent.

Each plan step already holds the user's typed amounts and, for leverage, the signed swap bounds.
`simulate` already runs a bundle through `eth_simulateV1`, traces transfers, applies caller state
overrides and checks bundler retention, and its typed-input, leverage and quote limits check
slippage, share prices, positions, referral fees, reallocation penalties and leverage bounds, but
it needs an operation limit per action to check anything economic.

## Decision

- **The plan stays pure.** A TransactionPlan holds calldata inputs and requirements only.
  Simulation records nothing in it and reads no intent from it.
- **One entry point.** `simulateTransactionPlan(client, { plan, intent, limits?, preview?, reads?,
  readsBefore?, block?, blockNumber? }, options?)` builds every step of `plan` in order and simulates them through
  `simulate` from `plan.account` on `plan.chainId` as one `eth_simulateV1` bundle. It adds no check
  of its own beyond the plan preflight, the intent match, the caller's additive limits, the
  evidence completeness check and expiry: economic safety comes from `simulate`'s checks on the
  intent's limits (reverts, operation limits, the approval and
  authorization allowlist, sender outflows and bundler retention). `simulate` reports an
  undeclared sender outflow as a warning on an `ok` report, so a signing integration rejects a
  report whose `warnings` is not empty, as the evm-simulation package rules already require. It
  returns a
  `TransactionPlanSimulationReport` and throws only `UnexpectedSimulationError`, like `simulate`. A
  plan that morpho-sdk cannot build, targets another chain than the client, or (outside preview) has
  a pending signature request fails as a typed `TransactionPlanSimulationError` before any RPC
  request. Simulation does not run `parseTransactionPlan`'s validation, and some plans it rejects
  still build, so callers parse stored plans before simulating them.
- **The outcome is decoded and returned whenever the execution evidence is complete and decodes.**
  The report's `outcome` holds: net token deltas per account (native ETH under viem's `ethAddress`),
  Blue position deltas per market and account (supply shares, borrow shares, collateral) and the
  signer's Midnight position deltas (credit, debt, collateral per index), the allowances and
  authorizations the plan's approval and authorization steps and signature requests grant, with
  their values before and after, and the calls each step executed with their logs. A report that
  fails after `simulate` succeeded (expiry) carries the same outcome, so the caller can show what
  went wrong. A `simulate` failure returns no execution result to decode, and a report that fails
  the evidence completeness check below or whose grant reads do not decode fails as
  `InvalidSimulationResponseError` without an outcome.
- **Success needs complete evidence.** A report is `ok` only when every step's logs came back, no
  transfer log was malformed and the retention check completed; otherwise it fails as
  `InvalidSimulationResponseError`, because the outcome reads that evidence.
- **The intent is required, and the plan must hold exactly its terms.** `intent` is what the
  caller gave morpho-sdk to prepare the plan: the prepare function's name without `prepare` and
  its `params`, typed with morpho-sdk's own `<X>PlanParams` (`{ type: "vaultV2Deposit", params }`
  for `prepareVaultV2Deposit(client, params)`), with `params.now` set to the time the plan was
  prepared (`normalizeTransactionPlanIntent` fixes it once before preparing). morpho-sdk's
  `planTransactionPlanIntent(intent)` rebuilds, with no RPC read and no clock, the terms the
  prepare function derives from the intent: the plan header, the operation action with its signed
  amounts, price and LTV caps, fees and recipients, the ERC-20 pull it funds and the Morpho
  authorization it needs. It runs the same pure code the prepare function runs before it reads
  which permissions are already granted. Before any RPC request, `simulateTransactionPlan`
  requires the plan to hold exactly those terms: the same expiry and calldata origin, one
  operation step and only after it nothing, before it only approvals of the pulled token to its
  spender and Morpho authorizations the intent needs, and every signature request used by the
  operation and matching the same token, spender or authorized address. The first difference
  fails as `"intentMismatch"` with its `field` and `stepIndex`. A looser share-price cap is caught
  even when the run would deliver the same amounts at the simulated block.
- **Economic limits come from the intent, never from the plan.** `toTransactionPlanIntentLimits(intent)`
  compiles the rebuilt terms and the intent's typed-input operation limit (amounts, referral fee,
  allocator legs), which `simulate` resolves against pinned-block state and checks the run
  against, exactly as for the same action built through the entity path and passed to `simulate`.
  The plan's approval and authorization steps are checked by `simulate`'s allowlist for that
  operation. The intent's chain and account must be the plan's (`"chainMismatch"`,
  `"invalidPlan"`). Deriving limits from the plan's own steps would only confirm the plan against
  itself.
- **The plan path is no stricter and no looser than the entity path.** It adds no plan-only
  policy: a referral fee paid back to the account, an unlimited approval or a quote supplied in
  the intent is simulated as `simulate` handles the entity-built transaction. Where neither path
  can derive limits yet, the gap is shared and closes in both.
- **Leverage intents derive the entity path's leverage limit.** Lever, Delever and Close intents
  give the `LeverageOperationLimit` of the swap bounds, Settler and fee morpho-sdk rebuilds from the
  intent's quote and leverage snapshot. The quote is the caller's input, trusted as on the entity
  path, and `toSimulationLimits({ intent })` returns the same limit for an entity-built
  transaction. The plan may approve each token the bundle pulls to the bundle, and grant the bundle
  on Morpho before the operation only with exactly one revocation after it.
- **Direct Midnight intents derive the entity path's limits.** Collateral supply (ERC-20, native
  and batch), collateral withdrawal (single and batch), redeem, repay-and-withdraw-collateral,
  offer cancellation and the takes (lend, borrow, collateral-supply-and-borrow, credit withdrawal
  and repay-and-withdraw-collateral) get the limits `toSimulationLimits(action, options)` gives the operation
  morpho-sdk rebuilds from the intent, encoded with morpho-sdk's own builder, never the plan's
  steps. Receiver and market struct come from that rebuilt action. A cancellation gets its exact
  cancellation effect. A `maxUint256` collateral withdrawal is quoted at the intent's position
  snapshot balance, as an entity caller passes it. The plan may approve each pulled token to its spender and authorize
  MidnightBundlesV2 on Midnight before the operation when the operation needs it.
- **Unfunded maker publications are an exact control effect.** Lend, borrow, repay and withdraw
  offer publications get the `midnightPublication` effect `toSimulationLimits(action, options)`
  gives the rebuilt publication: the ratifier ratifies the root for the maker, the cancelled groups
  are consumed to `maxUint128`, the only grant is the ratifier on Midnight and nothing leaves the
  wallet. Its compressed payload must decode to the intent's offer tree items, which catches a
  payload that does not match its root.
- **A collateral-funded borrow publication gets the entity operation.** It gets the
  `midnightSupplyCollateralMakeBorrow` operation of its rebuilt action, with its market struct, and
  the same payload check as an unfunded publication.
- **Blue full moves are quoted from the intent's snapshots.** morpho-sdk's pure resolver returns
  the amounts the operation's execution resolves, as an entity caller computes them, and they are
  passed to `toSimulationLimits(action, options)` as `expected`. A refinance burns every source
  borrow share and mints at most the source debt at the quote horizon, plus fee and penalties,
  converted up at the destination's snapshot price. A BlueBuyCallback withdrawal is measured on
  the callback and burns every snapshot share for the snapshot assets. Both quotes are checked
  within the default slippage tolerance, and an expiry more than 365 days out projects the source
  debt only two hours past the snapshots, as the health check does.
- **In-kind exits are quoted from the vault snapshot.** The share allowance the preparer already
  computes caps the burn; the idle assets floor the wallet payout; each delivered market's supply
  shares are floored at its snapshot position, less the growth of earlier positions by the expiry,
  converted down at the expiry share price. Vault activity that shifts the split fails closed.
- **A force withdrawal is quoted by its preview.** Its burn cap comes from the signed share-price
  floor; `previewVaultV2ForceWithdraw`'s net assets floor the payout.
- **Intents with no derivation yet fail closed.** Vault V2 force redeem, whose intent carries no
  vault snapshot, and the Blue-funded Midnight lend publication fail as
  `"unsupportedLimits"` before any RPC request, until their derivation lands. Their callers
  simulate the built transactions with `simulate` and limits of their own. A test keeps the intent
  types equal to morpho-sdk's prepare functions.
- **Passed `limits` only tighten.** `limits` is optional and additive: `tokenDeltas` bounds the
  plan account's net change of a token (`ethAddress` for native ETH), and `bluePosition` bounds its position
  change in a Blue intent's market. They are checked against the decoded outcome after a run that
  passed `simulate`'s checks, and a broken bound fails as `"constraintViolated"` with the outcome
  kept. `"none"`, `simulate`'s own limits, unknown keys, a token bounded twice and a
  Blue bound for a non-Blue intent are rejected before any RPC request; there is no way to replace
  or weaken the intent's limits here. A caller that needs different limits calls `simulate`
  directly with the built transactions.

  Limits are checked against whole-bundle balances, so `simulate` rejects a typed-input operation
  that shares a wallet measurement with any other operation; such plans are split.
- **Signature requests are `simulate` authorizations.** Each signature request of the plan is
  passed to `simulate` as a `SimulationAuthorization`: a permit as `erc2612Permit`, a Morpho
  authorization as `blueAuthorizationSignature`, with its typed data unchanged. morpho-sdk plans
  carry no other request kind; a Midnight authorization is a plan step, not a signature. A final
  run uses `mode: "final"`, which requires each signed request to be used by the steps.
- **Preview uses `simulate`'s preview mode.** `preview: true` builds every step without its
  signature references, which is the calldata of a plan whose requirements are already met
  onchain, and runs `simulate` with `mode: "preview"`. `simulate` prepares each request as a
  simulated `approve` or `setAuthorization` call from the signer before the steps, checks those
  grants against the limits' approval and authorization allowlist, and reports them in
  `result.verification.authorizations`. Preview adds no reads and no state overrides. Grant reads
  run after the preparations, so a request's grant reports the prepared value as its `before`.
  Preparations run before every step, so a step that relies on a grant only a later step's
  signature opens can pass in preview; the final signed simulation catches it. Preview still
  validates signatures already attached but leaves them out of the simulated calldata, and rejects
  a step that references a request the plan does not hold. It does not validate a future
  signature.
- **Caller reads.** Optional `reads` and `readsBefore` (at most 64 each, `{ to, data }` only) let an
  app keep its review-screen reads, such as a Morpho `position` or `market`, in the same simulated
  bundle: `reads` run after the last step, `readsBefore` before the first. They reuse `simulate`'s
  assertion reads, as the grant reads do, but each list runs as one Multicall3 `aggregate3` call
  with `allowFailure`, because a reverting assertion fails the run; a reverting read then reports
  `success: false` with its revert data. If the `aggregate3` call itself fails, for example out of
  gas, it fails the run like any failed assertion, even when every step succeeded. Results come
  back in input order on `ok` reports and on failed reports that reached them. View calls take no
  part in limits, the outcome or the approval allowlist, and their `msg.sender` is Multicall3, not
  the plan's account. A call that writes state is not prevented: `simulate`'s after-bundle
  balance, position and retention reads run after `reads`, and the steps after `readsBefore`, so
  callers pass only trusted view calls. In preview, `readsBefore` runs after `simulate` prepares
  the signature requests, so a read of an allowance or authorization returns the prepared grant,
  not the onchain value.
- **Experimental surface.** `simulateTransactionPlan`, `toTransactionPlanIntentLimits`,
  `normalizeTransactionPlanIntent`, morpho-sdk's `planTransactionPlanIntent` and the parameter,
  outcome, report and error types are `@experimental` and may break in a minor, as the
  TransactionPlan exports they take do. `simulate` and every other export keep normal versioning;
  `toSimulationLimits({ intent })` is normal-versioned too, and only its intent type is
  experimental.
  The first release is an `evm-simulation` minor.

Not covered: typed-input derivation for the intents that fail as `"unsupportedLimits"` (a tracked
follow-up), the Actions API and app integration, and checks of
its own beyond `simulate`'s (such as debits by unrelated accounts or position health); a plan is
checked only as far as its limits and `simulate`'s own checks go.

## Invariants

- Building a plan for simulation never mutates it, and preview strips only signature references →
  unit tests on the request builder compare the plan before and after.
- Every morpho-sdk prepare function has an intent type that derives limits or fails closed → the
  compile-time exhaustive `INTENT_LIMIT_KINDS` table and a unit test comparing its keys with
  morpho-sdk's `prepare*` exports.
- The limits passed to `simulate` are always the intent's, and caller `limits` only add bounds →
  unit tests compare the request's limits with `toTransactionPlanIntentLimits(intent)` with and
  without caller limits, reject `"none"`, `simulate` limits and unknown keys, and keep the outcome
  on `"constraintViolated"`.
- A plan that does not hold its intent's terms fails before any RPC request → for each of the 15
  intents with a typed-input limit, a unit test changes each signed amount and address and expects
  `"intentMismatch"` on that field; morpho-sdk tests check that `planTransactionPlanIntent` equals
  each prepared operation; a fork test simulates a Vault V2 deposit plan for half the assets, and
  one with a doubled share-price cap, against the intent and expects `"intentMismatch"`.
- A run with omitted logs or incomplete transfer evidence is never `ok` → a unit test removes the
  report's verification and expects `InvalidSimulationResponseError`.
- Preview runs the unsigned steps in `simulate`'s preview mode with every signature request as an
  authorization, and a final run passes the signed requests in final mode → unit tests compare the
  `simulate` request with the expected mode, authorizations and calldata.
- A preview and the signed final run of the same plan report the same signer token deltas and pass
  the same limits → fork tests for Vault V1 and V2 deposits with a permit and Blue
  supply-collateral-and-borrow with a permit and a Morpho authorization, on intent-derived limits.
- Unfunded maker publications pass as an exact publication effect, and a substituted leaf, a
  payload for another tree or a partial cancellation fails as `"intentMismatch"` → Base fork tests
  for lend, borrow, repay and withdraw publications with both ratifiers; a plan without the bundle
  grant fails in simulation.
- Direct Midnight plans pass on their intent-derived limits, and a plan prepared from another
  amount, receiver or cancelled group fails as `"intentMismatch"` → Base fork tests for collateral
  supply into a new market, collateral withdrawal to another receiver, partial repayment with an
  approval and bundle authorization, redeem to another receiver and offer cancellation.
- 0x Lever, Delever and Close plans pass on their intent-derived leverage limit, and a plan
  prepared from other amounts or another quote fails as `"intentMismatch"` → Base fork tests with
  recorded 0x quotes.
- Caller reads that are view calls do not change the steps, the limits passed to `simulate` or the
  outcome, and a reverting read does not fail the run → unit tests compare requests and outcomes with and without
  reads, and a fork test decodes Morpho `position` and `market` before and after a Blue
  supply-collateral-and-borrow plan beside a reverting read.
- `simulateTransactionPlan` adds no state overrides → the existing `simulate` override tests stay
  unchanged, and the preview request carries none.

## Rejected alternatives

- **Record the intent in the plan.** Rejected: it widens the stored format with every preparer's
  parameters and the client already holds them.
- **Caller-passed net-delta limits** (a maximum spend and minimum receipt per token, allowed
  receivers and grants that may stay open). Rejected: every integrator rebuilt them from the form,
  and they could not express share prices, position bounds, referral fees, reallocation penalties
  or leverage bounds, which `simulate`'s operation limits already check.
- **Derive every limit from calldata (`toSimulationLimits`).** Rejected: many quote sides cannot
  come from calldata, and calldata limits compare the plan with itself.
- **Derive limits from the plan's own steps** (a `toTransactionPlanLimits(plan)` helper, shipped
  earlier in this stack). Rejected: a plan always passes limits read from itself, so they cannot
  catch a plan that does not do what the user asked; the intent is the reference.
- **Caller limits that replace the intent's** (`simulate`'s own limits or `"none"`). Rejected: a
  caller could weaken every check by passing the wrong limits; `limits` only tighten, and a caller
  that needs other limits calls `simulate` directly.
- **Plan-only fail-closed policies** (rejecting a self-paid referral fee or an unlimited approval
  that the entity path simulates). Rejected: the plan path matches the entity path, so the two
  never disagree on the same transaction.
- **Placeholder quotes for underivable steps.** Rejected: a `1n` minimum looks like a check and
  protects nothing; those steps fail closed instead.
- **A separate preview transaction.** Rejected: its calldata differs from what is sent and must be
  maintained for every action type; preview reuses the plan's own steps.
- **Intrinsic checks in `simulateTransactionPlan`** (no debit by an account outside an implied
  counterparty set, grants only to registry contracts, position health after the bundle).
  Rejected: they duplicated what `simulate`'s limits and approval allowlist already check, needed
  a growing list of implied counterparties per action type, and added reads; `simulate`'s checks
  on the intent-derived limits are the safety net.
- **State overrides for preview** (allowance and `isAuthorized` storage slots found by access
  list and mapping-layout probes). Rejected: `simulate` already prepares the same permissions in
  preview mode, with its approval allowlist applied, and slot discovery added reads, a deadline
  race and a failure mode for tokens whose slot cannot be found.

## References

- ADR-2026-11-04-transaction-plan-format.
- ADR-2026-10-22-evm-simulation-limits-from-user-inputs.
