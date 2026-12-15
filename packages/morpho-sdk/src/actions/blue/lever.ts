import { type InputMarketParams, type MarketParams, MarketUtils } from '@morpho-org/blue-sdk';
import { deepFreeze } from '@morpho-org/morpho-ts';
import { type Address, encodeFunctionData, type Hex, isAddressEqual } from 'viem';

import { zeroExLeverageBundlesV1Abi } from '../../abis.js';
import { MAX_REALLOCATION_PENALTY } from '../../helpers/constant.js';
import { computeLeverLimits, type LeverageLimitsData } from '../../helpers/leverage/limits.js';
import { validateLeveragePositionMarket } from '../../helpers/leverage/positionMarket.js';
import {
  computeLeveragePenaltyAssets,
  type LeverageAllocatorState,
  validateLeverageReallocations,
} from '../../helpers/leverage/reallocations.js';
import { addTransactionMetadata } from '../../helpers/metadata.js';
import { parseBlueMarket } from '../../helpers/parse.js';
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
  type BlueLeverAction,
  InvalidBigIntInputError,
  LeverageInsufficientLiquidityError,
  type Metadata,
  type Transaction,
  type VaultV2BlueReallocation,
  type ZeroExQuote,
  ZeroExQuoteRequiredError,
  ZeroExQuoteTakerMismatchError,
} from '../../types/index.js';
import { type BlueAllocations, parseBlueAllocations } from './common.js';
import {
  validateLeverageIntentAmount,
  validateLeverageQuoteSlippage,
  validateLeverNativeAmount,
  validateLeverSlippage,
} from './leverageIntent.js';

/**
 * One-block state a Lever is built from: the limits data plus the chain, the block number and the
 * BluePublicAllocator state read at that block. `MorphoBlue.getLeverageData`
 * returns it; pass its result unmodified.
 */
export interface BlueLeverData extends LeverageLimitsData {
  /** Chain every field was read on. */
  readonly chainId: number;
  /** Block number and timestamp every field was read at. */
  readonly block: { readonly number: bigint; readonly timestamp: bigint };
  /** BluePublicAllocator state the reallocations are checked against. */
  readonly reallocationData: LeverageAllocatorState;
}

/** Parameters for {@link blueLever}. */
export interface BlueLeverParams {
  /** Chain and scoped Morpho Blue market. */
  readonly market: {
    readonly chainId: number;
    readonly marketParams: MarketParams;
  };
  /** Lever intent and inputs. */
  readonly args: {
    /** Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself; its position is levered. */
    readonly userAddress: Address;
    /** One-block leverage data the limits are computed from. */
    readonly leverageData: BlueLeverData;
    /**
     * Sender of the outer onchain transaction (its `tx.origin`) when it is not `userAddress`: the owner EOA that
     * executes a Safe transaction, or the bundler that submits an ERC-4337 UserOperation, not the wallet's signer. The
     * quote must have been fetched with the same `txOrigin`. Defaults to `userAddress`.
     */
    readonly txOrigin?: Address;
    /** Exact-output 0x quote buying the collateral, fetched with the bundle as taker and `txOrigin` as txOrigin. */
    readonly quote: ZeroExQuote;
    /** Caller slippage passed to 0x, WAD-scaled, at most 10%. */
    readonly slippage: bigint;
    /**
     * Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap input: a multiple of `1e12`,
     * at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). It is paid in the loan token, on the whole `maxSwapIn` the bundle
     * approves: `floor(maxSwapIn * swapFeePct / WAD)`, part of that cap and not on top of it. The quote must have been
     * fetched with the same fee. Zero or omitted: no fee.
     */
    readonly swapFeePct?: bigint;
    /** Account the swap fee is paid to; required with a positive `swapFeePct`. */
    readonly swapFeeRecipient?: Address;
    /** Collateral pulled from the user and supplied. */
    readonly collateralAssets: bigint;
    /** Loan assets pulled from the user and swapped. */
    readonly loanAssets: bigint;
    /** Reallocations `VaultV2BlueReallocationData` planned toward this market; none by default. */
    readonly reallocations?: readonly VaultV2BlueReallocation[];
    /**
     * Native token sent as the transaction `value`, which the bundle wraps into the chain's wNative and sends to
     * `userAddress` before pulling `collateralAssets` and `loanAssets`. Only when the market's collateral or loan
     * token is the chain's wNative, and at most that token's pull. Omitted or zero sends no value.
     */
    readonly nativeAmount?: bigint;
  };
  /** Optional transaction metadata suffix. */
  readonly metadata?: Metadata;
}

/** @internal Data-only validated arguments for Lever. */
export type ParsedBlueLever = Omit<BlueLeverAction['args'], 'market' | 'reallocations'> & {
  readonly chainId: number;
  readonly marketParams: Readonly<InputMarketParams>;
  readonly bundle: Address;
  readonly swapData: Hex;
  readonly nativeAmount: bigint;
  readonly allocations: BlueAllocations['publicAllocations'];
};

// Refuses a reallocation leg whose `assets` or `penalty` is not a bigint.
function assertReallocationAmounts(
  requested: NonNullable<BlueLeverParams['args']['reallocations']>,
) {
  for (const leg of requested) {
    // Non-object and Vault V1-shaped legs are left to the shared shape check, which throws its typed error.
    if (typeof leg !== 'object' || leg === null || 'withdrawals' in leg || 'fee' in leg) {
      continue;
    }
    if (typeof leg.assets !== 'bigint') {
      throw new InvalidBigIntInputError('reallocation.assets', leg.assets);
    }
    if (typeof leg.penalty !== 'bigint') {
      throw new InvalidBigIntInputError('reallocation.penalty', leg.penalty);
    }
  }
}

/**
 * Encodes a ZeroExLeverageBundlesV1 Lever: pulls `collateralAssets` and `loanAssets` from the user,
 * executes the planned BluePublicAllocator reallocations, borrows `maxBorrowAssets` and buys at least
 * the quote's `buyAmount` (`minCollateralToBuy`) of collateral through 0x, all in one call to the chain's
 * registered bundle. The bundle also accepts a 0x SELL quote, but the SDK builds Lever from exact-output quotes only.
 *
 * With a positive `nativeAmount`, the transaction sends it as `value` and the bundle wraps it into the chain's
 * wNative (`wrappedNative`) and transfers it to the user before the pulls, so the user's wNative approval still
 * covers the whole pull. Without it, `value` is zero and `wrappedNative` the zero address.
 *
 * Every bound is computed, none is taken from the caller:
 * - `computeLeverLimits` takes the quote's `maxSellAmount` as the swap cap (0x already applied the
 *   slippage, and the Settler pulls that whole amount) and derives the borrow and `maxLtv` (the worst fill's LTV
 *   divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, at most `getSafeLtv(lltv) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)`,
 *   never `type(uint256).max`). It refuses a worst fill, with the
 *   debt accrued to the deadline, that fails Blue's mid-flow health check (`check: "health"`) or exceeds
 *   `getSafeLtv(lltv)` (`check: "maxLtv"`), refuses a worst swap price (`maxSwapIn` per `minCollateralToBuy`) more than
 *   `LEVERAGE_MAX_ORACLE_DEVIATION` (15%) above the market's oracle price (a lower price is never refused), and fixes the deadline one hour
 *   after the data block. The price is the data block's; until the deadline only the signed `maxLtv` and Blue's
 *   health check guard execution. The deviation compares `maxSwapIn` alone: reallocation penalties
 *   (`penaltyAssets`, at most 1% each) are paid on top.
 * - `penaltyAssets` is each reallocation's penalty rounded up, then summed, as the bundle checks it. A Lever
 *   that borrows nothing takes no reallocation, as the bundle reverts with `InconsistentBorrowInput` otherwise.
 *   `validateLeverageReallocations` refuses a reallocation to another market, through a route the
 *   allocator does not allow at the data block, above the 1% penalty ceiling, or reallocations
 *   that move more than the borrow. It does not check remaining caps or IRM compatibility, so pass
 *   only reallocations `VaultV2BlueReallocationData` planned for this borrow, as `MorphoBlue.lever`
 *   does.
 * - `validateZeroExQuote` decodes the swap against the market's tokens, the bundle and the swap cap. It does not
 *   check whether the swap's Settler is 0x's official one or paused; the bundle's `maxIn` bounds the swap.
 *
 * Each guard's typed error surfaces unchanged and nothing is encoded when one fails. The builder is
 * synchronous and pure: identical inputs give identical calldata.
 *
 * At most one ZeroExLeverageBundlesV1 call succeeds per transaction: bundles `9fc07a3` keeps its transient initiator
 * set until the transaction ends (L37, L50), so a second Lever, Delever or Close to the bundle in the same smart-account
 * batch or ERC-4337 bundle reverts with `Reentrancy`. Send each one in its own transaction.
 *
 * @param params - Lever encoding parameters.
 * @param params.market.chainId - Chain of the market and the bundle.
 * @param params.market.marketParams - Scoped Morpho Blue market parameters.
 * @param params.args.userAddress - Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself.
 * @param params.args.txOrigin - Optional sender of the outer onchain transaction (its `tx.origin`) when it is not
 *   `userAddress`, such as a Safe's executing owner or an ERC-4337 bundler. The quote must have been fetched with
 *   the same value. Defaults to `userAddress`.
 * @param params.args.leverageData - One-block leverage data from `MorphoBlue.getLeverageData`.
 * @param params.args.quote - Exact-output 0x quote for the collateral to buy.
 * @param params.args.slippage - Caller slippage, WAD-scaled, at most 10%.
 * @param params.args.swapFeePct - Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap
 *   input: a multiple of `1e12`, at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Paid in the loan token on the whole
 *   `maxSwapIn` the bundle approves (`floor(maxSwapIn * swapFeePct / WAD)`), and part of it, so every bound the action
 *   signs already includes it. The quote must have been fetched with the same fee. Zero or omitted: no fee.
 * @param params.args.swapFeeRecipient - Account the swap fee is paid to; required with a positive `swapFeePct`.
 * @param params.args.collateralAssets - Collateral the user deposits.
 * @param params.args.loanAssets - Loan assets the user deposits.
 * @param params.args.reallocations - Planner-built reallocations toward this market.
 * @param params.args.nativeAmount - Optional native token the bundle wraps into wNative before the pulls.
 * @param params.metadata - Optional transaction metadata.
 * @returns A deep-frozen `Readonly<Transaction<BlueLeverAction>>` calling
 *   `zeroExLeverageBundlesV1Lever` on the registered bundle.
 * @throws {MarketIdMismatchError} when `marketParams` or the position's market tuple does not hash to its
 *   cached id, or the leverage data position or its market tuple is for another market.
 * @throws {ChainIdMismatchError} when the leverage data was read on another chain.
 * @throws {AccrualPositionUserMismatchError} when the leverage data position belongs to another user.
 * @throws {InvalidBigIntInputError} when `collateralAssets`, `loanAssets`, `nativeAmount`, `slippage`,
 *   `quote.slippage`, or a reallocation's `assets` or `penalty` is not a bigint.
 * @throws {NegativeInputError} when an intent amount, the slippage or a reallocation penalty is negative.
 * @throws {InputExceedsMaxError} when an intent amount, a signed amount or the deadline exceeds `uint256`, when
 *   `loanAssets` exceeds the swap cap plus the penalty, when `nativeAmount` exceeds the pull of the wNative
 *   token, or when a reallocation exceeds its ABI bound.
 * @throws {ZeroExQuoteInvalidModeError} when the quote mode is unrecognized.
 * @throws {ZeroExQuoteTypeMismatchError} when the quote is exact input.
 * @throws {ZeroExQuoteRequiredError} when no quote is given.
 * @throws {LeverageQuoteSlippageMismatchError} when the quote was fetched with another slippage than `slippage`.
 * @throws {LeverageSlippageAboveLimitError} when `slippage` exceeds 10%.
 * @throws {LeverageWorstFillLtvError} when the worst fill fails Blue's health check or `maxLtv`.
 * @throws {LeverageOraclePriceDeviationError} when the quote's worst price is more than 15% above the market's
 *   oracle price.
 * @throws {LeverageOraclePriceUnavailableError} when the market's oracle price is unknown or zero.
 * @throws {NonPositiveInputError} when a quote amount, a reallocation amount or the deadline is not positive.
 * @throws {LeverageReallocationMarketMismatchError} when a reallocation targets another market.
 * @throws {LeverageReallocationNoFlowError} when the allocator does not allow a reallocation's route.
 * @throws {LeverageReallocationPenaltyAboveLimitError} when a reallocation's penalty rate exceeds 1%.
 * @throws {LeverageReallocationExceedsBorrowError} when the reallocations move more than the borrow, including any
 *   reallocation of a Lever that borrows nothing.
 * @throws {NativeAmountOnNonWNativeAssetError} when `nativeAmount` is positive and neither market token is the
 *   chain's wNative.
 * @throws {ChainWNativeMissingError} when `nativeAmount` is positive and the chain registers no wNative.
 * @throws {LeverageInsufficientLiquidityError} when the market's liquidity at the data block plus
 *   the reallocated assets cannot fund the borrow. Passing it does not make the Lever land: when
 *   `penaltyAssets` exceeds `loanAssets`, the bundle flash-loans the difference from Blue before it borrows, and
 *   the SDK does not check Blue's loan-token balance, so a Lever that pays a penalty can still revert onchain when
 *   Blue is short of cash.
 * @throws {InconsistentReallocationPenaltyError} when a reallocation's penalty is not its vault's.
 * @throws {ReallocationWithdrawalOnTargetMarketError} when a reallocation withdraws from the Lever's market.
 * @throws {ReallocationLoanTokenMismatchError} when a reallocation's source uses another loan token.
 * @throws {ZeroExQuoteAmountExceedsCapError} when the amount the quote's calldata lets Settler pull
 *   exceeds the swap cap.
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
 * @throws {ZeroExQuoteError} for any other quote mismatch documented on `validateZeroExQuote`.
 * @throws {LeverageUnsupportedChainError} when the chain has no usable leverage bundle.
 * @example
 * ```ts
 * import { blueLever, fetchZeroExQuote, leverageDeadline } from "@morpho-org/morpho-sdk";
 * import type { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
 * import type { BlueLeverageData } from "@morpho-org/morpho-sdk/entities";
 * import type { Address } from "viem";
 *
 * declare const chainId: number;
 * declare const marketParams: MarketParams;
 * declare const userAddress: Address;
 * declare const apiKey: string; // 0x API key
 * // From `await client.morpho.blue(marketParams, chainId).getLeverageData({ userAddress })`.
 * declare const leverageData: BlueLeverageData;
 * const quote = await fetchZeroExQuote({
 *   chainId,
 *   kind: "lever",
 *   marketParams,
 *   userAddress,
 *   amount: 2n * 10n ** 18n,
 *   slippage: 5_000_000_000_000_000n, // 0.5%, WAD-scaled (1e18 = 100%), not bps
 *   deadline: leverageDeadline(leverageData), // the deadline the Lever signs
 *   apiKey,
 * });
 * const tx = blueLever({
 *   market: { chainId, marketParams },
 *   args: {
 *     userAddress,
 *     leverageData,
 *     quote,
 *     slippage: 5_000_000_000_000_000n,
 *     collateralAssets: 10n ** 18n,
 *     loanAssets: 0n,
 *   },
 * });
 * // tx.to is the registered ZeroExLeverageBundlesV1; tx.action.args.maxBorrowAssets is the borrow.
 * ```
 */
export const blueLever = (params: BlueLeverParams): Readonly<Transaction<BlueLeverAction>> =>
  encodeBlueLever(parseBlueLever(params), params.metadata);

/** @internal Validates the quote, bounds, and resolved allocations. */
export function parseBlueLever(params: BlueLeverParams): ParsedBlueLever {
  const {
    market: { chainId, marketParams },
    args: { userAddress, leverageData, quote, slippage, collateralAssets, loanAssets },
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
  // Checked before the quote's slippage, so a requote advice never names a slippage the quote fetch refuses.
  validateLeverSlippage(slippage);
  if (quote == null) {
    throw new ZeroExQuoteRequiredError({ operation: 'lever' });
  }
  validateLeverageQuoteSlippage({
    operation: 'lever',
    slippage,
    quoteSlippage: quote.slippage,
  });
  validateLeverageIntentAmount('collateralAssets', collateralAssets);
  validateLeverageIntentAmount('loanAssets', loanAssets);
  const bundle = getZeroExLeverageBundle(chainId);
  const nativeFunding = validateLeverNativeAmount({
    ...params.args,
    chainId,
    marketParams,
  });

  const requested = params.args.reallocations ?? [];
  // The penalty below is computed before validateLeverageReallocations, so refuse non-bigint legs first.
  assertReallocationAmounts(requested);
  const { publicAllocations: reallocations } = parseBlueAllocations(requested, {
    marketParams: parseBlueMarket(marketParams),
    maxPenalty: MAX_REALLOCATION_PENALTY,
  });
  const limits = computeLeverLimits({
    intent: { collateralAssets, loanAssets },
    quote,
    slippage,
    leverageData,
    penaltyAssets: computeLeveragePenaltyAssets(reallocations),
  });
  validateLeverageReallocations({
    reallocations,
    marketParams,
    allocator: leverageData.reallocationData,
    maxBorrowAssets: limits.maxBorrowAssets,
  });
  const reallocatedAssets = reallocations.reduce((total, { assets }) => total + assets, 0n);
  const { liquidity } = leverageData.position.market;
  if (liquidity + reallocatedAssets < limits.maxBorrowAssets) {
    throw new LeverageInsufficientLiquidityError({
      liquidity,
      reallocatedAssets,
      maxBorrowAssets: limits.maxBorrowAssets,
    });
  }
  const swap = validateZeroExQuote({
    quote,
    kind: 'lever',
    chainId,
    marketParams,
    userAddress,
    txOrigin: params.args.txOrigin,
    swapFeePct: params.args.swapFeePct,
    swapFeeRecipient: params.args.swapFeeRecipient,
    maxSwapInput: limits.maxSwapIn,
    deadline: limits.deadline,
  });

  return {
    chainId,
    marketParams: parseBlueMarket(marketParams),
    onBehalf: userAddress,
    bundle,
    collateralAssets,
    loanAssets,
    minCollateralToBuy: limits.minCollateralToBuy,
    maxBorrowAssets: limits.maxBorrowAssets,
    maxSwapIn: limits.maxSwapIn,
    maxLtv: limits.maxLtv,
    allocations: reallocations,
    penaltyAssets: limits.penaltyAssets,
    nativeAmount: nativeFunding.value,
    swapData: swap.swapData,
    settler: swap.settler,
    ...leverageActionSwapFee(swap),
    oracleDeviation: { status: 'measured', ...limits.oracleDeviation },
    deadline: limits.deadline,
    block: {
      number: leverageData.block.number,
      timestamp: leverageData.block.timestamp,
    },
  };
}

/** @internal Encodes the validated Lever recipe without the leverage snapshot or quote. */
export function encodeBlueLever(
  params: ParsedBlueLever,
  metadata?: Metadata,
): Readonly<Transaction<BlueLeverAction>> {
  const { chainId, bundle, swapData, marketParams, allocations, nativeAmount, ...args } = params;
  const registered = getZeroExLeverageBundle(chainId);
  if (!isAddressEqual(bundle, registered)) {
    throw new ZeroExQuoteTakerMismatchError({ expected: registered, actual: bundle });
  }
  const { wrappedNative, value } = validateLeverNativeAmount({
    chainId,
    marketParams,
    ...args,
    nativeAmount,
  });
  const transaction = {
    to: bundle,
    value,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: 'zeroExLeverageBundlesV1Lever',
      args: [
        marketParams,
        args.collateralAssets,
        args.loanAssets,
        args.minCollateralToBuy,
        args.maxBorrowAssets,
        swapData,
        args.maxLtv,
        allocations,
        args.penaltyAssets,
        args.deadline,
        wrappedNative,
      ],
    }),
  };

  return deepFreeze({
    ...(metadata == null ? transaction : addTransactionMetadata(transaction, metadata)),
    action: {
      type: 'blueLever',
      args: {
        ...structuredClone(args),
        market: MarketUtils.getMarketId(marketParams),
        reallocations: allocations.length,
      },
    },
  });
}
