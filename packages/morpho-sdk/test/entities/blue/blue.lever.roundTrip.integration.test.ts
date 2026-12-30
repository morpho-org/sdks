import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams, MathLib, ORACLE_PRICE_SCALE, SharesMath } from '@morpho-org/blue-sdk';
import {
  blueAbi,
  readContractRestructured,
  vaultV2Abi,
  vaultV2BluePublicAllocatorAbi,
} from '@morpho-org/blue-sdk-viem';
import { markets } from '@morpho-org/morpho-test';
import {
  getChainAddresses,
  isShippedZeroExLeverageBundle,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
} from '@morpho-org/morpho-ts';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  concat,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  http,
  isAddressEqual,
  maxUint128,
  maxUint256,
  numberToHex,
  pad,
  parseAbi,
  parseEventLogs,
  parseUnits,
  zeroAddress,
} from 'viem';
import { base, mainnet } from 'viem/chains';
import { assert, beforeAll, describe, expect, onTestFinished, vi } from 'vitest';

import type { RecordedZeroExRoute } from '../../fixtures/zeroExRecordedRoutes.js';

import { zeroExLeverageBundlesV1Abi } from '../../../src/abis.js';
import {
  blueLever,
  buildTransactions,
  encodeLeverageAuthorization,
  computeLeverageOracleDeviation,
  ExcessiveSlippageToleranceError,
  fetchZeroExQuote,
  getExecutionMaxLtv,
  getSafeLtv,
  LEVERAGE_DEADLINE_WINDOW,
  LEVERAGE_MAX_ORACLE_DEVIATION,
  LeverageOraclePriceDeviationError,
  LeverageSlippageAboveLimitError,
  LeverageWorstFillLtvError,
  leverageDeadline,
  MAX_SLIPPAGE_TOLERANCE,
  morphoViemExtension,
  parseTransactionPlan,
  prepareBlueLever,
  serializeTransactionPlan,
  type ZeroExQuote,
} from '../../../src/index.js';
import {
  ethereumMarket,
  ethereumResponse,
  ethereumTest,
} from '../../fixtures/ethereumLeverageFork.js';
import { zeroExHighImpactQuotes } from '../../fixtures/zeroExHighImpactQuotes.js';
import {
  executeUniswapV3PoolMover,
  executeZeroExPoolMover,
  zeroExMovedPoolQuotes,
  zeroExMovedPoolUserFee,
} from '../../fixtures/zeroExMovedPool.js';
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
import { setUpSingleAdapterVaultV2, submitAndAcceptVaultV2Call } from '../../helpers/vaultV2.js';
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
  setZeroExQuoteDeadline,
} from '../../helpers/zeroExLeverageFork.js';

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../../helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const { user, slippage } = zeroExRegistryRecording;
/** The registry's deployed bundle on Base, where every test but the Ethereum replays runs. */
const { bundle } = zeroExRegistryRecording[base.id];
/** The registry's deployed bundle on the fork's chain. */
const bundleOn = (client: AnvilTestClient) =>
  zeroExRegistryRecording[client.chain.id as LeverageForkChainId].bundle;
/** Base exact-output quote buying 10 wstETH with WETH. */
const leverRoute = readZeroExRegistryQuote('b-wsteth-weth-out', 'lever');
const marketParams = markets[base.id].eth_wstEth;
const deposit = parseUnits('5', 18);

const forkAt = (forkBlockNumber: bigint | undefined) =>
  createViemTest(base, {
    forkUrl: baseLeverageForkUrl,
    chainId: base.id,
    forkBlockNumber,
  });

// One fork block for every recorded Base quote of this file: the Base leverage fork block.
const recordedTest = createViemTest(base, leverageFork[base.id].options);
const movedPoolTest = recordedTest;
const liveTest = forkAt(liveBaseForkBlock);
// The one exception: the high-impact quote predates the deployed bundle and forks its own block (see its fixture).
const highImpactTest = forkAt(BigInt(zeroExHighImpactQuotes.highImpact.blockNumber));
const highImpactControlTest = recordedTest;

beforeAll(() => {
  registerRecordedZeroExLeverageBundle(base.id);
  registerRecordedZeroExLeverageBundle(mainnet.id);
});

/** Funds the user and builds a Lever of `collateralAssets` (default `deposit`) collateral from `quoteFor`'s quote, with the data read just before. */
const prepareLever = async (
  client: AnvilTestClient,
  {
    quoteFor,
    vaultAddresses,
    params = marketParams,
    collateralAssets = deposit,
    bundleDeployed = true,
  }: {
    readonly params?: MarketParams;
    readonly quoteFor: (deadline: bigint) => Promise<ZeroExQuote>;
    readonly vaultAddresses?: readonly Address[];
    readonly collateralAssets?: bigint;
    /** Whether the fork is at or after the leverage fork block, where the registry's bundle is deployed. */
    readonly bundleDeployed?: boolean;
  },
) => {
  if (bundleDeployed) {
    await deployedZeroExLeverageBundle(client);
  }
  await client.impersonateAccount({ address: user });
  await client.setBalance({ address: user, value: parseUnits('1', 18) });
  await client.deal({
    erc20: params.collateralToken,
    account: user,
    amount: collateralAssets,
  });
  const market = client.extend(morphoViemExtension()).morpho.blue(params, client.chain.id);
  const leverageData = await market.getLeverageData({
    userAddress: user,
    vaultAddresses,
  });
  assert(leverageData.market.price != null);
  const quote = await quoteFor(leverageDeadline(leverageData));
  const { timestamp: now } = await client.getBlock();
  const input = {
    leverageData,
    quote,
    slippage,
    collateralAssets,
    loanAssets: 0n,
    now,
  };
  type Overrides = Partial<
    Pick<
      Parameters<typeof market.lever>[0],
      'slippage' | 'quote' | 'collateralAssets' | 'loanAssets' | 'nativeAmount'
    >
  >;
  const leverWith = (overrides: Overrides = {}) =>
    market.lever({ ...input, userAddress: user, ...overrides });
  const restoreLever = async (overrides: Overrides = {}) =>
    buildTransactions(
      parseTransactionPlan(
        serializeTransactionPlan(
          await prepareBlueLever(client, {
            ...input,
            ...overrides,
            chainId: client.chain.id,
            account: user,
            marketParams: params,
          }),
        ),
      ),
    );
  return { quote, leverageData, leverWith, restoreLever };
};

/** The user's position, the user's and the bundle's loan-token and collateral-token balances. */
const readLeverState = async (client: AnvilTestClient, params = marketParams) => {
  const tokens = [params.loanToken, params.collateralToken];
  const balances = (account: Address) =>
    Promise.all(
      tokens.map((token) =>
        client.readContract({
          address: token,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [account],
        }),
      ),
    );
  return {
    position: await client.readContract({
      address: getChainAddresses(client.chain.id).blue,
      abi: blueAbi,
      functionName: 'position',
      args: [params.id, user],
    }),
    user: await balances(user),
    bundle: await balances(bundleOn(client)),
  };
};

const assertBundleCodeRead = async <T>(client: AnvilTestClient, run: () => Promise<T>) => {
  const request = vi.spyOn(client, 'request');
  try {
    const result = await run();
    const bundleReads = (
      request.mock.calls as readonly (readonly [
        { readonly method: string; readonly params?: unknown },
      ])[]
    ).filter(
      ([{ method, params }]) =>
        method === 'eth_getCode' && isAddressEqual((params as readonly [Address])[0], bundle),
    );
    expect(bundleReads.length).toBeGreaterThanOrEqual(1);
    return result;
  } finally {
    request.mockRestore();
  }
};

const leverRoundTrip = async (
  client: AnvilTestClient,
  options: {
    readonly params?: MarketParams;
    readonly quoteFor: (deadline: bigint) => Promise<ZeroExQuote>;
    readonly vaultAddresses?: readonly Address[];
    readonly beforeSend?: () => Promise<void>;
    readonly checkBundleCodeReads?: boolean;
    readonly useEntity?: boolean;
  },
) => {
  const { quote, leverWith, restoreLever } = await prepareLever(client, options);
  const lever = leverWith();
  const tx = lever.buildTx();
  await options.beforeSend?.();

  const params = options.params ?? marketParams;
  const bundleBalances = async () => (await readLeverState(client, params)).bundle;
  const balancesBefore = await bundleBalances();
  const { settler } = tx.action.args;
  assert(settler !== null);
  const routerBalances = () =>
    readSwapRouterBalances(client, {
      tokens: [params.loanToken, params.collateralToken],
      settler,
    });
  const routerBalancesBefore = await routerBalances();
  const requirements = options.checkBundleCodeReads
    ? await assertBundleCodeRead(client, () => lever.getRequirements())
    : await lever.getRequirements();
  const { blue } = getChainAddresses(client.chain.id);
  const isAuthorized = () =>
    client.readContract({
      address: blue,
      abi: blueAbi,
      functionName: 'isAuthorized',
      args: [user, tx.to],
    });
  const authorizedBefore = await isAuthorized();
  const transactions = options.useEntity
    ? [...requirements, tx]
    : await (options.checkBundleCodeReads
        ? assertBundleCodeRead(client, restoreLever)
        : restoreLever());
  const operationIndex = transactions.findIndex(({ action }) => action.type === 'blueLever');
  const restoredTx = transactions[operationIndex];
  expect(restoredTx).toEqual(tx);
  assert(restoredTx != null);
  const logs = await sendLever(client, {
    requirements: transactions.slice(0, operationIndex),
    tx: restoredTx,
    cleanup: transactions.slice(operationIndex + 1),
  });
  if (!options.useEntity) {
    // Like the entity, a plan leaves a grant and its approvals in place for the shipped bundle; it
    // approves a registered bundle exactly and revokes its grant.
    const shipped = isShippedZeroExLeverageBundle(client.chain.id, tx.to);
    const granted = transactions.some(({ action }) => action.type === 'blueAuthorization');
    expect(await isAuthorized()).toBe(authorizedBefore || (granted && shipped));
    for (const approval of transactions) {
      if (shipped || approval.action.type !== 'erc20Approval') continue;
      expect(
        await client.readContract({
          address: approval.to,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [user, restoredTx.to],
        }),
      ).toBe(0n);
    }
  }
  const [, borrowShares, collateral] = await client.readContract({
    address: blue,
    abi: blueAbi,
    functionName: 'position',
    args: [params.id, user],
  });
  expect(collateral).toBeGreaterThanOrEqual(deposit + quote.buyAmount);
  expect(borrowShares).toBeGreaterThan(0n);
  expect(await bundleBalances()).toEqual(balancesBefore);
  expect(await routerBalances()).toEqual(routerBalancesBefore);
  return { quote, tx, requirements, logs };
};

/** Returns the Lever calldata with the argument at `index` replaced. */
const withLeverArg = (
  data: Hex,
  { index, value }: { readonly index: number; readonly value: bigint },
): Hex => {
  const { functionName, args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data,
  });
  return encodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    functionName,
    args: args.map((arg, i) => (i === index ? value : arg)),
  } as never);
};

/**
 * Grants the Lever's prerequisites, then expects `data` to revert at the bundle, with the bundle's `errorName` or
 * Morpho Blue's `reason` when given, and sends it to show that nothing moves: the position and both balances stay.
 */
const expectLeverRevert = async (
  client: AnvilTestClient,
  {
    requirements,
    data,
    errorName,
    reason,
    beforeRevert,
    params = marketParams,
  }: {
    readonly requirements: readonly {
      readonly to: Address;
      readonly data: Hex;
    }[];
    readonly data: Hex;
    readonly errorName?: string;
    readonly reason?: string;
    readonly beforeRevert?: () => Promise<void>;
    readonly params?: MarketParams;
  },
) => {
  await sendInNextBlockAs(client, { from: user, txs: requirements });
  await beforeRevert?.();
  const before = await readLeverState(client, params);
  const { functionName, args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data,
  });
  const error = await client
    .simulateContract({
      account: user,
      address: bundle,
      abi: zeroExLeverageBundlesV1Abi,
      functionName,
      args,
    } as never)
    .catch((e: unknown) => e);
  assert(error instanceof BaseError);
  const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
  assert(reverted instanceof ContractFunctionRevertedError);
  if (errorName !== undefined) {
    expect(reverted.data?.errorName).toBe(errorName);
  }
  if (reason !== undefined) {
    expect(reverted.reason).toBe(reason);
  }

  // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
  const hash = await createWalletClient({
    chain: client.chain,
    transport: http(client.transport.url),
  }).sendTransaction({
    account: user,
    chain: client.chain,
    to: bundle,
    data,
    gas: 8_000_000n,
  });
  await client.mine({ blocks: 1 });
  expect((await client.getTransactionReceipt({ hash })).status).toBe('reverted');
  expect(await readLeverState(client, params)).toEqual(before);
};

const oracleAbi = parseAbi(['function price() view returns (uint256)']);

/** Replaces the market oracle's code with a contract that returns `price` to any call, for Blue, the bundle and the SDK. */
const etchOraclePrice = async (client: AnvilTestClient, price: bigint) => {
  await client.setCode({
    address: marketParams.oracle,
    // PUSH32 price, PUSH1 0, MSTORE, PUSH1 32, PUSH1 0, RETURN.
    bytecode: concat(['0x7f', pad(numberToHex(price), { size: 32 }), '0x60005260206000f3']),
  });
  expect(
    await client.readContract({
      address: marketParams.oracle,
      abi: oracleAbi,
      functionName: 'price',
    }),
  ).toBe(price);
};

const readOraclePrice = (client: AnvilTestClient) =>
  client.readContract({
    address: marketParams.oracle,
    abi: oracleAbi,
    functionName: 'price',
  });

const recordedLeverQuote = (deadline: bigint) =>
  fetchZeroExQuote({
    chainId: base.id,
    kind: 'lever',
    marketParams: marketParams,
    userAddress: user,
    amount: leverRoute.amount,
    slippage,
    deadline,
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(leverRoute.response),
  });

/** A recorded exact-output quote for this file's market, replayed with the deadline the Lever signs. */
const recordedQuote = (response: RecordedZeroExRoute['response']) => (deadline: bigint) =>
  fetchZeroExQuote({
    chainId: base.id,
    kind: 'lever',
    marketParams,
    userAddress: user,
    amount: BigInt(response.buyAmount),
    slippage,
    deadline,
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(response),
  });

const allocatorPenalty = MathLib.WAD / 200n;
const sourceFor = (params: MarketParams) =>
  new MarketParams({
    ...params,
    lltv:
      params.lltv === 945_000_000_000_000_000n
        ? 860_000_000_000_000_000n
        : 945_000_000_000_000_000n,
  });

/**
 * Leaves the Lever's market one loan-token unit of liquidity and puts a Vault V2's assets in another market of the same
 * tokens, pullable by the BluePublicAllocator into the Lever's market at a 0.5% penalty.
 */
const setUpPaidReallocation = async (
  client: AnvilTestClient,
  { params = marketParams, vaultAssets = parseUnits('100', 18) } = {},
) => {
  const sourceMarketParams = sourceFor(params);
  const { blue, vaultV2BluePublicAllocator: allocator } = getChainAddresses(client.chain.id);
  assert(allocator != null);
  const { lastUpdate } = await readContractRestructured(client, {
    address: blue,
    abi: blueAbi,
    functionName: 'market',
    args: [sourceMarketParams.id],
  });
  if (lastUpdate === 0n) {
    await client.writeContract({
      address: blue,
      abi: blueAbi,
      functionName: 'createMarket',
      args: [sourceMarketParams],
    });
  }
  const { vault, adapter, depositAndAllocate } = await setUpSingleAdapterVaultV2(client, {
    asset: params.loanToken,
    markets: [sourceMarketParams, params],
  });
  await depositAndAllocate({
    assets: vaultAssets,
    perMarket: [{ market: sourceMarketParams, assets: vaultAssets }],
  });
  await submitAndAcceptVaultV2Call(client, {
    vault,
    data: encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'setIsAllocator',
      args: [allocator, true],
    }),
  });
  for (const [functionName, args] of [
    ['setIsActiveAdapter', [vault, adapter, true]],
    ['setAbsoluteCap', [vault, adapter, params, maxUint128]],
    ['setCanPullFromMarket', [vault, adapter, sourceMarketParams, true]],
    ['setPenalty', [vault, allocatorPenalty]],
  ] as const) {
    await client.writeContract({
      address: allocator,
      abi: vaultV2BluePublicAllocatorAbi,
      functionName,
      args,
    } as Parameters<typeof client.writeContract>[0]);
  }

  const { totalSupplyAssets, totalBorrowAssets } = await readContractRestructured(client, {
    address: blue,
    abi: blueAbi,
    functionName: 'market',
    args: [params.id],
  });
  const drained = totalSupplyAssets - totalBorrowAssets - 1n;
  const price = await client.readContract({
    address: params.oracle,
    abi: oracleAbi,
    functionName: 'price',
  });
  const backing = MathLib.mulDivUp(2n * drained, ORACLE_PRICE_SCALE, price);
  await client.deal({
    erc20: params.collateralToken,
    amount: backing,
  });
  await client.approve({
    address: params.collateralToken,
    args: [blue, backing],
  });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'supplyCollateral',
    args: [params, backing, client.account.address, '0x'],
  });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'borrow',
    args: [params, drained, 0n, client.account.address, client.account.address],
  });
  const sourceShares = async () => {
    const [shares] = await client.readContract({
      address: blue,
      abi: blueAbi,
      functionName: 'position',
      args: [sourceMarketParams.id, adapter],
    });
    return shares;
  };
  return { vault, adapter, sourceShares };
};

/** The user's debt on the Lever's market, rounded up as Blue rounds it against the user. */
const userDebt = async (client: AnvilTestClient, params = marketParams) => {
  const { blue } = getChainAddresses(client.chain.id);
  const [, borrowShares] = await client.readContract({
    address: blue,
    abi: blueAbi,
    functionName: 'position',
    args: [params.id, user],
  });
  const [, , totalBorrowAssets, totalBorrowShares] = await client.readContract({
    address: blue,
    abi: blueAbi,
    functionName: 'market',
    args: [params.id],
  });
  return SharesMath.toAssets(borrowShares, totalBorrowAssets, totalBorrowShares, 'Up');
};

/** Whether building the Lever throws, and what. */
const buildError = (build: () => unknown): unknown => {
  try {
    build();
  } catch (caught) {
    return caught;
  }
};

/** Grants the requirements and sends `tx` in one block, then returns the decoded Blue and ERC20 logs of `tx`. */
const sendLever = async (
  client: AnvilTestClient,
  {
    requirements,
    tx,
    cleanup = [],
  }: {
    readonly requirements: readonly {
      readonly to: Address;
      readonly data: Hex;
    }[];
    readonly tx: { readonly to: Address; readonly data: Hex };
    readonly cleanup?: readonly { readonly to: Address; readonly data: Hex }[];
  },
) => {
  const hashes = await sendInNextBlockAs(client, {
    from: user,
    txs: [...requirements, tx, ...cleanup],
  });
  const hash = hashes[requirements.length];
  assert(hash != null);
  const receipt = await client.getTransactionReceipt({ hash });
  expect(receipt.to != null && isAddressEqual(receipt.to, bundleOn(client))).toBe(true);
  return parseEventLogs({ abi: [...blueAbi, ...erc20Abi], logs: receipt.logs });
};

/** Loan-token transfers between the bundle's approval of AllowanceHolder and its reset exclude Blue and allocator flows. */
const swapSpend = (
  logs: Awaited<ReturnType<typeof sendLever>>,
  { loanToken, spender }: { readonly loanToken: Address; readonly spender: Address },
) => {
  const tokenLogs = logs.filter((log) => isAddressEqual(log.address, loanToken));
  const approvalAmount = (log: (typeof tokenLogs)[number]) =>
    log.eventName === 'Approval' &&
    isAddressEqual(log.args.owner, spender) &&
    isAddressEqual(log.args.spender, ZERO_EX_ALLOWANCE_HOLDER_ADDRESS)
      ? log.args.value
      : undefined;
  const start = tokenLogs.findIndex((log) => (approvalAmount(log) ?? 0n) > 0n);
  const end = tokenLogs.findLastIndex((log) => approvalAmount(log) === 0n);
  assert(start >= 0 && end > start);
  return tokenLogs.slice(start + 1, end).reduce((spent, log) => {
    if (log.eventName !== 'Transfer') {
      return spent;
    }
    const { from, to, value } = log.args;
    return (
      spent +
      (isAddressEqual(from, spender) ? value : 0n) -
      (isAddressEqual(to, spender) ? value : 0n)
    );
  }, 0n);
};

describe.sequential('MorphoBlue.lever round trip through 0x on Base and Ethereum forks', () => {
  for (const withReallocation of [false, true]) {
    ethereumTest(
      `Ethereum: replays a recorded USDC to WETH Lever ${withReallocation ? 'with' : 'without'} a paid reallocation`,
      async ({ client }) => {
        const fork = client as AnvilTestClient;
        const allocation = withReallocation
          ? await setUpPaidReallocation(fork, {
              params: ethereumMarket,
              vaultAssets: parseUnits('5000', 6),
            })
          : undefined;
        const before = await allocation?.sourceShares();
        const balance = (account: Address) =>
          fork.readContract({
            address: ethereumMarket.loanToken,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [account],
          });
        const vaultBefore = allocation && (await balance(allocation.vault));
        const userBefore = await balance(user);
        const { tx, logs } = await leverRoundTrip(fork, {
          params: ethereumMarket,
          vaultAddresses: allocation ? [allocation.vault] : [],
          quoteFor: (deadline) =>
            fetchZeroExQuote({
              chainId: mainnet.id,
              kind: 'lever',
              marketParams: ethereumMarket,
              userAddress: user,
              amount: BigInt(ethereumResponse.buyAmount),
              slippage,
              deadline,
              apiKey: 'recorded',
              unsafeSkipSignatureVerification: true, // the fixture response is unsigned
              fetch: recordedZeroExFetch(ethereumResponse),
            }),
        });
        expect(tx.action.args.reallocations).toBe(withReallocation ? 1 : 0);
        const debt = await userDebt(fork, ethereumMarket);
        expect(debt).toBeLessThanOrEqual(tx.action.args.maxBorrowAssets);
        const { position } = await readLeverState(fork, ethereumMarket);
        const spent = swapSpend(logs, {
          loanToken: ethereumMarket.loanToken,
          spender: bundleOn(fork),
        });
        expect(spent).toBeGreaterThan(0n);
        const expectedDebt = spent + tx.action.args.penaltyAssets;
        expect(expectedDebt).toBeLessThan(tx.action.args.maxBorrowAssets);
        // Blue rounds borrowed shares and the final asset-denominated debt up.
        expect(debt).toBeGreaterThanOrEqual(expectedDebt);
        expect(debt).toBeLessThanOrEqual(expectedDebt + 1n);
        expect(await balance(user)).toBe(userBefore);
        const realizedPrice = MathLib.mulDivDown(spent, ORACLE_PRICE_SCALE, position[2] - deposit);
        expect(realizedPrice).toBeLessThanOrEqual(tx.action.args.oracleDeviation.worstPrice);
        if (allocation) {
          assert(before !== undefined && vaultBefore !== undefined);
          expect(await allocation.sourceShares()).toBeLessThan(before);
          expect(tx.action.args.penaltyAssets).toBeGreaterThan(0n);
          expect(await balance(allocation.vault)).toBe(vaultBefore + tx.action.args.penaltyAssets);
        }
      },
      leverageRoundTripTimeout,
    );
  }
  movedPoolTest(
    'S-29 error: a Lever whose pool moves past its maxSellAmount after the quote reverts and opens no position',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const usdcEth = markets[base.id].usdc_eth;
      const { user: userQuote, mover } = zeroExMovedPoolQuotes.lever;
      const { blue } = getChainAddresses(base.id);
      await deployedZeroExLeverageBundle(anvilClient);
      await anvilClient.impersonateAccount({ address: user });
      await anvilClient.setBalance({
        address: user,
        value: parseUnits('1', 18),
      });
      await anvilClient.deal({
        erc20: usdcEth.collateralToken,
        account: user,
        amount: parseUnits('1', 18),
      });
      const market = anvilClient.extend(morphoViemExtension()).morpho.blue(usdcEth, base.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const { timestamp: now } = await anvilClient.getBlock();
      const lever = market.lever({
        userAddress: user,
        leverageData,
        quote: await fetchZeroExQuote({
          chainId: base.id,
          kind: 'lever',
          marketParams: usdcEth,
          userAddress: user,
          amount: BigInt(userQuote.buyAmount),
          slippage,
          deadline: leverageDeadline(leverageData),
          apiKey: 'recorded',
          unsafeSkipSignatureVerification: true, // the fixture response is unsigned
          fetch: recordedZeroExFetch(userQuote),
        }),
        slippage,
        collateralAssets: parseUnits('1', 18),
        loanAssets: 0n,
        now,
      });
      const tx = lever.buildTx();
      const { functionName, args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      const simulate = () =>
        anvilClient.simulateContract({
          account: user,
          address: bundle,
          abi: [
            ...zeroExLeverageBundlesV1Abi,
            // 0x Settler's minimum-output revert, raised when the swap delivers less than its slippage struct's floor.
            ...parseAbi(['error TooMuchSlippage(address token, uint256 expected, uint256 actual)']),
          ],
          functionName,
          args,
        } as never);
      const position = () =>
        anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'position',
          args: [usdcEth.id, user],
        });
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: await lever.getRequirements(),
      });
      // Before the mover, the same Lever executes.
      await simulate();
      await executeZeroExPoolMover(anvilClient, mover);
      const before = await position();

      const error = await simulate().catch((e: unknown) => e);
      assert(error instanceof BaseError);
      const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
      assert(reverted instanceof ContractFunctionRevertedError);
      // The pool now delivers less than minCollateralToBuy (argument 3), the output floor the Lever signs.
      expect(reverted.data?.errorName).toBe('TooMuchSlippage');
      const [token, expected, actual] = reverted.data?.args ?? [];
      expect(token).toBe(usdcEth.collateralToken);
      expect(expected).toBe(args[3]);
      expect(actual as bigint).toBeLessThan(expected as bigint);
      // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
      const hash = await createWalletClient({
        chain: anvilClient.chain,
        transport: http(anvilClient.transport.url),
      }).sendTransaction({
        account: user,
        chain: anvilClient.chain,
        to: bundle,
        data: tx.data,
        gas: 8_000_000n,
      });
      await anvilClient.mine({ blocks: 1 });
      expect((await anvilClient.getTransactionReceipt({ hash })).status).toBe('reverted');
      expect(await position()).toEqual(before);
      expect(before).toEqual([0n, 0n, 0n]);
    },
    leverageRoundTripTimeout,
  );

  movedPoolTest(
    'S-29 behavior: a Lever whose pool moves within its slippage after the quote executes, borrows more than without the move, and keeps every signed bound',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const usdcEth = markets[base.id].usdc_eth;
      const userCollateral = parseUnits('1', 18);
      const { user: userQuote } = zeroExMovedPoolQuotes.lever;
      const { blue } = getChainAddresses(base.id);
      await deployedZeroExLeverageBundle(anvilClient);
      await anvilClient.impersonateAccount({ address: user });
      await anvilClient.setBalance({
        address: user,
        value: parseUnits('1', 18),
      });
      await anvilClient.deal({
        erc20: usdcEth.collateralToken,
        account: user,
        amount: userCollateral,
      });
      const market = anvilClient.extend(morphoViemExtension()).morpho.blue(usdcEth, base.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const { timestamp: now } = await anvilClient.getBlock();
      const lever = market.lever({
        userAddress: user,
        leverageData,
        quote: await fetchZeroExQuote({
          chainId: base.id,
          kind: 'lever',
          marketParams: usdcEth,
          userAddress: user,
          amount: BigInt(userQuote.buyAmount),
          slippage,
          deadline: leverageDeadline(leverageData),
          apiKey: 'recorded',
          unsafeSkipSignatureVerification: true, // the fixture response is unsigned
          fetch: recordedZeroExFetch(userQuote),
        }),
        slippage,
        collateralAssets: userCollateral,
        loanAssets: 0n,
        now,
      });
      const tx = lever.buildTx();
      const { args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      const minCollateralToBuy = args[3] as bigint;
      const maxBorrowAssets = args[4] as bigint;
      const maxLtv = args[6] as bigint;
      const { settler } = tx.action.args;
      assert(settler !== null);
      const position = () =>
        anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'position',
          args: [usdcEth.id, user],
        });
      const debt = async () => {
        const [, borrowShares] = await position();
        const [, , totalBorrowAssets, totalBorrowShares] = await anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'market',
          args: [usdcEth.id],
        });
        return SharesMath.toAssets(borrowShares, totalBorrowAssets, totalBorrowShares, 'Up');
      };
      const tokens = [usdcEth.loanToken, usdcEth.collateralToken];
      const bundleBalances = () =>
        Promise.all(
          tokens.map((token) =>
            anvilClient.readContract({
              address: token,
              abi: erc20Abi,
              functionName: 'balanceOf',
              args: [bundle],
            }),
          ),
        );
      const routerBalances = () => readSwapRouterBalances(anvilClient, { tokens, settler });
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: await lever.getRequirements(),
      });
      const snapshot = await anvilClient.snapshot();
      // The same Lever without the move: the exact-output swap sells the quote's maxSellAmount, 0x's refund route
      // sells the WETH above buyAmount back, and the bundle repays the USDC left over.
      await sendInNextBlockAs(anvilClient, { from: user, txs: [tx] });
      const unmovedDebt = await debt();
      await anvilClient.revert({ id: snapshot });

      // 1,000 USDC bought from the quote's own pool makes the Lever's swap cost about 0.23% more (its debt goes from
      // 73,246,663 to 73,416,108 USDC units), less than the quote's 0.5% slippage (maxSellAmount 73,627,677).
      await executeUniswapV3PoolMover(anvilClient, {
        tokenIn: usdcEth.loanToken,
        tokenOut: usdcEth.collateralToken,
        fee: zeroExMovedPoolUserFee,
        amountIn: parseUnits('1000', 6),
      });
      const bundleBefore = await bundleBalances();
      const routerBefore = await routerBalances();
      await sendInNextBlockAs(anvilClient, { from: user, txs: [tx] });

      const movedDebt = await debt();
      const [, , collateral] = await position();
      // The move bit: the swap kept less USDC to repay, so the Lever ends with more debt, still within its borrow.
      expect(movedDebt).toBeGreaterThan(unmovedDebt);
      expect(movedDebt).toBeLessThanOrEqual(maxBorrowAssets);
      expect(collateral).toBeGreaterThanOrEqual(userCollateral + minCollateralToBuy);
      const price = await anvilClient.readContract({
        address: usdcEth.oracle,
        abi: oracleAbi,
        functionName: 'price',
      });
      expect(
        MathLib.wDivUp(movedDebt, MathLib.mulDivDown(collateral, price, ORACLE_PRICE_SCALE)),
      ).toBeLessThanOrEqual(maxLtv);
      expect(await bundleBalances()).toEqual(bundleBefore);
      expect(await routerBalances()).toEqual(routerBefore);
    },
    leverageRoundTripTimeout,
  );

  highImpactTest(
    '[INV-16] error: a real 0x quote whose price impact puts its worst price more than 15% above the oracle is refused by blueLever and MorphoBlue.lever, which encode nothing',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // Enough collateral for the worst fill to pass Blue's health check and maxLtv, which the builder checks
      // before the oracle deviation.
      const collateralAssets = parseUnits('200', 18);
      // The quote names the recording's substitute bundle as taker: the SDK resolves it as Base's bundle for this
      // build only, and nothing is sent to it.
      shipZeroExLeverageBundle(base.id, zeroExHighImpactQuotes.highImpactBundle);
      onTestFinished(() => registerRecordedZeroExLeverageBundle(base.id));
      const { quote, leverageData, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedQuote(zeroExHighImpactQuotes.highImpact),
        collateralAssets,
        bundleDeployed: false,
      });
      assert(quote.mode === 'exactOutput');
      const before = await readLeverState(anvilClient);
      // The market oracle is the fork's own: the deviation comes from the quote's price impact alone.
      const oraclePrice = await readOraclePrice(anvilClient);
      const { deviation } = computeLeverageOracleDeviation({
        operation: 'lever',
        oraclePrice,
        limits: {
          minCollateralToBuy: quote.buyAmount,
          maxSwapIn: quote.maxSellAmount,
        },
      });
      expect(deviation).toBeGreaterThan(LEVERAGE_MAX_ORACLE_DEVIATION);
      const refusal = (build: () => unknown) => {
        try {
          build();
        } catch (error) {
          return error;
        }
        assert.fail('the Lever was encoded');
      };

      for (const error of [
        refusal(() => leverWith()),
        refusal(() =>
          blueLever({
            market: { chainId: base.id, marketParams },
            args: {
              userAddress: user,
              leverageData,
              quote,
              slippage,
              collateralAssets,
              loanAssets: 0n,
            },
          }),
        ),
      ]) {
        expect(error).toBeInstanceOf(LeverageOraclePriceDeviationError);
        expect(error).toMatchObject({ oraclePrice, deviation });
      }
      expect(await readLeverState(anvilClient)).toEqual(before);
      expect(before.position).toEqual([0n, 0n, 0n]);
    },
    leverageRoundTripTimeout,
  );

  highImpactControlTest(
    '[INV-16] default: a normal-size quote on the same market passes the oracle check and levers onchain',
    async ({ client }) => {
      const { tx } = await leverRoundTrip(client as AnvilTestClient, {
        quoteFor: recordedQuote(zeroExHighImpactQuotes.control),
      });
      expect(tx.action.args.oracleDeviation.status).toBe('measured');
      expect(tx.action.args.oracleDeviation.deviation).toBeLessThanOrEqual(
        LEVERAGE_MAX_ORACLE_DEVIATION,
      );
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'replays a recorded exact-output quote against ZeroExLeverageBundlesV1 deployed at its taker',
    async ({ client }) => {
      await leverRoundTrip(client as AnvilTestClient, {
        quoteFor: recordedLeverQuote,
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'leaves pre-existing bundle authorization intact after executing the restored plan',
    async ({ client }) => {
      const fork = client as AnvilTestClient;
      await leverRoundTrip(fork, {
        quoteFor: recordedLeverQuote,
        beforeSend: async () => {
          await sendInNextBlockAs(fork, {
            from: user,
            txs: [encodeLeverageAuthorization({ chainId: base.id, isAuthorized: true })],
          });
        },
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "deadline: the Settler permit deadline 0x writes from the request keeps the Lever valid one second before the bundle deadline, while 0x's default one makes Settler revert with SignatureExpired before it",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const lever = leverWith();
      const tx = lever.buildTx();
      const deadline = readZeroExPermitDeadline(quote.transaction.data);
      const defaultDeadline = readZeroExPermitDeadline(leverRoute.response.transaction.data as Hex);
      const { functionName, args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      const inputs = zeroExLeverageBundlesV1Abi.find(
        (item) => item.type === 'function' && item.name === functionName,
      )?.inputs;
      const swapDataIndex = inputs?.findIndex(({ name }) => name === 'swapData') ?? -1;
      const deadlineIndex = inputs?.findIndex(({ name }) => name === 'deadline') ?? -1;
      expect(args[swapDataIndex]).toBe(quote.transaction.data);
      expect(args[deadlineIndex]).toBe(deadline);
      expect(defaultDeadline).toBeLessThan(deadline);
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: await lever.getRequirements(),
      });
      const snapshot = await anvilClient.snapshot();

      // The swap stays valid until the bundle deadline: the Lever succeeds one second before it.
      await anvilClient.setNextBlockTimestamp({ timestamp: deadline - 1n });
      const hash = await createWalletClient({
        chain: anvilClient.chain,
        transport: http(anvilClient.transport.url),
      }).sendTransaction({
        account: user,
        chain: anvilClient.chain,
        to: bundle,
        data: tx.data,
        gas: 8_000_000n,
      });
      await anvilClient.mine({ blocks: 1 });
      expect((await anvilClient.getTransactionReceipt({ hash })).status).toBe('success');

      // The same Lever with the recorded quote's own permit deadline, 0x's default, reverts in Settler once that
      // deadline passes, well before the bundle deadline.
      await anvilClient.revert({ id: snapshot });
      await anvilClient.setNextBlockTimestamp({
        timestamp: defaultDeadline + 1n,
      });
      await anvilClient.mine({ blocks: 1 });
      const error = await anvilClient
        .simulateContract({
          account: user,
          address: bundle,
          abi: zeroExLeverageBundlesV1Abi,
          functionName,
          args: args.map((arg, i) =>
            i === swapDataIndex
              ? setZeroExQuoteDeadline(quote.transaction.data, defaultDeadline)
              : arg,
          ),
        } as never)
        .catch((e: unknown) => e);
      assert(error instanceof BaseError);
      const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
      assert(reverted instanceof ContractFunctionRevertedError);
      // Permit2's SignatureExpired(uint256), which Settler raises when the permit deadline has passed.
      expect(reverted.raw?.slice(0, 10)).toBe('0xcd21db4f');
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    '[S-23] deadline: once the signed bundle deadline has passed, the Lever reverts in ZeroExLeverageBundlesV1 with DeadlinePassed before Settler runs',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const lever = leverWith();
      const { functionName, args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: lever.buildTx().data,
      });
      const deadline = readZeroExPermitDeadline(quote.transaction.data);
      const deadlineIndex =
        zeroExLeverageBundlesV1Abi
          .find((item) => item.type === 'function' && item.name === functionName)
          ?.inputs.findIndex(({ name }) => name === 'deadline') ?? -1;
      expect(args[deadlineIndex]).toBe(deadline);
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: await lever.getRequirements(),
      });

      await anvilClient.setNextBlockTimestamp({ timestamp: deadline + 1n });
      await anvilClient.mine({ blocks: 1 });
      const error = await anvilClient
        .simulateContract({
          account: user,
          address: bundle,
          abi: zeroExLeverageBundlesV1Abi,
          functionName,
          args,
        } as never)
        .catch((e: unknown) => e);
      assert(error instanceof BaseError);
      const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
      assert(reverted instanceof ContractFunctionRevertedError);
      expect(reverted.data?.errorName).toBe('DeadlinePassed');
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'deadline: a Base AMM-only Lever the SDK quoted with its deadline lands at quote + 301 s, one second past the permit deadline 0x writes by default',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // 0x's default permit deadline is the quote block's timestamp plus 300 seconds.
      const defaultDeadline = readZeroExPermitDeadline(leverRoute.response.transaction.data as Hex);

      await leverRoundTrip(anvilClient, {
        quoteFor: recordedLeverQuote,
        // sendInNextBlockAs mines the Lever two seconds after the latest block.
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
    'behavior: a Lever funded with ETH wraps nativeAmount into WETH for the user, and pulls exactly that WETH back as loanAssets',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const { wNative } = getChainAddresses(base.id);
      assert(wNative != null);
      expect(isAddressEqual(marketParams.loanToken, wNative)).toBe(true);
      assert(quote.mode === 'exactOutput');
      const nativeAmount = quote.maxSellAmount / 4n;
      await anvilClient.setBalance({
        address: user,
        value: nativeAmount + parseUnits('1', 18),
      });
      const lever = leverWith({ loanAssets: nativeAmount, nativeAmount });
      const tx = lever.buildTx();
      expect(tx.value).toBe(nativeAmount);
      expect(decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data }).args[10]).toBe(
        wNative,
      );
      const before = await readLeverState(anvilClient);
      const ethBefore = await anvilClient.getBalance({ address: user });

      const requirements = await lever.getRequirements();
      const approvals = requirements.filter(({ action }) => action.type === 'erc20Approval');
      expect(approvals.map(({ to }) => to)).toContain(wNative);
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...requirements, tx],
      });

      const after = await readLeverState(anvilClient);
      const [, borrowShares, collateral] = after.position;
      expect(collateral).toBeGreaterThanOrEqual(deposit + quote.buyAmount);
      expect(borrowShares).toBeGreaterThan(0n);
      // The bundle wrapped nativeAmount into WETH for the user and pulled exactly that back as loanAssets.
      expect(after.user[0]).toBe(before.user[0]);
      expect(after.bundle).toEqual(before.bundle);
      expect(ethBefore - (await anvilClient.getBalance({ address: user }))).toBeGreaterThanOrEqual(
        nativeAmount,
      );
      expect(
        leverWith({ loanAssets: 0n }).buildTx().action.args.maxBorrowAssets -
          tx.action.args.maxBorrowAssets,
      ).toBe(nativeAmount);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "behavior: a Lever funded partly with ETH wraps nativeAmount into WETH and pulls the rest of loanAssets from the user's WETH",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, leverWith, restoreLever } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const { wNative } = getChainAddresses(base.id);
      assert(wNative != null);
      assert(quote.mode === 'exactOutput');
      const loanAssets = quote.maxSellAmount / 4n;
      const nativeAmount = loanAssets / 3n;
      const heldWNative = loanAssets - nativeAmount;
      expect(nativeAmount).toBeGreaterThan(0n);
      expect(nativeAmount).toBeLessThan(loanAssets);
      await anvilClient.deal({
        erc20: wNative,
        account: user,
        amount: heldWNative,
      });
      await anvilClient.setBalance({
        address: user,
        value: nativeAmount + parseUnits('1', 18),
      });
      const lever = leverWith({ loanAssets, nativeAmount });
      const tx = lever.buildTx();
      expect(tx.value).toBe(nativeAmount);
      const before = await readLeverState(anvilClient);
      expect(before.user[0]).toBe(heldWNative);
      const ethBefore = await anvilClient.getBalance({ address: user });

      const transactions = await restoreLever({ loanAssets, nativeAmount });
      expect(transactions.find(({ action }) => action.type === 'blueLever')).toEqual(tx);
      expect(
        transactions.find(
          ({ to, action }) => isAddressEqual(to, wNative) && action.type === 'erc20Approval',
        )?.action,
      ).toMatchObject({
        args: { amount: maxUint256 },
      });
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: transactions,
      });
      expect(
        await anvilClient.readContract({
          address: wNative,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [user, bundle],
        }),
      ).toBe(maxUint256);

      const after = await readLeverState(anvilClient);
      // The bundle pulled loanAssets: nativeAmount it wrapped from ETH, and only the rest from the WETH the user held.
      expect(after.user[0]).toBe(0n);
      expect(after.bundle).toEqual(before.bundle);
      expect(ethBefore - (await anvilClient.getBalance({ address: user }))).toBeGreaterThanOrEqual(
        nativeAmount,
      );
      const [, borrowShares, collateral] = after.position;
      expect(collateral).toBeGreaterThanOrEqual(deposit + quote.buyAmount);
      expect(borrowShares).toBeGreaterThan(0n);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    '[INV-14] [S-5] behavior: the recorded quote also levers through a bundle only registered with registerCustomAddresses, on its code check and exact approvals',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      unshipZeroExLeverageBundle(base.id);
      try {
        expect(isShippedZeroExLeverageBundle(base.id, bundle)).toBe(false);
        const { requirements } = await leverRoundTrip(anvilClient, {
          quoteFor: recordedLeverQuote,
          checkBundleCodeReads: true,
        });

        const approvals = requirements.filter(({ action }) => action.type === 'erc20Approval');
        expect(approvals.map(({ to }) => to)).toEqual([marketParams.collateralToken]);
        expect(decodeFunctionData({ abi: erc20Abi, data: approvals[0]!.data }).args).toEqual([
          bundle,
          deposit,
        ]);
        expect(
          await anvilClient.readContract({
            address: marketParams.collateralToken,
            abi: erc20Abi,
            functionName: 'allowance',
            args: [user, bundle],
          }),
        ).toBe(0n);
      } finally {
        shipZeroExLeverageBundle(base.id, bundle);
      }
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'S-12 behavior: a Lever filled below maxSellAmount repays the unspent borrow, so the final debt is below maxBorrowAssets and no loan token reaches the user',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(base.id);
      const debtOf = async () => {
        const [, borrowShares] = await client.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'position',
          args: [marketParams.id, user],
        });
        const [, , totalBorrowAssets, totalBorrowShares] = await client.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'market',
          args: [marketParams.id],
        });
        return SharesMath.toAssets(borrowShares, totalBorrowAssets, totalBorrowShares, 'Up');
      };
      const userLoanBalance = () =>
        client.readContract({
          address: marketParams.loanToken,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [user],
        });
      const before: { debt?: bigint; userLoan?: bigint } = {};

      const { quote, tx } = await leverRoundTrip(anvilClient, {
        quoteFor: recordedLeverQuote,
        beforeSend: async () => {
          before.debt = await debtOf();
          before.userLoan = await userLoanBalance();
        },
      });

      assert(quote.mode === 'exactOutput');
      assert(before.debt != null && before.userLoan != null);
      expect(quote.estimatedNetSellAmount).toBeLessThan(quote.maxSellAmount);
      expect((await debtOf()) - before.debt).toBeLessThan(tx.action.args.maxBorrowAssets);
      expect(await userLoanBalance()).toBe(before.userLoan - tx.action.args.loanAssets);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'replays a recorded quote while a paid public-allocator reallocation funds the borrow',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { vault, sourceShares } = await setUpPaidReallocation(anvilClient);
      const sourceSharesBefore = await sourceShares();
      const vaultBalanceBefore = await client.readContract({
        address: marketParams.loanToken,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [vault],
      });

      await leverRoundTrip(anvilClient, {
        quoteFor: recordedLeverQuote,
        vaultAddresses: [vault],
      });

      // The allocator moved the vault's supply out of the source market and the vault received its penalty.
      expect(await sourceShares()).toBeLessThan(sourceSharesBefore);
      expect(
        await client.readContract({
          address: marketParams.loanToken,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [vault],
        }),
      ).toBeGreaterThan(vaultBalanceBefore);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'behavior: a Lever whose reallocation penalty exceeds the loan deposit flash-loans exactly penaltyAssets - loanAssets from Blue, repays it in the same call and leaves the bundle empty',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(base.id);
      const { loanToken } = marketParams;
      const { vault } = await setUpPaidReallocation(anvilClient);
      const { leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
        vaultAddresses: [vault],
      });
      // Half the penalty of the deposit-free Lever: the user's loan deposit pays part of it, the flash loan the rest.
      const loanAssets = leverWith().buildTx().action.args.penaltyAssets / 2n;
      expect(loanAssets).toBeGreaterThan(0n);
      await anvilClient.deal({
        erc20: loanToken,
        account: user,
        amount: loanAssets,
      });
      const lever = leverWith({ loanAssets });
      const tx = lever.buildTx();
      const { penaltyAssets, maxBorrowAssets, minCollateralToBuy, reallocations } = tx.action.args;
      expect(reallocations).toBeGreaterThan(0);
      expect(penaltyAssets).toBeGreaterThan(loanAssets);
      const flashAssets = penaltyAssets - loanAssets;
      const requirements = await lever.getRequirements();
      const vaultBalance = () =>
        anvilClient.readContract({
          address: loanToken,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [vault],
        });
      const vaultBalanceBefore = await vaultBalance();
      const before = await readLeverState(anvilClient);
      expect(before.position).toEqual([0n, 0n, 0n]);

      const logs = await sendLever(anvilClient, { requirements, tx });

      expect(logs.flatMap((log) => (log.eventName === 'FlashLoan' ? [log.args] : []))).toEqual([
        {
          caller: getAddress(bundle),
          token: getAddress(loanToken),
          assets: flashAssets,
        },
      ]);
      const loanTransfers = logs.flatMap((log) =>
        log.eventName === 'Transfer' && isAddressEqual(log.address, loanToken) ? [log.args] : [],
      );
      // Blue lends the flash loan to the bundle and pulls the same amount back once the callback returns.
      expect(loanTransfers).toContainEqual({
        from: getAddress(blue),
        to: getAddress(bundle),
        value: flashAssets,
      });
      expect(loanTransfers).toContainEqual({
        from: getAddress(bundle),
        to: getAddress(blue),
        value: flashAssets,
      });
      // The vault receives exactly the signed penalty.
      expect((await vaultBalance()) - vaultBalanceBefore).toBe(penaltyAssets);

      const after = await readLeverState(anvilClient);
      expect(after.bundle).toEqual(before.bundle);
      expect(after.user).toEqual([before.user[0]! - loanAssets, before.user[1]! - deposit]);
      const [, borrowShares, collateral] = after.position;
      expect(borrowShares).toBeGreaterThan(0n);
      expect(collateral).toBeGreaterThanOrEqual(deposit + minCollateralToBuy);
      const debt = await userDebt(anvilClient);
      expect(debt).toBeGreaterThan(0n);
      expect(debt).toBeLessThanOrEqual(maxBorrowAssets);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'behavior: a Lever funded only by a loan-asset deposit pulls exactly loanAssets, puts all the bought collateral in the position, borrows at most maxBorrowAssets and leaves the bundle empty',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { loanToken, collateralToken } = marketParams;
      const { quote, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      assert(quote.mode === 'exactOutput');
      const loanAssets = quote.maxSellAmount / 2n;
      await anvilClient.deal({
        erc20: loanToken,
        account: user,
        amount: loanAssets,
      });
      const lever = leverWith({ collateralAssets: 0n, loanAssets });
      const tx = lever.buildTx();
      const { maxBorrowAssets, minCollateralToBuy, penaltyAssets } = tx.action.args;
      expect(penaltyAssets).toBe(0n);
      expect(minCollateralToBuy).toBe(quote.buyAmount);
      expect(maxBorrowAssets).toBe(quote.maxSellAmount - loanAssets);
      const requirements = await lever.getRequirements();
      // Only the loan deposit needs an allowance; the shipped bundle gets an unlimited one.
      const approvals = requirements.filter(({ action }) => action.type === 'erc20Approval');
      expect(approvals.map(({ to }) => to)).toEqual([loanToken]);
      expect(decodeFunctionData({ abi: erc20Abi, data: approvals[0]!.data }).args).toEqual([
        bundle,
        maxUint256,
      ]);
      const before = await readLeverState(anvilClient);
      expect(before.position).toEqual([0n, 0n, 0n]);

      const logs = await sendLever(anvilClient, { requirements, tx });

      expect(logs.filter((log) => log.eventName === 'FlashLoan')).toEqual([]);
      const transfers = (token: Address) =>
        logs.flatMap((log) =>
          log.eventName === 'Transfer' && isAddressEqual(log.address, token) ? [log.args] : [],
        );
      // The bundle pulls the user's loan deposit once, for exactly loanAssets, and sends the user nothing.
      expect(transfers(loanToken).filter(({ from }) => isAddressEqual(from, user))).toEqual([
        { from: getAddress(user), to: getAddress(bundle), value: loanAssets },
      ]);
      expect(
        [...transfers(loanToken), ...transfers(collateralToken)].filter(({ to }) =>
          isAddressEqual(to, user),
        ),
      ).toEqual([]);
      const bought = transfers(collateralToken)
        .filter(({ to }) => isAddressEqual(to, bundle))
        .reduce((total, { value }) => total + value, 0n);
      expect(bought).toBeGreaterThanOrEqual(minCollateralToBuy);

      const after = await readLeverState(anvilClient);
      expect(after.bundle).toEqual(before.bundle);
      expect(after.user).toEqual([before.user[0]! - loanAssets, before.user[1]]);
      const [, borrowShares, collateral] = after.position;
      expect(borrowShares).toBeGreaterThan(0n);
      // With no collateral deposit, the position holds exactly what the swap bought.
      expect(collateral).toBe(bought);
      const debt = await userDebt(anvilClient);
      expect(debt).toBeGreaterThan(0n);
      expect(debt).toBeLessThanOrEqual(maxBorrowAssets);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    '[INV-16] error: a Lever whose worst price is more than 15% above the oracle is refused with LeverageOraclePriceDeviationError, and nothing moves',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // At 80% of the market price, the quote's worst price is about 25% above the oracle.
      await etchOraclePrice(anvilClient, ((await readOraclePrice(anvilClient)) * 80n) / 100n);
      const { leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const before = await readLeverState(anvilClient);

      const error = (() => {
        try {
          leverWith().buildTx();
        } catch (caught) {
          return caught;
        }
      })();
      expect(error).toBeInstanceOf(LeverageOraclePriceDeviationError);
      expect((error as LeverageOraclePriceDeviationError).deviation).toBeGreaterThan(
        LEVERAGE_MAX_ORACLE_DEVIATION,
      );
      expect(await readLeverState(anvilClient)).toEqual(before);
      expect(before.position).toEqual([0n, 0n, 0n]);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    '[INV-16] behavior: a Lever whose worst price is far below the oracle is not refused and executes onchain',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // At twice the market price, the quote's worst price is about 50% below the oracle.
      await etchOraclePrice(anvilClient, (await readOraclePrice(anvilClient)) * 2n);
      const { tx } = await leverRoundTrip(anvilClient, {
        quoteFor: recordedLeverQuote,
      });

      expect(tx.action.args.oracleDeviation.status).toBe('measured');
      expect(tx.action.args.oracleDeviation.deviation).toBeLessThan(0n);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    '[DEFAULT_EXECUTION_LTV_BUFFER] a Lever far from the cap lands after a 0.99% oracle drop, and reverts with LtvExceeded once a drop puts its fill above the signed maxLtv',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      await etchOraclePrice(anvilClient, await readOraclePrice(anvilClient));
      const { leverWith } = await prepareLever(anvilClient, { quoteFor: recordedLeverQuote });
      const lever = leverWith();
      const tx = lever.buildTx();
      const { maxLtv, maxBorrowAssets, minCollateralToBuy } = tx.action.args;
      // The signed bound carries the whole 1%: the cap does not lower it.
      expect(maxLtv).toBeLessThan(getSafeLtv(marketParams.lltv));
      const requirements = await lever.getRequirements();
      const price = await readOraclePrice(anvilClient);
      // The 1% is written out: signing more room than that must fail here, up to share rounding.
      const worstFillLtv = MathLib.wDivUp(
        maxBorrowAssets,
        MathLib.mulDivDown(deposit + minCollateralToBuy, price, ORACLE_PRICE_SCALE),
      );
      expect(MathLib.abs(maxLtv - MathLib.mulDivUp(worstFillLtv, 100n, 99n))).toBeLessThan(
        1_000_000_000n,
      );
      const readLtv = async () => {
        const { position } = await readLeverState(anvilClient);
        const value = MathLib.mulDivDown(
          position[2],
          await readOraclePrice(anvilClient),
          ORACLE_PRICE_SCALE,
        );
        return MathLib.wDivUp(await userDebt(anvilClient), value);
      };
      const snapshot = await anvilClient.snapshot();

      await etchOraclePrice(anvilClient, MathLib.mulDivDown(price, 9_901n, 10_000n));
      await sendLever(anvilClient, { requirements, tx });
      const ltv = await readLtv();
      expect(ltv).toBeLessThanOrEqual(maxLtv);
      const ltvWithoutMove = MathLib.mulDivDown(ltv, 9_901n, 10_000n);

      await anvilClient.revert({ id: snapshot });
      // The swap fills better than its worst case, which adds to the 1%: start from the LTV this fill reaches.
      const refusedPrice = MathLib.mulDivDown(
        MathLib.mulDivDown(price, ltvWithoutMove, maxLtv),
        9_999n,
        10_000n,
      );
      await expectLeverRevert(anvilClient, {
        requirements,
        data: tx.data,
        errorName: 'LtvExceeded',
        beforeRevert: () => etchOraclePrice(anvilClient, refusedPrice),
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'S-9 error: a slippage above the 10% ceiling is refused by fetchZeroExQuote before any request and by the Lever builder, and nothing moves',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const aboveCeiling = MAX_SLIPPAGE_TOLERANCE + 1n;
      let requests = 0;
      await expect(
        fetchZeroExQuote({
          chainId: base.id,
          kind: 'lever',
          marketParams,
          userAddress: user,
          amount: leverRoute.amount,
          slippage: aboveCeiling,
          deadline: (await anvilClient.getBlock()).timestamp + LEVERAGE_DEADLINE_WINDOW,
          apiKey: 'recorded',
          unsafeSkipSignatureVerification: true, // the fixture response is unsigned
          fetch: recordedZeroExFetch(leverRoute.response, () => {
            requests++;
          }),
        }),
      ).rejects.toBeInstanceOf(ExcessiveSlippageToleranceError);
      expect(requests).toBe(0);

      const { quote, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const before = await readLeverState(anvilClient);
      // A quote claiming the same slippage, so the builder's own ceiling, not the quote mismatch, refuses it.
      expect(() =>
        leverWith({
          slippage: aboveCeiling,
          quote: { ...quote, slippage: aboveCeiling },
        }).buildTx(),
      ).toThrow(LeverageSlippageAboveLimitError);
      expect(await readLeverState(anvilClient)).toEqual(before);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'maxIn error: a signed swap cap one wei below the AllowanceHolder amount makes the Lever revert, and nothing moves',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const lever = leverWith();
      const tx = lever.buildTx();
      const { functionName, args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      // With no deposit, maxSwapIn = maxBorrowAssets - penaltyAssets: one wei less both caps the bundle's approval and
      // leaves it one wei short of the sell amount, so this shows the Lever reverts, not which of the two stops it.
      assert(quote.mode === 'exactOutput');
      expect(args[4]).toBe(quote.maxSellAmount);
      const data = encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName,
        args: [...args.slice(0, 4), (args[4] as bigint) - 1n, ...args.slice(5)],
      } as never);
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: await lever.getRequirements(),
      });
      const before = await readLeverState(anvilClient);

      await expect(
        anvilClient.simulateContract({
          account: user,
          address: bundle,
          abi: zeroExLeverageBundlesV1Abi,
          functionName,
          args: decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data }).args,
        } as never),
      ).rejects.toThrow();
      // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
      const hash = await createWalletClient({
        chain: anvilClient.chain,
        transport: http(anvilClient.transport.url),
      }).sendTransaction({
        account: user,
        chain: anvilClient.chain,
        to: bundle,
        data,
        gas: 8_000_000n,
      });
      await anvilClient.mine({ blocks: 1 });
      expect((await anvilClient.getTransactionReceipt({ hash })).status).toBe('reverted');
      expect(await readLeverState(anvilClient)).toEqual(before);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-29 error: a Lever fill that delivers less than the signed minCollateralToBuy reverts with the bundle's InsufficientOutput, and nothing moves",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const lever = leverWith();
      const tx = lever.buildTx();
      expect(decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data }).args[3]).toBe(
        quote.buyAmount,
      );
      // The exact-output fill delivers about the quote's buyAmount: a minimum 1% above it stands for a signed
      // minCollateralToBuy the route cannot reach.

      await expectLeverRevert(anvilClient, {
        requirements: await lever.getRequirements(),
        data: withLeverArg(tx.data, {
          index: 3,
          value: (quote.buyAmount * 101n) / 100n,
        }),
        errorName: 'InsufficientOutput',
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-12 error: a Lever whose full borrow fails Blue's health check reverts with insufficient collateral, though the swap would repay the surplus",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const lever = leverWith();
      const tx = lever.buildTx();
      const { args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      const suppliedCollateral = (args[1] as bigint) + (args[3] as bigint);
      // One wei above what the supplied collateral backs at the LLTV: Blue checks health right after the full borrow,
      // before the swap spends its share and the surplus repays the rest.
      const maxBorrowable = MathLib.wMulDown(
        MathLib.mulDivDown(
          suppliedCollateral,
          await readOraclePrice(anvilClient),
          ORACLE_PRICE_SCALE,
        ),
        marketParams.lltv,
      );
      expect(maxBorrowable).toBeGreaterThan(args[4] as bigint);

      await expectLeverRevert(anvilClient, {
        requirements: await lever.getRequirements(),
        data: withLeverArg(tx.data, { index: 4, value: maxBorrowable + 1n }),
        reason: 'insufficient collateral',
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'S-30 behavior: a Settler 0x pauses after the data read still executes the Lever onchain, within the signed bounds',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      await leverRoundTrip(anvilClient, {
        quoteFor: recordedLeverQuote,
        beforeSend: () => pauseTakerSettler(anvilClient),
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-30 error: with the Settler paused, a Lever that passes Blue's health check but not a tighter signed maxLtv reverts with LtvExceeded",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const lever = leverWith();
      const tx = lever.buildTx();

      // A 1-wei LTV cap: the position stays healthy on Blue, but no position with debt meets it.
      await expectLeverRevert(anvilClient, {
        requirements: await lever.getRequirements(),
        data: withLeverArg(tx.data, { index: 6, value: 1n }),
        errorName: 'LtvExceeded',
        beforeRevert: () => pauseTakerSettler(anvilClient),
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "behavior: a Lever built for one userAddress and sent by another account levers the sender's own position, within the signed maxLtv, and leaves the named user untouched",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(base.id);
      const sender = getAddress('0x5555555555555555555555555555555555555555');
      const { quote, leverWith } = await prepareLever(anvilClient, {
        quoteFor: recordedLeverQuote,
      });
      const lever = leverWith();
      const tx = lever.buildTx();
      expect(isAddressEqual(tx.action.args.onBehalf, user)).toBe(true);
      const requirements = await lever.getRequirements();
      await anvilClient.impersonateAccount({ address: sender });
      await anvilClient.setBalance({ address: sender, value: parseUnits('1', 18) });
      await anvilClient.deal({
        erc20: marketParams.collateralToken,
        account: sender,
        amount: deposit,
      });
      const userBefore = await readLeverState(anvilClient);

      await sendInNextBlockAs(anvilClient, { from: sender, txs: [...requirements, tx] });

      // The bundle acts for msg.sender: the account named at build time is only what the limits were computed for.
      expect(await readLeverState(anvilClient)).toEqual(userBefore);
      const market = anvilClient.extend(morphoViemExtension()).morpho.blue(marketParams, base.id);
      const senderData = await market.getLeverageData({ userAddress: sender });
      const senderPosition = senderData.position.accrueInterest(senderData.block.timestamp);
      expect(senderPosition.collateral).toBeGreaterThanOrEqual(deposit + quote.buyAmount);
      assert(senderPosition.ltv != null);
      expect(senderPosition.ltv).toBeLessThanOrEqual(tx.action.args.maxLtv);
      expect(
        await anvilClient.readContract({
          address: marketParams.collateralToken,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [sender],
        }),
      ).toBe(0n);
      expect(
        await anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'isAuthorized',
          args: [user, bundleOn(anvilClient)],
        }),
      ).toBe(false);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "error: a Lever built for an account with no position and sent by an account already near its LLTV reverts with the bundle's LtvExceeded, as the signed maxLtv holds for the sender, and nothing moves",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(base.id);
      const sender = getAddress('0x5555555555555555555555555555555555555555');
      const { leverWith } = await prepareLever(anvilClient, { quoteFor: recordedLeverQuote });
      const lever = leverWith();
      const tx = lever.buildTx();
      const requirements = await lever.getRequirements();
      const price = await anvilClient.readContract({
        address: marketParams.oracle,
        abi: parseAbi(['function price() view returns (uint256)']),
        functionName: 'price',
      });
      // The sender already holds four times the Lever's deposit, borrowed against at 90% LTV.
      const held = deposit * 4n;
      const borrowed = (((held * price) / 10n ** 36n) * 90n) / 100n;
      await anvilClient.impersonateAccount({ address: sender });
      await anvilClient.setBalance({ address: sender, value: parseUnits('1', 18) });
      await anvilClient.deal({
        erc20: marketParams.collateralToken,
        account: sender,
        amount: held + deposit,
      });
      await sendInNextBlockAs(anvilClient, {
        from: sender,
        txs: [
          {
            to: marketParams.collateralToken,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [blue, held],
            }),
          },
          {
            to: blue,
            data: encodeFunctionData({
              abi: blueAbi,
              functionName: 'supplyCollateral',
              args: [marketParams, held, sender, '0x'],
            }),
          },
          {
            to: blue,
            data: encodeFunctionData({
              abi: blueAbi,
              functionName: 'borrow',
              args: [marketParams, borrowed, 0n, sender, sender],
            }),
          },
          ...requirements,
        ],
      });
      const readSender = async () => ({
        position: await anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'position',
          args: [marketParams.id, sender],
        }),
        collateral: await anvilClient.readContract({
          address: marketParams.collateralToken,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [sender],
        }),
      });
      const before = await readSender();

      const error = await anvilClient
        .simulateContract({
          account: sender,
          address: tx.to,
          abi: zeroExLeverageBundlesV1Abi,
          ...decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data }),
        } as never)
        .then(
          () => undefined,
          (caught: unknown) => caught,
        );
      assert(error instanceof BaseError);
      const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
      assert(revert instanceof ContractFunctionRevertedError);
      expect(revert.data?.errorName).toBe('LtvExceeded');
      // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
      const hash = await createWalletClient({
        chain: anvilClient.chain,
        transport: http(anvilClient.transport.url),
      }).sendTransaction({
        account: sender,
        chain: anvilClient.chain,
        to: tx.to,
        data: tx.data,
        gas: 8_000_000n,
      });
      await anvilClient.mine({ blocks: 1 });
      expect((await anvilClient.getTransactionReceipt({ hash })).status).toBe('reverted');
      expect(await readSender()).toEqual(before);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-31 behavior: crafted swap calldata from another account cannot move a Lever user's standing allowance, balance or position",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(base.id);
      const attacker = getAddress('0x4444444444444444444444444444444444444444');
      await leverRoundTrip(anvilClient, { quoteFor: recordedLeverQuote, useEntity: true });
      await anvilClient.deal({
        erc20: marketParams.collateralToken,
        account: user,
        amount: deposit,
      });
      const victimState = () =>
        Promise.all([
          anvilClient.readContract({
            address: marketParams.collateralToken,
            abi: erc20Abi,
            functionName: 'allowance',
            args: [user, bundle],
          }),
          anvilClient.readContract({
            address: marketParams.collateralToken,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [user],
          }),
          anvilClient.readContract({
            address: blue,
            abi: blueAbi,
            functionName: 'position',
            args: [marketParams.id, user],
          }),
          anvilClient.readContract({
            address: blue,
            abi: blueAbi,
            functionName: 'isAuthorized',
            args: [user, bundle],
          }),
        ]);
      const before = await victimState();
      expect(before[0]).toBeGreaterThan(0n);
      expect(before[1]).toBe(deposit);
      expect(before[3]).toBe(true);

      await anvilClient.impersonateAccount({ address: attacker });
      await anvilClient.setBalance({ address: attacker, value: 10n ** 18n });
      const exec = (target: Address, data: Hex) =>
        encodeFunctionData({
          abi: parseAbi([
            'function exec(address operator, address token, uint256 amount, address target, bytes data) payable returns (bytes)',
          ]),
          functionName: 'exec',
          args: [target, marketParams.loanToken, 0n, target, data],
        });
      // Each crafted call reaches the target it names through AllowanceHolder, which reverts with the reason given.
      const crafted: readonly (readonly [Hex, string])[] = [
        // Pull the victim's tokens: AllowanceHolder refuses any ERC20 target with ConfusedDeputy().
        [
          exec(
            marketParams.collateralToken,
            encodeFunctionData({
              abi: erc20Abi,
              functionName: 'transferFrom',
              args: [user, attacker, deposit],
            }),
          ),
          '0xe758b8d5',
        ],
        // Withdraw the victim's collateral or borrow against it: Blue refuses AllowanceHolder, which the victim never
        // authorized.
        [
          exec(
            blue,
            encodeFunctionData({
              abi: blueAbi,
              functionName: 'withdrawCollateral',
              args: [marketParams, 1n, user, attacker],
            }),
          ),
          'unauthorized',
        ],
        [
          exec(
            blue,
            encodeFunctionData({
              abi: blueAbi,
              functionName: 'borrow',
              args: [marketParams, 1n, 0n, user, attacker],
            }),
          ),
          'unauthorized',
        ],
      ];
      const wallet = createWalletClient({
        chain: anvilClient.chain,
        transport: http(anvilClient.transport.url),
      });
      for (const [swapData, reason] of crafted) {
        const data = encodeFunctionData({
          abi: zeroExLeverageBundlesV1Abi,
          functionName: 'zeroExLeverageBundlesV1Lever',
          args: [
            marketParams,
            0n,
            0n,
            1n,
            0n,
            swapData,
            maxUint256,
            [],
            0n,
            maxUint256,
            zeroAddress,
          ],
        });
        await expect(anvilClient.call({ account: attacker, to: bundle, data })).rejects.toThrow(
          reason,
        );
        // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
        const hash = await wallet.sendTransaction({
          account: attacker,
          chain: anvilClient.chain,
          to: bundle,
          data,
          gas: 8_000_000n,
        });
        await anvilClient.mine({ blocks: 1 });
        expect((await anvilClient.getTransactionReceipt({ hash })).status).toBe('reverted');
      }

      expect(await victimState()).toEqual(before);
    },
    leverageRoundTripTimeout,
  );

  liveTest.skipIf(liveBaseForkBlock == null)(
    'levers with a live 0x quote against ZeroExLeverageBundlesV1 deployed at its taker',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // The planned data block must come after the block the quote was priced on, which a slow 0x answer can pass:
      // retry with a fresh deadline and quote a few times, then fail.
      let live: { deadline: bigint; quote: ZeroExQuote } | undefined;
      for (let attempt = 0; attempt < 3 && live === undefined; attempt++) {
        const deadline = await liveLeverageDeadline();
        const quote = await fetchZeroExQuote({
          chainId: base.id,
          kind: 'lever',
          marketParams: marketParams,
          userAddress: user,
          amount: leverRoute.amount,
          slippage,
          deadline,
          apiKey: process.env.ZEROEX_API_KEY as string,
        });
        // Fork the block the quote was priced on, not the one read when this module loaded.
        await anvilClient.reset({
          jsonRpcUrl: baseLeverageForkUrl,
          blockNumber: quote.blockNumber,
        });
        const { timestamp } = await anvilClient.getBlock();
        if (deadline - LEVERAGE_DEADLINE_WINDOW > timestamp) {
          live = { deadline, quote };
        }
      }
      assert(
        live !== undefined,
        "the planned leverage data block was not after the live quote's block in 3 attempts",
      );
      const { deadline, quote } = live;
      // Mine the block whose leverage deadline is the one the quote carries.
      await mineLeverageDataBlock(anvilClient, deadline);
      await leverRoundTrip(anvilClient, {
        quoteFor: async (leverDeadline) => {
          expect(leverDeadline).toBe(deadline);
          return quote;
        },
      });
    },
    leverageRoundTripTimeout,
  );

  describe.each([
    { label: '94.5%', lltv: parseUnits('94.5', 16) },
    { label: '96.5%', lltv: parseUnits('96.5', 16) },
    { label: '98%', lltv: parseUnits('98', 16) },
  ])('on a $label LLTV market at the Base leverage fork block', ({ lltv }) => {
    /** Smallest collateral deposit, in wei, with which the SDK builds the recorded quote's Lever on `params`. */
    const smallestDeposit = (leverWith: Awaited<ReturnType<typeof prepareLever>>['leverWith']) => {
      const refused = (collateralAssets: bigint) =>
        buildError(() => leverWith({ collateralAssets }).buildTx());
      expect(refused(0n)).toBeInstanceOf(LeverageWorstFillLtvError);
      expect(refused(deposit)).toBeUndefined();
      let [low, high] = [0n, deposit];
      while (high - low > 1n) {
        const middle = (low + high) / 2n;
        if (refused(middle) === undefined) {
          high = middle;
        } else {
          low = middle;
        }
      }
      return high;
    };

    recordedTest(
      '[INV-12] behavior: the Lever with the smallest deposit the SDK accepts executes onchain, signs a maxLtv below the LLTV and ends at most at the safe LTV',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const params = await setUpLltvMarket(anvilClient, {
          marketParams,
          lltv,
          liquidity: parseUnits('1000', 18),
        });
        const { quote, leverWith } = await prepareLever(anvilClient, {
          params,
          quoteFor: recordedLeverQuote,
        });
        const collateralAssets = smallestDeposit(leverWith);
        const lever = leverWith({ collateralAssets });
        const tx = lever.buildTx();
        const { args } = decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data });
        const signedMaxLtv = args[6] as bigint;
        expect(signedMaxLtv).toBeLessThan(lltv);
        expect(signedMaxLtv).toBeGreaterThan(getSafeLtv(lltv));
        // The execution buffer above the safe LTV is the most a Lever signs: a bound drifting toward the LLTV fails here.
        expect(signedMaxLtv).toBeLessThanOrEqual(
          getExecutionMaxLtv({ ltv: getSafeLtv(lltv), cap: getSafeLtv(lltv) }),
        );

        await sendLever(anvilClient, { requirements: await lever.getRequirements(), tx });

        const { position, bundle: bundleBalances } = await readLeverState(anvilClient, params);
        const [, , collateral] = position;
        expect(collateral).toBeGreaterThanOrEqual(collateralAssets + quote.buyAmount);
        const debt = await userDebt(anvilClient, params);
        expect(debt).toBeGreaterThan(0n);
        const ltv = MathLib.wDivUp(
          debt,
          MathLib.mulDivDown(collateral, await readOraclePrice(anvilClient), ORACLE_PRICE_SCALE),
        );
        expect(ltv).toBeLessThanOrEqual(getSafeLtv(lltv));
        // The deposit is leveraged more than five times: the case a loose bound would turn into a liquidation.
        expect(collateral).toBeGreaterThan(5n * collateralAssets);
        expect(bundleBalances).toEqual([0n, 0n]);
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      '[INV-12] error: one wei less deposit is refused with LeverageWorstFillLtvError on the safe LTV, and nothing moves',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const params = await setUpLltvMarket(anvilClient, {
          marketParams,
          lltv,
          liquidity: parseUnits('1000', 18),
        });
        const { leverWith } = await prepareLever(anvilClient, {
          params,
          quoteFor: recordedLeverQuote,
        });
        const collateralAssets = smallestDeposit(leverWith) - 1n;
        const before = await readLeverState(anvilClient, params);

        const error = buildError(() => leverWith({ collateralAssets }).buildTx());
        assert(error instanceof LeverageWorstFillLtvError);
        expect(error.check).toBe('maxLtv');
        expect(error.maxLtv).toBe(getSafeLtv(lltv));
        expect(error.ltv).toBeGreaterThan(getSafeLtv(lltv));
        expect(error.ltv).toBeLessThan(lltv);
        expect(await readLeverState(anvilClient, params)).toEqual(before);
        expect(before.position).toEqual([0n, 0n, 0n]);
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      "error: after the oracle drops 1% between the build and the inclusion, that Lever reverts on Blue's health check, and nothing moves",
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const params = await setUpLltvMarket(anvilClient, {
          marketParams,
          lltv,
          liquidity: parseUnits('1000', 18),
        });
        const { leverWith } = await prepareLever(anvilClient, {
          params,
          quoteFor: recordedLeverQuote,
        });
        const lever = leverWith({ collateralAssets: smallestDeposit(leverWith) });
        const tx = lever.buildTx();
        const price = await readOraclePrice(anvilClient);
        await expectLeverRevert(anvilClient, {
          requirements: await lever.getRequirements(),
          data: tx.data,
          reason: 'insufficient collateral',
          beforeRevert: () => etchOraclePrice(anvilClient, (price * 99n) / 100n),
          params,
        });
      },
      leverageRoundTripTimeout,
    );
  });
});
