import {
  MarketParams,
  MathLib,
  VaultV2MorphoMarketV1AdapterV2,
} from "@morpho-org/blue-sdk";
import {
  type Address,
  decodeFunctionData,
  maxUint256,
  zeroAddress,
} from "viem";
import { beforeAll, describe, expect, test, vi } from "vitest";
import {
  LEVER_BLOCK,
  LEVER_SLIPPAGE,
  LEVER_TIMESTAMP,
  leverMarketParams,
  makeLeverData,
  makeLeverQuote,
  WETH_USDC_PRICE,
  wNativeLeverMarketParams,
} from "../../../test/fixtures/lever.js";
import {
  registerZeroExFixtureBundle,
  zeroExFixture,
} from "../../../test/fixtures/zeroExQuote.js";
import { zeroExLeverageBundlesV1Abi } from "../../abis.js";
import { getExecutionMaxLtv, getSafeLtv } from "../../helpers/ltv.js";
import {
  AccrualPositionUserMismatchError,
  ChainIdMismatchError,
  InputExceedsMaxError,
  InvalidBigIntInputError,
  InvalidVaultV2BlueReallocationShapeError,
  LeverageInsufficientLiquidityError,
  LeverageOraclePriceDeviationError,
  LeverageOraclePriceUnavailableError,
  LeverageQuoteSlippageMismatchError,
  LeverageReallocationExceedsBorrowError,
  LeverageReallocationPenaltyAboveLimitError,
  LeverageSlippageAboveLimitError,
  LeverageUnsupportedChainError,
  LeverageWorstFillLtvError,
  MarketIdMismatchError,
  NativeAmountOnNonWNativeAssetError,
  NegativeInputError,
  type VaultV2BlueReallocation,
  type ZeroExQuote,
  ZeroExQuoteAmountExceedsCapError,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTxOriginMismatchError,
  ZeroExQuoteTypeMismatchError,
  ZeroExQuoteUndecodableCalldataError,
} from "../../types/index.js";
import { type BlueLeverParams, blueLever } from "./lever.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const { chainId, bundle, user, settler } = zeroExFixture;
const ONE_PCT = MathLib.WAD / 100n;
const MAX_LTV = getSafeLtv(leverMarketParams.lltv);
// The default worst fill: 1,005 USDC borrowed against 0.02 cbBTC at 100,000 USDC per cbBTC.
const SIGNED_MAX_LTV = getExecutionMaxLtv({
  ltv: MathLib.wDivUp(1_005_000_000n, 2_000_000_000n),
  cap: MAX_LTV,
});

beforeAll(() => {
  registerZeroExFixtureBundle();
});

const leverParams = (
  overrides: Partial<BlueLeverParams["args"]> = {},
): BlueLeverParams => ({
  market: { chainId, marketParams: leverMarketParams },
  args: {
    userAddress: user,
    leverageData: makeLeverData(),
    quote: makeLeverQuote(),
    slippage: LEVER_SLIPPAGE,
    collateralAssets: 1_000_000n,
    loanAssets: 0n,
    ...overrides,
  },
});

const decodeLever = (data: `0x${string}`) => {
  const { args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data,
  });
  if (args === undefined) {
    throw new TypeError("Lever calldata decodes to no arguments.");
  }
  return args;
};

const vault: Address = "0x0000000000000000000000000000000000000456";
const adapter: Address = "0x0000000000000000000000000000000000000123";
const penalty = MathLib.WAD / 1_000n;

const allocator = (vaultPenalty = penalty) => ({
  publicAllocatorConfigs: {
    [vault]: { canPullFromIdle: true, penalty: vaultPenalty },
  },
  activeAdapters: { [vault]: new Set([adapter]) },
  marketPublicAllocatorConfigs: {
    [vault]: {
      [VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
        adapter,
        leverMarketParams,
      )]: {
        vault,
        adapter,
        absoluteCap: 10n ** 15n,
        canPullFromMarket: false,
      },
    },
  },
});

const idleReallocation = (
  assets: bigint,
  rate = penalty,
): VaultV2BlueReallocation => ({
  vault,
  from: { type: "idle" },
  to: { adapter },
  assets,
  penalty: rate,
});

describe("blueLever", () => {
  describe("nativeAmount", () => {
    const wNative = zeroExFixture.wNative;
    const wNativeParams = (
      overrides: Partial<BlueLeverParams["args"]> = {},
    ): BlueLeverParams => ({
      market: { chainId, marketParams: wNativeLeverMarketParams },
      args: {
        userAddress: user,
        leverageData: makeLeverData({
          marketParams: wNativeLeverMarketParams,
          price: WETH_USDC_PRICE,
        }),
        // 0.4 WETH for at most 1,206 USDC.
        quote: makeLeverQuote({
          buyToken: wNative,
          buyAmount: 4n * 10n ** 17n,
          estimatedNetSellAmount: 1_200_000_000n,
        }),
        slippage: LEVER_SLIPPAGE,
        collateralAssets: 2n * 10n ** 17n,
        loanAssets: 0n,
        ...overrides,
      },
    });

    test("error: LeverageUnsupportedChainError before the wNative lookup on a chain without a bundle", () => {
      const unsupported = 999_999;
      const params = wNativeParams({ nativeAmount: 1n });
      expect(() =>
        blueLever({
          ...params,
          market: { ...params.market, chainId: unsupported },
          args: {
            ...params.args,
            leverageData: { ...params.args.leverageData, chainId: unsupported },
          },
        }),
      ).toThrow(LeverageUnsupportedChainError);
    });

    test("default: sends nativeAmount as value and names the chain's wNative as wrappedNative", () => {
      const tx = blueLever(wNativeParams({ nativeAmount: 2n * 10n ** 17n }));
      const args = decodeLever(tx.data);

      expect(tx.value).toBe(2n * 10n ** 17n);
      expect(args[10]).toBe(wNative);
      expect(args[1]).toBe(2n * 10n ** 17n);
      expect(tx.action.args.collateralAssets).toBe(2n * 10n ** 17n);
    });

    test("behavior: a nativeAmount below the wNative pull wraps only that part", () => {
      const tx = blueLever(wNativeParams({ nativeAmount: 1n }));

      expect(tx.value).toBe(1n);
      expect(decodeLever(tx.data)[10]).toBe(wNative);
    });

    test("behavior: an omitted or zero nativeAmount sends no value and the zero address", () => {
      for (const nativeAmount of [undefined, 0n]) {
        const tx = blueLever(wNativeParams({ nativeAmount }));
        expect(tx.value).toBe(0n);
        expect(decodeLever(tx.data)[10]).toBe(zeroAddress);
      }
    });

    test("error: InputExceedsMaxError when nativeAmount exceeds the wNative pull", () => {
      expect(() =>
        blueLever(wNativeParams({ nativeAmount: 2n * 10n ** 17n + 1n })),
      ).toThrow(InputExceedsMaxError);
    });

    test("error: NativeAmountOnNonWNativeAssetError when neither market token is wNative", () => {
      expect(() => blueLever(leverParams({ nativeAmount: 1n }))).toThrow(
        NativeAmountOnNonWNativeAssetError,
      );
    });

    test.each([
      [1 as unknown as bigint, InvalidBigIntInputError],
      [-1n, NegativeInputError],
      [maxUint256 + 1n, InputExceedsMaxError],
    ])(
      "error: a malformed nativeAmount %s throws %o",
      (nativeAmount, error) => {
        expect(() => blueLever(wNativeParams({ nativeAmount }))).toThrow(error);
      },
    );
  });

  test("error: LeverageReallocationExceedsBorrowError on any reallocation of a Lever that borrows nothing, which the bundle refuses with InconsistentBorrowInput", () => {
    // The deposit covers the quote's whole swap cap plus the reallocation's 1 wei penalty: the Lever borrows nothing.
    const quote = makeLeverQuote();
    const params = leverParams({
      loanAssets: quote.maxSellAmount + 1n,
      leverageData: makeLeverData({ reallocationData: allocator() }),
      reallocations: [idleReallocation(1n)],
    });

    expect(() => blueLever(params)).toThrow(
      LeverageReallocationExceedsBorrowError,
    );
    expect(
      blueLever(leverParams({ loanAssets: quote.maxSellAmount })).action.args
        .maxBorrowAssets,
    ).toBe(0n);
  });

  test("behavior: freezes its own copy of the data block, never the caller's", () => {
    const params = leverParams();
    const tx = blueLever(params);

    expect(tx.action.args.block).toEqual(params.args.leverageData.block);
    expect(tx.action.args.block).not.toBe(params.args.leverageData.block);
    expect(Object.isFrozen(tx.action.args.block)).toBe(true);
    expect(Object.isFrozen(params.args.leverageData.block)).toBe(false);
  });

  test("default: encodes the Lever with the computed limits in the contract's argument order", () => {
    const params = leverParams();
    const tx = blueLever(params);

    expect(tx.to).toBe(bundle);
    expect(tx.value).toBe(0n);
    expect(Object.isFrozen(tx)).toBe(true);
    expect(Object.isFrozen(tx.action.args)).toBe(true);
    expect(decodeLever(tx.data)).toEqual([
      {
        loanToken: leverMarketParams.loanToken,
        collateralToken: leverMarketParams.collateralToken,
        oracle: leverMarketParams.oracle,
        irm: leverMarketParams.irm,
        lltv: leverMarketParams.lltv,
      },
      1_000_000n,
      0n,
      1_000_000n,
      1_005_000_000n,
      params.args.quote.transaction.data,
      SIGNED_MAX_LTV,
      [],
      0n,
      LEVER_TIMESTAMP + 3_600n,
      zeroAddress,
    ]);
    expect(tx.value).toBe(0n);
    expect(tx.action).toEqual({
      type: "blueLever",
      args: {
        market: leverMarketParams.id,
        onBehalf: user,
        collateralAssets: 1_000_000n,
        loanAssets: 0n,
        minCollateralToBuy: 1_000_000n,
        maxBorrowAssets: 1_005_000_000n,
        maxSwapIn: 1_005_000_000n,
        maxLtv: SIGNED_MAX_LTV,
        reallocations: 0,
        penaltyAssets: 0n,
        settler,
        // At most 1,005 USDC for 0.01 cbBTC at an oracle of 100,000 USDC per cbBTC: 0.5% above it.
        oracleDeviation: expect.objectContaining({
          status: "measured",
          deviation: 5_000_000_000_000_000n,
        }),
        deadline: LEVER_TIMESTAMP + 3_600n,
        block: { number: LEVER_BLOCK, timestamp: LEVER_TIMESTAMP },
      },
    });
  });

  test("behavior: identical inputs give identical calldata", () => {
    expect(blueLever(leverParams())).toEqual(blueLever(leverParams()));
  });

  test("behavior: a smart account's txOrigin only changes which quote is accepted, never the transaction", () => {
    const eoa: Address = "0x00000000000000000000000000000000000000eE";
    const quote = { ...makeLeverQuote(), txOrigin: eoa };

    expect(blueLever(leverParams({ quote, txOrigin: eoa }))).toEqual(
      blueLever(leverParams()),
    );
    expect(() => blueLever(leverParams({ quote }))).toThrow(
      ZeroExQuoteTxOriginMismatchError,
    );
    expect(() => blueLever(leverParams({ txOrigin: eoa }))).toThrow(
      ZeroExQuoteTxOriginMismatchError,
    );
  });

  test("behavior: deposited loan assets lower the borrow, not the swap cap", () => {
    const tx = blueLever(leverParams({ loanAssets: 5_000_000n }));

    expect(tx.action.args.maxBorrowAssets).toBe(1_000_000_000n);
    expect(tx.action.args.maxSwapIn).toBe(1_005_000_000n);
  });

  test("behavior: planner reallocations sign their per-entry rounded-up penalty and raise the borrow by it", () => {
    const tx = blueLever(
      leverParams({
        leverageData: makeLeverData({ reallocationData: allocator() }),
        reallocations: [idleReallocation(500_000_001n)],
      }),
    );
    const args = decodeLever(tx.data);

    expect(args[8]).toBe(500_001n);
    expect(args[4]).toBe(1_005_500_001n);
    expect(args[7]).toEqual([
      {
        vault,
        adapter,
        marketParams: expect.objectContaining({
          loanToken: leverMarketParams.loanToken,
        }),
        fromIdle: true,
        sourceAdapter: "0x0000000000000000000000000000000000000000",
        sourceMarketParams: expect.any(Object),
        assets: 500_000_001n,
        penalty,
      },
    ]);
    expect(tx.action.args).toMatchObject({
      reallocations: 1,
      penaltyAssets: 500_001n,
    });
  });

  test("behavior: appends transaction metadata", () => {
    const plain = blueLever(leverParams());
    const tagged = blueLever({
      ...leverParams(),
      metadata: { origin: "cafe" },
    });

    expect(tagged.data.startsWith(plain.data)).toBe(true);
    expect(tagged.data.endsWith("cafe")).toBe(true);
  });

  test("[INV-12] S-11: maxLtv is the worst fill's LTV over the execution buffer, never type(uint256).max", () => {
    const tx = blueLever(leverParams());

    expect(tx.action.args.maxLtv).toBe(SIGNED_MAX_LTV);
    expect(tx.action.args.maxLtv).toBeLessThan(MAX_LTV);
    expect(tx.action.args.maxLtv).not.toBe(maxUint256);
    expect(decodeLever(tx.data)[6]).toBe(SIGNED_MAX_LTV);
  });

  test("[INV-12] S-11 error: LeverageWorstFillLtvError (maxLtv) when the worst fill passes the LLTV but not maxLtv", () => {
    // 1,005 USDC borrowed against 1,172.012 USDC of collateral: 85.75% LTV, between 85.57% and 86%.
    const error = (() => {
      try {
        blueLever(leverParams({ collateralAssets: 172_012n }));
      } catch (failure) {
        return failure;
      }
    })();

    expect(error).toBeInstanceOf(LeverageWorstFillLtvError);
    expect(error).toMatchObject({ operation: "lever", check: "maxLtv" });
  });

  test("error: LeverageOraclePriceUnavailableError when the oracle price is zero, before any maxLtv is derived", () => {
    expect(() =>
      blueLever(leverParams({ leverageData: makeLeverData({ price: 0n }) })),
    ).toThrow(LeverageOraclePriceUnavailableError);
  });

  test("[INV-16] error: LeverageOraclePriceDeviationError when the quote's price is 20% above the market oracle, and nothing is encoded", () => {
    expect(() =>
      blueLever(
        leverParams({
          leverageData: makeLeverData({
            price: ((makeLeverData().position.market.price ?? 0n) * 10n) / 12n,
          }),
        }),
      ),
    ).toThrow(LeverageOraclePriceDeviationError);
    expect(
      blueLever(
        leverParams({
          leverageData: makeLeverData({
            price: (makeLeverData().position.market.price ?? 0n) * 2n,
          }),
        }),
      ).action.args.maxSwapIn,
    ).toBe(makeLeverQuote().maxSellAmount);
    expect(blueLever(leverParams()).action.args.maxSwapIn).toBe(
      makeLeverQuote().maxSellAmount,
    );
  });

  test("S-12 error: LeverageWorstFillLtvError (health) when the full borrow fails Blue's health check though the expected fill ends healthy", () => {
    // 1% slippage: 1,010 USDC borrowed against 1,172 USDC of collateral is 86.18% mid-flow, above the
    // 86% LLTV, while the expected 1,000 USDC fill would leave 85.32%, within maxLtv.
    const slippage = ONE_PCT;
    const error = (() => {
      try {
        blueLever(
          leverParams({
            slippage,
            quote: makeLeverQuote({ slippage }),
            collateralAssets: 172_000n,
          }),
        );
      } catch (failure) {
        return failure;
      }
    })();

    expect(error).toBeInstanceOf(LeverageWorstFillLtvError);
    expect(error).toMatchObject({
      operation: "lever",
      check: "health",
      maxLtv: leverMarketParams.lltv,
    });
    expect(
      MathLib.wDivDown(1_000_000_000n, 1_172_000_000n),
    ).toBeLessThanOrEqual(MAX_LTV);
  });

  test("behavior: a penalty within the 1% rate cap builds on top of the slippage, with no combined price limit", () => {
    const rate = (6n * MathLib.WAD) / 1_000n;
    const tx = blueLever(
      leverParams({
        leverageData: makeLeverData({ reallocationData: allocator(rate) }),
        reallocations: [idleReallocation(1_000_000_000n, rate)],
      }),
    );

    expect(tx.action.args.penaltyAssets).toBe(6_000_000n);
    expect(tx.action.args.maxBorrowAssets).toBe(1_011_000_000n);
  });

  test("error: LeverageReallocationPenaltyAboveLimitError on a penalty rate above 1%", () => {
    const rate = (2n * MathLib.WAD) / 100n;
    expect(() =>
      blueLever(
        leverParams({
          leverageData: makeLeverData({ reallocationData: allocator(rate) }),
          reallocations: [idleReallocation(1_000n, rate)],
        }),
      ),
    ).toThrow(LeverageReallocationPenaltyAboveLimitError);
  });

  test("error: LeverageReallocationExceedsBorrowError when the reallocations move more than the borrow", () => {
    expect(() =>
      blueLever(
        leverParams({
          leverageData: makeLeverData({ reallocationData: allocator(0n) }),
          reallocations: [idleReallocation(2_000_000_000n, 0n)],
        }),
      ),
    ).toThrow(LeverageReallocationExceedsBorrowError);
  });

  test("error: LeverageInsufficientLiquidityError when the market's liquidity plus the reallocations cannot fund the borrow", () => {
    // The Lever borrows 1,005 USDC; the market has 500 left and the plan moves 400 more.
    expect(() =>
      blueLever(
        leverParams({
          leverageData: makeLeverData({
            liquidity: 500_000_000n,
            reallocationData: allocator(0n),
          }),
          reallocations: [idleReallocation(400_000_000n, 0n)],
        }),
      ),
    ).toThrow(LeverageInsufficientLiquidityError);
  });

  test("behavior: reallocations that close the market's liquidity gap fund the borrow", () => {
    const tx = blueLever(
      leverParams({
        leverageData: makeLeverData({
          liquidity: 500_000_000n,
          reallocationData: allocator(0n),
        }),
        reallocations: [idleReallocation(505_000_000n, 0n)],
      }),
    );

    expect(tx.action.args.maxBorrowAssets).toBe(1_005_000_000n);
  });

  test("behavior: planner reallocations are encoded into the Lever's own market", () => {
    // Planner reallocations name only the target adapter; the builder fills in the Lever's market, so
    // the guard's exact-market check holds by construction for planner output.
    const tx = blueLever(
      leverParams({
        leverageData: makeLeverData({ reallocationData: allocator() }),
        reallocations: [idleReallocation(1_000n)],
      }),
    );
    const encoded = decodeLever(tx.data)[7]?.[0];

    expect(encoded).toBeDefined();
    expect(new MarketParams(encoded!.marketParams).id).toBe(
      leverMarketParams.id,
    );
  });

  test("behavior: the swap cap is the quote's own maxSellAmount, not the estimate plus the caller's slippage", () => {
    const quote = makeLeverQuote({ maxSellAmount: 1_008_000_000n });
    const tx = blueLever(leverParams({ quote }));

    expect(tx.action.args.maxSwapIn).toBe(1_008_000_000n);
    expect(tx.action.args.maxBorrowAssets).toBe(1_008_000_000n);
  });

  test("[INV-14] error: ZeroExQuoteUndecodableCalldataError when the quote's calldata is not an AllowanceHolder exec call", () => {
    const leverQuote = makeLeverQuote();
    const quote = {
      ...leverQuote,
      transaction: { ...leverQuote.transaction, data: "0xdeadbeef" as const },
    };

    expect(() => blueLever(leverParams({ quote }))).toThrow(
      ZeroExQuoteUndecodableCalldataError,
    );
  });

  test("error: ZeroExQuoteAmountExceedsCapError when the calldata pulls more than the quote's maxSellAmount", () => {
    // The calldata is built at 1% slippage but the quote reports the 0.5% ceiling, which the Lever
    // signs as its swap cap, so validateZeroExQuote refuses the AllowanceHolder amount.
    const quote = {
      ...makeLeverQuote({ slippage: ONE_PCT }),
      slippage: LEVER_SLIPPAGE,
      maxSellAmount: makeLeverQuote().maxSellAmount,
    };

    expect(() => blueLever(leverParams({ quote }))).toThrow(
      ZeroExQuoteAmountExceedsCapError,
    );
  });

  test("error: LeverageSlippageAboveLimitError, not a quote mismatch, when the caller's slippage exceeds 10% and the quote's does not", () => {
    expect(() =>
      blueLever(leverParams({ slippage: MathLib.WAD / 10n + 1n })),
    ).toThrow(LeverageSlippageAboveLimitError);
  });

  test("error: NegativeInputError, not a quote mismatch, on a negative slippage", () => {
    expect(() => blueLever(leverParams({ slippage: -1n }))).toThrow(
      NegativeInputError,
    );
  });

  test("error: LeverageQuoteSlippageMismatchError when the quote was fetched with another slippage", () => {
    expect(() =>
      blueLever(leverParams({ quote: makeLeverQuote({ slippage: ONE_PCT }) })),
    ).toThrow(LeverageQuoteSlippageMismatchError);
  });

  test("error: InvalidBigIntInputError, not a slippage mismatch, when the quote carries no bigint slippage", () => {
    for (const quoteSlippage of [undefined, 5e15]) {
      expect(() =>
        blueLever(
          leverParams({
            quote: {
              ...makeLeverQuote(),
              slippage: quoteSlippage as unknown as bigint,
            },
          }),
        ),
      ).toThrow(new InvalidBigIntInputError("quote.slippage", quoteSlippage));
    }
  });

  test("error: ZeroExQuoteTypeMismatchError on an exact-input quote", () => {
    const {
      maxSellAmount: _,
      estimatedNetSellAmount: __,
      ...rest
    } = makeLeverQuote();
    expect(() =>
      blueLever(
        leverParams({
          quote: {
            ...rest,
            mode: "exactInput",
            sellAmount: 1_000_000_000n,
            minBuyAmount: 1_000_000n,
          },
        }),
      ),
    ).toThrow(ZeroExQuoteTypeMismatchError);
  });

  test("error: ZeroExQuoteDeadlineMismatchError when the quote's permit carries 0x's default deadline, not the Lever's", () => {
    const quote = makeLeverQuote({ deadline: LEVER_TIMESTAMP + 300n });

    expect(() => blueLever(leverParams({ quote }))).toThrow(
      expect.objectContaining({
        name: "ZeroExQuoteDeadlineMismatchError",
        expected: LEVER_TIMESTAMP + 3_600n,
        actual: LEVER_TIMESTAMP + 300n,
      }),
    );
  });

  test("error: InputExceedsMaxError when an intent amount exceeds uint256", () => {
    for (const field of ["collateralAssets", "loanAssets"] as const) {
      const error = (() => {
        try {
          blueLever(leverParams({ [field]: maxUint256 + 1n }));
        } catch (failure) {
          return failure;
        }
      })();
      expect(error).toBeInstanceOf(InputExceedsMaxError);
      expect(error).toMatchObject({ field });
    }
  });

  test("error: InvalidBigIntInputError and NegativeInputError on malformed intent amounts", () => {
    expect(() =>
      blueLever(leverParams({ collateralAssets: 1 as unknown as bigint })),
    ).toThrow(InvalidBigIntInputError);
    expect(() => blueLever(leverParams({ loanAssets: -1n }))).toThrow(
      NegativeInputError,
    );
  });

  test("error: InvalidBigIntInputError, not a RangeError or TypeError, on a fractional or missing reallocation field", () => {
    expect(() =>
      blueLever(
        leverParams({
          reallocations: [idleReallocation(1.5 as unknown as bigint)],
        }),
      ),
    ).toThrow(new InvalidBigIntInputError("reallocation.assets", 1.5));
    expect(() =>
      blueLever(
        leverParams({
          reallocations: [
            {
              ...idleReallocation(1_000n),
              penalty: undefined as unknown as bigint,
            },
          ],
        }),
      ),
    ).toThrow(new InvalidBigIntInputError("reallocation.penalty", undefined));
  });

  test("error: InvalidVaultV2BlueReallocationShapeError, not a TypeError, on a null reallocation entry", () => {
    expect(() =>
      blueLever(
        leverParams({
          reallocations: [null as unknown as VaultV2BlueReallocation],
        }),
      ),
    ).toThrow(InvalidVaultV2BlueReallocationShapeError);
  });

  test("error: InvalidVaultV2BlueReallocationShapeError, not InvalidBigIntInputError, on a Vault V1-shaped reallocation", () => {
    expect(() =>
      blueLever(
        leverParams({
          reallocations: [
            {
              vault,
              withdrawals: [],
              fee: 0n,
            } as unknown as VaultV2BlueReallocation,
          ],
        }),
      ),
    ).toThrow(InvalidVaultV2BlueReallocationShapeError);
  });

  test("error: InvalidBigIntInputError, not a quote mismatch, on a number slippage", () => {
    expect(() =>
      blueLever(leverParams({ slippage: 5e15 as unknown as bigint })),
    ).toThrow(new InvalidBigIntInputError("slippage", 5e15));
  });

  test("error: ZeroExQuoteRequiredError, not a TypeError, when no quote is given", () => {
    expect(() =>
      blueLever(leverParams({ quote: undefined as unknown as ZeroExQuote })),
    ).toThrow(ZeroExQuoteRequiredError);
  });

  test("error: ChainIdMismatchError when the leverage data was read on another chain", () => {
    expect(() =>
      blueLever(
        leverParams({ leverageData: { ...makeLeverData(), chainId: 1 } }),
      ),
    ).toThrow(ChainIdMismatchError);
  });

  test("error: AccrualPositionUserMismatchError when the leverage data position is another user's", () => {
    expect(() =>
      blueLever(
        leverParams({
          leverageData: makeLeverData({
            user: "0x0000000000000000000000000000000000000B0b",
          }),
        }),
      ),
    ).toThrow(AccrualPositionUserMismatchError);
  });

  test("error: MarketIdMismatchError when the encoded tuple does not hash to its cached id", () => {
    const staleParams = Object.assign(
      Object.create(MarketParams.prototype),
      leverMarketParams,
      { oracle: "0x0000000000000000000000000000000000000023" },
    ) as MarketParams;
    expect(staleParams.id).toBe(leverMarketParams.id);

    expect(() =>
      blueLever({
        ...leverParams(),
        market: { chainId, marketParams: staleParams },
      }),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: MarketIdMismatchError when the position's nested market tuple does not hash to its cached id", () => {
    const data = leverParams().args.leverageData;
    const staleParams = Object.assign(
      Object.create(MarketParams.prototype),
      leverMarketParams,
      { lltv: leverMarketParams.lltv - 1n },
    ) as MarketParams;
    expect(staleParams.id).toBe(leverMarketParams.id);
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
      blueLever(leverParams({ leverageData: { ...data, position } })),
    ).toThrow(MarketIdMismatchError);
  });

  test("error: MarketIdMismatchError when only the position's nested market tuple is another market's", () => {
    const data = makeLeverData();
    const otherParams = new MarketParams({
      ...leverMarketParams,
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
    expect(position.marketId).toBe(leverMarketParams.id);
    expect(position.market.params.id).toBe(otherParams.id);

    expect(() =>
      blueLever(leverParams({ leverageData: { ...data, position } })),
    ).toThrow(MarketIdMismatchError);
  });
});
