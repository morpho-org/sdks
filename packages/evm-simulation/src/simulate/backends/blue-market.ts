import type { Client, Hex } from 'viem';

import { Market, type MarketId, MarketParams, MarketUtils } from '@morpho-org/blue-sdk';
import { blueAbi, blueAdaptiveCurveIrmAbi } from '@morpho-org/morpho-sdk/abis';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { isAddressEqual } from 'viem';

import { InvalidSimulationResponseError } from '../../errors.js';
import { rpc } from './eth-simulate-v1.js';
import { readContract } from './resolve-assets.js';

/**
 * Reads one Morpho Blue market's state at the simulation block, pinned by hash with
 * `requireCanonical: true`: its params, totals, last update and fee, and, for the chain's
 * AdaptiveCurveIrm, its rate at target. No oracle price is read. These are metadata reads outside
 * `eth_simulateV1`, so they see that block's onchain state, not caller state overrides.
 *
 * @internal
 * @param params - Read parameters.
 * @param params.client - Caller-owned viem client (CCIP-Read off); its multicall batching is not used.
 * @param params.chainId - Chain of the market, for its Morpho Blue and AdaptiveCurveIrm addresses.
 * @param params.marketId - The market to read.
 * @param params.blockHash - Hash of the pinned simulation block.
 * @param params.signal - Pipeline deadline; prevents starting reads after expiry.
 * @returns The market as read, not accrued.
 * @throws {RpcTransportError} when a read fails.
 * @throws {InvalidSimulationResponseError} when viem rejects a malformed reply, or the node returns params of
 *   another market.
 */
export async function readBlueMarket(params: {
  readonly client: Client;
  readonly chainId: number;
  readonly marketId: MarketId;
  readonly blockHash: Hex;
  readonly signal?: AbortSignal;
}): Promise<Market> {
  const { client, chainId, marketId, blockHash, signal } = params;
  const direct: Client = { ...client, batch: undefined };
  const { blue, adaptiveCurveIrm } = getChainAddresses(chainId);
  const pinned = { blockHash, requireCanonical: true } as const;
  const [[loanToken, collateralToken, oracle, irm, lltv], state] = await Promise.all([
    rpc('eth_call', () => {
      signal?.throwIfAborted();
      return readContract(direct, {
        address: blue,
        abi: blueAbi,
        functionName: 'idToMarketParams',
        args: [marketId],
        ...pinned,
      });
    }),
    rpc('eth_call', () => {
      signal?.throwIfAborted();
      return readContract(direct, {
        address: blue,
        abi: blueAbi,
        functionName: 'market',
        args: [marketId],
        ...pinned,
      });
    }),
  ]);
  const marketParams = new MarketParams({ loanToken, collateralToken, oracle, irm, lltv });
  if (MarketUtils.getMarketId(marketParams) !== marketId) {
    throw new InvalidSimulationResponseError(
      `Morpho Blue returned the params of market "${MarketUtils.getMarketId(marketParams)}" for market "${marketId}". Check the RPC endpoint.`,
    );
  }
  const adaptive = adaptiveCurveIrm !== undefined && isAddressEqual(irm, adaptiveCurveIrm);
  const rateAtTarget = adaptive
    ? await rpc('eth_call', () => {
        signal?.throwIfAborted();
        return readContract(direct, {
          address: adaptiveCurveIrm,
          abi: blueAdaptiveCurveIrmAbi,
          functionName: 'rateAtTarget',
          args: [marketId],
          ...pinned,
        });
      })
    : undefined;
  const [
    totalSupplyAssets,
    totalSupplyShares,
    totalBorrowAssets,
    totalBorrowShares,
    lastUpdate,
    fee,
  ] = state;
  return new Market({
    params: marketParams,
    totalSupplyAssets,
    totalSupplyShares,
    totalBorrowAssets,
    totalBorrowShares,
    lastUpdate,
    fee,
    ...(rateAtTarget !== undefined && { rateAtTarget }),
  });
}
