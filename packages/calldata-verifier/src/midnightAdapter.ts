import type { ChainAddresses } from '@morpho-org/morpho-ts';

import { MAX_SETTLEMENT_FEES, MAX_TICK, TickLib } from '@morpho-org/midnight-sdk';
import { midnightAdapterBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { marketParamsAbi, midnightMarketAbi } from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  decodeAbiParameters,
  encodeAbiParameters,
  getAbiItem,
  type Hex,
  keccak256,
  maxUint256,
  toFunctionSelector,
  zeroAddress,
} from 'viem';

import type { CalldataCall, MidnightAdapterBuyIntent, MidnightAdapterSellIntent } from './types.js';

import { checked, decode, mainCall, requireTarget, sameAddress, sameHex, uint } from './checks.js';
import {
  CalldataAmountError,
  CalldataCallError,
  CalldataDecodeError,
  CalldataTargetError,
  CalldataUnsupportedError,
} from './errors.js';
import { checkOfferFills, checkTargetAmount, requireGroup, requireMarket } from './midnight.js';

type Chain = {
  readonly calls: readonly CalldataCall[];
  readonly chain: ChainAddresses;
};
type Side = 'buy' | 'sell';
type Market = Parameters<typeof requireMarket>[0];

const sellWithUnits = 'midnightAdapterBundlesV1SellWithUnitsTarget';
const sellAbi = [
  getAbiItem({ abi: midnightAdapterBundlesV1Abi, name: sellWithUnits }),
  getAbiItem({
    abi: midnightAdapterBundlesV1Abi,
    name: 'midnightAdapterBundlesV1SellWithAssetsTarget',
  }),
] as const;
const buyWithUnits = 'midnightAdapterBundlesV1BuyWithUnitsTarget';
const buyAbi = [
  getAbiItem({ abi: midnightAdapterBundlesV1Abi, name: buyWithUnits }),
  getAbiItem({
    abi: midnightAdapterBundlesV1Abi,
    name: 'midnightAdapterBundlesV1BuyWithAssetsTarget',
  }),
] as const;
const selectors = {
  sell: new Set<string>(sellAbi.map((item) => toFunctionSelector(item))),
  buy: new Set<string>(buyAbi.map((item) => toFunctionSelector(item))),
};
const guards = { sell: 'min_price', buy: 'max_price' } as const;
const maxSettlementFee = MAX_SETTLEMENT_FEES.reduce((a, b) => (a > b ? a : b));
const WAD = 10n ** 18n;
/** Adapter callback funding and optional bound contract. @internal */
export const takerCallbackParams = [
  { type: 'address' },
  { type: 'bytes' },
  { type: 'address' },
] as const;

/**
 * Checks the encoded average price limit and accepted shortfall. A price outside `(0, WAD]` is one the SDK builder never
 * encodes and leaves the order without price protection, since a unit trades for at most one asset. Without
 * `max_unfilled` the order must fill its whole target.
 */
function checkFillLimits(
  intent: MidnightAdapterSellIntent | MidnightAdapterBuyIntent,
  {
    side,
    order: { target, maxUnfilled, price },
    call,
  }: {
    readonly side: Side;
    readonly order: {
      readonly target: bigint;
      readonly maxUnfilled: bigint;
      readonly price: bigint;
    };
    readonly call: CalldataCall;
  },
) {
  const guardType = guards[side];
  if (intent.guard?.type !== guardType) {
    throw new CalldataUnsupportedError('guard.type', call.id);
  }
  if (price === 0n || price > WAD) {
    throw new CalldataAmountError(guardType, call.id);
  }
  const requested = uint(intent.guard.value, { field: 'guard.value', call });
  if (
    requested === 0n ||
    requested > WAD ||
    (side === 'sell' ? price < requested : price > requested)
  ) {
    throw new CalldataAmountError('guard.value', call.id);
  }
  const allowed =
    intent.max_unfilled === undefined
      ? 0n
      : uint(intent.max_unfilled, { field: 'max_unfilled', call });
  // A shortfall as large as the target would let the order succeed without filling anything.
  if (maxUnfilled > allowed || maxUnfilled >= target) {
    throw new CalldataAmountError('max_unfilled', call.id);
  }
}

/** Returns the bundle call after checking its target, value and selector, before decoding it. */
function orderCall(side: Side, { calls, chain }: Chain) {
  const call = mainCall(calls, 1);
  requireTarget(call, chain.bundles?.midnightAdapterBundlesV1);
  if (call.value !== '0') {
    throw new CalldataAmountError('value', call.id);
  }
  if (typeof call.data !== 'string' || !/^0x[0-9a-f]{8}/i.test(call.data)) {
    throw new CalldataDecodeError('data', call.id);
  }
  if (!selectors[side].has(call.data.slice(0, 10).toLowerCase())) {
    throw new CalldataCallError('function', call.id);
  }
  return call;
}

/** Checks an order's adapter, market, target, guard, offer fills and deadline. */
function checkOrder(
  intent: MidnightAdapterSellIntent | MidnightAdapterBuyIntent,
  {
    side,
    unit,
    call,
    chain,
    order,
  }: {
    readonly side: Side;
    readonly unit: 'assets' | 'units';
    readonly call: CalldataCall;
    readonly chain: ChainAddresses;
    readonly order: {
      readonly adapter: Address;
      readonly market: Market;
      readonly target: bigint;
      readonly maxUnfilled: bigint;
      readonly price: bigint;
      readonly fills: Parameters<typeof checkOfferFills>[0];
      readonly deadline: bigint;
    };
  },
) {
  const { adapter, market, target } = order;
  if (intent.vault === undefined) {
    throw new CalldataTargetError('vault', call.id);
  }
  if (
    !sameAddress(adapter, intent.adapter) ||
    sameAddress(adapter, zeroAddress) ||
    sameAddress(adapter, intent.account)
  ) {
    throw new CalldataTargetError('adapter', call.id);
  }
  const context = { intent, chain, call, id: intent.market_id };
  requireMarket(market, context);
  if (!sameAddress(market.loanToken, intent.asset)) {
    throw new CalldataTargetError('asset', call.id);
  }
  checkTargetAmount(intent.amount, { unit, target, call });
  checkFillLimits(intent, { side, order, call });
  requireGroup(intent.group, call);
  checkOfferFills(order.fills, {
    ...context,
    buy: side === 'sell',
    excludedMakers: [intent.account, adapter, intent.vault],
    take: intent,
  });
  // The bundle averages the floor with credit withdrawn at par, so a cheap offer could still fill after a repayment.
  if (
    side === 'sell' &&
    order.fills.some(
      ({ offer }) =>
        offer.tick > MAX_TICK || TickLib.tickToPrice(offer.tick) < order.price + maxSettlementFee,
    )
  ) {
    throw new CalldataAmountError('offer_fills.tick', call.id);
  }
  if (order.deadline === 0n || order.deadline === maxUint256) {
    throw new CalldataAmountError('deadline', call.id);
  }
}

function verifyAdapterSell(intent: MidnightAdapterSellIntent, params: Chain) {
  const call = orderCall('sell', params);
  const decoded = decode(call, { abi: sellAbi });
  const [adapter, market, target, maxUnfilled, price, fills, deadline] = decoded.args;
  checkOrder(intent, {
    side: 'sell',
    unit: decoded.functionName === sellWithUnits ? 'units' : 'assets',
    call,
    chain: params.chain,
    order: { adapter, market, target, maxUnfilled, price, fills, deadline },
  });
  return [checked(call, decoded)];
}

/** Decodes ABI-encoded `data` and requires it to be the canonical encoding of the decoded values. */
/** Decode canonical nested ABI parameters. @internal */
export function decodeExact<T>(
  data: Hex,
  {
    field,
    call,
    decode: decodeData,
    encode,
  }: {
    readonly field: string;
    readonly call: CalldataCall;
    readonly decode: (data: Hex) => T;
    readonly encode: (values: T) => Hex;
  },
): T {
  let values: T;
  try {
    values = decodeData(data);
  } catch (cause) {
    throw new CalldataDecodeError(field, { callId: call.id, cause });
  }
  if (encode(values).toLowerCase() !== data.toLowerCase()) {
    throw new CalldataDecodeError(field, call.id);
  }
  return values;
}

/** Checks the `abi.encode(market)` funding data of a Midnight funding source. */
function checkMidnightFunding(
  data: Hex,
  {
    intent,
    chain,
    call,
  }: {
    readonly intent: MidnightAdapterBuyIntent & {
      readonly funding: { readonly market_id: Hex };
    };
    readonly chain: ChainAddresses;
    readonly call: CalldataCall;
  },
) {
  const [market] = decodeExact(data, {
    field: 'funding.data',
    call,
    decode: (encoded) => decodeAbiParameters([midnightMarketAbi], encoded),
    encode: (values) => encodeAbiParameters([midnightMarketAbi], values),
  });
  try {
    requireMarket(market, {
      intent,
      chain,
      call,
      id: intent.funding.market_id,
    });
  } catch (cause) {
    throw new CalldataTargetError('funding.market_id', {
      callId: call.id,
      cause,
    });
  }
  if (!sameAddress(market.loanToken, intent.asset)) {
    throw new CalldataTargetError('asset', call.id);
  }
}

/** Requires the decoded funding address to be the requested adapter, which must not be the zero or order adapter. */
function requireFundingAdapter(
  fundingAdapter: Address,
  {
    requested,
    adapter,
    call,
  }: {
    readonly requested: Address;
    readonly adapter: Address;
    readonly call: CalldataCall;
  },
) {
  if (
    !sameAddress(fundingAdapter, requested) ||
    sameAddress(fundingAdapter, zeroAddress) ||
    sameAddress(fundingAdapter, adapter)
  ) {
    throw new CalldataTargetError('funding.adapter', call.id);
  }
}

/**
 * Matches one offer's `takerCallbackData = abi.encode(fundingAdapter, fundingData, boundContract)` against the requested funding
 * source, with `boundContract` the zero address as the SDK builder encodes it. It
 * cannot show that a funding adapter belongs to the vault or is of the requested kind: the vault's `deallocate`
 * reverts onchain for an address that is not one of its adapters.
 */
function checkFunding(
  intent: MidnightAdapterBuyIntent,
  {
    adapter,
    takerCallbackData,
    call,
    chain,
  }: {
    readonly adapter: Address;
    readonly takerCallbackData: Hex;
    readonly call: CalldataCall;
    readonly chain: ChainAddresses;
  },
) {
  const [fundingAdapter, fundingData, boundContract] = decodeExact(takerCallbackData, {
    field: 'taker_callback_data',
    call,
    decode: (data) => decodeAbiParameters(takerCallbackParams, data),
    encode: (values) => encodeAbiParameters(takerCallbackParams, values),
  });
  if (!sameAddress(boundContract, zeroAddress)) {
    throw new CalldataUnsupportedError('funding.bound_contract', call.id);
  }
  const { funding } = intent;
  switch (funding?.type) {
    case 'idle':
      if (!sameAddress(fundingAdapter, zeroAddress)) {
        throw new CalldataTargetError('funding.adapter', call.id);
      }
      if (fundingData !== '0x') {
        throw new CalldataDecodeError('funding.data', call.id);
      }
      return;
    case 'midnight_market':
      if (!sameAddress(fundingAdapter, adapter)) {
        throw new CalldataTargetError('funding.adapter', call.id);
      }
      checkMidnightFunding(fundingData, {
        intent: { ...intent, funding },
        chain,
        call,
      });
      if (funding.market_id.toLowerCase() === intent.market_id.toLowerCase()) {
        throw new CalldataUnsupportedError('funding.market_id', call.id);
      }
      return;
    case 'midnight_adapter':
      requireFundingAdapter(fundingAdapter, {
        requested: funding.adapter,
        adapter,
        call,
      });
      checkMidnightFunding(fundingData, {
        intent: { ...intent, funding },
        chain,
        call,
      });
      return;
    case 'morpho_market_v1_adapter': {
      requireFundingAdapter(fundingAdapter, {
        requested: funding.adapter,
        adapter,
        call,
      });
      const [marketParams] = decodeExact(fundingData, {
        field: 'funding.data',
        call,
        decode: (data) => decodeAbiParameters([marketParamsAbi], data),
        encode: (values) => encodeAbiParameters([marketParamsAbi], values),
      });
      if (!sameHex(keccak256(fundingData), funding.market_id)) {
        throw new CalldataTargetError('funding.market_id', call.id);
      }
      if (!sameAddress(marketParams.loanToken, intent.asset)) {
        throw new CalldataTargetError('asset', call.id);
      }
      return;
    }
    case 'morpho_vault_v1_adapter':
      requireFundingAdapter(fundingAdapter, {
        requested: funding.adapter,
        adapter,
        call,
      });
      if (fundingData !== '0x') {
        throw new CalldataDecodeError('funding.data', call.id);
      }
      return;
    default:
      throw new CalldataUnsupportedError('funding.type', call.id);
  }
}

function verifyAdapterBuy(intent: MidnightAdapterBuyIntent, params: Chain) {
  const call = orderCall('buy', params);
  const decoded = decode(call, { abi: buyAbi });
  const [
    adapter,
    market,
    target,
    maxUnfilled,
    price,
    fills,
    takerCallbackData,
    maxContinuousFee,
    deadline,
  ] = decoded.args;
  if (intent.amount?.unit !== 'assets' && intent.amount?.unit !== 'units') {
    throw new CalldataAmountError('amount', call.id);
  }
  checkOrder(intent, {
    side: 'buy',
    unit: decoded.functionName === buyWithUnits ? 'units' : 'assets',
    call,
    chain: params.chain,
    order: { adapter, market, target, maxUnfilled, price, fills, deadline },
  });
  // An order without offers would carry no funding source to check, and the bundle requires one per offer.
  if (fills.length === 0) {
    throw new CalldataCallError('offer_fills', call.id);
  }
  if (takerCallbackData.length !== fills.length) {
    throw new CalldataCallError('taker_callback_data', call.id);
  }
  for (const data of takerCallbackData) {
    checkFunding(intent, { adapter, takerCallbackData: data, call, chain: params.chain });
  }
  if (maxContinuousFee > uint(intent.max_continuous_fee, { field: 'max_continuous_fee', call })) {
    throw new CalldataAmountError('max_continuous_fee', call.id);
  }
  return [checked(call, decoded)];
}

/**
 * @internal
 */
export const midnightAdapterRules = {
  'vault_v2.midnight_adapter_buy': verifyAdapterBuy,
  'vault_v2.midnight_adapter_sell': verifyAdapterSell,
};
