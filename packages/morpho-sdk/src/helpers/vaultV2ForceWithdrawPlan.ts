import {
  type AccrualVaultV2,
  AccrualVaultV2MorphoMarketV1AdapterV2,
  type Address,
  type MarketId,
  MarketParams,
  MathLib,
} from "@morpho-org/blue-sdk";
import { type Hex, isAddressEqual, maxUint256, zeroAddress } from "viem";
import { NonPositiveInputError } from "../types/index.js";

/**
 * Outcome of resolving a Vault V2 snapshot against VaultExitBundlesV1's force-withdraw
 * preconditions.
 *
 * Discriminated on `type`. Callers that must fail loudly map each non-`"eligible"` tag to a typed
 * error; callers that only frame a UI treat every non-`"eligible"` tag as "no exit available".
 */
export type VaultV2ForceWithdrawEligibility =
  | {
      readonly type: "eligible";
      /** The vault's sole MorphoMarketV1AdapterV2. */
      readonly adapter: AccrualVaultV2MorphoMarketV1AdapterV2;
      /** Market the vault routes penalty-free liquidity through, or `undefined` when unset. */
      readonly liquidityMarketId: MarketId | undefined;
    }
  | { readonly type: "adapterCount"; readonly adapters: number }
  | { readonly type: "adapterMismatch"; readonly adapter: Address }
  | { readonly type: "unsupportedAdapter"; readonly adapter: Address }
  | {
      readonly type: "unsupportedLiquidityAdapter";
      readonly liquidityAdapter: Address;
      readonly adapter: Address;
    }
  | {
      readonly type: "undecodableLiquidityData";
      readonly liquidityAdapter: Address;
      /** Raw `liquidityData` that failed to decode as `MarketParams`. */
      readonly liquidityData: Hex;
      /** The underlying decode failure, preserved for the caller to wrap as `cause`. */
      readonly cause: unknown;
    };

/**
 * Resolves whether a Vault V2 snapshot can be force-withdrawn through VaultExitBundlesV1.
 *
 * Mirrors the contract's four preconditions: `adaptersLength() == 1`, `isAdapter(adapter)`,
 * `adapter.morpho() == BLUE` (implied by the adapter type, whose factory pins Blue), and a
 * `liquidityAdapter` the contract can cast to `IMorphoMarketV1AdapterV2` and whose `liquidityData`
 * decodes as `MarketParams`. Because the exit already requires a single adapter, the only
 * resolvable liquidity configurations are unset or that same adapter.
 *
 * Pure: reads only the supplied snapshot and never throws.
 *
 * @param vaultData - Pre-fetched Vault V2 accrual snapshot.
 * @param adapterOverride - Optional adapter the caller expects; defaults to the vault's sole adapter.
 * @returns The `"eligible"` variant with the resolved adapter and liquidity market, or the tag
 *   describing which precondition failed.
 * @example
 * ```ts
 * import type { AccrualVaultV2 } from "@morpho-org/blue-sdk";
 * import { resolveVaultV2ForceWithdrawEligibility } from "@morpho-org/morpho-sdk";
 *
 * export function checkEligibility(vaultData: AccrualVaultV2) {
 *   const eligibility = resolveVaultV2ForceWithdrawEligibility(vaultData);
 *   if (eligibility.type === "eligible") {
 *     console.log(eligibility.adapter.address, eligibility.liquidityMarketId);
 *   }
 *   return eligibility;
 * }
 * ```
 */
export function resolveVaultV2ForceWithdrawEligibility(
  vaultData: AccrualVaultV2,
  adapterOverride?: Address,
): VaultV2ForceWithdrawEligibility {
  const [soleAdapter] = vaultData.accrualAdapters;
  if (vaultData.accrualAdapters.length !== 1 || soleAdapter == null) {
    return { type: "adapterCount", adapters: vaultData.accrualAdapters.length };
  }

  const adapter = adapterOverride ?? soleAdapter.address;
  if (!isAddressEqual(adapter, soleAdapter.address)) {
    return { type: "adapterMismatch", adapter };
  }
  if (!(soleAdapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2)) {
    return { type: "unsupportedAdapter", adapter };
  }

  const { liquidityAdapter } = vaultData;
  if (isAddressEqual(liquidityAdapter, zeroAddress)) {
    return {
      type: "eligible",
      adapter: soleAdapter,
      liquidityMarketId: undefined,
    };
  }
  if (!isAddressEqual(liquidityAdapter, soleAdapter.address)) {
    return { type: "unsupportedLiquidityAdapter", liquidityAdapter, adapter };
  }

  let liquidityMarketId: MarketId;
  try {
    liquidityMarketId = MarketParams.fromHex(vaultData.liquidityData).id;
  } catch (cause) {
    // Undecodable `liquidityData` reverts the contract's `abi.decode`. Reported separately from a
    // foreign adapter: the adapter here is the right one, only its stored market params are unusable.
    return {
      type: "undecodableLiquidityData",
      liquidityAdapter,
      liquidityData: vaultData.liquidityData,
      cause,
    };
  }

  return { type: "eligible", adapter: soleAdapter, liquidityMarketId };
}

/**
 * Computes the Vault V2 shares that accruing a vault snapshot mints to its owner as management
 * and/or performance fees.
 *
 * Fee shares are minted to the matching recipient during the first withdrawal after accrual.
 * When the owner is both recipients, both fee-share amounts are included. Timestamps before the
 * snapshot's last update are clamped because Vault V2 cannot accrue backwards.
 *
 * @param params - Vault fee-share accrual inputs.
 * @param params.vaultData - Pre-fetched Vault V2 accrual snapshot.
 * @param params.owner - Account whose fee-recipient share mints are measured.
 * @param params.timestamp - Target accrual Unix timestamp in seconds, clamped to `vaultData.lastUpdate`.
 * @returns Shares minted to `owner` by the management and/or performance fees, or `0n` when the
 *   owner is not a fee recipient.
 * @example
 * ```ts
 * import type { AccrualVaultV2 } from "@morpho-org/blue-sdk";
 * import { computeVaultV2ForceWithdrawFeeSharesMinted } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * export function feeShares(
 *   vaultData: AccrualVaultV2,
 *   owner: Address,
 *   timestamp: bigint,
 * ) {
 *   return computeVaultV2ForceWithdrawFeeSharesMinted({
 *     vaultData,
 *     owner,
 *     timestamp,
 *   });
 * }
 * ```
 */
export function computeVaultV2ForceWithdrawFeeSharesMinted(params: {
  readonly vaultData: AccrualVaultV2;
  readonly owner: Address;
  readonly timestamp: bigint;
}): bigint {
  const {
    vault: accruedVault,
    managementFeeShares,
    performanceFeeShares,
  } = params.vaultData.accrueInterest(
    MathLib.max(params.timestamp, params.vaultData.lastUpdate),
  );

  return (
    (isAddressEqual(accruedVault.managementFeeRecipient, params.owner)
      ? managementFeeShares
      : 0n) +
    (isAddressEqual(accruedVault.performanceFeeRecipient, params.owner)
      ? performanceFeeShares
      : 0n)
  );
}

/** Vault V2 force-withdraw amounts derived from a vault snapshot. */
export interface VaultV2ForceWithdrawPlan {
  /** WAD-scaled force-deallocation penalty the vault charges on this adapter. */
  readonly penalty: bigint;
  /** Penalty-inclusive amount requested from the vault. */
  readonly exitAssets: bigint;
  /** Penalty-free leg, withdrawn before any force deallocation. */
  readonly assetsToWithdraw: bigint;
  /** Penalised leg, force-deallocated from the adapter's markets. */
  readonly assetsToDeallocate: bigint;
  /** Upper bound of the assets burned as force-deallocation penalty. */
  readonly penaltyAssets: bigint;
  /** Assets the contract withdraws in total, before the referral fee. */
  readonly withdrawnAssets: bigint;
  /** Assets the adapter's markets can release for *this* `exitAssets`, summed across markets. */
  readonly coveredAssets: bigint;
  /**
   * Largest penalty-inclusive `exitAssets` the snapshot supports.
   *
   * Independent of the requested `exitAssets`, so it is safe to use as an input ceiling. Always an
   * amount the exit actually accepts: `0n` when nothing is exitable, and saturated at `maxUint256`
   * rather than grossing up past the ABI slot.
   */
  readonly maxExitAssets: bigint;
  /** Upper bound of the `forceDeallocate` calls the contract's loop performs. */
  readonly penaltyLegs: number;
}

/**
 * Computes every Vault V2 force-withdraw amount from a vault snapshot, without any RPC.
 *
 * Reproduces `vaultExitBundlesV1ForceWithdrawVaultV2` arithmetic:
 *
 * ```solidity
 * withdrawableAssets = idle + min(liquidityAdapterAssets, liquidityMarketLiquidity);
 * assetsToWithdraw   = min(exitAssets, withdrawableAssets);
 * assetsToDeallocate = mulDivDown(exitAssets - assetsToWithdraw, WAD, WAD + penalty);
 * ```
 *
 * `coveredAssets` sums `min(adapterPosition, marketLiquidity)` over the adapter's markets, minus
 * whatever the penalty-free leg already drained from the liquidity market. The sum is deliberately
 * order-independent: the contract's loop visits every market taking `min(available, remaining)`, so
 * total capacity does not depend on the adapter's storage order — which matters because a drained
 * market is removed from that list mid-loop.
 *
 * That order-independence assumes `VaultExitBundlesV1` copies `adapter.marketIds` into memory
 * *before* the loop. If it instead re-read adapter storage each iteration,
 * `MorphoMarketV1AdapterV2.deallocate`'s swap-and-pop removal of a drained market would make the
 * loop skip markets, and this sum would overstate real capacity — letting an exit through that
 * panics on-chain. The claim is load-bearing for the coverage guard and is verified only by the
 * fork suite, not by any in-repo contract source.
 *
 * @param params - Plan inputs.
 * @param params.vaultData - Pre-fetched Vault V2 accrual snapshot.
 * @param params.adapter - The vault's sole MorphoMarketV1AdapterV2, from
 *   {@link resolveVaultV2ForceWithdrawEligibility}.
 * @param params.liquidityMarketId - Market the vault routes penalty-free liquidity through, or
 *   `undefined` when the vault has no liquidity adapter.
 * @param params.exitAssets - Penalty-inclusive amount to exit, in vault asset base units.
 * @param params.timestamp - Unix timestamp in seconds used to accrue every Morpho Blue market before converting
 *   adapter shares.
 * @returns The resolved plan. `coveredAssets < assetsToDeallocate` means the exit would overrun the
 *   contract's unbounded loop; the caller decides how to report that.
 * @throws {NonPositiveInputError} when `exitAssets` is not positive.
 * @example
 * ```ts
 * import type { AccrualVaultV2 } from "@morpho-org/blue-sdk";
 * import {
 *   computeVaultV2ForceWithdrawPlan,
 *   resolveVaultV2ForceWithdrawEligibility,
 * } from "@morpho-org/morpho-sdk";
 *
 * export function planExit(vaultData: AccrualVaultV2, timestamp: bigint) {
 *   const eligibility = resolveVaultV2ForceWithdrawEligibility(vaultData);
 *   if (eligibility.type !== "eligible") return undefined;
 *   const plan = computeVaultV2ForceWithdrawPlan({
 *     vaultData,
 *     adapter: eligibility.adapter,
 *     liquidityMarketId: eligibility.liquidityMarketId,
 *     exitAssets: 1_000_000n,
 *     timestamp,
 *   });
 *   // plan.withdrawnAssets is what the user receives before the referral fee
 *   return plan;
 * }
 * ```
 */
export function computeVaultV2ForceWithdrawPlan(params: {
  readonly vaultData: AccrualVaultV2;
  readonly adapter: AccrualVaultV2MorphoMarketV1AdapterV2;
  readonly liquidityMarketId: MarketId | undefined;
  readonly exitAssets: bigint;
  readonly timestamp: bigint;
}): VaultV2ForceWithdrawPlan {
  const { vaultData, adapter, liquidityMarketId, exitAssets, timestamp } =
    params;
  // Guard the exported planner: a non-positive `exitAssets` would flow a negative through
  // `min(exitAssets, withdrawable)` and return a plan with negative amounts. The entity and preview
  // reject it upstream; this protects direct importers of the advertised helper.
  if (exitAssets <= 0n) {
    throw new NonPositiveInputError("exitAssets", exitAssets);
  }

  const penalty = vaultData.forceDeallocatePenalties[adapter.address] ?? 0n;
  const idleAssets = vaultData.assetBalance;

  // `min(adapterPosition, marketLiquidity)` per market, on interest-accrued market state — the
  // contract reads `expectedMarketBalances`, so the un-accrued `maxWithdraw` helpers on
  // `AccrualVaultV2` would understate capacity.
  const availableByMarket = new Map(
    adapter.markets.map((market) => {
      const accrued = market.accrueInterest(
        MathLib.max(timestamp, market.lastUpdate),
      );

      return [
        market.id,
        MathLib.min(
          accrued.toSupplyAssets(adapter.supplyShares[market.id] ?? 0n),
          accrued.liquidity,
        ),
      ];
    }),
  );

  const liquidityCapacity =
    liquidityMarketId == null
      ? 0n
      : (availableByMarket.get(liquidityMarketId) ?? 0n);
  const withdrawableAssets = idleAssets + liquidityCapacity;
  const assetsToWithdraw = MathLib.min(exitAssets, withdrawableAssets);
  const assetsToDeallocate = MathLib.mulDivDown(
    exitAssets - assetsToWithdraw,
    MathLib.WAD,
    MathLib.WAD + penalty,
  );

  // The penalty-free leg pulls its shortfall through the liquidity adapter, draining that market
  // before the force-deallocation loop reaches it.
  const drainedFromLiquidityMarket = MathLib.zeroFloorSub(
    assetsToWithdraw,
    idleAssets,
  );
  if (liquidityMarketId != null && drainedFromLiquidityMarket > 0n) {
    availableByMarket.set(
      liquidityMarketId,
      MathLib.zeroFloorSub(liquidityCapacity, drainedFromLiquidityMarket),
    );
  }

  const { coveredAssets, nonEmpty, saturatedCoveredAssets } =
    summarizeMarketCoverage(availableByMarket, liquidityMarketId);

  // Worst-case leg count is the ascending walk: the most markets the loop can touch is the number
  // of smallest positions that together reach `assetsToDeallocate`. Deliberately an upper bound, not
  // a replay of the contract's prefetched `marketIds` order (where an earlier market may cover the
  // whole request in one leg): this count feeds the share-burn *upper* bound behind the slippage
  // floor, so it must hold for any execution order. Replaying a snapshot order that then diverges at
  // inclusion (a market added or drained between `getData()` and execution) would under-count legs,
  // over-state the floor, and false-revert a valid distressed exit — a worse failure than the
  // bounded looseness (≤ `penaltyLegs - 1` asset-units, absorbed by `slippageTolerance`) the
  // ascending walk leaves. Tightening it to the exact walk is a separate change needing fork
  // coverage of the snapshot-vs-execution divergence.
  let penaltyLegs = 0;
  let remaining = assetsToDeallocate;
  for (const available of nonEmpty.toSorted((a, b) => {
    if (a === b) {
      return 0;
    }
    if (a > b) {
      return 1;
    }
    return -1;
  })) {
    if (remaining <= 0n) {
      break;
    }
    penaltyLegs += 1;
    remaining -= MathLib.min(available, remaining);
  }

  return {
    penalty,
    exitAssets,
    assetsToWithdraw,
    assetsToDeallocate,
    // `sum(ceil(assetsᵢ·penalty/WAD)) <= ceil(sum(assetsᵢ)·penalty/WAD) + legs - 1`. The per-leg
    // slack only exists because each chunk rounds its own charge up; at a zero penalty every chunk
    // charges exactly nothing, so carrying the slack would invent penalty assets the contract never
    // debits — inflating the share-burn denominator and weakening the derived bound.
    penaltyAssets:
      penaltyLegs === 0 || penalty === 0n
        ? 0n
        : MathLib.wMulUp(assetsToDeallocate, penalty) + BigInt(penaltyLegs - 1),
    withdrawnAssets: assetsToWithdraw + assetsToDeallocate,
    coveredAssets,
    // Both bounds keep the ceiling *actionable*, since callers cap an input field with it and the
    // coverage error tells them to reduce to it. A vault with nothing to give reports zero: the
    // inversion rounds up to `1n` at a positive penalty, and `1n` withdraws nothing, which the
    // entity rejects. And the gross-up can exceed the ABI slot on an enormous snapshot, which the
    // entity also rejects — so it saturates rather than advertising an unusable amount.
    maxExitAssets:
      withdrawableAssets === 0n && saturatedCoveredAssets === 0n
        ? 0n
        : MathLib.min(
            withdrawableAssets +
              MathLib.wMulUp(
                saturatedCoveredAssets + 1n,
                MathLib.WAD + penalty,
              ) -
              1n,
            maxUint256,
          ),
    penaltyLegs,
  };
}

/**
 * Upper-bounds the vault shares a Vault V2 force withdrawal burns.
 *
 * The contract splits the burn across up to `penaltyLegs + 2` separate `VaultV2.withdraw` calls (the
 * penalty-free leg, one per `forceDeallocate`, and the final deallocated leg), each rounding its own
 * share burn up. Converting the aggregate already spends one ceiling, so the bound adds one share
 * per *additional* leg that moves a positive amount — a zero-amount leg burns `toShares(0, "Up")`
 * and rounds nothing.
 *
 * The result is the **denominator of {@link computeMinForceWithdrawSharePrice}** — the largest share
 * burn the realized exit price is measured against. It takes the max over the two supplied snapshots
 * because interest lowers the burn while management fees raise it, so neither snapshot alone bounds
 * execution. The entity passes the raw `lastUpdate` snapshot and the same vault accrued to `now`
 * (execution time): the raw snapshot underestimates the burn a stale fee-bearing vault realizes —
 * the first withdrawal accrues pending management fees before burning shares — while the `now`
 * accrual underestimates it when it projects interest the chain has not realized (a wall clock
 * running ahead of the chain, or a capped `maxRate`); either alone would lift the floor above the
 * faithful price and trip `SlippageExceeded`. Accruing to `now`, not the caller-chosen `deadline`,
 * tracks execution without letting a long deadline silently weaken the guard; `slippageTolerance`
 * absorbs the residual drift until inclusion.
 *
 * This is **not** the share allowance to authorize. The contract measures the *net* burn, which
 * fee mints to `owner` shrink, and the raw snapshot mints none while the `now` accrual mints
 * `computeVaultV2ForceWithdrawFeeSharesMinted({ vaultData, owner, timestamp: now })`; so the
 * entity nets each endpoint before taking the max (`max(burnRaw, burnNow - feeSharesNow)`) rather
 * than subtracting the `now` fee from a gross max. The allowance is
 * `min(max(mulDivUp(exitAssets, RAY, max(min(mulDivDown(minSharePriceE27, WAD - slippageTolerance,
 * WAD), minSharePriceE27 - 1), 1)), mulDivUp(exitAssets, RAY, minSharePriceE27) + 1)
 * + computeVaultV2ForceWithdrawFeeSharesMinted({ vaultData, owner, timestamp: deadline }),
 * maxUint256)`: the permit pays for the *gross* burn, covering a burn at least one tolerance step
 * below the floor whenever the floor exceeds one RAY unit and, in any case, at least one share
 * above the burn at the floor, so a price within that headroom below the floor reverts on the
 * contract's `minSharePriceE27` check rather than on the allowance; a deeper drop can still
 * surface as an ERC-20 allowance underflow.
 *
 * @param params - Share-bound inputs.
 * @param params.vaultData - Pre-fetched Vault V2 accrual snapshot.
 * @param params.deadlineVaultData - The same vault accrued to a second timestamp; the max of the two
 *   share burns is returned. The entity calls this twice — the raw snapshot for both parameters,
 *   then the `now` accrual for both — and nets each result before taking the max.
 * @param params.plan - Plan from {@link computeVaultV2ForceWithdrawPlan}.
 * @returns An upper bound, in vault shares, of what the exit burns.
 * @example
 * ```ts
 * import { MathLib, type AccrualVaultV2 } from "@morpho-org/blue-sdk";
 * import {
 *   computeVaultV2ForceWithdrawFeeSharesMinted,
 *   computeVaultV2ForceWithdrawSharesBurnt,
 *   type VaultV2ForceWithdrawPlan,
 * } from "@morpho-org/morpho-sdk";
 * import { type Address, maxUint256 } from "viem";
 *
 * export function requiredShareAllowance(
 *   vaultData: AccrualVaultV2,
 *   plan: VaultV2ForceWithdrawPlan,
 *   owner: Address,
 *   now: bigint,
 *   deadline: bigint,
 *   exitAssets: bigint,
 *   minSharePriceE27: bigint,
 *   slippageTolerance: bigint,
 * ) {
 *   const { vault: nowVaultData } = vaultData.accrueInterest(now);
 *   const sharesBurntRaw = computeVaultV2ForceWithdrawSharesBurnt({
 *     vaultData,
 *     deadlineVaultData: vaultData,
 *     plan,
 *   });
 *   const sharesBurntNow = computeVaultV2ForceWithdrawSharesBurnt({
 *     vaultData: nowVaultData,
 *     deadlineVaultData: nowVaultData,
 *     plan,
 *   });
 *   const feeSharesNow = computeVaultV2ForceWithdrawFeeSharesMinted({
 *     vaultData,
 *     owner,
 *     timestamp: now,
 *   });
 *   const sharesBurntForFloor = MathLib.max(
 *     sharesBurntRaw,
 *     sharesBurntNow - feeSharesNow,
 *   );
 *   const allowanceSharePriceE27 = MathLib.max(
 *     MathLib.min(
 *       MathLib.mulDivDown(
 *         minSharePriceE27,
 *         MathLib.WAD - slippageTolerance,
 *         MathLib.WAD,
 *       ),
 *       minSharePriceE27 - 1n,
 *     ),
 *     1n,
 *   );
 *   const requiredShareAllowance = MathLib.min(
 *     MathLib.max(
 *       MathLib.mulDivUp(exitAssets, MathLib.RAY, allowanceSharePriceE27),
 *       MathLib.mulDivUp(exitAssets, MathLib.RAY, minSharePriceE27) + 1n,
 *     ) +
 *       computeVaultV2ForceWithdrawFeeSharesMinted({
 *         vaultData,
 *         owner,
 *         timestamp: deadline,
 *       }),
 *     maxUint256,
 *   );
 *   return requiredShareAllowance;
 * }
 * ```
 */
export function computeVaultV2ForceWithdrawSharesBurnt(params: {
  readonly vaultData: AccrualVaultV2;
  readonly deadlineVaultData: AccrualVaultV2;
  readonly plan: VaultV2ForceWithdrawPlan;
}): bigint {
  const { vaultData, deadlineVaultData, plan } = params;

  // `penaltyAssets` already carries the per-market ceil accumulation, so this is the full
  // penalty-inclusive amount debited from the user's position.
  const grossDebited = plan.withdrawnAssets + plan.penaltyAssets;

  // Only withdrawals that move a positive amount round anything: `toShares(0, "Up")` is `0`. So the
  // penalty-free leg counts only when it pays out, the `forceDeallocate` burns count only at a
  // positive penalty, and the deallocated leg counts only when the loop deallocated something.
  const positiveLegs =
    (plan.assetsToWithdraw > 0n ? 1 : 0) +
    (plan.penalty > 0n ? plan.penaltyLegs : 0) +
    (plan.assetsToDeallocate > 0n ? 1 : 0);

  return (
    MathLib.max(
      vaultData.toShares(grossDebited, "Up"),
      deadlineVaultData.toShares(grossDebited, "Up"),
    ) +
    // `sum(ceil(sharesᵢ)) <= ceil(sum(sharesᵢ)) + (positiveLegs - 1)`: the aggregate conversion above
    // already spends one ceiling, so only the *additional* positive legs can each cost one more
    // share. A fixed `penaltyLegs + 2` overcounts every zero-amount leg, and because this value is
    // the slippage denominator an overcount silently widens the price drop the bound accepts —
    // worst on a dust exit, where two phantom shares can dominate the real burn.
    BigInt(positiveLegs > 0 ? positiveLegs - 1 : 0)
  );
}

/**
 * Computes a lower bound of the Vault V2 shares that a force withdrawal burns.
 *
 * The penalty-free/penalised split can move as liquidity accrues between planning and inclusion.
 * This lower bound is used to reject fee-recipient exits whose fee mints could reach the burn
 * measured by VaultExitBundlesV1, independently of that split.
 *
 * @param params - Lower-bound inputs.
 * @param params.vaultData - Vault V2 snapshot already accrued to the execution timestamp.
 * @param params.plan - Plan from {@link computeVaultV2ForceWithdrawPlan}.
 * @returns A lower bound, in vault shares, of the burn measured by the contract.
 * @example
 * ```ts
 * import type { AccrualVaultV2 } from "@morpho-org/blue-sdk";
 * import {
 *   computeVaultV2ForceWithdrawMinSharesBurnt,
 *   type VaultV2ForceWithdrawPlan,
 * } from "@morpho-org/morpho-sdk";
 *
 * export function minSharesBurnt(
 *   vaultData: AccrualVaultV2,
 *   plan: VaultV2ForceWithdrawPlan,
 * ) {
 *   return computeVaultV2ForceWithdrawMinSharesBurnt({ vaultData, plan });
 * }
 * ```
 */
export function computeVaultV2ForceWithdrawMinSharesBurnt(params: {
  readonly vaultData: AccrualVaultV2;
  readonly plan: VaultV2ForceWithdrawPlan;
}): bigint {
  const { vaultData, plan } = params;

  // The penalty-free/penalised split moves as the liquidity market accrues, but any split debits
  // within `1 + penalty` (< 2 asset units) of `exitAssets`, so `exitAssets - 1` lower-bounds every
  // execution-time split.
  return vaultData.toShares(
    MathLib.min(
      plan.withdrawnAssets +
        MathLib.wMulUp(plan.assetsToDeallocate, plan.penalty),
      MathLib.zeroFloorSub(plan.exitAssets, 1n),
    ),
    "Down",
  );
}

/** Sums usable market liquidity and the ceiling's non-liquidity-market coverage. @internal */
function summarizeMarketCoverage(
  availableByMarket: ReadonlyMap<MarketId, bigint>,
  liquidityMarketId: MarketId | undefined,
) {
  let coveredAssets = 0n;
  const nonEmpty: bigint[] = [];
  for (const available of availableByMarket.values()) {
    if (available <= 0n) {
      continue;
    }
    coveredAssets += available;
    nonEmpty.push(available);
  }

  // `maxExitAssets` must not depend on the requested amount. At the ceiling the penalty-free leg
  // always drains the liquidity market completely, so that market contributes nothing to the
  // force-deallocation loop — whereas a small request leaves part of it, which would overstate the
  // ceiling for callers using it to cap an input.
  let saturatedCoveredAssets = 0n;
  for (const [marketId, available] of availableByMarket) {
    if (marketId === liquidityMarketId) {
      continue;
    }
    if (available > 0n) {
      saturatedCoveredAssets += available;
    }
  }

  return { coveredAssets, nonEmpty, saturatedCoveredAssets };
}
