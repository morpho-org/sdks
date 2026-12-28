import {
  AccrualVaultV2,
  AccrualVaultV2MidnightAdapter,
  type AccrualVaultV2MorphoMarketV1Adapter,
  AccrualVaultV2MorphoMarketV1AdapterV2,
  AccrualVaultV2MorphoVaultV1Adapter,
  addressesRegistry,
  type ChainAddresses,
  ChainId,
  DEAD_ADDRESS,
  MarketParams,
  marketParamsAbi,
  registerCustomAddresses,
  UnknownFactory,
  UnknownOfFactory,
  UnsupportedVaultV2AdapterError,
  VaultV2,
  VaultV2MidnightAdapter,
  VaultV2MorphoMarketV1Adapter,
  VaultV2MorphoMarketV1AdapterV2,
  VaultV2MorphoVaultV1Adapter,
} from '@morpho-org/blue-sdk';
import { createMockClient, expectReadCall, mockRead } from '@morpho-org/test/mock';
import {
  type Address,
  ContractFunctionExecutionError,
  createClient,
  custom,
  encodeAbiParameters,
  encodeErrorResult,
  erc20Abi,
  type Hex,
  HttpRequestError,
  RawContractError,
  toFunctionSelector,
  zeroAddress,
} from 'viem';
import { base, mainnet } from 'viem/chains';
import { describe, expect, test } from 'vitest';

import {
  encodeReadResult,
  extendRpc,
  mockDeploylessRead,
  mockDeploylessReads,
  mockReadFailure,
} from '../../__test__/viem.js';
import {
  blueAbi,
  erc5267Abi,
  metaMorphoAbi,
  midnightAdapterAbi,
  midnightAdapterFactoryAbi,
  morphoMarketV1AdapterAbi,
  morphoMarketV1AdapterFactoryAbi,
  morphoMarketV1AdapterV2Abi,
  morphoMarketV1AdapterV2FactoryAbi,
  morphoVaultV1AdapterAbi,
  morphoVaultV1AdapterFactoryAbi,
  vaultV2Abi,
  vaultV2FactoryAbi,
} from '../../abis.js';
import { QUERY_ADDRESS } from '../../deployless.js';
import { MarketParamsIdMismatchError } from '../../error.js';
import { abi as marketQueryAbi } from '../../queries/GetMarket.js';
import { abi as vaultQueryAbi } from '../../queries/GetVault.js';
import { abi as accrualVaultV2QueryAbi } from '../../queries/vault-v2/GetAccrualVaultV2.js';
import { abi as vaultV2QueryAbi } from '../../queries/vault-v2/GetVaultV2.js';
import { abi as marketAdapterQueryAbi } from '../../queries/vault-v2/GetVaultV2MorphoMarketV1Adapter.js';
import { abi as marketAdapterV2QueryAbi } from '../../queries/vault-v2/GetVaultV2MorphoMarketV1AdapterV2.js';
import { abi as vaultAdapterQueryAbi } from '../../queries/vault-v2/GetVaultV2MorphoVaultV1Adapter.js';
import { isTransportError } from '../../utils.js';
import { fetchAccrualVaultV2, fetchVaultV2 } from './VaultV2.js';
import { fetchAccrualVaultV2Adapter, fetchVaultV2Adapter } from './VaultV2Adapter.js';
import { fetchVaultV2MorphoMarketV1Adapter } from './VaultV2MorphoMarketV1Adapter.js';
import { fetchVaultV2MorphoMarketV1AdapterV2 } from './VaultV2MorphoMarketV1AdapterV2.js';
import {
  fetchAccrualVaultV2MorphoVaultV1Adapter,
  fetchVaultV2MorphoVaultV1Adapter,
} from './VaultV2MorphoVaultV1Adapter.js';

const CHAIN_ID = ChainId.EthMainnet;
const ADDRESSES = addressesRegistry[CHAIN_ID];
const BASE_ADDRESSES = addressesRegistry[ChainId.BaseMainnet];
const VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN_ID = 9_101_002;
const VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN = {
  ...mainnet,
  id: VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN_ID,
};

const VAULT: Address = '0x1111111111111111111111111111111111111111';
const ASSET: Address = '0x2222222222222222222222222222222222222222';
const ADAPTER: Address = '0x3333333333333333333333333333333333333333';
const ADAPTER_2: Address = '0x4444444444444444444444444444444444444444';
const RECIPIENT: Address = '0x5555555555555555555555555555555555555555';
const ORACLE: Address = '0x6666666666666666666666666666666666666666';
const COLLATERAL: Address = '0x7777777777777777777777777777777777777777';

const emptyMidnightAdapterResponse = {
  parentVault: zeroAddress,
  asset: zeroAddress,
  skimRecipient: zeroAddress,
  midnight: zeroAddress,
  maxTtm: 0n,
  minNetBuyRate: 0n,
  maxNetSellRate: 0n,
  shortfallAllowance: 0n,
  maxMarkets: 0n,
  enterGateFactory: '0x0000000000000000000000000000000000000000',
  durations: [],
  durationAllocations: [],
  markets: [],
  timestamp: 0n,
};

if (
  (addressesRegistry as Record<number, unknown>)[VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN_ID] ==
  null
) {
  registerCustomAddresses({
    addresses: {
      [VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN_ID]: {
        blue: ADDRESSES.blue,
        adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
        vaultV2Factory: ADDRESSES.vaultV2Factory,
      } satisfies ChainAddresses,
    },
  });
}

const MARKET_PARAMS = new MarketParams({
  loanToken: ASSET,
  collateralToken: COLLATERAL,
  oracle: ORACLE,
  irm: ADDRESSES.adaptiveCurveIrm,
  lltv: 860000000000000000n,
});
const ID = MARKET_PARAMS.id;
const MARKET_DATA = encodeAbiParameters([marketParamsAbi], [MARKET_PARAMS]);
const DOMAIN = {
  fields: '0x1f',
  name: 'Vault',
  version: '1',
  chainId: BigInt(CHAIN_ID),
  verifyingContract: VAULT,
  salt: '0x0000000000000000000000000000000000000000000000000000000000000000',
  extensions: [] as readonly bigint[],
} as const;

const tokenResult = {
  asset: ASSET,
  symbol: 'v2MOCK',
  name: 'Vault V2 Mock',
  decimals: 18n,
};

const vaultV2Result = {
  token: tokenResult,
  asset: ASSET,
  _totalAssets: 100n,
  totalSupply: 200n,
  virtualShares: 1n,
  maxRate: 3n,
  lastUpdate: 4n,
  adapters: [ADAPTER_2],
  liquidityAdapter: ADAPTER,
  liquidityData: '0x',
  isLiquidityAdapterKnown: true,
  liquidityAllocations: [
    {
      id: VaultV2MorphoVaultV1Adapter.adapterCapId(ADAPTER),
      absoluteCap: 1_000n,
      relativeCap: 1_000000000000000000n,
      allocation: 100n,
    },
  ],
  performanceFee: 5n,
  managementFee: 6n,
  performanceFeeRecipient: RECIPIENT,
  managementFeeRecipient: RECIPIENT,
  performanceFeeRecipientCanReceiveShares: false,
  managementFeeRecipientCanReceiveShares: false,
  deadShares: 1_000_000_000n,
  deadAssets: 500_000_000n,
} as const;

const marketQueryResult = {
  marketParams: [
    MARKET_PARAMS.loanToken,
    MARKET_PARAMS.collateralToken,
    MARKET_PARAMS.oracle,
    MARKET_PARAMS.irm,
    MARKET_PARAMS.lltv,
  ] as const,
  market: [100n, 200n, 30n, 40n, 5n, 6n] as const,
  hasPrice: true,
  price: 123n,
  rateAtTarget: 456n,
  deadSupplyShares: 1_000_000_000n,
};

function mockTokenReads(handle: ReturnType<typeof createMockClient>) {
  mockRead(handle, {
    address: VAULT,
    abi: erc20Abi,
    functionName: 'decimals',
    result: 18,
  });
  mockRead(handle, {
    address: VAULT,
    abi: erc20Abi,
    functionName: 'symbol',
    result: 'v2MOCK',
  });
  mockRead(handle, {
    address: VAULT,
    abi: erc20Abi,
    functionName: 'name',
    result: 'Vault V2 Mock',
  });
  mockReadFailure(handle, {
    address: VAULT,
    abi: erc5267Abi,
    functionName: 'eip712Domain',
  });
}

const ADAPTER_FACTORY: Address = '0x4444444444444444444444444444444444444444';

/** Mocks the unsupported adapter's `factory()` read: returns `factory`, or reverts when omitted. */
function mockAdapterFactory(handle: ReturnType<typeof createMockClient>, factory?: Address) {
  if (factory == null) {
    mockReadFailure(handle, { address: ADAPTER, abi: midnightAdapterAbi, functionName: 'factory' });
    return;
  }
  mockRead(handle, {
    address: ADAPTER,
    abi: midnightAdapterAbi,
    functionName: 'factory',
    result: factory,
  });
}

/** Block tags of `factory()` reads on the adapter, which only a thrown unsupported adapter error makes. */
function getAdapterFactoryReadBlockTags(handle: ReturnType<typeof createMockClient>) {
  const selector = toFunctionSelector('factory()');
  return handle.request.mock.calls.flatMap(([call]) => {
    if (call.method !== 'eth_call') return [];
    const [tx, blockTag] = call.params as [{ to?: Address; data?: Hex }, unknown];
    return tx.to?.toLowerCase() === ADAPTER.toLowerCase() && tx.data?.startsWith(selector) === true
      ? [blockTag]
      : [];
  });
}

function mockUnrecognizedMidnightAdapter(handle: ReturnType<typeof createMockClient>) {
  const midnightFactory = addressesRegistry[handle.client.chain.id]?.midnightAdapterFactory;
  if (midnightFactory != null) {
    mockRead(handle, {
      address: midnightFactory,
      abi: midnightAdapterFactoryAbi,
      functionName: 'isCreated',
      result: false,
    });
  }
}

function mockVaultV2BaseReads(
  handle: ReturnType<typeof createMockClient>,
  {
    performanceFee = 5n,
    managementFee = 6n,
    canReceiveShares = false,
    factoryAddress = ADDRESSES.vaultV2Factory,
  }: {
    performanceFee?: bigint;
    managementFee?: bigint;
    canReceiveShares?: boolean;
    factoryAddress?: Address;
  } = {},
) {
  mockTokenReads(handle);
  mockUnrecognizedMidnightAdapter(handle);
  mockRead(handle, {
    address: factoryAddress,
    abi: vaultV2FactoryAbi,
    functionName: 'isVaultV2',
    result: true,
  });
  for (const [functionName, result] of [
    ['asset', ASSET],
    ['totalSupply', 200n],
    ['_totalAssets', 100n],
    ['performanceFee', performanceFee],
    ['managementFee', managementFee],
    ['virtualShares', 1n],
    ['lastUpdate', 4n],
    ['maxRate', 3n],
    ['liquidityAdapter', ADAPTER],
    ['liquidityData', '0x'],
    ['adaptersLength', 1n],
    ['performanceFeeRecipient', RECIPIENT],
    ['managementFeeRecipient', RECIPIENT],
  ] as const) {
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName,
      result,
    });
  }
  mockRead(handle, {
    address: VAULT,
    abi: vaultV2Abi,
    functionName: 'adapters',
    result: ADAPTER_2,
  });
  for (const [functionName, result] of [
    ['balanceOf', 1_000_000_000n],
    ['convertToAssets', 500_000_000n],
    ['absoluteCap', 1_000n],
  ] as const)
    mockRead(handle, { address: VAULT, abi: vaultV2Abi, functionName, result });
  if (performanceFee > 0n || managementFee > 0n)
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'canReceiveShares',
      result: canReceiveShares,
    });
}

function mockAccrualVaultV2NoAdaptersReads(handle: ReturnType<typeof createMockClient>) {
  mockVaultV2BaseReads(handle, {
    performanceFee: 0n,
    managementFee: 0n,
  });
  mockRead(handle, {
    address: VAULT,
    abi: vaultV2Abi,
    functionName: 'liquidityAdapter',
    result: zeroAddress,
  });
  mockRead(handle, {
    address: VAULT,
    abi: vaultV2Abi,
    functionName: 'adaptersLength',
    result: 0n,
  });
  mockRead(handle, {
    address: ASSET,
    abi: erc20Abi,
    functionName: 'balanceOf',
    result: 777n,
  });
}

function mockBlockNumber(handle: ReturnType<typeof createMockClient>) {
  extendRpc(handle, async (call, baseRpc) => {
    if (call.method === 'eth_blockNumber') return '0x64';
    return baseRpc(call);
  });
}

function getEthCallBlockTags(handle: ReturnType<typeof createMockClient>) {
  return handle.request.mock.calls
    .filter(([call]) => call.method === 'eth_call')
    .map(([call]) => (call.params as readonly unknown[] | undefined)?.[1]);
}

function mockVaultV2AllocationReads(
  handle: ReturnType<typeof createMockClient>,
  ids: readonly `0x${string}`[],
) {
  const [adapterCapId] = ids;
  for (const id of ids) {
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'absoluteCap',
      result: 1_000n,
    });
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'relativeCap',
      result: 1_000000000000000000n,
    });
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'allocation',
      result: id === adapterCapId ? 100n : 0n,
    });
  }
}

function contractRevert(errorName: 'UnknownOfFactory' | 'UnsupportedVaultV2Adapter') {
  const abi = [
    {
      type: 'error',
      name: 'UnknownOfFactory',
      inputs: [{ type: 'address' }, { type: 'address' }],
    },
    {
      type: 'error',
      name: 'UnsupportedVaultV2Adapter',
      inputs: [{ type: 'address' }],
    },
  ] as const;

  return new RawContractError({
    data: encodeErrorResult({
      abi,
      errorName,
      args:
        errorName === 'UnsupportedVaultV2Adapter' ? [ADAPTER] : [ADDRESSES.vaultV2Factory, VAULT],
    }),
  });
}

describe('fetchVaultV2', () => {
  test('uses the deployless Vault V2 query', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, vaultV2QueryAbi, 'query', vaultV2Result);

    const vault = await fetchVaultV2(VAULT, handle.client);

    expect(vault).toBeInstanceOf(VaultV2);
    expect(vault.address).toBe(VAULT);
    expect(vault.asset).toBe(ASSET);
    expect(vault.adapters).toEqual([ADAPTER_2]);
    expect(vault.liquidityAllocations?.[0]?.allocation).toBe(100n);
    expect(vault.performanceFeeRecipientCanReceiveShares).toBe(false);
    expect(vault.managementFeeRecipientCanReceiveShares).toBe(false);
    expect(vault.deadShares).toBe(1_000_000_000n);
    expect(vault.deadAssets).toBe(500_000_000n);
  });

  test('omits deployless liquidity allocations for unknown liquidity adapters', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, vaultV2QueryAbi, 'query', {
      ...vaultV2Result,
      isLiquidityAdapterKnown: false,
    });

    const vault = await fetchVaultV2(VAULT, handle.client, {});

    expect(vault.liquidityAllocations).toBeUndefined();
  });

  test('throws UnknownFactory when the chain has no Vault V2 factory', async () => {
    const { client } = createMockClient({
      ...mainnet,
      id: ChainId.CornMainnet,
    });

    await expect(fetchVaultV2(VAULT, client)).rejects.toThrow(UnknownFactory);
  });

  test('uses multicall and Vault V1 adapter liquidity allocations', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockVaultV2BaseReads(handle);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    mockVaultV2AllocationReads(handle, [VaultV2MorphoVaultV1Adapter.adapterCapId(ADAPTER)]);

    const vault = await fetchVaultV2(VAULT, handle.client, {});

    expect(vault.liquidityAllocations).toHaveLength(1);
    expect(vault.liquidityAllocations?.[0]?.id).toBe(
      VaultV2MorphoVaultV1Adapter.adapterCapId(ADAPTER),
    );
    expect(vault.performanceFeeRecipientCanReceiveShares).toBe(false);
    expect(vault.managementFeeRecipientCanReceiveShares).toBe(false);
  });

  test('uses multicall directly when deployless is disabled', async () => {
    const handle = createMockClient(mainnet);
    mockVaultV2BaseReads(handle);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });

    const vault = await fetchVaultV2(VAULT, handle.client, {
      deployless: false,
    });

    expect(vault.liquidityAllocations).toBeUndefined();
    expect(vault.deadShares).toBe(1_000_000_000n);
    expect(vault.deadAssets).toBe(500_000_000n);
    expect(
      expectReadCall(handle, {
        address: VAULT,
        abi: vaultV2Abi,
        functionName: 'balanceOf',
      }).map(({ args }) => args),
    ).toEqual([[DEAD_ADDRESS]]);
  });

  test('uses the shipped Midnight factory to resolve fallback liquidity allocations', async () => {
    const handle = createMockClient(base);
    mockVaultV2BaseReads(handle, {
      factoryAddress: BASE_ADDRESSES.vaultV2Factory!,
    });
    mockRead(handle, {
      address: BASE_ADDRESSES.morphoVaultV1AdapterFactory!,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: BASE_ADDRESSES.morphoMarketV1AdapterV2Factory!,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    mockRead(handle, {
      address: BASE_ADDRESSES.midnightAdapterFactory,
      abi: midnightAdapterFactoryAbi,
      functionName: 'isCreated',
      result: true,
    });
    const adapterCapId = VaultV2MidnightAdapter.adapterCapId(ADAPTER);
    mockVaultV2AllocationReads(handle, [adapterCapId]);

    const vault = await fetchVaultV2(VAULT, handle.client, {
      deployless: false,
    });

    expect(vault.liquidityAllocations?.[0]?.id).toBe(adapterCapId);
    expect(
      expectReadCall(handle, {
        address: BASE_ADDRESSES.midnightAdapterFactory,
        abi: midnightAdapterFactoryAbi,
        functionName: 'isCreated',
      }).map(({ args }) => args),
    ).toEqual([[ADAPTER]]);
  });

  test.each([
    {
      scenario: 'both',
      performanceFee: 0n,
      managementFee: 0n,
      expectedPerformanceEligibility: true,
      expectedManagementEligibility: true,
    },
    {
      scenario: 'performance',
      performanceFee: 0n,
      managementFee: 6n,
      expectedPerformanceEligibility: true,
      expectedManagementEligibility: false,
    },
    {
      scenario: 'management',
      performanceFee: 5n,
      managementFee: 0n,
      expectedPerformanceEligibility: false,
      expectedManagementEligibility: true,
    },
  ])(
    'skips $scenario zero-fee recipient gate reads',
    async ({
      performanceFee,
      managementFee,
      expectedPerformanceEligibility,
      expectedManagementEligibility,
    }) => {
      const handle = createMockClient(mainnet);
      mockVaultV2BaseReads(handle, { performanceFee, managementFee });
      mockRead(handle, {
        address: ADDRESSES.morphoVaultV1AdapterFactory,
        abi: morphoVaultV1AdapterFactoryAbi,
        functionName: 'isMorphoVaultV1Adapter',
        result: false,
      });
      mockRead(handle, {
        address: ADDRESSES.morphoMarketV1AdapterV2Factory,
        abi: morphoMarketV1AdapterV2FactoryAbi,
        functionName: 'isMorphoMarketV1AdapterV2',
        result: false,
      });

      const vault = await fetchVaultV2(VAULT, handle.client, {
        deployless: false,
      });

      expect(vault.performanceFeeRecipientCanReceiveShares).toBe(expectedPerformanceEligibility);
      expect(vault.managementFeeRecipientCanReceiveShares).toBe(expectedManagementEligibility);
    },
  );

  test('passes zero for missing deployless adapter factories', async () => {
    const handle = createMockClient(VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN);
    mockDeploylessRead(handle, vaultV2QueryAbi, 'query', vaultV2Result);

    const vault = await fetchVaultV2(VAULT, handle.client, {});

    expect(vault.liquidityAllocations?.[0]?.allocation).toBe(100n);
  });

  test('uses multicall without liquidity allocations when no liquidity adapter is configured', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockVaultV2BaseReads(handle);
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'liquidityAdapter',
      result: zeroAddress,
    });
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'adaptersLength',
      result: 0n,
    });

    const vault = await fetchVaultV2(VAULT, handle.client, {});

    expect(vault.adapters).toEqual([]);
    expect(vault.liquidityAllocations).toBeUndefined();
  });

  test('throws when a Vault V1 liquidity adapter has non-empty liquidity data', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockVaultV2BaseReads(handle);
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'liquidityData',
      result: '0x01',
    });
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });

    await expect(fetchVaultV2(VAULT, handle.client, {})).rejects.toThrow(
      UnsupportedVaultV2AdapterError,
    );
  });

  test('uses multicall and market-v1-adapter-v2 liquidity allocations', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockVaultV2BaseReads(handle);
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'liquidityData',
      result: MARKET_DATA,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: true,
    });
    mockVaultV2AllocationReads(handle, [
      VaultV2MorphoMarketV1AdapterV2.adapterCapId(ADAPTER),
      VaultV2MorphoMarketV1AdapterV2.collateralCapId(COLLATERAL),
      VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(ADAPTER, MARKET_PARAMS),
    ]);

    const vault = await fetchVaultV2(VAULT, handle.client, {});

    expect(vault.liquidityAllocations).toHaveLength(3);
  });

  test('throws typed unsupported adapter errors from deployless query reverts', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnsupportedVaultV2Adapter')]);
    mockAdapterFactory(handle, ADAPTER_FACTORY);

    const error = await fetchVaultV2(VAULT, handle.client, {}).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnsupportedVaultV2AdapterError);
    expect(error).toMatchObject({ address: ADAPTER, factory: ADAPTER_FACTORY });
  });

  test('rethrows HTTP 429 transport failures before adapter mapping', async () => {
    const handle = createMockClient(mainnet);
    const client = createClient({
      chain: mainnet,
      transport: custom({ request: handle.request }, { retryCount: 0 }),
    });
    const transportError = new HttpRequestError({
      url: 'http://localhost',
      status: 429,
    });
    const baseRequest = handle.request.getMockImplementation();
    if (baseRequest == null) throw new Error('missing mock request');
    handle.request.mockImplementation(async (call) => {
      if (call.method === 'eth_call') throw transportError;
      return baseRequest(call);
    });

    const error = await fetchVaultV2(VAULT, client, {}).catch((caught: unknown) => caught);

    expect(isTransportError(error)).toBe(true);
    expect(handle.request.mock.calls.filter(([call]) => call.method === 'eth_call')).toHaveLength(
      1,
    );
  });

  test('maps unsupported adapter reverts when deployless is forced', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnsupportedVaultV2Adapter')]);
    mockAdapterFactory(handle);

    await expect(
      fetchVaultV2(VAULT, handle.client, { deployless: 'force' }),
    ).rejects.toBeInstanceOf(UnsupportedVaultV2AdapterError);
  });

  test('throws forced deployless failures', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);

    await expect(
      fetchVaultV2(VAULT, handle.client, {
        deployless: 'force',
      }),
    ).rejects.toThrow();
    expect(
      handle.request.mock.calls
        .filter(([call]) => call.method === 'eth_call')
        .map(([call]) => (call.params as [{ to?: Address }])[0].to?.toLowerCase()),
    ).toEqual([QUERY_ADDRESS.toLowerCase(), undefined]);
  });

  test('propagates deployless UnknownOfFactory reverts', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnknownOfFactory')]);

    await expect(fetchVaultV2(VAULT, handle.client, {})).rejects.toThrow('reverted');
  });

  test('throws UnknownOfFactory when the factory does not recognize the vault', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockTokenReads(handle);
    mockRead(handle, {
      address: ADDRESSES.vaultV2Factory,
      abi: vaultV2FactoryAbi,
      functionName: 'isVaultV2',
      result: false,
    });
    for (const [functionName, result] of [
      ['asset', ASSET],
      ['totalSupply', 200n],
      ['_totalAssets', 100n],
      ['performanceFee', 5n],
      ['managementFee', 6n],
      ['virtualShares', 1n],
      ['lastUpdate', 4n],
      ['maxRate', 3n],
      ['liquidityAdapter', zeroAddress],
      ['liquidityData', '0x'],
      ['adaptersLength', 0n],
      ['performanceFeeRecipient', RECIPIENT],
      ['managementFeeRecipient', RECIPIENT],
      ['balanceOf', 0n],
      ['convertToAssets', 0n],
    ] as const) {
      mockRead(handle, {
        address: VAULT,
        abi: vaultV2Abi,
        functionName,
        result,
      });
    }

    await expect(fetchVaultV2(VAULT, handle.client, {})).rejects.toThrow(UnknownOfFactory);
  });
});

describe('fetchVaultV2Adapter', () => {
  test('throws when the chain has no adapter factories', async () => {
    const handle = createMockClient(VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN);
    mockAdapterFactory(handle);

    await expect(fetchVaultV2Adapter(ADAPTER, handle.client)).rejects.toThrow(
      UnsupportedVaultV2AdapterError,
    );
  });

  test('defaults parameters and catches factory read failures', async () => {
    const handle = createMockClient(mainnet);
    mockReadFailure(handle, {
      address: ADDRESSES.midnightAdapterFactory,
      abi: midnightAdapterFactoryAbi,
      functionName: 'isCreated',
    });
    mockReadFailure(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
    });
    mockReadFailure(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
    });
    mockReadFailure(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
    });
    mockAdapterFactory(handle);

    await expect(fetchVaultV2Adapter(ADAPTER, handle.client)).rejects.toThrow(
      UnsupportedVaultV2AdapterError,
    );
  });

  test('routes to the MorphoVaultV1 adapter fetcher', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    mockDeploylessRead(handle, vaultAdapterQueryAbi, 'query', {
      morphoVaultV1: VAULT,
      parentVault: RECIPIENT,
      skimRecipient: RECIPIENT,
      parentAllocation: 77n,
    });

    const parameters = {};

    const adapter = await fetchVaultV2Adapter(ADAPTER, handle.client, parameters);

    expect(adapter).toBeInstanceOf(VaultV2MorphoVaultV1Adapter);
    expect((adapter as VaultV2MorphoVaultV1Adapter).morphoVaultV1).toBe(VAULT);
    expect((adapter as VaultV2MorphoVaultV1Adapter).parentAllocation).toBe(77n);
    expect(parameters).toStrictEqual({});
  });

  test('routes to the MorphoMarketV1 adapter fetcher', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    mockDeploylessRead(handle, marketAdapterQueryAbi, 'query', {
      parentVault: RECIPIENT,
      skimRecipient: RECIPIENT,
      marketParamsList: [marketQueryResult.marketParams],
    });

    const adapter = await fetchVaultV2Adapter(ADAPTER, handle.client, {});

    expect(adapter).toBeInstanceOf(VaultV2MorphoMarketV1Adapter);
    expect((adapter as VaultV2MorphoMarketV1Adapter).marketParamsList[0]?.id).toBe(ID);
    expect((adapter as VaultV2MorphoMarketV1Adapter).factory).toBe(
      ADDRESSES.morphoMarketV1AdapterFactory,
    );
  });

  test('routes to the MorphoMarketV1 adapter V2 fetcher', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: true,
    });
    mockDeploylessRead(handle, marketAdapterV2QueryAbi, 'query', {
      parentVault: RECIPIENT,
      skimRecipient: RECIPIENT,
      adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
      marketSupplyShares: [{ marketId: ID, supplyShares: 99n }],
    });

    const adapter = await fetchVaultV2Adapter(ADAPTER, handle.client, {});

    expect(adapter).toBeInstanceOf(VaultV2MorphoMarketV1AdapterV2);
    expect((adapter as VaultV2MorphoMarketV1AdapterV2).supplyShares[ID]).toBe(99n);
  });

  test('throws when no known adapter factory recognizes the address', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    mockAdapterFactory(handle, ADAPTER_FACTORY);

    const error = await fetchVaultV2Adapter(ADAPTER, handle.client, {}).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(UnsupportedVaultV2AdapterError);
    expect(error).toMatchObject({ address: ADAPTER, factory: ADAPTER_FACTORY });
  });

  test('fetchAccrualVaultV2Adapter catches factory read failures', async () => {
    const handle = createMockClient(mainnet);
    mockReadFailure(handle, {
      address: ADDRESSES.midnightAdapterFactory,
      abi: midnightAdapterFactoryAbi,
      functionName: 'isCreated',
    });
    mockReadFailure(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
    });
    mockReadFailure(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
    });
    mockReadFailure(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
    });
    mockAdapterFactory(handle);

    await expect(fetchAccrualVaultV2Adapter(ADAPTER, handle.client, {})).rejects.toThrow(
      UnsupportedVaultV2AdapterError,
    );
  });

  test('fetchAccrualVaultV2Adapter throws when the chain has no adapter factories', async () => {
    const handle = createMockClient(VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN);
    mockAdapterFactory(handle, ADAPTER_FACTORY);

    const error = await fetchAccrualVaultV2Adapter(ADAPTER, handle.client).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(UnsupportedVaultV2AdapterError);
    expect(error).toMatchObject({ address: ADAPTER, factory: ADAPTER_FACTORY });
  });
});

describe('individual adapter fetchers', () => {
  test('fetchVaultV2MorphoVaultV1Adapter throws UnknownFactory when no factory is configured', async () => {
    const { client } = createMockClient(VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN);

    await expect(fetchVaultV2MorphoVaultV1Adapter(ADAPTER, client)).rejects.toThrow(UnknownFactory);
  });

  test('fetchVaultV2MorphoMarketV1Adapter throws UnknownFactory when no factory is configured', async () => {
    const { client } = createMockClient(VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN);

    await expect(fetchVaultV2MorphoMarketV1Adapter(ADAPTER, client)).rejects.toThrow(
      UnknownFactory,
    );
  });

  test('fetchVaultV2MorphoMarketV1AdapterV2 throws UnknownFactory when no factory is configured', async () => {
    const { client } = createMockClient(VAULT_V2_WITHOUT_ADAPTER_FACTORIES_CHAIN);

    await expect(fetchVaultV2MorphoMarketV1AdapterV2(ADAPTER, client)).rejects.toThrow(
      UnknownFactory,
    );
  });

  test('fetchVaultV2MorphoVaultV1Adapter throws when deployless is forced', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);

    await expect(
      fetchVaultV2MorphoVaultV1Adapter(ADAPTER, handle.client, {
        deployless: 'force',
      }),
    ).rejects.toThrow();
    expect(
      handle.request.mock.calls
        .filter(([call]) => call.method === 'eth_call')
        .map(([call]) => (call.params as [{ to?: Address }])[0].to?.toLowerCase()),
    ).toEqual([QUERY_ADDRESS.toLowerCase(), undefined]);
  });

  test('fetchVaultV2MorphoVaultV1Adapter propagates deployless UnknownOfFactory reverts', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnknownOfFactory')]);

    await expect(fetchVaultV2MorphoVaultV1Adapter(ADAPTER, handle.client, {})).rejects.toThrow(
      'reverted',
    );
  });

  test('fetchVaultV2MorphoVaultV1Adapter uses multicall fallback', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'parentVault',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'skimRecipient',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'morphoVaultV1',
      result: VAULT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'allocation',
      result: 77n,
    });

    const adapter = await fetchVaultV2MorphoVaultV1Adapter(ADAPTER, handle.client, {});

    expect(adapter.morphoVaultV1).toBe(VAULT);
    expect(adapter.parentAllocation).toBe(77n);
  });

  test('fetchVaultV2MorphoVaultV1Adapter uses multicall directly when deployless is disabled', async () => {
    const handle = createMockClient(mainnet);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'parentVault',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'skimRecipient',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'morphoVaultV1',
      result: VAULT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'allocation',
      result: 77n,
    });

    const adapter = await fetchVaultV2MorphoVaultV1Adapter(ADAPTER, handle.client, {
      deployless: false,
    });

    expect(adapter.morphoVaultV1).toBe(VAULT);
    expect(adapter.parentAllocation).toBe(77n);
  });

  test('fetchVaultV2MorphoVaultV1Adapter throws UnknownOfFactory on multicall', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'parentVault',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'skimRecipient',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'morphoVaultV1',
      result: VAULT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'allocation',
      result: 0n,
    });

    await expect(fetchVaultV2MorphoVaultV1Adapter(ADAPTER, handle.client, {})).rejects.toThrow(
      UnknownOfFactory,
    );
  });

  test('fetchVaultV2MorphoVaultV1Adapter treats factory read failures as unknown factory membership', async () => {
    const handle = createMockClient(mainnet);
    mockReadFailure(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'parentVault',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'skimRecipient',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'morphoVaultV1',
      result: VAULT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoVaultV1AdapterAbi,
      functionName: 'allocation',
      result: 0n,
    });

    await expect(
      fetchVaultV2MorphoVaultV1Adapter(ADAPTER, handle.client, {
        deployless: false,
      }),
    ).rejects.toThrow(UnknownOfFactory);
  });

  test('fetchVaultV2MorphoMarketV1Adapter throws when deployless is forced', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);

    await expect(
      fetchVaultV2MorphoMarketV1Adapter(ADAPTER, handle.client, {
        deployless: 'force',
      }),
    ).rejects.toThrow();
    expect(
      handle.request.mock.calls
        .filter(([call]) => call.method === 'eth_call')
        .map(([call]) => (call.params as [{ to?: Address }])[0].to?.toLowerCase()),
    ).toEqual([QUERY_ADDRESS.toLowerCase(), undefined]);
  });

  test('fetchVaultV2MorphoMarketV1Adapter propagates deployless UnknownOfFactory reverts', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnknownOfFactory')]);

    await expect(fetchVaultV2MorphoMarketV1Adapter(ADAPTER, handle.client, {})).rejects.toThrow(
      'reverted',
    );
  });

  test('fetchVaultV2MorphoMarketV1Adapter uses multicall fallback', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'parentVault',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'skimRecipient',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'marketParamsListLength',
      result: 1n,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'marketParamsList',
      result: marketQueryResult.marketParams,
    });

    const adapter = await fetchVaultV2MorphoMarketV1Adapter(ADAPTER, handle.client, {});

    expect(adapter.marketParamsList[0]?.id).toBe(ID);
    expect(adapter.factory).toBe(ADDRESSES.morphoMarketV1AdapterFactory);
  });

  test('fetchVaultV2MorphoMarketV1Adapter uses multicall directly when deployless is disabled', async () => {
    const handle = createMockClient(mainnet);
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'parentVault',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'skimRecipient',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'marketParamsListLength',
      result: 1n,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'marketParamsList',
      result: marketQueryResult.marketParams,
    });

    const adapter = await fetchVaultV2MorphoMarketV1Adapter(ADAPTER, handle.client, {
      deployless: false,
    });

    expect(adapter.marketParamsList[0]?.id).toBe(ID);
  });

  test('fetchVaultV2MorphoMarketV1Adapter throws UnknownOfFactory on multicall', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'parentVault',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'skimRecipient',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'marketParamsListLength',
      result: 0n,
    });

    await expect(fetchVaultV2MorphoMarketV1Adapter(ADAPTER, handle.client, {})).rejects.toThrow(
      UnknownOfFactory,
    );
  });

  test('fetchVaultV2MorphoMarketV1Adapter treats factory read failures as unknown factory membership', async () => {
    const handle = createMockClient(mainnet);
    mockReadFailure(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'parentVault',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'skimRecipient',
      result: RECIPIENT,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterAbi,
      functionName: 'marketParamsListLength',
      result: 0n,
    });

    await expect(
      fetchVaultV2MorphoMarketV1Adapter(ADAPTER, handle.client, {
        deployless: false,
      }),
    ).rejects.toThrow(UnknownOfFactory);
  });

  test('fetchVaultV2MorphoMarketV1AdapterV2 throws when deployless is forced', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);

    await expect(
      fetchVaultV2MorphoMarketV1AdapterV2(ADAPTER, handle.client, {
        deployless: 'force',
      }),
    ).rejects.toThrow();
    expect(
      handle.request.mock.calls
        .filter(([call]) => call.method === 'eth_call')
        .map(([call]) => (call.params as [{ to?: Address }])[0].to?.toLowerCase()),
    ).toEqual([QUERY_ADDRESS.toLowerCase(), undefined]);
  });

  test('fetchVaultV2MorphoMarketV1AdapterV2 propagates deployless UnknownOfFactory reverts', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnknownOfFactory')]);

    await expect(fetchVaultV2MorphoMarketV1AdapterV2(ADAPTER, handle.client, {})).rejects.toThrow(
      'reverted',
    );
  });

  test('fetchVaultV2MorphoMarketV1AdapterV2 uses multicall fallback', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: true,
    });
    for (const [functionName, result] of [
      ['parentVault', RECIPIENT],
      ['skimRecipient', RECIPIENT],
      ['marketIdsLength', 1n],
      ['adaptiveCurveIrm', ADDRESSES.adaptiveCurveIrm],
    ] as const) {
      mockRead(handle, {
        address: ADAPTER,
        abi: morphoMarketV1AdapterV2Abi,
        functionName,
        result,
      });
    }
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterV2Abi,
      functionName: 'marketIds',
      result: ID,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterV2Abi,
      functionName: 'supplyShares',
      result: 99n,
    });

    const adapter = await fetchVaultV2MorphoMarketV1AdapterV2(ADAPTER, handle.client, {});

    expect(adapter.marketIds).toEqual([ID]);
    expect(adapter.supplyShares[ID]).toBe(99n);
  });

  test('fetchVaultV2MorphoMarketV1AdapterV2 uses multicall directly when deployless is disabled', async () => {
    const handle = createMockClient(mainnet);
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: true,
    });
    for (const [functionName, result] of [
      ['parentVault', RECIPIENT],
      ['skimRecipient', RECIPIENT],
      ['marketIdsLength', 1n],
      ['adaptiveCurveIrm', ADDRESSES.adaptiveCurveIrm],
    ] as const) {
      mockRead(handle, {
        address: ADAPTER,
        abi: morphoMarketV1AdapterV2Abi,
        functionName,
        result,
      });
    }
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterV2Abi,
      functionName: 'marketIds',
      result: ID,
    });
    mockRead(handle, {
      address: ADAPTER,
      abi: morphoMarketV1AdapterV2Abi,
      functionName: 'supplyShares',
      result: 99n,
    });

    const adapter = await fetchVaultV2MorphoMarketV1AdapterV2(ADAPTER, handle.client, {
      deployless: false,
    });

    expect(adapter.marketIds).toEqual([ID]);
    expect(adapter.supplyShares[ID]).toBe(99n);
  });

  test('fetchVaultV2MorphoMarketV1AdapterV2 throws UnknownOfFactory on multicall', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    for (const [functionName, result] of [
      ['parentVault', RECIPIENT],
      ['skimRecipient', RECIPIENT],
      ['marketIdsLength', 0n],
      ['adaptiveCurveIrm', ADDRESSES.adaptiveCurveIrm],
    ] as const) {
      mockRead(handle, {
        address: ADAPTER,
        abi: morphoMarketV1AdapterV2Abi,
        functionName,
        result,
      });
    }

    await expect(fetchVaultV2MorphoMarketV1AdapterV2(ADAPTER, handle.client, {})).rejects.toThrow(
      UnknownOfFactory,
    );
  });

  test('fetchVaultV2MorphoMarketV1AdapterV2 treats factory read failures as unknown factory membership', async () => {
    const handle = createMockClient(mainnet);
    mockReadFailure(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
    });
    for (const [functionName, result] of [
      ['parentVault', RECIPIENT],
      ['skimRecipient', RECIPIENT],
      ['marketIdsLength', 0n],
      ['adaptiveCurveIrm', ADDRESSES.adaptiveCurveIrm],
    ] as const) {
      mockRead(handle, {
        address: ADAPTER,
        abi: morphoMarketV1AdapterV2Abi,
        functionName,
        result,
      });
    }

    await expect(
      fetchVaultV2MorphoMarketV1AdapterV2(ADAPTER, handle.client, {
        deployless: false,
      }),
    ).rejects.toThrow(UnknownOfFactory);
  });

  test('fetchAccrualVaultV2Adapter routes to the V2 accrual fetcher', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: true,
    });
    mockDeploylessReads(handle, [
      encodeReadResult(marketAdapterV2QueryAbi, 'query', {
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
        marketSupplyShares: [{ marketId: ID, supplyShares: 99n }],
      }),
      encodeReadResult(marketQueryAbi, 'query', marketQueryResult),
    ]);

    const adapter = await fetchAccrualVaultV2Adapter(ADAPTER, handle.client);

    expect(adapter).toBeInstanceOf(VaultV2MorphoMarketV1AdapterV2);
    expect((adapter as AccrualVaultV2MorphoMarketV1AdapterV2).markets[0]?.id).toBe(ID);
  });

  test('fetchAccrualVaultV2Adapter routes to the market V1 accrual fetcher', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    mockDeploylessReads(handle, [
      encodeReadResult(marketAdapterQueryAbi, 'query', {
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        marketParamsList: [marketQueryResult.marketParams],
      }),
      encodeReadResult(marketQueryAbi, 'query', marketQueryResult),
    ]);
    mockRead(handle, {
      address: ADDRESSES.blue,
      abi: blueAbi,
      functionName: 'position',
      result: [11n, 12n, 13n],
    });

    const adapter = await fetchAccrualVaultV2Adapter(ADAPTER, handle.client, {});

    expect(adapter).toBeInstanceOf(VaultV2MorphoMarketV1Adapter);
    expect((adapter as AccrualVaultV2MorphoMarketV1Adapter).positions[0]?.marketId).toBe(ID);
  });

  test('fetchAccrualVaultV2Adapter routes to the Vault V1 accrual fetcher', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockRead(handle, {
      address: ADDRESSES.vaultV2Factory,
      abi: vaultV2FactoryAbi,
      functionName: 'isVaultV2',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: true,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    mockDeploylessReads(handle, [
      encodeReadResult(vaultAdapterQueryAbi, 'query', {
        morphoVaultV1: VAULT,
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        parentAllocation: 77n,
      }),
      encodeReadResult(vaultQueryAbi, 'query', {
        config: {
          asset: ASSET,
          symbol: 'vMOCK',
          name: 'Vault Mock',
          decimals: 18n,
          decimalsOffset: 2n,
          eip5267Domain: DOMAIN,
        },
        owner: RECIPIENT,
        curator: RECIPIENT,
        guardian: RECIPIENT,
        timelock: 1n,
        pendingTimelock: { value: 0n, validAt: 0n },
        pendingGuardian: { value: zeroAddress, validAt: 0n },
        pendingOwner: zeroAddress,
        fee: 0n,
        feeRecipient: RECIPIENT,
        skimRecipient: RECIPIENT,
        totalSupply: 10n,
        totalAssets: 11n,
        lastTotalAssets: 12n,
        hasLostAssets: false,
        lostAssets: 0n,
        supplyQueue: [],
        withdrawQueue: [],
        deadShares: 1_000_000_000n,
      }),
    ]);
    mockRead(handle, {
      address: VAULT,
      abi: erc20Abi,
      functionName: 'balanceOf',
      result: 99n,
    });
    const adapter = await fetchAccrualVaultV2Adapter(ADAPTER, handle.client, {});

    expect(adapter).toBeInstanceOf(AccrualVaultV2MorphoVaultV1Adapter);
    expect((adapter as AccrualVaultV2MorphoVaultV1Adapter).shares).toBe(99n);
    expect((adapter as AccrualVaultV2MorphoVaultV1Adapter).parentAllocation).toBe(77n);
  });

  test('fetchAccrualVaultV2MorphoVaultV1Adapter composes the underlying Vault V1 accrual state', async () => {
    const handle = createMockClient(mainnet);
    mockReadFailure(handle, {
      address: ADDRESSES.vaultV2Factory,
      abi: vaultV2FactoryAbi,
      functionName: 'isVaultV2',
    });
    mockDeploylessReads(handle, [
      encodeReadResult(vaultAdapterQueryAbi, 'query', {
        morphoVaultV1: VAULT,
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        parentAllocation: 0n,
      }),
      encodeReadResult(vaultQueryAbi, 'query', {
        config: {
          asset: ASSET,
          symbol: 'vMOCK',
          name: 'Vault Mock',
          decimals: 18n,
          decimalsOffset: 2n,
          eip5267Domain: DOMAIN,
        },
        owner: RECIPIENT,
        curator: RECIPIENT,
        guardian: RECIPIENT,
        timelock: 1n,
        pendingTimelock: { value: 0n, validAt: 0n },
        pendingGuardian: { value: zeroAddress, validAt: 0n },
        pendingOwner: zeroAddress,
        fee: 0n,
        feeRecipient: RECIPIENT,
        skimRecipient: RECIPIENT,
        totalSupply: 10n,
        totalAssets: 11n,
        lastTotalAssets: 12n,
        hasLostAssets: false,
        lostAssets: 0n,
        supplyQueue: [],
        withdrawQueue: [],
        deadShares: 1_000_000_000n,
      }),
    ]);
    mockRead(handle, {
      address: VAULT,
      abi: erc20Abi,
      functionName: 'balanceOf',
      result: 99n,
    });
    const adapter = await fetchAccrualVaultV2MorphoVaultV1Adapter(ADAPTER, handle.client, {});

    expect(adapter).toBeInstanceOf(AccrualVaultV2MorphoVaultV1Adapter);
    expect(adapter.accrualVaultV1.address).toBe(VAULT);
    expect(adapter.shares).toBe(99n);
    expect(adapter.parentAllocation).toBe(0n);
    expect(adapter.realAssets()).toBe(0n);
  });

  test('fetchAccrualVaultV2MorphoVaultV1Adapter propagates a Vault V2 factory revert', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, vaultAdapterQueryAbi, 'query', {
      morphoVaultV1: VAULT,
      parentVault: RECIPIENT,
      skimRecipient: RECIPIENT,
      parentAllocation: 0n,
    });
    mockRead(handle, {
      address: VAULT,
      abi: erc20Abi,
      functionName: 'balanceOf',
      result: 99n,
    });
    extendRpc(handle, async (call, dispatch) => {
      const tx = call.params?.[0] as { to?: Address } | undefined;
      if (
        call.method === 'eth_call' &&
        tx?.to?.toLowerCase() === ADDRESSES.vaultV2Factory.toLowerCase()
      ) {
        throw new RawContractError({ data: '0x' });
      }
      return dispatch(call);
    });

    await expect(
      fetchAccrualVaultV2MorphoVaultV1Adapter(ADAPTER, handle.client),
    ).rejects.toMatchObject({
      constructor: ContractFunctionExecutionError,
      functionName: 'isVaultV2',
    });
  });
});

describe('fetchAccrualVaultV2 deployless path', () => {
  test('falls back to sequential reads when the single deployless call fails', async () => {
    const handle = createMockClient(mainnet);
    mockBlockNumber(handle);
    mockDeploylessReads(handle, [
      // GetAccrualVaultV2 single-call query fails, forcing the sequential fallback.
      '0x',
      '0x',
      encodeReadResult(vaultV2QueryAbi, 'query', {
        ...vaultV2Result,
        adapters: [],
        liquidityAdapter: zeroAddress,
        liquidityAllocations: [],
      }),
    ]);
    mockRead(handle, {
      address: ASSET,
      abi: erc20Abi,
      functionName: 'balanceOf',
      result: 777n,
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client);

    expect(
      handle.request.mock.calls.filter(([call]) => call.method === 'eth_blockNumber'),
    ).toHaveLength(1);
    const blockTags = getEthCallBlockTags(handle);
    expect(blockTags.slice(0, 2)).toStrictEqual(['latest', 'latest']);
    const sequentialBlockTags = blockTags.slice(2);
    expect(sequentialBlockTags.length).toBeGreaterThan(0);
    expect(sequentialBlockTags.every((blockTag) => blockTag === '0x64')).toBe(true);
    expect(vault.assetBalance).toBe(777n);
    expect(vault.accrualLiquidityAdapter).toBeUndefined();
    expect(vault.accrualAdapters).toEqual([]);
  });

  test('falls back to sequential adapter and penalty reads when the single call fails', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockBlockNumber(handle);
    mockDeploylessReads(handle, [
      // GetAccrualVaultV2 single-call query fails, forcing the sequential fallback.
      '0x',
      '0x',
      encodeReadResult(vaultV2QueryAbi, 'query', {
        ...vaultV2Result,
        liquidityAdapter: ADAPTER,
        adapters: [ADAPTER_2],
        liquidityAllocations: [],
      }),
      encodeReadResult(marketAdapterV2QueryAbi, 'query', {
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
        marketSupplyShares: [{ marketId: ID, supplyShares: 99n }],
      }),
      encodeReadResult(marketAdapterV2QueryAbi, 'query', {
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
        marketSupplyShares: [{ marketId: ID, supplyShares: 88n }],
      }),
      encodeReadResult(marketQueryAbi, 'query', marketQueryResult),
      encodeReadResult(marketQueryAbi, 'query', marketQueryResult),
    ]);
    mockRead(handle, {
      address: ASSET,
      abi: erc20Abi,
      functionName: 'balanceOf',
      result: 777n,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: true,
    });
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'absoluteCap',
      result: 1_000n,
    });
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'forceDeallocatePenalty',
      result: 12n,
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    expect(vault.accrualLiquidityAdapter?.address).toBe(ADAPTER);
    expect(vault.accrualAdapters[0]?.address).toBe(ADAPTER_2);
    expect(vault.forceDeallocatePenalties[ADAPTER_2]).toBe(12n);
  });

  test('pins sequential reads to the latest block when deployless is disabled', async () => {
    const handle = createMockClient(mainnet);
    mockAccrualVaultV2NoAdaptersReads(handle);
    mockBlockNumber(handle);

    await fetchAccrualVaultV2(VAULT, handle.client, { deployless: false });

    expect(
      handle.request.mock.calls.filter(([call]) => call.method === 'eth_blockNumber'),
    ).toHaveLength(1);
    const blockTags = getEthCallBlockTags(handle);
    expect(blockTags.length).toBeGreaterThan(0);
    expect(blockTags.every((blockTag) => blockTag === '0x64')).toBe(true);
  });

  test('behavior: reads an unsupported adapter factory at the pinned block', async () => {
    const handle = createMockClient(mainnet);
    mockAccrualVaultV2NoAdaptersReads(handle);
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'liquidityAdapter',
      result: ADAPTER,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: false,
    });
    mockAdapterFactory(handle, ADAPTER_FACTORY);
    mockBlockNumber(handle);

    const error = await fetchAccrualVaultV2(VAULT, handle.client, { deployless: false }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(UnsupportedVaultV2AdapterError);
    expect(error).toMatchObject({ address: ADAPTER, factory: ADAPTER_FACTORY });
    expect(getAdapterFactoryReadBlockTags(handle)).toEqual(['0x64']);
  });

  test('replaces a latest block tag with the pinned block number', async () => {
    const handle = createMockClient(mainnet);
    mockAccrualVaultV2NoAdaptersReads(handle);
    mockBlockNumber(handle);

    await fetchAccrualVaultV2(VAULT, handle.client, {
      deployless: false,
      blockTag: 'latest',
    });

    expect(
      handle.request.mock.calls.filter(([call]) => call.method === 'eth_blockNumber'),
    ).toHaveLength(1);
    const blockTags = getEthCallBlockTags(handle);
    expect(blockTags.length).toBeGreaterThan(0);
    expect(blockTags.every((blockTag) => blockTag === '0x64')).toBe(true);
  });

  test.each([
    {
      selector: 'block number',
      parameters: { blockNumber: 42n },
      expectedBlockTag: '0x2a',
    },
    {
      selector: 'pending block tag',
      parameters: { blockTag: 'pending' },
      expectedBlockTag: 'pending',
    },
  ] as const)(
    'preserves an explicit $selector without resolving latest',
    async ({ parameters, expectedBlockTag }) => {
      const handle = createMockClient(mainnet);
      mockAccrualVaultV2NoAdaptersReads(handle);
      mockBlockNumber(handle);

      await fetchAccrualVaultV2(VAULT, handle.client, {
        deployless: false,
        ...parameters,
      });

      expect(
        handle.request.mock.calls.filter(([call]) => call.method === 'eth_blockNumber'),
      ).toHaveLength(0);
      const blockTags = getEthCallBlockTags(handle);
      expect(blockTags.length).toBeGreaterThan(0);
      expect(blockTags.every((blockTag) => blockTag === expectedBlockTag)).toBe(true);
    },
  );

  test('does not fall back when the single deployless call is forced', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);

    await expect(
      fetchAccrualVaultV2(VAULT, handle.client, {
        deployless: 'force',
      }),
    ).rejects.toThrow();

    const fallbackCalls = handle.request.mock.calls.filter(([call]) => {
      if (call.method !== 'eth_call') return false;
      const [tx] = (call.params ?? []) as [{ to?: Address }];
      return tx?.to != null && tx.to.toLowerCase() !== QUERY_ADDRESS.toLowerCase();
    });
    expect(fallbackCalls).toHaveLength(0);
    expect(handle.request.mock.calls.filter(([call]) => call.method === 'eth_call')).toHaveLength(
      2,
    );
  });

  test('rethrows a deterministic UnknownOfFactory revert without falling back', async () => {
    const handle = createMockClient(mainnet);
    // No multicall reads are mocked: falling back would throw a different, non-typed error.
    mockDeploylessReads(handle, [contractRevert('UnknownOfFactory')]);

    await expect(fetchAccrualVaultV2(VAULT, handle.client, {})).rejects.toBeInstanceOf(
      UnknownOfFactory,
    );
  });

  test('rethrows a deterministic UnsupportedVaultV2Adapter revert without falling back', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnsupportedVaultV2Adapter')]);
    mockAdapterFactory(handle);

    await expect(fetchAccrualVaultV2(VAULT, handle.client, {})).rejects.toBeInstanceOf(
      UnsupportedVaultV2AdapterError,
    );
  });

  test('rethrows UnknownFactory without attempting the deployless call', async () => {
    const { client } = createMockClient({
      ...mainnet,
      id: ChainId.CornMainnet,
    });

    await expect(fetchAccrualVaultV2(VAULT, client)).rejects.toBeInstanceOf(UnknownFactory);
  });
});

const emptyVaultV1QueryResult = {
  config: {
    asset: ASSET,
    symbol: 'MM',
    name: 'MetaMorpho Mock',
    decimals: 18n,
    decimalsOffset: 12n,
    eip5267Domain: DOMAIN,
  },
  owner: RECIPIENT,
  curator: RECIPIENT,
  guardian: RECIPIENT,
  timelock: 0n,
  pendingTimelock: { value: 0n, validAt: 0n },
  pendingGuardian: { value: zeroAddress, validAt: 0n },
  pendingOwner: zeroAddress,
  fee: 0n,
  feeRecipient: RECIPIENT,
  skimRecipient: RECIPIENT,
  totalSupply: 0n,
  lastTotalAssets: 0n,
  hasLostAssets: false,
  lostAssets: 0n,
  supplyQueue: [],
  withdrawQueue: [],
  deadShares: 0n,
};

function marketV1V2AdapterQueryResult(adapter: Address, supplyShares: bigint) {
  return {
    adapter,
    adapterType: 3,
    parentVault: VAULT,
    skimRecipient: RECIPIENT,
    forceDeallocatePenalty: 0n,
    morphoVaultV1: zeroAddress,
    vaultV1: emptyVaultV1QueryResult,
    vaultV1Allocations: [],
    vaultV1Shares: 0n,
    vaultV1ParentAllocation: 0n,
    underlyingVaultV2Assets: 0n,
    adapterAbsoluteCap: 1_000n,
    marketV1Positions: [],
    adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
    marketV1V2Allocations: [
      {
        marketId: ID,
        supplyShares,
        market: marketQueryResult,
        absoluteCap: 1_000n,
      },
    ],
    midnightAdapter: emptyMidnightAdapterResponse,
  };
}

// A MorphoMarketV1 adapter listing a market not yet created in Morpho: the adapter keeps the real
// `marketParams`, but `idToMarketParams` (the market response) is zeroed.
function marketV1AdapterUncreatedQueryResult(adapter: Address) {
  return {
    adapter,
    adapterType: 2,
    parentVault: VAULT,
    skimRecipient: RECIPIENT,
    forceDeallocatePenalty: 0n,
    morphoVaultV1: zeroAddress,
    vaultV1: emptyVaultV1QueryResult,
    vaultV1Allocations: [],
    vaultV1Shares: 0n,
    vaultV1ParentAllocation: 0n,
    underlyingVaultV2Assets: 0n,
    adapterAbsoluteCap: 1_000n,
    marketV1Positions: [
      {
        marketParams: marketQueryResult.marketParams,
        position: { supplyShares: 0n, borrowShares: 0n, collateral: 0n },
        market: {
          marketParams: [zeroAddress, zeroAddress, zeroAddress, zeroAddress, 0n] as const,
          market: [0n, 0n, 0n, 0n, 0n, 0n] as const,
          hasPrice: false,
          price: 0n,
          rateAtTarget: 0n,
          deadSupplyShares: 0n,
        },
        absoluteCap: 1_000n,
      },
    ],
    adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
    marketV1V2Allocations: [],
    midnightAdapter: emptyMidnightAdapterResponse,
  };
}

const accrualVaultV2Result = {
  token: tokenResult,
  asset: ASSET,
  _totalAssets: 100n,
  totalSupply: 200n,
  virtualShares: 1n,
  maxRate: 3n,
  lastUpdate: 4n,
  liquidityAdapter: ADAPTER,
  liquidityData: '0x',
  isLiquidityAdapterKnown: true,
  liquidityAllocations: [
    {
      id: VaultV2MorphoMarketV1AdapterV2.adapterCapId(ADAPTER),
      absoluteCap: 1_000n,
      relativeCap: 1_000000000000000000n,
      allocation: 100n,
    },
  ],
  performanceFee: 5n,
  managementFee: 6n,
  performanceFeeRecipient: RECIPIENT,
  managementFeeRecipient: RECIPIENT,
  performanceFeeRecipientCanReceiveShares: false,
  managementFeeRecipientCanReceiveShares: false,
  deadShares: 1_000_000_000n,
  deadAssets: 500_000_000n,
  assetBalance: 777n,
  hasLiquidityAdapter: true,
  liquidityAdapterInfo: marketV1V2AdapterQueryResult(ADAPTER, 55n),
  adapters: [
    {
      ...marketV1V2AdapterQueryResult(ADAPTER_2, 99n),
      forceDeallocatePenalty: 12n,
    },
  ],
};

describe('fetchAccrualVaultV2 deployless path (full tree)', () => {
  test('decodes the full accrual tree in a single deployless call', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', accrualVaultV2Result);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    expect(vault).toBeInstanceOf(AccrualVaultV2);
    expect(vault.address).toBe(VAULT);
    expect(vault.assetBalance).toBe(777n);
    expect(vault.liquidityAllocations?.[0]?.allocation).toBe(100n);
    expect(vault.performanceFeeRecipientCanReceiveShares).toBe(false);
    expect(vault.managementFeeRecipientCanReceiveShares).toBe(false);

    expect(vault.accrualLiquidityAdapter).toBeInstanceOf(AccrualVaultV2MorphoMarketV1AdapterV2);
    expect(vault.accrualLiquidityAdapter?.address).toBe(ADAPTER);

    expect(vault.accrualAdapters).toHaveLength(1);
    const [adapter] = vault.accrualAdapters;
    expect(adapter).toBeInstanceOf(AccrualVaultV2MorphoMarketV1AdapterV2);
    expect(adapter?.address).toBe(ADAPTER_2);
    expect(vault.forceDeallocatePenalties[ADAPTER_2]).toBe(12n);

    const marketAdapter = adapter as AccrualVaultV2MorphoMarketV1AdapterV2;
    expect(marketAdapter.supplyShares[ID]).toBe(99n);
    expect(marketAdapter.markets[0]?.id).toBe(ID);
    expect(marketAdapter.markets[0]?.deadSupplyShares).toBe(1_000_000_000n);

    expect(vault.deadShares).toBe(1_000_000_000n);
    expect(vault.deadAssets).toBe(500_000_000n);
    expect(vault.absoluteCaps).toEqual({
      [VaultV2MorphoMarketV1AdapterV2.adapterCapId(ADAPTER)]: 1_000n,
      [VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(ADAPTER, MARKET_PARAMS)]: 1_000n,
      [VaultV2MorphoMarketV1AdapterV2.adapterCapId(ADAPTER_2)]: 1_000n,
      [VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(ADAPTER_2, MARKET_PARAMS)]: 1_000n,
    });
  });

  test('decodes Midnight accrual adapters in deployless responses', async () => {
    const handle = createMockClient(mainnet);
    const timestamp = 100n;
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityAdapterInfo: {
        ...marketV1V2AdapterQueryResult(ADAPTER, 0n),
        adapterType: 4,
        midnightAdapter: emptyMidnightAdapterResponse,
      },
      adapters: [
        {
          ...marketV1V2AdapterQueryResult(ADAPTER, 0n),
          adapterType: 4,
          midnightAdapter: {
            ...emptyMidnightAdapterResponse,
            parentVault: VAULT,
            asset: ASSET,
            skimRecipient: RECIPIENT,
            maxMarkets: 7n,
            markets: [
              {
                id: ID,
                marketData: {
                  netCredit: 100n,
                  netRate: 0n,
                  maturity: timestamp,
                  index: 0n,
                  forceSellable: false,
                  forceRemoved: false,
                  minNetForceSellPrice: 950n,
                },
                position: {
                  credit: 100n,
                  pendingFee: 0n,
                  lastLossFactor: 0n,
                  lastAccrual: timestamp,
                },
                lossFactor: 0n,
                withdrawable: 0n,
              },
            ],
            timestamp,
          },
        },
      ],
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client);
    const [adapter] = vault.accrualAdapters;

    expect(adapter).toBeInstanceOf(AccrualVaultV2MidnightAdapter);
    if (!(adapter instanceof AccrualVaultV2MidnightAdapter))
      throw new Error('Expected a Midnight accrual adapter');
    expect(adapter.marketIds).toEqual([ID]);
    expect(adapter.lastUpdate).toBe(timestamp);
    expect(adapter.realAssets(timestamp)).toBe(100n);
    expect(adapter.maxMarkets).toBe(7n);
    expect(adapter.marketData[ID]?.minNetForceSellPrice).toBe(950n);
    expect(adapter.marketData[ID]?.minForceSellPrice).toBe(950n);

    const liquidityAdapter = vault.accrualLiquidityAdapter;
    expect(liquidityAdapter).toBeInstanceOf(AccrualVaultV2MidnightAdapter);
    if (!(liquidityAdapter instanceof AccrualVaultV2MidnightAdapter))
      throw new Error('Expected a Midnight accrual liquidity adapter');
    expect(liquidityAdapter.address).toBe(ADAPTER);
    expect(liquidityAdapter.marketIds).toEqual([ID]);
    expect(liquidityAdapter.realAssets(timestamp)).toBe(100n);
    expect(liquidityAdapter.maxMarkets).toBe(7n);
    expect(liquidityAdapter.marketData[ID]?.minNetForceSellPrice).toBe(950n);
    expect(liquidityAdapter.marketData[ID]?.minForceSellPrice).toBe(950n);
  });

  test('hydrates a non-member Midnight liquidity adapter from its full response', async () => {
    const handle = createMockClient(mainnet);
    const timestamp = 100n;
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityAdapterInfo: {
        ...marketV1V2AdapterQueryResult(ADAPTER, 0n),
        adapterType: 4,
        midnightAdapter: {
          ...emptyMidnightAdapterResponse,
          parentVault: VAULT,
          asset: ASSET,
          skimRecipient: RECIPIENT,
          maxMarkets: 9n,
          markets: [
            {
              id: ID,
              marketData: {
                netCredit: 100n,
                netRate: 0n,
                maturity: timestamp,
                index: 0n,
                forceSellable: false,
                forceRemoved: false,
                minNetForceSellPrice: 960n,
              },
              position: {
                credit: 100n,
                pendingFee: 0n,
                lastLossFactor: 0n,
                lastAccrual: timestamp,
              },
              lossFactor: 0n,
              withdrawable: 0n,
            },
          ],
          timestamp,
        },
      },
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client);
    const liquidityAdapter = vault.accrualLiquidityAdapter;

    expect(liquidityAdapter).toBeInstanceOf(AccrualVaultV2MidnightAdapter);
    if (!(liquidityAdapter instanceof AccrualVaultV2MidnightAdapter))
      throw new Error('Expected a Midnight accrual liquidity adapter');
    expect(liquidityAdapter.address).toBe(ADAPTER);
    expect(liquidityAdapter.marketIds).toEqual([ID]);
    expect(liquidityAdapter.lastUpdate).toBe(timestamp);
    expect(liquidityAdapter.realAssets(timestamp)).toBeGreaterThan(0n);
    expect(liquidityAdapter.maxMarkets).toBe(9n);
    expect(liquidityAdapter.marketData[ID]?.minNetForceSellPrice).toBe(960n);
    expect(liquidityAdapter.marketData[ID]?.minForceSellPrice).toBe(960n);
  });

  test('behavior: detects the adaptive IRM case-insensitively', async () => {
    const lowercaseIrmChainId = 9_101_003;
    registerCustomAddresses({
      addresses: {
        [lowercaseIrmChainId]: {
          blue: ADDRESSES.blue,
          adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm.toLowerCase() as Address,
          vaultV2Factory: ADDRESSES.vaultV2Factory,
        } satisfies ChainAddresses,
      },
    });
    const handle = createMockClient({ ...mainnet, id: lowercaseIrmChainId });
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', accrualVaultV2Result);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client);
    const [adapter] = vault.accrualAdapters;

    expect((adapter as AccrualVaultV2MorphoMarketV1AdapterV2).markets[0]?.rateAtTarget).toBe(456n);
  });

  test('ignores residual nested-vault shares under a zero parent allocation', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      adapters: [
        {
          adapter: ADAPTER_2,
          adapterType: 1,
          parentVault: VAULT,
          skimRecipient: RECIPIENT,
          forceDeallocatePenalty: 0n,
          morphoVaultV1: VAULT,
          vaultV1: emptyVaultV1QueryResult,
          vaultV1Allocations: [],
          vaultV1Shares: 99n,
          vaultV1ParentAllocation: 0n,
          underlyingVaultV2Assets: 0n,
          adapterAbsoluteCap: 1_000n,
          marketV1Positions: [],
          adaptiveCurveIrm: zeroAddress,
          marketV1V2Allocations: [],
          midnightAdapter: emptyMidnightAdapterResponse,
        },
      ],
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});
    const [adapter] = vault.accrualAdapters;

    expect(adapter).toBeInstanceOf(AccrualVaultV2MorphoVaultV1Adapter);
    expect((adapter as AccrualVaultV2MorphoVaultV1Adapter).parentAllocation).toBe(0n);
    expect(adapter?.realAssets(0n)).toBe(0n);
  });

  test('keeps nested V1.1 accounting equal across deployless and fallback reads', async () => {
    const unit = 10n ** 18n;
    const blockTimestamp = 5n;
    const lostAssets = 10n * unit;
    const expectedTotalAssets = 60n * unit;
    const market = {
      ...marketQueryResult,
      market: [100n * unit, 200n * unit, 30n * unit, 40n * unit, blockTimestamp, 0n] as const,
      rateAtTarget: 0n,
    };
    const position = {
      supplyShares: 100n * unit,
      borrowShares: 0n,
      collateral: 0n,
    };
    const vaultV1Result = {
      ...emptyVaultV1QueryResult,
      totalSupply: 50n * unit,
      lastTotalAssets: expectedTotalAssets,
      hasLostAssets: true,
      lostAssets,
      supplyQueue: [ID],
      withdrawQueue: [ID],
    };
    const sequentialHandle = createMockClient(mainnet);
    mockRead(sequentialHandle, {
      address: ADDRESSES.vaultV2Factory,
      abi: vaultV2FactoryAbi,
      functionName: 'isVaultV2',
      result: false,
    });
    mockDeploylessReads(sequentialHandle, [
      encodeReadResult(vaultAdapterQueryAbi, 'query', {
        morphoVaultV1: VAULT,
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        parentAllocation: 30n * unit,
      }),
      encodeReadResult(vaultQueryAbi, 'query', {
        ...vaultV1Result,
        totalAssets: expectedTotalAssets,
      }),
      encodeReadResult(marketQueryAbi, 'query', market),
    ]);
    mockRead(sequentialHandle, {
      address: VAULT,
      abi: erc20Abi,
      functionName: 'balanceOf',
      result: 25n * unit,
    });
    mockRead(sequentialHandle, {
      address: VAULT,
      abi: metaMorphoAbi,
      functionName: 'config',
      result: [1_000n * unit, true, 0n],
    });
    mockRead(sequentialHandle, {
      address: VAULT,
      abi: metaMorphoAbi,
      functionName: 'pendingCap',
      result: [0n, 0n],
    });
    mockRead(sequentialHandle, {
      address: ADDRESSES.blue,
      abi: blueAbi,
      functionName: 'position',
      result: [position.supplyShares, 0n, 0n],
    });
    const sequential = await fetchAccrualVaultV2MorphoVaultV1Adapter(
      ADAPTER,
      sequentialHandle.client,
      { blockNumber: 1n },
    );

    const deploylessHandle = createMockClient(mainnet);
    mockDeploylessRead(deploylessHandle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityAdapter: zeroAddress,
      hasLiquidityAdapter: false,
      isLiquidityAdapterKnown: false,
      liquidityAllocations: [],
      adapters: [
        {
          adapter: ADAPTER,
          adapterType: 1,
          parentVault: RECIPIENT,
          skimRecipient: RECIPIENT,
          forceDeallocatePenalty: 0n,
          morphoVaultV1: VAULT,
          vaultV1: vaultV1Result,
          vaultV1Allocations: [
            {
              cap: 1_000n * unit,
              enabled: true,
              removableAt: 0n,
              pendingCap: { value: 0n, validAt: 0n },
              position,
              market,
            },
          ],
          vaultV1Shares: 25n * unit,
          vaultV1ParentAllocation: 30n * unit,
          underlyingVaultV2Assets: 0n,
          adapterAbsoluteCap: 1_000n,
          marketV1Positions: [],
          adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
          marketV1V2Allocations: [],
          midnightAdapter: emptyMidnightAdapterResponse,
        },
      ],
    });
    const deployless = await fetchAccrualVaultV2(VAULT, deploylessHandle.client, {
      blockNumber: 1n,
    });
    const deploylessAdapter = deployless.accrualAdapters[0] as
      | AccrualVaultV2MorphoVaultV1Adapter
      | undefined;

    expect(deploylessAdapter).toBeInstanceOf(AccrualVaultV2MorphoVaultV1Adapter);
    expect(deploylessAdapter?.accrualVaultV1.totalAssets).toBe(
      sequential.accrualVaultV1.totalAssets,
    );
    expect(sequential.accrualVaultV1.lostAssets).toBe(lostAssets);
    expect(deploylessAdapter?.accrualVaultV1.lostAssets).toBe(lostAssets);
    expect(sequential.accrualVaultV1.accrueInterest(blockTimestamp).totalAssets).toBe(
      expectedTotalAssets,
    );
    expect(deploylessAdapter?.maxWithdraw('0x')).toEqual(sequential.maxWithdraw('0x'));
    expect(deploylessAdapter?.realAssets(blockTimestamp)).toBe(
      sequential.realAssets(blockTimestamp),
    );
    expect(sequential.realAssets(blockTimestamp)).toBeGreaterThan(0n);
  });

  test('omits liquidity allocations when the liquidity adapter is unknown', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      isLiquidityAdapterKnown: false,
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    expect(vault.liquidityAllocations).toBeUndefined();
  });

  test('leaves the accrual liquidity adapter undefined when none is configured', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityAdapter: zeroAddress,
      hasLiquidityAdapter: false,
      isLiquidityAdapterKnown: false,
      liquidityAllocations: [],
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    expect(vault.accrualLiquidityAdapter).toBeUndefined();
    expect(vault.liquidityAllocations).toBeUndefined();
  });

  test("keeps a MorphoMarketV1 adapter's configured params for a market not yet created", async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      adapters: [marketV1AdapterUncreatedQueryResult(ADAPTER_2)],
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    const [adapter] = vault.accrualAdapters;
    const marketAdapter = adapter as AccrualVaultV2MorphoMarketV1Adapter;
    expect(marketAdapter.type).toBe('VaultV2MorphoMarketV1Adapter');
    // The adapter's real params survive even though idToMarketParams was zeroed.
    expect(marketAdapter.marketParamsList[0]?.loanToken).toBe(MARKET_PARAMS.loanToken);
    expect(marketAdapter.marketParamsList[0]?.id).toBe(ID);
    expect(marketAdapter.factory).toBe(ADDRESSES.morphoMarketV1AdapterFactory);
  });

  test('error: maxDeposit names the factory of a MorphoMarketV1 liquidity adapter', async () => {
    const handle = createMockClient(mainnet);
    const marketV1Adapter = marketV1AdapterUncreatedQueryResult(ADAPTER_2);
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityAdapter: ADAPTER_2,
      liquidityData: MARKET_DATA,
      hasLiquidityAdapter: true,
      isLiquidityAdapterKnown: false,
      liquidityAllocations: [],
      liquidityAdapterInfo: marketV1Adapter,
      adapters: [marketV1Adapter],
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    expect(vault.liquidityAllocations).toBeUndefined();
    expect(() => vault.maxDeposit(1n)).toThrow(
      expect.objectContaining({
        address: ADAPTER_2,
        factory: ADDRESSES.morphoMarketV1AdapterFactory,
      }),
    );
  });

  test('adds an unallocated liquidity market and its cap, pinned to one block', async () => {
    const handle = createMockClient(mainnet);
    mockBlockNumber(handle);
    const result = encodeReadResult(accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityData: MARKET_DATA,
      liquidityAdapterInfo: {
        ...marketV1V2AdapterQueryResult(ADAPTER, 0n),
        marketV1V2Allocations: [],
      },
    });
    mockDeploylessReads(handle, [
      result,
      result,
      encodeReadResult(marketQueryAbi, 'query', marketQueryResult),
    ]);
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'absoluteCap',
      result: 4_242n,
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    const adapter = vault.accrualLiquidityAdapter as AccrualVaultV2MorphoMarketV1AdapterV2;
    expect(adapter.markets.map(({ id }) => id)).toStrictEqual([ID]);
    expect(adapter.markets[0]?.deadSupplyShares).toBe(1_000_000_000n);
    expect(
      vault.absoluteCaps?.[
        VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(ADAPTER, MARKET_PARAMS)
      ],
    ).toBe(4_242n);
    // The first query is unpinned; it is repeated with the follow-up reads at the pinned block.
    const tags = getEthCallBlockTags(handle);
    expect(tags).toHaveLength(4);
    expect(tags.slice(1)).toStrictEqual(['0x64', '0x64', '0x64']);
  });

  test("adds a MorphoMarketV1Adapter's empty position in an unallocated liquidity market", async () => {
    const handle = createMockClient(mainnet);
    mockBlockNumber(handle);
    const result = encodeReadResult(accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityData: MARKET_DATA,
      liquidityAdapterInfo: {
        ...marketV1AdapterUncreatedQueryResult(ADAPTER),
        marketV1Positions: [],
      },
    });
    mockDeploylessReads(handle, [
      result,
      result,
      encodeReadResult(marketQueryAbi, 'query', marketQueryResult),
    ]);
    mockRead(handle, {
      address: ADDRESSES.blue,
      abi: blueAbi,
      functionName: 'position',
      result: [0n, 0n, 0n],
    });
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'absoluteCap',
      result: 4_242n,
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    const adapter = vault.accrualLiquidityAdapter as AccrualVaultV2MorphoMarketV1Adapter;
    expect(adapter.positions.map(({ market }) => market.id)).toStrictEqual([ID]);
    expect(adapter.positions[0]?.supplyShares).toBe(0n);
    expect(
      vault.absoluteCaps?.[VaultV2MorphoMarketV1Adapter.adapterMarketCapId(ADAPTER, MARKET_PARAMS)],
    ).toBe(4_242n);
  });

  test('falls back to sequential reads when the pinned re-query fails', async () => {
    const handle = createMockClient(mainnet);
    mockUnrecognizedMidnightAdapter(handle);
    mockBlockNumber(handle);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', {
        ...accrualVaultV2Result,
        liquidityData: MARKET_DATA,
        liquidityAdapterInfo: {
          ...marketV1V2AdapterQueryResult(ADAPTER, 0n),
          marketV1V2Allocations: [],
        },
      }),
      // The re-query at the pinned block fails, forcing the sequential path.
      '0x',
      '0x',
      encodeReadResult(vaultV2QueryAbi, 'query', {
        ...vaultV2Result,
        liquidityAdapter: ADAPTER,
        liquidityData: MARKET_DATA,
        adapters: [ADAPTER_2],
        liquidityAllocations: [],
      }),
      encodeReadResult(marketAdapterV2QueryAbi, 'query', {
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
        marketSupplyShares: [],
      }),
      encodeReadResult(marketAdapterV2QueryAbi, 'query', {
        parentVault: RECIPIENT,
        skimRecipient: RECIPIENT,
        adaptiveCurveIrm: ADDRESSES.adaptiveCurveIrm,
        marketSupplyShares: [{ marketId: ID, supplyShares: 88n }],
      }),
      encodeReadResult(marketQueryAbi, 'query', marketQueryResult),
      encodeReadResult(marketQueryAbi, 'query', marketQueryResult),
    ]);
    mockRead(handle, {
      address: ASSET,
      abi: erc20Abi,
      functionName: 'balanceOf',
      result: 777n,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'isMorphoVaultV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterFactory,
      abi: morphoMarketV1AdapterFactoryAbi,
      functionName: 'isMorphoMarketV1Adapter',
      result: false,
    });
    mockRead(handle, {
      address: ADDRESSES.morphoMarketV1AdapterV2Factory,
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'isMorphoMarketV1AdapterV2',
      result: true,
    });
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'absoluteCap',
      result: 4_242n,
    });
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'forceDeallocatePenalty',
      result: 12n,
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    const adapter = vault.accrualLiquidityAdapter as AccrualVaultV2MorphoMarketV1AdapterV2;
    expect(adapter.markets.map(({ id }) => id)).toStrictEqual([ID]);
    expect(vault.accrualAdapters[0]?.address).toBe(ADAPTER_2);
    expect(
      vault.absoluteCaps?.[
        VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(ADAPTER, MARKET_PARAMS)
      ],
    ).toBe(4_242n);
  });

  test('rejects a mismatched liquidity market without falling back', async () => {
    const handle = createMockClient(mainnet);
    mockBlockNumber(handle);
    const result = encodeReadResult(accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityData: MARKET_DATA,
      liquidityAdapterInfo: {
        ...marketV1V2AdapterQueryResult(ADAPTER, 0n),
        marketV1V2Allocations: [],
      },
    });
    mockDeploylessReads(handle, [
      result,
      result,
      encodeReadResult(marketQueryAbi, 'query', {
        ...marketQueryResult,
        marketParams: [
          MARKET_PARAMS.loanToken,
          MARKET_PARAMS.collateralToken,
          MARKET_PARAMS.oracle,
          MARKET_PARAMS.irm,
          1n,
        ] as const,
      }),
    ]);
    mockRead(handle, {
      address: VAULT,
      abi: vaultV2Abi,
      functionName: 'absoluteCap',
      result: 4_242n,
    });

    await expect(fetchAccrualVaultV2(VAULT, handle.client, {})).rejects.toBeInstanceOf(
      MarketParamsIdMismatchError,
    );
    // No sequential `fetchVaultV2` reads after the mismatch.
    expect(getEthCallBlockTags(handle)).toHaveLength(4);
  });

  test('keeps the single deployless call when the liquidity market is listed', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', {
      ...accrualVaultV2Result,
      liquidityData: MARKET_DATA,
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    const adapter = vault.accrualLiquidityAdapter as AccrualVaultV2MorphoMarketV1AdapterV2;
    expect(adapter.markets.map(({ id }) => id)).toStrictEqual([ID]);
    expect(
      handle.request.mock.calls
        .map(([{ method }]) => method)
        .filter((method) => method !== 'eth_chainId'),
    ).toStrictEqual(['eth_call']);
  });

  test('fetchAccrualVaultV2 delegates to the single deployless call by default', async () => {
    const handle = createMockClient(mainnet);
    // Only the single-call query is mocked; a sequential fan-out would need more responses.
    mockDeploylessRead(handle, accrualVaultV2QueryAbi, 'query', accrualVaultV2Result);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {});

    expect(vault).toBeInstanceOf(AccrualVaultV2);
    expect(vault.assetBalance).toBe(777n);
    expect(vault.accrualLiquidityAdapter?.address).toBe(ADAPTER);
    expect(vault.accrualAdapters[0]?.address).toBe(ADAPTER_2);
    expect(vault.forceDeallocatePenalties[ADAPTER_2]).toBe(12n);
  });

  test('does not fall back to multicall when the deployless read fails', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, ['0x']);

    await expect(fetchAccrualVaultV2(VAULT, handle.client, {})).rejects.toThrow();
  });

  test('throws UnknownFactory when the chain has no Vault V2 factory', async () => {
    const { client } = createMockClient({
      ...mainnet,
      id: ChainId.CornMainnet,
    });

    await expect(fetchAccrualVaultV2(VAULT, client)).rejects.toBeInstanceOf(UnknownFactory);
  });

  test('maps unsupported adapter reverts to UnsupportedVaultV2AdapterError', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnsupportedVaultV2Adapter')]);
    mockAdapterFactory(handle, ADAPTER_FACTORY);

    const error = await fetchAccrualVaultV2(VAULT, handle.client, {}).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(UnsupportedVaultV2AdapterError);
    expect(error).toMatchObject({ address: ADAPTER, factory: ADAPTER_FACTORY });
  });

  test('maps UnknownOfFactory reverts to a typed UnknownOfFactory error', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [contractRevert('UnknownOfFactory')]);

    await expect(fetchAccrualVaultV2(VAULT, handle.client, {})).rejects.toBeInstanceOf(
      UnknownOfFactory,
    );
  });
});

describe('fetchAccrualVaultV2 with a liquidity adapter wrapping a Vault V2', () => {
  const NESTED_VAULT: Address = '0x6666666666666666666666666666666666666666';

  const wrapperAdapter = {
    ...marketV1V2AdapterQueryResult(ADAPTER, 0n),
    adapterType: 5,
    morphoVaultV1: NESTED_VAULT,
    vaultV1Shares: 400n,
    vaultV1ParentAllocation: 90n,
    underlyingVaultV2Assets: 100n,
    marketV1V2Allocations: [],
  };
  const wrapperResult = {
    ...accrualVaultV2Result,
    liquidityAllocations: [
      {
        id: VaultV2MorphoVaultV1Adapter.adapterCapId(ADAPTER),
        absoluteCap: 1_000n,
        relativeCap: 1_000000000000000000n,
        allocation: 90n,
      },
    ],
    assetBalance: 0n,
    liquidityAdapterInfo: wrapperAdapter,
    adapters: [wrapperAdapter],
  };
  const nestedResult = {
    ...accrualVaultV2Result,
    _totalAssets: 1_000n,
    totalSupply: 4_000n,
    liquidityAdapter: zeroAddress,
    hasLiquidityAdapter: false,
    isLiquidityAdapterKnown: false,
    liquidityAllocations: [],
    assetBalance: 60n,
    adapters: [],
  };

  function mockWrappedGates(handle: ReturnType<typeof createMockClient>, open = true) {
    for (const functionName of [
      'canSendAssets',
      'canReceiveShares',
      'canSendShares',
      'canReceiveAssets',
    ] as const) {
      mockRead(handle, {
        address: NESTED_VAULT,
        abi: vaultV2Abi,
        functionName,
        result: open || functionName !== 'canReceiveShares',
      });
    }
  }

  test('default', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', nestedResult),
    ]);
    mockWrappedGates(handle);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, { blockNumber: 1n });
    const liquidityAdapter = vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter;

    expect(liquidityAdapter).toBeInstanceOf(AccrualVaultV2MorphoVaultV1Adapter);
    expect(liquidityAdapter.accrualVaultV2?.address).toBe(NESTED_VAULT);
    expect(liquidityAdapter.accrualVaultV2?.accrualLiquidityAdapter).toBeUndefined();
    expect(vault.accrualAdapters[0]).toBe(liquidityAdapter);
    expect(liquidityAdapter.realAssets(0n)).toBe(100n);
    expect(vault.maxDeposit(50n)).toEqual({ value: 50n, limiter: 'Balance' });
    expect(liquidityAdapter.maxWithdraw('0x')).toEqual({ value: 60n, limiter: 'Liquidity' });
    const accrued = vault.accrueInterest(10n).vault
      .accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter;
    expect(accrued.accrualVaultV2?.address).toBe(NESTED_VAULT);
    expect(accrued.accrualVaultV2?.lastUpdate).toBe(10n);
  });

  test('behavior: pins the wrapper and the wrapped vault to the same block', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', nestedResult),
    ]);
    mockWrappedGates(handle);
    mockBlockNumber(handle);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client);

    expect(
      (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter).accrualVaultV2,
    ).toBeInstanceOf(AccrualVaultV2);
    expect(getEthCallBlockTags(handle)).toEqual(['latest', ...Array(6).fill('0x64')]);
  });

  test('behavior: does not hydrate a wrapper of the wrapped vault', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
    ]);
    mockWrappedGates(handle);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, { blockNumber: 1n });
    const nested = (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter)
      .accrualVaultV2;

    expect(nested?.accrualLiquidityAdapter).toBeInstanceOf(AccrualVaultV2MorphoVaultV1Adapter);
    expect(nested?.accrualLiquidityAdapter).toMatchObject({ accrualVaultV2: undefined });
    expect(getEthCallBlockTags(handle)).toHaveLength(6);
  });

  test('behavior: pins a safe tag to one block for both vaults', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', nestedResult),
    ]);
    mockWrappedGates(handle);
    extendRpc(handle, async (call, baseRpc) => {
      if (call.method === 'eth_getBlockByNumber') {
        return { number: '0x2a', hash: `0x${'11'.repeat(32)}`, timestamp: '0x1', transactions: [] };
      }
      return baseRpc(call);
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, { blockTag: 'safe' });

    expect(
      (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter).accrualVaultV2,
    ).toBeInstanceOf(AccrualVaultV2);
    expect(getEthCallBlockTags(handle)).toEqual(['safe', ...Array(6).fill('0x2a')]);
  });

  test('behavior: skips the wrapped vault on a pending read', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult)]);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, { blockTag: 'pending' });

    expect(
      (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter).accrualVaultV2,
    ).toBeUndefined();
    expect(getEthCallBlockTags(handle)).toEqual(['pending']);
  });

  test('behavior: keeps zero capacity when the wrapped vault has a legacy market liquidity adapter', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', {
        ...nestedResult,
        liquidityAdapter: ADAPTER_2,
        hasLiquidityAdapter: true,
        liquidityAdapterInfo: marketV1AdapterUncreatedQueryResult(ADAPTER_2),
      }),
    ]);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, { blockNumber: 1n });

    expect(
      (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter).accrualVaultV2,
    ).toBeUndefined();
    expect(vault.maxDeposit(50n)).toEqual({ value: 0n, limiter: 'Cap' });
  });

  test('behavior: keeps zero capacity when a wrapped vault gate blocks the adapter', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', nestedResult),
    ]);
    mockWrappedGates(handle, false);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, { blockNumber: 1n });

    expect(
      (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter).accrualVaultV2,
    ).toBeUndefined();
    expect(vault.maxDeposit(50n)).toEqual({ value: 0n, limiter: 'Cap' });
  });

  test('behavior: keeps zero capacity when a wrapped vault gate reverts', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      encodeReadResult(accrualVaultV2QueryAbi, 'query', nestedResult),
    ]);
    mockWrappedGates(handle);
    mockReadFailure(handle, {
      address: NESTED_VAULT,
      abi: vaultV2Abi,
      functionName: 'canSendShares',
    });

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, { blockNumber: 1n });

    expect(
      (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter).accrualVaultV2,
    ).toBeUndefined();
    expect(vault.maxDeposit(50n)).toEqual({ value: 0n, limiter: 'Cap' });
  });

  test('behavior: keeps zero capacity when the wrapped vault read reverts', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      new RawContractError({
        data: encodeErrorResult({
          abi: [{ type: 'error', name: 'GateReverted', inputs: [] }],
          errorName: 'GateReverted',
        }),
      }),
    ]);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, {
      blockNumber: 1n,
      deployless: 'force',
    });

    expect(
      (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter).accrualVaultV2,
    ).toBeUndefined();
    expect(vault.maxDeposit(50n)).toEqual({ value: 0n, limiter: 'Cap' });
  });

  test('error: rethrows a transport failure of the wrapped vault read', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      new HttpRequestError({ url: 'https://rpc.example', status: 503 }),
    ]);

    await expect(
      fetchAccrualVaultV2(VAULT, handle.client, { blockNumber: 1n, deployless: 'force' }),
    ).rejects.toSatisfy(isTransportError);
  });

  test('behavior: keeps zero capacity when the wrapped vault uses an unsupported adapter', async () => {
    const handle = createMockClient(mainnet);
    mockDeploylessReads(handle, [
      encodeReadResult(accrualVaultV2QueryAbi, 'query', wrapperResult),
      contractRevert('UnsupportedVaultV2Adapter'),
    ]);
    mockAdapterFactory(handle, ADAPTER_FACTORY);

    const vault = await fetchAccrualVaultV2(VAULT, handle.client, { blockNumber: 1n });

    expect(
      (vault.accrualLiquidityAdapter as AccrualVaultV2MorphoVaultV1Adapter).accrualVaultV2,
    ).toBeUndefined();
    expect(vault.maxDeposit(50n).value).toBe(0n);
    expect(getAdapterFactoryReadBlockTags(handle)).toHaveLength(0);
  });
});
