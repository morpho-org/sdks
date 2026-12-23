import { MarketUtils } from '@morpho-org/blue-sdk';
import * as morphoSdk from '@morpho-org/morpho-sdk';
import { maxUint256 } from 'viem';
import { base, mainnet } from 'viem/chains';
import { describe, expect, expectTypeOf, test, vi } from 'vitest';

import { SimulationValidationError, TransactionPlanSimulationError } from '../errors.js';
import { MIDNIGHT_MARKET_INPUT_OPERATION_TYPES } from '../limits.js';
import { toMidnightRollSimulationLimits, toSimulationLimits } from '../requirements/limits.js';
import {
  PLAN_ACCOUNT,
  PLAN_EXPIRES_AT,
  PLAN_STEPS,
  planStepOf,
  planOf,
} from '../test-helpers/transaction-plan.js';
import {
  assertIntentMatchesPlan,
  INTENT_LIMIT_KINDS,
  normalizeTransactionPlanIntent,
  type TransactionPlanIntent,
  toTransactionPlanIntentLimits,
} from './intent-limits.js';

// The resolver's own output is tested in morpho-sdk; here it only has to return.
const RESOLUTION = vi.hoisted(() => ({ value: { chainId: 1, account: '0x', expiresAt: 0n } }));
vi.mock('@morpho-org/morpho-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@morpho-org/morpho-sdk')>()),
  planTransactionPlanIntent: () => RESOLUTION.value,
}));

const VAULT = '0x1111111111111111111111111111111111111111';
const TARGET = '0x2222222222222222222222222222222222222222';
const MARKET_ID = MarketUtils.getMarketId(PLAN_STEPS.blueBorrow.action.inputs.marketParams);
const LEVERAGE = PLAN_STEPS.blueLever.action.inputs;
const LEVERAGE_MARKET_ID = MarketUtils.getMarketId(LEVERAGE.marketParams);
const LEG = { penalty: 10n ** 16n, assets: 1_000n };

const intentOf = (type: string, params: Record<string, unknown>) =>
  ({
    type,
    params: { chainId: mainnet.id, account: PLAN_ACCOUNT, ...params },
  }) as TransactionPlanIntent;

const operationOf = (intent: TransactionPlanIntent) =>
  toTransactionPlanIntentLimits(intent).operations[0];

describe('toTransactionPlanIntentLimits', () => {
  test('default: a Vault V2 deposit intent maps to its typed-input limit', () => {
    const { vault, assets } = PLAN_STEPS.vaultV2Deposit.action.inputs;
    expect(
      toTransactionPlanIntentLimits(
        intentOf('vaultV2Deposit', { vault: { address: vault }, assets }),
      ),
    ).toEqual({
      kind: 'intent',
      intent: intentOf('vaultV2Deposit', { vault: { address: vault }, assets }),
      plan: RESOLUTION.value,
      operations: [{ type: 'vaultV2Deposit', vault, inputs: { assets }, referralFee: 0n }],
    });
  });

  test('behavior: a Blue supply-collateral-and-borrow intent maps both legs and its allocator charge', () => {
    expect(
      toTransactionPlanIntentLimits(
        intentOf('blueSupplyCollateralBorrow', {
          marketId: MARKET_ID,
          collateralAssets: 100n,
          borrowAssets: 50n,
          reallocations: [LEG],
        }),
      ).operations,
    ).toEqual([
      {
        type: 'blueSupplyCollateralBorrow',
        marketId: MARKET_ID,
        inputs: { borrowAssets: 50n, collateralAssets: 100n },
        referralFee: 0n,
        reallocationPenalty: 10n,
      },
    ]);
  });

  test.each([
    [
      'a vault deposit with a referral fee and slippage',
      intentOf('vaultV1Deposit', {
        vault: { address: VAULT },
        assets: 5n,
        referralFee: { bps: 25, recipient: TARGET },
        slippageTolerance: 3n,
      }),
      {
        type: 'vaultV1Deposit',
        vault: VAULT,
        inputs: { assets: 5n },
        referralFee: 25n * 10n ** 14n,
        slippageTolerance: 3n,
      },
    ],
    [
      'a vault withdrawal',
      intentOf('vaultV2Withdraw', { vault: { address: VAULT }, assets: 5n }),
      { type: 'vaultV2Withdraw', vault: VAULT, inputs: { assets: 5n }, referralFee: 0n },
    ],
    [
      'a vault redemption',
      intentOf('vaultV1Redeem', { shareToken: { address: VAULT }, shares: 5n }),
      { type: 'vaultV1Redeem', vault: VAULT, inputs: { shares: 5n }, referralFee: 0n },
    ],
    [
      'a migration by shares',
      intentOf('vaultV1MigrateToV2', {
        sourceVault: { address: VAULT },
        targetVault: { address: TARGET },
        shares: 5n,
      }),
      {
        type: 'vaultV1MigrateToV2',
        sourceVault: VAULT,
        targetVault: TARGET,
        inputs: { shares: 5n },
        referralFee: 0n,
      },
    ],
    [
      'a migration by assets',
      intentOf('vaultV1MigrateToV2', {
        sourceVault: { address: VAULT },
        targetVault: { address: TARGET },
        assets: 5n,
      }),
      expect.objectContaining({ inputs: { assets: 5n } }),
    ],
    [
      'a Blue supply',
      intentOf('blueSupply', { marketId: MARKET_ID, assets: 5n }),
      { type: 'blueSupply', marketId: MARKET_ID, inputs: { assets: 5n }, referralFee: 0n },
    ],
    [
      'a Blue withdrawal by shares with allocator legs',
      intentOf('blueWithdraw', { marketId: MARKET_ID, shares: 5n, reallocations: [LEG] }),
      {
        type: 'blueWithdraw',
        marketId: MARKET_ID,
        inputs: { shares: 5n },
        referralFee: 0n,
        reallocationPenalty: 10n,
      },
    ],
    [
      'a Blue assets withdrawal with an inactive shares field',
      intentOf('blueWithdraw', { marketId: MARKET_ID, assets: 5n, shares: 0n }),
      {
        type: 'blueWithdraw',
        marketId: MARKET_ID,
        inputs: { assets: 5n },
        referralFee: 0n,
        reallocationPenalty: 0n,
      },
    ],
    [
      'a Blue collateral supply',
      intentOf('blueSupplyCollateral', { marketId: MARKET_ID, collateralAssets: 5n }),
      { type: 'blueSupplyCollateral', marketId: MARKET_ID, inputs: { assets: 5n } },
    ],
    [
      'a Blue collateral withdrawal',
      intentOf('blueWithdrawCollateral', { marketId: MARKET_ID, collateralAssets: 5n }),
      { type: 'blueWithdrawCollateral', marketId: MARKET_ID, inputs: { assets: 5n } },
    ],
    [
      'a Blue borrow without legs',
      intentOf('blueBorrow', { marketId: MARKET_ID, borrowAssets: 5n }),
      {
        type: 'blueBorrow',
        marketId: MARKET_ID,
        inputs: { assets: 5n },
        referralFee: 0n,
        reallocationPenalty: 0n,
      },
    ],
    [
      'a full Blue repay',
      intentOf('blueRepay', { marketId: MARKET_ID, mode: { type: 'full' } }),
      expect.objectContaining({ type: 'blueRepay', inputs: 'full' }),
    ],
    [
      'a Blue repay of maxUint256 shares, the full-repay sentinel',
      intentOf('blueRepay', { marketId: MARKET_ID, mode: { type: 'shares', amount: maxUint256 } }),
      expect.objectContaining({ inputs: 'full' }),
    ],
    [
      'a Blue repay by shares',
      intentOf('blueRepay', { marketId: MARKET_ID, mode: { type: 'shares', amount: 5n } }),
      expect.objectContaining({ inputs: { shares: 5n } }),
    ],
    [
      'a collateral-only supply and borrow',
      intentOf('blueSupplyCollateralBorrow', {
        marketId: MARKET_ID,
        collateralAssets: 5n,
        borrowAssets: 0n,
      }),
      {
        type: 'blueSupplyCollateralBorrow',
        marketId: MARKET_ID,
        inputs: { collateralAssets: 5n },
        referralFee: 0n,
      },
    ],
    [
      'a full repay and collateral withdrawal',
      intentOf('blueRepayWithdrawCollateral', {
        marketId: MARKET_ID,
        collateralAssets: 5n,
        repayShares: maxUint256,
      }),
      expect.objectContaining({ inputs: { repay: 'full', collateralAssets: 5n } }),
    ],
    [
      'a collateral-only withdrawal through repayWithdrawCollateral',
      intentOf('blueRepayWithdrawCollateral', {
        marketId: MARKET_ID,
        collateralAssets: 5n,
        repayAssets: 0n,
      }),
      expect.objectContaining({ inputs: { collateralAssets: 5n } }),
    ],
  ])('behavior: %s maps from its params', (_, intent, expected) => {
    expect(operationOf(intent)).toEqual(expected);
  });

  test.each(['vaultV1Withdraw', 'vaultV2Withdraw'] as const)(
    '%s does not use share-allowance tolerance as a simulation limit',
    (type) => {
      const intent = intentOf(type, {
        vault: { address: VAULT },
        assets: 5n,
        slippageTolerance: 50n * 10n ** 14n,
      });
      expect(operationOf(intent)).toEqual({
        type,
        vault: VAULT,
        inputs: { assets: 5n },
        referralFee: 0n,
      });
    },
  );

  test('behavior: every morpho-sdk prepare function has an intent type', () => {
    const prepared = Object.keys(morphoSdk)
      .filter((name) => /^prepare[A-Z]/.test(name))
      .map((name) => name.charAt(7).toLowerCase() + name.slice(8))
      .sort();
    expect(Object.keys(INTENT_LIMIT_KINDS).sort()).toEqual(prepared);
  });

  test('behavior: a referral fee paid back to the account derives the same limit as for any recipient', () => {
    expect(
      operationOf(
        intentOf('blueSupply', {
          marketId: MARKET_ID,
          assets: 5n,
          referralFee: { bps: 10, recipient: PLAN_ACCOUNT.toLowerCase() },
        }),
      ),
    ).toEqual(expect.objectContaining({ type: 'blueSupply', referralFee: 10n ** 15n }));
  });

  test.each(Object.entries(INTENT_LIMIT_KINDS).filter(([, kind]) => kind === 'unsupported'))(
    'error: "unsupportedLimits" for a %s intent',
    (type) => {
      expect(() => toTransactionPlanIntentLimits(intentOf(type, {}))).toThrow(
        expect.objectContaining({ reason: 'unsupportedLimits' }),
      );
    },
  );

  test.each([
    [
      'blueLever',
      {
        type: 'blueLever',
        marketId: LEVERAGE_MARKET_ID,
        account: PLAN_ACCOUNT,
        inputs: { collateralAssets: 100n, loanAssets: 0n, nativeAssets: 0n },
        reallocationPenalty: 0n,
        zeroExQuote: {
          settler: LEVERAGE.settler,
          sellToken: LEVERAGE.marketParams.loanToken,
          buyToken: LEVERAGE.marketParams.collateralToken,
          mode: 'exactOutput',
          buyAmount: 100n,
          maxSellAmount: 100n,
        },
      },
    ],
    [
      'blueDelever',
      {
        type: 'blueDelever',
        marketId: LEVERAGE_MARKET_ID,
        account: PLAN_ACCOUNT,
        zeroExQuote: {
          settler: LEVERAGE.settler,
          sellToken: LEVERAGE.marketParams.collateralToken,
          buyToken: LEVERAGE.marketParams.loanToken,
          mode: 'exactInput',
          sellAmount: 100n,
          minBuyAmount: 100n,
        },
      },
    ],
    [
      'blueClose',
      {
        type: 'blueLeverageClose',
        marketId: LEVERAGE_MARKET_ID,
        account: PLAN_ACCOUNT,
        zeroExQuote: {
          settler: LEVERAGE.settler,
          sellToken: LEVERAGE.marketParams.collateralToken,
          buyToken: LEVERAGE.marketParams.loanToken,
          mode: 'exactOutput',
          buyAmount: 100n,
          maxSellAmount: 100n,
        },
      },
    ],
  ] as const)(
    'behavior: a %s intent maps to the leverage limit of the action morpho-sdk rebuilds',
    (type, limit) => {
      RESOLUTION.value = {
        chainId: 1,
        account: PLAN_ACCOUNT,
        expiresAt: 0n,
        action: PLAN_STEPS[type].action,
      } as never;
      try {
        expect(operationOf(intentOf(type, {}))).toEqual(limit);
      } finally {
        RESOLUTION.value = { chainId: 1, account: '0x', expiresAt: 0n };
      }
    },
  );

  test('behavior: a leverage limit carries the swap fee of the rebuilt action', () => {
    const swapFee = { recipient: VAULT, assets: 3n };
    RESOLUTION.value = {
      chainId: 1,
      account: PLAN_ACCOUNT,
      expiresAt: 0n,
      action: {
        ...PLAN_STEPS.blueClose.action,
        inputs: { ...PLAN_STEPS.blueClose.action.inputs, swapFee },
      },
    } as never;
    try {
      expect(operationOf(intentOf('blueClose', {}))).toEqual(
        expect.objectContaining({ zeroExQuote: expect.objectContaining({ swapFee }) }),
      );
    } finally {
      RESOLUTION.value = { chainId: 1, account: '0x', expiresAt: 0n };
    }
  });

  describe('Midnight intents whose limits come from the rebuilt action', () => {
    const ACTION_TYPES = Object.entries(INTENT_LIMIT_KINDS)
      .filter(([type, kind]) => kind === 'action' && type.startsWith('midnight'))
      .map(([type]) => type);
    // Sell bounds within 10% of the fixture offer's price, so morpho-sdk can encode the take.
    const BUILDABLE_TARGETS: Partial<Record<keyof typeof PLAN_STEPS, unknown>> = {
      midnightTakeBorrow: { type: 'assets', assets: 100n, maxUnits: 110n },
      midnightSupplyCollateralTakeBorrow: { type: 'assets', assets: 100n, maxUnits: 110n },
      midnightTakeWithdraw: { type: 'units', units: 123n, minSellerAssets: 110n },
    };
    const actionOf = (type: keyof typeof PLAN_STEPS) => {
      const { action } = PLAN_STEPS[type];
      const target = BUILDABLE_TARGETS[type];
      return target === undefined
        ? action
        : ({ ...action, inputs: { ...action.inputs, target } } as typeof action);
    };
    const resolveTo = (type: keyof typeof PLAN_STEPS, receiver?: string) => {
      const action = actionOf(type);
      RESOLUTION.value = {
        chainId: base.id,
        account: PLAN_ACCOUNT,
        expiresAt: PLAN_EXPIRES_AT,
        action:
          receiver === undefined
            ? action
            : { ...action, inputs: { ...action.inputs, receiver, collateralReceiver: receiver } },
      } as never;
    };
    const restore = () => {
      RESOLUTION.value = { chainId: 1, account: '0x', expiresAt: 0n };
    };
    const midnightIntent = (type: string) =>
      ({ type, params: { chainId: base.id, account: PLAN_ACCOUNT } }) as TransactionPlanIntent;

    test.each(['vaultV2MidnightCancel', 'vaultV2MidnightMakeLend'])(
      'rejects execution-only %s from public limits helpers',
      (type) => {
        const intent = midnightIntent(type);
        const error = expect.objectContaining({ reason: 'unsupportedLimits' });
        expect(() => toTransactionPlanIntentLimits(intent)).toThrow(error);
        expect(() => toSimulationLimits({ intent })).toThrow(error);
      },
    );

    test.each(ACTION_TYPES)(
      'behavior: a %s intent gives the limits toSimulationLimits gives the built action',
      (type) => {
        resolveTo(planStepOf(type));
        try {
          const step = { id: 'operation', label: 'Operation', action: actionOf(planStepOf(type)) };
          const { action } = morphoSdk.buildTransaction(planOf([step as never]), step as never);
          const entity = (
            action.type === 'midnightBlueFallbackRollingRoll'
              ? toMidnightRollSimulationLimits(action, { owner: PLAN_ACCOUNT })
              : toSimulationLimits(action, {
                  owner: PLAN_ACCOUNT,
                  ...('receiver' in step.action.inputs && {
                    receiver: step.action.inputs.receiver,
                  }),
                  ...('collateralReceiver' in step.action.inputs && {
                    receiver: step.action.inputs.collateralReceiver,
                  }),
                  ...((type === 'midnightSupplyCollateralWithNative' ||
                    MIDNIGHT_MARKET_INPUT_OPERATION_TYPES.some((input) => input === type)) && {
                    market: ((step.action.inputs as unknown as { market?: never }).market ??
                      (step.action.inputs as unknown as { collateral: { market: never } })
                        .collateral.market) as never,
                  }),
                })
          ) as { readonly operations: unknown; readonly effects?: unknown };
          const limits = toTransactionPlanIntentLimits(midnightIntent(type));
          expect(limits.operations).toEqual(entity.operations);
          expect(limits.effects ?? []).toEqual(entity.effects ?? []);
          expect(limits.operations.length + (limits.effects?.length ?? 0)).toBeGreaterThan(0);
        } finally {
          restore();
        }
      },
    );

    test('default: a collateral deposit pays and credits exactly the deposited amount', () => {
      resolveTo('midnightSupplyCollateral');
      try {
        expect(operationOf(midnightIntent('midnightSupplyCollateral'))).toMatchObject({
          type: 'midnightSupplyCollateral',
          collateralIndex: 0n,
          quote: { assetsPaid: 100n, collateralSupplied: 100n },
        });
      } finally {
        restore();
      }
    });

    test('behavior: a redemption to another receiver measures that receiver', () => {
      resolveTo('midnightRedeem', TARGET);
      try {
        expect(operationOf(midnightIntent('midnightRedeem'))).toMatchObject({
          type: 'midnightRedeem',
          receiver: TARGET,
          quote: { assetsReceived: 100n, creditRedeemed: 100n },
        });
      } finally {
        restore();
      }
    });

    test('behavior: an enabling setConfig gives its exact configuration effect and no operation', () => {
      resolveTo('midnightBlueFallbackRollingSetConfig');
      try {
        const limits = toTransactionPlanIntentLimits(
          midnightIntent('midnightSetBlueFallbackRolling'),
        );
        const { inputs } = PLAN_STEPS.midnightBlueFallbackRollingSetConfig.action;
        expect(limits.operations).toEqual([]);
        expect(limits.effects).toEqual([
          {
            type: 'midnightBlueFallbackRollingSetConfig',
            user: PLAN_ACCOUNT,
            midnightMarket: inputs.midnightMarket,
            blueMarket: inputs.blueMarket,
            config: inputs.config,
            enabled: true,
          },
        ]);
      } finally {
        restore();
      }
    });

    test("behavior: a roll of the account's own position gives its roll limit", () => {
      resolveTo('midnightBlueFallbackRollingRoll');
      try {
        expect(
          toTransactionPlanIntentLimits(midnightIntent('midnightRoll')).operations,
        ).toMatchObject([
          { type: 'midnightBlueFallbackRollingRoll', account: PLAN_ACCOUNT, assets: 100n },
        ]);
      } finally {
        restore();
      }
    });

    test("error: a roll of another borrower's position has no limit form", () => {
      expect(() =>
        toTransactionPlanIntentLimits({
          type: 'midnightRoll',
          params: { chainId: base.id, account: PLAN_ACCOUNT, user: TARGET },
        } as unknown as TransactionPlanIntent),
      ).toThrow(expect.objectContaining({ reason: 'unsupportedLimits' }));
    });

    test('behavior: a cancellation gives its exact cancellation effect and no operation', () => {
      resolveTo('midnightCancelOffers');
      try {
        const limits = toTransactionPlanIntentLimits(midnightIntent('midnightCancelOffers'));
        expect(limits.operations).toEqual([]);
        expect(limits.effects).toEqual([
          {
            type: 'midnightCancelOffers',
            onBehalf: PLAN_ACCOUNT,
            groups: PLAN_STEPS.midnightCancelOffers.action.inputs.groups,
          },
        ]);
      } finally {
        restore();
      }
    });
  });

  test('error: a Blue-funded lend publication, whose share floor needs the pinned block, points to simulateTransactionPlan', () => {
    expect(() => toTransactionPlanIntentLimits(intentOf('midnightSupplyBlueMakeLend', {}))).toThrow(
      expect.objectContaining({
        reason: 'unsupportedLimits',
        message: expect.stringMatching(/simulateTransactionPlan/),
      }),
    );
  });

  test('error: a Vault V2 force redeem points to toSimulationLimits', () => {
    expect(() => toTransactionPlanIntentLimits(intentOf('vaultV2ForceRedeem', {}))).toThrow(
      /toSimulationLimits/,
    );
  });

  test.each([
    ['null', null],
    ['a string', 'vaultV2Deposit'],
    ['an unknown type', { type: 'deposit', params: {} }],
    ['an inherited type', { type: 'toString', params: {} }],
    ['missing params', { type: 'vaultV2Deposit' }],
    ['null params', { type: 'vaultV2Deposit', params: null }],
    ['params without a vault', intentOf('vaultV2Deposit', { assets: 1n })],
    ['a repay without a mode', intentOf('blueRepay', { marketId: MARKET_ID })],
    [
      'a negative collateral leg beside a borrow',
      intentOf('blueSupplyCollateralBorrow', {
        marketId: MARKET_ID,
        collateralAssets: -1n,
        borrowAssets: 5n,
      }),
    ],
    [
      'a negative repay leg',
      intentOf('blueRepayWithdrawCollateral', {
        marketId: MARKET_ID,
        collateralAssets: 5n,
        repayAssets: -1n,
      }),
    ],
    [
      'one-shot reallocation iterators',
      intentOf('blueSupplyCollateralBorrow', {
        marketId: MARKET_ID,
        collateralAssets: 5n,
        borrowAssets: 5n,
        reallocations: [LEG].values(),
      }),
    ],
    [
      'a Blue withdrawal with both assets and shares',
      intentOf('blueWithdraw', { marketId: MARKET_ID, assets: 5n, shares: 5n }),
    ],
    [
      'a fractional referral fee',
      intentOf('blueSupply', { marketId: MARKET_ID, assets: 1n, referralFee: { bps: 1.5 } }),
    ],
  ])('error: SimulationValidationError for %s', (_, intent) => {
    expect(() => toTransactionPlanIntentLimits(intent as never)).toThrow(SimulationValidationError);
  });
});

describe('normalizeTransactionPlanIntent', () => {
  test('behavior: one-shot reallocatable vault iterators become arrays in a copy of the options', () => {
    const options = { maxPenalty: 1n, reallocatableVaults: [VAULT, TARGET].values() };
    const intent = intentOf('blueLever', { reallocationOptions: options });
    const normalized = normalizeTransactionPlanIntent(intent, 9n);
    expect(normalized.params).toMatchObject({
      now: 9n,
      reallocationOptions: { maxPenalty: 1n, reallocatableVaults: [VAULT, TARGET] },
    });
    expect((intent.params as { reallocationOptions?: unknown }).reallocationOptions).toBe(options);
    expect(options).not.toHaveProperty('reallocatableVaults', [VAULT, TARGET]);
  });

  test('behavior: array vaults and options without vaults are kept as given', () => {
    const options = { reallocatableVaults: [VAULT] };
    const normalized = normalizeTransactionPlanIntent(
      intentOf('blueLever', { reallocationOptions: options }),
      9n,
    );
    expect((normalized.params as { reallocationOptions?: unknown }).reallocationOptions).toBe(
      options,
    );
  });

  test('behavior: a Set of reallocations becomes an array, and the result is typed as one', () => {
    const params = {
      chainId: mainnet.id,
      account: PLAN_ACCOUNT,
      marketId: MARKET_ID,
      collateralAssets: 5n,
      borrowAssets: 5n,
      reallocations: new Set([LEG]),
    } as unknown as Omit<morphoSdk.BlueSupplyCollateralBorrowPlanParams, 'reallocations'> & {
      readonly reallocations: Set<morphoSdk.VaultV2BlueReallocation>;
    };
    const intent = normalizeTransactionPlanIntent(
      { type: 'blueSupplyCollateralBorrow', params } as const,
      7n,
    );
    expectTypeOf(intent.params.reallocations).toEqualTypeOf<
      readonly morphoSdk.VaultV2BlueReallocation[] | undefined
    >();
    expectTypeOf(intent.params.now).toEqualTypeOf<bigint>();
    expect(intent.params.reallocations).toEqual([LEG]);
    expect(intent.params.now).toBe(7n);
    expect(params.reallocations).toBeInstanceOf(Set);
  });

  test('behavior: an intent with union params keeps its fields and stays a TransactionPlanIntent', () => {
    const params = {
      chainId: mainnet.id,
      account: PLAN_ACCOUNT,
      marketId: MARKET_ID,
      shares: 5n,
    } as unknown as morphoSdk.BlueWithdrawPlanParams;
    const intent = normalizeTransactionPlanIntent({ type: 'blueWithdraw', params } as const, 7n);
    expectTypeOf(intent).toExtend<TransactionPlanIntent>();
    expectTypeOf(intent.params).toExtend<morphoSdk.BlueWithdrawPlanParams>();
    expect(intent.params).toMatchObject({ shares: 5n, now: 7n });
  });

  test('behavior: a Set of reallocatable vaults becomes an array, and the result is typed as one', () => {
    const params = {
      chainId: mainnet.id,
      account: PLAN_ACCOUNT,
      reallocationOptions: { reallocatableVaults: new Set([VAULT]) },
    } as unknown as Omit<morphoSdk.BlueLeverPlanParams, 'reallocationOptions'> & {
      readonly reallocationOptions: { readonly reallocatableVaults: Set<typeof VAULT> };
    };
    const intent = normalizeTransactionPlanIntent({ type: 'blueLever', params } as const, 7n);
    expectTypeOf(intent).toExtend<TransactionPlanIntent>();
    expectTypeOf(intent.params.reallocationOptions?.reallocatableVaults).toEqualTypeOf<
      readonly (typeof VAULT)[] | undefined
    >();
    expect(intent.params.reallocationOptions?.reallocatableVaults).toEqual([VAULT]);
  });

  test('default: an intent that already has `now` keeps it', () => {
    const intent = normalizeTransactionPlanIntent(
      intentOf('vaultV2Deposit', { vault: { address: VAULT }, assets: 1n, now: 3n }),
      7n,
    );
    expect(intent.params.now).toBe(3n);
  });

  describe('Blue full moves, quoted from the intent snapshots', () => {
    const CALLBACK = '0x000000000000000000000000000000000000c0eE';
    const IN_KIND_MARKET_ID = MarketUtils.getMarketId(
      PLAN_STEPS.vaultV1InKindRedeem.action.inputs.marketParamsList[0]!,
    );
    const resolveTo = (
      type: 'blueRefinance' | 'blueWithdrawBuyCallback',
      quote: Record<string, bigint>,
    ) => {
      RESOLUTION.value = {
        chainId: mainnet.id,
        account: PLAN_ACCOUNT,
        expiresAt: PLAN_EXPIRES_AT,
        action: PLAN_STEPS[type].action,
        quote,
      } as never;
    };
    const restore = () => {
      RESOLUTION.value = { chainId: 1, account: '0x', expiresAt: 0n };
    };
    const blueIntent = (type: string) =>
      ({ type, params: { chainId: mainnet.id, account: PLAN_ACCOUNT } }) as TransactionPlanIntent;
    const entityOf = (
      type: 'blueRefinance' | 'blueWithdrawBuyCallback',
      options: Partial<Parameters<typeof toSimulationLimits>[1]>,
    ) => {
      const step = PLAN_STEPS[type];
      const { action } = morphoSdk.buildTransaction(planOf([step]), step);
      return toSimulationLimits(action, { owner: PLAN_ACCOUNT, ...options });
    };

    test('behavior: a refinance quotes the burned source and capped destination borrow shares as expected', () => {
      const quote = { sharesBurned: 50n, sharesMinted: 60n };
      resolveTo('blueRefinance', quote);
      try {
        const limits = toTransactionPlanIntentLimits(blueIntent('blueRefinance'));
        expect(limits.operations).toEqual(
          entityOf('blueRefinance', { expected: quote }).operations,
        );
        expect(limits.operations[0]).toMatchObject({ type: 'blueRefinance', quote });
      } finally {
        restore();
      }
    });

    test('behavior: a BlueBuyCallback withdrawal measures the callback position and pays the owner at least its quote', () => {
      const quote = { sharesBurned: 100n, assetsReceived: 90n };
      resolveTo('blueWithdrawBuyCallback', quote);
      try {
        const limits = toTransactionPlanIntentLimits(blueIntent('blueWithdrawBuyCallback'));
        expect(limits.operations).toEqual(
          entityOf('blueWithdrawBuyCallback', { onBehalf: CALLBACK, expected: quote }).operations,
        );
        expect(limits.operations[0]).toMatchObject({
          type: 'blueWithdraw',
          account: CALLBACK,
          quote,
        });
      } finally {
        restore();
      }
    });

    test.each(['vaultV1InKindRedeem', 'vaultV2InKindRedeem'] as const)(
      'behavior: a %s intent caps the burn and floors the idle payout and delivered positions as quoted',
      (type) => {
        const quote = {
          sharesBurned: 120n,
          assetsReceived: 10n,
          positions: [{ marketId: IN_KIND_MARKET_ID, supplyShares: 90n }],
        };
        RESOLUTION.value = {
          chainId: mainnet.id,
          account: PLAN_ACCOUNT,
          expiresAt: PLAN_EXPIRES_AT,
          action: PLAN_STEPS[type].action,
          quote,
        } as never;
        try {
          const limits = toTransactionPlanIntentLimits(blueIntent(type));
          const step = PLAN_STEPS[type];
          const { action } = morphoSdk.buildTransaction(planOf([step]), step);
          expect(limits.operations).toEqual(
            toSimulationLimits(action, { owner: PLAN_ACCOUNT, expected: quote }).operations,
          );
          expect(limits.operations[0]).toMatchObject({ type, quote });
        } finally {
          restore();
        }
      },
    );

    test('behavior: a Vault V2 force withdrawal caps the burn at its share-price floor and floors the payout at the preview', () => {
      const quote = { assetsReceived: 95n };
      RESOLUTION.value = {
        chainId: mainnet.id,
        account: PLAN_ACCOUNT,
        expiresAt: PLAN_EXPIRES_AT,
        action: PLAN_STEPS.vaultV2ForceWithdraw.action,
        quote,
      } as never;
      try {
        const limits = toTransactionPlanIntentLimits(blueIntent('vaultV2ForceWithdraw'));
        const step = PLAN_STEPS.vaultV2ForceWithdraw;
        const { action } = morphoSdk.buildTransaction(planOf([step]), step);
        expect(limits.operations).toEqual(
          toSimulationLimits(action, { owner: PLAN_ACCOUNT, expected: quote }).operations,
        );
        expect(limits.operations[0]).toMatchObject({
          type: 'vaultV2ForceWithdraw',
          quote: { assetsReceived: 95n, sharesBurned: expect.any(BigInt) },
        });
      } finally {
        restore();
      }
    });

    test('error: a refinance with no quoted shares cannot be limited', () => {
      resolveTo('blueRefinance', {});
      try {
        expect(() => toTransactionPlanIntentLimits(blueIntent('blueRefinance'))).toThrow(
          SimulationValidationError,
        );
      } finally {
        restore();
      }
    });
  });
});

describe('assertIntentMatchesPlan', () => {
  const plan = planOf([PLAN_STEPS.vaultV2Deposit]);

  test('default: an intent for the plan chain and account passes, in any address casing', () => {
    expect(() =>
      assertIntentMatchesPlan(
        intentOf('vaultV2Deposit', { account: PLAN_ACCOUNT.toLowerCase() }),
        plan,
      ),
    ).not.toThrow();
  });

  test.each([
    ['another chain', { chainId: base.id }, 'chainMismatch'],
    ['another account', { account: TARGET }, 'invalidPlan'],
    ['a missing account', { account: undefined }, 'invalidPlan'],
    ['a malformed account', { account: '0x1234' }, 'invalidPlan'],
  ])('error: TransactionPlanSimulationError for an intent on %s', (_, params, reason) => {
    expect(() => assertIntentMatchesPlan(intentOf('vaultV2Deposit', params), plan)).toThrow(
      expect.objectContaining({ reason }),
    );
    expect(() => assertIntentMatchesPlan(intentOf('vaultV2Deposit', params), plan)).toThrow(
      TransactionPlanSimulationError,
    );
  });
});
