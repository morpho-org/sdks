import { readFileSync } from "node:fs";
import type { RecordedZeroExRoute } from "./zeroExRecordedRoutes.js";

const readQuote = (name: string): RecordedZeroExRoute["response"] =>
  JSON.parse(
    readFileSync(
      new URL(`./zeroExRecordedQuotes/${name}.json`, import.meta.url),
      "utf8",
    ),
  );

/**
 * Base exact-output quotes buying wstETH with WETH for the `eth_wstEth` market, recorded back to back on 2026-12-03
 * (slippagePpm 5000, the SDK's excluded sources), with `zeroExRecording`'s bundle as taker and recipient and its user
 * as txOrigin. The responses carry no API key.
 */
export const zeroExHighImpactQuotes = {
  /**
   * Block 65652957: 100 wstETH for at most 186.83 WETH. Base's wstETH liquidity is too thin for that size, so its
   * worst price is about 49% above the market oracle at that block, from price impact alone.
   */
  highImpact: readQuote("b-lever-high-impact"),
  /** Block 65652958: 1 wstETH for at most 1.2566 WETH, about 0.47% above the oracle. */
  control: readQuote("b-lever-high-impact-control"),
} as const;
