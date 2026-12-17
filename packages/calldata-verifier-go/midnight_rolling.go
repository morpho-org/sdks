package calldataverifier

import (
	"encoding/json"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/common"
)

// MidnightRollingIntent describes a BlueFallbackRolling call, checked by exact match against these
// trusted values. Every amount is a decimal string in base units.
//
// "midnight.set_blue_fallback_rolling" registers (Enabled true) or removes (Enabled false) one rolling
// configuration for Account. Enabling may first authorize BlueFallbackRolling on Midnight and Morpho Blue.
// "midnight.roll" rolls User's Midnight debt and collateral into the Blue market under a configuration
// User registered. Anyone may send it, so Account is only the sender.
// "midnight.roll_to_blue" enables a 900-second zero-incentive configuration and rolls
// Account's own debt. Only Start and Assets are required beyond the two markets and common fields.
type MidnightRollingIntent struct {
	CommonIntent
	// Market is the Midnight market ID the debt is rolled from.
	Market string `json:"market"`
	// BlueMarket is the trusted Morpho Blue market ID the debt is rolled into; the verifier does not derive it.
	BlueMarket string `json:"blue_market"`
	// Config is the configuration the signer approved for a standalone call.
	Config    MidnightRollingConfig `json:"config,omitzero"`
	ExpiresAt *uint64               `json:"expires_at,omitempty"`
	// Enabled is required by "midnight.set_blue_fallback_rolling".
	Enabled *bool `json:"enabled,omitempty"`
	// User is the borrower whose position "midnight.roll" rolls.
	User string `json:"user,omitempty"`
	// Start is the Unix timestamp in decimal seconds for "midnight.roll_to_blue".
	Start string `json:"start,omitempty"`
	// Assets is the Midnight debt a roll repays and borrows on Blue, before the caller incentive.
	Assets string `json:"assets,omitempty"`
}

// MidnightRollingConfig is a BlueFallbackRolling configuration: the window in Unix seconds, WAD-scaled
// caller incentives and the minimum roll size in loan-token base units, each a decimal string.
type MidnightRollingConfig struct {
	Start             string `json:"start"`
	End               string `json:"end"`
	IncentiveAtStart  string `json:"incentive_at_start"`
	IncentiveAtEnd    string `json:"incentive_at_end"`
	MinRollableAssets string `json:"min_rollable_assets"`
}

func (i MidnightRollingIntent) calldataIntent() CommonIntent { return i.CommonIntent }

// UnmarshalJSON reads the exact Actions API field names. It decodes into a fresh
// intent, so an omitted or null field never keeps an earlier value: a null config
// for a standalone call is empty and fails at config.start, as in TypeScript.
func (i *MidnightRollingIntent) UnmarshalJSON(data []byte) error {
	type Fields MidnightRollingIntent
	// Standalone actions ignore top-level start, even when it is not a string.
	var decoded struct {
		Fields
		Start json.RawMessage `json:"start"`
	}
	decoded.MaxFeeBPS = i.MaxFeeBPS
	if _, err := decodeIntent(data, &decoded, &decoded.CommonIntent); err != nil {
		return err
	}
	if decoded.Action == "midnight.roll_to_blue" && len(decoded.Start) != 0 {
		if err := json.Unmarshal(decoded.Start, &decoded.Fields.Start); err != nil {
			return err
		}
	}
	*i = MidnightRollingIntent(decoded.Fields)
	return nil
}

func verifyMidnightRolling(intent MidnightRollingIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	var rule func(MidnightRollingIntent, []CalldataCall, Deployment) ([]DecodedCalldataCall, error)
	switch intent.Action {
	case "midnight.set_blue_fallback_rolling":
		rule = setBlueFallbackRolling
	case "midnight.roll":
		rule = rollBlueFallback
	case "midnight.roll_to_blue":
		rule = rollToBlue
	default:
		return nil, unknownMidnightAction(calls)
	}
	if chain.BlueFallbackRolling == "" {
		var first *CalldataCall
		if len(calls) != 0 {
			first = &calls[0]
		}
		return nil, &CalldataChainError{detail("blueFallbackRolling", first, nil)}
	}
	return rule(intent, calls, chain)
}

func rollToBlue(intent MidnightRollingIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	last, err := selectMain(calls, 4)
	if err != nil {
		return nil, err
	}
	if len(calls) < 2 {
		return nil, callError("calls", &last)
	}
	setCall := calls[len(calls)-2]
	start, err := readUint(intent.Start, "start", setCall)
	if err != nil {
		return nil, err
	}
	end := new(big.Int).Add(start, big.NewInt(900))
	if end.Cmp(maxUint256) > 0 {
		return nil, amountError("start", setCall)
	}
	assets, err := readUint(intent.Assets, "assets", last)
	if err != nil || assets.Sign() == 0 {
		return nil, amountError("assets", last)
	}

	intent.Config = MidnightRollingConfig{
		Start:             intent.Start,
		End:               end.String(),
		IncentiveAtStart:  "0",
		IncentiveAtEnd:    "0",
		MinRollableAssets: maxUint256.String(),
	}
	intent.Enabled = new(true)
	intent.User = intent.Account
	setup, err := setBlueFallbackRolling(intent, calls[:len(calls)-1], chain)
	if err != nil {
		return nil, err
	}
	rolled, err := rollBlueFallback(intent, calls[len(calls)-1:], chain)
	if err != nil {
		return nil, err
	}
	return append(setup, rolled...), nil
}

func setBlueFallbackRolling(intent MidnightRollingIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	if intent.Enabled == nil {
		var first *CalldataCall
		if len(calls) != 0 {
			first = &calls[0]
		}
		return nil, callError("enabled", first)
	}
	// Only enabling may carry authorizations; disabling leaves them untouched.
	limit := 1
	if *intent.Enabled {
		limit = 3
	}
	setConfig, err := selectMain(calls, limit)
	if err != nil {
		return nil, err
	}
	checked, err := checkRollingAuthorizations(intent, calls[:len(calls)-1], chain)
	if err != nil {
		return nil, err
	}
	decoded, err := checkRollingSetConfig(intent, setConfig, chain.BlueFallbackRolling)
	if err != nil {
		return nil, err
	}
	return append(checked, decoded), nil
}

// checkRollingAuthorizations accepts optional Midnight then Morpho Blue authorizations of
// BlueFallbackRolling, each at most once and in that order.
func checkRollingAuthorizations(intent MidnightRollingIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	checked := make([]DecodedCalldataCall, 0, len(calls)+1)
	midnight, blue := false, false
	for _, call := range calls {
		if err := expectZeroValue(call); err != nil {
			return nil, err
		}
		var contract string
		switch {
		case sameAddress(call.To, chain.Midnight):
			contract = "midnight"
		case sameAddress(call.To, chain.Blue):
			contract = "blue"
		default:
			return nil, &CalldataTargetError{detail("to", &call, nil)}
		}
		decoded, err := decodeCall(call, defaultSnapshot.abis[contract], false)
		if err != nil {
			return nil, err
		}
		if contract == "midnight" {
			if midnight || blue || decoded.FunctionName != "setIsAuthorized" || !decoded.Args[1].(bool) {
				return nil, callError("authorization", &call)
			}
			midnight = true
		} else {
			if blue || decoded.FunctionName != "setAuthorization" || !decoded.Args[1].(bool) {
				return nil, callError("authorization", &call)
			}
			blue = true
		}
		if !sameAddress(decoded.Args[0].(common.Address).Hex(), chain.BlueFallbackRolling) {
			return nil, &CalldataTargetError{detail("authorization.spender", &call, nil)}
		}
		if contract == "midnight" {
			if err := recipient(decoded.Args[2].(common.Address), intent.Account, "on_behalf", call); err != nil {
				return nil, err
			}
		}
		checked = append(checked, decoded)
	}
	return checked, nil
}

func checkRollingSetConfig(intent MidnightRollingIntent, call CalldataCall, rolling string) (DecodedCalldataCall, error) {
	decoded, err := decodeRollingCall(call, rolling, "setConfig")
	if err != nil {
		return decoded, err
	}
	args := decoded.Args
	if err := recipient(args[0].(common.Address), intent.Account, "user", call); err != nil {
		return DecodedCalldataCall{}, err
	}
	if !strings.EqualFold(common.Hash(args[1].([32]byte)).Hex(), intent.Market) {
		return DecodedCalldataCall{}, &CalldataTargetError{detail("market", &call, nil)}
	}
	if !strings.EqualFold(common.Hash(args[2].([32]byte)).Hex(), intent.BlueMarket) {
		return DecodedCalldataCall{}, &CalldataTargetError{detail("blue_market", &call, nil)}
	}
	if args[8].(bool) != *intent.Enabled {
		return DecodedCalldataCall{}, callError("enabled", &call)
	}
	config := rollingConfig(args[3:8])
	if err := requireTrustedRollingConfig(config, intent.Config, call); err != nil {
		return DecodedCalldataCall{}, err
	}
	// Mirrors setConfig's own reverts: start < end and incentiveAtStart <= incentiveAtEnd <= WAD.
	switch {
	case config[1].Cmp(config[0]) <= 0:
		return DecodedCalldataCall{}, amountError("config.end", call)
	case config[2].Cmp(config[3]) > 0:
		return DecodedCalldataCall{}, amountError("config.incentive_at_start", call)
	case config[3].Cmp(wad) > 0:
		return DecodedCalldataCall{}, amountError("config.incentive_at_end", call)
	}
	return decoded, nil
}

func rollBlueFallback(intent MidnightRollingIntent, calls []CalldataCall, chain Deployment) ([]DecodedCalldataCall, error) {
	call, err := selectMain(calls, 1)
	if err != nil {
		return nil, err
	}
	decoded, err := decodeRollingCall(call, chain.BlueFallbackRolling, "roll")
	if err != nil {
		return nil, err
	}
	args := decoded.Args
	if _, err := requireMidnightMarket(args[0], intent.Market, intent.ChainID, chain, call); err != nil {
		return nil, err
	}
	if !strings.EqualFold(blueMarketID(converted[blueMarketParams](args[1])), intent.BlueMarket) {
		return nil, &CalldataTargetError{detail("blue_market", &call, nil)}
	}
	// Anyone may send a roll, so the rolled borrower comes from the request, not from Account.
	if err := recipient(args[2].(common.Address), intent.User, "user", call); err != nil {
		return nil, err
	}
	if err := requireTrustedRollingConfig(rollingConfig(args[3:8]), intent.Config, call); err != nil {
		return nil, err
	}
	assets, err := readUint(intent.Assets, "assets", call)
	if err != nil {
		return nil, err
	}
	if args[8].(*big.Int).Cmp(assets) != 0 {
		return nil, amountError("assets", call)
	}
	return []DecodedCalldataCall{decoded}, nil
}

func decodeRollingCall(call CalldataCall, rolling, function string) (DecodedCalldataCall, error) {
	if err := target(call, rolling); err != nil {
		return DecodedCalldataCall{}, err
	}
	if err := expectZeroValue(call); err != nil {
		return DecodedCalldataCall{}, err
	}
	decoded, err := decodeCall(call, defaultSnapshot.abis["blueFallbackRolling"], false)
	if err != nil {
		return DecodedCalldataCall{}, err
	}
	if decoded.FunctionName != function {
		return DecodedCalldataCall{}, callError("function", &call)
	}
	return decoded, nil
}

func rollingConfig(args []any) [5]*big.Int {
	var config [5]*big.Int
	for i := range config {
		config[i] = args[i].(*big.Int)
	}
	return config
}

// requireTrustedRollingConfig requires every encoded configuration value to equal the trusted one.
// BlueFallbackRolling identifies a configuration by the hash of these values, so the match pins the
// exact configuration registered, removed or rolled.
func requireTrustedRollingConfig(encoded [5]*big.Int, trusted MidnightRollingConfig, call CalldataCall) error {
	for i, field := range []struct{ name, value string }{
		{"start", trusted.Start},
		{"end", trusted.End},
		{"incentive_at_start", trusted.IncentiveAtStart},
		{"incentive_at_end", trusted.IncentiveAtEnd},
		{"min_rollable_assets", trusted.MinRollableAssets},
	} {
		name := "config." + field.name
		value, err := readUint(field.value, name, call)
		if err != nil {
			return err
		}
		if encoded[i].Cmp(value) != 0 {
			return amountError(name, call)
		}
	}
	return nil
}
