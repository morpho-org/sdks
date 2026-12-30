import {
  ContractFunctionExecutionError,
  erc20Abi,
  HttpRequestError,
  InternalRpcError,
  RpcRequestError,
  TimeoutError,
  UnknownRpcError,
} from 'viem';
import { describe, expect, test } from 'vitest';

import { isMalformedReply, isProviderFetchFailure } from './malformed-reply.js';

const url = 'https://rpc.example';
const http = (cause?: Error, status?: number) =>
  new HttpRequestError({
    url,
    ...(cause !== undefined && { cause }),
    ...(status !== undefined && { status }),
  });
const rpcError = (code: number, message: string) =>
  new RpcRequestError({ body: {}, url, error: { code, message } });

// The errors each viem version raises, so both are covered whichever one is installed.
const NO_RESULT = 'Invalid JSON-RPC response: expected an object with a result or error.';
const malformed = [
  { name: 'a body that is not JSON', error: http(new SyntaxError('Unexpected token')) },
  { name: 'no result or error (viem 2.58.1 and later)', error: http(new Error(NO_RESULT)) },
  {
    name: 'a JSON null body (viem before 2.58.1)',
    error: new UnknownRpcError(new TypeError('Cannot destructure property')),
  },
  {
    name: 'a batch reply that is not an array',
    error: http(new Error('Expected 2 responses to batch request.')),
  },
  {
    name: 'a batch reply that leaves a request out (viem 2.58)',
    error: new InternalRpcError(rpcError(-32603, 'Missing response for request.')),
  },
];

describe('isMalformedReply', () => {
  test.each(malformed)('default: true for $name', ({ error }) => {
    expect(isMalformedReply(error)).toBe(true);
  });

  test.each(malformed)('behavior: true inside a contract read error for $name', ({ error }) => {
    const wrapped = new ContractFunctionExecutionError(error, {
      abi: erc20Abi,
      functionName: 'decimals',
    });
    expect(isMalformedReply(wrapped)).toBe(true);
  });

  test.each([
    { name: 'fetch rejecting', error: http(new TypeError('fetch failed')) },
    { name: 'a custom fetchFn throwing', error: http(new Error('socket hang up')) },
    { name: 'an HTTP failure without a cause', error: http() },
    { name: 'an HTTP error status', error: http(undefined, 503) },
    { name: 'a non-JSON body with a known status', error: http(new SyntaxError('html'), 502) },
    { name: 'a timeout', error: new TimeoutError({ body: {}, url }) },
    { name: 'a node error', error: new InternalRpcError(rpcError(-32603, 'internal error')) },
    { name: 'a node error that quotes viem', error: rpcError(-32000, NO_RESULT) },
    {
      name: "a provider's HTTP 503 that uses viem's missing-batch-reply error",
      error: new InternalRpcError(
        new RpcRequestError({
          body: {},
          url,
          status: 503,
          error: { code: -32603, message: 'Missing response for request.' },
        }),
      ),
    },
    { name: 'an unknown RPC error', error: new UnknownRpcError(new Error('unknown')) },
    { name: 'an error from outside viem', error: new SyntaxError('Unexpected token') },
  ])('behavior: false for $name', ({ error }) => {
    expect(isMalformedReply(error)).toBe(false);
  });
});

describe('isProviderFetchFailure', () => {
  test.each([
    'fetch failed',
    'Failed to fetch',
    'Load failed',
    'NetworkError when attempting to fetch resource.',
    'Network request failed',
  ])('default: true for %j, also inside a contract read error', (message) => {
    const error = new UnknownRpcError(new TypeError(message));
    expect(isProviderFetchFailure(error)).toBe(true);
    expect(
      isProviderFetchFailure(
        new ContractFunctionExecutionError(error, { abi: erc20Abi, functionName: 'decimals' }),
      ),
    ).toBe(true);
  });

  test.each([
    ...malformed,
    { name: 'an unknown TypeError', error: new UnknownRpcError(new TypeError('x is null')) },
    {
      name: 'the same words in another error',
      error: new UnknownRpcError(new Error('fetch failed')),
    },
    { name: 'an error from outside viem', error: new TypeError('fetch failed') },
  ])('behavior: false for $name', ({ error }) => {
    expect(isProviderFetchFailure(error)).toBe(false);
  });
});
