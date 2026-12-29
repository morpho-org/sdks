import { MarketParams } from '@morpho-org/blue-sdk';
import { type MidnightAdapterBuyFunding, midnightAdapterBuy } from '@morpho-org/morpho-sdk';
import { blueAbi, vaultV2Abi } from '@morpho-org/morpho-sdk/abis';
import { midnightAdapterBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { midnightAbi, midnightEventsAbi } from '@morpho-org/morpho-sdk/midnight/abis';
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
import { getChainAddress, Time } from '@morpho-org/morpho-ts';
import {
  marketParamsAbi,
  midnightAdapterAbi,
  morphoMarketV1AdapterV2FactoryAbi,
  morphoVaultV1AdapterFactoryAbi,
} from '@morpho-org/morpho-ts/abis';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import {
  BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  createVaultV2MidnightAdapterFixture,
  MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA,
  takeVaultV2MidnightAdapterOffer,
} from '@morpho-org/test/midnight';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  maxUint128,
  maxUint256,
  parseEther,
  parseEventLogs,
  zeroAddress,
  zeroHash,
} from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

import {
  AdapterVaultMismatchError,
  ConsumerLimitViolationError,
  simulate,
  toSimulationLimits,
} from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  redactForkUrl: true,
});
const bundle = getChainAddress(base.id, 'bundles.midnightAdapterBundlesV1');
const units = parseEther('1');
const repaid = units / 2n;
const bought = repaid / 2n;
const { A: borrower } = E2E_MIDNIGHT_WALLETS;
/** Base USDC, the collateral of the Blue market a MorphoMarketV1AdapterV2 funds from. */
const usdc: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
/** Moonwell Flagship ETH, a Base MetaMorpho vault of WETH with liquidity at the fork block. */
const metaMorphoWeth: Address = '0xa0E430870c4604CcfC7B38Ca7845B1FF653D0ff1';
/**
 * Creates the order market and a funding market of the same loan token, a vault with two Midnight adapters, idle
 * assets, and a borrower with collateral on both markets.
 */
async function fixture(client: AnvilTestClient<typeof base>) {
  const fork = client as AnvilTestClient;
  const now = await client.timestamp();
  const { params: market } = await createE2eMidnightMarket(fork, base.id, {
    maturity: now + Time.s.from.d(30n),
  });
  const { params: fundingMarket } = await createE2eMidnightMarket(fork, base.id, {
    maturity: now + Time.s.from.d(31n),
  });
  const { vault, adapters } = await createVaultV2MidnightAdapterFixture({
    client,
    asset: market.loanToken,
    salts: [zeroHash, `0x${'01'.padStart(64, '0')}`],
    markets: [market, fundingMarket],
  });
  const adapter = adapters[0]!.address;
  const otherAdapter = adapters[1]!.address;
  await etchMidnightAdapterBundle(fork, bundle);
  await setMidnightAdapterBundleAllocator({ client: fork, vault, bundle });

  await wrapE2eNative(fork, { wNative: market.loanToken, amount: 2n * units });
  await client.approve({
    address: market.loanToken,
    args: [vault, 2n * units],
  });
  await client.writeContract({
    address: vault,
    abi: vaultV2Abi,
    functionName: 'deposit',
    args: [2n * units, client.account.address],
  });
  await fundE2eMidnightWallets(fork, {
    market,
    wallets: { A: { collateralAssets: 8n * units, loanAssets: repaid } },
    approve: market.midnight,
  });
  for (const params of [market, fundingMarket]) {
    await client.writeContract({
      account: borrower,
      address: params.midnight,
      abi: midnightAbi,
      functionName: 'supplyCollateral',
      args: [MarketUtils.toStruct(params), 0n, 4n * units, borrower],
    });
  }
  async function borrowOffers(params: typeof market) {
    const tree = Tree.create([
      Offer.create({
        market: params,
        maker: borrower,
        buy: false,
        expiry: params.maturity,
        tick: 5_000n,
        maxUnits: units,
        ratifier: getChainAddress(base.id, 'setterRatifier'),
      }),
    ]);
    await postE2eSetterTree(fork, { chainId: base.id, maker: borrower, tree });
    return getE2eTakeableOffers({ tree, units });
  }
  /** Lends `units` from `lender` on the funding market and has the borrower repay `repaid` of it. */
  async function seedRepaidCredit(lender: Address) {
    const [offer] = await borrowOffers(fundingMarket);
    await takeVaultV2MidnightAdapterOffer({
      client,
      adapter: lender,
      args: [offer!.offer, offer!.ratifierData, units, MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA],
    });
    await client.writeContract({
      account: borrower,
      address: fundingMarket.midnight,
      abi: midnightAbi,
      functionName: 'repay',
      args: [MarketUtils.toStruct(fundingMarket), repaid, borrower, zeroAddress, '0x'],
    });
  }
  async function buy(funding: MidnightAdapterBuyFunding) {
    return midnightAdapterBuy({
      parentVault: vault,
      continuousFee: 0n,
      chainId: base.id,
      vault,
      adapter,
      market,
      target: {
        type: 'units',
        units: bought,
        maxUnfilledUnits: 0n,
        maxBuyerPrice: parseEther('1'),
      },
      funding,
      takeableOffers: (await borrowOffers(market)).map((offer) => ({
        ...offer,
        units: bought,
      })),
      maxContinuousFee: 0n,
      deadline: (await client.timestamp()) + 600n,
    });
  }
  const idle = () => client.balanceOf({ erc20: market.loanToken, owner: vault });
  /** The order adapter's net Midnight position (credit minus debt) on the order market. */
  async function netPosition() {
    const marketId = MarketUtils.toId(market);
    const [credit] = await client.readContract({
      address: market.midnight,
      abi: midnightAbi,
      functionName: 'updatePositionView',
      args: [MarketUtils.toStruct(market), marketId, adapter],
    });
    const debt = await client.readContract({
      address: market.midnight,
      abi: midnightAbi,
      functionName: 'debt',
      args: [marketId, adapter],
    });
    return credit - debt;
  }
  /** Adds a funding adapter to the vault, caps each of its ids at the whole vault, and allocates `units` to it. */
  async function allocateTo(
    source: Address,
    { ids, data }: { readonly ids: readonly Hex[]; readonly data: Hex },
  ) {
    const curate = async (call: Hex) => {
      await client.writeContract({
        address: vault,
        abi: vaultV2Abi,
        functionName: 'submit',
        args: [call],
      });
      const hash = await client.sendTransaction({ to: vault, data: call });
      await client.waitForTransactionReceipt({ hash });
    };
    await curate(
      encodeFunctionData({
        abi: vaultV2Abi,
        functionName: 'addAdapter',
        args: [source],
      }),
    );
    for (const id of ids) {
      await curate(
        encodeFunctionData({
          abi: vaultV2Abi,
          functionName: 'increaseAbsoluteCap',
          args: [id, maxUint128],
        }),
      );
      await curate(
        encodeFunctionData({
          abi: vaultV2Abi,
          functionName: 'increaseRelativeCap',
          args: [id, parseEther('1')],
        }),
      );
    }
    await client.writeContract({
      address: vault,
      abi: vaultV2Abi,
      functionName: 'allocate',
      args: [source, data, units],
    });
  }
  return {
    vault,
    netPosition,
    allocateTo,
    adapter,
    otherAdapter,
    market,
    fundingMarket,
    seedRepaidCredit,
    buy,
    idle,
  };
}

async function send(
  client: AnvilTestClient<typeof base>,
  tx: { readonly to: Address; readonly data: Hex; readonly value: bigint },
) {
  const hash = await client.sendTransaction(tx);
  const receipt = await client.waitForTransactionReceipt({ hash });
  expect(receipt.status).toBe('success');
  return {
    takes: parseEventLogs({
      abi: midnightEventsAbi,
      eventName: 'Take',
      logs: receipt.logs,
    }),
    withdrawals: parseEventLogs({
      abi: midnightEventsAbi,
      eventName: 'Withdraw',
      logs: receipt.logs,
    }),
  };
}

function check(
  client: AnvilTestClient<typeof base>,
  {
    tx,
    expected,
  }: {
    readonly tx: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['buy']>>;
    readonly expected?: { readonly assetsPaid: bigint };
  },
) {
  const owner = client.account.address;
  return simulate(
    simulationClientFor(client.transport.url, base),
    {
      transactions: [{ from: owner, to: tx.to, data: tx.data, value: tx.value }],
      limits: toSimulationLimits(tx.action, {
        owner,
        slippageTolerance: 0n,
        ...(expected === undefined ? {} : { expected }),
      }),
    },
    { timeoutMs: 30_000 },
  );
}

describe('midnightAdapterBuy on Base', () => {
  test('an idle-funded buy pays from the vault, needs an allocator, and passes simulation', async ({
    client,
  }) => {
    const { adapter, market, buy, idle } = await fixture(client);
    const marketId = MarketUtils.toId(market);
    const tx = await buy({ type: 'idle' });

    const { args, functionName } = decodeFunctionData({
      abi: midnightAdapterBundlesV1Abi,
      data: tx.data,
    });
    expect.assert(functionName === 'midnightAdapterBundlesV1BuyWithUnitsTarget');
    const unauthorized = await client
      .simulateContract({
        address: tx.to,
        abi: midnightAdapterBundlesV1Abi,
        args,
        functionName,
        account: borrower,
      })
      .catch((error: unknown) => error);
    expect(unauthorized).toBeInstanceOf(BaseError);
    const revert = (unauthorized as BaseError).walk(
      (error) => error instanceof ContractFunctionRevertedError,
    );
    expect(revert).toBeInstanceOf(ContractFunctionRevertedError);
    expect(revert).toMatchObject({ data: { errorName: 'Unauthorized' } });

    const accepted = await check(client, { tx });
    expect(accepted).toMatchObject({
      ok: true,
      warnings: [],
      result: {
        verification: {
          operations: [
            {
              operation: 'midnightAdapterBuy',
              adapter,
              marketId,
              checkedLimits: {
                quote: { assetsPaid: bought, unitsBought: bought },
              },
            },
          ],
        },
      },
    });

    const idleBefore = await idle();
    const { takes, withdrawals } = await send(client, tx);
    expect(withdrawals).toEqual([]);
    expect(takes).toMatchObject([
      {
        args: {
          id_: marketId,
          taker: adapter,
          maker: borrower,
          offerIsBuy: false,
          units: bought,
        },
      },
    ]);
    expect(idleBefore - (await idle())).toBe(takes[0]!.args.buyerAssets);
  });

  test("simulation rejects a buy for another vault than the adapter's parent vault before measuring it", async ({
    client,
  }) => {
    const { vault, adapter, buy } = await fixture(client);
    const tx = await buy({ type: 'idle' });
    const owner = client.account.address;
    const report = await simulate(
      simulationClientFor(client.transport.url, base),
      {
        transactions: [{ from: owner, to: tx.to, data: tx.data, value: tx.value }],
        limits: toSimulationLimits(
          { ...tx.action, args: { ...tx.action.args, vault: owner } },
          { owner, slippageTolerance: 0n },
        ),
      },
      { timeoutMs: 30_000 },
    );
    expect(report).toMatchObject({
      ok: false,
      failures: [
        {
          code: 'ADAPTER_VAULT_MISMATCH',
          operationIndex: 0,
          adapter,
          expected: owner,
          actual: vault,
        },
      ],
    });
    if (!report.ok) {
      expect(report.failures[0]).toBeInstanceOf(AdapterVaultMismatchError);
    }
  });

  test('a buy funded by repaid credit on another market withdraws it at par without a warning', async ({
    client,
  }) => {
    const { adapter, market, fundingMarket, seedRepaidCredit, buy, idle } = await fixture(client);
    await seedRepaidCredit(adapter);
    const fundingMarketId = MarketUtils.toId(fundingMarket);
    const tx = await buy({ type: 'midnightMarket', market: fundingMarket });
    // The deployed adapter reads `boundContract` from the third field: zero bounds nothing.
    const { args, functionName } = decodeFunctionData({
      abi: midnightAdapterBundlesV1Abi,
      data: tx.data,
    });
    expect.assert(functionName === 'midnightAdapterBundlesV1BuyWithUnitsTarget');
    expect(
      await client.readContract({
        address: adapter,
        abi: midnightAdapterAbi,
        functionName: 'buyerAssetsBound',
        args: [MarketUtils.toId(market), MarketUtils.toStruct(market), adapter, args[6][0]!],
      }),
    ).toBe(maxUint256);

    const accepted = await check(client, { tx });
    expect(accepted).toMatchObject({
      ok: true,
      warnings: [],
      result: {
        verification: {
          operations: [
            {
              operation: 'midnightAdapterBuy',
              fundingWithdrawal: { adapter, marketId: fundingMarketId },
            },
          ],
        },
      },
    });

    const idleBefore = await idle();
    const { takes, withdrawals } = await send(client, tx);
    expect(withdrawals).toMatchObject([
      {
        args: {
          id_: fundingMarketId,
          onBehalf: adapter,
          units: takes[0]!.args.buyerAssets,
        },
      },
    ]);
    expect(await idle()).toBe(idleBefore);
  });

  test('a buy funded by another adapter is measured from its takes and rejects an understated payment', async ({
    client,
  }) => {
    const { otherAdapter, fundingMarket, seedRepaidCredit, buy, idle } = await fixture(client);
    await seedRepaidCredit(otherAdapter);
    const tx = await buy({
      type: 'midnightAdapter',
      adapter: otherAdapter,
      market: fundingMarket,
    });

    expect(await check(client, { tx })).toMatchObject({
      ok: true,
      warnings: [],
      result: {
        verification: {
          operations: [
            {
              operation: 'midnightAdapterBuy',
              fundingWithdrawal: {
                adapter: otherAdapter,
                marketId: MarketUtils.toId(fundingMarket),
              },
            },
          ],
        },
      },
    });
    const rejected = await check(client, { tx, expected: { assetsPaid: 1n } });
    expect(rejected).toMatchObject({
      ok: false,
      failures: [
        {
          operationType: 'midnightAdapterBuy',
          field: 'assetsPaid',
          expected: 1n,
        },
      ],
    });
    if (!rejected.ok) {
      expect(rejected.failures[0]).toBeInstanceOf(ConsumerLimitViolationError);
    }

    const idleBefore = await idle();
    const { takes, withdrawals } = await send(client, tx);
    expect(withdrawals).toMatchObject([
      {
        args: {
          id_: MarketUtils.toId(fundingMarket),
          onBehalf: otherAdapter,
          units: takes[0]!.args.buyerAssets,
        },
      },
    ]);
    expect(await idle()).toBe(idleBefore);
  });

  test('a buy funded by a MorphoMarketV1AdapterV2 withdraws its Blue supply without a warning', async ({
    client,
  }) => {
    const { vault, adapter, market, buy, idle, netPosition, allocateTo } = await fixture(client);
    const blue = getChainAddress(base.id, 'blue');
    const marketParams = new MarketParams({
      loanToken: market.loanToken,
      collateralToken: usdc,
      oracle: borrower,
      irm: getChainAddress(base.id, 'adaptiveCurveIrm'),
      lltv: parseEther('0.86'),
    });
    await client.writeContract({
      address: blue,
      abi: blueAbi,
      functionName: 'createMarket',
      args: [marketParams],
    });
    const { result: source, request } = await client.simulateContract({
      address: getChainAddress(base.id, 'morphoMarketV1AdapterV2Factory'),
      abi: morphoMarketV1AdapterV2FactoryAbi,
      functionName: 'createMorphoMarketV1AdapterV2',
      args: [vault],
    });
    await client.writeContract(request);
    await allocateTo(source, {
      ids: [
        encodeAbiParameters([{ type: 'string' }, { type: 'address' }], ['this', source]),
        encodeAbiParameters([{ type: 'string' }, { type: 'address' }], ['collateralToken', usdc]),
        encodeAbiParameters(
          [{ type: 'string' }, { type: 'address' }, marketParamsAbi],
          ['this/marketParams', source, marketParams],
        ),
      ],
      data: encodeAbiParameters([marketParamsAbi], [marketParams]),
    });
    const supplyShares = async () =>
      (
        await client.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'position',
          args: [marketParams.id, source],
        })
      )[0];
    const tx = await buy({
      type: 'morphoMarketV1Adapter',
      adapter: source,
      marketParams,
    });

    expect(await check(client, { tx })).toMatchObject({
      ok: true,
      warnings: [],
    });

    const [sharesBefore, idleBefore, netBefore] = [
      await supplyShares(),
      await idle(),
      await netPosition(),
    ];
    const { takes } = await send(client, tx);
    expect(takes).toMatchObject([{ args: { taker: adapter, units: bought } }]);
    expect(await supplyShares()).toBeLessThan(sharesBefore);
    expect(await idle()).toBe(idleBefore);
    expect((await netPosition()) - netBefore).toBeGreaterThanOrEqual(bought);
  });

  test('a buy funded by a MorphoVaultV1Adapter redeems its MetaMorpho shares without a warning', async ({
    client,
  }) => {
    const { vault, adapter, buy, idle, netPosition, allocateTo } = await fixture(client);
    const { result: source, request } = await client.simulateContract({
      address: getChainAddress(base.id, 'morphoVaultV1AdapterFactory'),
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: 'createMorphoVaultV1Adapter',
      args: [vault, metaMorphoWeth],
    });
    await client.writeContract(request);
    await allocateTo(source, {
      ids: [encodeAbiParameters([{ type: 'string' }, { type: 'address' }], ['this', source])],
      data: '0x',
    });
    const shares = () => client.balanceOf({ erc20: metaMorphoWeth, owner: source });
    const tx = await buy({ type: 'morphoVaultV1Adapter', adapter: source });

    expect(await check(client, { tx })).toMatchObject({
      ok: true,
      warnings: [],
    });

    const [sharesBefore, idleBefore, netBefore] = [
      await shares(),
      await idle(),
      await netPosition(),
    ];
    const { takes } = await send(client, tx);
    expect(takes).toMatchObject([{ args: { taker: adapter, units: bought } }]);
    expect(await shares()).toBeLessThan(sharesBefore);
    expect(await idle()).toBe(idleBefore);
    expect((await netPosition()) - netBefore).toBeGreaterThanOrEqual(bought);
  });
});
