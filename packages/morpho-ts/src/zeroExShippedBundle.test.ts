import { describe, expect, test, vi } from "vitest";
import { ChainId } from "./chain.js";
import { isShippedZeroExLeverageBundle } from "./zeroEx.js";

const { shipped, custom } = vi.hoisted(
  () =>
    ({
      shipped: "0xABcdEFABcdEFabcdEfAbCdefabcdeFABcDEFabCD",
      custom: "0x2222222222222222222222222222222222222222",
    }) as const,
);

vi.mock(import("./addresses.js"), async (importOriginal) => {
  const actual = await importOriginal();
  const base = actual.shippedAddressesRegistry[8453];
  return {
    ...actual,
    shippedAddressesRegistry: {
      ...actual.shippedAddressesRegistry,
      8453: {
        ...base,
        bundles: { ...base.bundles, zeroExLeverageBundlesV1: shipped },
      },
    } as typeof actual.shippedAddressesRegistry,
  };
});

describe("isShippedZeroExLeverageBundle", () => {
  test("default: the shipped bundle is shipped, in any letter case", () => {
    expect(isShippedZeroExLeverageBundle(ChainId.BaseMainnet, shipped)).toBe(
      true,
    );
    for (const address of [
      shipped.toLowerCase(),
      `0x${shipped.slice(2).toUpperCase()}`,
    ] as const) {
      expect(address).not.toBe(shipped);
      expect(
        isShippedZeroExLeverageBundle(
          ChainId.BaseMainnet,
          address as `0x${string}`,
        ),
      ).toBe(true);
    }
  });

  test("behavior: another address on a chain that ships a bundle is not shipped", () => {
    expect(isShippedZeroExLeverageBundle(ChainId.BaseMainnet, custom)).toBe(
      false,
    );
  });

  test("behavior: an unknown chain ships no bundle", () => {
    expect(isShippedZeroExLeverageBundle(1_234_567, shipped)).toBe(false);
  });
});
