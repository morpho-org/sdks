#!/usr/bin/env node

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import type { TarballIdentity } from './read-tarball-identity.ts';

import { isMain, reportCliError, writeStdout } from '../workflow.ts';
import { parseRepository } from './repository.ts';
import { SEMVER_PATTERN } from './verify-tarball-manifest.ts';

/** A package that is published to npm. */
export interface PublicPackage extends TarballIdentity {
  /** Directory relative to the repository root, such as `packages/blue-sdk`. */
  readonly dir: string;
}

/**
 * Returns the npm identity of a parsed `package.json`, or `undefined` when the
 * package is private and never published.
 *
 * @param manifest - Parsed `package.json`.
 * @param location - Where the manifest came from, for error messages, such as
 *   `"packages/a/package.json" at HEAD`.
 * @returns The name and version.
 * @throws If a non-private manifest lacks a string name or version.
 */
export function publicIdentity(manifest: unknown, location: string): TarballIdentity | undefined {
  if (typeof manifest !== 'object' || manifest === null) {
    throw new Error(`${location} must be a JSON object.`);
  }
  if ('private' in manifest && manifest.private === true) return undefined;
  if (
    !('name' in manifest) ||
    typeof manifest.name !== 'string' ||
    !('version' in manifest) ||
    typeof manifest.version !== 'string'
  ) {
    throw new Error(`${location} needs a "name" and a "version".`);
  }
  return { name: manifest.name, version: manifest.version };
}

/**
 * Tells whether a parsed `package.json` names a repository other than
 * morpho-org/sdks. Such a package is published from that repository, so this
 * repository's release versions it but doesn't publish it.
 *
 * @param manifest - Parsed `package.json`.
 * @param location - Where it came from, for error messages.
 * @returns Whether its `repository` names another repository.
 * @throws If `repository` isn't a GitHub repository or its directory isn't a relative path.
 */
export function publishedFromOwnRepository(manifest: unknown, location: string): boolean {
  const repository = parseRepository(manifest, location);
  return repository !== undefined && repository.repo !== 'morpho-org/sdks';
}

/**
 * Lists the packages under `packages/` that this repository's release
 * publishes to npm.
 *
 * @param root - Repository root.
 * @returns The packages, sorted by directory.
 */
export function listPublicPackages(root: string): PublicPackage[] {
  const packages: PublicPackage[] = [];
  for (const name of readdirSync(join(root, 'packages')).sort()) {
    const dir = `packages/${name}`;
    const manifestPath = join(root, dir, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const manifest: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const location = `"${dir}/package.json"`;
    const identity = publicIdentity(manifest, location);
    // Rejected here too, so the npm pack and the pre-sync gates stop before publishing.
    if (identity && existsSync(join(root, dir, 'go.mod'))) throw new Error(publicGoModule(dir));
    if (identity && !publishedFromOwnRepository(manifest, location))
      packages.push({ dir, ...identity });
  }
  return packages;
}

/**
 * Returns the name and version of a parsed `package.json`, private or not.
 *
 * @param manifest - Parsed `package.json`.
 * @param location - Where the manifest came from, for error messages.
 * @returns The name and version.
 * @throws If the manifest lacks a string name or version.
 */
function manifestIdentity(manifest: unknown, location: string): TarballIdentity {
  const identity = publicIdentity(
    typeof manifest === 'object' && manifest !== null ? { ...manifest, private: false } : manifest,
    location,
  );
  if (!identity) throw new Error(`${location} needs a "name" and a "version".`);
  return identity;
}

function publicGoModule(dir: string) {
  return `"${dir}/package.json" must be private: a Go module is never published to npm.`;
}

/** Module path prefix the public repository serves Go modules under. */
const GO_MODULE_PATH_PREFIX = 'github.com/morpho-org/sdks';

/**
 * Directory names under `packages/` a Go module may use: the public `release.yml` checks
 * each release-plan tag against `packages/[a-z0-9-]+/v...`, so any other name would publish
 * npm and then fail the Go tag.
 */
export const GO_MODULE_DIR_PATTERN = /^[a-z0-9-]+$/;

/**
 * Finds the `## <version>` heading of a version in a CHANGELOG, as the GitHub Release notes
 * of a tag are looked up: the version must be followed by whitespace or the line end, so
 * `## 1.0.0-next.0` isn't a heading for `1.0.0`.
 *
 * @param changelog - CHANGELOG.md text.
 * @param version - The exact version.
 * @returns The match, or `null` when no heading names the version.
 * @example findVersionHeading('## 1.0.0\n', '1.0.0')?.index; // 0
 */
export function findVersionHeading(changelog: string, version: string): RegExpExecArray | null {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^##\\s+${escaped}(?:\\s|$).*`, 'm').exec(changelog);
}

/**
 * A Go module released from `packages/<name>`. Its private `package.json` holds
 * the version Changesets maintains; it is tagged, never published to npm.
 */
export interface GoModule extends TarballIdentity {
  /** Directory relative to the repository root, such as `packages/calldata-verifier-go`. */
  readonly dir: string;
}

/**
 * Lists the Go modules under `packages/`: the directories holding both a
 * `go.mod` and a `package.json`.
 *
 * @param root - Repository root.
 * @returns The modules, sorted by directory.
 * @throws If a module's manifest is not private, its version is not a Go
 *   SemVer version or gives a tag name Git rejects, or its `go.mod` path
 *   doesn't match where the public repository serves it
 *   (`github.com/morpho-org/sdks/<dir>`, plus `/vN` from major version 2).
 */
export function listGoModules(root: string): GoModule[] {
  const modules: GoModule[] = [];
  for (const name of readdirSync(join(root, 'packages')).sort()) {
    const dir = `packages/${name}`;
    const manifestPath = join(root, dir, 'package.json');
    const goModPath = join(root, dir, 'go.mod');
    if (!existsSync(manifestPath) || !existsSync(goModPath)) continue;
    if (!GO_MODULE_DIR_PATTERN.test(name)) {
      throw new Error(
        `"${dir}" must match ${GO_MODULE_DIR_PATTERN} (lowercase letters, digits and hyphens) to be a Go module tag the release workflow accepts.`,
      );
    }
    const manifest: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (publicIdentity(manifest, `"${dir}/package.json"`)) throw new Error(publicGoModule(dir));
    const identity = manifestIdentity(manifest, `"${dir}/package.json"`);
    // Canonical SemVer without build metadata, which Go module versions can't carry.
    const major = identity.version.includes('+')
      ? undefined
      : SEMVER_PATTERN.exec(identity.version)?.[1];
    if (major === undefined) {
      throw new Error(
        `"${dir}/package.json" version "${identity.version}" must be canonical x.y.z or x.y.z-<prerelease> (no leading zeros or build metadata) to be a Go module tag.`,
      );
    }
    const tag = `${dir}/v${identity.version}`;
    try {
      // A version Git can't tag would publish npm without its Go tag, so clean-copy.sh runs
      // this through `pack.ts --check-go-modules` before the public sync.
      execFileSync('git', ['check-ref-format', `refs/tags/${tag}`], { stdio: 'ignore' });
    } catch (error) {
      throw new Error(
        `"${dir}/package.json" version "${identity.version}" gives the Go module tag "${tag}", which Git rejects. Pick a prerelease identifier Git accepts in a tag name (for example, not ending in ".lock").`,
        { cause: error },
      );
    }
    const expected = `${GO_MODULE_PATH_PREFIX}/${dir}${Number(major) >= 2 ? `/v${major}` : ''}`;
    const actual = /^module\s+(\S+)\s*$/m.exec(readFileSync(goModPath, 'utf8'))?.[1];
    if (actual !== expected) {
      throw new Error(`"${dir}/go.mod" declares module "${actual}", expected "${expected}".`);
    }
    modules.push({ dir, ...identity });
  }
  return modules;
}

/**
 * Checks every Go module before the public sync, as `clean-copy.sh` runs it through
 * `pack.ts --check-go-modules`: the checks of {@link listGoModules}, and a `## <version>`
 * heading in the module's `CHANGELOG.md` ({@link findVersionHeading}, which
 * `github-release-body.ts` also uses for the Go tag's Release notes, written after npm
 * publishing).
 *
 * @param root - Repository root.
 * @returns The modules.
 * @throws As {@link listGoModules}, or if a module's `CHANGELOG.md` is missing or has no
 *   heading for its current version.
 * @example checkGoModules('.');
 */
export function checkGoModules(root: string): GoModule[] {
  const modules = listGoModules(root);
  for (const { dir, version } of modules) {
    const path = join(root, dir, 'CHANGELOG.md');
    const changelog = existsSync(path) ? readFileSync(path, 'utf8') : '';
    if (findVersionHeading(changelog, version) === null) {
      throw new Error(
        `"${dir}/CHANGELOG.md" has no "## ${version}" heading, which the Go module tag's GitHub Release needs. Add the version's entry before the release.`,
      );
    }
  }
  return modules;
}

/**
 * Picks the Go modules a release channel tags: only prereleases on `next`
 * (`prereleases`), and every module on `main`, where a prerelease version is an
 * error because prereleases are tagged from `next` only.
 *
 * @param modules - Output of {@link listGoModules}.
 * @param prereleases - Whether the channel is `next`.
 * @returns The modules to tag.
 * @throws If `prereleases` is false and a module has a prerelease version.
 * @example selectGoReleaseModules(listGoModules('.'), false);
 */
export function selectGoReleaseModules(
  modules: readonly GoModule[],
  prereleases: boolean,
): GoModule[] {
  if (prereleases) return modules.filter(({ version }) => isPrerelease(version));
  const prerelease = modules.find(({ version }) => isPrerelease(version));
  if (prerelease) {
    throw new Error(
      `${prerelease.dir} is at prerelease version ${prerelease.version}, which only next tags. Release a stable x.y.z version from main.`,
    );
  }
  return [...modules];
}

/**
 * Formats the git tag of a Go module release, as the Go module proxy expects
 * for a module in a repository subdirectory.
 *
 * @param module - The module.
 * @returns `<dir>/v<version>`, such as `packages/calldata-verifier-go/v0.9.0`.
 */
export function goReleaseTag(module: GoModule) {
  return `${module.dir}/v${module.version}`;
}

/**
 * Lists the Go module releases whose tag commit is `HEAD`: the modules this commit
 * releases. A Go tag is only created by the release run of the commit it tags, which is
 * where the TypeScript parity replay ran; a later run never tags an earlier version,
 * because its replay didn't check that version's tree.
 *
 * @param root - Repository root, with full history.
 * @param modules - The modules the channel tags, from {@link selectGoReleaseModules}.
 * @returns Each released module's tag and commit, in `modules` order.
 * @throws If git fails, or as {@link goReleaseCommit}.
 * @example currentGoReleases('.', selectGoReleaseModules(listGoModules('.'), false));
 */
export function currentGoReleases(
  root: string,
  modules: readonly GoModule[],
): { tag: string; commit: string }[] {
  const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  return modules
    .map((module) => ({ tag: goReleaseTag(module), commit: goReleaseCommit(root, module) }))
    .filter(({ commit }) => commit === head);
}

/**
 * Reads the release channel a command-line run checks.
 *
 * @param channel - `latest` (main) or `next`.
 * @returns Whether the channel tags only prereleases, as `selectGoReleaseModules` takes it.
 * @throws If the channel is missing or another value.
 * @example channelPrereleases('next'); // true
 */
export function channelPrereleases(channel: string | undefined): boolean {
  if (channel === 'latest' || channel === 'next') return channel === 'next';
  throw new Error(`--channel must be "latest" or "next", got "${channel ?? ''}".`);
}

/**
 * Tells whether `HEAD` sets the version of a Go module the channel tags, so the release
 * run must replay the TypeScript parity fixtures before tagging it.
 *
 * @param root - Repository root, with full history.
 * @param prereleases - Whether the channel is `next`.
 * @returns Whether {@link currentGoReleases} lists any module.
 * @throws As {@link listGoModules}, {@link selectGoReleaseModules} and {@link currentGoReleases}.
 * @example releasesGoModule('.', false);
 */
export function releasesGoModule(root: string, prereleases: boolean): boolean {
  return (
    currentGoReleases(root, selectGoReleaseModules(listGoModules(root), prereleases)).length > 0
  );
}

/**
 * Lists the Go module tags the channel needs at each module's current version but
 * the remote lacks, whichever commit set that version.
 *
 * @param options - Repository root, channel, and a runner returning the stdout of
 *   `git ls-remote --tags --refs origin` (run in `root` by default).
 * @returns The missing tags, in module order.
 * @throws If the module listing or the remote lookup fails, or a line of its output
 *   isn't `<sha>\trefs/tags/<tag>`, so a failed lookup never reads as "nothing missing".
 * @example missingGoTags({ root: '.', prereleases: false });
 */
export function missingGoTags({
  root,
  prereleases,
  lsRemote = () =>
    execFileSync('git', ['-C', root, 'ls-remote', '--tags', '--refs', 'origin'], {
      encoding: 'utf8',
    }),
}: {
  readonly root: string;
  readonly prereleases: boolean;
  readonly lsRemote?: () => string;
}): string[] {
  const expected = selectGoReleaseModules(listGoModules(root), prereleases).map(goReleaseTag);
  if (expected.length === 0) return [];
  const remote = new Set<string>();
  for (const line of lsRemote().split('\n')) {
    if (!line) continue;
    const ref = /^[0-9a-f]{40,64}\trefs\/tags\/(\S+)$/.exec(line)?.[1];
    if (ref === undefined) throw new Error(`Unexpected git ls-remote line: "${line}".`);
    remote.add(ref);
  }
  return expected.filter((tag) => !remote.has(tag));
}

/** What a GitHub Release lookup found for a tag. */
export type GoReleaseState = 'published' | 'draft' | 'missing';

/**
 * Reads the result of `gh release view <tag> --json isDraft --jq .isDraft`.
 *
 * @param result - The command's exit status and output.
 * @returns `missing` only for gh's "release not found" (a 404).
 * @throws On any other failure or output, so a failed lookup never reads as a Release.
 * @example readGoReleaseView({ status: 0, stdout: 'false\n', stderr: '' }); // 'published'
 */
export function readGoReleaseView(result: {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}): GoReleaseState {
  if (result.status === 0 && ['true', 'false'].includes(result.stdout.trim())) {
    return result.stdout.trim() === 'true' ? 'draft' : 'published';
  }
  if (result.status === 1 && result.stderr.trim() === 'release not found') return 'missing';
  throw new Error(
    `GitHub Release lookup failed (exit ${result.status}): ${(result.stderr || result.stdout).trim()}`,
  );
}

/**
 * Lists what keeps each current Go module release of the channel incomplete: a missing
 * tag, or a tag without a published (non-draft) GitHub Release, which the `release` job
 * creates after pushing the tag. Only tags that exist are looked up on GitHub.
 *
 * @param options - Repository root, channel, the `git ls-remote` runner of
 *   {@link missingGoTags}, and a Release lookup (`gh release view` by default, which reads
 *   `GH_TOKEN` and `GH_REPO`).
 * @returns One annotation message per incomplete release, in module order.
 * @throws As {@link missingGoTags} and {@link readGoReleaseView}: every failed lookup
 *   other than a clean "release not found".
 * @example goReleaseErrors({ root: '.', prereleases: false });
 */
export function goReleaseErrors({
  root,
  prereleases,
  lsRemote,
  releaseView = (tag) => {
    const result = spawnSync(
      'gh',
      ['release', 'view', tag, '--json', 'isDraft', '--jq', '.isDraft'],
      {
        encoding: 'utf8',
      },
    );
    if (result.error) throw result.error;
    return readGoReleaseView(result);
  },
}: {
  readonly root: string;
  readonly prereleases: boolean;
  readonly lsRemote?: () => string;
  readonly releaseView?: (tag: string) => GoReleaseState;
}): string[] {
  const expected = selectGoReleaseModules(listGoModules(root), prereleases).map(goReleaseTag);
  const missing = new Set(missingGoTags({ root, prereleases, lsRemote }));
  return expected.flatMap((tag) => {
    if (missing.has(tag)) return [missingGoTagMessage(tag)];
    const state = releaseView(tag);
    if (state === 'published') return [];
    return [
      state === 'draft'
        ? `Go module tag ${tag} has a draft GitHub Release. Delete the draft (keep the tag) and re-run the failed jobs of the release run of the commit that set this version; its release job creates the Release.`
        : `Go module tag ${tag} has no published GitHub Release. Delete any draft Release for it (keep the tag; a read-only token may not see drafts), then re-run the failed jobs of the release run of the commit that set this version; its release job checks the existing tag and creates the Release.`,
    ];
  });
}

/**
 * Lists every Go module's current tag with the commit `release.yml` expects it on,
 * whichever commit set that version, to audit existing tags. It changes nothing
 * `release.yml` may create: a release run still tags only the modules its own commit
 * releases ({@link currentGoReleases}).
 *
 * @param root - Repository root, with full history.
 * @returns Each module's tag and {@link goReleaseCommit}, in module order.
 * @throws As {@link listGoModules} and {@link goReleaseCommit}.
 * @example goTagTargets('.');
 */
export function goTagTargets(root: string): { tag: string; commit: string }[] {
  return listGoModules(root).map((module) => ({
    tag: goReleaseTag(module),
    commit: goReleaseCommit(root, module),
  }));
}

/**
 * Tells a SemVer prerelease (`1.2.0-next.0`) from a stable `x.y.z` version.
 *
 * @param version - Package version.
 * @returns Whether the version is `x.y.z-<prerelease>`, without build metadata.
 */
export function isPrerelease(version: string): boolean {
  return /^\d+\.\d+\.\d+-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*$/.test(version);
}

/**
 * Formats the git tag of a package release.
 *
 * @param pkg - The package.
 * @returns `<name>-v<version>`.
 */
export function releaseTag(pkg: TarballIdentity) {
  return `${pkg.name}-v${pkg.version}`;
}

/**
 * Finds the commit that first set a package to its current name and version on
 * the mainline, so a tag created by a later run still marks where the version
 * was set. A package renamed at an unchanged version is tagged on the rename,
 * not on an earlier commit whose manifest still holds the old name. It follows
 * a package moved between `packages/<dir>` directories at an unchanged name and
 * version back to where that version was set. On a normal run that is also the
 * commit npm provenance records; if an earlier run failed before publishing,
 * provenance records the later commit that published it instead. Only
 * first-parent history counts: a version set on a side branch is released by
 * the commit that merged it into the mainline.
 *
 * @param root - Repository root, with full history.
 * @param pkg - The package, at its current name and version.
 * @returns The commit SHA.
 * @throws If no mainline commit sets that name and version, or git fails or a
 *   historical manifest is malformed, or multiple historical directories hold
 *   the package's identity.
 */
export function releaseCommit(root: string, pkg: PublicPackage): string {
  return findReleaseCommit({ root, pkg, identityOf: publicIdentity, followMoves: true });
}

/**
 * Finds the commit that first set a Go module to its current version on the
 * mainline, like {@link releaseCommit}, or the later commit that added its
 * `go.mod` when the version predates it. A module's path is its directory, so a
 * module moved between directories is a new module and its history isn't
 * followed.
 *
 * @param root - Repository root, with full history.
 * @param module - The module, at its current version.
 * @returns The commit SHA.
 * @throws If no mainline commit sets that version, or git fails or a
 *   historical manifest is malformed.
 */
export function goReleaseCommit(root: string, module: GoModule): string {
  const commit = findReleaseCommit({
    root,
    pkg: module,
    identityOf: manifestIdentity,
    followMoves: false,
  });
  const goMod = `${module.dir}/go.mod`;
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  if (git('ls-tree', '--name-only', commit, '--', goMod)) return commit;
  // The version was set before the package became a Go module: the release is
  // the mainline commit that added `go.mod`, the first one the proxy can serve.
  const added = git(
    'log',
    '--first-parent',
    '--diff-filter=A',
    '--format=%H',
    '-1',
    'HEAD',
    '--',
    goMod,
  );
  if (!added) throw new Error(`No commit adds ${goMod}.`);
  return added;
}

function findReleaseCommit({
  root,
  pkg,
  identityOf,
  followMoves,
}: {
  readonly root: string;
  readonly pkg: PublicPackage;
  readonly identityOf: (manifest: unknown, location: string) => TarballIdentity | undefined;
  readonly followMoves: boolean;
}): string {
  let path = `${pkg.dir}/package.json`;
  let tip = 'HEAD';
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const identityAt = (commit: string, manifestPath: string): TarballIdentity | undefined | null => {
    if (!git('ls-tree', '--full-tree', '--name-only', commit, '--', manifestPath).trim())
      return null;
    const manifest: unknown = JSON.parse(git('show', `${commit}:${manifestPath}`));
    return identityOf(manifest, `"${manifestPath}" at ${commit}`);
  };
  const isCurrent = (identity: TarballIdentity | undefined | null) =>
    identity?.name === pkg.name && identity?.version === pkg.version;
  for (;;) {
    const history = git('log', '--first-parent', '--format=%H %P', tip, '--', `:(top)${path}`)
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' '));
    let moved = false;
    for (const [commit, parent] of history) {
      if (!commit || !isCurrent(identityAt(commit, path))) continue;
      if (!parent) return commit;
      const parentIdentity = identityAt(parent, path);
      if (isCurrent(parentIdentity)) continue;
      if (!followMoves || parentIdentity !== null) return commit;

      const matches = git(
        'diff',
        '--name-only',
        '--no-renames',
        '--diff-filter=D',
        parent,
        commit,
        '--',
        ':(top)packages/*/package.json',
      )
        .split('\n')
        .filter(Boolean)
        .filter((candidatePath) => /^packages\/[^/]+\/package\.json$/.test(candidatePath))
        .filter((candidatePath) => {
          const contents = git('show', `${parent}:${candidatePath}`);
          try {
            const manifest: unknown = JSON.parse(contents);
            return isCurrent(publicIdentity(manifest, `"${candidatePath}" at ${parent}`));
          } catch {
            return false;
          }
        });
      if (matches.length === 0) return commit;
      if (matches.length > 1) {
        const dirs = matches
          .map((candidatePath) => candidatePath.slice(0, -'/package.json'.length))
          .join(', ');
        throw new Error(
          `${pkg.name} ${pkg.version} moved at ${commit} from more than one directory holding that name and version (${dirs}). History can't be changed and every run recomputes this, so bump the package's version to give it a release commit after ${commit}.`,
        );
      }
      path = matches[0]!;
      tip = parent;
      moved = true;
      break;
    }
    if (!moved) break;
  }
  throw new Error(`No commit sets ${pkg.name} to ${pkg.version}.`);
}

/**
 * Formats the file name `bun pm pack` gives a package's tarball.
 *
 * @param pkg - The package.
 * @returns `<scope>-<name>-<version>.tgz`, without the `@`.
 */
export function tarballName(pkg: Pick<PublicPackage, 'name' | 'version'>) {
  return `${pkg.name.replace(/^@/, '').replace('/', '-')}-${pkg.version}.tgz`;
}

/**
 * Applies pnpm 11's publishConfig whitelist and repository normalization.
 *
 * @param pkg - The source package manifest.
 * @returns The normalized publish manifest.
 * @example publishManifest({ name: "@morpho-org/example" });
 */
export function publishManifest(pkg: Readonly<Record<string, unknown>>) {
  const manifest = { ...pkg };
  if (pkg.publishConfig) {
    const config = { ...(pkg.publishConfig as Record<string, unknown>) };
    for (const key of [
      'name',
      'bin',
      'engines',
      'type',
      'imports',
      'main',
      'module',
      'typings',
      'types',
      'exports',
      'browser',
      'esnext',
      'es2015',
      'unpkg',
      'umd:main',
      'os',
      'cpu',
      'libc',
      'typesVersions',
    ]) {
      if (!(key in config)) continue;
      manifest[key] = config[key];
      delete config[key];
    }
    if (Object.keys(config).length) manifest.publishConfig = config;
    else delete manifest.publishConfig;
  }
  if (typeof manifest.repository === 'string')
    manifest.repository = { type: 'git', url: manifest.repository };
  return manifest;
}

/**
 * Packs a package with pnpm-compatible metadata, restoring temporary files.
 *
 * @param options - Package paths and an optional pack runner.
 * @returns Nothing; writes the tarball to the output directory.
 * @example packPackage({ dir: "packages/morpho-ts", out: "tarballs" });
 */
export function packPackage({
  root = '.',
  dir,
  out,
  run = (cwd, destination) => {
    execFileSync('bun', ['pm', 'pack', '--destination', destination], {
      cwd,
      stdio: ['ignore', 'inherit', 'inherit'],
    });
  },
}: {
  readonly root?: string;
  readonly dir: string;
  readonly out: string;
  readonly run?: (cwd: string, destination: string) => void;
}): void {
  const directory = join(root, dir);
  const path = join(directory, 'package.json');
  const original = readFileSync(path);
  const license = join(directory, 'LICENSE');
  const inheritLicense =
    !readdirSync(directory, { withFileTypes: true }).some(
      (entry) => (entry.isFile() || entry.isSymbolicLink()) && /^LICEN[CS]E/i.test(entry.name),
    ) && existsSync(join(root, 'LICENSE'));
  let copiedLicense = false;
  try {
    // bun pm pack does not apply the publishConfig overrides pnpm pack applied.
    writeFileSync(
      path,
      `${JSON.stringify(publishManifest(JSON.parse(original.toString())), null, 2)}\n`,
    );
    if (inheritLicense) {
      copyFileSync(join(root, 'LICENSE'), license);
      copiedLicense = true;
    }
    run(directory, resolve(out));
  } finally {
    try {
      writeFileSync(path, original);
    } finally {
      if (copiedLicense) unlinkSync(license);
    }
  }
}

/**
 * Explains a missing Go module tag and how to recover.
 *
 * @param tag - The missing tag.
 * @returns The annotation text.
 * @example missingGoTagMessage('packages/calldata-verifier-go/v0.10.0');
 */
export function missingGoTagMessage(tag: string): string {
  return `Go module tag ${tag} is missing. If the run of the commit that set this version failed transiently, re-run its failed jobs; if its TypeScript parity replay failed, fix the drift and release a new Go version.`;
}

/**
 * `pack.ts --out <dir>` packs every public package into `<dir>` and writes
 * `<dir>/SHA256SUMS`; `pack.ts --tags [--prereleases] [--go-tags]` prints, tab-separated,
 * the release tag of every public package at its current version (only prerelease
 * versions with `--prereleases`) and the commit that set that version. Go module
 * tags are printed only with `--go-tags`, which the release workflow passes only
 * when the TypeScript parity replay passed on `HEAD`, and only for a module that
 * `HEAD` releases ({@link currentGoReleases}). `pack.ts --go-release --channel <c>`
 * prints `release=true` when `HEAD` sets a Go module version the channel tags and
 * `release=false` otherwise, as a GitHub Actions output. `pack.ts --missing-go-tags
 * --channel <c>` prints an `::error::` for every Go module the channel tags whose tag at
 * its current version the remote lacks or has no published GitHub Release
 * ({@link goReleaseErrors}), and exits non-zero if any is incomplete.
 * `pack.ts --go-tag-targets` prints, tab-separated, every Go module's current tag and
 * the commit it must point to ({@link goTagTargets}). `pack.ts --check-go-modules` runs
 * {@link checkGoModules}.
 *
 * @param argv - Command-line arguments.
 */
function main(argv: readonly string[] = process.argv.slice(2)): void {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      out: { type: 'string' },
      tags: { type: 'boolean' },
      prereleases: { type: 'boolean' },
      'go-tags': { type: 'boolean' },
      channel: { type: 'string' },
      'go-release': { type: 'boolean' },
      'missing-go-tags': { type: 'boolean' },
      'go-tag-targets': { type: 'boolean' },
      'check-go-modules': { type: 'boolean' },
    },
  });
  if (values['check-go-modules']) {
    const modules = checkGoModules('.');
    writeStdout(`Checked ${modules.length} Go module(s).\n`);
  } else if (values.tags) {
    for (const pkg of listPublicPackages('.')) {
      if (values.prereleases && !isPrerelease(pkg.version)) continue;
      writeStdout(`${releaseTag(pkg)}\t${releaseCommit('.', pkg)}\n`);
    }
    // Selected even without --go-tags, so a prerelease on main still fails the step.
    const modules = selectGoReleaseModules(listGoModules('.'), values.prereleases === true);
    if (values['go-tags']) {
      for (const { tag, commit } of currentGoReleases('.', modules)) {
        writeStdout(`${tag}\t${commit}\n`);
      }
    }
  } else if (values['go-release']) {
    const release = releasesGoModule('.', channelPrereleases(values.channel));
    writeStdout(`release=${release}\n`);
  } else if (values['missing-go-tags']) {
    const errors = goReleaseErrors({ root: '.', prereleases: channelPrereleases(values.channel) });
    for (const message of errors) writeStdout(`::error::${message}\n`);
    if (errors.length > 0) process.exitCode = 1;
  } else if (values['go-tag-targets']) {
    for (const { tag, commit } of goTagTargets('.')) writeStdout(`${tag}\t${commit}\n`);
  } else if (values.out) {
    const out = values.out;
    // No package defines a prepack or prepare hook, so `bun pm pack` ships the built
    // `lib/` and replaces `workspace:` ranges with real versions.
    mkdirSync(out, { recursive: true });
    for (const { dir } of listPublicPackages('.')) {
      packPackage({ dir, out });
    }
    const sums = readdirSync(out)
      .filter((name) => name.endsWith('.tgz'))
      .sort()
      .map((name) => {
        const hash = createHash('sha256')
          .update(readFileSync(join(out, name)))
          .digest('hex');
        return `${hash}  ./${name}\n`;
      });
    writeFileSync(join(out, 'SHA256SUMS'), sums.join(''));
  } else {
    throw new Error(
      'Usage: node scripts/publish/pack.ts --out <dir> | --tags [--prereleases] [--go-tags] | --go-release --channel <latest|next> | --missing-go-tags --channel <latest|next> | --go-tag-targets | --check-go-modules',
    );
  }
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (error) {
    reportCliError(error);
  }
}
