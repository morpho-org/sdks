import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';

import {
  channelPrereleases,
  checkGoModules,
  currentGoReleases,
  findVersionHeading,
  goReleaseCommit,
  goReleaseErrors,
  goReleaseTag,
  goTagTargets,
  isPrerelease,
  listGoModules,
  listPublicPackages,
  missingGoTagMessage,
  missingGoTags,
  packPackage,
  publicIdentity,
  publishedFromOwnRepository,
  publishManifest,
  readGoReleaseView,
  releaseCommit,
  releasesGoModule,
  releaseTag,
  selectGoReleaseModules,
  tarballName,
} from './pack.ts';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function repoWith(manifests: Record<string, object>): string {
  const root = mkdtempSync(join(tmpdir(), 'pack-test-'));
  dirs.push(root);
  mkdirSync(join(root, 'packages/empty'), { recursive: true });
  for (const [dir, manifest] of Object.entries(manifests)) {
    mkdirSync(join(root, 'packages', dir), { recursive: true });
    writeFileSync(join(root, 'packages', dir, 'package.json'), JSON.stringify(manifest));
  }
  return root;
}

describe('publicIdentity', () => {
  test('returns the name and version of a public package', () => {
    expect(publicIdentity({ name: '@x/a', version: '1.0.0' }, 'm')).toEqual({
      name: '@x/a',
      version: '1.0.0',
    });
  });

  test('skips private packages', () => {
    expect(publicIdentity({ name: '@x/a', private: true }, 'm')).toBeUndefined();
  });

  test('returns a package marked private: false', () => {
    expect(publicIdentity({ name: '@x/a', version: '1.0.0', private: false }, 'm')).toEqual({
      name: '@x/a',
      version: '1.0.0',
    });
  });

  test.each([
    { name: 'no version', manifest: { name: '@x/a' } },
    { name: 'a non-string name', manifest: { name: 1, version: '1.0.0' } },
    { name: 'a non-object', manifest: 'x' },
  ])('rejects $name', ({ manifest }) => {
    expect(() => publicIdentity(manifest, '"x/package.json" at HEAD')).toThrow(
      '"x/package.json" at HEAD',
    );
  });
});

describe('listPublicPackages', () => {
  test('lists public packages by directory and skips the rest', () => {
    const root = repoWith({
      b: { name: '@x/b', version: '2.0.0' },
      a: { name: '@x/a', version: '1.0.0' },
      p: { name: '@x/p', version: '1.0.0', private: true },
    });
    expect(listPublicPackages(root)).toEqual([
      { dir: 'packages/a', name: '@x/a', version: '1.0.0' },
      { dir: 'packages/b', name: '@x/b', version: '2.0.0' },
    ]);
  });

  test('behavior: skips packages published from their own repository', () => {
    const root = repoWith({
      a: {
        name: '@x/a',
        version: '1.0.0',
        repository: 'github:morpho-org/sdks',
      },
      o: {
        name: '@x/o',
        version: '1.0.0',
        repository: { url: 'git+https://github.com/morpho-org/o.git' },
      },
    });
    expect(listPublicPackages(root)).toEqual([
      { dir: 'packages/a', name: '@x/a', version: '1.0.0' },
    ]);
  });
});

describe('publishedFromOwnRepository', () => {
  test.each([
    'git+https://github.com/morpho-org/sdks.git',
    'https://github.com/morpho-org/sdks',
    'github:morpho-org/sdks',
    'morpho-org/sdks',
  ])('default: %s is morpho-org/sdks', (url) => {
    expect(publishedFromOwnRepository({ repository: { url } }, 'a')).toBe(false);
    expect(publishedFromOwnRepository({ repository: url }, 'a')).toBe(false);
  });

  test.each([
    'git+https://github.com/morpho-org/viem-dlc.git',
    'github:morpho-org/sdks-v2',
    'https://github.com/someone/sdks',
  ])('behavior: %s is another repository', (url) => {
    expect(publishedFromOwnRepository({ repository: { url } }, 'a')).toBe(true);
  });

  test.each([{}, null])('behavior: %j names no repository', (manifest) => {
    expect(publishedFromOwnRepository(manifest, 'a')).toBe(false);
  });

  test.each([
    { repository: 'https://gitlab.com/morpho-org/sdks' },
    { repository: {} },
    { repository: null },
  ])("error: %j isn't a GitHub repository", (manifest) => {
    expect(() => publishedFromOwnRepository(manifest, '"packages/a/package.json"')).toThrow(
      '"packages/a/package.json" has repository',
    );
  });
});

describe('tarballName', () => {
  test('matches bun pm pack for scoped and unscoped names', () => {
    expect(tarballName({ name: '@morpho-org/a', version: '1.0.0' })).toBe('morpho-org-a-1.0.0.tgz');
    expect(tarballName({ name: 'b', version: '2.0.0' })).toBe('b-2.0.0.tgz');
  });
});

describe('publishManifest', () => {
  test.each(listPublicPackages(new URL('../../', import.meta.url).pathname))(
    "applies $name's real publishConfig without changing its input",
    ({ dir }) => {
      const pkg = JSON.parse(
        readFileSync(new URL(`../../${dir}/package.json`, import.meta.url), 'utf8'),
      );
      const before = JSON.stringify(pkg);
      const result = publishManifest(pkg);
      for (const [key, value] of Object.entries(pkg.publishConfig)) {
        if (key === 'access' || key === 'registry') {
          expect(result.publishConfig).toHaveProperty(key, value);
        } else {
          expect(result[key]).toEqual(value);
          expect(result.publishConfig ?? {}).not.toHaveProperty(key);
        }
      }
      expect(JSON.stringify(pkg)).toBe(before);
    },
  );

  test.each([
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
  ])("replaces %s using pnpm 11's whitelist", (key) => {
    const config = Object.freeze({ [key]: { published: true } });
    const pkg = Object.freeze({ [key]: 'development', publishConfig: config });
    expect(publishManifest(pkg)).toEqual({ [key]: { published: true } });
  });

  test('preserves npm settings and other non-whitelisted publishConfig keys', () => {
    const settings = {
      access: 'public',
      registry: 'https://registry.npmjs.org/',
      tag: 'next',
      provenance: true,
      directory: 'dist',
      linkDirectory: false,
      executableFiles: ['cli.js'],
      custom: 'unchanged',
    };
    expect(publishManifest({ publishConfig: { main: 'lib/index.js', ...settings } })).toEqual({
      main: 'lib/index.js',
      publishConfig: settings,
    });
  });

  test.each([{}, { publishConfig: {} }])('handles empty metadata %j', (pkg) => {
    expect(publishManifest(pkg)).toEqual({});
  });

  test('normalizes repository strings without changing repository objects', () => {
    expect(publishManifest({ repository: 'github:morpho-org/sdks' })).toEqual({
      repository: { type: 'git', url: 'github:morpho-org/sdks' },
    });
    const repository = { type: 'git', url: 'url', directory: 'packages/a' };
    expect(publishManifest({ repository })).toEqual({ repository });
  });
});

describe('packPackage', () => {
  test.each([false, true])(
    'restores metadata and inherited license after packing (failure=%s)',
    (fail) => {
      const root = repoWith({
        a: {
          name: 'a',
          version: '1.0.0',
          main: 'src/index.ts',
          publishConfig: { main: 'lib/index.js' },
        },
      });
      const path = join(root, 'packages/a/package.json');
      const original = readFileSync(path);
      const license = join(root, 'packages/a/LICENSE');
      writeFileSync(join(root, 'LICENSE'), 'root license');
      const run = () =>
        packPackage({
          root,
          dir: 'packages/a',
          out: root,
          run: (cwd, destination) => {
            expect(cwd).toBe(join(root, 'packages/a'));
            expect(destination).toBe(root);
            expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
              name: 'a',
              version: '1.0.0',
              main: 'lib/index.js',
            });
            expect(readFileSync(license, 'utf8')).toBe('root license');
            if (fail) throw new Error('packer failed');
          },
        });
      if (fail) expect(run).toThrow('packer failed');
      else run();
      expect(readFileSync(path)).toEqual(original);
      expect(existsSync(license)).toBe(false);
    },
  );

  test.each(['LICENSE', 'LICENCE.txt', 'license.md', 'LICENSE-MIT'])(
    'does not overwrite an existing %s',
    (name) => {
      const root = repoWith({ a: { name: 'a', version: '1.0.0' } });
      writeFileSync(join(root, 'LICENSE'), 'root license');
      const license = join(root, 'packages/a', name);
      writeFileSync(license, 'package license');
      packPackage({
        root,
        dir: 'packages/a',
        out: root,
        run: () => {
          expect(readFileSync(license, 'utf8')).toBe('package license');
          if (name !== 'LICENSE') expect(existsSync(join(root, 'packages/a/LICENSE'))).toBe(false);
        },
      });
      expect(readFileSync(license, 'utf8')).toBe('package license');
    },
  );

  test('preserves a symlinked package license', () => {
    const root = repoWith({ a: { name: 'a', version: '1.0.0' } });
    writeFileSync(join(root, 'LICENSE'), 'root license');
    symlinkSync('../../LICENSE', join(root, 'packages/a/LICENSE'));
    packPackage({ root, dir: 'packages/a', out: root, run: () => {} });
    expect(readFileSync(join(root, 'LICENSE'), 'utf8')).toBe('root license');
    expect(existsSync(join(root, 'packages/a/LICENSE'))).toBe(true);
  });

  test('packs without a root license when none is available', () => {
    const root = repoWith({ a: { name: 'a', version: '1.0.0' } });
    packPackage({
      root,
      dir: 'packages/a',
      out: root,
      run: () => {
        expect(existsSync(join(root, 'packages/a/LICENSE'))).toBe(false);
      },
    });
  });

  test('leaves malformed package metadata untouched', () => {
    const root = repoWith({ a: {} });
    const path = join(root, 'packages/a/package.json');
    writeFileSync(path, '{');
    expect(() =>
      packPackage({
        root,
        dir: 'packages/a',
        out: root,
        run: () => {
          throw new Error('must not run');
        },
      }),
    ).toThrow(SyntaxError);
    expect(readFileSync(path, 'utf8')).toBe('{');
  });
});

describe('goReleaseTag', () => {
  test('prefixes the version with the module directory', () => {
    expect(goReleaseTag({ dir: 'packages/a-go', name: '@x/a-go', version: '0.9.0' })).toBe(
      'packages/a-go/v0.9.0',
    );
  });
});

describe('releaseTag', () => {
  test('joins the name and version with -v', () => {
    expect(releaseTag({ name: '@x/a', version: '1.2.3' })).toBe('@x/a-v1.2.3');
  });
});

describe('releaseCommit', () => {
  test('returns the commit that set the current version, not a later one', () => {
    const { root, commit } = historyRepo();
    commit('1.0.0');
    const release = commit('1.1.0');
    commit('1.1.0', { extra: 'edited later' });

    expect(releaseCommit(root, pkgAt('1.1.0'))).toBe(release);
    expect(() => releaseCommit(root, pkgAt('9.0.0'))).toThrow('No commit sets a to 9.0.0.');
  });

  test('returns the root commit when it sets the version', () => {
    const { root, commit } = historyRepo();
    const first = commit('1.0.0');
    expect(releaseCommit(root, pkgAt('1.0.0'))).toBe(first);
  });

  test('returns the commit that added the package after the root commit', () => {
    const { root, git, commit } = historyRepo();
    git(...COMMITTER, 'commit', '-q', '--allow-empty', '-m', 'root');
    const added = commit('1.0.0');
    expect(releaseCommit(root, pkgAt('1.0.0'))).toBe(added);
  });

  test('returns the merge commit for a version set on a side branch', () => {
    const { root, git, commit } = historyRepo();
    commit('1.0.0');
    git('checkout', '-qb', 'side');
    commit('1.1.0');
    git('checkout', '-q', 'main');
    git(...COMMITTER, 'commit', '-q', '--allow-empty', '-m', 'unrelated');
    git(...COMMITTER, 'merge', '-q', '--no-ff', '-m', 'merge', 'side');
    expect(releaseCommit(root, pkgAt('1.1.0'))).toBe(git('rev-parse', 'HEAD'));
  });

  test('returns the commit that renamed the package at an unchanged version', () => {
    const { root, commit } = historyRepo();
    commit('1.0.0');
    const renamed = commit('1.0.0', { name: 'b' });
    commit('1.0.0', { extra: 'edited later', name: 'b' });
    expect(releaseCommit(root, { dir: 'packages/a', name: 'b', version: '1.0.0' })).toBe(renamed);
  });

  test('follows a package moved to another directory at an unchanged version', () => {
    const { root, git, commit } = historyRepo();
    const introduced = commit('1.0.0');
    commit('1.0.0', { extra: 'edited later' });
    git('mv', 'packages/a', 'packages/b');
    commit('1.0.0', { dir: 'b', extra: 'edited later' });

    expect(
      releaseCommit(root, {
        dir: 'packages/b',
        name: 'a',
        version: '1.0.0',
      }),
    ).toBe(introduced);
  });

  test('follows a moved package from a nested directory of the repository', () => {
    const { root, git, commit } = historyRepo();
    const introduced = commit('1.0.0');
    git('mv', 'packages/a', 'packages/b');
    commit('1.0.0', { dir: 'b', extra: 'moved' });

    expect(
      releaseCommit(join(root, 'packages/b'), {
        dir: 'packages/b',
        name: 'a',
        version: '1.0.0',
      }),
    ).toBe(introduced);
  });

  test('ignores a matching nested manifest deleted alongside the move', () => {
    const { root, git, commit } = historyRepo();
    const introduced = commit('1.0.0');
    commit('1.0.0', { dir: 'z/fixture' });
    git('mv', 'packages/a', 'packages/b');
    git('rm', 'packages/z/fixture/package.json');
    commit('1.0.0', { dir: 'b', extra: 'moved' });

    expect(
      releaseCommit(root, {
        dir: 'packages/b',
        name: 'a',
        version: '1.0.0',
      }),
    ).toBe(introduced);
  });

  test('returns the move commit when it also bumps the version', () => {
    const { root, git, commit } = historyRepo();
    commit('1.0.0');
    commit('1.0.0', { extra: 'edited later' });
    git('mv', 'packages/a', 'packages/b');
    const moved = commit('1.1.0', { dir: 'b' });

    expect(
      releaseCommit(root, {
        dir: 'packages/b',
        name: 'a',
        version: '1.1.0',
      }),
    ).toBe(moved);
  });

  test('follows two directory moves back to the original version commit', () => {
    const { root, git, commit } = historyRepo();
    const introduced = commit('1.0.0');
    git('mv', 'packages/a', 'packages/b');
    commit('1.0.0', { dir: 'b', extra: 'first move' });
    git('mv', 'packages/b', 'packages/c');
    commit('1.0.0', { dir: 'c', extra: 'second move' });

    expect(
      releaseCommit(root, {
        dir: 'packages/c',
        name: 'a',
        version: '1.0.0',
      }),
    ).toBe(introduced);
  });

  test('propagates a git read failure for the deleted manifest', () => {
    const { root, git, commit } = historyRepo();
    const introduced = commit('1.0.0');
    git('mv', 'packages/a', 'packages/b');
    commit('1.0.0', { dir: 'b', extra: 'moved' });
    const blob = git('rev-parse', `${introduced}:packages/a/package.json`);
    rmSync(join(root, '.git/objects', blob.slice(0, 2), blob.slice(2)));

    expect(() =>
      releaseCommit(root, {
        dir: 'packages/b',
        name: 'a',
        version: '1.0.0',
      }),
    ).toThrow('Command failed: git');
  });

  test("fails when two directories hold the moved package's identity", () => {
    const { root, git, commit } = historyRepo();
    commit('1.0.0');
    mkdirSync(join(root, 'packages/c'), { recursive: true });
    writeFileSync(
      join(root, 'packages/c/package.json'),
      JSON.stringify({ name: 'a', version: '1.0.0' }),
    );
    git('add', '-A');
    git(...COMMITTER, 'commit', '-qm', 'duplicate package');

    git('mv', 'packages/a', 'packages/b');
    git('rm', '-r', 'packages/c');
    git(...COMMITTER, 'commit', '-qm', 'move package');

    expect(() =>
      releaseCommit(root, {
        dir: 'packages/b',
        name: 'a',
        version: '1.0.0',
      }),
    ).toThrow('packages/a, packages/c');
  });

  test('ignores a malformed unrelated manifest when the package is created', () => {
    const { root, git, commit } = historyRepo();
    mkdirSync(join(root, 'packages/z'), { recursive: true });
    writeFileSync(join(root, 'packages/z/package.json'), '{');
    git('add', '-A');
    git(...COMMITTER, 'commit', '-qm', 'add malformed manifest');
    const added = commit('1.0.0');

    expect(releaseCommit(root, pkgAt('1.0.0'))).toBe(added);
  });

  test.each(['{', JSON.stringify({ name: 'z' })])(
    'ignores a malformed manifest deleted alongside the move: %s',
    (manifest) => {
      const { root, git, commit } = historyRepo();
      const introduced = commit('1.0.0');
      mkdirSync(join(root, 'packages/z'), { recursive: true });
      writeFileSync(join(root, 'packages/z/package.json'), manifest);
      git('add', '-A');
      git(...COMMITTER, 'commit', '-qm', 'add malformed manifest');
      git('mv', 'packages/a', 'packages/b');
      git('rm', '-r', 'packages/z');
      git(...COMMITTER, 'commit', '-qm', 'move package');

      expect(
        releaseCommit(root, {
          dir: 'packages/b',
          name: 'a',
          version: '1.0.0',
        }),
      ).toBe(introduced);
    },
  );

  test('fails on a malformed manifest in history', () => {
    const { root, commit } = historyRepo();
    commit('not json');
    expect(() => releaseCommit(root, pkgAt('1.0.0'))).toThrow(SyntaxError);
  });
});

function goRepoWith(modules: Record<string, { manifest: object; goMod: string }>): string {
  const root = repoWith(
    Object.fromEntries(Object.entries(modules).map(([dir, { manifest }]) => [dir, manifest])),
  );
  for (const [dir, { goMod }] of Object.entries(modules)) {
    writeFileSync(join(root, 'packages', dir, 'go.mod'), goMod);
  }
  return root;
}

const goModule = (
  dir: string,
  version: string,
  modulePath = `github.com/morpho-org/sdks/packages/${dir}`,
) => ({
  manifest: { name: `@x/${dir}`, version, private: true },
  goMod: `module ${modulePath}\n\ngo 1.25.1\n`,
});

describe('findVersionHeading', () => {
  test('default: finds the heading of the exact version', () => {
    expect(findVersionHeading('# a\n\n## 1.0.0\n', '1.0.0')?.index).toBe(5);
  });

  test.each([
    ['a prerelease of the version', '## 1.0.0-next.0\n'],
    ['a version the dots would match as wildcards', '## 1x0x0\n'],
    ['a level-3 heading', '### 1.0.0\n'],
  ])('behavior: ignores %s', (_, changelog) => {
    expect(findVersionHeading(changelog, '1.0.0')).toBeNull();
  });
});

describe('checkGoModules', () => {
  const withChangelog = (changelog?: string) => {
    const root = goRepoWith({ 'a-go': goModule('a-go', '0.10.0') });
    if (changelog !== undefined) {
      writeFileSync(join(root, 'packages/a-go/CHANGELOG.md'), changelog);
    }
    return root;
  };

  test('default: passes when the CHANGELOG has a heading for the current version', () => {
    const root = withChangelog('# a-go\n\n## 0.10.0\n\n- Change.\n\n## 0.9.0\n');
    expect(checkGoModules(root).map(goReleaseTag)).toEqual(['packages/a-go/v0.10.0']);
  });

  test('behavior: the shipped calldata-verifier-go module passes', () => {
    expect(checkGoModules(new URL('../../', import.meta.url).pathname)).toHaveLength(1);
  });

  test.each([
    ['only an older version', '# a-go\n\n## 0.9.0\n'],
    ['a longer version that starts the same', '# a-go\n\n## 0.10.0-next.0\n'],
    ['no CHANGELOG.md', undefined],
  ])('error: a CHANGELOG with %s', (_, changelog) => {
    expect(() => checkGoModules(withChangelog(changelog))).toThrow(
      '"packages/a-go/CHANGELOG.md" has no "## 0.10.0" heading',
    );
  });

  test('error: fails as listGoModules does before reading the CHANGELOG', () => {
    const root = goRepoWith({ 'a-go': goModule('a-go', '0.10.0-rc.lock') });
    expect(() => checkGoModules(root)).toThrow('which Git rejects');
  });
});

describe('listGoModules', () => {
  test('default', () => {
    const root = goRepoWith({ 'a-go': goModule('a-go', '0.9.0') });
    mkdirSync(join(root, 'packages', 'b'));
    writeFileSync(join(root, 'packages', 'b', 'package.json'), '{"name":"b","version":"1.0.0"}');
    expect(listGoModules(root)).toEqual([
      { dir: 'packages/a-go', name: '@x/a-go', version: '0.9.0' },
    ]);
    expect(listPublicPackages(root)).toEqual([{ dir: 'packages/b', name: 'b', version: '1.0.0' }]);
  });

  test('behavior: lists the shipped calldata-verifier-go module', () => {
    expect(listGoModules(new URL('../../', import.meta.url).pathname)).toEqual([
      expect.objectContaining({
        dir: 'packages/calldata-verifier-go',
        name: '@morpho-org/calldata-verifier-go',
      }),
    ]);
  });

  test('behavior: accepts prereleases and a /vN path from major version 2', () => {
    const root = goRepoWith({
      'a-go': goModule('a-go', '1.0.0-next.0'),
      'b-go': goModule('b-go', '2.1.0', 'github.com/morpho-org/sdks/packages/b-go/v2'),
    });
    expect(listGoModules(root).map(goReleaseTag)).toEqual([
      'packages/a-go/v1.0.0-next.0',
      'packages/b-go/v2.1.0',
    ]);
  });

  test('error: a module path the public repository does not serve', () => {
    const root = goRepoWith({
      'a-go': goModule('a-go', '0.9.0', 'github.com/example/a-go'),
    });
    expect(() => listGoModules(root)).toThrow(
      '"packages/a-go/go.mod" declares module "github.com/example/a-go", expected "github.com/morpho-org/sdks/packages/a-go".',
    );
  });

  test('error: a major version 2 module without its /v2 suffix', () => {
    const root = goRepoWith({ 'a-go': goModule('a-go', '2.0.0') });
    expect(() => listGoModules(root)).toThrow(
      'expected "github.com/morpho-org/sdks/packages/a-go/v2"',
    );
  });

  test('error: a public manifest', () => {
    const root = goRepoWith({
      'a-go': { ...goModule('a-go', '0.9.0'), manifest: { name: '@x/a-go', version: '0.9.0' } },
    });
    expect(() => listGoModules(root)).toThrow('must be private');
    expect(() => listPublicPackages(root)).toThrow(
      '"packages/a-go/package.json" must be private: a Go module is never published to npm.',
    );
  });

  test.each(['0.9.0+build.1', '0.09.0', '01.0.0', '1.0.0-01', '1.0'])(
    'error: a version Go cannot tag (%s)',
    (version) => {
      const root = goRepoWith({ 'a-go': goModule('a-go', version) });
      expect(() => listGoModules(root)).toThrow('must be canonical x.y.z or x.y.z-<prerelease>');
    },
  );

  test('error: a directory the release workflow rejects in a tag (packages/Calldata)', () => {
    const root = goRepoWith({
      Calldata: goModule('Calldata', '0.9.0'),
    });
    expect(() => listGoModules(root)).toThrow(
      '"packages/Calldata" must match /^[a-z0-9-]+$/ (lowercase letters, digits and hyphens)',
    );
  });

  test('error: a version whose Go tag Git rejects (0.10.0-rc.lock)', () => {
    const root = goRepoWith({ 'a-go': goModule('a-go', '0.10.0-rc.lock') });
    expect(() => listGoModules(root)).toThrow(
      'gives the Go module tag "packages/a-go/v0.10.0-rc.lock", which Git rejects',
    );
  });
});

describe('selectGoReleaseModules', () => {
  const stable = { dir: 'packages/a-go', name: '@x/a-go', version: '0.9.0' };
  const prerelease = { dir: 'packages/b-go', name: '@x/b-go', version: '1.0.0-next.0' };

  test('default: main tags every stable module', () => {
    expect(selectGoReleaseModules([stable], false)).toEqual([stable]);
  });

  test('behavior: only next tags prereleases', () => {
    expect(selectGoReleaseModules([stable, prerelease], true)).toEqual([prerelease]);
  });

  test('error: a prerelease on main', () => {
    expect(() => selectGoReleaseModules([stable, prerelease], false)).toThrow(
      'packages/b-go is at prerelease version 1.0.0-next.0, which only next tags.',
    );
  });
});

describe('goReleaseCommit', () => {
  const goAt = (version: string, dir = 'a') => ({ dir: `packages/${dir}`, name: 'a', version });

  test('default', () => {
    const { root, commit } = historyRepo();
    commit('0.2.0', { private: true });
    const release = commit('0.9.0', { private: true });
    commit('0.9.0', { private: true, extra: 'edited later' });
    expect(goReleaseCommit(root, goAt('0.9.0'))).toBe(release);
    expect(() => goReleaseCommit(root, goAt('1.0.0'))).toThrow('No commit sets a to 1.0.0.');
  });

  test('behavior: a version set before go.mod was added is tagged where go.mod was added', () => {
    const { root, commit } = historyRepo();
    commit('0.9.0', { private: true, goMod: false });
    commit('0.9.0', { private: true, goMod: false, extra: 'edit' });
    const added = commit('0.9.0', { private: true, extra: 'add go.mod' });
    commit('0.9.0', { private: true, extra: 'later' });
    expect(goReleaseCommit(root, goAt('0.9.0'))).toBe(added);
  });

  test('behavior: a module moved to another directory is tagged where it moved', () => {
    const { root, git, commit } = historyRepo();
    commit('0.9.0', { private: true });
    git('mv', 'packages/a', 'packages/b');
    git(...COMMITTER, 'commit', '-qm', 'move');
    const moved = git('rev-parse', 'HEAD');
    expect(goReleaseCommit(root, goAt('0.9.0', 'b'))).toBe(moved);
  });
});

describe('currentGoReleases', () => {
  const goAt = (version: string) => ({ dir: 'packages/a', name: 'a', version });

  test('default: lists the module HEAD releases', () => {
    const { root, commit } = historyRepo();
    commit('0.2.0', { private: true });
    const release = commit('0.9.0', { private: true });
    expect(currentGoReleases(root, [goAt('0.9.0')])).toEqual([
      { tag: 'packages/a/v0.9.0', commit: release },
    ]);
  });

  test('behavior: a later commit never tags an earlier version', () => {
    const { root, commit } = historyRepo();
    commit('0.9.0', { private: true });
    commit('0.9.0', { private: true, extra: 'edited later' });
    expect(currentGoReleases(root, [goAt('0.9.0')])).toEqual([]);
  });
});

describe('channelPrereleases', () => {
  test('default: latest tags stable versions and next prereleases', () => {
    expect(channelPrereleases('latest')).toBe(false);
    expect(channelPrereleases('next')).toBe(true);
  });

  test.each([undefined, '', 'main'])('error: channel %j', (channel) => {
    expect(() => channelPrereleases(channel)).toThrow('--channel must be "latest" or "next"');
  });
});

describe('releasesGoModule', () => {
  test('default: the commit that sets a Go module version releases it', () => {
    const { root, commit } = historyRepo();
    commit('0.2.0', { private: true });
    commit('0.9.0', { private: true });
    expect(releasesGoModule(root, false)).toBe(true);
  });

  test('behavior: a later commit at the same version releases no Go module', () => {
    const { root, commit } = historyRepo();
    commit('0.9.0', { private: true });
    commit('0.9.0', { private: true, extra: 'npm-only release' });
    expect(releasesGoModule(root, false)).toBe(false);
  });

  test('behavior: next releases only a prerelease Go version', () => {
    const { root, commit } = historyRepo();
    commit('0.9.0', { private: true });
    expect(releasesGoModule(root, true)).toBe(false);
    commit('1.0.0-next.0', { private: true });
    expect(releasesGoModule(root, true)).toBe(true);
  });

  test('error: a prerelease Go version on main', () => {
    const { root, commit } = historyRepo();
    commit('1.0.0-next.0', { private: true });
    expect(() => releasesGoModule(root, false)).toThrow('which only next tags');
  });
});

describe('missingGoTags', () => {
  const root = () =>
    goRepoWith({
      'a-go': goModule('a-go', '0.10.0'),
      'b-go': goModule('b-go', '1.0.0-next.0'),
    });
  const line = (tag: string) => `${'a'.repeat(40)}\trefs/tags/${tag}\n`;

  test('default: nothing is missing when every current Go version is tagged', () => {
    const remote = line('packages/a-go/v0.10.0') + line('@x/a-v1.0.0');
    const stable = goRepoWith({ 'a-go': goModule('a-go', '0.10.0') });
    expect(missingGoTags({ root: stable, prereleases: false, lsRemote: () => remote })).toEqual([]);
  });

  test('behavior: lists a current Go version whose tag is missing', () => {
    const remote = line('packages/b-go/v1.0.0-next.0') + line('packages/a-go/v0.10.0-next.0');
    expect(missingGoTags({ root: root(), prereleases: true, lsRemote: () => remote })).toEqual([]);
    const stable = goRepoWith({ 'a-go': goModule('a-go', '0.10.0') });
    expect(missingGoTags({ root: stable, prereleases: false, lsRemote: () => remote })).toEqual([
      'packages/a-go/v0.10.0',
    ]);
  });

  test('behavior: no Go module to tag needs no lookup', () => {
    const stable = goRepoWith({ 'a-go': goModule('a-go', '0.10.0') });
    const lsRemote = () => {
      throw new Error('unexpected lookup');
    };
    expect(missingGoTags({ root: stable, prereleases: true, lsRemote })).toEqual([]);
  });

  test('error: fails closed when the remote lookup fails', () => {
    const lsRemote = () => {
      throw new Error('could not read from remote repository');
    };
    expect(() => missingGoTags({ root: root(), prereleases: true, lsRemote })).toThrow(
      'could not read from remote repository',
    );
  });

  test('error: fails closed on output it cannot read', () => {
    expect(() =>
      missingGoTags({ root: root(), prereleases: true, lsRemote: () => 'fatal: no remote\n' }),
    ).toThrow('Unexpected git ls-remote line: "fatal: no remote".');
  });

  test('error: fails closed when the module listing fails', () => {
    const bad = goRepoWith({ 'a-go': goModule('a-go', '0.10.0-rc.lock') });
    expect(() => missingGoTags({ root: bad, prereleases: true, lsRemote: () => '' })).toThrow(
      'which Git rejects',
    );
  });

  test('behavior: the annotation names the tag and how to recover', () => {
    expect(missingGoTagMessage('packages/a-go/v0.10.0')).toBe(
      'Go module tag packages/a-go/v0.10.0 is missing. If the run of the commit that set this version failed transiently, re-run its failed jobs; if its TypeScript parity replay failed, fix the drift and release a new Go version.',
    );
  });
});

describe('readGoReleaseView', () => {
  test.each([
    ['false\n', 'published'],
    ['true\n', 'draft'],
  ])('default: isDraft %j is %s', (stdout, state) => {
    expect(readGoReleaseView({ status: 0, stdout, stderr: '' })).toBe(state);
  });

  test('behavior: a clean "release not found" is missing', () => {
    expect(readGoReleaseView({ status: 1, stdout: '', stderr: 'release not found\n' })).toBe(
      'missing',
    );
  });

  test.each([
    [{ status: 1, stdout: '', stderr: 'HTTP 403: Resource not accessible by integration' }],
    [{ status: 1, stdout: '', stderr: 'error connecting to api.github.com' }],
    [{ status: 0, stdout: '', stderr: '' }],
    [{ status: null, stdout: '', stderr: '' }],
  ])('error: fails closed on %j', (result) => {
    expect(() => readGoReleaseView(result)).toThrow('GitHub Release lookup failed');
  });
});

describe('goReleaseErrors', () => {
  const root = () => goRepoWith({ 'a-go': goModule('a-go', '0.10.0') });
  const tagged = () => `${'a'.repeat(40)}\trefs/tags/packages/a-go/v0.10.0\n`;

  test('default: a tag with a published Release is complete', () => {
    const views: string[] = [];
    const releaseView = (tag: string) => {
      views.push(tag);
      return 'published' as const;
    };
    expect(
      goReleaseErrors({ root: root(), prereleases: false, lsRemote: tagged, releaseView }),
    ).toEqual([]);
    expect(views).toEqual(['packages/a-go/v0.10.0']);
  });

  test.each([
    ['missing', 'has no published GitHub Release'],
    ['draft', 'has a draft GitHub Release'],
  ] as const)('error: a tag whose Release is %s', (state, message) => {
    const errors = goReleaseErrors({
      root: root(),
      prereleases: false,
      lsRemote: tagged,
      releaseView: () => state,
    });
    expect(errors).toEqual([expect.stringContaining(`packages/a-go/v0.10.0 ${message}`)]);
  });

  test('error: a missing tag is reported without a Release lookup', () => {
    const releaseView = () => {
      throw new Error('unexpected lookup');
    };
    expect(
      goReleaseErrors({ root: root(), prereleases: false, lsRemote: () => '', releaseView }),
    ).toEqual([missingGoTagMessage('packages/a-go/v0.10.0')]);
  });

  test('error: fails closed when the Release lookup fails', () => {
    const releaseView = () => readGoReleaseView({ status: 1, stdout: '', stderr: 'HTTP 502' });
    expect(() =>
      goReleaseErrors({ root: root(), prereleases: false, lsRemote: tagged, releaseView }),
    ).toThrow('GitHub Release lookup failed (exit 1): HTTP 502');
  });
});

describe('goTagTargets', () => {
  test('default: lists the current tag on the commit that set the version', () => {
    const { root, commit } = historyRepo();
    commit('0.2.0', { private: true });
    const release = commit('0.9.0', { private: true });
    commit('0.9.0', { private: true, extra: 'later' });
    expect(goTagTargets(root)).toEqual([{ tag: 'packages/a/v0.9.0', commit: release }]);
  });

  test('behavior: lists a prerelease version too, which --tags on main would refuse', () => {
    const { root, commit } = historyRepo();
    const release = commit('1.0.0-next.0', { private: true });
    expect(goTagTargets(root)).toEqual([{ tag: 'packages/a/v1.0.0-next.0', commit: release }]);
  });
});

const COMMITTER = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false'];

function pkgAt(version: string) {
  return { dir: 'packages/a', name: 'a', version };
}

/** A repository whose commits each write `packages/<dir>/package.json` (`dir` defaults to `a`). */
function historyRepo() {
  const root = repoWith({});
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const commit = (
    version: string,
    {
      dir = 'a',
      extra = '',
      name = 'a',
      private: isPrivate = false,
      goMod,
    }: {
      dir?: string;
      extra?: string;
      name?: string;
      private?: boolean;
      goMod?: boolean;
    } = {},
  ) => {
    mkdirSync(join(root, 'packages', dir), { recursive: true });
    if (goMod ?? isPrivate) {
      writeFileSync(
        join(root, 'packages', dir, 'go.mod'),
        `module github.com/morpho-org/sdks/packages/${dir}\n`,
      );
    }
    writeFileSync(
      join(root, 'packages', dir, 'package.json'),
      version === 'not json'
        ? '{'
        : JSON.stringify({
            name,
            version,
            description: extra,
            ...(isPrivate && { private: true }),
          }),
    );
    git('add', '-A');
    git(...COMMITTER, 'commit', '-qm', version);
    return git('rev-parse', 'HEAD');
  };
  return { root, git, commit };
}

test.each([
  ['1.2.0', false],
  ['10.0.1', false],
  ['1.2.0-next.0', true],
  ['1.2.0-beta', true],
  ['1.2.3+build.1', false],
  ['1.2.3-next.0+build.1', false],
  ['1.2', false],
])('isPrerelease(%s) is %s', (version, expected) => {
  expect(isPrerelease(version)).toBe(expected);
});
