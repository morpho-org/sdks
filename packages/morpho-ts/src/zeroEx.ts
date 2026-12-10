import { type ChainAddresses, getChainAddress, shippedAddressesRegistry } from './addresses.js';
import { ChainId } from './chain.js';
import { _try, UnknownAddressError } from './errors.js';
import { isHexEqual, ZERO_ADDRESS } from './utils.js';

/**
 * 0x AllowanceHolder address on chains supporting the Cancun hardfork.
 *
 * ZeroExLeverageBundlesV1 hardcodes this address as `ALLOWANCE_HOLDER`, so the bundle cannot swap on a chain where
 * AllowanceHolder lives elsewhere.
 *
 * @see https://github.com/morpho-org/bundles/blob/9fc07a30ec2b490dcde8e2289e4e11351bba9f82/src/leverage/ZeroExLeverageBundlesV1.sol#L45
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/README.md#L120-L129
 * @example
 * ```ts
 * import { ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from "@morpho-org/morpho-ts";
 *
 * console.log(ZERO_EX_ALLOWANCE_HOLDER_ADDRESS);
 * ```
 */
export const ZERO_EX_ALLOWANCE_HOLDER_ADDRESS = '0x0000000000001fF3684f28c67538d4D072C22734';

/**
 * 0x Settler deployer and registry address, identical on every chain.
 *
 * `ownerOf(feature)` returns the current Settler for a feature and reverts while that feature is paused;
 * `prev(feature)` returns the previous Settler, which 0x API may still target during a rotation's dwell time.
 * Settler addresses rotate and must never be hardcoded.
 *
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/README.md#L6-L13
 * @example
 * ```ts
 * import { ZERO_EX_SETTLER_REGISTRY_ADDRESS } from "@morpho-org/morpho-ts";
 *
 * console.log(ZERO_EX_SETTLER_REGISTRY_ADDRESS);
 * ```
 */
export const ZERO_EX_SETTLER_REGISTRY_ADDRESS = '0x00000000000004533Fe15556B1E086BB1A72cEae';

/**
 * 0x Settler registry feature id of the taker-submitted Settler, the one AllowanceHolder quotes target.
 *
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/README.md#how-do-i-find-the-most-recent-deployment
 * @example
 * ```ts
 * import { ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE } from "@morpho-org/morpho-ts";
 *
 * console.log(ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE); // 2n
 * ```
 */
export const ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE = 2n;

/**
 * Morpho chains on which 0x deploys AllowanceHolder at {@link ZERO_EX_ALLOWANCE_HOLDER_ADDRESS}.
 *
 * Taken from the 0x-settler README and `chain_config.json` at commit `f7340e6`: chains with the Cancun hardfork
 * that run the EVM. Abstract is excluded because it runs EraVM, where the EVM bytecode of ZeroExLeverageBundlesV1
 * cannot be deployed. The fork test `zeroEx.integration.test.ts` in `morpho-sdk` checks, on every chain here at
 * a pinned block, AllowanceHolder's code hash, the registry's code and a live taker Settler.
 *
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/README.md#L126-L129
 * @see https://github.com/0xProject/0x-settler/blob/f7340e6237146b2dfd40a40b3efeea527e4eb689/chain_config.json
 * @example
 * ```ts
 * import { ChainId, ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS } from "@morpho-org/morpho-ts";
 *
 * ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS.has(ChainId.BaseMainnet); // true
 * ```
 */
export const ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS: ReadonlySet<number> = new Set([
  ChainId.EthMainnet,
  ChainId.BaseMainnet,
  ChainId.PolygonMainnet,
  ChainId.ArbitrumMainnet,
  ChainId.OptimismMainnet,
  ChainId.WorldChainMainnet,
  ChainId.InkMainnet,
  ChainId.Unichain,
  ChainId.HyperliquidMainnet,
  ChainId.LineaMainnet,
  ChainId.MonadMainnet,
  ChainId.BscMainnet,
  ChainId.TempoMainnet,
  ChainId.ArcMainnet,
  ChainId.RobinhoodMainnet,
]);

/**
 * Returns whether ZeroExLeverageBundlesV1 actions may be offered on a chain.
 *
 * A chain qualifies only when the address registry, custom registrations included, holds a non-zero
 * `bundles.zeroExLeverageBundlesV1` address and 0x deploys AllowanceHolder at {@link ZERO_EX_ALLOWANCE_HOLDER_ADDRESS}
 * there. This is a registry check only: callers must still confirm AllowanceHolder has code at the block they read.
 *
 * @param chainId - The EIP-155 chain id.
 * @returns `true` when both conditions hold, `false` otherwise, including for unknown chains. A `true` result
 *   still needs that AllowanceHolder code check.
 * @example
 * ```ts
 * import { ChainId, isZeroExLeverageChain } from "@morpho-org/morpho-ts";
 *
 * console.log(isZeroExLeverageChain(ChainId.EthMainnet)); // true
 * // AllowanceHolder is deployed on Ink, but no bundle is registered there.
 * console.log(isZeroExLeverageChain(ChainId.InkMainnet)); // false
 * ```
 */
export const isZeroExLeverageChain = (chainId: number) => {
  if (!ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS.has(chainId)) {
    return false;
  }
  // Resolved like the builders resolve it, so both agree on a malformed custom registration.
  const bundle = _try(
    () => getChainAddress(chainId, 'bundles.zeroExLeverageBundlesV1'),
    UnknownAddressError,
  );
  return bundle != null && !isHexEqual(bundle, ZERO_ADDRESS);
};

/**
 * Returns whether `address` is the ZeroExLeverageBundlesV1 address this package ships for a chain.
 *
 * Only a shipped bundle gets the leverage exceptions: no code check and unlimited approvals. A bundle registered with `registerCustomAddresses` is not shipped, even on a chain that ships none, and
 * falls back to the default rules.
 *
 * @param chainId - The EIP-155 chain id.
 * @param address - Bundle address to check, in any letter case.
 * @returns `true` when the shipped registry holds this address as the chain's `bundles.zeroExLeverageBundlesV1`,
 *   `false` otherwise, including for unknown chains.
 * @example
 * ```ts
 * import { ChainId, isShippedZeroExLeverageBundle } from "@morpho-org/morpho-ts";
 *
 * // A bundle address the integrator holds, for example one it registered with `registerCustomAddresses`.
 * isShippedZeroExLeverageBundle(ChainId.BaseMainnet, "0x000000000000000000000000000000000000bE01"); // false
 * ```
 */
export const isShippedZeroExLeverageBundle = (chainId: number, address: string) => {
  const shipped = (shippedAddressesRegistry as Record<number, ChainAddresses | undefined>)[chainId]
    ?.bundles?.zeroExLeverageBundlesV1;
  return shipped != null && isHexEqual(shipped, address);
};
