import type * as MorphoTs from "@morpho-org/morpho-ts";
import { getAddress } from "viem";
import { describe, expect, test } from "vitest";
import {
  shipZeroExLeverageBundle,
  unshipZeroExLeverageBundle,
  withShippedZeroExLeverageBundles,
} from "./shippedZeroExLeverageBundle.js";

const chainId = 999_001;
const bundle = getAddress("0x000000000000000000000000000000000000bE01");
const other = getAddress("0x000000000000000000000000000000000000BE02");

describe.sequential("withShippedZeroExLeverageBundles", () => {
  test("behavior: an unshipped bundle stays custom even when the real registry ships it", () => {
    const morphoTs = withShippedZeroExLeverageBundles({
      isShippedZeroExLeverageBundle: () => true,
    } as unknown as typeof MorphoTs);

    shipZeroExLeverageBundle(chainId, bundle);
    unshipZeroExLeverageBundle(chainId);
    try {
      expect(morphoTs.isShippedZeroExLeverageBundle(chainId, bundle)).toBe(
        false,
      );
      expect(morphoTs.isShippedZeroExLeverageBundle(chainId, other)).toBe(true);
    } finally {
      shipZeroExLeverageBundle(chainId, bundle);
    }
    expect(morphoTs.isShippedZeroExLeverageBundle(chainId, bundle)).toBe(true);
  });

  test("behavior: a marked bundle is shipped when the real registry ships nothing", () => {
    const morphoTs = withShippedZeroExLeverageBundles({
      isShippedZeroExLeverageBundle: () => false,
    } as unknown as typeof MorphoTs);

    shipZeroExLeverageBundle(chainId, bundle);
    expect(morphoTs.isShippedZeroExLeverageBundle(chainId, bundle)).toBe(true);
    expect(morphoTs.isShippedZeroExLeverageBundle(chainId, other)).toBe(false);
  });
});
