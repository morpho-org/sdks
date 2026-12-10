import type * as MorphoTs from '@morpho-org/morpho-ts';

import { type Address, zeroAddress } from 'viem';

/**
 * Test adapter: wraps the real `@morpho-org/morpho-ts` module so `getChainAddress` and `getChainAddresses` return
 * `bundle` as `chainId`'s ZeroExLeverageBundlesV1, even where the registry ships another one, such as the substitute
 * bundle recorded 0x quotes name as taker and recipient. Every other export is the real one. This module loads no
 * registry, so a `vi.mock('@morpho-org/morpho-ts')` factory can import it.
 */
export const withZeroExLeverageBundle = ({
  actual,
  chainId,
  bundle,
}: {
  readonly actual: typeof MorphoTs;
  readonly chainId: number;
  readonly bundle: Address;
}): typeof MorphoTs => {
  const chainAddresses: typeof actual.getChainAddresses = (id) => {
    const addresses = actual.getChainAddresses(id);
    return id === chainId
      ? {
          ...addresses,
          bundles: {
            ...addresses.bundles,
            vaultExitBundlesV1: addresses.bundles?.vaultExitBundlesV1 ?? zeroAddress,
            zeroExLeverageBundlesV1: bundle,
          },
        }
      : addresses;
  };
  const chainAddress = ((id: number, label: string) =>
    id === chainId && label === 'bundles.zeroExLeverageBundlesV1'
      ? bundle
      : (actual.getChainAddress as (id: number, label: string) => unknown)(
          id,
          label,
        )) as typeof actual.getChainAddress;
  return { ...actual, getChainAddresses: chainAddresses, getChainAddress: chainAddress };
};
