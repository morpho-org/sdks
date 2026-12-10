import { readFileSync } from 'node:fs';

import type { RecordedZeroExRoute } from './zeroExRecordedRoutes.js';

import { zeroExRecording } from './zeroExRecordedQuotes.js';
import { readZeroExRegistryResponse } from './zeroExRegistryQuotes.js';

const highImpact: RecordedZeroExRoute['response'] = JSON.parse(
  readFileSync(new URL('./zeroExRecordedQuotes/b-lever-high-impact.json', import.meta.url), 'utf8'),
);

/** Base exact-output quotes buying wstETH with WETH for the `eth_wstEth` market (slippagePpm 5000, the SDK's excluded sources). */
export const zeroExHighImpactQuotes = {
  /**
   * 100 wstETH for at most 186.83 WETH, recorded on 2026-12-03 at block 65652957, when Base's wstETH liquidity was
   * too thin for that size: its worst price is about 49% above the market oracle at that block, from price impact
   * alone.
   *
   * The one leverage recording that predates the deployed bundle. On 2026-12-10, 0x no longer returned such a quote
   * for the registry's bundle: 100 wstETH came back 0.5% above the oracle, and every larger size tried, up to 900
   * wstETH and 80,000 WETH bought with USDC, came back under 2% above the small-size price or was refused (HTTP 400
   * or `liquidityAvailable: false`). So its taker and recipient are still `zeroExRecording`'s substitute bundle, and
   * its test forks its own block, where no bundle is deployed: the builder refuses the quote before anything is sent.
   */
  highImpact,
  /** Bundle the high-impact quote names as taker and recipient: the recording's substitute, not a deployed bundle. */
  highImpactBundle: zeroExRecording.bundle,
  /**
   * 1 wstETH for at most 1.2567 WETH, about 0.5% above the oracle, from the recordings of `zeroExRegistryQuotes.ts`:
   * the registry's deployed bundle is its taker and recipient, and it replays at the Base leverage fork block.
   */
  control: readZeroExRegistryResponse('b-lever-high-impact-control'),
} as const;
