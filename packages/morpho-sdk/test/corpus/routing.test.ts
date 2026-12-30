import { describe, expect, test } from 'vitest';

import { readCorpus } from '../helpers/calldataCorpus.js';
import { readRoutingTable, routingTableOf, writeRoutingTable } from '../helpers/calldataRouting.js';

const expected = routingTableOf(readCorpus());
if (process.env.UPDATE_CALLDATA_CORPUS) {
  writeRoutingTable(expected);
}
const stored = readRoutingTable();

describe('routing table', () => {
  test('every stored action has its routing, and nothing else', () => {
    expect(Object.keys(stored.actions).toSorted()).toEqual(Object.keys(expected.actions));
  });

  test.each(Object.entries(expected.actions))('%s routes as stored', (operation, steps) => {
    expect(stored.actions[operation]).toEqual(steps);
  });

  test('every contract a step names is stored with its address on every chain', () => {
    expect(stored.contracts).toEqual(expected.contracts);
  });
});
