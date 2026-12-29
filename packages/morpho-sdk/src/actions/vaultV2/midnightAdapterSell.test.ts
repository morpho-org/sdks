import { fc, test } from '@fast-check/vitest';
import { MathLib } from '@morpho-org/blue-sdk';
import { MAX_OFFER_CAP, MarketUtils, TickLib } from '@morpho-org/midnight-sdk';
import {
  ChainId,
  getChainAddress,
  UnknownAddressError,
  UnsupportedChainIdError,
} from '@morpho-org/morpho-ts';
import { type Address, decodeFunctionData, maxUint128, maxUint256, zeroAddress } from 'viem';
import { describe, expect } from 'vitest';

import {
  midnightAddresses,
  midnightApiTake,
  midnightChainId,
  midnightMarket,
  midnightMarketId,
  midnightOtherMarket,
} from '../../../test/fixtures/midnight.js';
import { midnightAdapterBundlesV1Abi } from '../../abis.js';
import { MIDNIGHT_MAX_SETTLEMENT_FEE } from '../../helpers/validateMidnightTakeBound.js';
import {
  ChainIdMismatchError,
  InputExceedsMaxError,
  InvalidBigIntInputError,
  MidnightCalldataEncodingError,
  MidnightMarketAddressMismatchError,
  MidnightOfferSideMismatchError,
  MidnightTakeableOfferMarketMismatchError,
  NegativeInputError,
  NonPositiveInputError,
  UnboundedMidnightTakeInputError,
} from '../../types/index.js';
import {
  MidnightAdapterInvalidVariantError,
  MidnightAdapterOfferBelowMinPriceError,
  MidnightAdapterPriceLimitTooLooseError,
  MidnightAdapterZeroAddressError,
} from '../../types/index.js';
import { type MidnightAdapterSellParams, midnightAdapterSell } from './midnightAdapterSell.js';

const bundle = getChainAddress(midnightChainId, 'bundles.midnightAdapterBundlesV1');
const adapter: Address = '0x000000000000000000000000000000000000ada0';
const vault: Address = '0x000000000000000000000000000000000000000A';

/** Average price limit within 10% of the fixture offer's. */
const price = 980_000_000_000_000_000n;

const params = {
  parentVault: vault,
  chainId: midnightChainId,
  vault,
  adapter,
  market: midnightMarket,
  target: { type: 'units', units: 1_000n, maxUnfilledUnits: 50n, minSellerPrice: price },
  takeableOffers: [midnightApiTake({ buy: true })],
  deadline: 600n,
} as const satisfies MidnightAdapterSellParams;

const assetsTarget = {
  type: 'assets',
  assets: 1_000n,
  maxUnfilledAssets: 40n,
  minSellerPrice: price,
} as const;

const decode = (data: `0x${string}`) =>
  decodeFunctionData({ abi: midnightAdapterBundlesV1Abi, data });

describe('midnightAdapterSell', () => {
  test('error: rejects an adapter belonging to a different vault', () => {
    expect(() => midnightAdapterSell({ ...params, parentVault: adapter })).toThrow(
      expect.objectContaining({ name: 'MidnightAdapterVaultMismatchError' }),
    );
  });

  test('[INV-17] reserves the maximum settlement fee even at the exact offer boundary', () => {
    const net =
      TickLib.tickToPrice(params.takeableOffers[0].offer.tick) - MIDNIGHT_MAX_SETTLEMENT_FEE;
    const build = (minSellerPrice: bigint) =>
      midnightAdapterSell({ ...params, target: { ...params.target, minSellerPrice } });
    expect(() => build(net)).not.toThrow();
    expect(() => build(net + 1n)).toThrow(MidnightAdapterOfferBelowMinPriceError);
  });

  test('default: a units target encodes SellWithUnitsTarget to the registered bundle', () => {
    const tx = midnightAdapterSell(params);
    const market = MarketUtils.toStruct(midnightMarket);

    expect(tx.to).toBe(bundle);
    expect(tx.value).toBe(0n);
    expect(decode(tx.data)).toStrictEqual({
      functionName: 'midnightAdapterBundlesV1SellWithUnitsTarget',
      args: [
        adapter,
        market,
        1_000n,
        50n,
        price,
        params.takeableOffers.map(({ units, offer, ratifierData }) => ({
          units,
          offer: { ...offer, market },
          ratifierData,
        })),
        600n,
      ],
    });
    expect(tx.action).toStrictEqual({
      type: 'midnightAdapterSell',
      args: {
        vault,
        adapter,
        market: midnightMarketId,
        target: params.target,
        takeableOffers: 1,
        deadline: 600n,
      },
    });
    expect(Object.isFrozen(tx)).toBe(true);
    expect(Object.isFrozen(tx.action.args.target)).toBe(true);
  });

  test('behavior: an assets target encodes SellWithAssetsTarget', () => {
    const tx = midnightAdapterSell({
      ...params,
      target: { type: 'assets', assets: 1_000n, maxUnfilledAssets: 40n, minSellerPrice: price },
    });

    const { functionName, args } = decode(tx.data);
    expect(functionName).toBe('midnightAdapterBundlesV1SellWithAssetsTarget');
    expect(args.slice(2, 5)).toStrictEqual([1_000n, 40n, price]);
    expect(tx.action.args.target).toStrictEqual({
      type: 'assets',
      assets: 1_000n,
      maxUnfilledAssets: 40n,
      minSellerPrice: price,
    });
  });

  test("behavior: units maxUint256 with no offers sells all the adapter's credit", () => {
    const tx = midnightAdapterSell({
      ...params,
      target: {
        type: 'units',
        units: maxUint256,
        maxUnfilledUnits: 0n,
        minSellerPrice: MathLib.WAD,
      },
      takeableOffers: [],
    });

    const { args } = decode(tx.data);
    expect(args[2]).toBe(maxUint256);
    expect(args[5]).toStrictEqual([]);
    expect(tx.action.args.market).toBe(midnightMarketId);
    expect(tx.action.args.takeableOffers).toBe(0);
  });

  test('behavior: an assets target accepts no offers', () => {
    const tx = midnightAdapterSell({
      ...params,
      target: { type: 'assets', assets: 1n, maxUnfilledAssets: 0n, minSellerPrice: MathLib.WAD },
      takeableOffers: [],
    });

    expect(decode(tx.data).args[5]).toStrictEqual([]);
  });

  test('behavior: metadata is appended after the calldata', () => {
    const plain = midnightAdapterSell(params);
    const tx = midnightAdapterSell({
      ...params,
      metadata: { origin: 'a1b2c3d4' },
    });

    expect(tx.data.startsWith(plain.data)).toBe(true);
    expect(tx.data.length).toBeGreaterThan(plain.data.length);
    expect(decode(tx.data).args).toStrictEqual(decode(plain.data).args);
  });

  test('behavior: later mutation of caller inputs does not change the transaction', () => {
    const target = {
      type: 'units' as const,
      units: 5n,
      maxUnfilledUnits: 1n,
      minSellerPrice: price,
    };
    const takeableOffers = [midnightApiTake({ buy: true })];
    const tx = midnightAdapterSell({ ...params, target, takeableOffers });
    const data = tx.data;

    target.units = 7n;
    takeableOffers.pop();

    expect(tx.data).toBe(data);
    expect(tx.action.args.target).toStrictEqual({
      type: 'units',
      units: 5n,
      maxUnfilledUnits: 1n,
      minSellerPrice: price,
    });
  });

  test('error: UnknownAddressError when the chain has no registered bundle', () => {
    expect(() => midnightAdapterSell({ ...params, chainId: ChainId.XLayerMainnet })).toThrow(
      UnknownAddressError,
    );
  });

  test('error: UnsupportedChainIdError when the chain is not in the registry', () => {
    expect(() => midnightAdapterSell({ ...params, chainId: 999_999_999 })).toThrow(
      UnsupportedChainIdError,
    );
  });

  test('error: ChainIdMismatchError when the market targets another chain', () => {
    expect(() =>
      midnightAdapterSell({
        ...params,
        market: { ...MarketUtils.toStruct(midnightMarket), chainId: 1n },
      }),
    ).toThrow(ChainIdMismatchError);
  });

  test('error: MidnightMarketAddressMismatchError when the market targets another Midnight', () => {
    expect(() =>
      midnightAdapterSell({
        ...params,
        market: {
          ...MarketUtils.toStruct(midnightMarket),
          midnight: midnightAddresses.maker,
        },
      }),
    ).toThrow(MidnightMarketAddressMismatchError);
  });

  test('error: MidnightAdapterZeroAddressError when the adapter is the zero address', () => {
    expect(() => midnightAdapterSell({ ...params, adapter: zeroAddress })).toThrow(
      MidnightAdapterZeroAddressError,
    );
    expect(new MidnightAdapterZeroAddressError().field).toBe('adapter');
  });

  test('error: MidnightAdapterZeroAddressError when the vault is the zero address', () => {
    expect(() => midnightAdapterSell({ ...params, vault: zeroAddress })).toThrow(
      expect.objectContaining({
        constructor: MidnightAdapterZeroAddressError,
        field: 'vault',
      }),
    );
  });

  test('error: MidnightCalldataEncodingError when the vault is malformed', () => {
    expect(() => midnightAdapterSell({ ...params, vault: '0x1234' as Address })).toThrow(
      MidnightCalldataEncodingError,
    );
  });

  test('error: MidnightCalldataEncodingError when the adapter is malformed', () => {
    expect(() => midnightAdapterSell({ ...params, adapter: '0x1234' as Address })).toThrow(
      MidnightCalldataEncodingError,
    );
  });

  test('error: MidnightOfferSideMismatchError when an offer is borrow-side', () => {
    expect(() =>
      midnightAdapterSell({
        ...params,
        takeableOffers: [midnightApiTake({ buy: false })],
      }),
    ).toThrow(MidnightOfferSideMismatchError);
  });

  test('error: MidnightTakeableOfferMarketMismatchError when an offer is on another market', () => {
    expect(() =>
      midnightAdapterSell({
        ...params,
        takeableOffers: [midnightApiTake({ buy: true, market: midnightOtherMarket })],
      }),
    ).toThrow(MidnightTakeableOfferMarketMismatchError);
  });

  test('error: NegativeInputError when an offer cap is negative', () => {
    const take = midnightApiTake({ buy: true });
    expect(() =>
      midnightAdapterSell({
        ...params,
        takeableOffers: [{ ...take, offer: { ...take.offer, maxUnits: -1n } }],
      }),
    ).toThrow(NegativeInputError);
  });

  test.each([
    { type: 'assets', assets: 0n, maxUnfilledAssets: 0n, minSellerPrice: price },
    { type: 'assets', assets: 1n, maxUnfilledAssets: 0n, minSellerPrice: 0n },
    { type: 'units', units: 0n, maxUnfilledUnits: 0n, minSellerPrice: price },
    { type: 'units', units: 1n, maxUnfilledUnits: 0n, minSellerPrice: 0n },
    { type: 'units', units: maxUint256, maxUnfilledUnits: 0n, minSellerPrice: 0n },
  ] as const)('error: NonPositiveInputError for target %o', (target) => {
    expect(() => midnightAdapterSell({ ...params, target })).toThrow(NonPositiveInputError);
  });

  test.each([null, undefined, 'units'])(
    'error: MidnightAdapterInvalidVariantError when target is %s',
    (target) => {
      expect(() =>
        midnightAdapterSell({
          ...params,
          target: target as unknown as MidnightAdapterSellParams['target'],
        }),
      ).toThrow(
        expect.objectContaining({
          constructor: MidnightAdapterInvalidVariantError,
          field: 'target.type',
          value: undefined,
        }),
      );
    },
  );

  test('error: MidnightAdapterInvalidVariantError when target.type is unknown', () => {
    const target = { type: 'shares', units: 1n, maxUnfilledUnits: 0n, minSellerPrice: price };

    expect(() =>
      midnightAdapterSell({
        ...params,
        target: target as unknown as MidnightAdapterSellParams['target'],
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: MidnightAdapterInvalidVariantError,
        field: 'target.type',
        value: 'shares',
      }),
    );
  });

  test.each([
    {
      field: 'target.assets',
      patch: { target: { ...assetsTarget, assets: 1 } },
    },
    {
      field: 'target.maxUnfilledAssets',
      patch: { target: { ...assetsTarget, maxUnfilledAssets: undefined } },
    },
    {
      field: 'target.units',
      patch: { target: { ...params.target, units: 1 } },
    },
    {
      field: 'target.maxUnfilledUnits',
      patch: { target: { ...params.target, maxUnfilledUnits: '1' } },
    },
    {
      field: 'target.minSellerPrice',
      patch: { target: { ...params.target, minSellerPrice: 1 } },
    },
    { field: 'deadline', patch: { deadline: 600 } },
    {
      field: 'takeableOffers[0].units',
      patch: {
        takeableOffers: [{ ...midnightApiTake({ buy: true }), units: 1 }],
      },
    },
  ])('error: InvalidBigIntInputError when $field is not a bigint', ({ field, patch }) => {
    expect(() =>
      midnightAdapterSell({
        ...params,
        ...(patch as unknown as Partial<MidnightAdapterSellParams>),
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: InvalidBigIntInputError,
        field,
      }),
    );
  });

  test('error: NonPositiveInputError when a fill takes zero units', () => {
    expect(() =>
      midnightAdapterSell({
        ...params,
        takeableOffers: [
          midnightApiTake({ buy: true }),
          { ...midnightApiTake({ buy: true }), units: 0n },
        ],
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: NonPositiveInputError,
        field: 'takeableOffers[1].units',
      }),
    );
  });

  test.each([
    { name: 'units', target: { ...params.target, minSellerPrice: 1n } },
    { name: 'assets', target: { ...assetsTarget, minSellerPrice: 1n } },
    {
      name: 'all credit',
      target: { ...params.target, units: maxUint256, minSellerPrice: 1n },
    },
  ])(
    '[INV-17] error: MidnightAdapterPriceLimitTooLooseError when minSellerPrice gives no protection for $name, and its limit is accepted',
    ({ target }) => {
      const build = (minSellerPrice: bigint) =>
        midnightAdapterSell({ ...params, target: { ...target, minSellerPrice } });
      const error = (() => {
        try {
          build(1n);
        } catch (cause) {
          return cause;
        }
      })();

      expect(error).toBeInstanceOf(MidnightAdapterPriceLimitTooLooseError);
      expect(error).toMatchObject({ field: 'target.minSellerPrice', value: 1n });
      const { limit } = error as MidnightAdapterPriceLimitTooLooseError;
      expect(limit).toBeGreaterThan(MathLib.WAD / 2n);
      expect(() => build(limit)).not.toThrow();
    },
  );

  test('[INV-17] behavior: an order larger than its offers is compared with the average price of all of them', () => {
    const best = midnightApiTake({ buy: true });
    const worst = midnightApiTake({
      buy: true,
      tick: TickLib.priceToTick(850_000_000_000_000_000n, 4n),
    });
    const takeableOffers = [
      { ...best, units: 1_000_000n },
      { ...worst, units: 1_000_000n },
    ];
    const target = { type: 'units', units: maxUint256, maxUnfilledUnits: 0n } as const;
    const bestPrice = TickLib.tickToPrice(best.offer.tick);
    const average = (bestPrice + TickLib.tickToPrice(worst.offer.tick)) / 2n;
    const minSellerPrice = (average * 91n) / 100n;
    // Refused if the order were compared with its best offer alone.
    expect(minSellerPrice).toBeLessThan((bestPrice * 89n) / 100n);

    expect(() =>
      midnightAdapterSell({
        ...params,
        target: { ...target, minSellerPrice },
        takeableOffers,
      }),
    ).not.toThrow();
    expect(() =>
      midnightAdapterSell({
        ...params,
        target: { ...target, minSellerPrice: (average * 85n) / 100n },
        takeableOffers,
      }),
    ).toThrow(MidnightAdapterPriceLimitTooLooseError);
  });

  test('[INV-17] behavior: an assets target is compared with the offers it needs, not with those a looser price would reach', () => {
    const best = midnightApiTake({ buy: true });
    const takeableOffers = [
      { ...best, units: 1_000_000n },
      {
        ...midnightApiTake({
          buy: true,
          tick: TickLib.priceToTick(920_000_000_000_000_000n, 4n),
        }),
        units: 1_000_000n,
      },
    ];
    const bestPrice = TickLib.tickToPrice(best.offer.tick);
    const build = (minSellerPrice: bigint) =>
      midnightAdapterSell({
        ...params,
        target: { type: 'assets', assets: 900_000n, maxUnfilledAssets: 0n, minSellerPrice },
        takeableOffers,
      });

    expect(() => build((bestPrice * 91n) / 100n)).not.toThrow();
    expect(() => build((bestPrice * 85n) / 100n)).toThrow(MidnightAdapterPriceLimitTooLooseError);
  });

  test.each([
    { name: 'units', target: params.target },
    { name: 'assets', target: assetsTarget },
    { name: 'all credit', target: { ...params.target, units: maxUint256 } },
  ])(
    '[INV-17] error: MidnightAdapterOfferBelowMinPriceError for one offer priced under minSellerPrice ($name)',
    ({ target }) => {
      const best = midnightApiTake({ buy: true });
      const cheap = midnightApiTake({ buy: true, tick: 3_400n });

      expect(() =>
        midnightAdapterSell({ ...params, target, takeableOffers: [best, cheap] }),
      ).toThrow(
        expect.objectContaining({
          constructor: MidnightAdapterOfferBelowMinPriceError,
          name: 'MidnightAdapterOfferBelowMinPriceError',
          index: 1,
          price: TickLib.tickToPrice(3_400n) - MIDNIGHT_MAX_SETTLEMENT_FEE,
          minSellerPrice: price,
        }),
      );
    },
  );

  test('behavior: an empty offer list still builds an at-par sell', () => {
    expect(midnightAdapterSell({ ...params, takeableOffers: [] }).action.args.takeableOffers).toBe(
      0,
    );
  });

  test('error: NonPositiveInputError when the deadline is zero', () => {
    expect(() => midnightAdapterSell({ ...params, deadline: 0n })).toThrow(NonPositiveInputError);
  });

  test.each([
    { field: 'target.assets', target: { ...assetsTarget, assets: maxUint128 + 1n } },
    { field: 'target.assets', target: { ...assetsTarget, assets: maxUint256 } },
    { field: 'target.maxUnfilledAssets', target: { ...assetsTarget, maxUnfilledAssets: 1_000n } },
    { field: 'target.units', target: { ...params.target, units: maxUint128 + 1n } },
    { field: 'target.maxUnfilledUnits', target: { ...params.target, maxUnfilledUnits: 1_000n } },
    {
      field: 'target.maxUnfilledUnits',
      target: { ...params.target, units: maxUint256, maxUnfilledUnits: maxUint128 + 1n },
    },
    {
      field: 'target.minSellerPrice',
      target: { ...params.target, minSellerPrice: MathLib.WAD + 1n },
    },
  ])('error: InputExceedsMaxError on $field for target $target', ({ field, target }) => {
    expect(() => midnightAdapterSell({ ...params, target })).toThrow(
      expect.objectContaining({ constructor: InputExceedsMaxError, field }),
    );
  });

  test('error: NegativeInputError when the accepted shortfall is negative', () => {
    expect(() =>
      midnightAdapterSell({ ...params, target: { ...params.target, maxUnfilledUnits: -1n } }),
    ).toThrow(NegativeInputError);
  });

  test('error: UnboundedMidnightTakeInputError when the deadline is maxUint256', () => {
    expect(() => midnightAdapterSell({ ...params, deadline: maxUint256 })).toThrow(
      expect.objectContaining({
        constructor: UnboundedMidnightTakeInputError,
        field: 'deadline',
      }),
    );
  });

  test.prop(
    {
      units: fc.oneof(fc.bigInt({ min: 1n, max: maxUint128 }), fc.constant(maxUint256)),
      assets: fc.bigInt({ min: 1n, max: maxUint128 }),
      shortfall: fc.bigInt({ min: 0n, max: maxUint128 }),
      // Within the take slippage tolerance at the fixture price.
      minSellerPrice: fc.bigInt({
        min: price,
        max:
          TickLib.tickToPrice(midnightApiTake({ buy: true }).offer.tick) -
          MIDNIGHT_MAX_SETTLEMENT_FEE,
      }),
      byAssets: fc.boolean(),
      offerUnits: fc.array(fc.bigInt({ min: 1n, max: MAX_OFFER_CAP }), {
        maxLength: 3,
      }),
      deadline: fc.bigInt({ min: 1n, max: maxUint256 - 1n }),
    },
    { numRuns: 200 },
  )(
    'behavior: build-and-decode round-trips every encoded field',
    ({ units, assets, shortfall, minSellerPrice, byAssets, offerUnits, deadline }) => {
      const target = byAssets
        ? ({
            type: 'assets',
            assets,
            maxUnfilledAssets: shortfall % assets,
            minSellerPrice,
          } as const)
        : ({
            type: 'units',
            units,
            maxUnfilledUnits: shortfall % units,
            minSellerPrice,
          } as const);
      const takeableOffers = offerUnits.map((fillUnits) => ({
        ...midnightApiTake({ buy: true }),
        units: fillUnits,
      }));
      const tx = midnightAdapterSell({
        ...params,
        target,
        takeableOffers,
        deadline,
      });
      const decoded = decode(tx.data);
      if (
        decoded.functionName !== 'midnightAdapterBundlesV1SellWithAssetsTarget' &&
        decoded.functionName !== 'midnightAdapterBundlesV1SellWithUnitsTarget'
      ) {
        throw new Error(`unexpected selector ${decoded.functionName}`);
      }
      const { functionName, args } = decoded;

      expect(functionName).toBe(
        byAssets
          ? 'midnightAdapterBundlesV1SellWithAssetsTarget'
          : 'midnightAdapterBundlesV1SellWithUnitsTarget',
      );
      expect(args[0]).toBe(adapter);
      expect(MarketUtils.toId(args[1])).toBe(midnightMarketId);
      expect(args.slice(2, 5)).toStrictEqual(
        target.type === 'assets'
          ? [target.assets, target.maxUnfilledAssets, minSellerPrice]
          : [target.units, target.maxUnfilledUnits, minSellerPrice],
      );
      expect(args[5].map((fill) => fill.units)).toStrictEqual(offerUnits);
      expect(args[6]).toBe(deadline);
      expect(tx.action.args).toStrictEqual({
        vault,
        adapter,
        market: midnightMarketId,
        target,
        takeableOffers: offerUnits.length,
        deadline,
      });
    },
  );
});
