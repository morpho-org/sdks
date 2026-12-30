import type { MarketParams } from '@morpho-org/blue-sdk';
import type { Client } from 'viem';

import type { ReferenceTimestampParams } from '../../types/index.js';
import type { IntentParams } from '../intent.js';
import type { PlanResolution } from '../resolution.js';
import type { Action, TransactionPlan } from '../types.js';

import {
  type BlueDeleverParams,
  encodeBlueDelever,
  parseBlueDelever,
} from '../../actions/blue/delever.js';
import { getZeroExLeverageBundle } from '../../helpers/zeroExQuote.js';
import { freezePlan, planHeader } from '../assemble.js';
import { InvalidTransactionPlanError } from '../error.js';
import { getPlanObject, validatePlanFields } from '../validation.js';
import { normalizeZeroExPlanMarket } from './zeroExMarket.js';
import {
  resolveZeroExPlanIntent,
  validateZeroExPlanInputs,
  zeroExReferenceTime,
} from './zeroExPlan.js';
import { getZeroExPlanLeverage, getZeroExPlanPermissions } from './zeroExPlanRequirements.js';

/**
 * Caller intent, one-block leverage snapshot, and an exact-input or exact-output 0x quote.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export type BlueDeleverPlanParams = Pick<
  IntentParams,
  'chainId' | 'account' | 'expiresAt' | 'calldataOrigin'
> &
  ReferenceTimestampParams &
  Omit<BlueDeleverParams['args'], 'userAddress'> & {
    readonly marketParams: MarketParams;
  };

/**
 * Prepares a ZeroExLeverageBundlesV1 delever. If authorization is missing, the plan grants it
 * before the delever. Like the Blue entity, it leaves a grant to the shipped bundle in place; it
 * revokes a grant to an integrator-registered bundle afterward. Existing authorization is left unchanged.
 * The snapshot and quote are checked by the same parser as the Blue entity and are not stored.
 * @param client - Viem client on the requested chain.
 * @param params - Market, account, leverage snapshot, quote and plan options.
 * @param params.marketParams - Market the delever targets; the position must match it.
 * @param params.chainId - Chain of the market and registered leverage bundle.
 * @param params.account - Position owner and transaction sender.
 * @param params.leverageData - One-block position data returned by the Blue entity's `getLeverageData`.
 * @param params.quote - A 0x exact-input delever or exact-output delever quote.
 * @param params.slippage - WAD-scaled slippage used to obtain the quote.
 * @param params.txOrigin - Outer transaction sender when different from the position owner.
 * @param params.swapFeePct - Optional WAD-scaled integrator fee the quote was requested with.
 * @param params.swapFeeRecipient - Recipient of the integrator fee, when charged.
 * @param params.now - Optional reference time in Unix seconds; defaults to the device clock.
 * @param params.expiresAt - Plan expiry in Unix seconds. Must be later than `now` and no later than the onchain deadline (snapshot timestamp plus one hour), which is the default.
 * @param params.calldataOrigin - Optional attribution bytes appended to the delever only.
 * @returns A deep-frozen, data-only plan with no signature requests.
 * @throws {ExpiredLeverageDeadlineError} if the snapshot deadline is no longer in the future.
 * @throws {ExpiredDeadlineError} if a positive `expiresAt` is at or before `now`.
 * @throws {NonIntegerInputError} if the plan expiry is not a safe integer.
 * @throws {NonPositiveInputError} if the plan expiry or snapshot-derived deadline is not positive.
 * @throws {InvalidBigIntInputError} if the reference time or snapshot timestamp is not a bigint.
 * @throws {NegativeInputError} if the reference time is negative.
 * @throws {ZeroAccountError} if the account is the zero address.
 * @throws {InvalidTransactionPlanError} if the account address is malformed or the calldata origin exceeds the size limit.
 * @throws {InvalidCalldataOriginError} if the calldata origin is not nonempty, whole-byte hex.
 * @throws {LeverageUnsupportedChainError} if the chain has no usable ZeroEx leverage bundle.
 * @throws {UnknownAddressError} if the Morpho Blue address is not registered.
 * @throws {UnsupportedMarketIrmError} if accruing the snapshot requires an unsupported IRM.
 * @throws {BlueErrors.TotalOverflow} if accruing the snapshot exceeds a market uint128 total.
 * @throws {InputExceedsMaxError} if the requested plan expiry exceeds the onchain deadline or the snapshot-derived deadline exceeds uint256.
 * @throws {ChainIdMismatchError} if the client or its RPC serves another chain.
 * @throws {MissingContractCodeError} if Morpho Blue or the resolved leverage bundle has no code.
 * @throws {viem.BaseError} if a prerequisite RPC read fails.
 * @see blueDelever for quote, snapshot and execution-bound errors.
 * @example
 * ```ts
 * import { buildTransactions, prepareBlueDelever, type BlueDeleverPlanParams } from "@morpho-org/morpho-sdk";
 * import type { Client } from "viem";
 * declare const client: Client;
 * declare const input: BlueDeleverPlanParams;
 * const transactions = buildTransactions(await prepareBlueDelever(client, input));
 * ```
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export async function prepareBlueDelever(
  client: Client,
  params: BlueDeleverPlanParams,
): Promise<TransactionPlan> {
  const { chainId, account } = params;
  const { intent, action } = resolveBlueDeleverPlan(params, zeroExReferenceTime(client, params));
  const permissions = await getZeroExPlanPermissions(client, {
    chainId,
    account,
    bundle: action.inputs.bundle,
    marketParams: action.inputs.marketParams,
    operation: { type: 'delever' },
  });
  return freezePlan(
    {
      ...planHeader({ chainId, account }, intent),
      steps: [
        ...permissions.before,
        { id: 'blueDelever', label: 'Repay Blue debt with collateral', action },
        ...permissions.after,
      ],
      signatureRequests: [],
    },
    { detach: false },
  );
}

/**
 * @internal The pure part of {@link prepareBlueDelever}: the intent, the Delever step's action and
 * the bundle authorization it needs, with no RPC read and no clock.
 * @param params - The params passed to `prepareBlueDelever`.
 * @param now - The reference time in Unix seconds.
 * @returns The plan resolution of the Delever.
 */
export function resolveBlueDeleverPlan(
  params: BlueDeleverPlanParams,
  now: bigint,
): PlanResolution<'blueDelever'> {
  const { chainId, account, marketParams } = params;
  const intent = resolveZeroExPlanIntent(params, now);
  const { onBehalf: _, ...inputs } = parseBlueDelever({
    market: { chainId, marketParams },
    args: { ...params, userAddress: account },
  });
  const bundle = getZeroExLeverageBundle(chainId);
  const storedMarket = normalizeZeroExPlanMarket(inputs.marketParams);
  return {
    intent,
    action: {
      type: 'blueDelever',
      inputs: { ...inputs, account, bundle, marketParams: storedMarket },
    },
    leverage: getZeroExPlanLeverage({
      bundle,
      marketParams: storedMarket,
      operation: { type: 'delever' },
    }),
  };
}

/**
 * @internal Encodes the stored delever through the same encoder as the entity.
 * @throws {LeverageUnsupportedChainError} if the chain no longer has a usable ZeroEx leverage bundle.
 * @throws {ZeroExQuoteTakerMismatchError} if the registered bundle differs from the stored bundle.
 * @throws {viem.BaseError} if the stored call arguments cannot be ABI-encoded.
 */
export function buildBlueDelever(action: Extract<Action, { type: 'blueDelever' }>) {
  const { account, ...inputs } = action.inputs;
  return encodeBlueDelever({ ...inputs, onBehalf: account });
}

/** @internal Validates the stored delever recipe's structural fields. */
export function validateBlueDeleverPlanAction(action: Record<string, unknown>, path: string): void {
  const inputsPath = `${path}.inputs`;
  const inputs = getPlanObject(action.inputs, inputsPath);
  validatePlanFields(inputs, {
    path: inputsPath,
    fields: {
      maxCollateralToSell: 'uint256 bigint',
      minRepayAssets: 'uint256 bigint',
      maxLtv: 'uint256 bigint',
    },
  });
  if (inputs.swapMode !== 'exactInput' && inputs.swapMode !== 'exactOutput') {
    throw new InvalidTransactionPlanError({
      path: `${inputsPath}.swapMode`,
      reason: 'expected exactInput or exactOutput',
    });
  }
  validateZeroExPlanInputs(inputs, inputsPath);
}
