import {
  BASE_FORK_BLOCK,
  BASE_HISTORICAL_FORK_BLOCK,
  getErpcForkUrl,
  MAINNET_FORK_BLOCK,
} from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { base, mainnet } from 'viem/chains';

// Exact Steakhouse USDC assets, ownership and queue snapshot.
const LEGACY_VAULT_FORK_BLOCK = 19_530_000n;
// Exact Vault v1.1 Steakhouse PAXG snapshot.
const STEAKHOUSE_PAXG_FORK_BLOCK = 21_595_000n;
// Exact Vault V2 assets, allocations and deposit/withdraw limits.
const VAULT_V2_FORK_BLOCK = 41_290_768n;

/** Historical Steakhouse USDC fork. */
export const test: ReturnType<typeof createViemTest<typeof mainnet>> = createViemTest(mainnet, {
  forkUrl: getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
  forkBlockNumber: LEGACY_VAULT_FORK_BLOCK,
});

/** Historical Vault v1.1 Steakhouse PAXG fork. */
export const test2: ReturnType<typeof createViemTest<typeof mainnet>> = createViemTest(mainnet, {
  forkUrl: getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
  forkBlockNumber: STEAKHOUSE_PAXG_FORK_BLOCK,
});

/**
 * This test uses the shared mainnet fork block.
 */
export const testTreehouseEth: ReturnType<typeof createViemTest<typeof mainnet>> = createViemTest(
  mainnet,
  {
    forkUrl: getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
    forkBlockNumber: MAINNET_FORK_BLOCK,
  },
);

/**
 * This test uses the shared mainnet fork block.
 */
export const preLiquidationTest: ReturnType<typeof createViemTest<typeof mainnet>> = createViemTest(
  mainnet,
  {
    forkUrl: getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
    forkBlockNumber: MAINNET_FORK_BLOCK,
  },
);

export const vaultV2Test: ReturnType<typeof createViemTest<typeof base>> = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: VAULT_V2_FORK_BLOCK,
  pruneHistory: false,
  stepsTracing: false,
});

/** Shared Base fork block, with live Vault V1.0 and V1.1 supply queues of 1 to 6 markets. */
export const vaultV1DepositTest: ReturnType<typeof createViemTest<typeof base>> = createViemTest(
  base,
  {
    forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
    forkBlockNumber: BASE_FORK_BLOCK,
  },
);

/** This test preserves historical ERC-3643 issuer and recipient eligibility. */
export const erc3643Test: ReturnType<typeof createViemTest<typeof base>> = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: BASE_HISTORICAL_FORK_BLOCK,
});
