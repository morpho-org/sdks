import { fc, test as propTest } from "@fast-check/vitest";
import {
  addressesRegistry,
  ChainId,
  registerCustomAddresses,
} from "@morpho-org/blue-sdk";
import {
  type Address,
  decodeFunctionData,
  erc20Abi,
  getAddress,
  maxUint96,
  maxUint256,
  zeroAddress,
} from "viem";
import { describe, expect, test, vi } from "vitest";
import { shipZeroExLeverageBundle } from "../../../../test/helpers/shippedZeroExLeverageBundle.js";
import {
  InputExceedsMaxError,
  InvalidLeverageOperationError,
  LeverageUnsupportedChainError,
  NegativeInputError,
  UnsupportedErc20ApprovalSpenderError,
} from "../../../types/index.js";
import { encodeErc20Approval } from "../encode/encodeErc20Approval.js";
import { getRequirementsApproval } from "../getRequirementsApproval.js";
import { getLeverageRequirementsApproval } from "./getLeverageRequirementsApproval.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const bundle = getAddress("0x000000000000000000000000000000000000bE01");
const usdc: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const usdt: Address = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const uni: Address = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984";

registerCustomAddresses({
  addresses: {
    [ChainId.BaseMainnet]: {
      bundles: {
        ...addressesRegistry[ChainId.BaseMainnet].bundles,
        zeroExLeverageBundlesV1: bundle,
      },
    },
    [ChainId.EthMainnet]: {
      bundles: {
        ...addressesRegistry[ChainId.EthMainnet].bundles,
        zeroExLeverageBundlesV1: bundle,
      },
    },
    [ChainId.OptimismMainnet]: {
      bundles: {
        ...addressesRegistry[ChainId.OptimismMainnet].bundles,
        zeroExLeverageBundlesV1: zeroAddress,
      },
    },
    [ChainId.AbstractMainnet]: {
      bundles: {
        vaultExitBundlesV1: getAddress(
          "0x000000000000000000000000000000000000BE02",
        ),
        zeroExLeverageBundlesV1: bundle,
      },
    },
  },
});
shipZeroExLeverageBundle(ChainId.BaseMainnet, bundle);
shipZeroExLeverageBundle(ChainId.EthMainnet, bundle);
shipZeroExLeverageBundle(ChainId.AbstractMainnet, bundle);

const decodeApproval = (data: `0x${string}`) =>
  decodeFunctionData({ abi: erc20Abi, data }).args;

describe("getLeverageRequirementsApproval", () => {
  test("default", () => {
    const txs = getLeverageRequirementsApproval({
      chainId: ChainId.BaseMainnet,
      token: usdc,
      amount: 1_000_000n,
      allowance: 0n,
    });

    expect(txs).toHaveLength(1);
    expect(txs[0]?.to).toBe(usdc);
    expect(txs[0]?.value).toBe(0n);
    expect(txs[0]?.action).toEqual({
      type: "erc20Approval",
      args: { spender: bundle, amount: maxUint256 },
    });
    expect(decodeApproval(txs[0]?.data ?? "0x")).toEqual([bundle, maxUint256]);
    expect(Object.isFrozen(txs[0])).toBe(true);
  });

  test("behavior: no approval when the allowance covers the pulled amount", () => {
    expect(
      getLeverageRequirementsApproval({
        chainId: ChainId.BaseMainnet,
        token: usdc,
        amount: 1_000_000n,
        allowance: 1_000_000n,
      }),
    ).toEqual([]);
  });

  test("behavior: a short allowance is raised to an unlimited approval", () => {
    const txs = getLeverageRequirementsApproval({
      chainId: ChainId.BaseMainnet,
      token: usdc,
      amount: 1_000_000n,
      allowance: 999_999n,
    });

    expect(txs.map(({ action }) => action.args.amount)).toEqual([maxUint256]);
  });

  test("behavior: an approve-once token with a non-zero allowance is reset first", () => {
    const txs = getLeverageRequirementsApproval({
      chainId: ChainId.EthMainnet,
      token: usdt,
      amount: 1_000_000n,
      allowance: 1n,
    });

    expect(txs.map(({ data }) => decodeApproval(data))).toEqual([
      [bundle, 0n],
      [bundle, maxUint256],
    ]);
  });

  test("behavior: the approval is capped at the token's maximum allowance", () => {
    const txs = getLeverageRequirementsApproval({
      chainId: ChainId.EthMainnet,
      token: uni,
      amount: 1_000_000n,
      allowance: 0n,
    });

    expect(txs.map(({ data }) => decodeApproval(data))).toEqual([
      [bundle, maxUint96],
    ]);
  });

  test.each([maxUint96, maxUint256])(
    "behavior: an allowance of %s, at or above the token's cap, needs no new approval",
    (allowance) => {
      expect(
        getLeverageRequirementsApproval({
          chainId: ChainId.EthMainnet,
          token: uni,
          amount: 1_000_000n,
          allowance,
        }),
      ).toEqual([]);
    },
  );

  test("behavior: matches the generic approval path for the leverage bundle", () => {
    expect(
      getLeverageRequirementsApproval({
        chainId: ChainId.EthMainnet,
        token: usdt,
        amount: 5n,
        allowance: 1n,
      }),
    ).toEqual(
      getRequirementsApproval({
        address: usdt,
        chainId: ChainId.EthMainnet,
        args: { spendAmount: 5n, spender: bundle },
        allowances: 1n,
      }),
    );
  });

  test.each(["amount", "allowance"] as const)(
    "error: InvalidLeverageOperationError when %s is missing",
    (field) => {
      const params = {
        chainId: ChainId.BaseMainnet,
        token: usdc,
        amount: 1n,
        allowance: 0n,
        [field]: undefined,
      } as unknown as Parameters<typeof getLeverageRequirementsApproval>[0];

      expect(() => getLeverageRequirementsApproval(params)).toThrow(
        expect.objectContaining({
          constructor: InvalidLeverageOperationError,
          field,
        }),
      );
    },
  );

  test("error: NegativeInputError on a negative amount", () => {
    expect(() =>
      getLeverageRequirementsApproval({
        chainId: ChainId.BaseMainnet,
        token: usdc,
        amount: -1n,
        allowance: 0n,
      }),
    ).toThrow(NegativeInputError);
  });

  test("error: InputExceedsMaxError on an allowance above uint256", () => {
    expect(() =>
      getLeverageRequirementsApproval({
        chainId: ChainId.BaseMainnet,
        token: usdc,
        amount: 1n,
        allowance: 2n ** 256n,
      }),
    ).toThrow(InputExceedsMaxError);
  });

  test("error: InputExceedsMaxError on an amount above uint256", () => {
    expect(() =>
      getLeverageRequirementsApproval({
        chainId: ChainId.BaseMainnet,
        token: usdc,
        amount: 2n ** 256n,
        allowance: 0n,
      }),
    ).toThrow(InputExceedsMaxError);
  });

  test("error: LeverageUnsupportedChainError when the zero address is registered", () => {
    expect(() =>
      getLeverageRequirementsApproval({
        chainId: ChainId.OptimismMainnet,
        token: usdc,
        amount: 1n,
        allowance: 0n,
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: LeverageUnsupportedChainError,
        reason: "noBundle",
      }),
    );
  });

  test("error: LeverageUnsupportedChainError without a registered bundle", () => {
    expect(() =>
      getLeverageRequirementsApproval({
        chainId: ChainId.ArbitrumMainnet,
        token: usdc,
        amount: 1n,
        allowance: 0n,
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: LeverageUnsupportedChainError,
        reason: "noBundle",
      }),
    );
  });

  test("error: LeverageUnsupportedChainError without AllowanceHolder at its Cancun address", () => {
    expect(() =>
      getLeverageRequirementsApproval({
        chainId: ChainId.AbstractMainnet,
        token: usdc,
        amount: 1n,
        allowance: 0n,
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: LeverageUnsupportedChainError,
        reason: "noAllowanceHolder",
      }),
    );
  });
});

describe("[INV-06] Authorization: approvals to ZeroExLeverageBundlesV1", () => {
  propTest.prop(
    [
      fc.bigInt({ min: 1n, max: maxUint256 }),
      fc.bigInt({ min: 0n, max: maxUint256 }),
    ],
    { numRuns: 200 },
  )(
    "every approval targets the registered bundle and is a reset or unlimited",
    (amount, allowance) => {
      const txs = getLeverageRequirementsApproval({
        chainId: ChainId.EthMainnet,
        token: usdt,
        amount,
        allowance,
      });

      if (allowance >= amount) {
        expect(txs).toEqual([]);
        return;
      }
      expect(txs.at(-1)?.action.args).toEqual({
        spender: bundle,
        amount: maxUint256,
      });
      for (const { data, action } of txs) {
        expect(decodeApproval(data)).toEqual([bundle, action.args.amount]);
        expect([0n, maxUint256]).toContain(action.args.amount);
      }
    },
  );

  test("the generic approval path accepts only the registered leverage bundle", () => {
    expect(
      encodeErc20Approval({
        token: usdc,
        spender: bundle,
        amount: maxUint256,
        chainId: ChainId.BaseMainnet,
      }).action.args,
    ).toEqual({ spender: bundle, amount: maxUint256 });
    expect(() =>
      encodeErc20Approval({
        token: usdc,
        spender: bundle,
        amount: maxUint256,
        chainId: ChainId.ArbitrumMainnet,
      }),
    ).toThrow(UnsupportedErc20ApprovalSpenderError);
  });

  test.each([
    {
      reason: "the zero address is registered",
      chainId: ChainId.OptimismMainnet,
      spender: zeroAddress,
    },
    {
      reason: "AllowanceHolder is absent",
      chainId: ChainId.AbstractMainnet,
      spender: bundle,
    },
  ])(
    "the generic approval path rejects the leverage bundle when $reason",
    ({ chainId, spender }) => {
      expect(() =>
        getRequirementsApproval({
          address: usdc,
          chainId,
          args: { spendAmount: 1n, spender },
          allowances: 0n,
        }),
      ).toThrow(UnsupportedErc20ApprovalSpenderError);
    },
  );
});
