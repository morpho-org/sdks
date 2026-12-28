package calldataverifier

import (
	"bytes"
	"encoding/json"
	"errors"
	"math/big"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
)

const (
	signatureAccount = "0x545b6Cc751F0C47C202694cf835db2E3C071400A"
	signatureUSDC    = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
	signatureVault   = "0xbeef0e0834849aCC03f0089F01f4F1Eeb06873C9"
	signatureOther   = "0x0000000000000000000000000000000000000001"
	signatureExpiry  = responseNow + 600
)

var signatureMarketParams = BlueMarketParams{
	LoanToken:       signatureUSDC,
	CollateralToken: "0x4200000000000000000000000000000000000006",
	Oracle:          "0x0000000000000000000000000000000000000002",
	Irm:             "0x0000000000000000000000000000000000000003",
	Lltv:            "860000000000000000",
}

func signatureChain() Deployment { return defaultSnapshot.Deployments[8453] }

func signatureMarket(params BlueMarketParams) string {
	lltv, _ := new(big.Int).SetString(params.Lltv, 10)
	return blueMarketID(blueMarketParams{
		LoanToken: common.HexToAddress(params.LoanToken), CollateralToken: common.HexToAddress(params.CollateralToken),
		Oracle: common.HexToAddress(params.Oracle), Irm: common.HexToAddress(params.Irm), Lltv: lltv,
	})
}

func signatureDeposit() VaultCalldataIntent {
	return VaultCalldataIntent{
		CommonIntent: CommonIntent{Action: "vault_v2.deposit", ChainID: 8453, Account: signatureAccount},
		Vault:        signatureVault, Asset: signatureUSDC,
		Amount: Amount{Unit: "assets", Value: "1000000"}, Funding: &Funding{Type: "erc20"},
	}
}

func signatureBlue(action string) BlueCalldataIntent {
	params := signatureMarketParams
	return BlueCalldataIntent{
		CommonIntent: CommonIntent{Action: action, ChainID: 8453, Account: signatureAccount},
		Market:       signatureMarket(params), MarketParams: &params,
		Amount: Amount{Unit: "assets", Value: "1000"}, Funding: &Funding{Type: "erc20"},
	}
}

// The fixtures spell out the API's field order instead of reusing the verifier's field lists.
var (
	wantPermitFields = []TypedDataField{
		{"owner", "address"}, {"spender", "address"}, {"value", "uint256"}, {"nonce", "uint256"}, {"deadline", "uint256"},
	}
	wantAuthorizationFields = []TypedDataField{
		{"authorizer", "address"}, {"authorized", "address"}, {"isAuthorized", "bool"}, {"nonce", "uint256"}, {"deadline", "uint256"},
	}
)

func typeEntries(fields []TypedDataField) []any {
	entries := []any{}
	for _, field := range fields {
		entries = append(entries, map[string]any{"name": field.Name, "type": field.Type})
	}
	return entries
}

func permitTypeEntries() []any {
	return typeEntries(wantPermitFields)
}

// permitRequest mirrors signatures.test.ts permit(): overrides merge into the domain, the message
// and the request itself.
func permitRequest(domain, message, request map[string]any) map[string]any {
	d := map[string]any{"name": "USD Coin", "version": "2", "chainId": 8453, "verifyingContract": signatureUSDC}
	m := map[string]any{
		"owner": signatureAccount, "spender": signatureChain().VaultBundlesV1, "value": "1000000",
		"nonce": "0", "deadline": strconv.Itoa(signatureExpiry),
	}
	for k, v := range domain {
		d[k] = v
	}
	for k, v := range message {
		m[k] = v
	}
	r := map[string]any{
		"id": "signature_0", "kind": "permit",
		"typed_data": map[string]any{
			"domain": d, "message": m, "primaryType": "Permit", "types": map[string]any{"Permit": permitTypeEntries()},
		},
	}
	for k, v := range request {
		r[k] = v
	}
	return r
}

func authorizationRequest(message map[string]any) map[string]any {
	m := map[string]any{
		"authorizer": signatureAccount, "authorized": signatureChain().BlueBundlesV1, "isAuthorized": true,
		"nonce": "3", "deadline": strconv.Itoa(signatureExpiry),
	}
	for k, v := range message {
		m[k] = v
	}
	return map[string]any{
		"id": "signature_1", "kind": "authorization",
		"typed_data": map[string]any{
			"domain":  map[string]any{"chainId": 8453, "verifyingContract": signatureChain().Blue},
			"message": m, "primaryType": "Authorization", "types": map[string]any{"Authorization": typeEntries(wantAuthorizationFields)},
		},
	}
}

func signatureData(intent CalldataIntent, signatures any, fields map[string]any) map[string]any {
	data := map[string]any{
		"action": intent.calldataIntent().Action, "action_id": "act_1", "account": signatureAccount, "chain_id": 8453,
		"expires_at": signatureExpiry, "status": "signature_required", "continuation": "next",
	}
	if signatures != nil {
		data["signatures"] = signatures
	}
	for k, v := range fields {
		data[k] = v
	}
	return data
}

func respondSignatures(t *testing.T, intent CalldataIntent, signatures any, fields map[string]any) (ActionResponseVerification, error) {
	t.Helper()
	return VerifyActionResponse(newResponseSigner(t).sign(t, intent, "/v0/actions/test", signatureData(intent, signatures, fields)))
}

func requireSignatureRequired(t *testing.T, result ActionResponseVerification, err error) {
	t.Helper()
	if err != nil || result.Decision != "signature_required" || len(result.Signatures) == 0 {
		t.Fatalf("decision %q, %d signatures: %v", result.Decision, len(result.Signatures), err)
	}
}

// signatures.test.ts: "default"; actionResponse.test.ts: "a signature request returns its checked
// typed data and no raw signatures". The API's signature_required vector returns its checked permit.
func TestSignatureRequestVector(t *testing.T) {
	result, err := VerifyActionResponse(vectorResponseInput(t, "signature_required"))
	requireSignatureRequired(t, result, err)
	if len(result.Signatures) != 1 || result.Calls != nil {
		t.Fatalf("%d signatures, calls %v", len(result.Signatures), result.Calls)
	}
	request := result.Signatures[0]
	typed := request.TypedData
	if request.ID != "signature_0" || request.Kind != "permit" || typed.PrimaryType != "Permit" ||
		typed.Domain.ChainID != 8453 || typed.Domain.VerifyingContract != signatureUSDC ||
		typed.Domain.Name == nil || *typed.Domain.Name != "USD Coin" || typed.Domain.Version == nil || *typed.Domain.Version != "2" ||
		typed.Message["owner"] != signatureAccount ||
		typed.Message["value"].(*big.Int).Cmp(big.NewInt(1_000_000)) != 0 || typed.Message["nonce"].(*big.Int).Cmp(big.NewInt(106)) != 0 {
		t.Fatalf("unexpected request %+v", request)
	}
	for _, key := range []string{"signatures", "calls"} {
		if _, ok := result.Data[key]; ok {
			t.Fatalf("data exposes %s", key)
		}
	}
	if _, ok := result.Data["continuation"].(string); !ok {
		t.Fatal("data lost the authenticated continuation")
	}
}

// signatures.test.ts: "accepts unlimited vault-share permits for the bundle the exit targets".
func TestSignatureVaultSharePermits(t *testing.T) {
	shares := func(spender string) []any {
		return []any{permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"spender": spender, "value": maxUint256.String()}, nil)}
	}
	withdraw := signatureDeposit()
	withdraw.Action = "vault_v2.withdraw"
	withdraw.Amount = Amount{Unit: "shares", Value: "5"}
	result, err := respondSignatures(t, withdraw, shares(signatureChain().VaultBundlesV1), nil)
	requireSignatureRequired(t, result, err)
	force := signatureDeposit()
	force.Action = "vault_v2.force_withdraw"
	force.Amount = Amount{Unit: "assets", Value: "5"}
	result, err = respondSignatures(t, force, shares(signatureChain().VaultExitBundlesV1), nil)
	requireSignatureRequired(t, result, err)
	_, err = respondSignatures(t, force, shares(signatureChain().VaultBundlesV1), nil)
	requireError[*CalldataRecipientError](t, err, "signatures.spender", new("signature_0"))
}

// signatures.test.ts: "checks Blue permits against the market parameters".
func TestSignatureBluePermits(t *testing.T) {
	spender := signatureChain().BlueBundlesV1
	weth := map[string]any{"verifyingContract": signatureMarketParams.CollateralToken}
	result, err := respondSignatures(t, signatureBlue("blue.supply"), []any{permitRequest(nil, map[string]any{"spender": spender, "value": "1000"}, nil)}, nil)
	requireSignatureRequired(t, result, err)
	collateral := signatureBlue("blue.supply_collateral")
	result, err = respondSignatures(t, collateral, []any{permitRequest(weth, map[string]any{"spender": spender, "value": "1000"}, nil)}, nil)
	requireSignatureRequired(t, result, err)
	_, err = respondSignatures(t, collateral, []any{permitRequest(nil, map[string]any{"spender": spender, "value": "1000"}, nil)}, nil)
	requireError[*CalldataTargetError](t, err, "signatures.typed_data.domain.verifyingContract", new("signature_0"))
	borrow := signatureBlue("blue.borrow")
	borrow.CollateralAmount = &Amount{Unit: "assets", Value: "7"}
	result, err = respondSignatures(t, borrow, []any{permitRequest(weth, map[string]any{"spender": spender, "value": "7"}, nil), authorizationRequest(nil)}, nil)
	requireSignatureRequired(t, result, err)
	if len(result.Signatures) != 2 || result.Signatures[1].TypedData.PrimaryType != "Authorization" {
		t.Fatalf("unexpected signatures %+v", result.Signatures)
	}
	if got := result.Signatures[0].TypedData.Types["Permit"]; !reflect.DeepEqual(got, wantPermitFields) {
		t.Fatalf("permit fields %+v", got)
	}
	if got := result.Signatures[1].TypedData.Types["Authorization"]; !reflect.DeepEqual(got, wantAuthorizationFields) {
		t.Fatalf("authorization fields %+v", got)
	}
}

// signatures.test.ts: "CalldataUnsupportedError for a Blue permit with null market parameters",
// "CalldataUnsupportedError for a Blue permit without market parameters" and
// "CalldataTargetError for market parameters of another market".
func TestSignatureBlueMarketParams(t *testing.T) {
	permit := []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "1000"}, nil)}
	supply := signatureBlue("blue.supply")
	supply.MarketParams = nil
	_, err := respondSignatures(t, supply, permit, nil)
	requireError[*CalldataUnsupportedError](t, err, "market_params", new("signature_0"))
	encoded, err := json.Marshal(signatureBlue("blue.supply"))
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(encoded, &fields); err != nil {
		t.Fatal(err)
	}
	fields["market_params"] = nil
	if encoded, err = json.Marshal(fields); err != nil {
		t.Fatal(err)
	}
	var null BlueCalldataIntent
	if err := json.Unmarshal(encoded, &null); err != nil {
		t.Fatal(err)
	}
	_, err = respondSignatures(t, null, permit, nil)
	requireError[*CalldataUnsupportedError](t, err, "market_params", new("signature_0"))
	other := signatureMarketParams
	other.Lltv = "1"
	supply = signatureBlue("blue.supply")
	supply.MarketParams = &other
	_, err = respondSignatures(t, supply, permit, nil)
	requireError[*CalldataTargetError](t, err, "market_params", new("signature_0"))
}

// signatures.test.ts: "an asset-mode repay permit of %s is within the fee cap: %s" and
// "CalldataFeeError for a repay permit at a 100% fee rate".
func TestSignatureRepayCap(t *testing.T) {
	for value, ok := range map[string]bool{"1005": true, "1000": true, "1006": false, "999": false} {
		t.Run(value, func(t *testing.T) {
			repay := signatureBlue("blue.repay")
			repay.MaxFeeBPS = 50
			repay.ReferralFee = &ReferralFee{BPS: 100, Recipient: signatureOther}
			result, err := respondSignatures(t, repay, []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": value}, nil)}, nil)
			if ok {
				requireSignatureRequired(t, result, err)
			} else {
				requireError[*CalldataAmountError](t, err, "signatures.value", new("signature_0"))
			}
		})
	}
	repay := signatureBlue("blue.repay")
	repay.MaxFeeBPS = 10_000
	repay.ReferralFee = &ReferralFee{BPS: 10_000, Recipient: signatureOther}
	_, err := respondSignatures(t, repay, []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "1000"}, nil)}, nil)
	requireError[*CalldataFeeError](t, err, "max_fee_bps", new("signature_0"))
}

// signatures.test.ts: "CalldataCallError for a Blue authorization on an action that does not use
// it" and "rejects an authorization with a tampered %s".
func TestSignatureAuthorizations(t *testing.T) {
	_, err := respondSignatures(t, signatureBlue("blue.supply"), []any{authorizationRequest(nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures", new("signature_1"))
	withdraw := signatureBlue("blue.withdraw")
	_, err = respondSignatures(t, withdraw, []any{authorizationRequest(map[string]any{"authorized": signatureOther})}, nil)
	requireError[*CalldataRecipientError](t, err, "signatures.authorized", new("signature_1"))
	_, err = respondSignatures(t, withdraw, []any{authorizationRequest(map[string]any{"authorizer": signatureOther})}, nil)
	requireError[*CalldataRecipientError](t, err, "signatures.authorizer", new("signature_1"))
	_, err = respondSignatures(t, withdraw, []any{authorizationRequest(map[string]any{"isAuthorized": false})}, nil)
	requireError[*CalldataCallError](t, err, "signatures.isAuthorized", new("signature_1"))
	result, err := respondSignatures(t, withdraw, []any{authorizationRequest(nil)}, nil)
	requireSignatureRequired(t, result, err)
}

// signatures.test.ts: "%s returns the checked Blue authorization".
func TestSignatureBlueAuthorizationActions(t *testing.T) {
	for _, action := range []string{"blue.refinance", "blue.withdraw_collateral"} {
		t.Run(action, func(t *testing.T) {
			intent := signatureBlue(action)
			if action == "blue.refinance" {
				// Same loan and collateral tokens at another LLTV: the builder refuses a refinance into the source market.
				destination := signatureMarketParams
				destination.Lltv = "770000000000000000"
				intent.DestinationMarket = "8453:" + signatureMarket(destination)
			}
			result, err := respondSignatures(t, intent, []any{authorizationRequest(nil)}, nil)
			requireSignatureRequired(t, result, err)
			if len(result.Signatures) != 1 {
				t.Fatalf("%d signatures", len(result.Signatures))
			}
			request := result.Signatures[0]
			typed := request.TypedData
			if request.ID != "signature_1" || request.Kind != "authorization" || typed.PrimaryType != "Authorization" ||
				typed.Domain.ChainID != 8453 || typed.Domain.VerifyingContract != signatureChain().Blue ||
				typed.Message["authorizer"] != signatureAccount || typed.Message["authorized"] != signatureChain().BlueBundlesV1 ||
				typed.Message["isAuthorized"] != true || typed.Message["nonce"].(*big.Int).Cmp(big.NewInt(3)) != 0 ||
				typed.Message["deadline"].(*big.Int).Cmp(big.NewInt(signatureExpiry)) != 0 {
				t.Fatalf("unexpected request %+v", request)
			}
		})
	}
}

// signatures.test.ts: "rejects a permit with a tampered %s" and "CalldataCallError for permit typed
// data with another primary type or fields".
func TestSignaturePermitTampering(t *testing.T) {
	id := new("signature_0")
	for name, tt := range map[string]struct {
		request map[string]any
		check   func(*testing.T, error)
	}{
		"spender": {permitRequest(nil, map[string]any{"spender": signatureOther}, nil), func(t *testing.T, err error) {
			requireError[*CalldataRecipientError](t, err, "signatures.spender", id)
		}},
		"owner": {permitRequest(nil, map[string]any{"owner": signatureOther}, nil), func(t *testing.T, err error) {
			requireError[*CalldataRecipientError](t, err, "signatures.owner", id)
		}},
		"value": {permitRequest(nil, map[string]any{"value": "999999"}, nil), func(t *testing.T, err error) {
			requireError[*CalldataAmountError](t, err, "signatures.value", id)
		}},
		"token": {permitRequest(map[string]any{"verifyingContract": signatureOther}, nil, nil), func(t *testing.T, err error) {
			requireError[*CalldataTargetError](t, err, "signatures.typed_data.domain.verifyingContract", id)
		}},
		"chain": {permitRequest(map[string]any{"chainId": 1}, nil, nil), func(t *testing.T, err error) {
			requireError[*CalldataChainError](t, err, "signatures.typed_data.domain.chainId", id)
		}},
		"late deadline": {permitRequest(nil, map[string]any{"deadline": strconv.Itoa(signatureExpiry + 1)}, nil), func(t *testing.T, err error) {
			requireError[*CalldataCallError](t, err, "signatures.deadline", id)
		}},
		"past deadline": {permitRequest(nil, map[string]any{"deadline": strconv.Itoa(responseNow)}, nil), func(t *testing.T, err error) {
			requireError[*CalldataCallError](t, err, "signatures.deadline", id)
		}},
		"kind": {permitRequest(nil, nil, map[string]any{"kind": "permit2"}), func(t *testing.T, err error) {
			requireError[*CalldataUnsupportedError](t, err, "signatures.kind", id)
		}},
		"extra field": {permitRequest(nil, nil, map[string]any{"extra": true}), func(t *testing.T, err error) {
			requireError[*CalldataCallError](t, err, "response.signatures", nil)
		}},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := respondSignatures(t, signatureDeposit(), []any{tt.request}, nil)
			tt.check(t, err)
		})
	}
	reversed := permitTypeEntries()
	for i, j := 0, len(reversed)-1; i < j; i, j = i+1, j-1 {
		reversed[i], reversed[j] = reversed[j], reversed[i]
	}
	for name, change := range map[string]func(map[string]any){
		"primary type": func(typed map[string]any) { typed["primaryType"] = "Transfer" },
		"extra type": func(typed map[string]any) {
			typed["types"] = map[string]any{"Permit": permitTypeEntries(), "Other": []any{}}
		},
		"reordered": func(typed map[string]any) { typed["types"] = map[string]any{"Permit": reversed} },
	} {
		t.Run(name, func(t *testing.T) {
			request := permitRequest(nil, nil, nil)
			change(request["typed_data"].(map[string]any))
			_, err := respondSignatures(t, signatureDeposit(), []any{request}, nil)
			var call *CalldataCallError
			if !errors.As(err, &call) {
				t.Fatalf("expected call error, got %v", err)
			}
		})
	}
}

// signatures.test.ts: "CalldataCallError for %s signature requests", "CalldataCallError for
// duplicate ids or two permits", "CalldataCallError for an expired signature_required response" and
// "CalldataCallError for a %s continuation".
func TestSignatureRequestShape(t *testing.T) {
	for name, signatures := range map[string]any{"empty": []any{}, "missing": nil} {
		t.Run(name, func(t *testing.T) {
			_, err := respondSignatures(t, signatureDeposit(), signatures, nil)
			requireError[*CalldataCallError](t, err, "response.signatures", nil)
		})
	}
	_, err := respondSignatures(t, signatureDeposit(), []any{permitRequest(nil, nil, nil), permitRequest(nil, nil, nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures.id", new("signature_0"))
	_, err = respondSignatures(t, signatureDeposit(), []any{permitRequest(nil, nil, nil), permitRequest(nil, nil, map[string]any{"id": "signature_9"})}, nil)
	requireError[*CalldataCallError](t, err, "signatures", new("signature_9"))
	_, err = respondSignatures(t, signatureDeposit(), []any{permitRequest(nil, nil, nil)}, map[string]any{"expires_at": responseNow})
	requireError[*CalldataCallError](t, err, "response.expires_at", nil)
	for name, continuation := range map[string]any{"missing": nil, "empty": "", "number": 1} {
		t.Run("continuation "+name, func(t *testing.T) {
			intent := signatureDeposit()
			data := signatureData(intent, []any{permitRequest(nil, nil, nil)}, map[string]any{"continuation": continuation})
			if continuation == nil {
				delete(data, "continuation")
			}
			_, err := VerifyActionResponse(newResponseSigner(t).sign(t, intent, "/v0/actions/test", data))
			requireError[*CalldataCallError](t, err, "response.continuation", nil)
		})
	}
}

// signatures.test.ts: "CalldataProofError for signature requests changed after signing".
func TestSignatureProofTampering(t *testing.T) {
	intent := signatureDeposit()
	input := newResponseSigner(t).sign(t, intent, "/v0/actions/test", signatureData(intent, []any{permitRequest(nil, nil, nil)}, nil))
	spender := signatureChain().VaultBundlesV1
	if !strings.Contains(string(input.Response.Body), spender) {
		t.Fatal("body does not hold the spender")
	}
	input.Response.Body = bytes.ReplaceAll(input.Response.Body, []byte(spender), []byte(signatureOther))
	_, err := VerifyActionResponse(input)
	var proof *CalldataProofError
	if !errors.As(err, &proof) {
		t.Fatalf("expected proof error, got %v", err)
	}
}

// An empty caller registry supports no chain for signature requests either.
func TestSignatureRegistry(t *testing.T) {
	intent := signatureDeposit()
	input := newResponseSigner(t).sign(t, intent, "/v0/actions/test", signatureData(intent, []any{permitRequest(nil, nil, nil)}, nil))
	input.Registry = &Registry{chains: map[uint64]Deployment{}}
	_, err := VerifyActionResponse(input)
	requireError[*CalldataChainError](t, err, "chain_id", nil)
}

// signatures.test.ts: "reads a zero-padded intent amount like the call checks".
func TestSignaturePaddedIntentAmount(t *testing.T) {
	padded := signatureDeposit()
	padded.Amount.Value = "01000000"
	result, err := respondSignatures(t, padded, []any{permitRequest(nil, nil, nil)}, nil)
	requireSignatureRequired(t, result, err)
}

// signatures.test.ts: "CalldataCallError for a share permit on a force-withdraw of all".
func TestSignatureForceWithdrawAll(t *testing.T) {
	force := signatureDeposit()
	force.Action = "vault_v2.force_withdraw"
	force.Amount = Amount{Unit: "all"}
	shares := permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"spender": signatureChain().VaultExitBundlesV1, "value": maxUint256.String()}, nil)
	_, err := respondSignatures(t, force, []any{shares}, nil)
	requireError[*CalldataCallError](t, err, "signatures", new("signature_0"))
}

// signatures.test.ts: "CalldataCallError for signature requests when the intent sets signature_mode none".
func TestSignatureModeNone(t *testing.T) {
	intent := signatureDeposit()
	intent.SignatureMode = "none"
	_, err := respondSignatures(t, intent, []any{permitRequest(nil, nil, nil)}, nil)
	requireError[*CalldataCallError](t, err, "signature_mode", nil)
}

// signatures.test.ts: "a Blue authorization is accepted for a repay only when it withdraws collateral".
func TestSignatureRepayAuthorization(t *testing.T) {
	_, err := respondSignatures(t, signatureBlue("blue.repay"), []any{authorizationRequest(nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures", new("signature_1"))
	withdrawing := signatureBlue("blue.repay")
	withdrawing.CollateralAmount = &Amount{Unit: "assets", Value: "5"}
	result, err := respondSignatures(t, withdrawing, []any{authorizationRequest(nil)}, nil)
	requireSignatureRequired(t, result, err)
}

// signatures.test.ts: "CalldataCallError for an EIP712Domain declaration with a repeated or missing entry".
func TestSignatureDomainDeclaration(t *testing.T) {
	entry := func(name, kind string) any { return map[string]any{"name": name, "type": kind} }
	declared := func(entries ...any) map[string]any {
		request := permitRequest(nil, nil, nil)
		typed := request["typed_data"].(map[string]any)
		typed["types"] = map[string]any{"Permit": permitTypeEntries(), "EIP712Domain": entries}
		return request
	}
	name, version := entry("name", "string"), entry("version", "string")
	chain, contract := entry("chainId", "uint256"), entry("verifyingContract", "address")
	result, err := respondSignatures(t, signatureDeposit(), []any{declared(name, version, chain, contract)}, nil)
	requireSignatureRequired(t, result, err)
	for label, request := range map[string]map[string]any{
		"repeated": declared(name, version, chain, chain),
		"missing":  declared(name, version, chain),
	} {
		t.Run(label, func(t *testing.T) {
			_, err := respondSignatures(t, signatureDeposit(), []any{request}, nil)
			requireError[*CalldataCallError](t, err, "signatures.typed_data.types", new("signature_0"))
		})
	}
}

// signatures.test.ts: "accepts market parameters in any address casing".
func TestSignatureMarketParamsCasing(t *testing.T) {
	supply := signatureBlue("blue.supply")
	mixed := signatureMarketParams
	mixed.LoanToken = "0x833589FCD6eDb6E08f4c7C32D4f71b54bdA02913"
	supply.MarketParams = &mixed
	result, err := respondSignatures(t, supply, []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "1000"}, nil)}, nil)
	requireSignatureRequired(t, result, err)
}

// signatures.test.ts: "CalldataFeeError for a repay referral rate the call rule refuses, even when capped".
func TestSignatureRepayReferralRate(t *testing.T) {
	repay := signatureBlue("blue.repay")
	repay.MaxFeeBPS = 50
	repay.ReferralFee = &ReferralFee{BPS: 10_001, Recipient: signatureOther}
	_, err := respondSignatures(t, repay, []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "1000"}, nil)}, nil)
	requireError[*CalldataFeeError](t, err, "referral_fee.bps", new("signature_0"))
}

// signatures.test.ts: "CalldataCallError for a repay authorization with a zero collateral amount".
func TestSignatureRepayAuthorizationZeroCollateral(t *testing.T) {
	repay := signatureBlue("blue.repay")
	repay.CollateralAmount = &Amount{Unit: "assets", Value: "0"}
	_, err := respondSignatures(t, repay, []any{authorizationRequest(nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures", new("signature_1"))
}

// signatures.test.ts: "CalldataUnsupportedError for a permit on a full or share-mode repay".
func TestSignatureRepayNonAssetPermit(t *testing.T) {
	for _, amount := range []Amount{{Unit: "all"}, {Unit: "shares", Value: "7"}} {
		t.Run(amount.Unit, func(t *testing.T) {
			repay := signatureBlue("blue.repay")
			repay.Amount = amount
			_, err := respondSignatures(t, repay, []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "123456"}, nil)}, nil)
			requireError[*CalldataUnsupportedError](t, err, "amount.unit", new("signature_0"))
		})
	}
}

// signatures.test.ts: "CalldataAmountError for a zero share permit or fewer shares than an exact withdrawal".
func TestSignatureSharePermitMinimum(t *testing.T) {
	withdraw := signatureDeposit()
	withdraw.Action = "vault_v2.withdraw"
	withdraw.Amount = Amount{Unit: "shares", Value: "5"}
	shares := func(value string) []any {
		return []any{permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"value": value}, nil)}
	}
	result, err := respondSignatures(t, withdraw, shares("5"), nil)
	requireSignatureRequired(t, result, err)
	for _, value := range []string{"4", "0"} {
		_, err := respondSignatures(t, withdraw, shares(value), nil)
		requireError[*CalldataAmountError](t, err, "signatures.value", new("signature_0"))
	}
}

// signatures.test.ts: "CalldataFeeError for signature requests when max_fee_bps is out of range".
func TestSignatureMaxFeeRange(t *testing.T) {
	intent := signatureDeposit()
	intent.MaxFeeBPS = 10_001
	_, err := respondSignatures(t, intent, []any{permitRequest(nil, nil, nil)}, nil)
	requireError[*CalldataFeeError](t, err, "max_fee_bps", nil)
}

// signatures.test.ts: "CalldataAmountError for a share permit on a zero or malformed vault exit amount".
func TestSignatureVaultExitAmount(t *testing.T) {
	shares := permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"value": maxUint256.String()}, nil)
	exit := permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"spender": signatureChain().VaultExitBundlesV1, "value": maxUint256.String()}, nil)
	for _, tt := range []struct {
		action  string
		amount  Amount
		request map[string]any
		field   string
	}{
		{"vault_v2.withdraw", Amount{Unit: "shares", Value: "0"}, shares, "amount"},
		{"vault_v2.withdraw", Amount{Unit: "assets", Value: "0"}, shares, "amount"},
		{"vault_v2.force_withdraw", Amount{Unit: "assets", Value: "0"}, exit, "amount"},
		{"vault_v2.redeem_in_kind", Amount{Unit: "shares", Value: "5"}, exit, "amount.unit"},
	} {
		t.Run(tt.action+"/"+tt.amount.Unit, func(t *testing.T) {
			intent := signatureDeposit()
			intent.Action = tt.action
			intent.Amount = tt.amount
			_, err := respondSignatures(t, intent, []any{tt.request}, nil)
			requireError[*CalldataAmountError](t, err, tt.field, new("signature_0"))
		})
	}
}

// signatures.test.ts: "CalldataCallError for a signature deadline after the intent expiry". A Go
// ExpiresAt is a *uint64, so the TS case with a fractional expiry fails at JSON decoding instead.
func TestSignatureIntentExpiry(t *testing.T) {
	cutoff := uint64(signatureExpiry - 100)
	deposit := signatureDeposit()
	deposit.ExpiresAt = &cutoff
	_, err := respondSignatures(t, deposit, []any{permitRequest(nil, nil, nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures.deadline", new("signature_0"))
	withdraw := signatureBlue("blue.withdraw")
	withdraw.ExpiresAt = &cutoff
	_, err = respondSignatures(t, withdraw, []any{authorizationRequest(nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures.deadline", new("signature_1"))
	result, err := respondSignatures(t, deposit, []any{permitRequest(nil, map[string]any{"deadline": strconv.FormatUint(cutoff, 10)}, nil)}, nil)
	requireSignatureRequired(t, result, err)
}

// signatures.test.ts: "CalldataTargetError for a deposit permit without a vault" and
// "CalldataTargetError for a deposit permit on a zero or malformed vault".
func TestSignatureInvalidVault(t *testing.T) {
	for _, action := range []string{"vault_v1.deposit", "vault_v2.deposit"} {
		t.Run(action, func(t *testing.T) {
			intent := signatureDeposit()
			intent.Action = action
			intent.Vault = ""
			_, err := respondSignatures(t, intent, []any{permitRequest(nil, nil, nil)}, nil)
			requireError[*CalldataTargetError](t, err, "vault", nil)
		})
	}
	for _, bad := range []string{"0x0000000000000000000000000000000000000000", "0x1234"} {
		t.Run(bad, func(t *testing.T) {
			intent := signatureDeposit()
			intent.Vault = bad
			_, err := respondSignatures(t, intent, []any{permitRequest(nil, nil, nil)}, nil)
			requireError[*CalldataTargetError](t, err, "vault", nil)
		})
	}
}

// signatures.test.ts: "CalldataFeeError for a repay permit with a null referral fee".
func TestSignatureRepayNullReferral(t *testing.T) {
	encoded, err := json.Marshal(signatureBlue("blue.repay"))
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(encoded, &fields); err != nil {
		t.Fatal(err)
	}
	fields["referral_fee"] = nil
	if encoded, err = json.Marshal(fields); err != nil {
		t.Fatal(err)
	}
	var repay BlueCalldataIntent
	if err := json.Unmarshal(encoded, &repay); err != nil {
		t.Fatal(err)
	}
	_, err = respondSignatures(t, repay, []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "1000"}, nil)}, nil)
	requireError[*CalldataFeeError](t, err, "referral_fee.bps", new("signature_0"))
}

// A Blue action string on a non-Blue intent has no collateral to withdraw, so it
// is refused the standing authorization. TypeScript intents carry no Go type.
func TestSignatureAuthorizationWrongIntentType(t *testing.T) {
	intent := signatureDeposit()
	intent.Action = "blue.repay"
	_, err := respondSignatures(t, intent, []any{authorizationRequest(nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures", new("signature_1"))
}

// signatures.test.ts: "CalldataFeeError for a repay authorization with a referral rate the call rule refuses".
func TestSignatureRepayAuthorizationReferralRate(t *testing.T) {
	for _, tt := range []struct {
		name     string
		referral string
		maxFee   int
		field    string
	}{
		{"null", `null`, 50, "referral_fee.bps"},
		{"above range", `{"bps":10001,"recipient":"` + signatureAccount + `"}`, 50, "referral_fee.bps"},
		{"full rate", `{"bps":10000,"recipient":"` + signatureAccount + `"}`, 10_000, "max_fee_bps"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			intent := signatureBlue("blue.repay")
			intent.CollateralAmount = &Amount{Unit: "assets", Value: "5"}
			intent.MaxFeeBPS = tt.maxFee
			encoded, err := json.Marshal(intent)
			if err != nil {
				t.Fatal(err)
			}
			var fields map[string]any
			if err := json.Unmarshal(encoded, &fields); err != nil {
				t.Fatal(err)
			}
			fields["referral_fee"] = json.RawMessage(tt.referral)
			if encoded, err = json.Marshal(fields); err != nil {
				t.Fatal(err)
			}
			var repay BlueCalldataIntent
			if err := json.Unmarshal(encoded, &repay); err != nil {
				t.Fatal(err)
			}
			_, err = respondSignatures(t, repay, []any{authorizationRequest(nil)}, nil)
			requireError[*CalldataFeeError](t, err, tt.field, new("signature_1"))
		})
	}
}

// A caller registry may set a bundle role to the zero address, which the call
// checks refuse as a target. The TypeScript registry has no caller additions.
func TestSignatureZeroRegistryRole(t *testing.T) {
	const chainID = 777_777
	zero := "0x0000000000000000000000000000000000000000"
	registry, err := NewRegistry(map[uint64]Deployment{chainID: {
		Blue: signatureChain().Blue, AdaptiveCurveIRM: signatureOther, VaultBundlesV1: zero, BlueBundlesV1: zero,
	}})
	if err != nil {
		t.Fatal(err)
	}
	deposit := signatureDeposit()
	deposit.ChainID = chainID
	repay := signatureBlue("blue.repay")
	repay.ChainID = chainID
	repay.CollateralAmount = &Amount{Unit: "assets", Value: "5"}
	permit := permitRequest(map[string]any{"chainId": chainID}, map[string]any{"spender": zero}, nil)
	authorization := authorizationRequest(map[string]any{"authorized": zero})
	authorization["typed_data"].(map[string]any)["domain"].(map[string]any)["chainId"] = chainID
	for _, tt := range []struct {
		intent  CalldataIntent
		request map[string]any
		field   string
		id      string
	}{
		{deposit, permit, "signatures.spender", "signature_0"},
		{repay, authorization, "signatures.authorized", "signature_1"},
	} {
		input := newResponseSigner(t).sign(t, tt.intent, "/v0/actions/test",
			signatureData(tt.intent, []any{tt.request}, map[string]any{"chain_id": chainID}))
		input.Registry = registry
		_, err := VerifyActionResponse(input)
		requireError[*CalldataRecipientError](t, err, tt.field, new(tt.id))
	}
}

// signatures.test.ts: "CalldataAmountError for a Blue authorization on an amount the call rule refuses".
func TestSignatureAuthorizationAmount(t *testing.T) {
	collateral := &Amount{Unit: "assets", Value: "5"}
	for _, tt := range []struct {
		name   string
		intent func() BlueCalldataIntent
		field  string
	}{
		{"repay zero", func() BlueCalldataIntent {
			i := signatureBlue("blue.repay")
			i.CollateralAmount, i.Amount = collateral, Amount{Unit: "assets", Value: "0"}
			return i
		}, "amount"},
		{"withdraw zero shares", func() BlueCalldataIntent {
			i := signatureBlue("blue.withdraw")
			i.Amount = Amount{Unit: "shares", Value: "0"}
			return i
		}, "amount"},
		{"borrow shares", func() BlueCalldataIntent {
			i := signatureBlue("blue.borrow")
			i.Amount = Amount{Unit: "shares", Value: "5"}
			return i
		}, "amount.unit"},
		{"borrow zero collateral", func() BlueCalldataIntent {
			i := signatureBlue("blue.borrow")
			i.CollateralAmount = &Amount{Unit: "assets", Value: "0"}
			return i
		}, "collateral_amount"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, err := respondSignatures(t, tt.intent(), []any{authorizationRequest(nil)}, nil)
			requireError[*CalldataAmountError](t, err, tt.field, new("signature_1"))
		})
	}
}

// signatures.test.ts: "CalldataTargetError for a permit on a zero token address".
func TestSignatureZeroToken(t *testing.T) {
	zero := "0x0000000000000000000000000000000000000000"
	intent := signatureDeposit()
	intent.Asset = zero
	_, err := respondSignatures(t, intent, []any{permitRequest(map[string]any{"verifyingContract": zero}, nil, nil)}, nil)
	requireError[*CalldataTargetError](t, err, "signatures.typed_data.domain.verifyingContract", new("signature_0"))
}

// signatures.test.ts: "CalldataAmountError for a borrow collateral permit on a zero borrow amount".
func TestSignatureBorrowPermitAmount(t *testing.T) {
	borrow := signatureBlue("blue.borrow")
	borrow.Amount = Amount{Unit: "assets", Value: "0"}
	borrow.CollateralAmount = &Amount{Unit: "assets", Value: "7"}
	request := permitRequest(map[string]any{"verifyingContract": signatureMarketParams.CollateralToken}, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "7"}, nil)
	_, err := respondSignatures(t, borrow, []any{request}, nil)
	requireError[*CalldataAmountError](t, err, "amount", new("signature_0"))
}

// signatures.test.ts: "a repay authorization refuses the full-repay share sentinel and accepts all".
func TestSignatureRepayShareSentinel(t *testing.T) {
	sentinel := signatureBlue("blue.repay")
	sentinel.CollateralAmount = &Amount{Unit: "assets", Value: "5"}
	sentinel.Amount = Amount{Unit: "shares", Value: maxUint256.String()}
	_, err := respondSignatures(t, sentinel, []any{authorizationRequest(nil)}, nil)
	requireError[*CalldataAmountError](t, err, "amount", new("signature_1"))
	all := sentinel
	all.Amount = Amount{Unit: "all"}
	result, err := respondSignatures(t, all, []any{authorizationRequest(nil)}, nil)
	requireSignatureRequired(t, result, err)
}

// signatures.test.ts: "CalldataAmountError for a repay loan permit with a zero collateral amount".
func TestSignatureRepayPermitZeroCollateral(t *testing.T) {
	repay := signatureBlue("blue.repay")
	repay.CollateralAmount = &Amount{Unit: "assets", Value: "0"}
	request := permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "1000"}, nil)
	_, err := respondSignatures(t, repay, []any{request}, nil)
	requireError[*CalldataAmountError](t, err, "collateral_amount", new("signature_0"))
}

// signatures.test.ts: "CalldataTargetError for an authorization on another contract than Blue".
func TestSignatureAuthorizationContract(t *testing.T) {
	request := authorizationRequest(nil)
	request["typed_data"].(map[string]any)["domain"].(map[string]any)["verifyingContract"] = signatureUSDC
	_, err := respondSignatures(t, signatureBlue("blue.withdraw"), []any{request}, nil)
	requireError[*CalldataTargetError](t, err, "signatures.typed_data.domain.verifyingContract", new("signature_1"))
}

// signatures.test.ts: "CalldataCallError for a permit nonce above uint256".
func TestSignatureNonceRange(t *testing.T) {
	above := new(big.Int).Add(maxUint256, big.NewInt(1)).String()
	_, err := respondSignatures(t, signatureDeposit(), []any{permitRequest(nil, map[string]any{"nonce": above}, nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures.nonce", new("signature_0"))
}

// signatures.test.ts: "CalldataFeeError for a reallocation cap or referral rate the call rule refuses".
func TestSignatureIntentFeeRules(t *testing.T) {
	limit := 201
	for _, action := range []string{"blue.borrow", "blue.withdraw", "blue.refinance"} {
		t.Run(action, func(t *testing.T) {
			intent := signatureBlue(action)
			intent.MaxReallocationPenaltyBPS = &limit
			if action == "blue.refinance" {
				intent.DestinationMarket = "8453:" + intent.Market
			}
			_, err := respondSignatures(t, intent, []any{authorizationRequest(nil)}, nil)
			requireError[*CalldataFeeError](t, err, "max_reallocation_penalty_bps", new("signature_1"))
		})
	}
	var borrow BlueCalldataIntent
	encoded, err := json.Marshal(signatureBlue("blue.borrow"))
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(encoded, &fields); err != nil {
		t.Fatal(err)
	}
	fields["max_reallocation_penalty_bps"] = nil
	if encoded, err = json.Marshal(fields); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(encoded, &borrow); err != nil {
		t.Fatal(err)
	}
	_, err = respondSignatures(t, borrow, []any{authorizationRequest(nil)}, nil)
	requireError[*CalldataFeeError](t, err, "max_reallocation_penalty_bps", new("signature_1"))
	deposit := signatureDeposit()
	deposit.ReferralFee = &ReferralFee{BPS: 10_001, Recipient: signatureAccount}
	_, err = respondSignatures(t, deposit, []any{permitRequest(nil, nil, nil)}, nil)
	requireError[*CalldataFeeError](t, err, "referral_fee.bps", new("signature_0"))
}

// signatures.test.ts: "CalldataTargetError for a malformed market or destination market".
func TestSignatureIntentMarkets(t *testing.T) {
	withdraw := signatureBlue("blue.withdraw")
	withdraw.Market = "not-a-market"
	_, err := respondSignatures(t, withdraw, []any{authorizationRequest(nil)}, nil)
	requireError[*CalldataTargetError](t, err, "market", new("signature_1"))
	market := signatureMarket(signatureMarketParams)
	for _, destination := range []string{"1:" + market, "8453:" + market + ":x"} {
		refinance := signatureBlue("blue.refinance")
		refinance.DestinationMarket = destination
		_, err = respondSignatures(t, refinance, []any{authorizationRequest(nil)}, nil)
		requireError[*CalldataTargetError](t, err, "destination_market", new("signature_1"))
	}
	exit := permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"spender": signatureChain().VaultExitBundlesV1, "value": maxUint256.String()}, nil)
	for _, selector := range []string{"1:" + market, market, "8453:" + market + ":x"} {
		redeem := signatureDeposit()
		redeem.Action = "vault_v2.redeem_in_kind"
		redeem.Market = selector
		_, err = respondSignatures(t, redeem, []any{exit}, nil)
		requireError[*CalldataTargetError](t, err, "market", new("signature_0"))
	}
	redeem := signatureDeposit()
	redeem.Action = "vault_v2.redeem_in_kind"
	redeem.Market = "8453:" + strings.Replace(market, "0x", "0X", 1)
	result, err := respondSignatures(t, redeem, []any{exit}, nil)
	requireSignatureRequired(t, result, err)
	uppercase := signatureBlue("blue.withdraw")
	uppercase.Market = strings.Replace(market, "0x", "0X", 1)
	result, err = respondSignatures(t, uppercase, []any{authorizationRequest(nil)}, nil)
	requireSignatureRequired(t, result, err)
}

// signatures.test.ts: "CalldataTargetError for a vault share permit on a malformed asset".
func TestSignatureVaultAsset(t *testing.T) {
	withdraw := signatureDeposit()
	withdraw.Action = "vault_v2.withdraw"
	withdraw.Asset = "0x1234"
	withdraw.Amount = Amount{Unit: "all"}
	shares := permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"value": maxUint256.String()}, nil)
	_, err := respondSignatures(t, withdraw, []any{shares}, nil)
	requireError[*CalldataTargetError](t, err, "asset", new("signature_0"))
}

// signatures.test.ts: "a repay permit carries no referral fee without a valid fee recipient".
func TestSignatureRepayReferralRecipient(t *testing.T) {
	for _, recipient := range []string{"", "0x1234"} {
		t.Run(recipient, func(t *testing.T) {
			repay := signatureBlue("blue.repay")
			repay.MaxFeeBPS = 50
			repay.ReferralFee = &ReferralFee{BPS: 100, Recipient: recipient}
			run := func(value string) (ActionResponseVerification, error) {
				return respondSignatures(t, repay, []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": value}, nil)}, nil)
			}
			result, err := run("1000")
			requireSignatureRequired(t, result, err)
			_, err = run("1005")
			requireError[*CalldataAmountError](t, err, "signatures.value", new("signature_0"))
		})
	}
}

// signatures.test.ts: "CalldataChainError for a non-positive chain before the registry lookup".
// Go chain IDs are unsigned integers, and no registry holds chain 0.
func TestSignatureChainZero(t *testing.T) {
	intent := signatureDeposit()
	intent.ChainID = 0
	_, err := respondSignatures(t, intent, []any{permitRequest(map[string]any{"chainId": 0}, nil, nil)}, map[string]any{"chain_id": 0})
	requireError[*CalldataChainError](t, err, "chain_id", nil)
}

// signatures.test.ts: "CalldataUnsupportedError for a full or share-mode repay permit without market parameters".
func TestSignatureRepayNonAssetPermitWithoutMarketParams(t *testing.T) {
	for _, amount := range []Amount{{Unit: "all"}, {Unit: "shares", Value: "7"}} {
		t.Run(amount.Unit, func(t *testing.T) {
			repay := signatureBlue("blue.repay")
			repay.Amount = amount
			repay.MarketParams = nil
			_, err := respondSignatures(t, repay, []any{permitRequest(nil, map[string]any{"spender": signatureChain().BlueBundlesV1, "value": "1000"}, nil)}, nil)
			requireError[*CalldataUnsupportedError](t, err, "amount.unit", new("signature_0"))
		})
	}
}
