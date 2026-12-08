import { describe, expect, test } from "vitest";
import { addressesRegistry, registerCustomAddresses } from "./addresses.js";
import { ChainId } from "./chain.js";
import { ZERO_ADDRESS } from "./utils.js";
import { isZeroExLeverageChain } from "./zeroEx.js";

// Registers on the module instances the package exports, never a fresh registry, so the coverage of
// isZeroExLeverageChain is attributed to the shipped module. Vitest isolates this file's registry.
describe("isZeroExLeverageChain on the shared registry", () => {
  test("behavior: an AllowanceHolder chain without a registered bundle is not eligible", () => {
    expect(isZeroExLeverageChain(ChainId.PolygonMainnet)).toBe(false);
  });

  test("behavior: a registered non-zero bundle is eligible, a zero-address one is not", () => {
    registerCustomAddresses({
      addresses: {
        [ChainId.OptimismMainnet]: {
          bundles: {
            ...addressesRegistry[ChainId.OptimismMainnet].bundles,
            zeroExLeverageBundlesV1:
              "0x000000000000000000000000000000000000bE01",
          },
        },
        [ChainId.ArbitrumMainnet]: {
          bundles: {
            ...addressesRegistry[ChainId.ArbitrumMainnet].bundles,
            zeroExLeverageBundlesV1: ZERO_ADDRESS,
          },
        },
      },
    });

    expect(isZeroExLeverageChain(ChainId.OptimismMainnet)).toBe(true);
    expect(isZeroExLeverageChain(ChainId.ArbitrumMainnet)).toBe(false);
  });
});
