import type { AnvilTestClient } from '@morpho-org/test';

import { getChainAddresses } from '@morpho-org/blue-sdk';
import { registerCustomAddresses } from '@morpho-org/morpho-ts';
import { type Address, encodeDeployData, parseAbi } from 'viem';

import { zeroExLeverageBundlesV1Bytecode } from './zeroExLeverageBundlesV1Bytecode.js';

export {
  ZERO_EX_LEVERAGE_BUNDLES_V1_COMMIT,
  zeroExLeverageBundlesV1Bytecode,
} from './zeroExLeverageBundlesV1Bytecode.js';

/**
 * Thrown when ZeroExLeverageBundlesV1 cannot be deployed on the fork: the chain's registry has no Vault V2 public
 * allocator (`@morpho-org/morpho-ts` before 2.10), or the constructor returns no runtime code.
 */
export class ZeroExLeverageBundleDeployError extends Error {
  /**
   * @param chainId - Chain of the fork the constructor ran on.
   */
  public constructor(chainId: number) {
    super(
      `ZeroExLeverageBundlesV1 cannot be deployed on chain "${chainId}". Check the fork has Blue and the Vault V2 public allocator registered.`,
    );
    this.name = 'ZeroExLeverageBundleDeployError';
  }
}

/**
 * Runs the ZeroExLeverageBundlesV1 constructor of {@link zeroExLeverageBundlesV1Bytecode} in an `eth_call` on the fork,
 * with the chain's registered Blue and Vault V2 public allocator, and etches the runtime code it returns at `at`.
 * No block is mined, so a recorded quote's fills keep their timing. The bundle keeps no state outside its immutables,
 * so the etched code behaves as a deployment at `at`.
 *
 * @param client - Anvil fork client.
 * @param at - Address to etch the bundle at, such as the taker a 0x quote was fetched for.
 * @returns `at`, once its code is set.
 * @throws {ZeroExLeverageBundleDeployError} when the chain has no registered Vault V2 public allocator, before any RPC
 *   call, or when the constructor returns no code.
 * @example
 * ```ts
 * import { etchZeroExLeverageBundle } from "@morpho-org/morpho-test/leverage";
 * import type { AnvilTestClient } from "@morpho-org/test";
 *
 * declare const client: AnvilTestClient; // Fork of a chain with a Vault V2 public allocator.
 * const bundle = await etchZeroExLeverageBundle(client, "0x1111111111111111111111111111111111111111");
 * ```
 */
export const etchZeroExLeverageBundle = async (client: AnvilTestClient, at: Address) => {
  const { blue, vaultV2BluePublicAllocator } = getChainAddresses(client.chain.id);
  if (vaultV2BluePublicAllocator == null) {
    throw new ZeroExLeverageBundleDeployError(client.chain.id);
  }
  const { data } = await client.call({
    data: encodeDeployData({
      abi: parseAbi(['constructor(address blue, address publicAllocator)']),
      bytecode: zeroExLeverageBundlesV1Bytecode,
      args: [blue, vaultV2BluePublicAllocator],
    }),
  });
  if (data == null || data === '0x') {
    throw new ZeroExLeverageBundleDeployError(client.chain.id);
  }
  await client.setCode({ address: at, bytecode: data });
  return at;
};

/**
 * Registers `bundle` as the chain's `bundles.zeroExLeverageBundlesV1` with `registerCustomAddresses`, so the SDK
 * builds leverage transactions to it. A custom registration is not a shipped bundle: tests of the shipped path also
 * mock `isShippedZeroExLeverageBundle`.
 *
 * The registration adds to the process-wide registry and cannot override it: registering a different bundle
 * address on the same chain throws `RegistryValueAlreadyRegisteredError`. Fixtures that need different bundle
 * addresses on one chain run in separate processes or share one address.
 *
 * @param chainId - Chain to register the bundle on.
 * @param bundle - Bundle address, such as one {@link etchZeroExLeverageBundle} etched.
 * @example
 * ```ts
 * import { registerZeroExLeverageBundle } from "@morpho-org/morpho-test/leverage";
 *
 * registerZeroExLeverageBundle(8453, "0x1111111111111111111111111111111111111111");
 * ```
 */
export const registerZeroExLeverageBundle = (chainId: number, bundle: Address) => {
  const { bundles } = getChainAddresses(chainId);
  registerCustomAddresses({
    addresses: {
      [chainId]: { bundles: { ...bundles, zeroExLeverageBundlesV1: bundle } },
    },
  });
};
