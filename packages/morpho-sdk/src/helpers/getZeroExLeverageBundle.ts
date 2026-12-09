import { getChainAddresses } from '@morpho-org/blue-sdk';
import { type Address, isAddress, isAddressEqual, zeroAddress } from 'viem';

import { LeverageUnsupportedChainError } from '../types/index.js';

/**
 * Returns the ZeroExLeverageBundlesV1 address registered for `chainId`, whether or not the bundle
 * can run there.
 *
 * @param chainId - Target chain id.
 * @returns The registered ZeroExLeverageBundlesV1 address.
 * @throws {UnsupportedChainIdError} when `chainId` is absent from the address registry.
 * @throws {LeverageUnsupportedChainError} with reason `noBundle` when no bundle, the zero address or a value that
 *   is not an address is registered.
 * @internal
 */
export const getRegisteredZeroExLeverageBundle = (chainId: number): Address => {
  const bundle = getChainAddresses(chainId).bundles?.zeroExLeverageBundlesV1;
  if (
    typeof bundle !== 'string' ||
    !isAddress(bundle, { strict: false }) ||
    isAddressEqual(bundle, zeroAddress)
  ) {
    throw new LeverageUnsupportedChainError({ chainId, reason: 'noBundle' });
  }

  return bundle;
};
