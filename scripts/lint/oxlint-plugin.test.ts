import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const cli = fileURLToPath(new URL('./bin/oxlint', import.meta.resolve('oxlint/package.json')));
const config = new URL('../../.oxlintrc.json', import.meta.url);
const addressConfig = new URL('../../.oxlintrc.address.json', import.meta.url);
const clockReads = new URL('./clock-reads.json', import.meta.url);
const packageJson = new URL('../../package.json', import.meta.url);
const baselineConfig = fileURLToPath(
  new URL('../../node_modules/@morpho-org/lint-config/src/oxlint.jsonc', import.meta.url),
);
const plugin = fileURLToPath(new URL('./oxlint-plugin.ts', import.meta.url));
const address = '0x52908400098527886E0F7030069857D2E4169EE7';

let cwd: string;

const writeClockReads = (lists: { ioFiles?: object; existingReads?: object }) => {
  mkdirSync(join(cwd, 'scripts/lint'), { recursive: true });
  writeFileSync(
    join(cwd, 'scripts/lint/clock-reads.json'),
    JSON.stringify({ ioFiles: {}, existingReads: {}, ...lists }),
  );
};

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'sdk-address-lint-'));
  writeFileSync(
    join(cwd, '.oxlintrc.json'),
    readFileSync(config, 'utf8')
      .replace(
        '"./node_modules/@morpho-org/lint-config/src/oxlint.jsonc"',
        JSON.stringify(baselineConfig),
      )
      .replace('"./scripts/lint/oxlint-plugin.ts"', JSON.stringify(plugin)),
  );
  writeClockReads({});
  writeFileSync(
    join(cwd, '.oxlintrc.address.json'),
    readFileSync(addressConfig, 'utf8').replace(
      '"./scripts/lint/oxlint-plugin.ts"',
      JSON.stringify(plugin),
    ),
  );
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

const lintWith = (configFile: string, ...args: string[]) =>
  spawnSync(process.execPath, [cli, '-c', configFile, ...args], {
    cwd,
    encoding: 'utf8',
  });

const lint = (...args: string[]) => lintWith('.oxlintrc.json', ...args);

describe.sequential('SDK boundaries', () => {
  const action = 'packages/morpho-sdk/src/actions/blue';

  test.each([
    ["import 'react/jsx-runtime';", 'no-restricted-imports'],
    ["export * from '@morpho-org/blue-sdk/src/market';", 'no-restricted-imports'],
    ["import 'viem/actions';", 'pure-action'],
    ["import '../../entities/blue/index.js';", 'pure-action'],
    ['export const run = async () => 1;', 'pure-action'],
    ['export async function build() {}', 'pure-action'],
    ['export const clock = Date.now();', 'no-restricted-globals'],
    ['export const request = fetch("/");', 'no-restricted-globals'],
    ['throw new Error("invalid");', 'named-error'],
    ['throw Error("invalid");', 'named-error'],
    ['try { [1].map(() => { throw Error("invalid"); }); } catch {}', 'named-error'],
    ['try {} catch { throw Error("invalid"); }', 'named-error'],
    ['export const value = Math.random();', 'no-restricted-properties'],
  ])('rejects %s', (source, rule) => {
    mkdirSync(join(cwd, action), { recursive: true });
    writeFileSync(join(cwd, action, 'build.ts'), source);
    const result = lint(action);
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain(rule);
  });

  test.each([
    ['packages/morpho-sdk/src/actions/requirements/encode', 'export const read = async () => 1;'],
    ['packages/morpho-sdk/src/helpers', 'export const read = async () => 1;'],
    ['packages/morpho-sdk/src/helpers', "import 'viem/actions';"],
  ])('exempts only named files from pure-action: %s, %s', (dir, source) => {
    const named = dir.endsWith('helpers') ? 'signAndVerifyTypedData.ts' : 'encodeErc20Permit.ts';
    mkdirSync(join(cwd, dir), { recursive: true });
    writeFileSync(join(cwd, dir, named), source);
    writeFileSync(join(cwd, dir, 'other.ts'), source);
    expect(lint(join(dir, named)).status).toBe(0);
    const result = lint(join(dir, 'other.ts'));
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain('pure-action');
  });

  test('allows public subpaths, type imports, async requirements and test fixtures', () => {
    mkdirSync(join(cwd, action), { recursive: true });
    writeFileSync(
      join(cwd, action, 'local.ts'),
      'try { throw Error("bad input"); } catch (error) { console.warn(error); }',
    );
    writeFileSync(
      join(cwd, action, 'build.ts'),
      "import type { T } from '../../entities/index.js'; export * from '@morpho-org/morpho-ts/abis'; export const build = (x: T) => x;",
    );
    writeFileSync(
      join(cwd, action, 'build.test.ts'),
      "import 'viem/actions'; export const read = async () => Date.now();",
    );
    const requirements = 'packages/morpho-sdk/src/actions/requirements/blue';
    mkdirSync(join(cwd, requirements), { recursive: true });
    writeFileSync(
      join(cwd, requirements, 'getLeverageRequirements.ts'),
      "import 'viem/actions'; export const read = async () => 1;",
    );
    const result = lint('packages');
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });
});

describe.sequential('no-clock-read', () => {
  const file = 'packages/morpho-sdk/src/transactionPlan/plan.ts';
  const importTime = "import { Time } from '@morpho-org/morpho-ts';";
  const twoReads = `${importTime}
export class Plan {
  build(now = Time.timestamp()) {
    return { getRequirements: () => now + Time.timestamp() };
  }
}`;
  const lintSource = (source: string, path = file) => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), source);
    return lint(path);
  };

  test.each([
    `${importTime} export const run = (now = Time.timestamp()) => now;`,
    `${importTime} export const run = (p: { now?: bigint }) => p.now ?? Time.timestamp();`,
    `${importTime} export const run = ({ now = Time.timestamp() }) => now;`,
    `${importTime} export const run = () => [0n].map(Time.timestamp);`,
    `${importTime} export const run = () => Time['timestamp']();`,
    `${importTime} const { timestamp } = Time; export const run = () => timestamp();`,
    "import { Time as T } from '@morpho-org/morpho-ts'; export const run = () => T.timestamp();",
    "import * as ts from '@morpho-org/morpho-ts'; export const run = () => ts.Time.timestamp();",
    `${importTime} export const run = ({ timestamp } = Time) => timestamp();`,
    `${importTime} let read; ({ timestamp: read } = Time); export const run = read;`,
    'export const run = ({ now } = Date) => now();',
    'export function toString() { return Date.now(); }',
    'export const run = (sdk: { Time: { timestamp(): bigint } }) => sdk.Time.timestamp();',
    'export const run = () => Date.now();',
    'export const run = () => new Date();',
    'export const run = () => Date();',
    'export const run = () => globalThis.Date.now();',
    'export const run = () => performance.now();',
  ])('rejects %s', (source) => {
    const result = lintSource(source);
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain('no-clock-read');
  });

  test('allows durations, dates built from a given time and local names', () => {
    const result = lintSource(
      `${importTime}
export const deadline = (now: bigint) => now + Time.s.from.h(2n);
export const iso = (now: number) => new Date(now * 1000).toISOString();
export const local = (Date: { now(): bigint }) => Date.now();`,
    );
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });

  describe.each(['helpers', 'actions/requirements'])('in morpho-sdk/src/%s', (folder) => {
    const path = `packages/morpho-sdk/src/${folder}/date.ts`;

    test('allows a date built from a given time', () => {
      const result = lintSource(
        'export const iso = (now: number) => new Date(now * 1000).toISOString();',
        path,
      );
      expect(result.status, result.stdout + result.stderr).toBe(0);
    });

    test.each(['Date.now()', 'new Date()', 'Date()'])('rejects %s', (read) => {
      const result = lintSource(`export const run = () => ${read};`, path);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('no-clock-read');
    });

    test.each(['fetch("/")', 'performance.now()', 'crypto.randomUUID()'])(
      'keeps the ban on %s',
      (call) => {
        const result = lintSource(`export const run = () => ${call};`, path);
        expect(result.status).toBe(1);
        expect(result.stdout).toContain('no-restricted-globals');
      },
    );
  });

  test('keeps the Date ban in the other action files', () => {
    const result = lintSource(
      'export const iso = (now: number) => new Date(now * 1000).toISOString();',
      'packages/morpho-sdk/src/actions/blue/date.ts',
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('no-restricted-globals');
  });

  test.each([
    'packages/blue-sdk/src/math.ts',
    'packages/blue-sdk-viem/src/encode.ts',
    'packages/midnight-sdk/src/encode.ts',
    'packages/morpho-sdk/src/helpers/pure.ts',
    'packages/new-package/src/build.ts',
    'packages/wdk-protocol-lending-morpho-evm/src/build.ts',
  ])('covers %s', (path) => {
    expect(lintSource('export const run = () => Date.now();', path).stdout).toContain(
      'no-clock-read',
    );
  });

  test('allows exactly the reads listed for each function', () => {
    writeClockReads({
      existingReads: { [file]: { 'Plan.build': 1, 'Plan.build.getRequirements': 1 } },
    });
    const listed = lintSource(twoReads);
    expect(listed.status, listed.stdout + listed.stderr).toBe(0);

    const added = lintSource(
      twoReads.replace('return {', 'const at = Time.timestamp(); return { at,'),
    );
    expect(added.status).toBe(1);
    expect(added.stdout).toContain('"Plan.build" reads it 2 time(s)');
    expect(added.stdout).not.toContain('"Plan.build.getRequirements"');
  });

  test('rejects a listed read that no longer exists', () => {
    writeClockReads({ existingReads: { [file]: { 'Plan.build': 1 } } });
    const result = lintSource('export class Plan {}');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Lower or remove its entry');
  });

  test.each([
    [
      { existingReads: { [file]: { 'Plan.build': 'Predates the rule.' } } },
      'must be a positive number of reads',
    ],
    [{ existingReads: { [file]: { 'Plan.build': 0 } } }, 'must be a positive number of reads'],
    [{ existingReads: { [file]: { 'Plan.build': 1.5 } } }, 'must be a positive number of reads'],
    [{ existingReads: { [file]: 'Predates the rule.' } }, 'must be a positive number of reads'],
    [{ ioFiles: { [file]: ' ' } }, 'a reason'],
    [{ ioFiles: { [file]: 1 } }, 'a reason'],
  ])('rejects the malformed list %j', (lists, message) => {
    writeClockReads(lists);
    const result = lintSource(twoReads);
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout + result.stderr).toContain(message);
  });

  test('exempts a file only when it is named', () => {
    writeClockReads({ ioFiles: { [file]: 'Reason.' } });
    expect(lintSource(twoReads).status).toBe(0);
    expect(lintSource(twoReads, file.replace('plan.ts', 'other.ts')).status).toBe(1);
  });

  test('lists only files that exist', () => {
    const { ioFiles, existingReads } = JSON.parse(readFileSync(clockReads, 'utf8')) as {
      ioFiles: Record<string, string>;
      existingReads: Record<string, Record<string, number>>;
    };
    const missing = [...Object.keys(ioFiles), ...Object.keys(existingReads)].filter(
      (path) => !existsSync(new URL(`../../${path}`, import.meta.url)),
    );
    expect(missing).toEqual([]);
  });
});

describe.sequential('checksum-address', () => {
  test('reports address casing without changing the file, then fixes only the address ranges', () => {
    const lower = address.toLowerCase();
    const upperPrefix = address.replace('0x', '0X');
    const longerHex = `${lower}00`;
    const source = `\uFEFF// 📦 ${lower}\r\nexport const address = \`${upperPrefix}\`;\r\n// ${address} ${longerHex}\r\n`;
    const file = join(cwd, 'address.ts');
    writeFileSync(file, source);

    const check = lint('address.ts');
    expect(check.status, check.stdout + check.stderr).toBe(1);
    expect(check.stdout.match(/morpho-sdk\(checksum-address\)/g)).toHaveLength(2);
    expect(readFileSync(file, 'utf8')).toBe(source);

    const fix = lint('--fix', 'address.ts');
    expect(fix.status, fix.stdout + fix.stderr).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(
      source.replace(lower, address).replace(upperPrefix, address),
    );
    expect(lint('address.ts').status).toBe(0);
  });

  test('scoped fixes leave other source files and ignored output alone', () => {
    const source = `export const address = "${address.toLowerCase()}";\n`;
    mkdirSync(join(cwd, 'lib'));
    writeFileSync(join(cwd, 'staged.js'), source);
    writeFileSync(join(cwd, 'unstaged.js'), source);
    writeFileSync(join(cwd, 'lib/ignored.js'), source);

    const fix = lint('--fix', 'staged.js', 'lib/ignored.js');
    expect(fix.status, fix.stdout + fix.stderr).toBe(0);
    expect(readFileSync(join(cwd, 'staged.js'), 'utf8')).toContain(address);
    expect(readFileSync(join(cwd, 'unstaged.js'), 'utf8')).toBe(source);
    expect(readFileSync(join(cwd, 'lib/ignored.js'), 'utf8')).toBe(source);
  });
});

describe.sequential('lint:address', () => {
  test('runs the checksum-only config', () => {
    const { scripts } = JSON.parse(readFileSync(packageJson, 'utf8')) as {
      scripts: Record<string, string>;
    };

    expect(scripts['lint:address']).toBe('oxlint -c .oxlintrc.address.json');
  });

  test('fixes only address checksums and leaves other fixable violations alone', () => {
    const source = `export const address = "${address.toLowerCase()}";\nexport function pick(flag: boolean) {\n  if (flag) {\n    return 1;\n  } else {\n    return 2;\n  }\n}\n`;
    const file = join(cwd, 'address.ts');
    writeFileSync(file, source);

    const fix = lintWith('.oxlintrc.address.json', '--fix', 'address.ts');
    expect(fix.status, fix.stdout + fix.stderr).toBe(0);
    const fixed = source.replace(address.toLowerCase(), address);
    expect(readFileSync(file, 'utf8')).toBe(fixed);

    lint('--fix', 'address.ts');
    expect(readFileSync(file, 'utf8')).not.toBe(fixed);
  });
});
