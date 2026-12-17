import type { InputMarketParams } from '@morpho-org/blue-sdk';
import type { MarketInput } from '@morpho-org/midnight-sdk';
import type { Address, Client, Hex } from 'viem';

import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { midnightAbi } from '@morpho-org/midnight-sdk';
import { deepFreeze, getChainAddress, getChainAddresses, Time } from '@morpho-org/morpho-ts';
import { readContract } from 'viem/actions';

import type { PlanResolution } from '../resolution.js';
import type { Action, Step, TransactionPlan } from '../types.js';

import { midnightSetIsAuthorized } from '../../actions/midnight/authorization.js';
import {
  encodeBlueFallbackRollingBlueAuthorization,
  midnightBlueFallbackRollingRoll,
  midnightBlueFallbackRollingSetConfig,
} from '../../actions/midnight/blueFallbackRolling.js';
import { createChainCheck } from '../../actions/requirements/chainCheck.js';
import { parseMidnightMarket } from '../../helpers/parseMidnight.js';
import { validateReferenceTime } from '../../helpers/validate.js';
import { assertContractCode } from '../../reads/assertContractCode.js';
import {
  type BlueAuthorizationAction,
  type BlueFallbackRollingConfig,
  InvalidBigIntInputError,
  type MidnightAuthorizationAction,
  type MidnightBlueFallbackRollingRollAction,
  type MidnightBlueFallbackRollingSetConfigAction,
  type ReferenceTimestampParams,
  type Transaction,
} from '../../types/index.js';
import { validateStoredBlueMarketParams } from '../blue/stored.js';
import { InvalidTransactionPlanError } from '../error.js';
import { type IntentParams, resolveIntent } from '../intent.js';
import { getPlanObject, validatePlanFields } from '../validation.js';
import { validateSignaturelessMidnightAction } from './authorization.js';
import { storedMarketTuple } from './market.js';
import { validateStoredMidnightMarket } from './validation.js';

type RollingMidnightAuthorization = Extract<
  Action,
  { type: 'midnightBlueFallbackRollingAuthorization' }
>;
type RollingMorphoAuthorization = Extract<
  Action,
  { type: 'midnightBlueFallbackRollingMorphoAuthorization' }
>;
type SetConfigAction = Extract<Action, { type: 'midnightBlueFallbackRollingSetConfig' }>;
type RollAction = Extract<Action, { type: 'midnightBlueFallbackRollingRoll' }>;

const CONFIG_FIELDS = {
  start: 'uint256 bigint',
  end: 'uint256 bigint',
  incentiveAtStart: 'uint256 bigint',
  incentiveAtEnd: 'uint256 bigint',
  minRollableAssets: 'uint256 bigint',
} as const;

/**
 * Represents an intent to register or remove one BlueFallbackRolling configuration for the submitting account.
 * @example
 * ```ts
 * import type { MidnightSetBlueFallbackRollingPlanParams } from "@morpho-org/morpho-sdk";
 * import type { Address, Hex } from "viem";
 *
 * declare const account: Address;
 * declare const midnightMarket: Hex;
 * declare const blueMarket: Hex;
 * const params: MidnightSetBlueFallbackRollingPlanParams = {
 *   chainId: 8453,
 *   account,
 *   midnightMarket,
 *   blueMarket,
 *   config: {
 *     start: 1_800_000_000n,
 *     end: 1_800_000_900n,
 *     incentiveAtStart: 0n,
 *     incentiveAtEnd: 0n,
 *     minRollableAssets: 1n,
 *   },
 *   enabled: true,
 * };
 * ```
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface MidnightSetBlueFallbackRollingPlanParams
  extends
    Pick<IntentParams, 'chainId' | 'account' | 'expiresAt' | 'calldataOrigin'>,
    ReferenceTimestampParams {
  /** Midnight market id (bytes32) the debt is rolled from. */
  readonly midnightMarket: Hex;
  /** Morpho Blue market id (bytes32) the debt is rolled into. */
  readonly blueMarket: Hex;
  /** Window, incentive ramp and minimum roll size, passed to `setConfig` unchanged. */
  readonly config: BlueFallbackRollingConfig;
  /** `true` registers the configuration, `false` removes it. */
  readonly enabled: boolean;
}

/**
 * Prepares `BlueFallbackRolling.setConfig(account, midnightMarket, blueMarket, ...config, enabled)`, the plan form of
 * `client.morpho.midnight(chainId).setBlueFallbackRolling`. The account sends it for itself.
 *
 * When `enabled` is `true`, the plan reads whether `account` already authorized BlueFallbackRolling on Midnight
 * (`isAuthorized`) and on Morpho Blue (`isAuthorized`), and adds a `setIsAuthorized` and a `setAuthorization`
 * prerequisite step for each one that is missing, before the `setConfig` step. Removing a configuration needs no
 * authorization. The configuration is checked against `setConfig`'s own reverts only; the plan reads no position and
 * does not check that the Blue market matches the Midnight market. A restored plan is a snapshot: restoring and
 * building offline does not refresh the authorization reads, and `expiresAt` is local plan metadata, not an onchain
 * deadline. Before presenting a restored plan for signature, check `expiresAt` against the current time, re-read the
 * Midnight and Morpho Blue authorizations, and simulate against current state.
 * @param client - Viem client used to check the network, the BlueFallbackRolling code and the authorizations.
 * @param params - Markets, configuration and `enabled`.
 * @param params.chainId - EIP-155 chain ID of the deployment and submitting client.
 * @param params.account - Nonzero borrower whose configuration changes; it sends every step.
 * @param params.midnightMarket - Midnight market id (bytes32).
 * @param params.blueMarket - Morpho Blue market id (bytes32).
 * @param params.config - Window, incentive ramp and minimum roll size.
 * @param params.enabled - Whether the configuration is registered or removed.
 * @param params.now - Reference Unix timestamp in seconds; omitting it uses the device clock (an untyped JavaScript `null` does too).
 * @param params.expiresAt - Plan expiry in Unix seconds; defaults to two hours after `now`. It is not an onchain deadline.
 * @param params.calldataOrigin - Optional attribution bytes appended to the `setConfig` transaction.
 * @returns A frozen plan with up to two authorization steps, then one `setConfig` step, and no signature requests.
 * @throws {InvalidBigIntInputError} If a supplied non-null `now` or a configuration field is not a bigint, or `config` is not an object.
 * @throws {ZeroAccountError} If the account is the zero address.
 * @throws {NonIntegerInputError} If expiry is not a safe integer.
 * @throws {ExpiredDeadlineError} If expiry is at or before the reference time.
 * @throws {InvalidCalldataOriginError} If attribution bytes are empty or malformed.
 * @throws {InvalidTransactionPlanError} If the account is malformed, `enabled` is not a boolean, or attribution exceeds 1 MiB.
 * @throws {InvalidMidnightHexInputError} If a market id is not 32-byte hex.
 * @throws {InvalidBlueFallbackRollingConfigError} If the configuration would revert in `setConfig`.
 * @throws {ChainIdMismatchError} If the client or RPC targets another chain.
 * @throws {UnsupportedChainIdError} If the chain is absent from the address registry.
 * @throws {UnknownAddressError} If BlueFallbackRolling is not registered on the chain.
 * @throws {MissingContractCodeError} If the registered BlueFallbackRolling has no deployed code.
 * @throws {viem.BaseError} If the `eth_chainId`, bytecode or authorization request fails.
 * @example
 * ```ts
 * import { buildTransactions, prepareMidnightSetBlueFallbackRolling } from "@morpho-org/morpho-sdk";
 * import { type Address, type Hex, createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * async function enableRolling(account: Address, midnightMarket: Hex, blueMarket: Hex) {
 *   const client = createPublicClient({ chain: base, transport: http() });
 *   const block = await client.getBlock();
 *   const plan = await prepareMidnightSetBlueFallbackRolling(client, {
 *     chainId: base.id,
 *     account,
 *     midnightMarket,
 *     blueMarket,
 *     config: {
 *       start: block.timestamp,
 *       end: block.timestamp + 86_400n,
 *       incentiveAtStart: 0n,
 *       incentiveAtEnd: 0n,
 *       minRollableAssets: 1n,
 *     },
 *     enabled: true,
 *     now: block.timestamp,
 *   });
 *   // plan.steps: missing authorizations first, then "midnightBlueFallbackRollingSetConfig".
 *   return buildTransactions(plan);
 * }
 * ```
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export async function prepareMidnightSetBlueFallbackRolling(
  client: Client,
  params: MidnightSetBlueFallbackRollingPlanParams,
): Promise<TransactionPlan> {
  const { account, chainId } = params;
  const { intent, action, rolling } = resolveMidnightSetBlueFallbackRollingPlan(
    params,
    params.now ?? Time.timestamp(),
  );
  const chainCheck = createChainCheck(client, chainId);
  await chainCheck();
  const rollingAddress = getChainAddress(chainId, 'blueFallbackRolling');
  // A code-less target would accept setConfig as a silent no-op.
  await assertContractCode(client, {
    address: rollingAddress,
    chainId,
    role: 'blueFallbackRolling',
  });
  const prerequisites: Step<RollingMidnightAuthorization | RollingMorphoAuthorization>[] = [];
  if (rolling !== undefined) {
    const [midnightAuthorized, blueAuthorized] = await Promise.all([
      readContract(client, {
        address: getChainAddress(chainId, 'midnight'),
        abi: midnightAbi,
        functionName: 'isAuthorized',
        args: [account, rolling.authorized],
      }),
      readContract(client, {
        address: getChainAddresses(chainId).blue,
        abi: blueAbi,
        functionName: 'isAuthorized',
        args: [account, rolling.authorized],
      }),
    ]);
    if (!midnightAuthorized) {
      prerequisites.push({
        id: 'midnightBlueFallbackRollingAuthorization',
        label: 'Authorize rolling on Midnight',
        action: { type: 'midnightBlueFallbackRollingAuthorization', inputs: { chainId, account } },
      });
    }
    if (!blueAuthorized) {
      prerequisites.push({
        id: 'midnightBlueFallbackRollingMorphoAuthorization',
        label: 'Authorize rolling on Morpho Blue',
        action: {
          type: 'midnightBlueFallbackRollingMorphoAuthorization',
          inputs: { chainId, account },
        },
      });
    }
  }
  return deepFreeze({
    version: 2,
    chainId,
    account,
    expiresAt: intent.expiresAt,
    ...(intent.calldataOrigin && { calldataOrigin: intent.calldataOrigin }),
    steps: [
      ...prerequisites,
      {
        id: 'midnightBlueFallbackRollingSetConfig',
        label: action.inputs.enabled
          ? 'Enable rolling to Morpho Blue'
          : 'Disable rolling to Morpho Blue',
        action,
      },
    ],
    signatureRequests: [],
  });
}

/**
 * @internal The pure part of {@link prepareMidnightSetBlueFallbackRolling}: the intent and the
 * `setConfig` step's action, with no RPC read and no clock. Enabling a configuration needs
 * BlueFallbackRolling authorized on Midnight and on Morpho Blue, which the plan grants before the
 * `setConfig` step when the account has not already; removing one needs no authorization.
 * @param params - The params passed to `prepareMidnightSetBlueFallbackRolling`.
 * @param now - The reference time in Unix seconds.
 * @returns The plan resolution of the `setConfig` step.
 */
export function resolveMidnightSetBlueFallbackRollingPlan(
  params: MidnightSetBlueFallbackRollingPlanParams,
  now: bigint,
): PlanResolution<'midnightBlueFallbackRollingSetConfig'> {
  const { account, chainId } = params;
  validateReferenceTime(now);
  const intent = resolveIntent(
    {
      account,
      chainId,
      expiresAt: params.expiresAt,
      calldataOrigin: params.calldataOrigin,
    },
    now,
  );
  if (typeof params.enabled !== 'boolean') {
    throw new InvalidTransactionPlanError({ path: 'enabled', reason: 'expected a boolean' });
  }
  const { args } = midnightBlueFallbackRollingSetConfig({
    chainId,
    user: account,
    midnightMarket: params.midnightMarket,
    blueMarket: params.blueMarket,
    config: params.config,
    enabled: params.enabled,
  }).action;
  const authorized = getChainAddress(chainId, 'blueFallbackRolling');
  return {
    intent,
    action: {
      type: 'midnightBlueFallbackRollingSetConfig',
      inputs: {
        chainId,
        account,
        midnightMarket: args.midnightMarket,
        blueMarket: args.blueMarket,
        config: { ...args.config },
        enabled: args.enabled,
      },
    },
    ...(args.enabled && { rolling: { authorized } }),
  };
}

/**
 * Represents an intent to send one `BlueFallbackRolling.roll` for a borrower.
 * @example
 * ```ts
 * import type { MidnightRollPlanParams } from "@morpho-org/morpho-sdk";
 * import type { BlueFallbackRollingConfig } from "@morpho-org/morpho-sdk";
 * import type { InputMarketParams } from "@morpho-org/blue-sdk";
 * import type { AccrualPosition, Market } from "@morpho-org/morpho-sdk/midnight/entities";
 * import type { Address } from "viem";
 *
 * declare const account: Address;
 * declare const marketData: Market;
 * declare const positionData: AccrualPosition;
 * declare const blueMarketParams: InputMarketParams;
 * declare const config: BlueFallbackRollingConfig;
 * const params: MidnightRollPlanParams = {
 *   chainId: 8453,
 *   account,
 *   midnightMarket: marketData.params,
 *   blueMarketParams,
 *   config,
 *   assets: positionData.debt,
 * };
 * ```
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface MidnightRollPlanParams
  extends
    Pick<IntentParams, 'chainId' | 'account' | 'expiresAt' | 'calldataOrigin'>,
    ReferenceTimestampParams {
  /** Midnight market the debt is rolled from. */
  readonly midnightMarket: MarketInput;
  /** Morpho Blue market the debt is rolled into; `getMidnightRollBlueMarketParams` derives the matching market. */
  readonly blueMarketParams: InputMarketParams;
  /** Borrower whose position is rolled; defaults to `account`. */
  readonly user?: Address;
  /** Configuration `user` registered with `setConfig`, repeated exactly. */
  readonly config: BlueFallbackRollingConfig;
  /** Midnight debt to roll, in loan-token base units. */
  readonly assets: bigint;
}

/**
 * Prepares `BlueFallbackRolling.roll(midnightMarket, blueMarketParams, user, ...config, assets)`, the plan form of
 * `client.morpho.midnight(chainId).roll`. Anyone may send it while `user`'s configuration window is open; `account`
 * is the sender and receives the incentive, and `user` defaults to `account`.
 *
 * The plan has one step and no prerequisites: the roll needs `user`'s authorizations and registered configuration,
 * which only `user` can grant (see {@link prepareMidnightSetBlueFallbackRolling}). It checks the inputs like the `roll` builder
 * and reads no position, so the roll can still revert onchain. A restored plan is a snapshot and `expiresAt` is local
 * plan metadata, not an onchain deadline: before presenting a restored plan for signature, check `expiresAt` against
 * the current time, re-read `user`'s position, registered configuration and authorizations, and simulate against
 * current state.
 * @param client - Viem client used to check the network and the BlueFallbackRolling code.
 * @param params - Markets, borrower, configuration and amount.
 * @param params.chainId - EIP-155 chain ID of the deployment and submitting client.
 * @param params.account - Nonzero sender of the roll.
 * @param params.midnightMarket - Midnight market the debt is rolled from.
 * @param params.blueMarketParams - Morpho Blue market the debt is rolled into.
 * @param params.user - Borrower whose position is rolled; defaults to `account`.
 * @param params.config - Configuration `user` registered with `setConfig`.
 * @param params.assets - Positive Midnight debt to roll, at most uint128.
 * @param params.now - Reference Unix timestamp in seconds; omitting it uses the device clock (an untyped JavaScript `null` does too).
 * @param params.expiresAt - Plan expiry in Unix seconds; defaults to two hours after `now`. It is not an onchain deadline.
 * @param params.calldataOrigin - Optional attribution bytes appended to the roll transaction.
 * @returns A frozen plan with one `roll` step and no signature requests.
 * @throws {InvalidBigIntInputError} If a supplied non-null `now`, `assets`, the Blue LLTV or a configuration field is not a bigint, or `config` is not an object.
 * @throws {ZeroAccountError} If the account is the zero address.
 * @throws {NonIntegerInputError} If expiry is not a safe integer.
 * @throws {ExpiredDeadlineError} If expiry is at or before the reference time.
 * @throws {InvalidCalldataOriginError} If attribution bytes are empty or malformed.
 * @throws {InvalidTransactionPlanError} If the account is malformed or attribution exceeds 1 MiB.
 * @throws {MidnightCalldataEncodingError} If `user` or a market address is malformed.
 * @throws {MidnightZeroOnBehalfError} If `user` is the zero address.
 * @throws {NonPositiveInputError} If `assets` is not positive.
 * @throws {InputExceedsMaxError} If `assets` exceeds uint128.
 * @throws {ChainIdMismatchError} If the market, client or RPC targets another chain.
 * @throws {MidnightMarketAddressMismatchError} If the market targets another Midnight deployment.
 * @throws {MidnightRollBlueMarketMismatchError} If the Blue market does not match the Midnight loan token and one collateral.
 * @throws {InvalidBlueFallbackRollingConfigError} If the configuration could never have been registered.
 * @throws {UnsupportedChainIdError} If the chain is absent from the address registry.
 * @throws {UnknownAddressError} If BlueFallbackRolling is not registered on the chain.
 * @throws {MissingContractCodeError} If the registered BlueFallbackRolling has no deployed code.
 * @throws {viem.BaseError} If the `eth_chainId` or bytecode request fails.
 * @example
 * ```ts
 * import {
 *   buildTransactions,
 *   getMidnightRollBlueMarketParams,
 *   prepareMidnightRoll,
 *   type BlueFallbackRollingConfig,
 * } from "@morpho-org/morpho-sdk";
 * import type { AccrualPosition } from "@morpho-org/morpho-sdk/midnight/entities";
 * import { type Address, createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * async function rollAll(account: Address, positionData: AccrualPosition, config: BlueFallbackRollingConfig) {
 *   const client = createPublicClient({ chain: base, transport: http() });
 *   const market = positionData.market.params;
 *   // The single activated collateral is the bitmap's only set bit.
 *   const collateralIndex = BigInt(positionData.collateralBitmap.toString(2).length - 1);
 *   const plan = await prepareMidnightRoll(client, {
 *     chainId: base.id,
 *     account,
 *     midnightMarket: market,
 *     blueMarketParams: getMidnightRollBlueMarketParams({ chainId: base.id, market, collateralIndex }),
 *     config,
 *     assets: positionData.debt,
 *   });
 *   return buildTransactions(plan);
 * }
 * ```
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export async function prepareMidnightRoll(
  client: Client,
  params: MidnightRollPlanParams,
): Promise<TransactionPlan> {
  const { account, chainId } = params;
  const { intent, action } = resolveMidnightRollPlan(params, params.now ?? Time.timestamp());
  const rolling = getChainAddress(chainId, 'blueFallbackRolling');
  const chainCheck = createChainCheck(client, chainId);
  await chainCheck();
  // A code-less target would accept the roll as a silent no-op.
  await assertContractCode(client, { address: rolling, chainId, role: 'blueFallbackRolling' });
  return deepFreeze({
    version: 2,
    chainId,
    account,
    expiresAt: intent.expiresAt,
    ...(intent.calldataOrigin && { calldataOrigin: intent.calldataOrigin }),
    steps: [{ id: 'midnightBlueFallbackRollingRoll', label: 'Roll to Morpho Blue', action }],
    signatureRequests: [],
  });
}

/**
 * @internal The pure part of {@link prepareMidnightRoll}: the intent and the roll step's action,
 * with no RPC read and no clock. The roll needs no permission from the sender.
 * @param params - The params passed to `prepareMidnightRoll`.
 * @param now - The reference time in Unix seconds.
 * @returns The plan resolution of the roll step.
 */
export function resolveMidnightRollPlan(
  params: MidnightRollPlanParams,
  now: bigint,
): PlanResolution<'midnightBlueFallbackRollingRoll'> {
  const { account, chainId } = params;
  validateReferenceTime(now);
  const intent = resolveIntent(
    {
      account,
      chainId,
      expiresAt: params.expiresAt,
      calldataOrigin: params.calldataOrigin,
    },
    now,
  );
  validateRollAmounts(params);
  const market = parseMidnightMarket(params.midnightMarket, chainId).struct;
  const { args } = midnightBlueFallbackRollingRoll({
    chainId,
    midnightMarket: market,
    blueMarketParams: params.blueMarketParams,
    user: params.user ?? account,
    config: params.config,
    assets: params.assets,
  }).action;
  const { loanToken, collateralToken, oracle, irm, lltv } = params.blueMarketParams;
  // Resolve the registry entry the prepare function needs, so an unregistered chain fails here too.
  getChainAddress(chainId, 'blueFallbackRolling');
  return {
    intent,
    action: {
      type: 'midnightBlueFallbackRollingRoll',
      inputs: {
        chainId,
        account,
        market: storedMarketTuple(market),
        blueMarketParams: { loanToken, collateralToken, oracle, irm, lltv },
        user: args.user,
        config: { ...args.config },
        assets: args.assets,
      },
    },
  };
}

/** Rejects malformed amounts before the builder compares or encodes them. @internal */
function validateRollAmounts(params: MidnightRollPlanParams): void {
  if (typeof params.assets !== 'bigint') {
    throw new InvalidBigIntInputError('assets', params.assets);
  }
  if (typeof params.blueMarketParams !== 'object' || params.blueMarketParams === null) {
    throw new InvalidTransactionPlanError({
      path: 'blueMarketParams',
      reason: 'expected an object',
    });
  }
  if (typeof params.blueMarketParams.lltv !== 'bigint') {
    throw new InvalidBigIntInputError('blueMarketParams.lltv', params.blueMarketParams.lltv);
  }
}

/** @internal Encodes the Midnight authorization of the chain's BlueFallbackRolling. */
export function buildMidnightBlueFallbackRollingAuthorization({
  inputs,
}: RollingMidnightAuthorization): Readonly<Transaction<MidnightAuthorizationAction>> {
  return midnightSetIsAuthorized({
    chainId: inputs.chainId,
    onBehalf: inputs.account,
    authorized: getChainAddress(inputs.chainId, 'blueFallbackRolling'),
  });
}

/** @internal Encodes the Morpho Blue authorization of the chain's BlueFallbackRolling. */
export function buildMidnightBlueFallbackRollingMorphoAuthorization({
  inputs,
}: RollingMorphoAuthorization): Readonly<Transaction<BlueAuthorizationAction>> {
  return encodeBlueFallbackRollingBlueAuthorization(inputs.chainId);
}

/** @internal Encodes the stored `setConfig` through the same builder as `setBlueFallbackRolling`. */
export function buildMidnightBlueFallbackRollingSetConfig({
  inputs,
}: SetConfigAction): Readonly<Transaction<MidnightBlueFallbackRollingSetConfigAction>> {
  return midnightBlueFallbackRollingSetConfig({
    chainId: inputs.chainId,
    user: inputs.account,
    midnightMarket: inputs.midnightMarket,
    blueMarket: inputs.blueMarket,
    config: inputs.config,
    enabled: inputs.enabled,
  });
}

/** @internal Encodes the stored roll through the same builder as `roll`. */
export function buildMidnightBlueFallbackRollingRoll({
  inputs,
}: RollAction): Readonly<Transaction<MidnightBlueFallbackRollingRollAction>> {
  return midnightBlueFallbackRollingRoll({
    chainId: inputs.chainId,
    midnightMarket: storedMarketTuple(inputs.market),
    blueMarketParams: inputs.blueMarketParams,
    user: inputs.user,
    config: inputs.config,
    assets: inputs.assets,
  });
}

/** @internal Validates a stored rolling configuration object. */
function validateStoredConfig(value: unknown, path: string): void {
  validatePlanFields(getPlanObject(value, path), { path, fields: CONFIG_FIELDS });
}

/** @internal Validates the stored `setConfig` without RPC. */
export function validateMidnightBlueFallbackRollingSetConfigPlanAction(
  action: Record<string, unknown>,
  path: string,
): void {
  const inputsPath = `${path}.inputs`;
  const inputs = getPlanObject(action.inputs, inputsPath);
  validatePlanFields(inputs, {
    path: inputsPath,
    fields: { midnightMarket: 'bytes32', blueMarket: 'bytes32', enabled: 'boolean' },
  });
  validateStoredConfig(inputs.config, `${inputsPath}.config`);
  validateSignaturelessMidnightAction(action, path);
}

/** @internal Validates the stored roll without RPC. */
export function validateMidnightBlueFallbackRollingRollPlanAction(
  action: Record<string, unknown>,
  path: string,
): void {
  const inputsPath = `${path}.inputs`;
  const inputs = getPlanObject(action.inputs, inputsPath);
  validatePlanFields(inputs, {
    path: inputsPath,
    fields: { user: 'address', assets: 'uint128 bigint' },
  });
  validateStoredMidnightMarket(getPlanObject(inputs.market, `${inputsPath}.market`), {
    path: `${inputsPath}.market`,
    chainId: inputs.chainId as number,
  });
  validateStoredBlueMarketParams(inputs.blueMarketParams, `${inputsPath}.blueMarketParams`);
  validateStoredConfig(inputs.config, `${inputsPath}.config`);
  validateSignaturelessMidnightAction(action, path);
}
