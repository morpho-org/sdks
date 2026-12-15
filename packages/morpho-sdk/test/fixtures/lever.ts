import { AccrualPosition, MarketParams, MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from '@morpho-org/morpho-ts';
import { type Address, zeroAddress } from 'viem';

import type { BlueLeverData } from '../../src/actions/blue/lever.js';
import type { ZeroExExactOutputQuote } from '../../src/types/index.js';

import { VaultV2BlueReallocationData } from '../../src/entities/vaultV2BlueReallocationData.js';
import { encodeZeroExSwapData, zeroExFixture } from './zeroExQuote.js';

/** Leverage data block timestamp of the Lever fixtures. */
export const LEVER_TIMESTAMP = 1_800_000_000n;
/** Leverage data block number of the Lever fixtures. */
export const LEVER_BLOCK = 38_123_456n;
/** 0.5% slippage, WAD-scaled. */
export const LEVER_SLIPPAGE = 5_000_000_000_000_000n;
/** 100,000 USDC per cbBTC at Morpho's oracle scale (6 and 8 decimals). */
const CBBTC_USDC_PRICE = (100_000n * 10n ** 6n * ORACLE_PRICE_SCALE) / 10n ** 8n;

/** cbBTC/USDC market on the fixture's chain, built from the 0x fixture tokens. */
export const leverMarketParams = new MarketParams({
  loanToken: zeroExFixture.loanToken,
  collateralToken: zeroExFixture.collateralToken,
  oracle: '0x0000000000000000000000000000000000000001',
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
});

/** 3,000 USDC per WETH at Morpho's oracle scale (6 and 18 decimals). */
export const WETH_USDC_PRICE = (3_000n * 10n ** 6n * ORACLE_PRICE_SCALE) / 10n ** 18n;

/** WETH/USDC market on the fixture's chain, whose collateral is the chain's wNative. */
export const wNativeLeverMarketParams = new MarketParams({
  loanToken: zeroExFixture.loanToken,
  collateralToken: zeroExFixture.wNative,
  oracle: '0x0000000000000000000000000000000000000001',
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
});

/**
 * One-block Lever leverage data, on `marketParams` (the cbBTC/USDC market by default), for the fixture user with `collateral` and `debt` on the market, `liquidity`
 * (by default as much as the market's borrow) left to borrow and no allocator state.
 */
export const makeLeverData = (
  params: {
    readonly collateral?: bigint;
    readonly debt?: bigint;
    readonly liquidity?: bigint;
    readonly price?: bigint;
    readonly user?: Address;
    readonly reallocationData?: BlueLeverData['reallocationData'];
    readonly marketParams?: MarketParams;
  } = {},
): BlueLeverData => {
  const debt = params.debt ?? 0n;
  const totalBorrowAssets = debt + 10n ** 12n;
  const totalSupplyAssets = totalBorrowAssets + (params.liquidity ?? totalBorrowAssets);
  return {
    chainId: zeroExFixture.chainId,
    block: { number: LEVER_BLOCK, timestamp: LEVER_TIMESTAMP },
    borrowRate: 0n,
    position: new AccrualPosition(
      {
        user: params.user ?? zeroExFixture.user,
        supplyShares: 0n,
        borrowShares: debt * 1_000_000n,
        collateral: params.collateral ?? 0n,
      },
      {
        params: params.marketParams ?? leverMarketParams,
        totalSupplyAssets,
        totalSupplyShares: totalSupplyAssets * 1_000_000n,
        totalBorrowAssets,
        totalBorrowShares: totalBorrowAssets * 1_000_000n,
        lastUpdate: LEVER_TIMESTAMP,
        fee: 0n,
        price: params.price ?? CBBTC_USDC_PRICE,
      },
    ),
    reallocationData: params.reallocationData ?? {
      publicAllocatorConfigs: {},
      activeAdapters: {},
      marketPublicAllocatorConfigs: {},
    },
  };
};

/**
 * Exact-output quote buying `buyAmount` of `buyToken` (cbBTC by default) for an expected `estimatedNetSellAmount` of USDC, whose
 * `maxSellAmount` and AllowanceHolder amount apply `slippage` to that estimate, as 0x does.
 */
export const makeLeverQuote = (
  params: {
    readonly buyAmount?: bigint;
    readonly estimatedNetSellAmount?: bigint;
    readonly slippage?: bigint;
    readonly maxSellAmount?: bigint;
    readonly settler?: Address;
    readonly deadline?: bigint;
    readonly buyToken?: Address;
    /** Integrator fee the quote was requested with, paid in the loan token right after the pull. */
    readonly swapFee?: { readonly pct: bigint; readonly recipient: Address };
  } = {},
): ZeroExExactOutputQuote => {
  const buyAmount = params.buyAmount ?? 1_000_000n;
  const estimatedNetSellAmount = params.estimatedNetSellAmount ?? 1_000_000_000n;
  const slippage = params.slippage ?? LEVER_SLIPPAGE;
  const maxSellAmount =
    params.maxSellAmount ?? MathLib.wMulDown(estimatedNetSellAmount, MathLib.WAD + slippage);
  const settler = params.settler ?? zeroExFixture.settler;
  const buyToken = params.buyToken ?? zeroExFixture.collateralToken;
  return {
    chainId: zeroExFixture.chainId,
    taker: zeroExFixture.bundle,
    txOrigin: zeroExFixture.user,
    slippage,
    sellToken: zeroExFixture.loanToken,
    buyToken,
    blockNumber: LEVER_BLOCK,
    zid: '0x0123456789abcdef01234567',
    transaction: {
      to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      data: encodeZeroExSwapData({
        operator: settler,
        token: zeroExFixture.loanToken,
        amount: maxSellAmount,
        target: settler,
        recipient: zeroExFixture.bundle,
        buyToken,
        minAmountOut: buyAmount,
        deadline: params.deadline,
        ...(params.swapFee !== undefined && {
          swapFee: {
            recipient: params.swapFee.recipient,
            ppm: params.swapFee.pct / 10n ** 12n,
          },
        }),
      }),
      value: 0n,
    },
    ...(params.swapFee !== undefined && { swapFee: params.swapFee }),
    mode: 'exactOutput',
    buyAmount,
    maxSellAmount,
    estimatedNetSellAmount,
  };
};

/** Entity-level Lever inputs for plan tests. */
export function makeLeverPlanInput() {
  const { chainId, user: account, bundle } = zeroExFixture;
  const data = makeLeverData();
  return {
    chainId,
    account,
    marketParams: leverMarketParams,
    leverageData: {
      ...data,
      bundle,
      market: data.position.market,
      reallocationData: new VaultV2BlueReallocationData({ chainId }),
    },
    quote: makeLeverQuote(),
    slippage: LEVER_SLIPPAGE,
    collateralAssets: 10_000_000n,
    loanAssets: 5_000_000n,
    now: LEVER_TIMESTAMP,
  };
}
