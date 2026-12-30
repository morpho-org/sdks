import { MarketParams } from '@morpho-org/blue-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import {
  type Address,
  decodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  zeroAddress,
} from 'viem';
import { base } from 'viem/chains';
import { assert, describe, expect, test, vi } from 'vitest';

import type { Step, TransactionPlan } from './types.js';

import { IN_KIND_ASSET, IN_KIND_USER, IN_KIND_VAULT } from '../../test/fixtures/inKindRedeem.js';
import { makeLeverPlanInput, makeLeverQuote } from '../../test/fixtures/lever.js';
import { makeClosePlanInput } from '../../test/fixtures/zeroExClose.js';
import {
  BTC,
  DELEVER_SLIPPAGE,
  deleverMarketParams,
  makeDeleverData,
  makeDeleverExactOutputQuote,
  makeDeleverQuote,
  USDC,
} from '../../test/fixtures/zeroExDelever.js';
import { registerZeroExFixtureBundle, zeroExFixture } from '../../test/fixtures/zeroExQuote.js';
import { shipZeroExLeverageBundle } from '../../test/helpers/shippedZeroExLeverageBundle.js';
import { blueAbi } from '../abis.js';
import * as sdk from '../index.js';
import {
  NonPositiveInputError,
  ReferralFeePctExceededError,
  ReferralFeeRecipientMissingError,
  UnsupportedErc20ApprovalSpenderError,
} from '../types/error.js';
import {
  UnsupportedTransactionPlanActionError,
  UnsupportedTransactionPlanVersionError,
} from './error.js';
import * as transactionPlan from './index.js';
import {
  applySignatures,
  buildTransaction,
  buildTransactions,
  getPendingSignatureRequests,
} from './plan.js';
import { parseTransactionPlan, serializeTransactionPlan } from './serde.js';

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../../test/helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const inputs = {
  chainId: 1,
  account: IN_KIND_USER,
  vault: IN_KIND_VAULT,
  asset: IN_KIND_ASSET,
  assets: 100n,
  maxSharePrice: 10n ** 27n,
  deadline: 2_000_000_000n,
  referralFeePct: 0n,
  referralFeeRecipient: zeroAddress,
};
const step = {
  id: 'deposit',
  label: 'Deposit',
  action: { type: 'vaultV2Deposit', inputs, signatureRequestIds: {} },
} as const satisfies Step;
const plan: TransactionPlan = {
  version: 2,
  chainId: 1,
  account: IN_KIND_USER,
  expiresAt: Number(inputs.deadline),
  steps: [step],
  signatureRequests: [],
};

const marketWithBadChecksum = (market: MarketParams) => {
  const loanToken = `0x${market.loanToken.slice(2).toUpperCase()}` as Address;
  expect(isAddress(loanToken)).toBe(false);
  return new MarketParams({ ...market, loanToken });
};

const swapFee = { pct: 10n ** 15n, recipient: IN_KIND_VAULT };

describe('stored plan compatibility', () => {
  test('restores a data-only Lever and keeps origin bytes off its prerequisites', async () => {
    registerZeroExFixtureBundle();
    const handle = createMockClient(base);
    const input = makeLeverPlanInput();
    const taker = `0x${input.quote.taker.slice(2).toUpperCase()}` as Address;
    expect(isAddress(taker)).toBe(false);
    mockRead(handle, {
      address: getChainAddress(base.id, 'blue'),
      abi: blueAbi,
      functionName: 'isAuthorized',
      result: false,
    });
    for (const address of [input.marketParams.collateralToken, input.marketParams.loanToken]) {
      mockRead(handle, { address, abi: erc20Abi, functionName: 'allowance', result: 0n });
    }
    const prepared = await sdk.prepareBlueLever(handle.client, {
      ...input,
      quote: { ...makeLeverQuote({ swapFee }), taker },
      swapFeePct: swapFee.pct,
      swapFeeRecipient: swapFee.recipient,
      marketParams: marketWithBadChecksum(input.marketParams),
      calldataOrigin: '0xa1b2',
    });
    const stored = serializeTransactionPlan(prepared);
    const restored = parseTransactionPlan(stored);
    expect(restored).toEqual(prepared);
    expect(Object.isFrozen(prepared.steps[3]?.action.inputs)).toBe(true);
    const lever = restored.steps[3];
    assert(lever?.action.type === 'blueLever');
    expect(lever.action.inputs.bundle).toBe(zeroExFixture.bundle);
    expect(restored.steps.map(({ action }) => action.type)).toEqual([
      'erc20Approval',
      'erc20Approval',
      'zeroExLeverageAuthorization',
      'blueLever',
    ]);
    expect(restored.steps[0]?.action.inputs).toMatchObject({
      token: input.marketParams.collateralToken,
      spender: zeroExFixture.bundle,
    });
    expect(restored.steps[1]?.action.inputs).toMatchObject({
      token: getAddress(input.marketParams.loanToken),
      spender: zeroExFixture.bundle,
    });
    expect(restored.steps[2]?.action.inputs).toMatchObject({ bundle: zeroExFixture.bundle });
    expect(lever.action.inputs.marketParams.loanToken).toBe(
      getAddress(input.marketParams.loanToken),
    );
    expect(stored).not.toMatch(/leverageData|quote|reallocationData|borrowShares/);
    expect(getPendingSignatureRequests(restored)).toEqual([]);
    const built = buildTransactions(restored);
    expect(built).toEqual(buildTransactions(prepared));
    expect(built.map(({ data }) => data.endsWith('a1b2'))).toEqual([false, false, false, true]);
    expect(() =>
      parseTransactionPlan(stored.replace('"allocations":[]', '"allocations":{}')),
    ).toThrow(sdk.InvalidTransactionPlanError);
    const marketParams = JSON.stringify(input.marketParams, (_, value: unknown) =>
      typeof value === 'bigint' ? { $bigint: value.toString() } : value,
    );
    const allocation = {
      vault: IN_KIND_VAULT,
      adapter: IN_KIND_VAULT,
      fromIdle: false,
      sourceAdapter: IN_KIND_VAULT,
      marketParams: JSON.parse(marketParams),
      sourceMarketParams: JSON.parse(marketParams),
      assets: { $bigint: '1' },
      penalty: { $bigint: (1n << 64n).toString() },
    };
    expect(() =>
      parseTransactionPlan(
        stored.replace('"allocations":[]', `"allocations":[${JSON.stringify(allocation)}]`),
      ),
    ).toThrow(expect.objectContaining({ path: '$.steps[3].action.inputs.allocations[0].penalty' }));
    const withAllocation = parseTransactionPlan(
      stored.replace(
        '"allocations":[]',
        `"allocations":[${JSON.stringify({ ...allocation, penalty: { $bigint: '0' } })}]`,
      ),
    );
    const allocatedLever = withAllocation.steps[3];
    assert(allocatedLever?.action.type === 'blueLever');
    const nestedInputs = allocatedLever.action.inputs;
    assert(nestedInputs.swapFee !== undefined);
    const [leg] = nestedInputs.allocations;
    assert(leg !== undefined);
    const nestedObjects = [
      withAllocation,
      ...withAllocation.steps.map(({ action }) => action.inputs),
      nestedInputs.marketParams,
      nestedInputs.block,
      nestedInputs.oracleDeviation,
      nestedInputs.swapFee,
      nestedInputs.allocations,
      leg,
      leg.marketParams,
      leg.sourceMarketParams,
    ];
    expect(nestedObjects.map(Object.isFrozen)).toEqual(nestedObjects.map(() => false));
    const transactions = buildTransactions(withAllocation);
    expect(transactions[3]?.action.args).toMatchObject({ reallocations: 1 });
    expect(nestedObjects.map(Object.isFrozen)).toEqual(nestedObjects.map(() => false));
  });

  test('rejects a restored Lever after the registry changes, even without an authorization step', async () => {
    registerZeroExFixtureBundle();
    const handle = createMockClient(base);
    const input = makeLeverPlanInput();
    mockRead(handle, {
      address: getChainAddress(base.id, 'blue'),
      abi: blueAbi,
      functionName: 'isAuthorized',
      result: true,
    });
    for (const address of [input.marketParams.collateralToken, input.marketParams.loanToken]) {
      mockRead(handle, {
        address,
        abi: erc20Abi,
        functionName: 'allowance',
        result: 2n ** 256n - 1n,
      });
    }
    const prepared = await sdk.prepareBlueLever(handle.client, input);
    expect(prepared.steps.map(({ action }) => action.type)).toEqual(['blueLever']);
    const stored = serializeTransactionPlan(prepared);
    expect(buildTransactions(parseTransactionPlan(stored))).toHaveLength(1);
    try {
      shipZeroExLeverageBundle(base.id, IN_KIND_VAULT);
      expect(() => buildTransactions(parseTransactionPlan(stored))).toThrow(
        sdk.ZeroExQuoteTakerMismatchError,
      );
    } finally {
      shipZeroExLeverageBundle(base.id, zeroExFixture.bundle);
    }
  });

  test('restores a data-only Close and keeps origin bytes off the authorization', async () => {
    registerZeroExFixtureBundle();
    const handle = createMockClient(base);
    const input = makeClosePlanInput();
    const taker = `0x${input.quote.taker.slice(2).toUpperCase()}` as Address;
    expect(isAddress(taker)).toBe(false);
    mockRead(handle, {
      address: getChainAddress(base.id, 'blue'),
      abi: blueAbi,
      functionName: 'isAuthorized',
      result: false,
    });
    const prepared = await sdk.prepareBlueClose(handle.client, {
      ...input,
      quote: {
        ...makeDeleverExactOutputQuote({
          buyAmount: input.quote.buyAmount,
          maxSellAmount: input.quote.maxSellAmount,
          swapFee,
        }),
        taker,
      },
      swapFeePct: swapFee.pct,
      swapFeeRecipient: swapFee.recipient,
      marketParams: marketWithBadChecksum(input.marketParams),
      expiresAt: Number(input.now + 60n),
      calldataOrigin: '0xa1b2',
    });
    const stored = serializeTransactionPlan(prepared);
    const restored = parseTransactionPlan(stored);
    expect(restored).toEqual(prepared);
    expect(restored.steps.map(({ action }) => action.type)).toEqual([
      'zeroExLeverageAuthorization',
      'blueClose',
    ]);
    const [, close] = restored.steps;
    assert(close?.action.type === 'blueClose');
    expect(close.action.inputs.bundle).toBe(zeroExFixture.bundle);
    expect(restored.steps[0]?.action.inputs).toMatchObject({ bundle: zeroExFixture.bundle });
    expect(close.action.inputs.marketParams.loanToken).toBe(
      getAddress(input.marketParams.loanToken),
    );
    expect(Object.isFrozen(prepared.steps[1]?.action.inputs)).toBe(true);
    expect(stored).not.toMatch(/leverageData|quote|borrowShares/);
    expect(getPendingSignatureRequests(restored)).toEqual([]);
    const nestedInputs = close.action.inputs;
    expect(nestedInputs.swapFee).toBeDefined();
    const nestedObjects = [
      restored,
      restored.steps[0]?.action.inputs,
      nestedInputs,
      nestedInputs.marketParams,
      nestedInputs.block,
      nestedInputs.oracleDeviation,
      nestedInputs.swapFee,
    ];
    expect(nestedObjects.map(Object.isFrozen)).toEqual(nestedObjects.map(() => false));
    const built = buildTransactions(restored);
    expect(nestedObjects.map(Object.isFrozen)).toEqual(nestedObjects.map(() => false));
    expect(built).toEqual(buildTransactions(prepared));
    expect(built.map(({ data }) => data.endsWith('a1b2'))).toEqual([false, true]);
    expect(() => parseTransactionPlan(stored.replace('keepCollateral', 'invalid'))).toThrow(
      sdk.InvalidTransactionPlanError,
    );
  });

  test('rejects a restored Close after the registry changes, even without an authorization step', async () => {
    registerZeroExFixtureBundle();
    const handle = createMockClient(base);
    mockRead(handle, {
      address: getChainAddress(base.id, 'blue'),
      abi: blueAbi,
      functionName: 'isAuthorized',
      result: true,
    });
    const prepared = await sdk.prepareBlueClose(handle.client, makeClosePlanInput());
    expect(prepared.steps.map(({ action }) => action.type)).toEqual(['blueClose']);
    const stored = serializeTransactionPlan(prepared);
    expect(buildTransactions(parseTransactionPlan(stored))).toHaveLength(1);
    try {
      shipZeroExLeverageBundle(base.id, IN_KIND_VAULT);
      expect(() => buildTransactions(parseTransactionPlan(stored))).toThrow(
        sdk.ZeroExQuoteTakerMismatchError,
      );
    } finally {
      shipZeroExLeverageBundle(base.id, zeroExFixture.bundle);
    }
  });

  test.each([makeDeleverQuote({ swapFee }), makeDeleverExactOutputQuote({ swapFee })])(
    'restores and builds a $mode delever without class instances',
    async (quote) => {
      registerZeroExFixtureBundle();
      const handle = createMockClient(base);
      mockRead(handle, {
        address: getChainAddress(base.id, 'blue'),
        abi: blueAbi,
        functionName: 'isAuthorized',
        result: false,
      });
      const leverageData = makeDeleverData({ collateral: BTC / 10n, debt: 8_000n * USDC });
      const taker = `0x${quote.taker.slice(2).toUpperCase()}` as Address;
      expect(isAddress(taker)).toBe(false);
      const prepared = await sdk.prepareBlueDelever(handle.client, {
        chainId: base.id,
        account: zeroExFixture.user,
        marketParams: marketWithBadChecksum(deleverMarketParams),
        leverageData,
        quote: { ...quote, taker },
        swapFeePct: swapFee.pct,
        swapFeeRecipient: swapFee.recipient,
        slippage: DELEVER_SLIPPAGE,
        now: leverageData.block.timestamp,
        calldataOrigin: '0xa1b2',
      });
      const stored = serializeTransactionPlan(prepared);
      const restored = parseTransactionPlan(stored);
      expect(restored).toEqual(prepared);
      expect(restored.steps.map(({ action }) => action.type)).toEqual([
        'zeroExLeverageAuthorization',
        'blueDelever',
      ]);
      const [, delever] = restored.steps;
      assert(delever?.action.type === 'blueDelever');
      expect(delever.action.inputs.bundle).toBe(zeroExFixture.bundle);
      expect(delever.action.inputs.marketParams.loanToken).toBe(
        getAddress(deleverMarketParams.loanToken),
      );
      const [authorization] = restored.steps;
      expect(authorization?.action.inputs).toMatchObject({ bundle: zeroExFixture.bundle });
      expect(Object.isFrozen(prepared.steps[1]?.action.inputs)).toBe(true);
      expect(stored).not.toMatch(/leverageData|quote|borrowShares/);
      expect(getPendingSignatureRequests(restored)).toEqual([]);
      const nestedInputs = delever.action.inputs;
      expect(nestedInputs.swapFee).toBeDefined();
      const nestedObjects = [
        restored,
        authorization?.action.inputs,
        nestedInputs,
        nestedInputs.marketParams,
        nestedInputs.block,
        nestedInputs.oracleDeviation,
        nestedInputs.swapFee,
      ];
      expect(nestedObjects.map(Object.isFrozen)).toEqual(nestedObjects.map(() => false));
      const built = buildTransactions(restored);
      expect(nestedObjects.map(Object.isFrozen)).toEqual(nestedObjects.map(() => false));
      expect(built).toEqual(buildTransactions(prepared));
      expect(built.map(({ data }) => data.endsWith('a1b2'))).toEqual([false, true]);
      const legacyStored = serializeTransactionPlan({
        ...prepared,
        steps: [
          ...prepared.steps,
          {
            id: 'zeroExLeverageRevocation',
            label: 'Revoke ZeroEx leverage bundle access on Morpho Blue',
            action: {
              type: 'zeroExLeverageRevocation',
              inputs: {
                chainId: base.id,
                account: zeroExFixture.user,
                bundle: zeroExFixture.bundle,
              },
            },
          },
        ],
      });
      expect(parseTransactionPlan(legacyStored).steps[2]?.action).toMatchObject({
        type: 'zeroExLeverageRevocation',
        inputs: { bundle: zeroExFixture.bundle },
      });
      expect(() =>
        parseTransactionPlan(
          legacyStored.replace(/("zeroExLeverageRevocation".*?"bundle":)"[^"]+"/, '$1"0x01"'),
        ),
      ).toThrow(expect.objectContaining({ path: '$.steps[2].action.inputs.bundle' }));
      expect(() => parseTransactionPlan(stored.replace(quote.mode, 'invalid'))).toThrow(
        sdk.InvalidTransactionPlanError,
      );
      expect(() => parseTransactionPlan(stored.replace('"bundle":', '"otherBundle":'))).toThrow(
        expect.objectContaining({ path: '$.steps[0].action.inputs.bundle' }),
      );
      const replacement = IN_KIND_VAULT;
      try {
        shipZeroExLeverageBundle(base.id, replacement);
        const changedRegistryPlan = parseTransactionPlan(stored);
        const [authorizationStep] = changedRegistryPlan.steps;
        assert(authorizationStep?.action.type === 'zeroExLeverageAuthorization');
        expect(() => buildTransaction(changedRegistryPlan, authorizationStep)).toThrow(
          new sdk.ZeroExQuoteTakerMismatchError({
            expected: replacement,
            actual: zeroExFixture.bundle,
          }),
        );
        const legacyPlan = parseTransactionPlan(legacyStored);
        const revocationStep = legacyPlan.steps[2];
        assert(revocationStep?.action.type === 'zeroExLeverageRevocation');
        const rebuiltRevoke = buildTransaction(legacyPlan, revocationStep);
        expect(rebuiltRevoke.to).toBe(getChainAddress(base.id, 'blue'));
        expect(decodeFunctionData({ abi: blueAbi, data: rebuiltRevoke.data })).toEqual({
          functionName: 'setAuthorization',
          args: [zeroExFixture.bundle, false],
        });
      } finally {
        shipZeroExLeverageBundle(base.id, zeroExFixture.bundle);
      }
    },
  );

  test('rejects a restored delever after the registry changes, even without an authorization step', async () => {
    registerZeroExFixtureBundle();
    const handle = createMockClient(base);
    mockRead(handle, {
      address: getChainAddress(base.id, 'blue'),
      abi: blueAbi,
      functionName: 'isAuthorized',
      result: true,
    });
    const leverageData = makeDeleverData({ collateral: BTC / 10n, debt: 8_000n * USDC });
    const prepared = await sdk.prepareBlueDelever(handle.client, {
      chainId: base.id,
      account: zeroExFixture.user,
      marketParams: deleverMarketParams,
      leverageData,
      quote: makeDeleverQuote(),
      slippage: DELEVER_SLIPPAGE,
      now: leverageData.block.timestamp,
    });
    expect(prepared.steps.map(({ action }) => action.type)).toEqual(['blueDelever']);
    const stored = serializeTransactionPlan(prepared);
    expect(buildTransactions(parseTransactionPlan(stored))).toHaveLength(1);
    try {
      shipZeroExLeverageBundle(base.id, IN_KIND_VAULT);
      expect(() => buildTransactions(parseTransactionPlan(stored))).toThrow(
        sdk.ZeroExQuoteTakerMismatchError,
      );
    } finally {
      shipZeroExLeverageBundle(base.id, zeroExFixture.bundle);
    }
  });

  test('package-root exports preserve TransactionPlan error identities', () => {
    expect(sdk).toMatchObject({
      ZeroAccountError: transactionPlan.ZeroAccountError,
      UnsupportedTransactionPlanVersionError:
        transactionPlan.UnsupportedTransactionPlanVersionError,
      UnsupportedTransactionPlanActionError: transactionPlan.UnsupportedTransactionPlanActionError,
      InvalidTransactionPlanError: transactionPlan.InvalidTransactionPlanError,
      IncompleteTransactionPlanError: transactionPlan.IncompleteTransactionPlanError,
      TransactionPlanSignatureMismatchError: transactionPlan.TransactionPlanSignatureMismatchError,
      InvalidCalldataOriginError: transactionPlan.InvalidCalldataOriginError,
      NonIntegerInputError: transactionPlan.NonIntegerInputError,
    });
  });

  test('all interpreters accept a stored force-redeem action without requests', async () => {
    const forceRedeem = parseTransactionPlan(
      serializeTransactionPlan({
        ...plan,
        steps: [
          {
            id: 'forceRedeem',
            label: 'Force redeem',
            action: {
              type: 'vaultV2ForceRedeem',
              inputs: {
                chainId: inputs.chainId,
                account: inputs.account,
                vault: inputs.vault,
                redeem: { shares: 100n },
                deallocations: [{ adapter: IN_KIND_ASSET, assets: 100n }],
              },
            },
          },
        ],
      }),
    );
    expect(getPendingSignatureRequests(forceRedeem)).toEqual([]);
    expect(applySignatures(forceRedeem, [])).toEqual(forceRedeem);
    const transaction = buildTransaction(forceRedeem, forceRedeem.steps[0]!);
    expect(transaction.action.type).toBe('vaultV2ForceRedeem');
    expect(buildTransactions(forceRedeem)).toEqual([transaction]);
  });

  test.each([
    [1, false],
    [1, true],
    [3, false],
    [3, true],
  ] as const)('all interpreters reject saved version %s, empty: %s', (version, empty) => {
    const unsupported = {
      ...plan,
      version,
      steps: empty ? [] : [step],
    } as unknown as TransactionPlan;
    const error = new UnsupportedTransactionPlanVersionError(version);
    expect(() => parseTransactionPlan(serializeTransactionPlan(unsupported))).toThrow(error);
    expect(error).toMatchObject({
      name: 'UnsupportedTransactionPlanVersionError',
      version,
    });
    expect(() => getPendingSignatureRequests(unsupported)).toThrow(error);
    expect(() => buildTransaction(unsupported, step)).toThrow(error);
    expect(() => buildTransactions(unsupported)).toThrow(error);
    for (const signatures of [[], [{ id: 'unknown', signature: '0x' as const }]]) {
      expect(() => applySignatures(unsupported, signatures)).toThrow(error);
    }
  });

  test('rejects the version before reading steps, requests or updates', () => {
    const unsupported = { version: 3 } as unknown as TransactionPlan;
    const unreadable = {
      get() {
        throw new Error('Stored fields must not be read');
      },
    };
    Object.defineProperties(unsupported, {
      steps: unreadable,
      signatureRequests: unreadable,
    });
    const signatures = Object.defineProperty([], 'map', unreadable);
    const error = new UnsupportedTransactionPlanVersionError(3);
    expect(() => getPendingSignatureRequests(unsupported)).toThrow(error);
    expect(() => applySignatures(unsupported, signatures)).toThrow(error);
    expect(() => buildTransaction(unsupported, step)).toThrow(error);
    expect(() => buildTransactions(unsupported)).toThrow(error);
  });

  test.each(['futureAction', 'toString', 'constructor', '__proto__', 'hasOwnProperty'])(
    'all interpreters reject unsupported action %s before requests or updates',
    (actionType) => {
      const unsupported = {
        ...plan,
        steps: [{ ...step, action: { ...step.action, type: actionType } }],
      } as unknown as TransactionPlan;
      const selected = unsupported.steps[0]!;
      const known: Step = {
        ...step,
        id: 'known',
        action: {
          ...step.action,
          signatureRequestIds: { tokenPermit: 'required' },
        },
      };
      const mixed = { ...unsupported, steps: [known, selected] };
      const unreadable = {
        get() {
          throw new Error('Requests and updates must not be read');
        },
      };
      Object.defineProperty(mixed, 'signatureRequests', unreadable);
      const unreadableUpdates = Object.defineProperty([], 'map', unreadable);
      Object.defineProperty(selected.action, 'signatureRequestIds', {
        get() {
          throw new Error('Unknown actions must not be interpreted');
        },
      });
      const error = new UnsupportedTransactionPlanActionError(actionType);
      expect(error).toMatchObject({
        name: 'UnsupportedTransactionPlanActionError',
        actionType,
      });
      expect(() => buildTransaction(mixed, selected)).toThrow(error);
      expect(() => buildTransaction(mixed, known)).toThrow(error);
      expect(() => buildTransactions(mixed)).toThrow(error);
      expect(() => getPendingSignatureRequests(mixed)).toThrow(error);
      for (const signatures of [[], unreadableUpdates]) {
        expect(() => applySignatures(mixed, signatures)).toThrow(error);
      }
      expect(() => buildTransaction({ ...plan, steps: [] }, selected)).toThrow(error);
    },
  );
});

describe('stored plan action-layer validation', () => {
  test('both builders reject an unregistered approval spender', () => {
    const approval = {
      id: 'approval',
      label: 'Approve',
      action: {
        type: 'erc20Approval',
        inputs: {
          chainId: 1,
          account: IN_KIND_USER,
          token: IN_KIND_ASSET,
          spender: IN_KIND_USER,
          assets: 100n,
        },
      },
    } as const satisfies Step;
    expect(() => buildTransaction(plan, approval)).toThrow(UnsupportedErc20ApprovalSpenderError);
    expect(() => buildTransactions({ ...plan, steps: [approval] })).toThrow(
      UnsupportedErc20ApprovalSpenderError,
    );
  });

  test.each([0n, -1n])('both builders reject deposit maxSharePrice %s', (maxSharePrice) => {
    const invalid = {
      ...step,
      action: { ...step.action, inputs: { ...inputs, maxSharePrice } },
    };
    const error = new NonPositiveInputError('maxSharePrice', maxSharePrice);
    expect(() => buildTransaction(plan, invalid)).toThrow(error);
    expect(() => buildTransactions({ ...plan, steps: [invalid] })).toThrow(error);
  });

  test.each([
    {
      patch: { deadline: 0n },
      error: NonPositiveInputError,
      label: 'zero deadline',
    },
    {
      patch: { deadline: -1n },
      error: NonPositiveInputError,
      label: 'negative deadline',
    },
    {
      patch: { referralFeePct: 10n ** 18n },
      error: ReferralFeePctExceededError,
      label: 'fee equal to WAD',
    },
    {
      patch: { referralFeePct: 10n ** 18n + 1n },
      error: ReferralFeePctExceededError,
      label: 'fee above WAD',
    },
    {
      patch: { referralFeePct: 1n },
      error: ReferralFeeRecipientMissingError,
      label: 'fee with zero recipient',
    },
    {
      patch: { referralFeePct: 1n, referralFeeRecipient: undefined },
      error: ReferralFeeRecipientMissingError,
      label: 'fee without recipient',
    },
  ])('both builders reject $label for deposits and withdrawals', ({ patch, error }) => {
    // Stored inputs may omit fields required by the prepared-plan type.
    const invalidInputs = { ...inputs, ...patch } as typeof inputs;
    const deposit = {
      ...step,
      action: { ...step.action, inputs: invalidInputs },
    };
    const withdrawal = {
      ...step,
      action: {
        type: 'vaultV2Withdraw',
        inputs: { ...invalidInputs, requiredShareAllowance: 120n },
        signatureRequestIds: {},
      },
    } as const satisfies Step;
    for (const invalid of [deposit, withdrawal]) {
      expect(() => buildTransaction(plan, invalid)).toThrow(error);
      expect(() => buildTransactions({ ...plan, steps: [invalid] })).toThrow(error);
    }
  });
});
