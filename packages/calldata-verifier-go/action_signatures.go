package calldataverifier

import (
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/ethereum/go-ethereum/common"
)

// BlueMarketParams are the trusted parameters of a Blue intent's market, as
// the Actions API names them. Lltv is WAD-scaled, as a decimal string.
type BlueMarketParams struct {
	LoanToken       string `json:"loan_token"`
	CollateralToken string `json:"collateral_token"`
	Oracle          string `json:"oracle"`
	Irm             string `json:"irm"`
	Lltv            string `json:"lltv"`
}

// TypedDataField is one field of an EIP-712 struct type.
type TypedDataField struct {
	Name string
	Type string
}

// SignatureDomain is the EIP-712 domain of a checked signature request. Name,
// Version and Salt are nil when the request omits them.
type SignatureDomain struct {
	Name              *string
	Version           *string
	ChainID           uint64
	VerifyingContract string
	Salt              *string
}

// SignatureTypedData is the EIP-712 typed data of a checked signature request.
// Message holds addresses as strings, unsigned integers as *big.Int and
// isAuthorized as a bool.
type SignatureTypedData struct {
	Domain      SignatureDomain
	Types       map[string][]TypedDataField
	PrimaryType string
	Message     map[string]any
}

// ActionSignatureRequest is a signature request of a signature_required
// response that passed every signature rule. Kind is "permit" (EIP-2612) or
// "authorization" (a Morpho Blue Authorization for BlueBundlesV1).
type ActionSignatureRequest struct {
	ID        string
	Kind      string
	TypedData SignatureTypedData
}

var (
	permitFields = []TypedDataField{
		{"owner", "address"}, {"spender", "address"}, {"value", "uint256"}, {"nonce", "uint256"}, {"deadline", "uint256"},
	}
	authorizationFields = []TypedDataField{
		{"authorizer", "address"}, {"authorized", "address"}, {"isAuthorized", "bool"}, {"nonce", "uint256"}, {"deadline", "uint256"},
	}
	domainFieldTypes = map[string]string{
		"name": "string", "version": "string", "chainId": "uint256", "verifyingContract": "address", "salt": "bytes32",
	}
	// BlueBundlesV1 signature authorizations, as the SDK builds them; leverage bundles use calls.
	blueAuthorizationActions = map[string]bool{
		"blue.withdraw": true, "blue.withdraw_collateral": true, "blue.borrow": true, "blue.repay": true, "blue.refinance": true,
	}
	// actionAmountUnits maps each signing action to the units its call rule
	// accepts for Amount; a refinance carries no amount.
	actionAmountUnits = map[string][]string{
		"vault_v1.deposit": {"assets"}, "vault_v2.deposit": {"assets"},
		"vault_v1.withdraw": positionUnits, "vault_v2.withdraw": positionUnits,
		"vault_v2.force_withdraw": {"assets", "all"}, "vault_v2.redeem_in_kind": {"assets"},
		"blue.supply": {"assets"}, "blue.supply_collateral": {"assets"}, "blue.borrow": {"assets"},
		"blue.withdraw_collateral": {"assets"}, "blue.withdraw": positionUnits, "blue.repay": positionUnits,
		"blue.refinance": {},
	}
	positionUnits  = []string{"assets", "shares", "all"}
	decimalPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,77})$`)
	saltPattern    = regexp.MustCompile(`^0x[0-9a-fA-F]{64}$`)
	// marketHashPattern matches a Morpho Blue market id in any case, as the
	// call rules lowercase the selector before comparing it.
	marketHashPattern = regexp.MustCompile(`(?i)^0x[0-9a-f]{64}$`)
	originPattern     = regexp.MustCompile(`(?i)^0x[0-9a-f]{8}$`)
)

type signatureContext struct {
	intent    CalldataIntent
	chain     Deployment
	now       float64
	expiresAt float64
	id        string
}

func (c signatureContext) call() *CalldataCall { return &CalldataCall{ID: c.id} }

func signatureDecimal(value any) *big.Int {
	s, ok := value.(string)
	if !ok || !decimalPattern.MatchString(s) {
		return nil
	}
	n, _ := new(big.Int).SetString(s, 10)
	if n.Cmp(maxUint256) > 0 {
		return nil
	}
	return n
}

func exactKeys(object map[string]any, keys ...string) bool {
	if len(object) != len(keys) {
		return false
	}
	for _, key := range keys {
		if _, ok := object[key]; !ok {
			return false
		}
	}
	return true
}

// sameAddressString reports whether a is the address b. A zero b, as a
// caller registry may configure, matches nothing: the call checks refuse a
// zero target, so no continuation could use the signature.
func sameAddressString(a any, b string) bool {
	s, ok := a.(string)
	return ok && validAddress(s) && nonzeroAddress(b) && strings.EqualFold(s, b)
}

// assetsAmount reads a trusted intent amount with the call checks' grammar,
// which allows leading zeros.
func assetsAmount(amount *Amount) *big.Int {
	return intentAmount(amount, "assets")
}

// intentAmount reads a trusted intent amount in unit with the call checks'
// grammar, or nil.
func intentAmount(amount *Amount, unit string) *big.Int {
	if amount == nil || amount.Unit != unit {
		return nil
	}
	n, err := readUint(amount.Value, "amount", CalldataCall{})
	if err != nil {
		return nil
	}
	return n
}

func checkedMarketParams(intent BlueCalldataIntent, c signatureContext) (*BlueMarketParams, error) {
	params := intent.MarketParams
	if params == nil {
		return nil, &CalldataUnsupportedError{detail("market_params", c.call(), nil)}
	}
	lltv := signatureDecimal(params.Lltv)
	for _, address := range []string{params.LoanToken, params.CollateralToken, params.Oracle, params.Irm} {
		if !validAddress(address) {
			lltv = nil
		}
	}
	if lltv == nil || !strings.EqualFold(blueMarketID(blueMarketParams{
		LoanToken: common.HexToAddress(params.LoanToken), CollateralToken: common.HexToAddress(params.CollateralToken),
		Oracle: common.HexToAddress(params.Oracle), Irm: common.HexToAddress(params.Irm), Lltv: lltv,
	}), intent.Market) {
		return nil, &CalldataTargetError{detail("market_params", c.call(), nil)}
	}
	return params, nil
}

// repayFeeRate returns the repay fee rate as a WAD fraction: the referral rate
// the repay call rule accepts, capped by MaxFeeBPS. A 100% rate is refused, as
// the call rule refuses it.
func repayFeeRate(intent BlueCalldataIntent, c signatureContext) (*big.Int, error) {
	bps := 0
	if intent.ReferralFee != nil {
		bps = intent.ReferralFee.BPS
		// The same referral rate the repay call rule accepts, checked before MaxFeeBPS caps it.
		if intent.ReferralFee.missingBPS || bps < 0 || bps > 10_000 {
			return nil, &CalldataFeeError{detail("referral_fee.bps", c.call(), nil)}
		}
	}
	if intent.MaxFeeBPS < 0 {
		return nil, &CalldataFeeError{detail("referral_fee.bps", c.call(), nil)}
	}
	bps = min(bps, intent.MaxFeeBPS)
	pct := new(big.Int).Mul(big.NewInt(int64(bps)), big.NewInt(100_000_000_000_000))
	if pct.Cmp(wad) >= 0 {
		return nil, &CalldataFeeError{detail("max_fee_bps", c.call(), nil)}
	}
	// The fee rule refuses any fee without a valid recipient, so only a no-fee repay can follow.
	if intent.ReferralFee == nil || !validAddress(intent.ReferralFee.Recipient) {
		return new(big.Int), nil
	}
	return pct, nil
}

func repayCap(intent BlueCalldataIntent, amount *big.Int, c signatureContext) (*big.Int, error) {
	pct, err := repayFeeRate(intent, c)
	if err != nil {
		return nil, err
	}
	fee := new(big.Int).Div(new(big.Int).Mul(amount, pct), new(big.Int).Sub(wad, pct))
	return fee.Add(fee, amount), nil
}

type permitLeg struct {
	contract, spender string
	shares            bool
	min, max          *big.Int
}

// exitMinimum reads a vault exit amount as its call rule does, and returns the
// least shares a permit must cover.
func exitMinimum(amount Amount, c signatureContext, units ...string) (*big.Int, error) {
	value, err := readAmount(amount, c, "amount", units...)
	if err != nil {
		return nil, err
	}
	// Only an exact-shares withdrawal fixes the shares; other minimums need onchain state.
	if amount.Unit == "shares" {
		return value, nil
	}
	return big.NewInt(1), nil
}

// readAmount reads an intent amount as the call rules do: a unit from units,
// and a nonzero value unless all, for which it returns nil.
func readAmount(amount Amount, c signatureContext, field string, units ...string) (*big.Int, error) {
	if !slices.Contains(units, amount.Unit) {
		return nil, &CalldataAmountError{detail(field+".unit", c.call(), nil)}
	}
	if amount.Unit == "all" {
		return nil, nil
	}
	value := intentAmount(&amount, amount.Unit)
	if !positive(value) {
		return nil, &CalldataAmountError{detail(field, c.call(), nil)}
	}
	return value, nil
}

// chainMarket reports whether selector is <chain_id>:<market id> on chainID, as
// the call rules compare it.
func chainMarket(selector string, chainID uint64) bool {
	chain, hash, ok := strings.Cut(selector, ":")
	return ok && chain == strconv.FormatUint(chainID, 10) && marketHashPattern.MatchString(hash)
}

// requireIntentRules reads the intent fields that the action's call rule
// checks before any call, so that no signature is returned for an action that
// no continuation could complete.
func requireIntentRules(c signatureContext) error {
	var amount Amount
	var collateral *Amount
	var referral *ReferralFee
	var blue *BlueCalldataIntent
	var vault *VaultCalldataIntent
	switch i := derefIntent(c.intent).(type) {
	case VaultCalldataIntent:
		amount, referral, vault = i.Amount, i.ReferralFee, &i
	case BlueCalldataIntent:
		amount, collateral, referral, blue = i.Amount, i.CollateralAmount, i.ReferralFee, &i
	default:
		return nil
	}
	action := c.intent.calldataIntent().Action
	if units := actionAmountUnits[action]; len(units) > 0 {
		value, err := readAmount(amount, c, "amount", units...)
		if err != nil {
			return err
		}
		// The repay call rule reserves the maximum share amount for all.
		if action == "blue.repay" && amount.Unit == "shares" && value.Cmp(maxUint256) == 0 {
			return &CalldataAmountError{detail("amount", c.call(), nil)}
		}
	}
	if (action == "blue.borrow" || action == "blue.repay") && collateral != nil {
		if _, err := readAmount(*collateral, c, "collateral_amount", "assets"); err != nil {
			return err
		}
	}
	if blue != nil {
		limit, err := repayLimit(*blue, *c.call())
		if err != nil {
			return err
		}
		// The repay call encodes at least the exact amount, so a lower cap leaves no continuation.
		if limit != nil && blue.Amount.Unit == "assets" && intentAmount(&blue.Amount, "assets").Cmp(limit) > 0 {
			return amountError("max_repay_assets", *c.call())
		}
	}
	if referral != nil && (referral.missingBPS || referral.BPS < 0 || referral.BPS > 10_000) {
		return &CalldataFeeError{detail("referral_fee.bps", c.call(), nil)}
	}
	// The limits the vault call rules read, so that an unusable one is refused before its signature.
	if origin := c.intent.calldataIntent().CalldataOrigin; origin != "" && !originPattern.MatchString(origin) {
		return callError("calldata_origin", c.call())
	}
	if err := carriedLimits(c.intent.calldataIntent(), c.call()); err != nil {
		return err
	}
	if blue != nil {
		if err := usableBlueLimits(*blue, *c.call()); err != nil {
			return err
		}
	}
	if vault != nil {
		if err := applicableLimits(*vault, c.call()); err != nil {
			return err
		}
		for _, limit := range []struct {
			value *string
			field string
		}{
			{vault.MaxSharePrice, "max_share_price"},
			{vault.MinSharePrice, "min_share_price"},
			{vault.MinShares, "min_shares"},
			{vault.MaxApprovalAssets, "max_approval_assets"},
		} {
			if _, err := optionalLimit(limit.value, limit.field, *c.call()); err != nil {
				return err
			}
		}
		if vault.ExitAdapter != nil && !nonzeroAddress(*vault.ExitAdapter) {
			return &CalldataTargetError{detail("exit_adapter", c.call(), nil)}
		}
		if action == "vault_v2.redeem_in_kind" && vault.ForceDeallocatePenalties != nil {
			if err := usablePenalties(*vault, *c.call()); err != nil {
				return err
			}
		}
	}
	// Every vault call rule refuses a malformed asset, even on legs that never move it.
	if vault != nil && !validAddress(vault.Asset) {
		return &CalldataTargetError{detail("asset", c.call(), nil)}
	}
	if vault != nil && action == "vault_v2.redeem_in_kind" && !chainMarket(vault.Market, vault.ChainID) {
		return &CalldataTargetError{detail("market", c.call(), nil)}
	}
	if blue == nil {
		return nil
	}
	if !marketHashPattern.MatchString(blue.Market) {
		return &CalldataTargetError{detail("market", c.call(), nil)}
	}
	if action == "blue.refinance" {
		if !chainMarket(blue.DestinationMarket, blue.ChainID) {
			return &CalldataTargetError{detail("destination_market", c.call(), nil)}
		}
	}
	if action == "blue.borrow" || action == "blue.withdraw" || action == "blue.refinance" {
		if limit := blue.MaxReallocationPenaltyBPS; limit != nil && (*limit < 0 || *limit > 200) {
			return &CalldataFeeError{detail("max_reallocation_penalty_bps", c.call(), nil)}
		}
	}
	return nil
}

// usableBlueLimits refuses a Blue limit no call can meet or that does not apply.
func usableBlueLimits(intent BlueCalldataIntent, call CalldataCall) error {
	if err := applicableBlueLimits(intent, &call); err != nil {
		return err
	}
	for _, limit := range []struct {
		value *string
		field string
	}{
		{intent.MinShares, "min_shares"},
		{intent.MinAssets, "min_assets"},
		{intent.MaxApprovalAssets, "max_approval_assets"},
	} {
		if _, err := optionalLimit(limit.value, limit.field, call); err != nil {
			return err
		}
	}
	if _, err := optionalCap(intent.MaxLTV, "max_ltv", call); err != nil {
		return err
	}
	_, err := optionalCap(intent.MaxReallocationAssets, "max_reallocation_assets", call)
	return err
}

func permitLegFor(c signatureContext) (permitLeg, error) {
	// Validation only: an amount the call rule refuses leaves no continuation for the permit.
	if err := requireIntentRules(c); err != nil {
		return permitLeg{}, err
	}
	switch i := derefIntent(c.intent).(type) {
	case VaultCalldataIntent:
		switch i.Action {
		case "vault_v1.deposit", "vault_v2.deposit":
			amount := assetsAmount(&i.Amount)
			if amount == nil {
				return permitLeg{}, &CalldataAmountError{detail("amount", c.call(), nil)}
			}
			return permitLeg{contract: i.Asset, spender: c.chain.VaultBundlesV1, min: amount, max: amount}, nil
		case "vault_v1.withdraw", "vault_v2.withdraw":
			least, err := exitMinimum(i.Amount, c, "assets", "shares", "all")
			if err != nil {
				return permitLeg{}, err
			}
			// A permit below the caller's floor covers no withdrawal the call rule accepts.
			floor, err := optionalLimit(i.MinShares, "min_shares", *c.call())
			if err != nil {
				return permitLeg{}, err
			}
			if floor != nil {
				least = floor
			}
			return permitLeg{contract: i.Vault, spender: c.chain.VaultBundlesV1, shares: true, min: least}, nil
		case "vault_v2.force_withdraw", "vault_v2.redeem_in_kind":
			// A force-withdraw of all redeems through the vault itself and never calls the exit bundle.
			if i.Action == "vault_v2.force_withdraw" && i.Amount.Unit == "all" {
				return permitLeg{}, callError("signatures", c.call())
			}
			least, err := exitMinimum(i.Amount, c, "assets")
			if err != nil {
				return permitLeg{}, err
			}
			return permitLeg{contract: i.Vault, spender: c.chain.VaultExitBundlesV1, shares: true, min: least}, nil
		}
	case BlueCalldataIntent:
		switch i.Action {
		case "blue.supply", "blue.supply_collateral", "blue.borrow", "blue.repay":
			// A repay in shares or all fixes no asset amount: only the caller's own cap bounds its permit.
			limit, err := repayLimit(i, *c.call())
			if err != nil {
				return permitLeg{}, err
			}
			openRepay := i.Action == "blue.repay" && (i.Amount.Unit == "shares" || i.Amount.Unit == "all")
			if openRepay && limit == nil {
				return permitLeg{}, &CalldataUnsupportedError{detail("amount.unit", c.call(), nil)}
			}
			params, err := checkedMarketParams(i, c)
			if err != nil {
				return permitLeg{}, err
			}
			spender := c.chain.BlueBundlesV1
			if openRepay {
				// Validation only: a fee rate the repay call rule refuses leaves no continuation for the permit.
				if _, err := repayFeeRate(i, c); err != nil {
					return permitLeg{}, err
				}
				return permitLeg{contract: params.LoanToken, spender: spender, min: big.NewInt(1), max: limit}, nil
			}
			if i.Action == "blue.borrow" {
				amount := assetsAmount(i.CollateralAmount)
				if amount == nil {
					return permitLeg{}, callError("signatures", c.call())
				}
				return permitLeg{contract: params.CollateralToken, spender: spender, min: amount, max: amount}, nil
			}
			amount := assetsAmount(&i.Amount)
			if amount == nil {
				return permitLeg{}, &CalldataAmountError{detail("amount", c.call(), nil)}
			}
			if i.Action == "blue.repay" {
				cap, err := repayCap(i, amount, c)
				if err != nil {
					return permitLeg{}, err
				}
				if limit != nil && limit.Cmp(cap) < 0 {
					cap = limit
				}
				return permitLeg{contract: params.LoanToken, spender: spender, min: amount, max: cap}, nil
			}
			token := params.CollateralToken
			if i.Action == "blue.supply" {
				token = params.LoanToken
			}
			return permitLeg{contract: token, spender: spender, min: amount, max: amount}, nil
		}
	}
	return permitLeg{}, callError("signatures", c.call())
}

func positive(n *big.Int) bool { return n != nil && n.Sign() > 0 }

func derefIntent(intent CalldataIntent) CalldataIntent {
	switch i := intent.(type) {
	case *VaultCalldataIntent:
		return *i
	case *BlueCalldataIntent:
		return *i
	case *MidnightMarketIntent:
		return *i
	}
	return intent
}

type typedDataShape struct {
	domain, message map[string]any
}

func shapeOf(raw any, primaryType string, fields []TypedDataField, c signatureContext) (typedDataShape, error) {
	typed, ok := raw.(map[string]any)
	if !ok || !exactKeys(typed, "domain", "message", "primaryType", "types") {
		return typedDataShape{}, callError("signatures.typed_data", c.call())
	}
	domain, domainOK := typed["domain"].(map[string]any)
	message, messageOK := typed["message"].(map[string]any)
	types, typesOK := typed["types"].(map[string]any)
	if !proofString(typed["primaryType"], primaryType) || !domainOK || !messageOK || !typesOK {
		return typedDataShape{}, callError("signatures.typed_data", c.call())
	}
	_, hasChain := domain["chainId"]
	_, hasContract := domain["verifyingContract"]
	for key, value := range domain {
		_, known := domainFieldTypes[key]
		_, isString := value.(string)
		if !known || ((key == "name" || key == "version") && !isString) ||
			(key == "salt" && !(isString && saltPattern.MatchString(value.(string)))) {
			hasChain = false
		}
	}
	if !hasChain || !hasContract {
		return typedDataShape{}, callError("signatures.typed_data.domain", c.call())
	}
	declared, _ := types[primaryType].([]any)
	validTypes := len(declared) == len(fields)
	for name := range types {
		validTypes = validTypes && (name == primaryType || name == "EIP712Domain")
	}
	for i := 0; validTypes && i < len(fields); i++ {
		entry, ok := declared[i].(map[string]any)
		validTypes = ok && exactKeys(entry, "name", "type") &&
			proofString(entry["name"], fields[i].Name) && proofString(entry["type"], fields[i].Type)
	}
	if raw, present := types["EIP712Domain"]; validTypes && present {
		entries, ok := raw.([]any)
		validTypes = ok && len(entries) == len(domain)
		seen := map[string]bool{}
		for _, value := range entries {
			entry, ok := value.(map[string]any)
			name, _ := entry["name"].(string)
			_, inDomain := domain[name]
			validTypes = validTypes && ok && exactKeys(entry, "name", "type") && inDomain && !seen[name] &&
				proofString(entry["type"], domainFieldTypes[name])
			seen[name] = true
		}
	}
	if !validTypes {
		return typedDataShape{}, callError("signatures.typed_data.types", c.call())
	}
	names := make([]string, len(fields))
	for i, field := range fields {
		names[i] = field.Name
	}
	if !exactKeys(message, names...) {
		return typedDataShape{}, callError("signatures.typed_data.message", c.call())
	}
	return typedDataShape{domain, message}, nil
}

func commonSignatureChecks(shape typedDataShape, c signatureContext) (SignatureDomain, *big.Int, *big.Int, error) {
	chainID := c.intent.calldataIntent().ChainID
	var chain *big.Int
	switch value := shape.domain["chainId"].(type) {
	case json.Number:
		if n, ok := proofNumber(value); ok && proofSafeInteger(n) && n >= 0 {
			chain = big.NewInt(int64(n))
		}
	case string:
		chain = signatureDecimal(value)
	}
	if chain == nil || !chain.IsUint64() || chain.Uint64() != chainID {
		return SignatureDomain{}, nil, nil, &CalldataChainError{detail("signatures.typed_data.domain.chainId", c.call(), nil)}
	}
	deadline := signatureDecimal(shape.message["deadline"])
	if deadline == nil || deadline.Cmp(big.NewInt(int64(math.Floor(c.now)))) <= 0 ||
		deadline.Cmp(big.NewInt(int64(c.expiresAt))) > 0 {
		return SignatureDomain{}, nil, nil, callError("signatures.deadline", c.call())
	}
	nonce := signatureDecimal(shape.message["nonce"])
	if nonce == nil {
		return SignatureDomain{}, nil, nil, callError("signatures.nonce", c.call())
	}
	domain := SignatureDomain{ChainID: chainID}
	domain.VerifyingContract, _ = shape.domain["verifyingContract"].(string)
	for key, dst := range map[string]**string{"name": &domain.Name, "version": &domain.Version, "salt": &domain.Salt} {
		if value, ok := shape.domain[key].(string); ok {
			*dst = &value
		}
	}
	return domain, deadline, nonce, nil
}

func checkPermitRequest(raw any, c signatureContext) (SignatureTypedData, error) {
	shape, err := shapeOf(raw, "Permit", permitFields, c)
	if err != nil {
		return SignatureTypedData{}, err
	}
	domain, deadline, nonce, err := commonSignatureChecks(shape, c)
	if err != nil {
		return SignatureTypedData{}, err
	}
	leg, err := permitLegFor(c)
	if err != nil {
		return SignatureTypedData{}, err
	}
	message := shape.message
	if !sameAddressString(shape.domain["verifyingContract"], leg.contract) {
		return SignatureTypedData{}, &CalldataTargetError{detail("signatures.typed_data.domain.verifyingContract", c.call(), nil)}
	}
	if !sameAddressString(message["owner"], c.intent.calldataIntent().Account) {
		return SignatureTypedData{}, &CalldataRecipientError{detail("signatures.owner", c.call(), nil)}
	}
	if !sameAddressString(message["spender"], leg.spender) {
		return SignatureTypedData{}, &CalldataRecipientError{detail("signatures.spender", c.call(), nil)}
	}
	value := signatureDecimal(message["value"])
	if value == nil || value.Sign() == 0 || value.Cmp(leg.min) < 0 || (!leg.shares && value.Cmp(leg.max) > 0) {
		return SignatureTypedData{}, &CalldataAmountError{detail("signatures.value", c.call(), nil)}
	}
	return SignatureTypedData{
		Domain: domain, Types: map[string][]TypedDataField{"Permit": append([]TypedDataField(nil), permitFields...)},
		PrimaryType: "Permit",
		Message:     map[string]any{"owner": message["owner"], "spender": message["spender"], "value": value, "nonce": nonce, "deadline": deadline},
	}, nil
}

func checkAuthorizationRequest(raw any, c signatureContext) (SignatureTypedData, error) {
	// A plain repay never uses the authorization; only a repay that withdraws collateral does.
	blue, ok := derefIntent(c.intent).(BlueCalldataIntent)
	if !ok || !blueAuthorizationActions[blue.Action] || (blue.Action == "blue.repay" && !positive(assetsAmount(blue.CollateralAmount))) {
		return SignatureTypedData{}, callError("signatures", c.call())
	}
	if blue.Action == "blue.repay" {
		// Validation only: a fee rate the repay call rule refuses leaves no continuation for the authorization.
		if _, err := repayFeeRate(blue, c); err != nil {
			return SignatureTypedData{}, err
		}
	}
	// Validation only: an amount the call rule refuses leaves no continuation for the authorization.
	if err := requireIntentRules(c); err != nil {
		return SignatureTypedData{}, err
	}
	shape, err := shapeOf(raw, "Authorization", authorizationFields, c)
	if err != nil {
		return SignatureTypedData{}, err
	}
	domain, deadline, nonce, err := commonSignatureChecks(shape, c)
	if err != nil {
		return SignatureTypedData{}, err
	}
	for key := range shape.domain {
		if key != "chainId" && key != "verifyingContract" {
			return SignatureTypedData{}, callError("signatures.typed_data.domain", c.call())
		}
	}
	message := shape.message
	if !sameAddressString(shape.domain["verifyingContract"], c.chain.Blue) {
		return SignatureTypedData{}, &CalldataTargetError{detail("signatures.typed_data.domain.verifyingContract", c.call(), nil)}
	}
	if !sameAddressString(message["authorizer"], c.intent.calldataIntent().Account) {
		return SignatureTypedData{}, &CalldataRecipientError{detail("signatures.authorizer", c.call(), nil)}
	}
	if !sameAddressString(message["authorized"], c.chain.BlueBundlesV1) {
		return SignatureTypedData{}, &CalldataRecipientError{detail("signatures.authorized", c.call(), nil)}
	}
	if message["isAuthorized"] != true {
		return SignatureTypedData{}, callError("signatures.isAuthorized", c.call())
	}
	return SignatureTypedData{
		Domain: domain, Types: map[string][]TypedDataField{"Authorization": append([]TypedDataField(nil), authorizationFields...)},
		PrimaryType: "Authorization",
		Message: map[string]any{
			"authorizer": message["authorizer"], "authorized": message["authorized"], "isAuthorized": true, "nonce": nonce, "deadline": deadline,
		},
	}, nil
}

func verifySignatures(intent CalldataIntent, raw any, expiresAt, now float64, registry *Registry) ([]ActionSignatureRequest, error) {
	var mode string
	var intentExpiry *uint64
	switch i := derefIntent(intent).(type) {
	case VaultCalldataIntent:
		mode, intentExpiry = i.SignatureMode, i.ExpiresAt
	case BlueCalldataIntent:
		mode, intentExpiry = i.SignatureMode, i.ExpiresAt
	}
	if mode == "none" {
		return nil, callError("signature_mode", nil)
	}
	// A signature must not outlive the expiry the caller asked for, even when the response allows longer.
	if intentExpiry != nil && float64(*intentExpiry) < expiresAt {
		expiresAt = float64(*intentExpiry)
	}
	// The call checks refuse this fee limit, so no continuation could use a signature.
	if maxFee := intent.calldataIntent().MaxFeeBPS; maxFee < 0 || maxFee > 10_000 {
		return nil, &CalldataFeeError{detail("max_fee_bps", nil, nil)}
	}
	// The call checks refuse this vault, so no continuation could use a signature.
	if invalidIntentVault(intent) {
		return nil, &CalldataTargetError{detail("vault", nil, nil)}
	}
	requests, ok := raw.([]any)
	if !ok || len(requests) == 0 {
		return nil, callError("response.signatures", nil)
	}
	chains := defaultSnapshot.Deployments
	if registry != nil && registry.chains != nil {
		chains = registry.chains
	}
	chainID := intent.calldataIntent().ChainID
	chain, ok := chains[chainID]
	if !ok {
		return nil, &CalldataChainError{detail("chain_id", nil, fmt.Errorf("unsupported chain ID %d", chainID))}
	}
	ids := map[string]bool{}
	kinds := map[string]bool{}
	checked := make([]ActionSignatureRequest, 0, len(requests))
	for _, value := range requests {
		request, ok := value.(map[string]any)
		id, idOK := request["id"].(string)
		if !ok || !idOK || !exactKeys(request, "id", "kind", "typed_data") {
			return nil, callError("response.signatures", nil)
		}
		c := signatureContext{intent: intent, chain: chain, now: now, expiresAt: expiresAt, id: id}
		if ids[id] {
			return nil, callError("signatures.id", c.call())
		}
		ids[id] = true
		kind, _ := request["kind"].(string)
		if kind != "permit" && kind != "authorization" {
			return nil, &CalldataUnsupportedError{detail("signatures.kind", c.call(), nil)}
		}
		// One permit funds the action's one funded leg and one authorization grants BlueBundlesV1.
		if kinds[kind] {
			return nil, callError("signatures", c.call())
		}
		kinds[kind] = true
		var typed SignatureTypedData
		var err error
		if kind == "permit" {
			typed, err = checkPermitRequest(request["typed_data"], c)
		} else {
			typed, err = checkAuthorizationRequest(request["typed_data"], c)
		}
		if err != nil {
			return nil, err
		}
		checked = append(checked, ActionSignatureRequest{ID: id, Kind: kind, TypedData: typed})
	}
	return checked, nil
}
