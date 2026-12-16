import { midnightBlueFallbackRollingAbi } from '@morpho-org/morpho-sdk/abis';
import { encodeAbiParameters, encodeEventTopics, getAddress, type Hex } from 'viem';
import { describe, expect, test } from 'vitest';

import type { MidnightRollConfig } from '../limits.js';

import { ApprovalCheckUnavailableError, UnexpectedMidnightRollConfigError } from '../errors.js';
import { declaredRollConfigs, findUnexpectedRollConfigs } from './roll-configs.js';

const ROLLING = getAddress('0x00000000000000000000000000000000000000f1');
const OWNER = getAddress('0x00000000000000000000000000000000000000A1');
const OTHER = getAddress('0x00000000000000000000000000000000000000B1');
const MIDNIGHT_ID: Hex = `0x${'11'.repeat(32)}`;
const BLUE_ID: Hex = `0x${'22'.repeat(32)}`;
const CONFIG: MidnightRollConfig = {
  start: 100n,
  end: 1_000n,
  incentiveAtStart: 0n,
  incentiveAtEnd: 0n,
  minRollableAssets: 5n,
};

const setConfigLog = ({
  caller = OWNER,
  user = OWNER,
  config = CONFIG,
  enabled = true,
  address = ROLLING,
}: {
  readonly caller?: Hex;
  readonly user?: Hex;
  readonly config?: MidnightRollConfig;
  readonly enabled?: boolean;
  readonly address?: Hex;
} = {}) => ({
  address,
  topics: encodeEventTopics({
    abi: midnightBlueFallbackRollingAbi,
    eventName: 'SetConfig',
    args: { user, midnightId: MIDNIGHT_ID, blueId: BLUE_ID },
  }) as Hex[],
  data: encodeAbiParameters(
    [
      { type: 'address' },
      { type: 'uint256' },
      { type: 'uint256' },
      { type: 'uint256' },
      { type: 'uint256' },
      { type: 'uint256' },
      { type: 'bool' },
    ],
    [
      caller,
      config.start,
      config.end,
      config.incentiveAtStart,
      config.incentiveAtEnd,
      config.minRollableAssets,
      enabled,
    ],
  ),
});

const DECLARED = [
  {
    user: OWNER,
    midnightMarket: MIDNIGHT_ID,
    blueMarket: BLUE_ID,
    config: CONFIG,
    fromTransactionIndex: 1,
    toTransactionIndex: 1,
  },
];
const find = (
  logs: ReturnType<typeof setConfigLog>[],
  declared: Parameters<typeof findUnexpectedRollConfigs>[0]['declared'] = DECLARED,
) =>
  findUnexpectedRollConfigs({
    calls: [{ logs, transactionIndex: 1 }],
    owner: OWNER,
    rolling: ROLLING,
    declared,
  });

describe('findUnexpectedRollConfigs', () => {
  test('default: a declared enabling configuration passes', () => {
    expect(find([setConfigLog()])).toEqual([]);
  });

  test('behavior: disabling events, other users and other emitters are not checked', () => {
    expect(
      find(
        [
          setConfigLog({ enabled: false, config: { ...CONFIG, end: 2_000n } }),
          setConfigLog({ caller: OTHER, user: OTHER }),
          setConfigLog({ address: OTHER }),
        ],
        [],
      ),
    ).toEqual([]);
  });

  test('behavior: without a registered BlueFallbackRolling nothing is checked', () => {
    expect(
      findUnexpectedRollConfigs({
        calls: [{ logs: [setConfigLog()] }],
        owner: OWNER,
        rolling: undefined,
        declared: [],
      }),
    ).toEqual([]);
  });

  test('error: UnexpectedMidnightRollConfigError for any configuration field that differs', () => {
    for (const field of Object.keys(CONFIG) as (keyof MidnightRollConfig)[]) {
      const [failure] = find([
        setConfigLog({ config: { ...CONFIG, [field]: CONFIG[field] + 1n } }),
      ]);
      expect(failure).toBeInstanceOf(UnexpectedMidnightRollConfigError);
      expect(failure).toMatchObject({
        user: OWNER,
        midnightMarket: MIDNIGHT_ID,
        blueMarket: BLUE_ID,
        transactionIndex: 1,
      });
    }
  });

  test('error: UnexpectedMidnightRollConfigError when the sender configures for another user', () => {
    expect(find([setConfigLog({ user: OTHER })])).toEqual([
      expect.any(UnexpectedMidnightRollConfigError),
    ]);
  });

  test('error: ApprovalCheckUnavailableError for an undecodable SetConfig event', () => {
    expect(find([{ ...setConfigLog(), data: '0x' }])).toEqual([
      expect.any(ApprovalCheckUnavailableError),
    ]);
  });
});

describe('declaredRollConfigs', () => {
  const effect = {
    type: 'midnightBlueFallbackRollingSetConfig',
    user: OWNER,
    midnightMarket: MIDNIGHT_ID,
    blueMarket: BLUE_ID,
    config: CONFIG,
  } as const;
  const ROLL = {
    type: 'midnightBlueFallbackRollingRoll',
    account: OWNER,
    marketId: MIDNIGHT_ID,
    blueMarketId: BLUE_ID as never,
    collateralIndex: 0n,
    assets: 1n,
    config: CONFIG,
  } as const;
  const at = (fromTransactionIndex: number, toTransactionIndex = fromTransactionIndex) => ({
    ...DECLARED[0]!,
    fromTransactionIndex,
    toTransactionIndex,
  });

  test('default: the roll limit and enabling effects are declared in the transactions they bind; disabling effects and "none" are not', () => {
    expect(
      declaredRollConfigs({ limits: 'none', transactionCount: 3, rollTransactionIndex: 1 }),
    ).toEqual([]);
    expect(
      declaredRollConfigs({
        limits: {
          roll: ROLL,
          effects: [
            { ...effect, enabled: true, txIdx: 0 },
            { ...effect, enabled: true },
            { ...effect, enabled: false },
          ],
        },
        transactionCount: 3,
        rollTransactionIndex: 1,
      }),
    ).toEqual([at(0, 1), at(0), at(2)]);
  });

  test('edge case: a roll limit without a matched roll transaction declares nothing', () => {
    expect(
      declaredRollConfigs({
        limits: { roll: ROLL },
        transactionCount: 2,
        rollTransactionIndex: undefined,
      }),
    ).toEqual([]);
  });

  test('regression: a declared configuration re-enabled in another transaction after a declared disable fails', () => {
    const declared = declaredRollConfigs({
      limits: {
        effects: [
          { ...effect, enabled: true, txIdx: 0 },
          { ...effect, enabled: false, txIdx: 1 },
        ],
      },
      transactionCount: 3,
      rollTransactionIndex: undefined,
    });
    const failures = findUnexpectedRollConfigs({
      calls: [
        { logs: [setConfigLog()], transactionIndex: 0 },
        { logs: [setConfigLog({ enabled: false })], transactionIndex: 1 },
        { logs: [setConfigLog()], transactionIndex: 2 },
      ],
      owner: OWNER,
      rolling: ROLLING,
      declared,
    });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(UnexpectedMidnightRollConfigError);
    expect(failures[0]).toMatchObject({ transactionIndex: 2 });
  });

  test('edge case: a preparation call cannot enable a declared configuration', () => {
    const failures = findUnexpectedRollConfigs({
      calls: [{ logs: [setConfigLog()] }],
      owner: OWNER,
      rolling: ROLLING,
      declared: DECLARED,
    });
    expect(failures).toHaveLength(1);
  });
});
