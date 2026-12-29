import { MarketUtils as BlueMarketUtils } from '@morpho-org/blue-sdk';
import { MarketUtils as MidnightMarketUtils } from '@morpho-org/midnight-sdk';
import { getChainAddresses, ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from '@morpho-org/morpho-ts';
import { midnightMarketAbi } from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  encodeAbiParameters,
  formatUnits,
  getAddress,
  isAddressEqual,
  maxUint96,
  maxUint128,
  maxUint256,
  zeroAddress,
} from 'viem';

/** One line of a summary, with its own parts indented below it. */
export interface Line {
  readonly text: string;
  readonly parts?: readonly Line[];
}

/** Morpho Blue market parameters, as decoded from calldata. */
export interface BlueMarket {
  readonly loanToken: Address;
  readonly collateralToken: Address;
  readonly oracle: Address;
  readonly irm: Address;
  readonly lltv: bigint;
}

/** Midnight market parameters, as decoded from calldata. */
export interface MidnightMarket {
  readonly chainId: bigint;
  readonly midnight: Address;
  readonly loanToken: Address;
  readonly collateralParams: readonly {
    readonly token: Address;
    readonly lltv: bigint;
    readonly liquidationCursor: bigint;
    readonly oracle: Address;
  }[];
  readonly maturity: bigint;
  readonly rcfThreshold: bigint;
  readonly enterGate: Address;
  readonly liquidatorGate: Address;
}

/** Last instant a JavaScript date can hold, in seconds. */
const MAX_DATE_SECONDS = 8_640_000_000_000n;

/** From this allowance on, the bundles' `TokenLib.forceApproveMax` treats an approval as unlimited. */
const UNLIMITED_ALLOWANCE = maxUint96 / 2n;

export function formatNumber(value: bigint) {
  if (value === maxUint256) {
    return 'maxUint256';
  }
  return value === maxUint128 ? 'maxUint128' : value.toString().replaceAll(/\B(?=(\d{3})+$)/g, ',');
}

/** A WAD-scaled share, as a percentage. */
export const formatWad = (value: bigint) =>
  value === maxUint256 ? 'maxUint256' : `${formatUnits(value, 16)}%`;

export function formatTime(seconds: bigint) {
  if (seconds === 0n || seconds > MAX_DATE_SECONDS) {
    return formatNumber(seconds);
  }
  const date = new Date(Number(seconds) * 1000).toISOString();
  return `${date.slice(0, 10)} ${date.slice(11, 19)} UTC (${seconds})`;
}

export const formatAmount = (value: bigint, token: string) =>
  `${formatNumber(value)} base units of ${token}`;

export const isUnlimited = (allowance: bigint) => allowance >= UNLIMITED_ALLOWANCE;

export function formatAllowance(value: bigint, token: string) {
  if (!isUnlimited(value)) {
    return `exactly ${formatAmount(value, token)}`;
  }
  return `**UNLIMITED** ${token}${value === maxUint256 ? '' : ` (${formatNumber(value)})`}`;
}

const registeredNames = (addresses: object): readonly (readonly [Address, string])[] =>
  Object.entries(addresses).flatMap(([name, value]: [string, unknown]) => {
    if (typeof value === 'string') {
      return [[value as Address, name] as const];
    }
    return value instanceof Object ? registeredNames(value) : [];
  });

/** The market's id, or its parameters when they can't make a market. */
function midnightMarketId(params: MidnightMarket) {
  try {
    return MidnightMarketUtils.toId(params);
  } catch {
    return `**INVALID MARKET** ${encodeAbiParameters([midnightMarketAbi], [params])}`;
  }
}

/**
 * Names the addresses and markets of one action. A name comes from the SDK's address registry, so an
 * address that isn't the registered one never gets its name; `legend` gives the full value of each.
 */
export function createNames({
  chainId,
  sender,
}: {
  readonly chainId: number;
  readonly sender: Address;
}) {
  const registered = [
    ...registeredNames(getChainAddresses(chainId)),
    [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, 'zeroExAllowanceHolder'] as const,
  ];
  const used = new Map<Address, string>();
  const markets = new Map<string, { readonly name: string; readonly parts: readonly Line[] }>();

  const nameOf = (address: Address) => {
    const name = registered.find(([known]) => isAddressEqual(known, address))?.[1];
    if (name !== undefined) {
      return `\`${name}\``;
    }
    const short = `\`${address.slice(0, 6)}…${address.slice(-4)}\``;
    return [...used.values()].includes(short) ? `\`${address}\`` : short;
  };

  const address = (value: Address) => {
    if (isAddressEqual(value, zeroAddress)) {
      return 'the zero address';
    }
    if (isAddressEqual(value, sender)) {
      return 'the account';
    }
    const checksummed = getAddress(value);
    const name = used.get(checksummed) ?? nameOf(checksummed);
    used.set(checksummed, name);
    return name;
  };

  const market = (kind: 'Blue' | 'Midnight', id: string, parts: () => readonly Line[]) => {
    const known = markets.get(id);
    if (known) {
      return known.name;
    }
    const count = [...markets.values()].filter(({ name }) => name.startsWith(kind)).length;
    const name = `${kind} market ${count + 1}`;
    markets.set(id, { name, parts: [{ text: `Id: \`${id}\`` }, ...parts()] });
    return name;
  };

  const blueMarket = (params: BlueMarket) =>
    market('Blue', BlueMarketUtils.getMarketId(params), () => [
      { text: `Loan token: ${address(params.loanToken)}` },
      { text: `Collateral token: ${address(params.collateralToken)}` },
      { text: `Oracle: ${address(params.oracle)}` },
      { text: `Interest rate model: ${address(params.irm)}` },
      { text: `LLTV: ${formatWad(params.lltv)}` },
    ]);

  const midnightMarket = (params: MidnightMarket) =>
    market('Midnight', midnightMarketId(params), () => [
      { text: `Chain: ${params.chainId}` },
      { text: `Midnight contract: ${address(params.midnight)}` },
      { text: `Loan token: ${address(params.loanToken)}` },
      ...params.collateralParams.map((collateral, index) => ({
        text: `Collateral ${index}: ${address(collateral.token)}, oracle ${address(collateral.oracle)}, LLTV ${formatWad(collateral.lltv)}, liquidation cursor ${formatWad(collateral.liquidationCursor)}`,
      })),
      { text: `Maturity: ${formatTime(params.maturity)}` },
      { text: `RCF threshold: ${formatNumber(params.rcfThreshold)}` },
      { text: `Enter gate: ${address(params.enterGate)}` },
      { text: `Liquidator gate: ${address(params.liquidatorGate)}` },
    ]);

  return {
    address,
    blueMarket,
    midnightMarket,
    /** The full value of every name used so far. */
    legend: () => ({
      addresses: [...used].map(([value, name]): Line => ({ text: `${name}: \`${value}\`` })),
      markets: [...markets.values()].map(({ name, parts }): Line => ({ text: name, parts })),
    }),
  };
}

export type Names = ReturnType<typeof createNames>;
