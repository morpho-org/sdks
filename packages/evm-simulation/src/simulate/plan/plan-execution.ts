import type { Address } from 'viem';

import { deepFreeze } from '@morpho-org/morpho-ts';

import type { SimulationTransaction } from '../../types.js';
import type { ParsedRequest } from '../request/parse-request.js';
import type { ReadPhase, StateRead } from '../state/contract.js';

/** One call planned inside the single `eth_simulateV1` run. @internal */
export type PlannedCall = {
  /** What the call carries on the wire. */
  readonly transaction: SimulationTransaction & { readonly value: bigint };
} & (
  | {
      /** A caller transaction. */
      readonly type: 'transaction';
      readonly transactionIndex: number;
    }
  | {
      /** A preview-authorization preparation call. */
      readonly type: 'preparation';
      readonly authorizationIndex: number;
      readonly callIndex: number;
    }
  | {
      /** A state read-back call at the `before`/`after` phase. */
      readonly type: 'stateRead';
      readonly phase: ReadPhase;
      readonly read: StateRead;
    }
  | {
      /** A caller-supplied transaction assertion read. */
      readonly type: 'assertion';
      readonly transactionIndex: number;
      readonly phase: 'before' | 'after';
      readonly assertionIndex: number;
    }
);

/** The ordered call plan for one simulation. @internal */
export interface ExecutionPlan {
  readonly request: ParsedRequest;
  readonly calls: readonly PlannedCall[];
}

/**
 * Plan the execution of a request as ordered `eth_simulateV1` calls.
 *
 * Sequence: every `before` state read → preparation calls → each transaction's
 * `assertBefore` reads, transaction, and `assertAfter` reads → every `after`
 * state read.
 *
 * Preparation calls, state reads and assertion reads run `from` the owner and
 * never receive a public `txIdx`.
 *
 * @param params.request - Output of `parseRequest`; its `transactions` are planned in order.
 * @param params.owner - The bundle owner; sender of preparation calls, state reads, derivation reads and assertion reads.
 * @param params.preparations - Ordered authorization preparations to simulate.
 * @param params.reads - State reads scheduled in both phases unless their IDs are in `afterOnlyReadIds`.
 * @param params.afterOnlyReadIds - Read IDs to skip in the `before` phase.
 * @param params.derivationReads - Reads scheduled only in the `before` phase, ahead of `reads`, unless skipped by `afterOnlyReadIds`.
 * @returns A deep-frozen {@link ExecutionPlan}; pure — equal inputs produce
 *   structurally equal plans.
 * @internal
 */
export function planExecution(params: {
  readonly request: ParsedRequest;
  readonly owner: Address;
  readonly preparations: readonly {
    readonly authorizationIndex: number;
    readonly calls: readonly (SimulationTransaction & {
      readonly value: bigint;
    })[];
  }[];
  readonly reads: readonly StateRead[];
  readonly afterOnlyReadIds?: ReadonlySet<string>;
  readonly derivationReads?: readonly StateRead[];
}): ExecutionPlan {
  const { request, owner, preparations, reads } = params;

  const calls: PlannedCall[] = [];

  const afterOnlyReadIds = params.afterOnlyReadIds ?? new Set<string>();
  for (const read of [...(params.derivationReads ?? []), ...reads]) {
    if (afterOnlyReadIds.has(read.id)) {
      continue;
    }
    calls.push({
      type: 'stateRead',
      phase: 'before',
      read,
      transaction: {
        from: owner,
        to: read.to,
        data: read.data,
        value: 0n,
      },
    });
  }

  for (const preparation of preparations) {
    preparation.calls.forEach((transaction, callIndex) => {
      calls.push({
        type: 'preparation',
        authorizationIndex: preparation.authorizationIndex,
        callIndex,
        transaction: { ...transaction, from: owner },
      });
    });
  }

  request.transactions.forEach((transaction, i) => {
    transaction.assertBefore?.forEach((assertion, assertionIndex) => {
      calls.push({
        type: 'assertion',
        transactionIndex: i,
        phase: 'before',
        assertionIndex,
        transaction: {
          from: owner,
          to: assertion.to,
          data: assertion.data,
          value: 0n,
        },
      });
    });
    calls.push({
      type: 'transaction',
      transactionIndex: i,
      transaction: {
        from: transaction.from,
        to: transaction.to,
        data: transaction.data,
        value: transaction.value,
      },
    });
    transaction.assertAfter?.forEach((assertion, assertionIndex) => {
      calls.push({
        type: 'assertion',
        transactionIndex: i,
        phase: 'after',
        assertionIndex,
        transaction: {
          from: owner,
          to: assertion.to,
          data: assertion.data,
          value: 0n,
        },
      });
    });
  });

  for (const read of reads) {
    calls.push({
      type: 'stateRead',
      phase: 'after',
      read,
      transaction: {
        from: owner,
        to: read.to,
        data: read.data,
        value: 0n,
      },
    });
  }

  return deepFreeze({ request, calls });
}
