import { isAddressEqual } from 'viem';

import type { Action, Step } from '../types.js';

import { encodeLeverageAuthorization } from '../../actions/requirements/blue/encodeLeverageAuthorization.js';
import { getZeroExLeverageBundle } from '../../helpers/zeroExQuote.js';
import { ZeroExQuoteTakerMismatchError } from '../../types/leverageError.js';
import { InvalidTransactionPlanError } from '../error.js';
import { getPlanObject, validatePlanFields } from '../validation.js';

type AuthorizationAction = Extract<Action, { type: 'zeroExLeverageAuthorization' }>;
type RevocationAction = Extract<Action, { type: 'zeroExLeverageRevocation' }>;

/** @internal Creates a signatureless prerequisite for the registered ZeroEx leverage bundle. */
export function zeroExLeverageAuthorizationStep(
  inputs: AuthorizationAction['inputs'],
): Step<AuthorizationAction> {
  return {
    id: 'zeroExLeverageAuthorization',
    label: 'Authorize ZeroEx leverage bundle on Morpho Blue',
    action: { type: 'zeroExLeverageAuthorization', inputs },
  };
}

/** @internal Creates a signatureless cleanup step for a grant the plan issues to an integrator-registered bundle. */
export function zeroExLeverageRevocationStep(
  inputs: RevocationAction['inputs'],
): Step<RevocationAction> {
  return {
    id: 'zeroExLeverageRevocation',
    label: 'Revoke ZeroEx leverage bundle access on Morpho Blue',
    action: { type: 'zeroExLeverageRevocation', inputs },
  };
}

/**
 * @internal Encodes a grant for the registered bundle or a revoke for the stored operator.
 * @throws {UnsupportedChainIdError} if the chain is absent from the address registry.
 * @throws {LeverageUnsupportedChainError} for a grant if the chain no longer has a usable ZeroEx leverage bundle.
 * @throws {ZeroExQuoteTakerMismatchError} for a grant if the registered bundle differs from the stored operator.
 */
export function buildZeroExLeverageAuthorization(action: AuthorizationAction | RevocationAction) {
  const { chainId, bundle } = action.inputs;
  if (action.type === 'zeroExLeverageRevocation') {
    return encodeLeverageAuthorization({ chainId, isAuthorized: false, operator: bundle });
  }
  const registered = getZeroExLeverageBundle(chainId);
  if (!isAddressEqual(bundle, registered)) {
    throw new ZeroExQuoteTakerMismatchError({ expected: registered, actual: bundle });
  }
  return encodeLeverageAuthorization({ chainId, isAuthorized: true });
}

/** @internal Validates the stored authorization's pinned operator and absence of signatures. */
export function validateZeroExLeverageAuthorizationAction(
  action: Record<string, unknown>,
  path: string,
): void {
  validateSignaturelessZeroExAction(action, path);
  const inputsPath = `${path}.inputs`;
  validatePlanFields(getPlanObject(action.inputs, inputsPath), {
    path: inputsPath,
    fields: { bundle: 'address' },
  });
}

/** @internal ZeroEx leverage actions and prerequisites never consume a signature. */
export function validateSignaturelessZeroExAction(
  action: Record<string, unknown>,
  path: string,
): void {
  if ('signatureRequestIds' in action) {
    throw new InvalidTransactionPlanError({
      path: `${path}.signatureRequestIds`,
      reason: 'ZeroEx leverage steps do not consume signatures',
    });
  }
}
