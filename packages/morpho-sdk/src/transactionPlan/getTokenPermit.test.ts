import { AccrualVaultV2, addressesRegistry } from '@morpho-org/blue-sdk';
import { erc2612Abi, erc5267Abi } from '@morpho-org/blue-sdk-viem';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import {
  type Address,
  erc20Abi,
  getTypesForEIP712Domain,
  HttpRequestError,
  hashDomain,
  maxUint256,
  parseAbi,
  type TypedData,
  zeroAddress,
} from 'viem';
import { mainnet } from 'viem/chains';
import { expect, test } from 'vitest';

import { IN_KIND_USER, inKindVaultV2Data } from '../../test/fixtures/inKindRedeem.js';
import { ExpiredDeadlineError, NonPositiveInputError } from '../types/index.js';
import { getTokenPermit } from './getTokenPermit.js';
import { prepareVaultV2Deposit } from './vaultv2/deposit.js';

const { usdc, dai, bundles } = addressesRegistry[mainnet.id];
const params = {
  id: 'tokenPermit',
  token: usdc,
  owner: zeroAddress,
  spender: bundles!.vaultBundlesV1!,
  amount: 1n,
  chainId: mainnet.id,
  deadline: 200n,
  now: 100n,
  supportDeployless: false,
};

function mockPermitToken(scenario = 'matching', token: Address = usdc) {
  const handle = createMockClient(mainnet);
  mockRead(handle, {
    address: token,
    abi: erc2612Abi,
    functionName: 'nonces',
    result: 0n,
  });
  mockRead(handle, {
    address: token,
    abi: erc20Abi,
    functionName: 'decimals',
    result: 6,
  });
  mockRead(handle, {
    address: token,
    abi: erc20Abi,
    functionName: 'name',
    result: 'USD Coin',
  });
  mockRead(handle, {
    address: token,
    abi: erc20Abi,
    functionName: 'symbol',
    result: 'USDC',
  });
  mockRead(handle, {
    address: token,
    abi: erc5267Abi,
    functionName: 'eip712Domain',
    result: [
      '0x0f',
      'USD Coin',
      '2',
      scenario === 'wrong chain' ? 8453n : 1n,
      scenario === 'wrong token' ? zeroAddress : token,
      `0x${'00'.repeat(32)}`,
      scenario === 'extensions' ? [1n] : [],
    ],
  });
  const domain = {
    name: 'USD Coin',
    version: '2',
    chainId: 1,
    verifyingContract: token,
  };
  mockRead(handle, {
    address: token,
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
  if (scenario === 'malformed') {
    handle.dispatch.set(`${token.toLowerCase()}|0x84b0196e`, '0xdeadbeef'); // eip712Domain()
  }
  // PERMIT_TYPEHASH(): DAI's permit struct, or absent.
  handle.dispatch.set(
    `${token.toLowerCase()}|0x30adf81f`,
    scenario === 'DAI permit'
      ? '0xea2aa0a1be11a07ed86d755c93467f4f82362b452371d1ba94d1715123511acb'
      : '0x',
  );
  return handle;
}

test('returns the ERC-2612 requirement when nonce, domain and separator match', async () => {
  const handle = mockPermitToken();
  const permit = await getTokenPermit(handle.client, params);
  expect(permit?.kind).toBe('permit');
  expect(permit?.args).toEqual({
    spender: params.spender,
    amount: 1n,
    nonce: 0n,
    deadline: 200n,
  });
});

test('signs a version 2 permit for cbBTC, which the address registry does not list', async () => {
  const token = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf';
  const handle = createMockClient(mainnet);
  for (const [functionName, result] of [
    ['decimals', 8],
    ['symbol', 'cbBTC'],
    ['name', 'Coinbase Wrapped BTC'],
  ] as const) {
    mockRead(handle, { address: token, abi: erc20Abi, functionName, result });
  }
  mockRead(handle, { address: token, abi: erc2612Abi, functionName: 'nonces', result: 0n });
  // As deployed; the token has no eip712Domain().
  mockRead(handle, {
    address: token,
    abi: erc2612Abi,
    functionName: 'DOMAIN_SEPARATOR',
    result: '0xc494d0a26b417710c9dadc1c9a60d2baef40670a17dfca62c744ab733ad9c5d4',
  });
  mockRead(handle, {
    address: token,
    abi: parseAbi(['function version() view returns (string)']),
    functionName: 'version',
    result: '2',
  });
  handle.dispatch.set(`${token.toLowerCase()}|0x84b0196e`, '0x');
  handle.dispatch.set(`${token.toLowerCase()}|0x30adf81f`, '0x'); // PERMIT_TYPEHASH()

  const permit = await getTokenPermit(handle.client, { ...params, token });

  expect(permit?.typedData.domain).toEqual({
    name: 'Coinbase Wrapped BTC',
    version: '2',
    chainId: mainnet.id,
    verifyingContract: token,
  });
  // nonces, the four metadata reads, DOMAIN_SEPARATOR, PERMIT_TYPEHASH and version().
  expect(handle.request.mock.calls.filter(([call]) => call.method === 'eth_call')).toHaveLength(8);
});

test("returns undefined for a token whose PERMIT_TYPEHASH is DAI's", async () => {
  const handle = mockPermitToken('DAI permit');
  expect(await getTokenPermit(handle.client, params)).toBeUndefined();
});

test('returns undefined for DAI without reading its nonce', async () => {
  const handle = createMockClient(mainnet);
  expect(await getTokenPermit(handle.client, { ...params, token: dai! })).toBeUndefined();
  expect(handle.request).not.toHaveBeenCalled();
});

test.each([
  [0n, NonPositiveInputError],
  [params.now, ExpiredDeadlineError],
] as const)('rejects permit deadline %s before reading metadata', async (deadline, ErrorClass) => {
  const handle = mockPermitToken();
  await expect(getTokenPermit(handle.client, { ...params, deadline })).rejects.toBeInstanceOf(
    ErrorClass,
  );
  expect(handle.request).toHaveBeenCalledTimes(1);
});

test('propagates nonce transport errors instead of treating the token as unsupported', async () => {
  const handle = createMockClient(mainnet);
  const error = new HttpRequestError({
    url: 'https://rpc.example',
    status: 503,
  });
  handle.request.mockRejectedValue(error);
  await expect(getTokenPermit(handle.client, params)).rejects.toSatisfy((caught: Error) => {
    let cause: unknown = caught;
    while (cause instanceof Error && cause !== error) {
      cause = cause.cause;
    }
    return cause === error;
  });
});

test.each(['wrong chain', 'wrong token', 'extensions', 'mismatch', 'malformed'])(
  'returns undefined for an ineligible permit domain: %s',
  async (scenario) => {
    const handle = mockPermitToken(scenario);
    expect(await getTokenPermit(handle.client, params)).toBeUndefined();
  },
);

test.each(['wrong chain', 'wrong token', 'extensions', 'mismatch'])(
  'prepares deposit approval without a permit for %s',
  async (scenario) => {
    const data = inKindVaultV2Data();
    const token = usdc;
    const handle = mockPermitToken(scenario, token);
    mockRead(handle, {
      address: token,
      abi: erc20Abi,
      functionName: 'allowance',
      result: 0n,
    });
    const vaultData = new AccrualVaultV2({ ...data, asset: usdc }, undefined, [], 1_000n, {});
    const plan = await prepareVaultV2Deposit(handle.client, {
      vault: vaultData,
      chainId: 1,
      account: IN_KIND_USER,
      assets: 100n,
      supportSignature: true,
      deployless: false,
    });
    expect(plan.signatureRequests).toEqual([]);
    expect(plan.steps.map(({ action }) => action.type)).toEqual([
      'erc20Approval',
      'vaultV2Deposit',
    ]);
    expect(plan.steps[0]?.action).toMatchObject({
      inputs: { token, assets: maxUint256 },
    });
  },
);
