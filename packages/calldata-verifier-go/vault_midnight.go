package calldataverifier

import (
	"encoding/binary"
	"encoding/hex"
	"errors"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

// VaultMidnightIntent binds direct allocator calls to trusted vault and adapter state.
// Resolve Units and IsSubRatifier independently before verifying a response.
type VaultMidnightIntent struct {
	CommonIntent
	originPresent bool
	Vault         string                  `json:"vault"`
	Asset         string                  `json:"asset"`
	Adapter       string                  `json:"adapter"`
	MarketID      string                  `json:"market_id,omitempty"`
	Units         string                  `json:"units,omitempty"`
	Group         string                  `json:"group,omitempty"`
	Amount        Amount                  `json:"amount,omitempty"`
	Offers        *MidnightMakerOffers    `json:"offers,omitempty"`
	FundingSource *MidnightAdapterFunding `json:"funding_source,omitempty"`
	IsSubRatifier *bool                   `json:"is_sub_ratifier,omitempty"`
}

func (i VaultMidnightIntent) calldataIntent() CommonIntent { return i.CommonIntent }

// UnmarshalJSON reads only exact API field names.
func (i *VaultMidnightIntent) UnmarshalJSON(data []byte) error {
	type fields VaultMidnightIntent
	var parsed fields
	raw, err := decodeIntent(data, &parsed, &parsed.CommonIntent)
	if err == nil {
		_, parsed.originPresent = raw["calldata_origin"]
		*i = VaultMidnightIntent(parsed)
	}
	return err
}

// Only the final call can carry a timestamp and one or two origin tags.
func (i VaultMidnightIntent) withoutAttribution(call CalldataCall) (CalldataCall, error) {
	if len(call.Data) < 12 || !strings.HasPrefix(call.Data, "0x") || len(call.Data) > 2+2*maxPayloadBytes {
		return call, callError("data", &call)
	}
	data, err := hex.DecodeString(call.Data[2:])
	if err != nil {
		return call, callError("data", &call)
	}
	end := len(data) - (len(data)-4)%32
	if i.Action == "vault_v2.midnight_make_lend" {
		length := uint64(binary.BigEndian.Uint32(data[1:5])) + 5
		if length > uint64(len(data)) {
			return call, callError("calldata_origin", &call)
		}
		end = int(length)
	}
	suffix := data[end:]
	if (len(suffix) != 0 && len(suffix) != 8 && len(suffix) != 12) ||
		((i.originPresent || i.CalldataOrigin != "") && (len(suffix) < 8 || !strings.EqualFold(i.CalldataOrigin, "0x"+hex.EncodeToString(suffix[4:8])))) {
		return call, callError("calldata_origin", &call)
	}
	call.Data = call.Data[:2+2*end]
	return call, nil
}

func verifyVaultMidnight(i VaultMidnightIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	var first *CalldataCall
	if len(calls) > 0 {
		first = &calls[0]
	}
	if !nonzeroAddress(i.Vault) {
		return nil, &CalldataTargetError{detail("vault", first, nil)}
	}
	if !nonzeroAddress(i.Adapter) || chain.MidnightAdapterFactory == "" {
		return nil, &CalldataTargetError{detail("adapter", first, nil)}
	}
	for _, call := range calls {
		if call.Value != "0" {
			return nil, amountError("value", call)
		}
	}
	if i.Action == "vault_v2.midnight_make_lend" {
		return i.verifyLend(calls, chain)
	}
	call, err := selectMain(calls, 1)
	if err != nil {
		return nil, err
	}
	untagged, err := i.withoutAttribution(call)
	if err != nil {
		return nil, err
	}
	switch i.Action {
	case "vault_v2.midnight_cancel":
		if err := target(call, i.Adapter); err != nil {
			return nil, err
		}
		decoded, err := decodeCall(untagged, defaultSnapshot.abis["midnightAdapter"], true)
		if err != nil {
			return nil, err
		}
		if decoded.FunctionName != "setConsumed" || !strings.EqualFold(common.Hash(decoded.Args[0].([32]byte)).Hex(), i.Group) || decoded.Args[1].(*big.Int).Cmp(maxUint128) != 0 {
			return nil, callError("group", &call)
		}
		decoded.Call = call
		return []DecodedCalldataCall{decoded}, nil
	case "vault_v2.midnight_deallocate":
		if err := target(call, i.Vault); err != nil {
			return nil, err
		}
		decoded, err := decodeCall(untagged, defaultSnapshot.abis["vault"], true)
		if err != nil {
			return nil, err
		}
		if decoded.FunctionName != "deallocate" || !sameAddress(decoded.Args[0].(common.Address).Hex(), i.Adapter) {
			return nil, callError("adapter", &call)
		}
		units := decoded.Args[2].(*big.Int)
		if units.Sign() == 0 || units.Cmp(maxUint128) > 0 || expectMidnightAmount(units, i.Units, "units", call) != nil {
			return nil, amountError("units", call)
		}
		inputs := defaultSnapshot.abis["midnight"].Methods["withdraw"].Inputs[:1]
		args, err := decodeMidnightAdapterData(inputs, decoded.Args[1].([]byte), "market", call)
		if err != nil {
			return nil, err
		}
		market, err := requireMidnightMarket(args[0], i.MarketID, i.ChainID, chain, call)
		if err != nil {
			return nil, err
		}
		if !sameAddress(market.LoanToken.Hex(), i.Asset) {
			return nil, &CalldataTargetError{detail("asset", &call, nil)}
		}
		decoded.Call = call
		return []DecodedCalldataCall{decoded}, nil
	default:
		return nil, unknownMidnightAction(calls)
	}
}

func (i VaultMidnightIntent) verifyLend(calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	post, err := selectMain(calls, 3)
	if err != nil {
		return nil, err
	}
	if len(calls) < 2 || i.IsSubRatifier == nil || *i.IsSubRatifier != (len(calls) == 2) {
		return nil, callError("calls", &calls[0])
	}
	ratifier := chain.MidnightAdapterRateRatifierV1
	result := make([]DecodedCalldataCall, 0, len(calls))
	if len(calls) == 3 {
		enable := calls[0]
		if err := target(enable, i.Adapter); err != nil {
			return nil, err
		}
		d, err := decodeCall(enable, defaultSnapshot.abis["midnightAdapter"], true)
		if err != nil {
			return nil, err
		}
		if d.FunctionName != "setIsSubRatifier" || !sameAddress(d.Args[0].(common.Address).Hex(), ratifier) || !d.Args[1].(bool) {
			return nil, callError("sub_ratifier", &enable)
		}
		result = append(result, d)
	}
	approve := calls[len(calls)-2]
	if err := target(approve, ratifier); err != nil {
		return nil, err
	}
	d, err := decodeCall(approve, defaultSnapshot.abis["adapterRate"], true)
	if err != nil {
		return nil, err
	}
	if d.FunctionName != "setIsRootRatified" || !sameAddress(d.Args[0].(common.Address).Hex(), i.Adapter) || !d.Args[2].(bool) || !sameAddress(d.Args[3].(common.Address).Hex(), i.Account) {
		return nil, callError("approval", &approve)
	}
	if err := target(post, chain.MidnightMempool); err != nil {
		return nil, err
	}
	if err := i.checkPublication(post, chain, d.Args[1].([32]byte)); err != nil {
		return nil, err
	}
	return append(result, d, DecodedCalldataCall{Call: post, FunctionName: "post", Args: []any{post.Data}}), nil
}

func (i VaultMidnightIntent) checkPublication(post CalldataCall, chain Deployment, approved [32]byte) error {
	cap, err := readUint(i.Amount.Value, "amount", post)
	if err != nil || i.Amount.Unit != "assets" || cap.Sign() == 0 || cap.Cmp(maxUint128) > 0 {
		return amountError("amount", post)
	}
	if i.Offers == nil || i.Offers.Type != "rate" || len(i.Offers.Entries) == 0 || len(i.Offers.Entries) > 16 {
		return callError("offers.entries", &post)
	}
	untagged, err := i.withoutAttribution(post)
	if err != nil {
		return err
	}
	payload, err := hex.DecodeString(untagged.Data[2:])
	if err != nil {
		return &CalldataDecodeError{detail("payload", &post, err)}
	}
	items, err := decodeOfferPayload(payload, len(i.Offers.Entries))
	if err != nil {
		return &CalldataDecodeError{detail("payload", &post, err)}
	}
	if len(items) != len(i.Offers.Entries) {
		return callError("offers.entries", &post)
	}
	for j, item := range items {
		args, err := decodeMidnightAdapterData(midnightAdapterCallbackArgs[:2], item.RatifierData, "envelope", post)
		if err != nil {
			return err
		}
		if !sameAddress(args[0].(common.Address).Hex(), chain.MidnightAdapterRateRatifierV1) {
			return &CalldataTargetError{detail("sub_ratifier", &post, nil)}
		}
		items[j].RatifierData = args[1].([]byte)
	}
	for j, item := range items {
		tick := i.Offers.Entries[j].Tick
		if tick == "" {
			return callError("offers.entries", &post)
		}
		if err := expectMidnightAmount(item.Offer.Tick, tick, "offers.tick", post); err != nil {
			return err
		}
	}
	data := items[0].Offer.CallbackData
	if err := i.checkFunding(post, data); err != nil {
		return err
	}
	leaves, root, group, err := rebuildOfferTree(items, true)
	if err != nil && !errors.Is(err, errOfferRootMismatch) {
		return &CalldataCallError{detail("payload", &post, err)}
	}
	if err != nil || root != approved {
		return callError("root", &post)
	}
	maker := i.CommonIntent
	maker.Account = i.Adapter
	maker.Action = "midnight.make_lend"
	ctx := makerContext{midnightContext: midnightContext{chain: chain, call: post}, make: MidnightOfferManagementIntent{CommonIntent: maker, Offers: i.Offers}, cap: cap, adapterCallbackData: data}
	seen := make(map[string]bool)
	for j, leaf := range leaves {
		entry := i.Offers.Entries[j]
		if entry.missing || leaf.allowedTaker != (common.Address{}) || leaf.offer.Group != group || !sameAddress(leaf.offer.Market.LoanToken.Hex(), i.Asset) {
			return callError("offers", &post)
		}
		if err := ctx.offer(leaf, entry, i.Adapter); err != nil {
			return err
		}
		key := strings.ToLower(entry.MarketID)
		if seen[key] {
			return callError("offers.entries", &post)
		}
		seen[key] = true
	}
	return nil
}

func (i VaultMidnightIntent) checkFunding(post CalldataCall, data []byte) error {
	args, err := decodeMidnightAdapterData(midnightAdapterCallbackArgs, data, "funding", post)
	if err != nil {
		return err
	}
	adapter, encoded := args[0].(common.Address), args[1].([]byte)
	if args[2].(common.Address) != (common.Address{}) {
		return &CalldataTargetError{detail("funding.bound_contract", &post, nil)}
	}
	f := i.FundingSource
	if f != nil && f.Type == "idle" && adapter == (common.Address{}) && len(encoded) == 0 {
		return nil
	}
	if f == nil || f.Type != "variable_rate_market" || adapter == (common.Address{}) || sameAddress(adapter.Hex(), i.Adapter) || !sameAddress(adapter.Hex(), f.Adapter) || !strings.EqualFold(crypto.Keccak256Hash(encoded).Hex(), f.MarketID) {
		return &CalldataTargetError{detail("funding", &post, nil)}
	}
	market, err := decodeMidnightAdapterData(defaultSnapshot.market, encoded, "funding.data", post)
	if err != nil {
		return err
	}
	if !sameAddress(converted[blueMarketParams](market[0]).LoanToken.Hex(), i.Asset) {
		return &CalldataTargetError{detail("asset", &post, nil)}
	}
	return nil
}
