import {
  type InputMarketParams,
  type IVaultV2BlueMarketPublicAllocatorConfig,
  type IVaultV2BluePublicAllocatorConfig,
  type MarketParams,
  MarketUtils,
  VaultV2BluePublicAllocatorConfigUtils,
  VaultV2MorphoMarketV1AdapterV2,
} from "@morpho-org/blue-sdk";
import { type Address, type Hash, isAddressEqual } from "viem";
import {
  InconsistentReallocationPenaltyError,
  InvalidBigIntInputError,
  LeverageReallocationExceedsBorrowError,
  LeverageReallocationMarketMismatchError,
  LeverageReallocationNoFlowError,
  LeverageReallocationPenaltyAboveLimitError,
  NegativeInputError,
  NonBooleanInputError,
  NonPositiveInputError,
  ReallocationLoanTokenMismatchError,
  ReallocationWithdrawalOnTargetMarketError,
} from "../../types/index.js";
import { LEVERAGE_MAX_REALLOCATION_PENALTY } from "../constant.js";
import { validateUint256Field } from "../validate.js";

/**
 * One public-allocator call of a ZeroExLeverageBundlesV1 Lever, with the fields the leverage guard
 * reads. It matches the bundle's `PublicAllocations` struct, so the encoded allocations pass as is.
 */
export interface LeverageReallocation {
  /** Vault V2 whose liquidity is moved. */
  readonly vault: Address;
  /** Vault V2 MorphoMarketV1AdapterV2 supplying the target market. */
  readonly adapter: Address;
  /** Target market, which must be the Lever's market. */
  readonly marketParams: InputMarketParams;
  /** Whether the liquidity comes from the vault's idle assets rather than a market. */
  readonly fromIdle: boolean;
  /** Adapter supplying the source market; ignored when `fromIdle`. */
  readonly sourceAdapter: Address;
  /** Source market; ignored when `fromIdle`. */
  readonly sourceMarketParams: InputMarketParams;
  /** Loan-token assets moved into the target market. */
  readonly assets: bigint;
  /** Vault penalty rate passed to the allocator, WAD-scaled. */
  readonly penalty: bigint;
}

/**
 * BluePublicAllocator state the leverage guard reads, indexed by vault address (any casing): each
 * vault's allocator configuration (absent when the vault does not authorize the allocator), its
 * active adapters, and each adapter-market configuration keyed by its `adapterMarketCapId`.
 * `VaultV2BlueReallocationData` matches this shape.
 */
export interface LeverageAllocatorState {
  /** Vault-wide allocator configuration, per vault; absent when the allocator is not authorized. */
  readonly publicAllocatorConfigs: Readonly<
    Record<
      Address,
      | Pick<IVaultV2BluePublicAllocatorConfig, "canPullFromIdle" | "penalty">
      | undefined
    >
  >;
  /** Adapters active for the allocator, per vault. */
  readonly activeAdapters: Readonly<
    Record<Address, ReadonlySet<Address> | undefined>
  >;
  /** Adapter-market allocator configurations, per vault and `adapterMarketCapId`. */
  readonly marketPublicAllocatorConfigs: Readonly<
    Record<
      Address,
      | Readonly<
          Record<
            Hash,
            | Pick<
                IVaultV2BlueMarketPublicAllocatorConfig,
                "vault" | "adapter" | "absoluteCap" | "canPullFromMarket"
              >
            | undefined
          >
        >
      | undefined
    >
  >;
}

/**
 * Computes the `penaltyAssets` a ZeroExLeverageBundlesV1 Lever must sign: each reallocation's
 * `assets × penalty / WAD` rounded up on its own, then summed, exactly as the bundle's
 * `totalPenaltyAssets` and the public allocator charge it. Rounding the sum once instead can be
 * lower and makes the Lever revert. BlueBundlesV1 charges its public-allocator reallocations the same
 * way, so its penalty sum calls this function too and signing and funding checks use one amount.
 *
 * @param reallocations - Reallocations of the Lever, in any order.
 * @returns Total penalty in loan-token assets; zero without reallocations.
 * @example
 * ```ts
 * import { computeLeveragePenaltyAssets } from "@morpho-org/morpho-sdk";
 *
 * const penaltyAssets = computeLeveragePenaltyAssets([
 *   { assets: 1n, penalty: 5_000_000_000_000_000n },
 *   { assets: 1n, penalty: 5_000_000_000_000_000n },
 * ]);
 * // penaltyAssets === 2n
 * ```
 */
export const computeLeveragePenaltyAssets = (
  reallocations: readonly Pick<LeverageReallocation, "assets" | "penalty">[],
): bigint =>
  reallocations.reduce(
    (total, reallocation) =>
      total +
      VaultV2BluePublicAllocatorConfigUtils.getPenaltyAssets(
        reallocation,
        reallocation.assets,
      ),
    0n,
  );

/**
 * Refuses a Lever's public-allocator reallocations unless each one targets exactly the Lever's
 * market, carries the vault's configured penalty rate and at most
 * {@link LEVERAGE_MAX_REALLOCATION_PENALTY}, and follows a route the vault's BluePublicAllocator
 * allows at the data block: the vault authorizes the allocator, the target adapter is active
 * with a positive cap into the market, and the source is either idle the allocator may pull, or
 * another market with the same loan token whose active adapter the allocator may pull from.
 * Together the reallocations must move no more than `maxBorrowAssets`. That sum counts the moved assets only: the
 * penalties and the 0x swap are already inside `maxBorrowAssets` (`maxSwapIn + penaltyAssets − loanAssets`), and the
 * contract pays each penalty out of the borrow. ZeroExLeverageBundlesV1 checks only each target's loan token and pays every
 * penalty asked, so a reallocation into another market with the same loan token would still charge
 * the user. The guard checks that the allocator's own state enables a route, not that the route can execute:
 * adapter compatibility (the market's IRM must be the adapter's `adaptiveCurveIrm`), remaining cap and
 * source liquidity are the planner's (`VaultV2BlueReallocationData`), so pass only reallocations it
 * built; one that fails them reverts onchain without charging anything. The allocator charges only the vault's
 * current penalty rate, so a vault that changes its penalty after the data block makes the Lever revert rather than
 * overcharge. The integrator, such as the front end, supplies and curates the vaults the reallocations come
 * from, and the SDK keeps no vault allowlist: the guard checks each vault's own allocator state, not whether the
 * vault is one to trust. Pure: reads nothing on chain.
 *
 * @param params - Guard inputs.
 * @param params.reallocations - Reallocations the Lever will sign.
 * @param params.marketParams - The Lever's market.
 * @param params.allocator - BluePublicAllocator state at the data block, indexed by vault: the
 *   vault configurations, active adapters and adapter-market configurations keyed by
 *   `adapterMarketCapId`. The guard trusts it as given, so pass the onchain state read at the data block, the
 *   snapshot `market.getVaultV2BlueReallocationData(...)` returns, never a hand-built one: a route that state
 *   wrongly allows is not caught here and reverts onchain or charges the vault's real penalty.
 * @param params.maxBorrowAssets - The Lever's signed borrow cap.
 * @returns Nothing; it throws on the first unsafe reallocation.
 * @throws {LeverageReallocationMarketMismatchError} When a reallocation targets another market.
 * @throws {LeverageReallocationPenaltyAboveLimitError} When a penalty rate exceeds 1%.
 * @throws {InconsistentReallocationPenaltyError} When a penalty rate differs from the vault's configured one.
 * @throws {ReallocationLoanTokenMismatchError} When a source market has another loan token.
 * @throws {ReallocationWithdrawalOnTargetMarketError} When a reallocation pulls from the Lever's own market.
 * @throws {LeverageReallocationNoFlowError} When the allocator cannot move liquidity along the route.
 * @throws {LeverageReallocationExceedsBorrowError} When the reallocations move more than `maxBorrowAssets`, so any
 *   reallocation of a Lever that borrows nothing, which the bundle refuses with `InconsistentBorrowInput`.
 * @throws {InvalidBigIntInputError} When `maxBorrowAssets`, a reallocation's assets or its penalty rate is missing or not
 *   a bigint.
 * @throws {NonPositiveInputError} When a reallocation moves no assets.
 * @throws {NegativeInputError} When a penalty rate is negative.
 * @throws {NonBooleanInputError} When a reallocation's `fromIdle` is missing or not a boolean, with
 *   `field: "reallocation.fromIdle"`.
 * @throws {InvalidBigIntInputError} When the lltv of `marketParams`, or of a reallocation's `marketParams` or
 *   `sourceMarketParams`, does not convert to a bigint, with `field` naming which.
 * @throws {NegativeInputError} When such an lltv is negative, with `field` naming which.
 * @throws {InputExceedsMaxError} When such an lltv exceeds `uint256`, with `field` naming which.
 *   A reallocation's target is checked before its market id is compared.
 * @example
 * ```ts
 * import { validateLeverageReallocations } from "@morpho-org/morpho-sdk";
 * import { VaultV2MorphoMarketV1AdapterV2 } from "@morpho-org/morpho-sdk/blue/entities";
 * import { zeroAddress } from "viem";
 *
 * // `marketParams` is the Lever's market, `vault` a Vault V2 and `adapter` its MorphoMarketV1AdapterV2.
 * const capId = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(adapter, marketParams);
 *
 * const penalty = 1_000_000_000_000_000n;
 *
 * // The `allocator` object below only illustrates state that passes. Never build it by hand: the guard
 * // trusts it as given, so read it at the planning block with `getVaultV2BlueReallocationData` and
 * // validate legs from that snapshot.
 *
 * // Passes: the vault authorizes the allocator and may pull its idle assets, the adapter is active
 * // with a positive cap into the market, the penalty is the vault's 0.1% and 1_000_000 assets stay
 * // within the 2_000_000 borrow cap.
 * validateLeverageReallocations({
 *   reallocations: [
 *     {
 *       vault,
 *       adapter,
 *       marketParams,
 *       fromIdle: true,
 *       sourceAdapter: zeroAddress,
 *       sourceMarketParams: marketParams,
 *       assets: 1_000_000n,
 *       penalty,
 *     },
 *   ],
 *   marketParams,
 *   allocator: {
 *     publicAllocatorConfigs: { [vault]: { canPullFromIdle: true, penalty } },
 *     activeAdapters: { [vault]: new Set([adapter]) },
 *     marketPublicAllocatorConfigs: {
 *       [vault]: {
 *         [capId]: { vault, adapter, absoluteCap: 10_000_000n, canPullFromMarket: false },
 *       },
 *     },
 *   },
 *   maxBorrowAssets: 2_000_000n,
 * });
 * ```
 */
export const validateLeverageReallocations = ({
  reallocations,
  marketParams,
  allocator,
  maxBorrowAssets,
}: {
  readonly reallocations: readonly LeverageReallocation[];
  readonly marketParams: InputMarketParams;
  readonly allocator: LeverageAllocatorState;
  readonly maxBorrowAssets: bigint;
}): void => {
  // A JavaScript caller can omit the cap; refuse it before the aggregate check compares against it.
  if (typeof maxBorrowAssets !== "bigint") {
    throw new InvalidBigIntInputError("maxBorrowAssets", maxBorrowAssets);
  }
  const market = toMarketParams(marketParams, "marketParams");
  let total = 0n;
  for (const reallocation of reallocations) {
    if (typeof reallocation.assets !== "bigint") {
      throw new InvalidBigIntInputError(
        "reallocation.assets",
        reallocation.assets,
      );
    }
    if (reallocation.assets <= 0n) {
      throw new NonPositiveInputError(
        "reallocation.assets",
        reallocation.assets,
      );
    }
    if (typeof reallocation.penalty !== "bigint") {
      throw new InvalidBigIntInputError(
        "reallocation.penalty",
        reallocation.penalty,
      );
    }
    if (reallocation.penalty < 0n) {
      throw new NegativeInputError(
        "reallocation.penalty",
        reallocation.penalty,
      );
    }
    // `fromIdle` selects the route to check: a truthy string or a missing field would check the wrong one.
    if (typeof reallocation.fromIdle !== "boolean") {
      throw new NonBooleanInputError(
        "reallocation.fromIdle",
        reallocation.fromIdle,
      );
    }
    const targetId = toMarketParams(
      reallocation.marketParams,
      "reallocation.marketParams",
    ).id;
    if (targetId !== market.id) {
      throw new LeverageReallocationMarketMismatchError({
        vault: reallocation.vault,
        expected: market.id,
        actual: targetId,
      });
    }
    if (reallocation.penalty > LEVERAGE_MAX_REALLOCATION_PENALTY) {
      throw new LeverageReallocationPenaltyAboveLimitError({
        vault: reallocation.vault,
        penalty: reallocation.penalty,
        max: LEVERAGE_MAX_REALLOCATION_PENALTY,
      });
    }
    validateAllocatorRoute(allocator, { ...reallocation, market });
    total += reallocation.assets;
  }
  if (total > maxBorrowAssets) {
    throw new LeverageReallocationExceedsBorrowError({
      total,
      maxBorrowAssets,
    });
  }
};

/**
 * Builds the market's params without the `MarketParams` constructor, which registers them globally:
 * a validation helper must leave the registry as it found it, even for a market it refuses.
 * @internal
 */
const toMarketParams = (
  params: InputMarketParams,
  field: string,
): MarketParams => {
  let lltv: bigint;
  try {
    lltv = BigInt(params.lltv);
  } catch {
    // A JavaScript caller can pass a fractional, non-numeric or missing LLTV, which BigInt rejects untyped.
    throw new InvalidBigIntInputError(`${field}.lltv`, params.lltv);
  }
  // A negative or oversized LLTV converts, but the market id hash would reject it untyped or hash another market.
  validateUint256Field(`${field}.lltv`, lltv);
  return {
    collateralToken: params.collateralToken,
    loanToken: params.loanToken,
    oracle: params.oracle,
    irm: params.irm,
    lltv,
    id: MarketUtils.getMarketId(params),
    liquidationIncentiveFactor:
      MarketUtils.getLiquidationIncentiveFactor(params),
  };
};

/** Reads a vault-indexed record whatever the casing of its address keys. @internal */
const byAddress = <T>(
  record: Readonly<Record<Address, T>>,
  address: Address,
): T | undefined => {
  const key = (Object.keys(record) as Address[]).find((candidate) =>
    isAddressEqual(candidate, address),
  );
  return key == null ? undefined : record[key];
};

/** Finds the adapter-market configuration of a vault whatever the casing of its keys. @internal */
const findMarketConfig = (
  allocator: LeverageAllocatorState,
  {
    vault,
    adapter,
    marketParams,
  }: {
    readonly vault: Address;
    readonly adapter: Address;
    readonly marketParams: MarketParams;
  },
) => {
  const capId = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
    adapter,
    marketParams,
  ).toLowerCase();
  const config = Object.entries(
    byAddress(allocator.marketPublicAllocatorConfigs, vault) ?? {},
  ).find(([id]) => id.toLowerCase() === capId)?.[1];
  if (
    config == null ||
    !isAddressEqual(config.vault, vault) ||
    !isAddressEqual(config.adapter, adapter)
  ) {
    return undefined;
  }
  return config;
};

/**
 * Throws unless the vault's allocator can move liquidity along the reallocation's route.
 * @internal
 */
const validateAllocatorRoute = (
  allocator: LeverageAllocatorState,
  reallocation: LeverageReallocation & { readonly market: MarketParams },
): void => {
  const { vault, adapter, market } = reallocation;
  const noFlow = new LeverageReallocationNoFlowError({
    vault,
    marketId: market.id,
  });
  const vaultConfig = byAddress(allocator.publicAllocatorConfigs, vault);
  if (vaultConfig == null) {
    throw noFlow;
  }
  if (reallocation.penalty !== vaultConfig.penalty) {
    throw new InconsistentReallocationPenaltyError({
      vault,
      expected: vaultConfig.penalty,
      actual: reallocation.penalty,
    });
  }
  const active = byAddress(allocator.activeAdapters, vault);
  const isActive = (candidate: Address) =>
    active != null &&
    [...active].some((activeAdapter) =>
      isAddressEqual(activeAdapter, candidate),
    );
  const target = findMarketConfig(allocator, {
    vault,
    adapter,
    marketParams: market,
  });
  if (
    !isActive(adapter) ||
    target == null ||
    typeof target.absoluteCap !== "bigint" ||
    target.absoluteCap <= 0n
  ) {
    throw noFlow;
  }
  if (reallocation.fromIdle) {
    if (vaultConfig.canPullFromIdle !== true) {
      throw noFlow;
    }
    return;
  }
  const source = toMarketParams(
    reallocation.sourceMarketParams,
    "reallocation.sourceMarketParams",
  );
  if (!isAddressEqual(source.loanToken, market.loanToken)) {
    throw new ReallocationLoanTokenMismatchError(
      market.loanToken,
      source.loanToken,
    );
  }
  if (source.id === market.id) {
    throw new ReallocationWithdrawalOnTargetMarketError(vault, market.id);
  }
  const sourceConfig = findMarketConfig(allocator, {
    vault,
    adapter: reallocation.sourceAdapter,
    marketParams: source,
  });
  if (
    !isActive(reallocation.sourceAdapter) ||
    sourceConfig == null ||
    sourceConfig.canPullFromMarket !== true
  ) {
    throw noFlow;
  }
};
