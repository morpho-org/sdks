import type { AnvilTestClient } from '@morpho-org/test';

import { type Address, encodeFunctionData, erc20Abi, getAddress, parseAbi } from 'viem';

import type { RecordedZeroExRoute } from './zeroExRecordedRoutes.js';

import { sendInNextBlockAs } from '../helpers/zeroExLeverageFork.js';
import { readZeroExRegistryResponse, zeroExRegistryRecording } from './zeroExRegistryQuotes.js';

const readMovedPool = readZeroExRegistryResponse;

/** Taker, recipient and txOrigin of the mover quotes: an account unrelated to the leverage user. */
const zeroExPoolMover: Address = zeroExRegistryRecording.mover;

/**
 * Base quote pairs for S-29, from the recordings of `zeroExRegistryQuotes.ts`: fetched with every source but
 * Uniswap_V3 excluded (slippagePpm 5000), so each mover fills from the pool its user quote fills from. Executed first
 * on the Base leverage fork, the mover moves that pool past the user quote's slippage. The user quotes take the
 * registry's deployed bundle as taker and the recording's user as txOrigin.
 */
export const zeroExMovedPoolQuotes = {
  /** Exact output of 0.05 WETH for USDC, and a 1,500,000 USDC sell for WETH that raises its price. */
  lever: {
    user: readMovedPool('b-s29-lever-user'),
    mover: readMovedPool('b-s29-lever-mover'),
  },
  /** Exact input of 0.05 WETH for USDC, and a 2,000 WETH sell that lowers its price. */
  delever: {
    user: readMovedPool('b-s29-delever-user'),
    mover: readMovedPool('b-s29-delever-mover'),
  },
  /**
   * Exact output of 100 USDC for WETH, the swap of a Delever sized by its repay, and the same 2,000 WETH sell, which
   * lowers its price past the user quote's slippage.
   */
  deleverExactOutput: {
    user: readMovedPool('b-s29-delever-exact-output-user'),
    mover: readMovedPool('b-s29-delever-mover'),
  },
} as const;

/**
 * Executes a mover quote from {@link zeroExPoolMover} in its own block on the fork: deals the mover the sell amount,
 * approves AllowanceHolder for it and sends the quote's transaction.
 */
export const executeZeroExPoolMover = async (
  client: AnvilTestClient,
  mover: RecordedZeroExRoute['response'],
) => {
  if (mover.sellAmount === undefined) {
    throw new TypeError('A mover quote is an exact-input quote.');
  }
  const sellAmount = BigInt(mover.sellAmount);
  const sellToken = getAddress(mover.sellToken);
  const allowanceHolder = getAddress(mover.transaction.to);
  await client.impersonateAccount({ address: zeroExPoolMover });
  await client.setBalance({ address: zeroExPoolMover, value: 10n ** 18n });
  await client.deal({
    erc20: sellToken,
    account: zeroExPoolMover,
    amount: sellAmount,
  });
  await sendInNextBlockAs(client, {
    from: zeroExPoolMover,
    txs: [
      {
        to: sellToken,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [allowanceHolder, sellAmount],
        }),
      },
      { to: allowanceHolder, data: mover.transaction.data as `0x${string}` },
    ],
  });
};

/** Uniswap V3 SwapRouter02 per chain. */
const uniswapV3SwapRouters: Record<number, Address> = {
  1: getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45'),
  8453: getAddress('0x2626664c2603336E57B271c5C0b26F421741e481'),
};

/**
 * Fee tier of the Base USDC/WETH Uniswap V3 pool the S-29 lever user quote fills from: at the Base leverage fork
 * block, USDC sold into the 0.01% pool raises what the user's Lever borrows (500 USDC by 0.12%, 1,000 USDC by 0.23%),
 * while up to 200,000 USDC sold into the 0.05% pool, or 5,000 USDC into the 0.3% pool, leaves it unchanged.
 */
export const zeroExMovedPoolUserFee = 100;

/**
 * Sells `amountIn` of `tokenIn` for `tokenOut` in one Uniswap V3 pool from {@link zeroExPoolMover}, in its own block
 * on the fork: a mover sized to move that pool by a chosen amount, where a recorded 0x mover moves it by a fixed one.
 */
export const executeUniswapV3PoolMover = async (
  client: AnvilTestClient,
  {
    tokenIn,
    tokenOut,
    fee,
    amountIn,
  }: {
    readonly tokenIn: Address;
    readonly tokenOut: Address;
    readonly fee: number;
    readonly amountIn: bigint;
  },
) => {
  const uniswapV3SwapRouter = uniswapV3SwapRouters[client.chain.id];
  if (uniswapV3SwapRouter === undefined) {
    throw new TypeError(`No Uniswap V3 SwapRouter02 is known on chain ${client.chain.id}.`);
  }
  await client.impersonateAccount({ address: zeroExPoolMover });
  await client.setBalance({ address: zeroExPoolMover, value: 10n ** 18n });
  await client.deal({
    erc20: tokenIn,
    account: zeroExPoolMover,
    amount: amountIn,
  });
  await sendInNextBlockAs(client, {
    from: zeroExPoolMover,
    txs: [
      {
        to: tokenIn,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [uniswapV3SwapRouter, amountIn],
        }),
      },
      {
        to: uniswapV3SwapRouter,
        data: encodeFunctionData({
          abi: parseAbi([
            'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)',
          ]),
          functionName: 'exactInputSingle',
          args: [
            {
              tokenIn,
              tokenOut,
              fee,
              recipient: zeroExPoolMover,
              amountIn,
              amountOutMinimum: 0n,
              sqrtPriceLimitX96: 0n,
            },
          ],
        }),
      },
    ],
  });
};
