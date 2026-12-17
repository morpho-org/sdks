import { MarketUtils } from '@morpho-org/blue-sdk';
import { mainnet } from 'viem/chains';
import { describe, expect, test, vi } from 'vitest';

import type { TransactionPlanIntent } from '../transaction-plan/intent-limits.js';

import { PLAN_ACCOUNT, PLAN_STEPS } from '../test-helpers/transaction-plan.js';
import { toSimulationLimits } from './limits.js';

// The resolver's own output is tested in morpho-sdk; here it returns the fixture's lever action.
vi.mock('@morpho-org/morpho-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@morpho-org/morpho-sdk')>()),
  planTransactionPlanIntent: () => ({
    chainId: mainnet.id,
    account: PLAN_ACCOUNT,
    expiresAt: 0n,
    action: PLAN_STEPS.blueLever.action,
  }),
}));

const intentOf = (type: string, params: Record<string, unknown> = {}) =>
  ({
    type,
    params: { chainId: mainnet.id, account: PLAN_ACCOUNT, ...params },
  }) as TransactionPlanIntent;

describe('toSimulationLimits({ intent })', () => {
  test('default: a Lever intent gives the leverage limit of the action morpho-sdk rebuilds', () => {
    const { inputs } = PLAN_STEPS.blueLever.action;
    const limits = toSimulationLimits({ intent: intentOf('blueLever') });
    expect(limits).toEqual({
      operations: [
        {
          type: 'blueLever',
          marketId: MarketUtils.getMarketId(inputs.marketParams),
          account: PLAN_ACCOUNT,
          inputs: { collateralAssets: 100n, loanAssets: 0n, nativeAssets: 0n },
          reallocationPenalty: 0n,
          zeroExQuote: {
            settler: inputs.settler,
            sellToken: inputs.marketParams.loanToken,
            buyToken: inputs.marketParams.collateralToken,
            mode: 'exactOutput',
            buyAmount: 100n,
            maxSellAmount: 100n,
          },
        },
      ],
    });
    expect(Object.isFrozen(limits)).toBe(true);
    expect(Object.isFrozen(limits.operations[0])).toBe(true);
  });

  test('behavior: a typed-input intent gives its input limit', () => {
    const vault = '0x1111111111111111111111111111111111111111';
    expect(
      toSimulationLimits({
        intent: intentOf('vaultV2Deposit', { vault: { address: vault }, assets: 5n }),
      }).operations,
    ).toEqual([{ type: 'vaultV2Deposit', vault, inputs: { assets: 5n }, referralFee: 0n }]);
  });

  test('behavior: a two-argument call whose action carries an intent property keeps the action path', () => {
    const market = MarketUtils.getMarketId(PLAN_STEPS.blueLever.action.inputs.marketParams);
    const action = {
      type: 'blueSupply',
      args: { market, assets: 100n, onBehalf: PLAN_ACCOUNT },
    } as const;
    const options = { owner: PLAN_ACCOUNT, expected: { sharesMinted: 50n } };
    const withIntent = { ...action, intent: { type: 'blueRefinance', params: {} } };
    expect(toSimulationLimits(withIntent as never, options)).toEqual(
      toSimulationLimits(action as never, options),
    );
  });

  test('error: an intent with no derivation throws unsupportedLimits', () => {
    expect(() => toSimulationLimits({ intent: intentOf('vaultV2ForceRedeem') })).toThrow(
      expect.objectContaining({ reason: 'unsupportedLimits' }),
    );
  });

  test('error: a malformed intent throws SimulationValidationError', () => {
    expect(() => toSimulationLimits({ intent: { type: 'blueLever' } as never })).toThrow(
      expect.objectContaining({ name: 'SimulationValidationError' }),
    );
  });
});
