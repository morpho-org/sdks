import { ZERO_EX_SETTLER_REGISTRY_ADDRESS } from '@morpho-org/blue-sdk';
import { type Address, type Client, createClient, type Hex, http } from 'viem';
import { base } from 'viem/chains';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { InvalidSimulationResponseError, RpcTransportError } from '../../errors.js';
import {
  type RegistryAnswer,
  registryRpcResponse,
  simulationClientFor,
} from '../../test-helpers/index.js';
import { readZeroExSettlerRegistry } from './zero-ex-settler-registry.js';

const CURRENT: Address = '0x5555555555555555555555555555555555555555';
const PREVIOUS: Address = '0x6666666666666666666666666666666666666666';
const BLOCK_HASH: Hex = `0x${'ab'.repeat(32)}`;

const fetchMock = vi.fn<typeof fetch>();
const stubRegistry = (answers: Readonly<Record<'ownerOf' | 'prev', RegistryAnswer>>) =>
  fetchMock.mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    const response = registryRpcResponse(body, answers);
    if (response === undefined) {
      throw new Error(`Unexpected RPC body ${String(init?.body)}`);
    }
    return response;
  });

const read = (signal?: AbortSignal, client?: Client) =>
  readZeroExSettlerRegistry({
    client: client ?? simulationClientFor('https://rpc.example', 8453),
    blockHash: BLOCK_HASH,
    ...(signal !== undefined && { signal }),
  });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe.sequential('readZeroExSettlerRegistry', () => {
  test('default: reads the current and previous Settler at the simulation block', async () => {
    stubRegistry({ ownerOf: CURRENT, prev: PREVIOUS });
    await expect(read()).resolves.toEqual({
      status: 'active',
      current: CURRENT,
      previous: PREVIOUS,
    });
    const calls = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.params[0].to.toLowerCase()).toBe(ZERO_EX_SETTLER_REGISTRY_ADDRESS.toLowerCase());
      expect(call.params[1]).toEqual({
        blockHash: BLOCK_HASH,
        requireCanonical: true,
      });
    }
  });

  test.each(['revert', 'revertNoData', 'httpJsonReverted'] as const)(
    'behavior: a reverting prev(2) means no previous Settler (%s)',
    async (prev) => {
      stubRegistry({ ownerOf: CURRENT, prev });
      await expect(read()).resolves.toEqual({
        status: 'active',
        current: CURRENT,
        previous: null,
      });
    },
  );

  test('behavior: reads the registry directly when the caller batches through multicall', async () => {
    stubRegistry({ ownerOf: 'revert', prev: PREVIOUS });
    const batching = createClient({
      batch: { multicall: true },
      chain: base,
      transport: http('https://rpc.example', { retryCount: 0 }),
    });
    await expect(read(undefined, batching)).resolves.toMatchObject({
      status: 'paused',
    });
    const targets = fetchMock.mock.calls.map(([, init]) =>
      JSON.parse(String(init?.body)).params[0].to.toLowerCase(),
    );
    expect(targets).toEqual([
      ZERO_EX_SETTLER_REGISTRY_ADDRESS.toLowerCase(),
      ZERO_EX_SETTLER_REGISTRY_ADDRESS.toLowerCase(),
    ]);
  });

  test.each([PREVIOUS, 'empty', 'short'] as const)(
    'behavior: a reverting ownerOf(2) means paused (prev %s)',
    async (prev) => {
      stubRegistry({ ownerOf: 'revert', prev });
      await expect(read()).resolves.toEqual({ status: 'paused' });
    },
  );

  test.each([
    { ownerOf: 'empty', prev: PREVIOUS, resolved: [PREVIOUS] },
    { ownerOf: CURRENT, prev: 'empty', resolved: [CURRENT] },
    { ownerOf: 'empty', prev: 'empty', resolved: [] },
    { ownerOf: 'short', prev: PREVIOUS, resolved: [PREVIOUS] },
    { ownerOf: CURRENT, prev: 'short', resolved: [CURRENT] },
    { ownerOf: 'empty', prev: 'revert', resolved: [] },
  ] as const)(
    'behavior: empty or undecodable return data (ownerOf $ownerOf, prev $prev) leaves the registry unreadable, keeping the Settler the other lookup resolved',
    async ({ resolved, ...answers }) => {
      stubRegistry(answers);
      await expect(read()).resolves.toEqual({ status: 'unreadable', resolved });
    },
  );

  test.each([
    ['a transport failure', { ownerOf: CURRENT, prev: 'fail' }],
    ['an internal error from ownerOf(2)', { ownerOf: 'internalError', prev: PREVIOUS }],
    ['an internal error from prev(2)', { ownerOf: CURRENT, prev: 'internalError' }],
    ['a gas-cap rejection from ownerOf(2)', { ownerOf: 'gasCap', prev: PREVIOUS }],
    ['a gas-cap rejection from prev(2)', { ownerOf: CURRENT, prev: 'gasCap' }],
    ['an HTTP error reply from ownerOf(2)', { ownerOf: 'httpReverted', prev: PREVIOUS }],
    ['an HTTP error reply from prev(2)', { ownerOf: CURRENT, prev: 'httpReverted' }],
  ] as const)('error: RpcTransportError on %s', async (_, answers) => {
    stubRegistry(answers);
    const error = await read().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RpcTransportError);
    expect((error as RpcTransportError).cause).toBeDefined();
  });

  test.each([
    { ownerOf: 'notJson', prev: PREVIOUS },
    { ownerOf: CURRENT, prev: 'notJson' },
  ] as const)(
    'error: InvalidSimulationResponseError when a reply is not JSON (ownerOf $ownerOf, prev $prev)',
    async (answers) => {
      stubRegistry(answers);
      await expect(read()).rejects.toBeInstanceOf(InvalidSimulationResponseError);
    },
  );

  test('error: RpcTransportError when the deadline expired before the read', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(read(controller.signal)).rejects.toBeInstanceOf(RpcTransportError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
