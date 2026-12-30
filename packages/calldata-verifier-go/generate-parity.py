import argparse
import base64
import collections
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parent
# The TypeScript verifier and its tests in this repository: fixtures are generated from the same commit.
repo = root.parent.parent
fixture_dir = root / 'testdata'
# Names the TypeScript package every fixture is generated from; no version, so a Version PR
# that only bumps it leaves the fixtures current.
source_package = "@morpho-org/calldata-verifier"
owner = {
    "actionProof": "proof",
    "blue": "blue",
    "blueRequestTerms": "blue",
    "blueReviewedLimits": "blue",
    "blueSdk": "blue",
    "calldataCorpus": "corpus",
    "limitApplicability": "corpus",
    "leverage": "leverage",
    "leverage.swapFee": "leverage",
    "leverageRecordedRoutes": "leverage",
    "leverageRequest": "leverage",
    "leverageRequestLimits": "leverage",
    "leverageRequestTerms": "leverage",
    "midnight": "midnight",
    "midnightAdapter": "adapter",
    "midnightAdapterSdk": "adapter",
    "midnightFeeLimit": "corpus",
    "midnightMakers": "makers",
    "midnightSdk": "midnight",
    "midnightOffers": "offers",
    "midnightOffersSdk": "offers",
    "midnightRolling": "rolling",
    "midnightRollingSdk": "rolling",
    "repayLimit": "blue",
    "vaultLimits": "vault",
    "vaultReviewedLimits": "vault",
    "vaultMidnight": "allocator",
    "vaultSdk": "vault",
    "verifyCalldata": "vault",
}
# Each JS-only or mapped entry is keyed by its declaration's line and pins its title and a hash
# (see declarationHash in capture-parity.mjs) of the whole declaration (title, table, options and
# callback), every statement in its module or enclosing describe bodies that declares nothing
# (vi.mock, hooks), and every statement there that declares a name any of these references,
# transitively. It hashes tokens: whitespace and comments between them don't count, literals are
# exact. Imports are excluded. A moved, renamed or edited test, table, shared fixture or mock
# fails generation until the entry is updated: the TypeScript and Go tests named here are
# compared by that hash and a manual review of the Go counterpart, not by replay.
js_only = {
    ("routing", 7): ("publishes the SDK routing counter tested with this verifier", "a3ba0bcba8e5",
                     "Only the npm packages expose routing metadata."),
    ("limitApplicability", 34): ("the stored requests cover leverage and Midnight", "36f691b4217c",
        "It checks which stored actions the next test uses; the Go tests replay the cases that test produces."),
    ("vaultLimits", 484): ("the exit bundle ABI ends every checked call with its deadline", "3d69e22cd696",
        "It reads the TypeScript ABI and calls no verifier; the Go ABIs come from the same snapshot."),
    ("actionProof", 363): ("requires %s body bytes, not an array", "f6e699725e6c",
        "The Go proof fields are byte slices; JS arrays are a distinct runtime type."),
    ("actionProof", 375): ("accepts a cross-realm Uint8Array as the %s body", "140bd944e0bf",
        "JavaScript realm identity does not apply to Go byte slices."),
    ("actionProof", 393): ("rejects a %s body with the wrong byte view (%p)", "a3bff7cc5e4e",
        "JS byte-view branding and Symbol.toStringTag are not Go input types."),
    ("actionProof", 417): ("rejects caller-provided array-like calls even when all fields match", "949c63f79574",
        "Array-like objects cannot be passed as a Go slice of calls. The signed-response variant is replayed separately."),
    ("actionProof", 623): ("hashes and parses a single response body snapshot", "3b719c3ed2d9",
        "The Go proof body is a field on a value struct, not a JavaScript getter."),
    ("actionProof", 638): ("parses the authenticated copy after the original response buffer changes", "275a3b8a29a9",
        "The JS test uses a mocked SHA call to mutate the caller's buffer mid-verification. Go clones the body before hashing and parsing; concurrent mutation is a data race."),
    ("calldataCorpus", 21): ("every stored action has a request or is listed as having no rule", "544d638f256d",
        "It checks that the TypeScript tests cover every stored SDK action; the Go tests replay the cases they produce."),
    ("verifyCalldata", 48): ("rejects non-string action $action without coercing it", "53424ccd5e96",
        "Go requires a string action in a typed intent; JavaScript coercion does not apply."),
    ("verifyCalldata", 63): ("rejects a symbol action on an intent without a vault", "307b2f93e13b",
        "A Go action is a string field; a JavaScript Symbol cannot be passed."),
    ("verifyCalldata", 848): ("requires the action-specific intent fields", "69f867d9d275",
        "TypeScript compile-time union and required-property assertions do not apply to Go's struct API."),
    ("verifyCalldata", 916): ("default: production source imports morpho-sdk ABIs and only the 0x swap check from the root", "d211f8d8526f",
        "The JavaScript SDK import-boundary assertions do not apply to the Go module."),
    ("verifyCalldata", 927): ("error: flags %s", "42ea4ae52835",
        "The JavaScript SDK import-boundary assertions do not apply to the Go module."),
    ("verifyCalldata", 946): ("behavior: allows %s", "b4cd09676155",
        "The JavaScript SDK import-boundary assertions do not apply to the Go module."),
}
# JS-only tests whose verifier inputs can't be serialized (a getter body, a mocked SHA call that
# mutates the caller's buffer). The capture skips them by the title pinned in `js_only`, so a moved
# test still fails only the line check above.
unserializable = [("actionProof", 623), ("actionProof", 638)]
mapped = {
    ("blueReviewedLimits", 372): ('signature: an unusable Blue limit is refused before an authorization is returned', "d51db29bcbab",
        "TestBlueReviewedLimitsBeforeAuthorization"),
    ("vaultReviewedLimits", 205): ('signature: an unusable reviewed limit is refused before its permit is returned', "2b1f369898b3",
        "TestVaultReviewedLimitsBeforePermit"),
    ("leverageRequest", 492): ('behavior: a recorded buy-token fee of 15 basis points fits a cap of 15', "2e0c159e4e3b",
        "TestLeverageRequestBuyTokenFee"),
    ("vaultLimits", 471): ('signature: a malformed origin tag is refused before the permit is returned', "b297e7a69201",
        "TestOriginBeforePermit"),
    ("repayLimit", 227): ('signature: a cap below an exact repay is refused before a permit or an authorization', "dce3aa1c99c6",
        "TestRepayLimitBelowExactRepay"),
    ("leverageRequest", 398): ('behavior: accepts a reported fee within the cap that the swap pays', "20ace39c08c6",
        "TestLeverageRequestZeroExFee"),
    ("leverageRequest", 410): ('error: refuses a fee above the cap, unreported, understated or unpaid', "f68cee567f20",
        "TestLeverageRequestZeroExFee"),
    ("leverageRequest", 433): ('error: refuses a signature request: the leverage bundle takes none', "992097b69bfd",
        "TestLeverageRequestRefusesSignatures"),
    ("leverageRequest", 474): ('error: refuses a malformed fee report', "e48e51119797",
        "TestLeverageRequestMalformedFeeReport"),
    ("leverageRequest", 541): ('behavior: a buy-token fee on a Delever is measured on the quoted buy amount', "0cac3d90e401",
        "TestLeverageRequestBuyTokenFee"),
    ("vaultLimits", 433): ('signature: an unusable vault limit is refused before its permit is returned', "017e7bf6a36f",
        "TestVaultLimitsBeforePermit"),
    ("repayLimit", 190): ('signature: a permit up to the cap is accepted for a repay in shares or all', "84e341636820",
        "TestRepayLimitPermit"),
    ("repayLimit", 198): ('signature: a permit of zero, above the cap or unlimited throws', "c4bc0894a1e4",
        "TestRepayLimitPermit"),
    ("repayLimit", 208): ('signature: the cap also lowers the bound of an exact repay permit', "a8d2e1a111ec",
        "TestRepayLimitExactPermit"),
    ("repayLimit", 284): ('signature: a capped permit keeps every other permit check', "59b488ebcfd5",
        "TestRepayLimitKeepsPermitChecks"),
    ("midnightRollingSdk", 237): ('default: verifyActionResponse returns the ordered calls of a signed roll and its deadline', "9cb6731dc57a",
        "TestActionResponseManualRoll"),
    ("calldataCorpus", 50): ('accepts the stored typed data of $name and rejects another spender', "059dc0b46583",
        "TestCorpusSignatures"),
    ("calldataCorpus", 83): ('refuses the stored typed data of $name', "cc9b4edee0c6",
        "TestCorpusSignatures"),
    ("actionResponse", 146): ('default', "cf8ae6d00356",
        "TestActionResponseApproved"),
    ("actionResponse", 164): ('behavior: reads headers from a Fetch Headers object', "035ef1a11986",
        "TestActionResponseApproved"),
    ("actionResponse", 172): ('behavior: %s exposes no calls', "3b4c05cb214c",
        "TestActionResponseNoCalls"),
    ("actionResponse", 183): ('behavior: verifies a Midnight withdraw answered as a face-value redeem', "0156e35e5aa7",
        "TestActionResponseMidnightWithdrawRedeem"),
    ("actionResponse", 235): ('error: CalldataProofError for $name', "cd7db92c8b7f",
        "TestActionResponseProofErrors"),
    ("actionResponse", 242): ('behavior: an unsimulated response with signed calls returns none of them', "a0f7d8084cb6",
        "TestActionResponseNoCalls"),
    ("actionResponse", 255): ('error: CalldataProofError for calls tampered after signing', "9bbb3a75f7a7",
        "TestActionResponseProofErrors"),
    ("actionResponse", 269): ('error: CalldataProofError without a proof header', "20687a0b160e",
        "TestActionResponseProofErrors"),
    ("actionResponse", 278): ('error: CalldataCallError when the response answers another action', "f661d91e1aac",
        "TestActionResponseBinding"),
    ("actionResponse", 288): ('error: CalldataChainError when the response is for another chain', "1cbd7cf58ab6",
        "TestActionResponseBinding"),
    ("actionResponse", 296): ('error: CalldataRecipientError when the response is for another account', "3fcaf5c313eb",
        "TestActionResponseBinding"),
    ("actionResponse", 308): ('error: CalldataCallError for an approved response expiring at %s', "46d0c8e34b88",
        "TestActionResponseBinding"),
    ("actionResponse", 319): ('error: CalldataCallError for malformed calls %j', "f495b1d6e5f8",
        "TestActionResponseBinding"),
    ("actionResponse", 328): ('error: a signed call that exceeds the intent fails the call checks', "5433666787fb",
        "TestActionResponseBinding"),
    ("actionResponse", 338): ('behavior: a signature request returns its checked typed data and no raw signatures', "6eecccb67a92",
        "TestSignatureRequestVector"),
    ("signatures", 167): ('default', "4a39b2ed7f8b",
        "TestSignatureRequestVector"),
    ("signatures", 217): ('behavior: accepts unlimited vault-share permits for the bundle the exit targets', "7e5269928af9",
        "TestSignatureVaultSharePermits"),
    ("signatures", 244): ('behavior: checks Blue permits against the market parameters', "7a4dab595305",
        "TestSignatureBluePermits"),
    ("signatures", 280): ('error: CalldataUnsupportedError for a Blue permit with null market parameters', "a203a5ff7856",
        "TestSignatureBlueMarketParams"),
    ("signatures", 291): ('error: CalldataUnsupportedError for a Blue permit without market parameters', "1ed871ab77c4",
        "TestSignatureBlueMarketParams"),
    ("signatures", 305): ('error: CalldataTargetError for market parameters of another market', "7992a34ab7cc",
        "TestSignatureBlueMarketParams"),
    ("signatures", 316): ('behavior: an asset-mode repay permit of %s is within the fee cap: %s', "9e2c1da4bb37",
        "TestSignatureRepayCap"),
    ("signatures", 335): ('error: CalldataFeeError for a repay permit at a 100% fee rate', "62101ff54487",
        "TestSignatureRepayCap"),
    ("signatures", 347): ('error: CalldataCallError for a Blue authorization on an action that does not use it', "62cd4cf9e169",
        "TestSignatureAuthorizations"),
    ("signatures", 353): ('error: rejects an authorization with a tampered %s', "80d3e75fd21e",
        "TestSignatureAuthorizations"),
    ("signatures", 361): ('error: rejects a permit with a tampered %s', "e698328d6fcf",
        "TestSignaturePermitTampering"),
    ("signatures", 402): ('error: CalldataCallError for permit typed data with another primary type or fields', "87b4bd6ac8c1",
        "TestSignaturePermitTampering"),
    ("signatures", 421): ('error: CalldataCallError for %s signature requests', "41e673c88d37",
        "TestSignatureRequestShape"),
    ("signatures", 430): ('error: CalldataCallError for duplicate ids or two permits', "13ff33769cae",
        "TestSignatureRequestShape"),
    ("signatures", 439): ('error: CalldataCallError for a signature deadline after the intent expiry', "dd2e1859e5aa",
        "TestSignatureIntentExpiry"),
    ("signatures", 458): ('error: CalldataCallError for an expired signature_required response', "a95c687a84f5",
        "TestSignatureRequestShape"),
    ("signatures", 464): ('error: CalldataCallError for a %s continuation', "86d5151c57c9",
        "TestSignatureRequestShape"),
    ("signatures", 474): ('error: CalldataProofError for signature requests changed after signing', "422042c6a006",
        "TestSignatureProofTampering"),
    ("signatures", 497): ('behavior: reads a zero-padded intent amount like the call checks', "421872311016",
        "TestSignaturePaddedIntentAmount"),
    ("signatures", 502): ('error: CalldataCallError for a share permit on a force-withdraw of all', "85a2576948c7",
        "TestSignatureForceWithdrawAll"),
    ("signatures", 513): ('error: CalldataCallError for signature requests when the intent sets signature_mode none', "c4d5d15505a9",
        "TestSignatureModeNone"),
    ("signatures", 519): ('behavior: a Blue authorization is accepted for a repay only when it withdraws collateral', "c42ec4d7ff6d",
        "TestSignatureRepayAuthorization"),
    ("signatures", 527): ('error: CalldataCallError for an EIP712Domain declaration with a repeated or missing entry', "2f8f3e9c9b6d",
        "TestSignatureDomainDeclaration"),
    ("signatures", 556): ('behavior: accepts market parameters in any address casing', "9ae153423c60",
        "TestSignatureMarketParamsCasing"),
    ("signatures", 566): ('error: CalldataFeeError for a repay referral rate the call rule refuses, even when capped', "6d924b2ace54",
        "TestSignatureRepayReferralRate"),
    ("signatures", 580): ('error: CalldataCallError for a repay authorization with a zero collateral amount', "c2d965cf6698",
        "TestSignatureRepayAuthorizationZeroCollateral"),
    ("signatures", 587): ('error: CalldataUnsupportedError for a permit on a full or share-mode repay', "8bccc55971c3",
        "TestSignatureRepayNonAssetPermit"),
    ("signatures", 597): ('error: CalldataAmountError for a zero share permit or fewer shares than an exact withdrawal', "7195a5bd0fd0",
        "TestSignatureSharePermitMinimum"),
    ("signatures", 613): ('error: CalldataFeeError for signature requests when max_fee_bps is out of range', "b3e1bf88eef3",
        "TestSignatureMaxFeeRange"),
    ("signatures", 619): ('error: CalldataAmountError for a share permit on a zero or malformed vault exit amount', "25aa50ada017",
        "TestSignatureVaultExitAmount"),
    ("signatures", 641): ('error: CalldataTargetError for a deposit permit without a vault', "df9e8f53b1f6",
        "TestSignatureInvalidVault"),
    ("signatures", 651): ('error: CalldataTargetError for a deposit permit on a zero or malformed vault', "02bd754449e2",
        "TestSignatureInvalidVault"),
    ("signatures", 660): ('error: CalldataFeeError for a repay permit with a null referral fee', "d66145bc8626",
        "TestSignatureRepayNullReferral"),
    ("signatures", 668): ('error: CalldataFeeError for a repay authorization with a referral rate the call rule refuses', "9cdbe80145a9",
        "TestSignatureRepayAuthorizationReferralRate"),
    ("signatures", 686): ('error: CalldataAmountError for a Blue authorization on an amount the call rule refuses', "5bd1074a7683",
        "TestSignatureAuthorizationAmount"),
    ("signatures", 704): ('error: CalldataTargetError for a permit on a zero token address', "8e22379528e6",
        "TestSignatureZeroToken"),
    ("signatures", 715): ('error: CalldataAmountError for a borrow collateral permit on a zero borrow amount', "5fb9920c9954",
        "TestSignatureBorrowPermitAmount"),
    ("signatures", 729): ('behavior: a repay authorization refuses the full-repay share sentinel and accepts all', "2a6deff0d717",
        "TestSignatureRepayShareSentinel"),
    ("signatures", 742): ('error: CalldataAmountError for a repay loan permit with a zero collateral amount', "1312d641e69d",
        "TestSignatureRepayPermitZeroCollateral"),
    ("signatures", 750): ('error: CalldataTargetError for an authorization on another contract than Blue', "eb2240da394c",
        "TestSignatureAuthorizationContract"),
    ("signatures", 762): ('error: CalldataCallError for a permit nonce above uint256', "6ffdf38bac8f",
        "TestSignatureNonceRange"),
    ("signatures", 784): ('behavior: %s returns the checked Blue authorization', "1940473961b1",
        "TestSignatureBlueAuthorizationActions"),
    ("signatures", 809): ('error: CalldataFeeError for a reallocation cap or referral rate the call rule refuses', "7d2f35b2b8fc",
        "TestSignatureIntentFeeRules"),
    ("signatures", 833): ('error: CalldataTargetError for a malformed market or destination market', "263260872adc",
        "TestSignatureIntentMarkets"),
    ("signatures", 867): ('error: CalldataTargetError for a vault share permit on a malformed asset', "cfb304e22d16",
        "TestSignatureVaultAsset"),
    ("signatures", 883): ('behavior: a repay permit carries no referral fee without a valid fee recipient', "d672dd22532c",
        "TestSignatureRepayReferralRecipient"),
    ("signatures", 895): ('error: CalldataChainError for a non-positive chain before the registry lookup', "6aab8922be38",
        "TestSignatureChainZero"),
    ("signatures", 913): ('error: CalldataUnsupportedError for a full or share-mode repay permit without market parameters', "e91e84dded74",
        "TestSignatureRepayNonAssetPermitWithoutMarketParams"),
    ("actionResponse", 344): ('error: CalldataChainError rejects a non-integer signed chain', "649e15263fff",
        "TestActionResponseBinding"),
    ("actionResponse", 360): ("error: CalldataProofError for %s with an invalid signature", "fc24442c3432",
        "TestActionResponseInvalidSignature"),
    ("actionResponse", 376): ("error: CalldataAmountError for a Midnight withdraw answered as a redeem with amount %s", "1da40ad500d1",
        "TestActionResponseMidnightWithdrawWithoutAmount"),
    ("actionResponse", 404): ('behavior: returns the signed deprecation notice, or null on a current version', "d9bb2477bc60",
        "TestActionResponseDeprecation"),
    ("actionResponse", 417): ('behavior: an approved response with signature requests returns data without them', "268b09792051",
        "TestActionResponseApprovedWithSignatures"),
    ("actionResponse", 350): ('error: CalldataCallError is not raised for proof failures', "e30c70212a56",
        "TestActionResponseProofErrors"),
    ("checks", 28): ("rejects %s as an unsigned decimal amount", "92fcfa6e13b8",
        "TestCheckNumericBounds"),
    ("checks", 41): ("rejects invalid referral bps %j with a zero encoded fee", "b6b97778f30c",
        "TestCheckNumericBounds"),
    ("checks", 64): ("rejects ETH sent to a token approval", "b65f18fe8b26",
        "TestApprovalAndCanonicalEncoding"),
    ("checks", 73): ("rejects a token transfer in place of an approval", "19265fb21a62",
        "TestApprovalAndCanonicalEncoding"),
    ("checks", 87): ("rejects trailing bytes only in nested calldata", "7108cad6dfed",
        "TestApprovalAndCanonicalEncoding"),
    ("checks", 100): ("rejects calldata with %s", "be7a72852e98",
        "TestApprovalAndCanonicalEncoding"),
    ("checks", 113): ("rejects an odd hex suffix even when the decoded arguments are unchanged", "360be7faf055",
        "TestApprovalAndCanonicalEncoding"),
    ("actionProof", 318): ("rejects a caller-supplied infinite verification time", "14f7834fb15d",
        "TestActionProofBinding"),
    ("actionProof", 329): ("rejects a finite verification time outside the supported date range", "05c1db6fd22e",
        "TestActionProofBinding"),
    ("actionProof", 446): ("rejects extra unsigned calls even when every signed call matches", "9a51bd9723d9",
        "TestActionProofBinding"),
    ("actionProof", 544): ("rejects a proof without a caller-supplied verification time", "83ac8e89515a",
        "TestActionProofBinding"),
    ("actionProof", 555): ("returns the same decoded calls as the synchronous two-argument path", "65f5a5e1c750",
        "TestActionProofBinding"),
    ("actionProof", 563): ("still checks calls statically after authenticating them", "e5e497838488",
        "TestActionProofBinding"),
    ("actionProof", 574): ("rejects a byte change that leaves the parsed response identical", "a40ac57bca15",
        "TestActionProofBinding"),
    ("actionProof", 661): ("rejects a call with a different %s", "2189ac31da38",
        "TestActionProofBinding"),
    ("actionProof", 677): ("rejects reordered or missing calls", "d4f4b01bd7eb",
        "TestActionProofBinding"),
    ("actionProof", 690): ("rejects a different chain", "f0fd59669a83",
        "TestActionProofBinding"),
    ("actionProof", 500): ("$name", "200b0d081ebf",
        "TestActionProofVectors"),
    ("actionProof", 530): ("only prepared successful approvals allow calls to execute", "7ecb3e25af8c",
        "TestActionProofVectors"),
    ("verifyCalldata", 38): ("verifies %s and rejects another vault", "93756c53f426",
        "TestVaultVectors"),
    ("verifyCalldata", 84): ("rejects invalid call metadata %o", "619927129f1d",
        "TestCalldataCallJSON"),
    ("blue", 33): ("verifies %s and rejects a different market", "bf65328bad0f",
        "TestBlueVectors"),
    ("midnight", 51): ("verifies %s and rejects another market", "b50066e0abe1",
        "TestMidnightMarketVectors"),
    ("midnight.sellerReceiver", 11): ("%s", "625169516e66",
        "TestMidnightFillSellerReceiver"),
    ("midnightMakers", 869): ("behavior: every MidnightBundlesV2 chain can derive the BlueBuyCallback", "77fb32366b01",
        "TestMidnightBundleCallbackDeployments"),
    ("actionsVersion", 14): ("default", "b92c19485902",
        "TestActionsAPIVersion"),
    ("actionsVersion", 20): ("default", "fc369bc37f67",
        "TestActionsRequestHeaders"),
    ("actionsVersion", 32): ("behavior: returns a fresh object on each call", "32d0a33b29e7",
        "TestActionsRequestHeaders"),
    ("actionsVersion", 27): ("behavior: passes directly as fetch headers", "ae37da9487c5",
        "ExampleActionsRequestHeaders"),
    ("actionsVersion", 38): ("default", "8e6f5cbe0ac4",
        "TestReadActionsDeprecation"),
    ("actionsVersion", 42): ("behavior: drops fields outside the notice", "30333370d0d3",
        "TestReadActionsDeprecation"),
    ("actionsVersion", 51): ("behavior: returns null without a notice in %j", "b0df733bb2cd",
        "TestReadActionsDeprecation"),
    ("actionsVersion", 58): ("behavior: returns null for a malformed notice %j", "088462539737",
        "TestReadActionsDeprecation"),
    ("leverage", 236): ("error: CalldataAmountError on an approval of %s above the pull to a custom-registered bundle", "f307a070f61e",
        "TestBlueLeveragePrerequisites (the TypeScript test mocks a shipped bundle as custom)"),
    ("leverage", 288): ("behavior: the Lever selector is 0xa4cb68e2", "195ba4853691",
        "TestBlueLeverageActions"),
}
json_type_errors = {
    ("verifyCalldata", 94, "calls"): "",
    ("verifyCalldata", 134, "chain_id"): "chain_id",
    ("verifyCalldata", 206, "max_fee_bps"): "max_fee_bps",
    ("verifyCalldata", 814, "market"): "market",
    ("blue", 129, "market"): "market",
    ("midnightOffers", 280, "groups"): "groups",
    ("actionProof", 267, "proof.exchange"): "RequestID",
    ("midnightRolling", 337, "enabled"): "enabled",
}

def requires_type_rejection(source, line, intent, calls, proof, error):
    key = (source, line, error["field"])
    if key not in json_type_errors:
        return None
    field = json_type_errors[key]
    mismatch = (
        (field == "" and calls is not None and not isinstance(calls, list)) or
        (field in ("chain_id", "max_fee_bps") and isinstance(intent[field], float)) or
        (field == "market" and isinstance(intent["market"], int)) or
        (field == "groups" and any(isinstance(g, int) for g in (intent.get("groups") or []))) or
        (field == "RequestID" and isinstance(proof["response"]["requestId"], int)) or
        (field == "enabled" and not isinstance(intent.get("enabled"), bool))
    )
    return field if mismatch else None

def arg(value):
    if isinstance(value, dict):
        if "$bigint" in value:
            return value["$bigint"]
        return {k.lower(): arg(v) for k, v in value.items()}
    if isinstance(value, list):
        return [arg(v) for v in value]
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, str) and value.startswith("0x"):
        return value.lower()
    return value

def summary(call):
    return dict(call=call["call"], functionName=call["functionName"],
                args=arg(call.get("args", [])),
                calls=[summary(c) for c in call.get("calls", [])])

def as_bytes(x):
    if isinstance(x, dict):
        x = x.get("$bytes", x.get("data"))
    return base64.b64encode(bytes(x)).decode() if isinstance(x, list) else x

def entries(capture, declarations):
    # Split on "\n" only: JSON.stringify leaves U+2028, U+2029 and U+0085 unescaped inside strings,
    # and str.splitlines() would break a record there.
    for raw in capture.read_text(encoding="utf-8").split("\n"):
        if not raw:
            continue
        data = json.loads(raw)
        if "declarations" in data:
            for item in data["declarations"]:
                key = (data["file"], item["line"])
                if key in declarations:
                    raise SystemExit(f"Two test declarations start on {key[0]}:{key[1]}; put each on its own line")
                declarations[key] = item
            continue
        source = data["file"].removesuffix(".test.ts")
        if (source, data["line"]) in js_only or (source, data["line"]) in mapped:
            continue
        intent, calls, *options = data["input"]
        v = dict(intent=intent, calls=calls)
        if "registry" in data:
            v["registry"] = data["registry"]
        if data.get("error"):
            v["error"] = data["error"]
        else:
            v["decoded"] = [summary(call) for call in data["out"]]
        if options and options[0].get("proof") is not None:
            proof = options[0]["proof"]
            for side in ("response", "request"):
                proof[side]["body"] = as_bytes(proof[side].get("body"))
            if isinstance(proof.get("now"), dict):
                proof["now"] = proof["now"]["$number"]
            v["proof"] = proof
        if data.get("error"):
            field = requires_type_rejection(source, data["line"], intent, calls, v.get("proof"), data["error"])
            if field is not None:
                v["jsonTypeError"] = field
            if ((source, data["line"]) == ("verifyCalldata", 134) and isinstance(intent["chain_id"], int)
                    or (source, data["line"]) == ("leverage", 639)):
                v["hasCause"] = True
        yield family(source), f'{data["file"]}:{data["line"]}', v

def family(source):
    if source not in owner:
        raise SystemExit(
            f"{source}.test.ts has a test with no Go parity family. Every test in it "
            "must be ported (add the file to `owner` in generate-parity.py and its cases to a Go "
            "parity family), mapped to a Go test in `mapped`, or listed with a reason in `js_only`."
        )
    return owner[source]

def check_exclusions(declarations):
    errors = []
    for kind, entries_ in (("js_only", js_only), ("mapped", mapped)):
        for (source, line), (title, digest, counterpart) in entries_.items():
            name = f"{source}.test.ts:{line}"
            found = declarations.get((f"{source}.test.ts", line))
            moved = [str(at) for (file, at), d in sorted(declarations.items())
                     if file == f"{source}.test.ts" and d["title"] == title]
            where = (f"It is now on line {', '.join(moved)}: move the entry there." if moved else
                     "No test has that title now: if it was renamed, update the entry's title; if it "
                     "was deleted, remove the entry.")
            if found is None:
                errors.append(f"`{kind}` entry {name} ({title!r}) matches no test declaration. {where}")
            elif found["title"] != title:
                errors.append(f"`{kind}` entry {name} expects {title!r}, but the test there is "
                              f"{found['title']!r}. {where}")
            elif found["hash"] != digest:
                action = (f"update its Go counterpart {counterpart.partition(' (')[0]}"
                          if kind == "mapped" else "check that its JS-only reason still holds")
                errors.append(f"The TypeScript test {name} ({title!r}) changed: {action}, then set "
                              f"its `{kind}` hash to {found['hash']!r}.")
    if errors:
        raise SystemExit("\n".join(errors))

def check_go_tests():
    # `go test -race -list` reports the tests and examples that CI's `go test -race` would compile
    # and run, so a renamed, build-tagged or misplaced test fails here. It uses the caller's Go environment (GOPROXY,
    # GOFLAGS, GOTOOLCHAIN) and needs only the module cache, so it also runs without network.
    try:
        listed = subprocess.run(["go", "test", "-race", "-list", ".*", "./..."], cwd=root,
                                capture_output=True, text=True)
    except FileNotFoundError:
        raise SystemExit("`go` is not on PATH. Install the Go version in "
                         "packages/calldata-verifier-go/go.mod: generation checks that the Go tests "
                         "named in generate-parity.py exist with `go test -list`.")
    if listed.returncode != 0:
        raise SystemExit("`go test -race -list '.*' ./...` failed in packages/calldata-verifier-go:\n"
                         + listed.stdout + listed.stderr)
    defined = {line for line in listed.stdout.splitlines() if re.fullmatch(r"(Test|Example)\w*", line)}
    names = list(go_parity_tests.values()) + [test.partition(" (")[0] for _, _, test in mapped.values()]
    missing = sorted(set(names) - defined)
    if missing:
        raise SystemExit("Go tests named in generate-parity.py are not listed by `go test -list`: "
                         + ", ".join(missing) + ". Update `go_parity_tests` or `mapped`.")

go_parity_tests = {
    "allocator": "TestParityVaultMidnight",
    "adapter": "TestParityMidnightAdapter", "blue": "TestParityBlue", "corpus": "TestParityCorpus", "leverage": "TestParityBlueLeverage",
    "makers": "TestParityMidnightMakers", "midnight": "TestParityMidnight", "offers": "TestParityMidnightOffers",
    "proof": "TestParityProof", "rolling": "TestParityMidnightRolling", "vault": "TestParityVault",
}
inventory_reference = (
    "Reference: the `@morpho-org/calldata-verifier` source and tests in this repository,\n"
    "at the commit that contains this file."
)

def parity_inventory(declarations, grouped):
    rows, counts = [], collections.Counter()
    for (file, line), declaration in sorted(declarations.items()):
        title = declaration["title"]
        key = (file.removesuffix(".test.ts"), line)
        name = f"{file}:{line}"
        if key in js_only:
            counterpart = f"JS-only: {js_only[key][2]}"
            counts["js"] += 1
        elif key in mapped:
            test, _, note = mapped[key][2].partition(" (")
            counterpart = f"Mapped: `{test}`" + (f" ({note}" if note else "")
            counts["mapped"] += 1
        elif name in grouped[family(key[0])]:
            cases = len(grouped[family(key[0])][name])
            counterpart = f"Ported: `{go_parity_tests[family(key[0])]}/{name}` ({cases})"
            counts["ported"] += 1
            counts["inputs"] += cases
        else:
            raise SystemExit(f"{name} is not ported, mapped, or JS-only")
        rows.append(f"| `{name}` | {title} | {counterpart} |")
    return (
        "# TypeScript test parity\n\n"
        + inventory_reference + "\n\n"
        + f"All **{len(rows)} declarations** are accounted for: **{counts['mapped']} mapped** to Go\n"
        + f"tests, **{counts['ported']} ported** as **{counts['inputs']} distinct verifier inputs**, and **{counts['js']} JS-only**.\n"
        + """A declaration using `it.each` or `test.each` may expand to multiple tests. The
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
"""
        + "\n".join(rows) + "\n"
    )

def main():
    cli = argparse.ArgumentParser(
        description="Capture the TypeScript verifier suite of this repository into the Go parity fixtures.")
    cli.add_argument("--check", action="store_true", help="compare with the committed files, write nothing")
    args = cli.parse_args()
    checkout = repo
    check_go_tests()
    with tempfile.TemporaryDirectory(prefix="calldata-parity-") as work:
        capture = Path(work) / "capture.ndjson"
        try:
            subprocess.run(
                ["node", checkout / "node_modules/vitest/vitest.mjs", "run",
                 "--config", root / "capture-parity.mjs", "--configLoader", "runner"],
                cwd=checkout, check=True,
                env={**os.environ, "PARITY_SDK_CHECKOUT": str(checkout), "PARITY_CAPTURE": str(capture),
                     "PARITY_UNSERIALIZABLE": json.dumps(
                         [[f"{source}.test.ts", js_only[source, line][0]] for source, line in unserializable])},
            )
        except subprocess.CalledProcessError:
            raise SystemExit("The TypeScript capture failed; see the Vitest output above.")
        titles = {}
        vectors = list(entries(capture, titles))
    check_exclusions(titles)
    grouped = collections.defaultdict(lambda: collections.defaultdict(dict))
    for family, name, vector in vectors:
        compact = json.dumps(vector, separators=(",", ":"), sort_keys=True)
        grouped[family][name][compact] = vector
    stale = []
    for family in sorted(go_parity_tests):
        path = fixture_dir / f"ts-parity-{family}.json"
        declarations = grouped[family]
        if not declarations:
            raise SystemExit(f"No verifier cases captured for {path.name}")
        strings = {}
        def pool(value):
            if isinstance(value, dict):
                return {k: pool(v) for k, v in value.items()}
            if isinstance(value, list):
                return [pool(v) for v in value]
            if isinstance(value, str) and len(value) >= 100:
                return f"$p{strings.setdefault(value, len(strings))}"
            return value

        rows = [dict(name=f"{name}/{n}", **pool(vector))
                for name, cases in sorted(declarations.items(), key=lambda row: (row[0].split(":")[0], int(row[0].split(":")[1])))
                for n, vector in enumerate(cases.values(), 1)]
        output = (
            '{\n  "source": "' + source_package + '",\n  "strings": [\n'
            + ",\n".join("    " + json.dumps(s) for s in strings)
            + '\n  ],\n  "cases": [\n'
            + ",\n".join("    " + json.dumps(row, separators=(",", ":"), sort_keys=True) for row in rows)
            + '\n  ]\n}\n'
        )
        # Keep private hostnames out of the published fixtures.
        data = re.sub(r"(?i)(?<![\w.-])(?:[a-z0-9-]+\.)+morpho\.dev(?![\w.-])",
                      "api.example.com", output).encode("utf-8")
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                stale.append(path.name)
        else:
            path.write_bytes(data)
        print(f"{path.name}: {len(declarations)} declarations, {len(rows)} cases")
    inventory = parity_inventory(titles, grouped).encode("utf-8")
    inventory_path = fixture_dir / "ts-parity.md"
    if args.check:
        if not inventory_path.is_file() or inventory_path.read_bytes() != inventory:
            stale.append(inventory_path.name)
    else:
        inventory_path.write_bytes(inventory)
    if stale:
        raise SystemExit(
            "Stale parity fixtures: " + ", ".join(stale)
            + ". Regenerate them with `bun packages/calldata-verifier-go/generate-snapshot.ts` and commit the result.")

if __name__ == "__main__":
    main()
