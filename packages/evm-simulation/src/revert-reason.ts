import { zeroExLeverageBundlesV1Abi, zeroExSettlerErrorsAbi } from '@morpho-org/morpho-sdk/abis';
import { _try } from '@morpho-org/morpho-ts';
import {
  type Abi,
  BaseError,
  decodeErrorResult,
  encodeErrorResult,
  type Hex,
  isHex,
  toFunctionSelector,
} from 'viem';
import { formatAbiItem } from 'viem/utils';

/** Stable classification of a recognized EVM revert. */
export type SimulationRevertReason = 'slippage';

const slippageErrors: Abi = [
  ...zeroExLeverageBundlesV1Abi.filter(
    (item) =>
      item.type === 'error' &&
      (item.name === 'InsufficientOutput' || item.name === 'ExcessiveInput'),
  ),
  ...zeroExSettlerErrorsAbi,
];
const slippageSelectors = new Set<string>(
  slippageErrors.map((item) => toFunctionSelector(formatAbiItem(item))),
);

/**
 * Classify known swap-bound reverts from a simulation or transaction trace.
 * @param data - Original EVM revert bytes.
 * @returns The reason for a recognized payload, or undefined for any other data.
 * @example
 * ```ts
 * import { classifySimulationRevert } from "@morpho-org/evm-simulation";
 *
 * classifySimulationRevert("0xbb2875c3"); // "slippage"
 * classifySimulationRevert("0xdeadbeef"); // undefined
 * ```
 */
export function classifySimulationRevert(data?: Hex): SimulationRevertReason | undefined {
  const normalized = data?.toLowerCase();
  if (!isHex(normalized) || !slippageSelectors.has(normalized.slice(0, 10))) {
    return undefined;
  }
  return _try(() => {
    const { errorName, args } = decodeErrorResult({ abi: slippageErrors, data: normalized });
    return encodeErrorResult({ abi: slippageErrors, errorName, args }).toLowerCase() === normalized
      ? 'slippage'
      : undefined;
  }, BaseError);
}
