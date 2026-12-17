import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const cli = fileURLToPath(new URL('./bin/oxlint', import.meta.resolve('oxlint/package.json')));
const config = new URL('../../.oxlintrc.json', import.meta.url);
const addressConfig = new URL('../../.oxlintrc.address.json', import.meta.url);
const packageJson = new URL('../../package.json', import.meta.url);
const baselineConfig = fileURLToPath(
  new URL('../../node_modules/@morpho-org/lint-config/src/oxlint.jsonc', import.meta.url),
);
const plugin = fileURLToPath(new URL('./oxlint-plugin.ts', import.meta.url));
const address = '0x52908400098527886E0F7030069857D2E4169EE7';

let cwd: string;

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

  test('allows public subpaths, type imports, async requirements and test fixtures', () => {
    mkdirSync(join(cwd, action), { recursive: true });
    mkdirSync(join(cwd, action, '../requirements'));
    writeFileSync(
      join(cwd, action, 'local.ts'),
      'try { throw Error("bad input"); } catch (error) { console.warn(error); }',
    );
    writeFileSync(
      join(cwd, action, 'build.ts'),
      "import type { T } from '../../entities/index.js'; export * from '@morpho-org/morpho-ts/abis'; export const build = (x: T) => x;",
    );
    for (const file of ['build.test.ts', '../requirements/read.ts']) {
      writeFileSync(
        join(cwd, action, file),
        "import 'viem/actions'; export const read = async () => Date.now();",
      );
    }
    const result = lint('packages');
    expect(result.status, result.stdout + result.stderr).toBe(0);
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
