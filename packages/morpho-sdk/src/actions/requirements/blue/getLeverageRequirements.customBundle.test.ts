import {
  ChainId,
  getChainAddresses,
  registerCustomAddresses,
} from "@morpho-org/blue-sdk";
import { blueAbi } from "@morpho-org/blue-sdk-viem";
import { getChainAddress } from "@morpho-org/morpho-ts";
import { createMockClient, mockRead } from "@morpho-org/test/mock";
import {
  type Address,
  type Chain,
  decodeFunctionData,
  erc20Abi,
  getAddress,
  maxUint256,
} from "viem";
import { mainnet } from "viem/chains";
import { describe, expect, test } from "vitest";
import { unregisteredZeroExChainIds } from "../../../../test/fixtures/zeroExQuote.js";
import {
  InputExceedsMaxError,
  InvalidBigIntInputError,
  MissingContractCodeError,
} from "../../../types/index.js";
import { getRequirementsApproval } from "../getRequirementsApproval.js";
import { getLeverageRequirements } from "./getLeverageRequirements.js";
import { getLeverageRequirementsApproval } from "./getLeverageRequirementsApproval.js";

const bundle = getAddress("0x000000000000000000000000000000000000bE01");
const user: Address = "0x1111111111111111111111111111111111111111";
const loanToken: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const collateralToken: Address = "0x4200000000000000000000000000000000000006";
const usdt: Address = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const marketParams = { loanToken, collateralToken };

// A chain with AllowanceHolder and no bundle registered, so the registration below never collides with a shipped one.
const [chainId] = unregisteredZeroExChainIds as [number];
const chain = { ...mainnet, id: chainId } as Chain;

// Registered only, never shipped: these tests exercise the default rules a custom bundle falls back to.
registerCustomAddresses({
  addresses: {
    [chainId]: {
      bundles: {
        ...getChainAddresses(chainId).bundles,
        zeroExLeverageBundlesV1: bundle,
      },
    },
  },
});

const blue = getChainAddress(chainId, "blue");

const lever = {
  type: "lever",
  collateralAssets: 10n,
  loanAssets: 20n,
  maxBorrowAssets: 30n,
} as const;

const mockState = (code: string) => {
  const handle = createMockClient(chain);
  const fallback = handle.request.getMockImplementation();
  handle.request.mockImplementation(async (call) =>
    call.method === "eth_getCode" ? code : fallback?.(call),
  );
  for (const token of [collateralToken, loanToken]) {
    mockRead(handle, {
      address: token,
      abi: erc20Abi,
      functionName: "allowance",
      result: 0n,
    });
  }
  mockRead(handle, {
    address: blue,
    abi: blueAbi,
    functionName: "isAuthorized",
    result: false,
  });
  return handle;
};

const decodeApproval = (data: `0x${string}`) =>
  decodeFunctionData({ abi: erc20Abi, data }).args;

describe("getLeverageRequirements with a custom leverage bundle", () => {
  test("[INV-14] [S-24] behavior: approvals are exact and the Morpho authorization is still returned", async () => {
    const handle = mockState("0x01");

    const txs = await getLeverageRequirements({
      viemClient: handle.client,
      chainId: chainId,
      userAddress: user,
      marketParams,
      operation: lever,
    });

    expect(
      txs.map(({ to, action }) => ({
        to,
        type: action.type,
        args: action.args,
      })),
    ).toEqual([
      {
        to: collateralToken,
        type: "erc20Approval",
        args: { spender: bundle, amount: 10n },
      },
      {
        to: loanToken,
        type: "erc20Approval",
        args: { spender: bundle, amount: 20n },
      },
      {
        to: blue,
        type: "blueAuthorization",
        args: { authorized: bundle, isAuthorized: true },
      },
    ]);
    expect(
      handle.request.mock.calls.filter(
        ([{ method }]) => method === "eth_getCode",
      ),
    ).toHaveLength(1);
  });

  test("[INV-14] [S-32] error: MissingContractCodeError on a code-less bundle, before any allowance or authorization read, for a Lever and a Close", async () => {
    for (const operation of [lever, { type: "close" } as const]) {
      const handle = mockState("0x");

      const error = await getLeverageRequirements({
        viemClient: handle.client,
        chainId: chainId,
        userAddress: user,
        marketParams,
        operation,
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MissingContractCodeError);
      expect(error).toMatchObject({
        address: bundle,
        chainId: chainId,
        role: "bundles.zeroExLeverageBundlesV1",
      });
      expect(
        handle.request.mock.calls.filter(
          ([{ method }]) => method === "eth_call",
        ),
      ).toEqual([]);
    }
  });
});

describe("getLeverageRequirementsApproval with a custom leverage bundle", () => {
  test("[INV-14] [S-24] behavior: a short allowance is raised to exactly the pulled amount", () => {
    const txs = getLeverageRequirementsApproval({
      chainId: chainId,
      token: loanToken,
      amount: 1_000_000n,
      allowance: 999_999n,
    });

    expect(txs.map(({ data }) => decodeApproval(data))).toEqual([
      [bundle, 1_000_000n],
    ]);
  });

  // USDT is an approve-once token on Ethereum only.
  test.skipIf(chainId !== ChainId.EthMainnet)(
    "[S-24] behavior: an approve-once token is reset to zero before the exact approval",
    () => {
      const txs = getLeverageRequirementsApproval({
        chainId: chainId,
        token: usdt,
        amount: 1_000_000n,
        allowance: 1n,
      });

      expect(txs.map(({ data }) => decodeApproval(data))).toEqual([
        [bundle, 0n],
        [bundle, 1_000_000n],
      ]);
    },
  );

  test("[INV-14] [S-24] behavior: the generic approval path also approves a custom leverage bundle exactly", () => {
    const txs = getRequirementsApproval({
      address: loanToken,
      chainId: chainId,
      args: { spendAmount: 1_000_000n, spender: bundle },
      allowances: 0n,
    });

    expect(txs.map(({ data }) => decodeApproval(data))).toEqual([
      [bundle, 1_000_000n],
    ]);
  });

  test("error: the generic approval path refuses an exact approval above uint256 or not a bigint", () => {
    const approve = (spendAmount: bigint) =>
      getRequirementsApproval({
        address: loanToken,
        chainId: chainId,
        args: { spendAmount, spender: bundle },
        allowances: 0n,
      });

    expect(() => approve(maxUint256 + 1n)).toThrow(InputExceedsMaxError);
    expect(() => approve(5 as unknown as bigint)).toThrow(
      InvalidBigIntInputError,
    );
  });

  test("behavior: no approval when the allowance covers the pulled amount", () => {
    expect(
      getLeverageRequirementsApproval({
        chainId: chainId,
        token: loanToken,
        amount: 1_000_000n,
        allowance: 1_000_000n,
      }),
    ).toEqual([]);
  });
});
