import { ChainId, getChainAddress, ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from '@morpho-org/blue-sdk';
import { LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING } from '@morpho-org/morpho-sdk';
import { midnightBundlesV2Abi } from '@morpho-org/morpho-sdk/abis';
import {
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  getAbiItem,
  getAddress,
  type Hex,
  numberToHex,
  toFunctionSelector,
} from 'viem';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import type { SimulationTransaction } from '../types.js';

import {
  BlacklistViolationError,
  InvalidSimulationResponseError,
  LeverageOracleDeviationError,
  LeverageOraclePriceUnavailableError,
  RpcTransportError,
  SimulationValidationError,
  UnexpectedSimulationError,
} from '../errors.js';
import { simulate } from '../index.js';
import {
  encodeZeroExExec,
  encodeZeroExLever,
  encodeZeroExLeverageCall,
  encodeZeroExLeverageExit,
  encodeZeroExSettlerExecute,
  type OraclePriceAnswer,
  oraclePriceRpcResponse,
  type RegistryAnswer,
  registerTestZeroExLeverageBundle,
  registryRpcResponse,
  simulationClientFor,
  TEST_LEVER_ORACLE,
  TEST_LEVER_ORACLE_PRICE,
  TEST_ZERO_EX_LEVERAGE_BUNDLE,
} from '../test-helpers/index.js';

const hooks = vi.hoisted(() => ({
  execute: undefined as 'throw' | 'dropUserCall' | undefined,
}));

// Lets a test make execution fail with an error that is not a package error, or
// return an execution missing a user call so verification fails.
vi.mock('./backends/index.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./backends/index.js')>();
  return {
    ...original,
    executePlan: (...args: Parameters<typeof original.executePlan>) =>
      hooks.execute === 'throw'
        ? Promise.reject(new TypeError('unexpected'))
        : original.executePlan(...args).then((execution) =>
            hooks.execute === 'dropUserCall'
              ? {
                  ...execution,
                  calls: execution.calls.filter(({ planned }) => planned.type !== 'transaction'),
                }
              : execution,
          ),
  };
});

const OWNER: Address = '0x1111111111111111111111111111111111111111';
const CURRENT: Address = '0x5555555555555555555555555555555555555555';
const PREVIOUS: Address = '0x6666666666666666666666666666666666666666';
const OTHER_SETTLER: Address = '0x8888888888888888888888888888888888888888';
const TOKEN: Address = '0x7777777777777777777777777777777777777777';
const STATE_BLOCK = 30_000_000n;
const STATE_BLOCK_HASH: Hex = `0x${'ab'.repeat(32)}`;
const STATE_BLOCK_TIMESTAMP = 1_700_000_000n;

const rpc = (result: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result });

/** A user-call log moving 1,000 base units of `TOKEN` from the owner to `to`. */
const transferTo = (to: Address) => ({
  address: TOKEN,
  topics: encodeEventTopics({
    abi: erc20Abi,
    eventName: 'Transfer',
    args: { from: OWNER, to },
  }),
  data: encodeAbiParameters([{ type: 'uint256' }], [1_000n]),
  blockNumber: numberToHex(STATE_BLOCK),
  blockHash: STATE_BLOCK_HASH,
  logIndex: '0x0',
  transactionIndex: '0x0',
  transactionHash: `0x${'cd'.repeat(32)}`,
  removed: false,
});

const methods: string[] = [];
const registryBlocks: unknown[] = [];
const oracleBlocks: unknown[] = [];

const stubChain = (
  answers: Readonly<Record<'ownerOf' | 'prev', RegistryAnswer>>,
  {
    simulateFails = false,
    logs = [],
    oraclePrice = TEST_LEVER_ORACLE_PRICE,
  }: {
    readonly simulateFails?: boolean;
    readonly logs?: readonly unknown[];
    readonly oraclePrice?: OraclePriceAnswer;
  } = {},
) => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        method: string;
        params?: readonly unknown[];
      };
      const price = oraclePriceRpcResponse(body, {
        [TEST_LEVER_ORACLE.toLowerCase()]: oraclePrice,
      });
      if (price !== undefined) {
        oracleBlocks.push(body.params?.[1]);
        return price;
      }
      methods.push(body.method);
      const registry = registryRpcResponse(body, answers);
      if (registry !== undefined) {
        registryBlocks.push(body.params?.[1]);
        return registry;
      }
      switch (body.method) {
        case 'eth_getBlockByNumber':
          return rpc({
            number: numberToHex(STATE_BLOCK),
            hash: STATE_BLOCK_HASH,
            timestamp: numberToHex(STATE_BLOCK_TIMESTAMP),
          });
        case 'eth_getCode':
          return rpc('0x6000');
        case 'eth_simulateV1':
          if (simulateFails) {
            return Response.json({
              jsonrpc: '2.0',
              id: 1,
              error: { code: -32601, message: 'method not found' },
            });
          }
          return rpc([
            {
              number: numberToHex(STATE_BLOCK),
              hash: STATE_BLOCK_HASH,
              timestamp: numberToHex(STATE_BLOCK_TIMESTAMP),
              calls: [
                {
                  status: '0x1',
                  gasUsed: '0x5208',
                  returnData: '0x',
                  logs,
                },
              ],
            },
          ]);
        default:
          throw new Error(`Unexpected RPC method ${body.method}`);
      }
    }),
  );
};

const call = (entry: 'lever' | 'delever' | 'close', swapData: Hex): SimulationTransaction => ({
  from: OWNER,
  to: TEST_ZERO_EX_LEVERAGE_BUNDLE,
  data: encodeZeroExLeverageCall(entry, swapData),
});

const lever = (operator: Address): SimulationTransaction =>
  call('lever', encodeZeroExExec(operator, { settlerData: encodeZeroExSettlerExecute() }));

/** AllowanceHolder exec of a real 0x quote for Base block 63062145 (USDC to 1 WETH), recorded in morpho-sdk's fixtures. */
const RECORDED_BASE_EXEC: Hex =
  '0x2213bc0b000000000000000000000000103502909141f7025a94b7b99a276dcd128e21a8000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda029130000000000000000000000000000000000000000000000000000000063fcc115000000000000000000000000103502909141f7025a94b7b99a276dcd128e21a800000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000007c41fff991f000000000000000000000000111111111111111111111111111111111111111100000000000000000000000042000000000000000000000000000000000000060000000000000000000000000000000000000000000000000de0b6b3a764000000000000000000000000000000000000000000000000000000000000000000a02685d2664a2b9d37d09245c70000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000001e000000000000000000000000000000000000000000000000000000000000002c00000000000000000000000000000000000000000000000000000000000000320000000000000000000000000000000000000000000000000000000000000046000000000000000000000000000000000000000000000000000000000000005a000000000000000000000000000000000000000000000000000000000000000e4c1fb425e000000000000000000000000103502909141f7025a94b7b99a276dcd128e21a8000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda029130000000000000000000000000000000000000000000000000000000063fcc1150000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006b09c7e000000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000a4b6eb3931000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda0291300000000000000000000000000000000000000000000000000000000000f42403c3d7b1b3f1024a4538562b741644a05e9d3efa556ce70f6d98adcd507b3718800000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000024131ad428000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010438c9c147000000000000000000000000420000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000f42400000000000000000000000004200000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000a000000000000000000000000000000000000000000000000000000000000000242e1a7d4d000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000104d47868c9000000000000000000000000eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee00000000000000000000000000000000000000000000000000000000000f42400000000000000000000000006a6951db3bb99f76a8ccb9f8a8399b613666298b00000000000000000000000000000000000000000000000000005af3107a4000000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000012438c9c147000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda0291300000000000000000000000000000000000000000000000000000000000f4240000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913000000000000000000000000000000000000000000000000000000000000002400000000000000000000000000000000000000000000000000000000000000a00000000000000000000000000000000000000000000000000000000000000044a9059cbb00000000000000000000000011111111111111111111111111111111111111110000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
const RECORDED_BASE_SETTLER: Address = '0x103502909141F7025a94b7b99A276dCD128e21a8';

const noSwap: SimulationTransaction = {
  from: OWNER,
  to: TEST_ZERO_EX_LEVERAGE_BUNDLE,
  data: '0x12345678',
};

const run = (transaction: SimulationTransaction) =>
  simulate(simulationClientFor('https://rpc.example', ChainId.BaseMainnet), {
    limits: 'none',
    transactions: [transaction],
  });

const unverified = (report: Awaited<ReturnType<typeof run>>) =>
  report.warnings.flatMap((warning) =>
    warning.code === 'ZERO_EX_SETTLER_UNVERIFIED'
      ? [
          {
            reason: warning.reason,
            txIdx: warning.txIdx,
            operator: warning.operator,
            target: warning.target,
          },
        ]
      : [],
  );

beforeAll(() => {
  registerTestZeroExLeverageBundle(ChainId.BaseMainnet);
});
beforeEach(() => {
  hooks.execute = undefined;
  methods.length = 0;
  registryBlocks.length = 0;
  oracleBlocks.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe.sequential('simulate: 0x Settler check', () => {
  test('default: reads the registry at the pinned block and simulates a swap through the current Settler without a warning', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
    const report = await run(lever(CURRENT));
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
    expect(methods).toEqual([
      'eth_getBlockByNumber',
      'eth_getCode',
      'eth_call',
      'eth_call',
      'eth_simulateV1',
    ]);
    expect(registryBlocks).toEqual([
      { blockHash: STATE_BLOCK_HASH, requireCanonical: true },
      { blockHash: STATE_BLOCK_HASH, requireCanonical: true },
    ]);
    expect(oracleBlocks).toEqual([{ blockHash: STATE_BLOCK_HASH, requireCanonical: true }]);
  });

  test('behavior: accepts the previous Settler during a rotation', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
    const report = await run(lever(PREVIOUS));
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
  });

  test('behavior: a real recorded 0x route through the current Settler passes with no warning', async () => {
    stubChain({ ownerOf: RECORDED_BASE_SETTLER, prev: PREVIOUS });
    const report = await run(call('lever', RECORDED_BASE_EXEC));
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
    expect(methods).toContain('eth_simulateV1');
  });

  test('behavior: a transaction without a leverage swap reads no registry', async () => {
    stubChain({ ownerOf: 'revert', prev: 'revert' });
    const report = await run(noSwap);
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
    expect(methods).not.toContain('eth_call');
  });

  test.each([
    {
      reason: 'paused',
      answers: { ownerOf: 'revert', prev: PREVIOUS },
      operator: CURRENT,
      verification: { retention: 'checked' },
    },
    {
      reason: 'registryUnreadable',
      answers: { ownerOf: 'empty', prev: 'empty' },
      operator: CURRENT,
      verification: undefined,
    },
    {
      reason: 'notOfficial',
      answers: { ownerOf: CURRENT, prev: PREVIOUS },
      operator: OWNER,
      verification: { retention: 'checked' },
    },
  ] as const)(
    'behavior: warns $reason and still simulates',
    async ({ reason, answers, operator, verification }) => {
      stubChain(answers);
      const report = await run(lever(operator));
      expect(report.ok).toBe(true);
      expect(unverified(report)).toEqual([{ reason, txIdx: 0, operator, target: operator }]);
      expect(report.verification).toEqual(verification);
      expect(methods).toContain('eth_simulateV1');
    },
  );

  test('behavior: a Settler warning does not stop retention from failing the report', async () => {
    stubChain(
      { ownerOf: 'revert', prev: PREVIOUS },
      { logs: [transferTo(TEST_ZERO_EX_LEVERAGE_BUNDLE)] },
    );
    const report = await run(lever(CURRENT));
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toBeInstanceOf(BlacklistViolationError);
    expect(unverified(report)).toEqual([
      { reason: 'paused', txIdx: 0, operator: CURRENT, target: CURRENT },
    ]);
  });

  test.each([
    {
      label: 'AllowanceHolder',
      holder: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      operator: CURRENT,
    },
    { label: 'the current Settler', holder: CURRENT, operator: CURRENT },
    { label: 'the previous Settler', holder: PREVIOUS, operator: CURRENT },
    {
      label: 'the Settler the swap calls',
      holder: OTHER_SETTLER,
      operator: OTHER_SETTLER,
    },
  ] as const)('behavior: tokens left on $label fail retention', async ({ holder, operator }) => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS }, { logs: [transferTo(holder)] });
    const report = await run(lever(operator));
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.failures).toHaveLength(1);
    const [failure] = report.failures;
    expect(failure).toBeInstanceOf(BlacklistViolationError);
    expect((failure as BlacklistViolationError).assetChanges).toEqual([
      { address: getAddress(holder), token: TOKEN, netRetained: 1_000n },
    ]);
  });

  test('behavior: tokens left on the current Settler fail retention when only prev(2) is unreadable', async () => {
    stubChain({ ownerOf: CURRENT, prev: 'empty' }, { logs: [transferTo(CURRENT)] });
    const report = await run(lever(OTHER_SETTLER));
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.failures).toHaveLength(1);
    const [failure] = report.failures;
    expect(failure).toBeInstanceOf(BlacklistViolationError);
    expect((failure as BlacklistViolationError).assetChanges).toEqual([
      { address: getAddress(CURRENT), token: TOKEN, netRetained: 1_000n },
    ]);
    expect(unverified(report)).toMatchObject([{ reason: 'registryUnreadable' }]);
  });

  test('behavior: without a swap, AllowanceHolder is not a retention intermediary', async () => {
    stubChain(
      { ownerOf: 'revert', prev: 'revert' },
      { logs: [transferTo(ZERO_EX_ALLOWANCE_HOLDER_ADDRESS)] },
    );
    const report = await run(noSwap);
    expect(report.ok).toBe(true);
    expect(report.verification).toEqual({ retention: 'checked' });
  });

  test('behavior: warns operatorTargetMismatch and still simulates', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
    const report = await run(
      call(
        'delever',
        encodeZeroExExec(CURRENT, {
          target: PREVIOUS,
          settlerData: encodeZeroExSettlerExecute(),
        }),
      ),
    );
    expect(report.ok).toBe(true);
    expect(unverified(report)).toEqual([
      {
        reason: 'operatorTargetMismatch',
        txIdx: 0,
        operator: CURRENT,
        target: PREVIOUS,
      },
    ]);
    expect(methods).toContain('eth_simulateV1');
  });

  test('behavior: warns settlerUndecodable, still reads the registry and simulates', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
    const report = await run(
      call('lever', encodeZeroExExec(CURRENT, { settlerData: '0xdeadbeef' })),
    );
    expect(report.ok).toBe(true);
    expect(unverified(report)).toEqual([
      {
        reason: 'settlerUndecodable',
        txIdx: 0,
        operator: CURRENT,
        target: CURRENT,
      },
    ]);
    expect(methods.filter((method) => method === 'eth_call')).toHaveLength(2);
    expect(methods).toContain('eth_simulateV1');
  });

  test('behavior: a Lever whose selector is uppercase hex is checked', async () => {
    stubChain({ ownerOf: 'revert', prev: PREVIOUS });
    const { data } = lever(CURRENT);
    const report = await run({
      ...lever(CURRENT),
      data: `0x${data.slice(2).toUpperCase()}`,
    });
    expect(unverified(report)).toMatchObject([{ reason: 'paused' }]);
    expect(methods).toContain('eth_simulateV1');
  });

  test('behavior: a Close carrying a swap is checked whatever the debt', async () => {
    stubChain({ ownerOf: 'revert', prev: 'revert' });
    const withSwap = await run(
      call(
        'close',
        encodeZeroExExec(CURRENT, {
          settlerData: encodeZeroExSettlerExecute(),
        }),
      ),
    );
    expect(unverified(withSwap)).toMatchObject([{ reason: 'paused' }]);
  });

  test.each([
    ['lever', '0x'],
    ['delever', '0x'],
    ['delever', '0xdeadbeef'],
    ['close', '0x'],
  ] as const)(
    'behavior: a %s with swapData %s warns malformedSwapData, still reads the registry and simulates',
    async (entry, swapData) => {
      stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
      const report = await run(call(entry, swapData));
      expect(report.ok).toBe(true);
      expect(unverified(report)).toEqual([
        { reason: 'malformedSwapData', txIdx: 0, operator: null, target: null },
      ]);
      expect(report.verification).toBeUndefined();
      expect(registryBlocks).toHaveLength(2);
      expect(methods).toContain('eth_simulateV1');
    },
  );

  test('behavior: tokens left on a registry Settler fail retention when the swapData does not decode', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS }, { logs: [transferTo(CURRENT)] });
    const report = await run(call('lever', '0xdeadbeef'));
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.failures).toHaveLength(1);
    const [failure] = report.failures;
    expect(failure).toBeInstanceOf(BlacklistViolationError);
    expect((failure as BlacklistViolationError).assetChanges).toEqual([
      { address: getAddress(CURRENT), token: TOKEN, netRetained: 1_000n },
    ]);
    expect(unverified(report)).toMatchObject([{ reason: 'malformedSwapData' }]);
  });

  test('behavior: Settler warnings stay on the report when eth_simulateV1 then fails', async () => {
    stubChain({ ownerOf: 'revert', prev: PREVIOUS }, { simulateFails: true });
    const report = await run(lever(CURRENT));
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toBeInstanceOf(RpcTransportError);
    expect(unverified(report)).toEqual([
      { reason: 'paused', txIdx: 0, operator: CURRENT, target: CURRENT },
    ]);
  });

  test('behavior: a failing registry read keeps the warnings the calldata alone gives', async () => {
    stubChain({ ownerOf: CURRENT, prev: 'internalError' });
    const report = await run(
      call(
        'lever',
        encodeZeroExExec(CURRENT, {
          target: PREVIOUS,
          settlerData: encodeZeroExSettlerExecute(),
        }),
      ),
    );
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toBeInstanceOf(RpcTransportError);
    expect(unverified(report)).toEqual([
      {
        reason: 'operatorTargetMismatch',
        txIdx: 0,
        operator: CURRENT,
        target: PREVIOUS,
      },
    ]);
    expect(methods).not.toContain('eth_simulateV1');
  });

  test('behavior: Settler warnings stay on the report when verification finds a user call missing', async () => {
    stubChain({ ownerOf: 'revert', prev: PREVIOUS });
    hooks.execute = 'dropUserCall';
    const report = await run(lever(CURRENT));
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toBeInstanceOf(InvalidSimulationResponseError);
    expect(report.failures[0]?.message).toContain(
      'Execution returned 0 user call result(s) for 1 transaction(s)',
    );
    expect(unverified(report)).toEqual([
      { reason: 'paused', txIdx: 0, operator: CURRENT, target: CURRENT },
    ]);
  });

  test('error: UnexpectedSimulationError when execution then fails unexpectedly, even with Settler warnings', async () => {
    stubChain({ ownerOf: 'revert', prev: PREVIOUS });
    hooks.execute = 'throw';
    await expect(run(lever(CURRENT))).rejects.toBeInstanceOf(UnexpectedSimulationError);
  });

  test.each([
    ['prev(2)', { ownerOf: CURRENT, prev: 'internalError' }],
    ['ownerOf(2)', { ownerOf: 'internalError', prev: PREVIOUS }],
  ] as const)(
    'error: RpcTransportError when %s fails with a JSON-RPC internal error, before eth_simulateV1',
    async (_, answers) => {
      stubChain(answers);
      const report = await run(lever(CURRENT));
      expect(report.ok).toBe(false);
      if (report.ok) return;
      expect(report.failures).toHaveLength(1);
      expect(report.failures[0]).toBeInstanceOf(RpcTransportError);
      expect(methods).not.toContain('eth_simulateV1');
    },
  );
});

/** A Lever through the current Settler buying 100 collateral for at most `maxSwapIn` loan assets. */
const priced = (maxSwapIn: bigint): SimulationTransaction => ({
  from: OWNER,
  to: TEST_ZERO_EX_LEVERAGE_BUNDLE,
  data: encodeZeroExLever({
    swapData: encodeZeroExExec(CURRENT, {
      settlerData: encodeZeroExSettlerExecute(),
    }),
    minCollateralToBuy: 100n,
    maxBorrowAssets: maxSwapIn,
  }),
});

describe.sequential('simulate: Lever oracle deviation', () => {
  test('default: a Lever exactly 15% above the oracle at the pinned block simulates', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
    const report = await run(priced(115n));
    expect(report.ok).toBe(true);
    expect(oracleBlocks).toEqual([{ blockHash: STATE_BLOCK_HASH, requireCanonical: true }]);
  });

  test('[INV-16] error: LeverageOracleDeviationError before eth_simulateV1 when the Lever is more than 15% above the oracle, keeping Settler warnings', async () => {
    stubChain({ ownerOf: 'revert', prev: 'revert' });
    const report = await run(priced(116n));
    expect(report.ok).toBe(false);
    expect(report.ok ? [] : report.failures).toEqual([expect.any(LeverageOracleDeviationError)]);
    expect(report.ok ? undefined : report.failures[0]).toMatchObject({
      transactionIndex: 0,
      oraclePrice: TEST_LEVER_ORACLE_PRICE,
    });
    expect(unverified(report)).toMatchObject([{ reason: 'paused' }]);
    expect(methods).not.toContain('eth_simulateV1');
  });

  test.each(['revert', 'empty'] as const)(
    'error: LeverageOraclePriceUnavailableError when the oracle answers %s',
    async (oraclePrice) => {
      stubChain({ ownerOf: CURRENT, prev: PREVIOUS }, { oraclePrice });
      const report = await run(priced(100n));
      expect(report.ok ? [] : report.failures).toEqual([
        expect.any(LeverageOraclePriceUnavailableError),
      ]);
      expect(methods).not.toContain('eth_simulateV1');
    },
  );

  test('error: RpcTransportError when the oracle read fails', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS }, { oraclePrice: 'fail' });
    const report = await run(priced(100n));
    expect(report.ok ? [] : report.failures).toEqual([expect.any(RpcTransportError)]);
    expect(methods).not.toContain('eth_simulateV1');
  });

  test('behavior: a failed oracle read keeps the Settler warning the registry already returned', async () => {
    stubChain({ ownerOf: 'revert', prev: 'revert' }, { oraclePrice: 'fail' });
    const report = await run(priced(100n));
    expect(report.ok ? [] : report.failures).toEqual([expect.any(RpcTransportError)]);
    expect(unverified(report)).toMatchObject([{ reason: 'paused' }]);
  });

  test('error: SimulationValidationError when the Lever signs no collateral to buy', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
    const report = await run({
      ...priced(100n),
      data: encodeZeroExLever({ swapData: '0x', minCollateralToBuy: 0n }),
    });
    expect(report.ok ? [] : report.failures).toEqual([expect.any(SimulationValidationError)]);
    expect(oracleBlocks).toEqual([]);
  });
});

/** A Delever or a Close through the current Settler selling at most 100 collateral for at least `minLoan`. */
const exit = (entry: 'delever' | 'close', minLoan: bigint): SimulationTransaction => ({
  from: OWNER,
  to: TEST_ZERO_EX_LEVERAGE_BUNDLE,
  data: encodeZeroExLeverageExit({
    entry,
    swapData: encodeZeroExExec(CURRENT, { settlerData: encodeZeroExSettlerExecute() }),
    maxCollateral: 100n,
    minLoan,
  }),
});

const deviations = (report: Awaited<ReturnType<typeof run>>) =>
  report.warnings.filter((warning) => warning.code === 'LEVERAGE_EXIT_ORACLE_DEVIATION');

describe.sequential('simulate: Delever and Close oracle deviation warning', () => {
  test.each(['delever', 'close'] as const)(
    'default: a %s exactly 15% below the oracle at the pinned block simulates without a warning',
    async (entry) => {
      stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
      const report = await run(exit(entry, 85n));
      expect(report.ok).toBe(true);
      expect(report.warnings).toEqual([]);
      expect(oracleBlocks).toEqual([{ blockHash: STATE_BLOCK_HASH, requireCanonical: true }]);
    },
  );

  test.each(['delever', 'close'] as const)(
    'behavior: a %s more than 15% below the oracle still simulates, with a LEVERAGE_EXIT_ORACLE_DEVIATION warning',
    async (entry) => {
      stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
      const report = await run(exit(entry, 84n));
      expect(report.ok).toBe(true);
      expect(methods).toContain('eth_simulateV1');
      expect(report.warnings).toEqual([
        {
          severity: 'warn',
          code: 'LEVERAGE_EXIT_ORACLE_DEVIATION',
          chainId: ChainId.BaseMainnet,
          message: expect.any(String),
          operation: entry,
          txIdx: 0,
          oracle: getAddress(TEST_LEVER_ORACLE),
          worstPrice: (84n * TEST_LEVER_ORACLE_PRICE) / 100n,
          oraclePrice: TEST_LEVER_ORACLE_PRICE,
          deviation: 160_000_000_000_000_000n,
          threshold: LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING,
        },
      ]);
      expect(Object.isFrozen(report.warnings[0])).toBe(true);
    },
  );

  test.each(['revert', 'empty'] as const)(
    'behavior: a Delever whose oracle answers %s still simulates, with a warning carrying no deviation',
    async (oraclePrice) => {
      stubChain({ ownerOf: CURRENT, prev: PREVIOUS }, { oraclePrice });
      const report = await run(exit('delever', 100n));
      expect(report.ok).toBe(true);
      expect(deviations(report)).toMatchObject([
        { operation: 'delever', worstPrice: null, oraclePrice: null, deviation: null },
      ]);
    },
  );

  test('behavior: the deviation warning follows the Settler warnings, and both stay when eth_simulateV1 fails', async () => {
    stubChain({ ownerOf: 'revert', prev: 'revert' }, { simulateFails: true });
    const report = await run(exit('close', 50n));
    expect(report.ok).toBe(false);
    expect(report.warnings.map(({ code }) => code)).toEqual([
      'ZERO_EX_SETTLER_UNVERIFIED',
      'LEVERAGE_EXIT_ORACLE_DEVIATION',
    ]);
  });

  test('error: RpcTransportError when the oracle read of a Delever fails', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS }, { oraclePrice: 'fail' });
    const report = await run(exit('delever', 100n));
    expect(report.ok ? [] : report.failures).toEqual([expect.any(RpcTransportError)]);
    expect(methods).not.toContain('eth_simulateV1');
  });

  test('behavior: an oracle read that fails in transport keeps the warning of an exit that signs no collateral', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS }, { oraclePrice: 'fail' });
    const unpriceable: SimulationTransaction = {
      from: OWNER,
      to: TEST_ZERO_EX_LEVERAGE_BUNDLE,
      data: encodeZeroExLeverageExit({
        entry: 'close',
        swapData: encodeZeroExExec(CURRENT, { settlerData: encodeZeroExSettlerExecute() }),
        maxCollateral: 0n,
        minLoan: 100n,
      }),
    };
    const report = await simulate(simulationClientFor('https://rpc.example', ChainId.BaseMainnet), {
      limits: 'none',
      transactions: [exit('delever', 100n), unpriceable],
    });
    expect(report.ok ? [] : report.failures).toEqual([expect.any(RpcTransportError)]);
    expect(methods).not.toContain('eth_simulateV1');
    expect(deviations(report)).toMatchObject([
      { operation: 'close', txIdx: 1, worstPrice: null, oraclePrice: null, deviation: null },
    ]);
  });

  test('behavior: a registry read that fails in transport keeps the warning of an exit already priced', async () => {
    stubChain({ ownerOf: 'fail', prev: PREVIOUS });
    const report = await run(exit('delever', 84n));
    expect(report.ok ? [] : report.failures).toEqual([expect.any(RpcTransportError)]);
    expect(methods).not.toContain('eth_simulateV1');
    expect(deviations(report)).toMatchObject([
      { operation: 'delever', txIdx: 0, deviation: 160_000_000_000_000_000n },
    ]);
  });

  test.each([
    { pending: 'oracle', codes: ['ZERO_EX_SETTLER_UNVERIFIED'] },
    { pending: 'registry', codes: ['LEVERAGE_EXIT_ORACLE_DEVIATION'] },
  ] as const)(
    'behavior: a deadline reached while the $pending read is pending keeps the warnings of the read that finished',
    async ({ pending, codes }) => {
      stubChain({ ownerOf: 'revert', prev: PREVIOUS });
      const answered = vi.mocked(fetch).getMockImplementation()!;
      const priceSelector = toFunctionSelector('function price() view returns (uint256)');
      vi.mocked(fetch).mockImplementation((input, init) => {
        const body = JSON.parse(String(init?.body)) as {
          method: string;
          params?: readonly [{ data?: Hex }];
        };
        const isOracle = body.params?.[0]?.data?.startsWith(priceSelector) === true;
        return body.method === 'eth_call' && isOracle === (pending === 'oracle')
          ? new Promise<Response>(() => {})
          : answered(input, init);
      });
      const report = await simulate(
        simulationClientFor('https://rpc.example', ChainId.BaseMainnet),
        { limits: 'none', transactions: [exit('delever', 84n)] },
        { timeoutMs: 200 },
      );
      expect(report.ok ? [] : report.failures).toEqual([expect.any(RpcTransportError)]);
      expect(methods).not.toContain('eth_simulateV1');
      expect(report.warnings.map(({ code }) => code)).toEqual(codes);
    },
  );

  test('behavior: a Midnight take that does not decode keeps the warning of an exit already priced', async () => {
    stubChain({ ownerOf: CURRENT, prev: PREVIOUS });
    const malformedTake: SimulationTransaction = {
      from: OWNER,
      to: getChainAddress(ChainId.BaseMainnet, 'midnightBundlesV2'),
      data: toFunctionSelector(
        getAbiItem({
          abi: midnightBundlesV2Abi,
          name: 'midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral',
        }),
      ),
    };
    const report = await simulate(simulationClientFor('https://rpc.example', ChainId.BaseMainnet), {
      limits: 'none',
      transactions: [exit('delever', 84n), malformedTake],
    });
    expect(report.ok ? [] : report.failures).toEqual([expect.any(SimulationValidationError)]);
    expect(methods).not.toContain('eth_simulateV1');
    expect(deviations(report)).toMatchObject([
      { operation: 'delever', txIdx: 0, deviation: 160_000_000_000_000_000n },
    ]);
  });
});
