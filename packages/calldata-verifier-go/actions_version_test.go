package calldataverifier

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// actionsVersion.test.ts: ACTIONS_API_VERSION, actionsRequestHeaders and readActionsDeprecation.
func TestActionsAPIVersion(t *testing.T) {
	if ActionsAPIVersion != "2026-12-16" {
		t.Fatalf("ActionsAPIVersion = %q", ActionsAPIVersion)
	}
}

func TestActionsRequestHeaders(t *testing.T) {
	data, err := os.ReadFile("package.json")
	if err != nil {
		t.Fatal(err)
	}
	var manifest struct{ Version string }
	if err := json.Unmarshal(data, &manifest); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"Morpho-Actions-Version":   ActionsAPIVersion,
		"Morpho-Calldata-Verifier": "go/v" + manifest.Version,
	}
	headers := ActionsRequestHeaders()
	if !reflect.DeepEqual(headers, want) {
		t.Fatalf("ActionsRequestHeaders() = %v, want %v", headers, want)
	}
	headers["Morpho-Actions-Version"] = "changed"
	if ActionsRequestHeaders()["Morpho-Actions-Version"] != ActionsAPIVersion {
		t.Fatal("ActionsRequestHeaders must return a fresh header")
	}
}

func TestReadActionsDeprecation(t *testing.T) {
	notice := `{"version":"2026-12-16","replacement":"2027-02-01","sunset_at":"2027-03-15T00:00:00Z","min_verifier":{"ts":"2.0.0","go":"v2.0.0"}}`
	want := &ActionsDeprecation{
		Version: "2026-12-16", Replacement: "2027-02-01", SunsetAt: "2027-03-15T00:00:00Z",
		MinVerifier: ActionsMinVerifier{TS: "2.0.0", Go: "v2.0.0"},
	}
	t.Run("default", func(t *testing.T) {
		if got := ReadActionsDeprecation([]byte(`{"data":{},"deprecation":` + notice + `}`)); !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("behavior: reads a body with a leading UTF-8 BOM", func(t *testing.T) {
		if got := ReadActionsDeprecation([]byte("\ufeff" + `{"data":{},"deprecation":` + notice + `}`)); !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v", got)
		}
	})
	t.Run("behavior: drops fields outside the notice", func(t *testing.T) {
		body := `{"data":{},"deprecation":{"version":"2026-12-16","replacement":"2027-02-01","sunset_at":"2027-03-15T00:00:00Z","extra":true,"min_verifier":{"ts":"2.0.0","go":"v2.0.0","rs":"1"}}}`
		if got := ReadActionsDeprecation([]byte(body)); !reflect.DeepEqual(got, want) {
			t.Fatalf("got %+v", got)
		}
	})
	for _, body := range []string{"", "null", `"body"`, "[]", "{}", `{"data":{}}`, `{"data":{},"deprecation":null}`, "{"} {
		t.Run("behavior: returns nil without a notice in "+body, func(t *testing.T) {
			if got := ReadActionsDeprecation([]byte(body)); got != nil {
				t.Fatalf("got %+v", got)
			}
		})
	}
	for _, deprecation := range []string{
		`{"replacement":"2027-02-01","sunset_at":"2027-03-15T00:00:00Z","min_verifier":{"ts":"2.0.0","go":"v2.0.0"}}`,
		`{"version":"2026-12-16","replacement":20270201,"sunset_at":"2027-03-15T00:00:00Z","min_verifier":{"ts":"2.0.0","go":"v2.0.0"}}`,
		`{"version":"2026-12-16","replacement":"2027-02-01","sunset_at":null,"min_verifier":{"ts":"2.0.0","go":"v2.0.0"}}`,
		`{"version":"2026-12-16","replacement":"2027-02-01","sunset_at":"2027-03-15T00:00:00Z"}`,
		`{"version":"2026-12-16","replacement":"2027-02-01","sunset_at":"2027-03-15T00:00:00Z","min_verifier":{"ts":"2.0.0"}}`,
		`{"version":"2026-12-16","replacement":"2027-02-01","sunset_at":"2027-03-15T00:00:00Z","min_verifier":{"ts":2,"go":"v2.0.0"}}`,
		`[` + notice + `]`,
	} {
		t.Run("behavior: returns nil for a malformed notice "+deprecation, func(t *testing.T) {
			if got := ReadActionsDeprecation([]byte(`{"data":{},"deprecation":` + deprecation + `}`)); got != nil {
				t.Fatalf("got %+v", got)
			}
		})
	}
}
