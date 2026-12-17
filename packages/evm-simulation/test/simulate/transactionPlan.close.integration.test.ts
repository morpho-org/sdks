import { getChainAddresses } from '@morpho-org/blue-sdk';
import {
  computeCloseInterestBuffer,
  leverageDeadline,
  morphoViemExtension,
  prepareBlueClose,
} from '@morpho-org/morpho-sdk';
import { blueAbi } from '@morpho-org/morpho-sdk/abis';
import { markets } from '@morpho-org/morpho-test';
import { etchZeroExLeverageBundle } from '@morpho-org/morpho-test/leverage';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { readFileSync } from 'node:fs';
import {
  type Address,
  erc20Abi,
  getAddress,
  type Hex,
  isAddressEqual,
  maxUint256,
  parseEther,
} from 'viem';
import { base } from 'viem/chains';
import { expect, vi } from 'vitest';

import { simulateTransactionPlan } from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';
import { setZeroExQuoteDeadline } from './zeroExRecordedDeadline.js';

const bundle = vi.hoisted(() => '0x1111111111111111111111111111111111111111' as const);

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withZeroExLeverageBundle } =
    await import('../../src/test-helpers/zero-ex-leverage-registry.js');
  const { base: forkChain } = await import('viem/chains');
  return withZeroExLeverageBundle({
    actual: await importOriginal(),
    chainId: forkChain.id,
    bundle,
  });
});

const recording: {
  readonly blockNumber: string;
  readonly buyAmount: string;
  readonly maxSellAmount: string;
  readonly estimatedNetSellAmount: string;
  readonly transaction: { readonly to: Address; readonly data: Hex };
} = JSON.parse(
  readFileSync(
    new URL(
      '../../../morpho-sdk/test/fixtures/zeroExRecordedQuotes/b-weth-usdc-close-out.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

const market = markets[base.id].usdc_eth;
const user = getAddress('0x2222222222222222222222222222222222222222');
const { blue } = getChainAddresses(base.id);
const test = createViemTest(base, {
  forkUrl: process.env.BASE_RPC_URL ?? getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BigInt(recording.blockNumber),
});

test('Close: simulateTransactionPlan repays all debt through 0x, withdraws the collateral and closes the bundle grant', async ({
  client,
}) => {
  await etchZeroExLeverageBundle(client as unknown as AnvilTestClient, bundle);
  const collateral = parseEther('1');
  await client.deal({ erc20: market.collateralToken, account: user, amount: collateral });
  await client.setBalance({ address: user, value: collateral });
  await client.impersonateAccount({ address: user });
  await client.writeContract({
    account: user,
    address: market.collateralToken,
    abi: erc20Abi,
    functionName: 'approve',
    args: [blue, maxUint256],
  });
  await client.writeContract({
    account: user,
    address: blue,
    abi: blueAbi,
    functionName: 'supplyCollateral',
    args: [market, collateral, user, '0x'],
  });
  const buyAmount = BigInt(recording.buyAmount);
  await client.writeContract({
    account: user,
    address: blue,
    abi: blueAbi,
    functionName: 'borrow',
    args: [market, buyAmount - buyAmount / 10_000n, 0n, user, user],
  });
  await client.writeContract({
    account: user,
    address: market.loanToken,
    abi: erc20Abi,
    functionName: 'approve',
    args: [blue, maxUint256],
  });

  const entity = client.extend(morphoViemExtension()).morpho.blue(market, base.id);
  for (let attempt = 0; attempt < 6; attempt++) {
    const data = await entity.getLeverageData({ userAddress: user });
    const gap =
      buyAmount -
      data.position.accrueInterest(data.block.timestamp).borrowAssets -
      computeCloseInterestBuffer(data);
    if (gap === 0n) break;
    if (gap > 0n) {
      await client.writeContract({
        account: user,
        address: blue,
        abi: blueAbi,
        functionName: 'borrow',
        args: [market, gap, 0n, user, user],
      });
    } else {
      await client.writeContract({
        account: user,
        address: blue,
        abi: blueAbi,
        functionName: 'repay',
        args: [market, -gap, 0n, user, '0x'],
      });
    }
  }

  const leverageData = await entity.getLeverageData({ userAddress: user });
  const slippage = 5_000_000_000_000_000n;
  const maxSellAmount = BigInt(recording.maxSellAmount);
  const quote = {
    chainId: base.id,
    taker: bundle,
    txOrigin: user,
    slippage,
    sellToken: market.collateralToken,
    buyToken: market.loanToken,
    blockNumber: BigInt(recording.blockNumber),
    zid: 'recorded',
    mode: 'exactOutput',
    buyAmount,
    maxSellAmount,
    estimatedNetSellAmount: BigInt(recording.estimatedNetSellAmount),
    transaction: {
      to: recording.transaction.to,
      data: setZeroExQuoteDeadline(recording.transaction.data, leverageDeadline(leverageData)),
      value: 0n,
    },
  } as const;
  const params = {
    chainId: base.id,
    account: user,
    marketParams: market,
    leverageData,
    now: leverageData.block.timestamp,
    slippage,
    quote,
  };
  const plan = await prepareBlueClose(client, params);
  expect(plan.steps.map(({ action }) => action.type)).toEqual([
    'zeroExLeverageAuthorization',
    'blueClose',
    'zeroExLeverageRevocation',
  ]);

  const report = await simulateTransactionPlan(
    simulationClientFor(client.transport.url, base, 60_000),
    { plan, intent: { type: 'blueClose', params } },
    { timeoutMs: 60_000 },
  );
  if (!report.ok) throw report.failures[0];
  expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
    'blueLeverageClose',
  ]);
  expect(report.warnings).toEqual([]);
  const position = report.outcome.bluePositions.find(
    (delta) => delta.marketId === market.id && isAddressEqual(delta.account, user),
  );
  expect(position?.collateral).toBe(-collateral);
  expect(position?.borrowShares).toBe(-leverageData.position.borrowShares);
  expect(report.outcome.grants).not.toHaveLength(0);
  expect(report.outcome.grants.every(({ after }) => after === false || after === 0n)).toBe(true);
}, 120_000);
