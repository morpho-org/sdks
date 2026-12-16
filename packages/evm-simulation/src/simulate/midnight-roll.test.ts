import { ChainId, getChainAddress, getChainAddresses, MarketUtils } from '@morpho-org/blue-sdk';
import { blueAbi, midnightBlueFallbackRollingAbi } from '@morpho-org/morpho-sdk/abis';
import { MarketUtils as MidnightMarketUtils } from '@morpho-org/morpho-sdk/midnight/utils';
import {
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  getAddress,
  type Hex,
  maxUint256,
} from 'viem';
import { describe, expect, test } from 'vitest';

import type { MidnightRollOperationLimit } from '../limits.js';
import type { RawLog } from '../types.js';
import type { ParsedTransaction } from './request/parse-request.js';

import { MidnightRollMismatchError } from '../errors.js';
import {
  matchMidnightRollCall,
  midnightRollApprovals,
  planMidnightRollReads,
  verifyMidnightRoll,
} from './midnight-roll.js';

const CHAIN_ID = ChainId.BaseMainnet;
const { blue: MORPHO, midnight: MIDNIGHT } = getChainAddresses(CHAIN_ID);
const ROLLING = getChainAddress(CHAIN_ID, 'blueFallbackRolling');
const IRM = getChainAddress(CHAIN_ID, 'adaptiveCurveIrm');
const OWNER = getAddress('0x111111111111111111111111111111111111abCD');
const OTHER = getAddress('0x2222222222222222222222222222222222222222');
const LOAN = getAddress('0x00000000000000000000000000000000000000A1');
const COLLATERAL = getAddress('0x00000000000000000000000000000000000000C1');
const ORACLE = getAddress('0x00000000000000000000000000000000000000D1');
const LLTV = 860_000_000_000_000_000n;

const MARKET = {
  chainId: BigInt(CHAIN_ID),
  midnight: MIDNIGHT as Address,
  loanToken: LOAN,
  collateralParams: [{ token: COLLATERAL, lltv: LLTV, liquidationCursor: 0n, oracle: ORACLE }],
  maturity: 2_000_000_000n,
  rcfThreshold: 0n,
  enterGate: '0x0000000000000000000000000000000000000000' as Address,
  liquidatorGate: '0x0000000000000000000000000000000000000000' as Address,
} as const;
const MIDNIGHT_ID = MidnightMarketUtils.toId(MARKET);
const BLUE_PARAMS = {
  loanToken: LOAN,
  collateralToken: COLLATERAL,
  oracle: ORACLE,
  irm: IRM,
  lltv: LLTV,
} as const;
const BLUE_ID = MarketUtils.getMarketId(BLUE_PARAMS);
const CONFIG = {
  start: 100n,
  end: 1_000n,
  incentiveAtStart: 0n,
  incentiveAtEnd: 0n,
  minRollableAssets: maxUint256,
} as const;

const LIMIT: MidnightRollOperationLimit = {
  type: 'midnightBlueFallbackRollingRoll',
  account: OWNER,
  marketId: MIDNIGHT_ID,
  blueMarketId: BLUE_ID,
  collateralIndex: 0n,
  assets: 1_000n,
  config: CONFIG,
};

const rollCall = (
  overrides: {
    readonly to?: Address;
    readonly from?: Address;
    readonly value?: bigint;
    readonly blue?: typeof BLUE_PARAMS;
    readonly user?: Address;
    readonly assets?: bigint;
    readonly end?: bigint;
  } = {},
): ParsedTransaction => ({
  from: overrides.from ?? OWNER,
  to: overrides.to ?? ROLLING,
  value: overrides.value ?? 0n,
  data: encodeFunctionData({
    abi: midnightBlueFallbackRollingAbi,
    functionName: 'roll',
    args: [
      MARKET,
      overrides.blue ?? BLUE_PARAMS,
      overrides.user ?? OWNER,
      CONFIG.start,
      overrides.end ?? CONFIG.end,
      CONFIG.incentiveAtStart,
      CONFIG.incentiveAtEnd,
      CONFIG.minRollableAssets,
      overrides.assets ?? 1_000n,
    ],
  }),
});

const match = (transactions: readonly ParsedTransaction[], limit = LIMIT) =>
  matchMidnightRollCall({
    limit,
    transactions,
    owner: OWNER,
    rolling: ROLLING,
  });

const mismatch = (thunk: () => unknown) => {
  try {
    thunk();
  } catch (error) {
    expect(error).toBeInstanceOf(MidnightRollMismatchError);
    const { reason, field, transactionIndex } = error as MidnightRollMismatchError;
    return { reason, field, transactionIndex };
  }
  throw new Error('expected a MidnightRollMismatchError');
};

describe('matchMidnightRollCall', () => {
  test('default: matches the one sender roll with the limit values', () => {
    expect(match([{ from: OWNER, to: OTHER, data: '0x', value: 0n }, rollCall()])).toEqual({
      limit: LIMIT,
      transactionIndex: 1,
      rolling: ROLLING,
    });
  });

  test.each([
    {
      label: 'another account',
      limit: { ...LIMIT, account: OTHER },
      txs: [rollCall()],
      expected: { reason: 'account', field: 'account', transactionIndex: undefined },
    },
    {
      label: 'no roll',
      limit: LIMIT,
      txs: [{ from: OWNER, to: ROLLING, data: '0x' as Hex, value: 0n }],
      expected: { reason: 'missingCall', field: undefined, transactionIndex: undefined },
    },
    {
      label: 'a roll for another user',
      limit: LIMIT,
      txs: [rollCall({ user: OTHER })],
      expected: { reason: 'missingCall', field: undefined, transactionIndex: undefined },
    },
    {
      label: 'a roll sent by another account',
      limit: LIMIT,
      txs: [rollCall({ from: OTHER })],
      expected: { reason: 'missingCall', field: undefined, transactionIndex: undefined },
    },
    {
      label: 'two rolls',
      limit: LIMIT,
      txs: [rollCall(), rollCall()],
      expected: { reason: 'ambiguousCall', field: undefined, transactionIndex: undefined },
    },
    {
      label: 'another target',
      limit: LIMIT,
      txs: [rollCall({ to: OTHER })],
      expected: { reason: 'wrongTarget', field: undefined, transactionIndex: 0 },
    },
    {
      label: 'native value',
      limit: LIMIT,
      txs: [rollCall({ value: 1n })],
      expected: { reason: 'calldata', field: 'value', transactionIndex: 0 },
    },
    {
      label: 'another amount',
      limit: LIMIT,
      txs: [rollCall({ assets: 999n })],
      expected: { reason: 'calldata', field: 'assets', transactionIndex: 0 },
    },
    {
      label: 'another window',
      limit: LIMIT,
      txs: [rollCall({ end: 999n })],
      expected: { reason: 'calldata', field: 'config.end', transactionIndex: 0 },
    },
    {
      label: 'another collateral index',
      limit: { ...LIMIT, collateralIndex: 1n },
      txs: [rollCall()],
      expected: { reason: 'calldata', field: 'collateralIndex', transactionIndex: 0 },
    },
    {
      label: 'another Blue market id',
      limit: { ...LIMIT, blueMarketId: MarketUtils.getMarketId({ ...BLUE_PARAMS, lltv: 1n }) },
      txs: [rollCall()],
      expected: { reason: 'blueMarket', field: 'blueMarketId', transactionIndex: 0 },
    },
    {
      label: 'another oracle',
      limit: { ...LIMIT, blueMarketId: MarketUtils.getMarketId({ ...BLUE_PARAMS, oracle: OTHER }) },
      txs: [rollCall({ blue: { ...BLUE_PARAMS, oracle: OTHER } as never })],
      expected: { reason: 'blueMarket', field: 'oracle', transactionIndex: 0 },
    },
    {
      label: 'another LLTV',
      limit: { ...LIMIT, blueMarketId: MarketUtils.getMarketId({ ...BLUE_PARAMS, lltv: 1n }) },
      txs: [rollCall({ blue: { ...BLUE_PARAMS, lltv: 1n } as never })],
      expected: { reason: 'blueMarket', field: 'lltv', transactionIndex: 0 },
    },
  ])('error: rejects $label', ({ limit, txs, expected }) => {
    expect(mismatch(() => match(txs, limit))).toEqual(expected);
  });

  test("behavior: a Blue market with any IRM matches when its id is the limit's", () => {
    const limit = {
      ...LIMIT,
      blueMarketId: MarketUtils.getMarketId({ ...BLUE_PARAMS, irm: OTHER }),
    };
    expect(
      match([rollCall({ blue: { ...BLUE_PARAMS, irm: OTHER } as never })], limit),
    ).toMatchObject({
      transactionIndex: 0,
    });
  });
});

describe('midnightRollApprovals', () => {
  test('default: allows the Midnight and Blue authorizations of BlueFallbackRolling', () => {
    expect(midnightRollApprovals(match([rollCall()]), OWNER)).toEqual([
      { type: 'midnightAuthorization', onBehalf: OWNER, authorized: ROLLING },
      { type: 'morphoAuthorization', authorizer: OWNER, authorized: ROLLING },
    ]);
  });
});

describe('planMidnightRollReads', () => {
  test('default: reads the Midnight debt and collateral and the Blue position', () => {
    const reads = planMidnightRollReads({
      call: match([rollCall()]),
      owner: OWNER,
      morpho: MORPHO,
      midnight: MIDNIGHT as Address,
    });
    expect(reads.map(({ kind, to }) => ({ kind, to }))).toEqual([
      { kind: 'midnight.debt', to: MIDNIGHT },
      { kind: 'midnight.collateral', to: MIDNIGHT },
      { kind: 'morpho.position', to: MORPHO },
    ]);
    expect(new Set(reads.map(({ id }) => id)).size).toBe(3);
  });
});

const borrowLog = (assets: bigint, shares = assets, onBehalf: Address = OWNER): RawLog => ({
  address: MORPHO,
  topics: encodeEventTopics({
    abi: blueAbi,
    eventName: 'Borrow',
    args: { id: BLUE_ID, onBehalf, receiver: ROLLING },
  }) as RawLog['topics'],
  data: encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
    [ROLLING, assets, shares],
  ),
});

const reads = (debt: bigint, collateral: bigint, position: readonly [bigint, bigint, bigint]) =>
  new Map<string, bigint | { supplyShares: bigint; borrowShares: bigint; collateral: bigint }>([
    ['midnight-roll:debt', debt],
    ['midnight-roll:collateral', collateral],
    [
      'midnight-roll:blue-position',
      { supplyShares: position[0], borrowShares: position[1], collateral: position[2] },
    ],
  ]);

const verify = (params: {
  readonly after?: ReturnType<typeof reads>;
  readonly before?: ReturnType<typeof reads>;
  readonly logs?: readonly RawLog[];
  readonly limit?: MidnightRollOperationLimit;
}) =>
  verifyMidnightRoll({
    call: { limit: params.limit ?? LIMIT, transactionIndex: 0, rolling: ROLLING },
    owner: OWNER,
    morpho: MORPHO,
    before: params.before ?? reads(1_000n, 3_000n, [0n, 0n, 0n]),
    after: params.after ?? reads(0n, 0n, [0n, 1_000n, 3_000n]),
    logs: [params.logs ?? [borrowLog(1_000n)]],
  }).map(({ reason, field, expected, observed }) => ({ reason, field, expected, observed }));

describe('verifyMidnightRoll', () => {
  test('default: a full roll moves the whole debt and collateral to Blue', () => {
    expect(verify({})).toEqual([]);
  });

  test('default: a partial roll moves pro-rata collateral, rounded down', () => {
    // 1_000 * 333 / 999 = 333.33: the roll moves 333 collateral, not 334.
    const partial = (moved: bigint) =>
      verify({
        limit: { ...LIMIT, assets: 333n },
        before: reads(999n, 1_000n, [0n, 0n, 0n]),
        after: reads(666n, 1_000n - moved, [0n, 333n, moved]),
        logs: [borrowLog(333n)],
      });
    expect(partial(333n)).toEqual([]);
    expect(partial(334n)).not.toEqual([]);
  });

  test('default: an incentive up to incentiveAtEnd is accepted on the Blue borrow', () => {
    expect(
      verify({
        limit: { ...LIMIT, config: { ...CONFIG, incentiveAtEnd: 10_000_000_000_000_000n } },
        after: reads(0n, 0n, [0n, 1_010n, 3_000n]),
        logs: [borrowLog(1_010n)],
      }),
    ).toEqual([]);
  });

  test('behavior: a decreasing incentive is bounded by incentiveAtStart', () => {
    expect(
      verify({
        limit: { ...LIMIT, config: { ...CONFIG, incentiveAtStart: 10_000_000_000_000_000n } },
        after: reads(0n, 0n, [0n, 1_010n, 3_000n]),
        logs: [borrowLog(1_010n)],
      }),
    ).toEqual([]);
  });

  test('behavior: bundle-wide failures carry no transactionIndex', () => {
    const failures = verifyMidnightRoll({
      call: { limit: LIMIT, transactionIndex: 2, rolling: ROLLING },
      owner: OWNER,
      morpho: MORPHO,
      before: reads(1_000n, 3_000n, [0n, 0n, 0n]),
      after: reads(1n, 0n, [0n, 1_000n, 3_000n]),
      logs: [[borrowLog(1_000n)]],
    });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ reason: 'position', field: 'debt' });
    expect(failures[0]).not.toHaveProperty('transactionIndex', 2);
    expect(failures[0]?.transactionIndex).toBeUndefined();
  });

  test('error: reports each side that moved by another amount', () => {
    expect(
      verify({
        after: reads(1n, 1n, [-1n, 1_001n, 2_998n]),
        logs: [borrowLog(1_001n)],
      }),
    ).toEqual([
      { reason: 'position', field: 'debt', expected: 1_000n, observed: 999n },
      { reason: 'position', field: 'collateral', expected: 3_000n, observed: 2_999n },
      { reason: 'position', field: 'blueCollateral', expected: 3_000n, observed: 2_998n },
      { reason: 'position', field: 'blueBorrow', expected: 1_000n, observed: 1_001n },
      { reason: 'position', field: 'supplyShares', expected: 0n, observed: -1n },
    ]);
  });

  test('error: a Blue borrow below the rolled amount fails', () => {
    expect(verify({ after: reads(0n, 0n, [0n, 999n, 3_000n]), logs: [borrowLog(999n)] })).toEqual([
      { reason: 'position', field: 'blueBorrow', expected: 1_000n, observed: 999n },
    ]);
  });

  test('error: a borrow-share change without Borrow logs is missing debt evidence', () => {
    expect(verify({ logs: [] })).toEqual([
      { reason: 'debtEvidence', field: 'Borrow', expected: undefined, observed: undefined },
    ]);
  });

  test('error: no Midnight debt at the pinned block', () => {
    expect(verify({ before: reads(0n, 3_000n, [0n, 0n, 0n]) })).toEqual([
      { reason: 'noDebt', field: undefined, expected: undefined, observed: undefined },
    ]);
  });

  test('edge: an unreadable side reports nothing here', () => {
    expect(verify({ after: new Map() })).toEqual([]);
  });
});
