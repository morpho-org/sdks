import type { Address, Client, Hex } from 'viem';

import {
  ZERO_EX_SETTLER_REGISTRY_ADDRESS,
  ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE,
} from '@morpho-org/blue-sdk';
import { zeroExSettlerRegistryAbi } from '@morpho-org/morpho-sdk/abis';

import type { ZeroExSettlerRegistryState } from '../zero-ex-settler.js';

import { rpc } from './eth-simulate-v1.js';
import { readOrNodeAnswer } from './pinned-read.js';
import { readContract } from './resolve-assets.js';

/**
 * Reads the taker-submitted 0x Settler from the Settler registry at the simulation block: `ownerOf(2)` and
 * `prev(2)`, run concurrently. A reverting `ownerOf(2)` means 0x paused the feature, even when `prev(2)` reverts or returns empty or too-short data (a failed `prev(2)` read still throws); a reverting `prev(2)` means
 * there is no previous Settler; a lookup that returns no data or data too short to decode, as from a registry without code, leaves it unreadable, keeping the Settler the other lookup resolved. These are metadata reads outside `eth_simulateV1`, pinned to
 * `blockHash` with `requireCanonical: true`, so they see that block's onchain state, not caller state overrides.
 *
 * @internal
 * @param params - Read parameters.
 * @param params.client - Caller-owned viem client (CCIP-Read off); its multicall batching is not used for these reads.
 * @param params.blockHash - Hash of the pinned simulation block.
 * @param params.signal - Pipeline deadline; prevents starting reads after expiry.
 * @returns The registry's Settler state at `blockHash`.
 * @throws {InvalidSimulationResponseError} when viem rejects a malformed reply.
 * @throws {RpcTransportError} when a read fails for any other reason than the node answering "execution reverted" or
 *   returning no data or data too short to decode, including a JSON-RPC internal error, an HTTP error reply whose
 *   body is not JSON-RPC (a non-2xx JSON-RPC "execution reverted" body counts as a revert) and a
 *   "gas required exceeds allowance" rejection.
 */
export async function readZeroExSettlerRegistry(params: {
  readonly client: Client;
  readonly blockHash: Hex;
  readonly signal?: AbortSignal;
}): Promise<ZeroExSettlerRegistryState> {
  const { client, blockHash, signal } = params;
  const direct: Client = { ...client, batch: undefined };
  const read = (functionName: 'ownerOf' | 'prev') =>
    rpc('eth_call', () => {
      signal?.throwIfAborted();
      // Without the caller's multicall batching, so the node's own revert answer reaches readOrNodeAnswer.
      return readOrNodeAnswer(
        readContract(direct, {
          address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
          abi: zeroExSettlerRegistryAbi,
          functionName,
          args: [ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE],
          blockHash,
          requireCanonical: true,
        }),
      );
    });
  const [current, previous] = await Promise.all([read('ownerOf'), read('prev')]);
  if (current === 'revert') {
    return { status: 'paused' };
  }
  if (current === 'noData' || previous === 'noData') {
    return {
      status: 'unreadable',
      resolved: [current, previous].filter(
        (answer): answer is Address => answer !== 'noData' && answer !== 'revert',
      ),
    };
  }
  return {
    status: 'active',
    current,
    previous: previous === 'revert' ? null : previous,
  };
}
