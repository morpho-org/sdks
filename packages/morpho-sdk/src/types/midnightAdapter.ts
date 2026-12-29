import type { MarketId, MarketParams } from '@morpho-org/blue-sdk';
import type { MarketInput } from '@morpho-org/midnight-sdk';
import type { Address, Hex } from 'viem';

import type { ActionOutput, BaseAction, Transaction } from './action.js';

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
 * @example
 * ```ts
 * import type { MidnightAdapterBuyFunding } from "@morpho-org/morpho-sdk";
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
 * Target of a {@link midnightAdapterBuy}: loan assets the vault pays, or credit units bought, with the shortfall the
 * order accepts and a cap on its average price.
 *
 * - `maxUnfilledAssets` or `maxUnfilledUnits`: how far below the target the order may stop without reverting. `0n`
 *   fills the target or reverts.
 * - `maxBuyerPrice`: highest average loan assets paid per unit, WAD-scaled and settlement fee included, over the units
 *   actually bought. The bundle takes offers in the order given: sort them best price first.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterBuyTarget } from "@morpho-org/morpho-sdk";
 *
 * // Spend 1,000,000 assets at 0.99 per unit or better on average, or revert.
 * const target: MidnightAdapterBuyTarget = {
 *   type: "assets",
 *   assets: 1_000_000n,
 *   maxUnfilledAssets: 0n,
 *   maxBuyerPrice: 990_000_000_000_000_000n,
 * };
 * ```
 */
export type MidnightAdapterBuyTarget =
  | {
      readonly type: 'assets';
      readonly assets: bigint;
      readonly maxUnfilledAssets: bigint;
      readonly maxBuyerPrice: bigint;
    }
  | {
      readonly type: 'units';
      readonly units: bigint;
      readonly maxUnfilledUnits: bigint;
      readonly maxBuyerPrice: bigint;
    };

/**
 * Metadata of a MidnightAdapterBundlesV1 buy built by {@link midnightAdapterBuy}. Markets are reported by id: a
 * Midnight market id for `market` and Midnight funding, and a Morpho Blue market id for MorphoMarketV1Adapter
 * funding.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterBuyAction, midnightAdapterBuy } from "@morpho-org/morpho-sdk";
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
    readonly target: MidnightAdapterBuyTarget;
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

/**
 * Target of a {@link midnightAdapterSell}: loan assets the vault receives, or credit units sold, with the shortfall the
 * order accepts and a floor on its average price.
 *
 * - `maxUnfilledAssets` or `maxUnfilledUnits`: how far below the target the order may stop without reverting. `0n`
 *   fills the target or reverts.
 * - `minSellerPrice`: lowest average loan assets received per unit, WAD-scaled, over the units actually sold. Credit
 *   withdrawn at par counts at one asset per unit. Each offer must meet the floor after reserving the maximum
 *   settlement fee (0.005 per unit).
 *
 * `units: maxUint256` sells all the adapter's credit; `maxUnfilledUnits` is then subtracted from that credit.
 * {@link midnightAdapterSell} cannot know the credit, so it compares `minSellerPrice` with the average price of every
 * supplied offer; `MorphoVaultV2MidnightAdapter`'s `getRequirements()` repeats the check of every sell for the credit it
 * reads and the part of it withdrawn at par. The bundle takes offers in the order given: sort them best price first.
 * The contract reads that credit at execution, so the order succeeds without selling anything if the credit has fallen to
 * `maxUnfilledUnits` or below. Pass `0n`, or a finite target, when the sell must make progress.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterSellTarget } from "@morpho-org/morpho-sdk";
 *
 * // Sell 1,000,000 units at 0.98 or better on average, leaving at most 50,000 unsold.
 * const target: MidnightAdapterSellTarget = {
 *   type: "units",
 *   units: 1_000_000n,
 *   maxUnfilledUnits: 50_000n,
 *   minSellerPrice: 980_000_000_000_000_000n,
 * };
 * ```
 */
export type MidnightAdapterSellTarget =
  | {
      readonly type: 'assets';
      readonly assets: bigint;
      readonly maxUnfilledAssets: bigint;
      readonly minSellerPrice: bigint;
    }
  | {
      readonly type: 'units';
      readonly units: bigint;
      readonly maxUnfilledUnits: bigint;
      readonly minSellerPrice: bigint;
    };

/**
 * Metadata of a MidnightAdapterBundlesV1 sell built by {@link midnightAdapterSell}.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterSellAction, midnightAdapterSell } from "@morpho-org/morpho-sdk";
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
    readonly target: MidnightAdapterSellTarget;
    /** Number of encoded offer fills. */
    readonly takeableOffers: number;
    readonly deadline: bigint;
  }
> {}

/**
 * Lazy result of a `MorphoVaultV2MidnightAdapter` order, which needs no approval or signature.
 *
 * @example
 * ```ts
 * import type { MidnightAdapterOrderOutput, MidnightAdapterSellAction } from "@morpho-org/morpho-sdk";
 *
 * declare const order: MidnightAdapterOrderOutput<MidnightAdapterSellAction>;
 * const tx = await order.buildCheckedTx();
 * ```
 */
export interface MidnightAdapterOrderOutput<
  TAction extends MidnightAdapterBuyAction | MidnightAdapterSellAction,
> extends Pick<ActionOutput<TAction, undefined, undefined>, 'getRequirements'> {
  /**
   * Checks the current vault, roles, balances and applicable fees before returning the transaction.
   */
  readonly buildCheckedTx: () => Promise<Readonly<Transaction<TAction>>>;
}
