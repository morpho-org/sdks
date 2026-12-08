import { MarketUtils } from "@morpho-org/blue-sdk";
import { blueBundlesV1Abi } from "@morpho-org/morpho-sdk/abis";
import { encodeFunctionData, type Hex, zeroAddress } from "viem";
import { observeBlueReallocation } from "./blue-reallocation.js";

const account = "0x1111111111111111111111111111111111111111" as const;
const bundle = "0x2222222222222222222222222222222222222222" as const;
const market = {
  loanToken: account,
  collateralToken: bundle,
  oracle: zeroAddress,
  irm: zeroAddress,
  lltv: 0n,
};
const marketId = MarketUtils.getMarketId(market);

function combinedCall(borrowAssets: bigint) {
  return encodeFunctionData({
    abi: blueBundlesV1Abi,
    functionName: "blueBundlesV1SupplyCollateralAndBorrow",
    args: [
      market,
      1n,
      borrowAssets,
      0n,
      { kind: 0, data: "0x" },
      {
        nonce: 0n,
        deadline: 0n,
        signature: {
          v: 0,
          r: `0x${"00".repeat(32)}`,
          s: `0x${"00".repeat(32)}`,
        },
      },
      [],
      0n,
      zeroAddress,
      0n,
    ],
  });
}

test("decodes Blue reallocation evidence with uppercase calldata hex", () => {
  const data: Hex = `0x${combinedCall(1n).slice(2).toUpperCase()}`;
  expect(
    observeBlueReallocation(
      { operation: "blueSupplyCollateralBorrow", marketId },
      { account, bundle, transactions: [{ from: account, to: bundle, data }] },
    ),
  ).toEqual({ assets: 0n, maxRate: 0n });
});

test("matches a collateral-only combined Blue call but not a borrow", () => {
  const options = {
    account,
    bundle,
    allowCollateralOnly: true,
    transactions: [{ from: account, to: bundle, data: combinedCall(0n) }],
  };
  expect(
    observeBlueReallocation(
      { operation: "blueSupplyCollateralBorrow", marketId },
      options,
    ),
  ).toEqual({ assets: 0n, maxRate: 0n });
  expect(
    observeBlueReallocation({ operation: "blueBorrow", marketId }, options),
  ).toBeUndefined();
});
