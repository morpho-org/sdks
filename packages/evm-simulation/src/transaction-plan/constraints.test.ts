import type { Step, TransactionPlanIntentResolution } from '@morpho-org/morpho-sdk';

import { MarketUtils } from '@morpho-org/blue-sdk';
import { type Address, ethAddress, zeroAddress } from 'viem';
import { describe, expect, test } from 'vitest';

import type { TransactionPlanOutcome } from './types.js';

import { SimulationValidationError } from '../errors.js';
import {
  PLAN_ACCOUNT,
  PLAN_EXPIRES_AT,
  PLAN_STEPS,
  PLAN_VAULT,
} from '../test-helpers/transaction-plan.js';
import { parseConstraints, violatedConstraint } from './constraints.js';

const OTHER: Address = '0x000000000000000000000000000000000000dEaD';

const expectedOf = (step: Step): TransactionPlanIntentResolution => ({
  chainId: step.action.inputs.chainId,
  account: PLAN_ACCOUNT,
  expiresAt: PLAN_EXPIRES_AT,
  action: step.action,
});

const DEPOSIT = expectedOf(PLAN_STEPS.vaultV2Deposit as Step);
const SUPPLY = expectedOf(PLAN_STEPS.blueSupply as Step);
const MARKET = (PLAN_STEPS.blueSupply.action.inputs as { marketParams: { loanToken: Address } })
  .marketParams;
const MARKET_ID = MarketUtils.getMarketId(PLAN_STEPS.blueSupply.action.inputs.marketParams);

const outcomeOf = (overrides: Partial<TransactionPlanOutcome>): TransactionPlanOutcome =>
  ({ tokenDeltas: [], bluePositions: [], ...overrides }) as unknown as TransactionPlanOutcome;

describe('parseConstraints', () => {
  test('default: no limits add no constraint', () => {
    expect(parseConstraints(undefined, DEPOSIT)).toBeUndefined();
  });

  test('behavior: bounds on a token the intent moves are accepted, in any address casing', () => {
    const limits = { tokenDeltas: [{ token: PLAN_VAULT.asset.toLowerCase(), min: -100n }] };
    expect(parseConstraints(limits, DEPOSIT)).toBe(limits);
  });

  test('behavior: any token can be bounded, including native ETH and a vault payout asset', () => {
    const limits = {
      tokenDeltas: [
        { token: ethAddress, min: -100n },
        { token: OTHER, max: 0n },
        { token: zeroAddress, max: 0n },
      ],
    };
    expect(parseConstraints(limits, DEPOSIT)).toBe(limits);
  });

  test('behavior: a Blue position bound is accepted for a Blue intent', () => {
    const limits = { bluePosition: { supplyShares: { min: 1n } } };
    expect(parseConstraints(limits, SUPPLY)).toBe(limits);
  });

  test.each([
    ['"none"', 'none'],
    ['null', null],
    ['an array', []],
    ['simulate operation limits', { operations: [] }],
    [
      'an unknown key beside a known one',
      { tokenDeltas: [{ token: PLAN_VAULT.asset, min: 0n }], extra: 1 },
    ],
    ['an empty tokenDeltas', { tokenDeltas: [] }],
    ['a non-array tokenDeltas', { tokenDeltas: {} }],
    ['a null entry', { tokenDeltas: [null] }],
    ['a non-address token', { tokenDeltas: [{ token: 'usdc', min: 0n }] }],
    ['a hole in tokenDeltas', { tokenDeltas: new Array(1) }],
    [
      'a token constrained twice',
      {
        tokenDeltas: [
          { token: PLAN_VAULT.asset, min: 0n },
          { token: PLAN_VAULT.asset.toLowerCase(), max: 0n },
        ],
      },
    ],
    ['a bound with neither min nor max', { tokenDeltas: [{ token: PLAN_VAULT.asset }] }],
    ['a number bound', { tokenDeltas: [{ token: PLAN_VAULT.asset, min: 0 }] }],
    ['a string bound', { tokenDeltas: [{ token: PLAN_VAULT.asset, max: '1' }] }],
    ['min above max', { tokenDeltas: [{ token: PLAN_VAULT.asset, min: 2n, max: 1n }] }],
    ['an unknown bound key', { tokenDeltas: [{ token: PLAN_VAULT.asset, min: 0n, exact: 0n }] }],
    ['a Blue position for a vault intent', { bluePosition: { supplyShares: { min: 0n } } }],
  ])('error: SimulationValidationError for %s', (_, limits) => {
    expect(() => parseConstraints(limits, DEPOSIT)).toThrow(SimulationValidationError);
  });

  test.each([
    ['an empty Blue position', { bluePosition: {} }],
    ['an unknown Blue position key', { bluePosition: { debt: { max: 0n } } }],
    ['a null Blue position', { bluePosition: null }],
    ['a Blue bound that is not an object', { bluePosition: { collateral: 1n } }],
  ])('error: SimulationValidationError for %s', (_, limits) => {
    expect(() => parseConstraints(limits, SUPPLY)).toThrow(SimulationValidationError);
  });
});

describe('violatedConstraint', () => {
  const tokenOutcome = (diff: bigint) =>
    outcomeOf({
      tokenDeltas: [
        { account: PLAN_ACCOUNT, changes: [{ token: PLAN_VAULT.asset, diff }] },
        { account: OTHER, changes: [{ token: PLAN_VAULT.asset, diff: -1_000n }] },
      ] as never,
    });

  test('default: no constraints are never violated', () => {
    expect(
      violatedConstraint(undefined, {
        outcome: tokenOutcome(0n),
        account: PLAN_ACCOUNT,
        expected: DEPOSIT,
      }),
    ).toBeUndefined();
  });

  test.each([
    [-100n, undefined],
    [-50n, undefined],
    [-101n, 'tokenDeltas[0].min'],
    [1n, 'tokenDeltas[0].max'],
  ])('behavior: an account change of %s against [-100, 0] fails at %s', (diff, field) => {
    const error = violatedConstraint(
      { tokenDeltas: [{ token: PLAN_VAULT.asset, min: -100n, max: 0n }] },
      { outcome: tokenOutcome(diff), account: PLAN_ACCOUNT, expected: DEPOSIT },
    );
    expect(error === undefined ? undefined : { reason: error.reason, field: error.field }).toEqual(
      field === undefined ? undefined : { reason: 'constraintViolated', field },
    );
  });

  test('behavior: a token the run does not move counts as a zero change', () => {
    expect(
      violatedConstraint(
        { tokenDeltas: [{ token: PLAN_VAULT.asset, min: 1n }] },
        { outcome: outcomeOf({}), account: PLAN_ACCOUNT, expected: DEPOSIT },
      ),
    ).toMatchObject({ reason: 'constraintViolated', field: 'tokenDeltas[0].min' });
  });

  test('behavior: Blue position bounds read only the account change in the intent market', () => {
    const outcome = outcomeOf({
      bluePositions: [
        {
          marketId: MARKET_ID.toUpperCase().replace('0X', '0x'),
          account: PLAN_ACCOUNT,
          supplyShares: 5n,
        },
        { marketId: MARKET_ID, account: OTHER, supplyShares: 1_000n },
      ] as never,
    });
    const context = { outcome, account: PLAN_ACCOUNT, expected: SUPPLY };
    expect(
      violatedConstraint({ bluePosition: { supplyShares: { min: 5n } } }, context),
    ).toBeUndefined();
    expect(
      violatedConstraint({ bluePosition: { supplyShares: { min: 6n } } }, context),
    ).toMatchObject({
      reason: 'constraintViolated',
      field: 'bluePosition.supplyShares.min',
    });
    expect(
      violatedConstraint({ bluePosition: { borrowShares: { max: -1n } } }, context),
    ).toMatchObject({
      field: 'bluePosition.borrowShares.max',
    });
  });

  test('behavior: the market loan token is a token the Blue intent moves', () => {
    expect(() =>
      parseConstraints({ tokenDeltas: [{ token: MARKET.loanToken, max: 0n }] }, SUPPLY),
    ).not.toThrow();
  });
});
