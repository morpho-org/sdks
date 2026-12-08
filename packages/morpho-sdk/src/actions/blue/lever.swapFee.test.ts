import { fc, test as propTest } from "@fast-check/vitest";
import { MathLib } from "@morpho-org/blue-sdk";
import type { Address } from "viem";
import { beforeAll, describe, expect, test, vi } from "vitest";
import {
  LEVER_SLIPPAGE,
  leverMarketParams,
  makeLeverData,
  makeLeverQuote,
} from "../../../test/fixtures/lever.js";
import {
  registerZeroExFixtureBundle,
  zeroExFixture,
} from "../../../test/fixtures/zeroExQuote.js";
import { LEVERAGE_MAX_SWAP_FEE_PCT } from "../../helpers/constant.js";
import {
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExSwapFeePctExceededError,
  ZeroExSwapFeeRecipientMissingError,
} from "../../types/index.js";
import { type BlueLeverParams, blueLever } from "./lever.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const { chainId, user } = zeroExFixture;
const recipient: Address = "0x3333333333333333333333333333333333333333";
const PPM = 10n ** 12n;
const onePercent = MathLib.WAD / 100n;

beforeAll(() => {
  registerZeroExFixtureBundle();
});

const lever = (
  pct: bigint | undefined,
  overrides: Partial<BlueLeverParams["args"]> = {},
) =>
  blueLever({
    market: { chainId, marketParams: leverMarketParams },
    args: {
      userAddress: user,
      leverageData: makeLeverData(),
      quote: makeLeverQuote(
        pct === undefined || pct === 0n ? {} : { swapFee: { pct, recipient } },
      ),
      slippage: LEVER_SLIPPAGE,
      collateralAssets: 1_000_000n,
      loanAssets: 0n,
      ...(pct !== undefined && {
        swapFeePct: pct,
        swapFeeRecipient: recipient,
      }),
      ...overrides,
    },
  });

describe("blueLever swap fee", () => {
  test("default: the fee is floor(maxSwapIn * pct / WAD) of the loan token, reported on the action", () => {
    const { args } = lever(onePercent).action;
    expect(args.swapFee).toEqual({
      recipient,
      token: leverMarketParams.loanToken,
      assets: MathLib.mulDivDown(args.maxSwapIn, onePercent, MathLib.WAD),
      pct: onePercent,
    });
  });

  test("behavior: the fee sits inside the signed bounds: every signed amount and maxLtv equal the same quote's without a fee", () => {
    const { swapFee: _, ...charged } = lever(onePercent).action.args;
    expect(charged).toEqual(lever(undefined).action.args);
  });

  test("behavior: an omitted or zero fee reports no fee", () => {
    expect(lever(undefined).action.args).not.toHaveProperty("swapFee");
    expect(lever(0n).action.args).not.toHaveProperty("swapFee");
  });

  test("behavior: a fee and sell token the quote exposes through prototype getters are still reported on the action", () => {
    const fee = { pct: onePercent, recipient };
    const {
      swapFee: _,
      sellToken,
      ...plain
    } = makeLeverQuote({ swapFee: fee });
    const quote = Object.assign(
      Object.create({
        get swapFee() {
          return fee;
        },
        get sellToken() {
          return sellToken;
        },
      }),
      plain,
    );
    expect(lever(onePercent, { quote }).action.args.swapFee).toEqual(
      lever(onePercent).action.args.swapFee,
    );
    // The same holds for arguments that expose the quote through a getter.
    const args = Object.create({
      get quote() {
        return quote;
      },
    });
    expect(
      blueLever({
        market: { chainId, marketParams: leverMarketParams },
        args: Object.assign(args, {
          userAddress: user,
          leverageData: makeLeverData(),
          slippage: LEVER_SLIPPAGE,
          collateralAssets: 1_000_000n,
          loanAssets: 0n,
          swapFeePct: onePercent,
          swapFeeRecipient: recipient,
        }),
      }).action.args.swapFee,
    ).toEqual(lever(onePercent).action.args.swapFee);
  });

  test.each([
    ["the leverage bundle", zeroExFixture.bundle],
    ["the quote's Settler", zeroExFixture.settler],
  ])(
    "error: ZeroExSwapFeeRecipientMissingError when the recipient is %s, whose transfers read as refunds",
    (_, account) => {
      expect(() =>
        lever(onePercent, {
          quote: makeLeverQuote({
            swapFee: { pct: onePercent, recipient: account },
          }),
          swapFeeRecipient: account,
        }),
      ).toThrow(ZeroExSwapFeeRecipientMissingError);
    },
  );

  test("behavior: the calldata encoded is the calldata checked, for a quote whose data changes between reads", () => {
    const feeQuote = makeLeverQuote({
      swapFee: { pct: onePercent, recipient },
    });
    const noFeeData = makeLeverQuote().transaction.data;
    let reads = 0;
    const quote = {
      ...feeQuote,
      transaction: {
        ...feeQuote.transaction,
        get data() {
          reads += 1;
          return reads === 1 ? feeQuote.transaction.data : noFeeData;
        },
      },
    };
    expect(lever(onePercent, { quote }).data).toBe(lever(onePercent).data);
  });

  test.each([
    { label: "null", swapFee: null },
    { label: "a string", swapFee: "1%" },
    { label: "an array", swapFee: [{ pct: 0n, recipient }] },
    {
      label: "an object whose rate cannot be printed",
      swapFee: { pct: { toString: 1 }, recipient },
    },
  ])(
    "error: ZeroExQuoteSwapFeeMismatchError on a quote whose swapFee is $label",
    ({ swapFee }) => {
      const quote = { ...makeLeverQuote(), swapFee: swapFee as never };
      expect(() => lever(undefined, { quote })).toThrow(
        ZeroExQuoteSwapFeeMismatchError,
      );
    },
  );

  test("behavior: a quote carrying a zero-rate fee object, with no fee declared, reports no fee", () => {
    const quote = { ...makeLeverQuote(), swapFee: { pct: 0n, recipient } };
    expect(lever(undefined, { quote }).action.args).toEqual(
      lever(undefined).action.args,
    );
  });

  test("behavior: the cap is inclusive at 10% of the swap input", () => {
    const { args } = lever(LEVERAGE_MAX_SWAP_FEE_PCT).action;
    expect(args.swapFee?.assets).toBe(args.maxSwapIn / 10n);
  });

  test("behavior: with loan tokens from the wallet the fee is still charged on the whole swap input, above a fee on the borrow alone", () => {
    const loanAssets = 100_000_000n;
    const { args } = lever(onePercent, { loanAssets }).action;
    expect(args.maxSwapIn).toBe(args.maxBorrowAssets + loanAssets);
    expect(args.swapFee?.assets).toBe(
      MathLib.mulDivDown(args.maxSwapIn, onePercent, MathLib.WAD),
    );
    // A BlueBundlesV1-style fee on the borrow alone would be 1% of the wallet's loan tokens lower.
    expect(
      (args.swapFee?.assets ?? 0n) -
        MathLib.mulDivDown(args.maxBorrowAssets, onePercent, MathLib.WAD),
    ).toBe(loanAssets / 100n);
  });

  propTest.prop(
    [fc.bigInt({ min: 1n, max: LEVERAGE_MAX_SWAP_FEE_PCT / PPM })],
    { numRuns: 200 },
  )(
    "property: at any allowed rate the fee is at most its share of the signed cap and leaves the signed bounds untouched",
    (ppm) => {
      const pct = ppm * PPM;
      const { swapFee, ...args } = lever(pct).action.args;
      expect(args).toEqual(lever(undefined).action.args);
      expect(swapFee?.assets).toBe((args.maxSwapIn * ppm) / 1_000_000n);
      expect((swapFee?.assets ?? 0n) * MathLib.WAD).toBeLessThanOrEqual(
        args.maxSwapIn * pct,
      );
    },
  );

  test("error: ZeroExSwapFeePctExceededError one part per million above 10%", () => {
    expect(() => lever(LEVERAGE_MAX_SWAP_FEE_PCT + PPM)).toThrow(
      ZeroExSwapFeePctExceededError,
    );
  });

  test("error: ZeroExSwapFeeRecipientMissingError on a fee without a recipient", () => {
    expect(() => lever(onePercent, { swapFeeRecipient: undefined })).toThrow(
      ZeroExSwapFeeRecipientMissingError,
    );
  });

  test("error: ZeroExQuoteSwapFeeMismatchError when the action declares another rate, another recipient or no fee", () => {
    for (const overrides of [
      { swapFeePct: onePercent + PPM },
      { swapFeeRecipient: user },
      { swapFeePct: undefined, swapFeeRecipient: undefined },
    ]) {
      expect(() => lever(onePercent, overrides)).toThrow(
        ZeroExQuoteSwapFeeMismatchError,
      );
    }
  });
});
