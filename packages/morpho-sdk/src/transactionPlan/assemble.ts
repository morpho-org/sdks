import type { Address } from 'viem';

import { deepFreeze } from '@morpho-org/morpho-ts';

import type { Intent } from './intent.js';
import type { TransactionPlan } from './types.js';

/**
 * @internal The stored plan header: version, chain, account, expiry, and the calldata origin when
 * the intent has one.
 */
export function planHeader(
  { chainId, account }: { readonly chainId: number; readonly account: Address },
  { expiresAt, calldataOrigin }: Pick<Intent, 'expiresAt' | 'calldataOrigin'>,
) {
  return {
    version: 2,
    chainId,
    account,
    expiresAt,
    ...(calldataOrigin && { calldataOrigin }),
  } as const;
}

/**
 * @internal Deeply freezes a prepared plan. `detach` copies it first, so no object the caller
 * passed in is frozen or shared with the plan.
 */
export function freezePlan(
  plan: TransactionPlan,
  { detach }: { readonly detach: boolean },
): TransactionPlan {
  return deepFreeze(detach ? structuredClone(plan) : plan);
}
