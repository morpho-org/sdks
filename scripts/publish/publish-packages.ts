import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import type { ReleaseChannel } from './verify-release-set.ts';

import { isMain, reportCliError } from '../workflow.ts';
import {
  assertLatestVersion,
  fetchRegistryState,
  planPublish,
  REGISTRY,
  STABLE_VERSION,
  type RegistryFetch,
} from './plan-npm-publish.ts';
import { waitForNpmVersion } from './wait-for-npm-version.ts';

const ATTEMPTS = 3;

/** What npm holds for one exact version, compared with a local tarball. */
export type PublishedState = 'identical' | 'absent' | 'different';

/** Runs `npm` with these arguments and returns its exit code; injectable for tests. */
export type RunNpm = (args: readonly string[]) => number;

/**
 * Computes the Subresource Integrity string npm records as `dist.integrity`.
 *
 * @param bytes - Tarball bytes.
 * @returns `sha512-<base64>`.
 */
export function tarballIntegrity(bytes: Uint8Array): string {
  return `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
}

/**
 * Reads whether `name@version` is on npm with the given integrity. A 404 means absent; any
 * other failure throws, so the caller never treats an unknown state as published.
 *
 * @param identity - Package name, version and the local tarball's integrity.
 * @param fetchFn - `fetch`, injectable for tests.
 */
export async function fetchPublishedState(
  {
    name,
    version,
    integrity,
  }: {
    readonly name: string;
    readonly version: string;
    readonly integrity: string;
  },
  fetchFn: RegistryFetch = fetch,
): Promise<PublishedState> {
  const url = `${REGISTRY}/${name.replace('/', '%2F')}/${encodeURIComponent(version)}`;
  const response = await fetchFn(url, {
    headers: { accept: 'application/json', 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) return 'absent';
  if (!response.ok) throw new Error(`GET ${url} returned ${response.status}.`);
  const body: unknown = await response.json();
  const dist =
    typeof body === 'object' && body != null ? (body as Record<string, unknown>).dist : undefined;
  const published =
    typeof dist === 'object' && dist != null
      ? (dist as Record<string, unknown>).integrity
      : undefined;
  if (typeof published !== 'string' || !published.startsWith('sha512-')) {
    throw new Error(`GET ${url} returned no sha512 dist.integrity.`);
  }
  return published === integrity ? 'identical' : 'different';
}

/**
 * Revalidates the release plan before writing and retries failed publishes. If npm already
 * has the version, only the exact tarball bytes under a channel that hasn't fallen behind
 * count as a completed publish.
 *
 * @param row - Package name, version and tarball path, as plan-npm-publish.ts prints them.
 * @param options - Dist-tag and injectable npm, registry, sleep and log.
 * @returns The channel visibility required before publishing dependents.
 */
export async function publishTarball(
  row: {
    readonly name: string;
    readonly version: string;
    readonly tgz: string;
  },
  options: {
    readonly tag: ReleaseChannel;
    readonly runNpm: RunNpm;
    readonly fetchFn?: RegistryFetch;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly log?: (message: string) => void;
  },
): Promise<'exact' | 'at-least'> {
  const { name, version, tgz } = row;
  const { tag, runNpm, fetchFn } = options;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const log = options.log ?? ((message) => process.stdout.write(`${message}\n`));
  const integrity = tarballIntegrity(readFileSync(tgz));
  let problem = 'the registry state is unknown';
  const checkPublishedBytes = async () => {
    let state: PublishedState;
    try {
      state = await fetchPublishedState({ name, version, integrity }, fetchFn);
    } catch (error: unknown) {
      problem = `the exact-version check failed: ${String(error)}`;
      return undefined;
    }
    if (state === 'different') {
      throw new Error(`${name}@${version} is on npm with different bytes than this run's tarball.`);
    }
    if (state === 'identical') log(`${name}@${version} is already on npm with these exact bytes.`);
    return state;
  };
  let attemptedPublish = false;
  for (let attempt = 0; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 0 && attempt < ATTEMPTS) {
      await sleep(attempt * 30_000);
    }
    if (attemptedPublish) {
      const state = await checkPublishedBytes();
      if (state === 'identical') {
        if (tag === 'latest') {
          let observed;
          try {
            observed = await fetchRegistryState(name, fetchFn);
          } catch (error: unknown) {
            problem = `the registry check failed: ${String(error)}`;
            continue;
          }
          if (observed == null) {
            problem = `the full packument for ${name} is not visible yet`;
            continue;
          }
          assertLatestVersion({ name, version }, observed.versions);
        }
        return 'exact';
      }
      if (state !== 'absent') continue;
    }
    if (attempt === ATTEMPTS) break;

    let observed;
    try {
      observed = await fetchRegistryState(name, fetchFn);
    } catch (error: unknown) {
      problem = `the registry check failed: ${String(error)}`;
      continue;
    }
    if (attemptedPublish && observed?.versions.includes(version)) {
      problem = `the packument lists ${name}@${version}, but the version document is missing`;
      continue;
    }
    const operation = planPublish({ name, version, tag, integrity }, observed);
    if (operation === 'promote') {
      throw new Error(`${name}@${version} now needs promotion to ${tag}. Rerun the release plan.`);
    }
    if (operation === 'skip') {
      const state = await checkPublishedBytes();
      if (state === 'identical') return 'at-least';
      if (state === 'absent') {
        problem = `the packument lists ${name}@${version}, but the version document is missing`;
      }
      continue;
    }

    log(`Publishing ${name}@${version} (attempt ${attempt + 1})`);
    attemptedPublish = true;
    const code = runNpm([
      'publish',
      tgz,
      '--provenance',
      '--access',
      'public',
      '--tag',
      tag,
      '--ignore-scripts',
      '--registry',
      REGISTRY,
    ]);
    if (code === 0) return 'exact';
    problem = `npm publish exited with ${code}`;
  }
  throw new Error(`Could not confirm publication of ${name}@${version}; last: ${problem}.`);
}

function readRows(file: string, allowPin = false) {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [name, version, tgz, pin, ...rest] = line.split('\t');
      if (
        !name ||
        !version ||
        !tgz ||
        rest.length > 0 ||
        (pin != null && (!allowPin || !STABLE_VERSION.test(pin)))
      ) {
        throw new Error(`Invalid publish row ${JSON.stringify(line)}.`);
      }
      return { name, version, tgz, pin };
    });
}

/**
 * Publishes the rows that plan-npm-publish.ts printed in dependency order.
 * Confirms both version and channel visibility before publishing the next row.
 * When --already-published is supplied, waits for those rows first using any
 * rollback pin recorded by the planner.
 *
 * @param argv - Command-line arguments.
 * @param options - Injectable npm, registry, visibility wait and sleep, for tests.
 */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
  options: {
    readonly runNpm?: RunNpm;
    readonly waitForVersion?: typeof waitForNpmVersion;
    readonly fetchFn?: RegistryFetch;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly log?: (message: string) => void;
  } = {},
): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      tag: { type: 'string', default: 'latest' },
      'already-published': { type: 'string' },
    },
  });
  const [file] = positionals;
  const { tag } = values;
  if (!file || positionals.length !== 1 || (tag !== 'latest' && tag !== 'next')) {
    throw new Error(
      'Usage: node scripts/publish/publish-packages.ts [--tag latest|next] [--already-published <tsv>] <to-publish.tsv>',
    );
  }
  const runNpm =
    options.runNpm ?? ((args) => spawnSync('npm', args, { stdio: 'inherit' }).status ?? 1);
  const waitForVersion = options.waitForVersion ?? waitForNpmVersion;
  if (values['already-published'] != null) {
    for (const { pin, ...row } of readRows(values['already-published'], tag === 'latest')) {
      await waitForVersion({
        ...row,
        fetchFn: options.fetchFn,
        channel: { tag, ...(pin == null ? {} : { pin }) },
      });
    }
  }
  for (const row of readRows(file)) {
    const visibility = await publishTarball(row, { ...options, tag, runNpm });
    await waitForVersion({
      ...row,
      fetchFn: options.fetchFn,
      channel: { tag, ...(visibility === 'exact' ? { exact: true } : {}) },
    });
  }
}

if (isMain(import.meta.url)) {
  main().catch(reportCliError);
}
