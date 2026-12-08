import {
  getChainAddresses,
  registerCustomAddresses,
} from "@morpho-org/morpho-ts";
import type { Address } from "viem";
import { shipZeroExLeverageBundle } from "./shippedZeroExLeverageBundle.js";

/** Placeholder ZeroExLeverageBundlesV1 address for forks of chains where the bundle is not deployed yet. */
const TEST_ZERO_EX_LEVERAGE_BUNDLE: Address =
  "0x000000000000000000000000000000000000bEEF";

/**
 * Registers {@link TEST_ZERO_EX_LEVERAGE_BUNDLE} as the chain's ZeroExLeverageBundlesV1 unless one is registered,
 * and treats the registered one as the bundle the SDK ships (see `shipZeroExLeverageBundle`).
 *
 * @param chainId - Chain to register the bundle on.
 */
export const registerTestZeroExLeverageBundle = (chainId: number) => {
  const { bundles } = getChainAddresses(chainId);
  if (bundles?.zeroExLeverageBundlesV1 != null) {
    shipZeroExLeverageBundle(chainId, bundles.zeroExLeverageBundlesV1);
    return;
  }
  shipZeroExLeverageBundle(chainId, TEST_ZERO_EX_LEVERAGE_BUNDLE);
  registerCustomAddresses({
    addresses: {
      [chainId]: {
        bundles: {
          ...bundles,
          zeroExLeverageBundlesV1: TEST_ZERO_EX_LEVERAGE_BUNDLE,
        },
      },
    },
  });
};
