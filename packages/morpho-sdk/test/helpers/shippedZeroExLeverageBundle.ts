import type * as MorphoTs from '@morpho-org/morpho-ts';

import { type Address, isAddressEqual } from 'viem';

const shippedBundles = new Map<number, Address>();
const customBundles = new Map<number, Address>();

/**
 * Treats `bundle` as the ZeroExLeverageBundlesV1 the SDK ships on `chainId`, in a test file that mocks
 * `@morpho-org/morpho-ts` with {@link withShippedZeroExLeverageBundles}. No bundle ships yet, so tests of the
 * shipped path (no code check, unlimited approvals) mark their fixture bundle this way; a bundle
 * only registered with `registerCustomAddresses` takes the default rules.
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
 * default rules of a bundle registered with `registerCustomAddresses`. It stays custom even when the real
 * registry ships that address, so custom-bundle tests keep their meaning once a bundle ships on the chain.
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
 * {@link shipZeroExLeverageBundle} marked and refuses the ones {@link unshipZeroExLeverageBundle} unmarked. Every
 * other export is the real one, live bindings included.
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
  return new Proxy(actual, {
    get: (target, key) =>
      key === 'isShippedZeroExLeverageBundle'
        ? isShippedZeroExLeverageBundle
        : Reflect.get(target, key),
  });
};
