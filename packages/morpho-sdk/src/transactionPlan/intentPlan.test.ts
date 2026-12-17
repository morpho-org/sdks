import { AccrualPosition, addressesRegistry, Market } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { type Address, type Client, erc20Abi, maxUint256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';
import { assert, describe, expect, test } from 'vitest';

import type { TransactionPlan } from './types.js';

import { CbbtcUsdcBlue } from '../../test/fixtures/blue.js';
import { inKindVaultV1Data, inKindVaultV2Data } from '../../test/fixtures/inKindRedeem.js';
import { MIN_DEAD_SHARES } from '../index.js';
import { NonPositiveInputError } from '../types/index.js';
import { prepareBlueBorrow } from './blue/borrow.js';
import { prepareBlueRepay } from './blue/repay.js';
import { prepareBlueRepayWithdrawCollateral } from './blue/repayWithdrawCollateral.js';
import { prepareBlueSupply } from './blue/supply.js';
import { prepareBlueSupplyCollateral } from './blue/supplyCollateral.js';
import { prepareBlueSupplyCollateralBorrow } from './blue/supplyCollateralBorrow.js';
import { prepareBlueWithdraw } from './blue/withdraw.js';
import { prepareBlueWithdrawCollateral } from './blue/withdrawCollateral.js';
import { InvalidTransactionPlanError } from './error.js';
import { planTransactionPlanIntent, type TransactionPlanIntent } from './intentPlan.js';
import { prepareVaultV1Deposit } from './vaultv1/deposit.js';
import { prepareVaultV1MigrateToV2 } from './vaultv1/migrateToV2.js';
import { prepareVaultV1Redeem } from './vaultv1/redeem.js';
import { prepareVaultV1Withdraw } from './vaultv1/withdraw.js';
import { prepareVaultV2Deposit } from './vaultv2/deposit.js';
import { prepareVaultV2Redeem } from './vaultv2/redeem.js';
import { prepareVaultV2Withdraw } from './vaultv2/withdraw.js';

const account = privateKeyToAccount(toHex(1n, { size: 32 })).address;
const vaultV1 = inKindVaultV1Data();
const vaultV2 = inKindVaultV2Data();
const target = inKindVaultV2Data({ address: account });
const now = vaultV2.lastUpdate;
const header = { chainId: 1, account, now, expiresAt: Number(now + 1_000n) } as const;

const market = new Market({
  params: CbbtcUsdcBlue,
  totalSupplyAssets: 10n ** 12n,
  totalSupplyShares: 10n ** 18n,
  totalBorrowAssets: 10n ** 9n,
  totalBorrowShares: 10n ** 15n,
  lastUpdate: now,
  fee: 0n,
  price: 10n ** 36n,
  deadSupplyShares: MIN_DEAD_SHARES,
  rateAtTarget: 1_268_391_679n,
});
const blue = {
  ...header,
  marketId: market.id,
  marketData: { chainId: 1, market },
  positionData: {
    chainId: 1,
    position: new AccrualPosition(
      { user: account, supplyShares: 10n ** 12n, borrowShares: 10n ** 12n, collateral: 10n ** 8n },
      market,
    ),
  },
};

interface Case {
  readonly intent: TransactionPlanIntent;
  readonly prepare: (client: Client) => Promise<TransactionPlan>;
}

const caseOf = <T extends TransactionPlanIntent>(
  intent: T,
  prepare: (client: Client, params: T['params']) => Promise<TransactionPlan>,
): Case => ({ intent, prepare: (client) => prepare(client, intent.params) });

const cases: readonly Case[] = [
  caseOf(
    { type: 'vaultV1Deposit', params: { ...header, vault: vaultV1, assets: 100n } },
    prepareVaultV1Deposit,
  ),
  caseOf(
    { type: 'vaultV2Deposit', params: { ...header, vault: vaultV2, assets: 100n } },
    prepareVaultV2Deposit,
  ),
  caseOf(
    { type: 'vaultV1Withdraw', params: { ...header, vault: vaultV1, assets: 100n } },
    prepareVaultV1Withdraw,
  ),
  caseOf(
    { type: 'vaultV2Withdraw', params: { ...header, vault: vaultV2, assets: 100n } },
    prepareVaultV2Withdraw,
  ),
  caseOf(
    { type: 'vaultV1Redeem', params: { ...header, shareToken: vaultV1, shares: 100n } },
    prepareVaultV1Redeem,
  ),
  caseOf(
    { type: 'vaultV2Redeem', params: { ...header, shareToken: vaultV2, shares: 100n } },
    prepareVaultV2Redeem,
  ),
  caseOf(
    {
      type: 'vaultV1MigrateToV2',
      params: { ...header, sourceVault: vaultV1, targetVault: target, shares: 100n },
    },
    prepareVaultV1MigrateToV2,
  ),
  caseOf({ type: 'blueSupply', params: { ...blue, assets: 100n } }, prepareBlueSupply),
  caseOf({ type: 'blueWithdraw', params: { ...blue, assets: 100n } }, prepareBlueWithdraw),
  caseOf(
    { type: 'blueSupplyCollateral', params: { ...blue, collateralAssets: 1000n } },
    prepareBlueSupplyCollateral,
  ),
  caseOf(
    { type: 'blueWithdrawCollateral', params: { ...blue, collateralAssets: 1000n } },
    prepareBlueWithdrawCollateral,
  ),
  caseOf({ type: 'blueBorrow', params: { ...blue, borrowAssets: 100n } }, prepareBlueBorrow),
  caseOf(
    { type: 'blueRepay', params: { ...blue, mode: { type: 'assets', amount: 100n } } },
    prepareBlueRepay,
  ),
  caseOf(
    {
      type: 'blueSupplyCollateralBorrow',
      params: { ...blue, collateralAssets: 1000n, borrowAssets: 100n },
    },
    prepareBlueSupplyCollateralBorrow,
  ),
  caseOf(
    {
      type: 'blueRepayWithdrawCollateral',
      params: { ...blue, repayAssets: 100n, collateralAssets: 1000n },
    },
    prepareBlueRepayWithdrawCollateral,
  ),
];

function clientWith(allowance: bigint): Client {
  const handle = createMockClient(mainnet);
  const tokens: readonly Address[] = [
    vaultV1.address,
    vaultV1.asset,
    vaultV2.address,
    vaultV2.asset,
    CbbtcUsdcBlue.loanToken,
    CbbtcUsdcBlue.collateralToken,
  ];
  for (const address of tokens) {
    mockRead(handle, { address, abi: erc20Abi, functionName: 'allowance', result: allowance });
  }
  mockRead(handle, {
    address: addressesRegistry[1].blue,
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: allowance > 0n,
  });
  return handle.client;
}

describe('planTransactionPlanIntent', () => {
  test('behavior: the 15 intents with typed-input limits have a planner', () => {
    expect(cases.map(({ intent }) => intent.type)).toHaveLength(15);
  });

  test.each(cases.map((entry) => [entry.intent.type, entry] as const))(
    'default: a %s intent rebuilds the prepared header and operation',
    async (_, { intent, prepare }) => {
      const plan = await prepare(clientWith(maxUint256));
      const resolution = planTransactionPlanIntent(intent);
      const step = plan.steps.at(-1);
      assert(step !== undefined);
      const { signatureRequestIds: _ids, ...action } = step.action as typeof step.action & {
        readonly signatureRequestIds?: unknown;
      };
      expect(resolution).toMatchObject({
        chainId: plan.chainId,
        account: plan.account,
        expiresAt: plan.expiresAt,
      });
      expect(resolution.action).toStrictEqual(action);
    },
  );

  test.each(cases.map((entry) => [entry.intent.type, entry] as const))(
    'behavior: a %s intent names the token pull and authorization the prepared steps fund',
    async (_, { intent, prepare }) => {
      const plan = await prepare(clientWith(0n));
      const { tokenPull, authorization } = planTransactionPlanIntent(intent);
      const approvals = plan.steps.filter(({ action }) => action.type === 'erc20Approval');
      expect(approvals.length > 0).toBe(tokenPull !== undefined);
      for (const { action } of approvals) {
        expect(action.inputs).toMatchObject({
          token: tokenPull?.token,
          spender: tokenPull?.spender,
        });
      }
      expect(plan.steps.some(({ action }) => action.type === 'morphoAuthorization')).toBe(
        authorization !== undefined,
      );
    },
  );

  test('error: an intent type with no pure planner', () => {
    expect(() =>
      planTransactionPlanIntent({
        type: 'vaultV2ForceRedeem',
        params: { ...header },
      } as never),
    ).toThrow(expect.objectContaining({ path: '$.type' }));
  });

  test('error: an intent without params.now', () => {
    const { now: _, ...params } = header;
    expect(() =>
      planTransactionPlanIntent({
        type: 'vaultV2Deposit',
        params: { ...params, vault: vaultV2, assets: 1n },
      }),
    ).toThrow(InvalidTransactionPlanError);
  });

  test('error: the prepare function validation errors, before any client', () => {
    expect(() =>
      planTransactionPlanIntent({ type: 'blueSupply', params: { ...blue, assets: 0n } }),
    ).toThrow(NonPositiveInputError);
  });
});
