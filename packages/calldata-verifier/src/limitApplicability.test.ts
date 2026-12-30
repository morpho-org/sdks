import { expect, test } from 'vitest';

import type { CalldataIntent } from './types.js';

import { CalldataUnsupportedError, verifyCalldata } from './index.js';
import { corpusCases } from './test/calldataCorpus.js';

const limits = [
  'max_share_price',
  'min_share_price',
  'force_deallocate_penalties',
  'exit_adapter',
  'min_shares',
  'min_assets',
  'max_approval_assets',
  'max_ltv',
  'max_reallocation_assets',
  'max_continuous_fee',
] as const;
// One stored request per action family that takes none of these limits, or only some of them.
const cases = [
  ...new Map(
    corpusCases
      .filter(({ callRefusal }) => callRefusal === undefined)
      .map((entry) => [entry.intent.action, entry] as const),
  ).values(),
].filter(
  ({ intent }) =>
    !/^(vault_v[12]\.(deposit|withdraw|force_|redeem)|blue\.(?!lever|delever|close))/.test(
      intent.action,
    ),
);

test('the stored requests cover leverage and Midnight', () => {
  const actions = cases.map(({ intent }) => intent.action);
  expect(actions).toEqual(expect.arrayContaining(['blue.lever', 'blue.delever', 'blue.close']));
  expect(actions.filter((action) => action.startsWith('midnight.')).length).toBeGreaterThan(5);
});

test.each(cases)(
  'error: $intent.action refuses every limit it cannot enforce',
  ({ intent, calls }) => {
    for (const field of limits) {
      if (
        field === 'max_continuous_fee' &&
        /^(midnight\.(lend|take_lend|market_repay)|vault_v2\.midnight_adapter_(buy|sell))$/.test(
          intent.action,
        )
      )
        continue;
      if (field === 'max_ltv' && /^blue\.(lever|delever)$/.test(intent.action)) continue;
      for (const value of ['1', null]) {
        const limited = { ...intent, [field]: value } as unknown as CalldataIntent;
        expect(() => verifyCalldata(limited, calls)).toThrow(
          expect.objectContaining({
            constructor: CalldataUnsupportedError,
            field,
            callId: calls.at(-1)?.id,
          }),
        );
      }
    }
  },
);
