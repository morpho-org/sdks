import {
  type AccrualPosition,
  getChainAddresses,
  type InputMarketParams,
  type Market,
  type MarketId,
  type MarketParams,
  MarketUtils,
  MathLib,
  ORACLE_PRICE_SCALE,
} from '@morpho-org/blue-sdk';
import {
  type Market as MidnightMarket,
  type MarketInput as MidnightMarketInput,
  MarketUtils as MidnightMarketUtils,
} from '@morpho-org/midnight-sdk';
import { isDefined, isHexEqual } from '@morpho-org/morpho-ts';
import { type Address, isAddress, isAddressEqual, maxUint128, maxUint256, zeroAddress } from 'viem';

import {
  AccrualPositionUserMismatchError,
  AddressMismatchError,
  BorrowExceedsSafeLtvError,
  ChainIdMismatchError,
  ChainWNativeMissingError,
  ExcessiveSlippageToleranceError,
  InconsistentReallocationPenaltyError,
  InputExceedsMaxError,
  InsufficientBlueLiquidityError,
  InvalidBigIntInputError,
  InvalidMidnightNativeAmountTypeError,
  InvalidReallocationAddressError,
  InvalidReallocationSourceTypeError,
  InvalidVaultV2BlueReallocationShapeError,
  MarketIdMismatchError,
  MidnightBorrowTooCloseToMaturityError,
  type MidnightCollateralTransfer,
  type MidnightRepay,
  MidnightRepayExceedsDebtError,
  MidnightTakeTargetUnreachableError,
  MissingClientPropertyError,
  MissingMarketPriceError,
  NativeAmountOnNonWNativeAssetError,
  NativeAmountOnNonWNativeVaultError,
  NegativeInputError,
  NonPositiveInputError,
  ReallocationWithdrawalOnTargetMarketError,
  ReferralFeePctExceededError,
  ReferralFeeRecipientMissingError,
  RepayExceedsDebtError,
  RepaySharesExceedDebtError,
  type VaultV2BlueReallocation,
  WithdrawExceedsCollateralError,
  WithdrawExceedsSupplyError,
  WithdrawMakesPositionUnhealthyError,
  WithdrawSharesExceedSupplyError,
} from '../types/index.js';
import { computeMidnightPostWithdrawalCollateral } from './computeMidnightPostWithdrawalCollateral.js';
import {
  MAX_SLIPPAGE_TOLERANCE,
  MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY,
  VAULT_DEPOSIT_MAX_DEADLINE_SECONDS,
} from './constant.js';
import { getExecutionMaxLtv, getLtv, getSafeLtv } from './ltv.js';
import { resolveMaxPenalty } from './reallocationPenalty.js';
import { validateMidnightAddress } from './validateMidnightAccount.js';
import { validateMidnightReferralFeeCap } from './validateMidnightBounds.js';

/**
 * Rejects a reference time that is not a bigint, so a serialized timestamp fails with a typed
 * error before any deadline arithmetic.
 * @param now - Handle creation or plan preparation timestamp in Unix seconds.
 * @returns Nothing when `now` is a bigint.
 * @throws {InvalidBigIntInputError} when `now` is not a bigint.
 * @internal
 */
export function validateReferenceTime(now: bigint): void {
  if (typeof now !== 'bigint') {
    throw new InvalidBigIntInputError('now', now);
  }
}

/**
 * Rejects vault deposit accrual beyond seven days after the reference time.
 * @param deadline - Execution deadline in Unix seconds.
 * @param params - Reference time and public input field for validation errors.
 * @param params.now - Handle creation or plan preparation timestamp in Unix seconds.
 * @param params.field - Public input field to identify in validation errors.
 * @returns Nothing when the deadline is within the maximum window.
 * @throws {InvalidBigIntInputError} when `now` is not a bigint.
 * @throws {InputExceedsMaxError} when the deadline exceeds the seven-day window.
 * @internal
 */
export function validateVaultDepositDeadline(
  deadline: bigint,
  { now, field = 'deadline' }: { now: bigint; field?: 'deadline' | 'expiresAt' },
): void {
  // Reject a non-bigint clock so the window sum below cannot become string concatenation.
  validateReferenceTime(now);
  const max = now + VAULT_DEPOSIT_MAX_DEADLINE_SECONDS;
  if (deadline > max) {
    throw new InputExceedsMaxError({ field, value: deadline, max });
  }
}

/** @internal */
const compareMarketIds = (idA: MarketId, idB: MarketId) => {
  const normalizedIdA = idA.toLowerCase();
  const normalizedIdB = idB.toLowerCase();

  if (normalizedIdA > normalizedIdB) {
    return 1;
  }
  if (normalizedIdA < normalizedIdB) {
    return -1;
  }
  return 0;
};

/**
 * Rejects a `bigint` field that falls outside the unsigned 256-bit ABI range so a direct caller
 * gets the SDK's typed error instead of viem's `IntegerOutOfRangeError` at encode time. `maxUint256`
 * stays valid — it is the accepted `maxLtv` / full-repay `repayShares` sentinel.
 *
 * @param field - Field name surfaced in the thrown error.
 * @param value - Candidate value; must be in `[0, maxUint256]`.
 * @returns Nothing when `value` is within range.
 * @throws {NegativeInputError} when `value` is negative.
 * @throws {InputExceedsMaxError} when `value` exceeds `maxUint256`.
 * @internal
 */
export const validateUint256Field = (field: string, value: bigint): void => {
  if (value < 0n) {
    throw new NegativeInputError(field, value);
  }
  if (value > maxUint256) {
    throw new InputExceedsMaxError({ field, value, max: maxUint256 });
  }
};

/**
 * Rejects market params whose cached `id` does not hash from their five tuple fields, so a
 * hand-built or mutated object cannot make the SDK describe one market while calldata targets another.
 *
 * @param marketParams - Market params whose `id` must equal the id derived from the tuple.
 * @returns Nothing when `marketParams.id` matches the derived id.
 * @throws {MarketIdMismatchError} when `marketParams.id` differs from the derived id.
 * @internal
 */
export const validateMarketParamsId = (
  marketParams: InputMarketParams & Pick<MarketParams, 'id'>,
): void => {
  const derivedId = MarketUtils.getMarketId(marketParams);
  if (marketParams.id !== derivedId) {
    throw new MarketIdMismatchError(marketParams.id, derivedId);
  }
};

/**
 * Rejects a deadline that no periphery can honour: the contracts read `0` as "unset" and the ABI
 * slot is a `uint256`. Callers that also need the deadline to be in the future layer their own
 * `ExpiredDeadlineError` on top — this check stays clock-free so transaction builders can use it.
 *
 * @param deadline - Candidate deadline, in seconds.
 * @returns Nothing when `deadline` is a positive `uint256`.
 * @throws {NonPositiveInputError} when `deadline` is not positive.
 * @throws {InputExceedsMaxError} when `deadline` exceeds `maxUint256`.
 * @internal
 */
export const validateDeadline = (deadline: bigint): void => {
  if (deadline <= 0n) {
    throw new NonPositiveInputError('deadline', deadline);
  }
  validateUint256Field('deadline', deadline);
};

/**
 * Validates an optional referral fee and returns the pair every referral-fee-bearing periphery
 * encodes. The SDK caps the fee at 10% even though the peripheries accept fees below WAD.
 *
 * @param params - Referral fee inputs.
 * @param params.referralFeePct - Optional WAD-scaled fee share, at most 10%. Defaults to `0n`.
 * @param params.referralFeeRecipient - Optional fee recipient. Defaults to the zero address, which
 *   is only valid alongside a zero `referralFeePct`.
 * @returns The normalized `{ referralFeePct, referralFeeRecipient }` pair.
 * @throws {NegativeInputError} when `referralFeePct` is negative.
 * @throws {ReferralFeePctExceededError} when `referralFeePct` is not below WAD (the contracts reject
 *   it with `PctExceeded`); it extends `InputExceedsMaxError`, preserving that pattern-match.
 * @throws {ReferralFeeRecipientMissingError} when a positive `referralFeePct` has no recipient.
 * @throws {MidnightReferralFeePctExceededError} when the fee is above 10% but below WAD.
 * @internal
 */
export const validateReferralFee = (params: {
  readonly referralFeePct?: bigint;
  readonly referralFeeRecipient?: Address;
}): {
  readonly referralFeePct: bigint;
  readonly referralFeeRecipient: Address;
} => {
  const referralFeePct = params.referralFeePct ?? 0n;
  if (referralFeePct < 0n) {
    throw new NegativeInputError('referralFeePct', referralFeePct);
  }
  if (referralFeePct >= MathLib.WAD) {
    throw new ReferralFeePctExceededError(referralFeePct);
  }
  if (
    referralFeePct > 0n &&
    (params.referralFeeRecipient == null ||
      isAddressEqual(params.referralFeeRecipient, zeroAddress))
  ) {
    throw new ReferralFeeRecipientMissingError();
  }
  // Enforce the SDK cap after validating the recipient, as in Midnight.
  validateMidnightReferralFeeCap(referralFeePct);
  return {
    referralFeePct,
    referralFeeRecipient: params.referralFeeRecipient ?? zeroAddress,
  };
};

/**
 * Validates that a raw or hydrated Midnight market belongs to the expected chain.
 *
 * @param market - Midnight market params or hydrated market state.
 * @param chainId - Expected EIP-155 chain id.
 * @returns Nothing when the market belongs to `chainId`.
 * @throws {ChainIdMismatchError} when the market belongs to another chain.
 * @example
 * ```ts
 * import { validateMidnightMarketChainId } from "@morpho-org/morpho-sdk";
 * import type { MarketInput } from "@morpho-org/morpho-sdk/midnight/entities";
 * import { base } from "viem/chains";
 *
 * declare const market: MarketInput; // Midnight market params or hydrated market state.
 * validateMidnightMarketChainId(market, base.id);
 * ```
 */
export const validateMidnightMarketChainId = (
  market: MidnightMarketInput,
  chainId: number,
): void => {
  const marketParams = 'params' in market ? market.params : market;
  validateChainId(Number(marketParams.chainId), chainId);
};

/**
 * Asserts that the client has a connected account AND that it matches
 * the provided user address.
 *
 * Used at `sign()` time by the shared `signAndVerifyTypedData` helper (which
 * backs the permit, Permit2, and Blue authorization signature flows) and by `encodeVaultSharesPermit`, to enforce builder =
 * signer: the signing flow is
 * the only path where an account/address mismatch is a real security concern
 * (rather than just an integrator footgun).
 *
 * Transaction builders no longer call this helper — callers are
 * responsible for keeping `userAddress` aligned with the signing account
 * at the builder layer.
 *
 * @param clientAccountAddress - The client's account address; if undefined,
 *   `MissingClientPropertyError` is thrown.
 * @param userAddress - The user address provided by the caller.
 * @returns Nothing; narrows `clientAccountAddress` to a defined `Address` when
 *   it is present and equal to `userAddress`.
 * @throws {MissingClientPropertyError} when the client has no connected account.
 * @throws {AddressMismatchError} when the client account differs from
 *   `userAddress`.
 * @example
 * ```ts
 * import type { Address, WalletClient } from "viem";
 * import { validateUserAddress } from "@morpho-org/morpho-sdk";
 *
 * declare const walletClient: WalletClient;
 * declare const userAddress: Address;
 *
 * // Inside a `sign()` flow, before producing a typed-data signature:
 * validateUserAddress(walletClient.account?.address, userAddress);
 * // Passes when the connected account equals the expected signer;
 * // throws if the wallet has no account or signs for a different address.
 * ```
 */
export function validateUserAddress(
  clientAccountAddress: Address | undefined,
  userAddress: Address,
): asserts clientAccountAddress is Address {
  if (clientAccountAddress === undefined) {
    throw new MissingClientPropertyError('account');
  }
  if (!isAddressEqual(clientAccountAddress, userAddress)) {
    throw new AddressMismatchError(clientAccountAddress, userAddress);
  }
}

/**
 * Validates that the accrual position belongs to the expected market and user.
 *
 * @param params - Validation parameters.
 * @param params.positionData - Position whose `marketId` and `user` are checked.
 * @param params.expectedMarketId - The market ID the position must belong to.
 * @param params.expectedUser - The user address the position must belong to.
 * @returns Nothing when `positionData` belongs to the expected market and user.
 * @throws {MarketIdMismatchError} when the position's market ID differs from `expectedMarketId`.
 * @throws {AccrualPositionUserMismatchError} when the position's user address differs from
 *   `expectedUser`.
 * @example
 * ```ts
 * import type { AccrualPosition } from "@morpho-org/morpho-sdk/blue/entities";
 * import type { MarketId } from "@morpho-org/morpho-sdk/blue/types";
 * import { validateAccrualPosition } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * export function assertPositionOwner(
 *   positionData: AccrualPosition,
 *   expectedMarketId: MarketId,
 *   expectedUser: Address,
 * ): void {
 *   validateAccrualPosition({
 *     positionData,
 *     expectedMarketId,
 *     expectedUser,
 *   });
 * }
 * ```
 */
export const validateAccrualPosition = (params: {
  positionData: AccrualPosition;
  expectedMarketId: MarketId;
  expectedUser: Address;
}): void => {
  const { positionData, expectedMarketId, expectedUser } = params;
  if (positionData.marketId !== expectedMarketId) {
    throw new MarketIdMismatchError(positionData.marketId, expectedMarketId);
  }
  if (!isAddressEqual(positionData.user, expectedUser)) {
    throw new AccrualPositionUserMismatchError(positionData.user, expectedUser);
  }
};

/**
 * Computes the total debt supported by post-operation Midnight collateral at each collateral's
 * `getSafeLtv(lltv)`.
 * Mirrors Midnight's `isHealthy` formula in `Midnight.sol`, summing
 * `collateral.mulDivDown(price, ORACLE_PRICE_SCALE).mulDivDown(lltv, WAD)` across indexes with each
 * LLTV reduced by the relative `DEFAULT_LLTV_BUFFER`.
 *
 * @param params - Market, collateral amounts, and oracle prices.
 * @param params.market - Hydrated Midnight market containing each collateral's LLTV.
 * @param params.collateral - Post-operation collateral balances by market index.
 * @param params.collateralPrices - Oracle prices by index, scaled by `ORACLE_PRICE_SCALE`.
 * @returns Maximum safe debt in Midnight units.
 * @throws {UnknownCollateralIndexError} when a held collateral index is not configured.
 * @throws {MissingMarketPriceError} when a held collateral index has no supplied price.
 * @example
 * ```ts
 * import { ORACLE_PRICE_SCALE } from "@morpho-org/blue-sdk";
 * import {
 *   getMidnightMaxSafeDebt,
 *   morphoViemExtension,
 * } from "@morpho-org/morpho-sdk";
 * import { createPublicClient, http, type Hex } from "viem";
 * import { base } from "viem/chains";
 *
 * const client = createPublicClient({ chain: base, transport: http() })
 *   .extend(morphoViemExtension());
 * const midnight = client.morpho.midnight(base.id);
 *
 * const getMarketMaxSafeDebt = async (marketId: Hex) => {
 *   const market = await midnight.getMarketData(marketId);
 *   const maxSafeDebt = getMidnightMaxSafeDebt({
 *     market,
 *     collateral: [1_000_000n],
 *     collateralPrices: [ORACLE_PRICE_SCALE],
 *   });
 *   // maxSafeDebt: debt units supported at getSafeLtv(lltv)
 *   return maxSafeDebt;
 * };
 * ```
 */
export const getMidnightMaxSafeDebt = (params: {
  readonly market: MidnightMarket;
  readonly collateral: readonly bigint[];
  readonly collateralPrices: readonly bigint[];
}): bigint => {
  let maxSafeDebt = 0n;
  for (let index = 0; index < params.collateral.length; index += 1) {
    const amount = params.collateral[index] ?? 0n;
    if (amount === 0n) {
      continue;
    }

    const collateral = MidnightMarketUtils.getCollateralByIndex(
      params.market.params,
      BigInt(index),
    );
    const price = params.collateralPrices[index];
    if (price === undefined) {
      throw new MissingMarketPriceError(params.market.id);
    }

    const collateralValue = MathLib.mulDivDown(amount, price, ORACLE_PRICE_SCALE);
    maxSafeDebt += MathLib.mulDivDown(collateralValue, getSafeLtv(collateral.lltv), MathLib.WAD);
  }

  return maxSafeDebt;
};

/**
 * @internal Rejects a Midnight borrow whose post-borrow debt exceeds the collateral's capacity at
 * `getSafeLtv(lltv)`, with the same check and error as the entity borrow flows.
 * Used by TransactionPlan preparers; the entity keeps its inline check.
 */
export const validateMidnightBorrowHealth = (params: {
  readonly market: MidnightMarket;
  readonly collateral: readonly bigint[];
  readonly collateralPrices: readonly bigint[];
  readonly debt: bigint;
  readonly borrowUnits: bigint;
}): void => {
  const postDebt = params.debt + params.borrowUnits;
  if (postDebt <= 0n) {
    return;
  }
  const maxSafeDebt = getMidnightMaxSafeDebt(params);
  if (postDebt > maxSafeDebt) {
    throw new BorrowExceedsSafeLtvError(
      params.borrowUnits,
      MathLib.zeroFloorSub(maxSafeDebt, params.debt),
    );
  }
};

/**
 * @internal Rejects a Midnight borrow that could execute less than
 * `MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY` before the market's maturity, when unpaid debt becomes
 * liquidatable. The sell is not reduce-only, so any units beyond the credit left at execution open
 * debt; credit covering the target when the borrow is prepared does not exempt it. Once `now` is
 * past maturity the protocol rejects new debt, so the check does not apply, matching the
 * post-maturity credit cap in `validateMidnightTakeFeasibility`.
 * Used by the entity and TransactionPlan borrow flows.
 */
export const validateMidnightBorrowMaturity = (params: {
  readonly marketData: MidnightMarket;
  readonly now: bigint;
  readonly deadline: bigint;
}): void => {
  const { maturity } = params.marketData.params;
  if (params.now > maturity) {
    return;
  }
  const latestDeadline = maturity - MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY;
  if (params.deadline > latestDeadline) {
    throw new MidnightBorrowTooCloseToMaturityError({
      deadline: params.deadline,
      maturity,
      latestDeadline,
    });
  }
};

/**
 * @internal Rejects a Midnight collateral withdrawal whose post-operation debt exceeds the remaining
 * collateral's capacity at `getSafeLtv(lltv)`, with the same check and error as the
 * entity withdraw and repay-withdraw flows. Used by TransactionPlan preparers; the entity keeps its
 * inline checks.
 */
export const validateMidnightWithdrawHealth = (params: {
  readonly market: MidnightMarket;
  readonly collateral: readonly bigint[];
  readonly collateralPrices: readonly bigint[];
  readonly debt: bigint;
  readonly withdrawAmount: bigint;
}): void => {
  if (params.debt <= 0n) {
    return;
  }
  const maxSafeDebt = getMidnightMaxSafeDebt(params);
  if (params.debt > maxSafeDebt) {
    throw new WithdrawMakesPositionUnhealthyError({
      withdrawAmount: params.withdrawAmount,
      borrowAssets: params.debt,
      maxSafeBorrow: maxSafeDebt,
    });
  }
};

/**
 * @internal Checks a direct Midnight repayment and collateral withdrawal against the position
 * snapshot, in order: each withdrawal against the remaining collateral, an exact repayment against
 * the debt, a full repayment cap against the debt, then the remaining debt against the remaining
 * collateral's buffered capacity when collateral is withdrawn. Matches the entity
 * `repayWithdrawCollateral` checks; used by TransactionPlan preparers, while the entity keeps its
 * inline checks. Callers parse the withdrawals first.
 * @throws {WithdrawExceedsCollateralError} If a withdrawal exceeds the remaining collateral.
 * @throws {MidnightRepayExceedsDebtError} If an exact repayment exceeds the debt.
 * @throws {MidnightTakeTargetUnreachableError} If a full repayment cap is below the debt.
 * @throws {MissingMarketPriceError} If remaining collateral has no price for the health check.
 * @throws {WithdrawMakesPositionUnhealthyError} If the remaining debt exceeds buffered capacity.
 */
export const validateMidnightRepayWithdrawCollateralPosition = (params: {
  readonly marketData: MidnightMarket;
  readonly positionData: {
    readonly collateral: readonly bigint[];
    readonly debt: bigint;
  };
  readonly collateralPrices: readonly bigint[];
  readonly repay: MidnightRepay;
  readonly collateralWithdrawals: readonly MidnightCollateralTransfer[];
}): void => {
  const { marketData, positionData, repay, collateralWithdrawals } = params;
  const { debt } = positionData;
  const { postCollateral, withdrawAmount } = computeMidnightPostWithdrawalCollateral({
    market: marketData.params,
    marketId: marketData.id,
    collateral: positionData.collateral,
    withdrawals: collateralWithdrawals,
  });
  // The bundle must fill the whole assets target and the direct repay is capped at the debt, so a repay above it reverts `OutOfOffers()`.
  if (repay.type === 'assets' && repay.assets > debt) {
    throw new MidnightRepayExceedsDebtError({
      field: 'repay.assets',
      value: repay.assets,
      debt,
    });
  }
  if (repay.type === 'full' && repay.maxBuyerAssets < debt) {
    throw new MidnightTakeTargetUnreachableError({
      field: 'repay.maxBuyerAssets',
      value: repay.maxBuyerAssets,
      limit: debt,
    });
  }
  if (collateralWithdrawals.length === 0) {
    return;
  }
  validateMidnightWithdrawHealth({
    market: marketData,
    collateral: postCollateral,
    collateralPrices: params.collateralPrices,
    debt: repay.type === 'assets' && debt > repay.assets ? debt - repay.assets : 0n,
    withdrawAmount,
  });
};

/**
 * Validates that the resulting position stays within the safe LTV threshold
 * (LLTV minus buffer) after supplying additional collateral and borrowing.
 *
 * @param params - Validation parameters.
 * @param params.positionData - Position snapshot; its `collateral`, `borrowAssets` and
 *   `market.price` are the pre-operation state.
 * @param params.additionalCollateral - Amount of collateral being added, in collateral token base units.
 * @param params.borrowAmount - Amount being borrowed, in loan token base units.
 * @param params.marketId - The market identifier (for error messages).
 * @param params.lltv - The market's liquidation LTV, scaled by WAD.
 * @returns Nothing when the debt after borrowing, including the rounding allowance, is within the
 *   safe limit after adding collateral.
 * @throws {MissingMarketPriceError} when `positionData.market.price` is unset or zero.
 * @throws {BorrowExceedsSafeLtvError} when `positionData.borrowAssets + borrowAmount + 1n` exceeds
 *   the safe limit after adding collateral at `getSafeLtv(lltv)`.
 * @example
 * ```ts
 * import type { AccrualPosition } from "@morpho-org/morpho-sdk/blue/entities";
 * import type { MarketId } from "@morpho-org/morpho-sdk/blue/types";
 * import { validatePositionHealth } from "@morpho-org/morpho-sdk";
 *
 * export function assertSafeBorrow(
 *   positionData: AccrualPosition,
 *   additionalCollateral: bigint,
 *   borrowAmount: bigint,
 *   marketId: MarketId,
 *   lltv: bigint,
 * ): void {
 *   validatePositionHealth({
 *     positionData,
 *     additionalCollateral,
 *     borrowAmount,
 *     marketId,
 *     lltv,
 *   });
 * }
 * ```
 */
export const validatePositionHealth = (params: {
  positionData: AccrualPosition;
  additionalCollateral: bigint;
  borrowAmount: bigint;
  marketId: MarketId;
  lltv: bigint;
}): void => {
  // Only the typed errors matter here; Blue writes take the signed bound from getPositionHealthMaxLtv.
  getPositionHealthMaxLtv(params);
};

/**
 * @internal Runs the {@link validatePositionHealth} checks and returns the `maxLtv` to sign, from
 * {@link getExecutionMaxLtv}: the LTV after the operation, including the rounding allowance, divided
 * by `1 − DEFAULT_EXECUTION_LTV_BUFFER`, at most `getSafeLtv(lltv) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)`. With `unboundedDeadline` (a deadline past the 365-day health
 * horizon), debt has no horizon to accrue to, so the signed LTV is `getSafeLtv(lltv)` itself.
 */
export const getPositionHealthMaxLtv = (params: {
  readonly positionData: AccrualPosition;
  readonly additionalCollateral: bigint;
  readonly borrowAmount: bigint;
  readonly marketId: MarketId;
  readonly lltv: bigint;
  readonly unboundedDeadline?: boolean;
}): bigint => {
  const { positionData, additionalCollateral, borrowAmount, marketId, lltv, unboundedDeadline } =
    params;
  const { price } = positionData.market;

  if (!price) {
    throw new MissingMarketPriceError(marketId);
  }

  const totalCollateralAfter = positionData.collateral + additionalCollateral;
  const collateralValueAfter = MathLib.mulDivDown(totalCollateralAfter, price, ORACLE_PRICE_SCALE);

  const safeLtv = getSafeLtv(lltv);
  const maxSafeBorrowAfter = MathLib.wMulDown(collateralValueAfter, safeLtv);

  const totalBorrowAfter = positionData.borrowAssets + borrowAmount + 1n; // +1 to account for share-to-asset rounding (happens when the borrow amount doesn't divide evenly into shares)

  if (totalBorrowAfter > maxSafeBorrowAfter) {
    const maxSafeAdditionalBorrow = MathLib.zeroFloorSub(
      maxSafeBorrowAfter,
      positionData.borrowAssets,
    );
    throw new BorrowExceedsSafeLtvError(borrowAmount, maxSafeAdditionalBorrow);
  }

  return getExecutionMaxLtv({
    ltv: unboundedDeadline
      ? safeLtv
      : getLtv({
          borrowAssets: totalBorrowAfter,
          collateral: totalCollateralAfter,
          price,
        }),
    cap: safeLtv,
  });
};

/**
 * Validates that the viem client chain ID matches the expected chain ID.
 *
 * @param clientChainId - Chain ID reported by the viem client (may be undefined).
 * @param expectedChainId - Chain ID expected by the entity or action.
 * @returns Nothing when `clientChainId` matches `expectedChainId`.
 * @throws {ChainIdMismatchError} when `clientChainId` is undefined or differs from
 *   `expectedChainId`.
 * @example
 * ```ts
 * import { validateChainId } from "@morpho-org/morpho-sdk";
 *
 * validateChainId(8453, 8453);
 * ```
 */
export const validateChainId = (
  clientChainId: number | undefined,
  expectedChainId: number,
): void => {
  if (clientChainId !== expectedChainId) {
    throw new ChainIdMismatchError(clientChainId, expectedChainId);
  }
};

/**
 * Validates that the given asset is the chain's wrapped native token.
 * Used by any action that may receive `nativeAmount` — the SDK wraps native
 * into wNative, so the target asset must be wNative for the action to succeed.
 *
 * @param chainId - The chain to look up wNative on.
 * @param asset - The asset address to check (collateral, loan, vault asset…).
 * @returns Nothing when `asset` is the chain's configured wrapped native token.
 * @throws {UnsupportedChainIdError} when `chainId` has no address registry.
 * @throws {ChainWNativeMissingError} when wNative is not configured for the chain.
 * @throws {NativeAmountOnNonWNativeAssetError} when the asset is not wNative.
 * @example
 * ```ts
 * import { getChainAddress } from "@morpho-org/morpho-sdk/addresses";
 * import { validateNativeAsset } from "@morpho-org/morpho-sdk";
 *
 * const wNative = getChainAddress(8453, "wNative");
 * validateNativeAsset(8453, wNative);
 * ```
 */
export const validateNativeAsset = (chainId: number, asset: Address): void => {
  const { wNative } = getChainAddresses(chainId);
  if (!isDefined(wNative)) {
    throw new ChainWNativeMissingError(chainId);
  }
  if (!isAddressEqual(asset, wNative)) {
    throw new NativeAmountOnNonWNativeAssetError(asset, wNative);
  }
};

/**
 * Validates native ETH funding against the wNative tokens pulled by a MidnightBundlesV2 action.
 *
 * @param params.chainId - Chain used to resolve wNative.
 * @param params.nativeAmount - Optional native ETH in wei sent as `value`; the bundle wraps it into the
 *   chain's wNative and transfers it to `msg.sender` before pulling. It may cover part or all of the
 *   maximum wNative amount this call can pull, but not more. Any wrapped native not pulled stays in
 *   the sender's wallet as wNative. The wNative approval to `MidnightBundlesV2` is still required
 *   for the full pulled amount.
 * @param params.pulls - Token pulls performed by the bundle action.
 * @returns The transaction `value` and the `wrappedNative` contract argument.
 * @throws {InvalidMidnightNativeAmountTypeError} when `nativeAmount` is supplied as a non-bigint.
 * @throws {NegativeInputError} when `nativeAmount` is negative.
 * @throws {ChainWNativeMissingError} when wNative is not configured for the chain.
 * @throws {MidnightCalldataEncodingError} when a pulled `token` is not a 20-byte hex address.
 * @throws {NativeAmountOnNonWNativeAssetError} when pulls are non-empty and none use wNative.
 * @throws {InputExceedsMaxError} when `nativeAmount` exceeds the maximum wNative pull, including
 *   when the call pulls none.
 * @example
 * ```ts
 * import { getChainAddress } from "@morpho-org/morpho-ts";
 * import { validateMidnightNativeAmount } from "@morpho-org/morpho-sdk";
 *
 * const wNative = getChainAddress(8453, "wNative");
 * const funding = validateMidnightNativeAmount({
 *   chainId: 8453,
 *   nativeAmount: 1_000n,
 *   pulls: [{ token: wNative, assets: 2_000n }],
 * });
 * funding.value; // 1_000n
 * funding.wrappedNative; // wNative
 * ```
 */
export const validateMidnightNativeAmount = (params: {
  readonly chainId: number;
  readonly nativeAmount?: bigint;
  readonly pulls: readonly {
    readonly token: Address;
    readonly assets: bigint;
  }[];
}): { value: bigint; wrappedNative: Address } => {
  const { nativeAmount, chainId, pulls } = params;
  if (nativeAmount === undefined || nativeAmount === 0n) {
    return { value: 0n, wrappedNative: zeroAddress };
  }
  if (typeof nativeAmount !== 'bigint') {
    throw new InvalidMidnightNativeAmountTypeError(nativeAmount);
  }
  if (nativeAmount < 0n) {
    throw new NegativeInputError('nativeAmount', nativeAmount);
  }

  const { wNative } = getChainAddresses(chainId);
  if (!isDefined(wNative)) {
    throw new ChainWNativeMissingError(chainId);
  }
  // Reject a malformed address before viem compares it with wNative.
  for (const pull of pulls) {
    validateMidnightAddress('token', pull.token);
  }

  const wNativePulled = pulls.reduce(
    (total, pull) => (isAddressEqual(pull.token, wNative) ? total + pull.assets : total),
    0n,
  );
  const firstPull = pulls[0];
  if (firstPull && !pulls.some((pull) => isAddressEqual(pull.token, wNative))) {
    throw new NativeAmountOnNonWNativeAssetError(firstPull.token, wNative);
  }
  if (nativeAmount > wNativePulled) {
    throw new InputExceedsMaxError({
      field: 'nativeAmount',
      value: nativeAmount,
      max: wNativePulled,
    });
  }

  return { value: nativeAmount, wrappedNative: wNative };
};

/** @internal Validates native funding against a vault's wrapped-native asset. */
export const validateNativeVaultAsset = (chainId: number, vaultAsset: Address): void => {
  const { wNative } = getChainAddresses(chainId);
  if (!isDefined(wNative)) {
    throw new ChainWNativeMissingError(chainId);
  }
  if (!isAddressEqual(vaultAsset, wNative)) {
    throw new NativeAmountOnNonWNativeVaultError(vaultAsset, wNative);
  }
};

/**
 * Validates that the resulting position stays within the safe LTV threshold
 * (LLTV minus buffer) after withdrawing collateral.
 *
 * @param params - Validation parameters.
 * @param params.positionData - Position snapshot; `withdrawAmount` must not exceed its `collateral`.
 * @param params.withdrawAmount - Amount of collateral being withdrawn, in collateral token base units.
 * @param params.lltv - The market's liquidation LTV, scaled by WAD.
 * @param params.marketId - The market identifier (for error messages).
 * @returns `void` when the post-withdraw position stays within the safe LTV threshold.
 * @throws {MarketIdMismatchError} when the two market IDs differ beyond hex casing.
 * @throws {WithdrawExceedsCollateralError} when `withdrawAmount` exceeds the position's collateral.
 * @throws {MissingMarketPriceError} when the position carries debt but the market has no oracle price.
 * @throws {WithdrawMakesPositionUnhealthyError} when the remaining collateral cannot cover the debt
 *   at `getSafeLtv(lltv)`.
 * @example
 * ```ts
 * import type { AccrualPosition, MarketId } from "@morpho-org/blue-sdk";
 * import { validatePositionHealthAfterWithdraw } from "@morpho-org/morpho-sdk";
 *
 * export function assertSafeWithdraw(
 *   positionData: AccrualPosition,
 *   withdrawAmount: bigint,
 *   lltv: bigint,
 *   marketId: MarketId,
 * ): void {
 *   validatePositionHealthAfterWithdraw({
 *     positionData,
 *     withdrawAmount,
 *     lltv,
 *     marketId,
 *   });
 * }
 * ```
 */
export const validatePositionHealthAfterWithdraw = (params: {
  positionData: AccrualPosition;
  withdrawAmount: bigint;
  lltv: bigint;
  marketId: MarketId;
}): void => {
  // Only the typed errors matter here; Blue writes take the signed bound from getPositionHealthAfterWithdrawMaxLtv.
  getPositionHealthAfterWithdrawMaxLtv(params);
};

/**
 * @internal Runs the {@link validatePositionHealthAfterWithdraw} checks and returns the `maxLtv` to
 * sign, from {@link getExecutionMaxLtv}: the LTV after the withdrawal divided by
 * `1 − DEFAULT_EXECUTION_LTV_BUFFER`, at most `getSafeLtv(lltv) / (1 − DEFAULT_EXECUTION_CAP_BUFFER)`, or `0n` without debt, which Blue's `maxLtv` check skips. With
 * `unboundedDeadline` (a deadline past the 365-day health horizon), debt has no horizon to accrue to,
 * so the signed LTV is `getSafeLtv(lltv)` itself.
 */
export const getPositionHealthAfterWithdrawMaxLtv = (params: {
  readonly positionData: AccrualPosition;
  readonly withdrawAmount: bigint;
  readonly lltv: bigint;
  readonly marketId: MarketId;
  readonly unboundedDeadline?: boolean;
}): bigint => {
  const { positionData, withdrawAmount, lltv, marketId, unboundedDeadline } = params;

  if (!isHexEqual(positionData.marketId, marketId)) {
    throw new MarketIdMismatchError(positionData.marketId, marketId);
  }
  if (withdrawAmount > positionData.collateral) {
    throw new WithdrawExceedsCollateralError({
      withdrawAmount,
      available: positionData.collateral,
      market: marketId,
    });
  }

  // No debt means position is always healthy — oracle price not needed, and Blue skips a zero maxLtv.
  if (positionData.borrowAssets === 0n) {
    return 0n;
  }

  const { price } = positionData.market;

  if (!price) {
    throw new MissingMarketPriceError(positionData.marketId);
  }

  const collateralAfter = positionData.collateral - withdrawAmount;
  const collateralValueAfter = MathLib.mulDivDown(collateralAfter, price, ORACLE_PRICE_SCALE);

  const safeLtv = getSafeLtv(lltv);
  const maxSafeBorrowAfter = MathLib.wMulDown(collateralValueAfter, safeLtv);

  if (positionData.borrowAssets > maxSafeBorrowAfter) {
    throw new WithdrawMakesPositionUnhealthyError({
      withdrawAmount,
      borrowAssets: positionData.borrowAssets,
      maxSafeBorrow: maxSafeBorrowAfter,
    });
  }

  return getExecutionMaxLtv({
    ltv: unboundedDeadline
      ? safeLtv
      : getLtv({
          borrowAssets: positionData.borrowAssets,
          collateral: collateralAfter,
          price,
        }),
    cap: safeLtv,
  });
};

/**
 * Validates that the repay amount assets does not exceed the outstanding debt.
 *
 * @param params - Validation parameters.
 * @param params.positionData - Position snapshot; `repayAssets` must not exceed its `borrowAssets`.
 * @param params.repayAssets - The amount of assets to repay, in loan token base units.
 * @param params.marketId - The market identifier (for error messages).
 * @returns Nothing when `repayAssets` does not exceed the outstanding debt.
 * @throws {RepayExceedsDebtError} when `repayAssets` exceeds the position's borrow assets.
 * @example
 * ```ts
 * import type { AccrualPosition } from "@morpho-org/morpho-sdk/blue/entities";
 * import type { MarketId } from "@morpho-org/morpho-sdk/blue/types";
 * import { validateRepayAmount } from "@morpho-org/morpho-sdk";
 *
 * export function assertRepayWithinDebt(
 *   positionData: AccrualPosition,
 *   repayAssets: bigint,
 *   marketId: MarketId,
 * ): void {
 *   validateRepayAmount({ positionData, repayAssets, marketId });
 * }
 * ```
 */
export const validateRepayAmount = (params: {
  positionData: AccrualPosition;
  repayAssets: bigint;
  marketId: MarketId;
}): void => {
  const { positionData, repayAssets, marketId } = params;
  if (repayAssets > positionData.borrowAssets) {
    throw new RepayExceedsDebtError({
      repayAmount: repayAssets,
      debt: positionData.borrowAssets,
      market: marketId,
    });
  }
};

/**
 * Validates that the repay shares do not exceed the outstanding borrow shares.
 *
 * @param params - Validation parameters.
 * @param params.positionData - Position snapshot; `repayShares` must not exceed its `borrowShares`.
 * @param params.repayShares - The amount of shares to repay.
 * @param params.marketId - The market identifier (for error messages).
 * @returns `void` when `repayShares` does not exceed the position's borrow shares.
 * @throws {RepaySharesExceedDebtError} when `repayShares` exceeds the position's borrow shares.
 * @example
 * ```ts
 * import type { AccrualPosition, MarketId } from "@morpho-org/blue-sdk";
 * import { validateRepayShares } from "@morpho-org/morpho-sdk";
 *
 * export function assertRepayable(
 *   positionData: AccrualPosition,
 *   repayShares: bigint,
 *   marketId: MarketId,
 * ): void {
 *   validateRepayShares({ positionData, repayShares, marketId });
 * }
 * ```
 */
export const validateRepayShares = (params: {
  positionData: AccrualPosition;
  repayShares: bigint;
  marketId: MarketId;
}): void => {
  const { positionData, repayShares, marketId } = params;
  if (repayShares > positionData.borrowShares) {
    throw new RepaySharesExceedDebtError({
      repayShares,
      borrowShares: positionData.borrowShares,
      market: marketId,
    });
  }
};

/** Plain allocation fields shared by reallocation validation and stored withdrawal plans. @internal */
export type BlueReallocationInput = Omit<VaultV2BlueReallocation, 'from'> & {
  readonly from:
    | {
        readonly type: 'market';
        readonly adapter: Address;
        readonly marketParams: Readonly<InputMarketParams>;
      }
    | Extract<VaultV2BlueReallocation['from'], { type: 'idle' }>;
};

/** @internal */
export const validateVaultV2BlueReallocations = (
  reallocations: Iterable<BlueReallocationInput>,
  {
    targetMarketId,
    maxPenalty,
  }: {
    readonly targetMarketId: MarketId;
    readonly maxPenalty?: bigint;
  },
): void => {
  const penaltyBound = resolveMaxPenalty(maxPenalty);
  const penaltyByVault = new Map<string, bigint>();

  for (const reallocation of reallocations) {
    // Validate shape before source and amounts so malformed entries keep their original error.
    assertReallocationShape(reallocation);
    const sourceMarketId = resolveReallocationSourceMarketId(reallocation);
    // Reject out-of-range amounts before comparing penalties across vault legs.
    assertReallocationAmounts(reallocation, penaltyBound);

    const penaltyKey = reallocation.vault.toLowerCase();
    const expectedPenalty = penaltyByVault.get(penaltyKey);
    if (expectedPenalty !== undefined && expectedPenalty !== reallocation.penalty) {
      throw new InconsistentReallocationPenaltyError({
        vault: reallocation.vault,
        expected: expectedPenalty,
        actual: reallocation.penalty,
      });
    }
    penaltyByVault.set(penaltyKey, reallocation.penalty);

    if (sourceMarketId !== undefined && compareMarketIds(sourceMarketId, targetMarketId) === 0) {
      throw new ReallocationWithdrawalOnTargetMarketError(reallocation.vault, sourceMarketId);
    }
  }
};

/**
 * Validates that a slippage tolerance is within an acceptable range.
 *
 * Throws {@link NegativeInputError} if negative.
 * Throws {@link ExcessiveSlippageToleranceError} if greater than {@link MAX_SLIPPAGE_TOLERANCE}.
 *
 * @param slippageTolerance - The slippage tolerance in WAD.
 * @returns Nothing when the slippage tolerance is valid.
 * @throws {NegativeInputError} when `slippageTolerance < 0n`.
 * @throws {ExcessiveSlippageToleranceError} when the tolerance exceeds the SDK maximum.
 * @example
 * ```ts
 * import { validateSlippageTolerance } from "@morpho-org/morpho-sdk";
 *
 * const result: void = validateSlippageTolerance(5_000000000000000n);
 * ```
 */
export const validateSlippageTolerance = (slippageTolerance: bigint): void => {
  if (slippageTolerance < 0n) {
    throw new NegativeInputError('slippageTolerance', slippageTolerance);
  }
  if (slippageTolerance > MAX_SLIPPAGE_TOLERANCE) {
    throw new ExcessiveSlippageToleranceError(slippageTolerance);
  }
};

/**
 * Validates that the withdraw assets do not exceed the user's supplied assets in the market.
 *
 * @param params - Validation parameters.
 * @param params.positionData - Position snapshot; `withdrawAssets` must not exceed its `supplyAssets`.
 * @param params.withdrawAssets - The amount of assets to withdraw, in loan token base units.
 * @param params.marketId - The market identifier (for error messages).
 * @returns Nothing when `withdrawAssets` does not exceed the position's supplied assets.
 * @throws {WithdrawExceedsSupplyError} when `withdrawAssets > positionData.supplyAssets`.
 * @example
 * ```ts
 * import type { AccrualPosition } from "@morpho-org/morpho-sdk/blue/entities";
 * import type { MarketId } from "@morpho-org/morpho-sdk/blue/types";
 * import { validateWithdrawAmount } from "@morpho-org/morpho-sdk";
 *
 * export function assertWithdrawWithinSupply(
 *   positionData: AccrualPosition,
 *   withdrawAssets: bigint,
 *   marketId: MarketId,
 * ): void {
 *   validateWithdrawAmount({ positionData, withdrawAssets, marketId });
 * }
 * ```
 */
export const validateWithdrawAmount = (params: {
  positionData: AccrualPosition;
  withdrawAssets: bigint;
  marketId: MarketId;
}): void => {
  const { positionData, withdrawAssets, marketId } = params;
  if (withdrawAssets > positionData.supplyAssets) {
    throw new WithdrawExceedsSupplyError({
      withdrawAmount: withdrawAssets,
      available: positionData.supplyAssets,
      market: marketId,
    });
  }
};

/**
 * Validates that the withdraw shares do not exceed the user's owned supply shares in the market.
 *
 * @param params - Validation parameters.
 * @param params.positionData - Position snapshot; `withdrawShares` must not exceed its `supplyShares`.
 * @param params.withdrawShares - The amount of shares to withdraw.
 * @param params.marketId - The market identifier (for error messages).
 * @returns Nothing when `withdrawShares` does not exceed the position's supply shares.
 * @throws {WithdrawSharesExceedSupplyError} when `withdrawShares > positionData.supplyShares`.
 * @example
 * ```ts
 * import type { AccrualPosition } from "@morpho-org/morpho-sdk/blue/entities";
 * import type { MarketId } from "@morpho-org/morpho-sdk/blue/types";
 * import { validateWithdrawShares } from "@morpho-org/morpho-sdk";
 *
 * export function assertWithdrawSharesWithinSupply(
 *   positionData: AccrualPosition,
 *   withdrawShares: bigint,
 *   marketId: MarketId,
 * ): void {
 *   validateWithdrawShares({ positionData, withdrawShares, marketId });
 * }
 * ```
 */
export const validateWithdrawShares = (params: {
  positionData: AccrualPosition;
  withdrawShares: bigint;
  marketId: MarketId;
}): void => {
  const { positionData, withdrawShares, marketId } = params;
  if (withdrawShares > positionData.supplyShares) {
    throw new WithdrawSharesExceedSupplyError({
      withdrawShares,
      supplyShares: positionData.supplyShares,
      market: marketId,
    });
  }
};

/**
 * Validates that a Blue market can pay a withdrawal or borrow: its liquidity plus the assets the
 * request's own reallocations supply to it must cover the amount. Interest adds the same assets to
 * total supply and total borrow, so the snapshot needs no accrual.
 *
 * @internal
 * @param params - Validation parameters.
 * @param params.market - Snapshot of the market that pays out.
 * @param params.assets - Gross loan assets taken out, in base units.
 * @param params.reallocations - Reallocations into `market` executed before the payout; penalties don't reduce them.
 * @throws {InsufficientBlueLiquidityError} when `assets` exceeds the liquidity and reallocated assets combined.
 */
export const validateBlueLiquidity = ({
  market,
  assets,
  reallocations = [],
}: {
  readonly market: Pick<Market, 'id' | 'liquidity'>;
  readonly assets: bigint;
  readonly reallocations?: readonly { readonly assets: bigint }[];
}): void => {
  const liquidity = reallocations.reduce(
    (total, reallocation) => total + reallocation.assets,
    market.liquidity,
  );
  if (assets > liquidity) {
    throw new InsufficientBlueLiquidityError({ market: market.id, assets, liquidity });
  }
};

/** Rejects malformed reallocation entries before reading source or amount fields. @internal */
function assertReallocationShape(reallocation: BlueReallocationInput): void {
  // Reject non-object entries and Vault V1-shaped entries (which carry
  // `withdrawals`/`fee`) with a typed, instructive error instead of a raw
  // TypeError or a misleading `to.adapter` address error.
  if (
    typeof reallocation !== 'object' ||
    reallocation === null ||
    'withdrawals' in reallocation ||
    'fee' in reallocation
  ) {
    throw new InvalidVaultV2BlueReallocationShapeError();
  }
  if (typeof reallocation.vault !== 'string' || !isAddress(reallocation.vault)) {
    throw new InvalidReallocationAddressError('vault');
  }
  if (
    reallocation.to == null ||
    typeof reallocation.to.adapter !== 'string' ||
    !isAddress(reallocation.to.adapter)
  ) {
    throw new InvalidReallocationAddressError('to.adapter');
  }
}

/** Validates the reallocation source and resolves its market identifier. @internal */
function resolveReallocationSourceMarketId(
  reallocation: BlueReallocationInput,
): MarketId | undefined {
  const source = reallocation.from;
  if (source == null) {
    throw new InvalidReallocationSourceTypeError(undefined);
  }
  const sourceType: string | undefined = source.type;
  if (sourceType !== 'market' && sourceType !== 'idle') {
    throw new InvalidReallocationSourceTypeError(sourceType);
  }
  let sourceMarketId: MarketId | undefined;
  if (source.type === 'market') {
    if (typeof source.adapter !== 'string' || !isAddress(source.adapter)) {
      throw new InvalidReallocationAddressError('from.adapter');
    }
    if (
      source.marketParams == null ||
      !isAddress(source.marketParams.loanToken) ||
      !isAddress(source.marketParams.collateralToken) ||
      !isAddress(source.marketParams.oracle) ||
      !isAddress(source.marketParams.irm) ||
      typeof source.marketParams.lltv !== 'bigint'
    ) {
      throw new InvalidReallocationSourceTypeError('market', 'marketParams');
    }
    sourceMarketId = MarketUtils.getMarketId(source.marketParams);
  }

  return sourceMarketId;
}

/** Checks asset ABI bounds and the caller's penalty bound. @internal */
function assertReallocationAmounts(reallocation: BlueReallocationInput, maxPenalty: bigint): void {
  if (reallocation.penalty < 0n) {
    throw new NegativeInputError('reallocation.penalty', reallocation.penalty);
  }
  if (reallocation.penalty > maxPenalty) {
    throw new InputExceedsMaxError({
      field: 'reallocation.penalty',
      value: reallocation.penalty,
      max: maxPenalty,
    });
  }
  if (reallocation.assets <= 0n) {
    throw new NonPositiveInputError('reallocation.assets', reallocation.assets);
  }
  if (reallocation.assets > maxUint128) {
    throw new InputExceedsMaxError({
      field: 'reallocation.assets',
      value: reallocation.assets,
      max: maxUint128,
    });
  }
}
