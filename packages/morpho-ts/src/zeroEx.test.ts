import { describe, expect, test, vi } from "vitest";
import { getChecksumAddress } from "./address.js";
import { ChainId } from "./chain.js";
import { values, ZERO_ADDRESS } from "./utils.js";
import {
  isZeroExLeverageChain,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
  ZERO_EX_SETTLER_REGISTRY_ADDRESS,
  ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE,
} from "./zeroEx.js";

const leverageBundle = getChecksumAddress(
  "0x000000000000000000000000000000000000bE01",
);
const vaultExitBundle = getChecksumAddress(
  "0x000000000000000000000000000000000000BE02",
);

const loadFreshRegistry = async () => {
  vi.resetModules();
  const [registry, zeroEx] = await Promise.all([
    import("./addresses.js"),
    import("./zeroEx.js"),
  ]);

  return { ...registry, ...zeroEx };
};

describe("0x constants", () => {
  test("default", () => {
    expect(ZERO_EX_ALLOWANCE_HOLDER_ADDRESS).toBe(
      "0x0000000000001fF3684f28c67538d4D072C22734",
    );
    expect(ZERO_EX_SETTLER_REGISTRY_ADDRESS).toBe(
      "0x00000000000004533Fe15556B1E086BB1A72cEae",
    );
    expect(ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE).toBe(2n);
  });

  test("behavior: addresses are checksummed", () => {
    expect(getChecksumAddress(ZERO_EX_ALLOWANCE_HOLDER_ADDRESS)).toBe(
      ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
    );
    expect(getChecksumAddress(ZERO_EX_SETTLER_REGISTRY_ADDRESS)).toBe(
      ZERO_EX_SETTLER_REGISTRY_ADDRESS,
    );
  });

  test("behavior: AllowanceHolder chains are the Cancun EVM chains of the pinned 0x-settler config", () => {
    expect(
      [...ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS].sort((a, b) => a - b),
    ).toEqual([
      1, 10, 56, 130, 137, 143, 480, 999, 4217, 4663, 5042, 8453, 42161, 57073,
      59144,
    ]);
    expect(
      ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS.has(ChainId.AbstractMainnet),
    ).toBe(false);
  });
});

describe("isZeroExLeverageChain", () => {
  test("default", () => {
    for (const chainId of values(ChainId)) {
      if (typeof chainId !== "number") {
        continue;
      }

      expect(isZeroExLeverageChain(chainId)).toBe(false);
    }
  });

  test("behavior: unknown chains are not eligible", () => {
    expect(isZeroExLeverageChain(999_999_999)).toBe(false);
  });

  test("behavior: registrations stay out of the shared registry", async () => {
    const fresh = await loadFreshRegistry();
    fresh.registerCustomAddresses({
      addresses: {
        [ChainId.BaseMainnet]: {
          bundles: {
            ...fresh.addressesRegistry[ChainId.BaseMainnet].bundles,
            zeroExLeverageBundlesV1: leverageBundle,
          },
        },
      },
    });

    expect(fresh.isZeroExLeverageChain(ChainId.BaseMainnet)).toBe(true);
    expect(isZeroExLeverageChain(ChainId.BaseMainnet)).toBe(false);
  });

  test("behavior: a non-plain bundles registration is not eligible, as getChainAddress refuses it", async () => {
    const fresh = await loadFreshRegistry();
    class Bundles {
      public readonly zeroExLeverageBundlesV1 = "not an address";
    }
    fresh.registerCustomAddresses({
      addresses: {
        [ChainId.LineaMainnet]: {
          bundles: new Bundles(),
        },
      },
    } as unknown as Parameters<typeof fresh.registerCustomAddresses>[0]);

    expect(() =>
      fresh.getChainAddress(
        ChainId.LineaMainnet,
        "bundles.zeroExLeverageBundlesV1",
      ),
    ).toThrow((await import("./errors.js")).UnknownAddressError);
    expect(fresh.isZeroExLeverageChain(ChainId.LineaMainnet)).toBe(false);
  });

  test("behavior: a registered bundle on an AllowanceHolder chain is eligible", async () => {
    const fresh = await loadFreshRegistry();
    fresh.registerCustomAddresses({
      addresses: {
        [ChainId.BaseMainnet]: {
          bundles: {
            ...fresh.addressesRegistry[ChainId.BaseMainnet].bundles,
            zeroExLeverageBundlesV1: leverageBundle,
          },
        },
      },
    });

    expect(fresh.isZeroExLeverageChain(ChainId.BaseMainnet)).toBe(true);
    expect(fresh.isZeroExLeverageChain(ChainId.EthMainnet)).toBe(false);
  });

  test("behavior: a registered bundle on a chain without AllowanceHolder at its Cancun address is refused", async () => {
    const fresh = await loadFreshRegistry();
    fresh.registerCustomAddresses({
      addresses: {
        [ChainId.AbstractMainnet]: {
          bundles: {
            vaultExitBundlesV1: vaultExitBundle,
            zeroExLeverageBundlesV1: leverageBundle,
          },
        },
        [ChainId.FraxtalMainnet]: {
          bundles: {
            vaultExitBundlesV1: vaultExitBundle,
            zeroExLeverageBundlesV1: leverageBundle,
          },
        },
      },
    });

    expect(fresh.isZeroExLeverageChain(ChainId.AbstractMainnet)).toBe(false);
    expect(fresh.isZeroExLeverageChain(ChainId.FraxtalMainnet)).toBe(false);
  });

  test("behavior: a zero-address bundle is not a registered bundle", async () => {
    const fresh = await loadFreshRegistry();
    fresh.registerCustomAddresses({
      addresses: {
        [ChainId.ArbitrumMainnet]: {
          bundles: {
            ...fresh.addressesRegistry[ChainId.ArbitrumMainnet].bundles,
            zeroExLeverageBundlesV1: ZERO_ADDRESS,
          },
        },
      },
    });

    expect(fresh.isZeroExLeverageChain(ChainId.ArbitrumMainnet)).toBe(false);
  });

  test("behavior: a non-string bundle registration is not a registered bundle", async () => {
    const fresh = await loadFreshRegistry();
    fresh.registerCustomAddresses({
      addresses: {
        [ChainId.OptimismMainnet]: {
          bundles: {
            ...fresh.addressesRegistry[ChainId.OptimismMainnet].bundles,
            zeroExLeverageBundlesV1: 1 as unknown as `0x${string}`,
          },
        },
      },
    });

    expect(fresh.isZeroExLeverageChain(ChainId.OptimismMainnet)).toBe(false);
  });
});
