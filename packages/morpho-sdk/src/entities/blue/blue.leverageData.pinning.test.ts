import {
  AccrualPosition,
  Market,
  MarketParams,
  MathLib,
  ORACLE_PRICE_SCALE,
  Position,
} from "@morpho-org/blue-sdk";
import { markets } from "@morpho-org/morpho-test";
import { ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from "@morpho-org/morpho-ts";
import { createMockClient, mockRead } from "@morpho-org/test/mock";
import { type Address, erc20Abi, type Hash, toHex, zeroAddress } from "viem";
import { mainnet } from "viem/chains";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { registerTestZeroExLeverageBundle } from "../../../test/helpers/leverage.js";
import { morphoViemExtension } from "../../client/index.js";
import {
  UnknownBlueMarketParamsError,
  UnsupportedBlueMarketIrmError,
} from "../../errors.js";
import {
  computeDeleverLimits,
  leverageDeadline,
} from "../../helpers/leverage/limits.js";
import { getExecutionMaxLtv } from "../../helpers/ltv.js";

// Tests of the shipped-bundle path treat their fixture bundle as shipped; see shipZeroExLeverageBundle.
vi.mock("@morpho-org/morpho-ts", async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } = await import(
    "../../../test/helpers/shippedZeroExLeverageBundle.js"
  );
  return withShippedZeroExLeverageBundles(await importOriginal());
});

const fetchers = vi.hoisted(() => ({
  fetchAccrualPosition: vi.fn(),
  fetchMarket: vi.fn(),
  fetchAccrualVaultV2: vi.fn(),
  fetchVaultV2BluePublicAllocatorData: vi.fn(),
}));

vi.mock("@morpho-org/blue-sdk-viem", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@morpho-org/blue-sdk-viem")>()),
  ...fetchers,
}));

const userAddress: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const vaultAddress: Address = "0x00000000000000000000000000000000000000A2";
const adapterAddress: Address = "0x00000000000000000000000000000000000000A3";
const adapterMarketCapId: Hash = `0x${"ab".repeat(32)}`;
const absoluteCap = 1_000_000n;
const penalty = 5_000_000_000_000_000n;
const blockNumber = 21_000_000n;
const timestamp = 1_750_000_000n;
const marketParams = markets[mainnet.id].usdc_wbtc;

beforeAll(() => {
  registerTestZeroExLeverageBundle(mainnet.id);
});

const setUpClient = (price: bigint | undefined) => {
  const market = new Market({
    params: marketParams,
    totalSupplyAssets: 1_000_000n,
    totalBorrowAssets: 500_000n,
    totalSupplyShares: 1_000_000_000_000n,
    totalBorrowShares: 500_000_000_000n,
    lastUpdate: timestamp - 60n,
    fee: 0n,
    price,
    rateAtTarget: 1_268_391_679n,
  });
  fetchers.fetchAccrualPosition.mockResolvedValue(
    new AccrualPosition(
      new Position({
        user: userAddress,
        marketId: marketParams.id,
        supplyShares: 0n,
        borrowShares: 0n,
        collateral: 0n,
      }),
      market,
    ),
  );
  fetchers.fetchMarket.mockResolvedValue(market);
  fetchers.fetchAccrualVaultV2.mockResolvedValue({
    address: vaultAddress,
    accrualAdapters: [],
  });
  fetchers.fetchVaultV2BluePublicAllocatorData.mockResolvedValue({
    allocations: {},
    publicAllocatorConfig: {
      vault: vaultAddress,
      canPullFromIdle: true,
      penalty,
    },
    activeAdapters: [adapterAddress],
    marketPublicAllocatorConfigs: {
      [adapterMarketCapId]: {
        vault: vaultAddress,
        adapter: adapterAddress,
        adapterMarketCapId,
        absoluteCap,
        canPullFromMarket: true,
      },
    },
  });

  const handle = createMockClient(mainnet);
  const base = handle.request.getMockImplementation()!;
  handle.request.mockImplementation(async (call) => {
    if (call.method === "eth_getBlockByNumber") {
      return {
        number: toHex(blockNumber),
        timestamp: toHex(timestamp),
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
    return base(call);
  });
  mockRead(handle, {
    address: marketParams.loanToken,
    abi: erc20Abi,
    functionName: "balanceOf",
    result: 123n,
  });
  return handle;
};

const readLeverageData = (
  handle: ReturnType<typeof setUpClient>,
  pinned: {
    readonly blockNumber?: bigint;
    readonly vaultAddresses?: Iterable<Address>;
  } = { blockNumber },
) =>
  handle.client
    .extend(morphoViemExtension())
    .morpho.blue(marketParams, mainnet.id)
    .getLeverageData({
      userAddress,
      vaultAddresses: [vaultAddress],
      ...pinned,
    });

describe.sequential("MorphoBlue.getLeverageData block pinning", () => {
  test("behavior: every read targets the requested block, not the head", async () => {
    const handle = setUpClient(10n ** 36n);

    const leverageData = await readLeverageData(handle);

    expect(leverageData.block).toEqual({ number: blockNumber, timestamp });
    expect(
      leverageData.reallocationData.blueBalances[marketParams.loanToken],
    ).toBe(123n);
    expect(
      leverageData.reallocationData.getPublicAllocatorConfig(vaultAddress),
    ).toMatchObject({ canPullFromIdle: true, penalty });
    expect([
      ...leverageData.reallocationData.getActiveAdapters(vaultAddress),
    ]).toEqual([adapterAddress]);
    expect(
      leverageData.reallocationData.getMarketPublicAllocatorConfig(
        vaultAddress,
        adapterMarketCapId,
      ),
    ).toMatchObject({ adapter: adapterAddress, absoluteCap });
    const calls = handle.request.mock.calls.map(([call]) => call);
    const stateReads = calls.filter(
      ({ method }) => method === "eth_call" || method === "eth_getCode",
    );
    expect(stateReads.map(({ method }) => method).sort()).toEqual([
      "eth_call",
      "eth_getCode",
    ]);
    for (const { params } of stateReads) {
      expect((params as readonly unknown[])[1]).toBe(toHex(blockNumber));
    }
    expect(
      calls.find(({ method }) => method === "eth_getCode")?.params,
    ).toEqual([ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, toHex(blockNumber)]);
    expect(
      calls.find(({ method }) => method === "eth_getBlockByNumber")?.params,
    ).toEqual([toHex(blockNumber), false]);
    for (const fetcher of Object.values(fetchers)) {
      expect(fetcher).toHaveBeenCalled();
      for (const args of fetcher.mock.calls) {
        expect(args.at(-1)).toMatchObject({ blockNumber });
      }
    }
  });

  test("behavior: on a market last updated a day before the block, the position comes back as stored and a Delever accrues its debt once to the deadline", async () => {
    const handle = setUpClient(10n ** 39n);
    const stale = new Market({
      params: marketParams,
      totalSupplyAssets: 10n ** 13n,
      totalBorrowAssets: 5n * 10n ** 12n,
      totalSupplyShares: 10n ** 19n,
      totalBorrowShares: 5n * 10n ** 18n,
      lastUpdate: timestamp - 86_400n,
      fee: 0n,
      price: 10n ** 39n,
      rateAtTarget: 1_268_391_679n,
    });
    const stored = new AccrualPosition(
      new Position({
        user: userAddress,
        marketId: marketParams.id,
        supplyShares: 0n,
        borrowShares: 5n * 10n ** 16n,
        collateral: 10n ** 8n,
      }),
      stale,
    );
    fetchers.fetchMarket.mockResolvedValue(stale);
    fetchers.fetchAccrualPosition.mockResolvedValue(stored);

    const leverageData = await readLeverageData(handle);

    expect(leverageData.market.lastUpdate).toBe(timestamp - 86_400n);
    expect(leverageData.position.borrowAssets).toBe(stored.borrowAssets);
    expect(leverageData.borrowRate).toBe(
      stale.accrueInterest(timestamp).getEndBorrowRate(timestamp),
    );
    const deadline = leverageDeadline(leverageData);
    const once = stored.accrueInterest(deadline).borrowAssets;
    const twice = stored
      .accrueInterest(timestamp)
      .accrueInterest(deadline).borrowAssets;
    expect(twice).toBeLessThan(once);
    const collateralValueOf = (collateral: bigint) =>
      MathLib.mulDivDown(collateral, 10n ** 39n, ORACLE_PRICE_SCALE);
    expect(
      computeDeleverLimits({
        quote: {
          mode: "exactInput",
          sellAmount: 10n ** 7n,
          buyAmount: 10_000_000_000n,
          minBuyAmount: 9_950_000_000n,
        },
        slippage: 5_000_000_000_000_000n,
        leverageData,
      }).maxLtv,
    ).toBe(
      getExecutionMaxLtv({
        ltv: MathLib.wDivUp(
          once - 9_950_000_000n,
          collateralValueOf(9n * 10n ** 7n),
        ),
        cap: MathLib.wDivUp(once, collateralValueOf(10n ** 8n)),
      }),
    );
  });

  test("behavior: accepts the vault allowlist as any iterable", async () => {
    const leverageData = await readLeverageData(setUpClient(10n ** 36n), {
      blockNumber,
      vaultAddresses: new Set([vaultAddress]),
    });

    expect(
      leverageData.reallocationData.getPublicAllocatorConfig(vaultAddress),
    ).toMatchObject({ canPullFromIdle: true, penalty });
  });

  test("behavior: an allowlist iterator that throws rejects before any read starts", async () => {
    const handle = setUpClient(10n ** 36n);
    const failure = new Error("iterator failed");
    const vaultAddresses: Iterable<Address> = {
      [Symbol.iterator]: () => ({
        next: () => {
          throw failure;
        },
      }),
    };

    await expect(
      readLeverageData(handle, { blockNumber, vaultAddresses }),
    ).rejects.toBe(failure);
    expect(
      handle.request.mock.calls
        .map(([call]) => call.method)
        .filter((method) => method !== "eth_chainId"),
    ).toEqual([]);
  });

  test("behavior: without a blockNumber, every read targets the block the header read returned", async () => {
    for (const fetcher of Object.values(fetchers)) {
      fetcher.mockClear();
    }
    const handle = setUpClient(10n ** 36n);

    const leverageData = await readLeverageData(handle, {});

    expect(leverageData.block).toEqual({ number: blockNumber, timestamp });
    const calls = handle.request.mock.calls.map(([call]) => call);
    expect(
      calls.find(({ method }) => method === "eth_getBlockByNumber")?.params,
    ).toEqual(["latest", false]);
    const stateReads = calls.filter(
      ({ method }) => method === "eth_call" || method === "eth_getCode",
    );
    expect(stateReads).toHaveLength(2);
    for (const { params } of stateReads) {
      expect((params as readonly unknown[])[1]).toBe(toHex(blockNumber));
    }
    for (const fetcher of Object.values(fetchers)) {
      expect(fetcher).toHaveBeenCalled();
      for (const args of fetcher.mock.calls) {
        expect(args.at(-1)).toMatchObject({ blockNumber });
      }
    }
  });

  test("error: UnknownBlueMarketParamsError when the market does not exist at the selected block", async () => {
    const handle = setUpClient(1n);
    const empty = new MarketParams({
      loanToken: zeroAddress,
      collateralToken: zeroAddress,
      oracle: zeroAddress,
      irm: zeroAddress,
      lltv: 0n,
    });
    fetchers.fetchAccrualPosition.mockResolvedValue(
      new AccrualPosition(
        new Position({
          user: userAddress,
          marketId: empty.id,
          supplyShares: 0n,
          borrowShares: 0n,
          collateral: 0n,
        }),
        new Market({
          params: empty,
          totalSupplyAssets: 0n,
          totalBorrowAssets: 0n,
          totalSupplyShares: 0n,
          totalBorrowShares: 0n,
          lastUpdate: 0n,
          fee: 0n,
        }),
      ),
    );
    // The sibling reads fail too, as they can for a market absent at the block.
    const reads = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      if (
        call.method === "eth_call" &&
        JSON.stringify(call.params).includes("0x70a08231")
      ) {
        throw new Error("balanceOf reverted");
      }
      return reads(call);
    });
    fetchers.fetchVaultV2BluePublicAllocatorData.mockRejectedValue(
      new Error("vault not configured"),
    );

    await expect(readLeverageData(handle)).rejects.toBeInstanceOf(
      UnknownBlueMarketParamsError,
    );
    // An entity built from the zero tuple itself has the placeholder's id, and is refused the same way.
    await expect(
      handle.client
        .extend(morphoViemExtension())
        .morpho.blue(empty, mainnet.id)
        .getLeverageData({ userAddress, blockNumber }),
    ).rejects.toBeInstanceOf(UnknownBlueMarketParamsError);
  });

  test("error: UnsupportedBlueMarketIrmError when the market's IRM is neither zero nor one the SDK computes, even without debt", async () => {
    const handle = setUpClient(10n ** 36n);
    const market = new Market({
      params: marketParams,
      totalSupplyAssets: 1_000_000n,
      totalBorrowAssets: 0n,
      totalSupplyShares: 1_000_000_000_000n,
      totalBorrowShares: 0n,
      lastUpdate: timestamp - 60n,
      fee: 0n,
      price: 10n ** 36n,
      rateAtTarget: undefined,
    });
    fetchers.fetchAccrualPosition.mockResolvedValue(
      new AccrualPosition(
        new Position({
          user: userAddress,
          marketId: marketParams.id,
          supplyShares: 0n,
          borrowShares: 0n,
          collateral: 0n,
        }),
        market,
      ),
    );
    fetchers.fetchMarket.mockResolvedValue(market);

    expect(marketParams.irm).not.toBe(zeroAddress);
    await expect(readLeverageData(handle)).rejects.toBeInstanceOf(
      UnsupportedBlueMarketIrmError,
    );
  });

  test("behavior: returns the leverage data without an oracle price when the oracle is unavailable, so a Close without debt can still exit", async () => {
    const leverageData = await readLeverageData(setUpClient(undefined));

    expect(leverageData.position.market.price).toBeUndefined();
  });
});

const setMarket = (overrides: {
  readonly fee?: bigint;
  readonly lastUpdate?: bigint;
  readonly borrowAssets: bigint;
}) => {
  const market = new Market({
    params: marketParams,
    totalSupplyAssets: 1_000_000n,
    totalBorrowAssets: overrides.borrowAssets,
    totalSupplyShares: 1_000_000_000_000n,
    totalBorrowShares: overrides.borrowAssets * 1_000_000n,
    lastUpdate: overrides.lastUpdate ?? timestamp - 60n,
    fee: overrides.fee ?? 0n,
    price: 10n ** 36n,
    rateAtTarget: 1_268_391_679n,
  });
  fetchers.fetchAccrualPosition.mockResolvedValue(
    new AccrualPosition(
      new Position({
        user: userAddress,
        marketId: marketParams.id,
        supplyShares: 0n,
        borrowShares: 0n,
        collateral: 0n,
      }),
      market,
    ),
  );
  fetchers.fetchMarket.mockResolvedValue(market);
  return market;
};

describe.sequential("MorphoBlue.getLeverageData inputs and market states", () => {
  test("behavior: a vault repeated in the allowlist, in any casing, is read once", async () => {
    const handle = setUpClient(10n ** 36n);
    fetchers.fetchAccrualVaultV2.mockClear();

    await readLeverageData(handle, {
      blockNumber,
      vaultAddresses: [
        vaultAddress,
        vaultAddress.toLowerCase() as Address,
        vaultAddress,
      ],
    });

    expect(fetchers.fetchAccrualVaultV2).toHaveBeenCalledTimes(1);
  });

  test("behavior: a non-string vault entry is passed once to the reallocation read, which owns its refusal", async () => {
    const handle = setUpClient(10n ** 36n);
    const malformed = 42 as unknown as Address;
    fetchers.fetchAccrualVaultV2.mockClear();

    await readLeverageData(handle, {
      blockNumber,
      vaultAddresses: [vaultAddress, malformed, malformed],
    });

    expect(
      fetchers.fetchAccrualVaultV2.mock.calls.map(([vault]) => vault),
    ).toEqual([vaultAddress, malformed]);
  });

  test("behavior: a market with a nonzero fee comes back as stored, with its fee and a positive borrow rate", async () => {
    const handle = setUpClient(10n ** 36n);
    const fee = MathLib.WAD / 10n;
    const market = setMarket({ fee, borrowAssets: 500_000n });

    const leverageData = await readLeverageData(handle);

    expect(leverageData.market.fee).toBe(fee);
    expect(leverageData.market.totalBorrowAssets).toBe(
      market.totalBorrowAssets,
    );
    expect(leverageData.market.lastUpdate).toBe(market.lastUpdate);
    expect(leverageData.borrowRate).toBeGreaterThan(0n);
  });

  test("behavior: a market created in the read block, with no borrow, returns its stored state and the zero-utilization rate", async () => {
    const handle = setUpClient(10n ** 36n);
    setMarket({ lastUpdate: timestamp, borrowAssets: 0n });

    const leverageData = await readLeverageData(handle);

    expect(leverageData.market.lastUpdate).toBe(leverageData.block.timestamp);
    expect(leverageData.market.totalBorrowShares).toBe(0n);
    // At zero utilization the AdaptiveCurveIrm rate is a quarter of the rate at target.
    expect(leverageData.borrowRate).toBeGreaterThan(0n);
    expect(leverageData.borrowRate).toBeLessThanOrEqual(
      1_268_391_679n / 4n + 1n,
    );
  });

  test("error: a block number past the head rejects before any state read", async () => {
    const handle = setUpClient(10n ** 36n);
    const base = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) =>
      call.method === "eth_getBlockByNumber" ? null : base(call),
    );

    await expect(
      readLeverageData(handle, { blockNumber: blockNumber + 1_000n }),
    ).rejects.toMatchObject({ name: "BlockNotFoundError" });
    expect(
      handle.request.mock.calls
        .map(([call]) => call.method)
        .filter(
          (method) =>
            method !== "eth_chainId" && method !== "eth_getBlockByNumber",
        ),
    ).toEqual([]);
  });

  test("error: a node without the block's state (pruned block, non-archive RPC) rejects instead of returning leverage data", async () => {
    const handle = setUpClient(10n ** 36n);
    const base = handle.request.getMockImplementation()!;
    handle.request.mockImplementation(async (call) => {
      if (call.method === "eth_getCode") {
        throw new Error("missing trie node");
      }
      return base(call);
    });

    await expect(readLeverageData(handle)).rejects.toThrow("missing trie node");
  });
});

describe.sequential("[MOR-898] MorphoBlue.getLeverageData read failures", () => {
  test("error: a failed position read propagates instead of returning leverage data", async () => {
    const handle = setUpClient(1n);
    const cause = new Error("position read failed");
    fetchers.fetchAccrualPosition.mockRejectedValue(cause);

    await expect(readLeverageData(handle)).rejects.toBe(cause);
  });

  test("error: a failed public-allocator read propagates instead of returning leverage data without reallocation state", async () => {
    const handle = setUpClient(1n);
    const cause = new Error("allocator read failed");
    fetchers.fetchVaultV2BluePublicAllocatorData.mockRejectedValue(cause);

    await expect(readLeverageData(handle)).rejects.toBe(cause);
  });
});
