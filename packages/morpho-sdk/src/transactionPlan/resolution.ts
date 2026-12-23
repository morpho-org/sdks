import type { Payload } from '@morpho-org/midnight-sdk';
import type { Address } from 'viem';

import type { Intent } from './intent.js';
import type { TransactionPlanIntentResolution } from './intentPlan.js';
import type { Action } from './types.js';

/**
 * @internal The pure part of a prepare function: the normalized intent, the operation step's
 * action as the plan stores it without signature requests, and the permissions it needs. A
 * prepare function builds its plan from this, then reads which permissions are already granted.
 */
export interface PlanResolution<T extends Action['type'] = Action['type']> {
  readonly intent: Intent;
  readonly action: PlanAction<T>;
  /** The ERC-20 pull the operation makes from the account, if any. */
  readonly tokenPull?: {
    readonly token: Address;
    readonly spender: Address;
    readonly amount: bigint;
  };
  /** The Morpho Blue authorization the operation needs, if any. */
  readonly authorization?: { readonly authorized: Address };
  /** For a ZeroEx leverage operation: its bundle, the tokens it pulls, and whether it needs the bundle authorized. */
  readonly leverage?: ZeroExPlanLeverage;
  /** For a Midnight operation: the tokens it pulls and the Midnight authorization it needs. */
  readonly midnight?: MidnightPlanPermissions;
  /** For an enabling BlueFallbackRolling `setConfig`: the contract the plan authorizes on Midnight and Morpho Blue. */
  readonly rolling?: TransactionPlanIntentResolution['rolling'];
  /** For a maker publication: the payload items its `payload` must decode to; the action omits `payload`. */
  readonly publication?: {
    readonly items: readonly Payload.Item[];
    readonly isSubRatifier?: boolean;
  };
  /** The execution-resolved amounts the snapshots quote, which the action's inputs do not fix. */
  readonly quote?: TransactionPlanIntentResolution['quote'];
}

/**
 * @internal A stored operation action without its signature request IDs. A maker publication's
 * action also omits `payload`: plan matching binds the payload to the resolution's
 * `publication.items` instead.
 */
export type PlanAction<T extends Action['type'] = Action['type']> = T extends Action['type']
  ? WithoutPayload<Omit<Extract<Action, { readonly type: T }>, 'signatureRequestIds'>>
  : never;

type WithoutPayload<A extends { readonly inputs: object }> = A extends {
  readonly inputs: { readonly payload: unknown };
}
  ? Omit<A, 'inputs'> & { readonly inputs: Omit<A['inputs'], 'payload'> }
  : A;

/** @internal What a Midnight operation needs from the account before it runs. */
export interface MidnightPlanPermissions {
  /** The ERC-20 pulls the operation makes from the account, each positive, with their spender. */
  readonly tokenPulls: readonly {
    readonly token: Address;
    readonly spender: Address;
    readonly amount: bigint;
  }[];
  /** The address the account must authorize on Midnight for the operation, if any. */
  readonly authorized?: Address;
}

/** @internal What a ZeroEx leverage operation needs from the account before it runs. */
export interface ZeroExPlanLeverage {
  /** The ZeroExLeverageBundlesV1 the operation calls, spender of every pull. */
  readonly bundle: Address;
  /** The ERC-20 pulls the bundle makes from the account, each positive. */
  readonly tokenPulls: readonly { readonly token: Address; readonly amount: bigint }[];
  /** Whether the bundle must be authorized on Morpho Blue for the operation. */
  readonly authorization: boolean;
}
