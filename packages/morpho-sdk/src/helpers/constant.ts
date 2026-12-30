import { ChainId, MathLib } from '@morpho-org/blue-sdk';
import { Time } from '@morpho-org/morpho-ts';
import { type Address, maxUint96 } from 'viem';

/** Maximum forward accrual window for vault deposits and V1-to-V2 migration, in seconds. */
export const VAULT_DEPOSIT_MAX_DEADLINE_SECONDS = 604_800n;

/** Maximum time between now and a Midnight taker-flow deadline, in seconds. */
export const MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS = 3600n;

/**
 * Minimum time between a Midnight borrow's deadline and its market maturity, in seconds (2 hours).
 * Debt still open at maturity becomes liquidatable, so entity and TransactionPlan borrows prepared at
 * or before maturity that could execute closer to it are rejected. Credit covering the target at
 * preparation does not exempt a borrow; sell credit only inside the window with `takeWithdraw`.
 */
export const MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY = Time.s.from.h(2n);

/**
 * Matches MAX_SLIPPAGE_TOLERANCE, the SDK's other ceiling on a WAD share of user funds; higher fees are rejected as likely unit mistakes.
 * @internal
 */
export const MIDNIGHT_MAX_REFERRAL_FEE_PCT = MathLib.WAD / 10n;

/** Maximum slippage tolerance: 10% */
export const MAX_SLIPPAGE_TOLERANCE = MathLib.WAD / 10n;

/**
 * Largest WAD-scaled gap accepted between a Midnight take's slippage bound and the outcome of
 * filling it across its supplied offers, best price first, and between a buy's `maxContinuousFee` and the market fee:
 * 10%, the value of `MAX_SLIPPAGE_TOLERANCE`.
 */
export const MIDNIGHT_MAX_TAKE_SLIPPAGE = MathLib.WAD / 10n;

/** Default maximum Vault V2 reallocation penalty: zero. */
export const DEFAULT_MAX_REALLOCATION_PENALTY = 0n;

/** Maximum Vault V2 reallocation penalty: 100%. */
export const MAX_REALLOCATION_PENALTY = MathLib.WAD;

/**
 * Largest integrator swap fee a leverage action accepts, WAD-scaled: 10% of the swap input. It is 0x's own default
 * ceiling on `swapFeeBps` (1000), enforced here as well so the bound does not depend on the API key's limit.
 */
export const LEVERAGE_MAX_SWAP_FEE_PCT = MathLib.WAD / 10n;

/**
 * Maximum penalty rate a ZeroExLeverageBundlesV1 Lever accepts per public-allocator reallocation:
 * 1%, WAD-scaled. Fixed; no caller option.
 */
export const LEVERAGE_MAX_REALLOCATION_PENALTY = MathLib.WAD / 100n;

/**
 * LLTV buffer `b`, relative to the LLTV and WAD-scaled: 0.5%. A new or changed position may reach at most
 * `LLTV × (1 − b)`, so it survives an oracle drop of `b` before it becomes liquidatable. See {@link getSafeLtv}.
 */
export const DEFAULT_LLTV_BUFFER = MathLib.WAD / 200n;

/**
 * Execution buffer `ε`, WAD-scaled: 1%. The signed `maxLtv` lets the oracle drop by `ε` between signing and
 * execution, up to the ceiling `DEFAULT_EXECUTION_CAP_BUFFER` sets. See {@link getExecutionMaxLtv}.
 */
export const DEFAULT_EXECUTION_LTV_BUFFER = MathLib.WAD / 100n;

/**
 * Execution cap buffer `ε_cap`, WAD-scaled: half of `DEFAULT_LLTV_BUFFER` (0.25%). A signed `maxLtv` never exceeds
 * `cap / (1 − ε_cap)`. For Blue and Lever, whose cap is `getSafeLtv(lltv)`, a transaction therefore never executes
 * above `LLTV × (1 − b) / (1 − ε_cap)`, which stays under the LLTV; it must stay below `DEFAULT_LLTV_BUFFER`. A
 * Delever's cap is the LTV of doing nothing, which can exceed the LLTV, so its `maxLtv` is also capped at
 * `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN`. See {@link getExecutionMaxLtv}.
 */
export const DEFAULT_EXECUTION_CAP_BUFFER = DEFAULT_LLTV_BUFFER / 2n;

/**
 * Margin a Delever's signed `maxLtv` keeps under the market's LLTV, WAD-scaled: 1 wei, so the signed value is at most
 * `LLTV − 1`, the largest value strictly below the LLTV. The bundle's `maxLtv` check has the same rounding as Blue's
 * health check, so a position that passes it at a `maxLtv` below the LLTV is healthy on Blue whatever the oracle
 * reads. No oracle value enters the cap. A wider margin would revert exits that end between it and the LLTV, which
 * Blue accepts. With this margin, at one oracle price, the bundle refuses and Blue accepts only a final position whose
 * LTV, rounded up, is exactly the LLTV. Fixed; no caller option.
 */
export const LEVERAGE_DELEVER_MAX_LTV_MARGIN = 1n;

/**
 * SDK slippage ceiling per leverage action, WAD-scaled: `MAX_SLIPPAGE_TOLERANCE` (10%) for every action, the
 * ceiling `fetchZeroExQuote` enforces, so the fetch and the builders cannot drift apart. Not configurable.
 */
export const LEVERAGE_MAX_EXECUTION_LOSS = Object.freeze({
  lever: MAX_SLIPPAGE_TOLERANCE,
  delever: MAX_SLIPPAGE_TOLERANCE,
  close: MAX_SLIPPAGE_TOLERANCE,
} as const);

/**
 * Largest amount a Lever's worst swap price (`maxSwapIn` per `minCollateralToBuy`) may be above the market's oracle
 * price, WAD-scaled: 15%. Exactly 15% is accepted, and a price below the oracle, which favours the user, is never
 * refused. Delever and Close are not checked. The worst price uses `maxSwapIn`, which already includes the caller's
 * slippage, so the room left for a gap between 0x's price and the oracle is about 15% minus that slippage (5% at the
 * 10% ceiling).
 * Not configurable.
 */
export const LEVERAGE_MAX_ORACLE_DEVIATION = (MathLib.WAD * 15n) / 100n;

/**
 * Amount a Delever's or a Close's worst swap price (`minRepayAssets` per `maxCollateralToSell`, `minLoanOut` per
 * `maxCollateralIn`) may be below the market's oracle price before evm-simulation's `simulate()` adds a
 * `LEVERAGE_EXIT_ORACLE_DEVIATION` warning to its report, WAD-scaled: 15%, the same value as
 * `LEVERAGE_MAX_ORACLE_DEVIATION`. Exactly 15% does not warn, and a price above the oracle, which favours the user,
 * never does. The Delever and Close builders never refuse on it: they return the deviation in `oracleDeviation`.
 * The threshold is above the 10% slippage ceiling (`LEVERAGE_MAX_EXECUTION_LOSS`), which only bounds what an
 * exact-input Delever signs: its `minRepayAssets` is the quote's `minBuyAmount`, unchanged, and that may be as low as
 * `buyAmount × (1 − slippage)`. Whether an exit warns therefore depends on the quote's `minBuyAmount`, not on the
 * slippage setting alone: a quote at that floor that matches the oracle signs 10% below it, which leaves 5% for
 * price impact and 0x fees before the warning, and a tighter one leaves more.
 * Not configurable.
 */
export const LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING = (MathLib.WAD * 15n) / 100n;

/** Leverage deadline window after the data block, in seconds (1 hour). */
export const LEVERAGE_DEADLINE_WINDOW = 3600n;

/**
 * Margin applied to the interest a Close's debt may accrue before its deadline: the buffer is the debt accrued for
 * the one-hour deadline window at 4× the data block's borrow rate. The factor matches the AdaptiveCurveIrm curve
 * steepness (`AdaptiveCurveIrmLib.CURVE_STEEPNESS` in blue-sdk), the most utilization can raise the rate over its
 * rate at target, while that rate at target itself drifts by well under 1% in an hour (`ADJUSTMENT_SPEED` is 50 per
 * year). It does not cover a rate that rises more than 4×, such as one quoted below target that jumps to full
 * utilization; the Close then reverts instead of overpaying. Fixed; no caller option.
 */
export const LEVERAGE_CLOSE_INTEREST_BUFFER_FACTOR = 4n;

/**
 * Forward interest-accrual window, in seconds (2 hours), reserved in target-market
 * cap checks (BluePublicAllocator max-in, Vault V2 absolute and relative caps) when
 * planning reallocations, so a transaction included after the quote block does not
 * revert on a cap check. Override with
 * `VaultV2BluePublicAllocatorOptions.capAccrualBuffer`.
 */
export const DEFAULT_CAP_ACCRUAL_BUFFER = Time.s.from.h(2n);

/**
 * Default headroom, as a WAD-scaled share of a BluePublicAllocator target-market
 * cap (1%), kept below that cap when an operation's reallocation would
 * otherwise fill it. It absorbs other allocations to the same market between
 * the quote and inclusion. Override with
 * `VaultV2BluePublicAllocatorOptions.allocatorCapHeadroom`.
 */
export const DEFAULT_ALLOCATOR_CAP_HEADROOM = MathLib.WAD / 100n;

/**
 * Minimum shares a Morpho Blue market, Vault V1 or Vault V2 must hold at `DEAD_ADDRESS` to count as
 * protected against share-price inflation (1e9, Protocol team rule).
 */
export const MIN_DEAD_SHARES = 1_000_000_000n;

/** Minimum assets, in the vault asset's smallest unit, a Vault V2's dead shares must be worth (1e6). */
export const MIN_VAULT_V2_DEAD_ASSETS = 1_000_000n;

/** Maximum absolute share price cap (100 RAY). Prevents absurd maxSharePrice values in repay. */
export const MAX_ABSOLUTE_SHARE_PRICE = 100n * MathLib.RAY;

/**
 * The default maximum utilization a source market may reach when withdrawing
 * shared liquidity, scaled by WAD.
 */
export const DEFAULT_WITHDRAWAL_TARGET_UTILIZATION = 90_0000000000000000n;

/**
 * The default target utilization above which shared liquidity reallocations are
 * triggered (and the level the target market is brought back to), scaled by WAD.
 */
export const DEFAULT_SUPPLY_TARGET_UTILIZATION = 90_0000000000000000n;

/**
 * Tokens that require setting allowance from zero before changing approval.
 */
export const APPROVE_ONLY_ONCE_TOKENS: Partial<Record<number, Address[]>> = {
  [ChainId.EthMainnet]: [
    '0xdAC17F958D2ee523a2206206994597C13D831ec7', // USDT
    '0xD533a949740bb3306d119CC777fa900bA034cd52', // CRV
  ],
};

/**
 * Token-specific maximum approval amounts for tokens that cannot use uint256 max.
 */
export const MAX_TOKEN_APPROVALS: Partial<Record<number, Record<Address, bigint>>> = {
  [ChainId.EthMainnet]: {
    '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984': maxUint96, // UNI
    '0xfAbA6f8e4a5E8Ab82F62fe7C39859FA577269BE3': maxUint96, // ONDO
    '0xc00e94Cb662C3520282E6f5717214004A7f26888': maxUint96, // COMP
    '0x6f40d4A6237C257fff2dB00FA0510DeEECd303eb': maxUint96, // FLUID
  },
};
