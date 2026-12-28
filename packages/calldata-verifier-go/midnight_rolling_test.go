package calldataverifier

import (
	"encoding/json"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

func TestParityMidnightRolling(t *testing.T) {
	runParity(t, "rolling", parityIntent[MidnightRollingIntent], verifyWithParityProof)
}

func rollingCase(t *testing.T, name string) (MidnightRollingIntent, []CalldataCall) {
	t.Helper()
	data, err := os.ReadFile("testdata/ts-parity-rolling.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Strings []json.RawMessage
		Cases   []json.RawMessage
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	for _, raw := range fixture.Cases {
		expanded := parityReference.ReplaceAllFunc(raw, func(ref []byte) []byte {
			i, _ := strconv.Atoi(string(ref[3 : len(ref)-1]))
			return fixture.Strings[i]
		})
		var vector struct {
			Name   string
			Intent json.RawMessage
			Calls  []CalldataCall
		}
		if err := json.Unmarshal(expanded, &vector); err != nil {
			t.Fatal(err)
		}
		if vector.Name != name {
			continue
		}
		var intent MidnightRollingIntent
		if err := json.Unmarshal(vector.Intent, &intent); err != nil {
			t.Fatal(err)
		}
		return intent, vector.Calls
	}
	t.Fatalf("missing rolling case %s", name)
	return MidnightRollingIntent{}, nil
}

func TestMidnightRollingIntents(t *testing.T) {
	t.Run("default: verifies pointer intents with Midnight and Blue authorizations", func(t *testing.T) {
		intent, calls := rollingCase(t, "midnightRolling.test.ts:350/3")
		got, err := VerifyCalldata(&intent, calls)
		if err != nil {
			t.Fatal(err)
		}
		names := []string{got[0].FunctionName, got[1].FunctionName, got[2].FunctionName}
		if !reflect.DeepEqual(names, []string{"setIsAuthorized", "setAuthorization", "setConfig"}) {
			t.Fatalf("unexpected decoded calls: %v", names)
		}
	})
	t.Run("default: verifies a roll", func(t *testing.T) {
		intent, calls := rollingCase(t, "midnightRolling.test.ts:456/1")
		got, err := VerifyCalldata(intent, calls)
		if err != nil || len(got) != 1 || got[0].FunctionName != "roll" || got[0].Call != calls[0] {
			t.Fatalf("unexpected result %+v: %v", got, err)
		}
	})
	t.Run("error: CalldataCallError on a missing Enabled", func(t *testing.T) {
		intent, calls := rollingCase(t, "midnightRolling.test.ts:217/1")
		intent.Enabled = nil
		_, err := VerifyCalldata(intent, calls)
		requireError[*CalldataCallError](t, err, "enabled", &calls[0].ID)
		_, err = VerifyCalldata(intent, nil)
		requireError[*CalldataCallError](t, err, "enabled", nil)
	})
	t.Run("error: CalldataCallError on no roll call", func(t *testing.T) {
		intent, _ := rollingCase(t, "midnightRolling.test.ts:456/1")
		_, err := VerifyCalldata(intent, nil)
		requireError[*CalldataCallError](t, err, "calls", nil)
	})
	t.Run("error: CalldataCallError on another action", func(t *testing.T) {
		intent, calls := rollingCase(t, "midnightRolling.test.ts:456/1")
		intent.Action = "midnight.borrow"
		_, err := VerifyCalldata(intent, calls)
		requireError[*CalldataCallError](t, err, "action", &calls[0].ID)
	})
	t.Run("error: decoding into a used intent keeps no earlier field", func(t *testing.T) {
		intent, calls := rollingCase(t, "midnightRolling.test.ts:217/1")
		raw, err := json.Marshal(intent)
		if err != nil {
			t.Fatal(err)
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(raw, &fields); err != nil {
			t.Fatal(err)
		}
		expires := uint64(1)
		used := intent
		used.ExpiresAt = &expires

		fields["config"] = json.RawMessage("null")
		edited, _ := json.Marshal(fields)
		decoded := used
		if err := json.Unmarshal(edited, &decoded); err != nil {
			t.Fatal(err)
		}
		if decoded.Config != (MidnightRollingConfig{}) || decoded.ExpiresAt != nil {
			t.Fatalf("kept earlier fields: %+v", decoded)
		}
		_, err = VerifyCalldata(decoded, calls)
		requireError[*CalldataAmountError](t, err, "config.start", &calls[0].ID)

		fields["config"] = json.RawMessage(`{"start":"1"}`)
		edited, _ = json.Marshal(fields)
		decoded = used
		if err := json.Unmarshal(edited, &decoded); err != nil {
			t.Fatal(err)
		}
		if decoded.Config != (MidnightRollingConfig{Start: "1"}) {
			t.Fatalf("kept earlier config values: %+v", decoded.Config)
		}

		delete(fields, "enabled")
		edited, _ = json.Marshal(fields)
		decoded = used
		if err := json.Unmarshal(edited, &decoded); err != nil {
			t.Fatal(err)
		}
		_, err = VerifyCalldata(decoded, calls)
		requireError[*CalldataCallError](t, err, "enabled", &calls[0].ID)
	})
	t.Run("behavior: JSON round trip keeps the Actions API field names", func(t *testing.T) {
		intent, calls := rollingCase(t, "midnightRolling.test.ts:456/1")
		raw, err := json.Marshal(intent)
		if err != nil {
			t.Fatal(err)
		}
		for _, field := range []string{`"blue_market"`, `"incentive_at_start"`, `"min_rollable_assets"`, `"user"`, `"assets"`} {
			if !strings.Contains(string(raw), field) {
				t.Fatalf("missing %s in %s", field, raw)
			}
		}
		var decoded MidnightRollingIntent
		if err := json.Unmarshal(raw, &decoded); err != nil {
			t.Fatal(err)
		}
		if _, err := VerifyCalldata(decoded, calls); err != nil {
			t.Fatal(err)
		}
	})
}

func TestMidnightRollingRegistry(t *testing.T) {
	intent, calls := rollingCase(t, "midnightRolling.test.ts:456/1")
	shipped := defaultSnapshot.Deployments[intent.ChainID]
	if shipped.BlueFallbackRolling == "" {
		t.Fatal("the shipped registry lacks BlueFallbackRolling")
	}
	t.Run("behavior: accepts the shipped address in another casing", func(t *testing.T) {
		registry, err := NewRegistry(map[uint64]Deployment{intent.ChainID: {BlueFallbackRolling: strings.ToLower(shipped.BlueFallbackRolling)}})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := VerifyCalldata(intent, calls, VerifyOptions{Registry: registry}); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("error: rejects a conflicting address", func(t *testing.T) {
		if _, err := NewRegistry(map[uint64]Deployment{intent.ChainID: {BlueFallbackRolling: intent.Account}}); err == nil {
			t.Fatal("expected a conflicting address error")
		}
	})
	t.Run("error: CalldataChainError without BlueFallbackRolling, then the custom address", func(t *testing.T) {
		const custom = 777_777
		base := Deployment{Blue: shipped.Blue, AdaptiveCurveIRM: shipped.AdaptiveCurveIRM, Midnight: shipped.Midnight}
		registry, err := NewRegistry(map[uint64]Deployment{custom: base})
		if err != nil {
			t.Fatal(err)
		}
		moved := intent
		moved.ChainID = custom
		_, err = VerifyCalldata(moved, calls, VerifyOptions{Registry: registry})
		requireError[*CalldataChainError](t, err, "blueFallbackRolling", &calls[0].ID)

		base.BlueFallbackRolling = shipped.BlueFallbackRolling
		registry, err = NewRegistry(map[uint64]Deployment{custom: base})
		if err != nil {
			t.Fatal(err)
		}
		// The roll now reaches the custom address, but its Midnight market still names the shipped chain.
		_, err = VerifyCalldata(moved, calls, VerifyOptions{Registry: registry})
		requireError[*CalldataTargetError](t, err, "market", &calls[0].ID)
	})
	t.Run("behavior: targets a custom BlueFallbackRolling address, not the shipped one", func(t *testing.T) {
		const custom = 777_777
		const rolling = "0x00000000000000000000000000000000000B1F00"
		setIntent, setCalls := rollingCase(t, "midnightRolling.test.ts:217/1")
		registry, err := NewRegistry(map[uint64]Deployment{custom: {
			Blue: shipped.Blue, AdaptiveCurveIRM: shipped.AdaptiveCurveIRM, Midnight: shipped.Midnight, BlueFallbackRolling: rolling,
		}})
		if err != nil {
			t.Fatal(err)
		}
		setIntent.ChainID = custom
		toCustom := append([]CalldataCall(nil), setCalls...)
		toCustom[len(toCustom)-1].To = rolling
		if _, err := VerifyCalldata(setIntent, toCustom, VerifyOptions{Registry: registry}); err != nil {
			t.Fatal(err)
		}
		_, err = VerifyCalldata(setIntent, setCalls, VerifyOptions{Registry: registry})
		requireError[*CalldataTargetError](t, err, "to", &setCalls[len(setCalls)-1].ID)
	})
}

// midnightRollingSdk.test.ts: "verifyActionResponse returns the ordered calls of a signed roll and its deadline".
func TestActionResponseManualRoll(t *testing.T) {
	intent, calls := rollingCase(t, "midnightRollingSdk.test.ts:224/1")
	expiresAt := responseNow + 600
	data := map[string]any{
		"action": intent.Action, "action_id": "act_roll", "account": intent.Account, "chain_id": intent.ChainID,
		"status": "prepared", "simulation": map[string]any{"status": "success"}, "expires_at": expiresAt, "calls": calls,
	}
	path := "/v0/actions/midnight/markets/" + strconv.FormatUint(intent.ChainID, 10) + ":" + intent.Market + "/roll-to-blue"
	result, err := VerifyActionResponse(newResponseSigner(t).sign(t, intent, path, data))
	if err != nil || result.Decision != "approved" || len(result.Calls) != len(calls) {
		t.Fatalf("decision %q, %d calls: %v", result.Decision, len(result.Calls), err)
	}
	names := []string{}
	for i, call := range result.Calls {
		if call.Call.ID != calls[i].ID {
			t.Fatalf("call %d is %q, want %q", i, call.Call.ID, calls[i].ID)
		}
		names = append(names, call.FunctionName)
	}
	if !reflect.DeepEqual(names, []string{"setIsAuthorized", "setAuthorization", "setConfig", "roll"}) {
		t.Fatalf("unexpected decoded calls: %v", names)
	}
	if got := result.Data["expires_at"]; got != json.Number(strconv.Itoa(expiresAt)) {
		t.Fatalf("expires_at %v, want %d", got, expiresAt)
	}
}
