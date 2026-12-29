import { fc, test } from '@fast-check/vitest';
import {
  type AccrualPosition,
  type MarketId,
  MathLib,
  ORACLE_PRICE_SCALE,
} from '@morpho-org/blue-sdk';
import {
  Market as MidnightMarket,
  MarketParams as MidnightMarketParams,
} from '@morpho-org/midnight-sdk';
import { describe, expect } from 'vitest';

import { midnightMarket } from '../../test/fixtures/midnight.js';
import { UINT128_MAX } from '../../test/fixtures/properties.js';
import {
  BorrowExceedsSafeLtvError,
  WithdrawExceedsCollateralError,
  WithdrawMakesPositionUnhealthyError,
} from '../types/index.js';
import { DEFAULT_LLTV_BUFFER } from './constant.js';
import { getSafeLtv } from './ltv.js';
import {
  getMidnightMaxSafeDebt,
  getPositionHealthAfterWithdrawMaxLtv,
  getPositionHealthMaxLtv,
  validatePositionHealth,
  validatePositionHealthAfterWithdraw,
} from './validate.js';

const marketId = `0x${'11'.repeat(32)}` as MarketId;
const amount = fc.oneof(
  fc.constantFrom(0n, 1n, UINT128_MAX),
  fc.bigInt({ min: 0n, max: UINT128_MAX }),
);
const price = fc.oneof(
  fc.constantFrom(1n, ORACLE_PRICE_SCALE),
  fc.bigInt({ min: 1n, max: ORACLE_PRICE_SCALE * 10n ** 12n }),
);
const lltv = fc.oneof(
  fc.constantFrom(0n, DEFAULT_LLTV_BUFFER, MathLib.WAD - 1n),
  fc.bigInt({ min: 0n, max: MathLib.WAD - 1n }),
);

// morpho-blue Morpho.sol _isHealthy: maxBorrow = collateral.mulDivDown(price, ORACLE_PRICE_SCALE)
// .wMulDown(lltv) and borrowed = borrowShares.toAssetsUp(...) <= maxBorrow.
const maxBorrow = (
  collateral: bigint,
  { oraclePrice, ltv }: { oraclePrice: bigint; ltv: bigint },
) => (((collateral * oraclePrice) / ORACLE_PRICE_SCALE) * ltv) / MathLib.WAD;
// morpho-blue SharesMathLib.sol: VIRTUAL_SHARES = 1e6, VIRTUAL_ASSETS = 1.
const VIRTUAL_SHARES = 10n ** 6n;
const toAssetsUp = (shares: bigint, { assets, supply }: { assets: bigint; supply: bigint }) =>
  MathLib.mulDivUp(shares, assets + 1n, supply + VIRTUAL_SHARES);
const toSharesUp = (
  assets: bigint,
  { totalAssets, supply }: { totalAssets: bigint; supply: bigint },
) => MathLib.mulDivUp(assets, supply + VIRTUAL_SHARES, totalAssets + 1n);
// Borrow market totals. A borrow share is worth at most one asset (`totalBorrowAssets + 1 <=
// totalBorrowShares + VIRTUAL_SHARES`): shares start at 1e6 per asset, so passing one asset per
// share takes 1e6x interest growth.
const borrowMarket = fc
  .record({
    totalBorrowShares: fc.oneof(
      fc.constantFrom(0n, 1n, VIRTUAL_SHARES, UINT128_MAX),
      fc.bigInt({ min: 0n, max: UINT128_MAX }),
    ),
    assetsRaw: fc.bigInt({ min: 0n, max: UINT128_MAX }),
    sharesRaw: fc.bigInt({ min: 0n, max: UINT128_MAX }),
    pricedAtOne: fc.boolean(),
  })
  .map(({ totalBorrowShares, assetsRaw, sharesRaw, pricedAtOne }) => {
    const assetsCap = totalBorrowShares + VIRTUAL_SHARES - 1n;
    const totalBorrowAssets = pricedAtOne ? assetsCap : assetsRaw % (assetsCap + 1n);
    const borrowShares = sharesRaw % (totalBorrowShares + 1n);
    return {
      totalBorrowAssets,
      totalBorrowShares,
      borrowShares,
      borrowAssets: toAssetsUp(borrowShares, {
        assets: totalBorrowAssets,
        supply: totalBorrowShares,
      }),
    };
  });
const position = (
  collateral: bigint,
  { borrowAssets, oraclePrice }: { borrowAssets: bigint; oraclePrice: bigint },
) =>
  ({
    marketId,
    collateral,
    borrowAssets,
    market: { price: oraclePrice },
  }) as unknown as AccrualPosition;

// The SDK checks borrowAssets + borrowAmount + 1 against getSafeLtv(lltv). Morpho.sol
// borrow mints toSharesUp(assets) and _isHealthy prices the new shares with toAssetsUp, so every
// accepted borrow must stay within that +1 allowance and be healthy at the market LLTV.
describe('validatePositionHealth', () => {
  test.prop(
    [
      fc.record({
        collateral: amount,
        extraCollateral: amount,
        market: borrowMarket,
        borrowRaw: amount,
        boundaryDelta: fc.constantFrom(null, -1n, 0n, 1n),
        oraclePrice: price,
        marketLltv: lltv,
      }),
    ],
    { numRuns: 1_000 },
  )(
    'behavior: accepts exactly the buffered bound, and accepted borrows are healthy on-chain',
    ({
      collateral,
      extraCollateral,
      market,
      borrowRaw,
      boundaryDelta,
      oraclePrice,
      marketLltv,
    }) => {
      const { borrowAssets } = market;
      const totalCollateral = collateral + extraCollateral;
      const bufferedLltv = getSafeLtv(marketLltv);
      // Boundary arm: the largest accepted borrow, plus delta in {-1, 0, 1}.
      const borrowAmount =
        boundaryDelta == null
          ? borrowRaw
          : MathLib.max(
              1n,
              MathLib.zeroFloorSub(
                maxBorrow(totalCollateral, { oraclePrice, ltv: bufferedLltv }),
                borrowAssets + 1n,
              ) + boundaryDelta,
            );
      const borrowedAfter = borrowAssets + borrowAmount + 1n;
      const accepts =
        borrowedAfter <= maxBorrow(totalCollateral, { oraclePrice, ltv: bufferedLltv });
      const run = () =>
        validatePositionHealth({
          positionData: position(collateral, { borrowAssets, oraclePrice }),
          additionalCollateral: extraCollateral,
          borrowAmount,
          marketId,
          lltv: marketLltv,
        });
      if (accepts) {
        expect(run).not.toThrow();
        const minted = toSharesUp(borrowAmount, {
          totalAssets: market.totalBorrowAssets,
          supply: market.totalBorrowShares,
        });
        const debt = toAssetsUp(market.borrowShares + minted, {
          assets: market.totalBorrowAssets + borrowAmount,
          supply: market.totalBorrowShares + minted,
        });
        expect(debt).toBeLessThanOrEqual(borrowedAfter);
        expect(debt).toBeLessThanOrEqual(
          maxBorrow(totalCollateral, { oraclePrice, ltv: marketLltv }),
        );
      } else {
        expect(run).toThrow(BorrowExceedsSafeLtvError);
      }
    },
  );
});

// Same Morpho.sol _isHealthy check, on the collateral left after a withdrawal. The debt is the
// position's toAssetsUp(borrowShares) and a withdrawal leaves it unchanged, so accepting at
// getSafeLtv(lltv) implies health at the market LLTV; the property pins the exact bound.
describe('validatePositionHealthAfterWithdraw', () => {
  test.prop(
    [
      fc.record({
        collateral: amount,
        withdrawRaw: amount,
        atBoundary: fc.boolean(),
        boundaryDelta: fc.constantFrom(0n, 1n),
        market: borrowMarket,
        oraclePrice: price,
        marketLltv: lltv,
      }),
    ],
    { numRuns: 1_000 },
  )(
    'behavior: accepts exactly the buffered bound',
    ({
      collateral: collateralRaw,
      withdrawRaw,
      atBoundary,
      boundaryDelta,
      market,
      oraclePrice,
      marketLltv,
    }) => {
      const { borrowAssets } = market;
      const bufferedLltv = getSafeLtv(marketLltv);
      // Smallest collateral left whose buffered max borrow covers the debt:
      // floor(floor(left * price / 1e36) * ltv / WAD) >= debt.
      const minLeft =
        atBoundary && borrowAssets > 0n && bufferedLltv > 0n && oraclePrice > 0n
          ? MathLib.mulDivUp(
              MathLib.mulDivUp(borrowAssets, MathLib.WAD, bufferedLltv),
              ORACLE_PRICE_SCALE,
              oraclePrice,
            )
          : null;
      if (minLeft != null) {
        const ltv = bufferedLltv;
        expect(maxBorrow(minLeft, { oraclePrice, ltv })).toBeGreaterThanOrEqual(borrowAssets);
        expect(maxBorrow(minLeft - 1n, { oraclePrice, ltv })).toBeLessThan(borrowAssets);
      }
      // Boundary arm: withdraw down to minLeft (accepted) or one more (rejected).
      const collateral = minLeft == null ? collateralRaw : minLeft + collateralRaw;
      const withdrawAmount =
        minLeft == null ? withdrawRaw % (collateral + 1n) : collateral - minLeft + boundaryDelta;
      const left = collateral - withdrawAmount;
      const accepts =
        borrowAssets === 0n || borrowAssets <= maxBorrow(left, { oraclePrice, ltv: bufferedLltv });
      const run = () =>
        validatePositionHealthAfterWithdraw({
          positionData: position(collateral, { borrowAssets, oraclePrice }),
          withdrawAmount,
          lltv: marketLltv,
          marketId,
        });
      if (accepts) {
        expect(run).not.toThrow();
      } else {
        expect(run).toThrow(WithdrawMakesPositionUnhealthyError);
      }
      expect(() =>
        validatePositionHealthAfterWithdraw({
          positionData: position(collateral, { borrowAssets, oraclePrice }),
          withdrawAmount: collateral + 1n,
          lltv: marketLltv,
          marketId,
        }),
      ).toThrow(WithdrawExceedsCollateralError);
    },
  );
});

// LLTVs of 200 wei or less are the pinned divergence in ltv.property.test.ts.
const signableLltv = fc.oneof(
  fc.constantFrom(201n, 860_000_000_000_000_000n, 980_000_000_000_000_000n, MathLib.WAD - 1n),
  fc.bigInt({ min: 201n, max: MathLib.WAD - 1n }),
);
const signedCase = fc.record({
  collateral: fc.oneof(fc.constant(UINT128_MAX), fc.bigInt({ min: 1n, max: UINT128_MAX })),
  oraclePrice: price,
  marketLltv: signableLltv,
  debtRaw: amount,
  changeRaw: amount,
  unboundedDeadline: fc.boolean(),
});

// bundles requireMaxLtv: borrowed(up) <= collateral.mulDivDown(price, 1e36).mulDivDown(maxLtv, 1e18).
describe('[INV-03] getPositionHealthMaxLtv', () => {
  test.prop([signedCase], { numRuns: 1_000 })(
    'behavior: signs a maxLtv below the LLTV that accepts the projected debt',
    ({ collateral, oraclePrice, marketLltv, debtRaw, changeRaw, unboundedDeadline }) => {
      const capacity = maxBorrow(collateral, { oraclePrice, ltv: getSafeLtv(marketLltv) });
      fc.pre(capacity >= 2n);
      const borrowAssets = debtRaw % (capacity - 1n);
      const borrowAmount = 1n + (changeRaw % (capacity - 1n - borrowAssets));
      const maxLtv = getPositionHealthMaxLtv({
        positionData: position(0n, { borrowAssets, oraclePrice }),
        additionalCollateral: collateral,
        borrowAmount,
        marketId,
        lltv: marketLltv,
        unboundedDeadline,
      });
      expect(maxLtv).toBeLessThan(marketLltv);
      expect(borrowAssets + borrowAmount + 1n).toBeLessThanOrEqual(
        maxBorrow(collateral, { oraclePrice, ltv: maxLtv }),
      );
    },
  );
});

describe('[INV-03] getPositionHealthAfterWithdrawMaxLtv', () => {
  test.prop([signedCase], { numRuns: 1_000 })(
    'behavior: signs a maxLtv below the LLTV that accepts the remaining position',
    ({ collateral: left, oraclePrice, marketLltv, debtRaw, changeRaw, unboundedDeadline }) => {
      const capacity = maxBorrow(left, { oraclePrice, ltv: getSafeLtv(marketLltv) });
      const borrowAssets = debtRaw % (capacity + 1n);
      const maxLtv = getPositionHealthAfterWithdrawMaxLtv({
        positionData: position(left + changeRaw, { borrowAssets, oraclePrice }),
        withdrawAmount: changeRaw,
        lltv: marketLltv,
        marketId,
        unboundedDeadline,
      });
      expect(maxLtv).toBeLessThan(marketLltv);
      expect(borrowAssets).toBeLessThanOrEqual(maxBorrow(left, { oraclePrice, ltv: maxLtv }));
    },
  );
});

// Midnight.sol isHealthy sums collateral.mulDivDown(price, 1e36).mulDivDown(lltv, 1e18) per collateral.
describe('getMidnightMaxSafeDebt', () => {
  test.prop(
    [
      fc.array(
        fc.record({
          collateral: amount,
          oraclePrice: fc.oneof(fc.constant(0n), price),
          collateralLltv: fc.oneof(
            fc.constantFrom(201n, 980_000_000_000_000_000n, MathLib.WAD),
            fc.bigInt({ min: 0n, max: 998_000_000_000_000_000n }),
          ),
        }),
        { minLength: 1, maxLength: 4 },
      ),
    ],
    { numRuns: 1_000 },
  )(
    "behavior: is the contract's capacity at each safe LTV, at least 0.5% under the exact capacity",
    (entries) => {
      const market = new MidnightMarket({
        params: new MidnightMarketParams({
          ...midnightMarket,
          collateralParams: entries.map(({ collateralLltv }, index) => ({
            ...midnightMarket.collateralParams[0]!,
            token: `0x${(index + 1).toString(16).padStart(40, '0')}`,
            lltv: collateralLltv,
          })),
        }),
        totalUnits: 0n,
        lossFactor: 0n,
        withdrawable: 0n,
        continuousFeeCredit: 0n,
        settlementFeeCbps: [0, 0, 0, 0, 0, 0, 0],
        continuousFee: 0,
        tickSpacing: 1,
      });
      const maxSafeDebt = getMidnightMaxSafeDebt({
        market,
        collateral: entries.map(({ collateral }) => collateral),
        collateralPrices: entries.map(({ oraclePrice }) => oraclePrice),
      });
      expect(maxSafeDebt).toBe(
        entries.reduce(
          (total, { collateral, oraclePrice, collateralLltv }) =>
            total + maxBorrow(collateral, { oraclePrice, ltv: getSafeLtv(collateralLltv) }),
          0n,
        ),
      );
      const exactCapacity = entries.reduce(
        (total, { collateral, oraclePrice, collateralLltv }) =>
          total + collateral * oraclePrice * collateralLltv,
        0n,
      );
      expect(maxSafeDebt * ORACLE_PRICE_SCALE * MathLib.WAD * 1_000n).toBeLessThanOrEqual(
        exactCapacity * 995n,
      );
    },
  );
});
