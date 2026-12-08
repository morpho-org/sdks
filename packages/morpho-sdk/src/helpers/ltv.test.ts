import { MathLib, ORACLE_PRICE_SCALE } from "@morpho-org/blue-sdk";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_EXECUTION_LTV_BUFFER,
  DEFAULT_LLTV_BUFFER,
} from "./constant.js";
import { getExecutionMaxLtv, getLtv, getSafeLtv } from "./ltv.js";

describe("getSafeLtv", () => {
  test("default: scales the LLTV down by the relative buffer", () => {
    expect(getSafeLtv(860_000_000_000_000_000n)).toBe(855_700_000_000_000_000n);
  });

  test("behavior: rounds down and keeps a zero LLTV at zero", () => {
    expect(getSafeLtv(1n)).toBe(0n);
    expect(getSafeLtv(0n)).toBe(0n);
    expect(getSafeLtv(MathLib.WAD)).toBe(MathLib.WAD - DEFAULT_LLTV_BUFFER);
  });
});

describe("getLtv", () => {
  test("default: debt over collateral value, rounded up", () => {
    expect(
      getLtv({ borrowAssets: 1n, collateral: 3n, price: ORACLE_PRICE_SCALE }),
    ).toBe(333_333_333_333_333_334n);
  });

  test("behavior: zero without debt, unlimited without collateral value", () => {
    expect(
      getLtv({ borrowAssets: 0n, collateral: 0n, price: ORACLE_PRICE_SCALE }),
    ).toBe(0n);
    expect(getLtv({ borrowAssets: 1n, collateral: 1n, price: 1n })).toBe(
      MathLib.MAX_UINT_256,
    );
  });
});

describe("getExecutionMaxLtv", () => {
  const cap = getSafeLtv(860_000_000_000_000_000n);

  test("default: divides the projected LTV by one minus the execution buffer, rounded up", () => {
    expect(getExecutionMaxLtv({ ltv: 800_000_000_000_000_000n, cap })).toBe(
      802_005_012_531_328_321n,
    );
  });

  test("behavior: bounds the projected LTV by the cap", () => {
    expect(getExecutionMaxLtv({ ltv: MathLib.MAX_UINT_256, cap })).toBe(
      getExecutionMaxLtv({ ltv: cap, cap }),
    );
  });

  test("behavior: a fill at the cap still executes after an oracle drop of the execution buffer, never at the LLTV", () => {
    const lltv = 860_000_000_000_000_000n;
    const maxLtv = getExecutionMaxLtv({ ltv: cap, cap });
    expect(
      MathLib.wDivUp(cap, MathLib.WAD - DEFAULT_EXECUTION_LTV_BUFFER),
    ).toBeLessThanOrEqual(maxLtv);
    expect(maxLtv).toBeLessThan(lltv);
  });

  test("behavior: zero stays zero", () => {
    expect(getExecutionMaxLtv({ ltv: 0n, cap })).toBe(0n);
  });
});
