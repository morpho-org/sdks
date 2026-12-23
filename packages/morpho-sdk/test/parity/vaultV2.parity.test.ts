import { AccrualVaultV2, DEFAULT_SLIPPAGE_TOLERANCE, MarketParams } from '@morpho-org/blue-sdk';
import { vaultV2Abi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, type MockClientHandle, mockRead } from '@morpho-org/test/mock';
import { type Address, type Chain, decodeFunctionData, erc20Abi } from 'viem';
import { mainnet } from 'viem/chains';
import { assert, describe, expect, test, vi } from 'vitest';

import { vaultBundlesV1Abi, vaultExitBundlesV1Abi } from '../../src/abis.js';
import { morphoViemExtension } from '../../src/client/index.js';
import { computeVaultMaxShareAllowance } from '../../src/helpers/index.js';
import {
  buildTransactions,
  getPendingSignatureRequests,
  parseTransactionPlan,
  prepareVaultV2Deposit,
  prepareVaultV2ForceRedeem,
  prepareVaultV2ForceWithdraw,
  prepareVaultV2InKindRedeem,
  prepareVaultV2Redeem,
  prepareVaultV2Withdraw,
  serializeTransactionPlan,
} from '../../src/transactionPlan/index.js';
import {
  IN_KIND_ADAPTER,
  IN_KIND_ASSET,
  IN_KIND_VAULT,
  inKindMarketParams,
  inKindVaultV2Data,
  secondInKindMarketParams,
} from '../fixtures/inKindRedeem.js';
import {
  callOf,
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
  type VaultV2Fixture,
  type WithdrawCase,
} from './cases/vault.js';
import {
  type ForceRedeemCase,
  type ForceWithdrawCase,
  vaultV2DepositCases,
  vaultV2DepositRejections,
  vaultV2ForceRedeemCases,
  vaultV2ForceRedeemRejections,
  vaultV2ForceWithdrawCases,
  vaultV2ForceWithdrawRejections,
  vaultV2InKindRedeemCases,
  vaultV2InKindRedeemRejections,
  vaultV2RedeemCases,
  vaultV2RedeemRejections,
  vaultV2WithdrawCases,
  vaultV2WithdrawRejections,
} from './cases/vaultV2.js';

const VAULT_BUNDLES = getChainAddress(mainnet.id, 'bundles.vaultBundlesV1');
const VAULT_EXIT_BUNDLES = getChainAddress(mainnet.id, 'bundles.vaultExitBundlesV1');
const MARKETS = {
  first: inKindMarketParams,
  second: secondInKindMarketParams,
  unknown: new MarketParams({
    ...inKindMarketParams,
    collateralToken: FOREIGN_ADDRESS,
  }),
};

// The in-kind fixtures stamp `lastUpdate` from the device clock; pin it so the snapshot is `age` seconds old at `NOW`.
const vaultV2Data = (params?: VaultV2Fixture, age = 0n): AccrualVaultV2 =>
  withChainTimestamp(NOW - age, () => inKindVaultV2Data(params));

function idleVault(asset: Address, params?: VaultV2Fixture) {
  return new AccrualVaultV2({ ...vaultV2Data(params), asset }, undefined, [], 1_000n, {});
}

function setup(row: Pick<VaultCase, 'chainId'> & Parameters<typeof intentsFor>[0]) {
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
        .morpho.vaultV2(IN_KIND_VAULT, chainId),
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

function deposit(row: DepositCase<VaultV2Fixture>) {
  const { handle, intents, chainId, deadline, vault } = setup(row);
  const asset = row.asset ?? IN_KIND_ASSET;
  const assets = row.assets ?? 1_000n;
  const vaultData = row.asset ? idleVault(asset, row.vault) : vaultV2Data(row.vault);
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
      prepareVaultV2Deposit(handle.client, {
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

function withdraw(row: WithdrawCase<VaultV2Fixture>) {
  const { handle, intents, chainId, deadline, vault } = setup(row);
  const assets = row.assets ?? 100n;
  const vaultData = vaultV2Data(row.vault);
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
      prepareVaultV2Withdraw(handle.client, {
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

function redeem(row: RedeemCase<VaultV2Fixture>) {
  const { handle, intents, chainId, vault } = setup(row);
  const shares = row.shares ?? 100n;
  const vaultData = vaultV2Data(row.vault);
  mockShareSpending({
    handle,
    row,
    spender: VAULT_BUNDLES,
    minimum: () => shares,
  });
  return {
    plan: () =>
      prepareVaultV2Redeem(handle.client, {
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

function inKindRedeem(row: InKindRedeemCase<VaultV2Fixture>) {
  const { handle, intents, chainId, vault } = setup(row);
  const assets = row.assets ?? 500n;
  const vaultData = vaultV2Data(row.vault);
  const marketParamsList = (row.markets ?? ['first']).map((market) => MARKETS[market]);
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
    result: row.blueBalance ?? 10_000n,
  });
  return {
    plan: () =>
      prepareVaultV2InKindRedeem(handle.client, {
        vault: vaultData,
        marketParamsList,
        adapter: row.adapter,
        chainId,
        account: signerAddress,
        assets,
        ...intents.plan,
      }),
    entity: () =>
      vault().inKindRedeem({
        vaultData,
        marketParamsList,
        adapter: row.adapter,
        amount: assets,
        userAddress: signerAddress,
        ...intents.entity,
      }),
  };
}

function forceWithdraw(row: ForceWithdrawCase) {
  const { handle, intents, chainId, vault } = setup(row);
  const assets = row.assets ?? 51n;
  const vaultData = vaultV2Data(row.vault ?? { penalty: 20_000_000_000_000_000n }, row.vaultAge);
  mockShareSpending({
    handle,
    row,
    spender: VAULT_EXIT_BUNDLES,
    minimum: noMinimum,
  });
  return {
    plan: () =>
      prepareVaultV2ForceWithdraw(handle.client, {
        vault: vaultData,
        chainId,
        account: signerAddress,
        assets,
        adapter: row.adapter,
        slippageTolerance: row.slippageTolerance,
        ...intents.plan,
      }),
    entity: () =>
      vault().forceWithdraw({
        exitAssets: assets,
        vaultData,
        userAddress: signerAddress,
        adapter: row.adapter,
        slippageTolerance: row.slippageTolerance,
        ...intents.entity,
      }),
  };
}

function forceRedeem(row: ForceRedeemCase) {
  const { handle, chainId, vault } = setup(row);
  const shares = row.shares ?? 100n;
  return {
    plan: () =>
      prepareVaultV2ForceRedeem(handle.client, {
        vaultAddress: IN_KIND_VAULT,
        chainId,
        account: signerAddress,
        shares,
        deallocations: row.deallocations.map(({ assets, market }) => ({
          adapter: IN_KIND_ADAPTER,
          assets,
          ...(market && { marketParams: MARKETS[market] }),
        })),
        now: NOW,
        expiresAt: Number(DEADLINE),
        calldataOrigin: row.calldataOrigin,
      }),
    entity: () =>
      vault().forceRedeem({
        deallocations: row.deallocations.map(({ assets, market }) => ({
          adapter: IN_KIND_ADAPTER,
          amount: assets,
          ...(market && { marketParams: MARKETS[market] }),
        })),
        redeem: { shares },
        userAddress: signerAddress,
        now: NOW,
      }),
  };
}

describe('Vault V2 deposit parity', () => {
  test.each(vaultV2DepositCases)('$name', async (row) => {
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

  test.each(vaultV2DepositRejections)('rejects $name', async (row) => {
    await expectBothReject(deposit(row), row.errors);
  });
});

describe('Vault V2 withdraw parity', () => {
  test.each(vaultV2WithdrawCases)('$name', async (row) => {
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

  test.each(vaultV2WithdrawRejections)('rejects $name', async (row) => {
    await expectBothReject(withdraw(row), row.errors);
  });
});

describe('Vault V2 redeem parity', () => {
  test.each(vaultV2RedeemCases)('$name', async (row) => {
    const { plan, entity } = redeem(row);
    await expectParity({
      plan: await plan(),
      entity: entity(),
      abi: vaultBundlesV1Abi,
      kinds: caseKinds(row),
    });
  });

  test.each(vaultV2RedeemRejections)('rejects $name', async (row) => {
    await expectBothReject(redeem(row), row.errors);
  });
});

describe('Vault V2 inKindRedeem parity', () => {
  test.each(vaultV2InKindRedeemCases)('$name', async (row) => {
    const { plan, entity } = inKindRedeem(row);
    await expectParity({
      plan: await plan(),
      entity: entity(),
      abi: vaultExitBundlesV1Abi,
      kinds: caseKinds(row),
    });
  });

  test.each(vaultV2InKindRedeemRejections)('rejects $name', async (row) => {
    await expectBothReject(inKindRedeem(row), row.errors);
  });
});

describe('Vault V2 forceWithdraw parity', () => {
  test.each(vaultV2ForceWithdrawCases)('$name', async (row) => {
    const { plan, entity } = forceWithdraw(row);
    await expectParity({
      plan: await plan(),
      entity: entity(),
      abi: vaultExitBundlesV1Abi,
      kinds: caseKinds(row),
    });
  });

  test.each(vaultV2ForceWithdrawRejections)('rejects $name', async (row) => {
    await expectBothReject(forceWithdraw(row), row.errors);
  });
});

describe('Vault V2 forceRedeem parity', () => {
  test.each(vaultV2ForceRedeemCases)('$name', async (row) => {
    const { plan, entity } = forceRedeem(row);
    const prepared = await plan();
    const output = entity();
    expect(output).not.toHaveProperty('getRequirements');
    expect(getPendingSignatureRequests(prepared)).toEqual([]);
    expect(prepared.steps).toHaveLength(1);
    const planTxs = buildTransactions(prepared);
    const entityTx = output.buildTx();
    const [planTx] = planTxs;
    assert(planTx);
    expect(decodeFunctionData({ abi: vaultV2Abi, data: planTx.data })).toEqual(
      decodeFunctionData({ abi: vaultV2Abi, data: entityTx.data }),
    );
    expect(planTxs.map(callOf)).toEqual([entityTx].map(callOf));
  });

  test.each(vaultV2ForceRedeemRejections)('rejects $name', async (row) => {
    await expectBothReject(forceRedeem(row), row.errors);
  });
});
