package calldataverifier

import (
	"encoding/hex"
	"errors"
	"math/big"
	"reflect"
	"strings"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

// MidnightAdapterIntent describes a Vault V2 Midnight adapter buy or sell.
// Asset must come from a trusted source independent of the calldata response.
type MidnightAdapterIntent struct {
	CommonIntent
	Vault    string         `json:"vault"`
	Asset    string         `json:"asset"`
	Adapter  string         `json:"adapter"`
	MarketID string         `json:"market_id"`
	Group    string         `json:"group"`
	Maker    *string        `json:"maker,omitempty"`
	Amount   Amount         `json:"amount"`
	Guard    *MidnightGuard `json:"guard"`
	// MaxUnfilled is the largest accepted shortfall below the target, in the amount's unit. Nil requires a full fill.
	MaxUnfilled *string                 `json:"max_unfilled,omitempty"`
	Funding     *MidnightAdapterFunding `json:"funding,omitempty"`
	// MaxContinuousFee is the largest market continuous fee per second a buy may accept. Buys require it.
	MaxContinuousFee *string `json:"max_continuous_fee,omitempty"`
}

// MidnightAdapterFunding describes the funding source for a Midnight adapter buy.
type MidnightAdapterFunding struct {
	Type     string `json:"type"`
	Adapter  string `json:"adapter,omitempty"`
	MarketID string `json:"market_id,omitempty"`
}

func (i MidnightAdapterIntent) calldataIntent() CommonIntent { return i.CommonIntent }

// UnmarshalJSON reads the exact Actions API field names.
func (i *MidnightAdapterIntent) UnmarshalJSON(data []byte) error {
	type fields MidnightAdapterIntent
	raw, err := decodeIntent(data, (*fields)(i), &i.CommonIntent)
	if err != nil {
		return err
	}
	if string(raw["max_continuous_fee"]) == "null" {
		empty := ""
		i.MaxContinuousFee = &empty
	}
	if string(raw["max_unfilled"]) == "null" {
		empty := ""
		i.MaxUnfilled = &empty
	}
	return nil
}

var midnightAdapterCallbackArgs = abi.Arguments{
	{Name: "fundingAdapter", Type: mustType("address", nil)},
	{Name: "fundingData", Type: mustType("bytes", nil)},
	{Name: "boundContract", Type: mustType("address", nil)},
}

func verifyMidnightAdapter(intent MidnightAdapterIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	buy := intent.Action == "vault_v2.midnight_adapter_buy"
	if !buy && intent.Action != "vault_v2.midnight_adapter_sell" {
		return nil, unknownMidnightAction(calls)
	}
	call, err := selectMain(calls, 1)
	if err != nil {
		return nil, err
	}
	if err := target(call, chain.MidnightAdapterBundlesV1); err != nil {
		return nil, err
	}
	if call.Value != "0" {
		return nil, amountError("value", call)
	}
	if len(call.Data) < 10 || !strings.EqualFold(call.Data[:2], "0x") {
		return nil, &CalldataDecodeError{detail("data", &call, nil)}
	}
	selector, err := hex.DecodeString(call.Data[2:10])
	if err != nil {
		return nil, &CalldataDecodeError{detail("data", &call, nil)}
	}
	side := "Sell"
	if buy {
		side = "Buy"
	}
	contract := defaultSnapshot.abis["midnightAdapterBundle"]
	method, err := contract.MethodById(selector)
	prefix := "midnightAdapterBundlesV1" + side + "With"
	if err != nil || (method.RawName != prefix+"UnitsTarget" && method.RawName != prefix+"AssetsTarget") {
		return nil, callError("function", &call)
	}
	canonical := call
	canonical.Data = strings.ToLower(call.Data[:10]) + call.Data[10:]
	decoded, err := decodeCall(canonical, contract, false)
	if err != nil {
		return nil, err
	}
	decoded.Call = call
	if buy && intent.Amount.Unit != "assets" && intent.Amount.Unit != "units" {
		return nil, amountError("amount", call)
	}
	unit := "units"
	if method.RawName == prefix+"AssetsTarget" {
		unit = "assets"
	}
	ctx := midnightContext{
		intent: MidnightMarketIntent{CommonIntent: intent.CommonIntent, Amount: intent.Amount, Guard: intent.Guard},
		chain:  chain,
		call:   call,
		take:   &MidnightTakeIntent{MarketID: &intent.MarketID, Group: intent.Group, Maker: intent.Maker},
	}
	if err := checkMidnightAdapterOrder(ctx, intent, decoded.Args, unit, buy); err != nil {
		return nil, err
	}
	if buy {
		fills, callbacks := reflect.ValueOf(decoded.Args[5]).Len(), decoded.Args[6].([][]byte)
		// An order without offers would carry no funding source to check, and the bundle requires one per offer.
		if fills == 0 {
			return nil, callError("offer_fills", &call)
		}
		if len(callbacks) != fills {
			return nil, callError("taker_callback_data", &call)
		}
		for _, callback := range callbacks {
			if err := checkMidnightAdapterFunding(ctx, intent, decoded.Args[0].(common.Address), callback); err != nil {
				return nil, err
			}
		}
		if intent.MaxContinuousFee == nil {
			return nil, amountError("max_continuous_fee", call)
		}
		fee, err := readUint(*intent.MaxContinuousFee, "max_continuous_fee", call)
		if err != nil {
			return nil, err
		}
		if decoded.Args[7].(*big.Int).Cmp(fee) > 0 {
			return nil, amountError("max_continuous_fee", call)
		}
	}
	return []DecodedCalldataCall{decoded}, nil
}

func checkMidnightAdapterOrder(ctx midnightContext, intent MidnightAdapterIntent, args []any, unit string, buy bool) error {
	call := ctx.call
	if !nonzeroAddress(intent.Vault) {
		return &CalldataTargetError{detail("vault", &call, nil)}
	}
	adapter := args[0].(common.Address)
	if adapter == (common.Address{}) || !sameAddress(adapter.Hex(), intent.Adapter) || sameAddress(adapter.Hex(), intent.Account) {
		return &CalldataTargetError{detail("adapter", &call, nil)}
	}
	market, err := ctx.market(args[1])
	if err != nil {
		return err
	}
	if !sameAddress(market.LoanToken.Hex(), intent.Asset) {
		return &CalldataTargetError{detail("asset", &call, nil)}
	}
	target := args[2].(*big.Int)
	if err := ctx.targetAmount(unit, target, false); err != nil {
		return err
	}
	if err := checkMidnightAdapterFillLimits(intent, call, buy, target, args[3].(*big.Int), args[4].(*big.Int)); err != nil {
		return err
	}
	if !validGroup(intent.Group) {
		return &CalldataTargetError{detail("group", &call, nil)}
	}
	fills := reflect.ValueOf(args[5])
	if err := ctx.fills(fills, !buy, intent.Adapter, intent.Vault); err != nil {
		return err
	}
	// The bundle averages the floor with credit withdrawn at par, so a cheap offer could still fill after a repayment.
	if !buy {
		// Reserve the largest Midnight settlement fee (0.005 WAD) on every offer.
		minGrossPrice := new(big.Int).Add(args[4].(*big.Int), big.NewInt(5_000_000_000_000_000))
		for i := 0; i < fills.Len(); i++ {
			tick := fills.Index(i).FieldByName("Offer").FieldByName("Tick").Interface().(*big.Int)
			if tick.Cmp(midnightMaxTick) > 0 || midnightTickPrice(tick).Cmp(minGrossPrice) < 0 {
				return amountError("offer_fills.tick", call)
			}
		}
	}
	deadline := args[len(args)-1].(*big.Int)
	if deadline.Sign() == 0 || deadline.Cmp(maxUint256) == 0 {
		return amountError("deadline", call)
	}
	return nil
}

// checkMidnightAdapterFillLimits checks the encoded average price limit and accepted shortfall.
// A price outside (0, WAD] leaves the order without price protection, since a unit trades for at most one asset.
func checkMidnightAdapterFillLimits(intent MidnightAdapterIntent, call CalldataCall, buy bool, target, maxUnfilled, price *big.Int) error {
	field := "min_price"
	if buy {
		field = "max_price"
	}
	guard := intent.Guard
	if guard == nil || guard.Type != field {
		return &CalldataUnsupportedError{detail("guard.type", &call, nil)}
	}
	if price.Sign() == 0 || price.Cmp(wad) > 0 {
		return amountError(field, call)
	}
	requested, err := readUint(guard.Value, "guard.value", call)
	if err != nil {
		return err
	}
	if cmp := price.Cmp(requested); requested.Sign() == 0 || requested.Cmp(wad) > 0 || (buy && cmp > 0) || (!buy && cmp < 0) {
		return amountError("guard.value", call)
	}
	allowed := new(big.Int)
	if intent.MaxUnfilled != nil {
		var err error
		if allowed, err = readUint(*intent.MaxUnfilled, "max_unfilled", call); err != nil {
			return err
		}
	}
	// A shortfall as large as the target would let the order succeed without filling anything.
	if maxUnfilled.Cmp(allowed) > 0 || maxUnfilled.Cmp(target) >= 0 {
		return amountError("max_unfilled", call)
	}
	return nil
}

func decodeMidnightAdapterData(inputs abi.Arguments, data []byte, field string, call CalldataCall) ([]any, error) {
	args, err := unpackCanonical(inputs, data, true)
	if err != nil {
		if errors.Is(err, errNonCanonical) {
			_, err = inputs.Unpack(data)
		}
		return nil, &CalldataDecodeError{detail(field, &call, err)}
	}
	return args, nil
}

func checkMidnightAdapterFunding(ctx midnightContext, intent MidnightAdapterIntent, adapter common.Address, callback []byte) error {
	call := ctx.call
	args, err := decodeMidnightAdapterData(midnightAdapterCallbackArgs, callback, "taker_callback_data", call)
	if err != nil {
		return err
	}
	zero := common.Address{}
	if args[2].(common.Address) != zero {
		return &CalldataUnsupportedError{detail("funding.bound_contract", &call, nil)}
	}
	fundingAdapter, data := args[0].(common.Address), args[1].([]byte)
	funding := intent.Funding
	if funding == nil {
		return &CalldataUnsupportedError{detail("funding.type", &call, nil)}
	}
	switch funding.Type {
	case "idle":
		if fundingAdapter != zero {
			return &CalldataTargetError{detail("funding.adapter", &call, nil)}
		}
	case "midnight_market":
		if fundingAdapter != adapter {
			return &CalldataTargetError{detail("funding.adapter", &call, nil)}
		}
	case "midnight_adapter", "morpho_market_v1_adapter", "morpho_vault_v1_adapter":
		if fundingAdapter == zero || fundingAdapter == adapter || !sameAddress(fundingAdapter.Hex(), funding.Adapter) {
			return &CalldataTargetError{detail("funding.adapter", &call, nil)}
		}
	default:
		return &CalldataUnsupportedError{detail("funding.type", &call, nil)}
	}
	switch funding.Type {
	case "idle", "morpho_vault_v1_adapter":
		if len(data) != 0 {
			return &CalldataDecodeError{detail("funding.data", &call, nil)}
		}
	case "midnight_market", "midnight_adapter":
		inputs := defaultSnapshot.abis["midnight"].Methods["withdraw"].Inputs[:1]
		marketArgs, err := decodeMidnightAdapterData(inputs, data, "funding.data", call)
		if err != nil {
			return err
		}
		ctx.take = nil
		ctx.intent.Market = funding.MarketID
		market, err := ctx.market(marketArgs[0])
		if err != nil {
			return &CalldataTargetError{detail("funding.market_id", &call, err)}
		}
		if !sameAddress(market.LoanToken.Hex(), intent.Asset) {
			return &CalldataTargetError{detail("asset", &call, nil)}
		}
		if funding.Type == "midnight_market" && strings.EqualFold(funding.MarketID, intent.MarketID) {
			return &CalldataUnsupportedError{detail("funding.market_id", &call, nil)}
		}
	case "morpho_market_v1_adapter":
		marketArgs, err := decodeMidnightAdapterData(defaultSnapshot.market, data, "funding.data", call)
		if err != nil {
			return err
		}
		if !strings.EqualFold(crypto.Keccak256Hash(data).Hex(), funding.MarketID) {
			return &CalldataTargetError{detail("funding.market_id", &call, nil)}
		}
		if !sameAddress(converted[blueMarketParams](marketArgs[0]).LoanToken.Hex(), intent.Asset) {
			return &CalldataTargetError{detail("asset", &call, nil)}
		}
	}
	return nil
}
