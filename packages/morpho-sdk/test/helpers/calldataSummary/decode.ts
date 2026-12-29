import {
  type IOffer,
  MAX_TICK,
  OfferUtils,
  Payload,
  PriceRatifierV1,
  RateRatifierV1,
  TickLib,
} from '@morpho-org/midnight-sdk';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { marketParamsAbi, midnightMarketAbi, midnightOfferAbi } from '@morpho-org/morpho-ts/abis';
import { gunzipSync } from 'node:zlib';
import {
  type Abi,
  type AbiFunction,
  type AbiParameter,
  type Address,
  concatHex,
  decodeAbiParameters,
  type DecodeAbiParametersReturnType,
  encodeAbiParameters,
  erc20Abi,
  formatUnits,
  type Hex,
  hexToNumber,
  isAddressEqual,
  keccak256,
  parseAbi,
  size,
  slice,
  toFunctionSelector,
  zeroAddress,
} from 'viem';

import {
  BundlesPermitKind,
  bundlesPermitParameters,
  zeroExAllowanceHolderAbi,
  zeroExSettlerAbi,
  zeroExSettlerBasicAbi,
  zeroExSettlerSelectAbi,
} from '../../../src/abis.js';
import {
  type BlueMarket,
  formatNumber,
  formatTime,
  formatWad,
  type Line,
  type MidnightMarket,
  type Names,
} from './names.js';

type Fields = Readonly<Record<string, unknown>>;

/** Arguments holding a unix time, by name. */
const TIMES = ['deadline', 'expiry', 'maturity', 'start', 'end', 'signatureDeadline'];

/** Arguments holding a WAD-scaled share, by name. */
const WADS = [
  'lltv',
  'maxLtv',
  'referralFeePct',
  'penalty',
  'incentiveAtStart',
  'incentiveAtEnd',
  'maxBuyerPrice',
  'minSellerPrice',
];

/**
 * The Settler action that pulls the sell token. The SDK reads its fixed-size head only, and 0x's
 * signature bytes after it are empty for AllowanceHolder swaps, so only the head is decoded.
 */
const settlerTransferFromHead = parseAbi([
  'struct TokenPermissions { address token; uint256 amount; }',
  'struct PermitTransferFrom { TokenPermissions permitted; uint256 nonce; uint256 deadline; }',
  'function TRANSFER_FROM(address recipient, PermitTransferFrom permit)',
]);
const SETTLER_TRANSFER_FROM = toFunctionSelector(
  'TRANSFER_FROM(address,((address,uint256),uint256,uint256),bytes)',
);

const settlerActionsAbi = [...zeroExSettlerBasicAbi, ...zeroExSettlerSelectAbi] as const;

/** Bytes a contract never reads, such as the analytics metadata the SDK appends. */
const ignoredBytes = (data: Hex) =>
  `Bytes after the end, which nothing onchain reads: ${size(data) <= 32 ? `\`${data}\`` : notDecoded(data)}`;

/** What a summary shows for bytes it can't read: a changed byte still changes the line. */
export const notDecoded = (data: Hex) =>
  `**NOT DECODED**, ${size(data)} bytes, ${
    size(data) <= 32 ? `\`${data}\`` : `keccak256 \`${keccak256(data)}\``
  }`;

/** A Midnight tick with the price it stands for, before the settlement fee. */
export const formatTick = (tick: bigint) =>
  `${tick} (${tick > MAX_TICK ? '**OUT OF RANGE**' : `price ${formatWad(TickLib.tickToPrice(tick))}`})`;

function isZero(value: unknown): boolean {
  if (value instanceof Object) {
    return Object.values(value).every(isZero);
  }
  return typeof value === 'string' ? /^0x0*$/.test(value) : !value;
}

const isTupleOf = (param: AbiParameter, abi: { readonly components: readonly AbiParameter[] }) =>
  'components' in param &&
  param.components.map(({ name }) => name).join() === abi.components.map(({ name }) => name).join();

/** Decodes ABI parameters, or returns `undefined` unless `data` is exactly their encoding. */
export function decodeExactly<const params extends readonly AbiParameter[]>(
  params: params,
  data: Hex,
): DecodeAbiParametersReturnType<params> | undefined {
  try {
    const values = decodeAbiParameters(params, data);
    return encodeAbiParameters(params as readonly AbiParameter[], values as readonly unknown[]) ===
      data.toLowerCase()
      ? values
      : undefined;
  } catch {
    return undefined;
  }
}

/** A function call read from calldata. */
export interface DecodedFunction {
  readonly name: string;
  readonly inputs: readonly AbiParameter[];
  readonly args: readonly unknown[];
  /** What the arguments leave out of the calldata, if anything. */
  readonly rest?: Line;
}

/** Decodes `data` as a call to a function of `abi`, or returns `undefined`. */
export function decodeFunction(abi: Abi, data: Hex): DecodedFunction | undefined {
  const selector = size(data) < 4 ? data : slice(data, 0, 4);
  const item = abi.find(
    (entry): entry is AbiFunction =>
      entry.type === 'function' && toFunctionSelector(entry) === selector,
  );
  if (!item) {
    return undefined;
  }
  try {
    const { name, inputs } = item;
    const args =
      inputs.length > 0 ? (decodeAbiParameters(inputs, slice(data, 4)) as readonly unknown[]) : [];
    const encoded = concatHex([selector, encodeAbiParameters(inputs, args)]);
    if (encoded === data) {
      return { name, inputs, args };
    }
    const rest = data.startsWith(encoded)
      ? ignoredBytes(slice(data, size(encoded)))
      : `The calldata isn't the standard encoding of these arguments: ${notDecoded(data)}`;
    return { name, inputs, args, rest: { text: rest } };
  } catch {
    return undefined;
  }
}

/** Reads a function's arguments as lines, by the names its ABI gives them. */
export function createReader(names: Names, chainId: number) {
  const describeFunction = ({ inputs, args, rest }: DecodedFunction): readonly Line[] => [
    ...fieldsOf(inputs, args),
    ...(rest ? [rest] : []),
  ];

  function fieldsOf(inputs: readonly AbiParameter[], values: readonly unknown[]) {
    const siblings = Object.fromEntries(inputs.map(({ name }, index) => [name, values[index]]));
    return inputs.map((param, index) => field(param, values[index], siblings));
  }

  function field(param: AbiParameter, value: unknown, siblings: Fields): Line {
    const { text, parts } = read(param, value, siblings);
    return { text: `${param.name || '(unnamed)'}: ${text}`, ...(parts && { parts }) };
  }

  function read(param: AbiParameter, value: unknown, siblings: Fields): Line {
    if (Array.isArray(value) && param.type.endsWith(']')) {
      const element = { ...param, type: param.type.replace(/\[\d*\]$/, '') };
      return value.length === 0
        ? { text: 'none' }
        : {
            text: `${value.length}`,
            parts: value.map((entry, index) => {
              const line = read(element, entry, siblings);
              return { ...line, text: `${index + 1}: ${line.text}` };
            }),
          };
    }
    if ('components' in param) {
      return readTuple(param, value);
    }
    switch (param.type) {
      case 'address':
        return { text: names.address(value as Address) };
      case 'bytes':
        return readBytes(param.name ?? '', value as Hex, siblings);
      case 'bool':
        return { text: value ? 'yes' : 'no' };
      case 'bytes32':
      case 'string':
        return { text: `\`${value as string}\`` };
      default:
        return { text: readNumber(param.name ?? '', BigInt(value as bigint | number)) };
    }
  }

  function readTuple(
    param: AbiParameter & { readonly components: readonly AbiParameter[] },
    value: unknown,
  ): Line {
    if (isZero(value)) {
      return { text: 'empty, every field is zero' };
    }
    if (isTupleOf(param, marketParamsAbi)) {
      return { text: names.blueMarket(value as BlueMarket) };
    }
    if (isTupleOf(param, midnightMarketAbi)) {
      return { text: names.midnightMarket(value as MidnightMarket) };
    }
    const values = param.components.map(({ name }) => (value as Fields)[name ?? '']);
    return { text: 'struct', parts: fieldsOf(param.components, values) };
  }

  function readNumber(name: string, value: bigint) {
    if (TIMES.includes(name)) {
      return formatTime(value);
    }
    if (WADS.includes(name)) {
      return formatWad(value);
    }
    if (name.endsWith('E27')) {
      return `${formatUnits(value, 27)} assets per share`;
    }
    switch (name) {
      case 'ppm':
        return `${formatNumber(value)} (${formatUnits(value, 4)}%)`;
      case 'tick':
        return formatTick(value);
      case 'kind':
        return (
          Object.entries(BundlesPermitKind).find(([, kind]) => BigInt(kind) === value)?.[0] ??
          `**UNKNOWN** kind ${value}`
        );
      case 'v':
        return value.toString();
      default:
        return formatNumber(value);
    }
  }

  function readBytes(name: string, data: Hex, siblings: Fields): Line {
    if (data === '0x') {
      return { text: 'empty' };
    }
    return readers[name]?.(data, siblings) ?? { text: notDecoded(data) };
  }

  const nested = (abi: Abi, data: Hex): Line | undefined => {
    const decoded = decodeFunction(abi, data);
    return decoded && { text: `\`${decoded.name}\``, parts: describeFunction(decoded) };
  };

  function readSettlerAction(data: Hex): Line | undefined {
    if (data.startsWith(SETTLER_TRANSFER_FROM)) {
      const [{ inputs }] = settlerTransferFromHead;
      const head = slice(data, 4, 4 + 5 * 32);
      const args = decodeExactly(inputs, head);
      if (!args) {
        return undefined;
      }
      return {
        text: '`TRANSFER_FROM`',
        parts: [
          ...fieldsOf(inputs, args),
          { text: `sig: ${notDecoded(slice(data, 4 + size(head)))}` },
        ],
      };
    }
    return nested(settlerActionsAbi, data);
  }

  const readMarket = (data: Hex): Line | undefined => {
    const blue = decodeExactly([marketParamsAbi], data);
    if (blue) {
      return { text: names.blueMarket(blue[0]) };
    }
    const midnight = decodeExactly([midnightMarketAbi], data);
    return midnight && { text: names.midnightMarket(midnight[0]) };
  };

  /** Where a Midnight adapter takes the assets of a buy: `(adapter, data, zero address)`. */
  const readAdapterFunding = (data: Hex): Line | undefined => {
    const funding = decodeExactly(
      [{ type: 'address' }, { type: 'bytes' }, { type: 'address' }],
      data,
    );
    if (!funding) {
      return undefined;
    }
    const [adapter, source, last] = funding;
    const from =
      isAddressEqual(adapter, zeroAddress) && source === '0x'
        ? "the vault's idle assets"
        : `adapter ${names.address(adapter)}, ${(readMarket(source) ?? { text: notDecoded(source) }).text}`;
    return {
      text: isAddressEqual(last, zeroAddress)
        ? `funded by ${from}`
        : `funded by ${from}, third word ${names.address(last)}`,
    };
  };

  function readRatifierData(offer: IOffer, data: Hex): Line | undefined {
    const proof = decodeRatifierData(chainId, { offer, data });
    if (!proof) {
      return undefined;
    }
    const { ratifier, decoded, isProof } = proof;
    const through = isAddressEqual(ratifier, offer.ratifier)
      ? ''
      : `through ${names.address(ratifier)}, `;
    return {
      text: `${through}${isProof ? 'proves' : '**DOES NOT PROVE**'} the offer is under this root`,
      parts: [
        { text: `root: \`${decoded.root}\`` },
        { text: `leafIndex: ${decoded.leafIndex}` },
        { text: `proof: ${decoded.proof.map((hash) => `\`${hash}\``).join(', ') || 'none'}` },
        ...('rate' in decoded
          ? [{ text: `rate per second: ${formatWad(decoded.rate as bigint)}` }]
          : []),
        { text: `allowedTaker: ${takerOf(decoded.allowedTaker)}` },
      ],
    };
  }

  const takerOf = (taker: Address) =>
    isAddressEqual(taker, zeroAddress) ? 'anyone' : names.address(taker);

  const readers: Readonly<Record<string, (data: Hex, siblings: Fields) => Line | undefined>> = {
    swapData: (data) => nested(zeroExAllowanceHolderAbi, data),
    actions: readSettlerAction,
    candidates: readSettlerAction,
    callbackData: (data) => readMarket(data) ?? readAdapterFunding(data),
    takerCallbackData: readAdapterFunding,
    ratifierData: (data, { offer }) => readRatifierData(offer as IOffer, data),
    payload: readPayload,
    data: (data, siblings) => {
      if ('kind' in siblings) {
        const params = (
          bundlesPermitParameters as Readonly<Record<number, readonly AbiParameter[]>>
        )[siblings.kind as number];
        const permit = params && decodeExactly(params, data);
        return params && permit && { text: 'permit', parts: fieldsOf(params, permit) };
      }
      if ('operator' in siblings) {
        return nested(zeroExSettlerAbi, data);
      }
      return 'pool' in siblings ? nested(erc20Abi, data) : readMarket(data);
    },
  };

  function readPayload(payload: Hex): Line | undefined {
    const items = decodePayload(payload);
    const end = items && 5 + hexToNumber(slice(payload, 1, 5));
    return (
      items && {
        text: `${items.length} offer(s) published`,
        parts: [
          ...items.map((item, index) => ({
            text: `Offer ${index + 1}`,
            parts: fieldsOf(
              [
                { ...midnightOfferAbi, name: 'offer' },
                { name: 'ratifierData', type: 'bytes' },
              ],
              [OfferUtils.toStruct({ offer: item.offer }), item.ratifierData],
            ),
          })),
          // A gzip header can change without changing the offers it carries.
          { text: `Hash of the compressed bytes: \`${keccak256(payload)}\`` },
          ...(size(payload) > end! ? [{ text: ignoredBytes(slice(payload, end)) }] : []),
        ],
      }
    );
  }

  return { describeFunction, fieldsOf, readPayload };
}

interface RatifierProof {
  /** The ratifier that checks it, which isn't the offer's own when a Vault V2 adapter defers. */
  readonly ratifier: Address;
  readonly decoded: ReturnType<
    typeof RateRatifierV1.decodeRatifierData | typeof PriceRatifierV1.decodeRatifierData
  >;
  /** Whether it proves that the offer is under its own root. */
  readonly isProof: boolean;
}

/**
 * The proof a taker submits with an offer, and the ratifier that checks it, or `undefined` when it
 * can't be decoded.
 */
export function decodeRatifierData(
  chainId: number,
  {
    offer,
    data,
    reader = offer.ratifier,
  }: { readonly offer: IOffer; readonly data: Hex; readonly reader?: Address },
): RatifierProof | undefined {
  const registry = getChainAddresses(chainId);
  const found = (
    [
      [registry.rateRatifierV1, RateRatifierV1],
      [registry.midnightAdapterRateRatifierV1, RateRatifierV1],
      [registry.priceRatifierV1, PriceRatifierV1],
      [registry.midnightAdapterPriceRatifierV1, PriceRatifierV1],
    ] as const
  ).find(([address]) => address !== undefined && isAddressEqual(address, reader))?.[1];
  if (!found) {
    // A Vault V2 adapter is its own offers' ratifier and wraps the data of the one it defers to.
    const wrapped =
      reader === offer.ratifier && decodeExactly([{ type: 'address' }, { type: 'bytes' }], data);
    return wrapped
      ? decodeRatifierData(chainId, { offer, data: wrapped[1], reader: wrapped[0] })
      : undefined;
  }
  try {
    const decoded = found.decodeRatifierData(data);
    let isProof = true;
    try {
      found.verifyRatifierData({ offer, ratifierData: data });
    } catch {
      isProof = false;
    }
    return { ratifier: reader, decoded, isProof };
  } catch {
    return undefined;
  }
}

/** The offers a Midnight publication carries, or `undefined` when it can't be decoded. */
export function decodePayload(payload: Hex) {
  try {
    return Payload.decodeSync(payload, {
      gunzip: (compressed, maxBytes) => gunzipSync(compressed, { maxOutputLength: maxBytes }),
    });
  } catch {
    return undefined;
  }
}

export type Reader = ReturnType<typeof createReader>;
