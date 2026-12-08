import {
  AccrualPosition,
  MarketParams,
  MathLib,
  ORACLE_PRICE_SCALE,
} from "@morpho-org/blue-sdk";
import { ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from "@morpho-org/morpho-ts";
import {
  type Address,
  decodeFunctionData,
  encodeFunctionData,
  zeroAddress,
} from "viem";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import {
  encodeZeroExSwapData,
  registerZeroExFixtureBundle,
  zeroExFixture,
} from "../../../test/fixtures/zeroExQuote.js";
import {
  shipZeroExLeverageBundle,
  unshipZeroExLeverageBundle,
} from "../../../test/helpers/shippedZeroExLeverageBundle.js";
import {
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
} from "../../abis.js";
import { LEVERAGE_DEADLINE_WINDOW } from "../../helpers/constant.js";
import { computeCloseInterestBuffer } from "../../helpers/leverage/limits.js";
import {
  AccrualPositionUserMismatchError,
  ChainIdMismatchError,
  InvalidBigIntInputError,
  LeverageCloseBuyAboveDebtError,
  LeverageCloseEmptyPositionError,
  LeverageCloseFloorBelowDebtPlusBufferError,
  LeverageCloseInputExceedsCollateralError,
  LeverageCloseWithoutDebtError,
  LeverageLimitError,
  LeverageOraclePriceUnavailableError,
  LeverageQuoteSlippageMismatchError,
  LeverageSlippageAboveLimitError,
  MarketIdMismatchError,
  NegativeInputError,
  ZeroExInvalidTxOriginError,
  ZeroExQuoteMinAmountOutMismatchError,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTxOriginMismatchError,
  ZeroExQuoteTypeMismatchError,
  ZeroExQuoteUndecodableCalldataError,
} from "../../types/index.js";
import type {
  ZeroExExactInputQuote,
  ZeroExExactOutputQuote,
} from "../../types/zeroEx.js";
import {
  type BlueCloseData,
  type BlueCloseParams,
  blueClose,
} from "./close.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

registerZeroExFixtureBundle();

const { chainId, bundle, user, settler, loanToken, collateralToken } =
  zeroExFixture;

const TIMESTAMP = 1_800_000_000n;
const BLOCK = 38_123_456n;
const BTC = 10n ** 8n;
const USDC = 10n ** 6n;
const SLIPPAGE = 5_000_000_000_000_000n;
/** 100,000 USDC per cbBTC, Morpho oracle scale. */
const BTC_USD = (100_000n * USDC * ORACLE_PRICE_SCALE) / BTC;
/** About 10% a year, WAD-scaled per second. */
const BORROW_RATE = 3_170_979_198n;
const DEBT = 50_000n * USDC;
const NO_SWAP_EXITS = ["repay", "supplyCollateral", "repayWithdrawCollateral"];

const marketParams = new MarketParams({
  loanToken,
  collateralToken,
  oracle: "0x0000000000000000000000000000000000000001",
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
});

const makeLeverageData = (
  params: {
    readonly collateral?: bigint;
    readonly debt?: bigint;
    readonly user?: typeof user;
    readonly withoutOraclePrice?: boolean;
  } & Partial<Pick<BlueCloseData, "chainId">> = {},
): BlueCloseData => {
  const debt = params.debt ?? DEBT;
  const totalBorrowAssets = debt + 10n ** 12n;
  return {
    chainId: params.chainId ?? chainId,
    block: { number: BLOCK, timestamp: TIMESTAMP },
    borrowRate: BORROW_RATE,
    position: new AccrualPosition(
      {
        user: params.user ?? user,
        supplyShares: 0n,
        borrowShares: debt * 1_000_000n,
        collateral: params.collateral ?? BTC,
      },
      {
        params: marketParams,
        totalSupplyAssets: totalBorrowAssets * 2n,
        totalSupplyShares: totalBorrowAssets * 2_000_000n,
        totalBorrowAssets,
        totalBorrowShares: totalBorrowAssets * 1_000_000n,
        lastUpdate: TIMESTAMP,
        fee: 0n,
        price: params.withoutOraclePrice ? undefined : BTC_USD,
      },
    ),
  };
};

const leverageData = makeLeverageData();
const buffer = computeCloseInterestBuffer(leverageData);

const quoteBase = {
  chainId,
  taker: bundle,
  txOrigin: user,
  slippage: SLIPPAGE,
  sellToken: collateralToken,
  buyToken: loanToken,
  blockNumber: BLOCK,
  zid: "0x0123456789abcdef01234567",
} as const;

const keepQuote = (
  params: {
    readonly buyAmount?: bigint;
    readonly estimatedNetSellAmount?: bigint;
    readonly minAmountOut?: bigint;
    readonly deadline?: bigint;
  } = {},
): ZeroExExactOutputQuote => {
  const buyAmount = params.buyAmount ?? DEBT + buffer;
  const estimatedNetSellAmount = params.estimatedNetSellAmount ?? 50_000_003n;
  const maxSellAmount = MathLib.wMulDown(
    estimatedNetSellAmount,
    MathLib.WAD + SLIPPAGE,
  );
  return {
    ...quoteBase,
    mode: "exactOutput",
    buyAmount,
    maxSellAmount,
    estimatedNetSellAmount,
    transaction: {
      to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      value: 0n,
      data: encodeZeroExSwapData({
        operator: settler,
        token: collateralToken,
        amount: maxSellAmount,
        target: settler,
        recipient: bundle,
        buyToken: loanToken,
        minAmountOut: params.minAmountOut ?? buyAmount,
        deadline: params.deadline,
      }),
    },
  };
};

const closeParams = (
  args: Partial<BlueCloseParams["args"]> = {},
): BlueCloseParams => ({
  market: { chainId, marketParams },
  args: {
    userAddress: user,
    leverageData,
    quote: keepQuote(),
    slippage: SLIPPAGE,
    ...args,
  },
});

const decodeClose = (data: Parameters<typeof decodeFunctionData>[0]["data"]) =>
  decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data });

const expectNoSwapExits = (build: () => unknown) => {
  const error = (() => {
    try {
      build();
    } catch (failure) {
      return failure as Error;
    }
    throw new Error("expected a refusal");
  })();
  for (const exit of NO_SWAP_EXITS) {
    expect(error.message).toContain(exit);
  }
  return error;
};

describe.sequential("blueClose", () => {
  test("behavior: freezes its own copy of the data block, never the caller's", () => {
    const input = closeParams();
    const tx = blueClose(input);

    expect(tx.action.args.block).toEqual(input.args.leverageData.block);
    expect(tx.action.args.block).not.toBe(input.args.leverageData.block);
    expect(Object.isFrozen(tx.action.args.block)).toBe(true);
    expect(Object.isFrozen(input.args.leverageData.block)).toBe(false);
  });

  test("behavior: a smart account's txOrigin only changes which quote is accepted, never the transaction", () => {
    const eoa = "0x00000000000000000000000000000000000000eE" as const;
    const eoaQuote = { ...keepQuote(), txOrigin: eoa };

    expect(blueClose(closeParams({ quote: eoaQuote, txOrigin: eoa }))).toEqual(
      blueClose(closeParams({ quote: keepQuote() })),
    );
    expect(() => blueClose(closeParams({ quote: eoaQuote }))).toThrow(
      ZeroExQuoteTxOriginMismatchError,
    );
    expect(() =>
      blueClose(closeParams({ quote: keepQuote(), txOrigin: eoa })),
    ).toThrow(ZeroExQuoteTxOriginMismatchError);
  });

  test("error: LeverageOraclePriceUnavailableError on a Close with debt from leverage data without an oracle price", () => {
    const priceless = makeLeverageData({ withoutOraclePrice: true });
    expect(priceless.position.market.price).toBeUndefined();

    expect(() => blueClose(closeParams({ leverageData: priceless }))).toThrow(
      LeverageOraclePriceUnavailableError,
    );
  });

  test("behavior: a Close without debt is refused for its debt before the oracle price is checked", () => {
    const priceless = makeLeverageData({ debt: 0n, withoutOraclePrice: true });

    expect(() =>
      blueClose(closeParams({ leverageData: priceless, quote: undefined })),
    ).toThrow(LeverageCloseWithoutDebtError);
  });

  test("default: keeps collateral, buying the debt plus the interest buffer with an exact-output quote (S-15)", () => {
    const quote = keepQuote();
    const tx = blueClose(closeParams({ quote }));
    const { maxSellAmount: maxCollateralIn } = quote;

    expect(buffer).toBe(2_283_106n);
    expect(tx.to).toBe(bundle);
    expect(tx.value).toBe(0n);
    expect(decodeClose(tx.data)).toEqual({
      functionName: "zeroExLeverageBundlesV1Close",
      args: [
        {
          loanToken,
          collateralToken,
          oracle: marketParams.oracle,
          irm: marketParams.irm,
          lltv: marketParams.lltv,
        },
        maxCollateralIn,
        DEBT + buffer,
        quote.transaction.data,
        TIMESTAMP + LEVERAGE_DEADLINE_WINDOW,
      ],
    });
    expect(tx.action).toEqual({
      type: "blueClose",
      args: {
        market: marketParams.id,
        onBehalf: user,
        mode: "keepCollateral",
        maxCollateralIn,
        minLoanOut: DEBT + buffer,
        settler,
        // (collateral × price − loan × 1e36) / (collateral × price), WAD, rounded up: 0.49% below the oracle value.
        oracleDeviation: expect.objectContaining({
          status: "measured",
          deviation: 4_929_748_840_014_995n,
        }),
        deadline: TIMESTAMP + LEVERAGE_DEADLINE_WINDOW,
        block: { number: BLOCK, timestamp: TIMESTAMP },
      },
    });
    expect(Object.isFrozen(tx)).toBe(true);
  });

  test("[INV-14] error: ZeroExQuoteUndecodableCalldataError on an undecodable quote, through the shipped bundle and one only registered with registerCustomAddresses", () => {
    const quote = keepQuote();
    const data = encodeFunctionData({
      abi: zeroExAllowanceHolderAbi,
      functionName: "exec",
      args: [
        settler,
        collateralToken,
        quote.maxSellAmount,
        settler,
        "0xdeadbeef",
      ],
    });
    const params = closeParams({
      quote: { ...quote, transaction: { ...quote.transaction, data } },
    });
    expect(() => blueClose(params)).toThrow(
      ZeroExQuoteUndecodableCalldataError,
    );

    unshipZeroExLeverageBundle(chainId);
    try {
      expect(() => blueClose(params)).toThrow(
        ZeroExQuoteUndecodableCalldataError,
      );
    } finally {
      shipZeroExLeverageBundle(chainId, bundle);
    }
  });

  test("behavior: repeated builds from the same inputs are identical", () => {
    expect(blueClose(closeParams())).toEqual(blueClose(closeParams()));
  });

  test("error: LeverageCloseBuyAboveDebtError when a keep-collateral quote buys more than the debt plus the buffer, naming the expected amount", () => {
    for (const buyAmount of [DEBT + buffer + 1n, 3n * DEBT]) {
      const error = expectNoSwapExits(() =>
        blueClose(closeParams({ quote: keepQuote({ buyAmount }) })),
      );

      expect(error).toBeInstanceOf(LeverageCloseBuyAboveDebtError);
      expect(error).toMatchObject({
        buyAmount,
        debt: DEBT,
        interestBuffer: buffer,
      });
    }
  });

  test("error: LeverageCloseFloorBelowDebtPlusBufferError when a keep-collateral quote buys less than the debt plus the buffer", () => {
    for (const buyAmount of [DEBT + buffer - 1n, DEBT, DEBT - 1n]) {
      const error = expectNoSwapExits(() =>
        blueClose(closeParams({ quote: keepQuote({ buyAmount }) })),
      );

      expect(error).toBeInstanceOf(LeverageCloseFloorBelowDebtPlusBufferError);
      expect(error).toMatchObject({
        floor: buyAmount,
        debt: DEBT,
        interestBuffer: buffer,
      });
      expect(error.message).toContain(
        `is below debt "${DEBT}" plus the interest buffer "${buffer}"`,
      );
    }
  });

  test("error: on a stale market the buy amount must equal exactly the debt accrued to the data block plus the buffer", () => {
    const staleMarketParams = new MarketParams({
      ...marketParams,
      irm: "0x0000000000000000000000000000000000000006",
    });
    const base = makeLeverageData();
    const staleData: BlueCloseData = {
      ...base,
      position: new AccrualPosition(
        {
          user,
          supplyShares: 0n,
          borrowShares: base.position.borrowShares,
          collateral: base.position.collateral,
        },
        {
          ...base.position.market,
          params: staleMarketParams,
          lastUpdate: TIMESTAMP - 30n * 86_400n,
          rateAtTarget: 1_268_391_679n,
        },
      ),
    };
    const accruedDebt =
      staleData.position.accrueInterest(TIMESTAMP).borrowAssets;
    const staleBuffer = computeCloseInterestBuffer(staleData);
    const exact = accruedDebt + staleBuffer;
    expect(accruedDebt).toBeGreaterThan(staleData.position.borrowAssets);
    const build = (buyAmount: bigint) =>
      blueClose({
        market: { chainId, marketParams: staleMarketParams },
        args: {
          userAddress: user,
          leverageData: staleData,
          quote: keepQuote({ buyAmount }),
          slippage: SLIPPAGE,
        },
      });

    expect(decodeClose(build(exact).data).args?.[2]).toBe(exact);
    for (const buyAmount of [
      exact - 1n,
      staleData.position.borrowAssets + staleBuffer,
    ]) {
      expect(expectNoSwapExits(() => build(buyAmount))).toMatchObject({
        name: "LeverageCloseFloorBelowDebtPlusBufferError",
        floor: buyAmount,
        debt: accruedDebt,
        interestBuffer: staleBuffer,
      });
    }
    expect(expectNoSwapExits(() => build(exact + 1n))).toMatchObject({
      name: "LeverageCloseBuyAboveDebtError",
      buyAmount: exact + 1n,
      debt: accruedDebt,
      interestBuffer: staleBuffer,
    });
  });

  test("error: LeverageCloseInputExceedsCollateralError when maxCollateralIn exceeds the position's collateral (S-15)", () => {
    const quote = keepQuote({ estimatedNetSellAmount: BTC });

    const error = expectNoSwapExits(() => blueClose(closeParams({ quote })));
    expect(error).toBeInstanceOf(LeverageCloseInputExceedsCollateralError);
  });

  test("error: ZeroExQuoteTypeMismatchError when the quote is not an exact-output quote", () => {
    const { maxSellAmount, estimatedNetSellAmount: _, ...rest } = keepQuote();
    const exactInput: ZeroExExactInputQuote = {
      ...rest,
      mode: "exactInput",
      sellAmount: maxSellAmount,
      minBuyAmount: rest.buyAmount,
    };

    expect(() => blueClose(closeParams({ quote: exactInput }))).toThrow(
      ZeroExQuoteTypeMismatchError,
    );
  });

  test("error: ZeroExQuoteDeadlineMismatchError when the quote's permit carries 0x's default deadline, not the Close's", () => {
    const quote = keepQuote({ deadline: TIMESTAMP + 300n });

    expect(() => blueClose(closeParams({ quote }))).toThrow(
      expect.objectContaining({
        name: "ZeroExQuoteDeadlineMismatchError",
        expected: TIMESTAMP + LEVERAGE_DEADLINE_WINDOW,
        actual: TIMESTAMP + 300n,
      }),
    );
  });

  test("error: ZeroExQuoteMinAmountOutMismatchError when the Settler minimum is below the quote's buyAmount", () => {
    expect(() =>
      blueClose(
        closeParams({ quote: keepQuote({ minAmountOut: DEBT + buffer - 1n }) }),
      ),
    ).toThrow(ZeroExQuoteMinAmountOutMismatchError);
  });

  test("error: ZeroExQuoteRequiredError when the position has debt and no quote is given, naming the no-swap exits", () => {
    const error = expectNoSwapExits(() =>
      blueClose(closeParams({ quote: undefined })),
    );
    expect(error).toBeInstanceOf(ZeroExQuoteRequiredError);
  });

  test("error: LeverageCloseWithoutDebtError on a position without debt, with or without a quote, naming withdrawCollateral", () => {
    // Bundles 3bf5314 runs the swap on a position without debt, and AllowanceHolder reverts on empty calldata.
    const noDebt = makeLeverageData({ debt: 0n });

    for (const quote of [undefined, keepQuote()]) {
      const error = (() => {
        try {
          blueClose(closeParams({ leverageData: noDebt, quote }));
        } catch (thrown) {
          return thrown;
        }
      })();
      expect(error).toBeInstanceOf(LeverageCloseWithoutDebtError);
      expect(error).toBeInstanceOf(LeverageLimitError);
      expect(error).toMatchObject({
        marketId: marketParams.id,
        user,
        collateral: noDebt.position.collateral,
      });
      expect((error as Error).message).toContain(
        "market.withdrawCollateral (blueWithdrawCollateral)",
      );
    }
  });

  test("[S-16] type: blueClose takes no Close mode", () => {
    expectTypeOf<BlueCloseParams["args"]>().not.toHaveProperty("mode");
    expectTypeOf<keyof BlueCloseParams["args"]>().toEqualTypeOf<
      | "userAddress"
      | "txOrigin"
      | "leverageData"
      | "quote"
      | "slippage"
      | "swapFeePct"
      | "swapFeeRecipient"
    >();
  });

  test("behavior: a malformed txOrigin is refused before the position's debt is checked", () => {
    const noDebt = makeLeverageData({ debt: 0n });
    const build = (txOrigin?: unknown) =>
      blueClose(
        closeParams({
          leverageData: noDebt,
          quote: undefined,
          txOrigin: txOrigin as Address | undefined,
        }),
      );

    expect(() => build("0x1234")).toThrow(ZeroExInvalidTxOriginError);
    expect(() => build("0x00000000000000000000000000000000000000eE")).toThrow(
      LeverageCloseWithoutDebtError,
    );
  });

  test("error: LeverageCloseEmptyPositionError when the position has neither debt nor collateral", () => {
    const empty = makeLeverageData({ debt: 0n, collateral: 0n });

    expect(() =>
      blueClose(closeParams({ leverageData: empty, quote: undefined })),
    ).toThrow(LeverageCloseEmptyPositionError);
  });

  test("error: LeverageSlippageAboveLimitError also refuses a no-debt Close", () => {
    const noDebt = makeLeverageData({ debt: 0n });

    expect(() =>
      blueClose(
        closeParams({
          leverageData: noDebt,
          slippage: MathLib.WAD / 10n + 1n,
        }),
      ),
    ).toThrow(LeverageSlippageAboveLimitError);
  });

  test("[INV-04] error: NegativeInputError on a negative slippage for a debt-free Close", () => {
    expect(() =>
      blueClose(
        closeParams({
          leverageData: makeLeverageData({ debt: 0n }),
          slippage: -1n,
        }),
      ),
    ).toThrow(NegativeInputError);
  });

  test("[INV-04] error: a missing slippage refuses on every path before any range check", () => {
    for (const positionData of [leverageData, makeLeverageData({ debt: 0n })]) {
      for (const [field, args] of [
        ["slippage", { slippage: undefined }],
      ] as const) {
        expect(() =>
          blueClose(
            closeParams({
              leverageData: positionData,
              ...(args as unknown as object),
            }),
          ),
        ).toThrow(new InvalidBigIntInputError(field, undefined));
      }
    }
  });

  test("error: InvalidBigIntInputError on a NaN data block timestamp on both paths, before accrual", () => {
    for (const positionData of [leverageData, makeLeverageData({ debt: 0n })]) {
      expect(() =>
        blueClose(
          closeParams({
            leverageData: {
              ...positionData,
              block: { ...positionData.block, timestamp: Number.NaN },
            } as unknown as typeof positionData,
          }),
        ),
      ).toThrow(
        expect.objectContaining({
          name: "InvalidBigIntInputError",
          field: "leverageData.block.timestamp",
        }),
      );
    }
  });

  test("[INV-04] error: LeverageSlippageAboveLimitError above 10% on the swap path", () => {
    const slippage = MathLib.WAD / 10n + 1n;
    expect(() =>
      blueClose(closeParams({ slippage, quote: { ...keepQuote(), slippage } })),
    ).toThrow(LeverageSlippageAboveLimitError);
  });

  test("accepts a quote fetched with the caller's slippage", () => {
    expect(() => blueClose(closeParams())).not.toThrow();
  });

  test("error: LeverageSlippageAboveLimitError, not a quote mismatch, when the caller's slippage exceeds 10% and the quote's does not", () => {
    expect(() =>
      blueClose(closeParams({ slippage: MathLib.WAD / 10n + 1n })),
    ).toThrow(LeverageSlippageAboveLimitError);
  });

  test("error: LeverageQuoteSlippageMismatchError when the quote was fetched with another slippage", () => {
    const error = (() => {
      try {
        blueClose(closeParams({ slippage: SLIPPAGE / 2n }));
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(LeverageQuoteSlippageMismatchError);
    expect(error).toMatchObject({
      operation: "close",
      slippage: SLIPPAGE / 2n,
      quoteSlippage: SLIPPAGE,
    });
  });

  test("error: InvalidBigIntInputError, not a slippage mismatch, when the quote carries no bigint slippage", () => {
    for (const quoteSlippage of [undefined, 5e15]) {
      expect(() =>
        blueClose(
          closeParams({
            quote: {
              ...keepQuote(),
              slippage: quoteSlippage as unknown as bigint,
            },
          }),
        ),
      ).toThrow(new InvalidBigIntInputError("quote.slippage", quoteSlippage));
    }
  });

  test("error: ChainIdMismatchError when the leverage data was read on another chain", () => {
    expect(() =>
      blueClose(
        closeParams({ leverageData: makeLeverageData({ chainId: 1 }) }),
      ),
    ).toThrow(ChainIdMismatchError);
  });

  test("error: MarketIdMismatchError when the encoded tuple does not hash to its cached id", () => {
    const staleParams = Object.assign(
      Object.create(MarketParams.prototype),
      marketParams,
      { oracle: "0x0000000000000000000000000000000000000023" },
    ) as MarketParams;
    expect(staleParams.id).toBe(marketParams.id);

    expect(() =>
      blueClose({
        ...closeParams(),
        market: { chainId, marketParams: staleParams },
      }),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: MarketIdMismatchError when the position's nested market tuple does not hash to its cached id", () => {
    const data = closeParams().args.leverageData;
    const staleParams = Object.assign(
      Object.create(MarketParams.prototype),
      marketParams,
      { lltv: marketParams.lltv - 1n },
    ) as MarketParams;
    expect(staleParams.id).toBe(marketParams.id);
    const market = Object.assign(
      Object.create(Object.getPrototypeOf(data.position.market)),
      data.position.market,
      { params: staleParams },
    );
    const position = Object.assign(
      Object.create(Object.getPrototypeOf(data.position)),
      data.position,
      { _market: market },
    ) as typeof data.position;

    expect(() =>
      blueClose(closeParams({ leverageData: { ...data, position } })),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: MarketIdMismatchError when only the position's nested market tuple is another market's", () => {
    const data = makeLeverageData();
    const otherParams = new MarketParams({
      ...marketParams,
      oracle: "0x0000000000000000000000000000000000000023",
    });
    const market = Object.assign(
      Object.create(Object.getPrototypeOf(data.position.market)),
      data.position.market,
      { params: otherParams },
    );
    const position = Object.assign(
      Object.create(Object.getPrototypeOf(data.position)),
      data.position,
      { _market: market },
    ) as typeof data.position;
    expect(position.marketId).toBe(marketParams.id);
    expect(position.market.params.id).toBe(otherParams.id);

    expect(() =>
      blueClose(closeParams({ leverageData: { ...data, position } })),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: AccrualPositionUserMismatchError when the leverage data position belongs to another user", () => {
    expect(() =>
      blueClose(
        closeParams({
          leverageData: makeLeverageData({
            user: "0x0000000000000000000000000000000000000Bad",
          }),
        }),
      ),
    ).toThrow(AccrualPositionUserMismatchError);
  });
});
