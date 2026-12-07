import { MarketParams, MathLib } from "@morpho-org/blue-sdk";
import { getChainAddress, NATIVE_ADDRESS } from "@morpho-org/morpho-ts";
import { decodeFunctionData } from "viem";
import { describe, expect, test, vi } from "vitest";
import {
  BTC,
  btcPrice,
  DELEVER_SLIPPAGE,
  DELEVER_TIMESTAMP,
  deleverMarketParams,
  makeDeleverData,
  makeDeleverExactOutputQuote,
  makeDeleverQuote,
  USDC,
} from "../../../test/fixtures/zeroExDelever.js";
import {
  registerZeroExFixtureBundle,
  zeroExFixture,
} from "../../../test/fixtures/zeroExQuote.js";
import { zeroExLeverageBundlesV1Abi } from "../../abis.js";
import { getExecutionMaxLtv, getSafeLtv } from "../../helpers/ltv.js";
import {
  AccrualPositionUserMismatchError,
  ChainIdMismatchError,
  InvalidBigIntInputError,
  LeverageOraclePriceUnavailableError,
  LeverageQuoteSlippageMismatchError,
  LeverageSlippageAboveLimitError,
  LeverageWorstFillLtvError,
  MarketIdMismatchError,
  NegativeInputError,
  RepayExceedsDebtError,
  RepaySharesExceedDebtError,
  WithdrawExceedsCollateralError,
  ZeroExExactOutputUnsupportedError,
  ZeroExQuoteAmountExceedsCapError,
  ZeroExQuoteInvalidModeError,
  ZeroExQuoteMinAmountOutMismatchError,
  ZeroExQuoteRequiredError,
  ZeroExQuoteSellAmountMismatchError,
  ZeroExQuoteTxOriginMismatchError,
  ZeroExQuoteUndecodableCalldataError,
} from "../../types/index.js";
import type { ZeroExQuote } from "../../types/zeroEx.js";
import { type BlueDeleverParams, blueDelever } from "./delever.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

registerZeroExFixtureBundle();

const params = ({
  market = {
    chainId: zeroExFixture.chainId,
    marketParams: deleverMarketParams,
  },
  metadata,
  ...args
}: Partial<BlueDeleverParams["args"]> &
  Partial<
    Pick<BlueDeleverParams, "market" | "metadata">
  > = {}): BlueDeleverParams => ({
  market,
  args: {
    leverageData: makeDeleverData({
      collateral: BTC / 10n,
      debt: 8_000n * USDC,
    }),
    userAddress: zeroExFixture.user,
    quote: makeDeleverQuote(),
    slippage: DELEVER_SLIPPAGE,
    ...args,
  },
  metadata,
});

const decode = (data: `0x${string}`) =>
  decodeFunctionData({ abi: zeroExLeverageBundlesV1Abi, data });

describe("[INV-01] Deposit routing", () => {
  test("[INV-16] behavior: reports the worst fill's oracle deviation as measured, never refusing on it, even 17.5% below the oracle", () => {
    // At $120,000 the 0.01 cbBTC sold is worth 1,200 USDC and the worst fill repays 990 USDC: 17.5% below the oracle,
    // past Lever's 15% block, while the LTV still falls from 66.7% to 64.9%.
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 8_000n * USDC,
      oraclePrice: btcPrice(120_000n),
    });

    expect(
      blueDelever(params({ leverageData })).action.args.oracleDeviation,
    ).toEqual({
      status: "measured",
      worstPrice: btcPrice(99_000n),
      oraclePrice: btcPrice(120_000n),
      deviation: 175_000_000_000_000_000n,
    });
  });

  test("error: LeverageOraclePriceUnavailableError when the oracle price is zero, naming the no-swap exits", () => {
    expect(() =>
      blueDelever(
        params({
          leverageData: makeDeleverData({
            collateral: BTC / 10n,
            debt: 8_000n * USDC,
            oraclePrice: 0n,
          }),
        }),
      ),
    ).toThrow(LeverageOraclePriceUnavailableError);
  });

  test("blueDelever targets the chain's registered ZeroExLeverageBundlesV1", () => {
    const tx = blueDelever(params());

    expect(tx.to).toBe(
      getChainAddress(zeroExFixture.chainId, "bundles.zeroExLeverageBundlesV1"),
    );
    expect(tx.value).toBe(0n);
  });
});

describe("blueDelever", () => {
  test("behavior: freezes its own copy of the data block, never the caller's", () => {
    const input = params();
    const tx = blueDelever(input);

    expect(tx.action.args.block).toEqual(input.args.leverageData.block);
    expect(tx.action.args.block).not.toBe(input.args.leverageData.block);
    expect(Object.isFrozen(tx.action.args.block)).toBe(true);
    expect(Object.isFrozen(input.args.leverageData.block)).toBe(false);
  });

  test("behavior: a smart account's txOrigin only changes which quote is accepted, never the transaction", () => {
    const eoa = "0x00000000000000000000000000000000000000eE" as const;
    const quote = { ...makeDeleverQuote(), txOrigin: eoa };

    expect(blueDelever(params({ quote, txOrigin: eoa }))).toEqual(
      blueDelever(params()),
    );
    expect(() => blueDelever(params({ quote }))).toThrow(
      ZeroExQuoteTxOriginMismatchError,
    );
    expect(() => blueDelever(params({ txOrigin: eoa }))).toThrow(
      ZeroExQuoteTxOriginMismatchError,
    );
  });

  test("default", () => {
    const input = params();
    const tx = blueDelever(input);
    const debt = input.args.leverageData.position.borrowAssets;
    const collateral = input.args.leverageData.position.collateral;
    const collateralValueOf = (amount: bigint) =>
      MathLib.mulDivDown(amount, btcPrice(100_000n), 10n ** 36n);
    const maxLtv = getExecutionMaxLtv({
      ltv: MathLib.wDivUp(
        debt - 990n * USDC,
        collateralValueOf(collateral - BTC / 100n),
      ),
      cap: MathLib.wDivUp(debt, collateralValueOf(collateral)),
    });

    expect(tx.to).toBe(zeroExFixture.bundle);
    expect(tx.value).toBe(0n);
    expect(Object.isFrozen(tx)).toBe(true);
    const { functionName, args } = decode(tx.data);
    expect(functionName).toBe("zeroExLeverageBundlesV1Delever");
    expect(args).toEqual([
      {
        loanToken: deleverMarketParams.loanToken,
        collateralToken: deleverMarketParams.collateralToken,
        oracle: deleverMarketParams.oracle,
        irm: deleverMarketParams.irm,
        lltv: deleverMarketParams.lltv,
      },
      BTC / 100n,
      990n * USDC,
      input.args.quote.transaction.data,
      maxLtv,
      DELEVER_TIMESTAMP + 3_600n,
    ]);
    expect(tx.action).toMatchObject({
      type: "blueDelever",
      args: {
        market: deleverMarketParams.id,
        onBehalf: zeroExFixture.user,
        maxCollateralToSell: BTC / 100n,
        minRepayAssets: 990n * USDC,
        maxLtv,
        deadline: DELEVER_TIMESTAMP + 3_600n,
        settler: zeroExFixture.settler,
        block: { number: 38_123_456n, timestamp: DELEVER_TIMESTAMP },
      },
    });
  });

  test("behavior: signs the quote's minBuyAmount as minRepayAssets when it sits above the slippage floor, never a recomputed floor", () => {
    // 995 USDC: valid for the 1% slippage, above the 990 USDC floor buyAmount × (1 − slippage).
    const quote = makeDeleverQuote({ minBuyAmount: 995n * USDC });
    const tx = blueDelever(params({ quote }));

    expect(decode(tx.data).args[2]).toBe(995n * USDC);
    expect(tx.action.args.minRepayAssets).toBe(995n * USDC);
  });

  test("[INV-12] behavior: maxLtv uses the debt accrued to the deadline, above the data-block debt", () => {
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 5_000n * USDC,
      rateAtTarget: (MathLib.WAD * 4n) / 100n / 31_536_000n,
    });
    const deadline = DELEVER_TIMESTAMP + 3_600n;
    const collateralValueOf = (amount: bigint) =>
      MathLib.mulDivDown(amount, btcPrice(100_000n), 10n ** 36n);
    const { collateral, borrowAssets } = leverageData.position;
    const debtAtDeadline =
      leverageData.position.accrueInterest(deadline).borrowAssets;
    const signedFor = (debt: bigint) =>
      getExecutionMaxLtv({
        ltv: MathLib.wDivUp(
          debt - 990n * USDC,
          collateralValueOf(collateral - BTC / 100n),
        ),
        cap: MathLib.wDivUp(debt, collateralValueOf(collateral)),
      });

    const tx = blueDelever(params({ leverageData }));

    expect(debtAtDeadline).toBeGreaterThan(borrowAssets);
    expect(tx.action.args.maxLtv).toBe(signedFor(debtAtDeadline));
    expect(decode(tx.data).args[4]).toBe(signedFor(debtAtDeadline));
    expect(tx.action.args.maxLtv).toBeGreaterThan(signedFor(borrowAssets));
  });

  test("[INV-14] error: ZeroExQuoteUndecodableCalldataError when the quote's calldata is not an AllowanceHolder exec call", () => {
    const deleverQuote = makeDeleverQuote();
    const quote = {
      ...deleverQuote,
      transaction: { ...deleverQuote.transaction, data: "0xdeadbeef" as const },
    };

    expect(() => blueDelever(params({ quote }))).toThrow(
      ZeroExQuoteUndecodableCalldataError,
    );
  });

  test("behavior: pure, so repeated builds are equal", () => {
    const input = params();
    expect(blueDelever(input)).toEqual(blueDelever(input));
  });

  test("behavior: appends metadata", () => {
    const plain = blueDelever(params());
    const tagged = blueDelever(params({ metadata: { origin: "a1b2c3d4" } }));
    expect(tagged.data.startsWith(plain.data)).toBe(true);
    expect(tagged.data.length).toBeGreaterThan(plain.data.length);
  });

  test("behavior: [S-13] a position past LLTV − 0.5% delevers when the worst fill lowers its LTV", () => {
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 8_580n * USDC,
    });
    expect(leverageData.position.ltv).toBeGreaterThan(
      getSafeLtv(deleverMarketParams.lltv),
    );

    const tx = blueDelever(params({ leverageData }));
    const collateralValueOf = (amount: bigint) =>
      MathLib.mulDivDown(amount, btcPrice(100_000n), 10n ** 36n);

    expect(tx.action.args.maxLtv).toBe(
      getExecutionMaxLtv({
        ltv: MathLib.wDivUp(
          leverageData.position.borrowAssets - 990n * USDC,
          collateralValueOf(BTC / 10n - BTC / 100n),
        ),
        cap: leverageData.position.ltv ?? 0n,
      }),
    );
    expect(tx.action.args.maxLtv).toBeLessThan(leverageData.position.ltv ?? 0n);
  });

  test("error: [S-13] LeverageWorstFillLtvError (maxLtv) when the worst fill would raise the LTV", () => {
    // The market oracle values the collateral 20% above the swap, so selling it raises the LTV
    // (85.6% → 85.9%) while staying below the 86% LLTV.
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 10_272n * USDC,
      oraclePrice: btcPrice(120_000n),
    });
    expect(leverageData.position.ltv).toBeGreaterThan(
      getSafeLtv(deleverMarketParams.lltv),
    );

    const error = (() => {
      try {
        blueDelever(params({ leverageData }));
      } catch (failure) {
        return failure;
      }
    })();

    expect(error).toBeInstanceOf(LeverageWorstFillLtvError);
    expect(error).toMatchObject({ operation: "delever", check: "maxLtv" });
  });

  test("error: [S-14] RepayExceedsDebtError when the repay floor exceeds the debt", () => {
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 900n * USDC,
    });

    expect(() => blueDelever(params({ leverageData }))).toThrow(
      RepayExceedsDebtError,
    );
  });

  test("error: ZeroExQuoteInvalidModeError for a quote that is neither exact input nor exact output", () => {
    const quote = {
      ...makeDeleverQuote(),
      mode: "exactBoth",
    } as unknown as ZeroExQuote;

    expect(() => blueDelever(params({ quote }))).toThrow(
      expect.objectContaining({
        name: "ZeroExQuoteInvalidModeError",
        actual: "exactBoth",
      }),
    );
    expect(() => blueDelever(params({ quote }))).toThrow(
      ZeroExQuoteInvalidModeError,
    );
  });

  test("behavior: an exact-input Delever records its swap mode as exactInput", () => {
    expect(blueDelever(params()).action.args.swapMode).toBe("exactInput");
  });

  test("error: ZeroExQuoteDeadlineMismatchError when the quote's permit carries 0x's default deadline, not the Delever's", () => {
    const quote = makeDeleverQuote({ deadline: DELEVER_TIMESTAMP + 300n });

    expect(() => blueDelever(params({ quote }))).toThrow(
      expect.objectContaining({
        name: "ZeroExQuoteDeadlineMismatchError",
        expected: DELEVER_TIMESTAMP + 3_600n,
        actual: DELEVER_TIMESTAMP + 300n,
      }),
    );
  });

  test("behavior: accepts a quote fetched with the caller's slippage", () => {
    const quote = makeDeleverQuote();
    expect(quote.slippage).toBe(DELEVER_SLIPPAGE);
    expect(
      blueDelever(params({ quote, slippage: DELEVER_SLIPPAGE })).action.type,
    ).toBe("blueDelever");
  });

  test("error: LeverageSlippageAboveLimitError, not a quote mismatch, when the caller's slippage exceeds 10% and the quote's does not", () => {
    expect(() =>
      blueDelever(params({ slippage: MathLib.WAD / 10n + 1n })),
    ).toThrow(LeverageSlippageAboveLimitError);
  });

  test("error: NegativeInputError, not a quote mismatch, on a negative slippage", () => {
    expect(() => blueDelever(params({ slippage: -1n }))).toThrow(
      NegativeInputError,
    );
  });

  test("error: LeverageQuoteSlippageMismatchError when the quote was fetched with another slippage", () => {
    expect(() =>
      blueDelever(params({ slippage: DELEVER_SLIPPAGE / 2n })),
    ).toThrow(LeverageQuoteSlippageMismatchError);
  });

  test("error: InvalidBigIntInputError, not a slippage mismatch, when the quote carries no bigint slippage", () => {
    for (const quoteSlippage of [undefined, 5e15]) {
      expect(() =>
        blueDelever(
          params({
            quote: {
              ...makeDeleverQuote(),
              slippage: quoteSlippage as unknown as bigint,
            },
          }),
        ),
      ).toThrow(new InvalidBigIntInputError("quote.slippage", quoteSlippage));
    }
  });

  test("error: MarketIdMismatchError when the encoded tuple does not hash to its cached id", () => {
    const staleParams = Object.assign(
      Object.create(MarketParams.prototype),
      deleverMarketParams,
      { oracle: "0x0000000000000000000000000000000000000023" },
    ) as MarketParams;
    expect(staleParams.id).toBe(deleverMarketParams.id);
    expect(() =>
      blueDelever(
        params({
          leverageData: makeDeleverData({
            collateral: BTC / 10n,
            debt: 8_000n * USDC,
            marketParams: staleParams,
          }),
        }),
      ),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: MarketIdMismatchError when the caller's expected tuple does not hash to its cached id", () => {
    const staleParams = Object.assign(
      Object.create(MarketParams.prototype),
      deleverMarketParams,
      { oracle: "0x0000000000000000000000000000000000000023" },
    ) as MarketParams;
    expect(staleParams.id).toBe(deleverMarketParams.id);
    expect(() =>
      blueDelever(
        params({
          market: { chainId: zeroExFixture.chainId, marketParams: staleParams },
        }),
      ),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: MarketIdMismatchError when the position's marketId names another market than its valid tuple", () => {
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 8_000n * USDC,
      marketParams: new MarketParams({
        ...deleverMarketParams,
        oracle: "0x0000000000000000000000000000000000000023",
      }),
    });
    const position = Object.assign(
      Object.create(Object.getPrototypeOf(leverageData.position)),
      leverageData.position,
      { marketId: deleverMarketParams.id },
    ) as typeof leverageData.position;
    expect(() =>
      blueDelever(params({ leverageData: { ...leverageData, position } })),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: MarketIdMismatchError when the position's nested market tuple does not hash to its cached id", () => {
    const data = params().args.leverageData;
    const staleParams = Object.assign(
      Object.create(MarketParams.prototype),
      deleverMarketParams,
      { lltv: deleverMarketParams.lltv - 1n },
    ) as MarketParams;
    expect(staleParams.id).toBe(deleverMarketParams.id);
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
      blueDelever(params({ leverageData: { ...data, position } })),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: MarketIdMismatchError when only the position's marketId differs from matching tuples", () => {
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 8_000n * USDC,
      marketParams: deleverMarketParams,
    });
    const position = Object.assign(
      Object.create(Object.getPrototypeOf(leverageData.position)),
      leverageData.position,
      { marketId: `0x${"02".repeat(32)}` },
    ) as typeof leverageData.position;
    expect(position.market.params.id).toBe(deleverMarketParams.id);
    expect(() =>
      blueDelever(params({ leverageData: { ...leverageData, position } })),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: ChainIdMismatchError when the leverage data was read on another chain than the expected market's", () => {
    expect(() =>
      blueDelever(
        params({
          market: { chainId: 1, marketParams: deleverMarketParams },
        }),
      ),
    ).toThrow(ChainIdMismatchError);
  });

  test("error: MarketIdMismatchError when the leverage data is for another market than the expected one", () => {
    const otherMarket = new MarketParams({
      ...deleverMarketParams,
      lltv: deleverMarketParams.lltv - 1n,
    });

    expect(() =>
      blueDelever(
        params({
          market: { chainId: zeroExFixture.chainId, marketParams: otherMarket },
        }),
      ),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: InvalidBigIntInputError instead of a TypeError when the slippage is a number", () => {
    expect(() =>
      blueDelever(params({ slippage: 5e15 as unknown as bigint })),
    ).toThrow(InvalidBigIntInputError);
  });

  test("error: ZeroExQuoteRequiredError, not a TypeError, when no quote is given", () => {
    expect(() =>
      blueDelever(params({ quote: undefined as unknown as ZeroExQuote })),
    ).toThrow(ZeroExQuoteRequiredError);
  });

  test("error: AccrualPositionUserMismatchError when the leverage data belongs to another user", () => {
    expect(() =>
      blueDelever(
        params({ userAddress: "0x0000000000000000000000000000000000000Bad" }),
      ),
    ).toThrow(AccrualPositionUserMismatchError);
  });

  test("error: ZeroExQuoteAmountExceedsCapError when AllowanceHolder may pull more than maxCollateralToSell", () => {
    expect(() =>
      blueDelever(
        params({ quote: makeDeleverQuote({ swapInput: BTC / 100n + 1n }) }),
      ),
    ).toThrow(ZeroExQuoteAmountExceedsCapError);
  });
});

describe("blueDelever with an exact-output quote", () => {
  test("default: repays exactly the quote's buyAmount and sells at most its maxSellAmount", () => {
    const quote = makeDeleverExactOutputQuote({
      maxSellAmount: BTC / 100n,
      buyAmount: 980n * USDC,
    });
    const input = params({ quote });
    const tx = blueDelever(input);
    const debt = input.args.leverageData.position.borrowAssets;
    const collateral = input.args.leverageData.position.collateral;
    const collateralValueOf = (amount: bigint) =>
      MathLib.mulDivDown(amount, btcPrice(100_000n), 10n ** 36n);
    const maxLtv = getExecutionMaxLtv({
      ltv: MathLib.wDivUp(
        debt - 980n * USDC,
        collateralValueOf(collateral - BTC / 100n),
      ),
      cap: MathLib.wDivUp(debt, collateralValueOf(collateral)),
    });

    expect(tx.to).toBe(zeroExFixture.bundle);
    expect(tx.value).toBe(0n);
    expect(Object.isFrozen(tx)).toBe(true);
    const { functionName, args } = decode(tx.data);
    expect(functionName).toBe("zeroExLeverageBundlesV1Delever");
    expect(args).toEqual([
      {
        loanToken: deleverMarketParams.loanToken,
        collateralToken: deleverMarketParams.collateralToken,
        oracle: deleverMarketParams.oracle,
        irm: deleverMarketParams.irm,
        lltv: deleverMarketParams.lltv,
      },
      BTC / 100n,
      980n * USDC,
      quote.transaction.data,
      maxLtv,
      DELEVER_TIMESTAMP + 3_600n,
    ]);
    expect(tx.action).toMatchObject({
      type: "blueDelever",
      args: {
        market: deleverMarketParams.id,
        onBehalf: zeroExFixture.user,
        maxCollateralToSell: BTC / 100n,
        minRepayAssets: 980n * USDC,
        maxLtv,
        deadline: DELEVER_TIMESTAMP + 3_600n,
        swapMode: "exactOutput",
        settler: zeroExFixture.settler,
        block: { number: 38_123_456n, timestamp: DELEVER_TIMESTAMP },
      },
    });
  });

  test("behavior: signs the same bounds, maxLtv and oracle deviation as an exact-input quote with the same worst fill", () => {
    // The exact-input default sells 0.01 cbBTC with a 990 USDC floor; the exact-output default buys 990 USDC for at
    // most 0.01 cbBTC, so the worst fill is the same and only the swap data and the recorded mode differ.
    const exactInput = blueDelever(params()).action.args;
    const exactOutput = blueDelever(
      params({ quote: makeDeleverExactOutputQuote() }),
    ).action.args;

    expect({ ...exactOutput, swapMode: "exactInput" }).toEqual(exactInput);
  });

  test("error: LeverageQuoteSlippageMismatchError when the quote was fetched with another slippage", () => {
    const quote = makeDeleverExactOutputQuote({
      slippage: DELEVER_SLIPPAGE / 2n,
    });

    expect(() => blueDelever(params({ quote }))).toThrow(
      LeverageQuoteSlippageMismatchError,
    );
  });

  test("error: LeverageSlippageAboveLimitError above 10%, before the quote's slippage is compared", () => {
    const slippage = MathLib.WAD / 10n + 1n;
    const quote = makeDeleverExactOutputQuote({ slippage });

    expect(() => blueDelever(params({ quote, slippage }))).toThrow(
      LeverageSlippageAboveLimitError,
    );
  });

  test("error: [S-14] RepayExceedsDebtError when the quote buys more than the debt", () => {
    const quote = makeDeleverExactOutputQuote({ buyAmount: 8_001n * USDC });

    expect(() => blueDelever(params({ quote }))).toThrow(RepayExceedsDebtError);
  });

  test("error: RepaySharesExceedDebtError when the repay rounds to more shares than the position holds", () => {
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 990n * USDC,
    });
    const debt = leverageData.position.borrowAssets;
    const quote = makeDeleverExactOutputQuote({ buyAmount: debt });

    expect(() => blueDelever(params({ leverageData, quote }))).toThrow(
      RepaySharesExceedDebtError,
    );
  });

  test("error: WithdrawExceedsCollateralError when maxSellAmount exceeds the collateral", () => {
    const quote = makeDeleverExactOutputQuote({
      maxSellAmount: BTC / 10n + 1n,
    });

    expect(() => blueDelever(params({ quote }))).toThrow(
      WithdrawExceedsCollateralError,
    );
  });

  test("error: LeverageWorstFillLtvError when selling maxSellAmount for only buyAmount would raise the LTV", () => {
    // 0.01 cbBTC is worth 1,000 USDC; repaying only 500 USDC for it raises the 80% LTV.
    const quote = makeDeleverExactOutputQuote({ buyAmount: 500n * USDC });

    expect(() => blueDelever(params({ quote }))).toThrow(
      expect.objectContaining({
        name: "LeverageWorstFillLtvError",
        operation: "delever",
      }),
    );
  });

  test("error: ZeroExQuoteSellAmountMismatchError when the AllowanceHolder amount is not maxSellAmount", () => {
    const quote = makeDeleverExactOutputQuote({ swapInput: BTC / 100n - 1n });

    expect(() => blueDelever(params({ quote }))).toThrow(
      ZeroExQuoteSellAmountMismatchError,
    );
  });

  test("error: ZeroExQuoteAmountExceedsCapError when the AllowanceHolder amount exceeds maxSellAmount", () => {
    const quote = makeDeleverExactOutputQuote({ swapInput: BTC / 100n + 1n });

    expect(() => blueDelever(params({ quote }))).toThrow(
      ZeroExQuoteAmountExceedsCapError,
    );
  });

  test("[INV-14] error: ZeroExQuoteMinAmountOutMismatchError when the Settler floor is below buyAmount", () => {
    const quote = makeDeleverExactOutputQuote({
      minAmountOut: 990n * USDC - 1n,
    });

    expect(() => blueDelever(params({ quote }))).toThrow(
      ZeroExQuoteMinAmountOutMismatchError,
    );
  });

  test("error: ZeroExExactOutputUnsupportedError between the native and wrapped-native token", () => {
    const marketParams = new MarketParams({
      ...deleverMarketParams,
      collateralToken: zeroExFixture.wNative,
      loanToken: NATIVE_ADDRESS,
    });
    const leverageData = makeDeleverData({
      collateral: BTC / 10n,
      debt: 8_000n * USDC,
      marketParams,
    });
    const quote = makeDeleverExactOutputQuote({
      sellToken: zeroExFixture.wNative,
      buyToken: NATIVE_ADDRESS,
    });

    expect(() =>
      blueDelever(
        params({
          market: { chainId: zeroExFixture.chainId, marketParams },
          leverageData,
          quote,
        }),
      ),
    ).toThrow(ZeroExExactOutputUnsupportedError);
  });
});
