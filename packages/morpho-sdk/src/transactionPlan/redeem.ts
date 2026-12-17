import type { Token } from '@morpho-org/blue-sdk';
import type { Client } from 'viem';

import { getChainAddress, Time } from '@morpho-org/morpho-ts';

import type { PlanResolution } from './resolution.js';
import type { TransactionPlan } from './types.js';

import { normalizeBundlesCommonParams } from '../actions/bundles/common.js';
import { type ChainCheck, createChainCheck } from '../actions/requirements/chainCheck.js';
import { validateUint256Field } from '../helpers/validate.js';
import { NonPositiveInputError, type ReferenceTimestampParams } from '../types/index.js';
import { freezePlan, planHeader } from './assemble.js';
import { type IntentParams, resolveIntent } from './intent.js';
import { getVaultShareSpendingRequirements } from './shareSpending.js';
import { validatePlanFields, validateVaultPlanAction } from './validation.js';

/** @internal Shared exact-share intent; V1 callers must supply permit-domain metadata. */
export interface RedeemPlanParams
  extends Omit<IntentParams, 'deployless'>, ReferenceTimestampParams {
  /** Vault share token; V1 permits also use its caller-supplied domain metadata. */
  readonly shareToken: Token;
  /** Exact shares burned, in share base units. */
  readonly shares: bigint;
}

/**
 * @internal The pure part of a vault redeem plan: its intent, redeem action and share pull.
 * Shared by `prepareVaultRedeem` and `planTransactionPlanIntent`.
 */
export function resolveVaultRedeemPlan(
  params: RedeemPlanParams & { readonly type: 'vaultV1Redeem' | 'vaultV2Redeem' },
  now: bigint,
): PlanResolution<'vaultV1Redeem' | 'vaultV2Redeem'> {
  const { type, shareToken, chainId, account, shares } = params;
  const vault = shareToken.address;
  const intent = resolveIntent(params, now);
  if (shares <= 0n) {
    throw new NonPositiveInputError('shares', shares);
  }
  validateUint256Field('shares', shares);
  const common = normalizeBundlesCommonParams(intent);
  return {
    intent,
    action: {
      type,
      inputs: { chainId, account, vault, shares, ...common },
    } as PlanResolution<'vaultV1Redeem' | 'vaultV2Redeem'>['action'],
    tokenPull: {
      token: vault,
      spender: getChainAddress(chainId, 'bundles.vaultBundlesV1'),
      amount: shares,
    },
  };
}

/** @internal Prepares an exact-share redemption without an asset quote, after any vault preflight. */
export async function prepareVaultRedeem(
  {
    client,
    preflight,
  }: {
    readonly client: Client;
    readonly preflight?: (now: bigint, chainCheck: ChainCheck) => void | Promise<void>;
  },
  params: RedeemPlanParams & {
    readonly type: 'vaultV1Redeem' | 'vaultV2Redeem';
  },
): Promise<TransactionPlan> {
  const { type, shareToken, chainId, account, shares } = params;
  const now = params.now ?? Time.timestamp();
  const { intent, action } = resolveVaultRedeemPlan(params, now);
  const chainCheck = preflight === undefined ? undefined : createChainCheck(client, chainId);
  if (preflight !== undefined && chainCheck !== undefined) {
    await preflight(now, chainCheck);
  }
  const { approvals, signatureRequests, tokenPermitRequestId } =
    await getVaultShareSpendingRequirements(client, {
      type,
      shareToken,
      chainId,
      account,
      requiredShareAllowance: shares,
      deadline: intent.deadline,
      supportSignature: intent.supportSignature,
      now,
      chainCheck,
    });
  return freezePlan(
    {
      ...planHeader({ chainId, account }, intent),
      steps: [
        ...approvals,
        {
          id: type,
          label: 'Redeem vault shares',
          action: {
            ...action,
            signatureRequestIds:
              signatureRequests.length > 0 ? { tokenPermit: tokenPermitRequestId } : {},
          },
        },
      ],
      signatureRequests,
    },
    { detach: true },
  );
}

/** @internal Validates stored V1 and V2 exact-share redemption inputs. */
export function validateRedeemPlanAction(action: Record<string, unknown>, path: string): void {
  const inputs = validateVaultPlanAction(action, path);
  validatePlanFields(inputs, {
    path: `${path}.inputs`,
    fields: { shares: 'uint256 bigint' },
  });
}
