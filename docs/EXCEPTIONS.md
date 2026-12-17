# Rule exceptions

This file records every scoped or temporary waiver of a rule in root or package
`AGENTS.md` files. Point here from the nearest `AGENTS.md`. Each entry names the
rule, exact scope, reason, approval source and removal condition. Remove an entry
in the PR that makes it obsolete. A waiver added or widened in a PR does not
justify that PR's own change: it must already allow the exact behavior on the
base branch and have been accepted through its own earlier PR.

Rules that define their own permanent carve-outs keep them inline, including
root §2.6 mocked-transport unit tests, §7 critical-security minimumReleaseAge
bypasses and tagged first-party actions in ci-release-security. Workflow-security
baselines remain in `.github/workflows/AGENTS.md`.

## WDK private-field validation gap

- **Waives:** [WDK private-field shape checks and fail-closed validation](../packages/wdk-protocol-lending-morpho-evm/AGENTS.md).
- **Scope:** `wdk-protocol-lending-morpho-evm/src/morpho-protocol-evm.ts` reads of `_provider` and `_chainId`.
- **Why:** Known gap, not a precedent: `_provider` is cast to `WdkProvider` without a shape check, and a missing or non-`bigint` `_chainId` skips the account chain comparison instead of throwing. The pinned WDK constructors always assign `_provider`. `_chainId` starts `undefined` and WDK fills it on the first `_getChainId` call, so the account comparison is skipped until then; the configured `chainId` is still compared with the validated context. New reads must fail closed, and adding these guards is welcome.
- **Approved in:** PR #747, which added the package's invariants.
- **Remove when:** `_provider` is shape-checked and missing or malformed `_chainId` fails closed rather than skipping account comparison.

## WDK Apache-2.0 license

- **Waives:** The monorepo licensing convention: every other package is MIT.
- **Scope:** `wdk-protocol-lending-morpho-evm` package `LICENSE` and `package.json#license`.
- **Why:** This is the only Apache-2.0 package in the monorepo; everything else is MIT. Keep its package license and license declaration.
- **Approved in:** PR #747, which recorded the license exception.
- **Remove when:** A separate relicensing decision record authorizes changing the package license.

## Deployless query test placement

- **Waives:** Root [§5 unit-test colocation](../AGENTS.md#5-testing).
- **Scope:** Fixtures and helpers for `src/queries` in `midnight-sdk` and `blue-sdk-viem`, and their tests under each package's `test/` directory.
- **Why:** `src/queries` holds only compiler-generated artifacts from Solidity sources under `contracts/` (excluding `interfaces/`) and re-export-only `index.ts` barrels; `bun run compile` fails on anything else. Query fixtures and helpers therefore live under `test/`, with their tests as fork tests named `*.integration.test.ts`, since the unit project only runs `src/**/*.test.ts`.
- **Approved in:** PR #508, which rejected source-less deployless query artifacts.
- **Remove when:** Query fixtures and helpers can have colocated unit tests without violating the generated-artifact-only boundary and with those tests routed by the unit project.

## ERC-3643 ABI compatibility

- **Waives:** The [blue-sdk-viem rule requiring non-Blue ABI literals to live in morpho-ts](../packages/blue-sdk-viem/AGENTS.md).
- **Scope:** `erc3643Abi` and `erc3643IdentityRegistryAbi` in `blue-sdk-viem/src/abis.ts`.
- **Why:** These non-Blue ABIs stay local because no supported `morpho-ts` version in the `^3.0.0 || ^4.0.0` peer range exports them. Importing them from a new release would require raising the minimum peer version.
- **Approved in:** PR #671, which added ERC-3643 transfer-eligibility detection.
- **Remove when:** The minimum `morpho-ts` peer version supported by `blue-sdk-viem` exports these ABIs, for example at its next major.

## Liquidity SDK deprecation window

- **Waives:** Only the three-month source-removal wait in Phase 4 of [ADR-2026-05-13-sdk-package-deprecation-lifecycle](./adrs/ADR-2026-05-13-sdk-package-deprecation-lifecycle.md), referenced by root [§7 deprecation flow](../AGENTS.md#7-releases--versioning).
- **Scope:** Removal of `packages/liquidity-sdk-viem`, the source of `@morpho-org/liquidity-sdk-viem`, covering all published versions through 4.2.2. No other package removal inherits this exception.
- **Why:** The package is frozen on the `morpho-sdk` 5.9.0 Vault V1 graph and has no workspace consumers. Source removal is allowed once every published version carries the Phase 3 npm deprecation notice `Deprecated: use the Vault V2 BluePublicAllocator APIs in @morpho-org/morpho-sdk`; published versions must stay on npm.
- **Approved in:** PR #893, with maintainer approval from Foulques (GitHub @Foulks-Plb).
- **Remove when:** The three-month Phase 4 wait has elapsed, so the source removal no longer relies on this waiver.

## WDK lending module deprecation window

- **Waives:** The three-month source-removal wait in Phase 4 of [ADR-2026-05-13-sdk-package-deprecation-lifecycle](./adrs/ADR-2026-05-13-sdk-package-deprecation-lifecycle.md) and, solely for this deprecation-notice patch release, the root [§7 rule against changesets for non-API documentation-only changes](../AGENTS.md#7-releases--versioning).
- **Scope:** Removal of `packages/wdk-protocol-lending-morpho-evm`, the source of `@morpho-org/wdk-protocol-lending-morpho-evm`, covering all versions of this package published before source removal, including prereleases. The changeset waiver applies only to `.changeset/deprecate-wdk-lending-module.md`. No other package removal or release inherits this exception.
- **Why:** Recent npm downloads suggest limited adoption, and no other SDK workspace package depends on the adapter. Source removal is planned no earlier than **2027-01-11** (at least one month after the npm deprecation notice covers all published versions). The one-time patch release publishes the updated README to npm and syncs it to `morpho-org/sdks`. Published versions must stay on npm.
- **Approved in:** Foulques Pellabeuf’s December 11, 2026 WDK deprecation announcement in the SDKs channel.
- **Remove when:** The three-month Phase 4 wait has elapsed, so the source removal no longer relies on this waiver.

## Experimental TransactionPlan APIs

- **Waives:** The major-bump and deprecation-step requirements of root [§7 releases and versioning](../AGENTS.md#7-releases--versioning), for the beta scope defined by [ADR-2026-11-04-transaction-plan-format](./adrs/ADR-2026-11-04-transaction-plan-format.md).
- **Scope:** From the first `morpho-sdk` release that ships TransactionPlan, only public exports defined under `packages/morpho-sdk/src/transactionPlan/` and tagged `@experimental`. The directory is the symbol scope; tags outside it grant no exemption, and other packages or directories need their own scoped exception.
- **Why:** These beta APIs may break with a minor changeset describing the break instead of a major bump or deprecation steps; stored-format version guards still apply. All TransactionPlan code lives in that directory, with every public export tagged during beta; only `src/index.ts` re-exports and tests under `test/` may live outside, and other code must not import from it.
- **Approved in:** PR #686, which accepted ADR-2026-11-04-transaction-plan-format.
- **Remove when:** All scoped symbols have graduated from beta. Removing `@experimental` graduates a symbol for good; tagging an already-released stable symbol needs maintainer approval.

## Experimental TransactionPlan simulation in evm-simulation

- **Waives:** The major-bump and deprecation-step requirements of root [§7 releases and versioning](../AGENTS.md#7-releases--versioning), for the beta scope defined by [ADR-2026-12-15-transaction-plan-simulation-derived-limits](./adrs/ADR-2026-12-15-transaction-plan-simulation-derived-limits.md).
- **Scope:** From the first `@morpho-org/evm-simulation` release that ships `simulateTransactionPlan`, only that function, the exports under `packages/evm-simulation/src/transaction-plan/` tagged `@experimental`, and the `@experimental` `TransactionPlan*` error classes and reason types in `packages/evm-simulation/src/errors.ts`. Their error codes join the stable `SIMULATION_ERROR_CODES` and stay fixed once released. `simulate`, `toSimulationLimits` and every other export keep normal versioning; tags outside these listed locations grant no exemption.
- **Why:** These entry points take a TransactionPlan, whose format is itself beta, and must follow its breaking changes. A break ships in a minor with a changeset describing it.
- **Approved in:** The documentation-only PR that added this entry and accepted ADR-2026-12-15-transaction-plan-simulation-derived-limits, with maintainer approval from Jinsuk (GitHub @jinmel).
- **Remove when:** All scoped symbols have graduated from beta, which they do no later than the TransactionPlan exports they take.

## Midnight `cancelOffers` retyping in morpho-sdk v10

- **Waives:** Only the deprecation steps of root [§7 deprecation flow](../AGENTS.md#7-releases--versioning) (introduce a successor, deprecate, maintain both for one minor). The major bump, the changeset and the migration guide remain required.
- **Scope:** The `cancelOffers` method of `client.morpho.midnight(chainId)` in `@morpho-org/morpho-sdk` 10.0.0: its parameters change from `{ accountAddress, cancellations, deadline }` to `{ accountAddress, groups }` and its action from `MidnightCancelAndMakeAction` to `MidnightCancelOffersAction`. No other symbol, package or version inherits this exception.
- **Why:** [ADR-2026-11-17-midnight-direct-offer-cancellation](./adrs/ADR-2026-11-17-midnight-direct-offer-cancellation.md) moves offer cancellation from MidnightBundlesV2 to a direct Midnight call so a wallet policy can approve it by method name. Keeping the old shape for a deprecation period would leave a bundle cancel route alive and several names for one intent; the name is kept and retyped in the major instead, and `MIGRATION-v9-to-v10.md` shows the call before and after.
- **Approved in:** The documentation-only PR that added this entry and accepted ADR-2026-11-17-midnight-direct-offer-cancellation, ahead of the implementation in PR #933, with maintainer approval from Jinsuk (GitHub @jinmel).
- **Remove when:** `@morpho-org/morpho-sdk` 10.0.0 is published, so the retyping no longer relies on this waiver.

## 0x response signature opt-out in morpho-sdk

- **Waives:** The [Fail closed review rule](../AGENTS.md#review-integrity-rules) and the `sdk-correctness` and `silent-failure-hunter` severity for a published switch that can skip a signature check even when off by default, for this one switch only.
- **Scope:** Only `unsafeSkipSignatureVerification: true` on `fetchZeroExQuote` in `@morpho-org/morpho-sdk`, from the 10.x minor that adds it through every later major, while all of these hold: verification is on by default, against the 0x signing keys the SDK ships; only the literal `true` opts out, any other value keeps verification; `trustedSigningKeys`, when given, always wins over the opt-out; the opt-out sends no `Accept-Signature` and the returned quote carries no `signedResponse`, so a downstream verifier cannot mistake it for a verified one; and the option is documented as a security downgrade in its JSDoc, the package README and `SECURITY.md` INV-18. No other option, function, package or fallback inherits this exception.
- **Why:** ADR-2026-12-11-zero-ex-response-signatures, implemented in PR #1653, verifies the 0x response signature before the leverage flow uses its swap calldata. Unsigned recorded 0x fixtures in tests, and integrators on a path to 0x they already trust or facing a 0x signing incident, need one explicit, greppable way to accept an unverified quote; without it they would fork the fetch or pin an old version. The quote's calldata is still checked by `validateZeroExQuote` (INV-14) either way.
- **Approved in:** This documentation-only PR, ahead of PR #1653, with maintainer approval from Foulques Pellabeuf (GitHub @Foulks-Plb), December 11, 2026: "Le check par defautl est activé mais on peux le desactiver.", confirmed for the 10.x opt-out on December 16, 2026. The December 11 approval is about keeping the option, not about a version; its extension to later majors is that reading, not a separate confirmation.
- **Remove when:** `unsafeSkipSignatureVerification` is removed from `fetchZeroExQuote`, or verification stops being on by default. A major release alone does not end it.

## evm-simulation report-returning simulate

- **Waives:** The successor, deprecation and one-minor coexistence steps of root [§7 deprecation flow](../AGENTS.md#7-releases--versioning).
- **Scope:** Only `simulate` in `@morpho-org/evm-simulation` 9.0.0: its return type, which changes from throwing SDK failures to returning `SimulationReport` or `SimulationInputReport`, and its signature, which changes to `simulate(client, params, options?)` with the removal of `params.chainId`, `SimulationConfig`, `ChainSimulationConfig` and `InvalidChainIdError`, and of `ChainSimulationClientConfig` and `ChainSimulationConfigEntry`, which 8.9.0 publishes without deprecation; also the removal of `findings` and the renaming of `SimulationRejectedError` to `SimulationExecutionError` with no alias, both published in 8.8.0. No other symbol, package or version inherits this exception.
- **Why:** A report-returning successor would be a second entry point every consumer adopts and then leaves; the major changeset, migration guide and dependent audit stay required, and 8.x stays published. 8.x releases, such as 8.9.0 with the CCIP-Read fix and the client configuration, can ship from main until the first breaking 9.0 PR adds the release hold.
- **Approved in:** [ADR-2026-11-17-evm-simulation-failure-report](./adrs/ADR-2026-11-17-evm-simulation-failure-report.md), with maintainer approval from Jinsuk Park (GitHub @jinmel): "I authorize retyping simulate() in 9.0.0 with no overlap minor", extended to the signature: "I want to ship this changes in current major release: make the viemClient a consumer obligation to provide, not within the evm-simulation. So simulate() should accept the `client` variable as first argument." For `findings` and `SimulationRejectedError`, published in 8.8.0 before any release hold: "just bump to 9.0.0" (@jinmel, 2026-11-18). For 8.9.0's client configuration, the client-first authorization above, confirmed after it merged: "I think enforcing a client configuration is too harsh. can we just keep it under documentation?" (@jinmel, 2026-11-18).
- **Remove when:** `@morpho-org/evm-simulation` 9.0.0 is published, so the retype no longer relies on this waiver.

## Required Blue leverage limit account in evm-simulation 9.7.0

- **Waives:** Only the major bump and the successor, deprecation and one-minor coexistence steps of root [§7 releases and versioning](../AGENTS.md#7-releases--versioning). The changeset, migration guide and dependent audit remain required.
- **Other release requirements:** No independent audit requirement is waived. The 9.7.0 minor does not trigger §7's major-release Cantina audit rule, and §7's minor-release dogfood still applies.
- **Scope:** The change from rejecting to requiring the `account` field on the `blueLever`, `blueDelever` and `blueLeverageClose` variants of `LeverageOperationLimit` in `@morpho-org/evm-simulation` 9.7.0, including request parsing and reporting the checked limits. No other field, variant, package or release inherits this waiver.
- **Why:** A coexistence release would keep accepting leverage limits that do not identify the account the call was built for. Requiring it immediately lets simulation reject a mismatch with the simulated bundle caller. Existing integrators must upgrade the SDK and supply the builder's `userAddress` as `account` together.
- **Approved in:** Foulques Pellabeuf (GitHub @Foulks-Plb), 2026-12-11, on the work item for implementation PR #1642. Waiver PR #1650 records the approval reference.
- **Remove when:** `@morpho-org/evm-simulation` 9.7.0 is published. The waiver expires even if 9.7.0 is published without the change; it does not carry over.

## evm-simulation non-blocking sender-outflow findings

- **Waives:** The [evm-simulation sender-outflow rule](../packages/evm-simulation/AGENTS.md) that undeclared sender outflows are fatal.
- **Scope:** Only sender-outflow findings in `simulate`, reported as non-blocking typed `UNEXPECTED_TOKEN_TRANSFER` warnings in `report.warnings`. Chain-scoped paired emitters in the registry are handled separately. This exception does not change how any other check reports its findings. Signing services, including the Actions API attestor, must reject non-empty `report.warnings` before release.
- **Why:** False positives from shared-ledger and co-emitting tokens block legitimate flows. Keeping findings in the report lets consumers enforce their signing policy while the registry covers remaining false positives.
- **Approved in:** PR #1115, by maintainer @Foulks-Plb.
- **Remove when:** Consumers (Actions API attestor, Vault and Markets) gate or alert on non-empty warnings and the remaining false positives are covered by the registry; then restore fatal sender-outflow findings and remove this exception. The Actions API attestor's release gate must reject non-empty `report.warnings`, not merely alert.

## evm-simulation non-blocking owner-position-change findings

- **Waives:** The [evm-simulation rule](../packages/evm-simulation/AGENTS.md) that safety checks stay fatal by default.
- **Scope:** Only `UNEXPECTED_POSITION_CHANGE` findings from the owner-position check in `simulate`, including undecodable matching protocol logs, unusable refinance market-parameter reads (failed, undecodable, or a non-zero tuple for another market) and refinance matching budget exhaustion. The check also covers the declared adapter's Midnight position for the unaudited `midnightAdapterBuy` and `midnightAdapterSell` operations ([ADR-2026-12-03-unaudited-midnight-adapter-market-orders](./adrs/ADR-2026-12-03-unaudited-midnight-adapter-market-orders.md)), with the same warning policy. These findings are typed warnings in `report.warnings`, never entries in `failures`. Signing integrators must inspect warnings even when `ok` is true. Signing services, including the Actions API attestor, must reject non-empty `report.warnings` before release. Other blocking checks are unchanged.
- **Why:** The maintainer chose one consistent structured-warning policy, as for sender outflows (PR #1115): undeclared position changes and inconclusive checks caused by undecodable matching protocol logs, failed or unusable refinance market-parameter reads or refinance matching budget exhaustion are deliberately non-blocking, so the SDK reports evidence and the signing service enforces policy. An inconclusive check still surfaces a typed warning, never silence. The adapter extension keeps that single policy: the adapter's position is the vault's, so a signing service must reject non-empty `report.warnings` before it enables these orders. Until one does, an unexpected change to the adapter's position does not stop signing.
- **Approved in:** PR #1138, by maintainer @Foulks-Plb. Extended to the adapter's position for the two unaudited operations in PR #1431, which records the decision in [ADR-2026-12-03-unaudited-midnight-adapter-market-orders](./adrs/ADR-2026-12-03-unaudited-midnight-adapter-market-orders.md), with maintainer approval from @Foulks-Plb.
- **Remove when:** The Actions API attestor, Vault and Markets reject non-empty `report.warnings` before signing (the attestor does not read warnings today); then restore fatal position findings and remove this exception in the same PR.

## Leverage bundle registry code check

- **Waives:** The missing-contract-code check of the [address-registry rule in `THREAT_MODEL.md`](../THREAT_MODEL.md) and of [ADR-2026-10-09-fail-closed-errors-without-deprecation](./adrs/ADR-2026-10-09-fail-closed-errors-without-deprecation.md), as applied by the root [Fail closed review rule](../AGENTS.md#review-integrity-rules).
- **Scope:** Only a ZeroExLeverageBundlesV1 address shipped in the `morpho-ts` registry, in `getRequirements()` of the Blue leverage actions (Lever, Delever and Close) in `morpho-sdk`: they do not read its code and throw no `MissingContractCodeError` for it. An address an integrator registers for ZeroExLeverageBundlesV1 gets no waiver: its code is checked, and a code-less one throws `MissingContractCodeError`. Every other registry target of these flows, AllowanceHolder included, and every other flow keeps the check.
- **Why:** A shipped ZeroExLeverageBundlesV1 entry is added to the `morpho-ts` registry only after its runtime bytecode matches the reviewed reference build, which establishes the deployment's identity. The runtime check would only confirm that the integrator's RPC returns code at that address when requirements are planned; the product owner judged that remaining protection negligible for a verified registry entry. Product owner: "That's fine, the risk is negligible since the address will be part of the verified registry, right?" (@Foulks-Plb, 2026-11-30).
- **Approved in:** PR #1364, by maintainer @Foulks-Plb, ahead of the leverage decision record and its implementation. Narrowed to shipped registry entries in PR #1365, with maintainer approval from @Foulks-Plb, asked whether to restrict these exceptions to shipped registry entries: "1. oui" ("1. yes", 2026-12-01).
- **Remove when:** The leverage actions restore the code check, or the leverage actions are removed.

## Leverage bundle unlimited approvals and standing authorization

- **Waives:** The covered-spender list of [ADR-2026-10-21-unlimited-sdk-approvals](./adrs/ADR-2026-10-21-unlimited-sdk-approvals.md) and the approval and operator-authority widening rule in the `web3-security` review persona and the review skills that mirror it.
- **Scope:** Only `getRequirements()` of the Blue leverage actions in `morpho-sdk`: classic ERC-20 approvals to ZeroExLeverageBundlesV1 request the maximum allowed by `MAX_TOKEN_APPROVALS` when the current allowance is below the pull, keeping the spender allowlist, per-token caps and USDT zero-reset, and the Morpho authorization of ZeroExLeverageBundlesV1 is a prerequisite that persists after the action with no revoke. It covers a shipped registry entry only after a pinned-block fork test on that deployment shows the properties under Why, before the entry is registered. An address an integrator registers for ZeroExLeverageBundlesV1 gets no waiver: the default approval rules apply to it, including exact-amount approvals. Permits are not covered, and no other spender inherits this entry.
- **Why:** It extends ADR-2026-10-21's one-approval flow to the leverage bundle, whose reference revision pulls tokens only from its caller, only in Lever and only for the amounts passed, and acts only on its caller's position. No leverage deployment is registered yet; the fork test required under Scope lands with the implementation. Product owner: "Tu peux approve infinite" ("You can approve infinite", @Foulks-Plb, 2026-11-30).
- **Approved in:** PR #1364, by maintainer @Foulks-Plb, ahead of the leverage decision record and its implementation. Narrowed to shipped registry entries in PR #1365, with maintainer approval from @Foulks-Plb, asked whether to restrict these exceptions to shipped registry entries: "1. oui" ("1. yes", 2026-12-01).
- **Remove when:** An accepted decision record lists ZeroExLeverageBundlesV1 among the covered spenders and the standing authorization, or the leverage actions return to exact approvals and a revoke.

## Leverage simulation Settler checks as warnings

- **Waives:** The [evm-simulation rule](../packages/evm-simulation/AGENTS.md) that safety checks stay fatal, the root [Fail closed review rule](../AGENTS.md#review-integrity-rules) and the strictest-behavior rule for unrecognized input in the `silent-failure-hunter` review persona and the review skills that mirror it, for the 0x Settler checks of the `evm-simulation` leverage verifier only.
- **Scope:** Only these checks, which the `evm-simulation` leverage verifier runs on the 0x swap of a ZeroExLeverageBundlesV1 call, for a shipped or an integrator-registered bundle alike: AllowanceHolder data that does not decode as `exec`, an `operator` that is neither the 0x registry's current Settler nor its previous one during 0x's dwell, an `operator` that differs from `target`, a Settler payload that does not decode, a paused registry, and a registry call that reverts or returns data that does not decode. Each adds a `ZERO_EX_SETTLER_UNVERIFIED` warning to `report.warnings` with its `reason` (`malformedSwapData`, `notOfficial`, `operatorTargetMismatch`, `settlerUndecodable`, `paused` or `registryUnreadable`), the transaction index, and the `operator` and `target`, which are `null` when `exec` does not decode; the simulation still runs `eth_simulateV1` and its other checks. It holds only while every condition below holds:
  - The verifier applies its leverage checks only when the simulated transaction's `to` is the chain's registered ZeroExLeverageBundlesV1 address.
  - RPC transport errors stay errors: a registry read that fails at the transport level or runs past the simulation deadline is a fatal `RpcTransportError`, never a `registryUnreadable` warning.
  - `validateZeroExQuote` and the builders decode 0x calldata strictly for every bundle: a layer that does not decode refuses, and every decoded inconsistency refuses.
  - The bundle's signed input cap and output floor bound the swap onchain, and the builders still refuse a Lever more than 15% unfavorable to the market oracle.
  - Every other simulation safety check stays fatal, except the sender-outflow and owner-position findings that the [sender-outflow entry](#evm-simulation-non-blocking-sender-outflow-findings) and the [owner-position-change entry](#evm-simulation-non-blocking-owner-position-change-findings) make warnings. The Delever and Close oracle deviation warning (`LEVERAGE_EXIT_ORACLE_DEVIATION`, ADR-2026-12-10-exit-oracle-deviation-warning-in-simulation) is an advisory check added on top, never a fatal check made non-blocking.
- **Why:** Product owner: "The Settler verification in the EVM simulation should be non-blocking. If the verification fails, it should only emit a warning and allow the simulation to proceed." (@Foulks-Plb, 2026-12-01). The SDK now decodes 0x calldata strictly for every bundle (ADR-2026-12-02-leverage-amm-only-quotes), and the earlier blocking Settler check is gone, so two protections are left against a Settler the registry does not vouch for, whatever built the transaction: the bundle's signed input cap and output floor, enforced onchain, and a signing service that rejects non-empty `report.warnings`, as the sender-outflow entry above requires of the Actions API attestor. The SDK-side decoding and the Lever oracle limit add to them only for a transaction built by `validateZeroExQuote` and the builders; raw calldata passed to `simulate`, for a shipped or an integrator-registered bundle, gets neither.
- **Approved in:** PR #1373, by maintainer @Foulks-Plb.
- **Remove when:** The verifier's Settler checks fail again, or the leverage actions are removed.

## Unaudited Midnight adapter market orders

- **Waives:** The major-bump and deprecation-step requirements of root [§7 releases and versioning](../AGENTS.md#7-releases--versioning).
- **Scope:** Only the symbols tied to MidnightAdapterBundlesV1 by [ADR-2026-12-03-unaudited-midnight-adapter-market-orders](./adrs/ADR-2026-12-03-unaudited-midnight-adapter-market-orders.md): every export of `@morpho-org/morpho-sdk/unaudited`; the `bundles.midnightAdapterBundlesV1` registry key of `morpho-ts`; in `evm-simulation`, the `midnightAdapterBuy` and `midnightAdapterSell` members of `OPERATION_TYPES` and `OperationType`, the two `SimulationOperationSubject` members and the two `OperationLimit` branches whose operation is one of them, and the `MidnightAdapterBuyFundingWithdrawal` type; and the `vault_v2.midnight_adapter_buy` and `vault_v2.midnight_adapter_sell` action ids of `calldata-verifier` and their intent types. Each scoped symbol's JSDoc states that the contract is not audited. Versions: from the first release of each package that ships a scoped symbol (`morpho-sdk` 10.6.0, `morpho-ts` 4.6.0, `evm-simulation` 9.3.0 and `calldata-verifier` 0.5.0, their prereleases included) up to, but not including, that package's next major (11.0.0, 5.0.0, 10.0.0 and 1.0.0). A major released before the audit ends the exception for that package unless a new entry renews it. No other symbol, package or version inherits this exception.
- **Why:** The bundle is not audited or deployed and its interface may still change. These symbols may break in a minor release whose changeset describes the break; changesets and the dependent bump audit remain required.
- **Approved in:** The documentation-only PR that added this entry and accepted ADR-2026-12-03-unaudited-midnight-adapter-market-orders, with maintainer approval from Foulques (GitHub @Foulks-Plb).
- **Remove when:** MidnightAdapterBundlesV1 is audited. The symbols then follow the normal rules, and any move out of the `/unaudited` subpath follows the deprecation flow.

## Unaudited ABI and type imports in evm-simulation and calldata-verifier

- **Waives:** The [calldata-verifier rule](../packages/calldata-verifier/AGENTS.md) that production source imports morpho-sdk ABIs only from `@morpho-org/morpho-sdk/abis`, and the [evm-simulation rule](../packages/evm-simulation/AGENTS.md) that lists the morpho-sdk entry points it uses.
- **Scope:** Only two imports from `@morpho-org/morpho-sdk/unaudited`: the MidnightAdapterBundlesV1 ABI in the production source of `calldata-verifier`, and type-only imports of the `MidnightAdapterBuyAction` and `MidnightAdapterSellAction` action types in the production source of `evm-simulation`. Builders, entities and every other morpho-sdk symbol, including these action types in `calldata-verifier`, stay off limits as before.
- **Why:** [ADR-2026-12-03-unaudited-midnight-adapter-market-orders](./adrs/ADR-2026-12-03-unaudited-midnight-adapter-market-orders.md) keeps every symbol tied to the unaudited bundle out of `/abis` and the root barrel, while root §1 requires both packages to support each new action.
- **Approved in:** The documentation-only PR that added this entry and accepted ADR-2026-12-03-unaudited-midnight-adapter-market-orders, with maintainer approval from Foulques (GitHub @Foulks-Plb).
- **Remove when:** The bundle is audited and its ABI and action types move to `@morpho-org/morpho-sdk/abis` and the root barrel.

## Unaudited Midnight adapter actions outside TransactionAction

- **Waives:** Steps 1 to 3 of the [morpho-sdk new-operation checklist](../packages/morpho-sdk/src/types/AGENTS.md#adding-a-new-operation) where they place a symbol on the public root surface: step 1 declares the action interface in `src/types`, step 2 adds it to the `TransactionAction` union, and step 3 puts a dedicated error class in `error.ts`. Both files are re-exported from the root barrel and `/types`. These action types and errors are declared under `src/unaudited` and exported only from `/unaudited` instead.
- **Scope:** Only the `midnightAdapterBuy` and `midnightAdapterSell` action types exported from `@morpho-org/morpho-sdk/unaudited`. `toSimulationLimits` in `evm-simulation` accepts them beside `TransactionAction` through a type-only import, so the rest of the checklist still applies: `BaseAction`, `readonly` properties, the generic input-bound errors for scalar validation, and simulation support with limits derived by `toSimulationLimits`.
- **Why:** [ADR-2026-12-03-unaudited-midnight-adapter-market-orders](./adrs/ADR-2026-12-03-unaudited-midnight-adapter-market-orders.md) keeps every symbol tied to the unaudited bundle out of the root barrel and its unions, so an integrator who never imports `/unaudited` never sees these actions.
- **Approved in:** The documentation-only PR that added this entry and accepted [ADR-2026-12-03-unaudited-midnight-adapter-market-orders](./adrs/ADR-2026-12-03-unaudited-midnight-adapter-market-orders.md), with maintainer approval from Foulques (GitHub @Foulks-Plb).
- **Remove when:** The bundle is audited and its action types join `TransactionAction`.

## Drained Blue callback reuse in Midnight lend publications

- **Waives:** The same-PR requirement for changes to both packages in [root `AGENTS.md` §1](../AGENTS.md#1-architecture), mirrored in [calldata-verifier](../packages/calldata-verifier/AGENTS.md) and [evm-simulation](../packages/evm-simulation/AGENTS.md), only for removing the offer-group hash check without a matching check for drained callbacks still referenced by live offers.
- **Scope:** Only `midnight.make_lend` with `funding_source.type: "variable_rate_market"`, and only if the verified publication passes EVM simulation with `midnightSupplyBlueMakeLend` using the same maker, Blue market, and calldata salt. That limit rejects a callback with nonzero supply shares in that market before the bundle; it does not rule out live offers referencing a drained callback. All other verification rules still apply.
- **Why:** Removing the offer-group hash binding removes a check the verifier could perform from calldata alone. The verifier still checks the callback derived from the maker and the calldata salt, but the signer cannot trust the Actions API to choose a fresh salt. Before signing, independently generate the salt or check it against a signer-controlled allowlist for this publication, or confirm that no live offers reference the callback. A deposit into a drained callback can fund older offers at stale rates, causing the maker to lend more than intended or tying up liquidity. Reuse does not give third parties withdrawal authority: `BlueBuyCallback.onBuy` accepts calls only from Midnight and only with the callback owner as buyer.
- **Approved in:** PR #1572.
- **Remove when:** The client generates a fresh, unpredictable salt for each publication, the signed intent binds that salt or a commitment to it, and the verifier checks the calldata salt against that binding.

## viem-dlc house rules

- **Waives:** Root [`AGENTS.md`](../AGENTS.md) §1–§9 and the SDK-only checks that enforce them: Oxlint and Oxfmt (extending `@morpho-org/lint-config`, the address lint included), knip, JSDoc coverage and the JSDoc example typecheck.
- **Scope:** `@morpho-org/viem-dlc`, in `packages/viem-dlc`. Meanwhile it follows its own `AGENTS.md` on what §1–§9 cover. Root §10 CI/release security, signed commits and the public content scan still apply to it, and so do these release and supply-chain rules inside §1–§9: §2 rule 9, a written justification for each new runtime dependency; from §6, `@param` tags that name the function's real parameters (`lint:jsdoc-params`); from §7, Changesets, public changeset text (no internal ticket keys, internal links, PR links or author credits), the dependent package bump audit, the Cantina audit with its public report on every major release, out-of-band patches for critical CVEs, and the release-age dependency policy, except the pre-install check its public-workflow entry in `docs/EXCEPTIONS.md` waives; and from §8, never pushing with `--no-verify`. §7's pre-release dogfood on every minor is waived on purpose until viem-dlc adopts it: viem-dlc's `release.yml` publishes each tagged release to npm as soon as its tag lands, with no prerelease channel and no later `latest` flip to gate.
- **Why:** [ADR-2026-11-30-public-mirror-manifest](./adrs/ADR-2026-11-30-public-mirror-manifest.md) moves viem-dlc into this repository with its history and its own conventions. The exemption lets it move in without first being rewritten to the SDK rules; the goal is one set of rules.
- **Approved in:** ADR-2026-11-30-public-mirror-manifest, accepted in its own PR before the import.
- **Remove when:** viem-dlc meets root §1–§9. The exemption shrinks as the package adopts them: when it meets a rule or passes a check, narrow this entry and drop that check's exclusion of `packages/viem-dlc` in the same PR. Once the entry is gone, `packages/viem-dlc/AGENTS.md` refines the root like every other package's.

## viem-dlc public workflow release-age check

- **Waives:** Root [`AGENTS.md`](../AGENTS.md) §7's release-age dependency policy's pre-install check, running `node scripts/check-release-age.ts` before installing (also stated in root §10, the internal `.github/workflows/AGENTS.md` and the `sdk-release-integrity` review skill), only for the installs in viem-dlc's public `check.yml`, `pages.yml` and `release.yml` as they run in morpho-org/viem-dlc, and only while both conditions below hold.
- **Scope:** Those three workflows, under `packages/viem-dlc/.github/workflows/`. The waiver holds only while both of these are true, and lapses as soon as either isn't; a `check.yml` `pull_request` run that gets a secret, an OIDC token or a write token breaks condition 2:
  1. The root mirror's release gate checks every committed lockfile in the exported package before the sync pushes it: `scripts/release/public-gates/clean-copy.sh` runs `check-release-age.ts --all` on the exported tree, which reads its `bun.lock` and `playground/bun.lock` (`packages/viem-dlc/bun.lock` and `packages/viem-dlc/playground/bun.lock` internally), and the release-age floor check on their `bunfig.toml` files.
  2. Every push, dispatch and tag run of an exempt job installs only a commit or tag the sync App wrote after that gate passed, except `check.yml`'s `pull_request` runs, which get no secrets, no OIDC token and no write token:
     - `release.yml` installs only after its own gate confirms that the tag names a first-parent `main` release commit with a `Source-Commit:` trailer;
     - `pages.yml` installs only on pushes to `main`, which only the sync App writes, and on dispatches from `main`;
     - `check.yml` installs on pushes to `main`, which only the sync App writes; its `pull_request` runs install the pull request's head, whose author controls the workflow file anyway, and the pull request is closed automatically.

  The entry takes effect with that gate, which the root-mirrors change adds; until then viem-dlc isn't a mirror, because its `mirrors.json` entry lands with the import (#1371). The internal `viem-dlc.yml` and `public-scan` also check every lockfile, viem-dlc's `bunfig.toml` keeps `minimumReleaseAge = 259200`, and the public installs are frozen.

- **Why:** Only the sync App writes public `main` and the release tags, and it pushes only a tree whose lockfiles the release gate checked, so a frozen install of that commit or tag resolves exactly the identities the gate saw and nothing new. On `pull_request`, the author controls the workflow file, so a pre-install check there could be removed by the change it checks. The root checker isn't in that mirror to run: viem-dlc's root-mirror export carries only `packages/viem-dlc`, so it has neither `scripts/check-release-age.ts` nor the files it imports, `scripts/publish/helpers.ts` and `scripts/workflow.ts`.
- **Approved in:** @haydenshively (maintainer), 2026-12-11, recorded on #1371's review thread 4760730617.
- **Remove when:** viem-dlc's public workflows run a release-age check before installing, or the mirror stops installing dependencies in public CI.
