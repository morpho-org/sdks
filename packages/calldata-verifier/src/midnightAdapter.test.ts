import { MarketUtils } from '@morpho-org/midnight-sdk';
import { midnightAdapterBundlesV1Abi } from '@morpho-org/morpho-sdk/unaudited';
import { getChainAddresses, registerCustomAddresses } from '@morpho-org/morpho-ts';
import { marketParamsAbi, midnightMarketAbi } from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  keccak256,
  maxUint128,
  maxUint256,
  zeroAddress,
  zeroHash,
} from 'viem';
import { describe, expect, test } from 'vitest';

import type { MidnightAdapterBuyIntent, MidnightAdapterSellIntent } from './types.js';

import {
  CalldataAmountError,
  type CalldataCall,
  CalldataCallError,
  CalldataDecodeError,
  CalldataTargetError,
  CalldataUnsupportedError,
  verifyCalldata,
} from './index.js';
import { midnightCases } from './test/midnight.fixtures.js';
import {
  account,
  chainId,
  collateral,
  deadline,
  maker,
  market,
  takeable,
} from './test/midnightSdk.js';

const bundle = '0x0000000000000000000000000000000000090000';
const adapter = '0x0000000000000000000000000000000000000002';
const vault = '0x0000000000000000000000000000000000000003';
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
const encodedMarket = MarketUtils.toStruct(market);
const sellUnits = 'midnightAdapterBundlesV1SellWithUnitsTarget';
const sellAssets = 'midnightAdapterBundlesV1SellWithAssetsTarget';
const intent: MidnightAdapterSellIntent = {
  action: 'vault_v2.midnight_adapter_sell',
  chain_id: chainId,
  max_fee_bps: 0,
  account,
  vault,
  adapter,
  asset: market.loanToken,
  market_id: MarketUtils.toId(market),
  group: fill.offer.group,
  amount: { unit: 'units', value: '10' },
  guard: { type: 'min_assets', value: '9' },
};
const assetsIntent: MidnightAdapterSellIntent = {
  ...intent,
  amount: { unit: 'assets', value: '10' },
  guard: { type: 'max_units', value: '13' },
};

function call(
  options: {
    name?: typeof sellAssets | typeof sellUnits;
    adapter?: Address;
    market?: typeof encodedMarket;
    target?: bigint;
    bound?: bigint;
    fills?: readonly (typeof fill)[];
    deadline?: bigint;
  } = {},
): CalldataCall {
  return {
    id: 'sell',
    kind: 'midnightAdapterSell',
    to: bundle,
    value: '0',
    data: encodeFunctionData({
      abi: midnightAdapterBundlesV1Abi,
      functionName: options.name ?? sellUnits,
      args: [
        options.adapter ?? adapter,
        options.market ?? encodedMarket,
        options.target ?? 10n,
        options.bound ?? 9n,
        options.fills ?? [fill],
        options.deadline ?? deadline,
      ],
    }),
  };
}
const error = (errorClass: typeof CalldataCallError, field: string) =>
  expect.objectContaining({ constructor: errorClass, field });

describe('vault_v2.midnight_adapter_sell', () => {
  test.each([
    [intent, call(), sellUnits],
    [{ ...intent, maker }, call({ bound: 10n }), sellUnits],
    [assetsIntent, call({ name: sellAssets, bound: 12n }), sellAssets],
    [intent, call({ fills: [] }), sellUnits],
    [assetsIntent, call({ name: sellAssets, bound: 12n, fills: [] }), sellAssets],
    [{ ...intent, amount: { unit: 'all' } }, call({ target: maxUint256, fills: [] }), sellUnits],
    [{ ...intent, guard: { type: 'slippage', bps: 25 } }, call(), sellUnits],
  ] as const)('accepts the requested sell %#', (...[request, calldata, name]) => {
    expect(verifyCalldata(request, [calldata])).toMatchObject([
      { functionName: name, call: calldata },
    ]);
  });
  test.each([
    [intent, call({ bound: 0n }), 'min_assets'],
    [intent, call({ bound: maxUint128 + 1n }), 'min_assets'],
    [intent, call({ bound: 11n }), 'min_assets'],
    [assetsIntent, call({ name: sellAssets, bound: maxUint256 }), 'max_units'],
    [assetsIntent, call({ name: sellAssets, bound: 9n }), 'max_units'],
  ] as const)(
    'rejects a bound the builder never encodes under a slippage guard %#',
    (...[request, calldata, field]) => {
      expect(() =>
        verifyCalldata({ ...request, guard: { type: 'slippage', bps: 25 } }, [calldata]),
      ).toThrow(error(CalldataAmountError, field));
    },
  );
  test('accepts any floor up to uint128 on an all-credit sale under a slippage guard', () => {
    const calldata = call({ target: maxUint256, bound: maxUint128, fills: [] });
    expect(
      verifyCalldata(
        {
          ...intent,
          amount: { unit: 'all' },
          guard: { type: 'slippage', bps: 25 },
        },
        [calldata],
      ),
    ).toMatchObject([{ functionName: sellUnits, call: calldata }]);
  });
  test.each([
    [],
    [midnightCases.borrow_exactAssets.calls[0], call()],
    [midnightCases.borrow_directSupply.calls[0], call()],
    [call(), call()],
  ])('rejects an unexpected call sequence %#', (...calls) => {
    expect(() => verifyCalldata(intent, calls)).toThrow(error(CalldataCallError, 'calls'));
  });
  test('rejects the wrong bundle', () => {
    expect(() => verifyCalldata(intent, [{ ...call(), to: adapter }])).toThrow(
      error(CalldataTargetError, 'to'),
    );
  });
  test('requires the intended vault even if the bundle withdraws only repaid credit', () => {
    const { vault: _vault, ...request } = intent;
    // @ts-expect-error Exercise an unvalidated request.
    expect(() => verifyCalldata(request, [call({ fills: [] })])).toThrow(
      error(CalldataTargetError, 'vault'),
    );
  });
  test('checks the call sequence before the missing vault', () => {
    const { vault: _vault, ...request } = intent;
    // @ts-expect-error Exercise an unvalidated request.
    expect(() => verifyCalldata(request, [])).toThrow(error(CalldataCallError, 'calls'));
  });
  test.each([252, 8453])('fails closed without a registered bundle on chain %i', (chain_id) => {
    expect(() => verifyCalldata({ ...intent, chain_id }, [call()])).toThrow(
      error(CalldataTargetError, 'to'),
    );
  });
  test('rejects native value', () => {
    expect(() => verifyCalldata(intent, [{ ...call(), value: '1' }])).toThrow(
      error(CalldataAmountError, 'value'),
    );
  });
  test.each([undefined, '0x', '0x123456', call().data.slice(0, -128)])(
    'rejects malformed or noncanonical data %#',
    (data) => {
      expect(() => verifyCalldata(intent, [{ ...call(), data: data as Hex }])).toThrow(
        error(CalldataDecodeError, 'data'),
      );
    },
  );
  test.each([
    encodeFunctionData({
      abi: midnightAdapterBundlesV1Abi,
      functionName: 'MIDNIGHT',
    }),
    midnightCases.borrow_exactAssets.calls[1].data,
  ])('rejects an unexpected selector %#', (data) => {
    expect(() => verifyCalldata(intent, [{ ...call(), data }])).toThrow(
      error(CalldataCallError, 'function'),
    );
  });
  test.each([
    [adapter, vault],
    [zeroAddress, zeroAddress],
    [account, account],
  ] as const)('rejects an unexpected or invalid adapter %#', (encoded, expected) => {
    expect(() =>
      verifyCalldata({ ...intent, adapter: expected }, [call({ adapter: encoded })]),
    ).toThrow(error(CalldataTargetError, 'adapter'));
  });
  test.each([
    { maturity: encodedMarket.maturity + 1n },
    { loanToken: account },
    { chainId: 5n },
    { midnight: vault },
    {
      collateralParams: [
        market.collateralParams[0],
        { ...market.collateralParams[0], token: account },
      ],
    },
  ] as const)('rejects an altered market %#', (change) => {
    expect(() =>
      verifyCalldata(intent, [call({ market: { ...encodedMarket, ...change } })]),
    ).toThrow(error(CalldataTargetError, 'market'));
  });
  test('rejects a loan token that differs from the trusted asset', () => {
    expect(() => verifyCalldata({ ...intent, asset: account }, [call()])).toThrow(
      error(CalldataTargetError, 'asset'),
    );
  });
  test.each([
    [intent, call({ target: 11n })],
    [{ ...intent, amount: { unit: 'units', value: '0' } }, call({ target: 0n })],
    [
      { ...intent, amount: { unit: 'units', value: maxUint256.toString() } },
      call({ target: maxUint256 }),
    ],
    [
      {
        ...assetsIntent,
        amount: { unit: 'assets', value: maxUint256.toString() },
      },
      call({ name: sellAssets, target: maxUint256 }),
    ],
    [{ ...intent, amount: { unit: 'all' } }, call()],
    [{ ...intent, amount: { unit: 'all' } }, call({ name: sellAssets, target: maxUint256 })],
    [intent, call({ name: sellAssets })],
  ] as const)('rejects the wrong target amount or unit %#', (request, calldata) => {
    expect(() => verifyCalldata(request, [calldata])).toThrow(error(CalldataAmountError, 'amount'));
  });
  test.each([
    [intent, call({ bound: 8n })],
    [assetsIntent, call({ name: sellAssets, bound: 14n })],
  ] as const)('rejects a weaker bound %#', (request, calldata) => {
    expect(() => verifyCalldata(request, [calldata])).toThrow(
      error(CalldataAmountError, 'guard.value'),
    );
  });
  test.each([
    [intent, 'max_units', call()],
    [assetsIntent, 'min_assets', call({ name: sellAssets })],
    [intent, 'min_units', call()],
    [intent, 'max_assets', call()],
    [intent, 'min_rate', call()],
    [intent, 'max_rate', call()],
    [intent, undefined, call()],
  ] as const)('rejects an unsupported or missing guard %#', (...[request, type, calldata]) => {
    expect(() =>
      verifyCalldata(
        {
          ...request,
          // @ts-expect-error Exercise unvalidated request guards.
          guard: type === undefined ? undefined : { type, value: '10' },
        },
        [calldata],
      ),
    ).toThrow(error(CalldataUnsupportedError, 'guard.type'));
  });
  test.each([
    { ...fill, units: 0n },
    { ...fill, offer: { ...fill.offer, buy: false } },
    ...([account, adapter, vault] as const).map((excluded) => ({
      ...fill,
      offer: { ...fill.offer, maker: excluded },
    })),
  ])('rejects disallowed offer fills %#', (badFill) => {
    expect(() => verifyCalldata(intent, [call({ fills: [fill, badFill] })])).toThrow(
      error(CalldataCallError, 'offer_fills'),
    );
  });
  test('accepts a lend-side offer with no seller receiver, which it never pays', () => {
    const offer = { ...fill.offer, receiverIfMakerIsSeller: zeroAddress };
    const calldata = call({ fills: [{ ...fill, offer }] });
    expect(verifyCalldata(intent, [calldata])).toMatchObject([{ call: calldata }]);
  });
  test('rejects a fill on another market', () => {
    const offer = { ...fill.offer, market: { ...encodedMarket, maturity: 1n } };
    expect(() => verifyCalldata(intent, [call({ fills: [fill, { ...fill, offer }] })])).toThrow(
      error(CalldataTargetError, 'market'),
    );
  });
  test.each([zeroHash, '0x', undefined])('rejects an incorrect or malformed group %#', (group) => {
    expect(() => verifyCalldata({ ...intent, group: group as Hex }, [call()])).toThrow(
      error(CalldataTargetError, 'group'),
    );
  });
  test('rejects a maker different from the requested maker', () => {
    expect(() => verifyCalldata({ ...intent, maker: market.loanToken }, [call()])).toThrow(
      error(CalldataCallError, 'offer_fills'),
    );
  });
  test('requires all fills to use one maker when the request omits it', () => {
    const offer = { ...fill.offer, maker: market.loanToken };
    expect(() => verifyCalldata(intent, [call({ fills: [fill, { ...fill, offer }] })])).toThrow(
      error(CalldataCallError, 'offer_fills'),
    );
  });
  test('rejects a reduce-only offer', () => {
    const offer = { ...fill.offer, reduceOnly: true };
    expect(() => verifyCalldata(intent, [call({ fills: [{ ...fill, offer }] })])).toThrow(
      error(CalldataUnsupportedError, 'offer.reduce_only'),
    );
  });
  test.each([0n, maxUint256])('rejects the deadline %s', (invalid) => {
    expect(() => verifyCalldata(intent, [call({ deadline: invalid })])).toThrow(
      error(CalldataAmountError, 'deadline'),
    );
  });
});

const buyUnits = 'midnightAdapterBundlesV1BuyWithUnitsTarget';
const buyAssets = 'midnightAdapterBundlesV1BuyWithAssetsTarget';
const sellFill = takeable(false);
const otherAdapter = '0x0000000000000000000000000000000000000004';
const fundingMarket = MarketUtils.toStruct({
  ...market,
  maturity: market.maturity + 1n,
});
const fundingMarketId = MarketUtils.toId(fundingMarket);
const marketParams = {
  loanToken: market.loanToken,
  collateralToken: collateral,
  oracle: maker,
  irm: zeroAddress,
  lltv: 0n,
} as const;
const encodedParams = encodeAbiParameters([marketParamsAbi], [marketParams]);
const encodedFundingMarket = encodeAbiParameters([midnightMarketAbi], [fundingMarket]);
const callback = (fundingAdapter: Address, data: Hex, boundContract: Address = zeroAddress) =>
  encodeAbiParameters(
    [{ type: 'address' }, { type: 'bytes' }, { type: 'address' }],
    [fundingAdapter, data, boundContract],
  );
const buyIntent: MidnightAdapterBuyIntent = {
  action: 'vault_v2.midnight_adapter_buy',
  chain_id: chainId,
  max_fee_bps: 0,
  account,
  vault,
  adapter,
  asset: market.loanToken,
  market_id: MarketUtils.toId(market),
  group: sellFill.offer.group,
  amount: { unit: 'units', value: '10' },
  guard: { type: 'max_assets', value: '9' },
  funding: { type: 'idle' },
};
const buyAssetsIntent: MidnightAdapterBuyIntent = {
  ...buyIntent,
  amount: { unit: 'assets', value: '9' },
  guard: { type: 'min_units', value: '10' },
};

function buyCall(
  options: {
    name?: typeof buyAssets | typeof buyUnits;
    adapter?: Address;
    target?: bigint;
    bound?: bigint;
    fills?: readonly (typeof sellFill)[];
    takerCallbackData?: Hex;
    maxContinuousFee?: bigint;
    deadline?: bigint;
  } = {},
): CalldataCall {
  return {
    id: 'buy',
    kind: 'midnightAdapterBuy',
    to: bundle,
    value: '0',
    data: encodeFunctionData({
      abi: midnightAdapterBundlesV1Abi,
      functionName: options.name ?? buyUnits,
      args: [
        options.adapter ?? adapter,
        encodedMarket,
        options.target ?? 10n,
        options.bound ?? 9n,
        options.fills ?? [sellFill],
        options.takerCallbackData ?? callback(zeroAddress, '0x'),
        options.maxContinuousFee ?? 5n,
        options.deadline ?? deadline,
      ],
    }),
  };
}

describe('vault_v2.midnight_adapter_buy', () => {
  const fundings = [
    [{ type: 'idle' }, callback(zeroAddress, '0x')],
    [
      { type: 'midnight_market', market_id: fundingMarketId },
      callback(adapter, encodedFundingMarket),
    ],
    [
      {
        type: 'morpho_market_v1_adapter',
        adapter: otherAdapter,
        market_id: keccak256(encodedParams),
      },
      callback(otherAdapter, encodedParams),
    ],
    [{ type: 'morpho_vault_v1_adapter', adapter: otherAdapter }, callback(otherAdapter, '0x')],
    [
      {
        type: 'midnight_adapter',
        adapter: otherAdapter,
        market_id: fundingMarketId,
      },
      callback(otherAdapter, encodedFundingMarket),
    ],
  ] as const;

  test.each([
    ['5', 5n],
    ['5', 4n],
    ['0', 0n],
  ] as const)('accepts a maxContinuousFee within max_continuous_fee %#', (ceiling, fee) => {
    const calldata = buyCall({ maxContinuousFee: fee });
    expect(verifyCalldata({ ...buyIntent, max_continuous_fee: ceiling }, [calldata])).toMatchObject(
      [{ functionName: buyUnits, call: calldata }],
    );
  });
  test.each([
    ['4', 5n],
    ['0', 1n],
    ['9', maxUint256],
    ['-1', 0n],
    ['1e3', 0n],
  ] as const)(
    'rejects a maxContinuousFee above max_continuous_fee or a malformed ceiling %#',
    (ceiling, fee) => {
      expect(() =>
        verifyCalldata({ ...buyIntent, max_continuous_fee: ceiling }, [
          buyCall({ maxContinuousFee: fee }),
        ]),
      ).toThrow(error(CalldataAmountError, 'max_continuous_fee'));
    },
  );
  test.each([
    [buyIntent, buyCall({ bound: 0n }), 'max_assets'],
    [buyIntent, buyCall({ bound: maxUint128 + 1n }), 'max_assets'],
    [buyAssetsIntent, buyCall({ name: buyAssets, target: 9n, bound: 0n }), 'min_units'],
    [buyAssetsIntent, buyCall({ name: buyAssets, target: 9n, bound: maxUint256 }), 'min_units'],
  ] as const)(
    'rejects a buy bound the builder never encodes under a slippage guard %#',
    (...[request, calldata, field]) => {
      expect(() =>
        verifyCalldata({ ...request, guard: { type: 'slippage', bps: 25 } }, [calldata]),
      ).toThrow(error(CalldataAmountError, field));
    },
  );
  test.each(fundings)('accepts the requested funding %o', (funding, data) => {
    const calldata = buyCall({ takerCallbackData: data });
    expect(verifyCalldata({ ...buyIntent, funding }, [calldata])).toMatchObject([
      { functionName: buyUnits, call: calldata },
    ]);
  });

  test.each([
    [buyIntent, buyCall({ bound: 8n, maxContinuousFee: maxUint256 }), buyUnits],
    [buyAssetsIntent, buyCall({ name: buyAssets, target: 9n, bound: 11n }), buyAssets],
    [{ ...buyIntent, maker }, buyCall({ fills: [] }), buyUnits],
    [{ ...buyIntent, guard: { type: 'slippage', bps: 25 } }, buyCall(), buyUnits],
  ] as const)('accepts the requested buy %#', (...[request, calldata, name]) => {
    expect(verifyCalldata(request, [calldata])).toMatchObject([
      { functionName: name, call: calldata },
    ]);
  });

  test('rejects a sell entrypoint for a buy and a buy entrypoint for a sell', () => {
    expect(() => verifyCalldata(buyIntent, [call()])).toThrow(error(CalldataCallError, 'function'));
    expect(() => verifyCalldata(intent, [buyCall()])).toThrow(error(CalldataCallError, 'function'));
  });

  test('rejects native value and the wrong bundle', () => {
    expect(() => verifyCalldata(buyIntent, [{ ...buyCall(), value: '1' }])).toThrow(
      error(CalldataAmountError, 'value'),
    );
    expect(() => verifyCalldata(buyIntent, [{ ...buyCall(), to: adapter }])).toThrow(
      error(CalldataTargetError, 'to'),
    );
  });

  test.each([
    [{ ...buyIntent, amount: { unit: 'all' } }, buyCall({ target: maxUint256 })],
    [buyIntent, buyCall({ target: 11n })],
    [buyIntent, buyCall({ name: buyAssets })],
  ] as const)('rejects the wrong target amount or unit %#', (request, calldata) => {
    expect(() =>
      // @ts-expect-error Exercise an unvalidated "all" buy.
      verifyCalldata(request, [calldata]),
    ).toThrow(error(CalldataAmountError, 'amount'));
  });

  test.each([
    [buyIntent, buyCall({ bound: 10n })],
    [buyAssetsIntent, buyCall({ name: buyAssets, target: 9n, bound: 9n })],
  ] as const)('rejects a weaker bound %#', (request, calldata) => {
    expect(() => verifyCalldata(request, [calldata])).toThrow(
      error(CalldataAmountError, 'guard.value'),
    );
  });

  test.each([
    [buyIntent, 'min_units'],
    [buyAssetsIntent, 'max_assets'],
    [buyIntent, 'min_assets'],
    [buyIntent, 'max_units'],
  ] as const)('rejects an unsupported guard %#', (request, type) => {
    const calldata = request === buyIntent ? buyCall() : buyCall({ name: buyAssets, target: 9n });
    expect(() =>
      // @ts-expect-error Exercise unvalidated request guards.
      verifyCalldata({ ...request, guard: { type, value: '10' } }, [calldata]),
    ).toThrow(error(CalldataUnsupportedError, 'guard.type'));
  });

  test.each([
    { ...sellFill, offer: { ...sellFill.offer, buy: true } },
    {
      ...sellFill,
      offer: { ...sellFill.offer, receiverIfMakerIsSeller: zeroAddress },
    },
    ...([account, adapter, vault] as const).map((excluded) => ({
      ...sellFill,
      offer: { ...sellFill.offer, maker: excluded },
    })),
  ])('rejects disallowed offer fills %#', (badFill) => {
    expect(() => verifyCalldata(buyIntent, [buyCall({ fills: [sellFill, badFill] })])).toThrow(
      error(CalldataCallError, 'offer_fills'),
    );
  });

  test.each([0n, maxUint256])('rejects the deadline %s', (invalid) => {
    expect(() => verifyCalldata(buyIntent, [buyCall({ deadline: invalid })])).toThrow(
      error(CalldataAmountError, 'deadline'),
    );
  });

  test.each([
    [{ type: 'idle' }, callback(adapter, '0x')],
    [
      { type: 'midnight_market', market_id: fundingMarketId },
      callback(otherAdapter, encodedFundingMarket),
    ],
    ...(
      [
        ['morpho_vault_v1_adapter', '0x'],
        ['morpho_market_v1_adapter', encodedParams],
        ['midnight_adapter', encodedFundingMarket],
      ] as const
    ).flatMap(([type, data]) =>
      (
        [
          [otherAdapter, vault],
          [zeroAddress, zeroAddress],
          [adapter, adapter],
        ] as const
      ).map(
        ([encoded, requested]) =>
          [
            {
              type,
              adapter: requested,
              market_id:
                type === 'morpho_market_v1_adapter' ? keccak256(encodedParams) : fundingMarketId,
            },
            callback(encoded, data),
          ] as const,
      ),
    ),
  ] as const)('rejects another funding adapter %#', (funding, data) => {
    expect(() =>
      verifyCalldata({ ...buyIntent, funding }, [buyCall({ takerCallbackData: data })]),
    ).toThrow(error(CalldataTargetError, 'funding.adapter'));
  });

  test.each([
    [{ type: 'idle' }, callback(zeroAddress, '0x00')],
    [{ type: 'morpho_vault_v1_adapter', adapter: otherAdapter }, callback(otherAdapter, '0x00')],
    [
      { type: 'midnight_market', market_id: fundingMarketId },
      callback(adapter, `${encodedFundingMarket}00`),
    ],
    [
      {
        type: 'morpho_market_v1_adapter',
        adapter: otherAdapter,
        market_id: keccak256(encodedParams),
      },
      callback(otherAdapter, encodedParams.slice(0, -2) as Hex),
    ],
  ] as const)('rejects malformed funding data %#', (funding, data) => {
    expect(() =>
      verifyCalldata({ ...buyIntent, funding }, [buyCall({ takerCallbackData: data })]),
    ).toThrow(error(CalldataDecodeError, 'funding.data'));
  });

  test.each([
    '0x',
    '0x1234',
    `${callback(zeroAddress, '0x')}00`,
    // The pre-deployment two-field encoding, which the deployed adapter's `buyerAssetsBound` misreads.
    encodeAbiParameters([{ type: 'address' }, { type: 'bytes' }], [adapter, encodedFundingMarket]),
  ] as const)('rejects a malformed taker callback %#', (data) => {
    expect(() => verifyCalldata(buyIntent, [buyCall({ takerCallbackData: data })])).toThrow(
      error(CalldataDecodeError, 'taker_callback_data'),
    );
  });

  test('error: CalldataUnsupportedError for a nonzero boundContract', () => {
    expect(() =>
      verifyCalldata(buyIntent, [
        buyCall({ takerCallbackData: callback(zeroAddress, '0x', otherAdapter) }),
      ]),
    ).toThrow(error(CalldataUnsupportedError, 'funding.bound_contract'));
  });

  test.each([
    [
      { type: 'midnight_market', market_id: MarketUtils.toId(market) },
      callback(adapter, encodedFundingMarket),
    ],
    [
      {
        type: 'midnight_adapter',
        adapter: otherAdapter,
        market_id: fundingMarketId,
      },
      callback(
        otherAdapter,
        encodeAbiParameters([midnightMarketAbi], [{ ...fundingMarket, chainId: 5n }]),
      ),
    ],
    [
      {
        type: 'morpho_market_v1_adapter',
        adapter: otherAdapter,
        market_id: fundingMarketId,
      },
      callback(otherAdapter, encodedParams),
    ],
  ] as const)('rejects another funding market %#', (funding, data) => {
    expect(() =>
      verifyCalldata({ ...buyIntent, funding }, [buyCall({ takerCallbackData: data })]),
    ).toThrow(error(CalldataTargetError, 'funding.market_id'));
  });

  test("rejects midnight_market funding from the order's own market", () => {
    expect(() =>
      verifyCalldata(
        {
          ...buyIntent,
          funding: {
            type: 'midnight_market',
            market_id: MarketUtils.toId(market),
          },
        },
        [
          buyCall({
            takerCallbackData: callback(
              adapter,
              encodeAbiParameters([midnightMarketAbi], [MarketUtils.toStruct(market)]),
            ),
          }),
        ],
      ),
    ).toThrow(error(CalldataUnsupportedError, 'funding.market_id'));
  });

  test.each([
    (() => {
      const other = {
        ...fundingMarket,
        loanToken: collateral as Address,
      };
      return [
        { type: 'midnight_market', market_id: MarketUtils.toId(other) },
        callback(adapter, encodeAbiParameters([midnightMarketAbi], [other])),
      ] as const;
    })(),
    (() => {
      const other = encodeAbiParameters(
        [marketParamsAbi],
        [{ ...marketParams, loanToken: collateral }],
      );
      return [
        {
          type: 'morpho_market_v1_adapter',
          adapter: otherAdapter,
          market_id: keccak256(other),
        },
        callback(otherAdapter, other),
      ] as const;
    })(),
  ])('rejects a funding market of another loan token %#', (funding, data) => {
    expect(() =>
      verifyCalldata({ ...buyIntent, funding }, [buyCall({ takerCallbackData: data })]),
    ).toThrow(error(CalldataTargetError, 'asset'));
  });

  test.each([undefined, { type: 'wallet' }])(
    'rejects a missing or unknown funding type %#',
    (funding) => {
      expect(() =>
        verifyCalldata(
          // @ts-expect-error Exercise an unvalidated funding source.
          { ...buyIntent, funding },
          [buyCall()],
        ),
      ).toThrow(error(CalldataUnsupportedError, 'funding.type'));
    },
  );
});
