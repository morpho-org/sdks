package calldataverifier

import (
	"encoding/json"
	"testing"
)

func respondRepayPermit(t *testing.T, repay BlueCalldataIntent, value string, message map[string]any, domain map[string]any) (ActionResponseVerification, error) {
	t.Helper()
	fields := map[string]any{"spender": signatureChain().BlueBundlesV1, "value": value}
	for key, field := range message {
		fields[key] = field
	}
	return respondSignatures(t, repay, []any{permitRequest(domain, fields, nil)}, nil)
}

func cappedRepay(amount Amount, limit string) BlueCalldataIntent {
	repay := signatureBlue("blue.repay")
	repay.Amount, repay.MaxRepayAssets = amount, &limit
	return repay
}

var openRepayAmounts = []Amount{{Unit: "all"}, {Unit: "shares", Value: "7"}}

// repayLimit.test.ts: "a permit up to the cap is accepted for a repay in shares or all" and "a
// permit of zero, above the cap or unlimited throws".
func TestRepayLimitPermit(t *testing.T) {
	for _, amount := range openRepayAmounts {
		for _, value := range []string{"1", "1001"} {
			result, err := respondRepayPermit(t, cappedRepay(amount, "1001"), value, nil, nil)
			requireSignatureRequired(t, result, err)
		}
		for _, value := range []string{"0", "1002", "50000", maxUint256.String()} {
			_, err := respondRepayPermit(t, cappedRepay(amount, "1001"), value, nil, nil)
			requireError[*CalldataAmountError](t, err, "signatures.value", new("signature_0"))
		}
	}
}

// repayLimit.test.ts: "the cap also lowers the bound of an exact repay permit".
func TestRepayLimitExactPermit(t *testing.T) {
	exact := func(limit string) BlueCalldataIntent {
		repay := cappedRepay(Amount{Unit: "assets", Value: "1000"}, limit)
		repay.MaxFeeBPS = 50
		repay.ReferralFee = &ReferralFee{BPS: 50, Recipient: signatureOther}
		return repay
	}
	result, err := respondRepayPermit(t, exact("1002"), "1002", nil, nil)
	requireSignatureRequired(t, result, err)
	for _, test := range [][2]string{{"1002", "1003"}, {"5000", "1006"}} {
		_, err := respondRepayPermit(t, exact(test[0]), test[1], nil, nil)
		requireError[*CalldataAmountError](t, err, "signatures.value", new("signature_0"))
	}
}

// repayLimit.test.ts: "a capped permit keeps every other permit check".
func TestRepayLimitKeepsPermitChecks(t *testing.T) {
	id := new("signature_0")
	capped := cappedRepay(Amount{Unit: "all"}, "1001")
	_, err := respondRepayPermit(t, capped, "1001", map[string]any{"spender": signatureOther}, nil)
	requireError[*CalldataRecipientError](t, err, "signatures.spender", id)
	_, err = respondRepayPermit(t, capped, "1001", map[string]any{"owner": signatureOther}, nil)
	requireError[*CalldataRecipientError](t, err, "signatures.owner", id)
	_, err = respondRepayPermit(t, capped, "1001", nil, map[string]any{"verifyingContract": signatureOther})
	requireError[*CalldataTargetError](t, err, "signatures.typed_data.domain.verifyingContract", id)

	unlisted := capped
	unlisted.MarketParams = nil
	_, err = respondRepayPermit(t, unlisted, "1001", nil, nil)
	requireError[*CalldataUnsupportedError](t, err, "market_params", id)
	uncapped := capped
	uncapped.MaxRepayAssets = nil
	_, err = respondRepayPermit(t, uncapped, "1001", nil, nil)
	requireError[*CalldataUnsupportedError](t, err, "amount.unit", id)
	allFee := capped
	allFee.MaxFeeBPS = 10_000
	allFee.ReferralFee = &ReferralFee{BPS: 10_000, Recipient: signatureOther}
	_, err = respondRepayPermit(t, allFee, "1001", nil, nil)
	requireError[*CalldataFeeError](t, err, "max_fee_bps", id)

	for _, limit := range []string{"0", maxUint256.String()} {
		_, err = respondRepayPermit(t, cappedRepay(Amount{Unit: "all"}, limit), "1", nil, nil)
		requireError[*CalldataAmountError](t, err, "max_repay_assets", id)
	}
	encoded, err := json.Marshal(capped)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(encoded, &fields); err != nil {
		t.Fatal(err)
	}
	fields["max_repay_assets"] = nil
	if encoded, err = json.Marshal(fields); err != nil {
		t.Fatal(err)
	}
	var null BlueCalldataIntent
	if err := json.Unmarshal(encoded, &null); err != nil {
		t.Fatal(err)
	}
	_, err = respondRepayPermit(t, null, "1", nil, nil)
	requireError[*CalldataAmountError](t, err, "max_repay_assets", id)
}

// repayLimit.test.ts: "a cap below an exact repay is refused before a permit or an authorization".
func TestRepayLimitBelowExactRepay(t *testing.T) {
	id := new("signature_1")
	for limit, refused := range map[string]bool{"1000": false, "999": true} {
		repay := cappedRepay(Amount{Unit: "assets", Value: "1000"}, limit)
		repay.CollateralAmount = &Amount{Unit: "assets", Value: "5"}
		result, err := respondSignatures(t, repay, []any{authorizationRequest(nil)}, nil)
		if refused {
			requireError[*CalldataAmountError](t, err, "max_repay_assets", id)
			_, err = respondRepayPermit(t, repay, "1000", nil, nil)
			requireError[*CalldataAmountError](t, err, "max_repay_assets", new("signature_0"))
			continue
		}
		requireSignatureRequired(t, result, err)
	}
}
