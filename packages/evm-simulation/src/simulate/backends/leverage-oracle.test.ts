import { type Address, createClient, type Hex, http } from 'viem';
import { base } from 'viem/chains';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { InvalidSimulationResponseError, RpcTransportError } from '../../errors.js';
import {
  keepErrorStatus,
  type OraclePriceAnswer,
  oraclePriceRpcResponse,
  simulationClientFor,
  TEST_LEVER_ORACLE,
} from '../../test-helpers/index.js';
import { readLeverOraclePrices } from './leverage-oracle.js';

const OTHER: Address = '0x00000000000000000000000000000000000000Bd';
const BLOCK_HASH: Hex = `0x${'ab'.repeat(32)}`;

const fetchMock = vi.fn<typeof fetch>();
const stubOracles = (answers: Readonly<Record<string, OraclePriceAnswer>>) =>
  fetchMock.mockImplementation(async (_input, init) => {
    const response = oraclePriceRpcResponse(JSON.parse(String(init?.body)), answers);
    if (response === undefined) {
      throw new Error(`Unexpected RPC body ${String(init?.body)}`);
    }
    return response;
  });

const read = (
  oracles: readonly Address[],
  { signal, client }: { signal?: AbortSignal; client?: ReturnType<typeof createClient> } = {},
) =>
  readLeverOraclePrices({
    client: client ?? simulationClientFor('https://rpc.example', 8453),
    oracles,
    blockHash: BLOCK_HASH,
    ...(signal !== undefined && { signal }),
  });

const bodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe.sequential('readLeverOraclePrices', () => {
  test('default: reads each distinct oracle once at the simulation block', async () => {
    stubOracles({ [TEST_LEVER_ORACLE]: 7n, [OTHER]: 9n });
    const prices = await read([
      TEST_LEVER_ORACLE,
      OTHER,
      TEST_LEVER_ORACLE.toUpperCase().replace('0X', '0x') as Address,
    ]);
    expect([...prices]).toEqual([
      [TEST_LEVER_ORACLE.toLowerCase(), 7n],
      [OTHER.toLowerCase(), 9n],
    ]);
    expect(bodies()).toHaveLength(2);
    for (const body of bodies()) {
      expect(body.method).toBe('eth_call');
      expect(body.params[1]).toEqual({
        blockHash: BLOCK_HASH,
        requireCanonical: true,
      });
    }
  });

  test('behavior: reads directly when the caller batches through multicall', async () => {
    stubOracles({ [TEST_LEVER_ORACLE]: 7n });
    const batching = createClient({
      batch: { multicall: true },
      chain: base,
      transport: http('https://rpc.example', { retryCount: 0 }),
    });
    await read([TEST_LEVER_ORACLE], { client: batching });
    expect(bodies()[0].params[0].to).toBe(TEST_LEVER_ORACLE.toLowerCase());
  });

  test.each(['revert', 'revertNoData', 'httpJsonReverted', 'empty', 'short'] as const)(
    'behavior: an oracle answering %s gives no price',
    async (answer) => {
      stubOracles({ [TEST_LEVER_ORACLE]: answer });
      await expect(read([TEST_LEVER_ORACLE])).resolves.toEqual(
        new Map([[TEST_LEVER_ORACLE.toLowerCase(), null]]),
      );
    },
  );

  test.each(['fail', 'internalError', 'gasCap', 'httpReverted'] as const)(
    'error: RpcTransportError when the read fails (%s)',
    async (answer) => {
      stubOracles({ [TEST_LEVER_ORACLE]: answer });
      await expect(read([TEST_LEVER_ORACLE])).rejects.toBeInstanceOf(RpcTransportError);
    },
  );

  test('error: InvalidSimulationResponseError when the reply is not JSON', async () => {
    stubOracles({ [TEST_LEVER_ORACLE]: 'notJson' });
    await expect(read([TEST_LEVER_ORACLE])).rejects.toBeInstanceOf(InvalidSimulationResponseError);
  });

  test.each([
    {
      name: 'viem drops the status',
      fetchFn: undefined,
      ErrorClass: InvalidSimulationResponseError,
    },
    { name: 'fetchFn keeps the status', fetchFn: keepErrorStatus, ErrorClass: RpcTransportError },
  ])(
    'error: $ErrorClass.name for an HTML 503 page labelled JSON when $name',
    async ({ fetchFn, ErrorClass }) => {
      fetchMock.mockImplementation(
        async () =>
          new Response('<html>down</html>', {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }),
      );
      const client = simulationClientFor('https://rpc.example', 8453, undefined, fetchFn);
      await expect(read([TEST_LEVER_ORACLE], { client })).rejects.toBeInstanceOf(ErrorClass);
    },
  );

  test('error: RpcTransportError without a read once the deadline has passed', async () => {
    stubOracles({ [TEST_LEVER_ORACLE]: 7n });
    await expect(read([TEST_LEVER_ORACLE], { signal: AbortSignal.abort() })).rejects.toBeInstanceOf(
      RpcTransportError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
