import { type Address, type ChainId, type MarketId, MathLib } from '@morpho-org/blue-sdk';
import { BaseError, ContractFunctionRevertedError } from 'viem';

/** Thrown when a decimal string cannot be parsed into token units. */
export class InvalidNumberError extends Error {
  constructor(public readonly value: string) {
    super(`Invalid number "${value}": expected a decimal string such as "1.25" or "-0.5".`);
  }
}

/** Thrown when a block tag resolves to a pending block without a block number. */
export class UnresolvedBlockNumberError extends Error {
  constructor(public readonly blockTag: string) {
    super(
      `Block "${blockTag}" has no block number yet (pending). Pass a mined blockNumber or a blockTag such as "latest", "safe" or "finalized".`,
    );
    this.name = 'UnresolvedBlockNumberError';
  }
}

/** Thrown when fetched Morpho Blue market params do not hash to the requested market id; the RPC returned another market's params. */
export class MarketParamsIdMismatchError extends Error {
  /**
   * @param marketId - Requested market id.
   * @param receivedMarketId - Market id computed from the fetched params.
   */
  constructor(
    public readonly marketId: MarketId,
    public readonly receivedMarketId: MarketId,
  ) {
    super(
      `Market params fetched for market "${marketId}" hash to market "${receivedMarketId}". Check the RPC endpoint: it returned params for another market.`,
    );
    this.name = 'MarketParamsIdMismatchError';
  }
}

/** Thrown when a permit domain targets another chain; consumers should not sign it. */
export class InvalidPermitDomainChainIdError extends Error {
  // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
  constructor(
    public readonly token: Address,
    public readonly expectedChainId: ChainId,
    public readonly domainChainId: number | undefined,
  ) {
    super(
      `Invalid permit domain chain ID for token "${token}": expected "${expectedChainId}", got "${domainChainId}"`,
    );
  }
}

/** Thrown when a Permit2 allowance `expiration` is not a uint48 timestamp in seconds; Permit2 cannot sign it. */
export class Permit2ExpirationOutOfRangeError extends Error {
  constructor(public readonly expiration: number) {
    super(
      `Permit2 expiration "${expiration}" is not an integer between 0 and ${MathLib.MAX_UINT_48}. Pass a Unix timestamp in seconds, or omit expiration for the maximum.`,
    );
    this.name = 'Permit2ExpirationOutOfRangeError';
  }
}

/** Thrown when a permit domain targets another token; consumers should not sign it. */
export class InvalidPermitDomainVerifyingContractError extends Error {
  constructor(
    public readonly token: Address,
    public readonly domainVerifyingContract: Address | undefined,
  ) {
    super(
      `Invalid permit domain verifying contract: expected "${token}", got "${domainVerifyingContract}"`,
    );
  }
}

/** Thrown when a token exposes neither `name()` nor `eip712Domain()`, so its EIP-2612 permit domain name is unknown; consumers should use an approval or Permit2 instead. */
export class MissingPermitDomainNameError extends Error {
  constructor(public readonly token: Address) {
    super(
      `Token "${token}" exposes neither name() nor eip712Domain(), so its EIP-2612 permit domain is unknown. Use an approval or Permit2 instead.`,
    );
  }
}

/** Optional token metadata fields that can answer with malformed data. */
export type TokenMetadataField = 'name' | 'symbol' | 'eip712Domain';

/** Thrown when a token answers `name()`, `symbol()` or `eip712Domain()` with non-empty data that does not decode; consumers should not trust or sign against this token's metadata. */
export class MalformedTokenMetadataError extends Error {
  // oxlint-disable-next-line eslint/max-params -- TODO refactor to ≤2 params
  constructor(
    public readonly token: Address,
    public readonly field: TokenMetadataField,
    options?: { cause?: unknown },
  ) {
    super(
      `Token "${token}" returned malformed ${field}() data, so its metadata cannot be trusted. Do not sign a permit for this token; verify the token address.`,
      options,
    );
  }
}

/** Thrown when a permit domain advertises unsupported EIP-5267 extensions. */
export class UnsupportedPermitDomainExtensionsError extends Error {
  public readonly extensions: readonly bigint[];

  constructor(
    public readonly token: Address,
    extensions: readonly bigint[],
  ) {
    super(
      `Unsupported EIP-5267 domain extensions for token "${token}": expected no extensions, got "${extensions.join(', ')}". Use another approval path instead of signing this permit.`,
    );

    this.extensions = [...extensions];
  }
}

/** Thrown by `restructure` when the ABI has no function item matching the requested name. */
export class UnknownAbiFunctionError extends Error {
  /** @param functionName - Function name looked up in the ABI. */
  constructor(public readonly functionName: string) {
    super(
      `ABI has no function named "${functionName}". Pass the ABI and function name of the read whose outputs are being restructured.`,
    );
    this.name = 'UnknownAbiFunctionError';
  }
}

/** Thrown by `restructure` when an ABI function has unnamed outputs, so its tuple cannot be mapped to object keys. */
export class UnnamedAbiOutputsError extends Error {
  /** @param functionName - ABI function whose outputs lack names. */
  constructor(public readonly functionName: string) {
    super(
      `ABI function "${functionName}" has unnamed outputs. Name every output in the ABI, or read the tuple positionally instead of restructuring it.`,
    );
    this.name = 'UnnamedAbiOutputsError';
  }
}

/** Thrown by `readContractRestructured` when the contract read returns a single value instead of a tuple. */
export class NonTupleReturnValueError extends Error {
  /** @param functionName - Contract function that returned a non-tuple value. */
  constructor(public readonly functionName: string) {
    super(
      `Contract function "${functionName}" returned a non-tuple value. Use viem's readContract for single-output functions; readContractRestructured only applies to tuple outputs.`,
    );
    this.name = 'NonTupleReturnValueError';
  }
}

/**
 * Checks if an error is a contract revert with the "UnknownOfFactory" error name.
 *
 * Used to propagate factory validation errors instead of falling back to multicall.
 *
 * @param error - Error thrown by viem or another read path.
 * @returns `true` when `error` wraps a viem `ContractFunctionRevertedError` named
 *   `UnknownOfFactory`.
 * @example
 * ```ts
 * import { isUnknownOfFactoryError } from "@morpho-org/blue-sdk-viem";
 *
 * declare const error: unknown;
 * if (isUnknownOfFactoryError(error)) throw error;
 * ```
 */
export function isUnknownOfFactoryError(error: unknown): boolean {
  if (!(error instanceof BaseError)) {
    return false;
  }

  const revertError = error.walk((err) => err instanceof ContractFunctionRevertedError);

  return (
    revertError instanceof ContractFunctionRevertedError &&
    revertError.data?.errorName === 'UnknownOfFactory'
  );
}

/**
 * Checks if an error is a contract revert with the "UnsupportedVaultV2Adapter"
 * error name, returning the offending adapter address if so. Used to propagate
 * adapter validation errors from the deployless `GetVaultV2.query` to the
 * caller as a typed {@link UnsupportedVaultV2AdapterError}.
 *
 * @param error - Error thrown by viem or another read path.
 * @returns The unsupported adapter address when present, or `null` when the error does not match.
 * @example
 * ```ts
 * import { UnsupportedVaultV2AdapterError } from "@morpho-org/blue-sdk";
 * import { getUnsupportedVaultV2Adapter } from "@morpho-org/blue-sdk-viem";
 *
 * declare const error: unknown;
 * const adapter = getUnsupportedVaultV2Adapter(error);
 * if (adapter != null) throw new UnsupportedVaultV2AdapterError(adapter);
 * ```
 */
export function getUnsupportedVaultV2Adapter(error: unknown): Address | null {
  if (!(error instanceof BaseError)) {
    return null;
  }

  const revertError = error.walk((err) => err instanceof ContractFunctionRevertedError);

  if (
    !(revertError instanceof ContractFunctionRevertedError) ||
    revertError.data?.errorName !== 'UnsupportedVaultV2Adapter'
  ) {
    return null;
  }

  const [adapter] = revertError.data.args ?? [];
  return typeof adapter === 'string' ? (adapter as Address) : null;
}
