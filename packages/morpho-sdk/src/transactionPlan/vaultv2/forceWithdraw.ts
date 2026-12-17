import type { AccrualVaultV2 } from '@morpho-org/blue-sdk';
import type { Address, Client } from 'viem';

import { getChainAddress, Time } from '@morpho-org/morpho-ts';

import type { PlanResolution } from '../resolution.js';
import type { Action, SignatureRequest, TransactionPlan } from '../types.js';

import { vaultV2ForceWithdraw } from '../../actions/vaultV2/forceWithdraw.js';
import { getVaultV2ForceWithdrawRequirements } from '../../entities/requirements/getVaultV2ForceWithdrawRequirements.js';
import { previewVaultV2ForceWithdraw } from '../../helpers/previewVaultV2ForceWithdraw.js';
import { validateChainId } from '../../helpers/validate.js';
import { computeVaultV2ForceWithdrawQuote } from '../../helpers/vaultV2ForceWithdrawQuote.js';
import {
  NonPositiveInputError,
  type ReferenceTimestampParams,
  type Transaction,
  type VaultV2ForceWithdrawAction,
} from '../../types/index.js';
import { freezePlan, planHeader } from '../assemble.js';
import { InvalidTransactionPlanError } from '../error.js';
import { type IntentParams, resolveIntent } from '../intent.js';
import { selectVaultPermit } from '../permit.js';
import { validatePlanFields, validateVaultPlanAction } from '../validation.js';
import { vaultRequirementSteps } from '../vaultRequirements.js';

/**
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * Caller intent for a Vault V2 forced exit through VaultExitBundlesV1.
 * @example
 * ```ts
 * import type { AccrualVaultV2 } from "@morpho-org/blue-sdk";
 * import type { VaultV2ForceWithdrawPlanParams } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 * const intent = (vault: AccrualVaultV2, account: Address): VaultV2ForceWithdrawPlanParams => ({
 *   vault, account, chainId: 1, assets: 1_000_000n,
 * });
 * ```
 */
export interface VaultV2ForceWithdrawPlanParams
  extends Omit<IntentParams, 'deployless'>, ReferenceTimestampParams {
  /** Snapshot fetched by the caller; never stored in the plan. */
  readonly vault: AccrualVaultV2;
  /** Penalty-inclusive assets debited; received assets exclude penalties and referral fees. */
  readonly assets: bigint;
  /** Optional assertion that this is the vault's sole supported adapter. */
  readonly adapter?: Address;
  /** WAD-scaled tolerance for the derived floor; omitted values use the entity default. */
  readonly slippageTolerance?: bigint;
}

/**
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * Prepares a static forced-exit plan using shared snapshot quoting and requirement helpers.
 * The adapter and realized share-price floor are fixed at preparation. VaultExitBundlesV1
 * withdraws penalty-free liquidity first, then force-deallocates the remaining assets onchain.
 * No fetch requests or Permit2 prerequisites are needed.
 * @param client - Plain viem client for `params.chainId`, used for allowance, nonce and code reads.
 * @param params.vault - Caller-fetched accrual snapshot used for the exit quote; its address identifies the vault.
 * @param params.chainId - Chain containing the vault and registered VaultExitBundlesV1 contract.
 * @param params.account - Non-zero account signing and sending the exit and receiving its assets.
 * @param params.assets - Positive penalty-inclusive exit assets in asset base units; received assets exclude penalties and referral fees.
 * @param params.adapter - Optional assertion that this address is the vault's sole supported adapter.
 * @param params.slippageTolerance - Optional WAD-scaled tolerance used to derive the realized share-price floor; defaults to `DEFAULT_SLIPPAGE_TOLERANCE` and must not exceed `MAX_SLIPPAGE_TOLERANCE`.
 * @param params.referralFee.bps - Optional integer fee in basis points of withdrawn assets, after penalties; defaults to zero and must be at most 1,000. The fee is deducted after the share-price check.
 * @param params.referralFee.recipient - Optional fee recipient; must be non-zero when the fee is positive.
 * @param params.supportSignature - Optional ERC-2612 preference, defaulting to `false`; insufficient allowance produces an unlimited direct share approval, or an unlimited share permit when `true`.
 * @param params.now - Reference timestamp in seconds, normally the latest block's `timestamp`; uses the device clock when omitted.
 * @param params.expiresAt - Optional Unix timestamp in seconds as a safe integer, later than `now` and within the fee-projection horizon; defaults to `now + 2h`.
 * @param params.calldataOrigin - Optional non-empty, even-length hex bytes appended to the action transaction's calldata; approval and authorization steps carry none.
 * @returns A deep-frozen plan containing ordered share approvals, if needed, followed by the forced exit and its concrete permit request, if needed.
 * @throws {ZeroAccountError} when `account` is the zero address.
 * @throws {NonIntegerInputError} when `expiresAt` or `referralFee.bps` is not a safe integer.
 * @throws {NonPositiveInputError} when `expiresAt` or `assets` is not positive.
 * @throws {ExpiredDeadlineError} when the expiry has elapsed, including during requirement resolution.
 * @throws {NegativeInputError} when `referralFee.bps` or `slippageTolerance` is negative.
 * @throws {ExcessiveSlippageToleranceError} when `slippageTolerance` exceeds `MAX_SLIPPAGE_TOLERANCE`.
 * @throws {InputExceedsMaxError} when an input exceeds uint256 or the expiry exceeds the fee-projection horizon.
 * @throws {InvalidCalldataOriginError} when `calldataOrigin` is empty, malformed or has an odd number of hex digits.
 * @throws {InvalidTransactionPlanError} when `account` is malformed or `calldataOrigin` exceeds 1 MiB.
 * @throws {ChainIdMismatchError} when the client declares or serves another chain.
 * @throws {InputExceedsMaxError} when `referralFee.bps` exceeds 1,000.
 * @throws {ReferralFeeRecipientMissingError} when a positive referral fee has no recipient or a zero recipient.
 * @throws {VaultV2SingleAdapterRequiredError} when the snapshot does not have exactly one adapter.
 * @throws {AdapterNotPartOfVaultError} when the adapter assertion does not match the vault's adapter.
 * @throws {VaultV2UnsupportedExitAdapterError} when the sole adapter is not a MorphoMarketV1AdapterV2.
 * @throws {VaultV2UnsupportedLiquidityAdapterError} when the liquidity adapter is neither unset nor the sole supported adapter.
 * @throws {VaultV2UndecodableLiquidityDataError} when the configured liquidity data cannot be decoded as market parameters.
 * @throws {VaultV2ForceWithdrawZeroWithdrawalError} when the exit produces no assets after penalties.
 * @throws {VaultV2ForceWithdrawCoverageError} when the adapter's markets cannot cover the required deallocation.
 * @throws {VaultV2ForceWithdrawFeeSharesExceedBurnError} when projected fee mints erase the net share burn.
 * @throws {VaultV2ForceWithdrawZeroSharePriceError} when the derived share-price floor rounds to zero.
 * @throws {UnsupportedChainIdError} when the chain has no address registry.
 * @throws {UnknownAddressError} when VaultExitBundlesV1 is not registered on the chain.
 * @throws {MissingContractCodeError} when the registered exit bundle has no code.
 * @throws {viem.BaseError} when a chain, code, allowance or nonce read fails.
 * @throws {UnexpectedRequirementSignatureError} when a permit requirement omits its nonce.
 * @throws {UnsupportedRequirementSignatureError} when a requirement is neither an approval nor an ERC-2612 permit.
 * @example
 * ```ts
 * import { prepareVaultV2ForceWithdraw, buildTransactions } from "@morpho-org/morpho-sdk";
 * import { fetchAccrualVaultV2 } from "@morpho-org/morpho-sdk/fetch";
 * import { createPublicClient, http, type Address } from "viem";
 * import { mainnet } from "viem/chains";
 * const client = createPublicClient({ chain: mainnet, transport: http() });
 * export async function forceWithdraw(vault: Address, account: Address) {
 *   const plan = await prepareVaultV2ForceWithdraw(client, {
 *     account, chainId: 1, assets: 1_000_000n,
 *     vault: await fetchAccrualVaultV2(vault, client),
 *     now: (await client.getBlock()).timestamp,
 *   });
 *   return buildTransactions(plan); // Submit approvals before the exit, from account.
 * }
 * ```
 */
export async function prepareVaultV2ForceWithdraw(
  client: Client,
  params: VaultV2ForceWithdrawPlanParams,
): Promise<TransactionPlan> {
  const { chainId, account } = params;
  const now = params.now ?? Time.timestamp();
  resolveIntent(params, now);
  validateChainId(client.chain?.id, chainId);
  const { intent, action, requiredShareAllowance } = resolveForceWithdraw(params, now);
  const requirements = await getVaultV2ForceWithdrawRequirements(client, {
    vaultData: params.vault,
    vault: params.vault.address,
    userAddress: account,
    chainId,
    deadline: action.inputs.deadline,
    requiredShareAllowance,
    supportSignature: intent.supportSignature,
    now,
  });
  const { approvals, signatureRequests, signatureRequestIds } = vaultRequirementSteps(
    requirements,
    {
      id: 'vaultV2ForceWithdraw',
      chainId,
      account,
    },
  );
  return freezePlan(
    {
      ...planHeader({ chainId, account }, intent),
      steps: [
        ...approvals,
        {
          id: 'vaultV2ForceWithdraw',
          label: 'Force withdraw from vault',
          action: { ...action, signatureRequestIds },
        },
      ],
      signatureRequests,
    },
    { detach: true },
  );
}

/**
 * @internal The pure part of {@link prepareVaultV2ForceWithdraw}: validates the snapshot and
 * derives the share-price floor, and returns the exit action, the share allowance it pulls through
 * VaultExitBundlesV1, and its quote: the net assets `previewVaultV2ForceWithdraw` gives the account
 * for this exit, a floor on its payout.
 */
export function resolveVaultV2ForceWithdrawPlan(
  params: VaultV2ForceWithdrawPlanParams,
  now: bigint,
): PlanResolution<'vaultV2ForceWithdraw'> {
  const { requiredShareAllowance: _, ...resolution } = resolveForceWithdraw(params, now);
  return resolution;
}

function resolveForceWithdraw(params: VaultV2ForceWithdrawPlanParams, now: bigint) {
  const { chainId, account } = params;
  const intent = resolveIntent(params, now);
  const quote = computeVaultV2ForceWithdrawQuote({
    vaultData: params.vault,
    vault: params.vault.address,
    userAddress: account,
    deadline: intent.deadline,
    now,
    exitAssets: params.assets,
    adapter: params.adapter,
    slippageTolerance: params.slippageTolerance,
    referralFeePct: intent.referralFeePct,
    referralFeeRecipient: intent.referralFeeRecipient,
  });
  const {
    onBehalf: _onBehalf,
    exitAssets: assets,
    ...inputs
  } = vaultV2ForceWithdraw({
    vault: { chainId, address: params.vault.address },
    args: {
      exitAssets: params.assets,
      adapter: quote.adapter,
      minSharePriceE27: quote.minSharePriceE27,
      userAddress: account,
      deadline: quote.deadline,
      referralFeePct: intent.referralFeePct,
      referralFeeRecipient: intent.referralFeeRecipient,
    },
  }).action.args;
  const preview = previewVaultV2ForceWithdraw(params.vault, {
    requestedExitAssets: params.assets,
    timestamp: now,
    adapter: quote.adapter,
    userAddress: account,
    feeProjectionTimestamp: quote.deadline,
    referralFeePct: intent.referralFeePct,
    referralFeeRecipient: intent.referralFeeRecipient,
  });
  return {
    intent,
    action: {
      type: 'vaultV2ForceWithdraw' as const,
      inputs: { ...inputs, assets, chainId, account },
    },
    tokenPull: {
      token: params.vault.address,
      spender: getChainAddress(chainId, 'bundles.vaultExitBundlesV1'),
      amount: quote.requiredShareAllowance,
    },
    ...(preview !== undefined && { quote: { assetsReceived: preview.netAssets } }),
    requiredShareAllowance: quote.requiredShareAllowance,
  };
}

/** @internal Encodes the forced exit from fixed inputs and its referenced vault-share permit. */
export function buildVaultV2ForceWithdraw(
  action: Extract<Action, { type: 'vaultV2ForceWithdraw' }>,
  requests: readonly SignatureRequest[],
): Readonly<Transaction<VaultV2ForceWithdrawAction>> {
  const { chainId, account, assets, ...args } = action.inputs;
  if (args.minSharePriceE27 <= 0n) {
    throw new NonPositiveInputError('minSharePriceE27', args.minSharePriceE27);
  }
  const permit = selectVaultPermit(action, requests);
  return vaultV2ForceWithdraw({
    vault: { chainId, address: action.inputs.vault },
    args: {
      ...args,
      exitAssets: assets,
      userAddress: account,
      requirementSignature: permit,
    },
  });
}

/** @internal Validates the stored forced withdrawal inputs. */
export function validateForceWithdrawPlanAction(
  action: Record<string, unknown>,
  path: string,
): void {
  const inputs = validateVaultPlanAction(action, path);
  validatePlanFields(inputs, {
    path: `${path}.inputs`,
    fields: {
      adapter: 'address',
      assets: 'uint256 bigint',
      minSharePriceE27: 'uint256 bigint',
    },
  });
  if (inputs.minSharePriceE27 === 0n) {
    throw new InvalidTransactionPlanError({
      path: `${path}.inputs.minSharePriceE27`,
      reason: 'expected a positive share-price floor',
    });
  }
}
