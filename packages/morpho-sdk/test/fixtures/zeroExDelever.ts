import { AccrualPosition, MarketParams, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from '@morpho-org/morpho-ts';
import { zeroAddress } from 'viem';

import type { ZeroExExactInputQuote, ZeroExExactOutputQuote } from '../../src/types/zeroEx.js';

import { encodeZeroExSwapData, zeroExFixture } from './zeroExQuote.js';

/** Delever fixture time: the data block timestamp. */
export const DELEVER_TIMESTAMP = 1_800_000_000n;
/** One cbBTC (8 decimals). */
export const BTC = 10n ** 8n;
/** One USDC (6 decimals). */
export const USDC = 10n ** 6n;
/** 1% slippage, WAD-scaled. */
export const DELEVER_SLIPPAGE = 10_000_000_000_000_000n;

/**
 * Morpho Blue oracle price of a USDC-per-cbBTC rate, scaled by `ORACLE_PRICE_SCALE`.
 *
 * @param usdPerBtc - Whole USDC per whole cbBTC.
 */
export const btcPrice = (usdPerBtc: bigint) => (usdPerBtc * USDC * ORACLE_PRICE_SCALE) / BTC;

/** cbBTC/USDC market on the fixture chain, LLTV 86%. */
export const deleverMarketParams = new MarketParams({
  loanToken: zeroExFixture.loanToken,
  collateralToken: zeroExFixture.collateralToken,
  oracle: '0x0000000000000000000000000000000000000001',
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
});

/**
 * Builds the one-block leverage data of a cbBTC/USDC position, with a non-integer borrow share price so
 * share rounding shows.
 */
export const makeDeleverData = (params: {
  readonly collateral: bigint;
  readonly debt: bigint;
  readonly oraclePrice?: bigint;
  readonly marketParams?: MarketParams;
  readonly rateAtTarget?: bigint;
}) => {
  const totalBorrowAssets = params.debt + 1_000_000n * USDC;
  const totalBorrowShares = totalBorrowAssets * 1_000_003n;
  const position = new AccrualPosition(
    {
      user: zeroExFixture.user,
      supplyShares: 0n,
      borrowShares: (params.debt * totalBorrowShares) / totalBorrowAssets + 1n,
      collateral: params.collateral,
    },
    {
      params: params.marketParams ?? deleverMarketParams,
      totalSupplyAssets: totalBorrowAssets * 2n,
      totalSupplyShares: totalBorrowAssets * 2_000_000n,
      totalBorrowAssets,
      totalBorrowShares,
      lastUpdate: DELEVER_TIMESTAMP,
      fee: 0n,
      price: params.oraclePrice ?? btcPrice(100_000n),
      rateAtTarget: params.rateAtTarget,
    },
  );
  return {
    chainId: zeroExFixture.chainId,
    block: { number: 38_123_456n, timestamp: DELEVER_TIMESTAMP },
    bundle: zeroExFixture.bundle,
    market: position.market,
    position,
    borrowRate: 0n,
  };
};

/**
 * Builds an exact-input quote selling `sellAmount` cbBTC for `buyAmount` USDC, quoted for the fixture
 * bundle and user, with AllowanceHolder pulling `swapInput` (the sell amount by default).
 */
export const makeDeleverQuote = (
  params: {
    readonly sellAmount?: bigint;
    readonly buyAmount?: bigint;
    readonly minBuyAmount?: bigint;
    readonly swapInput?: bigint;
    readonly deadline?: bigint;
    readonly swapFee?: NonNullable<ZeroExExactInputQuote['swapFee']>;
  } = {},
): ZeroExExactInputQuote => {
  const sellAmount = params.sellAmount ?? BTC / 100n;
  const buyAmount = params.buyAmount ?? 1_000n * USDC;
  const minBuyAmount = params.minBuyAmount ?? (buyAmount * 99n) / 100n;
  return {
    chainId: zeroExFixture.chainId,
    taker: zeroExFixture.bundle,
    txOrigin: zeroExFixture.user,
    slippage: DELEVER_SLIPPAGE,
    sellToken: zeroExFixture.collateralToken,
    buyToken: zeroExFixture.loanToken,
    blockNumber: 38_123_456n,
    zid: '0x89abcdef0123456789abcdef',
    transaction: {
      to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      data: encodeZeroExSwapData({
        operator: zeroExFixture.settler,
        token: zeroExFixture.collateralToken,
        amount: params.swapInput ?? sellAmount,
        target: zeroExFixture.settler,
        recipient: zeroExFixture.bundle,
        buyToken: zeroExFixture.loanToken,
        minAmountOut: minBuyAmount,
        deadline: params.deadline,
        swapFee: params.swapFee && {
          recipient: params.swapFee.recipient,
          ppm: params.swapFee.pct / 10n ** 12n,
        },
      }),
      value: 0n,
    },
    mode: 'exactInput',
    sellAmount,
    buyAmount,
    minBuyAmount,
    ...(params.swapFee !== undefined && { swapFee: params.swapFee }),
  };
};

/**
 * Builds an exact-output quote buying exactly `buyAmount` USDC for at most `maxSellAmount` cbBTC, quoted for the
 * fixture bundle and user, with AllowanceHolder pulling `swapInput` (the max sell amount by default). The defaults
 * carry the same bounds as `makeDeleverQuote()`: 0.01 cbBTC sold at most, 990 USDC repaid.
 */
export const makeDeleverExactOutputQuote = (
  params: {
    readonly maxSellAmount?: bigint;
    readonly buyAmount?: bigint;
    readonly swapInput?: bigint;
    readonly minAmountOut?: bigint;
    readonly slippage?: bigint;
    readonly sellToken?: `0x${string}`;
    readonly buyToken?: `0x${string}`;
    readonly swapFee?: NonNullable<ZeroExExactOutputQuote['swapFee']>;
  } = {},
): ZeroExExactOutputQuote => {
  const maxSellAmount = params.maxSellAmount ?? BTC / 100n;
  const buyAmount = params.buyAmount ?? 990n * USDC;
  const sellToken = params.sellToken ?? zeroExFixture.collateralToken;
  const buyToken = params.buyToken ?? zeroExFixture.loanToken;
  return {
    chainId: zeroExFixture.chainId,
    taker: zeroExFixture.bundle,
    txOrigin: zeroExFixture.user,
    slippage: params.slippage ?? DELEVER_SLIPPAGE,
    sellToken,
    buyToken,
    blockNumber: 38_123_456n,
    zid: '0x89abcdef0123456789abcdef',
    transaction: {
      to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      data: encodeZeroExSwapData({
        operator: zeroExFixture.settler,
        token: sellToken,
        amount: params.swapInput ?? maxSellAmount,
        target: zeroExFixture.settler,
        recipient: zeroExFixture.bundle,
        buyToken,
        minAmountOut: params.minAmountOut ?? buyAmount,
        swapFee: params.swapFee && {
          recipient: params.swapFee.recipient,
          ppm: params.swapFee.pct / 10n ** 12n,
        },
      }),
      value: 0n,
    },
    mode: 'exactOutput',
    buyAmount,
    maxSellAmount,
    estimatedNetSellAmount: (maxSellAmount * 99n) / 100n,
    ...(params.swapFee !== undefined && { swapFee: params.swapFee }),
  };
};
