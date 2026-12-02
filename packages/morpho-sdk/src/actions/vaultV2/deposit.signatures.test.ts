import { addressesRegistry } from "@morpho-org/blue-sdk";
import { createMockClient, mockRead } from "@morpho-org/test/mock";
import {
  concatHex,
  createWalletClient,
  custom,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  erc20Abi,
  type Hex,
  parseSignature,
  serializeCompactSignature,
  signatureToCompactSignature,
  toFunctionSelector,
  toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { assert, describe, expect, test } from "vitest";
import {
  BundlesPermitKind,
  bundlesPermitParameters,
  vaultBundlesV1Abi,
} from "../../abis.js";
import {
  InvalidSignatureError,
  MalformedSignatureError,
} from "../../types/index.js";
import { encodeErc20Permit } from "../requirements/encode/encodeErc20Permit.js";
import { vaultV2Deposit } from "./deposit.js";

const owner = privateKeyToAccount(toHex(1n, { size: 32 }));
const other = privateKeyToAccount(toHex(2n, { size: 32 }));
const { usdc } = addressesRegistry[mainnet.id];
const vaultBundlesV1 = addressesRegistry[mainnet.id].bundles?.vaultBundlesV1;
const vault = "0x0000000000000000000000000000000000000011" as const;
const amount = 1_000_000n;
const deadline = 1_900_000_000n;
const erc6492MagicSuffix =
  "0x6492649264926492649264926492649264926492649264926492649264926492";

async function depositPermit() {
  assert(vaultBundlesV1);
  const handle = createMockClient(mainnet);
  for (const [functionName, result] of [
    ["name", "USD Coin"],
    ["symbol", "USDC"],
    ["decimals", 6],
  ] as const) {
    mockRead(handle, { address: usdc, abi: erc20Abi, functionName, result });
  }
  handle.dispatch.set(
    `${usdc.toLowerCase()}|${toFunctionSelector("eip712Domain()")}`,
    "0x",
  );
  const requirement = await encodeErc20Permit(handle.client, {
    token: usdc,
    owner: owner.address,
    spender: vaultBundlesV1,
    amount,
    chainId: mainnet.id,
    nonce: 0n,
    deadline,
    now: 1n,
    supportDeployless: false,
  });
  const walletReturning = (signature: Hex) =>
    createWalletClient({
      account: owner.address,
      chain: mainnet,
      transport: custom({
        request: async (args) =>
          args.method === "eth_signTypedData_v4"
            ? signature
            : handle.request(args),
      }),
    });
  const valid = await owner.signTypedData(requirement.action.typedData);
  return { requirement, walletReturning, valid };
}

describe("vaultV2Deposit permit signatures", () => {
  test("default: a 65-byte owner signature funds the VaultBundlesV1 deposit", async () => {
    const { requirement, walletReturning, valid } = await depositPermit();
    const signed = await requirement.sign(
      walletReturning(valid),
      owner.address,
    );
    const transaction = vaultV2Deposit({
      vault: { chainId: mainnet.id, address: vault, asset: usdc },
      args: {
        amount,
        maxSharePrice: 1n,
        userAddress: owner.address,
        deadline,
        requirementSignature: signed,
      },
    });
    expect(transaction.to).toBe(vaultBundlesV1);
    const decoded = decodeFunctionData({
      abi: vaultBundlesV1Abi,
      data: transaction.data,
    });
    assert(decoded.functionName === "vaultBundlesV1Deposit");
    const [, assets, , assetPermit] = decoded.args;
    expect(assets).toBe(amount);
    expect(assetPermit.kind).toBe(1);
    const { r, s, yParity } = parseSignature(valid);
    expect(
      decodeAbiParameters(
        bundlesPermitParameters[BundlesPermitKind.ERC2612],
        assetPermit.data,
      ),
    ).toEqual([deadline, 27 + yParity, r, s]);
  });

  test.each([
    {
      wallet: "an undeployed smart account (ERC-6492 wrapper)",
      signature: (valid: Hex) =>
        concatHex([
          encodeAbiParameters(
            [{ type: "address" }, { type: "bytes" }, { type: "bytes" }],
            [other.address, "0xdeadbeef", valid],
          ),
          erc6492MagicSuffix,
        ]),
      byteLength: 320,
    },
    {
      wallet: "a deployed smart account (ERC-1271 owner-index wrapper)",
      signature: (valid: Hex) =>
        encodeAbiParameters(
          [{ type: "uint256" }, { type: "bytes" }],
          [0n, valid],
        ),
      byteLength: 192,
    },
    {
      wallet: "an EIP-2098 compact owner signature",
      signature: (valid: Hex) =>
        serializeCompactSignature(
          signatureToCompactSignature(parseSignature(valid)),
        ),
      byteLength: 64,
    },
    {
      wallet: "an empty transport response",
      signature: () => "0x" as const,
      byteLength: 0,
    },
  ])(
    "error: MalformedSignatureError when the wallet returns $wallet",
    async ({ signature, byteLength }) => {
      const { requirement, walletReturning, valid } = await depositPermit();
      const returned = signature(valid);
      const error = await requirement
        .sign(walletReturning(returned), owner.address)
        .catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(MalformedSignatureError);
      expect(error).toMatchObject({
        signatureType: "string",
        signatureIsHex: true,
        signatureByteLength: byteLength,
        cause: expect.any(Error),
      });
      if (returned !== "0x") {
        expect(String(error)).not.toContain(returned.slice(2));
      }
    },
  );

  test("error: InvalidSignatureError, not MalformedSignatureError, for another signer's 65-byte signature", async () => {
    const { requirement, walletReturning } = await depositPermit();
    const foreign = await other.signTypedData(requirement.action.typedData);
    const error = await requirement
      .sign(walletReturning(foreign), owner.address)
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(InvalidSignatureError);
    expect(error).not.toBeInstanceOf(MalformedSignatureError);
  });
});
