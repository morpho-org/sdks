import { BlueErrors } from "../errors.js";
import {
  type IMarket,
  Market,
  type MaxBorrowOptions,
  type MaxPositionCapacities,
  type MaxWithdrawCollateralOptions,
} from "../market/index.js";
import { MathLib } from "../math/MathLib.js";
import type { Address, BigIntish, MarketId } from "../types.js";
import { CapacityLimitReason } from "../utils.js";

/** Plain input shape for a user's Morpho Blue market position. */
export interface IPosition {
  user: Address;
  marketId: MarketId;
  supplyShares: bigint;
  borrowShares: bigint;
  collateral: bigint;
}

/** Represents a user's supply, borrow, and collateral balances on one market. */
export class Position implements IPosition {
  /**
   * The user holding this position.
   */
  public readonly user: Address;

  /**
   * The id of the market on which this position is held.
   */
  public readonly marketId: MarketId;

  /**
   * The amount of supply shares held with this position.
   */
  public supplyShares: bigint;
  /**
   * The amount of borrow shares held with this position.
   */
  public borrowShares: bigint;
  /**
   * The amount of collateral assets held with this position.
   */
  public collateral: bigint;

  constructor({
    user,
    marketId,
    supplyShares,
    borrowShares,
    collateral,
  }: IPosition) {
    this.user = user;
    this.marketId = marketId;
    this.supplyShares = supplyShares;
    this.borrowShares = borrowShares;
    this.collateral = collateral;
  }
}

/** Plain input shape for a position paired with market state for accrual math. */
export interface IAccrualPosition extends Omit<IPosition, "marketId"> {}

/** Represents a position paired with market state for derived and accrued values. */
export class AccrualPosition extends Position implements IAccrualPosition {
  protected readonly _market: Market;

  constructor(position: IAccrualPosition, market: IMarket) {
    const _market = new Market(market);
    super({ ...position, marketId: _market.id });

    this._market = _market;
  }

  /**
   * The market on which this position is held.
   */
  get market() {
    return this._market;
  }

  get supplyAssets() {
    return this._market.toSupplyAssets(this.supplyShares);
  }

  get borrowAssets() {
    return this._market.toBorrowAssets(this.borrowShares);
  }

  /**
   * The value of this position's collateral quoted in loan assets.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get collateralValue() {
    return this._market.getCollateralValue(this.collateral);
  }

  /**
   * The maximum amount of loan assets that can be borrowed against this position's collateral.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get maxBorrowAssets() {
    return this._market.getMaxBorrowAssets(this.collateral);
  }

  /**
   * The maximum additional amount of assets that can be borrowed against this position's collateral.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get maxBorrowableAssets() {
    const { maxBorrowAssets } = this;
    if (maxBorrowAssets == null) {
      return;
    }

    return MathLib.zeroFloorSub(maxBorrowAssets, this.borrowAssets);
  }

  /**
   * The maximum amount of collateral that can be seized in exchange for the outstanding debt.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get seizableCollateral() {
    return this._market.getSeizableCollateral(this);
  }

  /**
   * The maximum amount of collateral that can be withdrawn.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get withdrawableCollateral() {
    return this._market.getWithdrawableCollateral(this);
  }

  /**
   * Whether this position is healthy.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get isHealthy() {
    return this._market.isHealthy(this);
  }

  /**
   * Whether this position can be liquidated.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get isLiquidatable() {
    const isHealthy = this._market.isHealthy(this);
    if (isHealthy == null) {
      return;
    }

    return !isHealthy;
  }

  /**
   * The price of the collateral quoted in loan assets that would allow this position to be liquidated.
   * `null` if the position has no borrow.
   */
  get liquidationPrice() {
    return this._market.getLiquidationPrice(this);
  }

  /**
   * The price variation required for the position to reach its liquidation threshold (scaled by WAD).
   * Negative when healthy (the price needs to drop x%), positive when unhealthy (the price needs to soar x%).
   * `undefined` if the market's oracle is undefined or reverts.
   * `null` if the position is not a borrow.
   */
  get priceVariationToLiquidationPrice() {
    return this._market.getPriceVariationToLiquidationPrice(this);
  }

  /**
   * This position's Loan-To-Value (debt over collateral power, scaled by WAD).
   * If the collateral price is 0, LTV is `MaxUint256`.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get ltv() {
    return this._market.getLtv(this);
  }

  /**
   * This position's health factor (collateral power over debt, scaled by WAD).
   * If the debt is 0, health factor is `MaxUint256`.
   * `undefined` if the market's oracle is undefined or reverts.
   */
  get healthFactor() {
    return this._market.getHealthFactor(this);
  }

  /**
   * The percentage of this position's borrow power currently used (scaled by WAD).
   * If the collateral price is 0, usage is `MaxUint256`.
   */
  get borrowCapacityUsage() {
    return this._market.getBorrowCapacityUsage(this);
  }

  /**
   * Returns the maximum amount of loan assets that can be withdrawn given a certain supply position
   * and a balance of loan assets, and the reason for the limit.
   */
  get withdrawCapacityLimit() {
    return this._market.getWithdrawCapacityLimit(this);
  }

  /**
   * Returns a new position derived from this position, whose interest has been accrued up to the given timestamp.
   * @param timestamp Optional accrual Unix timestamp in seconds. Defaults to the market's `lastUpdate`; past or equal timestamps return an unchanged copy without projecting interest or rewinding the market.
   * @returns A new position with its accrued market, unchanged for past or equal timestamps.
   * @throws {BlueErrors.TotalOverflow} when projected market accrual exceeds a uint128 total.
   * @throws {UnsupportedMarketIrmError} when projection requires a nonzero unsupported IRM.
   * @example
   * ```ts
   * import { fetchAccrualPosition } from "@morpho-org/blue-sdk-viem";
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() });
   * const position = await fetchAccrualPosition(
   *   zeroAddress, markets[mainnet.id].eth_wstEth.id, client,
   * );
   * const accrued = position.accrueInterest(position.market.lastUpdate - 1n);
   * // accrued satisfies AccrualPosition; its values equal the original snapshot.
   * // accrued !== position; accrued.market.lastUpdate === position.market.lastUpdate
   * ```
   */
  public accrueInterest(timestamp?: BigIntish) {
    return new AccrualPosition(this, this._market.accrueInterest(timestamp));
  }

  /**
   * Projects a market supply into a new accrued position without changing this position.
   *
   * @param assets - Supplied loan assets, or `0n` when `shares` specifies the amount.
   * @param shares - Minted supply shares, or `0n` when `assets` specifies the amount.
   * @param timestamp - Optional accrual Unix timestamp in seconds. Defaults to the market's `lastUpdate`; earlier timestamps skip interest accrual while still applying the operation.
   * @returns The new accrued position, supplied assets, and minted supply shares after rounding.
   * @throws {BlueErrors.InconsistentInput} when both `assets` and `shares` are zero or both are nonzero.
   * @throws {BlueErrors.TotalOverflow} when accrual or the operation exceeds a market uint128 total.
   * @throws {UnsupportedMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @example
   * ```ts
   * import { AccrualPosition, ChainId, ORACLE_PRICE_SCALE } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { zeroAddress } from "viem";
   *
   * const position = new AccrualPosition(
   *   {
   *     user: zeroAddress,
   *     supplyShares: 100_000_000n,
   *     borrowShares: 50_000_000n,
   *     collateral: 200n,
   *   },
   *   {
   *     params: markets[ChainId.EthMainnet].eth_wstEth,
   *     totalSupplyAssets: 400n,
   *     totalBorrowAssets: 200n,
   *     totalSupplyShares: 400_000_000n,
   *     totalBorrowShares: 200_000_000n,
   *     lastUpdate: 0n,
   *     fee: 0n,
   *     price: ORACLE_PRICE_SCALE,
   *   },
   * );
   * const result = position.supply(10n, 0n);
   * // result satisfies { position: AccrualPosition; assets: bigint; shares: bigint }
   * ```
   */
  // biome-ignore lint/complexity/useMaxParams: TODO refactor to ≤2 params
  public supply(assets: bigint, shares: bigint, timestamp?: BigIntish) {
    let { _market: market } = this;
    // biome-ignore lint/style/noParameterAssign: TODO refactor to avoid mutating parameter
    ({ market, assets, shares } = market.supply(assets, shares, timestamp));

    const position = new AccrualPosition(this, market);

    position.supplyShares += shares;

    return { position, assets, shares };
  }

  /**
   * Projects a market withdrawal into a new accrued position without changing this position.
   *
   * @param assets - Withdrawn loan assets, or `0n` when `shares` specifies the amount.
   * @param shares - Burned supply shares, or `0n` when `assets` specifies the amount.
   * @param timestamp - Optional accrual Unix timestamp in seconds. Defaults to the market's `lastUpdate`; earlier timestamps skip interest accrual while still applying the operation.
   * @returns The new accrued position, withdrawn assets, and burned supply shares after rounding.
   * @throws {BlueErrors.InconsistentInput} when both `assets` and `shares` are zero or both are nonzero.
   * @throws {BlueErrors.InsufficientLiquidity} when a withdrawal within total supply exceeds the market's available loan assets.
   * @throws {BlueErrors.InsufficientPosition} when the withdrawal exceeds the position's supply shares.
   * @throws {NegativeValueError} when burning shares would make the market's total supply shares negative.
   * @throws {BlueErrors.TotalOverflow} when projected market accrual exceeds a uint128 total.
   * @throws {UnsupportedMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @example
   * ```ts
   * import { AccrualPosition, ChainId, ORACLE_PRICE_SCALE } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { zeroAddress } from "viem";
   *
   * const position = new AccrualPosition(
   *   {
   *     user: zeroAddress,
   *     supplyShares: 100_000_000n,
   *     borrowShares: 50_000_000n,
   *     collateral: 200n,
   *   },
   *   {
   *     params: markets[ChainId.EthMainnet].eth_wstEth,
   *     totalSupplyAssets: 400n,
   *     totalBorrowAssets: 200n,
   *     totalSupplyShares: 400_000_000n,
   *     totalBorrowShares: 200_000_000n,
   *     lastUpdate: 0n,
   *     fee: 0n,
   *     price: ORACLE_PRICE_SCALE,
   *   },
   * );
   * const result = position.withdraw(10n, 0n);
   * // result satisfies { position: AccrualPosition; assets: bigint; shares: bigint }
   * ```
   */
  // biome-ignore lint/complexity/useMaxParams: TODO refactor to ≤2 params
  public withdraw(assets: bigint, shares: bigint, timestamp?: BigIntish) {
    let { _market: market } = this;
    // biome-ignore lint/style/noParameterAssign: TODO refactor to avoid mutating parameter
    ({ market, assets, shares } = market.withdraw(assets, shares, timestamp));

    const position = new AccrualPosition(this, market);

    position.supplyShares -= shares;

    if (position.supplyShares < 0n) {
      throw new BlueErrors.InsufficientPosition(
        position.user,
        position.marketId,
      );
    }

    return { position, assets, shares };
  }

  /**
   * Projects a collateral supply into a new accrued position without changing this position.
   *
   * @param assets - Collateral assets to add, in collateral token base units.
   * @returns A new accrued position with the increased collateral balance.
   * @example
   * ```ts
   * import { ChainId } from "@morpho-org/blue-sdk";
   * import { fetchAccrualPosition } from "@morpho-org/blue-sdk-viem";
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() });
   * const market = markets[ChainId.EthMainnet].eth_wstEth;
   * const position = await fetchAccrualPosition(zeroAddress, market.id, client);
   * const projected = position.supplyCollateral(1_000_000_000_000_000_000n);
   * // projected satisfies AccrualPosition
   * ```
   */
  public supplyCollateral(assets: bigint) {
    const position = new AccrualPosition(this, this._market);
    position.collateral += assets;

    return position;
  }

  /**
   * Projects a collateral withdrawal into a new accrued position without changing this position.
   *
   * @param assets - Collateral assets to withdraw, in collateral token base units.
   * @param timestamp - Optional accrual Unix timestamp in seconds. Defaults to the market's `lastUpdate`; earlier timestamps skip interest accrual while still applying the operation.
   * @returns A new accrued position with the reduced collateral balance.
   * @throws {BlueErrors.UnknownOraclePrice} when the market's oracle price is unavailable.
   * @throws {BlueErrors.InsufficientPosition} when the withdrawal exceeds the position's collateral.
   * @throws {BlueErrors.InsufficientCollateral} when the projected position would be unhealthy.
   * @throws {BlueErrors.TotalOverflow} when projected market accrual exceeds a uint128 total.
   * @throws {UnsupportedMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @example
   * ```ts
   * import { AccrualPosition, ChainId, ORACLE_PRICE_SCALE } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { zeroAddress } from "viem";
   *
   * const position = new AccrualPosition(
   *   {
   *     user: zeroAddress,
   *     supplyShares: 100_000_000n,
   *     borrowShares: 50_000_000n,
   *     collateral: 200n,
   *   },
   *   {
   *     params: markets[ChainId.EthMainnet].eth_wstEth,
   *     totalSupplyAssets: 400n,
   *     totalBorrowAssets: 200n,
   *     totalSupplyShares: 400_000_000n,
   *     totalBorrowShares: 200_000_000n,
   *     lastUpdate: 0n,
   *     fee: 0n,
   *     price: ORACLE_PRICE_SCALE,
   *   },
   * );
   * const projected = position.withdrawCollateral(10n);
   * // projected satisfies AccrualPosition
   * ```
   */
  public withdrawCollateral(assets: bigint, timestamp?: BigIntish) {
    if (this._market.price == null) {
      throw new BlueErrors.UnknownOraclePrice(this.marketId);
    }

    const position = this.accrueInterest(timestamp);

    position.collateral -= assets;

    if (position.collateral < 0n) {
      throw new BlueErrors.InsufficientPosition(
        position.user,
        position.marketId,
      );
    }

    if (!position.isHealthy) {
      throw new BlueErrors.InsufficientCollateral(
        position.user,
        position.marketId,
      );
    }

    return position;
  }

  /**
   * Projects a market borrow into a new accrued position without changing this position.
   *
   * @param assets - Borrowed loan assets, or `0n` when `shares` specifies the amount.
   * @param shares - Minted borrow shares, or `0n` when `assets` specifies the amount.
   * @param timestamp - Optional accrual Unix timestamp in seconds. Defaults to the market's `lastUpdate`; earlier timestamps skip interest accrual while still applying the operation.
   * @returns The new accrued position, borrowed assets, and minted borrow shares after rounding.
   * @throws {BlueErrors.TotalOverflow} when accrual or the operation exceeds a market uint128 total.
   * @throws {BlueErrors.UnknownOraclePrice} when the market's oracle price is unavailable.
   * @throws {BlueErrors.InconsistentInput} when both `assets` and `shares` are zero or both are nonzero.
   * @throws {BlueErrors.InsufficientLiquidity} when the market lacks enough loan assets.
   * @throws {BlueErrors.InsufficientCollateral} when the projected position would be unhealthy.
   * @throws {UnsupportedMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @example
   * ```ts
   * import { AccrualPosition, ChainId, ORACLE_PRICE_SCALE } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { zeroAddress } from "viem";
   *
   * const position = new AccrualPosition(
   *   {
   *     user: zeroAddress,
   *     supplyShares: 100_000_000n,
   *     borrowShares: 50_000_000n,
   *     collateral: 200n,
   *   },
   *   {
   *     params: markets[ChainId.EthMainnet].eth_wstEth,
   *     totalSupplyAssets: 400n,
   *     totalBorrowAssets: 200n,
   *     totalSupplyShares: 400_000_000n,
   *     totalBorrowShares: 200_000_000n,
   *     lastUpdate: 0n,
   *     fee: 0n,
   *     price: ORACLE_PRICE_SCALE,
   *   },
   * );
   * const result = position.borrow(10n, 0n);
   * // result satisfies { position: AccrualPosition; assets: bigint; shares: bigint }
   * ```
   */
  // biome-ignore lint/complexity/useMaxParams: TODO refactor to ≤2 params
  public borrow(assets: bigint, shares: bigint, timestamp?: BigIntish) {
    let { _market: market } = this;
    if (market.price == null) {
      throw new BlueErrors.UnknownOraclePrice(market.id);
    }

    // biome-ignore lint/style/noParameterAssign: TODO refactor to avoid mutating parameter
    ({ market, assets, shares } = market.borrow(assets, shares, timestamp));

    const position = new AccrualPosition(this, market);

    position.borrowShares += shares;

    if (!position.isHealthy) {
      throw new BlueErrors.InsufficientCollateral(this.user, this.marketId);
    }

    return { position, assets, shares };
  }

  /**
   * Projects a market repayment into a new accrued position without changing this position.
   *
   * @param assets - Repaid loan assets, or `0n` when `shares` specifies the amount.
   * @param shares - Burned borrow shares, or `0n` when `assets` specifies the amount.
   * @param timestamp - Optional accrual Unix timestamp in seconds. Defaults to the market's `lastUpdate`; earlier timestamps skip interest accrual while still applying the operation.
   * @returns The new accrued position, repaid assets, and burned borrow shares after rounding.
   * @throws {BlueErrors.InconsistentInput} when both `assets` and `shares` are zero or both are nonzero.
   * @throws {BlueErrors.InsufficientPosition} when the repayment exceeds the position's borrow shares.
   * @throws {NegativeValueError} when burning shares would make the market's total borrow shares negative.
   * @throws {BlueErrors.TotalOverflow} when projected market accrual exceeds a uint128 total.
   * @throws {UnsupportedMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @example
   * ```ts
   * import { AccrualPosition, ChainId, ORACLE_PRICE_SCALE } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { zeroAddress } from "viem";
   *
   * const position = new AccrualPosition(
   *   {
   *     user: zeroAddress,
   *     supplyShares: 100_000_000n,
   *     borrowShares: 50_000_000n,
   *     collateral: 200n,
   *   },
   *   {
   *     params: markets[ChainId.EthMainnet].eth_wstEth,
   *     totalSupplyAssets: 400n,
   *     totalBorrowAssets: 200n,
   *     totalSupplyShares: 400_000_000n,
   *     totalBorrowShares: 200_000_000n,
   *     lastUpdate: 0n,
   *     fee: 0n,
   *     price: ORACLE_PRICE_SCALE,
   *   },
   * );
   * const result = position.repay(10n, 0n);
   * // result satisfies { position: AccrualPosition; assets: bigint; shares: bigint }
   * ```
   */
  // biome-ignore lint/complexity/useMaxParams: TODO refactor to ≤2 params
  public repay(assets: bigint, shares: bigint, timestamp?: BigIntish) {
    let { _market: market } = this;
    // biome-ignore lint/style/noParameterAssign: TODO refactor to avoid mutating parameter
    ({ market, assets, shares } = market.repay(assets, shares, timestamp));

    const position = new AccrualPosition(this, market);

    position.borrowShares -= shares;

    if (position.borrowShares < 0n) {
      throw new BlueErrors.InsufficientPosition(
        position.user,
        position.marketId,
      );
    }

    return { position, assets, shares };
  }

  public getBorrowCapacityLimit(options?: MaxBorrowOptions) {
    return this._market.getBorrowCapacityLimit(this, options);
  }

  public getWithdrawCollateralCapacityLimit(
    options?: MaxWithdrawCollateralOptions,
  ) {
    return this._market.getWithdrawCollateralCapacityLimit(this, options);
  }

  public getRepayCapacityLimit(loanTokenBalance: bigint) {
    return this._market.getRepayCapacityLimit(
      this.borrowShares,
      loanTokenBalance,
    );
  }

  // biome-ignore lint/complexity/useMaxParams: TODO refactor to ≤2 params
  public getMaxCapacities(
    loanTokenBalance: bigint,
    collateralTokenBalance: bigint,
    options?: {
      borrow?: MaxBorrowOptions;
      withdrawCollateral?: MaxWithdrawCollateralOptions;
    },
  ): MaxPositionCapacities {
    return {
      supply: {
        value: loanTokenBalance,
        limiter: CapacityLimitReason.balance,
      },
      withdraw: this.withdrawCapacityLimit,
      borrow: this.getBorrowCapacityLimit(options?.borrow),
      repay: this.getRepayCapacityLimit(loanTokenBalance),
      supplyCollateral: {
        value: collateralTokenBalance,
        limiter: CapacityLimitReason.balance,
      },
      withdrawCollateral: this.getWithdrawCollateralCapacityLimit(
        options?.withdrawCollateral,
      ),
    };
  }
}
