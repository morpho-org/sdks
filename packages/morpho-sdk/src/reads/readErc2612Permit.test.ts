import { Token } from '@morpho-org/blue-sdk';
import { erc2612Abi, getPermitTypedData, isTransportError } from '@morpho-org/blue-sdk-viem';
import { expectFailClosed } from '@morpho-org/test/chaos';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import {
  type Address,
  type Chain,
  type Client,
  createClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  getTypesForEIP712Domain,
  type Hex,
  HttpRequestError,
  hashDomain,
  http,
  InternalRpcError,
  isAddressEqual,
  keccak256,
  multicall3Abi,
  numberToHex,
  parseAbi,
  type TypedData,
  toBytes,
  toFunctionSelector,
  zeroAddress,
} from 'viem';
import { base, mainnet, unichain } from 'viem/chains';
import { assert, describe, expect, test } from 'vitest';

import { readErc2612Permit } from './readErc2612Permit.js';

interface PermitToken {
  readonly chain: Chain;
  readonly token: Address;
  readonly name: string;
  readonly separator: Hex;
  readonly typehash?: Hex;
}

const versionAbi = parseAbi(['function version() view returns (string)']);
const separatorSelector = toFunctionSelector('DOMAIN_SEPARATOR()');
const versionSelector = toFunctionSelector('version()');
const typehashSelector = toFunctionSelector('PERMIT_TYPEHASH()');
const erc2612Typehash = keccak256(
  toBytes('Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)'),
);
const daiTypehash = keccak256(
  toBytes('Permit(address holder,address spender,uint256 nonce,uint256 expiry,bool allowed)'),
);

/** A made-up mainnet token whose DOMAIN_SEPARATOR uses `version`. */
function permitToken(version: string): PermitToken {
  const token = '0x0000000000000000000000000000000000003009';
  const domain = { name: 'Token', version, chainId: mainnet.id, verifyingContract: token } as const;
  return {
    chain: mainnet,
    token,
    name: domain.name,
    separator: hashDomain<TypedData>({
      domain,
      types: { EIP712Domain: getTypesForEIP712Domain({ domain }) },
    }),
  };
}

/**
 * Serves the reads of a token without an EIP-5267 domain; `version()` and `PERMIT_TYPEHASH()` are
 * absent unless given.
 */
function mockPermitToken(
  { chain, token, separator, typehash = '0x' }: PermitToken,
  version?: string,
) {
  const handle = createMockClient(chain);
  handle.dispatch.set(`${token.toLowerCase()}|${typehashSelector}`, typehash);
  mockRead(handle, { address: token, abi: erc2612Abi, functionName: 'nonces', result: 0n });
  mockRead(handle, {
    address: token,
    abi: erc2612Abi,
    functionName: 'DOMAIN_SEPARATOR',
    result: separator,
  });
  if (version === undefined) {
    handle.dispatch.set(`${token.toLowerCase()}|${versionSelector}`, '0x');
  } else {
    mockRead(handle, { address: token, abi: versionAbi, functionName: 'version', result: version });
  }
  return handle;
}

/** Makes the calls to `selector` throw `error`, as a provider would. */
function failRead(handle: ReturnType<typeof createMockClient>, selector: Hex, error: Error) {
  const serve = handle.request.getMockImplementation()!;
  handle.request.mockImplementation(async (call) => {
    const [tx] = (call.params ?? []) as readonly [{ readonly data?: Hex }?];
    if (tx?.data === selector) {
      throw error;
    }
    return serve(call);
  });
}

/** A JSON-RPC -32603, which viem always reports as a contract revert. */
const internalError = (
  message: string,
  data?: { readonly code: number; readonly message: string },
) => Object.assign(new Error(message), { code: InternalRpcError.code, data });

const readPermit = (client: Client, { chain, token, name }: PermitToken) =>
  readErc2612Permit(client, {
    token,
    owner: zeroAddress,
    resolve: async (nonce) => {
      const erc20 = new Token({ address: token, name });
      const message = { owner: zeroAddress, spender: zeroAddress, allowance: 1n, deadline: 1n };
      return { erc20, typedData: getPermitTypedData({ erc20, nonce, ...message }, chain.id) };
    },
  });

describe('readErc2612Permit', () => {
  test('default: signs the version the token reports, beyond "1" and "2"', async () => {
    const token = permitToken('3');
    const permit = await readPermit(mockPermitToken(token, '3').client, token);
    expect(permit?.domain).toEqual({
      name: token.name,
      version: '3',
      chainId: mainnet.id,
      verifyingContract: token.token,
    });
  });

  // Name, version(), DOMAIN_SEPARATOR and PERMIT_TYPEHASH as deployed.
  test.each([
    {
      chain: unichain,
      token: '0x8f187aA05619a017077f5308904739877ce9eA21',
      name: 'Uniswap',
      reported: '1.4.0-beta.1',
      signed: '1',
      separator: '0x2b7e92f4d4076b714c68f578dae36ba58fa1b3eac8a4a2067714dccbce9242b3',
    },
    {
      chain: base,
      token: '0x55380fe7A1910dFf29A47B622057ab4139DA42C5',
      name: 'FxUSD',
      reported: undefined,
      signed: '2',
      separator: '0xf4ec07777eadf0af05aa2944738932cd32ec6f61c77061484ccc2c05e842489d',
      typehash: erc2612Typehash,
    },
  ] as const)(
    'behavior: $name on $chain.name, whose version() is $reported, signs version $signed',
    async ({ reported, signed, ...token }) => {
      const permit = await readPermit(mockPermitToken(token, reported).client, token);
      expect(permit?.domain?.version).toBe(signed);
    },
  );

  // Name and DOMAIN_SEPARATOR, which uses their version() "1", as deployed.
  test.each([
    {
      token: '0x4f8e5DE400DE08B164E7421B3EE387f461beCD1A',
      name: 'Usdd Stablecoin',
      separator: '0x120a56b9f0cc41b2058d72a860ad68c3dcc9a8073588c9ccf7a555c3acf1c21b',
    },
    {
      token: '0x06AF07097C9Eeb7fD685c692751D5C66dB49c215',
      name: 'Chai',
      separator: '0x0b50407de9fa158c2cba01a99633329490dfd22989a150c20e8c7b4c1fb0fcc3',
    },
    {
      token: '0x03ab458634910AaD20eF5f1C8ee96F1D6ac54919',
      name: 'Rai Reflex Index',
      separator: '0x85f5ecc29d2ac80177a7103b292e33558c9667ecfe465f47ac4b156eb023567a',
    },
  ] as const)(
    "behavior: returns undefined for $name, whose PERMIT_TYPEHASH is DAI's",
    async (deployed) => {
      const token = { chain: mainnet, typehash: daiTypehash, ...deployed };
      expect(await readPermit(mockPermitToken(token, '1').client, token)).toBeUndefined();
    },
  );

  test('behavior: a version() that is not a string is ignored', async () => {
    const token = permitToken('1');
    const handle = mockPermitToken(token);
    handle.dispatch.set(
      `${token.token.toLowerCase()}|${versionSelector}`,
      numberToHex(3n, { size: 32 }),
    );
    expect((await readPermit(handle.client, token))?.domain?.version).toBe('1');
  });

  test('behavior: returns undefined when no version matches DOMAIN_SEPARATOR', async () => {
    const token = permitToken('3');
    expect(await readPermit(mockPermitToken(token, '4').client, token)).toBeUndefined();
    expect(await readPermit(mockPermitToken(token).client, token)).toBeUndefined();
  });

  test.each([
    ['version()', versionSelector],
    ['PERMIT_TYPEHASH()', typehashSelector],
  ])('error: a transport failure on %s propagates', async (_, selector) => {
    const token = permitToken('1');
    const handle = mockPermitToken(token);
    failRead(handle, selector, new HttpRequestError({ status: 503, url: 'http://rpc.test' }));
    await expectFailClosed(readPermit(handle.client, token), 'infra');
  });

  // MetaMask answers -32603 to every failed call and nests the node's own error in `data`.
  test.each([
    ['a revert', internalError('execution reverted')],
    ['a Hardhat revert', internalError('VM Exception while processing transaction: revert')],
    [
      'a revert nested by a wallet',
      internalError('Internal JSON-RPC error.', { code: 3, message: 'execution reverted' }),
    ],
  ])('behavior: keeps the permit when PERMIT_TYPEHASH() fails with %s', async (_, error) => {
    const token = permitToken('1');
    const handle = mockPermitToken(token);
    failRead(handle, typehashSelector, error);
    expect((await readPermit(handle.client, token))?.domain?.version).toBe('1');
  });

  test.each([
    ['a node failure', internalError('Internal error')],
    [
      'a node failure nested by a wallet',
      internalError('Internal JSON-RPC error.', { code: -32000, message: 'header not found' }),
    ],
  ])('behavior: returns undefined when PERMIT_TYPEHASH() fails with %s', async (_, error) => {
    const token = permitToken('1');
    const handle = mockPermitToken(token);
    failRead(handle, typehashSelector, error);
    expect(await readPermit(handle.client, token)).toBeUndefined();
  });

  test('behavior: returns undefined when PERMIT_TYPEHASH() is not 32 bytes', async () => {
    const token = { ...permitToken('1'), typehash: '0xdeadbeef' } as const;
    expect(await readPermit(mockPermitToken(token).client, token)).toBeUndefined();
  });

  test('behavior: a batching client sends DOMAIN_SEPARATOR, PERMIT_TYPEHASH and version() as one eth_call', async () => {
    const token = permitToken('3');
    const handle = mockPermitToken(token, '3');
    const multicalls: Hex[][] = [];
    const client = createClient({
      chain: mainnet,
      batch: { multicall: true },
      transport: custom({
        request: async ({ method, params }) => {
          const [{ to, data }] = params as readonly [{ readonly to: Address; readonly data: Hex }];
          expect(method).toBe('eth_call');
          expect(isAddressEqual(to, mainnet.contracts.multicall3.address)).toBe(true);
          const multicall = decodeFunctionData({ abi: multicall3Abi, data });
          assert(multicall.functionName === 'aggregate3');
          const [calls] = multicall.args;
          multicalls.push(calls.map(({ callData }) => callData.slice(0, 10) as Hex));
          return encodeFunctionResult({
            abi: multicall3Abi,
            functionName: 'aggregate3',
            result: await Promise.all(
              calls.map(async ({ target, callData }) => ({
                success: true,
                returnData: (await handle.client.request({
                  method: 'eth_call',
                  params: [{ to: target, data: callData }, 'latest'],
                })) as Hex,
              })),
            ),
          });
        },
      }),
    });

    expect((await readPermit(client, token))?.domain?.version).toBe('3');
    expect(multicalls).toEqual([
      [toFunctionSelector('nonces(address)')],
      [separatorSelector, typehashSelector, versionSelector],
    ]);
  });

  // viem keeps the JSON-RPC error of a failed HTTP response and wraps -32603 as a contract revert.
  test.each(['nonces(address)', 'DOMAIN_SEPARATOR()', 'PERMIT_TYPEHASH()', 'version()'])(
    'error: HTTP 503 with a JSON-RPC error on %s propagates',
    async (signature) => {
      const token = permitToken('1');
      const handle = mockPermitToken(token);
      const client = createClient({
        chain: mainnet,
        transport: http('http://rpc.test', {
          retryCount: 0,
          fetchFn: async (_url, init) => {
            const { id, method, params } = JSON.parse(String(init?.body));
            const failed = params[0].data.startsWith(toFunctionSelector(signature));
            const answer = failed
              ? { error: { code: -32603, message: 'Internal error' } }
              : { result: await handle.client.request({ method, params }) };
            return Response.json({ jsonrpc: '2.0', id, ...answer }, { status: failed ? 503 : 200 });
          },
        }),
      });
      await expect(readPermit(client, token)).rejects.toSatisfy(isTransportError);
    },
  );
});
