package calldataverifier

import (
	"encoding/json"
	"math"
	"math/big"
	"reflect"
	"strconv"
	"strings"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

// BlueCalldataIntent describes a Morpho Blue supply, borrow, withdrawal,
// collateral, repay, or refinance action.
type BlueCalldataIntent struct {
	CommonIntent
	Market            string       `json:"market"`
	DestinationMarket string       `json:"destination_market,omitempty"`
	Amount            Amount       `json:"amount,omitempty"`
	CollateralAmount  *Amount      `json:"collateral_amount,omitempty"`
	Funding           *Funding     `json:"funding,omitempty"`
	ReferralFee       *ReferralFee `json:"referral_fee,omitempty"`
	ExpiresAt         *uint64      `json:"expires_at,omitempty"`
	SignatureMode     string       `json:"signature_mode,omitempty"`

	// MarketParams are the trusted parameters of Market; their id must equal
	// Market. Required to check the token of a permit a signature_required
	// response asks for; without them that response is refused.
	MarketParams *BlueMarketParams `json:"market_params,omitempty"`

	// MaxRepayAssets caps the loan token a repay may pull, referral fee
	// included: a nonzero decimal string below uint256-max in base units,
	// computed from the caller's own market state and never from the response.
	// When set, a permit or an encoded maxRepayAssets above it is refused. A
	// permit for a repay in shares or all requires it.
	MaxRepayAssets *string `json:"max_repay_assets,omitempty"`

	// MaxReallocationPenaltyBPS caps each allocator leg for borrow, withdraw,
	// and refinance at 0–200 basis points. Nil means zero.
	MaxReallocationPenaltyBPS *int `json:"max_reallocation_penalty_bps,omitempty"`

	// MaxReallocationAssets caps the loan token all reallocations of a borrow,
	// withdraw or refinance move together: a decimal string below uint256-max in
	// base units. "0" refuses any reallocation; nil leaves the total unbounded.
	// Refused on another action.
	MaxReallocationAssets *string `json:"max_reallocation_assets,omitempty"`

	// MaxLTV is the highest WAD-scaled maxLtv a borrow, refinance or collateral
	// withdrawal may sign, computed from the caller's own position and never from
	// the response. "0" accepts only an exit that leaves no debt; nil leaves only the
	// market's LLTV cap. Refused on an action that signs no LTV.
	MaxLTV *string `json:"max_ltv,omitempty"`

	// MinShares and MinAssets are the least a withdrawal of "all" may take: nonzero
	// decimal strings below uint256-max, computed from the caller's own position and
	// never from the response. A call in shares is checked against MinShares and one
	// in assets against MinAssets; when only one is set, a call in the other unit is
	// refused. Refused on another amount or action.
	MinShares *string `json:"min_shares,omitempty"`
	MinAssets *string `json:"min_assets,omitempty"`

	// MaxApprovalAssets caps the ERC-20 approval of a supply, collateral supply or
	// repay: a nonzero decimal string below uint256-max in base units. Nil accepts
	// any larger approval. Refused on an action that funds nothing.
	MaxApprovalAssets *string `json:"max_approval_assets,omitempty"`
}

func (i BlueCalldataIntent) calldataIntent() CommonIntent { return i.CommonIntent }

// UnmarshalJSON reads exact field names and preserves invalid optional values for verification.
func (i *BlueCalldataIntent) UnmarshalJSON(data []byte) error {
	type Fields BlueCalldataIntent
	decoded := struct {
		Fields
		Penalty json.RawMessage `json:"max_reallocation_penalty_bps"`
	}{Fields: Fields(*i)}
	raw, err := decodeIntent(data, &decoded, &decoded.CommonIntent)
	if err != nil {
		return err
	}
	*i = BlueCalldataIntent(decoded.Fields)
	if string(raw["collateral_amount"]) == "null" {
		i.CollateralAmount = &Amount{}
	}
	// A null limit is an unusable one, not an omitted one.
	for name, field := range map[string]**string{
		"max_repay_assets":        &i.MaxRepayAssets,
		"max_reallocation_assets": &i.MaxReallocationAssets,
		"max_ltv":                 &i.MaxLTV,
		"max_approval_assets":     &i.MaxApprovalAssets,
		"min_shares":              &i.MinShares,
		"min_assets":              &i.MinAssets,
	} {
		if string(raw[name]) == "null" {
			*field = new(string)
		}
	}
	if string(raw["expires_at"]) == "null" {
		i.ExpiresAt = new(uint64)
	}
	if decoded.Penalty != nil {
		var number *float64
		bps := -1
		if json.Unmarshal(decoded.Penalty, &number) == nil && number != nil &&
			*number >= 0 && *number <= 200 && math.Trunc(*number) == *number {
			bps = int(*number)
		}
		i.MaxReallocationPenaltyBPS = &bps
	}
	return nil
}

var blueFunctions = map[string]string{
	"blue.supply":              "blueBundlesV1Supply",
	"blue.withdraw":            "blueBundlesV1Withdraw",
	"blue.supply_collateral":   "blueBundlesV1SupplyCollateralAndBorrow",
	"blue.withdraw_collateral": "blueBundlesV1RepayAndWithdrawCollateral",
	"blue.borrow":              "blueBundlesV1SupplyCollateralAndBorrow",
	"blue.repay":               "blueBundlesV1RepayAndWithdrawCollateral",
	"blue.refinance":           "blueBundlesV1MigrateBorrowPosition",
}

type blueMarketParams struct {
	LoanToken, CollateralToken, Oracle, Irm common.Address
	Lltv                                    *big.Int
}

type tokenPermit struct {
	Kind uint8
	Data []byte
}

type signature struct {
	V    uint8
	R, S [32]byte
}

func (s signature) valid() bool {
	return (s.V == 27 || s.V == 28) && s.R != [32]byte{} && s.S != [32]byte{}
}

func converted[T any](value any) T {
	return *abi.ConvertType(value, new(T)).(*T)
}

type blueFunding struct {
	token  common.Address
	amount *big.Int
	kind   uint8
}

type blueRequirements struct {
	funding       *blueFunding
	authorization bool
}

func verifyBlue(intent BlueCalldataIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	expected, ok := blueFunctions[intent.Action]
	if !ok {
		if len(calls) != 0 {
			return nil, callError("action", &calls[0])
		}
		return nil, callError("action", nil)
	}
	if err := applicableBlueLimits(intent, lastCall(calls)); err != nil {
		return nil, err
	}
	call, err := selectMain(calls, 4)
	if err != nil {
		return nil, err
	}
	if err := target(call, chain.BlueBundlesV1); err != nil {
		return nil, err
	}
	decoded, err := decodeCall(call, defaultSnapshot.abis["blueBundle"], false)
	if err != nil {
		return nil, err
	}
	if decoded.FunctionName != expected {
		return nil, callError("function", &call)
	}
	maxApproval, err := optionalLimit(intent.MaxApprovalAssets, "max_approval_assets", call)
	if err != nil {
		return nil, err
	}
	if err := checkRequestTerms(decoded, "blueBundle", intent.CalldataOrigin, intent.ExpiresAt); err != nil {
		return nil, err
	}
	value, err := readUint(call.Value, "value", call)
	if err != nil {
		return nil, err
	}
	req, err := blueBundleRequirements(intent, decoded)
	if err != nil {
		return nil, err
	}
	if value.Sign() != 0 {
		if err := checkNativeBudget(value, intent.Funding, call); err != nil {
			return nil, err
		}
		if req.funding == nil || req.funding.kind != 0 || !sameAddress(req.funding.token.Hex(), chain.WNative) || value.Cmp(req.funding.amount) != 0 {
			return nil, amountError("value", call)
		}
		req.funding = nil
	}
	if req.funding != nil && req.funding.kind != 0 {
		req.funding = nil
	}
	prefix, err := bluePrerequisites(calls[:len(calls)-1], call.To, chain, req, maxApproval)
	if err != nil {
		return nil, err
	}
	return append(prefix, decoded), nil
}

func bluePrerequisites(calls []CalldataCall, spender string, chain Deployment, req blueRequirements, maxApproval *big.Int) ([]DecodedCalldataCall, error) {
	checked := make([]DecodedCalldataCall, 0, len(calls)+1)
	var approvals int
	var firstPositive bool
	for i, call := range calls {
		if sameAddress(call.To, chain.Blue) {
			if !req.authorization {
				return nil, callError("authorization", &call)
			}
			if err := expectZeroValue(call); err != nil {
				return nil, err
			}
			decoded, err := decodeCall(call, defaultSnapshot.abis["blue"], false)
			if err != nil {
				return nil, err
			}
			if decoded.FunctionName != "setAuthorization" || !decoded.Args[1].(bool) {
				return nil, callError("authorization", &call)
			}
			if !sameAddress(decoded.Args[0].(common.Address).Hex(), chain.BlueBundlesV1) {
				return nil, &CalldataTargetError{detail("authorization.spender", &call, nil)}
			}
			req.authorization = false
			checked = append(checked, decoded)
			continue
		}
		if req.funding == nil || approvals == 2 {
			return nil, callError("approval", &call)
		}
		token := req.funding.token.Hex()
		allowReset := i+1 < len(calls) && sameAddress(calls[i+1].To, token)
		decoded, err := checkFundingApproval(call, spender, token, req.funding.amount, maxApproval, allowReset)
		if err != nil {
			return nil, err
		}
		positive := decoded.Args[1].(*big.Int).Sign() != 0
		if approvals == 1 && (firstPositive || !positive) {
			return nil, callError("approval", &call)
		}
		firstPositive = positive
		approvals++
		checked = append(checked, decoded)
	}
	return checked, nil
}

// applicableBlueLimits refuses a limit on an action whose calls encode nothing
// to compare it with, so it is never silently ignored.
func applicableBlueLimits(intent BlueCalldataIntent, call *CalldataCall) error {
	withCollateral := intent.CollateralAmount != nil
	var approves, signsLTV, reallocates, withdrawsAll bool
	switch intent.Action {
	case "blue.supply", "blue.supply_collateral":
		approves = true
	case "blue.repay":
		approves, signsLTV = true, withCollateral
	case "blue.borrow":
		approves, signsLTV, reallocates = withCollateral, true, true
	case "blue.refinance":
		signsLTV, reallocates = true, true
	case "blue.withdraw_collateral":
		signsLTV = true
	case "blue.withdraw":
		reallocates, withdrawsAll = true, intent.Amount.Unit == "all"
	}
	for _, limit := range []struct {
		field        string
		set, applies bool
	}{
		{"min_shares", intent.MinShares != nil, withdrawsAll},
		{"min_assets", intent.MinAssets != nil, withdrawsAll},
		{"max_approval_assets", intent.MaxApprovalAssets != nil, approves},
		{"max_ltv", intent.MaxLTV != nil, signsLTV},
		{"max_reallocation_assets", intent.MaxReallocationAssets != nil, reallocates},
	} {
		if limit.set && !limit.applies {
			return &CalldataUnsupportedError{detail(limit.field, call, nil)}
		}
	}
	return nil
}

// checkRequestedLTV checks the signed maxLtv against the caller's own limit.
func checkRequestedLTV(intent BlueCalldataIntent, actual *big.Int, call CalldataCall) error {
	limit, err := optionalCap(intent.MaxLTV, "max_ltv", call)
	if err != nil {
		return err
	}
	if limit != nil && actual.Cmp(limit) > 0 {
		return amountError("max_ltv", call)
	}
	return nil
}

// checkMinWithdrawal checks a withdrawal of "all" against the caller's floors.
// The call shows whether it withdraws shares or assets; a floor in the other
// unit alone cannot bound it.
func checkMinWithdrawal(intent BlueCalldataIntent, assets, shares *big.Int, call CalldataCall) error {
	if intent.MinShares == nil && intent.MinAssets == nil {
		return nil
	}
	minShares, err := optionalLimit(intent.MinShares, "min_shares", call)
	if err != nil {
		return err
	}
	minAssets, err := optionalLimit(intent.MinAssets, "min_assets", call)
	if err != nil {
		return err
	}
	field, encoded, floor := "min_shares", shares, minShares
	if shares.Sign() == 0 {
		field, encoded, floor = "min_assets", assets, minAssets
	}
	if floor == nil || encoded.Cmp(floor) < 0 {
		return amountError(field, call)
	}
	return nil
}

// checkReallocatedAssets checks the total the reallocations move against the caller's cap.
func checkReallocatedAssets(intent BlueCalldataIntent, raw any, call CalldataCall) error {
	limit, err := optionalCap(intent.MaxReallocationAssets, "max_reallocation_assets", call)
	if err != nil || limit == nil {
		return err
	}
	total, entries := new(big.Int), reflect.ValueOf(raw)
	for i := 0; i < entries.Len(); i++ {
		total.Add(total, converted[blueReallocation](entries.Index(i).Interface()).Assets)
	}
	if total.Cmp(limit) > 0 {
		return amountError("max_reallocation_assets", call)
	}
	return nil
}

func blueMarketID(params blueMarketParams) string {
	data, err := defaultSnapshot.market.Pack(params)
	if err != nil {
		panic(err)
	}
	return crypto.Keccak256Hash(data).Hex()
}

// repayLimit reads the caller's cap on what a repay pulls, or nil when the
// intent sets none.
func repayLimit(intent BlueCalldataIntent, call CalldataCall) (*big.Int, error) {
	if intent.Action != "blue.repay" || intent.MaxRepayAssets == nil {
		return nil, nil
	}
	return readLimit(*intent.MaxRepayAssets, "max_repay_assets", call)
}

func checkBlueFee(intent BlueCalldataIntent, fee *big.Int, to common.Address, call CalldataCall) error {
	if err := checkFee(fee, to, intent.MaxFeeBPS, intent.ReferralFee, call); err != nil {
		return err
	}
	if intent.Amount.Unit == "all" && fee.Sign() > 0 {
		return recipient(to, intent.Account, "referral_fee.recipient", call)
	}
	return nil
}

func checkBlueLTV(actual, lltv *big.Int, call CalldataCall) error {
	if lltv == nil {
		if actual.Cmp(maxUint256) != 0 {
			return amountError("max_ltv", call)
		}
		return nil
	}
	safeLTV := new(big.Int).Mul(lltv, big.NewInt(995))
	safeLTV.Quo(safeLTV, big.NewInt(1000))
	cap := new(big.Int).Mul(safeLTV, big.NewInt(400))
	cap.Add(cap, big.NewInt(398)).Quo(cap, big.NewInt(399))
	if actual.Cmp(cap) > 0 {
		return amountError("max_ltv", call)
	}
	return nil
}

func checkBluePermit(permit tokenPermit, funded bool, call CalldataCall) error {
	if permit.Kind == 0 && len(permit.Data) == 0 {
		return nil
	}
	if permit.Kind != 1 || !funded {
		return callError("permit.kind", &call)
	}
	args, err := unpackCanonical(defaultSnapshot.permits[1], permit.Data, true)
	if err != nil || !(signature{args[1].(uint8), args[2].([32]byte), args[3].([32]byte)}).valid() {
		if err == errNonCanonical {
			err = nil
		}
		return &CalldataDecodeError{detail("permit.data", &call, err)}
	}
	return nil
}

func blueAuthorization(raw any, call CalldataCall) (bool, error) {
	sig := converted[signature](reflect.ValueOf(raw).Field(0).Interface())
	if sig == (signature{}) {
		return false, nil
	}
	if !sig.valid() {
		return false, &CalldataDecodeError{detail("authorization.signature", &call, nil)}
	}
	return true, nil
}

func checkBluePosition(amount Amount, assets, shares *big.Int, call CalldataCall) error {
	if amount.Unit == "all" {
		if (assets.Sign() == 0) == (shares.Sign() == 0) {
			return amountError("amount", call)
		}
		return nil
	}
	switch amount.Unit {
	case "assets":
	case "shares":
		assets, shares = shares, assets
	default:
		return amountError("amount.unit", call)
	}
	n, err := readUint(amount.Value, "amount", call)
	if err != nil {
		return err
	}
	if n.Sign() == 0 || n.Cmp(assets) != 0 || shares.Sign() != 0 {
		return amountError("amount", call)
	}
	return nil
}

type blueReallocation struct {
	Vault, Adapter     common.Address
	MarketParams       blueMarketParams
	FromIdle           bool
	SourceAdapter      common.Address
	SourceMarketParams blueMarketParams
	Assets             *big.Int
	Penalty            uint64
}

func checkBlueReallocations(raw any, params blueMarketParams, capBPS *int, call CalldataCall) error {
	var maxPenaltyWad uint64
	if capBPS != nil {
		if *capBPS < 0 || *capBPS > 200 {
			return &CalldataFeeError{detail("max_reallocation_penalty_bps", &call, nil)}
		}
		maxPenaltyWad = uint64(*capBPS) * 100_000_000_000_000
	}
	expected := blueMarketID(params)
	entries := reflect.ValueOf(raw)
	type destination struct{ vault, adapter common.Address }
	idleDestinations := make(map[destination]bool)
	var zero common.Address
	for i := 0; i < entries.Len(); i++ {
		entry := converted[blueReallocation](entries.Index(i).Interface())
		if entry.Penalty > maxPenaltyWad {
			return &CalldataFeeError{detail("reallocations.penalty", &call, nil)}
		}
		if entry.Assets.Sign() == 0 || entry.Vault == zero || entry.Adapter == zero ||
			blueMarketID(entry.MarketParams) != expected || entry.SourceMarketParams.LoanToken != params.LoanToken {
			return callError("reallocations", &call)
		}
		if entry.FromIdle {
			key := destination{entry.Vault, entry.Adapter}
			if entry.SourceAdapter != zero || idleDestinations[key] {
				return callError("reallocations", &call)
			}
			idleDestinations[key] = true
		} else if entry.SourceAdapter == zero || blueMarketID(entry.SourceMarketParams) == expected {
			return callError("reallocations", &call)
		}
	}
	return nil
}

func blueBundleRequirements(intent BlueCalldataIntent, decoded DecodedCalldataCall) (blueRequirements, error) {
	call, args := decoded.Call, decoded.Args
	params := converted[blueMarketParams](args[0])
	var req blueRequirements
	if blueMarketID(params) != strings.ToLower(intent.Market) {
		return req, &CalldataTargetError{detail("market", &call, nil)}
	}
	switch decoded.FunctionName {
	case "blueBundlesV1Supply":
		assets, permit := args[1].(*big.Int), converted[tokenPermit](args[2])
		if err := checkAssets(assets, intent.Amount, call); err != nil {
			return req, err
		}
		if err := checkBluePermit(permit, true, call); err != nil {
			return req, err
		}
		req.funding = &blueFunding{params.LoanToken, assets, permit.Kind}
		return req, checkBlueFee(intent, args[3].(*big.Int), args[4].(common.Address), call)
	case "blueBundlesV1SupplyCollateralAndBorrow":
		return blueSupplyBorrow(intent, params, decoded)
	case "blueBundlesV1RepayAndWithdrawCollateral":
		return blueRepayWithdraw(intent, params, decoded)
	case "blueBundlesV1Withdraw":
		if err := checkBluePosition(intent.Amount, args[1].(*big.Int), args[2].(*big.Int), call); err != nil {
			return req, err
		}
		if err := checkMinWithdrawal(intent, args[1].(*big.Int), args[2].(*big.Int), call); err != nil {
			return req, err
		}
		if err := checkBlueReallocations(args[4], params, intent.MaxReallocationPenaltyBPS, call); err != nil {
			return req, err
		}
		if err := checkReallocatedAssets(intent, args[4], call); err != nil {
			return req, err
		}
		if err := checkBlueFee(intent, args[5].(*big.Int), args[6].(common.Address), call); err != nil {
			return req, err
		}
	case "blueBundlesV1MigrateBorrowPosition":
		destination := converted[blueMarketParams](args[1])
		if strconv.FormatUint(intent.ChainID, 10)+":"+blueMarketID(destination) != strings.ToLower(intent.DestinationMarket) {
			return req, &CalldataTargetError{detail("destination_market", &call, nil)}
		}
		if err := checkBlueReallocations(args[4], destination, intent.MaxReallocationPenaltyBPS, call); err != nil {
			return req, err
		}
		if err := checkReallocatedAssets(intent, args[4], call); err != nil {
			return req, err
		}
		if err := checkBlueLTV(args[2].(*big.Int), destination.Lltv, call); err != nil {
			return req, err
		}
		if err := checkRequestedLTV(intent, args[2].(*big.Int), call); err != nil {
			return req, err
		}
		if err := checkBlueFee(intent, args[5].(*big.Int), args[6].(common.Address), call); err != nil {
			return req, err
		}
	}
	signed, err := blueAuthorization(args[3], call)
	req.authorization = !signed
	return req, err
}

func blueSupplyBorrow(intent BlueCalldataIntent, params blueMarketParams, decoded DecodedCalldataCall) (blueRequirements, error) {
	call, args := decoded.Call, decoded.Args
	collateral, borrow, maxLTV := args[1].(*big.Int), args[2].(*big.Int), args[3].(*big.Int)
	permit := converted[tokenPermit](args[4])
	var req blueRequirements
	var lltv *big.Int
	if intent.Action == "blue.supply_collateral" {
		if err := checkAssets(collateral, intent.Amount, call); err != nil {
			return req, err
		}
		if borrow.Sign() != 0 {
			return req, amountError("amount", call)
		}
		if reflect.ValueOf(args[6]).Len() != 0 {
			return req, callError("borrow", &call)
		}
		signed, err := blueAuthorization(args[5], call)
		if err != nil {
			return req, err
		}
		if signed {
			return req, callError("borrow", &call)
		}
	} else {
		if err := checkAssets(borrow, intent.Amount, call); err != nil {
			return req, err
		}
		if err := checkOptionalCollateral(collateral, intent.CollateralAmount, call); err != nil {
			return req, err
		}
		if intent.CollateralAmount == nil && permit.Kind != 0 {
			return req, callError("permit", &call)
		}
		if err := checkBlueReallocations(args[6], params, intent.MaxReallocationPenaltyBPS, call); err != nil {
			return req, err
		}
		if err := checkReallocatedAssets(intent, args[6], call); err != nil {
			return req, err
		}
		signed, err := blueAuthorization(args[5], call)
		if err != nil {
			return req, err
		}
		req.authorization = !signed
		lltv = params.Lltv
	}
	if err := checkBlueFee(intent, args[7].(*big.Int), args[8].(common.Address), call); err != nil {
		return req, err
	}
	if err := checkBlueLTV(maxLTV, lltv, call); err != nil {
		return req, err
	}
	if err := checkRequestedLTV(intent, maxLTV, call); err != nil {
		return req, err
	}
	if err := checkBluePermit(permit, collateral.Sign() > 0, call); err != nil {
		return req, err
	}
	if collateral.Sign() > 0 {
		req.funding = &blueFunding{params.CollateralToken, collateral, permit.Kind}
	}
	return req, nil
}

func checkOptionalCollateral(collateral *big.Int, amount *Amount, call CalldataCall) error {
	if amount == nil {
		if collateral.Sign() == 0 {
			return nil
		}
		return amountError("collateral_amount", call)
	}
	return checkNamedAssets(collateral, *amount, "collateral_amount", call)
}

func blueRepayWithdraw(intent BlueCalldataIntent, params blueMarketParams, decoded DecodedCalldataCall) (blueRequirements, error) {
	call, args := decoded.Call, decoded.Args
	assets, shares, maximum := args[1].(*big.Int), args[2].(*big.Int), args[3].(*big.Int)
	collateral, maxLTV := args[4].(*big.Int), args[5].(*big.Int)
	permit, fee := converted[tokenPermit](args[6]), args[8].(*big.Int)
	var req blueRequirements
	if err := checkBlueFee(intent, fee, args[9].(common.Address), call); err != nil {
		return req, err
	}
	if intent.Action == "blue.withdraw_collateral" {
		if err := checkAssets(collateral, intent.Amount, call); err != nil {
			return req, err
		}
		if assets.Sign() != 0 || shares.Sign() != 0 || maximum.Sign() != 0 || permit.Kind != 0 {
			return req, callError("repay", &call)
		}
	} else {
		if err := checkBluePosition(intent.Amount, assets, shares, call); err != nil {
			return req, err
		}
		if (intent.Amount.Unit == "all") != (shares.Cmp(maxUint256) == 0) || maximum.Sign() == 0 {
			return req, amountError("amount", call)
		}
		if intent.Amount.Unit == "assets" {
			want := new(big.Int).Mul(assets, fee)
			want.Quo(want, new(big.Int).Sub(wad, fee)).Add(want, assets)
			if maximum.Cmp(want) != 0 {
				return req, amountError("max_repay_assets", call)
			}
		}
		limit, err := repayLimit(intent, call)
		if err != nil {
			return req, err
		}
		if limit != nil && maximum.Cmp(limit) > 0 {
			return req, amountError("max_repay_assets", call)
		}
		if err := checkOptionalCollateral(collateral, intent.CollateralAmount, call); err != nil {
			return req, err
		}
		req.funding = &blueFunding{params.LoanToken, maximum, permit.Kind}
	}
	signed, err := blueAuthorization(args[7], call)
	if err != nil {
		return req, err
	}
	if intent.Action == "blue.repay" && intent.CollateralAmount == nil && signed {
		return req, callError("authorization", &call)
	}
	req.authorization = (intent.Action == "blue.withdraw_collateral" || intent.CollateralAmount != nil) && !signed
	var lltv *big.Int
	if collateral.Sign() > 0 {
		lltv = params.Lltv
	}
	if err := checkBlueLTV(maxLTV, lltv, call); err != nil {
		return req, err
	}
	if err := checkRequestedLTV(intent, maxLTV, call); err != nil {
		return req, err
	}
	return req, checkBluePermit(permit, req.funding != nil, call)
}
