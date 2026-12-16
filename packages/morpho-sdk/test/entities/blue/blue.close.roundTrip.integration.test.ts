import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams, MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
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
  createWalletClient,
  decodeErrorResult,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  http,
  isAddressEqual,
  maxUint256,
  numberToHex,
  pad,
  parseAbi,
  parseUnits,
  toFunctionSelector,
  zeroAddress,
} from 'viem';
import { base, mainnet } from 'viem/chains';
import { assert, beforeAll, describe, expect, vi } from 'vitest';

import { zeroExLeverageBundlesV1Abi } from '../../../src/abis.js';
import {
  buildTransactions,
  computeCloseInterestBuffer,
  fetchZeroExQuote,
  getSafeLtv,
  LEVERAGE_MAX_ORACLE_DEVIATION,
  LeverageCloseInputExceedsCollateralError,
  LeverageCloseWithoutDebtError,
  LeverageOraclePriceUnavailableError,
  leverageDeadline,
  morphoViemExtension,
  parseTransactionPlan,
  prepareBlueClose,
  serializeTransactionPlan,
  type ZeroExQuote,
} from '../../../src/index.js';
import {
  ethereumMarket,
  ethereumResponse,
  ethereumTest,
} from '../../fixtures/ethereumLeverageFork.js';
import {
  readZeroExRegistryResponse,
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

/**
 * Real 0x allowance-holder quote (slippagePpm 5000, AMM sources only) buying exactly 100 USDC with WETH, from the
 * recordings of `zeroExRegistryQuotes.ts`: the registry's deployed bundle is its taker and recipient, the recording's
 * user its txOrigin.
 */
const closeResponse = readZeroExRegistryResponse('b-weth-usdc-close-out');
const { user, slippage } = zeroExRegistryRecording;
/** The registry's deployed bundle on Base, where every test but the Ethereum replay runs. */
const { bundle } = zeroExRegistryRecording[base.id];
const marketParams = markets[base.id].usdc_eth;
const collateral = parseUnits('1', 18);
const closeBuyAmount = BigInt(closeResponse.buyAmount);

const forkAt = (forkBlockNumber: bigint | undefined) =>
  createViemTest(base, {
    forkUrl: baseLeverageForkUrl,
    chainId: base.id,
    forkBlockNumber,
  });

// One fork block for every recorded Base quote of this file: the Base leverage fork block.
const recordedTest = createViemTest(base, leverageFork[base.id].options);
const liveTest = forkAt(liveBaseForkBlock);

beforeAll(() => {
  registerRecordedZeroExLeverageBundle(base.id);
  registerRecordedZeroExLeverageBundle(mainnet.id);
});

const blueCall = (
  functionName: 'borrow' | 'repay',
  assets: bigint,
): { to: Address; data: ReturnType<typeof encodeFunctionData> } => ({
  to: getChainAddresses(base.id).blue,
  data: encodeFunctionData({
    abi: blueAbi,
    functionName,
    args:
      functionName === 'borrow'
        ? [marketParams, assets, 0n, user, user]
        : [marketParams, assets, 0n, user, '0x'],
  }),
});

/**
 * Opens a position for the recording's user whose debt plus the Close interest buffer equals `target`, the amount a
 * keep-collateral Close buys. The buffer follows the debt and the borrow rate, so the debt is adjusted until the
 * leverage data the Close is built from agrees.
 */
const openPositionClosableFor = async (client: AnvilTestClient, target: bigint) => {
  const { blue } = getChainAddresses(base.id);
  await client.impersonateAccount({ address: user });
  await client.setBalance({ address: user, value: parseUnits('1', 18) });
  await client.deal({
    erc20: marketParams.collateralToken,
    account: user,
    amount: collateral,
  });
  await client.deal({
    erc20: marketParams.loanToken,
    account: user,
    amount: parseUnits('1', 6),
  });
  await sendInNextBlockAs(client, {
    from: user,
    txs: [
      ...[marketParams.collateralToken, marketParams.loanToken].map((token) => ({
        to: token,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [blue, maxUint256],
        }),
      })),
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'supplyCollateral',
          args: [marketParams, collateral, user, '0x'],
        }),
      },
      blueCall('borrow', target - target / 10_000n),
    ],
  });
  const market = client.extend(morphoViemExtension()).morpho.blue(marketParams, base.id);
  for (let attempt = 0; attempt < 6; attempt++) {
    const leverageData = await market.getLeverageData({ userAddress: user });
    const gap =
      target - leverageData.position.borrowAssets - computeCloseInterestBuffer(leverageData);
    if (gap === 0n) {
      return { market, leverageData };
    }
    await sendInNextBlockAs(client, {
      from: user,
      txs: [gap > 0n ? blueCall('borrow', gap) : blueCall('repay', -gap)],
    });
  }
  throw new Error('debt plus the Close interest buffer never matched the quote');
};

/** Opens a position the recorded quote closes and builds the keep-collateral Close from `quoteFor`'s quote. */
const prepareClose = async (
  client: AnvilTestClient,
  {
    quoteFor,
    beforeBuild,
  }: {
    readonly quoteFor: (amount: bigint, deadline: bigint) => Promise<ZeroExQuote>;
    readonly beforeBuild?: () => Promise<void>;
  },
) => {
  const target = closeBuyAmount;
  await deployedZeroExLeverageBundle(client);
  const opened = await openPositionClosableFor(client, target);
  const { market } = opened;
  let { leverageData } = opened;
  if (beforeBuild !== undefined) {
    // No block is mined in between, so only what the hook changed differs from the data read on opening.
    await beforeBuild();
    leverageData = await market.getLeverageData({ userAddress: user });
  }
  assert(leverageData.market.price != null);
  const quote = await quoteFor(target, leverageDeadline(leverageData));
  assert(quote.mode === 'exactOutput');
  const { timestamp: now } = await client.getBlock();
  const close = market.close({
    userAddress: user,
    leverageData,
    quote,
    slippage,
    now,
  });
  return { target, quote, close, leverageData };
};

/** Runtime code of an oracle whose `price()` always returns `price`. */
const constantPriceOracleCode = (price: bigint): Hex =>
  `0x7f${price.toString(16).padStart(64, '0')}60005260206000f3`;

const recordedCloseQuote = (amount: bigint, deadline: bigint) =>
  fetchZeroExQuote({
    chainId: base.id,
    kind: 'closeKeepCollateral',
    marketParams,
    userAddress: user,
    amount,
    slippage,
    deadline,
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(closeResponse),
  });

/**
 * The same swap from the recording that excludes every source but Uniswap V3. The default recording fills from a
 * source that stops quoting ("inactive pair") once the fork's clock is an hour past its block, so the Close sent at
 * its deadline replays this one.
 */
const recordedUniswapCloseQuote = (amount: bigint, deadline: bigint) =>
  fetchZeroExQuote({
    chainId: base.id,
    kind: 'closeKeepCollateral',
    marketParams,
    userAddress: user,
    amount,
    slippage,
    deadline,
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(readZeroExRegistryResponse('b-s29-delever-exact-output-user')),
  });

/** An account's loan-token and collateral-token balances. */
const readBalances = (
  client: AnvilTestClient,
  { account, params = marketParams }: { readonly account: Address; readonly params?: MarketParams },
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

/** The user's position, the user's and the bundle's loan-token and collateral-token balances. */
const readCloseState = async (client: AnvilTestClient) => {
  const balances = (account: Address) => readBalances(client, { account });
  return {
    position: await client.readContract({
      address: getChainAddresses(base.id).blue,
      abi: blueAbi,
      functionName: 'position',
      args: [marketParams.id, user],
    }),
    user: await balances(user),
    bundle: await balances(bundle),
  };
};

/**
 * Builds the recorded Close, grants its prerequisites, then sends it with `maxCollateralIn` or `minLoanOut` replaced and
 * expects it to revert, with the bundle's `errorName` or the raw `revertData` when given, leaving the position and every
 * balance unchanged.
 */
const expectCloseRevert = async (
  client: AnvilTestClient,
  {
    bounds,
    errorName,
    revertData,
  }: {
    readonly bounds: (args: { readonly maxCollateralIn: bigint; readonly minLoanOut: bigint }) => {
      readonly maxCollateralIn: bigint;
      readonly minLoanOut: bigint;
    };
    readonly errorName?: string;
    readonly revertData?: Hex;
  },
) => {
  const { close } = await prepareClose(client, {
    quoteFor: recordedCloseQuote,
  });
  const tx = close.buildTx();
  const { args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data: tx.data,
  });
  const [market, maxCollateralIn, minLoanOut, swapData, deadline] = args as unknown as readonly [
    unknown,
    bigint,
    bigint,
    Hex,
    bigint,
  ];
  const changed = bounds({ maxCollateralIn, minLoanOut });
  const changedArgs = [
    market,
    changed.maxCollateralIn,
    changed.minLoanOut,
    swapData,
    deadline,
  ] as const;
  await sendInNextBlockAs(client, {
    from: user,
    txs: await close.getRequirements(),
  });
  const before = await readCloseState(client);

  const error = await client
    .simulateContract({
      account: user,
      address: bundle,
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Close',
      args: changedArgs,
    } as never)
    .catch((e: unknown) => e);
  assert(error instanceof BaseError);
  if (errorName !== undefined) {
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    assert(reverted instanceof ContractFunctionRevertedError);
    expect(reverted.data?.errorName).toBe(errorName);
  }
  if (revertData !== undefined) {
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    assert(reverted instanceof ContractFunctionRevertedError);
    expect(reverted.raw).toBe(revertData);
  }
  // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
  const hash = await createWalletClient({
    chain: client.chain,
    transport: http(client.transport.url),
  }).sendTransaction({
    account: user,
    chain: client.chain,
    to: bundle,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Close',
      args: changedArgs,
    } as never),
    gas: 8_000_000n,
  });
  await client.mine({ blocks: 1 });
  expect((await client.getTransactionReceipt({ hash })).status).toBe('reverted');
  expect(await readCloseState(client)).toEqual(before);
  expect(before.position[1]).toBeGreaterThan(0n);
};

const closeRoundTrip = async (
  client: AnvilTestClient,
  steps: {
    readonly quoteFor: (amount: bigint, deadline: bigint) => Promise<ZeroExQuote>;
    readonly beforeBuild?: () => Promise<void>;
  },
) => {
  const { target, quote, close } = await prepareClose(client, steps);
  const balanceOf = (token: Address, account: Address) =>
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [account],
    });
  const tokens = [marketParams.loanToken, marketParams.collateralToken];
  const bundleBalances = () => Promise.all(tokens.map((token) => balanceOf(token, bundle)));
  const balancesBefore = await bundleBalances();
  const tx = close.buildTx();
  const { settler } = tx.action.args;
  assert(settler != null);
  const routerBalances = () => readSwapRouterBalances(client, { tokens, settler });
  const routerBalancesBefore = await routerBalances();
  const userCollateralBefore = await balanceOf(marketParams.collateralToken, user);
  const allowancesBefore = await approveAndCheckNoPullFromCaller(client, {
    requirements: await close.getRequirements(),
    data: tx.data,
  });
  const userLoanBefore = await balanceOf(marketParams.loanToken, user);

  await sendInNextBlockAs(client, { from: user, txs: [tx] });
  expect(await readBundleAllowances(client, user)).toEqual(allowancesBefore);

  const [, borrowShares, positionCollateral] = await client.readContract({
    address: getChainAddresses(base.id).blue,
    abi: blueAbi,
    functionName: 'position',
    args: [marketParams.id, user],
  });
  expect(borrowShares).toBe(0n);
  expect(positionCollateral).toBe(0n);
  expect(await bundleBalances()).toEqual(balancesBefore);
  expect(await routerBalances()).toEqual(routerBalancesBefore);
  const flows = await readCloseFlows(client);
  expect(flows.collateralSold).toBeGreaterThan(0n);
  expect(flows.collateralSold).toBeLessThanOrEqual(quote.maxSellAmount);
  expect(flows.loanBought).toBeGreaterThanOrEqual(target);
  const surplus = flows.loanBought - flows.repaid;
  expect(surplus).toBeGreaterThan(0n);
  // Exactly the collateral the swap did not sell and the loan tokens above the repaid debt reach the user.
  expect((await balanceOf(marketParams.collateralToken, user)) - userCollateralBefore).toBe(
    collateral - flows.collateralSold,
  );
  expect(flows.collateralToUser).toBe(collateral - flows.collateralSold);
  expect((await balanceOf(marketParams.loanToken, user)) - userLoanBefore).toBe(surplus);
  expect(flows.loanToUser).toBe(surplus);
  return {
    ...flows,
    oracleDeviation: tx.action.args.oracleDeviation,
    maxCollateralIn: tx.action.args.maxCollateralIn,
    encodedMaxCollateralIn: decodeCloseArgs(tx.data)[1],
  };
};

/**
 * Token flows of the Close mined in one of the last two blocks, read from its Transfer and Repay events: the
 * collateral the bundle sold (sent to anyone but the user, net of any refund), the loan tokens the swap delivered to
 * the bundle, the debt Blue repaid, and what the bundle sent the user of each token. The Close's block is the one
 * holding its Repay: an Anvil that automines puts it in its own block before the empty block a send mines after it.
 */
const readCloseFlows = async (client: AnvilTestClient, params = marketParams) => {
  const { bundle: chainBundle } = zeroExRegistryRecording[client.chain.id as LeverageForkChainId];
  const { blue } = getChainAddresses(client.chain.id);
  const latest = await client.getBlockNumber({ cacheTime: 0 });
  const repays = await client.getContractEvents({
    address: blue,
    abi: blueAbi,
    eventName: 'Repay',
    args: { id: params.id, onBehalf: user },
    fromBlock: latest - 1n,
    toBlock: latest,
  });
  expect(repays).toHaveLength(1);
  const [repay] = repays;
  assert(repay?.args.assets != null);
  const { blockNumber } = repay;
  const transfers = (token: Address) =>
    client.getContractEvents({
      address: token,
      abi: erc20Abi,
      eventName: 'Transfer',
      fromBlock: blockNumber,
      toBlock: blockNumber,
    });
  const sum = (
    logs: Awaited<ReturnType<typeof transfers>>,
    keep: (from: Address, to: Address) => boolean,
  ) =>
    logs.reduce((total, { args: { from, to, value } }) => {
      assert(from != null && to != null && value != null);
      return keep(from, to) ? total + value : total;
    }, 0n);
  const [collateralTransfers, loanTransfers] = await Promise.all([
    transfers(params.collateralToken),
    transfers(params.loanToken),
  ]);
  const fromBundle = (to: (to: Address) => boolean) => (from: Address, recipient: Address) =>
    isAddressEqual(from, chainBundle) && to(recipient);
  const toUser = (to: Address) => isAddressEqual(to, user);
  const notUser = (to: Address) => !isAddressEqual(to, user);
  return {
    collateralSold:
      sum(collateralTransfers, fromBundle(notUser)) -
      sum(
        collateralTransfers,
        (from, to) => isAddressEqual(to, chainBundle) && !isAddressEqual(from, blue),
      ),
    collateralToUser: sum(collateralTransfers, fromBundle(toUser)),
    loanBought: sum(
      loanTransfers,
      (from, to) => isAddressEqual(to, chainBundle) && !isAddressEqual(from, user),
    ),
    loanToUser: sum(loanTransfers, fromBundle(toUser)),
    repaid: repay.args.assets,
  };
};

/** Account that is not the recording's user, standing for anyone else who calls the bundle. */
const attacker = getAddress('0x4444444444444444444444444444444444444444');

type CloseArgs = readonly [unknown, bigint, bigint, Hex, bigint];

const decodeCloseArgs = (data: Hex) =>
  decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data }).args as unknown as CloseArgs;

/**
 * A Close another account crafts against the user: it names the user's whole collateral as `maxCollateralIn`, no
 * floor, no deadline, and swap data that asks AllowanceHolder to withdraw the user's collateral to the caller.
 */
const craftedCloseArgs = (victimCollateral: bigint): CloseArgs => [
  marketParams,
  victimCollateral,
  0n,
  encodeFunctionData({
    abi: parseAbi([
      'function exec(address operator, address token, uint256 amount, address target, bytes data) payable returns (bytes)',
    ]),
    functionName: 'exec',
    args: [
      getChainAddresses(base.id).blue,
      marketParams.collateralToken,
      0n,
      getChainAddresses(base.id).blue,
      encodeFunctionData({
        abi: blueAbi,
        functionName: 'withdrawCollateral',
        args: [marketParams, victimCollateral, user, attacker],
      }),
    ],
  }),
  maxUint256,
];

/** A call frame of Anvil's `callTracer`. */
interface CallFrame {
  readonly to?: Address;
  readonly input?: Hex;
  readonly calls?: readonly CallFrame[];
}

/** Every frame of a call tree, the root first. */
const callFrames = (frame: CallFrame): CallFrame[] => [
  frame,
  ...(frame.calls ?? []).flatMap(callFrames),
];

/** The `callTracer` call tree of a Close with `args` sent by `from`, reverted frames included. */
const traceClose = async (
  client: AnvilTestClient,
  { from, args }: { readonly from: Address; readonly args: CloseArgs },
) =>
  callFrames(
    (await client.request({
      method: 'debug_traceCall',
      params: [
        {
          from,
          to: bundle,
          data: encodeFunctionData({
            abi: zeroExLeverageBundlesV1Abi,
            functionName: 'zeroExLeverageBundlesV1Close',
            args,
          } as never),
          gas: numberToHex(8_000_000n),
        },
        'latest',
        { tracer: 'callTracer' },
      ],
    } as never)) as CallFrame,
  );

/** Whether a Close with `args` sent by `from` calls `address` anywhere in its call tree, reverted frames included. */
const closeCallsAddress = async (
  client: AnvilTestClient,
  {
    from,
    args,
    address,
  }: {
    readonly from: Address;
    readonly args: CloseArgs;
    readonly address: Address;
  },
) =>
  (await traceClose(client, { from, args })).some(
    ({ to }) => to !== undefined && isAddressEqual(to, address),
  );

const transferFromSelector = toFunctionSelector('function transferFrom(address,address,uint256)');

/**
 * The ERC-20 `transferFrom` calls anywhere in the call tree of a Close with `args` sent by `from`, reverted frames
 * included, that pull tokens from `owner`.
 */
const closeTransfersFrom = async (
  client: AnvilTestClient,
  {
    from,
    args,
    owner,
  }: {
    readonly from: Address;
    readonly args: CloseArgs;
    readonly owner: Address;
  },
) =>
  (await traceClose(client, { from, args })).filter(({ input }) => {
    if (input === undefined || !input.startsWith(transferFromSelector)) {
      return false;
    }
    const [source] = decodeFunctionData({ abi: erc20Abi, data: input }).args as readonly [
      Address,
      Address,
      bigint,
    ];
    return isAddressEqual(source, owner);
  });

/** Transactions that give the bundle a standing `maxUint256` allowance of the loan and collateral tokens. */
const standingBundleApprovals = () =>
  [marketParams.loanToken, marketParams.collateralToken].map((token) => ({
    to: token,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [bundle, maxUint256],
    }),
  }));

/** An account's loan-token and collateral-token allowances to the bundle. */
const readBundleAllowances = (client: AnvilTestClient, account: Address) =>
  Promise.all(
    [marketParams.loanToken, marketParams.collateralToken].map((token) =>
      client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [account, bundle],
      }),
    ),
  );

/**
 * Sends the caller's Close requirements with a standing allowance of both tokens to the bundle, then checks that the
 * Close in `tx` pulls nothing from the caller, in a trace taken before it is sent, reverted frames included.
 */
const approveAndCheckNoPullFromCaller = async (
  client: AnvilTestClient,
  {
    requirements,
    data,
  }: {
    readonly requirements: readonly {
      readonly to: Address;
      readonly data: Hex;
    }[];
    readonly data: Hex;
  },
) => {
  await sendInNextBlockAs(client, {
    from: user,
    txs: [...requirements, ...standingBundleApprovals()],
  });
  const allowances = await readBundleAllowances(client, user);
  expect(allowances).toEqual([maxUint256, maxUint256]);
  expect(
    await closeTransfersFrom(client, {
      from: user,
      args: decodeCloseArgs(data),
      owner: user,
    }),
  ).toEqual([]);
  return allowances;
};

/** An account's position, loan-token and collateral-token balances, and whether it authorized the bundle on Blue. */
const readAccountState = async (client: AnvilTestClient, account: Address) => {
  const { blue } = getChainAddresses(base.id);
  return {
    position: await client.readContract({
      address: blue,
      abi: blueAbi,
      functionName: 'position',
      args: [marketParams.id, account],
    }),
    balances: await readBalances(client, { account }),
    authorized: await client.readContract({
      address: blue,
      abi: blueAbi,
      functionName: 'isAuthorized',
      args: [account, bundle],
    }),
  };
};

/** Gives `account` gas and `amount` collateral, and supplies it to the market as a debt-free position. */
const openDebtFreePosition = async (
  client: AnvilTestClient,
  { account, amount }: { readonly account: Address; readonly amount: bigint },
) => {
  const { blue } = getChainAddresses(base.id);
  await client.impersonateAccount({ address: account });
  await client.setBalance({ address: account, value: parseUnits('1', 18) });
  await client.deal({
    erc20: marketParams.collateralToken,
    account,
    amount,
  });
  await sendInNextBlockAs(client, {
    from: account,
    txs: [
      {
        to: marketParams.collateralToken,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [blue, amount],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'supplyCollateral',
          args: [marketParams, amount, account, '0x'],
        }),
      },
    ],
  });
};

/**
 * Sends a Close with `args` from `from` in its own block, at `timestamp` when given, after simulating it at that time,
 * and returns the receipt status and, when the simulation reverts, the bundle's error name or Blue's revert reason
 * and the raw revert data.
 */
const sendCloseAs = async (
  client: AnvilTestClient,
  {
    from,
    args,
    timestamp,
  }: {
    readonly from: Address;
    readonly args: CloseArgs;
    readonly timestamp?: bigint;
  },
) => {
  const error = await client
    .simulateContract({
      account: from,
      address: bundle,
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Close',
      args,
      blockOverrides: timestamp === undefined ? undefined : { time: timestamp },
    } as never)
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  if (timestamp !== undefined) {
    await client.setNextBlockTimestamp({ timestamp });
  }
  // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
  const hash = await createWalletClient({
    chain: client.chain,
    transport: http(client.transport.url),
  }).sendTransaction({
    account: from,
    chain: client.chain,
    to: bundle,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Close',
      args,
    } as never),
    gas: 8_000_000n,
  });
  await client.mine({ blocks: 1 });
  const { status } = await client.getTransactionReceipt({ hash });
  if (error === undefined) {
    return { status };
  }
  assert(error instanceof BaseError);
  const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
  assert(reverted instanceof ContractFunctionRevertedError);
  return {
    status,
    errorName: reverted.data?.errorName,
    reason: reverted.reason,
    raw: reverted.raw,
  };
};

/** Runtime code of a minimal smart account whose `exec(to, datas)` calls `to` with each of `datas` in turn, bubbling a revert. */
const batchAccountCode: Hex =
  '0x608060405234801561000f575f5ffd5b5060043610610029575f3560e01c8063ddc703f91461002d575b5f5ffd5b610047600480360381019061004291906101c8565b610049565b005b5f5b828290508110156100ff575f5f8573ffffffffffffffffffffffffffffffffffffffff1685858581811061008257610081610225565b5b9050602002810190610094919061025e565b6040516100a29291906102fc565b5f604051808303815f865af19150503d805f81146100db576040519150601f19603f3d011682016040523d82523d5f602084013e6100e0565b606091505b5091509150816100f257805160208201fd5b505080600101905061004b565b50505050565b5f5ffd5b5f5ffd5b5f73ffffffffffffffffffffffffffffffffffffffff82169050919050565b5f6101368261010d565b9050919050565b6101468161012c565b8114610150575f5ffd5b50565b5f813590506101618161013d565b92915050565b5f5ffd5b5f5ffd5b5f5ffd5b5f5f83601f84011261018857610187610167565b5b8235905067ffffffffffffffff8111156101a5576101a461016b565b5b6020830191508360208202830111156101c1576101c061016f565b5b9250929050565b5f5f5f604084860312156101df576101de610105565b5b5f6101ec86828701610153565b935050602084013567ffffffffffffffff81111561020d5761020c610109565b5b61021986828701610173565b92509250509250925092565b7f4e487b71000000000000000000000000000000000000000000000000000000005f52603260045260245ffd5b5f5ffd5b5f5ffd5b5f5ffd5b5f5f8335600160200384360303811261027a57610279610252565b5b80840192508235915067ffffffffffffffff82111561029c5761029b610256565b5b6020830192506001820236038313156102b8576102b761025a565b5b509250929050565b5f81905092915050565b828183375f83830152505050565b5f6102e383856102c0565b93506102f08385846102ca565b82840190509392505050565b5f6103088284866102d8565b9150819050939250505056fea26469706673582212206106e77db6dfe0e930b9a5ee5e3078ba6a3153720eeb9a328bf618ec99222ef264736f6c63430008220033';

const batchAccountAbi = parseAbi(['function exec(address to, bytes[] datas)']);

/** Blue authorization of the bundle, which the SDK no longer requests for a debt-free position. */
const authorizeBundle = {
  to: getChainAddresses(base.id).blue,
  data: encodeFunctionData({
    abi: blueAbi,
    functionName: 'setAuthorization',
    args: [bundle, true],
  }),
};

const openEthereumClosePosition = async (fork: AnvilTestClient) => {
  const { blue } = getChainAddresses(mainnet.id);
  const params = new MarketParams({
    loanToken: ethereumMarket.collateralToken,
    collateralToken: ethereumMarket.loanToken,
    oracle: '0x000000000000000000000000000000000000F00D',
    irm: zeroAddress,
    lltv: ethereumMarket.lltv,
  });
  const forwardPrice = await fork.readContract({
    address: ethereumMarket.oracle,
    abi: parseAbi(['function price() view returns (uint256)']),
    functionName: 'price',
  });
  const price = ORACLE_PRICE_SCALE ** 2n / forwardPrice;
  await fork.setCode({
    address: params.oracle,
    bytecode: constantPriceOracleCode(price),
  });
  await fork.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'createMarket',
    args: [params],
  });
  const target = BigInt(ethereumResponse.buyAmount);
  await fork.deal({ erc20: params.loanToken, amount: target });
  await fork.approve({ address: params.loanToken, args: [blue, target] });
  await fork.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'supply',
    args: [params, target, 0n, fork.account.address, '0x'],
  });
  const supplied = parseUnits('5000', 6);
  await fork.impersonateAccount({ address: user });
  await fork.setBalance({ address: user, value: parseUnits('1', 18) });
  await fork.deal({
    erc20: params.collateralToken,
    account: user,
    amount: supplied,
  });
  // A zero-rate market leaves a one-unit interest buffer, so the recorded exact output covers all debt plus that unit.
  const debt = target - 1n;
  await sendInNextBlockAs(fork, {
    from: user,
    txs: [
      {
        to: params.collateralToken,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [blue, supplied],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'supplyCollateral',
          args: [params, supplied, user, '0x'],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'borrow',
          args: [params, debt, 0n, user, user],
        }),
      },
    ],
  });
  return { blue, params, price, target, supplied, debt };
};

describe.sequential('MorphoBlue.close round trip through 0x on Base and Ethereum forks', () => {
  ethereumTest(
    'Ethereum: replays a recorded USDC to WETH Close on a fork-only reverse market and returns the unsold collateral',
    async ({ client }) => {
      const fork = client as AnvilTestClient;
      const { blue, params, price, target, supplied, debt } = await openEthereumClosePosition(fork);
      const ethereumBundle = await deployedZeroExLeverageBundle(fork);
      const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const quote = await fetchZeroExQuote({
        chainId: mainnet.id,
        kind: 'closeKeepCollateral',
        marketParams: params,
        userAddress: user,
        amount: target,
        deadline: leverageDeadline(leverageData),
        slippage,
        apiKey: 'recorded',
        unsafeSkipSignatureVerification: true, // the fixture response is unsigned
        fetch: recordedZeroExFetch(ethereumResponse),
      });
      const close = market.close({
        userAddress: user,
        leverageData,
        quote,
        slippage,
        now: leverageData.block.timestamp,
      });
      const tx = close.buildTx();
      const { settler, maxCollateralIn, minLoanOut, oracleDeviation } = tx.action.args;
      const plan = await prepareBlueClose(fork, {
        chainId: mainnet.id,
        account: user,
        marketParams: params,
        leverageData,
        quote,
        slippage,
        now: leverageData.block.timestamp,
      });
      const transactions = buildTransactions(parseTransactionPlan(serializeTransactionPlan(plan)));
      expect(transactions.slice(0, -1)).toEqual([...(await close.getRequirements()), tx]);
      assert(settler != null);
      const tokens = [params.collateralToken, params.loanToken];
      const balances = (account: Address) => readBalances(fork, { account, params });
      const routerBalances = () => readSwapRouterBalances(fork, { tokens, settler });
      const userBefore = await balances(user);
      const bundleBefore = await balances(ethereumBundle);
      const routerBefore = await routerBalances();
      expect(tx.to).toBe(ethereumBundle);
      await sendInNextBlockAs(fork, {
        from: user,
        txs: transactions,
      });
      expect(
        await fork.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'isAuthorized',
          args: [user, ethereumBundle],
        }),
      ).toBe(false);
      expect(
        await fork.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'position',
          args: [params.id, user],
        }),
      ).toEqual([0n, 0n, 0n]);
      const flows = await readCloseFlows(fork, params);
      expect(flows.repaid).toBe(debt);
      expect(flows.loanBought).toBe(target);
      expect(flows.loanBought).toBeGreaterThanOrEqual(minLoanOut);
      expect(flows.collateralSold).toBeGreaterThan(0n);
      expect(flows.collateralSold).toBeLessThanOrEqual(maxCollateralIn);
      expect(oracleDeviation.oraclePrice).toBe(price);
      expect(
        MathLib.mulDivDown(flows.loanBought, ORACLE_PRICE_SCALE, flows.collateralSold),
      ).toBeGreaterThanOrEqual(oracleDeviation.worstPrice);
      expect(await balances(user)).toEqual([
        userBefore[0] + flows.loanBought - debt,
        userBefore[1] + supplied - flows.collateralSold,
      ]);
      expect(await balances(ethereumBundle)).toEqual(bundleBefore);
      expect(await routerBalances()).toEqual(routerBefore);
    },
    leverageRoundTripTimeout,
  );
  recordedTest(
    'error: a debt-free Close is refused with LeverageCloseWithoutDebtError, and the same Close encoded by hand reverts in its AllowanceHolder swap with nothing moved',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      await deployedZeroExLeverageBundle(anvilClient);
      await openDebtFreePosition(anvilClient, {
        account: user,
        amount: collateral,
      });
      const market = anvilClient.extend(morphoViemExtension()).morpho.blue(marketParams, base.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      expect(leverageData.position.borrowShares).toBe(0n);
      expect(leverageData.position.collateral).toBe(collateral);
      const { timestamp: now } = await anvilClient.getBlock();
      expect(() => market.close({ userAddress: user, leverageData, slippage, now })).toThrow(
        LeverageCloseWithoutDebtError,
      );
      expect(() => market.close({ userAddress: user, leverageData, slippage, now })).toThrow(
        'market.withdrawCollateral (blueWithdrawCollateral)',
      );

      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [authorizeBundle],
      });
      const before = await readAccountState(anvilClient, user);
      const bundleBefore = await readAccountState(anvilClient, bundle);
      // The zero bounds and empty swap data the SDK encoded for a debt-free Close before it refused one. Bundles
      // 9fc07a3 L180-L189: without debt the Close still withdraws the collateral and calls AllowanceHolder with the
      // signed swap data, which reverts on empty calldata.
      const args = [marketParams, 0n, 0n, '0x', now + 3600n] as const;
      expect(
        await closeCallsAddress(anvilClient, {
          from: user,
          args,
          address: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS as Address,
        }),
      ).toBe(true);
      expect(await sendCloseAs(anvilClient, { from: user, args })).toMatchObject({
        status: 'reverted',
      });
      expect(await readAccountState(anvilClient, user)).toEqual(before);
      expect(await readAccountState(anvilClient, bundle)).toEqual(bundleBefore);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'replays a recorded exact-output quote against ZeroExLeverageBundlesV1 deployed at its taker',
    async ({ client }) => {
      const flows = await closeRoundTrip(client as AnvilTestClient, {
        quoteFor: recordedCloseQuote,
      });
      // The exact-output fill buys exactly the quote's buyAmount; the debt plus the interest buffer equals it, so the
      // user gets back the buffer that interest did not use.
      expect(flows.loanBought).toBe(closeBuyAmount);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "error: a second Close in the same transaction reverts with the bundle's Reentrancy, while the same batch with one Close repays everything",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { close } = await prepareClose(anvilClient, {
        quoteFor: recordedCloseQuote,
      });
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: await close.getRequirements(),
      });
      // The user becomes a smart account that batches calls: bundles 9fc07a3 keeps its transient initiator set for
      // the whole transaction (L37, L175-L176), so only one entrypoint call can succeed per transaction.
      await anvilClient.setCode({ address: user, bytecode: batchAccountCode });
      const { data } = close.buildTx();
      const batch = (datas: readonly Hex[]) =>
        encodeFunctionData({
          abi: batchAccountAbi,
          functionName: 'exec',
          args: [bundle, datas],
        });
      const before = await readCloseState(anvilClient);

      const error = await anvilClient
        .call({ account: user, to: user, data: batch([data, data]) })
        .catch((e: unknown) => e);
      assert(error instanceof BaseError);
      const raw = error.walk((e) => typeof (e as { data?: unknown }).data === 'string') as {
        data?: Hex;
      } | null;
      assert(raw?.data !== undefined);
      expect(decodeErrorResult({ abi: zeroExLeverageBundlesV1Abi, data: raw.data }).errorName).toBe(
        'Reentrancy',
      );

      const wallet = createWalletClient({
        chain: anvilClient.chain,
        transport: http(anvilClient.transport.url),
      });
      const send = (datas: readonly Hex[]) =>
        wallet.sendTransaction({
          account: user,
          chain: anvilClient.chain,
          to: user,
          data: batch(datas),
          gas: 8_000_000n,
        });
      const reverted = await send([data, data]);
      await anvilClient.mine({ blocks: 1 });
      expect((await anvilClient.getTransactionReceipt({ hash: reverted })).status).toBe('reverted');
      expect(await readCloseState(anvilClient)).toEqual(before);

      const hash = await send([data]);
      await anvilClient.mine({ blocks: 1 });
      expect((await anvilClient.getTransactionReceipt({ hash })).status).toBe('success');
      const [, borrowShares] = (await readCloseState(anvilClient)).position;
      expect(borrowShares).toBe(0n);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'S-11 behavior: a position past its LLTV at the oracle still closes, as neither the SDK nor Blue checks health: Blue clears the borrow shares before the repay callback withdraws the collateral',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      // 100 USDC per WETH: the position's 1 WETH is worth about its 100 USDC debt, far past the 86% LLTV.
      const crashedPrice = 10n ** 26n;
      await closeRoundTrip(anvilClient, {
        quoteFor: recordedCloseQuote,
        beforeBuild: async () => {
          await anvilClient.setCode({
            address: marketParams.oracle,
            bytecode: constantPriceOracleCode(crashedPrice),
          });
          const { position } = await anvilClient
            .extend(morphoViemExtension())
            .morpho.blue(marketParams, base.id)
            .getLeverageData({ userAddress: user });
          expect(position.market.price).toBe(crashedPrice);
          assert(position.ltv != null);
          expect(position.ltv).toBeGreaterThan(marketParams.lltv);
          expect(position.isHealthy).toBe(false);
        },
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    '[INV-14] [S-5] behavior: the recorded quote also closes through a bundle only registered with registerCustomAddresses, on its code check, requiring no token approval',
    async ({ client }) => {
      unshipZeroExLeverageBundle(base.id);
      try {
        expect(isShippedZeroExLeverageBundle(base.id, bundle)).toBe(false);
        await closeRoundTrip(client as AnvilTestClient, {
          quoteFor: recordedCloseQuote,
        });
      } finally {
        shipZeroExLeverageBundle(base.id, bundle);
      }
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'S-10 behavior: while the oracle reverts, a Close with debt is refused with LeverageOraclePriceUnavailableError and the no-swap full-repay exit still returns all the collateral',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(base.id);
      await deployedZeroExLeverageBundle(anvilClient);
      const { market } = await openPositionClosableFor(anvilClient, closeBuyAmount);
      // PUSH1 0, PUSH1 0, REVERT: every oracle read reverts, as Blue's own would.
      await anvilClient.setCode({
        address: marketParams.oracle,
        bytecode: '0x60006000fd',
      });
      await anvilClient.deal({
        erc20: marketParams.loanToken,
        account: user,
        amount: 2n * closeBuyAmount,
      });
      const leverageData = await market.getLeverageData({ userAddress: user });
      expect(leverageData.position.market.price).toBeUndefined();
      expect(leverageData.position.borrowShares).toBeGreaterThan(0n);
      const { timestamp: now } = await anvilClient.getBlock();
      const quote = await recordedCloseQuote(closeBuyAmount, leverageDeadline(leverageData));
      expect(() => market.close({ userAddress: user, leverageData, quote, slippage, now })).toThrow(
        LeverageOraclePriceUnavailableError,
      );

      const userCollateralBefore = await anvilClient.readContract({
        address: marketParams.collateralToken,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [user],
      });
      // Blue's health check returns true at zero borrow shares before it reads the price.
      const exit = market.repayWithdrawCollateral({
        userAddress: user,
        positionData: leverageData.position,
        repayShares: maxUint256,
        collateralAssets: leverageData.position.collateral,
        now,
        deadline: now + 3_600n,
      });
      // The client signs nothing, so every requirement is a transaction.
      const requirements = (await exit.getRequirements()).map((requirement) => {
        assert('data' in requirement);
        return requirement;
      });
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...requirements, exit.buildTx()],
      });

      expect(
        await anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'position',
          args: [marketParams.id, user],
        }),
      ).toEqual([0n, 0n, 0n]);
      expect(
        (await anvilClient.readContract({
          address: marketParams.collateralToken,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [user],
        })) - userCollateralBefore,
      ).toBe(collateral);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'behavior: a forged exact-output quote whose calldata and maxSellAmount allow selling all the collateral builds with the slippage unchanged, the SDK signing that cap, and its fill sells more than the recorded cap: 4.2% above the estimate of the quote at 0.5% slippage, the rest returning to the user',
    async ({ client }) => {
      assert(closeResponse.maxSellAmount != null);
      const recordedCap = BigInt(closeResponse.maxSellAmount);
      const word = (value: bigint) => value.toString(16).padStart(64, '0');
      const data = closeResponse.transaction.data.replaceAll(word(recordedCap), word(collateral));
      expect(data).not.toBe(closeResponse.transaction.data);
      expect(collateral).toBeGreaterThan(recordedCap * 10n);
      let signedCap = 0n;
      let estimate = 0n;
      const flows = await closeRoundTrip(client as AnvilTestClient, {
        quoteFor: async (amount, deadline) => {
          const quote = await fetchZeroExQuote({
            chainId: base.id,
            kind: 'closeKeepCollateral',
            marketParams,
            userAddress: user,
            amount,
            slippage,
            deadline,
            apiKey: 'recorded',
            unsafeSkipSignatureVerification: true, // the fixture response is unsigned
            fetch: recordedZeroExFetch({
              ...closeResponse,
              maxSellAmount: collateral.toString(),
              transaction: { ...closeResponse.transaction, data },
            } as typeof closeResponse),
          });
          assert(quote.mode === 'exactOutput');
          signedCap = quote.maxSellAmount;
          estimate = quote.estimatedNetSellAmount;
          return quote;
        },
      });
      // Nothing in the SDK compares the cap with the slippage or the estimate: only the route's pools bound the fill.
      expect(signedCap).toBe(collateral);
      expect(flows.maxCollateralIn).toBe(collateral);
      expect(flows.encodedMaxCollateralIn).toBe(collateral);
      // The same route given a larger cap sells more for the same buyAmount: past the cap 0x quoted, so past the
      // caller's slippage, which the recorded quote's cap would have refused.
      expect(flows.loanBought).toBe(closeBuyAmount);
      expect(flows.collateralSold).toBeGreaterThan(recordedCap);
      expect(estimate).toBeGreaterThan(0n);
      expect(flows.collateralSold).toBeGreaterThan((estimate * 104n) / 100n);
      expect(flows.collateralSold).toBeLessThan((estimate * 105n) / 100n);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'behavior: with the oracle pricing the collateral 30% above the swap, the Close reports a deviation above the 15% a Lever refuses, is not refused and repays everything within its signed bounds',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { oracleDeviation } = await closeRoundTrip(anvilClient, {
        quoteFor: recordedCloseQuote,
        beforeBuild: async () => {
          const price = await anvilClient.readContract({
            address: marketParams.oracle,
            abi: parseAbi(['function price() view returns (uint256)']),
            functionName: 'price',
          });
          await anvilClient.setCode({
            address: marketParams.oracle,
            bytecode: constantPriceOracleCode((price * 130n) / 100n),
          });
        },
      });
      assert(oracleDeviation.status === 'measured');
      expect(oracleDeviation.deviation).toBeGreaterThan(LEVERAGE_MAX_ORACLE_DEVIATION);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-29 error: a Close fill that delivers less than the signed minLoanOut reverts with the bundle's InsufficientOutput, and nothing moves",
    async ({ client }) => {
      // The exact-output fill lands at the quote's buyAmount: a floor 1% above it stands for a fill short of minLoanOut.
      await expectCloseRevert(client as AnvilTestClient, {
        bounds: ({ maxCollateralIn }) => ({
          maxCollateralIn,
          minLoanOut: (closeBuyAmount * 101n) / 100n,
        }),
        errorName: 'InsufficientOutput',
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'maxIn error: a signed maxCollateralIn one wei below the AllowanceHolder amount makes the Close revert, and nothing moves',
    async ({ client }) => {
      await expectCloseRevert(client as AnvilTestClient, {
        bounds: ({ maxCollateralIn, minLoanOut }) => ({
          maxCollateralIn: maxCollateralIn - 1n,
          minLoanOut,
        }),
        // The bundle approves AllowanceHolder for exactly maxCollateralIn, so pulling the quoted amount fails in WETH's
        // transferFrom, which reverts without data. The bundle's and Settler's own checks (InsufficientOutput,
        // ExcessiveInput, TooMuchSlippage) all revert with a selector.
        revertData: '0x',
      });
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-31 behavior: another account replaying or crafting a Close cannot touch an indebted user's position, with or without its own debt-free position",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { close } = await prepareClose(anvilClient, {
        quoteFor: recordedCloseQuote,
      });
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: await close.getRequirements(),
      });
      const userBefore = await readAccountState(anvilClient, user);
      expect(userBefore.authorized).toBe(true);
      expect(userBefore.position[1]).toBeGreaterThan(0n);
      expect(userBefore.position[2]).toBe(collateral);
      const bundleBefore = await readAccountState(anvilClient, bundle);
      const closes = [decodeCloseArgs(close.buildTx().data), craftedCloseArgs(collateral)];

      await anvilClient.impersonateAccount({ address: attacker });
      await anvilClient.setBalance({
        address: attacker,
        value: parseUnits('1', 18),
      });
      const attackerBefore = await readAccountState(anvilClient, attacker);
      // Without a position of its own, the caller's Close takes the debt-free branch and withdraws zero collateral.
      for (const args of closes) {
        expect(await sendCloseAs(anvilClient, { from: attacker, args: args })).toMatchObject({
          status: 'reverted',
          errorName: 'Error',
          reason: 'zero assets',
        });
      }
      expect(await readAccountState(anvilClient, attacker)).toEqual(attackerBefore);

      // With its own debt-free position, the same Closes act on the caller's own collateral only. Bundles 9fc07a3 runs
      // the swap without debt (L187-L189): the replayed Close withdraws the caller's collateral, sells part of it for
      // the user's buy amount and sends the loan tokens and the rest to the caller. The crafted one's swap asks Blue
      // to withdraw the user's collateral, which Blue refuses.
      await sendInNextBlockAs(anvilClient, {
        from: attacker,
        txs: [authorizeBundle],
      });
      const attackerCollateral = parseUnits('0.1', 18);
      const [replayed, crafted] = closes;
      assert(replayed !== undefined && crafted !== undefined);

      await openDebtFreePosition(anvilClient, {
        account: attacker,
        amount: attackerCollateral,
      });
      const own = await readAccountState(anvilClient, attacker);
      expect(own.position).toEqual([0n, 0n, attackerCollateral]);
      expect(await sendCloseAs(anvilClient, { from: attacker, args: replayed })).toEqual({
        status: 'success',
      });
      const sold = await readAccountState(anvilClient, attacker);
      expect(sold.position).toEqual([0n, 0n, 0n]);
      expect(sold.balances[0]).toBeGreaterThan(own.balances[0]);
      expect(sold.balances[1]).toBeGreaterThan(own.balances[1]);
      expect(sold.balances[1]).toBeLessThan(own.balances[1] + attackerCollateral);
      expect(await readAccountState(anvilClient, user)).toEqual(userBefore);
      expect(await readAccountState(anvilClient, bundle)).toEqual(bundleBefore);

      await openDebtFreePosition(anvilClient, {
        account: attacker,
        amount: attackerCollateral,
      });
      const funded = await readAccountState(anvilClient, attacker);
      expect(await sendCloseAs(anvilClient, { from: attacker, args: crafted })).toMatchObject({
        status: 'reverted',
        errorName: 'Error',
        reason: 'unauthorized',
      });
      expect(await readAccountState(anvilClient, attacker)).toEqual(funded);
      expect(await readAccountState(anvilClient, user)).toEqual(userBefore);
      expect(await readAccountState(anvilClient, bundle)).toEqual(bundleBefore);

      expect(await readAccountState(anvilClient, user)).toEqual(userBefore);
      expect(await readAccountState(anvilClient, bundle)).toEqual(bundleBefore);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-31 behavior: another account's Close cannot withdraw the collateral of a debt-free user who authorized the bundle",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      await deployedZeroExLeverageBundle(anvilClient);
      await openDebtFreePosition(anvilClient, {
        account: user,
        amount: collateral,
      });
      const { timestamp: now } = await anvilClient.getBlock();
      // The SDK refuses a debt-free Close, so the user's own one is encoded by hand.
      const ownClose: CloseArgs = [marketParams, collateral, 0n, '0x', now + 3600n];
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [authorizeBundle],
      });
      const userBefore = await readAccountState(anvilClient, user);
      expect(userBefore.authorized).toBe(true);
      expect(userBefore.position).toEqual([0n, 0n, collateral]);
      const bundleBefore = await readAccountState(anvilClient, bundle);
      await anvilClient.impersonateAccount({ address: attacker });
      await anvilClient.setBalance({
        address: attacker,
        value: parseUnits('1', 18),
      });
      const attackerBefore = await readAccountState(anvilClient, attacker);

      for (const args of [ownClose, craftedCloseArgs(collateral)]) {
        expect(await sendCloseAs(anvilClient, { from: attacker, args: args })).toMatchObject({
          status: 'reverted',
          errorName: 'Error',
          reason: 'zero assets',
        });
      }

      expect(await readAccountState(anvilClient, user)).toEqual(userBefore);
      expect(await readAccountState(anvilClient, attacker)).toEqual(attackerBefore);
      expect(await readAccountState(anvilClient, bundle)).toEqual(bundleBefore);

      // The user's own Close reaches its collateral and fails later, in the swap, so the "zero assets" refusals above
      // came from the caller's empty position, not the setup.
      expect(await sendCloseAs(anvilClient, { from: user, args: ownClose })).toMatchObject({
        status: 'reverted',
      });
      expect((await sendCloseAs(anvilClient, { from: user, args: ownClose })).reason).not.toBe(
        'zero assets',
      );
      expect(await readAccountState(anvilClient, user)).toEqual(userBefore);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    "S-31 behavior: another indebted account that authorized the bundle replays a Close, which closes its own position, or crafts one, both reaching AllowanceHolder, and the user's position, balances, allowances and authorization stay unchanged",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue } = getChainAddresses(base.id);
      const { close, leverageData } = await prepareClose(anvilClient, {
        quoteFor: recordedCloseQuote,
      });
      // The user also keeps a standing allowance of both tokens to the bundle, so a Close that pulled from the user
      // would find tokens to take.
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [
          ...(await close.getRequirements()),
          ...[marketParams.loanToken, marketParams.collateralToken].map((token) => ({
            to: token,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [bundle, maxUint256],
            }),
          })),
        ],
      });
      const readUser = async () => ({
        ...(await readAccountState(anvilClient, user)),
        allowances: await Promise.all(
          [marketParams.loanToken, marketParams.collateralToken].map((token) =>
            anvilClient.readContract({
              address: token,
              abi: erc20Abi,
              functionName: 'allowance',
              args: [user, bundle],
            }),
          ),
        ),
      });
      const userBefore = await readUser();
      expect(userBefore.authorized).toBe(true);
      expect(userBefore.position[1]).toBeGreaterThan(0n);
      expect(userBefore.allowances).toEqual([maxUint256, maxUint256]);
      expect(userBefore.balances[0]).toBeGreaterThan(0n);

      // The caller holds the user's position, the same collateral and debt, and authorized the bundle, so its Closes
      // take the swap branch instead of the debt-free one, and the replayed recorded quote also closes its own position.
      await openDebtFreePosition(anvilClient, {
        account: attacker,
        amount: collateral,
      });
      await sendInNextBlockAs(anvilClient, {
        from: attacker,
        txs: [
          {
            to: blue,
            data: encodeFunctionData({
              abi: blueAbi,
              functionName: 'setAuthorization',
              args: [bundle, true],
            }),
          },
          {
            to: blue,
            data: encodeFunctionData({
              abi: blueAbi,
              functionName: 'borrow',
              args: [marketParams, leverageData.position.borrowAssets, 0n, attacker, attacker],
            }),
          },
        ],
      });
      const attackerState = await readAccountState(anvilClient, attacker);
      expect(attackerState.authorized).toBe(true);
      expect(attackerState.position[1]).toBeGreaterThan(0n);

      for (const [args, replayed] of [
        [decodeCloseArgs(close.buildTx().data), true],
        [craftedCloseArgs(collateral), false],
      ] as const) {
        // Each Close starts from the caller's indebted position, whatever the other one did to it.
        const snapshot = await anvilClient.snapshot();
        expect(
          await closeCallsAddress(anvilClient, {
            from: attacker,
            args,
            address: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS as Address,
          }),
        ).toBe(true);
        expect(
          await closeTransfersFrom(anvilClient, {
            from: attacker,
            args,
            owner: user,
          }),
        ).toEqual([]);
        const { status } = await sendCloseAs(anvilClient, {
          from: attacker,
          args,
        });
        // The replay is a valid Close for the caller's own position, so it must land and repay the caller's debt; the
        // crafted call may revert, and its trace above shows it reached AllowanceHolder.
        if (replayed) {
          expect(status).toBe('success');
          const [, borrowShares, collateralLeft] = (await readAccountState(anvilClient, attacker))
            .position;
          expect(borrowShares).toBe(0n);
          expect(collateralLeft).toBeLessThan(collateral);
        }
        expect(await readUser()).toEqual(userBefore);
        await anvilClient.revert({ id: snapshot });
      }
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'error: a Close whose debt grew past the interest buffer between build and execution reverts, and nothing moves',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { close, leverageData } = await prepareClose(anvilClient, {
        quoteFor: recordedCloseQuote,
      });
      // The bundle would cover a shortfall from any loan token it held: start it from none.
      await anvilClient.deal({
        erc20: marketParams.loanToken,
        account: bundle,
        amount: 0n,
      });
      const buffer = computeCloseInterestBuffer(leverageData);
      expect(buffer).toBeGreaterThan(0n);
      // One wei more debt than the buffer covers, on top of the interest that accrues meanwhile.
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...(await close.getRequirements()), blueCall('borrow', buffer + 1n)],
      });
      const { position } = await anvilClient
        .extend(morphoViemExtension())
        .morpho.blue(marketParams, base.id)
        .getLeverageData({ userAddress: user });
      expect(position.borrowAssets).toBeGreaterThan(closeBuyAmount);
      const before = await readCloseState(anvilClient);

      expect(
        await sendCloseAs(anvilClient, {
          from: user,
          args: decodeCloseArgs(close.buildTx().data),
        }),
      ).toMatchObject({ status: 'reverted', reason: 'transferFrom reverted' });
      expect(await readCloseState(anvilClient)).toEqual(before);
      expect(before.bundle[0]).toBe(0n);
    },
    leverageRoundTripTimeout,
  );

  recordedTest(
    'behavior: with an hour of interest added to the debt, a Close sent at its deadline still repays everything, and fails with DeadlinePassed and nothing moved one second later',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { close, leverageData, quote } = await prepareClose(anvilClient, {
        quoteFor: recordedUniswapCloseQuote,
      });
      await anvilClient.deal({
        erc20: marketParams.loanToken,
        account: bundle,
        amount: 0n,
      });
      const buffer = computeCloseInterestBuffer(leverageData);
      // The buffer is four hours of interest at the data block's rate: add the hour a Close can wait for its deadline.
      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...(await close.getRequirements()), blueCall('borrow', buffer / 4n)],
      });
      const args = decodeCloseArgs(close.buildTx().data);
      const deadline = args[4];
      expect(deadline).toBe(leverageData.block.timestamp + 3_600n);
      // The quote was fetched with the Close's deadline, so the Settler permit it fills expires with the Close.
      expect(args[3]).toContain(pad(numberToHex(deadline)).slice(2));
      const before = await readCloseState(anvilClient);
      const snapshot = await anvilClient.snapshot();

      expect(
        await sendCloseAs(anvilClient, {
          from: user,
          args: args,
          timestamp: deadline + 1n,
        }),
      ).toMatchObject({ status: 'reverted', errorName: 'DeadlinePassed' });
      expect(await readCloseState(anvilClient)).toEqual(before);

      await anvilClient.revert({ id: snapshot });
      expect(
        await sendCloseAs(anvilClient, {
          from: user,
          args: args,
          timestamp: deadline,
        }),
      ).toEqual({ status: 'success' });
      const after = await readCloseState(anvilClient);
      expect(after.position).toEqual([0n, 0n, 0n]);
      expect(after.bundle).toEqual(before.bundle);
      const flows = await readCloseFlows(anvilClient);
      expect(flows.repaid).toBeGreaterThan(leverageData.position.borrowAssets + buffer / 4n);
      expect(flows.loanBought).toBe(closeBuyAmount);
      expect(flows.collateralSold).toBeLessThanOrEqual(quote.maxSellAmount);
      expect(after.user).toEqual([
        before.user[0] + flows.loanBought - flows.repaid,
        before.user[1] + collateral - flows.collateralSold,
      ]);
      expect(flows.loanBought - flows.repaid).toBeGreaterThan(0n);
    },
    leverageRoundTripTimeout,
  );

  describe.each([
    { label: '96.5%', lltv: parseUnits('96.5', 16) },
    { label: '98%', lltv: parseUnits('98', 16) },
  ])('on a $label LLTV market at the Base leverage fork block', ({ lltv }) => {
    const readPrice = (client: AnvilTestClient) =>
      client.readContract({
        address: marketParams.oracle,
        abi: parseAbi(['function price() view returns (uint256)']),
        functionName: 'price',
      });

    /**
     * Opens, on the market at `lltv`, a position at the safe LTV whose debt plus the Close interest buffer equals the
     * recorded quote's buy amount, and builds its keep-collateral Close from that quote.
     */
    const prepareLeveredClose = async (client: AnvilTestClient) => {
      const { blue } = getChainAddresses(base.id);
      const params = await setUpLltvMarket(client, {
        marketParams,
        lltv,
        liquidity: parseUnits('1000', 6),
      });
      await deployedZeroExLeverageBundle(client);
      const collateralAssets = MathLib.mulDivUp(
        MathLib.wDivUp(closeBuyAmount, getSafeLtv(lltv)),
        ORACLE_PRICE_SCALE,
        await readPrice(client),
      );
      const blueTx = (
        functionName: 'supplyCollateral' | 'borrow' | 'repay',
        assets: bigint,
      ): { to: Address; data: Hex } => ({
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName,
          args:
            functionName === 'borrow'
              ? [params, assets, 0n, user, user]
              : functionName === 'repay'
                ? [params, assets, 0n, user, '0x']
                : [params, assets, user, '0x'],
        } as never),
      });
      await client.impersonateAccount({ address: user });
      await client.setBalance({ address: user, value: parseUnits('1', 18) });
      await client.deal({ erc20: params.collateralToken, account: user, amount: collateralAssets });
      await client.deal({ erc20: params.loanToken, account: user, amount: parseUnits('1', 6) });
      await sendInNextBlockAs(client, {
        from: user,
        txs: [
          ...[params.collateralToken, params.loanToken].map((token) => ({
            to: token,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [blue, maxUint256],
            }),
          })),
          blueTx('supplyCollateral', collateralAssets),
          blueTx('borrow', closeBuyAmount - closeBuyAmount / 10_000n),
        ],
      });
      const market = client.extend(morphoViemExtension()).morpho.blue(params, base.id);
      for (let attempt = 0; attempt < 6; attempt++) {
        const leverageData = await market.getLeverageData({ userAddress: user });
        const gap =
          closeBuyAmount -
          leverageData.position.borrowAssets -
          computeCloseInterestBuffer(leverageData);
        if (gap === 0n) {
          const quote = await fetchZeroExQuote({
            chainId: base.id,
            kind: 'closeKeepCollateral',
            marketParams: params,
            userAddress: user,
            amount: closeBuyAmount,
            slippage,
            deadline: leverageDeadline(leverageData),
            apiKey: 'recorded',
            unsafeSkipSignatureVerification: true, // the fixture response is unsigned
            fetch: recordedZeroExFetch(closeResponse),
          });
          assert(quote.mode === 'exactOutput');
          const closeWith = (data: typeof leverageData) =>
            market.close({
              userAddress: user,
              leverageData: data,
              quote,
              slippage,
              now: data.block.timestamp,
            });
          return { params, market, collateralAssets, leverageData, quote, closeWith };
        }
        await sendInNextBlockAs(client, {
          from: user,
          txs: [gap > 0n ? blueTx('borrow', gap) : blueTx('repay', -gap)],
        });
      }
      throw new Error('debt plus the Close interest buffer never matched the quote');
    };

    recordedTest(
      'behavior: a position at the safe LTV closes, selling most of its collateral within maxCollateralIn and returning the rest to the user',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const { params, collateralAssets, leverageData, quote, closeWith } =
          await prepareLeveredClose(anvilClient);
        const ltv = leverageData.position.ltv;
        assert(ltv != null);
        expect(ltv).toBeGreaterThan(getSafeLtv(lltv) - MathLib.WAD / 1000n);
        expect(ltv).toBeLessThanOrEqual(getSafeLtv(lltv));
        const close = closeWith(leverageData);
        const tx = close.buildTx();
        const { maxCollateralIn, minLoanOut } = tx.action.args;
        expect(maxCollateralIn).toBe(quote.maxSellAmount);
        expect(maxCollateralIn).toBeLessThanOrEqual(collateralAssets);
        // The whole position is at stake: the swap may take more than nine tenths of the collateral.
        expect(maxCollateralIn * 10n).toBeGreaterThan(collateralAssets * 9n);
        const balances = (account: Address) => readBalances(anvilClient, { account, params });
        const userBefore = await balances(user);
        const bundleBefore = await balances(bundle);

        await sendInNextBlockAs(anvilClient, {
          from: user,
          txs: [...(await close.getRequirements()), tx],
        });

        expect(
          await anvilClient.readContract({
            address: getChainAddresses(base.id).blue,
            abi: blueAbi,
            functionName: 'position',
            args: [params.id, user],
          }),
        ).toEqual([0n, 0n, 0n]);
        const flows = await readCloseFlows(anvilClient, params);
        expect(flows.loanBought).toBeGreaterThanOrEqual(minLoanOut);
        expect(flows.collateralSold).toBeLessThanOrEqual(maxCollateralIn);
        expect(await balances(user)).toEqual([
          userBefore[0] + flows.loanBought - flows.repaid,
          userBefore[1] + collateralAssets - flows.collateralSold,
        ]);
        expect(await balances(bundle)).toEqual(bundleBefore);
      },
      leverageRoundTripTimeout,
    );

    recordedTest(
      'error: a healthy position holding 5% less collateral than the quote may sell, the oracle pricing it 10% above the swap, is refused with LeverageCloseInputExceedsCollateralError before any transaction',
      async ({ client }) => {
        const anvilClient = client as AnvilTestClient;
        const { params, market, quote, closeWith } = await prepareLeveredClose(anvilClient);
        // With the oracle 10% higher, Blue lets the position keep less collateral than the swap may take.
        const { blue } = getChainAddresses(base.id);
        const kept = (quote.maxSellAmount * 95n) / 100n;
        const [, , held] = await anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'position',
          args: [params.id, user],
        });
        await anvilClient.setCode({
          address: marketParams.oracle,
          bytecode: constantPriceOracleCode(((await readPrice(anvilClient)) * 110n) / 100n),
        });
        await sendInNextBlockAs(anvilClient, {
          from: user,
          txs: [
            {
              to: blue,
              data: encodeFunctionData({
                abi: blueAbi,
                functionName: 'withdrawCollateral',
                args: [params, held - kept, user, user],
              }),
            },
          ],
        });
        const leverageData = await market.getLeverageData({ userAddress: user });
        expect(leverageData.position.isHealthy).toBe(true);
        const before = await readBalances(anvilClient, { account: user, params });
        expect(() => closeWith(leverageData)).toThrow(
          expect.objectContaining({
            constructor: LeverageCloseInputExceedsCollateralError,
            cap: quote.maxSellAmount,
            collateral: kept,
          }),
        );
        expect(await readBalances(anvilClient, { account: user, params })).toEqual(before);
      },
      leverageRoundTripTimeout,
    );
  });

  /**
   * Opt-in only (`ZEROEX_API_KEY` and `ZEROEX_LIVE_CLOSE=1`), never part of CI's gate: a live route can draw on a
   * source that does not behave on an Anvil fork, so Settler fills almost nothing and reverts with TooMuchSlippage.
   * The gating Close round trip replays the recorded quote at its pinned block, and the S-29 and maxIn scenarios
   * cover a route that delivers too little.
   */
  liveTest.skipIf(liveBaseForkBlock == null || process.env.ZEROEX_LIVE_CLOSE !== '1')(
    'closes with a live 0x quote against ZeroExLeverageBundlesV1 deployed at its taker',
    async ({ client }) => {
      await closeRoundTrip(client as AnvilTestClient, {
        quoteFor: (amount, deadline) =>
          fetchZeroExQuote({
            chainId: base.id,
            kind: 'closeKeepCollateral',
            marketParams,
            userAddress: user,
            amount,
            slippage,
            deadline,
            apiKey: process.env.ZEROEX_API_KEY as string,
          }),
      });
    },
    leverageRoundTripTimeout,
  );
});
