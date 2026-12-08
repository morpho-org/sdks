import type { MarketParams } from "@morpho-org/blue-sdk";
import type { Address } from "viem";
import type {
  AuthorizationRequirementSignature,
  BlueBorrowAction,
  Metadata,
  Transaction,
  VaultV2BlueReallocation,
} from "../../types/index.js";
import { buildBlueBorrow, parseBlueBorrow } from "./borrow.internal.js";

/** Parameters for {@link blueBorrow}. */
export interface BlueBorrowParams {
  /** Chain and scoped Morpho Blue market. */
  readonly market: {
    readonly chainId: number;
    readonly marketParams: MarketParams;
  };
  /** Direct BlueBundlesV1 borrow arguments. */
  readonly args: {
    /** User whose debt position is increased. */
    readonly userAddress: Address;
    /** Gross loan assets borrowed before penalties and referral fees. */
    readonly borrowAssets: bigint;
    /** Maximum post-operation LTV enforced by BlueBundlesV1. */
    readonly maxLtv: bigint;
    /** Optional validated Vault V2 BluePublicAllocator reallocations. */
    readonly reallocations?: Iterable<VaultV2BlueReallocation>;
    /** Maximum WAD-scaled penalty rate per reallocation, defaulting to zero; it does not bound total proceeds lost. */
    readonly maxPenalty?: bigint;
    /** Final call deadline in Unix seconds. */
    readonly deadline: bigint;
    /** Optional WAD-scaled referral fee, at most 10%. */
    readonly referralFeePct?: bigint;
    /** Recipient required when `referralFeePct` is positive. */
    readonly referralFeeRecipient?: Address;
    /** Optional Morpho authorization signature for BlueBundlesV1. */
    readonly authorizationSignature?: AuthorizationRequirementSignature;
  };
  /** Optional transaction metadata suffix. */
  readonly metadata?: Metadata;
}

/**
 * Encodes a pure borrow through BlueBundlesV1.
 *
 * Delegates to {@link blueSupplyCollateralBorrow} with a zero collateral leg. Vault V2 allocator
 * penalties and referral fees reduce the assets received.
 *
 * @param params - Borrow encoding parameters.
 * @param params.market.chainId - Chain containing BlueBundlesV1.
 * @param params.market.marketParams - Scoped Morpho Blue market parameters.
 * @param params.args.userAddress - User whose debt position is increased.
 * @param params.args.borrowAssets - Gross loan assets borrowed, in loan token base units.
 * @param params.args.maxLtv - Maximum post-operation LTV, scaled by WAD.
 * @param params.args.reallocations - Vault V2 reallocations executed before borrowing.
 * @param params.args.maxPenalty - Maximum WAD-scaled penalty rate per reallocation in [0, WAD], defaulting to zero. Each rate applies to that reallocation's assets, so it does not bound total proceeds lost.
 * @param params.args.deadline - Final call deadline in Unix seconds.
 * @param params.args.referralFeePct - Optional WAD-scaled referral fee, at most 10%.
 * @param params.args.referralFeeRecipient - Recipient required for a positive fee.
 * @param params.args.authorizationSignature - Optional signature granting BlueBundlesV1 Morpho
 *   authorization, signed by `userAddress`; when omitted, no authorization is encoded.
 * @param params.metadata - Optional transaction metadata.
 * @returns A deep-frozen `Readonly<Transaction<BlueBorrowAction>>` whose calldata invokes the
 *   combined BlueBundlesV1 entrypoint with a zero collateral leg.
 * @throws {MarketIdMismatchError} when the target market or a reallocation source market has an
 *   `id` that does not hash from its tuple fields.
 * @throws {InvalidBigIntInputError} when a supplied maxPenalty is not a bigint.
 * @throws {NegativeInputError} when an amount, LTV, fee, or reallocation penalty is negative.
 *   Also thrown when maxPenalty is negative.
 * @throws {NonPositiveInputError} when the borrow, deadline, or reallocation amount is not positive.
 * @throws {InputExceedsMaxError} when a reallocation amount or penalty exceeds its bound.
 *   Also thrown when maxPenalty exceeds WAD or a penalty exceeds maxPenalty (zero by default).
 * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
 * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
 * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
 * @throws {InvalidReallocationAddressError} when a vault or adapter address is malformed.
 * @throws {InvalidVaultV2BlueReallocationShapeError} when a reallocation entry is not a valid Vault V2 reallocation.
 * @throws {InvalidReallocationSourceTypeError} when a reallocation source is malformed.
 * @throws {InconsistentReallocationPenaltyError} when one vault uses different penalties.
 * @throws {ReallocationWithdrawalOnTargetMarketError} when a source is the target market.
 * @throws {ReallocationLoanTokenMismatchError} when a source market uses another loan token.
 * @throws {DepositOwnerMismatchError} when the signed authorization owner differs from `userAddress`.
 * @throws {BundlesRequirementSignatureMismatchError} when authorization cannot be bound safely.
 * @throws {UnsupportedChainIdError} when the chain is absent from the registry.
 * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
 * @example
 * ```ts
 * import { markets } from "@morpho-org/morpho-test";
 * import { blueBorrow } from "@morpho-org/morpho-sdk";
 * import { zeroAddress } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * const tx = blueBorrow({
 *   market: { chainId: mainnet.id, marketParams: markets[mainnet.id].usdc_wbtc },
 *   args: {
 *     userAddress: zeroAddress,
 *     borrowAssets: 1_000_000n,
 *     maxLtv: 850000000000000000n,
 *     deadline: 1_900_000_000n,
 *   },
 * });
 * // tx satisfies Readonly<Transaction<BlueBorrowAction>>
 * ```
 */
export const blueBorrow = (
  params: BlueBorrowParams,
): Readonly<Transaction<BlueBorrowAction>> =>
  buildBlueBorrow(parseBlueBorrow(params));
