import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams, MathLib, ORACLE_PRICE_SCALE, SharesMath } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { markets } from '@morpho-org/morpho-test';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  type BaseError,
  createTestClient,
  createWalletClient,
  decodeErrorResult,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  http,
  isHex,
  parseAbi,
  parseUnits,
  zeroAddress,
} from 'viem';
import { base, mainnet } from 'viem/chains';
import { assert, describe, expect } from 'vitest';

import {
  fetchZeroExQuote,
  leverageDeadline,
  LeverageOraclePriceDeviationError,
  morphoViemExtension,
  type ZeroExLeverageSwapKind,
} from '../../../src/index.js';
import { ethereumMarket } from '../../fixtures/ethereumLeverageFork.js';
import { executeUniswapV3PoolMover } from '../../fixtures/zeroExMovedPool.js';
import {
  readZeroExRegistryQuote,
  zeroExRegistryRecording,
} from '../../fixtures/zeroExRegistryQuotes.js';
import {
  deployedZeroExLeverageBundle,
  leverageFork,
  type LeverageForkChainId,
  leverageRoundTripTimeout,
  recordedZeroExFetch,
  sendInNextBlockAs,
} from '../../helpers/zeroExLeverageFork.js';

/**
 * Every leverage action on every recorded pair of both chains, built through the SDK from a real 0x quote of
 * `zeroExRegistryQuotes.ts` and executed by the registry's deployed bundle on the chain's leverage fork: Lever,
 * Delever sized by its sale, Delever sized by its repay and Close, on a 6-decimals loan token (USDC, with WETH and
 * 8-decimals cbBTC collateral) and an 18-decimals one (WETH, with wstETH collateral), without an integrator fee, with
 * a 25 bps one and, on the exits, with the 10% cap, which a Lever refuses. The `zx-` pairs are quotes on which 0x
 * takes its own fee.
 */
const { user, slippage, feeRecipient } = zeroExRegistryRecording;

interface Pair {
  /** Prefix of the pair's recordings. */
  readonly prefix: string;
  readonly chainId: LeverageForkChainId;
  /** Deployed market whose tokens, LLTV and oracle price the fork-only market takes. */
  readonly reference: MarketParams;
  /** Loan-token liquidity supplied to the fork-only market. */
  readonly liquidity: bigint;
  /** Collateral the user deposits beside a Lever. */
  readonly deposit: bigint;
  /** Position an exit starts from. */
  readonly collateral: bigint;
  readonly debt: bigint;
  /** Integrator fees the pair was recorded with on every action, in parts per million. */
  readonly fees: readonly number[];
  /** Integrator fees the pair's exits and its refused Lever were also recorded with. */
  readonly exitFees: readonly number[];
}

const pairs: readonly Pair[] = [
  {
    prefix: 'm-weth-usdc',
    chainId: mainnet.id,
    reference: ethereumMarket,
    liquidity: parseUnits('100000', 6),
    deposit: parseUnits('5', 18),
    collateral: parseUnits('3', 18),
    debt: parseUnits('2000', 6),
    fees: [2500],
    exitFees: [100_000],
  },
  {
    prefix: 'm-wsteth-weth',
    chainId: mainnet.id,
    reference: markets[mainnet.id].eth_wstEth,
    liquidity: parseUnits('100', 18),
    deposit: parseUnits('5', 18),
    collateral: parseUnits('5', 18),
    debt: parseUnits('3', 18),
    fees: [2500],
    exitFees: [],
  },
  {
    prefix: 'b-weth-usdc',
    chainId: base.id,
    reference: markets[base.id].usdc_eth,
    liquidity: parseUnits('100000', 6),
    deposit: parseUnits('0.5', 18),
    collateral: parseUnits('1', 18),
    debt: parseUnits('600', 6),
    fees: [2500],
    exitFees: [100_000],
  },
  {
    prefix: 'b-wsteth-weth',
    chainId: base.id,
    reference: markets[base.id].eth_wstEth,
    liquidity: parseUnits('100', 18),
    deposit: parseUnits('5', 18),
    collateral: parseUnits('5', 18),
    debt: parseUnits('3', 18),
    fees: [2500],
    exitFees: [],
  },
  {
    prefix: 'zx-m-weth-usdc',
    chainId: mainnet.id,
    reference: ethereumMarket,
    liquidity: parseUnits('100000', 6),
    deposit: parseUnits('5', 18),
    collateral: parseUnits('3', 18),
    debt: parseUnits('2000', 6),
    fees: [2500],
    exitFees: [],
  },
  {
    prefix: 'zx-m-wsteth-weth',
    chainId: mainnet.id,
    reference: markets[mainnet.id].eth_wstEth,
    liquidity: parseUnits('100', 18),
    deposit: parseUnits('5', 18),
    collateral: parseUnits('5', 18),
    debt: parseUnits('3', 18),
    fees: [2500],
    exitFees: [],
  },
  {
    prefix: 'zx-b-weth-usdc',
    chainId: base.id,
    reference: markets[base.id].usdc_eth,
    liquidity: parseUnits('100000', 6),
    deposit: parseUnits('0.5', 18),
    collateral: parseUnits('1', 18),
    debt: parseUnits('600', 6),
    fees: [2500],
    exitFees: [],
  },
  {
    prefix: 'b-cbbtc-usdc',
    chainId: base.id,
    // Base cbBTC (8 decimals) / USDC market 0x9103c3b4e834476c9a62ea009ba2c884ee42e94e6e314a26f04d312434191836.
    reference: new MarketParams({
      loanToken: zeroExRegistryRecording[base.id].usdc,
      collateralToken: getAddress('0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf'),
      oracle: '0x663BECd10daE6C4A3Dcd89F1d76c1174199639B9',
      irm: '0x46415998764C29aB2a25CbeA6254146D50D22687',
      lltv: parseUnits('86', 16),
    }),
    liquidity: parseUnits('100000', 6),
    deposit: parseUnits('0.05', 8),
    collateral: parseUnits('0.05', 8),
    debt: parseUnits('1000', 6),
    fees: [],
    exitFees: [],
  },
];

/** The chain's leverage fork. */
const forkAt = (chainId: LeverageForkChainId) =>
  createViemTest(leverageFork[chainId].chain, leverageFork[chainId].options);

const balanceOf = (
  client: AnvilTestClient,
  { token, account }: { readonly token: Address; readonly account: Address },
) =>
  client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [account],
  });

/** Runtime code of an oracle whose `price()` always returns `price`. */
const constantPriceOracleCode = (price: bigint): Hex =>
  `0x7f${price.toString(16).padStart(64, '0')}60005260206000f3`;

/**
 * Creates a fork-only market with the reference market's tokens, LLTV and oracle price and no interest, supplies its
 * liquidity and funds the user's gas, so a Close's interest buffer is one unit and a recorded exact output can match
 * a chosen debt.
 */
const createMarket = async (client: AnvilTestClient, { reference, liquidity }: Pair) => {
  const { blue } = getChainAddresses(client.chain.id);
  const price = await client.readContract({
    address: reference.oracle,
    abi: parseAbi(['function price() view returns (uint256)']),
    functionName: 'price',
  });
  const params = new MarketParams({
    loanToken: reference.loanToken,
    collateralToken: reference.collateralToken,
    oracle: '0x000000000000000000000000000000000000F00D',
    irm: zeroAddress,
    lltv: reference.lltv,
  });
  await client.setCode({ address: params.oracle, bytecode: constantPriceOracleCode(price) });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'createMarket',
    args: [params],
  });
  await client.deal({ erc20: params.loanToken, amount: liquidity });
  await client.approve({ address: params.loanToken, args: [blue, liquidity] });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'supply',
    args: [params, liquidity, 0n, client.account.address, '0x'],
  });
  await client.impersonateAccount({ address: user });
  await client.setBalance({ address: user, value: parseUnits('1', 18) });
  return { params, price };
};

/** Supplies `collateral` and borrows `debt` for the user on `params`. */
const openPosition = async (
  client: AnvilTestClient,
  {
    params,
    collateral,
    debt,
  }: { readonly params: MarketParams; readonly collateral: bigint; readonly debt: bigint },
) => {
  const { blue } = getChainAddresses(client.chain.id);
  await client.deal({ erc20: params.collateralToken, account: user, amount: collateral });
  await sendInNextBlockAs(client, {
    from: user,
    txs: [
      {
        to: params.collateralToken,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [blue, collateral],
        }),
      },
      {
        to: blue,
        data: encodeFunctionData({
          abi: blueAbi,
          functionName: 'supplyCollateral',
          args: [params, collateral, user, '0x'],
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
};

/**
 * The user's position (debt rounded up, as Blue reads it), the user's and the fee recipient's balances of both
 * market tokens, and the bundle's.
 */
const readState = async (
  client: AnvilTestClient,
  { params, bundle }: { readonly params: MarketParams; readonly bundle: Address },
) => {
  const { blue } = getChainAddresses(client.chain.id);
  const [, borrowShares, collateral] = await client.readContract({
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
  const balances = async (account: Address) => ({
    loan: await balanceOf(client, { token: params.loanToken, account }),
    collateral: await balanceOf(client, { token: params.collateralToken, account }),
  });
  return {
    collateral,
    debt: SharesMath.toAssets(borrowShares, totalBorrowAssets, totalBorrowShares, 'Up'),
    wallet: await balances(user),
    recipient: await balances(feeRecipient),
    bundle: await balances(bundle),
  };
};

/** The integrator fee a recording was requested with, as the action declares it. */
const declaredFee = (ppm: bigint | undefined) =>
  ppm === undefined ? {} : { swapFeePct: ppm * 10n ** 12n, swapFeeRecipient: feeRecipient };

/** Fetches the recording `name` as the SDK would, declaring the integrator fee it was recorded with. */
const recordedQuote = (
  client: AnvilTestClient,
  {
    name,
    kind,
    deadline,
    marketParams,
  }: {
    readonly name: string;
    readonly kind: ZeroExLeverageSwapKind;
    readonly deadline: bigint;
    readonly marketParams: MarketParams;
  },
) => {
  const recorded = readZeroExRegistryQuote(name, kind);
  return fetchZeroExQuote({
    chainId: client.chain.id,
    kind,
    marketParams,
    userAddress: user,
    amount: recorded.amount,
    slippage,
    deadline,
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(recorded.response),
    ...declaredFee(recorded.ppm),
  });
};

const feeLabel = (ppm: number | undefined) =>
  ppm === undefined ? 'no integrator fee' : `a ${ppm / 10_000}% integrator fee`;

const exitKinds = [
  { kind: 'delever', suffix: 'delever-in', label: 'Delever sized by its sale' },
  { kind: 'deleverExactOutput', suffix: 'exit-out', label: 'Delever sized by its repay' },
  { kind: 'closeKeepCollateral', suffix: 'exit-out', label: 'Close' },
] as const;

describe.sequential('leverage round trips on every recorded pair, through the deployed bundle on Ethereum and Base forks', () => {
  for (const pair of pairs) {
    const { prefix, chainId } = pair;
    const test = forkAt(chainId);

    for (const ppm of [undefined, ...pair.fees]) {
      const name = `${prefix}-lever${ppm === undefined ? '' : `-fee${ppm}`}`;
      test(
        `${name}: a Lever with ${feeLabel(ppm)} stays inside its signed bounds and pays the recipient exactly the declared fee`,
        async ({ client }) => {
          const fork = client as AnvilTestClient;
          const bundle = await deployedZeroExLeverageBundle(fork);
          const { params } = await createMarket(fork, pair);
          await fork.deal({
            erc20: params.collateralToken,
            account: user,
            amount: pair.deposit,
          });
          const market = fork.extend(morphoViemExtension()).morpho.blue(params, chainId);
          const leverageData = await market.getLeverageData({ userAddress: user });
          const { timestamp: now } = await fork.getBlock();
          const quote = await recordedQuote(fork, {
            name,
            kind: 'lever',
            deadline: leverageDeadline(leverageData),
            marketParams: params,
          });
          const lever = market.lever({
            userAddress: user,
            leverageData,
            quote,
            slippage,
            collateralAssets: pair.deposit,
            loanAssets: 0n,
            now,
            ...declaredFee(ppm === undefined ? undefined : BigInt(ppm)),
          });
          const tx = lever.buildTx();
          const before = await readState(fork, { params, bundle });

          await sendInNextBlockAs(fork, {
            from: user,
            txs: [...(await lever.getRequirements()), tx],
          });

          const after = await readState(fork, { params, bundle });
          const { args } = tx.action;
          // Signed bounds: the borrow cap, the collateral floor and the LTV ceiling.
          expect(after.debt).toBeGreaterThan(0n);
          expect(after.debt).toBeLessThanOrEqual(args.maxBorrowAssets);
          expect(after.collateral).toBeGreaterThanOrEqual(pair.deposit + args.minCollateralToBuy);
          expect(args.minCollateralToBuy).toBe(quote.buyAmount);
          // The signed caps are the quote's: the swap may take its worst-case sell amount and nothing funds it but the borrow.
          assert(quote.mode === 'exactOutput');
          expect(args.maxSwapIn).toBe(quote.maxSellAmount);
          expect(args.maxBorrowAssets).toBe(
            quote.maxSellAmount + args.penaltyAssets - args.loanAssets,
          );
          expect([args.loanAssets, args.penaltyAssets]).toEqual([0n, 0n]);
          const price = leverageData.market.price;
          assert(price != null);
          expect(
            MathLib.wDivUp(
              after.debt,
              MathLib.mulDivDown(after.collateral, price, ORACLE_PRICE_SCALE),
            ),
          ).toBeLessThanOrEqual(args.maxLtv);
          // The fee is in the loan token, the token the Lever's swap sells, and is exactly the declared amount.
          expect(args.swapFee === undefined).toBe(ppm === undefined);
          expect(after.recipient.loan - before.recipient.loan).toBe(args.swapFee?.assets ?? 0n);
          expect(after.recipient.collateral).toBe(before.recipient.collateral);
          // The user's deposit left the wallet, no loan token reached it, and the bundle kept nothing.
          expect(before.wallet.collateral - after.wallet.collateral).toBe(pair.deposit);
          expect(after.wallet.loan).toBe(before.wallet.loan);
          expect(after.bundle).toEqual(before.bundle);
        },
        leverageRoundTripTimeout,
      );
    }

    for (const ppm of pair.exitFees) {
      const name = `${prefix}-lever-fee${ppm}`;
      test(
        `${name}: a Lever with ${feeLabel(ppm)} is refused before any transaction`,
        async ({ client }) => {
          const fork = client as AnvilTestClient;
          const { params } = await createMarket(fork, pair);
          const market = fork.extend(morphoViemExtension()).morpho.blue(params, chainId);
          const leverageData = await market.getLeverageData({ userAddress: user });
          const { timestamp: now } = await fork.getBlock();
          const quote = await recordedQuote(fork, {
            name,
            kind: 'lever',
            deadline: leverageDeadline(leverageData),
            marketParams: params,
          });
          // The fee is part of what the Lever's swap sells, so a 10% fee prices the collateral past the 15% oracle guard.
          expect(() =>
            market.lever({
              userAddress: user,
              leverageData,
              quote,
              slippage,
              collateralAssets: pair.deposit,
              loanAssets: 0n,
              now,
              ...declaredFee(BigInt(ppm)),
            }),
          ).toThrow(LeverageOraclePriceDeviationError);
        },
        leverageRoundTripTimeout,
      );
    }

    for (const { kind, suffix, label } of exitKinds) {
      for (const ppm of [undefined, ...pair.fees, ...pair.exitFees]) {
        const name = `${prefix}-${suffix}${ppm === undefined ? '' : `-fee${ppm}`}`;
        test(
          `${name} as ${kind}: a ${label} with ${feeLabel(ppm)} stays inside its signed bounds and pays the recipient exactly the declared fee`,
          async ({ client }) => {
            const fork = client as AnvilTestClient;
            const bundle = await deployedZeroExLeverageBundle(fork);
            const { params, price } = await createMarket(fork, pair);
            const close = kind === 'closeKeepCollateral';
            // The zero-rate market's interest buffer is one unit: the recorded exact output covers this debt.
            const debt = close ? readZeroExRegistryQuote(name, kind).amount - 1n : pair.debt;
            await openPosition(fork, { params, collateral: pair.collateral, debt });
            const market = fork.extend(morphoViemExtension()).morpho.blue(params, chainId);
            const leverageData = await market.getLeverageData({ userAddress: user });
            const { timestamp: now } = await fork.getBlock();
            const quote = await recordedQuote(fork, {
              name,
              kind,
              deadline: leverageDeadline(leverageData),
              marketParams: params,
            });
            const common = {
              userAddress: user,
              leverageData,
              quote,
              slippage,
              now,
              ...declaredFee(ppm === undefined ? undefined : BigInt(ppm)),
            };
            const action = close ? market.close(common) : market.delever(common);
            const tx = action.buildTx();
            const before = await readState(fork, { params, bundle });
            expect(before).toMatchObject({ collateral: pair.collateral, debt });

            await sendInNextBlockAs(fork, {
              from: user,
              txs: [...(await action.getRequirements()), tx],
            });

            const after = await readState(fork, { params, bundle });
            const { args } = tx.action;
            // The fee is in the collateral token, the token an exit's swap sells, and is exactly the declared amount.
            expect(args.swapFee === undefined).toBe(ppm === undefined);
            expect(after.recipient.collateral - before.recipient.collateral).toBe(
              args.swapFee?.assets ?? 0n,
            );
            expect(after.recipient.loan).toBe(before.recipient.loan);
            expect(after.bundle).toEqual(before.bundle);
            // Collateral that left the position and did not come back to the wallet: the sale and the fee.
            const sold =
              before.collateral -
              after.collateral -
              (after.wallet.collateral - before.wallet.collateral);
            const repaid = before.debt - after.debt;
            const quoteSellCap =
              quote.mode === 'exactOutput' ? quote.maxSellAmount : quote.sellAmount;
            if ('minRepayAssets' in args) {
              expect(sold).toBeGreaterThan(0n);
              expect(sold).toBeLessThanOrEqual(args.maxCollateralToSell);
              // The signed sell cap is the quote's sell amount, its worst case when the quote fixes the output.
              expect(args.maxCollateralToSell).toBe(quoteSellCap);
              expect(repaid).toBeGreaterThanOrEqual(args.minRepayAssets);
              expect(args.minRepayAssets).toBe(
                quote.mode === 'exactOutput' ? quote.buyAmount : quote.minBuyAmount,
              );
              // The position stays open, healthier than the signed LTV ceiling.
              expect(after.debt).toBeGreaterThan(0n);
              expect(
                MathLib.wDivUp(
                  after.debt,
                  MathLib.mulDivDown(after.collateral, price, ORACLE_PRICE_SCALE),
                ),
              ).toBeLessThanOrEqual(args.maxLtv);
              expect(after.wallet.collateral).toBe(before.wallet.collateral);
            } else {
              // Full Close: no debt and no collateral left, the unsold collateral and the buffer unit back to the user.
              expect(after).toMatchObject({ collateral: 0n, debt: 0n });
              expect(sold).toBeLessThanOrEqual(args.maxCollateralIn);
              // The signed sell cap is the quote's worst-case sell amount.
              expect(args.maxCollateralIn).toBe(quoteSellCap);
              expect(after.wallet.collateral - before.wallet.collateral).toBeGreaterThanOrEqual(
                pair.collateral - args.maxCollateralIn,
              );
              expect(args.minLoanOut).toBe(quote.buyAmount);
              expect(after.wallet.loan - before.wallet.loan).toBeGreaterThanOrEqual(
                args.minLoanOut - debt,
              );
            }
          },
          leverageRoundTripTimeout,
        );
      }
    }
  }
});

/**
 * S-29 on Ethereum: the user quotes were recorded with every source but Uniswap V3 excluded, and each mover sells
 * into the pools its user quote fills from. The Base cases are in the Lever, Delever
 * and Delever exact-output round trips.
 */
describe.sequential('leverage round trips after the 0x pool moves, on an Ethereum fork', () => {
  const pair = pairs.find(({ prefix }) => prefix === 'm-weth-usdc');
  assert(pair !== undefined);
  const test = forkAt(mainnet.id);

  /** Sends `tx` from the user in its own block without requiring it to succeed, and returns its receipt status. */
  const send = async (fork: AnvilTestClient, tx: { readonly to: Address; readonly data: Hex }) => {
    // Without automine the transaction only enters the pool here, and the swap runs in the mined block below.
    await fork.setAutomine(false);
    // The test client's tracer refuses to send a transaction that reverts: send it through a plain transport.
    const hash = await createWalletClient({
      chain: fork.chain,
      transport: http(fork.transport.url),
    }).sendTransaction({ account: user, chain: fork.chain, ...tx, gas: 8_000_000n });
    // Mining runs the swap, which can read hundreds of cold fork slots: give it longer than the test client's 30 s
    // request timeout, and never retry it, so a slow fork cannot mine the block twice.
    await createTestClient({
      mode: 'anvil',
      chain: fork.chain,
      transport: http(fork.transport.url, { retryCount: 0, timeout: 120_000 }),
    }).mine({ blocks: 1 });
    await fork.setAutomine(true);
    return (await fork.getTransactionReceipt({ hash })).status;
  };

  /** Ethereum USDT, the hop of the delever user quotes: WETH to USDT in the Uniswap V3 0.01% pool, then USDT to USDC. */
  const usdt = getAddress('0xdAC17F958D2ee523a2206206994597C13D831ec7');
  /**
   * Moves the pool the user quote fills from with a direct Uniswap V3 sale, sized past the quote's slippage: the
   * Lever quote fills from the USDC/WETH 0.01% pool, the exit quotes from the WETH/USDT one.
   */
  const movers = {
    lever: (fork: AnvilTestClient) =>
      executeUniswapV3PoolMover(fork, {
        tokenIn: pair.reference.loanToken,
        tokenOut: pair.reference.collateralToken,
        fee: 100,
        amountIn: parseUnits('300000', 6),
      }),
    exit: (fork: AnvilTestClient) =>
      executeUniswapV3PoolMover(fork, {
        tokenIn: pair.reference.collateralToken,
        tokenOut: usdt,
        fee: 100,
        amountIn: parseUnits('2000', 18),
      }),
  };

  for (const { kind, name, move, moves } of [
    {
      kind: 'lever',
      name: 'm-s29-lever-user',
      move: movers.lever,
      moves: 'a 300,000 USDC sell into its pool raises the price past its maxSellAmount',
    },
    {
      kind: 'delever',
      name: 'm-s29-delever-user',
      move: movers.exit,
      moves: 'a 2,000 WETH sell into its pool lowers the price past its minBuyAmount',
    },
    {
      kind: 'deleverExactOutput',
      name: 'm-s29-delever-exact-output-user',
      move: movers.exit,
      moves: 'a 2,000 WETH sell into its pool lowers the price past its maxSellAmount',
    },
  ] as const) {
    test(
      `S-29 error: ${name} as ${kind} executes inside its signed bounds on the quoted pool, and reverts with nothing moved once ${moves}`,
      async ({ client }) => {
        const fork = client as AnvilTestClient;
        const bundle = await deployedZeroExLeverageBundle(fork);
        const { params } = await createMarket(fork, pair);
        const deposit = parseUnits('1', 18);
        if (kind === 'lever') {
          await fork.deal({ erc20: params.collateralToken, account: user, amount: deposit });
        } else {
          await openPosition(fork, { params, collateral: deposit, debt: parseUnits('500', 6) });
        }
        const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
        const leverageData = await market.getLeverageData({ userAddress: user });
        const { timestamp: now } = await fork.getBlock();
        const quote = await recordedQuote(fork, {
          name,
          kind,
          deadline: leverageDeadline(leverageData),
          marketParams: params,
        });
        const common = { userAddress: user, leverageData, quote, slippage, now };
        const action =
          kind === 'lever'
            ? market.lever({ ...common, collateralAssets: deposit, loanAssets: 0n })
            : market.delever(common);
        const tx = action.buildTx();
        await sendInNextBlockAs(fork, { from: user, txs: await action.getRequirements() });
        const before = await readState(fork, { params, bundle });

        // Without the move, the same transaction executes.
        const snapshot = await fork.snapshot();
        expect(await send(fork, tx)).toBe('success');
        const executed = await readState(fork, { params, bundle });
        if (kind === 'lever') {
          expect(executed.collateral).toBeGreaterThanOrEqual(deposit + quote.buyAmount);
          expect(executed.debt).toBeGreaterThan(0n);
        } else {
          expect(executed.debt).toBeLessThan(before.debt);
        }
        await fork.revert({ id: snapshot });

        await move(fork);
        // The swap now misses the quote's floor: 0x Settler reverts with TooMuchSlippage on the token the swap buys.
        const reverted: unknown = await fork
          .call({ account: user, to: tx.to, data: tx.data, gas: 8_000_000n })
          .then(
            () => undefined,
            (error: BaseError) => error.walk(),
          );
        assert(
          typeof reverted === 'object' &&
            reverted !== null &&
            'data' in reverted &&
            isHex(reverted.data),
        );
        const { errorName, args } = decodeErrorResult({
          abi: parseAbi(['error TooMuchSlippage(address token, uint256 expected, uint256 actual)']),
          data: reverted.data,
        });
        expect(errorName).toBe('TooMuchSlippage');
        expect(args[0]).toBe(kind === 'lever' ? params.collateralToken : params.loanToken);
        expect(args[2]).toBeLessThan(args[1]);
        expect(await send(fork, tx)).toBe('reverted');
        // The mover is the fee recipient's address: its balances are the mover's, not a fee.
        const { recipient: _, ...moved } = await readState(fork, { params, bundle });
        const { recipient: __, ...unmoved } = before;
        expect(moved).toEqual(unmoved);
      },
      leverageRoundTripTimeout,
    );
  }
});
