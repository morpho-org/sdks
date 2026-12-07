import { type Address, encodeAbiParameters, type Hex, keccak256 } from "viem";
import { VaultV2Errors } from "../../errors.js";
import { MathLib } from "../../math/MathLib.js";
import type { BigIntish, Hash } from "../../types.js";
import { CapacityLimitReason } from "../../utils.js";
import type { AccrualVault } from "../Vault.js";
import type { IVaultV2Allocation } from "./VaultV2.js";
import type {
  IAccrualVaultV2Adapter,
  IVaultV2Adapter,
} from "./VaultV2Adapter.js";
import { VaultV2Adapter } from "./VaultV2Adapter.js";

/** Plain input shape for a Vault V2 adapter investing in a MetaMorpho V1 vault. */
export interface IVaultV2MorphoVaultV1Adapter
  extends Omit<IVaultV2Adapter, "adapterId" | "type"> {
  type?: "VaultV2MorphoVaultV1Adapter";
  morphoVaultV1: Address;
  /**
   * Parent Vault V2 allocation for this adapter, when available.
   *
   * TODO(vNext-major): make `parentAllocation` required.
   */
  readonly parentAllocation?: bigint;
}

/** Represents a MorphoVaultV1Adapter and the address of its wrapped vault. */
export class VaultV2MorphoVaultV1Adapter
  extends VaultV2Adapter
  implements IVaultV2MorphoVaultV1Adapter
{
  public declare readonly type: "VaultV2MorphoVaultV1Adapter";

  /**
   * Returns the adapter-wide allocation-cap id.
   *
   * @param address - Adapter address, ABI-encoded after the `"this"` tag and hashed.
   * @returns The adapter-wide allocation-cap id.
   * @example
   * ```ts
   * import { VaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk";
   *
   * const adapterAddress = "0x2C32fF5E1d976015AdbeA8cC73c7Da3A6677C25F";
   * const id = VaultV2MorphoVaultV1Adapter.adapterCapId(adapterAddress);
   * // id satisfies Hash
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

  public readonly morphoVaultV1: Address;
  /**
   * Parent Vault V2 allocation for this adapter, when available.
   *
   * TODO(vNext-major): make `parentAllocation` required.
   */
  public readonly parentAllocation?: bigint;

  constructor({
    morphoVaultV1,
    parentAllocation,
    ...vaultV2Adapter
  }: IVaultV2MorphoVaultV1Adapter) {
    super({
      ...vaultV2Adapter,
      type: "VaultV2MorphoVaultV1Adapter",
      adapterId: VaultV2MorphoVaultV1Adapter.adapterCapId(
        vaultV2Adapter.address,
      ),
    });

    this.morphoVaultV1 = morphoVaultV1;
    this.parentAllocation = parentAllocation;
  }

  /**
   * Returns this adapter's allocation-cap ids.
   *
   * @returns A readonly tuple containing the adapter-wide allocation-cap id.
   * @example
   * ```ts
   * import { VaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk";
   * import { ZERO_ADDRESS } from "@morpho-org/morpho-ts";
   *
   * const adapter = new VaultV2MorphoVaultV1Adapter({
   *   address: ZERO_ADDRESS,
   *   parentVault: ZERO_ADDRESS,
   *   skimRecipient: ZERO_ADDRESS,
   *   morphoVaultV1: ZERO_ADDRESS,
   * });
   * const [adapterCapId] = adapter.ids();
   * ```
   */
  public ids(): readonly [adapterCapId: Hash] {
    return [this.adapterId];
  }
}

/** Plain input shape for an accrued Vault V2 MetaMorpho V1 adapter. */
export interface IAccrualVaultV2MorphoVaultV1Adapter
  extends IVaultV2MorphoVaultV1Adapter {}

/** Represents the accrued state of a MorphoVaultV1Adapter wrapping Vault V1 or Vault V2. */
export class AccrualVaultV2MorphoVaultV1Adapter
  extends VaultV2MorphoVaultV1Adapter
  implements IAccrualVaultV2MorphoVaultV1Adapter, IAccrualVaultV2Adapter
{
  /**
   * The wrapped MetaMorpho state.
   *
   * @throws {VaultV2Errors.UnderlyingVaultIsVaultV2} when the adapter wraps a Vault V2 instead.
   */
  public declare accrualVaultV1: AccrualVault;

  /** Onchain adapter asset value at the fetched block, defined only when wrapping Vault V2. */
  public readonly underlyingVaultV2Assets: bigint | undefined;

  // biome-ignore lint/complexity/useMaxParams: preserves the canonical public constructor
  constructor(
    adapter: IAccrualVaultV2MorphoVaultV1Adapter,
    underlyingVault: AccrualVault | bigint,
    public shares: bigint,
  ) {
    super(adapter);
    if (typeof underlyingVault === "bigint") {
      this.underlyingVaultV2Assets = underlyingVault;
      const rejectVaultV1Access = () => {
        throw new VaultV2Errors.UnderlyingVaultIsVaultV2(this.morphoVaultV1);
      };
      Object.defineProperty(this, "accrualVaultV1", {
        get: rejectVaultV1Access,
        set: rejectVaultV1Access,
      });
    } else {
      this.accrualVaultV1 = underlyingVault;
    }
  }

  /**
   * Returns underlying assets represented by the adapter's vault shares.
   *
   * Projects nested market interest and Vault V1 fees. Returns zero without projecting the nested
   * vault when the parent Vault V2 tracks no allocation for this adapter, even if the adapter holds
   * Vault V1 shares transferred directly to it. Zero shares also skip projection.
   * An undefined `parentAllocation` preserves legacy
   * share-based accounting.
   * For a wrapped Vault V2, returns the asset snapshot without projecting it to `timestamp`.
   *
   * @param timestamp - Optional accrual Unix timestamp in seconds. Defaults each nested market to its own
   *   `lastUpdate`; markets at or beyond the requested timestamp keep their snapshots without
   *   backward accrual or a timestamp error.
   * @returns The projected underlying assets represented by `shares`, or `0n` when
   *   `parentAllocation` or `shares` is `0n`.
   * @throws {UnknownMarketAllocationError} when the nested Vault V1 withdraw queue references a
   *   market without an allocation.
   * @throws {BlueErrors.TotalOverflow} when projected market accrual exceeds a uint128 total.
   * @throws {UnsupportedMarketIrmError} when forward projection of an allocated nested market with
   *   positive debt requires an unsupported IRM.
   * @example
   * ```ts
   * import { AccrualVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk";
   * import { fetchAccrualVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk-viem";
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   *
   * const client = createPublicClient({ chain: base, transport: http() });
   * const fetched = await fetchAccrualVaultV2MorphoVaultV1Adapter(
   *   "0x2C32fF5E1d976015AdbeA8cC73c7Da3A6677C25F",
   *   client,
   * );
   * const residual = new AccrualVaultV2MorphoVaultV1Adapter(
   *   { ...fetched, parentAllocation: 0n },
   *   fetched.accrualVaultV1,
   *   1n,
   * );
   * const assets = residual.realAssets();
   * // assets === 0n
   * ```
   */
  realAssets(timestamp?: BigIntish) {
    if (this.parentAllocation === 0n || this.shares === 0n) {
      return 0n;
    }
    return (
      this.underlyingVaultV2Assets ??
      this.accrualVaultV1.accrueInterest(timestamp).toAssets(this.shares)
    );
  }

  /**
   * Returns a new adapter whose underlying MetaMorpho V1 vault (and its market
   * positions) has been accrued up to the given timestamp.
   * An adapter with zero parent allocation or zero shares contributes no assets —
   * `realAssets` short-circuits to `0n` without inspecting the nested vault — so
   * it is returned unchanged and never accrues (nor throws for) its economically
   * inactive markets.
   * Past timestamps and markets already ahead of `timestamp` keep their snapshots
   * without throwing.
   * @param timestamp The Unix timestamp, in seconds, at which to accrue interest.
   * @returns A new `AccrualVaultV2MorphoVaultV1Adapter` wrapping the V1 vault
   * accrued to `timestamp`, or this adapter unchanged when its parent allocation
   * or shares are zero or when it wraps a Vault V2 asset snapshot.
   * @throws {UnknownMarketAllocationError} when the underlying V1 vault's withdraw
   * queue references a market without an allocation and both the parent allocation
   * and shares are non-zero.
   * @throws {BlueErrors.TotalOverflow} when projected market accrual exceeds a uint128 total.
   * @throws {UnsupportedMarketIrmError} when forward projection of an allocated
   * nested market with positive debt requires an unsupported IRM and both the
   * parent allocation and shares are non-zero.
   * @example
   * ```ts
   * import { fetchAccrualVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk-viem";
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   *
   * const client = createPublicClient({ chain: base, transport: http() });
   * const adapter = await fetchAccrualVaultV2MorphoVaultV1Adapter(
   *   "0x2C32fF5E1d976015AdbeA8cC73c7Da3A6677C25F",
   *   client,
   * );
   * const timestamp = (await client.getBlock()).timestamp;
   * const accrued = adapter.accrueInterest(timestamp);
   * // accrued.realAssets(timestamp) reflects the V1 vault's assets at `timestamp`
   * ```
   */
  accrueInterest(timestamp: BigIntish) {
    // Mirror `realAssets`: an adapter with no parent allocation or shares never
    // inspects its nested vault, so leave it untouched.
    if (
      this.underlyingVaultV2Assets != null ||
      this.parentAllocation === 0n ||
      this.shares === 0n
    ) {
      return this;
    }
    return new AccrualVaultV2MorphoVaultV1Adapter(
      this,
      this.accrualVaultV1.accrueInterest(timestamp),
      this.shares,
    );
  }

  /**
   * Returns this adapter's capacity to deposit into its Vault V1 vault.
   *
   * Delegates to the nested vault's supply-queue caps. Adapter routing data and
   * `parentAllocation` do not affect this calculation. For Vault V2 the result
   * is conservatively zero because the snapshot does not include the wrapped vault's caps or
   * liquidity adapter state. Vault V2's ERC-4626 `maxDeposit` is a zero stub, not a capacity query.
   *
   * @param _data - Adapter-specific data; ignored by this adapter.
   * @param assets - Maximum underlying assets to deposit, in asset base units.
   * @returns A capacity limit containing the depositable asset amount and either the `cap` or
   *   `balance` limiting reason.
   * @example
   * ```ts
   * import { fetchAccrualVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk-viem";
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   *
   * const client = createPublicClient({ chain: base, transport: http() });
   * const adapter = await fetchAccrualVaultV2MorphoVaultV1Adapter(
   *   "0x2C32fF5E1d976015AdbeA8cC73c7Da3A6677C25F",
   *   client,
   * );
   * const limit = adapter.maxDeposit("0x", 1_000_000n);
   * // limit satisfies CapacityLimit
   * ```
   */
  maxDeposit(_data: Hex, assets: BigIntish) {
    if (this.underlyingVaultV2Assets != null) {
      return { value: 0n, limiter: CapacityLimitReason.cap };
    }
    return this.accrualVaultV1.maxDeposit(assets);
  }

  /**
   * Returns unbooked share appreciation at the adapter's accrued state or Vault V2 snapshot.
   * For deposit quotes, accrue to the expected inclusion time plus a caller-chosen delay
   * margin; the current block's state omits interest earned before inclusion.
   * Residual Vault V1 shares use the nested snapshot when parent allocation is zero.
   * Vault V2 uses the adapter's onchain asset snapshot, which excludes residual shares.
   * @param _data - Adapter routing data; ignored.
   * @param allocations - Recorded liquidity allocations.
   * @returns Nonnegative pending increase, or zero when the adapter allocation is absent,
   *   the adapter holds no shares, or its accounted assets do not exceed the recorded allocation.
   * @example
   * ```ts
   * import { fetchAccrualVaultV2 } from "@morpho-org/blue-sdk-viem";
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   *
   * const client = createPublicClient({ chain: base, transport: http() });
   * const fetched = await fetchAccrualVaultV2(
   *   "0xfDE48B9B8568189f629Bc5209bf5FA826336557a",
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
    _data: Hex,
    allocations: readonly IVaultV2Allocation[],
  ): bigint {
    const recorded = allocations.find(
      (allocation) => allocation.id === this.adapterId,
    );
    if (recorded == null || this.shares === 0n) {
      return 0n;
    }
    return MathLib.zeroFloorSub(
      this.underlyingVaultV2Assets ?? this.accrualVaultV1.toAssets(this.shares),
      recorded.allocation,
    );
  }

  /**
   * Returns underlying assets currently withdrawable through this adapter.
   *
   * Returns a position-limited zero capacity when the parent Vault V2 tracks no allocation for
   * this adapter, even if the adapter holds Vault V1 shares transferred directly to it. An
   * undefined `parentAllocation` preserves legacy share-based accounting. Otherwise, the nested
   * vault applies share conversion and liquidity limiting. For Vault V2 the result
   * is conservatively zero because the snapshot does not include the wrapped vault's idle assets or
   * liquidity adapter state. Vault V2's ERC-4626 `maxWithdraw` is a zero stub, not a liquidity query.
   *
   * @param _data - Adapter-specific data; ignored by this adapter.
   * @returns A capacity limit using `position` for zero parent allocation, or the nested vault's
   *   `balance` or `liquidity` limiting reason otherwise.
   * @example
   * ```ts
   * import { AccrualVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk";
   * import { fetchAccrualVaultV2MorphoVaultV1Adapter } from "@morpho-org/blue-sdk-viem";
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   *
   * const client = createPublicClient({ chain: base, transport: http() });
   * const fetched = await fetchAccrualVaultV2MorphoVaultV1Adapter(
   *   "0x2C32fF5E1d976015AdbeA8cC73c7Da3A6677C25F",
   *   client,
   * );
   * const residual = new AccrualVaultV2MorphoVaultV1Adapter(
   *   { ...fetched, parentAllocation: 0n },
   *   fetched.accrualVaultV1,
   *   1n,
   * );
   * const limit = residual.maxWithdraw("0x");
   * // limit equals { value: 0n, limiter: CapacityLimitReason.position }
   * ```
   */
  maxWithdraw(_data: Hex) {
    // Vault V2 rejects deallocation when its tracked adapter allocation is zero,
    // even if the adapter holds residual Vault V1 shares from direct transfers.
    if (this.parentAllocation === 0n) {
      return { value: 0n, limiter: CapacityLimitReason.position };
    }
    if (this.underlyingVaultV2Assets != null) {
      return { value: 0n, limiter: CapacityLimitReason.liquidity };
    }
    return this.accrualVaultV1.maxWithdraw(this.shares);
  }
}
