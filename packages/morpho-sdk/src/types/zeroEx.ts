import type { Address, Hex } from "viem";

/**
 * Swap a ZeroExLeverageBundlesV1 action needs from 0x, which fixes the direction of the tokens and the quote mode.
 *
 * - `lever`: buy exactly the collateral to buy with loan tokens (exact output).
 * - `delever`: sell exactly the collateral to sell for loan tokens (exact input).
 * - `deleverExactOutput`: buy exactly `amount` of loan token with collateral (exact output), the least the Delever
 *   repays: the swap of `closeKeepCollateral`, sized to a partial repay.
 * - `closeKeepCollateral`: buy exactly the debt plus its interest buffer with collateral (exact output).
 *
 * @see https://github.com/morpho-org/bundles/blob/3bf53141455051f8fc7a85cd00cc15bd89459238/src/leverage/ZeroExLeverageBundlesV1.sol#L60
 * @example
 * ```ts
 * import type { ZeroExLeverageSwapKind } from "@morpho-org/morpho-sdk";
 *
 * const kind: ZeroExLeverageSwapKind = "lever";
 * ```
 */
export type ZeroExLeverageSwapKind =
  | "lever"
  | "delever"
  | "deleverExactOutput"
  | "closeKeepCollateral";

/**
 * 0x quote mode: `exactInput` sells exactly the requested amount (0x `sellAmount`), `exactOutput` buys exactly
 * the requested amount (0x `buyAmount`).
 *
 * @example
 * ```ts
 * import type { ZeroExQuoteMode } from "@morpho-org/morpho-sdk";
 *
 * const mode: ZeroExQuoteMode = "exactOutput";
 * ```
 */
export type ZeroExQuoteMode = "exactInput" | "exactOutput";

/**
 * Transaction a 0x allowance-holder quote asks the taker to send: an AllowanceHolder `exec` call.
 *
 * @example
 * ```ts
 * import type { ZeroExQuoteTransaction } from "@morpho-org/morpho-sdk";
 *
 * const transaction: ZeroExQuoteTransaction = {
 *   to: "0x0000000000001fF3684f28c67538d4D072C22734",
 *   data: "0x",
 *   value: 0n,
 * };
 * ```
 */
export interface ZeroExQuoteTransaction {
  /** Contract the quote calls; must be AllowanceHolder. */
  readonly to: Address;
  /** AllowanceHolder `exec` calldata: the bundle's `swapData`. */
  readonly data: Hex;
  /** Native value the quote sends; must be zero, because the bundle's entry points are not payable. */
  readonly value: bigint;
}

interface ZeroExQuoteBase {
  /** Chain the quote was requested for, copied from the request rather than read from the calldata. */
  readonly chainId: number;
  /** Taker the quote was requested for, the leverage bundle, copied from the request rather than read from the calldata. */
  readonly taker: Address;
  /** txOrigin the quote was requested for, the action's `txOrigin` or the user by default, copied from the request rather than read from the calldata. */
  readonly txOrigin: Address;
  /** Slippage tolerance passed to 0x, WAD-scaled. */
  readonly slippage: bigint;
  /** Token the swap sells. */
  readonly sellToken: Address;
  /** Token the swap buys. */
  readonly buyToken: Address;
  /** Block at which 0x sampled liquidity. */
  readonly blockNumber: bigint;
  /** 0x request identifier. */
  readonly zid: string;
  /** Transaction the quote asks the taker to send. */
  readonly transaction: ZeroExQuoteTransaction;
}

/**
 * 0x exact-input allowance-holder quote for exactly `sellAmount`. `validateZeroExQuote` checks the calldata against
 * two of its amounts: the AllowanceHolder `exec` amount must equal `sellAmount`, and the Settler's decoded minimum
 * must be at least `minBuyAmount` unless the slippage struct is all zero. `buyAmount` is 0x's estimate and is not
 * checked. The checked limits, each when its call decodes, are `swapInput` and `settlerMinAmountOut` on
 * {@link ValidatedZeroExSwap}.
 *
 * @example
 * ```ts
 * import type { ZeroExExactInputQuote } from "@morpho-org/morpho-sdk";
 *
 * declare const quote: ZeroExExactInputQuote;
 * console.log(quote.minBuyAmount);
 * ```
 */
export interface ZeroExExactInputQuote extends ZeroExQuoteBase {
  readonly mode: "exactInput";
  /** Exact amount of `sellToken` sold. */
  readonly sellAmount: bigint;
  /** Expected amount of `buyToken` bought, as reported by 0x; an estimate, not checked against the calldata. */
  readonly buyAmount: bigint;
  /**
   * Smallest amount of `buyToken` after slippage, as reported by 0x. `validateZeroExQuote` requires the Settler's
   * decoded minimum to be at least this amount, unless the slippage struct is all zero.
   */
  readonly minBuyAmount: bigint;
}

/**
 * 0x exact-output allowance-holder quote for exactly `buyAmount`. `validateZeroExQuote` checks the calldata against
 * two of its amounts: the AllowanceHolder `exec` amount must equal `maxSellAmount`, and the Settler's decoded minimum
 * must be at least `buyAmount` unless the slippage struct is all zero. `estimatedNetSellAmount` is 0x's estimate
 * and is not checked. The checked limits, each when its call decodes, are `swapInput` and `settlerMinAmountOut` on
 * {@link ValidatedZeroExSwap}.
 *
 * @see https://docs.0x.org/evm/0x-swap-api/additional-topics/exact-buy
 * @example
 * ```ts
 * import type { ZeroExExactOutputQuote } from "@morpho-org/morpho-sdk";
 *
 * declare const quote: ZeroExExactOutputQuote;
 * console.log(quote.maxSellAmount);
 * ```
 */
export interface ZeroExExactOutputQuote extends ZeroExQuoteBase {
  readonly mode: "exactOutput";
  /**
   * Exact amount of `buyToken` bought. `validateZeroExQuote` requires the Settler's decoded minimum to be at least this
   * amount, unless the slippage struct is all zero.
   */
  readonly buyAmount: bigint;
  /**
   * Largest amount of `sellToken` the swap may spend, as reported by 0x. `validateZeroExQuote` requires the
   * AllowanceHolder `exec` amount to equal it.
   */
  readonly maxSellAmount: bigint;
  /** Expected amount of `sellToken` spent after the refund route, as reported by 0x; an estimate, not checked. */
  readonly estimatedNetSellAmount: bigint;
}

/**
 * 0x allowance-holder quote as returned by `fetchZeroExQuote`, with the request that produced it. It is
 * untrusted until `validateZeroExQuote` turns it into a {@link ValidatedZeroExSwap}.
 *
 * @example
 * ```ts
 * import type { ZeroExQuote } from "@morpho-org/morpho-sdk";
 *
 * declare const quote: ZeroExQuote;
 * const exactAmount = quote.mode === "exactOutput" ? quote.buyAmount : quote.sellAmount;
 * ```
 */
export type ZeroExQuote = ZeroExExactInputQuote | ZeroExExactOutputQuote;

declare const validatedZeroExSwapBrand: unique symbol;

/**
 * 0x quote that `validateZeroExQuote` checked: its envelope, its AllowanceHolder `exec` call against the market's
 * tokens, the action's swap input cap and the quote's sell amount, and its Settler `execute` call and actions against
 * the leverage deadline. A Settler slippage's recipient (the leverage bundle), buy token and output floor are checked
 * only when the struct is nonzero; an all-zero struct, which 0x sends for single-pool routes, relies on the bundle's
 * onchain `minOut` check alone. Its user and chain checks are request-context checks on fields the fetch copies from
 * its request; nothing in the calldata ties the swap to the user. Only `validateZeroExQuote` creates one.
 *
 * @example
 * ```ts
 * import type { ValidatedZeroExSwap } from "@morpho-org/morpho-sdk";
 *
 * declare const swap: ValidatedZeroExSwap;
 * console.log(swap.settler, swap.swapInput, swap.swapData);
 * ```
 */
export type ValidatedZeroExSwap = ZeroExQuote & {
  /** Transaction data to pass to the bundle as `swapData`: the quote's AllowanceHolder call. */
  readonly swapData: Hex;
  /** Settler the swap runs through: the operator and target of the AllowanceHolder `exec` call. */
  readonly settler: Address;
  /** Amount of `sellToken` the AllowanceHolder `exec` call lets Settler pull from the bundle. */
  readonly swapInput: bigint;
  /** Smallest amount of `buyToken` Settler accepts: its `AllowedSlippage.minAmountOut`. */
  readonly settlerMinAmountOut: bigint;
  readonly [validatedZeroExSwapBrand]: true;
};
