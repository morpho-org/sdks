import {
  getChainAddresses,
  registerCustomAddresses,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
} from "@morpho-org/morpho-ts";
import { encodeFunctionData, getAddress } from "viem";
import { describe, expect, test } from "vitest";
import {
  encodeZeroExSwapData,
  unregisteredZeroExChainIds,
  zeroExFixture,
} from "../../test/fixtures/zeroExQuote.js";
import { zeroExAllowanceHolderAbi } from "../abis.js";
import { ZeroExQuoteUndecodableCalldataError } from "../types/index.js";
import type { ZeroExExactOutputQuote } from "../types/zeroEx.js";
import { validateZeroExQuote } from "./zeroExQuote.js";

const { user, settler, loanToken, collateralToken } = zeroExFixture;
// A chain with AllowanceHolder and no bundle registered, so the registration below never collides with a shipped one.
const [chainId] = unregisteredZeroExChainIds as [number];
const bundle = getAddress("0x000000000000000000000000000000000000c057");

// Registered only, never shipped: a custom bundle gets the same decoding as the shipped one, so every layer must decode.
registerCustomAddresses({
  addresses: {
    [chainId]: {
      bundles: {
        ...getChainAddresses(chainId).bundles,
        zeroExLeverageBundlesV1: bundle,
      },
    },
  },
});

const swapData = encodeZeroExSwapData({
  operator: settler,
  token: loanToken,
  amount: 1_010_000_000n,
  target: settler,
  recipient: bundle,
  buyToken: collateralToken,
  minAmountOut: 1_000_000n,
});

const quote: ZeroExExactOutputQuote = {
  chainId,
  taker: bundle,
  txOrigin: user,
  slippage: 10_000_000_000_000_000n,
  sellToken: loanToken,
  buyToken: collateralToken,
  blockNumber: 38_123_456n,
  zid: "0x1",
  transaction: {
    to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
    data: swapData,
    value: 0n,
  },
  mode: "exactOutput",
  buyAmount: 1_000_000n,
  maxSellAmount: 1_010_000_000n,
  estimatedNetSellAmount: 1_000_000_000n,
};

const withData = (data: `0x${string}`) => ({
  quote: { ...quote, transaction: { ...quote.transaction, data } },
  kind: "lever" as const,
  chainId,
  marketParams: { loanToken, collateralToken },
  userAddress: user,
  maxSwapInput: 1_010_000_000n,
  deadline: zeroExFixture.deadline,
});

describe("validateZeroExQuote with a custom leverage bundle", () => {
  test("default: a quote whose layers all decode passes", () => {
    expect(validateZeroExQuote(withData(swapData))).toMatchObject({
      settler,
      swapInput: 1_010_000_000n,
      settlerMinAmountOut: 1_000_000n,
    });
  });

  test("[INV-14] [S-5] error: ZeroExQuoteUndecodableCalldataError when exec does not wrap Settler execute", () => {
    const data = encodeFunctionData({
      abi: zeroExAllowanceHolderAbi,
      functionName: "exec",
      args: [settler, loanToken, 1_010_000_000n, settler, "0xdeadbeef"],
    });

    expect(() => validateZeroExQuote(withData(data))).toThrow(
      expect.objectContaining({
        name: "ZeroExQuoteUndecodableCalldataError",
        layer: "settler",
        bundle,
      }),
    );
    expect(() => validateZeroExQuote(withData(data))).toThrow(
      ZeroExQuoteUndecodableCalldataError,
    );
  });

  test("[INV-14] [S-5] error: ZeroExQuoteUndecodableCalldataError when the calldata is not an AllowanceHolder exec call", () => {
    expect(() => validateZeroExQuote(withData("0xdeadbeef"))).toThrow(
      expect.objectContaining({ layer: "allowanceHolder", bundle }),
    );
    expect(() => validateZeroExQuote(withData("0xdeadbeef"))).toThrow(
      ZeroExQuoteUndecodableCalldataError,
    );
  });
});
