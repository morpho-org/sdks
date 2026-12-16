import { maxUint256 } from 'viem';
import { describe, expect, test } from 'vitest';

import type { SimulateInputParams } from '../../params.js';

import { SimulationValidationError } from '../../errors.js';
import { isMidnightRollOperationType } from './parse-midnight-roll.js';
import { parseRequest } from './parse-request.js';

const OWNER = '0x000000000000000000000000000000000000dEaD';
const ROLL = {
  type: 'midnightBlueFallbackRollingRoll',
  account: OWNER.toLowerCase(),
  marketId: `0x${'ab'.repeat(32)}`,
  blueMarketId: `0x${'cd'.repeat(32)}`,
  collateralIndex: 0n,
  assets: 1_000n,
  config: {
    start: 1n,
    end: 2n,
    incentiveAtStart: 0n,
    incentiveAtEnd: 0n,
    minRollableAssets: maxUint256,
  },
};

const parse = (operations: readonly unknown[]) =>
  parseRequest(
    {
      transactions: [{ from: OWNER, to: OWNER, data: '0x' }],
      limits: { operations },
    } as unknown as SimulateInputParams,
    8453,
  );

const fieldErrors = (operations: readonly unknown[]) => {
  try {
    parse(operations);
  } catch (error) {
    expect(error).toBeInstanceOf(SimulationValidationError);
    return (error as SimulationValidationError).fieldErrors ?? [];
  }
  throw new Error('expected a SimulationValidationError');
};

describe('isMidnightRollOperationType', () => {
  test('default: names only the roll operation', () => {
    expect(isMidnightRollOperationType('midnightBlueFallbackRollingRoll')).toBe(true);
    expect(isMidnightRollOperationType('midnightRepayWithdrawCollateral')).toBe(false);
  });
});

describe('parseRequest: midnightBlueFallbackRollingRoll', () => {
  test('default: keeps the roll apart from the quoted operations', () => {
    const { limits } = parse([ROLL]);
    expect(limits !== 'none' && limits.operations).toEqual([]);
    expect(limits !== 'none' && limits.roll).toEqual({ ...ROLL, account: OWNER });
  });

  test.each([
    ['a zero amount', { ...ROLL, assets: 0n }, 'limits.operations[0].assets: must be positive'],
    [
      'a missing account',
      { ...ROLL, account: undefined },
      'limits.operations[0].account: must be a valid address',
    ],
    [
      'a short market id',
      { ...ROLL, marketId: '0x01' },
      'limits.operations[0].marketId: must be 32-byte hex',
    ],
    [
      'a window that ends at its start',
      { ...ROLL, config: { ...ROLL.config, end: 1n } },
      'limits.operations[0].config.end: must be after start',
    ],
    [
      'a missing config',
      { ...ROLL, config: undefined },
      'limits.operations[0].config: must be an object',
    ],
    [
      'a negative incentive',
      { ...ROLL, config: { ...ROLL.config, incentiveAtEnd: -1n } },
      'limits.operations[0].config.incentiveAtEnd: must be non-negative',
    ],
  ])('error: rejects %s', (_label, operation, message) => {
    expect(fieldErrors([operation])).toContain(message);
  });

  test('error: rejects unknown fields', () => {
    expect(fieldErrors([{ ...ROLL, quote: {} }]).join()).toMatch(/limits\.operations\[0\]/);
    expect(fieldErrors([{ ...ROLL, config: { ...ROLL.config, deadline: 1n } }]).join()).toMatch(
      /limits\.operations\[0\]\.config/,
    );
  });

  test('error: a roll must be the only operation', () => {
    expect(fieldErrors([ROLL, ROLL])).toContain(
      "limits.operations: a midnightBlueFallbackRollingRoll operation must be the request's only operation",
    );
  });
});
