import { readFileSync } from "node:fs";
import { MarketParams } from "@morpho-org/blue-sdk";
import { markets } from "@morpho-org/morpho-test";
import { getErpcForkUrl } from "@morpho-org/test";
import { createViemTest } from "@morpho-org/test/vitest";
import { type Hex, parseUnits } from "viem";
import { mainnet } from "viem/chains";
import { zeroExRecording } from "./zeroExRecordedQuotes.js";

/** AMM-only USDC → WETH exact-output response. Both forks replay the recorded route and amounts, rebinding deadline words to the action's data block. */
export const { response: ethereumResponse } = JSON.parse(
  readFileSync(
    new URL("./zeroExDeadlineQuotes/mainnet-lever.json", import.meta.url),
    "utf8",
  ),
) as {
  readonly response: {
    readonly buyAmount: string;
    readonly blockNumber: string;
    readonly transaction: { readonly data: Hex };
  };
};

/**
 * The deployed WETH-collateral/USDC-loan market whose oracle supplies the reference price for both directions.
 * Source: Ethereum Blue `idToMarketParams(0x94b823e6bd8ea533b4e33fbc307faea0b307301bc48763acc4d4aa4def7636cd)` at block 26544958.
 */
export const ethereumMarket = new MarketParams({
  loanToken: zeroExRecording[mainnet.id].usdc,
  collateralToken: zeroExRecording[mainnet.id].weth,
  oracle: "0x0F948CBa8231Db7898ef36A4212581Ad7b1B4580",
  irm: markets[mainnet.id].eth_wstEth.irm,
  lltv: parseUnits("86", 16),
});

/** Ethereum fork pinned to the recorded swap, with no live quote dependency. */
export const ethereumTest = createViemTest(mainnet, {
  forkUrl:
    process.env.MAINNET_RPC_URL ??
    getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET) ??
    "https://gateway.tenderly.co/public/mainnet",
  chainId: mainnet.id,
  forkBlockNumber: BigInt(ethereumResponse.blockNumber),
});
