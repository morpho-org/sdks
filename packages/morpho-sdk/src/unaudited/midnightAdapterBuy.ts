import type { MarketId, MarketParams } from '@morpho-org/blue-sdk';

import { type MarketInput, MarketUtils } from '@morpho-org/midnight-sdk';
import { deepFreeze, getChainAddress } from '@morpho-org/morpho-ts';
import { marketParamsAbi, midnightMarketAbi } from '@morpho-org/morpho-ts/abis';
import {
  type Address,
  encodeAbiParameters,
  type Hex,
  isAddressEqual,
  maxUint256,
  zeroAddress,
} from 'viem';

import type { MidnightTakeableOffer } from '../actions/midnight/types.js';

import { snapshotMidnightTakeParams } from '../actions/midnight/parse.js';
import {
  encodeMidnightCalldata,
  encodeMidnightMarketId,
  wrapMidnightEncoding,
} from '../helpers/encodeMidnightCalldata.js';
import { addTransactionMetadata } from '../helpers/index.js';
import { parseBlueMarket, parseDeadline, parseUint256 } from '../helpers/parse.js';
import { validateMidnightAddress } from '../helpers/validateMidnightAccount.js';
import {
  validateMidnightTakeableOfferBounds,
  validateMidnightUint128Field,
} from '../helpers/validateMidnightBounds.js';
import { validateMidnightMarket } from '../helpers/validateMidnightMarket.js';
import {
  MIDNIGHT_MAX_SETTLEMENT_FEE,
  validateMidnightTakeBound,
} from '../helpers/validateMidnightTakeBound.js';
import { validatePositiveInput } from '../helpers/validatePositiveInput.js';
import { validateTakeableOffers } from '../helpers/validateTakeableOffers.js';
import {
  type BaseAction,
  type Metadata,
  type MidnightBuyTarget,
  type Transaction,
  UnboundedMidnightTakeInputError,
} from '../types/index.js';
import { midnightAdapterBundlesV1Abi } from './abis.js';
import {
  MidnightAdapterFundingLoanTokenMismatchError,
  MidnightAdapterInvalidVariantError,
  MidnightAdapterSameMarketFundingError,
  MidnightAdapterSelfFundingError,
  MidnightAdapterZeroAddressError,
} from './errors.js';
import { requireAdapterBigInt, validateAdapterFillUnits } from './validateOrder.js';

/**
 * Where the vault finds the loan assets a {@link midnightAdapterBuy} pays, encoded as the MidnightAdapter's
 * `takerCallbackData = abi.encode(fundingAdapter, fundingData, boundContract)`. The SDK always sets `boundContract` to
 * the zero address: `onBuy` ignores it, and the adapter's `buyerAssetsBound` then returns `type(uint256).max` instead of
 * forwarding to it. The tuples below list `(fundingAdapter, fundingData)`:
 *
 * - `idle`: the vault's idle assets, `(address(0), "")`.
 * - `midnightMarket`: repaid credit that the order's own adapter withdraws at par from `market`,
 *   `(adapter, abi.encode(market))`. `market` must be another market than the order's: a par withdrawal there would
 *   lower the net position that measures the units bought.
 * - `morphoMarketV1Adapter`: a deallocation from that MorphoMarketV1Adapter of the vault,
 *   `(adapter, abi.encode(marketParams))`.
 * - `morphoVaultV1Adapter`: a deallocation from that MorphoVaultV1Adapter of the vault, `(adapter, "")`.
 * - `midnightAdapter`: a withdrawal of repaid credit through another MidnightAdapter of the vault,
 *   `(adapter, abi.encode(market))`.
 *
 * The MidnightAdapter routes on the funding address alone, so the adapter variants reject the zero address and the
 * order's own adapter. Onchain, the vault's `deallocate` reverts for an address that is not one of its adapters, but
 * nothing checks that `adapter` is of the declared kind: the caller must verify it, as the calldata-verifier README
 * also says.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract this funding is encoded for has not been audited.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterBuyFunding } from "@morpho-org/morpho-sdk/unaudited";
 * import type { Address } from "viem";
 * import type { MarketInput } from "@morpho-org/morpho-sdk/midnight/entities";
 * import type { MarketParams } from "@morpho-org/morpho-sdk/blue/entities";
 *
 * declare const otherMarket: MarketInput; // Midnight market the vault exits to fund the buy.
 * declare const blueAdapter: Address; // The vault's MorphoMarketV1Adapter.
 * declare const marketParams: MarketParams;
 * const idle: MidnightAdapterBuyFunding = { type: "idle" };
 * const repaid: MidnightAdapterBuyFunding = { type: "midnightMarket", market: otherMarket };
 * const blue: MidnightAdapterBuyFunding = { type: "morphoMarketV1Adapter", adapter: blueAdapter, marketParams };
 * ```
 */
export type MidnightAdapterBuyFunding =
  | { readonly type: 'idle' }
  | { readonly type: 'midnightMarket'; readonly market: MarketInput }
  | {
      readonly type: 'morphoMarketV1Adapter';
      readonly adapter: Address;
      readonly marketParams: MarketParams;
    }
  | { readonly type: 'morphoVaultV1Adapter'; readonly adapter: Address }
  | {
      readonly type: 'midnightAdapter';
      readonly adapter: Address;
      readonly market: MarketInput;
    };

/**
 * Parameters of {@link midnightAdapterBuy}: a market order that buys Midnight credit for a Vault V2 MidnightAdapter.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract these parameters are encoded for has not been audited.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterBuyParams } from "@morpho-org/morpho-sdk/unaudited";
 * import type { Address } from "viem";
 * import type { MarketInput } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const vault: Address;
 * declare const adapter: Address;
 * declare const market: MarketInput;
 * declare const takeableOffers: MidnightAdapterBuyParams["takeableOffers"];
 * declare const now: bigint; // Latest block timestamp, in seconds.
 * const params: MidnightAdapterBuyParams = {
 *   chainId: 8453,
 *   vault,
 *   adapter,
 *   market,
 *   target: { type: "assets", assets: 1_000_000n, minUnits: 1_010_000n },
 *   funding: { type: "idle" },
 *   // calldata-verifier's vault_v2.midnight_adapter_buy accepts non-reduce-only fills from one group and one
 *   // maker other than the allocator, adapter or vault: filter the quote as the package README's adapter buy
 *   // example does, or the signing pipeline rejects the call.
 *   takeableOffers,
 *   maxContinuousFee: 0n,
 *   deadline: now + 600n,
 * };
 * ```
 */
export interface MidnightAdapterBuyParams {
  readonly chainId: number;
  /**
   * Vault V2 the order buys for. Not encoded: evm-simulation fails the buy when the adapter's `parentVault()`
   * differs.
   */
  readonly vault: Address;
  /** MidnightAdapter that buys the credit; its parent vault pays. */
  readonly adapter: Address;
  readonly market: MarketInput;
  /**
   * Loan assets the vault pays with a floor on the credit units bought, or credit units bought with a cap on the
   * loan assets the vault pays.
   */
  readonly target: MidnightBuyTarget;
  /** Source of the loan assets the vault pays. */
  readonly funding: MidnightAdapterBuyFunding;
  /** ABI-ready borrow-side (sell) offers, taken in order. */
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  /** Largest market continuous fee accepted, checked by the bundle before each fill. */
  readonly maxContinuousFee: bigint;
  /** Bounded bundle execution deadline timestamp. */
  readonly deadline: bigint;
  readonly metadata?: Metadata;
}

/**
 * Metadata of a MidnightAdapterBundlesV1 buy built by {@link midnightAdapterBuy}. Markets are reported by id: a
 * Midnight market id for `market` and Midnight funding, and a Morpho Blue market id for MorphoMarketV1Adapter
 * funding.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract this action calls has not been audited.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterBuyAction, midnightAdapterBuy } from "@morpho-org/morpho-sdk/unaudited";
 *
 * declare const tx: ReturnType<typeof midnightAdapterBuy>;
 * const { vault, adapter, market, funding } = (tx.action satisfies MidnightAdapterBuyAction).args;
 * ```
 */
export interface MidnightAdapterBuyAction extends BaseAction<
  'midnightAdapterBuy',
  {
    /** Vault V2 the order buys for, which must be the adapter's parent vault. */
    readonly vault: Address;
    /** MidnightAdapter that buys the credit. */
    readonly adapter: Address;
    /** Midnight market id. */
    readonly market: Hex;
    readonly target: MidnightBuyTarget;
    readonly funding:
      | { readonly type: 'idle' }
      | {
          readonly type: 'midnightMarket';
          /** Midnight market id whose repaid credit the adapter withdraws. */
          readonly market: Hex;
        }
      | {
          readonly type: 'morphoMarketV1Adapter';
          readonly adapter: Address;
          /** Morpho Blue market id the adapter deallocates from. */
          readonly marketId: MarketId;
        }
      | { readonly type: 'morphoVaultV1Adapter'; readonly adapter: Address }
      | {
          readonly type: 'midnightAdapter';
          readonly adapter: Address;
          /** Midnight market id the other adapter withdraws from. */
          readonly market: Hex;
        };
    /** Number of encoded offer fills. */
    readonly takeableOffers: number;
    readonly maxContinuousFee: bigint;
    readonly deadline: bigint;
  }
> {}

type FundingArgs = MidnightAdapterBuyAction['args']['funding'];

const BUY_FUNDING_TYPES: readonly unknown[] = [
  'idle',
  'midnightMarket',
  'morphoMarketV1Adapter',
  'morphoVaultV1Adapter',
  'midnightAdapter',
] satisfies readonly MidnightAdapterBuyFunding['type'][];

/** Encodes `abi.encode(fundingAdapter, fundingData, address(0))` and the action's id-only funding summary. */
const encodeFunding = ({
  funding,
  adapter,
  chainId,
  loanToken,
  marketId,
}: {
  readonly funding: MidnightAdapterBuyFunding;
  readonly adapter: Address;
  readonly chainId: number;
  readonly loanToken: Address;
  readonly marketId: Hex;
}): { readonly data: Hex; readonly args: FundingArgs } => {
  const encode = (fundingAdapter: Address, fundingData: Hex) =>
    wrapMidnightEncoding('takerCallbackData', () =>
      encodeAbiParameters(
        [{ type: 'address' }, { type: 'bytes' }, { type: 'address' }],
        [fundingAdapter, fundingData, zeroAddress],
      ),
    );
  const midnightFunding = (market: MarketInput) => {
    validateMidnightMarket({ market, chainId });
    const struct = MarketUtils.toStruct(market);
    if (!isAddressEqual(struct.loanToken, loanToken)) {
      throw new MidnightAdapterFundingLoanTokenMismatchError(loanToken, struct.loanToken);
    }
    return {
      id: encodeMidnightMarketId(market),
      data: wrapMidnightEncoding('funding.market', () =>
        encodeAbiParameters([midnightMarketAbi], [struct]),
      ),
    };
  };
  const checkFundingAdapter = (address: Address) => {
    validateMidnightAddress('funding.adapter', address);
    if (isAddressEqual(address, zeroAddress)) {
      throw new MidnightAdapterZeroAddressError('funding.adapter');
    }
    if (isAddressEqual(address, adapter)) {
      throw new MidnightAdapterSelfFundingError(adapter);
    }
    return address;
  };
  switch (funding.type) {
    case 'idle':
      return { data: encode(zeroAddress, '0x'), args: { type: funding.type } };
    case 'midnightMarket': {
      const { id, data } = midnightFunding(funding.market);
      if (id.toLowerCase() === marketId.toLowerCase()) {
        throw new MidnightAdapterSameMarketFundingError(marketId);
      }
      return {
        data: encode(adapter, data),
        args: { type: funding.type, market: id },
      };
    }
    case 'morphoMarketV1Adapter': {
      const address = checkFundingAdapter(funding.adapter);
      const marketParams = parseBlueMarket(funding.marketParams);
      if (!isAddressEqual(marketParams.loanToken, loanToken)) {
        throw new MidnightAdapterFundingLoanTokenMismatchError(loanToken, marketParams.loanToken);
      }
      const data = wrapMidnightEncoding('funding.marketParams', () =>
        encodeAbiParameters([marketParamsAbi], [marketParams]),
      );
      return {
        data: encode(address, data),
        args: {
          type: funding.type,
          adapter: address,
          marketId: marketParams.id,
        },
      };
    }
    case 'morphoVaultV1Adapter': {
      const address = checkFundingAdapter(funding.adapter);
      return {
        data: encode(address, '0x'),
        args: { type: funding.type, adapter: address },
      };
    }
    case 'midnightAdapter': {
      const address = checkFundingAdapter(funding.adapter);
      const { id, data } = midnightFunding(funding.market);
      return {
        data: encode(address, data),
        args: { type: funding.type, adapter: address, market: id },
      };
    }
  }
};

/** Reads a variant's `type` tag, or `undefined` when the variant is not an object. */
const variantType = (variant: unknown): unknown =>
  typeof variant === 'object' && variant !== null && 'type' in variant ? variant.type : undefined;

/**
 * Encodes a MidnightAdapterBundlesV1 buy of Midnight credit for a Vault V2 MidnightAdapter.
 *
 * The bundle takes the borrow-side offers in order, skipping a take that reverts, until the target is filled, and
 * reverts if the market's continuous fee exceeds `maxContinuousFee` before a fill. The vault pays every loan asset
 * through the adapter, which finds them where `funding` says, so the sender approves nothing and sends no value. A
 * units target encodes `midnightAdapterBundlesV1BuyWithUnitsTarget` with `maxBuyerAssets` as the cap; an assets
 * target encodes `midnightAdapterBundlesV1BuyWithAssetsTarget` with `minUnits` as the floor. The sender must be an
 * allocator of the adapter's parent vault and the bundle must be one too; the builder reads no state and does not
 * check either, nor whether a funding adapter belongs to the vault. The adapter itself must be an allocator of that
 * vault, and it must be built from vault-v2@d3fd441 (the deployed Base factory) or later, which decodes the
 * three-field `takerCallbackData` and has `maxMarkets()`. Adapters built before vault-v2 #1430 return nothing from
 * `take`, so a buy fails with them.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract has not been audited.
 *
 * @param params - Vault, adapter, market, buy target, funding source, offers, fee ceiling and bundle deadline.
 * @param params.chainId - Chain id used to resolve `bundles.midnightAdapterBundlesV1` and Midnight.
 * @param params.vault - Vault V2 the order buys for; not encoded, and checked against `parentVault()` only by
 *   evm-simulation.
 * @param params.adapter - MidnightAdapter that buys the credit.
 * @param params.market - Midnight market of the bought credit and of every offer.
 * @param params.target - `{ type: "assets", assets, minUnits }` or `{ type: "units", units, maxBuyerAssets }`.
 * @param params.funding - Source of the loan assets the vault pays; see {@link MidnightAdapterBuyFunding}.
 * @param params.takeableOffers - ABI-ready borrow-side offers; at least one.
 * @param params.maxContinuousFee - Largest market continuous fee accepted.
 * @param params.deadline - Bounded bundle execution deadline timestamp. Not checked against the clock.
 * @param params.metadata - Optional analytics metadata appended to calldata.
 * @returns A deep-frozen `Transaction<MidnightAdapterBuyAction>` targeting MidnightAdapterBundlesV1.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when the chain has no `bundles.midnightAdapterBundlesV1` or Midnight deployment.
 * @throws {ChainIdMismatchError} when the market or a Midnight funding market targets another chain.
 * @throws {MidnightMarketAddressMismatchError} when the market or a Midnight funding market targets another Midnight
 *   deployment.
 * @throws {MidnightAdapterZeroAddressError} when `vault`, `adapter` or `funding.adapter` is the zero address.
 * @throws {MidnightAdapterInvalidVariantError} when `target.type` or `funding.type` is not a supported variant.
 * @throws {InvalidBigIntInputError} when a target amount, `maxContinuousFee`, `deadline` or an offer's `units` is
 *   not a bigint.
 * @throws {MidnightAdapterSelfFundingError} when `funding.adapter` is the order's own adapter.
 * @throws {MidnightAdapterFundingLoanTokenMismatchError} when a funding market lends another token than `market`.
 * @throws {MidnightAdapterSameMarketFundingError} when `midnightMarket` funding names the order's own market.
 * @throws {MarketIdMismatchError} when `funding.marketParams` does not match its id.
 * @throws {EmptyMidnightTakeableOffersError} when `takeableOffers` is empty.
 * @throws {MidnightOfferSideMismatchError} when any offer is lend-side.
 * @throws {MidnightTakeableOfferMarketMismatchError} when any offer belongs to another market.
 * @throws {MidnightTakeableOfferZeroSellerReceiverError} when an offer has no seller receiver.
 * @throws {NonPositiveInputError} when a target amount, `deadline` or an offer's `units` is not positive.
 * @throws {InvalidMidnightOfferParameterError} when an offer has both caps zero or nonzero, or expiry before start.
 * @throws {NegativeInputError} when a takeable offer cap or `maxContinuousFee` is negative.
 * @throws {InputExceedsMaxError} when a target amount or an offer cap exceeds `uint128`, or when
 *   `maxContinuousFee` or `deadline` exceeds `uint256`.
 * @throws {MidnightTakeBoundTooLooseError} when the target's slippage bound is more than 10% looser than the outcome of filling it across the supplied offers, best price first.
 * @throws {UnboundedMidnightTakeInputError} when `target.units`, `target.maxBuyerAssets` or `deadline` is
 *   `maxUint256`.
 * @throws {MidnightCalldataEncodingError} when an input cannot be ABI-encoded, such as a malformed address,
 *   `bytes32` or out-of-range integer.
 * @example
 * ```ts
 * import { midnightAdapterBuy, type MidnightAdapterBuyParams } from "@morpho-org/morpho-sdk/unaudited";
 * import type { Address, PublicClient } from "viem";
 * import type { Market } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const client: PublicClient;
 * declare const vault: Address;
 * declare const adapter: Address;
 * declare const marketData: Market;
 * declare const takeableOffers: MidnightAdapterBuyParams["takeableOffers"];
 * const tx = midnightAdapterBuy({
 *   chainId: 8453,
 *   vault,
 *   // A MidnightAdapter built from vault-v2@d3fd441 (the deployed Base factory) or later.
 *   adapter,
 *   market: marketData.params,
 *   target: { type: "assets", assets: 1_000_000n, minUnits: 1_010_000n },
 *   funding: { type: "idle" },
 *   // calldata-verifier's vault_v2.midnight_adapter_buy accepts non-reduce-only fills from one group and one
 *   // maker other than the allocator, adapter or vault: filter the quote as the package README's adapter buy
 *   // example does, or the signing pipeline rejects the call.
 *   takeableOffers,
 *   maxContinuousFee: 0n,
 *   deadline: (await client.getBlock()).timestamp + 600n,
 * });
 * // tx.to is the registered MidnightAdapterBundlesV1; send it from an allocator of the adapter's vault.
 * ```
 */
export const midnightAdapterBuy = (
  params: MidnightAdapterBuyParams,
): Readonly<Transaction<MidnightAdapterBuyAction>> => {
  const { chainId, vault, adapter, market, target, takeableOffers } = params;
  const bundle = getChainAddress(chainId, 'bundles.midnightAdapterBundlesV1');
  // Reject markets from another chain deployment before checking offers against them.
  validateMidnightMarket({ market, chainId });
  validateMidnightAddress('vault', vault);
  if (isAddressEqual(vault, zeroAddress)) {
    throw new MidnightAdapterZeroAddressError('vault');
  }
  validateMidnightAddress('adapter', adapter);
  if (isAddressEqual(adapter, zeroAddress)) {
    throw new MidnightAdapterZeroAddressError();
  }
  // A JavaScript caller can pass a missing or non-object variant; report it as an unknown variant.
  const targetType = variantType(target);
  if (targetType !== 'assets' && targetType !== 'units') {
    throw new MidnightAdapterInvalidVariantError('target.type', targetType);
  }
  const fundingType = variantType(params.funding);
  if (!BUY_FUNDING_TYPES.includes(fundingType)) {
    throw new MidnightAdapterInvalidVariantError('funding.type', fundingType);
  }
  const funding = encodeFunding({
    funding: params.funding,
    adapter,
    chainId,
    loanToken: MarketUtils.toStruct(market).loanToken,
    marketId: encodeMidnightMarketId(market),
  });
  const marketId = validateTakeableOffers({
    market,
    takeableOffers,
    expectedBuy: false,
  });
  validateMidnightTakeableOfferBounds(takeableOffers);
  validateAdapterFillUnits(takeableOffers);

  if (target.type === 'assets') {
    requireAdapterBigInt('target.assets', target.assets);
    requireAdapterBigInt('target.minUnits', target.minUnits);
    validatePositiveInput('target.assets', target.assets);
    validatePositiveInput('target.minUnits', target.minUnits);
    validateMidnightUint128Field('target.assets', target.assets);
    validateMidnightUint128Field('target.minUnits', target.minUnits);
  } else {
    requireAdapterBigInt('target.units', target.units);
    requireAdapterBigInt('target.maxBuyerAssets', target.maxBuyerAssets);
    if (target.units === maxUint256) {
      throw new UnboundedMidnightTakeInputError('target.units');
    }
    if (target.maxBuyerAssets === maxUint256) {
      throw new UnboundedMidnightTakeInputError('target.maxBuyerAssets');
    }
    validatePositiveInput('target.units', target.units);
    validatePositiveInput('target.maxBuyerAssets', target.maxBuyerAssets);
    validateMidnightUint128Field('target.units', target.units);
    validateMidnightUint128Field('target.maxBuyerAssets', target.maxBuyerAssets);
  }
  // Validation only; rejects a bound that gives no protection against the supplied offers.
  validateMidnightTakeBound({
    side: 'buy',
    target,
    takeableOffers,
    referralFeePct: 0n,
    repayEnabled: false,
    settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE,
  });
  requireAdapterBigInt('maxContinuousFee', params.maxContinuousFee);
  const maxContinuousFee = parseUint256('maxContinuousFee', params.maxContinuousFee);
  requireAdapterBigInt('deadline', params.deadline);
  if (params.deadline === maxUint256) {
    throw new UnboundedMidnightTakeInputError('deadline');
  }
  const deadline = parseDeadline(params.deadline);

  const snapshot = snapshotMidnightTakeParams({
    direction: 'buy',
    market,
    target,
    takeableOffers,
    metadata: params.metadata,
  });
  const common = [snapshot.takeableOffers, funding.data, maxContinuousFee, deadline] as const;
  let tx = {
    to: bundle,
    value: 0n,
    data:
      snapshot.target.type === 'assets'
        ? encodeMidnightCalldata({
            abi: midnightAdapterBundlesV1Abi,
            functionName: 'midnightAdapterBundlesV1BuyWithAssetsTarget',
            args: [
              adapter, // adapter
              snapshot.market, // market
              snapshot.target.assets, // targetBuyerAssets
              snapshot.target.minUnits, // minUnits
              ...common, // offerFills, takerCallbackData, maxContinuousFee, deadline
            ],
          })
        : encodeMidnightCalldata({
            abi: midnightAdapterBundlesV1Abi,
            functionName: 'midnightAdapterBundlesV1BuyWithUnitsTarget',
            args: [
              adapter, // adapter
              snapshot.market, // market
              snapshot.target.units, // targetUnits
              snapshot.target.maxBuyerAssets, // maxBuyerAssets
              ...common, // offerFills, takerCallbackData, maxContinuousFee, deadline
            ],
          }),
  };
  if (snapshot.metadata) {
    tx = addTransactionMetadata(tx, snapshot.metadata);
  }

  return deepFreeze({
    ...tx,
    action: {
      type: 'midnightAdapterBuy',
      args: {
        vault,
        adapter,
        market: marketId,
        target: snapshot.target,
        funding: funding.args,
        takeableOffers: snapshot.takeableOffers.length,
        maxContinuousFee,
        deadline,
      },
    },
  });
};
