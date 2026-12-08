import {
  type AccrualPosition,
  type Market,
  MarketParams,
  MathLib,
  UnknownMarketParamsError,
} from "@morpho-org/blue-sdk";
import {
  fetchAccrualPosition,
  fetchAccrualVaultV2,
  fetchMarket,
  fetchVaultV2BluePublicAllocatorData,
} from "@morpho-org/blue-sdk-viem";
import {
  _try,
  type AddressLabel,
  deepFreeze,
  getChainAddress,
  getChainAddresses,
  isZeroExLeverageChain,
  Time,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
} from "@morpho-org/morpho-ts";
import { type Address, erc20Abi, isAddressEqual, maxUint256 } from "viem";
import { getBlock, getCode, readContract } from "viem/actions";
import {
  blueAbi,
  midnightBlueBuyCallbackAbi,
  midnightBlueBuyCallbackFactoryAbi,
} from "../../abis.js";
import type { BlueBorrowInput } from "../../actions/blue/borrow.internal.js";
import {
  getBlueBundlesV1PenaltyAssets,
  getBlueBundlesV1ReferralFeeAssets,
  parseBlueAllocations,
  parseBlueBundlesV1Common,
  selectBlueBundlesV1RequirementSignatures,
} from "../../actions/blue/common.js";

import {
  validateLeverageIntentAmount,
  validateLeverageQuoteSlippage,
  validateLeverSlippage,
} from "../../actions/blue/leverageIntent.js";
import {
  type BlueRefinanceInput,
  buildBlueRefinance,
  parseBlueRefinanceMarkets,
} from "../../actions/blue/refinance.internal.js";
import { validateBlueRefinanceQuote } from "../../actions/blue/refinanceValidation.js";
import type { BlueRepayOnlyInput } from "../../actions/blue/repay.internal.js";
import {
  type BlueRepayInput,
  buildBlueRepayWithdrawCollateral,
  parseBlueRepayCap,
  parseBlueRepayCoverage,
  parseBlueRepayMode,
} from "../../actions/blue/repayWithdrawCollateral.internal.js";
import {
  type BlueSupplyInput,
  buildBlueSupply,
} from "../../actions/blue/supply.internal.js";
import type { BlueSupplyCollateralInput } from "../../actions/blue/supplyCollateral.internal.js";
import {
  type BlueSupplyCollateralBorrowInput,
  buildBlueSupplyCollateralBorrow,
  parseBlueSupplyCollateralBorrowAllocations,
  parseBlueSupplyCollateralBorrowMode,
} from "../../actions/blue/supplyCollateralBorrow.internal.js";
import {
  type BlueWithdrawInput,
  buildBlueWithdraw,
  parseBlueWithdrawMode,
  parseBlueWithdrawPenalty,
} from "../../actions/blue/withdraw.internal.js";
import {
  type BlueWithdrawBuyCallbackInput,
  buildBlueWithdrawBuyCallback,
} from "../../actions/blue/withdrawBuyCallback.internal.js";
import type { BlueWithdrawCollateralInput } from "../../actions/blue/withdrawCollateral.internal.js";
import {
  blueClose,
  blueDelever,
  blueLever,
  getLeverageRequirements,
} from "../../actions/index.js";
import {
  getParsedBlueAuthorizationRequirement,
  parseBlueAuthorizationRequirement,
} from "../../actions/requirements/blue/getBlueAuthorizationRequirement.js";
import {
  type ChainCheck,
  createChainCheck,
} from "../../actions/requirements/chainCheck.js";
import { validateClientChainId } from "../../actions/requirements/validateClientChainId.js";
import {
  getBlueBundlesV1QuoteTimestamp,
  isUnboundedBlueBundlesV1Deadline,
} from "../../helpers/getBlueBundlesV1QuoteTimestamp.js";
import {
  computeLeverLimits,
  LEVERAGE_MAX_REALLOCATION_PENALTY,
  type LeverageLimitsData,
  type LeverLimitsParams,
  validateAccrualPosition,
  validateChainId,
  validateWithdrawAmount,
  validateWithdrawShares,
} from "../../helpers/index.js";
import { leverageDeadline } from "../../helpers/leverage/limits.js";
import { validateLeveragePositionMarket } from "../../helpers/leverage/positionMarket.js";
import { resolveTransactionMetadata } from "../../helpers/metadata.js";
import {
  parseBlueMarket,
  parseNativeFunding,
  parseNonnegative,
  parseUint256,
  parseUint256Max,
} from "../../helpers/parse.js";
import { quoteBlueRepay } from "../../helpers/quoteBlueRepay.js";
import {
  resolveAllocatorCapHeadroom,
  resolveCapAccrualBuffer,
  resolveMaxWithdrawalUtilization,
} from "../../helpers/utilization.js";
import {
  getPositionHealthAfterWithdrawMaxLtv,
  getPositionHealthMaxLtv,
} from "../../helpers/validate.js";
import type { FetchParameters } from "../../types/data.js";
import {
  type ActionOutput,
  type ActionRequirement,
  type AssetsOrSharesArgs,
  type BlueBorrowAction,
  BlueBuyCallbackOwnerMismatchError,
  BlueBuyCallbackUnauthorizedError,
  type BlueCloseAction,
  type BlueDeleverAction,
  type BlueLeverAction,
  type BlueRefinanceAction,
  type BlueRepayAction,
  type BlueRepayWithdrawCollateralAction,
  type BlueSupplyAction,
  type BlueSupplyCollateralAction,
  type BlueSupplyCollateralBorrowAction,
  type BlueWithdrawAction,
  type BlueWithdrawBuyCallbackAction,
  type BlueWithdrawCollateralAction,
  EmptyBlueSupplyPositionError,
  ExpiredDeadlineError,
  ExpiredLeverageDeadlineError,
  InputExceedsMaxError,
  InsufficientBlueLiquidityError,
  InsufficientSharedLiquidityError,
  InvalidBigIntInputError,
  type LeverageActionOutput,
  LeverageReallocationExceedsBorrowError,
  LeverageReallocationOutsideCapsError,
  LeverageUnsupportedChainError,
  MarketIdMismatchError,
  MissingAccrualPositionError,
  type MorphoClientType,
  NegativeInputError,
  NonPositiveInputError,
  NotBlueBuyCallbackError,
  type ReferenceTimestampParams,
  type RequirementSignature,
  type VaultV2BluePublicAllocatorOptions,
  type VaultV2BlueReallocation,
  type ZeroExQuote,
  ZeroExQuoteRequiredError,
} from "../../types/index.js";
import { assertRegistryTargetsHaveCode } from "../requirements/assertContractCode.js";
import {
  getParsedBundlesTokenRequirements,
  parseGetBundlesTokenRequirements,
} from "../requirements/getBundlesTokenRequirements.js";
import { validateNativeRequirements } from "../requirements/validateNativeRequirements.js";
import { VaultV2BlueReallocationData } from "../vaultV2BlueReallocationData.js";

type VaultV2BlueReallocationsParams = {
  readonly reallocationData: VaultV2BlueReallocationData;
  readonly options?: VaultV2BluePublicAllocatorOptions & {
    readonly operation?:
      | {
          readonly type: "borrow" | "withdraw";
          readonly amount: bigint;
        }
      | {
          readonly type: "refinance";
          readonly amount: bigint;
          readonly referralFeePct?: bigint;
        };
  };
};

/** Options for resolving token-backed BlueBundlesV1 approval or signature prerequisites. */
export interface BlueTokenRequirementsParams {
  /** Prefer ERC-2612 when the funded token exposes a compatible nonce; defaults to true when signatures are supported. */
  readonly useSimplePermit?: boolean;
  /** @deprecated Ignored. The SDK no longer requests Permit2 funding; use ERC-2612 permits or ERC-20 approvals. */
  readonly permit2Nonce?: bigint;
}

/**
 * Morpho Blue market state a leverage action is priced and checked against, read at one block.
 *
 * Every field comes from the same block, so the SDK limits and the Actions API attestor recompute the same
 * result from it. Builders use `block.timestamp` instead of a clock.
 *
 * @example
 * ```ts
 * import type { BlueLeverageData } from "@morpho-org/morpho-sdk/entities";
 *
 * // The position is as stored at the block; accrue it to the block for its current LTV.
 * const ltvOf = (leverageData: BlueLeverageData) =>
 *   leverageData.position.accrueInterest(leverageData.block.timestamp).ltv;
 * ```
 */
export interface BlueLeverageData extends LeverageLimitsData {
  /** Chain the market lives on. */
  readonly chainId: number;
  /** Block number every field was read at, and that block's timestamp. */
  readonly block: { readonly number: bigint; readonly timestamp: bigint };
  /** ZeroExLeverageBundlesV1 address registered for the chain. */
  readonly bundle: Address;
  /** Market as stored at the block, not accrued to `block.timestamp`, with the market oracle's price at the block when the oracle could be read; `market.price` may be absent. */
  readonly market: Market;
  /** The user's position on `market`, as stored at the block: accrue a copy to `block.timestamp` for its current debt. */
  readonly position: AccrualPosition;
  /** WAD-scaled per-second borrow rate of the market's IRM at `block.timestamp`. */
  readonly borrowRate: bigint;
  /** Vault V2 public-allocator flows and penalties toward `market` at the block. */
  readonly reallocationData: VaultV2BlueReallocationData;
}

/**
 * Action surface for Morpho Blue reads and writes; writes route through BlueBundlesV1, except
 * `withdrawBuyCallback`, which calls Morpho Blue directly, and `lever`, `delever` and `close`, which call
 * ZeroExLeverageBundlesV1.
 */
export interface BlueActions {
  /**
   * Fetches the latest market data with accrued interest.
   *
   * @param parameters - Optional fetch parameters (block number, state overrides).
   * @returns Market state including total supply/borrow assets and shares.
   * @throws {ChainIdMismatchError} when the connected client declares another chain or none, or its RPC reports another chain via `eth_chainId`.
   * @throws {viem.BaseError} when the `eth_chainId` request or a state read fails.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const marketData = await market.getMarketData();
   * ```
   */
  getMarketData: (parameters?: FetchParameters) => Promise<Market>;

  /**
   * Fetches the user's position in this market with accrued interest.
   *
   * @param userAddress - The user whose position to fetch.
   * @param parameters - Optional fetch parameters (block number, state overrides).
   * @returns Accrual position with health metrics (maxBorrowAssets, ltv, isHealthy).
   * @throws {ChainIdMismatchError} when the connected client declares another chain or none, or its RPC reports another chain via `eth_chainId`.
   * @throws {viem.BaseError} when the `eth_chainId` request or a state read fails.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const position = await market.getPositionData(zeroAddress);
   * ```
   */
  getPositionData: (
    userAddress: Address,
    parameters?: FetchParameters,
  ) => Promise<AccrualPosition>;

  /**
   * Reads the state a ZeroExLeverageBundlesV1 action on this market is priced and checked against, all at one block.
   *
   * Reads the block (latest unless `blockNumber` is given), then at that block number: whether AllowanceHolder has code
   * (an existence check only: the code is not compared with 0x's AllowanceHolder, whose code hash is pinned by the fork
   * tests, so the address constant is trusted), the
   * user's position and the market with its oracle price, and the Vault V2 public-allocator flows and penalties toward this market. The market and position are
   * returned as stored at that block, not accrued to its timestamp, because Blue accrues once from the stored last update
   * and the leverage limits project the debt the same way; accrue a copy to `block.timestamp` for the current debt.
   * `borrowRate` is the IRM rate at the block timestamp, read from such an accrued copy. The chain needs a registered
   * ZeroExLeverageBundlesV1 address (built in, or added with `registerCustomAddresses`); until then the call throws
   * `LeverageUnsupportedChainError` before any RPC request.
   *
   * Reads are pinned by block number, not block hash, and a replay of the leverage data reads by number too. If the head
   * block is reorganized while the reads are in flight, they can mix the replaced block and its replacement; read at
   * a block a few confirmations behind the head when that matters.
   *
   * @param params.userAddress - User whose position the action changes.
   * @param params.vaultAddresses - Vault V2 vaults whose public-allocator flows Lever may use, as any iterable; none
   *   by default. Repeated addresses, in any casing, are read once. The SDK sets no cap on their number: each vault
   *   costs its own reads.
   * @param params.blockNumber - Block to read at; the latest block by default.
   * @returns The one-block leverage data, including the block number and timestamp it was read at. Its position
   *   carries no oracle price when the oracle cannot be read; Lever, Delever and a Close with debt then refuse with
   *   `LeverageOraclePriceUnavailableError`. A Close without debt refuses with `LeverageCloseWithoutDebtError` first.
   * @throws {ChainIdMismatchError} when the client declares another chain or none, or its RPC reports another chain via `eth_chainId`.
   * @throws {UnknownBlueMarketParamsError} (from `@morpho-org/morpho-sdk/errors`) when the market does not exist at
   *   the selected block: Morpho then returns an all-zero market that was never updated.
   * @throws {LeverageUnsupportedChainError} when the chain has no registered ZeroExLeverageBundlesV1, 0x deploys
   *   AllowanceHolder elsewhere on it, or AllowanceHolder has no code at the block.
   * @throws {UnsupportedBlueMarketIrmError} when the market's IRM is neither the zero address nor one the SDK can compute,
   *   whether or not the market has debt, because `borrowRate` is always computed.
   * @throws {UnknownBlueOfFactory} when a vault address is not a Vault V2, or another error documented on
   *   {@link BlueActions.getVaultV2BlueReallocationData}.
   * @throws {viem.BaseError} when an RPC request fails.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress, type Address } from "viem";
   * import { base } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   * import { getChainAddresses, registerCustomAddresses } from "@morpho-org/morpho-sdk/addresses";
   *
   * // The ZeroExLeverageBundlesV1 you deployed and verified on Base; no bundle ships for Base in this release.
   * declare const verifiedBaseLeverageBundle: Address;
   * registerCustomAddresses({
   *   addresses: {
   *     [base.id]: {
   *       bundles: { ...getChainAddresses(base.id).bundles, zeroExLeverageBundlesV1: verifiedBaseLeverageBundle },
   *     },
   *   },
   * });
   *
   * const client = createPublicClient({ chain: base, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[base.id].usdc_eth, base.id);
   * const leverageData = await market.getLeverageData({ userAddress: zeroAddress });
   * const { borrowAssets } = leverageData.position.accrueInterest(leverageData.block.timestamp);
   * console.log(leverageData.block.number, borrowAssets);
   * ```
   */
  getLeverageData: (params: {
    readonly userAddress: Address;
    readonly vaultAddresses?: Iterable<Address>;
    readonly blockNumber?: bigint;
  }) => Promise<BlueLeverageData>;

  /**
   * Prepares a ZeroExLeverageBundlesV1 Close of the user's position on this market: repays the
   * whole debt by swapping collateral through 0x, then sends what is left to the user.
   *
   * An exact-output quote buys the debt plus the SDK's interest buffer and the unsold collateral
   * returns to the user. A position without debt has no Close: it refuses with `LeverageCloseWithoutDebtError`, and
   * `market.withdrawCollateral` (`blueWithdrawCollateral`) withdraws the collateral instead. Builds eagerly with {@link blueClose}, so every refusal throws here, before any read;
   * see it for the bounds and checks.
   *
   * When a Close is refused or 0x is unavailable, exit without a swap with the existing methods:
   * `repay` or `supplyCollateral` reduce risk, and `repayWithdrawCollateral` leaves the position.
   *
   * `getRequirements()` returns the Morpho authorization of the bundle when it is missing (Close
   * pulls no token, so no approval). The authorization persists after the Close.
   *
   * @param params.userAddress - Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself; its position is closed.
   * @param params.txOrigin - Sender of the outer onchain transaction (its `tx.origin`) when it is not `userAddress`:
   *   the owner EOA that executes a Safe transaction, or the bundler that submits an ERC-4337 UserOperation, not the
   *   wallet's signer. Fetch the quote with the same `txOrigin`. Approvals, authorization and the position
   *   stay `userAddress`'s. Defaults to `userAddress`.
   * @param params.leverageData - Unmodified `getLeverageData({ userAddress })` result for this market.
   * @param params.quote - Exact-output 0x quote of kind `closeKeepCollateral` from `fetchZeroExQuote`; required
   *   with debt. A position without debt refuses with `LeverageCloseWithoutDebtError`, with or without a quote.
   * @param params.slippage - Caller slippage, WAD-scaled, at most 10%.
   * @param params.swapFeePct - Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap
   *   input: a multiple of `1e12`, at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Paid in the collateral token on the whole
   *   `maxCollateralIn` the bundle approves, and part of it. The quote must have been fetched with the same fee. Zero or
   *   omitted: no fee.
   * @param params.swapFeeRecipient - Account the swap fee is paid to; required with a positive `swapFeePct`.
   * @param params.now - Current timestamp in seconds (the latest block's) for the deadline check;
   *   `getRequirements()` advances it by the device time elapsed since the handle was built. The device
   *   clock by default. Never pass the leverage data's own timestamp.
   * @returns Lazy requirements and the synchronous deep-frozen Close.
   * @throws {ChainIdMismatchError} when the client or the leverage data targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {InvalidBigIntInputError} when `slippage`, `quote.slippage`, a supplied `now` or `leverageData.block.timestamp` is
   *   not a bigint, or when the position has debt and `leverageData.borrowRate` is missing or not a bigint.
   * @throws {NegativeInputError} when `now` or `slippage` is negative, or when the position has debt and
   *   `leverageData.borrowRate` is negative.
   * @throws {AccrualPositionUserMismatchError} when the leverage data position belongs to another user.
   * @throws {ExpiredLeverageDeadlineError} (an `ExpiredDeadlineError`) when the Close deadline (data block + 1 hour) has passed, at
   *   creation or in `getRequirements()`, before any authorization is requested; read a new leverage data
   *   and quote.
   * @throws {MarketIdMismatchError} when the leverage data is for another market.
   * @throws {LeverageCloseEmptyPositionError} when the position has neither debt nor collateral. It has no
   *   fallback: tell the user there is nothing to close.
   * @throws {LeverageLimitError} for every other Close refusal, when the Close is outside an SDK bound: the
   *   quote's amounts, at most 10% slippage, the collateral cap and, with debt, a usable oracle price
   *   (`LeverageOraclePriceUnavailableError`, whose fallback is a no-swap exit); see {@link blueClose} for each subclass. The SDK
   *   does not refuse on the quoted price: `action.args.oracleDeviation` reports the worst fill's deviation from the
   *   oracle, so show it and the most collateral the Close can sell (`maxCollateralIn`) before the user signs.
   * @throws {ZeroExQuoteError} when the quote or its calldata is unusable.
   * @throws {MissingContractCodeError} from `getRequirements()` when Morpho Blue has no code, or when a leverage
   *   bundle registered with `registerCustomAddresses` has none; the shipped bundle's code is not read.
   * @throws {viem.BaseError} from `getRequirements()` when a read fails.
   * @throws {ZeroExInvalidTxOriginError} when `txOrigin` is given and is not a valid address; pass a valid one or omit
   *   it instead of fetching a new quote.
   * @example
   * ```ts
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   * import {
   *   computeCloseInterestBuffer,
   *   fetchZeroExQuote,
   *   leverageDeadline,
   *   morphoViemExtension,
   * } from "@morpho-org/morpho-sdk";
   * import { isBlueZeroExLeverageChain } from "@morpho-org/morpho-sdk/addresses";
   *
   * // Close needs a ZeroExLeverageBundlesV1 registered on the chain (built in, or added with
   * // `registerCustomAddresses`); without one the leverage data read throws LeverageUnsupportedChainError.
   * if (!isBlueZeroExLeverageChain(base.id)) throw new Error("No leverage bundle is registered on Base yet.");
   *
   * const client = createPublicClient({ chain: base, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(marketParams, base.id);
   * const leverageData = await market.getLeverageData({ userAddress });
   * const slippage = 5_000_000_000_000_000n;
   * // A position without debt has no Close (it refuses with LeverageCloseWithoutDebtError): withdraw its collateral
   * // with market.withdrawCollateral instead. Check it before fetching a quote, whose amount would be zero.
   * if (leverageData.position.borrowShares === 0n) {
   *   throw new Error("No debt: withdraw the collateral with market.withdrawCollateral instead of a Close.");
   * }
   * // The debt accrued to the data block, as the builder computes it.
   * const { borrowAssets } = leverageData.position.accrueInterest(leverageData.block.timestamp);
   * const quote = await fetchZeroExQuote({
   *   chainId: base.id,
   *   kind: "closeKeepCollateral",
   *   marketParams,
   *   userAddress,
   *   amount: borrowAssets + computeCloseInterestBuffer(leverageData),
   *   slippage,
   *   deadline: leverageDeadline(leverageData), // the deadline the Close signs
   *   apiKey,
   * });
   * const close = market.close({
   *   userAddress,
   *   leverageData,
   *   quote,
   *   slippage,
   * });
   * const calls = [...(await close.getRequirements()), close.buildTx()];
   * ```
   */
  close: (
    params: {
      readonly userAddress: Address;
      readonly txOrigin?: Address;
      readonly leverageData: BlueLeverageData;
      readonly quote?: ZeroExQuote;
      readonly slippage: bigint;
      readonly swapFeePct?: bigint;
      readonly swapFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) => LeverageActionOutput<BlueCloseAction>;

  /**
   * Prepares a ZeroExLeverageBundlesV1 Lever on this market: deposits `collateralAssets` and
   * `loanAssets`, borrows, and buys at least the quote's `buyAmount` of collateral through 0x, in one
   * transaction to the chain's registered bundle. An optional `nativeAmount` is sent as the transaction's
   * `value`; the bundle wraps it into the chain's wNative for the user before pulling the deposits.
   *
   * The handle is built eagerly: every guard runs now and throws its typed error unchanged, and the
   * transaction is encoded by {@link blueLever} from the one-block `leverageData`, never from a clock or
   * a read. When `leverageData` was read with `vaultAddresses`, the handle plans Vault V2
   * BluePublicAllocator reallocations for the borrow with `VaultV2BlueReallocationData`, capped at the
   * 1% penalty rate; a caller cannot pass its own reallocations. The plan only fills the part of the
   * borrow the market's liquidity leaves uncovered, and is recomputed until the borrow it was sized
   * for includes its own penalty.
   *
   * `getRequirements()` returns an ERC-20 approval for each pulled token whose allowance is short and, when the
   * Lever borrows, the Blue authorization grant. For the ZeroExLeverageBundlesV1 that morpho-ts ships, each approval
   * is unlimited (`maxUint256`, capped per token) and persists after the Lever. For a bundle registered with
   * `registerCustomAddresses`, its code is checked first and each approval is exactly the pulled amount, which the
   * Lever spends. In both cases the authorization persists after the Lever. With `nativeAmount`, the approval of the
   * wNative token still covers its whole pull: the user holds the wrapped part only once the Lever runs, and the
   * bundle pulls it back with the rest. A Safe or ERC-4337 account sends the value from its own balance, as
   * `msg.sender`, so `txOrigin` is unchanged.
   *
   * @param params.userAddress - Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself; its position is levered.
   * @param params.txOrigin - Sender of the outer onchain transaction (its `tx.origin`) when it is not `userAddress`:
   *   the owner EOA that executes a Safe transaction, or the bundler that submits an ERC-4337 UserOperation, not the
   *   wallet's signer. Fetch the quote with the same `txOrigin`. Approvals, authorization and the position
   *   stay `userAddress`'s. Defaults to `userAddress`.
   * @param params.leverageData - Unmodified result of {@link BlueActions.getLeverageData} for this user.
   * @param params.quote - Exact-output 0x quote buying the collateral, from `fetchZeroExQuote` with
   *   `kind: "lever"` (taker the bundle, txOrigin `txOrigin` or the user).
   * @param params.slippage - Slippage passed to 0x, WAD-scaled, at most 10%.
   * @param params.swapFeePct - Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap
   *   input: a multiple of `1e12`, at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Paid in the loan token on the whole
   *   `maxSwapIn` the bundle approves, and part of it. The quote must have been fetched with the same fee. Zero or
   *   omitted: no fee.
   * @param params.swapFeeRecipient - Account the swap fee is paid to; required with a positive `swapFeePct`.
   * @param params.collateralAssets - Collateral the user deposits.
   * @param params.loanAssets - Loan assets the user deposits.
   * @param params.nativeAmount - Optional native token sent as `value` and wrapped into wNative before the pulls,
   *   only when the collateral or loan token is the chain's wNative, and at most that token's pull.
   * @param params.reallocationOptions - Optional planner controls; `enabled: false` skips
   *   reallocations, and `maxPenalty` can only lower the 1% ceiling. Planning is pinned to the data block, so
   *   there is no `timestamp` option.
   * @param params.now - Current timestamp in seconds (the latest block's) for the deadline check;
   *   `getRequirements()` advances it by the device time elapsed since the handle was built. The device
   *   clock by default. Never pass the leverage data's own timestamp.
   * @returns Lazy requirements and a synchronous deep-frozen Lever transaction.
   * @throws {ChainIdMismatchError} when the client or the leverage data is on another chain, or from
   *   `getRequirements()` when the RPC reports another chain.
   * @throws {MarketIdMismatchError} when the leverage data position belongs to another market, or the
   *   market tuple does not hash to its cached id.
   * @throws {NegativeInputError} when an intent amount, `now`, `slippage`, `reallocationOptions.maxPenalty`,
   *   `capAccrualBuffer`, `allocatorCapHeadroom` or `maxWithdrawalUtilization` is negative.
   * @throws {ExpiredLeverageDeadlineError} (an `ExpiredDeadlineError`) when the Lever deadline (data block + 1 hour) has passed, at
   *   creation or in `getRequirements()`, before any allowance or authorization is requested; read a new
   *   leverage data and quote.
   * @throws {LeverageOraclePriceUnavailableError} when the leverage data has no usable market oracle price.
   * @throws {MissingContractCodeError} from `getRequirements()` when Morpho Blue has no code, or when a leverage
   *   bundle registered with `registerCustomAddresses` has none; the shipped bundle's code is not read.
   * @throws {viem.BaseError} from `getRequirements()` when the `eth_chainId`, allowance or
   *   authorization read fails.
   * @throws {AccrualPositionUserMismatchError} when the leverage data position belongs to another user.
   * @throws {InsufficientSharedLiquidityError} when the planned reallocations cannot cover the borrow.
   * @throws {LeverageInsufficientLiquidityError} when the market's liquidity plus the planned
   *   reallocations still cannot fund the borrow. A Lever that pays a penalty above `loanAssets` also flash-loans
   *   the difference from Blue, which the SDK does not check, so it can still revert onchain when Blue is short of
   *   cash.
   * @throws {LeverageOraclePriceDeviationError} when the quote's worst price is more than 15% above the market's
   *   oracle price; fetch a new quote.
   * @throws {LeverageLimitError} when the action is unsafe at current prices or outside a bound;
   *   see {@link blueLever} for each leaf.
   * @throws {LeverageReallocationError} when a planned reallocation fails the leverage guard, or when a trimmed leg breaks a vault cap and the smallest amount the caps accept moves more than the borrow (`LeverageReallocationExceedsBorrowError`) or the leg breaks a cap even at its planned amount (`LeverageReallocationOutsideCapsError`).
   * @throws {ZeroExInvalidTxOriginError} when `txOrigin` is given and is not a valid address; pass a valid one or omit
   *   it instead of fetching a new quote.
   * @throws {ZeroExQuoteError} when the quote or its calldata is unusable: fetch a new quote.
   * @throws {InvalidBigIntInputError} when an intent amount, `nativeAmount`, `slippage`, `quote.slippage`,
   *   `reallocationOptions.maxPenalty`, `allocatorCapHeadroom`, `maxWithdrawalUtilization` or `now` is not a bigint,
   *   or `capAccrualBuffer` is a value `BigInt` cannot convert, as the shared reallocation planner converts it.
   * @throws {NativeAmountOnNonWNativeAssetError} when `nativeAmount` is positive and neither market token is the
   *   chain's wNative.
   * @throws {ChainWNativeMissingError} when `nativeAmount` is positive and the chain registers no wNative.
   * @throws {InputExceedsMaxError} when an amount exceeds its bound, `nativeAmount` exceeds the wNative pull,
   *   `reallocationOptions.allocatorCapHeadroom` or
   *   `maxWithdrawalUtilization` exceeds WAD, or from `getRequirements()`
   *   when the summed pulls on a market whose loan and collateral tokens are equal exceed `uint256`.
   *   A token with an approval cap gets an approval at that cap, so a larger pull reverts onchain.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   * import {
   *   fetchZeroExQuote,
   *   leverageDeadline,
   *   morphoViemExtension,
   * } from "@morpho-org/morpho-sdk";
   * import { isBlueZeroExLeverageChain } from "@morpho-org/morpho-sdk/addresses";
   *
   * // Lever needs a ZeroExLeverageBundlesV1 registered on the chain (built in, or added with
   * // `registerCustomAddresses`); without one the leverage data read throws LeverageUnsupportedChainError.
   * if (!isBlueZeroExLeverageChain(base.id)) throw new Error("No leverage bundle is registered on Base yet.");
   *
   * const client = createPublicClient({ chain: base, transport: http() })
   *   .extend(morphoViemExtension());
   * const marketParams = markets[base.id].usdc_eth;
   * const market = client.morpho.blue(marketParams, base.id);
   * const slippage = 5_000_000_000_000_000n;
   *
   * const leverageData = await market.getLeverageData({ userAddress });
   * const quote = await fetchZeroExQuote({
   *   chainId: base.id,
   *   kind: "lever",
   *   marketParams,
   *   userAddress,
   *   amount: 2n * 10n ** 18n,
   *   slippage,
   *   deadline: leverageDeadline(leverageData), // the deadline the Lever signs
   *   apiKey,
   * });
   * const lever = market.lever({
   *   userAddress,
   *   leverageData,
   *   quote,
   *   slippage,
   *   collateralAssets: 10n ** 18n,
   *   loanAssets: 0n,
   * });
   * const batch = [...(await lever.getRequirements()), lever.buildTx()];
   * ```
   */
  lever: (
    params: {
      readonly userAddress: Address;
      readonly txOrigin?: Address;
      readonly leverageData: BlueLeverageData;
      readonly quote: ZeroExQuote;
      readonly slippage: bigint;
      readonly swapFeePct?: bigint;
      readonly swapFeeRecipient?: Address;
      readonly collateralAssets: bigint;
      readonly loanAssets: bigint;
      readonly nativeAmount?: bigint;
      readonly reallocationOptions?: Omit<
        VaultV2BluePublicAllocatorOptions,
        "timestamp"
      >;
    } & ReferenceTimestampParams,
  ) => LeverageActionOutput<BlueLeverAction>;

  /**
   * Prepares a ZeroExLeverageBundlesV1 Delever ("pay back with collateral"): sell the position's collateral through
   * 0x to repay its debt. An exact-input quote sells up to `quote.sellAmount` and repays at least its `buyAmount` minus
   * slippage; an exact-output quote repays at least its `buyAmount`, the quote's target (any swap output above it
   * repays more debt), and sells at most its `maxSellAmount`.
   *
   * The transaction is built eagerly and synchronously by {@link blueDelever}, so every guard runs when the
   * handle is created and a failing one throws instead of returning a handle. `maxLtv` is the worst fill's LTV,
   * capped at the position's LTV with its debt accrued to the deadline (data block plus one hour) at the leverage data
   * price, divided by `1 − DEFAULT_EXECUTION_LTV_BUFFER`. The cap is not the LTV the position shows now, so a position
   * already past the LLTV buffer can still delever; the build refuses when the worst fill would raise the LTV. A repay above the debt refuses with `RepayExceedsDebtError`: offer the no-swap
   * `repayWithdrawCollateral` exit instead.
   * No reallocation is involved.
   *
   * The SDK does not refuse on the quoted price: `action.args.oracleDeviation` reports the worst fill's deviation
   * from the oracle; show it and `maxCollateralToSell` before the user signs.
   *
   * Delever pulls no token from the user. `getRequirements()` returns the Morpho authorization of the bundle
   * when missing; it persists after the Delever.
   *
   * @param params.userAddress - Wallet that owns the position and calls the bundle (`msg.sender`), such as the smart account itself; must own `leverageData.position`.
   * @param params.txOrigin - Sender of the outer onchain transaction (its `tx.origin`) when it is not `userAddress`:
   *   the owner EOA that executes a Safe transaction, or the bundler that submits an ERC-4337 UserOperation, not the
   *   wallet's signer. Fetch the quote with the same `txOrigin`. Approvals, authorization and the position
   *   stay `userAddress`'s. Defaults to `userAddress`.
   * @param params.leverageData - Unmodified result of {@link BlueActions.getLeverageData} for this market and chain.
   * @param params.quote - 0x quote from `fetchZeroExQuote`: exact input with kind `delever`, or exact output with
   *   kind `deleverExactOutput`.
   * @param params.slippage - Slippage passed to 0x, WAD-scaled, at most 10%.
   * @param params.swapFeePct - Optional integrator fee 0x takes inside the swap, as a WAD-scaled share of the swap
   *   input: a multiple of `1e12`, at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Paid in the collateral token on the whole
   *   `maxCollateralToSell` the bundle approves, and part of it. The quote must have been fetched with the same fee. Zero or
   *   omitted: no fee.
   * @param params.swapFeeRecipient - Account the swap fee is paid to; required with a positive `swapFeePct`.
   * @param params.now - Current timestamp in seconds (the latest block's) for the deadline check;
   *   `getRequirements()` advances it by the device time elapsed since the handle was built. The device
   *   clock by default. Never pass the leverage data's own timestamp.
   * @returns Lazy requirement resolution and the synchronous deep-frozen transaction.
   * @throws {ChainIdMismatchError} when the client or the leverage data targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {MarketIdMismatchError} when the leverage data market or the leverage data position is for another market,
   *   or the position's market tuple does not hash to its cached id or names another market.
   * @throws {InvalidBigIntInputError} when `slippage`, `quote.slippage` or a supplied `now` is not a bigint.
   * @throws {NegativeInputError} when `now` or `slippage` is negative.
   * @throws {ExpiredLeverageDeadlineError} (an `ExpiredDeadlineError`) when the leverage data is more than one hour
   *   old, at creation or in `getRequirements()`: read the leverage data again, fetch a new quote and rebuild.
   * @throws {AccrualPositionUserMismatchError} when the leverage data position belongs to another user.
   * @throws {LeverageOraclePriceUnavailableError} when the leverage data has no usable market oracle price.
   * @throws {ZeroExQuoteRequiredError} when no quote is given.
   * @throws {LeverageQuoteSlippageMismatchError} when the quote was fetched with another slippage than `slippage`.
   * @throws {ZeroExQuoteMinBuyAmountBelowSlippageError} when an exact-input quote's `minBuyAmount` is zero or below its
   *   `buyAmount` less `slippage`, rounded down to whole parts per million: fetch a new quote with `slippage`.
   * @throws {RepayExceedsDebtError} when the repay floor exceeds the debt; offer the no-swap
   *   `repayWithdrawCollateral` exit instead.
   * @throws {LeverageLimitError} when the quote, slippage or worst-fill LTV fails a limit
   *   (see {@link blueDelever}).
   * @throws {ZeroExInvalidTxOriginError} when `txOrigin` is given and is not a valid address; pass a valid one or omit
   *   it instead of fetching a new quote.
   * @throws {ZeroExQuoteError} when the quote's calldata does not match the Delever (see `validateZeroExQuote`).
   * @throws {MissingContractCodeError} from `getRequirements()` when Morpho Blue has no code, or when a leverage
   *   bundle registered with `registerCustomAddresses` has none; the shipped bundle's code is not read.
   * @throws {viem.BaseError} from `getRequirements()` when the `eth_chainId` or authorization read fails.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { type Address, createPublicClient, http } from "viem";
   * import { base } from "viem/chains";
   * import {
   *   fetchZeroExQuote,
   *   leverageDeadline,
   *   morphoViemExtension,
   * } from "@morpho-org/morpho-sdk";
   * import { isBlueZeroExLeverageChain } from "@morpho-org/morpho-sdk/addresses";
   *
   * // Delever needs a ZeroExLeverageBundlesV1 registered on the chain; without one the leverage data read
   * // throws LeverageUnsupportedChainError.
   * if (!isBlueZeroExLeverageChain(8453)) throw new Error("No leverage bundle is registered on Base yet.");
   * declare const userAddress: Address; // owner of the position to delever
   * const marketParams = markets[base.id].usdc_eth;
   * const client = createPublicClient({ chain: base, transport: http() });
   * const market = client.extend(morphoViemExtension()).morpho.blue(marketParams, 8453);
   * const leverageData = await market.getLeverageData({ userAddress });
   * const quote = await fetchZeroExQuote({
   *   chainId: 8453,
   *   kind: "delever",
   *   marketParams,
   *   userAddress,
   *   amount: 10n ** 17n,
   *   slippage: 5_000_000_000_000_000n,
   *   deadline: leverageDeadline(leverageData), // the deadline the Delever signs
   *   apiKey: process.env.ZEROEX_API_KEY!,
   * });
   * const action = market.delever({
   *   userAddress,
   *   leverageData,
   *   quote,
   *   slippage: 5_000_000_000_000_000n,
   *   now: (await client.getBlock()).timestamp,
   * });
   * // Collect the requirements right away; to send them later, read the leverage data and quote again and rebuild.
   * const calls = [...(await action.getRequirements()), action.buildTx()];
   * ```
   */
  delever: (
    params: {
      readonly userAddress: Address;
      readonly txOrigin?: Address;
      readonly leverageData: BlueLeverageData;
      readonly quote: ZeroExQuote;
      readonly slippage: bigint;
      readonly swapFeePct?: bigint;
      readonly swapFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) => LeverageActionOutput<BlueDeleverAction>;

  /**
   * Prepares a direct BlueBundlesV1 collateral supply.
   *
   * This is the single-operation form of {@link BlueActions.supplyCollateralBorrow}; it supplies
   * `collateralAssets` and fixes the inactive borrow leg to zero. Token requirements target
   * BlueBundlesV1 unless the collateral is funded exclusively with the chain's native asset.
   *
   * @param params.userAddress - User funding and receiving the collateral position.
   * @param params.collateralAssets - Gross collateral assets supplied, in collateral token base units.
   * @param params.nativeAmount - Optional full native funding in wei, equal to `collateralAssets`.
   * @param params.deadline - Final call deadline in Unix seconds.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy token prerequisite resolution and a synchronous deep-frozen transaction.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {ExpiredDeadlineError} when the deadline is stale.
   * @throws {NonPositiveInputError} when `collateralAssets` is not positive.
   * @throws {NegativeInputError} when collateral, native funding, or the referral fee is negative.
   * @throws {NativeFundingAmountMismatchError} when native funding is partial or mixed.
   * @throws {ChainWNativeMissingError} when native funding is requested without registered wNative.
   * @throws {NativeAmountOnNonWNativeAssetError} when native funding targets another token.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple token signatures are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when an unsupported signature is supplied.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when the signed owner differs from `userAddress`.
   * @throws {DepositAssetMismatchError} from `buildTx()` when the signed asset differs from the collateral token.
   * @throws {DepositAmountMismatchError} from `buildTx()` when the signed amount differs from `collateralAssets`.
   * @throws {DepositSpenderMismatchError} from `buildTx()` when the signed spender is not BlueBundlesV1.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when a signature cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {UnknownTokenError} from `getRequirements()` when the funded token's `decimals()` is unusable.
   * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when an allowance, nonce, or token metadata
   *   read or `eth_chainId` request fails.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const action = market.supplyCollateral({
   *   userAddress: zeroAddress,
   *   collateralAssets: 10n ** 18n,
   *   deadline: 1_900_000_000n,
   * });
   * const requirements = await action.getRequirements();
   * const tx = action.buildTx();
   * ```
   */
  supplyCollateral: (
    params: {
      readonly userAddress: Address;
      readonly collateralAssets: bigint;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) => ActionOutput<
    BlueSupplyCollateralAction,
    readonly RequirementSignature[],
    BlueTokenRequirementsParams
  >;

  /**
   * Prepares a direct BlueBundlesV1 loan-asset supply.
   *
   * `getRequirements()` first checks that BlueBundlesV1 and Blue hold code, then
   * reads the loan-token allowance and selected ERC-2612 nonce state. Direct approvals and
   * ERC-2612 name BlueBundlesV1 as spender. Native
   * funding is exclusive and skips token requirements (the code check still runs).
   * The referral fee is deducted from the gross `assets` supplied. This route exposes no
   * share-price bound or `slippageTolerance`.
   *
   * @param params.userAddress - User funding and receiving the supply position.
   * @param params.marketData - Snapshot of this market from `getMarketData()` (or `fetchMarket` in
   *   `@morpho-org/blue-sdk-viem`), checked only for `MarketIdMismatchError`. To check the dead-deposit
   *   rule, call `validateBlueMarketDeadShares` on the snapshot yourself before building.
   * @param params.assets - Gross loan-token assets funded before the referral fee, in loan token base units.
   * @param params.nativeAmount - Optional full native funding in wei; must equal `assets` and requires wNative.
   * @param params.deadline - Final call deadline in Unix seconds.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy prerequisite resolution and a synchronous deep-frozen transaction builder.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {ExpiredDeadlineError} when the deadline is not in the future at creation or requirement resolution.
   * @throws {NonPositiveInputError} when `assets` is not positive.
   * @throws {NegativeInputError} when native funding or the referral fee is negative.
   * @throws {NativeFundingAmountMismatchError} when native funding is partial or mixed.
   * @throws {ChainWNativeMissingError} when native funding is requested on a chain without wNative.
   * @throws {NativeAmountOnNonWNativeAssetError} when native funding targets another token.
   * @throws {InputExceedsMaxError} when `assets` or `deadline` exceeds `uint256`.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple token signatures are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when the route cannot consume a supplied signature.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when the signed owner differs from `userAddress`.
   * @throws {DepositAssetMismatchError} from `buildTx()` when the signed asset differs from the loan token.
   * @throws {DepositAmountMismatchError} from `buildTx()` when the signed amount differs from `assets`.
   * @throws {DepositSpenderMismatchError} from `buildTx()` when the signed spender is not BlueBundlesV1.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when a signature cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {MarketIdMismatchError} when `marketData` belongs to another market.
   * @throws {UnknownTokenError} from `getRequirements()` when the funded token's `decimals()` is unusable.
   * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when a required allowance, nonce, or token
   *   metadata read or `eth_chainId` request fails.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const userAddress = zeroAddress;
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const action = market.supply({
   *   userAddress,
   *   marketData: await market.getMarketData(),
   *   assets: 1_000_000n,
   *   now: (await client.getBlock()).timestamp,
   *   deadline: (await client.getBlock()).timestamp + 3_600n,
   * });
   * const requirements = await action.getRequirements();
   * const tx = action.buildTx();
   * // tx satisfies Readonly<Transaction<BlueSupplyAction>>
   * ```
   */
  supply: {
    (
      params: {
        readonly userAddress: Address;
        readonly marketData: Market;
        readonly assets: bigint;
        readonly nativeAmount?: bigint;
        readonly deadline: bigint;
        readonly referralFeePct?: bigint;
        readonly referralFeeRecipient?: Address;
      } & ReferenceTimestampParams,
    ): ActionOutput<
      BlueSupplyAction,
      readonly RequirementSignature[],
      BlueTokenRequirementsParams
    >;
    /**
     * @deprecated Pass `marketData` from `getMarketData()`; the snapshot-free overload is removed in the next major.
     */
    (
      params: {
        readonly userAddress: Address;
        readonly assets: bigint;
        readonly nativeAmount?: bigint;
        readonly deadline: bigint;
        readonly referralFeePct?: bigint;
        readonly referralFeeRecipient?: Address;
      } & ReferenceTimestampParams,
    ): ActionOutput<
      BlueSupplyAction,
      readonly RequirementSignature[],
      BlueTokenRequirementsParams
    >;
  };

  /**
   * Prepares a direct BlueBundlesV1 loan-asset withdrawal by assets or shares.
   *
   * `getRequirements()` reads Morpho authorization state for BlueBundlesV1. Optional reallocations
   * are Vault V2-only; their penalties and the referral fee reduce withdrawal proceeds. Shares
   * mode has neither a saturated full-close sentinel nor an onchain minimum-assets guarantee.
   * This route exposes no share-price bound or `slippageTolerance`.
   *
   * @param params.userAddress - User whose supply position is withdrawn.
   * @param params.positionData - Pre-fetched position used for ownership and balance validation.
   * @param params.assets - Exact assets withdrawn, exclusive with `shares`.
   * @param params.shares - Exact shares burned, exclusive with `assets`.
   * @param params.reallocations - Optional Vault V2 reallocations executed before withdrawal.
   * @param params.maxPenalty - Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost.
   * @param params.deadline - Final call deadline in Unix seconds.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy authorization resolution and a synchronous deep-frozen transaction builder.
   * @throws {InvalidBigIntInputError} when a supplied maxPenalty is not a bigint.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {ExpiredDeadlineError} when the deadline is stale.
   * @throws {MissingAccrualPositionError} when no position snapshot is provided at runtime.
   * @throws {MarketIdMismatchError} when `positionData` belongs to another market, or a
   *   reallocation source market's `id` does not hash from its tuple fields.
   * @throws {AccrualPositionUserMismatchError} when `positionData` belongs to another user.
   * @throws {NegativeInputError} when an amount, referral fee, or reallocation penalty is negative.
   *   Also thrown when maxPenalty is negative.
   * @throws {NonPositiveInputError} when no withdrawal mode or positive reallocation amount is provided.
   * @throws {MutuallyExclusiveWithdrawAmountsError} when assets and shares are both nonzero.
   * @throws {WithdrawExceedsSupplyError} when assets exceed the supplied balance.
   * @throws {WithdrawSharesExceedSupplyError} when shares exceed the owned balance.
   * @throws {InputExceedsMaxError} when a fee or reallocation exceeds its ABI bound.
   *   Also thrown when maxPenalty exceeds WAD or a reallocation penalty exceeds maxPenalty.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {InvalidReallocationAddressError} when a vault or adapter address is malformed.
   * @throws {InvalidVaultV2BlueReallocationShapeError} when a reallocation entry is not a valid Vault V2 reallocation.
   * @throws {InvalidReallocationSourceTypeError} when a reallocation source is malformed.
   * @throws {InconsistentReallocationPenaltyError} when one vault uses different penalties.
   * @throws {ReallocationWithdrawalOnTargetMarketError} when a source is the target market.
   * @throws {ReallocationLoanTokenMismatchError} when a source uses another loan token.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple authorization signatures are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when a non-authorization signature is supplied.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when the signed owner differs from `userAddress`.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when authorization cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when an authorization read or
   *   `eth_chainId` request fails.
   * @example
   * ```ts
   * import { AccrualPosition } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const userAddress = zeroAddress;
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const positionData = new AccrualPosition(
   *   { user: userAddress, supplyShares: 1n, borrowShares: 0n, collateral: 0n },
   *   await market.getMarketData(),
   * );
   * const action = market.withdraw({
   *   userAddress,
   *   positionData,
   *   shares: 1n,
   *   now: (await client.getBlock()).timestamp,
   *   deadline: (await client.getBlock()).timestamp + 3_600n,
   * });
   * const requirements = await action.getRequirements();
   * const tx = action.buildTx();
   * // tx satisfies Readonly<Transaction<BlueWithdrawAction>>
   * ```
   */
  withdraw: (
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly reallocations?: Iterable<VaultV2BlueReallocation>;
      /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost. */
      readonly maxPenalty?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams &
      AssetsOrSharesArgs,
  ) => ActionOutput<
    BlueWithdrawAction,
    readonly RequirementSignature[],
    undefined
  >;

  /**
   * Prepares a direct Morpho Blue withdrawal of a BlueBuyCallback's whole supply position to its
   * owner.
   *
   * A BlueBuyCallback parks a maker's Midnight buy-offer funds as Blue supply owned by the
   * callback. After the offer is cancelled or expires, its owner recovers them with
   * `withdraw(marketParams, 0, supplyShares, callbackAddress, userAddress)` sent straight to Morpho
   * Blue: BlueBundlesV1 cannot act for the callback. The callback's constructor authorizes its
   * owner on Blue, so no requirement is returned.
   *
   * The handle checks the snapshot synchronously: it must be the callback's position on this
   * market, hold supply shares, and the market's liquidity must cover their assets.
   * `getRequirements()` then reads the chain and throws unless the registered
   * `midnightBlueBuyCallbackFactory` created the callback, its `OWNER()` is `userAddress`, and Blue
   * still authorizes `userAddress` for the callback. Await it before submitting the transaction.
   *
   * @param params.userAddress - Callback owner, who sends the transaction and receives the assets.
   * @param params.callbackAddress - BlueBuyCallback whose supply position is withdrawn.
   * @param params.positionData - Fresh snapshot of the callback's position on this market, for
   *   example from `getPositionData(callbackAddress)`. Every supply share in it is withdrawn.
   * @returns Lazy owner and authorization checks with no requirements, and a synchronous
   *   deep-frozen transaction targeting Morpho Blue.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {viem.InvalidAddressError} when `callbackAddress` is malformed.
   * @throws {MissingAccrualPositionError} when no position snapshot is provided.
   * @throws {MarketIdMismatchError} when `positionData` belongs to another market.
   * @throws {AccrualPositionUserMismatchError} when `positionData` belongs to another account than
   *   `callbackAddress`.
   * @throws {EmptyBlueSupplyPositionError} when the callback holds no supply shares.
   * @throws {InsufficientBlueLiquidityError} when the position's assets exceed market liquidity.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when Morpho Blue or `midnightBlueBuyCallbackFactory` is not
   *   registered.
   * @throws {MissingContractCodeError} from `getRequirements()` when Morpho Blue or the factory has
   *   no code at its registered address.
   * @throws {NotBlueBuyCallbackError} from `getRequirements()` when the factory did not create
   *   `callbackAddress`.
   * @throws {BlueBuyCallbackOwnerMismatchError} from `getRequirements()` when the callback's
   *   `OWNER()` is not `userAddress`.
   * @throws {BlueBuyCallbackUnauthorizedError} from `getRequirements()` when Blue does not
   *   authorize `userAddress` for the callback.
   * @throws {viem.BaseError} from `getRequirements()` when a read fails.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const userAddress = zeroAddress;
   * const callbackAddress = zeroAddress;
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const action = market.withdrawBuyCallback({
   *   userAddress,
   *   callbackAddress,
   *   positionData: await market.getPositionData(callbackAddress),
   * });
   * await action.getRequirements(); // throws unless userAddress owns the callback
   * const tx = action.buildTx();
   * // tx satisfies Readonly<Transaction<BlueWithdrawBuyCallbackAction>>
   * ```
   */
  withdrawBuyCallback: (
    params: {
      readonly userAddress: Address;
      readonly callbackAddress: Address;
      readonly positionData: AccrualPosition;
    } & ReferenceTimestampParams,
  ) => ActionOutput<BlueWithdrawBuyCallbackAction, undefined, undefined>;

  /**
   * Prepares a direct BlueBundlesV1 loan-asset borrow.
   *
   * This is the single-operation form of {@link BlueActions.supplyCollateralBorrow}; it borrows
   * `borrowAssets` and fixes the inactive collateral-supply leg to zero. The pre-fetched position
   * is forward-accrued for the buffered LLTV check.
   *
   * @param params.userAddress - User whose debt position changes.
   * @param params.borrowAssets - Gross loan assets borrowed before penalties and referral fees, in loan token base units.
   * @param params.positionData - Pre-fetched position used for the health check.
   * @param params.reallocations - Optional Vault V2 reallocations before borrowing.
   * @param params.maxPenalty - Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost.
   * @param params.deadline - Final call deadline in Unix seconds.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy Blue authorization resolution and a synchronous deep-frozen transaction.
   * @throws {InvalidBigIntInputError} when a supplied maxPenalty is not a bigint.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {UnsupportedBlueMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @throws {ExpiredDeadlineError} when the deadline is stale.
   * @throws {MissingAccrualPositionError} when no position snapshot is provided.
   * @throws {MarketIdMismatchError} when `positionData` belongs to another market, or a
   *   reallocation source market's `id` does not hash from its tuple fields.
   * @throws {AccrualPositionUserMismatchError} when `positionData` belongs to another user.
   * @throws {MissingMarketPriceError} when the health check has no oracle price.
   * @throws {BorrowExceedsSafeLtvError} when the resulting position exceeds buffered LLTV.
   * @throws {NonPositiveInputError} when `borrowAssets` is not positive.
   * @throws {NegativeInputError} when the borrow, fee, or a reallocation value is negative.
   *   Also thrown when maxPenalty is negative.
   * @throws {InputExceedsMaxError} when a fee, penalty, or reallocation exceeds its bound.
   *   Also thrown when maxPenalty exceeds WAD or a reallocation penalty exceeds maxPenalty.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {InvalidReallocationAddressError} when a vault or adapter address is malformed.
   * @throws {InvalidVaultV2BlueReallocationShapeError} when a reallocation entry is not a valid Vault V2 reallocation.
   * @throws {InvalidReallocationSourceTypeError} when a reallocation source is malformed.
   * @throws {InconsistentReallocationPenaltyError} when one vault uses different penalties.
   * @throws {ReallocationWithdrawalOnTargetMarketError} when a source is the target market.
   * @throws {ReallocationLoanTokenMismatchError} when a source uses another loan token.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple authorization signatures are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when a token signature is supplied.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when the signed owner differs from `userAddress`.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when authorization cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when an authorization read or
   *   `eth_chainId` request fails.
   * @example
   * ```ts
   * import { AccrualPosition } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const userAddress = zeroAddress;
   * const positionData = new AccrualPosition(
   *   { user: userAddress, supplyShares: 0n, borrowShares: 0n, collateral: 10n ** 18n },
   *   await market.getMarketData(),
   * );
   * const action = market.borrow({
   *   userAddress,
   *   borrowAssets: 1_000_000n,
   *   positionData,
   *   deadline: 1_900_000_000n,
   * });
   * const requirements = await action.getRequirements();
   * const tx = action.buildTx();
   * ```
   */
  borrow: (
    params: {
      readonly userAddress: Address;
      readonly borrowAssets: bigint;
      readonly positionData: AccrualPosition;
      readonly reallocations?: Iterable<VaultV2BlueReallocation>;
      /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost. */
      readonly maxPenalty?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) => ActionOutput<
    BlueBorrowAction,
    readonly RequirementSignature[],
    undefined
  >;

  /**
   * Prepares a direct BlueBundlesV1 loan-asset repayment.
   *
   * This is the single-operation form of {@link BlueActions.repayWithdrawCollateral}; it repays
   * exact assets or shares and fixes the inactive collateral-withdrawal leg to zero. A saturated
   * `repayShares = maxUint256` closes the live debt using a bounded, refundable funding cap.
   *
   * @param params.userAddress - User whose debt position changes.
   * @param params.positionData - Pre-fetched position used to validate and quote repayment.
   * @param params.repayAssets - Exact loan assets repaid in loan token base units, exclusive with `repayShares`.
   * @param params.repayShares - Exact shares, or `maxUint256` for a full repay.
   * @param params.nativeAmount - Optional full native funding in wei, equal to the derived repayment cap.
   * @param params.deadline - Final call deadline in Unix seconds.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy token prerequisite resolution and a synchronous deep-frozen transaction.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {UnsupportedBlueMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @throws {ExpiredDeadlineError} when the deadline is stale.
   * @throws {MissingAccrualPositionError} when no position snapshot is provided.
   * @throws {MarketIdMismatchError} when `positionData` belongs to another market.
   * @throws {AccrualPositionUserMismatchError} when `positionData` belongs to another user.
   * @throws {NegativeInputError} when an amount, native funding, or referral fee is negative.
   * @throws {NonPositiveInputError} when no positive repayment is provided.
   * @throws {MutuallyExclusiveRepayAmountsError} when assets and shares are both nonzero.
   * @throws {RepayExceedsDebtError} when an exact asset repay exceeds current debt.
   * @throws {RepaySharesExceedDebtError} when non-saturated shares exceed current debt shares.
   * @throws {InputExceedsMaxError} when a fee is out of bounds or a share quote deadline is too far away.
   * @throws {MaxRepayAssetsBelowRepayAssetsError} when a signed share cap no longer covers the fresh quote.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {NativeFundingAmountMismatchError} when native funding is partial or mixed.
   * @throws {ChainWNativeMissingError} when native funding is requested on a chain without wNative.
   * @throws {NativeAmountOnNonWNativeAssetError} when native funding targets another token.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple token signatures are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when an authorization signature is supplied.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when the signed owner differs from `userAddress`.
   * @throws {DepositAssetMismatchError} from `buildTx()` when the signed asset differs from the loan token.
   * @throws {DepositAmountMismatchError} from `buildTx()` when the signed amount differs from the derived funding cap.
   * @throws {DepositSpenderMismatchError} from `buildTx()` when the signed spender is not BlueBundlesV1.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when a signature cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {UnknownTokenError} from `getRequirements()` when the funded token's `decimals()` is unusable.
   * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when an allowance, nonce, token metadata,
   *   or `eth_chainId` read fails.
   * @example
   * ```ts
   * import { AccrualPosition } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, maxUint256, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const userAddress = zeroAddress;
   * const positionData = new AccrualPosition(
   *   { user: userAddress, supplyShares: 0n, borrowShares: 1n, collateral: 10n ** 18n },
   *   await market.getMarketData(),
   * );
   * const action = market.repay({
   *   userAddress,
   *   positionData,
   *   repayShares: maxUint256,
   *   deadline: 1_900_000_000n,
   * });
   * const requirements = await action.getRequirements();
   * const tx = action.buildTx();
   * ```
   */
  repay: (
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams &
      (
        | { readonly repayAssets: bigint; readonly repayShares?: never }
        | { readonly repayShares: bigint; readonly repayAssets?: never }
      ),
  ) => ActionOutput<
    BlueRepayAction,
    readonly RequirementSignature[],
    BlueTokenRequirementsParams
  >;

  /**
   * Prepares a direct BlueBundlesV1 collateral withdrawal.
   *
   * This is the single-operation form of {@link BlueActions.repayWithdrawCollateral}; it withdraws
   * `collateralAssets` and fixes both inactive repayment fields to zero. The pre-fetched position
   * is forward-accrued before applying the buffered LLTV health check.
   *
   * @param params.userAddress - User whose collateral position changes.
   * @param params.positionData - Pre-fetched position used for balance and health validation.
   * @param params.collateralAssets - Collateral assets withdrawn, in collateral token base units.
   * @param params.deadline - Final call deadline in Unix seconds.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy Blue authorization resolution and a synchronous deep-frozen transaction.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {UnsupportedBlueMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @throws {ExpiredDeadlineError} when the deadline is stale.
   * @throws {MissingAccrualPositionError} when no position snapshot is provided.
   * @throws {MarketIdMismatchError} when `positionData` belongs to another market.
   * @throws {AccrualPositionUserMismatchError} when `positionData` belongs to another user.
   * @throws {WithdrawExceedsCollateralError} when the withdrawal exceeds the position collateral.
   * @throws {MissingMarketPriceError} when the health check has no oracle price.
   * @throws {WithdrawMakesPositionUnhealthyError} when the result exceeds buffered LLTV.
   * @throws {NonPositiveInputError} when `collateralAssets` is not positive.
   * @throws {NegativeInputError} when collateral or the referral fee is negative.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple authorization signatures are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when a token signature is supplied.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when the signed owner differs from `userAddress`.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when authorization cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when an authorization read or
   *   `eth_chainId` request fails.
   * @example
   * ```ts
   * import { AccrualPosition } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const userAddress = zeroAddress;
   * const positionData = new AccrualPosition(
   *   { user: userAddress, supplyShares: 0n, borrowShares: 0n, collateral: 10n ** 18n },
   *   await market.getMarketData(),
   * );
   * const action = market.withdrawCollateral({
   *   userAddress,
   *   positionData,
   *   collateralAssets: 10n ** 17n,
   *   deadline: 1_900_000_000n,
   * });
   * const requirements = await action.getRequirements();
   * const tx = action.buildTx();
   * ```
   */
  withdrawCollateral: (
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly collateralAssets: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) => ActionOutput<
    BlueWithdrawCollateralAction,
    readonly RequirementSignature[],
    undefined
  >;

  /**
   * Prepares a direct BlueBundlesV1 repay, collateral withdrawal, or atomic combination.
   *
   * Repayment accepts exact assets or shares. `repayShares = maxUint256` requests the contract's
   * saturated full close; the entity derives `maxRepayAssets` from debt projected through the
   * requested deadline plus the referral fee, and the contract refunds unused funding. A
   * previously signed share-mode cap remains valid when it still covers the fresh derived minimum.
   * Full-repay requirements use unlimited classic approvals while the transaction remains bounded
   * by the derived `maxRepayAssets` cap.
   * Share-mode deadlines cannot exceed the two-hour quote horizon. Blue authorization is required
   * only for collateral withdrawal. Pure repay uses `maxLtv = maxUint256`; withdrawals use buffered
   * LLTV. No share-price or `slippageTolerance` input exists.
   *
   * @param params.userAddress - User whose debt and collateral position changes.
   * @param params.positionData - Pre-fetched position used for repayment and health validation.
   * @param params.repayAssets - Exact loan assets repaid in loan token base units, exclusive with `repayShares`.
   * @param params.repayShares - Exact shares, or `maxUint256` for full repay.
   * @param params.collateralAssets - Collateral withdrawn, in collateral token base units, or zero for pure repay.
   * @param params.nativeAmount - Optional full native funding in wei; must equal derived `maxRepayAssets`.
   * @param params.deadline - Final call deadline in Unix seconds; share mode is limited to the two-hour funding quote horizon.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy funding/authorization resolution and a synchronous deep-frozen transaction builder.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {UnsupportedBlueMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @throws {MissingAccrualPositionError} when no position snapshot is provided at runtime.
   * @throws {MarketIdMismatchError} when `positionData` belongs to another market.
   * @throws {AccrualPositionUserMismatchError} when `positionData` belongs to another user.
   * @throws {NegativeInputError} when an amount, native funding, or referral fee is negative.
   * @throws {NonPositiveInputError} when no operation leg is provided.
   * @throws {MutuallyExclusiveRepayAmountsError} when assets and shares are both nonzero.
   * @throws {RepayExceedsDebtError} when an exact asset repay exceeds current debt.
   * @throws {RepaySharesExceedDebtError} when non-saturated shares exceed current debt shares.
   * @throws {WithdrawExceedsCollateralError} when collateral withdrawal exceeds the position.
   * @throws {MissingMarketPriceError} when withdrawal health cannot be validated without an oracle price.
   * @throws {WithdrawMakesPositionUnhealthyError} when the post-repay withdrawal exceeds buffered LLTV.
   * @throws {ExpiredDeadlineError} when the deadline is stale.
   * @throws {InputExceedsMaxError} when a share-mode deadline exceeds the funding quote horizon.
   * @throws {MaxRepayAssetsBelowRepayAssetsError} from `buildTx()` when a previously signed share-mode cap no longer covers the fresh derived minimum.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {NativeFundingAmountMismatchError} when native funding is partial or mixed.
   * @throws {ChainWNativeMissingError} when native funding is requested on a chain without wNative.
   * @throws {NativeAmountOnNonWNativeAssetError} when native funding targets another token.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple signatures of one kind are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when an inactive leg cannot consume a supplied signature.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when a signed owner differs from `userAddress`.
   * @throws {DepositAssetMismatchError} from `buildTx()` when the signed asset differs from the loan token.
   * @throws {DepositAmountMismatchError} from `buildTx()` when the signed amount differs from the derived funding cap.
   * @throws {DepositSpenderMismatchError} from `buildTx()` when the signed spender is not BlueBundlesV1.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when a signature cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {UnknownTokenError} from `getRequirements()` when the funded token's `decimals()` is unusable.
   * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when a required allowance, nonce, token
   *   metadata, authorization, or `eth_chainId` read fails.
   * @example
   * ```ts
   * import { AccrualPosition } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, maxUint256, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const userAddress = zeroAddress;
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const positionData = new AccrualPosition(
   *   { user: userAddress, supplyShares: 0n, borrowShares: 1n, collateral: 100_000_000n },
   *   await market.getMarketData(),
   * );
   * const action = market.repayWithdrawCollateral({
   *   userAddress,
   *   positionData,
   *   repayShares: maxUint256,
   *   collateralAssets: 1n,
   *   now: (await client.getBlock()).timestamp,
   *   deadline: (await client.getBlock()).timestamp + 3_600n,
   * });
   * const requirements = await action.getRequirements(); // Satisfy these first.
   * const tx = action.buildTx(); // For a client configured with supportSignature: false.
   * // tx satisfies Readonly<Transaction<BlueRepayWithdrawCollateralAction>>
   * ```
   */
  repayWithdrawCollateral: (
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly collateralAssets: bigint;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams &
      (
        | { readonly repayAssets: bigint; readonly repayShares?: never }
        | { readonly repayShares: bigint; readonly repayAssets?: never }
        | { readonly repayAssets?: undefined; readonly repayShares?: undefined }
      ),
  ) => ActionOutput<
    BlueRepayWithdrawCollateralAction,
    readonly RequirementSignature[],
    BlueTokenRequirementsParams
  >;

  /**
   * Prepares a direct BlueBundlesV1 collateral supply, borrow, or atomic combination.
   *
   * At least one leg must be positive. A borrow requires `positionData` and Blue authorization;
   * collateral funding requires token approval/signature unless it is exclusively native. Vault V2
   * reallocations are accepted only with a borrow. Penalties and referral fees reduce borrow
   * proceeds. The entity uses `maxUint256` for a pure collateral supply and buffered LLTV otherwise.
   * No share-price or `slippageTolerance` input exists.
   *
   * @param params.userAddress - User whose collateral and debt position changes.
   * @param params.collateralAssets - Gross collateral supplied, in collateral token base units, or zero for pure borrow.
   * @param params.borrowAssets - Loan assets borrowed, in loan token base units, or zero for pure collateral supply.
   * @param params.positionData - Pre-fetched position; required when `borrowAssets` is positive.
   * @param params.nativeAmount - Optional full native collateral funding in wei; must equal `collateralAssets`.
   * @param params.reallocations - Optional Vault V2 reallocations; valid only for a borrow.
   * @param params.maxPenalty - Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost.
   * @param params.deadline - Final call deadline in Unix seconds.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy funding/authorization resolution and a synchronous deep-frozen transaction builder.
   * @throws {InvalidBigIntInputError} when a supplied maxPenalty is not a bigint.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {UnsupportedBlueMarketIrmError} when positive debt requires an unsupported IRM projection.
   * @throws {MissingAccrualPositionError} when a borrow has no position snapshot.
   * @throws {MarketIdMismatchError} when `positionData` belongs to another market, or a
   *   reallocation source market's `id` does not hash from its tuple fields.
   * @throws {AccrualPositionUserMismatchError} when `positionData` belongs to another user.
   * @throws {MissingMarketPriceError} when a borrow cannot be validated without an oracle price.
   * @throws {BorrowExceedsSafeLtvError} when the resulting debt exceeds buffered LLTV.
   * @throws {ReallocationsRequireBorrowError} when reallocations accompany no borrow.
   * @throws {ExpiredDeadlineError} when the deadline is stale.
   * @throws {NegativeInputError} when an amount, native funding, referral fee, or reallocation penalty is negative.
   *   Also thrown when maxPenalty is negative.
   * @throws {NonPositiveInputError} when both legs or a reallocation amount is not positive.
   * @throws {NativeFundingAmountMismatchError} when native funding is partial or mixed.
   * @throws {ChainWNativeMissingError} when native funding is requested on a chain without wNative.
   * @throws {NativeAmountOnNonWNativeAssetError} when native funding targets another token.
   * @throws {InputExceedsMaxError} when a fee or reallocation exceeds its ABI bound.
   *   Also thrown when maxPenalty exceeds WAD or a reallocation penalty exceeds maxPenalty.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {InvalidReallocationAddressError} when a vault or adapter address is malformed.
   * @throws {InvalidVaultV2BlueReallocationShapeError} when a reallocation entry is not a valid Vault V2 reallocation.
   * @throws {InvalidReallocationSourceTypeError} when a reallocation source is malformed.
   * @throws {InconsistentReallocationPenaltyError} when one vault uses different penalties.
   * @throws {ReallocationWithdrawalOnTargetMarketError} when a source is the target market.
   * @throws {ReallocationLoanTokenMismatchError} when a source uses another loan token.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple signatures of one kind are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when an inactive leg cannot consume a supplied signature.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when a signed owner differs from `userAddress`.
   * @throws {DepositAssetMismatchError} from `buildTx()` when the signed asset differs from the collateral token.
   * @throws {DepositAmountMismatchError} from `buildTx()` when the signed amount differs from `collateralAssets`.
   * @throws {DepositSpenderMismatchError} from `buildTx()` when the signed spender is not BlueBundlesV1.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when a signature cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {UnknownTokenError} from `getRequirements()` when the funded token's `decimals()` is unusable.
   * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when a required allowance, nonce, token
   *   metadata, authorization, or `eth_chainId` read fails.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const userAddress = zeroAddress;
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const positionData = await market.getPositionData(userAddress);
   * const action = market.supplyCollateralBorrow({
   *   userAddress,
   *   positionData,
   *   collateralAssets: 100_000_000n,
   *   borrowAssets: 1_000_000n,
   *   now: (await client.getBlock()).timestamp,
   *   deadline: (await client.getBlock()).timestamp + 3_600n,
   * });
   * const requirements = await action.getRequirements(); // Satisfy these first.
   * const tx = action.buildTx(); // For a client configured with supportSignature: false.
   * // tx satisfies Readonly<Transaction<BlueSupplyCollateralBorrowAction>>
   * ```
   */
  supplyCollateralBorrow: (
    params: {
      readonly userAddress: Address;
      readonly collateralAssets: bigint;
      readonly borrowAssets: bigint;
      readonly positionData?: AccrualPosition;
      readonly nativeAmount?: bigint;
      readonly reallocations?: Iterable<VaultV2BlueReallocation>;
      /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost. */
      readonly maxPenalty?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) => ActionOutput<
    BlueSupplyCollateralBorrowAction,
    readonly RequirementSignature[],
    BlueTokenRequirementsParams
  >;

  /**
   * Prepares a direct BlueBundlesV1 full borrow-position migration.
   *
   * The scoped market is the source. BlueBundlesV1 reads the live source debt/collateral at
   * execution and extends the destination position; zero live debt reverts. The markets must share
   * both tokens. Referral fees and Vault V2 reallocation penalties increase destination debt, whose
   * complete position is checked against buffered LLTV. Partial and collateral-only migration are
   * unsupported.
   *
   * @param params.userAddress - Intended owner used to validate both snapshots and resolve Morpho
   *   authorization. It must also send the transaction: the builder cannot enforce this alignment
   *   because this field is not encoded and BlueBundlesV1 always migrates `msg.sender`.
   * @param params.positionData - Pre-fetched source position with nonzero debt.
   * @param params.destination.marketParams - Distinct destination market with matching tokens.
   * @param params.destination.positionData - User's pre-fetched destination position.
   * @param params.reallocations - Optional Vault V2 reallocations into the destination.
   * @param params.maxPenalty - Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound the total penalty added to destination debt.
   * @param params.deadline - Final call deadline in Unix seconds.
   * @param params.referralFeePct - Optional WAD-scaled referral fee at most 10%.
   * @param params.referralFeeRecipient - Recipient required for a positive fee.
   * @returns Lazy Blue authorization resolution and a synchronous deep-frozen transaction builder.
   * @throws {InvalidBigIntInputError} when a supplied maxPenalty is not a bigint.
   * @throws {ChainIdMismatchError} when the client targets another chain, or from
   *   `getRequirements()` when the RPC reports another chain via `eth_chainId`.
   * @throws {UnsupportedBlueMarketIrmError} when positive source or destination debt requires an unsupported IRM projection.
   * @throws {MissingAccrualPositionError} when either position snapshot is absent at runtime.
   * @throws {MarketIdMismatchError} when a destination or reallocation source market's `id`
   *   does not hash from its tuple fields, or a position snapshot belongs to another market.
   * @throws {AccrualPositionUserMismatchError} when a position snapshot belongs to another user.
   * @throws {RefinanceSameMarketError} when source and destination IDs match.
   * @throws {RefinanceTokenMismatchError} when their loan or collateral tokens differ.
   * @throws {NegativeInputError} when a referral fee or reallocation penalty is negative.
   *   Also thrown when maxPenalty is negative.
   * @throws {NonPositiveInputError} when the source has no borrow shares or a reallocation amount is not positive.
   * @throws {MissingMarketPriceError} when destination health cannot be validated without an oracle price.
   * @throws {BorrowExceedsSafeLtvError} when the complete destination exceeds buffered LLTV.
   * @throws {ExpiredDeadlineError} when the deadline is stale.
   * @throws {InputExceedsMaxError} when a fee or reallocation exceeds its ABI bound.
   *   Also thrown when maxPenalty exceeds WAD or a reallocation penalty exceeds maxPenalty.
   * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
   * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {InvalidReallocationAddressError} when a vault or adapter address is malformed.
   * @throws {InvalidVaultV2BlueReallocationShapeError} when a reallocation entry is not a valid Vault V2 reallocation.
   * @throws {InvalidReallocationSourceTypeError} when a reallocation source is malformed.
   * @throws {InconsistentReallocationPenaltyError} when one vault uses different penalties.
   * @throws {ReallocationWithdrawalOnTargetMarketError} when a source is the destination market.
   * @throws {ReallocationLoanTokenMismatchError} when a source uses another loan token.
   * @throws {AmbiguousRequirementSignaturesError} from `buildTx()` when multiple authorization signatures are supplied.
   * @throws {UnexpectedRequirementSignatureError} from `buildTx()` when a non-authorization signature is supplied.
   * @throws {DepositOwnerMismatchError} from `buildTx()` when the signed owner differs from `userAddress`.
   * @throws {BundlesRequirementSignatureMismatchError} from `buildTx()` when authorization cannot be encoded safely.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
   * @throws {MissingContractCodeError} from `getRequirements()` when a fixed bundles or protocol
   *   contract has no code at its registered address.
   * @throws {viem.BaseError} from `getRequirements()` when an authorization read or
   *   `eth_chainId` request fails.
   * @example
   * ```ts
   * import { AccrualPosition } from "@morpho-org/blue-sdk";
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http, zeroAddress } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   *
   * const userAddress = zeroAddress;
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const sourceParams = markets[mainnet.id].eth_wstEth_2;
   * const destinationParams = markets[mainnet.id].eth_wstEth;
   * const market = client.morpho.blue(sourceParams, mainnet.id);
   * const destinationMarket = client.morpho.blue(destinationParams, mainnet.id);
   * const source = new AccrualPosition(
   *   { user: userAddress, supplyShares: 0n, borrowShares: 1n, collateral: 10n ** 18n },
   *   await market.getMarketData(),
   * );
   * const destination = new AccrualPosition(
   *   { user: userAddress, supplyShares: 0n, borrowShares: 0n, collateral: 0n },
   *   await destinationMarket.getMarketData(),
   * );
   * const action = market.refinance({
   *   userAddress,
   *   positionData: source,
   *   destination: { marketParams: destinationParams, positionData: destination },
   *   now: (await client.getBlock()).timestamp,
   *   deadline: (await client.getBlock()).timestamp + 3_600n,
   * });
   * const requirements = await action.getRequirements(); // Satisfy these first.
   * const tx = action.buildTx(); // For a client configured with supportSignature: false.
   * // tx satisfies Readonly<Transaction<BlueRefinanceAction>>
   * ```
   */
  refinance: (
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly destination: {
        readonly marketParams: MarketParams;
        readonly positionData: AccrualPosition;
      };
      readonly reallocations?: Iterable<VaultV2BlueReallocation>;
      /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound the total penalty added to destination debt. */
      readonly maxPenalty?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) => ActionOutput<
    BlueRefinanceAction,
    readonly RequirementSignature[],
    undefined
  >;

  /**
   * Fetches Vault V2 BluePublicAllocator state for this target market.
   *
   * Reads the target Morpho Blue market, each Vault V2 accrual tree, and each
   * vault's BluePublicAllocator permissions and allocation caps at one block.
   * The snapshot keeps the fetched block's timestamp as its default planning time.
   * It always records Blue's loan-token balance in `blueBalances` at that
   * block, so balance-based rejection applies to plans from this fetcher.
   * Sizing has zero margin over that snapshot balance; activity on other Blue
   * markets with the same loan token can make a plan revert. Refetch close to
   * submission; there is no balance-buffer option.
   * Hand-built data without a balance uses summed snapshot-market liquidity
   * only to size plans and may add about the penalty in extra paid assets.
   *
   * @param params.vaultAddresses - Vault V2 addresses to inspect for market or idle liquidity.
   * @param params.block.number - Block number used for every RPC read.
   * @param params.block.timestamp - Unix timestamp in seconds of the fetched block. Stored on the snapshot and used as the
   *   planning timestamp when `options.timestamp` is omitted, never earlier than the latest market/vault
   *   `lastUpdate`. An explicit `options.timestamp` is used as given.
   * @returns A `VaultV2BlueReallocationData` snapshot ready for {@link getVaultV2BlueReallocations}.
   * @throws {ChainIdMismatchError} when the client declares another chain or its RPC reports another
   *   chain via `eth_chainId`.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when the chain has no BluePublicAllocator deployment.
   * @throws {UnknownBlueFactory} when the chain has no Vault V2 factory.
   * @throws {UnknownBlueOfFactory} when a requested address is not a Vault V2 from that factory.
   * @throws {UnsupportedBlueVaultV2AdapterError} when a vault contains an unsupported adapter.
   * @throws {UnknownTokenError} when a vault's share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {viem.BaseError} when the `eth_chainId` request fails or a later RPC or contract read
   *   fails with no fallback left.
   */
  getVaultV2BlueReallocationData: (params: {
    vaultAddresses: readonly Address[];
    block: {
      readonly number: bigint;
      readonly timestamp: bigint;
    };
  }) => Promise<VaultV2BlueReallocationData>;

  /**
   * Computes Vault V2 BluePublicAllocator reallocations for this market.
   * Market/vault state and returned post-state stay at `options.timestamp`;
   * only target-market cap checks reserve interest on the vault's existing
   * allocation through `timestamp + capAccrualBuffer` (two hours by default;
   * `0n` disables it). For market-source reallocations the source position's
   * interest is also reserved on cap ids shared with the target, and reserves
   * persist across every leg of a plan. Operation plans keep
   * `allocatorCapHeadroom` (1% of the cap by default) free under each target
   * BluePublicAllocator cap unless the operation shortfall needs it.
   * With an explicit `blueBalances` value, plans are rejected when Blue cannot
   * fund the penalty flash loan, an earlier market-sourced withdrawal, or the
   * final transfer. A missing balance uses summed snapshot-market liquidity
   * only to size plans and may make them larger; it cannot cause a balance-based
   * rejection.
   * For `refinance`, compute the plan on the destination-market handle (for
   * example, `client.morpho.blue(destination.marketParams, chainId)`), not the
   * source-market handle. Pass the source position's `borrowAssets` accrued to
   * the resolved plan expiry (or the required action deadline for entity
   * `refinance`) as `operation.amount`. With
   * `minTs = max(now, source.lastUpdate, destination.lastUpdate)`, the horizon is
   * `max(minTs, resolved expiry)`. For `prepareBlueRefinance`, omitted `expiresAt`
   * resolves to `now + 2h`, not `minTs + 2h`. Only when the resolved expiry exceeds
   * `minTs + 365 days`, use `minTs + 2h` for unlimited-deadline sentinel
   * compatibility. The optional `operation.referralFeePct` is WAD-scaled.
   * The planner includes the referral fee and its own planned allocator-leg
   * penalties in destination debt. Refinance never uses vaults with a 100%
   * penalty. When executing the returned reallocations, pass the same explicit
   * maxPenalty to borrow, supplyCollateralBorrow, withdraw, or refinance.
   *
   * @param params.reallocationData - State returned by {@link getVaultV2BlueReallocationData}.
   * @param params.options - Optional allocator discovery controls and operation to support.
   * @returns Action-ready reallocations and their post-simulation state.
   * @throws {InvalidBigIntInputError} when options.maxPenalty is supplied but is not a bigint.
   * @throws {ChainIdMismatchError} when `reallocationData` belongs to another chain.
   * @throws {UnsupportedBlueMarketIrmError} when a market with positive debt uses an unsupported IRM.
   * @throws {NegativeInputError} when the cap-accrual buffer, allocator cap headroom, utilization, penalty limit, or referral-fee percentage is negative.
   * @throws {InputExceedsMaxError} when the allocator cap headroom, a utilization, or a penalty limit exceeds WAD, or a selected borrow/withdraw plan otherwise covers its shortfall but its planned penalty exceeds the operation amount.
   * @throws {ReferralFeePctExceededError} when the referral-fee percentage is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {NonPositiveInputError} when an enabled operation amount is not positive.
   * @throws {UnknownReallocationMarketError} when a required market is absent.
   * @throws {UnknownReallocationVaultError} when configured vault state is absent.
   * @throws {UnknownReallocationPublicAllocatorConfigError} when allocator authorization state is absent.
   * @throws {UnknownReallocationActiveAdaptersError} when active-adapter state is absent.
   * @throws {UnknownReallocationMarketPublicAllocatorConfigError} when an adapter-market allocator configuration is absent.
   * @throws {UnknownReallocationAllocationError} when required allocation state is absent.
   * @throws {ReallocationAdapterSupplySharesUnderflowError} when an inconsistent adapter snapshot underflows during the final transition.
   * @throws {ReallocationAllocationUnderflowError} when an inconsistent allocation snapshot underflows during the final transition.
   * @throws {InsufficientSharedLiquidityError} when selected liquidity cannot cover the operation shortfall or refinance penalties, or an explicit Blue balance cannot fund a required transfer.
   * @throws {ReallocationWithdrawExceedsMarketSupplyError} when a withdrawal exceeds market supply.
   * @example
   * ```ts
   * const result = market.getVaultV2BlueReallocations({
   *   reallocationData,
   *   options: { operation: { type: "borrow", amount: 1_000_000n } },
   * });
   * ```
   */
  getVaultV2BlueReallocations: (params: VaultV2BlueReallocationsParams) => {
    readonly reallocations: readonly VaultV2BlueReallocation[];
    readonly data: VaultV2BlueReallocationData;
  };
}

/**
 * Planning rounds of a Lever. A padded plan usually settles in the first round; when the vaults can
 * fund only the unpadded borrow, each round closes the gap to the self-covering borrow at least
 * a hundredfold (the penalty rate is at most 1%), so 32 rounds settle any `uint256` borrow.
 */
const LEVER_REALLOCATION_PLAN_ROUNDS = 32;

/**
 * Keeps the leading legs of a plan until they move `budget` assets, trimming the last kept leg. The
 * planner sizes its free legs toward a 90% utilization target and can move more than the borrow,
 * which the leverage guard refuses; every plan covers the borrow's shortfall, which never exceeds
 * the borrow, so the trimmed plan still covers it, and its later, penalized legs shrink first.
 */
const capLeverReallocations = (
  reallocations: readonly VaultV2BlueReallocation[],
  budget: bigint,
): readonly VaultV2BlueReallocation[] => {
  const capped: VaultV2BlueReallocation[] = [];
  let remaining = budget;
  for (const reallocation of reallocations) {
    if (remaining === 0n) {
      break;
    }
    const assets = MathLib.min(reallocation.assets, remaining);
    capped.push(
      assets === reallocation.assets
        ? reallocation
        : { ...reallocation, assets },
    );
    remaining -= assets;
  }
  return capped;
};

/**
 * Trims a planned Lever to the borrow the market's liquidity leaves uncovered.
 */
const trimLeverReallocations = ({
  planned,
  borrow,
  liquidity,
}: {
  readonly planned: readonly VaultV2BlueReallocation[];
  readonly borrow: bigint;
  readonly liquidity: bigint;
}): readonly VaultV2BlueReallocation[] =>
  capLeverReallocations(planned, MathLib.zeroFloorSub(borrow, liquidity));

/**
 * Base units below the bisected amount that a cap-breaking Lever leg scans for a smaller accepted amount,
 * the window the planner gives its own shared-cap search.
 */
const LEVER_CAP_SEARCH_STEPS = 1_024n;

/**
 * Checks a trimmed Lever plan against the vaults' caps by replaying it at the data block. A leg
 * trimmed below the amount the planner chose can break a shared relative cap that a larger move
 * meets, because the larger move donates a larger penalty and lifts the cap. Each leg that breaks a
 * cap is raised to an amount that keeps it and every earlier leg within the caps: its planned amount
 * must, a bisection between the trimmed and planned amounts narrows it to an accepted amount, and a scan of
 * the `LEVER_CAP_SEARCH_STEPS` amounts below that one takes the smallest the replay accepts, since share
 * rounding can make a cap accept an amount below one it refuses. The raised plan must still move no more
 * than the borrow it needs.
 *
 * @throws {LeverageReallocationOutsideCapsError} when a leg breaks a cap even at its planned amount.
 * @throws {LeverageReallocationExceedsBorrowError} when the raised plan moves more than the borrow it needs.
 */
const fitLeverReallocationCaps = ({
  planned,
  trimmed,
  getBorrow,
  findOutsideCaps,
  findFittingAssets,
}: {
  readonly planned: readonly VaultV2BlueReallocation[];
  readonly trimmed: readonly VaultV2BlueReallocation[];
  readonly getBorrow: (legs: readonly VaultV2BlueReallocation[]) => bigint;
  readonly findOutsideCaps: (
    legs: readonly VaultV2BlueReallocation[],
  ) => VaultV2BlueReallocation | undefined;
  readonly findFittingAssets: (search: {
    readonly reallocations: readonly VaultV2BlueReallocation[];
    readonly reallocation: VaultV2BlueReallocation;
    readonly amounts: Iterable<bigint>;
  }) => bigint | undefined;
}): readonly VaultV2BlueReallocation[] => {
  let legs = trimmed;
  for (
    let outside = findOutsideCaps(legs);
    outside != null;
    outside = findOutsideCaps(legs)
  ) {
    const broken = outside;
    const index = legs.indexOf(broken);
    const earlier = legs.slice(0, index);
    const fits = (amounts: Iterable<bigint>) =>
      findFittingAssets({
        reallocations: earlier,
        reallocation: broken,
        amounts,
      });
    /* v8 ignore next: every leg keeps its planned leg's from and to objects, so the lookup always matches. */
    const plannedAssets =
      planned.find(({ from, to }) => from === broken.from && to === broken.to)
        ?.assets ?? broken.assets;
    if (plannedAssets <= broken.assets || fits([plannedAssets]) == null) {
      throw new LeverageReallocationOutsideCapsError({
        vault: broken.vault,
        assets: broken.assets,
      });
    }
    let low = broken.assets;
    let high = plannedAssets;
    while (high - low > 1n) {
      const middle = (low + high) / 2n;
      if (fits([middle]) == null) {
        low = middle;
      } else {
        high = middle;
      }
    }
    // Share rounding can make a shared cap accept an amount below one it refuses, so the bisection
    // may skip a smaller fit: scan the window below its result upward, in one replay of the earlier legs.
    const scanFrom = MathLib.max(
      broken.assets + 1n,
      high - LEVER_CAP_SEARCH_STEPS,
    );
    const window = function* () {
      for (let assets = scanFrom; assets < high; assets++) {
        yield assets;
      }
    };
    const assets = fits(window()) ?? high;
    legs = legs.map((leg, i) => (i === index ? { ...leg, assets } : leg));
  }
  const total = legs.reduce((sum, { assets }) => sum + assets, 0n);
  const maxBorrowAssets = getBorrow(legs);
  if (total > maxBorrowAssets) {
    throw new LeverageReallocationExceedsBorrowError({
      total,
      maxBorrowAssets,
    });
  }
  return legs;
};

/**
 * Plans the Vault V2 BluePublicAllocator reallocations of a Lever with `VaultV2BlueReallocationData`.
 * The borrow is the penalty-free borrow plus the plan's own penalty. A market whose liquidity covers
 * the penalty-free borrow needs no reallocation. Otherwise each plan is sized for the borrow plus its
 * penalty tail at the `maxPenalty` ceiling, or for the unpadded borrow when the vaults cannot fund
 * that, then trimmed to the part of the borrow the market's liquidity leaves uncovered: trimming
 * lowers the penalty and so the borrow, until the two agree. A plan that needs more than it was sized for is replanned,
 * at most 32 rounds; `blueLever` refuses a last plan that leaves the market short of the borrow and
 * reruns the price and LTV checks on the final plan. The trimmed plan is replayed against the vaults'
 * caps first: a trimmed leg that breaks one is raised toward its planned amount, to the smallest
 * amount the replay accepts.
 */
const planLeverReallocations = ({
  marketParams,
  leverageData,
  options,
  limits,
}: {
  readonly marketParams: MarketParams;
  readonly leverageData: BlueLeverageData;
  readonly options: VaultV2BluePublicAllocatorOptions | undefined;
  readonly limits: Omit<LeverLimitsParams, "penaltyAssets">;
}): readonly VaultV2BlueReallocation[] => {
  if (
    options?.enabled === false ||
    Object.keys(leverageData.reallocationData.vaults).length === 0
  ) {
    return [];
  }
  const maxPenalty = MathLib.min(
    options?.maxPenalty ?? LEVERAGE_MAX_REALLOCATION_PENALTY,
    LEVERAGE_MAX_REALLOCATION_PENALTY,
  );
  // Every round replans with the same allowlist, so a one-shot iterable is read once.
  const reallocatableVaults =
    options?.reallocatableVaults == null
      ? undefined
      : [...options.reallocatableVaults];
  // The price and LTV checks only tighten as the penalty grows, so they run once here on the
  // penalty-free borrow; `blueLever` reruns them on the final plan. Sizing below is arithmetic: the
  // borrow is the penalty-free borrow plus the plan's penalty.
  const borrowWithoutPenalty = computeLeverLimits({
    ...limits,
    penaltyAssets: 0n,
  }).maxBorrowAssets;
  const getBorrow = (legs: readonly VaultV2BlueReallocation[]) =>
    borrowWithoutPenalty + getBlueBundlesV1PenaltyAssets(legs);
  const { liquidity } = leverageData.position.market;
  const fit = (
    planned: readonly VaultV2BlueReallocation[],
    trimmed: readonly VaultV2BlueReallocation[],
  ) =>
    fitLeverReallocationCaps({
      planned,
      trimmed,
      getBorrow,
      findOutsideCaps: (legs) =>
        leverageData.reallocationData.findVaultV2BlueReallocationOutsideCaps({
          marketId: marketParams.id,
          reallocations: legs,
          timestamp: leverageData.block.timestamp,
          capAccrualBuffer: options?.capAccrualBuffer,
        }),
      findFittingAssets: (search) =>
        leverageData.reallocationData.findVaultV2BlueReallocationFittingAssets({
          ...search,
          marketId: marketParams.id,
          timestamp: leverageData.block.timestamp,
          capAccrualBuffer: options?.capAccrualBuffer,
        }),
    });
  const trim = (planned: readonly VaultV2BlueReallocation[], borrow: bigint) =>
    trimLeverReallocations({
      planned,
      borrow,
      liquidity,
    });
  const plan = (data: VaultV2BlueReallocationData) => {
    if (borrowWithoutPenalty <= liquidity) {
      return [];
    }
    const planBorrow = (amount: bigint) =>
      data.computeVaultV2BlueReallocations(marketParams.id, {
        ...options,
        reallocatableVaults,
        timestamp: leverageData.block.timestamp,
        maxPenalty,
        operation: { type: "borrow", amount },
      }).reallocations;
    // Each plan is first sized for the borrow plus its whole penalty tail at the `maxPenalty`
    // ceiling, then trimmed back down; when the vaults cannot fund that padding, the unpadded
    // borrow is planned instead.
    const pad = (borrow: bigint, tail: bigint) =>
      borrow + MathLib.mulDivUp(tail, maxPenalty, MathLib.WAD - maxPenalty);
    let unpadded = borrowWithoutPenalty;
    let target = pad(borrowWithoutPenalty, borrowWithoutPenalty);
    let planned: readonly VaultV2BlueReallocation[] = [];
    let reallocations: readonly VaultV2BlueReallocation[] = [];
    for (let round = 0; round < LEVER_REALLOCATION_PLAN_ROUNDS; round++) {
      const padded = _try(
        () => planBorrow(target),
        InsufficientSharedLiquidityError,
      );
      const sizedFor = padded === undefined ? unpadded : target;
      planned = padded ?? planBorrow(unpadded);
      // The plan is trimmed for the borrow it was sized for. A smaller borrow lowers the penalty, so
      // the borrow it needs falls until the plan, trimmed for that borrow, needs exactly that borrow.
      let borrow = sizedFor;
      reallocations = trim(planned, borrow);
      let needed = getBorrow(reallocations);
      while (needed < borrow) {
        borrow = needed;
        reallocations = trim(planned, borrow);
        needed = getBorrow(reallocations);
      }
      if (needed === borrow) {
        return fit(planned, reallocations);
      }
      unpadded = needed;
      target = pad(needed, needed - sizedFor);
    }
    return fit(planned, reallocations);
  };

  // Lever plans ignore Blue's loan-token balance by choice, so the planner's flash-loan funding check never
  // refuses a Lever. ZeroExLeverageBundlesV1 still flash-loans `penaltyAssets - loanAssets` from Blue when the
  // penalty exceeds the deposit, so a Lever that pays a penalty can revert onchain when Blue is short of cash.
  const { reallocationData } = leverageData;
  return plan(
    Object.values(reallocationData.blueBalances).every(
      (balance) => balance == null,
    )
      ? reallocationData
      : new VaultV2BlueReallocationData({
          ...reallocationData,
          blueBalances: {},
        }),
  );
};

/** Binds a viem client to a Morpho Blue market's action builders. */
export class MorphoBlue implements BlueActions {
  private readonly parsedMarket: ReturnType<typeof parseBlueMarket>;
  /**
   * Binds `client` to the market described by `marketParams` on `chainId`.
   *
   * @param client - Morpho client used for reads and requirement lookups.
   * @param marketParams - Market params whose `id` must hash from their five tuple fields.
   * @param chainId - Chain the market lives on.
   * @throws {MarketIdMismatchError} when `marketParams.id` does not hash from its tuple fields.
   */
  // biome-ignore lint/complexity/useMaxParams: TODO refactor to ≤2 params
  constructor(
    private readonly client: MorphoClientType,
    public readonly marketParams: MarketParams,
    private readonly chainId: number,
  ) {
    this.parsedMarket = parseBlueMarket(marketParams);
  }

  private validateLeverageNow(now: bigint | undefined): void {
    if (now === undefined) {
      return;
    }
    if (typeof now !== "bigint") {
      throw new InvalidBigIntInputError("now", now);
    }
    if (now < 0n) {
      throw new NegativeInputError("now", now);
    }
  }

  private elapsedLeverageNow(
    now: bigint | undefined,
    createdAt: bigint,
  ): bigint | undefined {
    return now === undefined ? undefined : now + Time.timestamp() - createdAt;
  }

  private validateDeadline(deadline: bigint, now = Time.timestamp()): void {
    if (deadline <= now) {
      throw new ExpiredDeadlineError(deadline, now);
    }
  }

  private validateLeverageDeadline(
    deadline: bigint,
    now = Time.timestamp(),
  ): void {
    if (deadline <= now) {
      throw new ExpiredLeverageDeadlineError(deadline, now);
    }
  }

  private validateWriteCommon(
    params: {
      userAddress: Address;
      deadline: bigint;
      referralFeePct?: bigint;
      referralFeeRecipient?: Address;
    },
    now: bigint,
  ) {
    // Reject cross-chain inputs before continuing.
    validateChainId(this.client.viemClient.chain?.id, this.chainId);
    // Reject expiry before continuing this call.
    this.validateDeadline(params.deadline, now);
    // Resolve at handle creation so unsupported deployments fail before any RPC prerequisite work.
    getChainAddress(this.chainId, "bundles.blueBundlesV1");
    return parseBlueBundlesV1Common({
      chainId: this.chainId,
      userAddress: params.userAddress,
      deadline: params.deadline,
      referralFeePct: params.referralFeePct,
      referralFeeRecipient: params.referralFeeRecipient,
    });
  }

  /**
   * Asserts that every registry contract this flow's transaction targets or names as
   * spender/authorized operator holds code, with one `eth_getCode` per distinct address
   * before any other requirement read. Native-only funding validates the served chain
   * concurrently; other flows probe it here only when a target has no code.
   *
   * @param chainCheck - Chain validation shared within this operation.
   * @param nativeFundingOnly - Whether no token or authorization resolver checks the chain.
   */
  private async assertWriteTargets(
    chainCheck: ChainCheck,
    nativeFundingOnly = false,
  ): Promise<void> {
    const targets: { role: AddressLabel; address: Address }[] = [
      {
        role: "bundles.blueBundlesV1",
        address: getChainAddress(this.chainId, "bundles.blueBundlesV1"),
      },
      { role: "blue", address: getChainAddress(this.chainId, "blue") },
    ];
    const assertTargets = () =>
      assertRegistryTargetsHaveCode(
        this.client.viemClient,
        this.chainId,
        targets,
        chainCheck,
      );
    if (nativeFundingOnly) {
      await validateNativeRequirements(this.client.viemClient, {
        chainId: this.chainId,
        chainCheck,
        assertWriteTargets: assertTargets,
      });
    } else {
      await assertTargets();
    }
  }

  private async getTokenRequirements(
    chainCheck: ChainCheck,
    params: {
      token: Address;
      amount: bigint;
      userAddress: Address;
      deadline: bigint;
      useSimplePermit?: boolean;
      now?: bigint;
    },
  ): Promise<readonly ActionRequirement[]> {
    // Reject expiry before continuing this call.
    this.validateDeadline(params.deadline, params.now);
    return getParsedBundlesTokenRequirements(
      { viemClient: this.client.viemClient, chainCheck },
      parseGetBundlesTokenRequirements(this.client.viemClient, {
        token: params.token,
        spender: getChainAddress(this.chainId, "bundles.blueBundlesV1"),
        amount: params.amount,
        owner: params.userAddress,
        chainId: this.chainId,
        deadline: params.deadline,
        supportSignature: this.client.options.supportSignature,
        supportDeployless: this.client.options.supportDeployless,
        useSimplePermit: params.useSimplePermit,
        now: params.now,
      }),
    );
  }

  private async getAuthorizationRequirements(
    chainCheck: ChainCheck,
    params: {
      userAddress: Address;
      deadline: bigint;
      now?: bigint;
    },
  ): Promise<readonly ActionRequirement[]> {
    // Reject expiry before continuing this call.
    this.validateDeadline(params.deadline, params.now);
    const requirement = await getParsedBlueAuthorizationRequirement(
      parseBlueAuthorizationRequirement({
        viemClient: this.client.viemClient,
        chainId: this.chainId,
        userAddress: params.userAddress,
        supportSignature: this.client.options.supportSignature,
        authorized: getChainAddress(this.chainId, "bundles.blueBundlesV1"),
        deadline: params.deadline,
        now: params.now,
      }),
      chainCheck,
    );
    return requirement == null ? [] : [requirement];
  }

  async getMarketData(parameters?: FetchParameters): Promise<Market> {
    // Confirm the RPC chain before contract reads.
    await createChainCheck(this.client.viemClient, this.chainId)();

    return fetchMarket(this.parsedMarket.id, this.client.viemClient, {
      ...parameters,
      deployless: this.client.options.supportDeployless,
    });
  }

  async getPositionData(
    userAddress: Address,
    parameters?: FetchParameters,
  ): Promise<AccrualPosition> {
    // Confirm the RPC chain before contract reads.
    await createChainCheck(this.client.viemClient, this.chainId)();

    return fetchAccrualPosition(
      userAddress,
      this.parsedMarket.id,
      this.client.viemClient,
      {
        ...parameters,
        deployless: this.client.options.supportDeployless,
      },
    );
  }

  /** {@inheritDoc BlueActions.getLeverageData} */
  async getLeverageData({
    userAddress,
    vaultAddresses = [],
    blockNumber,
  }: {
    readonly userAddress: Address;
    readonly vaultAddresses?: Iterable<Address>;
    readonly blockNumber?: bigint;
  }): Promise<BlueLeverageData> {
    if (!isZeroExLeverageChain(this.chainId)) {
      throw new LeverageUnsupportedChainError({
        chainId: this.chainId,
        reason: ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS.has(this.chainId)
          ? "noBundle"
          : "noAllowanceHolder",
      });
    }
    await validateClientChainId(this.client.viemClient, this.chainId);
    // Read the caller's iterable once, before any parallel read starts, so an iterator that throws leaves
    // no read without a handler. A repeated vault, in any casing, is read once; a malformed entry is kept for the
    // reallocation read to refuse with its typed error.
    const seenVaults = new Set<unknown>();
    const vaults = [...vaultAddresses].filter((vault) => {
      const key = typeof vault === "string" ? vault.toLowerCase() : vault;
      if (seenVaults.has(key)) {
        return false;
      }
      seenVaults.add(key);
      return true;
    });

    const client = this.client.viemClient;
    const { number, timestamp } = await getBlock(
      client,
      blockNumber == null ? {} : { blockNumber },
    );
    const block = { number, timestamp };
    const allowanceHolderCode = await getCode(client, {
      address: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      blockNumber: block.number,
    });
    if (allowanceHolderCode == null || allowanceHolderCode === "0x") {
      throw new LeverageUnsupportedChainError({
        chainId: this.chainId,
        reason: "noAllowanceHolder",
      });
    }

    const [snapshotRead, reallocationRead] = await Promise.allSettled([
      fetchAccrualPosition(userAddress, this.parsedMarket.id, client, {
        blockNumber: block.number,
        deployless: this.client.options.supportDeployless,
      }),
      this.getVaultV2BlueReallocationData({
        vaultAddresses: vaults,
        block,
      }),
    ]);
    if (snapshotRead.status === "rejected") {
      throw snapshotRead.reason;
    }
    const snapshot = snapshotRead.value;
    // Morpho returns an all-zero, never-updated market for an id with no market at the block. Its id is the
    // zero tuple's, which matches only an entity built from the zero tuple, so the last update is checked too.
    // Checked before the sibling reads' errors, which such a market can also cause.
    if (
      snapshot.market.id !== this.parsedMarket.id ||
      snapshot.market.lastUpdate === 0n
    ) {
      throw new UnknownMarketParamsError(this.parsedMarket.id);
    }
    if (reallocationRead.status === "rejected") {
      throw reallocationRead.reason;
    }
    const reallocationData = reallocationRead.value;

    return {
      chainId: this.chainId,
      block,
      bundle: getChainAddress(this.chainId, "bundles.zeroExLeverageBundlesV1"),
      market: snapshot.market,
      // Left as stored: Blue accrues once from its last update, and the leverage limits do the same.
      position: snapshot,
      borrowRate: snapshot.market
        .accrueInterest(block.timestamp)
        .getEndBorrowRate(block.timestamp),
      reallocationData,
    };
  }

  /** {@inheritDoc BlueActions.lever} */
  lever({
    userAddress,
    txOrigin,
    leverageData,
    quote,
    slippage,
    swapFeePct,
    swapFeeRecipient,
    collateralAssets,
    loanAssets,
    nativeAmount,
    reallocationOptions,
    now,
  }: {
    readonly userAddress: Address;
    readonly txOrigin?: Address;
    readonly leverageData: BlueLeverageData;
    readonly quote: ZeroExQuote;
    readonly slippage: bigint;
    readonly swapFeePct?: bigint;
    readonly swapFeeRecipient?: Address;
    readonly collateralAssets: bigint;
    readonly loanAssets: bigint;
    readonly nativeAmount?: bigint;
    readonly reallocationOptions?: Omit<
      VaultV2BluePublicAllocatorOptions,
      "timestamp"
    >;
  } & ReferenceTimestampParams): LeverageActionOutput<BlueLeverAction> {
    validateChainId(this.client.viemClient.chain?.id, this.chainId);
    validateChainId(leverageData.chainId, this.chainId);
    this.validateLeverageNow(now);
    const createdAt = Time.timestamp();
    // Expired leverage data fails here first, so the caller is told to read a new one.
    this.validateLeverageDeadline(leverageDeadline(leverageData), now);
    // The planner computes limits from the snapshot before `blueLever`, so the snapshot's market and
    // user and the intent are checked first to throw the same typed error with planning on or off.
    validateAccrualPosition({
      positionData: leverageData.position,
      expectedMarketId: this.parsedMarket.id,
      expectedUser: userAddress,
    });
    // Built from the snapshot, never the caller's object, which the caller can mutate after construction.
    const marketParams = new MarketParams(this.parsedMarket);
    validateLeveragePositionMarket(leverageData.position, marketParams);
    validateLeverageIntentAmount("collateralAssets", collateralAssets);
    validateLeverageIntentAmount("loanAssets", loanAssets);
    // Checked before the quote's slippage, so a requote advice never names a slippage the quote fetch refuses.
    validateLeverSlippage(slippage);
    if (quote == null) {
      throw new ZeroExQuoteRequiredError({ operation: "lever" });
    }
    validateLeverageQuoteSlippage({
      operation: "lever",
      slippage,
      quoteSlippage: quote.slippage,
    });
    const maxPenalty = reallocationOptions?.maxPenalty;
    if (maxPenalty !== undefined && typeof maxPenalty !== "bigint") {
      throw new InvalidBigIntInputError(
        "reallocationOptions.maxPenalty",
        maxPenalty,
      );
    }
    // Refused here so a bad setting fails on a liquid market too, where planning returns early.
    if (maxPenalty !== undefined && maxPenalty < 0n) {
      throw new NegativeInputError(
        "reallocationOptions.maxPenalty",
        maxPenalty,
      );
    }
    const { capAccrualBuffer, allocatorCapHeadroom, maxWithdrawalUtilization } =
      reallocationOptions ?? {};
    for (const [field, value] of [
      ["reallocationOptions.allocatorCapHeadroom", allocatorCapHeadroom],
      [
        "reallocationOptions.maxWithdrawalUtilization",
        maxWithdrawalUtilization,
      ],
    ] as const) {
      if (value !== undefined && typeof value !== "bigint") {
        throw new InvalidBigIntInputError(field, value);
      }
    }
    if (capAccrualBuffer != null) {
      try {
        BigInt(capAccrualBuffer);
      } catch {
        throw new InvalidBigIntInputError(
          "reallocationOptions.capAccrualBuffer",
          capAccrualBuffer,
        );
      }
    }
    resolveCapAccrualBuffer(reallocationOptions?.capAccrualBuffer);
    resolveAllocatorCapHeadroom(reallocationOptions?.allocatorCapHeadroom);
    resolveMaxWithdrawalUtilization(
      reallocationOptions?.maxWithdrawalUtilization,
    );
    const reallocations = planLeverReallocations({
      marketParams,
      leverageData,
      options: reallocationOptions,
      limits: {
        intent: { collateralAssets, loanAssets },
        quote,
        slippage,
        leverageData,
      },
    });
    const transaction = blueLever({
      market: { chainId: this.chainId, marketParams },
      args: {
        userAddress,
        txOrigin,
        leverageData,
        quote,
        slippage,
        swapFeePct,
        swapFeeRecipient,
        collateralAssets,
        loanAssets,
        reallocations,
        nativeAmount,
      },
      metadata: resolveTransactionMetadata(this.client.options.metadata, now),
    });
    const { maxBorrowAssets, deadline } = transaction.action.args;

    return {
      getRequirements: async () => {
        this.validateLeverageDeadline(
          deadline,
          this.elapsedLeverageNow(now, createdAt),
        );
        // Morpho Blue keeps its code check. A shipped leverage bundle's check is waived (docs/EXCEPTIONS.md); a bundle
        // registered with registerCustomAddresses has its code checked in getLeverageRequirements.
        await assertRegistryTargetsHaveCode(
          this.client.viemClient,
          this.chainId,
          [{ role: "blue", address: getChainAddress(this.chainId, "blue") }],
        );
        return getLeverageRequirements({
          viemClient: this.client.viemClient,
          chainId: this.chainId,
          userAddress,
          marketParams: this.parsedMarket,
          operation: {
            type: "lever",
            collateralAssets,
            loanAssets,
            maxBorrowAssets,
          },
        });
      },
      buildTx: () => transaction,
    };
  }

  /** {@inheritDoc BlueActions.delever} */
  delever(
    params: {
      readonly userAddress: Address;
      readonly txOrigin?: Address;
      readonly leverageData: BlueLeverageData;
      readonly quote: ZeroExQuote;
      readonly slippage: bigint;
      readonly swapFeePct?: bigint;
      readonly swapFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ): LeverageActionOutput<BlueDeleverAction> {
    const { userAddress, leverageData, now } = params;
    validateChainId(this.client.viemClient.chain?.id, this.chainId);
    validateChainId(leverageData.chainId, this.chainId);
    if (leverageData.market.id !== this.parsedMarket.id) {
      throw new MarketIdMismatchError(
        leverageData.market.id,
        this.parsedMarket.id,
      );
    }
    this.validateLeverageNow(now);
    const createdAt = Time.timestamp();
    // Expired leverage data fails here first, so the caller is told to read a new one.
    this.validateLeverageDeadline(leverageDeadline(leverageData), now);
    const tx = blueDelever({
      market: {
        chainId: this.chainId,
        // Built from the snapshot, never the caller's object, which the caller can mutate after construction.
        marketParams: new MarketParams(this.parsedMarket),
      },
      args: {
        leverageData,
        userAddress,
        txOrigin: params.txOrigin,
        quote: params.quote,
        slippage: params.slippage,
        swapFeePct: params.swapFeePct,
        swapFeeRecipient: params.swapFeeRecipient,
      },
      metadata: resolveTransactionMetadata(this.client.options.metadata, now),
    });
    const { deadline } = tx.action.args;

    return {
      getRequirements: async () => {
        this.validateLeverageDeadline(
          deadline,
          this.elapsedLeverageNow(now, createdAt),
        );
        // Morpho Blue keeps its code check. A shipped leverage bundle's check is waived (docs/EXCEPTIONS.md); a bundle
        // registered with registerCustomAddresses has its code checked in getLeverageRequirements.
        await assertRegistryTargetsHaveCode(
          this.client.viemClient,
          this.chainId,
          [{ role: "blue", address: getChainAddress(this.chainId, "blue") }],
        );
        return getLeverageRequirements({
          viemClient: this.client.viemClient,
          chainId: this.chainId,
          userAddress,
          marketParams: this.parsedMarket,
          operation: { type: "delever" },
        });
      },
      buildTx: () => tx,
    };
  }

  /** {@inheritDoc BlueActions.close} */
  close(
    params: {
      readonly userAddress: Address;
      readonly txOrigin?: Address;
      readonly leverageData: BlueLeverageData;
      readonly quote?: ZeroExQuote;
      readonly slippage: bigint;
      readonly swapFeePct?: bigint;
      readonly swapFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ): LeverageActionOutput<BlueCloseAction> {
    const { userAddress, leverageData, now } = params;
    validateChainId(this.client.viemClient.chain?.id, this.chainId);
    this.validateLeverageNow(now);
    const createdAt = Time.timestamp();
    // Expired leverage data fails here first, so the caller is told to read a new one.
    this.validateLeverageDeadline(leverageDeadline(leverageData), now);
    const tx = blueClose({
      market: {
        chainId: this.chainId,
        // Built from the snapshot, never the caller's object, which the caller can mutate after construction.
        marketParams: new MarketParams(this.parsedMarket),
      },
      args: params,
      metadata: resolveTransactionMetadata(this.client.options.metadata, now),
    });
    const { deadline } = tx.action.args;

    return {
      getRequirements: async () => {
        this.validateLeverageDeadline(
          deadline,
          this.elapsedLeverageNow(now, createdAt),
        );
        // Morpho Blue keeps its code check. A shipped leverage bundle's check is waived (docs/EXCEPTIONS.md); a bundle
        // registered with registerCustomAddresses has its code checked in getLeverageRequirements.
        await assertRegistryTargetsHaveCode(
          this.client.viemClient,
          this.chainId,
          [{ role: "blue", address: getChainAddress(this.chainId, "blue") }],
        );
        return getLeverageRequirements({
          viemClient: this.client.viemClient,
          chainId: this.chainId,
          userAddress,
          marketParams: this.parsedMarket,
          operation: { type: "close" },
        });
      },
      buildTx: () => tx,
    };
  }

  /** {@inheritDoc BlueActions.supply} */
  supply(
    params: {
      readonly userAddress: Address;
      readonly marketData: Market;
      readonly assets: bigint;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ): ActionOutput<
    BlueSupplyAction,
    readonly RequirementSignature[],
    BlueTokenRequirementsParams
  >;
  /**
   * @deprecated Pass `marketData` from `getMarketData()`; the snapshot-free overload is removed in the next major.
   */
  supply(
    params: {
      readonly userAddress: Address;
      readonly assets: bigint;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ): ActionOutput<
    BlueSupplyAction,
    readonly RequirementSignature[],
    BlueTokenRequirementsParams
  >;
  supply(
    params: {
      readonly userAddress: Address;
      readonly marketData?: Market;
      readonly assets: bigint;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) {
    return this.supplyPrepared(this.parseSupplyParams(params));
  }

  private parseSupplyParams(
    params: Parameters<BlueActions["supply"]>[0] & {
      readonly marketData?: Market;
    },
  ): BlueSupplyInput & ReferenceTimestampParams {
    const { assets } = params;
    const metadata = resolveTransactionMetadata(
      this.client.options.metadata,
      params.now,
    );
    const createdAt = params.now ?? Time.timestamp();
    const normalized = this.validateWriteCommon(params, createdAt);
    if (assets <= 0n) {
      throw new NonPositiveInputError("assets", assets);
    }
    const nativeValue = parseNativeFunding({
      chainId: this.chainId,
      token: this.parsedMarket.loanToken,
      fundedAmount: assets,
      nativeAmount: params.nativeAmount,
    });
    if (
      params.marketData != null &&
      params.marketData.id !== this.parsedMarket.id
    ) {
      throw new MarketIdMismatchError(
        params.marketData.id,
        this.parsedMarket.id,
      );
    }

    const input: Omit<BlueSupplyInput & ReferenceTimestampParams, symbol> = {
      ...normalized,
      chainId: this.chainId,
      userAddress: params.userAddress,
      marketParams: this.parsedMarket,
      now: params.now,
      metadata,
      assets: parseUint256Max("assets", assets),
      value: nativeValue,
    };
    return input as BlueSupplyInput & ReferenceTimestampParams;
  }

  private supplyPrepared(parsed: BlueSupplyInput & ReferenceTimestampParams) {
    const {
      userAddress,
      assets,
      deadline,
      value: nativeValue,
      marketParams,
    } = parsed;
    return {
      getRequirements: (
        requirementsParams?: BlueTokenRequirementsParams,
      ): Promise<readonly ActionRequirement[]> => {
        const chainCheck = createChainCheck(
          this.client.viemClient,
          this.chainId,
        );
        const now = parsed.now ?? Time.timestamp();
        // Reject expiry before continuing this call.
        this.validateDeadline(deadline, now);
        if (nativeValue > 0n) {
          // Neither token requirements nor authorization will validate the chain.
          return this.assertWriteTargets(chainCheck, true).then(() => []);
        }
        return this.assertWriteTargets(chainCheck).then(() =>
          this.getTokenRequirements(chainCheck, {
            token: marketParams.loanToken,
            amount: assets,
            userAddress,
            deadline,
            now,
            useSimplePermit: requirementsParams?.useSimplePermit,
          }),
        );
      },
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const { token } = selectBlueBundlesV1RequirementSignatures(signatures, {
          token: nativeValue === 0n,
        });
        return buildBlueSupply(parsed, { requirementSignature: token });
      },
    };
  }

  /** {@inheritDoc BlueActions.withdraw} */
  withdraw(
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly reallocations?: Iterable<VaultV2BlueReallocation>;
      /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost. */
      readonly maxPenalty?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams &
      AssetsOrSharesArgs,
  ) {
    return this.withdrawPrepared(this.parseWithdrawParams(params));
  }

  private parseWithdrawParams(
    params: Parameters<BlueActions["withdraw"]>[0],
  ): BlueWithdrawInput & ReferenceTimestampParams {
    const { userAddress, positionData } = params;
    const metadata = resolveTransactionMetadata(
      this.client.options.metadata,
      params.now,
    );
    const createdAt = params.now ?? Time.timestamp();
    const normalized = this.validateWriteCommon(params, createdAt);
    const assets = ("assets" in params ? params.assets : undefined) ?? 0n;
    const shares = ("shares" in params ? params.shares : undefined) ?? 0n;
    const lowerAssets = parseNonnegative("assets", assets);
    const lowerShares = parseNonnegative("shares", shares);
    const mode = parseBlueWithdrawMode(this.parsedMarket, {
      withdrawAssets: assets,
      withdrawShares: shares,
      field: "assets or shares",
    });
    if (positionData == null) {
      throw new MissingAccrualPositionError(this.parsedMarket.id);
    }
    // Reject a snapshot for another user or market.
    validateAccrualPosition({
      positionData,
      expectedMarketId: this.parsedMarket.id,
      expectedUser: userAddress,
    });
    if (shares > 0n) {
      // Reject a withdrawal larger than the supplied share balance.
      validateWithdrawShares({
        positionData,
        withdrawShares: shares,
        marketId: this.parsedMarket.id,
      });
    } else {
      // Reject a withdrawal larger than the supplied asset balance.
      validateWithdrawAmount({
        positionData,
        withdrawAssets: assets,
        marketId: this.parsedMarket.id,
      });
    }
    const allocations = parseBlueWithdrawPenalty(
      parseBlueAllocations([...(params.reallocations ?? [])], {
        marketParams: this.parsedMarket,
        maxPenalty: params.maxPenalty,
      }),
      mode,
    );
    const reallocationPenaltyAssets = allocations.penaltyAssets;
    const expectedWithdrawAssets =
      assets > 0n ? assets : positionData.market.toSupplyAssets(shares, "Down");
    if (shares > 0n && reallocationPenaltyAssets > expectedWithdrawAssets) {
      throw new InputExceedsMaxError({
        field: "reallocationPenaltyAssets",
        value: reallocationPenaltyAssets,
        max: expectedWithdrawAssets,
      });
    }

    const input: Omit<BlueWithdrawInput & ReferenceTimestampParams, symbol> = {
      ...normalized,
      chainId: this.chainId,
      userAddress,
      marketParams: this.parsedMarket,
      now: params.now,
      metadata,
      publicAllocations: allocations.publicAllocations,
      reallocationPenaltyAssets,
      withdrawAssets: parseUint256Max("withdrawAssets", lowerAssets),
      withdrawShares: parseUint256Max("withdrawShares", lowerShares),
    };
    return input as BlueWithdrawInput & ReferenceTimestampParams;
  }

  private withdrawPrepared(
    parsed: BlueWithdrawInput & ReferenceTimestampParams,
  ) {
    const { userAddress, deadline } = parsed;
    return {
      getRequirements: async () => {
        const chainCheck = createChainCheck(
          this.client.viemClient,
          this.chainId,
        );
        const now = parsed.now ?? Time.timestamp();
        // Reject expiry before continuing this call.
        this.validateDeadline(deadline, now);
        // Reject missing write targets before resolving requirements.
        await this.assertWriteTargets(chainCheck);
        return this.getAuthorizationRequirements(chainCheck, {
          userAddress,
          deadline,
          now,
        });
      },
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const { authorization } = selectBlueBundlesV1RequirementSignatures(
          signatures,
          {
            authorization: true,
          },
        );
        return buildBlueWithdraw(parsed, {
          authorizationSignature: authorization,
        });
      },
    };
  }

  /** {@inheritDoc BlueActions.withdrawBuyCallback} */
  withdrawBuyCallback(
    params: {
      readonly userAddress: Address;
      readonly callbackAddress: Address;
      readonly positionData: AccrualPosition;
    } & ReferenceTimestampParams,
  ): ActionOutput<BlueWithdrawBuyCallbackAction, undefined, undefined> {
    return this.withdrawBuyCallbackPrepared(
      this.parseWithdrawBuyCallbackParams(params),
    );
  }

  private parseWithdrawBuyCallbackParams(
    params: Parameters<BlueActions["withdrawBuyCallback"]>[0],
  ): BlueWithdrawBuyCallbackInput & { readonly factory: Address } {
    const metadata = resolveTransactionMetadata(
      this.client.options.metadata,
      params.now,
    );
    const { userAddress, callbackAddress, positionData } = params;
    // Reject cross-chain inputs before continuing.
    validateChainId(this.client.viemClient.chain?.id, this.chainId);
    if (positionData == null) {
      throw new MissingAccrualPositionError(this.parsedMarket.id);
    }
    // Reject a snapshot for another user or market.
    validateAccrualPosition({
      positionData,
      expectedMarketId: this.parsedMarket.id,
      expectedUser: callbackAddress,
    });
    const shares = positionData.supplyShares;
    if (shares === 0n) {
      throw new EmptyBlueSupplyPositionError({
        market: this.parsedMarket.id,
        user: callbackAddress,
      });
    }

    const assets = positionData.supplyAssets;
    const liquidity = positionData.market.liquidity;
    if (assets > liquidity) {
      throw new InsufficientBlueLiquidityError({
        market: this.parsedMarket.id,
        assets,
        liquidity,
      });
    }

    const blue = getChainAddress(this.chainId, "blue");
    const factory = getChainAddress(
      this.chainId,
      "midnightBlueBuyCallbackFactory",
    );
    const boundedShares = parseUint256("shares", shares);
    if (boundedShares === 0n) {
      throw new NonPositiveInputError("shares", boundedShares);
    }
    return {
      marketParams: this.parsedMarket,
      callbackAddress,
      userAddress,
      shares: boundedShares,
      metadata,
      to: blue,
      factory,
    } as BlueWithdrawBuyCallbackInput & { readonly factory: Address };
  }

  private withdrawBuyCallbackPrepared(
    parsed: BlueWithdrawBuyCallbackInput & { readonly factory: Address },
  ) {
    const { userAddress, callbackAddress, factory, to: blue } = parsed;
    const tx = buildBlueWithdrawBuyCallback(parsed);
    return {
      getRequirements: async () => {
        const chainCheck = createChainCheck(
          this.client.viemClient,
          this.chainId,
        );
        const viemClient = this.client.viemClient;
        // Confirm the RPC chain before prerequisite reads.
        await chainCheck();
        // Reject missing registry contracts before prerequisite reads.
        await assertRegistryTargetsHaveCode(
          viemClient,
          this.chainId,
          [
            { role: "blue", address: blue },
            { role: "midnightBlueBuyCallbackFactory", address: factory },
          ],
          chainCheck,
        );
        // Check the factory first: OWNER() on an arbitrary address can revert or lie.
        const isBlueBuyCallback = await readContract(viemClient, {
          address: factory,
          abi: midnightBlueBuyCallbackFactoryAbi,
          functionName: "isBlueBuyCallback",
          args: [callbackAddress],
        });
        if (!isBlueBuyCallback) {
          throw new NotBlueBuyCallbackError(callbackAddress);
        }
        const [owner, isAuthorized] = await Promise.all([
          readContract(viemClient, {
            address: callbackAddress,
            abi: midnightBlueBuyCallbackAbi,
            functionName: "OWNER",
          }),
          readContract(viemClient, {
            address: blue,
            abi: blueAbi,
            functionName: "isAuthorized",
            args: [callbackAddress, userAddress],
          }),
        ]);
        if (!isAddressEqual(owner, userAddress)) {
          throw new BlueBuyCallbackOwnerMismatchError({
            callback: callbackAddress,
            owner,
            userAddress,
          });
        }
        if (!isAuthorized) {
          throw new BlueBuyCallbackUnauthorizedError({
            callback: callbackAddress,
            userAddress,
          });
        }
        return [];
      },
      buildTx: () => tx,
    };
  }

  /** {@inheritDoc BlueActions.supplyCollateral} */
  supplyCollateral(
    params: {
      readonly userAddress: Address;
      readonly collateralAssets: bigint;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ): ActionOutput<
    BlueSupplyCollateralAction,
    readonly RequirementSignature[],
    BlueTokenRequirementsParams
  > {
    return this.supplyCollateralPrepared(
      this.parseSupplyCollateralParams(params),
    );
  }

  private parseSupplyCollateralParams(
    params: Parameters<BlueActions["supplyCollateral"]>[0],
  ): BlueSupplyCollateralInput & ReferenceTimestampParams {
    const {
      userAddress,
      collateralAssets,
      nativeAmount,
      deadline,
      referralFeePct,
      referralFeeRecipient,
    } = params;
    return {
      ...this.parseSupplyCollateralBorrowParams({
        now: params.now,
        userAddress,
        collateralAssets,
        borrowAssets: 0n,
        nativeAmount,
        deadline,
        referralFeePct,
        referralFeeRecipient,
      }),
      borrowAssets: 0n,
    };
  }

  private supplyCollateralPrepared(
    parsed: BlueSupplyCollateralInput & ReferenceTimestampParams,
  ) {
    const combinedAction = this.supplyCollateralBorrowPrepared(parsed);
    return {
      getRequirements: combinedAction.getRequirements,
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const transaction = combinedAction.buildTx(signatures);
        return deepFreeze({
          ...transaction,
          action: {
            ...transaction.action,
            type: "blueSupplyCollateral" as const,
          },
        });
      },
    };
  }

  /** {@inheritDoc BlueActions.borrow} */
  borrow(
    params: {
      readonly userAddress: Address;
      readonly borrowAssets: bigint;
      readonly positionData: AccrualPosition;
      readonly reallocations?: Iterable<VaultV2BlueReallocation>;
      /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost. */
      readonly maxPenalty?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ): ActionOutput<
    BlueBorrowAction,
    readonly RequirementSignature[],
    undefined
  > {
    return this.borrowPrepared(this.parseBorrowParams(params));
  }

  private parseBorrowParams(
    params: Parameters<BlueActions["borrow"]>[0],
  ): BlueBorrowInput & ReferenceTimestampParams {
    const {
      userAddress,
      borrowAssets,
      positionData,
      reallocations,
      maxPenalty,
      deadline,
      referralFeePct,
      referralFeeRecipient,
    } = params;
    const normalizedReallocations = [...(reallocations ?? [])];
    return {
      ...this.parseSupplyCollateralBorrowParams({
        now: params.now,
        userAddress,
        collateralAssets: 0n,
        borrowAssets,
        positionData,
        reallocations: normalizedReallocations,
        maxPenalty,
        deadline,
        referralFeePct,
        referralFeeRecipient,
      }),
      collateralAssets: 0n,
    };
  }

  private borrowPrepared(parsed: BlueBorrowInput & ReferenceTimestampParams) {
    const combinedAction = this.supplyCollateralBorrowPrepared(parsed);
    return {
      getRequirements: () => combinedAction.getRequirements(),
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const transaction = combinedAction.buildTx(signatures);
        return deepFreeze({
          ...transaction,
          action: { ...transaction.action, type: "blueBorrow" as const },
        });
      },
    };
  }

  /** {@inheritDoc BlueActions.repay} */
  repay(
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams &
      (
        | { readonly repayAssets: bigint; readonly repayShares?: never }
        | { readonly repayShares: bigint; readonly repayAssets?: never }
      ),
  ): ActionOutput<
    BlueRepayAction,
    readonly RequirementSignature[],
    BlueTokenRequirementsParams
  > {
    return this.repayPrepared(this.parseRepayParams(params));
  }

  private parseRepayParams(
    params: Parameters<BlueActions["repay"]>[0],
  ): BlueRepayOnlyInput & ReferenceTimestampParams {
    return {
      ...this.parseRepayWithdrawCollateralParams({
        now: params.now,
        ...params,
        collateralAssets: 0n,
      }),
      collateralAssets: 0n,
    };
  }

  private repayPrepared(parsed: BlueRepayOnlyInput & ReferenceTimestampParams) {
    const combinedAction = this.repayWithdrawCollateralPrepared(parsed);
    return {
      getRequirements: combinedAction.getRequirements,
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const transaction = combinedAction.buildTx(signatures);
        return deepFreeze({
          ...transaction,
          action: { ...transaction.action, type: "blueRepay" as const },
        });
      },
    };
  }

  /** {@inheritDoc BlueActions.withdrawCollateral} */
  withdrawCollateral(
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly collateralAssets: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ): ActionOutput<
    BlueWithdrawCollateralAction,
    readonly RequirementSignature[],
    undefined
  > {
    return this.withdrawCollateralPrepared(
      this.parseWithdrawCollateralParams(params),
    );
  }

  private parseWithdrawCollateralParams(
    params: Parameters<BlueActions["withdrawCollateral"]>[0],
  ): BlueWithdrawCollateralInput & ReferenceTimestampParams {
    const {
      userAddress,
      positionData,
      collateralAssets,
      deadline,
      referralFeePct,
      referralFeeRecipient,
    } = params;
    return {
      ...this.parseRepayWithdrawCollateralParams({
        now: params.now,
        userAddress,
        positionData,
        repayAssets: 0n,
        collateralAssets,
        deadline,
        referralFeePct,
        referralFeeRecipient,
      }),
      repayAssets: 0n,
      repayShares: 0n,
      maxRepayAssets: 0n,
      hasRepay: false,
    };
  }

  private withdrawCollateralPrepared(
    parsed: BlueWithdrawCollateralInput & ReferenceTimestampParams,
  ) {
    const combinedAction = this.repayWithdrawCollateralPrepared(parsed);
    return {
      getRequirements: () => combinedAction.getRequirements(),
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const transaction = combinedAction.buildTx(signatures);
        return deepFreeze({
          ...transaction,
          action: {
            ...transaction.action,
            type: "blueWithdrawCollateral" as const,
          },
        });
      },
    };
  }

  /** {@inheritDoc BlueActions.repayWithdrawCollateral} */
  repayWithdrawCollateral(
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly collateralAssets: bigint;
      readonly nativeAmount?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams &
      (
        | { readonly repayAssets: bigint; readonly repayShares?: never }
        | { readonly repayShares: bigint; readonly repayAssets?: never }
        | { readonly repayAssets?: undefined; readonly repayShares?: undefined }
      ),
  ) {
    return this.repayWithdrawCollateralPrepared(
      this.parseRepayWithdrawCollateralParams(params),
    );
  }

  private parseRepayWithdrawCollateralParams(
    params: Parameters<BlueActions["repayWithdrawCollateral"]>[0],
  ): BlueRepayInput & ReferenceTimestampParams {
    const {
      userAddress,
      positionData,
      collateralAssets,
      nativeAmount,
      deadline,
    } = params;
    const metadata = resolveTransactionMetadata(
      this.client.options.metadata,
      params.now,
    );
    const createdAt = params.now ?? Time.timestamp();
    const normalized = this.validateWriteCommon(params, createdAt);
    const repayAssets = params.repayAssets ?? 0n;
    const repayShares = params.repayShares ?? 0n;
    const lowerRepayAssets = parseNonnegative("repayAssets", repayAssets);
    const lowerRepayShares = parseNonnegative("repayShares", repayShares);
    const lowerCollateralAssets = parseNonnegative(
      "collateralAssets",
      collateralAssets,
    );
    const mode = parseBlueRepayMode(this.parsedMarket, {
      repayAssets,
      repayShares,
      collateralAssets,
    });
    const referralFeePct = normalized.referralFeePct;
    const hasRepay = repayAssets > 0n || repayShares > 0n;
    if (positionData == null) {
      throw new MissingAccrualPositionError(this.parsedMarket.id);
    }
    // Reject a snapshot for another user or market.
    validateAccrualPosition({
      positionData,
      expectedMarketId: this.parsedMarket.id,
      expectedUser: userAddress,
    });

    const { simulatedRepayShares, accruedPosition, expectedRepayAssets } =
      quoteBlueRepay({
        marketId: this.parsedMarket.id,
        positionData,
        repayAssets,
        repayShares,
        deadline,
        now: createdAt,
        healthTimestamp:
          collateralAssets > 0n
            ? getBlueBundlesV1QuoteTimestamp({
                lastUpdate: positionData.market.lastUpdate,
                now: createdAt,
                deadline,
              })
            : undefined,
      });
    const maxRepayAssets =
      expectedRepayAssets +
      getBlueBundlesV1ReferralFeeAssets(expectedRepayAssets, referralFeePct);
    const nativeValue = parseNativeFunding({
      chainId: this.chainId,
      token: this.parsedMarket.loanToken,
      fundedAmount: maxRepayAssets,
      nativeAmount,
    });

    let maxLtv = maxUint256;
    if (collateralAssets > 0n) {
      const postRepayPosition = hasRepay
        ? accruedPosition.repay(repayAssets, simulatedRepayShares).position
        : accruedPosition;
      // Reject collateral withdrawal that would leave unsafe debt.
      maxLtv = getPositionHealthAfterWithdrawMaxLtv({
        positionData: postRepayPosition,
        withdrawAmount: collateralAssets,
        lltv: this.parsedMarket.lltv,
        marketId: this.parsedMarket.id,
        unboundedDeadline: isUnboundedBlueBundlesV1Deadline({
          lastUpdate: positionData.market.lastUpdate,
          now: createdAt,
          deadline,
        }),
      });
    }

    const legs = {
      ...normalized,
      chainId: this.chainId,
      userAddress,
      marketParams: this.parsedMarket,
      now: params.now,
      metadata,
      repayAssets: parseUint256Max("repayAssets", lowerRepayAssets),
      repayShares: parseUint256Max("repayShares", lowerRepayShares),
      collateralAssets: parseUint256Max(
        "collateralAssets",
        lowerCollateralAssets,
      ),
      maxLtv: parseUint256("maxLtv", maxLtv),
      hasRepay,
      minimumRepayAssets:
        repayAssets +
        getBlueBundlesV1ReferralFeeAssets(repayAssets, referralFeePct),
    };
    const cap = parseBlueRepayCap(
      mode,
      parseUint256("maxRepayAssets", maxRepayAssets),
    );
    const coveredCap = parseBlueRepayCoverage(legs, cap);
    const input: Omit<BlueRepayInput & ReferenceTimestampParams, symbol> = {
      ...legs,
      maxRepayAssets: coveredCap,
      value: nativeValue,
    };
    return input as BlueRepayInput & ReferenceTimestampParams;
  }

  private repayWithdrawCollateralPrepared(
    parsed: BlueRepayInput & ReferenceTimestampParams,
  ) {
    const {
      userAddress,
      collateralAssets,
      deadline,
      hasRepay,
      maxRepayAssets,
      value: nativeValue,
      marketParams,
    } = parsed;
    return {
      getRequirements: async (
        requirementsParams?: BlueTokenRequirementsParams,
      ): Promise<readonly ActionRequirement[]> => {
        const chainCheck = createChainCheck(
          this.client.viemClient,
          this.chainId,
        );
        const now = parsed.now ?? Time.timestamp();
        // Reject expiry before continuing this call.
        this.validateDeadline(deadline, now);
        const nativeOnly = nativeValue > 0n && collateralAssets === 0n;
        await this.assertWriteTargets(chainCheck, nativeOnly);
        const [tokenRequirements, authorizationRequirements] =
          await Promise.all([
            hasRepay && nativeValue === 0n
              ? this.getTokenRequirements(chainCheck, {
                  token: marketParams.loanToken,
                  amount: maxRepayAssets,
                  userAddress,
                  deadline,
                  now,
                  useSimplePermit: requirementsParams?.useSimplePermit,
                })
              : Promise.resolve([]),
            collateralAssets > 0n
              ? this.getAuthorizationRequirements(chainCheck, {
                  userAddress,
                  deadline,
                  now,
                })
              : Promise.resolve([]),
          ]);
        return [...tokenRequirements, ...authorizationRequirements];
      },
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const { token, authorization } =
          selectBlueBundlesV1RequirementSignatures(signatures, {
            token: hasRepay && nativeValue === 0n,
            authorization: collateralAssets > 0n,
          });
        return buildBlueRepayWithdrawCollateral(parsed, {
          requirementSignature: token,
          authorizationSignature: authorization,
          signatureFunding: true,
        });
      },
    };
  }

  /** {@inheritDoc BlueActions.supplyCollateralBorrow} */
  supplyCollateralBorrow(
    params: {
      readonly userAddress: Address;
      readonly collateralAssets: bigint;
      readonly borrowAssets: bigint;
      readonly positionData?: AccrualPosition;
      readonly nativeAmount?: bigint;
      readonly reallocations?: Iterable<VaultV2BlueReallocation>;
      /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost. */
      readonly maxPenalty?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) {
    return this.supplyCollateralBorrowPrepared(
      this.parseSupplyCollateralBorrowParams(params),
    );
  }

  private parseSupplyCollateralBorrowParams(
    params: Parameters<BlueActions["supplyCollateralBorrow"]>[0],
  ): BlueSupplyCollateralBorrowInput & ReferenceTimestampParams {
    const { userAddress, collateralAssets, borrowAssets, positionData } =
      params;
    const metadata = resolveTransactionMetadata(
      this.client.options.metadata,
      params.now,
    );
    const createdAt = params.now ?? Time.timestamp();
    const normalized = this.validateWriteCommon(params, createdAt);
    const lowerCollateralAssets = parseNonnegative(
      "collateralAssets",
      collateralAssets,
    );
    const lowerBorrowAssets = parseNonnegative("borrowAssets", borrowAssets);
    if (collateralAssets === 0n && borrowAssets === 0n) {
      throw new NonPositiveInputError("collateralAssets or borrowAssets", 0n);
    }
    const mode = parseBlueSupplyCollateralBorrowMode({
      collateralAssets,
      borrowAssets,
      reallocations: [...(params.reallocations ?? [])],
      maxPenalty: params.maxPenalty,
    });
    const allocations = parseBlueSupplyCollateralBorrowAllocations(
      this.parsedMarket,
      mode,
    );
    let maxLtv = maxUint256;
    if (borrowAssets > 0n) {
      if (positionData == null) {
        throw new MissingAccrualPositionError(this.parsedMarket.id);
      }
      // Reject a snapshot for another user or market.
      validateAccrualPosition({
        positionData,
        expectedMarketId: this.parsedMarket.id,
        expectedUser: userAddress,
      });
      // Reject resulting debt above the buffered LLTV.
      const horizon = {
        lastUpdate: positionData.market.lastUpdate,
        now: createdAt,
        deadline: normalized.deadline,
      };
      maxLtv = getPositionHealthMaxLtv({
        positionData: positionData.accrueInterest(
          getBlueBundlesV1QuoteTimestamp(horizon),
        ),
        additionalCollateral: collateralAssets,
        borrowAmount: borrowAssets,
        marketId: this.parsedMarket.id,
        lltv: this.parsedMarket.lltv,
        unboundedDeadline: isUnboundedBlueBundlesV1Deadline(horizon),
      });
    }
    const nativeValue = parseNativeFunding({
      chainId: this.chainId,
      token: this.parsedMarket.collateralToken,
      fundedAmount: collateralAssets,
      nativeAmount: params.nativeAmount,
    });
    const input: Omit<
      BlueSupplyCollateralBorrowInput & ReferenceTimestampParams,
      symbol
    > = {
      ...normalized,
      chainId: this.chainId,
      userAddress,
      marketParams: this.parsedMarket,
      now: params.now,
      metadata,
      publicAllocations: allocations.publicAllocations,
      reallocationPenaltyAssets: allocations.penaltyAssets,
      value: nativeValue,
      collateralAssets: parseUint256Max(
        "collateralAssets",
        lowerCollateralAssets,
      ),
      borrowAssets: parseUint256Max("borrowAssets", lowerBorrowAssets),
      maxLtv: parseUint256("maxLtv", maxLtv),
    };
    return input as BlueSupplyCollateralBorrowInput & ReferenceTimestampParams;
  }

  private supplyCollateralBorrowPrepared(
    parsed: BlueSupplyCollateralBorrowInput & ReferenceTimestampParams,
  ) {
    const {
      userAddress,
      collateralAssets,
      borrowAssets,
      deadline,
      value: nativeValue,
      marketParams,
    } = parsed;
    return {
      getRequirements: async (
        requirementsParams?: BlueTokenRequirementsParams,
      ): Promise<readonly ActionRequirement[]> => {
        const chainCheck = createChainCheck(
          this.client.viemClient,
          this.chainId,
        );
        const now = parsed.now ?? Time.timestamp();
        // Reject expiry before continuing this call.
        this.validateDeadline(deadline, now);
        // Native-only funding has no token or authorization chain check.
        await this.assertWriteTargets(
          chainCheck,
          nativeValue > 0n && borrowAssets === 0n,
        );
        const [tokenRequirements, authorizationRequirements] =
          await Promise.all([
            collateralAssets > 0n && nativeValue === 0n
              ? this.getTokenRequirements(chainCheck, {
                  token: marketParams.collateralToken,
                  amount: collateralAssets,
                  userAddress,
                  deadline,
                  now,
                  useSimplePermit: requirementsParams?.useSimplePermit,
                })
              : Promise.resolve([]),
            borrowAssets > 0n
              ? this.getAuthorizationRequirements(chainCheck, {
                  userAddress,
                  deadline,
                  now,
                })
              : Promise.resolve([]),
          ]);
        return [...tokenRequirements, ...authorizationRequirements];
      },
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const { token, authorization } =
          selectBlueBundlesV1RequirementSignatures(signatures, {
            token: collateralAssets > 0n && nativeValue === 0n,
            authorization: borrowAssets > 0n,
          });
        return buildBlueSupplyCollateralBorrow(parsed, {
          requirementSignature: token,
          authorizationSignature: authorization,
        });
      },
    };
  }

  /** {@inheritDoc BlueActions.refinance} */
  refinance(
    params: {
      readonly userAddress: Address;
      readonly positionData: AccrualPosition;
      readonly destination: {
        readonly marketParams: MarketParams;
        readonly positionData: AccrualPosition;
      };
      readonly reallocations?: Iterable<VaultV2BlueReallocation>;
      /** Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound the total penalty added to destination debt. */
      readonly maxPenalty?: bigint;
      readonly deadline: bigint;
      readonly referralFeePct?: bigint;
      readonly referralFeeRecipient?: Address;
    } & ReferenceTimestampParams,
  ) {
    return this.refinancePrepared(this.parseRefinanceParams(params));
  }

  private parseRefinanceParams(
    params: Parameters<BlueActions["refinance"]>[0],
  ): BlueRefinanceInput & ReferenceTimestampParams {
    const { userAddress, positionData, destination } = params;
    const metadata = resolveTransactionMetadata(
      this.client.options.metadata,
      params.now,
    );
    const createdAt = params.now ?? Time.timestamp();
    const normalized = this.validateWriteCommon(params, createdAt);
    const destinationMarketParams = parseBlueMarket(destination.marketParams);
    const referralFeePct = normalized.referralFeePct;
    if (positionData == null) {
      throw new MissingAccrualPositionError(this.parsedMarket.id);
    }
    // Reject a snapshot for another user or market.
    validateAccrualPosition({
      positionData,
      expectedMarketId: this.parsedMarket.id,
      expectedUser: userAddress,
    });
    if (positionData.borrowShares <= 0n) {
      throw new NonPositiveInputError(
        "positionData.borrowShares",
        positionData.borrowShares,
      );
    }
    const markets = parseBlueRefinanceMarkets({
      sourceMarketParams: this.parsedMarket,
      destinationMarketParams,
    });
    if (destination.positionData == null) {
      throw new MissingAccrualPositionError(destinationMarketParams.id);
    }
    // Reject a snapshot for another user or market.
    validateAccrualPosition({
      positionData: destination.positionData,
      expectedMarketId: destinationMarketParams.id,
      expectedUser: userAddress,
    });

    const allocations = parseBlueAllocations(
      [...(params.reallocations ?? [])],
      {
        marketParams: markets.destinationMarketParams,
        maxPenalty: params.maxPenalty,
      },
    );
    const maxLtv = validateBlueRefinanceQuote({
      destinationMarketParams,
      sourcePosition: positionData,
      destinationPosition: destination.positionData,
      penaltyAssets: allocations.penaltyAssets,
      referralFeePct,
      now: createdAt,
      deadline: normalized.deadline,
    });

    const input: Omit<BlueRefinanceInput & ReferenceTimestampParams, symbol> = {
      ...markets,
      ...normalized,
      chainId: this.chainId,
      userAddress,
      now: params.now,
      metadata,
      publicAllocations: allocations.publicAllocations,
      reallocationPenaltyAssets: allocations.penaltyAssets,
      maxLtv: parseUint256("maxLtv", maxLtv),
    };
    return input as BlueRefinanceInput & ReferenceTimestampParams;
  }

  private refinancePrepared(
    parsed: BlueRefinanceInput & ReferenceTimestampParams,
  ) {
    const { userAddress, deadline } = parsed;
    return {
      getRequirements: async () => {
        const chainCheck = createChainCheck(
          this.client.viemClient,
          this.chainId,
        );
        const now = parsed.now ?? Time.timestamp();
        // Reject expiry before continuing this call.
        this.validateDeadline(deadline, now);
        // Reject missing write targets before resolving requirements.
        await this.assertWriteTargets(chainCheck);
        return this.getAuthorizationRequirements(chainCheck, {
          userAddress,
          deadline,
          now,
        });
      },
      buildTx: (signatures?: readonly RequirementSignature[]) => {
        const { authorization } = selectBlueBundlesV1RequirementSignatures(
          signatures,
          {
            authorization: true,
          },
        );
        return buildBlueRefinance(parsed, {
          authorizationSignature: authorization,
        });
      },
    };
  }

  /**
   * Fetches Vault V2 BluePublicAllocator state for this target market.
   *
   * Reads the target Morpho Blue market, each Vault V2 accrual tree, and each
   * vault's BluePublicAllocator permissions and allocation caps at one block.
   * The snapshot keeps the fetched block's timestamp as its default planning time.
   * It always records Blue's loan-token balance in `blueBalances` at that
   * block, so balance-based rejection applies to plans from this fetcher.
   * Sizing has zero margin over that snapshot balance; activity on other Blue
   * markets with the same loan token can make a plan revert. Refetch close to
   * submission; there is no balance-buffer option.
   * Hand-built data without a balance uses summed snapshot-market liquidity
   * only to size plans and may add about the penalty in extra paid assets.
   *
   * @param params.vaultAddresses - Vault V2 addresses to inspect for market or idle liquidity.
   * @param params.block.number - Block number used for every RPC read.
   * @param params.block.timestamp - Unix timestamp in seconds of the fetched block. Stored on the snapshot and used as the
   *   planning timestamp when `options.timestamp` is omitted, never earlier than the latest market/vault
   *   `lastUpdate`. An explicit `options.timestamp` is used as given.
   * @returns A `VaultV2BlueReallocationData` snapshot ready for {@link getVaultV2BlueReallocations}.
   * @throws {ChainIdMismatchError} when the client declares another chain or its RPC reports another
   *   chain via `eth_chainId`.
   * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
   * @throws {UnknownAddressError} when the chain has no BluePublicAllocator deployment.
   * @throws {UnknownBlueFactory} when the chain has no Vault V2 factory.
   * @throws {UnknownBlueOfFactory} when a requested address is not a Vault V2 from that factory.
   * @throws {UnsupportedBlueVaultV2AdapterError} when a vault contains an unsupported adapter.
   * @throws {UnknownTokenError} when a vault's share token has unusable decimals.
   * @throws {MalformedTokenMetadataError} when the share token's `eip712Domain()` or
   *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
   *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
   * @throws {viem.BaseError} when the `eth_chainId` request fails or a later RPC or contract read
   *   fails with no fallback left.
   * @example
   * ```ts
   * import { markets } from "@morpho-org/morpho-test";
   * import { createPublicClient, http } from "viem";
   * import { mainnet } from "viem/chains";
   * import { morphoViemExtension } from "@morpho-org/morpho-sdk";
   * import type { VaultV2BlueReallocationData } from "@morpho-org/morpho-sdk/entities";
   *
   * const client = createPublicClient({ chain: mainnet, transport: http() })
   *   .extend(morphoViemExtension());
   * const market = client.morpho.blue(markets[mainnet.id].usdc_wbtc, mainnet.id);
   * const block = await client.getBlock();
   * const keyrockUsdcVaultV2 = "0x04422053aDDbc9bB2759b248B574e3FCA76Bc145";
   * const data: VaultV2BlueReallocationData =
   *   await market.getVaultV2BlueReallocationData({
   *     vaultAddresses: [keyrockUsdcVaultV2],
   *     block,
   *   });
   * ```
   */
  async getVaultV2BlueReallocationData({
    vaultAddresses,
    block,
  }: {
    vaultAddresses: readonly Address[];
    block: {
      readonly number: bigint;
      readonly timestamp: bigint;
    };
  }): Promise<VaultV2BlueReallocationData> {
    // Confirm the RPC chain before prerequisite reads.
    await createChainCheck(this.client.viemClient, this.chainId)();

    const client = this.client.viemClient;
    const fetchParams = {
      blockNumber: block.number,
      chainId: this.chainId,
      deployless: this.client.options.supportDeployless,
    };
    const [targetMarket, vaultEntries, blueBalance] = await Promise.all([
      fetchMarket(this.parsedMarket.id, client, fetchParams),
      Promise.all(
        vaultAddresses.map(async (address) => {
          const vault = await fetchAccrualVaultV2(address, client, fetchParams);
          const publicAllocatorData = await fetchVaultV2BluePublicAllocatorData(
            vault,
            client,
            {
              ...fetchParams,
              targetMarketParams: new MarketParams(this.parsedMarket),
            },
          );
          return { publicAllocatorData, vault };
        }),
      ),
      readContract(client, {
        address: this.parsedMarket.loanToken,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [getChainAddresses(this.chainId).blue],
        blockNumber: block.number,
      }),
    ]);

    return new VaultV2BlueReallocationData({
      chainId: this.chainId,
      timestamp: block.timestamp,
      blueBalances: { [this.parsedMarket.loanToken]: blueBalance },
      markets: { [targetMarket.id]: targetMarket },
      vaults: Object.fromEntries(
        vaultEntries.map(({ vault }) => [vault.address, vault]),
      ),
      allocations: Object.fromEntries(
        vaultEntries.map(({ publicAllocatorData, vault }) => [
          vault.address,
          publicAllocatorData.allocations,
        ]),
      ),
      publicAllocatorConfigs: Object.fromEntries(
        vaultEntries.map(({ publicAllocatorData, vault }) => [
          vault.address,
          publicAllocatorData.publicAllocatorConfig,
        ]),
      ),
      activeAdapters: Object.fromEntries(
        vaultEntries.map(({ publicAllocatorData, vault }) => [
          vault.address,
          publicAllocatorData.activeAdapters,
        ]),
      ),
      marketPublicAllocatorConfigs: Object.fromEntries(
        vaultEntries.map(({ publicAllocatorData, vault }) => [
          vault.address,
          publicAllocatorData.marketPublicAllocatorConfigs,
        ]),
      ),
    });
  }

  /**
   * Computes Vault V2 BluePublicAllocator reallocations for this market.
   * Market/vault state and returned post-state stay at `options.timestamp`;
   * only target-market cap checks reserve interest on the vault's existing
   * allocation through `timestamp + capAccrualBuffer` (two hours by default;
   * `0n` disables it). For market-source reallocations the source position's
   * interest is also reserved on cap ids shared with the target, and reserves
   * persist across every leg of a plan. Operation plans keep
   * `allocatorCapHeadroom` (1% of the cap by default) free under each target
   * BluePublicAllocator cap unless the operation shortfall needs it.
   * With an explicit `blueBalances` value, plans are rejected when Blue cannot
   * fund the penalty flash loan, an earlier market-sourced withdrawal, or the
   * final transfer. A missing balance uses summed snapshot-market liquidity
   * only to size plans and may make them larger; it cannot cause a balance-based
   * rejection.
   * For `refinance`, compute the plan on the destination-market handle (for
   * example, `client.morpho.blue(destination.marketParams, chainId)`), not the
   * source-market handle. Pass the source position's `borrowAssets` accrued to
   * the resolved plan expiry (or the required action deadline for entity
   * `refinance`) as `operation.amount`. With
   * `minTs = max(now, source.lastUpdate, destination.lastUpdate)`, the horizon is
   * `max(minTs, resolved expiry)`. For `prepareBlueRefinance`, omitted `expiresAt`
   * resolves to `now + 2h`, not `minTs + 2h`. Only when the resolved expiry exceeds
   * `minTs + 365 days`, use `minTs + 2h` for unlimited-deadline sentinel
   * compatibility. The optional `operation.referralFeePct` is WAD-scaled.
   * The planner includes the referral fee and its own planned allocator-leg
   * penalties in destination debt. Refinance never uses vaults with a 100%
   * penalty. When executing the returned reallocations, pass the same explicit
   * maxPenalty to borrow, supplyCollateralBorrow, withdraw, or refinance.
   *
   * @param params.reallocationData - State returned by {@link getVaultV2BlueReallocationData}.
   * @param params.options - Optional allocator discovery controls and operation to support.
   * @returns Action-ready reallocations and their post-simulation state.
   * @throws {InvalidBigIntInputError} when options.maxPenalty is supplied but is not a bigint.
   * @throws {ChainIdMismatchError} when `reallocationData` belongs to another chain.
   * @throws {UnsupportedBlueMarketIrmError} when a market with positive debt uses an unsupported IRM.
   * @throws {NegativeInputError} when the cap-accrual buffer, allocator cap headroom, utilization, penalty limit, or referral-fee percentage is negative.
   * @throws {InputExceedsMaxError} when the allocator cap headroom, a utilization, or a penalty limit exceeds WAD, or a selected borrow/withdraw plan otherwise covers its shortfall but its planned penalty exceeds the operation amount.
   * @throws {ReferralFeePctExceededError} when the referral-fee percentage is at least WAD.
   * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
   * @throws {NonPositiveInputError} when an enabled operation amount is not positive.
   * @throws {UnknownReallocationMarketError} when a required market is absent.
   * @throws {UnknownReallocationVaultError} when configured vault state is absent.
   * @throws {UnknownReallocationPublicAllocatorConfigError} when allocator authorization state is absent.
   * @throws {UnknownReallocationActiveAdaptersError} when active-adapter state is absent.
   * @throws {UnknownReallocationMarketPublicAllocatorConfigError} when an adapter-market allocator configuration is absent.
   * @throws {UnknownReallocationAllocationError} when required allocation state is absent.
   * @throws {ReallocationAdapterSupplySharesUnderflowError} when an inconsistent adapter snapshot underflows during the final transition.
   * @throws {ReallocationAllocationUnderflowError} when an inconsistent allocation snapshot underflows during the final transition.
   * @throws {InsufficientSharedLiquidityError} when selected liquidity cannot cover the operation shortfall or refinance penalties, or an explicit Blue balance cannot fund a required transfer.
   * @throws {ReallocationWithdrawExceedsMarketSupplyError} when a withdrawal exceeds market supply.
   * @example
   * ```ts
   * const result = market.getVaultV2BlueReallocations({
   *   reallocationData,
   *   options: { operation: { type: "borrow", amount: 1_000_000n } },
   * });
   * ```
   */
  getVaultV2BlueReallocations({
    reallocationData,
    options,
  }: VaultV2BlueReallocationsParams): {
    readonly reallocations: readonly VaultV2BlueReallocation[];
    readonly data: VaultV2BlueReallocationData;
  } {
    // Reject cross-chain inputs before continuing.
    validateChainId(reallocationData.chainId, this.chainId);

    return reallocationData.computeVaultV2BlueReallocations(
      this.parsedMarket.id,
      options,
    );
  }
}
