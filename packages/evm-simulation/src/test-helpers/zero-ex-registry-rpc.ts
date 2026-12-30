import { zeroExSettlerRegistryAbi } from '@morpho-org/morpho-sdk/abis';
import { type Address, encodeAbiParameters, type Hex, toFunctionSelector } from 'viem';

/**
 * Test adapter: a registry lookup's answer: a Settler, a revert (`revert` with code 3 and data, `revertNoData` as
 * geth's -32000 "execution reverted"), an empty reply, a non-empty reply too short to decode as an address, a JSON-RPC -32603 internal error, a geth -32000 gas-cap
 * rejection, an HTTP 502 reply whose body mentions "execution reverted", an HTTP 500 reply carrying a JSON-RPC
 * "execution reverted" error, an HTTP 200 reply whose body is not JSON, or a transport failure.
 */
export type RegistryAnswer =
  | Address
  | 'revert'
  | 'revertNoData'
  | 'empty'
  | 'short'
  | 'internalError'
  | 'gasCap'
  | 'httpReverted'
  | 'httpJsonReverted'
  | 'notJson'
  | 'fail';

const ERRORS = {
  revert: { code: 3, message: 'execution reverted', data: '0x' },
  revertNoData: { code: -32000, message: 'execution reverted' },
  internalError: { code: -32603, message: 'Internal error' },
  gasCap: { code: -32000, message: 'gas required exceeds allowance (0)' },
} as const;

const SELECTORS = {
  ownerOf: toFunctionSelector(zeroExSettlerRegistryAbi[0]),
  prev: toFunctionSelector(zeroExSettlerRegistryAbi[1]),
} as const;

/**
 * Test adapter: answers a registry `eth_call` JSON-RPC body from `answers`, or returns `undefined` when the
 * body is not a registry lookup.
 */
export const registryRpcResponse = (
  body: { readonly method: string; readonly params?: readonly unknown[] },
  answers: Readonly<Record<'ownerOf' | 'prev', RegistryAnswer>>,
): Response | undefined => {
  const data = ethCallData(body);
  const name = (['ownerOf', 'prev'] as const).find((key) => data?.startsWith(SELECTORS[key]));
  if (name === undefined) {
    return undefined;
  }
  const answer = answers[name];
  return isNamedAnswer(answer)
    ? answerResponse(answer)
    : resultResponse(encodeAbiParameters([{ type: 'address' }], [answer]));
};

/** Test adapter: an oracle `price()` answer, as a price or as one of the registry's failure answers. */
export type OraclePriceAnswer = bigint | Exclude<RegistryAnswer, Address>;

/**
 * Test adapter: answers an oracle `price()` `eth_call` JSON-RPC body from `answers`, keyed by oracle
 * address, or returns `undefined` when the body is not a `price()` call to one of them.
 */
export const oraclePriceRpcResponse = (
  body: { readonly method: string; readonly params?: readonly unknown[] },
  answers: Readonly<Record<string, OraclePriceAnswer>>,
): Response | undefined => {
  const data = ethCallData(body);
  const { to } = (body.params?.[0] ?? {}) as { to?: string };
  const answer = Object.entries(answers).find(
    ([oracle]) => oracle.toLowerCase() === to?.toLowerCase(),
  )?.[1];
  if (!data?.startsWith(PRICE_SELECTOR) || answer === undefined) {
    return undefined;
  }
  return typeof answer === 'bigint'
    ? resultResponse(encodeAbiParameters([{ type: 'uint256' }], [answer]))
    : answerResponse(answer);
};

const PRICE_SELECTOR = toFunctionSelector('function price() view returns (uint256)');

const ethCallData = (body: {
  readonly method: string;
  readonly params?: readonly unknown[];
}): Hex | undefined =>
  body.method === 'eth_call' ? ((body.params?.[0] ?? {}) as { data?: Hex }).data : undefined;

const resultResponse = (result: Hex) => Response.json({ jsonrpc: '2.0', id: 1, result });

const ANSWERS = {
  revert: () => Response.json({ jsonrpc: '2.0', id: 1, error: ERRORS.revert }),
  revertNoData: () => Response.json({ jsonrpc: '2.0', id: 1, error: ERRORS.revertNoData }),
  internalError: () => Response.json({ jsonrpc: '2.0', id: 1, error: ERRORS.internalError }),
  gasCap: () => Response.json({ jsonrpc: '2.0', id: 1, error: ERRORS.gasCap }),
  httpReverted: () => new Response('upstream: execution reverted', { status: 502 }),
  httpJsonReverted: () =>
    Response.json({ jsonrpc: '2.0', id: 1, error: ERRORS.revert }, { status: 500 }),
  notJson: () => new Response('<html>execution reverted</html>'),
  empty: () => resultResponse('0x'),
  short: () => resultResponse('0x01'),
  fail: () => {
    throw new TypeError('fetch failed');
  },
} as const satisfies Record<Exclude<RegistryAnswer, Address>, () => Response>;

const isNamedAnswer = (answer: RegistryAnswer): answer is Exclude<RegistryAnswer, Address> =>
  answer in ANSWERS;

const answerResponse = (answer: keyof typeof ANSWERS): Response => ANSWERS[answer]();
