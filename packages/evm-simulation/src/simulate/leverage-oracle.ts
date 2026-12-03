import { getChainAddress, isZeroExLeverageChain } from "@morpho-org/blue-sdk";
import {
  computeLeverageOracleDeviation,
  LEVERAGE_MAX_ORACLE_DEVIATION,
} from "@morpho-org/morpho-sdk";
import { zeroExLeverageBundlesV1Abi } from "@morpho-org/morpho-sdk/abis";
import {
  type Address,
  decodeFunctionData,
  getAbiItem,
  type Hex,
  isAddressEqual,
  slice,
  toFunctionSelector,
} from "viem";
import {
  LeverageOracleDeviationError,
  LeverageOraclePriceUnavailableError,
  SimulationValidationError,
} from "../errors.js";
import type { ParsedTransaction } from "./request/parse-request.js";

/**
 * The swap bounds a ZeroExLeverageBundlesV1 Lever signs, and its market oracle.
 *
 * @internal
 */
export interface LeverOracleBounds {
  /** Zero-based index in the caller's transactions. */
  readonly transactionIndex: number;
  /** Oracle of the Lever's market. */
  readonly oracle: Address;
  /** Swap input cap: `loanAssets + maxBorrowAssets - penaltyAssets`. */
  readonly maxSwapIn: bigint;
  /** Collateral the swap must buy at least. */
  readonly minCollateralToBuy: bigint;
}

const LEVER_ABI = [
  getAbiItem({
    abi: zeroExLeverageBundlesV1Abi,
    name: "zeroExLeverageBundlesV1Lever",
  }),
] as const;

const LEVER_SELECTOR = toFunctionSelector(LEVER_ABI[0]);

/**
 * Finds the transactions whose top-level `to` is the chain's registered ZeroExLeverageBundlesV1 and whose selector,
 * in any hex case, is `lever`, and decodes the swap bounds each one signs: the input cap
 * `loanAssets + maxBorrowAssets - penaltyAssets` and the collateral to buy. Calls nested in another contract, and
 * calls on a chain where `isZeroExLeverageChain` is false, are not found.
 *
 * @internal
 * @param params - Chain and caller transactions.
 * @param params.chainId - Chain of the request.
 * @param params.transactions - Parsed caller transactions, in execution order.
 * @returns Each Lever's bounds and market oracle, in transaction order.
 * @throws {SimulationValidationError} when a Lever's arguments do not decode, or sign no collateral to buy or a
 *   penalty above the loan and borrow it funds, so its price cannot be checked.
 */
export function findLeverOracleBounds(params: {
  readonly chainId: number;
  readonly transactions: readonly ParsedTransaction[];
}): LeverOracleBounds[] {
  const { chainId, transactions } = params;
  if (!isZeroExLeverageChain(chainId)) {
    return [];
  }
  const bundle = getChainAddress(chainId, "bundles.zeroExLeverageBundlesV1");
  return transactions.flatMap((transaction, transactionIndex) => {
    // The chain reads hex in any case; viem matches selectors in lowercase only.
    const data = transaction.data.toLowerCase() as Hex;
    if (
      !isAddressEqual(transaction.to, bundle) ||
      slice(data, 0, 4, { strict: false }) !== LEVER_SELECTOR
    ) {
      return [];
    }
    let args: ReturnType<typeof decodeFunctionData<typeof LEVER_ABI>>["args"];
    try {
      ({ args } = decodeFunctionData({ abi: LEVER_ABI, data }));
    } catch (cause) {
      throw new SimulationValidationError(
        `Transaction "${transactionIndex}" calls the 0x leverage bundle's Lever with arguments that do not decode, so its price cannot be checked against the market oracle. Rebuild the Lever.`,
        undefined,
        { cause },
      );
    }
    const [marketParams, , loanAssets, minCollateralToBuy, maxBorrowAssets] =
      args;
    const maxSwapIn = loanAssets + maxBorrowAssets - args[8];
    if (minCollateralToBuy === 0n || maxSwapIn < 0n) {
      throw new SimulationValidationError(
        `Transaction "${transactionIndex}" signs a Lever with collateral to buy "${minCollateralToBuy}" and swap input cap "${maxSwapIn}", so its price cannot be checked against the market oracle. Rebuild the Lever.`,
      );
    }
    return [
      {
        transactionIndex,
        oracle: marketParams.oracle,
        maxSwapIn,
        minCollateralToBuy,
      },
    ];
  });
}

/**
 * Fails each Lever whose worst signed swap price is more than `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above its market
 * oracle price, with the SDK builder's own math (morpho-sdk's `computeLeverageOracleDeviation`): exactly 15% passes, and a price
 * below the oracle, which favours the user, never fails. A Lever whose oracle gives no price, or a zero price, fails
 * as unavailable.
 *
 * @internal
 * @param params - Levers and their oracle prices.
 * @param params.levers - Levers from {@link findLeverOracleBounds}.
 * @param params.prices - Oracle price at the simulation block by lowercase oracle address, `null` when `price()`
 *   reverts or returns no usable data.
 * @returns One failure per Lever that fails, in transaction order.
 */
export function leverOracleFailures(params: {
  readonly levers: readonly LeverOracleBounds[];
  readonly prices: ReadonlyMap<string, bigint | null>;
}): (LeverageOracleDeviationError | LeverageOraclePriceUnavailableError)[] {
  return params.levers.flatMap(
    ({
      transactionIndex,
      oracle,
      maxSwapIn,
      minCollateralToBuy,
    }): (
      | LeverageOracleDeviationError
      | LeverageOraclePriceUnavailableError
    )[] => {
      const oraclePrice = params.prices.get(oracle.toLowerCase()) ?? null;
      if (oraclePrice === null || oraclePrice === 0n) {
        return [
          new LeverageOraclePriceUnavailableError(transactionIndex, oracle),
        ];
      }
      const result = computeLeverageOracleDeviation({
        operation: "lever",
        limits: { minCollateralToBuy, maxSwapIn },
        oraclePrice,
      });
      if (result.deviation <= LEVERAGE_MAX_ORACLE_DEVIATION) {
        return [];
      }
      return [
        new LeverageOracleDeviationError(transactionIndex, {
          worstPrice: result.worstPrice,
          oraclePrice: result.oraclePrice,
          deviation: result.deviation,
          max: LEVERAGE_MAX_ORACLE_DEVIATION,
        }),
      ];
    },
  );
}
