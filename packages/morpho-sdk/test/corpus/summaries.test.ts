import { describe, expect, test } from 'vitest';

import { readCorpus } from '../helpers/calldataCorpus.js';
import {
  readSummaries,
  summarizeCorpus,
  writeSummaries,
} from '../helpers/calldataSummary/index.js';

const expected = await summarizeCorpus(readCorpus());
if (process.env.UPDATE_CALLDATA_CORPUS) {
  writeSummaries(expected);
}
const stored = readSummaries();

describe('calldata summaries', () => {
  test('every stored action has a summary, and nothing else', () => {
    expect([...stored.keys()].toSorted()).toEqual([...expected.keys()].toSorted());
  });

  test.each([...expected])('%s matches its stored calls', (file, summary) => {
    expect(stored.get(file)).toBe(summary);
  });

  test('every call is decoded, targets a known contract and has its effects described', () => {
    const unexplained =
      /\*\*(CALL|OFFERS|SWAP|THE CALL|NO EFFECT|NOT DESCRIBED|UNEXPECTED|UNKNOWN|MATCHES NO|USED BY NO|INVALID|DOES NOT|NOT UNDER)/;
    expect([...expected].filter(([, summary]) => unexplained.test(summary))).toEqual([]);
  });

  test('only the bytes the fixtures make up are left undecoded', () => {
    const undecoded = [...expected.values()].flatMap((summary) =>
      summary
        .split('\n')
        .filter((line) => line.includes('NOT DECODED'))
        .map((line) => line.trim()),
    );
    // A taker's proof of `0x1234`, and the padding after a 0x transfer's permit.
    expect([...new Set(undecoded)].toSorted()).toMatchInlineSnapshot(`
      [
        "- ratifierData: **NOT DECODED**, 2 bytes, \`0x1234\`",
        "- sig: **NOT DECODED**, 224 bytes, keccak256 \`0x868e09d528a16744c1f38ea3c10cc2251e01a456434f91172247695087d129b7\`",
      ]
    `);
  });
});
