import { MarketUtils, midnightBundlesV2Abi } from "@morpho-org/midnight-sdk";
import { deepFreeze } from "@morpho-org/morpho-ts";
import {
  type Address,
  encodeAbiParameters,
  getAbiItem,
  type Hex,
  zeroHash,
} from "viem";
import { wrapMidnightEncoding } from "../../helpers/encodeMidnightCalldata.js";
import { parseDeadline } from "../../helpers/parse.js";
import { parseMidnightNativeFunding } from "../../helpers/parseMidnight.js";
import { validateMidnightUint128Field } from "../../helpers/validateMidnightBounds.js";
import {
  normalizeMidnightCancelAndMakePublication,
  validateMidnightCancelAndMakePublication,
} from "../../helpers/validateMidnightCancelAndMakePublication.js";
import {
  snapshotMidnightCancelAndMakeParams,
  validateMidnightPublication,
} from "../../helpers/validateMidnightPublication.js";
import {
  DuplicateMidnightGroupCancellationError,
  EmptyMidnightGroupCancellationsError,
  type MidnightCancelAndMakeAction,
  type Transaction,
} from "../../types/index.js";
import type { MidnightCancelAndMakeParams } from "../../types/midnightCancelAndMake.js";
import { encodeMidnightCancelAndMake } from "./encode.js";

export type {
  MidnightCancelAndMakeParams,
  MidnightMakeBorrowCollateral,
  MidnightOfferPublication,
  MidnightRootActivationSignature,
} from "../../types/midnightCancelAndMake.js";

/**
 * Encodes `MidnightBundlesV2.midnightBundlesV2CancelAndMake` for `msg.sender`: cancel previous
 * groups under consumption guards, optionally park loan assets on Morpho Blue for the maker's
 * `BlueBuyCallback` or supply collateral, activate `root`, and publish `payload`.
 * Without `publication`, it only cancels groups; `client.morpho.midnight(chainId).cancelOffers(...)`
 * does not use this builder and calls Midnight directly through `midnightCancelOffers`.
 * Execution reverts as a whole if any group's consumption exceeds its `maxConsumed` ceiling.
 * The builder snapshots every input field once before validation and encoding. It checks root,
 * groups, cancellation groups, Blue callback salt, and root-signature `r`/`s` as 32-byte hex and
 * checks payload hex shape and size, but cannot decode it; callers must supply a mutually
 * consistent root, group list, and payload.
 *
 * The contract does not check that `payload` matches `root`. Prefer
 * `client.morpho.midnight(chainId).makeLend(...)`,
 * `makeBorrow(...)`, `supplyCollateralMakeBorrow(...)`, or `supplyBlueMakeLend(...)`, which derive
 * the tree data and resolve the requirements for each flow; `supplyBlueMakeLend` also runs the
 * Blue parking checks (callback, callbackData, empty-market and zero-share guards) that this builder
 * skips.
 *
 * @param params.chainId - Chain id used to resolve `MidnightBundlesV2`.
 * @param params.cancellations - Offer groups to cancel and their consumption ceilings.
 * @param params.deadline - Bundle execution deadline as a Unix timestamp in seconds; pass `maxUint256` explicitly for no expiry. Not checked against the clock; validate freshness before building.
 * @param params.nativeAmount - Optional native ETH in wei sent as `value`; the bundle wraps it into the
 *   chain's wNative and transfers it to `msg.sender` before pulling. It may cover part or all of the
 *   maximum wNative amount this call can pull, but not more. Any wrapped native not pulled stays in
 *   the sender's wallet as wNative. The wNative approval to `MidnightBundlesV2` is still required
 *   for the full pulled amount.
 * @param params.metadata - Optional analytics metadata appended to calldata.
 * @param params.publication - Offers to publish after the cancellations; omit for cancellation only.
 * @param params.publication.ratifier - The chain's registered `priceRatifierV1` or `rateRatifierV1`,
 *   which activates the offer root.
 * @param params.publication.root - Offer tree root to activate.
 * @param params.publication.groups - Distinct offer groups contained in the root.
 * @param params.publication.payload - Encoded offer payload published to the Midnight log.
 * @param params.publication.rootSignature - Optional builder-only delegated root-activation
 *   signature. Maker entity methods never set it; they encode zero signature fields and rely on
 *   MidnightBundlesV2 authorization.
 * @param params.publication.rootSignature.height - Tree height committed by the signature.
 * @param params.publication.rootSignature.nonce - Ratifier signature nonce.
 * @param params.publication.rootSignature.deadline - Signature deadline as a Unix timestamp in seconds, independent of the bundle `deadline`.
 * @param params.publication.rootSignature.v - Signature recovery id.
 * @param params.publication.rootSignature.r - Signature `r` component.
 * @param params.publication.rootSignature.s - Signature `s` component.
 * @param params.publication.blueSupply - Optional loan assets to supply on Blue for the maker's `BlueBuyCallback`.
 * @param params.publication.blueSupply.market - Blue market receiving the loan assets.
 * @param params.publication.blueSupply.assets - Loan assets, in loan token base units, pulled from `msg.sender` and supplied on Blue; must be positive.
 * @param params.publication.blueSupply.callbackSalt - Salt selecting the maker's `BlueBuyCallback`.
 * @param params.publication.collateral - Optional collateral to supply on `collateral.market` for `msg.sender`.
 * @param params.publication.collateral.market - Midnight market receiving the collateral; every offer must target it.
 * @param params.publication.collateral.supplies - Collateral index and assets per supply; must not be empty.
 * @returns Deep-frozen transaction targeting `MidnightBundlesV2`.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnknownAddressError} when the chain has no `midnightBundlesV2` deployment.
 * @throws {UnsupportedMidnightAuthorizationTargetError} when the ratifier is not the chain's registered `priceRatifierV1` or `rateRatifierV1`.
 * @throws {EmptyMidnightGroupCancellationsError} when nothing is published and no groups are cancelled.
 * @throws {EmptyMidnightCollateralSuppliesError} when a collateral market has no collateral supplies.
 * @throws {InvalidTreeError} when `root` is zero, or `payload` or `groups` is empty.
 * @throws {InvalidMidnightHexInputError} when a publication root or group, cancellation group,
 *   Blue callback salt, or root-signature `r`/`s` is not 32-byte hex, or when payload is malformed,
 *   odd-length, or larger than 1,000,000 bytes.
 * @throws {MidnightReplacementGroupCancelledError} when a published group is also cancelled.
 * @throws {DuplicateMidnightGroupCancellationError} when a cancelled group appears more than once.
 * @throws {NonPositiveInputError} when `deadline` is not positive.
 * @throws {NegativeInputError} when a `maxConsumed` ceiling or `nativeAmount` is negative.
 * @throws {InputExceedsMaxError} when a `maxConsumed` ceiling, collateral supply amount, collateral supply sum, or Blue supply amount exceeds `uint128`, `deadline` exceeds `uint256`, or `nativeAmount` exceeds the maximum wNative pull, including zero when no wNative is pulled.
 * @throws {InvalidMidnightNativeAmountTypeError} when `nativeAmount` is supplied as a non-bigint.
 * @throws {ChainWNativeMissingError} when wNative is not configured for the chain.
 * @throws {NativeAmountOnNonWNativeAssetError} when configured token pulls contain no wNative token.
 * @throws {ChainIdMismatchError} when the collateral market targets another chain.
 * @throws {MidnightMarketAddressMismatchError} when the collateral market targets another Midnight deployment.
 * @throws {UnknownCollateralIndexError} when a supply targets an unconfigured collateral index.
 * @throws {NonPositiveInputError} when a collateral supply amount is non-positive.
 * @throws {NonPositiveInputError} when `blueSupply.assets` is non-positive.
 * @throws {MidnightCalldataEncodingError} when another input cannot be ABI-encoded, such as an
 *   out-of-range integer or malformed address.
 * @example
 * ```ts
 * import { getChainAddress } from "@morpho-org/morpho-ts";
 * import { maxUint256, type Hex } from "viem";
 * import { midnightCancelAndMake } from "@morpho-org/morpho-sdk";
 *
 * const rateRatifierV1 = getChainAddress(8453, "rateRatifierV1");
 * declare const root: Hex;
 * declare const group: Hex;
 * declare const payload: Hex;
 * declare const previousGroup: Hex;
 * const tx = midnightCancelAndMake({
 *   chainId: 8453,
 *   cancellations: [{ group: previousGroup, maxConsumed: 0n }],
 *   deadline: maxUint256,
 *   publication: {
 *     ratifier: rateRatifierV1,
 *     root,
 *     groups: [group],
 *     payload,
 *   },
 * });
 * ```
 */
export const midnightCancelAndMake = (
  params: MidnightCancelAndMakeParams,
): Readonly<Transaction<MidnightCancelAndMakeAction>> =>
  encodeMidnightCancelAndMake(parseMidnightCancelAndMake(params));

const parsedCancelAndMake = Symbol();
/** Owned publication/cancellation constraints, configured pulls and native coverage. @internal */
export interface ParsedMidnightCancelAndMake
  extends Omit<MidnightCancelAndMakeParams, "publication"> {
  readonly publication?: ReturnType<
    typeof snapshotMidnightCancelAndMakeParams
  >["publication"];
  readonly publicationData: ReturnType<
    typeof normalizeMidnightCancelAndMakePublication
  >;
  readonly deadline: bigint;
  readonly nativeFunding: ReturnType<typeof parseMidnightNativeFunding>;
  readonly collateralPulls: readonly {
    readonly token: Address;
    readonly assets: bigint;
  }[];
  readonly marketId: Hex;
  readonly [parsedCancelAndMake]: true;
}

/** Parses the complete maker bundle using upstream publication guards before ABI signature bounds. @internal */
export const parseMidnightCancelAndMake = (
  params: MidnightCancelAndMakeParams,
): ParsedMidnightCancelAndMake => {
  const snapshot = snapshotMidnightCancelAndMakeParams(params);
  // Throws on malformed or oversized hex; validation only.
  validateMidnightPublication(snapshot);
  const deadline = parseDeadline(snapshot.deadline);
  const cancelledGroups = new Set<string>();
  for (const [
    index,
    { group, maxConsumed },
  ] of snapshot.cancellations.entries()) {
    // Validation only; preserves the upstream cancellation ceiling range and error labels.
    validateMidnightUint128Field(
      `cancellations[${index}].maxConsumed`,
      maxConsumed,
    );
    const key = group.toLowerCase();
    if (cancelledGroups.has(key)) {
      throw new DuplicateMidnightGroupCancellationError({ index, group });
    }
    cancelledGroups.add(key);
  }
  const publication = snapshot.publication;
  if (publication == null) {
    if (snapshot.cancellations.length === 0) {
      throw new EmptyMidnightGroupCancellationsError();
    }
  } else {
    // Validation only; use main's canonical publication and collateral guards, without duplicating them.
    validateMidnightCancelAndMakePublication({
      publication,
      chainId: snapshot.chainId,
      cancelledGroups,
    });
  }
  const collateral = publication?.collateral;
  const collateralPulls =
    collateral?.supplies.map(({ collateralIndex, assets }) => ({
      token: MarketUtils.getCollateralByIndex(
        collateral.market,
        collateralIndex,
      ).token,
      assets,
    })) ?? [];
  const nativeFunding = parseMidnightNativeFunding({
    chainId: snapshot.chainId,
    nativeAmount: snapshot.nativeAmount,
    pulls: [
      ...(publication?.blueSupply != null && publication.blueSupply.assets > 0n
        ? [
            {
              token: publication.blueSupply.market.loanToken,
              assets: publication.blueSupply.assets,
            },
          ]
        : []),
      ...collateralPulls,
    ],
  });
  const signature = publication?.rootSignature;
  // Bound delegated activation fields against the entrypoint ABI, after native coverage as before.
  if (signature != null) {
    wrapMidnightEncoding("midnightBundlesV2CancelAndMake", () =>
      encodeAbiParameters(
        getAbiItem({
          abi: midnightBundlesV2Abi,
          name: "midnightBundlesV2CancelAndMake",
        }).inputs.slice(7, 13),
        [
          signature.height,
          signature.nonce,
          signature.deadline,
          signature.v,
          signature.r,
          signature.s,
        ],
      ),
    );
  }
  return deepFreeze({
    ...snapshot,
    publicationData: normalizeMidnightCancelAndMakePublication(publication),
    deadline,
    nativeFunding,
    collateralPulls,
    marketId:
      collateral == null
        ? zeroHash
        : wrapMidnightEncoding("midnightBundlesV2CancelAndMake", () =>
            MarketUtils.toId(collateral.market),
          ),
    [parsedCancelAndMake]: true as const,
  });
};
