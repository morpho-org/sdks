# Threat model

This file states what the Morpho SDKs defend against and what they deliberately trust. Read it before reporting a finding: a report whose only precondition is a trusted party misbehaving is out of scope unless it shows a check the SDK could make against an independent source.

Anything this file does not list as trusted or as an accepted gap is in scope. Each trust boundary and accepted gap has a stable ID below; a triage that closes a finding as out of scope or accepted cites one of these IDs, and a finding that needs a new exclusion needs a change to this file first.

### For auditors

- A High severity finding about a built transaction or an onchain effect needs a proof of concept that reproduces on an Anvil fork at a pinned block, with the SDK calls an integrator would make. A CI or release-pipeline finding needs a reproduction against the workflow, such as a dry run.
- Known issues are tracked in the team's Linear workspace. The open ones that break a property listed here are named as known gaps in [Financial invariants](#financial-invariants); a finding that only restates one is a duplicate.
- Deprecated code that still ships has its own scope: see [Deprecated packages and code paths](#deprecated-packages-and-code-paths).

### Trust boundaries and accepted gaps

| ID                  | Boundary or gap                                                                                                                                                                                                      | Recorded in                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TB-RPC              | The JSON-RPC, `eth_simulateV1`, bundler and paymaster endpoints the integrator configures                                                                                                                            | [RPC](#rpc)                                                                                                                                                                                                                                                                                                                                                                                                     |
| TB-INTEGRATOR       | The client-to-chain pairing, the addresses an integrator registers, and the input choices the per-input table leaves to it                                                                                           | [Integrator inputs and the address registry](#integrator-inputs-and-the-address-registry)                                                                                                                                                                                                                                                                                                                       |
| TB-SNAPSHOT         | Vault V2 snapshots the integrator builds or edits instead of fetching                                                                                                                                                | [Integrator inputs and the address registry](#integrator-inputs-and-the-address-registry)                                                                                                                                                                                                                                                                                                                       |
| TB-MIDNIGHT-API     | Responses of the Midnight API                                                                                                                                                                                        | [Midnight API](#midnight-api)                                                                                                                                                                                                                                                                                                                                                                                   |
| TB-RELEASE          | The release pipeline: dependency code in the `pack` job, the GitHub-hosted runner, pinned actions, Node and npm, and the scripts of the release commit while the `publish` and `release` jobs hold their credentials | [Pack-job tarball contents](#pack-job-tarball-contents-bin-lib-manifest-fields), [Secret and internal-reference scan](#secret-and-internal-reference-scan), [Release plan](#release-plan), [npm publishing credential](#npm-publishing-credential), [Release job token](#release-job-token-before-the-plan-checks), [`release.yml`](https://github.com/morpho-org/sdks/blob/main/.github/workflows/release.yml) |
| AG-APPROVALS        | Unlimited approvals and share permits to registered spenders, and no on-chain share-burn bound for asset-mode vault exits                                                                                            | [ADR-2026-10-21-unlimited-sdk-approvals](./docs/adrs/ADR-2026-10-21-unlimited-sdk-approvals.md), [Approvals and vault exits](#approvals-and-vault-exits)                                                                                                                                                                                                                                                        |
| AG-DEAD-DEPOSIT     | Snapshot-free Blue `supply`, the snapshot-time check, and capped but unallocated Vault V2 markets                                                                                                                    | [ADR-2026-10-30-dead-share-protection](./docs/adrs/ADR-2026-10-30-dead-share-protection.md), [Dead-deposit protection](#dead-deposit-protection)                                                                                                                                                                                                                                                                |
| AG-BLUE-AUTH        | The standing Morpho Blue authorization of `BlueBundlesV1`                                                                                                                                                            | [Morpho Blue authorization for BlueBundlesV1](#morpho-blue-authorization-for-bluebundlesv1)                                                                                                                                                                                                                                                                                                                     |
| AG-PREVIEW          | `evm-simulation` preview mode grants every supplied authorization before the first transaction                                                                                                                       | [Integrator inputs and the address registry](#integrator-inputs-and-the-address-registry)                                                                                                                                                                                                                                                                                                                       |
| AG-RAW-BUILDERS     | Raw action builders check the shape of their inputs only; checks that need state or a clock (credit, position health, dead shares, expiry) run in entity flows                                                       | [Integrator inputs and the address registry](#integrator-inputs-and-the-address-registry), [`AGENTS.md`](./AGENTS.md)                                                                                                                                                                                                                                                                                           |
| TB-TRANSACTION-PLAN | Parsing validates shape and consistency and rechecks attached permit and Morpho authorization signatures offline; it does not establish the plan's authenticity, expiry, or integrator intent                        | [Integrator inputs and the address registry](#integrator-inputs-and-the-address-registry)                                                                                                                                                                                                                                                                                                                       |
| AG-MAKER-BUFFER     | Midnight maker flows and raw Midnight builders apply no LLTV buffer                                                                                                                                                  | [`SECURITY.md`](./SECURITY.md#security-invariants) INV-03                                                                                                                                                                                                                                                                                                                                                       |
| AG-ONCHAIN-BOUNDS   | Vault V1/V2 `withdraw`/`redeem` and Midnight `repayWithdrawCollateral` are bounded only onchain                                                                                                                      | [`SECURITY.md`](./SECURITY.md#security-invariants) INV-07                                                                                                                                                                                                                                                                                                                                                       |

## RPC

The SDKs trust every endpoint the integrator configures:

- the JSON-RPC node behind the viem client or WDK account, including deployless `eth_call` queries, multicall reads, `eth_getCode`, `eth_chainId` and `eth_sendRawTransaction`;
- the `eth_simulateV1` endpoint configured in `evm-simulation`;
- the ERC-4337 bundler and paymaster endpoints configured on the WDK account.

A dishonest endpoint can return any state that decodes correctly, and it can keep that state consistent across calls. A second read, a fallback path or a cross-check through the same endpoint therefore adds no evidence. Detecting forgery would need a source the endpoint does not control, such as a light client with storage proofs or several independently operated nodes. The SDKs include neither.

### What the SDK checks

The SDK does reject an RPC answer when it can compare it with something the RPC cannot forge:

- Fetched market params, including tuples cached from earlier reads, must hash to the requested `MarketId`, else `MarketParamsIdMismatchError`. The all-zero tuple of an uncreated market is accepted, so a lying RPC can hide a market but not swap it. In `evm-simulation` quoted-asset resolution, a mismatched Blue tuple fails with `SlippageCheckUnavailableError` instead, and so does the all-zero tuple, whose zero token cannot be measured.
- In token-paymaster mode, the configured `paymasterAddress` binds the paymaster: WDK rejects a final paymaster response whose paymaster differs from it, and `MorphoProtocolEvm` write methods throw `PaymasterApprovalSpenderMismatchError` before signing when the paymaster quote names another fee-token spender, and throw `PaymasterApprovalGuardUnavailableError` if the installed WDK or AbstractionKit no longer exposes a hook that check uses.
- Reads and sends go through the WDK account's own provider, so one transaction cannot be built on one chain and broadcast on another.
- Token metadata reads fail closed: transport failures that `isTransportError` recognizes (timeouts, rate limits, socket errors, HTTP 408/429/5xx) and JSON-RPC errors that are not revert-shaped propagate instead of being silently defaulted, and an absent or out-of-range `decimals()` read throws `UnknownTokenError` rather than returning `0`. For `fetchToken`, optional `name`, `symbol`, and EIP-5267 domain reads degrade to `undefined` when the call reverts, the contract has no code, or a deployless call exhausts its gas stipend (60,000 for `name`/`symbol`, 100,000 for `eip712Domain`). Direct-read gas exhaustion propagates as a viem error. Malformed `eip712Domain()` or `bytes32` results throw `MalformedTokenMetadataError`; ERC-20 funding then requests an approval instead of a permit. A permit is never signed against an unknown domain name — `getPermitTypedData` throws `MissingPermitDomainNameError` when neither `name()` nor `eip712Domain()` answers.
- An honest endpoint connected to another chain is rejected. `morpho-sdk` entity reads and requirement resolvers share at most one lazy `validateClientChainId` preflight across their nested resolvers and throw `ChainIdMismatchError` before protected state reads. The result is scoped to that invocation, never the client or handle; downstream fetchers retain their own chain-ID lookups, so an operation can still send multiple `eth_chainId` requests. Guarded Blue, VaultV1 and VaultV2 `getRequirements()` normally read `eth_getCode` for each registry target first; VaultV1 `inKindRedeem` and VaultV2 `inKindRedeem` / `forceWithdraw` instead validate the client chain first. These guarded flows probe `eth_chainId` when a target has no code, so a wrong-chain endpoint still throws `ChainIdMismatchError` rather than `MissingContractCodeError`; the resolvers' own chain-ID check runs before allowance and nonce reads; WDK rechecks `eth_chainId` before signing and broadcasting; `simulate()` sends no `eth_chainId` request: a node that rejects the caller-owned client's `chain.id` is reported as `RpcTransportError`, and other wrong-chain failures are reported as ordinary failures of the run, so pointing the client at the right chain is the caller's job. The `chaos: S5 wrong chain` tests cover these paths.

### Accepted gaps

The SDK could check these against a source the RPC cannot forge, but does not yet:

- In token-paymaster mode, the paymaster quote sizes the fee-token approval. `transactionMaxFee` would bound it, but it is optional and not enforced.
- Token metadata: an RPC can make `name`, `symbol` or `eip712Domain` look absent, and make `decimals()` throw `UnknownTokenError`, by answering with a revert-shaped error — a data-less `-32000 "execution reverted"`, including one inside a well-formed JSON-RPC body on a 5xx response with viem before 2.57.12, which drops the HTTP status. It cannot produce `decimals: 0`. The same answer to `PERMIT_TYPEHASH()` makes the SDK request a permit that a token with DAI's permit struct refuses, so the transaction reverts. Telling this apart from a genuinely missing method would need a second source.
- The SDK checks that the RPC's EOA hash is a 32-byte hex value but does not compare it with the signed bytes. A `keccak256` comparison would catch a swapped hash, but not a dropped transaction or a forged receipt.

With a single provider, or a provider array configured with `retries: 0`, an unrecognized send error (`UnknownRpcError`) is rethrown as is and delivery is unknown: the transaction may have reached the node. The error exposes neither the signed transaction nor its local hash, so reconcile using the sender's account nonce and pending transactions before retrying.

### Out of our threat model

Each finding below requires the endpoint to lie, unless its entry names another precondition. Mitigating it would require trusting or independently verifying another source of truth.

#### Vault accounting read by deployless queries (`blue-sdk-viem`)

Vault deposit and V1-to-V2 migration entity handles and TransactionPlan preparers reject deadlines more than seven days after their supplied reference time (or device-clock fallback), with `InputExceedsMaxError`. This limits caller-selected forward accrual, not a stale or forged snapshot's age or rate. Clock-free actions encode caller-supplied price bounds and do not apply this horizon.

Each value comes from the same `eth_call` that returns the vault it describes. Deposit and force-withdraw price bounds are only as honest as these reads; an asset-mode exit's SDK-derived minimum share allowance is not an on-chain share-burn bound.

- A stale `lastUpdate` widens the Vault V2 deposit `maxSharePrice`.
- A raised `maxRate` widens the deposit `maxSharePrice`.
- Understated performance and management fees hide share dilution in deposit pricing.
- A lowered nested V1 `decimalsOffset` overvalues nested shares.
- A lowered nested V1 `totalSupply` inflates modeled assets.
- An inflated nested `lostAssets` inflates Vault V2 accrual.
- Forged fee-recipient eligibility changes the fee shares used in deposit pricing.
- A forged nested `vaultV1Shares` overstates nested assets. Re-reading `balanceOf(adapter)` would ask the same node.
- Inflated `_totalAssets` and `assetBalance` widen the deposit bound.
- An inflated nested `lastTotalAssets` suppresses fee dilution.
- A lowered nested V1 `fee` suppresses fee-share dilution.
- A forged adapter-market `rateAtTarget` widens the deposit bound. Any in-range value is a valid rate, so range checks cannot catch it.
- Spoofed `totalSupply` and `virtualShares` can distort the SDK-derived minimum share allowance for an asset-mode withdrawal.
- An overstated `assetBalance` with understated `virtualShares` widens `maxSharePriceE27`.
- A forged market tuple with forged root share scalars can distort the SDK-derived minimum share allowance for an asset-mode withdrawal.
- A lowered `_totalAssets` raises the SDK-derived minimum share allowance for an asset-mode withdrawal.
- Forged fee rates and fee-recipient flags can distort the SDK-derived minimum share allowance for an asset-mode withdrawal.
- A lowered `totalSupply` widens the deposit `maxSharePrice`.
- A lowered `virtualShares` widens the deposit `maxSharePriceE27`, and a raised one can raise the SDK-derived minimum share allowance for an asset-mode withdrawal.
- A lowered V1 `fee` widens the deadline deposit bound.
- A duplicated `withdrawQueue` id plus a lowered `totalSupply` weakens deposit pricing. MetaMorpho rejects duplicate queue ids (`DuplicateMarket`), so only a forged response has one.
- A forged `market(id)` tuple plus a failed nested `lostAssets()` can distort the SDK-derived minimum share allowance for an asset-mode withdrawal. A v1.1 vault only "fails" that read if the node returns selective errors.
- A failed nested `lostAssets()` plus a forged adapter IRM read can understate the SDK-derived minimum share allowance for an asset-mode withdrawal. The SDK tolerates that revert only because pre-v1.1 vaults lack the function.
- A failed nested `lostAssets()` combined with an understated `assetBalance` or forged `virtualShares` can distort the SDK-derived minimum share allowance for an asset-mode withdrawal.
- A forged scalar or market tuple, combined with an omitted adapter IRM or fee-share leg, can distort the SDK's withdrawal allowance or in-kind redemption preview. The forged read is what makes each exploitable.
- An omitted nested allocation plus a forged `assetBalance` or `totalSupply` widens the deposit price guard. The allocation is now read; the forged read remains.
- A poisoned Vault V2 accounting cap plus the ERC-4337 fee-token approval. The accounting read is out of scope; the approval is the fee-cap gap under "Accepted gaps".

#### Adapter, market-list and identity binding (`blue-sdk-viem`)

The "expected" identity each finding proposes to check (adapter list, market ids, factory membership) is read from the same node that supplied the data.

- `liquidityAdapterInfo` is not rebound to `liquidityAdapter`. Both fields come from one response.
- Adapter allocations are not bound to the adapter's market list, which is read in the same response.
- A legacy-adapter tuple and its nested market describe different markets.
- A forged `adapterType` relabels an adapter. Factory membership would be re-read from the same node.
- A V1 vault has no independent factory-membership read. Any read would go to the same node.
- Duplicate allocations double-count supply shares. The deployed adapter keeps `marketIds` unique, so only a forged response repeats one.
- Extra or foreign adapters are not matched against `adapters(i)`, which the same node answers.
- Truncated liquidity-cap arrays overstate `maxDeposit`.
- A foreign `marketParamsList(i)` row is valued as the adapter's own.
- A wrong factory classification picks the wrong adapter decoder. Factory membership is read from the same node.
- A forged `isAllocator` bit authorizes a custom allocator.
- A truncated inner market list drops a funded market.
- A forged `supplyShares` in the accrual query resizes the reallocation. Binding the allocator query to that snapshot would not help, because the same node answers both.
- A foreign nested V1 vault plus an omitted parent allocation weakens deposit pricing. The allocation is now read; the foreign vault needs a forged read.
- A shortened `adaptersLength()` in the sequential fallback omits funded adapters.
- Repeated adapter entries double-count, or point planning at the wrong adapter.
- An omitted adapter market combined with an understated balance or fee-share count can distort the SDK-derived minimum share allowance for an asset-mode withdrawal.
- Adapter queries return no adapter identity, so foreign state cannot be told from the requested adapter's.
- `GetVaultV2.query` returns no identity the node cannot also forge.
- `morphoVaultV1()` is immutable, so a different nested vault can only come from a forged read.
- Unlike the market-params check above, the market id is itself taken from the adapter's list in the same response, so there is no caller commitment to check.
- Response-supplied cap ids bind the wrong cap tuple.
- The allocator `(canPullFromIdle, penalty)` tuple has no vault identity to bind.

#### Vault V1 queues and allocations (`blue-sdk-viem`)

- A truncated `withdrawQueue` understates `totalAssets`. The fallback reads the same queue from the same node.
- MetaMorpho reverts `updateWithdrawQueue` with `DuplicateMarket`, so a duplicated id requires a forged response.
- A foreign `position()` tuple is labeled as the vault's allocation. `position()` has no vault identity to check.
- A V1 `totalAssets` above the sum of its allocations reads as idle assets the SDK drops. MetaMorpho has no idle balance outside its allocations: idle liquidity sits in an idle market in `withdrawQueue`, and `totalAssets()` sums `expectedSupplyAssets` over that queue ([V1.0](https://github.com/morpho-org/metamorpho/blob/main/src/MetaMorpho.sol)), plus `lostAssets` in [V1.1](https://github.com/morpho-org/metamorpho-v1.1/blob/main/src/MetaMorphoV1_1.sol). Tokens sent to the vault contract are not counted and can only leave through `skim`. `AccrualVault` rebuilds `totalAssets` the same way from the fetched allocations and re-adds `lostAssets` on accrual (`packages/blue-sdk/src/vault/Vault.ts`), for standalone vaults and for vaults nested in a Vault V2 adapter alike. Once the allocations are read at one block and accrued with `accrueInterest` to its timestamp, a fetched total above the accrued `AccrualVault.totalAssets` (allocations plus `lostAssets`) only comes from a forged response.
- Forged market-config caps produced invalid V1 reallocations. That planner was removed, so this no longer applies.

#### Market state (`blue-sdk-viem`)

- `market(id)` returns totals, fee and `lastUpdate` with no identity. Unlike params, nothing hashes back to `id`.
- A forged oracle `price()` changes health and price floors. The oracle is only reachable through the node.
- A forged `rateAtTarget` inflates V1 source withdrawal capacity. Any value within `MIN_RATE_AT_TARGET`..`MAX_RATE_AT_TARGET` is a valid rate, so range checks cannot catch it.
- A false `market(id)`, `assetBalance` or `liquidityData` weakens the Vault V2 force-withdraw price floor.
- A forged dead-holder balance, `convertToAssets` or absolute cap passes the dead-deposit check (see [Dead-deposit protection](#dead-deposit-protection)).

#### Point reads in prepared flows (`morpho-sdk`, `midnight-sdk`)

- A forged `allowance()` skips the approval requirement. The SDK can learn the allowance only from the node.
- `asset()` answers differently on two calls. An honest node cannot change an immutable asset.
- A forged `feeRecipient()` suppresses `VaultIsBlueFeeRecipientError` for an in-kind exit.
- Forged `eth_getCode` suggests a `Setter` ratifier. The caller still chooses the ratifier on `Offer.create`.
- A forged Vault V2 snapshot inflates share authority for an in-kind target. It also needs an attacker-registered `vaultExitBundlesV1` address in the integrator's own registry.

#### `eth_simulateV1` responses (`evm-simulation`)

The sole simulation backend. The SDK never falls back to another backend or retries; the caller-owned viem transport sets its own timeout, retry and fallback policy (the evm-simulation README recommends a single-endpoint `http()` with `retryCount: 0`). Backend output is trusted as execution evidence — a well-formed forged result is not detectable; the checks below catch non-compliant endpoints and inconsistent block responses (a wrong-chain endpoint remains an accepted residual, below) — a dishonest endpoint can pass them all with a consistent forged response.

- The state block is pinned once: looked up from `blockNumber` (default `latest`, `finalized` on Monad) or supplied by the caller as `block`. `eth_simulateV1` selects that exact state with EIP-1898 `{ blockHash: stateBlock.hash, requireCanonical: true }`, binding both same-height and successor responses to the pin, including on Stable. A caller-supplied `block` is first verified with one `eth_getBlockByHash`, before code or asset reads: its number, hash and timestamp must match or the SDK reports `InvalidSimulationResponseError`; a missing block fails as `RpcTransportError`. SDK-resolved pins need no extra lookup. A rejected simulation selector fails closed as `RpcTransportError`, with no number-selector fallback.
- The reported block must be the pinned block or its immediate successor, and a successor must carry `parentHash === stateBlockHash` unless `options.parentHashCheck` is `false` (the default on Stable, 988, whose nodes report a `parentHash` that never matches the pinned block); anything else is `InvalidSimulationResponseError`. A simulated block whose timestamp is earlier than the pinned state block's is rejected the same way. These independent response checks do not replace hash selection.
- `requireCanonical: true` mitigates execution on retained orphaned state by requesting rejection of non-canonical blocks. Probes on 2026-11-19 accepted the flag on all 22 live dev-eRPC chains serving `eth_simulateV1` and local Anvil; unknown hashes and Anvil's discarded orphan were rejected, but enforcement against a retained non-canonical block was not demonstrated.
- Accepted residual: the pin is not re-checked after simulation. A reorg after the node has selected and simulated on the pinned hash is not detected, so `simulate()` can still return `ok: true` for a hash that is no longer canonical. A successful simulation is not proof that the block is still canonical.
- Code and metadata reads outside `eth_simulateV1` also select the pinned block hash with `requireCanonical: true`. The seven chains whose available endpoint lacks `eth_simulateV1` remain unverified (see the README compatibility table).
- A call-count mismatch is a non-bypassable `InvalidSimulationResponseError`.
- Before `eth_simulateV1` is sent, every distinct transaction `to` carrying calldata is checked for
  code from its explicit caller override, when supplied, or at the pinned state block (`eth_getCode`).
  An EIP-7702 `0xef0100<delegate>` designator triggers one delegate code check, using its explicit
  override or one extra pinned `eth_getCode`, even in requests without overrides. A code-less target
  or delegate (including an explicit `"0x"` override) is a
  `SimulationValidationError` naming `transactions[i].to`, because a call to an empty address would
  simulate as a silent success. Value-only transfers to EOAs stay allowed, and a `to` deployed by an
  earlier transaction in the same batch has no code at the state block and is rejected unless supplied
  through overrides — both are
  product decisions. A node that lies about `eth_getCode` (reports code for an empty address, or the
  reverse) falls under the lying-node residual: onchain code is read only from its endpoint.
- A target holding _unexpected_ code (e.g. a token's runtime copied onto the bundler) can execute a
  call as a no-op success that nothing in the code check or execution catches; simulation exposes it
  only through the caller's declared `limits` (slippage/outcome verification). Without declared
  limits this is an accepted residual.
- Transport failures, timeouts, HTTP error statuses and JSON-RPC errors become `RpcTransportError` (`RPC_TRANSPORT_ERROR`, original viem error as `cause`), except the `custom()` provider errors described below; like every other rejection it withholds the transaction, and there is no bypass.
  The result depends on the caller's transport: with viem's default `fetch`, an HTTP error reply labeled `application/json` whose body is not JSON loses its status and is rejected as `InvalidSimulationResponseError`; a `fetchFn` that drops `content-type` from non-2xx replies keeps it an `RpcTransportError` (see the evm-simulation README).
  An HTTP error status stays `RpcTransportError` unless its body is a well-formed JSON-RPC error, which is classified by its code and message as under a 2xx status (so a 500 carrying `execution reverted` is a `SimulationRevertedError`).
  A plain-text body never becomes a `SimulationRevertedError`, whatever its wording: it stays `RpcTransportError` (`InvalidSimulationResponseError` under a 2xx), including a chain-ID rejection. Metadata `eth_call`s (tokens, markets, oracles and the 0x Settler registry) follow the same rule, with two differences: `isMalformedReply` finds the malformed reply inside viem's contract-read errors. First, viem can wrap an HTTP error reply to a required token or market read as an execution error, for example when its text contains "execution reverted" and the request is not batched: the read still fails, but as `SlippageCheckUnavailableError` or `ApprovalCheckUnavailableError`, so those classes do not establish the cause. Second, a `custom()` provider can reject with its own `fetch`'s `TypeError`: metadata reads recognise the known `fetch` failure messages and report `RpcTransportError`, but refuse any other message, such as `terminated`, as `InvalidSimulationResponseError`, while simulation, block and code requests refuse every such `TypeError` that way. A connection error can therefore carry either class, and both withhold the transaction.
  When several `eth_getCode` reads fail, a non-transport failure wins over an outage.
  A malformed answer is not always an outage: a 2xx body that is not JSON (including one truncated mid-JSON) is rejected as `InvalidSimulationResponseError`.
  A JSON body with neither `result` nor `error` (a bare `null` included) from `eth_getBlock*` or `eth_getCode` is also rejected that way, whatever the viem version: viem 2.58.1 and later reject it themselves, and the SDK does with earlier versions. From a metadata `eth_call`, a bare `null` is rejected that way on every version, and any other such body only when viem 2.58.1 or later receives it unbatched. With earlier versions, or as one item of an HTTP batch on any version, it reads as empty return data, which fails a token, market or Lever oracle read and only adds a warning for the 0x Settler registry or an exit's oracle.
  An HTTP batch reply that is not an array answering every request is rejected that way for the requests it leaves out. viem 2.58 reports such an omission as a JSON-RPC `-32603` error, "Missing response for request.", so a provider's own error with that code and message is rejected that way too, unless it comes with an HTTP failure status, which keeps it an `RpcTransportError`.
  viem gives these rejections no code, so `isMalformedReply` matches its wording. An unknown wording falls back to `RpcTransportError`, which still withholds the transaction. Check this again on every viem upgrade with tests that send replies through viem's HTTP transport; tests that build the error objects themselves do not catch every rewording.
  A valid JSON body that is not a JSON-RPC object from `eth_simulateV1` is rejected as `InvalidSimulationResponseError`.
  An `eth_getBlock*` reply with `"result": null` is a missing block, which a lagging node also returns, so it stays `RpcTransportError`. So does a block with a value viem cannot format, such as a `number` that is not a quantity.
  A node-level revert (code 3, or an `execution reverted` / `VM execution error` message under any code) becomes `SimulationRevertedError`, never `RpcTransportError`.
  An `eth_simulateV1` answer of -32601, or a rejection of `validation: false`, becomes `RpcCapabilityError`, an `RpcTransportError` subclass that withholds the transaction the same way. It is checked after the revert, so it can't hide one.
  Only the `eth_simulateV1` block envelope (number, timestamp, hash, `calls` array) is structurally checked and rejected as `InvalidSimulationResponseError`, and a per-call value that fails normalization (a non-quantity `gasUsed`, a present but non-array `logs`, or a log whose `topics` (each must be 32 bytes), `address` or `data` are malformed) is rejected the same way; other per-call fields are trusted: a malformed value from a non-compliant node may be read as a revert (any `status` other than `"0x1"`) or pass through unchecked. An absent or `null` per-call `logs` is treated as no transfers, so a node that drops `logs` hides retained native ETH and retained tokens without an in-block balance read (see below); when operation limits are present, missing call logs throw `ApprovalCheckUnavailableError` instead.
- Calls run with `validation: false` (gas is not charged) and `traceTransfers: true` so native-ETH moves appear as transfer logs. No state overrides are injected automatically. Caller-supplied `stateOverrides` are trusted hypothetical inputs, forwarded without runtime validation or normalization; consumers validate their contents. They apply once before all simulated calls, including checks; they can change balances, nonces, code and storage and make a transaction appear safe or funded when it is not at broadcast. Calldata-target code checks honor explicit code overrides; metadata reads outside `eth_simulateV1` still use pinned onchain state. Integrators must not accept overrides from untrusted users as evidence that an unmodified transaction is safe.
- Reordered results shift effects between transactions. Only the endpoint controls the order.
- A `MALFORMED_TRANSFER_LOG` warning means the parser discarded transfer evidence; the state-backed retention check below still catches a retained balance of a measured token. Both success and failure reports omit `verification` in that case, while retaining warnings and blocking findings from the remaining evidence.
- Incomplete or forged ERC-20 logs hide undeclared sender outflows; a node that ignores `traceTransfers` hides native transfers. Retention at restricted intermediaries is also checked against `balanceOf` reads taken before and after the bundle in the same `eth_simulateV1` block, for every ERC-20 the operations measure, so incomplete or forged logs alone no longer hide those tokens; an endpoint that also forges those reads still can. Native ETH, tokens the operations do not measure and `limits: "none"` bundles still rely on logs alone for retention. With operation limits, net sender losses and positive non-burn outgoing transfers of tokens outside the operation-derived spending set produce non-blocking `UnexpectedTokenTransferError` / `UNEXPECTED_TOKEN_TRANSFER` warnings, including out-and-back transfers. These findings never enter `failures`; a report with only these findings has `ok: true`. A frozen `warnings: readonly SimulationWarning[]` array is always present on success and failure reports, even when empty. Warnings are recursively frozen plain data, not Error instances, with severity `"warn"`, typed code and chain-specific context. The SDK never logs or invokes logging callbacks. Deprecated `options.logger` and `SimulationLogger` remain accepted/exported but ignored through at least one coexistence minor before removal in a future major; consumers must migrate to report warnings. Integrators gating signing must inspect `report.warnings`, even when `ok` is true. `report.verification.retention` records `"checked"` or `"skipped-unsupported-chain"` on successes and failures that reached retention with complete user-transaction logs; omitted user logs (unlike explicit empty `logs: []`), early failures, reverts and unusable transfer evidence omit `verification`. Skips also produce `RETENTION_CHECK_SKIPPED`; malformed transfer logs, wrapped-native mismatches and pre-existing-balance sweeps produce typed warnings. Under the [leverage Settler warnings exception](./docs/EXCEPTIONS.md#leverage-simulation-settler-checks-as-warnings), the leverage verifier's 0x Settler checks may also report a Settler they cannot verify as `ZERO_EX_SETTLER_UNVERIFIED` warnings. All other failures remain blocking. Every transfer from a listed paired emitter is ignored when its primary token is spendable on that chain, without requiring primary transfer evidence or matching transactions, participants, amounts or event counts; ignored paired emitters produce no warning. Existing vault and market tokens are resolved at the pinned block, with two caller-declared Midnight exceptions: `midnightSupplyBlueMakeLend.loanToken` is its subject token, and first-market `midnightSupplyCollateral` or `midnightSupplyCollateralMakeBorrow` uses `assetPaid` as collateral when no validated `market` struct is provided. The latter is not independently verified collateral; supply `market` to bind it to its validated struct. Explicit approvals do not authorize spending; registered wrapped-native spend tokens allow native funding only when that same active pay-in operation measures sender ETH (with wallet-bound native funding limited to gross traced sender ETH debits up to the native value already charged to the bound; incoming ETH and refunds do not offset extra debits), and vault exits allow source shares. Withdrawal-only `midnightRepayWithdrawCollateral` does not authorize the loan token. Preparations reject transfer events separately. Assertion calls are not transfer-checked and must be view calls. `limits: "none"` skips the outflow check for compatibility with funded review bundles and offers no sender-balance protection.
- Combined Blue operations authorize pay-in token spending only when collateral supply or repayment is active. Borrow-only `blueSupplyCollateralBorrow` and withdrawal-only `blueRepayWithdrawCollateral` keep their approvals and placeholder caps but report undeclared round-trip outflows of the inactive pay-in token as non-blocking warnings.
- `AG-SIMULATION-POSITIONS`: declared operation limits also cover owner position decreases. Registered Morpho Blue `Borrow`, `Withdraw`, and `WithdrawCollateral` events, and Midnight `Take` (owner as seller), `Withdraw`, and `WithdrawCollateral` events, must match a declared operation kind, market and measured owner account, or the report includes a non-blocking `UNEXPECTED_POSITION_CHANGE` warning. Midnight collateral withdrawals additionally require the event's collateral token to match an already-resolved quoted collateral index. This also flags same-market borrowing or collateral withdrawal alongside quote-only `blueSupply`. For source collateral withdrawals authorized only by `blueRefinance`, each withdrawn unit must be matched to a registered Blue `SupplyCollateral` on the owner's behalf in a declared target market, with the withdrawal receiver equal to the supply caller. Target supply amounts cannot be reused across withdrawals or refinances. Source and target collateral tokens must match, as resolved by in-block market-parameter reads inside the existing `eth_simulateV1` request, including markets created by the bundle. This binds collateral amounts, tokens and flow accounts without extra RPC requests; full and partial refinances use the same rule. Per flow account, matching reports a warning above 4096 aggregated market/account movements or 10,000 route edges. Matching protocol logs that cannot be decoded, and refinance market-parameter reads that fail, cannot be decoded or return a non-zero tuple for another market, also produce this warning (with `event: "MarketParams"`) instead of a failure. These warnings alone leave `ok: true`; signing integrators must inspect `report.warnings`.
  Accepted residuals: this guard does not cover position increases or positions owned by accounts other than the simulation sender. Except for the refinance matching above, it binds event kinds, markets, accounts and Midnight collateral tokens, not event amounts or receivers; amount protection is limited to the declared quote and position measurements. Refinance matching requires enough target supply, not equality of total source withdrawals and target supplies: extra target collateral is allowed, and logs do not prove the provenance of fungible collateral supplied by the same flow account. A separately declared source collateral withdrawal uses its own limits instead of refinance matching. The guard requires protocol logs from the trusted endpoint; missing transaction logs use the existing transfer-check skip path, and `limits: "none"` remains an explicit opt-out. Consumers accepting untrusted bundles must still declare every position-affecting operation or check the remaining positions themselves.
- A forged `status`/`returnData` shapes the reported outcome; no check can tell it from a real one.
- A result for a different request is accepted. Only the endpoint or a proxy in front of it can swap results.
- A truncated result (fewer calls than planned) is a non-bypassable `InvalidSimulationResponseError`.
- `simulate()` fails a ZeroExLeverageBundlesV1 Lever called directly on the registered bundle whose signed worst swap price (`loanAssets + maxBorrowAssets - penaltyAssets` per `minCollateralToBuy`) is more than `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above its market oracle's `price()`, read at the pinned block hash with `requireCanonical: true` and compared with morpho-sdk's `computeLeverageOracleDeviation`, the math the Lever builder uses (`LeverageOracleDeviationError`). An oracle that reverts, returns no usable data or a zero price fails the Lever with `LeverageOraclePriceUnavailableError`, a malformed reply is `InvalidSimulationResponseError`, and any other failed read is `RpcTransportError`. The price comes from the same endpoint, so a lying node can pass a Lever (the lying-node residual). The read sees onchain state, not caller `stateOverrides`. Accepted residuals: a Lever nested in another contract's call is not found, an oracle move between the simulation block and execution is not rechecked, and a Delever or a Close never fails on its deviation: one called directly on the registered bundle whose signed worst price (`minRepayAssets` per `maxCollateralToSell`, `minLoanOut` per `maxCollateralIn`) is more than `LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING` (15%) below the oracle price, or cannot be compared with it, only adds a non-blocking `LEVERAGE_EXIT_ORACLE_DEVIATION` warning, which a signer that does not reject warnings lets through.
- With a `blueLever`, `blueDelever` or `blueLeverageClose` operation, `simulate()` binds the one sender call to the registered ZeroExLeverageBundlesV1 entry point on the declared market: its signed amounts, its AllowanceHolder `exec` Settler, input token and input amount, and its native value must match the typed inputs and the declared 0x quote before execution (`LeverageOperationMismatchError`), and its signed `maxLtv` must be at most `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up, for a Lever and at most 1 wei below the LLTV, which also excludes `type(uint256).max`, the value that turns the bundle's LTV check off, for a Delever (`reason: "unsafeMaxLtv"`), and the sender's position and wallet changes are bounded by them after execution. The swap's routing is evidenced only by logs (the input-token `Approval` to AllowanceHolder and a `Transfer` out of the bundle), so a lying endpoint can forge that evidence (the lying-node residual). The quote is caller input: the simulation proves the call matches it, not that 0x would fill it at that price; the Lever's oracle check is the only blocking price check. A leverage call nested in another contract's call fails as a missing call.
- An explicit Blue leverage limit requires the builder's `userAddress` as `account`; `simulate()` rejects a missing, invalid or different address before execution. The comparison binds the limit to the simulated direct bundle caller (the smart account itself for Safe or ERC-4337), not `tx.origin`. Both input addresses are caller-provided: this does not authenticate a signer, validate a nested caller or bind a request without an explicit leverage limit.
- A malicious token, not the endpoint, emits a fake `Transfer`. Reading balances from the node adds nothing: a token that lies in its events can also lie in `balanceOf`.
- State and assertion reads run from the owner ([`planExecution`](https://github.com/morpho-org/sdks/blob/main/packages/evm-simulation/src/simulate/plan/plan-execution.ts)), so a token that answers only `zeroAddress` differently cannot make a quoted limit pass while the owner is debited. A token that also lies to the owner remains the out-of-scope malicious-token case above.
- A quoted token or vault contract whose balance or position read writes state. Quote and derivation reads run as ordinary calls from the owner inside the same `eth_simulateV1` state as the user's transactions ([`planExecution`](https://github.com/morpho-org/sdks/blob/main/packages/evm-simulation/src/simulate/plan/plan-execution.ts)), so such a read can change what the user's call does in simulation but not at broadcast. This is the malicious-token case above: a contract that behaves differently when it is read can just as well behave differently between simulation and broadcast, so isolating the reads would not bound it. The token and vault a quote names are integrator inputs (see [Integrator inputs and the address registry](#integrator-inputs-and-the-address-registry)). Market reads go to the Morpho or Midnight contract the SDK resolves, and the one market read that writes state, Blue `accrueInterest` in the before phase, is intended: the transaction triggers the same accrual at broadcast.
- The endpoint serves another chain. `simulate()` sends no `eth_chainId` request; every simulated call carries the client's `chain.id`, and geth rejects a call chain ID that differs from its own chain. That rejection (geth, Anvil, Monad and Stable all check it) surfaces as `RpcTransportError`. A wrong-chain endpoint can also fail without a chain-ID rejection: the block lookup or a metadata read returns "block not found" for a block that does not exist on that chain, and with a supplied `block` or `blockNumber` above that chain's head `eth_simulateV1` itself can return "header not found" while resolving the base block, before checking the per-call `chainId`. A quoted market or vault that does not exist on the served chain fails asset resolution with `SlippageCheckUnavailableError`; so does a failed planned state read reported by `executePlan`'s response parser. A calldata target with no code on the served chain fails the contract-code check with `SimulationValidationError`. These are reported as ordinary failures of the run; the SDK does not label them as wrong-chain. Pointing the caller-owned client at the right chain, and choosing its retry and fallback policy, is the caller's job. An endpoint that ignores the field or lies about execution can still simulate against the wrong state; trusting the endpoint remains an accepted residual.
- Results carry no block provenance: the pinned state block is resolved and checked internally but not returned on `SimulationResult`; callers that need a reproducible pin must pass an explicit `blockNumber` or `block`.
- Sender grants outside the operation-derived set plus explicit `limits.approvals` are rejected (see [ADR](./docs/adrs/ADR-2026-10-22-evm-simulation-approval-allowlist.md)); Morpho `SetAuthorization` grants are checked whatever their authorizer, so a grant by a contract the sender controls, such as its BlueBuyCallback, is rejected unless derived or listed (see [ADR](./docs/adrs/ADR-2026-12-09-evm-simulation-morpho-authorizations-from-any-authorizer.md)); the allowlist does not bound approval amounts, restrict call targets or recipients, or check ERC-777 operator grants. Midnight `setIsAuthorized` grants are checked by the same allowlist from the registered Midnight contract's `SetIsAuthorized` logs whenever the sender is `onBehalf` or `caller`; sender-called grants for another account need an explicit matching `midnightAuthorization` entry. Every Midnight operation allows `midnightBundlesV2` on behalf of the sender; `midnightSupplyCollateralMakeBorrow` and `midnightSupplyBlueMakeLend` also allow both ratifiers, while plain `midnightSupplyCollateral` allows only `midnightBundlesV2`; other grants need a matching `midnightAuthorization` entry, and revocations pass; ratifier root ratification (`SetIsRootRatified*` events) is not checked.

#### Chain identity and transaction submission (`wdk-protocol-lending-morpho-evm`)

- A fork with the same chain id passes every check. A transaction signed against it is valid on the canonical chain, with bounds from forged state, so the risk is a lying RPC's; any check would ask the same endpoint.
- A provider reports chain A while serving chain B. Only the provider can answer `eth_chainId`. The `morpho-sdk` test `accepted residual: provider lying about eth_chainId` pins this: such a client is not rejected with `ChainIdMismatchError`.
- Failover to another backend with the same chain id is accepted. EIP-155 bytes are valid on every node of that chain.
- `LiquidityLoader` labels snapshots with `client.chain.id` while reading the transport's chain. This needs no lying endpoint, only a client paired with the wrong transport, and the integrator owns that pairing.
- A stale `block.timestamp` shortens the one-hour reallocation horizon. The same node supplies the caps and balances that horizon protects.
- The wallet switches chains between a requirement being returned and the caller sending it. This needs no lying endpoint. Approval and authorization requirements (Blue or Midnight), from `morpho-sdk` resolvers such as [`getBlueAuthorizationRequirement`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/requirements/blue/getBlueAuthorizationRequirement.ts) and [`getMidnightAuthorizationRequirement`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/requirements/midnight/getMidnightAuthorizationRequirement.ts), from the WDK adapter's `getBorrowRequirements()`, `getRepayRequirements()`, `getSupplyCollateralRequirements()` and `getWithdrawCollateralRequirements()`, or from `getRequirements()` on its prepared actions (such as `prepareSupply()`), are plain [`Transaction`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/types/action.ts) objects (`to`, `value`, `data`, `action`) with no chain id. The resolver checks its client's chain before returning, and the [adapter](https://github.com/morpho-org/sdks/blob/main/packages/wdk-protocol-lending-morpho-evm/src/morpho-protocol-evm.ts) rechecks the provider chain after resolving, but neither sends the requirement: the caller does, with its own `account.sendTransaction`, on whatever chain the wallet is on by then. The caller checks the wallet chain before each send, as it owns the wallet and any switch; a requirement resolved on one client and sent through another is likewise a pairing the integrator owns. Sends the adapter makes itself (`submit()`, `borrow()`, `withdrawCollateral()` and the other operations) recheck the provider chain and throw `ChainIdMismatchError` after a switch, and with `supportSignature: true` the Blue authorization is signed and folded into the BlueBundlesV1 call the adapter sends, so no separate authorization transaction is returned.

## Financial invariants

Protocol-math properties the SDK must preserve when it computes an amount, bound or check for a transaction. A computation that breaks one is in scope, including in a flow not named here. Each is either enforced, with the code and test that pin it, or a known gap.

| ID                   | Invariant                                                                                                                                                                                      | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FI-DEAD-DEPOSIT      | A supply or deposit into a near-empty Blue market or vault is rejected.                                                                                                                        | Opt-in. Entity flows and builders do not enforce it; integrators call the exported `validateBlueMarketDeadShares`, `validateVaultV1DeadShares` or `validateVaultV2DeadShares` on their snapshot before building ([`deadShares.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/deadShares.ts), [`deadShares.test.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/deadShares.test.ts)); see [Dead-deposit protection](#dead-deposit-protection). The snapshot-free Blue `supply` overload is AG-DEAD-DEPOSIT.                                                                      |
| FI-ZERO-ELAPSED-LOSS | Vault V2 accrual applies losses its adapters realize, even when no time has elapsed since `lastUpdate`.                                                                                        | Enforced. At `lastUpdate`, `AccrualVaultV2.accrueInterest` still reads its adapters' real assets, so a loss realized in the same block lowers total assets, as the vault contract does ([`VaultV2.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/vault/v2/VaultV2.ts)); the property `behavior: elapsed 0 with a loss matches accrueInterestView` in [`VaultV2.accrueInterest.property.test.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/vault/v2/VaultV2.accrueInterest.property.test.ts) checks it against a reference model of the contract's `accrueInterestView` defined in that test file. |
| FI-MAX-CAPS          | A `MAX` deposit amount respects the vault's absolute and relative caps, counting interest pending on the liquidity adapter's allocation.                                                       | Enforced. Vault V2 `maxDeposit` adds the liquidity adapter's pending allocation increase to each of its cap allocations before applying the caps ([`VaultV2.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/vault/v2/VaultV2.ts), [`VaultV2.test.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/vault/v2/VaultV2.test.ts)). It reads the snapshot as given, so the snapshot must be accrued to the inclusion time.                                                                                                                                                                                  |
| FI-ACCRUED-CREDIT    | A Midnight redemption is checked against the position's credit after accruing fees and realized losses.                                                                                        | Enforced in the entity redemption flow ([`midnight.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/entities/midnight/midnight.ts), [`midnight.test.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/entities/midnight/midnight.test.ts)). The raw `midnightRedeem` action encodes the units it is given and leaves the credit check to the contract (AG-RAW-BUILDERS).                                                                                                                                                                                                                            |
| FI-ROUNDING          | Share and asset conversions round in the protocol's favour, as the contracts do: fewer shares minted or more assets paid on supply, more shares burned or fewer assets received on withdrawal. | Enforced in Blue market and Vault V2 conversions ([`Market.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/market/Market.ts), [`VaultV2.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/vault/v2/VaultV2.ts)), with property tests in [`Market.property.test.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/market/Market.property.test.ts) and [`VaultV2.property.test.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/vault/v2/VaultV2.property.test.ts).                                                                                         |

## Dead-deposit protection

A nearly empty Blue market or vault lets the first depositor inflate the share price by donation, so later deposits round to few or zero shares. Protocol and curators mint a dead deposit at `DEAD_ADDRESS` (`0x…dEaD`) to close this.

### Integrator checks

Builders do not enforce the dead-deposit rule. Integrators should call the exported
`validateBlueMarketDeadShares`, `validateVaultV1DeadShares`, or `validateVaultV2DeadShares`
validator on their snapshot before building.

- Only shares at `DEAD_ADDRESS` count; Vault V1.1 shares at `address(1)` do not.
- A Vault V2 market with a positive cap but no current allocation is not checked; a later
  reallocation can reach it.
- The snapshot can change between fetch and inclusion, and nothing enforces the check onchain.
- The thresholds are a Protocol rule, not proof that a market cannot be inflated.

## Approvals and vault exits

The following accepted behaviors are recorded in [ADR-2026-10-21-unlimited-sdk-approvals](./docs/adrs/ADR-2026-10-21-unlimited-sdk-approvals.md) and [ADR-2026-12-18-unlimited-approvals-by-default](./docs/adrs/ADR-2026-12-18-unlimited-approvals-by-default.md), which makes unlimited approvals the default for every spender shipped in the address registry:

- Classic ERC-20 approvals and vault-share approvals or permits to registered spenders are unlimited and remain in place for reuse. Per-token uint96 caps and USDT zero-reset behavior remain; ERC-2612 token permits and Permit2 SignatureTransfer remain exact.
- Asset-mode Vault V1/V2 withdrawals, the asset-mode `migrateToV2` source leg, and in-kind redemption have no on-chain share-burn bound. A share-price drop before inclusion can burn more shares than quoted. The SDK-derived minimum share allowance only decides whether a new approval or permit is requested; it does not cap the on-chain share burn.
- A vault-share permit whose nonce is already used, for example by another exit prepared from the same nonce, is not rejected by `buildTx`: [`selectBundlesSharesPermitSignature`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/bundles/common.ts) checks the spender, amount and deadline, not the nonce, which is onchain state. The bundles' `submitPermit` ([TokenLib](https://github.com/morpho-org/bundles/blob/main/src/libraries/TokenLib.sol)) skips a permit whose nonce the vault has already passed, so the exit runs on the existing allowance. Every SDK share permit authorizes `maxUint256`, which both vault versions leave in place on transfer, so when an earlier SDK share permit to the same bundle used the nonce, that allowance is unlimited and asset-mode withdrawals, the asset-mode `migrateToV2` source leg, and in-kind redemption keep the unbounded share burn described above. If another permit or approval used the nonce or changed the allowance since, the exit reverts or spends at most that allowance. In every case, shares-mode exits stay bounded by their fixed share amount, and V2 `forceWithdraw` by `minSharePriceE27`.

## Morpho Blue authorization for BlueBundlesV1

- Blue borrows, collateral withdrawals, supply withdrawals and refinances run through `BlueBundlesV1`, which must be authorized on Morpho Blue for the user. When `supportSignature` is off (the default in `morpho-sdk` and in `@morpho-org/wdk-protocol-lending-morpho-evm`), [`getBlueAuthorizationRequirement`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/requirements/blue/getBlueAuthorizationRequirement.ts) returns a standalone `Morpho.setAuthorization(BlueBundlesV1, true)` transaction to send before the operation. That grant covers every Blue market and never expires. If the user sends it and then abandons the operation, it stays active, and later operations get no authorization requirement. With `supportSignature` on, the SDK submits the signed authorization inside the operation itself, and it also stays active afterwards. The signature covers only Morpho's `Authorization` fields, not the operation, so once the operation's calldata is public (for example a broadcast transaction that reverts or is replaced), anyone can submit the unused signature through `Morpho.setAuthorizationWithSig` and turn on the same grant until the signature's deadline. No `getRequirements()` flow returns a revocation.
- This is accepted: the SDK only requests authorization for the chain's registered `BlueBundlesV1` and throws `UnsupportedAuthorizationOperatorError` for any other operator. [`BlueBundlesV1`](https://github.com/morpho-org/bundles/blob/main/src/blue/BlueBundlesV1.sol) has no owner or upgrade path and only acts on the positions of the account that calls it, so another account cannot use the grant against the user. What remains is the user's trust in that contract's code, the same trust the operation already requires. A user who wants no standing grant can revoke it after the operation: send `Morpho.setAuthorization(BlueBundlesV1, false)`, which the SDK does not build, or sign a revocation built by [`encodeBlueSignatureAuthorization`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/requirements/encode/encodeBlueSignatureAuthorization.ts) with `isAuthorized: false` and submit it through `Morpho.setAuthorizationWithSig`.

## Midnight API

`midnight-sdk`'s `MidnightApi` client trusts the Midnight API endpoint the integrator configures, and the `morpho-sdk` Midnight take flows trust the quotes built from it. The API chooses which offers to return, in what order, and how many units of each it says are still takeable. Like an RPC, it can keep a forged view consistent across calls.

The API cannot change an offer's terms. When the take executes, Midnight checks that the maker authorized the offer's ratifier and that the ratifier accepts the offer, then applies the offer's own expiry, price and cap. A forged quote can make one offer fill less or fail, but cannot fill an offer beyond its terms. What bounds the taker's result onchain is the target bound the caller passes to the Midnight Bundles V2 call (`minUnits`, `maxUnits`, `maxBuyerAssets` or `minSellerAssets`), not the quote.

### What the SDK checks

- Book market params must hash to their returned ids; single-book requests also match the requested id, and book-list results satisfy requested filters. Each returned offer's market id is checked against its embedded market. Book quotes and book takeable-offer responses are bound to the requested market and side, and the general takeable-offer route enforces requested maker, market and group filters; mismatches raise `InvalidMidnightApiResponseError`.
- `fetchBookQuote` requires exactly one positive caller target (`units` or `assets`) and rejects invalid targets before fetching with `InvalidMidnightApiQuoteTargetError`.
- Takeable offers' `max_units`, `max_assets`, `continuous_fee_cap`, market `rcf_threshold`, and collateral `lltv` and `liquidation_cursor` must be non-negative uint256 decimal strings. Numeric `start`, `expiry`, market `chain_id` and `maturity` must be non-negative safe integers.
- Each takeable offer must be executable: `receiverIfMakerIsSeller` is an address, and is non-zero on sell offers (the take builders also reject such an offer with `MidnightTakeableOfferZeroSellerReceiverError`), and its caps pass `OfferUtils.validateOfferCaps`.
- A takeable offer's `units` must be a non-negative uint256 decimal string and cannot exceed the offer's own `maxUnits` when the offer is capped in units.
- When `fetchBookQuote` is given `averageWorstPrice` or `slippage`, it recomputes the average price of the returned offers from the offers' own ticks and rejects a quote outside the guard. With an explicit `averageWorstPrice`, the returned `averageWorstPrice` is the caller's guard, so a bound derived from it is the one the SDK checked.

### Accepted gaps

The SDK could check these without trusting the API, but does not yet:

- For an offer capped in assets (`maxAssets`), the units implied by that cap are not compared with the returned `units`.

### Out of our threat model

Each item below requires the API to lie. Checking it would need a source the API does not control, such as an RPC read of each offer's consumed amount or an independent copy of the book.

- The API claims more units than remain on an offer, because part of it was already consumed onchain. The quote then looks deeper than it is. The bundle takes only what remains on that offer and moves on to the next one, so the fill can come from worse offers, but it stays within the caller's target bound or the call reverts.
- The API omits better offers or returns them out of order. The SDK cannot see the full book, so the quote can be worse than the best available, but never worse than the caller's guard.
- In `slippage` mode, the API sets both the reference price and the guard. Callers that need a guard the API does not set pass `averageWorstPrice` instead.
- `averageBestPrice`, `availableAssets` and `availableUnits` are returned as the API reports them. Size target bounds from the caller's own target and guard, not from these fields.

## Pack-job tarball contents (bin, lib, manifest fields)

Reports whose only precondition is malicious dependency code already running in the `pack` job of the public
[`release.yml`](https://github.com/morpho-org/sdks/blob/main/.github/workflows/release.yml)
are out of scope for file contents and manifest fields other than identity and `publishConfig`.
A bypass of the publish job's checksum, layout or collision checks stays in scope.
Such code can rewrite compiled `lib/` files or manifest fields (`bin`, `exports`, `main`,
`dependencies`) while keeping the package name and version. Binding one field such as `bin`
to the source manifest adds no protection: the same actor can put the payload in `lib/`,
which runs when the consumer imports the package. Even when a `bin` runs from a consumer's npm
script without importing the SDK, consumers install the SDK in order to import it and the same
actor already controls every file they run from the package, so a `bin` adds no capability.
Comparing compiled bytes with source would
require rebuilding, either running dependency code beside the OIDC token or using the same
dependencies in another unprivileged job and reproducing the same bytes.

The controls on that precondition are the frozen-lockfile install in `pack`
([`release.yml`](https://github.com/morpho-org/sdks/blob/main/.github/workflows/release.yml)),
the three-day minimum release age (`minimumReleaseAge = 259200`, in seconds) in
[`bunfig.toml`](./bunfig.toml), and the dependency lifecycle-script allowlist
(`trustedDependencies`) in [`package.json`](./package.json). Bun has no strict
missing-timestamp switch; in the development repository, the required
`public-scan / Generate and scan the public tree` check runs
`scripts/check-release-age.ts` to validate npm publication timestamps for registry
identities added since the merge base.
Non-workspace entries must use the default npm registry source; tarball URLs and Git sources are rejected.
Missing or invalid timestamps fail the check, including for release-age exceptions.
Every workflow install also runs `node scripts/check-release-age.ts --all` first,
validating the entire lockfile before dependency code can execute, including in
the public release pipeline. Locally, `bun run install:checked` performs that
validation before a frozen install. `bun run deps:add` and `bun run deps:update`
resolve with `--lockfile-only --ignore-scripts`, validate, then install frozen.
Their optional `--workspace packages/<name>` selects an existing workspace for
resolution only; validation and installation remain at root, and outside, nested
or symlinked directory paths are rejected.
The checked-in Bun configuration runs the release-age security scanner even on
raw `bun add`, `bun update`, and `bun install`. The scanner aborts installation
if the source or publication timestamp of a resolved package cannot be verified.
Bun runs it before installing dependencies, not as a lifecycle hook.
See also the
[dependency policy](./SECURITY.md#dependency-policy).

### Deployless artifact verification and Git index flags

The release workflow's `pack` job runs `build:ci`, which first runs `verify:deployless-artifacts` from `package.json`. It recompiles Solidity under `packages/blue-sdk-viem/contracts` and `packages/midnight-sdk/contracts`; compilation removes stale generated query files whose source was removed and rejects unexpected files under `src/queries`. The gate then fails if tracked query files differ from `HEAD` or untracked files remain. The `pack` job starts from a fresh checkout with no `assume-unchanged` or `skip-worktree` flags in its index.

Clearing or rejecting those flags would not add protection against code already running in `pack`: setting them already requires that code, which has write access to `.git` and can rewrite `lib/` or the tarballs after the gate. The gate catches drift in honest builds; it does not independently verify build output.

### What the publish job checks

The npm publish job installs no workspace dependencies. It downloads the npm 11.21.2 distribution through `scripts/publish/setup-npm.ts`, verifies its hard-coded SHA-512 before extracting or executing it, and runs no install lifecycle scripts. It treats packed tarballs as untrusted input: `scripts/publish/verify-release-set.ts` checks tarball checksums against the `SHA256SUMS` written by `pack` (transport integrity only), checks archive layout and path collisions, and checks package names, versions, identity and `publishConfig` against the packages declared at the commit. A bypass of those checks remains in scope, as described above.

Before any npm mutation, `scripts/publish/plan-npm-publish.ts` validates the whole release set against registry state and explicit rollback pins. On `main`, an already-published stable version can move to `latest` through `npm dist-tag add` only when `next` points to that exact version, `latest` is older, no rollback pin holds it and npm's `versions[version].dist.integrity` exactly matches the SHA-512 of the verified release tarball. Missing integrity metadata or different bytes fails the whole plan before any tag move or upload; the planner does not trust version strings alone. This relies on npm's integrity metadata describing the immutable published tarball; it does not independently re-download or verify the historical publication's provenance. Promotions run before new uploads with `npm publish --provenance --ignore-scripts`. Trusted publishers must separately enable **Allow npm dist-tag**; this external npm permission is not verified by the repository's GitHub protections check.

## Secret and internal-reference scan

The public [`release.yml`](https://github.com/morpho-org/sdks/blob/main/.github/workflows/release.yml)
does not scan file contents: its `publish` job checks the tarballs' checksums, layout, collisions,
identity and `publishConfig`, not whether a file holds a secret or an internal reference. That scan
runs earlier, in the private release pipeline, before the sync App pushes a release commit to
`morpho-org/sdks`:

- It scans the generated public tree, before anything is installed, for internal references
  (issue keys, internal links, hosts and repository names) and credential formats (private keys,
  mnemonics and API tokens).
- It installs, builds and packs a clean copy of that tree with the commands the `pack` job of
  `release.yml` runs (frozen-lockfile install, `bun run build:ci`, `scripts/publish/pack.ts`), then
  scans every file inside the resulting tarballs in a separate job that installs nothing. A finding
  in a tarball always blocks: the scan's exception list applies only to tree files.
- The release is pushed only when both scans pass, and the sync refuses to push a commit whose tree
  differs from the scanned one, named by the commit's `Public-Tree` trailer. That commit is the one
  `release.yml` builds and publishes.

### Out of our threat model

- A secret or internal reference that only the `pack` job of `release.yml` adds to the tarballs.
  That job has a read-only token, no environment and references no secrets, so its build has none
  to embed. Dependency or build code rewriting the packed files is covered by
  [Pack-job tarball contents](#pack-job-tarball-contents-bin-lib-manifest-fields). Repeating the scan
  in the `publish` job would recheck bytes built from the already scanned tree, and code able to
  change those bytes could also encode a payload that no pattern scan recognizes.

## Integrator inputs and the address registry

Midnight API quote requests require exactly one strictly positive `units` or `assets` target. Invalid targets throw `InvalidMidnightApiQuoteTargetError` before any HTTP request.

The SDK trusts the configuration its integrator registers and the input choices the table below
leaves to it (TB-INTEGRATOR). An attacker-chosen value in one of those choices is not a
vulnerability; a value the SDK is listed as rejecting, or should reject because a sibling flow does,
is in scope.

- **Stored TransactionPlan inputs (TB-TRANSACTION-PLAN).** A plan restored with
  `parseTransactionPlan` passes structural and internal-consistency checks: supported versions and
  actions, field types and uint256 ranges, unique IDs, references, per-action chain/account agreement
  and permit/action consistency, including already-signed requests. Extra keys are allowed. Parsing
  rechecks attached ERC-2612 permit and Morpho authorization signatures against their expected
  signers. It does not check whether the plan has expired, live state, or action-layer business
  constraints, and does not establish the plan's authenticity. Tampered unsigned fields can pass. Plans
  supplied directly can bypass parsing entirely. `getPendingSignatureRequests`
  and `buildTransaction` check signature requests for consistency with their referencing actions and encoding arguments:
  chain, token or vault, owner, registered spender, amount, nonce, deadline and typed-data schema.
  They recheck attached signatures offline: `getPendingSignatureRequests` checks all of them;
  `buildTransaction` checks only the signatures referenced by the selected step.
  Those checks do not validate the stored action inputs, such as the referral fee and recipient,
  `maxSharePrice`, vault or amount, against the integrator's intended operation. Integrators must
  protect stored plans from tampering; parsing and building are not a substitute for that protection.
  `applySignatures` validates all requests against their actions, rechecks attached signatures
  that are not being replaced (including when given no updates), and rejects unknown or duplicate
  input IDs. It verifies each supplied signature against its typed data and expected signer before
  attaching it. Verification uses local ECDSA recovery with no client or RPC; the EIP-712 domain binds
  the signature to the action's chain. Only low-s compact or serialized ECDSA signatures accepted by
  the bundle's permit parser are supported. Contract wallets should use `supportSignature: false` (direct approvals),
  because deployed bundles consume `v/r/s`, not arbitrary ERC-1271 or ERC-6492 signatures.
- **Client and chain pairing.** Entities and actions check that the viem client declares the chain
  they were asked to build for (`ChainIdMismatchError`). Entity reads and requirement resolvers also
  ask the transport for `eth_chainId`, so a client whose honest transport points at another network
  fails before their allowance, nonce or position reads. Guarded `getRequirements()` flows also
  check registry targets with `eth_getCode`; missing code triggers a fallback chain probe.
  Native-funded Blue and vault deposit requirements validate the served chain even when all targets
  have code. When no token or authorization resolver checks the chain, that validation runs
  concurrently with the code checks. Synchronous builders (`buildTx`) check only the declared chain; their
  inputs come from those reads. VaultV1 `inKindRedeem` and VaultV2 `inKindRedeem` /
  `forceWithdraw` validate the client chain before their code checks. A transport that lies about
  `eth_chainId` falls under [RPC](#rpc).
- **Vault V2 `forceRedeem` handle inputs.** [`forceRedeem`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/entities/vaultV2/vaultV2.ts)
  copies the caller's `deallocations` (including each entry's market parameters) and
  `redeem.shares` when the handle is created, so changes the integrator makes before
  `buildTx()` are not encoded. At build time
  [`vaultV2ForceRedeem`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/vaultV2/forceRedeem.ts)
  still rejects an empty deallocation list and non-positive shares or amounts, and the recipient
  and `onBehalf` are always the `userAddress` given when the handle was created.
- **Per-input checks.** The table below lists, for each input an integrator passes, what the SDK
  rejects and what it uses as given. If any SDK flow rejects a value of an input, every sibling
  flow that takes the same input must reject it too: a sibling that does not is a bug, not an
  integrator choice. Siblings are flows of the same layer: a raw action builder is not a sibling
  of its entity flow (AG-RAW-BUILDERS), and differences listed with an ID above stay accepted. An
  input the table does not leave to the integrator is in scope.

| Input                                       | The SDK rejects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The SDK uses as given, and why                                                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Receiver                                    | Every Midnight flow that takes a `receiver` or `collateralReceiver` (`takeBorrow`, `supplyCollateralTakeBorrow`, `takeWithdraw`, `withdrawCollateral`, `repayWithdrawCollateral`, `takeRepayWithdrawCollateral`, `redeem`) rejects the zero address (`MidnightZeroReceiverError`) and a Midnight protocol contract or market token (`MidnightContractReceiverError`); a positive referral fee's recipient is checked the same way ([`validateMidnightReceiver.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/validateMidnightReceiver.ts)). The WDK adapter's optional `to` must equal the wallet (`AddressMismatchError`, [`morpho-protocol-evm.ts`](https://github.com/morpho-org/sdks/blob/main/packages/wdk-protocol-lending-morpho-evm/src/morpho-protocol-evm.ts)). Blue and vault builders take no receiver: proceeds go to `userAddress` or the sender.                                                                                                                                                                        | Any other address, including contracts outside the Midnight deployment. Where funds go is the integrator's choice; the SDK rejects only receivers that burn funds or leave them inside the protocol. |
| `userAddress` / `onBehalf`                  | Signing flows (ERC-2612 and vault-share permits, Blue authorization signatures) require the client's account to equal `userAddress` (`MissingClientPropertyError`, `AddressMismatchError`, [`validate.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/validate.ts)) and verify the recovered signer (`InvalidSignatureError`, [`signAndVerifyTypedData.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/signAndVerifyTypedData.ts)). Midnight rejects a zero `onBehalf` (`MidnightZeroOnBehalfError`) and a zero entity account (`MidnightZeroAccountError`, [`validateMidnightAccount.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/validateMidnightAccount.ts)). An authorization or permit signature whose owner is not `userAddress` is rejected (`DepositOwnerMismatchError`, [`actions/blue/common.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/blue/common.ts)). The WDK adapter's `onBehalfOf` must equal the wallet. | Transaction builders encode `userAddress` without comparing it to a connected account: they hold no wallet, and the contracts check that the sender may act for that address.                        |
| Chain                                       | See _Client and chain pairing_ above (`ChainIdMismatchError`, [`validateClientChainId.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/requirements/validateClientChainId.ts)). A Midnight market must name the chain's registered Midnight (`MidnightMarketAddressMismatchError`, [`validateMidnightMarket.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/validateMidnightMarket.ts)), and typed data is signed only for the client's chain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | An endpoint that lies about `eth_chainId` (TB-RPC).                                                                                                                                                  |
| Market params / IDs                         | Blue builders, `client.morpho.blue` and `MorphoBlue` recompute the ID from the tuple (`MarketIdMismatchError`, see _Market params identity_ below). Midnight maker flows reject offers for another Midnight market or ratifier (`MidnightOfferMarketAddressMismatchError`, `MidnightOfferRatifierMismatchError`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Which market to use, with its oracle, IRM and LLTV: a product choice of the integrator.                                                                                                              |
| Vault, adapter, token and spender addresses | Approval spenders must be registered (`UnsupportedErc20ApprovalSpenderError`, [`validateRequirementSpender.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/validateRequirementSpender.ts)), and so must Blue authorization operators (`UnsupportedAuthorizationOperatorError`), except a leverage revoke (`encodeLeverageAuthorization` with `isAuthorized: false`), which may name any `operator` because it only removes a grant, and Midnight authorization targets (`UnsupportedMidnightAuthorizationTargetError`); these comparisons ignore address case. Malformed Vault V2 reallocation addresses throw `InvalidReallocationAddressError` ([`validate.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/validate.ts)). Registry targets without code throw `MissingContractCodeError`, except the ZeroExLeverageBundlesV1 morpho-ts ships, in the Blue leverage flows (see _Address registry_ below); a leverage bundle registered with `registerCustomAddresses` is checked.                    | The vault address: builders encode it as given, since which vault to use is the integrator's choice. Registered addresses are TB-INTEGRATOR.                                                         |
| Amounts / `MAX`                             | Negative and above-`uint256` values (`NegativeInputError`, `InputExceedsMaxError`), a zero exit amount (`NonPositiveInputError`), both assets and shares on a Blue withdrawal (`MutuallyExclusiveWithdrawAmountsError`), and unbounded Midnight take targets (`UnboundedMidnightTakeInputError`). How `MAX` amounts are computed is FI-MAX-CAPS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The amount itself.                                                                                                                                                                                   |
| Deadlines                                   | A zero or above-`uint256` deadline in every builder (`NonPositiveInputError`, `InputExceedsMaxError`). Entity flows and signature encoders also reject an expired deadline (`ExpiredDeadlineError`); Midnight rejects a take deadline beyond its window (`MidnightTakeDeadlineTooFarError`) and an expired offer (`MidnightOfferExpiredError`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | A past deadline passed straight to an action builder: builders read no clock, and the chain rejects it.                                                                                              |
| Signatures / permits                        | A vault-share permit with the wrong type, spender, amount or deadline (`BundlesPermitMismatchError`, [`actions/bundles/common.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/bundles/common.ts)), a Blue authorization signature for another operator (`BundlesRequirementSignatureMismatchError`, [`actions/blue/common.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/actions/blue/common.ts)), an unexpected or ambiguous signature (`UnexpectedRequirementSignatureError`, `AmbiguousRequirementSignaturesError`), and a signature that does not recover to the signer (`InvalidSignatureError`).                                                                                                                                                                                                                                                                                                                                                                                                       | Whether the permit nonce is unused: it is on-chain state, see [Approvals and vault exits](#approvals-and-vault-exits).                                                                               |

- **Midnight ratifier and deployment pairing.** An Ecrecover ratifier checks delegated signers
  against the Midnight instance fixed at its deployment (immutable `MIDNIGHT` in the Midnight
  `EcrecoverRatifier` contract), while the Midnight instance that runs a take only checks that the
  maker authorized `offer.ratifier` there (`isAuthorized[offer.maker][offer.ratifier]` in
  `Midnight.take`). That maker authorization is the boundary that pairs them: authorizing a ratifier
  bound to another instance lets every signer the maker authorized on that instance ratify the
  maker's offers on this one. The SDK never grants it: Midnight authorization builders and
  requirements accept only `midnightBundlesV2` as a grant target
  (`UnsupportedMidnightAuthorizationTargetError`,
  `packages/morpho-sdk/src/actions/midnight/authorization.ts`), and the shipped registry pairs each
  chain's `ecrecoverRatifier` with its `midnight` (`MIDNIGHT()` read onchain on Ethereum, Base, Arc
  and Robinhood returns the registered `midnight`). The low-level signing and payload helpers
  (`EcrecoverRatifier` / `EcrecoverRatifierUtils` `typedData`, `digest`, `sign`, `ratifierData`,
  `ratify`, and `Payload.encode`) sign and encode the `offer.ratifier` and `market.midnight` they
  are given without reading the ratifier's `MIDNIGHT()`. A check there would not bind a delegate,
  who can sign the same EIP-712 typed data without the SDK. The `morpho-sdk` Midnight maker flows
  reject offers whose `market.midnight` differs from the registered `midnight` or whose ratifier is
  not the tree's registered `priceRatifierV1` / `rateRatifierV1`, so they never produce
  Ecrecover-ratified offers (`MidnightOfferMarketAddressMismatchError`,
  `MidnightOfferRatifierMismatchError`, `packages/morpho-sdk/src/entities/midnight/midnight.ts`).
- **Block selector for Vault V2 snapshots.** By default
  [`fetchAccrualVaultV2`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk-viem/src/fetch/vault-v2/VaultV2.ts)
  (also behind `MorphoVaultV2.getData`) reads the whole vault tree in one deployless `eth_call`, so
  every value comes from one block. With `deployless: false` (`supportDeployless: false` on
  `morphoViemExtension`), or when the deployless query fails with a non-transport error and the
  fetcher falls back to separate reads, the fetcher first resolves the latest block number and pins
  every read to it when the caller passed neither `blockNumber` nor a `blockTag` other than
  `"latest"`. A share burn mined between reads therefore cannot pair an old `totalSupply` with newer
  balances and adapter state, so bounds the SDK derives from the snapshot, such as the
  `forceWithdraw` `minSharePriceE27`, describe one block. Other block tags (`"pending"`, `"safe"`,
  `"finalized"`) are passed through unpinned; pass `blockNumber` for a block-consistent snapshot
  with those.
- **Hand-built Vault V2 snapshots.** The `morpho-sdk` actions that take a Vault V2 snapshot derive
  their bounds from the `AccrualVaultV2` the integrator passes in: the Vault V2 deposit
  `maxSharePrice`, the asset-mode withdrawal's minimum share allowance, `inKindRedeem`'s
  deallocation plan and minimum share allowance, `forceWithdraw`'s `minSharePriceE27` floor and
  fee-mint guard (`VaultV2ForceWithdrawFeeSharesExceedBurnError`), and the destination
  `maxSharePrice` that Vault V1 `migrateToV2` computes from its `targetVault`. The SDK does not check a supplied snapshot
  against the chain, so these bounds hold only when it comes from `fetchAccrualVaultV2` in
  `blue-sdk-viem`
  ([`fetch/vault-v2/VaultV2.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk-viem/src/fetch/vault-v2/VaultV2.ts))
  or `morpho-sdk`'s `MorphoVaultV2.getData()`, which wraps it, and is not edited afterwards. The
  on-chain Vault V2 state fields used by these bounds include
  `asset`, `_totalAssets`, `totalSupply`, `virtualShares`, `maxRate`, `lastUpdate`, `adapters`,
  `liquidityAdapter`, `liquidityData`, `liquidityAllocations` when the configured liquidity adapter
  is supported, `performanceFee`, `managementFee`, `performanceFeeRecipient`,
  `managementFeeRecipient`, `performanceFeeRecipientCanReceiveShares` and
  `managementFeeRecipientCanReceiveShares`, plus the `AccrualVaultV2` constructor's
  `accrualLiquidityAdapter`, `accrualAdapters`, `assetBalance` and `forceDeallocatePenalties`.
  Supplying fetched, unmodified state is the integrator's responsibility. One default lets an
  incomplete snapshot through: when either `...CanReceiveShares` flag is omitted, the `VaultV2`
  constructor sets it to `true`
  ([`VaultV2.ts`](https://github.com/morpho-org/sdks/blob/main/packages/blue-sdk/src/vault/v2/VaultV2.ts)),
  so accrual projects fee shares that a vault whose recipient fails `canReceiveShares` does not
  mint. Both Vault V2 fetchers always set both flags, reading `canReceiveShares` whenever the
  matching fee is nonzero. In an asset-mode withdrawal the extra projected shares only raise the
  minimum share allowance, which decides whether an unlimited approval or permit is requested and
  does not cap the on-chain share burn (see [Approvals and vault exits](#approvals-and-vault-exits)).
  In `forceWithdraw` they can loosen the `minSharePriceE27` floor or make the guard throw.
- **Market params identity.** A `MarketParams` built by the `blue-sdk` constructor or the
  `blue-sdk-viem` fetchers derives `id` from its five tuple fields. `client.morpho.blue(marketParams,
  chainId)`, the `MorphoBlue` constructor and the Blue action builders (`blueSupply`, `blueWithdraw`,
  `blueRefinance` and the other `actions/blue` encoders) recompute the id from the tuple and throw
  `MarketIdMismatchError` when the cached `id` differs, so a hand-built or mutated object cannot make
  reads and action metadata name one market while calldata targets another
  ([`validate.ts`](https://github.com/morpho-org/sdks/blob/main/packages/morpho-sdk/src/helpers/validate.ts)).
- **Address registry.** Per-chain contract addresses ship in `@morpho-org/morpho-ts`.
  `registerCustomAddresses` adds entries for new chains or missing periphery, rejects malformed or
  wrongly checksummed addresses, and refuses to override an existing entry
  (`RegistryValueAlreadyRegisteredError`). Addresses an integrator registers are part of its trusted
  configuration. A wrong address in the shipped registry is in scope; see
  [`SECURITY.md`](./SECURITY.md#scope). Every Blue, VaultV1 and VaultV2 write's `getRequirements()`
  verifies the fixed bundles contract (and Blue when the flow touches it) holds code at
  its registered address, rejecting a code-less entry as `MissingContractCodeError` before planning
  any calldata that would no-op onchain; `buildTx` alone stays unchecked. The one exception is the
  ZeroExLeverageBundlesV1 that morpho-ts ships, in the Blue leverage flows, which the
  [leverage bundle code-check exception](./docs/EXCEPTIONS.md#leverage-bundle-registry-code-check)
  trusts as the shipped registry delivers it; a leverage bundle registered with
  `registerCustomAddresses` gets the code check. Funding selection never
  uses Permit2, and `assertWriteTargets` does not check its code. Legacy Permit2 signatures supplied
  to `buildTx` are checked for validity and nonce use only by Permit2 and the bundles contract
  onchain. On the entity side, a wrong-chain endpoint surfaces as `ChainIdMismatchError`
  before these missing-code errors; `simulate()` has no chain probe and reports such an endpoint
  through the run's own failures. An entry that holds
  _unexpected_ code — the wrong contract at the right address — passes this check and is caught only
  by simulation reverts or identity reads; that residual is accepted.
- **Preview authorizations (`evm-simulation`).** In `mode: "preview"`, `simulate()` turns every
  supplied authorization into a preparation call sent from the bundle owner, and runs all of them
  before the first caller transaction
  ([`plan-execution.ts`](https://github.com/morpho-org/sdks/blob/main/packages/evm-simulation/src/simulate/plan/plan-execution.ts),
  [`prepare.ts`](https://github.com/morpho-org/sdks/blob/main/packages/evm-simulation/src/simulate/prepare.ts)).
  Preview does not tie an authorization to the transaction that will carry it, so an authorization
  the integrator passes for a later transaction is already granted when an earlier one runs. A
  preview success therefore means the transactions succeed with every supplied authorization in
  place; it does not prove they succeed in the order submitted, nor that a future signature is
  valid ([README](https://github.com/morpho-org/sdks/blob/main/packages/evm-simulation/README.md#preview-authorizations)).
  Which requirements to pass is an integrator input: each transaction's `getRequirements()` lists
  what must hold before it runs. `mode: "final"`, the default, accepts descriptors without preparing
  them and executes signed calldata against actual permissions. Each ERC-2612 permit requires a
  matching token `Approval(owner, spender, value)` and each Blue signature a registered Morpho
  `IncrementNonce(authorizer, nonce)` from user-transaction logs; missing evidence throws
  `UnusedAuthorizationError`, even with `limits: "none"`
  ([`signed-authorizations.ts`](https://github.com/morpho-org/sdks/blob/main/packages/evm-simulation/src/simulate/signed-authorizations.ts)).
  With caller state overrides, these checks describe only the overridden execution. Overriding token,
  Morpho, Midnight or EcrecoverAuthorizer code or storage can fake use events or hide approval grants.
  Unless the integrator controls the overrides, a passing final-mode result proves neither signature
  use nor the absence of unlisted grants in the broadcast transaction. This caveat applies to the
  approval allowlist above as well.
  These logs are use evidence, not cryptographic verification: an Approval cannot identify a permit
  nonce or signature. An Approval emitted by `transferFrom` can satisfy the permit check if its
  remaining allowance equals the signed value, even when the permit was skipped. Conversely, a token
  that emits a clamped allowance instead of the signed value fails the exact-value check even when
  its permit ran successfully. An IncrementNonce
  cannot distinguish signed operators or grant/revoke values at the same nonce. Permit2 signature
  transfers have no use check: invalid submitted signatures revert, but an omitted transfer goes
  undetected and can leave its signature valid until its deadline. A transaction that depends on a later authorization still fails with
  `SimulationRevertedError`.

## Deprecated packages and code paths

Deprecated code that ships in the latest major of a maintained package is in scope until it is removed. That covers `@deprecated` exports and overloads such as snapshot-free Blue `supply`, whose missing dead-deposit check is the accepted gap AG-DEAD-DEPOSIT. Its support level is in [`SECURITY.md`](./SECURITY.md#supported-versions), and removal follows [ADR-2026-05-13-sdk-package-deprecation-lifecycle](./docs/adrs/ADR-2026-05-13-sdk-package-deprecation-lifecycle.md).

## Release plan

The `release` job of the public [`release.yml`](https://github.com/morpho-org/sdks/blob/main/.github/workflows/release.yml), the only one with `contents: write`, tags each released package and creates its GitHub Release from the release plan: `tags.txt` (one tag and commit per row) and a notes file per tag. The read-only `prepare-release` job of the same run computes the plan with `node scripts/publish/pack.ts --tags` (`releaseTag`, `releaseCommit`), and the `release` job does not recompute it, because the job runs no repository code.

### What the release job checks

- It downloads the plan by the artifact id `prepare-release` outputs (`release-plan-id`), not by name, so an artifact uploaded by another job of the run is never read. Artifacts are immutable once uploaded, and a deleted or replaced artifact has a different id, so the download fails rather than reading a substitute.
- `prepare-release` installs no dependencies and shares no runner or cache with `pack`, the job that runs dependency install and build scripts. It runs only pinned actions and repository scripts that import Node built-ins and repository files.
- Go module rows appear only when `go-parity` succeeded: `prepare-release` passes `--go-tags` only when `needs.go-parity.result` is `success`, and reads nothing else from that job. `go-parity` runs only when the read-only `go-release` job (`pack.ts --go-release`) succeeds and reports that `github.sha` sets a Go module version; a failed or skipped check skips the replay, so no Go row appears. `go-parity` installs and builds the workspace like `pack`, on its own runner with `contents: read`, and replays the Go parity fixtures against that build. The replay is a correctness gate on Go tags, not a security control: dependency code that can run in `go-parity` can also make it pass.
- Each row must name a package tag, a 40-hex commit that is an ancestor of `github.sha`, and an existing notes file. These checks catch a malformed plan, not a forged one.

### Out of our threat model

- A forged plan row: a tag on another ancestor commit, or an omitted or extra package row. Changing the plan means changing `github.sha`, which also defines `release.yml`, or a pinned action misbehaving. The `only the bot` ruleset of `morpho-org/sdks` blocks creating, updating, force-pushing and deleting public `main` and `next`, so only accounts on its bypass list can push them. Accounts on that list and the admins who manage it are trusted, because whoever pushes `github.sha` already controls the `release` job. Recomputing the plan in the `release` job would run the same code from the same commit. Consumers identify a version's source from npm provenance ([`SECURITY.md`](./SECURITY.md#verifying-a-release)), not from its git tag.

## npm publishing credential

The `publish` job of the public [`release.yml`](https://github.com/morpho-org/sdks/blob/main/.github/workflows/release.yml) is the only job with `id-token: write`, the npm trusted-publishing (OIDC) credential. Each package's trusted publisher accepts only `morpho-org/sdks`, `release.yml` and the `npm` environment, which deploys from `main` and `next` only; only accounts on the bypass list of the `only the bot` ruleset may update those branches, with signed commits (see [Release plan](#release-plan)). These settings live in the GitHub and npm configuration rather than in this repository; the internal sync checks the GitHub ones, except the ruleset bypass lists, and refuses to push while one is missing.

- **Every step of the `publish` job can request the credential.** GitHub grants `id-token: write` per job, not per step, so the steps before the tarball checks hold it too. They run on a GitHub-hosted runner, which the job trusts like GitHub Actions itself, and they are GitHub's `checkout`, `setup-node` and `download-artifact` actions pinned by commit SHA, one exact Node release, the npm 11.21.2 distribution and its bundled dependencies pinned by the hard-coded SHA-512 in [`setup-npm.ts`](./scripts/publish/setup-npm.ts), and scripts of the release commit (`scripts/publish/*.ts`, `scripts/workflow.ts` and `scripts/paths.ts`, which import only `node:` builtins, each other and the pacote and node-tar bundled with that npm). The downloaded npm archive is verified before extraction or execution; no workspace dependencies are installed and no install lifecycle scripts run. The job runs no code from release tarballs, which [`verify-release-set.ts`](./scripts/publish/verify-release-set.ts) checks before dist-tag promotions or `npm publish --provenance --ignore-scripts`. Before a promotion, `plan-npm-publish.ts` separately requires npm's SHA-512 integrity for that version to match the verified tarball's digest.
- **Out of our threat model:** a finding whose precondition is that the runner, one of those pinned actions, the Node release, that digest-pinned npm distribution or a script of the release commit runs malicious code in the `publish` job. Whoever can change them can change the checks too. Moving the tarball checks to a job without `id-token` would not take any of them out of the credentialed job, which still needs Node and npm, an artifact download and a script that re-checks the verified digests. A report is in scope when it bypasses the npm archive's integrity check or shows the `publish` job loading code from outside that set, or code taken from the tarballs.

## Release job token before the plan checks

The `release` job of the public `.github/workflows/release.yml` holds `contents: write` for every step, because GitHub scopes permissions per job, not per step.

- **What runs before the plan-row checks.** Only `actions/checkout` at `github.sha`, a shell check that the artifact id is set, and `actions/download-artifact`, both pinned by commit SHA. `actions/checkout` receives the token through its default `token` input to fetch the repository and keeps it out of `.git/config` (`persist-credentials: false`). `actions/download-artifact` gets no `github-token` input: it reads the plan artifact by id from the same run. Neither runs repository code or treats the plan as code. After the checks, only `/usr/bin/git` and `/usr/bin/gh` use the token, through `GH_TOKEN` on that one step, apart from the post-job cleanup of the same pinned `actions/checkout`.
- **Out of our threat model.** A finding whose only precondition is that one of these pinned actions, or the runner, misbehaves while holding the token. A pinned SHA fixes the action's code, and the plan-row checks validate plan data, not these actions, so running the checks earlier would leave the same token in the same actions. A report is in scope when it shows one of these actions receiving attacker-controlled input, or a step before the checks that the workflow does not pin. Existing package tags stay fixed whoever holds the token: the internal sync refuses to push while no active tag ruleset on `refs/tags/@morpho-org/*` blocks updates, force pushes and deletions. This also relies on that ruleset having no bypass actors: the sync can't read bypass lists, so maintainers check that one by hand.
