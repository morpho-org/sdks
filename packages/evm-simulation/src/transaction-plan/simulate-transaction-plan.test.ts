import { Market, MarketParams as BlueMarketParams } from '@morpho-org/blue-sdk';
import { buildTransactions, quoteBlueParkingShares } from '@morpho-org/morpho-sdk';
import { blueAbi } from '@morpho-org/morpho-sdk/abis';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient } from '@morpho-org/test/mock';
import {
  type Address,
  createClient,
  custom,
  encodeFunctionResult,
  numberToHex,
  erc20Abi,
  type Hex,
  multicall3Abi,
  decodeFunctionData,
} from 'viem';
import { base, mainnet } from 'viem/chains';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { SimulateParams } from '../params.js';
import type { SimulationReport, VerifiedSimulationResult } from '../result.js';
import type { simulate } from '../simulate/simulate.js';
import type { SimulationWarning } from '../warnings.js';
import type { assertPlanMatchesIntent } from './plan-match.js';

import {
  InvalidSimulationResponseError,
  RpcTransportError,
  SimulationValidationError,
  TransactionPlanSimulationError,
  UnexpectedSimulationError,
} from '../errors.js';
import { MULTICALL3_ADDRESS } from '../simulate/assertions.js';
import { toFailureReport } from '../simulate/failure-report.js';
import { parseRequest } from '../simulate/request/parse-request.js';
import {
  DEPOSIT_WITH_PERMIT,
  MORPHO_AUTHORIZATION_REQUEST,
  PERMIT_REQUEST,
  PLAN_ACCOUNT,
  PLAN_EXPIRES_AT,
  PLAN_STEPS,
  planOf,
  signRequest,
} from '../test-helpers/transaction-plan.js';
import { type TransactionPlanIntent, toTransactionPlanIntentLimits } from './intent-limits.js';
import { simulateTransactionPlan } from './simulate-transaction-plan.js';

const mockSimulate = vi.fn<typeof simulate>();

const ccipReadOff = vi.hoisted(() => ({ clients: [] as unknown[] }));

vi.mock('../simulate/simulate.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../simulate/simulate.js')>();
  return {
    simulate: (...args: Parameters<typeof simulate>): ReturnType<typeof simulate> =>
      mockSimulate(...args),
    withCcipReadDisabled: (client: Parameters<typeof actual.withCcipReadDisabled>[0]) => {
      const copy = actual.withCcipReadDisabled(client);
      ccipReadOff.clients.push(copy);
      return copy;
    },
  };
});

const mockMatch = vi.fn<typeof assertPlanMatchesIntent>();

vi.mock('./plan-match.js', () => ({
  assertPlanMatchesIntent: (...args: Parameters<typeof assertPlanMatchesIntent>): void =>
    mockMatch(...args),
  assertPublicationPayload: async (): Promise<void> => {},
}));

const RESOLUTION = vi.hoisted(() => ({ value: undefined as unknown }));

vi.mock('@morpho-org/morpho-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@morpho-org/morpho-sdk')>()),
  planTransactionPlanIntent: () => RESOLUTION.value,
}));

const WARNING = {
  code: 'UNEXPECTED_TOKEN_TRANSFER',
  severity: 'warn',
} as unknown as SimulationWarning;
const ALLOWANCE = (value: bigint): Hex =>
  encodeFunctionResult({ abi: erc20Abi, functionName: 'allowance', result: value });

/** A passing `simulate` that answers every read assertion with `answer` and reports `blockTimestamp`. */
const passing =
  (answer: (phase: 'before' | 'after') => Hex, blockTimestamp = BigInt(PLAN_EXPIRES_AT)) =>
  async (_client: unknown, request: SimulateParams): Promise<SimulationReport> => {
    for (const { assertBefore = [], assertAfter = [] } of request.transactions) {
      for (const { check } of assertBefore) check(answer('before'));
      for (const { check } of assertAfter) check(answer('after'));
    }
    return {
      ok: true,
      warnings: [WARNING],
      verification: { retention: 'checked' },
      result: {
        simulationTxs: [],
        calls: request.transactions.map(() => ({
          logs: [],
          status: true,
          returnData: '0x',
          gasUsed: 21_000n,
        })),
        transfers: [],
        assetChanges: [],
        verification: { blockTimestamp, blockNumber: 1n },
      } as unknown as VerifiedSimulationResult,
    };
  };

const approvalPlan = planOf([PLAN_STEPS.erc20Approval, PLAN_STEPS.vaultV2Deposit]);
const DEPOSIT = PLAN_STEPS.vaultV2Deposit.action.inputs;
/** The intent of approvalPlan's deposit, for 7 assets where the plan deposits 100. */
const DEPOSIT_INTENT = {
  type: 'vaultV2Deposit',
  params: {
    chainId: DEPOSIT.chainId,
    account: DEPOSIT.account,
    vault: { address: DEPOSIT.vault },
    assets: 7n,
    now: 1n,
  },
} as unknown as Extract<TransactionPlanIntent, { readonly type: 'vaultV2Deposit' }>;
/** The terms planTransactionPlanIntent is mocked to rebuild: approvalPlan's deposit. */
RESOLUTION.value = {
  chainId: DEPOSIT.chainId,
  account: DEPOSIT.account,
  expiresAt: PLAN_EXPIRES_AT,
  action: { type: 'vaultV2Deposit', inputs: DEPOSIT },
  tokenPull: {
    token: DEPOSIT.asset,
    spender: PLAN_STEPS.erc20Approval.action.inputs.spender,
    amount: DEPOSIT.assets,
  },
};
const DERIVED_LIMITS = {
  operations: [
    { type: 'vaultV2Deposit', vault: DEPOSIT.vault, inputs: { assets: 7n }, referralFee: 0n },
  ],
};
const client = createMockClient(mainnet).client;

beforeEach(() => {
  mockSimulate.mockReset();
  mockMatch.mockReset();
});

describe.sequential('simulateTransactionPlan', () => {
  test('default: simulates every step in order from the plan account and decodes the outcome', async () => {
    mockSimulate.mockImplementation(passing((phase) => ALLOWANCE(phase === 'before' ? 0n : 5n)));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    if (!report.ok) throw report.failures[0];
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    const built = buildTransactions(approvalPlan);
    expect(request.limits).toEqual(DERIVED_LIMITS);
    expect(request.stateOverrides).toBeUndefined();
    expect(
      request.transactions.map(({ from, to, data, value }) => ({ from, to, data, value })),
    ).toEqual(built.map(({ to, data, value }) => ({ from: PLAN_ACCOUNT, to, data, value })));
    expect(request.transactions[0]?.assertBefore).toHaveLength(1);
    expect(request.transactions[0]?.assertAfter).toBeUndefined();
    expect(request.transactions[1]?.assertBefore).toBeUndefined();
    expect(request.transactions[1]?.assertAfter).toHaveLength(1);
    expect(report.warnings).toEqual([WARNING]);
    expect(report.outcome.grants).toEqual([
      expect.objectContaining({ type: 'erc20Allowance', before: 0n, after: 5n }),
    ]);
    expect(report.outcome.calls.map(({ stepId, gasUsed }) => [stepId, gasUsed])).toEqual(
      approvalPlan.steps.map(({ id }) => [id, 21_000n]),
    );
    expect(Object.isFrozen(report)).toBe(true);
  });

  test('behavior: one step carries both read phases', async () => {
    const plan = planOf([PLAN_STEPS.erc20Approval]);
    mockSimulate.mockImplementation(passing(() => ALLOWANCE(0n)));
    await simulateTransactionPlan(client, { plan, intent: DEPOSIT_INTENT });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(request.transactions[0]?.assertBefore).toHaveLength(1);
    expect(request.transactions[0]?.assertAfter).toHaveLength(1);
  });

  test('behavior: forwards block or blockNumber', async () => {
    mockSimulate.mockImplementation(passing(() => ALLOWANCE(0n)));
    await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      blockNumber: 9n,
    });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(request.blockNumber).toBe(9n);
    expect(request.block).toBeUndefined();
  });

  test('behavior: a signed plan simulates', async () => {
    const plan = planOf([DEPOSIT_WITH_PERMIT], {
      signatureRequests: [await signRequest(PERMIT_REQUEST)],
    });
    mockSimulate.mockImplementation(passing(() => ALLOWANCE(0n)));
    const report = await simulateTransactionPlan(client, { plan, intent: DEPOSIT_INTENT });
    expect(report.ok).toBe(true);
  });

  test('behavior: a signed plan runs in final mode with its requests as authorizations', async () => {
    const signed = await signRequest(PERMIT_REQUEST);
    const plan = planOf([DEPOSIT_WITH_PERMIT], { signatureRequests: [signed] });
    mockSimulate.mockImplementation(passing(() => ALLOWANCE(0n)));
    await simulateTransactionPlan(client, { plan, intent: DEPOSIT_INTENT });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(request.mode).toBe('final');
    expect(request.authorizations).toEqual([
      { type: 'erc2612Permit', typedData: PERMIT_REQUEST.typedData },
    ]);
    expect(request.transactions[0]?.data).toBe(buildTransactions(plan)[0]?.data);
  });

  test('behavior: a plan without signature requests passes no authorizations', async () => {
    mockSimulate.mockImplementation(passing(() => ALLOWANCE(0n)));
    await simulateTransactionPlan(client, { plan: approvalPlan, intent: DEPOSIT_INTENT });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(request.mode).toBe('final');
    expect(request.authorizations).toBeUndefined();
  });

  test('behavior: preview runs the unsigned steps in preview mode with every request as an authorization', async () => {
    const withdrawal = PLAN_STEPS.blueWithdrawCollateral;
    const authorizedWithdrawal = {
      ...withdrawal,
      action: {
        ...withdrawal.action,
        inputs: { ...withdrawal.action.inputs, authorizationNonce: 0n },
        signatureRequestIds: { morphoAuthorization: MORPHO_AUTHORIZATION_REQUEST.id },
      },
    };
    const plan = planOf([DEPOSIT_WITH_PERMIT, authorizedWithdrawal], {
      signatureRequests: [PERMIT_REQUEST, MORPHO_AUTHORIZATION_REQUEST],
    });
    const unsignedStep = {
      ...DEPOSIT_WITH_PERMIT,
      action: { ...DEPOSIT_WITH_PERMIT.action, signatureRequestIds: {} },
    } as typeof DEPOSIT_WITH_PERMIT;
    mockSimulate.mockImplementation(passing(() => ALLOWANCE(0n)));
    const report = await simulateTransactionPlan(client, {
      plan,
      intent: DEPOSIT_INTENT,
      preview: true,
    });
    expect(report.ok).toBe(true);
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(request.mode).toBe('preview');
    expect(request.authorizations).toEqual([
      { type: 'erc2612Permit', typedData: PERMIT_REQUEST.typedData },
      { type: 'blueAuthorizationSignature', typedData: MORPHO_AUTHORIZATION_REQUEST.typedData },
    ]);
    expect(request.transactions[0]?.data).toBe(buildTransactions(planOf([unsignedStep]))[0]?.data);
    expect(request.transactions[1]?.data).toBe(buildTransactions(planOf([withdrawal]))[0]?.data);
    expect(() => parseRequest(request, mainnet.id)).not.toThrow();
  });

  test.each([['yes'], [Object.create(null)]])(
    'error: SimulationValidationError for a non-boolean preview %#, before any RPC request',
    async (preview) => {
      const report = await simulateTransactionPlan(client, {
        plan: approvalPlan,
        intent: DEPOSIT_INTENT,
        preview: preview as never,
      });
      expect(report.ok ? undefined : report.failures[0]).toBeInstanceOf(SimulationValidationError);
      expect(mockSimulate).not.toHaveBeenCalled();
    },
  );

  test('error: invalidPlan in preview for a step referencing a request the plan does not hold', async () => {
    const plan = planOf([DEPOSIT_WITH_PERMIT]);
    const report = await simulateTransactionPlan(client, {
      plan,
      intent: DEPOSIT_INTENT,
      preview: true,
    });
    expect(report.ok ? undefined : report.failures[0]).toMatchObject({ reason: 'invalidPlan' });
    expect(mockSimulate).not.toHaveBeenCalled();
  });

  test('behavior: a simulate failure is returned with its warnings and no outcome', async () => {
    const failed = toFailureReport([new RpcTransportError('down')], { warnings: [WARNING] });
    mockSimulate.mockResolvedValue(failed);
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    expect(report).toEqual({ ok: false, failures: failed.failures, warnings: [WARNING] });
  });

  test('error: TransactionPlanSimulationError "expired" keeps the outcome', async () => {
    mockSimulate.mockImplementation(passing(() => ALLOWANCE(0n), BigInt(PLAN_EXPIRES_AT) + 1n));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toBeInstanceOf(TransactionPlanSimulationError);
    expect(report.failures[0]).toMatchObject({ reason: 'expired' });
    expect(report.outcome?.grants).toHaveLength(1);
  });

  test('error: InvalidSimulationResponseError when the run has no complete transfer evidence', async () => {
    mockSimulate.mockImplementation(async (simulationClient, request) => {
      const { verification: _verification, ...report } = (await passing(() => ALLOWANCE(0n))(
        simulationClient,
        request,
      )) as Extract<SimulationReport, { readonly ok: true }>;
      return report;
    });
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures).toEqual([expect.any(InvalidSimulationResponseError)]);
    expect(report.failures[0]?.message).toMatch(/logs were missing/);
    expect(report.outcome).toBeUndefined();
  });

  test('error: UnexpectedSimulationError when a plan read was never observed', async () => {
    mockSimulate.mockImplementation(async (simulationClient, request) =>
      passing(() => ALLOWANCE(0n))(simulationClient, {
        ...request,
        transactions: request.transactions.map(
          ({ assertBefore: _b, assertAfter: _a, ...tx }) => tx,
        ),
      }),
    );
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures).toEqual([expect.any(UnexpectedSimulationError)]);
  });

  test('error: InvalidSimulationResponseError when a read does not decode', async () => {
    mockSimulate.mockImplementation(passing(() => '0x'));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toBeInstanceOf(InvalidSimulationResponseError);
    expect(report.warnings).toEqual([WARNING]);
  });

  test.each([
    ['"none"', 'none'],
    ['simulate limits', { operations: [], effects: [] }],
    ['an unknown key', { approvals: [] }],
    ['a contradictory bound', { tokenDeltas: [{ token: DEPOSIT.asset, min: 2n, max: 1n }] }],
    // oxlint-disable-next-line no-sparse-arrays -- a plain-JS caller can pass holes.
    ['a sparse tokenDeltas array', { tokenDeltas: [, { token: DEPOSIT.asset, min: 0n }] }],
    ['a tokenDeltas array of holes', { tokenDeltas: new Array(1) }],
    ['a Blue position on a vault intent', { bluePosition: { collateral: { min: 0n } } }],
    ['a non-bigint bound', { tokenDeltas: [{ token: DEPOSIT.asset, min: 1 }] }],
  ])(
    'error: SimulationValidationError before any RPC request for %s as limits',
    async (_, limits) => {
      const report = await simulateTransactionPlan(client, {
        plan: approvalPlan,
        intent: DEPOSIT_INTENT,
        limits: limits as never,
      });
      expect(report.ok ? undefined : report.failures[0]).toBeInstanceOf(SimulationValidationError);
      expect(mockSimulate).not.toHaveBeenCalled();
    },
  );

  test('behavior: additive limits leave the derived limits passed to simulate unchanged', async () => {
    mockSimulate.mockImplementation(passing((phase) => ALLOWANCE(phase === 'before' ? 0n : 5n)));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      limits: { tokenDeltas: [{ token: DEPOSIT.asset, max: 0n }] },
    });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(request.limits).toEqual(DERIVED_LIMITS);
    expect(report.ok).toBe(true);
  });

  test('error: "constraintViolated" keeps the outcome when the run breaks an additive limit', async () => {
    mockSimulate.mockImplementation(passing((phase) => ALLOWANCE(phase === 'before' ? 0n : 5n)));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      limits: { tokenDeltas: [{ token: DEPOSIT.asset, min: 1n }] },
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toMatchObject({
      reason: 'constraintViolated',
      field: 'tokenDeltas[0].min',
    });
    expect(report.outcome).toBeDefined();
  });

  test('error: "intentMismatch" from the plan check fails before any RPC request', async () => {
    mockMatch.mockImplementation(() => {
      throw new TransactionPlanSimulationError({
        reason: 'intentMismatch',
        message: 'mismatch',
        field: 'inputs.maxSharePrice',
        stepIndex: 1,
      });
    });
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    expect(report.ok ? undefined : report.failures[0]).toMatchObject({
      reason: 'intentMismatch',
      field: 'inputs.maxSharePrice',
      stepIndex: 1,
    });
    expect(mockSimulate).not.toHaveBeenCalled();
  });

  test('behavior: the plan is checked against the terms rebuilt from the intent', async () => {
    mockSimulate.mockImplementation(passing((phase) => ALLOWANCE(phase === 'before' ? 0n : 5n)));
    await simulateTransactionPlan(client, { plan: approvalPlan, intent: DEPOSIT_INTENT });
    expect(mockMatch).toHaveBeenCalledWith(approvalPlan, RESOLUTION.value);
  });

  test('default: without limits, simulate gets the limits derived from the intent', async () => {
    mockSimulate.mockImplementation(passing((phase) => ALLOWANCE(phase === 'before' ? 0n : 5n)));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(request.limits).toEqual({
      operations: toTransactionPlanIntentLimits(DEPOSIT_INTENT).operations,
    });
    expect(request.limits).toEqual(DERIVED_LIMITS);
    expect(report.ok).toBe(true);
  });

  test('behavior: the derived limits read the intent, not the plan step', async () => {
    mockSimulate.mockImplementation(passing((phase) => ALLOWANCE(phase === 'before' ? 0n : 5n)));
    await simulateTransactionPlan(client, { plan: approvalPlan, intent: DEPOSIT_INTENT });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(DEPOSIT.assets).not.toBe(7n);
    expect(request.limits).toMatchObject({ operations: [{ inputs: { assets: 7n } }] });
  });

  test('error: SimulationValidationError before any RPC request without an intent', async () => {
    const report = await simulateTransactionPlan(client, { plan: approvalPlan } as never);
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toBeInstanceOf(SimulationValidationError);
    expect(mockSimulate).not.toHaveBeenCalled();
  });

  test.each([
    [
      'an intent for another account',
      { params: { ...DEPOSIT_INTENT.params, account: DEPOSIT.vault } },
      'invalidPlan',
    ],
    [
      'an intent for another chain',
      { params: { ...DEPOSIT_INTENT.params, chainId: 8453 } },
      'chainMismatch',
    ],
    ['an intent with no derivation', { type: 'vaultV2ForceRedeem' }, 'unsupportedLimits'],
  ])(
    'error: %s fails as a TransactionPlanSimulationError before any RPC request',
    async (_, change, reason) => {
      const report = await simulateTransactionPlan(client, {
        plan: approvalPlan,
        intent: { ...DEPOSIT_INTENT, ...change } as never,
      });
      expect(report.ok ? undefined : report.failures[0]).toMatchObject({ reason });
      expect(mockSimulate).not.toHaveBeenCalled();
    },
  );

  test('error: an intent for another account fails even beside additive limits', async () => {
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: { ...DEPOSIT_INTENT, params: { ...DEPOSIT_INTENT.params, account: DEPOSIT.vault } },
      limits: { tokenDeltas: [{ token: DEPOSIT.asset, max: 0n }] },
    });
    expect(report.ok ? undefined : report.failures[0]).toMatchObject({ reason: 'invalidPlan' });
    expect(mockSimulate).not.toHaveBeenCalled();
  });

  test.each([
    [
      'a plan morpho-sdk cannot build',
      { plan: { ...approvalPlan, version: 9 }, intent: DEPOSIT_INTENT },
      'invalidPlan',
    ],
    ['a plan with no step', { plan: planOf([]), intent: DEPOSIT_INTENT }, 'invalidPlan'],
    [
      'a plan for another chain',
      { plan: planOf([PLAN_STEPS.midnightSupplyCollateral]), intent: DEPOSIT_INTENT },
      'chainMismatch',
    ],
    [
      'an unsigned signature request',
      {
        plan: planOf([DEPOSIT_WITH_PERMIT], { signatureRequests: [PERMIT_REQUEST] }),
        intent: DEPOSIT_INTENT,
      },
      'pendingSignatures',
    ],
  ])(
    'error: TransactionPlanSimulationError before any RPC request for %s',
    async (_, params, reason) => {
      const report = await simulateTransactionPlan(client, params as never);
      if (report.ok) throw new Error('expected a failure');
      expect(report.failures).toHaveLength(1);
      expect(report.failures[0]).toBeInstanceOf(TransactionPlanSimulationError);
      expect(report.failures[0]).toMatchObject({ reason });
      expect(mockSimulate).not.toHaveBeenCalled();
    },
  );

  test('error: SimulationValidationError when params is not an object', async () => {
    const report = await simulateTransactionPlan(client, null as never);
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toBeInstanceOf(SimulationValidationError);
  });

  test('error: chainMismatch for a client without a chain', async () => {
    const { client: onBase } = createMockClient(base);
    const report = await simulateTransactionPlan(onBase, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    expect(report.ok ? undefined : report.failures[0]).toMatchObject({ reason: 'chainMismatch' });
  });

  test('error: UnexpectedSimulationError rejects for a foreign failure', async () => {
    mockSimulate.mockRejectedValue(new UnexpectedSimulationError('boom'));
    await expect(
      simulateTransactionPlan(client, { plan: approvalPlan, intent: DEPOSIT_INTENT }),
    ).rejects.toBeInstanceOf(UnexpectedSimulationError);
  });
});

const USDC: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const READ_A = { to: '0x1111111111111111111111111111111111111111', data: '0xaaaa' } as const;
const READ_B = { to: '0x2222222222222222222222222222222222222222', data: '0xbbbb' } as const;

/** Answers a Multicall3 read with one result per call, echoing its calldata or reverting `0xdead…` calls. */
const aggregateAnswer = (data: Hex, phase: 'before' | 'after'): Hex => {
  const { args } = decodeFunctionData({ abi: multicall3Abi, data });
  const calls = args[0] as readonly { target: Address; allowFailure: boolean; callData: Hex }[];
  return encodeFunctionResult({
    abi: multicall3Abi,
    functionName: 'aggregate3',
    result: calls.map(({ callData }) =>
      callData === '0xdead'
        ? { success: false, returnData: '0x08c379a0' as Hex }
        : { success: true, returnData: `${callData}${phase === 'before' ? '01' : '02'}` as Hex },
    ),
  });
};

/** A passing `simulate` that answers caller reads through {@link aggregateAnswer} and plan reads with an allowance. */
const passingWithReads = passing((phase) => ALLOWANCE(phase === 'before' ? 0n : 5n));
const withCallerReads =
  (inner: ReturnType<typeof passing>) =>
  async (client_: unknown, request: SimulateParams): Promise<SimulationReport> =>
    inner(client_, {
      ...request,
      transactions: request.transactions.map((tx) => ({
        ...tx,
        assertBefore: tx.assertBefore?.map((assertion) =>
          assertion.to === MULTICALL3_ADDRESS
            ? {
                ...assertion,
                check: () => assertion.check(aggregateAnswer(assertion.data, 'before')),
              }
            : assertion,
        ),
        assertAfter: tx.assertAfter?.map((assertion) =>
          assertion.to === MULTICALL3_ADDRESS
            ? {
                ...assertion,
                check: () => assertion.check(aggregateAnswer(assertion.data, 'after')),
              }
            : assertion,
        ),
      })),
    });

describe.sequential('simulateTransactionPlan caller reads', () => {
  test('default: no reads adds no Multicall3 assertion and no report field', async () => {
    mockSimulate.mockImplementation(withCallerReads(passingWithReads));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    const targets = request.transactions.flatMap(({ assertBefore = [], assertAfter = [] }) =>
      [...assertBefore, ...assertAfter].map(({ to }) => to),
    );
    expect(targets).not.toContain(MULTICALL3_ADDRESS);
    expect(report).not.toHaveProperty('reads');
    expect(report).not.toHaveProperty('readsBefore');
  });

  test('behavior: reads run after the last step and readsBefore before the first, results in input order', async () => {
    mockSimulate.mockImplementation(withCallerReads(passingWithReads));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [READ_A, READ_B],
      readsBefore: [READ_B],
    });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    const first = request.transactions[0]?.assertBefore ?? [];
    const last = request.transactions.at(-1)?.assertAfter ?? [];
    expect(first.at(-1)?.to).toBe(MULTICALL3_ADDRESS);
    expect(last.at(-1)?.to).toBe(MULTICALL3_ADDRESS);
    expect(
      decodeFunctionData({ abi: multicall3Abi, data: last.at(-1)?.data ?? '0x' }).args[0],
    ).toEqual([
      { target: READ_A.to, allowFailure: true, callData: READ_A.data },
      { target: READ_B.to, allowFailure: true, callData: READ_B.data },
    ]);
    if (!report.ok) throw new Error('expected a success');
    expect(report.reads).toEqual([
      { success: true, returnData: '0xaaaa02' },
      { success: true, returnData: '0xbbbb02' },
    ]);
    expect(report.readsBefore).toEqual([{ success: true, returnData: '0xbbbb01' }]);
    expect(Object.isFrozen(report.reads)).toBe(true);
  });

  test('behavior: a reverting read reports success false and the run still passes', async () => {
    mockSimulate.mockImplementation(withCallerReads(passingWithReads));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [{ to: READ_A.to, data: '0xdead' }, READ_B],
    });
    if (!report.ok) throw new Error('expected a success');
    expect(report.reads).toEqual([
      { success: false, returnData: '0x08c379a0' },
      { success: true, returnData: '0xbbbb02' },
    ]);
  });

  test('behavior: reads leave limits, transactions and the outcome unchanged', async () => {
    mockSimulate.mockImplementation(withCallerReads(passingWithReads));
    const without = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
    });
    const withReads = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [READ_A],
      readsBefore: [READ_B],
    });
    const [[, plain], [, read]] = mockSimulate.mock.calls as unknown as [
      [unknown, SimulateParams],
      [unknown, SimulateParams],
    ];
    const strip = (request: SimulateParams | undefined) => ({
      ...request,
      transactions: request?.transactions.map(({ assertBefore: _b, assertAfter: _a, ...tx }) => tx),
    });
    expect(strip(read)).toEqual(strip(plain));
    expect(read?.limits).toEqual(DERIVED_LIMITS);
    if (!without.ok || !withReads.ok) throw new Error('expected a success');
    expect(withReads.outcome).toEqual(without.outcome);
  });

  test('behavior: an empty list returns an empty result without a Multicall3 call', async () => {
    mockSimulate.mockImplementation(withCallerReads(passingWithReads));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [],
    });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    expect(request.transactions.at(-1)?.assertAfter?.map(({ to }) => to)).not.toContain(
      MULTICALL3_ADDRESS,
    );
    if (!report.ok) throw new Error('expected a success');
    expect(report.reads).toEqual([]);
  });

  test('behavior: a failed run keeps the reads it reached', async () => {
    mockSimulate.mockImplementation(
      withCallerReads(
        passing((phase) => ALLOWANCE(phase === 'before' ? 0n : 5n), BigInt(PLAN_EXPIRES_AT) + 1n),
      ),
    );
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [READ_A],
      readsBefore: [READ_B],
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toMatchObject({ reason: 'expired' });
    expect(report.reads).toEqual([{ success: true, returnData: '0xaaaa02' }]);
    expect(report.readsBefore).toEqual([{ success: true, returnData: '0xbbbb01' }]);
  });

  test('behavior: a simulate failure before the reads ran carries no read results', async () => {
    mockSimulate.mockResolvedValue(toFailureReport([new RpcTransportError('down')]));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [READ_A],
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report).not.toHaveProperty('reads');
  });

  test('error: InvalidSimulationResponseError when the Multicall3 answer does not decode', async () => {
    mockSimulate.mockImplementation(async (client_, request) =>
      passingWithReads(client_, {
        ...request,
        transactions: request.transactions.map((tx) => ({
          ...tx,
          assertAfter: tx.assertAfter?.map((assertion) =>
            assertion.to === MULTICALL3_ADDRESS
              ? { ...assertion, check: () => assertion.check('0x') }
              : assertion,
          ),
        })),
      }),
    );
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [READ_A],
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toBeInstanceOf(InvalidSimulationResponseError);
  });

  test.each([
    ['reads is not an array', { reads: READ_A }],
    ['readsBefore is not an array', { readsBefore: 'x' }],
    ['a read is null', { reads: [null] }],
    ['a read has no to', { reads: [{ data: '0x' }] }],
    ['a read has no data', { reads: [{ to: READ_A.to }] }],
    ['a read has a value', { reads: [{ ...READ_A, value: 1n }] }],
    ['a read has a from', { readsBefore: [{ ...READ_A, from: READ_B.to }] }],
    ['a read has a short address', { reads: [{ to: '0x1234', data: '0x' }] }],
    ['a read has non-hex data', { reads: [{ to: READ_A.to, data: 'abcd' }] }],
    ['a read has odd-length data', { reads: [{ to: READ_A.to, data: '0xabc' }] }],
    ['more than 64 reads', { reads: Array.from({ length: 65 }, () => READ_A) }],
    ['reads is a sparse array', { reads: new Array(1) }],
    [
      'readsBefore has a hole',
      { readsBefore: Object.assign(new Array(3), { 0: READ_A, 2: READ_B }) },
    ],
  ])('error: SimulationValidationError before any RPC request when %s', async (_, extra) => {
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      ...extra,
    } as never);
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toBeInstanceOf(SimulationValidationError);
    expect(mockSimulate).not.toHaveBeenCalled();
  });

  test('behavior: exactly 64 reads are accepted', async () => {
    mockSimulate.mockImplementation(withCallerReads(passingWithReads));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: Array.from({ length: 64 }, () => READ_A),
    });
    if (!report.ok) throw new Error('expected a success');
    expect(report.reads).toHaveLength(64);
  });

  test('behavior: a mixed-case target with a bad checksum is read through its lowercase address', async () => {
    mockSimulate.mockImplementation(withCallerReads(passingWithReads));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [{ to: USDC.replace('0xA', '0xa') as Address, data: '0xaaaa' }],
    });
    const [, request] = mockSimulate.mock.calls[0] as [unknown, SimulateParams];
    const assertion = request.transactions.at(-1)?.assertAfter?.at(-1);
    expect(
      decodeFunctionData({ abi: multicall3Abi, data: assertion?.data ?? '0x' }).args[0],
    ).toEqual([
      {
        target: USDC,
        allowFailure: true,
        callData: '0xaaaa',
      },
    ]);
    expect(report.ok).toBe(true);
  });

  test('behavior: a failed outcome decode keeps the reads that decoded', async () => {
    mockSimulate.mockImplementation(withCallerReads(passing(() => '0x')));
    const report = await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      reads: [READ_A],
      readsBefore: [READ_B],
    });
    if (report.ok) throw new Error('expected a failure');
    expect(report.failures[0]).toBeInstanceOf(InvalidSimulationResponseError);
    expect(report.reads).toEqual([{ success: true, returnData: '0xaaaa02' }]);
    expect(report.readsBefore).toEqual([{ success: true, returnData: '0xbbbb01' }]);
  });
});

describe.sequential('simulateTransactionPlan Blue parking share floor', () => {
  const step = PLAN_STEPS.midnightSupplyBlueMakeLend;
  const { payload: _payload, ...terms } = step.action.inputs;
  const parked = step.action.inputs.blueSupply;
  const blue = getChainAddress(base.id, 'blue');
  const plan = planOf([step], { chainId: base.id });
  const intent = {
    type: 'midnightSupplyBlueMakeLend',
    params: { chainId: base.id, account: PLAN_ACCOUNT, now: 1n },
  } as unknown as TransactionPlanIntent;
  const BLOCK = {
    number: 100n,
    hash: `0x${'ab'.repeat(32)}` as Hex,
    timestamp: BigInt(PLAN_EXPIRES_AT) - 600n,
  };
  const STATE = {
    totalSupplyAssets: 1_000_000_000n,
    totalSupplyShares: 1_000_000_000_000_000n,
    totalBorrowAssets: 0n,
    totalBorrowShares: 0n,
    lastUpdate: BLOCK.timestamp,
    fee: 0n,
  };
  const floor = quoteBlueParkingShares(
    new Market({ params: new BlueMarketParams(parked.market), ...STATE }),
    { assets: parked.assets, timestamp: BLOCK.timestamp },
  );

  /** A client answering the block lookup and Blue's market reads; `hang` never answers `eth_call`. */
  const pinnedClient = ({ hang = false } = {}) => {
    const calls: { readonly method: string; readonly params: unknown }[] = [];
    const request = async ({ method, params }: { method: string; params?: unknown }) => {
      calls.push({ method, params });
      if (method === 'eth_getBlockByNumber' || method === 'eth_getBlockByHash') {
        return {
          number: numberToHex(BLOCK.number),
          hash: BLOCK.hash,
          timestamp: numberToHex(BLOCK.timestamp),
          transactions: [],
        };
      }
      if (method === 'eth_call') {
        if (hang) return new Promise(() => {});
        const [{ data }] = params as [{ data: Hex }];
        const { functionName } = decodeFunctionData({ abi: blueAbi, data });
        return functionName === 'idToMarketParams'
          ? encodeFunctionResult({
              abi: blueAbi,
              functionName,
              result: [
                parked.market.loanToken,
                parked.market.collateralToken,
                parked.market.oracle,
                parked.market.irm,
                parked.market.lltv,
              ],
            })
          : encodeFunctionResult({
              abi: blueAbi,
              functionName: 'market',
              result: [
                STATE.totalSupplyAssets,
                STATE.totalSupplyShares,
                STATE.totalBorrowAssets,
                STATE.totalBorrowShares,
                STATE.lastUpdate,
                STATE.fee,
              ],
            });
      }
      throw new Error(`unexpected ${method}`);
    };
    return { client: createClient({ chain: base, transport: custom({ request }) }), calls };
  };

  beforeEach(() => {
    RESOLUTION.value = {
      chainId: base.id,
      account: PLAN_ACCOUNT,
      expiresAt: PLAN_EXPIRES_AT,
      action: { type: step.action.type, inputs: terms },
      publication: { items: [] },
    };
  });

  test('default: reads the market by the pinned hash and simulates on that block with the floor', async () => {
    mockSimulate.mockImplementation(passing(() => '0x'));
    const { client: pinned, calls } = pinnedClient();
    ccipReadOff.clients.length = 0;
    await simulateTransactionPlan(pinned, { plan, intent }, { timeoutMs: 4_000 });
    expect(ccipReadOff.clients).toEqual([expect.objectContaining({ ccipRead: false })]);
    const [, request, options] = mockSimulate.mock.calls[0] ?? [];
    expect(request).toMatchObject({
      block: BLOCK,
      limits: { operations: [{ quote: { assetsPaid: parked.assets, sharesMinted: floor } }] },
    });
    expect(request).not.toHaveProperty('blockNumber');
    expect(options?.timeoutMs).toBeGreaterThan(0);
    expect(options?.timeoutMs).toBeLessThanOrEqual(4_000);
    const reads = calls.filter(({ method }) => method === 'eth_call');
    expect(reads).toHaveLength(2);
    for (const { params } of reads) {
      const [call, selector] = params as [{ to: Address }, unknown];
      expect(call.to.toLowerCase()).toBe(blue.toLowerCase());
      expect(selector).toEqual({ blockHash: BLOCK.hash, requireCanonical: true });
    }
    expect(calls.map(({ method }) => method)).not.toContain('eth_chainId');
  });

  test('error: a market read that never returns fails as RpcTransportError within timeoutMs, before any run', async () => {
    const report = await simulateTransactionPlan(
      pinnedClient({ hang: true }).client,
      { plan, intent },
      { timeoutMs: 50 },
    );
    expect(report.ok ? undefined : report.failures[0]).toBeInstanceOf(RpcTransportError);
    expect(mockSimulate).not.toHaveBeenCalled();
  });

  test.each([
    ['both block and blockNumber', { block: BLOCK, blockNumber: 100n }],
    ['a pending blockNumber', { blockNumber: 'pending' }],
  ])('error: %s fails as SimulationValidationError with no RPC read', async (_, selection) => {
    const { client: pinned, calls } = pinnedClient();
    const report = await simulateTransactionPlan(pinned, {
      plan,
      intent,
      ...(selection as object),
    });
    expect(report.ok ? undefined : report.failures[0]).toBeInstanceOf(SimulationValidationError);
    expect(calls).toEqual([]);
    expect(mockSimulate).not.toHaveBeenCalled();
  });

  test('error: invalid options fail before any RPC read', async () => {
    const { client: pinned, calls } = pinnedClient();
    const report = await simulateTransactionPlan(pinned, { plan, intent }, { timeoutMs: 0 });
    expect(report.ok ? undefined : report.failures[0]).toBeInstanceOf(SimulationValidationError);
    expect(calls).toEqual([]);
  });
});

describe.sequential('simulateTransactionPlan block selection', () => {
  test('behavior: an unpinned intent forwards both selectors unchanged, which simulate rejects', async () => {
    mockSimulate.mockImplementation(passing(() => ALLOWANCE(0n)));
    const block = { number: 1n, hash: `0x${'cd'.repeat(32)}` as Hex, timestamp: 1n };
    await simulateTransactionPlan(client, {
      plan: approvalPlan,
      intent: DEPOSIT_INTENT,
      block,
      blockNumber: 1n,
    });
    const [, request] = mockSimulate.mock.calls[0] ?? [];
    expect(request).toMatchObject({ block, blockNumber: 1n });
    expect(() => parseRequest(request as SimulateParams, mainnet.id)).toThrow(
      SimulationValidationError,
    );
  });
});
