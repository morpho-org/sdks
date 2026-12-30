package calldataverifier

import (
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"strings"
	"testing"
)

// corpusIntent decodes the intent of any action: the SDK's calldata corpus holds every family.
func corpusIntent(raw []byte) (CalldataIntent, error) {
	var request CommonIntent
	if err := json.Unmarshal(raw, &request); err != nil {
		return nil, err
	}
	switch action := request.Action; {
	case strings.HasPrefix(action, "vault_v2.midnight_adapter_"):
		return parityIntent[MidnightAdapterIntent](raw)
	case strings.HasPrefix(action, "vault_v2.midnight_"):
		return parityIntent[VaultMidnightIntent](raw)
	case strings.HasPrefix(action, "vault_"):
		return parityIntent[VaultCalldataIntent](raw)
	case action == "blue.lever", action == "blue.delever", action == "blue.close":
		return parityIntent[BlueLeverageCalldataIntent](raw)
	case strings.HasPrefix(action, "blue."):
		return parityIntent[BlueCalldataIntent](raw)
	case action == "midnight.set_blue_fallback_rolling", action == "midnight.roll":
		return parityIntent[MidnightRollingIntent](raw)
	case strings.HasPrefix(action, "midnight.take_"), action == "midnight.supply_collateral_take_borrow":
		return parityIntent[MidnightTakeIntent](raw)
	case strings.HasPrefix(action, "midnight.make_"), action == "midnight.cancel_offers", action == "midnight.withdraw_funding":
		return parityIntent[MidnightOfferManagementIntent](raw)
	default:
		return parityIntent[MidnightMarketIntent](raw)
	}
}

func TestParityCorpus(t *testing.T) {
	runParity(t, "corpus", corpusIntent, nil)
}

// calldataCorpus.test.ts: "accepts the stored typed data of $name and rejects another spender" and
// "refuses the stored typed data of $name".
func TestCorpusSignatures(t *testing.T) {
	raw, err := os.ReadFile("testdata/corpus-signature-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Source string
		Cases  []struct {
			Name     string
			Intent   json.RawMessage
			Response map[string]any
			Error    *parityError
		}
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if fixture.Source != vectorSource || len(fixture.Cases) == 0 {
		t.Fatal("invalid corpus fixture provenance or empty cases")
	}
	signer := newResponseSigner(t)
	for _, vector := range fixture.Cases {
		t.Run(vector.Name, func(t *testing.T) {
			intent, err := corpusIntent(vector.Intent)
			if err != nil {
				t.Fatal(err)
			}
			respond := func() (ActionResponseVerification, error) {
				return VerifyActionResponse(signer.sign(t, intent, "/v0/actions/test", vector.Response))
			}
			result, err := respond()
			if want := vector.Error; want != nil {
				var typed checkError
				if !errors.As(err, &typed) || reflect.TypeOf(typed).Elem().Name() != want.Type || typed.location().Field != want.Field {
					t.Fatalf("expected %s %s, got %T %v", want.Type, want.Field, err, err)
				}
				return
			}
			requireSignatureRequired(t, result, err)
			signatures := vector.Response["signatures"].([]any)
			if len(result.Signatures) != len(signatures) {
				t.Fatalf("got %d signatures, want %d", len(result.Signatures), len(signatures))
			}
			for i, checked := range result.Signatures {
				stored := signatures[i].(map[string]any)
				typedData := stored["typed_data"].(map[string]any)
				message := typedData["message"].(map[string]any)
				if checked.ID != stored["id"] || checked.Kind != stored["kind"] || checked.TypedData.PrimaryType != typedData["primaryType"] {
					t.Fatalf("unexpected request %+v", checked)
				}
				if got := signatureMessage(t, checked.TypedData.Message); !reflect.DeepEqual(got, message) {
					t.Fatalf("got message %v, want %v", got, message)
				}
				field := "spender"
				if checked.Kind == "authorization" {
					field = "authorized"
				}
				spender := message[field]
				message[field] = signatureOther
				_, err := respond()
				requireError[*CalldataRecipientError](t, err, "signatures."+field, &checked.ID)
				message[field] = spender
			}
		})
	}
}

// signatureMessage returns a checked message as the API encodes it, with integers as decimal strings.
func signatureMessage(t *testing.T, message map[string]any) map[string]any {
	t.Helper()
	result := make(map[string]any, len(message))
	for name, value := range message {
		if number, ok := value.(interface{ String() string }); ok {
			value = number.String()
		}
		result[name] = value
	}
	return result
}
