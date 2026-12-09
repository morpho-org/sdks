import { MarketParams, SharesMath } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { markets } from '@morpho-org/morpho-test';
import { etchZeroExLeverageBundle } from '@morpho-org/morpho-test/leverage';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { type AnvilTestClient, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  isAddressEqual,
  parseAbi,
  parseUnits,
  zeroAddress,
} from 'viem';
import { base, mainnet } from 'viem/chains';
import { assert, beforeAll, describe, expect, vi } from 'vitest';

import {
  fetchZeroExQuote,
  leverageDeadline,
  morphoViemExtension,
  type ZeroExLeverageSwapKind,
} from '../../../src/index.js';
import { ethereumMarket } from '../../fixtures/ethereumLeverageFork.js';
import { zeroExRecording } from '../../fixtures/zeroExRecordedQuotes.js';
import {
  readZeroExSwapFeeQuote,
  zeroExSwapFeeRecording,
} from '../../fixtures/zeroExSwapFeeQuotes.js';
import {
  baseLeverageForkUrl,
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
 * Real 0x quotes recorded on 2026-12-09 with a key 0x charges its own volume fee (the `zx-*` files of
 * `zeroExSwapFeeQuotes.ts`), built through the SDK and executed on a fork at each quote's block. 0x's fee is one
 * Settler transfer of 1,500 ppm of the Settler's balance to `zeroExFeeRecipient`: in the buy token on every exit and on
 * the wstETH Lever, in the sell token on the USDC-sold Lever.
 */
const { bundle, user, slippage } = zeroExRecording;
const { recipient } = zeroExSwapFeeRecording;
const zeroExFeeRecipient = getAddress('0xaD01C20d5886137e056775af56915de824c8fCe5');
const integratorFee = { swapFeePct: parseUnits('0.0025', 18), swapFeeRecipient: recipient };

const forks = {
  [mainnet.id]: {
    chain: mainnet,
    forkUrl:
      process.env.MAINNET_RPC_URL ??
      getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET) ??
      'https://gateway.tenderly.co/public/mainnet',
    // Deployed WETH-collateral/USDC-loan market whose oracle prices the fork-only exit market.
    reference: ethereumMarket,
  },
  [base.id]: {
    chain: base,
    forkUrl: baseLeverageForkUrl,
    reference: markets[base.id].usdc_eth,
  },
} as const;
type ForkChainId = keyof typeof forks;

/** A fork of `chainId` at the block the recording `name` was quoted at. */
const forkAt = (chainId: ForkChainId, name: string) =>
  createViemTest(forks[chainId].chain, {
    forkUrl: forks[chainId].forkUrl,
    chainId,
    forkBlockNumber: BigInt(readZeroExSwapFeeQuote(name, 'lever').response.blockNumber),
  });

beforeAll(() => {
  registerRecordedZeroExLeverageBundle(mainnet.id);
  registerRecordedZeroExLeverageBundle(base.id);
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
  return {
    collateral,
    debt: SharesMath.toAssets(borrowShares, totalBorrowAssets, totalBorrowShares, 'Up'),
  };
};

const setUpUser = async (client: AnvilTestClient) => {
  await etchZeroExLeverageBundle(client, bundle);
  await client.impersonateAccount({ address: user });
  await client.setBalance({ address: user, value: parseUnits('1', 18) });
};

/** Runtime code of an oracle whose `price()` always returns `price`. */
const constantPriceOracleCode = (price: bigint): Hex =>
  `0x7f${price.toString(16).padStart(64, '0')}60005260206000f3`;

/**
 * Opens the user's position on a fork-only market with the reference market's tokens and oracle price and no
 * interest, so a Close's interest buffer is one unit and a recorded exact output can match a chosen debt.
 */
const openPosition = async (
  client: AnvilTestClient,
  { collateral, debt }: { readonly collateral: bigint; readonly debt: bigint },
) => {
  const { reference } = forks[client.chain.id as ForkChainId];
  const { blue } = getChainAddresses(client.chain.id);
  const params = new MarketParams({
    loanToken: reference.loanToken,
    collateralToken: reference.collateralToken,
    oracle: '0x000000000000000000000000000000000000F00D',
    irm: zeroAddress,
    lltv: reference.lltv,
  });
  await client.setCode({
    address: params.oracle,
    bytecode: constantPriceOracleCode(
      await client.readContract({
        address: reference.oracle,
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
  return params;
};

/** The fee the recording was requested with, as the action declares it. */
const declaredFee = (name: string) => (name.endsWith('-fee2500') ? integratorFee : {});

/** Fetches the recording `name` as the SDK would, and reads the 0x fee it reports. */
const recordedQuote = async (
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
  const recorded = readZeroExSwapFeeQuote(name, kind);
  const quote = await fetchZeroExQuote({
    chainId: client.chain.id,
    kind,
    marketParams,
    userAddress: user,
    amount: recorded.amount,
    slippage,
    deadline,
    apiKey: 'recorded',
    fetch: recordedZeroExFetch(recorded.response),
    ...declaredFee(name),
  });
  const zeroExFee = quote.fees?.zeroExFee;
  assert(zeroExFee != null);
  return { quote, zeroExFee };
};

/**
 * What 0x's recipient received of the reported fee token, checked against the reported estimate: Settler pays
 * 1,500 ppm of its balance when the transfer runs, which on an exact-output swap is the whole output before the
 * excess is swapped back, so up to 1% above the estimate here; a sell-token fee after an integrator fee is paid on
 * the input left, so below it.
 */
const expectZeroExFeePaid = (
  { paid, reported }: { readonly paid: bigint; readonly reported: bigint },
  message: string,
) => {
  expect(paid, message).toBeGreaterThan(0n);
  expect(paid * 100n, message).toBeGreaterThanOrEqual(reported * 99n);
  expect(paid * 100n, message).toBeLessThanOrEqual(reported * 101n);
};

interface ExitScenario {
  readonly chainId: ForkChainId;
  readonly name: string;
  readonly kind: Exclude<ZeroExLeverageSwapKind, 'lever'>;
  readonly collateral: bigint;
  readonly debt: bigint;
}

const exits: readonly ExitScenario[] = [
  {
    chainId: mainnet.id,
    name: 'zx-m-weth-usdc-delever-in',
    kind: 'delever',
    collateral: parseUnits('3', 18),
    debt: parseUnits('2000', 6),
  },
  {
    chainId: mainnet.id,
    name: 'zx-m-weth-usdc-exit-out',
    kind: 'deleverExactOutput',
    collateral: parseUnits('3', 18),
    debt: parseUnits('2000', 6),
  },
  {
    chainId: mainnet.id,
    name: 'zx-m-weth-usdc-exit-out',
    kind: 'closeKeepCollateral',
    collateral: parseUnits('3', 18),
    // The zero-rate market's interest buffer is one unit: the recorded exact output of 1,000 USDC covers this debt.
    debt: parseUnits('1000', 6) - 1n,
  },
  {
    chainId: mainnet.id,
    name: 'zx-m-weth-usdc-exit-out-fee2500',
    kind: 'closeKeepCollateral',
    collateral: parseUnits('3', 18),
    debt: parseUnits('1000', 6) - 1n,
  },
  {
    chainId: base.id,
    name: 'zx-b-weth-usdc-delever-in',
    kind: 'delever',
    collateral: parseUnits('1', 18),
    debt: parseUnits('600', 6),
  },
  {
    chainId: base.id,
    name: 'zx-b-weth-usdc-exit-out',
    kind: 'deleverExactOutput',
    collateral: parseUnits('1', 18),
    debt: parseUnits('600', 6),
  },
  {
    chainId: base.id,
    name: 'zx-b-weth-usdc-exit-out',
    kind: 'closeKeepCollateral',
    collateral: parseUnits('1', 18),
    debt: parseUnits('300', 6) - 1n,
  },
];

describe.sequential('0x own fee on leverage round trips through 0x on Ethereum and Base forks', () => {
  for (const { chainId, name, kind, collateral, debt } of exits) {
    forkAt(chainId, name)(
      `[INV-14] ${name} as ${kind}: 0x is paid its buy-token fee and the user still gets the signed minimum`,
      async ({ client }) => {
        const fork = client as AnvilTestClient;
        const params = await openPosition(fork, { collateral, debt });
        const market = fork.extend(morphoViemExtension()).morpho.blue(params, chainId);
        const leverageData = await market.getLeverageData({ userAddress: user });
        const { timestamp: now } = await fork.getBlock();
        const { quote, zeroExFee } = await recordedQuote(fork, {
          name,
          kind,
          deadline: leverageDeadline(leverageData),
          marketParams: params,
        });
        expect(isAddressEqual(zeroExFee.token, params.loanToken)).toBe(true);
        const common = {
          userAddress: user,
          leverageData,
          quote,
          slippage,
          now,
          ...declaredFee(name),
        };
        const action =
          kind === 'closeKeepCollateral' ? market.close(common) : market.delever(common);
        const tx = action.buildTx();
        const read = async () => ({
          ...(await readPosition(fork, params)),
          zeroEx: await balanceOf(fork, { token: params.loanToken, account: zeroExFeeRecipient }),
          integrator: await balanceOf(fork, { token: params.collateralToken, account: recipient }),
          loan: await balanceOf(fork, { token: params.loanToken, account: user }),
          wallet: await balanceOf(fork, { token: params.collateralToken, account: user }),
        });
        const before = await read();

        await sendInNextBlockAs(fork, {
          from: user,
          txs: [...(await action.getRequirements()), tx],
        });

        const after = await read();
        expectZeroExFeePaid(
          { paid: after.zeroEx - before.zeroEx, reported: zeroExFee.amount },
          `${name} as ${kind}`,
        );
        const { args } = tx.action;
        expect(after.integrator - before.integrator).toBe(args.swapFee?.assets ?? 0n);
        const sold = before.collateral - after.collateral - (after.wallet - before.wallet);
        const repaid = before.debt - after.debt;
        if ('minRepayAssets' in args) {
          // Delever: the repayment is at least the signed floor, which 0x quoted net of its fee.
          expect(repaid).toBeGreaterThanOrEqual(args.minRepayAssets);
          expect(sold).toBeLessThanOrEqual(args.maxCollateralToSell);
          expect(args.minRepayAssets).toBe(
            quote.mode === 'exactOutput' ? quote.buyAmount : quote.minBuyAmount,
          );
        } else {
          // Close: the debt is gone, the user keeps the one-unit interest buffer and the unsold collateral.
          expect(after).toMatchObject({ collateral: 0n, debt: 0n });
          expect(sold).toBeLessThanOrEqual(args.maxCollateralIn);
          expect(after.loan - before.loan).toBeGreaterThanOrEqual(args.minLoanOut - debt);
          expect(args.minLoanOut).toBe(quote.buyAmount);
        }
      },
      leverageRoundTripTimeout,
    );
  }

  const levers = [
    // USDC sold for WETH: 0x's fee is in the sell token, here after a 25 bps integrator fee.
    { name: 'zx-m-weth-usdc-lever', params: ethereumMarket },
    { name: 'zx-m-weth-usdc-lever-fee2500', params: ethereumMarket },
    // WETH sold for wstETH: 0x's fee is in the buy token, the collateral.
    { name: 'zx-m-wsteth-weth-lever', params: markets[mainnet.id].eth_wstEth },
  ];
  for (const { name, params } of levers) {
    forkAt(mainnet.id, name)(
      `[INV-14] ${name}: 0x is paid its fee and the Lever stays inside its signed bounds`,
      async ({ client }) => {
        const fork = client as AnvilTestClient;
        const deposit = parseUnits('5', 18);
        await setUpUser(fork);
        await fork.deal({ erc20: params.collateralToken, account: user, amount: deposit });
        const market = fork.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
        const leverageData = await market.getLeverageData({ userAddress: user });
        const { timestamp: now } = await fork.getBlock();
        const { quote, zeroExFee } = await recordedQuote(fork, {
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
          collateralAssets: deposit,
          loanAssets: 0n,
          now,
          ...declaredFee(name),
        });
        const tx = lever.buildTx();
        const paidBefore = await balanceOf(fork, {
          token: zeroExFee.token,
          account: zeroExFeeRecipient,
        });

        await sendInNextBlockAs(fork, {
          from: user,
          txs: [...(await lever.getRequirements()), tx],
        });

        const paid =
          (await balanceOf(fork, { token: zeroExFee.token, account: zeroExFeeRecipient })) -
          paidBefore;
        expectZeroExFeePaid({ paid, reported: zeroExFee.amount }, name);
        const { maxBorrowAssets, minCollateralToBuy } = tx.action.args;
        const position = await readPosition(fork, params);
        expect(position.debt).toBeLessThanOrEqual(maxBorrowAssets);
        expect(position.collateral).toBeGreaterThanOrEqual(deposit + minCollateralToBuy);
        // The collateral floor is the quote's own buy amount: a buy-token fee is not subtracted from it again.
        expect(minCollateralToBuy).toBe(quote.buyAmount);
      },
      leverageRoundTripTimeout,
    );
  }
});
