import { prepareMidnightMakeBorrow, prepareMidnightSupplyCollateral } from '@morpho-org/morpho-sdk';
import { MAX_TICK } from '@morpho-org/morpho-sdk/midnight/constants';
import { MarketParams, Offer, Tree } from '@morpho-org/morpho-sdk/midnight/entities';
import { MarketUtils } from '@morpho-org/morpho-sdk/midnight/utils';
import {
  createE2eMidnightMarket,
  E2E_MIDNIGHT_WALLETS,
  fundE2eMidnightWallets,
} from '@morpho-org/morpho-test/midnight';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { type AnvilTestClient, BASE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { type Chain, concatHex, maxUint128, numberToHex, toHex, zeroAddress } from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

import { simulateTransactionPlan } from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';

// Typed as the generic chain the Midnight E2E helpers accept.
const chain: Chain = base;
const test = createViemTest(chain, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_FORK_BLOCK,
});

const { A: maker } = E2E_MIDNIGHT_WALLETS;
const clientFor = (client: AnvilTestClient<Chain>) =>
  simulationClientFor(client.transport.url, base, 30_000);

describe.sequential('simulateTransactionPlan on a Base fork with Midnight', () => {
  test('Midnight maker publication: a real plan passes as an exact publication effect', async ({
    client,
  }) => {
    const { timestamp: now } = await client.getBlock();
    const maturity = (now / 86_400n + 365n) * 86_400n + 15n * 3_600n;
    const { params: market } = await createE2eMidnightMarket(client, base.id, { maturity });
    await fundE2eMidnightWallets(client, { wallets: { A: {} } });
    const offer = Offer.create({
      market,
      ratifier: getChainAddress(base.id, 'priceRatifierV1'),
      buy: false,
      maker,
      start: now - 100n,
      expiry: now + 1_800n,
      tick: MAX_TICK,
      maxUnits: 1_000_000n,
      group: numberToHex(2, { size: 32 }),
    });
    const offers = Tree.create({ type: 'priceV1', entries: [{ offer }] });
    const params = {
      chainId: base.id,
      account: maker,
      now,
      cancellations: [{ group: numberToHex(1, { size: 32 }), maxConsumed: maxUint128 }],
      offers,
      // The mempool API is outside the fork; simulation does not depend on its verdict.
      validation: false as const,
    };
    const plan = await prepareMidnightMakeBorrow(client, params);
    expect(plan.steps.map(({ action }) => action.type)).toEqual([
      'midnightAuthorization',
      'midnightMakeBorrow',
    ]);
    expect(plan.signatureRequests).toEqual([]);
    const report = await simulateTransactionPlan(clientFor(client), {
      plan,
      intent: { type: 'midnightMakeBorrow', params },
    });
    expect(report.ok ? undefined : report.failures[0]).toBeUndefined();
  }, 180_000);

  test('Midnight collateral supply: a real plan into a market it creates passes its derived limit; a plan for less fails', async ({
    client,
  }) => {
    const account = client.account.address;
    const midnight = getChainAddress(base.id, 'midnight');
    const usdc = getChainAddress(base.id, 'usdc');
    const wNative = getChainAddress(base.id, 'wNative');
    const oracle = '0x0000000000000000000000000000000000080001';
    const { timestamp: now } = await client.getBlock();
    // A fixed price-1 oracle: PUSH32 price, MSTORE at 0, RETURN 32 bytes.
    await client.setCode({
      address: oracle,
      bytecode: concatHex(['0x7f', toHex(10n ** 36n, { size: 32 }), '0x60005260206000f3']),
    });
    const market = new MarketParams({
      chainId: base.id,
      midnight,
      loanToken: usdc,
      collateralParams: [usdc, wNative].map((token) => ({
        token,
        lltv: 770_000_000_000_000_000n,
        liquidationCursor: 300_000_000_000_000_000n,
        oracle,
      })),
      maturity: now + 86_400n,
      rcfThreshold: 0n,
      enterGate: zeroAddress,
      liquidatorGate: zeroAddress,
    });
    const collateralIndex = 1n;
    const { token } = MarketUtils.getCollateralByIndex(market, collateralIndex);
    const collateralAssets = 100n;
    await client.deal({ erc20: token, account, amount: collateralAssets });
    await client.approve({ address: token, args: [midnight, collateralAssets] });
    const params = {
      chainId: base.id,
      account,
      market,
      collateralIndex,
      collateralAssets,
      now,
    };
    const plan = await prepareMidnightSupplyCollateral(client, params);
    const intent = { type: 'midnightSupplyCollateral', params } as const;
    const report = await simulateTransactionPlan(clientFor(client), { plan, intent });
    if (!report.ok) throw report.failures[0];
    expect(report.warnings).toEqual([]);
    expect(report.result.verification.operations.map(({ operation }) => operation)).toEqual([
      'midnightSupplyCollateral',
    ]);
    const less = await prepareMidnightSupplyCollateral(client, {
      ...params,
      collateralAssets: collateralAssets / 2n,
    });
    const mismatch = await simulateTransactionPlan(clientFor(client), { plan: less, intent });
    expect(mismatch.ok ? undefined : mismatch.failures[0]).toMatchObject({
      reason: 'intentMismatch',
      field: 'inputs.collateralAssets',
    });
  }, 180_000);
});
