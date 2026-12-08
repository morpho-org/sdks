import { AccrualPosition, MarketParams } from "@morpho-org/blue-sdk";
import { blueAbi } from "@morpho-org/blue-sdk-viem";
import {
  getChainAddress,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
} from "@morpho-org/morpho-ts";
import { createMockClient, mockRead } from "@morpho-org/test/mock";
import { type Address, isAddressEqual, numberToHex, zeroAddress } from "viem";
import { base } from "viem/chains";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  test,
  vi,
} from "vitest";
import {
  encodeZeroExSwapData,
  registerZeroExFixtureBundle,
  zeroExFixture,
} from "../../../test/fixtures/zeroExQuote.js";
import { blueClose } from "../../actions/blue/close.js";
import { morphoViemExtension } from "../../client/index.js";
import {
  ChainIdMismatchError,
  ExpiredDeadlineError,
  ExpiredLeverageDeadlineError,
  InvalidBigIntInputError,
  LeverageCloseWithoutDebtError,
  LeverageQuoteSlippageMismatchError,
  NegativeInputError,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTxOriginMismatchError,
} from "../../types/index.js";
import type { ZeroExExactOutputQuote } from "../../types/zeroEx.js";
import type { BlueLeverageData, MorphoBlue } from "./blue.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

registerZeroExFixtureBundle();

const { bundle, user, settler, loanToken, collateralToken } = zeroExFixture;
const blue = getChainAddress(base.id, "blue");
const TIMESTAMP = 1_800_000_000n;
/** 100,000 USDC per cbBTC, Morpho oracle scale. */
const BTC_USD = 10n ** 39n;

const marketParams = new MarketParams({
  loanToken,
  collateralToken,
  oracle: "0x0000000000000000000000000000000000000001",
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
});

const makeLeverageData = (borrowShares: bigint): BlueLeverageData => {
  const position = new AccrualPosition(
    { user, supplyShares: 0n, borrowShares, collateral: 10n ** 8n },
    {
      params: marketParams,
      totalSupplyAssets: 2n * 10n ** 12n,
      totalSupplyShares: 2n * 10n ** 18n,
      totalBorrowAssets: 10n ** 12n,
      totalBorrowShares: 10n ** 18n,
      lastUpdate: TIMESTAMP,
      fee: 0n,
      price: BTC_USD,
    },
  );
  return {
    chainId: base.id,
    block: { number: 38_123_456n, timestamp: TIMESTAMP },
    bundle,
    market: position.market,
    position,
    borrowRate: 0n,
    // The Close reads no reallocation data.
    reallocationData:
      undefined as unknown as BlueLeverageData["reallocationData"],
  };
};

/** A Close of the 10,000 USDC debt, plus the 1 wei buffer of a zero borrow rate, for at most 0.101 BTC. */
const closeWithDebt = (() => {
  const buyAmount = 10n ** 10n + 1n;
  const maxSellAmount = 10_100_000n;
  const quote: ZeroExExactOutputQuote = {
    chainId: base.id,
    taker: bundle,
    txOrigin: user,
    slippage: 10n ** 16n,
    sellToken: collateralToken,
    buyToken: loanToken,
    blockNumber: 38_123_456n,
    zid: "0x0123456789abcdef01234567",
    mode: "exactOutput",
    buyAmount,
    maxSellAmount,
    estimatedNetSellAmount: 10n ** 7n,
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
        minAmountOut: buyAmount,
      }),
    },
  };
  return {
    leverageData: makeLeverageData(10n ** 16n),
    quote,
    slippage: 10n ** 16n,
  };
})();

const makeMarket = () => {
  const handle = createMockClient(base);
  const market = handle.client
    .extend(morphoViemExtension())
    .morpho.blue(marketParams, base.id);
  return { handle, market };
};

describe.sequential("MorphoBlue.close", () => {
  test("behavior: forwards txOrigin to the quote check, before any read", () => {
    const { handle, market } = makeMarket();
    const smartAccountOrigin =
      "0x00000000000000000000000000000000000000eE" as const;
    const quote: ZeroExExactOutputQuote = {
      chainId: base.id,
      taker: bundle,
      txOrigin: smartAccountOrigin,
      slippage: 10n ** 16n,
      sellToken: collateralToken,
      buyToken: loanToken,
      blockNumber: 38_123_456n,
      zid: "0x0123456789abcdef01234567",
      mode: "exactOutput",
      // The 10,000 USDC debt plus the 1 wei buffer of a zero borrow rate, for at most 0.101 BTC.
      buyAmount: 10n ** 10n + 1n,
      maxSellAmount: 10_100_000n,
      estimatedNetSellAmount: 10n ** 7n,
      transaction: { to: settler, value: 0n, data: "0x" },
    };
    const close = (txOrigin?: typeof smartAccountOrigin) => () =>
      market.close({
        userAddress: user,
        txOrigin,
        leverageData: makeLeverageData(10n ** 16n),
        quote,
        slippage: 10n ** 16n,
      });

    expect(close()).toThrow(ZeroExQuoteTxOriginMismatchError);
    expect(close(smartAccountOrigin)).toThrow();
    expect(close(smartAccountOrigin)).not.toThrow(
      ZeroExQuoteTxOriginMismatchError,
    );
    expect(handle.request).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.useFakeTimers({ now: Number(TIMESTAMP) * 1_000, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("behavior: timestamp metadata encodes now, not the data block time", () => {
    const now = TIMESTAMP + 60n;
    const tx = createMockClient(base)
      .client.extend(
        morphoViemExtension({
          metadata: { origin: "deadbeef", timestamp: true },
        }),
      )
      .morpho.blue(marketParams, base.id)
      .close({
        userAddress: user,
        ...closeWithDebt,
        now,
      })
      .buildTx();

    expect(`0x${tx.data.slice(-16, -8)}`).toBe(numberToHex(now, { size: 4 }));
    expect(tx.data.slice(-8)).toBe("deadbeef");
  });

  test("behavior: builds for the market snapshot after the caller mutates its params", () => {
    const handle = createMockClient(base);
    const raw = new MarketParams(marketParams);
    const market = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(raw, base.id);
    Object.assign(
      raw,
      new MarketParams({ ...marketParams, lltv: 945_000_000_000_000_000n }),
    );

    expect(
      market.close({ userAddress: user, ...closeWithDebt }).buildTx(),
    ).toEqual(
      blueClose({
        market: { chainId: base.id, marketParams },
        args: { userAddress: user, ...closeWithDebt },
      }),
    );
  });

  test("default: builds the Close eagerly and asks for the bundle's authorization, with no follow-up revoke", async () => {
    const { handle, market } = makeMarket();
    mockRead(handle, {
      address: blue,
      abi: blueAbi,
      functionName: "isAuthorized",
      result: false,
    });
    const close = market.close({ userAddress: user, ...closeWithDebt });

    expect(close.buildTx()).toEqual(
      blueClose({
        market: { chainId: base.id, marketParams },
        args: { userAddress: user, ...closeWithDebt },
      }),
    );
    const requirements = await close.getRequirements();
    expect(requirements.map(({ to, action }) => ({ to, action }))).toEqual([
      {
        to: blue,
        action: {
          type: "blueAuthorization",
          args: { authorized: bundle, isAuthorized: true },
        },
      },
    ]);
    expect(Object.keys(close).sort()).toEqual(["buildTx", "getRequirements"]);
  });

  test("[S-32] behavior: getRequirements reads Morpho Blue's code but not the leverage bundle's", async () => {
    const { handle, market } = makeMarket();
    mockRead(handle, {
      address: blue,
      abi: blueAbi,
      functionName: "isAuthorized",
      result: false,
    });

    await market
      .close({
        userAddress: user,
        ...closeWithDebt,
      })
      .getRequirements();

    const codeReads = handle.request.mock.calls
      .map(([call]) => call)
      .filter(
        ({ method, params }) =>
          method === "eth_getCode" &&
          isAddressEqual((params as readonly [Address])[0], bundle),
      );
    const codeTargets = handle.request.mock.calls
      .map(([call]) => call)
      .filter(({ method }) => method === "eth_getCode")
      .map(({ params }) => (params as readonly [Address])[0].toLowerCase());
    expect(codeTargets).toEqual([
      getChainAddress(base.id, "blue").toLowerCase(),
    ]);
    expect(codeReads).toEqual([]);
  });

  test("[S-16] type: MorphoBlue.close takes no Close mode", () => {
    expectTypeOf<Parameters<MorphoBlue["close"]>[0]>().not.toHaveProperty(
      "mode",
    );
  });

  test("error: refusals throw when the handle is created, before any read", () => {
    const { handle, market } = makeMarket();

    expect(() =>
      market.close({
        userAddress: user,
        leverageData: makeLeverageData(10n ** 16n),
        slippage: 0n,
      }),
    ).toThrow(ZeroExQuoteRequiredError);
    expect(() =>
      market.close({
        userAddress: user,
        ...closeWithDebt,
        leverageData: { ...closeWithDebt.leverageData, chainId: 1 },
      }),
    ).toThrow(ChainIdMismatchError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: LeverageCloseWithoutDebtError when the handle is created on a position without debt, before any read", () => {
    const { handle, market } = makeMarket();

    expect(() =>
      market.close({
        userAddress: user,
        leverageData: makeLeverageData(0n),
        slippage: 0n,
      }),
    ).toThrow(LeverageCloseWithoutDebtError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: LeverageQuoteSlippageMismatchError when the handle is created with a quote fetched at another slippage, before any read", () => {
    const { handle, market } = makeMarket();
    const quote: ZeroExExactOutputQuote = {
      chainId: base.id,
      taker: bundle,
      txOrigin: user,
      slippage: 10n ** 16n,
      sellToken: collateralToken,
      buyToken: loanToken,
      blockNumber: 38_123_456n,
      zid: "0x0123456789abcdef01234567",
      mode: "exactOutput",
      // The 10,000 USDC debt plus the 1 wei buffer of a zero borrow rate, for at most 0.101 BTC.
      buyAmount: 10n ** 10n + 1n,
      maxSellAmount: 10_100_000n,
      estimatedNetSellAmount: 10n ** 7n,
      transaction: { to: settler, value: 0n, data: "0x" },
    };

    expect(() =>
      market.close({
        userAddress: user,
        leverageData: makeLeverageData(10n ** 16n),
        quote,
        slippage: 5n * 10n ** 15n,
      }),
    ).toThrow(LeverageQuoteSlippageMismatchError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: ExpiredDeadlineError at creation when now is at or past the Close deadline, before any read", () => {
    const { handle, market } = makeMarket();
    const now = TIMESTAMP + 3_600n;

    expect(() =>
      market.close({
        userAddress: user,
        ...closeWithDebt,
        now,
      }),
    ).toThrow(ExpiredLeverageDeadlineError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test.each([
    [Number.NaN, InvalidBigIntInputError],
    ["1800000000", InvalidBigIntInputError],
    [-1n, NegativeInputError],
  ])(
    "error: a malformed now %s throws before the deadline check",
    (now, error) => {
      const { market } = makeMarket();

      expect(() =>
        market.close({
          userAddress: user,
          ...closeWithDebt,
          now: now as unknown as bigint,
        }),
      ).toThrow(error);
    },
  );

  test("error: ExpiredDeadlineError from getRequirements once the Close deadline has passed, before any read", async () => {
    const { handle, market } = makeMarket();
    const close = market.close({
      userAddress: user,
      ...closeWithDebt,
    });

    vi.setSystemTime(Number(close.buildTx().action.args.deadline) * 1_000);
    await expect(close.getRequirements()).rejects.toBeInstanceOf(
      ExpiredDeadlineError,
    );
    expect(handle.request).not.toHaveBeenCalled();
  });
  test("error: ExpiredDeadlineError from getRequirements once the deadline has passed since a supplied now", async () => {
    const { handle, market } = makeMarket();
    // The device clock runs 10 minutes behind the supplied now, so it never reaches the deadline itself.
    const deviceStart = TIMESTAMP - 600n;
    vi.setSystemTime(Number(deviceStart) * 1_000);
    const close = market.close({
      userAddress: user,
      ...closeWithDebt,
      now: TIMESTAMP,
    });
    const { deadline } = close.buildTx().action.args;

    vi.setSystemTime(Number(deviceStart + deadline - TIMESTAMP) * 1_000);
    expect(deviceStart + deadline - TIMESTAMP).toBeLessThan(deadline);
    await expect(close.getRequirements()).rejects.toBeInstanceOf(
      ExpiredDeadlineError,
    );
    expect(handle.request).not.toHaveBeenCalled();
  });
});
