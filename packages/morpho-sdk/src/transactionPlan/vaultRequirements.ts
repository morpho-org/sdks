import type { Address } from "viem";
import {
  type ActionRequirement,
  isRequirementApproval,
  UnsupportedRequirementSignatureError,
} from "../types/index.js";
import {
  buildApprovalStep,
  buildPermitSignatureRequest,
} from "./requirements.js";
import type { SignatureRequest, Step } from "./types.js";

/**
 * @internal Turns a vault exit's share requirements into approval steps and permit requests.
 * Steps take the ID `${id}:approval` and requests `${id}:tokenPermit`; `signatureRequestIds`
 * names the permit only when one is requested.
 * @throws {UnsupportedRequirementSignatureError} If a requirement is a signature other than a permit.
 */
export function vaultRequirementSteps(
  requirements: readonly ActionRequirement[],
  {
    id,
    chainId,
    account,
  }: {
    readonly id: string;
    readonly chainId: number;
    readonly account: Address;
  },
): {
  readonly approvals: Step[];
  readonly signatureRequests: SignatureRequest[];
  readonly signatureRequestIds: { readonly tokenPermit?: string };
} {
  const approvals: Step[] = [];
  const signatureRequests: SignatureRequest[] = [];
  const tokenPermit = `${id}:tokenPermit`;
  for (const requirement of requirements) {
    if (isRequirementApproval(requirement)) {
      approvals.push(
        buildApprovalStep(requirement, {
          id: `${id}:approval`,
          chainId,
          account,
          denomination: "shares",
        }),
      );
    } else if (requirement.action.type === "permit") {
      signatureRequests.push(
        buildPermitSignatureRequest(
          { action: requirement.action },
          tokenPermit,
        ),
      );
    } else {
      throw new UnsupportedRequirementSignatureError(requirement.action.type);
    }
  }
  return {
    approvals,
    signatureRequests,
    signatureRequestIds: signatureRequests.length > 0 ? { tokenPermit } : {},
  };
}
