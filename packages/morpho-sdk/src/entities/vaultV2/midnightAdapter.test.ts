import { MarketUtils, midnightAbi, TickLib } from '@morpho-org/midnight-sdk';
import * as legacy from '@morpho-org/morpho-sdk/unaudited';
import { ChainId, getChainAddress, UnknownAddressError } from '@morpho-org/morpho-ts';
import { midnightAdapterAbi, vaultV2Abi } from '@morpho-org/morpho-ts/abis';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import {
  type Address,
  decodeFunctionData,
  encodeFunctionResult,
  erc20Abi,
  type Hex,
  isAddressEqual,
  maxUint256,
  zeroAddress,
} from 'viem';
import { base, mainnet, xLayer } from 'viem/chains';
import { describe, expect, test } from 'vitest';

import {
  midnightApiTake,
  midnightChainId,
  midnightMarket,
} from '../../../test/fixtures/midnight.js';
import { withChainTimestamp } from '../../../test/helpers/time.js';
import { midnightAdapterBuy } from '../../actions/vaultV2/midnightAdapterBuy.js';
import {
  type MidnightAdapterSellParams,
  midnightAdapterSell,
} from '../../actions/vaultV2/midnightAdapterSell.js';
import { MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS } from '../../helpers/constant.js';
import {
  ChainIdMismatchError,
  ExpiredDeadlineError,
  InvalidBigIntInputError,
  MidnightCalldataEncodingError,
  MidnightContinuousFeeAboveMaxError,
  MidnightContinuousFeeCeilingTooLooseError,
  MidnightTakeableOffersNotFillableError,
  MidnightTakeDeadlineTooFarError,
  MissingContractCodeError,
  NonPositiveInputError,
} from '../../types/index.js';
import {
  MidnightAdapterBundleNotAllocatorError,
  MidnightAdapterInsufficientCreditError,
  MidnightAdapterInsufficientIdleError,
  MidnightAdapterInsufficientParLiquidityError,
  MidnightAdapterNotAllocatorError,
  MidnightAdapterOfferBelowMinPriceError,
  MidnightAdapterPriceLimitTooLooseError,
  MidnightAdapterSenderNotAllocatorError,
  MidnightAdapterTooManyMarketsError,
  MidnightAdapterVaultMismatchError,
  MidnightAdapterZeroAddressError,
} from '../../types/index.js';
import { MorphoVaultV2MidnightAdapter } from './midnightAdapter.js';

const bundle = getChainAddress(midnightChainId, 'bundles.midnightAdapterBundlesV1');
const adapter: Address = '0x000000000000000000000000000000000000ada0';
const vault: Address = '0x000000000000000000000000000000000000fA11';
const sender: Address = '0x0000000000000000000000000000000000005e11';
const otherVault: Address = '0x000000000000000000000000000000000000Fa12';
const block = 42n;
const marketId = MarketUtils.toId(midnightMarket);
const { midnight, loanToken } = midnightMarket;

/** Tick of a lend offer at about 0.85 per unit, more than 10% below the fixture offer's price. */
const lowTick = TickLib.priceToTick(850_000_000_000_000_000n, 4n);

/** Average price floor within 10% of the fixture offer's. */
const price = 980_000_000_000_000_000n;

const sellParams = {
  market: midnightMarket,
  target: { type: 'units', units: 1_000n, maxUnfilledUnits: 0n, minSellerPrice: price },
  takeableOffers: [midnightApiTake({ buy: true })],
  deadline: 600n,
} as const;

const buyParams = {
  market: midnightMarket,
  target: { type: 'units', units: 1_000n, maxUnfilledUnits: 0n, maxBuyerPrice: 10n ** 18n },
  funding: { type: 'idle' },
  takeableOffers: [midnightApiTake({ buy: false })],
  maxContinuousFee: 7n,
  deadline: 600n,
} as const;

interface Overrides {
  readonly deadline?: bigint;
  readonly now?: bigint;
  readonly userAddress?: Address;
}

const orders = [
  {
    name: 'sell',
    place: (entity: MorphoVaultV2MidnightAdapter, overrides: Overrides = {}) =>
      entity.sell({
        ...sellParams,
        now: 1n,
        userAddress: sender,
        ...overrides,
      }),
    build: () =>
      midnightAdapterSell({
        parentVault: vault,
        ...sellParams,
        chainId: midnightChainId,
        vault,
        adapter,
      }),
    adapterReads: [`isAllocator(${adapter})`, `isSentinel(${adapter})`],
    capacityReads: [],
    balanceReads: [`updatePositionView(${adapter})`, `withdrawable(${marketId})`],
  },
  {
    name: 'buy',
    place: (entity: MorphoVaultV2MidnightAdapter, overrides: Overrides = {}) =>
      entity.buy({ ...buyParams, now: 1n, userAddress: sender, ...overrides }),
    build: () =>
      midnightAdapterBuy({
        parentVault: vault,
        continuousFee: 7n,
        ...buyParams,
        chainId: midnightChainId,
        vault,
        adapter,
      }),
    adapterReads: [`isAllocator(${adapter})`],
    capacityReads: [
      `marketData(${marketId})`,
      'marketIdsLength()',
      'maxMarkets()',
      `tickSpacing(${marketId})`,
      `continuousFee(${marketId})`,
      `defaultContinuousFee(${loanToken})`,
    ],
    balanceReads: [],
  },
] as const;

type Handle = ReturnType<typeof createMockClient>;

interface Roles {
  readonly sender: boolean;
  readonly bundle: boolean;
  readonly adapter?: boolean;
  readonly adapterSentinel?: boolean;
  /** Adapter's credit on `midnightMarket`; defaults to plenty for every sell target. */
  readonly credit?: bigint;
  /** Vault's loan-token balance; defaults to plenty for every buy target. */
  readonly idle?: bigint;
  /** Market's `withdrawable` repaid liquidity; defaults to `1_000_000n`. */
  readonly withdrawable?: bigint;
  /** Market's continuous fee; defaults to the fixture buy's `maxContinuousFee`. */
  readonly continuousFee?: number;
  /** Market's tick spacing; `0` is a market not created yet. */
  readonly tickSpacing?: number;
  /** Continuous fee the loan token gives a new market. */
  readonly defaultContinuousFee?: number;
  /** Adapter's `parentVault()`; defaults to `vault`. */
  readonly parentVault?: Address;
  /** Adapter's stored `netCredit` on `midnightMarket`; defaults to `0n`, a market the adapter does not hold. */
  readonly heldNetCredit?: bigint;
  /** Adapter's `marketIdsLength()`; defaults to `0n`. */
  readonly markets?: bigint;
  /** Adapter's `maxMarkets()`; defaults to `256n`. */
  readonly maxMarkets?: bigint;
}

/**
 * Answers the bundle's `eth_getCode` with `bundleCode`, `eth_blockNumber` with `block`, `parentVault()`,
 * `isAllocator` per account, `isSentinel` for the adapter, the adapter's `updatePositionView` credit and the vault's
 * loan-token `balanceOf`; the adapter is an allocator and no sentinel unless `roles` says otherwise. Other calls keep
 * the mock's defaults.
 */
const mockAdapter = (roles: Roles, bundleCode: Hex = '0x6080') => {
  const allocators = { adapter: true, ...roles };
  const handle = createMockClient(base);
  mockRead(handle, {
    address: adapter,
    abi: midnightAdapterAbi,
    functionName: 'parentVault',
    result: roles.parentVault ?? vault,
  });
  mockRead(handle, {
    address: adapter,
    abi: midnightAdapterAbi,
    functionName: 'marketData',
    result: [roles.heldNetCredit ?? 0n, 0n, 0, 0, false, false, 0n],
  });
  mockRead(handle, {
    address: adapter,
    abi: midnightAdapterAbi,
    functionName: 'marketIdsLength',
    result: roles.markets ?? 0n,
  });
  mockRead(handle, {
    address: adapter,
    abi: midnightAdapterAbi,
    functionName: 'maxMarkets',
    result: roles.maxMarkets ?? 256n,
  });
  mockRead(handle, {
    address: midnight,
    abi: midnightAbi,
    functionName: 'updatePositionView',
    result: [roles.credit ?? 1_000_000n, 0n, 0n],
  });
  mockRead(handle, {
    address: midnight,
    abi: midnightAbi,
    functionName: 'withdrawable',
    result: roles.withdrawable ?? 1_000_000n,
  });
  for (const [functionName, result] of [
    ['tickSpacing', roles.tickSpacing ?? 4],
    ['continuousFee', roles.continuousFee ?? 7],
    ['defaultContinuousFee', roles.defaultContinuousFee ?? 0],
  ] as const) {
    mockRead(handle, { address: midnight, abi: midnightAbi, functionName, result });
  }
  mockRead(handle, {
    address: loanToken,
    abi: erc20Abi,
    functionName: 'balanceOf',
    result: roles.idle ?? 1_000_000n,
  });
  const fallback = handle.request.getMockImplementation()!;
  handle.request.mockImplementation(async (call) => {
    if (call.method === 'eth_getCode') {
      const [address] = call.params as [Address];
      expect(address).toBe(bundle);
      return bundleCode;
    }
    if (call.method === 'eth_blockNumber') {
      return `0x${block.toString(16)}`;
    }
    const [tx] = (call.params ?? []) as [{ to?: Address; data?: Hex }];
    if (call.method !== 'eth_call' || !isAddressEqual(tx.to!, vault)) {
      return fallback(call);
    }
    const { functionName, args } = decodeFunctionData({
      abi: vaultV2Abi,
      data: tx.data!,
    });
    const [account] = args as readonly [Address];
    if (functionName === 'isSentinel') {
      expect(account).toBe(adapter);
      return encodeFunctionResult({
        abi: vaultV2Abi,
        functionName,
        result: roles.adapterSentinel ?? false,
      });
    }
    expect(functionName).toBe('isAllocator');
    const holders = [
      [sender, allocators.sender],
      [bundle, allocators.bundle],
      [adapter, allocators.adapter],
    ] as const;
    return encodeFunctionResult({
      abi: vaultV2Abi,
      functionName: 'isAllocator',
      result: holders.some(
        ([holder, isAllocator]) => isAllocator && isAddressEqual(account, holder),
      ),
    });
  });
  return handle;
};

const entityOn = (handle: Handle) =>
  new MorphoVaultV2MidnightAdapter(handle.client, {
    chainId: midnightChainId,
    adapter,
    vault,
  });

const reads = (handle: Handle) =>
  handle.request.mock.calls.map(([{ method, params }]) => {
    if (method === 'eth_getCode') return `eth_getCode(${params?.[0]})`;
    if (method !== 'eth_call') return method;
    const [{ to, data }] = params as [{ to: Address; data: Hex }];
    if (isAddressEqual(to, adapter)) {
      const { functionName, args } = decodeFunctionData({ abi: midnightAdapterAbi, data });
      return `${functionName}(${args?.[0] ?? ''})`;
    }
    if (isAddressEqual(to, midnight)) {
      const { functionName, args } = decodeFunctionData({
        abi: midnightAbi,
        data,
      });
      if (functionName !== 'updatePositionView') {
        return `${functionName}(${args?.[0]})`;
      }
      expect(args?.[1]).toBe(marketId);
      return `updatePositionView(${args?.[2]})`;
    }
    const { functionName, args } = decodeFunctionData({
      abi: isAddressEqual(to, loanToken) ? erc20Abi : vaultV2Abi,
      data,
    });
    return `${functionName}(${args?.[0]})`;
  });

/** Block tag of every `eth_call` the handle received. */
const callBlocks = (handle: Handle) =>
  handle.request.mock.calls
    .filter(([{ method }]) => method === 'eth_call' || method === 'eth_getCode')
    .map(([{ params }]) => (params as readonly unknown[])[1]);

/** Makes the adapter's credit read and the vault's loan-token balance read revert. */
const rejectBalanceReads = (handle: Handle) => {
  const fallback = handle.request.getMockImplementation()!;
  handle.request.mockImplementation(async (call) => {
    const [tx] = (call.params ?? []) as [{ to?: Address }];
    if (
      call.method === 'eth_call' &&
      (isAddressEqual(tx.to!, midnight) || isAddressEqual(tx.to!, loanToken))
    ) {
      throw new Error('balance read reverted');
    }
    return fallback(call);
  });
  return handle;
};

const deniedRoles = [
  { denied: 'sender', error: MidnightAdapterSenderNotAllocatorError },
  { denied: 'bundle', error: MidnightAdapterBundleNotAllocatorError },
  { denied: 'adapter', error: MidnightAdapterNotAllocatorError },
] as const;

describe('MorphoVaultV2MidnightAdapter', () => {
  describe('constructor', () => {
    test('error: MidnightCalldataEncodingError when vault is malformed', () => {
      const handle = createMockClient(base);

      expect(
        () =>
          new MorphoVaultV2MidnightAdapter(handle.client, {
            chainId: midnightChainId,
            adapter,
            vault: '0x1234' as Address,
          }),
      ).toThrow(
        expect.objectContaining({
          constructor: MidnightCalldataEncodingError,
          input: 'vault',
        }),
      );
    });

    test('error: MidnightAdapterZeroAddressError when vault is the zero address', () => {
      const handle = createMockClient(base);

      expect(
        () =>
          new MorphoVaultV2MidnightAdapter(handle.client, {
            chainId: midnightChainId,
            adapter,
            vault: zeroAddress,
          }),
      ).toThrow(
        expect.objectContaining({
          constructor: MidnightAdapterZeroAddressError,
          field: 'vault',
        }),
      );
    });
  });

  test('compatibility: /unaudited builds both orders without snapshots or prior reads', async () => {
    const handle = mockAdapter({ sender: true, bundle: true });
    const config = { chainId: midnightChainId, adapter, vault };
    const entity = new legacy.MorphoVaultV2MidnightAdapter(handle.client, config);
    const senderParams = { now: 1n, userAddress: sender };
    const sell = entity.sell({ ...sellParams, ...senderParams });
    const buy = entity.buy({ ...buyParams, ...senderParams });
    const sellTx = legacy.midnightAdapterSell({ ...sellParams, ...config });
    const buyTx = legacy.midnightAdapterBuy({ ...buyParams, ...config });
    expect(sell.buildTx()).toStrictEqual(sellTx);
    expect(buy.buildTx()).toStrictEqual(buyTx);
    expect(reads(handle)).toEqual([]);
    expect(await sell.buildCheckedTx()).toBe(sell.buildTx());
    expect(await buy.buildCheckedTx()).toBe(buy.buildTx());
    expect(sellTx).toStrictEqual(
      midnightAdapterSell({ ...sellParams, ...config, parentVault: vault }),
    );
    expect(buyTx).toStrictEqual(
      midnightAdapterBuy({ ...buyParams, ...config, parentVault: vault, continuousFee: 7n }),
    );
  });

  test('compatibility: /unaudited rejects mismatched snapshots and cheap offers', () => {
    const config = { chainId: midnightChainId, adapter, vault };
    expect(() =>
      legacy.midnightAdapterSell({ ...sellParams, ...config, parentVault: otherVault }),
    ).toThrow(MidnightAdapterVaultMismatchError);
    expect(() =>
      legacy.midnightAdapterBuy({ ...buyParams, ...config, parentVault: otherVault }),
    ).toThrow(MidnightAdapterVaultMismatchError);
    expect(() => legacy.midnightAdapterBuy({ ...buyParams, ...config, continuousFee: 8n })).toThrow(
      MidnightContinuousFeeAboveMaxError,
    );
    expect(() =>
      legacy.midnightAdapterSell({
        ...sellParams,
        ...config,
        takeableOffers: [
          ...sellParams.takeableOffers,
          midnightApiTake({ buy: true, tick: lowTick }),
        ],
      }),
    ).toThrow(MidnightAdapterOfferBelowMinPriceError);
  });

  describe.each(orders)('$name', (kind) => {
    const { place, build, adapterReads, capacityReads, balanceReads } = kind;
    test("default: getRequirements checks the sender, bundle and adapter roles and buildCheckedTx returns the pure builder's transaction", async () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      const order = place(entityOn(handle));

      expect(handle.request).not.toHaveBeenCalled();
      const tx = await order.buildCheckedTx();
      expect(reads(handle)).toStrictEqual([
        'eth_chainId',
        'eth_blockNumber',
        `eth_getCode(${bundle})`,
        'parentVault()',
        `isAllocator(${sender})`,
        `isAllocator(${bundle})`,
        ...adapterReads,
        ...capacityReads,
        ...balanceReads,
      ]);

      expect(tx).toStrictEqual(build());
      expect(Object.isFrozen(tx)).toBe(true);
      expect(Object.isFrozen(tx.action.args)).toBe(true);
      expect(handle.request).toHaveBeenCalledTimes(
        6 + adapterReads.length + capacityReads.length + balanceReads.length,
      );
    });

    test('behavior: every state read is pinned to one block number fetched once per call', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const order = place(entityOn(handle));

      await order.getRequirements();
      await order.getRequirements();

      expect(reads(handle).filter((read) => read === 'eth_blockNumber')).toHaveLength(2);
      const blocks = callBlocks(handle);
      expect(blocks).toHaveLength(
        2 * (4 + adapterReads.length + capacityReads.length + balanceReads.length),
      );
      expect(new Set(blocks)).toStrictEqual(new Set([`0x${block.toString(16)}`]));
    });

    test('error: MidnightAdapterVaultMismatchError before any role read when the adapter belongs to another vault', async () => {
      const handle = mockAdapter({
        sender: true,
        bundle: true,
        parentVault: otherVault,
      });

      const failure = await place(entityOn(handle))
        .getRequirements()
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MidnightAdapterVaultMismatchError);
      expect(failure).toMatchObject({
        name: 'MidnightAdapterVaultMismatchError',
        adapter,
        expected: vault,
        actual: otherVault,
        chainId: midnightChainId,
      });
      expect(reads(handle)).toStrictEqual([
        'eth_chainId',
        'eth_blockNumber',
        `eth_getCode(${bundle})`,
        'parentVault()',
      ]);
    });

    test('behavior: the vault match ignores address case', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const entity = new MorphoVaultV2MidnightAdapter(handle.client, {
        chainId: midnightChainId,
        adapter,
        vault: vault.toLowerCase() as Address,
      });

      await expect(place(entity).getRequirements()).resolves.toStrictEqual([]);
    });

    test('behavior: extra or later-changed constructor fields cannot change the order or the vault it checks', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const params = {
        chainId: midnightChainId,
        adapter,
        vault,
        target: { type: 'units', units: 1n, maxUnfilledUnits: 0n, minSellerPrice: price },
        funding: { type: 'midnightMarket', market: midnightMarket },
        deadline: 1n,
      };
      const entity = new MorphoVaultV2MidnightAdapter(handle.client, params);
      const order = place(entity);
      params.adapter = vault;
      params.vault = otherVault;

      await expect(order.getRequirements()).resolves.toStrictEqual([]);
      expect(await order.buildCheckedTx()).toStrictEqual(build());
      expect(reads(handle)).toContain('parentVault()');
    });

    test('behavior: only buildCheckedTx releases the transaction and rechecks on every call', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const order = place(entityOn(handle));
      expect(order).not.toHaveProperty('buildTx');
      await expect(order.buildCheckedTx()).resolves.toStrictEqual(build());
      await expect(order.buildCheckedTx()).resolves.toStrictEqual(build());
      expect(reads(handle).filter((read) => read === 'parentVault()')).toHaveLength(2);
    });

    test("error: buildCheckedTx rejects with the failed check's error", async () => {
      await expect(
        place(
          entityOn(mockAdapter({ sender: true, bundle: true, parentVault: otherVault })),
        ).buildCheckedTx(),
      ).rejects.toBeInstanceOf(MidnightAdapterVaultMismatchError);
    });

    test('error: MidnightAdapterSenderNotAllocatorError when the sender is not an allocator', async () => {
      const failure = await place(entityOn(mockAdapter({ sender: false, bundle: true })))
        .getRequirements()
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MidnightAdapterSenderNotAllocatorError);
      expect(failure).toMatchObject({
        name: 'MidnightAdapterSenderNotAllocatorError',
        vault,
        account: sender,
        chainId: midnightChainId,
      });
    });

    test('error: MidnightAdapterBundleNotAllocatorError when the bundle is not an allocator', async () => {
      const failure = await place(entityOn(mockAdapter({ sender: true, bundle: false })))
        .getRequirements()
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MidnightAdapterBundleNotAllocatorError);
      expect(failure).toMatchObject({
        name: 'MidnightAdapterBundleNotAllocatorError',
        vault,
        account: bundle,
        chainId: midnightChainId,
      });
    });

    test('behavior: the sender error comes before a failed bundle or adapter role read', async () => {
      const handle = mockAdapter({ sender: false, bundle: true });
      const fallback = handle.request.getMockImplementation()!;
      handle.request.mockImplementation(async (call) => {
        const [tx] = (call.params ?? []) as [{ to?: Address; data?: Hex }];
        if (call.method === 'eth_call' && isAddressEqual(tx.to!, vault)) {
          const { args } = decodeFunctionData({
            abi: vaultV2Abi,
            data: tx.data!,
          });
          if (!isAddressEqual(args[0] as Address, sender)) {
            throw new Error('role read reverted');
          }
        }
        return fallback(call);
      });

      await expect(place(entityOn(handle)).getRequirements()).rejects.toBeInstanceOf(
        MidnightAdapterSenderNotAllocatorError,
      );
    });

    test('behavior: a failed role read rejects with its own error once the earlier roles pass', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const fallback = handle.request.getMockImplementation()!;
      handle.request.mockImplementation(async (call) => {
        const [tx] = (call.params ?? []) as [{ to?: Address; data?: Hex }];
        if (
          call.method === 'eth_call' &&
          isAddressEqual(tx.to!, vault) &&
          isAddressEqual(
            decodeFunctionData({ abi: vaultV2Abi, data: tx.data! }).args[0] as Address,
            bundle,
          )
        ) {
          throw new Error('bundle role read reverted');
        }
        return fallback(call);
      });

      await expect(place(entityOn(handle)).getRequirements()).rejects.toThrow(
        'bundle role read reverted',
      );
    });

    test('behavior: the sender error comes first when neither is an allocator', async () => {
      await expect(
        place(
          entityOn(mockAdapter({ sender: false, bundle: false, adapter: false })),
        ).getRequirements(),
      ).rejects.toBeInstanceOf(MidnightAdapterSenderNotAllocatorError);
    });

    test('error: MidnightAdapterNotAllocatorError when the adapter has no role', async () => {
      const failure = await place(
        entityOn(mockAdapter({ sender: true, bundle: true, adapter: false })),
      )
        .getRequirements()
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MidnightAdapterNotAllocatorError);
      expect(failure).toMatchObject({
        name: 'MidnightAdapterNotAllocatorError',
        vault,
        account: adapter,
        chainId: midnightChainId,
      });
    });

    test('behavior: the bundle error comes before the adapter error', async () => {
      await expect(
        place(
          entityOn(mockAdapter({ sender: true, bundle: false, adapter: false })),
        ).getRequirements(),
      ).rejects.toBeInstanceOf(MidnightAdapterBundleNotAllocatorError);
    });

    test('error: MidnightCalldataEncodingError before any RPC call when userAddress is malformed', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() => place(entityOn(handle), { userAddress: '0x1234' as Address })).toThrow(
        expect.objectContaining({
          constructor: MidnightCalldataEncodingError,
          input: 'userAddress',
        }),
      );
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('error: MidnightAdapterZeroAddressError before any RPC call when userAddress is the zero address', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() => place(entityOn(handle), { userAddress: zeroAddress })).toThrow(
        expect.objectContaining({
          constructor: MidnightAdapterZeroAddressError,
          field: 'userAddress',
        }),
      );
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('error: UnknownAddressError before any RPC call when the chain has no registered bundle', () => {
      const handle = createMockClient(xLayer);
      const entity = new MorphoVaultV2MidnightAdapter(handle.client, {
        chainId: ChainId.XLayerMainnet,
        adapter,
        vault,
      });

      expect(() => place(entity)).toThrow(UnknownAddressError);
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('error: ChainIdMismatchError before any RPC call when the client declares another chain', () => {
      const handle = createMockClient(mainnet);
      const entity = new MorphoVaultV2MidnightAdapter(handle.client, {
        chainId: midnightChainId,
        adapter,
        vault,
      });

      expect(() => place(entity)).toThrow(ChainIdMismatchError);
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('error: ChainIdMismatchError from getRequirements before any state read when the RPC serves another chain', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      handle.request.mockImplementation(async ({ method }) => {
        if (method === 'eth_chainId') return `0x${mainnet.id.toString(16)}`;
        throw new Error(`unexpected ${method}`);
      });

      await expect(place(entityOn(handle)).getRequirements()).rejects.toBeInstanceOf(
        ChainIdMismatchError,
      );
      expect(reads(handle)).toStrictEqual(['eth_chainId']);
    });

    test('behavior: the builder rejects invalid order fields before any RPC call', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() => place(entityOn(handle), { deadline: 0n })).toThrow(NonPositiveInputError);
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('error: MissingContractCodeError before any allocator read when the bundle has no code', async () => {
      const handle = mockAdapter({ sender: true, bundle: true }, '0x');

      const failure = await place(entityOn(handle))
        .getRequirements()
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MissingContractCodeError);
      expect(failure).toMatchObject({
        address: bundle,
        chainId: midnightChainId,
        role: 'bundles.midnightAdapterBundlesV1',
      });
      expect(reads(handle)).toStrictEqual([
        'eth_chainId',
        'eth_blockNumber',
        `eth_getCode(${bundle})`,
      ]);
      expect(callBlocks(handle)).toStrictEqual([`0x${block.toString(16)}`]);
    });

    test('error: ExpiredDeadlineError before any RPC call when the deadline is not after now', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() => place(entityOn(handle), { now: 600n })).toThrow(ExpiredDeadlineError);
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('behavior: accepts a deadline exactly MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS after now', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() =>
        place(entityOn(handle), {
          now: 1n,
          deadline: 1n + MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS,
        }),
      ).not.toThrow();
    });

    test('error: MidnightTakeDeadlineTooFarError before any RPC call when the deadline is more than an hour after now', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() =>
        place(entityOn(handle), {
          now: 1n,
          deadline: 2n + MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS,
        }),
      ).toThrow(MidnightTakeDeadlineTooFarError);
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('error: ExpiredDeadlineError from getRequirements before any RPC call when the deadline passes after creation', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const order = withChainTimestamp(599n, () => place(entityOn(handle), { now: undefined }));

      await expect(withChainTimestamp(600n, () => order.getRequirements())).rejects.toBeInstanceOf(
        ExpiredDeadlineError,
      );
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('behavior: getRequirements reuses a supplied now instead of the device clock', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const order = place(entityOn(handle), { now: 599n });

      await expect(withChainTimestamp(600n, () => order.getRequirements())).resolves.toStrictEqual(
        [],
      );
    });

    test('error: InvalidBigIntInputError before any RPC call when now is not a bigint', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() => place(entityOn(handle), { now: 1 as unknown as bigint })).toThrow(
        InvalidBigIntInputError,
      );
      expect(handle.request).not.toHaveBeenCalled();
    });
  });

  describe('sell', () => {
    const [{ place }] = orders;

    test.each(deniedRoles)(
      'behavior: the $denied role error comes before a credit read that would revert',
      async ({ denied, error }) => {
        const handle = rejectBalanceReads(
          mockAdapter({ sender: true, bundle: true, [denied]: false }),
        );

        await expect(place(entityOn(handle)).getRequirements()).rejects.toBeInstanceOf(error);
        expect(reads(handle)).not.toContain(`updatePositionView(${adapter})`);
      },
    );

    test('behavior: builds a sell whose offers have all expired, since repaid credit can fill it at par', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() => place(entityOn(handle), { now: 2_101n, deadline: 2_200n })).not.toThrow();
    });

    test('behavior: a sentinel adapter that is not an allocator passes', async () => {
      const handle = mockAdapter({
        sender: true,
        bundle: true,
        adapter: false,
        adapterSentinel: true,
      });

      await expect(place(entityOn(handle)).getRequirements()).resolves.toStrictEqual([]);
    });

    test("behavior: a sell without offers skips the adapter's roles", async () => {
      const handle = mockAdapter({
        sender: true,
        bundle: true,
        adapter: false,
      });

      await expect(
        entityOn(handle)
          .sell({
            ...sellParams,
            takeableOffers: [],
            now: 1n,
            userAddress: sender,
          })
          .getRequirements(),
      ).resolves.toStrictEqual([]);
      expect(reads(handle)).toStrictEqual([
        'eth_chainId',
        'eth_blockNumber',
        `eth_getCode(${bundle})`,
        'parentVault()',
        `isAllocator(${sender})`,
        `isAllocator(${bundle})`,
        `updatePositionView(${adapter})`,
        `withdrawable(${marketId})`,
      ]);
    });

    const sellWith = (
      handle: Handle,
      order: Pick<Parameters<MorphoVaultV2MidnightAdapter['sell']>[0], 'target' | 'takeableOffers'>,
    ) =>
      entityOn(handle).sell({
        ...sellParams,
        ...order,
        now: 1n,
        userAddress: sender,
      });

    test('error: MidnightAdapterInsufficientCreditError when the adapter has less credit than a units target', async () => {
      const failure = await place(
        entityOn(mockAdapter({ sender: true, bundle: true, credit: 999n })),
      )
        .getRequirements()
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MidnightAdapterInsufficientCreditError);
      expect(failure).toMatchObject({
        name: 'MidnightAdapterInsufficientCreditError',
        adapter,
        marketId,
        required: 1_000n,
        available: 999n,
        chainId: midnightChainId,
      });
    });

    test('behavior: credit equal to a units target passes', async () => {
      await expect(
        place(
          entityOn(mockAdapter({ sender: true, bundle: true, credit: 1_000n })),
        ).getRequirements(),
      ).resolves.toStrictEqual([]);
    });

    test.each([
      {
        name: 'a sell of all the credit needs any credit',
        target: { type: 'units', units: maxUint256, maxUnfilledUnits: 0n, minSellerPrice: price },
        required: 1n,
      },
      {
        name: 'a sell of all the credit needs more credit than the shortfall it accepts',
        target: { type: 'units', units: maxUint256, maxUnfilledUnits: 100n, minSellerPrice: price },
        required: 101n,
      },
      {
        name: 'a units target needs its units minus the accepted shortfall',
        target: { type: 'units', units: 1_000n, maxUnfilledUnits: 100n, minSellerPrice: price },
        required: 900n,
      },
      {
        name: 'an assets target needs credit for its assets minus the accepted shortfall, since a unit sells for at most one asset',
        target: { type: 'assets', assets: 1_000n, maxUnfilledAssets: 100n, minSellerPrice: price },
        required: 900n,
      },
    ] as const)(
      'behavior: $name and throws MidnightAdapterInsufficientCreditError below it',
      async ({ target, required }) => {
        await expect(
          sellWith(mockAdapter({ sender: true, bundle: true, credit: required }), {
            target,
            takeableOffers: sellParams.takeableOffers,
          }).getRequirements(),
        ).resolves.toStrictEqual([]);
        const failure = await sellWith(
          mockAdapter({ sender: true, bundle: true, credit: required - 1n }),
          { target, takeableOffers: sellParams.takeableOffers },
        )
          .getRequirements()
          .catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(MidnightAdapterInsufficientCreditError);
        expect(failure).toMatchObject({ required, available: required - 1n });
      },
    );

    test('[INV-17] error: MidnightAdapterPriceLimitTooLooseError when a sell of all the credit is priced on offers past that credit', async () => {
      const takeableOffers = [
        { ...midnightApiTake({ buy: true }), units: 1_000_000n },
        { ...midnightApiTake({ buy: true, tick: lowTick }), units: 1_000_000n },
      ];
      const sellAll = (credit: bigint) =>
        sellWith(mockAdapter({ sender: true, bundle: true, credit, withdrawable: 0n }), {
          target: {
            type: 'units',
            units: maxUint256,
            maxUnfilledUnits: 0n,
            minSellerPrice: 840_000_000_000_000_000n,
          },
          takeableOffers,
        }).getRequirements();

      await expect(sellAll(2_000_000n)).resolves.toStrictEqual([]);
      await expect(sellAll(1_000_000n)).rejects.toBeInstanceOf(
        MidnightAdapterPriceLimitTooLooseError,
      );
    });

    test('[INV-17] behavior: a sell of all the credit is priced on the offers it encodes, not on later edits to them', async () => {
      const [best, worst] = [
        { ...midnightApiTake({ buy: true }), units: 1_000_000n },
        { ...midnightApiTake({ buy: true, tick: lowTick }), units: 1_000_000n },
      ];
      const order = sellWith(
        mockAdapter({ sender: true, bundle: true, credit: 1_000_000n, withdrawable: 0n }),
        {
          target: {
            type: 'units',
            units: maxUint256,
            maxUnfilledUnits: 0n,
            minSellerPrice: 840_000_000_000_000_000n,
          },
          takeableOffers: [best, worst],
        },
      );
      Object.assign(best, { units: 1n });
      Object.assign(best.offer, { tick: lowTick });

      await expect(order.getRequirements()).rejects.toBeInstanceOf(
        MidnightAdapterPriceLimitTooLooseError,
      );
    });

    describe('[INV-17] price floor of the credit sold to offers', () => {
      const best = { ...midnightApiTake({ buy: true }), units: 1_000_000n };
      // About 0.85 per unit before the settlement fee, worst first.
      const takeableOffers = [
        { ...midnightApiTake({ buy: true, tick: lowTick }), units: 10_000_000n },
        { ...best, units: 100_000n },
      ];
      const minSellerPrice = 840_000_000_000_000_000n;
      const targets = [
        { type: 'units', units: 1_000_000n, maxUnfilledUnits: 0n },
        { type: 'units', units: maxUint256, maxUnfilledUnits: 0n },
        { type: 'assets', assets: 990_000n, maxUnfilledAssets: 0n },
      ] as const;
      const check = (
        roles: Partial<Roles>,
        target: MidnightAdapterSellParams['target'],
        offers = takeableOffers,
      ) =>
        sellWith(mockAdapter({ sender: true, bundle: true, credit: 1_000_000n, ...roles }), {
          target,
          takeableOffers: offers,
        }).getRequirements();

      test.each(targets)(
        'error: MidnightAdapterOfferBelowMinPriceError before any RPC call, so no later repayment can hide the offer ($type $units)',
        (target) => {
          const handle = mockAdapter({ sender: true, bundle: true, withdrawable: 0n });

          expect(() =>
            sellWith(handle, {
              target: { ...target, minSellerPrice: 950_000_000_000_000_000n },
              takeableOffers,
            }),
          ).toThrow(
            expect.objectContaining({
              constructor: MidnightAdapterOfferBelowMinPriceError,
              index: 0,
            }),
          );
          expect(handle.request).not.toHaveBeenCalled();
        },
      );

      test.each(targets)(
        'error: MidnightAdapterPriceLimitTooLooseError when the credit left after par needs only the best offers ($type $units)',
        async (target) => {
          const loose = { ...target, minSellerPrice };
          await expect(check({ withdrawable: 0n }, loose)).resolves.toEqual([]);

          const error = await check({ withdrawable: 900_000n }, loose).catch((cause) => cause);

          expect(error).toBeInstanceOf(MidnightAdapterPriceLimitTooLooseError);
          const { limit } = error as MidnightAdapterPriceLimitTooLooseError;
          // The builder prices the whole target, whose fill rounds differently.
          const accepted = limit + 10n ** 13n;
          await expect(
            check({ withdrawable: 900_000n }, { ...target, minSellerPrice: accepted }, [
              { ...best, units: 100_000n },
            ]),
          ).resolves.toEqual([]);
        },
      );

      test.each(targets)(
        'behavior: skips the check when par covers the order ($type $units)',
        async (target) => {
          await expect(
            check({ withdrawable: 1_000_000n }, { ...target, minSellerPrice }),
          ).resolves.toEqual([]);
        },
      );

      test('error: MidnightAdapterPriceLimitTooLooseError when the shortfall of a sell of all the credit lets it fill only the best offers', async () => {
        const all = { type: 'units', units: maxUint256, minSellerPrice } as const;

        await expect(
          check({ withdrawable: 0n }, { ...all, maxUnfilledUnits: 100_000n }),
        ).resolves.toEqual([]);
        await expect(
          check({ withdrawable: 0n }, { ...all, maxUnfilledUnits: 900_000n }),
        ).rejects.toBeInstanceOf(MidnightAdapterPriceLimitTooLooseError);
      });

      test('behavior: a units target above the credit passes when its offers hold no more than the credit', async () => {
        await expect(
          check(
            { withdrawable: 0n },
            {
              type: 'units',
              units: 1_100_000n,
              maxUnfilledUnits: 100_000n,
              minSellerPrice: 950_000_000_000_000_000n,
            },
            [{ ...midnightApiTake({ buy: true }), units: 1_000_000n }],
          ),
        ).resolves.toEqual([]);
      });

      test('error: MidnightAdapterInsufficientCreditError when a units target above the credit relies on its shortfall', async () => {
        const target = {
          type: 'units',
          units: 1_100_000n,
          maxUnfilledUnits: 200_000n,
          minSellerPrice: 950_000_000_000_000_000n,
        } as const;

        await expect(
          check({ withdrawable: 0n }, target, [
            { ...midnightApiTake({ buy: true }), units: 2_000_000n },
          ]),
        ).rejects.toMatchObject({
          constructor: MidnightAdapterInsufficientCreditError,
          required: 1_100_000n,
          available: 1_000_000n,
        });
      });
    });

    test.each([
      {
        name: 'a units target needs its units',
        target: sellParams.target,
        credit: 2_000n,
        required: 1_000n,
      },
      {
        name: 'an assets target needs its assets',
        target: { type: 'assets', assets: 1_000n, maxUnfilledAssets: 0n, minSellerPrice: price },
        credit: 2_000n,
        required: 1_000n,
      },
      {
        name: 'a sell of all the credit needs the whole credit',
        target: { type: 'units', units: maxUint256, maxUnfilledUnits: 0n, minSellerPrice: price },
        credit: 1_500n,
        required: 1_500n,
      },
      {
        name: 'a sell of all the credit needs the whole credit minus the accepted shortfall',
        target: { type: 'units', units: maxUint256, maxUnfilledUnits: 200n, minSellerPrice: price },
        credit: 1_500n,
        required: 1_300n,
      },
    ] as const)(
      'behavior: without offers, $name withdrawable at par, or throws MidnightAdapterInsufficientParLiquidityError',
      async ({ target, credit, required }) => {
        const roles = { sender: true, bundle: true, credit } as const;
        await expect(
          sellWith(mockAdapter({ ...roles, withdrawable: required }), {
            target,
            takeableOffers: [],
          }).getRequirements(),
        ).resolves.toStrictEqual([]);
        const failure = await sellWith(mockAdapter({ ...roles, withdrawable: required - 1n }), {
          target,
          takeableOffers: [],
        })
          .getRequirements()
          .catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(MidnightAdapterInsufficientParLiquidityError);
        expect(failure).toMatchObject({
          name: 'MidnightAdapterInsufficientParLiquidityError',
          adapter,
          marketId,
          required,
          available: required - 1n,
          chainId: midnightChainId,
        });
      },
    );

    test('behavior: a sell without offers reads par liquidity only once its credit suffices', async () => {
      const handle = mockAdapter({ sender: true, bundle: true, credit: 999n });
      const fallback = handle.request.getMockImplementation()!;
      handle.request.mockImplementation(async (call) => {
        const [tx] = (call.params ?? []) as [{ to?: Address; data?: Hex }];
        if (
          call.method === 'eth_call' &&
          isAddressEqual(tx.to!, midnight) &&
          decodeFunctionData({ abi: midnightAbi, data: tx.data! }).functionName === 'withdrawable'
        ) {
          throw new Error('withdrawable read reverted');
        }
        return fallback(call);
      });

      await expect(
        sellWith(handle, {
          target: sellParams.target,
          takeableOffers: [],
        }).getRequirements(),
      ).rejects.toBeInstanceOf(MidnightAdapterInsufficientCreditError);
      expect(reads(handle)).not.toContain(`withdrawable(${marketId})`);
    });

    test('behavior: a sell with offers reads par liquidity but does not need it', async () => {
      const handle = mockAdapter({
        sender: true,
        bundle: true,
        withdrawable: 0n,
      });

      await expect(place(entityOn(handle)).getRequirements()).resolves.toStrictEqual([]);
      expect(reads(handle)).toContain(`withdrawable(${marketId})`);
    });

    test('error: MidnightAdapterInsufficientCreditError for a sell without offers and no credit, before par liquidity', async () => {
      await expect(
        sellWith(
          mockAdapter({
            sender: true,
            bundle: true,
            adapter: false,
            credit: 0n,
            withdrawable: 0n,
          }),
          { target: sellParams.target, takeableOffers: [] },
        ).getRequirements(),
      ).rejects.toBeInstanceOf(MidnightAdapterInsufficientCreditError);
    });

    test('behavior: the adapter role error comes before the credit error', async () => {
      await expect(
        place(
          entityOn(
            mockAdapter({
              sender: true,
              bundle: true,
              adapter: false,
              credit: 0n,
            }),
          ),
        ).getRequirements(),
      ).rejects.toBeInstanceOf(MidnightAdapterNotAllocatorError);
    });
  });

  describe('buy', () => {
    describe('[INV-17] continuous fee ceiling', () => {
      const buyWith = (roles: Partial<Roles>, maxContinuousFee: bigint) =>
        entityOn(mockAdapter({ sender: true, bundle: true, ...roles })).buy({
          ...buyParams,
          maxContinuousFee,
          now: 1n,
          userAddress: sender,
        });

      test.each([
        { name: 'a zero fee', roles: { continuousFee: 0 }, ceiling: 0n },
        { name: '10% above the fee', roles: { continuousFee: 100 }, ceiling: 110n },
        {
          name: 'the default fee of a market not created yet',
          roles: { tickSpacing: 0, continuousFee: 0, defaultContinuousFee: 100 },
          ceiling: 100n,
        },
      ])('behavior: accepts $name', async ({ roles, ceiling }) => {
        await expect(buyWith(roles, ceiling).getRequirements()).resolves.toEqual([]);
      });

      test.each([
        { name: 'any ceiling over a zero fee', roles: { continuousFee: 0 }, ceiling: 1n },
        { name: 'more than 10% over the fee', roles: { continuousFee: 100 }, ceiling: 111n },
        { name: 'an unlimited ceiling', roles: { continuousFee: 100 }, ceiling: maxUint256 },
      ])(
        'error: MidnightContinuousFeeCeilingTooLooseError for $name',
        async ({ roles, ceiling }) => {
          await expect(buyWith(roles, ceiling).getRequirements()).rejects.toBeInstanceOf(
            MidnightContinuousFeeCeilingTooLooseError,
          );
        },
      );

      test('error: MidnightContinuousFeeAboveMaxError when the ceiling is below the fee', async () => {
        await expect(buyWith({ continuousFee: 100 }, 99n).getRequirements()).rejects.toBeInstanceOf(
          MidnightContinuousFeeAboveMaxError,
        );
      });
    });

    const [, { place }] = orders;

    test('error: MidnightAdapterNotAllocatorError when the adapter is only a sentinel', async () => {
      const handle = mockAdapter({
        sender: true,
        bundle: true,
        adapter: false,
        adapterSentinel: true,
      });

      await expect(place(entityOn(handle)).getRequirements()).rejects.toBeInstanceOf(
        MidnightAdapterNotAllocatorError,
      );
      expect(reads(handle)).not.toContain(`isSentinel(${adapter})`);
    });

    const assetsBuy = (
      handle: Handle,
      funding: Parameters<MorphoVaultV2MidnightAdapter['buy']>[0]['funding'] = {
        type: 'idle',
      },
    ) =>
      entityOn(handle).buy({
        ...buyParams,
        target: {
          type: 'assets',
          assets: 1_100n,
          maxUnfilledAssets: 100n,
          maxBuyerPrice: 10n ** 18n,
        },
        funding,
        now: 1n,
        userAddress: sender,
      });

    test("error: MidnightAdapterInsufficientIdleError when an idle-funded assets target exceeds the vault's idle assets", async () => {
      const handle = mockAdapter({ sender: true, bundle: true, idle: 999n });

      const failure = await assetsBuy(handle)
        .getRequirements()
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MidnightAdapterInsufficientIdleError);
      expect(failure).toMatchObject({
        name: 'MidnightAdapterInsufficientIdleError',
        vault,
        token: loanToken,
        required: 1_000n,
        available: 999n,
        chainId: midnightChainId,
      });
      expect(reads(handle)).toContain(`balanceOf(${vault})`);
    });

    test.each(deniedRoles)(
      'behavior: the $denied role error comes before an idle balance read that would revert',
      async ({ denied, error }) => {
        const handle = rejectBalanceReads(
          mockAdapter({ sender: true, bundle: true, [denied]: false }),
        );

        await expect(assetsBuy(handle).getRequirements()).rejects.toBeInstanceOf(error);
        expect(reads(handle)).not.toContain(`balanceOf(${vault})`);
      },
    );

    test('behavior: idle assets equal to an idle-funded assets target pass', async () => {
      await expect(
        assetsBuy(mockAdapter({ sender: true, bundle: true, idle: 1_000n })).getRequirements(),
      ).resolves.toStrictEqual([]);
    });

    test('error: MidnightAdapterTooManyMarketsError when a buy enters a new market at maxMarkets', async () => {
      const handle = mockAdapter({
        sender: true,
        bundle: true,
        markets: 3n,
        maxMarkets: 3n,
        idle: 0n,
      });

      const failure = await assetsBuy(handle)
        .getRequirements()
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MidnightAdapterTooManyMarketsError);
      expect(failure).toMatchObject({
        name: 'MidnightAdapterTooManyMarketsError',
        adapter,
        marketId,
        markets: 3n,
        maxMarkets: 3n,
        chainId: midnightChainId,
      });
      // The capacity error comes before the idle balance read.
      expect(reads(handle)).not.toContain(`balanceOf(${vault})`);
    });

    test('error: MidnightAdapterTooManyMarketsError for a new adapter whose maxMarkets is still 0', async () => {
      await expect(
        place(
          entityOn(mockAdapter({ sender: true, bundle: true, maxMarkets: 0n })),
        ).getRequirements(),
      ).rejects.toBeInstanceOf(MidnightAdapterTooManyMarketsError);
    });

    test('behavior: a buy in a market the adapter already holds passes at maxMarkets', async () => {
      await expect(
        place(
          entityOn(
            mockAdapter({
              sender: true,
              bundle: true,
              heldNetCredit: 1n,
              markets: 3n,
              maxMarkets: 3n,
            }),
          ),
        ).getRequirements(),
      ).resolves.toStrictEqual([]);
    });

    test('behavior: a buy entering a new market passes below maxMarkets', async () => {
      await expect(
        place(
          entityOn(mockAdapter({ sender: true, bundle: true, markets: 2n, maxMarkets: 3n })),
        ).getRequirements(),
      ).resolves.toStrictEqual([]);
    });

    test('behavior: the adapter role error comes before the market capacity error', async () => {
      await expect(
        place(
          entityOn(mockAdapter({ sender: true, bundle: true, adapter: false, maxMarkets: 0n })),
        ).getRequirements(),
      ).rejects.toBeInstanceOf(MidnightAdapterNotAllocatorError);
    });

    test('behavior: the adapter role error comes before the idle error', async () => {
      await expect(
        assetsBuy(
          mockAdapter({ sender: true, bundle: true, adapter: false, idle: 0n }),
        ).getRequirements(),
      ).rejects.toBeInstanceOf(MidnightAdapterNotAllocatorError);
    });

    test('behavior: an assets target funded elsewhere and a units target read no idle balance', async () => {
      const funded = mockAdapter({ sender: true, bundle: true, idle: 0n });
      const units = mockAdapter({ sender: true, bundle: true, idle: 0n });

      await expect(
        assetsBuy(funded, {
          type: 'morphoVaultV1Adapter',
          adapter: otherVault,
        }).getRequirements(),
      ).resolves.toStrictEqual([]);
      await expect(place(entityOn(units)).getRequirements()).resolves.toStrictEqual([]);
      expect(reads(funded)).not.toContain(`balanceOf(${vault})`);
      expect(reads(units)).not.toContain(`balanceOf(${vault})`);
    });

    test('behavior: accepts an expired offer followed by a live one, at creation and in getRequirements', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const order = entityOn(handle).buy({
        ...buyParams,
        takeableOffers: [
          midnightApiTake({ buy: false, expiry: 2_050n }),
          midnightApiTake({ buy: false }),
        ],
        now: 2_075n,
        deadline: 2_200n,
        userAddress: sender,
      });

      await expect(order.getRequirements()).resolves.toStrictEqual([]);
    });

    test('behavior: accepts an offer that expires exactly at now', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      expect(() => place(entityOn(handle), { now: 2_100n, deadline: 2_200n })).not.toThrow();
    });

    test('error: MidnightTakeableOffersNotFillableError before any RPC call when every offer has expired', () => {
      const handle = mockAdapter({ sender: true, bundle: true });

      const error = (() => {
        try {
          place(entityOn(handle), { now: 2_101n, deadline: 2_200n });
        } catch (thrown) {
          return thrown;
        }
      })();
      expect(error).toBeInstanceOf(MidnightTakeableOffersNotFillableError);
      expect((error as MidnightTakeableOffersNotFillableError).offers).toStrictEqual([
        { index: 0, reason: 'expired' },
      ]);
      expect(handle.request).not.toHaveBeenCalled();
    });

    test('error: MidnightTakeableOffersNotFillableError from getRequirements before any RPC call when every offer expires after creation', async () => {
      const handle = mockAdapter({ sender: true, bundle: true });
      const order = withChainTimestamp(2_100n, () =>
        place(entityOn(handle), { now: undefined, deadline: 2_200n }),
      );

      await expect(
        withChainTimestamp(2_101n, () => order.getRequirements()),
      ).rejects.toBeInstanceOf(MidnightTakeableOffersNotFillableError);
      expect(handle.request).not.toHaveBeenCalled();
    });
  });
});
