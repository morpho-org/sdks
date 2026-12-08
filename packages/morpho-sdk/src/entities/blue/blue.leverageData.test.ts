import { MarketParams } from "@morpho-org/blue-sdk";
import { markets } from "@morpho-org/morpho-test";
import { createMockClient } from "@morpho-org/test/mock";
import { type Address, toHex, zeroAddress } from "viem";
import { abstract, arbitrum, mainnet, polygon } from "viem/chains";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { registerTestZeroExLeverageBundle } from "../../../test/helpers/leverage.js";
import { morphoViemExtension } from "../../client/index.js";
import {
  ChainIdMismatchError,
  LeverageUnsupportedChainError,
} from "../../types/index.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const userAddress: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const blockNumber = 21_000_000n;
const marketParams = markets[mainnet.id].usdc_wbtc;
const otherMarketParams = new MarketParams({
  loanToken: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
  collateralToken: "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619",
  oracle: "0x1111111111111111111111111111111111111111",
  irm: "0x2222222222222222222222222222222222222222",
  lltv: 860_000_000_000_000_000n,
});

beforeAll(() => {
  registerTestZeroExLeverageBundle(mainnet.id);
});

describe("MorphoBlue.getLeverageData", () => {
  test("error: LeverageUnsupportedChainError (noBundle) before any RPC request", async () => {
    const handle = createMockClient(polygon);
    const market = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(otherMarketParams, polygon.id);

    const error = await market
      .getLeverageData({ userAddress })
      .catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(LeverageUnsupportedChainError);
    expect(error).toMatchObject({ chainId: polygon.id, reason: "noBundle" });
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: LeverageUnsupportedChainError (noAllowanceHolder) on a chain where 0x deploys AllowanceHolder elsewhere", async () => {
    const handle = createMockClient(abstract);
    const market = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(otherMarketParams, abstract.id);

    const error = await market
      .getLeverageData({ userAddress })
      .catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(LeverageUnsupportedChainError);
    expect(error).toMatchObject({
      chainId: abstract.id,
      reason: "noAllowanceHolder",
    });
    expect(handle.request).not.toHaveBeenCalled();
  });

  test("error: ChainIdMismatchError when the RPC serves another chain, before any state read", async () => {
    const handle = createMockClient(mainnet);
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_chainId") {
        return toHex(arbitrum.id);
      }
      throw new Error(`unexpected RPC ${call.method}`);
    });
    const market = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(marketParams, mainnet.id);

    const error = await market
      .getLeverageData({ userAddress, blockNumber })
      .catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(ChainIdMismatchError);
    expect(handle.request.mock.calls.map(([call]) => call.method)).toEqual([
      "eth_chainId",
    ]);
  });

  test("error: LeverageUnsupportedChainError (noAllowanceHolder) when AllowanceHolder has no code at the block", async () => {
    const handle = createMockClient(mainnet);
    const base = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_getBlockByNumber") {
        return {
          number: toHex(blockNumber),
          timestamp: toHex(1_750_000_000n),
          hash: `0x${"11".repeat(32)}`,
          parentHash: `0x${"22".repeat(32)}`,
          transactions: [],
          uncles: [],
          logsBloom: `0x${"00".repeat(256)}`,
          miner: zeroAddress,
          gasLimit: "0x1",
          gasUsed: "0x0",
          baseFeePerGas: "0x1",
          difficulty: "0x0",
          extraData: "0x",
          size: "0x1",
          stateRoot: `0x${"33".repeat(32)}`,
          receiptsRoot: `0x${"44".repeat(32)}`,
          transactionsRoot: `0x${"55".repeat(32)}`,
          sha3Uncles: `0x${"66".repeat(32)}`,
          nonce: "0x0000000000000000",
          mixHash: `0x${"77".repeat(32)}`,
        };
      }
      if (call.method === "eth_getCode") {
        return "0x";
      }
      return base(call);
    });
    const market = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(marketParams, mainnet.id);

    const error = await market
      .getLeverageData({ userAddress, blockNumber })
      .catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(LeverageUnsupportedChainError);
    expect(error).toMatchObject({
      chainId: mainnet.id,
      reason: "noAllowanceHolder",
    });
    const getCode = handle.request.mock.calls
      .map(([call]) => call)
      .find((call) => call.method === "eth_getCode");
    expect(getCode?.params).toEqual([expect.any(String), toHex(blockNumber)]);
  });
});
