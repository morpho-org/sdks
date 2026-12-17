import type { Address, Client } from 'viem';

import {
  type AccrualVaultV2,
  type AccrualVaultV2MorphoMarketV1AdapterV2,
  type InputMarketParams,
  type MarketParams,
  MarketUtils,
  MathLib,
} from '@morpho-org/blue-sdk';
import { getChainAddress, Time } from '@morpho-org/morpho-ts';

import type {
  ReferenceTimestampParams,
  Transaction,
  VaultV2InKindRedeemAction,
} from '../../types/index.js';
import type { PlanResolution } from '../resolution.js';
import type { Action, SignatureRequest, TransactionPlan } from '../types.js';

import { vaultV2InKindRedeem } from '../../actions/vaultV2/inKindRedeem.js';
import { getVaultV2InKindRedeemRequirements } from '../../entities/requirements/getVaultV2InKindRedeemRequirements.js';
import {
  type InKindHolding,
  quoteInKindRedeemPositions,
} from '../../helpers/inKindRedeemProceeds.js';
import { validateChainId } from '../../helpers/validate.js';
import { computeVaultV2InKindRedeemQuote } from '../../helpers/vaultV2InKindRedeemQuote.js';
import { freezePlan, planHeader } from '../assemble.js';
import { type IntentParams, resolveIntent } from '../intent.js';
import { selectVaultPermit } from '../permit.js';
import { getPlanObject, validatePlanFields } from '../validation.js';
import { vaultRequirementSteps } from '../vaultRequirements.js';

/**
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * Caller intent for a penalty-inclusive Vault V2 in-kind exit. The ordered markets and adapter
 * snapshot are validated during preparation; only plain encoding inputs are saved in the plan.
 * @example
 * ```ts
 * import {
 *   buildTransactions, parseTransactionPlan, prepareVaultV2InKindRedeem,
 *   serializeTransactionPlan, type VaultV2InKindRedeemPlanParams,
 * } from "@morpho-org/morpho-sdk";
 * import { AccrualVaultV2MorphoMarketV1AdapterV2 } from "@morpho-org/morpho-sdk/blue/entities";
 * import { fetchAccrualVaultV2 } from "@morpho-org/morpho-sdk/fetch";
 * import { createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * const client = createPublicClient({ chain: base, transport: http() });
 * const vaultAddress = "0x4C7b69b4a82e9E5D8ec60E96516f7A0E17CBC55C";
 * const account = "0x0000000000000000000000000000000000000001";
 * const vault = await fetchAccrualVaultV2(vaultAddress, client);
 * const marketParamsList = vault.accrualAdapters.flatMap((adapter) =>
 *   adapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2
 *     ? adapter.markets.map(({ params }) => params) : [],
 * );
 * const params: VaultV2InKindRedeemPlanParams = {
 *   vault, marketParamsList, chainId: base.id, account, assets: 1_000_000n,
 * };
 * const plan = await prepareVaultV2InKindRedeem(client, params);
 * const restored = parseTransactionPlan(serializeTransactionPlan(plan));
 * const transactions = buildTransactions(restored);
 * ```
 */
export interface VaultV2InKindRedeemPlanParams
  extends Omit<IntentParams, 'referralFee' | 'deployless'>, ReferenceTimestampParams {
  readonly vault: AccrualVaultV2;
  /** Penalty-inclusive asset amount, not a number of vault shares. */
  readonly assets: bigint;
  /** Ordered markets consumed greedily after the vault's idle assets. */
  readonly marketParamsList: readonly MarketParams[];
  /** Defaults to the snapshot's sole MorphoMarketV1AdapterV2. */
  readonly adapter?: Address;
}

/**
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * Prepares the existing Vault V2 in-kind exit through VaultExitBundlesV1. Preparation validates
 * the snapshot, fixes adapter/market routing, and reads share allowance, nonce and Blue liquidity.
 * No deferred fetch is needed. Sufficient allowance needs no request; otherwise preparation
 * selects an unlimited direct approval or, with signature support, an unlimited ERC-2612 permit.
 * Permit2 is never used. Building the saved plan performs no RPC or signing.
 * The asset-denominated exit has no on-chain share-price or max-shares bound; a price drop before
 * inclusion can burn more shares than quoted.
 * @param client - Client used only during preparation.
 * @param params - Account, snapshot, ordered markets and penalty-inclusive exit amount.
 * @param params.vault - Caller-fetched AccrualVaultV2 snapshot; its address identifies the vault.
 * @param params.now - Reference timestamp in seconds, normally the latest block's `timestamp`; uses the device clock when omitted.
 * @param params.expiresAt - Optional Unix timestamp in seconds as a safe integer, later than `now`; defaults to `now + 2h`.
 * @returns A static, serializable plan with optional share authorization prerequisites.
 * @throws {ZeroAccountError} when `account` is the zero address.
 * @throws {NonIntegerInputError} when `expiresAt` is not a safe integer.
 * @throws {NonPositiveInputError} when `expiresAt` or `assets` is not positive.
 * @throws {ExpiredDeadlineError} when the deadline has elapsed before preparation or permit creation finishes.
 * @throws {InvalidCalldataOriginError} when `calldataOrigin` is empty, malformed or has an odd number of hex digits.
 * @throws {InvalidTransactionPlanError} when `account` is malformed or `calldataOrigin` exceeds 1 MiB.
 * @throws {ChainIdMismatchError} when the client declares or its endpoint serves another chain.
 * @throws {VaultV2SingleAdapterRequiredError} when the snapshot does not contain exactly one adapter.
 * @throws {AdapterNotPartOfVaultError} when `adapter` differs from the snapshot's sole adapter.
 * @throws {VaultV2UnsupportedExitAdapterError} when the sole adapter is not a MorphoMarketV1AdapterV2.
 * @throws {InKindRedeemMarketNotInAdapterError} when a supplied market is absent from the adapter's `marketIds`.
 * @throws {InKindRedeemZeroDeallocationError} when the exit yields neither idle assets nor a nonzero deallocation after penalties.
 * @throws {EmptyMarketParamsListError} when deallocation is needed but no markets are supplied.
 * @throws {InKindRedeemCoverageError} when the supplied markets cannot cover the non-idle exit amount.
 * @throws {UnsupportedMarketIrmError} when snapshot accrual needs to project an unsupported nonzero market IRM.
 * @throws {UnsupportedChainIdError} when no address registry exists for `chainId`.
 * @throws {UnknownAddressError} when VaultExitBundlesV1 or Blue is not registered on the chain.
 * @throws {MissingContractCodeError} when a registered VaultExitBundlesV1 or Blue target has no deployed bytecode.
 * @throws {InsufficientBlueBalanceForInKindRedeemError} when Blue's asset balance cannot fund the largest market leg.
 * @throws {UnsupportedRequirementSignatureError} when the wrapped flow returns a signature requirement other than an ERC-2612 permit.
 * @throws {UnexpectedRequirementSignatureError} when a returned permit requirement omits its nonce.
 * @throws {viem.BaseError} when an RPC read fails or the amount or market inputs cannot be ABI-encoded.
 * @example
 * ```ts
 * import {
 *   buildTransactions, parseTransactionPlan, prepareVaultV2InKindRedeem,
 *   serializeTransactionPlan,
 * } from "@morpho-org/morpho-sdk";
 * import { AccrualVaultV2MorphoMarketV1AdapterV2 } from "@morpho-org/morpho-sdk/blue/entities";
 * import { fetchAccrualVaultV2 } from "@morpho-org/morpho-sdk/fetch";
 * import { createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * const client = createPublicClient({ chain: base, transport: http() });
 * const vaultAddress = "0x4C7b69b4a82e9E5D8ec60E96516f7A0E17CBC55C";
 * const account = "0x0000000000000000000000000000000000000001";
 * const vault = await fetchAccrualVaultV2(vaultAddress, client);
 * const marketParamsList = vault.accrualAdapters.flatMap((adapter) =>
 *   adapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2
 *     ? adapter.markets.map(({ params }) => params) : [],
 * );
 * const plan = await prepareVaultV2InKindRedeem(client, {
 *   vault, marketParamsList, chainId: base.id, account, assets: 1_000_000n,
 * });
 * const restored = parseTransactionPlan(serializeTransactionPlan(plan));
 * const transactions = buildTransactions(restored);
 * ```
 */
export async function prepareVaultV2InKindRedeem(
  client: Client,
  params: VaultV2InKindRedeemPlanParams,
): Promise<TransactionPlan> {
  const { vault, chainId, account } = params;
  const now = params.now ?? Time.timestamp();
  resolveIntent(params, now);
  validateChainId(client.chain?.id, chainId);
  const { intent, action, peak, requiredShareAllowance } = resolveInKindRedeem(params, now);
  const requirements = await getVaultV2InKindRedeemRequirements(client, {
    vaultData: vault,
    vault: vault.address,
    userAddress: account,
    chainId,
    deadline: action.inputs.deadline,
    requiredShareAllowance,
    supportSignature: intent.supportSignature,
    peak,
    now,
  });
  const { approvals, signatureRequests, signatureRequestIds } = vaultRequirementSteps(
    requirements,
    {
      id: 'vaultV2InKindRedeem',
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
          id: 'vaultV2InKindRedeem',
          label: 'Redeem vault in kind',
          action: { ...action, signatureRequestIds },
        },
      ],
      signatureRequests,
    },
    { detach: true },
  );
}

/**
 * @internal The pure part of {@link prepareVaultV2InKindRedeem}: validates the snapshot and
 * routing, and returns the exit action, the share allowance it pulls through VaultExitBundlesV1,
 * and its quote: the share allowance as a cap on the shares burned, the idle assets paid to the
 * wallet, and a floor on the Blue supply shares delivered per market (see
 * `quoteInKindRedeemPositions`).
 */
export function resolveVaultV2InKindRedeemPlan(
  params: VaultV2InKindRedeemPlanParams,
  now: bigint,
): PlanResolution<'vaultV2InKindRedeem'> {
  const { vault } = params;
  const {
    peak: _,
    requiredShareAllowance,
    deadline,
    marketIds,
    ...resolution
  } = resolveInKindRedeem(params, now);
  // The quote accepts only a sole MorphoMarketV1AdapterV2, whose markets the exit consumes.
  const adapter = vault.accrualAdapters[0] as AccrualVaultV2MorphoMarketV1AdapterV2;
  const holdings = new Map<string, InKindHolding>(
    adapter.markets.map((market) => [
      market.id,
      { market, supplyShares: adapter.supplyShares[market.id] ?? 0n },
    ]),
  );
  const penalty = vault.forceDeallocatePenalties[adapter.address] ?? 0n;
  const idleAssets = MathLib.min(vault.assetBalance, params.assets);
  const positions = quoteInKindRedeemPositions({
    holdings,
    marketIds,
    assets: MathLib.wDivDown(params.assets - idleAssets, MathLib.WAD + penalty),
    now,
    deadline,
  });
  return {
    ...resolution,
    quote: {
      sharesBurned: requiredShareAllowance,
      ...(idleAssets > 0n && { assetsReceived: idleAssets }),
      ...(positions.length > 0 && { positions }),
    },
  };
}

function resolveInKindRedeem(params: VaultV2InKindRedeemPlanParams, now: bigint) {
  const { vault, chainId, account } = params;
  const intent = resolveIntent(params, now);
  const quote = computeVaultV2InKindRedeemQuote({
    vaultData: vault,
    vault: vault.address,
    deadline: intent.deadline,
    now,
    amount: params.assets,
    marketParamsList: params.marketParamsList,
    adapter: params.adapter,
  });
  const {
    onBehalf: _onBehalf,
    amount: assets,
    ...inputs
  } = vaultV2InKindRedeem({
    vault: { chainId, address: vault.address },
    args: {
      amount: params.assets,
      marketParamsList: quote.marketParamsListSnapshot,
      userAddress: account,
      deadline: quote.deadline,
      adapter: quote.adapter,
    },
  }).action.args;
  return {
    intent,
    action: {
      type: 'vaultV2InKindRedeem' as const,
      inputs: { ...inputs, assets, chainId, account },
    },
    tokenPull: {
      token: vault.address,
      spender: getChainAddress(chainId, 'bundles.vaultExitBundlesV1'),
      amount: quote.requiredShareAllowance,
    },
    deadline: quote.deadline,
    marketIds: quote.marketParamsListSnapshot.map((market) => MarketUtils.getMarketId(market)),
    peak: quote.peak,
    requiredShareAllowance: quote.requiredShareAllowance,
  };
}

/** @internal Encodes only the saved inputs and referenced unlimited share permit. */
export function buildVaultV2InKindRedeem(
  action: Extract<Action, { type: 'vaultV2InKindRedeem' }>,
  requests: readonly SignatureRequest[],
): Readonly<Transaction<VaultV2InKindRedeemAction>> {
  const { chainId, account, assets, ...args } = action.inputs;
  const permit = selectVaultPermit(action, requests);
  return vaultV2InKindRedeem({
    vault: { chainId, address: args.vault },
    args: {
      ...args,
      amount: assets,
      userAddress: account,
      requirementSignature: permit,
    },
  });
}

/** @internal Validates the stored in-kind exit's plain encoding inputs. */
export function validateInKindRedeemPlanAction(
  action: Record<string, unknown>,
  path: string,
): void {
  const inputs = getPlanObject(action.inputs, `${path}.inputs`);
  validatePlanFields(inputs, {
    path: `${path}.inputs`,
    fields: {
      vault: 'address',
      adapter: 'address',
      assets: 'uint256 bigint',
      deadline: 'uint256 bigint',
      marketParamsList: 'array',
    },
  });
  getPlanObject(action.signatureRequestIds, `${path}.signatureRequestIds`);
  for (const [index, value] of (
    inputs.marketParamsList as readonly InputMarketParams[]
  ).entries()) {
    const marketPath = `${path}.inputs.marketParamsList[${index}]`;
    validatePlanFields(getPlanObject(value, marketPath), {
      path: marketPath,
      fields: {
        loanToken: 'address',
        collateralToken: 'address',
        oracle: 'address',
        irm: 'address',
        lltv: 'uint256 bigint',
      },
    });
  }
}
