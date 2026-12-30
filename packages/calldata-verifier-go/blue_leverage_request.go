package calldataverifier

import (
	"encoding/json"
	"math/big"

	"github.com/ethereum/go-ethereum/common"
)

// 10%, the most the swap checks accept for either fee.
const maxSwapFeeBPS = 1_000

const maxZeroExFeeField = "limits.max_zero_ex_fee_bps"

var bpsBase = big.NewInt(10_000)

// BlueLeverageRequestIntent is a Blue leverage request as the Actions API
// takes it, with the caller's Limits on what the 0x quote decides. The call
// must encode the requested amounts exactly and stay within every limit. Set
// CollateralToBuy on a Lever, and exactly one of CollateralToSell and
// LoanAssetsToRepay on a Delever.
type BlueLeverageRequestIntent struct {
	CommonIntent
	Market            string              `json:"market"`
	CollateralToBuy   *Amount             `json:"collateral_to_buy,omitempty"`
	CollateralAssets  *Amount             `json:"collateral_assets,omitempty"`
	LoanAssets        *Amount             `json:"loan_assets,omitempty"`
	CollateralToSell  *Amount             `json:"collateral_to_sell,omitempty"`
	LoanAssetsToRepay *Amount             `json:"loan_assets_to_repay,omitempty"`
	Funding           *Funding            `json:"funding,omitempty"`
	SwapFee           *LeverageRequestFee `json:"swap_fee,omitempty"`
	Limits            *LeverageLimits     `json:"limits"`
}

// LeverageRequestFee is the integrator fee the request asked for, from 1 to
// 1,000 basis points of the swap input.
type LeverageRequestFee struct {
	BPS       int    `json:"bps"`
	Recipient string `json:"recipient"`
}

// LeverageLimits bounds a leverage call. Compute it from your own oracle
// price, position and slippage tolerance, never from the response. Amounts are
// decimal strings in base units; a missing limit of the action is refused.
type LeverageLimits struct {
	// MaxDeadline is the latest deadline the call may sign, in Unix seconds.
	// SDK-built calls sign one hour after the block they were prepared at, so
	// allow that hour plus a small clock margin.
	MaxDeadline string `json:"max_deadline"`
	// MaxZeroExFeeBPS is the highest 0x fee rate to accept, from 0 to 1,000
	// basis points of the token it is paid in, compared with the rate the swap
	// encodes. Zero accepts no 0x fee.
	MaxZeroExFeeBPS *int `json:"max_zero_ex_fee_bps"`
	// MaxBorrowAssets is the most a Lever may borrow, reallocation penalties included.
	MaxBorrowAssets string `json:"max_borrow_assets,omitempty"`
	// MinRepayAssets is the least debt an exact-input Delever must repay.
	MinRepayAssets string `json:"min_repay_assets,omitempty"`
	// MaxCollateralToSell is the most collateral an exact-output Delever may sell.
	MaxCollateralToSell string `json:"max_collateral_to_sell,omitempty"`
	// MaxLTV is the highest WAD-scaled LTV the call may allow afterwards: required
	// on a Delever, optional on a Lever, where empty leaves only the market's cap,
	// and refused on a Close.
	MaxLTV string `json:"max_ltv,omitempty"`
	// MaxCollateralIn is the most collateral a Close may sell.
	MaxCollateralIn string `json:"max_collateral_in,omitempty"`
	// MinLoanOut is the least loan token a Close must buy, normally the current debt.
	MinLoanOut string `json:"min_loan_out,omitempty"`
}

func (i BlueLeverageRequestIntent) calldataIntent() CommonIntent { return i.CommonIntent }

// UnmarshalJSON reads the exact Actions API field names.
func (i *BlueLeverageRequestIntent) UnmarshalJSON(data []byte) error {
	type fields BlueLeverageRequestIntent
	// A fresh value, so that a reused variable never keeps the previous request's limits.
	var decoded BlueLeverageRequestIntent
	raw, err := decodeIntent(data, (*fields)(&decoded), &decoded.CommonIntent)
	if err != nil {
		return err
	}
	var limits map[string]json.RawMessage
	_ = json.Unmarshal(raw["limits"], &limits)
	if value, set := limits["max_ltv"]; set && decoded.Limits != nil {
		decoded.Limits.MaxLTV = suppliedLimit(decoded.Limits.MaxLTV, value)
	}
	*i = decoded
	return nil
}

func requireRequested(actual *big.Int, amount *Amount, field string, call CalldataCall) error {
	if amount == nil || amount.Unit != "assets" {
		return amountError(field+".unit", call)
	}
	return leverageAmount(actual, amount.Value, field, true, call)
}

func requireAtMost(actual *big.Int, limit, field string, call CalldataCall) error {
	field = "limits." + field
	most, err := readUint(limit, field, call)
	if err != nil {
		return err
	}
	if most.Cmp(maxUint256) == 0 || actual.Cmp(most) > 0 {
		return amountError(field, call)
	}
	return nil
}

func requireAtLeast(actual *big.Int, limit, field string, call CalldataCall) error {
	field = "limits." + field
	least, err := readLimit(limit, field, call)
	if err != nil {
		return err
	}
	if actual.Cmp(least) < 0 {
		return amountError(field, call)
	}
	return nil
}

func requestedSwapFee(fee *LeverageRequestFee, sellToken common.Address, input *big.Int, call CalldataCall) (*LeverageSwapFee, error) {
	if fee == nil {
		return nil, nil
	}
	if fee.BPS <= 0 || fee.BPS > maxSwapFeeBPS {
		return nil, leverageFeeError("swap_fee.bps", call)
	}
	assets := new(big.Int).Mul(input, big.NewInt(int64(fee.BPS)))
	return &LeverageSwapFee{
		PPM: fee.BPS * 100, Recipient: fee.Recipient, Token: sellToken.Hex(),
		Assets: assets.Quo(assets, bpsBase).String(),
	}, nil
}

// reportedZeroExFee reads the 0x fee from the response's estimated_swap: the
// one term only the quote knows. The swap check requires the calldata to pay
// that reported fee, at a rate within the caller's cap.
func reportedZeroExFee(estimatedSwap any, sellToken common.Address, call CalldataCall) (*ZeroExFee, error) {
	swap, ok := estimatedSwap.(map[string]any)
	if !ok {
		return nil, nil
	}
	malformed := leverageFeeError("zero_ex_fee", call)
	items, ok := swap["fees"].([]any)
	if !ok {
		return nil, malformed
	}
	var fee map[string]any
	reported := 0
	for _, item := range items {
		entry, ok := item.(map[string]any)
		if !ok {
			return nil, malformed
		}
		if entry["kind"] == "swap_provider" {
			fee = entry
			reported++
		}
	}
	if reported == 0 {
		return nil, nil
	}
	token, _ := fee["token_address"].(string)
	if reported > 1 || !validAddress(token) {
		return nil, malformed
	}
	assets, _ := fee["amount"].(string)
	amount, err := readUint(assets, "zero_ex_fee.amount", call)
	if err != nil || amount.Sign() == 0 {
		return nil, err
	}
	buyAssets, _ := swap["buy_assets"].(string)
	bought, err := readUint(buyAssets, "zero_ex_fee.buy_amount", call)
	if err != nil {
		return nil, err
	}
	result := &ZeroExFee{Token: token, Amount: amount.String()}
	if !sameAddress(token, sellToken.Hex()) {
		buyAmount := bought.String()
		result.BuyAmount = &buyAmount
	}
	return result, nil
}

// boundLeverageRequest checks a leverage call against the request and the
// caller's limits, then returns the exact intent of that call, so the exact
// rule can check everything else.
func boundLeverageRequest(request BlueLeverageRequestIntent, params blueMarketParams, decoded DecodedCalldataCall, estimatedSwap any) (BlueLeverageCalldataIntent, error) {
	var none BlueLeverageCalldataIntent
	args, call, limits := decoded.Args, decoded.Call, request.Limits
	if limits == nil {
		return none, callError("limits", &call)
	}
	latest, err := readLimit(limits.MaxDeadline, "limits.max_deadline", call)
	if err != nil {
		return none, err
	}
	lever := request.Action == "blue.lever"
	deadline := args[len(args)-1]
	sellToken, input, output := params.CollateralToken, args[1], args[2]
	if lever {
		deadline = args[9]
		sellToken, output = params.LoanToken, args[3]
		sold := new(big.Int).Add(args[2].(*big.Int), args[4].(*big.Int))
		input = sold.Sub(sold, args[8].(*big.Int))
	}
	if deadline.(*big.Int).Cmp(latest) > 0 {
		return none, callError("limits.max_deadline", &call)
	}
	sold, bought := input.(*big.Int), output.(*big.Int)
	swapFee, err := requestedSwapFee(request.SwapFee, sellToken, sold, call)
	if err != nil {
		return none, err
	}
	maxBPS := limits.MaxZeroExFeeBPS
	if maxBPS == nil || *maxBPS < 0 || *maxBPS > maxSwapFeeBPS {
		return none, leverageFeeError(maxZeroExFeeField, call)
	}
	zeroExFee, err := reportedZeroExFee(estimatedSwap, sellToken, call)
	if err != nil {
		return none, err
	}
	exact := BlueLeverageCalldataIntent{
		CommonIntent: request.CommonIntent, Market: request.Market,
		Deadline: deadline.(*big.Int).String(), SwapFee: swapFee, ZeroExFee: zeroExFee,
		maxZeroExFeePPM: big.NewInt(int64(*maxBPS) * 100),
	}
	switch request.Action {
	case "blue.lever":
		collateral, loan, borrow := args[1].(*big.Int), args[2].(*big.Int), args[4].(*big.Int)
		if err := requireRequested(bought, request.CollateralToBuy, "collateral_to_buy", call); err != nil {
			return none, err
		}
		for _, pull := range []struct {
			field  string
			amount *Amount
			actual *big.Int
		}{
			{"collateral_assets", request.CollateralAssets, collateral},
			{"loan_assets", request.LoanAssets, loan},
		} {
			if pull.amount == nil && pull.actual.Sign() == 0 {
				continue
			}
			if err := requireRequested(pull.actual, pull.amount, pull.field, call); err != nil {
				return none, err
			}
		}
		if err := requireAtMost(borrow, limits.MaxBorrowAssets, "max_borrow_assets", call); err != nil {
			return none, err
		}
		if limits.MaxLTV != "" {
			if err := requireAtMost(args[6].(*big.Int), limits.MaxLTV, "max_ltv", call); err != nil {
				return none, err
			}
		}
		exact.CollateralAssets, exact.LoanAssets = collateral.String(), loan.String()
		exact.MinCollateralToBuy, exact.MaxBorrowAssets = bought.String(), borrow.String()
		exact.Funding = request.Funding
	case "blue.delever":
		if (request.CollateralToSell == nil) == (request.LoanAssetsToRepay == nil) {
			return none, amountError("amount", call)
		}
		if request.CollateralToSell != nil {
			if err := requireRequested(sold, request.CollateralToSell, "collateral_to_sell", call); err != nil {
				return none, err
			}
			err = requireAtLeast(bought, limits.MinRepayAssets, "min_repay_assets", call)
		} else {
			if err := requireRequested(bought, request.LoanAssetsToRepay, "loan_assets_to_repay", call); err != nil {
				return none, err
			}
			err = requireAtMost(sold, limits.MaxCollateralToSell, "max_collateral_to_sell", call)
		}
		if err != nil {
			return none, err
		}
		ltv := args[4].(*big.Int)
		if err := requireAtMost(ltv, limits.MaxLTV, "max_ltv", call); err != nil {
			return none, err
		}
		exact.MaxCollateralToSell, exact.MinRepayAssets, exact.MaxLTV = sold.String(), bought.String(), ltv.String()
	case "blue.close":
		if err := requireAtMost(sold, limits.MaxCollateralIn, "max_collateral_in", call); err != nil {
			return none, err
		}
		if err := requireAtLeast(bought, limits.MinLoanOut, "min_loan_out", call); err != nil {
			return none, err
		}
		exact.MaxCollateralIn, exact.MinLoanOut = sold.String(), bought.String()
	}
	return exact, nil
}
