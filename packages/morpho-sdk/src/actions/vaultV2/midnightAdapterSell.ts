import type { MarketInput } from '@morpho-org/midnight-sdk';

import { deepFreeze, getChainAddress } from '@morpho-org/morpho-ts';
import { type Address, isAddressEqual, maxUint256, zeroAddress } from 'viem';

import type { MidnightTakeableOffer } from '../midnight/types.js';

import { midnightAdapterBundlesV1Abi } from '../../abis.js';
import {
  encodeMidnightCalldata,
  encodeMidnightMarketId,
} from '../../helpers/encodeMidnightCalldata.js';
import { addTransactionMetadata } from '../../helpers/index.js';
import { parseDeadline } from '../../helpers/parse.js';
import { validateMidnightAddress } from '../../helpers/validateMidnightAccount.js';
import {
  requireAdapterBigInt,
  validateAdapterParentVault,
  validateAdapterFillUnits,
  validateAdapterPriceLimit,
  validateAdapterSellOfferPrices,
  validateAdapterTarget,
} from '../../helpers/validateMidnightAdapterOrder.js';
import { validateMidnightTakeableOfferBounds } from '../../helpers/validateMidnightBounds.js';
import { validateMidnightMarket } from '../../helpers/validateMidnightMarket.js';
import { validateTakeableOffers } from '../../helpers/validateTakeableOffers.js';
import {
  type MidnightAdapterSellAction,
  type MidnightAdapterSellTarget,
  type Metadata,
  type Transaction,
  UnboundedMidnightTakeInputError,
} from '../../types/index.js';
import {
  MidnightAdapterInvalidVariantError,
  MidnightAdapterZeroAddressError,
} from '../../types/index.js';
import { snapshotMidnightOrder } from '../midnight/parse.js';

/**
 * Parameters of {@link midnightAdapterSell}: a market order that sells a Vault V2 MidnightAdapter's credit for the vault.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterSellParams } from "@morpho-org/morpho-sdk";
 * import { maxUint256, type Address } from "viem";
 * import type { MarketInput } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const vault: Address;
 * declare const parentVault: Address;
 * declare const adapter: Address;
 * declare const market: MarketInput;
 * declare const takeableOffers: MidnightAdapterSellParams["takeableOffers"];
 * declare const now: bigint; // Latest block timestamp, in seconds.
 * const params: MidnightAdapterSellParams = {
 *   chainId: 8453,
 *   vault,
 *   parentVault,
 *   adapter,
 *   market,
 *   target: { type: "units", units: maxUint256, maxUnfilledUnits: 0n, minSellerPrice: 980_000_000_000_000_000n },
 *   // calldata-verifier's vault_v2.midnight_adapter_sell accepts non-reduce-only fills from one group and one
 *   // maker other than the allocator, adapter or vault: filter the quote, or the signing pipeline rejects the call.
 *   takeableOffers,
 *   deadline: now + 600n,
 * };
 * ```
 */
export interface MidnightAdapterSellParams {
  /** Result of parentVault() read from the selected adapter. */
  readonly parentVault: Address;

  readonly chainId: number;
  /**
   * Vault V2 the order sells for. Not encoded: evm-simulation fails the sell when the adapter's `parentVault()`
   * differs.
   */
  readonly vault: Address;
  /** MidnightAdapter whose credit is sold; the bundle pays the proceeds to its parent vault. */
  readonly adapter: Address;
  readonly market: MarketInput;
  /**
   * Loan assets the vault receives, or credit units sold, with the accepted shortfall and the lowest average price.
   * `units: maxUint256` sells all the adapter's credit.
   */
  readonly target: MidnightAdapterSellTarget;
  /** ABI-ready lend-side offers; may be empty when repaid credit withdrawn at par covers the target. */
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  /** Bounded bundle execution deadline timestamp. */
  readonly deadline: bigint;
  readonly metadata?: Metadata;
}

/**
 * Encodes a MidnightAdapterBundlesV1 sell of a Vault V2 MidnightAdapter's Midnight credit.
 *
 * The bundle first withdraws as much of the adapter's credit at par as the target and the market's repaid liquidity
 * allow, then sells the rest of the target to lend-side offers, taking them in order and skipping a take that
 * reverts. The vault receives every loan asset through the adapter, so the sender approves nothing and sends no
 * value. A units target encodes `midnightAdapterBundlesV1SellWithUnitsTarget`; `units: maxUint256` sells all the
 * adapter's credit. An assets target encodes `midnightAdapterBundlesV1SellWithAssetsTarget`. The bundle reverts when
 * the order stops further below its target than the accepted shortfall, or when the average price over the units sold
 * is below `minSellerPrice`. That average counts credit withdrawn at par at one asset per unit, so the builder also
 * reserves the maximum settlement fee (0.005 per unit) before comparing each offer with the floor. The sender must be an allocator of the
 * adapter's parent vault and the bundle must be one too; the builder reads no state and does not check either. To
 * fill offers, the adapter must be an allocator or sentinel of that vault, and it must be built from vault-v2 #1430 or
 * later (the SDK pins 600b2cc), whose `take` returns `(buyerAssets, sellerAssets)`. Adapters built before that
 * change return nothing from `take`, so a sell that fills offers fails with them.
 *
 * @param params - Vault, adapter, market, sell target, offers and bundle deadline.
 * @param params.chainId - Chain id used to resolve `bundles.midnightAdapterBundlesV1` and Midnight.
 * @param params.vault - Vault V2 the order sells for; checked against the supplied parent vault.
 * @param params.parentVault - Read parentVault() independently from the order adapter.
 * @throws {MidnightAdapterVaultMismatchError} when the adapter belongs to another vault.
 * @param params.adapter - MidnightAdapter whose credit is sold.
 * @param params.market - Midnight market of the adapter's credit and of every offer.
 * @param params.target - `{ type: "assets", assets, maxUnfilledAssets, minSellerPrice }` or
 *   `{ type: "units", units, maxUnfilledUnits, minSellerPrice }`; see {@link MidnightAdapterSellTarget}.
 * @param params.takeableOffers - ABI-ready lend-side offers; may be empty.
 * @param params.deadline - Bounded bundle execution deadline timestamp. Not checked against the clock.
 * @param params.metadata - Optional analytics metadata appended to calldata.
 * @returns A deep-frozen `Transaction<MidnightAdapterSellAction>` targeting MidnightAdapterBundlesV1.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when the chain has no `bundles.midnightAdapterBundlesV1` or Midnight deployment.
 * @throws {ChainIdMismatchError} when the market targets another chain.
 * @throws {MidnightMarketAddressMismatchError} when the market targets another Midnight deployment.
 * @throws {MidnightAdapterZeroAddressError} when `vault` or `adapter` is the zero address.
 * @throws {MidnightAdapterInvalidVariantError} when `target.type` is neither `"assets"` nor `"units"`.
 * @throws {InvalidBigIntInputError} when a target field, `deadline` or an offer's `units` is not a bigint.
 * @throws {MidnightOfferSideMismatchError} when any offer is not lend-side.
 * @throws {MidnightTakeableOfferMarketMismatchError} when any offer belongs to another market.
 * @throws {NonPositiveInputError} when the target amount, `minSellerPrice`, `deadline` or an offer's
 *   `units` is not positive.
 * @throws {InvalidMidnightOfferParameterError} when an offer has both caps zero or nonzero, or expiry before start.
 * @throws {NegativeInputError} when a takeable offer cap or the accepted shortfall is negative.
 * @throws {InputExceedsMaxError} when a target amount other than `units: maxUint256`, the accepted shortfall or an
 *   offer cap exceeds `uint128`, when the shortfall is not below a finite target, when `minSellerPrice` exceeds one
 *   loan asset per unit (WAD), or when `deadline` exceeds `uint256`.
 * @throws {MidnightAdapterOfferBelowMinPriceError} when an offer's price after reserving the maximum settlement fee is below
 *   `minSellerPrice`.
 * @throws {MidnightAdapterPriceLimitTooLooseError} when `minSellerPrice` is more than 10% below the average price of
 *   filling the target, or the smallest part of it the shortfall accepts, across the supplied offers, best price first.
 * @throws {UnboundedMidnightTakeInputError} when `deadline` is `maxUint256`.
 * @throws {MidnightCalldataEncodingError} when an input cannot be ABI-encoded, such as a malformed address,
 *   `bytes32` or out-of-range integer.
 * @example
 * ```ts
 * import { maxUint256 } from "viem";
 * import { midnightAdapterSell, type MidnightAdapterSellParams } from "@morpho-org/morpho-sdk";
 * import type { Address, PublicClient } from "viem";
 * import type { Market } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const client: PublicClient;
 * declare const vault: Address;
 * declare const parentVault: Address;
 * declare const adapter: Address;
 * declare const marketData: Market;
 * declare const takeableOffers: MidnightAdapterSellParams["takeableOffers"];
 * const tx = midnightAdapterSell({
 *   chainId: 8453,
 *   vault,
 *   parentVault,
 *   // A MidnightAdapter built from vault-v2 #1430 or later, whose take returns (buyerAssets, sellerAssets).
 *   adapter,
 *   market: marketData.params,
 *   target: { type: "units", units: maxUint256, maxUnfilledUnits: 0n, minSellerPrice: 980_000_000_000_000_000n },
 *   // calldata-verifier's vault_v2.midnight_adapter_sell accepts non-reduce-only fills from one group and one
 *   // maker other than the allocator, adapter or vault: filter the quote, or the signing pipeline rejects the call.
 *   takeableOffers,
 *   deadline: (await client.getBlock()).timestamp + 600n,
 * });
 * // tx.to is the registered MidnightAdapterBundlesV1; send it from an allocator of the adapter's vault.
 * ```
 */
export const midnightAdapterSell = (
  params: MidnightAdapterSellParams,
): Readonly<Transaction<MidnightAdapterSellAction>> => {
  const tx = encodeMidnightAdapterSell(params);
  // The entity reads this state itself before releasing the transaction.
  validateAdapterParentVault(params, params.parentVault);
  return tx;
};

/** Encodes an order whose onchain checks are owned by the entity or the public builder. @internal */
export const encodeMidnightAdapterSell = (
  params: Omit<MidnightAdapterSellParams, 'parentVault'>,
): Readonly<Transaction<MidnightAdapterSellAction>> => {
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
  // A JavaScript caller can pass a missing or non-object target; report it as an unknown variant.
  const targetType: unknown =
    typeof target === 'object' && target !== null ? target.type : undefined;
  if (targetType !== 'assets' && targetType !== 'units') {
    throw new MidnightAdapterInvalidVariantError('target.type', targetType);
  }
  // An empty offer list is valid: the bundle can fill the target from repaid credit withdrawn at par.
  const marketId =
    takeableOffers.length === 0
      ? encodeMidnightMarketId(market)
      : validateTakeableOffers({ market, takeableOffers, expectedBuy: true });
  validateMidnightTakeableOfferBounds(takeableOffers);
  validateAdapterFillUnits(takeableOffers);

  validateAdapterTarget({ side: 'sell', target });
  requireAdapterBigInt('deadline', params.deadline);
  if (params.deadline === maxUint256) {
    throw new UnboundedMidnightTakeInputError('deadline');
  }
  const deadline = parseDeadline(params.deadline);
  validateAdapterSellOfferPrices({ target, takeableOffers });
  validateAdapterPriceLimit({ side: 'sell', target, takeableOffers });

  const snapshot = snapshotMidnightOrder({ market, takeableOffers, metadata: params.metadata });
  const orderTarget: MidnightAdapterSellTarget = Object.freeze(
    target.type === 'assets'
      ? {
          type: 'assets',
          assets: target.assets,
          maxUnfilledAssets: target.maxUnfilledAssets,
          minSellerPrice: target.minSellerPrice,
        }
      : {
          type: 'units',
          units: target.units,
          maxUnfilledUnits: target.maxUnfilledUnits,
          minSellerPrice: target.minSellerPrice,
        },
  );
  const common = [snapshot.takeableOffers, deadline] as const;
  let tx = {
    to: bundle,
    value: 0n,
    data:
      orderTarget.type === 'assets'
        ? encodeMidnightCalldata({
            abi: midnightAdapterBundlesV1Abi,
            functionName: 'midnightAdapterBundlesV1SellWithAssetsTarget',
            args: [
              adapter, // adapter
              snapshot.market, // market
              orderTarget.assets, // targetSellerAssets
              orderTarget.maxUnfilledAssets, // maxUnfilledSellerAssets
              orderTarget.minSellerPrice, // minSellerPrice
              ...common, // offerFills, deadline
            ],
          })
        : encodeMidnightCalldata({
            abi: midnightAdapterBundlesV1Abi,
            functionName: 'midnightAdapterBundlesV1SellWithUnitsTarget',
            args: [
              adapter, // adapter
              snapshot.market, // market
              orderTarget.units, // targetUnits
              orderTarget.maxUnfilledUnits, // maxUnfilledUnits
              orderTarget.minSellerPrice, // minSellerPrice
              ...common, // offerFills, deadline
            ],
          }),
  };
  if (snapshot.metadata) {
    tx = addTransactionMetadata(tx, snapshot.metadata);
  }

  return deepFreeze({
    ...tx,
    action: {
      type: 'midnightAdapterSell',
      args: {
        vault,
        adapter,
        market: marketId,
        target: orderTarget,
        takeableOffers: snapshot.takeableOffers.length,
        deadline,
      },
    },
  });
};
