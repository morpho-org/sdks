import { existsSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';

/**
 * Returns whether a resolved path is the base directory itself or contained within it.
 *
 * @param basePath The absolute base directory.
 * @param candidatePath The absolute path to check.
 * @returns Whether candidatePath is basePath or sits inside it.
 */
export function isPathInside(basePath: string, candidatePath: string): boolean {
  const relativePath = relative(basePath, candidatePath);

  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath));
}

/**
 * Returns whether a workspace package directory holds a Go module instead of
 * TypeScript sources. Such a package has a `go.mod` beside a private
 * `package.json` that only carries its Changesets version, so TypeScript tooling
 * (version sources, JSDoc checks, npm packing) skips it.
 *
 * @param packageDir Package directory, such as `packages/calldata-verifier-go`.
 * @returns Whether `packageDir/go.mod` exists.
 */
export function isGoModulePackage(packageDir: string): boolean {
  return existsSync(join(packageDir, 'go.mod'));
}
