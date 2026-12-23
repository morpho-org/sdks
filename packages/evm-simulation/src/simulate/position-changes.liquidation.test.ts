import { blueAbi, midnightEventsAbi } from '@morpho-org/morpho-sdk/abis';
import { type Address, encodeAbiParameters, encodeEventTopics } from 'viem';
import { describe, expect, it } from 'vitest';

import type { RawLog } from '../types.js';

import { UnexpectedPositionChangeError } from '../errors.js';
import { findUnexpectedPositionChanges } from './position-changes.js';

const owner = '0x0000000000000000000000000000000000000001';
const other = '0x0000000000000000000000000000000000000002';
const morpho = '0x0000000000000000000000000000000000000003';
const midnight = '0x0000000000000000000000000000000000000004';
const marketId = '0x0000000000000000000000000000000000000000000000000000000000000005';
const collateral = '0x0000000000000000000000000000000000000006';

function blueLiquidation(borrower: Address, caller: Address): RawLog {
  return {
    address: morpho,
    topics: encodeEventTopics({
      abi: blueAbi,
      eventName: 'Liquidate',
      args: { id: marketId, caller, borrower },
    }).filter((topic) => typeof topic === 'string'),
    data: encodeAbiParameters(
      [
        { type: 'uint256' },
        { type: 'uint256' },
        { type: 'uint256' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [10n, 11n, 12n, 0n, 0n],
    ),
  };
}

function midnightLiquidation(borrower: Address, caller: Address): RawLog {
  return {
    address: midnight,
    topics: encodeEventTopics({
      abi: midnightEventsAbi,
      eventName: 'Liquidate',
      args: { id_: marketId, collateral, borrower },
    }).filter((topic) => typeof topic === 'string'),
    data: encodeAbiParameters(
      [
        { type: 'address' },
        { type: 'uint256' },
        { type: 'uint256' },
        { type: 'bool' },
        { type: 'address' },
        { type: 'address' },
        { type: 'uint256' },
        { type: 'uint256' },
        { type: 'uint256' },
      ],
      [caller, 10n, 11n, false, caller, caller, 0n, 0n, 0n],
    ),
  };
}

const params = { owner, morpho, midnight, operations: [] } as const;

describe.each([
  { protocol: 'Blue', liquidation: blueLiquidation },
  { protocol: 'Midnight', liquidation: midnightLiquidation },
])('$protocol position accounting', ({ protocol, liquidation }) => {
  it('attributes a liquidation to the borrower and market', () => {
    const findings = findUnexpectedPositionChanges({
      ...params,
      logs: [liquidation(owner, other)],
    });

    expect(findings).toHaveLength(1);
    expect(findings[0]).toBeInstanceOf(UnexpectedPositionChangeError);
    expect(findings[0]).toMatchObject({ protocol, event: 'Liquidate', owner, marketId });
  });

  it('does not attribute a liquidation of another borrower to the caller', () => {
    expect(findUnexpectedPositionChanges({ ...params, logs: [liquidation(other, owner)] })).toEqual(
      [],
    );
  });

  it('ignores liquidation logs from an unregistered emitter', () => {
    const log: RawLog = { ...liquidation(owner, other), address: other };

    expect(findUnexpectedPositionChanges({ ...params, logs: [log] })).toEqual([]);
  });

  it('reports an undecodable liquidation from the registered emitter', () => {
    const log = { ...liquidation(owner, other), data: '0x' } as const;
    const findings = findUnexpectedPositionChanges({ ...params, logs: [log] });

    expect(findings).toHaveLength(1);
    expect(findings[0]).toBeInstanceOf(UnexpectedPositionChangeError);
    expect(findings[0]).toMatchObject({ protocol, event: 'Liquidate', owner, marketId: undefined });
    expect(findings[0]?.cause).toBeInstanceOf(Error);
  });
});

it('does not exempt a Blue liquidation on the same market as a leverage operation', () => {
  const log = blueLiquidation(owner, other);
  const findings = findUnexpectedPositionChanges({
    ...params,
    logs: [log],
    leverage: { marketId, logs: new Set([log]) },
  });

  expect(findings).toHaveLength(1);
  expect(findings[0]).toMatchObject({ protocol: 'Blue', event: 'Liquidate', owner, marketId });
});
