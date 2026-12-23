import type { Address, Hex } from 'viem';

import { MarketUtils } from '@morpho-org/midnight-sdk';
import { deepFreeze } from '@morpho-org/morpho-ts';
import { maxUint256 } from 'viem';

import type { MidnightTakeBorrowParams } from './takeBorrow.js';
import type { MidnightTakeableOffer } from './types.js';

import { parseDeadline, parseReferralFee } from '../../helpers/parse.js';
import { parseMidnightNativeFunding } from '../../helpers/parseMidnight.js';
import { validateMidnightAddress } from '../../helpers/validateMidnightAccount.js';
import {
  validateMidnightTakeableOfferBounds,
  validateMidnightUint128Field,
} from '../../helpers/validateMidnightBounds.js';
import { validateMidnightCollateralSupplies } from '../../helpers/validateMidnightCollateralSupplies.js';
import { validateMidnightMarket } from '../../helpers/validateMidnightMarket.js';
import { validateMidnightReceiver } from '../../helpers/validateMidnightReceiver.js';
import {
  MIDNIGHT_MAX_SETTLEMENT_FEE,
  validateMidnightTakeBound,
} from '../../helpers/validateMidnightTakeBound.js';
import { validateMidnightSellTargetBounds } from '../../helpers/validateMidnightTakeFeasibility.js';
import { validatePositiveInput } from '../../helpers/validatePositiveInput.js';
import { validateTakeableOffers } from '../../helpers/validateTakeableOffers.js';
import {
  EmptyMidnightCollateralSuppliesError,
  type MidnightCollateralTransfer,
  type MidnightSupplyCollateralTakeBorrowAction,
  type Transaction,
  UnboundedMidnightTakeInputError,
} from '../../types/index.js';
import { encodeMidnightSupplyCollateralTakeBorrow } from './encode.js';
import { snapshotMidnightTakeParams } from './parse.js';
/** Parameters for encoding a collateral supply followed by a Midnight borrow take. */
export interface MidnightSupplyCollateralTakeBorrowParams extends MidnightTakeBorrowParams {
  /** Collateral pulled from `msg.sender` and supplied before taking offers; must not be empty. */
  readonly collateralSupplies: readonly MidnightCollateralTransfer[];
  /**
   * Optional native ETH sent as `value`; the bundle wraps it into the chain's wNative and transfers
   * it to `msg.sender` before pulling. It may cover part or all of the maximum wNative amount this
   * call can pull, but not more. Any wrapped native not pulled stays in the sender's wallet as
   * wNative. The wNative approval to `MidnightBundlesV2` is still required for the full pulled amount.
   */
  readonly nativeAmount?: bigint;
}

/**
 * Encodes a `MidnightBundlesV2` sell that supplies collateral and borrows from lend-side offers
 * for `msg.sender` in one call.
 *
 * Like `midnightTakeBorrow`, the sender's existing credit is withdrawn before offers are taken.
 * Prefer `client.morpho.midnight(chainId).supplyCollateralTakeBorrow(...)` in app flows so
 * collateral approvals and the `MidnightBundlesV2` authorization are resolved first.
 *
 * This builder reads no position or prices, so it applies no `DEFAULT_LLTV_BUFFER` health check:
 * keeping the position inside the buffer is the caller's responsibility. The entity method checks
 * it from `positionData` and `collateralPrices`; onchain, Midnight still rejects a position above
 * LLTV.
 *
 * @param params.chainId - Chain id used to resolve `MidnightBundlesV2`.
 * @param params.market - Midnight market traded by every takeable offer.
 * @param params.target - `{ type: "assets", assets, maxUnits }` or `{ type: "units", units, minSellerAssets }`.
 * @param params.receiver - Recipient of the borrowed loan assets; Midnight protocol and market
 *   token contracts are rejected.
 * @param params.collateralSupplies - Collateral index and assets per supply; must not be empty.
 * @param params.nativeAmount - Optional native ETH in wei sent as `value`; the bundle wraps it into the
 *   chain's wNative and transfers it to `msg.sender` before pulling. It may cover part or all of the
 *   maximum wNative amount this call can pull, but not more. Any wrapped native not pulled stays in
 *   the sender's wallet as wNative. The wNative approval to `MidnightBundlesV2` is still required
 *   for the full pulled amount.
 * @param params.takeableOffers - ABI-ready lend-side offers returned by the Midnight API.
 * @param params.deadline - Bounded bundle execution deadline as a Unix timestamp in seconds. Not checked against the clock; validate freshness before building.
 * @param params.referralFeePct - Optional WAD-scaled referral fee taken from the sale
 *   proceeds; on an assets target it is added on top of `target.assets`.
 * @param params.referralFeeRecipient - Referral fee recipient; required with a positive fee.
 * @param params.metadata - Optional analytics metadata appended to calldata.
 * @returns A deep-frozen `Transaction<MidnightSupplyCollateralTakeBorrowAction>` targeting `MidnightBundlesV2`.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when the chain has no `midnightBundlesV2` deployment.
 * @throws {ChainIdMismatchError} when the market targets another chain.
 * @throws {MidnightMarketAddressMismatchError} when the market targets another Midnight deployment.
 * @throws {EmptyMidnightCollateralSuppliesError} when no collateral supply is provided.
 * @throws {UnknownCollateralIndexError} when a collateral index is not configured on the market.
 * @throws {EmptyMidnightTakeableOffersError} when no offers are provided.
 * @throws {MidnightOfferSideMismatchError} when any offer is not lend-side.
 * @throws {MidnightTakeableOfferMarketMismatchError} when any offer belongs to another market.
 * @throws {NonPositiveInputError} when a supply amount, the target amount, `maxUnits`, `minSellerAssets` or `deadline` is not positive.
 * @throws {InvalidMidnightOfferParameterError} when an offer has both caps zero or nonzero, or expiry before start.
 * @throws {NegativeInputError} when a takeable offer cap,
 *   `referralFeePct` or `nativeAmount` is negative.
 * @throws {InputExceedsMaxError} when a collateral supply amount or per-index sum, target amount,
 *   or offer cap exceeds `uint128`, when `target.maxUnits` exceeds `uint128` (an SDK cap: the
 *   bundle accepts `uint256`, but a higher ceiling gives no slippage protection), when `deadline`
 *   exceeds `uint256`, or when `nativeAmount` exceeds the maximum wNative collateral amount this
 *   call can pull.
 * @throws {InvalidMidnightNativeAmountTypeError} when `nativeAmount` is supplied as a non-bigint.
 * @throws {ChainWNativeMissingError} when wNative is not configured for the chain.
 * @throws {NativeAmountOnNonWNativeAssetError} when no collateral pull uses wNative.
 * @throws {MidnightTakeBoundTooLooseError} when the target's slippage bound is more than 10% looser than the outcome of filling it across the supplied offers, best price first.
 * @throws {UnboundedMidnightTakeInputError} when `target.units`, `target.maxUnits` or
 *   `deadline` is `maxUint256`.
 * @throws {MidnightZeroReceiverError} when `receiver` is the zero address.
 * @throws {MidnightContractReceiverError} when `receiver` is a Midnight protocol contract or a
 *   market token contract, or when `referralFeeRecipient` is either with a positive referral fee.
 * @throws {ReferralFeePctExceededError} when `referralFeePct` is not below WAD.
 * @throws {MidnightReferralFeePctExceededError} when `referralFeePct` exceeds 10% (`WAD / 10n`).
 * @throws {ReferralFeeRecipientMissingError} when a positive referral fee has no recipient.
 * @throws {MidnightCalldataEncodingError} when an input cannot be ABI-encoded, such as a malformed `bytes32`, an out-of-range integer or a malformed address.
 * @throws {MidnightTakeTargetUnreachableError} when `target.minSellerAssets` exceeds `target.units`
 *   minus the referral fee, or `target.maxUnits` is below `target.assets` plus the referral fee, since
 *   a unit sells for at most one asset.
 * @example
 * ```ts
 * import { midnightSupplyCollateralTakeBorrow } from "@morpho-org/morpho-sdk";
 * import type { MidnightApiQuoteResult } from "@morpho-org/morpho-sdk/midnight-api";
 * import type { Market } from "@morpho-org/morpho-sdk/midnight/entities";
 * import { createPublicClient, http, type Address } from "viem";
 * import { base } from "viem/chains";
 *
 * declare const marketData: Market;
 * declare const borrower: Address;
 * declare const quote: MidnightApiQuoteResult;
 * const client = createPublicClient({ chain: base, transport: http() });
 * const tx = midnightSupplyCollateralTakeBorrow({
 *   chainId: 8453,
 *   market: marketData.params,
 *   target: { type: "assets", assets: 1_000_000n, maxUnits: 1_100_000n },
 *   receiver: borrower,
 *   collateralSupplies: [{ collateralIndex: 0n, assets: 2_000_000n }],
 *   takeableOffers: quote.data.takeableOffers,
 *   deadline: (await client.getBlock()).timestamp + 600n,
 * });
 * ```
 */
export const midnightSupplyCollateralTakeBorrow = (
  params: MidnightSupplyCollateralTakeBorrowParams,
): Readonly<Transaction<MidnightSupplyCollateralTakeBorrowAction>> =>
  encodeMidnightSupplyCollateralTakeBorrow(parseMidnightSupplyCollateralTakeBorrow(params));

const parsedSupplyCollateralTakeBorrow = Symbol();

/** Owned SupplyCollateralTakeBorrow constraints: side/market/caps, target sentinel rules, bounded deadline, referral, per-index supply sums, and fee-adjusted sell bounds. @internal */
export interface ParsedMidnightSupplyCollateralTakeBorrow extends Omit<
  MidnightSupplyCollateralTakeBorrowParams,
  'market' | 'target' | 'takeableOffers' | 'collateralSupplies'
> {
  readonly market: ReturnType<typeof MarketUtils.toStruct>;
  readonly marketId: Hex;
  readonly target: MidnightSupplyCollateralTakeBorrowParams['target'];
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  readonly deadline: bigint;
  readonly referralFeePct: bigint;
  readonly referralFeeRecipient: Address;

  readonly nativeFunding: ReturnType<typeof parseMidnightNativeFunding>;
  readonly collateralSupplies: readonly (MidnightSupplyCollateralTakeBorrowParams['collateralSupplies'][number] & {
    readonly token: Address;
  })[];
  readonly [parsedSupplyCollateralTakeBorrow]: true;
}

/** Parses the static SupplyCollateralTakeBorrow constraints in the standalone builder's existing order. @internal */
export const parseMidnightSupplyCollateralTakeBorrow = (
  params: MidnightSupplyCollateralTakeBorrowParams,
): ParsedMidnightSupplyCollateralTakeBorrow => {
  const { market, target, takeableOffers } = params;
  // Reject markets from another chain deployment before checking offers against them.
  validateMidnightMarket({ market, chainId: params.chainId });
  if (params.collateralSupplies.length === 0) {
    throw new EmptyMidnightCollateralSuppliesError();
  }
  // Validation only; retain main's canonical per-entry and per-index collateral checks.
  validateMidnightCollateralSupplies({
    market,
    field: 'collateralSupplies',
    supplies: params.collateralSupplies,
  });
  const marketId = validateTakeableOffers({
    market,
    takeableOffers,
    expectedBuy: true,
  });
  validateMidnightTakeableOfferBounds(takeableOffers);

  // Rejects receivers that would strand the borrowed assets in a contract.
  validateMidnightReceiver({
    chainId: params.chainId,
    market,
    field: 'receiver',
    receiver: params.receiver,
  });

  switch (target.type) {
    case 'assets': {
      // Validation only; rejects non-positive amounts.
      validatePositiveInput('target.assets', target.assets);
      if (target.maxUnits === maxUint256) {
        throw new UnboundedMidnightTakeInputError('target.maxUnits');
      }
      // Validation only; rejects non-positive amounts.
      validatePositiveInput('target.maxUnits', target.maxUnits);
      validateMidnightUint128Field('target.assets', target.assets);
      validateMidnightUint128Field('target.maxUnits', target.maxUnits);
      break;
    }
    default: {
      if (target.units === maxUint256) {
        throw new UnboundedMidnightTakeInputError('target.units');
      }
      // Validation only; rejects non-positive amounts.
      validatePositiveInput('target.units', target.units);
      // Validation only; rejects non-positive amounts.
      validatePositiveInput('target.minSellerAssets', target.minSellerAssets);
      validateMidnightUint128Field('target.units', target.units);
      validateMidnightUint128Field('target.minSellerAssets', target.minSellerAssets);
      break;
    }
  }
  if (params.deadline === maxUint256) {
    throw new UnboundedMidnightTakeInputError('deadline');
  }
  const deadline = parseDeadline(params.deadline);
  if (params.referralFeeRecipient !== undefined) {
    validateMidnightAddress('referralFeeRecipient', params.referralFeeRecipient);
  }
  const { referralFeePct, referralFeeRecipient } = parseReferralFee(params);
  validateMidnightSellTargetBounds({ target, referralFeePct });
  // Validation only; rejects a bound that gives no protection against the supplied offers.
  validateMidnightTakeBound({
    side: 'sell',
    target,
    takeableOffers,
    referralFeePct,
    settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE,
  });
  if (referralFeePct > 0n) {
    // Rejects fee recipients that would strand the fee in a contract.
    validateMidnightReceiver({
      chainId: params.chainId,
      market,
      field: 'referralFeeRecipient',
      receiver: referralFeeRecipient,
    });
  }
  const collateralSupplies = params.collateralSupplies.map(({ collateralIndex, assets }) => ({
    collateralIndex,
    assets,
    token: MarketUtils.getCollateralByIndex(market, collateralIndex).token,
  }));
  const nativeFunding = parseMidnightNativeFunding({
    chainId: params.chainId,
    nativeAmount: params.nativeAmount,
    pulls: collateralSupplies,
  });
  const snapshot = snapshotMidnightTakeParams({
    direction: 'sell',
    market,
    target,
    takeableOffers,
    metadata: params.metadata,
  });
  return deepFreeze({
    ...snapshot,
    chainId: params.chainId,
    receiver: params.receiver,
    marketId,
    deadline,
    referralFeePct,
    referralFeeRecipient,

    nativeFunding,
    collateralSupplies,
    [parsedSupplyCollateralTakeBorrow]: true as const,
  });
};
