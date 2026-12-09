import type { Address } from '@morpho-org/blue-sdk';

import { getAuthorizationTypedData } from '@morpho-org/blue-sdk-viem';
import { deepFreeze, getChainAddress, Time } from '@morpho-org/morpho-ts';
import { type Client, isAddressEqual, type WalletClient } from 'viem';

import { signAndVerifyTypedData } from '../../../helpers/signAndVerifyTypedData.js';
import { validateDeadline, validateUserAddress } from '../../../helpers/validate.js';
import {
  type AuthorizationRequirementSignature,
  ChainIdMismatchError,
  ExpiredDeadlineError,
  type ReferenceTimestampParams,
  type Requirement,
  UnsupportedAuthorizationOperatorError,
} from '../../../types/index.js';

/** Parameters for {@link encodeBlueSignatureAuthorization}. */
interface EncodeBlueSignatureAuthorizationParams extends ReferenceTimestampParams {
  /** Account granting the authorization and signing it (the Morpho `authorizer`). */
  owner: Address;
  /** BlueBundlesV1 operator to authorize on Morpho; must be the chain's registered deployment. */
  authorized: Address;
  /** Target chain id; must match `viemClient.chain.id`. */
  chainId: number;
  /** The owner's current Morpho authorization nonce. */
  nonce: bigint;
  /** Whether to grant (`true`, default) or revoke (`false`) the authorization. */
  isAuthorized?: boolean;
  /** Signature deadline in seconds. Defaults to two hours from now. */
  deadline?: bigint;
}

declare const blueSignatureAuthorizationInput: unique symbol;
/** Complete checked authorization signature invocation. @internal */
export type BlueSignatureAuthorizationInput = Readonly<EncodeBlueSignatureAuthorizationParams> & {
  readonly isAuthorized: boolean;
  readonly [blueSignatureAuthorizationInput]: true;
};

/** Checks the standalone invocation without defaulting the required operator. @internal */
export const parseBlueSignatureAuthorization = (
  viemClient: Client,
  params: EncodeBlueSignatureAuthorizationParams,
): BlueSignatureAuthorizationInput => {
  const input = {
    owner: params.owner,
    authorized: params.authorized,
    chainId: params.chainId,
    nonce: params.nonce,
    isAuthorized: params.isAuthorized,
    deadline: params.deadline,
    now: params.now,
  };
  if (viemClient.chain?.id !== input.chainId) {
    throw new ChainIdMismatchError(viemClient.chain?.id, input.chainId);
  }
  const blueBundlesV1 = getChainAddress(input.chainId, 'bundles.blueBundlesV1');
  if (!isAddressEqual(blueBundlesV1, input.authorized)) {
    throw new UnsupportedAuthorizationOperatorError(input.authorized, input.chainId);
  }
  if (input.deadline != null) {
    validateDeadline(input.deadline);
  }
  const { isAuthorized = true } = input;
  return {
    ...input,
    isAuthorized,
  } as BlueSignatureAuthorizationInput;
};

/**
 * Builds a Morpho authorization `Requirement` that, once signed, lets BlueBundlesV1 operate on
 * Morpho on the signer's behalf.
 *
 * The returned `Requirement.sign()` produces the EIP-712 signature over Morpho's `Authorization`
 * typed data, verifies it against the connected account, and returns a deep-frozen
 * `RequirementSignature` the selected transaction route consumes. The requirement's
 * `action.typedData` holds that EIP-712 payload so it can be inspected or displayed before signing.
 * Deadline defaults to two hours from `params.now` (the deprecated fallback uses the device clock).
 * The operator pin applies to grants and revocations alike: revoking a previously registered
 * operator is outside this helper's scope.
 *
 * @param viemClient - Connected viem `Client` whose `chain.id` matches `params.chainId`.
 * @param params - Authorization encoding parameters.
 * @param params.owner - Account granting the authorization and signing it (the Morpho `authorizer`).
 * @param params.authorized - BlueBundlesV1 operator to authorize; must be the chain's
 *   registered BlueBundlesV1 deployment, so a misconfigured `authorized` cannot grant an
 *   arbitrary address control over the signer's Morpho positions.
 * @param params.chainId - Target chain id.
 * @param params.nonce - The owner's current Morpho authorization nonce.
 * @param params.isAuthorized - Grant (`true`, default) or revoke (`false`).
 * @param params.deadline - Optional signature deadline in seconds.
 * @param params.now - See {@link ReferenceTimestampParams.now}.
 * @returns A `Requirement` whose `action.typedData` is the EIP-712 payload and whose
 *   `sign(client, userAddress)` produces the deep-frozen signature.
 * @throws {ChainIdMismatchError} when `viemClient.chain?.id !== params.chainId`.
 * @throws {UnsupportedChainIdError} when `params.chainId` is absent from the address registry.
 * @throws {UnknownAddressError} when BlueBundlesV1 is not registered on `params.chainId`.
 * @throws {UnsupportedAuthorizationOperatorError} when `params.authorized` is not the chain's
 *   registered BlueBundlesV1 deployment.
 * @throws {NonPositiveInputError} when a provided `deadline` is not positive.
 * @throws {InputExceedsMaxError} when a provided `deadline` exceeds `uint256`.
 * @throws {ExpiredDeadlineError} when a provided `deadline` is positive but not in the future.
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
 * import { encodeBlueSignatureAuthorization } from "@morpho-org/morpho-sdk";
 * import { blueAbi } from "@morpho-org/morpho-sdk/abis";
 * import { getChainAddress } from "@morpho-org/morpho-sdk/addresses";
 *
 * declare const client: WalletClient<Transport, Chain, Account>;
 * const owner = client.account.address;
 * const nonce = await readContract(client, {
 *   address: getChainAddress(mainnet.id, "blue"),
 *   abi: blueAbi,
 *   functionName: "nonce",
 *   args: [owner],
 * });
 * const requirement = await encodeBlueSignatureAuthorization(client, {
 *   owner,
 *   authorized: getChainAddress(mainnet.id, "bundles.blueBundlesV1"),
 *   chainId: mainnet.id,
 *   nonce,
 * });
 * // Inspect the EIP-712 payload (requirement.action.typedData) or sign via requirement.sign(...).
 * ```
 */
export const encodeBlueSignatureAuthorization = async (
  viemClient: Client,
  params: EncodeBlueSignatureAuthorizationParams,
): Promise<Requirement<AuthorizationRequirementSignature>> => {
  return encodeParsedBlueSignatureAuthorization(
    parseBlueSignatureAuthorization(viemClient, params),
  );
};

/** Completes dynamic deadline defaults and builds the checked authorization. @internal */
export const encodeParsedBlueSignatureAuthorization = async (
  params: BlueSignatureAuthorizationInput,
): Promise<Requirement<AuthorizationRequirementSignature>> => {
  const { owner, authorized, chainId, nonce, isAuthorized } = params;
  const timestamp = params.now ?? Time.timestamp();
  if (params.deadline != null && params.deadline <= timestamp) {
    throw new ExpiredDeadlineError(params.deadline, timestamp);
  }
  const deadline = params.deadline ?? timestamp + Time.s.from.h(2n);

  const typedData = deepFreeze(
    getAuthorizationTypedData(
      { authorizer: owner, authorized, isAuthorized, nonce, deadline },
      chainId,
    ),
  );

  const action: Requirement<AuthorizationRequirementSignature>['action'] = {
    type: 'authorization',
    args: { authorized, isAuthorized, deadline },
    typedData,
  };

  return {
    action,
    async sign(client: WalletClient, userAddress: Address) {
      // The authorizer is fixed at build time (the fetched nonce is owner-specific), so a different
      // signer cannot produce a valid authorization for it.
      validateUserAddress(userAddress, owner);
      const signature = await signAndVerifyTypedData({
        client,
        userAddress,
        typedData,
      });

      return deepFreeze({
        args: {
          owner,
          authorized,
          isAuthorized,
          nonce,
          deadline,
          signature,
        },
        action,
      });
    },
  };
};
