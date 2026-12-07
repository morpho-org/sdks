import {
  ChainId,
  getChainAddress,
  getChainAddresses,
} from "@morpho-org/blue-sdk";
import { vaultV2Abi } from "@morpho-org/morpho-ts/abis";
import type { AnvilTestClient } from "@morpho-org/test";
import { getErpcForkUrl } from "@morpho-org/test";
import {
  BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  createVaultV2MidnightAdapterFixture,
} from "@morpho-org/test/midnight";
import { createViemTest } from "@morpho-org/test/vitest";
import {
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  maxUint256,
  parseEther,
  zeroAddress,
  zeroHash,
} from "viem";
import { base } from "viem/chains";
import { describe, expect } from "vitest";
import {
  etchMidnightAdapterBundle,
  registerMidnightAdapterBundlesV1,
  setMidnightAdapterBundleAllocator,
} from "../src/midnightAdapterBundle.js";
import { midnightAdapterBundlesV1SellAbi } from "./midnightAdapterBundlesV1SellAbi.js";

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: BASE_MIDNIGHT_FORK_BLOCK_NUMBER,
  redactForkUrl: true,
});

const bundle: Address = "0x0000000000000000000000000000000000090000";
const nonAllocator: Address = "0x0000000000000000000000000000000000090001";
const usdc = getChainAddress(ChainId.BaseMainnet, "usdc");
const midnight = getChainAddress(ChainId.BaseMainnet, "midnight");

registerMidnightAdapterBundlesV1(ChainId.BaseMainnet, bundle);

/** Creates a Midnight adapter vault, etches the bundle, makes it an allocator, and returns the bundle's sell-all call. */
const setUpSellAll = async (client: AnvilTestClient<typeof base>) => {
  const { vault, adapters } = await createVaultV2MidnightAdapterFixture({
    client,
    asset: usdc,
    salts: [zeroHash],
  });
  const anvilClient = client as AnvilTestClient;
  await etchMidnightAdapterBundle(anvilClient, bundle);
  await setMidnightAdapterBundleAllocator({
    client: anvilClient,
    vault,
    bundle,
  });

  const { timestamp } = await client.getBlock();
  const market = {
    chainId: BigInt(base.id),
    midnight,
    loanToken: usdc,
    collateralParams: [
      {
        token: getChainAddress(ChainId.BaseMainnet, "wNative"),
        lltv: parseEther("0.77"),
        liquidationCursor: parseEther("0.3"),
        oracle: "0x0000000000000000000000000000000000080000",
      },
    ],
    maturity: timestamp + 30n * 86_400n,
    rcfThreshold: 0n,
    enterGate: zeroAddress,
    liquidatorGate: zeroAddress,
  } as const;
  return {
    vault,
    sellAll: {
      address: bundle,
      abi: midnightAdapterBundlesV1SellAbi,
      functionName: "midnightAdapterBundlesV1SellWithUnitsTarget",
      args: [
        adapters[0]!.address,
        market,
        maxUint256,
        0n,
        [],
        timestamp + 3_600n,
      ],
    } as const,
  };
};

describe("MidnightAdapterBundlesV1 fixture on a Base fork", () => {
  test("default: the registered allocator bundle accepts a sell-all call with no credit to sell", async ({
    client,
  }) => {
    const { vault, sellAll } = await setUpSellAll(client);

    expect(
      getChainAddresses(ChainId.BaseMainnet).bundles?.midnightAdapterBundlesV1,
    ).toBe(bundle);
    expect(
      await client.readContract({
        address: vault,
        abi: vaultV2Abi,
        functionName: "isAllocator",
        args: [bundle],
      }),
    ).toBe(true);
    const hash = await client.writeContract(sellAll);
    const { status } = await client.waitForTransactionReceipt({ hash });
    expect(status).toBe("success");
  });

  test("error: Unauthorized when a non-allocator calls the bundle", async ({
    client,
  }) => {
    const { sellAll } = await setUpSellAll(client);

    const error = await client
      .simulateContract({ ...sellAll, account: nonAllocator })
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(BaseError);
    expect(
      (error as BaseError).walk(
        (cause) => cause instanceof ContractFunctionRevertedError,
      ),
    ).toMatchObject({ data: { errorName: "Unauthorized" } });
  });
});
