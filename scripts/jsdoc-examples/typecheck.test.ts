import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

import {
  exampleModuleName,
  isAugmenting,
  mapDiagnostics,
  typecheckExamples,
  unfencedExamples,
  workspacePackages,
  workspacePaths,
} from './typecheck.js';

const root = fileURLToPath(new URL('../..', import.meta.url));

describe('exampleModuleName', () => {
  test('default', () => {
    expect(
      exampleModuleName({
        index: 3,
        source: 'packages/morpho-ts/src/time/Time.ts',
        line: 12,
      }),
    ).toBe('3.packages__morpho-ts__src__time__Time.L12.ts');
  });

  test('behavior: flattens Windows separators', () => {
    expect(
      exampleModuleName({
        index: 0,
        source: 'packages\\morpho-ts\\src\\time\\Time.ts',
        line: 12,
      }),
    ).toBe('0.packages__morpho-ts__src__time__Time.L12.ts');
  });

  test('behavior: paths that flatten alike get distinct names', () => {
    expect(exampleModuleName({ index: 0, source: 'src/foo/bar.ts', line: 4 })).not.toBe(
      exampleModuleName({ index: 1, source: 'src/foo__bar.ts', line: 4 }),
    );
  });
});

describe('workspacePaths', () => {
  test('default', () => {
    expect(
      workspacePaths([
        {
          dir: '/repo/packages/morpho-sdk',
          manifest: {
            name: '@morpho-org/morpho-sdk',
            main: 'src/index.ts',
            exports: { '.': './src/index.ts', './blue/*': './src/blue/*.ts' },
          },
        },
      ]),
    ).toEqual({
      '@morpho-org/morpho-sdk': ['/repo/packages/morpho-sdk/src/index.ts'],
      '@morpho-org/morpho-sdk/blue/*': ['/repo/packages/morpho-sdk/src/blue/*.ts'],
    });
  });

  test('behavior: maps a package without exports to its main entry', () => {
    expect(
      workspacePaths([
        {
          dir: '/repo/packages/blue-sdk',
          manifest: { name: '@morpho-org/blue-sdk', main: 'src/index.ts' },
        },
        { dir: '/repo/packages/empty', manifest: { name: 'empty' } },
      ]),
    ).toEqual({
      '@morpho-org/blue-sdk': ['/repo/packages/blue-sdk/src/index.ts'],
    });
  });
});

describe('mapDiagnostics', () => {
  const origins = new Map([
    [
      'morpho-ts/packages__morpho-ts__src__time__Time.L12.ts',
      {
        source: 'packages/morpho-ts/src/time/Time.ts',
        codeLine: 14,
        prefixWidths: [3, 3, 5],
      },
    ],
  ]);

  test('default', () => {
    expect(
      mapDiagnostics(
        "morpho-ts/packages__morpho-ts__src__time__Time.L12.ts(3,7): error TS2304: Cannot find name 'client'.\n",
        origins,
      ),
    ).toEqual([
      "packages/morpho-ts/src/time/Time.ts:16:12 (morpho-ts/packages__morpho-ts__src__time__Time.L12.ts): error TS2304: Cannot find name 'client'.",
    ]);
  });

  test('behavior: keeps continuation and unknown lines', () => {
    expect(
      mapDiagnostics(
        "../repo/packages/a/src/a.ts(1,1): error TS1005: ';' expected.\n  Type 'number' is not assignable.\n",
        origins,
      ),
    ).toEqual([
      "../repo/packages/a/src/a.ts(1,1): error TS1005: ';' expected.",
      "  Type 'number' is not assignable.",
    ]);
  });
});

describe('workspacePackages', () => {
  test('behavior: keeps only directories with a package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workspace-packages-'));
    try {
      mkdirSync(join(dir, 'packages', 'a'), { recursive: true });
      writeFileSync(join(dir, 'packages', 'a', 'package.json'), '{}');
      mkdirSync(join(dir, 'packages', 'empty'));
      writeFileSync(join(dir, 'packages', '.DS_Store'), '');
      expect(workspacePackages(dir)).toEqual(['a']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('behavior: skips Go module packages', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workspace-packages-'));
    try {
      mkdirSync(join(dir, 'packages', 'a'), { recursive: true });
      writeFileSync(join(dir, 'packages', 'a', 'package.json'), '{}');
      mkdirSync(join(dir, 'packages', 'a-go'));
      writeFileSync(join(dir, 'packages', 'a-go', 'package.json'), '{}');
      writeFileSync(join(dir, 'packages', 'a-go', 'go.mod'), 'module example.com/a\n');
      expect(workspacePackages(dir)).toEqual(['a']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('unfencedExamples', () => {
  const unfenced = {
    line: 7,
    code: undefined,
    codeLine: undefined,
    prefixWidths: [],
  };
  const fenced = { line: 3, code: 'a();', codeLine: 5, prefixWidths: [3] };

  test('default', () => {
    expect(
      unfencedExamples({
        source: 'packages/a/src/a.ts',
        examples: [
          { ...fenced, internal: false },
          { ...unfenced, internal: false },
        ],
      }),
    ).toEqual([
      "packages/a/src/a.ts:7: this @example has no ```ts fence, so lint can't typecheck it. Fence its code.",
    ]);
  });

  test('behavior: reports an empty or blank fence', () => {
    expect(
      unfencedExamples({
        source: 'packages/a/src/a.ts',
        examples: [
          { ...fenced, code: '', codeLine: 9, internal: false },
          { ...fenced, code: ' \n\t', codeLine: 12, internal: false },
          { ...fenced, code: '', codeLine: 15, internal: true },
        ],
      }),
    ).toEqual([
      "packages/a/src/a.ts:9: this @example's ```ts fence is empty. Add its code.",
      "packages/a/src/a.ts:12: this @example's ```ts fence is empty. Add its code.",
    ]);
  });

  test('behavior: skips @internal sections', () => {
    expect(
      unfencedExamples({
        source: 'packages/a/src/a.ts',
        examples: [{ ...unfenced, internal: true }],
      }),
    ).toEqual([]);
  });
});

describe('isAugmenting', () => {
  test('default', () => {
    expect(isAugmenting('import "@morpho-org/blue-sdk-viem/augment/Market";')).toBe(true);
    expect(isAugmenting('declare module "viem" {}')).toBe(true);
    expect(isAugmenting('declare global {}')).toBe(true);
    expect(isAugmenting('declare /* note */ global {}')).toBe(true);
    expect(isAugmenting('declare // note\nmodule "viem" {}')).toBe(true);
    expect(isAugmenting('/// <reference types="vitest/globals" />')).toBe(true);
    expect(isAugmenting('import { Market } from "@morpho-org/blue-sdk";')).toBe(false);
  });
});

describe('typecheckExamples', () => {
  const example = (code: string, codeLine: number) => ({
    pkg: 'blue-sdk-viem',
    source: 'packages/blue-sdk-viem/src/example.ts',
    code,
    codeLine,
    prefixWidths: code.split('\n').map(() => 3),
  });

  test("behavior: an augmentation doesn't leak to examples that don't import it", async () => {
    const diagnostics = await typecheckExamples({
      root,
      examples: [
        example(
          'import { Market } from "@morpho-org/blue-sdk-viem/augment/Market";\nMarket.fetch;',
          10,
        ),
        example('import { Market } from "@morpho-org/blue-sdk";\nMarket.fetch;', 20),
      ],
    });
    expect(diagnostics).toEqual([
      expect.stringMatching(
        /^packages\/blue-sdk-viem\/src\/example\.ts:21:11 .*error TS2339: Property 'fetch' does not exist/,
      ),
    ]);
  }, 120_000);

  test("behavior: a global declaration with a comment doesn't leak to other examples", async () => {
    const diagnostics = await typecheckExamples({
      root,
      examples: [
        example('declare /* note */ global {\n  var leaked: bigint;\n}\nleaked;\nexport {};', 10),
        example('leaked;\nexport {};', 20),
      ],
    });
    expect(diagnostics).toEqual([
      expect.stringMatching(
        /^packages\/blue-sdk-viem\/src\/example\.ts:20:\d+ .*error TS\d+: .*'leaked'/,
      ),
    ]);
  }, 120_000);

  test.each([
    {
      directive: 'ts-expect-error',
      code: '// @ts-expect-error\nconst n: number = "a";\nexport {};',
    },
    {
      directive: 'ts-ignore',
      code: '/* @ts-ignore */\nconst n: number = "a";\nexport {};',
    },
    {
      directive: 'ts-nocheck',
      code: '// @ts-nocheck\nconst n: number = "a";\nexport {};',
    },
  ])(
    'error: a suppressed type error still fails with @$directive',
    async ({ directive, code }) => {
      const diagnostics = await typecheckExamples({
        root,
        examples: [example(code, 10)],
      });
      expect(diagnostics).toContain(
        `packages/blue-sdk-viem/src/example.ts:10: \`@${directive}\` turns off the typecheck of this example. Remove it and fix the type error.`,
      );
    },
    120_000,
  );

  test("behavior: directive text in a string isn't a directive", async () => {
    expect(
      await typecheckExamples({
        root,
        examples: [
          example(
            'const text: string = "// @ts-ignore";\nconst block = `/* @ts-nocheck */`;\nexport { text, block };',
            10,
          ),
        ],
      }),
    ).toEqual([]);
  }, 120_000);

  test('error: reports a trailing directive comment at its line', async () => {
    const diagnostics = await typecheckExamples({
      root,
      examples: [
        example('const a = 1;\nconst n: number = "a"; // @ts-ignore\nexport { a, n };', 10),
      ],
    });
    expect(diagnostics).toContain(
      'packages/blue-sdk-viem/src/example.ts:11: `@ts-ignore` turns off the typecheck of this example. Remove it and fix the type error.',
    );
  }, 120_000);

  test("behavior: a triple-slash reference doesn't leak to other examples", async () => {
    const diagnostics = await typecheckExamples({
      root,
      examples: [
        example('/// <reference types="vitest/globals" />\nexpect(1);', 10),
        example('expect(1);', 20),
      ],
    });
    expect(diagnostics).toEqual([
      expect.stringMatching(
        /^packages\/blue-sdk-viem\/src\/example\.ts:20:\d+ .*error TS\d+: .*'expect'/,
      ),
    ]);
  }, 120_000);

  test('error: reports a program that fails without a diagnostic', async () => {
    expect(
      await typecheckExamples({
        root,
        examples: [example('export {};', 10)],
        tsc: ['sh', '-c', 'exit 1', 'tsc'],
      }),
    ).toEqual(['tsc -p tsconfig.0.json exited with 1']);
  });
});
