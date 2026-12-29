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

import type { MidnightTakeableOffer } from '../midnight/types.js';

import { midnightAdapterBundlesV1Abi } from '../../abis.js';
import {
  encodeMidnightCalldata,
  encodeMidnightMarketId,
  wrapMidnightEncoding,
} from '../../helpers/encodeMidnightCalldata.js';
import { addTransactionMetadata } from '../../helpers/index.js';
import { parseBlueMarket, parseDeadline, parseUint256 } from '../../helpers/parse.js';
import { validateMidnightAddress } from '../../helpers/validateMidnightAccount.js';
import {
  requireAdapterBigInt,
  validateAdapterParentVault,
  validateAdapterFillUnits,
  validateAdapterPriceLimit,
  validateAdapterTarget,
} from '../../helpers/validateMidnightAdapterOrder.js';
import { validateMidnightTakeableOfferBounds } from '../../helpers/validateMidnightBounds.js';
import { validateMidnightMarket } from '../../helpers/validateMidnightMarket.js';
import { validateMidnightContinuousFeeCeiling } from '../../helpers/validateMidnightTakeFeasibility.js';
import { validateTakeableOffers } from '../../helpers/validateTakeableOffers.js';
import {
  type MidnightAdapterBuyAction,
  type MidnightAdapterBuyFunding,
  type MidnightAdapterBuyTarget,
  type Metadata,
  type Transaction,
  UnboundedMidnightTakeInputError,
} from '../../types/index.js';
import {
  MidnightAdapterFundingLoanTokenMismatchError,
  MidnightAdapterInvalidVariantError,
  MidnightAdapterSameMarketFundingError,
  MidnightAdapterSelfFundingError,
  MidnightAdapterZeroAddressError,
} from '../../types/index.js';
import { snapshotMidnightOrder } from '../midnight/parse.js';

/**
 * Parameters of {@link midnightAdapterBuy}: a market order that buys Midnight credit for a Vault V2 MidnightAdapter.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterBuyParams } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 * import type { MarketInput } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const vault: Address;
 * declare const parentVault: Address;
 * declare const continuousFee: bigint;
 * declare const adapter: Address;
 * declare const market: MarketInput;
 * declare const takeableOffers: MidnightAdapterBuyParams["takeableOffers"];
 * declare const now: bigint; // Latest block timestamp, in seconds.
 * const params: MidnightAdapterBuyParams = {
 *   chainId: 8453,
 *   vault,
 *   parentVault,
 *   continuousFee,
 *   adapter,
 *   market,
 *   target: { type: "assets", assets: 1_000_000n, maxUnfilledAssets: 0n, maxBuyerPrice: 990_000_000_000_000_000n },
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
  /** Result of parentVault() read from the selected adapter. */
  readonly parentVault: Address;
  /** Effective continuous fee read for this market at the same block. */
  readonly continuousFee: bigint;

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
   * Loan assets the vault pays, or credit units bought, with the accepted shortfall and the highest average price.
   */
  readonly target: MidnightAdapterBuyTarget;
  /** Source of the loan assets the vault pays, encoded for every offer. */
  readonly funding: MidnightAdapterBuyFunding;
  /** ABI-ready borrow-side (sell) offers, taken in order. */
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  /** Largest market continuous fee accepted, checked by the bundle before each fill. */
  readonly maxContinuousFee: bigint;
  /** Bounded bundle execution deadline timestamp. */
  readonly deadline: bigint;
  readonly metadata?: Metadata;
}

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
 * through the adapter, which finds them where `funding` says, so the sender approves nothing and sends no value. The
 * bundle takes one funding source per offer; the builder encodes the order's `funding` for each. A units target
 * encodes `midnightAdapterBundlesV1BuyWithUnitsTarget` and an assets target
 * `midnightAdapterBundlesV1BuyWithAssetsTarget`. The bundle reverts when the order stops further below its target than
 * the accepted shortfall, or when the average price over the units bought exceeds `maxBuyerPrice`. The sender must be an
 * allocator of the adapter's parent vault and the bundle must be one too; the builder reads no state and does not
 * check either, nor whether a funding adapter belongs to the vault. The adapter itself must be an allocator of that
 * vault, and it must be built from vault-v2@d3fd441 (the deployed Base factory) or later, which decodes the
 * three-field `takerCallbackData` and has `maxMarkets()`. Adapters built before vault-v2 #1430 return nothing from
 * `take`, so a buy fails with them.
 *
 * @param params - Vault, adapter, market, buy target, funding source, offers, fee ceiling and bundle deadline.
 * @param params.chainId - Chain id used to resolve `bundles.midnightAdapterBundlesV1` and Midnight.
 * @param params.vault - Vault V2 the order buys for; checked against the supplied parent vault.
 * @param params.parentVault - Read parentVault() independently from the order adapter.
 * @throws {MidnightAdapterVaultMismatchError} when the adapter belongs to another vault.
 * @param params.adapter - MidnightAdapter that buys the credit.
 * @param params.market - Midnight market of the bought credit and of every offer.
 * @param params.target - `{ type: "assets", assets, maxUnfilledAssets, maxBuyerPrice }` or
 *   `{ type: "units", units, maxUnfilledUnits, maxBuyerPrice }`; see {@link MidnightAdapterBuyTarget}.
 * @param params.funding - Source of the loan assets the vault pays; see {@link MidnightAdapterBuyFunding}.
 * @param params.takeableOffers - ABI-ready borrow-side offers; at least one.
 * @param params.continuousFee - Effective market fee at the same block as the adapter read.
 * @throws {MidnightContinuousFeeAboveMaxError} when the market fee exceeds the cap.
 * @throws {MidnightContinuousFeeCeilingTooLooseError} when the cap exceeds the market fee by more than 10%.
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
 * @throws {InvalidBigIntInputError} when a target field, `maxContinuousFee`, `deadline` or an offer's `units` is
 *   not a bigint.
 * @throws {MidnightAdapterSelfFundingError} when `funding.adapter` is the order's own adapter.
 * @throws {MidnightAdapterFundingLoanTokenMismatchError} when a funding market lends another token than `market`.
 * @throws {MidnightAdapterSameMarketFundingError} when `midnightMarket` funding names the order's own market.
 * @throws {MarketIdMismatchError} when `funding.marketParams` does not match its id.
 * @throws {EmptyMidnightTakeableOffersError} when `takeableOffers` is empty.
 * @throws {MidnightOfferSideMismatchError} when any offer is lend-side.
 * @throws {MidnightTakeableOfferMarketMismatchError} when any offer belongs to another market.
 * @throws {MidnightTakeableOfferZeroSellerReceiverError} when an offer has no seller receiver.
 * @throws {NonPositiveInputError} when the target amount, `maxBuyerPrice`, `deadline` or an offer's `units` is not
 *   positive.
 * @throws {InvalidMidnightOfferParameterError} when an offer has both caps zero or nonzero, or expiry before start.
 * @throws {NegativeInputError} when a takeable offer cap, the accepted shortfall or `maxContinuousFee` is negative.
 * @throws {InputExceedsMaxError} when a target amount, the accepted shortfall or an offer cap exceeds `uint128`, when
 *   the shortfall is not below the target, when `maxBuyerPrice` exceeds one loan asset per unit (WAD), or when
 *   `maxContinuousFee` or `deadline` exceeds `uint256`.
 * @throws {MidnightAdapterPriceLimitTooLooseError} when `maxBuyerPrice` is more than 10% above the average price of
 *   filling the target, or the smallest part of it the shortfall accepts, across the supplied offers, best price first.
 * @throws {UnboundedMidnightTakeInputError} when `target.units` or `deadline` is `maxUint256`.
 * @throws {MidnightCalldataEncodingError} when an input cannot be ABI-encoded, such as a malformed address,
 *   `bytes32` or out-of-range integer.
 * @example
 * ```ts
 * import { midnightAdapterBuy, type MidnightAdapterBuyParams } from "@morpho-org/morpho-sdk";
 * import type { Address, PublicClient } from "viem";
 * import type { Market } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const client: PublicClient;
 * declare const vault: Address;
 * declare const parentVault: Address;
 * declare const continuousFee: bigint;
 * declare const adapter: Address;
 * declare const marketData: Market;
 * declare const takeableOffers: MidnightAdapterBuyParams["takeableOffers"];
 * const tx = midnightAdapterBuy({
 *   chainId: 8453,
 *   vault,
 *   parentVault,
 *   continuousFee,
 *   // A MidnightAdapter built from vault-v2@d3fd441 (the deployed Base factory) or later.
 *   adapter,
 *   market: marketData.params,
 *   target: { type: "assets", assets: 1_000_000n, maxUnfilledAssets: 0n, maxBuyerPrice: 990_000_000_000_000_000n },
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
  const tx = encodeMidnightAdapterBuy(params);
  // The entity reads this state itself before releasing the transaction.
  validateAdapterParentVault(params, params.parentVault);
  requireAdapterBigInt('continuousFee', params.continuousFee);
  validateMidnightContinuousFeeCeiling(params);
  return tx;
};

/** Encodes an order whose onchain checks are owned by the entity or the public builder. @internal */
export const encodeMidnightAdapterBuy = (
  params: Omit<MidnightAdapterBuyParams, 'parentVault' | 'continuousFee'>,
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

  validateAdapterTarget({ side: 'buy', target });
  validateAdapterPriceLimit({ side: 'buy', target, takeableOffers });
  requireAdapterBigInt('maxContinuousFee', params.maxContinuousFee);
  const maxContinuousFee = parseUint256('maxContinuousFee', params.maxContinuousFee);
  requireAdapterBigInt('deadline', params.deadline);
  if (params.deadline === maxUint256) {
    throw new UnboundedMidnightTakeInputError('deadline');
  }
  const deadline = parseDeadline(params.deadline);

  const snapshot = snapshotMidnightOrder({ market, takeableOffers, metadata: params.metadata });
  const orderTarget: MidnightAdapterBuyTarget = Object.freeze(
    target.type === 'assets'
      ? {
          type: 'assets',
          assets: target.assets,
          maxUnfilledAssets: target.maxUnfilledAssets,
          maxBuyerPrice: target.maxBuyerPrice,
        }
      : {
          type: 'units',
          units: target.units,
          maxUnfilledUnits: target.maxUnfilledUnits,
          maxBuyerPrice: target.maxBuyerPrice,
        },
  );
  const common = [
    snapshot.takeableOffers,
    // The bundle reads one funding source per offer; the order's single source funds each of them.
    snapshot.takeableOffers.map(() => funding.data),
    maxContinuousFee,
    deadline,
  ] as const;
  let tx = {
    to: bundle,
    value: 0n,
    data:
      orderTarget.type === 'assets'
        ? encodeMidnightCalldata({
            abi: midnightAdapterBundlesV1Abi,
            functionName: 'midnightAdapterBundlesV1BuyWithAssetsTarget',
            args: [
              adapter, // adapter
              snapshot.market, // market
              orderTarget.assets, // targetBuyerAssets
              orderTarget.maxUnfilledAssets, // maxUnfilledBuyerAssets
              orderTarget.maxBuyerPrice, // maxBuyerPrice
              ...common, // offerFills, takerCallbackData, maxContinuousFee, deadline
            ],
          })
        : encodeMidnightCalldata({
            abi: midnightAdapterBundlesV1Abi,
            functionName: 'midnightAdapterBundlesV1BuyWithUnitsTarget',
            args: [
              adapter, // adapter
              snapshot.market, // market
              orderTarget.units, // targetUnits
              orderTarget.maxUnfilledUnits, // maxUnfilledUnits
              orderTarget.maxBuyerPrice, // maxBuyerPrice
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
        target: orderTarget,
        funding: funding.args,
        takeableOffers: snapshot.takeableOffers.length,
        maxContinuousFee,
        deadline,
      },
    },
  });
};
