package calldataverifier

import (
	"bytes"
	"encoding/json"
	"math"
	"net/http"
	"regexp"
	"strings"
)

// ActionResponseInput is one Actions API exchange to verify with its trusted
// context: the intent built from what the user approved, the request as sent,
// the response as received, the trusted JWKS JSON and the current Unix time in
// seconds.
type ActionResponseInput struct {
	Intent   CalldataIntent
	Request  ActionProofRequest
	Response ActionResponse
	JWKS     json.RawMessage
	Now      *float64
	// Issuer overrides the trusted issuer, https://api.morpho.org/v0/actions.
	Issuer *string
	// Registry replaces the shipped registry, as in VerifyOptions, for the call
	// checks and for the permit spender, Blue contract and authorization
	// operator a signature request must name.
	Registry *Registry
}

// ActionResponse is the HTTP response status, headers and body bytes after
// HTTP decompression, before JSON parsing.
type ActionResponse struct {
	Status int
	Header http.Header
	Body   []byte
}

// ActionResponseVerification is the result of VerifyActionResponse. Decision
// is the decision Morpho signed: "approved", "signature_required",
// "unsimulated" or "rejected". Calls holds the checked calls of an approved
// response, in transaction order, and is nil for any other decision.
// Signatures holds the checked signature requests of a signature_required
// response, in response order, and is nil for any other decision. Data is the
// authenticated response data without its calls and signatures: only Calls
// may be sent to a wallet and only Signatures' typed data may be signed.
// Deprecation is the signed sunset notice read from the same authenticated
// body, or nil on a current API version: warn with it without parsing the
// response.
type ActionResponseVerification struct {
	Decision    string
	Calls       []DecodedCalldataCall
	Signatures  []ActionSignatureRequest
	Data        map[string]any
	Deprecation *ActionsDeprecation
}

var midnightWithdrawPath = regexp.MustCompile(`^/v0/actions/midnight/markets/[^/]+/withdraw$`)

// VerifyActionResponse verifies a signed action decision of the Actions API
// before an app acts on it; handle unsigned HTTP errors, such as a 410 or a
// 422, before calling it. It authenticates the
// Morpho-Action-Proof against the trusted JWKS and the exact exchange, requires
// the signed action, chain_id and account to match the intent, and for an
// approved response requires an unexpired expires_at and checks every call
// against the intent. For a signature_required response it requires an
// unexpired expires_at and a nonempty continuation string, and checks every
// EIP-712 request: a Permit on the
// intent's chain, owned by the intent's account, for the token or vault the
// action funds and the registered bundle it targets, with a value the intent
// bounds; or a Blue Authorization granting BlueBundlesV1. Deadlines must be
// after Now and at most the response's expires_at and the intent's ExpiresAt,
// when set. A Blue permit needs the intent's
// MarketParams. unsimulated and rejected responses return no calls and no
// signature requests. Data fields that calldata and intent cannot prove, such as
// simulation results and resolved funding, are authenticated but not compared
// with the intent. It is pure and synchronous: fetch the JWKS from the trusted
// Actions origin and simulate before signing.
func VerifyActionResponse(input ActionResponseInput) (ActionResponseVerification, error) {
	var none ActionResponseVerification
	if isNilIntent(input.Intent) {
		return none, callError("action", nil)
	}
	intent := input.Intent.calldataIntent()
	// One copy of the body is authenticated and read, so a caller's later change can't reach Deprecation.
	body := bytes.Clone(input.Response.Body)
	header := func(name string) string {
		if input.Response.Header == nil {
			return ""
		}
		return input.Response.Header.Get(name)
	}
	data, decision, err := verifyProofExchange(ActionProofInput{
		Header:  header("Morpho-Action-Proof"),
		JWKS:    input.JWKS,
		Request: input.Request,
		Response: ActionProofResponse{
			Status: input.Response.Status, ContentType: header("Content-Type"),
			RequestID: header("X-Request-Id"), Body: body,
		},
		Issuer: input.Issuer,
		Now:    input.Now,
	})
	if err != nil {
		return none, err
	}
	action, actionOK := data["action"].(string)
	if _, ok := data["action_id"].(string); !ok || !actionOK {
		return none, proofError("proof.response", nil)
	}
	bound, err := boundResponseIntent(input.Intent, action, input.Request.Path)
	if err != nil {
		return none, err
	}
	if action != bound.calldataIntent().Action {
		return none, callError("response.action", nil)
	}
	chain, ok := proofNumber(data["chain_id"])
	if !ok || !proofSafeInteger(chain) || intent.ChainID > 1<<53-1 || chain != float64(intent.ChainID) {
		return none, &CalldataChainError{detail("response.chain_id", nil, nil)}
	}
	account, _ := data["account"].(string)
	if !validAddress(account) || !validAddress(intent.Account) || !strings.EqualFold(account, intent.Account) {
		return none, &CalldataRecipientError{detail("response.account", nil, nil)}
	}
	// Calls and signature requests leave only through the checked fields, never through Data.
	deprecation := ReadActionsDeprecation(body)
	authenticated := make(map[string]any, len(data))
	for key, value := range data {
		if key != "calls" && key != "signatures" {
			authenticated[key] = value
		}
	}
	switch decision {
	case "unsimulated", "rejected":
		return ActionResponseVerification{Decision: decision, Data: authenticated, Deprecation: deprecation}, nil
	}
	expiresAt, ok := proofNumber(data["expires_at"])
	if !ok || !proofSafeInteger(expiresAt) || expiresAt <= math.Floor(*input.Now) {
		return none, callError("response.expires_at", nil)
	}
	if decision == "signature_required" {
		if continuation, ok := data["continuation"].(string); !ok || continuation == "" {
			return none, callError("response.continuation", nil)
		}
		signatures, err := verifySignatures(bound, data["signatures"], expiresAt, *input.Now, input.Registry)
		if err != nil {
			return none, err
		}
		return ActionResponseVerification{Decision: decision, Signatures: signatures, Data: authenticated, Deprecation: deprecation}, nil
	}
	calls, ok := responseCalls(data["calls"])
	if !ok {
		return none, callError("response.calls", nil)
	}
	decoded, err := verifyCalls(bound, calls, input.Registry, data["estimated_swap"])
	if err != nil {
		return none, err
	}
	return ActionResponseVerification{Decision: decision, Calls: decoded, Data: authenticated, Deprecation: deprecation}, nil
}

func responseCalls(raw any) ([]CalldataCall, bool) {
	items, ok := raw.([]any)
	if !ok {
		return nil, false
	}
	calls := make([]CalldataCall, len(items))
	for i, item := range items {
		call, ok := item.(map[string]any)
		if !ok {
			return nil, false
		}
		fields := []*string{&calls[i].ID, &calls[i].Kind, &calls[i].To, &calls[i].Data, &calls[i].Value}
		for j, name := range []string{"id", "kind", "to", "data", "value"} {
			value, ok := call[name].(string)
			if !ok {
				return nil, false
			}
			*fields[j] = value
		}
	}
	return calls, true
}

// boundResponseIntent verifies a fully liquid exact Midnight withdrawal that
// the API answers on the withdraw route with a redeem at face value as that
// redeem: the requested amount and its absolute guard still bind the encoded
// units. Any other action substitution stays a mismatch.
func boundResponseIntent(intent CalldataIntent, action, path string) (CalldataIntent, error) {
	var withdraw MidnightMarketIntent
	switch i := intent.(type) {
	case MidnightMarketIntent:
		withdraw = i
	case *MidnightMarketIntent:
		withdraw = *i
	default:
		return intent, nil
	}
	if action != "midnight.redeem" || withdraw.Action != "midnight.withdraw" {
		return intent, nil
	}
	unit := withdraw.Amount.Unit
	if unit != "all" && unit != "units" && unit != "assets" {
		return nil, &CalldataAmountError{detail("amount.unit", nil, nil)}
	}
	guard := withdraw.Guard
	if withdraw.ReferralFee == nil && guard != nil &&
		((unit == "assets" && guard.Type == "max_units") || (unit == "units" && guard.Type == "min_assets")) &&
		midnightWithdrawPath.MatchString(path) {
		withdraw.Action = action
		return withdraw, nil
	}
	return intent, nil
}
