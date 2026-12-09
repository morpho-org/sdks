import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

import { findDuplicateKeys, jsonFilesFromArgs } from './json-duplicate-keys.ts';

describe('findDuplicateKeys', () => {
  test('default', () => {
    expect(findDuplicateKeys('{"include": ["a"], "include": ["b"]}', 'x.json')).toEqual([
      'include',
    ]);
  });

  test('behavior: reports nested duplicates with their path', () => {
    expect(findDuplicateKeys('{"a": {"b": 1, "b": 2}, "c": [{"d": 1, "d": 2}]}', 'x.json')).toEqual(
      ['a.b', 'c.0.d'],
    );
  });

  test('behavior: accepts JSONC comments and trailing commas', () => {
    expect(findDuplicateKeys('{\n  // note\n  "a": 1, /* x */ "b": [1,],\n}', 'x.jsonc')).toEqual(
      [],
    );
  });

  test('behavior: the same key in sibling objects is not a duplicate', () => {
    expect(findDuplicateKeys('{"a": {"x": 1}, "b": {"x": 2}}', 'x.json')).toEqual([]);
  });

  test('error: Error on invalid JSON', () => {
    expect(() => findDuplicateKeys('{"a": ', 'x.json')).toThrow(Error);
  });
});

describe('jsonFilesFromArgs', () => {
  const always = (): boolean => true;

  test('default', () => {
    expect(jsonFilesFromArgs(['a.json', 'b/c.jsonc'], always)).toEqual(['a.json', 'b/c.jsonc']);
  });

  test('behavior: drops flags and non-JSON paths', () => {
    expect(
      jsonFilesFromArgs(['--no-error-on-unmatched-pattern', 'a.ts', 'x.json'], always),
    ).toEqual(['x.json']);
  });

  test('behavior: checks nothing when only non-JSON paths are given', () => {
    expect(jsonFilesFromArgs(['a.ts', 'README.md'], always)).toEqual([]);
  });

  test('behavior: falls back to every tracked file without paths', () => {
    expect(jsonFilesFromArgs(['--no-error-on-unmatched-pattern'], always)).toBeUndefined();
  });

  test('behavior: drops JSON paths deleted from disk', () => {
    expect(jsonFilesFromArgs(['kept.json', 'biome.json'], (path) => path !== 'biome.json')).toEqual(
      ['kept.json'],
    );
  });
});

describe('json-duplicate-keys CLI', () => {
  test('default: scans every tracked JSON file without arguments', () => {
    const script = fileURLToPath(new URL('./json-duplicate-keys.ts', import.meta.url));
    const { status, stdout } = spawnSync(
      process.execPath,
      ['--no-warnings=ExperimentalWarning', script],
      { encoding: 'utf8' },
    );
    expect(status).toBe(0);
    expect(stdout).toMatch(/^No duplicate keys in \d+ JSON files\.$/m);
  });

  test('behavior: scans from the repository root when run in a subdirectory, even if the root name ends in a space', () => {
    const script = fileURLToPath(new URL('./json-duplicate-keys.ts', import.meta.url));
    const tmp = mkdtempSync(join(tmpdir(), 'json-keys-'));
    const repo = join(tmp, 'repo ');
    try {
      mkdirSync(repo);
      execFileSync('git', ['init', '-q'], { cwd: repo });
      writeFileSync(join(repo, 'root.json'), '{"a": 1, "a": 2}\n');
      mkdirSync(join(repo, 'nested'));
      writeFileSync(join(repo, 'nested', 'ok.json'), '{"b": 1}\n');
      execFileSync('git', ['add', 'root.json', 'nested/ok.json'], { cwd: repo });
      const { status, stderr } = spawnSync(
        process.execPath,
        ['--no-warnings=ExperimentalWarning', script],
        { cwd: join(repo, 'nested'), encoding: 'utf8' },
      );
      expect(status).toBe(1);
      expect(stderr).toContain('root.json: duplicate key "a"');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('behavior: checks tracked files whose names Git quotes', () => {
    const script = fileURLToPath(new URL('./json-duplicate-keys.ts', import.meta.url));
    const repo = mkdtempSync(join(tmpdir(), 'json-keys-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo });
      writeFileSync(join(repo, 'café.json'), '{"a": 1, "a": 2}\n');
      execFileSync('git', ['add', 'café.json'], { cwd: repo });
      const { status, stderr } = spawnSync(
        process.execPath,
        ['--no-warnings=ExperimentalWarning', script],
        { cwd: repo, encoding: 'utf8' },
      );
      expect(status).toBe(1);
      expect(stderr).toContain('café.json: duplicate key "a"');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
