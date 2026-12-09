import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

import { compileExample, extractExamples, needsClient, sourceFiles } from './examples.js';

const AsyncFunction = (async () => {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<void>;

const run = async (code: string) => {
  const checks: [unknown, unknown][] = [];
  const { body } = compileExample(code);
  await new AsyncFunction('__modules', '__check', body)(
    { m: { one: 1n, two: () => 2n } },
    ({ actual, expected }: { actual: unknown; expected: unknown }) =>
      checks.push([actual, expected]),
  );
  return checks;
};

describe('extractExamples', () => {
  test('default', () => {
    const source = [
      '/**',
      ' * Doubles.',
      ' *',
      ' * @example',
      ' * \x60\x60\x60ts',
      ' * double(1n);',
      ' * \x60\x60\x60',
      ' */',
      'export const double = (a: bigint) => a * 2n;',
    ].join('\n');
    expect(extractExamples(source)).toEqual([
      {
        line: 4,
        code: 'double(1n);',
        codeLine: 6,
        prefixWidths: [3],
        internal: false,
      },
    ]);
  });

  test('behavior: ignores fences outside an @example tag', () => {
    const source =
      '/**\n * \x60\x60\x60ts\n * a();\n * \x60\x60\x60\n * @returns x\n */\nexport const a = 1;';
    expect(extractExamples(source)).toEqual([]);
  });

  test('behavior: returns every fenced block of a section', () => {
    const source = [
      'class A {',
      '  /**',
      '   * @example',
      '   * \x60\x60\x60ts',
      '   * a();',
      '   * \x60\x60\x60',
      '   * \x60\x60\x60json',
      '   * \x60\x60\x60',
      '   * Or:',
      '   * \x60\x60\x60ts',
      '   * b();',
      '   *   c();',
      '   * \x60\x60\x60',
      '   */',
      '  m() {}',
      '}',
    ].join('\n');
    expect(extractExamples(source)).toEqual([
      {
        line: 3,
        code: 'a();',
        codeLine: 5,
        prefixWidths: [5],
        internal: false,
      },
      {
        line: 3,
        code: 'b();\n  c();',
        codeLine: 11,
        prefixWidths: [5, 5],
        internal: false,
      },
    ]);
  });

  test('behavior: closes a fence only with a marker at least as long', () => {
    const source = [
      '/**',
      ' * @example',
      ' * \x60\x60\x60\x60ts',
      ' * \x60\x60\x60',
      ' * a();',
      ' * \x60\x60\x60\x60',
      ' * \x60\x60\x60ts',
      ' * b();',
      ' * \x60\x60\x60',
      ' */',
      'export const a = 1;',
    ].join('\n');
    expect(extractExamples(source)).toEqual([
      {
        line: 2,
        code: '\x60\x60\x60\na();',
        codeLine: 4,
        prefixWidths: [3, 3],
        internal: false,
      },
      {
        line: 2,
        code: 'b();',
        codeLine: 8,
        prefixWidths: [3],
        internal: false,
      },
    ]);
  });

  test('behavior: reads tilde fences closed by the same character', () => {
    const source = [
      '/**',
      ' * @example',
      ' * ~~~ts',
      ' * \x60\x60\x60',
      ' * a();',
      ' * ~~~~',
      ' * ~~~',
      ' * b();',
      ' * ~~~',
      ' */',
      'export const a = 1;',
    ].join('\n');
    expect(extractExamples(source)).toEqual([
      {
        line: 2,
        code: '\x60\x60\x60\na();',
        codeLine: 4,
        prefixWidths: [3, 3],
        internal: false,
      },
      {
        line: 2,
        code: 'b();',
        codeLine: 8,
        prefixWidths: [3],
        internal: false,
      },
    ]);
  });

  test('behavior: flags an @internal comment', () => {
    const source =
      '/**\n * @internal\n * @example\n * \x60\x60\x60ts\n * a();\n * \x60\x60\x60\n */\nexport const a = 1;';
    expect(extractExamples(source)).toEqual([
      { line: 3, code: 'a();', codeLine: 5, prefixWidths: [3], internal: true },
    ]);
  });

  test('behavior: ignores tag-like text inside a prose fence', () => {
    const source =
      '/**\n * Usage:\n * \x60\x60\x60\n * @example\n * \x60\x60\x60\n * @example\n * \x60\x60\x60ts\n * a();\n * \x60\x60\x60\n */\nexport const a = 1;';
    expect(extractExamples(source).map(({ line, code }) => [line, code])).toEqual([[6, 'a();']]);
  });

  test('behavior: ignores @internal text inside a fence', () => {
    const source =
      '/**\n * @example\n * \x60\x60\x60ts\n * const doc = \x60\n * @internal\n * \x60;\n * \x60\x60\x60\n */\nexport const a = 1;';
    expect(extractExamples(source).map(({ internal }) => internal)).toEqual([false]);
  });

  test('error: SyntaxError on an unclosed fence after a closed one', () => {
    const source =
      '/**\n * @example\n * \x60\x60\x60ts\n * a();\n * \x60\x60\x60\n * \x60\x60\x60ts\n * b();\n */\nexport const a = 1;';
    expect(() => extractExamples(source)).toThrow(
      new SyntaxError('Line 6: the TypeScript fence in the @example at line 2 is never closed.'),
    );
  });

  test.each([
    {
      name: 'a block quote',
      fence: ' * > \x60\x60\x60ts\n * > b(;\n * > \x60\x60\x60',
    },
    {
      name: 'a block quote with a text fence',
      fence: ' * > \x60\x60\x60text\n * > output\n * > \x60\x60\x60',
    },
    { name: 'a quoted list item', fence: ' * > - \x60\x60\x60ts\n * >   b(;' },
    {
      name: 'a list item',
      fence: ' * - \x60\x60\x60ts\n *   b(;\n *   \x60\x60\x60',
    },
    {
      name: 'a numbered list item',
      fence: ' * 1. \x60\x60\x60ts\n *    b(;\n *    \x60\x60\x60',
    },
    {
      name: 'a nested quote whose level ends',
      fence: ' * > > ~~~text\n * >\n * > \x60\x60\x60ts\n * > b(;\n * > \x60\x60\x60',
    },
    {
      name: 'an unclosed fence indented under list text',
      line: 7,
      fence: ' * - item\n *   ~~~text\n *   output\n *\n * \x60\x60\x60ts\n * b(;\n * \x60\x60\x60',
    },
  ])('error: SyntaxError on a fence in $name', ({ fence, line = 6 }) => {
    const source = `/**\n * @example\n * \x60\x60\x60ts\n * a();\n * \x60\x60\x60\n${fence}\n */\nexport const a = 1;`;
    expect(() => extractExamples(source)).toThrow(
      `Line ${line}: this fence is indented or inside a block quote or list item`,
    );
  });

  test.each([
    {
      name: 'at the line start',
      prose: ' * \x60\x60\x60ts\x60\x60\x60 marks TypeScript.',
    },
    {
      name: 'after a list marker',
      prose: ' * - \x60\x60\x60ts\x60\x60\x60 marks TypeScript.',
    },
  ])('behavior: an inline triple-backtick span $name is prose, not a fence', ({ prose }) => {
    const source = `/**\n${prose}\n * @example\n * \x60\x60\x60ts\n * double(1n);\n * \x60\x60\x60\n */\nexport const a = 1;`;
    expect(extractExamples(source)).toEqual([
      expect.objectContaining({ line: 3, code: 'double(1n);', codeLine: 5 }),
    ]);
  });

  test('error: SyntaxError on a fence in a comment without leading stars', () => {
    const source =
      '/**\n  @example\n  \x60\x60\x60ts\n  a();\n  \x60\x60\x60\n  - item\n    ~~~text\n    output\n\n  \x60\x60\x60ts\n  b(;\n  \x60\x60\x60\n */\nexport const a = 1;';
    expect(() => extractExamples(source)).toThrow(
      new SyntaxError(
        "Line 2: this JSDoc line has no leading `*`, so lint can't tell how its fences nest. Start every line of a comment with fences with ` * `.",
      ),
    );
  });

  test.each([
    { name: 'without fences', body: '  Doubles a value.' },
    {
      name: 'with only an inline triple-backtick span',
      body: '  \x60\x60\x60ts\x60\x60\x60 marks TypeScript.',
    },
  ])('behavior: accepts a comment without leading stars $name', ({ body }) => {
    const source = `/**\n${body}\n  @param a - Value.\n */\nexport const a = 1;`;
    expect(extractExamples(source)).toEqual([]);
  });

  test('error: SyntaxError on a list-item fence in the description before an @example', () => {
    const source =
      '/**\n * Steps:\n * 1. \x60\x60\x60ts\n *    setup();\n *    \x60\x60\x60\n * @example\n * \x60\x60\x60ts\n * b(;\n * \x60\x60\x60\n */\nexport const a = 1;';
    expect(() => extractExamples(source)).toThrow(
      new SyntaxError(
        "Line 3: this fence is indented or inside a block quote or list item, so lint can't tell which code is an example. Start it at the beginning of the line.",
      ),
    );
  });

  test('behavior: skips a fence in a block quote in an @internal comment', () => {
    const internal =
      '/**\n * @internal\n * @example\n * > \x60\x60\x60ts\n * > b(;\n * > \x60\x60\x60\n */\nexport const a = 1;';
    expect(() => extractExamples(internal)).not.toThrow();
  });

  test('error: SyntaxError on an unclosed first fence', () => {
    const source = '/**\n * @example\n * \x60\x60\x60ts\n * a();\n */\nexport const a = 1;';
    expect(() => extractExamples(source)).toThrow(SyntaxError);
  });

  test('behavior: skips an unclosed fence in an @internal comment', () => {
    const source =
      '/**\n * @internal\n * @example\n * \x60\x60\x60ts\n * a();\n */\nexport const a = 1;';
    expect(extractExamples(source)).toEqual([
      {
        line: 3,
        code: undefined,
        codeLine: undefined,
        prefixWidths: [],
        internal: true,
      },
    ]);
  });

  test("behavior: reads the language from the first word of a fence's info string", () => {
    const source =
      '/**\n * @example\n * \x60\x60\x60ts\n * a();\n * \x60\x60\x60\n * \x60\x60\x60ts title="b.ts"\n * b();\n * \x60\x60\x60\n */\nexport const a = 1;';
    expect(extractExamples(source).map(({ line, code }) => [line, code])).toEqual([
      [2, 'a();'],
      [2, 'b();'],
    ]);
  });

  test('behavior: reports an @example without a fenced block', () => {
    const source = '/**\n * @example\n * a();\n */\nexport const a = 1;';
    expect(extractExamples(source)).toEqual([
      {
        line: 2,
        code: undefined,
        codeLine: undefined,
        prefixWidths: [],
        internal: false,
      },
    ]);
  });
});

describe('needsClient', () => {
  test('default', () => {
    expect(needsClient('const x = await fetchMarket(id, client);')).toBe(true);
    expect(needsClient('MathLib.wMulDown(1n, 2n);')).toBe(false);
    expect(needsClient('const value = await Time.wait(10, "ready");')).toBe(false);
  });

  test('behavior: ignores the word in a string or a comment', () => {
    expect(needsClient('const value = "client"; // "client"')).toBe(false);
  });

  test('behavior: ignores an object key or a property named client', () => {
    expect(needsClient('const config = { client: "browser" };\nconfig.client;')).toBe(false);
    expect(
      needsClient(
        'class Config {\n  client() {\n    return "browser";\n  }\n  static client = "app";\n}',
      ),
    ).toBe(false);
    expect(needsClient('const { client } = clients;')).toBe(true);
    expect(needsClient('const c = { client };')).toBe(true);
  });
});

describe('compileExample', () => {
  test('default', async () => {
    const code = 'import { one } from "m";\n\nconsole.log(one); // 1n';
    expect(compileExample(code).checks).toBe(1);
    expect(await run(code)).toEqual([[1n, 1n]]);
  });

  test('behavior: checks every comparison of a comment line', async () => {
    const code =
      'import { one, two as double } from "m";\nconst x = double();\n// x === 2n; one === 1n';
    expect(await run(code)).toEqual([
      [2n, 2n],
      [1n, 1n],
    ]);
  });

  test('behavior: checks a value after a declaration or an expression', async () => {
    const code = 'import { one, two } from "m";\nconst x = two(); // 2n\none;\n// 1n';
    expect(await run(code)).toEqual([
      [2n, 2n],
      [1n, 1n],
    ]);
  });

  test('behavior: checks a documented undefined', async () => {
    expect(await run('console.log(undefined); // undefined')).toEqual([[undefined, undefined]]);
  });

  test('error: SyntaxError for a template value followed by prose on the line after a log', async () => {
    await expect(
      run('import { one } from "m";\nconsole.log(one);\n// `ready` after the timer'),
    ).rejects.toBeInstanceOf(SyntaxError);
  });

  test('behavior: checks a next-line value that holds a colon', async () => {
    expect(
      await run('console.log("12:30");\n// "12:30"\nconsole.log({ count: 1 });\n// { count: 1 }'),
    ).toEqual([
      ['12:30', '12:30'],
      [{ count: 1 }, { count: 1 }],
    ]);
  });

  test('behavior: checks a next-line comparison that holds a colon', async () => {
    expect(await run('const t = "12:30";\nconsole.log(t);\n// t === "12:30"')).toEqual([
      ['12:30', '12:30'],
    ]);
  });

  test('error: SyntaxError for a labeled output on the line after a log', async () => {
    await expect(
      run('import { one } from "m";\nconsole.log("one:", one);\n// one: 2n'),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(
      run('import { one } from "m";\nconsole.log(one);\n// one: 2n'),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(
      run('import { one } from "m";\nconsole.log(one);\n// Output: "ready" after the timer'),
    ).rejects.toBeInstanceOf(SyntaxError);
  });

  test("error: SyntaxError for an unused import the module doesn't export", async () => {
    await expect(
      run('import { one, three } from "m";\nconsole.log(one); // 1n'),
    ).rejects.toBeInstanceOf(SyntaxError);
  });

  test("error: SyntaxError for a default import the module doesn't export", async () => {
    await expect(
      run('import m, { one } from "m";\nconsole.log(one); // 1n'),
    ).rejects.toBeInstanceOf(SyntaxError);
  });

  test('error: SyntaxError for a malformed value comment in code that never runs', () => {
    expect(() => compileExample('const f = () => {\n  // 1n and more\n};')).toThrow(SyntaxError);
  });

  test('behavior: compares strings that hold ; or ===', async () => {
    const code = 'const x = "a;b";\nconst y = "a===b";\n// x === "a;b"; y === "a===b"';
    expect(await run(code)).toEqual([
      ['a;b', 'a;b'],
      ['a===b', 'a===b'],
    ]);
  });

  test('behavior: pairs a next-line value on a CRLF checkout', async () => {
    expect(await run('import { two } from "m";\r\nconst x = two();\r\n// 2n')).toEqual([[2n, 2n]]);
    expect(
      extractExamples(
        '/**\r\n * @example\r\n * \x60\x60\x60ts\r\n * a();\r\n * \x60\x60\x60\r\n */',
      ),
    ).toEqual([
      {
        line: 2,
        code: 'a();',
        codeLine: 4,
        prefixWidths: [3],
        internal: false,
      },
    ]);
  });

  test('behavior: leaves prose inside a documented statement to its check', async () => {
    const code = 'import { two } from "m";\nconst x = two(\n  // no argument\n);\n// 2n';
    expect(await run(code)).toEqual([[2n, 2n]]);
  });

  test('error: SyntaxError for a value comment inside a documented statement', () => {
    for (const inner of ['// 1n and more', '// x === 1n'])
      expect(() =>
        compileExample(`import { two } from "m";\nconst x = two(\n  ${inner}\n);\n// 2n`),
      ).toThrow(SyntaxError);
  });

  test('error: SyntaxError for a value comment below the top level', () => {
    for (const code of [
      'try {\n  // 1n === 2n\n} catch {}',
      'for (const x of [1n, 1n]) {\n  x; // 1n\n}',
      'const f = () => {\n  // 1n === 1n\n};',
    ])
      expect(() => compileExample(code)).toThrow(SyntaxError);
  });

  test('behavior: runs in strict mode, like an ES module', async () => {
    await expect(run('const x = Object.freeze({ n: 1 });\nx.n = 2;')).rejects.toBeInstanceOf(
      TypeError,
    );
  });

  test('error: SyntaxError for a bare import of an unknown module', async () => {
    await expect(run('import "unknown";\nconst x = 1;')).rejects.toBeInstanceOf(SyntaxError);
    expect(await run('import "m";\nconsole.log(1n); // 1n')).toEqual([[1n, 1n]]);
  });

  test('behavior: evaluates a documented expression once', async () => {
    expect(await run('let n = 0;\n++n; // 1')).toEqual([[1, 1]]);
  });

  test('behavior: keeps a declaration without a semicolon', async () => {
    expect(await run('import { two } from "m";\nconst x = two()\n// 2n')).toEqual([[2n, 2n]]);
  });

  test('behavior: runs a client-free async example', async () => {
    const code = 'import { two } from "m";\nconst x = await Promise.resolve(two()); // 2n';
    expect(await run(code)).toEqual([[2n, 2n]]);
    await expect(run('await Promise.reject(new RangeError("rejected"));')).rejects.toBeInstanceOf(
      RangeError,
    );
  });

  test('behavior: keeps statements between a log and its comment', async () => {
    await expect(
      run('import { one } from "m";\nconsole.log(one); JSON.parse("x"); // 1n'),
    ).rejects.toBeInstanceOf(SyntaxError);
  });

  test("behavior: leaves a type comment on a log's line to the typechecker", async () => {
    expect(
      await run('import { one } from "m";\nconsole.log(one); // one satisfies bigint'),
    ).toEqual([]);
  });

  test('behavior: leaves a type comment that holds === to the typechecker', async () => {
    expect(
      await run('import { one } from "m";\nconsole.log(one); // one satisfies "a===b"'),
    ).toEqual([]);
    expect(await run('import { one } from "m";\nconst x = one;\n\n// x satisfies "a===b"')).toEqual(
      [],
    );
  });

  test('behavior: leaves type comments and prose to the typechecker', async () => {
    const code =
      'import type { T } from "m";\nconst x: bigint = 1n;\n// x satisfies bigint\n// { x } satisfies { x: bigint }\n// Returns one.';
    expect(compileExample(code).checks).toBe(0);
    expect(await run(code)).toEqual([]);
  });

  test('behavior: constructs a top-level thrown error without throwing it', async () => {
    await expect(run("throw new RangeError('shown');")).resolves.toEqual([]);
  });

  test('behavior: reports a documented value that differs', async () => {
    expect(await run('import { one } from "m";\nconsole.log(one); // 2n')).toEqual([[1n, 2n]]);
  });

  test('error: SyntaxError', async () => {
    await expect(
      run('import { one } from "m";\nconsole.log(one); // about one'),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(run('import { one } from "m";\none;\n\n// 1n')).rejects.toBeInstanceOf(
      SyntaxError,
    );
    await expect(
      run('import { one } from "m";\nconst x = one; // 1n when the locale is en-US'),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(
      run('import { one } from "m";\nconsole.log(one); // one === 1n'),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(
      run('import { one } from "m";\nconsole.log("one:", one); // one: 2n'),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(
      run('import { one } from "m";\nconsole.log(...[one]); // 2n'),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(run('import { one } from "m";\none; // one === 1n')).rejects.toBeInstanceOf(
      SyntaxError,
    );
    await expect(
      run('import { one } from "m";\nconst n = one;\n\n// 1n when the input satisfies the minimum'),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(run('const x = 1;\n// x === 1 and more')).rejects.toBeInstanceOf(SyntaxError);
  });
});

describe('sourceFiles', () => {
  test('default', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jsdoc-examples-'));
    try {
      mkdirSync(join(dir, 'nested'));
      mkdirSync(join(dir, 'test'));
      for (const name of [
        'a.ts',
        'b.mts',
        'c.cts',
        'nested/d.ts',
        'a.test.ts',
        'b.test.mts',
        'c.test.cts',
        'a.d.ts',
        'b.d.mts',
        'c.d.cts',
        'e.js',
        'test/f.ts',
      ])
        writeFileSync(join(dir, name), '');

      expect([...sourceFiles(dir)].map((path) => relative(dir, path)).sort()).toEqual([
        'a.ts',
        'b.mts',
        'c.cts',
        join('nested', 'd.ts'),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
