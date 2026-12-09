import type { Address, Client } from 'viem';

import { getChainAddress } from '@morpho-org/morpho-ts';
import { getBytecode } from 'viem/actions';

import type { MidnightCallParameters } from './types.js';

import { Ratifier, type RatifierInfo } from '../signatures/Ratifier.js';
import { resolveChainId } from './utils.js';

/**
 * Fetches maker bytecode and classifies the ratifier route for new offers.
 *
 * The `bytecode` read is the result of `eth_getCode` for `params.maker` at the
 * requested block. It is not returned to callers; it only tells the SDK whether
 * the maker is an EOA or EIP-7702 account that can use Ecrecover signatures, or
 * a deployed-code account that should use Setter root approval. Put the returned
 * `ratifier` address on `Offer.create`, then use the returned `type` to choose
 * `EcrecoverRatifier.ratify` or `SetterRatifier.ratify` after the tree
 * has been built.
 *
 * Reads `eth_chainId` only when the viem client has no configured chain id,
 * then reads `eth_getCode` for `params.maker`.
 *
 * @param client - Viem client used for the bytecode read.
 * @param params.maker - Maker address whose bytecode determines the ratifier route.
 * @param params.blockNumber - Optional block number used for the bytecode read.
 * @param params.blockTag - Optional block tag used for the bytecode read.
 * @returns The ratifier `type` (`ecrecover` or `setter`) and the ratifier address to put on offers.
 * @throws {UnsupportedChainIdError} when no address registry exists for the client chain id.
 * @throws {UnknownAddressError} when the registry has no configured ratifier address for the client chain id.
 * @example
 * ```ts
 * import { fetchRatifierInfo } from "@morpho-org/midnight-sdk";
 * import { createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * const client = createPublicClient({ chain: base, transport: http() });
 * const maker = "0x7b093658BE7f90B63D7c359e8f408e503c2D9401";
 * const info = await fetchRatifierInfo(client, { maker });
 * // Pass info.ratifier to Offer.create(...), then use info.type after
 * // Tree.create({ type: info.type, entries: [...] }) to choose the Ecrecover
 * // or Setter ratifier flow.
 * console.log(info.type, info.ratifier);
 * ```
 */
export async function fetchRatifierInfo(
  client: Client,
  params: {
    readonly maker: Address;
  } & MidnightCallParameters,
): Promise<RatifierInfo> {
  const chainId = await resolveChainId(client);
  const ecrecoverRatifier = getChainAddress(chainId, 'ecrecoverRatifier');
  const setterRatifier = getChainAddress(chainId, 'setterRatifier');
  const block =
    params.blockNumber == null
      ? { blockTag: params.blockTag ?? undefined }
      : { blockNumber: params.blockNumber };
  // eth_getCode is trusted; the returned ratifier is a suggestion the caller commits to on Offer.create. See THREAT_MODEL.md, RPC.
  const bytecode = await getBytecode(client, {
    ...block,
    address: params.maker,
  });

  return Ratifier.getRatifierInfo({
    bytecode,
    ecrecoverRatifier,
    setterRatifier,
  });
}
