import type { Hex } from 'viem';

import { OfferUtils, Payload } from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { assert, expect } from 'vitest';

import type {
  MidnightPlanPermissions,
  PlanResolution,
} from '../../src/transactionPlan/resolution.js';
import type { TransactionPlan } from '../../src/transactionPlan/types.js';

/**
 * Checks that a Midnight resolver rebuilds the prepared plan: the operation step's action, the
 * expiry, the tokens and spenders its approval steps fund, and its Midnight authorization.
 */
export function expectMidnightPlanResolution(
  plan: TransactionPlan,
  resolution: PlanResolution & { readonly midnight: MidnightPlanPermissions },
): void {
  const operation = plan.steps.at(-1);
  expect(resolution.action).toStrictEqual(operation?.action);
  expect(resolution.intent.expiresAt).toBe(plan.expiresAt);
  const approved = [
    ...new Map(
      plan.steps.flatMap(({ action }) =>
        action.type === 'erc20Approval'
          ? [[action.inputs.token, { token: action.inputs.token, spender: action.inputs.spender }]]
          : [],
      ),
    ).values(),
  ];
  expect(approved).toEqual(
    resolution.midnight.tokenPulls.map(({ token, spender }) => ({ token, spender })),
  );
  const authorization = plan.steps.find(({ action }) => action.type === 'midnightAuthorization');
  expect(
    authorization === undefined ? undefined : getChainAddress(plan.chainId, 'midnightBundlesV2'),
  ).toBe(resolution.midnight.authorized);
}

/**
 * Checks that a maker publication resolver rebuilds the prepared plan: the step without its
 * payload, the payload decoded to the resolver's items, and the permissions above.
 */
export async function expectMidnightPublicationResolution(
  plan: TransactionPlan,
  resolution: PlanResolution & {
    readonly midnight: MidnightPlanPermissions;
    readonly publication: { readonly items: readonly Payload.Item[] };
  },
): Promise<void> {
  const operation = plan.steps.at(-1);
  assert(operation);
  const { payload, ...inputs } = operation.action.inputs as { readonly payload: Hex };
  const decoded = await Payload.decode(payload);
  expect(
    decoded.map(({ offer, ratifierData }) => ({
      offer: OfferUtils.toStruct({ offer }),
      ratifierData,
    })),
  ).toEqual(
    resolution.publication.items.map(({ offer, ratifierData }) => ({
      offer: OfferUtils.toStruct({ offer }),
      ratifierData,
    })),
  );
  expectMidnightPlanResolution(
    {
      ...plan,
      steps: [
        ...plan.steps.slice(0, -1),
        {
          ...operation,
          action: { ...operation?.action, inputs },
        } as TransactionPlan['steps'][number],
      ],
    },
    resolution,
  );
}
