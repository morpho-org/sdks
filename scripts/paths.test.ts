import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { isGoModulePackage, isPathInside } from './paths.ts';

describe('isPathInside', () => {
  test('default', () => {
    const base = join('/repo');

    expect(isPathInside(base, join(base, 'packages/alpha/package.json'))).toBe(true);
  });

  test('behavior: treats the base directory itself as inside', () => {
    expect(isPathInside('/repo', '/repo')).toBe(true);
  });

  test('behavior: rejects traversal and sibling paths', () => {
    expect(isPathInside('/repo', join('/repo', '../etc/passwd'))).toBe(false);
    expect(isPathInside('/repo', '/other/package.json')).toBe(false);
  });
});

describe('isGoModulePackage', () => {
  test('default', () => {
    const dir = mkdtempSync(join(tmpdir(), 'go-module-package-'));
    try {
      writeFileSync(join(dir, 'go.mod'), 'module example.com/a\n');
      expect(isGoModulePackage(dir)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('behavior: a package without go.mod is not a Go module', () => {
    const dir = mkdtempSync(join(tmpdir(), 'go-module-package-'));
    try {
      writeFileSync(join(dir, 'package.json'), '{}');
      expect(isGoModulePackage(dir)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
