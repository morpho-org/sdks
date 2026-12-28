// Package calldataverifier checks ordered Morpho Actions API wallet calls against
// the original intent without network access or execution.
//
// VerifyActionResponse authenticates an Actions API response for every
// decision, binds it to the intent, checks the calls of an approved response
// and the EIP-712 permit and authorization requests of a signature_required
// response. Its optional Registry applies to both: it fixes the call targets
// and the permit spender, Blue contract and authorization operator a signature
// request must name. VerifyCalldata is deprecated in its favor.
//
// VerifyCalldata checks Vault, Blue, and supported Midnight market, offer and
// BlueFallbackRolling calls, returning typed errors for failed checks. Supply the original intent,
// funding, and fee limits independently of the response.
// Invoke the verified calls only from the intended account and chain.
// Midnight make-offer actions are checked against their published offer payload.
// With VerifyOptions.Proof, VerifyCalldata verifies the Actions API's ML-DSA-65
// proof signature and signed API version, and authenticates the exact request,
// response, and ordered calls before static validation, using caller-supplied
// trusted JWKS and time. Send ActionsRequestHeaders on every Actions API
// request so the API serves ActionsAPIVersion.
//
// A successful check is not a simulation or state check. Permit and
// authorization signatures embedded in calldata are not cryptographically
// verified. Verify state-dependent price, deadline and penalty limits and
// simulate independently before signing. See the [README] for the verification boundary.
//
// [README]: https://github.com/morpho-org/sdks/tree/main/packages/calldata-verifier-go#known-limitations
package calldataverifier
