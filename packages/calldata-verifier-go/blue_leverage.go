package calldataverifier

import (
	"encoding/json"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/common"
)

// BlueLeverageCalldataIntent describes a Blue lever, delever, or close.
type BlueLeverageCalldataIntent struct {
	CommonIntent
	Market              string           `json:"market"`
	Deadline            string           `json:"deadline"`
	CollateralAssets    string           `json:"collateral_assets,omitempty"`
	LoanAssets          string           `json:"loan_assets,omitempty"`
	MinCollateralToBuy  string           `json:"min_collateral_to_buy,omitempty"`
	MaxBorrowAssets     string           `json:"max_borrow_assets,omitempty"`
	MaxCollateralToSell string           `json:"max_collateral_to_sell,omitempty"`
	MinRepayAssets      string           `json:"min_repay_assets,omitempty"`
	MaxLTV              string           `json:"max_ltv,omitempty"`
	MaxCollateralIn     string           `json:"max_collateral_in,omitempty"`
	MinLoanOut          string           `json:"min_loan_out,omitempty"`
	Funding             *Funding         `json:"funding,omitempty"`
	SwapFee             *LeverageSwapFee `json:"swap_fee,omitempty"`
	ZeroExFee           *ZeroExFee       `json:"zero_ex_fee,omitempty"`

	// maxZeroExFeePPM caps the 0x fee rate the swap encodes; nil without a caller cap.
	maxZeroExFeePPM *big.Int
}

// LeverageSwapFee is the independently approved sell-token integrator fee.
type LeverageSwapFee struct {
	PPM       int    `json:"ppm"`
	Recipient string `json:"recipient"`
	Token     string `json:"token"`
	Assets    string `json:"assets"`
	notObject bool
}

// ZeroExFee is the independently approved 0x quote fee in base units.
// BuyAmount is required for a positive buy-token fee on a Delever.
type ZeroExFee struct {
	Token     string  `json:"token"`
	Amount    string  `json:"amount"`
	BuyAmount *string `json:"buy_amount,omitempty"`
	notObject bool
}

func (i BlueLeverageCalldataIntent) calldataIntent() CommonIntent { return i.CommonIntent }

// UnmarshalJSON reads the exact Actions API field names.
func (i *BlueLeverageCalldataIntent) UnmarshalJSON(data []byte) error {
	type fields BlueLeverageCalldataIntent
	raw, err := decodeIntent(data, (*fields)(i), &i.CommonIntent)
	if err != nil {
		return err
	}
	if value, ok := raw["max_ltv"]; ok {
		i.MaxLTV = suppliedLimit(i.MaxLTV, value)
		if i.Action != "blue.lever" && i.Action != "blue.delever" && i.unsupportedLimit == "" {
			i.unsupportedLimit = "max_ltv"
		}
	}
	return nil
}

// UnmarshalJSON preserves malformed fee shapes for typed verification errors.
func (f *LeverageSwapFee) UnmarshalJSON(data []byte) error {
	var raw map[string]json.RawMessage
	*f = LeverageSwapFee{}
	if json.Unmarshal(data, &raw) != nil {
		f.notObject = true
		return nil
	}
	var ppm float64
	if json.Unmarshal(raw["ppm"], &ppm) == nil && ppm > 0 && ppm <= zeroExMaxFeePPM && ppm == float64(int(ppm)) {
		f.PPM = int(ppm)
	}
	_ = json.Unmarshal(raw["recipient"], &f.Recipient)
	_ = json.Unmarshal(raw["token"], &f.Token)
	_ = json.Unmarshal(raw["assets"], &f.Assets)
	return nil
}

// UnmarshalJSON preserves malformed fee shapes for typed verification errors.
func (f *ZeroExFee) UnmarshalJSON(data []byte) error {
	var raw map[string]json.RawMessage
	*f = ZeroExFee{}
	if json.Unmarshal(data, &raw) != nil {
		f.notObject = true
		return nil
	}
	_ = json.Unmarshal(raw["token"], &f.Token)
	_ = json.Unmarshal(raw["amount"], &f.Amount)
	if value, ok := raw["buy_amount"]; ok {
		var amount string
		_ = json.Unmarshal(value, &amount)
		f.BuyAmount = &amount
	}
	return nil
}

var blueLeverageFunctions = map[string]string{
	"blue.lever":   "zeroExLeverageBundlesV1Lever",
	"blue.delever": "zeroExLeverageBundlesV1Delever",
	"blue.close":   "zeroExLeverageBundlesV1Close",
}

type leveragePull struct {
	token  common.Address
	amount *big.Int
}

type leverageSwap struct {
	data                    []byte
	input, output, deadline *big.Int
}

// Two token resets and approvals, a grant, the leverage call, and a matching revoke.
const maxLeverageCalls = 7

// suppliedLimit keeps the JSON text of a null or empty limit, so that it is
// refused as malformed instead of read as an omitted one.
func suppliedLimit(decoded string, raw json.RawMessage) string {
	if decoded == "" || string(raw) == "null" {
		return string(raw)
	}
	return decoded
}

func verifyBlueLeverage(intent BlueLeverageCalldataIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	// A Close signs no LTV.
	if intent.MaxLTV != "" && intent.Action == "blue.close" {
		return nil, &CalldataUnsupportedError{detail("max_ltv", lastCall(calls), nil)}
	}
	return verifyLeverageCalls(intent.CommonIntent, intent.Market, calls, chain,
		func(blueMarketParams, DecodedCalldataCall) (BlueLeverageCalldataIntent, error) { return intent, nil })
}

// verifyBlueLeverageRequest bounds the call against the request first, then
// checks it in full as the exact intent of that call.
func verifyBlueLeverageRequest(request BlueLeverageRequestIntent, calls []CalldataCall, chain Deployment, estimatedSwap any) ([]DecodedCalldataCall, error) {
	if request.Limits != nil && request.Limits.MaxLTV != "" && request.Action == "blue.close" {
		return nil, &CalldataUnsupportedError{detail("limits.max_ltv", lastCall(calls), nil)}
	}
	return verifyLeverageCalls(request.CommonIntent, request.Market, calls, chain,
		func(params blueMarketParams, decoded DecodedCalldataCall) (BlueLeverageCalldataIntent, error) {
			return boundLeverageRequest(request, params, decoded, estimatedSwap)
		})
}

func verifyLeverageCalls(common CommonIntent, market string, calls []CalldataCall, chain Deployment, exactIntent func(blueMarketParams, DecodedCalldataCall) (BlueLeverageCalldataIntent, error)) ([]DecodedCalldataCall, error) {
	expected, ok := blueLeverageFunctions[common.Action]
	if !ok {
		var first *CalldataCall
		if len(calls) != 0 {
			first = &calls[0]
		}
		return nil, callError("action", first)
	}
	last, err := selectMain(calls, maxLeverageCalls)
	if err != nil {
		return nil, err
	}
	operationCalls := calls
	var revoke *CalldataCall
	if sameAddress(last.To, chain.Blue) {
		revoke = &last
		operationCalls = calls[:len(calls)-1]
	}
	call, err := selectMain(operationCalls, maxLeverageCalls-1)
	if err != nil {
		return nil, err
	}
	if err := target(call, chain.ZeroExLeverageBundlesV1); err != nil {
		return nil, err
	}
	decoded, err := decodeLeverageCall(call, "zeroExLeverageBundle")
	if err != nil {
		return nil, err
	}
	if decoded.FunctionName != expected {
		return nil, callError("function", &call)
	}
	if err := checkRequestTerms(decoded, "zeroExLeverageBundle", common.CalldataOrigin, nil); err != nil {
		return nil, err
	}
	params := converted[blueMarketParams](decoded.Args[0])
	if !strings.EqualFold(blueMarketID(params), market) {
		return nil, &CalldataTargetError{detail("market", &call, nil)}
	}
	intent, err := exactIntent(params, decoded)
	if err != nil {
		return nil, err
	}
	swap, pulls, authorize, err := checkLeverageBundle(intent, chain, params, decoded)
	if err != nil {
		return nil, err
	}
	if intent.Action != "blue.lever" {
		if err := expectZeroValue(call); err != nil {
			return nil, err
		}
	}
	if err := leverageAmount(swap.deadline, intent.Deadline, "deadline", true, call); err != nil {
		return nil, err
	}
	if err := checkZeroExSwap(intent, chain, params, swap, call); err != nil {
		return nil, err
	}
	shipped := sameAddress(defaultSnapshot.Deployments[intent.ChainID].ZeroExLeverageBundlesV1, call.To)
	checked, hasAuthorization, err := leveragePrerequisites(operationCalls[:len(operationCalls)-1], call.To, chain, pulls, authorize, revoke != nil || !shipped)
	if err != nil {
		return nil, err
	}
	checked = append(checked, decoded)
	if revoke == nil {
		return checked, nil
	}
	if !hasAuthorization {
		return nil, callError("authorization", revoke)
	}
	revoked, err := checkLeverageAuthorization(*revoke, call.To, false)
	if err != nil {
		return nil, err
	}
	return append(checked, revoked), nil
}

func checkLeverageAuthorization(call CalldataCall, bundle string, isAuthorized bool) (DecodedCalldataCall, error) {
	if err := expectZeroValue(call); err != nil {
		return DecodedCalldataCall{}, err
	}
	decoded, err := decodeLeverageCall(call, "blue")
	if err != nil {
		return DecodedCalldataCall{}, err
	}
	if decoded.FunctionName != "setAuthorization" || decoded.Args[1].(bool) != isAuthorized {
		return DecodedCalldataCall{}, callError("authorization", &call)
	}
	if !sameAddress(decoded.Args[0].(common.Address).Hex(), bundle) {
		return DecodedCalldataCall{}, &CalldataTargetError{detail("authorization.spender", &call, nil)}
	}
	return decoded, nil
}

func decodeLeverageCall(call CalldataCall, name string) (DecodedCalldataCall, error) {
	original := call
	if len(call.Data) >= 10 {
		call.Data = strings.ToLower(call.Data[:10]) + call.Data[10:]
	}
	decoded, err := decodeCall(call, defaultSnapshot.abis[name], false)
	decoded.Call = original
	return decoded, err
}

func leverageAmount(actual *big.Int, value, field string, nonzero bool, call CalldataCall) error {
	expected, err := readUint(value, field, call)
	if err != nil {
		return err
	}
	if (nonzero && expected.Sign() == 0) || actual.Cmp(expected) != 0 {
		return amountError(field, call)
	}
	return nil
}

func checkLeverageBundle(intent BlueLeverageCalldataIntent, chain Deployment, params blueMarketParams, decoded DecodedCalldataCall) (leverageSwap, []leveragePull, bool, error) {
	args, call := decoded.Args, decoded.Call
	if intent.Action == "blue.lever" {
		return checkLever(intent, chain, params, decoded)
	}
	input, output := args[1].(*big.Int), args[2].(*big.Int)
	maxInput, minOutput := intent.MaxCollateralIn, intent.MinLoanOut
	inputField, outputField := "max_collateral_in", "min_loan_out"
	delever := intent.Action == "blue.delever"
	if delever {
		maxInput, minOutput = intent.MaxCollateralToSell, intent.MinRepayAssets
		inputField, outputField = "max_collateral_to_sell", "min_repay_assets"
	}
	if err := leverageAmount(input, maxInput, inputField, true, call); err != nil {
		return leverageSwap{}, nil, false, err
	}
	if err := leverageAmount(output, minOutput, outputField, true, call); err != nil {
		return leverageSwap{}, nil, false, err
	}
	if delever {
		ltv := args[4].(*big.Int)
		if err := leverageAmount(ltv, intent.MaxLTV, "max_ltv", false, call); err != nil {
			return leverageSwap{}, nil, false, err
		}
		// A Delever signs at most 1 wei below the LLTV, which also refuses the unlimited sentinel.
		if ltv.Cmp(params.Lltv) >= 0 {
			return leverageSwap{}, nil, false, amountError("max_ltv", call)
		}
	}
	return leverageSwap{args[3].([]byte), input, output, args[len(args)-1].(*big.Int)}, nil, true, nil
}

func checkLever(intent BlueLeverageCalldataIntent, chain Deployment, params blueMarketParams, decoded DecodedCalldataCall) (leverageSwap, []leveragePull, bool, error) {
	args, call := decoded.Args, decoded.Call
	collateral, loan, minBuy, borrow := args[1].(*big.Int), args[2].(*big.Int), args[3].(*big.Int), args[4].(*big.Int)
	for i, field := range []struct {
		name, value string
	}{
		{"collateral_assets", intent.CollateralAssets}, {"loan_assets", intent.LoanAssets},
		{"min_collateral_to_buy", intent.MinCollateralToBuy}, {"max_borrow_assets", intent.MaxBorrowAssets},
	} {
		if err := leverageAmount(args[i+1].(*big.Int), field.value, field.name, i == 2, call); err != nil {
			return leverageSwap{}, nil, false, err
		}
	}
	if err := checkBlueLTV(args[6].(*big.Int), params.Lltv, call); err != nil {
		return leverageSwap{}, nil, false, err
	}
	if intent.MaxLTV != "" {
		limit, err := readCap(intent.MaxLTV, "max_ltv", call)
		if err != nil {
			return leverageSwap{}, nil, false, err
		}
		if args[6].(*big.Int).Cmp(limit) > 0 {
			return leverageSwap{}, nil, false, amountError("max_ltv", call)
		}
	}
	penalty, err := leveragePenalty(args[7], params, borrow, call)
	if err != nil {
		return leverageSwap{}, nil, false, err
	}
	if penalty.Cmp(args[8].(*big.Int)) != 0 {
		return leverageSwap{}, nil, false, amountError("penalty_assets", call)
	}
	pulls := []leveragePull{{params.CollateralToken, collateral}, {params.LoanToken, loan}}
	if params.CollateralToken == params.LoanToken {
		pulls = []leveragePull{{params.LoanToken, new(big.Int).Add(collateral, loan)}}
	}
	if err := checkLeverageWrap(intent.Funding, chain, args[10].(common.Address), pulls, call); err != nil {
		return leverageSwap{}, nil, false, err
	}
	input := new(big.Int).Add(loan, borrow)
	input.Sub(input, penalty)
	return leverageSwap{args[5].([]byte), input, minBuy, args[9].(*big.Int)}, pulls, borrow.Sign() > 0, nil
}

func leveragePenalty(raw any, params blueMarketParams, borrow *big.Int, call CalldataCall) (*big.Int, error) {
	entries := converted[[]blueReallocation](raw)
	if borrow.Sign() == 0 && len(entries) != 0 {
		return nil, callError("reallocations", &call)
	}
	capBPS := 100
	if err := checkBlueReallocations(raw, params, &capBPS, call); err != nil {
		return nil, err
	}
	total, penalty := new(big.Int), new(big.Int)
	for _, leg := range entries {
		total.Add(total, leg.Assets)
		rounded := new(big.Int).Mul(leg.Assets, new(big.Int).SetUint64(leg.Penalty))
		rounded.Add(rounded, new(big.Int).Sub(wad, big.NewInt(1))).Quo(rounded, wad)
		penalty.Add(penalty, rounded)
	}
	if total.Cmp(borrow) > 0 {
		return nil, amountError("reallocations", call)
	}
	return penalty, nil
}

func checkLeverageWrap(funding *Funding, chain Deployment, wrapped common.Address, pulls []leveragePull, call CalldataCall) error {
	value, err := readUint(call.Value, "value", call)
	if err != nil {
		return err
	}
	badWrapped := &CalldataTargetError{detail("wrapped_native", &call, nil)}
	if value.Sign() == 0 {
		if wrapped != (common.Address{}) {
			return badWrapped
		}
		return nil
	}
	if err := checkNativeBudget(value, funding, call); err != nil {
		return err
	}
	if !sameAddress(wrapped.Hex(), chain.WNative) {
		return badWrapped
	}
	for _, pull := range pulls {
		if pull.token == wrapped && value.Cmp(pull.amount) <= 0 {
			return nil
		}
	}
	return amountError("value", call)
}

func leveragePrerequisites(calls []CalldataCall, bundle string, chain Deployment, pulls []leveragePull, authorize, exact bool) ([]DecodedCalldataCall, bool, error) {
	checked := make([]DecodedCalldataCall, 0, len(calls)+2)
	approved := make(map[common.Address]bool)
	hasAuthorization, pendingReset := false, false
	for i, call := range calls {
		if sameAddress(call.To, chain.Blue) {
			if !authorize || hasAuthorization {
				return nil, false, callError("authorization", &call)
			}
			decoded, err := checkLeverageAuthorization(call, bundle, true)
			if err != nil {
				return nil, false, err
			}
			hasAuthorization = true
			checked = append(checked, decoded)
			continue
		}
		var pull leveragePull
		for _, candidate := range pulls {
			if candidate.amount.Sign() > 0 && sameAddress(candidate.token.Hex(), call.To) {
				pull = candidate
				break
			}
		}
		if pull.amount == nil || hasAuthorization || approved[pull.token] {
			return nil, false, callError("approval", &call)
		}
		allowReset := !pendingReset && i+1 < len(calls) && sameAddress(calls[i+1].To, pull.token.Hex())
		canonical := call
		if len(canonical.Data) >= 10 {
			canonical.Data = strings.ToLower(canonical.Data[:10]) + canonical.Data[10:]
		}
		decoded, err := checkApproval(canonical, bundle, pull.token.Hex(), pull.amount, allowReset)
		if err != nil {
			return nil, false, err
		}
		amount := decoded.Args[1].(*big.Int)
		pendingReset = amount.Sign() == 0
		if !pendingReset {
			if exact && amount.Cmp(pull.amount) != 0 {
				return nil, false, amountError("approval.amount", call)
			}
			approved[pull.token] = true
		}
		decoded.Call = call
		checked = append(checked, decoded)
	}
	return checked, hasAuthorization, nil
}
