import {
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_SETTLER_REGISTRY_ADDRESS,
  ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE,
} from "@morpho-org/morpho-ts";
import {
  type AnvilTestClient,
  getErpcForkUrl,
  MAINNET_FORK_BLOCK,
} from "@morpho-org/test";
import { createViemTest } from "@morpho-org/test/vitest";
import { type Address, parseUnits } from "viem";
import { mainnet } from "viem/chains";
import { beforeAll, describe, expect, vi } from "vitest";
import { zeroExSettlerRegistryAbi } from "../../../src/abis.js";
import {
  computeCloseInterestBuffer,
  LeverageCloseWithoutDebtError,
  LeverageOraclePriceUnavailableError,
  morphoViemExtension,
  type ZeroExExactOutputQuote,
} from "../../../src/index.js";
import { CbbtcUsdcBlue } from "../../fixtures/blue.js";
import { encodeZeroExSwapData } from "../../fixtures/zeroExQuote.js";
import { borrow, supplyCollateral } from "../../helpers/blue.js";
import { registerTestZeroExLeverageBundle } from "../../helpers/leverage.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const userAddress: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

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

beforeAll(() => {
  registerTestZeroExLeverageBundle(mainnet.id);
});

describe("MorphoBlue.close on forks", () => {
  mainnetTest(
    "mainnet: refuses a Close of a collateral-only position with LeverageCloseWithoutDebtError while the market oracle reverts, before any price check",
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

      expect(() =>
        market.close({
          userAddress,
          leverageData,
          slippage: 0n,
          now: head.timestamp,
        }),
      ).toThrow(LeverageCloseWithoutDebtError);
    },
  );

  mainnetTest(
    "mainnet: refuses a Close of a debt-bearing position while the market oracle reverts",
    async ({ client }) => {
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
        borrowAmount: parseUnits("10000", 6),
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
      expect(leverageData.position.borrowAssets).toBeGreaterThan(0n);
      // The SDK no longer reads the 0x registry; the test takes the fork's taker Settler from it directly.
      const settler = await client.readContract({
        address: ZERO_EX_SETTLER_REGISTRY_ADDRESS,
        abi: zeroExSettlerRegistryAbi,
        functionName: "ownerOf",
        args: [ZERO_EX_TAKER_SUBMITTED_SETTLER_FEATURE],
        blockNumber: head.number,
      });

      const slippage = 5_000_000_000_000_000n;
      const buyAmount =
        leverageData.position.borrowAssets +
        computeCloseInterestBuffer(leverageData);
      // 0.1005 cbBTC for the ~10,000 USDC debt: 0.5% above 100,000 USDC per cbBTC.
      const maxSellAmount = 10_050_000n;
      const quote: ZeroExExactOutputQuote = {
        chainId: mainnet.id,
        taker: leverageData.bundle,
        txOrigin: userAddress,
        slippage,
        sellToken: CbbtcUsdcBlue.collateralToken,
        buyToken: CbbtcUsdcBlue.loanToken,
        blockNumber: head.number,
        zid: "0x0123456789abcdef01234567",
        mode: "exactOutput",
        buyAmount,
        maxSellAmount,
        estimatedNetSellAmount: 10_000_000n,
        transaction: {
          to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
          value: 0n,
          data: encodeZeroExSwapData({
            operator: settler,
            token: CbbtcUsdcBlue.collateralToken,
            amount: maxSellAmount,
            target: settler,
            recipient: leverageData.bundle,
            buyToken: CbbtcUsdcBlue.loanToken,
            minAmountOut: buyAmount,
          }),
        },
      };

      expect(() =>
        market.close({
          userAddress,
          leverageData,
          quote,
          slippage,
          now: head.timestamp,
        }),
      ).toThrow(LeverageOraclePriceUnavailableError);
    },
  );
});
