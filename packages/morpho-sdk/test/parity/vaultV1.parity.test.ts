import {
  AccrualVault,
  type AccrualVaultV2,
  DEFAULT_SLIPPAGE_TOLERANCE,
  MarketParams,
} from '@morpho-org/blue-sdk';
import { blueAbi, metaMorphoAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, type MockClientHandle, mockRead } from '@morpho-org/test/mock';
import { type Chain, erc20Abi } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect, test, vi } from 'vitest';

import { vaultBundlesV1Abi, vaultExitBundlesV1Abi } from '../../src/abis.js';
import { morphoViemExtension } from '../../src/client/index.js';
import { computeVaultMaxShareAllowance } from '../../src/helpers/index.js';
import {
  buildTransactions,
  parseTransactionPlan,
  prepareVaultV1Deposit,
  prepareVaultV1InKindRedeem,
  prepareVaultV1MigrateToV2,
  prepareVaultV1Redeem,
  prepareVaultV1Withdraw,
  serializeTransactionPlan,
} from '../../src/transactionPlan/index.js';
import {
  IN_KIND_ASSET,
  IN_KIND_USER,
  IN_KIND_VAULT,
  inKindMarketParams,
  inKindVaultV1Data,
  inKindVaultV2Data,
  secondInKindMarketParams,
} from '../fixtures/inKindRedeem.js';
import {
  caseAllowance,
  caseKinds,
  expectBothReject,
  expectParity,
  intentsFor,
  mockPermitDomain,
  mockSpending,
  nonceProbes,
} from '../helpers/parity.js';
import { signerAddress } from '../helpers/signer.js';
import { withChainTimestamp } from '../helpers/time.js';
import {
  DEADLINE,
  type DepositCase,
  FOREIGN_ADDRESS,
  type InKindRedeemCase,
  NOW,
  type RedeemCase,
  type VaultCase,
  type VaultV1Fixture,
  type VaultV2Fixture,
  type WithdrawCase,
} from './cases/vault.js';
import {
  type MigrateToV2Case,
  vaultV1DepositCases,
  vaultV1DepositRejections,
  vaultV1InKindRedeemCases,
  vaultV1InKindRedeemRejections,
  vaultV1MigrateToV2Cases,
  vaultV1MigrateToV2Rejections,
  vaultV1RedeemCases,
  vaultV1RedeemRejections,
  vaultV1WithdrawCases,
  vaultV1WithdrawRejections,
} from './cases/vaultV1.js';

const VAULT_BUNDLES = getChainAddress(mainnet.id, 'bundles.vaultBundlesV1');
const VAULT_EXIT_BUNDLES = getChainAddress(mainnet.id, 'bundles.vaultExitBundlesV1');
const MIGRATION_TARGET = '0x0000000000000000000000000000000000002001';
const MARKETS = {
  first: inKindMarketParams,
  second: secondInKindMarketParams,
  unknown: new MarketParams({
    ...inKindMarketParams,
    collateralToken: FOREIGN_ADDRESS,
  }),
};

// The in-kind fixtures stamp `lastUpdate` from the device clock; pin it so `NOW` matches the snapshot.
const vaultV1Data = (params?: VaultV1Fixture): AccrualVault =>
  withChainTimestamp(NOW, () => inKindVaultV1Data(params));
const vaultV2Data = (params?: VaultV2Fixture): AccrualVaultV2 =>
  withChainTimestamp(NOW, () => inKindVaultV2Data(params));

function setup(row: VaultCase) {
  const intents = intentsFor(row, { now: NOW, defaultDeadline: DEADLINE });
  const handle = createMockClient(mainnet);
  const chainId = row.chainId ?? mainnet.id;
  return {
    handle,
    intents,
    chainId,
    deadline: intents.entity.deadline ?? NOW + 7_200n,
    vault: () =>
      handle.client
        .extend(morphoViemExtension(intents.extension))
        .morpho.vaultV1(IN_KIND_VAULT, chainId),
  };
}

function mockShareSpending({
  handle,
  row,
  spender,
  minimum,
}: {
  readonly handle: MockClientHandle<Chain>;
  readonly row: VaultCase;
  readonly spender: typeof VAULT_BUNDLES;
  readonly minimum: () => bigint;
}) {
  mockSpending(handle, {
    token: IN_KIND_VAULT,
    owner: signerAddress,
    spender,
    allowance: caseAllowance(row, minimum),
  });
}

const noMinimum = () => {
  throw new Error('This case states its allowance explicitly');
};

function deposit(row: DepositCase<VaultV1Fixture>) {
  const { handle, intents, chainId, deadline, vault } = setup(row);
  const asset = row.asset ?? IN_KIND_ASSET;
  const assets = row.assets ?? 1_000n;
  const fixture = vaultV1Data(row.vault);
  const vaultData = new AccrualVault({ ...fixture, asset }, [...fixture.allocations.values()]);
  if (!row.native) {
    mockSpending(handle, {
      token: asset,
      owner: signerAddress,
      spender: VAULT_BUNDLES,
      allowance: caseAllowance(row, () => assets),
      nonce: row.nonce,
    });
    mockPermitDomain(handle, {
      token: asset,
      permitDomain: row.permitDomain ?? 'eip712Domain',
    });
  }
  return {
    handle,
    asset,
    deadline,
    vaultData,
    plan: () =>
      prepareVaultV1Deposit(handle.client, {
        vault: vaultData,
        chainId,
        account: signerAddress,
        assets,
        slippageTolerance: row.slippageTolerance,
        ...(row.native && { funding: { type: 'native' } }),
        ...intents.plan,
      }),
    entity: () =>
      vault().deposit({
        ...(row.native ? { nativeAmount: assets } : { amount: assets }),
        vaultData,
        userAddress: signerAddress,
        slippageTolerance: row.slippageTolerance,
        ...intents.entity,
      }),
  };
}

function withdraw(row: WithdrawCase<VaultV1Fixture>) {
  const { handle, intents, chainId, deadline, vault } = setup(row);
  const assets = row.assets ?? 100n;
  const vaultData = vaultV1Data(row.vault);
  mockShareSpending({
    handle,
    row,
    spender: VAULT_BUNDLES,
    minimum: () =>
      computeVaultMaxShareAllowance({
        vaultData,
        deadline,
        assets,
        slippageTolerance: row.slippageTolerance ?? DEFAULT_SLIPPAGE_TOLERANCE,
      }),
  });
  return {
    plan: () =>
      prepareVaultV1Withdraw(handle.client, {
        vault: vaultData,
        chainId,
        account: signerAddress,
        assets,
        slippageTolerance: row.slippageTolerance,
        ...intents.plan,
      }),
    entity: () =>
      vault().withdraw({
        amount: assets,
        vaultData,
        userAddress: signerAddress,
        slippageTolerance: row.slippageTolerance,
        ...intents.entity,
      }),
  };
}

function redeem(row: RedeemCase<VaultV1Fixture>) {
  const { handle, intents, chainId, vault } = setup(row);
  const shares = row.shares ?? 100n;
  const vaultData = vaultV1Data(row.vault);
  mockShareSpending({
    handle,
    row,
    spender: VAULT_BUNDLES,
    minimum: () => shares,
  });
  return {
    plan: () =>
      prepareVaultV1Redeem(handle.client, {
        shareToken: vaultData,
        chainId,
        account: signerAddress,
        shares,
        ...intents.plan,
      }),
    entity: () => {
      const entity = vault();
      // The entity re-fetches the vault for share-permit metadata; serve it the snapshot the plan caller supplies.
      vi.spyOn(
        entity as unknown as { getDataWithChainCheck: typeof entity.getData },
        'getDataWithChainCheck',
      ).mockResolvedValue(vaultData);
      return entity.redeem({
        shares,
        userAddress: signerAddress,
        ...intents.entity,
      });
    },
  };
}

function migrateToV2(row: MigrateToV2Case) {
  const { handle, intents, chainId, deadline, vault } = setup(row);
  const sourceVault = vaultV1Data(row.source);
  const targetVault = vaultV2Data({ address: MIGRATION_TARGET, ...row.target });
  const value = row.amount ?? 100n;
  const amount = row.mode === 'assets' ? { assets: value } : { shares: value };
  mockShareSpending({
    handle,
    row,
    spender: VAULT_BUNDLES,
    minimum: () =>
      row.mode === 'shares'
        ? value
        : computeVaultMaxShareAllowance({
            vaultData: sourceVault,
            deadline,
            assets: value,
            slippageTolerance: row.slippageTolerance ?? DEFAULT_SLIPPAGE_TOLERANCE,
          }),
  });
  return {
    deadline,
    targetVault,
    plan: () =>
      prepareVaultV1MigrateToV2(handle.client, {
        sourceVault,
        targetVault,
        chainId,
        account: signerAddress,
        slippageTolerance: row.slippageTolerance,
        ...amount,
        ...intents.plan,
      }),
    entity: () =>
      vault().migrateToV2({
        sourceVault,
        targetVault,
        userAddress: signerAddress,
        slippageTolerance: row.slippageTolerance,
        ...amount,
        ...intents.entity,
      }),
  };
}

function inKindRedeem(row: InKindRedeemCase<VaultV1Fixture>) {
  const { handle, intents, chainId, vault } = setup(row);
  const assets = row.assets ?? 100n;
  const vaultData = vaultV1Data(row.vault);
  const marketParamsList = (row.markets ?? ['first']).map((market) => MARKETS[market]);
  const blue = getChainAddress(mainnet.id, 'blue');
  mockShareSpending({
    handle,
    row,
    spender: VAULT_EXIT_BUNDLES,
    minimum: noMinimum,
  });
  mockRead(handle, {
    address: IN_KIND_ASSET,
    abi: erc20Abi,
    functionName: 'balanceOf',
    result: row.blueBalance ?? 1_000n,
  });
  mockRead(handle, {
    address: IN_KIND_VAULT,
    abi: metaMorphoAbi,
    functionName: 'MORPHO',
    result: row.morpho ?? blue,
  });
  mockRead(handle, {
    address: blue,
    abi: blueAbi,
    functionName: 'feeRecipient',
    result: row.blueFeeRecipient ?? IN_KIND_USER,
  });
  return {
    plan: () =>
      prepareVaultV1InKindRedeem(handle.client, {
        vault: vaultData,
        marketParamsList,
        chainId,
        account: signerAddress,
        assets,
        ...intents.plan,
      }),
    entity: () =>
      vault().inKindRedeem({
        vaultData,
        marketParamsList,
        amount: assets,
        userAddress: signerAddress,
        ...intents.entity,
      }),
  };
}

describe('Vault V1 deposit parity', () => {
  test.each(vaultV1DepositCases)('$name', async (row) => {
    const { plan, entity, handle, asset, deadline, vaultData } = deposit(row);
    const forecasts = vi.spyOn(vaultData, 'accrueInterest');
    const prepared = await plan();
    const planForecasts = new Set(forecasts.mock.calls.map(([to]) => to));
    const planNonceProbes = nonceProbes(handle, asset);
    forecasts.mockClear();
    await expectParity({
      plan: prepared,
      entity: entity(),
      abi: vaultBundlesV1Abi,
      kinds: caseKinds(row),
    });
    if (row.noNonceProbe) {
      expect(planNonceProbes).toEqual([]);
      expect(nonceProbes(handle, asset)).toEqual([]);
    }
    if (row.forecastsDeadline) {
      expect(planForecasts).toEqual(new Set([deadline]));
      expect(new Set(forecasts.mock.calls.map(([to]) => to))).toEqual(new Set([deadline]));
    }
    if (row.native) {
      expect(buildTransactions(prepared).at(-1)?.value).toBe(row.assets ?? 1_000n);
    }
  });

  test.each(vaultV1DepositRejections)('rejects $name', async (row) => {
    await expectBothReject(deposit(row), row.errors);
  });

  test('documented difference: the plan appends an origin above 4 bytes that the entity drops', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { plan, entity } = deposit({
      name: '5-byte origin',
      spending: 'sufficient',
      calldataOrigin: '0xdeadbeef00',
    });
    const prepared = await plan();
    const output = entity();
    expect(await output.getRequirements()).toEqual([]);
    const entityTx = output.buildTx();
    const planTxs = buildTransactions(prepared);
    expect(planTxs).toHaveLength(1);
    expect({
      to: planTxs[0]?.to,
      value: planTxs[0]?.value,
      data: planTxs[0]?.data,
    }).toEqual({
      to: entityTx.to,
      value: entityTx.value,
      data: `${entityTx.data}deadbeef00`,
    });
    expect(warn).toHaveBeenCalledWith('Invalid calldata origin:\n', expect.anything());
    warn.mockRestore();
  });
});

describe('Vault V1 withdraw parity', () => {
  test.each(vaultV1WithdrawCases)('$name', async (row) => {
    const { plan, entity } = withdraw(row);
    const prepared = await plan();
    if (row.slippageTolerance !== undefined) {
      const saved = serializeTransactionPlan(prepared);
      expect(saved).not.toContain('"slippageTolerance"');
      expect(parseTransactionPlan(saved)).toEqual(prepared);
    }
    await expectParity({
      plan: prepared,
      entity: entity(),
      abi: vaultBundlesV1Abi,
      kinds: caseKinds(row),
    });
  });

  test.each(vaultV1WithdrawRejections)('rejects $name', async (row) => {
    await expectBothReject(withdraw(row), row.errors);
  });
});

describe('Vault V1 redeem parity', () => {
  test.each(vaultV1RedeemCases)('$name', async (row) => {
    const { plan, entity } = redeem(row);
    await expectParity({
      plan: await plan(),
      entity: entity(),
      abi: vaultBundlesV1Abi,
      kinds: caseKinds(row),
    });
  });

  test.each(vaultV1RedeemRejections)('rejects $name', async (row) => {
    await expectBothReject(redeem(row), row.errors);
  });
});

describe('Vault V1 migrateToV2 parity', () => {
  test.each(vaultV1MigrateToV2Cases)('$name', async (row) => {
    const { plan, entity, deadline, targetVault } = migrateToV2(row);
    const forecasts = vi.spyOn(targetVault, 'accrueInterest');
    const prepared = await plan();
    const planForecasts = new Set(forecasts.mock.calls.map(([to]) => to));
    forecasts.mockClear();
    await expectParity({
      plan: prepared,
      entity: entity(),
      abi: vaultBundlesV1Abi,
      kinds: caseKinds(row),
    });
    if (row.forecastsDeadline) {
      expect(planForecasts).toEqual(new Set([deadline]));
      expect(new Set(forecasts.mock.calls.map(([to]) => to))).toEqual(new Set([deadline]));
    }
  });

  test.each(vaultV1MigrateToV2Rejections)('rejects $name', async (row) => {
    await expectBothReject(migrateToV2(row), row.errors);
  });
});

describe('Vault V1 inKindRedeem parity', () => {
  test.each(vaultV1InKindRedeemCases)('$name', async (row) => {
    const { plan, entity } = inKindRedeem(row);
    await expectParity({
      plan: await plan(),
      entity: entity(),
      abi: vaultExitBundlesV1Abi,
      kinds: caseKinds(row),
    });
  });

  test.each(vaultV1InKindRedeemRejections)('rejects $name', async (row) => {
    await expectBothReject(inKindRedeem(row), row.errors);
  });
});
