package calldataverifier

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"

	"github.com/ethereum/go-ethereum/common"
)

// CalldataCall is an Actions API call in transaction order.
type CalldataCall struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"`
	To    string `json:"to"`
	Data  string `json:"data"`
	Value string `json:"value"`
}

// UnmarshalJSON rejects absent or non-string call IDs and kinds.
func (c *CalldataCall) UnmarshalJSON(data []byte) error {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil || fields == nil {
		return callError("calls", nil)
	}
	var id, kind *string
	if err := json.Unmarshal(fields["id"], &id); err != nil || id == nil {
		return callError("id", nil)
	}
	call := CalldataCall{ID: *id}
	if err := json.Unmarshal(fields["kind"], &kind); err != nil || kind == nil {
		return callError("kind", &call)
	}
	call.Kind = *kind
	for _, field := range []struct {
		name  string
		value *string
	}{{"to", &call.To}, {"data", &call.Data}, {"value", &call.Value}} {
		if raw := fields[field.name]; raw != nil {
			if err := json.Unmarshal(raw, field.value); err != nil {
				return err
			}
		}
	}
	*c = call
	return nil
}

// DecodedCalldataCall contains the checked call, ABI arguments, and checked children.
type DecodedCalldataCall struct {
	Call         CalldataCall          `json:"call"`
	FunctionName string                `json:"functionName"`
	Args         []any                 `json:"args"`
	Calls        []DecodedCalldataCall `json:"calls,omitempty"`
}

// CommonIntent is the caller's chain, account, and fee policy.
type CommonIntent struct {
	Action         string `json:"action"`
	ChainID        uint64 `json:"chain_id"`
	Account        string `json:"account"`
	MaxFeeBPS      int    `json:"max_fee_bps"`
	CalldataOrigin string `json:"calldata_origin,omitempty"`
	invalidVault   bool
	// unsupportedLimit names a limit the JSON set that the intent's type cannot carry.
	unsupportedLimit string
}

// Amount specifies a unit and, except for "all", a decimal integer.
type Amount struct {
	Unit  string `json:"unit"`
	Value string `json:"value,omitempty"`
}

// Funding describes permitted funding and the caller's native value limit.
type Funding struct {
	Type            string `json:"type"`
	MaxNativeAssets string `json:"max_native_assets,omitempty"`
}

// ReferralFee specifies the maximum referral fee and its intended recipient.
type ReferralFee struct {
	BPS        int    `json:"bps"`
	Recipient  string `json:"recipient"`
	missingBPS bool
}

// MarshalJSON preserves the distinction between a missing fee cap and zero.
func (r ReferralFee) MarshalJSON() ([]byte, error) {
	var bps *int
	if !r.missingBPS {
		bps = &r.BPS
	}
	return json.Marshal(struct {
		BPS       *int   `json:"bps,omitempty"`
		Recipient string `json:"recipient"`
	}{bps, r.Recipient})
}

// UnmarshalJSON distinguishes a missing or null bps from an explicit zero.
func (r *ReferralFee) UnmarshalJSON(data []byte) error {
	var decoded struct {
		BPS       *int   `json:"bps"`
		Recipient string `json:"recipient"`
	}
	if err := json.Unmarshal(exactJSONFields(data, reflect.TypeOf(decoded)), &decoded); err != nil {
		return err
	}
	*r = ReferralFee{Recipient: decoded.Recipient, missingBPS: decoded.BPS == nil}
	if decoded.BPS != nil {
		r.BPS = *decoded.BPS
	}
	return nil
}

// VaultCalldataIntent describes a Vault V1 or V2 action. Asset must come from
// a trusted source independent of the calldata response.
type VaultCalldataIntent struct {
	CommonIntent
	Vault         string       `json:"vault"`
	Asset         string       `json:"asset"`
	Amount        Amount       `json:"amount"`
	Funding       *Funding     `json:"funding,omitempty"`
	ReferralFee   *ReferralFee `json:"referral_fee,omitempty"`
	ExpiresAt     *uint64      `json:"expires_at,omitempty"`
	SignatureMode string       `json:"signature_mode,omitempty"`
	SlippageBPS   *int         `json:"slippage_bps,omitempty"`
	MaxPenaltyBPS *int         `json:"max_penalty_bps,omitempty"`
	Market        string       `json:"market,omitempty"`

	// MaxSharePrice is the highest share price a deposit may accept, and
	// MinSharePrice the lowest an exact-asset force withdrawal may accept: nonzero
	// RAY-scaled decimal strings below uint256-max, derived from trusted vault
	// data and never from the response. Nil leaves the encoded price unbounded.
	// Either one on another action is refused.
	MaxSharePrice *string `json:"max_share_price,omitempty"`
	MinSharePrice *string `json:"min_share_price,omitempty"`

	// ForceDeallocatePenalties are the vault's penalties the caller read onchain.
	// When set, every adapter an in-kind redemption or an "all" force withdrawal
	// exits must be listed at a rate of at most MaxPenaltyBPS, which is then required.
	// Refused on another action.
	ForceDeallocatePenalties []ForceDeallocatePenalty `json:"force_deallocate_penalties,omitzero"`

	// MaxApprovalAssets caps the ERC-20 approval of a deposit: a nonzero decimal
	// string below uint256-max in base units. Nil accepts any larger approval.
	// Refused on another action.
	MaxApprovalAssets *string `json:"max_approval_assets,omitempty"`

	// MinShares is the fewest vault shares a withdrawal or force withdrawal of
	// "all" may redeem, read from the account's own balance and never from the
	// response. A force withdrawal burns penalty shares first, so its floor is the
	// balance net of them. Refused on another amount or action.
	MinShares *string `json:"min_shares,omitempty"`

	// ExitAdapter is the vault adapter the user chose for an exact-asset force
	// withdrawal; a call that exits another one is refused. Refused on another action.
	ExitAdapter *string `json:"exit_adapter,omitempty"`
}

// ForceDeallocatePenalty is the WAD-scaled forceDeallocatePenalty of one vault
// adapter, as a decimal string.
type ForceDeallocatePenalty struct {
	Adapter string `json:"adapter"`
	Penalty string `json:"penalty"`
}

// CalldataIntent is the original request augmented with a chain and fee policy.
type CalldataIntent interface {
	calldataIntent() CommonIntent
}

func (i VaultCalldataIntent) calldataIntent() CommonIntent { return i.CommonIntent }

// UnmarshalJSON reads the exact Actions API field names.
func (i *VaultCalldataIntent) UnmarshalJSON(data []byte) error {
	type fields VaultCalldataIntent
	raw, err := decodeIntent(data, (*fields)(i), &i.CommonIntent)
	if err != nil {
		return err
	}
	// A null limit is an unusable one, not an omitted one.
	for name, field := range map[string]**string{
		"max_share_price":     &i.MaxSharePrice,
		"min_share_price":     &i.MinSharePrice,
		"max_approval_assets": &i.MaxApprovalAssets,
		"min_shares":          &i.MinShares,
		"exit_adapter":        &i.ExitAdapter,
	} {
		if string(raw[name]) == "null" {
			*field = new(string)
		}
	}
	if string(raw["force_deallocate_penalties"]) == "null" {
		i.ForceDeallocatePenalties = []ForceDeallocatePenalty{}
	}
	if string(raw["expires_at"]) == "null" {
		i.ExpiresAt = new(uint64)
	}
	return nil
}

// VerifyOptions provides caller-owned verification configuration.
type VerifyOptions struct {
	Registry *Registry
	Proof    *ActionProofInput
}

// VerifyCalldata checks ordered Actions API calls against an independently
// retained intent, without simulation, network access, or input mutation.
// When Proof is supplied, it authenticates the calls before the static checks.
//
// Deprecated: Use VerifyActionResponse, which also authenticates the response
// for every decision and binds it to the intent. VerifyCalldata is removed at
// the next major version.
func VerifyCalldata(intent CalldataIntent, calls []CalldataCall, options ...VerifyOptions) ([]DecodedCalldataCall, error) {
	if len(options) > 1 {
		return nil, callError("options", nil)
	}
	if isNilIntent(intent) {
		return nil, callError("action", nil)
	}
	var registry *Registry
	if len(options) != 0 {
		registry = options[0].Registry
		if options[0].Proof != nil {
			var err error
			calls, err = authenticateCalls(*options[0].Proof, calls, intent.calldataIntent().ChainID)
			if err != nil {
				return nil, err
			}
		}
	}
	return verifyCalls(intent, calls, registry, nil)
}

func isNilIntent(intent CalldataIntent) bool {
	return intent == nil || (reflect.ValueOf(intent).Kind() == reflect.Pointer && reflect.ValueOf(intent).IsNil())
}

// verifyCalls checks calls against intent. estimatedSwap is the estimated_swap
// field of the authenticated response the calls come from, or nil.
func verifyCalls(intent CalldataIntent, calls []CalldataCall, registry *Registry, estimatedSwap any) ([]DecodedCalldataCall, error) {
	commonIntent := intent.calldataIntent()
	var first *CalldataCall
	if len(calls) != 0 {
		first = &calls[0]
	}
	chains := defaultSnapshot.Deployments
	if registry != nil && registry.chains != nil {
		chains = registry.chains
	}
	chain, ok := chains[commonIntent.ChainID]
	if commonIntent.ChainID == 0 || commonIntent.ChainID > 1<<53-1 {
		return nil, &CalldataChainError{detail("chain_id", first, nil)}
	}
	if !ok {
		cause := fmt.Errorf("unsupported chain ID %d", commonIntent.ChainID)
		return nil, &CalldataChainError{detail("chain_id", first, cause)}
	}
	if !nonzeroAddress(commonIntent.Account) {
		return nil, &CalldataRecipientError{detail("account", first, nil)}
	}
	if invalidIntentVault(intent) {
		return nil, &CalldataTargetError{detail("vault", first, nil)}
	}
	vault, adapter := vaultIntents(intent)
	if commonIntent.MaxFeeBPS < 0 || commonIntent.MaxFeeBPS > 10_000 {
		return nil, &CalldataFeeError{detail("max_fee_bps", first, nil)}
	}
	for i := range calls {
		if !nonzeroAddress(calls[i].To) {
			return nil, &CalldataTargetError{detail("to", &calls[i], nil)}
		}
	}
	if err := carriedLimits(commonIntent, lastCall(calls)); err != nil {
		return nil, err
	}
	if vault != nil {
		return verifyVault(*vault, calls, chain)
	}
	if adapter != nil {
		return verifyMidnightAdapter(*adapter, calls, chain)
	}
	switch i := intent.(type) {
	case VaultMidnightIntent:
		return verifyVaultMidnight(i, calls, chain)
	case *VaultMidnightIntent:
		return verifyVaultMidnight(*i, calls, chain)
	case BlueCalldataIntent:
		return verifyBlue(i, calls, chain)
	case *BlueCalldataIntent:
		return verifyBlue(*i, calls, chain)
	case BlueLeverageCalldataIntent:
		return verifyBlueLeverage(i, calls, chain)
	case *BlueLeverageCalldataIntent:
		return verifyBlueLeverage(*i, calls, chain)
	case BlueLeverageRequestIntent:
		return verifyBlueLeverageRequest(i, calls, chain, estimatedSwap)
	case *BlueLeverageRequestIntent:
		return verifyBlueLeverageRequest(*i, calls, chain, estimatedSwap)
	case MidnightMarketIntent:
		return verifyMidnight(i, calls, chain)
	case *MidnightMarketIntent:
		return verifyMidnight(*i, calls, chain)
	case MidnightTakeIntent:
		return verifyMidnightTake(i, calls, chain)
	case *MidnightTakeIntent:
		return verifyMidnightTake(*i, calls, chain)
	case MidnightOfferManagementIntent:
		return verifyMidnightOffer(i, calls, chain)
	case *MidnightOfferManagementIntent:
		return verifyMidnightOffer(*i, calls, chain)
	case MidnightRollingIntent:
		return verifyMidnightRolling(i, calls, chain)
	case *MidnightRollingIntent:
		return verifyMidnightRolling(*i, calls, chain)
	}
	return nil, callError("action", first)
}

func validAddress(s string) bool {
	return len(s) == 42 && strings.HasPrefix(s, "0x") && common.IsHexAddress(s)
}

func nonzeroAddress(s string) bool {
	return validAddress(s) && common.HexToAddress(s) != (common.Address{})
}

type errorDetail struct {
	Field  string
	CallID *string
	cause  error
}

func detail(field string, call *CalldataCall, cause error) errorDetail {
	e := errorDetail{Field: field, cause: cause}
	if call != nil {
		id := call.ID
		e.CallID = &id
	}
	return e
}

func (e errorDetail) Error() string {
	if e.CallID == nil {
		return fmt.Sprintf("Cannot verify \"%s\". Check the original intent and supplied calls.", e.Field)
	}
	return fmt.Sprintf("Cannot verify \"%s\" in call \"%s\". Do not sign this call.", e.Field, *e.CallID)
}

func (e errorDetail) Unwrap() error { return e.cause }

func (e errorDetail) location() errorDetail { return e }

// CalldataChainError means the intended chain has no usable registry entry.
type CalldataChainError struct{ errorDetail }

// CalldataTargetError means a target or market is not the intended one.
type CalldataTargetError struct{ errorDetail }

// CalldataDecodeError means the bytes are not canonical for the expected ABI.
type CalldataDecodeError struct{ errorDetail }

// CalldataCallError means a call or action is missing, unexpected, or out of order.
type CalldataCallError struct{ errorDetail }

// CalldataAmountError means a transaction amount differs from the intent.
type CalldataAmountError struct{ errorDetail }

// CalldataRecipientError means an owner or recipient differs from the intent.
type CalldataRecipientError struct{ errorDetail }

// CalldataFeeError means the fee or its recipient is not authorized.
type CalldataFeeError struct{ errorDetail }

// CalldataUnsupportedError means an action variant cannot be checked locally.
type CalldataUnsupportedError struct{ errorDetail }

// CalldataProofError means an Actions API proof is invalid or does not authorize the calls.
type CalldataProofError struct{ errorDetail }

func callError(field string, call *CalldataCall) error {
	return &CalldataCallError{detail(field, call, nil)}
}

func vaultIntents(intent CalldataIntent) (vault *VaultCalldataIntent, adapter *MidnightAdapterIntent) {
	switch i := intent.(type) {
	case VaultCalldataIntent:
		vault = &i
	case *VaultCalldataIntent:
		vault = i
	case MidnightAdapterIntent:
		adapter = &i
	case *MidnightAdapterIntent:
		adapter = i
	}
	return vault, adapter
}

// invalidIntentVault reports an intent vault that is malformed or the zero address.
func invalidIntentVault(intent CalldataIntent) bool {
	vault, adapter := vaultIntents(intent)
	return intent.calldataIntent().invalidVault || (vault != nil && !nonzeroAddress(vault.Vault)) ||
		(adapter != nil && adapter.Vault != "" && !nonzeroAddress(adapter.Vault))
}
