import type { InputMarketParams } from '@morpho-org/blue-sdk';
import type {
  CollateralTransfer as MidnightCollateralTransfer,
  GroupCancellation as MidnightGroupCancellation,
} from '@morpho-org/midnight-sdk';
import type { Address, Hex, TypedDataDefinition, WalletClient } from 'viem';

import type { LeverageActionOracleDeviation } from '../helpers/leverage/limits.js';
import type { Deallocation } from './deallocation.js';
import type { MidnightAdapterBuyAction, MidnightAdapterSellAction } from './midnightAdapter.js';
import type { LeverageActionSwapFee, ZeroExQuoteMode } from './zeroEx.js';

import {
  AmbiguousRequirementSignaturesError,
  UnexpectedRequirementSignatureError,
  UnsupportedRequirementSignatureError,
} from './error.js';

export type {
  CollateralTransfer as MidnightCollateralTransfer,
  GroupCancellation as MidnightGroupCancellation,
} from '@morpho-org/midnight-sdk';

/**
 * Direct repayment for `repayWithdrawCollateral`: `assets` repays exactly that many loan assets
 * (`0n` only withdraws); `full` repays the whole debt at execution: it pulls the finite
 * `maxBuyerAssets` upfront and refunds the rest, so the sender must hold the full cap. A `full`
 * repay reverts onchain with `Panic(0x11)` when the debt at execution exceeds `maxBuyerAssets`.
 */
export type MidnightRepay =
  | { readonly type: 'assets'; readonly assets: bigint }
  | { readonly type: 'full'; readonly maxBuyerAssets: bigint };

/**
 * Amount target of a `MidnightBundlesV2` buy (lend or repay): an exact amount of loan assets paid
 * with a minimum of units bought, or an exact amount of units bought with a maximum of loan assets paid.
 */
export type MidnightBuyTarget =
  | {
      readonly type: 'assets';
      /** Loan assets paid, referral fee included. */
      readonly assets: bigint;
      readonly minUnits: bigint;
    }
  | {
      readonly type: 'units';
      readonly units: bigint;
      /** Loan assets pulled from the sender, referral fee included; the unused remainder is returned. */
      readonly maxBuyerAssets: bigint;
    };

/**
 * Amount target of a `MidnightBundlesV2` sell (borrow or withdraw): an exact amount of loan assets
 * received with a maximum of units sold, or an exact amount of units sold with a minimum of loan assets received.
 */
export type MidnightSellTarget =
  | {
      readonly type: 'assets';
      /** Exact loan assets paid to `receiver`; any referral fee is sold on top of this amount. */
      readonly assets: bigint;
      readonly maxUnits: bigint;
    }
  | {
      readonly type: 'units';
      readonly units: bigint;
      readonly minSellerAssets: bigint;
    };

/**
 * Serves as the common discriminated action-metadata base shared by both
 * {@link TransactionAction} (actions that carry encoded calldata) and
 * {@link SignatureRequirementAction} (signature requirements whose metadata is
 * exposed before any calldata exists). Each concrete action narrows
 * {@link BaseAction} on its literal `type` tag and carries an
 * operation-specific `args` record surfaced for tracing.
 *
 * @typeParam TType - Literal discriminator identifying the action.
 * @typeParam TArgs - The action's argument record.
 */
export interface BaseAction<
  TType extends string = string,
  TArgs extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly type: TType;
  readonly args: TArgs;
}

/** Trusted Vault V2 deployment and sender. Check parentVault, vault membership and allocator permissions at the same block as the input state. */
export type VaultV2MidnightContext = {
  readonly chainId: number;
  readonly vault: Address;
  readonly adapter: Address;
  readonly account: Address;
};

type PublicationArgs = VaultV2MidnightContext & { readonly group: Hex; readonly root: Hex };
/** Metadata for direct allocator transactions. */
export type VaultV2MidnightAction =
  | BaseAction<
      'vaultV2MidnightRedeem',
      VaultV2MidnightContext & { readonly marketId: Hex; readonly units: bigint }
    >
  | BaseAction<'vaultV2MidnightCancel', VaultV2MidnightContext & { readonly group: Hex }>
  | BaseAction<'vaultV2MidnightEnable', PublicationArgs>
  | BaseAction<'vaultV2MidnightApprove', PublicationArgs>
  | BaseAction<'vaultV2MidnightPost', PublicationArgs>;

/** Metadata for an ERC-20 `approve` call granting `spender` an `amount` allowance. */
export interface ERC20ApprovalAction extends BaseAction<
  'erc20Approval',
  { spender: Address; amount: bigint }
> {}

/** Metadata for an ERC-2612 permit signature requirement, exposing only the `sign` callback. */
export interface ERC20PermitAction {
  sign: (client: WalletClient, userAddress: Address) => Promise<Hex>;
}

/** Metadata for a direct Vault V2 deposit through VaultBundlesV1. */
export interface VaultV2DepositAction extends BaseAction<
  'vaultV2Deposit',
  {
    /** Destination vault receiving net assets; shares are minted to the transaction sender. */
    readonly vault: Address;
    /** Gross funding in asset base units, for either ERC-20 or native funding, before fees. */
    readonly amount: bigint;
    /** Maximum asset/share ratio scaled by 1e27, computed from net assets through the deadline. */
    readonly maxSharePrice: bigint;
    /** Native funding marker: equals `amount` and transaction `value` on native deposits; otherwise undefined. */
    readonly nativeAmount?: bigint;
    /** Referral fee fraction scaled by WAD (1e18); zero disables the fee. */
    readonly referralFeePct: bigint;
    /** Recipient of the referral fee; zero address when the fee is disabled by default. */
    readonly referralFeeRecipient: Address;
    /** Fee in asset base units: floor(amount * referralFeePct / WAD). */
    readonly referralFeeAssets: bigint;
    /** Assets deposited into the vault: amount minus referralFeeAssets. */
    readonly netAssets: bigint;
    /** Execution and token-permit expiration as a Unix timestamp in seconds. */
    readonly deadline: bigint;
  }
> {}

/** Metadata for an exact-assets Vault V2 withdrawal through VaultBundlesV1. */
export interface VaultV2WithdrawAction extends BaseAction<
  'vaultV2Withdraw',
  {
    /** Source vault whose shares are burned from the transaction sender. */
    readonly vault: Address;
    /** Gross withdrawal in asset base units, before the referral fee is deducted. */
    readonly amount: bigint;
    /** Referral fee fraction scaled by WAD (1e18); zero disables the fee. */
    readonly referralFeePct: bigint;
    /** Recipient of the referral fee; zero address when the fee is disabled by default. */
    readonly referralFeeRecipient: Address;
    /** Fee in asset base units: floor(amount * referralFeePct / WAD). */
    readonly referralFeeAssets: bigint;
    /** Assets received by the transaction sender: amount minus referralFeeAssets. */
    readonly netAssets: bigint;
    /** Execution and share-permit expiration as a Unix timestamp in seconds. */
    readonly deadline: bigint;
  }
> {}

/** Metadata for an exact-shares Vault V2 redemption through VaultBundlesV1. */
export interface VaultV2RedeemAction extends BaseAction<
  'vaultV2Redeem',
  {
    /** Source vault whose shares are burned from the transaction sender. */
    readonly vault: Address;
    /** Exact shares to burn, in vault-share base units. */
    readonly shares: bigint;
    /** Referral fee fraction scaled by WAD (1e18), deducted from redeemed assets; zero disables it. */
    readonly referralFeePct: bigint;
    /** Recipient of the referral fee; zero address when the fee is disabled by default. */
    readonly referralFeeRecipient: Address;
    /** Execution and share-permit expiration as a Unix timestamp in seconds. */
    readonly deadline: bigint;
  }
> {}

/** Metadata for a Vault V2 in-kind redemption into Morpho Blue supply positions. */
export interface VaultV2InKindRedeemAction extends BaseAction<
  'vaultV2InKindRedeem',
  {
    readonly vault: Address;
    readonly adapter: Address;
    readonly amount: bigint;
    readonly marketParamsList: readonly InputMarketParams[];
    readonly onBehalf: Address;
    readonly deadline: bigint;
  }
> {}

/**
 * Metadata for a Vault V2 force withdrawal through VaultExitBundlesV1.
 *
 * `exitAssets` is penalty-inclusive: the assets actually delivered are
 * `assetsToWithdraw + floor((exitAssets - assetsToWithdraw) * WAD / (WAD + penalty))`, minus the
 * referral fee.
 */
export interface VaultV2ForceWithdrawAction extends BaseAction<
  'vaultV2ForceWithdraw',
  {
    readonly vault: Address;
    readonly adapter: Address;
    readonly exitAssets: bigint;
    readonly minSharePriceE27: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
    readonly onBehalf: Address;
    readonly deadline: bigint;
  }
> {}

/** Metadata for a Vault V2 force redeem executed through the vault's native multicall. */
export interface VaultV2ForceRedeemAction extends BaseAction<
  'vaultV2ForceRedeem',
  {
    vault: Address;
    deallocations: readonly Deallocation[];
    redeem: { shares: bigint; recipient: Address };
    onBehalf: Address;
  }
> {}

/** Metadata for a direct Vault V1 deposit through VaultBundlesV1. */
export interface VaultV1DepositAction extends BaseAction<
  'vaultV1Deposit',
  {
    /** Destination vault receiving net assets; shares are minted to the transaction sender. */
    readonly vault: Address;
    /** Gross funding in asset base units, for either ERC-20 or native funding, before fees. */
    readonly amount: bigint;
    /** Maximum asset/share ratio scaled by 1e27, computed from net assets through the deadline. */
    readonly maxSharePrice: bigint;
    /** Native funding marker: equals `amount` and transaction `value` on native deposits; otherwise undefined. */
    readonly nativeAmount?: bigint;
    /** Referral fee fraction scaled by WAD (1e18); zero disables the fee. */
    readonly referralFeePct: bigint;
    /** Recipient of the referral fee; zero address when the fee is disabled by default. */
    readonly referralFeeRecipient: Address;
    /** Fee in asset base units: floor(amount * referralFeePct / WAD). */
    readonly referralFeeAssets: bigint;
    /** Assets deposited into the vault: amount minus referralFeeAssets. */
    readonly netAssets: bigint;
    /** Execution and token-permit expiration as a Unix timestamp in seconds. */
    readonly deadline: bigint;
  }
> {}

/** Metadata for an exact-assets Vault V1 withdrawal through VaultBundlesV1. */
export interface VaultV1WithdrawAction extends BaseAction<
  'vaultV1Withdraw',
  {
    /** Source vault whose shares are burned from the transaction sender. */
    readonly vault: Address;
    /** Gross withdrawal in asset base units, before the referral fee is deducted. */
    readonly amount: bigint;
    /** Referral fee fraction scaled by WAD (1e18); zero disables the fee. */
    readonly referralFeePct: bigint;
    /** Recipient of the referral fee; zero address when the fee is disabled by default. */
    readonly referralFeeRecipient: Address;
    /** Fee in asset base units: floor(amount * referralFeePct / WAD). */
    readonly referralFeeAssets: bigint;
    /** Assets received by the transaction sender: amount minus referralFeeAssets. */
    readonly netAssets: bigint;
    /** Execution and share-permit expiration as a Unix timestamp in seconds. */
    readonly deadline: bigint;
  }
> {}

/** Metadata for an exact-shares Vault V1 redemption through VaultBundlesV1. */
export interface VaultV1RedeemAction extends BaseAction<
  'vaultV1Redeem',
  {
    /** Source vault whose shares are burned from the transaction sender. */
    readonly vault: Address;
    /** Exact shares to burn, in vault-share base units. */
    readonly shares: bigint;
    /** Referral fee fraction scaled by WAD (1e18), deducted from redeemed assets; zero disables it. */
    readonly referralFeePct: bigint;
    /** Recipient of the referral fee; zero address when the fee is disabled by default. */
    readonly referralFeeRecipient: Address;
    /** Execution and share-permit expiration as a Unix timestamp in seconds. */
    readonly deadline: bigint;
  }
> {}

/** Metadata for a Vault V1 in-kind redemption into Morpho Blue supply positions. */
export interface VaultV1InKindRedeemAction extends BaseAction<
  'vaultV1InKindRedeem',
  {
    readonly vault: Address;
    readonly amount: bigint;
    readonly marketParamsList: readonly InputMarketParams[];
    readonly onBehalf: Address;
    readonly deadline: bigint;
  }
> {}

/** Metadata for an assets-or-shares Vault V1 to Vault V2 migration through VaultBundlesV1. */
export interface VaultV1MigrateToV2Action extends BaseAction<
  'vaultV1MigrateToV2',
  {
    /** Source Vault V1 whose shares are burned from the transaction sender. */
    readonly sourceVault: Address;
    /** Destination Vault V2 receiving net assets; shares are minted to the transaction sender. */
    readonly targetVault: Address;
    /** Gross assets to withdraw in asset base units; zero in exact-shares mode. */
    readonly assets: bigint;
    /** Source shares to burn in vault-share base units; zero in exact-assets mode. */
    readonly shares: bigint;
    /** Maximum destination asset base units per share base unit, scaled by RAY (1e27). */
    readonly maxSharePriceVaultV2: bigint;
    /** Referral fee fraction scaled by WAD (1e18), deducted before depositing; zero disables it. */
    readonly referralFeePct: bigint;
    /** Recipient of the referral fee; zero address when the fee is disabled by default. */
    readonly referralFeeRecipient: Address;
    /** Fee in asset base units: floor(assets * referralFeePct / WAD); omitted in exact-shares mode. */
    readonly referralFeeAssets?: bigint;
    /** Assets deposited: assets minus referralFeeAssets; omitted in exact-shares mode. */
    readonly netAssets?: bigint;
    /** Execution and source share-permit expiration as a Unix timestamp in seconds. */
    readonly deadline: bigint;
  }
> {}

/** Metadata for a direct BlueBundlesV1 loan-asset supply. */
export interface BlueSupplyAction extends BaseAction<
  'blueSupply',
  {
    readonly market: Hex;
    readonly assets: bigint;
    readonly onBehalf: Address;
    readonly nativeAmount?: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
    /** Fee deducted from `assets` before supplying: floor(assets * referralFeePct / WAD). */
    readonly referralFeeAssets: bigint;
    readonly deadline: bigint;
  }
> {}

/** Metadata for a direct BlueBundlesV1 loan-asset withdrawal. */
export interface BlueWithdrawAction extends BaseAction<
  'blueWithdraw',
  {
    readonly market: Hex;
    readonly withdrawAssets: bigint;
    readonly withdrawShares: bigint;
    readonly onBehalf: Address;
    readonly reallocations: number;
    readonly reallocationPenaltyAssets: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
    /**
     * Fee deducted from net withdrawal proceeds:
     * floor((withdrawAssets - reallocationPenaltyAssets) * referralFeePct / WAD); omitted in
     * exact-shares mode, where the received amount is resolved at execution.
     */
    readonly referralFeeAssets?: bigint;
    readonly deadline: bigint;
  }
> {}

/**
 * Metadata for a direct Morpho Blue withdrawal of a BlueBuyCallback's supply shares,
 * sent by the callback's owner.
 */
export interface BlueWithdrawBuyCallbackAction extends BaseAction<
  'blueWithdrawBuyCallback',
  {
    readonly market: Hex;
    /** Caller-supplied number of supply shares burned. */
    readonly shares: bigint;
    /** BlueBuyCallback whose supply position is withdrawn. */
    readonly onBehalf: Address;
    /** Account receiving the withdrawn loan assets: the callback's owner. */
    readonly receiver: Address;
  }
> {}

type BlueSupplyCollateralBorrowActionArgs = {
  readonly market: Hex;
  readonly collateralAssets: bigint;
  readonly borrowAssets: bigint;
  readonly maxLtv: bigint;
  readonly onBehalf: Address;
  readonly nativeAmount?: bigint;
  readonly reallocations: number;
  readonly reallocationPenaltyAssets: bigint;
  readonly referralFeePct: bigint;
  readonly referralFeeRecipient: Address;
  /**
   * Fee deducted from the borrow leg's net proceeds:
   * floor((borrowAssets - reallocationPenaltyAssets) * referralFeePct / WAD); zero when
   * `borrowAssets` is zero. The collateral-supply leg carries no fee.
   */
  readonly referralFeeAssets: bigint;
  readonly deadline: bigint;
};

/** Metadata for a direct BlueBundlesV1 collateral supply. */
export interface BlueSupplyCollateralAction extends BaseAction<
  'blueSupplyCollateral',
  BlueSupplyCollateralBorrowActionArgs
> {}

/** Metadata for a direct BlueBundlesV1 borrow. */
export interface BlueBorrowAction extends BaseAction<
  'blueBorrow',
  BlueSupplyCollateralBorrowActionArgs
> {}

/** Metadata for a direct BlueBundlesV1 collateral-supply and/or borrow. */
export interface BlueSupplyCollateralBorrowAction extends BaseAction<
  'blueSupplyCollateralBorrow',
  BlueSupplyCollateralBorrowActionArgs
> {}

type BlueRepayWithdrawCollateralActionArgs = {
  readonly market: Hex;
  readonly repayAssets: bigint;
  readonly repayShares: bigint;
  readonly maxRepayAssets: bigint;
  readonly collateralAssets: bigint;
  readonly maxLtv: bigint;
  readonly onBehalf: Address;
  readonly nativeAmount?: bigint;
  readonly referralFeePct: bigint;
  readonly referralFeeRecipient: Address;
  /**
   * Fee charged on top of the repaid assets, inside `maxRepayAssets`:
   * floor(repayAssets * referralFeePct / (WAD - referralFeePct)); set only for an
   * exact-assets repay (`repayAssets > 0n`), and omitted in exact-shares mode or
   * when there is no repay leg, where the repaid amount is resolved at execution
   * or never repaid.
   */
  readonly referralFeeAssets?: bigint;
  readonly deadline: bigint;
};

/** Metadata for a direct BlueBundlesV1 repayment. */
export interface BlueRepayAction extends BaseAction<
  'blueRepay',
  BlueRepayWithdrawCollateralActionArgs
> {}

/** Metadata for a direct BlueBundlesV1 collateral withdrawal. */
export interface BlueWithdrawCollateralAction extends BaseAction<
  'blueWithdrawCollateral',
  BlueRepayWithdrawCollateralActionArgs
> {}

/** Metadata for a direct BlueBundlesV1 repay and/or collateral withdrawal. */
export interface BlueRepayWithdrawCollateralAction extends BaseAction<
  'blueRepayWithdrawCollateral',
  BlueRepayWithdrawCollateralActionArgs
> {}

/**
 * Path a ZeroExLeverageBundlesV1 Close took: `keepCollateral` sells collateral for the debt plus its interest
 * buffer and returns whatever collateral the swap does not sell, which can be none when the fill reaches
 * `maxCollateralIn` and that equals the whole position. A position without debt has no Close.
 */
export type BlueCloseMode = 'keepCollateral';

/** Metadata for a ZeroExLeverageBundlesV1 Close, with its signed bounds. */
export interface BlueCloseAction extends BaseAction<
  'blueClose',
  {
    readonly market: Hex;
    readonly onBehalf: Address;
    readonly mode: BlueCloseMode;
    /** Most collateral the swap may sell. */
    readonly maxCollateralIn: bigint;
    /** Least loan token the swap must return. */
    readonly minLoanOut: bigint;
    /** 0x Settler the swap runs through. */
    readonly settler: Address;
    /**
     * Integrator fee the swap pays to `recipient`, in `token` (the token the swap sells): `assets` is the most it
     * takes from the swap input, whatever the swap spends, and the recipient can receive one unit less, or more (see
     * `LeverageActionSwapFee.assets`). Absent without a fee.
     */
    readonly swapFee?: LeverageActionSwapFee;
    /**
     * Worst fill against the oracle (`computeLeverageOracleDeviation`): `"measured"` with the deviation, positive
     * when it costs the user. Reported, never refused.
     */
    readonly oracleDeviation: LeverageActionOracleDeviation;
    readonly deadline: bigint;
    /** Leverage data block the bounds were computed at. */
    readonly block: { readonly number: bigint; readonly timestamp: bigint };
  }
> {}

/** Metadata for a direct BlueBundlesV1 full borrow-position migration. */
export interface BlueRefinanceAction extends BaseAction<
  'blueRefinance',
  {
    readonly sourceMarket: Hex;
    readonly destinationMarket: Hex;
    readonly maxLtv: bigint;
    readonly onBehalf: Address;
    readonly reallocations: number;
    /** Loan-token assets donated as BluePublicAllocator V2 penalties. */
    readonly reallocationPenaltyAssets: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
    readonly deadline: bigint;
  }
> {}

/**
 * Metadata for a ZeroExLeverageBundlesV1 Lever: the signed bounds, the swap's Settler and the leverage data
 * block the bounds were computed at.
 */
export interface BlueLeverAction extends BaseAction<
  'blueLever',
  {
    readonly market: Hex;
    readonly onBehalf: Address;
    /** Collateral pulled from the user and supplied. */
    readonly collateralAssets: bigint;
    /** Loan assets pulled from the user and swapped. */
    readonly loanAssets: bigint;
    /** Collateral the swap must deliver: the exact-output quote's `buyAmount`. */
    readonly minCollateralToBuy: bigint;
    /** Assets borrowed on Blue for the user. */
    readonly maxBorrowAssets: bigint;
    /** Swap input cap the bundle allows: `loanAssets + maxBorrowAssets - penaltyAssets`. */
    readonly maxSwapIn: bigint;
    /** LTV the bundle checks after the Lever, WAD-scaled. */
    readonly maxLtv: bigint;
    /** Number of BluePublicAllocator reallocations executed before the borrow. */
    readonly reallocations: number;
    /** Loan-token assets donated as BluePublicAllocator penalties. */
    readonly penaltyAssets: bigint;
    /** 0x Settler the swap runs through. */
    readonly settler: Address;
    /**
     * Integrator fee the swap pays to `recipient`, in `token` (the token the swap sells): `assets` is the most it
     * takes from the swap input, whatever the swap spends, and the recipient can receive one unit less, or more (see
     * `LeverageActionSwapFee.assets`). Absent without a fee.
     */
    readonly swapFee?: LeverageActionSwapFee;
    /**
     * Worst price against the oracle (`computeLeverageOracleDeviation`), always `"measured"`: the deviation is
     * positive when it costs the user, and at most 15% above the oracle.
     */
    readonly oracleDeviation: Extract<
      LeverageActionOracleDeviation,
      { readonly status: 'measured' }
    >;
    /** Execution deadline in Unix seconds. */
    readonly deadline: bigint;
    /** Leverage data block the bounds were computed at. */
    readonly block: { readonly number: bigint; readonly timestamp: bigint };
  }
> {}

/**
 * Enforces that exactly one of `assets` / `shares` is provided.
 *
 * - `assets`: operate on an exact asset amount.
 * - `shares`: operate on an exact share count (typical for full position closes,
 *   immune to interest accrual between tx construction and execution).
 *
 * Used by BlueBundlesV1 withdrawal; repayment has its own assets-or-shares union because a pure
 * collateral withdrawal has no repay amount.
 */
export type AssetsOrSharesArgs = { readonly assets: bigint } | { readonly shares: bigint };

/** Metadata for a Blue authorization prerequisite transaction. */
export interface BlueAuthorizationAction extends BaseAction<
  'blueAuthorization',
  {
    authorized: Address;
    isAuthorized: boolean;
  }
> {}

/** Metadata for a Midnight authorization prerequisite transaction. */
export interface MidnightAuthorizationAction extends BaseAction<
  'midnightAuthorization',
  {
    readonly authorized: Address;
    readonly isAuthorized: boolean;
    readonly onBehalf: Address;
  }
> {}

/** Metadata for a Midnight bundle that lends into fixed-rate offers. */
export interface MidnightTakeLendAction extends BaseAction<
  'midnightTakeLend',
  {
    readonly market: Hex;
    readonly target: MidnightBuyTarget;
    readonly takeableOffers: number;
    readonly maxContinuousFee: bigint;
    readonly deadline: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
  }
> {}

/** Metadata for a Midnight bundle that borrows from fixed-rate offers. */
export interface MidnightTakeBorrowAction extends BaseAction<
  'midnightTakeBorrow',
  {
    readonly market: Hex;
    readonly target: MidnightSellTarget;
    readonly receiver: Address;
    readonly takeableOffers: number;
    readonly deadline: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
  }
> {}

/** Metadata for a reduce-only Midnight bundle that redeems credit, then sells the rest to offers. */
export interface MidnightTakeWithdrawAction extends BaseAction<
  'midnightTakeWithdraw',
  {
    readonly market: Hex;
    readonly target: MidnightSellTarget;
    readonly receiver: Address;
    readonly takeableOffers: number;
    readonly deadline: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
  }
> {}

/** Metadata for a Midnight bundle that supplies collateral and borrows from fixed-rate offers. */
export interface MidnightSupplyCollateralTakeBorrowAction extends BaseAction<
  'midnightSupplyCollateralTakeBorrow',
  {
    readonly market: Hex;
    readonly target: MidnightSellTarget;
    readonly receiver: Address;
    readonly collateralSupplies: readonly MidnightCollateralTransfer[];
    readonly takeableOffers: number;
    readonly deadline: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
  }
> {}

/** Metadata for a Midnight collateral-supply transaction. */
export interface MidnightSupplyCollateralAction extends BaseAction<
  'midnightSupplyCollateral',
  {
    readonly market: Hex;
    readonly collateralIndex: bigint;
    readonly assets: bigint;
    readonly onBehalf: Address;
  }
> {}

/** Metadata for a Midnight collateral supply that wraps native currency. */
export interface MidnightSupplyCollateralWithNativeAction extends BaseAction<
  'midnightSupplyCollateralWithNative',
  {
    readonly market: Hex;
    readonly collateralIndex: bigint;
    readonly assets: bigint;
    /** Sender that receives collateral credit; not encoded in calldata. */
    readonly accountAddress: Address;
    readonly nativeAmount: bigint;
    readonly deadline: bigint;
  }
> {}

/** Metadata for an atomic direct Midnight collateral supply batch. */
export interface MidnightSupplyCollateralBatchAction extends BaseAction<
  'midnightSupplyCollateralBatch',
  {
    readonly market: Hex;
    readonly collateralSupplies: readonly MidnightCollateralTransfer[];
    readonly onBehalf: Address;
  }
> {}

/** Metadata for a direct Midnight collateral withdrawal transaction. */
export interface MidnightWithdrawCollateralAction extends BaseAction<
  'midnightWithdrawCollateral',
  {
    readonly market: Hex;
    readonly collateralIndex: bigint;
    readonly assets: bigint;
    readonly onBehalf: Address;
    readonly receiver: Address;
  }
> {}

/** Metadata for an atomic direct Midnight collateral withdrawal batch. */
export interface MidnightWithdrawCollateralBatchAction extends BaseAction<
  'midnightWithdrawCollateralBatch',
  {
    readonly market: Hex;
    readonly collateralWithdrawals: readonly MidnightCollateralTransfer[];
    readonly onBehalf: Address;
    readonly receiver: Address;
  }
> {}

/** Metadata for a direct Midnight credit redemption transaction. */
export interface MidnightRedeemAction extends BaseAction<
  'midnightRedeem',
  {
    readonly market: Hex;
    readonly units: bigint;
    readonly onBehalf: Address;
    readonly receiver: Address;
  }
> {}

/** Metadata for a Midnight reduce-only bundle that repays debt through offers, then withdraws collateral. */
export interface MidnightTakeRepayWithdrawCollateralAction extends BaseAction<
  'midnightTakeRepayWithdrawCollateral',
  {
    readonly market: Hex;
    readonly target: MidnightBuyTarget;
    readonly repayEnabled: boolean;
    readonly collateralWithdrawals: readonly MidnightCollateralTransfer[];
    readonly collateralReceiver: Address;
    readonly takeableOffers: number;
    readonly maxContinuousFee: bigint;
    readonly deadline: bigint;
    readonly referralFeePct: bigint;
    readonly referralFeeRecipient: Address;
  }
> {}

/** Metadata for a direct MidnightBundlesV2 repayment and/or collateral withdrawal. */
export interface MidnightRepayWithdrawCollateralAction extends BaseAction<
  'midnightRepayWithdrawCollateral',
  {
    readonly market: Hex;
    readonly repay: MidnightRepay;
    readonly collateralWithdrawals: readonly MidnightCollateralTransfer[];
    readonly collateralReceiver: Address;
    readonly deadline: bigint;
  }
> {}

/**
 * Loan assets supplied to a Morpho Blue market for the maker's `BlueBuyCallback` derived from
 * `callbackSalt`. Offers funded by it set that callback and `abi.encode(market)` as callback data.
 */
export interface MidnightBlueSupply {
  /** Morpho Blue market receiving the parked loan assets. */
  readonly market: InputMarketParams;
  /** Positive loan assets pulled from `msg.sender` and supplied for the callback. */
  readonly assets: bigint;
  /** CREATE2 salt selecting the maker's `BlueBuyCallback`. */
  readonly callbackSalt: Hex;
}

/**
 * Metadata for a Midnight Bundles V2 maker bundle; cancel-only bundles and bundles without
 * collateral carry a zero `market` (`zeroHash`). Cancel-only bundles also carry a zero `ratifier`
 * and `root`.
 */
export interface MidnightCancelAndMakeAction extends BaseAction<
  'midnightCancelAndMake',
  {
    readonly market: Hex;
    readonly ratifier: Address;
    readonly root: Hex;
    readonly groups: readonly Hex[];
    readonly cancellations: readonly MidnightGroupCancellation[];
    readonly collateralSupplies: readonly MidnightCollateralTransfer[];
    readonly blueSupply?: MidnightBlueSupply;
    /** Native ETH wrapped into wNative to fund this bundle. */
    readonly nativeAmount?: bigint;
    readonly deadline: bigint;
  }
> {}

/**
 * Metadata for a direct Midnight cancellation of offer groups. One group is a bare
 * `setConsumed` call; two or more are one Midnight `multicall` of `setConsumed` calls.
 */
export interface MidnightCancelOffersAction extends BaseAction<
  'midnightCancelOffers',
  {
    /** Offer groups cancelled in full, in encoded order. */
    readonly groups: readonly Hex[];
    /** Maker whose groups are cancelled. */
    readonly onBehalf: Address;
  }
> {}

/**
 * Window, caller incentive and minimum roll size of one `BlueFallbackRolling` configuration. The contract
 * identifies a configuration by `keccak256(abi.encode(midnightId, blueId, start, end, incentiveAtStart,
 * incentiveAtEnd, minRollableAssets))`, so a roll must repeat these values exactly.
 */
export interface BlueFallbackRollingConfig {
  /** First Unix timestamp, in seconds, at which `roll` is accepted. */
  readonly start: bigint;
  /** Last Unix timestamp, in seconds, at which `roll` is accepted; strictly after `start`. */
  readonly end: bigint;
  /** WAD-scaled share of the rolled debt paid to the roll caller at `start`. */
  readonly incentiveAtStart: bigint;
  /** WAD-scaled share of the rolled debt paid to the roll caller at `end`; at least `incentiveAtStart`, at most `WAD`. */
  readonly incentiveAtEnd: bigint;
  /** Smallest debt one roll may move, unless it moves the whole debt. `maxUint256` allows full-debt rolls only. */
  readonly minRollableAssets: bigint;
}

/** Metadata for a `BlueFallbackRolling.setConfig` call that enables or disables one rolling configuration. */
export interface MidnightBlueFallbackRollingSetConfigAction extends BaseAction<
  'midnightBlueFallbackRollingSetConfig',
  {
    /** Borrower whose configuration changes. */
    readonly user: Address;
    /** Midnight market the debt is rolled from. */
    readonly midnightMarket: Hex;
    /** Morpho Blue market id the debt is rolled into. */
    readonly blueMarket: Hex;
    readonly config: BlueFallbackRollingConfig;
    /** `true` registers the configuration, `false` removes it. */
    readonly enabled: boolean;
  }
> {}

/** Metadata for a `BlueFallbackRolling.roll` call that moves a borrower's Midnight debt and collateral into Morpho Blue. */
export interface MidnightBlueFallbackRollingRollAction extends BaseAction<
  'midnightBlueFallbackRollingRoll',
  {
    /** Borrower whose position is rolled. */
    readonly user: Address;
    /** Midnight market the debt is rolled from. */
    readonly midnightMarket: Hex;
    /** Morpho Blue market id the debt is rolled into. */
    readonly blueMarket: Hex;
    /** Collateral index of the single activated Midnight collateral the roll moves. */
    readonly collateralIndex: bigint;
    readonly config: BlueFallbackRollingConfig;
    /** Midnight debt repaid and borrowed on Blue, before the caller incentive. */
    readonly assets: bigint;
  }
> {}

/**
 * Metadata for a ZeroExLeverageBundlesV1 Delever (pay back with collateral): the signed bounds, the 0x Settler
 * the swap runs through and the data block the bounds were priced at.
 */
export interface BlueDeleverAction extends BaseAction<
  'blueDelever',
  {
    readonly market: Hex;
    readonly onBehalf: Address;
    /**
     * Collateral withdrawn: the most the swap may sell, and so the most the Delever can lose. The bundle supplies
     * back any unsold part that returns to it; the SDK does not check where an exact-output Settler refunds (INV-14).
     */
    readonly maxCollateralToSell: bigint;
    /** Exact debt repaid first; the swap's output floor. */
    readonly minRepayAssets: bigint;
    /**
     * WAD-scaled LTV cap checked after the action: the position's LTV with its debt accrued to the deadline,
     * at the data block's price. It exceeds the data-block LTV on a market that accrues interest.
     */
    readonly maxLtv: bigint;
    /** Unix-seconds deadline: the data block timestamp plus one hour. */
    readonly deadline: bigint;
    /**
     * Mode of the 0x quote the bounds come from: `"exactInput"` sold exactly `maxCollateralToSell` with
     * `minRepayAssets` its output floor, `"exactOutput"` targets `minRepayAssets` (the quote's
     * `buyAmount`) for at most `maxCollateralToSell`. In both modes `minRepayAssets` is the least repaid: any swap
     * output above it repays more debt. The bundle call is the same in both modes.
     */
    readonly swapMode: ZeroExQuoteMode;
    /** 0x Settler the swap calldata calls. */
    readonly settler: Address;
    /**
     * Integrator fee the swap pays to `recipient`, in `token` (the token the swap sells): `assets` is the most it
     * takes from the swap input, whatever the swap spends, and the recipient can receive one unit less, or more (see
     * `LeverageActionSwapFee.assets`). Absent without a fee.
     */
    readonly swapFee?: LeverageActionSwapFee;
    /**
     * Worst fill against the oracle (`computeLeverageOracleDeviation`), always `"measured"`: the deviation is
     * positive when it costs the user. Reported, never refused.
     */
    readonly oracleDeviation: Extract<
      LeverageActionOracleDeviation,
      { readonly status: 'measured' }
    >;
    /** Leverage data block the bounds were priced at. */
    readonly block: { readonly number: bigint; readonly timestamp: bigint };
  }
> {}

/**
 * Enumerates every action a {@link Transaction} can describe across the VaultV1,
 * VaultV2, Blue, and Midnight flows. The `type` tag discriminates the union so
 * consumers can `switch` exhaustively on it.
 */
export type TransactionAction =
  | VaultV2MidnightAction
  | MidnightAdapterBuyAction
  | MidnightAdapterSellAction
  | ERC20ApprovalAction
  | VaultV2DepositAction
  | VaultV2WithdrawAction
  | VaultV2RedeemAction
  | VaultV2InKindRedeemAction
  | VaultV2ForceWithdrawAction
  | VaultV2ForceRedeemAction
  | VaultV1DepositAction
  | VaultV1WithdrawAction
  | VaultV1RedeemAction
  | VaultV1InKindRedeemAction
  | VaultV1MigrateToV2Action
  | BlueSupplyAction
  | BlueSupplyCollateralAction
  | BlueBorrowAction
  | BlueSupplyCollateralBorrowAction
  | BlueRepayAction
  | BlueWithdrawCollateralAction
  | BlueRepayWithdrawCollateralAction
  | BlueWithdrawAction
  | BlueWithdrawBuyCallbackAction
  | BlueRefinanceAction
  | BlueLeverAction
  | BlueDeleverAction
  | BlueCloseAction
  | BlueAuthorizationAction
  | MidnightAuthorizationAction
  | MidnightTakeLendAction
  | MidnightTakeBorrowAction
  | MidnightTakeWithdrawAction
  | MidnightSupplyCollateralTakeBorrowAction
  | MidnightSupplyCollateralAction
  | MidnightSupplyCollateralWithNativeAction
  | MidnightSupplyCollateralBatchAction
  | MidnightWithdrawCollateralAction
  | MidnightWithdrawCollateralBatchAction
  | MidnightRedeemAction
  | MidnightTakeRepayWithdrawCollateralAction
  | MidnightRepayWithdrawCollateralAction
  | MidnightCancelAndMakeAction
  | MidnightCancelOffersAction
  | MidnightBlueFallbackRollingSetConfigAction
  | MidnightBlueFallbackRollingRollAction;

/**
 * Describes a single, immutable, deep-frozen transaction to submit on-chain:
 * the target `to`, native `value`, encoded call `data`, and the originating
 * {@link BaseAction} for tracing. Every action builder returns one.
 *
 * @typeParam TAction - The action that produced this transaction.
 */
export interface Transaction<TAction extends BaseAction = TransactionAction> {
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
  readonly action: TAction;
}

/** Mutually exclusive ERC-20 or native funding accepted by fixed bundles entrypoints. */
export type BundlesFundingArgs =
  | { readonly amount: bigint; readonly nativeAmount?: never }
  | { readonly nativeAmount: bigint; readonly amount?: never };

/** Controls token requirements generated for a bundles-funded action. */
export interface BundlesTokenRequirementsOptions {
  /** Prefer ERC-2612 when the funded token exposes a compatible nonce; defaults to true when signatures are supported. */
  readonly useSimplePermit?: boolean;
  /** @deprecated Ignored. The SDK no longer requests Permit2 funding; use ERC-2612 permits or ERC-20 approvals. */
  readonly permit2Nonce?: bigint;
}

/** Mutually exclusive source amount accepted by a Vault V1 to Vault V2 migration. */
export type VaultV1MigrateToV2AmountArgs =
  | { readonly shares: bigint; readonly assets?: never }
  | { readonly assets: bigint; readonly shares?: never };

/**
 * Holds the pre-resolved arguments for an ERC-2612 `permit`: the signed approval
 * of `amount` of `asset` from `owner` to the permitted spender, bounded by the
 * `deadline` timestamp and consuming the given `nonce`. The associated
 * {@link PermitAction} identifies the permitted fixed-bundle contract.
 */
export interface PermitArgs {
  readonly owner: Address;
  readonly nonce: bigint;
  readonly asset: Address;
  readonly signature: Hex;
  readonly amount: bigint;
  readonly deadline: bigint;
}

/**
 * Signed Morpho Blue authorization payload produced when an integrator opts into offchain
 * signatures (`supportSignature: true`). BlueBundlesV1 encodes it into its
 * signed-authorization struct.
 */
export interface AuthorizationSignatureArgs {
  /** Account granting the authorization (the position owner). */
  readonly owner: Address;
  /** Account being authorized to operate on Morpho on the owner's behalf. */
  readonly authorized: Address;
  /** Whether the authorization is granted (`true`) or revoked (`false`). */
  readonly isAuthorized: boolean;
  /** Morpho authorization nonce consumed by the signature. */
  readonly nonce: bigint;
  /** Signature deadline timestamp in seconds. */
  readonly deadline: bigint;
  /** EIP-712 signature over the Morpho `Authorization` typed data. */
  readonly signature: Hex;
}

/** EIP-712 payload carried by a signable requirement action. */
export type RequirementTypedData = TypedDataDefinition<Record<string, unknown>, string>;

/** Signable ERC-2612 permit requirement for a fixed-bundles token pull. */
export interface PermitAction extends BaseAction<
  'permit',
  {
    readonly spender: Address;
    readonly amount: bigint;
    readonly deadline: bigint;
    /** Permit nonce captured by a prepared requirement, when available. */
    readonly nonce?: bigint;
  }
> {
  /**
   * EIP-712 payload `sign()` signs for this permit, exposed so it can be inspected or displayed
   * before signing. Required on {@link Requirement.action}; optional here only so hand-built action
   * metadata (e.g. test fixtures) need not supply it. The payload is deep-frozen and `sign()` signs
   * this exact payload.
   */
  readonly typedData?: RequirementTypedData;
}

/**
 * Signable Permit2 SignatureTransfer requirement for a fixed bundles token pull.
 * @deprecated The SDK no longer requests Permit2 funding; use ERC-2612 permits or ERC-20 approvals.
 */
export interface Permit2SignatureTransferAction extends BaseAction<
  'permit2SignatureTransfer',
  {
    readonly spender: Address;
    readonly amount: bigint;
    readonly nonce: bigint;
    readonly deadline: bigint;
  }
> {
  /** EIP-712 payload to sign for this Permit2 SignatureTransfer. See {@link PermitAction.typedData}. */
  readonly typedData?: RequirementTypedData;
}

/**
 * Signable Morpho authorization requirement for direct BlueBundlesV1 writes.
 */
export interface AuthorizationAction extends BaseAction<
  'authorization',
  { authorized: Address; isAuthorized: boolean; deadline: bigint }
> {
  /** EIP-712 payload to sign for this Morpho authorization. See {@link PermitAction.typedData}. */
  readonly typedData?: RequirementTypedData;
}

/** Action metadata supported by signature requirements. */
export type SignatureRequirementAction =
  | PermitAction
  | Permit2SignatureTransferAction
  | AuthorizationAction;

/** Argument payloads returned by signature requirements. */
export type RequirementSignatureArgs = PermitArgs | AuthorizationSignatureArgs;

/** A signed ERC-2612 permit requirement. */
export interface Erc2612RequirementSignature {
  readonly args: Readonly<PermitArgs>;
  readonly action: PermitAction;
}

/** A signed ERC-2612 permit requirement accepted by vault-share bundle calls. */
export type PermitRequirementSignature = Erc2612RequirementSignature;

/**
 * A signed Permit2 SignatureTransfer requirement used by fixed bundles contracts.
 * @deprecated The SDK no longer requests Permit2 funding; use ERC-2612 permits or ERC-20 approvals.
 */
export interface Permit2SignatureTransferRequirementSignature {
  readonly args: Readonly<PermitArgs>;
  readonly action: Permit2SignatureTransferAction;
}

/** A signed Morpho authorization consumed by a direct BlueBundlesV1 call. */
export interface AuthorizationRequirementSignature {
  readonly args: AuthorizationSignatureArgs;
  readonly action: AuthorizationAction;
}

/**
 * The deep-frozen output of `Requirement.sign()`. Discriminated on `action.type`:
 * `"permit"` carries token-approval args, `"permit2SignatureTransfer"` carries a
 * bundles SignatureTransfer, and `"authorization"` carries the signed Morpho authorization.
 */
export type RequirementSignature<
  TAction extends SignatureRequirementAction | undefined = undefined,
  TArgs extends RequirementSignatureArgs | undefined = undefined,
> = TAction extends SignatureRequirementAction
  ? TArgs extends RequirementSignatureArgs
    ? {
        args: TArgs;
        action: TAction;
      }
    : never
  : | PermitRequirementSignature
    | Permit2SignatureTransferRequirementSignature
    | AuthorizationRequirementSignature;

type RequirementResult<
  TSignatureOrAction extends RequirementSignature | SignatureRequirementAction,
  TArgs extends RequirementSignatureArgs | undefined,
> = TSignatureOrAction extends SignatureRequirementAction
  ? RequirementSignature<TSignatureOrAction, Extract<TArgs, RequirementSignatureArgs>>
  : Extract<TSignatureOrAction, RequirementSignature>;

/**
 * A signable approval / authorization requirement. `sign()` returns the matching
 * {@link RequirementSignature}; `action` describes the requirement without signing and carries the
 * EIP-712 `typedData` payload so an integrator can inspect or display it before signing.
 *
 * Generic over the signature it produces so permit encoders narrow to
 * {@link PermitRequirementSignature} and the authorization encoder to
 * {@link AuthorizationRequirementSignature}; the two-parameter form is kept for
 * Midnight action requirements that are parameterized by action and args.
 *
 * @example
 * ```ts
 * import { isRequirementSignature, morphoViemExtension } from "@morpho-org/morpho-sdk";
 * import { createPublicClient, http, type Account, type Chain, type Transport, type WalletClient } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * declare const walletClient: WalletClient<Transport, Chain, Account>;
 * const owner = walletClient.account.address;
 * const client = createPublicClient({ chain: mainnet, transport: http() })
 *   .extend(morphoViemExtension({ supportSignature: true }));
 * const keyrockUsdcVaultV2 = "0x04422053aDDbc9bB2759b248B574e3FCA76Bc145";
 * const vault = client.morpho.vaultV2(keyrockUsdcVaultV2, mainnet.id);
 * const output = vault.redeem({ shares: 1_000_000n, userAddress: owner });
 * const requirement = (await output.getRequirements()).find(isRequirementSignature);
 * // requirement is undefined when there is nothing to sign (only on-chain approvals, or none).
 * if (requirement != null) {
 *   const typedData = requirement.action.typedData; // exact EIP-712 payload `sign()` will sign
 *   const signed = await requirement.sign(walletClient, owner);
 *   const tx = output.buildTx([signed]); // Midnight outputs take the single signature instead
 * }
 * ```
 */
export interface Requirement<
  TSignatureOrAction extends RequirementSignature | SignatureRequirementAction =
    RequirementSignature,
  TArgs extends RequirementSignatureArgs | undefined = undefined,
> {
  /** Signs `action.typedData` with `client`, verifies the signature recovers `userAddress`, and returns the signed requirement. */
  readonly sign: (
    client: WalletClient,
    userAddress: Address,
  ) => Promise<RequirementResult<TSignatureOrAction, TArgs>>;
  /** Requirement metadata; `typedData` is always populated on SDK-built requirements. */
  readonly action: RequirementResult<TSignatureOrAction, TArgs>['action'] & {
    readonly typedData: RequirementTypedData;
  };
}

/** ERC-2612 or Permit2 SignatureTransfer requirement consumed by a fixed bundles contract. */
export type BundlesTokenSignatureRequirement = Requirement<BundlesTokenRequirementSignature>;

/** Any token signature requirement supported by an SDK transaction route. */
export type TokenSignatureRequirement = BundlesTokenSignatureRequirement;

/** Token signature result consumed by a fixed bundles contract. */
export type BundlesTokenRequirementSignature =
  | Erc2612RequirementSignature
  | Permit2SignatureTransferRequirementSignature;

/** Any token signature result supported by an SDK transaction route. */
export type TokenRequirementSignature = BundlesTokenRequirementSignature;

/** Any signature result returned by an action-output signature requirement. */
export type AnyRequirementSignature = TokenRequirementSignature | AuthorizationRequirementSignature;

/** Any signature requirement returned by an entity action output. */
export type SignatureRequirement =
  | TokenSignatureRequirement
  | Requirement<AuthorizationRequirementSignature>;

/** Call action metadata that can appear as an action prerequisite. */
export type CallRequirementAction =
  | ERC20ApprovalAction
  | BlueAuthorizationAction
  | MidnightAuthorizationAction
  | MidnightSupplyCollateralAction;

/** Onchain call prerequisite returned by action-output `getRequirements()`. */
export type CallRequirement = Readonly<Transaction<CallRequirementAction>>;

/** Onchain call or signature prerequisite returned by an entity action output. */
export type ActionRequirement = CallRequirement | SignatureRequirement;

/** Optional reference time for preparing a transaction flow. */
export interface ReferenceTimestampParams {
  /**
   * Reference timestamp in seconds, normally the latest block's `timestamp`
   * (e.g. `(await client.getBlock()).timestamp`). Omitting it falls back to the
   * device clock; this fallback is deprecated and `now` becomes required in the
   * next major. Entity `getRequirements()` calls reuse a supplied `now` rather
   * than re-reading time. If collecting requirements later, create a new handle
   * using a newer block's timestamp.
   */
  readonly now?: bigint;
}

/** Optional controls used while resolving action prerequisites. */
interface ActionRequirementsParams {
  /**
   * Prefer the ERC-2612 simple-permit path when the SDK detects support.
   * Leave unset or set to `false` to force the Permit2/classic approval fallback when
   * a token is known to be incompatible despite passing the SDK's shallow nonce probe.
   */
  readonly useSimplePermit?: boolean;
}

/**
 * Lazy entity result of a ZeroExLeverageBundlesV1 action (Lever, Delever, Close).
 *
 * Send `getRequirements()` first (ERC-20 approvals for a Lever, then the Morpho authorization of the bundle),
 * then the transaction `buildTx()` returns. For the ZeroExLeverageBundlesV1 that morpho-ts ships, the approvals
 * are unlimited (capped per token) and persist after the action; for a bundle registered with
 * `registerCustomAddresses`, each approval is exactly the pulled amount, which the action spends. The
 * authorization persists in both cases.
 *
 * @example
 * ```ts
 * import type { LeverageActionOutput, TransactionAction } from "@morpho-org/morpho-sdk";
 *
 * declare const action: LeverageActionOutput<TransactionAction>;
 * const calls = [...(await action.getRequirements()), action.buildTx()];
 * ```
 */
export interface LeverageActionOutput<TAction extends BaseAction> {
  /** Resolves the missing ERC-20 approvals and the Morpho authorization of the bundle, in submission order. */
  readonly getRequirements: () => Promise<
    readonly Readonly<Transaction<ERC20ApprovalAction | BlueAuthorizationAction>>[]
  >;
  /** Returns the deep-frozen leverage transaction; synchronous and identical on every call. */
  readonly buildTx: () => Readonly<Transaction<TAction>>;
}

/** Lazy entity result exposing prerequisite resolution and synchronous transaction building. */
export interface ActionOutput<
  TAction extends BaseAction = TransactionAction,
  TSignatures = RequirementSignature,
  TRequirementsParams = ActionRequirementsParams,
> {
  readonly buildTx: (signatures?: TSignatures) => Readonly<Transaction<TAction>>;
  /** Resolves prerequisites using the flow's {@link ReferenceTimestampParams.now | reference timestamp}. */
  readonly getRequirements: (params?: TRequirementsParams) => Promise<readonly ActionRequirement[]>;
}

/**
 * Narrows an action requirement to an ERC-20 approval transaction.
 *
 * @param requirement - The requirement returned by `getRequirements()` to test.
 * @returns `true` when `requirement.action.type` is `"erc20Approval"`.
 * @example
 * ```ts
 * import { vaults } from "@morpho-org/morpho-test";
 * import {
 *   isRequirementApproval,
 *   morphoViemExtension,
 * } from "@morpho-org/morpho-sdk";
 * import { publicActions, type Account, type Chain, type Transport, type WalletClient } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * declare const walletClient: WalletClient<Transport, Chain, Account>;
 * const client = walletClient
 *   .extend(publicActions)
 *   .extend(morphoViemExtension());
 * const user = client.account.address;
 *
 * const vault = client.morpho.vaultV1(
 *   vaults[mainnet.id].steakUsdc.address,
 *   mainnet.id,
 * );
 * const vaultData = await vault.getData();
 * const handle = vault.deposit({
 *   amount: 1_000_000n,
 *   userAddress: user,
 *   vaultData,
 * });
 *
 * for (const requirement of await handle.getRequirements()) {
 *   if (!isRequirementApproval(requirement)) continue;
 *
 *   const { amount, spender } = requirement.action.args;
 *   const hash = await client.sendTransaction(requirement);
 *   console.log({ amount, spender, hash });
 *   await client.waitForTransactionReceipt({ hash });
 * }
 * ```
 */
export function isRequirementApproval(
  requirement: unknown,
): requirement is Transaction<ERC20ApprovalAction> {
  return (
    typeof requirement === 'object' &&
    requirement !== null &&
    'to' in requirement &&
    'value' in requirement &&
    'data' in requirement &&
    'action' in requirement &&
    typeof requirement.action === 'object' &&
    requirement.action !== null &&
    'type' in requirement.action &&
    requirement.action.type === 'erc20Approval'
  );
}

/**
 * Narrows an action requirement to a Blue authorization call.
 *
 * @param requirement - The requirement returned by `getRequirements()` to test.
 * @returns `true` when the requirement is a call whose `action.type` is `"blueAuthorization"`.
 * @example
 * ```ts
 * import { markets } from "@morpho-org/morpho-test";
 * import { publicActions, type Account, type Chain, type Transport, type WalletClient } from "viem";
 * import { mainnet } from "viem/chains";
 * import {
 *   isRequirementBlueAuthorization,
 *   morphoViemExtension,
 * } from "@morpho-org/morpho-sdk";
 *
 * declare const walletClient: WalletClient<Transport, Chain, Account>;
 * const client = walletClient
 *   .extend(publicActions)
 *   .extend(morphoViemExtension());
 * const user = client.account.address;
 *
 * const blue = client.morpho.blue(
 *   markets[mainnet.id].usdc_wbtc,
 *   mainnet.id,
 * );
 * // The borrow is checked against this position, so the account must already
 * // hold enough WBTC collateral before it authorizes BlueBundlesV1.
 * const positionData = await blue.getPositionData(user);
 * const handle = blue.borrow({
 *   userAddress: user,
 *   borrowAssets: 1_000_000n,
 *   positionData,
 *   deadline: (await client.getBlock()).timestamp + 600n,
 * });
 *
 * for (const requirement of await handle.getRequirements()) {
 *   if (!isRequirementBlueAuthorization(requirement)) continue;
 *
 *   const hash = await client.sendTransaction(requirement);
 *   await client.waitForTransactionReceipt({ hash });
 * }
 * ```
 */
export function isRequirementBlueAuthorization(
  requirement: unknown,
): requirement is Transaction<BlueAuthorizationAction> {
  return (
    typeof requirement === 'object' &&
    requirement !== null &&
    'to' in requirement &&
    'value' in requirement &&
    'data' in requirement &&
    'action' in requirement &&
    typeof requirement.action === 'object' &&
    requirement.action !== null &&
    'type' in requirement.action &&
    requirement.action.type === 'blueAuthorization'
  );
}

/**
 * Narrows an action requirement to a signature requirement.
 *
 * A signature requirement exposes a `sign` callback; call requirements are plain transactions.
 *
 * @param requirement - The requirement returned by `getRequirements()` to test.
 * @returns `true` when `requirement` carries a `sign` function.
 * @example
 * ```ts
 * import { isRequirementSignature, morphoViemExtension } from "@morpho-org/morpho-sdk";
 * import { createPublicClient, http, type Account, type Chain, type Transport, type WalletClient } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * declare const walletClient: WalletClient<Transport, Chain, Account>;
 * const userAddress = walletClient.account.address;
 * const client = createPublicClient({ chain: mainnet, transport: http() })
 *   .extend(morphoViemExtension({ supportSignature: true }));
 * const keyrockUsdcVaultV2 = "0x04422053aDDbc9bB2759b248B574e3FCA76Bc145";
 * const vault = client.morpho.vaultV2(keyrockUsdcVaultV2, mainnet.id);
 * const handle = vault.redeem({ shares: 1_000_000n, userAddress });
 * const signatures = [];
 * for (const requirement of await handle.getRequirements()) {
 *   if (isRequirementSignature(requirement)) {
 *     signatures.push(await requirement.sign(walletClient, userAddress));
 *   } else {
 *     const hash = await walletClient.sendTransaction(requirement);
 *     await client.waitForTransactionReceipt({ hash });
 *   }
 * }
 * ```
 */
export function isRequirementSignature<T extends RequirementSignature = RequirementSignature>(
  requirement: CallRequirement | Requirement<T> | undefined,
): requirement is Requirement<T>;
export function isRequirementSignature(
  requirement: CallRequirement | Requirement | undefined,
): requirement is Requirement;
export function isRequirementSignature(
  requirement: ActionRequirement | undefined,
): requirement is SignatureRequirement;
export function isRequirementSignature(requirement: unknown): boolean {
  return (
    requirement !== undefined &&
    typeof requirement === 'object' &&
    requirement !== null &&
    'sign' in requirement &&
    typeof requirement.sign === 'function'
  );
}

/**
 * Narrows a {@link RequirementSignature} to an ERC-2612 permit signature.
 *
 * @param signature - The signed requirement to test.
 * @returns `true` when `signature.action.type` is `"permit"`.
 * @example
 * ```ts
 * import {
 *   isPermitSignature,
 *   type RequirementSignature,
 * } from "@morpho-org/morpho-sdk";
 *
 * const getPermitDeadline = (signature: RequirementSignature): bigint | undefined =>
 *   isPermitSignature(signature) ? signature.args.deadline : undefined;
 * ```
 */
export function isPermitSignature(
  signature: RequirementSignature,
): signature is PermitRequirementSignature {
  return signature.action.type === 'permit';
}

/**
 * Narrows a {@link RequirementSignature} to a Permit2 SignatureTransfer result.
 *
 * @param signature - The signed requirement to test.
 * @returns `true` when `signature.action.type` is `"permit2SignatureTransfer"`.
 * @example
 * ```ts
 * import {
 *   isPermit2SignatureTransferSignature,
 *   type RequirementSignature,
 * } from "@morpho-org/morpho-sdk";
 *
 * const getPermit2Nonce = (signature: RequirementSignature): bigint | undefined =>
 *   isPermit2SignatureTransferSignature(signature) ? signature.args.nonce : undefined;
 * ```
 * @deprecated The SDK no longer requests Permit2 funding; use ERC-2612 permits or ERC-20 approvals.
 */
export function isPermit2SignatureTransferSignature(
  signature: RequirementSignature,
): signature is Permit2SignatureTransferRequirementSignature {
  return signature.action.type === 'permit2SignatureTransfer';
}

/**
 * Narrows a {@link RequirementSignature} to a signed Morpho authorization.
 *
 * @param signature - The signed requirement to test.
 * @returns `true` when `signature.action.type` is `"authorization"`.
 * @example
 * ```ts
 * import {
 *   isAuthorizationSignature,
 *   type RequirementSignature,
 * } from "@morpho-org/morpho-sdk";
 *
 * const getAuthorizationNonce = (signature: RequirementSignature): bigint | undefined =>
 *   isAuthorizationSignature(signature) ? signature.args.nonce : undefined;
 * ```
 */
export function isAuthorizationSignature(
  signature: RequirementSignature,
): signature is AuthorizationRequirementSignature {
  return signature.action.type === 'authorization';
}

/** The typed requirement-signature slots a transaction builder consumes, split from a `buildTx` array. */
export interface SelectedRequirementSignatures {
  /** The single ERC-2612 signature, when present. */
  readonly permit?: PermitRequirementSignature;
  /** The single Permit2 SignatureTransfer signature, when present. */
  readonly permit2SignatureTransfer?: Permit2SignatureTransferRequirementSignature;
  /** The single Morpho authorization signature, when present. */
  readonly authorization?: AuthorizationRequirementSignature;
}

/**
 * Splits a `buildTx` signature array into its typed requirement-signature slots, rejecting
 * ambiguous or unexpected input so a path never silently consumes the wrong signature.
 *
 * A bundled path consumes at most one signature of each accepted kind. Passing several of the same
 * kind, or a kind the path does not consume, is rejected with a typed error rather than silently
 * dropping the extras — the latter could otherwise leave a required authorization or permit
 * unsigned (and the bundle reverting on-chain) or apply the wrong signature.
 *
 * @param signatures - The signatures passed to `buildTx`.
 * @param accepts - Which signature kinds this operation consumes.
 * @param accepts.permit - Whether an ERC-2612 signature is consumed.
 * @param accepts.permit2SignatureTransfer - Whether a Permit2 SignatureTransfer is consumed.
 * @param accepts.authorization - Whether a Morpho authorization signature is consumed.
 * @returns The accepted signature in each typed slot, when present.
 * @throws {AmbiguousRequirementSignaturesError} when more than one signature of an accepted kind is present.
 * @throws {UnsupportedRequirementSignatureError} when a signature has an unsupported action type.
 * @throws {UnexpectedRequirementSignatureError} when a signature of a kind the operation does not consume is present.
 * @example
 * ```ts
 * import {
 *   type RequirementSignature,
 *   selectRequirementSignatures,
 * } from "@morpho-org/morpho-sdk";
 *
 * declare const signatures: readonly RequirementSignature[]; // The array passed to buildTx.
 * const { permit, authorization } = selectRequirementSignatures(signatures, {
 *   permit: true,
 *   authorization: true,
 * });
 * ```
 */
export function selectRequirementSignatures(
  signatures: readonly RequirementSignature[] | undefined,
  accepts: {
    readonly permit?: boolean;
    readonly permit2SignatureTransfer?: boolean;
    readonly authorization?: boolean;
  },
): SelectedRequirementSignatures {
  if (signatures == null) {
    return {};
  }

  const permits = signatures.filter(isPermitSignature);
  const permit2Transfers = signatures.filter(isPermit2SignatureTransferSignature);
  const authorizations = signatures.filter(isAuthorizationSignature);

  const unsupported = signatures.find(
    (signature): boolean =>
      !isPermitSignature(signature) &&
      !isPermit2SignatureTransferSignature(signature) &&
      !isAuthorizationSignature(signature),
  );
  if (unsupported != null) {
    throw new UnsupportedRequirementSignatureError(unsupported.action.type);
  }

  if (!accepts.permit && permits.length > 0) {
    throw new UnexpectedRequirementSignatureError('permit');
  }
  if (!accepts.permit2SignatureTransfer && permit2Transfers.length > 0) {
    throw new UnexpectedRequirementSignatureError('permit2SignatureTransfer');
  }
  if (!accepts.authorization && authorizations.length > 0) {
    throw new UnexpectedRequirementSignatureError('authorization');
  }
  if (permits.length > 1) {
    throw new AmbiguousRequirementSignaturesError('permit', permits.length);
  }
  if (permit2Transfers.length > 1) {
    throw new AmbiguousRequirementSignaturesError(
      'permit2SignatureTransfer',
      permit2Transfers.length,
    );
  }
  if (authorizations.length > 1) {
    throw new AmbiguousRequirementSignaturesError('authorization', authorizations.length);
  }

  return {
    permit: permits[0],
    permit2SignatureTransfer: permit2Transfers[0],
    authorization: authorizations[0],
  };
}
