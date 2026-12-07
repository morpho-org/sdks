import { readFileSync } from "node:fs";
import { blueAbi } from "@morpho-org/blue-sdk-viem";
import { markets } from "@morpho-org/morpho-test";
import { etchZeroExLeverageBundle } from "@morpho-org/morpho-test/leverage";
import { getChainAddresses } from "@morpho-org/morpho-ts";
import type { AnvilTestClient } from "@morpho-org/test";
import { createViemTest } from "@morpho-org/test/vitest";
import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  createWalletClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  http,
  maxUint256,
  parseAbi,
  parseUnits,
} from "viem";
import { base } from "viem/chains";
import { assert, beforeAll, describe, expect, vi } from "vitest";
import { zeroExLeverageBundlesV1Abi } from "../../../src/abis.js";
import {
  fetchZeroExQuote,
  leverageDeadline,
  morphoViemExtension,
} from "../../../src/index.js";
import {
  executeZeroExPoolMover,
  zeroExMovedPoolQuotes,
} from "../../fixtures/zeroExMovedPool.js";
import { zeroExRecording } from "../../fixtures/zeroExRecordedQuotes.js";
import {
  baseLeverageForkUrl,
  leverageRoundTripTimeout,
  readSwapRouterBalances,
  recordedZeroExFetch,
  registerRecordedZeroExLeverageBundle,
  sendInNextBlockAs,
} from "../../helpers/zeroExLeverageFork.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

/**
 * Real 0x allowance-holder quote recorded on 2026-11-30 (Base block 64222376, slippagePpm 5000, AMM sources only)
 * buying exactly 100 USDC with WETH, with the recording's bundle as taker and recipient and its user as txOrigin. A
 * Delever sized by its repay asks 0x for the same swap as a keep-collateral Close, so the Close's recording serves.
 */
const repayResponse = JSON.parse(
  readFileSync(
    new URL(
      "../../fixtures/zeroExRecordedQuotes/b-weth-usdc-close-out.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const { bundle, user, slippage } = zeroExRecording;
const marketParams = markets[base.id].usdc_eth;
const collateral = parseUnits("1", 18);
const debt = parseUnits("500", 6);
const repayAmount = BigInt(repayResponse.buyAmount);

const test = createViemTest(base, {
  forkUrl: baseLeverageForkUrl,
  chainId: base.id,
  forkBlockNumber: BigInt(repayResponse.blockNumber),
});

const movedPoolQuotes = zeroExMovedPoolQuotes.deleverExactOutput;
const movedPoolTest = createViemTest(base, {
  forkUrl: baseLeverageForkUrl,
  chainId: base.id,
  forkBlockNumber: BigInt(movedPoolQuotes.user.blockNumber),
});
/** Base's Uniswap V3 SwapRouter02 and the 0.01% WETH/USDC pool's fee: the pool the moved-pool user quote fills from. */
const swapRouter02: Address = "0x2626664c2603336E57B271c5C0b26F421741e481";
const userPoolFee = 100;
/**
 * WETH the within-cap case sells into the user quote's pool, tuned at the fork block so the Delever then sells
 * above the quote's estimate × (1 + slippage) and within its `maxSellAmount` (S-29's succeeding fill).
 */
const withinCapSell = parseUnits("2.19", 18);
const swapRouterAbi = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)",
]);
const poolMover: Address = "0x3333333333333333333333333333333333333333";
const settlerErrorsAbi = parseAbi([
  "error TooMuchSlippage(address token, uint256 expected, uint256 actual)",
]);

beforeAll(() => {
  registerRecordedZeroExLeverageBundle(base.id);
});

const { blue } = getChainAddresses(base.id);

const readPosition = async (client: AnvilTestClient) => {
  const [, borrowShares, positionCollateral] = await client.readContract({
    address: blue,
    abi: blueAbi,
    functionName: "position",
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
        functionName: "balanceOf",
        args: [account],
      }),
    ),
  );

/** Sum of `eventName`'s `assets` Blue emitted in the latest block for the user on the market. */
const assetsInLatestBlock = async (
  client: AnvilTestClient,
  eventName: "Repay" | "WithdrawCollateral" | "SupplyCollateral",
) => {
  const events = await client.getContractEvents({
    address: blue,
    abi: blueAbi,
    eventName,
    args: { id: marketParams.id, onBehalf: user },
    fromBlock: "latest",
  });
  return events.reduce(
    (total, { args }) => total + ((args as { assets?: bigint }).assets ?? 0n),
    0n,
  );
};

/** Supplies 1 WETH for the user and borrows 500 USDC against it, in the next block. */
const openPosition = async (client: AnvilTestClient) => {
  await client.impersonateAccount({ address: user });
  await client.setBalance({ address: user, value: parseUnits("1", 18) });
  await client.deal({
    erc20: marketParams.collateralToken,
    account: user,
    amount: collateral,
  });
  await sendInNextBlockAs(client, {
    from: user,
    txs: [
      {
        to: marketParams.collateralToken,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: "approve",
          args: [blue, maxUint256],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: "supplyCollateral",
          args: [marketParams, collateral, user, "0x"],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: "borrow",
          args: [marketParams, debt, 0n, user, user],
        }),
      },
    ],
  });
};

describe.sequential("MorphoBlue.delever with an exact-output quote on a Base fork", () => {
  test(
    "replays a recorded exact-output quote: repays exactly buyAmount, supplies the unsold collateral back and ends within maxLtv",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      await etchZeroExLeverageBundle(anvilClient, bundle);
      await openPosition(anvilClient);
      const market = anvilClient
        .extend(morphoViemExtension())
        .morpho.blue(marketParams, base.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const quote = await fetchZeroExQuote({
        chainId: base.id,
        kind: "deleverExactOutput",
        marketParams,
        userAddress: user,
        amount: repayAmount,
        slippage,
        deadline: leverageDeadline(leverageData),
        apiKey: "recorded",
        fetch: recordedZeroExFetch(repayResponse),
      });
      assert(quote.mode === "exactOutput");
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
      const { args } = tx.action;
      expect(args.swapMode).toBe("exactOutput");
      expect(args.minRepayAssets).toBe(repayAmount);
      expect(args.maxCollateralToSell).toBe(quote.maxSellAmount);
      const decoded = decodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        data: tx.data,
      });
      expect(decoded.functionName).toBe("zeroExLeverageBundlesV1Delever");
      expect(decoded.args?.slice(1, 3)).toEqual([
        quote.maxSellAmount,
        repayAmount,
      ]);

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
        txs: [...requirements, tx],
      });

      // An exact-output fill buys exactly buyAmount, so the debt repaid is exactly buyAmount: no surplus.
      expect(await assetsInLatestBlock(anvilClient, "Repay")).toBe(repayAmount);
      // The bundle withdraws maxCollateralToSell, the swap sells less, and the unsold collateral goes back.
      const withdrawn = await assetsInLatestBlock(
        anvilClient,
        "WithdrawCollateral",
      );
      const resupplied = await assetsInLatestBlock(
        anvilClient,
        "SupplyCollateral",
      );
      expect(withdrawn).toBe(quote.maxSellAmount);
      expect(resupplied).toBeGreaterThan(0n);
      const after = await readPosition(anvilClient);
      expect(after.collateral).toBe(before.collateral - withdrawn + resupplied);
      expect(after.collateral).toBeGreaterThan(
        before.collateral - quote.maxSellAmount,
      );
      expect(after.borrowShares).toBeLessThan(before.borrowShares);

      // The contract's own maxLtv check passed; the position read afterwards confirms it.
      const afterData = await market.getLeverageData({ userAddress: user });
      const { ltv } = afterData.position.accrueInterest(
        afterData.block.timestamp,
      );
      assert(ltv != null);
      expect(ltv).toBeLessThanOrEqual(args.maxLtv);
      expect(ltv).toBeLessThan(
        leverageData.position.accrueInterest(leverageData.block.timestamp)
          .ltv ?? 0n,
      );

      expect(await readBalances(anvilClient, user)).toEqual(userBalancesBefore);
      expect(await readBalances(anvilClient, bundle)).toEqual(
        bundleBalancesBefore,
      );
      expect(await routerBalances()).toEqual(routerBalancesBefore);
    },
    leverageRoundTripTimeout,
  );
});

/**
 * Opens the user's position and builds the exact-output Delever of the recorded moved-pool user quote, which repays
 * its `buyAmount` of USDC; then grants the Delever's requirements in their own block.
 */
const prepareMovedPoolDelever = async (client: AnvilTestClient) => {
  await etchZeroExLeverageBundle(client, bundle);
  await openPosition(client);
  const market = client
    .extend(morphoViemExtension())
    .morpho.blue(marketParams, base.id);
  const leverageData = await market.getLeverageData({ userAddress: user });
  const quote = await fetchZeroExQuote({
    chainId: base.id,
    kind: "deleverExactOutput",
    marketParams,
    userAddress: user,
    amount: BigInt(movedPoolQuotes.user.buyAmount),
    slippage,
    deadline: leverageDeadline(leverageData),
    apiKey: "recorded",
    fetch: recordedZeroExFetch(movedPoolQuotes.user),
  });
  assert(quote.mode === "exactOutput");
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
  await client.setBalance({ address: poolMover, value: parseUnits("1", 18) });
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
          functionName: "approve",
          args: [swapRouter02, amountIn],
        }),
      },
      {
        to: swapRouter02,
        data: encodeFunctionData({
          abi: swapRouterAbi,
          functionName: "exactInputSingle",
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

describe.sequential("MorphoBlue.delever with an exact-output quote whose pool moves after the quote", () => {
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
      const reverted = error.walk(
        (e) => e instanceof ContractFunctionRevertedError,
      );
      assert(reverted instanceof ContractFunctionRevertedError);
      // Spending at most maxSellAmount no longer buys the quote's buyAmount: the Settler's own floor reverts first.
      expect(reverted.data?.errorName).toBe("TooMuchSlippage");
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
      expect(receipt.status).toBe("reverted");
      expect(await readPosition(anvilClient)).toEqual(positionBefore);
      expect(await readBalances(anvilClient, user)).toEqual(userBalancesBefore);
      expect(await readBalances(anvilClient, bundle)).toEqual(
        bundleBalancesBefore,
      );
    },
    leverageRoundTripTimeout,
  );

  movedPoolTest(
    "S-29 behavior: a pool move that fills above the estimate × (1 + slippage) but within maxSellAmount still delevers within every signed bound",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { market, leverageData, quote, tx } =
        await prepareMovedPoolDelever(anvilClient);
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

      expect(
        await assetsInLatestBlock(anvilClient, "Repay"),
      ).toBeGreaterThanOrEqual(quote.buyAmount);
      const withdrawn = await assetsInLatestBlock(
        anvilClient,
        "WithdrawCollateral",
      );
      const resupplied = await assetsInLatestBlock(
        anvilClient,
        "SupplyCollateral",
      );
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
      const { ltv } = afterData.position.accrueInterest(
        afterData.block.timestamp,
      );
      assert(ltv != null);
      expect(ltv).toBeLessThanOrEqual(args.maxLtv);
      expect(ltv).toBeLessThan(
        leverageData.position.accrueInterest(leverageData.block.timestamp)
          .ltv ?? 0n,
      );

      expect(await readBalances(anvilClient, user)).toEqual(userBalancesBefore);
      expect(await readBalances(anvilClient, bundle)).toEqual(
        bundleBalancesBefore,
      );
      expect(await routerBalances()).toEqual(routerBalancesBefore);
    },
    leverageRoundTripTimeout,
  );
});
