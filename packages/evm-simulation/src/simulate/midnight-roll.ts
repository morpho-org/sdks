import { type MarketId, MarketUtils, MathLib } from '@morpho-org/blue-sdk';
import { blueAbi, midnightAbi, midnightBlueFallbackRollingAbi } from '@morpho-org/morpho-sdk/abis';
import { MarketUtils as MidnightMarketUtils } from '@morpho-org/morpho-sdk/midnight/utils';
import {
  type Address,
  BaseError,
  decodeFunctionData,
  encodeFunctionData,
  type Hex,
  isAddressEqual,
} from 'viem';

import type { ApprovalLimit, MidnightRollOperationLimit } from '../limits.js';
import type { RawLog } from '../types.js';
import type { ParsedTransaction } from './request/parse-request.js';
import type { StateRead } from './state/contract.js';
import type { StateValue } from './state/read-state.js';

import { MidnightRollMismatchError, type MidnightRollMismatchReason } from '../errors.js';
import { debtChange } from './leverage-operations.js';

/**
 * The sender call that runs a BlueFallbackRolling roll, matched to its limit before execution.
 *
 * @internal
 */
export interface MidnightRollCall {
  /** The roll limit the call runs. */
  readonly limit: MidnightRollOperationLimit;
  /** Zero-based index of the call in the caller's transactions. */
  readonly transactionIndex: number;
  /** The chain's registered BlueFallbackRolling, the call's target. */
  readonly rolling: Address;
}

type RollArgs = Extract<
  ReturnType<typeof decodeFunctionData<typeof midnightBlueFallbackRollingAbi>>,
  { functionName: 'roll' }
>['args'];

const fail = ({
  message,
  ...details
}: {
  readonly reason: MidnightRollMismatchReason;
  readonly message: string;
  readonly transactionIndex?: number;
  readonly field?: string;
  readonly expected?: bigint;
  readonly observed?: bigint;
}) =>
  new MidnightRollMismatchError(
    `Roll "midnightBlueFallbackRollingRoll": ${message} Do not sign this request.`,
    details,
  );

function decodeRoll(transaction: ParsedTransaction): RollArgs | undefined {
  try {
    const call = decodeFunctionData({
      abi: midnightBlueFallbackRollingAbi,
      data: transaction.data.toLowerCase() as Hex,
    });
    return call.functionName === 'roll' ? call.args : undefined;
  } catch (error) {
    if (!(error instanceof BaseError)) {
      throw error;
    }
    return undefined;
  }
}

function midnightId(args: RollArgs): Hex | undefined {
  try {
    return MidnightMarketUtils.toId(args[0]);
  } catch {
    return undefined;
  }
}

/** The first argument of `args` that differs from the limit, as a field name and its two values. */
function calldataMismatch(
  limit: MidnightRollOperationLimit,
  { args, collateralIndex }: { readonly args: RollArgs; readonly collateralIndex: bigint },
): { readonly field: string; readonly expected: bigint; readonly observed: bigint } | undefined {
  const [, , , start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets, assets] = args;
  const { config } = limit;
  const fields = [
    ['config.start', config.start, start],
    ['config.end', config.end, end],
    ['config.incentiveAtStart', config.incentiveAtStart, incentiveAtStart],
    ['config.incentiveAtEnd', config.incentiveAtEnd, incentiveAtEnd],
    ['config.minRollableAssets', config.minRollableAssets, minRollableAssets],
    ['assets', limit.assets, assets],
    ['collateralIndex', limit.collateralIndex, collateralIndex],
  ] as const;
  const mismatch = fields.find(([, expected, observed]) => expected !== observed);
  return mismatch === undefined
    ? undefined
    : { field: mismatch[0], expected: mismatch[1], observed: mismatch[2] };
}

/**
 * The Blue market field that does not match the rolled collateral, if any: the Blue market must be the limit's, lend
 * the Midnight loan token and take the collateral's token, oracle and LLTV. Any IRM is accepted.
 */
function blueMarketMismatch(limit: MidnightRollOperationLimit, args: RollArgs): string | undefined {
  const [market, blue] = args;
  const collateral = market.collateralParams[Number(limit.collateralIndex)];
  if (collateral === undefined) {
    return 'collateralIndex';
  }
  if (MarketUtils.getMarketId(blue).toLowerCase() !== limit.blueMarketId.toLowerCase()) {
    return 'blueMarketId';
  }
  const pinned = [
    ['loanToken', blue.loanToken, market.loanToken],
    ['collateralToken', blue.collateralToken, collateral.token],
    ['oracle', blue.oracle, collateral.oracle],
  ] as const;
  const field = pinned.find(([, signed, expected]) => !isAddressEqual(signed, expected));
  if (field !== undefined) {
    return field[0];
  }
  return blue.lltv === collateral.lltv ? undefined : 'lltv';
}

/**
 * Matches the one sender call that runs the roll limit: a `roll` for `account` on the limit's Midnight market,
 * sent to the chain's registered BlueFallbackRolling with no native value, signing the limit's collateral index,
 * amount and configuration, into the limit's Blue market, which must lend the Midnight loan token against the
 * rolled collateral's token, oracle and LLTV.
 *
 * @internal
 * @param params - The limit, the caller's transactions, the sender and the registered contract.
 * @param params.limit - The roll limit.
 * @param params.transactions - The caller's transactions.
 * @param params.owner - Transaction sender, whose position is rolled.
 * @param params.rolling - The chain's registered BlueFallbackRolling.
 * @returns The matched call.
 * @throws {MidnightRollMismatchError} when the limit's `account` is not the sender, no single call matches or the
 *   call disagrees with the limit.
 */
export function matchMidnightRollCall(params: {
  readonly limit: MidnightRollOperationLimit;
  readonly transactions: readonly ParsedTransaction[];
  readonly owner: Address;
  readonly rolling: Address;
}): MidnightRollCall {
  const { limit, owner, rolling } = params;
  if (!isAddressEqual(limit.account, owner)) {
    throw fail({
      reason: 'account',
      message: `it was built for account "${limit.account}", but the sender is "${owner}". Build it for the sender.`,
      field: 'account',
    });
  }
  const candidates = params.transactions.flatMap((transaction, index) => {
    const args = isAddressEqual(transaction.from, owner) ? decodeRoll(transaction) : undefined;
    return args !== undefined &&
      isAddressEqual(args[2], owner) &&
      midnightId(args)?.toLowerCase() === limit.marketId.toLowerCase()
      ? [{ transaction, index, args }]
      : [];
  });
  const [candidate] = candidates;
  if (candidate === undefined) {
    throw fail({
      reason: 'missingCall',
      message: `no sender call runs "roll" for the sender on Midnight market "${limit.marketId}".`,
    });
  }
  if (candidates.length > 1) {
    throw fail({
      reason: 'ambiguousCall',
      message: `${candidates.length} sender calls run "roll" on this market.`,
    });
  }
  const { transaction, index: transactionIndex, args } = candidate;
  if (!isAddressEqual(transaction.to, rolling)) {
    throw fail({
      reason: 'wrongTarget',
      message: `the call targets "${transaction.to}", not the registered BlueFallbackRolling "${rolling}".`,
      transactionIndex,
    });
  }
  if (transaction.value !== 0n) {
    throw fail({
      reason: 'calldata',
      message: `its msg.value "${transaction.value}" is not zero.`,
      transactionIndex,
      field: 'value',
      expected: 0n,
      observed: transaction.value,
    });
  }
  // Like the SDK, the rolled collateral is the one whose token, oracle and LLTV the Blue market takes; falling back
  // to the token alone reports an oracle or LLTV mismatch as `blueMarket` rather than as a missing collateral.
  const exact = args[0].collateralParams.findIndex(
    (entry) =>
      isAddressEqual(entry.token, args[1].collateralToken) &&
      isAddressEqual(entry.oracle, args[1].oracle) &&
      entry.lltv === args[1].lltv,
  );
  const collateral =
    exact >= 0
      ? exact
      : args[0].collateralParams.findIndex((entry) =>
          isAddressEqual(entry.token, args[1].collateralToken),
        );
  const mismatch = calldataMismatch(limit, { args, collateralIndex: BigInt(collateral) });
  if (mismatch !== undefined) {
    throw fail({
      reason: 'calldata',
      message: `its signed ${mismatch.field} "${mismatch.observed}" is not the expected "${mismatch.expected}".`,
      transactionIndex,
      ...mismatch,
    });
  }
  const blueField = blueMarketMismatch(limit, args);
  if (blueField !== undefined) {
    throw fail({
      reason: 'blueMarket',
      message: `its Blue market's ${blueField} does not match collateral ${limit.collateralIndex} of the Midnight market.`,
      transactionIndex,
      field: blueField,
    });
  }
  return { limit, transactionIndex, rolling };
}

/**
 * Permissions a roll needs from the sender: its Midnight and Morpho Blue authorizations of BlueFallbackRolling.
 *
 * @internal
 * @param call - The matched roll call.
 * @param owner - Transaction sender.
 * @returns Approval limits to union with the request's.
 */
export function midnightRollApprovals(call: MidnightRollCall, owner: Address): ApprovalLimit[] {
  return [
    { type: 'midnightAuthorization', onBehalf: owner, authorized: call.rolling },
    { type: 'morphoAuthorization', authorizer: owner, authorized: call.rolling },
  ];
}

const DEBT_READ_ID = 'midnight-roll:debt';
const COLLATERAL_READ_ID = 'midnight-roll:collateral';
const POSITION_READ_ID = 'midnight-roll:blue-position';

/**
 * State reads a roll is measured with, before and after the bundle: the sender's Midnight debt and rolled collateral,
 * and its Blue position on the target market.
 *
 * @internal
 * @param params - The matched call and the addresses it reads.
 * @param params.call - The matched roll call.
 * @param params.owner - Transaction sender.
 * @param params.morpho - The chain's Morpho Blue.
 * @param params.midnight - The chain's Midnight.
 * @returns The reads, under ids no other read uses.
 */
export function planMidnightRollReads(params: {
  readonly call: MidnightRollCall;
  readonly owner: Address;
  readonly morpho: Address;
  readonly midnight: Address;
}): StateRead[] {
  const { call, owner, morpho, midnight } = params;
  const { marketId, blueMarketId, collateralIndex } = call.limit;
  return [
    {
      kind: 'midnight.debt',
      id: DEBT_READ_ID,
      to: midnight,
      midnight,
      marketId,
      owner,
      data: encodeFunctionData({ abi: midnightAbi, functionName: 'debt', args: [marketId, owner] }),
    },
    {
      kind: 'midnight.collateral',
      id: COLLATERAL_READ_ID,
      to: midnight,
      midnight,
      marketId,
      collateralIndex,
      owner,
      data: encodeFunctionData({
        abi: midnightAbi,
        functionName: 'collateral',
        args: [marketId, owner, collateralIndex],
      }),
    },
    {
      kind: 'morpho.position',
      id: POSITION_READ_ID,
      to: morpho,
      morpho,
      marketId: blueMarketId,
      owner,
      data: encodeFunctionData({
        abi: blueAbi,
        functionName: 'position',
        args: [blueMarketId, owner],
      }),
    },
  ];
}

type Position = Exclude<StateValue, bigint>;

/**
 * Checks a roll's measured effects after execution: the sender's Midnight debt falls by exactly `assets`, its rolled
 * Midnight collateral by exactly `collateral * assets / debt` (rounded down, at the pinned block), its Blue collateral
 * rises by that amount, its Blue borrow by at least `assets` and at most `assets` plus the configuration's largest
 * incentive, and its Blue supply shares do not fall.
 *
 * @internal
 * @param params - The matched call, its measurements and the logs of the caller's transactions.
 * @param params.call - The matched roll call.
 * @param params.owner - Transaction sender.
 * @param params.morpho - The chain's Morpho Blue.
 * @param params.before - Decoded reads before the bundle, by read id.
 * @param params.after - Decoded reads after the bundle, by read id.
 * @param params.logs - Logs of each caller transaction.
 * @returns The failures; empty when the roll moved the positions as its limit implies.
 */
export function verifyMidnightRoll(params: {
  readonly call: MidnightRollCall;
  readonly owner: Address;
  readonly morpho: Address;
  readonly before: ReadonlyMap<string, StateValue>;
  readonly after: ReadonlyMap<string, StateValue>;
  readonly logs: readonly (readonly RawLog[])[];
}): MidnightRollMismatchError[] {
  const { call, owner, before, after } = params;
  const { limit } = call;
  const debtBefore = before.get(DEBT_READ_ID);
  const debtAfter = after.get(DEBT_READ_ID);
  const collateralBefore = before.get(COLLATERAL_READ_ID);
  const collateralAfter = after.get(COLLATERAL_READ_ID);
  const positionBefore = before.get(POSITION_READ_ID) as Position | undefined;
  const positionAfter = after.get(POSITION_READ_ID) as Position | undefined;
  // An unreadable value is already reported as unavailable.
  if (
    typeof debtBefore !== 'bigint' ||
    typeof debtAfter !== 'bigint' ||
    typeof collateralBefore !== 'bigint' ||
    typeof collateralAfter !== 'bigint' ||
    positionBefore === undefined ||
    positionAfter === undefined
  ) {
    return [];
  }
  if (debtBefore === 0n) {
    return [
      fail({
        reason: 'noDebt',
        message: 'the position has no Midnight debt at the pinned block.',
      }),
    ];
  }
  const debt = debtChange({
    logs: params.logs.flat(),
    morpho: params.morpho,
    owner,
    marketId: limit.blueMarketId as MarketId,
    sharesAdded: positionAfter.borrowShares - positionBefore.borrowShares,
  });
  if (!('change' in debt)) {
    return [fail({ reason: 'debtEvidence', message: debt.message, field: debt.field })];
  }
  const collateralMoved = MathLib.mulDivDown(collateralBefore, limit.assets, debtBefore);
  const { incentiveAtStart, incentiveAtEnd } = limit.config;
  const maxIncentive = MathLib.mulDivDown(
    limit.assets,
    incentiveAtStart > incentiveAtEnd ? incentiveAtStart : incentiveAtEnd,
    MathLib.WAD,
  );
  const checks = [
    ['debt', debtBefore - debtAfter, limit.assets, limit.assets],
    ['collateral', collateralBefore - collateralAfter, collateralMoved, collateralMoved],
    [
      'blueCollateral',
      positionAfter.collateral - positionBefore.collateral,
      collateralMoved,
      collateralMoved,
    ],
    ['blueBorrow', debt.change, limit.assets, limit.assets + maxIncentive],
    ['supplyShares', positionAfter.supplyShares - positionBefore.supplyShares, 0n, undefined],
  ] as const;
  return checks.flatMap(([field, observed, minimum, maximum]) => {
    if (observed >= minimum && (maximum === undefined || observed <= maximum)) {
      return [];
    }
    const expected = observed < minimum ? minimum : (maximum ?? minimum);
    return [
      fail({
        reason: 'position',
        message: `the ${field} change "${observed}" is ${observed < minimum ? 'below the minimum' : 'above the maximum'} "${expected}".`,
        field,
        expected,
        observed,
      }),
    ];
  });
}
