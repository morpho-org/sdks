# ADR-2026-12-29: A routing counter says when a morpho-sdk transaction goes somewhere else

| Field      | Value                                                 |
| ---------- | ----------------------------------------------------- |
| **Date**   | 2026-12-29                                            |
| **Author** | @Foulks-Plb                                           |
| **Scope**  | Packages and target versions: `morpho-sdk` next minor |

_Frozen after merge; only superseded-by entries in References change._

## Context

A `morpho-sdk` version followed SemVer for its TypeScript surface: a major meant a removed, renamed or
retyped public symbol. Nothing in a version said where a built transaction went. An action could start
calling another bundle, another function or a contract at another address in a minor or a patch, and
the experimental TransactionPlan exports were exempt from majors altogether.

An integrator that built an action in one place and checked, simulated or allowlisted it in another had
to keep both on versions that routed alike. It learned of a routing change by reading every changelog
entry of every upgrade, or from a failure in production. It needed a signal a program could read at
each upgrade, without installing the package, and one kept by a check, not by someone remembering.

## Decision

`morpho-sdk` publishes a routing counter next to its version: a positive integer that rises by one for
each routing change to an action that already existed, and for nothing else.

- **Where it is read.** The top-level `routing` field of the package manifest, which the registry
  serves for each version, and the `routing` constant exported from the package root. The two are
  equal. The counter starts at 1; versions published before it have none.
- **What routing is.** For an action, what the account is asked to send and sign: the contract each call
  targets and each signature is for, the function each call makes, identified by its selector, and
  those calls and signatures in their order, through the entity methods and through TransactionPlan.
  A contract the caller chooses, such as a token or a vault, is named by the input it comes from.
  For each registered contract an action names, its address on every chain.
- **What changes it.** For an existing action: another contract, or for a contract the caller
  chooses another input; another function; a call or signature added, removed or reordered; another
  address for a named contract on a chain where it was already registered. Also an action removed,
  and a named contract no longer registered on a chain. A renamed input that names a contract counts
  as another input, because the stored routing can't tell the two apart.
- **What doesn't.** Argument values such as amounts, limits, deadlines, markets and accounts; a new
  action; a stored example renamed with its steps unchanged; a new chain; a contract registered on
  one more chain.
- **How it moves.** By exactly one for each change. It never goes down and is never reset, by a major
  version either. Each raise ships a changelog entry that starts with `Routing N → N+1: ` and says
  which action moved and where to.
- **How it is read.** A different counter means the routing changed, and the changelog says how. An
  equal counter means that no change was found in the stored examples, under the conditions below.
  The counter says nothing of the TypeScript surface, and the version says nothing of routing.
- **Semver.** Minor for the release that adds the field and the export. A routing change keeps the bump
  its TypeScript surface calls for.
- **Not covered.** What a called contract does inside, the addresses and data passed as arguments,
  which element of an input list a call targets, and a route an action takes only for inputs or on
  chains that no stored example exercises. A routing change there still raises the counter, by its
  author's hand and under review.
- **Conditions.** `morpho-sdk` accepts its `@morpho-org` dependencies in caret ranges, reads
  contract addresses from `morpho-ts` and takes its ABIs from `blue-sdk-viem` and `midnight-sdk`. A
  newer `morpho-ts` installed under a `morpho-sdk` version already published can move a contract
  while that version keeps its number. The counter therefore holds for a release with the dependency
  versions it was built with, the lowest its manifest accepts, and two parties that compare counters
  also compare the `morpho-ts` version each resolves. An address registered with
  `registerCustomAddresses` is outside it. `main` and `next` each count their own changes, so a
  stable version and a prerelease can carry the same number for different routes: counters compare
  within one release channel.

## Invariants

- The manifest field and the exported constant are equal → a `morpho-sdk` unit test that reads both.
- The stored routing of every action is what the SDK builds → the calldata corpus tests, which fail when
  an entity method or a plan preparer gives other calls than the stored ones, and the routing table
  test, which fails when the table differs from those calls or from the shipped address registry.
- Every action has a stored example → the corpus test that fails on an action without one, and the
  builder fixture test that fails on an exported builder without a fixture.
- A pull request that changes or removes the stored routing of an existing action, or the address of
  a contract one names, raises the counter by exactly one and carries its changelog entry → the
  `Routing counter` check on pull requests, which compares the pull request with its base branch.
- The counter never goes down and never moves by more than one in a pull request → the same check.
- Not held by a check: the check judges a pull request against its base branch as of the pull
  request's last push or edit, a change of base branch included. A pull request still open when
  another raise merges, and a merge between `main` and `next` in which both branches raised the
  counter, raise it once more, by hand and under review.
- Not held by a check: an action removed in a pull request that adds another with the same steps
  reads as a rename. The check passes and prints the pair, and review confirms that the two are one
  action.
- Revisit if integrators need the routing of one action or one chain instead of one number for the
  package, if a route without a stored example changes and no raise follows, if a routing change
  ships under a counter an earlier release already had, or if integrators need the number to hold
  whatever `morpho-ts` version they resolve, which takes exact dependency versions in the published
  manifest.

## Rejected alternatives

- **A fourth version component.** Rejected because npm accepts three-part versions only.
- **A major version for each routing change.** Rejected because a major tells integrators that their
  code may no longer compile, which a routing change doesn't cause, and one would be due for an
  address change on a single chain.
- **A counter raised by convention, without a check.** Rejected because the changes it reports are the
  ones review misses: an address in a registry, a reordered call.
- **One count across `main` and `next`.** Rejected because the two branches hold different code: a
  pull request to one can't be judged against the routing table of the other. Each release channel
  counts its own changes.

## References

- ADR-2026-11-04-transaction-plan-format
