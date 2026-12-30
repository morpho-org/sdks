# Regenerate TypeScript parity fixtures

The fixtures are generated from the TypeScript verifier, its tests and the SDK
sources in this repository, at the same commit as the Go code that reads them.
After installing the workspace dependencies (`bun install --frozen-lockfile`),
run from the repository root:

```sh
bun packages/calldata-verifier-go/generate-snapshot.ts
```

It writes `sdk-snapshot.json` (the default registry and ABIs), the shared
`*-vectors.json`, and copies of the Action Proof fixtures, then runs
`generate-parity.py`. That script uses Python 3.9+ and the Node.js version in
`.nvmrc` (26+, whose `node:crypto` signs ML-DSA-65 test responses) to run the
`@morpho-org/calldata-verifier` Vitest suite with an in-memory capture plugin.
It updates the parity fixtures for every action family, including Action
Proof, and the declaration inventory in [ts-parity.md](ts-parity.md).
Each generated JSON file names its source package, `@morpho-org/calldata-verifier`,
without a version or commit, so a Version PR that only bumps the TypeScript
version leaves them current; the Go tests check that every fixture carries it.

Proofs created by the TypeScript tests use reproducible test-only ML-DSA-65
keys and signatures during capture: the capture plugin seeds
`ml_dsa65.keygen` from `@noble/post-quantum` in the lockfile with
SHA-256 of `calldata parity ML-DSA-65 test key:<n>` and signs without extra
entropy. The plugin edits no source file and requires no SDK export. It fixes
the property-test seed for reproducible fixture bytes while keeping the
upstream run counts. Tests with custom bundle addresses record only the bundle
overrides the test registers over the shipped registry. The test that mocks
the shipped Base bundle as custom is mapped to a Go unit test against a custom
bundle; the mock does not carry over to the published verifier.

To compare every generated file with the committed one without writing, run:

```sh
bun packages/calldata-verifier-go/generate-snapshot.ts --check
```

It exits nonzero and names each stale file. Use `python` instead of `python3`
on Windows. Git attributes preserve the committed bytes of the generated JSON,
the copied proof fixtures and their sources in `packages/calldata-verifier/src/test`
even when `core.autocrlf` is enabled.

A new TypeScript test file, whichever entry point it calls, makes the generator stop
until every test in it is ported (the file listed in `owner` in
`generate-parity.py`, with its cases ported to Go), mapped to a Go test in
`mapped`, or listed with a reason in `js_only`. The generator fails on a
declaration it cannot account for.

Each `mapped` and `js_only` entry is keyed by its test's line and pins the
test's title and a 12-hex SHA-256 prefix computed by `declarationHash` in
`capture-parity.mjs`. It covers:

- the whole declaration: title, `each` or `prop` table, options and callback;
- every statement of the module or an enclosing `describe` body that declares
  nothing, such as `vi.mock`, `vi.hoisted`, `beforeEach` and other expression
  statements, except other test and `describe` declarations;
- the table, title and callback parameters of every enclosing `describe.each`,
  whose body runs once per row (the table, title and parameter defaults resolve their names
  outside the suite body, and a statement that declares nothing resolves its
  names where it stands, so an inner declaration can't shadow them);
- transitively, every statement of the module or an enclosing `describe` body
  that declares a name any included statement uses: `const`, `let` and `var`
  declarations, functions, classes, type aliases, interfaces and enums.

It hashes each statement's Babel tokens with their exact source text, so
whitespace and comments between tokens don't count, while string and template
literals stay exact. Imports are not hashed, including helpers and fixtures
imported from other files such as `src/test/*.fixtures.ts`.

Two JS-only tests, listed in `unserializable`, have verifier inputs the capture
can't serialize. The capture skips them by the title pinned in their `js_only`
entry, so moving one fails only the line check below. If one is renamed, the
capture stops before any test runs and asks you to update the title and hash
of its `js_only` entry.

The capture records only `verifyCalldata` imported by name into a test file.
It stops when a test helper under `src/test/` imports or re-exports
`verifyCalldata` (statically, with `import()`, `require` or
`vi.importActual`), or when a test file imports the verifier module as a
namespace or default import or loads any module by a computed name, because
those calls would never reach the fixtures. Call `verifyCalldata` directly in the test file.

Mapped and JS-only tests are checked by that hash plus a
manual review of the Go counterpart, not by replay. The generator fails when:

- no test declaration starts on the entry's line, or the one there has another
  title: move the entry to the test's current line;
- the hash differs: the TypeScript test changed, so update the Go test named
  in `mapped` (or check that the JS-only reason still holds), then set the
  hash the message prints;
- a Go test or example named in `go_parity_tests` or `mapped` is not listed
  by `go test -race -list '.*' ./...` in `packages/calldata-verifier-go`, or a
  parity family captures no case.

Generation therefore needs the Go version in `go.mod` on `PATH`. `go test
-list` uses your Go environment (`GOPROXY`, `GOFLAGS`, `GOTOOLCHAIN`) and only
the module cache, so it also runs offline once the module's dependencies are
downloaded.

Review the remaining line-based JSON input adaptations in `generate-parity.py`
and `capture-parity.mjs` when the tests they name move.

The `Calldata verifier parity` check runs the `--check` command on every push,
replays the committed expectations against both module formats of
`@morpho-org/calldata-verifier` built from the same commit, and runs the Go
tests on the same fixtures; the capture and the Go tests run without network
access. See [CONTRIBUTING.md](../CONTRIBUTING.md#the-parity-check). The public
release workflow won't tag a Go version from a commit where the replay fails.
The replay covers every captured case, the proof family and every shared
vector: it reads every `ts-parity-*.json` file here and fails when the cases per
test differ from [ts-parity.md](ts-parity.md). For malformed inputs that Go
rejects during JSON decoding, it checks the separately recorded TypeScript error.
