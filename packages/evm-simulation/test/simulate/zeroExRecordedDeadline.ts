import { zeroExAllowanceHolderAbi, zeroExSettlerAbi } from '@morpho-org/morpho-sdk/abis';
import { decodeFunctionData, type Hex, numberToHex, sliceHex } from 'viem';

/** Replaces a recorded 0x quote's Settler permit and router deadlines. */
export function setZeroExQuoteDeadline(data: Hex, deadline: bigint): Hex {
  const [, , , , settlerData] = decodeFunctionData({ abi: zeroExAllowanceHolderAbi, data }).args;
  const [, [permitAction]] = decodeFunctionData({ abi: zeroExSettlerAbi, data: settlerData }).args;
  if (permitAction === undefined) {
    throw new Error('Recorded quote has no permit action');
  }
  const recorded = sliceHex(permitAction, 4 + 4 * 32, 4 + 5 * 32).slice(2);
  const replacement = numberToHex(deadline, { size: 32 }).slice(2);
  return `0x${data.slice(2).replaceAll(recorded, replacement)}`;
}
