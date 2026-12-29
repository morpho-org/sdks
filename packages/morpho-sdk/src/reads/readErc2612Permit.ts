import type { Token } from '@morpho-org/blue-sdk';

import {
  erc2612Abi,
  type getPermitTypedData,
  InvalidPermitDomainChainIdError,
  InvalidPermitDomainVerifyingContractError,
  isContractRevertError,
  isTransportError,
  isUndecodableResultError,
  MalformedTokenMetadataError,
  MissingPermitDomainNameError,
  UnsupportedPermitDomainExtensionsError,
} from '@morpho-org/blue-sdk-viem';
import { _try, isDefined, Time } from '@morpho-org/morpho-ts';
import {
  type Address,
  BaseError,
  type Client,
  getTypesForEIP712Domain,
  type Hex,
  hashDomain,
  InternalRpcError,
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

/** In no ERC: a token may omit it. DAI and its forks return the hash of their own permit struct. */
const permitTypehashAbi = [
  {
    type: 'function',
    name: 'PERMIT_TYPEHASH',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'bytes32' }],
  },
] as const;

/** keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"). */
const ERC2612_PERMIT_TYPEHASH =
  '0x6e71edae12b1b97f4d1f60370fef10105fa2faae0126114a169c64845d6126c9';

/**
 * Whether a failed getter read shows that the token does not expose the getter: the call reverted or
 * returned nothing. viem also reports any JSON-RPC -32603 as a revert, although a failing node sends
 * that code too. A real revert says so in its message, which wallets nest in `data`.
 */
function isMissingGetter(error: unknown): boolean {
  if (!(error instanceof BaseError) || !isContractRevertError(error)) {
    return false;
  }
  if (error.walk((cause) => cause instanceof InternalRpcError) === null) {
    return true;
  }
  const { message, data } = error.walk() as Error & {
    readonly data?: { readonly message?: string };
  };
  return /revert/i.test(`${message} ${data?.message}`);
}

/**
 * Whether the token's permit takes ERC-2612's struct: its PERMIT_TYPEHASH is ERC-2612's, or the token
 * exposes none, as most do. An answer that shows neither counts as another struct.
 */
async function takesErc2612Struct(client: Client, token: Address): Promise<boolean> {
  try {
    const typehash = await readContract(client, {
      abi: permitTypehashAbi,
      address: token,
      functionName: 'PERMIT_TYPEHASH',
    });
    return typehash.toLowerCase() === ERC2612_PERMIT_TYPEHASH;
  } catch (error) {
    // Rethrows transport failures, as for the other permit reads.
    unsupportedPermitRead(error);
    return isMissingGetter(error);
  }
}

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
 * Returns undefined for an unsupported permit, such as one whose PERMIT_TYPEHASH is not ERC-2612's
 * or whose token returns malformed metadata, while RPC transport failures propagate.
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
    MalformedTokenMetadataError,
  );
  if (permit === undefined) {
    return undefined;
  }

  const { erc20, typedData } = permit;
  const hasPublishedDomain = erc20.eip5267Domain != null;
  const [separator, isErc2612Struct, version] = await Promise.all([
    readContract(client, {
      abi: erc2612Abi,
      address: token,
      functionName: 'DOMAIN_SEPARATOR',
    }).catch(unsupportedPermitRead),
    takesErc2612Struct(client, token),
    hasPublishedDomain
      ? undefined
      : readContract(client, { abi: versionAbi, address: token, functionName: 'version' }).catch(
          unsupportedPermitRead,
        ),
  ]);
  if (separator === undefined || !isErc2612Struct) {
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
