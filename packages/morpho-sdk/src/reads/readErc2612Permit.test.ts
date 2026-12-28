import { Token } from '@morpho-org/blue-sdk';
import { erc2612Abi, getPermitTypedData } from '@morpho-org/blue-sdk-viem';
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
  isAddressEqual,
  multicall3Abi,
  numberToHex,
  parseAbi,
  type TypedData,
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
}

const versionAbi = parseAbi(['function version() view returns (string)']);
const separatorSelector = toFunctionSelector('DOMAIN_SEPARATOR()');
const versionSelector = toFunctionSelector('version()');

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

/** Serves the reads of a token without an EIP-5267 domain; `version()` is absent unless given. */
function mockPermitToken({ chain, token, separator }: PermitToken, version?: string) {
  const handle = createMockClient(chain);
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

  // Name, version() and DOMAIN_SEPARATOR as deployed.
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
    },
  ] as const)(
    'behavior: $name on $chain.name, whose version() is $reported, signs version $signed',
    async ({ reported, signed, ...token }) => {
      const permit = await readPermit(mockPermitToken(token, reported).client, token);
      expect(permit?.domain?.version).toBe(signed);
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

  test('error: a transport failure on version() propagates', async () => {
    const token = permitToken('1');
    const handle = mockPermitToken(token);
    const serve = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      const [tx] = (call.params ?? []) as readonly [{ readonly data?: Hex }?];
      if (tx?.data === versionSelector) {
        throw new HttpRequestError({ status: 503, url: 'http://rpc.test' });
      }
      return serve(call);
    });
    await expectFailClosed(readPermit(handle.client, token), 'infra');
  });

  test('behavior: a batching client sends DOMAIN_SEPARATOR and version() as one eth_call', async () => {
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
      [separatorSelector, versionSelector],
    ]);
  });
});
