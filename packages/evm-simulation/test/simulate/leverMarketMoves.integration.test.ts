import { getChainAddresses, type MarketParams, SharesMath } from '@morpho-org/blue-sdk';
import { DEFAULT_LLTV_BUFFER } from '@morpho-org/morpho-sdk';
import { blueAbi, blueOracleAbi, zeroExLeverageBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { markets } from '@morpho-org/morpho-test';
import { etchZeroExLeverageBundle } from '@morpho-org/morpho-test/leverage';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { readFileSync } from 'node:fs';
import {
  type Address,
  createTestClient,
  createWalletClient,
  decodeErrorResult,
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  http,
  parseAbi,
  parseUnits,
  zeroAddress,
} from 'viem';
import { base } from 'viem/chains';
import { assert, beforeEach, describe, expect, vi } from 'vitest';

import {
  type Assertion,
  LeverageOracleDeviationError,
  SimulationRevertedError,
  simulate,
} from '../../src/index.js';
import { simulationClientFor } from '../../src/test-helpers/index.js';

/**
 * A real 0x quote recorded for morpho-sdk's Lever round trips, read from its fixtures so both packages replay the
 * same bytes. Taker and recipient are `BUNDLE`, txOrigin is `USER`.
 */
type RecordedQuote = {
  readonly blockNumber: string;
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly sellAmount?: string;
  readonly maxSellAmount?: string;
  readonly buyAmount: string;
  readonly transaction: { readonly to: Address; readonly data: Hex };
};

const readQuote = (name: string): RecordedQuote =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../morpho-sdk/test/fixtures/zeroExRecordedQuotes/${name}.json`,
        import.meta.url,
      ),
      'utf8',
    ),
  );

/** Base, 100 wstETH for at most 186.83 WETH: about 49% above the `eth_wstEth` oracle, from price impact alone. */
const HIGH_IMPACT = readQuote('b-lever-high-impact');
/** Base, 1 wstETH for at most 1.2566 WETH, recorded one block after {@link HIGH_IMPACT}. */
const CONTROL = readQuote('b-lever-high-impact-control');
/** Base block 64312070, 0.05 WETH for at most 81.51 USDC, filled from the USDC/WETH 0.01% Uniswap V3 pool alone. */
const MOVED_POOL_USER = readQuote('b-s29-lever-user');
/** Same block: a 1,500,000 USDC sell for WETH that moves that pool past the user quote's 0.5% slippage. */
const MOVED_POOL_MOVER = readQuote('b-s29-lever-mover');

const BUNDLE = getAddress('0x1111111111111111111111111111111111111111');

// The recorded quotes name BUNDLE as taker and recipient, so the registry resolves it as Base's bundle.
vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withZeroExLeverageBundle } =
    await import('../../src/test-helpers/zero-ex-leverage-registry.js');
  return withZeroExLeverageBundle({
    actual: await importOriginal(),
    chainId: 8453,
    bundle: '0x1111111111111111111111111111111111111111',
  });
});
const USER = getAddress('0x2222222222222222222222222222222222222222');
const MOVER = getAddress('0x3333333333333333333333333333333333333333');
const UNISWAP_V3_SWAP_ROUTER = getAddress('0x2626664c2603336E57B271c5C0b26F421741e481');
const { blue: MORPHO } = getChainAddresses(base.id);
/** A cold fork can take minutes to serve a 0x route's state, which the simulation reads under its own deadline. */
const SIMULATION_TIMEOUT_MS = 120_000;
const TEST_TIMEOUT = 300_000;
/** A moved-pool test grants the Lever, simulates it, moves the pool and simulates it again, each under the simulation deadline. */
const MOVED_POOL_TEST_TIMEOUT = 4 * SIMULATION_TIMEOUT_MS + 60_000;
const WST_ETH_MARKET = markets[base.id].eth_wstEth;
const USDC_ETH_MARKET = markets[base.id].usdc_eth;

const forkAt = (quote: RecordedQuote) =>
  createViemTest(base, {
    forkUrl: process.env.BASE_RPC_URL ?? getErpcForkUrl(base.id, process.env.ERPC_SECRET),
    chainId: base.id,
    forkBlockNumber: BigInt(quote.blockNumber),
  }).extend<{ client: AnvilTestClient<typeof base> }>({
    client: async ({ client }, use) => {
      await etchZeroExLeverageBundle(client as unknown as AnvilTestClient, BUNDLE);
      for (const account of [USER, MOVER]) {
        await client.impersonateAccount({ address: account });
        await client.setBalance({ address: account, value: 10n ** 18n });
      }
      await use(client);
    },
  });

type RpcBody = { readonly method: string };

/** JSON-RPC methods each simulation sent, reset before each test. */
const methods: string[] = [];

/**
 * Sends `txs` from `from` in one block and requires each to succeed. A swap on a cold fork can read hundreds of
 * fork slots, so the sends and the mine get the simulation's deadline, and the mine is never retried so a slow fork
 * cannot mine the block twice.
 */
const sendAs = async (
  client: AnvilTestClient<typeof base>,
  {
    from,
    txs,
  }: {
    readonly from: Address;
    readonly txs: readonly { readonly to: Address; readonly data: Hex }[];
  },
) => {
  const transport = http(client.transport.url, {
    retryCount: 0,
    timeout: SIMULATION_TIMEOUT_MS,
  });
  const wallet = createWalletClient({ chain: base, transport });
  await client.setAutomine(false);
  const hashes: Hex[] = [];
  for (const { to, data } of txs) {
    hashes.push(
      await wallet.sendTransaction({
        account: from,
        chain: base,
        to,
        data,
        gas: 8_000_000n,
      }),
    );
  }
  await createTestClient({ mode: 'anvil', chain: base, transport }).mine({
    blocks: 1,
  });
  await client.setAutomine(true);
  for (const hash of hashes) {
    expect((await client.getTransactionReceipt({ hash })).status).toBe('success');
  }
};

const approve = ({
  token,
  spender,
  amount,
}: {
  readonly token: Address;
  readonly spender: Address;
  readonly amount: bigint;
}) => ({
  to: token,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [spender, amount],
  }),
});

/**
 * Lever calldata encoded straight from `quote`, without the SDK builder: it buys the quote's `buyAmount` for at
 * most its `maxSellAmount`, all borrowed, with a deadline an hour after the fork block: the swap bounds and deadline
 * `blueLever` signs for the same quote and deposit. Its maxLtv is the LLTV minus 0.5 percentage points, below the
 * highest value the builder signs (`getSafeLtv(lltv)` over the execution buffer), so `simulate` accepts it.
 */
const leverData = async (
  client: AnvilTestClient<typeof base>,
  {
    marketParams,
    quote,
    collateralAssets,
  }: {
    readonly marketParams: MarketParams;
    readonly quote: RecordedQuote;
    readonly collateralAssets: bigint;
  },
) =>
  encodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    functionName: 'zeroExLeverageBundlesV1Lever',
    args: [
      marketParams,
      collateralAssets,
      0n,
      BigInt(quote.buyAmount),
      BigInt(quote.maxSellAmount ?? 0),
      quote.transaction.data,
      marketParams.lltv - DEFAULT_LLTV_BUFFER,
      [],
      0n,
      (await client.getBlock()).timestamp + 3_600n,
      zeroAddress,
    ],
  });

/** Funds the user's deposit and grants the Lever's prerequisites: the deposit approval and the bundle's authorization. */
const grantLever = async (
  client: AnvilTestClient<typeof base>,
  {
    marketParams,
    collateralAssets,
  }: { readonly marketParams: MarketParams; readonly collateralAssets: bigint },
) => {
  await client.deal({
    erc20: marketParams.collateralToken,
    account: USER,
    amount: collateralAssets,
  });
  await sendAs(client, {
    from: USER,
    txs: [
      approve({
        token: marketParams.collateralToken,
        spender: BUNDLE,
        amount: collateralAssets,
      }),
      {
        to: MORPHO,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'setAuthorization',
          args: [BUNDLE, true],
        }),
      },
    ],
  });
};

const simulateLever = (
  client: AnvilTestClient<typeof base>,
  { data, assertAfter }: { readonly data: Hex; readonly assertAfter?: readonly Assertion[] },
) =>
  simulate(
    simulationClientFor(client.transport.url, base, SIMULATION_TIMEOUT_MS, (input, init) => {
      const body = JSON.parse(String(init?.body)) as RpcBody | readonly RpcBody[];
      for (const { method } of [body].flat()) {
        methods.push(method);
      }
      return fetch(input, init);
    }),
    {
      limits: 'none',
      transactions: [{ from: USER, to: BUNDLE, data, assertAfter }],
    },
    { timeoutMs: SIMULATION_TIMEOUT_MS },
  );

const readOraclePrice = (client: AnvilTestClient<typeof base>, marketParams: MarketParams) =>
  client.readContract({
    address: marketParams.oracle,
    abi: blueOracleAbi,
    functionName: 'price',
  });

beforeEach(() => {
  methods.length = 0;
});

describe.sequential('simulate: a real 0x Lever quote after price impact', () => {
  forkAt(HIGH_IMPACT)(
    'error: LeverageOracleDeviationError before eth_simulateV1 for Lever calldata encoded around the builder from a quote whose price impact puts its worst price about 49% above the oracle',
    async ({ client }) => {
      const data = await leverData(client, {
        marketParams: WST_ETH_MARKET,
        quote: HIGH_IMPACT,
        collateralAssets: parseUnits('200', 18),
      });
      const report = await simulateLever(client, { data });

      expect(report.ok).toBe(false);
      const failures = report.ok ? [] : report.failures;
      expect(failures).toHaveLength(1);
      expect(failures[0]).toBeInstanceOf(LeverageOracleDeviationError);
      const failure = failures[0] as LeverageOracleDeviationError;
      expect(failure).toMatchObject({
        transactionIndex: 0,
        oraclePrice: await readOraclePrice(client, WST_ETH_MARKET),
      });
      expect(failure.deviation).toBeGreaterThan(failure.max);
      expect(methods).not.toContain('eth_simulateV1');
    },
    TEST_TIMEOUT,
  );

  forkAt(CONTROL)(
    "default: the same market's normal-size quote one block later simulates without a failure or a warning",
    async ({ client }) => {
      const collateralAssets = parseUnits('5', 18);
      await grantLever(client, {
        marketParams: WST_ETH_MARKET,
        collateralAssets,
      });
      const report = await simulateLever(client, {
        data: await leverData(client, {
          marketParams: WST_ETH_MARKET,
          quote: CONTROL,
          collateralAssets,
        }),
      });

      expect(report.ok ? [] : report.failures).toEqual([]);
      expect(report.warnings).toEqual([]);
      expect(methods).toContain('eth_simulateV1');
    },
    TEST_TIMEOUT,
  );
});

describe.sequential('simulate: a real 0x Lever quote after its pool moves', () => {
  const collateralAssets = parseUnits('1', 18);
  const movedPoolTest = forkAt(MOVED_POOL_USER);

  /**
   * Simulates the S-29 Lever and returns its report and the user's debt right after it, read in the simulated
   * block by two after-assertions on Blue's `market` and `position`.
   */
  const simulateMovedPoolLever = async (client: AnvilTestClient<typeof base>, data: Hex) => {
    const reads: Hex[] = [];
    const read = (functionName: 'market' | 'position', args: readonly Hex[]) => ({
      to: MORPHO,
      data: encodeFunctionData({
        abi: blueAbi,
        functionName,
        args,
      } as Parameters<typeof encodeFunctionData>[0]),
      check: (returnData: Hex) => {
        reads.push(returnData);
        return undefined;
      },
    });
    const report = await simulateLever(client, {
      data,
      assertAfter: [
        read('market', [USDC_ETH_MARKET.id]),
        read('position', [USDC_ETH_MARKET.id, USER]),
      ],
    });
    if (!report.ok) {
      return { report, debt: undefined };
    }
    const [marketData, positionData] = reads;
    assert(marketData !== undefined && positionData !== undefined);
    const [, , totalBorrowAssets, totalBorrowShares] = decodeFunctionResult({
      abi: blueAbi,
      functionName: 'market',
      data: marketData,
    });
    const [, borrowShares] = decodeFunctionResult({
      abi: blueAbi,
      functionName: 'position',
      data: positionData,
    });
    return {
      report,
      debt: SharesMath.toAssets(borrowShares, totalBorrowAssets, totalBorrowShares, 'Up'),
    };
  };

  /** Grants the S-29 Lever and checks that it simulates before anything moves; returns its calldata and that debt. */
  const prepareMovedPoolLever = async (client: AnvilTestClient<typeof base>) => {
    await grantLever(client, {
      marketParams: USDC_ETH_MARKET,
      collateralAssets,
    });
    const data = await leverData(client, {
      marketParams: USDC_ETH_MARKET,
      quote: MOVED_POOL_USER,
      collateralAssets,
    });
    const { report, debt } = await simulateMovedPoolLever(client, data);
    expect(report.ok ? [] : report.failures).toEqual([]);
    expect(methods).toContain('eth_simulateV1');
    assert(debt !== undefined);
    methods.length = 0;
    return { data, unmovedDebt: debt };
  };

  movedPoolTest(
    "error: reports the Settler's TooMuchSlippage revert once a third party's 0x swap moves the pool past the quote's slippage",
    async ({ client }) => {
      const { data } = await prepareMovedPoolLever(client);
      const sellAmount = BigInt(MOVED_POOL_MOVER.sellAmount ?? 0);
      await client.deal({
        erc20: MOVED_POOL_MOVER.sellToken,
        account: MOVER,
        amount: sellAmount,
      });
      await sendAs(client, {
        from: MOVER,
        txs: [
          approve({
            token: getAddress(MOVED_POOL_MOVER.sellToken),
            spender: getAddress(MOVED_POOL_MOVER.transaction.to),
            amount: sellAmount,
          }),
          MOVED_POOL_MOVER.transaction,
        ],
      });

      const report = await simulateLever(client, { data });
      expect(report.ok).toBe(false);
      const failures = report.ok ? [] : report.failures;
      expect(methods).toContain('eth_simulateV1');
      const reverted = failures.find((failure) => failure instanceof SimulationRevertedError);
      assert(reverted instanceof SimulationRevertedError);
      expect(reverted.transactionIndex).toBe(0);
      assert(reverted.revertData !== undefined);
      const { errorName, args } = decodeErrorResult({
        abi: parseAbi(['error TooMuchSlippage(address token, uint256 expected, uint256 actual)']),
        data: reverted.revertData,
      });
      expect(errorName).toBe('TooMuchSlippage');
      const [token, expected, actual] = args;
      expect(token).toBe(USDC_ETH_MARKET.collateralToken);
      // The Settler's floor is the Lever's minCollateralToBuy, the quote's buyAmount.
      expect(expected).toBe(BigInt(MOVED_POOL_USER.buyAmount));
      expect(actual).toBeLessThan(expected);
    },
    MOVED_POOL_TEST_TIMEOUT,
  );

  movedPoolTest(
    "behavior: still simulates once a smaller swap moves the same pool within the quote's slippage",
    async ({ client }) => {
      const { data, unmovedDebt } = await prepareMovedPoolLever(client);
      // 5,000 USDC bought from the user quote's pool makes the Lever's swap cost about 0.28% more (its debt goes from
      // 81,087,876 to 81,317,292 USDC units), less than the quote's 0.5% slippage (maxSellAmount 81,509,682).
      const amountIn = parseUnits('5000', 6);
      await client.deal({
        erc20: USDC_ETH_MARKET.loanToken,
        account: MOVER,
        amount: amountIn,
      });
      await sendAs(client, {
        from: MOVER,
        txs: [
          approve({
            token: USDC_ETH_MARKET.loanToken,
            spender: UNISWAP_V3_SWAP_ROUTER,
            amount: amountIn,
          }),
          {
            to: UNISWAP_V3_SWAP_ROUTER,
            data: encodeFunctionData({
              abi: parseAbi([
                'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)',
              ]),
              functionName: 'exactInputSingle',
              args: [
                {
                  tokenIn: USDC_ETH_MARKET.loanToken,
                  tokenOut: USDC_ETH_MARKET.collateralToken,
                  fee: 100,
                  recipient: MOVER,
                  amountIn,
                  amountOutMinimum: 0n,
                  sqrtPriceLimitX96: 0n,
                },
              ],
            }),
          },
        ],
      });

      const { report, debt } = await simulateMovedPoolLever(client, data);
      expect(report.ok ? [] : report.failures).toEqual([]);
      expect(methods).toContain('eth_simulateV1');
      // The move bit: the simulated swap kept less USDC to repay, so the Lever ends with more debt, still within its
      // signed borrow, the quote's maxSellAmount.
      assert(debt !== undefined);
      expect(debt).toBeGreaterThan(unmovedDebt);
      expect(debt).toBeLessThanOrEqual(BigInt(MOVED_POOL_USER.maxSellAmount ?? 0));
    },
    MOVED_POOL_TEST_TIMEOUT,
  );
});
