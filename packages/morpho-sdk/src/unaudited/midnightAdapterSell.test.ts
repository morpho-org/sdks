import { fc, test } from '@fast-check/vitest';
import { MathLib } from '@morpho-org/blue-sdk';
import { MAX_OFFER_CAP, MarketUtils } from '@morpho-org/midnight-sdk';
import {
  ChainId,
  getChainAddresses,
  registerCustomAddresses,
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
} from '../../test/fixtures/midnight.js';
import {
  ChainIdMismatchError,
  InputExceedsMaxError,
  InvalidBigIntInputError,
  MidnightCalldataEncodingError,
  MidnightMarketAddressMismatchError,
  MidnightOfferSideMismatchError,
  MidnightTakeBoundTooLooseError,
  MidnightTakeableOfferMarketMismatchError,
  MidnightTakeTargetUnreachableError,
  NegativeInputError,
  NonPositiveInputError,
  UnboundedMidnightTakeInputError,
} from '../types/index.js';
import { midnightAdapterBundlesV1Abi } from './abis.js';
import { MidnightAdapterInvalidVariantError, MidnightAdapterZeroAddressError } from './errors.js';
import { type MidnightAdapterSellParams, midnightAdapterSell } from './midnightAdapterSell.js';

const bundle: Address = '0x0000000000000000000000000000000000090000';
const adapter: Address = '0x000000000000000000000000000000000000ada0';
const vault: Address = '0x000000000000000000000000000000000000000A';

registerCustomAddresses({
  addresses: {
    [midnightChainId]: {
      bundles: {
        ...getChainAddresses(midnightChainId).bundles!,
        midnightAdapterBundlesV1: bundle,
      },
    },
  },
});

const params = {
  chainId: midnightChainId,
  vault,
  adapter,
  market: midnightMarket,
  target: { type: 'units', units: 1_000n, minSellerAssets: 990n },
  takeableOffers: [midnightApiTake({ buy: true })],
  deadline: 600n,
} as const satisfies MidnightAdapterSellParams;

const decode = (data: `0x${string}`) =>
  decodeFunctionData({ abi: midnightAdapterBundlesV1Abi, data });

describe('midnightAdapterSell', () => {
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
        990n,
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
      target: { type: 'assets', assets: 1_000n, maxUnits: 1_100n },
    });

    const { functionName, args } = decode(tx.data);
    expect(functionName).toBe('midnightAdapterBundlesV1SellWithAssetsTarget');
    expect(args.slice(2, 4)).toStrictEqual([1_000n, 1_100n]);
    expect(tx.action.args.target).toStrictEqual({
      type: 'assets',
      assets: 1_000n,
      maxUnits: 1_100n,
    });
  });

  test("behavior: units maxUint256 with no offers sells all the adapter's credit", () => {
    const tx = midnightAdapterSell({
      ...params,
      target: { type: 'units', units: maxUint256, minSellerAssets: 1n },
      takeableOffers: [],
    });

    const { args } = decode(tx.data);
    expect(args[2]).toBe(maxUint256);
    expect(args[4]).toStrictEqual([]);
    expect(tx.action.args.market).toBe(midnightMarketId);
    expect(tx.action.args.takeableOffers).toBe(0);
  });

  test('behavior: an assets target accepts no offers', () => {
    const tx = midnightAdapterSell({
      ...params,
      target: { type: 'assets', assets: 1n, maxUnits: 1n },
      takeableOffers: [],
    });

    expect(decode(tx.data).args[4]).toStrictEqual([]);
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
    const target = { type: 'units' as const, units: 5n, minSellerAssets: 4n };
    const takeableOffers = [midnightApiTake({ buy: true })];
    const tx = midnightAdapterSell({ ...params, target, takeableOffers });
    const data = tx.data;

    target.units = 7n;
    takeableOffers.pop();

    expect(tx.data).toBe(data);
    expect(tx.action.args.target).toStrictEqual({
      type: 'units',
      units: 5n,
      minSellerAssets: 4n,
    });
  });

  test('error: UnknownAddressError when the chain has no registered bundle', () => {
    expect(() => midnightAdapterSell({ ...params, chainId: ChainId.EthMainnet })).toThrow(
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
    { type: 'assets', assets: 0n, maxUnits: 1n },
    { type: 'assets', assets: 1n, maxUnits: 0n },
    { type: 'units', units: 0n, minSellerAssets: 1n },
    { type: 'units', units: 1n, minSellerAssets: 0n },
    { type: 'units', units: maxUint256, minSellerAssets: 0n },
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
    const target = { type: 'shares', units: 1n, minSellerAssets: 1n };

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
      patch: { target: { type: 'assets', assets: 1, maxUnits: 1n } },
    },
    {
      field: 'target.maxUnits',
      patch: { target: { type: 'assets', assets: 1n, maxUnits: '1' } },
    },
    {
      field: 'target.units',
      patch: { target: { type: 'units', units: 1, minSellerAssets: 1n } },
    },
    {
      field: 'target.minSellerAssets',
      patch: { target: { type: 'units', units: 1n, minSellerAssets: 1 } },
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

  test('[INV-17] error: MidnightTakeBoundTooLooseError when minSellerAssets gives no protection', () => {
    expect(() =>
      midnightAdapterSell({
        ...params,
        target: { type: 'units', units: 100n, minSellerAssets: 1n },
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: MidnightTakeBoundTooLooseError,
        field: 'target.minSellerAssets',
      }),
    );
  });

  test('behavior: an empty offer list still builds an at-par sell', () => {
    expect(midnightAdapterSell({ ...params, takeableOffers: [] }).action.args.takeableOffers).toBe(
      0,
    );
  });

  test('error: NonPositiveInputError when the deadline is zero', () => {
    expect(() => midnightAdapterSell({ ...params, deadline: 0n })).toThrow(NonPositiveInputError);
  });

  test.each([
    { type: 'assets', assets: maxUint128 + 1n, maxUnits: maxUint128 },
    { type: 'assets', assets: 1n, maxUnits: maxUint128 + 1n },
    { type: 'units', units: maxUint128 + 1n, minSellerAssets: 1n },
    { type: 'units', units: maxUint256, minSellerAssets: maxUint128 + 1n },
  ] as const)('error: InputExceedsMaxError for target %o', (target) => {
    expect(() => midnightAdapterSell({ ...params, target })).toThrow(InputExceedsMaxError);
  });

  test('error: UnboundedMidnightTakeInputError when maxUnits or the deadline is maxUint256', () => {
    expect(() =>
      midnightAdapterSell({
        ...params,
        target: { type: 'assets', assets: 1n, maxUnits: maxUint256 },
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: UnboundedMidnightTakeInputError,
        field: 'target.maxUnits',
      }),
    );
    expect(() => midnightAdapterSell({ ...params, deadline: maxUint256 })).toThrow(
      expect.objectContaining({
        constructor: UnboundedMidnightTakeInputError,
        field: 'deadline',
      }),
    );
  });

  test.each([
    { type: 'units', units: 10n, minSellerAssets: 11n },
    { type: 'assets', assets: 11n, maxUnits: 10n },
  ] as const)('error: MidnightTakeTargetUnreachableError for target %o', (target) => {
    expect(() => midnightAdapterSell({ ...params, target })).toThrow(
      MidnightTakeTargetUnreachableError,
    );
  });

  test.prop(
    {
      units: fc.oneof(fc.bigInt({ min: 1n, max: maxUint128 }), fc.constant(maxUint256)),
      assets: fc.bigInt({ min: 1n, max: maxUint128 }),
      bound: fc.bigInt({ min: 0n, max: maxUint128 }),
      assetsTarget: fc.boolean(),
      offerUnits: fc.array(fc.bigInt({ min: 1n, max: MAX_OFFER_CAP }), {
        maxLength: 3,
      }),
      deadline: fc.bigInt({ min: 1n, max: maxUint256 - 1n }),
    },
    { numRuns: 200 },
  )(
    'behavior: build-and-decode round-trips every encoded field',
    ({ units, assets, bound, assetsTarget, offerUnits, deadline }) => {
      const target = assetsTarget
        ? ({
            type: 'assets',
            assets,
            // Within 5% of the assets, inside the take slippage tolerance at the fixture price.
            maxUnits: MathLib.min(assets + (bound % (assets / 20n + 1n)), maxUint128),
          } as const)
        : ({
            type: 'units',
            units,
            minSellerAssets:
              units === maxUint256
                ? 1n + (bound % maxUint128)
                : units - (bound % (units / 20n + 1n)),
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
        assetsTarget
          ? 'midnightAdapterBundlesV1SellWithAssetsTarget'
          : 'midnightAdapterBundlesV1SellWithUnitsTarget',
      );
      expect(args[0]).toBe(adapter);
      expect(MarketUtils.toId(args[1])).toBe(midnightMarketId);
      expect(args.slice(2, 4)).toStrictEqual(
        target.type === 'assets'
          ? [target.assets, target.maxUnits]
          : [target.units, target.minSellerAssets],
      );
      expect(args[4].map((fill) => fill.units)).toStrictEqual(offerUnits);
      expect(args[5]).toBe(deadline);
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
