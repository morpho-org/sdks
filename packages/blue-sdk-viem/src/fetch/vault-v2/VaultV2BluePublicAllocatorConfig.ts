import type { Address, Client, Hash } from 'viem';

import {
  type AccrualVaultV2,
  AccrualVaultV2MorphoMarketV1AdapterV2,
  getChainAddress,
  type IVaultV2Allocation,
  type MarketParams,
  VaultV2BlueMarketPublicAllocatorConfig,
  VaultV2BluePublicAllocatorConfig,
} from '@morpho-org/blue-sdk';
import { getChainId, readContract } from 'viem/actions';

import type { DeploylessFetchParameters, FetchParameters } from '../../types.js';

import { vaultV2Abi, vaultV2BluePublicAllocatorAbi } from '../../abis.js';
import { readDeploylessContract } from '../../deployless.js';
import {
  abi,
  code,
  deployedCode,
} from '../../queries/vault-v2/GetVaultV2BluePublicAllocatorConfig.js';
import { isTransportError } from '../../utils.js';
import { fetchVaultV2BlueMarketPublicAllocatorConfig } from './VaultV2BlueMarketPublicAllocatorConfig.js';

/**
 * Fetches a Vault V2's BluePublicAllocator-wide configuration.
 *
 * Reads `BluePublicAllocator.vaultData(vault)` for the vault's `canPullFromIdle` flag and
 * WAD-scaled `penalty`.
 *
 * @param vault - Vault V2 address.
 * @param client - Viem client used for the contract read.
 * @param parameters.account - Optional account passed to viem calls.
 * @param parameters.blockNumber - Optional block number for historical reads.
 * @param parameters.blockTag - Optional block tag for historical reads.
 * @param parameters.stateOverride - Optional viem state override.
 * @returns The hydrated `VaultV2BluePublicAllocatorConfig` entity with penalty calculations.
 * @throws {UnknownAddressError} when the chain has no BluePublicAllocator deployment.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {viem.BaseError} when the contract read fails.
 * @example
 * ```ts
 * import type { VaultV2BluePublicAllocatorConfig } from "@morpho-org/blue-sdk";
 * import { fetchVaultV2BluePublicAllocatorConfig } from "@morpho-org/blue-sdk-viem";
 * import { type Address, createPublicClient, http } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * const client = createPublicClient({ chain: mainnet, transport: http() });
 * export async function fetchAllocatorConfig(
 *   vault: Address,
 * ): Promise<VaultV2BluePublicAllocatorConfig> {
 *   return fetchVaultV2BluePublicAllocatorConfig(vault, client);
 * }
 * ```
 */
// oxlint-disable-next-line eslint/max-params -- follows the package's address/client/options fetcher convention
export async function fetchVaultV2BluePublicAllocatorConfig(
  vault: Address,
  client: Client,
  parameters: FetchParameters = {},
): Promise<VaultV2BluePublicAllocatorConfig> {
  const chainId = await getChainId(client);
  const allocator = getChainAddress(chainId, 'vaultV2BluePublicAllocator');
  const [canPullFromIdle, penalty] = await readContract(client, {
    ...parameters,
    address: allocator,
    abi: vaultV2BluePublicAllocatorAbi,
    functionName: 'vaultData',
    args: [vault],
  });

  return new VaultV2BluePublicAllocatorConfig({
    vault,
    canPullFromIdle,
    penalty,
  });
}

/**
 * Fetches all BluePublicAllocator and Vault V2 cap data needed to simulate
 * reallocations for one hydrated Vault V2.
 *
 * Only `VaultV2MorphoMarketV1AdapterV2` adapters participate. The function
 * derives every adapter-market id and shared vault allocation id from the
 * hydrated vault, uses one deployless `eth_call` by default, and falls back to
 * direct reads unless deployless mode is forced or the deployless call fails with a transport
 * error.
 *
 * @param vault - Hydrated Vault V2 whose accrued adapters provide the candidate markets.
 * @param client - Viem client used for deployless or direct reads.
 * @param parameters.account - Optional account passed to viem calls.
 * @param parameters.blockNumber - Optional block number for historical reads.
 * @param parameters.blockTag - Optional block tag for historical reads.
 * @param parameters.stateOverride - Optional viem state override.
 * @param parameters.deployless - Deployless mode; defaults to `true`, with direct-read fallback
 *   unless forced or the deployless call fails with a transport error.
 * @param parameters.targetMarketParams - Optional target market whose config and cap ids are fetched even when the adapter has no current position.
 * @returns Vault-wide config when the BluePublicAllocator is authorized, active-adapter set, adapter-market configs keyed by `adapterMarketCapId`, and allocations keyed by derived id.
 * @throws {UnknownAddressError} when the chain has no BluePublicAllocator deployment.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {viem.BaseError} when deployless mode is forced and fails, or when a direct contract read fails.
 * @throws {viem.BaseError} when an RPC transport failure occurs; its cause chain contains a
 * viem.HttpRequestError, viem.RpcRequestError, viem.TimeoutError, viem.LimitExceededRpcError, viem.SocketClosedError, or viem.WebSocketRequestError (detect with
 * isTransportError).
 * @example
 * ```ts
 * import type { AccrualVaultV2 } from "@morpho-org/blue-sdk";
 * import { fetchVaultV2BluePublicAllocatorData } from "@morpho-org/blue-sdk-viem";
 * import { createPublicClient, http } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * const client = createPublicClient({ chain: mainnet, transport: http() });
 * export async function fetchAllocatorData(
 *   vault: AccrualVaultV2,
 * ) {
 *   const data = await fetchVaultV2BluePublicAllocatorData(vault, client);
 *   // data contains publicAllocatorConfig, activeAdapters, marketPublicAllocatorConfigs, and allocations.
 *   return data;
 * }
 * ```
 */
// oxlint-disable-next-line eslint/max-params -- follows the package's entity/client/options fetcher convention
export async function fetchVaultV2BluePublicAllocatorData(
  vault: AccrualVaultV2,
  client: Client,
  {
    deployless = true,
    targetMarketParams,
    ...parameters
  }: DeploylessFetchParameters & {
    readonly targetMarketParams?: MarketParams;
  } = {},
) {
  const chainId = await getChainId(client);
  const allocator = getChainAddress(chainId, 'vaultV2BluePublicAllocator');
  const marketRequests: {
    readonly adapter: Address;
    readonly adapterMarketCapId: Hash;
  }[] = [];
  const adapters = new Set<Address>();
  const allocationIds = new Set<Hash>();

  for (const adapter of vault.accrualAdapters) {
    if (!(adapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2)) {
      continue;
    }
    adapters.add(adapter.address);

    const marketParamsList = adapter.markets.map((market) => market.params);
    if (
      targetMarketParams != null &&
      !marketParamsList.some((marketParams) => marketParams.id === targetMarketParams.id)
    ) {
      marketParamsList.push(targetMarketParams);
    }

    for (const marketParams of marketParamsList) {
      const ids = adapter.ids(marketParams);
      const [, , adapterMarketCapId] = ids;
      marketRequests.push({
        adapter: adapter.address,
        adapterMarketCapId,
      });
      for (const id of ids) {
        allocationIds.add(id);
      }
    }
  }

  const adapterList = [...adapters];
  const allocationIdList = [...allocationIds];

  if (deployless) {
    try {
      return await fetchPublicAllocatorDataWithQuery(client, {
        address: vault.address,
        allocator,
        adapterList,
        marketRequests,
        allocationIdList,
        parameters,
      });
    } catch (error) {
      if (deployless === 'force' || isTransportError(error)) {
        throw error;
      }
    }
  }

  const [isAllocator, publicAllocatorConfig, isActiveAdapters, marketConfigs, allocationValues] =
    await Promise.all([
      readContract(client, {
        ...parameters,
        address: vault.address,
        abi: vaultV2Abi,
        functionName: 'isAllocator',
        args: [allocator],
      }),
      fetchVaultV2BluePublicAllocatorConfig(vault.address, client, parameters),
      Promise.all(
        adapterList.map((adapter) =>
          readContract(client, {
            ...parameters,
            address: allocator,
            abi: vaultV2BluePublicAllocatorAbi,
            functionName: 'isActiveAdapter',
            args: [vault.address, adapter],
          }),
        ),
      ),
      Promise.all(
        marketRequests.map(({ adapter, adapterMarketCapId }) =>
          fetchVaultV2BlueMarketPublicAllocatorConfig(
            vault.address,
            adapter,
            adapterMarketCapId,
            client,
            parameters,
          ),
        ),
      ),
      Promise.all(
        allocationIdList.map(async (id) => {
          const [absoluteCap, relativeCap, allocation] = await Promise.all([
            readContract(client, {
              ...parameters,
              address: vault.address,
              abi: vaultV2Abi,
              functionName: 'absoluteCap',
              args: [id],
            }),
            readContract(client, {
              ...parameters,
              address: vault.address,
              abi: vaultV2Abi,
              functionName: 'relativeCap',
              args: [id],
            }),
            readContract(client, {
              ...parameters,
              address: vault.address,
              abi: vaultV2Abi,
              functionName: 'allocation',
              args: [id],
            }),
          ]);

          return { id, absoluteCap, relativeCap, allocation };
        }),
      ),
    ]);

  const marketPublicAllocatorConfigs: Record<
    Hash,
    VaultV2BlueMarketPublicAllocatorConfig | undefined
  > = {};
  for (const config of marketConfigs) {
    marketPublicAllocatorConfigs[config.adapterMarketCapId] = config;
  }

  const allocations: Record<Hash, IVaultV2Allocation | undefined> = {};
  for (const allocation of allocationValues) {
    allocations[allocation.id] = allocation;
  }

  return {
    publicAllocatorConfig: isAllocator ? publicAllocatorConfig : undefined,
    activeAdapters: new Set(adapterList.filter((_, index) => isActiveAdapters[index])),
    marketPublicAllocatorConfigs,
    allocations,
  };
}

async function fetchPublicAllocatorDataWithQuery(
  client: Client,
  {
    address,
    allocator,
    adapterList,
    marketRequests,
    allocationIdList,
    parameters,
  }: {
    readonly address: Address;
    readonly allocator: Address;
    readonly adapterList: readonly Address[];
    readonly marketRequests: readonly {
      readonly adapter: Address;
      readonly adapterMarketCapId: Hash;
    }[];
    readonly allocationIdList: readonly Hash[];
    readonly parameters: FetchParameters;
  },
) {
  const result = await readDeploylessContract(client, {
    ...parameters,
    abi,
    code,
    deployedCode,
    functionName: 'query',
    args: [allocator, address, adapterList, marketRequests, allocationIdList],
  });

  const marketPublicAllocatorConfigs: Record<
    Hash,
    VaultV2BlueMarketPublicAllocatorConfig | undefined
  > = {};
  for (const config of result.marketConfigs) {
    marketPublicAllocatorConfigs[config.adapterMarketCapId] =
      new VaultV2BlueMarketPublicAllocatorConfig({
        vault: address,
        ...config,
      });
  }

  const allocations: Record<Hash, IVaultV2Allocation | undefined> = {};
  for (const allocation of result.allocations) {
    allocations[allocation.id] = allocation;
  }

  return {
    publicAllocatorConfig: result.isAllocator
      ? new VaultV2BluePublicAllocatorConfig({
          vault: address,
          canPullFromIdle: result.canPullFromIdle,
          penalty: result.penalty,
        })
      : undefined,
    activeAdapters: new Set(adapterList.filter((_, index) => result.isActiveAdapters[index])),
    marketPublicAllocatorConfigs,
    allocations,
  };
}
