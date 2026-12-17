import {
  type Address,
  decodeFunctionResult,
  encodeFunctionData,
  type Hex,
  isAddress,
  isHex,
  multicall3Abi,
} from 'viem';

import type { Assertion } from '../types.js';
import type { TransactionPlanReadCall, TransactionPlanReadResult } from './types.js';

import { InvalidSimulationResponseError, SimulationValidationError } from '../errors.js';
import { MULTICALL3_ADDRESS } from '../simulate/assertions.js';

/** Most calls each of `reads` and `readsBefore` may hold. */
const MAX_PLAN_READS = 64;

const READ_KEYS = new Set(['to', 'data']);

/**
 * Checks a caller's read list: an array of at most {@link MAX_PLAN_READS} `{ to, data }` calls, with
 * no other key (no `value`, no `from`), a 20-byte `to` of any casing and even-length hex `data`.
 * Every slot of a sparse array is checked, and `to` is returned lowercased.
 * @throws {SimulationValidationError} For any other shape.
 * @internal
 */
export function parseCallerReads(
  field: 'reads' | 'readsBefore',
  value: unknown,
): readonly TransactionPlanReadCall[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.length > MAX_PLAN_READS) {
    throw new SimulationValidationError(
      `${field}: expected an array of at most ${MAX_PLAN_READS} { to, data } calls. Pass fewer reads.`,
    );
  }
  return Array.from(value as unknown[], (read, index) => {
    if (
      typeof read !== 'object' ||
      read === null ||
      Object.keys(read).some((key) => !READ_KEYS.has(key)) ||
      !('to' in read) ||
      !('data' in read) ||
      typeof read.to !== 'string' ||
      !isAddress(read.to, { strict: false }) ||
      typeof read.data !== 'string' ||
      !isHex(read.data, { strict: true }) ||
      read.data.length % 2 !== 0
    ) {
      throw new SimulationValidationError(
        `${field}[${index}]: expected { to, data } with a 20-byte address and hex calldata, and no other field. Reads run from Multicall3 with no value.`,
      );
    }
    return { to: read.to.toLowerCase() as Address, data: read.data as Hex };
  });
}

/**
 * One view-call assertion that runs every read through Multicall3 `aggregate3` with
 * `allowFailure`, so a reverting read is recorded as unsuccessful instead of failing the run.
 * @internal
 */
export function callerReadAssertion(
  reads: readonly TransactionPlanReadCall[],
  record: (returnData: Hex) => void,
): Assertion {
  return {
    to: MULTICALL3_ADDRESS,
    data: encodeFunctionData({
      abi: multicall3Abi,
      functionName: 'aggregate3',
      args: [reads.map(({ to, data }) => ({ target: to, allowFailure: true, callData: data }))],
    }),
    check: (returnData) => {
      record(returnData);
      return undefined;
    },
  };
}

/**
 * Decodes the `aggregate3` answer of {@link callerReadAssertion} into one result per read, in input
 * order.
 * @throws {InvalidSimulationResponseError} When the answer does not decode or has the wrong length.
 * @internal
 */
export function decodeCallerReads(
  returnData: Hex,
  count: number,
): readonly TransactionPlanReadResult[] {
  let results: readonly { readonly success: boolean; readonly returnData: Hex }[];
  try {
    results = decodeFunctionResult({
      abi: multicall3Abi,
      functionName: 'aggregate3',
      data: returnData,
    });
  } catch (cause) {
    throw new InvalidSimulationResponseError(
      'Cannot decode the Multicall3 answer of the caller reads. Check the RPC response.',
      { cause },
    );
  }
  if (results.length !== count) {
    throw new InvalidSimulationResponseError(
      `The Multicall3 answer of the caller reads has ${results.length} results for ${count} reads. Check the RPC response.`,
    );
  }
  return Object.freeze(
    results.map(({ success, returnData: data }) => Object.freeze({ success, returnData: data })),
  );
}
