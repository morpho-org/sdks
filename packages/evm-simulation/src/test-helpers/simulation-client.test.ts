import { UnknownRpcError } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect, test, vi } from 'vitest';

import { forkSimulationClient } from './simulation-client.js';

describe('forkSimulationClient', () => {
  test('default', async () => {
    const request = vi.fn().mockResolvedValue('0x10');
    const client = forkSimulationClient({ request }, mainnet);

    await expect(client.request({ method: 'eth_blockNumber' })).resolves.toBe('0x10');
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'eth_blockNumber' }),
      undefined,
    );
    expect(client.chain).toBe(mainnet);
  });

  test('behavior: a chain ID gets a chain with that ID', () => {
    const client = forkSimulationClient({ request: vi.fn() }, 14);

    expect(client.chain.id).toBe(14);
  });

  test('error: a failed request is not retried', async () => {
    const request = vi.fn().mockRejectedValue(new Error('fetch failed'));
    const client = forkSimulationClient({ request }, mainnet);

    await expect(client.request({ method: 'eth_blockNumber' })).rejects.toBeInstanceOf(
      UnknownRpcError,
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
});
