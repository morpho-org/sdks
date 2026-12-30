import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams, MarketUtils, MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { markets } from '@morpho-org/morpho-test';
import { getChainAddresses, isShippedZeroExLeverageBundle } from '@morpho-org/morpho-ts';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  http,
  isAddressEqual,
  maxUint256,
  parseAbi,
  parseUnits,
  zeroAddress,
} from 'viem';
import { base, mainnet } from 'viem/chains';
import { assert, beforeAll, describe, expect, vi } from 'vitest';

import { zeroExLeverageBundlesV1Abi } from '../../../src/abis.js';
import {
  DEFAULT_EXECUTION_CAP_BUFFER,
  DEFAULT_EXECUTION_LTV_BUFFER,
} from '../../../src/helpers/constant.js';
import { getSafeLtv } from '../../../src/helpers/ltv.js';
import {
  buildTransactions,
  fetchZeroExQuote,
  leverageDeadline,
  morphoViemExtension,
  parseTransactionPlan,
  prepareBlueDelever,
  serializeTransactionPlan,
  type ZeroExQuote,
} from '../../../src/index.js';
import { executeZeroExPoolMover, zeroExMovedPoolQuotes } from '../../fixtures/zeroExMovedPool.js';
import { readZeroExPermitDeadline } from '../../fixtures/zeroExQuote.js';
import {
  readZeroExRegistryQuote,
  zeroExRegistryRecording,
} from '../../fixtures/zeroExRegistryQuotes.js';
import { liveBaseForkBlock } from '../../helpers/liveBaseFork.js';
import { setUpLltvMarket } from '../../helpers/lltvMarket.js';
import {
  shipZeroExLeverageBundle,
  unshipZeroExLeverageBundle,
} from '../../helpers/shippedZeroExLeverageBundle.js';
import {
  baseLeverageForkUrl,
  deployedZeroExLeverageBundle,
  leverageFork,
  type LeverageForkChainId,
  leverageRoundTripTimeout,
  liveLeverageDeadline,
  mineLeverageDataBlock,
  pauseTakerSettler,
  readSwapRouterBalances,
  recordedZeroExFetch,
  registerRecordedZeroExLeverageBundle,
  sendInNextBlockAs,
} from '../../helpers/zeroExLeverageFork.js';

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../../helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const { user, slippage } = zeroExRegistryRecording;
/** The registry's deployed bundle on Base, where every test but the Ethereum WBTC replay runs. */
const { bundle } = zeroExRegistryRecording[base.id];
/** The registry's deployed bundle on the fork's chain. */
const bundleOn = (client: AnvilTestClient) =>
  zeroExRegistryRecording[client.chain.id as LeverageForkChainId].bundle;
/** Base exact-input quote selling 0.001 WETH for USDC. */
const deleverRoute = readZeroExRegistryQuote('b-weth-usdc-in-small', 'delever');
const marketParams = markets[base.id].usdc_eth;
const collateral = parseUnits('1', 18);
const debt = parseUnits('100', 6);

const forkAt = (forkBlockNumber: bigint | undefined) =>
  createViemTest(base, {
    forkUrl: baseLeverageForkUrl,
    chainId: base.id,
    forkBlockNumber,
  });

// One fork block for every recorded Base quote of this file: the Base leverage fork block.
const recordedTest = createViemTest(base, leverageFork[base.id].options);
/** Ethereum exact-input quote selling 0.1 WBTC for USDC. */
const wbtcDeleverRoute = readZeroExRegistryQuote('m-wbtc-usdc-in', 'delever');
/** The Ethereum leverage fork, where the recorded WBTC route replays. */
const wbtcRecordedTest = createViemTest(mainnet, leverageFork[mainnet.id].options);
/** Ethereum WBTC (8 decimals) / USDC (6 decimals) Blue market, the pair the recorded WBTC route sells. */
const wbtcUsdcMarketParams = new MarketParams({
  loanToken: zeroExRegistryRecording[mainnet.id].usdc,
  collateralToken: getAddress('0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599'),
  oracle: '0xDddd770BADd886dF3864029e4B377B5F6a2B6b83',
  irm: '0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC',
  lltv: parseUnits('86', 16),
});
/** Second account of the cross-account tests, unrelated to the recording's user. */
const otherUser = getAddress('0x3333333333333333333333333333333333333333');
const movedPoolTest = recordedTest;
const liveTest = forkAt(liveBaseForkBlock);

beforeAll(() => {
  registerRecordedZeroExLeverageBundle(base.id);
  registerRecordedZeroExLeverageBundle(mainnet.id);
});

interface AccountOnMarket {
  readonly account?: Address;
  readonly params?: MarketParams;
}

const readPosition = async (
  client: AnvilTestClient,
  { account = user, params = marketParams }: AccountOnMarket = {},
) => {
  const [, borrowShares, positionCollateral] = await client.readContract({
    address: getChainAddresses(client.chain.id).blue,
    abi: blueAbi,
    functionName: 'position',
    args: [params.id, account],
  });
  return { borrowShares, collateral: positionCollateral };
};

/** `account`'s loan-token and collateral-token balances, in that order. */
const readAccountBalances = (
  client: AnvilTestClient,
  { account = user, params = marketParams }: AccountOnMarket = {},
) => {
  const balanceOf = (token: Address) =>
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account],
    });
  return Promise.all([balanceOf(params.loanToken), balanceOf(params.collateralToken)]);
};

/** Supplies `collateralAssets` for `account` and borrows `borrowed` against it, in the next block. */
const openPosition = async (
  client: AnvilTestClient,
  {
    account,
    borrowed,
    params = marketParams,
    collateralAssets = collateral,
  }: {
    readonly account: Address;
    readonly borrowed: bigint;
    readonly params?: MarketParams;
    readonly collateralAssets?: bigint;
  },
) => {
  const { blue } = getChainAddresses(client.chain.id);
  await client.impersonateAccount({ address: account });
  await client.setBalance({ address: account, value: parseUnits('1', 18) });
  await client.deal({
    erc20: params.collateralToken,
    account,
    amount: collateralAssets,
  });
  await sendInNextBlockAs(client, {
    from: account,
    txs: [
      {
        to: params.collateralToken,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [blue, maxUint256],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'supplyCollateral',
          args: [params, collateralAssets, account, '0x'],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'borrow',
          args: [params, borrowed, 0n, account, account],
        }),
      },
    ],
  });
};

/** Runtime code of an oracle whose `price()` (any call) returns `price`: PUSH32 price, MSTORE at 0, RETURN 32 bytes. */
const constantPriceOracleCode = (price: bigint): Hex =>
  `0x7f${price.toString(16).padStart(64, '0')}60005260206000f3`;

/** Opens the user's position on the fork and builds a Delever from `quoteFor`'s quote, with the data read just before. */
const buildDelever = async (
  client: AnvilTestClient,
  {
    quoteFor,
    debtFor = () => debt,
    params = marketParams,
    collateralAssets = collateral,
  }: {
    readonly quoteFor: (deadline: bigint) => Promise<ZeroExQuote>;
    readonly debtFor?: (oraclePrice: bigint) => bigint;
    readonly params?: MarketParams;
    readonly collateralAssets?: bigint;
  },
) => {
  const borrowed = debtFor(
    await client.readContract({
      address: params.oracle,
      abi: parseAbi(['function price() view returns (uint256)']),
      functionName: 'price',
    }),
  );
  await deployedZeroExLeverageBundle(client);
  await openPosition(client, {
    account: user,
    borrowed,
    params,
    collateralAssets,
  });
  const market = client.extend(morphoViemExtension()).morpho.blue(params, client.chain.id);
  const leverageData = await market.getLeverageData({ userAddress: user });
  assert(leverageData.market.price != null);
  const quote = await quoteFor(leverageDeadline(leverageData));
  assert(quote.mode === 'exactInput');
  const { timestamp: now } = await client.getBlock();
  const delever = market.delever({
    userAddress: user,
    leverageData,
    quote,
    slippage,
    now,
  });
  return { leverageData, quote, delever };
};

/** Sum of the `Repay` events Blue emitted in the latest block for `account` on `params`'s market. */
const repaidInLatestBlock = async (
  client: AnvilTestClient,
  { account = user, params = marketParams }: AccountOnMarket = {},
) => {
  const repays = await client.getContractEvents({
    address: getChainAddresses(client.chain.id).blue,
    abi: blueAbi,
    eventName: 'Repay',
    args: { id: params.id, onBehalf: account },
    fromBlock: 'latest',
  });
  return repays.reduce((total, { args }) => total + (args.assets ?? 0n), 0n);
};

const deleverRoundTrip = async (
  client: AnvilTestClient,
  {
    quoteFor,
    beforeSend,
    usePlan = false,
    debtFor,
    params = marketParams,
    collateralAssets = collateral,
  }: {
    readonly quoteFor: (deadline: bigint) => Promise<ZeroExQuote>;
    readonly beforeSend?: () => Promise<void>;
    readonly usePlan?: boolean;
    readonly debtFor?: (oraclePrice: bigint) => bigint;
    readonly params?: MarketParams;
    readonly collateralAssets?: bigint;
  },
) => {
  const { leverageData, quote, delever } = await buildDelever(client, {
    quoteFor,
    debtFor,
    params,
    collateralAssets,
  });
  await beforeSend?.();
  const requirements = await delever.getRequirements();
  const tx = delever.buildTx();
  let txs: readonly { to: Address; value: bigint; data: Hex }[] = [...requirements, tx];
  if (usePlan) {
    const plan = await prepareBlueDelever(client, {
      chainId: client.chain.id,
      account: user,
      marketParams: params,
      leverageData,
      quote,
      slippage,
      now: leverageData.block.timestamp,
    });
    txs = buildTransactions(parseTransactionPlan(serializeTransactionPlan(plan)));
    expect(txs).toEqual([...requirements, tx]);
  }
  const balancesBefore = await readBundleBalances(client, params);
  const userBalancesBefore = await readAccountBalances(client, { params });
  const { settler } = tx.action.args;
  assert(settler !== null);
  const routerBalances = () =>
    readSwapRouterBalances(client, {
      tokens: [params.loanToken, params.collateralToken],
      settler,
    });
  const routerBalancesBefore = await routerBalances();

  await sendInNextBlockAs(client, {
    from: user,
    txs,
  });
  if (usePlan) {
    expect(
      await client.readContract({
        address: getChainAddresses(client.chain.id).blue,
        abi: blueAbi,
        functionName: 'isAuthorized',
        args: [user, tx.to],
      }),
    ).toBe(true);
  }

  const after = await readPosition(client, { params });
  // A valid quote's AllowanceHolder amount is its sellAmount, so the whole maxCollateralToSell is sold.
  expect(after.collateral).toBe(collateralAssets - quote.sellAmount);
  expect(after.collateral).toBeLessThan(collateralAssets);
  const totalRepaid = await repaidInLatestBlock(client, { params });
  // The whole swap output repays debt, surplus included: none leaves the position.
  expect(totalRepaid).toBeGreaterThanOrEqual(quote.minBuyAmount);
  expect(await readAccountBalances(client, { params })).toEqual(userBalancesBefore);
  const borrowAssetsAfter = leverageData.market.toBorrowAssets(after.borrowShares);
  expect(borrowAssetsAfter).toBeLessThan(leverageData.position.borrowAssets);
  expect(await readBundleBalances(client, params)).toEqual(balancesBefore);
  expect(await routerBalances()).toEqual(routerBalancesBefore);
  return { tx, requirements, leverageData, quote, after };
};

const recordedDeleverQuote = (deadline: bigint) =>
  fetchZeroExQuote({
    chainId: base.id,
    kind: 'delever',
    marketParams,
    userAddress: user,
    amount: deleverRoute.amount,
    slippage,
    deadline,
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(deleverRoute.response),
  });

/** The bundle's loan-token and collateral-token balances, in that order. */
const readBundleBalances = (client: AnvilTestClient, params: MarketParams = marketParams) =>
  Promise.all(
    [params.loanToken, params.collateralToken].map((token) =>
      client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [bundleOn(client)],
      }),
    ),
  );

// 0x Settler's minimum-output revert, raised when the swap delivers less than its slippage struct's floor.
const settlerErrorsAbi = parseAbi([
  'error TooMuchSlippage(address token, uint256 expected, uint256 actual)',
]);

/**
 * Grants the Delever's prerequisites, then sends `data` to the bundle from `from` (the user by default) in its own
 * block at `timestamp` (two seconds after the fork block by default) and expects it to revert, with the expected
 * `errorName` (from the bundle, the Settler or Blue) when given, leaving the user's and the sender's positions and
 * token balances and the bundle's balances unchanged.
 */
const expectDeleverRevert = async (
  client: AnvilTestClient,
  {
    requirements,
    data,
    errorName,
    errorArgs,
    timestamp,
    beforeRevert,
    from = user,
    params = marketParams,
  }: {
    readonly requirements: readonly {
      readonly to: Address;
      readonly data: Hex;
    }[];
    readonly data: Hex;
    readonly errorName?: string;
    readonly errorArgs?: (args: readonly unknown[]) => void;
    readonly timestamp?: bigint;
    readonly beforeRevert?: () => Promise<void>;
    readonly from?: Address;
    readonly params?: MarketParams;
  },
) => {
  if (requirements.length > 0) {
    await sendInNextBlockAs(client, { from, txs: requirements });
  }
  await beforeRevert?.();
  if (timestamp !== undefined) {
    await client.setNextBlockTimestamp({ timestamp });
    await client.mine({ blocks: 1 });
  }
  const accounts = isAddressEqual(from, user) ? [user] : [user, from];
  const readAccounts = () =>
    Promise.all(
      accounts.map(async (account) => ({
        position: await readPosition(client, { account, params }),
        balances: await readAccountBalances(client, { account, params }),
      })),
    );
  const before = await readAccounts();
  const balancesBefore = await readBundleBalances(client, params);
  const { functionName, args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data,
  });
  const error = await client
    .simulateContract({
      account: from,
      address: bundle,
      abi: [...zeroExLeverageBundlesV1Abi, ...settlerErrorsAbi],
      functionName,
      args,
    } as never)
    .catch((e: unknown) => e);
  assert(error instanceof BaseError);
  if (errorName !== undefined) {
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    assert(reverted instanceof ContractFunctionRevertedError);
    expect(reverted.data?.errorName).toBe(errorName);
    errorArgs?.(reverted.data?.args ?? []);
  }

  // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
  const hash = await createWalletClient({
    chain: client.chain,
    transport: http(client.transport.url),
  }).sendTransaction({
    account: from,
    chain: client.chain,
    to: bundle,
    data,
    gas: 8_000_000n,
  });
  await client.mine({ blocks: 1 });
  const receipt = await client.getTransactionReceipt({ hash });
  expect(receipt.status).toBe('reverted');
  expect(await readAccounts()).toEqual(before);
  expect(await readBundleBalances(client, params)).toEqual(balancesBefore);
};

describe.sequential('MorphoBlue.delever round trip through 0x on Base and Ethereum forks', () => {
  recordedTest(
    'replays a recorded exact-input quote against ZeroExLeverageBundlesV1 deployed at its taker',
    async ({ client }) => {
      await deleverRoundTrip(client as AnvilTestClient, {
        quoteFor: recordedDeleverQuote,
        usePlan: true,
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'deadline: a Base AMM-only Delever the SDK quoted with its deadline lands at quote + 301 s, one second past the permit deadline 0x writes by default',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // 0x's default permit deadline is the quote block's timestamp plus 300 seconds.
      const defaultDeadline = readZeroExPermitDeadline(
        deleverRoute.response.transaction.data as Hex,
      );

      await deleverRoundTrip(anvilClient, {
        quoteFor: recordedDeleverQuote,
        // sendInNextBlockAs mines the Delever two seconds after the latest block.
        beforeSend: async () => {
          await anvilClient.setNextBlockTimestamp({
            timestamp: defaultDeadline - 1n,
          });
          await anvilClient.mine({ blocks: 1 });
        },
      });

      expect((await anvilClient.getBlock()).timestamp).toBe(defaultDeadline + 1n);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    '[INV-14] [S-5] behavior: the recorded quote also delevers through a bundle only registered with registerCustomAddresses, on its code check, with no token approval',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      unshipZeroExLeverageBundle(base.id);
      try {
        expect(isShippedZeroExLeverageBundle(base.id, bundle)).toBe(false);
        // Observes the RPC calls without changing them, to see the bundle's code read.
        const request = vi.spyOn(anvilClient, 'request');
        const { requirements } = await deleverRoundTrip(anvilClient, {
          quoteFor: recordedDeleverQuote,
        });

        expect(
          (
            request.mock.calls as readonly (readonly [
              { readonly method: string; readonly params?: unknown },
            ])[]
          ).filter(
            ([{ method, params }]) =>
              method === 'eth_getCode' && isAddressEqual((params as readonly [Address])[0], bundle),
          ),
        ).toHaveLength(1);
        // Delever pulls no token, so the only requirement is the authorization.
        expect(requirements.map(({ action }) => action.type)).toEqual(['blueAuthorization']);
      } finally {
        shipZeroExLeverageBundle(base.id, bundle);
      }
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-29 error: a fill that meets the quote's own floor but not the signed minRepayAssets reverts with the bundle's InsufficientOutput",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
      });
      const tx = delever.buildTx();
      const { args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      // The recorded fill lands at about the quote's buyAmount, above its minBuyAmount: a floor 1% above
      // buyAmount stands for a signed floor the fill cannot reach.
      const signedFloor = (quote.buyAmount * 101n) / 100n;
      expect(quote.minBuyAmount).toBeLessThan(signedFloor);

      await expectDeleverRevert(anvilClient, {
        requirements: await delever.getRequirements(),
        data: encodeFunctionData({
          abi: zeroExLeverageBundlesV1Abi,
          functionName: 'zeroExLeverageBundlesV1Delever',
          args: [args[0], args[1], signedFloor, args[3], args[4], args[5]] as never,
        }),
        errorName: 'InsufficientOutput',
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'maxIn error: with the bundle holding enough collateral for the pull, a signed maxCollateralToSell one wei below the AllowanceHolder amount still makes the Delever revert and nothing moves, while the original calldata from the same state delevers',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
      });
      const { args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: delever.buildTx().data,
      });
      assert(quote.mode === 'exactInput');
      expect(args[1]).toBe(quote.sellAmount);

      await expectDeleverRevert(anvilClient, {
        requirements: await delever.getRequirements(),
        data: encodeFunctionData({
          abi: zeroExLeverageBundlesV1Abi,
          functionName: 'zeroExLeverageBundlesV1Delever',
          args: [args[0], quote.sellAmount - 1n, args[2], args[3], args[4], args[5]] as never,
        }),
        beforeRevert: () =>
          anvilClient.deal({
            erc20: marketParams.collateralToken,
            account: bundle,
            amount: quote.sellAmount,
          }),
      });

      const before = await readPosition(anvilClient);
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [delever.buildTx()],
      });
      const after = await readPosition(anvilClient);
      expect(after.collateral).toBe(before.collateral - quote.sellAmount);
      expect(after.borrowShares < before.borrowShares).toBe(true);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-23 error: the Delever reverts with DeadlinePassed once the data block's timestamp plus one hour has passed",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { leverageData, delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
      });
      const tx = delever.buildTx();
      const deadline = leverageData.block.timestamp + 3_600n;
      expect(decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data }).args?.[5]).toBe(
        deadline,
      );

      await expectDeleverRevert(anvilClient, {
        requirements: await delever.getRequirements(),
        data: tx.data,
        errorName: 'DeadlinePassed',
        timestamp: deadline + 1n,
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'S-13 behavior: a position already above LLTV − 0.5% delevers onchain, its worst fill lowering the LTV',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // Debt at LLTV − 0.25% of the collateral's oracle value: past the SDK's buffered cap, still healthy on Blue.
      const ltv = marketParams.lltv - MathLib.WAD / 400n;
      const { leverageData, delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
        debtFor: (price) =>
          MathLib.wMulDown(MathLib.mulDivDown(collateral, price, ORACLE_PRICE_SCALE), ltv),
      });
      const ltvBefore = leverageData.position.ltv;
      assert(ltvBefore != null);
      expect(ltvBefore).toBeGreaterThan(getSafeLtv(marketParams.lltv));
      expect(ltvBefore).toBeLessThan(marketParams.lltv);

      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...(await delever.getRequirements()), delever.buildTx()],
      });

      const after = await readPosition(anvilClient);
      const ltvAfter = MathLib.wDivUp(
        leverageData.market.toBorrowAssets(after.borrowShares),
        MathLib.mulDivDown(
          after.collateral,
          leverageData.market.price as bigint,
          ORACLE_PRICE_SCALE,
        ),
      );
      expect(after.collateral).toBeLessThan(collateral);
      expect(ltvAfter).toBeLessThan(ltvBefore);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'S-30 behavior: a Settler 0x pauses after the data read still executes the swap onchain, within the signed bounds',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      await deleverRoundTrip(anvilClient, {
        quoteFor: recordedDeleverQuote,
        beforeSend: () => pauseTakerSettler(anvilClient),
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-30 error: with the Settler paused, a fill that passes Blue's health check but not a tighter signed maxLtv reverts with LtvExceeded",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
      });
      const { args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: delever.buildTx().data,
      });
      // Half the signed cap: the fill still lowers the position's LTV and stays healthy, but not under this cap.
      const tighterMaxLtv = (args[4] as bigint) / 2n;

      await expectDeleverRevert(anvilClient, {
        requirements: await delever.getRequirements(),
        data: encodeFunctionData({
          abi: zeroExLeverageBundlesV1Abi,
          functionName: 'zeroExLeverageBundlesV1Delever',
          args: [args[0], args[1], args[2], args[3], tighterMaxLtv, args[5]] as never,
        }),
        errorName: 'LtvExceeded',
        beforeRevert: () => pauseTakerSettler(anvilClient),
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-31 error: another account without a position sending the user's own Delever calldata reverts, and the user's position, balances and bundle authorization are untouched",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(client.chain.id);
      const { delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
      });
      const requirements = await delever.getRequirements();
      await sendInNextBlockAs(anvilClient, { from: user, txs: requirements });
      const isAuthorized = (account: Address) =>
        anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'isAuthorized',
          args: [account, bundle],
        });
      expect(await isAuthorized(user)).toBe(true);
      expect(await isAuthorized(otherUser)).toBe(false);
      await anvilClient.impersonateAccount({ address: otherUser });
      await anvilClient.setBalance({
        address: otherUser,
        value: parseUnits('1', 18),
      });
      expect(await readPosition(anvilClient, { account: otherUser })).toEqual({
        borrowShares: 0n,
        collateral: 0n,
      });

      await expectDeleverRevert(anvilClient, {
        requirements: [],
        data: delever.buildTx().data,
        from: otherUser,
        // Blue underflows repaying the signed minRepayAssets for an account without debt (panic 0x11).
        errorName: 'Panic',
        errorArgs: ([code]) => expect(code).toBe(0x11n),
      });

      expect(await isAuthorized(user)).toBe(true);
      expect(await isAuthorized(otherUser)).toBe(false);
      // The user's own Delever still executes afterwards, from the same state.
      const before = await readPosition(anvilClient);
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [delever.buildTx()],
      });
      expect((await readPosition(anvilClient)).collateral).toBeLessThan(before.collateral);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-31 behavior: another account with its own authorized position sending the user's Delever calldata delevers only its own position, the user's position, balances and authorization are untouched",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(client.chain.id);
      const { quote, delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
      });
      const requirements = await delever.getRequirements();
      await sendInNextBlockAs(anvilClient, { from: user, txs: requirements });
      await openPosition(anvilClient, { account: otherUser, borrowed: debt });
      // The authorization requirement is a plain setAuthorization, which acts for its sender.
      await sendInNextBlockAs(anvilClient, {
        from: otherUser,
        txs: requirements,
      });
      const isAuthorized = (account: Address) =>
        anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'isAuthorized',
          args: [account, bundle],
        });
      const userBefore = await readPosition(anvilClient);
      const userBalancesBefore = await readAccountBalances(anvilClient);
      const otherBefore = await readPosition(anvilClient, {
        account: otherUser,
      });
      const otherBalancesBefore = await readAccountBalances(anvilClient, {
        account: otherUser,
      });
      const bundleBefore = await readBundleBalances(anvilClient);
      expect(otherBefore.collateral).toBe(collateral);

      await sendInNextBlockAs(anvilClient, {
        from: otherUser,
        txs: [delever.buildTx()],
      });

      expect(await readPosition(anvilClient)).toEqual(userBefore);
      expect(await readAccountBalances(anvilClient)).toEqual(userBalancesBefore);
      expect(await isAuthorized(user)).toBe(true);
      expect(await repaidInLatestBlock(anvilClient)).toBe(0n);
      const otherAfter = await readPosition(anvilClient, {
        account: otherUser,
      });
      expect(otherAfter.collateral).toBe(otherBefore.collateral - quote.sellAmount);
      expect(otherAfter.borrowShares).toBeLessThan(otherBefore.borrowShares);
      expect(await repaidInLatestBlock(anvilClient, { account: otherUser })).toBeGreaterThanOrEqual(
        quote.minBuyAmount,
      );
      expect(await readAccountBalances(anvilClient, { account: otherUser })).toEqual(
        otherBalancesBefore,
      );
      expect(await readBundleBalances(anvilClient)).toEqual(bundleBefore);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "behavior: a Delever built for one userAddress and sent by an account with half its debt delevers the sender's position, whose signed maxLtv is the named user's LTV and not the sender's, and leaves the named user untouched",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { delever } = await buildDelever(anvilClient, { quoteFor: recordedDeleverQuote });
      const requirements = await delever.getRequirements();
      const tx = delever.buildTx();
      expect(isAddressEqual(tx.action.args.onBehalf, user)).toBe(true);
      await openPosition(anvilClient, { account: otherUser, borrowed: debt / 2n });
      const market = anvilClient
        .extend(morphoViemExtension())
        .morpho.blue(marketParams, anvilClient.chain.id);
      const ltvOf = async (account: Address) => {
        const data = await market.getLeverageData({ userAddress: account });
        const { ltv } = data.position.accrueInterest(data.block.timestamp);
        assert(ltv != null);
        return ltv;
      };
      const senderLtvBefore = await ltvOf(otherUser);
      // The limit follows the position the Delever was built for: it sits above the sender's LTV, so for the sender
      // it no longer means "never raise my LTV".
      const encodedMaxLtv = decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data })
        .args?.[4];
      expect(encodedMaxLtv).toBe(tx.action.args.maxLtv);
      expect(encodedMaxLtv).toBeGreaterThan(senderLtvBefore);
      const userBefore = await readPosition(anvilClient);
      const userBalancesBefore = await readAccountBalances(anvilClient);
      const bundleBefore = await readBundleBalances(anvilClient);

      await sendInNextBlockAs(anvilClient, { from: otherUser, txs: [...requirements, tx] });

      expect(await readPosition(anvilClient)).toEqual(userBefore);
      expect(await readAccountBalances(anvilClient)).toEqual(userBalancesBefore);
      expect(await repaidInLatestBlock(anvilClient)).toBe(0n);
      expect(await repaidInLatestBlock(anvilClient, { account: otherUser })).toBeGreaterThanOrEqual(
        tx.action.args.minRepayAssets,
      );
      expect(await ltvOf(otherUser)).toBeLessThan(senderLtvBefore);
      expect(await readBundleBalances(anvilClient)).toEqual(bundleBefore);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "behavior: a signed maxCollateralToSell above the quote's sellAmount sells only sellAmount, supplies the unsold collateral back for the user, repays at least minRepayAssets and sends the output above the debt to the user",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // Debt between the quote's minBuyAmount and buyAmount: the fill repays all of it and leaves a surplus.
      const smallDebt = 1_461_000n;
      const { quote, delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
        debtFor: () => smallDebt,
      });
      expect(smallDebt).toBeGreaterThan(quote.minBuyAmount);
      expect(smallDebt).toBeLessThan(quote.buyAmount);
      const { args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: delever.buildTx().data,
      });
      expect(args[1]).toBe(quote.sellAmount);
      const maxCollateralToSell = quote.sellAmount * 3n;
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: await delever.getRequirements(),
      });
      const before = await readPosition(anvilClient);
      const [userLoanBefore, userCollateralBefore] = await readAccountBalances(anvilClient);
      const bundleBefore = await readBundleBalances(anvilClient);

      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [
          {
            to: bundle,
            data: encodeFunctionData({
              abi: zeroExLeverageBundlesV1Abi,
              functionName: 'zeroExLeverageBundlesV1Delever',
              args: [args[0], maxCollateralToSell, args[2], args[3], args[4], args[5]] as never,
            }),
          },
        ],
      });

      const after = await readPosition(anvilClient);
      // Only sellAmount left the position: the other 2 × sellAmount withdrawn was supplied back.
      expect(after.collateral).toBe(before.collateral - quote.sellAmount);
      const received = (
        await anvilClient.getContractEvents({
          address: marketParams.loanToken,
          abi: erc20Abi,
          eventName: 'Transfer',
          args: { to: bundle },
          fromBlock: 'latest',
        })
      ).reduce((total, { args: transfer }) => total + (transfer.value ?? 0n), 0n);
      const repaid = await repaidInLatestBlock(anvilClient);
      const [userLoanAfter, userCollateralAfter] = await readAccountBalances(anvilClient);
      const surplus = userLoanAfter - userLoanBefore;
      expect(repaid).toBeGreaterThanOrEqual(args[2] as bigint);
      expect(after.borrowShares).toBe(0n);
      expect(surplus).toBeGreaterThan(0n);
      // Every unit the swap delivered either repaid debt or reached the user.
      expect(repaid + surplus).toBe(received);
      expect(userCollateralAfter).toBe(userCollateralBefore);
      expect(await readBundleBalances(anvilClient)).toEqual(bundleBefore);
    },
    leverageRoundTripTimeout,
  );

  const oracleMoveLtv = marketParams.lltv - parseUnits('6', 16);

  recordedTest(
    "S-13 error: a tiny Delever signed at its position's LTV reverts with LtvExceeded and moves nothing when the oracle price drops 1% before execution (a revert is acceptable, a loss is not)",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      let price = 0n;
      const { leverageData, quote, delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
        debtFor: (oraclePrice) => {
          price = oraclePrice;
          return MathLib.wMulDown(
            MathLib.mulDivDown(collateral, oraclePrice, ORACLE_PRICE_SCALE),
            oracleMoveLtv,
          );
        },
      });
      // The Delever sells a thousandth of the position: it barely lowers the LTV.
      expect(quote.sellAmount * 1000n).toBe(collateral);
      const tx = delever.buildTx();
      const { args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      const ltvBefore = leverageData.position.ltv;
      assert(ltvBefore != null);
      expect(args[4]).toBeGreaterThanOrEqual(ltvBefore);

      await expectDeleverRevert(anvilClient, {
        requirements: await delever.getRequirements(),
        data: tx.data,
        errorName: 'LtvExceeded',
        beforeRevert: () =>
          anvilClient.setCode({
            address: marketParams.oracle,
            bytecode: constantPriceOracleCode((price * 99n) / 100n),
          }),
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-13 behavior: the same tiny Delever signed at its position's LTV executes when the oracle price rises 1% before execution, ending below both the signed maxLtv and its LTV at the new price",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      let price = 0n;
      const { leverageData, quote, delever } = await buildDelever(anvilClient, {
        quoteFor: recordedDeleverQuote,
        debtFor: (oraclePrice) => {
          price = oraclePrice;
          return MathLib.wMulDown(
            MathLib.mulDivDown(collateral, oraclePrice, ORACLE_PRICE_SCALE),
            oracleMoveLtv,
          );
        },
      });
      expect(quote.sellAmount * 1000n).toBe(collateral);
      const tx = delever.buildTx();
      const { args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      const newPrice = (price * 101n) / 100n;
      await anvilClient.setCode({
        address: marketParams.oracle,
        bytecode: constantPriceOracleCode(newPrice),
      });
      const userBalancesBefore = await readAccountBalances(anvilClient);
      const bundleBefore = await readBundleBalances(anvilClient);

      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...(await delever.getRequirements()), tx],
      });

      const after = await readPosition(anvilClient);
      expect(after.collateral).toBe(collateral - quote.sellAmount);
      const ltvAt = (borrowAssets: bigint, collateralAssets: bigint) =>
        MathLib.wDivUp(
          borrowAssets,
          MathLib.mulDivDown(collateralAssets, newPrice, ORACLE_PRICE_SCALE),
        );
      const ltvBeforeAtNewPrice = ltvAt(leverageData.position.borrowAssets, collateral);
      const ltvAfter = ltvAt(
        leverageData.market.toBorrowAssets(after.borrowShares),
        after.collateral,
      );
      expect(ltvAfter).toBeLessThan(ltvBeforeAtNewPrice);
      expect(ltvAfter).toBeLessThan(args[4] as bigint);
      expect(await repaidInLatestBlock(anvilClient)).toBeGreaterThanOrEqual(args[2] as bigint);
      expect(await readAccountBalances(anvilClient)).toEqual(userBalancesBefore);
      expect(await readBundleBalances(anvilClient)).toEqual(bundleBefore);
    },
    leverageRoundTripTimeout,
  );

  describe.each([
    { label: '96.5%', lltv: parseUnits('96.5', 16) },
    { label: '98%', lltv: parseUnits('98', 16) },
  ])('on a $label LLTV market at the Base leverage fork block', ({ lltv }) => {
    /** Twice what the recorded quote sells, so the Delever halves the position's collateral. */
    const collateralAssets = deleverRoute.amount * 2n;
    const setUp = (client: AnvilTestClient) =>
      setUpLltvMarket(client, { marketParams, lltv, liquidity: parseUnits('1000', 6) });
    const debtAt = (ltv: bigint) => (price: bigint) =>
      MathLib.wMulDown(MathLib.mulDivDown(collateralAssets, price, ORACLE_PRICE_SCALE), ltv);
    const readPrice = (client: AnvilTestClient) =>
      client.readContract({
        address: marketParams.oracle,
        abi: parseAbi(['function price() view returns (uint256)']),
        functionName: 'price',
      });

    recordedTest(
      '[INV-12] behavior: a position at the safe LTV delevers, signing a maxLtv under its own LTV and ending under it',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const params = await setUp(anvilClient);
        const { tx, leverageData, after } = await deleverRoundTrip(anvilClient, {
          quoteFor: recordedDeleverQuote,
          debtFor: debtAt(getSafeLtv(lltv)),
          params,
          collateralAssets,
        });
        const ltvBefore = leverageData.position.ltv;
        assert(ltvBefore != null);
        expect(ltvBefore).toBeGreaterThan(getSafeLtv(lltv) - MathLib.WAD / 10_000n);
        // Selling half the collateral for at least minRepayAssets lowers the LTV: the signed bound sits under the
        // position's own LTV, far from the LLTV.
        expect(tx.action.args.maxLtv).toBeLessThan(ltvBefore);
        const ltvAfter = MathLib.wDivUp(
          leverageData.market.toBorrowAssets(after.borrowShares),
          MathLib.mulDivDown(after.collateral, await readPrice(anvilClient), ORACLE_PRICE_SCALE),
        );
        expect(ltvAfter).toBeLessThanOrEqual(tx.action.args.maxLtv);
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      'S-13 behavior: a position a quarter of a percent under the LLTV, past the safe LTV, still delevers and ends under its own LTV',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const params = await setUp(anvilClient);
        const { tx, leverageData, after } = await deleverRoundTrip(anvilClient, {
          quoteFor: recordedDeleverQuote,
          debtFor: debtAt(lltv - MathLib.WAD / 400n),
          params,
          collateralAssets,
        });
        const ltvBefore = leverageData.position.ltv;
        assert(ltvBefore != null);
        expect(ltvBefore).toBeGreaterThan(getSafeLtv(lltv));
        expect(ltvBefore).toBeLessThan(lltv);
        expect(tx.action.args.maxLtv).toBeLessThanOrEqual(ltvBefore);
        const ltvAfter = MathLib.wDivUp(
          leverageData.market.toBorrowAssets(after.borrowShares),
          MathLib.mulDivDown(after.collateral, await readPrice(anvilClient), ORACLE_PRICE_SCALE),
        );
        expect(ltvAfter).toBeLessThan(ltvBefore);
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      'S-13 behavior: a Delever built at the safe LTV still lands after a 0.9% oracle drop, which the former 0.25% execution buffer refused',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const params = await setUp(anvilClient);
        const { tx, leverageData, after } = await deleverRoundTrip(anvilClient, {
          quoteFor: recordedDeleverQuote,
          debtFor: debtAt(getSafeLtv(lltv)),
          params,
          collateralAssets,
          beforeSend: async () => {
            const price = await readPrice(anvilClient);
            await anvilClient.setCode({
              address: marketParams.oracle,
              bytecode: constantPriceOracleCode((price * 991n) / 1000n),
            });
          },
        });
        const ltvAfter = MathLib.wDivUp(
          leverageData.market.toBorrowAssets(after.borrowShares),
          MathLib.mulDivDown(after.collateral, await readPrice(anvilClient), ORACLE_PRICE_SCALE),
        );
        expect(ltvAfter).toBeLessThanOrEqual(tx.action.args.maxLtv);
        // The worst fill's LTV over 1 − 0.25%, what the former buffer signed: this fill lands above it.
        const formerMaxLtv = MathLib.mulDivUp(
          tx.action.args.maxLtv,
          MathLib.WAD - DEFAULT_EXECUTION_LTV_BUFFER,
          MathLib.WAD - DEFAULT_EXECUTION_CAP_BUFFER,
        );
        expect(ltvAfter).toBeGreaterThan(formerMaxLtv);
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      'S-13 error: a Delever built at the safe LTV reverts and moves nothing once a 2% oracle drop puts its fill above the signed maxLtv',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const params = await setUp(anvilClient);
        const { delever } = await buildDelever(anvilClient, {
          quoteFor: recordedDeleverQuote,
          debtFor: debtAt(getSafeLtv(lltv)),
          params,
          collateralAssets,
        });
        const price = await readPrice(anvilClient);
        await expectDeleverRevert(anvilClient, {
          requirements: await delever.getRequirements(),
          data: delever.buildTx().data,
          errorName: 'LtvExceeded',
          beforeRevert: () =>
            anvilClient.setCode({
              address: marketParams.oracle,
              bytecode: constantPriceOracleCode((price * 98n) / 100n),
            }),
          params,
        });
      },
      leverageRoundTripTimeout,
    );
  });

  wbtcRecordedTest(
    'behavior: a recorded WBTC (8 decimals) to USDC (6 decimals) quote delevers an Ethereum WBTC/USDC position, selling the quoted collateral, repaying at least minRepayAssets and lowering the LTV',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const params = wbtcUsdcMarketParams;
      const collateralAssets = parseUnits('1', 8);
      const { leverageData, quote, after } = await deleverRoundTrip(anvilClient, {
        params,
        collateralAssets,
        // Debt above the quote's buyAmount, so the whole output repays it.
        debtFor: () => parseUnits('30000', 6),
        quoteFor: (deadline) =>
          fetchZeroExQuote({
            chainId: mainnet.id,
            kind: 'delever',
            marketParams: params,
            userAddress: user,
            amount: wbtcDeleverRoute.amount,
            slippage,
            deadline,
            apiKey: 'recorded',
            unsafeSkipSignatureVerification: true, // the fixture response is unsigned
            fetch: recordedZeroExFetch(wbtcDeleverRoute.response),
          }),
      });
      expect(quote.sellAmount).toBe(wbtcDeleverRoute.amount);
      const price = leverageData.market.price;
      assert(price != null);
      const ltvBefore = leverageData.position.ltv;
      assert(ltvBefore != null);
      const ltvAfter = MathLib.wDivUp(
        leverageData.market.toBorrowAssets(after.borrowShares),
        MathLib.mulDivDown(after.collateral, price, ORACLE_PRICE_SCALE),
      );
      expect(ltvAfter).toBeLessThan(ltvBefore);
    },
    leverageRoundTripTimeout,
  );

  movedPoolTest(
    'S-29 error: a Delever whose pool moves past its floor after the quote reverts and leaves the position unchanged',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { user: userQuote, mover } = zeroExMovedPoolQuotes.delever;
      const { delever } = await buildDelever(anvilClient, {
        quoteFor: (deadline) =>
          fetchZeroExQuote({
            chainId: base.id,
            kind: 'delever',
            marketParams,
            userAddress: user,
            amount: BigInt(userQuote.sellAmount ?? 0),
            slippage,
            deadline,
            apiKey: 'recorded',
            unsafeSkipSignatureVerification: true, // the fixture response is unsigned
            fetch: recordedZeroExFetch(userQuote),
          }),
      });
      const tx = delever.buildTx();
      const { functionName, args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });

      await expectDeleverRevert(anvilClient, {
        requirements: await delever.getRequirements(),
        data: tx.data,
        // The pool now pays less than the quote's floor, which the SDK signs as minRepayAssets (argument 2).
        errorName: 'TooMuchSlippage',
        errorArgs: ([token, expected, actual]) => {
          expect(token).toBe(marketParams.loanToken);
          expect(expected).toBe(args[2]);
          expect(actual as bigint).toBeLessThan(expected as bigint);
        },
        beforeRevert: async () => {
          // Before the mover, the same Delever executes.
          await anvilClient.simulateContract({
            account: user,
            address: bundle,
            abi: zeroExLeverageBundlesV1Abi,
            functionName,
            args,
          } as never);
          await executeZeroExPoolMover(anvilClient, mover);
        },
      });
    },
    leverageRoundTripTimeout,
  );

  describe('a Delever near liquidation signs a maxLtv below the LLTV, on the registry bundle', () => {
    const { lltv } = marketParams;
    /** 99.8% of the LLTV: 85.828% on this 86% LLTV market. */
    const nearLltv = (lltv * 998n) / 1000n;
    const valueOf = (collateralAssets: bigint, price: bigint) =>
      MathLib.mulDivDown(collateralAssets, price, ORACLE_PRICE_SCALE);
    const signedArgs = (data: Hex) =>
      decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data }).args as readonly [
        MarketParams,
        bigint,
        bigint,
        Hex,
        bigint,
        bigint,
      ];

    recordedTest(
      '[INV-12] behavior: selling 0.1% of the collateral from 85.83% LTV signs LLTV − 1, where the former rule signed above the LLTV, and executes',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const { leverageData, quote, delever } = await buildDelever(anvilClient, {
          quoteFor: recordedDeleverQuote,
          debtFor: (price) => MathLib.wMulDown(valueOf(collateral, price), nearLltv),
        });
        expect(quote.sellAmount * 1000n).toBe(collateral);
        const ltvBefore = leverageData.position.ltv;
        assert(ltvBefore != null);
        expect(ltvBefore).toBeGreaterThan(getSafeLtv(lltv));
        expect(ltvBefore).toBeLessThan(lltv);
        const tx = delever.buildTx();
        // The former rule's ceiling, the LTV of doing nothing over 1 − 0.25%, is above the LLTV here (about 86.04%).
        expect(
          MathLib.mulDivUp(ltvBefore, MathLib.WAD, MathLib.WAD - DEFAULT_EXECUTION_CAP_BUFFER),
        ).toBeGreaterThan(lltv);
        expect(signedArgs(tx.data)[4]).toBe(lltv - 1n);
        expect(tx.action.args.maxLtv).toBe(lltv - 1n);

        await sendInNextBlockAs(anvilClient, {
          from: user,
          txs: [...(await delever.getRequirements()), tx],
        });

        const after = await readPosition(anvilClient);
        expect(after.collateral).toBe(collateral - quote.sellAmount);
        const ltvAfter = MathLib.wDivUp(
          leverageData.market.toBorrowAssets(after.borrowShares),
          valueOf(after.collateral, leverageData.market.price as bigint),
        );
        expect(ltvAfter).toBeLessThan(ltvBefore);
        expect(ltvAfter).toBeLessThan(lltv - 1n);
      },
      leverageRoundTripTimeout,
    );

    /**
     * The one final state the LLTV bound refuses and Blue accepts: a debt exactly at Blue's limit, `B = V × LLTV`
     * with `V` the collateral value left, which takes a fill exactly at the signed floor (Blue checks health before
     * any surplus is repaid). Built on a zero-rate copy of the market, so the debt does not move between blocks:
     * the SDK builds the Delever at the market's oracle price from 85.83% LTV, with the recorded quote's floor
     * raised to what the swap delivers at the fork block, and `oracleAt` then pins the oracle at the price that
     * values the collateral left at a chosen number of loan units around `V`.
     */
    const buildAtBlueLimit = async (client: AnvilTestClient) => {
      const params = await setUpLltvMarket(client, {
        marketParams: new MarketParams({ ...marketParams, irm: zeroAddress }),
        lltv,
        liquidity: parseUnits('10000', 6),
      });
      const debtFor = (price: bigint) => MathLib.wMulDown(valueOf(collateral, price), nearLltv);
      const quoteWith = (response: typeof deleverRoute.response) => (deadline: bigint) =>
        fetchZeroExQuote({
          chainId: base.id,
          kind: 'delever',
          marketParams: params,
          userAddress: user,
          amount: deleverRoute.amount,
          slippage,
          deadline,
          apiKey: 'recorded',
          unsafeSkipSignatureVerification: true, // the fixture response is unsigned
          fetch: recordedZeroExFetch(response),
        });

      // What the recorded swap delivers at the fork block, read from a run that is then undone.
      const snapshot = await client.snapshot();
      const dryRun = await buildDelever(client, {
        quoteFor: quoteWith(deleverRoute.response),
        debtFor,
        params,
      });
      await sendInNextBlockAs(client, {
        from: user,
        txs: [...(await dryRun.delever.getRequirements()), dryRun.delever.buildTx()],
      });
      const delivered = await repaidInLatestBlock(client, { params });
      await client.revert({ id: snapshot });
      const { minBuyAmount } = deleverRoute.response;
      assert(minBuyAmount !== undefined);
      const recordedFloor = BigInt(minBuyAmount);
      expect(delivered).toBeGreaterThan(recordedFloor);

      // The same quote with its floor at the delivered amount, in the response and in the Settler's slippage check.
      const word = (value: bigint) => value.toString(16).padStart(64, '0');
      const { data } = deleverRoute.response.transaction;
      expect(data.split(word(recordedFloor))).toHaveLength(2);
      const exactFloorResponse = {
        ...deleverRoute.response,
        minBuyAmount: delivered.toString(),
        transaction: {
          ...deleverRoute.response.transaction,
          data: data.replace(word(recordedFloor), word(delivered)) as Hex,
        },
      };

      // A debt left that is a whole number of loan units at exactly the LLTV: a multiple of 43 at 86%.
      let debtLeft = 0n;
      const { delever } = await buildDelever(client, {
        quoteFor: quoteWith(exactFloorResponse),
        debtFor: (price) => {
          const borrowed = debtFor(price);
          debtLeft = borrowed - delivered - ((borrowed - delivered) % 43n);
          return debtLeft + delivered;
        },
        params,
      });
      const collateralLeft = collateral - deleverRoute.amount;
      const valueAtLimit = (debtLeft * 50n) / 43n;
      expect(MathLib.wMulDown(valueAtLimit, lltv)).toBe(debtLeft);
      expect(MathLib.wDivUp(debtLeft, valueAtLimit)).toBe(lltv);
      const tx = delever.buildTx();
      const args = signedArgs(tx.data);
      expect(args[2]).toBe(delivered);
      expect(args[4]).toBe(lltv - 1n);
      return {
        params,
        tx,
        args,
        requirements: await delever.getRequirements(),
        debtLeft,
        collateralLeft,
        valueAtLimit,
        /** Pins the oracle at the lowest price that values the collateral left at `value` loan units. */
        oracleAt: async (value: bigint) => {
          const price = MathLib.mulDivUp(value, ORACLE_PRICE_SCALE, collateralLeft);
          expect(valueOf(collateralLeft, price)).toBe(value);
          await client.setCode({
            address: params.oracle,
            bytecode: constantPriceOracleCode(price),
          });
        },
        withMaxLtv: (maxLtv: bigint) =>
          encodeFunctionData({
            abi: zeroExLeverageBundlesV1Abi,
            functionName: 'zeroExLeverageBundlesV1Delever',
            args: [args[0], args[1], args[2], args[3], maxLtv, args[5]] as never,
          }),
      };
    };

    const readDebt = async (client: AnvilTestClient, params: MarketParams) => {
      const [, , totalBorrowAssets, totalBorrowShares] = await client.readContract({
        address: getChainAddresses(client.chain.id).blue,
        abi: blueAbi,
        functionName: 'market',
        args: [params.id],
      });
      const { borrowShares, collateral: collateralAssets } = await readPosition(client, { params });
      return {
        collateral: collateralAssets,
        debt: MarketUtils.toBorrowAssets(
          borrowShares,
          { totalBorrowAssets, totalBorrowShares },
          'Up',
        ),
      };
    };

    recordedTest(
      "[INV-12] error: a fill at the signed floor that ends exactly at the LLTV, which Blue's health check accepts, reverts with LtvExceeded at the signed LLTV − 1",
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const built = await buildAtBlueLimit(anvilClient);
        await expectDeleverRevert(anvilClient, {
          requirements: built.requirements,
          data: built.tx.data,
          errorName: 'LtvExceeded',
          params: built.params,
          beforeRevert: () => built.oracleAt(built.valueAtLimit),
        });
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      "behavior: the same fill ending exactly at the LLTV executes when maxLtv is the LLTV, the bundle's check then being Blue's own",
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const built = await buildAtBlueLimit(anvilClient);
        await built.oracleAt(built.valueAtLimit);
        await sendInNextBlockAs(anvilClient, {
          from: user,
          txs: [...built.requirements, { to: built.tx.to, data: built.withMaxLtv(lltv) }],
        });
        expect(await readDebt(anvilClient, built.params)).toEqual({
          collateral: built.collateralLeft,
          debt: built.debtLeft,
        });
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      'behavior: the same Delever, signed at LLTV − 1, executes when the collateral left is worth one loan unit more',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const built = await buildAtBlueLimit(anvilClient);
        await built.oracleAt(built.valueAtLimit + 1n);
        await sendInNextBlockAs(anvilClient, {
          from: user,
          txs: [...built.requirements, built.tx],
        });
        const after = await readDebt(anvilClient, built.params);
        expect(after).toEqual({ collateral: built.collateralLeft, debt: built.debtLeft });
        // One loan unit of value above Blue's limit: the LTV is below the LLTV after rounding up.
        expect(MathLib.wDivUp(after.debt, built.valueAtLimit + 1n)).toBeLessThan(lltv);
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      "error: one loan unit of value less and Blue's own health check refuses the fill, even with maxLtv at the LLTV",
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const built = await buildAtBlueLimit(anvilClient);
        await expectDeleverRevert(anvilClient, {
          requirements: built.requirements,
          data: built.withMaxLtv(lltv),
          errorName: 'Error',
          errorArgs: (args) => expect(args).toEqual(['insufficient collateral']),
          params: built.params,
          beforeRevert: () => built.oracleAt(built.valueAtLimit - 1n),
        });
      },
      leverageRoundTripTimeout,
    );
  });

  liveTest.skipIf(liveBaseForkBlock == null)(
    'delevers with a live 0x quote against ZeroExLeverageBundlesV1 deployed at its taker',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const deadline = await liveLeverageDeadline();
      const quote = await fetchZeroExQuote({
        chainId: base.id,
        kind: 'delever',
        marketParams,
        userAddress: user,
        amount: deleverRoute.amount,
        slippage,
        deadline,
        apiKey: process.env.ZEROEX_API_KEY as string,
      });
      // Fork the block the quote was priced on, not the one read when this module loaded, then mine the block whose
      // leverage deadline is the one the quote carries.
      await anvilClient.reset({
        jsonRpcUrl: baseLeverageForkUrl,
        blockNumber: quote.blockNumber,
      });
      // `openPosition` mines its block 2 s after the latest one, and that block is the leverage data block: mine the
      // latest at the planned data block less 2 s, so the data block is exactly `deadline` less the window.
      await mineLeverageDataBlock(anvilClient, deadline - 2n);
      await deleverRoundTrip(anvilClient, {
        quoteFor: async (deleverDeadline) => {
          expect(deleverDeadline).toBe(deadline);
          return quote;
        },
      });
    },
    leverageRoundTripTimeout,
  );
});
