import {
  addressesRegistry,
  getChainAddresses,
  NATIVE_ADDRESS,
  registerCustomAddresses,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
} from "@morpho-org/morpho-ts";
import {
  type AbiFunction,
  type Address,
  concatHex,
  encodeFunctionData,
  maxUint256,
  pad,
  parseAbi,
  toHex,
  zeroAddress,
  zeroHash,
} from "viem";
import { assert, describe, expect, test, vi } from "vitest";
import {
  encodeZeroExSwapData,
  registerZeroExFixtureBundle,
  unregisteredZeroExChainIds,
  zeroExExactInputResponse,
  zeroExExactOutputResponse,
  zeroExFixture,
} from "../../test/fixtures/zeroExQuote.js";
import {
  zeroExAllowanceHolderAbi,
  zeroExSettlerBasicAbi,
  zeroExSettlerOtherEntryPointsAbi,
  zeroExSettlerSelectAbi,
} from "../abis.js";
import {
  InputExceedsMaxError,
  InvalidBigIntInputError,
  LeverageUnsupportedChainError,
  NonPositiveInputError,
  ZeroExExactOutputUnsupportedError,
  ZeroExInvalidTxOriginError,
  ZeroExQuoteAmountExceedsCapError,
  ZeroExQuoteChainMismatchError,
  ZeroExQuoteDeadlineMismatchError,
  ZeroExQuoteInvalidModeError,
  ZeroExQuoteMalformedCalldataError,
  ZeroExQuoteMinAmountOutMismatchError,
  ZeroExQuoteNonZeroValueError,
  ZeroExQuoteRecipientMismatchError,
  ZeroExQuoteSellAmountMismatchError,
  ZeroExQuoteShortTimeBoundError,
  ZeroExQuoteSignedOrderActionError,
  ZeroExQuoteTakerMismatchError,
  ZeroExQuoteTargetMismatchError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteTxOriginMismatchError,
  ZeroExQuoteTypeMismatchError,
  ZeroExQuoteUndecodableCalldataError,
  ZeroExQuoteUnsupportedActionError,
  ZeroExSettlerOperatorTargetMismatchError,
  ZeroExUnknownSwapKindError,
} from "../types/index.js";
import type {
  ZeroExExactInputQuote,
  ZeroExExactOutputQuote,
  ZeroExLeverageSwapKind,
  ZeroExQuote,
} from "../types/zeroEx.js";
import { LEVERAGE_DEADLINE_WINDOW } from "./constant.js";
import {
  getZeroExSwapRoute,
  validateZeroExExactOutputPair,
  validateZeroExQuote,
  validateZeroExSwapData,
} from "./zeroExQuote.js";

// Tests of the path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const {
  chainId,
  bundle,
  user,
  settler,
  previousSettler,
  loanToken,
  collateralToken,
} = zeroExFixture;

registerZeroExFixtureBundle();
const [noBundleChainId, zeroBundleChainId] = unregisteredZeroExChainIds as [
  number,
  number,
];

const other = "0x0000000000000000000000000000000000000Bad";
const marketParams = { loanToken, collateralToken };

const exactOutputQuote: ZeroExExactOutputQuote = {
  chainId,
  taker: bundle,
  txOrigin: user,
  slippage: 10_000_000_000_000_000n,
  sellToken: loanToken,
  buyToken: collateralToken,
  blockNumber: 38_123_456n,
  zid: zeroExExactOutputResponse.zid,
  transaction: {
    to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
    data: zeroExExactOutputResponse.transaction.data,
    value: 0n,
  },
  mode: "exactOutput",
  buyAmount: 1_000_000n,
  maxSellAmount: 1_010_000_000n,
  estimatedNetSellAmount: 1_000_000_000n,
};

const exactInputQuote: ZeroExExactInputQuote = {
  ...exactOutputQuote,
  sellToken: collateralToken,
  buyToken: loanToken,
  zid: zeroExExactInputResponse.zid,
  transaction: {
    ...exactOutputQuote.transaction,
    data: zeroExExactInputResponse.transaction.data,
  },
  mode: "exactInput",
  sellAmount: 1_000_000n,
  buyAmount: 1_000_000_000n,
  minBuyAmount: 990_000_000n,
};

const leverParams = {
  quote: exactOutputQuote as ZeroExQuote,
  kind: "lever" as const,
  chainId,
  marketParams,
  userAddress: user,
  maxSwapInput: 1_010_000_000n,
  deadline: zeroExFixture.deadline,
};

const leverSwapData = {
  operator: settler,
  token: loanToken,
  amount: 1_010_000_000n,
  target: settler,
  recipient: bundle,
  buyToken: collateralToken,
  minAmountOut: 1_000_000n,
};

const withSwapData = (
  overrides: Partial<Parameters<typeof encodeZeroExSwapData>[0]>,
) => ({
  ...leverParams,
  quote: {
    ...exactOutputQuote,
    transaction: {
      ...exactOutputQuote.transaction,
      data: encodeZeroExSwapData({ ...leverSwapData, ...overrides }),
    },
  },
});

describe("getZeroExSwapRoute", () => {
  test("default: lever buys exactly the collateral with loan tokens", () => {
    expect(getZeroExSwapRoute("lever", marketParams)).toEqual({
      mode: "exactOutput",
      sellToken: loanToken,
      buyToken: collateralToken,
    });
  });

  test("behavior: exits sell collateral, exact input only for the Delever sized by its sale", () => {
    expect(getZeroExSwapRoute("delever", marketParams)).toEqual({
      mode: "exactInput",
      sellToken: collateralToken,
      buyToken: loanToken,
    });
    expect(getZeroExSwapRoute("deleverExactOutput", marketParams)).toEqual({
      mode: "exactOutput",
      sellToken: collateralToken,
      buyToken: loanToken,
    });
    expect(getZeroExSwapRoute("closeKeepCollateral", marketParams)).toEqual({
      mode: "exactOutput",
      sellToken: collateralToken,
      buyToken: loanToken,
    });
  });

  test.each(["leverage", undefined])(
    "error: ZeroExUnknownSwapKindError on %s",
    (kind) => {
      expect(() =>
        getZeroExSwapRoute(
          kind as unknown as ZeroExLeverageSwapKind,
          marketParams,
        ),
      ).toThrow(ZeroExUnknownSwapKindError);
    },
  );
});

describe("validateZeroExQuote", () => {
  test("default: an exact-output lever quote validates into a swap", () => {
    const swap = validateZeroExQuote(leverParams);

    expect(swap).toMatchObject({
      ...exactOutputQuote,
      settler,
      swapData: exactOutputQuote.transaction.data,
      swapInput: 1_010_000_000n,
      settlerMinAmountOut: 1_000_000n,
    });
  });

  test("error: [S-22] InvalidBigIntInputError when a hand-built exact-input quote has no floor", () => {
    expect(() =>
      validateZeroExQuote({
        ...leverParams,
        quote: {
          ...exactInputQuote,
          minBuyAmount: undefined as unknown as bigint,
        },
        kind: "delever",
        maxSwapInput: 1_000_000n,
      }),
    ).toThrow(
      expect.objectContaining({
        name: "InvalidBigIntInputError",
        field: "quote.minBuyAmount",
      }),
    );
  });

  test("behavior: an exact-input delever quote validates into a swap", () => {
    const swap = validateZeroExQuote({
      ...leverParams,
      quote: exactInputQuote,
      kind: "delever",
      maxSwapInput: 1_000_000n,
    });

    expect(swap).toMatchObject({
      settler,
      swapInput: 1_000_000n,
      settlerMinAmountOut: 990_000_000n,
    });
  });

  test("error: ZeroExQuoteMinAmountOutMismatchError on a zero Settler minimum even when the quote's floor is zero", () => {
    const zeroFloor = (slippage: {
      readonly recipient: Address;
      readonly buyToken: Address;
    }) => ({
      ...leverParams,
      quote: {
        ...exactInputQuote,
        minBuyAmount: 0n,
        transaction: {
          ...exactInputQuote.transaction,
          data: encodeZeroExSwapData({
            operator: settler,
            token: collateralToken,
            amount: 1_000_000n,
            target: settler,
            ...slippage,
            minAmountOut: 0n,
          }),
        },
      },
      kind: "delever" as const,
      maxSwapInput: 1_000_000n,
    });

    expect(() =>
      validateZeroExQuote(
        zeroFloor({ recipient: bundle, buyToken: loanToken }),
      ),
    ).toThrow(ZeroExQuoteMinAmountOutMismatchError);
    expect(
      validateZeroExQuote(
        zeroFloor({ recipient: zeroAddress, buyToken: zeroAddress }),
      ).settlerMinAmountOut,
    ).toBe(0n);
  });

  test("behavior: any Settler that is both operator and target is accepted; whether it is 0x's official one is not checked here", () => {
    const swap = validateZeroExQuote(
      withSwapData({ operator: previousSettler, target: previousSettler }),
    );

    expect(swap.settler).toBe(previousSettler);
  });

  test("behavior: is deterministic for identical inputs", () => {
    expect(validateZeroExQuote(leverParams)).toEqual(
      validateZeroExQuote(leverParams),
    );
  });

  test("error: LeverageUnsupportedChainError without AllowanceHolder at its Cancun address", () => {
    const error = (() => {
      try {
        validateZeroExQuote({ ...leverParams, chainId: 31337 });
      } catch (caught) {
        return caught;
      }
    })();

    expect(error).toBeInstanceOf(LeverageUnsupportedChainError);
    expect(error).toMatchObject({ reason: "noAllowanceHolder" });
  });

  test("error: LeverageUnsupportedChainError without a registered bundle", () => {
    expect(() =>
      validateZeroExQuote({ ...leverParams, chainId: noBundleChainId }),
    ).toThrow(expect.objectContaining({ reason: "noBundle" }));
  });

  test("error: LeverageUnsupportedChainError on a zero-address bundle registration", () => {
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

    expect(() =>
      validateZeroExQuote({ ...leverParams, chainId: zeroBundleChainId }),
    ).toThrow(expect.objectContaining({ reason: "noBundle" }));
  });

  test("error: ZeroExExactOutputUnsupportedError on a native and wrapped-native pair", () => {
    const nativeMarket = {
      loanToken: NATIVE_ADDRESS,
      collateralToken: zeroExFixture.wNative,
    } as const;

    expect(() =>
      validateZeroExQuote({
        ...leverParams,
        marketParams: nativeMarket,
        quote: {
          ...exactOutputQuote,
          sellToken: nativeMarket.loanToken,
          buyToken: nativeMarket.collateralToken,
        },
      }),
    ).toThrow(ZeroExExactOutputUnsupportedError);
  });
});

describe("validateZeroExQuote txOrigin", () => {
  const eoa = "0x00000000000000000000000000000000000000eE";

  test("behavior: a quote requested for the given txOrigin passes, and the user stays the default", () => {
    expect(
      validateZeroExQuote({
        ...leverParams,
        quote: { ...exactOutputQuote, txOrigin: eoa },
        txOrigin: eoa,
      }).swapInput,
    ).toBe(1_010_000_000n);
    expect(validateZeroExQuote(leverParams).swapInput).toBe(1_010_000_000n);
  });

  test("error: ZeroExQuoteTxOriginMismatchError when the quote's txOrigin is not the given one", () => {
    expect(() =>
      validateZeroExQuote({ ...leverParams, txOrigin: eoa }),
    ).toThrow(
      expect.objectContaining({
        name: "ZeroExQuoteTxOriginMismatchError",
        expected: eoa,
        actual: user,
      }),
    );
  });

  test.each([
    ["0x1234", "0x1234"],
    ["an empty string", ""],
    ["a number", 123],
    ["a null-prototype object", Object.create(null)],
    ["an object whose toString is null", { toString: null }],
  ] as const)("error: ZeroExInvalidTxOriginError on %s", (_, txOrigin) => {
    expect(() =>
      validateZeroExQuote({
        ...leverParams,
        txOrigin: txOrigin as unknown as Address,
      }),
    ).toThrow(ZeroExInvalidTxOriginError);
  });
});

describe("[INV-14] [S-5] 0x swapData validation", () => {
  test("rejects a non-string quote mode before comparing it with the route", () => {
    const quote = {
      ...exactOutputQuote,
      mode: 42,
    } as unknown as typeof exactOutputQuote;
    expect(() => validateZeroExQuote({ ...leverParams, quote })).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteInvalidModeError,
        actual: 42,
      }),
    );
  });

  const cases = [
    [
      "chain",
      { ...leverParams, quote: { ...exactOutputQuote, chainId: 1 } },
      ZeroExQuoteChainMismatchError,
    ],
    [
      "quote type",
      {
        ...leverParams,
        kind: "delever" as const,
        marketParams: {
          loanToken: collateralToken,
          collateralToken: loanToken,
        },
      },
      ZeroExQuoteTypeMismatchError,
    ],
    [
      "quote sell token",
      { ...leverParams, quote: { ...exactOutputQuote, sellToken: other } },
      ZeroExQuoteTokenMismatchError,
    ],
    [
      "quote buy token",
      { ...leverParams, quote: { ...exactOutputQuote, buyToken: other } },
      ZeroExQuoteTokenMismatchError,
    ],
    [
      "taker",
      { ...leverParams, quote: { ...exactOutputQuote, taker: other } },
      ZeroExQuoteTakerMismatchError,
    ],
    [
      "txOrigin",
      { ...leverParams, quote: { ...exactOutputQuote, txOrigin: other } },
      ZeroExQuoteTxOriginMismatchError,
    ],
    [
      "value",
      {
        ...leverParams,
        quote: {
          ...exactOutputQuote,
          transaction: { ...exactOutputQuote.transaction, value: 1n },
        },
      },
      ZeroExQuoteNonZeroValueError,
    ],
    [
      "transaction target",
      {
        ...leverParams,
        quote: {
          ...exactOutputQuote,
          transaction: { ...exactOutputQuote.transaction, to: other },
        },
      },
      ZeroExQuoteTargetMismatchError,
    ],
    [
      "missing swap input cap",
      { ...leverParams, maxSwapInput: undefined as unknown as bigint },
      InvalidBigIntInputError,
    ],
    [
      "zero swap input cap",
      { ...leverParams, maxSwapInput: 0n },
      NonPositiveInputError,
    ],
    [
      "missing deadline",
      { ...leverParams, deadline: undefined as unknown as bigint },
      InvalidBigIntInputError,
    ],
    ["zero deadline", { ...leverParams, deadline: 0n }, NonPositiveInputError],
    [
      "deadline above uint256",
      { ...leverParams, deadline: maxUint256 + 1n },
      InputExceedsMaxError,
    ],
    [
      "operator",
      withSwapData({ operator: other }),
      ZeroExSettlerOperatorTargetMismatchError,
    ],
    [
      "unknown swap kind",
      { ...leverParams, kind: "leverage" as unknown as "lever" },
      ZeroExUnknownSwapKindError,
    ],
    [
      "Settler target",
      withSwapData({ target: other }),
      ZeroExSettlerOperatorTargetMismatchError,
    ],
    [
      "exec token",
      withSwapData({ token: other }),
      ZeroExQuoteTokenMismatchError,
    ],
    [
      "amount",
      withSwapData({ amount: 1_010_000_001n }),
      ZeroExQuoteAmountExceedsCapError,
    ],
    [
      "recipient",
      withSwapData({ recipient: user }),
      ZeroExQuoteRecipientMismatchError,
    ],
    [
      "Settler buy token",
      withSwapData({ buyToken: other }),
      ZeroExQuoteTokenMismatchError,
    ],
    [
      "AllowanceHolder amount below the quote's maxSellAmount",
      withSwapData({ amount: 1_009_999_999n }),
      ZeroExQuoteSellAmountMismatchError,
    ],
    [
      "Settler minimum output below the quote's buy amount",
      withSwapData({ minAmountOut: 999_999n }),
      ZeroExQuoteMinAmountOutMismatchError,
    ],
    [
      "Settler minimum output of zero with the bundle as recipient",
      withSwapData({ minAmountOut: 0n }),
      ZeroExQuoteMinAmountOutMismatchError,
    ],
    [
      "Settler recipient of zero beside a buy token",
      withSwapData({ recipient: zeroAddress }),
      ZeroExQuoteRecipientMismatchError,
    ],
  ] as const;

  test.each(
    cases.map(([field, params, ErrorClass]) => ({ field, params, ErrorClass })),
  )("error: a mutated $field is refused", ({ params, ErrorClass }) => {
    expect(() => validateZeroExQuote(params)).toThrow(ErrorClass);
  });

  test("error: ZeroExQuoteUndecodableCalldataError on the shipped bundle when exec does not wrap Settler execute, with exec still checked first", () => {
    const execData = (amount: bigint) =>
      encodeFunctionData({
        abi: zeroExAllowanceHolderAbi,
        functionName: "exec",
        args: [settler, loanToken, amount, settler, "0xdeadbeef"],
      });
    const withData = (data: `0x${string}`) => ({
      ...leverParams,
      quote: {
        ...exactOutputQuote,
        transaction: { ...exactOutputQuote.transaction, data },
      },
    });

    expect(() =>
      validateZeroExQuote(withData(execData(1_010_000_000n))),
    ).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteUndecodableCalldataError,
        layer: "settler",
        bundle,
      }),
    );
    expect(() =>
      validateZeroExQuote(withData(execData(1_010_000_001n))),
    ).toThrow(ZeroExQuoteAmountExceedsCapError);
  });

  test("error: ZeroExQuoteUndecodableCalldataError on the shipped bundle when the calldata is not an AllowanceHolder exec call, with the envelope still checked first", () => {
    const withTransaction = (
      transaction: Partial<typeof exactOutputQuote.transaction>,
    ) => ({
      ...leverParams,
      quote: {
        ...exactOutputQuote,
        transaction: {
          ...exactOutputQuote.transaction,
          data: "0xdeadbeef" as const,
          ...transaction,
        },
      },
    });

    expect(() => validateZeroExQuote(withTransaction({}))).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteUndecodableCalldataError,
        layer: "allowanceHolder",
        bundle,
      }),
    );
    expect(() => validateZeroExQuote(withTransaction({ value: 1n }))).toThrow(
      ZeroExQuoteNonZeroValueError,
    );
    expect(() => validateZeroExQuote(withTransaction({ to: settler }))).toThrow(
      ZeroExQuoteTargetMismatchError,
    );
  });

  test.each([
    [
      "executeWithPermit",
      [
        { recipient: bundle, buyToken: collateralToken, minAmountOut: 1n },
        [],
        zeroHash,
        "0x",
      ],
    ],
    [
      "executeMetaTxn",
      [
        { recipient: bundle, buyToken: collateralToken, minAmountOut: 1n },
        [],
        zeroHash,
        bundle,
        "0x",
      ],
    ],
  ] as const)(
    "error: ZeroExQuoteMalformedCalldataError when the Settler layer decodes as %s, not execute",
    (functionName, args) => {
      const settlerData = encodeFunctionData({
        abi: zeroExSettlerOtherEntryPointsAbi,
        functionName,
        args,
      } as never);
      const data = encodeFunctionData({
        abi: zeroExAllowanceHolderAbi,
        functionName: "exec",
        args: [settler, loanToken, 1_010_000_000n, settler, settlerData],
      });

      expect(() =>
        validateZeroExQuote({
          ...leverParams,
          quote: {
            ...exactOutputQuote,
            transaction: { ...exactOutputQuote.transaction, data },
          },
        }),
      ).toThrow(ZeroExQuoteMalformedCalldataError);
    },
  );

  test("default: a validated quote carries its Settler, swap input and Settler minimum output", () => {
    expect(validateZeroExQuote(leverParams)).toMatchObject({
      settler,
      swapInput: 1_010_000_000n,
      settlerMinAmountOut: 1_000_000n,
    });
  });

  test("behavior: an all-zero Settler slippage is accepted and leaves the output check to the bundle", () => {
    const swap = validateZeroExQuote(
      withSwapData({
        recipient: zeroAddress,
        buyToken: zeroAddress,
        minAmountOut: 0n,
      }),
    );

    expect(swap.settlerMinAmountOut).toBe(0n);
  });

  test.each([
    {
      field: "buy token",
      slippage: {
        recipient: zeroAddress,
        buyToken: loanToken,
        minAmountOut: 0n,
      },
    },
    {
      field: "minimum output",
      slippage: {
        recipient: zeroAddress,
        buyToken: zeroAddress,
        minAmountOut: 1n,
      },
    },
  ])(
    "error: ZeroExQuoteRecipientMismatchError when only the $field of the all-zero Settler slippage is set",
    ({ slippage }) => {
      expect(() => validateZeroExQuote(withSwapData(slippage))).toThrow(
        ZeroExQuoteRecipientMismatchError,
      );
      expect(() => validateZeroExQuote(withSwapData(slippage))).toThrow(
        "zero recipient but a nonzero buy token or minimum output",
      );
    },
  );

  test("error: [S-5] ZeroExQuoteUnsupportedActionError for a route through a Settler action selector absent from the deployed Settlers", () => {
    expect(() =>
      validateZeroExQuote(
        withSwapData({
          actions: [
            `0xdeadbeef00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000`,
          ],
        }),
      ),
    ).toThrow(ZeroExQuoteUnsupportedActionError);
  });

  test("behavior: a Settler minimum output above the quote's floor passes", () => {
    expect(
      validateZeroExQuote(withSwapData({ minAmountOut: 1_000_001n }))
        .settlerMinAmountOut,
    ).toBe(1_000_001n);
  });

  test("behavior: the amount bound is inclusive", () => {
    expect(() =>
      validateZeroExQuote({ ...leverParams, maxSwapInput: 1_009_999_999n }),
    ).toThrow(ZeroExQuoteAmountExceedsCapError);
    expect(validateZeroExQuote(leverParams).swapInput).toBe(1_010_000_000n);
  });

  test("error: ZeroExQuoteSellAmountMismatchError when the cap allows more and exec pulls one wei over the quote", () => {
    expect(() =>
      validateZeroExQuote({
        ...withSwapData({ amount: 1_010_000_001n }),
        maxSwapInput: 1_010_000_002n,
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteSellAmountMismatchError,
        expected: 1_010_000_000n,
        actual: 1_010_000_001n,
      }),
    );
  });

  test("error: InvalidBigIntInputError when an all-zero Settler slippage comes with a quote that has no floor", () => {
    const params = withSwapData({
      recipient: zeroAddress,
      buyToken: zeroAddress,
      minAmountOut: 0n,
    });

    expect(() =>
      validateZeroExQuote({
        ...params,
        quote: { ...params.quote, buyAmount: undefined as unknown as bigint },
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: InvalidBigIntInputError,
        field: "quote.buyAmount",
      }),
    );
  });

  test("error: InvalidBigIntInputError when a quote has undecodable calldata and no floor", () => {
    expect(() =>
      validateZeroExQuote({
        ...leverParams,
        quote: {
          ...exactInputQuote,
          transaction: { ...exactInputQuote.transaction, data: "0xdeadbeef" },
          minBuyAmount: undefined as unknown as bigint,
        },
        kind: "delever",
        maxSwapInput: 1_000_000n,
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: InvalidBigIntInputError,
        field: "quote.minBuyAmount",
      }),
    );
  });

  test.each([
    {
      mode: "exact input",
      field: "quote.sellAmount",
      params: {
        ...leverParams,
        quote: {
          ...exactInputQuote,
          transaction: { ...exactInputQuote.transaction, data: "0xdeadbeef" },
          sellAmount: undefined as unknown as bigint,
        } as ZeroExQuote,
        kind: "delever" as const,
        maxSwapInput: 1_000_000n,
      },
    },
    {
      mode: "exact output",
      field: "quote.maxSellAmount",
      params: {
        ...leverParams,
        quote: {
          ...exactOutputQuote,
          transaction: { ...exactOutputQuote.transaction, data: "0xdeadbeef" },
          maxSellAmount: undefined as unknown as bigint,
        } as ZeroExQuote,
      },
    },
  ])(
    "error: InvalidBigIntInputError naming $field when a $mode quote has undecodable calldata and no sell amount",
    ({ field, params }) => {
      expect(() => validateZeroExQuote(params)).toThrow(
        expect.objectContaining({
          constructor: InvalidBigIntInputError,
          field,
        }),
      );
    },
  );

  test("error: InvalidBigIntInputError naming quote.buyAmount when a exact-input quote has undecodable calldata and no buy amount", () => {
    expect(() =>
      validateZeroExQuote({
        ...leverParams,
        quote: {
          ...exactInputQuote,
          transaction: { ...exactInputQuote.transaction, data: "0xdeadbeef" },
          buyAmount: undefined as unknown as bigint,
        } as ZeroExQuote,
        kind: "delever",
        maxSwapInput: 1_000_000n,
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: InvalidBigIntInputError,
        field: "quote.buyAmount",
      }),
    );
  });
});

describe("[MOR-898] validateZeroExQuote coverage edges", () => {
  test("behavior: an exact-output pair passes on an AllowanceHolder chain that registers no wrapped native token", () => {
    const chainWithoutWNative = [...ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS].find(
      (id) => getChainAddresses(id).wNative == null,
    );
    assert(chainWithoutWNative != null);

    expect(() =>
      validateZeroExExactOutputPair({
        chainId: chainWithoutWNative,
        mode: "exactOutput",
        sellToken: NATIVE_ADDRESS,
        buyToken: collateralToken,
      }),
    ).not.toThrow();
  });

  test("error: InvalidBigIntInputError naming quote.buyAmount when a hand-built exact-output quote has no buy amount", () => {
    const params = withSwapData({});

    expect(() =>
      validateZeroExQuote({
        ...params,
        quote: {
          ...params.quote,
          buyAmount: undefined as unknown as bigint,
        },
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: InvalidBigIntInputError,
        field: "quote.buyAmount",
      }),
    );
  });
});

describe("[INV-14] validateZeroExQuote Settler actions", () => {
  const { deadline } = zeroExFixture;
  const amm = `0x8d68a156${"00".repeat(32)}` as const;
  const action = (selector: `0x${string}`) =>
    `${selector}${"00".repeat(64)}` as const;
  const permit = (permitDeadline: bigint) =>
    concatHex([
      "0xc1fb425e",
      pad(settler),
      pad("0x", { size: 3 * 32 }),
      pad(toHex(permitDeadline)),
      pad("0x", { size: 7 * 32 }),
    ]);
  const timeCheck = (selector: `0x${string}`, value: bigint) =>
    concatHex([selector, pad(toHex(value)), pad("0x", { size: 32 })]);
  const basic = (words: readonly bigint[], push = false) =>
    encodeFunctionData({
      abi: zeroExSettlerBasicAbi,
      functionName: push ? "BASIC_PUSH" : "BASIC",
      args: [
        loanToken,
        10_000n,
        other,
        4n,
        concatHex(["0x12345678", ...words.map((word) => pad(toHex(word)))]),
      ],
    });
  const select = (candidates: readonly (readonly `0x${string}`[])[]) =>
    encodeFunctionData({
      abi: zeroExSettlerSelectAbi,
      functionName: "SELECT",
      args: [500_000n, collateralToken, candidates.map(() => 1n), candidates],
    });
  const nestedSelect = (levels: number): `0x${string}` =>
    select([[levels === 1 ? amm : nestedSelect(levels - 1)]]);
  const validate = (actions: readonly `0x${string}`[]) =>
    validateZeroExQuote(withSwapData({ actions }));

  test("default: a permit, AMM actions, a SELECT of AMM candidates and time checks reaching the deadline pass", () => {
    const swap = validate([
      permit(deadline),
      timeCheck("0xbd01c226", deadline),
      timeCheck("0x562e052c", deadline + 1n),
      select([[amm], [amm, nestedSelect(1)]]),
      basic([deadline, 1n, deadline + 1n]),
      amm,
    ]);

    expect(swap.settler).toBe(settler);
  });

  test.each([
    ["RFQ", "0xd92aadfb"],
    ["RFQ_VIP", "0x604ba49a"],
    ["BEBOP", "0x670335be"],
    ["METATXN_RFQ_VIP", "0x9714f25e"],
    ["METATXN_UNISWAPV3_VIP", "0x45d8bb1f"],
    ["METATXN_TRANSFER_FROM", "0x0dfeb419"],
  ] as const)(
    "error: ZeroExQuoteSignedOrderActionError for a top-level %s action",
    (name, selector) => {
      expect(() => validate([amm, action(selector)])).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteSignedOrderActionError,
          action: name,
          path: "[1]",
        }),
      );
    },
  );

  test("error: ZeroExQuoteSignedOrderActionError for a BEBOP action in a SELECT candidate", () => {
    expect(() =>
      validate([amm, select([[amm], [amm, action("0x670335be")]])]),
    ).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteSignedOrderActionError,
        action: "BEBOP",
        path: "[1].candidates[1][1]",
      }),
    );
  });

  test("error: ZeroExQuoteSignedOrderActionError for an RFQ action in a depth-2 SELECT candidate", () => {
    expect(() =>
      validate([amm, select([[amm], [select([[action("0xd92aadfb")]])]])]),
    ).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteSignedOrderActionError,
        action: "RFQ",
        path: "[1].candidates[1][0].candidates[0][0]",
      }),
    );
  });

  test("error: a signed-order action refuses even with an all-zero Settler slippage", () => {
    expect(() =>
      validateZeroExQuote(
        withSwapData({
          recipient: zeroAddress,
          buyToken: zeroAddress,
          minAmountOut: 0n,
          actions: [action("0x604ba49a")],
        }),
      ),
    ).toThrow(ZeroExQuoteSignedOrderActionError);
  });

  test.each([
    {
      where: "at top-level index 1",
      actions: [amm, permit(deadline)],
      path: "[1]",
    },
    {
      where: "in a SELECT candidate",
      actions: [select([[permit(deadline)]])],
      path: "[0].candidates[0][0]",
    },
  ])(
    "error: ZeroExQuoteUnsupportedActionError for a permit action $where",
    ({ actions, path }) => {
      expect(() => validate(actions)).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteUnsupportedActionError,
          selector: "0xc1fb425e",
          path,
        }),
      );
    },
  );

  describe.each([
    ["NATIVE_CHECK", "0xbd01c226"],
    ["ATTEST", "0x562e052c"],
  ] as const)("%s", (name, selector) => {
    test("behavior: a top-level deadline equal to the signed one passes", () => {
      expect(validate([amm, timeCheck(selector, deadline)]).settler).toBe(
        settler,
      );
    });

    test("error: ZeroExQuoteDeadlineMismatchError for a top-level deadline one second short", () => {
      expect(() => validate([amm, timeCheck(selector, deadline - 1n)])).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteDeadlineMismatchError,
          expected: deadline,
          actual: deadline - 1n,
          action: name,
        }),
      );
    });

    test("error: ZeroExQuoteUnsupportedActionError in a SELECT candidate, even with the signed deadline", () => {
      expect(() =>
        validate([select([[timeCheck(selector, deadline)]])]),
      ).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteUnsupportedActionError,
          selector,
          path: "[0].candidates[0][0]",
        }),
      );
    });

    test("error: ZeroExQuoteMalformedCalldataError for an action too short to hold its deadline", () => {
      expect(() => validate([`${selector}${"00".repeat(31)}`])).toThrow(
        ZeroExQuoteMalformedCalldataError,
      );
    });
  });

  describe.each([
    ["BASIC", false],
    ["BASIC_PUSH", true],
  ] as const)("%s", (_name, push) => {
    const lowest = deadline - LEVERAGE_DEADLINE_WINDOW - 86_400n;

    test.each([
      ["the signed deadline", deadline],
      ["one second below the time-bound window", lowest - 1n],
      ["far above the deadline", maxUint256],
    ])("behavior: a word at %s passes", (_where, word) => {
      expect(validate([amm, basic([1n, word], push)]).settler).toBe(settler);
    });

    test.each([
      ["one second before the deadline", deadline - 1n],
      ["the lowest time bound of the window", lowest],
    ])(
      "error: ZeroExQuoteShortTimeBoundError for a word at %s",
      (_where, word) => {
        expect(() =>
          validate([amm, basic([1n, deadline, word], push)]),
        ).toThrow(
          expect.objectContaining({
            constructor: ZeroExQuoteShortTimeBoundError,
            path: "[1]",
            word: 2,
            value: word,
            deadline,
          }),
        );
      },
    );

    test("error: ZeroExQuoteShortTimeBoundError for a short word in a SELECT candidate", () => {
      expect(() =>
        validate([select([[amm, basic([deadline - 60n], push)]])]),
      ).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteShortTimeBoundError,
          path: "[0].candidates[0][1]",
          word: 0,
        }),
      );
    });
  });

  test("error: ZeroExQuoteMalformedCalldataError for a BASIC action that does not decode", () => {
    expect(() => validate([`0x38c9c147${"00".repeat(32)}`])).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteMalformedCalldataError,
        reason: "Settler BASIC does not decode",
      }),
    );
  });

  test.each([
    { depth: 0, actions: [amm, action("0xdeadbeef")], path: "[1]" },
    {
      depth: 1,
      actions: [select([[amm, action("0xdeadbeef")]])],
      path: "[0].candidates[0][1]",
    },
    {
      depth: 2,
      actions: [amm, select([[amm], [select([[action("0xdeadbeef")]])]])],
      path: "[1].candidates[1][0].candidates[0][0]",
    },
  ])(
    "error: [S-5] ZeroExQuoteUnsupportedActionError for an unknown selector at depth $depth",
    ({ actions, path }) => {
      expect(() => validate(actions)).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteUnsupportedActionError,
          selector: "0xdeadbeef",
          path,
        }),
      );
    },
  );

  test("error: ZeroExQuoteUnsupportedActionError for an empty action", () => {
    expect(() => validate([amm, "0x"])).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteUnsupportedActionError,
        selector: "0x",
        path: "[1]",
      }),
    );
  });

  test("behavior: a SELECT nested three levels deep is walked and accepted when AMM-only", () => {
    expect(validate([amm, nestedSelect(3)]).settler).toBe(settler);
  });

  test("error: ZeroExQuoteMalformedCalldataError for a SELECT nested four levels deep, never passing unchecked", () => {
    expect(() => validate([amm, nestedSelect(4)])).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteMalformedCalldataError,
        reason: "Settler SELECT nested deeper than 3 levels",
      }),
    );
  });

  test.each([
    { where: "at the top level", actions: [amm, "0x42032aef00" as const] },
    {
      where: "in a SELECT candidate",
      actions: [amm, select([[amm, "0x42032aef00"]])],
    },
  ])(
    "error: ZeroExQuoteMalformedCalldataError for a SELECT that does not decode $where, never passing unchecked",
    ({ actions }) => {
      expect(() => validate(actions)).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteMalformedCalldataError,
          reason: "Settler SELECT does not decode",
        }),
      );
    },
  );
});

describe("[INV-14] validateZeroExQuote permit deadline", () => {
  const { deadline } = zeroExFixture;
  const permit =
    "((address token, uint256 amount) permitted, uint256 nonce, uint256 deadline) permit";
  // Exact signatures from ISettlerActions.sol at 0x-settler 243fb92, with the Permit2 struct inlined.
  const permitActions = [
    [
      "TRANSFER_FROM",
      `function TRANSFER_FROM(address recipient, ${permit}, bytes sig)`,
    ],
    [
      "UNISWAPV4_VIP",
      `function UNISWAPV4_VIP(address recipient, ${permit}, uint8 forkId, bool feeOnTransfer, uint256 hashMul, uint256 hashMod, bytes fills, bytes sig, uint256 amountOutMin)`,
    ],
    [
      "BALANCERV3_VIP",
      `function BALANCERV3_VIP(address recipient, ${permit}, bool feeOnTransfer, uint256 hashMul, uint256 hashMod, bytes fills, bytes sig, uint256 amountOutMin)`,
    ],
    [
      "PANCAKE_INFINITY_VIP",
      `function PANCAKE_INFINITY_VIP(address recipient, ${permit}, uint8 forkId, bool feeOnTransfer, uint256 hashMul, uint256 hashMod, bytes fills, bytes sig, uint256 amountOutMin)`,
    ],
    [
      "UNISWAPV3_VIP",
      `function UNISWAPV3_VIP(address recipient, ${permit}, bytes path, bytes sig, uint256 amountOutMin)`,
    ],
    [
      "CURVE_TRICRYPTO_VIP",
      `function CURVE_TRICRYPTO_VIP(address recipient, ${permit}, uint80 poolInfo, bytes sig, uint256 minBuyAmount)`,
    ],
    [
      "EKUBOV3_VIP",
      `function EKUBOV3_VIP(address recipient, ${permit}, bool feeOnTransfer, uint256 hashMul, uint256 hashMod, bytes fills, bytes sig, uint256 amountOutMin)`,
    ],
  ] as const;
  const transfer = `0x8d68a156${"00".repeat(32)}` as const;

  const encodePermitAction = (signature: string, permitDeadline: bigint) => {
    const item = parseAbi([signature] as readonly string[])[0] as AbiFunction;
    const args = item.inputs.map((input) => {
      if (input.name === "recipient") {
        return settler;
      }
      if (input.name === "permit") {
        return {
          permitted: { token: loanToken, amount: 1_010_000_000n },
          nonce: 7n,
          deadline: permitDeadline,
        };
      }
      if (input.type === "bytes") {
        return "0x1234";
      }
      return input.type === "bool" ? false : 1n;
    });
    return encodeFunctionData({
      abi: [item],
      functionName: item.name,
      args,
    } as Parameters<typeof encodeFunctionData>[0]);
  };

  test.each(permitActions)(
    "behavior: a %s action carrying the signed deadline is accepted",
    (_action, signature) => {
      const swap = validateZeroExQuote(
        withSwapData({
          actions: [encodePermitAction(signature, deadline), transfer],
        }),
      );

      expect(swap.settler).toBe(settler);
    },
  );

  test.each(permitActions)(
    "error: ZeroExQuoteDeadlineMismatchError for a %s action carrying 0x's default deadline",
    (action, signature) => {
      const actual = deadline - 3_300n;

      expect(() =>
        validateZeroExQuote(
          withSwapData({
            actions: [encodePermitAction(signature, actual), transfer],
          }),
        ),
      ).toThrow(
        expect.objectContaining({
          name: "ZeroExQuoteDeadlineMismatchError",
          expected: deadline,
          actual,
          action,
        }),
      );
    },
  );

  test("error: ZeroExQuoteUnsupportedActionError for a later permit action when the first one matches", () => {
    expect(() =>
      validateZeroExQuote(
        withSwapData({
          actions: [
            encodePermitAction(permitActions[0][1], deadline),
            encodePermitAction(permitActions[4][1], deadline),
          ],
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteUnsupportedActionError,
        selector: "0x3036d6a6",
        path: "[1]",
      }),
    );
  });

  test("behavior: a quote with no permit action has no permit deadline to check", () => {
    const swap = validateZeroExQuote(withSwapData({ actions: [transfer] }));

    expect(swap.settler).toBe(settler);
  });

  test("error: ZeroExQuoteMalformedCalldataError for a permit action too short to hold its deadline", () => {
    expect(() =>
      validateZeroExQuote(
        withSwapData({
          actions: [`0xc1fb425e${"00".repeat(4 * 32 + 31)}`, transfer],
        }),
      ),
    ).toThrow(ZeroExQuoteMalformedCalldataError);
  });
});

describe("validateZeroExSwapData", () => {
  const swapDataParams = {
    swapData: exactOutputQuote.transaction.data,
    kind: "lever" as const,
    chainId,
    marketParams,
    maxSwapInput: 1_010_000_000n,
    swapInput: 1_010_000_000n,
    minAmountOut: 1_000_000n,
    deadline: zeroExFixture.deadline,
  };

  test("default: checks a Lever's swapData like its quote and returns its sell token, Settler, input, floor and fee", () => {
    expect(validateZeroExSwapData(swapDataParams)).toEqual({
      sellToken: marketParams.loanToken,
      settler,
      swapInput: 1_010_000_000n,
      settlerMinAmountOut: 1_000_000n,
      swapFeeAssets: 0n,
    });
  });

  test("behavior: checks a Delever's exact-input swapData against its floor", () => {
    expect(
      validateZeroExSwapData({
        ...swapDataParams,
        swapData: exactInputQuote.transaction.data,
        kind: "delever",
        maxSwapInput: 1_000_000n,
        swapInput: 1_000_000n,
        minAmountOut: 990_000_000n,
      }).swapInput,
    ).toBe(1_000_000n);
  });

  test("error: ZeroExQuoteSellAmountMismatchError when exec pulls another amount than swapInput", () => {
    expect(() =>
      validateZeroExSwapData({ ...swapDataParams, swapInput: 1_009_999_999n }),
    ).toThrow(ZeroExQuoteSellAmountMismatchError);
  });

  test("error: ZeroExQuoteMinAmountOutMismatchError when the Settler floor is below minAmountOut", () => {
    expect(() =>
      validateZeroExSwapData({ ...swapDataParams, minAmountOut: 1_000_001n }),
    ).toThrow(ZeroExQuoteMinAmountOutMismatchError);
  });

  test("error: ZeroExQuoteUndecodableCalldataError when swapData is not an AllowanceHolder exec call", () => {
    expect(() =>
      validateZeroExSwapData({ ...swapDataParams, swapData: "0xdeadbeef" }),
    ).toThrow(ZeroExQuoteUndecodableCalldataError);
  });

  test("error: ZeroExQuoteDeadlineMismatchError when the permit deadline is not the signed deadline", () => {
    expect(() =>
      validateZeroExSwapData({
        ...swapDataParams,
        deadline: zeroExFixture.deadline + 1n,
      }),
    ).toThrow(ZeroExQuoteDeadlineMismatchError);
  });

  test.each(["swapInput", "minAmountOut"] as const)(
    "error: InvalidBigIntInputError when %s is not a bigint",
    (field) => {
      expect(() =>
        validateZeroExSwapData({
          ...swapDataParams,
          [field]: 1 as unknown as bigint,
        }),
      ).toThrow(InvalidBigIntInputError);
    },
  );

  test.each([
    { name: "zero", minAmountOut: 0n, error: NonPositiveInputError },
    { name: "negative", minAmountOut: -1n, error: NonPositiveInputError },
    {
      name: "above uint256",
      minAmountOut: maxUint256 + 1n,
      error: InputExceedsMaxError,
    },
  ])(
    "error: rejects a $name minAmountOut on both route shapes",
    ({ minAmountOut, error }) => {
      expect(() =>
        validateZeroExSwapData({ ...swapDataParams, minAmountOut }),
      ).toThrow(error);
      expect(() =>
        validateZeroExSwapData({
          ...swapDataParams,
          swapData: exactInputQuote.transaction.data,
          kind: "delever",
          maxSwapInput: 1_000_000n,
          swapInput: 1_000_000n,
          minAmountOut,
        }),
      ).toThrow(error);
    },
  );

  test("error: NonPositiveInputError on a zero swapInput", () => {
    expect(() =>
      validateZeroExSwapData({ ...swapDataParams, swapInput: 0n }),
    ).toThrow(NonPositiveInputError);
  });

  test("error: LeverageUnsupportedChainError without a registered bundle", () => {
    expect(() =>
      validateZeroExSwapData({ ...swapDataParams, chainId: noBundleChainId }),
    ).toThrow(LeverageUnsupportedChainError);
  });

  test("error: ZeroExUnknownSwapKindError on an unknown kind", () => {
    expect(() =>
      validateZeroExSwapData({
        ...swapDataParams,
        kind: "leverage" as ZeroExLeverageSwapKind,
      }),
    ).toThrow(ZeroExUnknownSwapKindError);
  });
});
