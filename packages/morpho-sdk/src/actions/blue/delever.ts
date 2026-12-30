import { type InputMarketParams, type MarketParams, MarketUtils } from '@morpho-org/blue-sdk';
import { type Address, encodeFunctionData, type Hex, isAddressEqual } from 'viem';

import type { ZeroExQuote } from '../../types/zeroEx.js';

import { zeroExLeverageBundlesV1Abi } from '../../abis.js';
import { LEVERAGE_MAX_EXECUTION_LOSS } from '../../helpers/constant.js';
import { computeDeleverLimits, type LeverageLimitsData } from '../../helpers/leverage/limits.js';
import { validateLeveragePositionMarket } from '../../helpers/leverage/positionMarket.js';
import { addTransactionMetadata } from '../../helpers/metadata.js';
import {
  validateAccrualPosition,
  validateChainId,
  validateMarketParamsId,
} from '../../helpers/validate.js';
import {
  getZeroExLeverageBundle,
  leverageActionSwapFee,
  validateZeroExQuote,
} from '../../helpers/zeroExQuote.js';
import {
  type BlueDeleverAction,
  InvalidBigIntInputError,
  LeverageSlippageAboveLimitError,
  type Metadata,
  NegativeInputError,
  type Transaction,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTakerMismatchError,
} from '../../types/index.js';
import { deepFreeze } from '../../utils.js';
import { validateLeverageQuoteSlippage } from './leverageIntent.js';

/** Parameters for {@link blueDelever}. */
export interface BlueDeleverParams {
  /** Market the caller expects the Delever to run on; the leverage data must match it. */
  readonly market: {
    readonly chainId: number;
    readonly marketParams: MarketParams;
  };
  /** Delever inputs. */
  readonly args: {
    /**
     * One-block leverage data of the user's position, as returned unmodified by
     * `client.morpho.blue(marketParams, chainId).getLeverageData({ userAddress })`.
     */
    readonly leverageData: LeverageLimitsData & {
      readonly chainId: number;
      readonly block: { readonly number: bigint; readonly timestamp: bigint };
    };
    /** Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself; the bundle acts on this account's position. */
    readonly userAddress: Address;
    /**
     * Sender of the outer onchain transaction (its `tx.origin`) when it is not `userAddress`: the owner EOA that
     * executes a Safe transaction, or the bundler that submits an ERC-4337 UserOperation, not the wallet's signer. The
     * quote must have been fetched with the same `txOrigin`. Defaults to `userAddress`.
     */
    readonly txOrigin?: Address;
    /**
     * 0x quote from `fetchZeroExQuote`: exact input with kind `delever` (its `amount` is the collateral to sell), or
     * exact output with kind `deleverExactOutput` (its `amount` is the debt to repay).
     */
    readonly quote: ZeroExQuote;
    /** Slippage passed to 0x, WAD-scaled, at most `LEVERAGE_MAX_EXECUTION_LOSS.delever` (10%). */
    readonly slippage: bigint;
    /**
     * Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap input: a multiple of `1e12`,
     * at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). It is paid in the collateral token, on the whole `maxCollateralToSell` the bundle
     * approves: `floor(maxCollateralToSell * swapFeePct / WAD)`, part of that cap and not on top of it. The quote must have been
     * fetched with the same fee. Zero or omitted: no fee.
     */
    readonly swapFeePct?: bigint;
    /** Account the swap fee is paid to; required with a positive `swapFeePct`. */
    readonly swapFeeRecipient?: Address;
  };
  /** Optional transaction metadata suffix. */
  readonly metadata?: Metadata;
}

/**
 * Encodes a ZeroExLeverageBundlesV1 Delever ("pay back with collateral"): the bundle repays
 * `minRepayAssets` of the user's debt, withdraws `maxCollateralToSell`, sells at most that through 0x, supplies
 * back any unsold collateral that returns to it (with an exact-output quote, the Settler pulls all of
 * `maxCollateralToSell` and refunds what it did not use; the SDK does not check the refund's recipient, INV-14, and
 * `maxCollateralToSell` still caps the collateral at risk), repays the remaining debt with any swap output above `minRepayAssets` and sends
 * what is left above the debt to the user's wallet, then checks `maxLtv` (ZeroExLeverageBundlesV1.sol:138-157, :312-327 at bundles 9fc07a3).
 *
 * Pure and synchronous. Every bound comes from `computeDeleverLimits` and the quote is validated
 * again with `validateZeroExQuote`, so a guard that fails refuses instead of building. The quote's mode picks how
 * the user sizes the Delever, and `action.args.swapMode` records it; the bundle call and its worst fill are the same:
 *
 * - Exact input (kind `delever`, sized by the collateral to sell): `maxCollateralToSell` is the quote's
 *   `sellAmount` and `minRepayAssets` its `minBuyAmount` as is, refused unless positive and at least
 *   `buyAmount × (1 − slippage)`, with the slippage rounded down to whole parts per million as 0x rounds it, then
 *   the amount rounded down.
 * - Exact output (kind `deleverExactOutput`, sized by the debt to repay): `minRepayAssets` is the quote's
 *   `buyAmount` and `maxCollateralToSell` its `maxSellAmount` as is, which already carries the slippage, as for
 *   Lever and Close; the quote must have been fetched with `slippage`. Exact output is refused between the native and
 *   wrapped-native token, which 0x does not support.
 * - A repay above the debt refuses with `RepayExceedsDebtError`: repay the whole debt with Close, or offer the
 *   no-swap `repayWithdrawCollateral` exit instead.
 * - The cap is the position's LTV with its debt accrued to the deadline, at the data block's price (the LTV of
 *   doing nothing), never the LLTV buffer, so a position already past `getSafeLtv(lltv)` can still delever. The
 *   build refuses when the worst fill (all collateral withdrawn, only `minRepayAssets` repaid, debt accrued to the
 *   deadline) would exceed that cap or fail Blue's health check. The signed `maxLtv` is the worst fill's LTV
 *   divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, at most that cap divided by `1 − DEFAULT_EXECUTION_CAP_BUFFER`
 *   and at most `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN` (1 wei below the LLTV), never `type(uint256).max`.
 * - The deadline is the leverage data timestamp plus one hour. No reallocation is involved.
 *
 * The SDK does not refuse on the quoted price: `action.args.oracleDeviation` reports the worst fill's deviation from the
 * oracle; show it and `maxCollateralToSell` before the user signs.
 *
 * Delever pulls no token from the user; it needs the Morpho authorization of the bundle, which
 * `getLeverageRequirements` returns.
 *
 * At most one ZeroExLeverageBundlesV1 call succeeds per transaction: bundles `9fc07a3` keeps its transient initiator
 * set until the transaction ends (L37, L50), so a second Lever, Delever or Close to the bundle in the same smart-account
 * batch or ERC-4337 bundle reverts with `Reentrancy`. Send each one in its own transaction.
 *
 * @param params - Delever parameters.
 * @param params.market - Chain and market the caller expects; the leverage data must match both.
 * @param params.args.leverageData - One-block leverage data of the user's position.
 * @param params.args.userAddress - Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself.
 * @param params.args.txOrigin - Optional sender of the outer onchain transaction (its `tx.origin`) when it is not
 *   `userAddress`, such as a Safe's executing owner or an ERC-4337 bundler. The quote must have been fetched with
 *   the same value. Defaults to `userAddress`.
 * @param params.args.quote - 0x quote: exact input for the collateral to sell, or exact output for the debt to repay.
 * @param params.args.slippage - Caller slippage, WAD-scaled, at most 10%.
 * @param params.args.swapFeePct - Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap
 *   input: a multiple of `1e12`, at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Paid in the collateral token on the whole
 *   `maxCollateralToSell` the bundle approves (`floor(maxCollateralToSell * swapFeePct / WAD)`), and part of it, so every bound the action
 *   signs already includes it. The quote must have been fetched with the same fee. Zero or omitted: no fee.
 * @param params.args.swapFeeRecipient - Account the swap fee is paid to; required with a positive `swapFeePct`.
 * @param params.metadata - Optional transaction metadata.
 * @returns A deep-frozen `Readonly<Transaction<BlueDeleverAction>>` to the leverage bundle with zero value, whose
 *   `action.args` carries the signed bounds, the quote's swap mode, the swap's Settler and the data block.
 * @throws {MarketIdMismatchError} when `market.marketParams` or the position's market tuple does not hash to
 *   its cached id, the position's `marketId` names another market than that tuple, or the leverage data position is
 *   for another market than `market.marketParams`.
 * @throws {ChainIdMismatchError} when the leverage data was read on another chain than `market.chainId`.
 * @throws {AccrualPositionUserMismatchError} when the leverage data position belongs to another user.
 * @throws {ZeroExQuoteInvalidModeError} when the quote mode is unrecognized.
 * @throws {ZeroExQuoteRequiredError} when no quote is given.
 * @throws {LeverageQuoteSlippageMismatchError} when the quote was fetched with another slippage than `slippage`.
 * @throws {ZeroExQuoteMinBuyAmountBelowSlippageError} when an exact-input quote's `minBuyAmount` is zero or below
 *   `buyAmount × (1 − slippage)`, with the slippage rounded down to whole parts per million, then the amount
 *   rounded down.
 * @throws {RepayExceedsDebtError} when `minRepayAssets` exceeds the debt; repay the whole debt with Close, or offer
 *   the no-swap `repayWithdrawCollateral` exit instead.
 * @throws {ZeroExExactOutputUnsupportedError} when an exact-output quote trades the native and wrapped-native token.
 * @throws {RepaySharesExceedDebtError} when `minRepayAssets` would burn more shares than the position holds.
 * @throws {WithdrawExceedsCollateralError} when `maxCollateralToSell` exceeds the position's collateral.
 * @throws {LeverageWorstFillLtvError} when the worst fill fails Blue's health check (`check: "health"`) or
 *   would raise the LTV (`check: "maxLtv"`).
 * @throws {LeverageSlippageAboveLimitError} when `slippage` exceeds 10%.
 * @throws {InvalidBigIntInputError} when `slippage` or `quote.slippage` is missing or not a bigint.
 * @throws {NegativeInputError} when `slippage` is negative.
 * @throws {NonPositiveInputError} when the quote's sell amount (`sellAmount`, or `maxSellAmount` for exact output),
 *   `buyAmount` or the deadline is not positive.
 * @throws {InputExceedsMaxError} when the deadline exceeds `uint256`.
 * @throws {LeverageOraclePriceUnavailableError} when the market's oracle price is unknown or zero.
 * @throws {UnsupportedMarketIrmError} when accruing the position's debt needs an unsupported IRM.
 * @throws {LeverageUnsupportedChainError} when the chain has no AllowanceHolder or no registered bundle.
 * @throws {ZeroExInvalidTxOriginError} when `txOrigin` is given and is not a valid address; pass a valid one or omit it
 *   instead of fetching a new quote.
 * @throws {ZeroExSwapFeePctExceededError} when `swapFeePct` is negative or above `LEVERAGE_MAX_SWAP_FEE_PCT`.
 * @throws {ZeroExSwapFeePrecisionError} when `swapFeePct` is not a whole number of parts per million.
 * @throws {ZeroExSwapFeeRecipientMissingError} when a positive `swapFeePct` has no recipient, or its recipient is
 *   the zero address, the leverage bundle, the quote's Settler or a value that is not an address.
 * @throws {ZeroExQuoteSwapFeeMismatchError} when the quote was fetched with another swap fee than declared, or its
 *   calldata does not encode exactly the declared fee.
 * @throws {ZeroExQuoteUndeclaredPayoutError} when a direct third-party Settler transfer matches neither fee.
 * @throws {ZeroExQuoteUnpaidZeroExFeeError} when a reported 0x fee is paid by no checked Settler transfer.
 * @throws {ZeroExQuoteError} when the quote's chain, tokens, taker, txOrigin, value, target, Settler, amount,
 *   recipient or calldata does not match the Delever (see `validateZeroExQuote`).
 * @example
 * ```ts
 * import { markets } from "@morpho-org/morpho-test";
 * import { type Address, createPublicClient, http } from "viem";
 * import { base } from "viem/chains";
 * import {
 *   blueDelever,
 *   fetchZeroExQuote,
 *   leverageDeadline,
 *   morphoViemExtension,
 * } from "@morpho-org/morpho-sdk";
 * import { isBlueZeroExLeverageChain } from "@morpho-org/morpho-sdk/addresses";
 *
 * // Delever needs a ZeroExLeverageBundlesV1 registered on the chain; without one the leverage data read
 * // throws LeverageUnsupportedChainError.
 * if (!isBlueZeroExLeverageChain(8453)) throw new Error("No leverage bundle is registered on Base yet.");
 * declare const userAddress: Address; // owner of the position to delever
 * const marketParams = markets[base.id].usdc_eth;
 * const client = createPublicClient({ chain: base, transport: http() });
 * const market = client.extend(morphoViemExtension()).morpho.blue(marketParams, 8453);
 * const leverageData = await market.getLeverageData({ userAddress });
 * const quote = await fetchZeroExQuote({
 *   chainId: 8453,
 *   kind: "delever",
 *   marketParams,
 *   userAddress,
 *   amount: 10n ** 17n,
 *   slippage: 5_000_000_000_000_000n, // 0.5%, WAD-scaled (1e18 = 100%), not bps
 *   deadline: leverageDeadline(leverageData), // the deadline the Delever signs
 *   apiKey: process.env.ZEROEX_API_KEY!,
 * });
 * const tx = blueDelever({
 *   market: { chainId: 8453, marketParams },
 *   args: {
 *     leverageData,
 *     userAddress,
 *     quote,
 *     slippage: 5_000_000_000_000_000n,
 *   },
 * });
 * // tx satisfies Readonly<Transaction<BlueDeleverAction>>
 *
 * // Or size the Delever by the debt to repay: an exact-output quote buying exactly 100 USDC.
 * const repayQuote = await fetchZeroExQuote({
 *   chainId: 8453,
 *   kind: "deleverExactOutput",
 *   marketParams,
 *   userAddress,
 *   amount: 100_000_000n,
 *   slippage: 5_000_000_000_000_000n,
 *   deadline: leverageDeadline(leverageData),
 *   apiKey: process.env.ZEROEX_API_KEY!,
 * });
 * const repayTx = blueDelever({
 *   market: { chainId: 8453, marketParams },
 *   args: { leverageData, userAddress, quote: repayQuote, slippage: 5_000_000_000_000_000n },
 * });
 * // repayTx.action.args.minRepayAssets === 100_000_000n; repayTx.action.args.swapMode === "exactOutput"
 * ```
 */
export const blueDelever = (params: BlueDeleverParams): Readonly<Transaction<BlueDeleverAction>> =>
  encodeBlueDelever(parseBlueDelever(params), params.metadata);

/** @internal Data-only recipe for encoding a validated delever. */
export type ParsedBlueDelever = Omit<BlueDeleverAction['args'], 'market'> & {
  readonly chainId: number;
  readonly marketParams: Readonly<InputMarketParams>;
  readonly swapData: Hex;
  readonly bundle: Address;
};

/** @internal Resolves the pure delever checks and computes its execution bounds. */
export function parseBlueDelever(params: BlueDeleverParams): ParsedBlueDelever {
  const {
    market: { chainId, marketParams },
    args: { leverageData, userAddress, quote, slippage },
  } = params;
  validateMarketParamsId(marketParams);
  validateChainId(leverageData.chainId, chainId);
  validateAccrualPosition({
    positionData: leverageData.position,
    expectedMarketId: marketParams.id,
    expectedUser: userAddress,
  });
  // The bounds come from the position's own market tuple, so it must be the expected market's.
  validateLeveragePositionMarket(leverageData.position, marketParams);
  if (typeof slippage !== 'bigint') {
    throw new InvalidBigIntInputError('slippage', slippage);
  }
  if (slippage < 0n) {
    throw new NegativeInputError('slippage', slippage);
  }
  // Checked before the quote's slippage, so a requote advice never names a slippage the quote fetch refuses.
  if (slippage > LEVERAGE_MAX_EXECUTION_LOSS.delever) {
    throw new LeverageSlippageAboveLimitError({
      operation: 'delever',
      slippage,
      max: LEVERAGE_MAX_EXECUTION_LOSS.delever,
    });
  }
  if (quote == null) {
    throw new ZeroExQuoteRequiredError({ operation: 'delever' });
  }
  validateLeverageQuoteSlippage({
    operation: 'delever',
    slippage,
    quoteSlippage: quote.slippage,
  });

  const limits = computeDeleverLimits({
    quote,
    slippage,
    leverageData,
  });
  const swap = validateZeroExQuote({
    quote,
    kind: quote.mode === 'exactOutput' ? 'deleverExactOutput' : 'delever',
    chainId,
    marketParams,
    userAddress,
    txOrigin: params.args.txOrigin,
    maxSwapInput: limits.maxCollateralToSell,
    deadline: limits.deadline,
    swapFeePct: params.args.swapFeePct,
    swapFeeRecipient: params.args.swapFeeRecipient,
  });

  const { loanToken, collateralToken, oracle, irm, lltv } = marketParams;
  return {
    chainId,
    marketParams: { loanToken, collateralToken, oracle, irm, lltv },
    onBehalf: userAddress,
    maxCollateralToSell: limits.maxCollateralToSell,
    minRepayAssets: limits.minRepayAssets,
    maxLtv: limits.maxLtv,
    deadline: limits.deadline,
    swapMode: quote.mode,
    swapData: swap.swapData,
    bundle: swap.taker,
    settler: swap.settler,
    ...leverageActionSwapFee(swap),
    oracleDeviation: { status: 'measured', ...limits.oracleDeviation },
    block: {
      number: leverageData.block.number,
      timestamp: leverageData.block.timestamp,
    },
  };
}

/** @internal Encodes the bundle from the resolved delever recipe. */
export function encodeBlueDelever(
  params: ParsedBlueDelever,
  metadata?: Metadata,
): Readonly<Transaction<BlueDeleverAction>> {
  const {
    chainId,
    marketParams,
    swapData,
    bundle,
    onBehalf,
    maxCollateralToSell,
    minRepayAssets,
    maxLtv,
    deadline,
    swapMode,
    settler,
    swapFee,
    oracleDeviation,
    block,
  } = params;
  const registered = getZeroExLeverageBundle(chainId);
  if (!isAddressEqual(bundle, registered)) {
    throw new ZeroExQuoteTakerMismatchError({ expected: registered, actual: bundle });
  }
  const transaction = {
    to: bundle,
    value: 0n,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Delever',
      args: [marketParams, maxCollateralToSell, minRepayAssets, swapData, maxLtv, deadline],
    }),
  };
  return deepFreeze({
    ...(metadata == null ? transaction : addTransactionMetadata(transaction, metadata)),
    action: {
      type: 'blueDelever',
      args: {
        market: MarketUtils.getMarketId(marketParams),
        onBehalf,
        maxCollateralToSell,
        minRepayAssets,
        maxLtv,
        deadline,
        swapMode,
        settler,
        ...(swapFee !== undefined && { swapFee: structuredClone(swapFee) }),
        oracleDeviation: structuredClone(oracleDeviation),
        block: structuredClone(block),
      },
    },
  });
}
