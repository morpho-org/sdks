import { type Address, encodeAbiParameters, type Hex, keccak256 } from "viem";
import {
  type Market,
  MarketParams,
  marketParamsAbi,
} from "../../market/index.js";
import { MathLib } from "../../math/MathLib.js";
import type { BigIntish, Hash, MarketId } from "../../types.js";
import { CapacityLimitReason } from "../../utils.js";
import type { IVaultV2Allocation } from "./VaultV2.js";
import type {
  IAccrualVaultV2Adapter,
  IVaultV2Adapter,
} from "./VaultV2Adapter.js";
import { VaultV2Adapter } from "./VaultV2Adapter.js";

/** Plain input shape for a Vault V2 Morpho Blue market adapter using market ids. */
export interface IVaultV2MorphoMarketV1AdapterV2
  extends Omit<IVaultV2Adapter, "adapterId" | "type"> {
  type?: "VaultV2MorphoMarketV1AdapterV2";
  marketIds: MarketId[];
  adaptiveCurveIrm: Address;
  supplyShares: Record<MarketId, bigint>;
}

/** Represents a Vault V2 Morpho Blue market adapter using market ids. */
export class VaultV2MorphoMarketV1AdapterV2
  extends VaultV2Adapter
  implements IVaultV2MorphoMarketV1AdapterV2
{
  public declare readonly type: "VaultV2MorphoMarketV1AdapterV2";

  /**
   * Returns the adapter-wide allocation-cap id.
   *
   * @param address - Adapter address, ABI-encoded after the `"this"` tag and hashed.
   * @returns The adapter-wide allocation-cap id.
   * @example
   * ```ts
   * import { VaultV2MorphoMarketV1AdapterV2 } from "@morpho-org/blue-sdk";
   * import { ZERO_ADDRESS } from "@morpho-org/morpho-ts";
   *
   * const id = VaultV2MorphoMarketV1AdapterV2.adapterCapId(ZERO_ADDRESS);
   * ```
   */
  static adapterCapId(address: Address) {
    return keccak256(
      encodeAbiParameters(
        [{ type: "string" }, { type: "address" }],
        ["this", address],
      ),
    );
  }

  /**
   * Returns the collateral-wide allocation-cap id.
   *
   * @param address - Collateral token address.
   * @returns The collateral-wide allocation-cap id.
   * @example
   * ```ts
   * import { ChainId, getChainAddress, VaultV2MorphoMarketV1AdapterV2 } from "@morpho-org/blue-sdk";
   *
   * const id = VaultV2MorphoMarketV1AdapterV2.collateralCapId(
   *   getChainAddress(ChainId.EthMainnet, "wstEth"),
   * );
   * ```
   */
  static collateralCapId(address: Address) {
    return keccak256(
      encodeAbiParameters(
        [{ type: "string" }, { type: "address" }],
        ["collateralToken", address],
      ),
    );
  }

  /**
   * Returns the adapter-market allocation-cap id.
   *
   * @param address - Adapter address, ABI-encoded after the `"this/marketParams"` tag and before
   *   `params`, then hashed.
   * @param params - Morpho Blue market parameters.
   * @returns The adapter-market allocation-cap id.
   * @example
   * ```ts
   * import { MarketParams, VaultV2MorphoMarketV1AdapterV2 } from "@morpho-org/blue-sdk";
   * import { ZERO_ADDRESS } from "@morpho-org/morpho-ts";
   *
   * const id = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
   *   ZERO_ADDRESS,
   *   MarketParams.idle(ZERO_ADDRESS),
   * );
   * ```
   */
  static adapterMarketCapId(address: Address, params: MarketParams) {
    return keccak256(
      encodeAbiParameters(
        [{ type: "string" }, { type: "address" }, marketParamsAbi],
        ["this/marketParams", address, params],
      ),
    );
  }

  public marketIds: MarketId[];
  public adaptiveCurveIrm: Address;
  public supplyShares: Record<MarketId, bigint>;

  constructor({
    marketIds,
    adaptiveCurveIrm,
    supplyShares,
    ...vaultV2Adapter
  }: IVaultV2MorphoMarketV1AdapterV2) {
    super({
      ...vaultV2Adapter,
      type: "VaultV2MorphoMarketV1AdapterV2",
      adapterId: VaultV2MorphoMarketV1AdapterV2.adapterCapId(
        vaultV2Adapter.address,
      ),
    });

    this.marketIds = marketIds;
    this.adaptiveCurveIrm = adaptiveCurveIrm;
    this.supplyShares = supplyShares;
  }

  /**
   * Returns this adapter's allocation-cap ids for a Morpho Blue market.
   *
   * @param params - Morpho Blue market parameters.
   * @returns A readonly tuple containing the adapter, collateral, and adapter-market
   *   allocation-cap ids, in that order.
   * @example
   * ```ts
   * import {
   *   MarketParams,
   *   VaultV2MorphoMarketV1AdapterV2,
   * } from "@morpho-org/blue-sdk";
   * import { ZERO_ADDRESS } from "@morpho-org/morpho-ts";
   *
   * const marketParams = MarketParams.idle(ZERO_ADDRESS);
   * const adapter = new VaultV2MorphoMarketV1AdapterV2({
   *   address: ZERO_ADDRESS,
   *   parentVault: ZERO_ADDRESS,
   *   skimRecipient: ZERO_ADDRESS,
   *   marketIds: [],
   *   adaptiveCurveIrm: ZERO_ADDRESS,
   *   supplyShares: {},
   * });
   * const [adapterCapId, collateralCapId, adapterMarketCapId] =
   *   adapter.ids(marketParams);
   * ```
   */
  public ids(
    params: MarketParams,
  ): readonly [
    adapterCapId: Hash,
    collateralCapId: Hash,
    adapterMarketCapId: Hash,
  ] {
    return [
      this.adapterId,
      VaultV2MorphoMarketV1AdapterV2.collateralCapId(params.collateralToken),
      VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(this.address, params),
    ];
  }
}

/** Plain input shape for an accrued Vault V2 Morpho Blue market-id adapter. */
export interface IAccrualVaultV2MorphoMarketV1AdapterV2
  extends IVaultV2MorphoMarketV1AdapterV2 {}

/** Represents an accrued Vault V2 Morpho Blue market-id adapter. */
export class AccrualVaultV2MorphoMarketV1AdapterV2
  extends VaultV2MorphoMarketV1AdapterV2
  implements IAccrualVaultV2MorphoMarketV1AdapterV2, IAccrualVaultV2Adapter
{
  constructor(
    adapter: IAccrualVaultV2MorphoMarketV1AdapterV2,
    public markets: Market[],
  ) {
    super(adapter);
  }

  /**
   * {@inheritDoc IAccrualVaultV2Adapter.realAssets}
   * @throws {BlueErrors.TotalOverflow} when projected market accrual exceeds a uint128 total.
   */
  realAssets(timestamp?: BigIntish) {
    return this.markets.reduce((total, market) => {
      const shares = this.supplyShares[market.id] ?? 0n;
      return shares === 0n
        ? total
        : total + market.accrueInterest(timestamp).toSupplyAssets(shares);
    }, 0n);
  }

  /**
   * Returns a new adapter whose underlying markets have been accrued up to the
   * given timestamp.
   * Past timestamps and markets already ahead of `timestamp` keep their snapshots
   * without throwing. Zero-share markets are left unchanged.
   * @param timestamp The Unix timestamp, in seconds, at which to accrue interest.
   * @returns A new `AccrualVaultV2MorphoMarketV1AdapterV2` with contributing
   * markets accrued to `timestamp`.
   * @throws {BlueErrors.TotalOverflow} when projected market accrual exceeds a uint128 total.
   * @throws {UnsupportedMarketIrmError} when forward projection of a market with
   * positive debt requires an unsupported IRM.
   * @example
   * ```ts
   * import { AccrualVaultV2MorphoMarketV1AdapterV2 } from "@morpho-org/blue-sdk";
   * import { fetchAccrualVaultV2 } from "@morpho-org/blue-sdk-viem";
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   *
   * const client = createPublicClient({ chain: base, transport: http() });
   * const vault = await fetchAccrualVaultV2(
   *   "0x4C7b69b4a82e9E5D8ec60E96516f7A0E17CBC55C",
   *   client,
   * );
   * const adapter = vault.accrualAdapters.find(
   *   (a): a is AccrualVaultV2MorphoMarketV1AdapterV2 =>
   *     a instanceof AccrualVaultV2MorphoMarketV1AdapterV2,
   * )!;
   * const accrued = adapter.accrueInterest(adapter.markets[0]!.lastUpdate);
   * // accrued.markets[0]!.lastUpdate === the passed timestamp
   * ```
   */
  accrueInterest(timestamp: BigIntish) {
    return new AccrualVaultV2MorphoMarketV1AdapterV2(
      this,
      this.markets.map((market) =>
        (this.supplyShares[market.id] ?? 0n) === 0n
          ? market
          : market.accrueInterest(timestamp),
      ),
    );
  }

  maxDeposit(_data: Hex, assets: BigIntish) {
    return {
      value: BigInt(assets),
      limiter: CapacityLimitReason.balance,
    };
  }

  /**
   * Returns unbooked supply interest for the routed market at its accrued state.
   * For deposit quotes, accrue to the expected inclusion time plus a caller-chosen delay
   * margin; the current block's state omits interest earned before inclusion.
   * @param data - Encoded market parameters.
   * @param allocations - Recorded liquidity allocations.
   * @returns Nonnegative pending increase, or zero when the cap allocation, routed market
   *   snapshot, or supply shares are absent, or the position is not above the recorded allocation.
   * @throws {InvalidMarketParamsError} When the routing data cannot be decoded as market parameters.
   * @example
   * ```ts
   * import { fetchAccrualVaultV2 } from "@morpho-org/blue-sdk-viem";
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   *
   * const client = createPublicClient({ chain: base, transport: http() });
   * const fetched = await fetchAccrualVaultV2(
   *   "0x91C056B6d4311a743614FBc03ac32d4E6A2d3a3c",
   *   client,
   * );
   * const { timestamp } = await client.getBlock();
   * // Illustrative delays; choose both for the chain and transaction submission path.
   * const expectedInclusionTimestamp = timestamp + 30n;
   * const inclusionMargin = 30n;
   * const { vault } = fetched.accrueInterest(expectedInclusionTimestamp + inclusionMargin);
   * const pending = vault.accrualLiquidityAdapter?.pendingAllocationIncrease?.(
   *   vault.liquidityData,
   *   vault.liquidityAllocations ?? [],
   * ) ?? 0n;
   * ```
   */
  pendingAllocationIncrease(
    data: Hex,
    allocations: readonly IVaultV2Allocation[],
  ): bigint {
    const params = MarketParams.fromHex(data);
    const id = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
      this.address,
      params,
    );
    const recorded = allocations.find((allocation) => allocation.id === id);
    if (recorded == null) {
      return 0n;
    }
    const currentMarket = this.markets.find((entry) => entry.id === params.id);
    const assets =
      currentMarket?.toSupplyAssets(this.supplyShares[params.id] ?? 0n) ?? 0n;
    return MathLib.zeroFloorSub(assets, recorded.allocation);
  }

  maxWithdraw(data: Hex) {
    const marketId = MarketParams.fromHex(data).id;
    // biome-ignore lint/suspicious/noShadow: TODO rename to avoid shadowing
    const market = this.markets.find((market) => market.id === marketId);

    return (
      market?.getWithdrawCapacityLimit({
        supplyShares: this.supplyShares[marketId] ?? 0n,
      }) ?? {
        value: 0n,
        limiter: CapacityLimitReason.position,
      }
    );
  }
}
