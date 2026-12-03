import { readdirSync, readFileSync } from "node:fs";
import { ChainId } from "@morpho-org/morpho-ts";
import {
  decodeFunctionData,
  encodeFunctionData,
  type Hex,
  zeroAddress,
} from "viem";
import { describe, expect, test, vi } from "vitest";
import { readZeroExPermitDeadline } from "../../test/fixtures/zeroExQuote.js";
import { zeroExRecording } from "../../test/fixtures/zeroExRecordedQuotes.js";
import {
  type RecordedZeroExRoute,
  recordedZeroExRoutes,
} from "../../test/fixtures/zeroExRecordedRoutes.js";
import {
  zeroExAllowanceHolderAbi,
  zeroExSettlerAbi,
  zeroExSettlerSelectAbi,
} from "../abis.js";
import { validateZeroExQuote } from "../helpers/zeroExQuote.js";
import {
  ZeroExQuoteAmountExceedsCapError,
  ZeroExQuoteChainMismatchError,
  ZeroExQuoteMinAmountOutMismatchError,
  ZeroExQuoteNonZeroValueError,
  ZeroExQuoteRecipientMismatchError,
  ZeroExQuoteSellAmountMismatchError,
  ZeroExQuoteTakerMismatchError,
  ZeroExQuoteTargetMismatchError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteTxOriginMismatchError,
  ZeroExQuoteTypeMismatchError,
  ZeroExQuoteUndecodableCalldataError,
  ZeroExSettlerOperatorTargetMismatchError,
} from "../types/index.js";
import type { ZeroExQuote } from "../types/zeroEx.js";
import { fetchZeroExQuote } from "./fetchZeroExQuote.js";

vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@morpho-org/morpho-ts")>();
  const { zeroExRecording: recording } = await import(
    "../../test/fixtures/zeroExRecordedQuotes.js"
  );
  const recordedChainIds = new Set<number>([
    original.ChainId.EthMainnet,
    original.ChainId.BaseMainnet,
  ]);
  return {
    ...original,
    isZeroExLeverageChain: (chainId: number) =>
      recordedChainIds.has(chainId) || original.isZeroExLeverageChain(chainId),
    // The recorded bundle stands in for the shipped one.
    isShippedZeroExLeverageBundle: (chainId: number, address: string) =>
      (recordedChainIds.has(chainId) &&
        address.toLowerCase() === recording.bundle.toLowerCase()) ||
      original.isShippedZeroExLeverageBundle(chainId, address),
    getChainAddresses: (chainId: number) => {
      const addresses = original.getChainAddresses(chainId);
      if (!recordedChainIds.has(chainId)) {
        return addresses;
      }
      return {
        ...addresses,
        bundles: {
          ...addresses.bundles,
          zeroExLeverageBundlesV1: recording.bundle,
        },
      };
    },
  };
});

const { user, slippage } = zeroExRecording;
const attacker = "0x000000000000000000000000000000000000dEaD" as const;

const route = (label: string) => {
  const found = recordedZeroExRoutes.find((r) => r.label === label);
  if (found == null) {
    throw new Error(`no recorded route "${label}"`);
  }
  return found;
};

const fetchRecorded = (recorded: RecordedZeroExRoute) =>
  fetchZeroExQuote({
    chainId: recorded.chainId,
    kind: recorded.kind,
    marketParams: recorded.marketParams,
    userAddress: user,
    amount: recorded.amount,
    slippage,
    deadline: readZeroExPermitDeadline(
      recorded.response.transaction.data as Hex,
    ),
    apiKey: "test-key",
    fetch: async () =>
      new Response(JSON.stringify(recorded.response), { status: 200 }),
  });

/** Swap input cap the action signs: the requested sell amount, or the quote's own maximum for an exact output. */
const swapInputCap = (recorded: RecordedZeroExRoute, quote: ZeroExQuote) =>
  quote.mode === "exactOutput" ? quote.maxSellAmount : recorded.amount;

const validate = (
  recorded: RecordedZeroExRoute,
  quote: ZeroExQuote & {
    readonly maxSwapInput?: bigint;
  },
) =>
  validateZeroExQuote({
    quote,
    kind: recorded.kind,
    chainId: recorded.chainId,
    marketParams: recorded.marketParams,
    userAddress: user,
    maxSwapInput: quote.maxSwapInput ?? swapInputCap(recorded, quote),
    deadline: readZeroExPermitDeadline(
      recorded.response.transaction.data as Hex,
    ),
  });

const decodeSwap = (quote: ZeroExQuote) => {
  const [operator, token, amount, target, settlerData] = decodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    data: quote.transaction.data,
  }).args;
  const [slippageStruct, actions, zid] = decodeFunctionData({
    abi: zeroExSettlerAbi,
    data: settlerData,
  }).args;
  return {
    operator,
    token,
    amount,
    target,
    slippage: slippageStruct,
    actions: [...actions],
    zid,
    settlerSelector: settlerData.slice(0, 10) as Hex,
  };
};

/** Re-encodes a recorded quote's calldata after one change, keeping every other byte 0x returned. */
const tamper = (
  quote: ZeroExQuote,
  change: (swap: ReturnType<typeof decodeSwap>) => void,
): ZeroExQuote => {
  const swap = decodeSwap(quote);
  change(swap);
  const settlerData = encodeFunctionData({
    abi: zeroExSettlerAbi,
    functionName: "execute",
    args: [swap.slippage, swap.actions, swap.zid],
  });
  return {
    ...quote,
    transaction: {
      ...quote.transaction,
      data: encodeFunctionData({
        abi: zeroExAllowanceHolderAbi,
        functionName: "exec",
        args: [
          swap.operator,
          swap.token,
          swap.amount,
          swap.target,
          `${swap.settlerSelector}${settlerData.slice(10)}` as Hex,
        ],
      }),
    },
  };
};

// Both fill, or may fill, an RFQ order inside a SELECT candidate, at the path given.
const rfqPaths: ReadonlyMap<string, string> = new Map([
  ["Ethereum cbBTC to USDC small exact input (RFQ)", "[1].candidates[0][1]"],
  ["Ethereum 500 WETH to USDC exact input (11 fills)", "[1].candidates[1][0]"],
]);
// Both route through Kipseli, whose BASIC call carries the quote block's timestamp as its own expiry (word 4).
const shortTimeBoundLabels: ReadonlySet<string> = new Set([
  "Base cbBTC to USDC exact input",
  "Base USDC to cbBTC exact output",
]);
const ammRoutes = recordedZeroExRoutes.filter(
  (recorded) =>
    !rfqPaths.has(recorded.label) && !shortTimeBoundLabels.has(recorded.label),
);

const exactInput = route("Ethereum wstETH to WETH exact input (5 fills)");
const exactOutput = route("Base WETH to wstETH exact output");
const emptySlippage = route("Base WETH to USDC small exact input");

describe("[S-5] fetchZeroExQuote and validateZeroExQuote on the 2026-11-29 recorded 0x quotes", () => {
  test.each(ammRoutes.map((recorded) => recorded.label))(
    "default: accepts %s",
    async (label) => {
      const recorded = route(label);
      const quote = await fetchRecorded(recorded);
      const swap = validate(recorded, quote);
      const decoded = decodeSwap(quote);

      expect([ChainId.EthMainnet, ChainId.BaseMainnet]).toContain(
        recorded.chainId,
      );
      expect(swap.settler).toBe(zeroExRecording[recorded.chainId].settler);
      expect(swap.swapInput).toBe(decoded.amount);
      expect(swap.swapInput).toBe(swapInputCap(recorded, quote));
      expect(swap.settlerMinAmountOut).toBe(decoded.slippage.minAmountOut);
    },
  );

  test.each([...rfqPaths])(
    "error: ZeroExQuoteSignedOrderActionError for %s, whose SELECT action holds an RFQ candidate at %s",
    async (label, path) => {
      const recorded = route(label);
      const quote = await fetchRecorded(recorded);

      expect(ammRoutes).toHaveLength(recordedZeroExRoutes.length - 4);
      expect(() => validate(recorded, quote)).toThrow(
        expect.objectContaining({
          name: "ZeroExQuoteSignedOrderActionError",
          action: "RFQ",
          path,
        }),
      );
    },
  );

  test.each([...shortTimeBoundLabels])(
    "error: ZeroExQuoteShortTimeBoundError for %s, whose Kipseli call expires at the quote block",
    async (label) => {
      const recorded = route(label);
      const quote = await fetchRecorded(recorded);
      const deadline = readZeroExPermitDeadline(quote.transaction.data);

      expect(() => validate(recorded, quote)).toThrow(
        expect.objectContaining({
          name: "ZeroExQuoteShortTimeBoundError",
          path: "[1]",
          word: 4,
          value: deadline - 300n,
          deadline,
        }),
      );
    },
  );

  test("behavior: the Base WETH to USDC small exact input, one single-pool action with an all-zero Settler slippage, is accepted", async () => {
    const quote = await fetchRecorded(emptySlippage);
    const decoded = decodeSwap(quote);

    expect(decoded.actions).toHaveLength(1);
    expect(decoded.slippage).toEqual({
      recipient: zeroAddress,
      buyToken: zeroAddress,
      minAmountOut: 0n,
    });
    expect(validate(emptySlippage, quote).settlerMinAmountOut).toBe(0n);
  });
});

describe("[INV-14] [S-5] validateZeroExQuote on tampered recorded 0x quotes", () => {
  type Tamper = (quote: ZeroExQuote) => ZeroExQuote;
  const cases: readonly (readonly [
    string,
    RecordedZeroExRoute,
    Tamper,
    new (...args: never[]) => Error,
  ])[] = [
    [
      "1. transaction target",
      exactInput,
      (quote) => ({
        ...quote,
        transaction: { ...quote.transaction, to: attacker },
      }),
      ZeroExQuoteTargetMismatchError,
    ],
    [
      "1. native value",
      exactInput,
      (quote) => ({
        ...quote,
        transaction: { ...quote.transaction, value: 1n },
      }),
      ZeroExQuoteNonZeroValueError,
    ],
    [
      "2. AllowanceHolder target alone",
      exactInput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.target = attacker;
        }),
      ZeroExSettlerOperatorTargetMismatchError,
    ],
    [
      "3. AllowanceHolder sell token",
      exactInput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.token = exactInput.marketParams.loanToken;
        }),
      ZeroExQuoteTokenMismatchError,
    ],
    [
      "3. exact-input AllowanceHolder amount below the quote's sellAmount",
      exactInput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.amount -= 1n;
        }),
      ZeroExQuoteSellAmountMismatchError,
    ],
    [
      "3. exact-output AllowanceHolder amount below the quote's maxSellAmount",
      exactOutput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.amount -= 1n;
        }),
      ZeroExQuoteSellAmountMismatchError,
    ],
    [
      "4. Settler slippage recipient",
      exactInput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.slippage = { ...swap.slippage, recipient: attacker };
        }),
      ZeroExQuoteRecipientMismatchError,
    ],
    [
      "4. Settler slippage buy token",
      exactOutput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.slippage = {
            ...swap.slippage,
            buyToken: exactOutput.marketParams.loanToken,
          };
        }),
      ZeroExQuoteTokenMismatchError,
    ],
    [
      "4. exact-input Settler minimum output below the quote's minBuyAmount",
      exactInput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.slippage = {
            ...swap.slippage,
            minAmountOut: swap.slippage.minAmountOut - 1n,
          };
        }),
      ZeroExQuoteMinAmountOutMismatchError,
    ],
    [
      "4. exact-output Settler minimum output below the quote's buyAmount",
      exactOutput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.slippage = {
            ...swap.slippage,
            minAmountOut: swap.slippage.minAmountOut - 1n,
          };
        }),
      ZeroExQuoteMinAmountOutMismatchError,
    ],
    [
      "4. Settler minimum output of zero with the bundle as recipient",
      exactInput,
      (quote) =>
        tamper(quote, (swap) => {
          swap.slippage = { ...swap.slippage, minAmountOut: 0n };
        }),
      ZeroExQuoteMinAmountOutMismatchError,
    ],
    [
      "4. all-zero Settler slippage with only the recipient set to a third party",
      emptySlippage,
      (quote) =>
        tamper(quote, (swap) => {
          swap.slippage = { ...swap.slippage, recipient: attacker };
        }),
      ZeroExQuoteRecipientMismatchError,
    ],
    [
      "5. quote chain",
      exactInput,
      (quote) => ({ ...quote, chainId: ChainId.BaseMainnet }),
      ZeroExQuoteChainMismatchError,
    ],
    [
      "5. quote mode",
      exactOutput,
      (quote) => ({ ...quote, mode: "exactInput" }) as ZeroExQuote,
      ZeroExQuoteTypeMismatchError,
    ],
    [
      "5. quote sell token",
      exactInput,
      (quote) => ({ ...quote, sellToken: attacker }),
      ZeroExQuoteTokenMismatchError,
    ],
    [
      "5. quote buy token",
      exactInput,
      (quote) => ({ ...quote, buyToken: attacker }),
      ZeroExQuoteTokenMismatchError,
    ],
    [
      "5. quote maxSellAmount",
      exactOutput,
      (quote) =>
        quote.mode === "exactOutput"
          ? { ...quote, maxSellAmount: quote.maxSellAmount + 1n }
          : quote,
      ZeroExQuoteSellAmountMismatchError,
    ],
    [
      "5. quote taker",
      exactInput,
      (quote) => ({ ...quote, taker: attacker }),
      ZeroExQuoteTakerMismatchError,
    ],
    [
      "5. quote txOrigin",
      exactInput,
      (quote) => ({ ...quote, txOrigin: attacker }),
      ZeroExQuoteTxOriginMismatchError,
    ],
  ];

  test.each(
    cases.map(([name, recorded, change, ErrorClass]) => ({
      name,
      recorded,
      change,
      ErrorClass,
    })),
  )(
    "error: tampering control $name of a real quote throws",
    async ({ recorded, change, ErrorClass }) => {
      const quote = await fetchRecorded(recorded);

      expect(() => validate(recorded, quote)).not.toThrow();
      expect(() => validate(recorded, change(quote))).toThrow(ErrorClass);
    },
  );

  test("error: ZeroExQuoteUndecodableCalldataError for a real quote whose AllowanceHolder selector does not decode, with its envelope still checked first", async () => {
    const quote = await fetchRecorded(exactInput);
    const data = `0xdeadbeef${quote.transaction.data.slice(10)}` as const;
    const withTransaction = (
      transaction: Partial<typeof quote.transaction>,
    ) => ({
      ...quote,
      transaction: { ...quote.transaction, data, ...transaction },
    });

    expect(() => validate(exactInput, withTransaction({}))).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteUndecodableCalldataError,
        layer: "allowanceHolder",
      }),
    );
    expect(() => validate(exactInput, withTransaction({ value: 1n }))).toThrow(
      ZeroExQuoteNonZeroValueError,
    );
  });

  test("error: ZeroExQuoteUndecodableCalldataError for a real quote whose Settler execute selector does not decode, with its exec still checked first", async () => {
    const quote = await fetchRecorded(exactInput);
    const changed = tamper(quote, (decoded) => {
      decoded.settlerSelector = "0xdeadbeef";
    });
    expect(() => validate(exactInput, changed)).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteUndecodableCalldataError,
        layer: "settler",
      }),
    );
    expect(() =>
      validate(
        exactInput,
        tamper(quote, (decoded) => {
          decoded.settlerSelector = "0xdeadbeef";
          decoded.target = attacker;
        }),
      ),
    ).toThrow(ZeroExSettlerOperatorTargetMismatchError);
  });

  test.each([exactInput, exactOutput])(
    "error: ZeroExQuoteAmountExceedsCapError when $label sells one wei above the signed cap",
    async (recorded) => {
      const quote = await fetchRecorded(recorded);
      const { amount } = decodeSwap(quote);

      expect(() =>
        validate(recorded, { ...quote, maxSwapInput: amount }),
      ).not.toThrow();
      expect(() =>
        validate(recorded, { ...quote, maxSwapInput: amount - 1n }),
      ).toThrow(ZeroExQuoteAmountExceedsCapError);
    },
  );
});

describe("[S-5] recorded 0x quotes are AMM-only", () => {
  const rfqSelectors = new Set(["0xd92aadfb", "0x604ba49a", "0x9714f25e"]);
  const hasRfq = (actions: readonly Hex[]): boolean =>
    actions.some((action) => {
      if (rfqSelectors.has(action.slice(0, 10))) {
        return true;
      }
      if (action.slice(0, 10) !== "0x42032aef") {
        return false;
      }
      const [, , , candidates] = decodeFunctionData({
        abi: zeroExSettlerSelectAbi,
        data: action,
      }).args;
      return candidates.some(hasRfq);
    });
  const directory = new URL(
    "../../test/fixtures/zeroExRecordedQuotes/",
    import.meta.url,
  );

  test("behavior: only the two RFQ recordings hold an RFQ action, so every fork replay is AMM-only", () => {
    const withRfq = readdirSync(directory)
      .filter((name) => {
        const response = JSON.parse(
          readFileSync(new URL(name, directory), "utf8"),
        );
        const [, , , , settlerData] = decodeFunctionData({
          abi: zeroExAllowanceHolderAbi,
          data: response.transaction.data,
        }).args;
        const [, actions] = decodeFunctionData({
          abi: zeroExSettlerAbi,
          data: settlerData,
        }).args;
        return hasRfq(actions);
      })
      .sort();

    expect(withRfq).toEqual([
      "m-cbbtc-usdc-in-small.json",
      "m-weth-usdc-in-large.json",
    ]);
  });
});
