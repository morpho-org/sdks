import type { Token } from '@morpho-org/blue-sdk';

import {
  erc2612Abi,
  type getPermitTypedData,
  InvalidPermitDomainChainIdError,
  InvalidPermitDomainVerifyingContractError,
  isContractRevertError,
  isTransportError,
  isUndecodableResultError,
  MissingPermitDomainNameError,
  UnsupportedPermitDomainExtensionsError,
} from '@morpho-org/blue-sdk-viem';
import { _try, isDefined, Time } from '@morpho-org/morpho-ts';
import {
  type Address,
  type Client,
  getTypesForEIP712Domain,
  type Hex,
  hashDomain,
  type TypedData,
  type TypedDataDomain,
} from 'viem';
import { readContract } from 'viem/actions';

import { validateChainId, validateDeadline } from '../helpers/validate.js';
import { validateRequirementSpender } from '../helpers/validateRequirementSpender.js';
import { ExpiredDeadlineError } from '../types/index.js';
import { validateClientChainId } from './validateClientChainId.js';

interface PermitInputs {
  readonly chainId: number;
  readonly spender: Address;
  readonly deadline?: bigint;
  readonly now: bigint;
}

function validatePermitInputs(
  clientChainId: number | undefined,
  { chainId, spender, deadline, now }: PermitInputs,
): bigint {
  validateChainId(clientChainId, chainId);
  validateRequirementSpender({
    chainId,
    spender,
    allowed: ['vaultBundlesV1', 'blueBundlesV1'],
  });
  if (deadline == null) {
    return now + Time.s.from.h(2n);
  }
  validateDeadline(deadline);
  if (deadline <= now) {
    throw new ExpiredDeadlineError(deadline, now);
  }
  return deadline;
}

/** @internal Validates permit inputs and the transport chain before token metadata reads. */
export async function validateErc2612Permit(client: Client, params: PermitInputs): Promise<bigint> {
  const deadline = validatePermitInputs(client.chain?.id, params);
  await validateClientChainId(client, params.chainId);
  return deadline;
}

function unsupportedPermitRead(error: unknown): undefined {
  if (
    !isTransportError(error) &&
    (isContractRevertError(error) || isUndecodableResultError(error))
  ) {
    return undefined;
  }
  throw error;
}

function matchesPermitDomainSeparator(domain: TypedDataDomain, separator: Hex): boolean {
  return (
    separator.toLowerCase() ===
    hashDomain<TypedData>({
      domain,
      types: { EIP712Domain: getTypesForEIP712Domain({ domain }) },
    }).toLowerCase()
  );
}

type PermitTypedData = ReturnType<typeof getPermitTypedData>;

/** In no ERC: a token may omit it, or return its release number instead of its domain version. */
const versionAbi = [
  {
    type: 'function',
    name: 'version',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
] as const;

/** Domain versions tried after the token's `version()`, which many permit tokens lack. */
const FALLBACK_DOMAIN_VERSIONS = ['1', '2'] as const;

/**
 * @internal Reads the owner nonce and returns the resolved permit with the signing domain that
 * hashes to the token's DOMAIN_SEPARATOR: its EIP-5267 domain or, when it exposes none, the
 * resolved domain with the token's `version()`, "1" or "2".
 * Returns undefined for an unsupported permit, while RPC transport failures propagate.
 */
export async function readErc2612Permit(
  client: Client,
  {
    token,
    owner,
    resolve,
  }: {
    readonly token: Address;
    readonly owner: Address;
    readonly resolve: (
      nonce: bigint,
    ) => Promise<{ readonly erc20: Token; readonly typedData: PermitTypedData }>;
  },
): Promise<PermitTypedData | undefined> {
  const nonce = await readContract(client, {
    abi: erc2612Abi,
    address: token,
    functionName: 'nonces',
    args: [owner],
  }).catch(unsupportedPermitRead);
  if (nonce === undefined) {
    return undefined;
  }

  const permit = await _try(
    () => resolve(nonce),
    MissingPermitDomainNameError,
    InvalidPermitDomainChainIdError,
    InvalidPermitDomainVerifyingContractError,
    UnsupportedPermitDomainExtensionsError,
  );
  if (permit === undefined) {
    return undefined;
  }

  const { erc20, typedData } = permit;
  const hasPublishedDomain = erc20.eip5267Domain != null;
  const [separator, version] = await Promise.all([
    readContract(client, {
      abi: erc2612Abi,
      address: token,
      functionName: 'DOMAIN_SEPARATOR',
    }).catch(unsupportedPermitRead),
    hasPublishedDomain
      ? undefined
      : readContract(client, { abi: versionAbi, address: token, functionName: 'version' }).catch(
          unsupportedPermitRead,
        ),
  ]);
  if (separator === undefined) {
    return undefined;
  }

  const candidates = hasPublishedDomain
    ? [{ ...typedData.domain }]
    : [version, ...FALLBACK_DOMAIN_VERSIONS]
        .filter(isDefined)
        .map((candidate) => ({ ...typedData.domain, version: candidate }));
  const domain = candidates.find((candidate) => matchesPermitDomainSeparator(candidate, separator));
  return domain && { ...typedData, domain };
}
