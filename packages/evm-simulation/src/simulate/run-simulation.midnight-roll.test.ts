import { ChainId, getChainAddress, getChainAddresses, MarketUtils } from '@morpho-org/blue-sdk';
import {
  getMidnightRollBlueMarketParams,
  midnightBlueFallbackRollingRoll,
  midnightBlueFallbackRollingSetConfig,
  midnightSetIsAuthorized,
} from '@morpho-org/morpho-sdk';
import { blueAbi, midnightAbi, midnightBlueFallbackRollingAbi } from '@morpho-org/morpho-sdk/abis';
import { midnightEventsAbi } from '@morpho-org/morpho-sdk/midnight/abis';
import {
  type Abi,
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  encodeFunctionResult,
  erc20Abi,
  getAbiItem,
  getAddress,
  type Hex,
  numberToHex,
  zeroAddress,
  maxUint256,
} from 'viem';
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { SimulationTransaction } from '../types.js';

import {
  simulate,
  toMidnightRollSimulationLimits,
  toSimulationLimits,
  UnsupportedChainError,
} from '../index.js';
import { simulationClientFor } from '../test-helpers/index.js';

const CHAIN_ID = ChainId.BaseMainnet;
const { blue: MORPHO, midnight: MIDNIGHT } = getChainAddresses(CHAIN_ID) as {
  blue: Address;
  midnight: Address;
};
const ROLLING = getChainAddress(CHAIN_ID, 'blueFallbackRolling');
const OWNER = getAddress('0x111111111111111111111111111111111111abCD');
const LOAN = getAddress('0x00000000000000000000000000000000000000A1');
const COLLATERAL = getAddress('0x00000000000000000000000000000000000000C1');
const ORACLE = getAddress('0x00000000000000000000000000000000000000D1');
const STATE_BLOCK = 30_000_000n;
const STATE_BLOCK_HASH: Hex = `0x${'ab'.repeat(32)}`;
const MARKET = {
  chainId: BigInt(CHAIN_ID),
  midnight: MIDNIGHT,
  loanToken: LOAN,
  collateralParams: [
    { token: COLLATERAL, lltv: 860_000_000_000_000_000n, liquidationCursor: 0n, oracle: ORACLE },
  ],
  maturity: 2_000_000_000n,
  rcfThreshold: 0n,
  enterGate: zeroAddress,
  liquidatorGate: zeroAddress,
} as const;
const CONFIG = {
  start: 1_799_999_880n,
  end: 1_800_000_780n,
  incentiveAtStart: 0n,
  incentiveAtEnd: 0n,
  minRollableAssets: maxUint256,
};
const ROLL = midnightBlueFallbackRollingRoll({
  chainId: CHAIN_ID,
  midnightMarket: MARKET,
  blueMarketParams: getMidnightRollBlueMarketParams({
    chainId: CHAIN_ID,
    market: MARKET,
    collateralIndex: 0n,
  }),
  user: OWNER,
  config: CONFIG,
  assets: 1_000n,
});
const SET_CONFIG = midnightBlueFallbackRollingSetConfig({
  chainId: CHAIN_ID,
  user: OWNER,
  midnightMarket: ROLL.action.args.midnightMarket,
  blueMarket: ROLL.action.args.blueMarket,
  config: CONFIG,
  enabled: true,
});
const ROLL_BLUE_PARAMS = {
  loanToken: LOAN,
  collateralToken: COLLATERAL,
  oracle: ORACLE,
  irm: getChainAddress(CHAIN_ID, 'adaptiveCurveIrm'),
  lltv: 860_000_000_000_000_000n,
} as const;
const MIDNIGHT_ID = ROLL.action.args.midnightMarket;
const BLUE_ID = ROLL.action.args.blueMarket;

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
const transfer = (token: Address, from: Address, to: Address, value: bigint) =>
  eventLog({ abi: erc20Abi, eventName: 'Transfer', args: { from, to, value }, address: token });

const rollLogs = ({ borrowed = 1_000n }: { readonly borrowed?: bigint } = {}) => [
  eventLog({
    abi: blueAbi,
    eventName: 'SupplyCollateral',
    args: { id: BLUE_ID, caller: ROLLING, onBehalf: OWNER, assets: 3_000n },
    address: MORPHO,
  }),
  eventLog({
    abi: blueAbi,
    eventName: 'Borrow',
    args: {
      id: BLUE_ID,
      caller: ROLLING,
      onBehalf: OWNER,
      receiver: ROLLING,
      assets: borrowed,
      shares: borrowed,
    },
    address: MORPHO,
  }),
  transfer(LOAN, MORPHO, ROLLING, borrowed),
  transfer(LOAN, ROLLING, MIDNIGHT, 1_000n),
  eventLog({
    abi: midnightEventsAbi,
    eventName: 'WithdrawCollateral',
    args: {
      caller: ROLLING,
      id_: MIDNIGHT_ID,
      collateral: COLLATERAL,
      assets: 3_000n,
      onBehalf: OWNER,
      receiver: ROLLING,
    },
    address: MIDNIGHT,
  }),
  transfer(COLLATERAL, MIDNIGHT, ROLLING, 3_000n),
  transfer(COLLATERAL, ROLLING, MORPHO, 3_000n),
];

const authorizationLogs = [
  eventLog({
    abi: midnightEventsAbi,
    eventName: 'SetIsAuthorized',
    args: { caller: OWNER, authorized: ROLLING, newIsAuthorized: true, onBehalf: OWNER },
    address: MIDNIGHT,
  }),
  eventLog({
    abi: blueAbi,
    eventName: 'SetAuthorization',
    args: { caller: OWNER, authorizer: OWNER, authorized: ROLLING, newIsAuthorized: true },
    address: MORPHO,
  }),
];

const midnightAuthorization = midnightSetIsAuthorized({
  chainId: CHAIN_ID,
  onBehalf: OWNER,
  authorized: ROLLING,
  isAuthorized: true,
});
const blueAuthorization = {
  to: MORPHO,
  value: 0n,
  data: encodeFunctionData({
    abi: blueAbi,
    functionName: 'setAuthorization',
    args: [ROLLING, true],
  }),
  action: {
    type: 'blueAuthorization',
    args: { authorized: ROLLING, isAuthorized: true },
  },
} as const;
const authorizationLogsByTarget = {
  [MIDNIGHT.toLowerCase()]: [authorizationLogs[0]],
  [MORPHO.toLowerCase()]: [authorizationLogs[1]],
};

const selector = (data: Hex) => data.slice(0, 10);
const DEBT = selector(
  encodeFunctionData({ abi: midnightAbi, functionName: 'debt', args: [MIDNIGHT_ID, OWNER] }),
);
const COLLATERAL_READ = selector(
  encodeFunctionData({
    abi: midnightAbi,
    functionName: 'collateral',
    args: [MIDNIGHT_ID, OWNER, 0n],
  }),
);
const POSITION = getAbiItem({ abi: blueAbi, name: 'position' });

const stubChain = ({
  after = { debt: 0n, collateral: 0n, position: [0n, 1_000n, 3_000n] as const },
  logsByTarget = {},
  logsBySelector = {},
  omitLogsFor,
}: {
  readonly omitLogsFor?: Address;
  readonly logsBySelector?: Readonly<Record<string, readonly unknown[]>>;
  readonly after?: {
    readonly debt: bigint;
    readonly collateral: bigint;
    readonly position: readonly [bigint, bigint, bigint];
  };
  readonly logsByTarget?: Readonly<Record<string, readonly unknown[]>>;
} = {}) => {
  const methods: string[] = [];
  const logs: Record<string, readonly unknown[]> = {
    [ROLLING.toLowerCase()]: rollLogs(),
    ...logsByTarget,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { method: string; params?: unknown[] };
      methods.push(body.method);
      const rpc = (result: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result });
      if (body.method === 'eth_getBlockByNumber') {
        return rpc({ number: numberToHex(STATE_BLOCK), hash: STATE_BLOCK_HASH, timestamp: '0x1' });
      }
      if (body.method === 'eth_getCode') {
        return rpc('0x6000');
      }
      const [{ blockStateCalls }] = body.params as [
        { blockStateCalls: [{ calls: { from: Address; to: Address; data: Hex }[] }] },
      ];
      let executed = false;
      return rpc([
        {
          number: numberToHex(STATE_BLOCK + 1n),
          hash: `0x${'cd'.repeat(32)}`,
          parentHash: STATE_BLOCK_HASH,
          timestamp: '0x2',
          calls: blockStateCalls[0].calls.map((call) => {
            if (omitLogsFor !== undefined && call.to.toLowerCase() === omitLogsFor.toLowerCase()) {
              return { status: '0x1', gasUsed: '0x5208', returnData: '0x' };
            }
            const uint = (value: bigint) => encodeAbiParameters([{ type: 'uint256' }], [value]);
            let returnData: Hex = '0x';
            const callLogs = logsBySelector[selector(call.data)] ?? logs[call.to.toLowerCase()];
            if (
              callLogs !== undefined &&
              call.from.toLowerCase() === OWNER.toLowerCase() &&
              !call.data.startsWith(DEBT) &&
              !call.data.startsWith(COLLATERAL_READ)
            ) {
              if (call.to.toLowerCase() === ROLLING.toLowerCase()) {
                executed = true;
              }
              return { status: '0x1', gasUsed: '0x5208', returnData, logs: [...callLogs] };
            }
            if (call.data.startsWith(DEBT)) {
              returnData = uint(executed ? after.debt : 1_000n);
            } else if (call.data.startsWith(COLLATERAL_READ)) {
              returnData = uint(executed ? after.collateral : 3_000n);
            } else if (
              call.data.startsWith(
                selector(encodeFunctionData({ abi: [POSITION], args: [BLUE_ID, OWNER] })),
              )
            ) {
              returnData = encodeFunctionResult({
                abi: [POSITION],
                result: executed ? after.position : [0n, 0n, 0n],
              });
            }
            return { status: '0x1', gasUsed: '0x5208', returnData, logs: [] };
          }),
        },
      ]);
    }),
  );
  return methods;
};

const rollTx: SimulationTransaction = { from: OWNER, to: ROLL.to, data: ROLL.data };
const run = (
  transactions: readonly SimulationTransaction[] = [rollTx],
  chainId: number = CHAIN_ID,
) =>
  simulate(simulationClientFor('https://rpc.example', chainId), {
    limits: toMidnightRollSimulationLimits(ROLL.action, { owner: OWNER }),
    transactions,
  });

const failures = (report: Awaited<ReturnType<typeof run>>) =>
  report.ok
    ? []
    : report.failures.map((failure) => ({
        code: failure.code,
        ...('reason' in failure && { reason: failure.reason }),
        ...('field' in failure && { field: failure.field }),
      }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.sequential('simulate: midnightBlueFallbackRollingRoll', () => {
  test('default: a full roll within its limit passes without warnings', async () => {
    stubChain();
    const report = await run();
    expect(failures(report)).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.ok && report.result.verification.operations).toEqual([
      {
        checkedLimits: { quote: {}, slippageTolerance: 0n },
        operation: 'midnightBlueFallbackRollingRoll',
        marketId: MIDNIGHT_ID,
        blueMarketId: BLUE_ID,
        collateralIndex: 0n,
        account: OWNER,
        receiver: OWNER,
      },
    ]);
    expect(report.ok && report.result.verification.limits).toEqual({
      operations: [
        {
          ...toMidnightRollSimulationLimits(ROLL.action, { owner: OWNER }).operations[0],
          quote: {},
          slippageTolerance: 0n,
          transactionIndex: 0,
        },
      ],
    });
  });

  test('default: bundled Midnight and Blue authorizations of BlueFallbackRolling are allowed', async () => {
    const midnightGrant: SimulationTransaction = { from: OWNER, to: MIDNIGHT, data: '0x01' };
    stubChain({ logsByTarget: { [MIDNIGHT.toLowerCase()]: authorizationLogs } });
    const report = await run([midnightGrant, rollTx]);
    expect(failures(report)).toEqual([]);
  });

  test('error: a debt left on Midnight fails the position check', async () => {
    stubChain({ after: { debt: 1n, collateral: 0n, position: [0n, 1_000n, 3_000n] } });
    expect(failures(await run())).toEqual([
      { code: 'MIDNIGHT_ROLL_MISMATCH', reason: 'position', field: 'debt' },
    ]);
  });

  test('warning: a sender token outflow is reported without blocking', async () => {
    stubChain({
      logsByTarget: {
        [ROLLING.toLowerCase()]: [...rollLogs(), transfer(LOAN, OWNER, ROLLING, 5n)],
      },
    });
    const report = await run();
    expect(failures(report)).toEqual([]);
    expect(report.warnings.map(({ code }) => code)).toEqual(['UNEXPECTED_TOKEN_TRANSFER']);
  });

  test('warning: a Blue borrow on another market is an undeclared position change', async () => {
    const otherMarket = MarketUtils.getMarketId({ ...ROLL_BLUE_PARAMS, lltv: 1n });
    stubChain({
      logsByTarget: {
        [ROLLING.toLowerCase()]: [
          ...rollLogs(),
          eventLog({
            abi: blueAbi,
            eventName: 'Borrow',
            args: {
              id: otherMarket,
              caller: ROLLING,
              onBehalf: OWNER,
              receiver: ROLLING,
              assets: 1n,
              shares: 1n,
            },
            address: MORPHO,
          }),
        ],
      },
    });
    const report = await run();
    expect(failures(report)).toEqual([]);
    expect(report.warnings.map(({ code }) => code)).toEqual(['UNEXPECTED_POSITION_CHANGE']);
  });

  test('error: a roll call to another contract fails before execution', async () => {
    const methods = stubChain();
    expect(failures(await run([{ ...rollTx, to: MIDNIGHT }]))).toEqual([
      { code: 'MIDNIGHT_ROLL_MISMATCH', reason: 'wrongTarget' },
    ]);
    expect(methods).not.toContain('eth_simulateV1');
  });

  test('error: a chain without BlueFallbackRolling is unsupported', async () => {
    const methods = stubChain();
    const report = await run([rollTx], ChainId.SonicMainnet);
    expect(report.ok ? [] : report.failures).toEqual([expect.any(UnsupportedChainError)]);
    expect(methods).toEqual([]);
  });
});

const ATTACKER_CONFIG = { ...CONFIG, end: CONFIG.end + 86_400n, incentiveAtEnd: 10n ** 17n };
const setConfigLog = (enabled: boolean, config: typeof CONFIG = CONFIG) =>
  eventLog({
    abi: midnightBlueFallbackRollingAbi,
    eventName: 'SetConfig',
    args: {
      caller: OWNER,
      user: OWNER,
      midnightId: MIDNIGHT_ID,
      blueId: BLUE_ID,
      ...config,
      enabled,
    },
    address: ROLLING,
  });

describe.sequential('simulate: undeclared BlueFallbackRolling configurations', () => {
  test('default: the roll-now configuration the roll limit carries passes', async () => {
    stubChain({ logsByTarget: { [ROLLING.toLowerCase()]: [setConfigLog(true), ...rollLogs()] } });
    expect(failures(await run())).toEqual([]);
  });

  test('default: the configuration registered in an earlier transaction of the bundle passes', async () => {
    stubChain({
      logsBySelector: {
        [selector(SET_CONFIG.data)]: [setConfigLog(true)],
        [selector(ROLL.data)]: rollLogs(),
      },
    });
    const setConfigTx = { from: OWNER, to: SET_CONFIG.to, data: SET_CONFIG.data };
    expect(failures(await run([setConfigTx, rollTx]))).toEqual([]);
  });

  test('default: a manual self-roll with both grants and setConfig passes one roll limit', async () => {
    stubChain({
      logsBySelector: {
        [selector(midnightAuthorization.data)]: [authorizationLogs[0]],
        [selector(blueAuthorization.data)]: [authorizationLogs[1]],
        [selector(SET_CONFIG.data)]: [setConfigLog(true)],
      },
    });
    const transactions = [midnightAuthorization, blueAuthorization, SET_CONFIG, ROLL].map(
      ({ to, data }) => ({ from: OWNER, to, data }),
    );
    const report = await run(transactions);
    expect(failures(report)).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  test('error: the roll limit configuration enabled after the roll fails', async () => {
    stubChain({
      logsBySelector: {
        [selector(SET_CONFIG.data)]: [setConfigLog(true)],
        [selector(ROLL.data)]: rollLogs(),
      },
    });
    const setConfigTx = { from: OWNER, to: SET_CONFIG.to, data: SET_CONFIG.data };
    expect(failures(await run([rollTx, setConfigTx]))).toContainEqual({
      code: 'UNEXPECTED_MIDNIGHT_ROLL_CONFIG',
    });
  });

  test('error: an extra enabled configuration in a roll bundle fails', async () => {
    stubChain({
      logsByTarget: {
        [ROLLING.toLowerCase()]: [...rollLogs(), setConfigLog(true, ATTACKER_CONFIG)],
      },
    });
    const report = await run();
    expect(failures(report)).toEqual([{ code: 'UNEXPECTED_MIDNIGHT_ROLL_CONFIG' }]);
    expect(report.ok ? [] : report.failures).toEqual([
      expect.objectContaining({
        user: OWNER,
        midnightMarket: MIDNIGHT_ID,
        blueMarket: BLUE_ID,
        transactionIndex: 0,
      }),
    ]);
  });

  test('behavior: an extra disabling configuration passes', async () => {
    stubChain({
      logsByTarget: {
        [ROLLING.toLowerCase()]: [...rollLogs(), setConfigLog(false, ATTACKER_CONFIG)],
      },
    });
    expect(failures(await run())).toEqual([]);
  });

  test('error: an extra enabled configuration next to a declared setConfig effect fails', async () => {
    stubChain({
      logsByTarget: {
        [ROLLING.toLowerCase()]: [setConfigLog(true), setConfigLog(true, ATTACKER_CONFIG)],
      },
    });
    const report = await simulate(simulationClientFor('https://rpc.example', CHAIN_ID), {
      limits: toSimulationLimits(SET_CONFIG.action, { owner: OWNER }),
      transactions: [{ from: OWNER, to: SET_CONFIG.to, data: SET_CONFIG.data }],
    });
    expect(failures(report)).toEqual([{ code: 'UNEXPECTED_MIDNIGHT_ROLL_CONFIG' }]);
  });

  test('behavior: omitted logs for a direct BlueFallbackRolling call under limits "none" pass', async () => {
    stubChain({ omitLogsFor: ROLLING });
    const report = await simulate(simulationClientFor('https://rpc.example', CHAIN_ID), {
      limits: 'none',
      transactions: [{ from: OWNER, to: SET_CONFIG.to, data: SET_CONFIG.data }],
    });
    expect(failures(report)).toEqual([]);
  });

  test('behavior: omitted logs for a nested call under limits "none" are not roll-config failures', async () => {
    const batch = getAddress('0x00000000000000000000000000000000000000e1');
    stubChain({ omitLogsFor: batch });
    const report = await simulate(simulationClientFor('https://rpc.example', CHAIN_ID), {
      limits: 'none',
      transactions: [{ from: OWNER, to: batch, data: '0x01' }],
    });
    expect(failures(report)).toEqual([]);
  });

  test('behavior: explicit empty logs under limits "none" pass', async () => {
    const batch = getAddress('0x00000000000000000000000000000000000000e1');
    stubChain({ logsByTarget: { [batch.toLowerCase()]: [] } });
    const report = await simulate(simulationClientFor('https://rpc.example', CHAIN_ID), {
      limits: 'none',
      transactions: [{ from: OWNER, to: batch, data: '0x01' }],
    });
    expect(failures(report)).toEqual([]);
  });

  test('regression: a valid setConfig(true) under limits "none" passes', async () => {
    stubChain({ logsByTarget: { [ROLLING.toLowerCase()]: [setConfigLog(true)] } });
    const report = await simulate(simulationClientFor('https://rpc.example', CHAIN_ID), {
      limits: 'none',
      transactions: [{ from: OWNER, to: SET_CONFIG.to, data: SET_CONFIG.data }],
    });
    expect(failures(report)).toEqual([]);
  });

  test('regression: an undeclared activation under declared limits fails', async () => {
    stubChain({ logsByTarget: { [ROLLING.toLowerCase()]: [setConfigLog(true, ATTACKER_CONFIG)] } });
    const report = await simulate(simulationClientFor('https://rpc.example', CHAIN_ID), {
      limits: toSimulationLimits(SET_CONFIG.action, { owner: OWNER }),
      transactions: [{ from: OWNER, to: SET_CONFIG.to, data: SET_CONFIG.data }],
    });
    expect(failures(report)).toContainEqual({ code: 'UNEXPECTED_MIDNIGHT_ROLL_CONFIG' });
  });
});

describe.sequential('simulate: midnightBlueFallbackRollingSetConfig effect', () => {
  const runSetConfig = (chainId: number = CHAIN_ID) =>
    simulate(simulationClientFor('https://rpc.example', chainId), {
      limits: toSimulationLimits(SET_CONFIG.action, { owner: OWNER }),
      transactions: [{ from: OWNER, to: SET_CONFIG.to, data: SET_CONFIG.data }],
    });

  test('default: an enabling SetConfig event satisfies the effect', async () => {
    stubChain({ logsByTarget: { [ROLLING.toLowerCase()]: [setConfigLog(true)] } });
    expect(failures(await runSetConfig())).toEqual([]);
  });

  test('error: a disabling SetConfig event fails the effect', async () => {
    stubChain({ logsByTarget: { [ROLLING.toLowerCase()]: [setConfigLog(false)] } });
    expect(failures(await runSetConfig())).toEqual([{ code: 'SIMULATION_EFFECT_FAILED' }]);
  });

  test('error: a chain without BlueFallbackRolling is unsupported', async () => {
    const methods = stubChain();
    const report = await runSetConfig(ChainId.SonicMainnet);
    expect(report.ok ? [] : report.failures).toEqual([expect.any(UnsupportedChainError)]);
    expect(methods).toEqual([]);
  });
});

describe.sequential('simulate: enabling and disabling fallback rolling', () => {
  const AUTO_CONFIG = {
    start: 1_800_000_000n,
    end: MARKET.maturity,
    incentiveAtStart: 0n,
    incentiveAtEnd: 10n ** 16n,
    minRollableAssets: 2n ** 256n - 1n,
  };
  const setConfig = (enabled: boolean) =>
    midnightBlueFallbackRollingSetConfig({
      chainId: CHAIN_ID,
      user: OWNER,
      midnightMarket: MIDNIGHT_ID,
      blueMarket: BLUE_ID,
      config: AUTO_CONFIG,
      enabled,
    });
  const runBundle = (txs: readonly { to: Address; data: Hex; action: unknown }[]) =>
    simulate(simulationClientFor('https://rpc.example', CHAIN_ID), {
      limits: {
        operations: [],
        effects: txs.flatMap(
          (tx, txIdx) =>
            toSimulationLimits(tx.action as Parameters<typeof toSimulationLimits>[0], {
              owner: OWNER,
              txIdx,
            }).effects ?? [],
        ),
      },
      transactions: txs.map(({ to, data }) => ({ from: OWNER, to, data })),
    });
  const enableBundle = [midnightAuthorization, blueAuthorization, setConfig(true)];

  test('default: an enable bundle with both authorizations and an incentive passes', async () => {
    stubChain({
      logsByTarget: {
        ...authorizationLogsByTarget,
        [ROLLING.toLowerCase()]: [setConfigLog(true, AUTO_CONFIG)],
      },
    });
    const report = await runBundle(enableBundle);
    expect(failures(report)).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  test('default: a disable bundle passes', async () => {
    stubChain({ logsByTarget: { [ROLLING.toLowerCase()]: [setConfigLog(false, AUTO_CONFIG)] } });
    const report = await runBundle([setConfig(false)]);
    expect(failures(report)).toEqual([]);
    expect(report.warnings).toEqual([]);
  });

  test('error: an extra undeclared enabling configuration fails the enable bundle', async () => {
    stubChain({
      logsByTarget: {
        ...authorizationLogsByTarget,
        [ROLLING.toLowerCase()]: [
          setConfigLog(true, AUTO_CONFIG),
          setConfigLog(true, ATTACKER_CONFIG),
        ],
      },
    });
    expect(failures(await runBundle(enableBundle))).toEqual([
      { code: 'UNEXPECTED_MIDNIGHT_ROLL_CONFIG' },
    ]);
  });

  test('error: a disable effect does not accept an enabling event', async () => {
    stubChain({ logsByTarget: { [ROLLING.toLowerCase()]: [setConfigLog(true, AUTO_CONFIG)] } });
    expect(failures(await runBundle([setConfig(false)]))).toEqual(
      expect.arrayContaining([
        { code: 'SIMULATION_EFFECT_FAILED' },
        { code: 'UNEXPECTED_MIDNIGHT_ROLL_CONFIG' },
      ]),
    );
  });
});
