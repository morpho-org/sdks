import {
  blueClose,
  blueDelever,
  blueLever,
  type BlueClosePlanParams,
  type BlueDeleverPlanParams,
  type BlueLeverPlanParams,
  computeCloseInterestBuffer,
  type ZeroExExactInputQuote,
  type ZeroExExactOutputQuote,
} from '@morpho-org/morpho-sdk';
import { zeroExAllowanceHolderAbi, zeroExSettlerAbi } from '@morpho-org/morpho-sdk/abis';
import { ORACLE_PRICE_SCALE } from '@morpho-org/morpho-sdk/blue/constants';
import { AccrualPosition, MarketParams } from '@morpho-org/morpho-sdk/blue/entities';
import { VaultV2BlueReallocationData } from '@morpho-org/morpho-sdk/entities';
import {
  addressesRegistry,
  getChainAddresses,
  registerCustomAddresses,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
} from '@morpho-org/morpho-ts';
import {
  type Address,
  concatHex,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  pad,
  parseAbiParameters,
  toHex,
  zeroAddress,
} from 'viem';

import type { CalldataCall } from '../types.js';

import { sdkCall } from './sdkCall.js';

/** Base, where the fixtures register a ZeroExLeverageBundlesV1 when none ships. */
export const chainId = 8453;
export const user = getAddress('0x000000000000000000000000000000000000a11c');
const settler = getAddress('0x0000000000000000000000000000000000005E77');
export const usdc = getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
export const cbBtc = getAddress('0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf');
export const wNative = getChainAddresses(chainId).wNative as Address;
const timestamp = 1_800_000_000n;
/** Deadline every fixture signs: the leverage data block plus one hour. */
export const deadline = timestamp + 3_600n;
const slippage = 5_000_000_000_000_000n;

/** Registers the fixture bundle on Base unless the registry already ships one, and returns the bundle. */
function registerLeverageBundle(): Address {
  const shipped = getChainAddresses(chainId).bundles?.zeroExLeverageBundlesV1;
  if (shipped != null) {
    return shipped;
  }
  const bundle = getAddress('0x00000000000000000000000000000000000B0d1E');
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
  return bundle;
}

export const bundle = registerLeverageBundle();

/** cbBTC/USDC at 100,000 USDC per cbBTC. */
export const btcMarket = new MarketParams({
  loanToken: usdc,
  collateralToken: cbBtc,
  oracle: '0x0000000000000000000000000000000000000001',
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
});
/** WETH/USDC at 3,000 USDC per WETH: its collateral is Base's wNative. */
export const wethMarket = new MarketParams({
  ...btcMarket,
  collateralToken: wNative,
});
const prices = {
  [btcMarket.id]: (100_000n * 10n ** 6n * ORACLE_PRICE_SCALE) / 10n ** 8n,
  [wethMarket.id]: (3_000n * 10n ** 6n * ORACLE_PRICE_SCALE) / 10n ** 18n,
};

/** Settler TRANSFER_FROM: a permit action, whose permit deadline is word 4. */
const TRANSFER_FROM = '0xc1fb425e';
/** Settler BASIC: an AMM-style call to a pool. */
const BASIC = '0x38c9c147';

/** An AllowanceHolder exec through a permit pull then a BASIC transfer, as 0x routes an AMM swap. */
/** Integrator fee of a fixture swap: a WAD-scaled share of the swap input and the account it is paid to. */
export type SwapFee = { readonly pct: bigint; readonly recipient: Address };

/** A Settler `TRANSFER_FROM` pulling `amount` of `token` into the Settler, with its permit deadline. */
export function pullAction(params: {
  readonly operator?: Address;
  readonly token?: Address;
  readonly amount?: bigint;
  readonly deadline?: bigint;
}): Hex {
  return concatHex([
    TRANSFER_FROM,
    pad(params.operator ?? settler),
    pad(params.token ?? '0x'),
    pad(toHex(params.amount ?? 0n)),
    pad('0x'),
    pad(toHex(params.deadline ?? deadline)),
    pad('0x', { size: 384 - 5 * 32 }),
  ]);
}

/** A Settler `BASIC` action transferring `ppm` of the Settler's `token` balance to `to`. */
export function transferAction(params: {
  readonly token: Address;
  readonly to: Address;
  readonly ppm?: bigint;
  readonly offset?: bigint;
}): Hex {
  return concatHex([
    BASIC,
    encodeAbiParameters(
      parseAbiParameters(
        'address sellToken, uint256 ppm, address pool, uint256 offset, bytes data',
      ),
      [
        params.token,
        params.ppm ?? 1_000_000n,
        params.token,
        params.offset ?? 36n,
        encodeFunctionData({
          abi: erc20Abi,
          functionName: 'transfer',
          args: [params.to, 0n],
        }),
      ],
    ),
  ]);
}

export function encodeSwapData(params: {
  readonly token: Address;
  readonly amount: bigint;
  readonly buyToken: Address;
  readonly minAmountOut: bigint;
  readonly operator?: Address;
  readonly target?: Address;
  readonly recipient?: Address;
  readonly permitDeadline?: bigint;
  readonly actions?: readonly Hex[];
  /** Integrator fee paid right after the pull, as 0x encodes a sell-token fee. */
  readonly swapFee?: SwapFee;
}): Hex {
  const operator = params.operator ?? settler;
  const recipient = params.recipient ?? bundle;
  const { swapFee } = params;
  const actions = params.actions ?? [
    pullAction({
      operator,
      deadline: params.permitDeadline ?? deadline,
      // Without a fee the pull keeps the empty permit the no-fee fixtures were written with.
      ...(swapFee !== undefined && {
        token: params.token,
        amount: params.amount,
      }),
    }),
    ...(swapFee === undefined
      ? []
      : [
          transferAction({
            token: params.token,
            to: swapFee.recipient,
            ppm: swapFee.pct / 10n ** 12n,
          }),
        ]),
    transferAction({ token: params.token, to: recipient }),
  ];
  return encodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    functionName: 'exec',
    args: [
      operator,
      params.token,
      params.amount,
      params.target ?? operator,
      encodeFunctionData({
        abi: zeroExSettlerAbi,
        functionName: 'execute',
        args: [
          {
            recipient,
            buyToken: params.buyToken,
            minAmountOut: params.minAmountOut,
          },
          actions,
          pad('0xab', { size: 32 }),
        ],
      }),
    ],
  });
}

function leverageData(
  marketParams: MarketParams,
  { collateral, debt }: { collateral: bigint; debt: bigint },
) {
  const totalBorrowAssets = debt + 10n ** 12n;
  const totalSupplyAssets = 2n * totalBorrowAssets;
  return {
    chainId,
    block: { number: 38_123_456n, timestamp },
    borrowRate: 0n,
    position: new AccrualPosition(
      {
        user,
        supplyShares: 0n,
        borrowShares: debt * 1_000_000n,
        collateral,
      },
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

const quoteBase = {
  chainId,
  taker: bundle,
  txOrigin: user,
  slippage,
  blockNumber: 38_123_456n,
  zid: '0x0123456789abcdef01234567',
} as const;

function exactOutput({
  swapFee,
  ...params
}: {
  sellToken: Address;
  buyToken: Address;
  buyAmount: bigint;
  maxSellAmount: bigint;
  swapFee?: SwapFee;
}): ZeroExExactOutputQuote {
  return {
    ...quoteBase,
    ...params,
    ...(swapFee !== undefined && { swapFee }),
    mode: 'exactOutput',
    estimatedNetSellAmount: params.maxSellAmount,
    transaction: {
      to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      data: encodeSwapData({
        token: params.sellToken,
        amount: params.maxSellAmount,
        buyToken: params.buyToken,
        minAmountOut: params.buyAmount,
        swapFee,
      }),
      value: 0n,
    },
  };
}

/** An SDK-built Lever buying 0.01 cbBTC for at most 1,005 USDC on top of a 0.1 cbBTC deposit. */
export function leverCall(swapFee?: SwapFee): CalldataCall {
  const { account, marketParams, ...args } = leverPlanParams(swapFee);
  return sdkCall(
    blueLever({
      market: { chainId, marketParams },
      args: { ...args, userAddress: account },
    }),
  );
}

/** Plan inputs for the SDK-built Lever fixture. */
export function leverPlanParams(swapFee?: SwapFee): BlueLeverPlanParams {
  const data = leverageData(btcMarket, { collateral: 0n, debt: 0n });
  return {
    chainId,
    account: user,
    marketParams: btcMarket,
    leverageData: {
      ...data,
      bundle,
      market: data.position.market,
      reallocationData: new VaultV2BlueReallocationData({ chainId }),
    },
    quote: exactOutput({
      sellToken: usdc,
      buyToken: cbBtc,
      buyAmount: 1_000_000n,
      maxSellAmount: 1_005_000_000n,
      swapFee,
    }),
    slippage,
    collateralAssets: 10_000_000n,
    loanAssets: 5_000_000n,
    now: timestamp,
    ...(swapFee !== undefined && {
      swapFeePct: swapFee.pct,
      swapFeeRecipient: swapFee.recipient,
    }),
  };
}

/** An SDK-built Lever on WETH/USDC that wraps 0.6 of its 1 WETH deposit from native ETH. */
export function nativeLeverCall(): CalldataCall {
  return sdkCall(
    blueLever({
      market: { chainId, marketParams: wethMarket },
      args: {
        userAddress: user,
        leverageData: leverageData(wethMarket, { collateral: 0n, debt: 0n }),
        quote: exactOutput({
          sellToken: usdc,
          buyToken: wNative,
          buyAmount: 10n ** 17n,
          maxSellAmount: 301_500_000n,
        }),
        slippage,
        collateralAssets: 10n ** 18n,
        loanAssets: 0n,
        nativeAmount: 6n * 10n ** 17n,
      },
    }),
  );
}

/** An SDK-built Delever selling 0.1 of 1 cbBTC for at least 9,950 USDC of a 50,000 USDC debt. */
export function deleverCall({
  debt = 50_000_000_000n,
  swapFee,
}: {
  readonly debt?: bigint;
  readonly swapFee?: SwapFee;
} = {}): CalldataCall {
  const { account, marketParams, ...inputs } = deleverPlanParams({ debt, swapFee });
  return sdkCall(
    blueDelever({
      market: { chainId, marketParams },
      args: { ...inputs, userAddress: account },
    }),
  );
}

/** Generates the exact-input delever intent used by both SDK builders. */
export function deleverPlanParams({
  debt = 50_000_000_000n,
  swapFee,
}: {
  readonly debt?: bigint;
  readonly swapFee?: SwapFee;
} = {}): BlueDeleverPlanParams {
  const buyAmount = 10_000_000_000n;
  const minBuyAmount = 9_950_000_000n;
  const quote: ZeroExExactInputQuote = {
    ...quoteBase,
    ...(swapFee !== undefined && { swapFee }),
    sellToken: cbBtc,
    buyToken: usdc,
    mode: 'exactInput',
    sellAmount: 10_000_000n,
    buyAmount,
    minBuyAmount,
    transaction: {
      to: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      data: encodeSwapData({
        token: cbBtc,
        amount: 10_000_000n,
        buyToken: usdc,
        minAmountOut: minBuyAmount,
        swapFee,
      }),
      value: 0n,
    },
  };
  return {
    chainId,
    account: user,
    marketParams: btcMarket,
    now: timestamp,
    leverageData: leverageData(btcMarket, { collateral: 100_000_000n, debt }),
    quote,
    slippage,
    ...(swapFee !== undefined && { swapFeePct: swapFee.pct, swapFeeRecipient: swapFee.recipient }),
  };
}

/** An SDK-built exact-output Delever buying exactly 10,000 USDC of a 50,000 USDC debt with at most 0.1005 cbBTC. */
export function deleverExactOutputCall(swapFee?: SwapFee): CalldataCall {
  return sdkCall(
    blueDelever({
      market: { chainId, marketParams: btcMarket },
      args: {
        userAddress: user,
        leverageData: leverageData(btcMarket, {
          collateral: 100_000_000n,
          debt: 50_000_000_000n,
        }),
        quote: exactOutput({
          sellToken: cbBtc,
          buyToken: usdc,
          buyAmount: 10_000_000_000n,
          maxSellAmount: 10_050_000n,
          swapFee,
        }),
        slippage,
        ...(swapFee !== undefined && {
          swapFeePct: swapFee.pct,
          swapFeeRecipient: swapFee.recipient,
        }),
      },
    }),
  );
}

/** An SDK-built Close buying a 50,000 USDC debt plus its buffer with at most 0.51 cbBTC. */
export function closeCall(swapFee?: SwapFee): CalldataCall {
  const { account, marketParams, ...inputs } = closePlanParams(swapFee);
  return sdkCall(
    blueClose({
      market: { chainId, marketParams },
      args: { ...inputs, userAddress: account },
    }),
  );
}

/** Generates the exact-output Close intent used by both SDK builders. */
export function closePlanParams(swapFee?: SwapFee): BlueClosePlanParams {
  const data = leverageData(btcMarket, {
    collateral: 100_000_000n,
    debt: 50_000_000_000n,
  });
  return {
    chainId,
    account: user,
    marketParams: btcMarket,
    leverageData: data,
    now: timestamp,
    quote: exactOutput({
      sellToken: cbBtc,
      buyToken: usdc,
      buyAmount: data.position.borrowAssets + computeCloseInterestBuffer(data),
      maxSellAmount: 51_000_000n,
      swapFee,
    }),
    slippage,
    ...(swapFee !== undefined && {
      swapFeePct: swapFee.pct,
      swapFeeRecipient: swapFee.recipient,
    }),
  };
}
