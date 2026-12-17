import { midnightCancelAndMake } from '@morpho-org/morpho-sdk';
import { midnightEventsAbi, priceRatifierV1Abi } from '@morpho-org/morpho-sdk/midnight/abis';
import { getChainAddress } from '@morpho-org/morpho-ts';
import {
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  type Hex,
  maxUint128,
  maxUint256,
  zeroHash,
} from 'viem';
import { base } from 'viem/chains';
import { describe, expect, it } from 'vitest';

import type { SimulationEffect } from '../limits.js';
import type { RawCall, RawLog } from '../types.js';

import { SimulationEffectError, SimulationValidationError } from '../errors.js';
import { verifyControlCalls, verifyPublicationCalls } from './control-calls.js';
import { effectApprovals, verifyEffects } from './effects.js';
import { parseEffects } from './request/effects.js';

const owner: Address = '0x0000000000000000000000000000000000000001';
const other: Address = '0x0000000000000000000000000000000000000002';
const ratifier = getChainAddress(base.id, 'priceRatifierV1');
const root = `0x${'11'.repeat(32)}` as Hex;
const cancelled = `0x${'22'.repeat(32)}` as Hex;
const addresses = {
  morpho: getChainAddress(base.id, 'blue'),
  midnight: getChainAddress(base.id, 'midnight'),
  midnightBundlesV2: getChainAddress(base.id, 'midnightBundlesV2'),
  midnightRatifiers: [ratifier, getChainAddress(base.id, 'rateRatifierV1')],
};
const effect: SimulationEffect = {
  type: 'midnightPublication',
  onBehalf: owner,
  ratifier,
  root,
  cancelledGroups: [cancelled],
};
const publication = ({
  publishedRoot = root,
  groups = [cancelled],
}: { publishedRoot?: Hex; groups?: readonly Hex[] } = {}) => {
  const { to, data } = midnightCancelAndMake({
    chainId: base.id,
    cancellations: groups.map((group) => ({ group, maxConsumed: 0n })),
    deadline: maxUint256,
    publication: {
      ratifier,
      root: publishedRoot,
      groups: [`0x${'33'.repeat(32)}`],
      payload: '0x00',
    },
  });
  return { from: owner, to, data, value: 0n };
};
const ratified = (maker: Address = owner, emitter: Address = ratifier): RawLog => ({
  address: emitter,
  topics: encodeEventTopics({
    abi: priceRatifierV1Abi,
    eventName: 'SetIsRootRatified',
    args: { caller: addresses.midnightBundlesV2, maker, root },
  }) as RawLog['topics'],
  data: encodeAbiParameters([{ type: 'bool' }], [true]),
});
const consumed = (group: Hex): RawLog => ({
  address: addresses.midnight,
  topics: encodeEventTopics({
    abi: midnightEventsAbi,
    eventName: 'SetConsumed',
    args: { caller: addresses.midnightBundlesV2, onBehalf: owner, group },
  }) as RawLog['topics'],
  data: encodeAbiParameters([{ type: 'uint256' }], [maxUint128]),
});
const verify = (logs: readonly RawLog[]) =>
  verifyEffects({
    effects: [effect],
    addresses,
    calls: [{ status: 'success', logs, returnData: '0x' } as unknown as RawCall],
    transactions: [publication()],
    transferOptions: { chainId: base.id },
  });

describe('midnightPublication effect', () => {
  it('default: passes with the root ratified for the maker and every cancelled group consumed', () => {
    expect(verify([consumed(cancelled), ratified()])).toEqual([]);
  });

  it.each([
    ['no ratification', [consumed(cancelled)]],
    ['a ratification for another maker', [consumed(cancelled), ratified(other)]],
    ['a ratification from an unregistered ratifier', [consumed(cancelled), ratified(owner, other)]],
    ['a cancelled group left unconsumed', [ratified()]],
  ])('error: SimulationEffectError with %s', (_, logs) => {
    expect(verify(logs)[0]).toBeInstanceOf(SimulationEffectError);
  });

  it('behavior: allows only the ratifier grant on Midnight in its transaction', () => {
    expect(effectApprovals([effect], { txIdx: 0, transactionCount: 1 })).toEqual([
      { type: 'midnightAuthorization', onBehalf: owner, authorized: ratifier },
    ]);
  });

  it('default: the unfunded bundle call for that root and those groups is the declared control call', () => {
    expect(
      verifyControlCalls({ effects: [effect], transactions: [publication()], addresses }),
    ).toEqual([]);
  });

  it.each([
    ['another root', publication({ publishedRoot: `0x${'44'.repeat(32)}` })],
    ['a missing cancellation', publication({ groups: [] })],
    ['an extra cancellation', publication({ groups: [cancelled, `0x${'55'.repeat(32)}`] })],
    ['another sender', { ...publication(), from: other }],
  ])('error: rejects a bundle call with %s', (_, transaction) => {
    expect(
      verifyControlCalls({ effects: [effect], transactions: [transaction], addresses })[0],
    ).toBeInstanceOf(SimulationEffectError);
  });

  it('behavior: beside operations, the publication transaction must still be the declared bundle call', () => {
    const operationTransaction = { from: owner, to: other, data: '0x' as Hex, value: 0n };
    const bound = { ...effect, txIdx: 0 };
    expect(
      verifyPublicationCalls({
        effects: [bound],
        transactions: [publication(), operationTransaction],
        addresses,
      }),
    ).toEqual([]);
    expect(
      verifyPublicationCalls({
        effects: [bound],
        transactions: [
          publication({ groups: [cancelled, `0x${'55'.repeat(32)}`] }),
          operationTransaction,
        ],
        addresses,
      })[0],
    ).toBeInstanceOf(SimulationEffectError);
  });

  it('default: parses a valid effect and lowercases its bytes32 values', () => {
    expect(parseEffects([{ ...effect, root: root.toUpperCase().replace('0X', '0x') }], 1)).toEqual([
      effect,
    ]);
  });

  it.each([
    ['a zero root', { ...effect, root: zeroHash }],
    ['a short root', { ...effect, root: '0x11' }],
    ['a non-array cancelledGroups', { ...effect, cancelledGroups: cancelled }],
    ['a duplicate cancelled group', { ...effect, cancelledGroups: [cancelled, cancelled] }],
    ['an unknown field', { ...effect, payload: '0x00' }],
  ])('error: SimulationValidationError for %s', (_, raw) => {
    expect(() => parseEffects([raw], 1)).toThrow(SimulationValidationError);
  });
});
