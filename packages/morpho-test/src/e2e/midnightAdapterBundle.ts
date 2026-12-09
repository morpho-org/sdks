import type { AnvilTestClient } from '@morpho-org/test';

import { getChainAddresses, registerCustomAddresses } from '@morpho-org/morpho-ts';
import { vaultV2Abi } from '@morpho-org/morpho-ts/abis';
import { type Address, encodeDeployData, encodeFunctionData, parseAbi } from 'viem';

import { midnightAdapterBundlesV1Bytecode } from './midnightAdapterBundlesV1Bytecode.js';

export {
  MIDNIGHT_ADAPTER_BUNDLES_V1_COMMIT,
  midnightAdapterBundlesV1Bytecode,
} from './midnightAdapterBundlesV1Bytecode.js';

/**
 * Thrown when MidnightAdapterBundlesV1 cannot be deployed on the fork: the chain's registry has no Midnight, or the
 * constructor returns no runtime code. Unaudited: the MidnightAdapterBundlesV1 contract has not been audited.
 */
export class MidnightAdapterBundleDeployError extends Error {
  /**
   * @param chainId - Chain of the fork the constructor ran on.
   */
  public constructor(chainId: number) {
    super(
      `MidnightAdapterBundlesV1 cannot be deployed on chain "${chainId}". Check the fork has Midnight registered.`,
    );
    this.name = 'MidnightAdapterBundleDeployError';
  }
}

/**
 * Runs the MidnightAdapterBundlesV1 constructor of {@link midnightAdapterBundlesV1Bytecode} in an `eth_call` on the
 * fork, with the chain's registered Midnight, and etches the runtime code it returns at `at`. No block is mined. The
 * bundle keeps no state outside its immutables, so the etched code behaves as a deployment at `at`. Unaudited: the MidnightAdapterBundlesV1 contract has not been audited.
 *
 * @param client - Anvil fork client.
 * @param at - Address to etch the bundle at.
 * @returns `at`, once its code is set.
 * @throws {MidnightAdapterBundleDeployError} when the chain has no registered Midnight, before any RPC call, or when
 *   the constructor returns no code.
 * @example
 * ```ts
 * import { etchMidnightAdapterBundle } from "@morpho-org/morpho-test/midnightAdapterBundle";
 * import type { AnvilTestClient } from "@morpho-org/test";
 *
 * declare const client: AnvilTestClient; // Fork of a chain with a registered Midnight.
 * const bundle = await etchMidnightAdapterBundle(client, "0x1111111111111111111111111111111111111111");
 * ```
 */
export const etchMidnightAdapterBundle = async (client: AnvilTestClient, at: Address) => {
  const { midnight } = getChainAddresses(client.chain.id);
  if (midnight == null) {
    throw new MidnightAdapterBundleDeployError(client.chain.id);
  }
  const { data } = await client.call({
    data: encodeDeployData({
      abi: parseAbi(['constructor(address midnight)']),
      bytecode: midnightAdapterBundlesV1Bytecode,
      args: [midnight],
    }),
  });
  if (data == null || data === '0x') {
    throw new MidnightAdapterBundleDeployError(client.chain.id);
  }
  await client.setCode({ address: at, bytecode: data });
  return at;
};

/**
 * Registers `bundle` as the chain's `bundles.midnightAdapterBundlesV1` with `registerCustomAddresses`, so the SDK
 * builds Midnight adapter market orders to it. Unaudited: the MidnightAdapterBundlesV1 contract has not been audited.
 *
 * The registration adds to the process-wide registry and cannot override it: registering a different bundle
 * address on the same chain throws `RegistryValueAlreadyRegisteredError`. Fixtures that need different bundle
 * addresses on one chain run in separate processes or share one address.
 *
 * @param chainId - Chain to register the bundle on.
 * @param bundle - Bundle address, such as one {@link etchMidnightAdapterBundle} etched.
 * @example
 * ```ts
 * import { registerMidnightAdapterBundlesV1 } from "@morpho-org/morpho-test/midnightAdapterBundle";
 *
 * registerMidnightAdapterBundlesV1(8453, "0x1111111111111111111111111111111111111111");
 * ```
 */
export const registerMidnightAdapterBundlesV1 = (chainId: number, bundle: Address) => {
  const { bundles } = getChainAddresses(chainId);
  registerCustomAddresses({
    addresses: {
      [chainId]: { bundles: { ...bundles, midnightAdapterBundlesV1: bundle } },
    },
  });
};

/**
 * Makes `bundle` an allocator of the Vault V2 `vault`: submits `setIsAllocator(bundle, true)` and executes it from
 * the client's account. That account must be the vault's curator and the `setIsAllocator` timelock must be zero, as
 * in a vault from `createVaultV2MidnightAdapterFixture`. The bundle needs no other authorization: MidnightAdapter
 * `take` and Vault V2 `deallocate` only check that the caller is a vault allocator. Unaudited: the
 * MidnightAdapterBundlesV1 contract has not been audited.
 *
 * @param params.client - Anvil fork client whose account is the vault's curator.
 * @param params.vault - Vault V2 to add the allocator to.
 * @param params.bundle - Bundle address, such as one {@link etchMidnightAdapterBundle} etched.
 * @returns Resolves once the bundle is an allocator.
 * @example
 * ```ts
 * import { setMidnightAdapterBundleAllocator } from "@morpho-org/morpho-test/midnightAdapterBundle";
 * import type { AnvilTestClient } from "@morpho-org/test";
 * import type { Address } from "viem";
 *
 * declare const client: AnvilTestClient; // The vault curator's fork client.
 * declare const vault: Address;
 * declare const bundle: Address; // From `etchMidnightAdapterBundle`.
 * await setMidnightAdapterBundleAllocator({ client, vault, bundle });
 * ```
 */
export const setMidnightAdapterBundleAllocator = async (params: {
  readonly client: AnvilTestClient;
  readonly vault: Address;
  readonly bundle: Address;
}): Promise<void> => {
  const { client, vault, bundle } = params;
  const data = encodeFunctionData({
    abi: vaultV2Abi,
    functionName: 'setIsAllocator',
    args: [bundle, true],
  });
  await client.writeContract({
    address: vault,
    abi: vaultV2Abi,
    functionName: 'submit',
    args: [data],
  });
  const hash = await client.sendTransaction({ to: vault, data });
  await client.waitForTransactionReceipt({ hash });
};
