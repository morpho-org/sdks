import {
  AccrualVaultV2MorphoVaultV1Adapter,
  getChainAddresses,
  UnknownFactory,
  UnknownOfFactory,
  VaultV2MorphoVaultV1Adapter,
} from '@morpho-org/blue-sdk';
import {
  type Address,
  BaseError,
  type Client,
  ContractFunctionZeroDataError,
  erc20Abi,
} from 'viem';
import { getChainId, readContract } from 'viem/actions';

import type { DeploylessFetchParameters } from '../../types.js';

import {
  morphoVaultV1AdapterAbi,
  morphoVaultV1AdapterFactoryAbi,
  vaultV2FactoryAbi,
} from '../../abis.js';
import { readDeploylessContract } from '../../deployless.js';
import { isUnknownOfFactoryError } from '../../error.js';
import { abi, code, deployedCode } from '../../queries/vault-v2/GetVaultV2MorphoVaultV1Adapter.js';
import { catchRevertOnly, isTransportError } from '../../utils.js';
import { fetchAccrualVault } from '../Vault.js';

/**
 * Fetches a MorphoVaultV1Adapter used by VaultV2.
 *
 * Uses the deployless adapter query by default and falls back to factory validation plus adapter
 * state reads when allowed. Includes the parent Vault V2's tracked allocation for the adapter.
 *
 * @param address - Adapter address to fetch.
 * @param client - Viem client used for deployless reads or multicalls.
 * @param parameters.account - Optional account passed to viem calls.
 * @param parameters.blockNumber - Optional block number for historical reads.
 * @param parameters.blockTag - Optional block tag for historical reads.
 * @param parameters.stateOverride - Optional viem state override.
 * @param parameters.deployless - Optional deployless read mode; defaults to `true`.
 * @returns The hydrated `VaultV2MorphoVaultV1Adapter` entity.
 * @throws {UnsupportedChainIdError} when the client's chain is absent from the address registry.
 * @throws {UnknownFactory} when the configured chain has no MorphoVaultV1Adapter factory.
 * @throws {UnknownOfFactory} when `address` is not an adapter from the configured factory.
 * @throws {viem.BaseError} when an RPC transport failure occurs; its cause chain contains a
 * viem.HttpRequestError, viem.RpcRequestError, viem.TimeoutError, viem.LimitExceededRpcError, viem.SocketClosedError, or viem.WebSocketRequestError (detect with
 * isTransportError).
 * @example
 * ```ts
 * import type { VaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk";
 * import { fetchVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk-viem";
 * import { createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * const client = createPublicClient({ chain: base, transport: http() });
 * const adapterAddress = "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb";
 *
 * const adapter: VaultV2MorphoVaultV1Adapter =
 *   await fetchVaultV2MorphoVaultV1Adapter(adapterAddress, client);
 * ```
 */
// oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
export async function fetchVaultV2MorphoVaultV1Adapter(
  address: Address,
  client: Client,
  { deployless = true, ...parameters }: DeploylessFetchParameters = {},
) {
  const { morphoVaultV1AdapterFactory } = getChainAddresses(await getChainId(client));

  /* v8 ignore next: V8 does not credit this guard's empty false branch; both paths are tested. */
  if (!morphoVaultV1AdapterFactory) {
    throw new UnknownFactory();
  }

  if (deployless) {
    try {
      const adapter = await readDeploylessContract(client, {
        ...parameters,
        abi,
        code,
        deployedCode,
        functionName: 'query',
        args: [address, morphoVaultV1AdapterFactory],
      });

      return new VaultV2MorphoVaultV1Adapter({ ...adapter, address });
    } catch (error) {
      if (deployless === 'force' || isTransportError(error)) {
        throw error;
      }
      if (isUnknownOfFactoryError(error)) {
        throw error;
      }
    }
  }

  const [isMorphoVaultV1Adapter, parentVault, skimRecipient, morphoVaultV1, parentAllocation] =
    await Promise.all([
      readContract(client, {
        ...parameters,
        address: morphoVaultV1AdapterFactory,
        abi: morphoVaultV1AdapterFactoryAbi,
        functionName: 'isMorphoVaultV1Adapter',
        args: [address],
      }) // Factory may not have been deployed at requested block tag.
        .catch(catchRevertOnly(false)),
      readContract(client, {
        ...parameters,
        address,
        abi: morphoVaultV1AdapterAbi,
        functionName: 'parentVault',
      }),
      readContract(client, {
        ...parameters,
        address,
        abi: morphoVaultV1AdapterAbi,
        functionName: 'skimRecipient',
      }),
      readContract(client, {
        ...parameters,
        address,
        abi: morphoVaultV1AdapterAbi,
        functionName: 'morphoVaultV1',
      }),
      readContract(client, {
        ...parameters,
        address,
        abi: morphoVaultV1AdapterAbi,
        functionName: 'allocation',
      }),
    ]);

  if (!isMorphoVaultV1Adapter) {
    throw new UnknownOfFactory(morphoVaultV1AdapterFactory, address);
  }

  return new VaultV2MorphoVaultV1Adapter({
    morphoVaultV1,
    parentVault,
    skimRecipient,
    address,
    parentAllocation,
  });
}

/**
 * Fetches a MorphoVaultV1Adapter with parent-vault allocation state and adapter shares.
 *
 * Reads the adapter state, its parent Vault V2 allocation, and its underlying vault shares.
 * For MetaMorpho, `accrualVaultV1` retains market, loss, and fee accounting for projection.
 * For a factory-registered Vault V2, `underlyingVaultV2Assets` is the adapter's onchain asset
 * value at the read block and is not projected. When no `blockNumber` is supplied and
 * `blockTag` is `"latest"` (the default), separate reads may resolve at different blocks, so nested
 * entities are not guaranteed synchronized. Pass an explicit `blockNumber` for a block-consistent
 * snapshot.
 *
 * @param address - Adapter address to fetch.
 * @param client - Viem client used for deployless reads or multicalls.
 * @param parameters.account - Optional account passed to viem calls.
 * @param parameters.blockNumber - Optional block number for historical reads.
 * @param parameters.blockTag - Optional block tag; defaults to `"latest"` when `blockNumber` is omitted.
 * @param parameters.stateOverride - Optional viem state override.
 * @param parameters.deployless - Optional deployless read mode; defaults to downstream fetchers.
 * @returns The hydrated adapter, including either nested MetaMorpho state or a Vault V2 asset snapshot.
 * @throws {UnsupportedChainIdError} when the client's chain is absent from the address registry.
 * @throws {UnknownFactory} when the configured chain has no MorphoVaultV1Adapter factory.
 * @throws {UnknownOfFactory} when `address` is not an adapter from the configured factory.
 * @throws {viem.BaseError} when an RPC transport failure occurs; its cause chain contains a
 * viem.HttpRequestError, viem.RpcRequestError, viem.TimeoutError, viem.LimitExceededRpcError, viem.SocketClosedError, or viem.WebSocketRequestError (detect with
 * isTransportError).
 * @example
 * ```ts
 * import type { AccrualVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk";
 * import { fetchAccrualVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk-viem";
 * import { createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * const client = createPublicClient({ chain: base, transport: http() });
 * const adapterAddress = "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb";
 *
 * const adapter: AccrualVaultV2MorphoVaultV1Adapter =
 *   await fetchAccrualVaultV2MorphoVaultV1Adapter(adapterAddress, client);
 * ```
 */
// oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
export async function fetchAccrualVaultV2MorphoVaultV1Adapter(
  address: Address,
  client: Client,
  { ...parameters }: DeploylessFetchParameters = {},
) {
  const adapter = await fetchVaultV2MorphoVaultV1Adapter(address, client, parameters);
  const { vaultV2Factory } = getChainAddresses(await getChainId(client));
  const [wrapsVaultV2, shares] = await Promise.all([
    vaultV2Factory
      ? readContract(client, {
          ...parameters,
          address: vaultV2Factory,
          abi: vaultV2FactoryAbi,
          functionName: 'isVaultV2',
          args: [adapter.morphoVaultV1],
        }).catch((error: unknown) => {
          // A factory address may have no code at the requested historical block.
          if (
            error instanceof BaseError &&
            !isTransportError(error) &&
            error.walk((cause) => cause instanceof ContractFunctionZeroDataError)
          ) {
            return false;
          }
          throw error;
        })
      : false,
    readContract(client, {
      ...parameters,
      address: adapter.morphoVaultV1,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [adapter.address],
    }),
  ]);

  const underlyingVault = wrapsVaultV2
    ? await readContract(client, {
        ...parameters,
        address: adapter.address,
        abi: morphoVaultV1AdapterAbi,
        functionName: 'realAssets',
      })
    : await fetchAccrualVault(adapter.morphoVaultV1, client, parameters);

  return new AccrualVaultV2MorphoVaultV1Adapter(adapter, underlyingVault, shares);
}
