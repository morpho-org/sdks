import { readFileSync } from "node:fs";
import type { AnvilTestClient } from "@morpho-org/test";
import { type Address, encodeFunctionData, erc20Abi, getAddress } from "viem";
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
