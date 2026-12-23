import type { MarketInput } from '@morpho-org/midnight-sdk';

import { deepFreeze, getChainAddress } from '@morpho-org/morpho-ts';
import { type Address, type Hex, isAddressEqual, maxUint256, zeroAddress } from 'viem';

import type { MidnightTakeableOffer } from '../actions/midnight/types.js';

import { snapshotMidnightTakeParams } from '../actions/midnight/parse.js';
import {
  encodeMidnightCalldata,
  encodeMidnightMarketId,
} from '../helpers/encodeMidnightCalldata.js';
import { addTransactionMetadata } from '../helpers/index.js';
import { parseDeadline } from '../helpers/parse.js';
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
import { validateMidnightSellTargetBounds } from '../helpers/validateMidnightTakeFeasibility.js';
import { validatePositiveInput } from '../helpers/validatePositiveInput.js';
import { validateTakeableOffers } from '../helpers/validateTakeableOffers.js';
import {
  type BaseAction,
  type Metadata,
  type MidnightSellTarget,
  type Transaction,
  UnboundedMidnightTakeInputError,
} from '../types/index.js';
import { midnightAdapterBundlesV1Abi } from './abis.js';
import { MidnightAdapterInvalidVariantError, MidnightAdapterZeroAddressError } from './errors.js';
import { requireAdapterBigInt, validateAdapterFillUnits } from './validateOrder.js';

/**
 * Parameters of {@link midnightAdapterSell}: a market order that sells a Vault V2 MidnightAdapter's credit for the vault.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract these parameters are encoded for has not been audited.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterSellParams } from "@morpho-org/morpho-sdk/unaudited";
 * import { maxUint256, type Address } from "viem";
 * import type { MarketInput } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const vault: Address;
 * declare const adapter: Address;
 * declare const market: MarketInput;
 * declare const takeableOffers: MidnightAdapterSellParams["takeableOffers"];
 * declare const now: bigint; // Latest block timestamp, in seconds.
 * const params: MidnightAdapterSellParams = {
 *   chainId: 8453,
 *   vault,
 *   adapter,
 *   market,
 *   target: { type: "units", units: maxUint256, minSellerAssets: 990_000n },
 *   // calldata-verifier's vault_v2.midnight_adapter_sell accepts non-reduce-only fills from one group and one
 *   // maker other than the allocator, adapter or vault: filter the quote, or the signing pipeline rejects the call.
 *   takeableOffers,
 *   deadline: now + 600n,
 * };
 * ```
 */
export interface MidnightAdapterSellParams {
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
   * Loan assets the vault receives with a cap on the adapter credit sold, or credit units sold with a floor on the
   * loan assets the vault receives. `units: maxUint256` sells all the adapter's credit.
   */
  readonly target: MidnightSellTarget;
  /** ABI-ready lend-side offers; may be empty when repaid credit withdrawn at par covers the target. */
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  /** Bounded bundle execution deadline timestamp. */
  readonly deadline: bigint;
  readonly metadata?: Metadata;
}

/**
 * Metadata of a MidnightAdapterBundlesV1 sell built by {@link midnightAdapterSell}.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract this action calls has not been audited.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterSellAction, midnightAdapterSell } from "@morpho-org/morpho-sdk/unaudited";
 *
 * declare const tx: ReturnType<typeof midnightAdapterSell>;
 * const { vault, adapter, market, target } = (tx.action satisfies MidnightAdapterSellAction).args;
 * ```
 */
export interface MidnightAdapterSellAction extends BaseAction<
  'midnightAdapterSell',
  {
    /** Vault V2 the order sells for, which must be the adapter's parent vault. */
    readonly vault: Address;
    /** MidnightAdapter whose credit is sold. */
    readonly adapter: Address;
    /** Midnight market id. */
    readonly market: Hex;
    readonly target: MidnightSellTarget;
    /** Number of encoded offer fills. */
    readonly takeableOffers: number;
    readonly deadline: bigint;
  }
> {}

/**
 * Encodes a MidnightAdapterBundlesV1 sell of a Vault V2 MidnightAdapter's Midnight credit.
 *
 * The bundle first withdraws as much of the adapter's credit at par as the target and the market's repaid liquidity
 * allow, then sells the rest of the target to lend-side offers, taking them in order and skipping a take that
 * reverts. The vault receives every loan asset through the adapter, so the sender approves nothing and sends no
 * value. A units target encodes `midnightAdapterBundlesV1SellWithUnitsTarget` with `minSellerAssets` as the floor;
 * `units: maxUint256` sells all the adapter's credit. An assets target encodes
 * `midnightAdapterBundlesV1SellWithAssetsTarget` with `maxUnits` as the cap. The sender must be an allocator of the
 * adapter's parent vault and the bundle must be one too; the builder reads no state and does not check either. To
 * fill offers, the adapter must be an allocator or sentinel of that vault, and it must be built from vault-v2 #1430 or
 * later (the SDK pins 600b2cc), whose `take` returns `(buyerAssets, sellerAssets)`. Adapters built before that
 * change return nothing from `take`, so a sell that fills offers fails with them.
 *
 * **Unaudited:** the MidnightAdapterBundlesV1 contract has not been audited.
 *
 * @param params - Vault, adapter, market, sell target, offers and bundle deadline.
 * @param params.chainId - Chain id used to resolve `bundles.midnightAdapterBundlesV1` and Midnight.
 * @param params.vault - Vault V2 the order sells for; not encoded, and checked against `parentVault()` only by
 *   evm-simulation.
 * @param params.adapter - MidnightAdapter whose credit is sold.
 * @param params.market - Midnight market of the adapter's credit and of every offer.
 * @param params.target - `{ type: "assets", assets, maxUnits }` or `{ type: "units", units, minSellerAssets }`.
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
 * @throws {InvalidBigIntInputError} when a target amount, `deadline` or an offer's `units` is not a bigint.
 * @throws {MidnightOfferSideMismatchError} when any offer is not lend-side.
 * @throws {MidnightTakeableOfferMarketMismatchError} when any offer belongs to another market.
 * @throws {NonPositiveInputError} when the target amount, `maxUnits`, `minSellerAssets`, `deadline` or an offer's
 *   `units` is not positive.
 * @throws {InvalidMidnightOfferParameterError} when an offer has both caps zero or nonzero, or expiry before start.
 * @throws {NegativeInputError} when a takeable offer cap is negative.
 * @throws {InputExceedsMaxError} when a target amount other than `units: maxUint256`, `minSellerAssets`,
 *   `maxUnits` or an offer cap exceeds `uint128`, or when `deadline` exceeds `uint256`.
 * @throws {MidnightTakeBoundTooLooseError} when the target's slippage bound is more than 10% looser than the outcome of filling it across the supplied offers, best price first.
 * @throws {UnboundedMidnightTakeInputError} when `target.maxUnits` or `deadline` is `maxUint256`.
 * @throws {MidnightTakeTargetUnreachableError} when `target.minSellerAssets` exceeds `target.units` or
 *   `target.maxUnits` is below `target.assets`, since a unit sells for at most one asset.
 * @throws {MidnightCalldataEncodingError} when an input cannot be ABI-encoded, such as a malformed address,
 *   `bytes32` or out-of-range integer.
 * @example
 * ```ts
 * import { maxUint256 } from "viem";
 * import { midnightAdapterSell, type MidnightAdapterSellParams } from "@morpho-org/morpho-sdk/unaudited";
 * import type { Address, PublicClient } from "viem";
 * import type { Market } from "@morpho-org/morpho-sdk/midnight/entities";
 *
 * declare const client: PublicClient;
 * declare const vault: Address;
 * declare const adapter: Address;
 * declare const marketData: Market;
 * declare const takeableOffers: MidnightAdapterSellParams["takeableOffers"];
 * const tx = midnightAdapterSell({
 *   chainId: 8453,
 *   vault,
 *   // A MidnightAdapter built from vault-v2 #1430 or later, whose take returns (buyerAssets, sellerAssets).
 *   adapter,
 *   market: marketData.params,
 *   target: { type: "units", units: maxUint256, minSellerAssets: 990_000n },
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

  if (target.type === 'assets') {
    requireAdapterBigInt('target.assets', target.assets);
    requireAdapterBigInt('target.maxUnits', target.maxUnits);
    validatePositiveInput('target.assets', target.assets);
    if (target.maxUnits === maxUint256) {
      throw new UnboundedMidnightTakeInputError('target.maxUnits');
    }
    validatePositiveInput('target.maxUnits', target.maxUnits);
    validateMidnightUint128Field('target.assets', target.assets);
    validateMidnightUint128Field('target.maxUnits', target.maxUnits);
  } else {
    requireAdapterBigInt('target.units', target.units);
    requireAdapterBigInt('target.minSellerAssets', target.minSellerAssets);
    // `maxUint256` is the bundle's sentinel for all the adapter's credit.
    if (target.units !== maxUint256) {
      validatePositiveInput('target.units', target.units);
      validateMidnightUint128Field('target.units', target.units);
    }
    validatePositiveInput('target.minSellerAssets', target.minSellerAssets);
    validateMidnightUint128Field('target.minSellerAssets', target.minSellerAssets);
  }
  requireAdapterBigInt('deadline', params.deadline);
  if (params.deadline === maxUint256) {
    throw new UnboundedMidnightTakeInputError('deadline');
  }
  const deadline = parseDeadline(params.deadline);
  // The bundle takes no referral fee.
  validateMidnightSellTargetBounds({ target, referralFeePct: 0n });
  // Validation only; rejects a bound that gives no protection against the supplied offers.
  validateMidnightTakeBound({
    side: 'sell',
    target,
    takeableOffers,
    referralFeePct: 0n,
    settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE,
  });

  const snapshot = snapshotMidnightTakeParams({
    direction: 'sell',
    market,
    target,
    takeableOffers,
    metadata: params.metadata,
  });
  const common = [snapshot.takeableOffers, deadline] as const;
  let tx = {
    to: bundle,
    value: 0n,
    data:
      snapshot.target.type === 'assets'
        ? encodeMidnightCalldata({
            abi: midnightAdapterBundlesV1Abi,
            functionName: 'midnightAdapterBundlesV1SellWithAssetsTarget',
            args: [
              adapter, // adapter
              snapshot.market, // market
              snapshot.target.assets, // targetSellerAssets
              snapshot.target.maxUnits, // maxUnits
              ...common, // offerFills, deadline
            ],
          })
        : encodeMidnightCalldata({
            abi: midnightAdapterBundlesV1Abi,
            functionName: 'midnightAdapterBundlesV1SellWithUnitsTarget',
            args: [
              adapter, // adapter
              snapshot.market, // market
              snapshot.target.units, // targetUnits
              snapshot.target.minSellerAssets, // minSellerAssets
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
        target: snapshot.target,
        takeableOffers: snapshot.takeableOffers.length,
        deadline,
      },
    },
  });
};
