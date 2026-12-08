import { readFileSync } from "node:fs";
import {
  blueClose,
  blueDelever,
  blueLever,
  computeCloseInterestBuffer,
  LEVERAGE_DEADLINE_WINDOW,
  type ZeroExExactInputQuote,
  type ZeroExExactOutputQuote,
} from "@morpho-org/morpho-sdk";
import {
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
  zeroExSettlerAbi,
} from "@morpho-org/morpho-sdk/abis";
import {
  AccrualPosition,
  MarketParams,
} from "@morpho-org/morpho-sdk/blue/entities";
import {
  addressesRegistry,
  getChainAddresses,
  registerCustomAddresses,
} from "@morpho-org/morpho-ts";
import {
  type Address,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  type Hex,
  hexToBigInt,
  sliceHex,
  zeroAddress,
} from "viem";
import { describe, expect, test } from "vitest";
import { CalldataAmountError, verifyCalldata } from "./index.js";
import { sdkCall } from "./test/sdkCall.js";
import type { CalldataCall, CalldataIntent } from "./types.js";

/**
 * Real Base 0x allowance-holder quotes recorded for morpho-sdk's leverage round trips, read from morpho-sdk's
 * fixtures so both packages replay the same bytes. Each names the recording's substitute bundle as taker and
 * recipient and its substitute user as txOrigin.
 */
interface RecordedQuote {
  readonly blockNumber: string;
  readonly zid: Hex;
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly sellAmount?: string;
  readonly maxSellAmount?: string;
  readonly estimatedNetSellAmount?: string;
  readonly buyAmount: string;
  readonly minBuyAmount?: string;
  readonly transaction: { readonly to: Address; readonly data: Hex };
}

const readRecorded = (name: string): RecordedQuote =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../morpho-sdk/test/fixtures/zeroExRecordedQuotes/${name}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );

const chainId = 8453;
const bundle = getAddress("0x1111111111111111111111111111111111111111");
const user = getAddress("0x2222222222222222222222222222222222222222");
const slippage = 5_000_000_000_000_000n;
const wNative = getChainAddresses(chainId).wNative as Address;
const usdc = getAddress("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
const wstEth = getAddress("0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452");

registerCustomAddresses({
  addresses: {
    [chainId]: {
      bundles: {
        ...addressesRegistry[chainId].bundles,
        zeroExLeverageBundlesV1: bundle,
      },
    },
  },
});

/** Base WETH to wstETH exact output: buys 10 wstETH with at most about 12.57 WETH. */
const leverQuote = readRecorded("b-wsteth-weth-out");
/** Base WETH to USDC small exact input: sells 0.001 WETH for at least about 1.65 USDC. */
const deleverQuote = readRecorded("b-weth-usdc-in-small");
/** Base WETH to USDC exact output: buys exactly 100 USDC with at most about 0.0605 WETH. */
const closeQuote = readRecorded("b-weth-usdc-close-out");

/** wstETH/WETH, the pair the recorded Lever route buys. */
const wstEthMarket = new MarketParams({
  loanToken: wNative,
  collateralToken: wstEth,
  oracle: "0x0000000000000000000000000000000000000001",
  irm: zeroAddress,
  lltv: 945_000_000_000_000_000n,
});
/** WETH/USDC, the pair the recorded Delever and Close routes sell. */
const wethMarket = new MarketParams({
  loanToken: usdc,
  collateralToken: wNative,
  oracle: "0x0000000000000000000000000000000000000001",
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
});
const prices = {
  [wstEthMarket.id]: 1_249_883_583_293_958_828_800_000_000_000_000_000n,
  [wethMarket.id]: 1_655_000_000_000_000_000_000_000_000n,
};

/** The deadline 0x wrote into a recorded quote: the permit deadline of its first Settler action. */
function recordedDeadline({ transaction }: RecordedQuote): bigint {
  const [, , , , settlerData] = decodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    data: transaction.data,
  }).args;
  const [, actions] = decodeFunctionData({
    abi: zeroExSettlerAbi,
    data: settlerData,
  }).args;
  return hexToBigInt(sliceHex(actions[0] as Hex, 4 + 4 * 32, 4 + 5 * 32));
}

/** Leverage data read one deadline window before the quote's deadline, so the SDK signs the quote's deadline. */
function leverageData({
  quote,
  marketParams,
  collateral,
  debt,
}: {
  quote: RecordedQuote;
  marketParams: MarketParams;
  collateral: bigint;
  debt: bigint;
}) {
  const timestamp = recordedDeadline(quote) - LEVERAGE_DEADLINE_WINDOW;
  const totalBorrowAssets = debt + 10n ** 24n;
  const totalSupplyAssets = 2n * totalBorrowAssets;
  return {
    chainId,
    block: { number: BigInt(quote.blockNumber), timestamp },
    borrowRate: 0n,
    position: new AccrualPosition(
      { user, supplyShares: 0n, borrowShares: debt * 1_000_000n, collateral },
      {
        params: marketParams,
        totalSupplyAssets,
        totalSupplyShares: totalSupplyAssets * 1_000_000n,
        totalBorrowAssets,
        totalBorrowShares: totalBorrowAssets * 1_000_000n,
        lastUpdate: timestamp,
        fee: 0n,
        price: prices[marketParams.id] as bigint,
      },
    ),
    reallocationData: {
      publicAllocatorConfigs: {},
      activeAdapters: {},
      marketPublicAllocatorConfigs: {},
    },
  };
}

const quoteBase = (quote: RecordedQuote) => ({
  chainId,
  taker: bundle,
  txOrigin: user,
  slippage,
  blockNumber: BigInt(quote.blockNumber),
  zid: quote.zid,
  sellToken: getAddress(quote.sellToken),
  buyToken: getAddress(quote.buyToken),
  transaction: {
    to: getAddress(quote.transaction.to),
    data: quote.transaction.data,
    value: 0n,
  },
});

const exactOutput = (quote: RecordedQuote): ZeroExExactOutputQuote => ({
  ...quoteBase(quote),
  mode: "exactOutput",
  buyAmount: BigInt(quote.buyAmount),
  maxSellAmount: BigInt(quote.maxSellAmount as string),
  estimatedNetSellAmount: BigInt(quote.estimatedNetSellAmount as string),
});

const exactInput = (quote: RecordedQuote): ZeroExExactInputQuote => ({
  ...quoteBase(quote),
  mode: "exactInput",
  sellAmount: BigInt(quote.sellAmount as string),
  buyAmount: BigInt(quote.buyAmount),
  minBuyAmount: BigInt(quote.minBuyAmount as string),
});

const intentBase = {
  chain_id: chainId,
  account: user,
  max_fee_bps: 0,
} as const;

const collateralAssets = 5n * 10n ** 18n;
const loanAssets = 10n ** 18n;

function leverCall(nativeAmount?: bigint): CalldataCall {
  return sdkCall(
    blueLever({
      market: { chainId, marketParams: wstEthMarket },
      args: {
        userAddress: user,
        leverageData: leverageData({
          quote: leverQuote,
          marketParams: wstEthMarket,
          collateral: 0n,
          debt: 0n,
        }),
        quote: exactOutput(leverQuote),
        slippage,
        collateralAssets,
        loanAssets,
        ...(nativeAmount == null ? {} : { nativeAmount }),
      },
    }),
  );
}

const leverIntent = {
  ...intentBase,
  action: "blue.lever",
  market: wstEthMarket.id,
  deadline: recordedDeadline(leverQuote).toString(),
  collateral_assets: collateralAssets.toString(),
  loan_assets: loanAssets.toString(),
  min_collateral_to_buy: leverQuote.buyAmount,
  max_borrow_assets: (
    BigInt(leverQuote.maxSellAmount as string) - loanAssets
  ).toString(),
} as const satisfies CalldataIntent;

function deleverCall(): CalldataCall {
  return sdkCall(
    blueDelever({
      market: { chainId, marketParams: wethMarket },
      args: {
        userAddress: user,
        leverageData: leverageData({
          quote: deleverQuote,
          marketParams: wethMarket,
          collateral: 10n ** 18n,
          debt: 100_000_000n,
        }),
        quote: exactInput(deleverQuote),
        slippage,
      },
    }),
  );
}

const deleverIntent = {
  ...intentBase,
  action: "blue.delever",
  market: wethMarket.id,
  deadline: recordedDeadline(deleverQuote).toString(),
  max_collateral_to_sell: deleverQuote.sellAmount as string,
  min_repay_assets: deleverQuote.minBuyAmount as string,
  // The SDK caps the LTV at the position's accrued LTV, which the API computes the same way.
  max_ltv: (
    decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: deleverCall().data,
    }).args[4] as bigint
  ).toString(),
} as const satisfies CalldataIntent;

/** Leverage data whose debt plus the Close interest buffer is exactly the 100 USDC the recorded quote buys. */
function closableLeverageData() {
  const target = BigInt(closeQuote.buyAmount);
  let debt = target;
  for (let attempt = 0; attempt < 8; attempt++) {
    const data = leverageData({
      quote: closeQuote,
      marketParams: wethMarket,
      collateral: 10n ** 18n,
      debt,
    });
    const gap =
      target - data.position.borrowAssets - computeCloseInterestBuffer(data);
    if (gap === 0n) {
      return data;
    }
    debt += gap;
  }
  throw new Error(
    "debt plus the Close interest buffer never matched the quote",
  );
}

function closeCall(): CalldataCall {
  return sdkCall(
    blueClose({
      market: { chainId, marketParams: wethMarket },
      args: {
        userAddress: user,
        leverageData: closableLeverageData(),
        quote: exactOutput(closeQuote),
        slippage,
      },
    }),
  );
}

const closeIntent = {
  ...intentBase,
  action: "blue.close",
  market: wethMarket.id,
  deadline: recordedDeadline(closeQuote).toString(),
  max_collateral_in: closeQuote.maxSellAmount as string,
  min_loan_out: closeQuote.buyAmount,
} as const satisfies CalldataIntent;

/** The recorded exact-output route as a Delever: buys exactly 100 USDC of a 200 USDC debt. */
function deleverExactOutputCall(): CalldataCall {
  return sdkCall(
    blueDelever({
      market: { chainId, marketParams: wethMarket },
      args: {
        userAddress: user,
        leverageData: leverageData({
          quote: closeQuote,
          marketParams: wethMarket,
          collateral: 10n ** 18n,
          debt: 200_000_000n,
        }),
        quote: exactOutput(closeQuote),
        slippage,
      },
    }),
  );
}

const deleverExactOutputIntent = {
  ...intentBase,
  action: "blue.delever",
  market: wethMarket.id,
  deadline: recordedDeadline(closeQuote).toString(),
  max_collateral_to_sell: closeQuote.maxSellAmount as string,
  min_repay_assets: closeQuote.buyAmount,
  max_ltv: (
    decodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      data: deleverExactOutputCall().data,
    }).args[4] as bigint
  ).toString(),
} as const satisfies CalldataIntent;

/** Re-encodes a leverage call with its swapData's AllowanceHolder amount lowered by one. */
function withLowerAllowance(call: CalldataCall): CalldataCall {
  const { functionName, args } = decodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    data: call.data,
  });
  const swapIndex = functionName === "zeroExLeverageBundlesV1Lever" ? 5 : 3;
  const [operator, token, amount, target, settlerData] = decodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    data: args[swapIndex] as Hex,
  }).args;
  const next = [...(args as readonly unknown[])];
  next[swapIndex] = encodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    functionName: "exec",
    args: [operator, token, amount - 1n, target, settlerData],
  });
  return {
    ...call,
    data: encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName,
      args: next as never,
    }),
  };
}

describe("recorded 0x routes", () => {
  test("default: accepts an SDK-built Lever over the recorded WETH to wstETH route", () => {
    expect(verifyCalldata(leverIntent, [leverCall()])).toHaveLength(1);
  });

  test("behavior: accepts the same Lever funding its WETH pull with native ETH", () => {
    const call = leverCall(loanAssets);
    expect(call.value).toBe(loanAssets.toString());
    expect(
      verifyCalldata(
        {
          ...leverIntent,
          funding: { type: "native", max_native_assets: loanAssets.toString() },
        },
        [call],
      ),
    ).toHaveLength(1);
  });

  test("default: accepts an SDK-built Delever over the recorded WETH to USDC route", () => {
    expect(verifyCalldata(deleverIntent, [deleverCall()])).toHaveLength(1);
  });

  test("default: accepts an SDK-built exact-output Delever over the recorded exact-output WETH to USDC route", () => {
    expect(
      verifyCalldata(deleverExactOutputIntent, [deleverExactOutputCall()]),
    ).toHaveLength(1);
  });

  test("default: accepts an SDK-built Close over the recorded exact-output WETH to USDC route", () => {
    expect(verifyCalldata(closeIntent, [closeCall()])).toHaveLength(1);
  });

  test.each([
    { name: "Lever", intent: leverIntent, build: leverCall },
    { name: "Delever", intent: deleverIntent, build: deleverCall },
    {
      name: "exact-output Delever",
      intent: deleverExactOutputIntent,
      build: deleverExactOutputCall,
    },
    { name: "Close", intent: closeIntent, build: closeCall },
  ] as const)(
    "error: refuses a $name whose route pulls another amount than it signs",
    ({ intent, build }) => {
      expect(() =>
        verifyCalldata(intent, [withLowerAllowance(build())]),
      ).toThrow(expect.objectContaining({ constructor: CalldataAmountError }));
    },
  );
});
