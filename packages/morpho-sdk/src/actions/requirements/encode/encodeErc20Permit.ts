import type { Address } from '@morpho-org/blue-sdk';
import type { Client, WalletClient } from 'viem';

import { fetchToken, getPermitTypedData } from '@morpho-org/blue-sdk-viem';
import { deepFreeze, Time } from '@morpho-org/morpho-ts';

import { signAndVerifyTypedData } from '../../../helpers/signAndVerifyTypedData.js';
import { validateDeadline, validateUserAddress } from '../../../helpers/validate.js';
import { validateRequirementSpender } from '../../../helpers/validateRequirementSpender.js';
import {
  ChainIdMismatchError,
  type Erc2612RequirementSignature,
  ExpiredDeadlineError,
  type ReferenceTimestampParams,
  type Requirement,
} from '../../../types/index.js';
import { type ChainCheck, createChainCheck } from '../chainCheck.js';

/** Parameters for {@link encodeErc20Permit}. */
interface EncodeErc20PermitParams extends ReferenceTimestampParams {
  token: Address;
  /** Account that owns the tokens and signs the permit. */
  owner: Address;
  spender: Address;
  amount: bigint;
  chainId: number;
  nonce: bigint;
  supportDeployless?: boolean;
  deadline?: bigint;
}

declare const erc20PermitInput: unique symbol;
/** Complete checked ERC-2612 invocation; token metadata remains an RPC concern. @internal */
export type Erc20PermitInput = Readonly<EncodeErc20PermitParams> & {
  readonly [erc20PermitInput]: true;
};

/** Checks the complete direct encoder invocation before RPC. @internal */
export const parseErc20Permit = (
  viemClient: Client,
  params: EncodeErc20PermitParams,
): Erc20PermitInput => {
  const input = {
    token: params.token,
    owner: params.owner,
    spender: params.spender,
    amount: params.amount,
    chainId: params.chainId,
    nonce: params.nonce,
    supportDeployless: params.supportDeployless,
    deadline: params.deadline,
    now: params.now,
  };
  if (viemClient.chain?.id !== input.chainId) {
    throw new ChainIdMismatchError(viemClient.chain?.id, input.chainId);
  }
  validateRequirementSpender({
    chainId: input.chainId,
    spender: input.spender,
    allowed: ['vaultBundlesV1', 'blueBundlesV1'],
  });
  if (input.deadline != null) {
    validateDeadline(input.deadline);
  }
  return { ...input } as Erc20PermitInput;
};

/**
 * Builds an EIP-2612 permit `Requirement` that, once signed, lets a supported SDK spender pull
 * `amount` of `token`.
 *
 * Reads token metadata via `fetchToken`. The returned `Requirement.sign()` produces the EIP-712
 * signature, verifies it against the connected account, and returns a `RequirementSignature`
 * the selected transaction route can consume. The requirement's `action.typedData` holds that
 * EIP-712 payload so it can be inspected or displayed before signing. Deadline defaults to two
 * hours from `params.now` (the deprecated fallback uses the device clock).
 *
 * Does not check the payload against the token's `DOMAIN_SEPARATOR` or `PERMIT_TYPEHASH`. For a token
 * without an EIP-5267 domain, the version is `"2"` for the chain's registered USDC and EURC and `"1"`
 * for any other, which some tokens reject. `getBundlesTokenRequirements` signs the version that
 * matches, and requests an approval for a token whose permit is not ERC-2612's, such as DAI's.
 *
 * @param viemClient - Connected viem `Client` whose `chain.id` matches `params.chainId`.
 * @param params - Permit encoding parameters.
 * @param params.token - ERC-20 token address (must support EIP-2612).
 * @param params.owner - Account that owns the tokens and signs the permit.
 * @param params.spender - Permit spender. Must be VaultBundlesV1 or BlueBundlesV1 for the
 *   chain.
 * @param params.amount - Permit allowance amount, in token base units.
 * @param params.chainId - Target chain id.
 * @param params.nonce - The owner's current EIP-2612 nonce on `token`.
 * @param params.supportDeployless - Whether `fetchToken` should use deployless multicall.
 * @param params.deadline - Signature expiration Unix timestamp in seconds. Defaults to two hours from now.
 * @param params.now - See {@link ReferenceTimestampParams.now}.
 * @returns A `Requirement` whose `action.typedData` is the EIP-712 payload and whose
 *   `sign(client, userAddress)` produces the deep-frozen signature.
 * @throws {ChainIdMismatchError} when `viemClient.chain?.id !== params.chainId`, or when the RPC
 *   reports another chain via `eth_chainId` (checked after the deadline, before the metadata read).
 * @throws {UnsupportedChainIdError} when `chainId` is absent from the address registry.
 * @throws {UnsupportedErc20ApprovalSpenderError} when `spender` is not VaultBundlesV1 or
 *   BlueBundlesV1 for `chainId`.
 * @throws {NonPositiveInputError} when an explicit `deadline` is not positive.
 * @throws {InputExceedsMaxError} when an explicit `deadline` exceeds `uint256`.
 * @throws {ExpiredDeadlineError} when an explicit `deadline` is positive but not in the future.
 * @throws {UnknownTokenError} when `decimals()` reverts, has no code, returns undecodable data, or is out of range.
 * @throws {MalformedTokenMetadataError} when the token's `eip712Domain()` or
 *   `bytes32` `name`/`symbol` retry returns non-empty data that does not decode, or when the
 *   deployless query reports malformed `name()`/`symbol()`/`eip712Domain()` returndata (no fallback).
 * @throws {InvalidPermitDomainChainIdError} when the EIP-5267 domain names another chain.
 * @throws {InvalidPermitDomainVerifyingContractError} when the EIP-5267 domain names another token.
 * @throws {UnsupportedPermitDomainExtensionsError} when the EIP-5267 domain has extensions.
 * @throws {MissingPermitDomainNameError} when the token exposes neither `name()` nor
 *   `eip712Domain()`, so its permit domain is unknown.
 * @throws {viem.BaseError} when the `eth_chainId` request or a token metadata read fails at the
 *   transport.
 * @throws {MissingClientPropertyError} from `sign()` when the client has no `account.address`.
 * @throws {AddressMismatchError} from `sign()` when `userAddress` differs from `owner`, or when the
 *   client account differs from `userAddress`.
 * @throws {InvalidSignatureError} from `sign()` when EIP-712 verification fails.
 * @throws {MalformedSignatureError} from `sign()` when the wallet returns a malformed signature.
 * @example
 * ```ts
 * import { type Account, type Chain, type Transport, type WalletClient } from "viem";
 * import { readContract } from "viem/actions";
 * import { mainnet } from "viem/chains";
 * import { encodeErc20Permit } from "@morpho-org/morpho-sdk";
 * import { erc2612Abi } from "@morpho-org/morpho-sdk/abis";
 * import { addressesRegistry, getChainAddress } from "@morpho-org/morpho-sdk/addresses";
 *
 * declare const client: WalletClient<Transport, Chain, Account>;
 * const owner = client.account.address;
 * // Must implement standard ERC-2612. DAI falls back to a direct ERC-20 approval in requirement helpers.
 * const token = addressesRegistry[mainnet.id].usdc;
 * const nonce = await readContract(client, {
 *   address: token,
 *   abi: erc2612Abi,
 *   functionName: "nonces",
 *   args: [owner],
 * });
 * const requirement = await encodeErc20Permit(client, {
 *   token,
 *   owner,
 *   spender: getChainAddress(mainnet.id, "bundles.blueBundlesV1"),
 *   amount: 1_000_000n,
 *   chainId: mainnet.id,
 *   nonce,
 * });
 * // Inspect the EIP-712 payload, then sign via the requirement:
 * const typedData = requirement.action.typedData;
 * const signed = await requirement.sign(client, owner);
 * ```
 */
export const encodeErc20Permit = async (
  viemClient: Client,
  params: EncodeErc20PermitParams,
): Promise<Requirement<Erc2612RequirementSignature>> => {
  return encodeParsedErc20Permit({ viemClient }, parseErc20Permit(viemClient, params));
};

/** Encodes the checked permit with the domain its token metadata resolves to. @internal */
export const encodeParsedErc20Permit = async (
  context: { readonly viemClient: Client; readonly chainCheck?: ChainCheck },
  params: Erc20PermitInput,
): Promise<Requirement<Erc2612RequirementSignature>> => {
  const { typedData } = await resolveErc20PermitTypedData(context, params);
  return buildErc20PermitRequirement(params.token, typedData);
};

/** Completes dynamic time defaults and consumes the checked permit before RPC. @internal */
export const resolveErc20PermitTypedData = async (
  {
    viemClient,
    chainCheck: providedChainCheck,
  }: { readonly viemClient: Client; readonly chainCheck?: ChainCheck },
  params: Erc20PermitInput,
) => {
  const chainCheck = providedChainCheck ?? createChainCheck(viemClient, params.chainId);
  const { token, owner, spender, amount, chainId, nonce, supportDeployless } = params;
  const timestamp = params.now ?? Time.timestamp();
  if (params.deadline != null && params.deadline <= timestamp) {
    throw new ExpiredDeadlineError(params.deadline, timestamp);
  }
  const deadline = params.deadline ?? timestamp + Time.s.from.h(2n);

  await chainCheck();
  const erc20 = await fetchToken(token, viemClient, {
    deployless: supportDeployless,
  });

  const typedData = getPermitTypedData(
    {
      erc20,
      owner,
      spender,
      allowance: amount,
      nonce,
      deadline,
    },
    chainId,
  );
  return { erc20, typedData };
};

/** Builds the signable requirement once the permit's domain is settled. @internal */
export const buildErc20PermitRequirement = (
  token: Address,
  permitTypedData: ReturnType<typeof getPermitTypedData>,
): Requirement<Erc2612RequirementSignature> => {
  const { owner, spender, value: amount, nonce, deadline } = permitTypedData.message;
  const typedData = deepFreeze({
    ...permitTypedData,
    domain: { ...permitTypedData.domain },
  });

  const action: Requirement<Erc2612RequirementSignature>['action'] = {
    type: 'permit',
    args: {
      spender,
      amount,
      deadline,
      nonce,
    },
    typedData,
  };

  return {
    action,
    async sign(client: WalletClient, userAddress: Address) {
      // The permit's owner is fixed at build time (the fetched nonce is owner-specific), so a
      // different signer cannot produce a valid signature for it.
      validateUserAddress(userAddress, owner);
      const signature = await signAndVerifyTypedData({
        client,
        userAddress,
        typedData,
      });

      return deepFreeze({
        args: {
          owner,
          signature,
          deadline,
          amount,
          asset: token,
          nonce,
        },
        action,
      });
    },
  };
};
