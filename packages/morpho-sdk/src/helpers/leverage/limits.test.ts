import { AccrualPosition, MarketParams, MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { zeroAddress } from 'viem';
import { describe, expect, expectTypeOf, test } from 'vitest';

import { zeroExRecording } from '../../../test/fixtures/zeroExRecordedQuotes.js';
import { recordedZeroExRoutes } from '../../../test/fixtures/zeroExRecordedRoutes.js';
import {
  InputExceedsMaxError,
  InvalidBigIntInputError,
  InvalidLeverageOperationError,
  LeverageCloseFloorBelowDebtPlusBufferError,
  LeverageCloseInputExceedsCollateralError,
  LeverageOraclePriceDeviationError,
  LeverageOraclePriceUnavailableError,
  LeverageSlippageAboveLimitError,
  LeverageWorstFillLtvError,
  NegativeInputError,
  NonPositiveInputError,
  RepayExceedsDebtError,
  RepaySharesExceedDebtError,
  WithdrawExceedsCollateralError,
  ZeroExQuoteInvalidModeError,
  ZeroExQuoteMinBuyAmountBelowSlippageError,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTypeMismatchError,
} from '../../types/index.js';
import {
  LEVERAGE_DELEVER_MAX_LTV_MARGIN,
  LEVERAGE_MAX_EXECUTION_LOSS,
  LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING,
  LEVERAGE_MAX_ORACLE_DEVIATION,
  MAX_SLIPPAGE_TOLERANCE,
} from '../constant.js';
import { getExecutionMaxLtv, getSafeLtv } from '../ltv.js';
import {
  type CloseLimitsParams,
  computeCloseInterestBuffer,
  computeCloseLimits,
  computeDeleverLimits,
  computeLeverageOracleDeviation,
  computeLeverLimits,
  type DeleverLimitsParams,
  type LeverageLimitsData,
  type LeverLimitsParams,
  leverageDeadline,
  validateLeverageInputs,
} from './limits.js';

const TIMESTAMP = 1_800_000_000n;
const WETH = 10n ** 18n;
const USDC = 10n ** 6n;
const SLIPPAGE = 5_000_000_000_000_000n;
const ONE_PCT = MathLib.WAD / 100n;
const TEN_PCT = MathLib.WAD / 10n;
/** 3,000 USDC per WETH, Morpho oracle scale. */
const ETH_USD = (3_000n * USDC * ORACLE_PRICE_SCALE) / WETH;

const wethUsdc = new MarketParams({
  loanToken: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  collateralToken: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  oracle: '0x0000000000000000000000000000000000000001',
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
});

const makeLeverageData = (params: {
  readonly collateral: bigint;
  readonly debt: bigint;
  readonly price?: bigint | null;
  readonly marketParams?: MarketParams;
  readonly borrowRate?: bigint;
  readonly extraTotalBorrowShares?: bigint;
  readonly lastUpdate?: bigint;
  readonly rateAtTarget?: bigint;
}): LeverageLimitsData => {
  const totalBorrowAssets = params.debt + 10n ** 12n;
  const totalBorrowShares = totalBorrowAssets * 1_000_000n + (params.extraTotalBorrowShares ?? 0n);
  return {
    block: { timestamp: TIMESTAMP },
    borrowRate: params.borrowRate ?? 0n,
    position: new AccrualPosition(
      {
        user: '0x0000000000000000000000000000000000000002',
        supplyShares: 0n,
        borrowShares: params.debt * 1_000_000n,
        collateral: params.collateral,
      },
      {
        params: params.marketParams ?? wethUsdc,
        totalSupplyAssets: totalBorrowAssets * 2n,
        totalSupplyShares: totalBorrowAssets * 2_000_000n,
        totalBorrowAssets,
        totalBorrowShares,
        lastUpdate: params.lastUpdate ?? TIMESTAMP,
        fee: 0n,
        rateAtTarget: params.rateAtTarget,
        price: params.price === null ? undefined : (params.price ?? ETH_USD),
      },
    ),
  };
};

const leverParams = (overrides: Partial<LeverLimitsParams> = {}): LeverLimitsParams => ({
  intent: { collateralAssets: 10n * WETH, loanAssets: 0n },
  quote: {
    mode: 'exactOutput',
    maxSellAmount: 60_360_300_000n,
    buyAmount: 20n * WETH,
  },
  slippage: SLIPPAGE,
  leverageData: makeLeverageData({ collateral: 0n, debt: 0n }),
  penaltyAssets: 0n,
  ...overrides,
});

const deleverParams = (overrides: Partial<DeleverLimitsParams> = {}): DeleverLimitsParams => ({
  quote: {
    mode: 'exactInput',
    sellAmount: 10n * WETH,
    buyAmount: 29_970n * USDC,
    minBuyAmount: 29_820_150_000n,
  },
  slippage: SLIPPAGE,
  leverageData: makeLeverageData({
    collateral: 30n * WETH,
    debt: 60_060n * USDC,
  }),
  ...overrides,
});

const closeParams = (overrides: Partial<CloseLimitsParams> = {}): CloseLimitsParams => ({
  quote: {
    mode: 'exactOutput',
    maxSellAmount: 100_734_165n * 10n ** 11n,
    buyAmount: 30_100n * USDC,
  },
  slippage: SLIPPAGE,
  leverageData: makeLeverageData({
    collateral: 20n * WETH,
    debt: 30_090n * USDC,
  }),
  ...overrides,
});

describe('leverageDeadline', () => {
  test('error: a deadline outside the positive uint256 range is refused with a typed error', () => {
    const leverageData = makeLeverageData({ collateral: 20n * WETH, debt: 0n });
    const at = (timestamp: bigint) =>
      leverageDeadline({
        ...leverageData,
        block: { ...leverageData.block, timestamp },
      });
    expect(() => at(-3_600n)).toThrow(NonPositiveInputError);
    expect(() => at(2n ** 256n)).toThrow(InputExceedsMaxError);
  });

  test('default: snapshot timestamp plus one hour', () => {
    expect(leverageDeadline(makeLeverageData({ collateral: 0n, debt: 0n }))).toBe(
      TIMESTAMP + 3_600n,
    );
  });

  test('error: InvalidBigIntInputError on a decimal-string block timestamp instead of a concatenated deadline', () => {
    const leverageData = makeLeverageData({ collateral: 0n, debt: 0n });
    expect(() =>
      leverageDeadline({
        ...leverageData,
        block: { ...leverageData.block, timestamp: String(TIMESTAMP) },
      } as unknown as typeof leverageData),
    ).toThrow(
      expect.objectContaining({
        name: 'InvalidBigIntInputError',
        field: 'leverageData.block.timestamp',
      }),
    );
  });
});

describe('computeLeverLimits', () => {
  test('default: lifecycle WETH/USDC vector', () => {
    const limits = computeLeverLimits(leverParams());

    expect(limits).toEqual({
      minCollateralToBuy: 20n * WETH,
      maxSwapIn: 60_360_300_000n,
      maxBorrowAssets: 60_360_300_000n,
      penaltyAssets: 0n,
      maxLtv: getExecutionMaxLtv({
        ltv: MathLib.wDivUp(60_360_300_000n, 90_000n * USDC),
        cap: getSafeLtv(wethUsdc.lltv),
      }),
      deadline: TIMESTAMP + 3_600n,
      // 60,360.3 USDC for 20 WETH at 3,000 USDC per WETH: 0.6005% above the oracle value.
      oracleDeviation: expect.objectContaining({
        deviation: 6_005_000_000_000_000n,
      }),
    });
  });

  test('behavior: the allocator penalty raises the borrow, not the swap cap', () => {
    const limits = computeLeverLimits(leverParams({ penaltyAssets: 20n * USDC }));

    expect(limits.maxSwapIn).toBe(60_360_300_000n);
    expect(limits.maxBorrowAssets).toBe(60_380_300_000n);
  });

  test('behavior: deposited loan assets fund the swap before the borrow', () => {
    const limits = computeLeverLimits(
      leverParams({
        intent: { collateralAssets: 10n * WETH, loanAssets: 5_000n * USDC },
      }),
    );

    expect(limits.maxBorrowAssets).toBe(60_360_300_000n - 5_000n * USDC);
    expect(limits.maxSwapIn).toBe(60_360_300_000n);
  });

  test("behavior: the swap cap is the quote's maxSellAmount, which already carries the slippage", () => {
    for (const slippage of [0n, SLIPPAGE, ONE_PCT]) {
      const limits = computeLeverLimits(leverParams({ slippage }));
      expect(limits.maxSwapIn).toBe(60_360_300_000n);
      expect(limits.minCollateralToBuy).toBe(20n * WETH);
    }
  });

  test('[INV-13] behavior: a recorded mainnet exact-output quote builds with its maxSellAmount as the cap', () => {
    const estimatedNetSellAmount = 1_670_144_292n;
    const quote = {
      mode: 'exactOutput',
      maxSellAmount: 1_679_607_085n,
      buyAmount: WETH,
    } as const;
    const limits = computeLeverLimits(
      leverParams({
        intent: { collateralAssets: WETH, loanAssets: 0n },
        quote,
        slippage: SLIPPAGE,
        // The oracle at the quote's own price: 1,670.144292 USDC per WETH.
        leverageData: makeLeverageData({
          collateral: 0n,
          debt: 0n,
          price: (estimatedNetSellAmount * ORACLE_PRICE_SCALE) / WETH,
        }),
      }),
    );

    expect(limits.maxSwapIn).toBe(quote.maxSellAmount);
    expect(limits.maxBorrowAssets).toBe(quote.maxSellAmount);
    expect(MathLib.wMulDown(estimatedNetSellAmount, MathLib.WAD + SLIPPAGE)).toBeLessThan(
      quote.maxSellAmount,
    );
  });

  test('behavior: worst-fill LTV exactly at the safe LTV passes, one wei less collateral refuses', () => {
    const params = new MarketParams({
      ...wethUsdc,
      lltv: 860_000_000_000_000_000n,
    });
    const leverageData = makeLeverageData({
      collateral: 0n,
      debt: 0n,
      price: ORACLE_PRICE_SCALE,
      marketParams: params,
    });
    const base = leverParams({
      leverageData,
      slippage: 0n,
      quote: {
        mode: 'exactOutput',
        maxSellAmount: (8_557n * WETH) / 10n,
        buyAmount: (8_557n * WETH) / 10n,
      },
      intent: { collateralAssets: (1_443n * WETH) / 10n, loanAssets: 0n },
    });

    expect(computeLeverLimits(base).maxBorrowAssets).toBe((8_557n * WETH) / 10n);
    expect(() =>
      computeLeverLimits({
        ...base,
        intent: {
          collateralAssets: (1_443n * WETH) / 10n - 1n,
          loanAssets: 0n,
        },
      }),
    ).toThrow(LeverageWorstFillLtvError);
  });

  test('behavior: changing only the market oracle, within the 15% deviation limit, never changes a swap bound', () => {
    const low = computeLeverLimits(
      leverParams({
        leverageData: makeLeverageData({
          collateral: 0n,
          debt: 0n,
          price: (ETH_USD * 9n) / 10n,
        }),
      }),
    );
    const high = computeLeverLimits(
      leverParams({
        leverageData: makeLeverageData({
          collateral: 0n,
          debt: 0n,
          price: (ETH_USD * 23n) / 20n,
        }),
      }),
    );

    expect(low.minCollateralToBuy).toBe(high.minCollateralToBuy);
    expect(low.maxSwapIn).toBe(high.maxSwapIn);
    expect(low.maxBorrowAssets).toBe(high.maxBorrowAssets);
  });

  test('[INV-12] error: LeverageWorstFillLtvError on the 1-wei minCollateralToBuy PoC', () => {
    expect(() =>
      computeLeverLimits(
        leverParams({
          quote: {
            mode: 'exactOutput',
            maxSellAmount: 60_060n * USDC,
            buyAmount: 1n,
          },
        }),
      ),
    ).toThrow(LeverageWorstFillLtvError);
  });

  test('error: NonPositiveInputError on a zero minCollateralToBuy', () => {
    expect(() =>
      computeLeverLimits(
        leverParams({
          quote: {
            mode: 'exactOutput',
            maxSellAmount: 60_060n * USDC,
            buyAmount: 0n,
          },
        }),
      ),
    ).toThrow(NonPositiveInputError);
  });

  test('error: LeverageSlippageAboveLimitError above 10%, accepted at 10%', () => {
    const atMarketPrice = {
      mode: 'exactOutput',
      maxSellAmount: 60_000n * USDC,
      buyAmount: 20n * WETH,
    } as const;
    expect(
      computeLeverLimits(leverParams({ quote: atMarketPrice, slippage: TEN_PCT })).maxSwapIn,
    ).toBe(60_000n * USDC);
    expect(() => computeLeverLimits(leverParams({ slippage: TEN_PCT + 1n }))).toThrow(
      LeverageSlippageAboveLimitError,
    );
  });

  test('error: NegativeInputError on negative slippage, intent or penalty', () => {
    expect(() => computeLeverLimits(leverParams({ slippage: -1n }))).toThrow(NegativeInputError);
    expect(() =>
      computeLeverLimits(leverParams({ intent: { collateralAssets: -1n, loanAssets: 0n } })),
    ).toThrow(NegativeInputError);
    expect(() =>
      computeLeverLimits(leverParams({ intent: { collateralAssets: 0n, loanAssets: -1n } })),
    ).toThrow(NegativeInputError);
    expect(() => computeLeverLimits(leverParams({ penaltyAssets: -1n }))).toThrow(
      NegativeInputError,
    );
  });

  test('error: ZeroExQuoteTypeMismatchError on an exact-input quote', () => {
    expect(() =>
      computeLeverLimits(
        leverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 60_060n * USDC,
            buyAmount: 20n * WETH,
            minBuyAmount: 20n * WETH,
          },
        }),
      ),
    ).toThrow(ZeroExQuoteTypeMismatchError);
  });

  test('error: LeverageWorstFillLtvError when borrow-share rounding pushes the worst-fill debt one wei over the safe LTV', () => {
    // The lowest price at which 26 WETH backs 60,360.3 USDC at 85.57%, about 10% under the quote's price.
    const price = 2_713_041_953_961_538_461_538_461_539n;
    const intent = { collateralAssets: 6n * WETH, loanAssets: 0n };
    const limits = computeLeverLimits(
      leverParams({
        intent,
        leverageData: makeLeverageData({ collateral: 0n, debt: 0n, price }),
      }),
    );
    expect(limits.maxBorrowAssets).toBe(60_360_300_000n);
    expect(() =>
      computeLeverLimits(
        leverParams({
          intent,
          leverageData: makeLeverageData({
            collateral: 0n,
            debt: 0n,
            price,
            extraTotalBorrowShares: 1n,
          }),
        }),
      ),
    ).toThrow(expect.objectContaining({ check: 'maxLtv' }));
  });

  test('[INV-12] error: LeverageWorstFillLtvError when the new borrow fits alone but not with the existing debt', () => {
    expect(
      computeLeverLimits(
        leverParams({
          leverageData: makeLeverageData({ collateral: WETH, debt: 0n }),
        }),
      ).maxBorrowAssets,
    ).toBe(60_360_300_000n);
    // 19,400 USDC of existing debt puts the worst fill at 85.76%: within the LLTV, above maxLtv.
    expect(() =>
      computeLeverLimits(
        leverParams({
          leverageData: makeLeverageData({
            collateral: WETH,
            debt: 19_400n * USDC,
          }),
        }),
      ),
    ).toThrow(expect.objectContaining({ check: 'maxLtv' }));
  });

  test('S-12 error: LeverageWorstFillLtvError (health) when the worst fill also exceeds the LLTV, since Blue checks it first', () => {
    expect(() =>
      computeLeverLimits(
        leverParams({
          leverageData: makeLeverageData({
            collateral: WETH,
            debt: 20_000n * USDC,
          }),
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        check: 'health',
        maxLtv: wethUsdc.lltv,
      }),
    );
  });

  test('error: InputExceedsMaxError when a signed Lever amount exceeds uint256', () => {
    expect(() =>
      computeLeverLimits(
        leverParams({
          quote: {
            mode: 'exactOutput',
            maxSellAmount: 3_003n * 2n ** 256n,
            buyAmount: 2n ** 256n,
          },
          leverageData: makeLeverageData({
            collateral: 0n,
            debt: 0n,
            price: 3_003n * ORACLE_PRICE_SCALE,
          }),
        }),
      ),
    ).toThrow(InputExceedsMaxError);
  });

  test('error: InputExceedsMaxError when penaltyAssets exceeds uint256, even when loanAssets cancels it in the borrow', () => {
    expect(() =>
      computeLeverLimits(
        leverParams({
          intent: { collateralAssets: 10n * WETH, loanAssets: 2n ** 256n - 1n },
          penaltyAssets: 2n ** 256n,
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        constructor: InputExceedsMaxError,
        field: 'penaltyAssets',
      }),
    );
  });

  test('error: InputExceedsMaxError when an intent amount exceeds uint256', () => {
    for (const [field, intent] of [
      ['intent.collateralAssets', { collateralAssets: 2n ** 256n, loanAssets: 0n }],
      ['intent.loanAssets', { collateralAssets: 10n * WETH, loanAssets: 2n ** 256n }],
    ] as const) {
      expect(() => computeLeverLimits(leverParams({ intent, penaltyAssets: 2n ** 256n }))).toThrow(
        expect.objectContaining({ constructor: InputExceedsMaxError, field }),
      );
    }
  });

  test('error: InputExceedsMaxError when deposited loan assets exceed the swap cap and penalty', () => {
    expect(() =>
      computeLeverLimits(
        leverParams({
          intent: {
            collateralAssets: 10n * WETH,
            loanAssets: 60_360_300_000n + 1n,
          },
        }),
      ),
    ).toThrow(InputExceedsMaxError);
  });

  test('error: LeverageOraclePriceUnavailableError without an oracle price or with a zero one', () => {
    expect(() =>
      computeLeverLimits(
        leverParams({
          leverageData: makeLeverageData({
            collateral: 0n,
            debt: 0n,
            price: null,
          }),
        }),
      ),
    ).toThrow(LeverageOraclePriceUnavailableError);
    expect(() =>
      computeLeverLimits(
        leverParams({
          leverageData: makeLeverageData({
            collateral: 0n,
            debt: 0n,
            price: 0n,
          }),
        }),
      ),
    ).toThrow(LeverageOraclePriceUnavailableError);
  });
});

describe('[INV-16] computeLeverLimits oracle price deviation', () => {
  test('error: InvalidBigIntInputError, not a TypeError, when a hand-built market price is a string', () => {
    const withStringPrice = (leverageData: LeverageLimitsData) => ({
      ...leverageData,
      position: new AccrualPosition(leverageData.position, {
        ...leverageData.position.market,
        price: '3000' as unknown as bigint,
      }),
    });
    expect(() =>
      computeLeverLimits(
        leverParams({
          leverageData: withStringPrice(makeLeverageData({ collateral: 0n, debt: 0n })),
        }),
      ),
    ).toThrow(InvalidBigIntInputError);
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          leverageData: withStringPrice(
            makeLeverageData({ collateral: 30n * WETH, debt: 60_060n * USDC }),
          ),
        }),
      ),
    ).toThrow(InvalidBigIntInputError);
  });

  const atDecimals = (collateralDecimals: bigint, loanDecimals: bigint) => {
    const collateralUnit = 10n ** collateralDecimals;
    const loanUnit = 10n ** loanDecimals;
    // One loan-token unit per collateral-token unit; 10 bought for at most maxSellAmount.
    const leverageData = makeLeverageData({
      collateral: 0n,
      debt: 0n,
      price: (loanUnit * ORACLE_PRICE_SCALE) / collateralUnit,
    });
    return (maxSellAmount: bigint) =>
      computeLeverLimits(
        leverParams({
          intent: { collateralAssets: 10n * collateralUnit, loanAssets: 0n },
          quote: {
            mode: 'exactOutput',
            maxSellAmount,
            buyAmount: 10n * collateralUnit,
          },
          leverageData,
        }),
      );
  };

  test('behavior: a worst price exactly 15% above the oracle, or 15% below it, is accepted', () => {
    const lever = atDecimals(18n, 6n);
    expect(lever(11_500_000n).maxSwapIn).toBe(11_500_000n);
    expect(lever(8_500_000n).maxSwapIn).toBe(8_500_000n);
    expect(LEVERAGE_MAX_ORACLE_DEVIATION).toBe((MathLib.WAD * 15n) / 100n);
    expect(LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING).toBe((MathLib.WAD * 15n) / 100n);
  });

  test('error: LeverageOraclePriceDeviationError one unit above 15% over the oracle', () => {
    const error = (() => {
      try {
        atDecimals(18n, 6n)(11_500_001n);
      } catch (thrown) {
        return thrown;
      }
    })();
    expect(error).toBeInstanceOf(LeverageOraclePriceDeviationError);
    expect(error).toMatchObject({
      quotePrice: 1_150_000_100_000_000_000_000_000n,
      oraclePrice: 10n ** 24n,
      deviation: 150_000_100_000_000_000n,
      max: LEVERAGE_MAX_ORACLE_DEVIATION,
    });
  });

  test('behavior: a worst price more than 15% below the oracle favours the user and is accepted', () => {
    const lever = atDecimals(18n, 6n);
    expect(lever(8_499_999n).maxSwapIn).toBe(8_499_999n);
    expect(lever(1n).maxSwapIn).toBe(1n);
  });

  test.each([
    [6n, 6n],
    [6n, 18n],
    [8n, 6n],
    [8n, 18n],
    [18n, 6n],
    [18n, 8n],
    [18n, 18n],
  ])(
    'behavior: the 15% bound is exact with %s-decimal collateral and %s-decimal loan token',
    (collateralDecimals, loanDecimals) => {
      const lever = atDecimals(collateralDecimals, loanDecimals);
      const loanUnit = 10n ** loanDecimals;
      expect(lever((115n * loanUnit) / 10n).maxSwapIn).toBe((115n * loanUnit) / 10n);
      expect(lever((85n * loanUnit) / 10n).maxSwapIn).toBe((85n * loanUnit) / 10n);
      expect(() => lever((115n * loanUnit) / 10n + 1n)).toThrow(LeverageOraclePriceDeviationError);
      expect(lever((85n * loanUnit) / 10n - 1n).maxSwapIn).toBe((85n * loanUnit) / 10n - 1n);
    },
  );

  test('behavior: Delever and Close build with a quote price far from the oracle', () => {
    const leverageData = makeLeverageData({
      collateral: 30n * WETH,
      debt: 60_060n * USDC,
      price: ETH_USD * 2n,
    });
    expect(computeDeleverLimits(deleverParams({ leverageData })).maxCollateralToSell).toBe(
      10n * WETH,
    );
    expect(
      computeCloseLimits(
        closeParams({
          leverageData: makeLeverageData({
            collateral: 20n * WETH,
            debt: 30_090n * USDC,
            price: ETH_USD * 2n,
          }),
        }),
      ).minLoanOut,
    ).toBe(30_100n * USDC);
  });
});

describe('computeLeverageOracleDeviation', () => {
  // 10 WETH at 3,000 USDC per WETH: an oracle value of 30,000 USDC.
  const at = (operation: 'lever' | 'delever' | 'close', loan: bigint) => {
    const collateral = 10n * WETH;
    switch (operation) {
      case 'lever':
        return computeLeverageOracleDeviation({
          operation,
          limits: { minCollateralToBuy: collateral, maxSwapIn: loan },
          oraclePrice: ETH_USD,
        }).deviation;
      case 'delever':
        return computeLeverageOracleDeviation({
          operation,
          limits: { maxCollateralToSell: collateral, minRepayAssets: loan },
          oraclePrice: ETH_USD,
        }).deviation;
      case 'close':
        return computeLeverageOracleDeviation({
          operation,
          limits: { maxCollateralIn: collateral, minLoanOut: loan },
          oraclePrice: ETH_USD,
        }).deviation;
    }
  };

  test('default: returns the worst price, rounded down, beside the oracle price and the deviation', () => {
    expect(
      computeLeverageOracleDeviation({
        operation: 'lever',
        limits: { minCollateralToBuy: 10n * WETH, maxSwapIn: 34_500n * USDC },
        oraclePrice: ETH_USD,
      }),
    ).toEqual({
      worstPrice: (ETH_USD * 115n) / 100n,
      oraclePrice: ETH_USD,
      deviation: LEVERAGE_MAX_ORACLE_DEVIATION,
    });
    expect(
      computeLeverageOracleDeviation({
        operation: 'close',
        limits: { maxCollateralIn: 3n * WETH, minLoanOut: 10n },
        oraclePrice: ETH_USD,
      }).worstPrice,
    ).toBe((10n * 10n ** 36n) / (3n * WETH));
  });

  test('default: Lever is unfavourable when it pays more than the oracle value, exits when they receive less', () => {
    expect(at('lever', 34_500n * USDC)).toBe(LEVERAGE_MAX_ORACLE_DEVIATION);
    expect(at('lever', 25_500n * USDC)).toBe(-LEVERAGE_MAX_ORACLE_DEVIATION);
    expect(at('delever', 25_500n * USDC)).toBe(LEVERAGE_MAX_ORACLE_DEVIATION);
    expect(at('delever', 34_500n * USDC)).toBe(-LEVERAGE_MAX_ORACLE_DEVIATION);
    expect(at('close', 27_000n * USDC)).toBe(TEN_PCT);
    expect(at('close', 30_000n * USDC)).toBe(0n);
  });

  test('behavior: rounds towards the unfavourable side, so one unit past 15% is above the bound', () => {
    // One USDC unit on 30,000 USDC is 1e-6 / 30,000 = 3.33e-11 of the oracle value.
    expect(at('lever', 34_500n * USDC + 1n)).toBe(150_000_000_033_333_334n);
    expect(at('delever', 25_500n * USDC - 1n)).toBe(150_000_000_033_333_334n);
    expect(at('lever', 25_500n * USDC + 1n)).toBe(-149_999_999_966_666_666n);
    expect(at('close', 0n)).toBe(MathLib.WAD);
  });

  test('error: InvalidLeverageOperationError on an unknown operation', () => {
    expect(() =>
      computeLeverageOracleDeviation({
        operation: 'borrow',
        limits: { minCollateralToBuy: 1n, maxSwapIn: 1n },
        oraclePrice: ETH_USD,
      } as unknown as Parameters<typeof computeLeverageOracleDeviation>[0]),
    ).toThrow(new InvalidLeverageOperationError('operation', 'borrow'));
    expect(() =>
      computeLeverageOracleDeviation({
        operation: 1,
        limits: {},
        oraclePrice: ETH_USD,
      } as unknown as Parameters<typeof computeLeverageOracleDeviation>[0]),
    ).toThrow(new InvalidLeverageOperationError('operation', 1));
  });

  test.each([
    {
      name: 'a number oracle price',
      params: { oraclePrice: 3_000, collateral: 1n, loan: 1n },
      error: new InvalidBigIntInputError('oraclePrice', 3_000),
    },
    {
      name: 'a missing collateral bound',
      params: { oraclePrice: ETH_USD, collateral: undefined, loan: 1n },
      error: new InvalidBigIntInputError('limits.maxCollateralToSell', undefined),
    },
    {
      name: 'a string loan bound',
      params: { oraclePrice: ETH_USD, collateral: 1n, loan: '1' },
      error: new InvalidBigIntInputError('limits.minRepayAssets', '1'),
    },
    {
      name: 'a zero oracle price',
      params: { oraclePrice: 0n, collateral: 1n, loan: 1n },
      error: new NonPositiveInputError('oraclePrice', 0n),
    },
    {
      name: 'a zero collateral bound',
      params: { oraclePrice: ETH_USD, collateral: 0n, loan: 1n },
      error: new NonPositiveInputError('limits.maxCollateralToSell', 0n),
    },
    {
      name: 'a negative loan bound',
      params: { oraclePrice: ETH_USD, collateral: 1n, loan: -1n },
      error: new NegativeInputError('limits.minRepayAssets', -1n),
    },
  ])('error: refuses $name', ({ params, error }) => {
    expect(() =>
      computeLeverageOracleDeviation({
        operation: 'delever',
        limits: {
          maxCollateralToSell: params.collateral as bigint,
          minRepayAssets: params.loan as bigint,
        },
        oraclePrice: params.oraclePrice as bigint,
      }),
    ).toThrow(error);
  });

  test.each([undefined, null])(
    'error: InvalidBigIntInputError naming the collateral bound when limits is %s, never a TypeError',
    (limits) => {
      expect(() =>
        computeLeverageOracleDeviation({
          operation: 'delever',
          limits,
          oraclePrice: ETH_USD,
        } as unknown as Parameters<typeof computeLeverageOracleDeviation>[0]),
      ).toThrow(new InvalidBigIntInputError('limits.maxCollateralToSell', undefined));
    },
  );

  test('behavior: Delever and Close report a large unfavourable deviation in their limits instead of refusing', () => {
    const leverageData = makeLeverageData({
      collateral: 30n * WETH,
      debt: 60_060n * USDC,
      price: ETH_USD * 2n,
    });
    expect(
      computeDeleverLimits(deleverParams({ leverageData })).oracleDeviation.deviation,
    ).toBeGreaterThan(LEVERAGE_MAX_ORACLE_DEVIATION);
    expect(
      computeCloseLimits(
        closeParams({
          leverageData: makeLeverageData({
            collateral: 20n * WETH,
            debt: 30_090n * USDC,
            price: ETH_USD * 2n,
          }),
        }),
      ).oracleDeviation.deviation,
    ).toBeGreaterThan(LEVERAGE_MAX_ORACLE_DEVIATION);
  });

  test('error: LeverageOraclePriceUnavailableError on a Close with debt whose oracle reverted, naming the no-swap exits', () => {
    const leverageData = makeLeverageData({
      collateral: 20n * WETH,
      debt: 30_090n * USDC,
    });
    const error = (() => {
      try {
        computeCloseLimits(
          closeParams({
            leverageData: {
              ...leverageData,
              position: new AccrualPosition(leverageData.position, {
                ...leverageData.position.market,
                price: undefined,
              }),
            },
          }),
        );
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(LeverageOraclePriceUnavailableError);
    expect(error).toMatchObject({ operation: 'close', price: undefined });
    expect((error as Error).message).toContain('repayWithdrawCollateral');
  });
});

describe('computeLeverLimits funding types', () => {
  test.each([
    { field: 'intent.collateralAssets' },
    { field: 'intent.loanAssets' },
    { field: 'penaltyAssets' },
  ])(
    'error: InvalidBigIntInputError when $field is a decimal string, before any arithmetic',
    ({ field }) => {
      const params = leverParams();
      const input =
        field === 'penaltyAssets'
          ? { ...params, penaltyAssets: '1' }
          : {
              ...params,
              intent: {
                ...params.intent,
                [field.slice('intent.'.length)]: '1',
              },
            };
      expect(() => computeLeverLimits(input as unknown as typeof params)).toThrow(
        expect.objectContaining({ name: 'InvalidBigIntInputError', field }),
      );
    },
  );
});

describe('validateLeverageInputs quote amounts and frozen limits', () => {
  test('error: refuses a missing or non-positive Delever minBuyAmount, as computeDeleverLimits does', () => {
    const params = deleverParams();
    for (const [minBuyAmount, ErrorClass] of [
      [undefined, InvalidBigIntInputError],
      [0n, ZeroExQuoteMinBuyAmountBelowSlippageError],
    ] as const) {
      expect(() =>
        validateLeverageInputs({
          ...params,
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount: 29_970n * USDC,
            minBuyAmount: minBuyAmount as unknown as bigint,
          },
          operation: 'delever',
        }),
      ).toThrow(ErrorClass);
    }
  });

  test('error: ZeroExQuoteTypeMismatchError when the quote fixes the side the operation does not', () => {
    const params = leverParams();
    expect(() =>
      validateLeverageInputs({
        ...params,
        quote: {
          mode: 'exactInput',
          sellAmount: 10n ** 19n,
          buyAmount: params.quote.buyAmount,
          minBuyAmount: params.quote.buyAmount,
        },
        operation: 'lever',
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteTypeMismatchError,
        expected: 'exactOutput',
        actual: 'exactInput',
      }),
    );
  });

  test.each([
    ['lever', computeLeverLimits],
    ['delever', computeDeleverLimits],
    ['close', computeCloseLimits],
  ] as const)(
    'error: ZeroExQuoteRequiredError, not a TypeError, when the %s quote is missing',
    (operation, compute) => {
      const params = leverParams();
      for (const quote of [undefined, null]) {
        expect(() =>
          (compute as (input: unknown) => unknown)({
            ...params,
            quote,
          }),
        ).toThrow(new ZeroExQuoteRequiredError({ operation }));
      }
    },
  );

  test.each([undefined, 'swap', 'toString', ['delever']])(
    'error: InvalidLeverageOperationError on the operation %s, even at 100% slippage',
    (operation) => {
      const params = leverParams();
      expect(() =>
        validateLeverageInputs({
          ...params,
          slippage: MathLib.WAD,
          operation: operation as unknown as 'lever',
        }),
      ).toThrow(InvalidLeverageOperationError);
    },
  );

  test.each([
    { field: 'quote.maxSellAmount', value: undefined },
    { field: 'quote.buyAmount', value: 1_000 },
  ])('error: InvalidBigIntInputError when $field is not a bigint', ({ field, value }) => {
    const params = leverParams();
    const key = field === 'quote.buyAmount' ? 'buyAmount' : 'maxSellAmount';
    expect(() =>
      validateLeverageInputs({
        ...params,
        quote: { ...params.quote, [key]: value } as typeof params.quote,
        operation: 'lever',
      }),
    ).toThrow(expect.objectContaining({ name: 'InvalidBigIntInputError', field }));
  });

  test('error: InvalidBigIntInputError on a decimal-string block timestamp', () => {
    const params = leverParams();
    expect(() =>
      validateLeverageInputs({
        ...params,
        leverageData: {
          ...params.leverageData,
          block: { ...params.leverageData.block, timestamp: String(TIMESTAMP) },
        } as unknown as typeof params.leverageData,
        operation: 'lever',
      }),
    ).toThrow(
      expect.objectContaining({
        name: 'InvalidBigIntInputError',
        field: 'leverageData.block.timestamp',
      }),
    );
  });

  test("[INV-04] behavior: every leverage action shares fetchZeroExQuote's 10% slippage ceiling", () => {
    expect(LEVERAGE_MAX_EXECUTION_LOSS).toEqual({
      lever: MAX_SLIPPAGE_TOLERANCE,
      delever: MAX_SLIPPAGE_TOLERANCE,
      close: MAX_SLIPPAGE_TOLERANCE,
    });
    expect(MAX_SLIPPAGE_TOLERANCE).toBe(TEN_PCT);
  });

  test('behavior: writing to the frozen limit tables does not change what the validators enforce', () => {
    const write = (table: object, value: bigint) => {
      try {
        (table as Record<string, bigint>).lever = value;
      } catch {}
    };
    write(LEVERAGE_MAX_EXECUTION_LOSS, MathLib.WAD);

    expect(Object.isFrozen(LEVERAGE_MAX_EXECUTION_LOSS)).toBe(true);
    expect(LEVERAGE_MAX_EXECUTION_LOSS.lever).toBe(TEN_PCT);
    expect(() => computeLeverLimits(leverParams({ slippage: TEN_PCT + 1n }))).toThrow(
      LeverageSlippageAboveLimitError,
    );
  });
});

describe('computeDeleverLimits minRepayAssets', () => {
  // 0x quoted 1,658,936 at 0.5% with minBuyAmount 1,650,641: buyAmount × (1 − 0.5%), rounded down.
  const recorded = (minBuyAmount: bigint) =>
    deleverParams({
      quote: {
        mode: 'exactInput',
        sellAmount: 5n * 10n ** 14n,
        buyAmount: 1_658_936n,
        minBuyAmount,
      },
    });

  test("default: minRepayAssets is the quote's minBuyAmount as is", () => {
    expect(computeDeleverLimits(deleverParams()).minRepayAssets).toBe(29_820_150_000n);
    expect(computeDeleverLimits(recorded(1_658_000n)).minRepayAssets).toBe(1_658_000n);
  });

  test('behavior: a minBuyAmount exactly at buyAmount × (1 − slippage), rounded down, is accepted', () => {
    expect(computeDeleverLimits(recorded(1_650_641n)).minRepayAssets).toBe(1_650_641n);
  });

  test('error: ZeroExQuoteMinBuyAmountBelowSlippageError one wei below the slippage bound', () => {
    expect(() => computeDeleverLimits(recorded(1_650_640n))).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteMinBuyAmountBelowSlippageError,
        buyAmount: 1_658_936n,
        minBuyAmount: 1_650_640n,
        slippage: 5_000_000_000_000_000n,
        slippageFloor: 1_650_641n,
      }),
    );
  });

  test('behavior: a fractional-ppm slippage is rounded down to the whole ppm 0x enforces before the floor', () => {
    // 5,000.9 ppm rounds down to the 5,000 ppm sent to 0x: the floor stays 1,650,641. The raw WAD tolerance would
    // give 1,658,936 × (1 − 0.0050009), rounded down, 1,650,639, and accept the two amounts below.
    const slippage = 5_000_900_000_000_000n;
    const at = (minBuyAmount: bigint) =>
      computeDeleverLimits({ ...recorded(minBuyAmount), slippage });

    expect(at(1_650_641n).minRepayAssets).toBe(1_650_641n);
    expect(() => at(1_650_640n)).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteMinBuyAmountBelowSlippageError,
        slippage,
        slippageFloor: 1_650_641n,
      }),
    );
    expect(() => at(1_650_639n)).toThrow(ZeroExQuoteMinBuyAmountBelowSlippageError);
  });

  test('error: ZeroExQuoteMinBuyAmountBelowSlippageError on a zero minBuyAmount', () => {
    expect(() => computeDeleverLimits(recorded(0n))).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteMinBuyAmountBelowSlippageError,
        minBuyAmount: 0n,
        slippageFloor: 1_650_641n,
      }),
    );
  });

  test('error: ZeroExQuoteMinBuyAmountBelowSlippageError on a zero minBuyAmount whose floor rounds to zero', () => {
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount: 1n,
            minBuyAmount: 0n,
          },
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteMinBuyAmountBelowSlippageError,
        slippageFloor: 0n,
      }),
    );
  });

  test('error: InvalidBigIntInputError on a non-bigint minBuyAmount', () => {
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount: 29_970n * USDC,
            minBuyAmount: 1 as unknown as bigint,
          },
        }),
      ),
    ).toThrow(InvalidBigIntInputError);
  });
});

describe('computeDeleverLimits on the recorded 0x exact-input quotes', () => {
  test.each(
    recordedZeroExRoutes
      .filter((recorded) => recorded.kind === 'delever')
      .map((recorded) => [recorded.label, recorded.response] as const),
  )("behavior: minRepayAssets is the %s quote's minBuyAmount", (_, response) => {
    const sellAmount = BigInt(response.sellAmount ?? '0');
    const buyAmount = BigInt(response.buyAmount);
    const minBuyAmount = BigInt(response.minBuyAmount ?? '0');
    const limits = computeDeleverLimits(
      deleverParams({
        quote: { mode: 'exactInput', sellAmount, buyAmount, minBuyAmount },
        slippage: zeroExRecording.slippage,
        leverageData: makeLeverageData({
          collateral: 2n * sellAmount,
          debt: buyAmount,
          price: MathLib.mulDivDown(buyAmount, ORACLE_PRICE_SCALE, sellAmount),
        }),
      }),
    );
    expect(limits.minRepayAssets).toBe(minBuyAmount);
  });
});

describe('computeDeleverLimits', () => {
  test("behavior: the deadline debt is accrued once from Blue's stored last update, as Blue accrues it, not from the data block", () => {
    const raw = makeLeverageData({
      collateral: 30n * WETH,
      debt: 60_060n * USDC,
      marketParams: new MarketParams({
        ...wethUsdc,
        irm: '0x0000000000000000000000000000000000000006',
      }),
      lastUpdate: TIMESTAMP - 30n * 86_400n,
      rateAtTarget: 1_268_391_679n,
    });
    const accrued = {
      ...raw,
      position: raw.position.accrueInterest(TIMESTAMP),
    };
    const deadline = leverageDeadline(raw);
    const once = raw.position.accrueInterest(deadline).borrowAssets;
    const twice = accrued.position.accrueInterest(deadline).borrowAssets;
    expect(twice).toBeLessThan(once);
    const collateralValue = MathLib.mulDivDown(30n * WETH, ETH_USD, ORACLE_PRICE_SCALE);
    const { maxLtv } = computeDeleverLimits(deleverParams({ leverageData: raw }));
    const doNothingLtv = MathLib.wDivUp(once, collateralValue);
    expect(maxLtv).toBeLessThanOrEqual(
      getExecutionMaxLtv({ ltv: doNothingLtv, cap: doNothingLtv }),
    );
    expect(maxLtv).toBeGreaterThan(
      computeDeleverLimits(deleverParams({ leverageData: accrued })).maxLtv,
    );
  });

  test('error: on a stale market the worst-fill check uses the debt accrued once, refusing a repay that two-step accrual would pass', () => {
    const leverageData = makeLeverageData({
      collateral: 30n * WETH,
      debt: 60_060n * USDC,
      marketParams: new MarketParams({
        ...wethUsdc,
        irm: '0x0000000000000000000000000000000000000006',
      }),
      lastUpdate: TIMESTAMP - 30n * 86_400n,
      rateAtTarget: 1_268_391_679n,
    });
    const deadline = leverageDeadline(leverageData);
    const once = leverageData.position.accrueInterest(deadline).borrowAssets;
    const twice = leverageData.position
      .accrueInterest(TIMESTAMP)
      .accrueInterest(deadline).borrowAssets;
    // Selling 10 of 30 WETH keeps the LTV iff the repay is a third of the debt. This repay sits between the thirds
    // of the two debts: with one-step debt the LTV rises above the signed maxLtv, with two-step debt it would not.
    const repay = (3n * twice - once) / 6n;
    expect(3n * repay).toBeLessThan(once);
    expect(3n * (twice - repay)).toBeLessThanOrEqual(2n * once);

    expect(() =>
      computeDeleverLimits(
        deleverParams({
          leverageData,
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount: repay,
            minBuyAmount: repay,
          },
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        name: 'LeverageWorstFillLtvError',
        check: 'maxLtv',
      }),
    );
  });

  test('[INV-12] behavior: maxLtv is the LTV with the debt accrued to the deadline, so interest projected from the data block does not make a small Delever revert', () => {
    const leverageData = makeLeverageData({
      collateral: 30n * WETH,
      debt: 60_060n * USDC,
      marketParams: new MarketParams({
        ...wethUsdc,
        irm: '0x0000000000000000000000000000000000000006',
      }),
      rateAtTarget: 1_268_391_679n,
    });
    const debtAtDeadline = leverageData.position.accrueInterest(TIMESTAMP + 3_600n).borrowAssets;
    expect(debtAtDeadline).toBeGreaterThan(
      leverageData.position.accrueInterest(TIMESTAMP).borrowAssets,
    );

    expect(computeDeleverLimits(deleverParams({ leverageData })).maxLtv).toBe(
      getExecutionMaxLtv({
        ltv: MathLib.wDivUp(debtAtDeadline - 29_820_150_000n, 60_000n * USDC),
        cap: MathLib.wDivUp(debtAtDeadline, 90_000n * USDC),
      }),
    );
  });

  test('default: lifecycle WETH/USDC vector', () => {
    expect(computeDeleverLimits(deleverParams())).toEqual({
      maxCollateralToSell: 10n * WETH,
      minRepayAssets: 29_820_150_000n,
      maxLtv: getExecutionMaxLtv({
        ltv: MathLib.wDivUp(60_060n * USDC - 29_820_150_000n, 60_000n * USDC),
        cap: MathLib.wDivUp(60_060n * USDC, 90_000n * USDC),
      }),
      deadline: TIMESTAMP + 3_600n,
      // At least 29,820.15 USDC for 10 WETH at 3,000 USDC per WETH: 0.5995% below the oracle value.
      oracleDeviation: expect.objectContaining({
        deviation: 5_995_000_000_000_000n,
      }),
    });
  });

  test('behavior: a position above LLTV − 0.5% delevers when the worst fill lowers its LTV', () => {
    const limits = computeDeleverLimits(
      deleverParams({
        quote: {
          mode: 'exactInput',
          sellAmount: WETH,
          buyAmount: 3_000n * USDC,
          minBuyAmount: 3_000n * USDC,
        },
        slippage: 0n,
        leverageData: makeLeverageData({
          collateral: 10n * WETH,
          debt: 25_740n * USDC,
        }),
      }),
    );

    expect(MathLib.wDivUp(25_740n * USDC, 30_000n * USDC)).toBeGreaterThan(
      getSafeLtv(wethUsdc.lltv),
    );
    expect(limits.maxLtv).toBe(
      getExecutionMaxLtv({
        ltv: MathLib.wDivUp(22_740n * USDC, 27_000n * USDC),
        cap: 858_000_000_000_000_000n,
      }),
    );
    expect(limits.minRepayAssets).toBe(3_000n * USDC);
  });

  test('behavior: repaying exactly the debt passes', () => {
    const limits = computeDeleverLimits(
      deleverParams({
        quote: {
          mode: 'exactInput',
          sellAmount: 10n * WETH,
          buyAmount: 30_000n * USDC,
          minBuyAmount: 30_000n * USDC,
        },
        slippage: 0n,
        leverageData: makeLeverageData({
          collateral: 30n * WETH,
          debt: 30_000n * USDC,
        }),
      }),
    );

    expect(limits.minRepayAssets).toBe(30_000n * USDC);
  });

  test('[INV-12] error: LeverageOraclePriceUnavailableError on a zero or missing oracle price, never an unlimited maxLtv', () => {
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount: 30_000n * USDC,
            minBuyAmount: 30_000n * USDC,
          },
          slippage: 0n,
          leverageData: makeLeverageData({
            collateral: 30n * WETH,
            debt: 30_000n * USDC,
            price: 0n,
          }),
        }),
      ),
    ).toThrow(LeverageOraclePriceUnavailableError);
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          leverageData: makeLeverageData({
            collateral: 30n * WETH,
            debt: 60_060n * USDC,
            price: null,
          }),
        }),
      ),
    ).toThrow(LeverageOraclePriceUnavailableError);
  });

  test('[INV-12] error: LeverageWorstFillLtvError when dust collateral is worth zero, never an unlimited maxLtv', () => {
    const params = deleverParams({
      quote: {
        mode: 'exactInput',
        sellAmount: 1n,
        buyAmount: 1n,
        minBuyAmount: 1n,
      },
      slippage: 0n,
      leverageData: makeLeverageData({
        collateral: 1n,
        debt: 1n,
        price: ORACLE_PRICE_SCALE - 1n,
      }),
    });
    expect(() => computeDeleverLimits(params)).toThrow(LeverageWorstFillLtvError);
  });

  test('error: RepaySharesExceedDebtError when repaying the full debt by assets would burn more shares than the position holds', () => {
    const leverageData = makeLeverageData({
      collateral: 30n * WETH,
      debt: 30_000n * USDC,
      extraTotalBorrowShares: 791_900_000n,
    });
    const debt = leverageData.position.borrowAssets;
    expect(debt).toBe(29_999_999_977n);
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount: debt,
            minBuyAmount: debt,
          },
          slippage: 0n,
          leverageData,
        }),
      ),
    ).toThrow(RepaySharesExceedDebtError);
  });

  test('error: LeverageWorstFillLtvError (maxLtv) when the worst fill raises the LTV', () => {
    const call = () =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount: 19_800n * USDC,
            minBuyAmount: 19_800n * USDC,
          },
          slippage: 0n,
        }),
      );

    expect(call).toThrow(LeverageWorstFillLtvError);
    expect(call).toThrow(expect.objectContaining({ check: 'maxLtv' }));
  });

  test('[INV-12] error: LeverageWorstFillLtvError (maxLtv) when the worst fill only fits the cap with the debt of the data block', () => {
    const leverageData = makeLeverageData({
      collateral: 30n * WETH,
      debt: 60_060n * USDC,
      marketParams: new MarketParams({
        ...wethUsdc,
        irm: '0x0000000000000000000000000000000000000006',
      }),
      rateAtTarget: 1_268_391_679n,
    });
    const debtNow = leverageData.position.accrueInterest(TIMESTAMP).borrowAssets;
    const debtAtDeadline = leverageData.position.accrueInterest(TIMESTAMP + 3_600n).borrowAssets;
    // Selling a third of the collateral keeps the LTV only if a third of the deadline debt is repaid.
    const repay = MathLib.mulDivUp(debtAtDeadline, 1n, 3n) - (debtAtDeadline - debtNow) / 2n;
    expect((debtNow - repay) * 3n).toBeLessThan(debtAtDeadline * 2n);
    const call = (buyAmount: bigint) =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount,
            minBuyAmount: buyAmount,
          },
          slippage: 0n,
          leverageData,
        }),
      );

    expect(() => call(repay)).toThrow(
      expect.objectContaining({
        name: 'LeverageWorstFillLtvError',
        check: 'maxLtv',
      }),
    );
    const limits = call(repay + debtAtDeadline - debtNow);
    expect(limits.minRepayAssets).toBe(repay + debtAtDeadline - debtNow);
  });

  test('error: LeverageWorstFillLtvError (health) when the mid-flow position is above LLTV', () => {
    const call = () =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: WETH,
            buyAmount: 2_000n * USDC,
            minBuyAmount: 2_000n * USDC,
          },
          slippage: 0n,
          leverageData: makeLeverageData({
            collateral: 10n * WETH,
            debt: 26_000n * USDC,
          }),
        }),
      );

    expect(call).toThrow(expect.objectContaining({ check: 'health' }));
  });

  test('error: LeverageWorstFillLtvError (health) when the worst fill lowers the LTV but stays above LLTV', () => {
    const call = () =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: WETH,
            buyAmount: 2_700n * USDC,
            minBuyAmount: 2_700n * USDC,
          },
          slippage: 0n,
          leverageData: makeLeverageData({
            collateral: 10n * WETH,
            debt: 26_000n * USDC,
          }),
        }),
      );

    expect(call).toThrow(LeverageWorstFillLtvError);
    expect(call).toThrow(expect.objectContaining({ check: 'health' }));
  });

  test('error: RepayExceedsDebtError when minRepayAssets exceeds the debt', () => {
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 10n * WETH,
            buyAmount: 30_000n * USDC + 1n,
            minBuyAmount: 30_000n * USDC + 1n,
          },
          slippage: 0n,
          leverageData: makeLeverageData({
            collateral: 30n * WETH,
            debt: 30_000n * USDC,
          }),
        }),
      ),
    ).toThrow(RepayExceedsDebtError);
  });

  test('error: WithdrawExceedsCollateralError when selling more than the collateral', () => {
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 30n * WETH + 1n,
            buyAmount: 29_970n * USDC,
            minBuyAmount: 29_820_150_000n,
          },
        }),
      ),
    ).toThrow(WithdrawExceedsCollateralError);
  });

  test('error: LeverageSlippageAboveLimitError above 10%, accepted at 10%', () => {
    const atMarketPrice = {
      mode: 'exactInput',
      sellAmount: 10n * WETH,
      buyAmount: 30_000n * USDC,
      minBuyAmount: 27_000n * USDC,
    } as const;
    expect(
      computeDeleverLimits(deleverParams({ quote: atMarketPrice, slippage: TEN_PCT }))
        .minRepayAssets,
    ).toBe(27_000n * USDC);
    expect(() => computeDeleverLimits(deleverParams({ slippage: TEN_PCT + 1n }))).toThrow(
      LeverageSlippageAboveLimitError,
    );
  });

  test('behavior: an exact-output quote signs its buyAmount and maxSellAmount, with the limits of the exact-input quote of the same worst fill', () => {
    const exactOutput = computeDeleverLimits(
      deleverParams({
        quote: {
          mode: 'exactOutput',
          maxSellAmount: 10n * WETH,
          buyAmount: 29_820_150_000n,
        },
      }),
    );

    expect(exactOutput.maxCollateralToSell).toBe(10n * WETH);
    expect(exactOutput.minRepayAssets).toBe(29_820_150_000n);
    expect(exactOutput.maxLtv).toBe(
      getExecutionMaxLtv({
        ltv: MathLib.wDivUp(60_060n * USDC - 29_820_150_000n, 60_000n * USDC),
        cap: MathLib.wDivUp(60_060n * USDC, 90_000n * USDC),
      }),
    );
    expect(exactOutput).toEqual(computeDeleverLimits(deleverParams()));
  });

  test("behavior: an exact-output quote's maxSellAmount is the cap as is, never checked against an estimate", () => {
    // 0x's maxSellAmount already carries the slippage (0.567% above the estimate on a recorded mainnet quote), so a
    // cap well above the estimate still signs as quoted.
    expect(
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactOutput',
            maxSellAmount: 11n * WETH,
            buyAmount: 29_820_150_000n,
          },
        }),
      ).maxCollateralToSell,
    ).toBe(11n * WETH);
  });

  test('error: RepayExceedsDebtError when an exact-output quote buys more than the debt', () => {
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode: 'exactOutput',
            maxSellAmount: 10n * WETH,
            buyAmount: 60_061n * USDC,
          },
        }),
      ),
    ).toThrow(RepayExceedsDebtError);
  });

  test.each(['exactBoth', 42])('error: unrecognized quote mode %s', (mode) => {
    expect(() =>
      computeDeleverLimits(
        deleverParams({
          quote: {
            mode,
            maxSellAmount: 10n * WETH,
            buyAmount: 29_970n * USDC,
          } as unknown as DeleverLimitsParams['quote'],
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteInvalidModeError,
        actual: mode,
      }),
    );
  });
});

describe('computeCloseLimits', () => {
  test('default: keep-collateral lifecycle vector', () => {
    expect(computeCloseLimits(closeParams())).toEqual({
      maxCollateralIn: 100_734_165n * 10n ** 11n,
      minLoanOut: 30_100n * USDC,
      deadline: TIMESTAMP + 3_600n,
      // 30,100 USDC for at most 10.0734165 WETH (30,220.2495 USDC at the oracle): 120.2495 / 30,220.2495, rounded up.
      oracleDeviation: expect.objectContaining({
        deviation: 3_979_103_481_591_044n,
      }),
    });
  });

  test('error: LeverageCloseFloorBelowDebtPlusBufferError when the buy amount clears the debt but not the interest buffer, as blueClose refuses', () => {
    const leverageData = makeLeverageData({
      collateral: 20n * WETH,
      debt: 59_000n * USDC,
      borrowRate: 1_268_391_679n,
    });
    const debt = leverageData.position.borrowAssets;
    const interestBuffer = computeCloseInterestBuffer(leverageData);
    expect(interestBuffer).toBeGreaterThan(1n);
    const call = (buyAmount: bigint) =>
      computeCloseLimits(
        closeParams({
          quote: { mode: 'exactOutput', maxSellAmount: 20n * WETH, buyAmount },
          slippage: 0n,
          leverageData,
        }),
      );

    expect(() => call(debt + interestBuffer - 1n)).toThrow(
      expect.objectContaining({
        name: 'LeverageCloseFloorBelowDebtPlusBufferError',
        debt,
        interestBuffer,
      }),
    );
    expect(call(debt + interestBuffer).minLoanOut).toBe(debt + interestBuffer);
  });

  test('error: LeverageCloseFloorBelowDebtPlusBufferError when a keep-collateral buy equals the debt, below the debt plus the interest buffer', () => {
    expect(() =>
      computeCloseLimits(
        closeParams({
          leverageData: makeLeverageData({
            collateral: 20n * WETH,
            debt: 30_100n * USDC,
          }),
        }),
      ),
    ).toThrow(LeverageCloseFloorBelowDebtPlusBufferError);
  });

  test('error: LeverageCloseInputExceedsCollateralError when the cap exceeds the collateral, accepted at equality', () => {
    const quote = {
      mode: 'exactOutput',
      maxSellAmount: 10n * WETH,
      buyAmount: 30_100n * USDC,
    } as const;
    expect(
      computeCloseLimits(
        closeParams({
          quote,
          slippage: 0n,
          leverageData: makeLeverageData({
            collateral: 10n * WETH,
            debt: 30_000n * USDC,
          }),
        }),
      ).maxCollateralIn,
    ).toBe(10n * WETH);
    expect(() =>
      computeCloseLimits(
        closeParams({
          quote,
          slippage: 0n,
          leverageData: makeLeverageData({
            collateral: 10n * WETH - 1n,
            debt: 30_000n * USDC,
          }),
        }),
      ),
    ).toThrow(LeverageCloseInputExceedsCollateralError);
  });

  test('error: LeverageOraclePriceUnavailableError without a market oracle price or with a zero one', () => {
    for (const price of [null, 0n]) {
      expect(() =>
        computeCloseLimits(
          closeParams({
            leverageData: makeLeverageData({
              collateral: 20n * WETH,
              debt: 30_090n * USDC,
              price,
            }),
          }),
        ),
      ).toThrow(LeverageOraclePriceUnavailableError);
    }
  });

  test('error: LeverageCloseFloorBelowDebtPlusBufferError when the floor clears the stored debt but not the debt accrued to the data block', () => {
    const leverageData = makeLeverageData({
      collateral: 20n * WETH,
      debt: 30_090n * USDC,
      marketParams: new MarketParams({
        ...wethUsdc,
        irm: '0x0000000000000000000000000000000000000006',
      }),
      lastUpdate: TIMESTAMP - 30n * 86_400n,
      rateAtTarget: 1_268_391_679n,
    });
    const accruedDebt = leverageData.position.accrueInterest(TIMESTAMP).borrowAssets;
    expect(accruedDebt).toBeGreaterThan(leverageData.position.borrowAssets + 1n);
    const quote = (buyAmount: bigint) =>
      closeParams({
        quote: {
          mode: 'exactOutput',
          maxSellAmount: 100_233n * 10n ** 14n,
          buyAmount,
        },
        leverageData,
      });
    expect(() => computeCloseLimits(quote(leverageData.position.borrowAssets + 1n))).toThrow(
      LeverageCloseFloorBelowDebtPlusBufferError,
    );
    expect(() => computeCloseLimits(quote(accruedDebt))).toThrow(
      LeverageCloseFloorBelowDebtPlusBufferError,
    );
    expect(computeCloseLimits(quote(accruedDebt + 1n)).minLoanOut).toBe(accruedDebt + 1n);
  });

  test('error: InputExceedsMaxError when the output floor exceeds uint256', () => {
    const huge = 2n ** 256n;
    expect(() =>
      computeCloseLimits(
        closeParams({
          quote: { mode: 'exactOutput', maxSellAmount: 1n, buyAmount: huge },
          leverageData: makeLeverageData({
            collateral: 20n * WETH,
            debt: 30_090n * USDC,
            price: huge * ORACLE_PRICE_SCALE,
          }),
        }),
      ),
    ).toThrow(InputExceedsMaxError);
  });

  test('behavior: an extreme borrowRate yields a buffer above uint256 and the Close refuses its floor with InputExceedsMaxError', () => {
    const debt = 100_000_000n * USDC;
    const borrowRate = MathLib.MAX_UINT_256;
    const leverageData = makeLeverageData({
      collateral: 100_000n * WETH,
      debt,
      borrowRate,
    });
    const buffer = computeCloseInterestBuffer(leverageData);

    expect(buffer).toBe(MathLib.mulDivUp(debt, borrowRate * 3_600n * 4n, MathLib.WAD));
    expect(buffer).toBeGreaterThan(MathLib.MAX_UINT_256);
    expect(() =>
      computeCloseLimits(
        closeParams({
          quote: {
            mode: 'exactOutput',
            maxSellAmount: 100_000n * WETH,
            buyAmount: debt + buffer,
          },
          leverageData,
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        constructor: InputExceedsMaxError,
        field: 'minLoanOut',
      }),
    );
  });

  test('error: NonPositiveInputError without debt', () => {
    expect(() =>
      computeCloseLimits(
        closeParams({
          leverageData: makeLeverageData({ collateral: 20n * WETH, debt: 0n }),
        }),
      ),
    ).toThrow(NonPositiveInputError);
  });

  test('error: ZeroExQuoteTypeMismatchError on an exact-input quote', () => {
    expect(() =>
      computeCloseLimits(
        closeParams({
          quote: {
            mode: 'exactInput',
            sellAmount: 20n * WETH,
            buyAmount: 59_940n * USDC,
            minBuyAmount: 59_940n * USDC,
          },
        }),
      ),
    ).toThrow(ZeroExQuoteTypeMismatchError);
  });

  test('behavior: exactly 10% slippage is accepted', () => {
    expect(computeCloseLimits(closeParams({ slippage: TEN_PCT })).maxCollateralIn).toBe(
      100_734_165n * 10n ** 11n,
    );
  });

  test('error: LeverageSlippageAboveLimitError above 10%', () => {
    expect(() => computeCloseLimits(closeParams({ slippage: TEN_PCT + 1n }))).toThrow(
      LeverageSlippageAboveLimitError,
    );
  });
});

describe('computeCloseInterestBuffer', () => {
  test('error: InvalidBigIntInputError when the data block timestamp is missing', () => {
    const leverageData = makeLeverageData({
      collateral: 20n * WETH,
      debt: 30_090n * USDC,
    });
    expect(() =>
      computeCloseInterestBuffer({
        ...leverageData,
        block: {
          ...leverageData.block,
          timestamp: undefined as unknown as bigint,
        },
      }),
    ).toThrow(
      expect.objectContaining({
        name: 'InvalidBigIntInputError',
        field: 'leverageData.block.timestamp',
      }),
    );
  });

  test('error: InvalidBigIntInputError when a position with debt carries a malformed borrow rate', () => {
    const leverageData = makeLeverageData({
      collateral: 20n * WETH,
      debt: 30_090n * USDC,
    });
    for (const borrowRate of [undefined, '1000000001']) {
      expect(() =>
        computeCloseInterestBuffer({
          ...leverageData,
          borrowRate: borrowRate as unknown as bigint,
        }),
      ).toThrow(InvalidBigIntInputError);
    }
  });

  test('error: NegativeInputError on a negative borrow rate, instead of a one-unit buffer', () => {
    const leverageData = makeLeverageData({
      collateral: 20n * WETH,
      debt: 30_090n * USDC,
    });
    expect(() => computeCloseInterestBuffer({ ...leverageData, borrowRate: -1n })).toThrow(
      new NegativeInputError('leverageData.borrowRate', -1n),
    );
  });

  test('behavior: at a zero borrow rate, debt + buffer clears the keep-collateral floor', () => {
    const leverageData = makeLeverageData({
      collateral: 20n * WETH,
      debt: 30_090n * USDC,
    });
    const buffer = computeCloseInterestBuffer(leverageData);
    expect(buffer).toBe(1n);
    const buyAmount = leverageData.position.borrowAssets + buffer;
    expect(
      computeCloseLimits(
        closeParams({
          quote: {
            mode: 'exactOutput',
            maxSellAmount: 100_233n * 10n ** 14n,
            buyAmount,
          },
          leverageData,
        }),
      ).minLoanOut,
    ).toBe(buyAmount);
  });

  test('default: debt × rate × 1 hour × 4, rounded up', () => {
    const leverageData = makeLeverageData({
      collateral: 20n * WETH,
      debt: 30_090n * USDC,
      borrowRate: 1_000_000_001n,
    });

    expect(computeCloseInterestBuffer(leverageData)).toBe(
      MathLib.mulDivUp(30_090n * USDC, 1_000_000_001n * 14_400n, MathLib.WAD),
    );
    expect(computeCloseInterestBuffer(leverageData)).toBe(433_297n);
  });

  test('behavior: zero without debt', () => {
    expect(
      computeCloseInterestBuffer(
        makeLeverageData({
          collateral: WETH,
          debt: 0n,
          borrowRate: 1_000_000_000n,
        }),
      ),
    ).toBe(0n);
  });
});

describe('leverage limit inputs', () => {
  test('behavior: callers pass only intent, quote, slippage and leverageData', () => {
    expectTypeOf<keyof LeverLimitsParams>().toEqualTypeOf<
      'intent' | 'quote' | 'slippage' | 'leverageData' | 'penaltyAssets'
    >();
    expectTypeOf<keyof LeverLimitsParams['intent']>().toEqualTypeOf<
      'collateralAssets' | 'loanAssets'
    >();
    expectTypeOf<keyof DeleverLimitsParams>().toEqualTypeOf<
      'quote' | 'slippage' | 'leverageData'
    >();
    expectTypeOf<keyof CloseLimitsParams>().toEqualTypeOf<'quote' | 'slippage' | 'leverageData'>();
  });
});

describe('[MOR-898] leverage limit coverage edges', () => {
  test('[INV-12] error: LeverageWorstFillLtvError with an unbounded LTV when the bought collateral is worth zero at the oracle price', () => {
    const error = (() => {
      try {
        computeLeverLimits(
          leverParams({
            leverageData: makeLeverageData({
              collateral: 0n,
              debt: 0n,
              price: 1n,
            }),
          }),
        );
      } catch (caught) {
        return caught;
      }
    })();

    expect(error).toBeInstanceOf(LeverageWorstFillLtvError);
    expect(error).toMatchObject({
      check: 'health',
      ltv: MathLib.MAX_UINT_256,
    });
  });

  test('[INV-04] error: InvalidBigIntInputError when a limits caller passes a number slippage, before any bigint arithmetic', () => {
    expect(() => computeLeverLimits(leverParams({ slippage: 1 as unknown as bigint }))).toThrow(
      expect.objectContaining({
        constructor: InvalidBigIntInputError,
        field: 'slippage',
      }),
    );
  });

  test.each([0n, -1n])(
    'error: NonPositiveInputError on a quote sell cap of %s, so a Lever never signs a zero or negative swap cap',
    (maxSellAmount) => {
      expect(() =>
        computeLeverLimits(
          leverParams({
            quote: {
              mode: 'exactOutput',
              maxSellAmount,
              buyAmount: 20n * WETH,
            },
          }),
        ),
      ).toThrow(
        expect.objectContaining({
          constructor: NonPositiveInputError,
          field: 'quote.maxSellAmount',
        }),
      );
    },
  );

  test("behavior: the Close interest buffer covers the debt the position accrues by the deadline, even at four times the data block's rate", () => {
    const debt = 30_090n * USDC;
    const rateAtTarget = 1_268_391_679n;
    const atRate = (rate: bigint) =>
      makeLeverageData({ collateral: 20n * WETH, debt, rateAtTarget: rate });
    const leverageData = atRate(rateAtTarget);
    const borrowRate = leverageData.position.market.getEndBorrowRate(TIMESTAMP);
    expect(borrowRate).toBeGreaterThan(0n);
    const buffer = computeCloseInterestBuffer({ ...leverageData, borrowRate });
    const deadline = leverageDeadline(leverageData);
    const accruedBy = (data: LeverageLimitsData) =>
      data.position.accrueInterest(deadline).borrowAssets -
      data.position.accrueInterest(TIMESTAMP).borrowAssets;

    expect(accruedBy(leverageData)).toBeGreaterThan(0n);
    expect(accruedBy(leverageData) * 4n).toBeLessThanOrEqual(buffer + 4n);
    expect(accruedBy(atRate(rateAtTarget * 4n))).toBeLessThanOrEqual(buffer);
  });
});

describe('leverage limit boundary edges', () => {
  test('behavior: an oracle price at the uint256 maximum yields bounded deviations for Lever and Delever', () => {
    const at = (operation: 'lever' | 'delever') =>
      computeLeverageOracleDeviation(
        operation === 'lever'
          ? {
              operation,
              limits: { minCollateralToBuy: 1n, maxSwapIn: 1n },
              oraclePrice: MathLib.MAX_UINT_256,
            }
          : {
              operation,
              limits: { maxCollateralToSell: 1n, minRepayAssets: 1n },
              oraclePrice: MathLib.MAX_UINT_256,
            },
      );

    expect(at('lever')).toEqual({
      worstPrice: ORACLE_PRICE_SCALE,
      oraclePrice: MathLib.MAX_UINT_256,
      deviation: -(MathLib.WAD - 1n),
    });
    expect(at('delever').deviation).toBe(MathLib.WAD);
  });

  test('error: LeverageWorstFillLtvError (maxLtv) on any Lever borrow when the LLTV is 1 wei, so the safe LTV rounds to 0', () => {
    const marketParams = new MarketParams({ ...wethUsdc, lltv: 1n });

    expect(() =>
      computeLeverLimits(
        leverParams({
          leverageData: makeLeverageData({
            collateral: 0n,
            debt: 0n,
            price: ORACLE_PRICE_SCALE,
            marketParams,
          }),
          slippage: 0n,
          quote: {
            mode: 'exactOutput',
            maxSellAmount: WETH,
            buyAmount: WETH,
          },
          intent: {
            collateralAssets: 2n * 10n ** 18n * WETH,
            loanAssets: 0n,
          },
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        name: 'LeverageWorstFillLtvError',
        check: 'maxLtv',
        maxLtv: 0n,
      }),
    );
  });

  test('behavior: deposited loan assets equal to the swap cap plus the penalty leave no borrow', () => {
    const limits = computeLeverLimits(
      leverParams({
        intent: {
          collateralAssets: 10n * WETH,
          loanAssets: 60_360_300_000n + 20n * USDC,
        },
        penaltyAssets: 20n * USDC,
      }),
    );

    expect(limits.maxSwapIn).toBe(60_360_300_000n);
    expect(limits.maxBorrowAssets).toBe(0n);
  });

  test('behavior: a Lever with no collateral of its own holds only the bought collateral', () => {
    const limits = computeLeverLimits(
      leverParams({
        intent: { collateralAssets: 0n, loanAssets: 30_000n * USDC },
      }),
    );

    expect(limits.minCollateralToBuy).toBe(20n * WETH);
    expect(limits.maxBorrowAssets).toBe(30_360_300_000n);
  });

  test('behavior: Delever worst-fill LTV exactly at the LTV of doing nothing passes, one wei less repaid refuses', () => {
    const leverageData = makeLeverageData({
      collateral: 100n * WETH,
      debt: 50n * WETH,
      price: ORACLE_PRICE_SCALE,
    });
    const at = (repay: bigint) =>
      computeDeleverLimits({
        quote: {
          mode: 'exactInput',
          sellAmount: 10n * WETH,
          buyAmount: repay,
          minBuyAmount: repay,
        },
        slippage: 0n,
        leverageData,
      });

    expect(at(5n * WETH).maxLtv).toBe(
      getExecutionMaxLtv({ ltv: MathLib.WAD / 2n, cap: MathLib.WAD / 2n }),
    );
    expect(() => at(5n * WETH - 1n)).toThrow(
      expect.objectContaining({
        name: 'LeverageWorstFillLtvError',
        check: 'maxLtv',
        maxLtv: MathLib.WAD / 2n,
      }),
    );
  });

  test("behavior: Delever on a 6-decimal collateral and 18-decimal loan market reports the fill's deviation", () => {
    const usdcWeth = new MarketParams({
      ...wethUsdc,
      loanToken: wethUsdc.collateralToken,
      collateralToken: wethUsdc.loanToken,
    });
    // 1/3,000 WETH per USDC, Morpho oracle scale.
    const price = (WETH * ORACLE_PRICE_SCALE) / (3_000n * USDC);
    const limits = computeDeleverLimits({
      quote: {
        mode: 'exactInput',
        sellAmount: 3_000n * USDC,
        buyAmount: (WETH * 99n) / 100n,
        minBuyAmount: (WETH * 99n) / 100n,
      },
      slippage: 0n,
      leverageData: makeLeverageData({
        collateral: 30_000n * USDC,
        debt: 5n * WETH,
        price,
        marketParams: usdcWeth,
      }),
    });

    expect(limits.maxCollateralToSell).toBe(3_000n * USDC);
    expect(limits.minRepayAssets).toBe((WETH * 99n) / 100n);
    expect(limits.oracleDeviation.deviation).toBeGreaterThanOrEqual(ONE_PCT);
    expect(limits.oracleDeviation.deviation).toBeLessThanOrEqual(ONE_PCT + 1_000n);
  });

  test('behavior: Delever at an oracle price at the uint256 maximum builds with the smallest maxLtv', () => {
    const leverageData = makeLeverageData({
      collateral: 30n * WETH,
      debt: 60_060n * USDC,
      price: MathLib.MAX_UINT_256,
    });
    const limits = computeDeleverLimits(deleverParams({ leverageData }));

    expect(limits.maxLtv).toBe(getExecutionMaxLtv({ ltv: 1n, cap: 1n }));
    expect(limits.maxLtv).toBe(2n);
    expect(limits.oracleDeviation.deviation).toBe(MathLib.WAD);
  });

  test('error: LeverageWorstFillLtvError with an unbounded LTV on a Delever at an oracle price of 1', () => {
    const leverageData = makeLeverageData({
      collateral: 30n * WETH,
      debt: 60_060n * USDC,
      price: 1n,
    });

    expect(() => computeDeleverLimits(deleverParams({ leverageData }))).toThrow(
      expect.objectContaining({
        name: 'LeverageWorstFillLtvError',
        ltv: MathLib.MAX_UINT_256,
      }),
    );
  });

  test("behavior: a Close at zero slippage signs the quote's amounts as is", () => {
    const limits = computeCloseLimits(closeParams({ slippage: 0n }));

    expect(limits.maxCollateralIn).toBe(100_734_165n * 10n ** 11n);
    expect(limits.minLoanOut).toBe(30_100n * USDC);
  });

  test("behavior: a Close on an 8-decimal WBTC and 6-decimal USDC market signs the quote's amounts", () => {
    const wbtcUsdc = new MarketParams({
      ...wethUsdc,
      collateralToken: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599',
    });
    // 60,000 USDC per WBTC, Morpho oracle scale.
    const price = (60_000n * USDC * ORACLE_PRICE_SCALE) / 10n ** 8n;
    const limits = computeCloseLimits({
      quote: {
        mode: 'exactOutput',
        maxSellAmount: 50_500_000n,
        buyAmount: 30_100n * USDC,
      },
      slippage: SLIPPAGE,
      leverageData: makeLeverageData({
        collateral: 10n ** 8n,
        debt: 30_000n * USDC,
        price,
        marketParams: wbtcUsdc,
      }),
    });

    expect(limits).toMatchObject({
      maxCollateralIn: 50_500_000n,
      minLoanOut: 30_100n * USDC,
      deadline: TIMESTAMP + 3_600n,
    });
    // 30,300 USDC of WBTC sold at the cap for 30,100 USDC: about 0.66% below the oracle value.
    expect(limits.oracleDeviation.deviation).toBeGreaterThan(0n);
    expect(limits.oracleDeviation.deviation).toBeLessThan(ONE_PCT);
  });
});

describe('[INV-12] computeDeleverLimits maxLtv below the LLTV', () => {
  const { lltv } = wethUsdc;
  // One loan unit per collateral unit, both with 18 decimals: a position's LTV is its debt over its collateral.
  const UNIT = 10n ** 18n;
  const collateral = 1_000_000n * UNIT;
  /** Bundle `requireMaxLtv`: `borrowed <= collateral.mulDivDown(price, 1e36).mulDivDown(maxLtv, 1e18)`. */
  const bundleMaxBorrow = (value: bigint, maxLtv: bigint) =>
    MathLib.mulDivDown(value, maxLtv, MathLib.WAD);
  /** Selling `sold` for exactly `sold`, as an exact-input or an exact-output quote, from a position of `debt`. */
  const limitsOf = (params: {
    readonly debt: bigint;
    readonly sold: bigint;
    readonly mode?: 'exactInput' | 'exactOutput';
  }) =>
    computeDeleverLimits({
      quote:
        params.mode === 'exactOutput'
          ? { mode: 'exactOutput', maxSellAmount: params.sold, buyAmount: params.sold }
          : {
              mode: 'exactInput',
              sellAmount: params.sold,
              buyAmount: params.sold,
              minBuyAmount: params.sold,
            },
      slippage: 0n,
      leverageData: makeLeverageData({
        collateral,
        debt: params.debt,
        price: ORACLE_PRICE_SCALE,
      }),
    });
  /** The rule before the LLTV bound: the worst fill's LTV over the execution buffer, under the LTV of doing nothing. */
  const unboundedMaxLtv = ({ debt, sold }: { readonly debt: bigint; readonly sold: bigint }) =>
    getExecutionMaxLtv({
      ltv: MathLib.wDivUp(debt - sold, collateral - sold),
      cap: MathLib.wDivUp(debt, collateral),
    });

  test('default: the margin under the LLTV is 1 wei', () => {
    expect(LEVERAGE_DELEVER_MAX_LTV_MARGIN).toBe(1n);
  });

  test.each(['exactInput', 'exactOutput'] as const)(
    'behavior: an %s Delever of 0.1% of the collateral at 85.828% LTV on an 86% LLTV signs 1 wei below the LLTV, where the unbounded rule gives 86.04%',
    (mode) => {
      const position = { debt: 858_280n * UNIT, sold: 1_000n * UNIT };
      expect(MathLib.wDivUp(position.debt, collateral)).toBe(858_280_000_000_000_000n);
      expect(unboundedMaxLtv(position)).toBe(860_431_077_694_235_589n);
      expect(limitsOf({ ...position, mode }).maxLtv).toBe(859_999_999_999_999_999n);
    },
  );

  test.each(['exactInput', 'exactOutput'] as const)(
    'behavior: an %s Delever far from the LLTV signs the unbounded rule unchanged',
    (mode) => {
      const position = { debt: 600_000n * UNIT, sold: 1_000n * UNIT };
      const { maxLtv } = limitsOf({ ...position, mode });
      expect(maxLtv).toBe(unboundedMaxLtv(position));
      expect(maxLtv).toBe(601_503_759_398_496_241n);
    },
  );

  test('behavior: the unbounded rule is kept when it gives exactly LLTV − 1, and lowered by 1 wei when it gives exactly the LLTV', () => {
    // LTV of doing nothing d with ceil(d / (1 − 0.25%)) = LLTV − 1, then the next representable LTV, which gives the LLTV.
    const atCap = { debt: 857_849_999_999_999_999n * 1_000_000n, sold: 1_000n * UNIT };
    const pastCap = { debt: 857_850_000_000_000_000n * 1_000_000n, sold: 1_000n * UNIT };
    expect(unboundedMaxLtv(atCap)).toBe(lltv - 1n);
    expect(limitsOf(atCap).maxLtv).toBe(lltv - 1n);
    expect(unboundedMaxLtv(pastCap)).toBe(lltv);
    expect(limitsOf(pastCap).maxLtv).toBe(lltv - 1n);
  });

  test.each(['exactInput', 'exactOutput'] as const)(
    'behavior: an %s Delever of a position above the LLTV still builds when its worst fill ends healthy, and signs 1 wei below the LLTV',
    (mode) => {
      // 86.01% LTV, past the 86% LLTV; the worst fill ends at about 85.996%.
      const position = { debt: 860_100n * UNIT, sold: 1_000n * UNIT };
      expect(MathLib.wDivUp(position.debt, collateral)).toBeGreaterThan(lltv);
      expect(unboundedMaxLtv(position)).toBeGreaterThan(lltv);
      expect(limitsOf({ ...position, mode }).maxLtv).toBe(lltv - 1n);
    },
  );

  test('behavior: a worst fill exactly at the LLTV still builds and signs LLTV − 1, which the bundle refuses for that fill alone', () => {
    // 86.014% LTV; selling 1,000 for 1,000 leaves a debt of 859,140 on a collateral worth 999,000: exactly 86%.
    const sold = 1_000n * UNIT;
    const debt = 860_140n * UNIT;
    const value = collateral - sold;
    const worstDebt = debt - sold;
    expect(MathLib.wDivUp(worstDebt, value)).toBe(lltv);
    const { maxLtv } = limitsOf({ debt, sold });
    expect(maxLtv).toBe(lltv - 1n);
    // Blue's health check accepts the worst fill; the bundle's check at LLTV − 1 is 999,000 wei of debt short of it,
    // the collateral value over 1e18.
    expect(worstDebt).toBe(MathLib.wMulDown(value, lltv));
    expect(bundleMaxBorrow(value, maxLtv)).toBe(worstDebt - 999_000n);
    expect(value / MathLib.WAD).toBe(999_000n);
    // A fill that repays 999,000 wei more passes the bundle's check, and one wei less than that does not.
    expect(worstDebt - 999_000n).toBeLessThanOrEqual(bundleMaxBorrow(value, maxLtv));
    expect(worstDebt - 999_000n + 1n).toBeGreaterThan(bundleMaxBorrow(value, maxLtv));
    // One wei of debt less at the start and the worst fill's LTV is below the LLTV after rounding up.
    expect(limitsOf({ debt: debt - 1n, sold }).maxLtv).toBe(lltv - 1n);
  });

  test('error: LeverageWorstFillLtvError when the worst fill ends 1 wei of debt past the LLTV, as before the bound', () => {
    expect(() => limitsOf({ debt: 860_140n * UNIT + 1n, sold: 1_000n * UNIT })).toThrow(
      LeverageWorstFillLtvError,
    );
  });

  test('error: LeverageWorstFillLtvError when the worst fill of a position near the LLTV raises its LTV', () => {
    // Selling 1,000 for 800 from 85.9% LTV ends at about 85.906%.
    expect(() =>
      computeDeleverLimits({
        quote: {
          mode: 'exactInput',
          sellAmount: 1_000n * UNIT,
          buyAmount: 800n * UNIT,
          minBuyAmount: 800n * UNIT,
        },
        slippage: 0n,
        leverageData: makeLeverageData({
          collateral,
          debt: 859_000n * UNIT,
          price: ORACLE_PRICE_SCALE,
        }),
      }),
    ).toThrow(LeverageWorstFillLtvError);
  });
});
