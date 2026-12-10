import type * as MorphoTs from '@morpho-org/morpho-ts';

import { type Address, isAddressEqual, zeroAddress } from 'viem';

const shippedBundles = new Map<number, Address>();
const customBundles = new Map<number, Address>();

/** The test bundle {@link withShippedZeroExLeverageBundles} resolves as `chainId`'s, shipped or unshipped. */
const testBundle = (chainId: number) => shippedBundles.get(chainId) ?? customBundles.get(chainId);

/**
 * Treats `bundle` as the ZeroExLeverageBundlesV1 the SDK ships on `chainId`, in a test file that mocks
 * `@morpho-org/morpho-ts` with {@link withShippedZeroExLeverageBundles}: the registry then returns `bundle` for the
 * chain, even where it ships another one. Tests of the shipped path (no code check, unlimited approvals) on a
 * fixture bundle, such as the substitute bundle recorded 0x quotes name, mark it this way; a bundle only registered
 * with `registerCustomAddresses` takes the default rules.
 *
 * @param chainId - Chain the bundle ships on.
 * @param bundle - Bundle address.
 */
export const shipZeroExLeverageBundle = (chainId: number, bundle: Address) => {
  customBundles.delete(chainId);
  shippedBundles.set(chainId, bundle);
};

/**
 * Stops treating the bundle {@link shipZeroExLeverageBundle} marked on `chainId` as shipped, so it takes the
 * default rules of a bundle registered with `registerCustomAddresses`. It stays custom, and stays the chain's
 * registry bundle, even when the real registry ships that or another address, so custom-bundle tests keep their
 * meaning once a bundle ships on the chain.
 *
 * @param chainId - Chain whose test bundle stops being shipped.
 */
export const unshipZeroExLeverageBundle = (chainId: number) => {
  const shipped = shippedBundles.get(chainId);
  if (shipped != null) {
    customBundles.set(chainId, shipped);
  }
  shippedBundles.delete(chainId);
};

/**
 * Wraps the real `@morpho-org/morpho-ts` module so `isShippedZeroExLeverageBundle` also accepts the bundles
 * {@link shipZeroExLeverageBundle} marked and refuses the ones {@link unshipZeroExLeverageBundle} unmarked, and
 * `getChainAddress` and `getChainAddresses` return the marked or unmarked bundle as the chain's
 * `bundles.zeroExLeverageBundlesV1`.
 * Every other export is the real one, live bindings included.
 *
 * @param actual - The real module, from `vi.mock`'s `importOriginal`.
 * @returns The module to mock `@morpho-org/morpho-ts` with.
 */
export const withShippedZeroExLeverageBundles = (actual: typeof MorphoTs) => {
  const isShippedZeroExLeverageBundle = (chainId: number, address: string) => {
    const custom = customBundles.get(chainId);
    if (custom != null && isAddressEqual(custom, address as Address)) {
      return false;
    }
    const shipped = shippedBundles.get(chainId);
    return (
      (shipped != null && isAddressEqual(shipped, address as Address)) ||
      actual.isShippedZeroExLeverageBundle(chainId, address)
    );
  };
  const getChainAddresses: typeof actual.getChainAddresses = (chainId) => {
    const addresses = actual.getChainAddresses(chainId);
    const bundle = testBundle(chainId);
    return bundle == null
      ? addresses
      : {
          ...addresses,
          bundles: {
            ...addresses.bundles,
            vaultExitBundlesV1: addresses.bundles?.vaultExitBundlesV1 ?? zeroAddress,
            zeroExLeverageBundlesV1: bundle,
          },
        };
  };
  const getChainAddress = ((chainId: number, label: string) => {
    const bundle = testBundle(chainId);
    return label === 'bundles.zeroExLeverageBundlesV1' && bundle != null
      ? bundle
      : (actual.getChainAddress as (chainId: number, label: string) => unknown)(chainId, label);
  }) as typeof actual.getChainAddress;
  const overrides: Record<PropertyKey, unknown> = {
    isShippedZeroExLeverageBundle,
    getChainAddresses,
    getChainAddress,
  };
  return new Proxy(actual, {
    get: (target, key) => (key in overrides ? overrides[key] : Reflect.get(target, key)),
  });
};
