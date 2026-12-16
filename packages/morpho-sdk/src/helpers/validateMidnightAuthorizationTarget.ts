import { getChainAddresses } from '@morpho-org/morpho-ts';
import { type Address, isAddressEqual } from 'viem';

import { UnsupportedMidnightAuthorizationTargetError } from '../types/index.js';
import { validateMidnightAddress } from './validateMidnightAccount.js';

/**
 * Validates that a Midnight authorization grant targets a supported protocol operator.
 *
 * @param params - Authorization target validation parameters.
 * @param params.chainId - Chain id used to resolve supported Midnight operators.
 * @param params.authorized - Operator address receiving authorization.
 * @returns Nothing after the operator matches MidnightBundlesV2 or BlueFallbackRolling.
 * @throws {MidnightCalldataEncodingError} when `authorized` is not a 20-byte hex address.
 * @throws {UnsupportedMidnightAuthorizationTargetError} when `authorized` is not a supported operator.
 * @internal
 */
export const validateMidnightAuthorizationTarget = (params: {
  readonly chainId: number;
  readonly authorized: Address;
}): void => {
  // Reject a malformed address before viem compares it.
  validateMidnightAddress('authorized', params.authorized);
  const { midnightBundlesV2, blueFallbackRolling } = getChainAddresses(params.chainId);
  const supportedTargets = [midnightBundlesV2, blueFallbackRolling].filter(
    (target): target is Address => target != null,
  );

  if (!supportedTargets.some((supported) => isAddressEqual(params.authorized, supported))) {
    throw new UnsupportedMidnightAuthorizationTargetError({
      authorized: params.authorized,
      chainId: params.chainId,
      supportedTargets,
    });
  }
};
