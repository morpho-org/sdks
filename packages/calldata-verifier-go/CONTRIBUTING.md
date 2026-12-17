# Contributing

## Run the Go checks

Use Go 1.27.5 or newer. From `packages/calldata-verifier-go`:

```sh
go test -race ./...
go vet ./...
go run honnef.co/go/tools/cmd/staticcheck@v0.8.2 ./...
```

Run `gofmt` on changed Go files. The Go tests replay the committed parity
fixtures and examples without requiring an API key, RPC endpoint, or JavaScript
runtime. When updating the embedded registry, refresh the README chain support
matrix. `go test -run '^TestDocumentedChainSupport$'` prints the expected rows
if the matrix is out of date.

## Keep the TypeScript verifier and the Go port in step

Every change to the behavior of `packages/calldata-verifier`, including its
tests and the ABIs and addresses it reads from `morpho-ts`, `blue-sdk-viem`,
`midnight-sdk` and `morpho-sdk`, ships the same change in this module in the
same PR. After changing either side, regenerate the fixtures from the
repository root:

```sh
bun packages/calldata-verifier-go/generate-snapshot.ts
```

It runs the TypeScript verifier suite of this checkout with a capture wrapper
(about 25 seconds) and rewrites the parity fixtures, `ts-parity.md`, the
embedded `sdk-snapshot.json`, the shared vectors and the Action Proof files.
Then run the Go checks above. See
[fixture regeneration](testdata/parity-generation.md) for how the capture works.

### The parity check

The `Calldata verifier parity` check (`.github/workflows/ts-parity.yml`) runs on
every push. After installing and building the workspace, it:

1. Runs `generate-snapshot.ts --check`, which regenerates every fixture from the
   TypeScript suite and fails, naming each stale file, if any differs from the
   committed one.
2. Replays the committed fixtures against both module formats of
   `@morpho-org/calldata-verifier` built from the same commit.
3. Runs `go test -race ./...` on the same fixtures.

Steps 1 and 3 run in a user and network namespace with no network, and the
replay runs under `node --permission` with read access to the checkout only.
Tests listed in `mapped` or `js_only` in `generate-parity.py` aren't replayed.
They are checked by a hash plus a manual review of the Go counterpart. The hash
covers the whole declaration (title, `each` or `prop` table, options and
callback), every module-level or enclosing-`describe` statement that declares
nothing (`vi.mock`, `vi.hoisted`, hooks), the table, title and parameters of
an enclosing `describe.each`, and every such statement that declares a name
any of these references, transitively. It hashes source
tokens, so whitespace and comments between tokens don't count while literals
stay exact. Imports, including helpers and fixtures from other files, are not
hashed. Step 1 fails when one
of them moves, is renamed, or its hashed source changes. Update
the Go test named in `mapped` (or check that the JS-only reason still holds),
then the entry's line, title or hash; see
[fixture regeneration](testdata/parity-generation.md).

A failure fails the PR but doesn't block npm releases or the public sync. The
job skips on the Version PR branches (`changeset-release/main` and
`changeset-release/next`): the required Version PR guard proves those PRs
carry only Changesets output, which can't change the version-less fixtures. Go
tags are gated separately: the public release workflow runs the same replay
on the commit that sets a Go version and tags it only when the replay passes.
In that workflow, a run's npm publishing never waits for its replay; npm tags
and GitHub Releases wait for it to finish, not to pass. Release runs are queued
one at a time, so a push that arrives during a run releasing a Go version,
npm-only or not, starts only after that run ends, its replay included (up to 15
minutes).

To run the check locally, use the Node.js version in `.nvmrc`, the Go version
in `go.mod` (step 1 lists the Go tests with `go test -race -list`) and Bun from the
repository root (prefix steps 1 and 3 with `unshare -rn` to run them offline,
after `go mod download`):

```sh
node scripts/check-release-age.ts --all
bun install --frozen-lockfile
bun run --filter '@morpho-org/morpho-ts' --filter '@morpho-org/blue-sdk' \
  --filter '@morpho-org/blue-sdk-viem' --filter '@morpho-org/midnight-sdk' \
  --filter '@morpho-org/morpho-sdk' --filter '@morpho-org/calldata-verifier' build
bun packages/calldata-verifier-go/generate-snapshot.ts --check
node --permission --allow-fs-read="$PWD" packages/calldata-verifier-go/replay-parity.mjs
(cd packages/calldata-verifier-go && go test -race ./...)
```

The replay resolves the workspace packages to their built `lib/` outputs
through their publish exports, as the published packages would resolve, and
checks both ESM and CommonJS.

## Optional live Actions API test

`TestLiveActions` sends prepare requests for Vault actions but never signs or
submits a transaction. Provide a local JSON array with a `path` and `body` for
each request and an `intent` retained independently of the response. Use
accounts that can prepare the requested operations, and keep the file local.
The requests send `ActionsRequestHeaders()`, so they target the pinned Actions
API version. The test checks the returned calldata only; it doesn't request or
verify Action Proofs.

- `ACTIONS_API_URL`: the base URL from the
  [Actions API reference](https://docs.morpho.org/api/actions/) or a local
  loopback URL. Non-loopback URLs must use HTTPS.
- `ACTIONS_API_CASES`: path to the local cases file.
- `ACTIONS_API_KEY`: API key for a non-loopback endpoint. Set it in your
  environment without printing or committing it; loopback does not need a key.

Set these variables and run `go test -run '^TestLiveActions$' -v`. Leave the
URL and cases unset for the default offline tests.

## Release a version

The module is versioned with Changesets, like the TypeScript packages, through
the private `@morpho-org/calldata-verifier-go` manifest in this directory. It
is never published to npm.

1. Add a changeset for `@morpho-org/calldata-verifier-go` with
   `bun run changeset` in the same PR as the Go change. Its summary becomes
   the `CHANGELOG.md` entry and the GitHub Release notes.
2. The version PR bumps `package.json` and writes `CHANGELOG.md`.
3. When the release reaches [morpho-org/sdks](https://github.com/morpho-org/sdks),
   its release workflow tags the commit that set the version as
   `packages/calldata-verifier-go/vX.Y.Z` and creates the GitHub Release. The
   Go module proxy serves the version from that tag.

A major version from 2 onward also changes the module path, which must end in
`/vN`. The release check reads `package.json` and `go.mod` together, and a
Version PR can't edit `go.mod`, so a major release skips Changesets and ships
as one source PR that:

1. Sets `module` in `go.mod` to `github.com/morpho-org/sdks/packages/calldata-verifier-go/vN`,
   and updates that import path in `example_test.go`, `README.md` and `AGENTS.md`.
2. Sets `version` in `package.json` to `N.0.0` and adds the `CHANGELOG.md`
   entry by hand, with no changeset for this module.

Release detection compares versions, not changesets, so merging that PR
releases `packages/calldata-verifier-go/vN.0.0` through step 3 above.

A Go release claims the TypeScript version whose source it was replayed
against: the release workflow tags a Go version only when the
[replay](#the-parity-check) passes on the commit that releases
it, so that commit's TypeScript verifier is the matched version. The public
release workflow runs that replay (`go-parity`) only on a commit that sets a Go
module version, as `node scripts/publish/pack.ts --go-release` decides, so
TypeScript drift doesn't fail npm-only releases; the internal parity check
still reports it on every push. If that run
doesn't tag the Go version, or pushes the tag but fails to create its GitHub
Release, npm packages still release, and its `go-tags` job
(`pack.ts --missing-go-tags`), and the same job of every later release run,
fails until both the tag and a published (non-draft) Release exist, so the
public sync watch keeps alerting:

- After a transient failure (an install or replay flake, an npm outage, a
  failed release step), re-run the failed jobs of the release run of the commit
  that set the Go version, on the same `github.sha`. That run creates the tag,
  or checks the tag it already pushed, and creates the Release. Then re-run the
  failed `go-tags` job of any later run, or let the next release clear it.
- If the Release is a draft, delete it and keep the tag, then re-run as above:
  the `release` job refuses to publish a draft.
- Release a new Go version only for real parity drift: fix the drift, and the
  new version's run tags it.

Go follows the matched TypeScript version for coordinated releases when that
version is available as a new, higher Go tag: use `bun run changeset` to pick
the bump that reaches it, unless it is a major version from 2 onward, which
changes the module path and follows the one-PR procedure above. Go-only fixes bump the Go patch version without
changing the TypeScript baseline. If versions have diverged, choose the next
appropriate Go SemVer rather than reusing or moving a tag. Tags are immutable,
and each Go release records its matched TypeScript version in `CHANGELOG.md`
and the README version table.
