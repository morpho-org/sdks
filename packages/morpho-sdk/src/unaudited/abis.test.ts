import { type Abi, toFunctionSelector, toFunctionSignature } from "viem";
import { describe, expect, test } from "vitest";
import { midnightAdapterBundlesV1Abi } from "./abis.js";

describe("midnightAdapterBundlesV1Abi", () => {
  test("default", () => {
    const selectors = Object.fromEntries(
      midnightAdapterBundlesV1Abi
        .filter((item) => item.type === "function")
        .map((item) => [
          item.name,
          toFunctionSelector(toFunctionSignature(item)),
        ]),
    );

    expect(selectors).toStrictEqual({
      MIDNIGHT: "0xdc400c12",
      midnightAdapterBundlesV1BuyWithAssetsTarget: "0xd9299856",
      midnightAdapterBundlesV1BuyWithUnitsTarget: "0x1fd38191",
      midnightAdapterBundlesV1SellWithAssetsTarget: "0xc3204c45",
      midnightAdapterBundlesV1SellWithUnitsTarget: "0x76d649b2",
    });
  });

  test("behavior: pins the custom error selectors", () => {
    const abi: Abi = midnightAdapterBundlesV1Abi;
    const selectors = Object.fromEntries(
      abi.flatMap((item) =>
        item.type === "error"
          ? [
              [
                item.name,
                toFunctionSelector(
                  `${item.name}(${item.inputs.map((input) => input.type).join(",")})`,
                ),
              ],
            ]
          : [],
      ),
    );

    expect(selectors).toStrictEqual({
      BuyerAssetsTooHigh: "0xee0906c0",
      ContinuousFeeAboveMax: "0x39ee5d9b",
      DeadlinePassed: "0x70f65caa",
      InconsistentMarket: "0x8e09c4bb",
      InconsistentSide: "0x9902ca08",
      OutOfOffers: "0x5e71e7fb",
      PriceGreaterThanOne: "0x0fda063a",
      SellerAssetsTooLow: "0xd85a26bf",
      TickOutOfRange: "0xc7e13a01",
      Unauthorized: "0x82b42900",
      UnitsTooHigh: "0x3aff6474",
      UnitsTooLow: "0x7b4cb71a",
    });
  });

  test("behavior: takes the bundle's Midnight address in its constructor", () => {
    expect(
      midnightAdapterBundlesV1Abi.find((item) => item.type === "constructor"),
    ).toStrictEqual({
      type: "constructor",
      inputs: [{ name: "_midnight", type: "address" }],
      stateMutability: "nonpayable",
    });
  });
});
