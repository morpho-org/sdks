import {
  ChainId,
  getChainAddresses,
  MarketUtils,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
} from '@morpho-org/blue-sdk';
import {
  blueAbi,
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
} from '@morpho-org/morpho-sdk/abis';
import {
  type Abi,
  type Address,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  erc20Abi,
  ethAddress,
  getAbiItem,
  getAddress,
  type Hex,
  numberToHex,
  zeroAddress,
} from 'viem';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import type { LeverageOperationLimit } from '../limits.js';
import type { SimulationTransaction } from '../types.js';

import {
  BlacklistViolationError,
  type LeverageOperationMismatchError,
  simulate,
  SimulationValidationError,
} from '../index.js';
import {
  TEST_ZERO_EX_LEVERAGE_BUNDLE as BUNDLE,
  encodeZeroExSettlerExecute,
  oraclePriceRpcResponse,
  registerTestZeroExLeverageBundle,
  registryRpcResponse,
  simulationClientFor,
  TEST_LEVER_ORACLE,
  TEST_LEVER_ORACLE_PRICE,
} from '../test-helpers/index.js';

const OWNER = getAddress('0x111111111111111111111111111111111111abCD');
const SETTLER = getAddress('0x5555555555555555555555555555555555555555');
const POOL = getAddress('0x9999999999999999999999999999999999999999');
const LOAN = getAddress('0x00000000000000000000000000000000000000A1');
const COLLATERAL = getAddress('0x00000000000000000000000000000000000000C1');
const { blue: MORPHO } = getChainAddresses(ChainId.BaseMainnet);
const MARKET_PARAMS = {
  loanToken: LOAN,
  collateralToken: COLLATERAL,
  oracle: TEST_LEVER_ORACLE,
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
} as const;
const MARKET_ID = MarketUtils.getMarketId(MARKET_PARAMS);
const OTHER_MARKET_ID = MarketUtils.getMarketId({ ...MARKET_PARAMS, lltv: 1n });
const STATE_BLOCK = 30_000_000n;
const STATE_BLOCK_HASH: Hex = `0x${'ab'.repeat(32)}`;

const LEVER: LeverageOperationLimit = {
  type: 'blueLever',
  marketId: MARKET_ID,
  account: OWNER,
  inputs: { collateralAssets: 100n, loanAssets: 50n },
  zeroExQuote: {
    settler: SETTLER,
    sellToken: LOAN,
    buyToken: COLLATERAL,
    mode: 'exactOutput',
    buyAmount: 1_000n,
    maxSellAmount: 1_000n,
  },
};

const OTHER_TARGET = getAddress('0x00000000000000000000000000000000000000AA');
const otherCall: SimulationTransaction = {
  from: OWNER,
  to: OTHER_TARGET,
  data: '0x',
};

const leverCall = (
  to: Address = BUNDLE,
  wrappedNative: Address = zeroAddress,
): SimulationTransaction => ({
  from: OWNER,
  to,
  data: encodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    functionName: 'zeroExLeverageBundlesV1Lever',
    args: [
      MARKET_PARAMS,
      100n,
      50n,
      1_000n,
      950n,
      encodeFunctionData({
        abi: zeroExAllowanceHolderAbi,
        functionName: 'exec',
        args: [SETTLER, LOAN, 1_000n, SETTLER, encodeZeroExSettlerExecute(BUNDLE)],
      }),
      0n,
      [],
      0n,
      1n,
      wrappedNative,
    ],
  }),
});

const eventLog = ({
  abi,
  eventName,
  args,
  address,
}: {
  readonly abi: Abi;
  readonly eventName: string;
  readonly args: Record<string, unknown>;
  readonly address: Address;
}) => {
  const item = getAbiItem({ abi, name: eventName }) as {
    inputs: readonly { name: string; type: string; indexed?: boolean }[];
  };
  const data = item.inputs.filter((input) => !input.indexed);
  return {
    address,
    topics: encodeEventTopics({ abi, eventName, args } as never),
    data: encodeAbiParameters(
      data,
      data.map(({ name }) => args[name]),
    ),
  };
};
const transfer = (
  token: Address,
  args: {
    readonly from: Address;
    readonly to: Address;
    readonly value: bigint;
  },
) => eventLog({ abi: erc20Abi, eventName: 'Transfer', args, address: token });
const approval = (
  token: Address,
  args: {
    readonly owner: Address;
    readonly spender: Address;
    readonly value: bigint;
  },
) => eventLog({ abi: erc20Abi, eventName: 'Approval', args, address: token });
const borrow = (id: Hex, assets: bigint) =>
  eventLog({
    abi: blueAbi,
    eventName: 'Borrow',
    args: {
      id,
      caller: BUNDLE,
      onBehalf: OWNER,
      receiver: BUNDLE,
      assets,
      shares: assets,
    },
    address: MORPHO,
  });

const LEVER_BORROW = borrow(MARKET_ID, 950n);

/** Logs of a Lever that pulls 100 collateral and 50 loan, borrows 950 and swaps 1,000 loan for 1,000 collateral. */
const LEVER_LOGS = [
  approval(COLLATERAL, { owner: OWNER, spender: BUNDLE, value: 100n }),
  eventLog({
    abi: blueAbi,
    eventName: 'SetAuthorization',
    args: {
      caller: OWNER,
      authorizer: OWNER,
      authorized: BUNDLE,
      newIsAuthorized: true,
    },
    address: MORPHO,
  }),
  transfer(COLLATERAL, { from: OWNER, to: BUNDLE, value: 100n }),
  transfer(LOAN, { from: OWNER, to: BUNDLE, value: 50n }),
  LEVER_BORROW,
  borrow(OTHER_MARKET_ID, 1n),
  eventLog({
    abi: blueAbi,
    eventName: 'Withdraw',
    args: {
      id: MARKET_ID,
      caller: BUNDLE,
      onBehalf: OWNER,
      receiver: OWNER,
      assets: 1n,
      shares: 1n,
    },
    address: MORPHO,
  }),
  transfer(LOAN, { from: MORPHO, to: BUNDLE, value: 950n }),
  approval(LOAN, {
    owner: BUNDLE,
    spender: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
    value: 1_000n,
  }),
  transfer(LOAN, { from: BUNDLE, to: POOL, value: 1_000n }),
  transfer(COLLATERAL, { from: POOL, to: BUNDLE, value: 1_000n }),
  transfer(COLLATERAL, { from: BUNDLE, to: MORPHO, value: 1_100n }),
];

const POSITION = getAbiItem({ abi: blueAbi, name: 'position' });
const BALANCE_OF = getAbiItem({ abi: erc20Abi, name: 'balanceOf' });
type Position = readonly [bigint, bigint, bigint];

const stubChain = ({
  positions = [
    [0n, 0n, 0n],
    [0n, 950n, 1_100n],
  ],
  otherLogs = [],
  leverLogs = LEVER_LOGS,
  walletDebits = { [LOAN.toLowerCase()]: 50n },
  heldAfter = {},
}: {
  readonly positions?: readonly [Position, Position];
  readonly otherLogs?: readonly unknown[];
  readonly leverLogs?: readonly unknown[];
  readonly walletDebits?: Readonly<Record<string, bigint>>;
  readonly heldAfter?: Readonly<Record<string, bigint>>;
} = {}) => {
  const methods: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        method: string;
        params?: readonly unknown[];
      };
      methods.push(body.method);
      const price = oraclePriceRpcResponse(body, {
        [TEST_LEVER_ORACLE.toLowerCase()]: TEST_LEVER_ORACLE_PRICE,
      });
      const registry = registryRpcResponse(body, {
        ownerOf: SETTLER,
        prev: SETTLER,
      });
      if (price !== undefined || registry !== undefined) {
        return (price ?? registry) as Response;
      }
      const rpc = (result: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result });
      if (body.method === 'eth_getBlockByNumber') {
        return rpc({
          number: numberToHex(STATE_BLOCK),
          hash: STATE_BLOCK_HASH,
          timestamp: '0x1',
        });
      }
      if (body.method === 'eth_getCode') {
        return rpc('0x6000');
      }
      const [{ blockStateCalls }] = body.params as [
        {
          blockStateCalls: [{ calls: { from: Address; to: Address; data: Hex }[] }];
        },
      ];
      let after = false;
      return rpc([
        {
          number: numberToHex(STATE_BLOCK + 1n),
          hash: `0x${'cd'.repeat(32)}`,
          parentHash: STATE_BLOCK_HASH,
          timestamp: '0x2',
          calls: blockStateCalls[0].calls.map((call) => {
            let returnData: Hex = '0x';
            let logs: unknown[] = [];
            if (call.to.toLowerCase() === BUNDLE.toLowerCase()) {
              after = true;
              logs = [...leverLogs];
            } else if (call.to.toLowerCase() === OTHER_TARGET.toLowerCase()) {
              logs = [...otherLogs];
            } else if (
              call.data.startsWith(
                encodeFunctionData({
                  abi: [POSITION],
                  args: [MARKET_ID, OWNER],
                }).slice(0, 10),
              )
            ) {
              returnData = encodeFunctionResult({
                abi: [POSITION],
                result: positions[after ? 1 : 0],
              });
            } else if (call.data.startsWith('0x70a08231')) {
              const { args } = decodeFunctionData({
                abi: [BALANCE_OF],
                data: call.data,
              });
              const owned = args[0].toLowerCase() === OWNER.toLowerCase();
              const debit = walletDebits[call.to.toLowerCase()] ?? 100n;
              const held = after ? (heldAfter[`${args[0]}:${call.to}`.toLowerCase()] ?? 0n) : 0n;
              const balance = owned ? 1_000n - (after ? debit : 0n) : held;
              returnData = encodeFunctionResult({
                abi: [BALANCE_OF],
                result: balance,
              });
            }
            return { status: '0x1', gasUsed: '0x5208', returnData, logs };
          }),
        },
      ]);
    }),
  );
  return methods;
};

const run = (
  transactions: readonly SimulationTransaction[],
  chainId: number = ChainId.BaseMainnet,
) =>
  simulate(simulationClientFor('https://rpc.example', chainId), {
    limits: { operations: [LEVER] },
    transactions,
  });

beforeAll(() => {
  registerTestZeroExLeverageBundle(ChainId.BaseMainnet);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe.sequential('simulate: leverage operations', () => {
  test('default: a Lever within its limit passes, with its pulls, approvals and market borrow declared', async () => {
    stubChain();
    const report = await run([leverCall()]);
    expect(
      report.ok ? [] : report.failures.map(({ code, message }) => ({ code, message })),
    ).toEqual([]);
    expect(report.warnings.map(({ code }) => code)).toEqual([
      'UNEXPECTED_POSITION_CHANGE',
      'UNEXPECTED_POSITION_CHANGE',
    ]);
    expect(report.ok && report.result.verification.operations).toEqual([
      {
        checkedLimits: { quote: {}, slippageTolerance: 0n },
        operation: 'blueLever',
        marketId: MARKET_ID,
        account: OWNER,
        receiver: OWNER,
      },
    ]);
    expect(report.ok && report.result.verification.limits).toEqual({
      operations: [{ ...LEVER, quote: {}, slippageTolerance: 0n, transactionIndex: 0 }],
    });
  });

  test.for([
    ['blueLever', LEVER],
    [
      'blueDelever',
      {
        type: 'blueDelever',
        marketId: MARKET_ID,
        account: OWNER,
        zeroExQuote: { ...LEVER.zeroExQuote, sellToken: COLLATERAL, buyToken: LOAN },
      },
    ],
    [
      'blueLeverageClose',
      {
        type: 'blueLeverageClose',
        marketId: MARKET_ID,
        account: OWNER,
        zeroExQuote: { ...LEVER.zeroExQuote, sellToken: COLLATERAL, buyToken: LOAN },
      },
    ],
  ] as const)(
    'error: SimulationValidationError without a valid account on %s',
    async ([, limit]) => {
      const methods = stubChain();
      const { account: _account, ...withoutAccount } = limit;
      for (const fields of [{}, { account: null }, { account: '0x01' }]) {
        const report = await simulate(
          simulationClientFor('https://rpc.example', ChainId.BaseMainnet),
          {
            limits: {
              operations: [{ ...withoutAccount, ...fields } as unknown as LeverageOperationLimit],
            },
            transactions: [leverCall()],
          },
        );
        expect(report.ok).toBe(false);
        if (report.ok) continue;
        const [failure] = report.failures;
        expect(failure).toBeInstanceOf(SimulationValidationError);
        expect(failure).toMatchObject({
          fieldErrors: [expect.stringMatching(/^limits\.operations\[0\]\.account:/)],
        });
      }
      expect(methods).toEqual([]);
    },
  );

  test.each([
    {
      label: 'the sender with different casing',
      account: OWNER.toLowerCase() as Address,
      expected: [],
    },
    {
      label: 'another account',
      account: OTHER_TARGET,
      expected: [{ code: 'LEVERAGE_OPERATION_MISMATCH', reason: 'account', field: 'account' }],
    },
  ] as const)(
    'behavior: a Lever built for $label reports $expected.length failure(s)',
    async ({ account, expected }) => {
      const methods = stubChain();
      const report = await simulate(
        simulationClientFor('https://rpc.example', ChainId.BaseMainnet),
        {
          limits: { operations: [{ ...LEVER, account }] },
          transactions: [leverCall()],
        },
      );
      expect(
        report.ok
          ? []
          : report.failures.map((failure) => ({
              code: failure.code,
              reason: (failure as LeverageOperationMismatchError).reason,
              field: (failure as LeverageOperationMismatchError).field,
            })),
      ).toEqual(expected);
      expect(report.ok && report.result.verification.limits).toEqual(
        expected.length === 0 && {
          operations: [{ ...LEVER, quote: {}, slippageTolerance: 0n, transactionIndex: 0 }],
        },
      );
      expect(methods.includes('eth_simulateV1')).toBe(expected.length === 0);
    },
  );

  test.each([
    { label: 'collateral', token: COLLATERAL },
    { label: 'loan token', token: LOAN },
  ] as const)(
    'behavior: a Settler whose measured $label balance grows fails retention even when the swap logs net to zero',
    async ({ token }) => {
      stubChain({
        heldAfter: { [`${SETTLER}:${token}`.toLowerCase()]: 1_000n },
      });
      const report = await run([leverCall()]);
      expect(report.ok).toBe(false);
      if (report.ok) return;
      expect(report.failures).toHaveLength(1);
      const [failure] = report.failures;
      expect(failure).toBeInstanceOf(BlacklistViolationError);
      expect((failure as BlacklistViolationError).assetChanges).toEqual([
        { address: SETTLER, token, netRetained: 1_000n },
      ]);
    },
  );

  test('behavior: a borrow on the leverage market by another transaction is still flagged', async () => {
    stubChain({ otherLogs: [borrow(MARKET_ID, 5n)] });
    const report = await run([leverCall(), otherCall]);
    expect(
      report.warnings
        .filter(({ code }) => code === 'UNEXPECTED_POSITION_CHANGE')
        .map((warning) => ({ ...warning })),
    ).toContainEqual(expect.objectContaining({ event: 'Borrow', marketId: MARKET_ID }));
  });

  test('behavior: native ETH sent by another transaction of a Lever request is an undeclared outflow', async () => {
    stubChain({
      otherLogs: [transfer(ethAddress, { from: OWNER, to: OTHER_TARGET, value: 1n })],
    });
    const report = await run([leverCall(), otherCall]);
    expect(report.warnings).toContainEqual(
      expect.objectContaining({
        code: 'UNEXPECTED_TOKEN_TRANSFER',
        token: ethAddress,
        recipients: [OTHER_TARGET],
      }),
    );
  });

  test('behavior: a Lever wrapping ETH passes with its nativeAssets, and any ETH beyond them is an undeclared outflow', async () => {
    const wNative = getAddress('0x4200000000000000000000000000000000000006');
    expect(getChainAddresses(ChainId.BaseMainnet).wNative).toBe(wNative);
    const wrappingLever = {
      ...leverCall(BUNDLE, wNative),
      value: 30n,
    };
    const runWrapping = () =>
      simulate(simulationClientFor('https://rpc.example', ChainId.BaseMainnet), {
        limits: {
          operations: [{ ...LEVER, inputs: { ...LEVER.inputs, nativeAssets: 30n } }],
        },
        transactions: [wrappingLever, otherCall],
      });
    const ethOutflows = (report: Awaited<ReturnType<typeof runWrapping>>) =>
      report.warnings.filter(
        (warning) =>
          warning.code === 'UNEXPECTED_TOKEN_TRANSFER' &&
          'token' in warning &&
          warning.token === ethAddress,
      );
    const leverLogs = [
      ...LEVER_LOGS,
      transfer(ethAddress, { from: OWNER, to: BUNDLE, value: 30n }),
      transfer(ethAddress, { from: BUNDLE, to: wNative, value: 30n }),
    ];
    const walletDebits = {
      [LOAN.toLowerCase()]: 50n,
      [wNative.toLowerCase()]: -30n,
    };
    stubChain({ leverLogs, walletDebits });
    const funded = await runWrapping();
    expect(
      funded.ok ? [] : funded.failures.map(({ code, message }) => ({ code, message })),
    ).toEqual([]);
    expect(ethOutflows(funded)).toEqual([]);
    stubChain({
      leverLogs,
      walletDebits,
      otherLogs: [transfer(ethAddress, { from: OWNER, to: OTHER_TARGET, value: 1n })],
    });
    expect(ethOutflows(await runWrapping())).toHaveLength(1);
  });

  test('behavior: a Lever adding less collateral than it buys fails its limit', async () => {
    stubChain({
      positions: [
        [0n, 0n, 0n],
        [0n, 950n, 1_099n],
      ],
    });
    const report = await run([leverCall()]);
    expect(report.ok ? [] : report.failures.map(({ code }) => code)).toEqual([
      'LEVERAGE_LIMIT_VIOLATION',
    ]);
  });

  test.each([
    ['without data', (log: ReturnType<typeof borrow>) => ({ ...log, data: '0x' as Hex })],
    [
      'without its indexed topics',
      (log: ReturnType<typeof borrow>) => ({
        ...log,
        topics: log.topics.slice(0, 1),
        data: '0x' as Hex,
      }),
    ],
  ] as const)(
    'behavior: a Lever whose market Borrow log arrives %s fails on its debt evidence',
    async (_, strip) => {
      stubChain({
        leverLogs: LEVER_LOGS.map((log) => (log === LEVER_BORROW ? strip(LEVER_BORROW) : log)),
      });
      const report = await run([leverCall()]);
      expect(
        report.ok
          ? []
          : report.failures.map((failure) => ({
              code: failure.code,
              reason: (failure as LeverageOperationMismatchError).reason,
              field: (failure as LeverageOperationMismatchError).field,
            })),
      ).toEqual([
        {
          code: 'LEVERAGE_OPERATION_MISMATCH',
          reason: 'debtEvidence',
          field: 'Borrow',
        },
      ]);
    },
  );

  test('behavior: a Lever paying its declared fee fails on the fee when a Transfer log of the input token is malformed', async () => {
    const recipient = getAddress('0x3333333333333333333333333333333333333333');
    const limit: LeverageOperationLimit = {
      ...LEVER,
      zeroExQuote: {
        ...LEVER.zeroExQuote,
        swapFee: { recipient, assets: 10n },
      },
    };
    const feePayment = transfer(LOAN, {
      from: SETTLER,
      to: recipient,
      value: 10n,
    });
    const swapFeeFailures = async (leverLogs: readonly unknown[]) => {
      stubChain({ leverLogs });
      const report = await simulate(
        simulationClientFor('https://rpc.example', ChainId.BaseMainnet),
        { limits: { operations: [limit] }, transactions: [leverCall()] },
      );
      return {
        ok: report.ok,
        fields: report.ok
          ? []
          : report.failures.flatMap((failure) =>
              (failure as LeverageOperationMismatchError).reason === 'swapFee'
                ? [(failure as LeverageOperationMismatchError).field]
                : [],
            ),
      };
    };

    expect(await swapFeeFailures([...LEVER_LOGS, feePayment])).toEqual({
      ok: true,
      fields: [],
    });
    // The same payment beside a Transfer log with a missing topic: a second payment could hide in the dropped log.
    expect(
      await swapFeeFailures([
        ...LEVER_LOGS,
        feePayment,
        { ...feePayment, topics: feePayment.topics.slice(0, 2) },
      ]),
    ).toEqual({ ok: false, fields: ['Transfer'] });
    // Without the payment the fee check fails on its own.
    expect((await swapFeeFailures(LEVER_LOGS)).fields).not.toEqual([]);
  });

  test('behavior: a Lever whose response drops the market Borrow log fails on its debt evidence', async () => {
    stubChain({
      leverLogs: LEVER_LOGS.filter((log) => log !== LEVER_BORROW),
    });
    const report = await run([leverCall()]);
    expect(
      report.ok
        ? []
        : report.failures.map((failure) => ({
            code: failure.code,
            reason: (failure as LeverageOperationMismatchError).reason,
            field: (failure as LeverageOperationMismatchError).field,
          })),
    ).toEqual([
      {
        code: 'LEVERAGE_OPERATION_MISMATCH',
        reason: 'debtEvidence',
        field: 'Borrow',
      },
    ]);
  });

  test('behavior: a Lever whose market Borrow log is dropped fails on its debt evidence even beside another matching Borrow', async () => {
    stubChain({
      leverLogs: LEVER_LOGS.map((log) => (log === LEVER_BORROW ? borrow(MARKET_ID, 1n) : log)),
    });
    const report = await run([leverCall()]);
    expect(
      report.ok
        ? []
        : report.failures.map((failure) => ({
            code: failure.code,
            reason: (failure as LeverageOperationMismatchError).reason,
            field: (failure as LeverageOperationMismatchError).field,
          })),
    ).toEqual([
      {
        code: 'LEVERAGE_OPERATION_MISMATCH',
        reason: 'debtEvidence',
        field: 'Borrow',
      },
    ]);
  });

  test('behavior: a Morpho log without topics is not taken for a Borrow or Repay', async () => {
    stubChain({
      leverLogs: [...LEVER_LOGS, { address: MORPHO, topics: [], data: '0x' as Hex }],
    });
    const report = await run([leverCall()]);
    expect(
      report.ok ? [] : report.failures.map(({ code, message }) => ({ code, message })),
    ).toEqual([]);
  });

  test('behavior: a Lever sent to another contract fails before simulating', async () => {
    const methods = stubChain();
    const report = await run([leverCall(POOL)]);
    expect(report.ok ? [] : report.failures.map(({ code }) => code)).toEqual([
      'LEVERAGE_OPERATION_MISMATCH',
    ]);
    expect(methods).not.toContain('eth_simulateV1');
  });

  test('behavior: a leverage operation on a chain without a registered bundle is unsupported', async () => {
    stubChain();
    const report = await run([leverCall()], ChainId.InkMainnet);
    expect(report.ok ? [] : report.failures.map(({ code }) => code)).toEqual(['UNSUPPORTED_CHAIN']);
  });
});
