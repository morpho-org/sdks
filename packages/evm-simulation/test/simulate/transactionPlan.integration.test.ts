import type { AnvilTestClient } from '@morpho-org/test';

import { DEFAULT_SLIPPAGE_TOLERANCE } from '@morpho-org/blue-sdk';
import {
  applySignatures,
  getPendingSignatureRequests,
  morphoViemExtension,
  prepareBlueSupplyCollateralBorrow,
  prepareVaultV1Deposit,
  prepareVaultV2Deposit,
  type TransactionPlan,
} from '@morpho-org/morpho-sdk';
import { blueAbi } from '@morpho-org/morpho-sdk/abis';
import { getChainAddresses } from '@morpho-org/morpho-sdk/addresses';
import { fetchAccrualVault, fetchBlueAccrualPosition } from '@morpho-org/morpho-sdk/fetch';
import { markets, vaults } from '@morpho-org/morpho-test';
import {
  type Address,
  decodeFunctionResult,
  encodeFunctionData,
  isAddressEqual,
  maxUint256,
  parseEther,
  parseUnits,
} from 'viem';
import { mainnet } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import {
  simulateTransactionPlan,
  type TransactionPlanSimulationReport,
  TransactionPlanSimulationError,
} from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';
import { deployIdleVaultV2, seededMarketData, seededVaultData, test } from '../setup.js';

const USDC: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const STEAKHOUSE_USDC_VAULT_V1 = vaults[mainnet.id].steakUsdc.address;
const WSTETH_WETH = markets[mainnet.id].eth_wstEth;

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

/** The latest fork block and a plan expiry an hour after it, so every run shares one state. */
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

const signerChange = (report: Passing, owner: Address, token: Address) =>
  report.outcome.tokenDeltas
    .find(({ account }) => isAddressEqual(account, owner))
    ?.changes.find((change) => isAddressEqual(change.token, token))?.diff ?? 0n;

/** Asserts an unsigned preview and the signed final run agree on every token and Blue position delta. */
const expectSameOutcome = (preview: Passing, final: Passing) => {
  expect(final.outcome.tokenDeltas).toEqual(preview.outcome.tokenDeltas);
  expect(final.outcome.bluePositions).toEqual(preview.outcome.bluePositions);
  expect(final.result.verification.blockNumber).toBe(preview.result.verification.blockNumber);
};

const expectReason = (
  report: TransactionPlanSimulationReport,
  reason: TransactionPlanSimulationError['reason'],
) => {
  assert(!report.ok);
  expect(report.failures).toEqual([expect.any(TransactionPlanSimulationError)]);
  expect(report.failures[0]).toMatchObject({ reason });
};

describe.sequential('simulateTransactionPlan on a mainnet fork', () => {
  test('Vault V2 deposit with a permit: previews unsigned with a prepared approval, rejects final until signed, then passes final with the same outcome and derived limits', async ({
    client,
  }) => {
    const owner = client.account.address;
    const assets = parseUnits('10', 6);
    const vaultAddress = await deployIdleVaultV2(client, USDC);
    const vault = client
      .extend(morphoViemExtension({ supportSignature: false }))
      .morpho.vaultV2(vaultAddress, mainnet.id);
    const vaultData = await seededVaultData(client, vault);
    await client.deal({ erc20: USDC, amount: assets });
    // Deposit deadlines are capped relative to now; the device clock runs ahead of the fork block.
    const now = BigInt(Math.floor(Date.now() / 1_000));
    const { blockNumber } = await latestBlock(client);
    const params = {
      chainId: mainnet.id,
      account: owner,
      vault: vaultData,
      assets,
      slippageTolerance: DEFAULT_SLIPPAGE_TOLERANCE,
      supportSignature: true,
      now,
      expiresAt: Number(now + 3_600n),
    };
    const intent = { type: 'vaultV2Deposit', params } as const;
    const unsigned = await prepareVaultV2Deposit(client, params);
    expect(unsigned.signatureRequests.map(({ kind }) => kind)).toEqual(['permit']);
    const preview = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan: unsigned,
        intent,
        preview: true,
        blockNumber,
      }),
    );
    expect(
      preview.result.verification.authorizations.map(({ authorization }) => authorization.type),
    ).toEqual(['erc2612Permit']);
    expect(signerChange(preview, owner, USDC)).toBe(-assets);
    expect(signerChange(preview, owner, vaultAddress)).toBeGreaterThan(0n);

    expectReason(
      await simulateTransactionPlan(clientFor(client), {
        plan: unsigned,
        intent,
        blockNumber,
      }),
      'pendingSignatures',
    );

    const signed = await signPlan(client, unsigned);
    const final = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan: signed,
        intent,
        blockNumber,
      }),
    );
    expect(final.result.verification.authorizations).toEqual([]);

    // A plan prepared for half the assets fails against the intent the user gave, before the run.
    const halfPlan = await signPlan(
      client,
      await prepareVaultV2Deposit(client, { ...params, assets: assets / 2n }),
    );
    const diverged = await simulateTransactionPlan(clientFor(client), {
      plan: halfPlan,
      intent,
      blockNumber,
    });
    assert(!diverged.ok);
    expect(diverged.failures).toEqual([
      expect.objectContaining({ reason: 'intentMismatch', field: 'inputs.assets' }),
    ]);

    // A signed plan whose only change is a looser share-price cap fails too, though its run
    // would deliver the same shares today.
    const deposit = signed.steps.findIndex(({ action }) => action.type === 'vaultV2Deposit');
    const looser = {
      ...signed,
      steps: signed.steps.map((step, index) =>
        index === deposit && step.action.type === 'vaultV2Deposit'
          ? {
              ...step,
              action: {
                ...step.action,
                inputs: {
                  ...step.action.inputs,
                  maxSharePrice: step.action.inputs.maxSharePrice * 2n,
                },
              },
            }
          : step,
      ),
    };
    const capped = await simulateTransactionPlan(clientFor(client), {
      plan: looser,
      intent,
      blockNumber,
    });
    assert(!capped.ok);
    expect(capped.failures).toEqual([
      expect.objectContaining({
        reason: 'intentMismatch',
        field: 'inputs.maxSharePrice',
        stepIndex: deposit,
      }),
    ]);
    expectSameOutcome(preview, final);
    expect(final.outcome.grants).toEqual([
      expect.objectContaining({ type: 'erc20Allowance', token: USDC, after: 0n }),
    ]);

    // The deposit's typed-input limit is derived from the plan and checked by simulate.
    expect(final.result.verification.operations.map(({ operation }) => operation)).toEqual([
      'vaultV2Deposit',
    ]);
  }, 180_000);

  test('Vault V1 deposit with a permit: previews unsigned, then passes final once signed with the same outcome', async ({
    client,
  }) => {
    const owner = client.account.address;
    const assets = parseUnits('1000', 6);
    await client.deal({ erc20: USDC, amount: assets });
    const { blockNumber, now, expiresAt } = await latestBlock(client);
    const params = {
      chainId: mainnet.id,
      account: owner,
      vault: await fetchAccrualVault(STEAKHOUSE_USDC_VAULT_V1, client),
      assets,
      supportSignature: true,
      now,
      expiresAt,
    };
    const unsigned = await prepareVaultV1Deposit(client, params);
    expect(unsigned.signatureRequests.map(({ kind }) => kind)).toEqual(['permit']);
    const preview = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan: unsigned,
        intent: { type: 'vaultV1Deposit', params },
        preview: true,
        blockNumber,
      }),
    );
    expect(
      preview.result.verification.authorizations.map(({ authorization }) => authorization.type),
    ).toEqual(['erc2612Permit']);
    const final = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan: await signPlan(client, unsigned),
        intent: { type: 'vaultV1Deposit', params },
        // Additive limits only tighten the intent's: here, the wallet pays at most the assets.
        limits: { tokenDeltas: [{ token: USDC, min: -assets }] },
        blockNumber,
      }),
    );
    expectSameOutcome(preview, final);
    expect(signerChange(final, owner, STEAKHOUSE_USDC_VAULT_V1)).toBeGreaterThan(0n);
    expect(final.result.verification.operations.map(({ operation }) => operation)).toEqual([
      'vaultV1Deposit',
    ]);
  }, 180_000);

  test('Blue supply collateral and borrow with a permit and a Morpho authorization: preview and final agree on the position and report the authorization the plan opens', async ({
    client,
  }) => {
    const owner = client.account.address;
    const { blue } = getChainAddresses(mainnet.id);
    const collateralAssets = parseEther('10');
    const borrowAssets = parseEther('0.01');
    await seededMarketData(client, WSTETH_WETH);
    await client.deal({ erc20: WSTETH_WETH.loanToken, amount: borrowAssets * 2n });
    await client.approve({ address: WSTETH_WETH.loanToken, args: [blue, maxUint256] });
    await client.writeContract({
      address: blue,
      abi: blueAbi,
      functionName: 'supply',
      args: [WSTETH_WETH, borrowAssets * 2n, 0n, owner, '0x'],
    });
    await client.deal({ erc20: WSTETH_WETH.collateralToken, amount: collateralAssets });
    const market = await seededMarketData(client, WSTETH_WETH);
    const position = await fetchBlueAccrualPosition(owner, WSTETH_WETH.id, client);
    const { blockNumber, now, expiresAt } = await latestBlock(client);
    const params = {
      chainId: mainnet.id,
      account: owner,
      marketId: WSTETH_WETH.id,
      marketData: { chainId: mainnet.id, market },
      positionData: { chainId: mainnet.id, position },
      collateralAssets,
      borrowAssets,
      supportSignature: true,
      now,
      expiresAt,
    };
    const intent = { type: 'blueSupplyCollateralBorrow', params } as const;
    const unsigned = await prepareBlueSupplyCollateralBorrow(client, params);
    expect(unsigned.signatureRequests.map(({ kind }) => kind).sort()).toEqual([
      'morphoAuthorization',
      'permit',
    ]);

    const preview = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan: unsigned,
        intent,
        preview: true,
        blockNumber,
      }),
    );
    expect(
      preview.result.verification.authorizations
        .map(({ authorization }) => authorization.type)
        .sort(),
    ).toEqual(['blueAuthorizationSignature', 'erc2612Permit']);
    const signed = await signPlan(client, unsigned);
    const positionRead = {
      to: blue,
      data: encodeFunctionData({
        abi: blueAbi,
        functionName: 'position',
        args: [WSTETH_WETH.id, owner],
      }),
    };
    const marketRead = {
      to: blue,
      data: encodeFunctionData({ abi: blueAbi, functionName: 'market', args: [WSTETH_WETH.id] }),
    };
    const final = passed(
      await simulateTransactionPlan(clientFor(client), {
        plan: signed,
        intent,
        blockNumber,
        reads: [positionRead, marketRead, { to: blue, data: '0xdeadbeef' }],
        readsBefore: [positionRead, marketRead],
      }),
    );
    expectSameOutcome(preview, final);
    const [positionAfter, marketAfter, reverted] = final.reads ?? [];
    const [positionBefore, marketBefore] = final.readsBefore ?? [];
    expect(reverted?.success).toBe(false);
    const decodePosition = (read: typeof positionAfter) => {
      assert(read?.success);
      return decodeFunctionResult({
        abi: blueAbi,
        functionName: 'position',
        data: read.returnData,
      });
    };
    const decodeMarket = (read: typeof marketAfter) => {
      assert(read?.success);
      return decodeFunctionResult({ abi: blueAbi, functionName: 'market', data: read.returnData });
    };
    const [supplySharesBefore, borrowSharesBefore, collateralBefore] =
      decodePosition(positionBefore);
    const [supplySharesAfter, borrowSharesAfter, collateralAfter] = decodePosition(positionAfter);
    expect([supplySharesBefore, borrowSharesBefore, collateralBefore]).toEqual([
      position.supplyShares,
      0n,
      0n,
    ]);
    expect(supplySharesAfter).toBe(position.supplyShares);
    expect(collateralAfter).toBe(collateralAssets);
    const [, , totalBorrowAssetsBefore, totalBorrowSharesBefore] = decodeMarket(marketBefore);
    const [, , totalBorrowAssetsAfter, totalBorrowSharesAfter] = decodeMarket(marketAfter);
    expect(borrowSharesAfter).toBe(totalBorrowSharesAfter - totalBorrowSharesBefore);
    expect(totalBorrowAssetsAfter - totalBorrowAssetsBefore).toBeGreaterThanOrEqual(borrowAssets);
    expect(final.outcome.bluePositions).toEqual([
      expect.objectContaining({ account: owner, collateral: collateralAssets }),
    ]);
    expect(final.outcome.grants).toContainEqual(
      expect.objectContaining({ type: 'morphoAuthorization', before: false, after: true }),
    );
    expect(final.result.verification.operations.map(({ operation }) => operation)).toEqual([
      'blueSupplyCollateralBorrow',
    ]);
  }, 180_000);
});
