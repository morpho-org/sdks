import type { Address, Client } from 'viem';

import { erc20Abi } from 'viem';
import { readContract } from 'viem/actions';

import type { ERC20ApprovalAction, Transaction } from '../../../types/index.js';

import { validateChainId, validateRequirementSpender } from '../../../helpers/index.js';
import { validateUint256Field } from '../../../helpers/validate.js';
import {
  validateMidnightAccount,
  validateMidnightAddress,
} from '../../../helpers/validateMidnightAccount.js';
import { type ChainCheck, createChainCheck } from '../chainCheck.js';
import {
  getParsedRequirementsApproval,
  parseRequirementsApproval,
} from '../getRequirementsApproval.js';

/** Parameters for {@link getMidnightApprovalRequirements}. */
export interface GetMidnightApprovalRequirementsParams {
  readonly viemClient: Client;
  readonly chainId: number;
  readonly token: Address;
  readonly owner: Address;
  readonly spender: Address;
  readonly amount: bigint;
}

declare const midnightApprovalRequirementsInput: unique symbol;
/** Complete checked Midnight allowance resolver invocation. @internal */
export type MidnightApprovalRequirementsInput = Readonly<GetMidnightApprovalRequirementsParams> & {
  readonly [midnightApprovalRequirementsInput]: true;
};

/** Owns the complete invocation's account, address, chain, amount and target checks. @internal */
export const parseMidnightApprovalRequirements = (
  params: GetMidnightApprovalRequirementsParams,
): MidnightApprovalRequirementsInput => {
  const input = {
    viemClient: params.viemClient,
    chainId: params.chainId,
    token: params.token,
    owner: params.owner,
    spender: params.spender,
    amount: params.amount,
  };
  validateMidnightAccount('owner', input.owner);
  validateMidnightAddress('token', input.token);
  validateMidnightAddress('spender', input.spender);
  validateChainId(input.viemClient.chain?.id, input.chainId);
  validateUint256Field('amount', input.amount);
  validateRequirementSpender({
    chainId: input.chainId,
    spender: input.spender,
    allowed: ['midnight', 'midnightBundlesV2'],
  });
  return { ...input } as MidnightApprovalRequirementsInput;
};

/**
 * Resolves classic ERC20 approval requirements for a Midnight spender.
 *
 * Entity flows call this from `getRequirements()`. Direct low-level consumers
 * should pass the spender used by the action: `Midnight` for direct calls, or
 * `MidnightBundlesV2` for bundle flows, including `repayWithdrawCollateral`.
 *
 * The returned approval sets an unlimited allowance (`maxUint256`, capped per
 * token by `MAX_TOKEN_APPROVALS`) whenever the current allowance is below
 * `amount`, because all of an account's Midnight offers and bundle calls share
 * one allowance per token.
 *
 * @param params.viemClient - Viem client used to read ERC20 allowance.
 * @param params.chainId - Chain id expected by the viem client.
 * @param params.token - ERC20 token that may need approval.
 * @param params.owner - Token owner.
 * @param params.spender - Midnight spender that will pull tokens.
 * @param params.amount - Minimum allowance the spender needs, in token base units.
 * @returns Approval transactions required for `spender` to pull `amount`.
 * @throws {ChainIdMismatchError} when the client declares, or its RPC reports via `eth_chainId`,
 *   another chain than `params.chainId`.
 * @throws {MidnightCalldataEncodingError} when `owner`, `token` or `spender` is not a well-formed address.
 * @throws {MidnightZeroAccountError} when `owner` is the zero address.
 * @throws {viem.BaseError} when the `eth_chainId` request or allowance read fails.
 * @throws {NegativeInputError} when `amount` is negative.
 * @throws {InputExceedsMaxError} when `amount` exceeds `maxUint256`.
 * @throws {UnsupportedErc20ApprovalSpenderError} when `spender` is not the chain's Midnight or MidnightBundlesV2 deployment.
 * @example
 * ```ts
 * import { getChainAddress } from "@morpho-org/morpho-sdk/addresses";
 * import {
 *   getMidnightApprovalRequirements,
 *   midnightTakeLend,
 *   type MidnightTakeLendParams,
 * } from "@morpho-org/morpho-sdk";
 * import { createPublicClient, http, type Address } from "viem";
 * import { base } from "viem/chains";
 *
 * declare const loanToken: Address;
 * declare const user: Address;
 * declare const takeParams: MidnightTakeLendParams;
 * const client = createPublicClient({ chain: base, transport: http() });
 * const chainId = 8453;
 * const midnightBundlesV2 = getChainAddress(chainId, "midnightBundlesV2");
 * const approvals = await getMidnightApprovalRequirements({
 *   viemClient: client,
 *   chainId,
 *   token: loanToken,
 *   owner: user,
 *   spender: midnightBundlesV2,
 *   amount: 1_000_000n,
 * });
 * if (approvals.length === 0) {
 *   const tx = midnightTakeLend(takeParams);
 * }
 * ```
 */
export const getMidnightApprovalRequirements = async (
  params: GetMidnightApprovalRequirementsParams,
): Promise<readonly Readonly<Transaction<ERC20ApprovalAction>>[]> => {
  return getParsedMidnightApprovalRequirements(parseMidnightApprovalRequirements(params));
};

/** Consumes the complete checked allowance invocation, retaining all RPC checks. @internal */
export const getParsedMidnightApprovalRequirements = async (
  params: MidnightApprovalRequirementsInput,
  chainCheck: ChainCheck = createChainCheck(params.viemClient, params.chainId),
): Promise<readonly Readonly<Transaction<ERC20ApprovalAction>>[]> => {
  if (params.amount === 0n) {
    return [];
  }
  await chainCheck();

  const allowance = await readContract(params.viemClient, {
    address: params.token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [params.owner, params.spender],
  });

  return getParsedRequirementsApproval(
    parseRequirementsApproval({
      address: params.token,
      chainId: params.chainId,
      args: {
        spender: params.spender,
        spendAmount: params.amount,
      },
      allowances: allowance,
    }),
  );
};
