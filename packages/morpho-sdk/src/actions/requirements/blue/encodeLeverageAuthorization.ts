import { getChainAddresses } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { deepFreeze } from '@morpho-org/morpho-ts';
import { type Address, encodeFunctionData } from 'viem';

import type { BlueAuthorizationAction, Transaction } from '../../../types/index.js';

import { getRegisteredZeroExLeverageBundle } from '../../../helpers/getZeroExLeverageBundle.js';
import { getZeroExLeverageBundle } from '../../../helpers/zeroExQuote.js';

/**
 * Encodes Morpho Blue `setAuthorization(zeroExLeverageBundlesV1, isAuthorized)` for the chain's
 * registered ZeroExLeverageBundlesV1.
 *
 * Lever with a borrow, Delever and Close act on the sender's Blue position through the bundle, so
 * Blue requires this authorization. It is global over every Blue position of the user and persists
 * after the action; pass `isAuthorized: false` to revoke it. A revoke can name the `operator` to clear,
 * such as a bundle the registry no longer lists or now lists at another address; a grant always names
 * the registered bundle.
 *
 * @param params.chainId - The chain the transaction targets.
 * @param params.isAuthorized - `true` to grant, `false` to revoke.
 * @param params.operator - Revoke only: the address to deauthorize. Defaults to the registered bundle.
 * @returns A deep-frozen `Transaction<BlueAuthorizationAction>` sent to Morpho Blue.
 * @throws {UnsupportedChainIdError} when `chainId` is absent from the address registry.
 * @throws {LeverageUnsupportedChainError} when the chain registers no leverage bundle and a revoke names
 *   no `operator`, or, for a grant only, when the bundle cannot run on the chain.
 * @throws {viem.InvalidAddressError} when a revoke's `operator` is not an address.
 * @example
 * ```ts
 * import { encodeLeverageAuthorization } from "@morpho-org/morpho-sdk";
 * import type { Address } from "viem";
 *
 * declare const oldBundle: Address; // A previously authorized leverage bundle.
 * // Base ships a zeroExLeverageBundlesV1. On a chain that ships none, register a verified one with
 * // `registerCustomAddresses` first, otherwise it throws `LeverageUnsupportedChainError` with `reason: "noBundle"`.
 * const grant = encodeLeverageAuthorization({ chainId: 8453, isAuthorized: true });
 * // grant.action.args satisfies { authorized: zeroExLeverageBundlesV1, isAuthorized: true }
 * const revokeOld = encodeLeverageAuthorization({ chainId: 8453, isAuthorized: false, operator: oldBundle });
 * ```
 */
export const encodeLeverageAuthorization = (
  params:
    | { readonly chainId: number; readonly isAuthorized: true }
    | {
        readonly chainId: number;
        readonly isAuthorized: false;
        readonly operator?: Address;
      },
): Readonly<Transaction<BlueAuthorizationAction>> => {
  const { chainId, isAuthorized } = params;
  // Only a grant needs the bundle to be usable; a revoke must still clear a delisted or replaced bundle.
  const authorized = params.isAuthorized
    ? getZeroExLeverageBundle(chainId)
    : (params.operator ?? getRegisteredZeroExLeverageBundle(chainId));

  return deepFreeze({
    to: getChainAddresses(chainId).blue,
    data: encodeFunctionData({
      abi: blueAbi,
      functionName: 'setAuthorization',
      args: [authorized, isAuthorized],
    }),
    value: 0n,
    action: {
      type: 'blueAuthorization' as const,
      args: { authorized, isAuthorized },
    },
  });
};
