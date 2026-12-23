import {
  buildTransaction,
  type Action,
  type Step,
  type TransactionPlanIntent,
  type TransactionPlanIntentResolution,
} from '@morpho-org/morpho-sdk';
import { type Address, maxUint256 } from 'viem';

import type { MidnightRollOperationLimit, OperationLimit, SimulationEffect } from '../limits.js';

import { SimulationValidationError } from '../errors.js';
import { MIDNIGHT_MARKET_INPUT_OPERATION_TYPES } from '../limits.js';
import { toMidnightRollSimulationLimits, toSimulationLimits } from '../requirements/limits.js';

/** A maker publication's limits never read its payload, which plan matching binds separately. */
const UNREAD_PAYLOAD = '0x00';

/**
 * The `simulate` limits of an operation morpho-sdk rebuilt from the intent, through the same
 * projection `toSimulationLimits(action, options)` gives the entity-built transaction: the action
 * is encoded with morpho-sdk's own builder, and its receiver and market struct come from the
 * rebuilt action, never from the plan. A `maxUint256` collateral withdrawal delivers the index's
 * remaining collateral, which the intent's position snapshot quotes, as an entity caller passes
 * it in `expected.collateralWithdrawals`; the amounts morpho-sdk quotes from the intent's
 * snapshots (a refinance's borrow shares, a BlueBuyCallback withdrawal's shares and payout) are
 * passed in `expected` the same way, and a BlueBuyCallback withdrawal's position belongs to its
 * callback, passed as `onBehalf`. A BlueFallbackRolling roll takes its limit from
 * `toMidnightRollSimulationLimits(action, { owner })`, as `toSimulationLimits` directs for it. @internal
 */
export function toActionOperationLimits(
  plan: TransactionPlanIntentResolution,
  intent: TransactionPlanIntent,
): {
  readonly operations: readonly (OperationLimit | MidnightRollOperationLimit)[];
  readonly effects?: readonly SimulationEffect[];
} {
  const step: Step = {
    id: 'operation',
    label: 'Operation',
    action: {
      // Midnight steps consume no signatures; the other builders read the (unused) request IDs.
      ...(!plan.action.type.startsWith('midnight') &&
        !plan.action.type.startsWith('vaultV2Midnight') && { signatureRequestIds: {} }),
      ...(plan.publication === undefined
        ? plan.action
        : { ...plan.action, inputs: { ...plan.action.inputs, payload: UNREAD_PAYLOAD } }),
    } as Action,
  };
  const { action } = buildTransaction(
    {
      version: 2,
      chainId: plan.chainId,
      account: plan.account,
      expiresAt: plan.expiresAt,
      ...(plan.calldataOrigin !== undefined && { calldataOrigin: plan.calldataOrigin }),
      steps: [step],
      signatureRequests: [],
    },
    step,
  );
  if (action.type === 'midnightBlueFallbackRollingRoll') {
    return {
      operations: toMidnightRollSimulationLimits(action, { owner: plan.account }).operations,
    };
  }
  const inputs = plan.action.inputs as {
    readonly receiver?: Address;
    readonly collateralReceiver?: Address;
    readonly collateralWithdrawals?: readonly {
      readonly collateralIndex: bigint;
      readonly assets: bigint;
    }[];
    readonly market?: unknown;
    readonly collateral?: { readonly market: unknown };
    readonly callbackAddress?: Address;
  };
  const receiver =
    inputs.receiver ??
    ((inputs.collateralWithdrawals?.length ?? 0) > 0 ? inputs.collateralReceiver : undefined);
  const takesMarket =
    plan.action.type === 'midnightSupplyCollateralWithNative' ||
    MIDNIGHT_MARKET_INPUT_OPERATION_TYPES.some((type) => type === plan.action.type);
  const withdrawAll = withdrawAllQuote(inputs.collateralWithdrawals ?? [], intent);
  const expected = {
    ...plan.quote,
    ...(withdrawAll.length > 0 && { collateralWithdrawals: withdrawAll }),
  };
  const limits = toSimulationLimits(action, {
    owner: plan.account,
    ...(Object.keys(expected).length > 0 && { expected }),
    ...(inputs.callbackAddress !== undefined && { onBehalf: inputs.callbackAddress }),
    ...(receiver !== undefined && { receiver }),
    ...(takesMarket && {
      market: (inputs.market ?? inputs.collateral?.market) as Parameters<
        typeof toSimulationLimits
      >[1]['market'],
    }),
  });
  return {
    operations: limits.operations,
    ...(limits.effects !== undefined && limits.effects.length > 0 && { effects: limits.effects }),
  };
}

function withdrawAllQuote(
  withdrawals: readonly { readonly collateralIndex: bigint; readonly assets: bigint }[],
  intent: TransactionPlanIntent,
): { readonly collateralIndex: bigint; readonly assets: bigint }[] {
  const indexes = new Set(
    withdrawals
      .filter(({ assets }) => assets === maxUint256)
      .map(({ collateralIndex }) => collateralIndex),
  );
  const { positionData } = intent.params as {
    readonly positionData?: { readonly collateral: readonly bigint[] };
  };
  return [...indexes].map((collateralIndex) => {
    const assets = positionData?.collateral[Number(collateralIndex)];
    if (assets === undefined) {
      throw new SimulationValidationError(
        `collateral index "${collateralIndex}" is withdrawn in full but the position snapshot holds no collateral there`,
      );
    }
    return { collateralIndex, assets };
  });
}
