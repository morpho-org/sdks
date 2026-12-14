import type { TestAPI } from 'vitest';

import { getErpcForkUrl, MAINNET_FORK_BLOCK } from '@morpho-org/test';
import { createViemTest, type ViemTestContext } from '@morpho-org/test/vitest';
import { mainnet } from 'viem/chains';

export const test: TestAPI<ViemTestContext<typeof mainnet>> = createViemTest(mainnet, {
  forkUrl: getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
  forkBlockNumber: MAINNET_FORK_BLOCK,
});
