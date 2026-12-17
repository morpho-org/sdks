import type { MarketId } from '@morpho-org/blue-sdk';
import type { Address, Hex } from 'viem';

/** Every operation type; source of `OperationType`. */
export const OPERATION_TYPES = [
  'blueSupply',
  'blueWithdraw',
  'blueSupplyCollateral',
  'blueBorrow',
  'blueSupplyCollateralBorrow',
  'blueRepay',
  'blueWithdrawCollateral',
  'blueRepayWithdrawCollateral',
  'blueRefinance',
  'vaultV1Deposit',
  'vaultV2Deposit',
  'vaultV1Withdraw',
  'vaultV2Withdraw',
  'vaultV1Redeem',
  'vaultV2Redeem',
  'vaultV2ForceWithdraw',
  'vaultV2ForceRedeem',
  'vaultV1InKindRedeem',
  'vaultV2InKindRedeem',
  'vaultV1MigrateToV2',
  'midnightSupplyCollateral',
  'midnightSupplyCollateralBatch',
  'midnightWithdrawCollateralBatch',
  'midnightSupplyCollateralMakeBorrow',
  'midnightSupplyBlueMakeLend',
  'midnightRedeem',
  'midnightTakeLend',
  'midnightTakeBorrow',
  'midnightTakeWithdraw',
  /** The underlying MidnightAdapterBundlesV1 contract is not audited. */
  'midnightAdapterSell',
  /** The underlying MidnightAdapterBundlesV1 contract is not audited. */
  'midnightAdapterBuy',
  'midnightSupplyCollateralTakeBorrow',
  'midnightRepayWithdrawCollateral',
  'midnightTakeRepayWithdrawCollateral',
] as const;

/** Discriminator for operations and their limits. */
export type OperationType = (typeof OPERATION_TYPES)[number];

/** Readonly ABI struct returned by `Midnight.toMarket`. */
export interface MidnightMarketStruct {
  /** Chain id used to derive the Midnight market id. */
  readonly chainId: bigint;
  /** Midnight contract address for the market. */
  readonly midnight: Address;
  /** Market loan token. */
  readonly loanToken: Address;
  /** Collateral tokens and their liquidation parameters. */
  readonly collateralParams: readonly {
    /** Collateral token address. */
    readonly token: Address;
    /** Loan-to-value ratio in WAD. */
    readonly lltv: bigint;
    /** Liquidation cursor in WAD. */
    readonly liquidationCursor: bigint;
    /** Oracle address. */
    readonly oracle: Address;
  }[];
  /** Market maturity timestamp. */
  readonly maturity: bigint;
  /** Recovery close factor threshold. */
  readonly rcfThreshold: bigint;
  /** Gate for entering the market. */
  readonly enterGate: Address;
  /** Gate for liquidation. */
  readonly liquidatorGate: Address;
}

/** Collateral amount keyed by a Midnight market collateral index. */
export interface MidnightCollateralAmount {
  readonly collateralIndex: bigint;
  readonly assets: bigint;
}

/** Operations acting on one Blue market; source of `BlueMarketOperationType`. */
export const BLUE_MARKET_OPERATION_TYPES = [
  'blueSupply',
  'blueWithdraw',
  'blueSupplyCollateral',
  'blueBorrow',
  'blueSupplyCollateralBorrow',
  'blueRepay',
  'blueWithdrawCollateral',
  'blueRepayWithdrawCollateral',
] as const satisfies readonly OperationType[];

/** Operations acting on one Blue market. */
export type BlueMarketOperationType = (typeof BLUE_MARKET_OPERATION_TYPES)[number];

/** Operations acting on one vault (V1 or V2); source of `VaultOperationType`. */
export const VAULT_OPERATION_TYPES = [
  'vaultV1Deposit',
  'vaultV2Deposit',
  'vaultV1Withdraw',
  'vaultV2Withdraw',
  'vaultV1Redeem',
  'vaultV2Redeem',
  'vaultV2ForceWithdraw',
  'vaultV2ForceRedeem',
  'vaultV1InKindRedeem',
  'vaultV2InKindRedeem',
] as const satisfies readonly OperationType[];

/** Operations acting on one vault (V1 or V2). */
export type VaultOperationType = (typeof VAULT_OPERATION_TYPES)[number];

/** Subject of an operation acting on one Blue market. */
export interface BlueMarketOperationSubject {
  readonly operation: BlueMarketOperationType;
  /** Blue market the operation acts on. */
  readonly marketId: MarketId;
}

/** Subject of a Blue refinance between two markets. */
export interface BlueRefinanceSubject {
  readonly operation: 'blueRefinance';
  /** Market the refinance closes. */
  readonly sourceMarketId: MarketId;
  /** Market the refinance opens. */
  readonly targetMarketId: MarketId;
}

/** Subject of an operation acting on one vault (V1 or V2). */
export interface VaultOperationSubject {
  readonly operation: VaultOperationType;
  /** Vault the operation acts on. */
  readonly vault: Address;
}

/** Subject of a Vault V1 → V2 migration. */
export interface VaultV1MigrateToV2Subject {
  readonly operation: 'vaultV1MigrateToV2';
  /** Vault the migration exits. */
  readonly sourceVault: Address;
  /** Vault the migration enters. */
  readonly targetVault: Address;
}

/** Subject of a Midnight collateral supply: one collateral slot of one Midnight market. */
export interface MidnightCollateralOperationSubject {
  /** `midnightSupplyCollateralMakeBorrow` is the per-index limit for a MidnightBundlesV2 maker bundle that publishes a borrow offer root through a ratifier. */
  readonly operation: 'midnightSupplyCollateral' | 'midnightSupplyCollateralMakeBorrow';
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`), not a Blue market id. */
  readonly marketId: Hex;
  /** Index of the collateral in the market's `collateralParams`. */
  readonly collateralIndex: bigint;
}

/** Subject of a Midnight maker bundle that parks loan assets on Morpho Blue. */
export interface MidnightBlueParkingSubject {
  readonly operation: 'midnightSupplyBlueMakeLend';
  /** Blue loan token used to measure the sender's debit of the parked amount. */
  readonly loanToken: Address;
  /** Blue market the callback supplies into. */
  readonly marketId: MarketId;
  /** Salt used to derive the BlueBuyCallback address. */
  readonly callbackSalt: Hex;
}

/** Subject of a direct Midnight redeem: the account's credit in one Midnight market. */
export interface MidnightRedeemSubject {
  readonly operation: 'midnightRedeem';
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`), not a Blue market id. */
  readonly marketId: Hex;
}

/** Subject of a Midnight sell or direct collateral supply batch. */
export interface MidnightSellSubject {
  readonly operation:
    | 'midnightSupplyCollateralBatch'
    | 'midnightTakeBorrow'
    | 'midnightTakeWithdraw'
    | 'midnightSupplyCollateralTakeBorrow';
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`), not a Blue market id. */
  readonly marketId: Hex;
}

/** Subject of Midnight collateral withdrawal, optionally combined with debt repayment. */
export interface MidnightRepayWithdrawCollateralSubject {
  readonly operation:
    | 'midnightWithdrawCollateralBatch'
    | 'midnightRepayWithdrawCollateral'
    | 'midnightTakeRepayWithdrawCollateral';
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`), not a Blue market id. */
  readonly marketId: Hex;
}

/** Subject of a Midnight buy: one market's account net position. */
export interface MidnightBuySubject {
  readonly operation: 'midnightTakeLend';
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`). */
  readonly marketId: Hex;
}

/**
 * Repaid-credit `Withdraw` that funds a `midnightAdapterBuy`: the adapter that
 * withdraws and the Midnight market it withdraws from. The underlying
 * MidnightAdapterBundlesV1 contract is not audited.
 */
export interface MidnightAdapterBuyFundingWithdrawal {
  /** The order's adapter for `midnightMarket` funding, the funding adapter for `midnightAdapter` funding. */
  readonly adapter: Address;
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`) the adapter withdraws repaid credit from. */
  readonly marketId: Hex;
}

/** Subject of a ZeroExLeverageBundlesV1 operation on a Blue market. */
export interface LeverageOperationSubject {
  readonly operation: LeverageOperationType;
  /** Blue market whose position the operation levers, delevers or closes. */
  readonly marketId: MarketId;
}

/** Protocol entity a limit's operation acts on, keyed by `operation`; used by `SimulatedOperation`. */
export type SimulationOperationSubject =
  | BlueMarketOperationSubject
  | BlueRefinanceSubject
  | VaultOperationSubject
  | VaultV1MigrateToV2Subject
  | MidnightCollateralOperationSubject
  | MidnightBlueParkingSubject
  | MidnightRedeemSubject
  | MidnightBuySubject
  | MidnightSellSubject
  | {
      /** The underlying MidnightAdapterBundlesV1 contract is not audited. */
      readonly operation: 'midnightAdapterSell';
      /** MidnightAdapter whose credit the vault sells. */
      readonly adapter: Address;
      readonly marketId: Hex;
    }
  | {
      /** The underlying MidnightAdapterBundlesV1 contract is not audited. */
      readonly operation: 'midnightAdapterBuy';
      /** MidnightAdapter that buys credit for the vault. */
      readonly adapter: Address;
      readonly marketId: Hex;
      /** Adapter and Midnight market whose repaid-credit `Withdraw` funds the buy, when declared. */
      readonly fundingWithdrawal?: MidnightAdapterBuyFundingWithdrawal;
    }
  | MidnightRepayWithdrawCollateralSubject;

/** Subject of a BlueFallbackRolling roll: the Midnight position it closes and the Blue market it opens. */
export interface MidnightRollOperationSubject {
  readonly operation: 'midnightBlueFallbackRollingRoll';
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`) the debt is rolled from. */
  readonly marketId: Hex;
  /** Blue market the debt is rolled into. */
  readonly blueMarketId: MarketId;
  /** Index of the rolled collateral in the Midnight market's `collateralParams`. */
  readonly collateralIndex: bigint;
}

/**
 * Operation subject in an input-based result; adds leverage and roll operations, which only `SimulateInputParams`
 * accepts.
 */
export type SimulationInputOperationSubject =
  | SimulationOperationSubject
  | LeverageOperationSubject
  | MidnightRollOperationSubject;

/** Caller-quoted net amounts in raw units over the whole bundle.
 * Every operation requires its applicable position side. Midnight Blue parking
 * requires `sharesMinted` on the callback's Blue supply position and exact
 * `assetsPaid`. Payout operations require `assetsReceived` (in-kind redeems require
 * `positions` or `assetsReceived` in its place), pay-in operations require
 * `assetsPaid`, and the combined collateral operations add the active-leg rules.
 * The package README's `Limits` section lists the required minimums and caps, and
 * the per-operation table is in `docs/migrations/evm-simulation-v7-to-v8.md`.
 * Only optional extra fields go unchecked when omitted.
 */
export interface SlippageQuote {
  /**
   * Expected net assets credited to the receiver. For `midnightAdapterSell`,
   * this is the parent vault's net increase in the market's loan token.
   * For in-kind vault redemptions,
   * this measures only the wallet balance of the vault asset; quote `positions`
   * for the delivered Morpho Blue supply shares. A derived same-token combined
   * operation reports the signed net wallet change, including zero or a debit.
   */
  readonly assetsReceived?: bigint;
  /**
   * Expected net shares added to the position. For debt shares, this is a
   * maximum: minting more debt shares than quoted is adverse.
   */
  readonly sharesMinted?: bigint;
  /**
   * Expected net assets debited from the sender. Blue collateral supplies also
   * count gross owner-originated token transfers (including native ETH), without
   * netting proceeds or refunds; the larger of net debit and observed gross pulls is capped.
   * Derived same-token collateral/borrow pay-in quotes remain net; explicit
   * pay-in quotes still use the gross cap.
   * Combined ETH/wNative collateral measurements cap the larger of net payment
   * and gross ETH plus wNative outflows, offsetting only matching conversion
   * receipts. Native-sentinel quote payment adds only net wNative debits;
   * credits never reduce payment. ETH-only fallbacks retain the gross ETH cap.
   * In those fallbacks, ETH sent to the wrapper is offset only up to ETH returned
   * from it on unwrap minus external wNative credits (excluding mints and
   * self-transfers), floored at zero. Ordinary refunds do not offset gross sends.
   * Missing transfer evidence retains the net measurement. `assetPaid` is rejected for
   * every `midnightTakeLend`, `midnightRepayWithdrawCollateral`,
   * `midnightTakeRepayWithdrawCollateral` and `midnightSupplyBlueMakeLend`
   * limit because the paid token is always the market's loan token. On wNative
   * loan markets, payment counts ETH sent plus the net wNative change.
   * For `midnightAdapterBuy`, this is the sum of `buyerAssets` in the bundle's
   * Midnight `Take` events on the declared market where the adapter is the
   * buying taker, whatever source funds them.
   */
  readonly assetsPaid?: bigint;
  /**
   * Expected shares removed from the position. For debt shares, this is a
   * minimum: burning fewer debt shares than quoted is adverse. For vault exits,
   * including source-vault migrations, quote-only limits use the net balance
   * decrease. Typed-input limits add back shares of that vault minted to the
   * measured account during the bundle.
   */
  readonly sharesBurned?: bigint;
  /**
   * Expected net collateral added to the position, bounded below and above
   * by the quote minus/plus slippage tolerance. Typed-input exact amounts
   * remain exact; derived inactive placeholders only forbid collateral loss.
   * Explicit quotes on inactive legs retain both bounds. Measurable only on
   * `blueSupplyCollateral` and `blueSupplyCollateralBorrow` (the Blue
   * position's `collateral`) and Midnight collateral supplies
   * (`collateral(marketId, account, collateralIndex)`).
   */
  readonly collateralSupplied?: bigint;
  /**
   * Expected net collateral removed from the Blue position. This is a maximum:
   * withdrawing more collateral than quoted is adverse. Measurable only on
   * `blueWithdrawCollateral` and `blueRepayWithdrawCollateral`.
   */
  readonly collateralWithdrawn?: bigint;
  /**
   * Expected net Midnight credit units removed by `midnightRedeem`,
   * `midnightTakeWithdraw` or `midnightAdapterSell`. An adapter sell measures
   * the adapter's credit, including repaid credit withdrawn at par before fills.
   * Credit units are zero-coupon claims
   * on one loan-token asset each, not ERC-20 shares. Both sides of the bundle
   * read `updatePositionView(market, id, account)` in the simulated block, so
   * continuous fees and realized losses accrued since the position's last update
   * are applied before the change is measured. This is a maximum: removing more
   * credit than quoted is adverse.
   */
  readonly creditRedeemed?: bigint;
  /**
   * `midnightTakeBorrow` and `midnightSupplyCollateralTakeBorrow` only:
   * expected drop in the account's net Midnight
   * position (credit minus debt), in units. Credit is read with
   * `updatePositionView(market, id, account)` and debt with `debt(id, account)`
   * in the simulated block on both sides. This is a maximum: selling more units
   * than quoted is adverse.
   */
  readonly unitsSold?: bigint;
  /**
   * `midnightTakeLend` and `midnightAdapterBuy`: expected increase in the
   * account's (for an adapter buy, the adapter's) net Midnight position (credit
   * minus debt), in units. Credit and debt are read in the simulated block on
   * both sides. This is a minimum: buying fewer units than quoted is adverse.
   * A buy funded by repaid credit of its own market nets that par withdrawal.
   */
  readonly unitsBought?: bigint;
  /**
   * `midnightRepayWithdrawCollateral` and `midnightTakeRepayWithdrawCollateral` only: expected net Midnight debt units
   * removed from the account (`debt` before minus after the whole bundle).
   * This is a minimum: repaying less than quoted is adverse.
   */
  readonly debtRepaid?: bigint;
  /**
   * `midnightWithdrawCollateralBatch`, `midnightRepayWithdrawCollateral` and `midnightTakeRepayWithdrawCollateral`: expected collateral removed from
   * the Midnight position and delivered to `receiver` for each collateral index.
   */
  readonly collateralWithdrawals?: readonly MidnightCollateralAmount[];
  /**
   * `midnightSupplyCollateralBatch` and `midnightSupplyCollateralTakeBorrow`: the exact collateral supplied
   * and exact minimum collateral credited to the account at each index.
   * Percentage tolerance does not widen this amount. Each entry is checked
   * independently against the Midnight collateral-slot delta and also sets
   * the sender's exact pull cap for that token.
   */
  readonly collateralSupplies?: readonly MidnightCollateralAmount[];
  /**
   * In-kind vault redemptions only: the expected Blue supply shares delivered
   * to the receiver in each market, measured over the whole bundle. Required
   * unless `assetsReceived` is quoted — proceeds can land on Blue supply
   * positions or the wallet — and supplied entries must be a non-empty array
   * with positive `supplyShares`. This is an
   * output, so delivering less than the quote (minus tolerance) is adverse.
   * Quote shares, not assets: convert a preview's delivered assets with the
   * accrued market's `toSupplyShares(assets, "Down")` at the simulated block.
   * Interest accrued between quote and execution lowers the delivered shares.
   */
  readonly positions?: readonly InKindPositionQuote[];
  /**
   * Vault V2 force exits only (`vaultV2ForceWithdraw`, `vaultV2ForceRedeem`):
   * the expected total penalty assets charged to the account across all force
   * deallocations in the bundle. This is a cost, so a higher realized penalty
   * than the quote (plus tolerance) is adverse.
   */
  readonly penalty?: bigint;
  /**
   * Vault V2 force exits only (`vaultV2ForceWithdraw`, `vaultV2ForceRedeem`):
   * the expected assets withdrawn from each Blue market by the force
   * deallocations. Each entry is a cost-side bound: deallocating more than the
   * quote (plus tolerance), or deallocating in a market not listed, is adverse.
   */
  readonly deallocations?: readonly ForceExitDeallocationQuote[];
}

/**
 * Scalar quote fields and their bound direction: `output: true` marks a minimum
 * bound (observed may not fall below the quote), `output: false` a cap. Debt
 * shares flip the direction at each use site. Array and object quote fields
 * (`positions`, `deallocations`, `sharePrice`, `position`) are checked by their
 * own rules and are not scaled here. @internal
 */
export const QUOTE_FIELD_DIRECTION = {
  assetsReceived: { output: true },
  assetsPaid: { output: false },
  sharesMinted: { output: true },
  sharesBurned: { output: false },
  collateralSupplied: { output: true },
  collateralWithdrawn: { output: false },
  creditRedeemed: { output: false },
  unitsSold: { output: false },
  unitsBought: { output: true },
  debtRepaid: { output: true },
} as const satisfies Partial<Record<keyof SlippageQuote, { readonly output: boolean }>>;

/** Scalar amount fields identified by the per-side `fieldChecks` report. */
export type ScalarQuoteField = keyof typeof QUOTE_FIELD_DIRECTION;

/**
 * The cap an inactive combined-op leg quotes: `0` is rejected, so `1n` marks
 * "this leg is not used".
 * @internal
 */
export const INACTIVE_LEG_CAP = 1n;

/** One Blue market's expected delivered supply shares in an in-kind vault redemption. */
export interface InKindPositionQuote {
  /** Blue market the position is delivered in. */
  readonly marketId: MarketId;
  /** Expected supply shares delivered to the receiver. */
  readonly supplyShares: bigint;
}

/** One Blue market's expected deallocated assets in a Vault V2 force exit. */
export interface ForceExitDeallocationQuote {
  /** Blue market the assets are deallocated from. */
  readonly marketId: MarketId;
  /** Expected assets deallocated from the market. */
  readonly assets: bigint;
}

/** Bound on the realized conversion rate between two quoted amounts. */
export interface SharePriceLimit {
  /**
   * Expected RAY-scaled assets per share: raw assets per raw share × 1e27, the
   * scaling VaultBundlesV1 `maxSharePrice` and VaultExitBundlesV1
   * `minSharePriceE27` use. The realized rate is measured on what moves in and
   * out of the wallet. Referral fees, a flat share of the amount on every
   * route that takes `referralFeePct`, must be folded into `expected`:
   * `price * WAD / (WAD - feePct)` when a higher price is adverse (deposits,
   * supply, repays), `price * (WAD - feePct) / WAD` when a lower one is
   * (withdrawals, redeems, force exits, borrows). A force exit's
   * `minSharePriceE27` already nets the force-deallocation penalty — only its
   * referral fee is deducted after the check, so it needs only the
   * referral-fee adjustment; never apply the percentage formula to a penalty.
   * For any other charge that isn't a flat share of the amount, derive
   * `expected` from the quoted delivered amount (e.g.
   * `previewVaultV2ForceWithdraw`) instead of a percentage.
   */
  readonly expected: bigint;
  /** WAD-scaled fraction from 0 to 1e18 inclusive; 1e16 means 1%. No default. */
  readonly tolerance: bigint;
}

/** Absolute bounds on the subject's Blue position after the whole bundle. */
export interface BluePositionBounds {
  /** Maximum allowed `borrowShares`, inclusive. */
  readonly maxBorrowShares?: bigint;
  /** Minimum allowed `supplyShares`, inclusive. */
  readonly minSupplyShares?: bigint;
  /** Minimum allowed `collateral`, inclusive. */
  readonly minCollateral?: bigint;
}

/** Absolute bound on the subject's Midnight credit after the whole bundle. */
export interface MidnightPositionBounds {
  /**
   * Maximum allowed credit units, inclusive, read with `updatePositionView`
   * after the bundle. `0n` requires the redeem to close the position.
   */
  readonly maxCredit: bigint;
}

/** Absolute bounds on a Midnight debt position after the whole bundle. */
export interface MidnightDebtPositionBounds {
  /** Maximum allowed debt, inclusive. `0n` requires the bundle to close the debt. */
  readonly maxDebt?: bigint;
  /** Maximum collateral remaining at each index, inclusive. `assets: 0n` requires it emptied. */
  readonly maxCollateral?: readonly MidnightCollateralAmount[];
}

/** Caller quote and permitted adverse percentage deviation. */
export interface SlippageLimits {
  readonly quote: SlippageQuote;
  /**
   * WAD-scaled fraction strictly below 1e18; 1e16 means 1%. Defaults to
   * blue-sdk's `DEFAULT_SLIPPAGE_TOLERANCE` (3e14, 0.03%).
   */
  readonly slippageTolerance?: bigint;
  /**
   * Optional bound on the realized assets-per-share rate, computed from the two
   * quoted amounts the operation prices. Both amounts of the priced pair must be
   * quoted in `quote`; the adverse direction depends on the operation type.
   */
  readonly sharePrice?: SharePriceLimit;
  /**
   * Optional absolute bounds on the subject's position after the whole
   * bundle, compared inclusively and not scaled by `slippageTolerance`. Blue
   * operations use `BluePositionBounds`; `midnightRedeem` uses
   * `MidnightPositionBounds`; `midnightRepayWithdrawCollateral` and its take
   * variant use `MidnightDebtPositionBounds`. For `blueRefinance`, bounds
   * apply to the target market, where the debt lands. Midnight bounds allow
   * zero to require a position to be closed or collateral index emptied.
   */
  readonly position?: BluePositionBounds;
}

/**
 * The limits actually checked, with the tolerance that was applied (defaults
 * resolved) and the caller's optional `sharePrice`/`position` bounds carried
 * through. Returned in the verification result.
 */
export type CheckedSlippageLimits = Omit<SlippageLimits, 'slippageTolerance' | 'position'> & {
  /** Percentage tolerance applied only to explicitly quoted sides. */
  readonly slippageTolerance: bigint;
  /** Blue bounds, `maxCredit` alone on `midnightRedeem`, or debt and collateral bounds on `midnightRepayWithdrawCollateral` and `midnightTakeRepayWithdrawCollateral`. */
  readonly position?: BluePositionBounds &
    Partial<MidnightPositionBounds> &
    MidnightDebtPositionBounds;
  /**
   * Input-based scalar checks: `exact` requires equality; `minimum` and
   * `maximum` are zero-tolerance derived bounds. `quoted` uses
   * `slippageTolerance`. Absent for quote-only operations.
   */
  readonly fieldChecks?: Readonly<
    Partial<Record<ScalarQuoteField, 'exact' | 'minimum' | 'maximum' | 'quoted'>>
  >;
};

/** An operation limit as checked, with per-side checks and the quoted-side tolerance resolved. */
export type CheckedOperationLimit = OperationLimit & CheckedSlippageLimits;

/**
 * A leverage operation as checked, with the caller transaction that ran it. Its bounds come from `inputs` and
 * `zeroExQuote`, so `quote` is empty and `slippageTolerance` is zero.
 */
export type CheckedLeverageOperationLimit = LeverageOperationLimit &
  CheckedSlippageLimits & {
    /** Zero-based index of the caller transaction that ran the operation. */
    readonly transactionIndex: number;
  };

/** A BlueFallbackRolling roll as checked, with the caller transaction that ran it. */
export type CheckedMidnightRollOperationLimit = MidnightRollOperationLimit &
  CheckedSlippageLimits & {
    /** Zero-based index of the caller transaction that ran the operation. */
    readonly transactionIndex: number;
  };

/** An input-based operation with its derived quote and per-side checks resolved. */
export type CheckedInputOperationLimit = InputOperationLimit & CheckedSlippageLimits;

/**
 * Checked limits for requests that may contain input-based operations.
 * Approval limits (`limits.approvals` and the derived allowlist) are checked
 * but not reported here.
 */
export interface CheckedSimulationInputLimits {
  /** Verified control effects with resolved zero-based caller transaction indices. */
  readonly effects?: readonly (SimulationEffect & { readonly txIdx: number })[];
  readonly operations: readonly (
    | CheckedOperationLimit
    | CheckedInputOperationLimit
    | CheckedLeverageOperationLimit
    | CheckedMidnightRollOperationLimit
  )[];
}

/**
 * The limits a simulation checked, as reported in `SimulationVerification.limits`.
 * Approval limits (`limits.approvals` and the derived allowlist) are checked
 * but not reported here.
 */
export interface CheckedSimulationLimits {
  /** Verified control effects with resolved zero-based caller transaction indices. */
  readonly effects?: readonly (SimulationEffect & { readonly txIdx: number })[];
  readonly operations: readonly CheckedOperationLimit[];
}

/** One approval, Morpho authorization, or Midnight authorization explicitly permitted by the caller. */
export type ApprovalLimit =
  | {
      readonly type: 'token';
      readonly token: Address;
      readonly owner: Address;
      readonly spender: Address;
    }
  | {
      readonly type: 'morphoAuthorization';
      readonly authorizer: Address;
      readonly authorized: Address;
    }
  | {
      /** Midnight `setIsAuthorized(authorized, true, onBehalf)`: full control of `onBehalf`'s Midnight account. */
      readonly type: 'midnightAuthorization';
      readonly onBehalf: Address;
      readonly authorized: Address;
    };

/** Midnight operation limits that accept a supplied market struct. @internal */
export const MIDNIGHT_MARKET_INPUT_OPERATION_TYPES = [
  'midnightSupplyCollateralBatch',
  'midnightSupplyCollateral',
  'midnightSupplyCollateralMakeBorrow',
  'midnightTakeLend',
  'midnightTakeBorrow',
  'midnightSupplyCollateralTakeBorrow',
] as const satisfies readonly OperationType[];

type MidnightCollateralLimitFields = {
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`). */
  readonly marketId: Hex;
  /**
   * `Midnight.toMarket` struct for a market this bundle creates on first
   * use. Its id must equal `marketId`.
   */
  readonly market?: MidnightMarketStruct;
  /** Index of the supplied collateral in the market's `collateralParams`. */
  readonly collateralIndex: bigint;
};

/** Caller-selected action and subject with the same quote/tolerance shape for every action.
 * Prefer `InputOperationLimit` for types covered by `OperationInputs`. Quotes
 * remain required for refinance, in-kind redeems, force exits and Midnight
 * operations.
 * Measurements cover the entire bundle for the named subject, never an inferred
 * individual transaction. Use separate simulations for per-transaction bounds.
 */
export type OperationLimit = QuotedOperationLimit & ReallocationRateLimit;

type QuotedOperationLimit = SlippageLimits & {
  readonly inputs?: never;
  readonly referralFee?: never;
  readonly reallocationPenalty?: never;
  /**
   * Position/share owner when supported; defaults to the transaction sender.
   * Midnight sell, takeLend, and repay-withdraw limits always measure the
   * sender and reject any explicit `account`.
   */
  readonly account?: Address;
  /**
   * Explicit asset paid; defaults to the action underlying. For
   * `midnightSupplyCollateral` or `midnightSupplyCollateralMakeBorrow` with a
   * supplied `market`, omit this override or set it to
   * `market.collateralParams[collateralIndex].token`; otherwise
   * `simulate()` throws `SimulationValidationError`. In other cases, the
   * quote-only override is trusted as given and never checked against the subject's
   * token: a wrong address measures a token the bundle does not move, so the
   * required caps pass vacuously. Omit it unless native ETH is paid, in which
   * case use viem's `ethAddress`
   * (`0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`); sentinels such as
   * `zeroAddress` are read as ERC-20 tokens.
   * Typed-input limits require the canonical subject token, or this native
   * alias when the subject token is the chain's registered wNative. Native
   * input measurements include ETH plus net wNative wallet changes.
   * Typed sender-side wNative measurements also include native value sent by
   * the request without an explicit alias.
   * For a first `midnightSupplyCollateral` or
   * `midnightSupplyCollateralMakeBorrow` into a market not yet created at the
   * state block, pass its market struct via `market` on the operation limit,
   * or set this to `collateralParams[collateralIndex].token`.
   * `midnightTakeLend`, `midnightRepayWithdrawCollateral`,
   * `midnightTakeRepayWithdrawCollateral`, and `midnightSupplyBlueMakeLend`
   * reject `assetPaid` because they measure the market's loan token; on
   * wNative loan markets, payment counts ETH sent plus the net wNative change.
   * Native-sentinel Blue collateral quotes add only the sender's net wNative
   * debit when collateral is the chain's registered wNative. Wrapped credits
   * never reduce the ETH payment.
   * When another operation already checks that wallet balance, its funding
   * bound applies instead; existing native wallet overlap restrictions remain.
   * If any operation's proceeds measure that wNative balance, payment stays
   * ETH-only and the proceeds minimum catches extra wNative debits. Native
   * quotes' combined payment reads do not cover one another. Typed same-token
   * net measurements are unchanged.
   */
  readonly assetPaid?: Address;
  /**
   * Explicit asset received; defaults to the action underlying. The override
   * is trusted in quote-only limits and never checked against the subject's token: a
   * token the bundle does not move fails the required minimums, but a token
   * the account also receives from another call in the bundle can satisfy
   * them without the operation paying out. Omit it unless native ETH is
   * received, in which case use viem's `ethAddress`
   * (`0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`); sentinels such as
   * `zeroAddress` are read as ERC-20 tokens. Typed-input limits require the
   * canonical subject token, or its registered native alias, measured as ETH
   * plus net wNative wallet changes.
   * For typed sender-side wNative measurements, native value sent by the
   * request is included even without an alias.
   */
  readonly assetReceived?: Address;
  /** Asset receiver; defaults to the transaction sender. */
  readonly receiver?: Address;
} & (
    | {
        readonly type: BlueMarketOperationType;
        readonly marketId: MarketId;
      }
    | {
        readonly type: 'blueRefinance';
        readonly sourceMarketId: MarketId;
        readonly targetMarketId: MarketId;
      }
    | {
        readonly type: VaultOperationType;
        readonly vault: Address;
      }
    | {
        readonly type: 'vaultV1MigrateToV2';
        readonly sourceVault: Address;
        readonly targetVault: Address;
      }
    | (MidnightCollateralLimitFields & {
        /** Direct Midnight collateral supply limit. */
        readonly type: 'midnightSupplyCollateral';
      })
    | (MidnightCollateralLimitFields & {
        /** Per-index maker collateral-supply limit that publishes a borrow offer root through a ratifier. */
        readonly type: 'midnightSupplyCollateralMakeBorrow';
      })
    | {
        /**
         * Limit for Midnight `supplyBlueMakeLend`: checks both the sender's
         * exact debit of the parked amount and the BlueBuyCallback's supply
         * shares over the whole bundle. For wNative loan tokens, the debit
         * measurement adds ETH sent to the net wNative balance change, so the
         * quote remains the full parked amount. `slippageTolerance` does not
         * widen the `assetsPaid` equality; it applies to `sharesMinted`.
         * Blue parking combined with collateral supplies is unsupported.
         */
        readonly type: 'midnightSupplyBlueMakeLend';
        /** Loan token used to measure the wallet debit. */
        readonly loanToken: Address;
        /** Blue market whose callback supply shares are measured. */
        readonly marketId: MarketId;
        /** Salt used to derive the BlueBuyCallback address. */
        readonly callbackSalt: Hex;
        /** The loan token is measured; `assetPaid` is rejected. */
        readonly assetPaid?: never;
        /** The loan token is measured; `assetReceived` is rejected. */
        readonly assetReceived?: never;
      }
    | {
        readonly type: 'midnightRedeem';
        /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`). */
        readonly marketId: Hex;
        /** Bound on the credit left after the bundle; Blue bound fields are rejected. */
        readonly position?: MidnightPositionBounds;
      }
    | {
        readonly type: 'midnightTakeBorrow';
        /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`). */
        readonly marketId: Hex;
        /**
         * `Midnight.toMarket` struct for a market this bundle creates on first
         * use. Its id must equal `marketId`.
         */
        readonly market?: MidnightMarketStruct;
        /** Sells always measure the sender; an `account` key is rejected, even when `undefined`. */
        readonly account?: never;
        /** Position bounds are unsupported on sells. */
        readonly position?: never;
      }
    | {
        readonly type: 'midnightTakeWithdraw';
        /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`). */
        readonly marketId: Hex;
        /** Sells always measure the sender; an `account` key is rejected, even when `undefined`. */
        readonly account?: never;
        /** Position bounds are unsupported on sells. */
        readonly position?: never;
      }
    | {
        /**
         * Quote only `creditRedeemed` (maximum adapter credit removed) and
         * `assetsReceived` (minimum loan tokens paid to its parent vault).
         * The underlying MidnightAdapterBundlesV1 contract is not audited.
         */
        readonly type: 'midnightAdapterSell';
        readonly adapter: Address;
        /**
         * Vault V2 the order sells for. `simulate` reads the adapter's `parentVault()` at the pinned block and
         * fails with `AdapterVaultMismatchError` before any measurement when it differs.
         */
        readonly vault: Address;
        readonly marketId: Hex;
        readonly account?: never;
        readonly receiver?: never;
        readonly assetPaid?: never;
        readonly assetReceived?: never;
        readonly sharePrice?: never;
        readonly position?: never;
      }
    | {
        /**
         * Quote only `assetsPaid` (maximum `buyerAssets` the adapter's Midnight
         * takes pay) and `unitsBought` (minimum increase in the adapter's net
         * position). The underlying MidnightAdapterBundlesV1 contract is not audited.
         */
        readonly type: 'midnightAdapterBuy';
        readonly adapter: Address;
        /**
         * Vault V2 the order buys for. `simulate` reads the adapter's `parentVault()` at the pinned block and
         * fails with `AdapterVaultMismatchError` before any measurement when it differs.
         */
        readonly vault: Address;
        readonly marketId: Hex;
        /**
         * Adapter and Midnight market of `midnightMarket` or `midnightAdapter`
         * funding: that adapter's `Withdraw` of repaid credit on that market is
         * expected. Omit for other funding.
         */
        readonly fundingWithdrawal?: MidnightAdapterBuyFundingWithdrawal;
        readonly account?: never;
        readonly receiver?: never;
        readonly assetPaid?: never;
        readonly assetReceived?: never;
        readonly sharePrice?: never;
        readonly position?: never;
      }
    | {
        readonly type: 'midnightSupplyCollateralTakeBorrow';
        /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`), not a Blue market id. */
        readonly marketId: Hex;
        /**
         * `Midnight.toMarket` struct for a market this bundle creates on first
         * use. Its id must equal `marketId`.
         */
        readonly market?: MidnightMarketStruct;
        /** Sells always measure the sender; an `account` key is rejected, even when `undefined`. */
        readonly account?: never;
        /** Position bounds are unsupported on sells. */
        readonly position?: never;
        /** Pulls are derived from `collateralSupplies`; `assetPaid` is rejected. */
        readonly assetPaid?: never;
        /** Proceeds use the market's loan token; `assetReceived` is rejected. */
        readonly assetReceived?: never;
      }
    | {
        readonly type: 'midnightRepayWithdrawCollateral';
        /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`). */
        readonly marketId: Hex;
        /** Repay-withdraw always measures the sender and rejects any explicit `account`. */
        readonly account?: never;
        /** Repayment uses the loan token; `assetPaid` is rejected. */
        readonly assetPaid?: never;
        /** Collateral is measured per index; `assetReceived` is rejected. */
        readonly assetReceived?: never;
        /** Bounds on the debt and collateral left after the bundle; Blue bound fields are rejected. */
        readonly position?: MidnightDebtPositionBounds;
      }
    | {
        readonly type: 'midnightTakeRepayWithdrawCollateral';
        /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`). */
        readonly marketId: Hex;
        /** Take repay-withdraw always measures the sender and rejects any explicit `account`. */
        readonly account?: never;
        /** Repayment uses the loan token; `assetPaid` is rejected. */
        readonly assetPaid?: never;
        /** Collateral is measured per index; `assetReceived` is rejected. */
        readonly assetReceived?: never;
        /** Bounds on the debt and collateral left after the bundle; Blue bound fields are rejected. */
        readonly position?: MidnightDebtPositionBounds;
      }
    | {
        /** Direct collateral supply batch, measured per index and per token. */
        readonly type: 'midnightSupplyCollateralBatch';
        /** Midnight market id. */
        readonly marketId: Hex;
        /** Market struct when the simulation creates the market. */
        readonly market?: MidnightMarketStruct;
        /** Direct batches measure the simulation owner. */
        readonly account?: never;
        /** Wallet debits are resolved from the listed collateral indices. */
        readonly assetPaid?: never;
        /** Supply batches have no payout. */
        readonly assetReceived?: never;
        /** Supply batches have no payout. */
        readonly receiver?: never;
        /** Supply batches quote per-index changes. */
        readonly position?: never;
      }
    | {
        /** Direct collateral withdrawal batch, measured on the owner and receiver. */
        readonly type: 'midnightWithdrawCollateralBatch';
        /** Midnight market id. */
        readonly marketId: Hex;
        /** Direct batches measure the simulation owner. */
        readonly account?: never;
        /** Withdraw batches have no payment. */
        readonly assetPaid?: never;
        /** Wallet credits are resolved from the listed collateral indices. */
        readonly assetReceived?: never;
        /** Withdraw batches quote per-index changes. */
        readonly position?: never;
      }
    | {
        readonly type: 'midnightTakeLend';
        /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`). */
        readonly marketId: Hex;
        /**
         * `Midnight.toMarket` struct for a market this bundle creates on first
         * use. Its id must equal `marketId`.
         */
        readonly market?: MidnightMarketStruct;
        /** takeLend always measures the sender; `account` is rejected. */
        readonly account?: never;
        /** takeLend pays no external receiver; `receiver` is rejected. */
        readonly receiver?: never;
        /** Payment uses the market's loan token; `assetPaid` is rejected. */
        readonly assetPaid?: never;
        /** `assetReceived` is rejected. */
        readonly assetReceived?: never;
        /** Position bounds are not supported; `position` is rejected. */
        readonly position?: never;
      }
  );

/** User-selected assets or shares, mutually exclusive. */
export type AssetsOrShares =
  | { readonly assets: bigint; readonly shares?: never }
  | { readonly shares: bigint; readonly assets?: never };

/** Repayment by an exact amount, or the owner's entire before-state debt. */
export type RepayInputs = AssetsOrShares | 'full';

/** Typed user amounts for operations with pinned-block derivations. */
export interface OperationInputs {
  readonly vaultV1MigrateToV2: AssetsOrShares;
  readonly vaultV1Deposit: { readonly assets: bigint };
  readonly vaultV2Deposit: { readonly assets: bigint };
  readonly vaultV1Withdraw: { readonly assets: bigint };
  readonly vaultV2Withdraw: { readonly assets: bigint };
  readonly vaultV1Redeem: { readonly shares: bigint };
  readonly vaultV2Redeem: { readonly shares: bigint };
  readonly blueSupply: { readonly assets: bigint };
  readonly blueWithdraw: AssetsOrShares;
  readonly blueSupplyCollateral: { readonly assets: bigint };
  readonly blueWithdrawCollateral: { readonly assets: bigint };
  readonly blueBorrow: { readonly assets: bigint };
  readonly blueRepay: RepayInputs;
  readonly blueSupplyCollateralBorrow:
    | { readonly collateralAssets: bigint; readonly borrowAssets?: bigint }
    | { readonly collateralAssets?: bigint; readonly borrowAssets: bigint };
  readonly blueRepayWithdrawCollateral:
    | { readonly repay: RepayInputs; readonly collateralAssets?: bigint }
    | { readonly repay?: RepayInputs; readonly collateralAssets: bigint };
}

/** ZeroExLeverageBundlesV1 operation types, checked against their typed inputs and 0x quote. */
export const LEVERAGE_OPERATION_TYPES = ['blueLever', 'blueDelever', 'blueLeverageClose'] as const;

/** A ZeroExLeverageBundlesV1 operation type. */
export type LeverageOperationType = (typeof LEVERAGE_OPERATION_TYPES)[number];

/**
 * The 0x quote a leverage operation was built from: its Settler, its tokens and its signed amounts. An exact-output
 * quote (Lever, Close, and a Delever sized by its repay) gives the amount bought and the cap on the amount sold; an
 * exact-input quote (a Delever sized by its sale) gives the amount sold and the floor on the amount bought.
 */
export type ZeroExLeverageQuote = {
  /** 0x Settler the quote's AllowanceHolder `exec` call approves and calls. */
  readonly settler: Address;
  /** Token the swap sells. */
  readonly sellToken: Address;
  /** Token the swap buys. */
  readonly buyToken: Address;
  /**
   * Integrator fee the quote was requested with, when it has one: the Settler pays `assets` of `sellToken` to
   * `recipient` out of the swap input, so it sits inside the signed input and the position bounds, never on top.
   * The SDK reports it as the action's `args.swapFee`. Declared, the Settler must transfer `assets` of `sellToken`
   * to `recipient` in the call, or one unit less, which it may pay when it held none of the token before
   * (`reason: "swapFee"` otherwise). Omit it for a quote without a fee.
   */
  readonly swapFee?: {
    /**
     * Address the fee is paid to. Never the zero address or the quote's `settler` (`SimulationValidationError`), nor
     * the leverage bundle (`reason: "swapFee"`), whose refunds from the Settler could not be told from a fee.
     */
    readonly recipient: Address;
    /** Fee in `sellToken` base units, below the quote's input; zero when the rate rounds down to nothing. */
    readonly assets: bigint;
    /** Token the fee is paid in, as the SDK action reports it; when given it must be `sellToken`. */
    readonly token?: Address;
    /** Fee rate as the SDK action reports it, WAD-scaled. Accepted and not checked: `assets` is what is verified. */
    readonly pct?: bigint;
  };
} & (
  | {
      readonly mode: 'exactOutput';
      /** Amount bought: the Lever's `minCollateralToBuy`, the Close's `minLoanOut` or the Delever's `minRepayAssets`. */
      readonly buyAmount: bigint;
      /**
       * Cap on the amount sold: the Lever's swap input cap, the Close's `maxCollateralIn` or the Delever's
       * `maxCollateralToSell`.
       */
      readonly maxSellAmount: bigint;
    }
  | {
      readonly mode: 'exactInput';
      /** Amount sold: the Delever's `maxCollateralToSell`. */
      readonly sellAmount: bigint;
      /** Floor on the amount bought: the Delever's `minRepayAssets`. */
      readonly minBuyAmount: bigint;
    }
);

/**
 * A ZeroExLeverageBundlesV1 Lever, Delever or Close on a Blue market, for the transaction sender, whose position
 * and wallet changes `simulate()` derives from the typed inputs, the 0x quote and the position at the pinned block,
 * never from the calldata. The required `account` binds those bounds to the simulated bundle caller.
 */
export type LeverageOperationLimit = {
  /** Blue market whose position is levered, delevered or closed. */
  readonly marketId: MarketId;
  /**
   * The builder's `userAddress`, which must match the bundle's immediate caller in the simulation.
   * A different address fails with `LeverageOperationMismatchError` (`reason: "account"`).
   * This check does not authenticate the signer or compare against `tx.origin`.
   */
  readonly account: Address;
  /** Leverage operations pay the transaction sender; `receiver` is rejected. */
  readonly receiver?: never;
} & (
  | {
      readonly type: 'blueLever';
      /** Deposits the bundle pulls from the sender, and the native value it wraps for the sender, in base units. */
      readonly inputs: {
        /** Collateral deposited; may be zero. */
        readonly collateralAssets: bigint;
        /** Loan token deposited; may be zero. */
        readonly loanAssets: bigint;
        /** Native value sent and wrapped into the sender's wNative before the pulls; zero when omitted. */
        readonly nativeAssets?: bigint;
      };
      /** Exact-output quote buying the collateral with the loan token. */
      readonly zeroExQuote: Extract<ZeroExLeverageQuote, { mode: 'exactOutput' }>;
      /** Aggregate public-allocator penalty the Lever pays, in loan-token base units; zero when omitted. */
      readonly reallocationPenalty?: bigint;
    }
  | {
      readonly type: 'blueDelever';
      readonly inputs?: never;
      /**
       * Quote selling the collateral for the loan token: exact input selling `sellAmount`, or exact output buying
       * exactly `buyAmount` of the debt for at most `maxSellAmount`.
       */
      readonly zeroExQuote: ZeroExLeverageQuote;
    }
  | {
      readonly type: 'blueLeverageClose';
      readonly inputs?: never;
      /** Exact-output quote selling the collateral for the loan token; a Close requires debt at the pinned block. */
      readonly zeroExQuote: Extract<ZeroExLeverageQuote, { mode: 'exactOutput' }>;
    }
);

/**
 * Window, caller incentive and minimum roll size of one BlueFallbackRolling configuration, all uint256. The contract
 * keys a configuration by `keccak256(abi.encode(midnightId, blueId, start, end, incentiveAtStart, incentiveAtEnd,
 * minRollableAssets))`.
 */
export interface MidnightRollConfig {
  /** First Unix timestamp, in seconds, at which `roll` is accepted. */
  readonly start: bigint;
  /** Last Unix timestamp, in seconds, at which `roll` is accepted. */
  readonly end: bigint;
  /** WAD-scaled share of the rolled debt paid to the roll caller at `start`. */
  readonly incentiveAtStart: bigint;
  /** WAD-scaled share of the rolled debt paid to the roll caller at `end`. */
  readonly incentiveAtEnd: bigint;
  /** Smallest debt one roll may move, unless it moves the whole debt. */
  readonly minRollableAssets: bigint;
}

/**
 * A BlueFallbackRolling `roll` of the sender's own Midnight position into Morpho Blue, checked from its typed inputs
 * and the positions at the pinned block, never from the calldata. It must be the request's only operation.
 *
 * Before execution, exactly one sender call to the chain's registered BlueFallbackRolling must run `roll` with these
 * values, for `account`, with no native value, into the Blue market `blueMarketId`, which must lend the Midnight
 * loan token against the rolled collateral's token, oracle and LLTV (any IRM). After execution, the account's
 * Midnight debt must fall by exactly `assets`, its Midnight collateral at `collateralIndex` by exactly the
 * contract's pro-rata amount (`collateral * assets / debt`, rounded down, at the pinned block), its Blue collateral
 * must rise by that amount, its Blue borrow (from `Borrow` logs that account for its borrow-share change) by at
 * least `assets` and at most `assets` plus the configuration's largest incentive, and its Blue supply shares must
 * not fall. The roll pulls no token from the sender, so any sender outflow is reported as a sender-outflow warning.
 */
export interface MidnightRollOperationLimit {
  readonly type: 'midnightBlueFallbackRollingRoll';
  /**
   * Borrower whose position is rolled. It must be the simulated sender (`MidnightRollMismatchError` with
   * `reason: "account"` otherwise).
   */
  readonly account: Address;
  /** Midnight market id (`MidnightMarketUtils.toId(marketParams)`) the debt is rolled from. */
  readonly marketId: Hex;
  /** Blue market id the debt is rolled into. */
  readonly blueMarketId: MarketId;
  /** Index of the borrower's single activated Midnight collateral. */
  readonly collateralIndex: bigint;
  /** Midnight debt to roll, in loan-token base units; positive. */
  readonly assets: bigint;
  /** Configuration the borrower registered with `setConfig`, repeated exactly. */
  readonly config: MidnightRollConfig;
}

/** Input operation types that may declare a reallocation penalty. */
export type ReallocationPenaltyInputType =
  | 'blueBorrow'
  | 'blueWithdraw'
  | 'blueSupplyCollateralBorrow';

type ReallocationRateOperation = ReallocationPenaltyInputType | 'blueRefinance';

type ReallocationRateLimit =
  | ({
      readonly type: ReallocationRateOperation;
    } & ReallocationRateCap)
  | {
      readonly type: OperationType;
      readonly maxReallocationPenaltyBps?: never;
    };

type ReallocationRateCap<T extends OperationType = ReallocationRateOperation> = {
  /**
   * Optional integer cap (0–200 bps) on each Public Allocator leg in matching
   * direct Blue bundle calls. Pass the original intent's cap (or 0 if omitted).
   */
  readonly maxReallocationPenaltyBps?: T extends ReallocationRateOperation ? number : never;
};

/** Input operation types without an integrator-fee-bearing leg. */
export type FeelessInputType = 'blueSupplyCollateral' | 'blueWithdrawCollateral';

/** Operations whose payout may pay an allocator charge. @internal */
export const REALLOCATION_PENALTY_TYPES = [
  'blueBorrow',
  'blueWithdraw',
  'blueSupplyCollateralBorrow',
] as const satisfies readonly ReallocationPenaltyInputType[];

/** Operations without an integrator-fee-bearing leg. @internal */
export const FEELESS_INPUT_TYPES = [
  'blueSupplyCollateral',
  'blueWithdrawCollateral',
] as const satisfies readonly FeelessInputType[];

/** Input-based limits; quote sides override derivations and alone use tolerance. */
export type InputOperationLimit = {
  [T in keyof OperationInputs]: Omit<SlippageLimits, 'quote'> &
    ReallocationRateCap<T> &
    Pick<OperationLimit, 'account' | 'receiver' | 'assetPaid' | 'assetReceived'> & {
      /** Operation to derive independently from typed amounts and pinned-block state. */
      readonly type: T;
      /** User-selected amounts, independent of the builder and calldata. */
      readonly inputs: OperationInputs[T];
      /** Explicit sides override derivations; only these sides use `slippageTolerance`. */
      readonly quote?: SlippageQuote;
      /** WAD-scaled integrator fee, default zero. Not a user-selected amount. */
      readonly referralFee?: T extends FeelessInputType ? never : bigint;
      /** Declared aggregate allocator charge in loan-token base units, default zero. */
      readonly reallocationPenalty?: T extends ReallocationPenaltyInputType ? bigint : never;
    } & (T extends 'vaultV1MigrateToV2'
      ? {
          /** Vault whose shares are burned. */
          readonly sourceVault: Address;
          /** Vault whose shares are minted. */
          readonly targetVault: Address;
        }
      : T extends BlueMarketOperationType
        ? {
            /** Blue market whose position is checked. */
            readonly marketId: MarketId;
          }
        : {
            /** Vault whose shares are checked. */
            readonly vault: Address;
          });
}[keyof OperationInputs];

/**
 * Caller-selected quote-only checks; use {@link SimulationInputLimits} for
 * typed-input or mixed operations.
 * `operations` must be non-empty unless `effects` is non-empty and validated.
 * Each operation requires its applicable position and quote sides. `midnightSupplyBlueMakeLend` requires callback-
 * position `sharesMinted` and exact `assetsPaid`; payout operations require
 * `assetsReceived`, pay-in operations require `assetsPaid`, and combined
 * collateral operations require their active-leg sides. The package README's
 * `Limits` section lists the required minimums and caps, and the per-operation
 * table is in `docs/migrations/evm-simulation-v7-to-v8.md`. An omitted
 * `slippageTolerance` defaults to `DEFAULT_SLIPPAGE_TOLERANCE` on explicitly
 * quoted sides only.
 */
export interface SimulationLimits {
  readonly operations: readonly OperationLimit[];
  /** Exact transaction effects. Empty operations require at least one validated effect. */
  readonly effects?: readonly SimulationEffect[];
  /**
   * Additional sender approvals, Morpho authorizations and Midnight authorizations allowed by the
   * simulation. These are unioned with the entries derived from `operations`.
   */
  readonly approvals?: readonly ApprovalLimit[];
}

/** Caller-selected quoted or input-based operations; input sides derive at the pinned block. */
export interface SimulationInputLimits {
  readonly operations: readonly (
    | OperationLimit
    | InputOperationLimit
    | LeverageOperationLimit
    | MidnightRollOperationLimit
  )[];
  /** Exact transaction effects. Empty operations require at least one validated effect. */
  readonly effects?: readonly SimulationEffect[];
  /**
   * Additional sender approvals, Morpho authorizations and Midnight authorizations allowed by the
   * simulation. These are unioned with the entries derived from `operations`.
   */
  readonly approvals?: readonly ApprovalLimit[];
}

/** Exact control-call evidence and no positive sender outflow. Without operation limits, every caller transaction (not preparations) requires an effect and its calldata is restricted to the declared control calls. */
export type SimulationEffect = {
  /** Caller transaction index; omitted binds to the last caller transaction, excluding preparations. */
  readonly txIdx?: number;
} & (
  | {
      readonly type: 'erc20Approval';
      readonly token: Address;
      readonly owner: Address;
      readonly spender: Address;
      readonly amount: bigint;
    }
  | {
      readonly type: 'blueAuthorization';
      readonly authorizer: Address;
      readonly authorized: Address;
      readonly isAuthorized: boolean;
    }
  | {
      readonly type: 'midnightAuthorization';
      readonly onBehalf: Address;
      readonly authorized: Address;
      readonly isAuthorized: boolean;
    }
  | {
      readonly type: 'midnightCancelOffers';
      readonly onBehalf: Address;
      readonly groups: readonly Hex[];
    }
  | {
      /**
       * A MidnightBundlesV2 maker publication with no funding: `ratifier` (the chain's
       * PriceRatifierV1 or RateRatifierV1) ratifies `root` for `onBehalf`, which the bundle
       * authorizes the ratifier for, and every `cancelledGroups` entry is consumed to `maxUint128`.
       * The offer payload is calldata only, so it is not checked here.
       */
      readonly type: 'midnightPublication';
      readonly onBehalf: Address;
      readonly ratifier: Address;
      readonly root: Hex;
      readonly cancelledGroups: readonly Hex[];
    }
  | {
      /**
       * `BlueFallbackRolling.setConfig` on the chain's registered contract: the transaction's last `SetConfig`
       * event for this user, market pair and configuration must carry `enabled` and name the transaction sender as
       * caller, so `isConfig(user, configId)` equals `enabled` after it.
       */
      readonly type: 'midnightBlueFallbackRollingSetConfig';
      /** Borrower whose configuration changes. */
      readonly user: Address;
      /** Midnight market id the configuration rolls from. */
      readonly midnightMarket: Hex;
      /** Blue market id the configuration rolls into. */
      readonly blueMarket: Hex;
      readonly config: MidnightRollConfig;
      /** `true` registers the configuration, `false` removes it. */
      readonly enabled: boolean;
    }
);
