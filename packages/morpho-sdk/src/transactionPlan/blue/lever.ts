import type { MarketParams } from '@morpho-org/blue-sdk';
import type { Client } from 'viem';

import type { ReferenceTimestampParams } from '../../types/index.js';
import type { IntentParams } from '../intent.js';
import type { PlanResolution } from '../resolution.js';
import type { Action, TransactionPlan } from '../types.js';

import { encodeBlueLever, parseBlueLever } from '../../actions/blue/lever.js';
import { type PlannedLeverArgs, resolveLeverArgs } from '../../entities/blue/leverPlanning.js';
import { freezePlan, planHeader } from '../assemble.js';
import { InvalidTransactionPlanError } from '../error.js';
import { getPlanObject, validatePlanFields } from '../validation.js';
import { validateSignaturelessZeroExAction } from './zeroExLeverageAuthorization.js';
import { normalizeZeroExPlanMarket } from './zeroExMarket.js';
import {
  resolveZeroExPlanIntent,
  validateZeroExMarketParams,
  validateZeroExPlanInputs,
  zeroExReferenceTime,
} from './zeroExPlan.js';
import { getZeroExPlanLeverage, getZeroExPlanPermissions } from './zeroExPlanRequirements.js';

/**
 * Caller intent, one-block leverage snapshot, and exact-output 0x Lever quote.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export type BlueLeverPlanParams = Pick<
  IntentParams,
  'chainId' | 'account' | 'expiresAt' | 'calldataOrigin'
> &
  ReferenceTimestampParams &
  Omit<PlannedLeverArgs, 'userAddress'> & {
    readonly marketParams: MarketParams;
  };

/**
 * Prepares a ZeroEx leverage increase with the same allocator plan and funding as the Blue entity.
 * Insufficient allowances get the same approvals as the Blue entity for the full token pulls,
 * including wrapped native: the maximum allowed by `MAX_TOKEN_APPROVALS` for the shipped bundle,
 * the exact pull for an integrator-registered one. When borrowing requires a new Morpho authorization, the plan grants it before
 * the Lever. Like the Blue entity, it leaves a grant to the shipped bundle in place; it revokes
 * a grant to an integrator-registered bundle afterward. Existing authorization is left unchanged.
 * @param client - Viem client on the requested chain.
 * @param params - Market, account, quote, leverage snapshot, funding, and plan options.
 * @param params.marketParams - Target Blue market.
 * @param params.chainId - Chain of the market and registered leverage bundle.
 * @param params.account - Position owner and transaction sender.
 * @param params.leverageData - One-block position, market, and allocator data from the Blue entity.
 * @param params.quote - Exact-output 0x quote buying collateral.
 * @param params.slippage - WAD-scaled slippage used to obtain the quote.
 * @param params.txOrigin - Outer sender when different from the position owner.
 * @param params.swapFeePct - Optional WAD-scaled integrator fee requested in the quote.
 * @param params.swapFeeRecipient - Fee recipient when an integrator fee is charged.
 * @param params.collateralAssets - Collateral pulled from the sender before the swap, in base units.
 * @param params.loanAssets - Loan tokens pulled from the sender for the swap, in base units.
 * @param params.nativeAmount - Optional native value, bounded by the wrapped-native token pull.
 * @param params.reallocationOptions - Optional allocator constraints; uses the snapshot timestamp.
 * @param params.now - Reference Unix time in seconds; defaults to the device clock.
 * @param params.expiresAt - Plan expiry in Unix seconds. Must be later than `now` and no later than the onchain deadline (snapshot timestamp plus one hour), which is the default.
 * @param params.calldataOrigin - Optional attribution bytes appended to the lever call only.
 * @returns A deep-frozen plan storing the resolved allocator calls and no signature requests.
 * @throws {ExpiredLeverageDeadlineError} when the snapshot deadline has elapsed.
 * @throws {ExpiredDeadlineError} when a positive `expiresAt` is at or before `now`.
 * @throws {NonIntegerInputError} when the plan expiry is not a safe integer.
 * @throws {NonPositiveInputError} when the plan expiry or snapshot-derived deadline is not positive.
 * @throws {InvalidBigIntInputError} when the reference time, snapshot timestamp or an allocator option has an invalid numeric type.
 * @throws {NegativeInputError} when the reference time or an allocator option is negative.
 * @throws {ZeroAccountError} when the account is the zero address.
 * @throws {InvalidTransactionPlanError} when the account address is malformed or the calldata origin exceeds the size limit.
 * @throws {InvalidCalldataOriginError} when the calldata origin is not nonempty, whole-byte hex.
 * @throws {LeverageUnsupportedChainError} when the chain has no usable ZeroEx leverage bundle.
 * @throws {UnknownAddressError} when the Morpho Blue address is not registered.
 * @throws {UnsupportedMarketIrmError} when accruing the snapshot requires an unsupported IRM.
 * @throws {BlueErrors.TotalOverflow} when accruing the snapshot exceeds a market uint128 total.
 * @throws {InputExceedsMaxError} when the plan expiry exceeds the onchain deadline, the snapshot-derived deadline exceeds uint256, or an allocator option, native amount or required approval exceeds its bound.
 * @throws {InsufficientSharedLiquidityError} when the allocator cannot cover the borrow shortfall.
 * @throws {LeverageReallocationOutsideCapsError} when a planned allocator leg cannot fit the vault caps.
 * @throws {InvalidLeverageOperationError} when an allowance read does not return a bigint.
 * @throws {ChainIdMismatchError} if the client or its RPC serves another chain.
 * @throws {MissingContractCodeError} if Morpho Blue or the resolved leverage bundle has no code.
 * @throws {viem.BaseError} when a prerequisite RPC read fails.
 * @see blueLever for quote, snapshot and execution-bound errors.
 * @see VaultV2BlueReallocationData for allocator snapshot and cap computation errors.
 * @example
 * ```ts
 * import { buildTransactions, prepareBlueLever, type BlueLeverPlanParams } from "@morpho-org/morpho-sdk";
 * import type { Client } from "viem";
 * declare const client: Client;
 * declare const input: BlueLeverPlanParams;
 * const transactions = buildTransactions(await prepareBlueLever(client, input));
 * ```
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export async function prepareBlueLever(
  client: Client,
  params: BlueLeverPlanParams,
): Promise<TransactionPlan> {
  const { chainId, account } = params;
  const { intent, action } = resolveBlueLeverPlan(params, zeroExReferenceTime(client, params));
  const { collateralAssets, loanAssets, maxBorrowAssets } = action.inputs;
  const permissions = await getZeroExPlanPermissions(client, {
    chainId,
    account,
    bundle: action.inputs.bundle,
    marketParams: action.inputs.marketParams,
    operation: { type: 'lever', collateralAssets, loanAssets, maxBorrowAssets },
  });
  return freezePlan(
    {
      ...planHeader({ chainId, account }, intent),
      steps: [
        ...permissions.before,
        { id: 'blueLever', label: 'Increase Blue leverage with collateral', action },
        ...permissions.after,
      ],
      signatureRequests: [],
    },
    { detach: false },
  );
}

/**
 * @internal The pure part of {@link prepareBlueLever}: the intent, the Lever step's action and the
 * token pulls and bundle authorization it needs, with no RPC read and no clock.
 * @param params - The params passed to `prepareBlueLever`.
 * @param now - The reference time in Unix seconds.
 * @returns The plan resolution of the Lever.
 */
export function resolveBlueLeverPlan(
  params: BlueLeverPlanParams,
  now: bigint,
): PlanResolution<'blueLever'> {
  const { chainId, account, marketParams } = params;
  const intent = resolveZeroExPlanIntent(params, now);
  const { onBehalf: _, ...inputs } = parseBlueLever({
    market: { chainId, marketParams },
    args: resolveLeverArgs(marketParams, { ...params, userAddress: account }),
  });
  const { collateralAssets, loanAssets, maxBorrowAssets } = inputs;
  const storedMarket = normalizeZeroExPlanMarket(inputs.marketParams);
  return {
    intent,
    action: {
      type: 'blueLever',
      inputs: {
        ...inputs,
        account,
        marketParams: storedMarket,
        allocations: inputs.allocations.map((allocation) => ({
          ...allocation,
          marketParams: normalizeZeroExPlanMarket(allocation.marketParams),
          sourceMarketParams: normalizeZeroExPlanMarket(allocation.sourceMarketParams),
        })),
      },
    },
    leverage: getZeroExPlanLeverage({
      bundle: inputs.bundle,
      marketParams: storedMarket,
      operation: { type: 'lever', collateralAssets, loanAssets, maxBorrowAssets },
    }),
  };
}

/**
 * @internal Encodes the stored Lever with the same encoder as the entity.
 * @throws {LeverageUnsupportedChainError} when the chain no longer has a usable ZeroEx leverage bundle.
 * @throws {ZeroExQuoteTakerMismatchError} when the registered bundle differs from the stored bundle.
 * @throws {InvalidBigIntInputError} when the stored native amount is not a bigint.
 * @throws {NegativeInputError} when the stored native amount is negative.
 * @throws {InputExceedsMaxError} when the native amount exceeds uint256 or the wrapped-native pull.
 * @throws {ChainWNativeMissingError} when native funding is used without a registered wrapped-native token.
 * @throws {NativeAmountOnNonWNativeAssetError} when native funding is used and neither market token is wrapped native.
 * @throws {MidnightCalldataEncodingError} when a token address checked for native funding is malformed.
 * @throws {viem.BaseError} when the stored call arguments cannot be ABI-encoded.
 */
export function buildBlueLever(action: Extract<Action, { type: 'blueLever' }>) {
  const { account, ...inputs } = action.inputs;
  return encodeBlueLever({ ...inputs, onBehalf: account });
}

/** @internal Validates the stored Lever recipe, including each prepared allocator call. */
export function validateBlueLeverPlanAction(action: Record<string, unknown>, path: string): void {
  validateSignaturelessZeroExAction(action, path);
  const inputsPath = `${path}.inputs`;
  const inputs = getPlanObject(action.inputs, inputsPath);
  validateZeroExPlanInputs(inputs, inputsPath);
  validatePlanFields(inputs, {
    path: inputsPath,
    fields: {
      collateralAssets: 'uint256 bigint',
      loanAssets: 'uint256 bigint',
      minCollateralToBuy: 'uint256 bigint',
      maxBorrowAssets: 'uint256 bigint',
      maxSwapIn: 'uint256 bigint',
      maxLtv: 'uint256 bigint',
      penaltyAssets: 'uint256 bigint',
      nativeAmount: 'uint256 bigint',
    },
  });
  const allocationsPath = `${inputsPath}.allocations`;
  if (!Array.isArray(inputs.allocations)) {
    throw new InvalidTransactionPlanError({ path: allocationsPath, reason: 'expected an array' });
  }
  for (const [index, allocation] of inputs.allocations.entries()) {
    const allocationPath = `${allocationsPath}[${index}]`;
    const leg = getPlanObject(allocation, allocationPath);
    validatePlanFields(leg, {
      path: allocationPath,
      fields: {
        vault: 'address',
        adapter: 'address',
        fromIdle: 'boolean',
        sourceAdapter: 'address',
        assets: 'uint128 bigint',
        penalty: 'uint64 bigint',
      },
    });
    validateZeroExMarketParams(leg.marketParams, `${allocationPath}.marketParams`);
    validateZeroExMarketParams(leg.sourceMarketParams, `${allocationPath}.sourceMarketParams`);
  }
}
