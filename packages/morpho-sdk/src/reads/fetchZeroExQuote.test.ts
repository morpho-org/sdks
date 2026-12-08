import {
  addressesRegistry,
  NATIVE_ADDRESS,
  registerCustomAddresses,
} from "@morpho-org/morpho-ts";
import { type Address, maxUint256 } from "viem";
import { describe, expect, test, vi } from "vitest";
import {
  registerZeroExFixtureBundle,
  unregisteredZeroExChainIds,
  zeroExExactInputResponse,
  zeroExExactOutputResponse,
  zeroExFixture,
} from "../../test/fixtures/zeroExQuote.js";
import { MAX_SLIPPAGE_TOLERANCE } from "../helpers/constant.js";
import { validateZeroExQuote } from "../helpers/zeroExQuote.js";
import {
  ExcessiveSlippageToleranceError,
  InputExceedsMaxError,
  InvalidBigIntInputError,
  LeverageUnsupportedChainError,
  NonPositiveInputError,
  ZeroExExactOutputUnsupportedError,
  ZeroExInvalidTxOriginError,
  ZeroExQuoteMalformedResponseError,
  ZeroExQuoteNoLiquidityError,
  ZeroExQuoteRequestError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteTypeMismatchError,
  ZeroExUnknownSwapKindError,
} from "../types/index.js";
import {
  fetchZeroExQuote,
  ZERO_EX_LEVERAGE_EXCLUDED_SOURCES,
} from "./fetchZeroExQuote.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const { chainId, bundle, user, settler, loanToken, collateralToken } =
  zeroExFixture;

registerZeroExFixtureBundle();
const [noBundleChainId, zeroBundleChainId] = unregisteredZeroExChainIds as [
  number,
  number,
];

type FetchCall = { readonly url: URL; readonly init: RequestInit | undefined };

function createJsonFetch(body: unknown, status = 200) {
  const calls: FetchCall[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    calls.push({ url: new URL(String(input)), init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { calls, fetch };
}

const marketParams = { loanToken, collateralToken };
const leverRequest = {
  chainId,
  kind: "lever" as const,
  marketParams,
  userAddress: user,
  amount: 1_000_000n,
  slippage: 10_000_000_000_000_000n,
  deadline: zeroExFixture.deadline,
  apiKey: "test-key",
};

describe("ZERO_EX_LEVERAGE_EXCLUDED_SOURCES", () => {
  test("default: excludes the sources 0x confirmed short-lived, and Kipseli", () => {
    expect(ZERO_EX_LEVERAGE_EXCLUDED_SOURCES).toBe(
      "0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2",
    );
  });
});

describe("fetchZeroExQuote", () => {
  test("default: requests an exact-output allowance-holder quote for the bundle and parses it", async () => {
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

    const quote = await fetchZeroExQuote({ ...leverRequest, fetch });

    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls as [FetchCall];
    expect(url.origin + url.pathname).toBe(
      "https://api.0x.org/swap/allowance-holder/quote",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      chainId: "8453",
      sellToken: loanToken,
      buyToken: collateralToken,
      buyAmount: "1000000",
      taker: bundle,
      recipient: bundle,
      txOrigin: user,
      slippagePpm: "10000",
      excludedSources: "0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2",
      deadline: "1800003600",
    });
    expect(init?.headers).toEqual({
      "0x-api-key": "test-key",
      "0x-version": "v2",
    });
    expect(init?.redirect).toBe("error");
    expect(quote).toEqual({
      chainId,
      taker: bundle,
      txOrigin: user,
      slippage: 10_000_000_000_000_000n,
      sellToken: loanToken,
      buyToken: collateralToken,
      blockNumber: 38_123_456n,
      zid: zeroExExactOutputResponse.zid,
      transaction: {
        to: zeroExExactOutputResponse.transaction.to,
        data: zeroExExactOutputResponse.transaction.data,
        value: 0n,
      },
      mode: "exactOutput",
      buyAmount: 1_000_000n,
      maxSellAmount: 1_010_000_000n,
      estimatedNetSellAmount: 1_000_000_000n,
      fees: { integratorFee: null, zeroExFee: null, gasFee: null },
    });
  });

  test("behavior: the 0x and gas fees the response reports are kept on the quote, with their amount, token and type", async () => {
    const { fetch } = createJsonFetch({
      ...zeroExExactOutputResponse,
      fees: {
        integratorFee: null,
        integratorFees: null,
        zeroExFee: { amount: "1500000", token: loanToken, type: "volume" },
        gasFee: { amount: "2000", token: collateralToken, type: "gas" },
      },
    });

    const quote = await fetchZeroExQuote({ ...leverRequest, fetch });

    expect(quote.fees).toEqual({
      integratorFee: null,
      zeroExFee: { amount: 1_500_000n, token: loanToken, type: "volume" },
      gasFee: { amount: 2000n, token: collateralToken, type: "gas" },
    });
  });

  test("behavior: a response without a fees summary, or with a null one, reports no fee", async () => {
    for (const fees of [undefined, null]) {
      const { fetch } = createJsonFetch({ ...zeroExExactOutputResponse, fees });

      const quote = await fetchZeroExQuote({ ...leverRequest, fetch });

      expect(quote.fees).toEqual({
        integratorFee: null,
        zeroExFee: null,
        gasFee: null,
      });
    }
  });

  test("behavior: kind deleverExactOutput requests exactly the repay amount of loan token, paid in collateral", async () => {
    const { calls, fetch } = createJsonFetch({
      ...zeroExExactOutputResponse,
      sellToken: collateralToken,
      buyToken: loanToken,
    });

    const quote = await fetchZeroExQuote({
      ...leverRequest,
      kind: "deleverExactOutput",
      fetch,
    });

    const [{ url }] = calls as [FetchCall];
    expect(url.searchParams.get("sellToken")).toBe(collateralToken);
    expect(url.searchParams.get("buyToken")).toBe(loanToken);
    expect(url.searchParams.get("buyAmount")).toBe("1000000");
    expect(url.searchParams.has("sellAmount")).toBe(false);
    expect(quote).toMatchObject({
      mode: "exactOutput",
      sellToken: collateralToken,
      buyToken: loanToken,
      buyAmount: 1_000_000n,
      maxSellAmount: 1_010_000_000n,
    });
  });

  test("behavior: a smart account's txOrigin goes into the request and the quote, and the taker and recipient stay the bundle", async () => {
    const eoa = "0x00000000000000000000000000000000000000eE";
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

    const quote = await fetchZeroExQuote({
      ...leverRequest,
      txOrigin: eoa,
      fetch,
    });

    const [{ url }] = calls as [FetchCall];
    expect(url.searchParams.get("txOrigin")).toBe(eoa);
    expect(url.searchParams.get("taker")).toBe(bundle);
    expect(url.searchParams.get("recipient")).toBe(bundle);
    expect(quote.txOrigin).toBe(eoa);
    expect(quote.taker).toBe(bundle);
  });

  test("error: ZeroExInvalidTxOriginError before any request when txOrigin is not an address", async () => {
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

    await expect(
      fetchZeroExQuote({
        ...leverRequest,
        txOrigin: "0x1234" as Address,
        fetch,
      }),
    ).rejects.toBeInstanceOf(ZeroExInvalidTxOriginError);
    expect(calls).toHaveLength(0);
  });

  test("behavior: the fetched quote passes the validator", async () => {
    const { fetch } = createJsonFetch(zeroExExactOutputResponse);
    const quote = await fetchZeroExQuote({ ...leverRequest, fetch });

    expect(
      validateZeroExQuote({
        quote,
        kind: "lever",
        chainId,
        marketParams,
        userAddress: user,
        maxSwapInput: 1_010_000_000n,
        deadline: zeroExFixture.deadline,
      }).settler,
    ).toBe(settler);
  });

  test("behavior: exact-input swaps request a sellAmount", async () => {
    const { calls, fetch } = createJsonFetch(zeroExExactInputResponse);

    const quote = await fetchZeroExQuote({
      ...leverRequest,
      kind: "delever",
      fetch,
    });

    const [{ url }] = calls as [FetchCall];
    expect(url.searchParams.get("sellAmount")).toBe("1000000");
    expect(url.searchParams.has("buyAmount")).toBe(false);
    expect(url.searchParams.get("sellToken")).toBe(collateralToken);
    expect(quote).toMatchObject({
      mode: "exactInput",
      sellAmount: 1_000_000n,
      buyAmount: 1_000_000_000n,
      minBuyAmount: 990_000_000n,
    });
  });

  test("behavior: slippage rounds down to 0x's parts per million", async () => {
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

    await fetchZeroExQuote({
      ...leverRequest,
      slippage: 1_999_999_999_999n,
      fetch,
    });

    expect(calls[0]?.url.searchParams.get("slippagePpm")).toBe("1");
  });

  test("behavior: a slippage below one ppm, or zero, is sent as slippagePpm 0", async () => {
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

    for (const [i, slippage] of [999_999_999_999n, 0n].entries()) {
      const quote = await fetchZeroExQuote({
        ...leverRequest,
        slippage,
        fetch,
      });

      expect(calls[i]?.url.searchParams.get("slippagePpm")).toBe("0");
      expect(quote.slippage).toBe(slippage);
    }
  });

  test("[INV-04] behavior: exactly the 10% slippage ceiling is accepted", async () => {
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

    await fetchZeroExQuote({
      ...leverRequest,
      slippage: MAX_SLIPPAGE_TOLERANCE,
      fetch,
    });

    expect(MAX_SLIPPAGE_TOLERANCE).toBe(10n ** 17n);
    expect(calls[0]?.url.searchParams.get("slippagePpm")).toBe("100000");
  });

  test("error: ZeroExQuoteRequestError on a non-2xx response", async () => {
    const { fetch } = createJsonFetch(
      { name: "INPUT_INVALID", message: "bad", data: {} },
      400,
    );

    const error = await fetchZeroExQuote({ ...leverRequest, fetch }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ZeroExQuoteRequestError);
    expect(error).toMatchObject({ status: 400, code: "INPUT_INVALID" });
  });

  test.each([
    [200, null],
    [401, 401],
    [503, 503],
  ])(
    "error: ZeroExQuoteRequestError with status %i reported as %s when the body download is aborted",
    async (status, reported) => {
      const cause = new DOMException(
        "The operation was aborted.",
        "AbortError",
      );
      const fetch: typeof globalThis.fetch = async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(cause);
            },
          }),
          { status },
        );

      const error = await fetchZeroExQuote({ ...leverRequest, fetch }).catch(
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(ZeroExQuoteRequestError);
      expect(error).toMatchObject({ status: reported, code: null, cause });
    },
  );

  test("error: ZeroExQuoteRequestError caused by the abort when the caller's signal cancels the request", async () => {
    const controller = new AbortController();
    const fetch: typeof globalThis.fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        );
      });

    const pending = fetchZeroExQuote({
      ...leverRequest,
      fetch,
      signal: controller.signal,
    }).catch((caught: unknown) => caught);
    controller.abort();
    const error = await pending;

    expect(error).toBeInstanceOf(ZeroExQuoteRequestError);
    expect(error).toMatchObject({
      status: null,
      code: null,
      cause: controller.signal.reason,
    });
  });

  test("error: ZeroExQuoteRequestError keeps the network failure as cause", async () => {
    const cause = new TypeError("fetch failed");
    const fetch: typeof globalThis.fetch = async () => {
      throw cause;
    };

    const error = await fetchZeroExQuote({ ...leverRequest, fetch }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ZeroExQuoteRequestError);
    expect(error).toMatchObject({ status: null, code: null, cause });
  });

  test("error: ZeroExQuoteNoLiquidityError when 0x has no liquidity", async () => {
    const { fetch } = createJsonFetch({ liquidityAvailable: false, zid: "0x" });

    await expect(
      fetchZeroExQuote({ ...leverRequest, fetch }),
    ).rejects.toBeInstanceOf(ZeroExQuoteNoLiquidityError);
  });

  test("error: ZeroExQuoteTypeMismatchError when 0x answers in another mode", async () => {
    const { fetch } = createJsonFetch({
      ...zeroExExactOutputResponse,
      mode: "exact-in",
    });

    await expect(
      fetchZeroExQuote({ ...leverRequest, fetch }),
    ).rejects.toBeInstanceOf(ZeroExQuoteTypeMismatchError);
  });

  test("error: ZeroExQuoteTokenMismatchError when 0x answers for another token", async () => {
    const { fetch } = createJsonFetch({
      ...zeroExExactOutputResponse,
      buyToken: loanToken,
    });

    await expect(
      fetchZeroExQuote({ ...leverRequest, fetch }),
    ).rejects.toBeInstanceOf(ZeroExQuoteTokenMismatchError);
  });

  test.each([
    {
      case: "another buyAmount",
      body: { ...zeroExExactOutputResponse, buyAmount: "999999" },
    },
    {
      case: "a non-integer amount",
      body: { ...zeroExExactOutputResponse, maxSellAmount: "1e9" },
    },
    {
      case: "a missing transaction",
      body: { ...zeroExExactOutputResponse, transaction: null },
    },
    {
      case: "non-hex calldata",
      body: {
        ...zeroExExactOutputResponse,
        transaction: { ...zeroExExactOutputResponse.transaction, data: "exec" },
      },
    },
    {
      case: "odd-length calldata",
      body: {
        ...zeroExExactOutputResponse,
        transaction: {
          ...zeroExExactOutputResponse.transaction,
          data: "0xabc",
        },
      },
    },
    {
      case: "an unknown mode",
      body: { ...zeroExExactOutputResponse, mode: "exact" },
    },
    { case: "a non-object body", body: [] },
  ])("error: ZeroExQuoteMalformedResponseError on $case", async ({ body }) => {
    const { fetch } = createJsonFetch(body);

    await expect(
      fetchZeroExQuote({ ...leverRequest, fetch }),
    ).rejects.toBeInstanceOf(ZeroExQuoteMalformedResponseError);
  });

  test.each([
    {
      kind: "lever" as const,
      body: {
        ...zeroExExactOutputResponse,
        maxSellAmount: String(maxUint256 + 1n),
      },
    },
    {
      kind: "delever" as const,
      body: {
        ...zeroExExactInputResponse,
        minBuyAmount: String(maxUint256 + 1n),
      },
    },
  ])(
    "error: ZeroExQuoteMalformedResponseError on a $kind response amount above uint256",
    async ({ kind, body }) => {
      const { fetch } = createJsonFetch(body);

      await expect(
        fetchZeroExQuote({ ...leverRequest, kind, fetch }),
      ).rejects.toBeInstanceOf(ZeroExQuoteMalformedResponseError);
    },
  );

  test("error: ZeroExQuoteMalformedResponseError on a response amount too long to parse", async () => {
    const { fetch } = createJsonFetch({
      ...zeroExExactOutputResponse,
      maxSellAmount: "9".repeat(100_000),
    });

    await expect(
      fetchZeroExQuote({ ...leverRequest, fetch }),
    ).rejects.toMatchObject({
      constructor: ZeroExQuoteMalformedResponseError,
      reason: "maxSellAmount has more than 78 digits",
    });
  });

  test("error: ZeroExExactOutputUnsupportedError before any request on a native and wrapped-native pair", async () => {
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

    await expect(
      fetchZeroExQuote({
        ...leverRequest,
        marketParams: {
          loanToken: NATIVE_ADDRESS,
          collateralToken: zeroExFixture.wNative,
        },
        fetch,
      }),
    ).rejects.toBeInstanceOf(ZeroExExactOutputUnsupportedError);
    expect(calls).toHaveLength(0);
  });

  test("error: LeverageUnsupportedChainError on a zero-address bundle registration, before any request", async () => {
    registerCustomAddresses({
      addresses: {
        [zeroBundleChainId]: {
          bundles: {
            ...addressesRegistry[zeroBundleChainId]!.bundles,
            zeroExLeverageBundlesV1:
              "0x0000000000000000000000000000000000000000",
          },
        },
      },
    });
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

    await expect(
      fetchZeroExQuote({ ...leverRequest, chainId: zeroBundleChainId, fetch }),
    ).rejects.toMatchObject({ reason: "noBundle" });
    expect(calls).toHaveLength(0);
  });

  test.each([
    {
      case: "a missing amount",
      overrides: { amount: undefined as unknown as bigint },
      ErrorClass: InvalidBigIntInputError,
    },
    {
      case: "a missing slippage",
      overrides: { slippage: undefined as unknown as bigint },
      ErrorClass: InvalidBigIntInputError,
    },
    {
      case: "an amount above uint256",
      overrides: { amount: maxUint256 + 1n },
      ErrorClass: InputExceedsMaxError,
    },
    {
      case: "a zero amount",
      overrides: { amount: 0n },
      ErrorClass: NonPositiveInputError,
    },
    {
      case: "a missing deadline",
      overrides: { deadline: undefined as unknown as bigint },
      ErrorClass: InvalidBigIntInputError,
    },
    {
      case: "a zero deadline",
      overrides: { deadline: 0n },
      ErrorClass: NonPositiveInputError,
    },
    {
      case: "a deadline above uint256",
      overrides: { deadline: maxUint256 + 1n },
      ErrorClass: InputExceedsMaxError,
    },
    {
      case: "slippage above the SDK ceiling",
      overrides: { slippage: 10n ** 17n + 1n },
      ErrorClass: ExcessiveSlippageToleranceError,
    },
    {
      case: "an unknown swap kind",
      overrides: { kind: "leverage" as unknown as "lever" },
      ErrorClass: ZeroExUnknownSwapKindError,
    },
    {
      case: "a chain without a bundle",
      overrides: { chainId: noBundleChainId },
      ErrorClass: LeverageUnsupportedChainError,
    },
  ])(
    "error: refuses $case before any request",
    async ({ overrides, ErrorClass }) => {
      const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);

      await expect(
        fetchZeroExQuote({ ...leverRequest, ...overrides, fetch }),
      ).rejects.toBeInstanceOf(ErrorClass);
      expect(calls).toHaveLength(0);
    },
  );
});

describe.sequential("[MOR-898] fetchZeroExQuote response edges", () => {
  test.each([
    {
      case: "a transaction that is not an object",
      body: { ...zeroExExactOutputResponse, transaction: "0x" },
      reason: "transaction is not an object",
    },
    {
      case: "a transaction target that is not an address",
      body: {
        ...zeroExExactOutputResponse,
        transaction: { ...zeroExExactOutputResponse.transaction, to: "0x1234" },
      },
      reason: 'to "0x1234" is not an address',
    },
    {
      case: "a mode that is not a string",
      body: { ...zeroExExactOutputResponse, mode: 1 },
      reason: "mode is not a string",
    },
    {
      case: "a liquidityAvailable flag that is not a boolean",
      body: { ...zeroExExactOutputResponse, liquidityAvailable: "true" },
      reason: "liquidityAvailable is not a boolean",
    },
  ])(
    "error: ZeroExQuoteMalformedResponseError on $case, naming the field",
    async ({ body, reason }) => {
      const { fetch } = createJsonFetch(body);

      await expect(
        fetchZeroExQuote({ ...leverRequest, fetch }),
      ).rejects.toMatchObject({
        constructor: ZeroExQuoteMalformedResponseError,
        reason,
      });
    },
  );

  test.each([
    {
      case: "a 0x fee that is not an object",
      fees: { zeroExFee: "1500000" },
      reason: "fees.zeroExFee is not an object",
    },
    {
      case: "a gas fee that is a list",
      fees: { gasFee: [] },
      reason: "fees.gasFee is not an object",
    },
    {
      case: "a 0x fee without a type",
      fees: { zeroExFee: { amount: "1500000", token: loanToken } },
      reason: "type is not a string",
    },
    {
      case: "a gas fee with a negative amount",
      fees: { gasFee: { amount: "-1", token: loanToken, type: "gas" } },
      reason: 'amount "-1" is not a non-negative integer string',
    },
    {
      case: "a 0x fee whose token is not an address",
      fees: { zeroExFee: { amount: "1", token: "usdc", type: "volume" } },
      reason: 'token "usdc" is not an address',
    },
  ])(
    "error: ZeroExQuoteMalformedResponseError on $case",
    async ({ fees, reason }) => {
      const { fetch } = createJsonFetch({ ...zeroExExactOutputResponse, fees });

      await expect(
        fetchZeroExQuote({ ...leverRequest, fetch }),
      ).rejects.toMatchObject({
        constructor: ZeroExQuoteMalformedResponseError,
        reason,
      });
    },
  );

  test("error: ZeroExQuoteMalformedResponseError when a successful response body is not JSON", async () => {
    const fetch: typeof globalThis.fetch = async () =>
      new Response("<html>gateway</html>", { status: 200 });

    await expect(
      fetchZeroExQuote({ ...leverRequest, fetch }),
    ).rejects.toMatchObject({
      constructor: ZeroExQuoteMalformedResponseError,
      reason: "body is not JSON",
    });
  });

  test.each([
    { case: "a JSON error body without a name", body: { message: "bad" } },
    { case: "a non-JSON error body", body: "<html>502</html>" },
  ])(
    "error: ZeroExQuoteRequestError with a null code on $case",
    async ({ body }) => {
      const fetch: typeof globalThis.fetch = async () =>
        new Response(typeof body === "string" ? body : JSON.stringify(body), {
          status: 502,
        });

      await expect(
        fetchZeroExQuote({ ...leverRequest, fetch }),
      ).rejects.toMatchObject({
        constructor: ZeroExQuoteRequestError,
        status: 502,
        code: null,
      });
    },
  );

  test("behavior: without an injected fetch, requests through the global fetch", async () => {
    const { calls, fetch } = createJsonFetch(zeroExExactOutputResponse);
    const original = globalThis.fetch;
    globalThis.fetch = fetch;
    try {
      const quote = await fetchZeroExQuote(leverRequest);

      expect(quote.mode).toBe("exactOutput");
      expect(calls).toHaveLength(1);
    } finally {
      globalThis.fetch = original;
    }
  });
});
