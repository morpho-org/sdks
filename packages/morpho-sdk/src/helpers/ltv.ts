import { MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';

import {
  DEFAULT_EXECUTION_CAP_BUFFER,
  DEFAULT_EXECUTION_LTV_BUFFER,
  DEFAULT_LLTV_BUFFER,
} from './constant.js';

/**
 * Returns the highest LTV a new or changed position may reach: `lltv × (1 − DEFAULT_LLTV_BUFFER)`, rounded down.
 *
 * Pass it as `maxLtv` to the blue-sdk max borrow and max withdrawal helpers to get the debt capacity the SDK's
 * health checks use. That capacity is a total: the SDK accepts a borrow while the debt accrued to the deadline,
 * plus the borrow and one unit for share-to-asset rounding, stays within it.
 *
 * @param lltv - Market or collateral LLTV, WAD-scaled.
 * @returns The safe LTV cap, WAD-scaled.
 * @example
 * ```ts
 * import { getSafeLtv } from "@morpho-org/morpho-sdk";
 *
 * getSafeLtv(860_000_000_000_000_000n); // 855_700_000_000_000_000n
 * ```
 */
export const getSafeLtv = (lltv: bigint): bigint =>
  MathLib.mulDivDown(lltv, MathLib.WAD - DEFAULT_LLTV_BUFFER, MathLib.WAD);

/**
 * Returns a position's LTV as Blue computes it: debt over collateral value at `price`, rounded up. `0n` without
 * debt, `type(uint256).max` for debt without collateral value.
 * @internal
 */
export const getLtv = (params: {
  readonly borrowAssets: bigint;
  readonly collateral: bigint;
  readonly price: bigint;
}): bigint => {
  if (params.borrowAssets === 0n) {
    return 0n;
  }
  const collateralValue = MathLib.mulDivDown(params.collateral, params.price, ORACLE_PRICE_SCALE);
  return collateralValue === 0n
    ? MathLib.MAX_UINT_256
    : MathLib.wDivUp(params.borrowAssets, collateralValue);
};

/**
 * Returns the `maxLtv` to sign for a position whose projected LTV is `ltv`:
 * `min(min(cap, ltv) / (1 − DEFAULT_EXECUTION_LTV_BUFFER), cap / (1 − DEFAULT_EXECUTION_CAP_BUFFER))`, each term
 * rounded up.
 *
 * The projected LTV uses the debt accrued to the deadline and the snapshot oracle price. The execution buffer (1%)
 * adds headroom to the signed limit for a drop in the oracle price; the cap term (0.25%) bounds that headroom near
 * the cap, so with `cap = getSafeLtv(lltv)` the signed limit stays below the LLTV. The buffer does not guarantee
 * execution. Blue's health check at the LLTV still applies separately. Passing the cap as `ltv` (unbounded
 * deadlines) provides more headroom for a position below the cap. Callers check `ltv <= cap` first; the `min` only
 * bounds a caller that skips it.
 *
 * @param params.ltv - Projected LTV after the operation, from {@link getLtv}.
 * @param params.cap - Cap on the projected LTV before adding the execution margin: {@link getSafeLtv} for an
 *   operation that adds risk, the LTV of doing nothing for one that reduces it.
 * @returns The signed `maxLtv`, WAD-scaled.
 * @example
 * ```ts
 * import { getExecutionMaxLtv, getSafeLtv } from "@morpho-org/morpho-sdk";
 *
 * getExecutionMaxLtv({
 *   ltv: 800_000_000_000_000_000n,
 *   cap: getSafeLtv(860_000_000_000_000_000n),
 * }); // 808_080_808_080_808_081n
 * ```
 */
export const getExecutionMaxLtv = (params: {
  readonly ltv: bigint;
  readonly cap: bigint;
}): bigint =>
  MathLib.min(
    MathLib.mulDivUp(
      MathLib.min(params.ltv, params.cap),
      MathLib.WAD,
      MathLib.WAD - DEFAULT_EXECUTION_LTV_BUFFER,
    ),
    MathLib.mulDivUp(params.cap, MathLib.WAD, MathLib.WAD - DEFAULT_EXECUTION_CAP_BUFFER),
  );
