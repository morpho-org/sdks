import {
  addressesRegistry,
  ChainId,
  registerCustomAddresses,
} from "@morpho-org/blue-sdk";
import { blueAbi } from "@morpho-org/blue-sdk-viem";
import { getChainAddress } from "@morpho-org/morpho-ts";
import {
  createMockClient,
  expectReadCall,
  mockRead,
} from "@morpho-org/test/mock";
import { type Address, erc20Abi, getAddress, maxUint256 } from "viem";
import { arbitrum, base } from "viem/chains";
import { describe, expect, test, vi } from "vitest";
import { shipZeroExLeverageBundle } from "../../../../test/helpers/shippedZeroExLeverageBundle.js";
import {
  ChainIdMismatchError,
  InputExceedsMaxError,
  InvalidLeverageOperationError,
  LeverageUnsupportedChainError,
  NegativeInputError,
} from "../../../types/index.js";
import { getLeverageRequirements } from "./getLeverageRequirements.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const bundle = getAddress("0x000000000000000000000000000000000000bE01");
const user: Address = "0x1111111111111111111111111111111111111111";
const loanToken: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const collateralToken: Address = "0x4200000000000000000000000000000000000006";
const marketParams = { loanToken, collateralToken };

registerCustomAddresses({
  addresses: {
    [ChainId.BaseMainnet]: {
      bundles: {
        ...addressesRegistry[ChainId.BaseMainnet].bundles,
        zeroExLeverageBundlesV1: bundle,
      },
    },
  },
});
shipZeroExLeverageBundle(ChainId.BaseMainnet, bundle);

const blue = getChainAddress(ChainId.BaseMainnet, "blue");

const mockState = (state: {
  readonly allowances?: Readonly<Record<Address, bigint>>;
  readonly isAuthorized?: boolean;
}) => {
  const handle = createMockClient(base);
  for (const [token, result] of Object.entries(state.allowances ?? {})) {
    mockRead(handle, {
      address: token as Address,
      abi: erc20Abi,
      functionName: "allowance",
      result,
    });
  }
  if (state.isAuthorized != null) {
    mockRead(handle, {
      address: blue,
      abi: blueAbi,
      functionName: "isAuthorized",
      result: state.isAuthorized,
    });
  }
  return handle;
};

const describeTxs = (
  txs: Awaited<ReturnType<typeof getLeverageRequirements>>,
) =>
  txs.map(({ to, action }) => ({ to, type: action.type, args: action.args }));

const lever = {
  type: "lever",
  collateralAssets: 10n,
  loanAssets: 20n,
  maxBorrowAssets: 30n,
} as const;

describe("getLeverageRequirements", () => {
  test("default", async () => {
    const handle = mockState({
      allowances: { [collateralToken]: 0n, [loanToken]: 5n },
      isAuthorized: false,
    });

    const txs = await getLeverageRequirements({
      viemClient: handle.client,
      chainId: ChainId.BaseMainnet,
      userAddress: user,
      marketParams,
      operation: lever,
    });

    expect(describeTxs(txs)).toEqual([
      {
        to: collateralToken,
        type: "erc20Approval",
        args: { spender: bundle, amount: maxUint256 },
      },
      {
        to: loanToken,
        type: "erc20Approval",
        args: { spender: bundle, amount: maxUint256 },
      },
      {
        to: blue,
        type: "blueAuthorization",
        args: { authorized: bundle, isAuthorized: true },
      },
    ]);
    expect(
      expectReadCall(handle, {
        address: collateralToken,
        abi: erc20Abi,
        functionName: "allowance",
      }).map(({ args }) => args),
    ).toEqual([[user, bundle]]);
    expect(
      expectReadCall(handle, {
        address: blue,
        abi: blueAbi,
        functionName: "isAuthorized",
      }).map(({ args }) => args),
    ).toEqual([[user, bundle]]);
  });

  test("behavior: nothing is returned when allowances and authorization are in place", async () => {
    const handle = mockState({
      allowances: { [collateralToken]: 10n, [loanToken]: 20n },
      isAuthorized: true,
    });

    await expect(
      getLeverageRequirements({
        viemClient: handle.client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: lever,
      }),
    ).resolves.toEqual([]);
  });

  test.each([
    { allowance: 9n, approved: [collateralToken] },
    { allowance: 10n, approved: [] },
  ])(
    "behavior: a collateral allowance of $allowance for a 10 pull approves $approved",
    async ({ allowance, approved }) => {
      const handle = mockState({
        allowances: { [collateralToken]: allowance, [loanToken]: 20n },
        isAuthorized: true,
      });

      const txs = await getLeverageRequirements({
        viemClient: handle.client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: lever,
      });

      expect(txs.map(({ to }) => to)).toEqual(approved);
    },
  );

  test("behavior: allowances in place with the authorization missing return only the authorization", async () => {
    const handle = mockState({
      allowances: { [collateralToken]: 10n, [loanToken]: 20n },
      isAuthorized: false,
    });

    const txs = await getLeverageRequirements({
      viemClient: handle.client,
      chainId: ChainId.BaseMainnet,
      userAddress: user,
      marketParams,
      operation: lever,
    });

    expect(describeTxs(txs)).toEqual([
      {
        to: blue,
        type: "blueAuthorization",
        args: { authorized: bundle, isAuthorized: true },
      },
    ]);
  });

  test("behavior: the authorization in place with allowances missing returns only the approvals", async () => {
    const handle = mockState({
      allowances: { [collateralToken]: 0n, [loanToken]: 0n },
      isAuthorized: true,
    });

    const txs = await getLeverageRequirements({
      viemClient: handle.client,
      chainId: ChainId.BaseMainnet,
      userAddress: user,
      marketParams,
      operation: lever,
    });

    expect(describeTxs(txs).map(({ to, type }) => ({ to, type }))).toEqual([
      { to: collateralToken, type: "erc20Approval" },
      { to: loanToken, type: "erc20Approval" },
    ]);
  });

  test("error: a failing allowance read rejects the whole call while the authorization read is in flight", async () => {
    const handle = mockState({
      allowances: { [collateralToken]: 0n },
      isAuthorized: false,
    });
    const respond = handle.request.getMockImplementation()!;
    const failure = new Error("allowance read failed");
    handle.request.mockImplementation(async (call) => {
      const [tx] = (call.params ?? []) as readonly { to?: string }[];
      if (
        call.method === "eth_call" &&
        tx?.to?.toLowerCase() === loanToken.toLowerCase()
      ) {
        throw failure;
      }
      return respond(call);
    });

    await expect(
      getLeverageRequirements({
        viemClient: handle.client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: lever,
      }),
    ).rejects.toThrow("allowance read failed");
  });

  test.each([
    ["userAddress", { userAddress: "0x1234" }],
    [
      "marketParams.loanToken",
      { marketParams: { ...marketParams, loanToken: "usdc" } },
    ],
    [
      "marketParams.collateralToken",
      { marketParams: { ...marketParams, collateralToken: undefined } },
    ],
  ])(
    "error: InvalidLeverageOperationError on a malformed %s, before any read",
    async (field, overrides) => {
      const handle = mockState({ isAuthorized: false });

      await expect(
        getLeverageRequirements({
          viemClient: handle.client,
          chainId: ChainId.BaseMainnet,
          userAddress: user,
          marketParams,
          operation: lever,
          ...(overrides as object),
        }),
      ).rejects.toMatchObject({ name: "InvalidLeverageOperationError", field });
      expect(handle.request).not.toHaveBeenCalled();
    },
  );

  test("behavior: a Lever without borrow needs no authorization", async () => {
    const handle = mockState({ allowances: { [collateralToken]: 0n } });

    const txs = await getLeverageRequirements({
      viemClient: handle.client,
      chainId: ChainId.BaseMainnet,
      userAddress: user,
      marketParams,
      operation: { ...lever, loanAssets: 0n, maxBorrowAssets: 0n },
    });

    expect(describeTxs(txs)).toEqual([
      {
        to: collateralToken,
        type: "erc20Approval",
        args: { spender: bundle, amount: maxUint256 },
      },
    ]);
    expect(
      expectReadCall(handle, {
        address: blue,
        abi: blueAbi,
        functionName: "isAuthorized",
      }),
    ).toEqual([]);
  });

  test("behavior: a market whose tokens are equal checks the allowance against both pulls", async () => {
    const handle = mockState({
      allowances: { [loanToken]: 25n },
      isAuthorized: true,
    });

    const txs = await getLeverageRequirements({
      viemClient: handle.client,
      chainId: ChainId.BaseMainnet,
      userAddress: user,
      marketParams: { loanToken, collateralToken: loanToken },
      operation: lever,
    });

    expect(describeTxs(txs)).toEqual([
      {
        to: loanToken,
        type: "erc20Approval",
        args: { spender: bundle, amount: maxUint256 },
      },
    ]);
  });

  test("error: InputExceedsMaxError when an equal-token market's pulls sum above uint256", async () => {
    const handle = mockState({
      allowances: { [loanToken]: 0n },
      isAuthorized: true,
    });

    await expect(
      getLeverageRequirements({
        viemClient: handle.client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams: { loanToken, collateralToken: loanToken },
        operation: {
          ...lever,
          collateralAssets: maxUint256,
          loanAssets: 1n,
        },
      }),
    ).rejects.toBeInstanceOf(InputExceedsMaxError);
    expect(
      expectReadCall(handle, {
        address: loanToken,
        abi: erc20Abi,
        functionName: "allowance",
      }),
    ).toEqual([]);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("behavior: an equal-token market's pulls summing to exactly uint256 max are accepted", async () => {
    const handle = mockState({
      allowances: { [loanToken]: 0n },
      isAuthorized: true,
    });

    const txs = await getLeverageRequirements({
      viemClient: handle.client,
      chainId: ChainId.BaseMainnet,
      userAddress: user,
      marketParams: { loanToken, collateralToken: loanToken },
      operation: {
        ...lever,
        collateralAssets: maxUint256 - 1n,
        loanAssets: 1n,
      },
    });

    expect(describeTxs(txs)).toEqual([
      {
        to: loanToken,
        type: "erc20Approval",
        args: { spender: bundle, amount: maxUint256 },
      },
    ]);
  });

  test("behavior: a Lever with no pulled amounts and a borrow needs only the authorization", async () => {
    const handle = mockState({ isAuthorized: false });

    const txs = await getLeverageRequirements({
      viemClient: handle.client,
      chainId: ChainId.BaseMainnet,
      userAddress: user,
      marketParams,
      operation: { ...lever, collateralAssets: 0n, loanAssets: 0n },
    });

    expect(describeTxs(txs)).toEqual([
      {
        to: blue,
        type: "blueAuthorization",
        args: { authorized: bundle, isAuthorized: true },
      },
    ]);
    for (const token of [collateralToken, loanToken]) {
      expect(
        expectReadCall(handle, {
          address: token,
          abi: erc20Abi,
          functionName: "allowance",
        }),
      ).toEqual([]);
    }
  });

  test.each(["delever", "close"] as const)(
    "behavior: %s needs only the authorization",
    async (type) => {
      const handle = mockState({ isAuthorized: false });

      const txs = await getLeverageRequirements({
        viemClient: handle.client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: { type },
      });

      expect(describeTxs(txs)).toEqual([
        {
          to: blue,
          type: "blueAuthorization",
          args: { authorized: bundle, isAuthorized: true },
        },
      ]);
      expect(
        expectReadCall(handle, {
          address: loanToken,
          abi: erc20Abi,
          functionName: "allowance",
        }),
      ).toEqual([]);
    },
  );

  test("error: NegativeInputError on a negative Lever amount", async () => {
    await expect(
      getLeverageRequirements({
        viemClient: mockState({}).client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: { ...lever, loanAssets: -1n },
      }),
    ).rejects.toBeInstanceOf(NegativeInputError);
  });

  test.each(["collateralAssets", "loanAssets", "maxBorrowAssets"] as const)(
    "error: InvalidLeverageOperationError when Lever omits %s, before any read",
    async (field) => {
      const handle = mockState({ isAuthorized: false });

      await expect(
        getLeverageRequirements({
          viemClient: handle.client,
          chainId: ChainId.BaseMainnet,
          userAddress: user,
          marketParams,
          operation: {
            ...lever,
            [field]: undefined,
          } as unknown as typeof lever,
        }),
      ).rejects.toBeInstanceOf(InvalidLeverageOperationError);
      expect(handle.request).not.toHaveBeenCalled();
    },
  );

  test("error: InvalidLeverageOperationError on an unknown operation tag, before any read", async () => {
    const handle = mockState({ isAuthorized: false });

    await expect(
      getLeverageRequirements({
        viemClient: handle.client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: { type: "deleverage" } as unknown as { type: "close" },
      }),
    ).rejects.toBeInstanceOf(InvalidLeverageOperationError);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test.each([undefined, null, "lever"])(
    "error: InvalidLeverageOperationError, not a TypeError, when the operation is %s, before any read",
    async (operation) => {
      const handle = mockState({ isAuthorized: false });

      await expect(
        getLeverageRequirements({
          viemClient: handle.client,
          chainId: ChainId.BaseMainnet,
          userAddress: user,
          marketParams,
          operation: operation as unknown as { type: "close" },
        }),
      ).rejects.toMatchObject({
        name: "InvalidLeverageOperationError",
        field: "operation",
      });
      expect(handle.request).not.toHaveBeenCalled();
    },
  );

  test("error: InvalidLeverageOperationError, not a TypeError, on a tag that cannot be stringified", async () => {
    const handle = mockState({ isAuthorized: false });

    await expect(
      getLeverageRequirements({
        viemClient: handle.client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: { type: Object.create(null) } as unknown as {
          type: "close";
        },
      }),
    ).rejects.toMatchObject({
      name: "InvalidLeverageOperationError",
      field: "type",
      value: undefined,
      valueType: "object",
    });
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: ChainIdMismatchError when the client chain differs", async () => {
    await expect(
      getLeverageRequirements({
        viemClient: createMockClient(arbitrum).client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: { type: "close" },
      }),
    ).rejects.toBeInstanceOf(ChainIdMismatchError);
  });

  test("[INV-05] error: ChainIdMismatchError when the RPC reports another chain via eth_chainId", async () => {
    const handle = createMockClient(base);
    handle.request.mockImplementation(async ({ method }) => {
      if (method === "eth_chainId") {
        return `0x${arbitrum.id.toString(16)}`;
      }
      throw new Error(`unexpected ${method}`);
    });

    await expect(
      getLeverageRequirements({
        viemClient: handle.client,
        chainId: ChainId.BaseMainnet,
        userAddress: user,
        marketParams,
        operation: lever,
      }),
    ).rejects.toBeInstanceOf(ChainIdMismatchError);
    expect(handle.request.mock.calls.map(([{ method }]) => method)).toEqual([
      "eth_chainId",
    ]);
  });

  test("error: LeverageUnsupportedChainError without a registered bundle", async () => {
    await expect(
      getLeverageRequirements({
        viemClient: createMockClient(arbitrum).client,
        chainId: ChainId.ArbitrumMainnet,
        userAddress: user,
        marketParams,
        operation: { type: "close" },
      }),
    ).rejects.toBeInstanceOf(LeverageUnsupportedChainError);
  });
});
