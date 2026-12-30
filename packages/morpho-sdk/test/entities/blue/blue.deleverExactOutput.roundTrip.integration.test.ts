import type { AnvilTestClient } from '@morpho-org/test';

import { MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { markets } from '@morpho-org/morpho-test';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  type Hex,
  http,
  maxUint256,
  parseAbi,
  parseUnits,
} from 'viem';
import { base } from 'viem/chains';
import { assert, beforeAll, describe, expect, vi } from 'vitest';

import { zeroExLeverageBundlesV1Abi } from '../../../src/abis.js';
import { DEFAULT_EXECUTION_CAP_BUFFER } from '../../../src/helpers/constant.js';
import {
  buildTransactions,
  fetchZeroExQuote,
  LEVERAGE_MAX_ORACLE_DEVIATION,
  LeverageWorstFillLtvError,
  leverageDeadline,
  morphoViemExtension,
  parseTransactionPlan,
  prepareBlueDelever,
  serializeTransactionPlan,
  ZeroExQuoteSellAmountMismatchError,
} from '../../../src/index.js';
import { executeZeroExPoolMover, zeroExMovedPoolQuotes } from '../../fixtures/zeroExMovedPool.js';
import {
  readZeroExRegistryResponse,
  zeroExRegistryRecording,
} from '../../fixtures/zeroExRegistryQuotes.js';
import {
  deployedZeroExLeverageBundle,
  leverageFork,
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
 * user its txOrigin. A Delever sized by its repay asks 0x for the same swap as a keep-collateral Close, so the
 * Close's recording serves.
 */
const repayResponse = readZeroExRegistryResponse('b-weth-usdc-close-out');
const { user, slippage } = zeroExRegistryRecording;
const { bundle } = zeroExRegistryRecording[base.id];
const marketParams = markets[base.id].usdc_eth;
const collateral = parseUnits('1', 18);
const debt = parseUnits('500', 6);
const repayAmount = BigInt(repayResponse.buyAmount);

// One fork block for every recorded quote of this file: the Base leverage fork block.
const test = createViemTest(base, leverageFork[base.id].options);

const movedPoolQuotes = zeroExMovedPoolQuotes.deleverExactOutput;
const movedPoolTest = test;
/** Base's Uniswap V3 SwapRouter02 and the 0.01% WETH/USDC pool's fee: the pool the moved-pool user quote fills from. */
const swapRouter02: Address = '0x2626664c2603336E57B271c5C0b26F421741e481';
const userPoolFee = 100;
/**
 * WETH the within-cap case sells into the user quote's pool, tuned at the fork block so the Delever then sells
 * above the quote's estimate × (1 + slippage) and within its `maxSellAmount` (S-29's succeeding fill).
 */
const withinCapSell = parseUnits('2.94', 18);
const swapRouterAbi = parseAbi([
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)',
]);
const poolMover: Address = '0x3333333333333333333333333333333333333333';
const settlerErrorsAbi = parseAbi([
  'error TooMuchSlippage(address token, uint256 expected, uint256 actual)',
]);

/** Runtime code of an oracle whose `price()` (any call) returns `price`: PUSH32 price, MSTORE at 0, RETURN 32 bytes. */
const constantPriceOracleCode = (price: bigint): Hex =>
  `0x7f${price.toString(16).padStart(64, '0')}60005260206000f3`;

beforeAll(() => {
  registerRecordedZeroExLeverageBundle(base.id);
});

const { blue } = getChainAddresses(base.id);

const readPosition = async (client: AnvilTestClient) => {
  const [, borrowShares, positionCollateral] = await client.readContract({
    address: blue,
    abi: blueAbi,
    functionName: 'position',
    args: [marketParams.id, user],
  });
  return { borrowShares, collateral: positionCollateral };
};

const readBalances = (client: AnvilTestClient, account: Address) =>
  Promise.all(
    [marketParams.loanToken, marketParams.collateralToken].map((token) =>
      client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [account],
      }),
    ),
  );

/** Sum of `eventName`'s `assets` Blue emitted in the latest block for the user on the market. */
const assetsInLatestBlock = async (
  client: AnvilTestClient,
  eventName: 'Repay' | 'WithdrawCollateral' | 'SupplyCollateral',
) => {
  const events = await client.getContractEvents({
    address: blue,
    abi: blueAbi,
    eventName,
    args: { id: marketParams.id, onBehalf: user },
    fromBlock: 'latest',
  });
  return events.reduce(
    (total, { args }) => total + ((args as { assets?: bigint }).assets ?? 0n),
    0n,
  );
};

/** Supplies `collateralAssets` (1 WETH by default) for the user and borrows `borrowed` (500 USDC by default) against it, in the next block. */
const openPosition = async (
  client: AnvilTestClient,
  {
    collateralAssets = collateral,
    borrowed = debt,
  }: { readonly collateralAssets?: bigint; readonly borrowed?: bigint } = {},
) => {
  await client.impersonateAccount({ address: user });
  await client.setBalance({ address: user, value: parseUnits('1', 18) });
  await client.deal({
    erc20: marketParams.collateralToken,
    account: user,
    amount: collateralAssets,
  });
  await sendInNextBlockAs(client, {
    from: user,
    txs: [
      {
        to: marketParams.collateralToken,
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
          args: [marketParams, collateralAssets, user, '0x'],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'borrow',
          args: [marketParams, borrowed, 0n, user, user],
        }),
      },
    ],
  });
};

describe.sequential('MorphoBlue.delever with an exact-output quote on a Base fork', () => {
  test(
    'replays a recorded exact-output quote: repays exactly buyAmount, supplies the unsold collateral back and ends within maxLtv',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      await deployedZeroExLeverageBundle(anvilClient);
      await openPosition(anvilClient);
      const market = anvilClient.extend(morphoViemExtension()).morpho.blue(marketParams, base.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const quote = await fetchZeroExQuote({
        chainId: base.id,
        kind: 'deleverExactOutput',
        marketParams,
        userAddress: user,
        amount: repayAmount,
        slippage,
        deadline: leverageDeadline(leverageData),
        apiKey: 'recorded',
        unsafeSkipSignatureVerification: true, // the fixture response is unsigned
        fetch: recordedZeroExFetch(repayResponse),
      });
      assert(quote.mode === 'exactOutput');
      const { timestamp: now } = await anvilClient.getBlock();
      const delever = market.delever({
        userAddress: user,
        leverageData,
        quote,
        slippage,
        now,
      });
      const requirements = await delever.getRequirements();
      const tx = delever.buildTx();
      const plan = await prepareBlueDelever(anvilClient, {
        chainId: base.id,
        account: user,
        marketParams,
        leverageData,
        quote,
        slippage,
        now,
      });
      const txs = buildTransactions(parseTransactionPlan(serializeTransactionPlan(plan)));
      expect(txs).toEqual([...requirements, tx]);
      const { args } = tx.action;
      expect(args.swapMode).toBe('exactOutput');
      expect(args.minRepayAssets).toBe(repayAmount);
      expect(args.maxCollateralToSell).toBe(quote.maxSellAmount);
      const decoded = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      expect(decoded.functionName).toBe('zeroExLeverageBundlesV1Delever');
      expect(decoded.args?.slice(1, 3)).toEqual([quote.maxSellAmount, repayAmount]);

      const before = await readPosition(anvilClient);
      const userBalancesBefore = await readBalances(anvilClient, user);
      const bundleBalancesBefore = await readBalances(anvilClient, bundle);
      const routerBalances = () =>
        readSwapRouterBalances(anvilClient, {
          tokens: [marketParams.loanToken, marketParams.collateralToken],
          settler: args.settler,
        });
      const routerBalancesBefore = await routerBalances();

      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs,
      });
      expect(
        await anvilClient.readContract({
          address: blue,
          abi: blueAbi,
          functionName: 'isAuthorized',
          args: [user, bundle],
        }),
      ).toBe(true);

      // An exact-output fill buys exactly buyAmount, so the debt repaid is exactly buyAmount: no surplus.
      expect(await assetsInLatestBlock(anvilClient, 'Repay')).toBe(repayAmount);
      // The bundle withdraws maxCollateralToSell, the swap sells less, and the unsold collateral goes back.
      const withdrawn = await assetsInLatestBlock(anvilClient, 'WithdrawCollateral');
      const resupplied = await assetsInLatestBlock(anvilClient, 'SupplyCollateral');
      expect(withdrawn).toBe(quote.maxSellAmount);
      expect(resupplied).toBeGreaterThan(0n);
      const after = await readPosition(anvilClient);
      expect(after.collateral).toBe(before.collateral - withdrawn + resupplied);
      expect(after.collateral).toBeGreaterThan(before.collateral - quote.maxSellAmount);
      expect(after.borrowShares).toBeLessThan(before.borrowShares);

      // The contract's own maxLtv check passed; the position read afterwards confirms it.
      const afterData = await market.getLeverageData({ userAddress: user });
      const { ltv } = afterData.position.accrueInterest(afterData.block.timestamp);
      assert(ltv != null);
      expect(ltv).toBeLessThanOrEqual(args.maxLtv);
      expect(ltv).toBeLessThan(
        leverageData.position.accrueInterest(leverageData.block.timestamp).ltv ?? 0n,
      );

      expect(await readBalances(anvilClient, user)).toEqual(userBalancesBefore);
      expect(await readBalances(anvilClient, bundle)).toEqual(bundleBalancesBefore);
      expect(await routerBalances()).toEqual(routerBalancesBefore);
    },
    leverageRoundTripTimeout,
  );

  test(
    '[INV-12] behavior: an exact-output Delever from 85.83% LTV on the 86% LLTV market signs LLTV − 1, where the former rule signed above the LLTV, and executes',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { lltv } = marketParams;
      // Ten WETH, so the recorded quote's cap is under 1% of the collateral and the worst fill stays near the LLTV.
      const collateralAssets = parseUnits('10', 18);
      const price = await anvilClient.readContract({
        address: marketParams.oracle,
        abi: parseAbi(['function price() view returns (uint256)']),
        functionName: 'price',
      });
      await deployedZeroExLeverageBundle(anvilClient);
      await openPosition(anvilClient, {
        collateralAssets,
        // 99.8% of the LLTV: 85.828%.
        borrowed: MathLib.wMulDown(
          MathLib.mulDivDown(collateralAssets, price, ORACLE_PRICE_SCALE),
          (lltv * 998n) / 1000n,
        ),
      });
      const market = anvilClient.extend(morphoViemExtension()).morpho.blue(marketParams, base.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const quote = await fetchZeroExQuote({
        chainId: base.id,
        kind: 'deleverExactOutput',
        marketParams,
        userAddress: user,
        amount: repayAmount,
        slippage,
        deadline: leverageDeadline(leverageData),
        apiKey: 'recorded',
        unsafeSkipSignatureVerification: true, // the fixture response is unsigned
        fetch: recordedZeroExFetch(repayResponse),
      });
      assert(quote.mode === 'exactOutput');
      const { timestamp: now } = await anvilClient.getBlock();
      const delever = market.delever({ userAddress: user, leverageData, quote, slippage, now });
      const tx = delever.buildTx();
      const ltvBefore = leverageData.position.ltv;
      assert(ltvBefore != null);
      expect(ltvBefore).toBeLessThan(lltv);
      // The former rule's ceiling, the LTV of doing nothing over 1 − 0.25%, is above the LLTV here (about 86.04%).
      expect(
        MathLib.mulDivUp(ltvBefore, MathLib.WAD, MathLib.WAD - DEFAULT_EXECUTION_CAP_BUFFER),
      ).toBeGreaterThan(lltv);
      expect(tx.action.args.swapMode).toBe('exactOutput');
      expect(tx.action.args.maxLtv).toBe(lltv - 1n);
      expect(decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data: tx.data }).args?.[4]).toBe(
        lltv - 1n,
      );

      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...(await delever.getRequirements()), tx],
      });

      expect(await assetsInLatestBlock(anvilClient, 'Repay')).toBe(repayAmount);
      const afterData = await market.getLeverageData({ userAddress: user });
      const { ltv } = afterData.position.accrueInterest(afterData.block.timestamp);
      assert(ltv != null);
      expect(ltv).toBeLessThan(ltvBefore);
      expect(ltv).toBeLessThan(lltv - 1n);
    },
    leverageRoundTripTimeout,
  );
});

/**
 * Opens the user's position and builds the exact-output Delever of `response`, a 0x response that repays the recorded
 * `repayAmount`.
 */
const buildRecordedDelever = async (client: AnvilTestClient, response: typeof repayResponse) => {
  await deployedZeroExLeverageBundle(client);
  await openPosition(client);
  const market = client.extend(morphoViemExtension()).morpho.blue(marketParams, base.id);
  const leverageData = await market.getLeverageData({ userAddress: user });
  const quote = await fetchZeroExQuote({
    chainId: base.id,
    kind: 'deleverExactOutput',
    marketParams,
    userAddress: user,
    amount: repayAmount,
    slippage,
    deadline: leverageDeadline(leverageData),
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(response),
  });
  assert(quote.mode === 'exactOutput');
  const build = (forged: typeof quote = quote) =>
    market.delever({
      userAddress: user,
      leverageData,
      quote: forged,
      slippage,
      now: leverageData.block.timestamp,
    });
  return { market, leverageData, quote, build };
};

describe.sequential('MorphoBlue.delever with an exact-output quote the SDK does not bound', () => {
  assert(repayResponse.maxSellAmount != null);
  const recordedCap = BigInt(repayResponse.maxSellAmount);
  const word = (value: bigint) => value.toString(16).padStart(64, '0');
  /** The recorded response with its sell cap replaced by `cap`, in `maxSellAmount` and in the swap calldata. */
  const forgedResponse = (cap: bigint) => {
    const data = repayResponse.transaction.data.replaceAll(word(recordedCap), word(cap));
    expect(data).not.toBe(repayResponse.transaction.data);
    return {
      ...repayResponse,
      maxSellAmount: cap.toString(),
      transaction: { ...repayResponse.transaction, data },
    } as typeof repayResponse;
  };

  test(
    'error: a quote object whose maxSellAmount is raised above the amount its calldata lets AllowanceHolder pull is refused before any transaction',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, build } = await buildRecordedDelever(anvilClient, repayResponse);
      expect(() => build({ ...quote, maxSellAmount: quote.maxSellAmount * 2n })).toThrow(
        ZeroExQuoteSellAmountMismatchError,
      );
    },
    leverageRoundTripTimeout,
  );

  test(
    'behavior: a forged quote whose calldata and maxSellAmount both allow twice the recorded cap builds with the slippage unchanged, yet its fill sells no more than the recorded cap and supplies the rest back',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const forgedCap = recordedCap * 2n;
      const { quote, build } = await buildRecordedDelever(anvilClient, forgedResponse(forgedCap));
      expect(quote.maxSellAmount).toBe(forgedCap);
      const delever = build();
      const tx = delever.buildTx();
      // The SDK signs the forged cap: nothing compares it with the slippage or the estimate.
      expect(tx.action.args.maxCollateralToSell).toBe(forgedCap);
      expect(tx.action.args.minRepayAssets).toBe(repayAmount);
      const before = await readPosition(anvilClient);
      const userBalancesBefore = await readBalances(anvilClient, user);
      const bundleBalancesBefore = await readBalances(anvilClient, bundle);

      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...(await delever.getRequirements()), tx],
      });

      expect(await assetsInLatestBlock(anvilClient, 'Repay')).toBe(repayAmount);
      const withdrawn = await assetsInLatestBlock(anvilClient, 'WithdrawCollateral');
      const resupplied = await assetsInLatestBlock(anvilClient, 'SupplyCollateral');
      expect(withdrawn).toBe(forgedCap);
      const sold = withdrawn - resupplied;
      expect(sold).toBeLessThanOrEqual(recordedCap);
      const after = await readPosition(anvilClient);
      expect(after.collateral).toBe(before.collateral - sold);
      expect(await readBalances(anvilClient, user)).toEqual(userBalancesBefore);
      expect(await readBalances(anvilClient, bundle)).toEqual(bundleBalancesBefore);
    },
    leverageRoundTripTimeout,
  );

  test(
    'error: a forged quote whose sell cap is five times the recorded one is refused with LeverageWorstFillLtvError, as selling that cap for buyAmount would raise the LTV',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { build } = await buildRecordedDelever(anvilClient, forgedResponse(recordedCap * 5n));
      expect(() => build()).toThrow(LeverageWorstFillLtvError);
    },
    leverageRoundTripTimeout,
  );

  test(
    'behavior: with the oracle pricing the collateral 30% above the swap, the Delever reports the deviation, is not refused and executes within its signed bounds',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const price = await anvilClient.readContract({
        address: marketParams.oracle,
        abi: parseAbi(['function price() view returns (uint256)']),
        functionName: 'price',
      });
      await anvilClient.setCode({
        address: marketParams.oracle,
        bytecode: constantPriceOracleCode((price * 130n) / 100n),
      });
      const { quote, build } = await buildRecordedDelever(anvilClient, repayResponse);
      const delever = build();
      const tx = delever.buildTx();
      const { oracleDeviation } = tx.action.args;
      assert(oracleDeviation.status === 'measured');
      expect(oracleDeviation.deviation).toBeGreaterThan(LEVERAGE_MAX_ORACLE_DEVIATION);
      const before = await readPosition(anvilClient);
      const userBalancesBefore = await readBalances(anvilClient, user);

      await sendInNextBlockAs(anvilClient, {
        from: user,
        txs: [...(await delever.getRequirements()), tx],
      });

      expect(await assetsInLatestBlock(anvilClient, 'Repay')).toBe(repayAmount);
      const sold =
        (await assetsInLatestBlock(anvilClient, 'WithdrawCollateral')) -
        (await assetsInLatestBlock(anvilClient, 'SupplyCollateral'));
      expect(sold).toBeLessThanOrEqual(quote.maxSellAmount);
      expect((await readPosition(anvilClient)).collateral).toBe(before.collateral - sold);
      expect(await readBalances(anvilClient, user)).toEqual(userBalancesBefore);
    },
    leverageRoundTripTimeout,
  );
});

/**
 * Opens the user's position and builds the exact-output Delever of the recorded moved-pool user quote, which repays
 * its `buyAmount` of USDC; then grants the Delever's requirements in their own block.
 */
const prepareMovedPoolDelever = async (client: AnvilTestClient) => {
  await deployedZeroExLeverageBundle(client);
  await openPosition(client);
  const market = client.extend(morphoViemExtension()).morpho.blue(marketParams, base.id);
  const leverageData = await market.getLeverageData({ userAddress: user });
  const quote = await fetchZeroExQuote({
    chainId: base.id,
    kind: 'deleverExactOutput',
    marketParams,
    userAddress: user,
    amount: BigInt(movedPoolQuotes.user.buyAmount),
    slippage,
    deadline: leverageDeadline(leverageData),
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(movedPoolQuotes.user),
  });
  assert(quote.mode === 'exactOutput');
  const { timestamp: now } = await client.getBlock();
  const delever = market.delever({
    userAddress: user,
    leverageData,
    quote,
    slippage,
    now,
  });
  const requirements = await delever.getRequirements();
  if (requirements.length > 0) {
    await sendInNextBlockAs(client, { from: user, txs: requirements });
  }
  return { market, leverageData, quote, tx: delever.buildTx() };
};

/** Sells `amountIn` WETH for USDC into the user quote's Uniswap V3 pool, from an unrelated account, in its own block. */
const sellIntoUserPool = async (client: AnvilTestClient, amountIn: bigint) => {
  await client.impersonateAccount({ address: poolMover });
  await client.setBalance({ address: poolMover, value: parseUnits('1', 18) });
  await client.deal({
    erc20: marketParams.collateralToken,
    account: poolMover,
    amount: amountIn,
  });
  await sendInNextBlockAs(client, {
    from: poolMover,
    txs: [
      {
        to: marketParams.collateralToken,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [swapRouter02, amountIn],
        }),
      },
      {
        to: swapRouter02,
        data: encodeFunctionData({
          abi: swapRouterAbi,
          functionName: 'exactInputSingle',
          args: [
            {
              tokenIn: marketParams.collateralToken,
              tokenOut: marketParams.loanToken,
              fee: userPoolFee,
              recipient: poolMover,
              amountIn,
              amountOutMinimum: 0n,
              sqrtPriceLimitX96: 0n,
            },
          ],
        }),
      },
    ],
  });
};

describe.sequential('MorphoBlue.delever with an exact-output quote whose pool moves after the quote', () => {
  movedPoolTest(
    "S-29 error: a pool move past the quote's slippage makes the Delever revert and leaves the position unchanged",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { quote, tx } = await prepareMovedPoolDelever(anvilClient);
      const { functionName, args } = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      const simulate = () =>
        anvilClient.simulateContract({
          account: user,
          address: bundle,
          abi: [...zeroExLeverageBundlesV1Abi, ...settlerErrorsAbi],
          functionName,
          args,
        } as never);

      // Before the move, the same Delever executes.
      await simulate();
      await executeZeroExPoolMover(anvilClient, movedPoolQuotes.mover);

      const positionBefore = await readPosition(anvilClient);
      const userBalancesBefore = await readBalances(anvilClient, user);
      const bundleBalancesBefore = await readBalances(anvilClient, bundle);
      const error = await simulate().catch((e: unknown) => e);
      assert(error instanceof BaseError);
      const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
      assert(reverted instanceof ContractFunctionRevertedError);
      // Spending at most maxSellAmount no longer buys the quote's buyAmount: the Settler's own floor reverts first.
      expect(reverted.data?.errorName).toBe('TooMuchSlippage');
      const [token, expected, actual] = reverted.data?.args ?? [];
      expect(token).toBe(marketParams.loanToken);
      expect(expected).toBe(quote.buyAmount);
      expect(args[2]).toBe(quote.buyAmount);
      expect(actual as bigint).toBeLessThan(quote.buyAmount);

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
      const receipt = await anvilClient.getTransactionReceipt({ hash });
      expect(receipt.status).toBe('reverted');
      expect(await readPosition(anvilClient)).toEqual(positionBefore);
      expect(await readBalances(anvilClient, user)).toEqual(userBalancesBefore);
      expect(await readBalances(anvilClient, bundle)).toEqual(bundleBalancesBefore);
    },
    leverageRoundTripTimeout,
  );

  movedPoolTest(
    'S-29 behavior: a pool move that fills above the estimate × (1 + slippage) but within maxSellAmount still delevers within every signed bound',
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { market, leverageData, quote, tx } = await prepareMovedPoolDelever(anvilClient);
      const { args } = tx.action;
      await sellIntoUserPool(anvilClient, withinCapSell);

      const before = await readPosition(anvilClient);
      const userBalancesBefore = await readBalances(anvilClient, user);
      const bundleBalancesBefore = await readBalances(anvilClient, bundle);
      const routerBalances = () =>
        readSwapRouterBalances(anvilClient, {
          tokens: [marketParams.loanToken, marketParams.collateralToken],
          settler: args.settler,
        });
      const routerBalancesBefore = await routerBalances();

      await sendInNextBlockAs(anvilClient, { from: user, txs: [tx] });

      expect(await assetsInLatestBlock(anvilClient, 'Repay')).toBeGreaterThanOrEqual(
        quote.buyAmount,
      );
      const withdrawn = await assetsInLatestBlock(anvilClient, 'WithdrawCollateral');
      const resupplied = await assetsInLatestBlock(anvilClient, 'SupplyCollateral');
      expect(withdrawn).toBe(quote.maxSellAmount);
      expect(resupplied).toBeGreaterThan(0n);
      const sold = withdrawn - resupplied;
      // The move costs collateral: the swap sells more than the quote's estimate × (1 + slippage), and the Delever still
      // succeeds because it sells no more than the signed cap, maxSellAmount (S-29).
      expect(sold).toBeGreaterThan(
        (quote.estimatedNetSellAmount * (10n ** 18n + slippage)) / 10n ** 18n,
      );
      expect(sold).toBeLessThanOrEqual(quote.maxSellAmount);
      const after = await readPosition(anvilClient);
      expect(after.collateral).toBe(before.collateral - sold);
      expect(after.borrowShares).toBeLessThan(before.borrowShares);

      const afterData = await market.getLeverageData({ userAddress: user });
      const { ltv } = afterData.position.accrueInterest(afterData.block.timestamp);
      assert(ltv != null);
      expect(ltv).toBeLessThanOrEqual(args.maxLtv);
      expect(ltv).toBeLessThan(
        leverageData.position.accrueInterest(leverageData.block.timestamp).ltv ?? 0n,
      );

      expect(await readBalances(anvilClient, user)).toEqual(userBalancesBefore);
      expect(await readBalances(anvilClient, bundle)).toEqual(bundleBalancesBefore);
      expect(await routerBalances()).toEqual(routerBalancesBefore);
    },
    leverageRoundTripTimeout,
  );
});
