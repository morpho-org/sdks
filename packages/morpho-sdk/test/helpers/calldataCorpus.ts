import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { crc32 } from 'node:zlib';
import { type Address, type Hex, size, sliceHex } from 'viem';

import type { BuilderCapture } from './builderOutput.js';

/** One of the two ways the SDK builds an action: an entity method or a TransactionPlan preparer. */
export type BuildPath = 'entity' | 'plan';

/** A stored call. */
interface StoredCall {
  /** The only path that makes this call, where the two paths are known to differ. */
  readonly only?: BuildPath;
  readonly to: Address;
  /** Native value in wei, as a decimal string. */
  readonly value: string;
  /** Calldata split into the selector and 32-byte words, so a changed argument changes one line. */
  readonly data: readonly string[];
}

/** What a build path asks the user to send and sign. Integers are decimal strings. */
interface StoredOutput {
  readonly calls: readonly StoredCall[];
  readonly typedData: readonly unknown[];
}

/** An action's reference: its inputs and the output both build paths must give. */
export interface CorpusEntry extends StoredOutput {
  readonly operation: string;
  readonly chainId: number;
  /** Account that sends the calls and signs the typed data. */
  readonly sender: Address;
  /** Arguments of the plan preparer, or of the action encoder when the action has no preparer. */
  readonly inputs: Readonly<Record<string, unknown>>;
}

const directory = new URL('../corpus/calldata/', import.meta.url);

/**
 * The JSON form of `value`: integers as decimal strings, and private fields such as `_market` under
 * their public name, so renaming one leaves the corpus unchanged.
 */
export const toJson = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_key, field: unknown) => {
      if (typeof field === 'bigint') {
        return field.toString();
      }
      return field instanceof Object && !Array.isArray(field)
        ? Object.fromEntries(
            Object.entries(field).map(([name, nested]) => [
              name.replace(/^_/, ''),
              nested as unknown,
            ]),
          )
        : field;
    }),
  );

/**
 * A `CompressionStream` that wraps its input in one uncompressed gzip block. Midnight publications
 * carry gzip bytes, which differ between platforms and zlib versions and change entirely with any
 * offer field; stored this way, they are the same everywhere and a changed field changes its own words.
 */
export class UncompressedGzipStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor() {
    const chunks: Uint8Array[] = [];
    super({
      transform: (chunk) => {
        chunks.push(chunk);
      },
      flush: (controller) => {
        const data = Buffer.concat(chunks);
        const blockSizes = Buffer.alloc(4);
        blockSizes.writeUInt16LE(data.length);
        blockSizes.writeUInt16LE(0xffff - data.length, 2);
        const trailer = Buffer.alloc(8);
        trailer.writeUInt32LE(crc32(data));
        trailer.writeUInt32LE(data.length, 4);
        controller.enqueue(
          Buffer.concat([Buffer.from('1f8b08000000000000ff01', 'hex'), blockSizes, data, trailer]),
        );
      },
    });
  }
}

function wordsOf(data: Hex) {
  const words = [size(data) > 4 ? sliceHex(data, 0, 4) : data];
  for (let start = 4; start < size(data); start += 32) {
    words.push(sliceHex(data, start, Math.min(start + 32, size(data))).slice(2) as Hex);
  }
  return words;
}

/** The stored form of what one builder returned. */
export const toStoredOutput = ({ calls, typedData }: BuilderCapture): StoredOutput => ({
  calls: calls.map(({ to, value, data }) => ({
    to,
    value: value.toString(),
    data: wordsOf(data),
  })),
  typedData: toJson(typedData) as readonly unknown[],
});

/** The calls of both paths in order, marking each one that only one path makes. */
export function mergeCalls(entity: readonly StoredCall[], plan: readonly StoredCall[]) {
  const onlyPlan = (calls: readonly StoredCall[]) =>
    calls.map((call): StoredCall => ({ only: 'plan', ...call }));
  const merged: StoredCall[] = [];
  let next = 0;
  for (const call of entity) {
    const match = plan.findIndex((other, index) => index >= next && isDeepStrictEqual(other, call));
    if (match === -1) {
      merged.push({ only: 'entity', ...call });
    } else {
      merged.push(...onlyPlan(plan.slice(next, match)), call);
      next = match + 1;
    }
  }
  return [...merged, ...onlyPlan(plan.slice(next))];
}

/** The output `entry` stores for `path`. */
export const storedOutputOf = (
  { calls, typedData }: StoredOutput,
  path: BuildPath,
): StoredOutput => ({
  calls: calls
    .filter(({ only }) => only === undefined || only === path)
    .map(({ only: _only, ...call }) => call),
  typedData,
});

/** The file that stores `operation`. */
export const fileOf = (operation: string) =>
  `${operation
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '')}.json`;

/** Every stored entry by operation. */
export const readCorpus = (): ReadonlyMap<string, CorpusEntry> =>
  new Map(
    readdirSync(directory).map((file) => {
      const entry = JSON.parse(readFileSync(new URL(file, directory), 'utf8')) as CorpusEntry;
      if (file !== fileOf(entry.operation)) {
        throw new Error(
          `${file} stores "${entry.operation}", which belongs in ${fileOf(entry.operation)}`,
        );
      }
      return [entry.operation, entry];
    }),
  );

/** Replaces the stored corpus with `entries`. */
export function writeCorpus(entries: readonly CorpusEntry[]) {
  if (process.env.CI) {
    throw new Error('CI never rewrites the calldata corpus. Regenerate it locally and commit it.');
  }
  for (const file of readdirSync(directory)) {
    rmSync(new URL(file, directory));
  }
  for (const entry of entries) {
    writeFileSync(new URL(fileOf(entry.operation), directory), JSON.stringify(entry));
  }
}
