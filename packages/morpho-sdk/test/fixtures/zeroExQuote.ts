import {
  addressesRegistry,
  ChainId,
  getChainAddresses,
  isZeroExLeverageChain,
  registerCustomAddresses,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
} from "@morpho-org/morpho-ts";
import {
  type Address,
  concatHex,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Hex,
  hexToBigInt,
  isAddressEqual,
  pad,
  parseAbiParameters,
  sliceHex,
  toHex,
  zeroAddress,
} from "viem";
import { zeroExAllowanceHolderAbi, zeroExSettlerAbi } from "../../src/abis.js";
import { shipZeroExLeverageBundle } from "../helpers/shippedZeroExLeverageBundle.js";

/**
 * Base fixtures for 0x allowance-holder quotes on a ZeroExLeverageBundlesV1 swap.
 *
 * The responses follow the shape 0x documents for `GET /swap/allowance-holder/quote` (0x-version v2,
 * https://docs.0x.org/api-reference/evm-ap-is/swap/allowanceholder-getquote), with AllowanceHolder `exec` and
 * Settler `execute` calldata encoded from the pinned ABIs, so tests can vary one field at a time. Real responses
 * recorded from the live API are in `zeroExRecordedQuotes.ts`.
 */
export const zeroExFixture = {
  chainId: ChainId.BaseMainnet,
  bundle: isZeroExLeverageChain(ChainId.BaseMainnet)
    ? (getChainAddresses(ChainId.BaseMainnet).bundles
        ?.zeroExLeverageBundlesV1 as Address)
    : getAddress("0x00000000000000000000000000000000000B0d1E"),
  user: getAddress("0x000000000000000000000000000000000000a11c"),
  settler: getAddress("0x0000000000000000000000000000000000005E77"),
  previousSettler: getAddress("0x0000000000000000000000000000000000005e76"),
  loanToken: getAddress("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
  collateralToken: getAddress("0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf"),
  wNative: getChainAddresses(ChainId.BaseMainnet).wNative as Address,
  /** Permit deadline the fixture quotes carry: `leverageDeadline` of a leverage data block at 1_800_000_000. */
  deadline: 1_800_003_600n,
} as const;

/**
 * Registers the fixture bundle on its chain unless the registry already holds a real one, which the fixture then
 * uses as its bundle, and treats it as the bundle the SDK ships (see `shipZeroExLeverageBundle`).
 */
export function registerZeroExFixtureBundle() {
  shipZeroExLeverageBundle(zeroExFixture.chainId, zeroExFixture.bundle);
  if (isZeroExLeverageChain(zeroExFixture.chainId)) {
    return;
  }
  registerCustomAddresses({
    addresses: {
      [zeroExFixture.chainId]: {
        bundles: {
          ...addressesRegistry[zeroExFixture.chainId].bundles,
          zeroExLeverageBundlesV1: zeroExFixture.bundle,
        },
      },
    },
  });
}

/** AllowanceHolder chains other than the fixture's with no leverage bundle registered, for refusal tests. */
export const unregisteredZeroExChainIds = [
  ...ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
].filter((id) => id !== zeroExFixture.chainId && !isZeroExLeverageChain(id));

/** Settler `TRANSFER_FROM` selector (0x-settler f7340e6), whose first argument is its recipient. */
export const SETTLER_TRANSFER_FROM_SELECTOR = "0xc1fb425e";
/* Settler `BASIC` selector (0x-settler f7340e6). */
const SETTLER_BASIC_SELECTOR = "0x38c9c147";

/**
 * Encodes a Settler permit action, whose first argument is a recipient and whose second is the taker's
 * `PermitTransferFrom ((token, amount), nonce, deadline)`, zero-padded to 384 bytes, the longest ABI head among
 * those actions, so it is as long as a real action. Only the selector, the recipient word and the permit deadline
 * (word 4) are meaningful; the SDK reads nothing else from such actions.
 */
export function encodeSettlerPermitAction(params: {
  readonly selector: Hex;
  readonly recipient: Address;
  readonly deadline: bigint;
  /** Permitted token and amount (words 1 and 2), which the SDK reads only before a swap fee. Zero by default. */
  readonly token?: Address;
  readonly amount?: bigint;
}): Hex {
  const headBytes = 384;
  return concatHex([
    params.selector,
    pad(params.recipient),
    pad(params.token ?? "0x"),
    pad(toHex(params.amount ?? 0n)),
    pad("0x"),
    pad(toHex(params.deadline)),
    pad("0x", { size: headBytes - 5 * 32 }),
  ]).toLowerCase() as Hex;
}

/**
 * Encodes a Settler `BASIC` action calling `token.transfer(to, amount)`, with the amount patched from the
 * Settler's whole `token` balance as 0x does for an exact-output refund.
 */
export function encodeSettlerBasicTransfer(params: {
  readonly token: Address;
  readonly to: Address;
  readonly sellToken?: Address;
  readonly ppm?: bigint;
  readonly offset?: bigint;
  readonly selector?: Hex;
  readonly data?: Hex;
}): Hex {
  return concatHex([
    params.selector ?? SETTLER_BASIC_SELECTOR,
    encodeAbiParameters(
      parseAbiParameters(
        "address sellToken, uint256 ppm, address pool, uint256 offset, bytes data",
      ),
      [
        params.sellToken ?? params.token,
        params.ppm ?? 1_000_000n,
        params.token,
        params.offset ?? 36n,
        params.data ??
          encodeFunctionData({
            abi: erc20Abi,
            functionName: "transfer",
            args: [params.to, 0n],
          }),
      ],
    ),
  ]);
}

/**
 * Reads the permit deadline of a 0x quote's `transaction.data`: word 4 of its first Settler action, the permit
 * action every recorded 0x quote starts with.
 */
export function readZeroExPermitDeadline(data: Hex): bigint {
  const [, , , , settlerData] = decodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    data,
  }).args;
  const [, [permitAction]] = decodeFunctionData({
    abi: zeroExSettlerAbi,
    data: settlerData,
  }).args;
  return hexToBigInt(sliceHex(permitAction as Hex, 4 + 4 * 32, 4 + 5 * 32));
}

/**
 * Encodes the `transaction.data` of a 0x allowance-holder quote: AllowanceHolder `exec` forwarding a Settler
 * `execute` call. By default the Settler actions pull the sell token into the Settler and refund what is left of
 * it to `recipient`, as 0x's exact-output routes do.
 */
export function encodeZeroExSwapData(params: {
  readonly operator: Address;
  readonly token: Address;
  readonly amount: bigint;
  readonly target: Address;
  readonly recipient: Address;
  readonly buyToken: Address;
  readonly minAmountOut: bigint;
  readonly actions?: readonly Hex[];
  /** Permit deadline of the `TRANSFER_FROM` action. Defaults to `zeroExFixture.deadline`. */
  readonly deadline?: bigint;
  /**
   * Integrator fee of the default actions, as 0x encodes a sell-token fee: a `BASIC` transfer of `ppm` of the
   * Settler's sell-token balance to `recipient`, right after the pull.
   */
  readonly swapFee?: { readonly recipient: Address; readonly ppm: bigint };
}): Hex {
  const settlerData = encodeFunctionData({
    abi: zeroExSettlerAbi,
    functionName: "execute",
    args: [
      {
        recipient: params.recipient,
        buyToken: params.buyToken,
        minAmountOut: params.minAmountOut,
      },
      params.actions ?? [
        encodeSettlerPermitAction({
          selector: SETTLER_TRANSFER_FROM_SELECTOR,
          recipient: params.operator,
          deadline: params.deadline ?? zeroExFixture.deadline,
          token: params.token,
          amount: params.amount,
        }),
        ...(params.swapFee === undefined
          ? []
          : [
              encodeSettlerBasicTransfer({
                token: params.token,
                to: params.swapFee.recipient,
                ppm: params.swapFee.ppm,
              }),
            ]),
        // The refund pays the taker, as 0x's does, whatever the slippage struct names.
        encodeSettlerBasicTransfer({
          token: params.token,
          to: isAddressEqual(params.recipient, zeroAddress)
            ? zeroExFixture.bundle
            : params.recipient,
        }),
      ],
      `0x${"ab".repeat(32)}`,
    ],
  });
  return encodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    functionName: "exec",
    args: [
      params.operator,
      params.token,
      params.amount,
      params.target,
      settlerData,
    ],
  });
}

const { bundle, settler, loanToken, collateralToken } = zeroExFixture;

/** Exact-output quote buying 0.01 cbBTC with at most 1,010 USDC, as for a Lever. */
export const zeroExExactOutputResponse = {
  allowanceTarget: "0x0000000000001fF3684f28c67538d4D072C22734",
  blockNumber: "38123456",
  buyAmount: "1000000",
  buyToken: collateralToken,
  estimatedNetSellAmount: "1000000000",
  fees: { integratorFee: null, integratorFees: null, zeroExFee: null },
  issues: {
    allowance: null,
    balance: null,
    simulationIncomplete: false,
    invalidSourcesPassed: [],
  },
  liquidityAvailable: true,
  maxSellAmount: "1010000000",
  mode: "exact-out",
  routes: {},
  sellToken: loanToken,
  tokenMetadata: {},
  totalNetworkFee: "1000000000000",
  transaction: {
    to: "0x0000000000001fF3684f28c67538d4D072C22734",
    data: encodeZeroExSwapData({
      operator: settler,
      token: loanToken,
      amount: 1_010_000_000n,
      target: settler,
      recipient: bundle,
      buyToken: collateralToken,
      minAmountOut: 1_000_000n,
    }),
    gas: "400000",
    gasPrice: "10000000",
    value: "0",
  },
  zid: "0x0123456789abcdef01234567",
} as const;

/** Exact-input quote selling 0.01 cbBTC for at least 990 USDC, as for a Delever. */
export const zeroExExactInputResponse = {
  allowanceTarget: "0x0000000000001fF3684f28c67538d4D072C22734",
  blockNumber: "38123456",
  buyAmount: "1000000000",
  buyToken: loanToken,
  fees: {
    integratorFee: null,
    integratorFees: null,
    zeroExFee: null,
    gasFee: null,
  },
  issues: {
    allowance: null,
    balance: null,
    simulationIncomplete: false,
    invalidSourcesPassed: [],
  },
  liquidityAvailable: true,
  minBuyAmount: "990000000",
  mode: "exact-in",
  route: { fills: [], tokens: [] },
  sellAmount: "1000000",
  sellToken: collateralToken,
  tokenMetadata: {},
  totalNetworkFee: "1000000000000",
  transaction: {
    to: "0x0000000000001fF3684f28c67538d4D072C22734",
    data: encodeZeroExSwapData({
      operator: settler,
      token: collateralToken,
      amount: 1_000_000n,
      target: settler,
      recipient: bundle,
      buyToken: loanToken,
      minAmountOut: 990_000_000n,
    }),
    gas: "400000",
    gasPrice: "10000000",
    value: "0",
  },
  zid: "0x89abcdef0123456789abcdef",
} as const;
