import type { Address } from 'viem';

import { describe, expect, test, vi } from 'vitest';

import { type BuilderFixture, builderFixtures } from '../fixtures/builders/index.js';
import { captureBuilderOutput } from '../helpers/builderOutput.js';
import {
  type BuildPath,
  type CorpusEntry,
  mergeCalls,
  readCorpus,
  storedOutputOf,
  toJson,
  toStoredOutput,
  UncompressedGzipStream,
  writeCorpus,
} from '../helpers/calldataCorpus.js';

/** Fixtures of prerequisites, signed payloads and plan stages, which are parts of an action. */
const NOT_ACTIONS = [
  'Leverage prerequisites',
  'Signature requirements without a deadline',
  'Signature requirements with a deadline',
  'Transaction requirements',
  'EIP-712 typed data',
  'Midnight root ratification',
  'Transaction metadata',
  'TransactionPlan stages',
];

/** Actions the SDK builds in fewer than two ways, with the paths it has. */
const SINGLE_PATH_ACTIONS: Readonly<Record<string, readonly BuildPath[]>> = {
  'Vault V2 Midnight redeem': ['plan'],
  'Vault V2 Midnight cancel': ['plan'],
  'Vault V2 Midnight make lend': ['plan'],
  'Midnight adapter sell': ['entity'],
  'Midnight adapter buy': ['entity'],
  // Only their action encoder is public.
  'Midnight cancel and make': [],
  'Midnight authorization': [],
};

/**
 * Actions whose two paths make different calls, marked `only` in the corpus. The plans approve exact
 * amounts and revoke the bundle's authorization; the entity methods don't. Empty this list once both
 * paths make the same calls.
 */
const KNOWN_DIFFERENCES = ['Blue close', 'Blue delever', 'Blue lever'];

/** The last argument each exported SDK function was last called with: its parameters. */
const { parametersOf, recordParameters } = vi.hoisted(() => {
  const recorded = new Map<string, unknown>();
  return {
    parametersOf: recorded,
    recordParameters: (sdk: object) =>
      Object.fromEntries(
        Object.entries(sdk).map(([name, exported]: [string, unknown]) => [
          name,
          typeof exported === 'function' && /^[a-z]/.test(name)
            ? (...args: readonly unknown[]) => {
                recorded.set(name, args.at(-1));
                return exported(...args) as unknown;
              }
            : exported,
        ]),
      ),
  };
});
vi.mock('../../src/index.js', async (importOriginal) => recordParameters(await importOriginal()));

const pathOf = (builder: string): BuildPath | undefined => {
  if (builder.startsWith('prepare')) {
    return 'plan';
  }
  return builder.startsWith('Morpho') ? 'entity' : undefined;
};

/** Runs every builder of an action and returns each path's output with the entry to store. */
async function buildAction({ operation, builders, sender }: BuilderFixture) {
  const names = Object.keys(builders);
  const paths = names.filter((name) => pathOf(name) !== undefined);
  const outputs: { builder: string; path: BuildPath; output: ReturnType<typeof toStoredOutput> }[] =
    [];
  // An action without a build path is stored from its encoder.
  for (const builder of paths.length > 0 ? paths : names) {
    outputs.push({
      builder,
      path: pathOf(builder) ?? 'entity',
      output: toStoredOutput(await captureBuilderOutput(builders[builder]?.())),
    });
  }
  const describing =
    names.find((name) => pathOf(name) === 'plan') ??
    names.find((name) => pathOf(name) === undefined);
  await builders[describing ?? '']?.();
  const inputs = toJson(parametersOf.get(describing ?? '')) as CorpusEntry['inputs'];
  const entity = outputs.find(({ path }) => path === 'entity')?.output;
  const plan = outputs.find(({ path }) => path === 'plan')?.output;
  const entry: CorpusEntry = {
    operation,
    chainId: inputs.chainId as number,
    sender: sender ?? (inputs.account as Address),
    inputs,
    calls: entity && plan ? mergeCalls(entity.calls, plan.calls) : ((entity ?? plan)?.calls ?? []),
    typedData: (entity ?? plan)?.typedData ?? [],
  };
  return { operation, paths: paths.map(pathOf), outputs, entry };
}

vi.stubGlobal('CompressionStream', UncompressedGzipStream);
const actions: Awaited<ReturnType<typeof buildAction>>[] = [];
for (const fixture of builderFixtures) {
  if (!NOT_ACTIONS.includes(fixture.operation)) {
    actions.push(await buildAction(fixture));
  }
}
vi.unstubAllGlobals();
if (process.env.UPDATE_CALLDATA_CORPUS) {
  writeCorpus(actions.map(({ entry }) => entry));
}
const corpus = readCorpus();

describe('calldata corpus', () => {
  test('every action is stored, and nothing else', () => {
    expect([...corpus.keys()].toSorted()).toEqual(
      actions.map(({ operation }) => operation).toSorted(),
    );
  });

  test('no fixture left out of the corpus holds a build path', () => {
    const excluded = builderFixtures.filter(({ operation }) => NOT_ACTIONS.includes(operation));
    expect(excluded.map(({ operation }) => operation).toSorted()).toEqual(NOT_ACTIONS.toSorted());
    expect(
      excluded.flatMap(({ builders }) => Object.keys(builders)).filter((name) => pathOf(name)),
    ).toEqual([]);
  });

  test('every other action has an entity method and a plan preparer', () => {
    expect(
      Object.fromEntries(
        actions
          .filter(({ paths }) => new Set(paths).size < 2)
          .map(({ operation, paths }) => [operation, paths]),
      ),
    ).toEqual(SINGLE_PATH_ACTIONS);
  });

  test('only the tracked actions store a different output for each path', () => {
    expect(
      [...corpus.values()]
        .filter(({ calls }) => calls.some(({ only }) => only !== undefined))
        .map(({ operation }) => operation)
        .toSorted(),
    ).toEqual(KNOWN_DIFFERENCES);
  });

  test.each(actions)('$operation: the inputs are the stored ones', ({ operation, entry }) => {
    const { chainId, sender, inputs } = entry;
    expect(corpus.get(operation), `${operation} has no stored output`).toMatchObject({
      chainId,
      sender,
    });
    expect(inputs).toStrictEqual(corpus.get(operation)?.inputs);
  });

  test.each(
    actions.flatMap(({ operation, outputs }) =>
      outputs.map((output) => ({ operation, ...output })),
    ),
  )('$operation: $builder gives the stored output', ({ operation, path, output }) => {
    const stored = corpus.get(operation);
    expect(stored, `${operation} has no stored output`).toBeDefined();
    expect(output).toStrictEqual(stored && storedOutputOf(stored, path));
  });
});
