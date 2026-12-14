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
export const leverageFork: {
  readonly [id in (typeof mainnet | typeof base)['id']]: {
    readonly chain: Extract<typeof mainnet | typeof base, { id: id }>;
    readonly options: {
      readonly forkUrl: string;
      readonly chainId: id;
      readonly forkBlockNumber: bigint;
    };
  };
} = {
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
};

/** A chain the leverage fork tests run on. */
export type LeverageForkChainId = keyof typeof leverageFork;
