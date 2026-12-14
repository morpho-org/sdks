import type { base } from 'viem/chains';

import {
  ChainId,
  getChainAddress,
  getChainAddresses,
  MathLib,
  registerCustomAddresses,
} from '@morpho-org/morpho-ts';
import {
  midnightAdapterAbi,
  midnightAdapterFactoryAbi,
  midnightCollateralParamsAbi,
  vaultV2Abi,
  vaultV2FactoryAbi,
} from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  type ContractFunctionArgs,
  concatHex,
  encodeAbiParameters,
  encodeFunctionData,
  type Hash,
  type Hex,
  isAddressEqual,
  keccak256,
  maxUint32,
  maxUint128,
  parseAbi,
  parseEther,
  zeroAddress,
  zeroHash,
} from 'viem';

import type { AnvilTestClient } from './client.js';

import {
  MidnightAdapterFactoryCodeError,
  MidnightAdapterFactoryDeploymentError,
  MidnightAdapterFactoryMismatchError,
  MidnightAdapterFactoryUnknownCodeError,
} from './errors.js';
import { MIDNIGHT_ADAPTER_FACTORY_CREATION_CODE } from './midnightAdapterFactoryCode.js';

/**
 * Base block used by Midnight adapter fork fixtures. It follows the deployment of the registered
 * Midnight adapter factory (block 69,114,102) and its V1 rate and price ratifiers (blocks
 * 69,114,852 and 69,114,954), so fixtures run against the deployed contracts.
 */
export const BASE_MIDNIGHT_FORK_BLOCK_NUMBER = 69_115_000n;

/**
 * Deployed Base `MidnightAdapterFactory` (deployments@a2921f1, block 69,114,102), registered by the fixture when
 * the installed `@morpho-org/morpho-ts` predates its registration.
 */
const BASE_MIDNIGHT_ADAPTER_FACTORY: Address = '0x5ed176dcB65921A99F3b3883B14B7b1d3289cBf3';
// keccak256 of the deployed factory's runtime code, which `forge build --locked` at deployments a2921f1 reproduces
// once its `midnight` immutables are filled; tells it apart from the pre-release factory the fallback installs.
const BASE_MIDNIGHT_ADAPTER_FACTORY_CODE_HASH: Hash =
  '0xff79de0774fbf0abf252cec6fcc7fe45c3b5fcd2691ee634eaa1b25d079d3b30';
// keccak256 of the pre-release factory's runtime code as installed with the registry Base Midnight; fixed because
// the creation code and that immutable never change.
const PRE_RELEASE_MIDNIGHT_ADAPTER_FACTORY_CODE_HASH: Hash =
  '0x260d9cb78b791a225ba25ee1fcf60830c9b50f7e3b80b6a0d678232d3b41f9f1';

/** `increaseMaxMarkets` fragment, absent from `midnightAdapterAbi` in morpho-ts releases before the deployed adapter. */
const increaseMaxMarketsAbi = parseAbi(['function increaseMaxMarkets(uint256 newMaxMarkets)']);

/**
 * Test-only address where {@link installMidnightAdapterFactory} installs a pre-release factory.
 *
 * @deprecated Fixtures use the deployed factory registered in `@morpho-org/morpho-ts`. Will be removed in the next major.
 */
export const TEST_MIDNIGHT_ADAPTER_FACTORY = '0x0000000000000000000000000000000000005007';

/** Default duration-cap thresholds, in seconds, given to fixture adapters. */
export const DEFAULT_MIDNIGHT_ADAPTER_DURATIONS = [
  86_400n,
  604_800n,
  2_592_000n,
  7_776_000n,
  15_552_000n,
] as const;

const installPreReleaseMidnightAdapterFactory = async (params: {
  readonly client: BaseTestClient;
  readonly address: Address;
}): Promise<void> => {
  const { client } = params;
  const hash = await client.sendTransaction({
    data: concatHex([
      MIDNIGHT_ADAPTER_FACTORY_CREATION_CODE,
      encodeAbiParameters(
        [{ type: 'address' }],
        [getChainAddress(ChainId.BaseMainnet, 'midnight')],
      ),
    ]),
  });
  const { contractAddress } = await client.waitForTransactionReceipt({ hash });
  if (contractAddress == null) {
    throw new MidnightAdapterFactoryDeploymentError(hash);
  }
  const code = await client.getCode({ address: contractAddress });
  if (code == null) {
    throw new MidnightAdapterFactoryCodeError(contractAddress);
  }
  await client.setCode({ address: params.address, bytecode: code });
};

/**
 * Installs the pre-release vault-v2@80f67ddec891f5536a6420e94ef6a5b83061c529 `MidnightAdapterFactory` on the fork:
 * deploys it with the registry Midnight, then copies its runtime code (immutables included) to `address`.
 * That code differs from the deployed factory: its adapters have no `maxMarkets` and decode two-field buy callback data.
 *
 * @deprecated Fork at {@link BASE_MIDNIGHT_FORK_BLOCK_NUMBER} or later and use the deployed factory registered in `@morpho-org/morpho-ts`. Will be removed in the next major.
 *
 * @param params.client - Base Anvil test client.
 * @param params.address - Address that receives the factory code.
 * @returns Resolves once `address` holds the frozen factory code.
 */
export const installMidnightAdapterFactory = (params: {
  readonly client: BaseTestClient;
  readonly address: Address;
}): Promise<void> => installPreReleaseMidnightAdapterFactory(params);

/**
 * Market limit of fixture adapters: the `maxMarkets` the fixture sets on deployed adapters, which
 * start at 0 and reject every buy that enters a market, and the fixed `MAX_MARKETS` of pre-release
 * adapters created on forks before the deployment.
 */
export const MAX_MIDNIGHT_ADAPTER_MARKETS = 250;

/** Collateral fields used by Midnight adapter cap IDs. */
export interface MidnightAdapterCollateralCap {
  /** Collateral token address. */
  readonly token: Address;
  /** WAD-scaled liquidation loan-to-value. */
  readonly lltv: bigint;
  /** WAD-scaled liquidation cursor. */
  readonly liquidationCursor: bigint;
  /** Oracle address. */
  readonly oracle: Address;
}

/** Market fields needed to configure adapter caps. */
export interface MidnightAdapterMarketCap {
  /** Entry gate (`zeroAddress` when ungated); part of the family cap ID. */
  readonly enterGate: Address;
  /** Liquidation gate (`zeroAddress` when ungated); part of the family cap ID. */
  readonly liquidatorGate: Address;
  /** Recovery close factor threshold. */
  readonly rcfThreshold: bigint;
  /** Market collateral parameters. */
  readonly collateralParams: readonly MidnightAdapterCollateralCap[];
}

/** Adapter address and CREATE2 salt. */
export interface VaultV2MidnightAdapterFixtureAdapter {
  /** Factory-created adapter address. */
  readonly address: Address;
  /** CREATE2 salt used to create this adapter. */
  readonly salt: Hash;
}

/** Vault V2, its adapter durations, and its factory-created Midnight adapters. */
export interface VaultV2MidnightAdapterFixture {
  /** Factory-created Vault V2 address. */
  readonly vault: Address;
  /** Adapter durations passed to `createMidnightAdapter`, in seconds. */
  readonly durations: readonly bigint[];
  /** Midnight adapters created for the vault. */
  readonly adapters: readonly VaultV2MidnightAdapterFixtureAdapter[];
}

type BaseTestClient = AnvilTestClient<typeof base>;

const submitAndAccept = async (params: {
  readonly client: BaseTestClient;
  readonly address: Address;
  readonly contract: 'vault' | 'adapter';
  readonly data: Hex;
}) => {
  const { client, address, data } = params;
  if (params.contract === 'vault') {
    await client.writeContract({
      address,
      abi: vaultV2Abi,
      functionName: 'submit',
      args: [data],
    });
  } else {
    await client.writeContract({
      address,
      abi: midnightAdapterAbi,
      functionName: 'submit',
      args: [data],
    });
  }
  const hash = await client.sendTransaction({ to: address, data });
  await client.waitForTransactionReceipt({ hash });
};

/** Advances the fork timestamp and mines a block at the new time. */
export const advanceVaultV2MidnightFixtureTime = async (params: {
  readonly client: BaseTestClient;
  readonly seconds: bigint;
}): Promise<void> => {
  const timestamp = await params.client.timestamp();
  await params.client.setNextBlockTimestamp({
    timestamp: timestamp + params.seconds,
  });
  await params.client.mine({ blocks: 1 });
};

/**
 * Taker callback data for `MidnightAdapter.take` when a buy is funded from the
 * vault's idle assets with no bound contract: `abi.encode(address(0), "", address(0))`.
 * The deployed adapter's `onBuy` decodes `(fundingAdapter, fundingData, boundContract)`
 * from it, so empty data reverts.
 */
export const MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA = encodeAbiParameters(
  [{ type: 'address' }, { type: 'bytes' }, { type: 'address' }],
  [zeroAddress, '0x', zeroAddress],
);

/** Takes a ratified offer through the fixture adapter's allocator path. */
export const takeVaultV2MidnightAdapterOffer = async (params: {
  readonly client: BaseTestClient;
  readonly adapter: Address;
  readonly args: ContractFunctionArgs<typeof midnightAdapterAbi, 'nonpayable', 'take'>;
}): Promise<void> => {
  await params.client.writeContract({
    address: params.adapter,
    abi: midnightAdapterAbi,
    functionName: 'take',
    args: params.args,
  });
};

/**
 * Configures the adapter, market, and duration caps needed by a Midnight adapter.
 *
 * @param params.client - Base Anvil test client.
 * @param params.vault - Parent Vault V2.
 * @param params.adapter - Factory-created Midnight adapter.
 * @param params.durations - Adapter durations passed to `createMidnightAdapter`.
 * @param params.markets - Optional markets to configure.
 * @returns Resolves after the caps are accepted by Vault V2.
 */
export const configureVaultV2MidnightAdapterCaps = async (params: {
  readonly client: BaseTestClient;
  readonly vault: Address;
  readonly adapter: Address;
  readonly durations: readonly bigint[];
  readonly markets?: readonly MidnightAdapterMarketCap[];
}): Promise<void> => {
  const capIdData = new Set<Hex>([
    encodeAbiParameters([{ type: 'string' }, { type: 'address' }], ['this', params.adapter]),
    ...params.durations.map((duration) =>
      encodeAbiParameters(
        [{ type: 'string' }, { type: 'address' }, { type: 'uint256' }],
        ['this/duration', params.adapter, duration],
      ),
    ),
    ...(params.markets ?? []).flatMap((market) => [
      encodeAbiParameters(
        [
          { type: 'string' },
          {
            type: 'tuple[]',
            components: midnightCollateralParamsAbi.components,
          },
          { type: 'uint256' },
          { type: 'address' },
          { type: 'address' },
        ],
        [
          'collateralParams/rcfThreshold/liquidatorGate/enterGate',
          market.collateralParams,
          market.rcfThreshold,
          market.liquidatorGate,
          market.enterGate,
        ],
      ),
      ...market.collateralParams.map((collateral) =>
        encodeAbiParameters(
          [{ type: 'string' }, { type: 'address' }],
          ['collateralToken', collateral.token],
        ),
      ),
    ]),
  ]);

  for (const idData of capIdData) {
    await submitAndAccept({
      client: params.client,
      address: params.vault,
      contract: 'vault',
      data: encodeFunctionData({
        abi: vaultV2Abi,
        functionName: 'increaseAbsoluteCap',
        args: [idData, maxUint128],
      }),
    });
    await submitAndAccept({
      client: params.client,
      address: params.vault,
      contract: 'vault',
      data: encodeFunctionData({
        abi: vaultV2Abi,
        functionName: 'increaseRelativeCap',
        args: [idData, MathLib.WAD],
      }),
    });
  }
};

/**
 * Creates a Base-fork Vault V2 and one or more Midnight adapters from the deployed factory.
 *
 * @remarks Uses the deployed Base `MidnightAdapterFactory` (vault-v2@d3fd4417faddc0104590d9704496a4289c445a25,
 * deployed by morpho-org/deployments@a2921f1), registering it when the installed `@morpho-org/morpho-ts` does not,
 * so the fork should be at {@link BASE_MIDNIGHT_FORK_BLOCK_NUMBER} or later. A fork with no code there (before Base block
 * 69,114,102), or with the pre-release factory a previous call installed, keeps the earlier behavior: the fixture installs the pre-release vault-v2@80f67dd
 * factory at the same address and skips `increaseMaxMarkets`, which its adapters lack. That fallback is deprecated
 * and will be removed in the next major.
 *
 * The fixture raises `maxTtm` with `increaseMaxTtm` and `maxMarkets` to {@link MAX_MIDNIGHT_ADAPTER_MARKETS}
 * with `increaseMaxMarkets` before adding each adapter, grants allocator
 * access to both the test account and adapter, and enables adapter, market, and
 * duration caps. Adapter salts are supplied by the caller so multiple adapters
 * can be created deterministically for the same parent vault.
 * Midnight and the adapter are compiled for the Osaka EVM. Base fork tests need
 * Anvil v1.8.5, which CI pins in `.github/workflows/test-packages.yml`: its
 * default Base hardfork runs Osaka, so no `hardfork` option is needed. On older
 * Anvil versions, `take` halts with `NotActivated`.
 *
 * @param params.client - Base Anvil test client.
 * @param params.asset - Vault underlying asset.
 * @param params.vaultSalt - CREATE2 salt for the Vault V2; defaults to zero. Use distinct salts to create several vaults for the same owner and asset on one fork.
 * @param params.salts - Distinct CREATE2 salts for the adapters.
 * @param params.markets - Optional markets to configure.
 * @param params.durations - Ascending adapter durations in seconds; defaults to {@link DEFAULT_MIDNIGHT_ADAPTER_DURATIONS}.
 * @returns The Vault V2 address, adapter durations, and each created adapter with its salt.
 * @throws {MidnightAdapterFactoryMismatchError} When the installed morpho-ts registers a different Base factory.
 * @throws {MidnightAdapterFactoryUnknownCodeError} When the Base factory address holds code that is neither the deployed nor the pre-release factory; nothing is written.
 * @throws {MidnightAdapterFactoryDeploymentError} When the deprecated pre-release fallback fails to deploy its factory.
 * @throws {MidnightAdapterFactoryCodeError} When the deprecated pre-release fallback's factory has no runtime code.
 */
export const createVaultV2MidnightAdapterFixture = async (params: {
  readonly client: BaseTestClient;
  readonly asset: Address;
  readonly vaultSalt?: Hash;
  readonly salts: readonly [Hash, ...Hash[]];
  readonly markets?: readonly MidnightAdapterMarketCap[];
  readonly durations?: readonly bigint[];
}): Promise<VaultV2MidnightAdapterFixture> => {
  const { client } = params;
  const vaultV2Factory = getChainAddress(ChainId.BaseMainnet, 'vaultV2Factory');
  const { midnightAdapterFactory: registeredFactory } = getChainAddresses(ChainId.BaseMainnet);
  if (
    registeredFactory != null &&
    !isAddressEqual(registeredFactory, BASE_MIDNIGHT_ADAPTER_FACTORY)
  ) {
    throw new MidnightAdapterFactoryMismatchError({
      registered: registeredFactory,
      expected: BASE_MIDNIGHT_ADAPTER_FACTORY,
    });
  }
  const midnightAdapterFactory = BASE_MIDNIGHT_ADAPTER_FACTORY;
  const factoryCode = await client.getCode({ address: midnightAdapterFactory });
  const factoryCodeHash =
    factoryCode == null || factoryCode === '0x' ? undefined : keccak256(factoryCode);
  const isDeployed = factoryCodeHash === BASE_MIDNIGHT_ADAPTER_FACTORY_CODE_HASH;
  if (
    !isDeployed &&
    factoryCodeHash !== undefined &&
    factoryCodeHash !== PRE_RELEASE_MIDNIGHT_ADAPTER_FACTORY_CODE_HASH
  ) {
    throw new MidnightAdapterFactoryUnknownCodeError({
      address: midnightAdapterFactory,
      codeHash: factoryCodeHash,
    });
  }
  if (!isDeployed) {
    // Keeps forks pinned before the deployment working as in earlier minors, on the pre-release
    // factory at the same address; removed in the next major.
    await installPreReleaseMidnightAdapterFactory({ client, address: midnightAdapterFactory });
  }
  if (registeredFactory == null) {
    registerCustomAddresses({
      addresses: { [ChainId.BaseMainnet]: { midnightAdapterFactory } },
    });
  }
  await client.deal({ amount: parseEther('1') });
  const { result: vault, request: createVaultRequest } = await client.simulateContract({
    address: vaultV2Factory,
    abi: vaultV2FactoryAbi,
    functionName: 'createVaultV2',
    args: [client.account.address, params.asset, params.vaultSalt ?? zeroHash],
  });
  await client.writeContract(createVaultRequest);

  await client.writeContract({
    address: vault,
    abi: vaultV2Abi,
    functionName: 'setCurator',
    args: [client.account.address],
  });
  await submitAndAccept({
    client,
    address: vault,
    contract: 'vault',
    data: encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'setIsAllocator',
      args: [client.account.address, true],
    }),
  });

  const durations = params.durations ?? DEFAULT_MIDNIGHT_ADAPTER_DURATIONS;

  const adapters: VaultV2MidnightAdapterFixtureAdapter[] = [];
  for (const salt of params.salts) {
    const { result: adapter, request: createAdapterRequest } = await client.simulateContract({
      address: midnightAdapterFactory,
      abi: midnightAdapterFactoryAbi,
      functionName: 'createMidnightAdapter',
      args: [vault, durations, zeroAddress, salt],
    });
    await client.writeContract(createAdapterRequest);

    await submitAndAccept({
      client,
      address: adapter,
      contract: 'adapter',
      data: encodeFunctionData({
        abi: midnightAdapterAbi,
        functionName: 'increaseMaxTtm',
        args: [maxUint32],
      }),
    });
    if (isDeployed) {
      await submitAndAccept({
        client,
        address: adapter,
        contract: 'adapter',
        data: encodeFunctionData({
          abi: increaseMaxMarketsAbi,
          functionName: 'increaseMaxMarkets',
          args: [BigInt(MAX_MIDNIGHT_ADAPTER_MARKETS)],
        }),
      });
    }
    await submitAndAccept({
      client,
      address: vault,
      contract: 'vault',
      data: encodeFunctionData({
        abi: vaultV2Abi,
        functionName: 'setIsAllocator',
        args: [adapter, true],
      }),
    });
    await submitAndAccept({
      client,
      address: vault,
      contract: 'vault',
      data: encodeFunctionData({
        abi: vaultV2Abi,
        functionName: 'addAdapter',
        args: [adapter],
      }),
    });
    await configureVaultV2MidnightAdapterCaps({
      client,
      vault,
      adapter,
      durations,
      markets: params.markets,
    });

    adapters.push({ address: adapter, salt });
  }

  return { vault, durations, adapters };
};
