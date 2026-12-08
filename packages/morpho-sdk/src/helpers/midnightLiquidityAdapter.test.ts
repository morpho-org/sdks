import { describe, expect, test } from "vitest";
import { inKindVaultV2Data } from "../../test/fixtures/inKindRedeem.js";
import { withMidnightAdapter } from "../../test/fixtures/vaultV2Midnight.js";
import { isMidnightLiquidityAdapter } from "./midnightLiquidityAdapter.js";

describe("isMidnightLiquidityAdapter", () => {
  test("default: false when the vault holds a Midnight adapter that is not its liquidity adapter", () => {
    expect(
      isMidnightLiquidityAdapter(withMidnightAdapter(inKindVaultV2Data())),
    ).toBe(false);
  });

  test("behavior: true when the vault routes liquidity through a Midnight adapter", () => {
    expect(
      isMidnightLiquidityAdapter(
        withMidnightAdapter(inKindVaultV2Data(), { liquidity: true }),
      ),
    ).toBe(true);
  });
});
