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
// MidnightAdapterBundlesV1 has not been audited.
type MidnightAdapterIntent struct {
	CommonIntent
	Vault            string                  `json:"vault"`
	Asset            string                  `json:"asset"`
	Adapter          string                  `json:"adapter"`
	MarketID         string                  `json:"market_id"`
	Group            string                  `json:"group"`
	Maker            *string                 `json:"maker,omitempty"`
	Amount           Amount                  `json:"amount"`
	Guard            *MidnightGuard          `json:"guard"`
	Funding          *MidnightAdapterFunding `json:"funding,omitempty"`
	MaxContinuousFee *string                 `json:"max_continuous_fee,omitempty"`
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
		if err := checkMidnightAdapterFunding(ctx, intent, decoded.Args[0].(common.Address), decoded.Args[5].([]byte)); err != nil {
			return nil, err
		}
		if intent.MaxContinuousFee != nil {
			fee, err := readUint(*intent.MaxContinuousFee, "max_continuous_fee", call)
			if err != nil {
				return nil, err
			}
			if decoded.Args[6].(*big.Int).Cmp(fee) > 0 {
				return nil, amountError("max_continuous_fee", call)
			}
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
	target, bound := args[2].(*big.Int), args[3].(*big.Int)
	if err := ctx.targetAmount(unit, target, false); err != nil {
		return err
	}
	field := "min_assets"
	if unit == "assets" {
		field = "max_units"
	}
	if buy {
		field = "max_assets"
		if unit == "assets" {
			field = "min_units"
		}
	}
	guard := intent.Guard
	if guard == nil || (guard.Type != "slippage" && guard.Type != field) {
		return &CalldataUnsupportedError{detail("guard.type", &call, nil)}
	}
	if err := ctx.amountGuard(unit, target, bound); err != nil {
		return err
	}
	if guard.Type == "slippage" && (bound.Sign() == 0 || bound.Cmp(maxUint128) > 0 ||
		(field == "min_assets" && target.Cmp(maxUint256) != 0 && bound.Cmp(target) > 0) ||
		(field == "max_units" && bound.Cmp(target) < 0)) {
		return amountError(field, call)
	}
	if !validGroup(intent.Group) {
		return &CalldataTargetError{detail("group", &call, nil)}
	}
	fills := reflect.ValueOf(args[4])
	if err := ctx.fills(fills, !buy, intent.Adapter, intent.Vault); err != nil {
		return err
	}
	if buy {
		for i := 0; i < fills.Len(); i++ {
			offer := fills.Index(i).FieldByName("Offer")
			if offer.FieldByName("ReceiverIfMakerIsSeller").Interface().(common.Address) == (common.Address{}) {
				return callError("offer_fills", &call)
			}
		}
	}
	deadline := args[len(args)-1].(*big.Int)
	if deadline.Sign() == 0 || deadline.Cmp(maxUint256) == 0 {
		return amountError("deadline", call)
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
