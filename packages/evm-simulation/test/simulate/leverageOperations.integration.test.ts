import { getChainAddresses, MathLib } from "@morpho-org/blue-sdk";
import {
  computeDeleverLimits,
  computeLeverLimits,
  DEFAULT_LLTV_BUFFER,
  getSafeLtv,
  morphoViemExtension,
} from "@morpho-org/morpho-sdk";
import {
  blueAbi,
  blueOracleAbi,
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
} from "@morpho-org/morpho-sdk/abis";
import { markets } from "@morpho-org/morpho-test";
import {
  etchZeroExLeverageBundle,
  registerZeroExLeverageBundle,
} from "@morpho-org/morpho-test/leverage";
import {
  type AnvilTestClient,
  BASE_FORK_BLOCK,
  getErpcForkUrl,
} from "@morpho-org/test";
import { createViemTest } from "@morpho-org/test/vitest";
import {
  type Address,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  maxUint256,
  parseEther,
} from "viem";
import { base } from "viem/chains";
import { beforeAll, describe, expect } from "vitest";
import {
  type LeverageOperationLimit,
  type SimulationTransaction,
  simulate,
} from "../../src/index.js";
import { simulationClientFor } from "../../src/test-helpers/index.js";

const BUNDLE = getAddress("0x4444444444444444444444444444444444444444");
const OTHER_BUNDLE = getAddress("0x4545454545454545454545454545454545454545");
const SETTLER = getAddress("0x5555555555555555555555555555555555555555");
const SINK = getAddress("0x000000000000000000000000000000000000dEaD");
const USER = getAddress("0x3333333333333333333333333333333333333333");
const market = markets[base.id].usdc_eth;
const { blue: MORPHO } = getChainAddresses(base.id);
/** The market's collateral, Base's registered wNative. */
const WETH = market.collateralToken;
const USDC = market.loanToken;

/**
 * Runtime code of a test Settler: called through AllowanceHolder `exec` with
 * `abi.encode(sellToken, owner, amountIn, buyToken, amountOut, sink)`, it moves `amountIn` of `sellToken` from
 * `owner` to `sink` with AllowanceHolder's `transferFrom` and pays `amountOut` of `buyToken` from its own balance to `owner`.
 * Compiled with solc 0.8.34 from a 20-line contract; it stands in for a real 0x route on the fork.
 */
const MOCK_SETTLER_CODE: Hex =
  "0x608060405234801561000f575f5ffd5b505f5f5f5f5f5f5f3681019061002591906101cd565b9550955095509550955095506d1ff3684f28c67538d4d072c2273473ffffffffffffffffffffffffffffffffffffffff166315dacbea878784886040518563ffffffff1660e01b815260040161007e9493929190610285565b6020604051808303815f875af115801561009a573d5f5f3e3d5ffd5b505050506040513d601f19601f820116820180604052508101906100be91906102fd565b508273ffffffffffffffffffffffffffffffffffffffff1663a9059cbb86846040518363ffffffff1660e01b81526004016100fa929190610328565b6020604051808303815f875af1158015610116573d5f5f3e3d5ffd5b505050506040513d601f19601f8201168201806040525081019061013a91906102fd565b005b5f5ffd5b5f73ffffffffffffffffffffffffffffffffffffffff82169050919050565b5f61016982610140565b9050919050565b6101798161015f565b8114610183575f5ffd5b50565b5f8135905061019481610170565b92915050565b5f819050919050565b6101ac8161019a565b81146101b6575f5ffd5b50565b5f813590506101c7816101a3565b92915050565b5f5f5f5f5f5f60c087890312156101e7576101e661013c565b5b5f6101f489828a01610186565b965050602061020589828a01610186565b955050604061021689828a016101b9565b945050606061022789828a01610186565b935050608061023889828a016101b9565b92505060a061024989828a01610186565b9150509295509295509295565b5f61026082610140565b9050919050565b61027081610256565b82525050565b61027f8161019a565b82525050565b5f6080820190506102985f830187610267565b6102a56020830186610267565b6102b26040830185610267565b6102bf6060830184610276565b95945050505050565b5f8115159050919050565b6102dc816102c8565b81146102e6575f5ffd5b50565b5f815190506102f7816102d3565b92915050565b5f602082840312156103125761031161013c565b5b5f61031f848285016102e9565b91505092915050565b5f60408201905061033b5f830185610267565b6103486020830184610276565b939250505056fea26469706673582212209b8b8ec92d09d2909dbf473d754485aac390a515b8fef40925c1fe88a818917464736f6c63430008220033";

const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  chainId: base.id,
  forkBlockNumber: BASE_FORK_BLOCK,
}).extend<{ client: AnvilTestClient<typeof base> }>({
  client: async ({ client }, use) => {
    await etchZeroExLeverageBundle(
      client as unknown as AnvilTestClient,
      BUNDLE,
    );
    await client.setCode({ address: SETTLER, bytecode: MOCK_SETTLER_CODE });
    await client.setBalance({ address: USER, value: parseEther("10") });
    await use(client);
  },
});

/** AllowanceHolder `exec` through the test Settler, approving `allowance` and swapping `amountIn` for `amountOut`. */
const swapData = ({
  sellToken,
  buyToken,
  allowance,
  amountIn = allowance,
  amountOut,
}: {
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly allowance: bigint;
  readonly amountIn?: bigint;
  readonly amountOut: bigint;
}) =>
  encodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    functionName: "exec",
    args: [
      SETTLER,
      sellToken,
      allowance,
      SETTLER,
      encodeAbiParameters(
        [
          { type: "address" },
          { type: "address" },
          { type: "uint256" },
          { type: "address" },
          { type: "uint256" },
          { type: "address" },
        ],
        [sellToken, BUNDLE, amountIn, buyToken, amountOut, SINK],
      ),
    ],
  });

const tx = (to: Address, data: Hex): SimulationTransaction => ({
  from: USER,
  to,
  data,
});

const approve = (
  token: Address,
  { spender, amount }: { readonly spender: Address; readonly amount: bigint },
) =>
  tx(
    token,
    encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [spender, amount],
    }),
  );

const authorize = tx(
  MORPHO,
  encodeFunctionData({
    abi: blueAbi,
    functionName: "setAuthorization",
    args: [BUNDLE, true],
  }),
);

/** The loan-token value of `collateral` at the market oracle price at the fork block, rounded up. */
const loanValue = async (
  client: AnvilTestClient<typeof base>,
  collateral: bigint,
) => {
  const price = await client.readContract({
    address: market.oracle,
    abi: blueOracleAbi,
    functionName: "price",
  });
  return (collateral * price + 10n ** 36n - 1n) / 10n ** 36n;
};

const COLLATERAL = parseEther("1");
const BOUGHT = parseEther("1");

/** The SDK's one-block leverage data for the user's position on the market at the fork head. */
const leverageDataOf = (client: AnvilTestClient<typeof base>) =>
  client
    .extend(morphoViemExtension())
    .morpho.blue(market, base.id)
    .getLeverageData({ userAddress: USER });

/** A Lever depositing 1 WETH (of which `native` wrapped from ETH) and buying 1 WETH with borrowed USDC. */
const leverOf = async (
  client: AnvilTestClient<typeof base>,
  {
    native = 0n,
    wrappedNative = WETH,
    to = BUNDLE,
    maxLtv,
  }: {
    readonly native?: bigint;
    readonly wrappedNative?: Address;
    readonly to?: Address;
    /** Overrides the maxLtv the SDK signs. */
    readonly maxLtv?: bigint;
  } = {},
) => {
  const cost = await loanValue(client, BOUGHT);
  const signed = computeLeverLimits({
    intent: { collateralAssets: COLLATERAL, loanAssets: 0n },
    quote: { mode: "exactOutput", buyAmount: BOUGHT, maxSellAmount: cost },
    slippage: 0n,
    penaltyAssets: 0n,
    leverageData: await leverageDataOf(client),
  });
  await client.deal({
    erc20: WETH,
    account: USER,
    amount: COLLATERAL - native,
  });
  await client.deal({ erc20: WETH, account: SETTLER, amount: BOUGHT });
  const limit: LeverageOperationLimit = {
    type: "blueLever",
    marketId: market.id,
    inputs: {
      collateralAssets: COLLATERAL,
      loanAssets: 0n,
      ...(native > 0n && { nativeAssets: native }),
    },
    zeroExQuote: {
      settler: SETTLER,
      sellToken: USDC,
      buyToken: WETH,
      mode: "exactOutput",
      buyAmount: BOUGHT,
      maxSellAmount: cost,
    },
  };
  const call = {
    ...tx(
      to,
      encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName: "zeroExLeverageBundlesV1Lever",
        args: [
          market,
          COLLATERAL,
          0n,
          signed.minCollateralToBuy,
          signed.maxBorrowAssets,
          swapData({
            sellToken: USDC,
            buyToken: WETH,
            allowance: cost,
            amountOut: BOUGHT,
          }),
          maxLtv ?? signed.maxLtv,
          [],
          signed.penaltyAssets,
          signed.deadline,
          wrappedNative,
        ],
      }),
    ),
    value: native,
  };
  return {
    limit,
    cost,
    transactions: [
      approve(WETH, { spender: to, amount: COLLATERAL }),
      authorize,
      call,
    ],
  };
};

const run =
  (client: AnvilTestClient<typeof base>, limit: LeverageOperationLimit) =>
  (transactions: readonly SimulationTransaction[]) =>
    simulate(
      simulationClientFor(client.transport.url, base, 60_000),
      { limits: { operations: [limit] }, transactions },
      { timeoutMs: 60_000 },
    );

const outcome = (report: Awaited<ReturnType<ReturnType<typeof run>>>) =>
  report.ok
    ? report.result.verification.operations.map(
        ({ operation, account }) => `ok: ${operation} for ${account}`,
      )
    : report.failures.map((failure) => ({
        code: failure.code,
        ...("reason" in failure && { reason: failure.reason }),
      }));

/** Opens the Lever on the fork, so a Delever or a Close has a position to act on. */
const openLever = async (client: AnvilTestClient<typeof base>) => {
  const { transactions, cost } = await leverOf(client);
  await client.impersonateAccount({ address: USER });
  for (const { to, data, value } of transactions) {
    await client.sendTransaction({
      account: USER,
      to,
      data,
      value,
      chain: base,
    });
  }
  await client.stopImpersonatingAccount({ address: USER });
  const [, borrowShares, collateral] = await client.readContract({
    address: MORPHO,
    abi: blueAbi,
    functionName: "position",
    args: [market.id, USER],
  });
  expect(borrowShares).toBeGreaterThan(0n);
  return { cost, collateral };
};

/** Supplies 1 WETH and borrows `borrowed` USDC against it directly on Morpho Blue, so the position can sit inside the buffer. */
const openPosition = async (
  client: AnvilTestClient<typeof base>,
  borrowed: bigint,
) => {
  await client.deal({ erc20: WETH, account: USER, amount: COLLATERAL });
  await client.impersonateAccount({ address: USER });
  for (const { to, data } of [
    approve(WETH, { spender: MORPHO, amount: COLLATERAL }),
    tx(
      MORPHO,
      encodeFunctionData({
        abi: blueAbi,
        functionName: "supplyCollateral",
        args: [market, COLLATERAL, USER, "0x"],
      }),
    ),
    tx(
      MORPHO,
      encodeFunctionData({
        abi: blueAbi,
        functionName: "borrow",
        args: [market, borrowed, 0n, USER, USER],
      }),
    ),
    authorize,
  ]) {
    await client.sendTransaction({ account: USER, to, data, chain: base });
  }
  await client.stopImpersonatingAccount({ address: USER });
};

/** A Delever selling `sold` WETH for `repaid` USDC, with the limits the SDK signs for the position at the fork head. */
const deleverOf = async (
  client: AnvilTestClient<typeof base>,
  {
    sold,
    repaid,
    maxLtv,
  }: {
    readonly sold: bigint;
    readonly repaid: bigint;
    /** Overrides the maxLtv the SDK signs. */
    readonly maxLtv?: bigint;
  },
) => {
  await client.deal({ erc20: USDC, account: SETTLER, amount: repaid });
  const signed = computeDeleverLimits({
    quote: {
      mode: "exactInput",
      sellAmount: sold,
      buyAmount: repaid,
      minBuyAmount: repaid,
    },
    slippage: 0n,
    leverageData: await leverageDataOf(client),
  });
  const limit: LeverageOperationLimit = {
    type: "blueDelever",
    marketId: market.id,
    zeroExQuote: {
      settler: SETTLER,
      sellToken: WETH,
      buyToken: USDC,
      mode: "exactInput",
      sellAmount: sold,
      minBuyAmount: repaid,
    },
  };
  const delever = tx(
    BUNDLE,
    encodeFunctionData({
      abi: zeroExLeverageBundlesV1Abi,
      functionName: "zeroExLeverageBundlesV1Delever",
      args: [
        market,
        signed.maxCollateralToSell,
        signed.minRepayAssets,
        swapData({
          sellToken: WETH,
          buyToken: USDC,
          allowance: sold,
          amountOut: repaid,
        }),
        maxLtv ?? signed.maxLtv,
        signed.deadline,
      ],
    }),
  );
  return { limit, signedMaxLtv: signed.maxLtv, transactions: [delever] };
};

beforeAll(() => {
  registerZeroExLeverageBundle(base.id, BUNDLE);
});

describe("simulate: leverage operations on the shared bundle deploy", () => {
  test("default: a Lever, with its approval and Morpho authorization, passes its limit", async ({
    client,
  }) => {
    const { limit, transactions } = await leverOf(client);
    expect(outcome(await run(client, limit)(transactions))).toEqual([
      `ok: blueLever for ${USER}`,
    ]);
  });

  test("behavior: a Lever wrapping native value into the registered wNative passes, and one naming another wrapper fails", async ({
    client,
  }) => {
    const native = parseEther("0.4");
    const wrapping = await leverOf(client, { native });
    expect(
      outcome(await run(client, wrapping.limit)(wrapping.transactions)),
    ).toEqual([`ok: blueLever for ${USER}`]);
    const other = await leverOf(client, { native, wrappedNative: USDC });
    expect(outcome(await run(client, other.limit)(other.transactions))).toEqual(
      [{ code: "LEVERAGE_OPERATION_MISMATCH", reason: "wrappedNative" }],
    );
  });

  test("behavior: a quote whose buy amount differs from the signed Lever fails before execution", async ({
    client,
  }) => {
    const { limit, transactions } = await leverOf(client);
    const tampered = {
      ...limit,
      zeroExQuote: { ...limit.zeroExQuote, buyAmount: BOUGHT + 1n },
    } as LeverageOperationLimit;
    expect(outcome(await run(client, tampered)(transactions))).toEqual([
      { code: "LEVERAGE_OPERATION_MISMATCH", reason: "calldata" },
    ]);
  });

  test("[INV-12] behavior: the SDK-signed Lever with its maxLtv set to uint256 max fails before execution", async ({
    client,
  }) => {
    const { limit, transactions } = await leverOf(client, {
      maxLtv: maxUint256,
    });
    expect(outcome(await run(client, limit)(transactions))).toEqual([
      { code: "LEVERAGE_OPERATION_MISMATCH", reason: "unsafeMaxLtv" },
    ]);
  });

  test("behavior: a Lever sent to another copy of the bundle fails", async ({
    client,
  }) => {
    await etchZeroExLeverageBundle(
      client as unknown as AnvilTestClient,
      OTHER_BUNDLE,
    );
    const { limit, transactions } = await leverOf(client, { to: OTHER_BUNDLE });
    expect(outcome(await run(client, limit)(transactions))).toEqual([
      { code: "LEVERAGE_OPERATION_MISMATCH", reason: "wrongTarget" },
    ]);
  });

  test("behavior: an approval to another spender beside the Lever fails", async ({
    client,
  }) => {
    const { limit, transactions } = await leverOf(client);
    expect(
      outcome(
        await run(
          client,
          limit,
        )([approve(USDC, { spender: SINK, amount: 1n }), ...transactions]),
      ),
    ).toEqual([{ code: "UNEXPECTED_TOKEN_APPROVAL" }]);
  });

  test("default: a Delever selling half the collateral with the limits the SDK signs passes", async ({
    client,
  }) => {
    const { cost } = await openLever(client);
    const { limit, transactions } = await deleverOf(client, {
      sold: parseEther("0.5"),
      repaid: (cost * 3n) / 10n,
    });
    expect(outcome(await run(client, limit)(transactions))).toEqual([
      `ok: blueDelever for ${USER}`,
    ]);
  });

  test("[INV-12] behavior: the SDK-signed Delever with its maxLtv set to uint256 max fails before execution", async ({
    client,
  }) => {
    const { cost } = await openLever(client);
    const { limit, transactions } = await deleverOf(client, {
      sold: parseEther("0.5"),
      repaid: (cost * 3n) / 10n,
      maxLtv: maxUint256,
    });
    expect(outcome(await run(client, limit)(transactions))).toEqual([
      { code: "LEVERAGE_OPERATION_MISMATCH", reason: "unsafeMaxLtv" },
    ]);
  });

  test("[INV-12] behavior: an SDK-built Delever of a position at the LLTV passes, signing its worst fill under the LTV of doing nothing", async ({
    client,
  }) => {
    const price = await client.readContract({
      address: market.oracle,
      abi: blueOracleAbi,
      functionName: "price",
    });
    const borrowed =
      MathLib.wMulDown((COLLATERAL * price) / 10n ** 36n, market.lltv) - 10n;
    await openPosition(client, borrowed);
    const { limit, signedMaxLtv, transactions } = await deleverOf(client, {
      sold: parseEther("0.5"),
      repaid: (borrowed * 6n) / 10n,
    });
    expect(signedMaxLtv).toBeGreaterThan(0n);
    expect(signedMaxLtv).toBeLessThan(market.lltv);
    expect(outcome(await run(client, limit)(transactions))).toEqual([
      `ok: blueDelever for ${USER}`,
    ]);
  });

  test("[INV-12] behavior: a Delever of a position already inside the LLTV buffer passes with the maxLtv the SDK signs", async ({
    client,
  }) => {
    const value = await loanValue(client, COLLATERAL);
    const borrowed = MathLib.wMulDown(
      value,
      market.lltv - DEFAULT_LLTV_BUFFER / 2n,
    );
    await openPosition(client, borrowed);
    const { limit, signedMaxLtv, transactions } = await deleverOf(client, {
      sold: parseEther("0.5"),
      repaid: (borrowed * 6n) / 10n,
    });
    expect(signedMaxLtv).toBeGreaterThan(0n);
    expect(signedMaxLtv).toBeLessThan(getSafeLtv(market.lltv));
    expect(outcome(await run(client, limit)(transactions))).toEqual([
      `ok: blueDelever for ${USER}`,
    ]);
  });

  /**
   * A Delever as the SDK builds it from an exact-output quote: it withdraws and approves the quote's maxSellAmount,
   * the swap sells less of it for exactly buyAmount, and the bundle supplies the unsold collateral back.
   */
  const exactOutputDelever = async (
    client: AnvilTestClient<typeof base>,
    signed: {
      readonly maxCollateralToSell?: bigint;
      readonly minRepayAssets?: bigint;
    } = {},
  ) => {
    const { cost } = await openLever(client);
    const maxSellAmount = parseEther("0.5");
    const sold = parseEther("0.4");
    const repaid = cost / 3n;
    const limits = computeDeleverLimits({
      quote: { mode: "exactOutput", buyAmount: repaid, maxSellAmount },
      slippage: 0n,
      leverageData: await leverageDataOf(client),
    });
    await client.deal({ erc20: USDC, account: SETTLER, amount: repaid });
    const limit: LeverageOperationLimit = {
      type: "blueDelever",
      marketId: market.id,
      zeroExQuote: {
        settler: SETTLER,
        sellToken: WETH,
        buyToken: USDC,
        mode: "exactOutput",
        buyAmount: repaid,
        maxSellAmount,
      },
    };
    const delever = tx(
      BUNDLE,
      encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName: "zeroExLeverageBundlesV1Delever",
        args: [
          market,
          signed.maxCollateralToSell ?? limits.maxCollateralToSell,
          signed.minRepayAssets ?? limits.minRepayAssets,
          swapData({
            sellToken: WETH,
            buyToken: USDC,
            allowance: maxSellAmount,
            amountIn: sold,
            amountOut: repaid,
          }),
          limits.maxLtv,
          limits.deadline,
        ],
      }),
    );
    return { limit, delever, repaid, maxSellAmount };
  };

  test("default: a Delever built from an exact-output quote, selling less than maxSellAmount for exactly buyAmount, passes its limit", async ({
    client,
  }) => {
    const { limit, delever } = await exactOutputDelever(client);
    expect(outcome(await run(client, limit)([delever]))).toEqual([
      `ok: blueDelever for ${USER}`,
    ]);
  });

  test("behavior: an exact-output Delever signing other bounds than its quote's fails before execution", async ({
    client,
  }) => {
    const { limit, delever } = await exactOutputDelever(client, {
      minRepayAssets: 1n,
    });
    expect(outcome(await run(client, limit)([delever]))).toEqual([
      { code: "LEVERAGE_OPERATION_MISMATCH", reason: "calldata" },
    ]);
  });

  test("default: a Close repaying all debt and returning the unsold collateral passes its limit", async ({
    client,
  }) => {
    const { cost, collateral } = await openLever(client);
    const sold = collateral / 2n;
    const loanOut = cost + 1_000_000n;
    await client.deal({ erc20: USDC, account: SETTLER, amount: loanOut });
    const limit: LeverageOperationLimit = {
      type: "blueLeverageClose",
      marketId: market.id,
      zeroExQuote: {
        settler: SETTLER,
        sellToken: WETH,
        buyToken: USDC,
        mode: "exactOutput",
        buyAmount: loanOut,
        maxSellAmount: sold,
      },
    };
    const close = tx(
      BUNDLE,
      encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName: "zeroExLeverageBundlesV1Close",
        args: [
          market,
          sold,
          loanOut,
          swapData({
            sellToken: WETH,
            buyToken: USDC,
            allowance: sold,
            amountOut: loanOut,
          }),
          maxUint256,
        ],
      }),
    );
    expect(outcome(await run(client, limit)([close]))).toEqual([
      `ok: blueLeverageClose for ${USER}`,
    ]);
  });

  test("behavior: a Close on a position without debt fails", async ({
    client,
  }) => {
    await client.deal({ erc20: WETH, account: USER, amount: COLLATERAL });
    await client.impersonateAccount({ address: USER });
    for (const { to, data } of [
      approve(WETH, { spender: MORPHO, amount: COLLATERAL }),
      tx(
        MORPHO,
        encodeFunctionData({
          abi: blueAbi,
          functionName: "supplyCollateral",
          args: [market, COLLATERAL, USER, "0x"],
        }),
      ),
    ]) {
      await client.sendTransaction({ account: USER, to, data, chain: base });
    }
    await client.stopImpersonatingAccount({ address: USER });
    const loanOut = 1_000_000n;
    await client.deal({ erc20: USDC, account: SETTLER, amount: loanOut });
    const limit: LeverageOperationLimit = {
      type: "blueLeverageClose",
      marketId: market.id,
      zeroExQuote: {
        settler: SETTLER,
        sellToken: WETH,
        buyToken: USDC,
        mode: "exactOutput",
        buyAmount: loanOut,
        maxSellAmount: COLLATERAL,
      },
    };
    const close = tx(
      BUNDLE,
      encodeFunctionData({
        abi: zeroExLeverageBundlesV1Abi,
        functionName: "zeroExLeverageBundlesV1Close",
        args: [
          market,
          COLLATERAL,
          loanOut,
          swapData({
            sellToken: WETH,
            buyToken: USDC,
            allowance: COLLATERAL,
            amountIn: 1n,
            amountOut: loanOut,
          }),
          maxUint256,
        ],
      }),
    );
    expect(outcome(await run(client, limit)([authorize, close]))).toEqual([
      { code: "LEVERAGE_OPERATION_MISMATCH", reason: "noDebt" },
    ]);
  });
});
