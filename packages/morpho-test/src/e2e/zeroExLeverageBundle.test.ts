import type { AnvilTestClient } from '@morpho-org/test';

import { keccak256 } from 'viem';
import { describe, expect, test, vi } from 'vitest';

import {
  etchZeroExLeverageBundle,
  ZeroExLeverageBundleDeployError,
} from './zeroExLeverageBundle.js';
import { zeroExLeverageBundlesV1Bytecode } from './zeroExLeverageBundlesV1Bytecode.js';

vi.mock('@morpho-org/blue-sdk', () => ({
  getChainAddresses: () => ({
    blue: '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb',
  }),
}));

test('behavior: leverage fixture creation bytecode matches the deployments#350 init code hash', () => {
  expect(keccak256(zeroExLeverageBundlesV1Bytecode)).toBe(
    '0x80374d3db0a38cd51ffb04bf76ba7de5ecc8b1835969f7f982e865577735db71',
  );
});

describe('etchZeroExLeverageBundle', () => {
  test('error: ZeroExLeverageBundleDeployError before any RPC call when the registry has no Vault V2 public allocator', async () => {
    const call = vi.fn();
    const setCode = vi.fn();
    const client = {
      chain: { id: 8453 },
      call,
      setCode,
    } as unknown as AnvilTestClient;

    await expect(
      etchZeroExLeverageBundle(client, '0x1111111111111111111111111111111111111111'),
    ).rejects.toThrow(ZeroExLeverageBundleDeployError);
    expect(call).not.toHaveBeenCalled();
    expect(setCode).not.toHaveBeenCalled();
  });
});
