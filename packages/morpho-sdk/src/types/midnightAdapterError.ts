import type { Address, Hex } from 'viem';

/**
 * Thrown when a Midnight adapter market order names the zero address as its MidnightAdapter or its vault, or as the
 * adapter that funds a buy, or when `MorphoVaultV2MidnightAdapter` gets the zero address as `userAddress`.
 *
 * @example
 * ```ts
 * import { MidnightAdapterZeroAddressError, midnightAdapterSell, type MidnightAdapterSellParams } from "@morpho-org/morpho-sdk";
 *
 * declare const params: MidnightAdapterSellParams;
 * try {
 *   midnightAdapterSell(params);
 * } catch (error) {
 *   if (error instanceof MidnightAdapterZeroAddressError) console.error(error.field);
 * }
 * ```
 */
export class MidnightAdapterZeroAddressError extends Error {
  /**
   * @param field - Input field that holds the zero address: the order's `adapter`, the `vault` it is placed for,
   *   which can never be an adapter's parent vault, the `funding.adapter` of a buy, which the MidnightAdapter would
   *   read as idle funding, or the entity's `userAddress`, which can never be an allocator.
   */
  public constructor(
    public readonly field: 'adapter' | 'vault' | 'funding.adapter' | 'userAddress' = 'adapter',
  ) {
    super(
      {
        adapter:
          'Midnight adapter "adapter" cannot be the zero address. Provide the MidnightAdapter of the vault.',
        vault:
          'Midnight adapter "vault" cannot be the zero address. Pass the Vault V2 the adapter allocates for.',
        'funding.adapter':
          'Midnight adapter buy "funding.adapter" cannot be the zero address. Use { type: "idle" } to pay from the vault\'s idle assets, or name another adapter of the vault.',
        userAddress:
          'Midnight adapter order "userAddress" cannot be the zero address. Pass the allocator account that will send the transaction.',
      }[field],
    );
    this.name = 'MidnightAdapterZeroAddressError';
  }
}

/**
 * Thrown when a Midnight adapter market order names a variant the builder does not know: a `target.type` other than
 * `"assets"` or `"units"`, or a buy `funding.type` outside `MidnightAdapterBuyFunding`.
 *
 * @example
 * ```ts
 * import { MidnightAdapterInvalidVariantError, midnightAdapterSell, type MidnightAdapterSellParams } from "@morpho-org/morpho-sdk";
 *
 * declare const params: MidnightAdapterSellParams;
 * try {
 *   midnightAdapterSell(params);
 * } catch (error) {
 *   if (error instanceof MidnightAdapterInvalidVariantError) console.error(error.field, error.value);
 * }
 * ```
 */
export class MidnightAdapterInvalidVariantError extends Error {
  /**
   * @param field - Discriminant field that holds the unknown variant.
   * @param value - Runtime value supplied for the field.
   */
  public constructor(
    public readonly field: 'target.type' | 'funding.type',
    public readonly value: unknown,
  ) {
    super(
      `Midnight adapter "${field}" must be ${
        field === 'target.type'
          ? '"assets" or "units"'
          : '"idle", "midnightMarket", "morphoMarketV1Adapter", "morphoVaultV1Adapter" or "midnightAdapter"'
      }, got "${String(value)}". Pick one of the supported variants.`,
    );
    this.name = 'MidnightAdapterInvalidVariantError';
  }
}

/**
 * Thrown when a Midnight adapter buy names the order's own MidnightAdapter as the adapter to deallocate from. The
 * MidnightAdapter routes on the funding address alone, so that address would withdraw repaid credit from the
 * funding data's market instead of deallocating from another adapter.
 *
 * @example
 * ```ts
 * import { MidnightAdapterSelfFundingError, midnightAdapterBuy, type MidnightAdapterBuyParams } from "@morpho-org/morpho-sdk";
 *
 * declare const params: MidnightAdapterBuyParams;
 * try {
 *   midnightAdapterBuy(params);
 * } catch (error) {
 *   if (error instanceof MidnightAdapterSelfFundingError) console.error(error.adapter);
 * }
 * ```
 */
export class MidnightAdapterSelfFundingError extends Error {
  /** Input field that names the order's own adapter. */
  public readonly field = 'funding.adapter';

  /**
   * @param adapter - The order's MidnightAdapter, also named as the funding adapter.
   */
  public constructor(public readonly adapter: Address) {
    super(
      `Midnight adapter buy "funding.adapter" is the order's own adapter "${adapter}". Use { type: "midnightMarket" } to withdraw repaid credit from a market of this adapter, or name another adapter of the vault.`,
    );
    this.name = 'MidnightAdapterSelfFundingError';
  }
}

/**
 * Thrown when a Midnight adapter buy's funding market lends another token than the order's market. The funding
 * adapter checks that the market's loan token is the vault's asset, so the order would revert.
 *
 * @example
 * ```ts
 * import { MidnightAdapterFundingLoanTokenMismatchError, midnightAdapterBuy, type MidnightAdapterBuyParams } from "@morpho-org/morpho-sdk";
 *
 * declare const params: MidnightAdapterBuyParams;
 * try {
 *   midnightAdapterBuy(params);
 * } catch (error) {
 *   if (error instanceof MidnightAdapterFundingLoanTokenMismatchError) console.error(error.actual);
 * }
 * ```
 */
export class MidnightAdapterFundingLoanTokenMismatchError extends Error {
  /**
   * @param expected - Loan token of the order's market, which is the vault's asset.
   * @param actual - Loan token of the funding market.
   */
  public constructor(
    public readonly expected: Address,
    public readonly actual: Address,
  ) {
    super(
      `Midnight adapter buy funding market lends "${actual}", expected the order's loan token "${expected}". Fund the buy from a market of the vault's asset.`,
    );
    this.name = 'MidnightAdapterFundingLoanTokenMismatchError';
  }
}

/**
 * Thrown when a Midnight adapter buy's `midnightMarket` funding names the order's own market. The par withdrawal of
 * repaid credit there lowers the adapter's net position on that market, so the units bought cannot be measured as the
 * increase in that position.
 *
 * @example
 * ```ts
 * import { MidnightAdapterSameMarketFundingError, midnightAdapterBuy, type MidnightAdapterBuyParams } from "@morpho-org/morpho-sdk";
 *
 * declare const params: MidnightAdapterBuyParams;
 * try {
 *   midnightAdapterBuy(params);
 * } catch (error) {
 *   if (error instanceof MidnightAdapterSameMarketFundingError) console.error(error.marketId);
 * }
 * ```
 */
export class MidnightAdapterSameMarketFundingError extends Error {
  /** Input field that names the order's own market. */
  public readonly field = 'funding.market';

  /**
   * @param marketId - Midnight market id of the order, also named as the funding market.
   */
  public constructor(public readonly marketId: Hex) {
    super(
      `Midnight adapter buy "funding.market" is the order's own market "${marketId}". Use { type: "idle" } or withdraw repaid credit from another market.`,
    );
    this.name = 'MidnightAdapterSameMarketFundingError';
  }
}

/**
 * Thrown by `MorphoVaultV2MidnightAdapter` when the account that would send a Midnight adapter market order is
 * not an allocator of the adapter's parent vault. MidnightAdapterBundlesV1 reverts with `Unauthorized` for such a
 * sender.
 *
 * @example
 * ```ts
 * import { MidnightAdapterSenderNotAllocatorError } from "@morpho-org/morpho-sdk";
 * import type { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";
 *
 * declare const entity: MorphoVaultV2MidnightAdapter;
 * declare const params: Parameters<MorphoVaultV2MidnightAdapter["sell"]>[0];
 * try {
 *   await entity.sell(params).getRequirements();
 * } catch (error) {
 *   if (error instanceof MidnightAdapterSenderNotAllocatorError) console.error(error.vault, error.account);
 * }
 * ```
 */
export class MidnightAdapterSenderNotAllocatorError extends Error {
  /** Parent vault of the adapter. */
  public readonly vault: Address;
  /** Account that would send the order. */
  public readonly account: Address;
  /** Chain the vault was read on. */
  public readonly chainId: number;

  /**
   * @param params.vault - Parent vault of the adapter.
   * @param params.account - Account that would send the order.
   * @param params.chainId - Chain the vault was read on.
   */
  public constructor(params: {
    readonly vault: Address;
    readonly account: Address;
    readonly chainId: number;
  }) {
    const { vault, account, chainId } = params;
    super(
      `Sender "${account}" is not an allocator of vault "${vault}" on chain "${chainId}". Send the order from an allocator of the vault, or have its curator add this account as an allocator.`,
    );
    this.name = 'MidnightAdapterSenderNotAllocatorError';
    this.vault = vault;
    this.account = account;
    this.chainId = chainId;
  }
}

/**
 * Thrown by `MorphoVaultV2MidnightAdapter` when the registered MidnightAdapterBundlesV1 is not an allocator of
 * the adapter's parent vault. The MidnightAdapter and the vault only accept takes and deallocations from allocators, so
 * the order would revert.
 *
 * @example
 * ```ts
 * import { MidnightAdapterBundleNotAllocatorError } from "@morpho-org/morpho-sdk";
 * import type { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";
 *
 * declare const entity: MorphoVaultV2MidnightAdapter;
 * declare const params: Parameters<MorphoVaultV2MidnightAdapter["buy"]>[0];
 * try {
 *   await entity.buy(params).getRequirements();
 * } catch (error) {
 *   if (error instanceof MidnightAdapterBundleNotAllocatorError) console.error(error.vault, error.account);
 * }
 * ```
 */
export class MidnightAdapterBundleNotAllocatorError extends Error {
  /** Parent vault of the adapter. */
  public readonly vault: Address;
  /** Registered MidnightAdapterBundlesV1 address. */
  public readonly account: Address;
  /** Chain the vault was read on. */
  public readonly chainId: number;

  /**
   * @param params.vault - Parent vault of the adapter.
   * @param params.account - Registered MidnightAdapterBundlesV1 address.
   * @param params.chainId - Chain the vault was read on.
   */
  public constructor(params: {
    readonly vault: Address;
    readonly account: Address;
    readonly chainId: number;
  }) {
    const { vault, account, chainId } = params;
    super(
      `MidnightAdapterBundlesV1 "${account}" is not an allocator of vault "${vault}" on chain "${chainId}". Have the vault's curator make the bundle an allocator before sending the order.`,
    );
    this.name = 'MidnightAdapterBundleNotAllocatorError';
    this.vault = vault;
    this.account = account;
    this.chainId = chainId;
  }
}

/**
 * Thrown by `MorphoVaultV2MidnightAdapter` when the MidnightAdapter lacks the role its parent vault requires for the
 * offers an order takes. The adapter calls `allocate` on the vault for each offer a buy takes, which needs the
 * allocator role, and `deallocate` for each offer a sell takes, which needs the allocator or sentinel role. The bundle
 * skips each failing take, so the order would revert as if no offer were takeable.
 *
 * @example
 * ```ts
 * import { MidnightAdapterNotAllocatorError } from "@morpho-org/morpho-sdk";
 * import type { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";
 *
 * declare const entity: MorphoVaultV2MidnightAdapter;
 * declare const params: Parameters<MorphoVaultV2MidnightAdapter["buy"]>[0];
 * try {
 *   await entity.buy(params).getRequirements();
 * } catch (error) {
 *   if (error instanceof MidnightAdapterNotAllocatorError) console.error(error.vault, error.account);
 * }
 * ```
 */
export class MidnightAdapterNotAllocatorError extends Error {
  /** Parent vault of the adapter. */
  public readonly vault: Address;
  /** MidnightAdapter that places the order. */
  public readonly account: Address;
  /** Chain the vault was read on. */
  public readonly chainId: number;

  /**
   * @param params.vault - Parent vault of the adapter.
   * @param params.account - MidnightAdapter that places the order.
   * @param params.chainId - Chain the vault was read on.
   */
  public constructor(params: {
    readonly vault: Address;
    readonly account: Address;
    readonly chainId: number;
  }) {
    const { vault, account, chainId } = params;
    super(
      `MidnightAdapter "${account}" is not an allocator of vault "${vault}" on chain "${chainId}". Have the vault's curator make the adapter an allocator before sending the order; for a sell, the sentinel role also suffices. A sell meant to fill only at par needs no adapter role: retry it with an empty takeableOffers.`,
    );
    this.name = 'MidnightAdapterNotAllocatorError';
    this.vault = vault;
    this.account = account;
    this.chainId = chainId;
  }
}

/**
 * Thrown by `MorphoVaultV2MidnightAdapter` when the MidnightAdapter's `parentVault()` is not the vault the entity was
 * created for. The order would allocate or deallocate for another vault, so the entity checks no role and rejects it.
 *
 * @example
 * ```ts
 * import { MidnightAdapterVaultMismatchError } from "@morpho-org/morpho-sdk";
 * import type { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";
 *
 * declare const entity: MorphoVaultV2MidnightAdapter;
 * declare const params: Parameters<MorphoVaultV2MidnightAdapter["sell"]>[0];
 * try {
 *   await entity.sell(params).getRequirements();
 * } catch (error) {
 *   if (error instanceof MidnightAdapterVaultMismatchError) console.error(error.expected, error.actual);
 * }
 * ```
 */
export class MidnightAdapterVaultMismatchError extends Error {
  /** MidnightAdapter that places the order. */
  public readonly adapter: Address;
  /** Vault the entity was created for. */
  public readonly expected: Address;
  /** Parent vault the adapter reports. */
  public readonly actual: Address;
  /** Chain the adapter was read on. */
  public readonly chainId: number;

  /**
   * @param params.adapter - MidnightAdapter that places the order.
   * @param params.expected - Vault the entity was created for.
   * @param params.actual - Parent vault the adapter reports.
   * @param params.chainId - Chain the adapter was read on.
   */
  public constructor(params: {
    readonly adapter: Address;
    readonly expected: Address;
    readonly actual: Address;
    readonly chainId: number;
  }) {
    const { adapter, expected, actual, chainId } = params;
    super(
      `MidnightAdapter "${adapter}" on chain "${chainId}" belongs to vault "${actual}", expected "${expected}". Create the entity with the adapter of the vault you allocate for, or with the adapter's parent vault as "vault".`,
    );
    this.name = 'MidnightAdapterVaultMismatchError';
    this.adapter = adapter;
    this.expected = expected;
    this.actual = actual;
    this.chainId = chainId;
  }
}

/**
 * Thrown by `MorphoVaultV2MidnightAdapter` when a sell needs more Midnight credit than the adapter holds on the
 * order's market. Credit is read with Midnight's `updatePositionView`, net of fees and losses, and includes the
 * repaid credit the bundle withdraws at par first. A finite units target needs at least `target.units - target.maxUnfilledUnits` and an
 * assets target at least `target.assets - target.maxUnfilledAssets`, since a unit sells for at most one asset;
 * selling all the credit (`units: maxUint256`) needs at least one unit more than `target.maxUnfilledUnits`, or it could
 * succeed without selling anything.
 *
 * @example
 * ```ts
 * import { MidnightAdapterInsufficientCreditError } from "@morpho-org/morpho-sdk";
 * import type { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";
 *
 * declare const entity: MorphoVaultV2MidnightAdapter;
 * declare const params: Parameters<MorphoVaultV2MidnightAdapter["sell"]>[0];
 * try {
 *   await entity.sell(params).getRequirements();
 * } catch (error) {
 *   if (error instanceof MidnightAdapterInsufficientCreditError) console.error(error.required, error.available);
 * }
 * ```
 */
export class MidnightAdapterInsufficientCreditError extends Error {
  /** MidnightAdapter whose credit the order sells. */
  public readonly adapter: Address;
  /** Midnight market id of the order. */
  public readonly marketId: Hex;
  /** Credit units the sell needs. */
  public readonly required: bigint;
  /** Credit units the adapter holds on the market. */
  public readonly available: bigint;
  /** Chain the credit was read on. */
  public readonly chainId: number;

  /**
   * @param params.adapter - MidnightAdapter whose credit the order sells.
   * @param params.marketId - Midnight market id of the order.
   * @param params.required - Credit units the sell needs: the target minus its accepted shortfall, or one unit above
   *   the shortfall for a sell of all the credit.
   * @param params.available - Credit units the adapter holds on the market.
   * @param params.chainId - Chain the credit was read on.
   */
  public constructor(params: {
    readonly adapter: Address;
    readonly marketId: Hex;
    readonly required: bigint;
    readonly available: bigint;
    readonly chainId: number;
  }) {
    const { adapter, marketId, required, available, chainId } = params;
    super(
      `MidnightAdapter "${adapter}" holds ${available} credit units on market "${marketId}" on chain "${chainId}", below the ${required} the sell needs. Sell at most the adapter's credit, or sell from a market where it holds credit.`,
    );
    this.name = 'MidnightAdapterInsufficientCreditError';
    this.adapter = adapter;
    this.marketId = marketId;
    this.required = required;
    this.available = available;
    this.chainId = chainId;
  }
}

/**
 * Thrown by `MorphoVaultV2MidnightAdapter` when a sell without offers needs more credit than the bundle can withdraw at
 * par. Without offers, the bundle only withdraws the smaller of the adapter's credit and the market's `withdrawable`
 * repaid liquidity, so the order would revert. The sell needs its target minus the accepted shortfall
 * (`maxUnfilledUnits` or `maxUnfilledAssets`); a sell of all the credit (`units: maxUint256`) targets the adapter's
 * whole credit.
 *
 * @example
 * ```ts
 * import { MidnightAdapterInsufficientParLiquidityError } from "@morpho-org/morpho-sdk";
 * import type { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";
 *
 * declare const entity: MorphoVaultV2MidnightAdapter;
 * declare const params: Parameters<MorphoVaultV2MidnightAdapter["sell"]>[0];
 * try {
 *   await entity.sell({ ...params, takeableOffers: [] }).getRequirements();
 * } catch (error) {
 *   if (error instanceof MidnightAdapterInsufficientParLiquidityError) console.error(error.required, error.available);
 * }
 * ```
 */
export class MidnightAdapterInsufficientParLiquidityError extends Error {
  /** MidnightAdapter whose credit the order sells. */
  public readonly adapter: Address;
  /** Midnight market id of the order. */
  public readonly marketId: Hex;
  /** Credit units the sell needs. */
  public readonly required: bigint;
  /** Credit units withdrawable at par: the smaller of the adapter's credit and the market's `withdrawable`. */
  public readonly available: bigint;
  /** Chain the credit and liquidity were read on. */
  public readonly chainId: number;

  /**
   * @param params.adapter - MidnightAdapter whose credit the order sells.
   * @param params.marketId - Midnight market id of the order.
   * @param params.required - Credit units the sell needs: the target, or the adapter's credit for a sell of all the
   *   credit, minus the accepted shortfall.
   * @param params.available - Credit units withdrawable at par: the smaller of the adapter's credit and the market's
   *   `withdrawable`.
   * @param params.chainId - Chain the credit and liquidity were read on.
   */
  public constructor(params: {
    readonly adapter: Address;
    readonly marketId: Hex;
    readonly required: bigint;
    readonly available: bigint;
    readonly chainId: number;
  }) {
    const { adapter, marketId, required, available, chainId } = params;
    super(
      `MidnightAdapter "${adapter}" can withdraw ${available} credit units at par on market "${marketId}" on chain "${chainId}", below the ${required} the sell needs without offers. Pass takeable offers to sell the rest, lower the target, or accept a larger shortfall.`,
    );
    this.name = 'MidnightAdapterInsufficientParLiquidityError';
    this.adapter = adapter;
    this.marketId = marketId;
    this.required = required;
    this.available = available;
    this.chainId = chainId;
  }
}

/**
 * Thrown by `MorphoVaultV2MidnightAdapter` when a buy with an assets target funded from idle assets must pay more
 * than the vault's idle balance of the loan token. The adapter pays the offers from that balance, so the order would revert.
 *
 * @example
 * ```ts
 * import { MidnightAdapterInsufficientIdleError } from "@morpho-org/morpho-sdk";
 * import type { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";
 *
 * declare const entity: MorphoVaultV2MidnightAdapter;
 * declare const params: Parameters<MorphoVaultV2MidnightAdapter["buy"]>[0];
 * try {
 *   await entity.buy(params).getRequirements();
 * } catch (error) {
 *   if (error instanceof MidnightAdapterInsufficientIdleError) console.error(error.required, error.available);
 * }
 * ```
 */
export class MidnightAdapterInsufficientIdleError extends Error {
  /** Vault that pays the buy. */
  public readonly vault: Address;
  /** Loan token of the order's market, which is the vault's asset. */
  public readonly token: Address;
  /** Loan assets the buy must pay: `target.assets - target.maxUnfilledAssets`. */
  public readonly required: bigint;
  /** Vault's balance of `token`. */
  public readonly available: bigint;
  /** Chain the balance was read on. */
  public readonly chainId: number;

  /**
   * @param params.vault - Vault that pays the buy.
   * @param params.token - Loan token of the order's market.
   * @param params.required - Loan assets the buy must pay: `target.assets - target.maxUnfilledAssets`.
   * @param params.available - Vault's balance of `token`.
   * @param params.chainId - Chain the balance was read on.
   */
  public constructor(params: {
    readonly vault: Address;
    readonly token: Address;
    readonly required: bigint;
    readonly available: bigint;
    readonly chainId: number;
  }) {
    const { vault, token, required, available, chainId } = params;
    super(
      `Vault "${vault}" holds ${available} idle "${token}" on chain "${chainId}", below the ${required} the buy must pay. Lower target.assets, accept a larger shortfall, or fund the buy from another adapter or from repaid credit on another market.`,
    );
    this.name = 'MidnightAdapterInsufficientIdleError';
    this.vault = vault;
    this.token = token;
    this.required = required;
    this.available = available;
    this.chainId = chainId;
  }
}

/**
 * Thrown by `MorphoVaultV2MidnightAdapter` when a buy enters a market the adapter does not hold while it already holds
 * `maxMarkets` markets. The adapter's `onBuy` reverts with `TooManyMarkets` in that case; a new adapter starts with
 * `maxMarkets = 0`, so every buy reverts until the curator raises it with `increaseMaxMarkets`.
 *
 * @example
 * ```ts
 * import { MidnightAdapterTooManyMarketsError } from "@morpho-org/morpho-sdk";
 * import type { MorphoVaultV2MidnightAdapter } from "@morpho-org/morpho-sdk/entities";
 *
 * declare const entity: MorphoVaultV2MidnightAdapter;
 * declare const params: Parameters<MorphoVaultV2MidnightAdapter["buy"]>[0];
 * try {
 *   await entity.buy(params).getRequirements();
 * } catch (error) {
 *   if (error instanceof MidnightAdapterTooManyMarketsError) console.error(error.markets, error.maxMarkets);
 * }
 * ```
 */
export class MidnightAdapterTooManyMarketsError extends Error {
  /** MidnightAdapter that would enter the market. */
  public readonly adapter: Address;
  /** Id of the order's market, which the adapter does not hold. */
  public readonly marketId: Hex;
  /** Number of markets the adapter holds: `marketIdsLength()`. */
  public readonly markets: bigint;
  /** Adapter's `maxMarkets()`. */
  public readonly maxMarkets: bigint;
  /** Chain the adapter was read on. */
  public readonly chainId: number;

  /**
   * @param params.adapter - MidnightAdapter that would enter the market.
   * @param params.marketId - Id of the order's market, which the adapter does not hold.
   * @param params.markets - Number of markets the adapter holds.
   * @param params.maxMarkets - Adapter's `maxMarkets()`.
   * @param params.chainId - Chain the adapter was read on.
   */
  public constructor(params: {
    readonly adapter: Address;
    readonly marketId: Hex;
    readonly markets: bigint;
    readonly maxMarkets: bigint;
    readonly chainId: number;
  }) {
    const { adapter, marketId, markets, maxMarkets, chainId } = params;
    super(
      `MidnightAdapter "${adapter}" holds ${markets} markets on chain "${chainId}", at its maxMarkets of ${maxMarkets}, so a buy entering market "${marketId}" reverts with TooManyMarkets. Buy in a market the adapter already holds, or have the curator raise maxMarkets with increaseMaxMarkets.`,
    );
    this.name = 'MidnightAdapterTooManyMarketsError';
    this.adapter = adapter;
    this.marketId = marketId;
    this.markets = markets;
    this.maxMarkets = maxMarkets;
    this.chainId = chainId;
  }
}

/**
 * Thrown when a Midnight adapter order's average price limit is more than `MIDNIGHT_MAX_TAKE_SLIPPAGE` (10%) looser
 * than the average price of filling it, or the smallest part of it the shortfall accepts, across the supplied offers, best price first, so it would not protect the vault
 * against a worse fill.
 *
 * @example
 * ```ts
 * import { MidnightAdapterPriceLimitTooLooseError, midnightAdapterSell, type MidnightAdapterSellParams } from "@morpho-org/morpho-sdk";
 *
 * declare const params: MidnightAdapterSellParams;
 * try {
 *   midnightAdapterSell(params);
 * } catch (error) {
 *   if (error instanceof MidnightAdapterPriceLimitTooLooseError) console.error(error.field, error.limit);
 * }
 * ```
 */
export class MidnightAdapterPriceLimitTooLooseError extends Error {
  /** Price limit that is too loose. */
  public readonly field: 'target.maxBuyerPrice' | 'target.minSellerPrice';
  /** Supplied limit, in loan assets per unit scaled by WAD. */
  public readonly value: bigint;
  /**
   * Loosest limit this check accepts: the highest `maxBuyerPrice` or the lowest `minSellerPrice`. A sell at this limit
   * must also drop the offers priced below it, or it throws {@link MidnightAdapterOfferBelowMinPriceError}.
   */
  public readonly limit: bigint;

  /**
   * @param params.field - Price limit that is too loose.
   * @param params.value - Supplied limit, WAD-scaled.
   * @param params.limit - Loosest limit accepted, WAD-scaled.
   */
  public constructor(params: {
    readonly field: MidnightAdapterPriceLimitTooLooseError['field'];
    readonly value: bigint;
    readonly limit: bigint;
  }) {
    const { field, value, limit } = params;
    const isFloor = field === 'target.minSellerPrice';
    super(
      `"${field}" "${value}" is ${isFloor ? 'below' : 'above'} "${limit}", the loosest price within 10% of the average across the supplied offers, best price first. ${isFloor ? 'Raise' : 'Lower'} it to at ${isFloor ? 'least' : 'most'} "${limit}"${isFloor ? ' and drop the offers priced below it, reducing the target or splitting the order by price if the rest cannot fill it,' : ''} or refresh the quote.`,
    );
    this.name = 'MidnightAdapterPriceLimitTooLooseError';
    this.field = field;
    this.value = value;
    this.limit = limit;
  }
}

/**
 * Thrown when a Midnight adapter sell supplies an offer priced below its `minSellerPrice`. The bundle checks that floor
 * on an average that includes credit withdrawn at par, so it could still take the offer after a repayment.
 *
 * @example
 * ```ts
 * import { MidnightAdapterOfferBelowMinPriceError, midnightAdapterSell, type MidnightAdapterSellParams } from "@morpho-org/morpho-sdk";
 *
 * declare const params: MidnightAdapterSellParams;
 * try {
 *   midnightAdapterSell(params);
 * } catch (error) {
 *   if (error instanceof MidnightAdapterOfferBelowMinPriceError) console.error(error.index, error.price);
 * }
 * ```
 */
export class MidnightAdapterOfferBelowMinPriceError extends Error {
  /** Position of the offer in `takeableOffers`. */
  public readonly index: number;
  /** Offer price after reserving the maximum settlement fee, in loan assets per unit scaled by WAD. */
  public readonly price: bigint;
  /** Order's `minSellerPrice`, WAD-scaled. */
  public readonly minSellerPrice: bigint;

  /**
   * @param params.index - Position of the offer in `takeableOffers`.
   * @param params.price - Offer price after reserving the maximum settlement fee, WAD-scaled.
   * @param params.minSellerPrice - Order's `minSellerPrice`, WAD-scaled.
   */
  public constructor(params: {
    readonly index: number;
    readonly price: bigint;
    readonly minSellerPrice: bigint;
  }) {
    const { index, price, minSellerPrice } = params;
    super(
      `"takeableOffers[${index}]" is priced at "${price}" after reserving the maximum settlement fee, below "target.minSellerPrice" "${minSellerPrice}". Remove the offer. If the remaining offers cannot fill the target, reduce the target or split the order by price.`,
    );
    this.name = 'MidnightAdapterOfferBelowMinPriceError';
    this.index = index;
    this.price = price;
    this.minSellerPrice = minSellerPrice;
  }
}
