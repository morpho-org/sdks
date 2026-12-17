import { AccrualPosition, addressesRegistry, Market } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { type Client, erc20Abi, maxUint256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';
import { assert, describe, expect, test } from 'vitest';

import type { PlanResolution } from '../resolution.js';
import type { TransactionPlan } from '../types.js';

import { CbbtcUsdcBlue } from '../../../test/fixtures/blue.js';
import { MIN_DEAD_SHARES } from '../../index.js';
import { NonPositiveInputError } from '../../types/index.js';
import { prepareBlueBorrow, resolveBlueBorrowPlan } from './borrow.js';
import { prepareBlueRepay, resolveBlueRepayPlan } from './repay.js';
import {
  prepareBlueRepayWithdrawCollateral,
  resolveBlueRepayWithdrawCollateralPlan,
} from './repayWithdrawCollateral.js';
import { prepareBlueSupply, resolveBlueSupplyPlan } from './supply.js';
import {
  prepareBlueSupplyCollateral,
  resolveBlueSupplyCollateralPlan,
} from './supplyCollateral.js';
import {
  prepareBlueSupplyCollateralBorrow,
  resolveBlueSupplyCollateralBorrowPlan,
} from './supplyCollateralBorrow.js';
import { prepareBlueWithdraw, resolveBlueWithdrawPlan } from './withdraw.js';
import {
  prepareBlueWithdrawCollateral,
  resolveBlueWithdrawCollateralPlan,
} from './withdrawCollateral.js';

const now = 100n;
const account = privateKeyToAccount(toHex(1n, { size: 32 })).address;
const bundler = addressesRegistry[1].bundles.blueBundlesV1;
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
const position = new AccrualPosition(
  { user: account, supplyShares: 10n ** 12n, borrowShares: 10n ** 12n, collateral: 10n ** 8n },
  market,
);
const common = {
  chainId: 1,
  account,
  marketId: market.id,
  marketData: { chainId: 1, market },
  positionData: { chainId: 1, position },
  now,
  expiresAt: 10_000,
};

interface Case {
  readonly name: string;
  readonly prepare: (client: Client) => Promise<TransactionPlan>;
  readonly resolve: () => PlanResolution;
}

const cases: readonly Case[] = [
  {
    name: 'supply',
    prepare: (client) => prepareBlueSupply(client, { ...common, assets: 100n }),
    resolve: () => resolveBlueSupplyPlan({ ...common, assets: 100n }, now),
  },
  {
    name: 'withdraw',
    prepare: (client) => prepareBlueWithdraw(client, { ...common, assets: 100n }),
    resolve: () => resolveBlueWithdrawPlan({ ...common, assets: 100n }, now),
  },
  {
    name: 'supplyCollateral',
    prepare: (client) =>
      prepareBlueSupplyCollateral(client, { ...common, collateralAssets: 1000n }),
    resolve: () => resolveBlueSupplyCollateralPlan({ ...common, collateralAssets: 1000n }, now),
  },
  {
    name: 'withdrawCollateral',
    prepare: (client) =>
      prepareBlueWithdrawCollateral(client, { ...common, collateralAssets: 1000n }),
    resolve: () => resolveBlueWithdrawCollateralPlan({ ...common, collateralAssets: 1000n }, now),
  },
  {
    name: 'borrow',
    prepare: (client) => prepareBlueBorrow(client, { ...common, borrowAssets: 100n }),
    resolve: () => resolveBlueBorrowPlan({ ...common, borrowAssets: 100n }, now),
  },
  {
    name: 'repay',
    prepare: (client) =>
      prepareBlueRepay(client, { ...common, mode: { type: 'assets', amount: 100n } }),
    resolve: () => resolveBlueRepayPlan({ ...common, mode: { type: 'assets', amount: 100n } }, now),
  },
  {
    name: 'supplyCollateralBorrow',
    prepare: (client) =>
      prepareBlueSupplyCollateralBorrow(client, {
        ...common,
        collateralAssets: 1000n,
        borrowAssets: 100n,
      }),
    resolve: () =>
      resolveBlueSupplyCollateralBorrowPlan(
        { ...common, collateralAssets: 1000n, borrowAssets: 100n },
        now,
      ),
  },
  {
    name: 'repayWithdrawCollateral',
    prepare: (client) =>
      prepareBlueRepayWithdrawCollateral(client, {
        ...common,
        repayAssets: 100n,
        collateralAssets: 1000n,
      }),
    resolve: () =>
      resolveBlueRepayWithdrawCollateralPlan(
        { ...common, repayAssets: 100n, collateralAssets: 1000n },
        now,
      ),
  },
];

function mockClient({ allowance, authorized }: { allowance: bigint; authorized: boolean }) {
  const handle = createMockClient(mainnet);
  for (const token of [CbbtcUsdcBlue.loanToken, CbbtcUsdcBlue.collateralToken]) {
    mockRead(handle, {
      address: token,
      abi: erc20Abi,
      functionName: 'allowance',
      result: allowance,
    });
  }
  mockRead(handle, {
    address: addressesRegistry[1].blue,
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: authorized,
  });
  return handle.client;
}

describe('resolveBlue*Plan', () => {
  test.each(cases)('default: $name action equals the prepared operation action', async (entry) => {
    const plan = await entry.prepare(mockClient({ allowance: maxUint256, authorized: true }));
    const resolution = entry.resolve();
    expect(plan.steps).toHaveLength(1);
    const step = plan.steps.at(-1);
    assert(step !== undefined && 'signatureRequestIds' in step.action);
    const { signatureRequestIds, ...action } = step.action;
    expect(signatureRequestIds).toEqual({});
    expect(resolution.action).toStrictEqual(action);
    expect(Object.keys(resolution.action.inputs)).toEqual(Object.keys(action.inputs));
    expect(resolution.intent.deadline).toBe(BigInt(common.expiresAt));
  });

  test.each(cases)(
    'behavior: $name token pull and authorization match the required steps',
    async (entry) => {
      const plan = await entry.prepare(mockClient({ allowance: 0n, authorized: false }));
      const { tokenPull, authorization } = entry.resolve();
      const approvals = plan.steps.filter(({ action }) => action.type === 'erc20Approval');
      const authorizations = plan.steps.filter(
        ({ action }) => action.type === 'morphoAuthorization',
      );
      expect(approvals.length > 0).toBe(tokenPull !== undefined);
      for (const { action } of approvals) {
        expect(action.inputs).toMatchObject({
          token: tokenPull?.token,
          spender: tokenPull?.spender,
        });
      }
      expect(tokenPull?.spender ?? bundler).toBe(bundler);
      expect(authorizations).toHaveLength(authorization === undefined ? 0 : 1);
      expect(authorization?.authorized ?? bundler).toBe(bundler);
    },
  );

  test('error: NonPositiveInputError from the resolver without a client', async () => {
    const params = { ...common, collateralAssets: 0n };
    expect(() => resolveBlueSupplyCollateralPlan(params, now)).toThrow(NonPositiveInputError);
    const handle = createMockClient(mainnet);
    await expect(prepareBlueSupplyCollateral(handle.client, params)).rejects.toBeInstanceOf(
      NonPositiveInputError,
    );
    expect(handle.request).not.toHaveBeenCalled();
  });
});
