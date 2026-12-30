import { fc, test } from '@fast-check/vitest';
import { AccrualPosition, MarketParams, MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { maxUint256, zeroAddress } from 'viem';
import { assert, describe, expect } from 'vitest';

import { LeverageOraclePriceDeviationError, LeverageWorstFillLtvError } from '../../types/index.js';
import { LEVERAGE_MAX_ORACLE_DEVIATION } from '../constant.js';
import { getExecutionMaxLtv, getSafeLtv } from '../ltv.js';
import {
  computeCloseLimits,
  computeDeleverLimits,
  computeLeverageOracleDeviation,
  computeLeverLimits,
  type LeverageLimitsData,
} from './limits.js';

// bundles 9fc07a3 ZeroExLeverageBundlesV1.sol: swap enforces spent <= maxSpent and
// received >= minReceived on balance deltas (Z:399-424); requireMaxLtv enforces
// borrowed(up) <= collateral.mulDivDown(price, 1e36).mulDivDown(maxLtv, 1e18) and is skipped for
// maxLtv = type(uint256).max (Z:376-397).

const TIMESTAMP = 1_800_000_000n;
const BPS = 10_000n;
const { WAD } = MathLib;

const scenario = fc
  .record({
    collateralDecimals: fc.constantFrom(6n, 8n, 18n),
    loanDecimals: fc.constantFrom(6n, 8n, 18n),
    priceUnits: fc.bigInt({ min: 1n, max: 1_000_000n }),
    oracleBps: fc.bigInt({ min: 5_000n, max: 15_000n }),
    otherOracleBps: fc.bigInt({ min: 5_000n, max: 15_000n }),
    quoteBps: fc.bigInt({ min: 9_500n, max: 10_500n }),
    lltv: fc.constantFrom(
      385_000_000_000_000_000n,
      625_000_000_000_000_000n,
      770_000_000_000_000_000n,
      860_000_000_000_000_000n,
      945_000_000_000_000_000n,
      965_000_000_000_000_000n,
      980_000_000_000_000_000n,
    ),
    collateralUnits: fc.bigInt({ min: 1n, max: 10_000n }),
    slippageBps: fc.bigInt({ min: 0n, max: 100n }),
    rateAtTarget: fc.constantFrom(0n, 1_268_391_679n, 31_709_791_983n),
  })
  .map((s) => {
    const collateralUnit = 10n ** s.collateralDecimals;
    const loanUnit = 10n ** s.loanDecimals;
    const fairPrice = (s.priceUnits * loanUnit * ORACLE_PRICE_SCALE) / collateralUnit;
    const collateralAmount = s.collateralUnits * collateralUnit;
    const fairLoan = (collateralAmount * fairPrice) / ORACLE_PRICE_SCALE;
    return {
      lltv: s.lltv,
      collateralAmount,
      loanAmount: MathLib.max((fairLoan * s.quoteBps) / BPS, 1n),
      oraclePrice: (fairPrice * s.oracleBps) / BPS,
      otherOraclePrice: (fairPrice * s.otherOracleBps) / BPS,
      slippage: (s.slippageBps * WAD) / BPS,
      rateAtTarget: s.rateAtTarget,
    };
  });

type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;

// 0x's floor at the scenario's whole-bps slippage, at least one unit as 0x never quotes zero.
const minBuyAmount = (s: Scenario) =>
  MathLib.max(MathLib.wMulDown(s.loanAmount, WAD - s.slippage), 1n);

const makeLeverageData = (params: {
  readonly lltv: bigint;
  readonly price: bigint;
  readonly collateral: bigint;
  readonly debt: bigint;
  readonly rateAtTarget?: bigint;
}): LeverageLimitsData => {
  const totalBorrowAssets = params.debt + 1n;
  return {
    block: { timestamp: TIMESTAMP },
    borrowRate: 0n,
    position: new AccrualPosition(
      {
        user: '0x0000000000000000000000000000000000000002',
        supplyShares: 0n,
        borrowShares: params.debt * 1_000_000n,
        collateral: params.collateral,
      },
      {
        params: new MarketParams({
          loanToken: '0x0000000000000000000000000000000000000003',
          collateralToken: '0x0000000000000000000000000000000000000004',
          oracle: '0x0000000000000000000000000000000000000005',
          irm: params.rateAtTarget ? '0x0000000000000000000000000000000000000006' : zeroAddress,
          lltv: params.lltv,
        }),
        totalSupplyAssets: totalBorrowAssets * 2n,
        totalSupplyShares: totalBorrowAssets * 2_000_000n,
        totalBorrowAssets,
        totalBorrowShares: totalBorrowAssets * 1_000_000n,
        lastUpdate: TIMESTAMP,
        fee: 0n,
        rateAtTarget: params.rateAtTarget || undefined,
        price: params.price,
      },
    ),
  };
};

const attempt = <T>(fn: () => T) => {
  try {
    return { ok: true as const, value: fn() };
  } catch (error) {
    return { ok: false as const, error };
  }
};

const lever = (s: Scenario, price: bigint) =>
  attempt(() =>
    computeLeverLimits({
      intent: { collateralAssets: s.collateralAmount, loanAssets: 0n },
      quote: {
        mode: 'exactOutput',
        maxSellAmount: s.loanAmount,
        buyAmount: s.collateralAmount,
      },
      slippage: s.slippage,
      leverageData: makeLeverageData({
        lltv: s.lltv,
        price,
        collateral: s.collateralAmount * 1_000n,
        debt: 0n,
      }),
      penaltyAssets: 0n,
    }),
  );

const delever = (s: Scenario, price: bigint) => {
  const collateral = s.collateralAmount * 4n;
  const maxBorrow = MathLib.wMulDown(
    MathLib.mulDivDown(collateral, price, ORACLE_PRICE_SCALE),
    s.lltv,
  );
  const leverageData = makeLeverageData({
    lltv: s.lltv,
    price,
    collateral,
    debt: maxBorrow / 2n + s.loanAmount,
    rateAtTarget: s.rateAtTarget,
  });
  return {
    leverageData,
    result: attempt(() =>
      computeDeleverLimits({
        quote: {
          mode: 'exactInput',
          sellAmount: s.collateralAmount,
          buyAmount: s.loanAmount,
          minBuyAmount: minBuyAmount(s),
        },
        slippage: s.slippage,
        leverageData,
      }),
    ),
  };
};

const close = (s: Scenario, price: bigint) => {
  const maxCollateralIn = s.collateralAmount;
  const minLoanOut = s.loanAmount;
  const result = attempt(() =>
    computeCloseLimits({
      quote: {
        mode: 'exactOutput',
        maxSellAmount: s.collateralAmount,
        buyAmount: s.loanAmount,
      },
      slippage: s.slippage,
      leverageData: makeLeverageData({
        lltv: s.lltv,
        price,
        collateral: s.collateralAmount * 2n,
        debt: minLoanOut / 2n,
      }),
    }),
  );
  return { maxCollateralIn, minLoanOut, result };
};

describe('[INV-12] Leverage maxLtv', () => {
  test.prop([scenario], { numRuns: 1_000 })(
    'behavior: Lever signs at most the safe LTV over the execution buffer, never uint256 max, and its worst fill passes the safe LTV',
    (s) => {
      const result = lever(s, s.oraclePrice);
      if (!result.ok) {
        expect(
          result.error instanceof LeverageWorstFillLtvError ||
            result.error instanceof LeverageOraclePriceDeviationError,
        ).toBe(true);
        return;
      }
      const { maxLtv, maxBorrowAssets, minCollateralToBuy } = result.value;
      const safeLtv = getSafeLtv(s.lltv);
      expect(maxLtv).toBeLessThanOrEqual(getExecutionMaxLtv({ ltv: safeLtv, cap: safeLtv }));
      expect(maxLtv).not.toBe(maxUint256);
      const value = MathLib.mulDivDown(
        s.collateralAmount * 1_002n,
        s.oraclePrice,
        ORACLE_PRICE_SCALE,
      );
      expect(minCollateralToBuy).toBe(s.collateralAmount);
      expect(maxBorrowAssets).toBeLessThanOrEqual(MathLib.wMulDown(value, safeLtv));
      expect(maxBorrowAssets).toBeLessThanOrEqual(MathLib.wMulDown(value, maxLtv));
    },
  );

  test.prop([scenario], { numRuns: 1_000 })(
    'behavior: Delever signs at most its LTV at the deadline over the execution buffer, never uint256 max, and never raises the LTV',
    (s) => {
      const { leverageData, result } = delever(s, s.oraclePrice);
      if (!result.ok) {
        expect(result.error).toBeInstanceOf(LeverageWorstFillLtvError);
        return;
      }
      const { position } = leverageData;
      const atDeadline = position.accrueInterest(result.value.deadline);
      const doNothingLtv = atDeadline.ltv;
      assert(doNothingLtv != null);
      expect(result.value.maxLtv).toBeLessThanOrEqual(
        getExecutionMaxLtv({ ltv: doNothingLtv, cap: doNothingLtv }),
      );
      expect(result.value.maxLtv).not.toBe(maxUint256);
      if (s.rateAtTarget === 0n) {
        expect(doNothingLtv).toBe(position.ltv);
      } else {
        expect(atDeadline.borrowAssets).toBeGreaterThan(position.borrowAssets);
      }
      const borrowedAfter = atDeadline.repay(result.value.minRepayAssets, 0n).position.borrowAssets;
      const valueAfter = MathLib.mulDivDown(
        position.collateral - result.value.maxCollateralToSell,
        s.oraclePrice,
        ORACLE_PRICE_SCALE,
      );
      expect(borrowedAfter).toBeLessThanOrEqual(MathLib.wMulDown(valueAfter, doNothingLtv));
      expect(borrowedAfter).toBeLessThanOrEqual(MathLib.wMulDown(valueAfter, result.value.maxLtv));
    },
  );

  const nearLltv = fc
    .record({
      lltv: scenario.map(({ lltv }) => lltv),
      // Debt in parts per million of the LLTV debt: from 90% of the LLTV to 1% past it.
      debtPpm: fc.bigInt({ min: 900_000n, max: 1_010_000n }),
      soldPpm: fc.bigInt({ min: 1n, max: 200_000n }),
      // Loan received per collateral sold, in parts per million of the oracle price.
      fillPpm: fc.bigInt({ min: 900_000n, max: 1_100_000n }),
      collateral: fc.bigInt({ min: 10n ** 6n, max: 10n ** 30n }),
      exactOutput: fc.boolean(),
    })
    .map((s) => {
      const sold = MathLib.max((s.collateral * s.soldPpm) / 1_000_000n, 1n);
      const repaid = MathLib.max((sold * s.fillPpm) / 1_000_000n, 1n);
      return {
        ...s,
        sold,
        repaid,
        debt: (MathLib.wMulDown(s.collateral, s.lltv) * s.debtPpm) / 1_000_000n,
      };
    });

  test.prop([nearLltv], { numRuns: 2_000 })(
    'behavior: Delever in either mode, from a position near or past the LLTV, signs the unbounded rule when it is below the LLTV and LLTV − 1 otherwise, and refuses only on the worst fill',
    (s) => {
      const leverageData = makeLeverageData({
        lltv: s.lltv,
        price: ORACLE_PRICE_SCALE,
        collateral: s.collateral,
        debt: s.debt,
      });
      const result = attempt(() =>
        computeDeleverLimits({
          quote: s.exactOutput
            ? { mode: 'exactOutput', maxSellAmount: s.sold, buyAmount: s.repaid }
            : {
                mode: 'exactInput',
                sellAmount: s.sold,
                buyAmount: s.repaid,
                minBuyAmount: s.repaid,
              },
          slippage: 0n,
          leverageData,
        }),
      );
      const { position } = leverageData;
      const doNothingLtv = position.ltv;
      assert(doNothingLtv != null);
      const value = s.collateral - s.sold;
      const worstDebt =
        s.repaid > position.borrowAssets
          ? undefined
          : position.repay(s.repaid, 0n).position.borrowAssets;
      // The refusals of main: a repay above the debt, a worst fill Blue would refuse, or one that raises the LTV.
      const builds =
        worstDebt !== undefined &&
        worstDebt <= MathLib.wMulDown(value, s.lltv) &&
        worstDebt <= MathLib.wMulDown(value, doNothingLtv);
      expect(result.ok).toBe(builds);
      if (!result.ok || worstDebt === undefined) {
        return;
      }
      const worstLtv = MathLib.wDivUp(worstDebt, value);
      const unbounded = getExecutionMaxLtv({ ltv: worstLtv, cap: doNothingLtv });
      const { maxLtv } = result.value;
      expect(maxLtv).toBeLessThan(s.lltv);
      expect(maxLtv).toBe(unbounded < s.lltv ? unbounded : s.lltv - 1n);
      // The signed value covers the worst fill, except a worst fill whose LTV rounds up to exactly the LLTV.
      expect(worstDebt <= MathLib.wMulDown(value, maxLtv)).toBe(worstLtv < s.lltv);
    },
  );

  // A Delever is capped at the LTV of doing nothing, not at the safe LTV, so from an LTV within the cap buffer
  // (0.25%) of the LLTV the execution buffer alone would sign a maxLtv at or above the LLTV: the bound at
  // LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN keeps it below.
  test.prop(
    [
      fc.record({
        lltv: scenario.map(({ lltv }) => lltv),
        ltvBps: fc.bigInt({ min: 9_976n, max: 9_999n }),
        soldBps: fc.bigInt({ min: 1n, max: 10n }),
      }),
    ],
    {
      numRuns: 1_000,
      examples: [[{ lltv: 860_000_000_000_000_000n, ltvBps: 9_980n, soldBps: 10n }]],
    },
  )('behavior: Delever signs a maxLtv below the LLTV', ({ lltv, ltvBps, soldBps }) => {
    const collateral = 10n ** 24n;
    const sold = (collateral * soldBps) / BPS;
    const { maxLtv } = computeDeleverLimits({
      quote: { mode: 'exactInput', sellAmount: sold, buyAmount: sold, minBuyAmount: sold },
      slippage: 0n,
      leverageData: makeLeverageData({
        lltv,
        price: ORACLE_PRICE_SCALE,
        collateral,
        debt: (MathLib.wMulDown(collateral, lltv) * ltvBps) / BPS,
      }),
    });
    expect(maxLtv).toBeLessThan(lltv);
  });
});

describe('[INV-13] Quote-only leverage bounds', () => {
  test.prop([scenario], { numRuns: 1_000 })(
    "behavior: Lever bounds equal the quote's maxSellAmount and buyAmount, independent of the oracle",
    (s) => {
      const result = lever(s, s.oraclePrice);
      const other = lever(s, s.otherOraclePrice);
      for (const refused of [result, other]) {
        if (!refused.ok) {
          expect(refused.error).toBeInstanceOf(LeverageOraclePriceDeviationError);
        }
      }
      if (!(result.ok && other.ok)) {
        return;
      }
      const maxSwapIn = s.loanAmount;
      expect(result.value.maxSwapIn).toBe(maxSwapIn);
      expect(result.value.minCollateralToBuy).toBe(s.collateralAmount);
      expect(other.value.maxSwapIn).toBe(maxSwapIn);
      expect(other.value.maxBorrowAssets).toBe(result.value.maxBorrowAssets);
    },
  );

  test.prop([scenario], { numRuns: 1_000 })(
    "behavior: Delever repays the quote's minBuyAmount as is, independent of the oracle",
    (s) => {
      const deleverAt = (price: bigint) =>
        attempt(() =>
          computeDeleverLimits({
            quote: {
              mode: 'exactInput',
              sellAmount: s.collateralAmount,
              buyAmount: s.loanAmount,
              minBuyAmount: minBuyAmount(s),
            },
            slippage: s.slippage,
            leverageData: makeLeverageData({
              lltv: s.lltv,
              price,
              collateral: s.collateralAmount * 10n,
              debt: s.loanAmount * 2n,
            }),
          }),
        );
      const result = deleverAt(s.oraclePrice);
      const other = deleverAt(s.otherOraclePrice);
      const minRepayAssets = minBuyAmount(s);
      if (!(result.ok && other.ok)) {
        throw result.ok ? (other.ok ? undefined : other.error) : result.error;
      }
      expect(result.value.minRepayAssets).toBe(minRepayAssets);
      expect(result.value.maxCollateralToSell).toBe(s.collateralAmount);
      expect(other.value.minRepayAssets).toBe(minRepayAssets);
      expect(other.value.maxCollateralToSell).toBe(s.collateralAmount);
    },
  );

  test.prop([scenario], { numRuns: 1_000 })(
    'behavior: Close bounds equal the exact-output quote, independent of the oracle',
    (s) => {
      const { maxCollateralIn, minLoanOut, result } = close(s, s.oraclePrice);
      const other = close(s, s.otherOraclePrice).result;
      expect(other.ok).toBe(result.ok);
      if (!(result.ok && other.ok)) {
        throw result.ok ? undefined : result.error;
      }
      expect(result.value.maxCollateralIn).toBe(maxCollateralIn);
      expect(result.value.minLoanOut).toBe(minLoanOut);
      expect(other.value.maxCollateralIn).toBe(maxCollateralIn);
      expect(other.value.minLoanOut).toBe(minLoanOut);
    },
  );
});

// (maxSwapIn × SCALE − minCollateralToBuy × price) × WAD > minCollateralToBuy × price × 15%, the bound in exact integers.
const exceedsOracle = (s: Scenario, price: bigint) => {
  const oracleValue = s.collateralAmount * price;
  return (
    (s.loanAmount * ORACLE_PRICE_SCALE - oracleValue) * WAD >
    oracleValue * LEVERAGE_MAX_ORACLE_DEVIATION
  );
};

describe('[INV-16] Lever oracle price deviation', () => {
  test.prop([scenario], { numRuns: 1_000 })(
    'behavior: a Lever is refused for its price exactly when its worst price is more than 15% above the oracle, never below it, in 6, 8 and 18 decimals',
    (s) => {
      const result = lever(s, s.oraclePrice);
      const refused = !result.ok && result.error instanceof LeverageOraclePriceDeviationError;
      if (result.ok || refused) {
        expect(refused).toBe(exceedsOracle(s, s.oraclePrice));
      }
      if (refused) {
        expect(result.error).toMatchObject({
          oraclePrice: s.oraclePrice,
          quotePrice: MathLib.mulDivDown(s.loanAmount, ORACLE_PRICE_SCALE, s.collateralAmount),
          max: LEVERAGE_MAX_ORACLE_DEVIATION,
        });
      }
    },
  );

  test.prop([scenario], { numRuns: 1_000 })(
    'behavior: Delever and Close never check the oracle deviation',
    (s) => {
      for (const { result } of [delever(s, s.oraclePrice), close(s, s.oraclePrice)]) {
        if (!result.ok) {
          expect(result.error).not.toBeInstanceOf(LeverageOraclePriceDeviationError);
        }
      }
    },
  );
});

describe('[INV-16] computeLeverageOracleDeviation', () => {
  test.prop(
    [
      scenario,
      fc.record({
        operation: fc.constantFrom('lever' as const, 'delever' as const, 'close' as const),
        bound: fc.bigInt({ min: 0n, max: WAD }),
      }),
    ],
    { numRuns: 1_000 },
  )(
    'behavior: is the exact signed deviation rounded up, positive when unfavourable, in 6, 8 and 18 decimals',
    (s, { operation, bound }) => {
      const collateral = s.collateralAmount;
      const loan = s.loanAmount;
      const { worstPrice, oraclePrice, deviation } = computeLeverageOracleDeviation(
        operation === 'lever'
          ? {
              operation,
              limits: { minCollateralToBuy: collateral, maxSwapIn: loan },
              oraclePrice: s.oraclePrice,
            }
          : operation === 'delever'
            ? {
                operation,
                limits: {
                  maxCollateralToSell: collateral,
                  minRepayAssets: loan,
                },
                oraclePrice: s.oraclePrice,
              }
            : {
                operation,
                limits: { maxCollateralIn: collateral, minLoanOut: loan },
                oraclePrice: s.oraclePrice,
              },
      );
      const oracleValue = collateral * s.oraclePrice;
      const quoteValue = loan * ORACLE_PRICE_SCALE;
      const excess = operation === 'lever' ? quoteValue - oracleValue : oracleValue - quoteValue;
      // ceil(excess × WAD / oracleValue): the smallest integer at or above the exact ratio.
      expect(deviation * oracleValue).toBeGreaterThanOrEqual(excess * WAD);
      expect((deviation - 1n) * oracleValue).toBeLessThan(excess * WAD);
      expect(deviation > bound).toBe(excess * WAD > bound * oracleValue);
      expect(oraclePrice).toBe(s.oraclePrice);
      // floor(loan × SCALE / collateral): the largest integer at or below the exact worst price.
      expect(worstPrice * collateral).toBeLessThanOrEqual(quoteValue);
      expect((worstPrice + 1n) * collateral).toBeGreaterThan(quoteValue);
    },
  );
});
