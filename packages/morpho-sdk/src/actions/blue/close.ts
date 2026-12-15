import { type InputMarketParams, type MarketParams, MarketUtils } from '@morpho-org/blue-sdk';
import { deepFreeze } from '@morpho-org/morpho-ts';
import { type Address, encodeFunctionData, type Hex, isAddressEqual } from 'viem';

import type { LeverageActionSwapFee, ZeroExQuote } from '../../types/zeroEx.js';

import { zeroExLeverageBundlesV1Abi } from '../../abis.js';
import { LEVERAGE_MAX_EXECUTION_LOSS } from '../../helpers/constant.js';
import {
  computeCloseInterestBuffer,
  computeCloseLimits,
  type LeverageActionOracleDeviation,
  type LeverageLimitsData,
  leverageDeadline,
} from '../../helpers/leverage/limits.js';
import { validateLeveragePositionMarket } from '../../helpers/leverage/positionMarket.js';
import { addTransactionMetadata } from '../../helpers/metadata.js';
import { validateAccrualPosition, validateMarketParamsId } from '../../helpers/validate.js';
import {
  getZeroExLeverageBundle,
  leverageActionSwapFee,
  resolveZeroExTxOrigin,
  validateZeroExQuote,
} from '../../helpers/zeroExQuote.js';
import {
  type BlueCloseAction,
  type BlueCloseMode,
  ChainIdMismatchError,
  InvalidBigIntInputError,
  LeverageCloseBuyAboveDebtError,
  LeverageCloseEmptyPositionError,
  LeverageCloseWithoutDebtError,
  LeverageSlippageAboveLimitError,
  type Metadata,
  NegativeInputError,
  type Transaction,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTakerMismatchError,
} from '../../types/index.js';
import { validateLeverageQuoteSlippage } from './leverageIntent.js';

/**
 * One-block state a Close is built from: the fields of `getLeverageData()` the builder reads.
 * Pass the unmodified `getLeverageData()` result; the builder trusts its position.
 */
export type BlueCloseData = LeverageLimitsData & {
  readonly chainId: number;
  readonly block: { readonly number: bigint; readonly timestamp: bigint };
};

/** Parameters for {@link blueClose}. */
export interface BlueCloseParams {
  /** Chain and scoped Morpho Blue market. */
  readonly market: {
    readonly chainId: number;
    readonly marketParams: MarketParams;
  };
  /** Caller inputs of the Close. */
  readonly args: {
    /** Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself; its position is closed. */
    readonly userAddress: Address;
    /**
     * Sender of the outer onchain transaction (its `tx.origin`) when it is not `userAddress`: the owner EOA that
     * executes a Safe transaction, or the bundler that submits an ERC-4337 UserOperation, not the wallet's signer. The
     * quote must have been fetched with the same `txOrigin`. Defaults to `userAddress`.
     */
    readonly txOrigin?: Address;
    /** One-block leverage data of the user's position on the market. */
    readonly leverageData: BlueCloseData;
    /** Exact-output 0x quote from `fetchZeroExQuote` with kind `closeKeepCollateral`. */
    readonly quote?: ZeroExQuote;
    /** Caller slippage, WAD-scaled, at most `LEVERAGE_MAX_EXECUTION_LOSS.close` (10%). */
    readonly slippage: bigint;
    /**
     * Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap input: a multiple of `1e12`,
     * at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). It is paid in the collateral token, on the whole `maxCollateralIn` the bundle
     * approves: `floor(maxCollateralIn * swapFeePct / WAD)`, part of that cap and not on top of it. The quote must have been
     * fetched with the same fee. Zero or omitted: no fee.
     */
    readonly swapFeePct?: bigint;
    /** Account the swap fee is paid to; required with a positive `swapFeePct`. */
    readonly swapFeeRecipient?: Address;
  };
  /** Optional transaction metadata suffix. */
  readonly metadata?: Metadata;
}

interface CloseBounds {
  readonly mode: BlueCloseMode;
  readonly maxCollateralIn: bigint;
  readonly minLoanOut: bigint;
  readonly swapData: Hex;
  readonly settler: Address;
  readonly swapFee: { readonly swapFee?: LeverageActionSwapFee };
  readonly oracleDeviation: LeverageActionOracleDeviation;
}

const swapBounds = ({
  params,
  debt,
  quote,
}: {
  readonly params: BlueCloseParams;
  readonly debt: bigint;
  readonly quote: ZeroExQuote;
}): CloseBounds => {
  const { chainId, marketParams } = params.market;
  const { userAddress, leverageData, slippage } = params.args;

  const interestBuffer = computeCloseInterestBuffer(leverageData);
  const limits = computeCloseLimits({
    quote,
    slippage,
    leverageData,
  });
  if (limits.minLoanOut > debt + interestBuffer) {
    throw new LeverageCloseBuyAboveDebtError({
      buyAmount: limits.minLoanOut,
      debt,
      interestBuffer,
    });
  }

  const swap = validateZeroExQuote({
    quote,
    kind: 'closeKeepCollateral',
    chainId,
    marketParams,
    userAddress,
    txOrigin: params.args.txOrigin,
    maxSwapInput: limits.maxCollateralIn,
    deadline: limits.deadline,
    swapFeePct: params.args.swapFeePct,
    swapFeeRecipient: params.args.swapFeeRecipient,
  });
  return {
    mode: 'keepCollateral',
    maxCollateralIn: limits.maxCollateralIn,
    minLoanOut: limits.minLoanOut,
    swapData: swap.swapData,
    settler: swap.settler,
    swapFee: leverageActionSwapFee(swap),
    oracleDeviation: { status: 'measured', ...limits.oracleDeviation },
  };
};

/**
 * Encodes a ZeroExLeverageBundlesV1 Close: repays the user's whole debt by swapping collateral
 * through 0x and sends what is left to the user. Pure and synchronous: it validates the quote
 * on every build and reads no chain state.
 *
 * - **With debt (`keepCollateral`):** an exact-output quote buys exactly the debt plus the SDK's
 *   interest buffer (`computeCloseInterestBuffer`: debt × borrow rate × 1 hour × 4). `minLoanOut` is
 *   that buy amount, which must equal exactly the debt accrued to the data block plus the buffer, both
 *   from the same leverage data, and `maxCollateralIn`
 *   the quote's `maxSellAmount`, never above the position's collateral. Unsold collateral and unused
 *   loan token return to the user. The buffer is an estimate at the data block's borrow rate: it
 *   makes an interest-driven revert unlikely, not impossible, if the rate jumps before execution.
 * - **No debt:** refused with `LeverageCloseWithoutDebtError`. At bundles `9fc07a3` a Close without debt still
 *   withdraws the collateral and runs the swap, and AllowanceHolder reverts on empty swap calldata; withdraw the
 *   collateral with `market.withdrawCollateral` (`blueWithdrawCollateral`) instead.
 *   The check reads the leverage data's block only. If the debt is fully repaid between that block and execution,
 *   the bundle still runs the signed swap: it sells at most `maxCollateralIn` for at least `minLoanOut` and sends
 *   the loan tokens and the unsold collateral to the user, instead of returning all the collateral unsold
 *   (bundles `9fc07a3` L165, L186-L188). Rebuild the Close from fresh data after any repayment.
 *
 * Every swap bound comes from the quote and the slippage only. A quote whose Settler slippage struct names a minimum
 * below the signed `minLoanOut` (the quote's `buyAmount`), even by one unit, is refused with
 * `ZeroExQuoteMinAmountOutMismatchError`: fetch a new quote. An all-zero slippage struct is the one
 * exception, accepted because the bundle enforces `minLoanOut` onchain. Close signs no `maxLtv`:
 * the contract has none for it. The deadline is the leverage data timestamp plus one hour.
 *
 * When a Close is refused, exit without a swap through the existing Blue methods: `repay` or
 * `supplyCollateral` reduce risk, and `repayWithdrawCollateral` leaves the position.
 *
 * At most one ZeroExLeverageBundlesV1 call succeeds per transaction: bundles `9fc07a3` keeps its transient initiator
 * set until the transaction ends (L37, L50), so a second Lever, Delever or Close to the bundle in the same smart-account
 * batch or ERC-4337 bundle reverts with `Reentrancy`. Send each one in its own transaction.
 *
 * @param params - Close encoding parameters.
 * @param params.market.chainId - Chain of the market.
 * @param params.market.marketParams - Scoped Morpho Blue market parameters.
 * @param params.args.userAddress - Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself; its position is closed.
 * @param params.args.txOrigin - Optional sender of the outer onchain transaction (its `tx.origin`) when it is not
 *   `userAddress`, such as a Safe's executing owner or an ERC-4337 bundler. The quote must have been fetched with
 *   the same value. Defaults to `userAddress`.
 * @param params.args.leverageData - Unmodified `getLeverageData()` result for the user and market.
 * @param params.args.quote - Exact-output 0x quote of kind `closeKeepCollateral`; required with debt.
 * @param params.args.slippage - Caller slippage, WAD-scaled, at most 10%.
 * @param params.args.swapFeePct - Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap
 *   input: a multiple of `1e12`, at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Paid in the collateral token on the whole
 *   `maxCollateralIn` the bundle approves (`floor(maxCollateralIn * swapFeePct / WAD)`), and part of it, so every bound the action
 *   signs already includes it. The quote must have been fetched with the same fee. Zero or omitted: no fee.
 * @param params.args.swapFeeRecipient - Account the swap fee is paid to; required with a positive `swapFeePct`.
 * @param params.metadata - Optional transaction metadata.
 * @returns A deep-frozen `Readonly<Transaction<BlueCloseAction>>` sent to ZeroExLeverageBundlesV1,
 *   whose `action.args` records the signed bounds, the Settler and the leverage data block.
 * @throws {MarketIdMismatchError} when `marketParams` or the position's market tuple does not hash to its
 *   cached id, or the leverage data position or its market tuple is for another market.
 * @throws {AccrualPositionUserMismatchError} when the leverage data position belongs to another user.
 * @throws {ChainIdMismatchError} when the leverage data was read on another chain.
 * @throws {LeverageUnsupportedChainError} when the chain has no usable leverage bundle.
 * @throws {LeverageCloseEmptyPositionError} when the position has neither debt nor collateral. There is no
 *   fallback transaction for it: tell the user there is nothing to close.
 * @throws {LeverageCloseWithoutDebtError} when the position has collateral but no debt; withdraw the collateral with
 *   `market.withdrawCollateral` (`blueWithdrawCollateral`) instead.
 * @throws {ZeroExQuoteRequiredError} when the position has debt and no quote is given.
 * @throws {ZeroExQuoteInvalidModeError} when the quote mode is unrecognized.
 * @throws {ZeroExQuoteTypeMismatchError} when the quote is exact input.
 * @throws {LeverageQuoteSlippageMismatchError} when the quote was fetched with another slippage than `slippage`.
 * @throws {LeverageCloseInputExceedsCollateralError} when `maxCollateralIn` exceeds the collateral.
 * @throws {LeverageCloseBuyAboveDebtError} when the quote buys more than the debt plus the interest
 *   buffer.
 * @throws {LeverageCloseFloorBelowDebtPlusBufferError} when `minLoanOut` is below the debt plus the interest
 *   buffer.
 * @throws {LeverageSlippageAboveLimitError} when `slippage` exceeds 10%.
 * @throws {LeverageOraclePriceUnavailableError} when the market's oracle price is unknown or zero. Exit without a
 *   swap instead.
 * @throws {InputExceedsMaxError} when `minLoanOut` or the deadline exceeds `uint256`.
 * @throws {InvalidBigIntInputError} when `slippage`, `quote.slippage` or `leverageData.block.timestamp` is missing or not
 *   a bigint, or when the position has debt and `leverageData.borrowRate` is missing or not a bigint.
 * @throws {NegativeInputError} when `slippage` is negative, or when the position has debt and `leverageData.borrowRate` is
 *   negative.
 * @throws {NonPositiveInputError} when a quote amount or the deadline is not positive.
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
 * @throws {ZeroExQuoteError} for any other quote or calldata mismatch `validateZeroExQuote` refuses.
 * @example
 * ```ts
 * import { createPublicClient, http, type Address } from "viem";
 * import { base } from "viem/chains";
 * import {
 *   blueClose,
 *   computeCloseInterestBuffer,
 *   fetchZeroExQuote,
 *   leverageDeadline,
 *   morphoViemExtension,
 * } from "@morpho-org/morpho-sdk";
 * import { isBlueZeroExLeverageChain } from "@morpho-org/morpho-sdk/addresses";
 * import type { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
 *
 * declare const marketParams: MarketParams;
 * declare const userAddress: Address;
 * declare const apiKey: string; // 0x API key
 *
 * // Close needs a ZeroExLeverageBundlesV1 registered on the chain; without one the leverage data read
 * // throws LeverageUnsupportedChainError.
 * if (!isBlueZeroExLeverageChain(base.id)) throw new Error("No leverage bundle is registered on Base yet.");
 * const client = createPublicClient({ chain: base, transport: http() }).extend(morphoViemExtension());
 * const leverageData = await client.morpho
 *   .blue(marketParams, base.id)
 *   .getLeverageData({ userAddress });
 * const slippage = 5_000_000_000_000_000n; // 0.5%, WAD-scaled (1e18 = 100%), not bps
 * // A position without debt (no borrow shares) has no Close: withdraw its collateral with blueWithdrawCollateral
 * // instead. Check it before fetching a quote, whose amount would be zero.
 * if (leverageData.position.borrowShares === 0n) {
 *   throw new Error("No debt: withdraw the collateral with blueWithdrawCollateral instead of a Close.");
 * }
 * // The debt accrued to the data block, as the builder computes it.
 * const { borrowAssets } = leverageData.position.accrueInterest(leverageData.block.timestamp);
 * const quote = await fetchZeroExQuote({
 *   chainId: base.id,
 *   kind: "closeKeepCollateral",
 *   marketParams,
 *   userAddress,
 *   amount: borrowAssets + computeCloseInterestBuffer(leverageData),
 *   slippage,
 *   deadline: leverageDeadline(leverageData), // the deadline the Close signs
 *   apiKey,
 * });
 * const tx = blueClose({
 *   market: { chainId: base.id, marketParams },
 *   args: {
 *     userAddress,
 *     leverageData,
 *     quote,
 *     slippage,
 *   },
 * });
 * // tx.action.args.mode is "keepCollateral": the Close swaps collateral to repay the debt.
 * ```
 */
export const blueClose = (params: BlueCloseParams): Readonly<Transaction<BlueCloseAction>> =>
  encodeBlueClose(parseBlueClose(params), params.metadata);

/** @internal Data-only recipe for encoding a validated Close. */
export type ParsedBlueClose = Omit<BlueCloseAction['args'], 'market'> & {
  readonly chainId: number;
  readonly marketParams: Readonly<InputMarketParams>;
  readonly swapData: Hex;
  readonly bundle: Address;
};

/** @internal Validates the intent and resolves the Close execution bounds. */
export function parseBlueClose(params: BlueCloseParams): ParsedBlueClose {
  const { chainId, marketParams } = params.market;
  const { userAddress, leverageData, quote, slippage } = params.args;
  validateMarketParamsId(marketParams);
  // Refused before any position check, so a malformed txOrigin fails the same way on every position.
  resolveZeroExTxOrigin(params.args.txOrigin, userAddress);
  if (typeof slippage !== 'bigint') {
    throw new InvalidBigIntInputError('slippage', slippage);
  }
  if (leverageData.chainId !== chainId) {
    throw new ChainIdMismatchError(leverageData.chainId, chainId);
  }
  validateAccrualPosition({
    positionData: leverageData.position,
    expectedMarketId: marketParams.id,
    expectedUser: userAddress,
  });
  // The bounds come from the position's own market tuple, so it must be the expected market's.
  validateLeveragePositionMarket(leverageData.position, marketParams);
  const bundle = getZeroExLeverageBundle(chainId);
  // Validates the data block timestamp before accrual, so a malformed one throws InvalidBigIntInputError.
  const deadline = leverageDeadline(leverageData);
  const position = leverageData.position.accrueInterest(leverageData.block.timestamp);

  if (position.borrowShares === 0n && position.collateral === 0n) {
    throw new LeverageCloseEmptyPositionError({
      marketId: marketParams.id,
      user: userAddress,
    });
  }
  if (slippage < 0n) {
    throw new NegativeInputError('slippage', slippage);
  }
  // Checked before the quote's slippage, so a requote advice never names a slippage the quote fetch refuses.
  if (slippage > LEVERAGE_MAX_EXECUTION_LOSS.close) {
    throw new LeverageSlippageAboveLimitError({
      operation: 'close',
      slippage,
      max: LEVERAGE_MAX_EXECUTION_LOSS.close,
    });
  }
  if (position.borrowShares === 0n) {
    throw new LeverageCloseWithoutDebtError({
      marketId: marketParams.id,
      user: userAddress,
      collateral: position.collateral,
    });
  }
  if (quote == null) {
    throw new ZeroExQuoteRequiredError({ operation: 'close' });
  }
  validateLeverageQuoteSlippage({
    operation: 'close',
    slippage,
    quoteSlippage: quote.slippage,
  });
  const bounds = swapBounds({ params, debt: position.borrowAssets, quote });

  const { loanToken, collateralToken, oracle, irm, lltv } = marketParams;
  const { swapFee, ...parsedBounds } = bounds;
  return {
    ...parsedBounds,
    ...swapFee,
    chainId,
    marketParams: { loanToken, collateralToken, oracle, irm, lltv },
    bundle,
    onBehalf: userAddress,
    deadline,
    block: {
      number: leverageData.block.number,
      timestamp: leverageData.block.timestamp,
    },
  };
}

/** @internal Encodes the Close bundle from the resolved recipe. */
export function encodeBlueClose(
  params: ParsedBlueClose,
  metadata?: Metadata,
): Readonly<Transaction<BlueCloseAction>> {
  const {
    chainId,
    marketParams,
    bundle,
    swapData,
    onBehalf,
    mode,
    maxCollateralIn,
    minLoanOut,
    settler,
    swapFee,
    oracleDeviation,
    deadline,
    block,
  } = params;
  const registered = getZeroExLeverageBundle(chainId);
  if (!isAddressEqual(bundle, registered)) {
    throw new ZeroExQuoteTakerMismatchError({ expected: registered, actual: bundle });
  }
  const tx = {
    to: bundle,
    value: 0n,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Close',
      args: [marketParams, maxCollateralIn, minLoanOut, swapData, deadline],
    }),
  };
  return deepFreeze({
    ...(metadata ? addTransactionMetadata(tx, metadata) : tx),
    action: {
      type: 'blueClose',
      args: {
        market: MarketUtils.getMarketId(marketParams),
        onBehalf,
        mode,
        maxCollateralIn,
        minLoanOut,
        settler,
        ...(swapFee === undefined ? {} : { swapFee: structuredClone(swapFee) }),
        oracleDeviation: structuredClone(oracleDeviation),
        deadline,
        block: structuredClone(block),
      },
    },
  });
}
