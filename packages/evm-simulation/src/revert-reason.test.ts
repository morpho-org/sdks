import { encodeErrorResult, parseAbi } from 'viem';
import { describe, expect, test } from 'vitest';

import { classifySimulationRevert } from './revert-reason.js';

const settlerRevert = encodeErrorResult({
  abi: parseAbi(['error TooMuchSlippage(address token, uint256 expected, uint256 actual)']),
  errorName: 'TooMuchSlippage',
  args: ['0x1234567890AbcdEF1234567890aBcdef12345678', 100n, 99n],
});

describe('classifySimulationRevert', () => {
  test.each(['0xbb2875c3', '0xbd750b82', '0xBD750B82', settlerRevert] as const)(
    'behavior: classifies recognized swap-bound revert %s',
    (data) => {
      expect(classifySimulationRevert(data)).toBe('slippage');
    },
  );

  test.each([
    undefined,
    '0x',
    '0xdeadbeef',
    '0x8c0fe5c3',
    '0x70f65caa',
    '0x97a6f3b9',
    '0xbb2875c300',
    `${settlerRevert}00`,
  ] as const)('behavior: leaves other or malformed reverts %s unclassified', (data) => {
    expect(classifySimulationRevert(data)).toBeUndefined();
  });
});
