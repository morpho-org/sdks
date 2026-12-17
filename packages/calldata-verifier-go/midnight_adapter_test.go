package calldataverifier

import (
	"encoding/json"
	"math/big"
	"testing"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
)

type adapterTestFill struct {
	Offer        midnightOffer
	RatifierData []byte
	Units        *big.Int
}

type adapterTestOrder struct {
	intent                       MidnightAdapterIntent
	market                       midnightMarket
	fills                        []adapterTestFill
	target, bound, deadline, fee *big.Int
	callback                     []byte
	bundle                       common.Address
	options                      VerifyOptions
}

func adapterTestPack(t *testing.T, args abi.Arguments, values ...any) []byte {
	t.Helper()
	data, err := args.Pack(values...)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func adapterTestMarketID(t *testing.T, market midnightMarket) string {
	t.Helper()
	id, err := midnightMarketID(market)
	if err != nil {
		t.Fatal(err)
	}
	return id.Hex()
}

func newAdapterTestOrder(t *testing.T, buy bool) adapterTestOrder {
	t.Helper()
	address := func(n byte) common.Address { return common.Address{19: n} }
	market := midnightMarket{
		ChainId: big.NewInt(1), Midnight: common.HexToAddress(defaultSnapshot.Deployments[1].Midnight),
		LoanToken: address(1), Maturity: big.NewInt(3600), RcfThreshold: big.NewInt(0),
		CollateralParams: []midnightCollateral{{
			Token: address(2), Lltv: big.NewInt(800_000_000_000_000_000), LiquidationCursor: big.NewInt(0), Oracle: address(3),
		}},
	}
	offer := midnightOffer{
		Market: market, Maker: address(4), Buy: !buy, Group: common.Hash{31: 5},
		Start: big.NewInt(1), Expiry: big.NewInt(900), Tick: big.NewInt(0),
		MaxUnits: big.NewInt(100), MaxAssets: big.NewInt(0), ContinuousFeeCap: big.NewInt(10),
	}
	if buy {
		offer.ReceiverIfMakerIsSeller = offer.Maker
	}
	order := adapterTestOrder{
		intent: MidnightAdapterIntent{
			CommonIntent: CommonIntent{ChainID: 1, Account: address(6).Hex(), Action: "vault_v2.midnight_adapter_sell"},
			Vault:        address(7).Hex(), Adapter: address(8).Hex(), Asset: market.LoanToken.Hex(),
			MarketID: adapterTestMarketID(t, market), Group: common.Hash(offer.Group).Hex(),
			Amount: Amount{Unit: "units", Value: "10"}, Guard: &MidnightGuard{Type: "min_assets", Value: "8"},
		},
		market: market, fills: []adapterTestFill{{Offer: offer, Units: big.NewInt(10)}},
		target: big.NewInt(10), bound: big.NewInt(9), fee: big.NewInt(3), deadline: big.NewInt(400), bundle: address(9),
	}
	if buy {
		order.intent.Action = "vault_v2.midnight_adapter_buy"
		order.intent.Guard = &MidnightGuard{Type: "max_assets", Value: "10"}
		order.setFunding(t, &MidnightAdapterFunding{Type: "idle"}, common.Address{}, nil)
	}
	registry, err := NewRegistry(map[uint64]Deployment{1: {MidnightAdapterBundlesV1: order.bundle.Hex()}})
	if err != nil {
		t.Fatal(err)
	}
	order.options.Registry = registry
	return order
}

func (o *adapterTestOrder) setFunding(t *testing.T, intent *MidnightAdapterFunding, adapter common.Address, data []byte) {
	t.Helper()
	o.intent.Funding = intent
	o.callback = adapterTestPack(t, midnightAdapterCallbackArgs, adapter, data, common.Address{})
}

func (o adapterTestOrder) call(t *testing.T, side, unit string) CalldataCall {
	t.Helper()
	name := "midnightAdapterBundlesV1" + side + "With" + unit + "Target"
	method := defaultSnapshot.abis["midnightAdapterBundle"].Methods[name]
	args := []any{common.HexToAddress(o.intent.Adapter), o.market, o.target, o.bound, o.fills}
	if side == "Buy" {
		args = append(args, o.callback, o.fee)
	}
	args = append(args, o.deadline)
	data := adapterTestPack(t, method.Inputs, args...)
	return CalldataCall{ID: "order", Kind: "order", To: o.bundle.Hex(), Value: "0", Data: hexutil.Encode(append(append([]byte(nil), method.ID...), data...))}
}

func TestMidnightAdapterOrders(t *testing.T) {
	for _, tt := range []struct {
		side, unit, intentUnit, guard, value string
		target, bound                        *big.Int
	}{
		{"Buy", "Units", "units", "max_assets", "10", big.NewInt(10), big.NewInt(9)},
		{"Buy", "Assets", "assets", "min_units", "10", big.NewInt(10), big.NewInt(11)},
		{"Sell", "Units", "units", "min_assets", "8", big.NewInt(10), big.NewInt(9)},
		{"Sell", "Assets", "assets", "max_units", "12", big.NewInt(10), big.NewInt(11)},
		{"Sell", "Units", "all", "slippage", "", maxUint256, big.NewInt(9)},
	} {
		t.Run(tt.side+"/"+tt.intentUnit, func(t *testing.T) {
			o := newAdapterTestOrder(t, tt.side == "Buy")
			o.target, o.bound = tt.target, tt.bound
			o.intent.Amount.Unit = tt.intentUnit
			o.intent.Guard = &MidnightGuard{Type: tt.guard, Value: tt.value}
			maker := o.fills[0].Offer.Maker.Hex()
			o.intent.Maker = &maker
			if tt.side == "Buy" {
				fee := "3"
				o.intent.MaxContinuousFee = &fee
			}
			raw, err := json.Marshal(o.intent)
			if err != nil {
				t.Fatal(err)
			}
			var decodedIntent MidnightAdapterIntent
			if err := json.Unmarshal(raw, &decodedIntent); err != nil {
				t.Fatal(err)
			}
			call := o.call(t, tt.side, tt.unit)
			got, err := VerifyCalldata(&decodedIntent, []CalldataCall{call}, o.options)
			if err != nil {
				t.Fatal(err)
			}
			if len(got) != 1 || got[0].Call != call || got[0].FunctionName != "midnightAdapterBundlesV1"+tt.side+"With"+tt.unit+"Target" {
				t.Fatalf("unexpected decoded calls: %+v", got)
			}
		})
	}
}

func TestMidnightAdapterOrderErrors(t *testing.T) {
	for _, tt := range []struct {
		name, kind, field string
		change            func(*adapterTestOrder)
		changeCall        func(CalldataCall) []CalldataCall
	}{
		{"empty calls", "call", "calls", nil, func(CalldataCall) []CalldataCall { return nil }},
		{"multiple calls", "call", "calls", nil, func(c CalldataCall) []CalldataCall { return []CalldataCall{c, c} }},
		{"missing registry", "target", "to", func(o *adapterTestOrder) { o.options.Registry = nil }, nil},
		{"wrong bundle", "target", "to", nil, func(c CalldataCall) []CalldataCall { c.To = common.Address{1}.Hex(); return []CalldataCall{c} }},
		{"value", "amount", "value", nil, func(c CalldataCall) []CalldataCall { c.Value = "00"; return []CalldataCall{c} }},
		{"invalid selector", "decode", "data", nil, func(c CalldataCall) []CalldataCall { c.Data = "0x123"; return []CalldataCall{c} }},
		{"unknown selector", "call", "function", nil, func(c CalldataCall) []CalldataCall { c.Data = "0x12345678"; return []CalldataCall{c} }},
		{"wrong side", "call", "function", func(o *adapterTestOrder) { o.intent.Action = "vault_v2.midnight_adapter_sell" }, nil},
		{"missing vault", "target", "vault", func(o *adapterTestOrder) { o.intent.Vault = "" }, nil},
		{"adapter equals account", "target", "adapter", func(o *adapterTestOrder) { o.intent.Adapter = o.intent.Account }, nil},
		{"zero adapter", "target", "adapter", func(o *adapterTestOrder) { o.intent.Adapter = common.Address{}.Hex() }, nil},
		{"wrong market", "target", "market", func(o *adapterTestOrder) { o.intent.MarketID = common.Hash{}.Hex() }, nil},
		{"wrong chain", "target", "market", func(o *adapterTestOrder) { o.market.ChainId = big.NewInt(2) }, nil},
		{"wrong asset", "target", "asset", func(o *adapterTestOrder) { o.intent.Asset = common.Address{1}.Hex() }, nil},
		{"zero target", "amount", "amount", func(o *adapterTestOrder) { o.target = big.NewInt(0) }, nil},
		{"all buy", "amount", "amount", func(o *adapterTestOrder) { o.target = maxUint256; o.intent.Amount.Unit = "all" }, nil},
		{"wrong amount", "amount", "amount", func(o *adapterTestOrder) { o.intent.Amount.Value = "11" }, nil},
		{"wrong guard", "unsupported", "guard.type", func(o *adapterTestOrder) { o.intent.Guard.Type = "min_assets" }, nil},
		{"missing guard", "unsupported", "guard.type", func(o *adapterTestOrder) { o.intent.Guard = nil }, nil},
		{"explicit guard exceeded", "amount", "guard.value", func(o *adapterTestOrder) { o.bound = big.NewInt(11) }, nil},
		{"zero slippage bound", "amount", "max_assets", func(o *adapterTestOrder) { o.intent.Guard.Type = "slippage"; o.bound = big.NewInt(0) }, nil},
		{"large slippage bound", "amount", "max_assets", func(o *adapterTestOrder) { o.intent.Guard.Type = "slippage"; o.bound = maxUint256 }, nil},
		{"malformed group", "target", "group", func(o *adapterTestOrder) { o.intent.Group = "invalid" }, nil},
		{"wrong group", "target", "group", func(o *adapterTestOrder) { o.fills[0].Offer.Group = common.Hash{} }, nil},
		{"wrong fill market", "target", "market", func(o *adapterTestOrder) { o.fills[0].Offer.Market.Maturity = big.NewInt(42) }, nil},
		{"wrong fill side", "call", "offer_fills", func(o *adapterTestOrder) { o.fills[0].Offer.Buy = true }, nil},
		{"zero fill", "call", "offer_fills", func(o *adapterTestOrder) { o.fills[0].Units = big.NewInt(0) }, nil},
		{"account maker", "call", "offer_fills", func(o *adapterTestOrder) { o.fills[0].Offer.Maker = common.HexToAddress(o.intent.Account) }, nil},
		{"adapter maker", "call", "offer_fills", func(o *adapterTestOrder) { o.fills[0].Offer.Maker = common.HexToAddress(o.intent.Adapter) }, nil},
		{"vault maker", "call", "offer_fills", func(o *adapterTestOrder) { o.fills[0].Offer.Maker = common.HexToAddress(o.intent.Vault) }, nil},
		{"different makers", "call", "offer_fills", func(o *adapterTestOrder) {
			second := o.fills[0]
			second.Offer.Maker = common.Address{1}
			o.fills = append(o.fills, second)
		}, nil},
		{"wrong requested maker", "call", "offer_fills", func(o *adapterTestOrder) {
			maker := common.Address{1}.Hex()
			o.intent.Maker = &maker
		}, nil},
		{"reduce only", "unsupported", "offer.reduce_only", func(o *adapterTestOrder) { o.fills[0].Offer.ReduceOnly = true }, nil},
		{"zero seller receiver", "call", "offer_fills", func(o *adapterTestOrder) { o.fills[0].Offer.ReceiverIfMakerIsSeller = common.Address{} }, nil},
		{"zero deadline", "amount", "deadline", func(o *adapterTestOrder) { o.deadline = big.NewInt(0) }, nil},
		{"sentinel deadline", "amount", "deadline", func(o *adapterTestOrder) { o.deadline = maxUint256 }, nil},
		{"fee above cap", "amount", "max_continuous_fee", func(o *adapterTestOrder) { cap := "2"; o.intent.MaxContinuousFee = &cap }, nil},
		{"invalid fee cap", "amount", "max_continuous_fee", func(o *adapterTestOrder) { cap := "-1"; o.intent.MaxContinuousFee = &cap }, nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			o := newAdapterTestOrder(t, true)
			if tt.change != nil {
				tt.change(&o)
			}
			call := o.call(t, "Buy", "Units")
			calls := []CalldataCall{call}
			if tt.changeCall != nil {
				calls = tt.changeCall(call)
			}
			_, err := VerifyCalldata(o.intent, calls, o.options)
			var id *string
			if len(calls) != 0 {
				id = &calls[0].ID
			}
			requireAdapterError(t, err, tt.kind, tt.field, id)
		})
	}
}

func requireAdapterError(t *testing.T, err error, kind, field string, id *string) {
	t.Helper()
	switch kind {
	case "amount":
		requireError[*CalldataAmountError](t, err, field, id)
	case "call":
		requireError[*CalldataCallError](t, err, field, id)
	case "decode":
		requireError[*CalldataDecodeError](t, err, field, id)
	case "target":
		requireError[*CalldataTargetError](t, err, field, id)
	case "unsupported":
		requireError[*CalldataUnsupportedError](t, err, field, id)
	default:
		t.Fatalf("unexpected test error type %q", kind)
	}
}

func TestMidnightAdapterFunding(t *testing.T) {
	o := newAdapterTestOrder(t, true)
	zero, other, adapter := common.Address{}, common.Address{1}, common.HexToAddress(o.intent.Adapter)
	marketArgs := defaultSnapshot.abis["midnight"].Methods["withdraw"].Inputs[:1]
	sameMarket := adapterTestPack(t, marketArgs, o.market)
	market := o.market
	market.Maturity = big.NewInt(800)
	marketData := adapterTestPack(t, marketArgs, market)
	marketID := adapterTestMarketID(t, market)
	market.LoanToken = other
	wrongAssetData := adapterTestPack(t, marketArgs, market)
	wrongAssetID := adapterTestMarketID(t, market)
	blueMarket := blueMarketParams{LoanToken: o.market.LoanToken, Lltv: big.NewInt(0)}
	blueData := adapterTestPack(t, defaultSnapshot.market, blueMarket)
	blueID := crypto.Keccak256Hash(blueData).Hex()
	blueMarket.LoanToken = other
	wrongBlueData := adapterTestPack(t, defaultSnapshot.market, blueMarket)
	wrongBlueID := crypto.Keccak256Hash(wrongBlueData).Hex()
	for _, tt := range []struct {
		name, typ, id    string
		expected, actual common.Address
		data             []byte
		kind, field      string
	}{
		{"idle", "idle", "", zero, zero, nil, "", ""},
		{"same adapter", "midnight_market", marketID, zero, adapter, marketData, "", ""},
		{"external Midnight", "midnight_adapter", marketID, other, other, marketData, "", ""},
		{"Blue market", "morpho_market_v1_adapter", blueID, other, other, blueData, "", ""},
		{"Blue vault", "morpho_vault_v1_adapter", "", other, other, nil, "", ""},
		{"unknown funding", "wallet", "", zero, zero, nil, "unsupported", "funding.type"},
		{"omitted funding", "", "", zero, zero, nil, "unsupported", "funding.type"},
		{"idle nonzero adapter", "idle", "", zero, other, nil, "target", "funding.adapter"},
		{"idle nonempty data", "idle", "", zero, zero, []byte{0}, "decode", "funding.data"},
		{"wrong internal adapter", "midnight_market", marketID, zero, other, marketData, "target", "funding.adapter"},
		{"same market", "midnight_market", o.intent.MarketID, zero, adapter, sameMarket, "unsupported", "funding.market_id"},
		{"wrong Midnight market id", "midnight_market", o.intent.MarketID, zero, adapter, marketData, "target", "funding.market_id"},
		{"wrong Midnight asset", "midnight_adapter", wrongAssetID, other, other, wrongAssetData, "target", "asset"},
		{"noncanonical Midnight data", "midnight_market", marketID, zero, adapter, append(append([]byte(nil), marketData...), 0), "decode", "funding.data"},
		{"wrong external adapter", "midnight_adapter", marketID, other, adapter, marketData, "target", "funding.adapter"},
		{"order adapter as external", "morpho_vault_v1_adapter", "", adapter, adapter, nil, "target", "funding.adapter"},
		{"zero external adapter", "morpho_vault_v1_adapter", "", zero, zero, nil, "target", "funding.adapter"},
		{"vault nonempty data", "morpho_vault_v1_adapter", "", other, other, []byte{0}, "decode", "funding.data"},
		{"wrong Blue market id", "morpho_market_v1_adapter", marketID, other, other, blueData, "target", "funding.market_id"},
		{"wrong Blue asset", "morpho_market_v1_adapter", wrongBlueID, other, other, wrongBlueData, "target", "asset"},
		{"malformed Blue data", "morpho_market_v1_adapter", blueID, other, other, []byte{0}, "decode", "funding.data"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			order := o
			var funding *MidnightAdapterFunding
			if tt.typ != "" {
				funding = &MidnightAdapterFunding{Type: tt.typ, Adapter: tt.expected.Hex(), MarketID: tt.id}
			}
			order.setFunding(t, funding, tt.actual, tt.data)
			call := order.call(t, "Buy", "Units")
			_, err := VerifyCalldata(order.intent, []CalldataCall{call}, order.options)
			if tt.kind != "" {
				requireAdapterError(t, err, tt.kind, tt.field, &call.ID)
			} else if err != nil {
				t.Fatal(err)
			}
		})
	}
	legacy := adapterTestPack(t, midnightAdapterCallbackArgs[:2], zero, []byte(nil))
	for _, callback := range [][]byte{nil, {1, 2}, append(append([]byte(nil), o.callback...), 0), legacy} {
		order := o
		order.callback = callback
		call := order.call(t, "Buy", "Units")
		_, err := VerifyCalldata(order.intent, []CalldataCall{call}, order.options)
		requireError[*CalldataDecodeError](t, err, "taker_callback_data", &call.ID)
	}
	o.callback = adapterTestPack(t, midnightAdapterCallbackArgs, zero, []byte(nil), other)
	call := o.call(t, "Buy", "Units")
	_, err := VerifyCalldata(o.intent, []CalldataCall{call}, o.options)
	requireError[*CalldataUnsupportedError](t, err, "funding.bound_contract", &call.ID)
}

func TestMidnightAdapterSellSlippage(t *testing.T) {
	for _, tt := range []struct {
		unit, field string
		bound       int64
	}{
		{"Units", "min_assets", 11},
		{"Assets", "max_units", 9},
	} {
		o := newAdapterTestOrder(t, false)
		if tt.unit == "Assets" {
			o.intent.Amount.Unit = "assets"
		}
		o.bound = big.NewInt(tt.bound)
		o.intent.Guard = &MidnightGuard{Type: "slippage", BPS: 25}
		call := o.call(t, "Sell", tt.unit)
		_, err := VerifyCalldata(o.intent, []CalldataCall{call}, o.options)
		requireError[*CalldataAmountError](t, err, tt.field, &call.ID)
		o.bound = big.NewInt(10)
		o.fills = nil
		call = o.call(t, "Sell", tt.unit)
		if _, err := VerifyCalldata(o.intent, []CalldataCall{call}, o.options); err != nil {
			t.Fatal(err)
		}
	}
}
