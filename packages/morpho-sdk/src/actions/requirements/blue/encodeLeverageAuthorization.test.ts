import {
  addressesRegistry,
  ChainId,
  registerCustomAddresses,
} from "@morpho-org/blue-sdk";
import { blueAbi } from "@morpho-org/blue-sdk-viem";
import { getChainAddress } from "@morpho-org/morpho-ts";
import {
  type Address,
  decodeFunctionData,
  getAddress,
  zeroAddress,
} from "viem";
import { describe, expect, test } from "vitest";
import { LeverageUnsupportedChainError } from "../../../types/index.js";
import { encodeLeverageAuthorization } from "./encodeLeverageAuthorization.js";

const bundle = getAddress("0x000000000000000000000000000000000000bE01");

registerCustomAddresses({
  addresses: {
    [ChainId.BaseMainnet]: {
      bundles: {
        ...addressesRegistry[ChainId.BaseMainnet].bundles,
        zeroExLeverageBundlesV1: bundle,
      },
    },
    [ChainId.PolygonMainnet]: {
      bundles: {
        ...addressesRegistry[ChainId.PolygonMainnet].bundles,
        zeroExLeverageBundlesV1: zeroAddress,
      },
    },
    [ChainId.OptimismMainnet]: {
      bundles: {
        ...addressesRegistry[ChainId.OptimismMainnet].bundles,
        zeroExLeverageBundlesV1: 42 as unknown as Address,
      },
    },
    [ChainId.AbstractMainnet]: {
      bundles: {
        vaultExitBundlesV1: getAddress(
          "0x000000000000000000000000000000000000BE02",
        ),
        zeroExLeverageBundlesV1: bundle,
      },
    },
  },
});

const blue = getChainAddress(ChainId.BaseMainnet, "blue");

describe("encodeLeverageAuthorization", () => {
  test("default", () => {
    const tx = encodeLeverageAuthorization({
      chainId: ChainId.BaseMainnet,
      isAuthorized: true,
    });

    expect(tx.to).toBe(blue);
    expect(tx.value).toBe(0n);
    expect(tx.action).toEqual({
      type: "blueAuthorization",
      args: { authorized: bundle, isAuthorized: true },
    });
    expect(decodeFunctionData({ abi: blueAbi, data: tx.data })).toEqual({
      functionName: "setAuthorization",
      args: [bundle, true],
    });
    expect(Object.isFrozen(tx)).toBe(true);
  });

  test("error: LeverageUnsupportedChainError without a registered bundle", () => {
    expect(() =>
      encodeLeverageAuthorization({
        chainId: ChainId.EthMainnet,
        isAuthorized: true,
      }),
    ).toThrow(LeverageUnsupportedChainError);
  });

  test("error: LeverageUnsupportedChainError granting without AllowanceHolder at its Cancun address", () => {
    expect(() =>
      encodeLeverageAuthorization({
        chainId: ChainId.AbstractMainnet,
        isAuthorized: true,
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: LeverageUnsupportedChainError,
        reason: "noAllowanceHolder",
      }),
    );
  });

  test("behavior: revokes without AllowanceHolder at its Cancun address", () => {
    const tx = encodeLeverageAuthorization({
      chainId: ChainId.AbstractMainnet,
      isAuthorized: false,
    });

    expect(tx.action.args).toEqual({ authorized: bundle, isAuthorized: false });
  });

  test("error: LeverageUnsupportedChainError (noBundle) revoking without an operator on a chain with no bundle, the zero address or a non-address registered", () => {
    for (const chainId of [
      ChainId.EthMainnet,
      ChainId.PolygonMainnet,
      ChainId.OptimismMainnet,
    ]) {
      expect(() =>
        encodeLeverageAuthorization({ chainId, isAuthorized: false }),
      ).toThrow(
        expect.objectContaining({
          constructor: LeverageUnsupportedChainError,
          reason: "noBundle",
        }),
      );
    }
  });

  test("behavior: revokes an operator the registry no longer lists", () => {
    const delisted = getAddress("0x000000000000000000000000000000000000Be03");

    for (const chainId of [ChainId.EthMainnet, ChainId.BaseMainnet]) {
      const tx = encodeLeverageAuthorization({
        chainId,
        isAuthorized: false,
        operator: delisted,
      });

      expect(tx.to).toBe(getChainAddress(chainId, "blue"));
      expect(decodeFunctionData({ abi: blueAbi, data: tx.data }).args).toEqual([
        delisted,
        false,
      ]);
      expect(tx.action.args).toEqual({
        authorized: delisted,
        isAuthorized: false,
      });
    }
  });
});
