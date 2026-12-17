import type { Client } from 'viem';

import {
  type AccrualVault,
  type AccrualVaultV2,
  DEFAULT_SLIPPAGE_TOLERANCE,
} from '@morpho-org/blue-sdk';
import { getChainAddress, Time } from '@morpho-org/morpho-ts';

import type { PlanResolution } from './resolution.js';
import type { TransactionPlan } from './types.js';

import {
  getBundlesReferralFeeAssets,
  normalizeBundlesCommonParams,
} from '../actions/bundles/common.js';
import { validateClientChainId } from '../actions/requirements/validateClientChainId.js';
import { assertRegistryTargetsHaveCode } from '../entities/requirements/assertContractCode.js';
import { computeVaultMaxSharePrice } from '../helpers/index.js';
import { validateMidnightVaultDeposit } from '../helpers/midnightLiquidityAdapter.js';
import {
  validateNativeVaultAsset,
  validateReferenceTime,
  validateSlippageTolerance,
  validateUint256Field,
  validateVaultDepositDeadline,
} from '../helpers/validate.js';
import { NonPositiveInputError, type ReferenceTimestampParams } from '../types/index.js';
import { freezePlan, planHeader } from './assemble.js';
import { InvalidTransactionPlanError } from './error.js';
import { type Funding, type IntentParams, resolveIntent } from './intent.js';
import { getTokenRequirements } from './requirements.js';
import { validatePlanField, validatePlanFields, validateVaultPlanAction } from './validation.js';

/** @internal Validates the stored Vault V1 or V2 deposit action's input shape. */
export function validateDepositPlanAction(action: Record<string, unknown>, path: string): void {
  const inputs = validateVaultPlanAction(action, path);
  validatePlanFields(inputs, {
    path: `${path}.inputs`,
    fields: { asset: 'address', maxSharePrice: 'uint256 bigint' },
  });
  if ((inputs.assets === undefined) === (inputs.nativeAssets === undefined)) {
    throw new InvalidTransactionPlanError({
      path: `${path}.inputs`,
      reason: 'expected exactly one of assets or nativeAssets',
    });
  }
  const field = inputs.assets === undefined ? 'nativeAssets' : 'assets';
  validatePlanField(inputs[field], {
    path: `${path}.inputs.${field}`,
    type: 'uint256 bigint',
  });
}

/** @internal Shared caller intent for a snapshot-quoted vault deposit. */
export interface DepositPlanParams<TSnapshot extends AccrualVault | AccrualVaultV2>
  extends IntentParams, ReferenceTimestampParams {
  /** WAD-scaled tolerance for the share-price bound; defaults to `DEFAULT_SLIPPAGE_TOLERANCE`. */
  readonly slippageTolerance?: bigint;
  /** Caller-fetched accrual snapshot; only derived inputs are stored in the plan. */
  readonly vault: TSnapshot;
  /** Gross assets the account pays, before the referral fee. */
  readonly assets: bigint;
  /** Defaults to `{ type: "erc20" }`. */
  readonly funding?: Funding;
}

/** @internal A vault deposit's params, tagged with its type. */
export type VaultDepositIntent =
  | (DepositPlanParams<AccrualVault> & { readonly type: 'vaultV1Deposit' })
  | (DepositPlanParams<AccrualVaultV2> & { readonly type: 'vaultV2Deposit' });

function resolveDepositInputs(params: VaultDepositIntent, now: bigint) {
  const { vault, chainId, assets } = params;
  const intent = resolveIntent(params, now);
  // Bound forward accrual for both vault deposit plan kinds.
  validateVaultDepositDeadline(intent.deadline, { now, field: 'expiresAt' });
  const slippageTolerance = params.slippageTolerance ?? DEFAULT_SLIPPAGE_TOLERANCE;
  validateSlippageTolerance(slippageTolerance);
  const native = (params.funding ?? { type: 'erc20' }).type === 'native';
  if (assets <= 0n) {
    throw new NonPositiveInputError('assets', assets);
  }
  // Reject amounts that cannot be encoded as uint256 before making RPC requests.
  validateUint256Field('assets', assets);
  const common = normalizeBundlesCommonParams({
    deadline: intent.deadline,
    referralFeePct: intent.referralFeePct,
    referralFeeRecipient: intent.referralFeeRecipient,
  });
  const { asset } = vault;
  // Native funding must target the chain's wrapped-native vault asset.
  if (native) {
    validateNativeVaultAsset(chainId, asset);
  }
  if (params.type === 'vaultV2Deposit') {
    validateMidnightVaultDeposit(params.vault, {
      field: 'assets',
      assets,
    });
  }
  // The quote depends only on the snapshot and the intent, so it is fixed before any read.
  const maxSharePrice = computeVaultMaxSharePrice({
    vaultData: vault,
    deadline: intent.deadline,
    assets: assets - getBundlesReferralFeeAssets(assets, common.referralFeePct),
    slippageTolerance,
  });
  return { intent, native, common, asset, maxSharePrice };
}

/**
 * @internal The pure part of a vault deposit plan: its intent, deposit action and token pull.
 * Shared by `prepareVaultDeposit` and `planTransactionPlanIntent`.
 */
export function resolveVaultDepositPlan(
  params: VaultDepositIntent,
  now: bigint,
): PlanResolution<'vaultV1Deposit' | 'vaultV2Deposit'> {
  // Reject a non-bigint clock before deriving the default expiry.
  validateReferenceTime(now);
  const { chainId, account, assets, type } = params;
  const { intent, native, common, asset, maxSharePrice } = resolveDepositInputs(params, now);
  return {
    intent,
    action: {
      type,
      inputs: {
        chainId,
        account,
        vault: params.vault.address,
        asset,
        maxSharePrice,
        ...(native ? { nativeAssets: assets } : { assets }),
        ...common,
      },
    } as PlanResolution<'vaultV1Deposit' | 'vaultV2Deposit'>['action'],
    ...(!native && {
      tokenPull: {
        token: asset,
        spender: getChainAddress(chainId, 'bundles.vaultBundlesV1'),
        amount: assets,
      },
    }),
  };
}

/** @internal Prepares a deposit using its vault action and caller-supplied snapshot type. */
export async function prepareVaultDeposit(
  client: Client,
  params: VaultDepositIntent,
): Promise<TransactionPlan> {
  const { chainId, account, assets } = params;
  const now = params.now ?? Time.timestamp();
  const { intent, action, tokenPull } = resolveVaultDepositPlan(params, now);
  const native = tokenPull === undefined;
  const asset = action.inputs.asset;
  const spender = getChainAddress(chainId, 'bundles.vaultBundlesV1');
  const tokenPermitRequestId = `${params.type}:tokenPermit`;
  const [requirements] = await Promise.all([
    validateClientChainId(client, chainId).then(() =>
      native
        ? undefined
        : getTokenRequirements(client, {
            token: asset,
            spender,
            amount: assets,
            owner: account,
            chainId,
            deadline: intent.deadline,
            now,
            supportSignature: intent.supportSignature,
            deployless: intent.deployless,
            permitId: tokenPermitRequestId,
            approvalId: (index) =>
              index === 0 ? `${params.type}:approval` : `${params.type}:approval:${index + 1}`,
          }),
    ),
    assertRegistryTargetsHaveCode(client, chainId, [
      { role: 'bundles.vaultBundlesV1', address: spender },
    ]),
  ]);
  const approvals = requirements?.approvals ?? [];
  const signatureRequests = requirements?.permit === undefined ? [] : [requirements.permit];
  return freezePlan(
    {
      ...planHeader({ chainId, account }, intent),
      steps: [
        ...approvals,
        {
          id: params.type,
          label: 'Deposit into vault',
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
