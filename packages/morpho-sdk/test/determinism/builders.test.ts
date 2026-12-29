import { describe, expect, test } from 'vitest';

import {
  type AmbientInputs,
  type AmbientRead,
  loadWithAmbientInputs,
  runWithAmbientInputs,
} from '../helpers/ambientInputs.js';
import { listPublicBuilders } from '../helpers/builders.js';

/** Functions that expire `readDeploylessContract`'s memory of RPCs without state overrides. */
const DEPLOYLESS_CACHE = ['readDeploylessContract', 'rememberUnsupportedOverrides'];

/** Builders that fetch a token or a market with a deployless read, which consults that memory. */
const DEPLOYLESS_READERS = [
  'encodeErc20Permit',
  'getBundlesTokenRequirements',
  'getPendingSignatureRequests',
  'applySignatures',
  'buildTransaction',
  'buildTransactions',
  'parseTransactionPlan',
  'prepareBlueRepay',
  'prepareBlueRepayWithdrawCollateral',
  'prepareBlueSupply',
  'prepareBlueSupplyCollateral',
  'prepareBlueSupplyCollateralBorrow',
  'prepareMidnightSupplyBlueMakeLend',
  'prepareVaultV1Deposit',
  'prepareVaultV2Deposit',
  'MorphoBlue.supply',
  'MorphoBlue.supplyCollateral',
  'MorphoBlue.repay',
  'MorphoBlue.repayWithdrawCollateral',
  'MorphoBlue.supplyCollateralBorrow',
  'MorphoMidnight.supplyBlueMakeLend',
  'MorphoVaultV1.deposit',
  'MorphoVaultV2.deposit',
] as const;

/**
 * Builders that read the device clock although their fixture passes an explicit time, with the SDK
 * functions that read it. Their bytes don't depend on the read, or the comparison below would fail.
 * Remove a builder once it stops reading the clock.
 */
const CLOCK_READERS: Readonly<Record<string, readonly string[]>> = {
  // Each leverage method times its handle's creation and adds the elapsed device time to `now`
  // before checking the deadline in `getRequirements`.
  'MorphoBlue.lever': ['MorphoBlue.elapsedLeverageNow', 'MorphoBlue.lever'],
  'MorphoBlue.delever': ['MorphoBlue.delever', 'MorphoBlue.elapsedLeverageNow'],
  'MorphoBlue.close': ['MorphoBlue.close', 'MorphoBlue.elapsedLeverageNow'],
  ...Object.fromEntries(DEPLOYLESS_READERS.map((name) => [name, DEPLOYLESS_CACHE])),
};

const builders = listPublicBuilders();

/** Loads a separate SDK instance under its own clock and seed. */
const load = (inputs: AmbientInputs) =>
  loadWithAmbientInputs(inputs, async () => ({
    ...(await import('../fixtures/builders/index.js')),
    ...(await import('../helpers/builderOutput.js')),
  }));
const early = await load({ clock: 1_000_000_000n, seed: 1 });
const late = await load({ clock: 2_000_000_000n, seed: 2 });
const { builderFixtures } = early.result;

// Fixtures are looked up by name, so a second function under a used name would never be called.
test('every builder has its own name', () => {
  const names = builders.map(({ name }) => name);
  expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
});

test('every fixture names a public builder', () => {
  const names = new Set(builders.map(({ name }) => name));
  expect(
    builderFixtures.flatMap((fixture) =>
      Object.keys(fixture.builders).filter((name) => !names.has(name)),
    ),
  ).toEqual([]);
});

test('every tracked clock reader is a public builder', () => {
  const names = new Set(builders.map(({ name }) => name));
  expect(Object.keys(CLOCK_READERS).filter((name) => !names.has(name))).toEqual([]);
});

test('the SDK reads no clock or randomness while it loads', () => {
  expect([...early.reads, ...late.reads]).toEqual([]);
});

// Runs replace the global clock and random sources, so they can't overlap. A retry would reuse SDK
// instances the failed attempt already called, which could hide bytes that only differ on a first call.
describe.sequential(
  'same inputs at the same explicit time give the same bytes',
  { retry: 0 },
  () => {
    test.each(builders)('$name', async ({ name }) => {
      const fixtures = builderFixtures.flatMap(({ operation, now, builders: calls }, index) =>
        calls[name] === undefined ? [] : [{ operation, now, index }],
      );
      expect(fixtures, `${name} has no fixture in test/fixtures/builders`).not.toEqual([]);

      const reads: AmbientRead[] = [];
      for (const { operation, now, index } of fixtures) {
        const run = (sdk: typeof early.result, inputs: AmbientInputs) =>
          runWithAmbientInputs(inputs, () =>
            sdk.captureBuilderOutput(sdk.builderFixtures[index]?.builders[name]?.()),
          );
        const first = await run(early.result, { clock: now - 500n, seed: 1 });
        const lateInputs = { clock: now + 315_360_000n, seed: 2 };
        // State the first call left in the SDK must not change the bytes either.
        const repeated = await run(early.result, lateInputs);
        const reloaded = await run(late.result, lateInputs);

        expect(repeated.result, `${operation}, repeated`).toStrictEqual(first.result);
        expect(reloaded.result, `${operation}, reloaded`).toStrictEqual(first.result);
        expect([...first.result.calls, ...first.result.typedData], operation).not.toEqual([]);
        reads.push(...first.reads, ...repeated.reads, ...reloaded.reads);
      }

      expect(reads.filter(({ source }) => source === 'randomness')).toEqual([]);
      expect([...new Set(reads.map(({ reader }) => reader))].toSorted()).toEqual(
        CLOCK_READERS[name] ?? [],
      );
    });
  },
);
