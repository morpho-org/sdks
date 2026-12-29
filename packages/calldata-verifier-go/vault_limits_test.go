package calldataverifier

import (
	"encoding/json"
	"testing"

	"github.com/ethereum/go-ethereum/common"
)

// vaultLimits.test.ts: "an unusable vault limit is refused before its permit is returned".
func TestVaultLimitsBeforePermit(t *testing.T) {
	price := "1000000000000000000000000000"
	intent := func(action string) VaultCalldataIntent {
		return VaultCalldataIntent{
			CommonIntent: CommonIntent{Action: action, ChainID: 8453, Account: signatureAccount},
			Vault:        signatureVault, Asset: signatureUSDC,
			Amount: Amount{Unit: "assets", Value: "1000000"},
			Market: "8453:" + signatureBlue("blue.repay").Market,
		}
	}
	respond := func(intent VaultCalldataIntent) (ActionResponseVerification, error) {
		request := permitRequest(nil, nil, nil)
		if intent.Action != "vault_v2.deposit" {
			request = permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"spender": signatureChain().VaultExitBundlesV1}, nil)
		}
		return respondSignatures(t, intent, []any{request}, nil)
	}
	deposit, exit, redeem := intent("vault_v2.deposit"), intent("vault_v2.force_withdraw"), intent("vault_v2.redeem_in_kind")
	deposit.MaxSharePrice, exit.MinSharePrice = &price, &price
	redeem.ForceDeallocatePenalties = []ForceDeallocatePenalty{{Adapter: signatureOther, Penalty: "0"}}
	redeem.MaxPenaltyBPS = new(int)
	for _, valid := range []VaultCalldataIntent{deposit, exit, redeem} {
		result, err := respond(valid)
		requireSignatureRequired(t, result, err)
	}

	id, zero := new("signature_0"), "0"
	deposit.MaxSharePrice, exit.MinSharePrice, redeem.MaxPenaltyBPS = &zero, &zero, nil
	_, err := respond(deposit)
	requireError[*CalldataAmountError](t, err, "max_share_price", id)
	_, err = respond(exit)
	requireError[*CalldataAmountError](t, err, "min_share_price", id)
	_, err = respond(redeem)
	requireError[*CalldataFeeError](t, err, "max_penalty_bps", id)
}

func limitedVault(action, unit string) VaultCalldataIntent {
	return VaultCalldataIntent{
		CommonIntent: CommonIntent{Action: action, ChainID: 8453, Account: signatureAccount},
		Vault:        signatureVault, Asset: signatureUSDC,
		Amount: Amount{Unit: unit, Value: "1000000"},
		Market: "8453:" + signatureBlue("blue.repay").Market,
	}
}

// vaultLimits.test.ts: "an unusable vault limit is refused before its permit is returned".
func TestVaultPenaltiesBeforePermit(t *testing.T) {
	request := permitRequest(map[string]any{"verifyingContract": signatureVault}, map[string]any{"spender": signatureChain().VaultExitBundlesV1}, nil)
	id := new("signature_0")
	for _, listed := range [][]ForceDeallocatePenalty{{}, {{signatureOther, "1"}}, {{signatureOther, "x"}}, {{"0x", "0"}}} {
		redeem := limitedVault("vault_v2.redeem_in_kind", "assets")
		redeem.MaxPenaltyBPS, redeem.ForceDeallocatePenalties = new(int), listed
		_, err := respondSignatures(t, redeem, []any{request}, nil)
		requireError[*CalldataFeeError](t, err, "force_deallocate_penalties", id)
	}
	deposit := limitedVault("vault_v2.deposit", "assets")
	deposit.MinSharePrice = new("1")
	_, err := respondSignatures(t, deposit, []any{permitRequest(nil, nil, nil)}, nil)
	requireError[*CalldataUnsupportedError](t, err, "min_share_price", id)
}

// vaultLimits.test.ts: "a malformed origin tag is refused before the permit is returned".
func TestOriginBeforePermit(t *testing.T) {
	deposit := limitedVault("vault_v2.deposit", "assets")
	for origin, valid := range map[string]bool{"0xAABBCCDD": true, "0x": false, "0xaabbcc": false, "0xaabbccddee": false, "0xaabbccgg": false} {
		deposit.CalldataOrigin = origin
		result, err := respondSignatures(t, deposit, []any{permitRequest(nil, nil, nil)}, nil)
		if valid {
			requireSignatureRequired(t, result, err)
			continue
		}
		requireError[*CalldataCallError](t, err, "calldata_origin", new("signature_0"))
	}
}

// An empty penalty list refuses every adapter; a JSON round trip must not turn it into no list.
func TestEmptyPenaltyListRoundTrip(t *testing.T) {
	redeem := limitedVault("vault_v2.redeem_in_kind", "assets")
	redeem.MaxPenaltyBPS, redeem.ForceDeallocatePenalties = new(int), []ForceDeallocatePenalty{}
	encoded, err := json.Marshal(redeem)
	if err != nil {
		t.Fatal(err)
	}
	var reloaded VaultCalldataIntent
	if err := json.Unmarshal(encoded, &reloaded); err != nil {
		t.Fatal(err)
	}
	call := CalldataCall{ID: "exit"}
	requireError[*CalldataFeeError](t, checkPenalty(reloaded, common.HexToAddress(signatureOther), call), "force_deallocate_penalties", new("exit"))
	redeem.ForceDeallocatePenalties = nil
	if encoded, err = json.Marshal(redeem); err != nil {
		t.Fatal(err)
	}
	var omitted VaultCalldataIntent
	if err := json.Unmarshal(encoded, &omitted); err != nil {
		t.Fatal(err)
	}
	if omitted.ForceDeallocatePenalties != nil {
		t.Fatal("an omitted list came back set")
	}
}

// A null origin is malformed even when the variable already holds a valid one.
func TestNullOriginReplacesPrefilledTag(t *testing.T) {
	intent := VaultCalldataIntent{CommonIntent: CommonIntent{CalldataOrigin: "0xaabbccdd"}}
	if err := json.Unmarshal([]byte(`{"calldata_origin":null}`), &intent); err != nil {
		t.Fatal(err)
	}
	if intent.CalldataOrigin != "0x" {
		t.Fatalf("kept origin %q", intent.CalldataOrigin)
	}
}
