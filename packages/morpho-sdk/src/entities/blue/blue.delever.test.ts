import { MarketParams } from "@morpho-org/blue-sdk";
import { blueAbi } from "@morpho-org/blue-sdk-viem";
import { getChainAddress } from "@morpho-org/morpho-ts";
import { createMockClient, mockRead } from "@morpho-org/test/mock";
import { type Address, isAddressEqual, numberToHex } from "viem";
import { base } from "viem/chains";
import { describe, expect, test, vi } from "vitest";
import {
  BTC,
  DELEVER_SLIPPAGE,
  DELEVER_TIMESTAMP,
  deleverMarketParams,
  makeDeleverData,
  makeDeleverQuote,
  USDC,
} from "../../../test/fixtures/zeroExDelever.js";
import {
  registerZeroExFixtureBundle,
  zeroExFixture,
} from "../../../test/fixtures/zeroExQuote.js";
import { blueDelever } from "../../actions/blue/delever.js";
import { morphoViemExtension } from "../../client/index.js";
import {
  ChainIdMismatchError,
  ExpiredDeadlineError,
  ExpiredLeverageDeadlineError,
  InvalidBigIntInputError,
  LeverageQuoteSlippageMismatchError,
  MarketIdMismatchError,
  MissingContractCodeError,
  NegativeInputError,
  RepayExceedsDebtError,
  ZeroExQuoteTxOriginMismatchError,
} from "../../types/index.js";
import type { VaultV2BlueReallocationData } from "../vaultV2BlueReallocationData.js";
import type { BlueLeverageData } from "./blue.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

registerZeroExFixtureBundle();

const blue = getChainAddress(base.id, "blue");

const leverageData = (debt = 8_000n * USDC): BlueLeverageData => ({
  ...makeDeleverData({ collateral: BTC / 10n, debt }),
  reallocationData: {} as VaultV2BlueReallocationData,
});

const mockMarket = (isAuthorized = false) => {
  const handle = createMockClient(base);
  mockRead(handle, {
    address: blue,
    abi: blueAbi,
    functionName: "isAuthorized",
    result: isAuthorized,
  });
  return {
    handle,
    market: handle.client
      .extend(morphoViemExtension())
      .morpho.blue(deleverMarketParams, base.id),
  };
};

const deleverParams = (
  overrides: { leverageData?: BlueLeverageData } = {},
) => ({
  userAddress: zeroExFixture.user,
  leverageData: overrides.leverageData ?? leverageData(),
  quote: makeDeleverQuote(),
  slippage: DELEVER_SLIPPAGE,
  now: DELEVER_TIMESTAMP,
});

const smartAccountOrigin =
  "0x00000000000000000000000000000000000000eE" as const;
const rpcCalls = (calls: readonly unknown[]) =>
  JSON.stringify(calls, (_, value) =>
    typeof value === "bigint" ? value.toString() : value,
  ).toLowerCase();

describe("MorphoBlue.delever", () => {
  test("behavior: forwards txOrigin to the quote check and keeps the transaction and requirement reads on userAddress", async () => {
    const { handle, market } = mockMarket();
    const params = {
      ...deleverParams(),
      quote: { ...makeDeleverQuote(), txOrigin: smartAccountOrigin },
      txOrigin: smartAccountOrigin,
    };
    const action = market.delever(params);

    expect(action.buildTx()).toEqual(
      blueDelever({
        market: { chainId: base.id, marketParams: deleverMarketParams },
        args: params,
      }),
    );
    expect(action.buildTx()).toEqual(
      mockMarket().market.delever(deleverParams()).buildTx(),
    );
    expect(() =>
      mockMarket().market.delever({ ...params, txOrigin: undefined }),
    ).toThrow(ZeroExQuoteTxOriginMismatchError);
    expect(
      (await action.getRequirements()).map(({ action: a }) => a.type),
    ).toEqual(["blueAuthorization"]);
    const reads = rpcCalls(handle.request.mock.calls);
    expect(reads).toContain(zeroExFixture.user.slice(2).toLowerCase());
    expect(reads).not.toContain(smartAccountOrigin.slice(2).toLowerCase());
  });

  test("default", async () => {
    const { market } = mockMarket();
    const params = deleverParams();

    const action = market.delever(params);
    const tx = action.buildTx();

    expect(tx).toEqual(
      blueDelever({
        market: { chainId: base.id, marketParams: deleverMarketParams },
        args: params,
      }),
    );
    expect(action.buildTx()).toBe(tx);
    expect(
      (await action.getRequirements()).map(({ to, action: a }) => ({
        to,
        ...a,
      })),
    ).toEqual([
      {
        to: blue,
        type: "blueAuthorization",
        args: { authorized: zeroExFixture.bundle, isAuthorized: true },
      },
    ]);
    expect(Object.keys(action).sort()).toEqual(["buildTx", "getRequirements"]);
  });

  test("[S-32] behavior: getRequirements reads Morpho Blue's code but not the leverage bundle's", async () => {
    const { handle, market } = mockMarket();

    await market.delever(deleverParams()).getRequirements();

    const bundleCodeReads = handle.request.mock.calls
      .map(([call]) => call)
      .filter(
        ({ method, params }) =>
          method === "eth_getCode" &&
          isAddressEqual(
            (params as readonly [Address])[0],
            zeroExFixture.bundle,
          ),
      );
    const codeTargets = handle.request.mock.calls
      .map(([call]) => call)
      .filter(({ method }) => method === "eth_getCode")
      .map(({ params }) => (params as readonly [Address])[0].toLowerCase());
    expect(codeTargets).toEqual([
      getChainAddress(base.id, "blue").toLowerCase(),
    ]);
    expect(bundleCodeReads).toEqual([]);
  });

  test("error: MissingContractCodeError from getRequirements when Morpho Blue has no code, before the authorization read", async () => {
    const { handle, market } = mockMarket();
    const respond = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) =>
      call.method === "eth_getCode" ? "0x" : respond(call),
    );

    await expect(
      market.delever(deleverParams()).getRequirements(),
    ).rejects.toBeInstanceOf(MissingContractCodeError);
    expect(
      handle.request.mock.calls.filter(([call]) => call.method === "eth_call"),
    ).toEqual([]);
  });

  test("error: ChainIdMismatchError from getRequirements when the RPC reports another chain via eth_chainId", async () => {
    const { handle, market } = mockMarket();
    const respond = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) =>
      call.method === "eth_chainId" ? numberToHex(1) : respond(call),
    );

    await expect(
      market.delever(deleverParams()).getRequirements(),
    ).rejects.toBeInstanceOf(ChainIdMismatchError);
    expect(
      handle.request.mock.calls.filter(([call]) => call.method === "eth_call"),
    ).toEqual([]);
  });

  test("behavior: timestamp metadata encodes now, not the data block time or the device clock", () => {
    const now = DELEVER_TIMESTAMP + 60n;
    vi.useFakeTimers({
      now: Number(DELEVER_TIMESTAMP + 600n) * 1_000,
      toFake: ["Date"],
    });
    try {
      const tx = createMockClient(base)
        .client.extend(
          morphoViemExtension({
            metadata: { origin: "deadbeef", timestamp: true },
          }),
        )
        .morpho.blue(deleverMarketParams, base.id)
        .delever({ ...deleverParams(), now })
        .buildTx();

      expect(`0x${tx.data.slice(-16, -8)}`).toBe(numberToHex(now, { size: 4 }));
      expect(tx.data.slice(-8)).toBe("deadbeef");
    } finally {
      vi.useRealTimers();
    }
  });

  test("behavior: no requirement when the bundle is already authorized", async () => {
    const { market } = mockMarket(true);
    const action = market.delever(deleverParams());

    expect(await action.getRequirements()).toEqual([]);
  });

  test("behavior: a fresh handle builds the identical transaction", () => {
    const params = deleverParams();
    expect(mockMarket().market.delever(params).buildTx()).toEqual(
      mockMarket().market.delever(params).buildTx(),
    );
  });

  test("error: RepayExceedsDebtError at handle creation, before any RPC request", () => {
    const { handle, market } = mockMarket();

    expect(() =>
      market.delever(
        deleverParams({ leverageData: leverageData(900n * USDC) }),
      ),
    ).toThrow(RepayExceedsDebtError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: LeverageQuoteSlippageMismatchError at handle creation, before any RPC request", () => {
    const { handle, market } = mockMarket();

    expect(() =>
      market.delever({ ...deleverParams(), slippage: DELEVER_SLIPPAGE / 2n }),
    ).toThrow(LeverageQuoteSlippageMismatchError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test.each([
    [Number.NaN, InvalidBigIntInputError],
    ["1800000000", InvalidBigIntInputError],
    [-1n, NegativeInputError],
  ])(
    "error: a malformed now %s throws before the deadline check",
    (now, error) => {
      const { market } = mockMarket();

      expect(() =>
        market.delever({ ...deleverParams(), now: now as unknown as bigint }),
      ).toThrow(error);
    },
  );

  test("error: ExpiredDeadlineError when the leverage data is more than one hour old, before any other refusal", () => {
    const { market } = mockMarket();

    // The slippage mismatch would also refuse: the deadline must be reported first.
    expect(() =>
      market.delever({
        ...deleverParams(),
        slippage: DELEVER_SLIPPAGE / 2n,
        now: DELEVER_TIMESTAMP + 3_600n,
      }),
    ).toThrow(ExpiredLeverageDeadlineError);
  });

  test("error: ExpiredDeadlineError from getRequirements once the device clock passes the deadline, before any read", async () => {
    const { handle, market } = mockMarket();
    vi.useFakeTimers({
      now: Number(DELEVER_TIMESTAMP) * 1_000,
      toFake: ["Date"],
    });
    try {
      const { now: _, ...inputs } = deleverParams();
      const delever = market.delever(inputs);

      vi.setSystemTime(Number(delever.buildTx().action.args.deadline) * 1_000);
      await expect(delever.getRequirements()).rejects.toBeInstanceOf(
        ExpiredDeadlineError,
      );
      expect(handle.request).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test("error: ExpiredDeadlineError from getRequirements once the deadline has passed since a supplied now", async () => {
    const { handle, market } = mockMarket();
    const deviceStart = DELEVER_TIMESTAMP - 600n;
    vi.useFakeTimers({ now: Number(deviceStart) * 1_000, toFake: ["Date"] });
    try {
      const delever = market.delever(deleverParams());
      const { deadline } = delever.buildTx().action.args;

      vi.setSystemTime(
        Number(deviceStart + deadline - DELEVER_TIMESTAMP) * 1_000,
      );
      await expect(delever.getRequirements()).rejects.toBeInstanceOf(
        ExpiredDeadlineError,
      );
      expect(handle.request).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test("error: ChainIdMismatchError when the leverage data is for another chain", () => {
    const { market } = mockMarket();

    expect(() =>
      market.delever(
        deleverParams({ leverageData: { ...leverageData(), chainId: 1 } }),
      ),
    ).toThrow(ChainIdMismatchError);
  });

  test("error: MarketIdMismatchError when only the leverage data position is for another market", () => {
    const { market } = mockMarket();
    const { position } = makeDeleverData({
      collateral: BTC / 10n,
      debt: 8_000n * USDC,
      marketParams: new MarketParams({
        ...deleverMarketParams,
        lltv: 945_000_000_000_000_000n,
      }),
    });

    expect(() =>
      market.delever(
        deleverParams({ leverageData: { ...leverageData(), position } }),
      ),
    ).toThrow(MarketIdMismatchError);
  });

  test("behavior: builds for the market snapshot after the caller mutates its params", () => {
    const handle = createMockClient(base);
    const raw = new MarketParams(deleverMarketParams);
    const market = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(raw, base.id);
    Object.assign(
      raw,
      new MarketParams({
        ...deleverMarketParams,
        lltv: 945_000_000_000_000_000n,
      }),
    );
    const params = deleverParams();

    expect(market.delever(params).buildTx()).toEqual(
      blueDelever({
        market: { chainId: base.id, marketParams: deleverMarketParams },
        args: params,
      }),
    );
  });

  test("error: MarketIdMismatchError when the leverage data is for another market", () => {
    const handle = createMockClient(base);
    const other = handle.client.extend(morphoViemExtension()).morpho.blue(
      new MarketParams({
        ...deleverMarketParams,
        lltv: 945_000_000_000_000_000n,
      }),
      base.id,
    );

    expect(() => other.delever(deleverParams())).toThrow(MarketIdMismatchError);
  });

  test("error: ChainIdMismatchError before the market check when the leverage data is for another chain and market", () => {
    const handle = createMockClient(base);
    const other = handle.client.extend(morphoViemExtension()).morpho.blue(
      new MarketParams({
        ...deleverMarketParams,
        lltv: 945_000_000_000_000_000n,
      }),
      base.id,
    );

    expect(() =>
      other.delever(
        deleverParams({ leverageData: { ...leverageData(), chainId: 1 } }),
      ),
    ).toThrow(ChainIdMismatchError);
  });
});
