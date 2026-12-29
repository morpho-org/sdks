import { getChainAddresses } from '@morpho-org/blue-sdk';
import { isDefined, Time } from '@morpho-org/morpho-ts';
import { type Address, type Client, erc20Abi, isAddressEqual, maxUint256 } from 'viem';
import { readContract } from 'viem/actions';

import { type ChainCheck, createChainCheck } from '../../actions/requirements/chainCheck.js';
import {
  getParsedRequirementsApproval,
  parseRequirementsApproval,
} from '../../actions/requirements/getRequirementsApproval.js';
import { validateChainId, validateRequirementSpender } from '../../helpers/index.js';
import { validateDeadline } from '../../helpers/validate.js';
import {
  type BundlesTokenSignatureRequirement,
  type ERC20ApprovalAction,
  ExpiredDeadlineError,
  InputExceedsMaxError,
  NegativeInputError,
  type ReferenceTimestampParams,
  type Transaction,
} from '../../types/index.js';
import { getBundlesErc2612Permit } from './getErc2612Permit.js';

/** Parameters for {@link getBundlesTokenRequirements}. */
export interface GetBundlesTokenRequirementsParams extends ReferenceTimestampParams {
  /** ERC-20 token funded by the operation. */
  readonly token: Address;
  /** Registered fixed bundles contract that pulls the token. */
  readonly spender: Address;
  /** Exact amount the bundles contract will pull. */
  readonly amount: bigint;
  /** Account funding the operation. */
  readonly owner: Address;
  /** Target chain id. */
  readonly chainId: number;
  /** Final-call and signature deadline. */
  readonly deadline: bigint;
  /** Whether the caller can collect offchain token signatures. */
  readonly supportSignature: boolean;
  /** Whether token metadata reads may use deployless aggregation. */
  readonly supportDeployless?: boolean;
  /** Prefer ERC-2612 when the token exposes a compatible nonce; defaults to true when signatures are supported. */
  readonly useSimplePermit?: boolean;
  /** @deprecated Ignored. The SDK no longer requests Permit2 funding; use ERC-2612 permits or ERC-20 approvals. */
  readonly permit2Nonce?: bigint;
}

declare const bundlesTokenRequirementsInput: unique symbol;
/** Complete checked token resolver invocation. @internal */
export type GetBundlesTokenRequirementsInput = Readonly<GetBundlesTokenRequirementsParams> & {
  readonly useSimplePermit: boolean;
  readonly [bundlesTokenRequirementsInput]: true;
};

/** Owns static checks and defaults without reading state. @internal */
export const parseGetBundlesTokenRequirements = (
  viemClient: Client,
  params: GetBundlesTokenRequirementsParams,
): GetBundlesTokenRequirementsInput => {
  const input = {
    token: params.token,
    spender: params.spender,
    amount: params.amount,
    owner: params.owner,
    chainId: params.chainId,
    deadline: params.deadline,
    supportSignature: params.supportSignature,
    supportDeployless: params.supportDeployless,
    useSimplePermit: params.useSimplePermit,
    permit2Nonce: params.permit2Nonce,
    now: params.now,
  };
  validateChainId(viemClient.chain?.id, input.chainId);
  validateRequirementSpender({
    chainId: input.chainId,
    spender: input.spender,
    allowed: ['blueBundlesV1', 'vaultBundlesV1'],
  });
  if (input.amount < 0n) {
    throw new NegativeInputError('amount', input.amount);
  }
  if (input.amount > maxUint256) {
    throw new InputExceedsMaxError({
      field: 'amount',
      value: input.amount,
      max: maxUint256,
    });
  }
  validateDeadline(input.deadline);
  return {
    ...input,
    useSimplePermit: input.useSimplePermit ?? true,
  } as GetBundlesTokenRequirementsInput;
};

/**
 * Resolves direct approval or ERC-2612 prerequisites for a registered fixed bundles contract.
 *
 * Reads the direct allowance first for nonzero amounts. Only when it is insufficient does
 * the selected signature path try ERC-2612 nonce and metadata reads. A permit is returned only
 * when the token's DOMAIN_SEPARATOR matches the domain to be signed and its PERMIT_TYPEHASH, if it
 * exposes one, is ERC-2612's; otherwise use approval.
 * For a token without an EIP-5267 domain, that domain uses whichever of its `version()`, `"1"` and
 * `"2"` matches.
 *
 * @param viemClient - Connected viem client used for allowance and nonce reads.
 * @param params - Token requirement parameters.
 * @param params.token - ERC-20 token funded by the operation.
 * @param params.spender - Registered fixed bundles contract that pulls the token.
 * @param params.amount - Exact amount the contract will pull, in token base units; zero returns no requirements.
 * @param params.owner - Account funding the operation.
 * @param params.chainId - Target chain id; must match the client chain.
 * @param params.deadline - Final-call and signature deadline, as a Unix timestamp in seconds.
 * @param params.now - See {@link ReferenceTimestampParams.now}.
 * @param params.supportSignature - Whether ERC-2612 signatures may be requested.
 * @param params.supportDeployless - Whether ERC-2612 metadata reads may use deployless calls.
 * @param params.useSimplePermit - Defaults to true when signatures are supported. Prefer ERC-2612 when `nonces()` succeeds and the token's
 *   DOMAIN_SEPARATOR matches the signing domain. Missing, malformed, mismatched, or unsupported domains,
 *   a PERMIT_TYPEHASH other than ERC-2612's, such as DAI's,
 *   or recognized nonce/separator reverts or undecodable results, fall back to classic approval.
 * @param params.permit2Nonce - Deprecated and ignored.
 * @returns Ordered deep-frozen approval transactions and/or signable token requirements;
 *   empty when the direct allowance already covers the amount, without probing permit support.
 * @throws {ChainIdMismatchError} when the client declares, or its RPC reports via `eth_chainId`,
 *   another chain than `params.chainId`.
 * @throws {NegativeInputError} when `amount` is negative.
 * @throws {NonPositiveInputError} when `deadline` is not positive.
 * @throws {ExpiredDeadlineError} when `deadline` is positive but not in the future.
 * @throws {UnsupportedChainIdError} when the chain is absent from the address registry.
 * @throws {UnsupportedErc20ApprovalSpenderError} when `spender` is not the chain's registered
 *   BlueBundlesV1 or VaultBundlesV1 deployment, including for a zero-amount request.
 * @throws {InputExceedsMaxError} when `amount` or `deadline` exceeds uint256.
 * @throws {UnknownTokenError} when the token's `decimals()` reverts, has no code, returns
 *   undecodable data, or is out of range, unless malformed metadata leads to an approval first.
 * @throws {viem.BaseError} when a required allowance, ERC-2612 metadata, DOMAIN_SEPARATOR,
 *   PERMIT_TYPEHASH, or `eth_chainId` read fails. Nonce, separator and typehash probes fall back to
 *   classic approval only when the token reverts or returns undecodable data, or the node answers a
 *   JSON-RPC -32603. A PERMIT_TYPEHASH that reverts or returns nothing counts as not exposed instead,
 *   and keeps the permit. Other read failures propagate.
 *   `MalformedTokenMetadataError`, `MissingPermitDomainNameError`,
 *   `InvalidPermitDomainChainIdError`, `InvalidPermitDomainVerifyingContractError`, and
 *   `UnsupportedPermitDomainExtensionsError` are handled internally and fall back to approval.
 * @example
 * ```ts
 * import { addressesRegistry } from "@morpho-org/blue-sdk";
 * import { getChainAddress } from "@morpho-org/morpho-ts";
 * import { createPublicClient, http, zeroAddress } from "viem";
 * import { mainnet } from "viem/chains";
 * import { getBundlesTokenRequirements } from "@morpho-org/morpho-sdk";
 *
 * const client = createPublicClient({ chain: mainnet, transport: http() });
 * const vaultBundlesV1 = getChainAddress(mainnet.id, "bundles.vaultBundlesV1");
 * const requirements = await getBundlesTokenRequirements(client, {
 *   token: addressesRegistry[mainnet.id].usdc,
 *   spender: vaultBundlesV1,
 *   amount: 1_000_000n,
 *   owner: zeroAddress,
 *   chainId: mainnet.id,
 *   deadline: 1_900_000_000n,
 *   supportSignature: true,
 * });
 * // requirements contains approvals and/or signable bundles token requirements.
 * ```
 */
export const getBundlesTokenRequirements = async (
  viemClient: Client,
  params: GetBundlesTokenRequirementsParams,
): Promise<
  readonly (Readonly<Transaction<ERC20ApprovalAction>> | BundlesTokenSignatureRequirement)[]
> => {
  return getParsedBundlesTokenRequirements(
    { viemClient },
    parseGetBundlesTokenRequirements(viemClient, params),
  );
};

/** Consumes a complete invocation while retaining dynamic freshness and RPC order. @internal */
export const getParsedBundlesTokenRequirements = async (
  {
    viemClient,
    chainCheck: providedChainCheck,
  }: { readonly viemClient: Client; readonly chainCheck?: ChainCheck },
  params: GetBundlesTokenRequirementsInput,
): ReturnType<typeof getBundlesTokenRequirements> => {
  const chainCheck = providedChainCheck ?? createChainCheck(viemClient, params.chainId);
  // Reject an already-expired deadline before the RPC reads so a direct caller of this resolver
  // never signs a permit for a supply the BlueBundlesV1 call would revert. The entity validates
  // this too, but the exported resolver must guard its own callers.
  const timestamp = params.now ?? Time.timestamp();
  if (params.deadline <= timestamp) {
    throw new ExpiredDeadlineError(params.deadline, timestamp);
  }
  if (params.amount === 0n) {
    return [];
  }
  await chainCheck();

  const allowance = await readContract(viemClient, {
    abi: erc20Abi,
    address: params.token,
    functionName: 'allowance',
    args: [params.owner, params.spender],
  });
  if (allowance >= params.amount) {
    return [];
  }

  const { dai } = getChainAddresses(params.chainId);

  const isDai = params.supportSignature && isDefined(dai) && isAddressEqual(params.token, dai);
  if (params.supportSignature && params.useSimplePermit && !isDai) {
    const permit = await getBundlesErc2612Permit(
      { viemClient, chainCheck },
      { ...params, now: timestamp },
    );
    if (isDefined(permit)) {
      return [permit];
    }
  }

  return getParsedRequirementsApproval(
    parseRequirementsApproval({
      address: params.token,
      chainId: params.chainId,
      args: { spender: params.spender, spendAmount: params.amount },
      allowances: allowance,
    }),
  );
};
