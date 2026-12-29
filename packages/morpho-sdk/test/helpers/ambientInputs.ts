import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

const repositoryRoot = fileURLToPath(new URL('../../../..', import.meta.url));

/** The clock and randomness a run sees in place of the device's. */
export interface AmbientInputs {
  /** Frozen device time, in Unix seconds. */
  readonly clock: bigint;
  /** Seed of every random source. */
  readonly seed: number;
}

/** A device clock or randomness read made by SDK source during a run. */
export interface AmbientRead {
  readonly source: 'clock' | 'randomness';
  /** Function that read it, such as `MorphoBlue.lever`. */
  readonly reader: string;
}

/** Mulberry32: a small seeded generator of uniform floats in [0, 1). */
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

const frame =
  /^\s*at (?:async )?(?:(?<reader>\S+)(?: \[as \S+\])? \()?(?:file:\/\/)?(?<path>\/.+?):\d+:\d+\)?$/;
const sdkSource = /^packages\/(?!test\/|morpho-test\/)[^/]+\/src\/(?!.*\.test\.ts$)/;

/**
 * The SDK function whose own code made the current read, or `undefined` when a dependency or a test
 * did. `Time.timestamp` is the SDK's clock, so its caller is the reader.
 */
function currentReader() {
  for (const line of (new Error().stack ?? '').split('\n').slice(1)) {
    const { reader = 'anonymous', path } = frame.exec(line)?.groups ?? {};
    const file = path === undefined ? undefined : relative(repositoryRoot, path);
    const isHarness = file === 'packages/morpho-sdk/test/helpers/ambientInputs.ts';
    if (isHarness || file === 'packages/morpho-ts/src/time/time.ts') {
      continue;
    }
    return file !== undefined && sdkSource.test(file) ? reader : undefined;
  }
  return undefined;
}

/**
 * Runs `callback` with the device clock frozen at `clock` and every random source seeded, and returns
 * its result with the clock and randomness reads SDK source made. It replaces globals until
 * `callback` settles, so runs must not overlap.
 */
export async function runWithAmbientInputs<T>(
  { clock, seed }: AmbientInputs,
  callback: () => Promise<T>,
): Promise<{ readonly result: T; readonly reads: readonly AmbientRead[] }> {
  const reads = new Map<string, AmbientRead>();
  const record = (source: AmbientRead['source']) => {
    const reader = currentReader();
    if (reader !== undefined) {
      reads.set(`${source} ${reader}`, { source, reader });
    }
  };
  const milliseconds = Number(clock) * 1_000;
  const random = seededRandom(seed);
  const randomByte = () => Math.floor(random() * 256);

  const actualDate = globalThis.Date;
  const actualNow = actualDate.now;
  const actualRandom = Math.random;
  const { crypto } = globalThis;
  const actualGetRandomValues = crypto.getRandomValues;
  const actualRandomUUID = crypto.randomUUID;
  const actualStackTraceLimit = Error.stackTraceLimit;

  Error.stackTraceLimit = 50;
  // Assigned rather than trapped, so `withChainTimestamp` can still pin a fixture's snapshot time.
  actualDate.now = () => {
    record('clock');
    return milliseconds;
  };
  globalThis.Date = new Proxy(actualDate, {
    construct: (target, args: [], newTarget) =>
      Reflect.construct(target, args.length === 0 ? [target.now()] : args, newTarget) as Date,
    apply: (target) => new target(target.now()).toString(),
  });
  Math.random = () => {
    record('randomness');
    return random();
  };
  crypto.getRandomValues = (array) => {
    record('randomness');
    if (array !== null) {
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength).forEach(
        (_, index, bytes) => {
          bytes[index] = randomByte();
        },
      );
    }
    return array;
  };
  crypto.randomUUID = () => {
    record('randomness');
    const hex = Array.from({ length: 16 }, () => randomByte().toString(16).padStart(2, '0'));
    return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`;
  };
  try {
    return { result: await callback(), reads: [...reads.values()] };
  } finally {
    globalThis.Date = actualDate;
    actualDate.now = actualNow;
    Math.random = actualRandom;
    crypto.getRandomValues = actualGetRandomValues;
    crypto.randomUUID = actualRandomUUID;
    Error.stackTraceLimit = actualStackTraceLimit;
  }
}

/**
 * Runs `load`, a dynamic import, with every module evaluated afresh under `inputs`, so a value the SDK
 * reads from the clock or a random source while it loads differs between two loads.
 */
export function loadWithAmbientInputs<T>(inputs: AmbientInputs, load: () => Promise<T>) {
  vi.resetModules();
  return runWithAmbientInputs(inputs, load);
}
