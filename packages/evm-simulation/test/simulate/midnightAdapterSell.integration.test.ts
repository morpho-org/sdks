import { midnightAdapterSell } from '@morpho-org/morpho-sdk';
import { vaultV2Abi } from '@morpho-org/morpho-sdk/abis';
import { midnightAdapterBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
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
import { getChainAddress, Time } from '@morpho-org/morpho-ts';
import { midnightAdapterAbi } from '@morpho-org/morpho-ts/abis';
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
  SimulationRevertedError,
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
const WAD = parseEther('1');
const { A: borrower, B: lender } = E2E_MIDNIGHT_WALLETS;
async function fixture(
  client: AnvilTestClient<typeof base>,
  { lendTick = MAX_TICK, minSellerPrice = (WAD * 95n) / 100n } = {},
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
  await setMidnightAdapterBundleAllocator({ client: fork, vault, bundle });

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
      A: { collateralAssets: 4n * units, loanAssets: repaid },
      B: { loanAssets: units },
    },
    approve: market.midnight,
  });
  const marketStruct = MarketUtils.toStruct(market);
  await client.writeContract({
    account: borrower,
    address: market.midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [marketStruct, 0n, 4n * units, borrower],
  });
  async function postOffer(maker: Address, buy: boolean) {
    const tree = Tree.create([
      Offer.create({
        market,
        maker,
        buy,
        expiry: market.maturity,
        tick: buy ? lendTick : 5_000n,
        maxUnits: units,
        ratifier: getChainAddress(base.id, 'setterRatifier'),
      }),
    ]);
    await postE2eSetterTree(fork, { chainId: base.id, maker, tree });
    return getE2eTakeableOffers({ tree, units });
  }
  const [borrow] = await postOffer(borrower, false);
  await takeVaultV2MidnightAdapterOffer({
    client,
    adapter,
    args: [borrow!.offer, borrow!.ratifierData, units, MIDNIGHT_ADAPTER_IDLE_FUNDING_DATA],
  });
  await client.writeContract({
    account: borrower,
    address: market.midnight,
    abi: midnightAbi,
    functionName: 'repay',
    args: [marketStruct, repaid, borrower, zeroAddress, '0x'],
  });

  const marketId = MarketUtils.toId(market);
  const credit = () =>
    client
      .readContract({
        address: market.midnight,
        abi: midnightAbi,
        functionName: 'updatePositionView',
        args: [marketStruct, marketId, adapter],
      })
      .then(([currentCredit]) => currentCredit);
  const takeableOffers = await postOffer(lender, true);
  const deadline = (await client.timestamp()) + 600n;
  const sell = (target: Parameters<typeof midnightAdapterSell>[0]['target']) =>
    midnightAdapterSell({
      parentVault: vault,
      chainId: base.id,
      vault,
      adapter,
      market,
      target,
      takeableOffers,
      deadline,
    });
  const tx = sell({
    type: 'units',
    units: maxUint256,
    maxUnfilledUnits: 0n,
    minSellerPrice,
  });
  return { tx, sell, vault, adapter, market, marketId, credit };
}

describe('midnightAdapterSell on Base', () => {
  test('sells all credit, withdrawing the repaid part at par and filling a ratified lend offer for the rest', async ({
    client,
  }) => {
    const { tx, vault, market, marketId, adapter, credit } = await fixture(client);
    const balance = () => client.balanceOf({ erc20: market.loanToken, owner: vault });
    const idleBefore = await balance();
    const creditBefore = await credit();
    expect(creditBefore).toBeGreaterThan(repaid);

    const { args, functionName } = decodeFunctionData({
      abi: midnightAdapterBundlesV1Abi,
      data: tx.data,
    });
    expect.assert(functionName === 'midnightAdapterBundlesV1SellWithUnitsTarget');
    const unauthorized = await client
      .simulateContract({
        address: tx.to,
        abi: midnightAdapterBundlesV1Abi,
        args,
        functionName,
        account: lender,
      })
      .catch((error: unknown) => error);
    expect(unauthorized).toBeInstanceOf(BaseError);
    const revert = (unauthorized as BaseError).walk(
      (error) => error instanceof ContractFunctionRevertedError,
    );
    expect(revert).toBeInstanceOf(ContractFunctionRevertedError);
    expect(revert).toMatchObject({ data: { errorName: 'Unauthorized' } });

    const hash = await client.sendTransaction({
      to: tx.to,
      data: tx.data,
      value: tx.value,
    });
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe('success');
    const withdrawn = parseEventLogs({
      abi: midnightEventsAbi,
      eventName: 'Withdraw',
      logs: receipt.logs,
    });
    const fills = parseEventLogs({
      abi: midnightEventsAbi,
      eventName: 'Take',
      logs: receipt.logs,
    });
    expect(withdrawn).toMatchObject([
      { args: { id_: marketId, onBehalf: adapter, units: repaid } },
    ]);
    expect(fills).toMatchObject([
      {
        args: {
          id_: marketId,
          taker: adapter,
          maker: lender,
          units: creditBefore - repaid,
        },
      },
    ]);
    expect(fills[0]!.args.sellerAssets).toBeGreaterThan(0n);
    expect((await balance()) - idleBefore).toBe(repaid + fills[0]!.args.sellerAssets);
    expect(await credit()).toBe(0n);
  });

  test("simulation measures the vault's proceeds and caps the adapter's credit decrease", async ({
    client,
  }) => {
    const { tx, vault, adapter, marketId, credit } = await fixture(client);
    const owner = client.account.address;
    const creditBefore = await credit();
    const simulationClient = simulationClientFor(client.transport.url, base);
    const check = (creditRedeemed: bigint) =>
      simulate(
        simulationClient,
        {
          transactions: [{ from: owner, to: tx.to, data: tx.data, value: tx.value }],
          limits: toSimulationLimits(tx.action, {
            owner,
            expected: { assetsReceived: repaid, creditRedeemed },
            slippageTolerance: 0n,
          }),
        },
        { timeoutMs: 30_000 },
      );
    const accepted = await check(creditBefore);
    expect(accepted).toMatchObject({
      ok: true,
      warnings: [],
      result: {
        verification: {
          operations: [
            {
              operation: 'midnightAdapterSell',
              adapter,
              marketId,
              account: adapter,
              receiver: vault,
              checkedLimits: {
                quote: { assetsReceived: repaid, creditRedeemed: creditBefore },
              },
            },
          ],
        },
      },
    });

    const rejected = await check(repaid);
    expect(rejected).toMatchObject({
      ok: false,
      warnings: [],
      failures: [
        {
          operationType: 'midnightAdapterSell',
          field: 'creditRedeemed',
          expected: repaid,
          observed: creditBefore,
        },
      ],
    });
    if (!rejected.ok) {
      expect(rejected.failures[0]).toBeInstanceOf(ConsumerLimitViolationError);
    }
  });

  test("simulation rejects a sell for another vault than the adapter's parent vault before measuring it", async ({
    client,
  }) => {
    const { tx, vault, adapter, credit } = await fixture(client);
    const owner = client.account.address;
    const report = await simulate(
      simulationClientFor(client.transport.url, base),
      {
        transactions: [{ from: owner, to: tx.to, data: tx.data, value: tx.value }],
        limits: toSimulationLimits(
          { ...tx.action, args: { ...tx.action.args, vault: owner } },
          {
            owner,
            expected: { assetsReceived: repaid, creditRedeemed: await credit() },
            slippageTolerance: 0n,
          },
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

  test('sells an assets target through the par withdrawal and a below-par offer fill, and reverts above the average price it reaches', async ({
    client,
  }) => {
    // A lend offer below par but above the borrow offer's tick makes the fill
    // cost more units than assets without selling under the amortized value,
    // so a cap between units and assets passes the builder.
    const { tx, sell, vault, market, marketId, adapter, credit } = await fixture(client, {
      lendTick: 5_500n,
    });
    const owner = client.account.address;
    // The adapter refuses below-par sales until the curator lifts its cap.
    const liftSellRate = encodeFunctionData({
      abi: midnightAdapterAbi,
      functionName: 'increaseMaxNetSellRate',
      args: [maxUint128],
    });
    await client.writeContract({
      address: adapter,
      abi: midnightAdapterAbi,
      functionName: 'submit',
      args: [liftSellRate],
    });
    await client.waitForTransactionReceipt({
      hash: await client.sendTransaction({ to: adapter, data: liftSellRate }),
    });
    const balance = () => client.balanceOf({ erc20: market.loanToken, owner: vault });
    const execute = async (to: Address, data: Hex) => {
      const hash = await client.sendTransaction({ to, data, value: 0n });
      const receipt = await client.waitForTransactionReceipt({ hash });
      expect(receipt.status).toBe('success');
      return {
        withdrawn: parseEventLogs({
          abi: midnightEventsAbi,
          eventName: 'Withdraw',
          logs: receipt.logs,
        }),
        fills: parseEventLogs({
          abi: midnightEventsAbi,
          eventName: 'Take',
          logs: receipt.logs,
        }),
      };
    };
    const simulationClient = simulationClientFor(client.transport.url, base);
    const check = (sale: typeof tx) =>
      simulate(
        simulationClient,
        {
          transactions: [{ from: owner, to: sale.to, data: sale.data, value: sale.value }],
          limits: toSimulationLimits(sale.action, { owner, slippageTolerance: 0n }),
        },
        { timeoutMs: 30_000 },
      );
    const creditBefore = await credit();

    // Price the credit left after the par withdrawal by selling all of it on a
    // throwaway snapshot, then target half of that fill on top of the par part.
    const priced = await client.snapshot();
    const {
      fills: [fullFill],
    } = await execute(tx.to, tx.data);
    await client.revert({ id: priced });
    const assets = repaid + fullFill!.args.sellerAssets / 2n;
    const minSellerPrice = (WAD * 95n) / 100n;
    const maxUnits = (assets * WAD) / minSellerPrice;
    const generous = sell({ type: 'assets', assets, maxUnfilledAssets: 0n, minSellerPrice });

    expect(await check(generous)).toMatchObject({
      ok: true,
      warnings: [],
      result: {
        verification: {
          operations: [
            {
              operation: 'midnightAdapterSell',
              adapter,
              marketId,
              account: adapter,
              receiver: vault,
              checkedLimits: {
                quote: { assetsReceived: assets, creditRedeemed: maxUnits },
              },
            },
          ],
        },
      },
    });

    const executed = await client.snapshot();
    const idleBefore = await balance();
    const { withdrawn, fills } = await execute(generous.to, generous.data);
    expect(withdrawn).toMatchObject([
      { args: { id_: marketId, onBehalf: adapter, units: repaid } },
    ]);
    expect(fills).toMatchObject([{ args: { id_: marketId, taker: adapter, maker: lender } }]);
    const filledUnits = fills[0]!.args.units;
    expect(filledUnits).toBeGreaterThan(0n);
    expect(filledUnits).toBeLessThan(creditBefore - repaid);
    expect((await balance()) - idleBefore).toBe(assets);
    const unitsSold = creditBefore - (await credit());
    expect(unitsSold).toBe(repaid + filledUnits);
    expect(unitsSold).toBeGreaterThan(assets);
    await client.revert({ id: executed });

    const { args: generousArgs, functionName } = decodeFunctionData({
      abi: midnightAdapterBundlesV1Abi,
      data: generous.data,
    });
    expect.assert(functionName === 'midnightAdapterBundlesV1SellWithAssetsTarget');
    const [orderAdapter, orderMarket, target, maxUnfilled, , offerFills, deadline] = generousArgs;
    // One wei above the average price the fill reaches. The offer is priced below it, so the builder refuses it.
    const args = [
      orderAdapter,
      orderMarket,
      target,
      maxUnfilled,
      (assets * WAD) / unitsSold + 1n,
      offerFills,
      deadline,
    ] as const;
    const tight = {
      ...generous,
      data: encodeFunctionData({ abi: midnightAdapterBundlesV1Abi, functionName, args }),
    };
    const reverted = await check(tight);
    expect(reverted).toMatchObject({
      ok: false,
      failures: [expect.any(SimulationRevertedError)],
    });
    const onchain = await client
      .simulateContract({
        address: tight.to,
        abi: midnightAdapterBundlesV1Abi,
        args,
        functionName,
        account: owner,
      })
      .catch((error: unknown) => error);
    expect(onchain).toBeInstanceOf(BaseError);
    expect(
      (onchain as BaseError).walk((error) => error instanceof ContractFunctionRevertedError),
    ).toMatchObject({ data: { errorName: 'SellerPriceTooLow' } });
  });
});
