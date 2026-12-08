import {
  AccrualVaultV2MorphoMarketV1AdapterV2,
  getChainAddress,
  Market,
  MarketParams,
  MathLib,
} from "@morpho-org/blue-sdk";
import { erc2612Abi } from "@morpho-org/blue-sdk-viem";
import { Time } from "@morpho-org/morpho-ts";
import { createMockClient, mockRead } from "@morpho-org/test/mock";
import { type Address, erc20Abi, maxUint256, serializeSignature } from "viem";
import { arc, mainnet } from "viem/chains";
import { describe, expect, test, vi } from "vitest";
import {
  IN_KIND_ADAPTER,
  IN_KIND_ASSET,
  IN_KIND_BUNDLER,
  IN_KIND_USER,
  IN_KIND_VAULT,
  inKindMarketParams,
  inKindVaultV2Data,
  secondInKindMarketParams,
} from "../../../test/fixtures/inKindRedeem.js";
import {
  signerAddress,
  signerWalletClient,
} from "../../../test/helpers/signer.js";
import { withChainTimestamp } from "../../../test/helpers/time.js";
import { morphoViemExtension } from "../../client/index.js";
import {
  type ActionRequirement,
  AdapterNotPartOfVaultError,
  BundlesPermitMismatchError,
  ChainIdMismatchError,
  EmptyMarketParamsListError,
  ExpiredDeadlineError,
  InKindRedeemCoverageError,
  InKindRedeemMarketNotInAdapterError,
  InKindRedeemZeroDeallocationError,
  InputExceedsMaxError,
  InsufficientBlueBalanceForInKindRedeemError,
  isPermitSignature,
  isRequirementApproval,
  isRequirementSignature,
  NonPositiveInputError,
  type PermitRequirementSignature,
  type RequirementSignature,
  VaultAddressMismatchError,
  VaultV2SingleAdapterRequiredError,
  VaultV2UnsupportedExitAdapterError,
} from "../../types/index.js";

const answerWrongChain = (handle: ReturnType<typeof createMockClient>) =>
  handle.request.mockImplementation(async ({ method }) => {
    if (method === "eth_chainId") return "0x2105";
    throw new Error(`unexpected ${method}`);
  });

const mockV2Requirements = (
  handle: ReturnType<typeof createMockClient>,
  params: {
    allowance?: bigint;
    blueBalance?: bigint;
    vault?: Address;
    asset?: Address;
  } = {},
) => {
  const vault = params.vault ?? IN_KIND_VAULT;
  mockRead(handle, {
    address: vault,
    abi: erc20Abi,
    functionName: "allowance",
    result: params.allowance ?? 0n,
  });
  mockRead(handle, {
    address: vault,
    abi: erc2612Abi,
    functionName: "nonces",
    result: 9n,
  });
  mockRead(handle, {
    address: params.asset ?? IN_KIND_ASSET,
    abi: erc20Abi,
    functionName: "balanceOf",
    result: params.blueBalance ?? 1_000n,
  });
};

const expectInKindAllowanceThreshold = async (
  makeExit: (
    allowance: bigint,
    supportSignature: boolean,
  ) => {
    getRequirements: () => Promise<readonly ActionRequirement[]>;
    buildTx: (signatures?: readonly RequirementSignature[]) => unknown;
  },
  minimum: bigint,
) => {
  expect(await makeExit(minimum, false).getRequirements()).toEqual([]);

  const belowMinimum = makeExit(minimum - 1n, false);
  const requirements = await belowMinimum.getRequirements();
  expect(requirements).toHaveLength(1);
  const [approval] = requirements;
  if (!isRequirementApproval(approval)) {
    throw new Error("Expected an ERC-20 approval requirement");
  }
  expect(approval.action.args.amount).toBe(maxUint256);

  const permitExit = makeExit(minimum - 1n, true);
  const [requirement] = await permitExit.getRequirements();
  if (
    !isRequirementSignature(requirement) ||
    requirement.action.type !== "permit"
  ) {
    throw new Error("Expected a share permit requirement");
  }
  const signed = await requirement.sign(signerWalletClient, signerAddress);
  if (!isPermitSignature(signed)) {
    throw new Error("Expected an ERC-2612 permit signature");
  }
  const undersizedPermit: PermitRequirementSignature = {
    ...signed,
    args: { ...signed.args, amount: minimum - 1n },
    action: {
      ...signed.action,
      args: { ...signed.action.args, amount: minimum - 1n },
    },
  };

  expect(() => permitExit.buildTx([undersizedPermit])).toThrow(
    BundlesPermitMismatchError,
  );
};

describe("MorphoVaultV2.inKindRedeem", () => {
  test.sequential("explicit chain time reaches the share permit after device-clock expiry", async () => {
    const now = 1_800_000_000n;
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle, { allowance: 0n });
    const vault = handle.client
      .extend(morphoViemExtension({ supportSignature: true }))
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const exit = withChainTimestamp(now + 10_800n, () =>
      vault.inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: withChainTimestamp(now, () => inKindVaultV2Data()),
        userAddress: IN_KIND_USER,
        now,
        deadline: now + 1_200n,
      }),
    );
    const clock = vi.spyOn(Time, "timestamp").mockReturnValue(now + 10_800n);
    try {
      const [requirement] = await exit.getRequirements();
      expect(requirement?.action.type).toBe("permit");
      expect(requirement?.action.args).toMatchObject({
        deadline: now + 1_200n,
      });
      expect(clock).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
  test("error: InputExceedsMaxError before exposing requirements", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    expect(() =>
      vault.inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
        deadline: maxUint256 + 1n,
      }),
    ).toThrow(InputExceedsMaxError);
  });

  test("default", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const exit = vault.inKindRedeem({
      amount: 500n,
      marketParamsList: [inKindMarketParams],
      vaultData: inKindVaultV2Data({ penalty: 20_000_000_000_000_000n }),
      userAddress: IN_KIND_USER,
    });

    expect(exit.buildTx().action.type).toBe("vaultV2InKindRedeem");
  });

  test("behavior: snapshots the ordered market params", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const marketParams = new MarketParams(inKindMarketParams);
    const marketParamsList = [marketParams];
    const loanToken = marketParams.loanToken;
    const exit = vault.inKindRedeem({
      amount: 500n,
      marketParamsList,
      vaultData: inKindVaultV2Data(),
      userAddress: IN_KIND_USER,
    });
    (
      marketParams as unknown as {
        loanToken: Address;
      }
    ).loanToken = "0x0000000000000000000000000000000000001999";
    marketParamsList.length = 0;

    const tx = exit.buildTx();
    expect(tx.action.args.marketParamsList).toHaveLength(1);
    expect(tx.action.args.marketParamsList[0]?.loanToken).toBe(loanToken);
  });

  test("error: duplicate markets do not double-count coverage", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);

    expect(() =>
      vault.inKindRedeem({
        amount: 1_500n,
        marketParamsList: [inKindMarketParams, inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      }),
    ).toThrow(InKindRedeemCoverageError);
  });

  test("behavior: subtracts idle assets before validating market coverage", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);

    const exit = vault.inKindRedeem({
      amount: 1_500n,
      marketParamsList: [inKindMarketParams],
      vaultData: inKindVaultV2Data({ assetBalance: 500n }),
      userAddress: IN_KIND_USER,
    });

    expect(exit.buildTx().action.args.amount).toBe(1_500n);
  });

  test("error: includes idle assets in the maximum exit amount", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    let thrown: unknown;

    try {
      vault.inKindRedeem({
        amount: 63n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data({
          assetBalance: 10n,
          supplyShares: 50_000_000n,
          penalty: 20_000_000_000_000_000n,
        }),
        userAddress: IN_KIND_USER,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(InKindRedeemCoverageError);
    expect(thrown).toMatchObject({ maxExitAssets: 62n });
  });

  test.each([
    {
      supplyShares: 0n,
      amount: 2n,
      covered: 0n,
      maxExitAssets: 0n,
    },
    {
      supplyShares: 1_000_000n,
      amount: 3n,
      covered: 1n,
      maxExitAssets: 2n,
    },
    {
      supplyShares: 50_000_000n,
      amount: 53n,
      covered: 50n,
      maxExitAssets: 52n,
    },
  ])(
    "error: reports the exact max exit for $covered covered assets",
    ({ supplyShares, amount, covered, maxExitAssets }) => {
      const handle = createMockClient(mainnet);
      const vault = handle.client
        .extend(morphoViemExtension())
        .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
      const vaultData = inKindVaultV2Data({
        supplyShares,
        penalty: 20_000_000_000_000_000n,
      });
      const [adapter] = vaultData.accrualAdapters;
      if (supplyShares === 0n) {
        if (!(adapter instanceof AccrualVaultV2MorphoMarketV1AdapterV2)) {
          throw new Error("Expected a MorphoMarketV1AdapterV2 fixture");
        }
        adapter.markets[0] = new Market({
          ...adapter.markets[0]!,
          rateAtTarget: undefined,
        });
      }
      let thrown: unknown;

      try {
        withChainTimestamp(vaultData.lastUpdate + 1n, () =>
          vault.inKindRedeem({
            amount,
            marketParamsList: [inKindMarketParams],
            vaultData,
            userAddress: IN_KIND_USER,
          }),
        );
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(InKindRedeemCoverageError);
      if (!(thrown instanceof InKindRedeemCoverageError)) return;
      expect(thrown.covered).toBe(covered);
      expect(thrown.maxExitAssets).toBe(maxExitAssets);
    },
  );

  test("error: VaultV2SingleAdapterRequiredError", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);

    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data({ adapters: "empty" }),
        userAddress: IN_KIND_USER,
      }),
    ).toThrow(VaultV2SingleAdapterRequiredError);
  });

  test("error: validates chain and vault snapshot address", () => {
    const handle = createMockClient(mainnet);
    const wrongChainVault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id + 1);
    expect(() =>
      wrongChainVault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      }),
    ).toThrow(ChainIdMismatchError);

    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data({
          address: "0x0000000000000000000000000000000000001999",
        }),
        userAddress: IN_KIND_USER,
      }),
    ).toThrow(VaultAddressMismatchError);
  });

  test("error: validates amount, market list, and deadline", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    expect(() =>
      vault.inKindRedeem({
        amount: 0n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      }),
    ).toThrow(NonPositiveInputError);
    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      }),
    ).toThrow(EmptyMarketParamsListError);
    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
        deadline: 1n,
      }),
    ).toThrow(ExpiredDeadlineError);
  });

  // Security invariant (root AGENTS.md §5): the action rejects an out-of-`uint256` deadline, so the
  // handle must too. Without this the documented `getRequirements()`-before-`buildTx()` flow could
  // walk a caller through a vault-share approval or permit for a deadline `buildTx()` cannot encode.
  test("error: InputExceedsMaxError for a deadline above uint256", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);

    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
        deadline: maxUint256 + 1n,
      }),
    ).toThrow(InputExceedsMaxError);
  });

  test("error: NonPositiveInputError for a zero deadline", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);

    // The contracts read `0` as "unset" rather than "expired", so the shared guard classifies it as
    // a non-positive input instead of reaching the `ExpiredDeadlineError` staleness check.
    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
        deadline: 0n,
      }),
    ).toThrow(NonPositiveInputError);
  });

  test("error: ExpiredDeadlineError when deadline expires before requirements", async () => {
    const now = 1_800_000_000n;
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const exit = withChainTimestamp(now, () =>
      vault.inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
        deadline: now + 1n,
      }),
    );
    const requirements = withChainTimestamp(now + 1n, () =>
      exit.getRequirements(),
    );

    await expect(requirements).rejects.toBeInstanceOf(ExpiredDeadlineError);
  });

  test("error: InKindRedeemZeroDeallocationError", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data({
          penalty: 20_000_000_000_000_000n,
        }),
        userAddress: IN_KIND_USER,
      }),
    ).toThrow(InKindRedeemZeroDeallocationError);
  });

  test("error: validates the adapter override and implementation", () => {
    const handle = createMockClient(mainnet);
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
        adapter: "0x0000000000000000000000000000000000001999",
      }),
    ).toThrow(AdapterNotPartOfVaultError);
    expect(() =>
      vault.inKindRedeem({
        amount: 1n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data({ adapters: "legacy" }),
        userAddress: IN_KIND_USER,
      }),
    ).toThrow(VaultV2UnsupportedExitAdapterError);
  });

  test.each([
    { position: "before", order: ["unknown", "listed"] },
    { position: "after", order: ["listed", "unknown"] },
  ] as const)(
    "error: rejects markets absent from the adapter's marketIds ($position a covering market)",
    ({ order }) => {
      const handle = createMockClient(mainnet);
      const vault = handle.client
        .extend(morphoViemExtension())
        .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
      const unknownMarket = new MarketParams({
        ...inKindMarketParams,
        collateralToken: "0x0000000000000000000000000000000000001999",
      });
      const markets = { unknown: unknownMarket, listed: inKindMarketParams };
      let thrown: unknown;

      try {
        vault.inKindRedeem({
          amount: 500n,
          marketParamsList: order.map((key) => markets[key]),
          vaultData: inKindVaultV2Data(),
          userAddress: IN_KIND_USER,
        });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(InKindRedeemMarketNotInAdapterError);
      expect(thrown).toMatchObject({
        adapter: IN_KIND_ADAPTER,
        marketId: unknownMarket.id,
      });
    },
  );

  test("behavior: default approve path uses an unlimited share approval", async () => {
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle);
    const vault = handle.client
      .extend(morphoViemExtension({ supportSignature: false }))
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const [approval] = await vault
      .inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      })
      .getRequirements();

    expect(approval?.action).toEqual({
      type: "erc20Approval",
      args: { spender: IN_KIND_BUNDLER, amount: maxUint256 },
    });
  });

  test("behavior: resolves requirements on a chain without viem multicall3 (Arc)", async () => {
    expect(arc.contracts?.multicall3).toBeUndefined();
    const arcBundler = getChainAddress(arc.id, "bundles.vaultExitBundlesV1");
    const handle = createMockClient(arc);
    mockV2Requirements(handle);
    const vault = handle.client
      .extend(morphoViemExtension({ supportSignature: false }))
      .morpho.vaultV2(IN_KIND_VAULT, arc.id);
    const [approval] = await vault
      .inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      })
      .getRequirements();

    expect(approval?.action).toEqual({
      type: "erc20Approval",
      args: { spender: arcBundler, amount: maxUint256 },
    });
    expect(handle.request.mock.calls.map(([call]) => call.method)).toEqual([
      "eth_chainId",
      "eth_getCode",
      "eth_getCode",
      "eth_call",
      "eth_call",
      "eth_call",
    ]);
  });

  test("behavior: reuses an allowance above the required shares", async () => {
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle, { allowance: 1_000n });
    const vault = handle.client
      .extend(morphoViemExtension({ supportSignature: false }))
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const requirements = await vault
      .inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      })
      .getRequirements();

    expect(requirements).toEqual([]);
  });

  test("behavior: reuses a larger allowance when signatures are supported", async () => {
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle, { allowance: 1_000n });
    const vault = handle.client
      .extend(morphoViemExtension({ supportSignature: true }))
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const requirements = await vault
      .inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      })
      .getRequirements();

    expect(requirements).toEqual([]);
  });

  test.each(["spender", "amount", "deadline"] as const)(
    "error: BundlesPermitMismatchError for a different %s",
    async (field) => {
      const handle = createMockClient(mainnet);
      mockV2Requirements(handle);
      const vault = handle.client
        .extend(morphoViemExtension({ supportSignature: true }))
        .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
      const exit = vault.inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
        deadline: 1_900_000_000n,
      });
      const [requirement] = await exit.getRequirements();
      if (requirement?.action.type !== "permit") {
        throw new Error("Expected a permit requirement");
      }
      const permit: PermitRequirementSignature = {
        args: {
          owner: IN_KIND_USER,
          nonce: 9n,
          asset: IN_KIND_VAULT,
          signature: serializeSignature({
            r: `0x${"11".repeat(32)}`,
            s: `0x${"22".repeat(32)}`,
            yParity: 1,
          }),
          amount: requirement.action.args.amount,
          deadline: requirement.action.args.deadline,
        },
        action: requirement.action,
      };
      const mismatchedPermit: PermitRequirementSignature = {
        ...permit,
        args: {
          ...permit.args,
          amount: field === "amount" ? 499n : permit.args.amount,
          deadline:
            field === "deadline" ? 1_900_000_001n : permit.args.deadline,
        },
        action: {
          ...permit.action,
          args: {
            ...permit.action.args,
            spender:
              field === "spender" ? IN_KIND_USER : permit.action.args.spender,
            amount: field === "amount" ? 499n : permit.action.args.amount,
            deadline:
              field === "deadline"
                ? 1_900_000_001n
                : permit.action.args.deadline,
          },
        },
      };

      let thrown: unknown;
      try {
        exit.buildTx([mismatchedPermit]);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(BundlesPermitMismatchError);
      expect(thrown).toMatchObject({ field });
    },
  );

  test("behavior: allows an idle-only exit without markets or Blue callbacks", async () => {
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle, {
      blueBalance: 0n,
    });
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const exit = vault.inKindRedeem({
      amount: 500n,
      marketParamsList: [],
      vaultData: inKindVaultV2Data({ assetBalance: 500n }),
      userAddress: IN_KIND_USER,
    });

    await expect(exit.getRequirements()).resolves.toHaveLength(1);
    expect(exit.buildTx().action.args.marketParamsList).toEqual([]);
  });

  test("behavior: signature path emits an unlimited V2 permit", async () => {
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle);
    const vault = handle.client
      .extend(morphoViemExtension({ supportSignature: true }))
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const [requirement] = await vault
      .inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      })
      .getRequirements();

    expect(requirement?.action).toMatchObject({
      type: "permit",
      args: { spender: IN_KIND_BUNDLER, amount: maxUint256 },
    });
  });

  test("behavior: a signature prepared on one handle finalizes on a fresh handle", async () => {
    const makeVault = () => {
      const handle = createMockClient(mainnet);
      mockV2Requirements(handle);
      return handle.client
        .extend(morphoViemExtension({ supportSignature: true }))
        .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    };
    const params = {
      amount: 500n,
      marketParamsList: [inKindMarketParams],
      vaultData: inKindVaultV2Data(),
      userAddress: signerAddress,
      deadline: 1_900_000_000n,
    };
    const exitA = makeVault().inKindRedeem(params);
    const [requirement] = await exitA.getRequirements();
    if (
      !isRequirementSignature(requirement) ||
      requirement.action.type !== "permit"
    ) {
      throw new Error("Expected a permit requirement");
    }
    const permit = await requirement.sign(signerWalletClient, signerAddress);

    const exitB = makeVault().inKindRedeem(params);
    expect(exitB.buildTx([permit])).toEqual(exitA.buildTx([permit]));
  });

  test("behavior: allowance threshold includes separately rounded penalty burns", async () => {
    const params = {
      amount: 3n,
      marketParamsList: [inKindMarketParams, secondInKindMarketParams],
      vaultData: inKindVaultV2Data({
        additionalMarket: true,
        penalty: 20_000_000_000_000_000n,
        supplyShares: 1_000_000n,
        totalAssets: 501n,
      }),
      userAddress: signerAddress,
    };
    const makeExit = (allowance: bigint, supportSignature: boolean) => {
      const handle = createMockClient(mainnet);
      mockV2Requirements(handle, { allowance });
      return handle.client
        .extend(morphoViemExtension({ supportSignature }))
        .morpho.vaultV2(IN_KIND_VAULT, mainnet.id)
        .inKindRedeem(params);
    };

    await expectInKindAllowanceThreshold(makeExit, 6n);
  });

  test("behavior: current preview bounds interest-driven share-price growth", async () => {
    const now = 1_800_000_000n;
    const totalAssets = 1_000_000_000_000_000_000n;
    const amount = totalAssets / 2n;
    const deadline = now + Time.s.from.h(2n);
    const vaultData = inKindVaultV2Data({
      marketTotalAssets: totalAssets,
      marketTotalSupplyShares: totalAssets,
      supplyShares: totalAssets,
      rateAtTarget: MathLib.WAD / Time.s.from.y(1n),
      maxRate: MathLib.WAD / Time.s.from.y(1n),
    });
    const deadlineVault = vaultData.accrueInterest(deadline).vault;
    const previewAllowance = (assets: bigint) =>
      MathLib.max(
        vaultData.toShares(assets, "Up"),
        deadlineVault.toShares(assets, "Up"),
      );
    const minimum =
      previewAllowance(1n) +
      previewAllowance(0n) +
      previewAllowance(0n) +
      previewAllowance(amount);
    const makeExit = (allowance: bigint, supportSignature: boolean) => {
      const handle = createMockClient(mainnet);
      mockV2Requirements(handle, { allowance, blueBalance: totalAssets });
      return handle.client
        .extend(morphoViemExtension({ supportSignature }))
        .morpho.vaultV2(IN_KIND_VAULT, mainnet.id)
        .inKindRedeem({
          amount,
          marketParamsList: [inKindMarketParams],
          vaultData,
          userAddress: signerAddress,
          deadline,
        });
    };

    await withChainTimestamp(now, () =>
      expectInKindAllowanceThreshold(makeExit, minimum),
    );
  });

  test("behavior: deadline preview bounds management-fee dilution", async () => {
    const now = 1_800_000_000n;
    const deadline = now + Time.s.from.h(4n);
    const totalAssets = 1_000_000_000_000_000_000n;
    const amount = totalAssets / 2n;
    const vaultData = inKindVaultV2Data({
      marketTotalAssets: totalAssets,
      marketTotalSupplyShares: totalAssets,
      supplyShares: totalAssets,
      managementFee: 50_000_000_000_000_000n / Time.s.from.y(1n),
    });
    const deadlineVault = vaultData.accrueInterest(deadline).vault;
    const previewAllowance = (assets: bigint) =>
      MathLib.max(
        vaultData.toShares(assets, "Up"),
        deadlineVault.toShares(assets, "Up"),
      );
    const minimum =
      previewAllowance(1n) +
      previewAllowance(0n) +
      previewAllowance(0n) +
      previewAllowance(amount);
    const makeExit = (allowance: bigint, supportSignature: boolean) => {
      const handle = createMockClient(mainnet);
      mockV2Requirements(handle, { allowance, blueBalance: totalAssets });
      return handle.client
        .extend(morphoViemExtension({ supportSignature }))
        .morpho.vaultV2(IN_KIND_VAULT, mainnet.id)
        .inKindRedeem({
          amount,
          marketParamsList: [inKindMarketParams],
          vaultData,
          userAddress: signerAddress,
          deadline,
        });
    };

    await withChainTimestamp(now, () =>
      expectInKindAllowanceThreshold(makeExit, minimum),
    );
  });

  test("error: InsufficientBlueBalanceForInKindRedeemError", async () => {
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle, { blueBalance: 499n });
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const requirements = vault
      .inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      })
      .getRequirements();

    await expect(requirements).rejects.toBeInstanceOf(
      InsufficientBlueBalanceForInKindRedeemError,
    );
  });

  test("behavior: Blue balance covers the peak market chunk instead of the total", async () => {
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle, {
      allowance: 1_502n,
      blueBalance: 1_000n,
    });
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const requirements = await vault
      .inKindRedeem({
        amount: 1_500n,
        marketParamsList: [inKindMarketParams, secondInKindMarketParams],
        vaultData: inKindVaultV2Data({ additionalMarket: true }),
        userAddress: IN_KIND_USER,
      })
      .getRequirements();

    expect(requirements).toEqual([]);
  });

  test("behavior: a sufficient allowance returns no authorization", async () => {
    const handle = createMockClient(mainnet);
    mockV2Requirements(handle, { allowance: 501n });
    const vault = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
    const requirements = await vault
      .inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      })
      .getRequirements();

    expect(requirements).toEqual([]);
  });
  test("[INV-05] error: ChainIdMismatchError when the RPC reports another chain via eth_chainId", async () => {
    const handle = createMockClient(mainnet);
    const exit = handle.client
      .extend(morphoViemExtension())
      .morpho.vaultV2(IN_KIND_VAULT, mainnet.id)
      .inKindRedeem({
        amount: 500n,
        marketParamsList: [inKindMarketParams],
        vaultData: inKindVaultV2Data(),
        userAddress: IN_KIND_USER,
      });
    answerWrongChain(handle);
    await expect(exit.getRequirements()).rejects.toBeInstanceOf(
      ChainIdMismatchError,
    );
    expect(handle.request.mock.calls.map(([{ method }]) => method)).toEqual([
      "eth_chainId",
    ]);
  });
});
