import type { AnvilTestClient } from '@morpho-org/test';

import { prepareVaultV2ForceWithdraw } from '@morpho-org/morpho-sdk';
import { fetchAccrualVaultV2 } from '@morpho-org/morpho-sdk/fetch';
import { type Address, parseUnits } from 'viem';
import { mainnet } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import { simulateTransactionPlan, TransactionPlanSimulationError } from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';
import { test } from '../setup.js';

const KEYROCK_VAULT_V2: Address = '0x04422053aDDbc9bB2759b248B574e3FCA76Bc145';
const REFERRAL_RECIPIENT: Address = '0x0000000000000000000000000000000000000F1E';

const clientFor = (client: AnvilTestClient<typeof mainnet>) =>
  simulationClientFor(client.transport.url, mainnet, 30_000);

describe.sequential('simulateTransactionPlan: Vault V2 force withdrawal on a mainnet fork', () => {
  test('a force withdrawal beyond the idle balance with a referral fee passes on the preview payout; a plan without the fee fails as intentMismatch', async ({
    client,
  }) => {
    const owner = client.account.address;
    const vault = await fetchAccrualVaultV2(KEYROCK_VAULT_V2, client);
    const assets = vault.assetBalance + parseUnits('5', 6);
    await client.deal({ erc20: KEYROCK_VAULT_V2, amount: vault.toShares(assets * 2n) });
    const { number: blockNumber, timestamp: now } = await client.getBlock();
    const params = {
      chainId: mainnet.id,
      account: owner,
      vault,
      assets,
      referralFee: { bps: 10, recipient: REFERRAL_RECIPIENT },
      now,
      expiresAt: Number(now + 3_600n),
    };
    const plan = await prepareVaultV2ForceWithdraw(client, params);
    const report = await simulateTransactionPlan(clientFor(client), {
      plan,
      intent: { type: 'vaultV2ForceWithdraw', params },
      blockNumber,
    });
    if (!report.ok) throw report.failures[0];
    expect(report.result.verification.operations.at(-1)).toMatchObject({
      operation: 'vaultV2ForceWithdraw',
      vault: KEYROCK_VAULT_V2,
      checkedLimits: {
        quote: { assetsReceived: expect.any(BigInt), sharesBurned: expect.any(BigInt) },
      },
    });

    const { referralFee: _, ...withoutFee } = params;
    const other = await simulateTransactionPlan(clientFor(client), {
      plan: await prepareVaultV2ForceWithdraw(client, withoutFee),
      intent: { type: 'vaultV2ForceWithdraw', params },
      blockNumber,
    });
    assert(!other.ok);
    expect(other.failures).toEqual([expect.any(TransactionPlanSimulationError)]);
    expect(other.failures[0]).toMatchObject({ reason: 'intentMismatch' });
  });
});
