import type { AnvilTestClient } from '@morpho-org/test';

import { vaultV2Abi } from '@morpho-org/morpho-ts/abis';
import { encodeDeployData, encodeFunctionData, parseAbi } from 'viem';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import {
  etchMidnightAdapterBundle,
  MidnightAdapterBundleDeployError,
  midnightAdapterBundlesV1Bytecode,
  registerMidnightAdapterBundlesV1,
  setMidnightAdapterBundleAllocator,
} from './midnightAdapterBundle.js';

const { getChainAddresses, registerCustomAddresses } = vi.hoisted(() => ({
  getChainAddresses: vi.fn(),
  registerCustomAddresses: vi.fn(),
}));

vi.mock('@morpho-org/morpho-ts', () => ({
  getChainAddresses,
  registerCustomAddresses,
}));

const midnight = '0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A';
const midnightMempool = '0xdD6DCE32e21f7b020898a8258dA37355b4017993';
const bundle = '0x1111111111111111111111111111111111111111';
const vault = '0x2222222222222222222222222222222222222222';
const vaultExitBundlesV1 = '0x3333333333333333333333333333333333333333';

beforeEach(() => {
  getChainAddresses.mockReset();
  registerCustomAddresses.mockReset();
});

describe('etchMidnightAdapterBundle', () => {
  test('default', async () => {
    getChainAddresses.mockReturnValue({ midnight, midnightMempool });
    const call = vi.fn().mockResolvedValue({ data: '0x6080' });
    const setCode = vi.fn();
    const client = {
      chain: { id: 8453 },
      call,
      setCode,
    } as unknown as AnvilTestClient;

    await expect(etchMidnightAdapterBundle(client, bundle)).resolves.toBe(bundle);
    expect(call).toHaveBeenCalledExactlyOnceWith({
      data: encodeDeployData({
        abi: parseAbi(['constructor(address midnight, address log)']),
        bytecode: midnightAdapterBundlesV1Bytecode,
        args: [midnight, midnightMempool],
      }),
    });
    expect(setCode).toHaveBeenCalledExactlyOnceWith({
      address: bundle,
      bytecode: '0x6080',
    });
  });

  test.each([
    ['Midnight', { midnightMempool }],
    ['mempool log contract', { midnight }],
  ])(
    'error: MidnightAdapterBundleDeployError before any RPC call when the registry has no %s',
    async (_name, addresses) => {
      getChainAddresses.mockReturnValue(addresses);
      const call = vi.fn();
      const setCode = vi.fn();
      const client = {
        chain: { id: 8453 },
        call,
        setCode,
      } as unknown as AnvilTestClient;

      await expect(etchMidnightAdapterBundle(client, bundle)).rejects.toThrow(
        MidnightAdapterBundleDeployError,
      );
      expect(call).not.toHaveBeenCalled();
      expect(setCode).not.toHaveBeenCalled();
    },
  );

  test('error: MidnightAdapterBundleDeployError when the constructor returns no code', async () => {
    getChainAddresses.mockReturnValue({ midnight, midnightMempool });
    const setCode = vi.fn();
    const client = {
      chain: { id: 8453 },
      call: vi.fn().mockResolvedValue({ data: '0x' }),
      setCode,
    } as unknown as AnvilTestClient;

    await expect(etchMidnightAdapterBundle(client, bundle)).rejects.toThrow(
      MidnightAdapterBundleDeployError,
    );
    expect(setCode).not.toHaveBeenCalled();
  });
});

describe('registerMidnightAdapterBundlesV1', () => {
  test('default', () => {
    getChainAddresses.mockReturnValue({ bundles: { vaultExitBundlesV1 } });

    registerMidnightAdapterBundlesV1(8453, bundle);

    expect(registerCustomAddresses).toHaveBeenCalledExactlyOnceWith({
      addresses: {
        8453: {
          bundles: { vaultExitBundlesV1, midnightAdapterBundlesV1: bundle },
        },
      },
    });
  });
});

describe('setMidnightAdapterBundleAllocator', () => {
  test('default', async () => {
    const writeContract = vi.fn();
    const sendTransaction = vi.fn().mockResolvedValue('0xhash');
    const waitForTransactionReceipt = vi.fn();
    const client = {
      writeContract,
      sendTransaction,
      waitForTransactionReceipt,
    } as unknown as AnvilTestClient;
    const data = encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'setIsAllocator',
      args: [bundle, true],
    });

    await setMidnightAdapterBundleAllocator({ client, vault, bundle });

    expect(writeContract).toHaveBeenCalledExactlyOnceWith({
      address: vault,
      abi: vaultV2Abi,
      functionName: 'submit',
      args: [data],
    });
    expect(sendTransaction).toHaveBeenCalledExactlyOnceWith({
      to: vault,
      data,
    });
    expect(writeContract).toHaveBeenCalledBefore(sendTransaction);
    expect(waitForTransactionReceipt).toHaveBeenCalledExactlyOnceWith({
      hash: '0xhash',
    });
  });
});
