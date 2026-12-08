import { MarketUtils } from "@morpho-org/blue-sdk";
import { blueBundlesV1Abi } from "@morpho-org/morpho-sdk/abis";
import {
  type Address,
  decodeFunctionData,
  type Hex,
  isAddressEqual,
} from "viem";
import { InvalidSimulationResponseError } from "../../errors.js";
import type { SimulationOperationSubject } from "../../limits.js";

/** Cost evidence for successful direct calls to the registered Blue bundle. @internal */
export function observeBlueReallocation(
  subject: SimulationOperationSubject,
  {
    bundle,
    account,
    allowCollateralOnly,
    transactions,
  }: {
    readonly bundle: Address | undefined;
    readonly account: Address;
    readonly allowCollateralOnly?: boolean;
    readonly transactions: readonly {
      readonly from: Address;
      readonly to?: Address;
      readonly data?: Hex;
    }[];
  },
): { readonly assets: bigint; readonly maxRate: bigint } | undefined {
  if (
    bundle === undefined ||
    (subject.operation !== "blueBorrow" &&
      subject.operation !== "blueSupplyCollateralBorrow" &&
      subject.operation !== "blueWithdraw" &&
      subject.operation !== "blueRefinance")
  ) {
    return undefined;
  }
  let matched = false;
  let assets = 0n;
  let maxRate = 0n;
  const wad = 10n ** 18n;
  for (const { from, to, data } of transactions) {
    if (
      to === undefined ||
      data === undefined ||
      !isAddressEqual(to, bundle) ||
      !isAddressEqual(from, account)
    ) {
      continue;
    }
    const call = (() => {
      try {
        return decodeFunctionData({
          abi: blueBundlesV1Abi,
          data: data.toLowerCase() as Hex,
        });
      } catch (cause) {
        throw new InvalidSimulationResponseError(
          "Could not decode the simulated Blue bundle for allocator cost evidence.",
          { cause },
        );
      }
    })();
    const sameMarket = (
      params: Parameters<typeof MarketUtils.getMarketId>[0],
      marketId: string,
    ) =>
      MarketUtils.getMarketId(params).toLowerCase() === marketId.toLowerCase();
    const entries = (() => {
      if (subject.operation === "blueRefinance") {
        if (
          call.functionName === "blueBundlesV1MigrateBorrowPosition" &&
          sameMarket(call.args[0], subject.sourceMarketId) &&
          sameMarket(call.args[1], subject.targetMarketId)
        ) {
          return call.args[4];
        }
      } else if (subject.operation === "blueWithdraw") {
        if (
          call.functionName === "blueBundlesV1Withdraw" &&
          sameMarket(call.args[0], subject.marketId)
        ) {
          return call.args[4];
        }
      } else if (
        call.functionName === "blueBundlesV1SupplyCollateralAndBorrow" &&
        ((subject.operation === "blueSupplyCollateralBorrow" &&
          allowCollateralOnly) ||
          call.args[2] > 0n) &&
        sameMarket(call.args[0], subject.marketId)
      ) {
        return call.args[6];
      }
      return undefined;
    })();
    if (entries === undefined) {
      continue;
    }
    matched = true;
    for (const entry of entries) {
      assets += (entry.assets * entry.penalty + wad - 1n) / wad;
      if (entry.penalty > maxRate) {
        maxRate = entry.penalty;
      }
    }
  }
  return matched ? { assets, maxRate } : undefined;
}
