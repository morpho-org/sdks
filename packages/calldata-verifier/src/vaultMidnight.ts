import type { ChainAddresses } from '@morpho-org/morpho-ts';

import {
  marketParamsAbi,
  midnightAdapterAbi,
  midnightAdapterRateRatifierV1Abi,
  midnightMarketAbi,
  vaultV2Abi,
} from '@morpho-org/morpho-ts/abis';
import {
  decodeAbiParameters,
  encodeAbiParameters,
  type Hex,
  keccak256,
  isHex,
  maxUint128,
  zeroAddress,
} from 'viem';

import type { CalldataCall, DecodedCalldataCall, VaultMidnightIntent } from './types.js';

import {
  checked,
  decode,
  isCallAddress,
  mainCall,
  requireTarget,
  sameAddress,
  sameHex,
  uint,
} from './checks.js';
import { CalldataAmountError, CalldataCallError, CalldataTargetError } from './errors.js';
import { requireMarket } from './midnight.js';
import { decodeExact, takerCallbackParams } from './midnightAdapter.js';
import { checkAdapterLeaves, decodePayload } from './midnightMakers.js';

type Lend = Extract<VaultMidnightIntent, { action: 'vault_v2.midnight_make_lend' }>;
type Context = { readonly calls: readonly CalldataCall[]; readonly chain: ChainAddresses };
const envelope = [{ type: 'address' }, { type: 'bytes' }] as const;

function unwrap(data: Hex, call: CalldataCall) {
  return decodeExact(data, {
    field: 'envelope',
    call,
    decode: (value) => decodeAbiParameters(envelope, value),
    encode: (args) => encodeAbiParameters(envelope, args),
  });
}

function checkFunding(intent: Lend, { call, data }: { call: CalldataCall; data: Hex }) {
  const [adapter, encoded, boundContract] = decodeExact(data, {
    field: 'funding',
    call,
    decode: (value) => decodeAbiParameters(takerCallbackParams, value),
    encode: (args) => encodeAbiParameters(takerCallbackParams, args),
  });
  if (!sameAddress(boundContract, zeroAddress)) {
    throw new CalldataTargetError('funding.bound_contract', call.id);
  }
  const { funding_source: funding } = intent;
  if (funding?.type === 'idle' && sameAddress(adapter, zeroAddress) && encoded === '0x') {
    return;
  }
  if (
    funding?.type !== 'variable_rate_market' ||
    sameAddress(adapter, zeroAddress) ||
    sameAddress(adapter, intent.adapter) ||
    !sameAddress(adapter, funding.adapter) ||
    !sameHex(keccak256(encoded), funding.market_id)
  ) {
    throw new CalldataTargetError('funding', call.id);
  }
  const [market] = decodeExact(encoded, {
    field: 'funding.data',
    call,
    decode: (value) => decodeAbiParameters([marketParamsAbi], value),
    encode: (args) => encodeAbiParameters([marketParamsAbi], args),
  });
  if (!sameAddress(market.loanToken, intent.asset)) {
    throw new CalldataTargetError('asset', call.id);
  }
}

// ABI arguments occupy whole words after the selector. A publication instead
// declares its compressed byte length after the one-byte version.
function withoutAttribution(call: CalldataCall, intent: VaultMidnightIntent): Hex {
  const { data } = call;
  if (!isHex(data) || data.length % 2 !== 0 || data.length < 12) {
    throw new CalldataCallError('data', call.id);
  }
  const bytes = (data.length - 2) / 2;
  const end =
    intent.action === 'vault_v2.midnight_make_lend'
      ? 5 + Number.parseInt(data.slice(4, 12), 16)
      : bytes - ((bytes - 4) % 32);
  const suffix = data.slice(2 + end * 2);
  const origin = intent.calldata_origin;
  if (
    end > bytes ||
    ![0, 16, 24].includes(suffix.length) ||
    (origin !== undefined && (suffix.length < 16 || !sameHex(origin, `0x${suffix.slice(8, 16)}`)))
  ) {
    throw new CalldataCallError('calldata_origin', call.id);
  }
  return data.slice(0, 2 + end * 2) as Hex;
}

function verifyLend(intent: Lend, { calls, chain }: Context) {
  const post = mainCall(calls, 3);
  const approve = calls.at(-2);
  const enable = calls.at(-3);
  const ratifier = chain.midnightAdapterRateRatifierV1;
  if (!approve || intent.is_sub_ratifier !== (enable === undefined)) {
    throw new CalldataCallError('calls', calls[0]?.id);
  }
  const result: DecodedCalldataCall[] = [];
  if (enable) {
    requireTarget(enable, intent.adapter);
    const decoded = decode(enable, { abi: midnightAdapterAbi, nested: true });
    if (
      decoded.functionName !== 'setIsSubRatifier' ||
      !sameAddress(decoded.args[0], ratifier) ||
      !decoded.args[1]
    ) {
      throw new CalldataCallError('sub_ratifier', enable.id);
    }
    result.push(checked(enable, decoded));
  }
  requireTarget(approve, ratifier);
  const approval = decode(approve, { abi: midnightAdapterRateRatifierV1Abi, nested: true });
  if (
    approval.functionName !== 'setIsRootRatified' ||
    !sameAddress(approval.args[0], intent.adapter) ||
    !approval.args[2] ||
    !sameAddress(approval.args[3], intent.account)
  ) {
    throw new CalldataCallError('approval', approve.id);
  }
  requireTarget(post, chain.midnightMempool);
  const cap = uint(intent.amount?.value, { field: 'amount', call: post });
  if (intent.amount.unit !== 'assets' || cap === 0n || cap > maxUint128) {
    throw new CalldataAmountError('amount', post.id);
  }
  const { offers } = intent;
  if (
    offers?.type !== 'rate' ||
    !Array.isArray(offers.entries) ||
    offers.entries.length === 0 ||
    offers.entries.length > 16 ||
    offers.entries.some((entry) => !entry?.tick)
  ) {
    throw new CalldataCallError('offers.entries', post.id);
  }
  const items = decodePayload(withoutAttribution(post, intent), {
    call: post,
    maxItems: offers.entries.length,
  }).map(({ offer, ratifierData }) => {
    const [subRatifier, inner] = unwrap(ratifierData, post);
    if (!sameAddress(subRatifier, ratifier)) {
      throw new CalldataTargetError('sub_ratifier', post.id);
    }
    return { offer, ratifierData: inner };
  });
  const data = items[0]?.offer.callbackData;
  if (items.length !== offers.entries.length || data === undefined) {
    throw new CalldataCallError('offers.entries', post.id);
  }
  items.forEach(({ offer }, index) => {
    if (
      BigInt(offer.tick) !==
      uint(offers.entries[index]?.tick ?? '', { field: 'offers.tick', call: post })
    ) {
      throw new CalldataAmountError('offers.tick', post.id);
    }
  });
  checkFunding(intent, { call: post, data });
  // The adapter is the maker. The sender was bound separately in the approval.
  checkAdapterLeaves(items, {
    intent: {
      ...intent,
      action: 'midnight.make_lend',
      account: intent.adapter,
      funding_source: undefined,
    },
    chain,
    call: post,
    root: approval.args[1],
    cap,
    asset: intent.asset,
    adapterCallbackData: data,
  });
  return [
    ...result,
    checked(approve, approval),
    checked(post, { functionName: 'post', args: [post.data] }),
  ];
}

function verify(intent: VaultMidnightIntent, context: Context) {
  const { calls, chain } = context;
  if (
    !isCallAddress(intent.adapter) ||
    sameAddress(intent.adapter, zeroAddress) ||
    !chain.midnightAdapterFactory ||
    !isCallAddress(intent.vault) ||
    sameAddress(intent.vault, zeroAddress)
  ) {
    throw new CalldataTargetError('adapter', calls[0]?.id);
  }
  for (const call of calls) {
    if (call.value !== '0') {
      throw new CalldataAmountError('value', call.id);
    }
  }
  if (intent.action === 'vault_v2.midnight_make_lend') {
    return verifyLend(intent, context);
  }
  const call = mainCall(calls, 1);
  if (intent.action === 'vault_v2.midnight_cancel') {
    requireTarget(call, intent.adapter);
    const decoded = decode(
      { ...call, data: withoutAttribution(call, intent) },
      { abi: midnightAdapterAbi, nested: true },
    );
    if (
      decoded.functionName !== 'setConsumed' ||
      !sameHex(decoded.args[0], intent.group) ||
      decoded.args[1] !== maxUint128
    ) {
      throw new CalldataCallError('group', call.id);
    }
    return [checked(call, decoded)];
  }
  requireTarget(call, intent.vault);
  const decoded = decode(
    { ...call, data: withoutAttribution(call, intent) },
    { abi: vaultV2Abi, nested: true },
  );
  if (decoded.functionName !== 'deallocate' || !sameAddress(decoded.args[0], intent.adapter)) {
    throw new CalldataCallError('adapter', call.id);
  }
  const [, data, units] = decoded.args;
  if (
    units === 0n ||
    units > maxUint128 ||
    units !== uint(intent.units, { field: 'units', call })
  ) {
    throw new CalldataAmountError('units', call.id);
  }
  const [market] = decodeExact(data, {
    field: 'market',
    call,
    decode: (value) => decodeAbiParameters([midnightMarketAbi], value),
    encode: (args) => encodeAbiParameters([midnightMarketAbi], args),
  });
  requireMarket(market, { intent, chain, call, id: intent.market_id });
  if (!sameAddress(market.loanToken, intent.asset)) {
    throw new CalldataTargetError('asset', call.id);
  }
  return [checked(call, decoded)];
}

/** Direct allocator calls, independent of the adapter market-order bundles. @internal */
export const vaultMidnightRules = {
  'vault_v2.midnight_deallocate': verify,
  'vault_v2.midnight_cancel': verify,
  'vault_v2.midnight_make_lend': verify,
};
