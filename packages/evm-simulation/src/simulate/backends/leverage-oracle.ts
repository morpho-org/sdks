import type { Address, Client, Hex } from 'viem';

import { blueOracleAbi } from '@morpho-org/morpho-sdk/abis';

import { rpc } from './eth-simulate-v1.js';
import { readOrNodeAnswer } from './pinned-read.js';
import { readContract } from './resolve-assets.js';

/**
 * Reads each distinct oracle's `price()` at the simulation block, pinned by hash with `requireCanonical: true`, run
 * concurrently. These are metadata reads outside `eth_simulateV1`, so they see that block's onchain state, not caller
 * state overrides.
 *
 * @internal
 * @param params - Read parameters.
 * @param params.client - Caller-owned viem client (CCIP-Read off); its multicall batching is not used.
 * @param params.oracles - Oracles to read; duplicates are read once.
 * @param params.blockHash - Hash of the pinned simulation block.
 * @param params.signal - Pipeline deadline; prevents starting reads after expiry.
 * @returns Each oracle's price by lowercase address, `null` when `price()` reverts or returns no data or data too
 *   short to decode.
 * @throws {InvalidSimulationResponseError} when viem rejects a malformed reply.
 * @throws {RpcTransportError} when a read fails for any other reason.
 */
export async function readLeverOraclePrices(params: {
  readonly client: Client;
  readonly oracles: readonly Address[];
  readonly blockHash: Hex;
  readonly signal?: AbortSignal;
}): Promise<ReadonlyMap<string, bigint | null>> {
  const { client, blockHash, signal } = params;
  const direct: Client = { ...client, batch: undefined };
  const oracles = [...new Set(params.oracles.map((oracle) => oracle.toLowerCase() as Address))];
  const prices = await Promise.all(
    oracles.map((oracle) =>
      rpc('eth_call', async () => {
        signal?.throwIfAborted();
        const price = await readOrNodeAnswer(
          readContract(direct, {
            address: oracle,
            abi: blueOracleAbi,
            functionName: 'price',
            blockHash,
            requireCanonical: true,
          }),
        );
        return [oracle, typeof price === 'bigint' ? price : null] as const;
      }),
    ),
  );
  return new Map(prices);
}
