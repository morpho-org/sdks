package calldataverifier

import (
	"encoding/json"
	"errors"
	"math/big"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
)

type leverageTestOrder struct {
	intent                     BlueLeverageCalldataIntent
	market                     blueMarketParams
	chain                      Deployment
	options                    VerifyOptions
	bundle, settler, sell, buy common.Address
	input, output, deadline    *big.Int
}

func leverageAddr(n byte) common.Address { return common.Address{19: n} }

func newLeverageTestOrder(t *testing.T, action string) leverageTestOrder {
	t.Helper()
	const ink = 57073
	bundle := leverageAddr(3)
	registry, err := NewRegistry(map[uint64]Deployment{ink: {ZeroExLeverageBundlesV1: bundle.Hex()}})
	if err != nil {
		t.Fatal(err)
	}
	o := leverageOrderFixture(action, ink, registry.chains[ink], bundle)
	o.options.Registry = registry
	return o
}

func leverageOrderFixture(action string, chainID uint64, chain Deployment, bundle common.Address) leverageTestOrder {
	o := leverageTestOrder{
		market: blueMarketParams{LoanToken: leverageAddr(1), CollateralToken: leverageAddr(2), Lltv: big.NewInt(800_000_000_000_000_000)},
		chain:  chain, bundle: bundle, settler: leverageAddr(4),
		input: big.NewInt(100_000), output: big.NewInt(200_000), deadline: big.NewInt(1_800_000_000),
	}
	o.sell, o.buy = o.market.CollateralToken, o.market.LoanToken
	if action == "blue.lever" {
		o.sell, o.buy = o.buy, o.sell
	}
	o.intent = BlueLeverageCalldataIntent{
		CommonIntent: CommonIntent{ChainID: chainID, Account: leverageAddr(5).Hex(), Action: action},
		Market:       blueMarketID(o.market), Deadline: o.deadline.String(),
		CollateralAssets: "300", LoanAssets: "1000", MinCollateralToBuy: o.output.String(), MaxBorrowAssets: "99000",
		MaxCollateralToSell: o.input.String(), MinRepayAssets: o.output.String(),
		MaxCollateralIn: o.input.String(), MinLoanOut: o.output.String(),
	}
	if action == "blue.delever" {
		o.intent.MaxLTV = "1"
	}
	return o
}

func leverageTestData(t *testing.T, key, methodName string, args ...any) []byte {
	t.Helper()
	data, err := defaultSnapshot.abis[key].Pack(methodName, args...)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func leverageTestCall(id string, to common.Address, data []byte) CalldataCall {
	return CalldataCall{ID: id, Kind: id, To: to.Hex(), Data: hexutil.Encode(data), Value: "0"}
}

func (o leverageTestOrder) order(t *testing.T, swap []byte) CalldataCall {
	t.Helper()
	args := []any{o.market, o.input, o.output, swap}
	switch o.intent.Action {
	case "blue.lever":
		args = []any{o.market, big.NewInt(300), big.NewInt(1000), o.output, big.NewInt(99_000), swap, big.NewInt(1), []blueReallocation{}, big.NewInt(0), o.deadline, common.Address{}}
	case "blue.delever":
		args = append(args, big.NewInt(1), o.deadline)
	case "blue.close":
		args = append(args, o.deadline)
	}
	return leverageTestCall("order", o.bundle, leverageTestData(t, "zeroExLeverageBundle", blueLeverageFunctions[o.intent.Action], args...))
}

func (o leverageTestOrder) patchOrder(t *testing.T, call CalldataCall, fields map[int]any) CalldataCall {
	t.Helper()
	decoded, err := decodeLeverageCall(call, "zeroExLeverageBundle")
	if err != nil {
		t.Fatal(err)
	}
	for i, value := range fields {
		decoded.Args[i] = value
	}
	call.Data = hexutil.Encode(leverageTestData(t, "zeroExLeverageBundle", decoded.FunctionName, decoded.Args...))
	return call
}

func (o leverageTestOrder) swap(t *testing.T, slippage settlerSlippage, actions ...[]byte) []byte {
	t.Helper()
	execute := leverageTestData(t, "zeroExSettler", "execute", slippage, actions, [32]byte{})
	return leverageTestData(t, "zeroExAllowanceHolder", "exec", o.settler, o.sell, o.input, o.settler, execute)
}

func (o leverageTestOrder) slippage() settlerSlippage {
	return settlerSlippage{o.bundle, o.buy, o.output}
}

func (o leverageTestOrder) authorize(t *testing.T) CalldataCall {
	t.Helper()
	return leverageTestCall("authorization", common.HexToAddress(o.chain.Blue), leverageTestData(t, "blue", "setAuthorization", o.bundle, true))
}

func (o leverageTestOrder) approval(t *testing.T, token common.Address, amount *big.Int) CalldataCall {
	t.Helper()
	return leverageTestCall("approval", token, leverageTestData(t, "erc20", "approve", o.bundle, amount))
}

func (o leverageTestOrder) verify(t *testing.T, actions ...[]byte) error {
	t.Helper()
	_, err := VerifyCalldata(o.intent, []CalldataCall{o.order(t, o.swap(t, o.slippage(), actions...))}, o.options)
	return err
}

func TestBlueLeverageActions(t *testing.T) {
	for _, action := range []string{"blue.lever", "blue.delever", "blue.close"} {
		t.Run(action, func(t *testing.T) {
			o := newLeverageTestOrder(t, action)
			var calls []CalldataCall
			if action == "blue.lever" {
				calls = append(calls, o.approval(t, o.buy, big.NewInt(0)), o.approval(t, o.buy, big.NewInt(300)), o.approval(t, o.sell, big.NewInt(1000)))
			}
			calls = append(calls, o.authorize(t), o.order(t, o.swap(t, o.slippage())))
			if action == "blue.lever" && !strings.HasPrefix(calls[len(calls)-1].Data, "0xa4cb68e2") {
				t.Fatal("unexpected Lever selector")
			}
			raw, err := json.Marshal(o.intent)
			if err != nil {
				t.Fatal(err)
			}
			var intent BlueLeverageCalldataIntent
			if err := json.Unmarshal(raw, &intent); err != nil {
				t.Fatal(err)
			}
			decoded, err := VerifyCalldata(&intent, calls, o.options)
			if err != nil {
				t.Fatal(err)
			}
			if len(decoded) != len(calls) || decoded[len(decoded)-1].FunctionName != blueLeverageFunctions[action] {
				t.Fatalf("unexpected checked calls: %+v", decoded)
			}
		})
	}
}

func TestBlueLeverageLeverLimits(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.lever")
	base := o.order(t, o.swap(t, o.slippage()))
	leg := blueReallocation{Vault: leverageAddr(6), Adapter: leverageAddr(7), MarketParams: o.market,
		FromIdle: true, SourceMarketParams: o.market, Assets: big.NewInt(1), Penalty: 10_000_000_000_000_000}
	other := leg
	other.Vault = leverageAddr(8)
	reallocated := o
	reallocated.input = big.NewInt(99_998)
	swap := reallocated.swap(t, o.slippage())
	call := o.patchOrder(t, base, map[int]any{5: swap, 7: []blueReallocation{leg, other}, 8: big.NewInt(2)})
	if _, err := VerifyCalldata(o.intent, []CalldataCall{call}, o.options); err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		name, class, field string
		fields             map[int]any
	}{
		{"round each leg", "amount", "penalty_assets", map[int]any{7: []blueReallocation{leg, other}, 8: big.NewInt(1)}},
		{"duplicate idle", "call", "reallocations", map[int]any{7: []blueReallocation{leg, leg}}},
		{"over 100 bps", "fee", "reallocations.penalty", map[int]any{7: []blueReallocation{func() blueReallocation { v := leg; v.Penalty++; return v }()}}},
		{"over borrow", "amount", "reallocations", map[int]any{7: []blueReallocation{func() blueReallocation { v := leg; v.Assets = big.NewInt(99_001); return v }()}}},
		{"unlimited ltv", "amount", "max_ltv", map[int]any{6: maxUint256}},
		{"wrong deadline", "amount", "deadline", map[int]any{9: big.NewInt(1)}},
		{"zero minimum", "amount", "min_collateral_to_buy", map[int]any{3: big.NewInt(0)}},
		{"unexpected wrap", "target", "wrapped_native", map[int]any{10: leverageAddr(1)}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			call := o.patchOrder(t, base, tt.fields)
			_, err := VerifyCalldata(o.intent, []CalldataCall{call}, o.options)
			requireLeverageError(t, err, tt.class, tt.field, &call.ID)
		})
	}
	o.market.CollateralToken = common.HexToAddress(o.chain.WNative)
	o.buy = o.market.CollateralToken
	o.intent.Market = blueMarketID(o.market)
	o.intent.Funding = &Funding{Type: "native", MaxNativeAssets: "301"}
	base = o.patchOrder(t, o.order(t, o.swap(t, o.slippage())), map[int]any{10: o.buy})
	base.Value = "300"
	if _, err := VerifyCalldata(o.intent, []CalldataCall{base}, o.options); err != nil {
		t.Fatal(err)
	}
	base.Value = "301"
	_, err := VerifyCalldata(o.intent, []CalldataCall{base}, o.options)
	requireError[*CalldataAmountError](t, err, "value", &base.ID)
}

func TestBlueLeveragePrerequisites(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.lever")
	order := o.order(t, o.swap(t, o.slippage()))
	approval, authorization := o.approval(t, o.buy, big.NewInt(300)), o.authorize(t)
	excess := o.approval(t, o.buy, big.NewInt(301))
	over := o.approval(t, o.buy, maxUint256)
	badAuth := leverageTestCall("authorization", common.HexToAddress(o.chain.Blue), leverageTestData(t, "blue", "setAuthorization", leverageAddr(8), true))
	for _, tt := range []struct {
		name, class, field string
		calls              []CalldataCall
		id                 *string
	}{
		{"no calls", "call", "calls", nil, nil},
		{"approve above pull", "amount", "approval.amount", []CalldataCall{excess, order}, &excess.ID},
		{"over approve", "amount", "approval.amount", []CalldataCall{over, order}, &over.ID},
		{"approval after auth", "call", "approval", []CalldataCall{authorization, approval, order}, &approval.ID},
		{"duplicate approval", "call", "approval", []CalldataCall{approval, approval, order}, &approval.ID},
		{"duplicate authorization", "call", "authorization", []CalldataCall{authorization, authorization, order}, &authorization.ID},
		{"wrong authorized bundle", "target", "authorization.spender", []CalldataCall{badAuth, order}, &badAuth.ID},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, err := VerifyCalldata(o.intent, tt.calls, o.options)
			requireAdapterError(t, err, tt.class, tt.field, tt.id)
		})
	}
	if _, _, err := leveragePrerequisites([]CalldataCall{over}, o.bundle.Hex(), o.chain, []leveragePull{{o.buy, big.NewInt(300)}}, true, false); err != nil {
		t.Fatal(err)
	}
	_, err := VerifyCalldata(o.intent, []CalldataCall{order})
	requireError[*CalldataTargetError](t, err, "to", &order.ID)
}

func TestBlueLeverageShippedApproval(t *testing.T) {
	const base = 8453
	chain := defaultSnapshot.Deployments[base]
	o := leverageOrderFixture("blue.lever", base, chain, common.HexToAddress("0xb693602B277174b5D5808395820885d4C5Ae75FB"))
	calls := []CalldataCall{
		o.approval(t, o.buy, maxUint256),
		o.approval(t, o.sell, maxUint256),
		o.authorize(t),
		o.order(t, o.swap(t, o.slippage())),
	}
	if _, err := VerifyCalldata(o.intent, calls); err != nil {
		t.Fatal(err)
	}
}

func settlerTestWords(signature string, words ...*big.Int) []byte {
	data := append([]byte(nil), crypto.Keccak256([]byte(signature))[:4]...)
	for _, n := range words {
		data = append(data, n.FillBytes(make([]byte, 32))...)
	}
	return data
}

func (o leverageTestOrder) pull() []byte {
	return settlerTestWords("TRANSFER_FROM(address,((address,uint256),uint256,uint256),bytes)",
		new(big.Int).SetBytes(o.settler[:]), new(big.Int).SetBytes(o.sell[:]), o.input, big.NewInt(0), o.deadline, big.NewInt(192), big.NewInt(0))
}

func (o leverageTestOrder) transfer(t *testing.T, token, recipient common.Address, ppm, offset int64) []byte {
	t.Helper()
	inner := leverageTestData(t, "erc20", "transfer", recipient, big.NewInt(0))
	return leverageTestData(t, "zeroExSettlerBasic", "BASIC", token, big.NewInt(ppm), token, big.NewInt(offset), inner)
}

func TestBlueLeverageSwapEnvelope(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.close")
	id := "order"
	execute := leverageTestData(t, "zeroExSettler", "execute", o.slippage(), [][]byte{}, [32]byte{})
	for _, tt := range []struct {
		name, class, field string
		swap               []byte
	}{
		{"empty exec", "decode", "swap_data", nil},
		{"empty execute", "decode", "swap_data", leverageTestData(t, "zeroExAllowanceHolder", "exec", o.settler, o.sell, o.input, o.settler, []byte{})},
		{"wrong operator", "target", "swap_data", leverageTestData(t, "zeroExAllowanceHolder", "exec", o.bundle, o.sell, o.input, o.settler, execute)},
		{"wrong sell token", "target", "swap_data", leverageTestData(t, "zeroExAllowanceHolder", "exec", o.settler, o.buy, o.input, o.settler, execute)},
		{"wrong input", "amount", "swap_data.amount", leverageTestData(t, "zeroExAllowanceHolder", "exec", o.settler, o.sell, big.NewInt(1), o.settler, execute)},
		{"wrong buy token", "target", "swap_data", o.swap(t, settlerSlippage{o.bundle, o.sell, o.output})},
		{"below floor", "amount", "swap_data.min_amount_out", o.swap(t, settlerSlippage{o.bundle, o.buy, big.NewInt(1)})},
		{"short permit", "call", "swap_data", o.swap(t, o.slippage(), settlerTestWords("TRANSFER_FROM(address,((address,uint256),uint256,uint256),bytes)", o.input, o.input, o.input, o.input, big.NewInt(1)))},
		{"malformed time check", "decode", "swap_data", o.swap(t, o.slippage(), settlerTestWords("NATIVE_CHECK(uint256,uint256)"))},
		{"unknown action", "call", "swap_data", o.swap(t, o.slippage(), []byte{1, 2, 3, 4})},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, err := VerifyCalldata(o.intent, []CalldataCall{o.order(t, tt.swap)}, o.options)
			requireAdapterError(t, err, tt.class, tt.field, &id)
			if errors.Unwrap(err) == nil {
				t.Fatal("missing swap rejection cause")
			}
		})
	}
	_, err := VerifyCalldata(o.intent, []CalldataCall{o.order(t, o.swap(t, settlerSlippage{o.settler, o.buy, o.output}))}, o.options)
	requireError[*CalldataRecipientError](t, err, "swap_data.recipient", &id)
	zeroSlip := settlerSlippage{MinAmountOut: big.NewInt(0)}
	if _, err := VerifyCalldata(o.intent, []CalldataCall{o.order(t, o.swap(t, zeroSlip))}, o.options); err != nil {
		t.Fatal(err)
	}
}

func TestBlueLeverageApprovedFees(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.lever")
	id := "order"
	integrator := leverageAddr(6)
	self := leverageAddr(7)
	fee := &LeverageSwapFee{PPM: 10_000, Recipient: integrator.Hex(), Token: o.sell.Hex(), Assets: "1000"}
	sellFee := &ZeroExFee{Token: o.sell.Hex(), Amount: "150"}
	buyFee := &ZeroExFee{Token: o.buy.Hex(), Amount: "300"}
	integratorPay := o.transfer(t, o.sell, integrator, 10_000, 36)
	sellPay := o.transfer(t, o.sell, self, 1500, 36)
	buyPay := o.transfer(t, o.buy, self, 1500, 36)
	settle := settlerTestWords("CHECK_SLIPPAGE(bool)", big.NewInt(0))
	amm := settlerTestWords("UNISWAPV3(address,uint256,bytes,uint256)")
	selectPayout := leverageTestData(t, "zeroExSettlerSelect", "SELECT", big.NewInt(10), o.buy, []*big.Int{big.NewInt(1)}, [][][]byte{{sellPay}})
	for _, tt := range []struct {
		name, class, field string
		integrator         *LeverageSwapFee
		quote              *ZeroExFee
		actions            [][]byte
	}{
		{"no fees", "", "", nil, nil, nil},
		{"integrator", "", "", fee, nil, [][]byte{integratorPay}},
		{"sell token and integrator", "", "", fee, sellFee, [][]byte{integratorPay, sellPay}},
		{"sell token alone", "", "", nil, sellFee, [][]byte{sellPay}},
		{"buy token and integrator", "", "", fee, buyFee, [][]byte{integratorPay, amm, buyPay, settle}},
		{"buy token before refund", "", "", nil, buyFee, [][]byte{amm, buyPay, o.transfer(t, o.sell, o.bundle, 1500, 36)}},
		{"undeclared", "fee", "swap_data.payout", nil, nil, [][]byte{sellPay}},
		{"nested payout", "fee", "swap_data.payout", nil, sellFee, [][]byte{selectPayout}},
		{"wrong rate", "fee", "swap_fee", fee, nil, [][]byte{o.transfer(t, o.sell, integrator, 10_001, 36)}},
		{"wrong offset", "decode", "swap_data", fee, nil, [][]byte{o.transfer(t, o.sell, integrator, 10_000, 4)}},
		{"wrong amount", "fee", "swap_fee.assets", &LeverageSwapFee{PPM: 10_000, Recipient: integrator.Hex(), Token: o.sell.Hex(), Assets: "999"}, nil, [][]byte{integratorPay}},
		{"missing 0x payout", "fee", "zero_ex_fee", fee, sellFee, [][]byte{integratorPay}},
		{"missing integrator payout", "fee", "swap_fee", fee, nil, nil},
		{"duplicate integrator", "fee", "swap_fee", fee, nil, [][]byte{integratorPay, integratorPay}},
		{"misplaced buy fee", "fee", "swap_data.payout", nil, buyFee, [][]byte{buyPay, settle}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			o.intent.SwapFee, o.intent.ZeroExFee = tt.integrator, tt.quote
			err := o.verify(t, append([][]byte{o.pull()}, tt.actions...)...)
			if tt.field != "" {
				requireLeverageError(t, err, tt.class, tt.field, &id)
			} else if err != nil {
				t.Fatal(err)
			}
		})
	}
	o = newLeverageTestOrder(t, "blue.delever")
	o.intent.ZeroExFee = &ZeroExFee{Token: o.buy.Hex(), Amount: "600"}
	actions := [][]byte{o.pull(), amm, o.transfer(t, o.buy, self, 1500, 36), settle}
	requireError[*CalldataFeeError](t, o.verify(t, actions...), "zero_ex_fee.buy_amount", &id)
	buyAmount := "400000"
	o.intent.ZeroExFee.BuyAmount = &buyAmount
	if err := o.verify(t, actions...); err != nil {
		t.Fatal(err)
	}
}

func TestBlueLeverageJSONFees(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.close")
	for _, tt := range []struct{ json, field string }{
		{`{"swap_fee":null,"zero_ex_fee":null}`, ""},
		{`{"swap_fee":[]}`, "swap_fee"},
		{`{"swap_fee":{"ppm":0.25}}`, "swap_fee.ppm"},
		{`{"swap_fee":{"PPM":1}}`, "swap_fee.ppm"},
		{`{"zero_ex_fee":{"token":1}}`, "zero_ex_fee.token"},
		{`{"zero_ex_fee":{"token":"0x0000000000000000000000000000000000000001","amount":"1","buy_amount":null}}`, "zero_ex_fee.buy_amount"},
	} {
		intent := o.intent
		intent.MaxFeeBPS = 1
		if err := json.Unmarshal([]byte(tt.json), &intent); err != nil {
			t.Fatal(err)
		}
		o.intent = intent
		err := o.verify(t)
		if tt.field != "" {
			id := "order"
			requireError[*CalldataFeeError](t, err, tt.field, &id)
		} else if err != nil {
			t.Fatal(err)
		}
		o.intent.SwapFee, o.intent.ZeroExFee = nil, nil
	}
}

func requireLeverageError(t *testing.T, err error, class, field string, id *string) {
	t.Helper()
	if class == "fee" {
		requireError[*CalldataFeeError](t, err, field, id)
		return
	}
	requireAdapterError(t, err, class, field, id)
}

func TestBlueDeleverMaxLTVBelowLLTV(t *testing.T) {
	o := newLeverageTestOrder(t, "blue.delever")
	base := o.order(t, o.swap(t, o.slippage()))
	lltv := o.market.Lltv
	for _, tt := range []struct {
		name   string
		maxLTV *big.Int
		ok     bool
	}{
		{"one wei below the LLTV", new(big.Int).Sub(lltv, big.NewInt(1)), true},
		{"at the LLTV", lltv, false},
		{"one wei above the LLTV", new(big.Int).Add(lltv, big.NewInt(1)), false},
		{"unlimited", maxUint256, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			// The intent requests the same value, so only the LLTV bound can refuse it.
			o.intent.MaxLTV = tt.maxLTV.String()
			call := o.patchOrder(t, base, map[int]any{4: tt.maxLTV})
			_, err := VerifyCalldata(o.intent, []CalldataCall{call}, o.options)
			if tt.ok {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			requireLeverageError(t, err, "amount", "max_ltv", &call.ID)
		})
	}
}
