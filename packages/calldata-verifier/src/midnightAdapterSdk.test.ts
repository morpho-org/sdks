import { fc, test } from "@fast-check/vitest";
import { MarketUtils } from "@morpho-org/midnight-sdk";
import { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
import {
  type MidnightAdapterBuyFunding,
  midnightAdapterBundlesV1Abi,
  midnightAdapterBuy,
  midnightAdapterSell,
} from "@morpho-org/morpho-sdk/unaudited";
import {
  getChainAddresses,
  registerCustomAddresses,
} from "@morpho-org/morpho-ts";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  maxUint128,
  maxUint256,
  zeroAddress,
} from "viem";
import { describe, expect } from "vitest";
import {
  CalldataAmountError,
  CalldataTargetError,
  verifyCalldata,
} from "./index.js";
import {
  account,
  chainId,
  collateral,
  deadline,
  maker,
  market,
  takeable,
} from "./test/midnightSdk.js";
import { sdkCall } from "./test/sdkCall.js";
import type {
  MidnightAdapterBuyIntent,
  MidnightAdapterSellIntent,
} from "./types.js";

const bundle = "0x0000000000000000000000000000000000090000";
const adapter = "0x3000000000000000000000000000000000000003";
const vault = "0x4000000000000000000000000000000000000004";
registerCustomAddresses({
  addresses: {
    [chainId]: {
      bundles: {
        ...getChainAddresses(chainId).bundles!,
        midnightAdapterBundlesV1: bundle,
      },
    },
  },
});

const fill = takeable(true);
const params = { chainId, vault, adapter, market, deadline } as const;
const request = {
  action: "vault_v2.midnight_adapter_sell",
  chain_id: chainId,
  account,
  vault,
  asset: market.loanToken,
  adapter,
  market_id: MarketUtils.toId(market) as Hex,
  group: fill.offer.group,
  maker,
  max_fee_bps: 0,
} as const;

describe("verifyCalldata for midnightAdapterSell", () => {
  test.each([
    {
      target: { type: "assets", assets: 10n, maxUnits: 12n },
      order: {
        amount: { unit: "assets", value: "10" },
        guard: { type: "max_units", value: "12" },
      },
      takeableOffers: [fill],
      functionName: "midnightAdapterBundlesV1SellWithAssetsTarget",
    },
    {
      target: { type: "units", units: 12n, minSellerAssets: 10n },
      order: {
        amount: { unit: "units", value: "12" },
        guard: { type: "min_assets", value: "10" },
      },
      takeableOffers: [fill],
      functionName: "midnightAdapterBundlesV1SellWithUnitsTarget",
    },
    {
      target: { type: "units", units: maxUint256, minSellerAssets: 1n },
      order: {
        amount: { unit: "all" },
        guard: { type: "min_assets", value: "1" },
      },
      takeableOffers: [],
      functionName: "midnightAdapterBundlesV1SellWithUnitsTarget",
    },
  ] as const)(
    "verifies a $order.amount.unit sell and rejects a substituted adapter",
    ({ target, order, takeableOffers, functionName }) => {
      const intent = { ...request, ...order };
      const sell = { ...params, target, takeableOffers };
      const call = sdkCall(midnightAdapterSell(sell));
      expect(verifyCalldata(intent, [call])).toMatchObject([
        { call, functionName },
      ]);

      const changed = midnightAdapterSell({
        ...sell,
        adapter: market.loanToken,
      });
      expect(() =>
        verifyCalldata(intent, [{ ...call, data: changed.data }]),
      ).toThrow(CalldataTargetError);
    },
  );

  test("accepts the SDK's analytics metadata after the call", () => {
    const intent = {
      ...request,
      amount: { unit: "all" },
      guard: { type: "min_assets", value: "1" },
    } as const;
    const call = sdkCall(
      midnightAdapterSell({
        ...params,
        target: { type: "units", units: maxUint256, minSellerAssets: 1n },
        takeableOffers: [],
        metadata: { origin: "a1b2c3d4" },
      }),
    );
    expect(verifyCalldata(intent, [call])).toMatchObject([{ call }]);
  });

  test.prop(
    {
      unit: fc.constantFrom("assets" as const, "units" as const),
      assets: fc.bigInt({ min: 2n, max: maxUint128 / 2n }),
      extraUnits: fc.bigInt({ min: 1n, max: maxUint128 / 2n }),
      expiry: fc.bigInt({ min: 1n, max: deadline }),
      fillUnits: fc.bigInt({ min: 1n, max: fill.offer.maxUnits }),
    },
    { numRuns: 200 },
  )(
    "verifies the SDK call and rejects an altered target or a weaker bound",
    ({ unit, assets, extraUnits, expiry, fillUnits }) => {
      const units = assets + extraUnits;
      const target =
        unit === "assets"
          ? { type: unit, assets, maxUnits: units }
          : { type: unit, units, minSellerAssets: assets };
      const intent: MidnightAdapterSellIntent = {
        ...request,
        expires_at: Number(expiry),
        ...(unit === "assets"
          ? {
              amount: { unit, value: assets.toString() },
              guard: { type: "max_units", value: units.toString() },
            }
          : {
              amount: { unit, value: units.toString() },
              guard: { type: "min_assets", value: assets.toString() },
            }),
      };
      const call = sdkCall(
        midnightAdapterSell({
          ...params,
          target,
          deadline: expiry,
          takeableOffers: [{ ...fill, units: fillUnits }],
        }),
      );
      expect(verifyCalldata(intent, [call])).toMatchObject([{ call }]);

      const abi = midnightAdapterBundlesV1Abi;
      const decoded = decodeFunctionData({ abi, data: call.data });
      if (
        decoded.functionName !==
          "midnightAdapterBundlesV1SellWithAssetsTarget" &&
        decoded.functionName !== "midnightAdapterBundlesV1SellWithUnitsTarget"
      ) {
        throw new Error("Expected a Midnight adapter sell");
      }
      const [sellAdapter, sellMarket, amount, bound, fills, sellDeadline] =
        decoded.args;
      const changedCall = (newAmount: bigint, newBound: bigint) => ({
        ...call,
        data: encodeFunctionData({
          abi,
          functionName: decoded.functionName,
          args: [
            sellAdapter,
            sellMarket,
            newAmount,
            newBound,
            fills,
            sellDeadline,
          ],
        }),
      });
      expect(() =>
        verifyCalldata(intent, [changedCall(amount + 1n, bound)]),
      ).toThrow(CalldataAmountError);
      const weakerBound = unit === "assets" ? bound + 1n : bound - 1n;
      expect(() =>
        verifyCalldata(intent, [changedCall(amount, weakerBound)]),
      ).toThrow(CalldataAmountError);
    },
  );
});

describe("verifyCalldata for midnightAdapterBuy", () => {
  const sellFill = takeable(false);
  const otherAdapter = "0x5000000000000000000000000000000000000005";
  const fundingMarket = { ...market, maturity: market.maturity + 1n };
  const blueMarket = new MarketParams({
    loanToken: market.loanToken,
    collateralToken: collateral,
    oracle: maker,
    irm: otherAdapter,
    lltv: 0n,
  });
  const fundingMarketId = MarketUtils.toId(fundingMarket);
  const fundings: readonly (readonly [
    MidnightAdapterBuyFunding,
    MidnightAdapterBuyIntent["funding"],
  ])[] = [
    [{ type: "idle" }, { type: "idle" }],
    [
      { type: "midnightMarket", market: fundingMarket },
      { type: "midnight_market", market_id: fundingMarketId },
    ],
    [
      {
        type: "morphoMarketV1Adapter",
        adapter: otherAdapter,
        marketParams: blueMarket,
      },
      {
        type: "morpho_market_v1_adapter",
        adapter: otherAdapter,
        market_id: blueMarket.id,
      },
    ],
    [
      { type: "morphoVaultV1Adapter", adapter: otherAdapter },
      { type: "morpho_vault_v1_adapter", adapter: otherAdapter },
    ],
    [
      { type: "midnightAdapter", adapter: otherAdapter, market: fundingMarket },
      {
        type: "midnight_adapter",
        adapter: otherAdapter,
        market_id: fundingMarketId,
      },
    ],
  ];
  const buyRequest = {
    ...request,
    action: "vault_v2.midnight_adapter_buy",
    group: sellFill.offer.group,
  } as const;
  const buyParams = {
    ...params,
    takeableOffers: [sellFill],
    maxContinuousFee: 7n,
  } as const;

  test.prop(
    {
      unit: fc.constantFrom("assets" as const, "units" as const),
      assets: fc.bigInt({ min: 2n, max: maxUint128 / 2n }),
      extraUnits: fc.bigInt({ min: 1n, max: maxUint128 / 2n }),
      fee: fc.bigInt({ min: 0n, max: maxUint256 - 1n }),
      fillUnits: fc.bigInt({ min: 1n, max: sellFill.offer.maxUnits }),
      fundingIndex: fc.nat({ max: fundings.length - 1 }),
    },
    { numRuns: 200 },
  )(
    "verifies the SDK call and rejects a weaker bound or another funding source",
    ({ unit, assets, extraUnits, fee, fillUnits, fundingIndex }) => {
      const funding = fundings[fundingIndex]!;
      const units = assets + extraUnits;
      const target =
        unit === "assets"
          ? { type: unit, assets, minUnits: units }
          : { type: unit, units, maxBuyerAssets: assets };
      const intent: MidnightAdapterBuyIntent = {
        ...buyRequest,
        funding: funding[1],
        max_continuous_fee: fee.toString(),
        ...(unit === "assets"
          ? {
              amount: { unit, value: assets.toString() },
              guard: { type: "min_units", value: units.toString() },
            }
          : {
              amount: { unit, value: units.toString() },
              guard: { type: "max_assets", value: assets.toString() },
            }),
      };
      const call = sdkCall(
        midnightAdapterBuy({
          ...buyParams,
          funding: funding[0],
          target,
          maxContinuousFee: fee,
          takeableOffers: [{ ...sellFill, units: fillUnits }],
        }),
      );
      expect(verifyCalldata(intent, [call])).toMatchObject([{ call }]);

      const abi = midnightAdapterBundlesV1Abi;
      const decoded = decodeFunctionData({ abi, data: call.data });
      if (
        decoded.functionName !==
          "midnightAdapterBundlesV1BuyWithAssetsTarget" &&
        decoded.functionName !== "midnightAdapterBundlesV1BuyWithUnitsTarget"
      ) {
        throw new Error("Expected a Midnight adapter buy");
      }
      const [buyAdapter, buyMarket, amount, bound, fills, data, , buyDeadline] =
        decoded.args;
      const changedCall = (newBound: bigint, newData: Hex) => ({
        ...call,
        data: encodeFunctionData({
          abi,
          functionName: decoded.functionName,
          args: [
            buyAdapter,
            buyMarket,
            amount,
            newBound,
            fills,
            newData,
            fee,
            buyDeadline,
          ],
        }),
      });
      const weakerBound = unit === "assets" ? bound - 1n : bound + 1n;
      expect(() =>
        verifyCalldata(intent, [changedCall(weakerBound, data)]),
      ).toThrow(CalldataAmountError);
      const otherFunding = encodeAbiParameters(
        [{ type: "address" }, { type: "bytes" }],
        funding[0].type === "idle" ? [otherAdapter, "0x"] : [zeroAddress, "0x"],
      );
      expect(() =>
        verifyCalldata(intent, [changedCall(bound, otherFunding)]),
      ).toThrow(CalldataTargetError);
    },
  );

  test.each(fundings)(
    "verifies a buy funded by %o and rejects another funding source",
    (funding, requested) => {
      const intent: MidnightAdapterBuyIntent = {
        ...buyRequest,
        funding: requested,
        amount: { unit: "units", value: "12" },
        guard: { type: "max_assets", value: "10" },
      };
      const call = sdkCall(
        midnightAdapterBuy({
          ...buyParams,
          funding,
          target: { type: "units", units: 12n, maxBuyerAssets: 10n },
          metadata: { origin: "a1b2c3d4" },
        }),
      );
      expect(verifyCalldata(intent, [call])).toMatchObject([
        { call, functionName: "midnightAdapterBundlesV1BuyWithUnitsTarget" },
      ]);
      const other = midnightAdapterBuy({
        ...buyParams,
        funding:
          funding.type === "idle"
            ? { type: "morphoVaultV1Adapter", adapter: otherAdapter }
            : { type: "idle" },
        target: { type: "units", units: 12n, maxBuyerAssets: 10n },
      });
      expect(() =>
        verifyCalldata(intent, [{ ...call, data: other.data }]),
      ).toThrow(CalldataTargetError);
    },
  );
});
