import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import {
  checkFormatCommit,
  listSquashMerged,
  parseIgnoreRevs,
  planReplays,
  readToolchain,
  squashMergedReformats,
} from './check-format-commit.ts';

const COMMITTER = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false'];

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...COMMITTER, ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

function commitFile(repo: string, content: string): string {
  writeFileSync(join(repo, 'a.ts'), content);
  git(repo, ['add', '--all']);
  git(repo, ['commit', '--quiet', '--message', 'change']);
  return git(repo, ['rev-parse', 'HEAD']);
}

function withRepo(run: (repo: string) => void): void {
  const repo = mkdtempSync(join(tmpdir(), 'check-format-commit-'));
  try {
    git(repo, ['init', '--quiet']);
    writeFileSync(join(repo, '.gitignore'), 'node_modules\n');
    commitFile(repo, 'export const a = {b:"c"}\n');
    run(repo);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

describe('checkFormatCommit', () => {
  test('default', () => {
    withRepo((repo) => {
      const commit = commitFile(repo, 'export const a = { b: "c" };\n');

      expect(checkFormatCommit(repo, commit)).toBe(1);
    });
  });

  test('error: Error when the commit also changes code', () => {
    withRepo((repo) => {
      const commit = commitFile(repo, 'export const a = { b: "d" };\n');

      expect(() => checkFormatCommit(repo, commit)).toThrow(/differs from/);
      expect(git(repo, ['worktree', 'list']).split('\n')).toHaveLength(1);
    });
  });

  test('error: Error naming the commit when Oxfmt fails', () => {
    withRepo((repo) => {
      writeFileSync(join(repo, '.oxfmtrc.json'), '{');
      git(repo, ['add', '--all']);
      git(repo, ['commit', '--quiet', '--message', 'broken config']);
      const commit = commitFile(repo, 'export const a = { b: "c" };\n');

      expect(() => checkFormatCommit(repo, commit)).toThrow(
        new RegExp(`Oxfmt failed on ${commit}\\^:\\n\\S`),
      );
      expect(git(repo, ['worktree', 'list']).split('\n')).toHaveLength(1);
    });
  });
});

describe('parseIgnoreRevs', () => {
  test('default', () => {
    expect(parseIgnoreRevs('# Reformat\n81782a5a8\n\n  abc123  \n')).toEqual([
      '81782a5a8',
      'abc123',
    ]);
  });
});

describe('squashMergedReformats', () => {
  const ignoreRevs = new URL('../.git-blame-ignore-revs', import.meta.url);

  test.skipIf(!existsSync(ignoreRevs))(
    'default: lists every squash-merged entry of the blame-ignore file',
    () => {
      const text = readFileSync(ignoreRevs, 'utf8');
      expect(listSquashMerged(text).toSorted()).toEqual(
        [...squashMergedReformats.keys()].toSorted(),
      );
    },
  );
});

describe('listSquashMerged', () => {
  test('default', () => {
    expect(
      listSquashMerged(
        '# Reformat (squash-merged #1)\naaa\n# Reformat\nbbb\n\n# squash-merged\nccc\n',
      ),
    ).toEqual(['aaa', 'ccc']);
  });

  test('behavior: ignores a marker that is not directly above the entry', () => {
    expect(listSquashMerged('# squash-merged\n\naaa\n')).toEqual([]);
  });
});

describe('planReplays', () => {
  function commitAll(repo: string, message: string): string {
    git(repo, ['add', '--all']);
    git(repo, ['commit', '--quiet', '--message', message]);
    return git(repo, ['rev-parse', 'HEAD']);
  }

  function pin(repo: string, oxfmt: string): string {
    writeFileSync(
      join(repo, 'package.json'),
      `${JSON.stringify({ devDependencies: { '@morpho-org/lint-config': '1.0.2', oxfmt } })}\n`,
    );
    return commitAll(repo, 'pin');
  }

  function listRevs(repo: string, commits: readonly string[]): string {
    writeFileSync(join(repo, '.git-blame-ignore-revs'), `# Reformats\n${commits.join('\n')}\n`);
    return commitAll(repo, 'ignore revs');
  }

  test('default', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      const reformat = commitFile(repo, 'export const a = { b: "c" };\n');
      listRevs(repo, [reformat]);

      expect(planReplays(repo)).toEqual({ replay: [reformat], skipped: [] });
    });
  });

  test('behavior: skips a commit made with an older toolchain once origin/main lists it', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      const reformat = commitFile(repo, 'export const a = { b: "c" };\n');
      listRevs(repo, [reformat]);
      git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
      pin(repo, '0.80.0');

      expect(planReplays(repo)).toEqual({ replay: [], skipped: [reformat] });
    });
  });

  test('behavior: origin/next also vouches for an older commit', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      const reformat = commitFile(repo, 'export const a = { b: "c" };\n');
      listRevs(repo, [reformat]);
      git(repo, ['update-ref', 'refs/remotes/origin/next', 'HEAD']);
      pin(repo, '0.80.0');

      expect(planReplays(repo).skipped).toEqual([reformat]);
    });
  });

  test('behavior: replays a commit made with the current toolchain even when main lists it', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      const reformat = commitFile(repo, 'export const a = { b: "c" };\n');
      listRevs(repo, [reformat]);
      git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);

      expect(planReplays(repo).replay).toEqual([reformat]);
    });
  });

  test('error: Error when the push to main itself adds an entry made with another toolchain', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      const reformat = commitFile(repo, 'export const a = { b: "c" };\n');
      pin(repo, '0.80.0');
      listRevs(repo, [reformat]);
      git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);

      expect(() => planReplays(repo)).toThrow(/no protected branch lists it/);
    });
  });

  test('error: Error when a commit made with another toolchain has not landed', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      const reformat = commitFile(repo, 'export const a = { b: "c" };\n');
      listRevs(repo, [reformat]);
      pin(repo, '0.80.0');

      expect(() => planReplays(repo)).toThrow(/no protected branch lists it/);
    });
  });

  test('behavior: skips a squash-merged entry already in main history', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      const squash = commitFile(repo, 'export const a = { b: "d" };\n');
      git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
      writeFileSync(
        join(repo, '.git-blame-ignore-revs'),
        `# Reformat (squash-merged #1)\n${squash}\n`,
      );
      commitAll(repo, 'ignore revs');

      expect(planReplays(repo, new Map([[squash, 1]]))).toEqual({ replay: [], skipped: [squash] });
    });
  });

  test('error: Error when a squash-merged entry is not in the fixed list', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      const squash = commitFile(repo, 'export const a = { b: "d" };\n');
      git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
      writeFileSync(
        join(repo, '.git-blame-ignore-revs'),
        `# Reformat (squash-merged #1)\n${squash}\n`,
      );
      commitAll(repo, 'ignore revs');

      expect(() => planReplays(repo)).toThrow(/not one of the fixed squash commits/);
    });
  });

  test('error: Error when a squash-merged entry is not on a protected branch', () => {
    withRepo((repo) => {
      pin(repo, '0.79.0');
      git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
      const squash = commitFile(repo, 'export const a = { b: "d" };\n');
      writeFileSync(
        join(repo, '.git-blame-ignore-revs'),
        `# Reformat (squash-merged #1)\n${squash}\n`,
      );
      commitAll(repo, 'ignore revs');

      expect(() => planReplays(repo, new Map([[squash, 1]]))).toThrow(
        /neither main nor next contains it/,
      );
    });
  });

  test('error: Error when a listed commit is abbreviated', () => {
    withRepo((repo) => {
      const reformat = commitFile(repo, 'export const a = { b: "c" };\n');
      listRevs(repo, [reformat.slice(0, 9)]);

      expect(() => planReplays(repo)).toThrow(/not a full 40-character SHA/);
    });
  });

  test('error: Error when a listed commit is not in HEAD history', () => {
    withRepo((repo) => {
      const main = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
      git(repo, ['checkout', '--quiet', '-b', 'reformat']);
      const reformat = commitFile(repo, 'export const a = { b: "c" };\n');
      git(repo, ['checkout', '--quiet', main]);
      writeFileSync(join(repo, 'a.ts'), 'export const a = { b: "c" };\n');
      listRevs(repo, [reformat]);

      expect(() => planReplays(repo)).toThrow(/not in HEAD's history/);
    });
  });
});

describe('readToolchain', () => {
  test('default', () => {
    expect(readToolchain(process.cwd(), 'HEAD')).toMatch(
      /^oxfmt@\d+\.\d+\.\d+ @morpho-org\/lint-config@\d+\.\d+\.\d+$/,
    );
  });

  test('behavior: a commit without package.json has no toolchain', () => {
    withRepo((repo) => {
      expect(readToolchain(repo, 'HEAD')).toBeUndefined();
    });
  });
});
