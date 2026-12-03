import { describe, expect, test } from "vitest";
import {
  getChainAddress,
  getChainAddresses,
  registerCustomAddresses,
  shippedAddressesRegistry,
} from "./addresses.js";
import {
  isShippedZeroExLeverageBundle,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
} from "./zeroEx.js";

const custom = "0x2222222222222222222222222222222222222222";
// A chain with AllowanceHolder and no shipped bundle, so the registration below never collides with a shipped one.
const chainId = [...ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS].find(
  (id) => getChainAddresses(id).bundles?.zeroExLeverageBundlesV1 == null,
) as number;

describe("isShippedZeroExLeverageBundle against the real shipped registry", () => {
  test("behavior: a bundle registered with registerCustomAddresses is not shipped, and the shipped registry does not follow the registration", () => {
    registerCustomAddresses({
      addresses: {
        [chainId]: {
          bundles: {
            ...getChainAddresses(chainId).bundles,
            zeroExLeverageBundlesV1: custom,
          },
        },
      },
    });

    expect(getChainAddress(chainId, "bundles.zeroExLeverageBundlesV1")).toBe(
      custom,
    );
    expect(
      (
        shippedAddressesRegistry as Record<
          number,
          { bundles?: { zeroExLeverageBundlesV1?: string } }
        >
      )[chainId]?.bundles?.zeroExLeverageBundlesV1,
    ).toBeUndefined();
    expect(isShippedZeroExLeverageBundle(chainId, custom)).toBe(false);
  });
});
