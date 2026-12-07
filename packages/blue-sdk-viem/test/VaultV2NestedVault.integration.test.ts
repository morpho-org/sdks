import {
  AccrualVaultV2MorphoVaultV1Adapter,
  addressesRegistry,
} from "@morpho-org/blue-sdk";
import { getErpcForkUrl } from "@morpho-org/test";
import { createViemTest } from "@morpho-org/test/vitest";
import { type Address, createPublicClient, custom } from "viem";
import { base } from "viem/chains";
import { describe, expect } from "vitest";
import { QUERY_ADDRESS } from "../src/deployless.js";
import {
  fetchAccrualVaultV2,
  fetchAccrualVaultV2MorphoVaultV1Adapter,
  fetchVaultV2MorphoVaultV1Adapter,
  morphoVaultV1AdapterAbi,
  morphoVaultV1AdapterFactoryAbi,
  vaultV2FactoryAbi,
} from "../src/index.js";

const parentVault = "0xefA40C84F1F2335a8599dD7686A28D2b6263B6ef";
const underlyingVault = "0x050cE30b927Da55177A4914EC73480238BAD56f0";
const blockNumber = 65_695_369n;

const test = createViemTest(base, {
  forkUrl:
    process.env.BASE_RPC_URL ??
    getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: blockNumber,
  pruneHistory: false,
});

describe("MorphoVaultV1Adapter wrapping a Vault V2", () => {
  test.for([true, "force", false, "creation bytecode"] as const)(
    "reads the parent with deployless: %s",
    async (mode, { client }) => {
      const calls: { to?: Address }[] = [];
      const readClient =
        mode === "creation bytecode"
          ? createPublicClient({
              chain: client.chain,
              transport: custom(
                {
                  async request({ method, params }) {
                    if (method === "eth_call") {
                      calls.push(params?.[0]);
                      if (params?.[2]) {
                        throw Object.assign(
                          new Error("state overrides not supported"),
                          { code: -32602 },
                        );
                      }
                    }
                    return client.request({ method, params });
                  },
                },
                { retryCount: 0 },
              ),
            })
          : client;
      const adapterAddress = await client.readContract({
        address: addressesRegistry[base.id].morphoVaultV1AdapterFactory,
        abi: morphoVaultV1AdapterFactoryAbi,
        functionName: "morphoVaultV1Adapter",
        args: [parentVault, underlyingVault],
        blockNumber,
      });
      const realAssets = await client.readContract({
        address: adapterAddress,
        abi: morphoVaultV1AdapterAbi,
        functionName: "realAssets",
        blockNumber,
      });

      const vault = await fetchAccrualVaultV2(parentVault, readClient, {
        deployless: mode === "creation bytecode" ? "force" : mode,
        blockNumber,
      });
      if (mode === "creation bytecode") {
        expect(calls).toHaveLength(2);
        expect(calls[0]).toMatchObject({ to: QUERY_ADDRESS });
        expect(calls[1]).not.toHaveProperty("to");
      }
      const adapter = vault.accrualAdapters.find(
        ({ address }) => address === adapterAddress,
      );
      const { timestamp } = await client.getBlock({ blockNumber });
      expect(vault.address).toBe(parentVault);
      expect(adapter?.realAssets(timestamp)).toBe(realAssets);
      expect(adapter).toBeInstanceOf(AccrualVaultV2MorphoVaultV1Adapter);
      expect(adapter).toMatchObject({ underlyingVaultV2Assets: realAssets });
    },
  );

  test("reads the adapter directly", async ({ client }) => {
    const { morphoVaultV1AdapterFactory, vaultV2Factory } =
      addressesRegistry[base.id];
    const adapterAddress = await client.readContract({
      address: morphoVaultV1AdapterFactory,
      abi: morphoVaultV1AdapterFactoryAbi,
      functionName: "morphoVaultV1Adapter",
      args: [parentVault, underlyingVault],
      blockNumber,
    });
    expect(
      await client.readContract({
        address: vaultV2Factory,
        abi: vaultV2FactoryAbi,
        functionName: "isVaultV2",
        args: [underlyingVault],
        blockNumber,
      }),
    ).toBe(true);
    const adapter = await fetchVaultV2MorphoVaultV1Adapter(
      adapterAddress,
      client,
      { blockNumber },
    );
    expect(adapter.morphoVaultV1).toBe(underlyingVault);

    const accrualAdapter = await fetchAccrualVaultV2MorphoVaultV1Adapter(
      adapterAddress,
      client,
      { blockNumber },
    );
    expect(accrualAdapter.realAssets()).toBe(
      await client.readContract({
        address: adapterAddress,
        abi: morphoVaultV1AdapterAbi,
        functionName: "realAssets",
        blockNumber,
      }),
    );
  });
});
