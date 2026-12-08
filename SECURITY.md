# Security Policy

The Morpho SDK packages build transactions and signature requests that move real funds on the Morpho protocol. This document is for security researchers, auditors and integrators. It covers how to report a vulnerability, what is in scope, the guarantees the SDKs commit to, how releases are produced and verified, and how to use the SDKs safely.

## Contents

- [Reporting a vulnerability](#reporting-a-vulnerability)
- [Severity and response targets](#severity-and-response-targets)
- [Safe harbor](#safe-harbor)
- [Coordinated disclosure](#coordinated-disclosure)
- [Scope](#scope)
- [Security invariants](#security-invariants)
- [Supported versions](#supported-versions)
- [Release integrity and verification](#release-integrity-and-verification)
- [Dependency policy](#dependency-policy)
- [Audits and assurance](#audits-and-assurance)
- [Secure usage for integrators](#secure-usage-for-integrators)

## Reporting a vulnerability

Do not open a public GitHub issue, discussion or pull request for a security report.

Email **security@morpho.org**. Include:

- the affected package(s) and version(s);
- a description of the issue and its impact, ideally with the funds or users at risk;
- steps to reproduce, ideally a minimal proof of concept (a script against an Anvil fork at a pinned block is ideal);
- any suggested mitigation.

No PGP key or `security.txt` is published for this repository; use email.

### SDK or protocol?

This policy covers the off-chain TypeScript code in this repository. If the root cause is in a deployed Morpho smart contract (Morpho Blue, Vaults, periphery and bundler contracts), report it through the [Morpho bug bounty on Immunefi](https://immunefi.com/bug-bounty/morpho/information/) instead. If you are not sure which side the bug is on, email security@morpho.org and we will route it.

## Severity and response targets

We classify reports by their impact on SDK users. The examples are illustrative, not exhaustive.

| Severity | Meaning | SDK examples |
| --- | --- | --- |
| **Critical** | Direct, likely loss of user funds or approvals with default SDK usage and an honest RPC. | Calldata that sends assets to an address other than the requested receiver; an approval or permit granted to the wrong spender; a builder that drops a documented slippage or share-price bound. |
| **High** | Loss of funds that needs a specific but realistic setup, or a compromise of the release pipeline. | Wrong EIP-712 domain or chain binding that lets a signature be replayed; a wrong per-chain address in the registry; a way to publish an `@morpho-org/*` version without passing the release checks. |
| **Medium** | Bounded or conditional loss, or a guard that can be bypassed by unusual but valid input. | A slippage or LLTV buffer computed looser than documented; a simulation that reports success for a bundle that reverts or leaves funds behind on-chain. |
| **Low** | Little or no direct loss; griefing or degraded safety margins. | A leftover dust balance in an adapter; a typed error that fires late instead of early. |
| **Informational** | Hardening or documentation suggestions with no demonstrated impact. | Missing input validation that the contracts already enforce; unclear JSDoc on a security-relevant parameter. |

Response targets, counted from the acknowledgement:

| Severity | Acknowledgement | Initial assessment | Fix target |
| --- | --- | --- | --- |
| Critical | 72 hours | 3 days | Out-of-band patch release as soon as a fix is verified |
| High | 72 hours | 7 days | Next patch release, at most 30 days |
| Medium | 72 hours | 7 days | 90 days |
| Low / Informational | 72 hours | 14 days | Best effort, usually the next minor |

These are targets, not contractual deadlines. We will tell you if we expect to miss one.

## Safe harbor

We will not pursue or support legal action against you for security research on these packages that:

- is done in good faith and reported to us promptly;
- uses your own accounts, local nodes or forks, and does not touch other users' funds or data;
- does not degrade npm, GitHub or Morpho services (no denial of service, no spam);
- keeps the details confidential until the issue is fixed and disclosure is agreed.

If you are unsure whether an activity is covered, ask security@morpho.org first. Testing against deployed contracts is governed by the Immunefi program's own rules.

## Coordinated disclosure

- Give us reasonable time to investigate and ship a fix before any public disclosure.
- We keep you informed of progress and credit you in the release notes unless you prefer to stay anonymous.
- For issues that put funds at rest or in flight at risk, we may ship an out-of-cycle release and brief known downstream integrators before publishing details.

## Scope

### Packages

| Package | In scope | Notes |
| --- | --- | --- |
| [`@morpho-org/morpho-sdk`](./packages/morpho-sdk) | Yes | High-level entities and actions; builds the transactions and signature requests integrators submit. |
| [`@morpho-org/blue-sdk`](./packages/blue-sdk) | Yes | Protocol entities and math used for previews and bounds. |
| [`@morpho-org/blue-sdk-viem`](./packages/blue-sdk-viem) | Yes | On-chain fetchers, including deployless queries. |
| [`@morpho-org/morpho-ts`](./packages/morpho-ts) | Yes | Shared utilities, ABIs and the per-chain address registry. |
| [`@morpho-org/midnight-sdk`](./packages/midnight-sdk) | Yes | Midnight offers, signatures and bundles. |
| [`@morpho-org/evm-simulation`](./packages/evm-simulation) | Yes | Transaction simulation and balance-change checks. |
| [`@morpho-org/calldata-verifier`](./packages/calldata-verifier) | Yes | Local checks that calldata matches the requested action before signing. |
| [`@morpho-org/wdk-protocol-lending-morpho-evm`](./packages/wdk-protocol-lending-morpho-evm) | Yes | WDK lending module, including ERC-4337 and paymaster flows. |
| [`@morpho-org/test`](./packages/test), [`@morpho-org/morpho-test`](./packages/morpho-test) | No | Test fixtures and harnesses, not meant for production. Supply-chain issues in their published tarballs are still in scope. |
| `@morpho-org/consumer-sdk` | No | Legacy predecessor of `@morpho-org/morpho-sdk`; not maintained in this repository. |
| CI/CD, release scripts and workflows in this repository | Yes | Anything that could change what is published to npm. |

### Vulnerability classes in scope

- Wrong calldata, target or `value` in a built transaction, including native-token wrapping.
- Missing, wrong or bypassable slippage, share-price, deadline or LLTV-buffer protection.
- Wrong EIP-712 typed data, domain separator, chain id, spender, nonce or deadline in a signature request.
- Wrong or missing per-chain addresses in the registry, or a registry that can be silently overridden.
- Unsafe defaults in bundler flows: approvals to unregistered spenders, leftover balances, or funds routed to the wrong receiver. Unlimited approvals to registered spenders are accepted under the unlimited-approvals ADR (`ADR-2026-10-21-unlimited-sdk-approvals`); see the threat model.
- Deployless-query bytecode or decoding bugs that mis-report state with an honest RPC.
- Simulation results from `evm-simulation` that diverge from the on-chain outcome with an honest backend.
- Supply-chain or CI issues that could alter a published package.

### Out of scope

- Bugs in `viem`, `wagmi` or other third-party dependencies; report them upstream. A way the SDK misuses a dependency is in scope.
- Bugs in deployed smart contracts; see [SDK or protocol?](#sdk-or-protocol).
- Findings whose only precondition is malicious code in the GitHub runner, a pinned action, the pinned Node and npm, or a script of the release commit while the npm `publish` job holds its publishing credential. See [`THREAT_MODEL.md`](./THREAT_MODEL.md#npm-publishing-credential).
- Findings whose only precondition is a malicious or compromised RPC, simulation, bundler or paymaster endpoint, unless the report shows a check the SDK could make against a source the endpoint cannot forge.
- The accepted unlimited approvals to registered Bundles/Midnight spenders and the lack of an on-chain share-burn bound for asset-mode Vault V1/V2 withdrawals, the asset-mode `migrateToV2` source leg, and in-kind redemptions, as documented in the unlimited-approvals ADR (`ADR-2026-10-21-unlimited-sdk-approvals`) and the threat model.
- Findings whose only precondition is a malicious integrator: a wrong client-to-chain pairing, an attacker-chosen address passed in or registered by the integrator, or a modified SDK.
- Findings whose only precondition is malicious dependency code already running in the release `pack` job and rewriting file contents or manifest fields other than identity and `publishConfig`. Getting malicious code into the lockfile, changing package identity or `publishConfig`, or bypassing the publish job's checksum, layout or collision checks stays in scope. See [`THREAT_MODEL.md`](./THREAT_MODEL.md#pack-job-tarball-contents-bin-lib-manifest-fields).
- Social engineering, denial of service against npm or GitHub, and physical attacks.

### Trust boundaries in short

The SDKs trust the endpoints the integrator configures (JSON-RPC node, simulation backends, ERC-4337 bundler and paymaster) and the inputs the integrator passes in. They check what they can against data the endpoint cannot forge, for example that fetched market params hash to the requested market id. They also trust the build dependencies locked in `bun.lock`.

## Security invariants

These are the guarantees the codebase commits to. A change that weakens one is a security bug.

| ID | Invariant | What it means | Where it is enforced |
| --- | --- | --- | --- |
| INV-01 | Deposit routing | Vault deposits, `withdraw`, `redeem`, `inKindRedeem` and `forceWithdraw` go through the audited periphery (VaultBundlesV1, VaultExitBundlesV1), and Blue writes through BlueBundlesV1. The exceptions are Vault V2 `forceRedeem`, a direct `VaultV2.multicall` of caller-supplied `forceDeallocate` calls followed by the redeem, Blue `withdrawBuyCallback`, a direct Morpho Blue `withdraw` that acts for a factory-verified BlueBuyCallback and pays its owner, Blue `lever`, a direct call to the chain's registered ZeroExLeverageBundlesV1, which is also its token spender, Blue `delever`, a direct call to the chain's registered ZeroExLeverageBundlesV1, and Blue `close`, a direct call to the chain's registered ZeroExLeverageBundlesV1. | `morpho-sdk` actions; see [its README](./packages/morpho-sdk/README.md#how-it-works). |
| INV-02 | Inflation-attack guard | Vault V1 and Vault V2 deposits, and the Vault V1 to V2 migration, carry a maximum share price derived from accrued vault state and a bounded slippage tolerance, so a manipulated share price makes the transaction revert. Morpho Blue `supply` and `supplyCollateralBorrow` carry no share-price bound. | `computeVaultMaxSharePrice` and `MAX_ABSOLUTE_SHARE_PRICE` in [`packages/morpho-sdk/src/helpers`](./packages/morpho-sdk/src/helpers). |
| INV-03 | LLTV buffer | Morpho Blue borrows and collateral withdrawals, and the Midnight taker flows `takeBorrow`, `supplyCollateralTakeBorrow`, `takeRepayWithdrawCollateral` and `repayWithdrawCollateral`, and the Midnight collateral withdrawals `withdrawCollateral` and `withdrawCollateralBatch` (entity and TransactionPlan), keep the position at or below `getSafeLtv(lltv)`, the liquidation LTV reduced by the relative `DEFAULT_LLTV_BUFFER` (0.5%). Signed Blue `maxLtv` bounds never exceed `getSafeLtv(lltv) / (1 − DEFAULT_EXECUTION_LTV_BUFFER)`, below the liquidation LTV. With a finite deadline they are the post-operation LTV, with debt accrued to the deadline, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (0.25%); a deadline more than 365 days out has no horizon to project debt to and signs that cap. The buffer is fixed, not configurable. Midnight `makeBorrow` and `supplyCollateralMakeBorrow` do not apply it, because debt only appears when the offer is filled. The check runs on the caller's position snapshot and prices, so transactions built from one snapshot can together exceed the buffer; onchain, the protocol still rejects positions above the liquidation LTV. Raw Midnight builders take no position or prices and apply no buffer. Blue `delever` (ZeroExLeverageBundlesV1) instead signs its worst fill's LTV, capped at the LTV of doing nothing (the position's LTV with its debt accrued to the Delever deadline), divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, so a position past the buffer can still reduce risk; see INV-12. | `DEFAULT_LLTV_BUFFER`, `getSafeLtv`, `getExecutionMaxLtv`, `validatePositionHealth`, `validatePositionHealthAfterWithdraw`, the internal `getPositionHealthMaxLtv` and `getPositionHealthAfterWithdrawMaxLtv`, and `getMidnightMaxSafeDebt`. |
| INV-04 | Bounded slippage | Where a flow accepts a slippage tolerance (Vault V1 and Vault V2 flows), it is non-negative and at most `MAX_SLIPPAGE_TOLERANCE` (10%). Vault deposit and V1-to-V2 migration entities and plan preparers cap deadline-driven forward accrual at seven days after their reference time. This bounds the horizon, not the vault rate or snapshot age. Morpho Blue BlueBundlesV1 writes take no slippage tolerance. Blue `lever` takes a 0x slippage bounded by its execution-loss limit (10%); see INV-13. Blue `close` takes a slippage that is a bigint, non-negative and at most `LEVERAGE_MAX_EXECUTION_LOSS.close` (10%). Blue `delever` takes a 0x slippage bounded by its execution-loss limit (10%); see INV-13. | `validateSlippageTolerance`, `validateVaultDepositDeadline`, `VAULT_DEPOSIT_MAX_DEADLINE_SECONDS`; for Close, `blueClose` and `validateLeverageInputs` (`InvalidBigIntInputError`, `NegativeInputError`, `LeverageSlippageAboveLimitError`). |
| INV-05 | `chainId` validation | Entity reads and RPC-backed requirement resolvers check the client's declared chain and `eth_chainId`; synchronous `buildTx` builders check only the declared chain. A provider can still lie about `eth_chainId`; see `THREAT_MODEL.md` (RPC). | `validateClientChainId` enforces entity reads and RPC-backed requirement resolvers; `validateChainId` remains for synchronous `buildTx` builders. `validateMidnightMarketChainId` is exported for integrators but not called by the SDK itself. |
| INV-06 | Authorization | Approvals, permits and Morpho authorizations are requested only for the expected spender, and signature helpers check the signer is the expected `userAddress`. | `validateRequirementSpender`, the requirement builders under `actions/requirements`, `signAndVerifyTypedData`. |
| INV-07 | Accounting | Morpho Blue withdrawals and repayments never exceed the position they act on, and Midnight `redeem` never exceeds the user's credit after realized losses and accrued fees. Vault V1/V2 `withdraw`/`redeem` and Midnight `repayWithdrawCollateral` are bounded only on-chain. Amounts fit in `uint256`; deadlines are positive. | `validateWithdrawAmount`, `validateWithdrawShares`, `validateRepayAmount`, `validateRepayShares` (Blue entity), `MidnightRedeemExceedsCreditError`, `validateUint256Field`, `validateDeadline`. |
| INV-08 | Simulation failure report | Every blocking SDK failure makes `simulate()` return `ok: false` with every failure in pipeline order and no `result`. Under the scoped [sender-outflow exception](./docs/EXCEPTIONS.md#evm-simulation-non-blocking-sender-outflow-findings), undeclared sender outflows are non-blocking typed `UNEXPECTED_TOKEN_TRANSFER` warnings. Under the scoped [owner-position-change exception](./docs/EXCEPTIONS.md#evm-simulation-non-blocking-owner-position-change-findings), findings of the owner-position check, including inconclusive checks, are non-blocking typed `UNEXPECTED_POSITION_CHANGE` warnings. These and other typed `SimulationWarning` diagnostics stay in the always-present frozen `warnings` array, never in `failures`. Under the scoped [leverage Settler warnings exception](./docs/EXCEPTIONS.md#leverage-simulation-settler-checks-as-warnings), the leverage verifier's 0x Settler checks may report a Settler they cannot verify as typed `ZERO_EX_SETTLER_UNVERIFIED` warnings instead of failures; other safety checks remain blocking. Signing services, including the Actions API attestor, must reject non-empty warnings before release. Retention coverage is reported only when its stage ran with complete user-transaction logs; the SDK sends no `eth_chainId` probe, so a wrong-chain endpoint is reported through the run's own failures. | EVM simulation failure report. |
| INV-09 | Simulation CCIP-Read guard | `simulate()` runs every request on its own copy of the caller's client with `ccipRead: false`, whatever the caller's setting, so an `OffchainLookup` revert cannot make viem fetch a gateway URL. | `withCcipReadDisabled` in `@morpho-org/evm-simulation`. |
| INV-10 | Bounded referral fees | The SDK accepts referral fees up to 10%, inclusive, for Vault, Blue, and Midnight bundle builders. Vault and Blue planning enforce the same SDK cap; TransactionPlan intents reject fees over 1,000 basis points. This is an SDK check, not an onchain limit. | `validateReferralFee`, `grossFromNetAssets`, refinance reallocation planning, and `resolveIntent` in `@morpho-org/morpho-sdk`. |
| INV-11 | Maturity buffer | The Midnight borrow flows `takeBorrow` and `supplyCollateralTakeBorrow`, and their TransactionPlan preparers, reject a borrow whose deadline is less than `MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY` (2 hours) before the market's maturity, when unpaid debt becomes liquidatable. Credit covering the target at preparation does not exempt it, because the sell is not reduce-only and credit can drop before execution; credit-only sales use reduce-only `takeWithdraw`. Once maturity has passed, the protocol rejects new debt and the check does not apply. Onchain, Midnight accepts new debt until maturity. Maker borrow offers and raw Midnight builders do not apply the buffer. | `MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY`, `validateMidnightBorrowMaturity` and `MidnightBorrowTooCloseToMaturityError`. |
| INV-12 | Leverage maxLtv | ZeroExLeverageBundlesV1 Lever and Delever never sign `maxLtv = type(uint256).max`, which disables the onchain check. Both sign the worst fill's LTV divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER` (`getExecutionMaxLtv`), with the debt accrued to the deadline (projected from the data block's market and IRM state). Both refuse when the worst fill exceeds their cap, `getSafeLtv(lltv)` for Lever and the position's LTV with its debt accrued to the deadline for Delever, or Blue's health check at the point the contract runs it (for Lever, the full borrow before any surplus repays debt). Both refuse a missing or zero market price, and Delever refuses collateral worth zero at that price. `simulate()` in `@morpho-org/evm-simulation` rechecks the signed `maxLtv` of a `blueLever` or `blueDelever` operation before execution, from the calldata's own market parameters and `getSafeLtv` and `getExecutionMaxLtv` from `@morpho-org/morpho-sdk`: a Lever above `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, rounded up (`type(uint256).max` included), or a Delever signing `type(uint256).max`, fails with `LeverageOperationMismatchError` (`reason: "unsafeMaxLtv"`); a Delever at or above the LLTV passes, since the SDK caps it at the LTV of doing nothing, which can exceed the LLTV, and Blue's health check bounds the withdrawal, so a signer that simulates also refuses calldata built without the SDK. The simulation does not recheck a Delever's `maxLtv` against the position's LTV accrued to the deadline: it reads no market totals or IRM state, and its pinned block's price differs from the data block's the SDK signed with. | `computeLeverLimits`, `computeDeleverLimits` in [`packages/morpho-sdk/src/helpers/leverage`](./packages/morpho-sdk/src/helpers/leverage); the leverage operation check of `simulate()` in [`packages/evm-simulation`](./packages/evm-simulation). |
| INV-13 | Quote-only leverage bounds | Every signed leverage swap bound comes from the 0x quote: an exact-output quote's `maxSellAmount` as is (0x already applied the caller's slippage, and the Settler pulls that whole amount), an exact-input quote's `minBuyAmount` as is, refused below `buyAmount` reduced by the caller's whole-ppm slippage; no oracle enters a bound. A build refuses a slippage above `LEVERAGE_MAX_EXECUTION_LOSS` (10% for Lever, Delever and Close, the same `MAX_SLIPPAGE_TOLERANCE` the fetch enforces). The SDK takes no reference price. Lever alone refuses a quote whose worst price is more than 15% above the market's oracle price (INV-16); that refusal changes no signed bound. Delever and Close report the same deviation (`oracleDeviation`) without refusing; warning the user or asking for confirmation is the app's job. | `computeLeverLimits`, `computeDeleverLimits`, `computeCloseLimits`, `validateLeverageInputs`. |
| INV-14 | 0x swapData validation | A ZeroExLeverageBundlesV1 swap is accepted only when its quote matches the action's chain, tokens and quote mode (exact output for Lever and Close; for Delever, exact input with kind `delever` or exact output with kind `deleverExactOutput`), names the leverage bundle as taker and the action's optional `txOrigin` as txOrigin (the user by default), and its calldata sends no native value to AllowanceHolder. A decoded mismatch is always refused: a decoded AllowanceHolder `exec` must have the same Settler as operator and target, the sell token, and an amount within the action's swap input cap and equal to the quote's sell amount (`maxSellAmount` for exact output), and wraps, when it decodes, Settler `execute`. Every layer must decode, whichever bundle takes the quote, including one registered with `registerCustomAddresses`: a layer that does not decode is refused with `ZeroExQuoteUndecodableCalldataError`. Settler data that decodes as `executeWithPermit` or `executeMetaTxn` is refused. A decoded slippage struct must pay the bundle in the buy token with a minimum output of at least the quote's floor (`minBuyAmount` for exact input, `buyAmount` for exact output); an all-zero struct, which 0x sends for some single-pool routes, is accepted, because Settler then checks no output and the bundle's own output check binds the swap. The chain, taker and txOrigin are request-context checks: `fetchZeroExQuote` fills them from its own request, so they show what was asked for, not whom 0x built the calldata for. `txOrigin` names only the sender of the outer onchain transaction, such as a Safe's executing owner or an ERC-4337 bundler, never the wallet's signer: it is never made the taker or a recipient. The SDK requests the bundle as taker and recipient, the approvals and the Morpho authorization stay the bundle or the user, and the outer Settler recipient must be the bundle when the slippage struct is nonzero; that output-recipient check is separate from fee validation. At fetch time, `fetchZeroExQuote` checks the reported `integratorFee` (and `integratorFees`, when present), not `zeroExFee`, against the request. It refuses a reported integrator fee when none was requested, or a missing, multiply reported (more than one list entry), conflicting or mismatched requested fee (`ZeroExQuoteSwapFeeMismatchError`); the reported token must be the sell token and the amount must be `floor(swapInput × swapFeePct / WAD)` or one unit higher. At calldata validation, a declared integrator fee (`swapFeePct`, at most `LEVERAGE_MAX_SWAP_FEE_PCT`, 10%, and `swapFeeRecipient`) must appear as one `BASIC` transfer of the declared share of the sell token to that recipient, second at the top level, after a `TRANSFER_FROM` of the whole swap input to the Settler. A missing or incorrect declared fee, or an extra transfer of either swap token to the declared recipient, is refused with `ZeroExQuoteSwapFeeMismatchError`. A `BASIC` or `BASIC_PUSH` token `transfer` that makes Settler write its amount anywhere but the amount argument is refused with `ZeroExQuoteMalformedCalldataError`. Other direct `BASIC` or `BASIC_PUSH` transfers of either swap token to third parties are refused with `ZeroExQuoteUndeclaredPayoutError`, including in `SELECT` candidates. The sole exception is one top-level sell-token `BASIC` immediately after the full-input `TRANSFER_FROM` (or the validated integrator fee, if declared). It requires an expected sell-token 0x fee (`quote.fees.zeroExFee` for builders, independently approved `zero_ex_fee` in a calldata-verifier intent), with a positive amount within the 10% cap. Its positive rate is also capped at 10%, and `floor(swapInput × ppm / 1,000,000)` must match the expected amount within one base unit. This checks a nominal share of the signed input, not the exact payout from Settler's live balance or the fee recipient's identity. Recipients encoded inside pool calls are not checked. A malformed `txOrigin` is refused before any request. These builders do not check whether that Settler is 0x's official one or whether 0x paused it; the bundle's `maxIn` and `minOut` bound what the swap can lose. The leverage flows read no code at the leverage bundle morpho-ts ships: shipped registry entries are verified. A leverage bundle an integrator registers with `registerCustomAddresses` gets the default rules: `getLeverageRequirements` checks its code before any read and refuses one without code with `MissingContractCodeError`, and its approvals are exact. Morpho Blue's code check runs in the entity Lever, Delever and Close `getRequirements()` flows: the standalone `getLeverageRequirements` checks a custom bundle's code but not Morpho Blue's. Every decoded Settler action, and every action of every `SELECT` candidate down to three levels, is classed by its selector, and an action that is not classed is refused with `ZeroExQuoteUnsupportedActionError`. A signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN_*` action) is refused at any depth with `ZeroExQuoteSignedOrderActionError`. A permit action (`TRANSFER_FROM` and the `*_VIP` actions) is accepted only as the first top-level action, where Settler runs it, with a permit deadline equal to the action's deadline; `NATIVE_CHECK` and `ATTEST` are accepted only at the top level, with a deadline at least the action's. An opaque `BASIC` or `BASIC_PUSH` call is refused with `ZeroExQuoteShortTimeBoundError` when any 32-byte word of its data lies from one hour and one day before the action's deadline up to, but not including, the deadline. A `SELECT` that does not decode or is nested more than three levels deep is refused. `fetchZeroExQuote` also asks 0x to exclude `ZERO_EX_LEVERAGE_EXCLUDED_SOURCES` (`0x_RFQ`, `Bebop`, `Swaap_V2`, `Native_V2`, `Kipseli`, `Metric_V2`): the sources 0x confirmed short-lived, Kipseli, whose quotes carry a time bound, and the oracle-fed Metric_V2; a venue whose validity depends on an offchain keeper, with no time bound in the calldata, is kept out only by that list. What the swap does inside Settler is still bound onchain by the bundle (`spent <= maxIn`, `received >= minOut`) and by the signed bounds taken from the quote (INV-13). | `validateZeroExQuote`; for a bundle registered with `registerCustomAddresses`, `getLeverageRequirements`, `getRequirementsApproval` and `getLeverageRequirementsApproval`. |
| INV-15 | Leverage reallocation guard | `validateLeverageReallocations` refuses a ZeroExLeverageBundlesV1 Lever's public-allocator reallocations unless each one targets exactly the Lever's market, follows a route the vault's BluePublicAllocator allows at the data block (the vault authorizes the allocator, the target adapter is active with a positive cap into the market, and the source is idle the allocator may pull or another market with the same loan token whose active adapter it may pull from), and carries the vault's configured penalty rate, at most `LEVERAGE_MAX_REALLOCATION_PENALTY` (1%), and unless together they move no more than the Lever's borrow; `computeLeveragePenaltyAssets` returns each entry's `assets × penalty / WAD` rounded up, then summed, as the bundle recomputes it. Adapter compatibility, remaining cap and source liquidity are left to the planner, since failing them only reverts. The guarantee holds where the helper is called: the Lever builder must call it before encoding, because the bundle itself checks only each target's loan token. | `validateLeverageReallocations`, `computeLeveragePenaltyAssets` and `LEVERAGE_MAX_REALLOCATION_PENALTY` in [`packages/morpho-sdk/src/helpers/leverage`](./packages/morpho-sdk/src/helpers/leverage). |
| INV-16 | Lever oracle price bound | A ZeroExLeverageBundlesV1 Lever is refused before it is built when its worst swap price, the signed `maxSwapIn` per `minCollateralToBuy` scaled by `ORACLE_PRICE_SCALE`, is more than `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the market's oracle price at the leverage data block. Only that unfavourable side is refused: a price below the oracle gives the user more collateral per loan token and is always accepted. Exactly 15% is accepted, and the comparison is exact integer arithmetic with no rounding. Token decimals need no adjustment, because a Morpho oracle price is already in loan-token units per collateral-token unit. The bundle has no oracle check, so this is not an onchain revert. `simulate()` in `@morpho-org/evm-simulation` rechecks a Lever called directly on the registered ZeroExLeverageBundlesV1 against the market oracle read at its pinned block, with the same `LEVERAGE_MAX_ORACLE_DEVIATION` and `computeLeverageOracleDeviation`, both from `@morpho-org/morpho-sdk`, on the bounds the calldata signs (`loanAssets + maxBorrowAssets - penaltyAssets` per `minCollateralToBuy`): above 15% it fails with `LeverageOracleDeviationError`, and an oracle giving no usable price fails with `LeverageOraclePriceUnavailableError`, so a signer that simulates also binds a Lever built without the SDK. A Lever nested in another contract's call is not found, and an oracle move between the simulation block and execution is not rechecked; the simulation never fails a Delever or a Close on its deviation. The deviation is `computeLeverageOracleDeviation`, which every limits result and leverage action reports as `oracleDeviation`; Delever and Close are never refused on it. Without a usable oracle price, Lever, Delever and a Close with debt refuse with `LeverageOraclePriceUnavailableError`, so none signs a bound derived without the oracle. | `computeLeverLimits`, `computeLeverageOracleDeviation` and `LEVERAGE_MAX_ORACLE_DEVIATION` in [`packages/morpho-sdk/src/helpers/leverage`](./packages/morpho-sdk/src/helpers/leverage); the Lever oracle check of `simulate()` in [`packages/evm-simulation`](./packages/evm-simulation). |

Each invariant has tests tagged with its ID (for example `describe("[INV-01] Deposit routing", …)`), mainly in [`packages/morpho-sdk/src/securityInvariants.test.ts`](./packages/morpho-sdk/src/securityInvariants.test.ts) and also in the entity and requirement tests that exercise the call sites. A tag counts only in a `packages/**/*.test.ts` file that a [`vitest.config.ts`](./vitest.config.ts) project runs, and only on a test that always runs; a tagged test fails if the guard it covers is removed. `bun run lint` runs [`scripts/lint/security-invariants.ts`](./scripts/lint/security-invariants.ts), which fails when an ID in this table has no tagged test, a test tags an ID missing from this table, or a tag sits on a block that may not run (`skip`, `todo`, `fails`, `skipIf`, `runIf`, a test with no function) or in a file no Vitest project runs. To add an invariant, add a row with the next ID and a tagged test in the same PR.

Two architectural rules also carry security weight:

- **Action-layer purity.** Transaction builders do no network reads, clocks, randomness or signing, and every returned `Transaction` is deep-frozen. What `buildTx` returns depends only on its arguments.
- **Typed failures.** SDK source must not throw a bare `Error`: each failure mode should be a named, exported class so integrators can handle it explicitly. The one remaining exception is `morpho-sdk`'s `addTransactionMetadata`, which throws bare `Error`s for an invalid calldata origin but catches them itself and logs a warning, so none reaches integrators.

## Supported versions

Security fixes ship only in the latest major line of each maintained package. Previous majors stay installable on npm but receive no fixes; upgrade to the latest major.

| Package | Supported |
| --- | --- |
| `@morpho-org/morpho-sdk` | Latest major |
| `@morpho-org/blue-sdk` | Latest major |
| `@morpho-org/blue-sdk-viem` | Latest major |
| `@morpho-org/morpho-ts` | Latest major |
| `@morpho-org/midnight-sdk` | Latest major |
| `@morpho-org/evm-simulation` | Latest major |
| `@morpho-org/calldata-verifier` | Latest major |
| `@morpho-org/wdk-protocol-lending-morpho-evm` | Latest major |
| `@morpho-org/test`, `@morpho-org/morpho-test` | Test utilities; not covered |
| `@morpho-org/consumer-sdk` | Not maintained in this repository |

When a new major is released, the previous major stops receiving fixes. The latest major is the one tagged `latest` on npm (`npm view <package> version`); each package's `CHANGELOG.md` lists its releases.

## Release integrity and verification

Packages are developed in a private repository. Each release is published to this repository as a snapshot commit on `main`, or on `next` for prereleases, built from an allowlist of public files and scanned for internal references and secrets. A dedicated GitHub App, the only actor allowed to create or update `main` and `next`, pushes it as GitHub-signed commits, without a pull request and never with a force push.

1. A release snapshot pushed to `main` or `next` runs [`release.yml`](./.github/workflows/release.yml). On `next`, it publishes only prereleases, under the `next` dist-tag.
2. An unprivileged **Pack** job installs dependencies, builds every package and packs the tarballs, with read-only permissions.
3. A privileged **Publish** job, in the `npm` GitHub environment and the only job with `id-token: write`, takes those tarballs as untrusted input. It downloads npm 11.21.2 through `scripts/publish/setup-npm.ts`, verifies its hard-coded SHA-512 before extraction or execution, installs no workspace dependencies and runs no install lifecycle scripts. It re-checks tarball digests, checks each tarball's name and version against the source tree with npm's own manifest reader, rejects entries that would collide on a consumer's filesystem, and pins `publishConfig` to the npm registry. After verifying tarballs and planning the whole release, it uses **npm trusted publishing (OIDC)** to promote eligible existing stable versions from `next` to `latest` on `main` with `npm dist-tag add`, respecting explicit rollback pins, then runs `npm publish --provenance --ignore-scripts` for new versions. Promotions require **Allow npm dist-tag** on each package's trusted publisher. No long-lived npm token is stored for publishing.
4. Package git tags and GitHub releases are created only after npm accepts the publish, on the commit that set each version.

### Verifying a release

Every version published by this pipeline carries an SLSA provenance attestation signed through Sigstore, tying it to the commit and workflow that built it.

`npm audit signatures` checks registry signatures, and provenance attestations where they exist, for an npm-installed `node_modules` tree. It does not fail on a version that has no provenance and does not show which repository built it. Bun and Yarn have no equivalent command.

To check where a version was built, read the subject of its provenance attestation. Set `VERSION` to the version you want to check:

```bash
VERSION=6.4.0
curl -s "$(npm view "@morpho-org/morpho-sdk@$VERSION" dist.attestations.url)" \
  | jq -r '.attestations[] | select(.predicateType | test("slsa")) | .bundle.dsseEnvelope.payload' \
  | base64 -d | jq '.predicate.buildDefinition.externalParameters.workflow'
```

For a version published by this pipeline, the output should show `"repository": "https://github.com/morpho-org/sdks"` and `"path": ".github/workflows/release.yml"`, on `refs/heads/main`, or on `refs/heads/next` for prereleases under the `next` dist-tag. Versions published before this repository became release-only were built from the same repository by `.github/workflows/push.yml`, on `refs/heads/main`, or `refs/heads/next` for prereleases. This command only decodes the attestation: it does not verify the Sigstore signature or check that the attestation belongs to the published tarball. For an authenticated check, use `npm audit signatures` on an npm-installed tree or the "Provenance" panel on the package's npmjs.com page, which shows the same information after npm has verified it. Treat a version without provenance, or with provenance from any other repository or workflow, as suspect and report it.

## Dependency policy

- **Lockfile.** `bun.lock` is committed and CI installs with `bun install --frozen-lockfile`.
- **Lifecycle scripts.** Bun allows dependency lifecycle scripts only for packages listed under `trustedDependencies` in [`package.json`](./package.json).
- **Pre-install validation.** The Bun security scanner in [`bunfig.toml`](./bunfig.toml) rejects resolved packages with missing or invalid npm publication timestamps before Bun installs them, including for raw `bun add`, `bun update`, and `bun install`.
- **Minimum release age.** Bun filters dependency versions published less than 3 days ago (`minimumReleaseAge = 259200`, in seconds, in [`bunfig.toml`](./bunfig.toml)). The required development `public-scan / Generate and scan the public tree` check runs `scripts/check-release-age.ts` as the strict replacement: it compares registry `name@version` additions against the merge base (including the pre-migration lockfile) and fetches npm publication timestamps. For a critical-security exception, both a reviewed exact `<package>@<version>` entry in the development repository's root `release-age-exceptions.json` JSON array and its package name in `[install] minimumReleaseAgeExcludes` are required. Bun uses the name exclusion to resolve the fix; the script ignores that list and waives only age for the exact JSON identity, rejecting bare names, ranges and patterns. Pin the fixed version, document the advisory/severity/publish date and bypass, and track removal of both entries once the window is satisfied. Missing or invalid timestamps always fail, including for exceptions.
- **Peer dependencies.** `viem` is a peer dependency, so integrators control its version. Several packages also take sibling `@morpho-org/*` packages as peers; the exact ranges are in each `package.json`.
- **Caret ranges.** Runtime dependencies, including `@morpho-org/*` ones, may use caret ranges so coordinated patch and minor releases reach consumers without a release per upstream patch. Cantina flagged this in 2025 ([audit](#audits-and-assurance), finding 3.1.1); we accepted it and rely on consumer lockfiles, release age and provenance instead.
- **New dependencies.** A new runtime dependency needs a written justification in its PR and is reviewed as high risk.
- **Updates.** Dependency maintenance and security bumps are automated and opened as PRs that go through the same review and checks as any other change.

### Recommendations for consumers

- Commit your lockfile and install with `npm ci` in CI (recommended with `npm audit signatures` below), or `bun install --frozen-lockfile` when using Bun.
- Run `npm audit signatures` after installing with npm, and check provenance of new `@morpho-org/*` versions as described in [Verifying a release](#verifying-a-release).
- Pin `@morpho-org/*` to exact versions, or use `overrides` / `resolutions` for transitive ones, if you need stricter control.
- Watch this repository's [releases](https://github.com/morpho-org/sdks/releases) and [security advisories](https://github.com/morpho-org/sdks/security/advisories) to learn about fixes.

## Audits and assurance

### External audits

| Date | Firm | Scope | Findings | Report |
| --- | --- | --- | --- | --- |
| 2025-05-20 to 2025-06-02 | Cantina (Cantina Managed) | `morpho-org/sdks` at commit `3ba8fd4a` | 0 critical, 0 high, 1 medium, 11 low, 5 informational. 8 fixed, 9 acknowledged. The medium (caret version ranges) was acknowledged; see [Dependency policy](#dependency-policy). | [`audits/2025-06-26-morpho-sdks-cantinacode.pdf`](./audits/2025-06-26-morpho-sdks-cantinacode.pdf) |

Since then, Cantina has reviewed the monorepo on an ongoing basis. Its findings are fixed in place and named in package changelogs ("Cantina finding …"). Every major release also gets a Cantina audit, with the public report linked from its changelog entry.

### Continuous checks

- **Automated PR review.** Every change is reviewed, by people and by automated security review, before it is released here.
- **Workflow audit.** Every GitHub Actions workflow is audited with zizmor on each change.
- **Pinned actions.** Third-party GitHub Actions are pinned to full commit SHAs and run with least-privilege `permissions:`.
- **Release monitoring.** npm is checked every 10 minutes for new `@morpho-org/*` publishes, and each one is matched against an expected release.
- **Fork tests.** Contract round-trips are tested against Anvil forks at pinned blocks, not mocks.

## Secure usage for integrators

- **Check requirements before building.** Call `getRequirements()` and satisfy every approval, permit and authorization it returns before calling `buildTx()`. Calling `buildTx()` directly skips the SDK's RPC-backed pre-flight checks ([`morpho-sdk` README](./packages/morpho-sdk/README.md#how-it-works)).
- **Handle typed errors explicitly.** Catch the specific error classes you expect and let others propagate. Never catch a validation error (for example `ChainIdMismatchError`, `ExcessiveSlippageToleranceError`, `ExpiredDeadlineError`) and retry with the check removed.
- **Do not edit built transactions.** Returned transactions are deep-frozen. Do not copy and change `to`, `data` or `value`; build a new one with new inputs.
- **Set `userAddress` to the real submitter.** Bundles act on `msg.sender`, and signature helpers verify the signer, so `userAddress` must be the account that signs and sends.
- **Keep slippage and deadlines tight.** Use the smallest slippage tolerance your flow can tolerate (the SDK caps it at 10%) and short deadlines for signature-based operations.
- **Send `value` only for native flows.** Native amounts are wrapped into the chain's wrapped native token, and the SDK rejects them for any other asset. Do not add `value` to a transaction the SDK built without it.
- **Sign only what you built.** Present permit and Permit2 signatures produced by the SDK for the transaction you are about to send, and do not reuse them across chains or spenders.
- **Simulate before broadcasting.** Run the bundle through [`@morpho-org/evm-simulation`](./packages/evm-simulation) and show the user the balance changes. A simulation is only as honest as its backend.
- **Use RPC endpoints you trust,** and pair each client with the transport for the same chain. The SDK cannot detect a lying node.
- **Register custom addresses once, at startup.** `registerCustomAddresses` rejects overrides of existing entries; treat the addresses you register as part of your trusted configuration.
