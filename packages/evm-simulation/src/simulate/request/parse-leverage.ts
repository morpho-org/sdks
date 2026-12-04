import type { MarketId } from "@morpho-org/blue-sdk";
import { type Address, isAddressEqual } from "viem";
import {
  LEVERAGE_OPERATION_TYPES,
  type LeverageOperationLimit,
  type LeverageOperationType,
  type ZeroExLeverageQuote,
} from "../../limits.js";

/** Scalar field checks the leverage parser shares with the request parser. @internal */
export interface LeverageFieldChecks {
  readonly errors: string[];
  address(value: unknown, path: string): Address | undefined;
  marketId(value: unknown, path: string): MarketId | undefined;
  uint256(value: unknown, path: string): bigint | undefined;
  keys(
    value: unknown,
    args: { readonly allow: readonly string[]; readonly path: string },
  ): void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether `type` names a ZeroExLeverageBundlesV1 operation.
 *
 * @internal
 * @param type - An operation limit's `type` field.
 * @returns `true` for `blueLever`, `blueDelever` and `blueLeverageClose`.
 */
export const isLeverageOperationType = (
  type: unknown,
): type is LeverageOperationType =>
  LEVERAGE_OPERATION_TYPES.some((candidate) => candidate === type);

const QUOTE_MODE: Record<LeverageOperationType, ZeroExLeverageQuote["mode"]> = {
  blueLever: "exactOutput",
  blueDelever: "exactInput",
  blueLeverageClose: "exactOutput",
};

function parseQuote(
  check: LeverageFieldChecks,
  {
    quote,
    path,
    type,
  }: {
    readonly quote: unknown;
    readonly path: string;
    readonly type: LeverageOperationType;
  },
): ZeroExLeverageQuote | undefined {
  if (!isRecord(quote)) {
    check.errors.push(`${path}: must be an object`);
    return undefined;
  }
  // A Delever is sized either by the collateral it sells (exact input) or by the debt it repays (exact output).
  const mode =
    type === "blueDelever" && quote.mode === "exactOutput"
      ? "exactOutput"
      : QUOTE_MODE[type];
  const amounts =
    mode === "exactOutput"
      ? (["buyAmount", "maxSellAmount"] as const)
      : (["sellAmount", "minBuyAmount"] as const);
  check.keys(quote, {
    allow: ["settler", "sellToken", "buyToken", "mode", ...amounts],
    path,
  });
  if (quote.mode !== mode) {
    const expected =
      type === "blueDelever" ? '"exactInput" or "exactOutput"' : `"${mode}"`;
    check.errors.push(`${path}.mode: must be ${expected} for "${type}"`);
  }
  const settler = check.address(quote.settler, `${path}.settler`);
  const sellToken = check.address(quote.sellToken, `${path}.sellToken`);
  const buyToken = check.address(quote.buyToken, `${path}.buyToken`);
  const [first, second] = amounts.map((key) => {
    const value = check.uint256(quote[key], `${path}.${key}`);
    if (value === 0n) {
      check.errors.push(`${path}.${key}: must be positive`);
    }
    return value;
  });
  if (
    sellToken !== undefined &&
    buyToken !== undefined &&
    isAddressEqual(sellToken, buyToken)
  ) {
    check.errors.push(`${path}.buyToken: must differ from sellToken`);
  }
  if (
    quote.mode !== mode ||
    settler === undefined ||
    sellToken === undefined ||
    buyToken === undefined ||
    first === undefined ||
    second === undefined ||
    first === 0n ||
    second === 0n
  ) {
    return undefined;
  }
  return mode === "exactOutput"
    ? {
        settler,
        sellToken,
        buyToken,
        mode,
        buyAmount: first,
        maxSellAmount: second,
      }
    : {
        settler,
        sellToken,
        buyToken,
        mode,
        sellAmount: first,
        minBuyAmount: second,
      };
}

function parseLeverInputs(
  check: LeverageFieldChecks,
  { inputs, path }: { readonly inputs: unknown; readonly path: string },
) {
  if (!isRecord(inputs)) {
    check.errors.push(`${path}: must be an object`);
    return undefined;
  }
  check.keys(inputs, {
    allow: ["collateralAssets", "loanAssets", "nativeAssets"],
    path,
  });
  const collateralAssets = check.uint256(
    inputs.collateralAssets,
    `${path}.collateralAssets`,
  );
  const loanAssets = check.uint256(inputs.loanAssets, `${path}.loanAssets`);
  const nativeAssets =
    inputs.nativeAssets === undefined
      ? 0n
      : check.uint256(inputs.nativeAssets, `${path}.nativeAssets`);
  if (
    collateralAssets === undefined ||
    loanAssets === undefined ||
    nativeAssets === undefined
  ) {
    return undefined;
  }
  return {
    collateralAssets,
    loanAssets,
    ...(nativeAssets > 0n && { nativeAssets }),
  };
}

/**
 * Validates one ZeroExLeverageBundlesV1 operation limit: its market, its typed inputs (Lever only), its 0x quote in
 * the mode the operation signs (exact output for Lever and Close, either mode for Delever) and,
 * for a Lever, its reallocation penalty. `account` and `receiver` are rejected, since the bundle acts for the
 * transaction sender.
 *
 * @internal
 * @param check - Field checks collecting errors.
 * @param args - The raw operation, already known to carry a leverage `type`, and its path.
 * @param args.operation - Raw operation limit.
 * @param args.path - Path used in error messages.
 * @returns The normalized limit, or `undefined` when a field error was recorded.
 */
export function parseLeverageLimit(
  check: LeverageFieldChecks,
  {
    operation,
    path,
  }: { readonly operation: Record<string, unknown>; readonly path: string },
): LeverageOperationLimit | undefined {
  const type = operation.type as LeverageOperationType;
  const errorsBefore = check.errors.length;
  check.keys(operation, {
    allow: [
      "type",
      "marketId",
      "zeroExQuote",
      ...(type === "blueLever" ? ["inputs", "reallocationPenalty"] : []),
    ],
    path,
  });
  const marketId = check.marketId(operation.marketId, `${path}.marketId`);
  const zeroExQuote = parseQuote(check, {
    quote: operation.zeroExQuote,
    path: `${path}.zeroExQuote`,
    type,
  });
  const inputs =
    type === "blueLever"
      ? parseLeverInputs(check, {
          inputs: operation.inputs,
          path: `${path}.inputs`,
        })
      : undefined;
  const reallocationPenalty =
    type === "blueLever" && operation.reallocationPenalty !== undefined
      ? check.uint256(
          operation.reallocationPenalty,
          `${path}.reallocationPenalty`,
        )
      : undefined;
  if (check.errors.length !== errorsBefore || marketId === undefined) {
    return undefined;
  }
  if (type === "blueLever") {
    return {
      type,
      marketId,
      inputs: inputs as NonNullable<typeof inputs>,
      zeroExQuote: zeroExQuote as ExactOutputQuote,
      ...(reallocationPenalty !== undefined &&
        reallocationPenalty > 0n && { reallocationPenalty }),
    };
  }
  if (type === "blueDelever") {
    return {
      type,
      marketId,
      zeroExQuote: zeroExQuote as ZeroExLeverageQuote,
    };
  }
  return { type, marketId, zeroExQuote: zeroExQuote as ExactOutputQuote };
}

type ExactOutputQuote = Extract<ZeroExLeverageQuote, { mode: "exactOutput" }>;
