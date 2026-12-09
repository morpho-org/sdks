import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseSync } from 'vite';

interface AstNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

const isNode = (value: unknown): value is AstNode =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { type?: unknown }).type === 'string';

const keyName = (key: unknown): string | undefined => {
  if (!isNode(key)) return undefined;
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  if (key.type === 'Identifier' && typeof key.name === 'string') return key.name;
  return undefined;
};

/**
 * Returns the dotted path of every object key that appears twice in the same JSON or JSONC object.
 * `JSON.parse` silently keeps the last duplicate, so a repeated key drops the earlier value. The
 * source is parsed as a JavaScript expression, which accepts JSONC comments and trailing commas.
 *
 * @param source - The JSON or JSONC text.
 * @param file - The file name used in parse error messages.
 * @returns The duplicated key paths, such as `include` or `compilerOptions.paths`, in source order.
 * @throws {Error} When the source is not a valid JSON or JSONC document.
 * @example findDuplicateKeys('{"a": 1, "a": 2}', 'x.json'); // ['a']
 */
export const findDuplicateKeys = (source: string, file: string): string[] => {
  const { program, errors } = parseSync(`${file}.ts`, `(${source}\n)`, { lang: 'ts' });
  if (errors.length > 0) throw new Error(`Could not parse ${file}: ${errors[0]?.message}`);
  const duplicates: string[] = [];
  const visit = (node: unknown, path: readonly string[]): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, [...path, String(index)]));
      return;
    }
    if (!isNode(node)) return;
    if (node.type === 'ObjectExpression' && Array.isArray(node.properties)) {
      const seen = new Set<string>();
      for (const property of node.properties) {
        if (!isNode(property)) continue;
        const name = keyName(property.key);
        if (name === undefined) continue;
        if (seen.has(name)) duplicates.push([...path, name].join('.'));
        seen.add(name);
        visit(property.value, [...path, name]);
      }
      return;
    }
    if (node.type === 'ArrayExpression' && Array.isArray(node.elements)) {
      visit(node.elements, path);
      return;
    }
    for (const [field, value] of Object.entries(node)) {
      if (field !== 'type') visit(value, path);
    }
  };
  visit(program.body[0], []);
  return duplicates;
};

/**
 * Picks the JSON and JSONC files named on the command line, so lint-staged and scoped agent
 * checks can lint only the files they touched. Flags such as `--no-error-on-unmatched-pattern`
 * are ignored, and paths with other extensions or that no longer exist (deleted in the diff
 * being checked) are dropped.
 *
 * @param args - Command-line arguments after the script path.
 * @param exists - Reports whether a path is still on disk.
 * @returns The JSON and JSONC paths to check, or `undefined` when no path was given, which means
 * every tracked JSON and JSONC file.
 * @example jsonFilesFromArgs(['a.json', 'b.ts', '--no-error-on-unmatched-pattern'], existsSync); // ['a.json']
 */
export const jsonFilesFromArgs = (
  args: readonly string[],
  exists: (path: string) => boolean,
): string[] | undefined => {
  const paths = args.filter((arg) => !arg.startsWith('--'));
  if (paths.length === 0) return undefined;
  return paths.filter((path) => /\.jsonc?$/.test(path) && exists(path));
};

const main = (): void => {
  const cwd = process.cwd();
  const scoped = jsonFilesFromArgs(process.argv.slice(2), existsSync);
  const listTracked = (): string[] => {
    // Scan from the repository root so a run from a subdirectory still covers every tracked file.
    // Strip only Git's newline: a checkout directory's name may end in a space.
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
    }).replace(/\n$/, '');
    // `-z` keeps names Git would otherwise quote, such as non-ASCII ones, byte for byte.
    return (
      execFileSync('git', ['ls-files', '-z', '*.json', '*.jsonc'], { cwd: root, encoding: 'utf8' })
        .split('\0')
        .filter((file) => file !== '')
        .map((file) => resolve(root, file))
        // `git ls-files` reads the index, which still lists a tracked file deleted but not staged.
        .filter((file) => existsSync(file))
    );
  };
  const files = scoped?.map((file) => resolve(cwd, file)) ?? listTracked();
  const errors = files.flatMap((file) =>
    findDuplicateKeys(readFileSync(file, 'utf-8'), file).map(
      (key) =>
        `${file}: duplicate key "${key}". Remove one of the entries; JSON.parse keeps only the last.`,
    ),
  );
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    process.exit(1);
  }
  console.log(`No duplicate keys in ${files.length} JSON files.`);
};

if (import.meta.main) main();
