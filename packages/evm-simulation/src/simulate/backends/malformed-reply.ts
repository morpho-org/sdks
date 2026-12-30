import {
  BaseError,
  type Client,
  type EIP1193RequestFn,
  HttpRequestError,
  InternalRpcError,
  RpcRequestError,
  UnknownRpcError,
} from 'viem';

import { InvalidSimulationResponseError } from '../../errors.js';

/**
 * What viem's HTTP transport says when a body is JSON but not a usable
 * JSON-RPC reply: a single reply with neither `result` nor `error` (since viem
 * 2.58.1), or a batch reply that is not an array of enough replies. viem gives
 * both a plain `Error` cause, like any error a custom `fetchFn` throws, so only
 * the wording tells them from a network failure. Check it again on every viem
 * upgrade with tests that send replies through viem's HTTP transport: tests that
 * build the error objects themselves don't catch every rewording. A wording
 * this doesn't know stays an `RpcTransportError`, which still fails the simulation.
 */
const VIEM_MALFORMED_REPLY =
  /^(?:Invalid JSON-RPC response: expected an object|Expected \d+ responses to batch request)/;

/**
 * The JSON-RPC error viem 2.58 makes up for a request its batch reply leaves
 * out. It carries no HTTP status; a provider's own error with the same code and
 * wording is only told apart when it comes with one.
 */
const VIEM_MISSING_BATCH_REPLY = 'Missing response for request.';

const isMalformedReplyCause = (error: unknown): boolean => {
  if (error instanceof HttpRequestError) {
    return (
      error.status === undefined &&
      (error.cause instanceof SyntaxError ||
        (error.cause instanceof Error && VIEM_MALFORMED_REPLY.test(error.cause.message)))
    );
  }
  if (error instanceof RpcRequestError) {
    return (
      error.status === undefined &&
      error.code === InternalRpcError.code &&
      error.details === VIEM_MISSING_BATCH_REPLY
    );
  }
  // Before 2.58.1, viem fails to destructure a JSON `null` reply.
  return error instanceof UnknownRpcError && error.cause instanceof TypeError;
};

/**
 * Whether an RPC failure, at any depth of viem's error chain, is viem rejecting
 * a reply whose envelope is not JSON-RPC: a body that is not JSON or is `null`,
 * an unbatched body with neither `result` nor `error` (viem 2.58.1 and later),
 * or an HTTP batch reply that doesn't answer every request. viem drops the HTTP
 * status of an error reply labelled JSON whose body is not JSON, so that reply
 * matches too (see README).
 *
 * It does not see what viem lets through or reports otherwise: one item without
 * a `result` in an HTTP batch, any reply without one before 2.58.1, and a malformed
 * value inside a `result`.
 *
 * @internal
 * @param error - The rejection of a viem request or contract read.
 * @returns `true` for one of the replies above; `false` for a network failure, a timeout, a known HTTP error status or
 *   a JSON-RPC error the node sent. A `custom()` provider's connection error also gives `true` when it is a `TypeError`.
 */
export const isMalformedReply = (error: unknown): boolean =>
  error instanceof BaseError && error.walk(isMalformedReplyCause) !== null;

/** How each JavaScript engine's `fetch` words the `TypeError` it rejects with when no reply arrives. */
const FETCH_FAILURE =
  /^(?:fetch failed|Failed to fetch|Load failed|NetworkError when attempting|Network request failed)/;

/**
 * Whether the `fetch` inside a `custom()` provider rejected. viem wraps that
 * `TypeError` like the one a JSON `null` reply causes before 2.58.1, so
 * {@link isMalformedReply} matches it too. A wording this doesn't know keeps
 * counting as a malformed reply, the stricter answer.
 *
 * @internal
 * @param error - The rejection of a viem request or contract read.
 * @returns `true` only for a known `fetch` failure message.
 */
export const isProviderFetchFailure = (error: unknown): boolean =>
  error instanceof BaseError &&
  error.walk(
    (cause) =>
      cause instanceof UnknownRpcError &&
      cause.cause instanceof TypeError &&
      FETCH_FAILURE.test(cause.cause.message),
  ) !== null;

/**
 * A copy of `client` that refuses a reply without a `result`, which viem before
 * 2.58.1 returns as `undefined` instead of rejecting. Without it, a block reads
 * as missing and a contract as having no code.
 *
 * @internal
 * @param client - The caller's viem client, left unchanged.
 * @param method - The JSON-RPC method the copy is used for, named in the error.
 * @returns The client to send the request with.
 */
export const rejectMissingResult = (
  client: Client,
  method: 'eth_getBlock' | 'eth_getCode',
): Client => {
  const request = async (...args: Parameters<EIP1193RequestFn>) => {
    const result: unknown = await (client.request as EIP1193RequestFn)(...args);
    if (result === undefined) {
      throw new InvalidSimulationResponseError(
        `${method} returned a reply without a result. Check that the RPC URL points at a JSON-RPC endpoint.`,
      );
    }
    return result;
  };
  return { ...client, request } as Client;
};
