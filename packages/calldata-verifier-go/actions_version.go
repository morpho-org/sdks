package calldataverifier

import (
	"bytes"
	_ "embed"
	"encoding/json"
)

// ActionsAPIVersion is the Actions API version this release verifies, sent as
// the Morpho-Actions-Version request header.
//
// Each release verifies exactly one API version, and only a breaking release
// changes it. VerifyCalldata rejects a proof whose signed api_version differs
// with a CalldataProofError on proof.api_version, so upgrade the module to move
// to a newer API version.
const ActionsAPIVersion = "2026-12-16"

// Changesets writes the release version to package.json; the module tag is
// v<version> at the commit that set it.
//
//go:embed package.json
var packageManifest []byte

var moduleVersion = func() string {
	var manifest struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(packageManifest, &manifest); err != nil || manifest.Version == "" {
		panic("calldataverifier: package.json has no version")
	}
	return "v" + manifest.Version
}()

// ActionsRequestHeaders returns the headers to send on every Actions API
// request so the API serves the version this release verifies. It reads no
// network, API key, or configuration, and returns a fresh map on each call,
// keyed by canonical header name.
//
// Morpho-Actions-Version is ActionsAPIVersion, which the API signs into the
// proof as api_version. Morpho-Calldata-Verifier is go/v<module version>; the
// API logs it per API key and never routes on it.
func ActionsRequestHeaders() map[string]string {
	return map[string]string{
		"Morpho-Actions-Version":   ActionsAPIVersion,
		"Morpho-Calldata-Verifier": "go/" + moduleVersion,
	}
}

// ActionsDeprecation is the signed notice in an Actions API response served on
// a deprecated version.
type ActionsDeprecation struct {
	// Version is the deprecated YYYY-MM-DD version that served the response.
	Version string `json:"version"`
	// Replacement is the YYYY-MM-DD version that replaces it.
	Replacement string `json:"replacement"`
	// SunsetAt is the ISO 8601 time after which the API answers this version
	// with 410.
	SunsetAt string `json:"sunset_at"`
	// MinVerifier names the oldest verifier releases that verify the
	// replacement version.
	MinVerifier ActionsMinVerifier `json:"min_verifier"`
}

// ActionsMinVerifier names the oldest verifier releases, per language, that
// verify a replacement Actions API version.
type ActionsMinVerifier struct {
	// TS is an @morpho-org/calldata-verifier release, such as 2.0.0.
	TS string `json:"ts"`
	// Go is a release of this module, such as v2.0.0.
	Go string `json:"go"`
}

// ReadActionsDeprecation reads the deprecation notice from an Actions API
// response body, { data, deprecation? }. The proof's response hash covers the
// notice, so read it only from an authenticated body. VerifyActionResponse
// already returns it as Deprecation; this helper serves the deprecated
// VerifyCalldata path. Use it to warn:
// it never blocks verification, and the API itself answers 410 after the
// sunset.
//
// It returns nil when the body is not a JSON object or has no well-formed
// deprecation object, which is the case on the current version. Fields outside
// the notice are dropped.
func ReadActionsDeprecation(body []byte) *ActionsDeprecation {
	var response map[string]json.RawMessage
	// Proof verification accepts a body with a leading UTF-8 BOM, so read the notice from the same body.
	if json.Unmarshal(bytes.TrimPrefix(body, []byte{0xef, 0xbb, 0xbf}), &response) != nil {
		return nil
	}
	var notice map[string]json.RawMessage
	if json.Unmarshal(response["deprecation"], &notice) != nil || notice == nil {
		return nil
	}
	var minVerifier map[string]json.RawMessage
	if json.Unmarshal(notice["min_verifier"], &minVerifier) != nil || minVerifier == nil {
		return nil
	}
	fields := []struct {
		raw   json.RawMessage
		value *string
	}{
		{notice["version"], new(string)},
		{notice["replacement"], new(string)},
		{notice["sunset_at"], new(string)},
		{minVerifier["ts"], new(string)},
		{minVerifier["go"], new(string)},
	}
	for _, field := range fields {
		var value *string
		if json.Unmarshal(field.raw, &value) != nil || value == nil {
			return nil
		}
		*field.value = *value
	}
	return &ActionsDeprecation{
		Version:     *fields[0].value,
		Replacement: *fields[1].value,
		SunsetAt:    *fields[2].value,
		MinVerifier: ActionsMinVerifier{TS: *fields[3].value, Go: *fields[4].value},
	}
}
