import type { MarketParams } from '@morpho-org/blue-sdk';
import type { Address } from 'viem';

import type {
  BlueSupplyCollateralAction,
  BundlesTokenRequirementSignature,
  Metadata,
  Transaction,
} from '../../types/index.js';

import {
  buildBlueSupplyCollateral,
  parseBlueSupplyCollateral,
} from './supplyCollateral.internal.js';

/** Parameters for {@link blueSupplyCollateral}. */
export interface BlueSupplyCollateralParams {
  /** Chain and scoped Morpho Blue market. */
  readonly market: {
    readonly chainId: number;
    readonly marketParams: MarketParams;
  };
  /** Direct BlueBundlesV1 collateral-supply arguments. */
  readonly args: {
    /** User whose collateral position is credited. */
    readonly userAddress: Address;
    /** Gross collateral assets supplied. */
    readonly collateralAssets: bigint;
    /** Full native collateral funding; must equal `collateralAssets`. */
    readonly nativeAmount?: bigint;
    /** Final call deadline in Unix seconds. */
    readonly deadline: bigint;
    /** Optional WAD-scaled referral fee, at most 10%. */
    readonly referralFeePct?: bigint;
    /** Recipient required when `referralFeePct` is positive. */
    readonly referralFeeRecipient?: Address;
    /** Optional collateral ERC-2612 or Permit2 SignatureTransfer result. */
    readonly requirementSignature?: BundlesTokenRequirementSignature;
  };
  /** Optional transaction metadata suffix. */
  readonly metadata?: Metadata;
}

/**
 * Encodes a pure collateral supply through BlueBundlesV1.
 *
 * Delegates to {@link blueSupplyCollateralBorrow} with a zero borrow leg and an unrestricted LTV
 * cap. Native funding is exclusive with ERC-20 funding.
 *
 * @param params - Collateral-supply encoding parameters.
 * @param params.market.chainId - Chain containing BlueBundlesV1.
 * @param params.market.marketParams - Scoped Morpho Blue market parameters.
 * @param params.args.userAddress - User whose collateral position is credited.
 * @param params.args.collateralAssets - Gross collateral assets supplied, in collateral token base units.
 * @param params.args.nativeAmount - Exclusive native collateral funding, in wei.
 * @param params.args.deadline - Final call deadline in Unix seconds.
 * @param params.args.referralFeePct - Optional WAD-scaled referral fee, at most 10%.
 * @param params.args.referralFeeRecipient - Recipient required for a positive fee.
 * @param params.args.requirementSignature - Optional collateral-token signature.
 * @param params.metadata - Optional transaction metadata.
 * @returns A deep-frozen `Readonly<Transaction<BlueSupplyCollateralAction>>` whose calldata
 *   invokes the combined BlueBundlesV1 entrypoint with a zero borrow leg.
 * @throws {MarketIdMismatchError} when `marketParams.id` does not hash from its tuple fields.
 * @throws {NegativeInputError} when an amount or fee is negative.
 * @throws {NonPositiveInputError} when collateral or deadline is not positive.
 * @throws {NativeFundingAmountMismatchError} when native funding is partial or mixed.
 * @throws {ChainWNativeMissingError} when native funding is requested without a registered wNative.
 * @throws {NativeAmountOnNonWNativeAssetError} when native funding targets another collateral token.
 * @throws {UnexpectedRequirementSignatureError} when native funding also supplies a token signature.
 * @throws {DepositOwnerMismatchError} when the signed owner differs from `userAddress`.
 * @throws {DepositAssetMismatchError} when the signed asset differs from the collateral token.
 * @throws {DepositAmountMismatchError} when the signed amount differs from `collateralAssets`.
 * @throws {DepositSpenderMismatchError} when the signed spender is not BlueBundlesV1.
 * @throws {BundlesRequirementSignatureMismatchError} when a signature cannot be encoded safely.
 * @throws {ReferralFeeRecipientMissingError} when a positive fee has no recipient.
 * @throws {ReferralFeePctExceededError} when the referral fee is at least WAD.
 * @throws {MidnightReferralFeePctExceededError} when the referral fee is above 10% but below WAD.
 * @throws {UnsupportedChainIdError} when the chain is absent from the registry.
 * @throws {UnknownAddressError} when BlueBundlesV1 is not registered.
 * @example
 * ```ts
 * import { markets } from "@morpho-org/morpho-test";
 * import { blueSupplyCollateral } from "@morpho-org/morpho-sdk";
 * import { zeroAddress } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * const tx = blueSupplyCollateral({
 *   market: { chainId: mainnet.id, marketParams: markets[mainnet.id].usdc_wbtc },
 *   args: {
 *     userAddress: zeroAddress,
 *     collateralAssets: 1_000_000_000_000_000_000n,
 *     deadline: 1_900_000_000n,
 *   },
 * });
 * // tx satisfies Readonly<Transaction<BlueSupplyCollateralAction>>
 * ```
 */
export const blueSupplyCollateral = (
  params: BlueSupplyCollateralParams,
): Readonly<Transaction<BlueSupplyCollateralAction>> =>
  buildBlueSupplyCollateral(parseBlueSupplyCollateral(params));
