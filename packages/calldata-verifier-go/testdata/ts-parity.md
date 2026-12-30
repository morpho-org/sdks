# TypeScript test parity

Reference: the `@morpho-org/calldata-verifier` source and tests in this repository,
at the commit that contains this file.

All **638 declarations** are accounted for: **122 mapped** to Go
tests, **500 ported** as **4313 distinct verifier inputs**, and **16 JS-only**.
A declaration using `it.each` or `test.each` may expand to multiple tests. The
parenthesized counts below are distinct verifier inputs per ported declaration.

The `ts-parity-*.json` files were recorded by running the TypeScript suite with a
test-only wrapper around `verifyCalldata`. They preserve the inputs, decoded call
trees and ABI arguments, or the reported error class, field and call ID. The Go
replay normalizes ABI integers to decimal strings, hex to lowercase, and tuple
field names to lowercase so it compares values rather than language types. If an
input cannot enter the typed API, the replay checks that Go's JSON decoder
rejects it instead. Long repeated fixture strings are stored once per file and
referenced by `$p<N>` (a zero-based index into `strings`). Go tests require no
TypeScript checkout, JavaScript runtime, or network access.
See [regeneration instructions](parity-generation.md) after a TypeScript change.

| TypeScript source | Declaration | Go counterpart |
| --- | --- | --- |
| `actionProof.test.ts:134` | rejects b64=%j without crit | Ported: `TestParityProof/actionProof.test.ts:134` (4) |
| `actionProof.test.ts:149` | rejects invalid proof JWK $field | Ported: `TestParityProof/actionProof.test.ts:149` (12) |
| `actionProof.test.ts:177` | rejects invalid proof header $field | Ported: `TestParityProof/actionProof.test.ts:177` (9) |
| `actionProof.test.ts:201` | rejects an independently signed invalid $field claim | Ported: `TestParityProof/actionProof.test.ts:201` (5) |
| `actionProof.test.ts:226` | rejects $field | Ported: `TestParityProof/actionProof.test.ts:226` (7) |
| `actionProof.test.ts:255` | rejects a correctly signed response whose data is not an object | Ported: `TestParityProof/actionProof.test.ts:255` (1) |
| `actionProof.test.ts:267` | rejects the signed exchange with an invalid $field | Ported: `TestParityProof/actionProof.test.ts:267` (3) |
| `actionProof.test.ts:307` | rejects a signed null $claim | Ported: `TestParityProof/actionProof.test.ts:307` (2) |
| `actionProof.test.ts:318` | rejects a caller-supplied infinite verification time | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:329` | rejects a finite verification time outside the supported date range | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:340` | rejects a signed negative not-before date outside the numeric range | Ported: `TestParityProof/actionProof.test.ts:340` (1) |
| `actionProof.test.ts:350` | rejects a mismatch in the signed request method alone | Ported: `TestParityProof/actionProof.test.ts:350` (1) |
| `actionProof.test.ts:363` | requires %s body bytes, not an array | JS-only: The Go proof fields are byte slices; JS arrays are a distinct runtime type. |
| `actionProof.test.ts:375` | accepts a cross-realm Uint8Array as the %s body | JS-only: JavaScript realm identity does not apply to Go byte slices. |
| `actionProof.test.ts:393` | rejects a %s body with the wrong byte view (%p) | JS-only: JS byte-view branding and Symbol.toStringTag are not Go input types. |
| `actionProof.test.ts:417` | rejects caller-provided array-like calls even when all fields match | JS-only: Array-like objects cannot be passed as a Go slice of calls. The signed-response variant is replayed separately. |
| `actionProof.test.ts:426` | rejects signed array-like calls even when all fields match | Ported: `TestParityProof/actionProof.test.ts:426` (1) |
| `actionProof.test.ts:437` | wraps a malformed base64url quantum in a typed proof error | Ported: `TestParityProof/actionProof.test.ts:437` (1) |
| `actionProof.test.ts:446` | rejects extra unsigned calls even when every signed call matches | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:456` | default | Ported: `TestParityProof/actionProof.test.ts:456` (1) |
| `actionProof.test.ts:465` | error: CalldataProofError for api_version %j | Ported: `TestParityProof/actionProof.test.ts:465` (7) |
| `actionProof.test.ts:481` | behavior: a signed deprecation notice warns without blocking verification | Ported: `TestParityProof/actionProof.test.ts:481` (1) |
| `actionProof.test.ts:500` | $name | Mapped: `TestActionProofVectors` |
| `actionProof.test.ts:521` | rejects a proof with a different expected issuer | Ported: `TestParityProof/actionProof.test.ts:521` (1) |
| `actionProof.test.ts:530` | only prepared successful approvals allow calls to execute | Mapped: `TestActionProofVectors` |
| `actionProof.test.ts:544` | rejects a proof without a caller-supplied verification time | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:555` | returns the same decoded calls as the synchronous two-argument path | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:563` | still checks calls statically after authenticating them | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:574` | rejects a byte change that leaves the parsed response identical | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:589` | rejects a change to only response.$field | Ported: `TestParityProof/actionProof.test.ts:589` (2) |
| `actionProof.test.ts:606` | rejects a change to only request.contentType | Ported: `TestParityProof/actionProof.test.ts:606` (1) |
| `actionProof.test.ts:623` | hashes and parses a single response body snapshot | JS-only: The Go proof body is a field on a value struct, not a JavaScript getter. |
| `actionProof.test.ts:638` | parses the authenticated copy after the original response buffer changes | JS-only: The JS test uses a mocked SHA call to mutate the caller's buffer mid-verification. Go clones the body before hashing and parsing; concurrent mutation is a data race. |
| `actionProof.test.ts:661` | rejects a call with a different %s | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:677` | rejects reordered or missing calls | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:690` | rejects a different chain | Mapped: `TestActionProofBinding` |
| `actionProof.test.ts:704` | rejects a correctly signed prepared response without a chain ID | Ported: `TestParityProof/actionProof.test.ts:704` (1) |
| `actionResponse.test.ts:146` | default | Mapped: `TestActionResponseApproved` |
| `actionResponse.test.ts:164` | behavior: reads headers from a Fetch Headers object | Mapped: `TestActionResponseApproved` |
| `actionResponse.test.ts:172` | behavior: %s exposes no calls | Mapped: `TestActionResponseNoCalls` |
| `actionResponse.test.ts:183` | behavior: verifies a Midnight withdraw answered as a face-value redeem | Mapped: `TestActionResponseMidnightWithdrawRedeem` |
| `actionResponse.test.ts:235` | error: CalldataProofError for $name | Mapped: `TestActionResponseProofErrors` |
| `actionResponse.test.ts:242` | behavior: an unsimulated response with signed calls returns none of them | Mapped: `TestActionResponseNoCalls` |
| `actionResponse.test.ts:255` | error: CalldataProofError for calls tampered after signing | Mapped: `TestActionResponseProofErrors` |
| `actionResponse.test.ts:269` | error: CalldataProofError without a proof header | Mapped: `TestActionResponseProofErrors` |
| `actionResponse.test.ts:278` | error: CalldataCallError when the response answers another action | Mapped: `TestActionResponseBinding` |
| `actionResponse.test.ts:288` | error: CalldataChainError when the response is for another chain | Mapped: `TestActionResponseBinding` |
| `actionResponse.test.ts:296` | error: CalldataRecipientError when the response is for another account | Mapped: `TestActionResponseBinding` |
| `actionResponse.test.ts:308` | error: CalldataCallError for an approved response expiring at %s | Mapped: `TestActionResponseBinding` |
| `actionResponse.test.ts:319` | error: CalldataCallError for malformed calls %j | Mapped: `TestActionResponseBinding` |
| `actionResponse.test.ts:328` | error: a signed call that exceeds the intent fails the call checks | Mapped: `TestActionResponseBinding` |
| `actionResponse.test.ts:338` | behavior: a signature request returns its checked typed data and no raw signatures | Mapped: `TestSignatureRequestVector` |
| `actionResponse.test.ts:344` | error: CalldataChainError rejects a non-integer signed chain | Mapped: `TestActionResponseBinding` |
| `actionResponse.test.ts:350` | error: CalldataCallError is not raised for proof failures | Mapped: `TestActionResponseProofErrors` |
| `actionResponse.test.ts:360` | error: CalldataProofError for %s with an invalid signature | Mapped: `TestActionResponseInvalidSignature` |
| `actionResponse.test.ts:376` | error: CalldataAmountError for a Midnight withdraw answered as a redeem with amount %s | Mapped: `TestActionResponseMidnightWithdrawWithoutAmount` |
| `actionResponse.test.ts:404` | behavior: returns the signed deprecation notice, or null on a current version | Mapped: `TestActionResponseDeprecation` |
| `actionResponse.test.ts:417` | behavior: an approved response with signature requests returns data without them | Mapped: `TestActionResponseApprovedWithSignatures` |
| `actionsVersion.test.ts:14` | default | Mapped: `TestActionsAPIVersion` |
| `actionsVersion.test.ts:20` | default | Mapped: `TestActionsRequestHeaders` |
| `actionsVersion.test.ts:27` | behavior: passes directly as fetch headers | Mapped: `ExampleActionsRequestHeaders` |
| `actionsVersion.test.ts:32` | behavior: returns a fresh object on each call | Mapped: `TestActionsRequestHeaders` |
| `actionsVersion.test.ts:38` | default | Mapped: `TestReadActionsDeprecation` |
| `actionsVersion.test.ts:42` | behavior: drops fields outside the notice | Mapped: `TestReadActionsDeprecation` |
| `actionsVersion.test.ts:51` | behavior: returns null without a notice in %j | Mapped: `TestReadActionsDeprecation` |
| `actionsVersion.test.ts:58` | behavior: returns null for a malformed notice %j | Mapped: `TestReadActionsDeprecation` |
| `blue.test.ts:33` | verifies %s and rejects a different market | Mapped: `TestBlueVectors` |
| `blue.test.ts:49` | checks the amount, fees, and allowed approval spender | Ported: `TestParityBlue/blue.test.ts:49` (7) |
| `blue.test.ts:92` | rejects a Blue fee above the requested rate but within max_fee_bps | Ported: `TestParityBlue/blue.test.ts:92` (2) |
| `blue.test.ts:100` | rejects a fee over the caller cap on $intent.action | Ported: `TestParityBlue/blue.test.ts:100` (4) |
| `blue.test.ts:113` | rejects a Blue withdrawal selector for a supply | Ported: `TestParityBlue/blue.test.ts:113` (1) |
| `blue.test.ts:129` | rejects a non-string Blue market with a typed error | Ported: `TestParityBlue/blue.test.ts:129` (1) |
| `blue.test.ts:142` | rejects a zero encoded Blue supply even if the requested amount is zero | Ported: `TestParityBlue/blue.test.ts:142` (1) |
| `blue.test.ts:166` | rejects unknown units on fixed-asset and position amounts | Ported: `TestParityBlue/blue.test.ts:166` (2) |
| `blue.test.ts:184` | requires authorization for native Blue supply | Ported: `TestParityBlue/blue.test.ts:184` (6) |
| `blue.test.ts:248` | rejects a missing amount on $intent.action | Ported: `TestParityBlue/blue.test.ts:248` (2) |
| `blue.test.ts:258` | rejects native Blue funding with an embedded ERC-2612 permit | Ported: `TestParityBlue/blue.test.ts:258` (2) |
| `blue.test.ts:294` | rejects unauthorized or duplicated delegation | Ported: `TestParityBlue/blue.test.ts:294` (2) |
| `blue.test.ts:313` | rejects Blue authorization with invalid %s | Ported: `TestParityBlue/blue.test.ts:313` (3) |
| `blue.test.ts:348` | requires a zero approval to be followed by a positive approval | Ported: `TestParityBlue/blue.test.ts:348` (5) |
| `blue.test.ts:387` | rejects unnecessary Blue authorization on a repay without collateral changes | Ported: `TestParityBlue/blue.test.ts:387` (1) |
| `blue.test.ts:399` | rejects an approval when Blue calldata does not pull tokens | Ported: `TestParityBlue/blue.test.ts:399` (1) |
| `blue.test.ts:411` | rejects native value when a Blue borrow does not pull collateral | Ported: `TestParityBlue/blue.test.ts:411` (2) |
| `blue.test.ts:436` | rejects zero exact amounts that match the unused calldata slot | Ported: `TestParityBlue/blue.test.ts:436` (2) |
| `blue.test.ts:450` | rejects an exact withdraw with a $rule | Ported: `TestParityBlue/blue.test.ts:450` (2) |
| `blue.test.ts:477` | distinguishes repay-all from an exact share repay | Ported: `TestParityBlue/blue.test.ts:477` (1) |
| `blue.test.ts:487` | rejects a larger maxRepayAssets on an exact-assets repay | Ported: `TestParityBlue/blue.test.ts:487` (2) |
| `blue.test.ts:509` | rounds down the referral fee when checking an exact-assets repay cap | Ported: `TestParityBlue/blue.test.ts:509` (3) |
| `blue.test.ts:560` | rejects malformed embedded Morpho authorization signatures | Ported: `TestParityBlue/blue.test.ts:560` (4) |
| `blue.test.ts:589` | rejects a standalone authorization before an embedded authorization | Ported: `TestParityBlue/blue.test.ts:589` (3) |
| `blue.test.ts:622` | rejects an altered refinance destination | Ported: `TestParityBlue/blue.test.ts:622` (1) |
| `blue.test.ts:629` | requires the liquidation buffer for $intent.action | Ported: `TestParityBlue/blue.test.ts:629` (3) |
| `blue.test.ts:692` | checks embedded funding permit kinds and ABI payloads | Ported: `TestParityBlue/blue.test.ts:692` (7) |
| `blue.test.ts:740` | accepts distinct idle and market sources, and rejects invalid reallocations | Ported: `TestParityBlue/blue.test.ts:740` (23) |
| `blue.test.ts:852` | checks both legs when a borrow or repay includes collateral | Ported: `TestParityBlue/blue.test.ts:852` (2) |
| `blue.test.ts:864` | rejects an unexpected $changed on a Blue collateral supply | Ported: `TestParityBlue/blue.test.ts:864` (5) |
| `blue.test.ts:919` | rejects unexpected $changed in a Blue borrow with no supply | Ported: `TestParityBlue/blue.test.ts:919` (2) |
| `blue.test.ts:948` | rejects unexpected $changed in a Blue repay with no withdrawal | Ported: `TestParityBlue/blue.test.ts:948` (2) |
| `blue.test.ts:985` | enforces the encoded penalty cap for $intent.action | Ported: `TestParityBlue/blue.test.ts:985` (9) |
| `blue.test.ts:1046` | rejects a zero-asset reallocation in $intent.action | Ported: `TestParityBlue/blue.test.ts:1046` (2) |
| `blue.test.ts:1103` | rejects encoded repayment %s for a Blue collateral-only withdrawal | Ported: `TestParityBlue/blue.test.ts:1103` (5) |
| `blue.test.ts:1145` | rejects a zero maximum in an all-mode Blue repay | Ported: `TestParityBlue/blue.test.ts:1145` (2) |
| `blue.test.ts:1170` | does not allow an all-withdrawal fee to pay another account | Ported: `TestParityBlue/blue.test.ts:1170` (1) |
| `blue.test.ts:1177` | does not allow a repay-only call to withdraw collateral | Ported: `TestParityBlue/blue.test.ts:1177` (1) |
| `blueRequestTerms.test.ts:25` | behavior: %s may end at expires_at, never later | Ported: `TestParityBlue/blueRequestTerms.test.ts:25` (32) |
| `blueRequestTerms.test.ts:36` | behavior: %s carries the requested origin tag | Ported: `TestParityBlue/blueRequestTerms.test.ts:36` (80) |
| `blueReviewedLimits.test.ts:189` | default: %s signs at most the limit | Ported: `TestParityBlue/blueReviewedLimits.test.ts:189` (12) |
| `blueReviewedLimits.test.ts:197` | error: %s refuses an unusable limit | Ported: `TestParityBlue/blueReviewedLimits.test.ts:197` (28) |
| `blueReviewedLimits.test.ts:205` | behavior: a zero limit accepts only a call that signs zero | Ported: `TestParityBlue/blueReviewedLimits.test.ts:205` (2) |
| `blueReviewedLimits.test.ts:225` | behavior: a limit above the LLTV cap does not loosen it | Ported: `TestParityBlue/blueReviewedLimits.test.ts:225` (1) |
| `blueReviewedLimits.test.ts:249` | default: %s moves at most the limit in total | Ported: `TestParityBlue/blueReviewedLimits.test.ts:249` (9) |
| `blueReviewedLimits.test.ts:257` | behavior: %s with a zero limit accepts no reallocation | Ported: `TestParityBlue/blueReviewedLimits.test.ts:257` (6) |
| `blueReviewedLimits.test.ts:265` | error: %s refuses an unusable limit | Ported: `TestParityBlue/blueReviewedLimits.test.ts:265` (21) |
| `blueReviewedLimits.test.ts:284` | default: %s bounds the unit the call encodes | Ported: `TestParityBlue/blueReviewedLimits.test.ts:284` (8) |
| `blueReviewedLimits.test.ts:293` | error: without %s, a floor in the other unit refuses the call | Ported: `TestParityBlue/blueReviewedLimits.test.ts:293` (2) |
| `blueReviewedLimits.test.ts:300` | error: %s refuses an unusable limit | Ported: `TestParityBlue/blueReviewedLimits.test.ts:300` (32) |
| `blueReviewedLimits.test.ts:322` | default: %s approves at most the limit | Ported: `TestParityBlue/blueReviewedLimits.test.ts:322` (30) |
| `blueReviewedLimits.test.ts:337` | error: %s refuses an unusable limit | Ported: `TestParityBlue/blueReviewedLimits.test.ts:337` (40) |
| `blueReviewedLimits.test.ts:346` | error: %s is refused on an action that cannot enforce it (%#) | Ported: `TestParityBlue/blueReviewedLimits.test.ts:346` (16) |
| `blueReviewedLimits.test.ts:372` | signature: an unusable Blue limit is refused before an authorization is returned | Mapped: `TestBlueReviewedLimitsBeforeAuthorization` |
| `blueSdk.test.ts:64` | requires the Base bundle for a Base Blue supply | Ported: `TestParityBlue/blueSdk.test.ts:64` (2) |
| `blueSdk.test.ts:86` | verifies an ERC-2612 permit encoded by the Blue supply builder | Ported: `TestParityBlue/blueSdk.test.ts:86` (1) |
| `blueSdk.test.ts:128` | verifies an SDK-built Blue withdraw in all mode and rejects $pair | Ported: `TestParityBlue/blueSdk.test.ts:128` (3) |
| `blueSdk.test.ts:157` | verifies an SDK-built Blue repay in all mode and rejects $pair | Ported: `TestParityBlue/blueSdk.test.ts:157` (4) |
| `blueSdk.test.ts:193` | rejects changing only the shares on an SDK-built exact-share repay | Ported: `TestParityBlue/blueSdk.test.ts:193` (2) |
| `blueSdk.test.ts:229` | verifies an SDK-built Blue withdraw with an idle reallocation and rejects a tampered one | Ported: `TestParityBlue/blueSdk.test.ts:229` (3) |
| `blueSdk.test.ts:361` | verifies SDK-built $intent.action and rejects modified parameters | Ported: `TestParityBlue/blueSdk.test.ts:361` (57) |
| `blueSdk.test.ts:402` | accepts a signed maxLtv up to the safe LTV over the execution buffer and rejects one above it | Ported: `TestParityBlue/blueSdk.test.ts:402` (4) |
| `calldataCorpus.test.ts:21` | every stored action has a request or is listed as having no rule | JS-only: It checks that the TypeScript tests cover every stored SDK action; the Go tests replay the cases they produce. |
| `calldataCorpus.test.ts:26` | accepts the stored calls of $name and rejects another target | Ported: `TestParityCorpus/calldataCorpus.test.ts:26` (118) |
| `calldataCorpus.test.ts:35` | refuses the stored calls of $name | Ported: `TestParityCorpus/calldataCorpus.test.ts:35` (6) |
| `calldataCorpus.test.ts:50` | accepts the stored typed data of $name and rejects another spender | Mapped: `TestCorpusSignatures` |
| `calldataCorpus.test.ts:83` | refuses the stored typed data of $name | Mapped: `TestCorpusSignatures` |
| `checks.test.ts:28` | rejects %s as an unsigned decimal amount | Mapped: `TestCheckNumericBounds` |
| `checks.test.ts:41` | rejects invalid referral bps %j with a zero encoded fee | Mapped: `TestCheckNumericBounds` |
| `checks.test.ts:64` | rejects ETH sent to a token approval | Mapped: `TestApprovalAndCanonicalEncoding` |
| `checks.test.ts:73` | rejects a token transfer in place of an approval | Mapped: `TestApprovalAndCanonicalEncoding` |
| `checks.test.ts:87` | rejects trailing bytes only in nested calldata | Mapped: `TestApprovalAndCanonicalEncoding` |
| `checks.test.ts:100` | rejects calldata with %s | Mapped: `TestApprovalAndCanonicalEncoding` |
| `checks.test.ts:113` | rejects an odd hex suffix even when the decoded arguments are unchanged | Mapped: `TestApprovalAndCanonicalEncoding` |
| `leverage.swapFee.test.ts:144` | default: accepts the SDK-built call with the fee the intent names | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:144` (4) |
| `leverage.swapFee.test.ts:148` | behavior: still accepts the SDK-built call without a fee | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:148` (4) |
| `leverage.swapFee.test.ts:152` | [INV-14] error: refuses a call paying a third party the intent does not name | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:152` (4) |
| `leverage.swapFee.test.ts:156` | error: CalldataFeeError when the intent names a fee the call does not pay | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:156` (4) |
| `leverage.swapFee.test.ts:160` | error: CalldataFeeError when the call pays another recipient than the intent's | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:160` (4) |
| `leverage.swapFee.test.ts:166` | error: CalldataFeeError when the call pays another rate than the intent's | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:166` (4) |
| `leverage.swapFee.test.ts:174` | error: CalldataFeeError when the intent's amount or token is not the fee the call pays | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:174` (12) |
| `leverage.swapFee.test.ts:197` | behavior: accepts the largest fee, 10% of the swap input | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:197` (1) |
| `leverage.swapFee.test.ts:210` | error: CalldataFeeError on a rate of %s parts per million | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:210` (5) |
| `leverage.swapFee.test.ts:219` | behavior: a `null` fee reads as no fee | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:219` (2) |
| `leverage.swapFee.test.ts:226` | error: CalldataFeeError on %s for the malformed fee %j | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:226` (9) |
| `leverage.swapFee.test.ts:242` | error: CalldataFeeError when the calldata pays more than 10%, whatever the intent names | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:242` (1) |
| `leverage.swapFee.test.ts:252` | error: CalldataFeeError on a fee paid to the zero address | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:252` (1) |
| `leverage.swapFee.test.ts:267` | error: CalldataFeeError on a fee paid to the leverage bundle, whose transfers read as refunds | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:267` (1) |
| `leverage.swapFee.test.ts:275` | [INV-14] error: refuses %s | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:275` (3) |
| `leverage.swapFee.test.ts:296` | error: CalldataFeeError on a second fee to the same recipient | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:296` (1) |
| `leverage.swapFee.test.ts:304` | error: CalldataFeeError when the fee is not right after a pull of the whole swap input | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:304` (2) |
| `leverage.swapFee.test.ts:317` | behavior: a refused fee keeps the morpho-sdk error as its cause | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:317` (1) |
| `leverage.swapFee.test.ts:334` | [INV-14] behavior: verifies a matching 0x fee (integrator fee: %s) | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:334` (10) |
| `leverage.swapFee.test.ts:363` | error: refuses a malformed intent field %s | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:363` (3) |
| `leverage.swapFee.test.ts:373` | [INV-14] verifies a Delever buy-token fee against the independently approved quote | Ported: `TestParityBlueLeverage/leverage.swapFee.test.ts:373` (7) |
| `leverage.test.ts:198` | accepts the Lever plan, which ends with the Lever, and rejects a lower borrow cap | Ported: `TestParityBlueLeverage/leverage.test.ts:198` (2) |
| `leverage.test.ts:217` | default: accepts the SDK-built Lever with its approvals and authorization | Ported: `TestParityBlueLeverage/leverage.test.ts:217` (1) |
| `leverage.test.ts:236` | error: CalldataAmountError on an approval of %s above the pull to a custom-registered bundle | Mapped: `TestBlueLeveragePrerequisites` (the TypeScript test mocks a shipped bundle as custom) |
| `leverage.test.ts:261` | behavior: accepts one approval covering both pulls | Ported: `TestParityBlueLeverage/leverage.test.ts:261` (1) |
| `leverage.test.ts:267` | error: CalldataAmountError on an approval of %s, one pull only | Ported: `TestParityBlueLeverage/leverage.test.ts:267` (2) |
| `leverage.test.ts:277` | behavior: the shipped bundle may receive an unlimited approval, as the SDK requests | Ported: `TestParityBlueLeverage/leverage.test.ts:277` (1) |
| `leverage.test.ts:288` | behavior: the Lever selector is 0xa4cb68e2 | Mapped: `TestBlueLeverageActions` |
| `leverage.test.ts:292` | requires exact pulls for the shipped bundle when Lever ends in a revoke | Ported: `TestParityBlueLeverage/leverage.test.ts:292` (2) |
| `leverage.test.ts:308` | behavior: accepts a Lever that wraps native ETH into the chain's wNative | Ported: `TestParityBlueLeverage/leverage.test.ts:308` (1) |
| `leverage.test.ts:318` | behavior: accepts a paid reallocation whose penalty the swap cap absorbs | Ported: `TestParityBlueLeverage/leverage.test.ts:318` (1) |
| `leverage.test.ts:327` | behavior: a Lever without a borrow takes no authorization | Ported: `TestParityBlueLeverage/leverage.test.ts:327` (2) |
| `leverage.test.ts:340` | error: CalldataAmountError when $field is tampered | Ported: `TestParityBlueLeverage/leverage.test.ts:340` (6) |
| `leverage.test.ts:353` | error: CalldataAmountError on a maxUint256 maxLtv | Ported: `TestParityBlueLeverage/leverage.test.ts:353` (1) |
| `leverage.test.ts:359` | behavior: accepts the SDK-built Lever's worst-fill maxLtv well below the cap | Ported: `TestParityBlueLeverage/leverage.test.ts:359` (1) |
| `leverage.test.ts:368` | behavior: accepts a maxLtv at the cap, getSafeLtv(LLTV) over (1 − ε_cap) rounded up, and refuses one above | Ported: `TestParityBlueLeverage/leverage.test.ts:368` (2) |
| `leverage.test.ts:378` | error: CalldataAmountError when the intent's $field is $value | Ported: `TestParityBlueLeverage/leverage.test.ts:378` (3) |
| `leverage.test.ts:391` | error: CalldataTargetError when the market is another one | Ported: `TestParityBlueLeverage/leverage.test.ts:391` (1) |
| `leverage.test.ts:397` | error: CalldataTargetError when the call is not to the registered bundle | Ported: `TestParityBlueLeverage/leverage.test.ts:397` (2) |
| `leverage.test.ts:406` | error: CalldataCallError when the call runs another entry point | Ported: `TestParityBlueLeverage/leverage.test.ts:406` (2) |
| `leverage.test.ts:424` | error: CalldataDecodeError when the calldata does not decode | Ported: `TestParityBlueLeverage/leverage.test.ts:424` (1) |
| `leverage.test.ts:430` | error: CalldataCallError on a reallocation without a borrow | Ported: `TestParityBlueLeverage/leverage.test.ts:430` (1) |
| `leverage.test.ts:441` | error: CalldataCallError on an idle allocation split across two entries to the same vault and adapter | Ported: `TestParityBlueLeverage/leverage.test.ts:441` (2) |
| `leverage.test.ts:454` | error: CalldataFeeError on a reallocation penalty above 1% | Ported: `TestParityBlueLeverage/leverage.test.ts:454` (1) |
| `leverage.test.ts:464` | error: CalldataAmountError when reallocations move more than the borrow | Ported: `TestParityBlueLeverage/leverage.test.ts:464` (1) |
| `leverage.test.ts:473` | error: CalldataAmountError when penaltyAssets is not the reallocations' penalty | Ported: `TestParityBlueLeverage/leverage.test.ts:473` (2) |
| `leverage.test.ts:486` | error: CalldataAmountError on native value without native funding | Ported: `TestParityBlueLeverage/leverage.test.ts:486` (2) |
| `leverage.test.ts:502` | error: CalldataAmountError when the native value exceeds the wNative pull | Ported: `TestParityBlueLeverage/leverage.test.ts:502` (1) |
| `leverage.test.ts:515` | behavior: native value may fund a wNative loan-token pull | Ported: `TestParityBlueLeverage/leverage.test.ts:515` (2) |
| `leverage.test.ts:560` | error: CalldataTargetError on a wrappedNative that is not the chain's wNative, or not zero without value | Ported: `TestParityBlueLeverage/leverage.test.ts:560` (2) |
| `leverage.test.ts:569` | error: CalldataCallError when more calls than a Lever needs are supplied | Ported: `TestParityBlueLeverage/leverage.test.ts:569` (1) |
| `leverage.test.ts:578` | error: refuses a swap with an $name | Ported: `TestParityBlueLeverage/leverage.test.ts:578` (9) |
| `leverage.test.ts:639` | behavior: refused swaps keep the morpho-sdk error as their cause | Ported: `TestParityBlueLeverage/leverage.test.ts:639` (1) |
| `leverage.test.ts:651` | error: CalldataTargetError when the chain has a bundle but no AllowanceHolder | Ported: `TestParityBlueLeverage/leverage.test.ts:651` (1) |
| `leverage.test.ts:672` | error: refuses a Lever with a $name | Ported: `TestParityBlueLeverage/leverage.test.ts:672` (12) |
| `leverage.test.ts:762` | error: CalldataCallError when Morpho is called with anything but setAuthorization | Ported: `TestParityBlueLeverage/leverage.test.ts:762` (1) |
| `leverage.test.ts:800` | accepts a Delever TransactionPlan with its authorization and rejects a changed cap | Ported: `TestParityBlueLeverage/leverage.test.ts:800` (5) |
| `leverage.test.ts:830` | default: accepts the SDK-built Delever with its authorization | Ported: `TestParityBlueLeverage/leverage.test.ts:830` (1) |
| `leverage.test.ts:838` | error: CalldataAmountError when $field is tampered | Ported: `TestParityBlueLeverage/leverage.test.ts:838` (4) |
| `leverage.test.ts:849` | error: CalldataAmountError on a maxUint256 maxLtv even when the intent requests it | Ported: `TestParityBlueLeverage/leverage.test.ts:849` (1) |
| `leverage.test.ts:857` | behavior: accepts an SDK-built Delever of a position past the LLTV, whose signed maxLtv is 1 wei below the LLTV | Ported: `TestParityBlueLeverage/leverage.test.ts:857` (1) |
| `leverage.test.ts:871` | error: CalldataAmountError on a maxLtv $name even when the intent requests it | Ported: `TestParityBlueLeverage/leverage.test.ts:871` (3) |
| `leverage.test.ts:886` | behavior: accepts a maxLtv 1 wei below the LLTV, the highest value a Delever may sign | Ported: `TestParityBlueLeverage/leverage.test.ts:886` (1) |
| `leverage.test.ts:895` | error: CalldataAmountError when the intent's %s is zero | Ported: `TestParityBlueLeverage/leverage.test.ts:895` (2) |
| `leverage.test.ts:904` | error: CalldataAmountError on native value | Ported: `TestParityBlueLeverage/leverage.test.ts:904` (1) |
| `leverage.test.ts:910` | error: CalldataCallError on an approval, since a Delever pulls nothing | Ported: `TestParityBlueLeverage/leverage.test.ts:910` (1) |
| `leverage.test.ts:916` | error: CalldataAmountError when the Settler floor is below minRepayAssets | Ported: `TestParityBlueLeverage/leverage.test.ts:916` (1) |
| `leverage.test.ts:949` | default: accepts the SDK-built exact-output Delever with its authorization | Ported: `TestParityBlueLeverage/leverage.test.ts:949` (1) |
| `leverage.test.ts:967` | error: CalldataAmountError when the intent's $field differs from the signed bound | Ported: `TestParityBlueLeverage/leverage.test.ts:967` (3) |
| `leverage.test.ts:980` | error: CalldataAmountError when the signed $field is tampered | Ported: `TestParityBlueLeverage/leverage.test.ts:980` (2) |
| `leverage.test.ts:992` | error: CalldataAmountError when the signed maxCollateralToSell exceeds the encoded AllowanceHolder pull | Ported: `TestParityBlueLeverage/leverage.test.ts:992` (1) |
| `leverage.test.ts:1000` | error: CalldataAmountError when the encoded AllowanceHolder pull exceeds the signed maxCollateralToSell | Ported: `TestParityBlueLeverage/leverage.test.ts:1000` (1) |
| `leverage.test.ts:1010` | error: CalldataAmountError when the Settler buys less than the signed minRepayAssets | Ported: `TestParityBlueLeverage/leverage.test.ts:1010` (1) |
| `leverage.test.ts:1022` | accepts a Close TransactionPlan with its authorization and rejects a changed cap | Ported: `TestParityBlueLeverage/leverage.test.ts:1022` (2) |
| `leverage.test.ts:1039` | default: accepts the SDK-built Close with its authorization | Ported: `TestParityBlueLeverage/leverage.test.ts:1039` (1) |
| `leverage.test.ts:1043` | error: CalldataAmountError when $field is tampered | Ported: `TestParityBlueLeverage/leverage.test.ts:1043` (3) |
| `leverage.test.ts:1053` | error: [LeverageCloseWithoutDebtError] CalldataAmountError on a Close without debt, whose floor is zero | Ported: `TestParityBlueLeverage/leverage.test.ts:1053` (1) |
| `leverage.test.ts:1068` | error: CalldataAmountError on a zero collateral cap | Ported: `TestParityBlueLeverage/leverage.test.ts:1068` (1) |
| `leverage.test.ts:1074` | error: CalldataTargetError when the swap sells the loan token | Ported: `TestParityBlueLeverage/leverage.test.ts:1074` (1) |
| `leverage.test.ts:1086` | error: CalldataAmountError on native value | Ported: `TestParityBlueLeverage/leverage.test.ts:1086` (1) |
| `leverageRecordedRoutes.test.ts:367` | default: accepts an SDK-built Lever over the recorded WETH to wstETH route | Ported: `TestParityBlueLeverage/leverageRecordedRoutes.test.ts:367` (1) |
| `leverageRecordedRoutes.test.ts:371` | behavior: accepts the same Lever funding its WETH pull with native ETH | Ported: `TestParityBlueLeverage/leverageRecordedRoutes.test.ts:371` (1) |
| `leverageRecordedRoutes.test.ts:385` | default: accepts an SDK-built Delever over the recorded WETH to USDC route | Ported: `TestParityBlueLeverage/leverageRecordedRoutes.test.ts:385` (1) |
| `leverageRecordedRoutes.test.ts:389` | default: accepts an SDK-built exact-output Delever over the recorded exact-output WETH to USDC route | Ported: `TestParityBlueLeverage/leverageRecordedRoutes.test.ts:389` (1) |
| `leverageRecordedRoutes.test.ts:393` | default: accepts an SDK-built Close over the recorded exact-output WETH to USDC route | Ported: `TestParityBlueLeverage/leverageRecordedRoutes.test.ts:393` (1) |
| `leverageRecordedRoutes.test.ts:397` | error: refuses a $name whose route pulls another amount than it signs | Ported: `TestParityBlueLeverage/leverageRecordedRoutes.test.ts:397` (4) |
| `leverageRequest.test.ts:116` | default: accepts an SDK-built $name at its limits | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:116` (5) |
| `leverageRequest.test.ts:120` | behavior: accepts a call when %s | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:120` (2) |
| `leverageRequest.test.ts:138` | error: CalldataAmountError when a %s | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:138` (13) |
| `leverageRequest.test.ts:224` | error: CalldataAmountError when %s is passed or unusable | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:224` (30) |
| `leverageRequest.test.ts:243` | error: refuses a deadline after the limit and an unusable limit | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:243` (4) |
| `leverageRequest.test.ts:256` | error: refuses a null limits object | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:256` (1) |
| `leverageRequest.test.ts:264` | error: refuses a $name on another market or entry point | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:264` (10) |
| `leverageRequest.test.ts:276` | error: refuses an unlimited Lever LTV, an uncounted penalty and an unrequested native value | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:276` (3) |
| `leverageRequest.test.ts:288` | error: refuses a swap sent elsewhere or selling another amount | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:288` (5) |
| `leverageRequest.test.ts:316` | behavior: $intent.action pays exactly the requested fee | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:316` (18) |
| `leverageRequest.test.ts:338` | error: CalldataFeeError on a rate outside 1 to 1,000 basis points or a bad recipient | Ported: `TestParityBlueLeverage/leverageRequest.test.ts:338` (4) |
| `leverageRequest.test.ts:398` | behavior: accepts a reported fee within the cap that the swap pays | Mapped: `TestLeverageRequestZeroExFee` |
| `leverageRequest.test.ts:410` | error: refuses a fee above the cap, unreported, understated or unpaid | Mapped: `TestLeverageRequestZeroExFee` |
| `leverageRequest.test.ts:433` | error: refuses a signature request: the leverage bundle takes none | Mapped: `TestLeverageRequestRefusesSignatures` |
| `leverageRequest.test.ts:474` | error: refuses a malformed fee report | Mapped: `TestLeverageRequestMalformedFeeReport` |
| `leverageRequest.test.ts:492` | behavior: a recorded buy-token fee of 15 basis points fits a cap of 15 | Mapped: `TestLeverageRequestBuyTokenFee` |
| `leverageRequest.test.ts:541` | behavior: a buy-token fee on a Delever is measured on the quoted buy amount | Mapped: `TestLeverageRequestBuyTokenFee` |
| `leverageRequestLimits.test.ts:43` | behavior: max_ltv caps what a Lever %s may sign | Ported: `TestParityBlueLeverage/leverageRequestLimits.test.ts:43` (16) |
| `leverageRequestLimits.test.ts:64` | error: a Close request refuses max_ltv under its limits | Ported: `TestParityBlueLeverage/leverageRequestLimits.test.ts:64` (3) |
| `leverageRequestTerms.test.ts:9` | behavior: a Close carries the requested origin tag | Ported: `TestParityBlueLeverage/leverageRequestTerms.test.ts:9` (4) |
| `limitApplicability.test.ts:34` | the stored requests cover leverage and Midnight | JS-only: It checks which stored actions the next test uses; the Go tests replay the cases that test produces. |
| `limitApplicability.test.ts:40` | error: $intent.action refuses every limit it cannot enforce | Ported: `TestParityCorpus/limitApplicability.test.ts:40` (390) |
| `midnight.sellerReceiver.test.ts:11` | %s | Mapped: `TestMidnightFillSellerReceiver` |
| `midnight.test.ts:36` | rejects all mode and unknown units on collateral supplies | Ported: `TestParityMidnight/midnight.test.ts:36` (2) |
| `midnight.test.ts:51` | verifies %s and rejects another market | Mapped: `TestMidnightMarketVectors` |
| `midnight.test.ts:61` | rejects a $intent.action deadline less than two hours before maturity | Ported: `TestParityMidnight/midnight.test.ts:61` (4) |
| `midnight.test.ts:102` | rejects different amounts and fees | Ported: `TestParityMidnight/midnight.test.ts:102` (2) |
| `midnight.test.ts:110` | rejects $fixture.intent.action with the wrong repay type | Ported: `TestParityMidnight/midnight.test.ts:110` (4) |
| `midnight.test.ts:134` | rejects a full direct repay with asset cap %s | Ported: `TestParityMidnight/midnight.test.ts:134` (3) |
| `midnight.test.ts:163` | rejects a Midnight fee above the requested rate but within max_fee_bps | Ported: `TestParityMidnight/midnight.test.ts:163` (2) |
| `midnight.test.ts:171` | accepts no guard on $intent.action | Ported: `TestParityMidnight/midnight.test.ts:171` (3) |
| `midnight.test.ts:180` | checks approval tokens and authorization spender, owner, uniqueness and route | Ported: `TestParityMidnight/midnight.test.ts:180` (6) |
| `midnight.test.ts:221` | rejects a registered spender that is not the Midnight call target | Ported: `TestParityMidnight/midnight.test.ts:221` (2) |
| `midnight.test.ts:240` | requires an approval to cover the encoded pull on $intent.action | Ported: `TestParityMidnight/midnight.test.ts:240` (4) |
| `midnight.test.ts:262` | requires a zero approval to be immediately followed by a positive approval | Ported: `TestParityMidnight/midnight.test.ts:262` (4) |
| `midnight.test.ts:296` | rejects a Midnight prerequisite with %s authorization | Ported: `TestParityMidnight/midnight.test.ts:296` (2) |
| `midnight.test.ts:329` | checks the side, units, maker, and receiver of a borrow | Ported: `TestParityMidnight/midnight.test.ts:329` (4) |
| `midnight.test.ts:367` | rejects a Midnight borrow with $change | Ported: `TestParityMidnight/midnight.test.ts:367` (4) |
| `midnight.test.ts:412` | rejects a Midnight borrow with $change | Ported: `TestParityMidnight/midnight.test.ts:412` (2) |
| `midnight.test.ts:451` | rejects a Midnight lend with $change | Ported: `TestParityMidnight/midnight.test.ts:451` (2) |
| `midnight.test.ts:485` | rejects a direct repay with tampered flags, fills or collateral receiver | Ported: `TestParityMidnight/midnight.test.ts:485` (7) |
| `midnight.test.ts:542` | rejects a zero collateral receiver on a %s repay with a withdrawal | Ported: `TestParityMidnight/midnight.test.ts:542` (4) |
| `midnight.test.ts:592` | rejects loan-token approval when direct repay only withdraws collateral | Ported: `TestParityMidnight/midnight.test.ts:592` (3) |
| `midnight.test.ts:638` | checks zero and whole-balance collateral withdrawals on $intent.action ($intent.amount.unit) | Ported: `TestParityMidnight/midnight.test.ts:638` (20) |
| `midnight.test.ts:718` | accepts a zero collateral receiver on repay-only $intent.action | Ported: `TestParityMidnight/midnight.test.ts:718` (2) |
| `midnight.test.ts:753` | rejects a zero exact buy target | Ported: `TestParityMidnight/midnight.test.ts:753` (1) |
| `midnight.test.ts:775` | rejects a finite units target for a full direct repay | Ported: `TestParityMidnight/midnight.test.ts:775` (2) |
| `midnight.test.ts:799` | rejects an assets selector for a full direct repay even with a maximum target | Ported: `TestParityMidnight/midnight.test.ts:799` (1) |
| `midnight.test.ts:820` | rejects a market repay with a maximum target in $unit mode | Ported: `TestParityMidnight/midnight.test.ts:820` (2) |
| `midnight.test.ts:852` | rejects an all-mode Midnight withdrawal via a units-target sell bundle | Ported: `TestParityMidnight/midnight.test.ts:852` (1) |
| `midnight.test.ts:875` | rejects a decoded Midnight offer-publication selector as a market action | Ported: `TestParityMidnight/midnight.test.ts:875` (1) |
| `midnight.test.ts:921` | rejects a selector for $wrong.intent.action when verifying $requested.intent.action | Ported: `TestParityMidnight/midnight.test.ts:921` (3) |
| `midnight.test.ts:951` | rejects zero exact core withdrawal and collateral amounts | Ported: `TestParityMidnight/midnight.test.ts:951` (2) |
| `midnight.test.ts:993` | checks native value against the pull and verifies wrapped native token | Ported: `TestParityMidnight/midnight.test.ts:993` (5) |
| `midnight.test.ts:1090` | rejects rate guards that cannot be verified from calldata | Ported: `TestParityMidnight/midnight.test.ts:1090` (2) |
| `midnight.test.ts:1101` | rejects wrong-side and unknown guards on %o | Ported: `TestParityMidnight/midnight.test.ts:1101` (8) |
| `midnight.test.ts:1118` | rejects a missing amount on $intent.action | Ported: `TestParityMidnight/midnight.test.ts:1118` (3) |
| `midnight.test.ts:1132` | rejects malformed collateral withdrawal requests with typed errors | Ported: `TestParityMidnight/midnight.test.ts:1132` (3) |
| `midnight.test.ts:1156` | rejects collateral withdrawals on a lend that carries a leftover list | Ported: `TestParityMidnight/midnight.test.ts:1156` (1) |
| `midnight.test.ts:1199` | rejects a fee on $intent.action that carries a leftover referral fee | Ported: `TestParityMidnight/midnight.test.ts:1199` (2) |
| `midnight.test.ts:1241` | rejects null collateral lists instead of treating them as omitted | Ported: `TestParityMidnight/midnight.test.ts:1241` (2) |
| `midnight.test.ts:1260` | rejects non-asset and non-unit amounts on direct withdraw | Ported: `TestParityMidnight/midnight.test.ts:1260` (1) |
| `midnight.test.ts:1269` | checks explicit guards against the primary target for $intent.action | Ported: `TestParityMidnight/midnight.test.ts:1269` (6) |
| `midnight.test.ts:1295` | rejects a lend whose pull exceeds the request's maximum assets | Ported: `TestParityMidnight/midnight.test.ts:1295` (1) |
| `midnight.test.ts:1315` | rejects a units-target borrow that weakens a caller-specified minimum receipt | Ported: `TestParityMidnight/midnight.test.ts:1315` (2) |
| `midnight.test.ts:1347` | requires the owner and receiver even for all withdrawals | Ported: `TestParityMidnight/midnight.test.ts:1347` (3) |
| `midnight.test.ts:1373` | rejects zero encoded units for all-mode $intent.action | Ported: `TestParityMidnight/midnight.test.ts:1373` (4) |
| `midnight.test.ts:1398` | rejects a zero all-mode leg in a core collateral withdrawal | Ported: `TestParityMidnight/midnight.test.ts:1398` (2) |
| `midnight.test.ts:1439` | rejects a reordered collateral list when checking the market hash | Ported: `TestParityMidnight/midnight.test.ts:1439` (1) |
| `midnight.test.ts:1462` | decodes all multicall legs and rejects a malformed leg | Ported: `TestParityMidnight/midnight.test.ts:1462` (2) |
| `midnight.test.ts:1476` | rejects a core collateral withdrawal with invalid $change | Ported: `TestParityMidnight/midnight.test.ts:1476` (4) |
| `midnight.test.ts:1646` | verifies native and auto-funded bundle supply with optional prerequisites | Ported: `TestParityMidnight/midnight.test.ts:1646` (2) |
| `midnight.test.ts:1695` | still accepts direct core supplyCollateral when funding and expires_at are set | Ported: `TestParityMidnight/midnight.test.ts:1695` (4) |
| `midnight.test.ts:1711` | rejects non-empty $label in midnightBundlesV2CancelAndMake | Ported: `TestParityMidnight/midnight.test.ts:1711` (17) |
| `midnight.test.ts:1762` | rejects zero deadline, zero value, budget overrun, non-wNative collateral, and unauthorized funding | Ported: `TestParityMidnight/midnight.test.ts:1762` (11) |
| `midnight.test.ts:1838` | rejects tampered prerequisites on native supply_collateral | Ported: `TestParityMidnight/midnight.test.ts:1838` (4) |
| `midnight.test.ts:1899` | rejects native value when the intent has no funding | Ported: `TestParityMidnight/midnight.test.ts:1899` (1) |
| `midnight.test.ts:1907` | rejects a MidnightBundlesV2 function outside the take rules | Ported: `TestParityMidnight/midnight.test.ts:1907` (1) |
| `midnightAdapter.test.ts:105` | accepts the requested sell %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:105` (10) |
| `midnightAdapter.test.ts:129` | rejects a price floor the builder never encodes %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:129` (3) |
| `midnightAdapter.test.ts:138` | rejects an offer priced below the encoded floor %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:138` (3) |
| `midnightAdapter.test.ts:147` | rejects a shortfall beyond max_unfilled or as large as the target %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:147` (6) |
| `midnightAdapter.test.ts:162` | rejects an unexpected call sequence %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:162` (4) |
| `midnightAdapter.test.ts:170` | rejects the wrong bundle | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:170` (1) |
| `midnightAdapter.test.ts:175` | requires the intended vault even if the bundle withdraws only repaid credit | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:175` (1) |
| `midnightAdapter.test.ts:182` | checks the call sequence before the missing vault | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:182` (1) |
| `midnightAdapter.test.ts:187` | fails closed without a registered bundle on chain %i | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:187` (2) |
| `midnightAdapter.test.ts:192` | rejects native value | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:192` (1) |
| `midnightAdapter.test.ts:197` | rejects malformed or noncanonical data %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:197` (4) |
| `midnightAdapter.test.ts:205` | rejects an unexpected selector %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:205` (2) |
| `midnightAdapter.test.ts:216` | rejects an unexpected or invalid adapter %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:216` (3) |
| `midnightAdapter.test.ts:225` | rejects an altered market %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:225` (5) |
| `midnightAdapter.test.ts:241` | rejects a loan token that differs from the trusted asset | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:241` (1) |
| `midnightAdapter.test.ts:246` | rejects the wrong target amount or unit %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:246` (7) |
| `midnightAdapter.test.ts:266` | rejects a weaker price limit %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:266` (2) |
| `midnightAdapter.test.ts:274` | rejects an unsupported or missing guard %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:274` (9) |
| `midnightAdapter.test.ts:296` | rejects disallowed offer fills %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:296` (5) |
| `midnightAdapter.test.ts:308` | accepts a lend-side offer with no seller receiver, which it never pays | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:308` (1) |
| `midnightAdapter.test.ts:313` | rejects a fill on another market | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:313` (1) |
| `midnightAdapter.test.ts:319` | rejects an incorrect or malformed group %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:319` (3) |
| `midnightAdapter.test.ts:324` | rejects a maker different from the requested maker | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:324` (1) |
| `midnightAdapter.test.ts:329` | requires all fills to use one maker when the request omits it | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:329` (1) |
| `midnightAdapter.test.ts:335` | rejects a reduce-only offer | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:335` (1) |
| `midnightAdapter.test.ts:341` | rejects the deadline %s | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:341` (2) |
| `midnightAdapter.test.ts:457` | accepts a maxContinuousFee within max_continuous_fee %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:457` (3) |
| `midnightAdapter.test.ts:467` | rejects a maxContinuousFee above max_continuous_fee or a malformed ceiling %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:467` (5) |
| `midnightAdapter.test.ts:483` | requires max_continuous_fee | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:483` (1) |
| `midnightAdapter.test.ts:490` | rejects a price cap the builder never encodes %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:490` (3) |
| `midnightAdapter.test.ts:499` | rejects a shortfall beyond max_unfilled or as large as the target %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:499` (3) |
| `midnightAdapter.test.ts:514` | rejects a buy without offers, which carries no funding source to check | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:514` (1) |
| `midnightAdapter.test.ts:519` | rejects %i taker callbacks for two offers | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:519` (3) |
| `midnightAdapter.test.ts:528` | checks the funding source of every offer | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:528` (2) |
| `midnightAdapter.test.ts:538` | accepts the requested funding %o | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:538` (5) |
| `midnightAdapter.test.ts:545` | accepts the requested buy %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:545` (4) |
| `midnightAdapter.test.ts:560` | rejects a sell entrypoint for a buy and a buy entrypoint for a sell | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:560` (2) |
| `midnightAdapter.test.ts:565` | rejects native value and the wrong bundle | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:565` (2) |
| `midnightAdapter.test.ts:574` | rejects the wrong target amount or unit %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:574` (3) |
| `midnightAdapter.test.ts:585` | rejects a weaker price limit %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:585` (2) |
| `midnightAdapter.test.ts:594` | rejects an unsupported guard %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:594` (6) |
| `midnightAdapter.test.ts:609` | rejects disallowed offer fills %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:609` (5) |
| `midnightAdapter.test.ts:625` | rejects the deadline %s | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:625` (2) |
| `midnightAdapter.test.ts:631` | rejects another funding adapter %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:631` (11) |
| `midnightAdapter.test.ts:669` | rejects malformed funding data %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:669` (4) |
| `midnightAdapter.test.ts:690` | rejects a malformed taker callback %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:690` (4) |
| `midnightAdapter.test.ts:702` | error: CalldataUnsupportedError for a nonzero boundContract | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:702` (1) |
| `midnightAdapter.test.ts:710` | rejects another funding market %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:710` (3) |
| `midnightAdapter.test.ts:740` | rejects midnight_market funding from the order's own market | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:740` (1) |
| `midnightAdapter.test.ts:762` | rejects a funding market of another loan token %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:762` (2) |
| `midnightAdapter.test.ts:793` | rejects a missing or unknown funding type %# | Ported: `TestParityMidnightAdapter/midnightAdapter.test.ts:793` (2) |
| `midnightAdapterSdk.test.ts:56` | verifies a $order.amount.unit sell and rejects a substituted adapter | Ported: `TestParityMidnightAdapter/midnightAdapterSdk.test.ts:56` (6) |
| `midnightAdapterSdk.test.ts:93` | accepts the SDK's analytics metadata after the call | Ported: `TestParityMidnightAdapter/midnightAdapterSdk.test.ts:93` (1) |
| `midnightAdapterSdk.test.ts:109` | verifies the SDK call and rejects an altered target or a weaker bound | Ported: `TestParityMidnightAdapter/midnightAdapterSdk.test.ts:109` (800) |
| `midnightAdapterSdk.test.ts:234` | verifies the SDK call and rejects a weaker bound or another funding source | Ported: `TestParityMidnightAdapter/midnightAdapterSdk.test.ts:234` (800) |
| `midnightAdapterSdk.test.ts:319` | verifies a buy funded by %o and rejects another funding source | Ported: `TestParityMidnightAdapter/midnightAdapterSdk.test.ts:319` (10) |
| `midnightFeeLimit.test.ts:58` | default: %s accepts a fee up to the limit | Ported: `TestParityCorpus/midnightFeeLimit.test.ts:58` (9) |
| `midnightFeeLimit.test.ts:64` | error: %s refuses a higher fee or an unusable limit | Ported: `TestParityCorpus/midnightFeeLimit.test.ts:64` (21) |
| `midnightMakers.test.ts:337` | default: accepts the Actions API %s fixture | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:337` (6) |
| `midnightMakers.test.ts:347` | behavior: accepts an SDK-built $action $type publication | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:347` (8) |
| `midnightMakers.test.ts:356` | behavior: accepts collateral supplied with native funding on make_borrow | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:356` (1) |
| `midnightMakers.test.ts:365` | behavior: verifies a variable-rate funded make_lend | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:365` (2) |
| `midnightMakers.test.ts:372` | error: variable-rate make_lend with $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:372` (3) |
| `midnightMakers.test.ts:401` | behavior: variable-rate make_lend offers carry an unbounded asset cap | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:401` (1) |
| `midnightMakers.test.ts:412` | behavior: verifies %s offers with an arbitrary salt and matching callback | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:412` (2) |
| `midnightMakers.test.ts:424` | error: rejects a variable-rate make_lend with $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:424` (2) |
| `midnightMakers.test.ts:434` | error: rejects variable-rate offers capped at the funded amount | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:434` (1) |
| `midnightMakers.test.ts:442` | error: rejects variable-rate offers without the derived callback | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:442` (1) |
| `midnightMakers.test.ts:450` | error: rejects Blue parking without a variable-rate funding source | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:450` (1) |
| `midnightMakers.test.ts:458` | error: rejects a wallet approval to Midnight on a variable-rate make_lend | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:458` (1) |
| `midnightMakers.test.ts:473` | error: rejects an offer with $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:473` (10) |
| `midnightMakers.test.ts:536` | error: rejects a sell offer paying another receiver | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:536` (1) |
| `midnightMakers.test.ts:544` | error: rejects a rate leaf committing another rate | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:544` (1) |
| `midnightMakers.test.ts:559` | error: rejects a restricted taker | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:559` (1) |
| `midnightMakers.test.ts:567` | error: rejects a hidden extra offer before decoding it | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:567` (1) |
| `midnightMakers.test.ts:578` | error: rejects a payload with fewer offers than entries | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:578` (1) |
| `midnightMakers.test.ts:594` | error: CalldataUnsupportedError for an unknown funding source | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:594` (1) |
| `midnightMakers.test.ts:612` | error: rejects a root that does not commit to the payload | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:612` (1) |
| `midnightMakers.test.ts:622` | error: CalldataDecodeError on $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:622` (3) |
| `midnightMakers.test.ts:640` | error: rejects a publication with $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:640` (6) |
| `midnightMakers.test.ts:682` | error: rejects a publication sent to Midnight directly | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:682` (1) |
| `midnightMakers.test.ts:690` | error: rejects a mismatched amount unit | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:690` (1) |
| `midnightMakers.test.ts:703` | error: rejects a loan-token approval $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:703` (3) |
| `midnightMakers.test.ts:738` | error: rejects a loan-token approval on make_borrow | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:738` (1) |
| `midnightMakers.test.ts:754` | error: rejects collateral on a request without collateral_supplies | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:754` (1) |
| `midnightMakers.test.ts:765` | error: rejects native value above the collateral amount | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:765` (1) |
| `midnightMakers.test.ts:780` | error: rejects a rate request entry without rate_wad | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:780` (1) |
| `midnightMakers.test.ts:801` | error: CalldataDecodeError on a payload that inflates past the size cap | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:801` (1) |
| `midnightMakers.test.ts:823` | error: rejects a non-object offer entry | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:823` (1) |
| `midnightMakers.test.ts:843` | error: rejects an unsorted collateral tuple on make_borrow | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:843` (2) |
| `midnightMakers.test.ts:869` | behavior: every MidnightBundlesV2 chain can derive the BlueBuyCallback | Mapped: `TestMidnightBundleCallbackDeployments` |
| `midnightMakers.test.ts:881` | behavior: accepts a rate entry without a tick | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:881` (1) |
| `midnightMakers.test.ts:897` | error: rejects an unknown offers type | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:897` (1) |
| `midnightMakers.test.ts:912` | error: rejects a proof sibling that does not match the activated root | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:912` (1) |
| `midnightMakers.test.ts:939` | error: rejects a variable-rate make_lend that parks $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:939` (2) |
| `midnightMakers.test.ts:958` | error: rejects payload items whose ratifier data cannot rebuild the tree | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:958` (1) |
| `midnightMakers.test.ts:977` | error: rejects a collateral market whose id cannot be computed | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:977` (1) |
| `midnightMakers.test.ts:999` | error: rejects a collateral market on $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:999` (3) |
| `midnightMakers.test.ts:1019` | error: rejects native value without wrapped-native collateral | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1019` (2) |
| `midnightMakers.test.ts:1041` | error: rejects a Blue market whose loan token differs from the offers' | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1041` (1) |
| `midnightMakers.test.ts:1075` | default | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1075` (1) |
| `midnightMakers.test.ts:1080` | error: rejects $mutation | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1080` (3) |
| `midnightMakers.test.ts:1104` | error: rejects native value on a non-wrapped-native loan token | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1104` (1) |
| `midnightMakers.test.ts:1116` | error: rejects native value above the funding budget | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1116` (1) |
| `midnightMakers.test.ts:1130` | error: rejects another MidnightBundlesV2 function | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1130` (1) |
| `midnightMakers.test.ts:1150` | error: rejects a price entry without a tick | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1150` (1) |
| `midnightMakers.test.ts:1171` | error: rejects grouped offers that mix loan tokens | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1171` (1) |
| `midnightMakers.test.ts:1204` | error: rejects a sparse offer entry list | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1204` (1) |
| `midnightMakers.test.ts:1221` | error: rejects a native-funded variable-rate approval that covers only the ERC-20 part | Ported: `TestParityMidnightMakers/midnightMakers.test.ts:1221` (1) |
| `midnightOffers.test.ts:71` | verifies %s | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:71` (6) |
| `midnightOffers.test.ts:75` | checks the group, market, amount and optional maker against the request | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:75` (6) |
| `midnightOffers.test.ts:95` | rejects lowering the encoded min_assets floor on a borrow take | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:95` (2) |
| `midnightOffers.test.ts:120` | rejects raising the encoded max_assets cap on a lend take | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:120` (2) |
| `midnightOffers.test.ts:151` | checks the group inside every fill | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:151` (1) |
| `midnightOffers.test.ts:175` | rejects $mutation in the same group with maker omitted | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:175` (2) |
| `midnightOffers.test.ts:218` | rejects a take with a rate guard that cannot be verified locally | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:218` (1) |
| `midnightOffers.test.ts:225` | rejects wrong-side and unknown guards on $0.intent.action | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:225` (6) |
| `midnightOffers.test.ts:244` | checks the cancel group, owner, amount and nested calldata | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:244` (5) |
| `midnightOffers.test.ts:280` | rejects invalid cancellation groups ($group) | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:280` (6) |
| `midnightOffers.test.ts:317` | rejects an empty batch of cancellations | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:317` (1) |
| `midnightOffers.test.ts:336` | rejects a non-cancellation call on the Midnight contract | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:336` (1) |
| `midnightOffers.test.ts:356` | checks a funding withdrawal against the backend's direct Blue withdrawal shape | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:356` (8) |
| `midnightOffers.test.ts:380` | rejects a different Blue selector for withdrawing funding | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:380` (1) |
| `midnightOffers.test.ts:396` | rejects invalid funding address %s | Ported: `TestParityMidnightOffers/midnightOffers.test.ts:396` (2) |
| `midnightOffersSdk.test.ts:57` | rejects a group value that cannot be converted to a regex input | Ported: `TestParityMidnightOffers/midnightOffersSdk.test.ts:57` (1) |
| `midnightOffersSdk.test.ts:76` | rejects a single take fill with a different $field | Ported: `TestParityMidnightOffers/midnightOffersSdk.test.ts:76` (4) |
| `midnightOffersSdk.test.ts:120` | rejects the collateral take action without collateral supplies | Ported: `TestParityMidnightOffers/midnightOffersSdk.test.ts:120` (2) |
| `midnightOffersSdk.test.ts:142` | verifies a paid $intent.action and rejects a changed fee or recipient | Ported: `TestParityMidnightOffers/midnightOffersSdk.test.ts:142` (6) |
| `midnightOffersSdk.test.ts:282` | verifies SDK-built $intent.action and rejects modified parameters | Ported: `TestParityMidnightOffers/midnightOffersSdk.test.ts:282` (44) |
| `midnightRolling.test.ts:217` | default: verifies a lone setConfig | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:217` (2) |
| `midnightRolling.test.ts:223` | error: CalldataChainError on a chain without BlueFallbackRolling | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:223` (2) |
| `midnightRolling.test.ts:229` | error: CalldataCallError on no call | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:229` (2) |
| `midnightRolling.test.ts:235` | error: rejects a second setConfig | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:235` (2) |
| `midnightRolling.test.ts:245` | error: CalldataTargetError on another target | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:245` (2) |
| `midnightRolling.test.ts:251` | error: CalldataDecodeError on an unknown selector | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:251` (2) |
| `midnightRolling.test.ts:257` | error: CalldataCallError on another BlueFallbackRolling function | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:257` (2) |
| `midnightRolling.test.ts:263` | error: CalldataAmountError on native value | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:263` (2) |
| `midnightRolling.test.ts:269` | error: CalldataRecipientError on another user | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:269` (2) |
| `midnightRolling.test.ts:275` | error: CalldataTargetError on another Midnight market | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:275` (2) |
| `midnightRolling.test.ts:281` | error: CalldataTargetError on another Blue market | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:281` (2) |
| `midnightRolling.test.ts:289` | error: CalldataCallError on the opposite enabled flag | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:289` (2) |
| `midnightRolling.test.ts:295` | error: CalldataAmountError when setConfig differs from the trusted %s | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:295` (10) |
| `midnightRolling.test.ts:304` | error: CalldataAmountError on a %s setConfig would revert on | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:304` (6) |
| `midnightRolling.test.ts:314` | error: CalldataAmountError on a missing or malformed trusted config | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:314` (4) |
| `midnightRolling.test.ts:328` | behavior: accepts any configuration setConfig accepts | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:328` (1) |
| `midnightRolling.test.ts:337` | error: CalldataCallError on a non-boolean enabled | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:337` (1) |
| `midnightRolling.test.ts:350` | default: verifies %s before an enabling setConfig | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:350` (3) |
| `midnightRolling.test.ts:367` | error: CalldataCallError on %s before a disabling setConfig | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:367` (2) |
| `midnightRolling.test.ts:379` | error: CalldataCallError on more than two prerequisites | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:379` (1) |
| `midnightRolling.test.ts:390` | error: CalldataCallError on %s | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:390` (5) |
| `midnightRolling.test.ts:405` | error: CalldataCallError on another Midnight function | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:405` (1) |
| `midnightRolling.test.ts:415` | error: CalldataTargetError on a %s authorization of another operator | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:415` (2) |
| `midnightRolling.test.ts:430` | error: CalldataRecipientError on a Midnight authorization for another owner | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:430` (1) |
| `midnightRolling.test.ts:438` | error: CalldataTargetError on an unknown prerequisite target | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:438` (1) |
| `midnightRolling.test.ts:444` | error: CalldataAmountError on native value in the %s authorization | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:444` (2) |
| `midnightRolling.test.ts:456` | default: verifies a roll sent by any account for the trusted user | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:456` (2) |
| `midnightRolling.test.ts:463` | error: CalldataChainError on a chain without BlueFallbackRolling | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:463` (1) |
| `midnightRolling.test.ts:469` | error: CalldataCallError on %s | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:469` (4) |
| `midnightRolling.test.ts:480` | error: CalldataTargetError on another target | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:480` (1) |
| `midnightRolling.test.ts:486` | error: CalldataDecodeError on an unknown selector | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:486` (1) |
| `midnightRolling.test.ts:492` | error: CalldataCallError on another BlueFallbackRolling function | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:492` (1) |
| `midnightRolling.test.ts:498` | error: CalldataAmountError on native value | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:498` (1) |
| `midnightRolling.test.ts:504` | error: CalldataTargetError on %s | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:504` (3) |
| `midnightRolling.test.ts:514` | error: CalldataTargetError on another trusted Midnight market | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:514` (1) |
| `midnightRolling.test.ts:520` | error: CalldataTargetError on a Blue market with another %s | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:520` (5) |
| `midnightRolling.test.ts:532` | error: CalldataRecipientError on another user | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:532` (1) |
| `midnightRolling.test.ts:538` | error: CalldataAmountError when roll differs from the trusted %s | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:538` (5) |
| `midnightRolling.test.ts:547` | error: CalldataAmountError on trusted assets %j | Ported: `TestParityMidnightRolling/midnightRolling.test.ts:547` (4) |
| `midnightRollingSdk.test.ts:132` | default: verifies an SDK enabling setConfig with and without authorizations | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:132` (2) |
| `midnightRollingSdk.test.ts:144` | default: verifies an SDK disabling setConfig | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:144` (1) |
| `midnightRollingSdk.test.ts:150` | default: verifies an SDK roll | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:150` (1) |
| `midnightRollingSdk.test.ts:154` | error: CalldataCallError when a disabling setConfig carries the SDK authorizations | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:154` (1) |
| `midnightRollingSdk.test.ts:163` | error: CalldataCallError when enabled is swapped | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:163` (1) |
| `midnightRollingSdk.test.ts:169` | error: CalldataAmountError when the SDK call names another configuration | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:169` (2) |
| `midnightRollingSdk.test.ts:179` | error: CalldataTargetError when the SDK roll targets another Blue market than trusted | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:179` (1) |
| `midnightRollingSdk.test.ts:186` | error: rejects an SDK roll for another user or amount | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:186` (2) |
| `midnightRollingSdk.test.ts:212` | default: accepts each subset of ordered authorizations | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:212` (4) |
| `midnightRollingSdk.test.ts:224` | default: authenticates one signed response and still checks the trusted amount | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:224` (3) |
| `midnightRollingSdk.test.ts:237` | default: verifyActionResponse returns the ordered calls of a signed roll and its deadline | Mapped: `TestActionResponseManualRoll` |
| `midnightRollingSdk.test.ts:271` | error: rejects missing, reordered, duplicate and extra calls | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:271` (8) |
| `midnightRollingSdk.test.ts:286` | error: requires enabling for the same account, markets and debt | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:286` (7) |
| `midnightRollingSdk.test.ts:310` | error: rejects invalid terms %o | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:310` (4) |
| `midnightRollingSdk.test.ts:319` | error: neither call may change the manual terms %o | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:319` (10) |
| `midnightRollingSdk.test.ts:334` | default: standalone actions ignore an unrelated numeric start | Ported: `TestParityMidnightRolling/midnightRollingSdk.test.ts:334` (2) |
| `midnightSdk.test.ts:178` | rejects a fill from a different market in an SDK-built Midnight borrow | Ported: `TestParityMidnight/midnightSdk.test.ts:178` (1) |
| `midnightSdk.test.ts:222` | rejects reduceOnly=$reduceOnly for $action | Ported: `TestParityMidnight/midnightSdk.test.ts:222` (2) |
| `midnightSdk.test.ts:253` | verifies an SDK-built Midnight withdrawal with a deadline inside the borrow cutoff | Ported: `TestParityMidnight/midnightSdk.test.ts:253` (1) |
| `midnightSdk.test.ts:304` | verifies SDK-built $intent.action and rejects modified parameters | Ported: `TestParityMidnight/midnightSdk.test.ts:304` (69) |
| `midnightSdk.test.ts:350` | verifies SDK-built native midnight.supply_collateral and rejects modified parameters | Ported: `TestParityMidnight/midnightSdk.test.ts:350` (12) |
| `repayLimit.test.ts:116` | default | Ported: `TestParityBlue/repayLimit.test.ts:116` (2) |
| `repayLimit.test.ts:123` | behavior: caps a repay in shares and one that withdraws collateral | Ported: `TestParityBlue/repayLimit.test.ts:123` (4) |
| `repayLimit.test.ts:148` | error: CalldataAmountError for a full repay that pulls %s above the cap | Ported: `TestParityBlue/repayLimit.test.ts:148` (3) |
| `repayLimit.test.ts:161` | error: CalldataAmountError for an exact repay above the cap | Ported: `TestParityBlue/repayLimit.test.ts:161` (1) |
| `repayLimit.test.ts:168` | error: CalldataAmountError for the unusable cap "%s" | Ported: `TestParityBlue/repayLimit.test.ts:168` (7) |
| `repayLimit.test.ts:181` | error: CalldataAmountError for a null cap | Ported: `TestParityBlue/repayLimit.test.ts:181` (1) |
| `repayLimit.test.ts:190` | signature: a permit up to the cap is accepted for a repay in shares or all | Mapped: `TestRepayLimitPermit` |
| `repayLimit.test.ts:198` | signature: a permit of zero, above the cap or unlimited throws | Mapped: `TestRepayLimitPermit` |
| `repayLimit.test.ts:208` | signature: the cap also lowers the bound of an exact repay permit | Mapped: `TestRepayLimitExactPermit` |
| `repayLimit.test.ts:227` | signature: a cap below an exact repay is refused before a permit or an authorization | Mapped: `TestRepayLimitBelowExactRepay` |
| `repayLimit.test.ts:284` | signature: a capped permit keeps every other permit check | Mapped: `TestRepayLimitKeepsPermitChecks` |
| `routing.test.ts:7` | publishes the SDK routing counter tested with this verifier | JS-only: Only the npm packages expose routing metadata. |
| `signatures.test.ts:167` | default | Mapped: `TestSignatureRequestVector` |
| `signatures.test.ts:217` | behavior: accepts unlimited vault-share permits for the bundle the exit targets | Mapped: `TestSignatureVaultSharePermits` |
| `signatures.test.ts:244` | behavior: checks Blue permits against the market parameters | Mapped: `TestSignatureBluePermits` |
| `signatures.test.ts:280` | error: CalldataUnsupportedError for a Blue permit with null market parameters | Mapped: `TestSignatureBlueMarketParams` |
| `signatures.test.ts:291` | error: CalldataUnsupportedError for a Blue permit without market parameters | Mapped: `TestSignatureBlueMarketParams` |
| `signatures.test.ts:305` | error: CalldataTargetError for market parameters of another market | Mapped: `TestSignatureBlueMarketParams` |
| `signatures.test.ts:316` | behavior: an asset-mode repay permit of %s is within the fee cap: %s | Mapped: `TestSignatureRepayCap` |
| `signatures.test.ts:335` | error: CalldataFeeError for a repay permit at a 100% fee rate | Mapped: `TestSignatureRepayCap` |
| `signatures.test.ts:347` | error: CalldataCallError for a Blue authorization on an action that does not use it | Mapped: `TestSignatureAuthorizations` |
| `signatures.test.ts:353` | error: rejects an authorization with a tampered %s | Mapped: `TestSignatureAuthorizations` |
| `signatures.test.ts:361` | error: rejects a permit with a tampered %s | Mapped: `TestSignaturePermitTampering` |
| `signatures.test.ts:402` | error: CalldataCallError for permit typed data with another primary type or fields | Mapped: `TestSignaturePermitTampering` |
| `signatures.test.ts:421` | error: CalldataCallError for %s signature requests | Mapped: `TestSignatureRequestShape` |
| `signatures.test.ts:430` | error: CalldataCallError for duplicate ids or two permits | Mapped: `TestSignatureRequestShape` |
| `signatures.test.ts:439` | error: CalldataCallError for a signature deadline after the intent expiry | Mapped: `TestSignatureIntentExpiry` |
| `signatures.test.ts:458` | error: CalldataCallError for an expired signature_required response | Mapped: `TestSignatureRequestShape` |
| `signatures.test.ts:464` | error: CalldataCallError for a %s continuation | Mapped: `TestSignatureRequestShape` |
| `signatures.test.ts:474` | error: CalldataProofError for signature requests changed after signing | Mapped: `TestSignatureProofTampering` |
| `signatures.test.ts:497` | behavior: reads a zero-padded intent amount like the call checks | Mapped: `TestSignaturePaddedIntentAmount` |
| `signatures.test.ts:502` | error: CalldataCallError for a share permit on a force-withdraw of all | Mapped: `TestSignatureForceWithdrawAll` |
| `signatures.test.ts:513` | error: CalldataCallError for signature requests when the intent sets signature_mode none | Mapped: `TestSignatureModeNone` |
| `signatures.test.ts:519` | behavior: a Blue authorization is accepted for a repay only when it withdraws collateral | Mapped: `TestSignatureRepayAuthorization` |
| `signatures.test.ts:527` | error: CalldataCallError for an EIP712Domain declaration with a repeated or missing entry | Mapped: `TestSignatureDomainDeclaration` |
| `signatures.test.ts:556` | behavior: accepts market parameters in any address casing | Mapped: `TestSignatureMarketParamsCasing` |
| `signatures.test.ts:566` | error: CalldataFeeError for a repay referral rate the call rule refuses, even when capped | Mapped: `TestSignatureRepayReferralRate` |
| `signatures.test.ts:580` | error: CalldataCallError for a repay authorization with a zero collateral amount | Mapped: `TestSignatureRepayAuthorizationZeroCollateral` |
| `signatures.test.ts:587` | error: CalldataUnsupportedError for a permit on a full or share-mode repay | Mapped: `TestSignatureRepayNonAssetPermit` |
| `signatures.test.ts:597` | error: CalldataAmountError for a zero share permit or fewer shares than an exact withdrawal | Mapped: `TestSignatureSharePermitMinimum` |
| `signatures.test.ts:613` | error: CalldataFeeError for signature requests when max_fee_bps is out of range | Mapped: `TestSignatureMaxFeeRange` |
| `signatures.test.ts:619` | error: CalldataAmountError for a share permit on a zero or malformed vault exit amount | Mapped: `TestSignatureVaultExitAmount` |
| `signatures.test.ts:641` | error: CalldataTargetError for a deposit permit without a vault | Mapped: `TestSignatureInvalidVault` |
| `signatures.test.ts:651` | error: CalldataTargetError for a deposit permit on a zero or malformed vault | Mapped: `TestSignatureInvalidVault` |
| `signatures.test.ts:660` | error: CalldataFeeError for a repay permit with a null referral fee | Mapped: `TestSignatureRepayNullReferral` |
| `signatures.test.ts:668` | error: CalldataFeeError for a repay authorization with a referral rate the call rule refuses | Mapped: `TestSignatureRepayAuthorizationReferralRate` |
| `signatures.test.ts:686` | error: CalldataAmountError for a Blue authorization on an amount the call rule refuses | Mapped: `TestSignatureAuthorizationAmount` |
| `signatures.test.ts:704` | error: CalldataTargetError for a permit on a zero token address | Mapped: `TestSignatureZeroToken` |
| `signatures.test.ts:715` | error: CalldataAmountError for a borrow collateral permit on a zero borrow amount | Mapped: `TestSignatureBorrowPermitAmount` |
| `signatures.test.ts:729` | behavior: a repay authorization refuses the full-repay share sentinel and accepts all | Mapped: `TestSignatureRepayShareSentinel` |
| `signatures.test.ts:742` | error: CalldataAmountError for a repay loan permit with a zero collateral amount | Mapped: `TestSignatureRepayPermitZeroCollateral` |
| `signatures.test.ts:750` | error: CalldataTargetError for an authorization on another contract than Blue | Mapped: `TestSignatureAuthorizationContract` |
| `signatures.test.ts:762` | error: CalldataCallError for a permit nonce above uint256 | Mapped: `TestSignatureNonceRange` |
| `signatures.test.ts:784` | behavior: %s returns the checked Blue authorization | Mapped: `TestSignatureBlueAuthorizationActions` |
| `signatures.test.ts:809` | error: CalldataFeeError for a reallocation cap or referral rate the call rule refuses | Mapped: `TestSignatureIntentFeeRules` |
| `signatures.test.ts:833` | error: CalldataTargetError for a malformed market or destination market | Mapped: `TestSignatureIntentMarkets` |
| `signatures.test.ts:867` | error: CalldataTargetError for a vault share permit on a malformed asset | Mapped: `TestSignatureVaultAsset` |
| `signatures.test.ts:883` | behavior: a repay permit carries no referral fee without a valid fee recipient | Mapped: `TestSignatureRepayReferralRecipient` |
| `signatures.test.ts:895` | error: CalldataChainError for a non-positive chain before the registry lookup | Mapped: `TestSignatureChainZero` |
| `signatures.test.ts:913` | error: CalldataUnsupportedError for a full or share-mode repay permit without market parameters | Mapped: `TestSignatureRepayNonAssetPermitWithoutMarketParams` |
| `vaultLimits.test.ts:125` | default | Ported: `TestParityVault/vaultLimits.test.ts:125` (3) |
| `vaultLimits.test.ts:135` | behavior: a price better than the limit is accepted | Ported: `TestParityVault/vaultLimits.test.ts:135` (2) |
| `vaultLimits.test.ts:142` | error: CalldataAmountError for a price one unit worse than the limit | Ported: `TestParityVault/vaultLimits.test.ts:142` (2) |
| `vaultLimits.test.ts:155` | error: CalldataAmountError for the unusable limit "%s" | Ported: `TestParityVault/vaultLimits.test.ts:155` (10) |
| `vaultLimits.test.ts:167` | error: CalldataAmountError for a null limit | Ported: `TestParityVault/vaultLimits.test.ts:167` (2) |
| `vaultLimits.test.ts:178` | default | Ported: `TestParityVault/vaultLimits.test.ts:178` (2) |
| `vaultLimits.test.ts:195` | error: CalldataFeeError for a penalty above the cap on any exited adapter | Ported: `TestParityVault/vaultLimits.test.ts:195` (3) |
| `vaultLimits.test.ts:221` | error: CalldataFeeError for the worst of two rates listed for one adapter | Ported: `TestParityVault/vaultLimits.test.ts:221` (1) |
| `vaultLimits.test.ts:231` | error: CalldataFeeError for an exited adapter without a listed penalty | Ported: `TestParityVault/vaultLimits.test.ts:231` (3) |
| `vaultLimits.test.ts:257` | error: CalldataFeeError for listed penalties without a cap | Ported: `TestParityVault/vaultLimits.test.ts:257` (1) |
| `vaultLimits.test.ts:265` | error: a null list or a malformed penalty is refused | Ported: `TestParityVault/vaultLimits.test.ts:265` (2) |
| `vaultLimits.test.ts:282` | error: CalldataUnsupportedError for a limit the action cannot enforce | Ported: `TestParityVault/vaultLimits.test.ts:282` (11) |
| `vaultLimits.test.ts:327` | behavior: a %s may end at expires_at, never later | Ported: `TestParityVault/vaultLimits.test.ts:327` (12) |
| `vaultLimits.test.ts:335` | error: CalldataCallError for a deposit that never expires | Ported: `TestParityVault/vaultLimits.test.ts:335` (1) |
| `vaultLimits.test.ts:353` | behavior: a %s carries the requested tag | Ported: `TestParityVault/vaultLimits.test.ts:353` (45) |
| `vaultLimits.test.ts:375` | error: CalldataCallError for a malformed requested tag | Ported: `TestParityVault/vaultLimits.test.ts:375` (4) |
| `vaultLimits.test.ts:433` | signature: an unusable vault limit is refused before its permit is returned | Mapped: `TestVaultLimitsBeforePermit` |
| `vaultLimits.test.ts:471` | signature: a malformed origin tag is refused before the permit is returned | Mapped: `TestOriginBeforePermit` |
| `vaultLimits.test.ts:484` | the exit bundle ABI ends every checked call with its deadline | JS-only: It reads the TypeScript ABI and calls no verifier; the Go ABIs come from the same snapshot. |
| `vaultMidnight.test.ts:32` | deallocates adapter credit only to the parent vault for the resolved units | Ported: `TestParityVaultMidnight/vaultMidnight.test.ts:32` (11) |
| `vaultMidnight.test.ts:86` | cancels exactly one group through the adapter | Ported: `TestParityVaultMidnight/vaultMidnight.test.ts:86` (9) |
| `vaultMidnight.test.ts:106` | checks adapter rate publication with isSubRatifier=%s | Ported: `TestParityVaultMidnight/vaultMidnight.test.ts:106` (31) |
| `vaultReviewedLimits.test.ts:121` | default: a %s deposit approves at most the limit | Ported: `TestParityVault/vaultReviewedLimits.test.ts:121` (12) |
| `vaultReviewedLimits.test.ts:134` | error: refuses an unusable limit | Ported: `TestParityVault/vaultReviewedLimits.test.ts:134` (7) |
| `vaultReviewedLimits.test.ts:154` | default: a %s redeems at least the limit | Ported: `TestParityVault/vaultReviewedLimits.test.ts:154` (9) |
| `vaultReviewedLimits.test.ts:162` | error: a %s refuses an unusable limit | Ported: `TestParityVault/vaultReviewedLimits.test.ts:162` (21) |
| `vaultReviewedLimits.test.ts:172` | default | Ported: `TestParityVault/vaultReviewedLimits.test.ts:172` (1) |
| `vaultReviewedLimits.test.ts:176` | error: refuses an exit through another adapter or a malformed limit | Ported: `TestParityVault/vaultReviewedLimits.test.ts:176` (5) |
| `vaultReviewedLimits.test.ts:185` | error: %s is refused on an action that cannot enforce it (%#) | Ported: `TestParityVault/vaultReviewedLimits.test.ts:185` (9) |
| `vaultReviewedLimits.test.ts:205` | signature: an unusable reviewed limit is refused before its permit is returned | Mapped: `TestVaultReviewedLimitsBeforePermit` |
| `vaultSdk.test.ts:80` | binds %s approvals to the requested asset | Ported: `TestParityVault/vaultSdk.test.ts:80` (12) |
| `vaultSdk.test.ts:171` | verifies a vault deposit with an SDK-encoded ERC-2612 permit | Ported: `TestParityVault/vaultSdk.test.ts:171` (1) |
| `vaultSdk.test.ts:189` | checks that a %s vault redemption's permit or approval covers the encoded shares | Ported: `TestParityVault/vaultSdk.test.ts:189` (12) |
| `vaultSdk.test.ts:325` | rejects a nonzero share amount on an exact-asset Vault withdrawal | Ported: `TestParityVault/vaultSdk.test.ts:325` (1) |
| `vaultSdk.test.ts:347` | rejects a zero requested Vault withdrawal in %s using the opposite slot | Ported: `TestParityVault/vaultSdk.test.ts:347` (2) |
| `vaultSdk.test.ts:376` | rejects a zero requested Vault withdrawal in %s with both encoded amounts zero | Ported: `TestParityVault/vaultSdk.test.ts:376` (4) |
| `vaultSdk.test.ts:421` | rejects a deposit whose requested and encoded assets are both zero | Ported: `TestParityVault/vaultSdk.test.ts:421` (1) |
| `vaultSdk.test.ts:445` | rejects a signed zero share permit for $intent.action | Ported: `TestParityVault/vaultSdk.test.ts:445` (4) |
| `vaultSdk.test.ts:483` | rejects a second encoded market on an in-kind redemption | Ported: `TestParityVault/vaultSdk.test.ts:483` (2) |
| `vaultSdk.test.ts:506` | rejects an unsigned nonzero share permit alongside a Vault approval | Ported: `TestParityVault/vaultSdk.test.ts:506` (2) |
| `vaultSdk.test.ts:540` | rejects the wrong Vault bundle selector for $current.intent.action | Ported: `TestParityVault/vaultSdk.test.ts:540` (4) |
| `vaultSdk.test.ts:560` | rejects disabled share-price ceilings for $intent.action | Ported: `TestParityVault/vaultSdk.test.ts:560` (12) |
| `vaultSdk.test.ts:593` | rejects a zero share-price floor for exact-asset force-withdraw | Ported: `TestParityVault/vaultSdk.test.ts:593` (4) |
| `vaultSdk.test.ts:622` | rejects a signed zero share permit $mode | Ported: `TestParityVault/vaultSdk.test.ts:622` (3) |
| `vaultSdk.test.ts:676` | rejects a deposit fee above the requested rate but within max_fee_bps | Ported: `TestParityVault/vaultSdk.test.ts:676` (2) |
| `vaultSdk.test.ts:685` | verifies SDK-built $intent.action and rejects modified parameters | Ported: `TestParityVault/vaultSdk.test.ts:685` (72) |
| `verifyCalldata.test.ts:38` | verifies %s and rejects another vault | Mapped: `TestVaultVectors` |
| `verifyCalldata.test.ts:48` | rejects non-string action $action without coercing it | JS-only: Go requires a string action in a typed intent; JavaScript coercion does not apply. |
| `verifyCalldata.test.ts:63` | rejects a symbol action on an intent without a vault | JS-only: A Go action is a string field; a JavaScript Symbol cannot be passed. |
| `verifyCalldata.test.ts:71` | rejects a non-asset unit on $intent.action even when the value matches | Ported: `TestParityVault/verifyCalldata.test.ts:71` (4) |
| `verifyCalldata.test.ts:84` | rejects invalid call metadata %o | Mapped: `TestCalldataCallJSON` |
| `verifyCalldata.test.ts:94` | rejects a non-array call list %s | Ported: `TestParityVault/verifyCalldata.test.ts:94` (3) |
| `verifyCalldata.test.ts:101` | rejects invalid withdrawal amount %o | Ported: `TestParityVault/verifyCalldata.test.ts:101` (2) |
| `verifyCalldata.test.ts:109` | rejects malformed call entry %s with a typed error | Ported: `TestParityVault/verifyCalldata.test.ts:109` (3) |
| `verifyCalldata.test.ts:122` | resolves the contract on the intended chain | Ported: `TestParityVault/verifyCalldata.test.ts:122` (3) |
| `verifyCalldata.test.ts:134` | rejects invalid or unsupported chain ID $chain_id | Ported: `TestParityVault/verifyCalldata.test.ts:134` (2) |
| `verifyCalldata.test.ts:150` | rejects a malformed or zero account: %s | Ported: `TestParityVault/verifyCalldata.test.ts:150` (2) |
| `verifyCalldata.test.ts:159` | rejects a malformed or zero approval address: %s | Ported: `TestParityVault/verifyCalldata.test.ts:159` (2) |
| `verifyCalldata.test.ts:173` | rejects a malformed vault before checking the call list | Ported: `TestParityVault/verifyCalldata.test.ts:173` (1) |
| `verifyCalldata.test.ts:182` | rejects zero vault even when the intent and calldata agree | Ported: `TestParityVault/verifyCalldata.test.ts:182` (1) |
| `verifyCalldata.test.ts:206` | rejects an invalid fee cap before checking the call list: %s | Ported: `TestParityVault/verifyCalldata.test.ts:206` (3) |
| `verifyCalldata.test.ts:218` | checks the calldata rather than kind | Ported: `TestParityVault/verifyCalldata.test.ts:218` (5) |
| `verifyCalldata.test.ts:239` | checks the assets and native value | Ported: `TestParityVault/verifyCalldata.test.ts:239` (2) |
| `verifyCalldata.test.ts:248` | requires the original request to authorize the full native deposit value | Ported: `TestParityVault/verifyCalldata.test.ts:248` (6) |
| `verifyCalldata.test.ts:290` | rejects a partial native value below the authorized full amount | Ported: `TestParityVault/verifyCalldata.test.ts:290` (2) |
| `verifyCalldata.test.ts:311` | checks the embedded deposit permit encoding without verifying the signature | Ported: `TestParityVault/verifyCalldata.test.ts:311` (11) |
| `verifyCalldata.test.ts:398` | rejects the contract's invalid 100% referral fee even at the maximum caller cap | Ported: `TestParityVault/verifyCalldata.test.ts:398` (1) |
| `verifyCalldata.test.ts:421` | caps the referral fee and checks its destination | Ported: `TestParityVault/verifyCalldata.test.ts:421` (2) |
| `verifyCalldata.test.ts:437` | requires an approval to the deposit bundle that covers the deposit | Ported: `TestParityVault/verifyCalldata.test.ts:437` (6) |
| `verifyCalldata.test.ts:464` | checks both legs of a deposit approval reset | Ported: `TestParityVault/verifyCalldata.test.ts:464` (5) |
| `verifyCalldata.test.ts:504` | binds the approval to the vault share token and the exit target for $intent.action | Ported: `TestParityVault/verifyCalldata.test.ts:504` (9) |
| `verifyCalldata.test.ts:533` | requires the account to receive any referral fee on an all withdrawal | Ported: `TestParityVault/verifyCalldata.test.ts:533` (2) |
| `verifyCalldata.test.ts:563` | checks recipients for nested calls without comparing an all-mode share count | Ported: `TestParityVault/verifyCalldata.test.ts:563` (4) |
| `verifyCalldata.test.ts:602` | verifies SDK-built mixed adapter data and rejects a repeated empty route | Ported: `TestParityVault/verifyCalldata.test.ts:602` (4) |
| `verifyCalldata.test.ts:645` | rejects a force-redeem leg on behalf of a different account | Ported: `TestParityVault/verifyCalldata.test.ts:645` (2) |
| `verifyCalldata.test.ts:696` | rejects a native value on a force redemption | Ported: `TestParityVault/verifyCalldata.test.ts:696` (1) |
| `verifyCalldata.test.ts:709` | rejects a force-redemption multicall without a deallocation | Ported: `TestParityVault/verifyCalldata.test.ts:709` (1) |
| `verifyCalldata.test.ts:731` | rejects a force redemption with the wrong %s selector | Ported: `TestParityVault/verifyCalldata.test.ts:731` (3) |
| `verifyCalldata.test.ts:766` | rejects invalid force-deallocation %s | Ported: `TestParityVault/verifyCalldata.test.ts:766` (3) |
| `verifyCalldata.test.ts:814` | checks the market in an in-kind redemption | Ported: `TestParityVault/verifyCalldata.test.ts:814` (2) |
| `verifyCalldata.test.ts:831` | reports a missing withdrawal amount as an amount.unit error | Ported: `TestParityVault/verifyCalldata.test.ts:831` (1) |
| `verifyCalldata.test.ts:848` | requires the action-specific intent fields | JS-only: TypeScript compile-time union and required-property assertions do not apply to Go's struct API. |
| `verifyCalldata.test.ts:916` | default: production source imports morpho-sdk ABIs and only the 0x swap check from the root | JS-only: The JavaScript SDK import-boundary assertions do not apply to the Go module. |
| `verifyCalldata.test.ts:927` | error: flags %s | JS-only: The JavaScript SDK import-boundary assertions do not apply to the Go module. |
| `verifyCalldata.test.ts:946` | behavior: allows %s | JS-only: The JavaScript SDK import-boundary assertions do not apply to the Go module. |
