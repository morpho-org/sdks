import type { MarketId } from "@morpho-org/blue-sdk";
import { describe, expect, expectTypeOf, test } from "vitest";
import * as publicApi from "../index.js";
import * as leverageErrors from "./leverageError.js";
import {
  LeverageCloseBuyAboveDebtError,
  LeverageCloseEmptyPositionError,
  LeverageCloseFloorBelowDebtPlusBufferError,
  LeverageCloseInputExceedsCollateralError,
  LeverageCloseWithoutDebtError,
  LeverageInsufficientLiquidityError,
  LeverageLimitError,
  LeverageOraclePriceDeviationError,
  LeverageOraclePriceUnavailableError,
  LeverageQuoteSlippageMismatchError,
  LeverageReallocationError,
  LeverageReallocationExceedsBorrowError,
  LeverageReallocationMarketMismatchError,
  LeverageReallocationNoFlowError,
  LeverageReallocationOutsideCapsError,
  LeverageReallocationPenaltyAboveLimitError,
  LeverageSlippageAboveLimitError,
  LeverageUnsupportedChainError,
  LeverageWorstFillLtvError,
  ZeroExExactOutputUnsupportedError,
  ZeroExInvalidTxOriginError,
  ZeroExQuoteAmountExceedsCapError,
  ZeroExQuoteChainMismatchError,
  ZeroExQuoteDeadlineMismatchError,
  ZeroExQuoteError,
  ZeroExQuoteInvalidModeError,
  ZeroExQuoteMalformedCalldataError,
  ZeroExQuoteMalformedResponseError,
  ZeroExQuoteMinAmountOutMismatchError,
  ZeroExQuoteMinBuyAmountBelowSlippageError,
  ZeroExQuoteNoLiquidityError,
  ZeroExQuoteNonZeroValueError,
  ZeroExQuoteRecipientMismatchError,
  ZeroExQuoteRequestError,
  ZeroExQuoteRequiredError,
  ZeroExQuoteSellAmountMismatchError,
  ZeroExQuoteShortTimeBoundError,
  ZeroExQuoteSignedOrderActionError,
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExQuoteTakerMismatchError,
  ZeroExQuoteTargetMismatchError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteTxOriginMismatchError,
  ZeroExQuoteTypeMismatchError,
  ZeroExQuoteUndeclaredPayoutError,
  ZeroExQuoteUndecodableCalldataError,
  ZeroExQuoteUnsupportedActionError,
  ZeroExSettlerNotOfficialError,
  ZeroExSettlerOperatorTargetMismatchError,
  ZeroExSettlerPausedError,
  ZeroExSwapFeePctExceededError,
  ZeroExSwapFeePrecisionError,
  ZeroExSwapFeeRecipientMissingError,
  ZeroExUnknownSwapKindError,
} from "./leverageError.js";

const bundle = "0x0000000000000000000000000000000000000001";
const other = "0x0000000000000000000000000000000000000002";
const settler = "0x0000000000000000000000000000000000000003";
const marketA = `0x${"01".repeat(32)}` as MarketId;
const marketB = `0x${"02".repeat(32)}` as MarketId;

const bases = [
  ZeroExQuoteError,
  LeverageLimitError,
  LeverageReallocationError,
] as const;

const cases: readonly (readonly [(typeof bases)[number], Error])[] = [
  [
    ZeroExQuoteError,
    new ZeroExQuoteTxOriginMismatchError({ expected: bundle, actual: other }),
  ],
  [ZeroExQuoteError, new ZeroExQuoteInvalidModeError(42)],
  [ZeroExQuoteError, new ZeroExInvalidTxOriginError("0x1234")],
  [
    ZeroExQuoteError,
    new ZeroExSwapFeePctExceededError({
      pct: 2n * 10n ** 17n,
      max: 10n ** 17n,
    }),
  ],
  [ZeroExQuoteError, new ZeroExSwapFeePrecisionError(1n)],
  [ZeroExQuoteError, new ZeroExSwapFeeRecipientMissingError(undefined)],
  [
    ZeroExQuoteError,
    new ZeroExQuoteSwapFeeMismatchError({
      field: "pct",
      expected: "none",
      actual: "1",
    }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteUndeclaredPayoutError({
      token: bundle,
      recipient: other,
      path: "[1]",
    }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExExactOutputUnsupportedError({
      sellToken: bundle,
      buyToken: other,
    }),
  ],
  [ZeroExQuoteError, new ZeroExUnknownSwapKindError({ kind: "leverage" })],
  [ZeroExQuoteError, new ZeroExQuoteRequestError({ status: 400, code: null })],
  [
    ZeroExQuoteError,
    new ZeroExQuoteNoLiquidityError({ sellToken: bundle, buyToken: other }),
  ],
  [ZeroExQuoteError, new ZeroExQuoteMalformedResponseError({ reason: "json" })],
  [ZeroExQuoteError, new ZeroExQuoteRequiredError({ operation: "close" })],
  [
    ZeroExQuoteError,
    new ZeroExQuoteChainMismatchError({ expected: 1, actual: 8453 }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteTokenMismatchError({
      field: "buyToken",
      expected: bundle,
      actual: other,
    }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteTypeMismatchError({
      expected: "exactOutput",
      actual: "exactInput",
    }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteTakerMismatchError({ expected: bundle, actual: other }),
  ],
  [ZeroExQuoteError, new ZeroExQuoteNonZeroValueError(1n)],
  [
    ZeroExQuoteError,
    new ZeroExQuoteTargetMismatchError({ expected: bundle, actual: other }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExSettlerNotOfficialError({
      field: "operator",
      actual: other,
      official: [bundle],
    }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExSettlerOperatorTargetMismatchError({
      operator: bundle,
      target: other,
    }),
  ],
  [ZeroExQuoteError, new ZeroExSettlerPausedError({ registry: bundle })],
  [
    ZeroExQuoteError,
    new ZeroExQuoteRecipientMismatchError({ expected: bundle, actual: other }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteSellAmountMismatchError({ expected: 100n, actual: 99n }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteMinAmountOutMismatchError({ expected: 100n, actual: 0n }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteAmountExceedsCapError({ amount: 101n, cap: 100n }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteMinBuyAmountBelowSlippageError({
      buyAmount: 1_658_936n,
      minBuyAmount: 1_650_640n,
      slippage: 5_000_000_000_000_000n,
      slippageFloor: 1_650_641n,
    }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteMalformedCalldataError({ reason: "empty data" }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteUndecodableCalldataError({ layer: "settler", bundle }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteSignedOrderActionError({ action: "RFQ", path: "[1]" }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteShortTimeBoundError({
      path: "[1]",
      word: 0,
      value: 1n,
      deadline: 2n,
    }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteUnsupportedActionError({
      selector: "0xdeadbeef",
      path: "[0]",
    }),
  ],
  [
    ZeroExQuoteError,
    new ZeroExQuoteDeadlineMismatchError({
      expected: 2n,
      actual: 1n,
      action: "TRANSFER_FROM",
    }),
  ],
  [
    LeverageLimitError,
    new LeverageQuoteSlippageMismatchError({
      operation: "lever",
      slippage: 5_000_000_000_000_000n,
      quoteSlippage: 8_000_000_000_000_000n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageSlippageAboveLimitError({
      operation: "delever",
      slippage: 40_000_000_000_000_000n,
      max: 30_000_000_000_000_000n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageWorstFillLtvError({
      operation: "lever",
      check: "health",
      ltv: 870_000_000_000_000_000n,
      maxLtv: 860_000_000_000_000_000n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageOraclePriceDeviationError({
      quotePrice: 3_500n * 10n ** 24n,
      oraclePrice: 3_000n * 10n ** 24n,
      deviation: 166_666_666_666_666_667n,
      max: 150_000_000_000_000_000n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageOraclePriceUnavailableError({
      operation: "close",
      marketId: marketA,
      price: 0n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageCloseFloorBelowDebtPlusBufferError({ floor: 100n, debt: 100n }),
  ],
  [
    LeverageLimitError,
    new LeverageCloseInputExceedsCollateralError({
      cap: 101n,
      collateral: 100n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageCloseBuyAboveDebtError({
      buyAmount: 70n,
      debt: 20n,
      interestBuffer: 1n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageCloseEmptyPositionError({
      marketId: marketA,
      user: bundle,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageCloseWithoutDebtError({
      marketId: marketA,
      user: bundle,
      collateral: 1n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageUnsupportedChainError({
      chainId: 56,
      reason: "noAllowanceHolder",
    }),
  ],
  [
    LeverageReallocationError,
    new LeverageReallocationMarketMismatchError({
      vault: bundle,
      expected: marketA,
      actual: marketB,
    }),
  ],
  [
    LeverageReallocationError,
    new LeverageReallocationNoFlowError({ vault: bundle, marketId: marketA }),
  ],
  [
    LeverageReallocationError,
    new LeverageReallocationPenaltyAboveLimitError({
      vault: bundle,
      penalty: 20_000_000_000_000_000n,
      max: 10_000_000_000_000_000n,
    }),
  ],
  [
    LeverageReallocationError,
    new LeverageReallocationExceedsBorrowError({
      total: 101n,
      maxBorrowAssets: 100n,
    }),
  ],
  [
    LeverageReallocationError,
    new LeverageReallocationOutsideCapsError({
      vault: "0x0000000000000000000000000000000000000001",
      assets: 100n,
    }),
  ],
  [
    LeverageLimitError,
    new LeverageInsufficientLiquidityError({
      liquidity: 40n,
      reallocatedAssets: 50n,
      maxBorrowAssets: 100n,
    }),
  ],
];

describe("leverage error taxonomy", () => {
  test("default: every subclass is an instance of its base and of no other base", () => {
    for (const [base, error] of cases) {
      expect(error, error.name).toBeInstanceOf(Error);
      expect(error, error.name).toBeInstanceOf(base);
      for (const otherBase of bases.filter((b) => b !== base)) {
        expect(error, error.name).not.toBeInstanceOf(otherBase);
      }
    }
  });

  test("behavior: covers every class exported by leverageError.ts, each exported from the package root", () => {
    const declared = Object.entries(leverageErrors).map(([name, value]) => ({
      name,
      parent: (Object.getPrototypeOf(value) as { name: string }).name,
    }));
    const leaves = declared.filter(({ parent }) => parent !== "Error");

    expect(
      declared
        .filter(({ parent }) => parent === "Error")
        .map(({ name }) => name),
    ).toEqual(bases.map((base) => base.name));
    expect(cases.map(([, error]) => error.name).sort()).toEqual(
      leaves.map(({ name }) => name).sort(),
    );
    for (const [base, error] of cases) {
      expect(leaves.find(({ name }) => name === error.name)?.parent).toBe(
        base.name,
      );
    }
    for (const { name } of declared) {
      expect(publicApi, name).toHaveProperty(name);
    }
  });

  test("behavior: the documented catch order routes each checked-first error to its own branch, never to its base", () => {
    const classify = (error: unknown) => {
      if (error instanceof ZeroExExactOutputUnsupportedError) {
        return "ZeroExExactOutputUnsupportedError";
      }
      if (error instanceof ZeroExQuoteNoLiquidityError) {
        return "ZeroExQuoteNoLiquidityError";
      }
      if (
        error instanceof ZeroExQuoteRequestError &&
        error.status !== null &&
        error.status !== 429 &&
        error.status < 500
      ) {
        return "ZeroExQuoteRequestError";
      }
      if (error instanceof ZeroExUnknownSwapKindError) {
        return "ZeroExUnknownSwapKindError";
      }
      if (error instanceof ZeroExInvalidTxOriginError) {
        return "ZeroExInvalidTxOriginError";
      }
      if (error instanceof ZeroExQuoteError) {
        return "ZeroExQuoteError";
      }
      if (error instanceof LeverageSlippageAboveLimitError) {
        return "LeverageSlippageAboveLimitError";
      }
      if (error instanceof LeverageCloseEmptyPositionError) {
        return "LeverageCloseEmptyPositionError";
      }
      if (error instanceof LeverageUnsupportedChainError) {
        return "LeverageUnsupportedChainError";
      }
      if (error instanceof LeverageOraclePriceUnavailableError) {
        return "LeverageOraclePriceUnavailableError";
      }
      if (error instanceof LeverageLimitError) {
        return "LeverageLimitError";
      }
      return "rethrow";
    };
    const checkedFirst = cases
      .map(([, error]) => error)
      .filter((error) =>
        [
          ZeroExExactOutputUnsupportedError,
          ZeroExQuoteNoLiquidityError,
          ZeroExQuoteRequestError,
          ZeroExUnknownSwapKindError,
          ZeroExInvalidTxOriginError,
          LeverageSlippageAboveLimitError,
          LeverageCloseEmptyPositionError,
          LeverageUnsupportedChainError,
          LeverageOraclePriceUnavailableError,
        ].some((own) => error.constructor === own),
      );

    expect(checkedFirst).toHaveLength(9);
    for (const error of checkedFirst) {
      expect(classify(error), error.name).toBe(error.name);
    }
    expect(
      classify(
        new ZeroExQuoteChainMismatchError({ expected: 1, actual: 8453 }),
      ),
    ).toBe("ZeroExQuoteError");
    for (const status of [null, 429, 503]) {
      expect(
        classify(new ZeroExQuoteRequestError({ status, code: null })),
        String(status),
      ).toBe("ZeroExQuoteError");
    }
    expect(
      classify(
        new LeverageCloseFloorBelowDebtPlusBufferError({
          floor: 100n,
          debt: 100n,
        }),
      ),
    ).toBe("LeverageLimitError");
    expect(
      classify(
        new LeverageReallocationExceedsBorrowError({
          total: 101n,
          maxBorrowAssets: 100n,
        }),
      ),
    ).toBe("rethrow");
  });

  test("behavior: error causes are preserved", () => {
    const cause = new Error("revert");

    expect(
      new ZeroExSettlerPausedError({ registry: bundle }, { cause }).cause,
    ).toBe(cause);
    expect(
      new ZeroExQuoteMalformedCalldataError({ reason: "abi" }, { cause }).cause,
    ).toBe(cause);
    expect(
      new ZeroExQuoteRequestError({ status: null, code: null }, { cause })
        .cause,
    ).toBe(cause);
    expect(
      new ZeroExQuoteRequestError({ status: null, code: null }, { cause }),
    ).toMatchObject({ status: null, code: null });
    expect(
      new ZeroExQuoteRequestError({ status: 400, code: "INPUT_INVALID" }),
    ).toMatchObject({ status: 400, code: "INPUT_INVALID" });
    expect(
      new ZeroExQuoteMalformedResponseError({ reason: "json" }, { cause })
        .cause,
    ).toBe(cause);
  });
});

describe("LeverageWorstFillLtvError", () => {
  test("behavior: names the bound that failed", () => {
    const params = { operation: "lever", ltv: 2n, maxLtv: 1n } as const;

    expect(
      new LeverageWorstFillLtvError({ ...params, check: "maxLtv" }).message,
    ).toContain("LTV cap");
    expect(
      new LeverageWorstFillLtvError({ ...params, check: "health" }).message,
    ).toContain("LLTV at Blue's health check");
  });
});

describe("LeverageOraclePriceUnavailableError", () => {
  test("behavior: keeps the market and price, and points an exit to the no-swap exits", () => {
    const marketId = marketA;
    const exit = new LeverageOraclePriceUnavailableError({
      operation: "delever",
      marketId,
      price: undefined,
    });
    const lever = new LeverageOraclePriceUnavailableError({
      operation: "lever",
      marketId,
      price: 0n,
    });

    expect(exit).toMatchObject({
      name: "LeverageOraclePriceUnavailableError",
      operation: "delever",
      marketId,
      price: undefined,
    });
    expect(exit.message).toContain("repayWithdrawCollateral");
    expect(lever.message).toContain("Read the leverage data again");
    expect(lever.message).not.toContain("repayWithdrawCollateral");
  });
});

describe("LeverageOraclePriceDeviationError", () => {
  test("behavior: keeps both prices and the bound, and asks for a new quote", () => {
    const error = new LeverageOraclePriceDeviationError({
      quotePrice: 3_500n,
      oraclePrice: 3_000n,
      deviation: 166_666_666_666_666_667n,
      max: 150_000_000_000_000_000n,
    });
    expect(error).toMatchObject({
      name: "LeverageOraclePriceDeviationError",
      quotePrice: 3_500n,
      oraclePrice: 3_000n,
      deviation: 166_666_666_666_666_667n,
      max: 150_000_000_000_000_000n,
    });
    expect(error.message).toContain("Fetch a new quote");
  });
});

describe("ZeroExQuoteTypeMismatchError", () => {
  test("default: names the one quote type the action requires", () => {
    const error = new ZeroExQuoteTypeMismatchError({
      expected: "exactOutput",
      actual: "exactInput",
    });
    expectTypeOf<
      publicApi.ZeroExQuoteInvalidModeError["actual"]
    >().toBeUnknown();
    expectTypeOf(error.actual).toEqualTypeOf<publicApi.ZeroExQuoteMode>();
    expect(error.expected).toBe("exactOutput");
    expect(error.message).toBe(
      '0x quote is "exactInput", but the action requires "exactOutput". Fetch a new 0x quote of that type for this action.',
    );
  });

  test("behavior: accepts an array of expected modes", () => {
    const error = new ZeroExQuoteTypeMismatchError({
      expected: ["exactInput", "exactOutput"],
      actual: "exactInput",
    });
    expect(error.expected).toEqual(["exactInput", "exactOutput"]);
    expect(error.message).toBe(
      '0x quote is "exactInput", but the action requires "exactInput" or "exactOutput". Fetch a new 0x quote of that type for this action.',
    );
  });
});

describe("ZeroExSettlerPausedError", () => {
  test("behavior: points to the no-swap exits instead of a new quote", () => {
    const { message } = new ZeroExSettlerPausedError({ registry: bundle });

    expect(message).toContain("no new quote can clear it");
    expect(message).toContain(
      "repay, supplyCollateral or repayWithdrawCollateral",
    );
    expect(message).not.toContain("Retry later with a new quote");
    expect(message).toContain("retry once the 0x registry shows swaps resumed");
    expect(message).not.toContain("leverage data");
  });
});

describe("LeverageWorstFillLtvError fallback", () => {
  test.each([
    ["lever", "Lever a smaller amount or add collateral."],
    [
      "delever",
      "Fetch a better quote, or reduce risk without a swap with repay or supplyCollateral.",
    ],
  ] as const)(
    "behavior: a refused %s names its own fallback",
    (operation, fallback) => {
      const { message } = new LeverageWorstFillLtvError({
        operation,
        check: "health",
        ltv: 2n,
        maxLtv: 1n,
      });

      expect(message.endsWith(fallback)).toBe(true);
    },
  );

  test("behavior: Close takes neither check, since it signs no maxLtv and its withdrawal runs on zero debt", () => {
    type Params = ConstructorParameters<typeof LeverageWorstFillLtvError>[0];
    const base = { ltv: 2n, maxLtv: 1n } as const;

    expectTypeOf({
      ...base,
      operation: "close",
      check: "health",
    } as const).not.toExtend<Params>();
    expectTypeOf({
      ...base,
      operation: "close",
      check: "maxLtv",
    } as const).not.toExtend<Params>();
    expectTypeOf({
      ...base,
      operation: "lever",
      check: "maxLtv",
    } as const).toExtend<Params>();
  });
});

describe("ZeroExSettlerNotOfficialError", () => {
  test("default", () => {
    const error = new ZeroExSettlerNotOfficialError({
      field: "operator",
      actual: other,
      official: [bundle, settler],
    });

    expect(error.message).toBe(
      `0x swap operator "${other}" is not an official Settler, expected one of "${bundle}", "${settler}". Fetch a new quote.`,
    );
  });

  test("behavior: with no eligible Settler, waits for the registry before any new quote, without re-reading the leverage data", () => {
    const error = new ZeroExSettlerNotOfficialError({
      field: "operator",
      actual: other,
      official: [],
    });

    expect(error.message).toBe(
      `0x swap operator "${other}" is not an official Settler, and the registry names no eligible Settler. Fetch a new quote only once the 0x registry names an eligible Settler.`,
    );
  });
});

describe("LeverageQuoteSlippageMismatchError", () => {
  test("default: a fetched-slippage mismatch asks for a quote fetched with the same slippage", () => {
    const error = new LeverageQuoteSlippageMismatchError({
      operation: "lever",
      slippage: 5_000_000_000_000_000n,
      quoteSlippage: 8_000_000_000_000_000n,
    });

    expect(error).toMatchObject({
      operation: "lever",
      slippage: 5_000_000_000_000_000n,
      quoteSlippage: 8_000_000_000_000_000n,
    });
    expect(error.message).toBe(
      'lever quote was fetched with slippage "8000000000000000", not the caller\'s "5000000000000000" (WAD). Fetch the quote with the same slippage.',
    );
  });
});

describe("ZeroExQuoteMinBuyAmountBelowSlippageError", () => {
  test("default: carries the floor comparison and asks for a new quote with the caller's slippage", () => {
    const error = new ZeroExQuoteMinBuyAmountBelowSlippageError({
      buyAmount: 1_658_936n,
      minBuyAmount: 1_650_640n,
      slippage: 5_000_900_000_000_000n,
      slippageFloor: 1_650_641n,
    });

    expect(error).toBeInstanceOf(ZeroExQuoteError);
    expect(error).toMatchObject({
      name: "ZeroExQuoteMinBuyAmountBelowSlippageError",
      buyAmount: 1_658_936n,
      minBuyAmount: 1_650_640n,
      slippage: 5_000_900_000_000_000n,
      slippageFloor: 1_650_641n,
    });
    expect(error.message).toBe(
      'Delever quote\'s minBuyAmount "1650640" is below "1650641", its buyAmount "1658936" less the caller\'s slippage "5000900000000000" (WAD), or is zero. Fetch a new quote with the caller\'s slippage.',
    );
  });
});

describe("ZeroExQuoteSignedOrderActionError", () => {
  test("default: names the signed-order action and its path and asks for a new quote without the short-lived sources", () => {
    const error = new ZeroExQuoteSignedOrderActionError({
      action: "BEBOP",
      path: "[1].candidates[0][2]",
    });

    expect(error).toBeInstanceOf(ZeroExQuoteError);
    expect(error).toMatchObject({
      name: "ZeroExQuoteSignedOrderActionError",
      action: "BEBOP",
      path: "[1].candidates[0][2]",
    });
    expect(error.message).toBe(
      "0x quote fills a signed order through Settler action BEBOP at [1].candidates[0][2], whose expiry can fall before the leverage deadline. Fetch a new quote with fetchZeroExQuote, which excludes 0x's short-lived sources.",
    );
  });
});

describe("ZeroExQuoteShortTimeBoundError", () => {
  test("default: names the call, the word and both times and asks for a new quote without the short-lived sources", () => {
    const error = new ZeroExQuoteShortTimeBoundError({
      path: "[5]",
      word: 7,
      value: 1_700_000_060n,
      deadline: 1_700_003_600n,
    });

    expect(error).toBeInstanceOf(ZeroExQuoteError);
    expect(error).toMatchObject({
      name: "ZeroExQuoteShortTimeBoundError",
      path: "[5]",
      word: 7,
      value: 1_700_000_060n,
      deadline: 1_700_003_600n,
    });
    expect(error.message).toBe(
      '0x quote\'s Settler call at [5] holds "1700000060" in word 7, which looks like a deadline before the bundle deadline "1700003600". Fetch a new quote with fetchZeroExQuote, which excludes 0x\'s short-lived sources. If the same word is refused again, offer a different amount, retry later, or exit without a swap.',
    );
  });
});

describe("ZeroExQuoteUnsupportedActionError", () => {
  test("default: names the selector and its path and asks for a new quote", () => {
    const error = new ZeroExQuoteUnsupportedActionError({
      selector: "0xdeadbeef",
      path: "[2]",
    });

    expect(error).toBeInstanceOf(ZeroExQuoteError);
    expect(error).toMatchObject({
      name: "ZeroExQuoteUnsupportedActionError",
      selector: "0xdeadbeef",
      path: "[2]",
    });
    expect(error.message).toBe(
      "0x quote's Settler action 0xdeadbeef at [2] is not one leverage accepts there. Fetch a new quote with fetchZeroExQuote.",
    );
  });
});

describe("ZeroExQuoteDeadlineMismatchError", () => {
  test("default: names the action and both deadlines and asks for a quote fetched with the bundle deadline", () => {
    const error = new ZeroExQuoteDeadlineMismatchError({
      expected: 1_700_003_600n,
      actual: 1_700_000_300n,
      action: "UNISWAPV3_VIP",
    });

    expect(error).toBeInstanceOf(ZeroExQuoteError);
    expect(error).toMatchObject({
      name: "ZeroExQuoteDeadlineMismatchError",
      expected: 1_700_003_600n,
      actual: 1_700_000_300n,
      action: "UNISWAPV3_VIP",
    });
    expect(error.message).toBe(
      '0x quote\'s Settler UNISWAPV3_VIP deadline is "1700000300", which does not match the bundle deadline "1700003600". Fetch a new quote with fetchZeroExQuote and deadline set to the bundle deadline.',
    );
  });
});

describe("quote amount mismatch errors", () => {
  test("behavior: keep expected and actual apart", () => {
    expect(
      new ZeroExQuoteSellAmountMismatchError({ expected: 100n, actual: 99n }),
    ).toMatchObject({ expected: 100n, actual: 99n });
    expect(
      new ZeroExQuoteMinAmountOutMismatchError({ expected: 100n, actual: 0n }),
    ).toMatchObject({ expected: 100n, actual: 0n });
  });

  test("behavior: explain a zero Settler minimum even when the quote floor is zero", () => {
    expect(
      new ZeroExQuoteMinAmountOutMismatchError({ expected: 0n, actual: 0n })
        .message,
    ).toBe(
      "0x swap's Settler minimum output is zero, so Settler checks no output. Fetch a new quote.",
    );
  });

  test("behavior: name both amounts when the Settler minimum is below the quote floor", () => {
    expect(
      new ZeroExQuoteMinAmountOutMismatchError({ expected: 100n, actual: 99n })
        .message,
    ).toBe(
      '0x swap\'s Settler minimum output "99" is below the quote\'s floor "100". Fetch a new quote.',
    );
  });
});

describe("ZeroExQuoteRecipientMismatchError", () => {
  test("default: names the recipient", () => {
    expect(
      new ZeroExQuoteRecipientMismatchError({ expected: bundle, actual: other })
        .message,
    ).toBe(
      `0x swap pays "${other}", expected the leverage bundle "${bundle}". Fetch a new quote that pays the leverage bundle.`,
    );
  });

  test("behavior: says a partly zero Settler slippage is why the zero recipient is checked", () => {
    const { message } = new ZeroExQuoteRecipientMismatchError({
      expected: bundle,
      actual: "0x0000000000000000000000000000000000000000",
    });

    expect(message).toContain(
      "zero recipient but a nonzero buy token or minimum output",
    );
  });
});

describe("ZeroExSettlerOperatorTargetMismatchError", () => {
  test("default", () => {
    const error = new ZeroExSettlerOperatorTargetMismatchError({
      operator: bundle,
      target: other,
    });

    expect(error).toBeInstanceOf(ZeroExQuoteError);
    expect(error).toMatchObject({ operator: bundle, target: other });
    expect(error.message).toBe(
      `0x swap target "${other}" is not its operator "${bundle}": AllowanceHolder must call the Settler it approves. Fetch a new quote.`,
    );
  });
});

describe("ZeroExQuoteRequestError", () => {
  test("behavior: asks for a plain retry only when no response arrived, on 429 or on 5xx", () => {
    for (const status of [null, 429, 500, 503]) {
      const { message } = new ZeroExQuoteRequestError({ status, code: null });

      expect(message, String(status)).toContain("Fetch the quote again.");
      expect(message, String(status)).not.toContain("Check the API key");
    }
    for (const status of [400, 401, 404]) {
      expect(
        new ZeroExQuoteRequestError({ status, code: null }).message,
        String(status),
      ).toContain(
        "Check the API key and the request, then fetch the quote again.",
      );
    }
  });
});

describe("ZeroExUnknownSwapKindError", () => {
  test("behavior: keeps a value that cannot become a string without throwing", () => {
    const kind = Object.create(null);
    const error = new ZeroExUnknownSwapKindError({ kind });

    expect(error.kind).toBe(kind);
    expect(error).toBeInstanceOf(ZeroExQuoteError);
  });
});
