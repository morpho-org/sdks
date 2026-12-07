import type { MarketParams } from "@morpho-org/blue-sdk";
import {
  getChainAddresses,
  isZeroExLeverageChain,
  MathLib,
  NATIVE_ADDRESS,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
} from "@morpho-org/morpho-ts";
import {
  type Address,
  decodeFunctionData,
  type Hex,
  hexToBigInt,
  isAddress,
  isAddressEqual,
  size,
  sliceHex,
  toFunctionSelector,
  zeroAddress,
} from "viem";
import {
  zeroExAllowanceHolderAbi,
  zeroExSettlerAbi,
  zeroExSettlerBasicAbi,
  zeroExSettlerOtherEntryPointsAbi,
  zeroExSettlerSelectAbi,
} from "../abis.js";
import {
  InvalidBigIntInputError,
  LeverageUnsupportedChainError,
  NonPositiveInputError,
  ZeroExExactOutputUnsupportedError,
  ZeroExInvalidTxOriginError,
  ZeroExQuoteAmountExceedsCapError,
  ZeroExQuoteChainMismatchError,
  ZeroExQuoteDeadlineMismatchError,
  ZeroExQuoteInvalidModeError,
  ZeroExQuoteMalformedCalldataError,
  ZeroExQuoteMinAmountOutMismatchError,
  ZeroExQuoteNonZeroValueError,
  ZeroExQuoteRecipientMismatchError,
  ZeroExQuoteSellAmountMismatchError,
  ZeroExQuoteShortTimeBoundError,
  ZeroExQuoteSignedOrderActionError,
  ZeroExQuoteTakerMismatchError,
  ZeroExQuoteTargetMismatchError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteTxOriginMismatchError,
  ZeroExQuoteTypeMismatchError,
  ZeroExQuoteUndecodableCalldataError,
  ZeroExQuoteUnsupportedActionError,
  ZeroExSettlerOperatorTargetMismatchError,
  ZeroExUnknownSwapKindError,
} from "../types/index.js";
import type {
  ValidatedZeroExSwap,
  ZeroExLeverageSwapKind,
  ZeroExQuote,
  ZeroExQuoteMode,
} from "../types/zeroEx.js";
import { LEVERAGE_DEADLINE_WINDOW } from "./constant.js";
import { validateDeadline, validateUint256Field } from "./validate.js";

/**
 * Parts per million: the unit of the 0x `slippagePpm` parameter.
 *
 * @internal
 */
export const ZERO_EX_SLIPPAGE_PPM = 1_000_000n;

/**
 * Converts a WAD-scaled slippage to the whole parts per million 0x applies, rounded down as the
 * `slippagePpm` request parameter carries it.
 *
 * @internal
 * @param slippage - Caller slippage, WAD-scaled.
 * @returns The slippage 0x applies, in parts per million.
 * @example
 * ```ts
 * toZeroExSlippagePpm(5_000_000_000_000_000n); // 5_000n
 * ```
 */
export const toZeroExSlippagePpm = (slippage: bigint): bigint =>
  (slippage * ZERO_EX_SLIPPAGE_PPM) / MathLib.WAD;

/** @internal Returns a recognized SDK quote mode, rejecting malformed runtime inputs. */
export function readZeroExQuoteMode(mode: unknown): ZeroExQuoteMode {
  if (mode !== "exactInput" && mode !== "exactOutput") {
    throw new ZeroExQuoteInvalidModeError(mode);
  }
  return mode;
}

/**
 * Tokens and quote mode of the 0x swap a leverage action needs.
 *
 * @example
 * ```ts
 * import type { ZeroExSwapRoute } from "@morpho-org/morpho-sdk";
 *
 * declare const route: ZeroExSwapRoute;
 * console.log(route.mode, route.sellToken, route.buyToken);
 * ```
 */
export interface ZeroExSwapRoute {
  /** Quote mode the action requires. */
  readonly mode: ZeroExQuoteMode;
  /** Token the bundle sells. */
  readonly sellToken: Address;
  /** Token the bundle buys. */
  readonly buyToken: Address;
}

/**
 * Returns the tokens and quote mode of the 0x swap a ZeroExLeverageBundlesV1 action needs on a market.
 *
 * Lever buys exactly the collateral with loan tokens (exact output). Delever and Close sell collateral for
 * loan tokens: Delever either sells an exact amount (`delever`, exact input) or buys exactly the least debt to repay
 * (`deleverExactOutput`, exact output), while Close buys exactly the debt plus its buffer (exact output).
 *
 * @see https://github.com/morpho-org/bundles/blob/3bf53141455051f8fc7a85cd00cc15bd89459238/src/leverage/ZeroExLeverageBundlesV1.sol#L60
 * @see https://github.com/morpho-org/bundles/blob/3bf53141455051f8fc7a85cd00cc15bd89459238/src/leverage/ZeroExLeverageBundlesV1.sol#L128
 * @see https://github.com/morpho-org/bundles/blob/3bf53141455051f8fc7a85cd00cc15bd89459238/src/leverage/ZeroExLeverageBundlesV1.sol#L159-L161
 * @param kind - Swap the action needs.
 * @param marketParams - Market whose tokens the swap trades.
 * @returns The quote mode and the sell and buy tokens.
 * @throws {ZeroExUnknownSwapKindError} when `kind` is not one of the four leverage swap kinds.
 * @example
 * ```ts
 * import { getZeroExSwapRoute } from "@morpho-org/morpho-sdk";
 *
 * declare const marketParams: { loanToken: `0x${string}`; collateralToken: `0x${string}` };
 * const route = getZeroExSwapRoute("lever", marketParams);
 * // { mode: "exactOutput", sellToken: marketParams.loanToken, buyToken: marketParams.collateralToken }
 * ```
 */
export function getZeroExSwapRoute(
  kind: ZeroExLeverageSwapKind,
  marketParams: Pick<MarketParams, "loanToken" | "collateralToken">,
): ZeroExSwapRoute {
  switch (kind) {
    case "lever":
      return {
        mode: "exactOutput",
        sellToken: marketParams.loanToken,
        buyToken: marketParams.collateralToken,
      };
    case "closeKeepCollateral":
    case "deleverExactOutput":
      return {
        mode: "exactOutput",
        sellToken: marketParams.collateralToken,
        buyToken: marketParams.loanToken,
      };
    case "delever":
      return {
        mode: "exactInput",
        sellToken: marketParams.collateralToken,
        buyToken: marketParams.loanToken,
      };
    default:
      throw new ZeroExUnknownSwapKindError({ kind });
  }
}

/**
 * Returns the ZeroExLeverageBundlesV1 address registered for a chain where AllowanceHolder sits at its Cancun
 * address.
 *
 * @internal
 * @param chainId - Chain of the action.
 * @returns The leverage bundle address.
 * @throws {LeverageUnsupportedChainError} when AllowanceHolder is not at its Cancun address on the chain, or no
 *   bundle is registered there, including a bundle registered as the zero address.
 */
export function getZeroExLeverageBundle(chainId: number): Address {
  if (!ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS.has(chainId)) {
    throw new LeverageUnsupportedChainError({
      chainId,
      reason: "noAllowanceHolder",
    });
  }
  const bundle = getChainAddresses(chainId).bundles?.zeroExLeverageBundlesV1;
  if (bundle == null || !isZeroExLeverageChain(chainId)) {
    throw new LeverageUnsupportedChainError({ chainId, reason: "noBundle" });
  }
  return bundle;
}

/**
 * Refuses an exact-output swap between the chain's native token and its wrapped-native token, which 0x does not
 * support.
 *
 * @internal
 * @param params - Swap details.
 * @param params.chainId - Chain of the swap.
 * @param params.mode - Quote mode.
 * @param params.sellToken - Token the swap sells.
 * @param params.buyToken - Token the swap buys.
 * @throws {ZeroExExactOutputUnsupportedError} when the mode is exact output and the tokens are the native and
 *   the wrapped-native token, in either order.
 */
export function validateZeroExExactOutputPair(params: {
  readonly chainId: number;
  readonly mode: ZeroExQuoteMode;
  readonly sellToken: Address;
  readonly buyToken: Address;
}): void {
  const { chainId, mode, sellToken, buyToken } = params;
  if (mode !== "exactOutput") {
    return;
  }
  const wNative = getChainAddresses(chainId).wNative;
  if (wNative == null) {
    return;
  }
  const isNativeOrWrapped = (token: Address) =>
    isAddressEqual(token, NATIVE_ADDRESS) || isAddressEqual(token, wNative);
  if (
    isNativeOrWrapped(sellToken) &&
    isNativeOrWrapped(buyToken) &&
    !isAddressEqual(sellToken, buyToken)
  ) {
    throw new ZeroExExactOutputUnsupportedError({ sellToken, buyToken });
  }
}

function tryDecodeAllowanceHolderExec(data: Hex) {
  try {
    return decodeFunctionData({ abi: zeroExAllowanceHolderAbi, data }).args;
  } catch {
    return undefined;
  }
}

/**
 * Returns the transaction origin of a leverage action: `txOrigin` when given, else the user. Only the 0x request
 * and its echo use it; the taker, recipient, position owner and authorization stay the bundle and the user.
 *
 * @internal
 * @param txOrigin - Optional sender of the outer onchain transaction, such as a Safe's executing owner or an ERC-4337 bundler.
 * @param userAddress - Account whose position the action changes.
 * @returns The transaction origin.
 * @throws {ZeroExInvalidTxOriginError} when `txOrigin` is given and is not a valid address.
 */
export function resolveZeroExTxOrigin(
  txOrigin: Address | undefined,
  userAddress: Address,
): Address {
  if (txOrigin === undefined) {
    return userAddress;
  }
  if (typeof txOrigin !== "string" || !isAddress(txOrigin, { strict: false })) {
    throw new ZeroExInvalidTxOriginError(txOrigin);
  }
  return txOrigin;
}

// Settler actions of the deployed Settlers, classed by what leverage accepts, as their Solidity signatures from
// ISettlerActions.sol at 0x-settler 243fb92; the older METATXN_* revisions and DODOV1 come from that file at
// 0x-settler 0d82cbc, 3af5605, 53b9603, 82b0c9f, a629bc4, c40b5cc. The selectors are derived from these signatures. `permit` pulls the sell
// token with the taker's permit, whose deadline is ABI word 4; `signedOrder` fills a maker's signed order; `timeCheck`
// reverts past its word 0; `opaqueCall` calls a venue with data Settler does not read; `select` holds candidate action
// lists; `amm` swaps through a pool with no time field (HANJI passes `expires = max`, Hanji.sol:77).
const SETTLER_ACTIONS: Readonly<
  Record<
    string,
    readonly [
      "permit" | "signedOrder" | "timeCheck" | "opaqueCall" | "select" | "amm",
      string,
    ]
  >
> = Object.fromEntries(
  (
    [
      [
        "permit",
        "TRANSFER_FROM(address,((address,uint256),uint256,uint256),bytes)",
      ],
      [
        "permit",
        "UNISWAPV3_VIP(address,((address,uint256),uint256,uint256),bytes,bytes,uint256)",
      ],
      [
        "permit",
        "UNISWAPV4_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,bytes,uint256)",
      ],
      [
        "permit",
        "BALANCERV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,bytes,uint256)",
      ],
      [
        "permit",
        "PANCAKE_INFINITY_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,bytes,uint256)",
      ],
      [
        "permit",
        "CURVE_TRICRYPTO_VIP(address,((address,uint256),uint256,uint256),uint80,bytes,uint256)",
      ],
      [
        "permit",
        "EKUBOV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,bytes,uint256)",
      ],
      [
        "signedOrder",
        "RFQ(address,((address,uint256),uint256,uint256),address,bytes,address,uint256)",
      ],
      [
        "signedOrder",
        "RFQ_VIP(address,((address,uint256),uint256,uint256),((address,uint256),uint256,uint256),address,bytes,bytes)",
      ],
      [
        "signedOrder",
        "BEBOP(address,address,(uint256,address,uint256,address,uint256,uint256,uint256),(bytes,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_TRANSFER_FROM(address,((address,uint256),uint256,uint256))",
      ],
      [
        "signedOrder",
        "METATXN_RFQ_VIP(address,((address,uint256),uint256,uint256),((address,uint256),uint256,uint256),address,bytes)",
      ],
      [
        "signedOrder",
        "METATXN_RFQ_VIP(address,((address,uint256),uint256,uint256),address,bytes,((address,uint256),uint256,uint256))",
      ],
      [
        "signedOrder",
        "METATXN_UNISWAPV4_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_UNISWAPV4_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_UNISWAPV4_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_BALANCERV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_BALANCERV3_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_PANCAKE_INFINITY_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_PANCAKE_INFINITY_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_PANCAKE_INFINITY_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_UNISWAPV3_VIP(address,((address,uint256),uint256,uint256),bytes,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_UNISWAPV3_VIP(address,bytes,((address,uint256),uint256,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_CURVE_TRICRYPTO_VIP(address,((address,uint256),uint256,uint256),uint80,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_CURVE_TRICRYPTO_VIP(address,uint80,((address,uint256),uint256,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_EKUBOV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_EKUBOV3_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_MAVERICKV2_VIP(address,bytes32,bool,((address,uint256),uint256,uint256),int32,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_MAVERICKV2_VIP(address,((address,uint256),uint256,uint256),bytes32,bool,int32,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_MAVERICKV2_VIP(address,bytes32,bool,((address,uint256),uint256,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_EKUBO_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)",
      ],
      [
        "signedOrder",
        "METATXN_EKUBO_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "signedOrder",
        "METATXN_TSUNAMI_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)",
      ],
      ["timeCheck", "NATIVE_CHECK(uint256,uint256)"],
      ["timeCheck", "ATTEST(uint256,bytes32,bytes32)"],
      ["opaqueCall", "BASIC(address,uint256,address,uint256,bytes)"],
      ["opaqueCall", "BASIC_PUSH(address,uint256,address,uint256,bytes)"],
      ["select", "SELECT(uint256,address,uint256[],bytes[][])"],
      ["amm", "UNISWAPV2(address,address,uint256,address,uint24,uint256)"],
      ["amm", "UNISWAPV3(address,uint256,bytes,uint256)"],
      [
        "amm",
        "UNISWAPV4(address,address,uint256,uint8,bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "amm",
        "BALANCERV3(address,address,uint256,bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "amm",
        "PANCAKE_INFINITY(address,address,uint256,uint8,bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "amm",
        "EKUBO(address,address,uint256,bool,uint256,uint256,bytes,uint256)",
      ],
      [
        "amm",
        "EKUBOV3(address,address,uint256,bool,uint256,uint256,bytes,uint256)",
      ],
      ["amm", "MAVERICKV2(address,address,uint256,address,bool,int32,uint256)"],
      ["amm", "VELODROME(address,uint256,address,uint24,uint256)"],
      ["amm", "DODOV1(address,uint256,address,bool,uint256)"],
      ["amm", "DODOV2(address,address,uint256,address,bool,uint256)"],
      ["amm", "MAKERPSM(address,uint256,bool,uint256,address,address)"],
      ["amm", "FLUXPOOL(address,uint256,bytes32,bool,uint256)"],
      [
        "amm",
        "HANJI(address,uint256,address,uint256,uint256,bool,uint256,uint256)",
      ],
      ["amm", "DEEPSTATE(address,uint256,address,uint256,int32,uint256)"],
      ["amm", "POSITIVE_SLIPPAGE(address,address,uint256,uint256,uint256)"],
      ["amm", "CHECK_SLIPPAGE(bool)"],
    ] as const
  ).map(([kind, signature]) => [
    toFunctionSelector(signature),
    [kind, signature.slice(0, signature.indexOf("("))] as const,
  ]),
);

// SELECT levels walked: real routes nest one level, so a deeper SELECT refuses instead of going unchecked.
const SETTLER_SELECT_MAX_DEPTH = 3;

// How far before the deadline an opaque call's word still reads as a time bound: the deadline window plus one day,
// which covers the expiry of any quote fetched within the day before the leverage data block.
const SETTLER_TIME_BOUND_LOOKBACK = LEVERAGE_DEADLINE_WINDOW + 86_400n;

// Reads ABI word `word` of a Settler action's arguments, refusing an action too short to hold it.
function readSettlerWord(
  data: Hex,
  { word, action }: { readonly word: number; readonly action: string },
): bigint {
  if (size(data) < 4 + (word + 1) * 32) {
    throw new ZeroExQuoteMalformedCalldataError({
      reason: `Settler ${action} action is too short to hold its deadline`,
    });
  }
  return hexToBigInt(sliceHex(data, 4 + word * 32, 4 + (word + 1) * 32));
}

// Refuses an opaque call whose data, after its selector, holds a word in the time-bound window below the deadline:
// 0x writes router deadlines equal to the deadline, so a shorter one may be a venue's own expiry; the word is refused
// as one, since nothing tells whether it is a deadline.
function assertNoShortTimeBound(
  data: Hex,
  {
    action,
    path,
    deadline,
  }: {
    readonly action: string;
    readonly path: string;
    readonly deadline: bigint;
  },
) {
  let call: Hex;
  try {
    [, , , , call] = decodeFunctionData({
      abi: zeroExSettlerBasicAbi,
      data,
    }).args;
  } catch (cause) {
    throw new ZeroExQuoteMalformedCalldataError(
      { reason: `Settler ${action} does not decode` },
      { cause },
    );
  }
  for (let offset = 4; offset + 32 <= size(call); offset += 32) {
    const value = hexToBigInt(sliceHex(call, offset, offset + 32));
    if (value >= deadline - SETTLER_TIME_BOUND_LOOKBACK && value < deadline) {
      throw new ZeroExQuoteShortTimeBoundError({
        path,
        word: (offset - 4) / 32,
        value,
        deadline,
      });
    }
  }
}

// Returns the candidate action lists of a SELECT action, refusing one that does not decode or nests too deep.
function readSettlerSelectCandidates(data: Hex, depth: number) {
  let candidates: readonly (readonly Hex[])[];
  try {
    [, , , candidates] = decodeFunctionData({
      abi: zeroExSettlerSelectAbi,
      data,
    }).args;
  } catch (cause) {
    throw new ZeroExQuoteMalformedCalldataError(
      { reason: "Settler SELECT does not decode" },
      { cause },
    );
  }
  if (depth === SETTLER_SELECT_MAX_DEPTH) {
    throw new ZeroExQuoteMalformedCalldataError({
      reason: `Settler SELECT nested deeper than ${SETTLER_SELECT_MAX_DEPTH} levels`,
    });
  }
  return candidates;
}

// Walks Settler's `execute` actions and every SELECT candidate, accepting only AMM actions, the permit of the first
// top-level action when it carries `deadline`, a top-level NATIVE_CHECK or ATTEST reaching `deadline`, and opaque
// calls with no shorter time bound. Settler runs a permit (VIP) action only at index 0 (Settler.sol:173-178), and
// reverts past the permit deadline (Permit2Payment.sol:484), NATIVE_CHECK's deadline (Settler.sol:44-52) and
// ATTEST's (Attest.sol:73), all at 0x-settler 243fb92.
function assertSettlerActions(
  actions: readonly Hex[],
  {
    deadline,
    depth,
    path,
  }: {
    readonly deadline: bigint;
    readonly depth: number;
    readonly path: string;
  },
) {
  for (const [index, data] of actions.entries()) {
    const at = `${path}[${index}]`;
    const selector = data.slice(0, 10).toLowerCase() as Hex;
    const entry = SETTLER_ACTIONS[selector];
    if (entry === undefined) {
      throw new ZeroExQuoteUnsupportedActionError({ selector, path: at });
    }
    const [kind, action] = entry;
    if (kind === "amm") {
      continue;
    }
    if (kind === "signedOrder") {
      throw new ZeroExQuoteSignedOrderActionError({ action, path: at });
    }
    if (kind === "opaqueCall") {
      assertNoShortTimeBound(data, { action, path: at, deadline });
      continue;
    }
    if (kind === "select") {
      for (const [candidate, candidateActions] of readSettlerSelectCandidates(
        data,
        depth,
      ).entries()) {
        assertSettlerActions(candidateActions, {
          deadline,
          depth: depth + 1,
          path: `${at}.candidates[${candidate}]`,
        });
      }
      continue;
    }
    if (depth > 0 || (kind === "permit" && index > 0)) {
      throw new ZeroExQuoteUnsupportedActionError({ selector, path: at });
    }
    const actual = readSettlerWord(data, {
      word: kind === "permit" ? 4 : 0,
      action,
    });
    if (kind === "permit" ? actual !== deadline : actual < deadline) {
      throw new ZeroExQuoteDeadlineMismatchError({
        expected: deadline,
        actual,
        action,
      });
    }
  }
}

// Returns the quote's output floor and sell amount (`maxSellAmount` for an exact output), refusing a quote that lacks
// either before any calldata is decoded, so a swap whose calldata does not decode still carries both.
function readZeroExQuoteAmounts(quote: ZeroExQuote) {
  if (typeof quote.buyAmount !== "bigint") {
    throw new InvalidBigIntInputError("quote.buyAmount", quote.buyAmount);
  }
  const exactOutput = quote.mode === "exactOutput";
  const quotedMinAmountOut = exactOutput ? quote.buyAmount : quote.minBuyAmount;
  if (typeof quotedMinAmountOut !== "bigint") {
    throw new InvalidBigIntInputError("quote.minBuyAmount", quotedMinAmountOut);
  }
  const quotedSellAmount = exactOutput ? quote.maxSellAmount : quote.sellAmount;
  if (typeof quotedSellAmount !== "bigint") {
    throw new InvalidBigIntInputError(
      exactOutput ? "quote.maxSellAmount" : "quote.sellAmount",
      quotedSellAmount,
    );
  }
  return { quotedMinAmountOut, quotedSellAmount };
}

// Refuses a malformed swap input cap or deadline before any quote field is read.
function validateZeroExSwapBounds(maxSwapInput: bigint, deadline: bigint) {
  if (typeof maxSwapInput !== "bigint") {
    throw new InvalidBigIntInputError("maxSwapInput", maxSwapInput);
  }
  if (maxSwapInput <= 0n) {
    throw new NonPositiveInputError("maxSwapInput", maxSwapInput);
  }
  validateUint256Field("maxSwapInput", maxSwapInput);
  if (typeof deadline !== "bigint") {
    throw new InvalidBigIntInputError("deadline", deadline);
  }
  validateDeadline(deadline);
}

function tryDecodeSettlerExecute(data: Hex) {
  try {
    return decodeFunctionData({ abi: zeroExSettlerAbi, data }).args;
  } catch {
    // Falls through to the other entry points.
  }
  let functionName: string;
  try {
    ({ functionName } = decodeFunctionData({
      abi: zeroExSettlerOtherEntryPointsAbi,
      data,
    }));
  } catch {
    return undefined;
  }
  throw new ZeroExQuoteMalformedCalldataError({
    reason: `Settler entry point is ${functionName}, not execute`,
  });
}

/**
 * Validates a 0x quote for a ZeroExLeverageBundlesV1 action and returns it as a {@link ValidatedZeroExSwap}.
 *
 * The bundle runs `swapData` through AllowanceHolder unchecked and only measures its own balance changes
 * (ZeroExLeverageBundlesV1.sol:385-408), so this is the SDK's check of the calldata. It is strict on the envelope:
 * the quote's chain, mode and tokens, its taker and txOrigin, no native value, and a call to AllowanceHolder. Every
 * calldata layer must decode, whichever leverage bundle takes the quote: a layer that does not refuses with
 * `ZeroExQuoteUndecodableCalldataError`, and a decoded layer that does not match refuses the swap.
 * - AllowanceHolder layer: the `exec` call's operator and target are the same Settler, pulling the sell token, at most
 *   the action's swap input cap and exactly the quote's sell amount (`maxSellAmount` for an exact output).
 * - Settler layer: the `exec` data is Settler's taker-submitted `execute`, whose slippage pays the bundle in the buy
 *   token with a minimum output at least the quote's floor. Another recognized entry point (`executeWithPermit` or
 *   `executeMetaTxn`) refuses.
 * - Settler actions: every action, and every action of every `SELECT` candidate down to three levels, is classed by
 *   its selector, and anything not classed refuses. AMM actions pass. A signed-order fill (`RFQ`, `RFQ_VIP`, `BEBOP`,
 *   any `METATXN_*`) refuses at any depth, since its maker's expiry can come before the leverage deadline. The permit
 *   action (`TRANSFER_FROM` and the `*_VIP` actions) may only be the first top-level action, where Settler runs it,
 *   and its deadline must equal `deadline`. `NATIVE_CHECK` and `ATTEST` may only be top-level, with a deadline of at
 *   least `deadline`. An opaque `BASIC` or `BASIC_PUSH` call refuses when any 32-byte word of its data reads as a
 *   time bound in the hour and day before `deadline`; one equal to `deadline` is how 0x writes router deadlines. The
 *   scan cannot tell a deadline from another value, so an ordinary amount in that window refuses too; a new quote
 *   clears it only when its calldata differs, so a fixed value such as the caller's amount needs another amount, a
 *   later retry or a no-swap exit. A
 *   `SELECT` that does not decode, or nests more than three levels deep, refuses.
 * So every time bound the calldata shows reaches `deadline`, whichever sources 0x routes through; this is the
 * backstop for a short-lived source 0x adds after `ZERO_EX_LEVERAGE_EXCLUDED_SOURCES`. A venue whose validity depends
 * on an offchain keeper, with no time bound in the calldata, is kept out only by the sources `fetchZeroExQuote`
 * excludes. In every case the bundle's onchain bounds (`spent <= maxIn`, `received >= minOut`)
 * still bind what the swap does inside Settler. A slippage struct that is all zero, which 0x sends for some
 * single-pool routes, is accepted: Settler then checks no output, and the bundle's `received >= minOut` check
 * protects the swap. The leverage limits compare the swap's worst price with the market oracle: a Lever refuses past
 * the bound, while a Delever or a Close only reports the deviation. Whether that Settler is 0x's official one, and
 * whether 0x paused it, is not checked here; the bundle's bounds limit what the swap can lose.
 *
 * The quote's `chainId`, `taker` and `txOrigin` are also checked against the action's chain, the leverage
 * bundle and the action's `txOrigin` (`userAddress` by default), but these are request-context checks: `fetchZeroExQuote` fills them from its own request,
 * so they show what was asked for, not whom 0x built the calldata for. The quote's `blockNumber` is not checked
 * either: a quote has no age limit here beyond the leverage deadline the builders sign. Pure and synchronous:
 * builders call it again on every build.
 *
 * @param params - Validation parameters.
 * @param params.quote - Quote returned by `fetchZeroExQuote`.
 * @param params.kind - Swap the action needs.
 * @param params.chainId - Chain of the action.
 * @param params.marketParams - Market of the action.
 * @param params.userAddress - Account whose position the action changes (`msg.sender`).
 * @param params.txOrigin - Transaction origin the quote must have been requested for, when it differs from the user,
 *   such as a Safe's executing owner or an ERC-4337 bundler sending the outer transaction. Defaults to `userAddress`.
 * @param params.maxSwapInput - Largest amount of the sell token the action lets the swap spend: the swap input
 *   cap the transaction enforces: `maxIn` of the bundle's swap, as the builder signs it. When that cap comes from
 *   the quote, such as an exact-output quote's `maxSellAmount`, validation only proves that the calldata stays within
 *   the signed limit; deciding whether the quoted price is acceptable stays with the caller.
 * @param params.deadline - Deadline the action signs, in seconds: for the leverage builders, the leverage data's
 *   block timestamp plus one hour. Fetch the quote with the same `deadline`: the permit must carry it, and every other
 *   time bound the Settler actions show must reach it.
 * @returns The quote with its swap calldata, its Settler, its swap input and its Settler minimum output.
 * @throws {LeverageUnsupportedChainError} when the chain has no AllowanceHolder at its Cancun address or no
 *   registered leverage bundle.
 * @throws {ZeroExQuoteChainMismatchError} when the quote is for another chain.
 * @throws {ZeroExQuoteInvalidModeError} when the quote mode is unrecognized.
 * @throws {ZeroExQuoteTypeMismatchError} when the quote mode is not the one the action requires.
 * @throws {ZeroExQuoteTokenMismatchError} when the quote, the AllowanceHolder token or Settler's buy token is
 *   not the action's sell or buy token.
 * @throws {ZeroExExactOutputUnsupportedError} when an exact-output action swaps a native and wrapped-native pair.
 * @throws {ZeroExQuoteTakerMismatchError} when the quote's taker is not the leverage bundle.
 * @throws {ZeroExQuoteTxOriginMismatchError} when the quote's txOrigin is not `txOrigin`, or the user by default.
 * @throws {ZeroExInvalidTxOriginError} when `txOrigin` is given and is not a valid address.
 * @throws {ZeroExQuoteNonZeroValueError} when the quote sends native value.
 * @throws {ZeroExQuoteTargetMismatchError} when the quote does not call AllowanceHolder.
 * @throws {ZeroExUnknownSwapKindError} when `kind` is not one of the four leverage swap kinds.
 * @throws {InvalidBigIntInputError} when `maxSwapInput`, the quote's `buyAmount`, its floor (`minBuyAmount` for an
 *   exact input, `buyAmount` for an exact output) or its sell amount (`sellAmount` for an exact input, `maxSellAmount` for an
 *   exact output) is missing or not a bigint, before any calldata is decoded.
 * @throws {NonPositiveInputError} when `maxSwapInput` is not positive.
 * @throws {InputExceedsMaxError} when `maxSwapInput` exceeds `uint256`.
 * @throws {InvalidBigIntInputError} when `deadline` is missing or not a bigint.
 * @throws {NonPositiveInputError} when `deadline` is not positive.
 * @throws {InputExceedsMaxError} when `deadline` exceeds `uint256`.
 * @throws {ZeroExSettlerOperatorTargetMismatchError} when the AllowanceHolder target is not the operator.
 * @throws {ZeroExQuoteAmountExceedsCapError} when AllowanceHolder may pull more than `maxSwapInput`.
 * @throws {ZeroExQuoteSellAmountMismatchError} when AllowanceHolder pulls another amount than the quote's sell
 *   amount.
 * @throws {ZeroExQuoteMalformedCalldataError} when the Settler layer decodes as an entry point other than `execute`,
 *   a permit, `NATIVE_CHECK` or `ATTEST` action is too short to hold its deadline, a `BASIC` or `BASIC_PUSH` action
 *   does not decode, or a `SELECT` action does not decode or nests deeper than three levels.
 * @throws {ZeroExQuoteUndecodableCalldataError} when the AllowanceHolder or Settler layer does not decode.
 * @throws {ZeroExQuoteSignedOrderActionError} when a Settler action, or one in a `SELECT` candidate, fills a signed
 *   order (`RFQ`, `RFQ_VIP`, `BEBOP` or any `METATXN_*` action).
 * @throws {ZeroExQuoteUnsupportedActionError} when a Settler action is not one the SDK classes, or stands where it may
 *   not: a permit action other than the first top-level one, or a `NATIVE_CHECK` or `ATTEST` in a `SELECT` candidate.
 * @throws {ZeroExQuoteShortTimeBoundError} when a `BASIC` or `BASIC_PUSH` call holds a word that looks like a deadline
 *   before `deadline`.
 * @throws {ZeroExQuoteDeadlineMismatchError} when the permit deadline is not `deadline`, or a `NATIVE_CHECK` or
 *   `ATTEST` deadline is below it.
 * @throws {ZeroExQuoteRecipientMismatchError} when the Settler slippage pays anyone but the leverage bundle.
 * @throws {ZeroExQuoteMinAmountOutMismatchError} when the Settler slippage's minimum output is zero or below the
 *   quote's floor (`minBuyAmount` for an exact input, `buyAmount` for an exact output).
 * @example
 * ```ts
 * import { fetchZeroExQuote, validateZeroExQuote } from "@morpho-org/morpho-sdk";
 * import { isBlueZeroExLeverageChain } from "@morpho-org/morpho-sdk/addresses";
 *
 * declare const marketParams: { loanToken: `0x${string}`; collateralToken: `0x${string}` };
 * declare const userAddress: `0x${string}`;
 * // Swap input cap the transaction enforces: the bundle's `maxIn`, as the builder signs it. The leverage builders
 * // derive it from the action's limits (a Lever's `maxSwapIn`, a Delever's `maxCollateralToSell`, a Close's
 * // `maxCollateralIn`); a direct caller must bound it on its own, not copy it from the quote.
 * declare const maxSwapInput: bigint;
 * // Deadline the action signs, in seconds: the leverage builders sign the leverage data's block timestamp plus one hour.
 * declare const deadline: bigint;
 *
 * // Leverage needs a ZeroExLeverageBundlesV1 registered on the chain. None ships yet: register a verified
 * // address with `registerCustomAddresses` first, or the call throws LeverageUnsupportedChainError before any request.
 * if (!isBlueZeroExLeverageChain(8453)) throw new Error("No leverage bundle is registered on Base yet.");
 * const quote = await fetchZeroExQuote({
 *   chainId: 8453,
 *   kind: "lever",
 *   marketParams,
 *   userAddress,
 *   amount: 10n ** 18n,
 *   slippage: 5_000_000_000_000_000n,
 *   deadline,
 *   apiKey: process.env.ZEROEX_API_KEY!,
 * });
 * const swap = validateZeroExQuote({
 *   quote,
 *   kind: "lever",
 *   chainId: 8453,
 *   marketParams,
 *   userAddress,
 *   maxSwapInput,
 *   deadline,
 * });
 * ```
 */
export function validateZeroExQuote(params: {
  readonly quote: ZeroExQuote;
  readonly kind: ZeroExLeverageSwapKind;
  readonly chainId: number;
  readonly marketParams: Pick<MarketParams, "loanToken" | "collateralToken">;
  readonly userAddress: Address;
  readonly txOrigin?: Address;
  readonly maxSwapInput: bigint;
  readonly deadline: bigint;
}): ValidatedZeroExSwap {
  const { quote, chainId, userAddress, maxSwapInput, deadline } = params;
  const bundle = getZeroExLeverageBundle(chainId);
  const txOrigin = resolveZeroExTxOrigin(params.txOrigin, userAddress);
  validateZeroExSwapBounds(maxSwapInput, deadline);

  if (quote.chainId !== chainId) {
    throw new ZeroExQuoteChainMismatchError({
      expected: chainId,
      actual: quote.chainId,
    });
  }

  const route = getZeroExSwapRoute(params.kind, params.marketParams);
  const mode = readZeroExQuoteMode(quote.mode);
  if (mode !== route.mode) {
    throw new ZeroExQuoteTypeMismatchError({
      expected: route.mode,
      actual: mode,
    });
  }
  if (!isAddressEqual(quote.sellToken, route.sellToken)) {
    throw new ZeroExQuoteTokenMismatchError({
      field: "sellToken",
      expected: route.sellToken,
      actual: quote.sellToken,
    });
  }
  if (!isAddressEqual(quote.buyToken, route.buyToken)) {
    throw new ZeroExQuoteTokenMismatchError({
      field: "buyToken",
      expected: route.buyToken,
      actual: quote.buyToken,
    });
  }
  validateZeroExExactOutputPair({ chainId, ...route });

  if (!isAddressEqual(quote.taker, bundle)) {
    throw new ZeroExQuoteTakerMismatchError({
      expected: bundle,
      actual: quote.taker,
    });
  }
  if (!isAddressEqual(quote.txOrigin, txOrigin)) {
    throw new ZeroExQuoteTxOriginMismatchError({
      expected: txOrigin,
      actual: quote.txOrigin,
    });
  }
  if (quote.transaction.value !== 0n) {
    throw new ZeroExQuoteNonZeroValueError(quote.transaction.value);
  }
  if (!isAddressEqual(quote.transaction.to, ZERO_EX_ALLOWANCE_HOLDER_ADDRESS)) {
    throw new ZeroExQuoteTargetMismatchError({
      expected: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      actual: quote.transaction.to,
    });
  }
  // Checked before decoding, so a quote without a floor or a sell amount is refused whether or not it decodes.
  const { quotedMinAmountOut, quotedSellAmount } =
    readZeroExQuoteAmounts(quote);
  const exec = tryDecodeAllowanceHolderExec(quote.transaction.data);
  if (exec === undefined) {
    throw new ZeroExQuoteUndecodableCalldataError({
      layer: "allowanceHolder",
      bundle,
    });
  }
  const [operator, token, amount, target, settlerData] = exec;

  if (!isAddressEqual(target, operator)) {
    throw new ZeroExSettlerOperatorTargetMismatchError({ operator, target });
  }
  if (!isAddressEqual(token, route.sellToken)) {
    throw new ZeroExQuoteTokenMismatchError({
      field: "sellToken",
      expected: route.sellToken,
      actual: token,
    });
  }
  if (amount > maxSwapInput) {
    throw new ZeroExQuoteAmountExceedsCapError({ amount, cap: maxSwapInput });
  }

  if (amount !== quotedSellAmount) {
    throw new ZeroExQuoteSellAmountMismatchError({
      expected: quotedSellAmount,
      actual: amount,
    });
  }

  const execute = tryDecodeSettlerExecute(settlerData);
  if (execute === undefined) {
    throw new ZeroExQuoteUndecodableCalldataError({
      layer: "settler",
      bundle,
    });
  }
  const [{ recipient, buyToken, minAmountOut }, actions] = execute;
  assertSettlerActions(actions, { deadline, depth: 0, path: "" });
  const validated = {
    ...quote,
    settler: operator,
    swapData: quote.transaction.data,
    swapInput: amount,
    settlerMinAmountOut: minAmountOut,
  } as ValidatedZeroExSwap;
  if (
    isAddressEqual(recipient, zeroAddress) &&
    isAddressEqual(buyToken, zeroAddress) &&
    minAmountOut === 0n
  ) {
    return validated;
  }
  if (!isAddressEqual(recipient, bundle)) {
    throw new ZeroExQuoteRecipientMismatchError({
      expected: bundle,
      actual: recipient,
    });
  }
  if (!isAddressEqual(buyToken, route.buyToken)) {
    throw new ZeroExQuoteTokenMismatchError({
      field: "buyToken",
      expected: route.buyToken,
      actual: buyToken,
    });
  }
  if (minAmountOut === 0n || minAmountOut < quotedMinAmountOut) {
    throw new ZeroExQuoteMinAmountOutMismatchError({
      expected: quotedMinAmountOut,
      actual: minAmountOut,
    });
  }
  return validated;
}
