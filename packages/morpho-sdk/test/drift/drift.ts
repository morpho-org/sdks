import type { MarketParams } from '@morpho-org/blue-sdk';
import type { AnvilTestClient } from '@morpho-org/test';

import { MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import {
  type Address,
  BaseError,
  decodeErrorResult,
  type Hex,
  isHex,
  parseUnits,
  toFunctionSelector,
} from 'viem';
import { expect } from 'vitest';

import { blueOracleAbi } from '../../src/abis.js';

/** Account whose trades move a market between a transaction's build and its execution. */
export const mover: Address = '0x7777777777777777777777777777777777777777';

/** Converts a percentage such as `'0.34'` to a WAD-scaled fraction. */
export const pct = (value: `${number}`) => parseUnits(value, 16);

export const readOraclePrice = (client: AnvilTestClient, oracle: Address) =>
  client.readContract({ address: oracle, abi: blueOracleAbi, functionName: 'price' });

/** Replaces `oracle` with one whose `price()` always returns `price`. */
export const setOraclePrice = (
  client: AnvilTestClient,
  { oracle, price }: { readonly oracle: Address; readonly price: bigint },
) =>
  client.setCode({
    address: oracle,
    bytecode: `0x7f${price.toString(16).padStart(64, '0')}60005260206000f3`,
  });

/** Lowers the price `oracle` returns by the WAD-scaled fraction `drop`. */
export const dropOraclePrice = async (
  client: AnvilTestClient,
  { oracle, drop }: { readonly oracle: Address; readonly drop: bigint },
) =>
  setOraclePrice(client, {
    oracle,
    price: MathLib.wMulDown(await readOraclePrice(client, oracle), MathLib.WAD - drop),
  });

/** Funds `mover` and borrows from `market` until `liquidity` loan assets are left, which raises its rate. */
export const drainLiquidity = async (
  client: AnvilTestClient,
  { market, liquidity }: { readonly market: MarketParams; readonly liquidity: bigint },
) => {
  const blue = getChainAddress(client.chain.id, 'blue');
  const [totalSupplyAssets, , totalBorrowAssets] = await client.readContract({
    address: blue,
    abi: blueAbi,
    functionName: 'market',
    args: [market.id],
  });
  const borrowAssets = totalSupplyAssets - totalBorrowAssets - liquidity;
  const price = await readOraclePrice(client, market.oracle);
  const collateralAssets = MathLib.mulDivUp(borrowAssets * 4n, ORACLE_PRICE_SCALE, price);
  await client.impersonateAccount({ address: mover });
  await client.setBalance({ address: mover, value: parseUnits('1', 18) });
  await client.deal({ erc20: market.collateralToken, account: mover, amount: collateralAssets });
  await client.approve({
    account: mover,
    address: market.collateralToken,
    args: [blue, collateralAssets],
  });
  await client.writeContract({
    account: mover,
    address: blue,
    abi: blueAbi,
    functionName: 'supplyCollateral',
    args: [market, collateralAssets, mover, '0x'],
  });
  await client.writeContract({
    account: mover,
    address: blue,
    abi: blueAbi,
    functionName: 'borrow',
    args: [market, borrowAssets, 0n, mover, mover],
  });
};

/** Mines a block at `timestamp`, so interest accrues until then. */
export const warpTo = async (client: AnvilTestClient, timestamp: bigint) => {
  await client.setNextBlockTimestamp({ timestamp });
  await client.mine({ blocks: 1 });
};

const getRevertData = (error: unknown): Hex | undefined => {
  if (!(error instanceof BaseError)) {
    return undefined;
  }
  let data: Hex | undefined;
  error.walk((cause) => {
    const candidate = (cause as { data?: unknown }).data;
    if (data === undefined && isHex(candidate)) {
      data = candidate;
    }
    return false;
  });
  return data;
};

/** Reads Solidity's built-in `Error(string)` and `Panic(uint256)`; any other custom error stays a selector. */
const formatRevert = (data: Hex) => {
  if (data.startsWith('0x08c379a0')) {
    return decodeErrorResult({ abi: [], data }).args?.[0];
  }
  return data.startsWith('0x4e487b71')
    ? `Panic(${decodeErrorResult({ abi: [], data }).args?.[0]})`
    : data;
};

/**
 * Expects `tx` to revert with exactly `error`: a custom error's signature such as `LtvExceeded()`, or the reason
 * string of a contract that has no custom errors, such as Morpho Blue's `insufficient liquidity`,
 * or `Panic(17)` for an arithmetic underflow.
 */
export const expectRevert = async (
  client: AnvilTestClient,
  {
    tx,
    error,
  }: {
    readonly tx: { readonly to: Address; readonly data: Hex; readonly value: bigint };
    readonly error: string;
  },
) => {
  const data = getRevertData(
    await client.call({ ...tx, account: client.account }).then(
      () => undefined,
      (cause: unknown) => cause,
    ),
  );
  if (data === undefined) {
    throw new Error(`Expected a revert with ${error}, but the call returned no revert data`);
  }
  expect(formatRevert(data)).toBe(error.endsWith('()') ? toFunctionSelector(error) : error);
  await expect(client.sendTransaction(tx)).rejects.toThrow();
};
