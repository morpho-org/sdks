import { getChainAddress } from "@morpho-org/morpho-ts";
import type { Address } from "viem";
import { validateUint256Field } from "../../helpers/validate.js";
import { validateRequirementSpender } from "../../helpers/validateRequirementSpender.js";
import {
  type BundlesTokenSignatureRequirement,
  type ERC20ApprovalAction,
  Permit2SignatureTransferNonceAlreadyUsedError,
  type ReferenceTimestampParams,
  type Transaction,
} from "../../types/index.js";
import {
  type Erc20Permit2SignatureTransferInput,
  encodeParsedErc20Permit2SignatureTransfer,
  parseErc20Permit2SignatureTransfer,
} from "../requirements/encode/encodeErc20Permit2SignatureTransfer.js";
import {
  getParsedRequirementsApproval,
  parseRequirementsApproval,
  type RequirementsApprovalInput,
} from "../requirements/getRequirementsApproval.js";

declare const bundlesTokenRequirementsInput: unique symbol;
/** Complete checked state-resolution invocation, with ordered child operations. @internal */
export interface BundlesTokenRequirementsInput {
  readonly approval?: RequirementsApprovalInput;
  readonly permit?: Erc20Permit2SignatureTransferInput;
  readonly [bundlesTokenRequirementsInput]: true;
}

/** Owns the complete state-dependent static contract and legacy error precedence. @internal */
export const parseBundlesTokenRequirements = (
  params: Parameters<typeof resolveBundlesTokenRequirements>[0],
): BundlesTokenRequirementsInput => {
  validateRequirementSpender({
    chainId: params.chainId,
    spender: params.spender,
    allowed: ["blueBundlesV1", "vaultBundlesV1"],
  });
  validateUint256Field("amount", params.amount);
  if (params.amount === 0n) {
    return {} as BundlesTokenRequirementsInput;
  }
  if (params.state.type === "approval") {
    return {
      approval: parseRequirementsApproval({
        address: params.token,
        chainId: params.chainId,
        args: { spender: params.spender, spendAmount: params.amount },
        allowances: params.state.allowance,
      }),
    } as BundlesTokenRequirementsInput;
  }
  validateUint256Field("permit2Nonce", params.state.permit2Nonce);
  const bitPosition = params.state.permit2Nonce & 255n;
  if ((params.state.nonceBitmap & (1n << bitPosition)) !== 0n) {
    throw new Permit2SignatureTransferNonceAlreadyUsedError(
      params.owner,
      params.state.permit2Nonce,
    );
  }
  const permit2 = getChainAddress(params.chainId, "permit2");
  // The old resolver prepared approvals (including token validation) before checking the deadline.
  const approval = parseRequirementsApproval({
    address: params.token,
    chainId: params.chainId,
    args: { spender: permit2, spendAmount: params.amount },
    allowances: params.state.permit2Allowance,
  });
  const permit = parseErc20Permit2SignatureTransfer({
    token: params.token,
    spender: params.spender,
    amount: params.amount,
    chainId: params.chainId,
    nonce: params.state.permit2Nonce,
    deadline: params.deadline,
    now: params.now,
  });
  return { approval, permit } as BundlesTokenRequirementsInput;
};

/** Plain onchain state used by {@link resolveBundlesTokenRequirements}. */
export type BundlesTokenRequirementsState =
  | {
      readonly type: "approval";
      /** Current allowance of the funding token for `spender`. */
      readonly allowance: bigint;
    }
  | {
      /** @deprecated The SDK no longer requests Permit2 funding; use ERC-2612 permits or ERC-20 approvals. */
      readonly type: "permit2SignatureTransfer";
      readonly permit2Allowance: bigint;
      readonly permit2Nonce: bigint;
      readonly nonceBitmap: bigint;
    };

/**
 * Resolves pre-fetched allowance and Permit2 nonce state into ordered bundles requirements.
 *
 * `spender` is validated against the chain registry's fixed bundles deployments, and the
 * SignatureTransfer branch resolves canonical Permit2 from that same registry, so no caller can
 * route an approval or a signed pull to an address the SDK does not know.
 *
 * The SignatureTransfer branch always places any ERC-20 approval to canonical Permit2 before the
 * one-time signature requirement.
 *
 * @param params - Funding values, expected bundles spender, and pre-fetched state.
 * @param params.token - ERC-20 token funded by the operation.
 * @param params.spender - Registered fixed bundles contract that pulls the token; must be the
 *   chain's BlueBundlesV1 or VaultBundlesV1 deployment.
 * @param params.owner - Account funding the operation and owning the Permit2 nonce bitmap.
 * @param params.chainId - Target chain id used to resolve supported approval spenders and canonical Permit2.
 * @param params.amount - Exact pull amount in the token's smallest unit; zero returns no requirements.
 * @param params.deadline - Signature expiration as a Unix timestamp in seconds; in the
 *   SignatureTransfer branch it must be positive, within uint256, and in the future.
 * @param params.now - See {@link ReferenceTimestampParams.now}.
 * @param params.state - Prefetched state for either classic approval or Permit2 SignatureTransfer.
 * @param params.state.type - `approval` for a direct allowance or `permit2SignatureTransfer` for a signed pull.
 * @param params.state.allowance - In the approval branch, current token allowance from `owner` to `spender`, in token base units.
 * @param params.state.permit2Allowance - In the SignatureTransfer branch, current token allowance from `owner` to canonical Permit2, in token base units.
 * @param params.state.permit2Nonce - In the SignatureTransfer branch, caller-selected unused uint256 unordered nonce.
 * @param params.state.nonceBitmap - In the SignatureTransfer branch, owner's Permit2 bitmap word at `permit2Nonce >> 8n`.
 * @returns Ordered approval transactions and/or a Permit2 SignatureTransfer requirement.
 * @throws {UnsupportedChainIdError} when `chainId` is absent from the address registry.
 * @throws {UnsupportedErc20ApprovalSpenderError} when `spender` is not the chain's registered
 *   BlueBundlesV1 or VaultBundlesV1 deployment, including for a zero-amount request.
 * @throws {NegativeInputError} when an amount or Permit2 nonce is negative.
 * @throws {InputExceedsMaxError} when `amount`, the Permit2 nonce, or the SignatureTransfer
 *   `deadline` exceeds uint256.
 * @throws {Permit2SignatureTransferNonceAlreadyUsedError} when the selected nonce bit is set.
 * @throws {UnknownAddressError} when the SignatureTransfer branch runs on a chain without canonical Permit2.
 * @throws {NonPositiveInputError} when the SignatureTransfer `deadline` is not positive.
 * @throws {ExpiredDeadlineError} when the SignatureTransfer `deadline` is positive but not in the future.
 * @example
 * ```ts
 * import { resolveBundlesTokenRequirements } from "@morpho-org/morpho-sdk";
 * import { getChainAddress } from "@morpho-org/morpho-ts";
 * import { zeroAddress } from "viem";
 *
 * const requirements = resolveBundlesTokenRequirements({
 *   token: zeroAddress,
 *   spender: getChainAddress(1, "bundles.vaultBundlesV1"),
 *   owner: zeroAddress,
 *   chainId: 1,
 *   amount: 1_000_000n,
 *   deadline: 1_900_000_000n,
 *   state: { type: "approval", allowance: 1_000_000n },
 * });
 * // requirements is empty because the allowance already covers the amount.
 * ```
 */
export const resolveBundlesTokenRequirements = (
  params: {
    readonly token: Address;
    readonly spender: Address;
    readonly owner: Address;
    readonly chainId: number;
    readonly amount: bigint;
    readonly deadline: bigint;
    readonly state: BundlesTokenRequirementsState;
  } & ReferenceTimestampParams,
): readonly (
  | Readonly<Transaction<ERC20ApprovalAction>>
  | BundlesTokenSignatureRequirement
)[] => {
  return resolveParsedBundlesTokenRequirements(
    parseBundlesTokenRequirements(params),
  );
};

/** Resolves the complete checked operation without repeating its static guards. @internal */
export const resolveParsedBundlesTokenRequirements = (
  params: BundlesTokenRequirementsInput,
): readonly (
  | Readonly<Transaction<ERC20ApprovalAction>>
  | BundlesTokenSignatureRequirement
)[] => {
  const approvals = params.approval
    ? getParsedRequirementsApproval(params.approval)
    : [];
  return params.permit
    ? [...approvals, encodeParsedErc20Permit2SignatureTransfer(params.permit)]
    : approvals;
};
