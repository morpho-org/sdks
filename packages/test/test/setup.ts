import { getErpcForkUrl, MAINNET_FORK_BLOCK } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { mainnet } from 'viem/chains';

/**
 * This test uses the shared mainnet fork block.
 */
export const test: ReturnType<typeof createViemTest<typeof mainnet>> = createViemTest(mainnet, {
  forkUrl: getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
  forkBlockNumber: MAINNET_FORK_BLOCK,
});
