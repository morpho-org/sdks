import { registerZeroExLeverageBundle } from '@morpho-org/morpho-test/leverage';
import {
  getChainAddresses,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_SETTLER_REGISTRY_ADDRESS,
} from '@morpho-org/morpho-ts';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import {
  type Address,
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  type Hex,
  hexToBigInt,
  http,
  numberToHex,
  pad,
  parseAbi,
  sliceHex,
} from 'viem';
import { base } from 'viem/chains';
import { expect } from 'vitest';

import { zeroExAllowanceHolderAbi, zeroExSettlerAbi } from '../../src/abis.js';
import { LEVERAGE_DEADLINE_WINDOW } from '../../src/index.js';
import { zeroExRecording } from '../fixtures/zeroExRecordedQuotes.js';
import { shipZeroExLeverageBundle } from './shippedZeroExLeverageBundle.js';

/** Per-test timeout of the leverage round trips: a cold fork can take minutes to serve a 0x route's state. */
export const leverageRoundTripTimeout = 300_000;

/** Base RPC the leverage round trips fork: `BASE_RPC_URL`, else eRPC when `ERPC_SECRET` is set, else a public node. */
export const baseLeverageForkUrl =
  process.env.BASE_RPC_URL ??
  getErpcForkUrl(base.id, process.env.ERPC_SECRET) ??
  'https://base-rpc.publicnode.com';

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

/**
 * Rewrites the deadline of a recorded 0x quote's `transaction.data` as 0x writes the `deadline` a request sends: in
 * the permit of its first Settler action, the permit action every recorded quote starts with, and in the router
 * calls of its other actions, wherever they carry the same deadline. Every byte-aligned 32-byte word of the Settler
 * actions equal to the recorded permit deadline is replaced.
 *
 * @param data - AllowanceHolder `exec` calldata of the recorded quote.
 * @param deadline - Deadline to write.
 */
export const setZeroExQuoteDeadline = (data: Hex, deadline: bigint): Hex => {
  const execArgs = decodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    data,
  }).args;
  const [slippage, actions, zid] = decodeFunctionData({
    abi: zeroExSettlerAbi,
    data: execArgs[4],
  }).args;
  const recorded = sliceHex(actions[0] as Hex, 4 + 4 * 32, 4 + 5 * 32).slice(2);
  const replacement = pad(numberToHex(deadline)).slice(2);
  const rewrite = (action: Hex): Hex => {
    let hex = action.slice(2);
    for (let at = hex.indexOf(recorded); at !== -1; at = hex.indexOf(recorded, at + 1)) {
      if (at % 2 === 0) {
        hex = hex.slice(0, at) + replacement + hex.slice(at + 64);
      }
    }
    return `0x${hex}`;
  };
  return encodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    functionName: 'exec',
    args: [
      execArgs[0],
      execArgs[1],
      execArgs[2],
      execArgs[3],
      encodeFunctionData({
        abi: zeroExSettlerAbi,
        functionName: 'execute',
        args: [slippage, actions.map((action) => rewrite(action as Hex)), zid],
      }),
    ],
  });
};

/**
 * A `fetch` that answers every 0x quote request with `response`, its deadline set to the request's
 * `deadline` parameter as 0x does, so a recorded quote replays against the deadline the leverage action signs.
 *
 * @param response - Recorded 0x quote response.
 * @param onRequest - Called with each request URL.
 */
export const recordedZeroExFetch =
  (
    response: { readonly transaction: { readonly data: string } },
    onRequest?: (url: URL) => void,
  ): typeof fetch =>
  async (input) => {
    const url = new URL(String(input));
    onRequest?.(url);
    const deadline = BigInt(url.searchParams.get('deadline') ?? '0');
    return new Response(
      JSON.stringify({
        ...response,
        transaction: {
          ...response.transaction,
          data: setZeroExQuoteDeadline(response.transaction.data as Hex, deadline),
        },
      }),
      { status: 200 },
    );
  };

/**
 * Deadline a live round trip fetches its 0x quote with: the leverage deadline window plus a minute after Base's
 * latest block, so the block `mineLeverageDataBlock` mines for it comes after the quote's block.
 */
export const liveLeverageDeadline = async () =>
  (
    await createPublicClient({
      chain: base,
      transport: http(baseLeverageForkUrl),
    }).getBlock()
  ).timestamp +
  LEVERAGE_DEADLINE_WINDOW +
  60n;

/**
 * Mines an empty block at `deadline - LEVERAGE_DEADLINE_WINDOW`, so leverage data read next fixes `deadline`, the one
 * a live quote was fetched with.
 *
 * @param client - Fork client at the quote's block.
 * @param deadline - Deadline the live quote was fetched with.
 */
export const mineLeverageDataBlock = async (client: AnvilTestClient, deadline: bigint) => {
  await client.setNextBlockTimestamp({
    timestamp: deadline - LEVERAGE_DEADLINE_WINDOW,
  });
  await client.mine({ blocks: 1 });
};

interface Tx {
  readonly to: Address;
  readonly data: Hex;
  readonly value?: bigint;
}

/**
 * Makes the recording's substitute bundle the chain's ZeroExLeverageBundlesV1, so the SDK targets the address the
 * recorded quotes name as taker and recipient, and treats it as the bundle the SDK ships (see
 * `shipZeroExLeverageBundle`, which also overrides a bundle the registry ships). It is registered only where the
 * registry ships none, since a registration cannot replace a shipped one.
 *
 * @param chainId - Chain to register the bundle on.
 */
export const registerRecordedZeroExLeverageBundle = (chainId: number) => {
  shipZeroExLeverageBundle(chainId, zeroExRecording.bundle);
  if (getChainAddresses(chainId).bundles?.zeroExLeverageBundlesV1 == null) {
    registerZeroExLeverageBundle(chainId, zeroExRecording.bundle);
  }
};

/**
 * Balances of each of `tokens` at AllowanceHolder, then at the swap's `settler`, so a round trip can check that the
 * swap leaves nothing behind at either.
 *
 * @param client - Fork client.
 * @param params - Tokens to read and the Settler the swap decoded to.
 */
export const readSwapRouterBalances = (
  client: AnvilTestClient,
  { tokens, settler }: { readonly tokens: readonly Address[]; readonly settler: Address },
) =>
  Promise.all(
    [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS as Address, settler].flatMap((account) =>
      tokens.map((token) =>
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [account],
        }),
      ),
    ),
  );

/**
 * Sends transactions from an impersonated account in one block, mined one Base block time (2 s) after the fork
 * block, and asserts each succeeds. Each gets a fixed gas limit, since gas estimation runs before the earlier ones are
 * mined, and they go to anvil through a plain transport: the test client's tracer would wait for each receipt. Short-lived order-book liquidity a recorded quote fills from would expire if
 * each transaction got its own block.
 *
 * @param client - Fork client, still at its fork block.
 * @param from - Impersonated sender, also the transactions' `tx.origin`.
 * @param txs - Targets, calldata and values, in order.
 * @returns The mined transaction hashes in submission order.
 */
export const sendInNextBlockAs = async (
  client: AnvilTestClient,
  { from, txs }: { readonly from: Address; readonly txs: readonly Tx[] },
) => {
  const { timestamp } = await client.getBlock();
  const wallet = createWalletClient({
    chain: client.chain,
    transport: http(client.transport.url),
  });
  await client.setAutomine(false);
  const hashes: Hex[] = [];
  for (const tx of txs) {
    hashes.push(
      await wallet.sendTransaction({
        account: from,
        chain: client.chain,
        to: tx.to,
        data: tx.data,
        value: tx.value ?? 0n,
        gas: 8_000_000n,
      }),
    );
  }
  await client.setNextBlockTimestamp({ timestamp: timestamp + 2n });
  // Mining runs the swap, which can read hundreds of cold fork slots: give it longer than the test client's
  // 30 s request timeout, and never retry it, so a slow fork cannot mine the block twice.
  await createTestClient({
    mode: 'anvil',
    chain: client.chain,
    transport: http(client.transport.url, { retryCount: 0, timeout: 120_000 }),
  }).mine({ blocks: 1 });
  await client.setAutomine(true);
  for (const hash of hashes) {
    const receipt = await client.getTransactionReceipt({ hash });
    if (receipt.status !== 'success') {
      throw new Error(`transaction ${hash} reverted`);
    }
  }
  return hashes;
};

/**
 * Pauses 0x's taker-submitted Settler on the fork: the low 128 bits of the registry's feature slot hold its current
 * deployment nonce, and zero makes `ownerOf(2)` revert (see evm-simulation's zeroExSettler integration test). Neither
 * the bundle, AllowanceHolder nor the Settler reads the registry when the swap runs.
 */
export const pauseTakerSettler = async (client: AnvilTestClient) => {
  const featureSlot = pad('0x24280742a05a11e9eb6e463dd88f5b0c4ed7130dc3dfa5228e250dab4cccc9b3');
  const ownerOf = () =>
    client.readContract({
      address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
      abi: parseAbi(['function ownerOf(uint256) view returns (address)']),
      functionName: 'ownerOf',
      args: [2n],
    });
  await ownerOf();
  const feature = hexToBigInt(
    (await client.getStorageAt({
      address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
      slot: featureSlot,
    })) ?? '0x0',
  );
  await client.setStorageAt({
    address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
    index: featureSlot,
    value: pad(numberToHex((feature >> 128n) << 128n), { size: 32 }),
  });
  await expect(ownerOf()).rejects.toThrow();
};
