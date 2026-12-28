import { UnsupportedVaultV2AdapterError } from '@morpho-org/blue-sdk';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import {
  type Address,
  createClient,
  createPublicClient,
  custom,
  encodeErrorResult,
  HttpRequestError,
  offchainLookupAbiItem,
  RawContractError,
  toFunctionSelector,
} from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect, test, vi } from 'vitest';

import { mockReadFailure } from '../../__test__/viem.js';
import { midnightAdapterAbi } from '../../abis.js';
import {
  createFetchUnsupportedVaultV2AdapterError,
  withVaultV2AdapterFactory,
} from './unsupportedVaultV2Adapter.js';

const ADAPTER: Address = '0x3333333333333333333333333333333333333333';
const FACTORY: Address = '0x4444444444444444444444444444444444444444';
const FACTORY_SELECTOR = toFunctionSelector('factory()');

describe('createFetchUnsupportedVaultV2AdapterError', () => {
  test('default', () => {
    const error = createFetchUnsupportedVaultV2AdapterError({ address: ADAPTER, factory: FACTORY });

    expect(error).toBeInstanceOf(UnsupportedVaultV2AdapterError);
    expect(error).toMatchObject({ address: ADAPTER, factory: FACTORY });
    expect(error.message).not.toBe(new UnsupportedVaultV2AdapterError(ADAPTER, FACTORY).message);
  });
});

describe('withVaultV2AdapterFactory', () => {
  test('default', async () => {
    const handle = createMockClient(mainnet);
    mockRead(handle, {
      address: ADAPTER,
      abi: midnightAdapterAbi,
      functionName: 'factory',
      result: FACTORY,
    });

    const original = new UnsupportedVaultV2AdapterError(ADAPTER);

    const error = await withVaultV2AdapterFactory(handle.client, {
      error: original,
      parameters: { blockNumber: 1n, deployless: true },
    });

    expect(error).toBeInstanceOf(UnsupportedVaultV2AdapterError);
    expect(error).toMatchObject({ address: ADAPTER, factory: FACTORY, cause: original });
    expect(error).toEqual(
      createFetchUnsupportedVaultV2AdapterError({
        address: ADAPTER,
        factory: FACTORY,
        cause: original,
      }),
    );
  });

  test('behavior: returns other errors unchanged', async () => {
    const handle = createMockClient(mainnet);
    const other = new Error('other');

    expect(await withVaultV2AdapterFactory(handle.client, { error: other, parameters: {} })).toBe(
      other,
    );
    expect(handle.request.mock.calls.some(([call]) => call.method === 'eth_call')).toBe(false);
  });

  test('behavior: builds the error without factory when factory() reverts or returns no data', async () => {
    const handle = createMockClient(mainnet);
    mockReadFailure(handle, { address: ADAPTER, abi: midnightAdapterAbi, functionName: 'factory' });
    const original = new UnsupportedVaultV2AdapterError(ADAPTER);

    expect(
      await withVaultV2AdapterFactory(handle.client, { error: original, parameters: {} }),
    ).toMatchObject({ address: ADAPTER, factory: undefined, cause: original });

    expect(
      await withVaultV2AdapterFactory(handle.client, { error: original, parameters: {} }),
    ).toEqual(createFetchUnsupportedVaultV2AdapterError({ address: ADAPTER, cause: original }));
  });

  test('behavior: builds the error without factory when factory() returns undecodable data', async () => {
    const handle = createMockClient(mainnet);
    handle.dispatch.set(`${ADAPTER.toLowerCase()}|${FACTORY_SELECTOR}`, '0xdeadbeef');
    const original = new UnsupportedVaultV2AdapterError(ADAPTER);

    expect(
      await withVaultV2AdapterFactory(handle.client, { error: original, parameters: {} }),
    ).toEqual(createFetchUnsupportedVaultV2AdapterError({ address: ADAPTER, cause: original }));
  });

  test('behavior: builds the error without factory when the factory() read hits a transport failure', async () => {
    const handle = createMockClient(mainnet);
    const client = createClient({
      chain: mainnet,
      transport: custom({ request: handle.request }, { retryCount: 0 }),
    });
    const baseRequest = handle.request.getMockImplementation();
    if (baseRequest == null) throw new Error('missing mock request');
    handle.request.mockImplementation(async (call) => {
      if (call.method === 'eth_call') {
        throw new HttpRequestError({ url: 'http://localhost', status: 503 });
      }
      return baseRequest(call);
    });
    const original = new UnsupportedVaultV2AdapterError(ADAPTER);

    expect(await withVaultV2AdapterFactory(client, { error: original, parameters: {} })).toEqual(
      createFetchUnsupportedVaultV2AdapterError({ address: ADAPTER, cause: original }),
    );
  });

  test('behavior: never follows an OffchainLookup revert from the adapter', async () => {
    const handle = createMockClient(mainnet);
    const ccipRequest = vi.fn(async () => '0x' as const);
    const client = createPublicClient({
      chain: mainnet,
      ccipRead: { request: ccipRequest },
      transport: custom({ request: handle.request }, { retryCount: 0 }),
    });
    handle.request.mockRejectedValueOnce(
      new RawContractError({
        data: encodeErrorResult({
          abi: [offchainLookupAbiItem],
          errorName: 'OffchainLookup',
          args: [ADAPTER, ['https://ccip.test/{data}'], '0x', '0x00000000', '0x'],
        }),
      }),
    );
    const original = new UnsupportedVaultV2AdapterError(ADAPTER);

    expect(await withVaultV2AdapterFactory(client, { error: original, parameters: {} })).toEqual(
      createFetchUnsupportedVaultV2AdapterError({ address: ADAPTER, cause: original }),
    );
    expect(ccipRequest).not.toHaveBeenCalled();
    expect(
      handle.request.mock.calls.filter(([call]) => {
        if (call.method !== 'eth_call') return false;
        const [tx] = call.params as [{ to?: Address; data?: string }];
        return (
          tx.to?.toLowerCase() === ADAPTER.toLowerCase() && tx.data?.startsWith(FACTORY_SELECTOR)
        );
      }),
    ).toHaveLength(1);
  });
});
