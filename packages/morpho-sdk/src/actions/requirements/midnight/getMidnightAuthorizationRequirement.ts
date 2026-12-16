import { midnightAbi } from '@morpho-org/midnight-sdk';
import { deepFreeze, getChainAddress } from '@morpho-org/morpho-ts';
import { type Address, type Client, encodeFunctionData } from 'viem';
import { readContract } from 'viem/actions';

import type { MidnightAuthorizationAction, Transaction } from '../../../types/index.js';

import { validateChainId } from '../../../helpers/index.js';
import { validateMidnightAccount } from '../../../helpers/validateMidnightAccount.js';
import { validateMidnightAuthorizationTarget } from '../../../helpers/validateMidnightAuthorizationTarget.js';
import { type ChainCheck, createChainCheck } from '../chainCheck.js';

/** Parameters for {@link getMidnightAuthorizationRequirement}. */
export interface GetMidnightAuthorizationRequirementParams {
  readonly viemClient: Client;
  readonly chainId: number;
  readonly owner: Address;
  readonly authorized: Address;
}

declare const midnightAuthorizationRequirementInput: unique symbol;
/** Complete checked Midnight authorization invocation. @internal */
export type MidnightAuthorizationRequirementInput =
  Readonly<GetMidnightAuthorizationRequirementParams> & {
    readonly [midnightAuthorizationRequirementInput]: true;
  };

/** Owns the complete direct-caller authorization contract. @internal */
export const parseMidnightAuthorizationRequirement = (
  params: GetMidnightAuthorizationRequirementParams,
): MidnightAuthorizationRequirementInput => {
  const input = {
    viemClient: params.viemClient,
    chainId: params.chainId,
    owner: params.owner,
    authorized: params.authorized,
  };
  validateMidnightAccount('owner', input.owner);
  validateChainId(input.viemClient.chain?.id, input.chainId);
  validateMidnightAuthorizationTarget({
    chainId: input.chainId,
    authorized: input.authorized,
  });
  return { ...input } as MidnightAuthorizationRequirementInput;
};

/**
 * Resolves the Midnight authorization transaction for a supported Midnight operator.
 *
 * Call before actions that rely on `Midnight.isAuthorized(owner, authorized)`.
 * MidnightBundlesV2 taker and cancel-and-make flows, including
 * `repayWithdrawCollateral`, authorize `MidnightBundlesV2`; rolling flows authorize
 * `BlueFallbackRolling`. Entity flows call
 * this from `getRequirements()` and omit the transaction when authorization is
 * already set.
 *
 * @param params.viemClient - Viem client used to read `Midnight.isAuthorized`.
 * @param params.chainId - Chain id expected by the viem client.
 * @param params.owner - Account granting authorization.
 * @param params.authorized - MidnightBundlesV2, or BlueFallbackRolling for rolling flows.
 * @returns Authorization transaction, or `null` when already authorized.
 * @throws {ChainIdMismatchError} when the client declares, or its RPC reports via `eth_chainId`,
 *   another chain than `params.chainId`.
 * @throws {MidnightCalldataEncodingError} when `owner` or `authorized` is not a well-formed address.
 * @throws {MidnightZeroAccountError} when `owner` is the zero address.
 * @throws {viem.BaseError} when the `eth_chainId` request or authorization read fails.
 * @throws {UnsupportedMidnightAuthorizationTargetError} when `authorized` is neither MidnightBundlesV2 nor BlueFallbackRolling.
 * @example
 * ```ts
 * import { getChainAddress } from "@morpho-org/morpho-sdk/addresses";
 * import { getMidnightAuthorizationRequirement } from "@morpho-org/morpho-sdk";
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
 * const user = walletClient.account.address;
 * const client = createPublicClient({ chain: base, transport: http() });
 * const chainId = 8453;
 * const midnightBundlesV2 = getChainAddress(chainId, "midnightBundlesV2");
 * const tx = await getMidnightAuthorizationRequirement({
 *   viemClient: client,
 *   chainId,
 *   owner: user,
 *   authorized: midnightBundlesV2,
 * });
 * if (tx) {
 *   await walletClient.sendTransaction({
 *     to: tx.to,
 *     data: tx.data,
 *     value: tx.value,
 *   });
 * }
 * ```
 */
export const getMidnightAuthorizationRequirement = async (
  params: GetMidnightAuthorizationRequirementParams,
): Promise<Readonly<Transaction<MidnightAuthorizationAction>> | null> => {
  return getParsedMidnightAuthorizationRequirement(parseMidnightAuthorizationRequirement(params));
};

/** Reads and builds from the complete checked authorization invocation. @internal */
export const getParsedMidnightAuthorizationRequirement = async (
  params: MidnightAuthorizationRequirementInput,
  chainCheck: ChainCheck = createChainCheck(params.viemClient, params.chainId),
): Promise<Readonly<Transaction<MidnightAuthorizationAction>> | null> => {
  await chainCheck();
  const midnight = getChainAddress(params.chainId, 'midnight');
  const isAuthorized = await readContract(params.viemClient, {
    address: midnight,
    abi: midnightAbi,
    functionName: 'isAuthorized',
    args: [params.owner, params.authorized],
  });

  if (isAuthorized) {
    return null;
  }

  return deepFreeze({
    to: midnight,
    value: 0n,
    data: encodeFunctionData({
      abi: midnightAbi,
      functionName: 'setIsAuthorized',
      args: [params.authorized, true, params.owner],
    }),
    action: {
      type: 'midnightAuthorization',
      args: {
        authorized: params.authorized,
        isAuthorized: true,
        onBehalf: params.owner,
      },
    },
  });
};
