import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';

import { isGoModulePackage } from '../paths.ts';
import { isMain } from '../workflow.ts';
import { extractExamples, type JsdocExample, sourceFiles } from './examples.ts';

/**
 * Where an example module's code comes from: its source file relative to the repository root, the source
 * line of its first code line, and the width of the JSDoc prefix stripped from each code line.
 */
export interface ExampleOrigin {
  readonly source: string;
  readonly codeLine: number;
  readonly prefixWidths: readonly number[];
}

/** One example to typecheck: the workspace package it documents, its code and where that code comes from. */
export interface ExampleInput extends ExampleOrigin {
  readonly pkg: string;
  readonly code: string;
}

/** The fields of a workspace `package.json` that decide how its imports resolve. */
export interface WorkspaceManifest {
  readonly name: string;
  readonly main?: string;
  readonly exports?: Readonly<Record<string, string>>;
}

const SUPPRESSION = /^[\s*/]*@ts-(nocheck|ignore|expect-error)\b/;
const DIAGNOSTIC = /^(\S+?\.ts)\((\d+),(\d+)\): (.*)$/;
const AUGMENTATION =
  /\/augment\b|\bdeclare(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)+(?:module|global)\b|^\s*\/\/\/\s*<reference\b/m;

/**
 * Names the module an example is written to. The example's index keeps names unique, since two source paths
 * can flatten to the same text; the source file and the line of its first code line keep them readable.
 * Each example is its own module, so top-level `await` works and names never clash across examples.
 */
export const exampleModuleName = ({
  index,
  source,
  line,
}: {
  readonly index: number;
  readonly source: string;
  readonly line: number;
}): string => `${index}.${source.replace(/\.ts$/, '').replaceAll(/[\\/]/g, '__')}.L${line}.ts`;

/**
 * Whether an example imports a module augmentation (an `/augment` path), declares one, or adds types with a
 * `/// <reference>` line. Augmentations and references are global to a TypeScript program, so such an
 * example is typechecked in its own program: an example that uses an augmented member or a referenced
 * global without importing it then fails.
 */
export const isAugmenting = (code: string): boolean => AUGMENTATION.test(code);

/**
 * Maps a workspace package and each of its subpath exports to its source files, as tsconfig `paths`.
 * A package without `exports` maps its name to its `main` entry.
 */
export const workspacePaths = (
  packages: readonly {
    readonly dir: string;
    readonly manifest: WorkspaceManifest;
  }[],
): Record<string, string[]> =>
  Object.fromEntries(
    packages.flatMap(({ dir, manifest }) =>
      Object.entries(manifest.exports ?? (manifest.main ? { '.': manifest.main } : {})).map(
        ([subpath, target]) => [`${manifest.name}${subpath.slice(1)}`, [join(dir, target)]],
      ),
    ),
  );

// Exempt from root AGENTS.md §1–§9 until they adopt them, so neither typechecked nor mapped:
// docs/EXCEPTIONS.md, "viem-dlc house rules".
const EXEMPT = ['viem-dlc'];

/**
 * Names the TypeScript workspace packages under `root/packages`: its directories that hold a
 * `package.json`, except Go module packages.
 */
export const workspacePackages = (root: string): string[] =>
  readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        existsSync(join(root, 'packages', entry.name, 'package.json')) &&
        !isGoModulePackage(join(root, 'packages', entry.name)),
    )
    .map(({ name }) => name);

/** The workspace packages whose examples are typechecked: all but those {@link EXEMPT} names. */
const checkedPackages = (root: string): string[] =>
  workspacePackages(root).filter((name) => !EXEMPT.includes(name));

/**
 * Rewrites `module.ts(line,column): message` diagnostics from TypeScript's plain output so a diagnostic in
 * an example module points at its JSDoc source position, `packages/<pkg>/src/<file>.ts:<line>:<column>`.
 * Other lines pass through unchanged.
 */
export const mapDiagnostics = (
  output: string,
  origins: ReadonlyMap<string, ExampleOrigin>,
): string[] =>
  output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [, file = '', row = '', column = '', message = ''] = DIAGNOSTIC.exec(line) ?? [];
      const origin = origins.get(file);
      if (!origin) return line;
      const index = Number(row) - 1;
      const sourceColumn = Number(column) + (origin.prefixWidths[index] ?? 0);
      return `${origin.source}:${origin.codeLine + index}:${sourceColumn} (${file}): ${message}`;
    });

const run = (
  [command = '', ...args]: readonly string[],
  cwd: string,
): Promise<{
  status: number | null;
  signal: NodeJS.Signals | null;
  output: string;
}> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('close', (status, signal) => resolve({ status, signal, output }));
  });

/**
 * Typechecks each example as its own module with the repository's TypeScript: `@morpho-org/*` imports resolve
 * to the workspace sources, and other imports from the example's package `node_modules`, then the root's.
 * Examples share one program, except examples that augment modules, which each get their own.
 *
 * @param params.root - The repository root.
 * @param params.examples - The examples to typecheck.
 * @param params.tsc - Optional command that runs TypeScript, `node_modules/.bin/tsc` by default.
 * @returns The diagnostics mapped to their JSDoc source positions, or the exit of a program that failed
 *   without a diagnostic, after one error per `@ts-` suppression comment (`nocheck`, `ignore` or `expect-error`),
 *   which would silence the check; empty when every example typechecks.
 */
export const typecheckExamples = async ({
  root,
  examples,
  tsc = [join(root, 'node_modules', '.bin', 'tsc')],
}: {
  readonly root: string;
  readonly examples: readonly ExampleInput[];
  readonly tsc?: readonly string[];
}): Promise<string[]> => {
  const suppressed = examples.flatMap(({ source, codeLine, code }) =>
    parseSync('example.ts', code).comments.flatMap(({ value, start }) => {
      const directive = SUPPRESSION.exec(value)?.[1];
      if (directive === undefined) return [];
      const line = codeLine + code.slice(0, start).split('\n').length - 1;
      return [
        `${source}:${line}: \`@ts-${directive}\` turns off the typecheck of this example. Remove it and fix the type error.`,
      ];
    }),
  );
  const packagesDir = join(root, 'packages');
  const packages = checkedPackages(root).map((name) => ({
    name,
    dir: join(packagesDir, name),
    manifest: JSON.parse(
      readFileSync(join(packagesDir, name, 'package.json'), 'utf8'),
    ) as WorkspaceManifest,
  }));
  const dir = mkdtempSync(join(tmpdir(), 'jsdoc-examples-'));
  try {
    for (const { name, dir: packageDir } of packages) {
      mkdirSync(join(dir, name));
      if (existsSync(join(packageDir, 'node_modules')))
        symlinkSync(join(packageDir, 'node_modules'), join(dir, name, 'node_modules'), 'dir');
    }
    writeFileSync(join(dir, 'package.json'), '{ "type": "module" }\n');
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
    const origins = new Map<string, ExampleOrigin>();
    const shared: string[] = [];
    const isolated: string[][] = [];
    for (const [index, example] of examples.entries()) {
      const file = join(
        example.pkg,
        exampleModuleName({
          index,
          source: example.source,
          line: example.codeLine,
        }),
      );
      writeFileSync(join(dir, file), `${example.code}\n`);
      origins.set(file, example);
      if (isAugmenting(example.code)) isolated.push([file]);
      else shared.push(file);
    }
    const projects = [shared, ...isolated]
      .filter((files) => files.length > 0)
      .map((files, index) => {
        const project = `tsconfig.${index}.json`;
        writeFileSync(
          join(dir, project),
          JSON.stringify({
            extends: join(root, 'tsconfig.json'),
            compilerOptions: {
              noEmit: true,
              declaration: false,
              types: ['node'],
              paths: workspacePaths(packages),
            },
            files,
          }),
        );
        return project;
      });
    const results = await Promise.all(
      projects.map(async (project) => ({
        project,
        ...(await run([...tsc, '-p', project, '--pretty', 'false'], dir)),
      })),
    );
    return [
      ...suppressed,
      ...results.flatMap(({ project, status, signal, output }) => {
        if (status === 0) return [];
        const diagnostics = mapDiagnostics(output, origins);
        return diagnostics.length > 0
          ? diagnostics
          : [`tsc -p ${project} exited with ${status ?? signal}`];
      }),
    ];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/**
 * Reports each published `@example` section in `source` that has no TypeScript fence, which lint would
 * otherwise never typecheck, and each TypeScript fence with no code, which would typecheck and publish as an
 * empty example. `@internal` sections are left out like the published docs leave them out.
 */
export const unfencedExamples = ({
  source,
  examples,
}: {
  readonly source: string;
  readonly examples: readonly JsdocExample[];
}): string[] =>
  examples
    .filter(({ internal }) => !internal)
    .flatMap(({ line, code, codeLine }) => {
      if (code === undefined)
        return [
          `${source}:${line}: this @example has no \`\`\`ts fence, so lint can't typecheck it. Fence its code.`,
        ];
      if (code.trim() === '')
        return [
          `${source}:${codeLine ?? line}: this @example's \`\`\`ts fence is empty. Add its code.`,
        ];
      return [];
    });

const main = async (): Promise<void> => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const examples: ExampleInput[] = [];
  const counts: string[] = [];
  let skipped = 0;
  const unfenced: string[] = [];
  for (const pkg of checkedPackages(root)) {
    let count = 0;
    for (const path of sourceFiles(join(root, 'packages', pkg, 'src'))) {
      const source = relative(root, path);
      let found: ReturnType<typeof extractExamples>;
      try {
        found = extractExamples(readFileSync(path, 'utf8'));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new SyntaxError(`${source}: ${error.message}`, { cause: error });
      }
      unfenced.push(...unfencedExamples({ source, examples: found }));
      for (const example of found) {
        const { code, codeLine, prefixWidths, internal } = example;
        if (code === undefined || codeLine === undefined || code.trim() === '') continue;
        if (internal) {
          skipped++;
          continue;
        }
        examples.push({ pkg, source, code, codeLine, prefixWidths });
        count++;
      }
    }
    if (count > 0) counts.push(`${pkg}: ${count}`);
  }
  const diagnostics = [...unfenced, ...(await typecheckExamples({ root, examples }))];
  console.log(
    `Typechecked ${examples.length} JSDoc examples (${counts.join(', ')}); skipped ${skipped} on @internal symbols, which the published docs leave out.`,
  );
  if (diagnostics.length === 0) return;
  console.error(diagnostics.join('\n'));
  process.exitCode = 1;
};

if (isMain(import.meta.url)) await main();
