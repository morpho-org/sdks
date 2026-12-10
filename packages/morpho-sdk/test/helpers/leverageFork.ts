import {
  BASE_LEVERAGE_FORK_BLOCK,
  getErpcForkUrl,
  MAINNET_LEVERAGE_FORK_BLOCK,
} from '@morpho-org/test';
import { base, mainnet } from 'viem/chains';

/** Base RPC the leverage round trips fork: `BASE_RPC_URL`, else eRPC when `ERPC_SECRET` is set, else a public node. */
export const baseLeverageForkUrl =
  process.env.BASE_RPC_URL ??
  getErpcForkUrl(base.id, process.env.ERPC_SECRET) ??
  'https://base-rpc.publicnode.com';

/** Ethereum RPC the leverage round trips fork: `MAINNET_RPC_URL`, else eRPC when `ERPC_SECRET` is set, else a public node. */
const mainnetLeverageForkUrl =
  process.env.MAINNET_RPC_URL ??
  getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET) ??
  'https://gateway.tenderly.co/public/mainnet';

/**
 * The fork every leverage fork test of a chain runs on: one pinned block per chain, after the registry's
 * ZeroExLeverageBundlesV1 was deployed, where the recordings of `zeroExRegistryQuotes.ts` replay.
 */
export const leverageFork = {
  [mainnet.id]: {
    chain: mainnet,
    options: {
      forkUrl: mainnetLeverageForkUrl,
      chainId: mainnet.id,
      forkBlockNumber: MAINNET_LEVERAGE_FORK_BLOCK,
    },
  },
  [base.id]: {
    chain: base,
    options: {
      forkUrl: baseLeverageForkUrl,
      chainId: base.id,
      forkBlockNumber: BASE_LEVERAGE_FORK_BLOCK,
    },
  },
} as const;

/** A chain the leverage fork tests run on. */
export type LeverageForkChainId = keyof typeof leverageFork;
