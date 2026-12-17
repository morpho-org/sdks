import { blueAbi } from '@morpho-org/morpho-sdk/abis';
import { type Address, encodeEventTopics, encodeAbiParameters, type Hex } from 'viem';
import { describe, expect, test } from 'vitest';

import type { RawLog } from '../types.js';

import { decodeBluePositions } from './outcome.js';

const topics = (...args: Parameters<typeof encodeEventTopics>) =>
  encodeEventTopics(...args) as readonly Hex[];

const MORPHO: Address = '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb';
const OTHER: Address = '0x0000000000000000000000000000000000000Bad';
const OWNER: Address = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
const RECEIVER: Address = '0x000000000000000000000000000000000000c0eE';
const MARKET_A: Hex = `0x${'0a'.repeat(32)}`;
const MARKET_B: Hex = `0x${'0b'.repeat(32)}`;

const supply = (id: Hex, onBehalf: Address, shares: bigint, address: Address = MORPHO): RawLog => ({
  address,
  topics: topics({
    abi: blueAbi,
    eventName: 'Supply',
    args: { id, caller: OWNER, onBehalf },
  }),
  data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [1n, shares]),
});
const withdraw = (id: Hex, shares: bigint): RawLog => ({
  address: MORPHO,
  topics: topics({
    abi: blueAbi,
    eventName: 'Withdraw',
    args: { id, onBehalf: OWNER, receiver: RECEIVER },
  }),
  data: encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
    [OWNER, 1n, shares],
  ),
});
const borrow = (id: Hex, shares: bigint): RawLog => ({
  address: MORPHO,
  topics: topics({
    abi: blueAbi,
    eventName: 'Borrow',
    args: { id, onBehalf: OWNER, receiver: RECEIVER },
  }),
  data: encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
    [OWNER, 1n, shares],
  ),
});
const repay = (id: Hex, shares: bigint): RawLog => ({
  address: MORPHO,
  topics: topics({
    abi: blueAbi,
    eventName: 'Repay',
    args: { id, caller: OWNER, onBehalf: OWNER },
  }),
  data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [1n, shares]),
});
const supplyCollateral = (id: Hex, assets: bigint): RawLog => ({
  address: MORPHO,
  topics: topics({
    abi: blueAbi,
    eventName: 'SupplyCollateral',
    args: { id, caller: OWNER, onBehalf: OWNER },
  }),
  data: encodeAbiParameters([{ type: 'uint256' }], [assets]),
});
const withdrawCollateral = (id: Hex, assets: bigint): RawLog => ({
  address: MORPHO,
  topics: topics({
    abi: blueAbi,
    eventName: 'WithdrawCollateral',
    args: { id, onBehalf: OWNER, receiver: RECEIVER },
  }),
  data: encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [OWNER, assets]),
});

describe('decodeBluePositions', () => {
  test('default: nets every position event per market and account', () => {
    expect(
      decodeBluePositions(
        [
          supply(MARKET_A, OWNER, 10n),
          withdraw(MARKET_A, 4n),
          borrow(MARKET_A, 7n),
          repay(MARKET_A, 2n),
          supplyCollateral(MARKET_A, 9n),
          withdrawCollateral(MARKET_A, 3n),
        ],
        MORPHO,
      ),
    ).toEqual([
      { marketId: MARKET_A, account: OWNER, supplyShares: 6n, borrowShares: 5n, collateral: 6n },
    ]);
  });

  test('behavior: sorts by market then account and checksums accounts', () => {
    const lower = OWNER.toLowerCase() as Address;
    expect(
      decodeBluePositions(
        [supply(MARKET_B, OWNER, 1n), supply(MARKET_A, RECEIVER, 2n), supply(MARKET_A, lower, 3n)],
        MORPHO,
      ).map(({ marketId, account }) => [marketId, account]),
    ).toEqual([
      [MARKET_A, RECEIVER],
      [MARKET_A, OWNER],
      [MARKET_B, OWNER],
    ]);
  });

  test('behavior: drops positions that net to zero', () => {
    expect(
      decodeBluePositions([supply(MARKET_A, OWNER, 5n), withdraw(MARKET_A, 5n)], MORPHO),
    ).toEqual([]);
  });

  test('behavior: ignores logs from another address', () => {
    expect(decodeBluePositions([supply(MARKET_A, OWNER, 5n, OTHER)], MORPHO)).toEqual([]);
  });

  test('behavior: ignores other Morpho events and undecodable logs', () => {
    const accrue: RawLog = {
      address: MORPHO,
      topics: topics({
        abi: blueAbi,
        eventName: 'AccrueInterest',
        args: { id: MARKET_A },
      }),
      data: encodeAbiParameters(
        [{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }],
        [1n, 2n, 3n],
      ),
    };
    const garbage: RawLog = { address: MORPHO, topics: [`0x${'ff'.repeat(32)}`], data: '0x' };
    expect(decodeBluePositions([accrue, garbage], MORPHO)).toEqual([]);
  });

  test('error: throws when a position event payload does not decode', () => {
    const truncated: RawLog = { ...borrow(MARKET_A, 5n), data: '0x01' };
    expect(() => decodeBluePositions([truncated], MORPHO)).toThrow();
  });

  test('behavior: no registered Morpho decodes nothing', () => {
    expect(decodeBluePositions([supply(MARKET_A, OWNER, 5n)], undefined)).toEqual([]);
  });
});
