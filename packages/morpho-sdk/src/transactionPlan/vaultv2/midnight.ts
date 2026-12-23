import type { Client } from 'viem';

import { Payload } from '@morpho-org/midnight-sdk';
import { Time, deepFreeze, getChainAddress } from '@morpho-org/morpho-ts';
import { getBytecode } from 'viem/actions';

import type { Action, Step, TransactionPlan } from '../types.js';

import { createChainCheck } from '../../actions/requirements/chainCheck.js';
import {
  vaultV2MidnightCancel,
  vaultV2MidnightRedeem,
  vaultContext,
  buildVaultMidnightApprove,
  buildVaultMidnightEnable,
  buildVaultMidnightPost,
  type VaultV2MidnightRedeemParams,
  type VaultV2MidnightCancelParams,
  type VaultV2MidnightContext,
} from '../../actions/vaultV2/midnight.js';
import { assertRegistryTargetsHaveCode } from '../../entities/requirements/assertContractCode.js';
import {
  resolveVaultMidnightPublication,
  type VaultV2MidnightMakeLendParams,
} from '../../entities/vaultV2/midnightLend.js';
import { parseMidnightMarket } from '../../helpers/parseMidnight.js';
import { validateReferenceTime } from '../../helpers/validate.js';
import { ExpiredDeadlineError, InputExceedsMaxError } from '../../types/error.js';
import {
  InvalidVaultV2MidnightInputError,
  type ReferenceTimestampParams,
} from '../../types/index.js';
import { InvalidTransactionPlanError } from '../error.js';
import { resolveIntent, type IntentParams } from '../intent.js';
import { validateSignaturelessMidnightAction } from '../midnight/authorization.js';
import { storedMarketTuple } from '../midnight/market.js';
import { validateStoredMidnightMarket } from '../midnight/validation.js';
import { getPlanObject, validatePlanFields, validateAllocatorOrigin } from '../validation.js';

type Options = Pick<IntentParams, 'expiresAt' | 'calldataOrigin'> & ReferenceTimestampParams;
/** @experimental TransactionPlan is in beta. Snapshot for a direct vault redemption. */
export type VaultV2MidnightRedeemPlanParams = VaultV2MidnightRedeemParams & Options;
/** @experimental TransactionPlan is in beta. Adapter offer group to cancel. */
export type VaultV2MidnightCancelPlanParams = VaultV2MidnightCancelParams & Options;
/** @experimental TransactionPlan is in beta. Rate offers sharing a single funding source. */
export type VaultV2MidnightMakeLendPlanParams = VaultV2MidnightMakeLendParams & Options;

type AllocatorAction = Extract<Action, { type: `vaultV2Midnight${string}` }>;

function allocatorIntent(params: VaultV2MidnightContext & Options, now: bigint) {
  const { account, chainId, expiresAt, calldataOrigin } = params;

  validateReferenceTime(now);
  const intent = resolveIntent({ chainId, account, expiresAt, calldataOrigin }, now);
  validateAllocatorOrigin(calldataOrigin);
  return intent;
}
function planHeader(
  { account, chainId }: VaultV2MidnightContext,
  intent: ReturnType<typeof allocatorIntent>,
) {
  const { calldataOrigin } = intent;
  return {
    version: 2 as const,
    chainId,
    account,
    expiresAt: intent.expiresAt,
    ...(calldataOrigin && { calldataOrigin }),
    signatureRequests: [],
  };
}

async function prepare(
  client: Client,
  { header, steps }: { header: ReturnType<typeof planHeader>; steps: Step<AllocatorAction>[] },
): Promise<TransactionPlan> {
  const { chainId } = header;
  const check = createChainCheck(client, chainId);
  await check();
  const first = steps[0]?.action;
  if (!first) {
    throw new InvalidTransactionPlanError({
      path: '$.steps',
      reason: 'missing allocator operation',
    });
  }
  const { vault, adapter } = first.inputs;
  await Promise.all(
    [vault, adapter].map(async (address) => {
      const code = await getBytecode(client, { address });
      if (!code || code === '0x') {
        throw new InvalidVaultV2MidnightInputError(address === vault ? 'vault' : 'adapter');
      }
    }),
  );
  if (first.type === 'vaultV2MidnightEnable' || first.type === 'vaultV2MidnightApprove') {
    await assertRegistryTargetsHaveCode(
      client,
      chainId,
      (['midnightAdapterRateRatifierV1', 'midnightMempool'] as const).map((role) => ({
        role,
        address: getChainAddress(chainId, role),
      })),
      check,
    );
  }
  return deepFreeze({ ...header, steps });
}

/** @internal Rebuild stored allocator actions offline, with no client or mutable position snapshot. */
export function buildVaultMidnightStep(action: AllocatorAction) {
  switch (action.type) {
    case 'vaultV2MidnightRedeem': {
      const { market, units, ...context } = action.inputs;
      return vaultV2MidnightRedeem({
        ...context,
        market: storedMarketTuple(market),
        creditUnits: units,
        withdrawable: units,
      });
    }
    case 'vaultV2MidnightCancel':
      return vaultV2MidnightCancel(action.inputs);
    case 'vaultV2MidnightEnable':
      return buildVaultMidnightEnable(action.inputs);
    case 'vaultV2MidnightApprove':
      return buildVaultMidnightApprove(action.inputs);
    case 'vaultV2MidnightPost':
      return buildVaultMidnightPost(action.inputs);
  }
}

/** @internal Validate the stored recipe before any offline build. */
export function validateVaultMidnightStep(action: Record<string, unknown>, path: string) {
  validateSignaturelessMidnightAction(action, path);
  const inputPath = path + '.inputs';
  const inputs = getPlanObject(action.inputs, inputPath);
  validatePlanFields(inputs, { path: inputPath, fields: { vault: 'address', adapter: 'address' } });
  if (action.type === 'vaultV2MidnightRedeem') {
    validatePlanFields(inputs, { path: inputPath, fields: { units: 'uint128 bigint' } });
    validateStoredMidnightMarket(inputs.market, {
      path: inputPath + '.market',
      chainId: inputs.chainId as number,
    });
    return;
  }
  validatePlanFields(inputs, { path: inputPath, fields: { group: 'bytes32' } });
  if (action.type !== 'vaultV2MidnightCancel') {
    validatePlanFields(inputs, { path: inputPath, fields: { root: 'bytes32' } });
  }
  if (action.type === 'vaultV2MidnightPost') {
    validatePlanFields(inputs, { path: inputPath, fields: { payload: 'hex' } });
  }
}

/**
 * @experimental TransactionPlan is in beta. Fix the exact deallocation units from the adapter snapshot.
 * @param client - Viem client for chain and contract code checks.
 * @param params - Allocator builder inputs, reference time, expiry and optional attribution.
 * @returns A frozen signature-free plan for the allocator account.
 * @throws {InvalidVaultV2MidnightInputError} When the vault or adapter has no code.
 * @throws {ChainIdMismatchError} When the RPC chain differs from the plan.
 * @example
 * ```ts
 * import {prepareVaultV2MidnightRedeem,type VaultV2MidnightRedeemPlanParams,buildTransactions} from '@morpho-org/morpho-sdk';
 * import type {Client} from 'viem';
 * declare const client: Client, params: VaultV2MidnightRedeemPlanParams;
 * const transactions=buildTransactions(await prepareVaultV2MidnightRedeem(client,params));
 * ```
 */
export async function prepareVaultV2MidnightRedeem(
  client: Client,
  params: VaultV2MidnightRedeemPlanParams,
): Promise<TransactionPlan> {
  const { intent, action } = resolveVaultMidnightRedeem(params, params.now ?? Time.timestamp());
  return prepare(client, {
    header: planHeader(params, intent),
    steps: [{ id: action.type, label: 'Redeem adapter credit', action }],
  });
}

/** @internal Fix the exact units against the supplied credit and liquidity. */
export function resolveVaultMidnightRedeem(params: VaultV2MidnightRedeemPlanParams, now: bigint) {
  const intent = allocatorIntent(params, now);
  const tx = vaultV2MidnightRedeem(params);
  const { struct } = parseMidnightMarket(params.market, params.chainId);
  const inputs = {
    ...vaultContext(params),
    market: storedMarketTuple(struct),
    units: tx.action.args.units,
  };
  return { intent, action: { type: 'vaultV2MidnightRedeem' as const, inputs } };
}

/**
 * @experimental TransactionPlan is in beta. Cancel a single adapter-owned offer group.
 * @param client - Viem client for chain and contract code checks.
 * @param params - Allocator builder inputs, reference time, expiry and optional attribution.
 * @returns A frozen signature-free plan for the allocator account.
 * @throws {InvalidVaultV2MidnightInputError} When the vault or adapter has no code.
 * @throws {ChainIdMismatchError} When the RPC chain differs from the plan.
 * @example
 * ```ts
 * import {prepareVaultV2MidnightCancel,type VaultV2MidnightCancelPlanParams,buildTransactions} from '@morpho-org/morpho-sdk';
 * import type {Client} from 'viem';
 * declare const client: Client, params: VaultV2MidnightCancelPlanParams;
 * const transactions=buildTransactions(await prepareVaultV2MidnightCancel(client,params));
 * ```
 */
export async function prepareVaultV2MidnightCancel(
  client: Client,
  params: VaultV2MidnightCancelPlanParams,
): Promise<TransactionPlan> {
  const { intent, action } = resolveVaultMidnightCancel(params, params.now ?? Time.timestamp());
  return prepare(client, {
    header: planHeader(params, intent),
    steps: [{ id: action.type, label: 'Cancel adapter offer group', action }],
  });
}

/** @internal Bind the group to its adapter and allocator. */
export function resolveVaultMidnightCancel(params: VaultV2MidnightCancelPlanParams, now: bigint) {
  const intent = allocatorIntent(params, now);
  const { action } = vaultV2MidnightCancel(params);
  return { intent, action: { type: action.type, inputs: action.args } };
}

/**
 * @experimental TransactionPlan is in beta. Prepare optional enablement, root approval and the attributed mempool post.
 * @param client - Viem client for chain and contract code checks.
 * @param params - Allocator builder inputs, reference time, expiry and optional attribution.
 * @returns A frozen signature-free plan for the allocator account.
 * @throws {InvalidVaultV2MidnightInputError} When the vault or adapter has no code.
 * @throws {ChainIdMismatchError} When the RPC chain differs from the plan.
 * @example
 * ```ts
 * import {prepareVaultV2MidnightMakeLend,type VaultV2MidnightMakeLendPlanParams,buildTransactions} from '@morpho-org/morpho-sdk';
 * import type {Client} from 'viem';
 * declare const client: Client, params: VaultV2MidnightMakeLendPlanParams;
 * const transactions=buildTransactions(await prepareVaultV2MidnightMakeLend(client,params));
 * ```
 */
export async function prepareVaultV2MidnightMakeLend(
  client: Client,
  params: VaultV2MidnightMakeLendPlanParams,
): Promise<TransactionPlan> {
  const { intent, action, publication } = resolveVaultMidnightMakeLend(
    params,
    params.now ?? Time.timestamp(),
  );
  const header = planHeader(params, intent);
  const { inputs } = action;
  const payload = await Payload.encode(publication.items);
  const post = { ...inputs, payload };
  buildVaultMidnightPost(post);
  const steps: Step<AllocatorAction>[] = [];
  if (!publication.isSubRatifier) {
    steps.push({
      id: 'vaultV2MidnightEnable',
      label: 'Enable rate ratifier',
      action: { type: 'vaultV2MidnightEnable', inputs },
    });
  }
  steps.push(
    {
      id: 'vaultV2MidnightApprove',
      label: 'Ratify offer root',
      action: { type: 'vaultV2MidnightApprove', inputs },
    },
    { id: action.type, label: 'Post rate offers', action: { type: action.type, inputs: post } },
  );
  return prepare(client, { header, steps });
}

/** @internal Bind the raw payload items and optional enablement to the allocator snapshot. */
export function resolveVaultMidnightMakeLend(
  params: VaultV2MidnightMakeLendPlanParams,
  now: bigint,
) {
  const intent = allocatorIntent(params, now);
  const { context, group, root, items, isSubRatifier } = resolveVaultMidnightPublication(params);
  const deadline = params.legs.reduce(
    (earliest, { expiry }) => (expiry - 1n < earliest ? expiry - 1n : earliest),
    intent.deadline,
  );
  if (deadline <= now) {
    throw new ExpiredDeadlineError(deadline, now);
  }
  if (params.expiresAt !== undefined && deadline < intent.deadline) {
    throw new InputExceedsMaxError({ field: 'expiresAt', value: intent.deadline, max: deadline });
  }
  return {
    intent: { ...intent, deadline, expiresAt: Number(deadline) },
    action: { type: 'vaultV2MidnightPost' as const, inputs: { ...context, group, root } },
    publication: { items, isSubRatifier },
  };
}
