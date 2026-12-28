import type { Address, Client } from 'viem';

import { UnsupportedVaultV2AdapterError } from '@morpho-org/blue-sdk';
import { readContract } from 'viem/actions';

import type { DeploylessFetchParameters } from '../../types.js';

import { midnightAdapterAbi } from '../../abis.js';

/**
 * Builds the {@link UnsupportedVaultV2AdapterError} a Vault V2 fetcher throws: its message adds how
 * to fix the read, since a MorphoVaultV1 liquidity adapter is read only when the vault's liquidity
 * data is empty, and any other adapter needs a factory this SDK registers for the chain.
 *
 * The advice lives here, not in blue-sdk, because other callers throw the same class for reasons a
 * fetch fix doesn't address, such as morpho-sdk's reallocation data.
 *
 * @internal
 * @param params.address - Adapter address.
 * @param params.factory - The address the adapter's own `factory()` returns, when it could be read.
 * @param params.cause - The rejection this error replaces, kept as `cause` so its stack shows which
 *   read rejected the adapter.
 * @returns The error, with `address`, `factory` and `cause` set.
 */
export function createFetchUnsupportedVaultV2AdapterError({
  address,
  factory,
  cause,
}: {
  readonly address: Address;
  readonly factory?: Address;
  readonly cause?: unknown;
}) {
  const error = new UnsupportedVaultV2AdapterError(address, factory);
  error.cause = cause;
  // blue-sdk before 8.9 ends its message without a period.
  const message = error.message.endsWith('.') ? error.message : `${error.message}.`;
  error.message = `${message} If it is the vault's MorphoVaultV1 liquidity adapter, the SDK reads it only when the vault's liquidity data is empty. Otherwise, upgrade @morpho-org/blue-sdk-viem or @morpho-org/morpho-sdk, or check that the adapter's factory is a Vault V2 adapter factory registered for this chain.`;
  return error;
}

/**
 * Rebuilds an {@link UnsupportedVaultV2AdapterError} that reaches a public Vault V2 fetcher's
 * caller with {@link createFetchUnsupportedVaultV2AdapterError}, naming the adapter's `factory()`
 * when it can be read. Any other error is returned as is.
 *
 * `factory()` is an optional getter: Vault V2's adapter interface doesn't require it, but the
 * adapters Morpho's factories deploy expose it. The Midnight adapter ABI is used only for that
 * getter. The lookup is best-effort: when the read fails for any reason, including a revert,
 * undecodable return data or a transport failure, the error is built without `factory`, so the
 * caller always gets the typed error. Call it only where the error leaves the SDK, never on a path
 * that catches and discards the error.
 *
 * @internal
 * @param client - Viem client used for the `factory()` read.
 * @param params.error - Error thrown by the fetch.
 * @param params.parameters - Parameters of the failed fetch. The factory read reuses its block
 *   selector and is pinned only if those parameters include a concrete block number.
 * @returns The error to throw: for an {@link UnsupportedVaultV2AdapterError}, the fetch error for
 *   its adapter, with `factory` set when it could be read; otherwise `error` unchanged.
 */
export async function withVaultV2AdapterFactory(
  client: Client,
  {
    error,
    parameters: { deployless: _deployless, ...parameters },
  }: { readonly error: unknown; readonly parameters: DeploylessFetchParameters },
): Promise<unknown> {
  if (!(error instanceof UnsupportedVaultV2AdapterError)) {
    return error;
  }

  // The adapter is unrecognized, so its `OffchainLookup` reverts must not reach a URL it picks.
  // `call` is cleared so a public client's bound action cannot bypass `ccipRead: false`.
  const noCcipReadClient = { ...client, ccipRead: false as const, call: undefined };
  let factory: Address | undefined;
  try {
    factory = await readContract(noCcipReadClient, {
      ...parameters,
      address: error.address,
      abi: midnightAdapterAbi,
      functionName: 'factory',
    });
  } catch {
    factory = undefined;
  }

  return createFetchUnsupportedVaultV2AdapterError({
    address: error.address,
    factory,
    cause: error,
  });
}
