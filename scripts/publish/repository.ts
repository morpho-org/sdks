import { posix } from 'node:path';

/** The public repository a package names in `repository`, and its path inside it. */
export interface PackageRepository {
  /** `owner/name`, lowercase. */
  readonly repo: string;
  /** Path of the package inside the repository; absent for its root. */
  readonly directory?: string;
}

/**
 * Returns whether a value is a normalised relative POSIX path that stays inside its base.
 *
 * @param value - Path to check.
 * @returns Whether it is relative, normalised and has no `..` segment.
 */
export function isRelativePath(value: string): boolean {
  return (
    value !== '' &&
    value !== '.' &&
    !value.startsWith('/') &&
    !value.endsWith('/') &&
    posix.normalize(value) === value &&
    !value.split('/').includes('..')
  );
}

const GITHUB_URL =
  /^(?:git\+)?(?:https|ssh|git):\/\/(?:git@)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;
const GITHUB_SHORTHAND = /^(?:github:)?([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i;

/**
 * Reads the GitHub repository a package declares in `repository`: a URL or
 * `github:` shorthand, alone or as `repository.url`.
 *
 * @param manifest - Parsed `package.json`.
 * @param location - Where it came from, for error messages.
 * @returns The repository and `repository.directory`, or `undefined` without `repository`.
 * @throws If `repository` isn't a GitHub repository or its directory isn't a relative path.
 */
export function parseRepository(
  manifest: unknown,
  location: string,
): PackageRepository | undefined {
  const repository: unknown =
    typeof manifest === 'object' && manifest !== null
      ? Reflect.get(manifest, 'repository')
      : undefined;
  if (repository === undefined) return undefined;
  const isObject = typeof repository === 'object' && repository !== null;
  const url: unknown = isObject ? Reflect.get(repository, 'url') : repository;
  const directory: unknown = isObject ? Reflect.get(repository, 'directory') : undefined;
  const match =
    typeof url === 'string' ? (GITHUB_URL.exec(url) ?? GITHUB_SHORTHAND.exec(url)) : null;
  if (match === null) {
    throw new Error(
      `${location} has repository ${JSON.stringify(url)}, which isn't a GitHub repository.`,
    );
  }
  if (directory !== undefined && (typeof directory !== 'string' || !isRelativePath(directory))) {
    throw new Error(
      `${location} has repository.directory ${JSON.stringify(directory)}, which isn't a relative path.`,
    );
  }
  return {
    repo: `${match[1]}/${match[2]}`.toLowerCase(),
    ...(directory === undefined ? {} : { directory }),
  };
}
