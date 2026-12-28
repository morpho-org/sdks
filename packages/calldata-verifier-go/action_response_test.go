package calldataverifier

import (
	"crypto/mldsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func vectorResponseInput(t *testing.T, name string) ActionResponseInput {
	t.Helper()
	vectors, jwks := proofVectors(t)
	index := slices.IndexFunc(vectors, func(v proofVector) bool { return v.Name == name })
	if index < 0 {
		t.Fatalf("missing vector %s", name)
	}
	return vectors[index].responseInput(t, jwks)
}

func (v proofVector) responseInput(t *testing.T, jwks json.RawMessage) ActionResponseInput {
	t.Helper()
	proof := v.proof(t, jwks)
	header := http.Header{}
	for key, value := range v.Response.Headers {
		header.Set(key, value)
	}
	return ActionResponseInput{
		Intent:   proofVaultIntent(),
		Request:  proof.Request,
		Response: ActionResponse{Status: proof.Response.Status, Header: header, Body: proof.Response.Body},
		JWKS:     proof.JWKS,
		Now:      proof.Now,
	}
}

const responseNow = 1_800_000_000

type responseSigner struct {
	key  *mldsa.PrivateKey
	jwks json.RawMessage
}

func newResponseSigner(t *testing.T) responseSigner {
	t.Helper()
	key, err := mldsa.GenerateKey(mldsa.MLDSA65())
	if err != nil {
		t.Fatal(err)
	}
	jwks, err := json.Marshal(map[string]any{"keys": []any{map[string]any{
		"kty": "AKP", "alg": "ML-DSA-65", "kid": "test-actions",
		"pub": base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()),
	}}})
	if err != nil {
		t.Fatal(err)
	}
	return responseSigner{key, jwks}
}

func responseDecision(data map[string]any) string {
	simulation, _ := data["simulation"].(map[string]any)
	switch {
	case data["status"] == "signature_required":
		return "signature_required"
	case data["status"] == "prepared" && simulation["status"] == "success":
		return "approved"
	case data["status"] == "simulation_unavailable" && simulation["status"] == "unavailable":
		return "unsimulated"
	}
	return "rejected"
}

// sign builds an exchange whose proof signs data, so a test controls every response field.
func (s responseSigner) sign(t *testing.T, intent CalldataIntent, path string, data map[string]any) ActionResponseInput {
	t.Helper()
	return s.signBody(t, intent, path, map[string]any{"data": data})
}

// signBody signs a response whose body is the given top-level object, such as data with a deprecation notice.
func (s responseSigner) signBody(t *testing.T, intent CalldataIntent, path string, response map[string]any) ActionResponseInput {
	t.Helper()
	data, _ := response["data"].(map[string]any)
	encode := func(value any) string {
		raw, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		return base64.RawURLEncoding.EncodeToString(raw)
	}
	digest := func(body []byte) string {
		sum := sha256.Sum256(body)
		return base64.RawURLEncoding.EncodeToString(sum[:])
	}
	requestBody := []byte("{}")
	body, err := json.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	signingInput := encode(map[string]any{"alg": "ML-DSA-65", "typ": "morpho-action-proof+jwt", "kid": "test-actions"}) + "." +
		encode(map[string]any{
			"iss": "https://api.morpho.org/v0/actions", "aud": "morpho-actions-client", "sub": "action-response",
			"iat": responseNow, "exp": responseNow + 60, "request_id": "req_1",
			"action_id": data["action_id"], "action": data["action"], "decision": responseDecision(data),
			"api_version": ActionsAPIVersion,
			"request": map[string]any{
				"method": "POST", "target": path, "content_type": "application/json", "body_sha256": digest(requestBody),
			},
			"response": map[string]any{"status": 200, "content_type": "application/json", "body_sha256": digest(body)},
		})
	signature, err := s.key.SignDeterministic([]byte(signingInput), nil)
	if err != nil {
		t.Fatal(err)
	}
	header := http.Header{}
	header.Set("Content-Type", "application/json")
	header.Set("X-Request-Id", "req_1")
	header.Set("Morpho-Action-Proof", signingInput+"."+base64.RawURLEncoding.EncodeToString(signature))
	now := float64(responseNow)
	return ActionResponseInput{
		Intent:   intent,
		Request:  ActionProofRequest{Method: "POST", Path: path, ContentType: "application/json", Body: requestBody},
		Response: ActionResponse{Status: 200, Header: header, Body: body},
		JWKS:     s.jwks,
		Now:      &now,
	}
}

func approvedResponseData(t *testing.T) (map[string]any, string) {
	t.Helper()
	input := vectorResponseInput(t, "approved_prepared_success")
	var body struct{ Data map[string]any }
	if err := json.Unmarshal(input.Response.Body, &body); err != nil {
		t.Fatal(err)
	}
	body.Data["expires_at"] = responseNow + 600
	return body.Data, input.Request.Path
}

// actionResponse.test.ts: the approved vector returns its checked calls and data without calls or
// signatures, with headers read case-insensitively.
func TestActionResponseApproved(t *testing.T) {
	input := vectorResponseInput(t, "approved_prepared_success")
	calls := proofResponseCalls(t, ActionProofInput{Response: ActionProofResponse{Body: input.Response.Body}})
	result, err := VerifyActionResponse(input)
	if err != nil || result.Decision != "approved" || len(result.Calls) != len(calls) {
		t.Fatalf("decision %q, %d calls: %v", result.Decision, len(result.Calls), err)
	}
	for i := range calls {
		if result.Calls[i].Call != calls[i] {
			t.Fatalf("call %d did not match", i)
		}
	}
	if _, ok := result.Data["calls"]; ok {
		t.Fatal("data exposes calls")
	}
	if _, ok := result.Data["signatures"]; ok {
		t.Fatal("data exposes signatures")
	}
	if _, ok := result.Data["simulation"].(map[string]any); !ok {
		t.Fatal("data lost the authenticated simulation")
	}
	var signed struct {
		Data struct {
			ExpiresAt json.Number `json:"expires_at"`
		}
	}
	if err := json.Unmarshal(input.Response.Body, &signed); err != nil {
		t.Fatal(err)
	}
	if got := result.Data["expires_at"]; got != signed.Data.ExpiresAt {
		t.Fatalf("expires_at %v, signed %v", got, signed.Data.ExpiresAt)
	}
	static, err := VerifyCalldata(proofVaultIntent(), calls)
	if err != nil || !reflect.DeepEqual(static, result.Calls) {
		t.Fatalf("response and static paths differ: %v", err)
	}
}

// actionResponse.test.ts: non-approved decisions expose no calls, even when the signed body has some.
func TestActionResponseNoCalls(t *testing.T) {
	for name, decision := range map[string]string{"rejected_simulation_failed": "rejected", "unsimulated_calldata": "unsimulated"} {
		t.Run(name, func(t *testing.T) {
			result, err := VerifyActionResponse(vectorResponseInput(t, name))
			if err != nil || result.Decision != decision || result.Calls != nil || result.Data["action_id"] == nil {
				t.Fatalf("decision %q, calls %v: %v", result.Decision, result.Calls, err)
			}
			if _, ok := result.Data["calls"]; ok {
				t.Fatal("data exposes calls")
			}
		})
	}
	data, path := approvedResponseData(t)
	data["status"] = "simulation_unavailable"
	data["simulation"] = map[string]any{"status": "unavailable"}
	result, err := VerifyActionResponse(newResponseSigner(t).sign(t, proofVaultIntent(), path, data))
	if err != nil || result.Decision != "unsimulated" || result.Calls != nil {
		t.Fatalf("decision %q, calls %v: %v", result.Decision, result.Calls, err)
	}
	if _, ok := result.Data["calls"]; ok {
		t.Fatal("data exposes calls")
	}
}

// actionResponse.test.ts: a Midnight withdraw answered on the withdraw route as a face-value redeem.
func TestActionResponseMidnightWithdrawRedeem(t *testing.T) {
	vector := loadVectors[MidnightMarketIntent](t, "midnight-vectors.json")["redeem_exactUnits"]
	withdraw := vector.Intent
	withdraw.Action = "midnight.withdraw"
	withdraw.Guard = &MidnightGuard{Type: "max_units", Value: withdraw.Amount.Value}
	path := "/v0/actions/midnight/markets/1:" + withdraw.Market + "/withdraw"
	calls := make([]any, len(vector.Calls))
	for i, call := range vector.Calls {
		calls[i] = map[string]any{"id": call.ID, "kind": call.Kind, "to": call.To, "data": call.Data, "value": call.Value}
	}
	data := map[string]any{
		"action": "midnight.redeem", "action_id": "act_1", "account": withdraw.Account, "chain_id": 1,
		"expires_at": responseNow + 600, "status": "prepared", "simulation": map[string]any{"status": "success"},
		"calls": calls,
	}
	signer := newResponseSigner(t)
	result, err := VerifyActionResponse(signer.sign(t, withdraw, path, data))
	if err != nil || result.Decision != "approved" {
		t.Fatalf("decision %q: %v", result.Decision, err)
	}
	exactUnits := withdraw
	exactUnits.Amount = Amount{Unit: "units", Value: withdraw.Amount.Value}
	exactUnits.Guard = &MidnightGuard{Type: "min_assets", Value: withdraw.Amount.Value}
	result, err = VerifyActionResponse(signer.sign(t, exactUnits, path, data))
	if err != nil || result.Decision != "approved" {
		t.Fatalf("exact units: decision %q: %v", result.Decision, err)
	}
	_, err = VerifyActionResponse(signer.sign(t, withdraw, strings.Replace(path, "/withdraw", "/redeem", 1), data))
	requireError[*CalldataCallError](t, err, "response.action", nil)
	referred := withdraw
	referred.ReferralFee = &ReferralFee{BPS: 10, Recipient: withdraw.Account}
	unguarded := withdraw
	unguarded.Guard = nil
	unbinding := withdraw
	unbinding.Guard = &MidnightGuard{Type: "min_assets", Value: withdraw.Amount.Value}
	for name, unbound := range map[string]MidnightMarketIntent{"referral fee": referred, "no guard": unguarded, "non-binding guard": unbinding} {
		t.Run(name, func(t *testing.T) {
			_, err := VerifyActionResponse(signer.sign(t, unbound, path, data))
			requireError[*CalldataCallError](t, err, "response.action", nil)
		})
	}
}

// actionResponse.test.ts: every rejected shared vector, a missing header, a tampered body and an
// untrusted key fail as proof errors.
func TestActionResponseProofErrors(t *testing.T) {
	vectors, jwks := proofVectors(t)
	for _, vector := range vectors {
		if vector.Expected.Accepted {
			continue
		}
		t.Run(vector.Name, func(t *testing.T) {
			_, err := VerifyActionResponse(vector.responseInput(t, jwks))
			var typed *CalldataProofError
			if !errors.As(err, &typed) {
				t.Fatalf("expected proof error, got %v", err)
			}
		})
	}
	data, path := approvedResponseData(t)
	signed := newResponseSigner(t).sign(t, proofVaultIntent(), path, data)

	missing := signed
	missing.Response.Header = signed.Response.Header.Clone()
	missing.Response.Header.Del("Morpho-Action-Proof")
	_, err := VerifyActionResponse(missing)
	requireError[*CalldataProofError](t, err, "proof.header", nil)

	calls, _ := data["calls"].([]any)
	first, _ := calls[0].(map[string]any)
	tamperedCall := map[string]any{}
	for key, value := range first {
		tamperedCall[key] = value
	}
	tamperedCall["to"] = "0x0000000000000000000000000000000000000001"
	tamperedData := map[string]any{}
	for key, value := range data {
		tamperedData[key] = value
	}
	tamperedData["calls"] = append([]any{tamperedCall}, calls[1:]...)
	body, err := json.Marshal(map[string]any{"data": tamperedData})
	if err != nil {
		t.Fatal(err)
	}
	tampered := signed
	tampered.Response.Body = body
	_, err = VerifyActionResponse(tampered)
	requireError[*CalldataProofError](t, err, "proof.exchange", nil)

	untrusted := signed
	untrusted.JWKS = json.RawMessage(`{"keys":[]}`)
	_, err = VerifyActionResponse(untrusted)
	requireError[*CalldataProofError](t, err, "proof.jwks", nil)
}

// actionResponse.test.ts: a response for another action, chain or account, or with an invalid
// expiry, malformed calls or a call beyond the intent fails.
func TestActionResponseBinding(t *testing.T) {
	approved := vectorResponseInput(t, "approved_prepared_success")
	otherAction := proofVaultIntent()
	otherAction.Action = "vault_v2.withdraw"
	otherChain := proofVaultIntent()
	otherChain.ChainID = 1
	otherAccount := proofVaultIntent()
	otherAccount.Account = "0x0000000000000000000000000000000000000001"
	for name, tt := range map[string]struct {
		intent VaultCalldataIntent
		check  func(*testing.T, error)
	}{
		"action":  {otherAction, func(t *testing.T, err error) { requireError[*CalldataCallError](t, err, "response.action", nil) }},
		"chain":   {otherChain, func(t *testing.T, err error) { requireError[*CalldataChainError](t, err, "response.chain_id", nil) }},
		"account": {otherAccount, func(t *testing.T, err error) { requireError[*CalldataRecipientError](t, err, "response.account", nil) }},
	} {
		t.Run(name, func(t *testing.T) {
			input := approved
			input.Intent = tt.intent
			_, err := VerifyActionResponse(input)
			tt.check(t, err)
		})
	}

	signer := newResponseSigner(t)
	data, path := approvedResponseData(t)
	with := func(key string, value any) ActionResponseInput {
		changed := map[string]any{}
		for k, v := range data {
			changed[k] = v
		}
		if value == nil {
			delete(changed, key)
		} else {
			changed[key] = value
		}
		return signer.sign(t, proofVaultIntent(), path, changed)
	}
	for _, expiresAt := range []any{responseNow, responseNow - 1, nil, responseNow + 0.5} {
		_, err := VerifyActionResponse(with("expires_at", expiresAt))
		requireError[*CalldataCallError](t, err, "response.expires_at", nil)
	}
	for _, calls := range []any{nil, "calls", []any{map[string]any{"id": "call_0"}}} {
		_, err := VerifyActionResponse(with("calls", calls))
		requireError[*CalldataCallError](t, err, "response.calls", nil)
	}
	_, err := VerifyActionResponse(with("chain_id", "8453"))
	requireError[*CalldataChainError](t, err, "response.chain_id", nil)

	larger := signer.sign(t, proofVaultIntent(), path, data)
	intent := proofVaultIntent()
	intent.Amount.Value = "999999"
	larger.Intent = intent
	_, err = VerifyActionResponse(larger)
	var amount *CalldataAmountError
	if !errors.As(err, &amount) {
		t.Fatalf("expected amount error, got %v", err)
	}

}

// actionResponse.test.ts: every decision fails as a proof error when its signature is invalid.
func TestActionResponseInvalidSignature(t *testing.T) {
	for _, name := range []string{"approved_prepared_success", "signature_required", "unsimulated_calldata", "rejected_simulation_failed"} {
		t.Run(name, func(t *testing.T) {
			input := vectorResponseInput(t, name)
			input.Response.Header = input.Response.Header.Clone()
			proof := input.Response.Header.Get("Morpho-Action-Proof")
			flipped := "A"
			if strings.HasSuffix(proof, "A") {
				flipped = "B"
			}
			input.Response.Header.Set("Morpho-Action-Proof", proof[:len(proof)-1]+flipped)
			_, err := VerifyActionResponse(input)
			requireError[*CalldataProofError](t, err, "proof.signature", nil)
		})
	}
}

// actionResponse.test.ts: a Midnight withdraw answered as a redeem without an amount unit is an amount error.
func TestActionResponseMidnightWithdrawWithoutAmount(t *testing.T) {
	vector := loadVectors[MidnightMarketIntent](t, "midnight-vectors.json")["redeem_exactUnits"]
	withdraw := vector.Intent
	withdraw.Action = "midnight.withdraw"
	withdraw.Amount = Amount{}
	data := map[string]any{
		"action": "midnight.redeem", "action_id": "act_1", "account": withdraw.Account, "chain_id": 1,
		"expires_at": responseNow + 600, "status": "prepared", "simulation": map[string]any{"status": "success"},
		"calls": []any{},
	}
	path := "/v0/actions/midnight/markets/1:" + withdraw.Market + "/withdraw"
	_, err := VerifyActionResponse(newResponseSigner(t).sign(t, withdraw, path, data))
	requireError[*CalldataAmountError](t, err, "amount.unit", nil)
}

// A caller-supplied registry reaches the call checks: an empty one supports no chain.
func TestActionResponseRegistry(t *testing.T) {
	input := vectorResponseInput(t, "approved_prepared_success")
	input.Registry = &Registry{chains: map[uint64]Deployment{}}
	_, err := VerifyActionResponse(input)
	var chain *CalldataChainError
	if !errors.As(err, &chain) || chain.Field != "chain_id" {
		t.Fatalf("expected chain_id error from the custom registry, got %v", err)
	}
}

// actionResponse.test.ts: the signed deprecation notice is returned, or nil on a current version.
func TestActionResponseDeprecation(t *testing.T) {
	data, path := approvedResponseData(t)
	signer := newResponseSigner(t)
	notice := ActionsDeprecation{Version: "2026-12-16", Replacement: "2027-03-01", SunsetAt: "2027-06-01T00:00:00Z"}
	notice.MinVerifier.TS = "1.0.0"
	notice.MinVerifier.Go = "v1.0.0"
	result, err := VerifyActionResponse(signer.signBody(t, proofVaultIntent(), path, map[string]any{"data": data, "deprecation": notice}))
	if err != nil || result.Deprecation == nil || *result.Deprecation != notice {
		t.Fatalf("deprecation %+v: %v", result.Deprecation, err)
	}
	result, err = VerifyActionResponse(signer.sign(t, proofVaultIntent(), path, data))
	if err != nil || result.Deprecation != nil {
		t.Fatalf("deprecation %+v: %v", result.Deprecation, err)
	}
}

// actionResponse.test.ts: an approved response with signature requests returns data without them.
func TestActionResponseApprovedWithSignatures(t *testing.T) {
	data, path := approvedResponseData(t)
	data["signatures"] = []any{map[string]any{"id": "signature_0"}}
	result, err := VerifyActionResponse(newResponseSigner(t).sign(t, proofVaultIntent(), path, data))
	if err != nil || result.Decision != "approved" {
		t.Fatalf("decision %q: %v", result.Decision, err)
	}
	if _, ok := result.Data["signatures"]; ok {
		t.Fatal("data exposes signatures")
	}
}
