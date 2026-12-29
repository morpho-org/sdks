import {
  MidnightAdapterBundleNotAllocatorError,
  MidnightAdapterInsufficientCreditError,
  MidnightAdapterInsufficientIdleError,
  MidnightAdapterInsufficientParLiquidityError,
  MidnightAdapterNotAllocatorError,
  MidnightAdapterOfferBelowMinPriceError,
  MidnightAdapterSenderNotAllocatorError,
  MidnightAdapterTooManyMarketsError,
  MidnightAdapterVaultMismatchError,
  midnightAdapterBuy,
  midnightAdapterSell,
} from '@morpho-org/morpho-sdk';
import {
  midnightAdapterAbi,
  midnightAdapterBundlesV1Abi,
  vaultV2Abi,
} from '@morpho-org/morpho-sdk/abis';
import { MorphoVaultV2MidnightAdapter } from '@morpho-org/morpho-sdk/entities';
import { midnightAbi, midnightEventsAbi } from '@morpho-org/morpho-sdk/midnight/abis';
import { MAX_TICK } from '@morpho-org/morpho-sdk/midnight/constants';
import { Offer, Tree } from '@morpho-org/morpho-sdk/midnight/entities';
import { MarketUtils } from '@morpho-org/morpho-sdk/midnight/utils';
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
  setMidnightAdapterBundleAllocator,
} from '@morpho-org/morpho-test/midnightAdapterBundle';
import { deployments, getChainAddress, Time } from '@morpho-org/morpho-ts';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import {
  BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  createVaultV2MidnightAdapterFixture,
} from '@morpho-org/test/midnight';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  encodeFunctionData,
  erc20Abi,
  type Hex,
  type Address,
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
/** Forks Base at the bundle's registered deployment block, so orders run its deployed code. */
const deployedTest = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: deployments[base.id].bundles.midnightAdapterBundlesV1,
  redactForkUrl: true,
});
const bundle = getChainAddress(base.id, 'bundles.midnightAdapterBundlesV1');
const units = parseEther('1');
const bought = units / 4n;
const WAD = parseEther('1');
const { A: borrower, B: lender } = E2E_MIDNIGHT_WALLETS;
/**
 * Creates a Vault V2 with one MidnightAdapter, idle assets and the bundle, etched unless `deployed`, and a borrower offer on the adapter's
 * market. The client's account is the vault's curator and an allocator; the bundle is one only when asked.
 */
async function fixture(
  client: AnvilTestClient<typeof base>,
  {
    bundleIsAllocator,
    deployed = false,
  }: { readonly bundleIsAllocator: boolean; readonly deployed?: boolean },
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
  if (!deployed) {
    await etchMidnightAdapterBundle(fork, bundle);
  }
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
    target: { type: 'units', units: bought, maxUnfilledUnits: 0n, maxBuyerPrice: WAD },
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
  test("default: the sender, bundle and adapter roles pass, and buildCheckedTx returns the pure builder's transaction, which executes", async ({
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
    const tx = await handle.buildCheckedTx();
    expect(tx).toStrictEqual(
      midnightAdapterBuy({
        ...order,
        chainId: base.id,
        vault,
        adapter,
        parentVault: vault,
        continuousFee: 0n,
      }),
    );

    const hash = await client.sendTransaction({
      to: tx.to,
      data: tx.data,
      value: tx.value,
    });
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe('success');
  });

  deployedTest(
    'behavior: the deployed bundle at the registered address fills a buy, then a sell of all the credit',
    async ({ client }) => {
      const { adapter, market, now, order, midnightAdapter } = await fixture(client, {
        bundleIsAllocator: true,
        deployed: true,
      });
      const userAddress = client.account.address;
      const send = async (
        handle: ReturnType<typeof midnightAdapter.buy | typeof midnightAdapter.sell>,
      ) => {
        await expect(handle.getRequirements()).resolves.toStrictEqual([]);
        const { to, data } = await handle.buildCheckedTx();
        const receipt = await client.waitForTransactionReceipt({
          hash: await client.sendTransaction({ to, data }),
        });
        expect(receipt.status).toBe('success');
        return receipt.logs;
      };

      const buyLogs = await send(midnightAdapter.buy({ ...order, now, userAddress }));
      expect(
        parseEventLogs({ abi: midnightEventsAbi, eventName: 'Take', logs: buyLogs }),
      ).toMatchObject([{ args: { taker: adapter, units: bought } }]);

      await client.writeContract({
        account: borrower,
        address: market.midnight,
        abi: midnightAbi,
        functionName: 'repay',
        args: [MarketUtils.toStruct(market), bought, borrower, zeroAddress, '0x'],
      });
      const sellNow = await client.timestamp();
      const sellLogs = await send(
        midnightAdapter.sell({
          market,
          target: { type: 'units', units: maxUint256, maxUnfilledUnits: 0n, minSellerPrice: WAD },
          takeableOffers: [],
          deadline: sellNow + 600n,
          now: sellNow,
          userAddress,
        }),
      );
      expect(
        parseEventLogs({ abi: midnightEventsAbi, eventName: 'Withdraw', logs: sellLogs }),
      ).toMatchObject([{ args: { onBehalf: adapter, units: bought } }]);
    },
  );

  test('behavior: a buy of two fills stops short of its target within the accepted shortfall, and reverts with none', async ({
    client,
  }) => {
    const { adapter, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    const [offer] = order.takeableOffers;
    const buy = (maxUnfilledUnits: bigint) =>
      midnightAdapter.buy({
        ...order,
        target: { type: 'units', units: 2n * bought, maxUnfilledUnits, maxBuyerPrice: WAD },
        takeableOffers: [
          { ...offer!, units: bought / 2n },
          { ...offer!, units: bought / 2n },
        ],
        now,
        userAddress: client.account.address,
      });

    const strict = await buy(bought - 1n).buildCheckedTx();
    await expect(
      client.call({ account: client.account, to: strict.to, data: strict.data }),
    ).rejects.toThrow(toFunctionSelector('OutOfOffers()'));

    const tx = await buy(bought).buildCheckedTx();
    const receipt = await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: tx.to, data: tx.data }),
    });
    expect(receipt.status).toBe('success');
    expect(
      parseEventLogs({ abi: midnightEventsAbi, eventName: 'Take', logs: receipt.logs }),
    ).toMatchObject([
      { args: { taker: adapter, units: bought / 2n } },
      { args: { taker: adapter, units: bought / 2n } },
    ]);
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
        target: { type: 'assets', assets, maxUnfilledAssets: 0n, maxBuyerPrice: WAD },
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
    const { vault, adapter, market, now, order, midnightAdapter } = await fixture(client, {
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
    await expect(handle.buildCheckedTx()).rejects.toBeInstanceOf(
      MidnightAdapterTooManyMarketsError,
    );
    const tx = midnightAdapterBuy({
      ...order,
      chainId: base.id,
      vault,
      adapter,
      parentVault: vault,
      continuousFee: 0n,
    });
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
        target: { type: 'units', units: sold, maxUnfilledUnits: 0n, minSellerPrice: WAD },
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
          target: { type: 'assets', assets: 5n, maxUnfilledAssets: 0n, minSellerPrice: WAD / 2n },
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

    const buyTx = await midnightAdapter.buy({ ...order, now, userAddress }).buildCheckedTx();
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
    const illiquid = midnightAdapterSell({
      chainId: base.id,
      vault,
      adapter,
      parentVault: vault,
      market,
      target: { type: 'units', units: bought, maxUnfilledUnits: 0n, minSellerPrice: WAD },
      takeableOffers: [],
      deadline: sellNow + 600n,
    });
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
    const tx = await handle.buildCheckedTx();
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

  test('[INV-17] error: a repayment after getRequirements cannot make a checked sell fill an offer below its floor, which the contracts would allow', async ({
    client,
  }) => {
    const fork = client as AnvilTestClient;
    const { vault, adapter, market, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    const userAddress = client.account.address;
    const marketId = MarketUtils.toId(market);
    const buyTx = await midnightAdapter.buy({ ...order, now, userAddress }).buildCheckedTx();
    await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: buyTx.to, data: buyTx.data }),
    });
    // Force-sellable without a curator floor, so only the order's own price protects the vault.
    const forceSellable = encodeFunctionData({
      abi: midnightAdapterAbi,
      functionName: 'setForceSellable',
      args: [marketId],
    });
    await client.writeContract({
      address: adapter,
      abi: midnightAdapterAbi,
      functionName: 'submit',
      args: [forceSellable],
    });
    await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: adapter, data: forceSellable }),
    });
    // The lender's offers at about 0.53 and 1 per unit.
    const tree = Tree.create(
      [3_400n, 5_000n].map((tick) =>
        Offer.create({
          market,
          maker: lender,
          buy: true,
          expiry: market.maturity,
          tick,
          maxUnits: units,
          ratifier: getChainAddress(base.id, 'setterRatifier'),
        }),
      ),
    );
    await postE2eSetterTree(fork, { chainId: base.id, maker: lender, tree });
    const takeableOffers = getE2eTakeableOffers({ tree, units }).toSorted((a, b) =>
      Number(BigInt(a.offer.tick) - BigInt(b.offer.tick)),
    );
    expect(takeableOffers.map(({ offer }) => BigInt(offer.tick))).toEqual([3_400n, 5_000n]);
    const sellNow = await client.timestamp();
    const sell = (
      target: Parameters<typeof midnightAdapter.sell>[0]['target'],
      offers = takeableOffers,
    ) =>
      midnightAdapter.sell({
        market,
        target,
        takeableOffers: offers,
        deadline: sellNow + 600n,
        now: sellNow,
        userAddress,
      });

    const oversizedTarget = {
      type: 'units',
      units: bought + 100n,
      maxUnfilledUnits: 200n,
      minSellerPrice: (WAD * 95n) / 100n,
    } as const;
    const oversized = sell(oversizedTarget, takeableOffers.slice(1));
    await expect(oversized.getRequirements()).rejects.toMatchObject({
      constructor: MidnightAdapterInsufficientCreditError,
      required: bought + 100n,
    });
    const oversizedTx = midnightAdapterSell({
      chainId: base.id,
      vault,
      adapter,
      parentVault: vault,
      market,
      target: oversizedTarget,
      takeableOffers: takeableOffers.slice(1),
      deadline: sellNow + 600n,
    });
    await expect(client.call({ to: oversizedTx.to, data: oversizedTx.data })).rejects.toThrow();

    const target = {
      type: 'units',
      units: maxUint256,
      maxUnfilledUnits: 0n,
      minSellerPrice: (WAD * 95n) / 100n,
    } as const;
    expect(() => sell(target)).toThrow(MidnightAdapterOfferBelowMinPriceError);
    expect(() => sell(target, takeableOffers.toReversed())).toThrow(
      MidnightAdapterOfferBelowMinPriceError,
    );
    // The same order without the offer at 0.53 passes its checks before the repayment.
    const checked = await sell(target, takeableOffers.slice(1)).buildCheckedTx();
    // What the SDK encoded before it compared every offer with the floor.
    const bypassed = encodeFunctionData({
      abi: midnightAdapterBundlesV1Abi,
      functionName: 'midnightAdapterBundlesV1SellWithUnitsTarget',
      args: [
        adapter,
        MarketUtils.toStruct(market),
        target.units,
        target.maxUnfilledUnits,
        target.minSellerPrice,
        takeableOffers,
        sellNow + 600n,
      ],
    });
    // Unrepaid, the contracts refuse the average price themselves.
    await expect(client.call({ to: bundle, data: bypassed })).rejects.toThrow(
      toFunctionSelector('SellerPriceTooLow()'),
    );

    await client.writeContract({
      account: borrower,
      address: market.midnight,
      abi: midnightAbi,
      functionName: 'repay',
      args: [MarketUtils.toStruct(market), (bought * 9n) / 10n, borrower, zeroAddress, '0x'],
    });
    const idle = () =>
      client.readContract({
        address: market.loanToken,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [vault],
      });
    const before = await idle();
    const execute = async (data: Hex) => {
      const receipt = await client.waitForTransactionReceipt({
        hash: await client.sendTransaction({ to: bundle, data }),
      });
      expect(receipt.status).toBe('success');
      return (await idle()) - before;
    };
    const snapshot = await client.snapshot();
    // The contracts fill the last tenth of the credit at about 0.53, hidden behind par.
    expect(await execute(bypassed)).toBeLessThan((bought * 96n) / 100n);
    await client.revert({ id: snapshot });

    expect(await execute(checked.data)).toBeGreaterThan((bought * 99n) / 100n);
  });

  test('behavior: a sentinel-only adapter passes the sell preflight and its sell fills a lend offer', async ({
    client,
  }) => {
    const fork = client as AnvilTestClient;
    const { vault, adapter, market, now, order, midnightAdapter } = await fixture(client, {
      bundleIsAllocator: true,
    });
    const userAddress = client.account.address;
    const buyTx = await midnightAdapter.buy({ ...order, now, userAddress }).buildCheckedTx();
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
      target: {
        type: 'units',
        units: maxUint256,
        maxUnfilledUnits: 0n,
        minSellerPrice: (WAD * 95n) / 100n,
      },
      takeableOffers: getE2eTakeableOffers({ tree, units }),
      deadline: sellNow + 600n,
      now: sellNow,
      userAddress,
    });

    await expect(handle.getRequirements()).resolves.toStrictEqual([]);
    const tx = await handle.buildCheckedTx();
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
