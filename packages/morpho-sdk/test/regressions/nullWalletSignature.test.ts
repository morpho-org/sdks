import { addressesRegistry, getChainAddress, Token } from '@morpho-org/blue-sdk';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import {
  type Address,
  createWalletClient,
  custom,
  erc20Abi,
  type Hex,
  toFunctionSelector,
  toHex,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';
import { assert, describe, expect, test } from 'vitest';

import { encodeBlueSignatureAuthorization } from '../../src/actions/requirements/encode/encodeBlueSignatureAuthorization.js';
import { encodeErc20Permit } from '../../src/actions/requirements/encode/encodeErc20Permit.js';
import { encodeErc20Permit2SignatureTransfer } from '../../src/actions/requirements/encode/encodeErc20Permit2SignatureTransfer.js';
import { encodeVaultSharesPermit } from '../../src/actions/requirements/encode/encodeVaultSharesPermit.js';
import { InvalidSignatureError, MalformedSignatureError } from '../../src/types/index.js';

/**
 * Incident: some wallets answer `eth_signTypedData_v4` with `null`. The vaults app then crashed during permits with
 * `TypeError: Cannot use 'in' operator to search for 'r' in null` instead of showing a signature error.
 * Fix: #866 (1abf72d14) wraps every verification failure in `MalformedSignatureError`.
 * No chain state is involved, so the wallet is a mocked transport and nothing is forked.
 */

const owner = privateKeyToAccount(toHex(1n, { size: 32 }));
const { usdc } = addressesRegistry[mainnet.id];
const vault = '0x0000000000000000000000000000000000000011' as const;
const amount = 1_000_000n;
const deadline = 1_900_000_000n;

async function erc20Permit(spender: `0x${string}`) {
  const handle = createMockClient(mainnet);
  for (const [functionName, result] of [
    ['name', 'USD Coin'],
    ['symbol', 'USDC'],
    ['decimals', 6],
  ] as const) {
    mockRead(handle, { address: usdc, abi: erc20Abi, functionName, result });
  }
  handle.dispatch.set(`${usdc.toLowerCase()}|${toFunctionSelector('eip712Domain()')}`, '0x');
  return encodeErc20Permit(handle.client, {
    token: usdc,
    owner: owner.address,
    spender,
    amount,
    chainId: mainnet.id,
    nonce: 0n,
    deadline,
    now: 1n,
    supportDeployless: false,
  });
}

type SignableRequirement = {
  readonly sign: (client: WalletClient, userAddress: Address) => Promise<unknown>;
};

const signatureRequirements: readonly {
  readonly path: string;
  readonly requirement: () => Promise<SignableRequirement> | SignableRequirement;
}[] = [
  {
    path: 'vault deposit ERC-2612 permit to VaultBundlesV1',
    requirement: () => erc20Permit(getChainAddress(mainnet.id, 'bundles.vaultBundlesV1')),
  },
  {
    path: 'Blue ERC-2612 permit to BlueBundlesV1',
    requirement: () => erc20Permit(getChainAddress(mainnet.id, 'bundles.blueBundlesV1')),
  },
  {
    path: 'Blue Permit2 signature transfer to BlueBundlesV1',
    requirement: () =>
      encodeErc20Permit2SignatureTransfer({
        token: usdc,
        spender: getChainAddress(mainnet.id, 'bundles.blueBundlesV1'),
        amount,
        chainId: mainnet.id,
        nonce: 0n,
        deadline,
        now: 1n,
      }),
  },
  {
    path: 'Blue authorization of BlueBundlesV1',
    requirement: () =>
      encodeBlueSignatureAuthorization(createMockClient(mainnet).client, {
        owner: owner.address,
        authorized: getChainAddress(mainnet.id, 'bundles.blueBundlesV1'),
        chainId: mainnet.id,
        nonce: 0n,
        deadline,
        now: 1n,
      }),
  },
  ...(['vaultV1', 'vaultV2'] as const).map((version) => ({
    path: `${version} share permit to VaultBundlesV1`,
    requirement: () =>
      encodeVaultSharesPermit({
        vault: new Token({ address: vault, name: 'Vault' }),
        version,
        spender: getChainAddress(mainnet.id, 'bundles.vaultBundlesV1'),
        owner: owner.address,
        chainId: mainnet.id,
        nonce: 0n,
        deadline,
        now: 1n,
      }),
  })),
];

const walletReturning = (signature: null | undefined) =>
  createWalletClient({
    account: owner.address,
    chain: mainnet,
    transport: custom({
      request: async ({ method }) => {
        assert(method === 'eth_signTypedData_v4', `Unexpected RPC request ${method}`);
        return signature as unknown as Hex;
      },
    }),
  });

describe('requirement signing when the wallet returns no signature', () => {
  describe.each(signatureRequirements)('$path', ({ requirement }) => {
    test.each([
      { returned: null, signatureType: 'object' },
      { returned: undefined, signatureType: 'undefined' },
    ] as const)(
      'error: MalformedSignatureError, not TypeError, for a $returned wallet response',
      async ({ returned, signatureType }) => {
        const pending = await requirement();
        const error = await pending
          .sign(walletReturning(returned), owner.address)
          .catch((cause: unknown) => cause);
        expect(error).not.toBeInstanceOf(TypeError);
        expect(error).toBeInstanceOf(InvalidSignatureError);
        expect(error).toBeInstanceOf(MalformedSignatureError);
        expect(error).toMatchObject({
          name: 'MalformedSignatureError',
          signatureType,
          signatureIsHex: false,
          signatureByteLength: undefined,
          cause: expect.any(TypeError),
        });
      },
    );
  });
});
