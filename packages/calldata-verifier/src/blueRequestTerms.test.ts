import { blueBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { concatHex, decodeFunctionData, encodeFunctionData, type Hex } from 'viem';
import { expect, test } from 'vitest';

import type { CalldataCall, CalldataIntent } from './types.js';

import { CalldataCallError, verifyCalldata } from './index.js';
import { blueCases } from './test/blue.fixtures.js';

const origin = '0xaabbccdd';
const cases = Object.entries(blueCases).map(([name, value]) => {
  const { intent, calls } = value as unknown as {
    intent: CalldataIntent;
    calls: readonly CalldataCall[];
  };
  return [name, intent, calls] as const;
});

function lastCall(calls: readonly CalldataCall[], data: (data: Hex) => Hex) {
  const call = calls.at(-1);
  if (call === undefined) throw new Error('Missing call');
  return [...calls.slice(0, -1), { ...call, data: data(call.data) }];
}

test.each(cases)('behavior: %s may end at expires_at, never later', (_, intent, calls) => {
  const deadline = Number(
    decodeFunctionData({ abi: blueBundlesV1Abi, data: calls.at(-1)?.data ?? '0x' }).args?.at(-1),
  );
  const expiring = (expires_at: number) => ({ ...intent, expires_at }) as CalldataIntent;
  expect(verifyCalldata(expiring(deadline), calls)).toHaveLength(calls.length);
  expect(() => verifyCalldata(expiring(deadline - 1), calls)).toThrow(
    expect.objectContaining({ constructor: CalldataCallError, field: 'deadline' }),
  );
});

test.each(cases)('behavior: %s carries the requested origin tag', (_, intent, calls) => {
  const untagged = lastCall(calls, (data) => {
    const decoded = decodeFunctionData({ abi: blueBundlesV1Abi, data });
    return encodeFunctionData({ abi: blueBundlesV1Abi, ...decoded });
  });
  const tag = (suffix: Hex) => lastCall(untagged, (data) => concatHex([data, suffix]));
  const requested = { ...intent, calldata_origin: origin } as CalldataIntent;
  expect(verifyCalldata(requested, tag('0x69000000aabbccdd'))).toHaveLength(calls.length);
  expect(verifyCalldata(requested, tag('0x69000000aabbccdd11223344'))).toHaveLength(calls.length);
  for (const suffix of ['0x', '0x6900000011223344', '0xaabbccdd69000000'] as const) {
    expect(() => verifyCalldata(requested, tag(suffix))).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'calldata_origin' }),
    );
  }
});
