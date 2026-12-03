import {
  MarketParams,
  VaultV2MorphoMarketV1AdapterV2,
} from "@morpho-org/blue-sdk";
import {
  adaptiveCurveIrmAbi,
  blueAbi,
  readContractRestructured,
  vaultV2Abi,
  vaultV2BluePublicAllocatorAbi,
} from "@morpho-org/blue-sdk-viem";
import { markets } from "@morpho-org/morpho-test";
import { getChainAddress, getChainAddresses } from "@morpho-org/morpho-ts";
import {
  type AnvilTestClient,
  BASE_FORK_BLOCK,
  getErpcForkUrl,
  MAINNET_FORK_BLOCK,
} from "@morpho-org/test";
import { createViemTest } from "@morpho-org/test/vitest";
import {
  type Address,
  type Chain,
  encodeFunctionData,
  isAddressEqual,
  maxUint128,
  parseUnits,
} from "viem";
import { base, mainnet } from "viem/chains";
import { assert, beforeAll, describe, expect, vi } from "vitest";
import type { BlueLeverageData } from "../../../src/entities/index.js";
import { morphoViemExtension } from "../../../src/index.js";
import { CbbtcUsdcBlue } from "../../fixtures/blue.js";
import { borrow, supplyCollateral, supplyLoan } from "../../helpers/blue.js";
import { registerTestZeroExLeverageBundle } from "../../helpers/leverage.js";
import {
  setUpSingleAdapterVaultV2,
  submitAndAcceptVaultV2Call,
} from "../../helpers/vaultV2.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const userAddress: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

const expectPositionAtBlock = async <chain extends Chain>(
  client: AnvilTestClient<chain>,
  leverageData: BlueLeverageData,
) => {
  const [, borrowShares, collateral] = await client.readContract({
    address: getChainAddresses(leverageData.chainId).blue,
    abi: blueAbi,
    functionName: "position",
    args: [leverageData.market.id, userAddress],
    blockNumber: leverageData.block.number,
  });
  expect(leverageData.position.user).toBe(userAddress);
  expect(leverageData.position.borrowShares).toBe(borrowShares);
  expect(leverageData.position.collateral).toBe(collateral);
};

const mainnetTest = createViemTest(mainnet, {
  forkUrl:
    process.env.MAINNET_RPC_URL ??
    getErpcForkUrl(mainnet.id, process.env.ERPC_SECRET),
  chainId: mainnet.id,
  forkBlockNumber: MAINNET_FORK_BLOCK,
}).extend<{ client: AnvilTestClient<typeof mainnet> }>({
  client: async ({ client }, use) => {
    await client.setCode({ address: client.account.address, bytecode: "0x" });
    await use(client);
  },
});

const baseTest = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_FORK_BLOCK,
});

// Keeps the state of every mined block so a read can target a block below the head.
const baseHistoryTest = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_FORK_BLOCK,
  pruneHistory: false,
});

const baseUsdcWethMarket = new MarketParams({
  loanToken: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  collateralToken: "0x4200000000000000000000000000000000000006",
  oracle: "0xFEa2D58cEfCb9fcb597723c6bAE66fFE4193aFE4",
  irm: "0x46415998764C29aB2a25CbeA6254146D50D22687",
  lltv: 860_000_000_000_000_000n,
});

const baseUsdcWethSourceMarket = new MarketParams({
  ...baseUsdcWethMarket,
  lltv: 945_000_000_000_000_000n,
});

beforeAll(() => {
  registerTestZeroExLeverageBundle(mainnet.id);
  registerTestZeroExLeverageBundle(base.id);
});

describe("MorphoBlue.getLeverageData on forks", () => {
  mainnetTest(
    "mainnet: reads every field at the requested block, with the market and position as Blue stores them",
    async ({ client }) => {
      expect(client.account.address).toBe(userAddress);
      const testClient = client as AnvilTestClient;
      await supplyCollateral({
        client: testClient,
        chainId: mainnet.id,
        market: CbbtcUsdcBlue,
        collateralAmount: parseUnits("1", 8),
      });
      await borrow({
        client: testClient,
        chainId: mainnet.id,
        market: CbbtcUsdcBlue,
        borrowAmount: parseUnits("1000", 6),
      });
      const [, , borrowBlockTotalBorrowAssets, , borrowBlockLastUpdate] =
        await client.readContract({
          address: getChainAddresses(mainnet.id).blue,
          abi: blueAbi,
          functionName: "market",
          args: [CbbtcUsdcBlue.id],
        });
      await client.mine({ blocks: 1, interval: 86_400 });
      const market = client
        .extend(morphoViemExtension())
        .morpho.blue(CbbtcUsdcBlue, mainnet.id);
      const forkBlock = await client.getBlock();

      const leverageData = await market.getLeverageData({
        userAddress,
        blockNumber: forkBlock.number,
      });

      expect(leverageData.chainId).toBe(mainnet.id);
      expect(leverageData.block).toEqual({
        number: forkBlock.number,
        timestamp: forkBlock.timestamp,
      });
      expect(leverageData.bundle).toBe(
        getChainAddress(mainnet.id, "bundles.zeroExLeverageBundlesV1"),
      );
      expect(leverageData.market.id).toBe(CbbtcUsdcBlue.id);
      expect(leverageData.market.lastUpdate).toBe(borrowBlockLastUpdate);
      expect(leverageData.market.lastUpdate).toBeLessThan(forkBlock.timestamp);
      expect(leverageData.market.totalBorrowAssets).toBe(
        borrowBlockTotalBorrowAssets,
      );
      expect(leverageData.position.borrowAssets).toBeGreaterThanOrEqual(
        parseUnits("1000", 6),
      );
      expect(leverageData.market.price).toBeGreaterThan(0n);
      expect(leverageData.position.market).toBe(leverageData.market);
      expect(leverageData.position.borrowShares).toBeGreaterThan(0n);
      expect(leverageData.position.collateral).toBe(parseUnits("1", 8));
      await expectPositionAtBlock(client, leverageData);
      expect(leverageData.borrowRate).toBe(
        leverageData.market
          .accrueInterest(forkBlock.timestamp)
          .getEndBorrowRate(forkBlock.timestamp),
      );
      expect(leverageData.borrowRate).toBeGreaterThan(0n);
      expect(leverageData.reallocationData.chainId).toBe(mainnet.id);
      expect(leverageData.reallocationData.timestamp).toBe(forkBlock.timestamp);
    },
  );

  mainnetTest(
    "mainnet: borrowRate equals the IRM's borrowRateView once Blue has accrued the market in the read block",
    async ({ client }) => {
      const blue = getChainAddresses(mainnet.id).blue;
      await client.writeContract({
        address: blue,
        abi: blueAbi,
        functionName: "accrueInterest",
        args: [CbbtcUsdcBlue],
      });
      const block = await client.getBlock();
      const [
        totalSupplyAssets,
        totalSupplyShares,
        totalBorrowAssets,
        totalBorrowShares,
        lastUpdate,
        fee,
      ] = await client.readContract({
        address: blue,
        abi: blueAbi,
        functionName: "market",
        args: [CbbtcUsdcBlue.id],
        blockNumber: block.number,
      });
      // With no time elapsed since the accrual, the IRM's average rate is its rate at the block.
      expect(lastUpdate).toBe(block.timestamp);
      const borrowRateView = await client.readContract({
        address: CbbtcUsdcBlue.irm,
        abi: adaptiveCurveIrmAbi,
        functionName: "borrowRateView",
        args: [
          CbbtcUsdcBlue,
          {
            totalSupplyAssets,
            totalSupplyShares,
            totalBorrowAssets,
            totalBorrowShares,
            lastUpdate,
            fee,
          },
        ],
        blockNumber: block.number,
      });

      const leverageData = await client
        .extend(morphoViemExtension())
        .morpho.blue(CbbtcUsdcBlue, mainnet.id)
        .getLeverageData({ userAddress, blockNumber: block.number });

      expect(borrowRateView).toBeGreaterThan(0n);
      expect(leverageData.borrowRate).toBe(borrowRateView);
    },
  );

  mainnetTest(
    "mainnet: reads a collateral-only position without an oracle price while the market oracle reverts",
    async ({ client }) => {
      const testClient = client as AnvilTestClient;
      await supplyCollateral({
        client: testClient,
        chainId: mainnet.id,
        market: CbbtcUsdcBlue,
        collateralAmount: parseUnits("1", 8),
      });
      await client.setCode({
        address: CbbtcUsdcBlue.oracle,
        bytecode: "0x60006000fd",
      });
      const market = client
        .extend(morphoViemExtension())
        .morpho.blue(CbbtcUsdcBlue, mainnet.id);
      const head = await client.getBlock();

      const leverageData = await market.getLeverageData({
        userAddress,
        blockNumber: head.number,
      });
      expect(leverageData.market.price).toBeUndefined();
      expect(leverageData.position.collateral).toBe(parseUnits("1", 8));
    },
  );

  baseTest(
    "base: reads the market at the requested block",
    async ({ client }) => {
      const market = client
        .extend(morphoViemExtension())
        .morpho.blue(markets[base.id].usdc_eth, base.id);

      const head = await client.getBlockNumber();
      const leverageData = await market.getLeverageData({
        userAddress,
        blockNumber: head,
      });

      expect(leverageData.block.number).toBe(head);
      expect(leverageData.market.price).toBeGreaterThan(0n);
      await expectPositionAtBlock(client, leverageData);
    },
  );
  baseHistoryTest(
    "base: reads Vault V2 allocator state at the requested block after the head has moved on",
    async ({ client }) => {
      const anvilClient = client as AnvilTestClient;
      const { blue: morpho, vaultV2BluePublicAllocator: allocator } =
        getChainAddresses(base.id);
      assert(allocator != null);
      for (const marketParams of [
        baseUsdcWethSourceMarket,
        baseUsdcWethMarket,
      ]) {
        const { lastUpdate } = await readContractRestructured(client, {
          address: morpho,
          abi: blueAbi,
          functionName: "market",
          args: [marketParams.id],
        });
        if (lastUpdate === 0n) {
          await client.writeContract({
            address: morpho,
            abi: blueAbi,
            functionName: "createMarket",
            args: [marketParams],
          });
        }
      }
      const depositAssets = parseUnits("1000", 6);
      await supplyLoan({
        client: anvilClient,
        chainId: base.id,
        market: baseUsdcWethSourceMarket,
        supplyAmount: depositAssets,
      });
      const { vault, adapter, depositAndAllocate } =
        await setUpSingleAdapterVaultV2(anvilClient, {
          asset: baseUsdcWethMarket.loanToken,
          markets: [baseUsdcWethSourceMarket, baseUsdcWethMarket],
        });
      await depositAndAllocate({
        assets: depositAssets,
        perMarket: [
          { market: baseUsdcWethSourceMarket, assets: depositAssets },
        ],
      });
      await submitAndAcceptVaultV2Call(anvilClient, {
        vault,
        data: encodeFunctionData({
          abi: vaultV2Abi,
          functionName: "setIsAllocator",
          args: [allocator, true],
        }),
      });
      const configure = async (enabled: boolean) => {
        await client.writeContract({
          address: allocator,
          abi: vaultV2BluePublicAllocatorAbi,
          functionName: "setIsActiveAdapter",
          args: [vault, adapter, enabled],
        });
        await client.writeContract({
          address: allocator,
          abi: vaultV2BluePublicAllocatorAbi,
          functionName: "setAbsoluteCap",
          args: [vault, adapter, baseUsdcWethMarket, enabled ? maxUint128 : 0n],
        });
        await client.writeContract({
          address: allocator,
          abi: vaultV2BluePublicAllocatorAbi,
          functionName: "setCanPullFromMarket",
          args: [vault, adapter, baseUsdcWethSourceMarket, enabled],
        });
      };
      await configure(true);
      const configured = await client.getBlock();
      await client.mine({ blocks: 1, interval: 3_600 });
      await configure(false);
      await client.mine({ blocks: 1, interval: 3_600 });
      const head = await client.getBlock();
      const market = client
        .extend(morphoViemExtension())
        .morpho.blue(baseUsdcWethMarket, base.id);

      const [past, latest] = await Promise.all(
        [configured, head].map((block) =>
          market.getLeverageData({
            userAddress,
            blockNumber: block.number,
            vaultAddresses: [vault],
          }),
        ),
      );

      assert(past != null && latest != null);
      expect(past.block.number).toBe(configured.number);
      expect(past.reallocationData.timestamp).toBe(configured.timestamp);
      expect(
        [...past.reallocationData.getActiveAdapters(vault)].some((active) =>
          isAddressEqual(active, adapter),
        ),
      ).toBe(true);
      const configOf = (
        leverageData: BlueLeverageData,
        marketParams: MarketParams,
      ) =>
        leverageData.reallocationData.getMarketPublicAllocatorConfig(
          vault,
          VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
            adapter,
            marketParams,
          ),
        );
      expect(configOf(past, baseUsdcWethMarket).absoluteCap).toBe(maxUint128);
      expect(configOf(past, baseUsdcWethSourceMarket).canPullFromMarket).toBe(
        true,
      );
      expect(latest.reallocationData.getActiveAdapters(vault).size).toBe(0);
      expect(configOf(latest, baseUsdcWethMarket).absoluteCap).toBe(0n);
      expect(configOf(latest, baseUsdcWethSourceMarket).canPullFromMarket).toBe(
        false,
      );
    },
  );
});
