package calldataverifier

import (
	"encoding/json"
	"strings"
	"testing"
)

// blueReviewedLimits.test.ts: "an unusable Blue limit is refused before an authorization is returned".
func TestBlueReviewedLimitsBeforeAuthorization(t *testing.T) {
	id := new("signature_1")
	respond := func(change func(*BlueCalldataIntent)) (ActionResponseVerification, error) {
		borrow := signatureBlue("blue.borrow")
		borrow.Funding, borrow.MaxLTV, borrow.MaxReallocationAssets = nil, new("1"), new("0")
		change(&borrow)
		return respondSignatures(t, borrow, []any{authorizationRequest(nil)}, nil)
	}
	result, err := respond(func(*BlueCalldataIntent) {})
	requireSignatureRequired(t, result, err)
	result, err = respond(func(i *BlueCalldataIntent) { i.MaxLTV = new("0") })
	requireSignatureRequired(t, result, err)
	for _, value := range []string{"x", ""} {
		_, err = respond(func(i *BlueCalldataIntent) { i.MaxLTV = &value })
		requireError[*CalldataAmountError](t, err, "max_ltv", id)
	}
	for _, value := range []string{"x", maxUint256.String()} {
		_, err = respond(func(i *BlueCalldataIntent) { i.MaxReallocationAssets = &value })
		requireError[*CalldataAmountError](t, err, "max_reallocation_assets", id)
	}
	withdraw := func(minShares, minAssets string) (ActionResponseVerification, error) {
		all := signatureBlue("blue.withdraw")
		all.Funding, all.Amount, all.MinShares, all.MinAssets = nil, Amount{Unit: "all"}, &minShares, &minAssets
		return respondSignatures(t, all, []any{authorizationRequest(nil)}, nil)
	}
	result, err = withdraw("1", "1")
	requireSignatureRequired(t, result, err)
	_, err = withdraw("0", "1")
	requireError[*CalldataAmountError](t, err, "min_shares", id)
	_, err = withdraw("1", "0")
	requireError[*CalldataAmountError](t, err, "min_assets", id)
	_, err = respond(func(i *BlueCalldataIntent) { i.MaxApprovalAssets = new("100") })
	requireError[*CalldataUnsupportedError](t, err, "max_approval_assets", id)
	_, err = respond(func(i *BlueCalldataIntent) {
		i.MaxApprovalAssets, i.CollateralAmount = new("0"), &Amount{Unit: "assets", Value: "100"}
	})
	requireError[*CalldataAmountError](t, err, "max_approval_assets", id)
}

// vaultReviewedLimits.test.ts: "an unusable reviewed limit is refused before its permit is returned".
func TestVaultReviewedLimitsBeforePermit(t *testing.T) {
	id := new("signature_0")
	share := func(spender string) map[string]any {
		return permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"spender": spender, "value": "1000"}, nil)
	}
	funded, shares := permitRequest(nil, nil, nil), share(signatureChain().VaultBundlesV1)
	exiting := share(signatureChain().VaultExitBundlesV1)
	deposit := limitedVault("vault_v2.deposit", "assets")
	redeem := limitedVault("vault_v2.withdraw", "all")
	exit := limitedVault("vault_v2.force_withdraw", "assets")

	deposit.MaxApprovalAssets, redeem.MinShares, exit.ExitAdapter = new("1000000"), new("1000"), new(signatureOther)
	for _, valid := range []struct {
		intent VaultCalldataIntent
		permit map[string]any
	}{{deposit, funded}, {redeem, shares}, {exit, exiting}} {
		result, err := respondSignatures(t, valid.intent, []any{valid.permit}, nil)
		requireSignatureRequired(t, result, err)
	}
	for _, value := range []string{"", "x", "0"} {
		deposit.MaxApprovalAssets, redeem.MinShares = &value, &value
		_, err := respondSignatures(t, deposit, []any{funded}, nil)
		requireError[*CalldataAmountError](t, err, "max_approval_assets", id)
		_, err = respondSignatures(t, redeem, []any{shares}, nil)
		requireError[*CalldataAmountError](t, err, "min_shares", id)
	}
	for _, value := range []string{"", "x", "0x0000000000000000000000000000000000000000"} {
		exit.ExitAdapter = &value
		_, err := respondSignatures(t, exit, []any{exiting}, nil)
		requireError[*CalldataTargetError](t, err, "exit_adapter", id)
	}
	redeem.MinShares = new("1001")
	_, err := respondSignatures(t, redeem, []any{shares}, nil)
	requireError[*CalldataAmountError](t, err, "signatures.value", id)
	redeem.MinShares, redeem.ExitAdapter = nil, new(signatureOther)
	_, err = respondSignatures(t, redeem, []any{shares}, nil)
	requireError[*CalldataUnsupportedError](t, err, "exit_adapter", id)
}

// A null limit is refused as malformed, never read as an omitted one.
func TestNullReviewedLimits(t *testing.T) {
	var blue BlueCalldataIntent
	if err := json.Unmarshal([]byte(`{"max_ltv":null,"max_reallocation_assets":null,"max_approval_assets":null,"min_shares":null,"min_assets":null}`), &blue); err != nil {
		t.Fatal(err)
	}
	var vault VaultCalldataIntent
	if err := json.Unmarshal([]byte(`{"min_shares":null,"exit_adapter":null,"max_approval_assets":null}`), &vault); err != nil {
		t.Fatal(err)
	}
	for name, limit := range map[string]*string{
		"max_ltv": blue.MaxLTV, "max_reallocation_assets": blue.MaxReallocationAssets, "blue max_approval_assets": blue.MaxApprovalAssets,
		"blue min_shares": blue.MinShares, "min_assets": blue.MinAssets, "min_shares": vault.MinShares, "exit_adapter": vault.ExitAdapter, "vault max_approval_assets": vault.MaxApprovalAssets,
	} {
		if limit == nil || *limit != "" {
			t.Errorf("%s: null became %v", name, limit)
		}
	}
}

// Decoding refuses a limit its intent type has no field for instead of dropping it.
func TestUncarriedLimitIsRefused(t *testing.T) {
	call := CalldataCall{ID: "main", Kind: "x", To: signatureOther, Data: "0x", Value: "0"}
	common := `"chain_id":8453,"account":"` + signatureAccount + `","max_fee_bps":0,"vault":"` + signatureVault + `","amount":{"unit":"all"}`
	for _, test := range []struct {
		intent        CalldataIntent
		action, field string
	}{
		{new(VaultCalldataIntent), "vault_v2.withdraw", "min_assets"},
		{new(BlueCalldataIntent), "blue.borrow", "max_share_price"},
		{new(BlueLeverageCalldataIntent), "blue.close", "max_ltv"},
		{new(BlueLeverageRequestIntent), "blue.delever", "max_ltv"},
		{new(MidnightMarketIntent), "midnight.repay", "max_approval_assets"},
	} {
		body := `{"action":"` + test.action + `",` + common + `,"` + test.field + `":"1"}`
		if test.action != "vault_v2.withdraw" {
			body = strings.Replace(body, `"vault":"`+signatureVault+`",`, "", 1)
		}
		if err := json.Unmarshal([]byte(body), test.intent); err != nil {
			t.Fatal(err)
		}
		_, err := VerifyCalldata(test.intent, []CalldataCall{call})
		requireError[*CalldataUnsupportedError](t, err, test.field, &call.ID)
	}
	closing := BlueLeverageCalldataIntent{CommonIntent: CommonIntent{Action: "blue.close", ChainID: 8453, Account: signatureAccount}, MaxLTV: "1"}
	_, err := VerifyCalldata(closing, []CalldataCall{call})
	requireError[*CalldataUnsupportedError](t, err, "max_ltv", &call.ID)
	request := BlueLeverageRequestIntent{CommonIntent: closing.CommonIntent, Limits: &LeverageLimits{MaxLTV: "1"}}
	_, err = VerifyCalldata(request, []CalldataCall{call})
	requireError[*CalldataUnsupportedError](t, err, "limits.max_ltv", &call.ID)
}
