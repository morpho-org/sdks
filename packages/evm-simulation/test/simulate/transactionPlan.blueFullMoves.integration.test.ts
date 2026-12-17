import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams } from '@morpho-org/blue-sdk';
import {
  applySignatures,
  getPendingSignatureRequests,
  prepareBlueRefinance,
  prepareBlueWithdrawBuyCallback,
  type TransactionPlan,
} from '@morpho-org/morpho-sdk';
import { blueAbi, midnightBlueBuyCallbackFactoryAbi } from '@morpho-org/morpho-sdk/abis';
import { getChainAddresses } from '@morpho-org/morpho-sdk/addresses';
import { fetchBlueAccrualPosition } from '@morpho-org/morpho-sdk/fetch';
import { markets } from '@morpho-org/morpho-test';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { type Address, isAddressEqual, maxUint256, parseEther, parseUnits, toHex } from 'viem';
import { mainnet } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import {
  simulateTransactionPlan,
  type TransactionPlanSimulationReport,
  TransactionPlanSimulationError,
} from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';
import { seededMarketData, test } from '../setup.js';

const SOURCE = markets[mainnet.id].eth_wstEth;
const DESTINATION = markets[mainnet.id].eth_wstEth_2;
const CBBTC_USDC = new MarketParams({
  loanToken: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  collateralToken: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
  oracle: '0xA6D6950c9F177F1De7f7757FB33539e3Ec60182a',
  irm: '0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC',
  lltv: 860_000_000_000_000_000n,
});
const REFERRAL_RECIPIENT: Address = '0x0000000000000000000000000000000000000F1E';

const clientFor = (client: AnvilTestClient<typeof mainnet>) =>
  simulationClientFor(client.transport.url, mainnet, 30_000);

const signPlan = async (client: AnvilTestClient<typeof mainnet>, plan: TransactionPlan) =>
  applySignatures(
    plan,
    await Promise.all(
      getPendingSignatureRequests(plan).map(async (request) => ({
        id: request.id,
        signature: await client.signTypedData(request.typedData),
      })),
    ),
  );

const latestBlock = async (client: AnvilTestClient<typeof mainnet>) => {
  const { number, timestamp } = await client.getBlock();
  return { blockNumber: number, now: timestamp, expiresAt: Number(timestamp + 3_600n) };
};

type Passing = Extract<TransactionPlanSimulationReport, { readonly ok: true }>;

const passed = (report: TransactionPlanSimulationReport): Passing => {
  if (!report.ok) throw report.failures[0];
  expect(report.warnings).toEqual([]);
  return report;
};

const failedAt = (report: TransactionPlanSimulationReport) => {
  assert(!report.ok);
  expect(report.failures).toEqual([expect.any(TransactionPlanSimulationError)]);
  return report.failures[0];
};

const snapshotOf = async (
  client: AnvilTestClient<typeof mainnet>,
  { user, marketParams }: { readonly user: Address; readonly marketParams: MarketParams },
) => {
  const position = await fetchBlueAccrualPosition(user, marketParams.id, client);
  return {
    marketId: marketParams.id,
    marketData: { chainId: mainnet.id, market: position.market },
    positionData: { chainId: mainnet.id, position },
  };
};

/** Opens a wstETH/WETH borrow on {@link SOURCE} and funds {@link DESTINATION} to receive it. */
const openSourceBorrow = async (client: AnvilTestClient<typeof mainnet>) => {
  const owner = client.account.address;
  const { blue } = getChainAddresses(mainnet.id);
  const liquidity = parseEther('10');
  const collateral = parseEther('5');
  await seededMarketData(client, SOURCE);
  await seededMarketData(client, DESTINATION);
  await client.deal({ erc20: SOURCE.loanToken, amount: liquidity * 2n });
  await client.approve({ address: SOURCE.loanToken, args: [blue, maxUint256] });
  for (const market of [SOURCE, DESTINATION]) {
    await client.writeContract({
      address: blue,
      abi: blueAbi,
      functionName: 'supply',
      args: [market, liquidity, 0n, REFERRAL_RECIPIENT, '0x'],
    });
  }
  await client.deal({ erc20: SOURCE.collateralToken, amount: collateral });
  await client.approve({ address: SOURCE.collateralToken, args: [blue, collateral] });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'supplyCollateral',
    args: [SOURCE, collateral, owner, '0x'],
  });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'borrow',
    args: [SOURCE, parseEther('1'), 0n, owner, owner],
  });
  return { owner, collateral };
};

describe.sequential('simulateTransactionPlan: Blue full moves on a mainnet fork', () => {
  test('Blue refinance with a referral fee: preview and final pass on limits quoted from the intent, burning every source borrow share within the destination cap', async ({
    client,
  }) => {
    const { owner, collateral } = await openSourceBorrow(client);
    const { blockNumber, now, expiresAt } = await latestBlock(client);
    const params = {
      chainId: mainnet.id,
      account: owner,
      source: await snapshotOf(client, { user: owner, marketParams: SOURCE }),
      destination: await snapshotOf(client, { user: owner, marketParams: DESTINATION }),
      referralFee: { bps: 10, recipient: REFERRAL_RECIPIENT },
      supportSignature: true,
      now,
      expiresAt,
    };
    const intent = { type: 'blueRefinance', params } as const;
    const unsigned = await prepareBlueRefinance(client, params);
    expect(unsigned.signatureRequests.map(({ kind }) => kind)).toEqual(['morphoAuthorization']);
    const sourceShares = params.source.positionData.position.borrowShares;

    passed(
      await simulateTransactionPlan(clientFor(client), {
        plan: unsigned,
        intent,
        preview: true,
        blockNumber,
      }),
    );
    const final = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan: await signPlan(client, unsigned),
        intent,
        blockNumber,
      }),
    );
    const [operation] = final.result.verification.operations;
    expect(operation).toMatchObject({
      operation: 'blueRefinance',
      sourceMarketId: SOURCE.id,
      targetMarketId: DESTINATION.id,
      checkedLimits: { quote: { sharesBurned: sourceShares } },
    });
    const cap = (operation as { checkedLimits: { quote: { sharesMinted: bigint } } }).checkedLimits
      .quote.sharesMinted;
    const positionOf = (marketId: string) =>
      final.outcome.bluePositions.find(
        (position) => isAddressEqual(position.account, owner) && position.marketId === marketId,
      );
    // Outcome positions are deltas: the whole source position leaves and lands on the destination.
    expect(positionOf(SOURCE.id)).toMatchObject({
      borrowShares: -sourceShares,
      collateral: -collateral,
    });
    const destination = positionOf(DESTINATION.id);
    expect(destination).toMatchObject({ collateral });
    expect(destination?.borrowShares).toBeGreaterThan(0n);
    expect(destination?.borrowShares).toBeLessThanOrEqual(cap);
  });

  test('Blue refinance: a plan prepared without the intent referral fee fails as intentMismatch before the run', async ({
    client,
  }) => {
    const { owner } = await openSourceBorrow(client);
    const { blockNumber, now, expiresAt } = await latestBlock(client);
    const params = {
      chainId: mainnet.id,
      account: owner,
      source: await snapshotOf(client, { user: owner, marketParams: SOURCE }),
      destination: await snapshotOf(client, { user: owner, marketParams: DESTINATION }),
      supportSignature: true,
      now,
      expiresAt,
    };
    const plan = await signPlan(client, await prepareBlueRefinance(client, params));
    const report = await simulateTransactionPlan(clientFor(client), {
      plan,
      intent: {
        type: 'blueRefinance',
        params: { ...params, referralFee: { bps: 10, recipient: REFERRAL_RECIPIENT } },
      },
      blockNumber,
    });
    // The fee adds destination debt, so the first signed term it changes is the LTV cap.
    expect(failedAt(report)).toMatchObject({ reason: 'intentMismatch', field: 'inputs.maxLtv' });
  });

  test('BlueBuyCallback withdrawal: passes on the intent quote, burning every callback share and paying the owner at least the snapshot assets; a plan for an older snapshot fails as intentMismatch', async ({
    client,
  }) => {
    const owner = client.account.address;
    const { blue } = getChainAddresses(mainnet.id);
    const factory = getChainAddress(mainnet.id, 'midnightBlueBuyCallbackFactory');
    const { result: callback, request } = await client.simulateContract({
      address: factory,
      abi: midnightBlueBuyCallbackFactoryAbi,
      functionName: 'createBlueBuyCallback',
      args: [owner, toHex(1n, { size: 32 })],
    });
    await client.writeContract(request);
    const assets = parseUnits('1000', 6);
    await client.deal({ erc20: CBBTC_USDC.loanToken, amount: assets * 2n });
    await client.approve({ address: CBBTC_USDC.loanToken, args: [blue, maxUint256] });
    const supply = () =>
      client.writeContract({
        address: blue,
        abi: blueAbi,
        functionName: 'supply',
        args: [CBBTC_USDC, assets, 0n, callback, '0x'],
      });
    await supply();
    const snapshot = await snapshotOf(client, { user: callback, marketParams: CBBTC_USDC });
    const { blockNumber, now, expiresAt } = await latestBlock(client);
    const params = {
      chainId: mainnet.id,
      account: owner,
      callbackAddress: callback,
      ...snapshot,
      now,
      expiresAt,
    };
    const intent = { type: 'blueWithdrawBuyCallback', params } as const;
    const plan = await prepareBlueWithdrawBuyCallback(client, params);
    const { position } = snapshot.positionData;
    const final = passed(
      await simulateTransactionPlan(clientFor(client), { plan, intent, blockNumber }),
    );
    expect(final.result.verification.operations[0]).toMatchObject({
      operation: 'blueWithdraw',
      account: callback,
      receiver: owner,
      checkedLimits: {
        quote: { sharesBurned: position.supplyShares, assetsReceived: position.supplyAssets },
      },
    });

    await supply();
    const later = await latestBlock(client);
    const report = await simulateTransactionPlan(clientFor(client), {
      plan,
      intent: {
        type: 'blueWithdrawBuyCallback',
        params: {
          ...params,
          ...(await snapshotOf(client, { user: callback, marketParams: CBBTC_USDC })),
        },
      },
      blockNumber: later.blockNumber,
    });
    expect(failedAt(report)).toMatchObject({ reason: 'intentMismatch', field: 'inputs.shares' });
  });
});
