import { readFileSync } from "node:fs";
import { type Address, getAddress, type Hex } from "viem";
import { describe, expect, test, vi } from "vitest";
import { readZeroExPermitDeadline } from "../../test/fixtures/zeroExQuote.js";
import {
  ZeroExQuoteShortTimeBoundError,
  ZeroExQuoteSignedOrderActionError,
} from "../types/index.js";
import type { ZeroExQuote } from "../types/zeroEx.js";
import { validateZeroExQuote } from "./zeroExQuote.js";

// Each recorded quote names its own taker; the test stands it in as the chain's leverage bundle.
const takers = vi.hoisted(() => new Map<number, string>());

vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@morpho-org/morpho-ts")>();
  return {
    ...original,
    isZeroExLeverageChain: (chainId: number) =>
      takers.has(chainId) || original.isZeroExLeverageChain(chainId),
    getChainAddresses: (chainId: number) => {
      const addresses = original.getChainAddresses(chainId);
      const taker = takers.get(chainId);
      return taker === undefined
        ? addresses
        : {
            ...addresses,
            bundles: { ...addresses.bundles, zeroExLeverageBundlesV1: taker },
          };
    },
  };
});

interface RecordedTimeBoundQuote {
  readonly chainId: number;
  readonly taker: Address;
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly mode: "exact-in" | "exact-out";
  readonly buyAmount?: string;
  readonly maxSellAmount?: string;
  readonly sellAmount?: string;
  readonly minBuyAmount?: string;
  readonly blockNumber: string;
  readonly deadline: string | null;
  readonly transaction: { readonly to: Address; readonly data: Hex };
}

const read = (name: string): RecordedTimeBoundQuote =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../test/fixtures/zeroExTimeBoundQuotes/${name}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );

// Validates a recorded quote as the swap of a Lever (exact output) or a Delever (exact input) whose bundle is the
// quote's taker, against the deadline it was requested with, or its own permit deadline when it was requested without.
const validate = (name: string) => {
  const recorded = read(name);
  const taker = getAddress(recorded.taker);
  takers.set(recorded.chainId, taker);
  const deadline =
    recorded.deadline === null
      ? readZeroExPermitDeadline(recorded.transaction.data)
      : BigInt(recorded.deadline);
  const base = {
    chainId: recorded.chainId,
    taker,
    txOrigin: taker,
    slippage: 5_000_000_000_000_000n,
    sellToken: getAddress(recorded.sellToken),
    buyToken: getAddress(recorded.buyToken),
    blockNumber: BigInt(recorded.blockNumber),
    zid: "0x",
    transaction: { ...recorded.transaction, value: 0n },
  };
  const quote: ZeroExQuote =
    recorded.mode === "exact-out"
      ? {
          ...base,
          mode: "exactOutput",
          buyAmount: BigInt(recorded.buyAmount ?? 0),
          maxSellAmount: BigInt(recorded.maxSellAmount ?? 0),
          estimatedNetSellAmount: BigInt(recorded.maxSellAmount ?? 0),
        }
      : {
          ...base,
          mode: "exactInput",
          sellAmount: BigInt(recorded.sellAmount ?? 0),
          buyAmount: BigInt(recorded.minBuyAmount ?? 0),
          minBuyAmount: BigInt(recorded.minBuyAmount ?? 0),
        };
  const exactOutput = quote.mode === "exactOutput";
  return {
    deadline,
    validate: () =>
      validateZeroExQuote({
        quote,
        kind: exactOutput ? "lever" : "delever",
        chainId: recorded.chainId,
        marketParams: exactOutput
          ? { loanToken: base.sellToken, collateralToken: base.buyToken }
          : { loanToken: base.buyToken, collateralToken: base.sellToken },
        userAddress: taker,
        maxSwapInput: exactOutput
          ? (quote as { maxSellAmount: bigint }).maxSellAmount
          : (quote as { sellAmount: bigint }).sellAmount,
        deadline,
      }),
  };
};

describe.sequential("[INV-14] validateZeroExQuote on recorded quotes with time bounds", () => {
  // Live quotes requested with the broad source exclusions and a one-hour deadline, each replayed on a fork at
  // quote + 301 s and at the deadline minus one second (both succeeded) and at the deadline plus one (SignatureExpired).
  test.each([
    "p2broad-1",
    "p2broad-6",
    "p2broad-8",
    "p2broad-17",
    "p2min-17",
    "p2broad-22",
    "p2broad-25",
    "p2broad-30",
  ])("default: accepts the fork-proven AMM-only quote %s", (name) => {
    expect(validate(name).validate().swapData).toBe(
      read(name).transaction.data,
    );
  });

  test("error: ZeroExQuoteSignedOrderActionError for a Base quote filling a Bebop order at [1]", () => {
    expect(() => validate("s29-lever-mover-v2").validate()).toThrow(
      expect.objectContaining({
        constructor: ZeroExQuoteSignedOrderActionError,
        action: "BEBOP",
        path: "[1]",
      }),
    );
  });

  test.each([
    { name: "s29-delever-mover-v2", path: "[5]", venue: "Base Native_V2" },
    { name: "p1-1", path: "[2]", venue: "Ethereum Native_V2" },
  ])(
    "error: ZeroExQuoteShortTimeBoundError for a $venue quote whose signed quote expires at $path",
    ({ name, path }) => {
      const { deadline, validate: run } = validate(name);

      expect(run).toThrow(
        expect.objectContaining({
          constructor: ZeroExQuoteShortTimeBoundError,
          path,
          word: 11,
          deadline,
        }),
      );
    },
  );
});
