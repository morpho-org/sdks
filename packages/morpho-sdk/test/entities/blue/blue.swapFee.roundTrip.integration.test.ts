import type { AnvilTestClient } from '@morpho-org/test';

import { MarketParams, SharesMath } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddresses, ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from '@morpho-org/morpho-ts';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  encodeFunctionData,
  erc20Abi,
  type Hex,
  isAddressEqual,
  parseAbi,
  parseUnits,
  zeroAddress,
} from 'viem';
import { mainnet } from 'viem/chains';
import { assert, beforeAll, describe, expect, vi } from 'vitest';

import {
  fetchZeroExQuote,
  getZeroExSwapFeeAssets,
  LeverageOraclePriceDeviationError,
  leverageDeadline,
  morphoViemExtension,
  type ZeroExLeverageSwapKind,
  ZeroExQuoteSwapFeeMismatchError,
} from '../../../src/index.js';
import { ethereumMarket } from '../../fixtures/ethereumLeverageFork.js';
import {
  readZeroExRegistryQuote,
  zeroExRegistryRecording,
} from '../../fixtures/zeroExRegistryQuotes.js';
import { zeroExSwapFeeRecording } from '../../fixtures/zeroExSwapFeeQuotes.js';
import {
  deployedZeroExLeverageBundle,
  leverageFork,
  leverageRoundTripTimeout,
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
 * Real 0x quotes recorded at the Ethereum leverage fork block with a 1% or 10% integrator fee in the sell token, and
 * their no-fee controls from the same block (see `zeroExRegistryQuotes.ts`), executed by the registry's deployed
 * bundle. Each test replays a fee quote and its control from the same fork state. The two quotes can take different
 * routes, so what the fee costs the user is measured inside each run, from that run's own transfers (see
 * `readSwapFlows`); the comparison between the two runs is only a lower-bound sanity check.
 */
const { user, slippage, feeRecipient: recipient } = zeroExRegistryRecording;
const onePercent = parseUnits('0.01', 18);
const { blue } = getChainAddresses(mainnet.id);

const test = createViemTest(mainnet, leverageFork[mainnet.id].options);

beforeAll(() => {
  registerRecordedZeroExLeverageBundle(mainnet.id);
});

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

/** The user's collateral and debt (rounded up, as Blue reads it) on `params`. */
const readPosition = async (client: AnvilTestClient, params: MarketParams) => {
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
  return {
    collateral,
    debt: SharesMath.toAssets(borrowShares, totalBorrowAssets, totalBorrowShares, 'Up'),
  };
};

/**
 * Flows of `token`, the token the swap sells, in the latest block. `spent` is what the swap kept of it: what left the
 * bundle between its approval of AllowanceHolder and the reset of that approval, less what came back in that window
 * and less the fee when the swap pays it there. A transfer outside the window, such as a refund sent to the wrong
 * account, is never swap spend. `fromBlue` is what the bundle took from Blue, net of what it returned. Measured in
 * one run, `spent` separates the swap's cost from the fee without comparing two quotes, whose routes differ.
 */
const readSwapFlows = async (client: AnvilTestClient, token: Address) => {
  const { bundle } = zeroExRegistryRecording[mainnet.id];
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const logs = await client.getContractEvents({
    address: token,
    abi: erc20Abi,
    fromBlock: blockNumber,
    toBlock: blockNumber,
    strict: true,
  });
  const approvalAmount = (log: (typeof logs)[number]) =>
    log.eventName === 'Approval' &&
    isAddressEqual(log.args.owner, bundle) &&
    isAddressEqual(log.args.spender, ZERO_EX_ALLOWANCE_HOLDER_ADDRESS)
      ? log.args.value
      : undefined;
  const start = logs.findIndex((log) => (approvalAmount(log) ?? 0n) > 0n);
  const end = logs.findLastIndex((log) => approvalAmount(log) === 0n);
  assert(start >= 0 && end > start);
  let spent = 0n;
  let fromBlue = 0n;
  for (const [index, log] of logs.entries()) {
    if (log.eventName !== 'Transfer') {
      continue;
    }
    const { from, to, value } = log.args;
    if (index > start && index < end) {
      if (isAddressEqual(from, bundle)) spent += value;
      if (isAddressEqual(to, bundle)) spent -= value;
      if (isAddressEqual(to, recipient) && !isAddressEqual(from, bundle)) spent -= value;
    }
    if (isAddressEqual(from, blue) && isAddressEqual(to, bundle)) fromBlue += value;
    if (isAddressEqual(from, bundle) && isAddressEqual(to, blue)) fromBlue -= value;
  }
  return { spent, fromBlue };
};

const setUpUser = async (client: AnvilTestClient) => {
  await deployedZeroExLeverageBundle(client);
  await client.impersonateAccount({ address: user });
  await client.setBalance({ address: user, value: parseUnits('1', 18) });
  // The recording's fee recipient holds WETH on mainnet: start it from zero so its balance is the fee it received.
  await client.deal({
    erc20: ethereumMarket.collateralToken,
    account: recipient,
    amount: 0n,
  });
  await client.deal({
    erc20: ethereumMarket.loanToken,
    account: recipient,
    amount: 0n,
  });
};

/** Fetches the recorded quote `name` as the SDK would, with the fee it was recorded with declared as `fee`. */
const recordedQuote = (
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
  fee: { readonly swapFeePct?: bigint; readonly swapFeeRecipient?: Address },
) => {
  const recorded = readZeroExRegistryQuote(name, kind);
  return fetchZeroExQuote({
    chainId: mainnet.id,
    kind,
    marketParams,
    userAddress: user,
    amount: recorded.amount,
    slippage,
    deadline,
    apiKey: 'recorded',
    unsafeSkipSignatureVerification: true, // the fixture response is unsigned
    fetch: recordedZeroExFetch(recorded.response),
    ...fee,
  });
};

/** Runtime code of an oracle whose `price()` always returns `price`. */
const constantPriceOracleCode = (price: bigint): Hex =>
  `0x7f${price.toString(16).padStart(64, '0')}60005260206000f3`;

/**
 * Opens the user's position on a fork-only WETH-collateral/USDC-loan market at the deployed market's oracle price,
 * with no interest, so a Close's interest buffer is one unit and a recorded exact output can match a chosen debt.
 */
const openPosition = async (
  client: AnvilTestClient,
  { collateral, debt }: { readonly collateral: bigint; readonly debt: bigint },
) => {
  const params = new MarketParams({
    loanToken: ethereumMarket.loanToken,
    collateralToken: ethereumMarket.collateralToken,
    oracle: '0x000000000000000000000000000000000000F00D',
    irm: zeroAddress,
    lltv: ethereumMarket.lltv,
  });
  await client.setCode({
    address: params.oracle,
    bytecode: constantPriceOracleCode(
      await client.readContract({
        address: ethereumMarket.oracle,
        abi: parseAbi(['function price() view returns (uint256)']),
        functionName: 'price',
      }),
    ),
  });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'createMarket',
    args: [params],
  });
  const liquidity = parseUnits('10000', 6);
  await client.deal({ erc20: params.loanToken, amount: liquidity });
  await client.approve({ address: params.loanToken, args: [blue, liquidity] });
  await client.writeContract({
    address: blue,
    abi: blueAbi,
    functionName: 'supply',
    args: [params, liquidity, 0n, client.account.address, '0x'],
  });
  await setUpUser(client);
  await client.deal({
    erc20: params.collateralToken,
    account: user,
    amount: collateral,
  });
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
  return params;
};

const onePercentFee = { swapFeePct: onePercent, swapFeeRecipient: recipient };

describe.sequential('integrator swap fee on leverage round trips through 0x on an Ethereum fork', () => {
  test(
    "Lever: the recipient receives exactly floor(maxSwapIn * 1%) of the loan token, and the fee is the user's only extra debt",
    async ({ client }) => {
      const fork = client as AnvilTestClient;
      const params = ethereumMarket;
      const deposit = parseUnits('5', 18);
      await setUpUser(fork);
      await fork.deal({
        erc20: params.collateralToken,
        account: user,
        amount: deposit,
      });
      const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const { timestamp: now } = await fork.getBlock();

      const run = async (name: string, declared: typeof onePercentFee | Record<string, never>) => {
        const lever = market.lever({
          userAddress: user,
          leverageData,
          quote: await recordedQuote(
            {
              name,
              kind: 'lever',
              deadline: leverageDeadline(leverageData),
              marketParams: params,
            },
            declared,
          ),
          slippage,
          collateralAssets: deposit,
          loanAssets: 0n,
          now,
          ...declared,
        });
        const tx = lever.buildTx();
        const paidBefore = await balanceOf(fork, {
          token: params.loanToken,
          account: recipient,
        });
        const userLoanBefore = await balanceOf(fork, {
          token: params.loanToken,
          account: user,
        });
        await sendInNextBlockAs(fork, {
          from: user,
          txs: [...(await lever.getRequirements()), tx],
        });
        const paid =
          (await balanceOf(fork, {
            token: params.loanToken,
            account: recipient,
          })) - paidBefore;
        // The user neither pays nor receives loan tokens from the wallet: the fee comes out of the borrow.
        expect(await balanceOf(fork, { token: params.loanToken, account: user })).toBe(
          userLoanBefore,
        );
        expect(
          await balanceOf(fork, {
            token: params.collateralToken,
            account: recipient,
          }),
        ).toBe(0n);
        return {
          args: tx.action.args,
          paid,
          ...(await readSwapFlows(fork, params.loanToken)),
          ...(await readPosition(fork, params)),
        };
      };

      const snapshot = await fork.snapshot();
      const control = await run('m-weth-usdc-lever-nofee', {});
      await fork.revert({ id: snapshot });
      const charged = await run('m-weth-usdc-lever-fee100-loan', onePercentFee);

      expect(control.paid).toBe(0n);
      expect(control.args).not.toHaveProperty('swapFee');
      // The declared fee: 1% of the swap input the bundle approves, rounded down, to the wei.
      const { swapFee, maxSwapIn, maxBorrowAssets, minCollateralToBuy } = charged.args;
      assert(swapFee != null);
      expect(swapFee).toEqual({
        recipient,
        token: params.loanToken,
        assets: getZeroExSwapFeeAssets(maxSwapIn, onePercent),
        pct: onePercent,
      });
      expect(swapFee.assets).toBe(15_031_595n);
      expect(charged.paid).toBe(swapFee.assets);
      // The signed bounds hold with the fee inside them.
      expect(charged.debt).toBeLessThanOrEqual(maxBorrowAssets);
      expect(maxBorrowAssets).toBe(maxSwapIn);
      expect(charged.collateral).toBeGreaterThanOrEqual(deposit + minCollateralToBuy);
      // Same collateral bought as without a fee. In each run what the bundle borrows is what the swap kept plus the
      // fee, to the unit, and the debt is that borrow, which Blue rounds up by at most one unit: the fee is the user's
      // only cost beyond the swap. The two quotes route their exact output differently, so the extra debt between the
      // runs has no upper bound to assert; it is only checked not to fall more than 0.1% short of the fee.
      expect(charged.collateral).toBe(control.collateral);
      expect(control.fromBlue - control.spent).toBe(0n);
      expect(charged.fromBlue - charged.spent).toBe(swapFee.assets);
      for (const { debt, fromBlue } of [control, charged]) {
        expect(debt - fromBlue).toBeGreaterThanOrEqual(0n);
        expect(debt - fromBlue).toBeLessThanOrEqual(1n);
      }
      const extraDebt = charged.debt - control.debt;
      expect(extraDebt).toBeGreaterThanOrEqual(swapFee.assets - swapFee.assets / 1000n);
    },
    leverageRoundTripTimeout,
  );

  test(
    'Lever: a fee quote built without declaring its fee, or declaring another, is refused before any transaction',
    async ({ client }) => {
      const fork = client as AnvilTestClient;
      const params = ethereumMarket;
      const deposit = parseUnits('5', 18);
      await setUpUser(fork);
      const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const { timestamp: now } = await fork.getBlock();
      const quote = await recordedQuote(
        {
          name: 'm-weth-usdc-lever-fee100-loan',
          kind: 'lever',
          deadline: leverageDeadline(leverageData),
          marketParams: params,
        },
        onePercentFee,
      );
      const leverWith = (declared: Partial<typeof onePercentFee>) =>
        market.lever({
          userAddress: user,
          leverageData,
          quote,
          slippage,
          collateralAssets: deposit,
          loanAssets: 0n,
          now,
          ...declared,
        });

      expect(() => leverWith({})).toThrow(ZeroExQuoteSwapFeeMismatchError);
      expect(() => leverWith({ ...onePercentFee, swapFeePct: onePercent / 2n })).toThrow(
        ZeroExQuoteSwapFeeMismatchError,
      );
      expect(() =>
        leverWith({
          ...onePercentFee,
          swapFeeRecipient: zeroExSwapFeeRecording.secondRecipient,
        }),
      ).toThrow(ZeroExQuoteSwapFeeMismatchError);
    },
    leverageRoundTripTimeout,
  );

  test(
    "Lever: a 10% fee puts the worst price more than 15% above the oracle, so the Lever's price guard refuses it",
    async ({ client }) => {
      const fork = client as AnvilTestClient;
      const params = ethereumMarket;
      await setUpUser(fork);
      const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const { timestamp: now } = await fork.getBlock();
      const tenPercent = { ...onePercentFee, swapFeePct: 10n * onePercent };

      const quote = await recordedQuote(
        {
          name: 'm-weth-usdc-lever-fee1000-loan',
          kind: 'lever',
          deadline: leverageDeadline(leverageData),
          marketParams: params,
        },
        tenPercent,
      );

      expect(() =>
        market.lever({
          userAddress: user,
          leverageData,
          quote,
          slippage,
          collateralAssets: parseUnits('5', 18),
          loanAssets: 0n,
          now,
          ...tenPercent,
        }),
      ).toThrow(LeverageOraclePriceDeviationError);
    },
    leverageRoundTripTimeout,
  );

  test(
    'Delever sized by its sale: the recipient receives exactly 1% of the collateral sold, and the user repays at least 99% of the no-fee repay',
    async ({ client }) => {
      const fork = client as AnvilTestClient;
      const collateral = parseUnits('3', 18);
      const params = await openPosition(fork, {
        collateral,
        debt: parseUnits('2000', 6),
      });
      const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const { timestamp: now } = await fork.getBlock();
      const before = await readPosition(fork, params);

      const run = async (name: string, declared: typeof onePercentFee | Record<string, never>) => {
        const delever = market.delever({
          userAddress: user,
          leverageData,
          quote: await recordedQuote(
            {
              name,
              kind: 'delever',
              deadline: leverageDeadline(leverageData),
              marketParams: params,
            },
            declared,
          ),
          slippage,
          now,
          ...declared,
        });
        const tx = delever.buildTx();
        await sendInNextBlockAs(fork, {
          from: user,
          txs: [...(await delever.getRequirements()), tx],
        });
        const after = await readPosition(fork, params);
        return {
          args: tx.action.args,
          paid: await balanceOf(fork, {
            token: params.collateralToken,
            account: recipient,
          }),
          sold: before.collateral - after.collateral,
          repaid: before.debt - after.debt,
        };
      };

      const snapshot = await fork.snapshot();
      const control = await run('m-weth-usdc-delever-nofee', {});
      await fork.revert({ id: snapshot });
      const charged = await run('m-weth-usdc-delever-fee100-coll', onePercentFee);

      expect(control.paid).toBe(0n);
      const { swapFee, maxCollateralToSell, minRepayAssets } = charged.args;
      assert(swapFee != null);
      expect(swapFee.token).toBe(params.collateralToken);
      expect(swapFee.assets).toBe(parseUnits('0.01', 18));
      expect(swapFee.assets).toBe(getZeroExSwapFeeAssets(maxCollateralToSell, onePercent));
      expect(charged.paid).toBe(swapFee.assets);
      expect(await balanceOf(fork, { token: params.loanToken, account: recipient })).toBe(0n);
      // The fee is part of the collateral sold, not on top of it: both runs take exactly the same collateral.
      expect(charged.sold).toBe(maxCollateralToSell);
      expect(charged.sold).toBe(control.sold);
      expect(charged.repaid).toBeGreaterThanOrEqual(minRepayAssets);
      // 99% of the collateral is swapped, so at least 99% of the no-fee repay is repaid, and no more than it.
      expect(charged.repaid * 100n).toBeGreaterThanOrEqual(control.repaid * 99n);
      expect(charged.repaid).toBeLessThan(control.repaid);
    },
    leverageRoundTripTimeout,
  );

  test(
    "Delever sized by its repay: the recipient receives exactly floor(maxCollateralToSell * 1%), and the fee is the user's only extra collateral",
    async ({ client }) => {
      const fork = client as AnvilTestClient;
      const params = await openPosition(fork, {
        collateral: parseUnits('3', 18),
        debt: parseUnits('2000', 6),
      });
      const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const { timestamp: now } = await fork.getBlock();
      const before = await readPosition(fork, params);

      const run = async (name: string, declared: typeof onePercentFee | Record<string, never>) => {
        const delever = market.delever({
          userAddress: user,
          leverageData,
          quote: await recordedQuote(
            {
              name,
              kind: 'deleverExactOutput',
              deadline: leverageDeadline(leverageData),
              marketParams: params,
            },
            declared,
          ),
          slippage,
          now,
          ...declared,
        });
        const tx = delever.buildTx();
        await sendInNextBlockAs(fork, {
          from: user,
          txs: [...(await delever.getRequirements()), tx],
        });
        const after = await readPosition(fork, params);
        return {
          args: tx.action.args,
          paid: await balanceOf(fork, {
            token: params.collateralToken,
            account: recipient,
          }),
          sold: before.collateral - after.collateral,
          repaid: before.debt - after.debt,
          ...(await readSwapFlows(fork, params.collateralToken)),
        };
      };

      const snapshot = await fork.snapshot();
      const control = await run('m-weth-usdc-close-nofee', {});
      await fork.revert({ id: snapshot });
      const charged = await run('m-weth-usdc-close-fee100-coll', onePercentFee);

      expect(control.paid).toBe(0n);
      const { swapFee, maxCollateralToSell, minRepayAssets } = charged.args;
      assert(swapFee != null);
      expect(swapFee.assets).toBe(7_003_289_745_165_654n);
      expect(swapFee.assets).toBe(getZeroExSwapFeeAssets(maxCollateralToSell, onePercent));
      expect(charged.paid).toBe(swapFee.assets);
      expect(charged.sold).toBeLessThanOrEqual(maxCollateralToSell);
      // Both runs repay exactly the 1,000 USDC the quote buys.
      expect(charged.repaid).toBe(minRepayAssets);
      expect(charged.repaid).toBe(control.repaid);
      // In each run the collateral sold is what the swap took plus the fee, to the wei: the fee is the user's only
      // cost beyond the swap. The two quotes route their exact output differently, so their swaps do not take the
      // same amount.
      expect(control.sold - control.spent).toBe(0n);
      expect(charged.sold - charged.spent).toBe(swapFee.assets);
      const extraSold = charged.sold - control.sold;
      expect(extraSold - swapFee.assets).toBe(charged.spent - control.spent);
      expect(extraSold).toBeGreaterThanOrEqual(swapFee.assets - swapFee.assets / 1000n);
    },
    leverageRoundTripTimeout,
  );

  test(
    'Close: the recipient receives exactly floor(maxCollateralIn * 1%), the debt is repaid and the rest of the collateral returns to the user',
    async ({ client }) => {
      const fork = client as AnvilTestClient;
      const collateral = parseUnits('3', 18);
      // The zero-rate market's interest buffer is one unit: the recorded exact output of 1,000 USDC covers this debt.
      const debt = parseUnits('1000', 6) - 1n;
      const params = await openPosition(fork, { collateral, debt });
      const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
      const leverageData = await market.getLeverageData({ userAddress: user });
      const { timestamp: now } = await fork.getBlock();
      const walletBefore = await Promise.all(
        [params.loanToken, params.collateralToken].map((token) =>
          balanceOf(fork, { token, account: user }),
        ),
      );

      const run = async (name: string, declared: typeof onePercentFee | Record<string, never>) => {
        const close = market.close({
          userAddress: user,
          leverageData,
          quote: await recordedQuote(
            {
              name,
              kind: 'closeKeepCollateral',
              deadline: leverageDeadline(leverageData),
              marketParams: params,
            },
            declared,
          ),
          slippage,
          now,
          ...declared,
        });
        const tx = close.buildTx();
        await sendInNextBlockAs(fork, {
          from: user,
          txs: [...(await close.getRequirements()), tx],
        });
        expect(await readPosition(fork, params)).toEqual({
          collateral: 0n,
          debt: 0n,
        });
        const [loan, returned] = await Promise.all(
          [params.loanToken, params.collateralToken].map((token) =>
            balanceOf(fork, { token, account: user }),
          ),
        );
        assert(loan !== undefined && returned !== undefined);
        return {
          args: tx.action.args,
          paid: await balanceOf(fork, {
            token: params.collateralToken,
            account: recipient,
          }),
          loanGained: loan - (walletBefore[0] as bigint),
          collateralReturned: returned - (walletBefore[1] as bigint),
          ...(await readSwapFlows(fork, params.collateralToken)),
        };
      };

      const snapshot = await fork.snapshot();
      const control = await run('m-weth-usdc-close-nofee', {});
      await fork.revert({ id: snapshot });
      const charged = await run('m-weth-usdc-close-fee100-coll', onePercentFee);

      expect(control.paid).toBe(0n);
      const { swapFee, maxCollateralIn } = charged.args;
      assert(swapFee != null);
      expect(swapFee.assets).toBe(7_003_289_745_165_654n);
      expect(swapFee.assets).toBe(getZeroExSwapFeeAssets(maxCollateralIn, onePercent));
      expect(charged.paid).toBe(swapFee.assets);
      // The user keeps the one unit of interest buffer in both runs, and gets back at least the collateral the swap
      // could not take.
      expect(charged.loanGained).toBe(1n);
      expect(control.loanGained).toBe(1n);
      expect(charged.collateralReturned).toBeGreaterThanOrEqual(collateral - maxCollateralIn);
      // In each run the collateral the user does not get back is what the swap took plus the fee, to the wei: the
      // fee is the user's only cost beyond the swap. The two quotes route their exact output differently, so their
      // swaps do not take the same amount.
      expect(collateral - control.collateralReturned - control.spent).toBe(0n);
      expect(collateral - charged.collateralReturned - charged.spent).toBe(swapFee.assets);
      const extraSold = control.collateralReturned - charged.collateralReturned;
      expect(extraSold - swapFee.assets).toBe(charged.spent - control.spent);
      expect(extraSold).toBeGreaterThanOrEqual(swapFee.assets - swapFee.assets / 1000n);
    },
    leverageRoundTripTimeout,
  );
});
