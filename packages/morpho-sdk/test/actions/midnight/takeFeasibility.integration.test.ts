import { MarketUtils, midnightAbi } from '@morpho-org/midnight-sdk';
import { Time } from '@morpho-org/morpho-ts';
import { BASE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { type Address, BaseError, parseEther, toFunctionSelector } from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

import { midnightTakeBorrow, midnightTakeLend } from '../../../src/index.js';
import {
  type BaseMidnightClient as Client,
  entityFor,
  installOracle,
  marketFor,
  midnight,
  prepareOffer,
  prepareTaker,
  supplyTakerCollateral,
} from '../../helpers/midnightTake.js';

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: BASE_FORK_BLOCK,
  stepsTracing: false,
});

const send = async (
  client: Client,
  tx: { to: Address; data: `0x${string}`; value?: bigint },
  account: Address = client.account.address,
) => {
  const hash = await client.sendTransaction({
    account,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
    gas: 5_000_000n,
  });
  return (await client.waitForTransactionReceipt({ hash })).status;
};

/** Revert selector of `tx` when called from the test account. */
const revertOf = async (client: Client, tx: { to: Address; data: `0x${string}` }) => {
  try {
    await client.call({
      account: client.account.address,
      to: tx.to,
      data: tx.data,
      gas: 5_000_000n,
    });
  } catch (error) {
    const reverted =
      error instanceof BaseError
        ? (error.walk((cause) => typeof (cause as { data?: unknown }).data === 'string') as {
            data?: string;
          } | null)
        : null;
    return reverted?.data?.slice(0, 10).toLowerCase();
  }
  return undefined;
};

const deadlineFor = async (client: Client) => {
  const { timestamp } = await client.getBlock();
  const now = Time.timestamp();
  return (timestamp > now ? timestamp : now) + 600n;
};

describe('Midnight take feasibility (Base fork)', () => {
  test('behavior: takeLend rejects an expired offer that MidnightBundlesV2 skips into OutOfOffers()', async ({
    client,
  }) => {
    await installOracle(client);
    const market = marketFor();
    const now = (await client.getBlock()).timestamp;
    const expired = await prepareOffer(client, market, {
      buy: false,
      units: 100_000n,
      expiry: now - 1n,
    });
    await prepareTaker(client, 100_000n);
    const deadline = await deadlineFor(client);
    const target = {
      type: 'units',
      units: 100_000n,
      maxBuyerAssets: 100_000n,
    } as const;

    const raw = midnightTakeLend({
      chainId: base.id,
      market: market.params,
      target,
      takeableOffers: [expired],
      maxContinuousFee: 0n,
      deadline,
    });
    expect(await revertOf(client, raw)).toBe(toFunctionSelector('OutOfOffers()'));
    expect(() =>
      entityFor(client).takeLend({
        marketData: market,
        accountAddress: client.account.address,
        target,
        takeableOffers: [expired],
        maxContinuousFee: 0n,
        deadline,
      }),
    ).toThrow(
      expect.objectContaining({
        name: 'MidnightTakeableOffersNotFillableError',
        offers: [{ index: 0, reason: 'expired' }],
      }),
    );
  });

  test('behavior: takeLend drops a tick-0 offer that reverts an assets target with Panic(0x12)', async ({
    client,
  }) => {
    await installOracle(client);
    const market = marketFor();
    const zeroPrice = await prepareOffer(client, market, {
      buy: false,
      units: 1_000_000_000n,
      tick: 0n,
    });
    const live = await prepareOffer(client, market, {
      buy: false,
      units: 2_000_000n,
      offerMaker: '0x9000000000000000000000000000000000000002',
    });
    const assets = 1_000_000n;
    await prepareTaker(client, assets);
    const params = {
      marketData: market,
      accountAddress: client.account.address,
      target: { type: 'assets', assets, minUnits: (assets * 91n) / 100n },
      takeableOffers: [zeroPrice, live],
      maxContinuousFee: 0n,
      deadline: await deadlineFor(client),
    } as const;

    const raw = midnightTakeLend({
      chainId: base.id,
      market: market.params,
      ...params,
    });
    expect(await revertOf(client, raw)).toBe('0x4e487b71');
    const tx = entityFor(client).takeLend(params).buildTx();
    expect(tx.action.args.takeableOffers).toBe(1);
    expect(await send(client, tx)).toBe('success');
    const credit = await client.readContract({
      address: midnight,
      abi: midnightAbi,
      functionName: 'credit',
      args: [MarketUtils.toId(market.params), client.account.address],
    });
    expect(credit).toBeGreaterThanOrEqual(assets);
  });

  test('behavior: takeLend rejects a maxContinuousFee below the market fee', async ({ client }) => {
    await installOracle(client);
    const market = marketFor();
    const offer = await prepareOffer(client, market, {
      buy: false,
      units: 100_000n,
    });
    const fee = 10_000_000n;
    const feeSetter = await client.readContract({
      address: midnight,
      abi: midnightAbi,
      functionName: 'feeSetter',
    });
    await client.setBalance({ address: feeSetter, value: parseEther('1') });
    await client.writeContract({
      account: feeSetter,
      address: midnight,
      abi: midnightAbi,
      functionName: 'setMarketContinuousFee',
      args: [MarketUtils.toId(market.params), fee],
    });
    const marketData = await entityFor(client).getMarketData(MarketUtils.toId(market.params));
    await prepareTaker(client, 100_000n);
    const params = {
      marketData,
      accountAddress: client.account.address,
      target: { type: 'units', units: 100_000n, maxBuyerAssets: 100_000n },
      takeableOffers: [offer],
      maxContinuousFee: 0n,
      deadline: await deadlineFor(client),
    } as const;

    const raw = midnightTakeLend({
      chainId: base.id,
      market: market.params,
      ...params,
    });
    expect(await revertOf(client, raw)).toBe(toFunctionSelector('ContinuousFeeAboveMax()'));
    expect(() => entityFor(client).takeLend(params)).toThrow(
      expect.objectContaining({
        name: 'MidnightContinuousFeeAboveMaxError',
        maxContinuousFee: 0n,
        continuousFee: fee,
      }),
    );
  });

  test('behavior: takeBorrow drops a tick-0 offer that reverts the sell with Panic(0x12)', async ({
    client,
  }) => {
    await installOracle(client);
    const market = marketFor();
    const zeroPrice = await prepareOffer(client, market, {
      buy: true,
      units: 200_000n,
      tick: 0n,
    });
    const live = await prepareOffer(client, market, {
      buy: true,
      units: 200_000n,
      offerMaker: '0x9000000000000000000000000000000000000002',
    });
    await prepareTaker(client, 0n);
    await supplyTakerCollateral(client, market);
    const deadline = await deadlineFor(client);
    const target = {
      type: 'units',
      units: 100_000n,
      minSellerAssets: 90_000n,
    } as const;

    const raw = midnightTakeBorrow({
      chainId: base.id,
      market: market.params,
      target,
      receiver: client.account.address,
      takeableOffers: [zeroPrice, live],
      deadline,
    });
    expect(await revertOf(client, raw)).toBe('0x4e487b71');
    const positionData = await entityFor(client).getPositionData({
      marketId: MarketUtils.toId(market.params),
      accountAddress: client.account.address,
    });
    const tx = entityFor(client)
      .takeBorrow({
        marketData: market,
        positionData,
        collateralPrices: [10n ** 36n],
        accountAddress: client.account.address,
        target,
        takeableOffers: [zeroPrice, live],
        deadline,
      })
      .buildTx();
    expect(await send(client, tx)).toBe('success');
  });

  test('behavior: takeBorrow rejects maxUnits below assets and a self-take', async ({ client }) => {
    await installOracle(client);
    const market = marketFor();
    // At the max tick a unit sells for exactly one asset, the best price any offer gives.
    const lendOffer = await prepareOffer(client, market, {
      buy: true,
      units: 200_000n,
      tick: 6_744n,
    });
    await prepareTaker(client, 0n);
    await supplyTakerCollateral(client, market);
    const deadline = await deadlineFor(client);
    const target = {
      type: 'assets',
      assets: 100_000n,
      maxUnits: 99_999n,
    } as const;

    // maxUnits = assets is the tightest bound any price can meet.
    const raw = midnightTakeBorrow({
      chainId: base.id,
      market: market.params,
      target: { ...target, maxUnits: 100_000n },
      receiver: client.account.address,
      takeableOffers: [lendOffer],
      deadline,
    });
    expect(await send(client, raw)).toBe('success');
    expect(() =>
      midnightTakeBorrow({
        chainId: base.id,
        market: market.params,
        target,
        receiver: client.account.address,
        takeableOffers: [lendOffer],
        deadline,
      }),
    ).toThrow(
      expect.objectContaining({
        name: 'MidnightTakeTargetUnreachableError',
        field: 'target.maxUnits',
        value: 99_999n,
        limit: 100_000n,
      }),
    );

    const selfOffer = await prepareOffer(client, market, {
      buy: true,
      units: 100_000n,
      offerMaker: client.account.address,
    });
    const positionData = await entityFor(client).getPositionData({
      marketId: MarketUtils.toId(market.params),
      accountAddress: client.account.address,
    });
    const selfTake = {
      chainId: base.id,
      market: market.params,
      target: { type: 'units', units: 50_000n, minSellerAssets: 45_000n },
      receiver: client.account.address,
      takeableOffers: [selfOffer],
      deadline,
    } as const;
    expect(await revertOf(client, midnightTakeBorrow(selfTake))).toBe(
      toFunctionSelector('OutOfOffers()'),
    );
    expect(() =>
      entityFor(client).takeBorrow({
        marketData: market,
        positionData,
        collateralPrices: [10n ** 36n],
        accountAddress: client.account.address,
        target: selfTake.target,
        takeableOffers: [selfOffer],
        deadline,
      }),
    ).toThrow(
      expect.objectContaining({
        name: 'MidnightTakeableOffersNotFillableError',
        offers: [{ index: 0, reason: 'selfTake' }],
      }),
    );
  });
});
