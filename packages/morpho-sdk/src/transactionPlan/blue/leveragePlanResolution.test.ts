import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { type Address, erc20Abi } from 'viem';
import { base } from 'viem/chains';
import { describe, expect, test, vi } from 'vitest';

import type { TransactionPlan } from '../types.js';

import { makeLeverPlanInput } from '../../../test/fixtures/lever.js';
import { makeClosePlanInput } from '../../../test/fixtures/zeroExClose.js';
import {
  BTC,
  DELEVER_SLIPPAGE,
  deleverMarketParams,
  makeDeleverData,
  makeDeleverQuote,
  USDC,
} from '../../../test/fixtures/zeroExDelever.js';
import { registerZeroExFixtureBundle, zeroExFixture } from '../../../test/fixtures/zeroExQuote.js';
import { ExpiredLeverageDeadlineError } from '../../types/index.js';
import { planTransactionPlanIntent } from '../intentPlan.js';
import { prepareBlueClose, resolveBlueClosePlan } from './close.js';
import { prepareBlueDelever, resolveBlueDeleverPlan } from './delever.js';
import { prepareBlueLever, resolveBlueLeverPlan } from './lever.js';

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../../../test/helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

registerZeroExFixtureBundle();

/** A client on which the account has granted nothing: the plan approves and authorizes. */
const unauthorizedClient = (tokens: readonly Address[]) => {
  const handle = createMockClient(base);
  mockRead(handle, {
    address: getChainAddress(base.id, 'blue'),
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: false,
  });
  for (const address of tokens) {
    mockRead(handle, { address, abi: erc20Abi, functionName: 'allowance', result: 0n });
  }
  return handle.client;
};

const operationOf = (plan: TransactionPlan, type: string) =>
  plan.steps.find(({ action }) => action.type === type)?.action;

const pullsOf = (plan: TransactionPlan) =>
  plan.steps.flatMap(({ action }) =>
    action.type === 'erc20Approval'
      ? [{ token: action.inputs.token, spender: action.inputs.spender }]
      : [],
  );

const deleverParams = () => {
  const leverageData = makeDeleverData({ collateral: BTC / 10n, debt: 8_000n * USDC });
  return {
    chainId: base.id,
    account: zeroExFixture.user,
    marketParams: deleverMarketParams,
    leverageData,
    quote: makeDeleverQuote(),
    slippage: DELEVER_SLIPPAGE,
    now: leverageData.block.timestamp,
  };
};

describe('leverage plan resolution', () => {
  test('default: resolveBlueLeverPlan rebuilds the prepared Lever step, its pulls and grant', async () => {
    const params = makeLeverPlanInput();
    const { collateralToken, loanToken } = params.marketParams;
    const plan = await prepareBlueLever(unauthorizedClient([collateralToken, loanToken]), params);
    const resolution = resolveBlueLeverPlan(params, params.now);
    expect(resolution.action).toStrictEqual(operationOf(plan, 'blueLever'));
    expect(resolution.leverage?.authorization).toBe(true);
    expect(
      plan.steps.map(({ action }) => action.type).filter((type) => type.startsWith('zeroEx')),
    ).toEqual(['zeroExLeverageAuthorization', 'zeroExLeverageRevocation']);
    expect(pullsOf(plan)).toEqual(
      resolution.leverage?.tokenPulls.map(({ token }) => ({
        token,
        spender: resolution.leverage?.bundle,
      })),
    );
  });

  test('behavior: resolveBlueLeverPlan follows the intent: another deposit gives other signed bounds', () => {
    const params = makeLeverPlanInput();
    const other = resolveBlueLeverPlan(
      { ...params, loanAssets: params.loanAssets / 2n },
      params.now,
    );
    expect(other.action.inputs.loanAssets).toBe(params.loanAssets / 2n);
    expect(other.action).not.toEqual(resolveBlueLeverPlan(params, params.now).action);
  });

  test('default: resolveBlueDeleverPlan rebuilds the prepared Delever step', async () => {
    const params = deleverParams();
    const plan = await prepareBlueDelever(unauthorizedClient([]), params);
    const resolution = resolveBlueDeleverPlan(params, params.now);
    expect(resolution.action).toStrictEqual(operationOf(plan, 'blueDelever'));
    expect(resolution.leverage).toEqual({
      bundle: resolution.action.inputs.bundle,
      tokenPulls: [],
      authorization: true,
    });
  });

  test('default: resolveBlueClosePlan rebuilds the prepared Close step', async () => {
    const params = makeClosePlanInput();
    const plan = await prepareBlueClose(unauthorizedClient([]), params);
    const resolution = resolveBlueClosePlan(params, params.now);
    expect(resolution.action).toStrictEqual(operationOf(plan, 'blueClose'));
    expect(resolution.leverage?.authorization).toBe(true);
  });

  test.each([
    ['blueLever', () => makeLeverPlanInput()],
    ['blueDelever', deleverParams],
    ['blueClose', () => makeClosePlanInput()],
  ] as const)(
    'behavior: planTransactionPlanIntent resolves a %s intent with its leverage terms',
    (type, paramsOf) => {
      const params = paramsOf();
      const resolution = planTransactionPlanIntent({ type, params } as never);
      expect(resolution.action.type).toBe(type);
      expect(resolution.account).toBe(params.account);
      expect(resolution.leverage?.bundle).toBe(
        (resolution.action.inputs as { readonly bundle: Address }).bundle,
      );
    },
  );

  test('error: a resolver rejects leverage data whose deadline passed before now', () => {
    const params = makeClosePlanInput();
    expect(() => resolveBlueClosePlan(params, 2n ** 64n)).toThrow(ExpiredLeverageDeadlineError);
  });
});
