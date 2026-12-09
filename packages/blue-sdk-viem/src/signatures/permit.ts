import { type Address, type ChainId, getChainAddresses, type Token } from '@morpho-org/blue-sdk';
import { isAddressEqual, type TypedDataDefinition } from 'viem';

import {
  InvalidPermitDomainChainIdError,
  InvalidPermitDomainVerifyingContractError,
  MissingPermitDomainNameError,
  UnsupportedPermitDomainExtensionsError,
} from '../error.js';

/** Message fields for ERC-2612 permit typed data. */
export interface PermitArgs {
  erc20: Token;
  owner: Address;
  spender: Address;
  allowance: bigint;
  nonce: bigint;
  deadline: bigint;
}

const permitTypes = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

/**
 * Permit signature for ERC20 tokens, following EIP-2612.
 * Fails closed when fetched EIP-5267 metadata is not bound to the token and chain.
 * Consumers should use another approval path instead of signing an unsafe domain.
 * Docs: https://eips.ethereum.org/EIPS/eip-2612
 * @param args The permit message fields and ERC20 token metadata.
 * @param chainId The expected chain ID for the permit domain.
 * @returns Typed data ready to pass to a wallet for signing.
 * @throws MissingPermitDomainNameError when the token exposes neither `name()` nor `eip712Domain()`, so its permit domain is unknown.
 * @throws InvalidPermitDomainChainIdError when fetched EIP-5267 metadata targets another chain or omits `chainId`.
 * @throws InvalidPermitDomainVerifyingContractError when fetched EIP-5267 metadata targets another token or omits `verifyingContract`.
 * @throws UnsupportedPermitDomainExtensionsError when fetched EIP-5267 metadata advertises extension fields unsupported by this helper.
 * @example
 * ```ts
 * import { ChainId, type Token } from "@morpho-org/blue-sdk";
 * import { getPermitTypedData } from "@morpho-org/blue-sdk-viem";
 * import type { Account, Address, Chain, Transport, WalletClient } from "viem";
 *
 * declare const walletClient: WalletClient<Transport, Chain, Account>;
 * declare const token: Token;
 * declare const spender: Address;
 * declare const nonce: bigint;
 * declare const deadline: bigint;
 *
 * const owner = walletClient.account.address;
 * const typedData = getPermitTypedData(
 *   {
 *     erc20: token,
 *     owner,
 *     spender,
 *     allowance: 1_000000n,
 *     nonce,
 *     deadline,
 *   },
 *   ChainId.EthMainnet,
 * );
 * const signature = await walletClient.signTypedData({
 *   ...typedData,
 *   account: walletClient.account,
 * });
 * ```
 */
export const getPermitTypedData = (
  { deadline, owner, nonce, spender, erc20, allowance }: PermitArgs,
  chainId: ChainId,
): TypedDataDefinition<typeof permitTypes, 'Permit'> => {
  const { usdc, eurc } = getChainAddresses(chainId);

  const eip5267Domain = erc20.eip5267Domain;

  if (eip5267Domain?.extensions.length) {
    throw new UnsupportedPermitDomainExtensionsError(erc20.address, eip5267Domain.extensions);
  }

  const domain = eip5267Domain?.eip712Domain;

  if (domain != null) {
    if (domain.chainId !== chainId) {
      throw new InvalidPermitDomainChainIdError(erc20.address, chainId, domain.chainId);
    }

    if (
      domain.verifyingContract == null ||
      !isAddressEqual(domain.verifyingContract, erc20.address)
    ) {
      throw new InvalidPermitDomainVerifyingContractError(erc20.address, domain.verifyingContract);
    }
  }

  if (domain == null && erc20.name == null) {
    throw new MissingPermitDomainNameError(erc20.address);
  }

  const isCirclePermitV2Token =
    (usdc != null && isAddressEqual(erc20.address, usdc)) ||
    (eurc != null && isAddressEqual(erc20.address, eurc));

  const permitDomain = domain ?? {
    name: erc20.name,
    version: isCirclePermitV2Token ? '2' : '1',
    chainId,
    verifyingContract: erc20.address,
  };

  return {
    domain: { ...permitDomain },
    types: {
      Permit: [
        { ...permitTypes.Permit[0] },
        { ...permitTypes.Permit[1] },
        { ...permitTypes.Permit[2] },
        { ...permitTypes.Permit[3] },
        { ...permitTypes.Permit[4] },
      ],
    },
    message: {
      owner,
      spender,
      value: allowance,
      nonce,
      deadline,
    },
    primaryType: 'Permit',
  };
};
