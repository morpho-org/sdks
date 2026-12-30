import {
  AccrualPosition,
  AccrualVault,
  AccrualVaultV2,
  AccrualVaultV2MorphoMarketV1Adapter,
  AccrualVaultV2MorphoMarketV1AdapterV2,
  AccrualVaultV2MorphoVaultV1Adapter,
  DEAD_ADDRESS,
  Eip5267Domain,
  getChainAddresses,
  type IAccrualVaultV2Adapter,
  type IVaultV2Allocation,
  Market,
  type MarketId,
  MarketParams,
  Position,
  UnknownFactory,
  UnknownOfFactory,
  UnsupportedVaultV2AdapterError,
  Vault,
  VaultConfig,
  VaultMarketConfig,
  VaultV2,
  VaultV2MidnightAdapter,
  VaultV2MorphoMarketV1Adapter,
  VaultV2MorphoMarketV1AdapterV2,
  VaultV2MorphoVaultV1Adapter,
} from '@morpho-org/blue-sdk';
import {
  type Address,
  type Client,
  type ContractFunctionReturnType,
  erc20Abi,
  type Hash,
  type Hex,
  isAddressEqual,
  zeroAddress,
} from 'viem';
import { getBlock, getBlockNumber, getChainId, readContract } from 'viem/actions';

import type { DeploylessFetchParameters, FetchParameters } from '../../types.js';

import {
  midnightAdapterFactoryAbi,
  morphoMarketV1AdapterV2FactoryAbi,
  morphoVaultV1AdapterFactoryAbi,
  vaultV2Abi,
  vaultV2FactoryAbi,
} from '../../abis.js';
import { readDeploylessContract } from '../../deployless.js';
import {
  getUnsupportedVaultV2Adapter,
  isUnknownOfFactoryError,
  MarketParamsIdMismatchError,
} from '../../error.js';
import {
  abi as getAccrualVaultV2Abi,
  code as getAccrualVaultV2Code,
  deployedCode as getAccrualVaultV2DeployedCode,
} from '../../queries/vault-v2/GetAccrualVaultV2.js';
import { abi, code, deployedCode } from '../../queries/vault-v2/GetVaultV2.js';
import { catchRevertOnly, isContractRevertError, isTransportError } from '../../utils.js';
import { fetchMarket } from '../Market.js';
import { fetchAccrualPosition } from '../Position.js';
import { fetchToken } from '../Token.js';
import { withVaultV2AdapterFactory } from './unsupportedVaultV2Adapter.js';
import { readAccrualVaultV2Adapter } from './VaultV2Adapter.js';
import {
  toAccrualVaultV2MidnightAdapter,
  toVaultV2MidnightAdapter,
} from './VaultV2MidnightAdapter.js';

/**
 * Fetches VaultV2 state and liquidity-cap data.
 *
 * Reads token metadata, vault accounting, fee configuration and recipient share eligibility,
 * adapter addresses, the configured liquidity adapter, liquidity data, and cap allocations for
 * supported liquidity adapters. Uses the deployless `GetVaultV2` query by default and falls back
 * to multicall when allowed.
 *
 * `MorphoMarketV1Adapter` has zero support as a VaultV2 liquidity adapter. This fetcher loads
 * liquidity allocations for `MorphoVaultV1Adapter`, `MorphoMarketV1AdapterV2`, and
 * `VaultV2MidnightAdapter`; when a vault configures the non-V2 market adapter as
 * `liquidityAdapter`, the returned `VaultV2` preserves the adapter address and liquidity data but
 * leaves `liquidityAllocations` undefined. Fetch `MorphoMarketV1Adapter` through
 * `fetchVaultV2Adapter` when it is used as a regular adapter.
 *
 * Only `name`, `symbol` and `eip712Domain` resolve to `undefined`, and only when the call
 * reverts or the contract has no code. A `name`/`symbol` that does not decode as `string` is
 * retried as `bytes32`; a malformed `bytes32` retry or `eip712Domain()` result throws
 * `MalformedTokenMetadataError`, and transport errors propagate.
 * On direct-read fallback, required vault-state errors take precedence over concurrent
 * non-transport share-token metadata errors, so code-less vaults reject with
 * `ContractFunctionExecutionError`. Metadata transport errors propagate immediately.
 *
 * @param address - Address of the VaultV2 to fetch.
 * @param client - Viem client used for deployless reads or multicalls.
 * @param parameters.account - Optional account passed to viem calls.
 * @param parameters.blockNumber - Optional block number for historical reads.
 * @param parameters.blockTag - Optional block tag for historical reads.
 * @param parameters.stateOverride - Optional viem state override.
 * @param parameters.deployless - Optional deployless read mode; defaults to `true`.
 * @returns The hydrated `VaultV2` entity. `liquidityAllocations` is undefined when no liquidity
 *   adapter is configured or when the configured liquidity adapter is unsupported.
 * @throws {UnsupportedChainIdError} when the client's chain is absent from the address registry.
 * @throws {UnknownFactory} when the configured chain has no VaultV2 factory.
 * @throws {UnknownOfFactory} when `address` is not a VaultV2 from the configured factory.
 * @throws {UnknownTokenError} when vault-state reads succeed but the share token's
 *   `decimals()` reverts, returns undecodable data, or is out of range.
 * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
 *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
 *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
 * @throws {UnsupportedVaultV2AdapterError} when a recognized liquidity adapter is configured with
 *   unsupported liquidity data.
 * @throws {viem.BaseError} when an RPC transport failure occurs; its cause chain contains a
 * viem.HttpRequestError, viem.RpcRequestError, viem.TimeoutError, viem.LimitExceededRpcError, viem.SocketClosedError, or viem.WebSocketRequestError (detect with
 * isTransportError).
 * @example
 * ```ts
 * import type { VaultV2 } from "@morpho-org/blue-sdk";
 * import { fetchVaultV2 } from "@morpho-org/blue-sdk-viem";
 * import { createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * const client = createPublicClient({ chain: base, transport: http() });
 * const vaultV2Address = "0xfDE48B9B8568189f629Bc5209bf5FA826336557a";
 *
 * const vault: VaultV2 = await fetchVaultV2(vaultV2Address, client);
 * ```
 */
// oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
export async function fetchVaultV2(
  address: Address,
  client: Client,
  parameters: DeploylessFetchParameters = {},
) {
  try {
    return await readVaultV2(address, client, parameters);
  } catch (error) {
    throw await withVaultV2AdapterFactory(client, { error, parameters });
  }
}

/**
 * Reads one Vault V2 for {@link fetchVaultV2}. An unsupported adapter error does not name the
 * adapter's factory, so internal callers that discard it make no extra read.
 */
// oxlint-disable-next-line eslint/max-params -- internal reader preserves the public fetch signature
async function readVaultV2(
  address: Address,
  client: Client,
  { deployless = true, ...parameters }: DeploylessFetchParameters = {},
) {
  const {
    morphoVaultV1AdapterFactory,
    morphoMarketV1AdapterV2Factory,
    midnightAdapterFactory,
    vaultV2Factory,
  } = getChainAddresses(await getChainId(client));

  if (!vaultV2Factory) {
    throw new UnknownFactory();
  }

  if (deployless) {
    try {
      // The RPC is trusted: accounting and adapter data are not cross-checked. See THREAT_MODEL.md, RPC.
      const { token, isLiquidityAdapterKnown, liquidityAllocations, ...vault } =
        await readDeploylessContract(client, {
          ...parameters,
          abi,
          code,
          deployedCode,
          functionName: 'query',
          args: [
            address,
            vaultV2Factory,
            morphoVaultV1AdapterFactory ?? zeroAddress,
            morphoMarketV1AdapterV2Factory ?? zeroAddress,
            midnightAdapterFactory ?? zeroAddress,
          ],
        });

      return new VaultV2({
        ...token,
        ...vault,
        address,
        adapters: [...vault.adapters],
        liquidityAllocations: isLiquidityAdapterKnown ? [...liquidityAllocations] : undefined,
      });
    } catch (error) {
      throwUnrecoverableVaultV2QueryError(error, deployless);
    }
  }

  const [
    token,
    isVaultV2,
    asset,
    totalSupply,
    _totalAssets,
    performanceFee,
    managementFee,
    virtualShares,
    lastUpdate,
    maxRate,
    liquidityAdapter,
    liquidityData,
    adaptersLength,
    performanceFeeRecipient,
    managementFeeRecipient,
    deadShares,
  ] = await fetchVaultV2State(client, {
    address,
    vaultV2Factory,
    deployless,
    parameters,
  });

  if (!isVaultV2) {
    throw new UnknownOfFactory(vaultV2Factory, address);
  }

  const [
    performanceFeeRecipientCanReceiveShares,
    managementFeeRecipientCanReceiveShares,
    deadAssets,
  ] = await Promise.all([
    performanceFee > 0n
      ? readContract(client, {
          ...parameters,
          address,
          abi: vaultV2Abi,
          functionName: 'canReceiveShares',
          args: [performanceFeeRecipient],
        })
      : true,
    managementFee > 0n
      ? readContract(client, {
          ...parameters,
          address,
          abi: vaultV2Abi,
          functionName: 'canReceiveShares',
          args: [managementFeeRecipient],
        })
      : true,
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'convertToAssets',
      args: [deadShares],
    }),
  ]);

  const { adapters, liquidityAllocations } = await fetchVaultV2Liquidity(client, {
    address,
    parameters,
    liquidityAdapter,
    liquidityData,
    adaptersLength,
    morphoVaultV1AdapterFactory,
    morphoMarketV1AdapterV2Factory,
    midnightAdapterFactory,
  });

  return new VaultV2({
    ...token,
    asset,
    _totalAssets,
    totalSupply,
    virtualShares,
    maxRate,
    lastUpdate,
    adapters,
    liquidityAdapter,
    liquidityData,
    liquidityAllocations,
    performanceFee,
    managementFee,
    performanceFeeRecipient,
    managementFeeRecipient,
    performanceFeeRecipientCanReceiveShares,
    managementFeeRecipientCanReceiveShares,
    deadShares,
    deadAssets,
  });
}

/**
 * Rethrows a deployless `fetchVaultV2` failure that the multicall fallback cannot recover from:
 * transport errors, unsupported adapters, `UnknownOfFactory` and any failure under
 * `deployless: "force"`. Returns for every other failure so the caller falls back.
 */
function throwUnrecoverableVaultV2QueryError(
  error: unknown,
  deployless: NonNullable<DeploylessFetchParameters['deployless']>,
) {
  if (isTransportError(error)) {
    throw error;
  }

  const unsupportedAdapter = getUnsupportedVaultV2Adapter(error);
  if (unsupportedAdapter != null) {
    throw new UnsupportedVaultV2AdapterError(unsupportedAdapter);
  }

  if (deployless === 'force' || isUnknownOfFactoryError(error)) {
    throw error;
  }
}

async function fetchVaultV2State(
  client: Client,
  {
    address,
    vaultV2Factory,
    deployless,
    parameters,
  }: {
    readonly address: Address;
    readonly vaultV2Factory: Address;
    readonly deployless: NonNullable<DeploylessFetchParameters['deployless']>;
    readonly parameters: FetchParameters;
  },
) {
  const token = fetchToken(address, client, { ...parameters, deployless }).then(
    (value) => ({ status: 'fulfilled' as const, value }),
    (reason: unknown) => {
      if (isTransportError(reason)) {
        throw reason;
      }
      return { status: 'rejected' as const, reason };
    },
  );
  const state = Promise.all([
    readContract(client, {
      ...parameters,
      address: vaultV2Factory,
      abi: vaultV2FactoryAbi,
      functionName: 'isVaultV2',
      args: [address],
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'asset',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'totalSupply',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: '_totalAssets',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'performanceFee',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'managementFee',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'virtualShares',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'lastUpdate',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'maxRate',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'liquidityAdapter',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'liquidityData',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'adaptersLength',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'performanceFeeRecipient',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'managementFeeRecipient',
    }),
    readContract(client, {
      ...parameters,
      address,
      abi: vaultV2Abi,
      functionName: 'balanceOf',
      args: [DEAD_ADDRESS],
    }),
  ]);
  const [metadata, vaultState] = await Promise.all([token, state]);
  if (metadata.status === 'rejected') {
    throw metadata.reason;
  }
  return [metadata.value, ...vaultState] as const;
}

async function fetchVaultV2Liquidity(
  client: Client,
  {
    address,
    parameters,
    liquidityAdapter,
    liquidityData,
    adaptersLength,
    morphoVaultV1AdapterFactory,
    morphoMarketV1AdapterV2Factory,
    midnightAdapterFactory,
  }: {
    readonly address: Address;
    readonly parameters: FetchParameters;
    readonly liquidityAdapter: Address;
    readonly liquidityData: Hex;
    readonly adaptersLength: bigint;
    readonly morphoVaultV1AdapterFactory?: Address;
    readonly morphoMarketV1AdapterV2Factory?: Address;
    readonly midnightAdapterFactory?: Address;
  },
) {
  const [
    hasMorphoVaultV1LiquidityAdapter,
    hasMorphoMarketV1AdapterV2LiquidityAdapter,
    hasMidnightLiquidityAdapter,
    ...adapters
  ] = await Promise.all([
    morphoVaultV1AdapterFactory != null && liquidityAdapter !== zeroAddress
      ? readContract(client, {
          address: morphoVaultV1AdapterFactory,
          abi: morphoVaultV1AdapterFactoryAbi,
          functionName: 'isMorphoVaultV1Adapter',
          args: [liquidityAdapter],
          ...parameters,
        })
      : undefined,
    morphoMarketV1AdapterV2Factory != null && liquidityAdapter !== zeroAddress
      ? readContract(client, {
          address: morphoMarketV1AdapterV2Factory,
          abi: morphoMarketV1AdapterV2FactoryAbi,
          functionName: 'isMorphoMarketV1AdapterV2',
          args: [liquidityAdapter],
          ...parameters,
        })
      : undefined,
    midnightAdapterFactory != null && liquidityAdapter !== zeroAddress
      ? readContract(client, {
          address: midnightAdapterFactory,
          abi: midnightAdapterFactoryAbi,
          functionName: 'isCreated',
          args: [liquidityAdapter],
          ...parameters,
        }).catch(catchRevertOnly(false))
      : false,
    ...Array.from({ length: Number(adaptersLength) }, (_, i) =>
      readContract(client, {
        ...parameters,
        address,
        abi: vaultV2Abi,
        functionName: 'adapters',
        args: [BigInt(i)],
      }),
    ),
  ]);

  if (hasMorphoVaultV1LiquidityAdapter && liquidityData !== '0x') {
    throw new UnsupportedVaultV2AdapterError(liquidityAdapter);
  }

  let liquidityAdapterIds: Hash[] | undefined;
  if (hasMorphoVaultV1LiquidityAdapter) {
    liquidityAdapterIds = [VaultV2MorphoVaultV1Adapter.adapterCapId(liquidityAdapter)];
  }
  if (hasMorphoMarketV1AdapterV2LiquidityAdapter) {
    const marketParams = MarketParams.fromHex(liquidityData);
    liquidityAdapterIds = [
      VaultV2MorphoMarketV1AdapterV2.adapterCapId(liquidityAdapter),
      VaultV2MorphoMarketV1AdapterV2.collateralCapId(marketParams.collateralToken),
      VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(liquidityAdapter, marketParams),
    ];
  }
  if (hasMidnightLiquidityAdapter) {
    liquidityAdapterIds = [VaultV2MidnightAdapter.adapterCapId(liquidityAdapter)];
  }

  let liquidityAllocations: IVaultV2Allocation[] | undefined;
  if (liquidityAdapterIds != null) {
    liquidityAllocations = await Promise.all(
      liquidityAdapterIds.map(async (id) => {
        const [absoluteCap, relativeCap, allocation] = await Promise.all([
          readContract(client, {
            ...parameters,
            address,
            abi: vaultV2Abi,
            functionName: 'absoluteCap',
            args: [id],
          }),
          readContract(client, {
            ...parameters,
            address,
            abi: vaultV2Abi,
            functionName: 'relativeCap',
            args: [id],
          }),
          readContract(client, {
            ...parameters,
            address,
            abi: vaultV2Abi,
            functionName: 'allocation',
            args: [id],
          }),
        ]);

        return {
          id,
          absoluteCap,
          relativeCap,
          allocation,
        };
      }),
    );
  }

  return { adapters, liquidityAllocations };
}

/**
 * Fetches VaultV2 state with accrual data for capacity calculations.
 *
 * Reads all state fetched by `fetchVaultV2`, the vault asset balance, accrual state for the
 * configured liquidity adapter and every vault adapter (including `VaultV2MidnightAdapter`), and
 * force-deallocate penalties. By default it
 * reads the entire tree in a single deployless call and falls back to sequential multicall reads
 * only for non-transport failures other than deterministic factory or adapter errors; pass
 * `deployless: "force"` to require the deployless query, or `deployless: false` to use multicall
 * reads directly. When a market-adapter liquidity adapter holds no allocation in the liquidity
 * market, that market and its absolute cap are read separately, pinned to the same block as the
 * vault: unless a `blockNumber` is given, the query is then repeated at the latest block number.
 * When the liquidity adapter is a `MorphoVaultV1Adapter` wrapping another Vault V2 (a fee
 * wrapper), the wrapped vault's accrual tree is read the same way and at the same block, and set
 * as the adapter's `accrualVaultV2` so deposit and withdraw capacity reach through it. Only one
 * level is read. The wrapper keeps zero capacity when the wrapped vault's read reverts, when it
 * uses an unsupported adapter or a liquidity adapter without allocation-cap state (a legacy
 * `MorphoMarketV1Adapter`), or when its send or receive gates block or revert for the wrapper's
 * adapter. A `pending` read skips the wrapped vault and keeps zero capacity.
 *
 * `MorphoMarketV1Adapter` has zero support as a VaultV2 liquidity adapter. This fetcher may hydrate
 * that adapter as an accrual adapter, but liquidity cap allocations remain undefined because
 * `fetchVaultV2` only loads allocations for `MorphoVaultV1Adapter`,
 * `MorphoMarketV1AdapterV2` and `VaultV2MidnightAdapter`. Calling `maxDeposit` on the returned
 * `AccrualVaultV2` therefore throws `VaultV2Errors.UnsupportedLiquidityAdapter` for a non-V2
 * market adapter liquidity adapter, with the error's `factory` set to the chain's registered
 * `morphoMarketV1AdapterFactory` that created it.
 * When no `blockNumber` is supplied and `blockTag` is `"latest"` (the default), a sequential
 * fallback or `deployless: false` first resolves the latest block number and pins every read to it,
 * so the snapshot is block-consistent at the cost of one extra `eth_blockNumber` call. A
 * `"safe"`, `"finalized"` or `"earliest"` tag is pinned the same way through one `eth_getBlockByNumber`
 * call, so a fee wrapper and its wrapped vault are read at one block; the deployless path pins it
 * only for a fee wrapper. A `"pending"` tag is passed through unpinned; pass an explicit
 * `blockNumber` for a block-consistent snapshot with it.
 *
 * Only `name`, `symbol` and `eip712Domain` resolve to `undefined`, and only when the call
 * reverts or the contract has no code. A `name`/`symbol` that does not decode as `string` is
 * retried as `bytes32`; a malformed `bytes32` retry or `eip712Domain()` result throws
 * `MalformedTokenMetadataError`, and transport errors propagate.
 * On direct-read fallback, required vault-state errors take precedence over concurrent
 * non-transport share-token metadata errors, so code-less vaults reject with
 * `ContractFunctionExecutionError`. Metadata transport errors propagate immediately.
 *
 * @param address - Address of the VaultV2 to fetch.
 * @param client - Viem client used for deployless reads or multicalls.
 * @param parameters.account - Optional account passed to viem calls.
 * @param parameters.blockNumber - Optional block number for historical reads.
 * @param parameters.blockTag - Optional block tag; defaults to `"latest"` when `blockNumber` is omitted.
 * @param parameters.stateOverride - Optional viem state override.
 * @param parameters.deployless - Optional deployless read mode; defaults to `true`.
 * @returns The hydrated `AccrualVaultV2` entity with asset balance, accrual adapters, and
 *   force-deallocate penalties. A market-adapter liquidity adapter also lists the liquidity market
 *   (and the snapshot its absolute cap) when it holds no allocation there.
 * @throws {UnsupportedChainIdError} when the client's chain is absent from the address registry.
 * @throws {UnknownFactory} when the configured chain has no VaultV2 factory.
 * @throws {UnknownOfFactory} when `address` is not a VaultV2 from the configured factory.
 * @throws {UnknownTokenError} when vault-state reads succeed but the share token's
 *   `decimals()` reverts, returns undecodable data, or is out of range.
 * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
 *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
 *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
 * @throws {UnsupportedVaultV2AdapterError} when the vault or one of its adapters uses an
 *   unsupported adapter class.
 * @throws {UnresolvedBlockNumberError} when a sequential Midnight-adapter read resolves a pending
 *   block.
 * @throws {viem.BaseError} when a read fails with no fallback left (`deployless: "force"`,
 *   `deployless: false`, or a failed sequential fallback).
 * @throws {viem.BaseError} when an RPC transport failure occurs; its cause chain contains a
 * viem.HttpRequestError, viem.RpcRequestError, viem.TimeoutError, viem.LimitExceededRpcError, viem.SocketClosedError, or viem.WebSocketRequestError (detect with
 * isTransportError).
 * @example
 * ```ts
 * import type { AccrualVaultV2 } from "@morpho-org/blue-sdk";
 * import { fetchAccrualVaultV2 } from "@morpho-org/blue-sdk-viem";
 * import { createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 *
 * const client = createPublicClient({ chain: base, transport: http() });
 * const vaultV2Address = "0xfDE48B9B8568189f629Bc5209bf5FA826336557a";
 *
 * const vault: AccrualVaultV2 = await fetchAccrualVaultV2(vaultV2Address, client);
 * ```
 */
// oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
export async function fetchAccrualVaultV2(
  address: Address,
  client: Client,
  { deployless = true, ...parameters }: DeploylessFetchParameters = {},
) {
  return fetchAccrualVaultV2Tree(client, {
    address,
    deployless,
    parameters,
    hydrateWrappedVaultV2: true,
    nameAdapterFactory: true,
  });
}

/**
 * Reads the accrual tree of one Vault V2. With `hydrateWrappedVaultV2`, also reads the Vault V2
 * wrapped by its liquidity adapter, without hydrating that vault's own wrapped vault, so
 * a cycle of wrappers cannot recurse. With `nameAdapterFactory`, an unsupported adapter error
 * names the adapter's factory. The extra read reuses the caller's block selector unless the
 * fetch has resolved it to a block number, and is pinned only when a concrete block number is
 * available. Leave the option off if the error is discarded to avoid the extra read.
 */
async function fetchAccrualVaultV2Tree(
  client: Client,
  {
    address,
    deployless,
    parameters,
    hydrateWrappedVaultV2,
    nameAdapterFactory,
  }: {
    readonly address: Address;
    readonly deployless: NonNullable<DeploylessFetchParameters['deployless']>;
    readonly parameters: FetchParameters;
    readonly hydrateWrappedVaultV2: boolean;
    readonly nameAdapterFactory: boolean;
  },
) {
  const toThrown = async (error: unknown, readAt: FetchParameters) =>
    nameAdapterFactory ? withVaultV2AdapterFactory(client, { error, parameters: readAt }) : error;

  // The entire accrual tree can be read in a single deployless call. When it succeeds there is
  // nothing left to fetch, so return early and skip the sequential multicall fan-out below.
  // Deterministic errors would be raised identically by the multicall path, so they are not retried;
  // remaining non-transport deployless failures fall back to sequential reads.
  let queried: AccrualVaultV2 | undefined;
  if (deployless) {
    try {
      // The RPC is trusted: accounting and adapter data are not cross-checked. See THREAT_MODEL.md, RPC.
      const vault = await fetchAccrualVaultV2WithQuery(address, client, parameters);
      if (
        findMissingLiquidityMarket(vault) == null &&
        (!hydrateWrappedVaultV2 || findWrappedLiquidityVaultV2(vault) == null)
      ) {
        return vault;
      }
      queried = vault;
    } catch (error) {
      if (
        deployless === 'force' ||
        isTransportError(error) ||
        error instanceof UnknownFactory ||
        error instanceof UnknownOfFactory ||
        error instanceof UnsupportedVaultV2AdapterError ||
        error instanceof MarketParamsIdMismatchError
      ) {
        throw await toThrown(error, parameters);
      }
    }
  }

  let readParameters = parameters;
  const blockTag = parameters.blockTag ?? 'latest';
  // A wrapper and its wrapped vault must share one block, so a wrapper read also pins the other
  // moving tags; `pending` has no block number to pin and skips the wrapped vault instead.
  const wrapsVaultV2 =
    hydrateWrappedVaultV2 && (queried == null || findWrappedLiquidityVaultV2(queried) != null);
  if (
    parameters.blockNumber == null &&
    blockTag !== 'pending' &&
    (blockTag === 'latest' || wrapsVaultV2)
  ) {
    const { blockTag: _blockTag, ...rest } = parameters;
    readParameters = {
      ...rest,
      blockNumber:
        blockTag === 'latest'
          ? await getBlockNumber(client, { cacheTime: 0 })
          : (await getBlock(client, { blockTag })).number,
    };
  }

  // Retry an eligible query or liquidity-fill failure once using the sequential path.
  for (let attempt = 0; ; attempt++) {
    const useQuery = queried != null && attempt === 0;
    try {
      let vault: AccrualVaultV2;
      if (queried != null && useQuery) {
        // The query and its liquidity-market fill must use the same block.
        vault =
          readParameters === parameters
            ? queried
            : await fetchAccrualVaultV2WithQuery(address, client, readParameters);
      } else {
        vault = await fetchAccrualVaultV2Sequentially(client, {
          address,
          readParameters,
          deployless,
        });
      }
      vault = await fillVaultV2LiquidityMarket(client, {
        vault,
        readParameters,
        deployless,
      });
      return hydrateWrappedVaultV2
        ? await fillWrappedLiquidityVaultV2(client, { vault, readParameters, deployless })
        : vault;
    } catch (error) {
      if (
        !useQuery ||
        deployless === 'force' ||
        isTransportError(error) ||
        error instanceof UnknownFactory ||
        error instanceof UnknownOfFactory ||
        error instanceof UnsupportedVaultV2AdapterError ||
        error instanceof MarketParamsIdMismatchError
      ) {
        throw await toThrown(error, readParameters);
      }
    }
  }
}

async function fetchAccrualVaultV2Sequentially(
  client: Client,
  {
    address,
    deployless,
    readParameters,
  }: {
    readonly address: Address;
    readonly deployless: NonNullable<DeploylessFetchParameters['deployless']>;
    readonly readParameters: FetchParameters;
  },
) {
  const vaultV2 = await readVaultV2(address, client, {
    ...readParameters,
    deployless,
  });

  const [assetBalance, liquidityAdapter, ...adapterResults] = await Promise.all([
    readContract(client, {
      ...readParameters,
      address: vaultV2.asset,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [vaultV2.address],
    }),
    vaultV2.liquidityAdapter === zeroAddress
      ? undefined
      : readAccrualVaultV2Adapter(vaultV2.liquidityAdapter, client, {
          ...readParameters,
          deployless,
        }),
    ...vaultV2.adapters.map(async (adapter) => {
      const [accrualAdapter, forceDeallocatePenalty] = await Promise.all([
        readAccrualVaultV2Adapter(adapter, client, {
          ...readParameters,
          deployless,
        }),
        readContract(client, {
          ...readParameters,
          address,
          abi: vaultV2Abi,
          functionName: 'forceDeallocatePenalty',
          args: [adapter],
        }),
      ]);
      return { accrualAdapter, forceDeallocatePenalty };
    }),
  ]);

  const adapters = adapterResults.map((r) => r.accrualAdapter);
  const capIds = [
    ...new Set(
      [...adapters, ...(liquidityAdapter == null ? [] : [liquidityAdapter])].flatMap((adapter) => {
        const ids: Hash[] = [VaultV2MorphoVaultV1Adapter.adapterCapId(adapter.address)];
        if (adapter instanceof AccrualVaultV2MorphoMarketV1Adapter) {
          for (const params of adapter.marketParamsList) {
            ids.push(VaultV2MorphoMarketV1Adapter.adapterMarketCapId(adapter.address, params));
          }
        }
        if (adapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2) {
          for (const { params } of adapter.markets) {
            ids.push(VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(adapter.address, params));
          }
        }
        return ids;
      }),
    ),
  ];
  const absoluteCaps = Object.fromEntries(
    await Promise.all(
      capIds.map(
        async (id) =>
          [
            id,
            await readContract(client, {
              ...readParameters,
              address,
              abi: vaultV2Abi,
              functionName: 'absoluteCap',
              args: [id],
            }),
          ] as const,
      ),
    ),
  );
  const forceDeallocatePenalties = Object.fromEntries(
    adapterResults.map((r) => [r.accrualAdapter.address, r.forceDeallocatePenalty]),
  );

  return new AccrualVaultV2(
    { ...vaultV2, absoluteCaps },
    liquidityAdapter,
    adapters,
    assetBalance,
    forceDeallocatePenalties,
  );
}

function findMissingLiquidityMarket(vault: AccrualVaultV2) {
  const liquidityAdapter = vault.accrualLiquidityAdapter;
  // A MorphoMarketV1Adapter keeps its configured params even for a market not created yet, whose
  // position snapshot carries zeroed params.
  let markets: readonly (Market | MarketParams)[];
  if (liquidityAdapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2) {
    markets = liquidityAdapter.markets;
  } else if (liquidityAdapter instanceof AccrualVaultV2MorphoMarketV1Adapter) {
    markets = liquidityAdapter.marketParamsList;
  } else {
    return undefined;
  }

  if (vault.liquidityData === '0x') {
    return undefined;
  }
  const params = MarketParams.fromHex(vault.liquidityData);
  if (markets.some(({ id }) => id === params.id)) {
    return undefined;
  }

  return { liquidityAdapter, params };
}

async function fillVaultV2LiquidityMarket(
  client: Client,
  {
    vault,
    readParameters,
    deployless,
  }: {
    readonly vault: AccrualVaultV2;
    readonly readParameters: FetchParameters;
    readonly deployless: NonNullable<DeploylessFetchParameters['deployless']>;
  },
) {
  const missing = findMissingLiquidityMarket(vault);
  if (missing == null) {
    return vault;
  }
  const { liquidityAdapter, params } = missing;
  const isAdapterV2 = liquidityAdapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2;
  const capId = isAdapterV2
    ? VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(liquidityAdapter.address, params)
    : VaultV2MorphoMarketV1Adapter.adapterMarketCapId(liquidityAdapter.address, params);
  const [entry, cap] = await Promise.all([
    isAdapterV2
      ? fetchMarket(params.id, client, { ...readParameters, deployless })
      : fetchAccrualPosition(liquidityAdapter.address, params.id, client, {
          ...readParameters,
          deployless,
        }),
    readContract(client, {
      ...readParameters,
      address: vault.address,
      abi: vaultV2Abi,
      functionName: 'absoluteCap',
      args: [capId],
    }),
  ]);
  const [enrichedLiquidityAdapter, ...accrualAdapters] = [
    liquidityAdapter,
    ...vault.accrualAdapters,
  ].map((adapter) => {
    if (!isAddressEqual(adapter.address, liquidityAdapter.address)) {
      return adapter;
    }
    if (adapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2 && entry instanceof Market) {
      return new AccrualVaultV2MorphoMarketV1AdapterV2(adapter, [...adapter.markets, entry]);
    }
    if (
      adapter instanceof AccrualVaultV2MorphoMarketV1Adapter &&
      entry instanceof AccrualPosition
    ) {
      return new AccrualVaultV2MorphoMarketV1Adapter(adapter, [...adapter.positions, entry]);
    }
    return adapter;
  });

  return new AccrualVaultV2(
    { ...vault, absoluteCaps: { ...vault.absoluteCaps, [capId]: cap } },
    enrichedLiquidityAdapter,
    accrualAdapters,
    vault.assetBalance,
    vault.forceDeallocatePenalties,
  );
}

function findWrappedLiquidityVaultV2(vault: AccrualVaultV2) {
  const liquidityAdapter = vault.accrualLiquidityAdapter;
  if (
    !(liquidityAdapter instanceof AccrualVaultV2MorphoVaultV1Adapter) ||
    liquidityAdapter.underlyingVaultV2Assets == null ||
    liquidityAdapter.accrualVaultV2 != null
  ) {
    return undefined;
  }
  return { liquidityAdapter, underlyingVaultV2Assets: liquidityAdapter.underlyingVaultV2Assets };
}

/**
 * Hydrates the Vault V2 wrapped by a fee wrapper's liquidity adapter at the wrapper's block, so
 * deposit and withdraw capacity flow through to it. A wrapped vault whose read reverts, that uses
 * an unsupported adapter or a liquidity adapter without allocation-cap state, or whose gate blocks
 * or reverts for the wrapper's adapter, and a `pending` read, keep the zero-capacity asset snapshot
 * instead of failing the wrapper's read.
 */
async function fillWrappedLiquidityVaultV2(
  client: Client,
  {
    vault,
    readParameters,
    deployless,
  }: {
    readonly vault: AccrualVaultV2;
    readonly readParameters: FetchParameters;
    readonly deployless: NonNullable<DeploylessFetchParameters['deployless']>;
  },
) {
  const wrapped = findWrappedLiquidityVaultV2(vault);
  if (wrapped == null || readParameters.blockNumber == null) {
    return vault;
  }
  const { liquidityAdapter, underlyingVaultV2Assets } = wrapped;

  let accrualVaultV2: AccrualVaultV2;
  try {
    accrualVaultV2 = await fetchAccrualVaultV2Tree(client, {
      address: liquidityAdapter.morphoVaultV1,
      deployless,
      parameters: readParameters,
      hydrateWrappedVaultV2: false,
      nameAdapterFactory: false,
    });
  } catch (error) {
    // A revert in the wrapped vault's own reads, such as a fee-recipient gate, must not fail the
    // wrapper's read; transport errors still propagate.
    if (
      error instanceof UnsupportedVaultV2AdapterError ||
      (!isTransportError(error) && isContractRevertError(error))
    ) {
      return vault;
    }
    throw error;
  }
  // A legacy `MorphoMarketV1Adapter` liquidity adapter reads without liquidity allocations, so its
  // `maxDeposit` would throw; keep the zero-capacity snapshot instead.
  if (
    accrualVaultV2.liquidityAdapter !== zeroAddress &&
    (accrualVaultV2.accrualLiquidityAdapter == null || accrualVaultV2.liquidityAllocations == null)
  ) {
    return vault;
  }
  // The wrapped vault gates the adapter, not the end user, on both deposit and withdrawal; a
  // reverting gate blocks that route onchain too.
  const gates = await Promise.all(
    (['canSendAssets', 'canReceiveShares', 'canSendShares', 'canReceiveAssets'] as const).map(
      (functionName) =>
        readContract(client, {
          ...readParameters,
          address: accrualVaultV2.address,
          abi: vaultV2Abi,
          functionName,
          args: [liquidityAdapter.address],
        }).catch(catchRevertOnly(false)),
    ),
  );
  if (gates.includes(false)) {
    return vault;
  }

  const hydrated = new AccrualVaultV2MorphoVaultV1Adapter(
    liquidityAdapter,
    underlyingVaultV2Assets,
    liquidityAdapter.shares,
    accrualVaultV2,
  );
  // The deployless query builds the liquidity adapter and its `accrualAdapters` entry separately;
  // both must carry the hydrated state because `accrueInterest` reuses the registered instance.
  return new AccrualVaultV2(
    { ...vault },
    hydrated,
    vault.accrualAdapters.map((adapter) =>
      isAddressEqual(adapter.address, hydrated.address) ? hydrated : adapter,
    ),
    vault.assetBalance,
    vault.forceDeallocatePenalties,
  );
}

/** @internal Decoded shape of the deployless `GetAccrualVaultV2.query` response. */
type AccrualVaultV2QueryResponse = ContractFunctionReturnType<
  typeof getAccrualVaultV2Abi,
  'view',
  'query'
>;

/** @internal Mirrors the `AdapterType` enum encoded by `GetAccrualVaultV2.sol`. */
const AdapterType = {
  Unknown: 0,
  MorphoVaultV1: 1,
  MorphoMarketV1: 2,
  MorphoMarketV1AdapterV2: 3,
  Midnight: 4,
  MorphoVaultV1WrappingVaultV2: 5,
} as const;

/** @internal Rebuilds a `Market` from a deployless `GetAccrualVaultV2` market response. */
function toMarket(
  response: AccrualVaultV2QueryResponse['adapters'][number]['marketV1Positions'][number]['market'],
  adaptiveCurveIrm: Address,
): Market {
  return new Market({
    params: new MarketParams(response.marketParams),
    ...response.market,
    price: response.hasPrice ? response.price : undefined,
    rateAtTarget: isAddressEqual(response.marketParams.irm, adaptiveCurveIrm)
      ? response.rateAtTarget
      : undefined,
    deadSupplyShares: response.deadSupplyShares,
  });
}

function toNestedVaultV2Adapter(adapter: AccrualVaultV2QueryResponse['adapters'][number]) {
  return new AccrualVaultV2MorphoVaultV1Adapter(
    {
      address: adapter.adapter,
      parentVault: adapter.parentVault,
      skimRecipient: adapter.skimRecipient,
      morphoVaultV1: adapter.morphoVaultV1,
      parentAllocation: adapter.vaultV1ParentAllocation,
    },
    adapter.underlyingVaultV2Assets,
    adapter.vaultV1Shares,
  );
}

/** @internal Rebuilds one accrued adapter from a deployless `GetAccrualVaultV2` adapter response. */
function toAccrualAdapter(
  adapter: AccrualVaultV2QueryResponse['adapters'][number],
  {
    adaptiveCurveIrm,
    morphoMarketV1AdapterFactory,
  }: {
    readonly adaptiveCurveIrm: Address;
    readonly morphoMarketV1AdapterFactory: Address | undefined;
  },
): IAccrualVaultV2Adapter {
  const base = {
    address: adapter.adapter,
    parentVault: adapter.parentVault,
    skimRecipient: adapter.skimRecipient,
  };

  switch (adapter.adapterType) {
    case AdapterType.MorphoVaultV1WrappingVaultV2:
      return toNestedVaultV2Adapter(adapter);

    case AdapterType.MorphoVaultV1: {
      const { morphoVaultV1, vaultV1 } = adapter;

      const vault = new Vault({
        // Build the immutable token config through `VaultConfig` so the share token keeps its
        // normalized 18 decimals, matching the multicall `fetchVault` path (a bare `Vault` input
        // omits `decimals`, which `Token` would otherwise default to 0).
        ...new VaultConfig({
          address: morphoVaultV1,
          asset: vaultV1.config.asset,
          symbol: vaultV1.config.symbol,
          name: vaultV1.config.name,
          decimalsOffset: vaultV1.config.decimalsOffset,
          eip5267Domain: new Eip5267Domain(vaultV1.config.eip5267Domain),
        }),
        owner: vaultV1.owner,
        curator: vaultV1.curator,
        guardian: vaultV1.guardian,
        feeRecipient: vaultV1.feeRecipient,
        skimRecipient: vaultV1.skimRecipient,
        timelock: vaultV1.timelock,
        fee: vaultV1.fee,
        pendingOwner: vaultV1.pendingOwner,
        pendingGuardian: {
          value: vaultV1.pendingGuardian.value,
          validAt: vaultV1.pendingGuardian.validAt,
        },
        pendingTimelock: {
          value: vaultV1.pendingTimelock.value,
          validAt: vaultV1.pendingTimelock.validAt,
        },
        supplyQueue: [...vaultV1.supplyQueue] as MarketId[],
        withdrawQueue: [...vaultV1.withdrawQueue] as MarketId[],
        totalSupply: vaultV1.totalSupply,
        // Overridden by `AccrualVault`: real assets, or max(real + lostAssets, lastTotalAssets) for v1.1.
        totalAssets: 0n,
        lastTotalAssets: vaultV1.lastTotalAssets,
        lostAssets: vaultV1.hasLostAssets ? vaultV1.lostAssets : undefined,
        deadShares: vaultV1.deadShares,
      });

      const allocations = adapter.vaultV1Allocations.map((allocation, i) => {
        const marketId = vaultV1.withdrawQueue[i] as MarketId;
        const market = toMarket(allocation.market, adaptiveCurveIrm);

        return {
          config: new VaultMarketConfig({
            vault: morphoVaultV1,
            marketId,
            cap: allocation.cap,
            pendingCap: {
              value: allocation.pendingCap.value,
              validAt: allocation.pendingCap.validAt,
            },
            removableAt: allocation.removableAt,
            enabled: allocation.enabled,
          }),
          position: new AccrualPosition(
            new Position({
              user: morphoVaultV1,
              marketId,
              supplyShares: allocation.position.supplyShares,
              borrowShares: allocation.position.borrowShares,
              collateral: allocation.position.collateral,
            }),
            market,
          ),
        };
      });

      return new AccrualVaultV2MorphoVaultV1Adapter(
        new VaultV2MorphoVaultV1Adapter({
          ...base,
          morphoVaultV1,
          parentAllocation: adapter.vaultV1ParentAllocation,
        }),
        new AccrualVault(vault, allocations),
        adapter.vaultV1Shares,
      );
    }

    case AdapterType.MorphoMarketV1: {
      const positions = adapter.marketV1Positions.map((entry) => {
        const market = toMarket(entry.market, adaptiveCurveIrm);

        return new AccrualPosition(
          new Position({
            user: adapter.adapter,
            marketId: market.id,
            supplyShares: entry.position.supplyShares,
            borrowShares: entry.position.borrowShares,
            collateral: entry.position.collateral,
          }),
          market,
        );
      });

      return new AccrualVaultV2MorphoMarketV1Adapter(
        new VaultV2MorphoMarketV1Adapter({
          ...base,
          // Read from the adapter, not derived from `idToMarketParams`, so the configured
          // params survive for a market listed on the adapter but not yet created in Morpho.
          marketParamsList: adapter.marketV1Positions.map(
            (entry) => new MarketParams(entry.marketParams),
          ),
          // The query classifies an adapter as MorphoMarketV1 only when this factory created it.
          factory: morphoMarketV1AdapterFactory,
        }),
        positions,
      );
    }

    case AdapterType.MorphoMarketV1AdapterV2: {
      const markets = adapter.marketV1V2Allocations.map((entry) =>
        toMarket(entry.market, adaptiveCurveIrm),
      );

      return new AccrualVaultV2MorphoMarketV1AdapterV2(
        new VaultV2MorphoMarketV1AdapterV2({
          ...base,
          adaptiveCurveIrm: adapter.adaptiveCurveIrm,
          marketIds: adapter.marketV1V2Allocations.map((entry) => entry.marketId as MarketId),
          supplyShares: Object.fromEntries(
            adapter.marketV1V2Allocations.map((entry) => [entry.marketId, entry.supplyShares]),
          ),
        }),
        markets,
      );
    }

    case AdapterType.Midnight: {
      const midnightAdapter = adapter.midnightAdapter;
      return toAccrualVaultV2MidnightAdapter(
        toVaultV2MidnightAdapter(adapter.adapter, midnightAdapter),
        {
          markets: midnightAdapter.markets,
          lastUpdate: midnightAdapter.timestamp,
        },
      );
    }

    default:
      throw new UnsupportedVaultV2AdapterError(adapter.adapter);
  }
}

// oxlint-disable-next-line eslint/max-params -- internal query preserves the public fetch signature
async function fetchAccrualVaultV2WithQuery(
  address: Address,
  client: Client,
  // This reader is deployless-only, so it takes `FetchParameters` (no `deployless` toggle): it
  // never falls back to multicall and always performs the single bytecode call.
  parameters: FetchParameters = {},
) {
  const chainId = await getChainId(client);

  const {
    blue,
    adaptiveCurveIrm,
    vaultV2Factory,
    morphoVaultV1AdapterFactory,
    morphoMarketV1AdapterFactory,
    morphoMarketV1AdapterV2Factory,
    midnightAdapterFactory,
  } = getChainAddresses(chainId);

  if (!vaultV2Factory) {
    throw new UnknownFactory();
  }

  let response: AccrualVaultV2QueryResponse;
  try {
    response = await readDeploylessContract(client, {
      ...parameters,
      abi: getAccrualVaultV2Abi,
      code: getAccrualVaultV2Code,
      deployedCode: getAccrualVaultV2DeployedCode,
      functionName: 'query',
      args: [
        address,
        vaultV2Factory,
        morphoVaultV1AdapterFactory ?? zeroAddress,
        morphoMarketV1AdapterFactory ?? zeroAddress,
        morphoMarketV1AdapterV2Factory ?? zeroAddress,
        midnightAdapterFactory ?? zeroAddress,
        blue,
        adaptiveCurveIrm,
      ],
    });
  } catch (error) {
    if (isTransportError(error)) {
      throw error;
    }

    const unsupportedAdapter = getUnsupportedVaultV2Adapter(error);
    if (unsupportedAdapter != null) {
      throw new UnsupportedVaultV2AdapterError(unsupportedAdapter);
    }

    if (isUnknownOfFactoryError(error)) {
      throw new UnknownOfFactory(vaultV2Factory, address);
    }

    throw error;
  }

  const absoluteCaps: Record<Hash, bigint> = {};
  for (const adapter of [
    ...response.adapters,
    ...(response.hasLiquidityAdapter ? [response.liquidityAdapterInfo] : []),
  ]) {
    absoluteCaps[VaultV2MorphoVaultV1Adapter.adapterCapId(adapter.adapter)] =
      adapter.adapterAbsoluteCap;
    for (const entry of adapter.marketV1Positions) {
      absoluteCaps[
        VaultV2MorphoMarketV1Adapter.adapterMarketCapId(
          adapter.adapter,
          new MarketParams(entry.marketParams),
        )
      ] = entry.absoluteCap;
    }
    for (const entry of adapter.marketV1V2Allocations) {
      absoluteCaps[
        VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
          adapter.adapter,
          new MarketParams(entry.market.marketParams),
        )
      ] = entry.absoluteCap;
    }
  }

  const vaultV2 = new VaultV2({
    ...response.token,
    asset: response.asset,
    _totalAssets: response._totalAssets,
    totalSupply: response.totalSupply,
    virtualShares: response.virtualShares,
    maxRate: response.maxRate,
    lastUpdate: response.lastUpdate,
    address,
    adapters: response.adapters.map((adapter) => adapter.adapter),
    liquidityAdapter: response.liquidityAdapter,
    liquidityData: response.liquidityData,
    liquidityAllocations: response.isLiquidityAdapterKnown
      ? [...response.liquidityAllocations]
      : undefined,
    performanceFee: response.performanceFee,
    managementFee: response.managementFee,
    performanceFeeRecipient: response.performanceFeeRecipient,
    managementFeeRecipient: response.managementFeeRecipient,
    performanceFeeRecipientCanReceiveShares: response.performanceFeeRecipientCanReceiveShares,
    managementFeeRecipientCanReceiveShares: response.managementFeeRecipientCanReceiveShares,
    deadShares: response.deadShares,
    deadAssets: response.deadAssets,
    absoluteCaps,
  });

  let accrualLiquidityAdapter: IAccrualVaultV2Adapter | undefined;
  if (response.hasLiquidityAdapter) {
    const { liquidityAdapterInfo } = response;
    // Members use `response.adapters`; non-members use full `liquidityAdapterInfo`.
    const liquidityAdapter =
      liquidityAdapterInfo.adapterType === AdapterType.Midnight
        ? (response.adapters.find(({ adapter }) =>
            isAddressEqual(adapter, liquidityAdapterInfo.adapter),
          ) ?? liquidityAdapterInfo)
        : liquidityAdapterInfo;
    accrualLiquidityAdapter = toAccrualAdapter(liquidityAdapter, {
      adaptiveCurveIrm,
      morphoMarketV1AdapterFactory,
    });
  }

  const accrualAdapters = response.adapters.map((adapter) =>
    toAccrualAdapter(adapter, { adaptiveCurveIrm, morphoMarketV1AdapterFactory }),
  );

  const forceDeallocatePenalties = Object.fromEntries(
    response.adapters.map((adapter) => [adapter.adapter, adapter.forceDeallocatePenalty]),
  );

  return new AccrualVaultV2(
    vaultV2,
    accrualLiquidityAdapter,
    accrualAdapters,
    response.assetBalance,
    forceDeallocatePenalties,
  );
}
