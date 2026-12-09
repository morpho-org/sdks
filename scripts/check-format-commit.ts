import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isMain, reportCliError } from './workflow.ts';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const oxfmt = join(repoRoot, 'node_modules', '.bin', 'oxfmt');
const maxPasses = 5;
const ignoreRevsFile = '.git-blame-ignore-revs';
const fullSha = /^[0-9a-f]{40}$/;

/**
 * Squash commits of the Oxfmt reformat PRs that landed without a merge commit, keyed by SHA, with
 * the PR number. A squash commit also carries its PR's formatter handoff and follow-up commits, so
 * CI can't replay it; each PR's `lint / format-commits` replayed its original reformat commit on
 * the PR's last head before it landed. The list is fixed: any other entry marked `squash-merged`
 * fails the check, so a later PR can't use the marker to hide an ordinary commit from blame.
 */
export const squashMergedReformats: ReadonlyMap<string, number> = new Map([
  ['d995f62e41287eb0705b25a9e1c1291325a0c0a2', 1457],
  ['e6dae055dc9f63b11988161c281fbc9499eeec1b', 1458],
  ['dcb3d49ad18ccb61e23a48ffef0eecaab559f1d0', 1459],
  ['886188fbafe275fff459f089105da2f5cd4337b6', 1460],
  ['191e319cbaea81f64e7881fb58ec09d8d041e8b2', 1465],
  ['572befb629ace30811ea08979bbd7df9ad7ce1b6', 1466],
  ['9e09138a6b86f81b1e8a026172f31828f403c722', 1461],
  ['1b43503093b7e1f5c70b407457fa80d07c9f8313', 1462],
  ['84b8ee0392e639d19f8a774b49a19d44e54e4966', 1467],
  ['7eefa99726eb52ac228effab462e70511659ded5', 1476],
  ['0fc9a7b246e1adb864e5b96b07335f343cc5c1e6', 1477],
  ['6332644f1b4c35fc9c7a73afbc623052cf2550ff', 1468],
  ['54e1380dba705ef40e1ce406d747b9a9d7a69908', 1469],
  ['fc168bd75511a43f4c263fe50647c51d9b3dbff3', 1470],
  ['4ccc3db468b42d0bcf9f5ddbb2211757bd530a6d', 1471],
  ['c55f991f02c9240caff7547f2daa6f5d608a0887', 1472],
  ['9b934286989c268f93c4db1c0cdc917e62f5572f', 1473],
  ['c71f96418ccdb2438eaf778d5a934438c7e37be0', 1474],
  ['b67e4f1b37efb091f9d0f83475ede126b0565805', 1475],
  ['03747f21e6f715d66490a16bd104a7b072b4c817', 1479],
  ['52df3a25a40cc973e0662a6c5c9a9aa59099f0e7', 1480],
  ['00f0f3ce6a0ba1cf9788ee5dda19963c48eee40e', 1483],
  ['f6a171973120d9da5ce99969ca3d34b9b8e3ba60', 1481],
  ['5b6c3bb0c1bbe5546420dba2f69c3a4001d8c971', 1482],
  ['37b2977a7249ba0ffbd7233cafe13023bbb331d9', 1484],
  ['7cf4247c3845a4058a0a0c63838a68d0052cdbe4', 1485],
  ['98cac6491059d97fad313d530c4742f8f0aee22a', 1486],
  ['e2c60d5d4fd82f0dd744334311748fb6bea3bd83', 1487],
  ['d81a2307525d063e9685dd1688df8675a1c6d1d2', 1488],
  ['7cb92db167486bbf5d33603b473f7c6e448d2166', 1489],
  ['5a600fe8295a2adaaa18f5c14cc18c1a74250508', 1490],
  ['d7be2a46678c2eef881d2952d0b534039494f40f', 1491],
]);

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function formatTree(cwd: string, commit: string): void {
  try {
    execFileSync(oxfmt, [], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    const stderr = error instanceof Error && 'stderr' in error ? String(error.stderr).trim() : '';
    throw new Error(`Oxfmt failed on ${commit}^${stderr === '' ? '.' : `:\n${stderr}`}`, {
      cause: error,
    });
  }
}

function isFormatted(cwd: string): boolean {
  try {
    execFileSync(oxfmt, ['--check'], { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Lists the commits a `.git-blame-ignore-revs` file names, skipping comments and blank lines.
 * @param text - Contents of the file.
 * @returns The listed commit SHAs, in file order.
 * @example parseIgnoreRevs('# Reformat\n81782a5a8\n'); // ['81782a5a8']
 */
export function parseIgnoreRevs(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/**
 * Lists the entries of a `.git-blame-ignore-revs` file whose comment line, directly above the SHA,
 * contains `squash-merged`. Such an entry is the squash commit of a reformat PR: it also carries
 * the PR's config and follow-up changes, so it can't be replayed, and its reformat commit was
 * replayed on the PR before landing.
 * @param text - Contents of the file.
 * @returns The marked commit SHAs, in file order.
 * @example listSquashMerged('# Reformat (squash-merged #1457)\nc0ffee\n'); // ['c0ffee']
 */
export function listSquashMerged(text: string): string[] {
  const lines = text.split('\n').map((line) => line.trim());
  return lines.filter(
    (line, index) =>
      line !== '' &&
      !line.startsWith('#') &&
      index > 0 &&
      lines[index - 1]?.startsWith('#') === true &&
      lines[index - 1]?.includes('squash-merged') === true,
  );
}

function readIgnoreRevsText(repo: string, ref: string): string {
  const present = git(repo, ['ls-tree', '--name-only', ref, '--', ignoreRevsFile]) !== '';
  return present ? git(repo, ['show', `${ref}:${ignoreRevsFile}`]) : '';
}

function readIgnoreRevs(repo: string, ref: string): string[] {
  return parseIgnoreRevs(readIgnoreRevsText(repo, ref));
}

/**
 * Reads the formatting toolchain a commit pins in its root `package.json`: the `oxfmt` and
 * `@morpho-org/lint-config` dev dependency versions.
 * @param repo - Path of the git repository.
 * @param ref - Commit to read.
 * @returns The two pins joined as `oxfmt@<v> @morpho-org/lint-config@<v>`, or `undefined` when the
 * commit has no `package.json`.
 * @example readToolchain(process.cwd(), 'HEAD'); // 'oxfmt@0.79.0 @morpho-org/lint-config@1.0.2'
 */
export function readToolchain(repo: string, ref: string): string | undefined {
  let text: string;
  try {
    text = git(repo, ['show', `${ref}:package.json`]);
  } catch {
    return undefined;
  }
  const pins = (JSON.parse(text) as { devDependencies?: Record<string, string> }).devDependencies;
  return `oxfmt@${pins?.oxfmt} @morpho-org/lint-config@${pins?.['@morpho-org/lint-config']}`;
}

/**
 * Decides which commits `HEAD`'s `.git-blame-ignore-revs` lists get replayed. It first checks that
 * every listed commit is a full SHA in `HEAD`'s history: a squash or rebase merge leaves the listed
 * reformat commit off the branch. A commit whose parent pins the same formatting toolchain as
 * `HEAD` is replayed. A commit made with another toolchain was replayed with that toolchain before
 * it landed, so it is skipped once `origin/main` or `origin/next` lists it. When that ref is `HEAD`
 * itself (a push to `main` or `next`), its first parent's list is used, so a push can't vouch for an
 * entry it adds. Otherwise the check fails, because the current toolchain can't vouch for it. An
 * entry marked `squash-merged` (see {@link listSquashMerged}) is skipped only when it is one of
 * {@link squashMergedReformats} and already in `origin/main`'s or `origin/next`'s history (that
 * ref's first parent when it is `HEAD`).
 * @param repo - Path of the git repository.
 * @param squashMergedAllowed - The squash commits a `squash-merged` marker may name; defaults to
 * {@link squashMergedReformats}.
 * @returns The commits to replay and the commits skipped, both in file order.
 * @throws {Error} When a listed entry is not a full 40-character SHA, which `git blame` requires,
 * is not an ancestor of `HEAD`, was made with another toolchain and no protected branch lists it, or
 * is marked `squash-merged` but is not an allowed squash commit or no protected branch's history
 * contains it.
 * @example planReplays(process.cwd()); // { replay: ['aa5d…'], skipped: [] }
 */
export function planReplays(
  repo: string,
  squashMergedAllowed: ReadonlyMap<string, number> = squashMergedReformats,
): {
  replay: string[];
  skipped: string[];
} {
  const text = readIgnoreRevsText(repo, 'HEAD');
  const listed = parseIgnoreRevs(text);
  const squashMerged = new Set(listSquashMerged(text));
  const toolchain = readToolchain(repo, 'HEAD');
  const head = git(repo, ['rev-parse', 'HEAD']);
  const bases = ['origin/main', 'origin/next'].flatMap((ref) => {
    try {
      const tip = git(repo, ['rev-parse', ref]);
      return [tip === head ? `${tip}^1` : tip];
    } catch {
      return [];
    }
  });
  const landed = new Set(bases.flatMap((base) => readIgnoreRevs(repo, base)));
  const replay: string[] = [];
  const skipped: string[] = [];
  for (const commit of listed) {
    if (!fullSha.test(commit)) {
      throw new Error(
        `"${commit}" in ${ignoreRevsFile} is not a full 40-character SHA. git blame rejects abbreviated SHAs.`,
      );
    }
    try {
      git(repo, ['merge-base', '--is-ancestor', commit, 'HEAD']);
    } catch (cause: unknown) {
      throw new Error(
        `${commit} is listed in ${ignoreRevsFile} but is not in HEAD's history. Land the reformat with a merge commit, or list the SHA the branch actually contains.`,
        { cause },
      );
    }
    if (squashMerged.has(commit)) {
      if (!squashMergedAllowed.has(commit)) {
        throw new Error(
          `${commit} is marked squash-merged in ${ignoreRevsFile}, but it is not one of the fixed squash commits in scripts/check-format-commit.ts. A squash commit can't be replayed; land the reformat with a merge commit and list its reformat commit instead.`,
        );
      }
      const onProtectedBranch = bases.some((base) => {
        try {
          git(repo, ['merge-base', '--is-ancestor', commit, base]);
          return true;
        } catch {
          return false;
        }
      });
      if (!onProtectedBranch) {
        throw new Error(
          `${commit} is marked squash-merged in ${ignoreRevsFile}, but neither main nor next contains it. Only a squash commit already on a protected branch, whose reformat was replayed on its PR, can be marked.`,
        );
      }
      skipped.push(commit);
    } else if (readToolchain(repo, `${commit}^`) === toolchain) {
      replay.push(commit);
    } else if (landed.has(commit)) {
      skipped.push(commit);
    } else {
      throw new Error(
        `${commit} was made with "${readToolchain(repo, `${commit}^`)}", not "${toolchain}", and no protected branch lists it yet. Regenerate it with the current toolchain.`,
      );
    }
  }
  return { replay, skipped };
}

/**
 * Checks that a commit is exactly the output of this repository's Oxfmt run on the commit's parent.
 * Oxfmt runs on a detached worktree of the parent until its output stops changing, and the
 * resulting tree must equal the commit's tree byte for byte.
 * @param repo - Path of the git repository holding the commit.
 * @param commit - The commit to check.
 * @returns The number of Oxfmt passes needed to reach a stable output.
 * @throws {Error} When Oxfmt fails, does not converge or its output differs from the commit;
 * a failure names the commit and carries Oxfmt's error output.
 * @example checkFormatCommit(process.cwd(), '81782a5a8');
 */
export function checkFormatCommit(repo: string, commit: string): number {
  const expectedTree = git(repo, ['rev-parse', `${commit}^{tree}`]);
  const worktree = join(mkdtempSync(join(tmpdir(), 'format-commit-')), 'tree');
  git(repo, ['worktree', 'add', '--detach', worktree, `${commit}^`]);
  try {
    symlinkSync(join(repoRoot, 'node_modules'), join(worktree, 'node_modules'));
    let passes = 0;
    do {
      if (passes === maxPasses) {
        throw new Error(`Oxfmt output on ${commit}^ still changes after ${maxPasses} passes.`);
      }
      formatTree(worktree, commit);
      passes += 1;
    } while (!isFormatted(worktree));

    git(worktree, ['add', '--all']);
    const actualTree = git(worktree, ['write-tree']);
    if (actualTree !== expectedTree) {
      const diff = git(worktree, ['diff', '--cached', '--stat', commit]);
      throw new Error(`Oxfmt output on ${commit}^ differs from ${commit}:\n${diff}`);
    }
    return passes;
  } finally {
    git(repo, ['worktree', 'remove', '--force', worktree]);
    rmSync(join(worktree, '..'), { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  try {
    const explicit = process.argv.slice(2);
    const { replay, skipped } =
      explicit.length > 0 ? { replay: explicit, skipped: [] } : planReplays(process.cwd());
    const version = execFileSync(oxfmt, ['--version'], { encoding: 'utf8' })
      .replace(/^Version:\s*/, '')
      .trim();
    for (const commit of skipped) {
      const pr = squashMergedReformats.get(commit);
      process.stdout.write(
        pr === undefined
          ? `${commit} was made with another toolchain and verified before it landed; skipped.\n`
          : `${commit} is the squash commit of #${pr}; its reformat was replayed on the PR before it landed; skipped.\n`,
      );
    }
    if (replay.length === 0) {
      process.stdout.write('No reformat commit to replay.\n');
    }
    for (const commit of replay) {
      const passes = checkFormatCommit(process.cwd(), commit);
      process.stdout.write(
        `${commit} matches oxfmt ${version} output on its parent byte for byte (${passes} passes).\n`,
      );
    }
  } catch (error: unknown) {
    reportCliError(error);
  }
}
