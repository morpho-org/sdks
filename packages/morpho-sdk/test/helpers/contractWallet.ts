import { type AnvilTestClient, getErpcForkUrl, MAINNET_FORK_BLOCK } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import {
  type Address,
  concatHex,
  encodeAbiParameters,
  type Hex,
  hashTypedData,
  isAddressEqual,
  keccak256,
  pad,
  parseAbi,
  type TransactionReceipt,
  type TypedDataDefinition,
  toHex,
} from 'viem';
import { privateKeyToAccount, toAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';
import { expect } from 'vitest';

import {
  BundlesPermitMismatchError,
  InvalidSignatureError,
  MalformedSignatureError,
} from '../../src/index.js';

/** Keyless contract wallet address; its owner (the test EOA) sends every call through it. */
export const CONTRACT_WALLET: Address = '0x5aFE00000000000000000000000000000000C0De';

/** Key that the wallet's ERC-1271 check accepts, read from storage slot 0. */
const CONTRACT_WALLET_OWNER = privateKeyToAccount(
  keccak256(toHex('morpho-sdk contract wallet owner')),
);

/**
 * Runtime bytecode of the following contract, compiled with solc 0.8.28 (optimizer 200 runs, cancun,
 * no metadata):
 *
 * ```solidity
 * /// Keyless test wallet: `target ++ payload` calldata is forwarded to `target`, and ERC-1271 accepts the
 * /// ECDSA signature of the owner stored in slot 0, raw (65 bytes) or wrapped as `abi.encode(uint256, bytes)`.
 * contract ContractWallet {
 *     address internal owner;
 *
 *     function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
 *         bytes memory sig = signature.length == 65 ? signature : _unwrap(signature);
 *         if (sig.length != 65) return 0xffffffff;
 *         bytes32 r;
 *         bytes32 s;
 *         uint8 v;
 *         assembly {
 *             r := mload(add(sig, 32))
 *             s := mload(add(sig, 64))
 *             v := byte(0, mload(add(sig, 96)))
 *         }
 *         address signer = ecrecover(hash, v, r, s);
 *         return signer != address(0) && signer == owner ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
 *     }
 *
 *     function _unwrap(bytes calldata signature) private pure returns (bytes memory inner) {
 *         (, inner) = abi.decode(signature, (uint256, bytes));
 *     }
 *
 *     receive() external payable {}
 *
 *     fallback(bytes calldata data) external payable returns (bytes memory) {
 *         (bool ok, bytes memory ret) = address(bytes20(data[:20])).call{value: msg.value}(data[20:]);
 *         if (!ok) {
 *             assembly {
 *                 revert(add(ret, 32), mload(ret))
 *             }
 *         }
 *         return ret;
 *     }
 * }
 * ```
 */
const CONTRACT_WALLET_BYTECODE: Hex =
  '0x608060405260043610610021575f3560e01c80631626ba7e146100c157610028565b3661002857005b5f366060828061003b601482868161023a565b61004491610261565b60601c34610055866014818a61023a565b6040516100639291906102ae565b5f6040518083038185875af1925050503d805f811461009d576040519150601f19603f3d011682016040523d82523d5f602084013e6100a2565b606091505b5091509150816100b457805160208201fd5b8051945060200192505050f35b3480156100cc575f5ffd5b506100e06100db3660046102bd565b6100fd565b6040516001600160e01b0319909116815260200160405180910390f35b5f8060418314610116576101118484610224565b61014c565b83838080601f0160208091040260200160405190810160405280939291908181526020018383808284375f920191909152505050505b9050805160411461016857506001600160e01b0319905061021d565b60208181015160408084015160608086015183515f8082529681018086528c905290861a938101849052908101849052608081018290529293909260019060a0016020604051602081039080840390855afa1580156101c9573d5f5f3e3d5ffd5b5050604051601f1901519150506001600160a01b038116158015906101fa57505f546001600160a01b038281169116145b61020c576001600160e01b0319610215565b630b135d3f60e11b5b955050505050505b9392505050565b606061023282840184610348565b949350505050565b5f5f85851115610248575f5ffd5b83861115610254575f5ffd5b5050820193919092039150565b80356bffffffffffffffffffffffff1981169060148410156102a7576bffffffffffffffffffffffff196bffffffffffffffffffffffff198560140360031b1b82161691505b5092915050565b818382375f9101908152919050565b5f5f5f604084860312156102cf575f5ffd5b83359250602084013567ffffffffffffffff8111156102ec575f5ffd5b8401601f810186136102fc575f5ffd5b803567ffffffffffffffff811115610312575f5ffd5b866020828401011115610323575f5ffd5b939660209190910195509293505050565b634e487b7160e01b5f52604160045260245ffd5b5f5f60408385031215610359575f5ffd5b82359150602083013567ffffffffffffffff811115610376575f5ffd5b8301601f81018513610386575f5ffd5b803567ffffffffffffffff8111156103a0576103a0610334565b604051601f8201601f19908116603f0116810167ffffffffffffffff811182821017156103cf576103cf610334565b6040528181528282016020018710156103e6575f5ffd5b816020840160208301375f60208383010152809350505050925092905056';

const ERC1271_MAGIC_VALUE = '0x1626ba7e';

/** A transaction the wallet forwards to `to`. */
export interface WalletTx {
  readonly to: Address;
  readonly data: Hex;
  readonly value?: bigint;
}

/** Mainnet fork test whose client installs the contract wallet and clears the test EOA's EIP-7702 code. */
export const contractWalletTest: ReturnType<typeof createViemTest<typeof mainnet>> = createViemTest(
  mainnet,
  {
    forkUrl: process.env.MAINNET_RPC_URL ?? getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
    forkBlockNumber: MAINNET_FORK_BLOCK,
  },
).extend<{ client: AnvilTestClient<typeof mainnet> }>({
  client: async ({ client }, use) => {
    await client.setCode({ address: client.account.address, bytecode: '0x' });
    await client.setCode({ address: CONTRACT_WALLET, bytecode: CONTRACT_WALLET_BYTECODE });
    await client.setStorageAt({
      address: CONTRACT_WALLET,
      index: 0,
      value: pad(CONTRACT_WALLET_OWNER.address),
    });
    await use(client);
  },
});

/** Sends each transaction from the test EOA through the wallet, so targets see the wallet as caller. */
export const sendFromWallet = async (client: AnvilTestClient, txs: readonly WalletTx[]) => {
  const receipts: TransactionReceipt[] = [];
  for (const { to, data, value } of txs) {
    const hash = await client.sendTransaction({
      to: CONTRACT_WALLET,
      data: concatHex([to, data]),
      value,
    });
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.to && isAddressEqual(receipt.to, CONTRACT_WALLET)).toBe(true);
    expect(receipt.status).toBe('success');
    receipts.push(receipt);
  }
  return receipts;
};

/**
 * Signatures a contract wallet's signTypedData returns, its owner's ECDSA signature as is or wrapped,
 * with the typed error each SDK surface throws before any transaction. The wallet's ERC-1271 check
 * accepts both.
 */
export const contractSignatures = [
  {
    wallet: 'a 1-of-1 Safe (owner ECDSA signature)',
    wrap: (ownerSignature: Hex) => ownerSignature,
    rejects: {
      entity: { error: InvalidSignatureError, fields: {} },
      plan: { error: InvalidSignatureError, fields: {} },
    },
  },
  {
    wallet: 'a smart account (ERC-1271 owner-index wrapper)',
    wrap: (ownerSignature: Hex) =>
      encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [0n, ownerSignature]),
    rejects: {
      entity: { error: MalformedSignatureError, fields: { signatureByteLength: 192 } },
      plan: { error: BundlesPermitMismatchError, fields: { field: 'signature' } },
    },
  },
] as const;

type ContractSignature = (typeof contractSignatures)[number];

/**
 * The wallet as a viem account whose typed-data signatures are its owner's, shaped by `wrap`. It records
 * every typed-data payload it signs with the signature it returned, so a test can check exactly what the
 * SDK received.
 */
export const contractWalletAccount = (wrap: ContractSignature['wrap']) => {
  const signed: { typedData: TypedDataDefinition; signature: Hex }[] = [];
  return Object.assign(
    toAccount({
      address: CONTRACT_WALLET,
      signMessage: () => Promise.reject(new Error('unused')),
      signTransaction: () => Promise.reject(new Error('unused')),
      signTypedData: async (typedData) => {
        const signature = wrap(await CONTRACT_WALLET_OWNER.signTypedData(typedData));
        signed.push({ typedData: typedData as TypedDataDefinition, signature });
        return signature;
      },
    }),
    { signed },
  );
};

/**
 * Asserts that the wallet signed exactly once, over `typedData`, and that its onchain ERC-1271 check
 * accepts the signature it handed to the SDK.
 */
export const expectWalletAcceptedSignature = async (
  client: AnvilTestClient,
  account: ReturnType<typeof contractWalletAccount>,
  typedData: TypedDataDefinition<Record<string, unknown>, string>,
) => {
  expect(account.signed).toHaveLength(1);
  const [{ typedData: signedTypedData, signature }] = account.signed as [
    (typeof account.signed)[number],
  ];
  const digest = hashTypedData(signedTypedData);
  expect(digest).toBe(hashTypedData(typedData));
  expect(
    await client.readContract({
      address: CONTRACT_WALLET,
      abi: parseAbi([
        'function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)',
      ]),
      functionName: 'isValidSignature',
      args: [digest, signature],
    }),
  ).toBe(ERC1271_MAGIC_VALUE);
};

/** Asserts the exact SDK error class and its fields, so a subclass cannot stand in for it. */
export const expectRejection = (
  rejection: unknown,
  { error, fields }: ContractSignature['rejects'][keyof ContractSignature['rejects']],
) => {
  expect(rejection).toBeInstanceOf(error);
  expect((rejection as Error).constructor).toBe(error);
  expect(rejection).toMatchObject(fields);
};
