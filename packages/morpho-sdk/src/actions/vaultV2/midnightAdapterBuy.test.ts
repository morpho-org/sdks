import { fc, test } from '@fast-check/vitest';
import { MarketParams as BlueMarketParams, MathLib } from '@morpho-org/blue-sdk';
import { MarketUtils, TickLib } from '@morpho-org/midnight-sdk';
import {
  ChainId,
  getChainAddress,
  UnknownAddressError,
  UnsupportedChainIdError,
} from '@morpho-org/morpho-ts';
import { marketParamsAbi, midnightMarketAbi } from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  getAddress,
  type Hex,
  maxUint128,
  maxUint256,
  zeroAddress,
} from 'viem';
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
import {
  ChainIdMismatchError,
  EmptyMidnightTakeableOffersError,
  InputExceedsMaxError,
  InvalidBigIntInputError,
  MarketIdMismatchError,
  MidnightCalldataEncodingError,
  MidnightMarketAddressMismatchError,
  MidnightOfferSideMismatchError,
  MidnightTakeableOfferMarketMismatchError,
  NegativeInputError,
  NonPositiveInputError,
  UnboundedMidnightTakeInputError,
  type MidnightAdapterBuyFunding,
} from '../../types/index.js';
import {
  MidnightAdapterFundingLoanTokenMismatchError,
  MidnightAdapterInvalidVariantError,
  MidnightAdapterPriceLimitTooLooseError,
  MidnightAdapterSameMarketFundingError,
  MidnightAdapterSelfFundingError,
  MidnightAdapterZeroAddressError,
} from '../../types/index.js';
import { type MidnightAdapterBuyParams, midnightAdapterBuy } from './midnightAdapterBuy.js';

const bundle = getChainAddress(midnightChainId, 'bundles.midnightAdapterBundlesV1');
const adapter: Address = '0x000000000000000000000000000000000000ada0';
const vault: Address = '0x000000000000000000000000000000000000000A';
const otherAdapter = getAddress('0x000000000000000000000000000000000000aDA1');

const blueMarket = new BlueMarketParams({
  loanToken: midnightAddresses.loanToken,
  collateralToken: midnightAddresses.collateralToken,
  oracle: midnightAddresses.oracle,
  irm: midnightAddresses.maker,
  lltv: 860000000000000000n,
});

/** Average price limit within 10% of the fixture offer's. */
const price = 1_000_000_000_000_000_000n;

const params = {
  parentVault: vault,
  continuousFee: 7n,
  chainId: midnightChainId,
  vault,
  adapter,
  market: midnightMarket,
  target: { type: 'units', units: 1_000n, maxUnfilledUnits: 50n, maxBuyerPrice: price },
  funding: { type: 'idle' },
  takeableOffers: [midnightApiTake({ buy: false })],
  maxContinuousFee: 7n,
  deadline: 600n,
} as const satisfies MidnightAdapterBuyParams;

const assetsTarget = {
  type: 'assets',
  assets: 1_000n,
  maxUnfilledAssets: 40n,
  maxBuyerPrice: price,
} as const;

const decode = (data: Hex) => decodeFunctionData({ abi: midnightAdapterBundlesV1Abi, data });

/** The `takerCallbackData` array of a buy, one entry per offer. */
const callbacks = (data: Hex): readonly Hex[] => {
  const { functionName, args } = decode(data);
  if (
    functionName !== 'midnightAdapterBundlesV1BuyWithAssetsTarget' &&
    functionName !== 'midnightAdapterBundlesV1BuyWithUnitsTarget'
  ) {
    throw new Error(`unexpected selector ${functionName}`);
  }
  return args[6];
};

const decodeFunding = (data: Hex) =>
  decodeAbiParameters([{ type: 'address' }, { type: 'bytes' }, { type: 'address' }], data);

const fundings = {
  idle: { type: 'idle' },
  midnightMarket: { type: 'midnightMarket', market: midnightOtherMarket },
  morphoMarketV1Adapter: {
    type: 'morphoMarketV1Adapter',
    adapter: otherAdapter,
    marketParams: blueMarket,
  },
  morphoVaultV1Adapter: { type: 'morphoVaultV1Adapter', adapter: otherAdapter },
  midnightAdapter: {
    type: 'midnightAdapter',
    adapter: otherAdapter,
    market: midnightOtherMarket,
  },
} as const satisfies Record<MidnightAdapterBuyFunding['type'], MidnightAdapterBuyFunding>;

const otherStruct = MarketUtils.toStruct(midnightOtherMarket);
const otherMarketId = MarketUtils.toId(midnightOtherMarket);
const decodeMarketData = (data: Hex) => decodeAbiParameters([midnightMarketAbi], data)[0];

/** Expected `(fundingAdapter, decoded fundingData)` and action summary per funding variant. */
const expectedFunding = {
  idle: { fundingAdapter: zeroAddress, data: '0x', args: { type: 'idle' } },
  midnightMarket: {
    fundingAdapter: adapter,
    data: otherStruct,
    args: { type: 'midnightMarket', market: otherMarketId },
  },
  morphoMarketV1Adapter: {
    fundingAdapter: otherAdapter,
    data: {
      loanToken: blueMarket.loanToken,
      collateralToken: blueMarket.collateralToken,
      oracle: blueMarket.oracle,
      irm: blueMarket.irm,
      lltv: blueMarket.lltv,
    },
    args: {
      type: 'morphoMarketV1Adapter',
      adapter: otherAdapter,
      marketId: blueMarket.id,
    },
  },
  morphoVaultV1Adapter: {
    fundingAdapter: otherAdapter,
    data: '0x',
    args: { type: 'morphoVaultV1Adapter', adapter: otherAdapter },
  },
  midnightAdapter: {
    fundingAdapter: otherAdapter,
    data: otherStruct,
    args: {
      type: 'midnightAdapter',
      adapter: otherAdapter,
      market: otherMarketId,
    },
  },
} as const;

/** Decodes the funding data with the layout its funding adapter kind reads. */
const decodeFundingData = (type: MidnightAdapterBuyFunding['type'], data: Hex) => {
  switch (type) {
    case 'idle':
    case 'morphoVaultV1Adapter':
      return data;
    case 'morphoMarketV1Adapter':
      return decodeAbiParameters([marketParamsAbi], data)[0];
    default:
      return decodeAbiParameters([midnightMarketAbi], data)[0];
  }
};

describe('midnightAdapterBuy', () => {
  test('error: rejects an adapter belonging to a different vault', () => {
    expect(() => midnightAdapterBuy({ ...params, parentVault: adapter })).toThrow(
      expect.objectContaining({ name: 'MidnightAdapterVaultMismatchError' }),
    );
  });

  test.each([
    [8n, 'MidnightContinuousFeeAboveMaxError'],
    [6n, 'MidnightContinuousFeeCeilingTooLooseError'],
  ] as const)('error: checks a fee snapshot of %s against the ceiling', (continuousFee, name) => {
    expect(() => midnightAdapterBuy({ ...params, continuousFee })).toThrow(
      expect.objectContaining({ name }),
    );
  });

  test('default: a units target encodes BuyWithUnitsTarget with idle funding to the registered bundle', () => {
    const tx = midnightAdapterBuy(params);
    const market = MarketUtils.toStruct(midnightMarket);

    expect(tx.to).toBe(bundle);
    expect(tx.value).toBe(0n);
    expect(decode(tx.data)).toStrictEqual({
      functionName: 'midnightAdapterBundlesV1BuyWithUnitsTarget',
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
        [`0x${'00'.repeat(63)}60${'00'.repeat(64)}`],
        7n,
        600n,
      ],
    });
    expect(decodeFunding(callbacks(tx.data)[0]!)).toStrictEqual([zeroAddress, '0x', zeroAddress]);
    expect(tx.action).toStrictEqual({
      type: 'midnightAdapterBuy',
      args: {
        vault,
        adapter,
        market: midnightMarketId,
        target: params.target,
        funding: { type: 'idle' },
        takeableOffers: 1,
        maxContinuousFee: 7n,
        deadline: 600n,
      },
    });
    expect(Object.isFrozen(tx)).toBe(true);
    expect(Object.isFrozen(tx.action.args.funding)).toBe(true);
  });

  test('behavior: an assets target encodes BuyWithAssetsTarget', () => {
    const tx = midnightAdapterBuy({
      ...params,
      target: assetsTarget,
    });

    const { functionName, args } = decode(tx.data);
    expect(functionName).toBe('midnightAdapterBundlesV1BuyWithAssetsTarget');
    expect(args.slice(2, 5)).toStrictEqual([1_000n, 40n, price]);
    expect(tx.action.args.target).toStrictEqual(assetsTarget);
  });

  test("behavior: encodes the order's funding source once per offer", () => {
    const tx = midnightAdapterBuy({
      ...params,
      funding: fundings.morphoVaultV1Adapter,
      takeableOffers: [midnightApiTake({ buy: false }), midnightApiTake({ buy: false })],
    });

    const [first, second, ...rest] = callbacks(tx.data);
    expect(rest).toStrictEqual([]);
    expect(second).toBe(first);
    expect(decodeFunding(first!)).toStrictEqual([otherAdapter, '0x', zeroAddress]);
  });

  test.each(Object.keys(fundings) as MidnightAdapterBuyFunding['type'][])(
    "behavior: %s funding encodes the adapter's takerCallbackData",
    (type) => {
      const tx = midnightAdapterBuy({ ...params, funding: fundings[type] });
      const [takerCallbackData] = callbacks(tx.data);
      const [fundingAdapter, data, boundContract] = decodeFunding(takerCallbackData!);
      const expected = expectedFunding[type];

      expect(takerCallbackData).toBe(
        encodeAbiParameters(
          [{ type: 'address' }, { type: 'bytes' }, { type: 'address' }],
          [fundingAdapter, data, zeroAddress],
        ),
      );
      expect(boundContract).toBe(zeroAddress);
      expect(fundingAdapter).toBe(expected.fundingAdapter);
      expect(decodeFundingData(type, data)).toStrictEqual(expected.data);
      expect(tx.action.args.funding).toStrictEqual(expected.args);
    },
  );

  test("error: MidnightAdapterSameMarketFundingError when midnightMarket funding names the order's own market", () => {
    const error = (() => {
      try {
        midnightAdapterBuy({
          ...params,
          funding: { type: 'midnightMarket', market: midnightMarket },
        });
      } catch (cause) {
        return cause;
      }
    })();

    expect(error).toBeInstanceOf(MidnightAdapterSameMarketFundingError);
    expect(error).toMatchObject({
      field: 'funding.market',
      marketId: midnightMarketId,
    });
  });

  test("behavior: another adapter may withdraw repaid credit from the order's market", () => {
    const tx = midnightAdapterBuy({
      ...params,
      funding: {
        type: 'midnightAdapter',
        adapter: otherAdapter,
        market: midnightMarket,
      },
    });
    const [fundingAdapter, data] = decodeFunding(callbacks(tx.data)[0]!);

    expect(fundingAdapter).toBe(otherAdapter);
    expect(MarketUtils.toId(decodeMarketData(data))).toBe(midnightMarketId);
  });

  test('behavior: metadata is appended after the calldata', () => {
    const plain = midnightAdapterBuy(params);
    const tx = midnightAdapterBuy({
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
      maxBuyerPrice: price,
    };
    const funding = {
      type: 'morphoVaultV1Adapter' as const,
      adapter: otherAdapter,
    };
    const takeableOffers = [midnightApiTake({ buy: false })];
    const tx = midnightAdapterBuy({
      ...params,
      target,
      funding,
      takeableOffers,
    });
    const data = tx.data;

    target.units = 7n;
    funding.adapter = adapter;
    takeableOffers.pop();

    expect(tx.data).toBe(data);
    expect(tx.action.args.target).toStrictEqual({
      type: 'units',
      units: 5n,
      maxUnfilledUnits: 1n,
      maxBuyerPrice: price,
    });
    expect(tx.action.args.funding).toStrictEqual({
      type: 'morphoVaultV1Adapter',
      adapter: otherAdapter,
    });
  });

  test('error: UnknownAddressError when the chain has no registered bundle', () => {
    expect(() => midnightAdapterBuy({ ...params, chainId: ChainId.XLayerMainnet })).toThrow(
      UnknownAddressError,
    );
  });

  test('error: UnsupportedChainIdError when the chain is not in the registry', () => {
    expect(() => midnightAdapterBuy({ ...params, chainId: 999_999_999 })).toThrow(
      UnsupportedChainIdError,
    );
  });

  test('[INV-17] error: MidnightAdapterPriceLimitTooLooseError when the shortfall accepts a fill the best offers cover', () => {
    const offer = (tick: bigint, units: bigint) => ({
      ...midnightApiTake({ buy: false, tick }),
      units,
    });
    // 100,000 units at 0.5, then 900,000 at about 0.99.
    const takeableOffers = [
      offer(3_372n, 100_000n),
      offer(TickLib.priceToTick(990_000_000_000_000_000n, 4n), 900_000n),
    ];
    const build = (maxUnfilledUnits: bigint) =>
      midnightAdapterBuy({
        ...params,
        target: { type: 'units', units: 1_000_000n, maxUnfilledUnits, maxBuyerPrice: MathLib.WAD },
        takeableOffers,
      });

    expect(() => build(0n)).not.toThrow();
    expect(() => build(900_000n)).toThrow(MidnightAdapterPriceLimitTooLooseError);
    // A best offer alone sets the price of any smaller fill, so rounding cannot hide it.
    expect(() => build(999_999n)).toThrow(MidnightAdapterPriceLimitTooLooseError);
  });

  test.each([
    ['the order market', 'market'],
    ['a midnightMarket funding market', 'midnightMarket'],
    ['a midnightAdapter funding market', 'midnightAdapter'],
  ] as const)(
    'error: ChainIdMismatchError and MidnightMarketAddressMismatchError for %s',
    (_name, where) => {
      const struct = MarketUtils.toStruct(midnightOtherMarket);
      const build = (market: typeof struct) =>
        midnightAdapterBuy(
          where === 'market'
            ? { ...params, market }
            : {
                ...params,
                funding:
                  where === 'midnightMarket'
                    ? { type: 'midnightMarket', market }
                    : {
                        type: 'midnightAdapter',
                        adapter: otherAdapter,
                        market,
                      },
              },
        );
      expect(() => build({ ...struct, chainId: 1n })).toThrow(ChainIdMismatchError);
      expect(() => build({ ...struct, midnight: midnightAddresses.maker })).toThrow(
        MidnightMarketAddressMismatchError,
      );
    },
  );

  test('error: MidnightAdapterZeroAddressError when the vault is the zero address', () => {
    expect(() => midnightAdapterBuy({ ...params, vault: zeroAddress })).toThrow(
      expect.objectContaining({
        constructor: MidnightAdapterZeroAddressError,
        field: 'vault',
      }),
    );
  });

  test('error: MidnightCalldataEncodingError when the vault is malformed', () => {
    expect(() => midnightAdapterBuy({ ...params, vault: '0x1234' as Address })).toThrow(
      MidnightCalldataEncodingError,
    );
  });

  test.each([
    {
      field: 'target.type',
      value: 'shares',
      patch: { target: { type: 'shares', units: 1n, maxUnfilledUnits: 0n, maxBuyerPrice: 1n } },
    },
    {
      field: 'funding.type',
      value: 'blue',
      patch: { funding: { type: 'blue', adapter } },
    },
  ])(
    'error: MidnightAdapterInvalidVariantError when $field is unknown',
    ({ field, value, patch }) => {
      expect(() =>
        midnightAdapterBuy({
          ...params,
          ...(patch as unknown as Partial<MidnightAdapterBuyParams>),
        }),
      ).toThrow(
        expect.objectContaining({
          constructor: MidnightAdapterInvalidVariantError,
          field,
          value,
          message: expect.stringContaining(
            field === 'target.type' ? '"units"' : '"midnightAdapter"',
          ),
        }),
      );
    },
  );

  test.each([
    { field: 'target', value: null },
    { field: 'target', value: undefined },
    { field: 'target', value: 'units' },
    { field: 'funding', value: null },
    { field: 'funding', value: undefined },
    { field: 'funding', value: 'idle' },
    { field: 'funding', value: {} },
  ])('error: MidnightAdapterInvalidVariantError when $field is $value', ({ field, value }) => {
    expect(() =>
      midnightAdapterBuy({
        ...params,
        [field]: value,
      } as unknown as MidnightAdapterBuyParams),
    ).toThrow(
      expect.objectContaining({
        constructor: MidnightAdapterInvalidVariantError,
        field: `${field}.type`,
        value: undefined,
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
      field: 'target.maxBuyerPrice',
      patch: { target: { ...params.target, maxBuyerPrice: 1 } },
    },
    { field: 'maxContinuousFee', patch: { maxContinuousFee: 7 } },
    { field: 'deadline', patch: { deadline: 600 } },
    {
      field: 'takeableOffers[0].units',
      patch: {
        takeableOffers: [{ ...midnightApiTake({ buy: false }), units: 1 }],
      },
    },
  ])('error: InvalidBigIntInputError when $field is not a bigint', ({ field, patch }) => {
    expect(() =>
      midnightAdapterBuy({
        ...params,
        ...(patch as unknown as Partial<MidnightAdapterBuyParams>),
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: InvalidBigIntInputError,
        field,
      }),
    );
  });

  test.each([
    { name: 'units', target: params.target },
    { name: 'assets', target: assetsTarget },
  ])(
    '[INV-17] error: MidnightAdapterPriceLimitTooLooseError when maxBuyerPrice gives no protection for $name, and its limit is accepted',
    ({ target }) => {
      const build = (maxBuyerPrice: bigint) =>
        midnightAdapterBuy({
          ...params,
          target: { ...target, maxBuyerPrice },
          takeableOffers: [midnightApiTake({ buy: false, tick: 3_800n })],
        });
      const error = (() => {
        try {
          build(price);
        } catch (cause) {
          return cause;
        }
      })();

      expect(error).toBeInstanceOf(MidnightAdapterPriceLimitTooLooseError);
      expect(error).toMatchObject({ field: 'target.maxBuyerPrice', value: price });
      const { limit } = error as MidnightAdapterPriceLimitTooLooseError;
      expect(limit).toBeLessThan(price);
      expect(limit).toBeGreaterThan(0n);
      expect(() => build(limit)).not.toThrow();
    },
  );

  test('error: NonPositiveInputError when a fill takes zero units', () => {
    expect(() =>
      midnightAdapterBuy({
        ...params,
        takeableOffers: [
          midnightApiTake({ buy: false }),
          { ...midnightApiTake({ buy: false }), units: 0n },
        ],
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: NonPositiveInputError,
        field: 'takeableOffers[1].units',
      }),
    );
  });

  test('error: MidnightAdapterZeroAddressError when the adapter is the zero address', () => {
    expect(() => midnightAdapterBuy({ ...params, adapter: zeroAddress })).toThrow(
      expect.objectContaining({
        constructor: MidnightAdapterZeroAddressError,
        field: 'adapter',
      }),
    );
  });

  test.each(['morphoMarketV1Adapter', 'morphoVaultV1Adapter', 'midnightAdapter'] as const)(
    "error: %s funding rejects the zero address and the order's own adapter",
    (type) => {
      expect(() =>
        midnightAdapterBuy({
          ...params,
          funding: { ...fundings[type], adapter: zeroAddress },
        }),
      ).toThrow(
        expect.objectContaining({
          constructor: MidnightAdapterZeroAddressError,
          field: 'funding.adapter',
        }),
      );
      expect(() =>
        midnightAdapterBuy({
          ...params,
          funding: { ...fundings[type], adapter },
        }),
      ).toThrow(
        expect.objectContaining({
          constructor: MidnightAdapterSelfFundingError,
          adapter,
          field: 'funding.adapter',
        }),
      );
      expect(() =>
        midnightAdapterBuy({
          ...params,
          funding: { ...fundings[type], adapter: '0x1234' as Address },
        }),
      ).toThrow(MidnightCalldataEncodingError);
    },
  );

  test('error: MidnightCalldataEncodingError when the adapter is malformed', () => {
    expect(() => midnightAdapterBuy({ ...params, adapter: '0x1234' as Address })).toThrow(
      MidnightCalldataEncodingError,
    );
  });

  test.each([
    {
      type: 'midnightMarket',
      market: { ...otherStruct, loanToken: midnightAddresses.dai },
    },
    {
      type: 'midnightAdapter',
      adapter: otherAdapter,
      market: { ...otherStruct, loanToken: midnightAddresses.dai },
    },
    {
      type: 'morphoMarketV1Adapter',
      adapter: otherAdapter,
      marketParams: new BlueMarketParams({
        ...blueMarket,
        loanToken: midnightAddresses.dai,
      }),
    },
  ] as const satisfies readonly MidnightAdapterBuyFunding[])(
    'error: MidnightAdapterFundingLoanTokenMismatchError for $type funding on another loan token',
    (funding) => {
      expect(() => midnightAdapterBuy({ ...params, funding })).toThrow(
        expect.objectContaining({
          constructor: MidnightAdapterFundingLoanTokenMismatchError,
          expected: midnightAddresses.loanToken,
          actual: midnightAddresses.dai,
        }),
      );
    },
  );

  test('error: MarketIdMismatchError when the Blue funding market params do not match their id', () => {
    expect(() =>
      midnightAdapterBuy({
        ...params,
        funding: {
          type: 'morphoMarketV1Adapter',
          adapter: otherAdapter,
          marketParams: { ...blueMarket, lltv: 1n } as BlueMarketParams,
        },
      }),
    ).toThrow(MarketIdMismatchError);
  });

  test('error: EmptyMidnightTakeableOffersError when there is no offer', () => {
    expect(() => midnightAdapterBuy({ ...params, takeableOffers: [] })).toThrow(
      EmptyMidnightTakeableOffersError,
    );
  });

  test('error: MidnightOfferSideMismatchError when an offer is lend-side', () => {
    expect(() =>
      midnightAdapterBuy({
        ...params,
        takeableOffers: [midnightApiTake({ buy: true })],
      }),
    ).toThrow(MidnightOfferSideMismatchError);
  });

  test('error: MidnightTakeableOfferMarketMismatchError when an offer is on another market', () => {
    expect(() =>
      midnightAdapterBuy({
        ...params,
        takeableOffers: [midnightApiTake({ buy: false, market: midnightOtherMarket })],
      }),
    ).toThrow(MidnightTakeableOfferMarketMismatchError);
  });

  test('error: NegativeInputError when an offer cap or maxContinuousFee is negative', () => {
    const take = midnightApiTake({ buy: false });
    expect(() =>
      midnightAdapterBuy({
        ...params,
        takeableOffers: [{ ...take, offer: { ...take.offer, maxUnits: -1n } }],
      }),
    ).toThrow(NegativeInputError);
    expect(() => midnightAdapterBuy({ ...params, maxContinuousFee: -1n })).toThrow(
      NegativeInputError,
    );
    expect(() =>
      midnightAdapterBuy({ ...params, target: { ...params.target, maxUnfilledUnits: -1n } }),
    ).toThrow(NegativeInputError);
  });

  test.each([
    { type: 'assets', assets: 0n, maxUnfilledAssets: 0n, maxBuyerPrice: price },
    { type: 'assets', assets: 1n, maxUnfilledAssets: 0n, maxBuyerPrice: 0n },
    { type: 'units', units: 0n, maxUnfilledUnits: 0n, maxBuyerPrice: price },
    { type: 'units', units: 1n, maxUnfilledUnits: 0n, maxBuyerPrice: 0n },
  ] as const)('error: NonPositiveInputError for target %o', (target) => {
    expect(() => midnightAdapterBuy({ ...params, target })).toThrow(NonPositiveInputError);
  });

  test('error: NonPositiveInputError when the deadline is zero', () => {
    expect(() => midnightAdapterBuy({ ...params, deadline: 0n })).toThrow(NonPositiveInputError);
  });

  test.each([
    { target: { ...assetsTarget, assets: maxUint128 + 1n } },
    { target: { ...assetsTarget, assets: maxUint256 } },
    { target: { ...assetsTarget, maxUnfilledAssets: 1_000n } },
    { target: { ...params.target, units: maxUint128 + 1n } },
    { target: { ...params.target, maxUnfilledUnits: 1_000n } },
    { target: { ...params.target, maxBuyerPrice: price + 1n } },
    { target: { ...params.target, maxBuyerPrice: maxUint128 } },
    { maxContinuousFee: maxUint256 + 1n },
  ])('error: InputExceedsMaxError for %o', (override) => {
    expect(() => midnightAdapterBuy({ ...params, ...override })).toThrow(InputExceedsMaxError);
  });

  test.each([
    [{ target: { ...params.target, units: maxUint256 } }, 'target.units'],
    [{ deadline: maxUint256 }, 'deadline'],
  ] as const)('error: UnboundedMidnightTakeInputError for %o', (override, field) => {
    expect(() => midnightAdapterBuy({ ...params, ...override })).toThrow(
      expect.objectContaining({
        constructor: UnboundedMidnightTakeInputError,
        field,
      }),
    );
  });

  test.prop(
    {
      funding: fc.constantFrom(...(Object.keys(fundings) as MidnightAdapterBuyFunding['type'][])),
      fundingAdapter: fc
        .bigInt({ min: 1n, max: (1n << 160n) - 1n })
        .map((value) => `0x${value.toString(16).padStart(40, '0')}` as Address)
        .filter((address) => address.toLowerCase() !== adapter),
      sameMarket: fc.boolean(),
      amount: fc.bigInt({ min: 1n, max: maxUint128 }),
      shortfall: fc.bigInt({ min: 0n, max: maxUint128 }),
      byAssets: fc.boolean(),
      maxContinuousFee: fc.bigInt({ min: 0n, max: maxUint256 }),
      deadline: fc.bigInt({ min: 1n, max: maxUint256 - 1n }),
    },
    { numRuns: 200 },
  )(
    'behavior: build-and-decode round-trips every funding variant and encoded field',
    ({
      funding: type,
      fundingAdapter,
      sameMarket,
      amount,
      shortfall,
      byAssets,
      maxContinuousFee,
      deadline,
    }) => {
      const fundingMarket = sameMarket ? midnightMarket : midnightOtherMarket;
      const funding: MidnightAdapterBuyFunding =
        type === 'idle' || type === 'midnightMarket'
          ? type === 'idle'
            ? { type }
            : { type, market: midnightOtherMarket }
          : type === 'morphoMarketV1Adapter'
            ? { type, adapter: fundingAdapter, marketParams: blueMarket }
            : type === 'morphoVaultV1Adapter'
              ? { type, adapter: fundingAdapter }
              : { type, adapter: fundingAdapter, market: fundingMarket };
      const target = byAssets
        ? ({
            type: 'assets',
            assets: amount,
            maxUnfilledAssets: shortfall % amount,
            maxBuyerPrice: price,
          } as const)
        : ({
            type: 'units',
            units: amount,
            maxUnfilledUnits: shortfall % amount,
            maxBuyerPrice: price,
          } as const);
      const tx = midnightAdapterBuy({
        ...params,
        target,
        funding,
        continuousFee: maxContinuousFee,
        maxContinuousFee,
        deadline,
      });
      const { functionName, args } = decode(tx.data);
      if (
        functionName !== 'midnightAdapterBundlesV1BuyWithAssetsTarget' &&
        functionName !== 'midnightAdapterBundlesV1BuyWithUnitsTarget'
      ) {
        throw new Error(`unexpected selector ${functionName}`);
      }
      const [encodedAdapter, data] = decodeFunding(args[6][0]!);
      const decodedData = decodeFundingData(type, data);

      expect(functionName).toBe(
        byAssets
          ? 'midnightAdapterBundlesV1BuyWithAssetsTarget'
          : 'midnightAdapterBundlesV1BuyWithUnitsTarget',
      );
      expect(args[0]).toBe(adapter);
      expect(MarketUtils.toId(args[1])).toBe(midnightMarketId);
      expect(args.slice(2, 5)).toStrictEqual([amount, shortfall % amount, price]);
      expect(args.slice(7)).toStrictEqual([maxContinuousFee, deadline]);
      switch (funding.type) {
        case 'idle':
          expect([encodedAdapter, decodedData]).toStrictEqual([zeroAddress, '0x']);
          break;
        case 'midnightMarket':
          expect(encodedAdapter).toBe(adapter);
          expect(MarketUtils.toId(decodedData as typeof otherStruct)).toBe(
            MarketUtils.toId(funding.market),
          );
          break;
        case 'morphoMarketV1Adapter':
          expect(encodedAdapter.toLowerCase()).toBe(fundingAdapter.toLowerCase());
          expect(decodedData).toStrictEqual(expectedFunding[type].data);
          break;
        case 'morphoVaultV1Adapter':
          expect(encodedAdapter.toLowerCase()).toBe(fundingAdapter.toLowerCase());
          expect(decodedData).toBe('0x');
          break;
        case 'midnightAdapter':
          expect(encodedAdapter.toLowerCase()).toBe(fundingAdapter.toLowerCase());
          expect(MarketUtils.toId(decodedData as typeof otherStruct)).toBe(
            MarketUtils.toId(funding.market),
          );
          break;
      }
      expect(tx.action.args).toStrictEqual({
        vault,
        adapter,
        market: midnightMarketId,
        target,
        funding: tx.action.args.funding,
        takeableOffers: 1,
        maxContinuousFee,
        deadline,
      });
      expect(tx.action.args.funding.type).toBe(type);
    },
  );
});
