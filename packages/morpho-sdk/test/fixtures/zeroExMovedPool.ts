import { readFileSync } from "node:fs";
import type { AnvilTestClient } from "@morpho-org/test";
import {
  type Address,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  parseAbi,
} from "viem";
import { sendInNextBlockAs } from "../helpers/zeroExLeverageFork.js";
import type { RecordedZeroExRoute } from "./zeroExRecordedRoutes.js";

const readMovedPool = (name: string): RecordedZeroExRoute["response"] =>
  JSON.parse(
    readFileSync(
      new URL(`./zeroExRecordedQuotes/${name}.json`, import.meta.url),
      "utf8",
    ),
  );

/** Taker, recipient and txOrigin of the mover quotes: an account unrelated to the leverage user. */
const zeroExPoolMover: Address = getAddress(
  "0x3333333333333333333333333333333333333333",
);

/**
 * Base quote pairs for S-29, fetched back to back with every source but Uniswap_V3 excluded (slippagePpm 5000), so
 * each mover fills from the pool its user quote fills from. Executed first on a fork at the mover's block, the
 * mover moves that pool past the user quote's slippage. The user quotes take `zeroExRecording`'s bundle and user.
 */
export const zeroExMovedPoolQuotes = {
  /** Block 64312070: exact output of 0.05 WETH for USDC, and a 1,500,000 USDC sell for WETH that raises its price. */
  lever: {
    user: readMovedPool("b-s29-lever-user"),
    mover: readMovedPool("b-s29-lever-mover"),
  },
  /** Blocks 64313230 and 64313231: exact input of 0.05 WETH for USDC, and a 2,000 WETH sell that lowers its price. */
  delever: {
    user: readMovedPool("b-s29-delever-user"),
    mover: readMovedPool("b-s29-delever-mover"),
  },
  /**
   * Block 65652479: exact output of 100 USDC for WETH, the swap of a Delever sized by its repay, and a 2,000 WETH sell
   * that lowers its price past the user quote's slippage.
   */
  deleverExactOutput: {
    user: readMovedPool("b-s29-delever-exact-output-user"),
    mover: readMovedPool("b-s29-delever-exact-output-mover-2000weth"),
  },
} as const;

/**
 * Executes a mover quote from {@link zeroExPoolMover} in its own block on the fork: deals the mover the sell amount,
 * approves AllowanceHolder for it and sends the quote's transaction.
 */
export const executeZeroExPoolMover = async (
  client: AnvilTestClient,
  mover: RecordedZeroExRoute["response"],
) => {
  if (mover.sellAmount === undefined) {
    throw new TypeError("A mover quote is an exact-input quote.");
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
          functionName: "approve",
          args: [allowanceHolder, sellAmount],
        }),
      },
      { to: allowanceHolder, data: mover.transaction.data as `0x${string}` },
    ],
  });
};

/** Base Uniswap V3 SwapRouter02. */
const uniswapV3SwapRouter: Address = getAddress(
  "0x2626664c2603336E57B271c5C0b26F421741e481",
);

/**
 * Fee tier of the Base USDC/WETH Uniswap V3 pool the S-29 lever user quote fills from: at block 64312070, Uniswap's
 * QuoterV2 prices 0.05 WETH at 81,087,791 USDC in the 0.01% pool, 84 units from the quote's estimatedNetSellAmount;
 * the 0.05%, 0.3% and 1% pools price it at 81,120,832, 81,433,094 and 82,615,882.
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
          functionName: "approve",
          args: [uniswapV3SwapRouter, amountIn],
        }),
      },
      {
        to: uniswapV3SwapRouter,
        data: encodeFunctionData({
          abi: parseAbi([
            "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)",
          ]),
          functionName: "exactInputSingle",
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
