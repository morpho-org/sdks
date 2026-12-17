import type { Client } from 'viem';

import { Time } from '@morpho-org/morpho-ts';

import type { ReferenceTimestampParams } from '../../types/index.js';

import { LEVERAGE_DEADLINE_WINDOW } from '../../helpers/constant.js';
import { type LeverageLimitsData, leverageDeadline } from '../../helpers/leverage/limits.js';
import { validateChainId, validateReferenceTime } from '../../helpers/validate.js';
import {
  ExpiredLeverageDeadlineError,
  InputExceedsMaxError,
  NegativeInputError,
} from '../../types/index.js';
import { InvalidTransactionPlanError } from '../error.js';
import { type IntentParams, resolveIntent } from '../intent.js';
import { getPlanObject, validatePlanFields } from '../validation.js';

type ZeroExIntentParams = IntentParams &
  ReferenceTimestampParams & {
    readonly leverageData: LeverageLimitsData & { readonly chainId: number };
  };

/**
 * @internal Checks the client chain and returns the reference time a ZeroEx preparer resolves
 * against: `params.now`, or the device clock when it is omitted.
 */
export function zeroExReferenceTime(client: Client, params: ZeroExIntentParams): bigint {
  validateChainId(client.chain?.id, params.chainId);
  return params.now === undefined ? Time.timestamp() : params.now;
}

/** @internal Resolves expiry without changing the snapshot-derived contract deadline. */
export function resolveZeroExPlanIntent(params: ZeroExIntentParams, now: bigint) {
  const { chainId, account, leverageData, expiresAt, calldataOrigin } = params;
  validateChainId(leverageData.chainId, chainId);
  validateReferenceTime(now);
  if (now < 0n) {
    throw new NegativeInputError('now', now);
  }
  const deadline = leverageDeadline(leverageData);
  if (deadline <= now) {
    throw new ExpiredLeverageDeadlineError(deadline, now);
  }
  const intent = resolveIntent(
    { chainId, account, expiresAt: expiresAt ?? Number(deadline), calldataOrigin },
    now,
  );
  if (intent.deadline > deadline) {
    throw new InputExceedsMaxError({ field: 'expiresAt', value: intent.deadline, max: deadline });
  }
  return intent;
}

/** @internal Validates a stored market tuple for ZeroEx encoding. */
export function validateZeroExMarketParams(marketParams: unknown, path: string): void {
  validatePlanFields(getPlanObject(marketParams, path), {
    path,
    fields: {
      loanToken: 'address',
      collateralToken: 'address',
      oracle: 'address',
      irm: 'address',
      lltv: 'uint256 bigint',
    },
  });
}

/** @internal Validates the fields common to stored ZeroEx leverage operations. */
export function validateZeroExPlanInputs(inputs: Record<string, unknown>, inputsPath: string) {
  validatePlanFields(inputs, {
    path: inputsPath,
    fields: { deadline: 'uint256 bigint', swapData: 'hex', settler: 'address', bundle: 'address' },
  });
  validateZeroExMarketParams(inputs.marketParams, `${inputsPath}.marketParams`);
  const blockPath = `${inputsPath}.block`;
  const block = getPlanObject(inputs.block, blockPath);
  validatePlanFields(block, {
    path: blockPath,
    fields: { number: 'uint256 bigint', timestamp: 'uint256 bigint' },
  });
  if (inputs.deadline !== (block.timestamp as bigint) + LEVERAGE_DEADLINE_WINDOW) {
    throw new InvalidTransactionPlanError({
      path: `${inputsPath}.deadline`,
      reason: 'expected the snapshot timestamp plus one hour',
    });
  }
  const deviationPath = `${inputsPath}.oracleDeviation`;
  const deviation = getPlanObject(inputs.oracleDeviation, deviationPath);
  if (deviation.status !== 'measured') {
    throw new InvalidTransactionPlanError({
      path: `${deviationPath}.status`,
      reason: 'expected measured',
    });
  }
  validatePlanFields(deviation, {
    path: deviationPath,
    fields: { oraclePrice: 'bigint', worstPrice: 'bigint', deviation: 'bigint' },
  });
  if (inputs.swapFee !== undefined) {
    const feePath = `${inputsPath}.swapFee`;
    validatePlanFields(getPlanObject(inputs.swapFee, feePath), {
      path: feePath,
      fields: {
        token: 'address',
        recipient: 'address',
        assets: 'uint256 bigint',
        pct: 'uint256 bigint',
      },
    });
  }
}
