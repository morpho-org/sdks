import { fc, test } from '@fast-check/vitest';
import { MarketUtils, TickLib } from '@morpho-org/midnight-sdk';
import {
  type MidnightAdapterBuyFunding,
  midnightAdapterBuy,
  midnightAdapterSell,
} from '@morpho-org/morpho-sdk';
import { midnightAdapterBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { MarketParams } from '@morpho-org/morpho-sdk/blue/entities';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  maxUint128,
  maxUint256,
  zeroAddress,
} from 'viem';
import { describe, expect } from 'vitest';

import type { MidnightAdapterBuyIntent, MidnightAdapterSellIntent } from './types.js';

import { CalldataAmountError, CalldataTargetError, verifyCalldata } from './index.js';
import {
  account,
  chainId,
  collateral,
  deadline,
  maker,
  market,
  takeable,
} from './test/midnightSdk.js';
import { sdkCall } from './test/sdkCall.js';

const WAD = 10n ** 18n;
const price = 980_000_000_000_000_000n;
const adapter = '0x3000000000000000000000000000000000000003';
const vault = '0x4000000000000000000000000000000000000004';
const fill = takeable(true);
const params = { parentVault: vault, chainId, vault, adapter, market, deadline } as const;
const request = {
  action: 'vault_v2.midnight_adapter_sell',
  chain_id: chainId,
  account,
  vault,
  asset: market.loanToken,
  adapter,
  market_id: MarketUtils.toId(market) as Hex,
  group: fill.offer.group,
  maker,
  max_fee_bps: 0,
  guard: { type: 'min_price', value: price.toString() },
} as const;

describe('verifyCalldata for midnightAdapterSell', () => {
  test.each([
    {
      target: { type: 'assets', assets: 10n, maxUnfilledAssets: 2n, minSellerPrice: price },
      order: { amount: { unit: 'assets', value: '10' }, max_unfilled: '2' },
      takeableOffers: [fill],
      functionName: 'midnightAdapterBundlesV1SellWithAssetsTarget',
    },
    {
      target: { type: 'units', units: 12n, maxUnfilledUnits: 0n, minSellerPrice: price },
      order: { amount: { unit: 'units', value: '12' } },
      takeableOffers: [fill],
      functionName: 'midnightAdapterBundlesV1SellWithUnitsTarget',
    },
    {
      target: { type: 'units', units: maxUint256, maxUnfilledUnits: 1n, minSellerPrice: price },
      order: { amount: { unit: 'all' }, max_unfilled: '1' },
      takeableOffers: [],
      functionName: 'midnightAdapterBundlesV1SellWithUnitsTarget',
    },
  ] as const)(
    'verifies a $order.amount.unit sell and rejects a substituted adapter',
    ({ target, order, takeableOffers, functionName }) => {
      const intent = { ...request, ...order };
      const sell = { ...params, target, takeableOffers };
      const call = sdkCall(midnightAdapterSell(sell));
      expect(verifyCalldata(intent, [call])).toMatchObject([{ call, functionName }]);

      const changed = midnightAdapterSell({
        ...sell,
        adapter: market.loanToken,
      });
      expect(() => verifyCalldata(intent, [{ ...call, data: changed.data }])).toThrow(
        CalldataTargetError,
      );
    },
  );

  test("accepts the SDK's analytics metadata after the call", () => {
    const intent = {
      ...request,
      amount: { unit: 'all' },
    } as const;
    const call = sdkCall(
      midnightAdapterSell({
        ...params,
        target: { type: 'units', units: maxUint256, maxUnfilledUnits: 0n, minSellerPrice: price },
        takeableOffers: [],
        metadata: { origin: 'a1b2c3d4' },
      }),
    );
    expect(verifyCalldata(intent, [call])).toMatchObject([{ call }]);
  });

  test.prop(
    {
      unit: fc.constantFrom('assets' as const, 'units' as const),
      assets: fc.bigInt({ min: 2n, max: maxUint128 / 2n }),
      shortfall: fc.bigInt({ min: 0n, max: maxUint128 }),
      limit: fc.bigInt({
        min: price,
        max: TickLib.tickToPrice(fill.offer.tick) - 5_000_000_000_000_000n,
      }),
      expiry: fc.bigInt({ min: 1n, max: deadline }),
      fillUnits: fc.bigInt({ min: 1n, max: fill.offer.maxUnits }),
    },
    { numRuns: 200 },
  )(
    'verifies the SDK call and rejects an altered target or a weaker bound',
    ({ unit, assets: amount, shortfall, limit, expiry, fillUnits }) => {
      const maxUnfilled = shortfall % amount;
      const target =
        unit === 'assets'
          ? { type: unit, assets: amount, maxUnfilledAssets: maxUnfilled, minSellerPrice: limit }
          : { type: unit, units: amount, maxUnfilledUnits: maxUnfilled, minSellerPrice: limit };
      const intent: MidnightAdapterSellIntent = {
        ...request,
        expires_at: Number(expiry),
        amount: { unit, value: amount.toString() },
        guard: { type: 'min_price', value: limit.toString() },
        max_unfilled: maxUnfilled.toString(),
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
        decoded.functionName !== 'midnightAdapterBundlesV1SellWithAssetsTarget' &&
        decoded.functionName !== 'midnightAdapterBundlesV1SellWithUnitsTarget'
      ) {
        throw new Error('Expected a Midnight adapter sell');
      }
      const [sellAdapter, sellMarket, , , , fills, sellDeadline] = decoded.args;
      const changedCall = (newAmount: bigint, newUnfilled: bigint, newPrice: bigint) => ({
        ...call,
        data: encodeFunctionData({
          abi,
          functionName: decoded.functionName,
          args: [sellAdapter, sellMarket, newAmount, newUnfilled, newPrice, fills, sellDeadline],
        }),
      });
      for (const changed of [
        changedCall(amount + 1n, maxUnfilled, limit),
        changedCall(amount, maxUnfilled + 1n, limit),
        changedCall(amount, maxUnfilled, limit - 1n),
      ]) {
        expect(() => verifyCalldata(intent, [changed])).toThrow(CalldataAmountError);
      }
    },
  );
});

describe('verifyCalldata for midnightAdapterBuy', () => {
  const sellFill = takeable(false);
  const otherAdapter = '0x5000000000000000000000000000000000000005';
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
    MidnightAdapterBuyIntent['funding'],
  ])[] = [
    [{ type: 'idle' }, { type: 'idle' }],
    [
      { type: 'midnightMarket', market: fundingMarket },
      { type: 'midnight_market', market_id: fundingMarketId },
    ],
    [
      {
        type: 'morphoMarketV1Adapter',
        adapter: otherAdapter,
        marketParams: blueMarket,
      },
      {
        type: 'morpho_market_v1_adapter',
        adapter: otherAdapter,
        market_id: blueMarket.id,
      },
    ],
    [
      { type: 'morphoVaultV1Adapter', adapter: otherAdapter },
      { type: 'morpho_vault_v1_adapter', adapter: otherAdapter },
    ],
    [
      { type: 'midnightAdapter', adapter: otherAdapter, market: fundingMarket },
      {
        type: 'midnight_adapter',
        adapter: otherAdapter,
        market_id: fundingMarketId,
      },
    ],
  ];
  const buyRequest = {
    ...request,
    action: 'vault_v2.midnight_adapter_buy',
    group: sellFill.offer.group,
    guard: { type: 'max_price', value: WAD.toString() },
  } as const;
  const buyParams = {
    ...params,
    takeableOffers: [sellFill],
    continuousFee: 7n,
    maxContinuousFee: 7n,
  } as const;

  test.prop(
    {
      unit: fc.constantFrom('assets' as const, 'units' as const),
      assets: fc.bigInt({ min: 2n, max: maxUint128 / 2n }),
      shortfall: fc.bigInt({ min: 0n, max: maxUint128 }),
      limit: fc.bigInt({ min: price, max: WAD - 1n }),
      fee: fc.bigInt({ min: 0n, max: maxUint256 - 1n }),
      fillUnits: fc.bigInt({ min: 1n, max: sellFill.offer.maxUnits }),
      fundingIndex: fc.nat({ max: fundings.length - 1 }),
    },
    { numRuns: 200 },
  )(
    'verifies the SDK call and rejects a weaker bound or another funding source',
    ({ unit, assets: amount, shortfall, limit, fee, fillUnits, fundingIndex }) => {
      const funding = fundings[fundingIndex]!;
      const maxUnfilled = shortfall % amount;
      const target =
        unit === 'assets'
          ? { type: unit, assets: amount, maxUnfilledAssets: maxUnfilled, maxBuyerPrice: limit }
          : { type: unit, units: amount, maxUnfilledUnits: maxUnfilled, maxBuyerPrice: limit };
      const intent: MidnightAdapterBuyIntent = {
        ...buyRequest,
        funding: funding[1],
        max_continuous_fee: fee.toString(),
        amount: { unit, value: amount.toString() },
        guard: { type: 'max_price', value: limit.toString() },
        max_unfilled: maxUnfilled.toString(),
      };
      const call = sdkCall(
        midnightAdapterBuy({
          ...buyParams,
          funding: funding[0],
          target,
          continuousFee: fee,
          maxContinuousFee: fee,
          takeableOffers: [{ ...sellFill, units: fillUnits }],
        }),
      );
      expect(verifyCalldata(intent, [call])).toMatchObject([{ call }]);

      const abi = midnightAdapterBundlesV1Abi;
      const decoded = decodeFunctionData({ abi, data: call.data });
      if (
        decoded.functionName !== 'midnightAdapterBundlesV1BuyWithAssetsTarget' &&
        decoded.functionName !== 'midnightAdapterBundlesV1BuyWithUnitsTarget'
      ) {
        throw new Error('Expected a Midnight adapter buy');
      }
      const [buyAdapter, buyMarket, , , , fills, callbacks, , buyDeadline] = decoded.args;
      const changedCall = (newUnfilled: bigint, newPrice: bigint, data: readonly Hex[]) => ({
        ...call,
        data: encodeFunctionData({
          abi,
          functionName: decoded.functionName,
          args: [
            buyAdapter,
            buyMarket,
            amount,
            newUnfilled,
            newPrice,
            fills,
            data,
            fee,
            buyDeadline,
          ],
        }),
      });
      for (const changed of [
        changedCall(maxUnfilled + 1n, limit, callbacks),
        changedCall(maxUnfilled, limit + 1n, callbacks),
      ]) {
        expect(() => verifyCalldata(intent, [changed])).toThrow(CalldataAmountError);
      }
      const otherFunding = encodeAbiParameters(
        [{ type: 'address' }, { type: 'bytes' }, { type: 'address' }],
        funding[0].type === 'idle'
          ? [otherAdapter, '0x', zeroAddress]
          : [zeroAddress, '0x', zeroAddress],
      );
      expect(() =>
        verifyCalldata(intent, [changedCall(maxUnfilled, limit, [otherFunding])]),
      ).toThrow(CalldataTargetError);
    },
  );

  test.each(fundings)(
    'verifies a buy funded by %o and rejects another funding source',
    (funding, requested) => {
      const intent: MidnightAdapterBuyIntent = {
        ...buyRequest,
        funding: requested,
        max_continuous_fee: '7',
        amount: { unit: 'units', value: '12' },
      };
      const call = sdkCall(
        midnightAdapterBuy({
          ...buyParams,
          funding,
          target: { type: 'units', units: 12n, maxUnfilledUnits: 0n, maxBuyerPrice: WAD },
          metadata: { origin: 'a1b2c3d4' },
        }),
      );
      expect(verifyCalldata(intent, [call])).toMatchObject([
        { call, functionName: 'midnightAdapterBundlesV1BuyWithUnitsTarget' },
      ]);
      const other = midnightAdapterBuy({
        ...buyParams,
        funding:
          funding.type === 'idle'
            ? { type: 'morphoVaultV1Adapter', adapter: otherAdapter }
            : { type: 'idle' },
        target: { type: 'units', units: 12n, maxUnfilledUnits: 0n, maxBuyerPrice: WAD },
      });
      expect(() => verifyCalldata(intent, [{ ...call, data: other.data }])).toThrow(
        CalldataTargetError,
      );
    },
  );
});
