import {
  type Address,
  getChainAddresses,
  isZeroExLeverageChain,
} from "@morpho-org/blue-sdk";
import { isAddressEqual } from "viem";
import { UnsupportedErc20ApprovalSpenderError } from "../types/index.js";

/** Supported spender slots that can be validated against the chain address registry. */
export type RequirementSpenderKey =
  | "permit2"
  | "midnight"
  | "midnightBundlesV2"
  | "vaultExitBundlesV1"
  | "vaultBundlesV1"
  | "blueBundlesV1"
  | "zeroExLeverageBundlesV1";

/**
 * Validates that a requirement encoder spender matches one of the allowed chain addresses.
 *
 * @param params - Spender validation parameters.
 * @param params.chainId - Chain id used to resolve supported spender addresses.
 * @param params.spender - Spender compared case-insensitively against the `allowed` registry slots.
 * @param params.allowed - Allowed registry slots for this requirement.
 * @returns Nothing after the spender matches an allowed chain address.
 * @throws {UnsupportedChainIdError} when `chainId` is absent from the address registry.
 * @throws {UnsupportedErc20ApprovalSpenderError} when `spender` does not match any allowed slot.
 * @example
 * ```ts
 * import { validateRequirementSpender } from "@morpho-org/morpho-sdk";
 * import { getChainAddress } from "@morpho-org/morpho-ts";
 *
 * validateRequirementSpender({
 *   chainId: 8453,
 *   spender: getChainAddress(8453, "midnight"),
 *   allowed: ["midnight"],
 * });
 * ```
 */
export const validateRequirementSpender = (params: {
  readonly chainId: number;
  readonly spender: Address;
  readonly allowed: readonly RequirementSpenderKey[];
}): void => {
  const { permit2, midnight, midnightBundlesV2, bundles } = getChainAddresses(
    params.chainId,
  );
  const addresses = {
    permit2,
    midnight,
    midnightBundlesV2,
    vaultExitBundlesV1: bundles?.vaultExitBundlesV1,
    vaultBundlesV1: bundles?.vaultBundlesV1,
    blueBundlesV1: bundles?.blueBundlesV1,
    // Only a non-zero bundle on a chain with 0x AllowanceHolder may receive approvals.
    zeroExLeverageBundlesV1: isZeroExLeverageChain(params.chainId)
      ? bundles?.zeroExLeverageBundlesV1
      : undefined,
  } satisfies Record<RequirementSpenderKey, Address | undefined>;
  const supportedSpenders = params.allowed.map((key) => addresses[key]);

  if (
    !supportedSpenders.some(
      (supported) =>
        supported != null && isAddressEqual(params.spender, supported),
    )
  ) {
    throw new UnsupportedErc20ApprovalSpenderError({
      spender: params.spender,
      chainId: params.chainId,
      permit2,
      midnight,
      supportedSpenders,
    });
  }
};
