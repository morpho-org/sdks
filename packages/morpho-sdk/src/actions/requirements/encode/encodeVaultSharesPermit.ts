import { type Address, Eip5267Domain, Token } from '@morpho-org/blue-sdk';
import { getPermitTypedData } from '@morpho-org/blue-sdk-viem';
import { deepFreeze, Time } from '@morpho-org/morpho-ts';
import { maxUint256, type WalletClient, zeroHash } from 'viem';

import { signAndVerifyTypedData } from '../../../helpers/signAndVerifyTypedData.js';
import { validateDeadline, validateUserAddress } from '../../../helpers/validate.js';
import { validateRequirementSpender } from '../../../helpers/validateRequirementSpender.js';
import {
  type Erc2612RequirementSignature,
  ExpiredDeadlineError,
  type PermitRequirementSignature,
  type ReferenceTimestampParams,
  type Requirement,
} from '../../../types/index.js';

/** Parameters for {@link encodeVaultSharesPermit}. */
export interface EncodeVaultSharesPermitParams extends ReferenceTimestampParams {
  /** Vault share token, including V1 permit-domain metadata when available. */
  readonly vault: Token;
  /** Vault generation, which selects the standard V1 or two-field V2 domain. */
  readonly version: 'vaultV1' | 'vaultV2';
  /** Registered fixed vault bundles spender. */
  readonly spender: Address;
  /** Account that owns the vault shares. */
  readonly owner: Address;
  /** Target chain. */
  readonly chainId: number;
  /** Current vault permit nonce for the owner. */
  readonly nonce: bigint;
  /** Shared permit and bundle deadline. */
  readonly deadline: bigint;
}

declare const vaultSharesPermitInput: unique symbol;
/** Complete checked share-permit invocation with an owned signing-domain token. @internal */
export type VaultSharesPermitInput = Readonly<EncodeVaultSharesPermitParams> & {
  readonly [vaultSharesPermitInput]: true;
};

/**
 * Builds an unlimited ERC-2612 shares-permit requirement used by a vault exit.
 *
 * Vault V1 uses the standard token permit domain. Vault V2 uses its protocol-specific domain with
 * only `chainId` and `verifyingContract`. The requirement's `action.typedData` holds the EIP-712
 * payload so it can be inspected or displayed before signing.
 *
 * @param params.vault - Vault share token, including V1 permit-domain metadata when available.
 * @param params.version - Vault generation selecting the standard V1 or two-field V2 domain.
 * @param params.spender - Registered VaultBundlesV1 or VaultExitBundlesV1 spender.
 * @param params.owner - Account that owns and authorizes spending of the vault shares.
 * @param params.chainId - Chain on which the vault and spender are deployed.
 * @param params.nonce - Current vault permit nonce for the owner.
 * @param params.deadline - Shared permit and bundle deadline, as a Unix timestamp in seconds.
 * @param params.now - See {@link ReferenceTimestampParams.now}.
 * @returns A requirement whose `action.typedData` is the EIP-712 payload and whose `sign()` result
 *   can be embedded in fixed vault-bundles calldata.
 * @throws {UnsupportedChainIdError} when no address registry exists for `chainId`.
 * @throws {UnsupportedErc20ApprovalSpenderError} when `spender` is not a registered fixed vault-bundles contract.
 * @throws {NonPositiveInputError} when `deadline` is not positive.
 * @throws {InputExceedsMaxError} when `deadline` exceeds uint256.
 * @throws {ExpiredDeadlineError} when `deadline` is not in the future.
 * @throws {MissingClientPropertyError} from `sign()` when the wallet has no account.
 * @throws {AddressMismatchError} from `sign()` when `userAddress` differs from `owner`, or when the
 *   wallet account differs from `userAddress`.
 * @throws {ChainIdMismatchError} from `sign()` when the wallet targets another chain.
 * @throws {InvalidSignatureError} from `sign()` when signature recovery fails.
 * @throws {MalformedSignatureError} from `sign()` when the wallet returns a malformed signature.
 * @throws {InvalidPermitDomainChainIdError} when a Vault V1 permit domain targets another chain or omits `chainId`.
 * @throws {InvalidPermitDomainVerifyingContractError} when a Vault V1 permit domain targets another token or omits `verifyingContract`.
 * @throws {UnsupportedPermitDomainExtensionsError} when a Vault V1 permit domain advertises unsupported extensions.
 * @throws {MissingPermitDomainNameError} when a Vault V1 `vault` has neither an EIP-5267 domain
 *   nor a `name`, so its permit domain is unknown.
 * @example
 * ```ts
 * import { encodeVaultSharesPermit } from "@morpho-org/morpho-sdk";
 * import { erc2612Abi } from "@morpho-org/morpho-sdk/abis";
 * import { getChainAddress } from "@morpho-org/morpho-sdk/addresses";
 * import { fetchToken } from "@morpho-org/morpho-sdk/fetch";
 * import { createPublicClient, http, type Account, type Chain, type Transport, type WalletClient } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * const keyrockUsdcVaultV2 = "0x04422053aDDbc9bB2759b248B574e3FCA76Bc145";
 * declare const walletClient: WalletClient<Transport, Chain, Account>;
 * const owner = walletClient.account.address;
 * const client = createPublicClient({ chain: mainnet, transport: http() });
 * const { timestamp } = await client.getBlock();
 * const nonce = await client.readContract({
 *   address: keyrockUsdcVaultV2,
 *   abi: erc2612Abi,
 *   functionName: "nonces",
 *   args: [owner],
 * });
 * const requirement = encodeVaultSharesPermit({
 *   vault: await fetchToken(keyrockUsdcVaultV2, client),
 *   version: "vaultV2",
 *   spender: getChainAddress(mainnet.id, "bundles.vaultExitBundlesV1"),
 *   owner,
 *   chainId: mainnet.id,
 *   nonce,
 *   deadline: timestamp + 3_600n,
 * });
 * const signature = await requirement.sign(walletClient, owner);
 * // signature satisfies PermitRequirementSignature
 * ```
 */
export const encodeVaultSharesPermit = (
  params: EncodeVaultSharesPermitParams,
): Requirement<PermitRequirementSignature> => {
  return encodeParsedVaultSharesPermit(parseVaultSharesPermit(params));
};

/** Owns domain normalization and static validation for the whole share-permit call. @internal */
export const parseVaultSharesPermit = (
  params: EncodeVaultSharesPermitParams,
): VaultSharesPermitInput => {
  const input = {
    vault: params.vault,
    version: params.version,
    spender: params.spender,
    owner: params.owner,
    chainId: params.chainId,
    nonce: params.nonce,
    deadline: params.deadline,
    now: params.now,
  };
  const { vault: inputVault, version, spender, chainId, deadline } = input;
  const inputDomain = inputVault.eip5267Domain;
  let eip5267Domain: Eip5267Domain | undefined;
  if (version === 'vaultV2') {
    eip5267Domain = new Eip5267Domain({
      // Only the bitmap-selected fields enter Vault V2's domain separator.
      fields: '0x0c',
      name: '',
      version: '',
      chainId: BigInt(chainId),
      verifyingContract: inputVault.address,
      salt: zeroHash,
      extensions: [],
    });
  } else if (inputDomain != null) {
    eip5267Domain = new Eip5267Domain({
      fields: inputDomain.fields,
      name: inputDomain.name,
      version: inputDomain.version,
      chainId: inputDomain.chainId,
      verifyingContract: inputDomain.verifyingContract,
      salt: inputDomain.salt,
      extensions: [...inputDomain.extensions],
    });
  }
  const vault = new Token({
    address: inputVault.address,
    name: inputVault.name,
    eip5267Domain,
  });

  // Bind the permit to one of the registered fixed vault bundles deployments.
  validateRequirementSpender({
    chainId,
    spender,
    allowed: ['vaultExitBundlesV1', 'vaultBundlesV1'],
  });

  // Validate the explicit deadline: this exported encoder can be called independently of the
  // guarded resolvers, and an out-of-range or already-expired deadline otherwise surfaces only as
  // a downstream wallet typed-data error or an on-chain revert.
  validateDeadline(deadline);
  return { ...input, vault } as VaultSharesPermitInput;
};

/** Builds the complete checked share permit, retaining the dynamic expiry guard. @internal */
export const encodeParsedVaultSharesPermit = (
  params: VaultSharesPermitInput,
): Requirement<PermitRequirementSignature> => {
  const { vault, spender, owner, chainId, nonce, deadline } = params;
  const now = params.now ?? Time.timestamp();
  if (deadline <= now) {
    throw new ExpiredDeadlineError(deadline, now);
  }

  const permitTypedData = getPermitTypedData(
    {
      owner,
      spender,
      allowance: maxUint256,
      nonce,
      deadline,
      erc20: vault,
    },
    chainId,
  );
  const typedData = deepFreeze({
    ...permitTypedData,
    domain: { ...permitTypedData.domain },
  });

  const action: Requirement<Erc2612RequirementSignature>['action'] = {
    type: 'permit',
    args: {
      spender,
      amount: maxUint256,
      deadline,
      nonce,
    },
    typedData,
  };

  return {
    action,
    async sign(client: WalletClient, userAddress: Address) {
      // The bundle spends msg.sender's shares, so another signer cannot authorize this exit.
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
          amount: maxUint256,
          asset: vault.address,
          nonce,
        },
        action,
      });
    },
  };
};
