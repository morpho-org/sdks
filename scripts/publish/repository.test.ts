import { describe, expect, test } from 'vitest';

import { isRelativePath, parseRepository } from './repository.ts';

describe('parseRepository', () => {
  test.each([
    ['github:morpho-org/sdks', { repo: 'morpho-org/sdks' }],
    ['morpho-org/viem-dlc', { repo: 'morpho-org/viem-dlc' }],
    ['git+https://github.com/Morpho-Org/SDKs.git', { repo: 'morpho-org/sdks' }],
    ['git+ssh://git@github.com/morpho-org/sdks.git', { repo: 'morpho-org/sdks' }],
    [
      {
        type: 'git',
        url: 'git+https://github.com/morpho-org/sdks.git',
        directory: 'packages/blue-sdk',
      },
      { repo: 'morpho-org/sdks', directory: 'packages/blue-sdk' },
    ],
    [
      { type: 'git', url: 'https://github.com/morpho-org/viem-dlc' },
      { repo: 'morpho-org/viem-dlc' },
    ],
  ])('reads %j', (repository, expected) => {
    expect(parseRepository({ repository }, 'pkg')).toEqual(expected);
  });

  test('behavior: a manifest without repository has none', () => {
    expect(parseRepository({ name: 'a' }, 'pkg')).toBeUndefined();
  });

  test.each([
    ['https://gitlab.com/morpho-org/sdks.git', "isn't a GitHub repository"],
    [{ type: 'git' }, "isn't a GitHub repository"],
    [{ url: 'github:morpho-org/sdks', directory: '../x' }, "which isn't a relative path"],
    [{ url: 'github:morpho-org/sdks', directory: 'packages/a/' }, "which isn't a relative path"],
  ])('error: %j', (repository, message) => {
    expect(() => parseRepository({ repository }, 'pkg')).toThrow(message);
  });
});

describe('isRelativePath', () => {
  test('default', () => {
    expect(isRelativePath('packages/blue-sdk')).toBe(true);
  });

  test.each(['', '.', '/abs', 'dir/', 'a/../b', '../a', 'a//b'])('behavior: %j is not', (value) => {
    expect(isRelativePath(value)).toBe(false);
  });
});
