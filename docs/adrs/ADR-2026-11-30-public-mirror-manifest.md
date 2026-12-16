# ADR-2026-11-30: One mirror manifest publishes every public repository, viem-dlc included

| Field      | Value                                                                                                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Date**   | 2026-11-30                                                                                                                                                                               |
| **Author** | @haydenshively                                                                                                                                                                           |
| **Scope**  | Repo-wide; `@morpho-org/viem-dlc` from 0.0.23, its first release through the mirror; 0.0.20 to 0.0.22 shipped from its old public workflow, and the import adopts 0.0.22 as its baseline |

_Frozen after merge; only superseded-by entries in References change._

## Context

`@morpho-org/viem-dlc` lives in its own public repository. It started in the apps monorepo and moved
out so that it could be public and used by the bots, which then lived in repositories of their own.
Internal repositories can now publish public code through mirrors, as the SDK and bots repositories do,
so a public package no longer needs a repository of its own, and moving viem-dlc into the SDK
repository puts it under that repository's review, dependency and release controls. Three constraints
shape the move. Its public repository has users and a history that must stay intact. npm trusted
publishing binds the package to that repository, its release workflow file and its `release`
environment, so provenance keeps naming that repository only if publishing stays there. And the
internal repository's SDK engineering rules (architecture, public API, testing, documentation and style
conventions) are written for SDK packages, while viem-dlc follows conventions of its own.

Public code leaves the internal repository through one path, the sync: a release workflow that exports a
release's public tree, checks it without credentials, and writes it to the public repository with a
dedicated GitHub App, the sync App. The sync writes exactly one public repository. Which paths are
public, where they go and which environment publishes them are spread across an allowlist, an overlay
of public-only files and constants in code, so a second public repository would need a second copy of
those rules, with nothing to stop two copies from claiming the same path. The sync builds each release
as GitHub-signed commits on a staging branch, through an API whose per-request size cap splits large
releases into several commits. The bots repository solves the same problem with one GitHub-signed
commit per release, pushed together with its tag.

## Decision

The internal repository publishes every public repository through one mirror manifest, and
`@morpho-org/viem-dlc` becomes its second mirror, keeping its public history and npm publishing identity.

**Mapping**

- The manifest lists each public repository the sync writes (a mirror), with its release branches, the
  internal paths it includes, its overlay of public-only files if it has one, its npm publishing
  environment, and its release tag format when the sync tags releases. A hard-denied path is never
  exported, even when an included path or the overlay covers it.
- A package's `repository.url` names its mirror and `repository.directory` its path inside it. A package
  without `repository.directory` is exported as its mirror's root: it is that mirror's only package and
  carries its own lockfile, which installs frozen on its own.
- Each internal source path belongs to at most one mirror, and within a mirror every public path has
  exactly one source: one internal path or overlay file. Public destination paths are compared only
  within a mirror, since two mirrors may each publish a file at the same path, such as
  `.github/workflows/release.yml`, from different sources. A published package no mirror claims, an
  internal path two mirrors export, or an overlay file that collides with a path its mirror exports
  fails the build.
- A release is exported under the manifest and sync rules committed in the internal commit being
  released, never the copy in the workflow that runs it.
- Nothing is rewritten on export: every exported file has the bytes of its internal source. Public-only
  files live in the overlay or, for a root mirror, inside the package.

**Publishing**

- Each release becomes exactly one public commit per mirror, carrying `Source-Commit:` (the internal
  commit released) and `Public-Tree:` (the exported tree) trailers. The sync creates it through the Git
  Database API so that GitHub signs it as the sync App. No public ref moves until GitHub reports the
  commit verified and its tree and parent equal the checked export. The sync then moves the release
  branch, together with the release tag for a mirror that has a tag format, in one atomic push. There is
  no staging branch.
- Public release branches only fast-forward, and a release never lands on a newer one. The tip a
  release builds on either carries a `Source-Commit:` trailer naming a commit that the internal commit
  being released descends from, or is an ancestor of the internal commit being released; any other tip
  stops the sync before it pushes. Either way nothing on the public branch is lost, since the tip is the
  sync's own commit or is already part of the internal history, and a delayed run can't put an older
  internal snapshot on top of a newer one.
- Every mirror keeps the sync's existing controls: build and test gates that run without credentials, a
  publishing job that writes only a tree whose hash matches the one those gates checked, a check of the
  mirror's rulesets before each push, and the Changesets version PR as release sign-off.
- Every mirror included in a release must pass artifact verification before any of its syncs starts; a
  mirror the release doesn't include is neither verified nor synced, though the public content scan
  still covers every mirror. Once syncs start, each mirror syncs on its own, so one release can
  publish to some mirrors and not others: a sync that fails for one mirror doesn't stop another from
  publishing. For example, morpho-org/sdks still publishes if viem-dlc fails its settings check.
- A mirror with a tag format publishes from its own release workflow when the sync App pushes the tag,
  after checking that the tag names a first-parent commit of the release branch with a `Source-Commit:`
  trailer. A mirror without one, such as morpho-org/sdks, publishes on push to its release branch.

**Public repositories**

- The sync App is the only actor allowed past a mirror's release-branch ruleset that blocks creation
  and updates, and, for a mirror with a tag format, past its release-tag ruleset. Pull requests
  opened on a mirror are closed automatically with a pointer to where contributions go.
- Before its first sync, every mirror has these settings, and the sync refuses to push while one it can
  read is missing:
  - the sync App installed on it with contents and workflows write and nothing else, and a sync token
    scoped to that one mirror;
  - two release-branch rulesets: one blocks creation and updates, with the sync App as its only
    bypass actor; the other blocks deletions and force pushes and requires signed commits, with no
    bypass actors, so the sync App's key can't rewrite or delete the branch;
  - for a mirror with a tag format, a ruleset on its release tags that blocks creation, updates, force
    pushes and deletions with the sync App as its only bypass actor, since creating such a tag
    publishes; for a mirror without one, a ruleset that blocks updates, force pushes and deletions of
    its package tags, with no bypass actors;
  - its publishing environment limited to its release branches, or to its release tags for a mirror
    with a tag format, with administrator bypass disabled;
  - an npm trusted publisher for each package that names the mirror, its release workflow file and
    that environment.
- A mirror may deploy its own GitHub Pages site. Its deploy job may hold `id-token: write` only in a
  workflow other than its `release.yml`, in the `github-pages` environment and never the mirror's npm
  publishing environment; it uses only the first-party `actions/configure-pages` and
  `actions/deploy-pages` actions and runs no repository code.
- The sync App's authority extends to every mirror. The risk accepted in
  ADR-2026-11-18-npm-release-sign-off-without-deployment-reviewers, that whoever holds the sync key can
  publish without internal review, therefore covers `@morpho-org/viem-dlc` too. When the provenance
  gate of ADR-2026-11-04-independent-npm-provenance-gate is enabled, its two roles stay separate, as
  that record sets them: the internal attest job, which holds no sync token, signs the release commit
  after GitHub verifies it and before the push, and the gate verifies that attestation before it
  approves the publishing environment of every mirror that publishes from a release branch. The
  decision that enables the gate defines how it binds a release published from a tag.

**viem-dlc**

- Its public history enters the internal repository through a merge commit. The original commits keep
  their root-level layout and their signatures, and stay reachable unchanged as the merge's second
  parent; only the merge result puts their files under the package's directory. So a log filtered to
  that directory doesn't show the imported history unless it follows the merge, as `git log <merge>^2`
  does. The pull request that carries it lands as a merge commit, never squashed or rebased.
- morpho-org/viem-dlc stays its public repository, keeps `release.yml` as its release workflow file and
  `release` as its publishing environment, so its npm trusted publisher keeps matching. Releases are
  tagged `v<version>`, and provenance records that tag instead of `main`.
- Its public `main` continues from its existing history; from the first release under this decision it
  gains one commit per release.

**Which rules apply**

- Root `AGENTS.md` §10 CI and release security, signed commits and the public content scan apply to
  every package, viem-dlc included, from the import on.
- So that viem-dlc can move in without first rewriting it, it has a temporary exemption from root
  `AGENTS.md` §1–§9 and follows its own `AGENTS.md` on what they cover, except for these release and
  supply-chain rules, which it keeps: §2 rule 9, a written justification for each new runtime
  dependency; from §6, `@param` tags that name the function's real parameters (`lint:jsdoc-params`);
  from §7, Changesets, public changeset text, the dependent package bump audit, the Cantina audit with
  its public report on every major release, out-of-band patches for critical CVEs, and the
  release-age dependency policy; and from §8, never pushing with `--no-verify`.
- §7's pre-release dogfood on every minor is waived on purpose: a tag release publishes to npm as soon
  as the tag lands, with no prerelease channel.
- The `docs/EXCEPTIONS.md` entry records the exemption's current scope and may only narrow it. The goal
  is one set of rules: as viem-dlc adopts them, the exemption shrinks, and once it is gone, viem-dlc's
  `AGENTS.md` refines the root rules like every other package's.

This decision does not cover importing public contributions, publishing internal history beyond the
import, or enabling the provenance gate. It changes no published API.

## Invariants

- Every published package is claimed by exactly one mirror, no internal path is exported by two
  mirrors, and no public path of a mirror has two sources → ownership test over the tracked files and
  every package's `repository` field.
- A release exports under the rules in its own commit → sync test where the released commit changes
  the manifest.
- Every exported file is byte-identical to its internal source or overlay file → export test comparing
  each exported blob with its source blob.
- A release produces exactly one public commit per mirror, and no public ref moves unless GitHub
  verified that commit with the checked tree and expected parent → publisher tests rejecting an
  unverified commit, another tree and another parent, and counting one commit for a large release.
- A release branch and its tag land together or not at all → publisher test where a concurrent push
  rejects the atomic push and neither ref moves; the sync reads the public refs back after each push.
- Public release branches never rewind, adopt an unrelated history or take an older release → ordering
  tests that accept an ancestor tip and a trailer tip whose `Source-Commit:` the release descends from,
  and reject a trailer tip the release doesn't descend from and any other tip.
- A root mirror's exported tree installs with its own lockfile, frozen → CI install of the exported
  tree.
- Every committed lockfile, nested ones included, passes the release-age policy → the release-age check
  enumerates committed lockfiles, with a test that a nested lockfile is checked.
- Every mirror's exported tree passes the public content scan → the scan runs on each mirror's tree
  before the publishing job.
- Every mirror keeps its required settings → the protections check reads the mirror's environment and
  rulesets before each push and refuses on a gap; bypass lists and App permissions need administrator
  access to read, so they rest on drift monitoring.
- viem-dlc's imported history is never rewritten → the parent of the oldest public `main` commit with a
  `Source-Commit:` trailer is an ancestor of internal `main` (`git merge-base --is-ancestor`).
- viem-dlc keeps `release.yml` and the `release` environment, and publishes only from a tag on a
  synced commit → export test on the package's public workflow; release-security review of its tag
  check.
- A mirror's OIDC token is minted only by its publishing job in `release.yml` and by a Pages deploy
  job in the `github-pages` environment that runs only `actions/configure-pages` and
  `actions/deploy-pages` → a `mirrors.json` test over every workflow in each mirror's export plan,
  using each job's effective permissions.
- SDK-only checks skip only what a recorded exemption covers → test comparing each check's
  exclusions with the recorded exemptions; an exclusion without an exemption, or the reverse, fails.
- Revisit if npm trusted publishing rejects a tag-triggered run for a mirror, or if a mirror has to
  publish anything other than npm packages.

## Rejected alternatives

- **Keep viem-dlc in its own repository and add the internal reviewer there.** It leaves a second
  release pipeline, dependency policy and review setup to maintain outside the internal controls.
- **Publish viem-dlc from morpho-org/sdks.** Its trusted publisher and provenance would name another
  repository, and its public history would stop.
- **Keep the staging-branch publisher for morpho-org/sdks and use the new one only for new mirrors.**
  The same guarantees would live in two code paths, and morpho-org/sdks would keep splitting large
  releases into several commits.
- **A bootstrap commit on public viem-dlc to satisfy the trailer rule.** It needs a hand-made public
  commit whose trailer names an internal commit, pushed outside the sync. Accepting an ancestor of the
  released commit gives the same guarantee with no manual step.

## References

- Builds on ADR-2026-05-12-release-pr-publish-on-push and ADR-2026-11-18-bun-package-management.
- Extends the accepted risk of ADR-2026-11-18-npm-release-sign-off-without-deployment-reviewers to every
  mirror.
- Supersedes the staging branch, multi-part release commits and `sync/*` ruleset of
  ADR-2026-11-04-independent-npm-provenance-gate.
- Adapts morpho-org/bots ADR-2026-09-16-public-mirror-snapshot-publisher and its GitHub-signed snapshot
  addendum.
