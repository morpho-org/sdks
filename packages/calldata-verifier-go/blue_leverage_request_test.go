package calldataverifier

import (
	"bytes"
	"encoding/json"
	"math/big"
	"testing"
)

func leverageRequest(o leverageTestOrder, action string, maxZeroExFeeBPS *int) BlueLeverageRequestIntent {
	request := BlueLeverageRequestIntent{
		CommonIntent: o.intent.CommonIntent, Market: o.intent.Market,
		Limits: &LeverageLimits{
			MaxDeadline: o.deadline.String(), MaxZeroExFeeBPS: maxZeroExFeeBPS,
			MaxBorrowAssets: "99000", MinRepayAssets: o.output.String(),
		},
	}
	if action == "blue.lever" {
		request.CollateralToBuy = &Amount{"assets", o.output.String()}
		request.CollateralAssets, request.LoanAssets = &Amount{"assets", "300"}, &Amount{"assets", "1000"}
	} else {
		request.CollateralToSell, request.Limits.MaxLTV = &Amount{"assets", o.input.String()}, "1"
	}
	return request
}

func respondLeverage(t *testing.T, o leverageTestOrder, request BlueLeverageRequestIntent, estimatedSwap any, actions ...[]byte) error {
	t.Helper()
	call := o.order(t, o.swap(t, o.slippage(), actions...))
	data := map[string]any{
		"action": request.Action, "action_id": "act_1", "account": request.Account, "chain_id": request.ChainID,
		"expires_at": responseNow + 600, "status": "prepared", "simulation": map[string]any{"status": "success"},
		"calls": []any{map[string]any{"id": call.ID, "kind": call.Kind, "to": call.To, "data": call.Data, "value": call.Value}},
	}
	if estimatedSwap != nil {
		data["estimated_swap"] = estimatedSwap
	}
	input := newResponseSigner(t).sign(t, request, "/v0/actions/test", data)
	input.Registry = o.options.Registry
	result, err := VerifyActionResponse(input)
	if err == nil && len(result.Calls) != 1 {
		t.Fatalf("got %d calls", len(result.Calls))
	}
	return err
}

func feeReport(token, amount, buyAssets string) map[string]any {
	return map[string]any{
		"buy_assets": buyAssets,
		"fees":       []any{map[string]any{"kind": "swap_provider", "token_address": token, "amount": amount}},
	}
}

// leverageRequest.test.ts: "accepts a reported fee within the cap that the swap pays" and "refuses a
// fee above the cap, unreported, understated or unpaid".
func TestLeverageRequestZeroExFee(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.lever")
	id := new("order")
	sell := o.sell.Hex()
	pay := func(ppm int64) [][]byte {
		return [][]byte{o.pull(), o.transfer(t, o.sell, leverageAddr(7), ppm, 36), o.transfer(t, o.sell, o.bundle, 1_000_000, 36)}
	}
	report := feeReport(sell, "150", "200000")
	for _, tt := range []struct {
		name, field string
		cap         *int
		swap        any
		actions     [][]byte
	}{
		{"within the cap", "", new(15), report, pay(1500)},
		{"no fee", "", new(0), nil, nil},
		{"zero fee", "", new(0), feeReport(sell, "0", "200000"), nil},
		{"above the cap", "limits.max_zero_ex_fee_bps", new(14), report, pay(1500)},
		{"any fee with a zero cap", "limits.max_zero_ex_fee_bps", new(0), feeReport(sell, "1", "200000"), pay(10)},
		{"just above the cap", "limits.max_zero_ex_fee_bps", new(15), report, pay(1501)},
		{"unreported", "swap_data.payout", new(15), nil, pay(1500)},
		{"understated", "swap_data.payout", new(15), report, pay(100_000)},
		{"unpaid", "zero_ex_fee", new(15), report, nil},
		{"missing cap", "limits.max_zero_ex_fee_bps", nil, nil, nil},
		{"negative cap", "limits.max_zero_ex_fee_bps", new(-1), nil, nil},
		{"cap above 10%", "limits.max_zero_ex_fee_bps", new(1001), nil, nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			err := respondLeverage(t, o, leverageRequest(o, "blue.lever", tt.cap), tt.swap, tt.actions...)
			if tt.field == "" {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			requireError[*CalldataFeeError](t, err, tt.field, id)
		})
	}
}

// leverageRequest.test.ts: "refuses a malformed fee report".
func TestLeverageRequestMalformedFeeReport(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.lever")
	id := new("order")
	respond := func(swap any) error {
		return respondLeverage(t, o, leverageRequest(o, "blue.lever", new(15)), swap)
	}
	fee := feeReport(o.sell.Hex(), "150", "200000")["fees"].([]any)[0]
	for _, fees := range []any{nil, map[string]any{}, []any{nil}, []any{fee, fee}, feeReport("0x", "150", "1")["fees"]} {
		requireError[*CalldataFeeError](t, respond(map[string]any{"buy_assets": "200000", "fees": fees}), "zero_ex_fee", id)
	}
	requireError[*CalldataAmountError](t, respond(feeReport(o.sell.Hex(), "-1", "200000")), "zero_ex_fee.amount", id)
	requireError[*CalldataAmountError](t, respond(feeReport(o.sell.Hex(), "150", "x")), "zero_ex_fee.buy_amount", id)
}

// leverageRequest.test.ts: "a buy-token fee on a Delever is measured on the quoted buy amount".
func TestLeverageRequestBuyTokenFee(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.delever")
	id := new("order")
	respond := func(maxBPS int, swap any, ppm int64) error {
		return respondLeverage(t, o, leverageRequest(o, "blue.delever", &maxBPS), swap,
			o.pull(), o.transfer(t, o.sell, o.bundle, 1_000_000, 36), o.transfer(t, o.buy, leverageAddr(7), ppm, 36))
	}
	// The second report is slightly above 15 bps of the gross amount, as 0x estimates it.
	reported := feeReport(o.buy.Hex(), "3005", "2000000")
	for _, estimate := range []map[string]any{reported, feeReport(o.buy.Hex(), "3010", "2000000")} {
		if err := respond(15, estimate, 1500); err != nil {
			t.Fatal(err)
		}
	}
	requireError[*CalldataFeeError](t, respond(15, reported, 1515), "limits.max_zero_ex_fee_bps", id)
	requireError[*CalldataFeeError](t, respond(14, reported, 1500), "limits.max_zero_ex_fee_bps", id)
	requireError[*CalldataFeeError](t, respond(15, reported, 50_000), "swap_data.payout", id)
	requireError[*CalldataFeeError](t, respond(15, feeReport(o.buy.Hex(), "10526315", "200000000"), 50_000), "limits.max_zero_ex_fee_bps", id)
}

// A variable decoded twice must not keep the first request's limits.
func TestLeverageRequestReuse(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.lever")
	calls := []CalldataCall{o.order(t, o.swap(t, o.slippage()))}
	request := leverageRequest(o, "blue.lever", new(0))
	full, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	for field, limits := range map[string]*LeverageLimits{
		"limits":                   nil,
		"limits.max_borrow_assets": {MaxDeadline: o.deadline.String(), MaxZeroExFeeBPS: new(0)},
	} {
		request.Limits = limits
		partial, err := json.Marshal(request)
		if err != nil {
			t.Fatal(err)
		}
		if limits == nil {
			partial = bytes.Replace(partial, []byte(`,"limits":null`), nil, 1)
		}
		var reused BlueLeverageRequestIntent
		for _, data := range [][]byte{full, partial} {
			if err := json.Unmarshal(data, &reused); err != nil {
				t.Fatal(err)
			}
		}
		_, err = VerifyCalldata(reused, calls, o.options)
		if limits == nil {
			requireError[*CalldataCallError](t, err, field, new("order"))
		} else {
			requireError[*CalldataAmountError](t, err, field, new("order"))
		}
	}
}

// leverageRequest.test.ts: "refuses a signature request: the leverage bundle takes none".
func TestLeverageRequestRefusesSignatures(t *testing.T) {
	limit := 0
	o := newLeverageTestOrder(t, "blue.lever")
	request := leverageRequest(o, "blue.lever", &limit)
	request.ChainID, request.Account = 8453, signatureAccount
	_, err := respondSignatures(t, request, []any{permitRequest(nil, nil, nil)}, nil)
	requireError[*CalldataCallError](t, err, "signatures", new("signature_0"))
}

func TestLeverageRequestPointerIntent(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.delever")
	request := leverageRequest(o, "blue.delever", new(0))
	calls := []CalldataCall{o.order(t, o.swap(t, o.slippage()))}
	if _, err := VerifyCalldata(&request, calls, o.options); err != nil {
		t.Fatal(err)
	}
	request.CollateralToSell.Value = new(big.Int).Add(o.input, big.NewInt(1)).String()
	_, err := VerifyCalldata(&request, calls, o.options)
	requireError[*CalldataAmountError](t, err, "collateral_to_sell", new("order"))
}
