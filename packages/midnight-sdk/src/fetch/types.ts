import type { Account, Address, BlockTag, StateOverride } from 'viem';

/**
 * Shared viem call parameters accepted by Midnight fetch helpers.
 *
 * @example
 * ```ts
 * import type { MidnightCallParameters } from "@morpho-org/midnight-sdk";
 *
 * const params: MidnightCallParameters = { blockTag: "latest" };
 * console.log(params.blockTag);
 * ```
 */
export interface MidnightCallParameters {
  /** Account used as the `from` field for the read. */
  readonly account?: Account | Address;
  /** Block number to read at; takes precedence over `blockTag`. */
  readonly blockNumber?: bigint;
  /** Block tag to read at when `blockNumber` is unset; viem defaults to `latest`. */
  readonly blockTag?: BlockTag;
  /** State override set used for the read. */
  readonly stateOverride?: StateOverride;
}

/**
 * Deployless read mode accepted by deployless-capable Midnight fetch helpers.
 *
 * @example
 * ```ts
 * import type { DeploylessFetchParameters } from "@morpho-org/midnight-sdk";
 *
 * const params: DeploylessFetchParameters = { deployless: "force" };
 * console.log(params.deployless);
 * ```
 */
export interface DeploylessFetchParameters extends MidnightCallParameters {
  /**
   * If `true`, deployless-capable fetchers use deployless reads and fall back to direct reads if they fail.
   *
   * If `"force"`, deployless-capable fetchers use deployless reads without fallback.
   *
   * If `false`, deployless-capable fetchers use direct reads.
   *
   * Default is `true` for fetchers that implement deployless reads.
   */
  readonly deployless?: boolean | 'force';
}

/**
 * Shared viem fetch parameters for Midnight helpers.
 *
 * @example
 * ```ts
 * import type { MidnightFetchParams } from "@morpho-org/midnight-sdk";
 *
 * const params: MidnightFetchParams = { blockTag: "latest" };
 * console.log(params.blockTag);
 * ```
 */
export type MidnightFetchParams = DeploylessFetchParameters;
