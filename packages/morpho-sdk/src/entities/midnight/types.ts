import type { InputMarketParams as BlueMarketParams } from '@morpho-org/blue-sdk';
import type {
  AccrualPosition,
  Market,
  MarketInput,
  MidnightFetchParams,
  PriceRatifierV1TreeCreateRequest,
  RateRatifierV1TreeCreateRequest,
  Tree,
  TreeMempoolValidateParams,
} from '@morpho-org/midnight-sdk';
import type { Address, Hex } from 'viem';

import type { MidnightMakeBorrowCollateral } from '../../actions/midnight/cancelAndMake.js';
import type {
  MidnightReferralFeeParams,
  MidnightTakeableOffer,
} from '../../actions/midnight/types.js';
import type {
  ActionOutput,
  BaseAction,
  BlueFallbackRollingConfig,
  MidnightBlueFallbackRollingRollAction,
  MidnightBlueFallbackRollingSetConfigAction,
  MidnightBuyTarget,
  MidnightCancelAndMakeAction,
  MidnightCollateralTransfer,
  MidnightGroupCancellation,
  MidnightRepay,
  MidnightSellTarget,
  ReferenceTimestampParams,
} from '../../types/action.js';

/** Optional Midnight API validation controls for make-offer flows. */
export type OfferValidationParams = Omit<TreeMempoolValidateParams, 'chainId' | 'ratification'>;

/**
 * Offers accepted by Midnight maker flows: a PriceRatifierV1 or RateRatifierV1 tree, or
 * the `Tree.create` request that builds one.
 */
export type MidnightMakerTreeInput =
  | PriceRatifierV1TreeCreateRequest
  | RateRatifierV1TreeCreateRequest
  | Tree<'priceV1'>
  | Tree<'rateV1'>;

/** Parameters for building and validating Midnight offer data. */
export interface GetOffersDataParams {
  readonly accountAddress: Address;
  readonly offers: MidnightMakerTreeInput;
  /**
   * Midnight mempool API request controls; omit or pass an object to validate the tree against the
   * API; pass `false` to skip the API call (no HTTP request), e.g. for P2P offers on markets the
   * router does not admit or on chains without a Midnight router. Local maker checks still run.
   */
  readonly validation?: OfferValidationParams | false;
}

/** Prepared Midnight maker-offer data with the payload derived from its tree. */
export interface OffersData {
  readonly accountAddress: Address;
  readonly groups: readonly Hex[];
  readonly tree: Tree<'priceV1'> | Tree<'rateV1'>;
  readonly ratifierType: 'priceV1' | 'rateV1';
  readonly ratifier: Address;
  /** Encoded offer payload for `tree.root`. */
  readonly payload: Hex;
}

/** Parameters shared by Midnight maker flows. */
export interface MakeOffersParams extends ReferenceTimestampParams {
  /** Maker expected on every offer. Must send the transaction: V2 acts on `msg.sender`. */
  readonly accountAddress: Address;
  readonly offers: MidnightMakerTreeInput;
  /** Previous offer groups to cancel atomically. Omit or pass `[]` for a new publication. */
  readonly cancellations?: readonly MidnightGroupCancellation[];
  /** Bundle execution deadline timestamp. Pass `maxUint256` explicitly for no expiry. */
  readonly deadline: bigint;
  /**
   * Midnight mempool API request controls; omit or pass an object to validate the tree against the
   * API; pass `false` to skip the API call (no HTTP request), e.g. for P2P offers on markets the
   * router does not admit or on chains without a Midnight router. Local maker checks still run.
   */
  readonly validation?: OfferValidationParams | false;
}

/** Parameters for a Midnight lend maker flow. */
export interface MakeLendParams extends MakeOffersParams {
  readonly loanToken: Address;
  /**
   * Minimum Midnight loan-token allowance, together with `reservedLoanAssets`, that `getRequirements()` checks.
   * When the allowance is lower, it returns an unlimited approval (`maxUint256`, capped per token by `MAX_TOKEN_APPROVALS`).
   * Not checked against the offers: their signed `maxAssets`/`maxUnits` caps, the maker's balance and the
   * allowance bound what takers can fill, so size those caps to what you mean to lend
   * (`maxAssets` counts loan assets, `maxUnits` counts position units).
   * For grouped OCA offers, pass the group amount once instead of summing every leg.
   */
  readonly loanAssets: bigint;
  /** Existing loan assets reserved across the maker's other open groups, including consumed amounts when available. Leave out groups listed in `cancellations`; this transaction cancels them. */
  readonly reservedLoanAssets?: bigint;
}

/** Parameters for the Midnight Blue-funded lend maker flow. */
export interface SupplyBlueMakeLendParams extends MakeOffersParams {
  /**
   * Morpho Blue market the parked assets are supplied to; its loan token must match every offer.
   * The contract does not check supply share-price slippage: use only markets protected against
   * supply-share-price inflation. Markets with no supply shares or parked amounts that mint zero
   * shares are rejected (checked at preparation time; see `supplyBlueMakeLend`).
   */
  readonly blueMarket: BlueMarketParams;
  /** Loan assets pulled from the maker and supplied to `blueMarket` for the maker's callback. */
  readonly assetsToPark: bigint;
  /** Salt selecting the maker's `BlueBuyCallback`; the same salt reuses the same callback. */
  readonly callbackSalt: Hex;
  /** Optional native ETH sent as `value`; the bundle wraps it into the chain's wNative and transfers
   * it to `msg.sender` before pulling. It may cover part or all of the maximum wNative amount this
   * call can pull, but not more. Any wrapped native not pulled stays in the sender's wallet as
   * wNative. The wNative approval to `MidnightBundlesV2` is still required for the full pulled amount. */
  readonly nativeAmount?: bigint;
}

/** Parameters for the Midnight collateral-supplying borrow maker flow. */
export interface SupplyCollateralMakeBorrowParams extends MakeOffersParams {
  /** Required collateral supplied before activation; every offer must target `collateral.market`. */
  readonly collateral: MidnightMakeBorrowCollateral;
  /** Optional native ETH sent as `value`; the bundle wraps it into the chain's wNative and transfers
   * it to `msg.sender` before pulling. It may cover part or all of the maximum wNative amount this
   * call can pull, but not more. Any wrapped native not pulled stays in the sender's wallet as
   * wNative. The wNative approval to `MidnightBundlesV2` is still required for the full pulled amount. */
  readonly nativeAmount?: bigint;
}

/** No per-call options are available for Midnight requirements. */
export type MidnightRequirementsParams = Record<string, never>;

/**
 * Lazy Midnight entity result with async requirements and sync transaction building.
 *
 * Call `getRequirements()` first and send the approval and authorization
 * transactions it returns. `buildTx()` takes no signatures and performs no
 * fetching or signing.
 *
 * @example
 * ```ts
 * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
 * import type { MidnightTakeLendParams } from "@morpho-org/morpho-sdk/entities";
 * import {
 *   createPublicClient,
 *   http,
 *   type Account,
 *   type Chain,
 *   type Transport,
 *   type WalletClient,
 * } from "viem";
 * import { base } from "viem/chains";
 *
 * declare const walletClient: WalletClient<Transport, Chain, Account>;
 * const lender = walletClient.account.address;
 * declare const inputs: Omit<MidnightTakeLendParams, "accountAddress">;
 * const params: MidnightTakeLendParams = { ...inputs, accountAddress: lender };
 * const client = createPublicClient({ chain: base, transport: http() }).extend(
 *   morphoViemExtension(),
 * );
 * const midnight = client.morpho.midnight(base.id);
 * const output = midnight.takeLend(params);
 * const requirements = await output.getRequirements();
 * for (const requirement of requirements) {
 *   if (!("sign" in requirement)) {
 *     await walletClient.sendTransaction({
 *       to: requirement.to,
 *       data: requirement.data,
 *       value: requirement.value,
 *     });
 *   }
 * }
 * const tx = output.buildTx();
 * ```
 */
export type MidnightActionOutput<
  TAction extends BaseAction,
  TSignatures = undefined,
> = ActionOutput<TAction, TSignatures, MidnightRequirementsParams>;

/**
 * Output returned by Midnight maker flows after offer-tree preparation.
 *
 * Use `groups` and `root` for review UI, send the approval and authorization
 * requirements from `getRequirements()`, then send `buildTx()` from the maker.
 *
 * @example
 * ```ts
 * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
 * import type { MidnightMakeOffersParams } from "@morpho-org/morpho-sdk/entities";
 * import {
 *   createPublicClient,
 *   http,
 *   type Account,
 *   type Chain,
 *   type Transport,
 *   type WalletClient,
 * } from "viem";
 * import { base } from "viem/chains";
 *
 * declare const walletClient: WalletClient<Transport, Chain, Account>;
 * const maker = walletClient.account.address;
 * declare const inputs: Omit<MidnightMakeOffersParams, "accountAddress">;
 * const params: MidnightMakeOffersParams = { ...inputs, accountAddress: maker };
 * const client = createPublicClient({ chain: base, transport: http() }).extend(
 *   morphoViemExtension(),
 * );
 * const midnight = client.morpho.midnight(base.id);
 * const output = await midnight.makeBorrow(params);
 * console.log(output.root, output.groups);
 * for (const requirement of await output.getRequirements()) {
 *   if (!("sign" in requirement)) {
 *     await walletClient.sendTransaction({
 *       to: requirement.to,
 *       data: requirement.data,
 *       value: requirement.value,
 *     });
 *   }
 * }
 * await walletClient.sendTransaction(output.buildTx());
 * ```
 */
export interface MakeOffersOutput extends MidnightActionOutput<MidnightCancelAndMakeAction> {
  readonly groups: readonly Hex[];
  readonly root: Hex;
  readonly ratifierType: 'priceV1' | 'rateV1';
}

/** Parameters shared by Midnight market action flows. */
export interface MarketActionParams extends ReferenceTimestampParams {
  readonly accountAddress: Address;
  readonly marketData: Market;
}

/** Caller-supplied position snapshot and collateral prices for Midnight health checks. */
export interface MidnightPositionHealthParams {
  /** Owner-bound snapshot returned by `getPositionData`. */
  readonly positionData: AccrualPosition;
  /** Values from `price()` on each `marketData.params.collateralParams[i].oracle`,
   * indexed like `positionData.collateral` and scaled by `ORACLE_PRICE_SCALE`. Borrow methods always
   * need prices. `takeRepayWithdrawCollateral` and `repayWithdrawCollateral` need them only when
   * `collateralWithdrawals` is non-empty and the SDK's conservative post-operation debt is positive;
   * otherwise an empty array is safe.
   */
  readonly collateralPrices: readonly bigint[];
}

/** Parameters for the Midnight take-lend taker flow. */
export interface TakeLendParams extends MarketActionParams, MidnightReferralFeeParams {
  /** Loan assets paid with a unit floor, or units bought with a loan-asset cap. */
  readonly target: MidnightBuyTarget;
  /** Optional native ETH sent as `value`; the bundle wraps it into the chain's wNative and transfers
   * it to `msg.sender` before pulling. It may cover part or all of the maximum wNative amount this
   * call can pull, but not more. Any wrapped native not pulled stays in the sender's wallet as
   * wNative. The wNative approval to `MidnightBundlesV2` is still required for the full pulled amount. */
  readonly nativeAmount?: bigint;
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  /** Largest market continuous fee accepted when taking offers. Pass `maxUint256` explicitly for no cap. */
  readonly maxContinuousFee: bigint;
  /** Bounded bundle execution deadline timestamp. */
  readonly deadline: bigint;
}

/** Parameters for the Midnight take-borrow taker flow. */
export interface TakeBorrowParams
  extends MarketActionParams, MidnightPositionHealthParams, MidnightReferralFeeParams {
  /** Loan assets received with a unit cap, or units sold with a loan-asset floor. */
  readonly target: MidnightSellTarget;
  /** Recipient of the borrowed loan assets. Defaults to `accountAddress`. */
  readonly receiver?: Address;
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  /** Bounded bundle execution deadline timestamp. */
  readonly deadline: bigint;
}

/** Parameters for the Midnight credit-withdrawal taker flow. */
export interface TakeWithdrawParams extends MarketActionParams, MidnightReferralFeeParams {
  /** Loan assets received with a credit-unit cap, or credit units sold with a loan-asset floor. */
  readonly target: MidnightSellTarget;
  /** Recipient of the withdrawn loan assets. Defaults to `accountAddress`. */
  readonly receiver?: Address;
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  /** Bounded bundle execution deadline timestamp. */
  readonly deadline: bigint;
}

/** Parameters for the Midnight supply-collateral-and-take-borrow taker flow. */
export interface SupplyCollateralTakeBorrowParams extends TakeBorrowParams {
  /** Collateral supplied before borrowing; must not be empty. */
  readonly collateralSupplies: readonly MidnightCollateralTransfer[];
  /** Optional native ETH sent as `value`; the bundle wraps it into the chain's wNative and transfers
   * it to `msg.sender` before pulling. It may cover part or all of the maximum wNative amount this
   * call can pull, but not more. Any wrapped native not pulled stays in the sender's wallet as
   * wNative. The wNative approval to `MidnightBundlesV2` is still required for the full pulled amount. */
  readonly nativeAmount?: bigint;
}

/** Parameters for the Midnight offer-based repay-and-withdraw-collateral taker flow. */
export interface TakeRepayWithdrawCollateralParams
  extends MarketActionParams, MidnightPositionHealthParams, MidnightReferralFeeParams {
  /** Loan assets paid with a unit floor, or debt units repaid with a loan-asset cap. `units: maxUint256` targets the whole debt; `assets` and `maxBuyerAssets` bound the loan assets pulled and must be below `maxUint256`. */
  readonly target: MidnightBuyTarget;
  /** Optional native ETH sent as `value`; the bundle wraps it into the chain's wNative and transfers
   * it to `msg.sender` before pulling. It may cover part or all of the maximum wNative amount this
   * call can pull, but not more. Any wrapped native not pulled stays in the sender's wallet as
   * wNative. The wNative approval to `MidnightBundlesV2` is still required for the full pulled amount. */
  readonly nativeAmount?: bigint;
  readonly takeableOffers: readonly MidnightTakeableOffer[];
  /** Repays the rest of the target directly to Midnight when offers do not fill it. */
  readonly repayEnabled: boolean;
  /** Collateral withdrawn after repaying. Defaults to none. */
  readonly collateralWithdrawals?: readonly MidnightCollateralTransfer[];
  /** Recipient of withdrawn collateral. Defaults to `accountAddress`. */
  readonly collateralReceiver?: Address;
  /** Largest market continuous fee accepted when taking offers. Pass `maxUint256` explicitly for no cap. */
  readonly maxContinuousFee: bigint;
  /** Bounded bundle execution deadline timestamp. */
  readonly deadline: bigint;
}

/** Parameters for the Midnight supply-collateral flow. */
export interface SupplyCollateralParams extends MarketActionParams {
  readonly collateralAssets: bigint;
  /** Existing collateral assets reserved across the maker's open groups, including consumed amounts when available. */
  readonly reservedCollateralAssets?: bigint;
  readonly collateralIndex?: bigint;
}

/** Parameters for a Midnight collateral supply with native wrapping. */
export interface SupplyCollateralWithNativeParams extends SupplyCollateralParams {
  /** Positive native funding in wei, capped at the supplied wNative collateral. */
  readonly nativeAmount: bigint;
  /** Bundle execution deadline. Pass `maxUint256` explicitly for no expiry. */
  readonly deadline: bigint;
}

/** Parameters for an atomic direct Midnight collateral supply batch. */
export interface SupplyCollateralBatchParams extends MarketActionParams {
  readonly collateralSupplies: readonly {
    readonly collateralIndex: bigint;
    readonly assets: bigint;
    /** Additional assets included only in the allowance threshold. */
    readonly reservedCollateralAssets?: bigint;
  }[];
}

/** Parameters for a direct Midnight collateral withdrawal. */
export interface WithdrawCollateralParams extends MarketActionParams, MidnightPositionHealthParams {
  readonly collateralIndex?: bigint;
  /** Collateral assets to withdraw; maxUint256 resolves the snapshot's whole balance. */
  readonly assets: bigint;
  /** Defaults to accountAddress. */
  readonly receiver?: Address;
}

/** Parameters for an atomic direct Midnight collateral withdrawal batch. */
export interface WithdrawCollateralBatchParams
  extends MarketActionParams, MidnightPositionHealthParams {
  /** Ordered unique indexes; maxUint256 resolves that index's whole snapshot balance. */
  readonly collateralWithdrawals: readonly MidnightCollateralTransfer[];
  /** Defaults to accountAddress for every withdrawal. */
  readonly receiver?: Address;
}

/** Parameters for the Midnight redeem flow. */
export interface RedeemParams extends ReferenceTimestampParams {
  readonly accountAddress: Address;
  /** Owner-bound snapshot returned by `getPositionData`; manually constructed ownerless snapshots are rejected. */
  readonly positionData: AccrualPosition;
  readonly receiver?: Address;
  readonly units?: bigint;
}

/** Parameters for the Midnight repay-and-withdraw-collateral flow. */
export interface RepayWithdrawCollateralParams
  extends MarketActionParams, MidnightPositionHealthParams {
  /** `{ type: "assets", assets }` repays exactly `assets` (`0n` only withdraws); `{ type: "full", maxBuyerAssets }` repays the whole debt at execution with a finite asset cap. */
  readonly repay: MidnightRepay;
  /** Optional native ETH sent as `value`; the bundle wraps it into the chain's wNative and transfers
   * it to `msg.sender` before pulling. It may cover part or all of the maximum wNative amount this
   * call can pull, but not more. Any wrapped native not pulled stays in the sender's wallet as
   * wNative. The wNative approval to `MidnightBundlesV2` is still required for the full pulled amount. */
  readonly nativeAmount?: bigint;
  /** `assets: maxUint256` withdraws the whole balance of that collateral. Defaults to none. */
  readonly collateralWithdrawals?: readonly MidnightCollateralTransfer[];
  /** Defaults to `accountAddress`. */
  readonly collateralReceiver?: Address;
  /** Bundle execution deadline timestamp. Pass `maxUint256` explicitly for no expiry. */
  readonly deadline: bigint;
}

/** Parameters for fetching a Midnight user position with market data. */
export interface GetPositionDataParams {
  readonly marketId: Hex;
  readonly accountAddress: Address;
  /** Optional fetch controls. Pass an externally fetched block number to coordinate this snapshot with other reads. */
  readonly parameters?: MidnightFetchParams;
}

/** Parameters for `setBlueFallbackRolling`: one `BlueFallbackRolling.setConfig` call. */
export interface SetBlueFallbackRollingParams {
  /** Borrower whose configuration changes. Must send every requirement and the transaction. */
  readonly accountAddress: Address;
  /** Midnight market id (bytes32) the debt is rolled from. */
  readonly midnightMarket: Hex;
  /** Morpho Blue market id (bytes32) the debt is rolled into. */
  readonly blueMarket: Hex;
  /** Window, incentive ramp and minimum roll size, encoded as given. */
  readonly config: BlueFallbackRollingConfig;
  /** `true` registers the configuration, `false` removes it. */
  readonly enabled: boolean;
  /** Optional reference timestamp in Unix seconds, used for timestamped metadata. */
  readonly now?: bigint;
}

/**
 * Lazy `setBlueFallbackRolling` result. With `enabled = true`, `getRequirements()` returns the missing Midnight and Morpho Blue
 * authorizations of `BlueFallbackRolling`; with `enabled = false` it returns none. `buildTx()` returns `setConfig`.
 */
export interface MidnightSetBlueFallbackRollingOutput extends MidnightActionOutput<MidnightBlueFallbackRollingSetConfigAction> {}

/** Parameters for `roll`: one `BlueFallbackRolling.roll` call. */
export interface RollParams {
  /** Midnight market the debt is rolled from. */
  readonly midnightMarket: MarketInput;
  /** Morpho Blue market the debt is rolled into. */
  readonly blueMarketParams: BlueMarketParams;
  /** Borrower whose position is rolled. Anyone may send the roll. */
  readonly user: Address;
  /** Configuration `user` registered with `setBlueFallbackRolling`, repeated exactly. */
  readonly config: BlueFallbackRollingConfig;
  /** Midnight debt to roll, in loan-token base units. */
  readonly assets: bigint;
  /** Optional reference timestamp in Unix seconds, used for timestamped metadata. */
  readonly now?: bigint;
}

/** Lazy `roll` result: no requirements, then `buildTx()`'s `roll`. */
export interface MidnightRollOutput extends MidnightActionOutput<MidnightBlueFallbackRollingRollAction> {}
