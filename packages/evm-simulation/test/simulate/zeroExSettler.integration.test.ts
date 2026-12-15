import { ChainId, ZERO_EX_SETTLER_REGISTRY_ADDRESS } from '@morpho-org/blue-sdk';
import { LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING } from '@morpho-org/morpho-sdk';
import {
  blueOracleAbi,
  zeroExLeverageBundlesV1Abi,
  zeroExSettlerRegistryAbi,
} from '@morpho-org/morpho-sdk/abis';
import { markets } from '@morpho-org/morpho-test';
import { type AnvilTestClient, BASE_LEVERAGE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { type Address, encodeFunctionData, type Hex, isAddressEqual, numberToHex, pad } from 'viem';
import { base } from 'viem/chains';
import { beforeAll, beforeEach, describe, expect } from 'vitest';

import {
  LeverageOracleDeviationError,
  LeverageOraclePriceUnavailableError,
  simulate,
  type ZeroExSettlerUnverifiedReason,
} from '../../src/index.js';
import {
  encodeZeroExExec,
  encodeZeroExLever,
  encodeZeroExLeverageCall,
  encodeZeroExSettlerExecute,
  registerTestZeroExLeverageBundle,
  simulationClientFor,
  TEST_ZERO_EX_LEVERAGE_BUNDLE,
} from '../../src/test-helpers/index.js';

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_LEVERAGE_FORK_BLOCK,
}).extend<{ client: AnvilTestClient<typeof base> }>({
  client: async ({ client }, use) => {
    await client.setCode({ address: client.account.address, bytecode: '0x' });
    // A STOP-only bundle: the Settler check reads the registry, so the swap itself never needs to run.
    await client.setCode({
      address: TEST_ZERO_EX_LEVERAGE_BUNDLE,
      bytecode: '0x00',
    });
    await use(client);
  },
});

/**
 * Registry storage of the taker-submitted feature (2) at `BASE_LEVERAGE_FORK_BLOCK`, found with `eth_createAccessList` on
 * `ownerOf(2)` and `prev(2)`: the low 128 bits of `FEATURE_SLOT` hold the current deployment nonce (0 = paused),
 * and `prev(2)` reads the nonce stored at `FEATURE_SLOT + 1 + nonce`. The Settler of a nonce is a CREATE3
 * address, so changing the nonce rotates `ownerOf(2)`.
 */
const FEATURE_SLOT = 0x24280742a05a11e9eb6e463dd88f5b0c4ed7130dc3dfa5228e250dab4cccc9b3n;
const FORK_NONCE = 0x17n;

const word = (value: bigint): Hex => pad(numberToHex(value), { size: 32 });

/** Sets the registry's current nonce, keeping the feature's upper 128 bits, and records `previous` as its prev. */
const setRegistryNonce = async (
  client: AnvilTestClient<typeof base>,
  { nonce, previous }: { readonly nonce: bigint; readonly previous?: bigint },
) => {
  await client.setStorageAt({
    address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
    index: word(FEATURE_SLOT),
    value: word((FORK_NONCE << 128n) | nonce),
  });
  if (previous !== undefined) {
    await client.setStorageAt({
      address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
      index: word(FEATURE_SLOT + 1n + nonce),
      value: word(previous),
    });
  }
};

/** The data read a leverage builder signs against: the registry's current Settler at the fork block. */
const readCurrentSettler = (client: AnvilTestClient<typeof base>) =>
  client.readContract({
    address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
    abi: zeroExSettlerRegistryAbi,
    functionName: 'ownerOf',
    args: [2n],
  });

/** The Base USDC/WETH market: every fork Lever is priced against its oracle at the fork block. */
const MARKET = markets[ChainId.BaseMainnet].usdc_eth;
/** WETH a fork Lever buys: one token. */
const COLLATERAL = 10n ** 18n;
const ORACLE_PRICE_SCALE = 10n ** 36n;

const readOraclePrice = (client: AnvilTestClient<typeof base>) =>
  client.readContract({
    address: MARKET.oracle,
    abi: blueOracleAbi,
    functionName: 'price',
  });

/** The USDC a Lever may pay for `COLLATERAL` at `percent` of the oracle price, rounded down. */
const swapInAt = async (client: AnvilTestClient<typeof base>, percent: bigint) =>
  (COLLATERAL * (await readOraclePrice(client)) * percent) / (100n * ORACLE_PRICE_SCALE);

const simulateCalldata = (client: AnvilTestClient<typeof base>, data: Hex) =>
  simulate(
    simulationClientFor(client.transport.url, base, 30_000, (input, init) => {
      const body = JSON.parse(String(init?.body)) as RpcBody | readonly RpcBody[];
      for (const { method, params } of [body].flat()) {
        methods.push(method);
        if (method === 'eth_call') {
          const [{ to }] = params as readonly [{ readonly to: Address }];
          callTargets.push(to);
        }
      }
      return fetch(input, init);
    }),
    {
      limits: 'none',
      transactions: [
        {
          from: client.account.address,
          to: TEST_ZERO_EX_LEVERAGE_BUNDLE,
          data,
        },
      ],
    },
  );

/** Lever calldata buying `COLLATERAL` on `MARKET` for at most `maxSwapIn` USDC. */
const leverData = (swapData: Hex, maxSwapIn: bigint) =>
  encodeZeroExLever({
    swapData,
    oracle: MARKET.oracle,
    minCollateralToBuy: COLLATERAL,
    maxBorrowAssets: maxSwapIn,
  });

/** A leverage entry point carrying `swapData`; a Lever pays exactly the oracle price. */
const simulateEntry = async (
  client: AnvilTestClient<typeof base>,
  { entry, swapData }: { readonly entry: 'lever' | 'delever' | 'close'; readonly swapData: Hex },
) =>
  simulateCalldata(
    client,
    entry === 'lever'
      ? leverData(swapData, await swapInAt(client, 100n))
      : encodeZeroExLeverageCall(entry, swapData),
  );

const simulateLever = (client: AnvilTestClient<typeof base>, settler: Address) =>
  simulateEntry(client, {
    entry: 'lever',
    swapData: encodeZeroExExec(settler, {
      settlerData: encodeZeroExSettlerExecute(),
    }),
  });

/** An address the registry never named, standing in for a forged or stale Settler in a tampered quote. */
const ROGUE: Address = '0x00000000000000000000000000000000DeaDBeef';

type RpcBody = {
  readonly method: string;
  readonly params?: readonly unknown[];
};

/** JSON-RPC methods the simulation sent, and the target of each `eth_call`, reset before each test. */
const methods: string[] = [];
const callTargets: Address[] = [];

const readsRegistry = () =>
  callTargets.some((target) => isAddressEqual(target, ZERO_EX_SETTLER_REGISTRY_ADDRESS));

/**
 * Asserts the run simulated the bundle and reported exactly these Settler warnings and no other warning.
 */
const expectWarned = (
  report: Awaited<ReturnType<typeof simulateLever>>,
  expected: readonly {
    readonly reason: ZeroExSettlerUnverifiedReason;
    readonly operator: Address | null;
    readonly target: Address | null;
  }[],
) => {
  expect(report.ok).toBe(true);
  // A warning never stops the simulation: the bundle is still executed.
  expect(methods).toContain('eth_simulateV1');
  expect(
    report.warnings.map((warning) =>
      warning.code === 'ZERO_EX_SETTLER_UNVERIFIED'
        ? {
            reason: warning.reason,
            txIdx: warning.txIdx,
            operator: warning.operator,
            target: warning.target,
          }
        : warning.code,
    ),
  ).toEqual(expected.map((warning) => ({ ...warning, txIdx: 0 })));
};

/**
 * Drops the exit oracle deviation warning of a Delever or a Close, which the test oracle prices and its own tests
 * assert. A Lever never emits it, so its report is returned unchanged.
 */
const withoutExitDeviation = (
  entry: 'lever' | 'delever' | 'close',
  report: Awaited<ReturnType<typeof simulateLever>>,
): Awaited<ReturnType<typeof simulateLever>> =>
  entry === 'lever'
    ? report
    : {
        ...report,
        warnings: report.warnings.filter(({ code }) => code !== 'LEVERAGE_EXIT_ORACLE_DEVIATION'),
      };

beforeAll(() => {
  registerTestZeroExLeverageBundle(base.id);
});

beforeEach(() => {
  methods.length = 0;
  callTargets.length = 0;
});

describe.sequential('simulate: 0x Settler check on a Base fork', () => {
  test('default: a swap through the Settler read at the data block simulates without a warning', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    expectWarned(await simulateLever(client, settler), []);
  });

  test('behavior: warns paused when 0x pauses the Settler after the data read', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    await setRegistryNonce(client, { nonce: 0n });
    expectWarned(await simulateLever(client, settler), [
      { reason: 'paused', operator: settler, target: settler },
    ]);
  });

  test('behavior: warns registryUnreadable when the registry has no code at the simulation block', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    await client.setCode({
      address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
      bytecode: '0x',
    });
    expectWarned(await simulateLever(client, settler), [
      { reason: 'registryUnreadable', operator: settler, target: settler },
    ]);
  });

  test('behavior: the data-block Settler still simulates without a warning once rotated to previous', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    await setRegistryNonce(client, {
      nonce: FORK_NONCE + 1n,
      previous: FORK_NONCE,
    });
    expect(await readCurrentSettler(client)).not.toBe(settler);
    expectWarned(await simulateLever(client, settler), []);
  });

  test('behavior: warns notOfficial when the Settler rotated twice after the data read', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    await setRegistryNonce(client, {
      nonce: FORK_NONCE + 2n,
      previous: FORK_NONCE + 1n,
    });
    expectWarned(await simulateLever(client, settler), [
      { reason: 'notOfficial', operator: settler, target: settler },
    ]);
  });

  for (const entry of ['lever', 'delever', 'close'] as const) {
    test(`behavior: warns notOfficial when a ${entry} swaps through an address the live registry never named`, async ({
      client,
    }) => {
      expectWarned(
        withoutExitDeviation(
          entry,
          await simulateEntry(client, {
            entry,
            swapData: encodeZeroExExec(ROGUE, {
              settlerData: encodeZeroExSettlerExecute(),
            }),
          }),
        ),
        [{ reason: 'notOfficial', operator: ROGUE, target: ROGUE }],
      );
    });
  }

  test('behavior: warns operatorTargetMismatch when the official Settler is approved but the call targets another address', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    expectWarned(
      await simulateEntry(client, {
        entry: 'lever',
        swapData: encodeZeroExExec(settler, {
          target: ROGUE,
          settlerData: encodeZeroExSettlerExecute(),
        }),
      }),
      [{ reason: 'operatorTargetMismatch', operator: settler, target: ROGUE }],
    );
  });

  for (const [label, entry, swapData] of [
    ['swap data that is not an AllowanceHolder exec call', 'lever', '0xdeadbeef'],
    ['empty swap data on a Delever', 'delever', '0x'],
  ] as const) {
    test(`behavior: warns malformedSwapData for ${label}, still reading the registry for retention`, async ({
      client,
    }) => {
      expectWarned(withoutExitDeviation(entry, await simulateEntry(client, { entry, swapData })), [
        { reason: 'malformedSwapData', operator: null, target: null },
      ]);
      expect(readsRegistry()).toBe(true);
    });
  }

  for (const [label, settlerData] of [
    ['empty', '0x'],
    ['not a Settler call', '0xdeadbeef'],
  ] as const) {
    test(`behavior: warns settlerUndecodable when an official Settler's payload is ${label}`, async ({
      client,
    }) => {
      const settler = await readCurrentSettler(client);
      expectWarned(
        await simulateEntry(client, {
          entry: 'lever',
          swapData: encodeZeroExExec(settler, { settlerData }),
        }),
        [{ reason: 'settlerUndecodable', operator: settler, target: settler }],
      );
    });
  }
});

describe.sequential('simulate: Lever oracle deviation on a Base fork', () => {
  const swap = (settler: Address) =>
    encodeZeroExExec(settler, { settlerData: encodeZeroExSettlerExecute() });

  test('default: a Lever paying up to 15% above the oracle price at the fork block simulates', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    const report = await simulateCalldata(
      client,
      leverData(swap(settler), await swapInAt(client, 115n)),
    );
    expect(report.ok).toBe(true);
    expect(methods).toContain('eth_simulateV1');
    expect(callTargets.some((target) => isAddressEqual(target, MARKET.oracle))).toBe(true);
  });

  test('error: LeverageOracleDeviationError before eth_simulateV1 when a Lever pays 16% above the oracle price', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    const report = await simulateCalldata(
      client,
      leverData(swap(settler), await swapInAt(client, 116n)),
    );
    expect(report.ok).toBe(false);
    const failures = report.ok ? [] : report.failures;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(LeverageOracleDeviationError);
    expect(failures[0]).toMatchObject({
      transactionIndex: 0,
      oraclePrice: await readOraclePrice(client),
    });
    expect(methods).not.toContain('eth_simulateV1');
  });

  test('error: LeverageOraclePriceUnavailableError when the market oracle has no code at the simulation block', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    const data = leverData(swap(settler), await swapInAt(client, 100n));
    await client.setCode({ address: MARKET.oracle, bytecode: '0x' });
    const report = await simulateCalldata(client, data);
    const failures = report.ok ? [] : report.failures;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(LeverageOraclePriceUnavailableError);
  });

  test('behavior: a Delever and a Close that sell far below the oracle price are not blocked, and warn above 15%', async ({
    client,
  }) => {
    const settler = await readCurrentSettler(client);
    const oraclePrice = await readOraclePrice(client);
    // USDC for `COLLATERAL` at 85% of the oracle price, rounded up: at most 15% below the oracle.
    const atThreshold = (await swapInAt(client, 85n)) + 1n;
    for (const operation of ['delever', 'close'] as const) {
      for (const [minLoan, warns] of [
        [atThreshold, false],
        [await swapInAt(client, 84n), true],
        [1n, true],
      ] as const) {
        methods.length = 0;
        callTargets.length = 0;
        const report = await simulateCalldata(
          client,
          operation === 'delever'
            ? encodeFunctionData({
                abi: zeroExLeverageBundlesV1Abi,
                functionName: 'zeroExLeverageBundlesV1Delever',
                args: [MARKET, COLLATERAL, minLoan, swap(settler), 1n, 1n],
              })
            : encodeFunctionData({
                abi: zeroExLeverageBundlesV1Abi,
                functionName: 'zeroExLeverageBundlesV1Close',
                args: [MARKET, COLLATERAL, minLoan, swap(settler), 1n],
              }),
        );
        expect(report.ok).toBe(true);
        expect(methods).toContain('eth_simulateV1');
        expect(callTargets.some((target) => isAddressEqual(target, MARKET.oracle))).toBe(true);
        expect(report.warnings).toMatchObject(
          warns
            ? [
                {
                  code: 'LEVERAGE_EXIT_ORACLE_DEVIATION',
                  operation,
                  txIdx: 0,
                  oraclePrice,
                  threshold: LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING,
                },
              ]
            : [],
        );
      }
    }
  });
});
