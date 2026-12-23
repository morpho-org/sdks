import type { Transaction, TransactionPlan } from '@morpho-org/morpho-sdk';

import { blueAbi, midnightAbi } from '@morpho-org/morpho-sdk/abis';
import { MarketUtils as MidnightMarketUtils } from '@morpho-org/morpho-sdk/midnight/utils';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { midnightAdapterAbi, midnightAdapterRateRatifierV1Abi } from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  decodeAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  isAddress,
} from 'viem';

import type { Assertion } from '../types.js';
import type { MidnightPositionDelta, TransactionPlanGrant } from './types.js';

import { UnexpectedSimulationError } from '../errors.js';

/** A grant the plan gives, without its values. @internal */
export type GrantSubject =
  | {
      readonly type: 'midnightRootRatification';
      readonly contract: Address;
      readonly owner: Address;
      readonly root: Hex;
    }
  | {
      readonly type: 'erc20Allowance';
      readonly token: Address;
      readonly owner: Address;
      readonly spender: Address;
    }
  | {
      readonly type: 'morphoAuthorization' | 'midnightAuthorization' | 'midnightSubRatifier';
      readonly contract: Address;
      readonly owner: Address;
      readonly authorized: Address;
    };

/** The Midnight market struct a plan step names. */
type MidnightMarketStruct = ReturnType<typeof MidnightMarketUtils.toStruct>;

/** A Midnight market the plan names, with its id. @internal */
export interface MidnightSubject {
  readonly marketId: Hex;
  readonly market: MidnightMarketStruct;
  readonly account: Address;
}

/** One view call read before and after the bundle. @internal */
interface PlanRead {
  readonly key: string;
  readonly to: Address;
  readonly data: Hex;
}

/** What the plan's reads observe, keyed by phase and read. @internal */
export type ReadRecorder = Map<string, Hex>;

/** Grants and Midnight markets the plan names, and the reads that observe them. @internal */
export interface PlanReads {
  readonly grants: readonly GrantSubject[];
  readonly midnight: readonly MidnightSubject[];
  readonly reads: readonly PlanRead[];
}

/**
 * Lists every grant the plan's built steps and signature requests give, and every Midnight market
 * its steps name, with the view calls that read each before and after the bundle. Grants come from
 * built `erc20Approval`, `blueAuthorization` and `midnightAuthorization` transactions and from
 * permit and Morpho authorization requests. Duplicates are dropped. @internal
 */
export function planReads(
  plan: TransactionPlan,
  transactions: readonly Readonly<Transaction>[],
): PlanReads {
  const grants = new Map<string, GrantSubject>();
  const add = (grant: GrantSubject) => {
    grants.set(grantKey(grant), grant);
  };
  for (const { to, action } of transactions) {
    if (action.type === 'erc20Approval') {
      add({
        type: 'erc20Allowance',
        token: getAddress(to),
        owner: getAddress(plan.account),
        spender: getAddress(action.args.spender),
      });
    } else if (action.type === 'vaultV2MidnightEnable') {
      add({
        type: 'midnightSubRatifier',
        contract: getAddress(to),
        owner: getAddress(action.args.adapter),
        authorized: getChainAddress(plan.chainId, 'midnightAdapterRateRatifierV1'),
      });
    } else if (action.type === 'vaultV2MidnightApprove') {
      add({
        type: 'midnightRootRatification',
        contract: getAddress(to),
        owner: getAddress(action.args.adapter),
        root: action.args.root,
      });
    } else if (action.type === 'blueAuthorization') {
      add({
        type: 'morphoAuthorization',
        contract: getAddress(to),
        owner: getAddress(plan.account),
        authorized: getAddress(action.args.authorized),
      });
    } else if (action.type === 'midnightAuthorization') {
      add({
        type: 'midnightAuthorization',
        contract: getAddress(to),
        owner: getAddress(action.args.onBehalf),
        authorized: getAddress(action.args.authorized),
      });
    }
  }
  for (const request of plan.signatureRequests) {
    const contract = request.typedData.domain?.verifyingContract;
    if (contract === undefined) {
      continue;
    }
    if (request.kind === 'permit') {
      add({
        type: 'erc20Allowance',
        token: getAddress(contract),
        owner: getAddress(plan.account),
        spender: getAddress(request.args.spender),
      });
    } else {
      add({
        type: 'morphoAuthorization',
        contract: getAddress(contract),
        owner: getAddress(request.args.owner),
        authorized: getAddress(request.args.authorized),
      });
    }
  }
  const midnight = findMidnightMarkets(plan);
  return {
    grants: [...grants.values()],
    midnight,
    reads: [...[...grants.values()].map(toGrantRead), ...midnight.flatMap(toMidnightReads)],
  };
}

/**
 * View-call assertions that record each read's return data under `phase` in `recorder`. They never
 * fail: decoding happens after the bundle, so a malformed answer fails there. @internal
 */
export function toReadAssertions(
  reads: readonly PlanRead[],
  { recorder, phase }: { readonly recorder: ReadRecorder; readonly phase: 'before' | 'after' },
): readonly Assertion[] {
  return reads.map(({ key, to, data }) => ({
    to,
    data,
    check: (returnData: Hex) => {
      recorder.set(`${phase}:${key}`, returnData);
      return undefined;
    },
  }));
}

/** Decodes each grant's value before and after the bundle from `recorder`. @internal */
export function decodeGrants(
  grants: readonly GrantSubject[],
  recorder: ReadRecorder,
): readonly TransactionPlanGrant[] {
  return grants.map((grant) => {
    const key = grantKey(grant);
    if (grant.type === 'erc20Allowance') {
      const decode = (data: Hex) =>
        decodeFunctionResult({ abi: erc20Abi, functionName: 'allowance', data });
      return {
        ...grant,
        before: decode(recorded(recorder, `before:${key}`)),
        after: decode(recorded(recorder, `after:${key}`)),
      };
    }
    const decode = (data: Hex) => decodeAbiParameters([{ type: 'bool' }], data)[0];
    return {
      ...grant,
      before: decode(recorded(recorder, `before:${key}`)),
      after: decode(recorded(recorder, `after:${key}`)),
    };
  });
}

/** Decodes the signer's Midnight position change in each market from `recorder`. @internal */
export function decodeMidnightPositions(
  subjects: readonly MidnightSubject[],
  recorder: ReadRecorder,
): readonly MidnightPositionDelta[] {
  return subjects.map(({ marketId, market, account }) => {
    const base = midnightKey(marketId, account);
    const delta = (key: string, decode: (data: Hex) => bigint) =>
      decode(recorded(recorder, `after:${key}`)) - decode(recorded(recorder, `before:${key}`));
    return {
      marketId,
      account,
      credit: delta(
        `${base}:credit`,
        (data) =>
          decodeFunctionResult({ abi: midnightAbi, functionName: 'updatePositionView', data })[0],
      ),
      debt: delta(`${base}:debt`, (data) =>
        decodeFunctionResult({ abi: midnightAbi, functionName: 'debt', data }),
      ),
      collateral: market.collateralParams.map((_, index) =>
        delta(`${base}:collateral:${index}`, (data) =>
          decodeFunctionResult({ abi: midnightAbi, functionName: 'collateral', data }),
        ),
      ),
    };
  });
}

function recorded(recorder: ReadRecorder, key: string): Hex {
  const data = recorder.get(key);
  // `simulate` runs every assertion of a successful bundle, so a gap is an SDK bug.
  if (data === undefined) {
    throw new UnexpectedSimulationError(
      `The plan read "${key}" was not observed in a successful simulation. Report this SDK bug.`,
    );
  }
  return data;
}

function grantKey(grant: GrantSubject): string {
  if (grant.type === 'midnightRootRatification') {
    return `${grant.type}:${grant.contract}:${grant.owner}:${grant.root}`.toLowerCase();
  }
  return (
    grant.type === 'erc20Allowance'
      ? `${grant.type}:${grant.token}:${grant.owner}:${grant.spender}`
      : `${grant.type}:${grant.contract}:${grant.owner}:${grant.authorized}`
  ).toLowerCase();
}

function midnightKey(marketId: Hex, account: Address): string {
  return `midnight:${marketId}:${account}`.toLowerCase();
}

function toGrantRead(grant: GrantSubject): PlanRead {
  const key = grantKey(grant);
  if (grant.type === 'erc20Allowance') {
    return {
      key,
      to: grant.token,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'allowance',
        args: [grant.owner, grant.spender],
      }),
    };
  }
  if (grant.type === 'midnightSubRatifier') {
    return {
      key,
      to: grant.contract,
      data: encodeFunctionData({
        abi: midnightAdapterAbi,
        functionName: 'isSubRatifier',
        args: [grant.authorized],
      }),
    };
  }
  if (grant.type === 'midnightRootRatification') {
    return {
      key,
      to: grant.contract,
      data: encodeFunctionData({
        abi: midnightAdapterRateRatifierV1Abi,
        functionName: 'isRootRatified',
        args: [grant.owner, grant.root],
      }),
    };
  }
  return {
    key,
    to: grant.contract,
    data:
      grant.type === 'morphoAuthorization'
        ? encodeFunctionData({
            abi: blueAbi,
            functionName: 'isAuthorized',
            args: [grant.owner, grant.authorized],
          })
        : encodeFunctionData({
            abi: midnightAbi,
            functionName: 'isAuthorized',
            args: [grant.owner, grant.authorized],
          }),
  };
}

function toMidnightReads({ marketId, market, account }: MidnightSubject): readonly PlanRead[] {
  const base = midnightKey(marketId, account);
  return [
    {
      key: `${base}:credit`,
      to: market.midnight,
      data: encodeFunctionData({
        abi: midnightAbi,
        functionName: 'updatePositionView',
        args: [market, marketId, account],
      }),
    },
    {
      key: `${base}:debt`,
      to: market.midnight,
      data: encodeFunctionData({
        abi: midnightAbi,
        functionName: 'debt',
        args: [marketId, account],
      }),
    },
    ...market.collateralParams.map((_, index) => ({
      key: `${base}:collateral:${index}`,
      to: market.midnight,
      data: encodeFunctionData({
        abi: midnightAbi,
        functionName: 'collateral',
        args: [marketId, account, BigInt(index)],
      }),
    })),
  ];
}

/**
 * Midnight market structs named anywhere in the plan's step inputs, once each, for the signer
 * or the adapter holding redeemed credit. A struct is recognised by its `midnight` address and `collateralParams` list.
 */
function findMidnightMarkets(plan: TransactionPlan): readonly MidnightSubject[] {
  const found = new Map<string, MidnightSubject>();
  const visit = (value: unknown, { depth, account }: { depth: number; account: Address }) => {
    if (depth > 6 || typeof value !== 'object' || value === null) {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, { depth: depth + 1, account });
      }
      return;
    }
    if (isMidnightMarket(value)) {
      const market = MidnightMarketUtils.toStruct(value);
      const marketId = MidnightMarketUtils.toId(market);
      found.set(midnightKey(marketId, account), {
        marketId,
        market,
        account: getAddress(account),
      });
      return;
    }
    for (const child of Object.values(value)) {
      visit(child, { depth: depth + 1, account });
    }
  };
  for (const step of plan.steps) {
    const account =
      step.action.type === 'vaultV2MidnightRedeem' ? step.action.inputs.adapter : plan.account;
    visit(step.action.inputs, { depth: 0, account });
  }
  return [...found.values()];
}

function isMidnightMarket(value: object): value is MidnightMarketStruct {
  return (
    'midnight' in value &&
    typeof value.midnight === 'string' &&
    isAddress(value.midnight, { strict: false }) &&
    'collateralParams' in value &&
    Array.isArray(value.collateralParams) &&
    'loanToken' in value &&
    'maturity' in value
  );
}
