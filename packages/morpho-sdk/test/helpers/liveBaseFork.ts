import { createPublicClient, http } from 'viem';
import { base } from 'viem/chains';

import { baseLeverageForkUrl } from './leverageFork.js';

/**
 * Latest Base block when `ZEROEX_API_KEY` is set, where the live round trips' fork starts; the fork harness needs a
 * block number. A live round trip whose quote amount is fixed resets the fork to its quote's own `blockNumber`; one
 * whose amount depends on the state opened on the fork runs at this block. Undefined without the key, or when the lookup fails or takes over 10 s: the
 * live variants skip on it, and the recorded replays in the same file still collect and run.
 */
export const liveBaseForkBlock =
  process.env.ZEROEX_API_KEY == null
    ? undefined
    : await createPublicClient({
        chain: base,
        transport: http(baseLeverageForkUrl, {
          retryCount: 0,
          timeout: 10_000,
        }),
      })
        .getBlockNumber()
        .catch(() => undefined);
