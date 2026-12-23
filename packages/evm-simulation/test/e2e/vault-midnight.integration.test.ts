import { MarketParams } from '@morpho-org/blue-sdk';
import {
  prepareVaultV2MidnightRedeem,
  prepareVaultV2MidnightMakeLend,
  prepareVaultV2MidnightCancel,
  serializeTransactionPlan,
  parseTransactionPlan,
  type TransactionPlan,
  type TransactionPlanIntent,
} from '@morpho-org/morpho-sdk';
import { midnightAbi } from '@morpho-org/morpho-sdk/midnight/abis';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { midnightAdapterAbi } from '@morpho-org/morpho-ts/abis';
import { getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { parseEther } from 'viem';
import { base } from 'viem/chains';
import { expect } from 'vitest';

import { simulateTransactionPlan } from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: 73776595n,
  redactForkUrl: true,
});
test('simulates adapter redemption, cancellation and first Blue-funded publication', async ({
  client,
}) => {
  const context = {
    chainId: base.id,
    now: await client.timestamp(),
    calldataOrigin: '0x69000000aabbccdd11223344',
    account: '0xAED282B8aD9257BB1272e93aE63A32A53621e412',
    vault: '0x59eC7A35fa89d5f21E3100a2638772beF7e029d7',
    adapter: '0x813EA6A82278a6Cb3b6C8A9e3B3B84AbAce952eb',
  } as const;
  const { account, adapter } = context;
  const simulationClient = simulationClientFor(client.transport.url, base);
  const check = async (prepared: TransactionPlan, intent: TransactionPlanIntent) => {
    const plan = parseTransactionPlan(serializeTransactionPlan(prepared));
    const report = await simulateTransactionPlan(
      simulationClient,
      { plan, intent },
      { timeoutMs: 30000 },
    );
    expect(report).toMatchObject({ ok: true });
    if (intent.type === 'vaultV2MidnightRedeem') {
      expect(report).toMatchObject({ outcome: { midnightPositions: [{ account: adapter }] } });
    }
    if (intent.type === 'vaultV2MidnightMakeLend') {
      expect(report).toMatchObject({
        outcome: {
          grants: [
            { type: 'midnightSubRatifier', before: false, after: true },
            { type: 'midnightRootRatification', after: true },
          ],
        },
      });
    }
  };
  const market = await client.readContract({
    address: getChainAddress(base.id, 'midnight'),
    abi: midnightAbi,
    functionName: 'toMarket',
    args: ['0x9cd7239e8defa1c9094a094561559fc4310e3105942e281525dfaf208b03ac48'],
  });
  const redemption = { ...context, market, creditUnits: 100939n, withdrawable: 430596n };
  await check(await prepareVaultV2MidnightRedeem(client, redemption), {
    type: 'vaultV2MidnightRedeem',
    params: redemption,
  });
  // Disable the existing delegation on this local fork to exercise first use.
  const ratifier = getChainAddress(base.id, 'midnightAdapterRateRatifierV1');
  await client.impersonateAccount({ address: account });
  await client.setBalance({ address: account, value: parseEther('1') });
  await client.writeContract({
    account,
    address: adapter,
    abi: midnightAdapterAbi,
    functionName: 'setIsSubRatifier',
    args: [ratifier, false],
  });
  const isSubRatifier = await client.readContract({
    address: adapter,
    abi: midnightAdapterAbi,
    functionName: 'isSubRatifier',
    args: [ratifier],
  });
  expect(isSubRatifier).toBe(false);
  // The vault's first adapter funds from its cbBTC/USDC market at the pinned block.
  const order = {
    ...context,
    asset: market.loanToken,
    maxAssets: 1000000n,
    isSubRatifier,
    funding: {
      type: 'morphoMarketV1Adapter',
      adapter: '0xEF7b273b9109aD0b913c3Ba164BE84c24372c25b',
      marketParams: new MarketParams({
        loanToken: market.loanToken,
        collateralToken: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
        oracle: '0x663BECd10daE6C4A3Dcd89F1d76c1174199639B9',
        irm: '0x46415998764C29aB2a25CbeA6254146D50D22687',
        lltv: 860000000000000000n,
      }),
    },
    legs: [
      {
        market,
        start: await client.timestamp(),
        expiry: market.maturity - 43200n,
        tickSpacing: 4n,
        rate: 1000000000n,
      },
    ],
  } as const;
  const plan = await prepareVaultV2MidnightMakeLend(client, order);
  await check(plan, { type: 'vaultV2MidnightMakeLend', params: order });
  const post = plan.steps.at(-1)?.action;
  if (post?.type !== 'vaultV2MidnightPost') throw new Error('Missing post');
  const altered = await prepareVaultV2MidnightMakeLend(client, {
    ...order,
    maxAssets: order.maxAssets + 1n,
  });
  const alteredPost = altered.steps.at(-1)?.action;
  if (alteredPost?.type !== 'vaultV2MidnightPost') {
    throw new Error('Missing altered post');
  }
  const tampered = parseTransactionPlan(
    serializeTransactionPlan(plan).replace(post.inputs.payload, alteredPost.inputs.payload),
  );
  const rejected = await simulateTransactionPlan(simulationClient, {
    plan: tampered,
    intent: { type: 'vaultV2MidnightMakeLend', params: order },
  });
  expect(rejected).toMatchObject({ ok: false, failures: [{ reason: 'intentMismatch' }] });
  const cancellation = { ...context, group: post.inputs.group };
  await check(await prepareVaultV2MidnightCancel(client, cancellation), {
    type: 'vaultV2MidnightCancel',
    params: cancellation,
  });
});
