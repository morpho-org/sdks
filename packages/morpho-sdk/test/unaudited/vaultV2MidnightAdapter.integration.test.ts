import { midnightAdapterAbi, vaultV2Abi } from '@morpho-org/morpho-sdk/abis';
import { midnightAbi, midnightEventsAbi } from '@morpho-org/morpho-sdk/midnight/abis';
import { MAX_TICK } from '@morpho-org/morpho-sdk/midnight/constants';
import { Offer, Tree } from '@morpho-org/morpho-sdk/midnight/entities';
import { MarketUtils } from '@morpho-org/morpho-sdk/midnight/utils';
import {
  MidnightAdapterBundleNotAllocatorError,
  MidnightAdapterInsufficientCreditError,
  MidnightAdapterInsufficientIdleError,
  MidnightAdapterInsufficientParLiquidityError,
  MidnightAdapterNotAllocatorError,
  MidnightAdapterSenderNotAllocatorError,
  MidnightAdapterTooManyMarketsError,
  MidnightAdapterVaultMismatchError,
  MorphoVaultV2MidnightAdapter,
  midnightAdapterBuy,
} from '@morpho-org/morpho-sdk/unaudited';
import { wrapE2eNative } from '@morpho-org/morpho-test';
import {
  createE2eMidnightMarket,
  E2E_MIDNIGHT_WALLETS,
  fundE2eMidnightWallets,
  getE2eTakeableOffers,
  postE2eSetterTree,
} from '@morpho-org/morpho-test/midnight';
import {
  etchMidnightAdapterBundle,
  registerMidnightAdapterBundlesV1,
  setMidnightAdapterBundleAllocator,
} from '@morpho-org/morpho-test/midnightAdapterBundle';
import { getChainAddress, Time } from '@morpho-org/morpho-ts';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import {
  BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  createVaultV2MidnightAdapterFixture,
} from '@morpho-org/test/midnight';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  encodeFunctionData,
  erc20Abi,
  type Hex,
  maxUint256,
  parseEther,
  parseEventLogs,
  toFunctionSelector,
  zeroAddress,
  zeroHash,
} from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  redactForkUrl: true,
});
const bundle: Address = '0x0000000000000000000000000000000000090000';
const units = parseEther('1');
const bought = units / 4n;
const { A: borrower, B: lender } = E2E_MIDNIGHT_WALLETS;
registerMidnightAdapterBundlesV1(base.id, bundle);

/**
 * Creates a Vault V2 with one MidnightAdapter, idle assets and the etched bundle, and a borrower offer on the adapter's
 * market. The client's account is the vault's curator and an allocator; the bundle is one only when asked.
 */
async function fixture(
  client: AnvilTestClient<typeof base>,
  { bundleIsAllocator }: { readonly bundleIsAllocator: boolean },
) {
  const fork = client as AnvilTestClient;
  const { params: market } = await createE2eMidnightMarket(fork, base.id, {
    maturity: (await client.timestamp()) + Time.s.from.d(30n),
  });
  const { vault, adapters } = await createVaultV2MidnightAdapterFixture({
    client,
    asset: market.loanToken,
    salts: [zeroHash],
    markets: [market],
  });
  const adapter = adapters[0]!.address;
  await etchMidnightAdapterBundle(fork, bundle);
  if (bundleIsAllocator) {
    await setMidnightAdapterBundleAllocator({ client: fork, vault, bundle });
  }

  await wrapE2eNative(fork, { wNative: market.loanToken, amount: units });
  await client.approve({ address: market.loanToken, args: [vault, units] });
  await client.writeContract({
    address: vault,
    abi: vaultV2Abi,
    functionName: 'deposit',
    args: [units, client.account.address],
  });
  await fundE2eMidnightWallets(fork, {
    market,
    wallets: {
      A: { collateralAssets: 4n * units, loanAssets: units },
      B: { loanAssets: units },
    },
    approve: market.midnight,
  });
  await client.writeContract({
    account: borrower,
    address: market.midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [MarketUtils.toStruct(market), 0n, 4n * units, borrower],
  });
  const tree = Tree.create([
    Offer.create({
      market,
      maker: borrower,
      buy: false,
      expiry: market.maturity,
      tick: 5_000n,
      maxUnits: units,
      ratifier: getChainAddress(base.id, 'setterRatifier'),
    }),
  ]);
  await postE2eSetterTree(fork, { chainId: base.id, maker: borrower, tree });
  const now = await client.timestamp();
  const order = {
    market,
    target: { type: 'units', units: bought, maxBuyerAssets: bought },
    funding: { type: 'idle' },
    takeableOffers: getE2eTakeableOffers({ tree, units }).map((offer) => ({
      ...offer,
      units: bought,
    })),
    maxContinuousFee: 0n,
    deadline: now + 600n,
  } as const;
  const midnightAdapter = new MorphoVaultV2MidnightAdapter(client, {
    chainId: base.id,
    adapter,
    vault,
  });
  return { vault, adapter, market, now, order, midnightAdapter };
}

/** Submits and executes a timelocked curator call on the vault. */
async function curate(
  client: AnvilTestClient<typeof base>,
  { vault, data }: { readonly vault: Address; readonly data: Hex },
) {
  await client.writeContract({
    address: vault,
    abi: vaultV2Abi,
    functionName: 'submit',
    args: [data],
  });
  await client.waitForTransactionReceipt({
    hash: await client.sendTransaction({ to: vault, data }),
  });
}

describe('MorphoVaultV2MidnightAdapter on Base', () => {
  test("default: the sender, bundle and adapter roles pass, and buildTx returns the pure builder's transaction, which executes", async ({
    client,
  }) => {
    const { vault, adapter, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    const handle = midnightAdapter.buy({
      ...order,
      now,
      userAddress: client.account.address,
    });

    await expect(handle.getRequirements()).resolves.toStrictEqual([]);
    const tx = handle.buildTx();
    expect(tx).toStrictEqual(midnightAdapterBuy({ ...order, chainId: base.id, vault, adapter }));

    const hash = await client.sendTransaction({
      to: tx.to,
      data: tx.data,
      value: tx.value,
    });
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe('success');
  });

  test('error: MidnightAdapterSenderNotAllocatorError when the sender is not an allocator of the vault', async ({
    client,
  }) => {
    const { vault, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });

    const failure = await midnightAdapter
      .buy({ ...order, now, userAddress: borrower })
      .getRequirements()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MidnightAdapterSenderNotAllocatorError);
    expect(failure).toMatchObject({
      vault,
      account: borrower,
      chainId: base.id,
    });
  });

  test('error: MidnightAdapterBundleNotAllocatorError when the bundle is not an allocator of the vault', async ({
    client,
  }) => {
    const { vault, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: false,
    });

    const failure = await midnightAdapter
      .buy({ ...order, now, userAddress: client.account.address })
      .getRequirements()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MidnightAdapterBundleNotAllocatorError);
    expect(failure).toMatchObject({ vault, account: bundle, chainId: base.id });
  });

  test('error: MidnightAdapterNotAllocatorError when the adapter is not an allocator of the vault', async ({
    client,
  }) => {
    const { vault, adapter, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    await curate(client, {
      vault,
      data: encodeFunctionData({
        abi: vaultV2Abi,
        functionName: 'setIsAllocator',
        args: [adapter, false],
      }),
    });

    const failure = await midnightAdapter
      .buy({ ...order, now, userAddress: client.account.address })
      .getRequirements()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MidnightAdapterNotAllocatorError);
    expect(failure).toMatchObject({
      vault,
      account: adapter,
      chainId: base.id,
    });
  });

  test("error: MidnightAdapterVaultMismatchError when the entity names another vault than the adapter's parent", async ({
    client,
  }) => {
    const { vault, adapter, now, order } = await fixture(client, {
      bundleIsAllocator: true,
    });

    const failure = await new MorphoVaultV2MidnightAdapter(client, {
      chainId: base.id,
      adapter,
      vault: lender,
    })
      .buy({ ...order, now, userAddress: client.account.address })
      .getRequirements()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MidnightAdapterVaultMismatchError);
    expect(failure).toMatchObject({
      adapter,
      expected: lender,
      actual: vault,
      chainId: base.id,
    });
  });

  test("error: MidnightAdapterInsufficientIdleError when an idle-funded buy of exact assets exceeds the vault's idle balance", async ({
    client,
  }) => {
    const { vault, market, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    const idle = await client.readContract({
      address: market.loanToken,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [vault],
    });
    const buy = (assets: bigint) =>
      midnightAdapter.buy({
        ...order,
        target: { type: 'assets', assets, minUnits: assets },
        now,
        userAddress: client.account.address,
      });

    await expect(buy(idle).getRequirements()).resolves.toStrictEqual([]);
    const failure = await buy(idle + 1n)
      .getRequirements()
      .catch((error: unknown) => error);

    expect(idle).toBeGreaterThan(0n);
    expect(failure).toBeInstanceOf(MidnightAdapterInsufficientIdleError);
    expect(failure).toMatchObject({
      vault,
      token: market.loanToken,
      required: idle + 1n,
      available: idle,
      chainId: base.id,
    });
  });

  test("error: MidnightAdapterTooManyMarketsError when the buy enters a new market at the adapter's maxMarkets, as the adapter would revert", async ({
    client,
  }) => {
    const { adapter, market, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    const setMaxMarkets = async (
      functionName: 'decreaseMaxMarkets' | 'increaseMaxMarkets',
      value: bigint,
    ) => {
      const data = encodeFunctionData({ abi: midnightAdapterAbi, functionName, args: [value] });
      await client.writeContract({
        address: adapter,
        abi: midnightAdapterAbi,
        functionName: 'submit',
        args: [data],
      });
      await client.waitForTransactionReceipt({
        hash: await client.sendTransaction({ to: adapter, data }),
      });
    };
    await setMaxMarkets('decreaseMaxMarkets', 0n);
    const handle = midnightAdapter.buy({ ...order, now, userAddress: client.account.address });

    const failure = await handle.getRequirements().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MidnightAdapterTooManyMarketsError);
    expect(failure).toMatchObject({
      adapter,
      marketId: MarketUtils.toId(market),
      markets: 0n,
      maxMarkets: 0n,
      chainId: base.id,
    });
    const tx = handle.buildTx();
    // The bundle skips the offer whose take reverts with TooManyMarkets, then reverts with OutOfOffers, which hides
    // the cause; the preflight names it.
    await expect(
      client.call({ account: client.account, to: tx.to, data: tx.data, value: tx.value }),
    ).rejects.toThrow(toFunctionSelector('OutOfOffers()'));

    await setMaxMarkets('increaseMaxMarkets', 1n);
    await expect(handle.getRequirements()).resolves.toStrictEqual([]);
    const receipt = await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: tx.to, data: tx.data, value: tx.value }),
    });
    expect(receipt.status).toBe('success');
  });

  test("error: MidnightAdapterInsufficientCreditError when a sell targets more than the adapter's credit, MidnightAdapterInsufficientParLiquidityError while it is lent out, and a par-only sell of repaid credit passes and executes", async ({
    client,
  }) => {
    const { vault, adapter, market, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    const userAddress = client.account.address;
    const marketStruct = MarketUtils.toStruct(market);
    const marketId = MarketUtils.toId(market);
    const sellNow = await client.timestamp();
    const sell = (sold: bigint) =>
      midnightAdapter.sell({
        market,
        target: { type: 'units', units: sold, minSellerAssets: 1n },
        takeableOffers: [],
        deadline: sellNow + 600n,
        now: sellNow,
        userAddress,
      });
    const failure = await sell(1n)
      .getRequirements()
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MidnightAdapterInsufficientCreditError);
    expect(failure).toMatchObject({
      adapter,
      marketId,
      required: 1n,
      available: 0n,
      chainId: base.id,
    });
    // A unit sells for at most one asset, so an assets target needs that much credit.
    await expect(
      midnightAdapter
        .sell({
          market,
          target: { type: 'assets', assets: 5n, maxUnits: 10n },
          takeableOffers: [],
          deadline: sellNow + 600n,
          now: sellNow,
          userAddress,
        })
        .getRequirements(),
    ).rejects.toMatchObject({
      constructor: MidnightAdapterInsufficientCreditError,
      required: 5n,
      available: 0n,
    });

    const buyTx = midnightAdapter.buy({ ...order, now, userAddress }).buildTx();
    await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: buyTx.to, data: buyTx.data }),
    });
    // Before the borrower repays, the bought credit is lent out, so a par-only sell of it cannot withdraw it.
    const withdrawable = await client.readContract({
      address: market.midnight,
      abi: midnightAbi,
      functionName: 'withdrawable',
      args: [marketId],
    });
    expect(withdrawable).toBeLessThan(bought);
    await expect(sell(bought).getRequirements()).rejects.toMatchObject({
      constructor: MidnightAdapterInsufficientParLiquidityError,
      adapter,
      marketId,
      required: bought,
      available: withdrawable,
      chainId: base.id,
    });
    const illiquid = sell(bought).buildTx();
    await expect(client.call({ to: illiquid.to, data: illiquid.data })).rejects.toThrow();
    await client.writeContract({
      account: borrower,
      address: market.midnight,
      abi: midnightAbi,
      functionName: 'repay',
      args: [marketStruct, bought, borrower, zeroAddress, '0x'],
    });
    const [credit] = await client.readContract({
      address: market.midnight,
      abi: midnightAbi,
      functionName: 'updatePositionView',
      args: [marketStruct, marketId, adapter],
    });
    expect(credit).toBe(bought);

    await expect(sell(credit + 1n).getRequirements()).rejects.toMatchObject({
      constructor: MidnightAdapterInsufficientCreditError,
      required: credit + 1n,
      available: credit,
    });
    const handle = sell(credit);
    await expect(handle.getRequirements()).resolves.toStrictEqual([]);
    const idleBefore = await client.readContract({
      address: market.loanToken,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [vault],
    });
    const tx = handle.buildTx();
    const receipt = await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: tx.to, data: tx.data }),
    });
    expect(receipt.status).toBe('success');
    expect(
      await client.readContract({
        address: market.loanToken,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [vault],
      }),
    ).toBe(idleBefore + credit);
  });

  test('behavior: a sentinel-only adapter passes the sell preflight and its sell fills a lend offer', async ({
    client,
  }) => {
    const fork = client as AnvilTestClient;
    const { vault, adapter, market, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    const userAddress = client.account.address;
    const buyTx = midnightAdapter.buy({ ...order, now, userAddress }).buildTx();
    await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: buyTx.to, data: buyTx.data }),
    });
    await curate(client, {
      vault,
      data: encodeFunctionData({
        abi: vaultV2Abi,
        functionName: 'setIsAllocator',
        args: [adapter, false],
      }),
    });
    await curate(client, {
      vault,
      data: encodeFunctionData({
        abi: vaultV2Abi,
        functionName: 'setIsSentinel',
        args: [adapter, true],
      }),
    });
    const tree = Tree.create([
      Offer.create({
        market,
        maker: lender,
        buy: true,
        expiry: market.maturity,
        tick: MAX_TICK,
        maxUnits: units,
        ratifier: getChainAddress(base.id, 'setterRatifier'),
      }),
    ]);
    await postE2eSetterTree(fork, { chainId: base.id, maker: lender, tree });
    const sellNow = await client.timestamp();
    const handle = midnightAdapter.sell({
      market,
      target: { type: 'units', units: maxUint256, minSellerAssets: 1n },
      takeableOffers: getE2eTakeableOffers({ tree, units }),
      deadline: sellNow + 600n,
      now: sellNow,
      userAddress,
    });

    await expect(handle.getRequirements()).resolves.toStrictEqual([]);
    const tx = handle.buildTx();
    const receipt = await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: tx.to, data: tx.data }),
    });
    expect(receipt.status).toBe('success');
    expect(
      parseEventLogs({
        abi: midnightEventsAbi,
        eventName: 'Take',
        logs: receipt.logs,
      }),
    ).toMatchObject([
      {
        args: { id_: MarketUtils.toId(market), taker: adapter, maker: lender },
      },
    ]);
  });
});
