import type { AnvilTestClient } from '@morpho-org/test';

import { AccrualVaultV2MorphoMarketV1AdapterV2 } from '@morpho-org/blue-sdk';
import { prepareVaultV1InKindRedeem, prepareVaultV2InKindRedeem } from '@morpho-org/morpho-sdk';
import { fetchAccrualVault, fetchAccrualVaultV2 } from '@morpho-org/morpho-sdk/fetch';
import { vaults } from '@morpho-org/morpho-test';
import { type Address, parseUnits } from 'viem';
import { mainnet } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import {
  simulateTransactionPlan,
  type TransactionPlanSimulationReport,
  TransactionPlanSimulationError,
} from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';
import { test } from '../setup.js';

const STEAKHOUSE_USDC_VAULT_V1 = vaults[mainnet.id].steakUsdc.address;
const KEYROCK_VAULT_V2: Address = '0x04422053aDDbc9bB2759b248B574e3FCA76Bc145';

const clientFor = (client: AnvilTestClient<typeof mainnet>) =>
  simulationClientFor(client.transport.url, mainnet, 30_000);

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

describe.sequential('simulateTransactionPlan: in-kind exits on a mainnet fork', () => {
  test('Vault V1 in-kind exit: passes on the burn cap and per-market share floors quoted from the intent; another amount fails as intentMismatch', async ({
    client,
  }) => {
    const owner = client.account.address;
    const vault = await fetchAccrualVault(STEAKHOUSE_USDC_VAULT_V1, client);
    const assets = parseUnits('5', 6);
    await client.deal({ erc20: STEAKHOUSE_USDC_VAULT_V1, amount: vault.toShares(assets * 2n) });
    const marketParamsList = [...vault.allocations.values()]
      .filter(
        ({ config, position }) =>
          config.enabled && position.supplyAssets > assets && position.market.liquidity > assets,
      )
      .slice(0, 1)
      .map(({ position }) => position.market.params);
    assert(marketParamsList.length === 1);
    const { blockNumber, now, expiresAt } = await latestBlock(client);
    const params = {
      chainId: mainnet.id,
      account: owner,
      vault,
      assets,
      marketParamsList,
      now,
      expiresAt,
    };
    const plan = await prepareVaultV1InKindRedeem(client, params);
    const report = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan,
        intent: { type: 'vaultV1InKindRedeem', params },
        blockNumber,
      }),
    );
    const operation = report.result.verification.operations.at(-1);
    expect(operation).toMatchObject({
      operation: 'vaultV1InKindRedeem',
      vault: STEAKHOUSE_USDC_VAULT_V1,
      checkedLimits: {
        quote: {
          sharesBurned: expect.any(BigInt),
          positions: [{ marketId: marketParamsList[0]!.id, supplyShares: expect.any(BigInt) }],
        },
      },
    });

    const other = await simulateTransactionPlan(clientFor(client), {
      plan,
      intent: { type: 'vaultV1InKindRedeem', params: { ...params, assets: assets + 1n } },
      blockNumber,
    });
    expect(failedAt(other)).toMatchObject({ reason: 'intentMismatch', field: 'inputs.assets' });
  });

  test('Vault V2 in-kind exit beyond the idle balance: passes on the idle payout and delivered share floors quoted from the intent', async ({
    client,
  }) => {
    const owner = client.account.address;
    const vault = await fetchAccrualVaultV2(KEYROCK_VAULT_V2, client);
    const adapter = vault.accrualAdapters[0];
    assert(adapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2);
    const marketParamsList = adapter.markets
      .filter((market) => (adapter.supplyShares[market.id] ?? 0n) > 0n)
      .map((market) => market.params);
    const assets = vault.assetBalance + parseUnits('5', 6);
    await client.deal({ erc20: KEYROCK_VAULT_V2, amount: vault.toShares(assets * 2n) });
    const { blockNumber, now, expiresAt } = await latestBlock(client);
    const params = {
      chainId: mainnet.id,
      account: owner,
      vault,
      assets,
      marketParamsList,
      now,
      expiresAt,
    };
    const plan = await prepareVaultV2InKindRedeem(client, params);
    const report = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan,
        intent: { type: 'vaultV2InKindRedeem', params },
        blockNumber,
      }),
    );
    const { quote } = (
      report.result.verification.operations.at(-1) as {
        readonly checkedLimits: {
          readonly quote: {
            readonly positions?: readonly unknown[];
            readonly assetsReceived?: bigint;
          };
        };
      }
    ).checkedLimits;
    expect(quote.positions?.length).toBeGreaterThan(0);
    if (vault.assetBalance > 0n) expect(quote.assetsReceived).toBe(vault.assetBalance);
  });
});
