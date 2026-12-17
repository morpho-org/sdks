import { blueAbi } from '@morpho-org/morpho-sdk/abis';
import {
  type Address,
  decodeEventLog,
  getAbiItem,
  getAddress,
  type Hex,
  isAddressEqual,
  toEventSelector,
} from 'viem';

import type { RawLog } from '../types.js';
import type { BluePositionDelta } from './types.js';

/**
 * Net Blue position changes per market and account, from the supply, withdraw, borrow, repay and
 * collateral events `morpho` emitted. Events from any other address, liquidations and other Morpho
 * events are ignored. A position event whose payload does not decode throws, so a malformed RPC
 * response never drops a position change.
 * Zero changes are dropped; the rest are sorted by market id, then account. @internal
 */
export function decodeBluePositions(
  logs: readonly RawLog[],
  morpho: Address | undefined,
): readonly BluePositionDelta[] {
  if (morpho === undefined) {
    return [];
  }
  const deltas = new Map<
    string,
    { -readonly [K in keyof BluePositionDelta]: BluePositionDelta[K] }
  >();
  for (const log of logs) {
    if (!isAddressEqual(log.address, morpho)) {
      continue;
    }
    const event = decodeBlueEvent(log);
    if (event === undefined) {
      continue;
    }
    const { id, onBehalf } = event.args;
    const key = `${id}:${onBehalf}`.toLowerCase();
    const delta = deltas.get(key) ?? {
      marketId: id,
      account: getAddress(onBehalf),
      supplyShares: 0n,
      borrowShares: 0n,
      collateral: 0n,
    };
    switch (event.eventName) {
      case 'Supply':
        delta.supplyShares += event.args.shares;
        break;
      case 'Withdraw':
        delta.supplyShares -= event.args.shares;
        break;
      case 'Borrow':
        delta.borrowShares += event.args.shares;
        break;
      case 'Repay':
        delta.borrowShares -= event.args.shares;
        break;
      case 'SupplyCollateral':
        delta.collateral += event.args.assets;
        break;
      case 'WithdrawCollateral':
        delta.collateral -= event.args.assets;
        break;
    }
    deltas.set(key, delta);
  }
  return [...deltas.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, delta]) => Object.freeze(delta))
    .filter(
      ({ supplyShares, borrowShares, collateral }) =>
        supplyShares !== 0n || borrowShares !== 0n || collateral !== 0n,
    );
}

const POSITION_SELECTORS = new Set(
  (
    ['Supply', 'Withdraw', 'Borrow', 'Repay', 'SupplyCollateral', 'WithdrawCollateral'] as const
  ).map((name) => toEventSelector(getAbiItem({ abi: blueAbi, name }))),
);

function decodeBlueEvent(log: RawLog) {
  const selector = log.topics[0]?.toLowerCase();
  if (selector === undefined || !POSITION_SELECTORS.has(selector as Hex)) {
    return undefined;
  }
  const decoded = decodeEventLog({
    abi: blueAbi,
    topics: log.topics as [Hex, ...Hex[]],
    data: log.data,
  });
  switch (decoded.eventName) {
    case 'Supply':
    case 'Withdraw':
    case 'Borrow':
    case 'Repay':
    case 'SupplyCollateral':
    case 'WithdrawCollateral':
      return decoded;
    default:
      return undefined;
  }
}
