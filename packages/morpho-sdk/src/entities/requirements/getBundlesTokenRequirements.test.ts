import { addressesRegistry, UnknownTokenError } from '@morpho-org/blue-sdk';
import { erc2612Abi, erc5267Abi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress, Time } from '@morpho-org/morpho-ts';
import { expectFailClosed } from '@morpho-org/test/chaos';
import { createMockClient, expectReadCall, mockRead } from '@morpho-org/test/mock';
import {
  type Address,
  ContractFunctionRevertedError,
  ExecutionRevertedError,
  erc20Abi,
  getTypesForEIP712Domain,
  HttpRequestError,
  hashDomain,
  LimitExceededRpcError,
  maxUint256,
  parseAbi,
  RpcRequestError,
  type TypedData,
  zeroAddress,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base as baseChain, mainnet } from 'viem/chains';
import { describe, expect, test } from 'vitest';

import {
  ChainIdMismatchError,
  ExpiredDeadlineError,
  InputExceedsMaxError,
  isRequirementApproval,
  isRequirementSignature,
  NegativeInputError,
  NonPositiveInputError,
  UnsupportedErc20ApprovalSpenderError,
} from '../../types/index.js';
import { getBundlesTokenRequirements } from './getBundlesTokenRequirements.js';

const account = privateKeyToAccount(
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
);
const ERC2612_NONCES_SELECTOR = '0x7ecebe00';
const versionAbi = parseAbi(['function version() view returns (string)']);
const PERMIT_TYPEHASH_SELECTOR = '0x30adf81f';

describe('getBundlesTokenRequirements', () => {
  test('DAI uses a direct allowance without probing nonces even when simple permits are enabled', async () => {
    const handle = createMockClient(mainnet);
    const token = addressesRegistry[mainnet.id].dai;
    const spender = addressesRegistry[mainnet.id].bundles.blueBundlesV1;
    mockRead(handle, {
      address: token,
      abi: erc20Abi,
      functionName: 'allowance',
      result: maxUint256,
    });
    expect(
      await getBundlesTokenRequirements(handle.client, {
        token,
        spender,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256,
        supportSignature: true,
        useSimplePermit: true,
      }),
    ).toEqual([]);
    expect(
      handle.request.mock.calls.map(([call]) => call).filter((call) => call.method === 'eth_call'),
    ).toHaveLength(1);
  });
  const { usdc, permit2, bundles } = addressesRegistry[mainnet.id];
  if (permit2 == null || bundles?.blueBundlesV1 == null) {
    throw new Error('BlueBundlesV1 requirements are not registered');
  }
  const blueBundlesV1 = bundles.blueBundlesV1;
  test.each(
    [1_000_000n, maxUint256].flatMap((allowance) =>
      [undefined, true, false].map((useSimplePermit) => ({
        allowance,
        useSimplePermit,
      })),
    ),
  )(
    'reuses sufficient allowance $allowance without probing nonces with useSimplePermit=$useSimplePermit',
    async ({ allowance, useSimplePermit }) => {
      const handle = createMockClient(mainnet);
      mockRead(handle, {
        address: usdc,
        abi: erc20Abi,
        functionName: 'allowance',
        result: allowance,
      });
      expect(
        await getBundlesTokenRequirements(handle.client, {
          token: usdc,
          spender: blueBundlesV1,
          amount: 1_000_000n,
          owner: account.address,
          chainId: mainnet.id,
          deadline: maxUint256,
          supportSignature: true,
          useSimplePermit,
        }),
      ).toEqual([]);
      expect(
        expectReadCall(handle, {
          address: usdc,
          abi: erc20Abi,
          functionName: 'allowance',
        }),
      ).toEqual([{ functionName: 'allowance', args: [account.address, blueBundlesV1] }]);
      expect(handle.request.mock.calls.filter(([call]) => call.method === 'eth_call')).toHaveLength(
        1,
      );
    },
  );
  const rejectNonceProbeWithRevert = (handle: ReturnType<typeof createMockClient>) => {
    const base = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      if (call.method === 'eth_call') {
        const [tx] = (call.params ?? []) as [{ to?: Address; data?: string }];
        if (
          tx?.to?.toLowerCase() === usdc.toLowerCase() &&
          tx?.data?.slice(0, 10).toLowerCase() === ERC2612_NONCES_SELECTOR
        )
          throw new ContractFunctionRevertedError({
            abi: erc2612Abi,
            functionName: 'nonces',
          });
      }
      return base(call);
    });
  };

  test('[INV-05] rejects a client on another RPC chain before other requests', async () => {
    const handle = createMockClient(mainnet);
    handle.request.mockImplementation(async ({ method }) => {
      if (method === 'eth_chainId') return '0x2105';
      throw new Error(`unexpected ${method}`);
    });

    await expect(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1_000_000n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256,
        supportSignature: false,
      }),
    ).rejects.toBeInstanceOf(ChainIdMismatchError);
    expect(handle.request.mock.calls.map(([{ method }]) => method)).toEqual(['eth_chainId']);
  });

  test.each([
    { supportSignature: false, amount: 0n, allowance: 0n },
    { supportSignature: false, amount: 1n, allowance: 0n },
    { supportSignature: false, amount: 1n, allowance: maxUint256 },
    { supportSignature: true, amount: 1n, useSimplePermit: true },
    { supportSignature: true, amount: 1n, useSimplePermit: false },
  ])('error: UnsupportedErc20ApprovalSpenderError before RPC reads (case %#)', async (options) => {
    for (const spender of [permit2, zeroAddress]) {
      const handle = createMockClient(mainnet);
      mockRead(handle, {
        address: usdc,
        abi: erc20Abi,
        functionName: 'allowance',
        result: options.allowance ?? 0n,
      });

      await expect(
        getBundlesTokenRequirements(handle.client, {
          token: usdc,
          spender,
          owner: account.address,
          chainId: mainnet.id,
          deadline: maxUint256,
          permit2Nonce: 0n,
          ...options,
        }),
      ).rejects.toBeInstanceOf(UnsupportedErc20ApprovalSpenderError);
      expect(handle.request).not.toHaveBeenCalled();
    }
  });

  test('error: an overridden now rejects a live deadline before any RPC request', async () => {
    const handle = createMockClient(mainnet);
    // Live on the wall clock but already past the supplied `now`.
    const deadline = Time.timestamp() + Time.s.from.h(1n);
    await expect(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        owner: account.address,
        chainId: mainnet.id,
        deadline,
        now: deadline,
        supportSignature: false,
        amount: 1n,
      }),
    ).rejects.toBeInstanceOf(ExpiredDeadlineError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test('returns an unlimited direct approval when signatures are disabled', async () => {
    const handle = createMockClient(mainnet);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });

    const requirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1_000_000n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: false,
    });

    expect(requirements).toHaveLength(1);
    expect(isRequirementApproval(requirements[0])).toBe(true);
    expect(requirements[0]?.action).toMatchObject({
      type: 'erc20Approval',
      args: { spender: blueBundlesV1, amount: maxUint256 },
    });

    // An existing allowance that already covers the pull must not emit an
    // approval, even when it is below the unlimited amount.
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 2_000_000n,
    });
    const coveredRequirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1_000_000n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: false,
    });
    expect(coveredRequirements).toHaveLength(0);

    // When the existing allowance does not cover the pull, request the
    // unlimited approval.
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });
    const reusableRequirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1_000_000n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: false,
    });
    expect(reusableRequirements).toHaveLength(1);
    expect(reusableRequirements[0]?.action).toMatchObject({
      type: 'erc20Approval',
      args: { spender: blueBundlesV1, amount: maxUint256 },
    });
  });

  test('falls back from a failed ERC-2612 nonce probe to direct approval', async () => {
    const handle = createMockClient(mainnet);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });
    rejectNonceProbeWithRevert(handle);

    const requirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: maxUint256,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      useSimplePermit: true,
      permit2Nonce: maxUint256 - 1n,
    });
    expect(requirements).toHaveLength(1);
    expect(requirements[0]?.action).toMatchObject({
      type: 'erc20Approval',
      args: { spender: blueBundlesV1, amount: maxUint256 },
    });
  });

  // A token with a working nonces() probe but no name()/eip712Domain() must not
  // reject with MissingPermitDomainNameError: the documented simple-permit
  // fallback resolves direct approval instead.
  const mockMissingPermitDomain = (handle: ReturnType<typeof createMockClient>) => {
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });
    mockRead(handle, {
      address: usdc,
      abi: erc2612Abi,
      functionName: 'nonces',
      result: 0n,
    });
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'decimals',
      result: 6,
    });
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'symbol',
      result: 'USDC',
    });
    handle.dispatch.set(`${usdc.toLowerCase()}|0x06fdde03`, '0x');
    handle.dispatch.set(`${usdc.toLowerCase()}|0x84b0196e`, '0x');
    handle.dispatch.set(`${usdc.toLowerCase()}|${PERMIT_TYPEHASH_SELECTOR}`, '0x');
  };

  test("nested ERC-2612 fallback shares the SDK preflight but retains fetchToken's chain lookup", async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);

    const requirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      useSimplePermit: true,
      supportDeployless: false,
    });
    expect(requirements.map(({ action }) => action.type)).toEqual(['erc20Approval']);
    const methods = handle.request.mock.calls.map(([{ method }]) => method);
    // One validateClientChainId preflight, plus fetchToken's independent getChainId.
    expect(methods.filter((method) => method === 'eth_chainId')).toHaveLength(2);
    expect(methods.slice(0, 3)).toEqual(['eth_chainId', 'eth_call', 'eth_call']);
  });

  test('a concurrent public invocation validates its own chain while the first allowance read is pending', async () => {
    const handle = createMockClient(mainnet);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });
    const base = handle.request.getMockImplementation()!;
    const enteredRead = Promise.withResolvers<void>();
    const releaseRead = Promise.withResolvers<void>();
    let servedChain = '0x1';
    handle.request.mockImplementation(async (call) => {
      if (call.method === 'eth_chainId') return servedChain;
      if (call.method === 'eth_call') {
        enteredRead.resolve();
        await releaseRead.promise;
      }
      return base(call);
    });
    const params = {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: false,
    } as const;
    const first = getBundlesTokenRequirements(handle.client, params);
    await enteredRead.promise;
    servedChain = '0x2105';
    try {
      await expect(getBundlesTokenRequirements(handle.client, params)).rejects.toBeInstanceOf(
        ChainIdMismatchError,
      );
      expect(handle.request.mock.calls.map(([{ method }]) => method)).toEqual([
        'eth_chainId',
        'eth_call',
        'eth_chainId',
      ]);
    } finally {
      releaseRead.resolve();
    }
    expect((await first).map(({ action }) => action.type)).toEqual(['erc20Approval']);
  });

  test('error: a 429 on nonces() propagates', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    const base = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      if (call.method === 'eth_call') {
        const [tx] = (call.params ?? []) as [{ to?: Address; data?: string }];
        if (
          tx?.to?.toLowerCase() === usdc.toLowerCase() &&
          tx?.data?.slice(0, 10).toLowerCase() === ERC2612_NONCES_SELECTOR
        )
          throw new LimitExceededRpcError(new Error('request rate limited'));
      }
      return base(call);
    });

    await expectFailClosed(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256,
        supportSignature: true,
        useSimplePermit: true,
        supportDeployless: false,
      }),
      'infra',
    );
  });

  test('error: a non-revert JSON-RPC error on nonces() rejects without Permit2 fallback', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    const base = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      if (call.method === 'eth_call') {
        const [tx] = (call.params ?? []) as [{ to?: Address; data?: string }];
        if (
          tx?.to?.toLowerCase() === usdc.toLowerCase() &&
          tx?.data?.slice(0, 10).toLowerCase() === ERC2612_NONCES_SELECTOR
        )
          throw new RpcRequestError({
            body: {},
            url: 'http://rpc.test',
            error: { code: -32000, message: 'header not found' },
          });
      }
      return base(call);
    });

    const error = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      useSimplePermit: true,
      supportDeployless: false,
      permit2Nonce: 0n,
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(Error);
    let cause: unknown = error;
    while (cause instanceof Error && !(cause instanceof RpcRequestError)) cause = cause.cause;
    expect(cause).toBeInstanceOf(RpcRequestError);
    if (cause instanceof RpcRequestError) expect(cause.code).toBe(-32000);
  });

  test('behavior: a reverting nonces() probe falls back to direct approval', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });
    rejectNonceProbeWithRevert(handle);

    const requirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      useSimplePermit: true,
      supportDeployless: false,
      permit2Nonce: 0n,
    });
    expect(requirements).toHaveLength(1);
    expect(requirements[0]?.action).toMatchObject({
      type: 'erc20Approval',
      args: { spender: blueBundlesV1 },
    });
  });

  test('behavior: undecodable nonces() return data falls back to direct approval', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });
    handle.dispatch.set(`${usdc.toLowerCase()}|${ERC2612_NONCES_SELECTOR}`, '0x12');

    const requirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      useSimplePermit: true,
      supportDeployless: false,
      permit2Nonce: 0n,
    });
    expect(requirements).toHaveLength(1);
    expect(requirements[0]?.action).toMatchObject({
      type: 'erc20Approval',
      args: { spender: blueBundlesV1 },
    });
  });

  // Such as stETH, whose eip712Domain() returns four fields instead of EIP-5267's seven. The token
  // has a name, so only the malformed result rules out a permit.
  test('behavior: a malformed eip712Domain() result falls back to direct approval', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    mockRead(handle, { address: usdc, abi: erc20Abi, functionName: 'name', result: 'USD Coin' });
    handle.dispatch.set(`${usdc.toLowerCase()}|0x84b0196e`, '0xdeadbeef');

    const requirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      useSimplePermit: true,
      supportDeployless: false,
    });

    expect(requirements).toHaveLength(1);
    expect(requirements[0]?.action).toMatchObject({
      type: 'erc20Approval',
      args: { spender: blueBundlesV1 },
    });
  });

  test('error: an HTTP 503 body saying execution reverted on nonces() propagates', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });
    const base = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      if (call.method === 'eth_call') {
        const [tx] = (call.params ?? []) as [{ to?: Address; data?: string }];
        if (
          tx?.to?.toLowerCase() === usdc.toLowerCase() &&
          tx?.data?.slice(0, 10).toLowerCase() === ERC2612_NONCES_SELECTOR
        )
          // The shape viem produces for a non-200 reply whose JSON-RPC error
          // body says "execution reverted": the message is stringified into
          // HttpRequestError.details and getNodeError wraps it in
          // ExecutionRevertedError, but it is still a transport failure.
          throw new ExecutionRevertedError({
            cause: new HttpRequestError({
              status: 503,
              url: 'http://rpc.test',
            }),
          });
      }
      return base(call);
    });

    const error = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      useSimplePermit: true,
      supportDeployless: false,
      permit2Nonce: 0n,
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(Error);
    let cause: unknown = error;
    while (cause instanceof Error && !(cause instanceof HttpRequestError)) cause = cause.cause;
    expect(cause).toBeInstanceOf(HttpRequestError);
    if (cause instanceof HttpRequestError) expect(cause.status).toBe(503);
  });

  test('behavior: a token without a permit domain falls back to direct approval', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });

    const requirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      useSimplePermit: true,
      supportDeployless: false,
      permit2Nonce: 0n,
    });

    expect(requirements).toHaveLength(1);
    expect(requirements[0]?.action).toMatchObject({
      type: 'erc20Approval',
      args: { spender: blueBundlesV1 },
    });
  });

  test('behavior: an overridden now lets an approval fallback outlive the wall clock', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });

    // Expired on the wall clock but live at the supplied `now`: the signature
    // encoder must honour the same override as the resolver's deadline check.
    const deadline = Time.timestamp() - Time.s.from.h(1n);
    const requirements = await getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline,
      now: deadline - Time.s.from.h(1n),
      supportSignature: true,
      useSimplePermit: true,
      supportDeployless: false,
      permit2Nonce: 0n,
    });

    expect(requirements).toHaveLength(1);
    expect(requirements[0]?.action).toMatchObject({
      type: 'erc20Approval',
      args: { spender: blueBundlesV1 },
    });
  });

  test.each([
    'revert',
    'mismatch',
    'matching',
    'wrong chain',
    'wrong token',
    'extensions',
    'transport',
  ])('checks the token permit domain before selecting ERC-2612: %s', async (scenario) => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    mockRead(handle, {
      address: usdc,
      abi: erc20Abi,
      functionName: 'name',
      result: 'USD Coin',
    });
    const domain = {
      name: 'USD Coin',
      version: '2',
      chainId: mainnet.id,
      verifyingContract: usdc,
    };
    if (['wrong chain', 'wrong token', 'extensions'].includes(scenario))
      mockRead(handle, {
        address: usdc,
        abi: erc5267Abi,
        functionName: 'eip712Domain',
        result: [
          '0x0f',
          'USD Coin',
          '2',
          scenario === 'wrong chain' ? 8453n : BigInt(mainnet.id),
          scenario === 'wrong token' ? zeroAddress : usdc,
          `0x${'00'.repeat(32)}`,
          scenario === 'extensions' ? [1n] : [],
        ],
      });
    mockRead(handle, {
      address: usdc,
      abi: erc2612Abi,
      functionName: 'DOMAIN_SEPARATOR',
      result:
        scenario === 'mismatch'
          ? `0x${'00'.repeat(32)}`
          : hashDomain<TypedData>({
              domain,
              types: { EIP712Domain: getTypesForEIP712Domain({ domain }) },
            }),
    });
    mockRead(handle, { address: usdc, abi: versionAbi, functionName: 'version', result: '2' });
    if (scenario === 'revert' || scenario === 'transport') {
      const base = handle.request.getMockImplementation()!;
      handle.request.mockImplementation(async (call) => {
        if (call.method === 'eth_call') {
          const [tx] = (call.params ?? []) as [{ data?: string }];
          if (tx?.data?.startsWith('0x3644e515')) {
            if (scenario === 'transport')
              throw new HttpRequestError({
                status: 503,
                url: 'http://rpc.test',
              });
            throw new ContractFunctionRevertedError({
              abi: erc2612Abi,
              functionName: 'DOMAIN_SEPARATOR',
            });
          }
        }
        return base(call);
      });
    }
    const result = getBundlesTokenRequirements(handle.client, {
      token: usdc,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      supportDeployless: false,
    });
    if (scenario === 'transport') {
      await expectFailClosed(result, 'infra');
      return;
    }
    expect((await result).map(({ action }) => action.type)).toEqual([
      scenario === 'matching' ? 'permit' : 'erc20Approval',
    ]);
    expect(
      expectReadCall(handle, {
        address: usdc,
        abi: erc20Abi,
        functionName: 'allowance',
      }),
    ).toHaveLength(1);
    if (['matching', 'mismatch'].includes(scenario))
      expect(
        expectReadCall(handle, {
          address: usdc,
          abi: erc2612Abi,
          functionName: 'DOMAIN_SEPARATOR',
        }),
      ).toHaveLength(1);
  });

  // Domain, version() and DOMAIN_SEPARATOR as deployed. No token is its chain's registered USDC or EURC.
  test.each([
    {
      chain: baseChain,
      token: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
      name: 'Coinbase Wrapped BTC',
      version: '2',
      eip5267: false,
      separator: '0xd07a5d4403cc54c2ab3db887e06953046c3e6e2493ff894b093b1710750aa97e',
    },
    {
      chain: mainnet,
      token: addressesRegistry[mainnet.id].sDai,
      name: 'Savings Dai',
      version: '1',
      eip5267: false,
      separator: '0xb9b66c6658faaf7d181a8532a21ea61d221439b542335af9f2d4b741965a5e2c',
    },
    {
      chain: mainnet,
      token: '0x04ACaF8D2865c0714F79da09645C13FD2888977f',
      name: 'Wrapped Frax',
      version: '1.2.0',
      eip5267: true,
      separator: '0xeb32e14ab34b4cde19a05a4a5869920806f1629c20481556012b680828074a8b',
    },
  ] as const)(
    'behavior: $name on $chain.name without an allowance signs a version $version permit',
    async ({ chain, token, name, version, eip5267, separator }) => {
      const handle = createMockClient(chain);
      for (const [functionName, result] of [
        ['allowance', 0n],
        ['decimals', 6],
        ['symbol', name],
        ['name', name],
      ] as const)
        mockRead(handle, { address: token, abi: erc20Abi, functionName, result });
      mockRead(handle, { address: token, abi: erc2612Abi, functionName: 'nonces', result: 0n });
      mockRead(handle, {
        address: token,
        abi: erc2612Abi,
        functionName: 'DOMAIN_SEPARATOR',
        result: separator,
      });
      handle.dispatch.set(`${token.toLowerCase()}|${PERMIT_TYPEHASH_SELECTOR}`, '0x');
      if (eip5267)
        mockRead(handle, {
          address: token,
          abi: erc5267Abi,
          functionName: 'eip712Domain',
          result: ['0x0f', name, version, BigInt(chain.id), token, `0x${'00'.repeat(32)}`, []],
        });
      else {
        handle.dispatch.set(`${token.toLowerCase()}|0x84b0196e`, '0x');
        mockRead(handle, {
          address: token,
          abi: versionAbi,
          functionName: 'version',
          result: version,
        });
      }

      const requirements = await getBundlesTokenRequirements(handle.client, {
        token,
        spender: getChainAddress(chain.id, 'bundles.vaultBundlesV1'),
        amount: 1_000_000n,
        owner: account.address,
        chainId: chain.id,
        deadline: maxUint256,
        supportSignature: true,
        supportDeployless: false,
      });

      expect(requirements.map(({ action }) => action)).toMatchObject([
        {
          type: 'permit',
          typedData: {
            domain: { name, version, chainId: chain.id, verifyingContract: token },
          },
        },
      ]);
      // allowance, nonces, the four metadata reads, DOMAIN_SEPARATOR and PERMIT_TYPEHASH, plus
      // version() when the token publishes no domain.
      expect(handle.request.mock.calls.filter(([call]) => call.method === 'eth_call')).toHaveLength(
        eip5267 ? 8 : 9,
      );
    },
  );

  test("behavior: USDD, whose permit is DAI's, falls back to direct approval", async () => {
    const token = '0x4f8e5DE400DE08B164E7421B3EE387f461beCD1A';
    const handle = createMockClient(mainnet);
    for (const [functionName, result] of [
      ['allowance', 0n],
      ['decimals', 18],
      ['symbol', 'USDD'],
      ['name', 'Usdd Stablecoin'],
    ] as const)
      mockRead(handle, { address: token, abi: erc20Abi, functionName, result });
    mockRead(handle, { address: token, abi: erc2612Abi, functionName: 'nonces', result: 0n });
    // As deployed; the token has no eip712Domain().
    handle.dispatch.set(`${token.toLowerCase()}|0x84b0196e`, '0x');
    mockRead(handle, { address: token, abi: versionAbi, functionName: 'version', result: '1' });
    mockRead(handle, {
      address: token,
      abi: erc2612Abi,
      functionName: 'DOMAIN_SEPARATOR',
      result: '0x120a56b9f0cc41b2058d72a860ad68c3dcc9a8073588c9ccf7a555c3acf1c21b',
    });
    handle.dispatch.set(
      `${token.toLowerCase()}|${PERMIT_TYPEHASH_SELECTOR}`,
      '0xea2aa0a1be11a07ed86d755c93467f4f82362b452371d1ba94d1715123511acb',
    );

    const requirements = await getBundlesTokenRequirements(handle.client, {
      token,
      spender: blueBundlesV1,
      amount: 1n,
      owner: account.address,
      chainId: mainnet.id,
      deadline: maxUint256,
      supportSignature: true,
      supportDeployless: false,
    });

    expect(requirements).toMatchObject([
      { to: token, action: { type: 'erc20Approval', args: { spender: blueBundlesV1 } } },
    ]);
  });

  test.each([undefined, true, false])(
    'behavior: a working permit domain with useSimplePermit=%s honours the selection and overridden now',
    async (useSimplePermit) => {
      const handle = createMockClient(mainnet);
      mockRead(handle, {
        address: usdc,
        abi: erc2612Abi,
        functionName: 'nonces',
        result: 0n,
      });
      mockRead(handle, {
        address: usdc,
        abi: erc20Abi,
        functionName: 'decimals',
        result: 6,
      });
      mockRead(handle, {
        address: usdc,
        abi: erc20Abi,
        functionName: 'symbol',
        result: 'USDC',
      });
      mockRead(handle, {
        address: usdc,
        abi: erc20Abi,
        functionName: 'name',
        result: 'USD Coin',
      });
      const domain = {
        name: 'USD Coin',
        version: '2',
        chainId: mainnet.id,
        verifyingContract: usdc,
      };
      mockRead(handle, {
        address: usdc,
        abi: erc2612Abi,
        functionName: 'DOMAIN_SEPARATOR',
        result: hashDomain<TypedData>({
          domain,
          types: { EIP712Domain: getTypesForEIP712Domain({ domain }) },
        }),
      });
      mockRead(handle, {
        address: usdc,
        abi: erc5267Abi,
        functionName: 'eip712Domain',
        result: ['0x0f', 'USD Coin', '2', BigInt(mainnet.id), usdc, `0x${'00'.repeat(32)}`, []],
      });
      handle.dispatch.set(`${usdc.toLowerCase()}|${PERMIT_TYPEHASH_SELECTOR}`, '0x');

      mockRead(handle, {
        address: usdc,
        abi: erc20Abi,
        functionName: 'allowance',
        result: 0n,
      });
      // Expired on the wall clock but live at the supplied `now`: the ERC-2612
      // branch must honour the same override and return a `permit`, not Permit2.
      const deadline = Time.timestamp() - Time.s.from.h(1n);
      const requirements = await getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline,
        now: deadline - Time.s.from.h(1n),
        supportSignature: true,
        useSimplePermit,
        supportDeployless: false,
      });

      if (useSimplePermit === false) {
        expect(requirements).toHaveLength(1);
        expect(requirements[0]?.action).toMatchObject({
          type: 'erc20Approval',
          args: { spender: blueBundlesV1 },
        });
        expect(
          expectReadCall(handle, {
            address: usdc,
            abi: erc20Abi,
            functionName: 'allowance',
          }),
        ).toEqual([{ functionName: 'allowance', args: [account.address, blueBundlesV1] }]);
        expect(
          handle.request.mock.calls.filter(([call]) => call.method === 'eth_call'),
        ).toHaveLength(1);
        return;
      }

      const signatureRequirement = requirements.at(-1);
      if (!isRequirementSignature(signatureRequirement)) {
        throw new Error('permit requirement is missing');
      }
      expect(signatureRequirement.action.type).toBe('permit');
    },
  );

  test('error: a token without a permit domain and reverting decimals() rejects with UnknownTokenError', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    handle.dispatch.set(`${usdc.toLowerCase()}|0x313ce567`, '0x');

    const error = await expectFailClosed(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256,
        supportSignature: true,
        useSimplePermit: true,
        supportDeployless: false,
        permit2Nonce: 0n,
      }),
      'config',
    );
    expect(error).toBeInstanceOf(UnknownTokenError);
  });

  test('error: a 429 on name() still rejects as infra', async () => {
    const handle = createMockClient(mainnet);
    mockMissingPermitDomain(handle);
    const base = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      if (call.method === 'eth_call') {
        const [tx] = (call.params ?? []) as [{ to?: Address; data?: string }];
        if (tx?.data?.slice(0, 10).toLowerCase() === '0x06fdde03')
          throw new LimitExceededRpcError(new Error('request rate limited'));
      }
      return base(call);
    });

    await expectFailClosed(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256,
        supportSignature: true,
        useSimplePermit: true,
        supportDeployless: false,
        permit2Nonce: 0n,
      }),
      'infra',
    );
  });

  test.each([undefined, -1n, maxUint256 + 1n])(
    'returns a direct approval without Permit2 reads, ignoring legacy nonce %s',
    async (permit2Nonce) => {
      const handle = createMockClient(mainnet);
      rejectNonceProbeWithRevert(handle);
      mockRead(handle, {
        address: usdc,
        abi: erc20Abi,
        functionName: 'allowance',
        result: 0n,
      });
      const requirements = await getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256,
        supportSignature: true,
        permit2Nonce,
      });
      expect(requirements).toHaveLength(1);
      expect(requirements[0]?.action).toMatchObject({
        type: 'erc20Approval',
        args: { spender: blueBundlesV1, amount: maxUint256 },
      });
      expect(
        expectReadCall(handle, {
          address: usdc,
          abi: erc20Abi,
          functionName: 'allowance',
        }),
      ).toEqual([{ functionName: 'allowance', args: [account.address, blueBundlesV1] }]);
      expect(
        handle.request.mock.calls
          .map(([call]) => call)
          .filter((call) => call.method === 'eth_call')
          .every(
            (call) =>
              (call.params?.[0] as { to?: string } | undefined)?.to?.toLowerCase() ===
              usdc.toLowerCase(),
          ),
      ).toBe(true);
      expect(
        handle.request.mock.calls
          .map(([call]) => call)
          .some(
            (call) =>
              call.params?.[0] != null &&
              JSON.stringify(call.params[0]).toLowerCase().includes(permit2.toLowerCase()),
          ),
      ).toBe(false);
    },
  );

  test('rejects invalid amounts', async () => {
    const handle = createMockClient(mainnet);
    await expect(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: -1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256,
        supportSignature: false,
      }),
    ).rejects.toBeInstanceOf(NegativeInputError);

    await expect(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: 0n,
        supportSignature: false,
      }),
    ).rejects.toBeInstanceOf(NonPositiveInputError);

    await expect(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: maxUint256 + 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256,
        supportSignature: false,
      }),
    ).rejects.toBeInstanceOf(InputExceedsMaxError);

    await expect(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: maxUint256 + 1n,
        supportSignature: false,
      }),
    ).rejects.toBeInstanceOf(InputExceedsMaxError);

    await expect(
      getBundlesTokenRequirements(handle.client, {
        token: usdc,
        spender: blueBundlesV1,
        amount: 1n,
        owner: account.address,
        chainId: mainnet.id,
        deadline: 1n,
        supportSignature: false,
      }),
    ).rejects.toBeInstanceOf(ExpiredDeadlineError);
  });
});
