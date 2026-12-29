import type { MarketParams } from '@morpho-org/blue-sdk';

import {
  getChainAddresses,
  isZeroExLeverageChain,
  MathLib,
  NATIVE_ADDRESS,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  ZERO_EX_ALLOWANCE_HOLDER_CHAIN_IDS,
} from '@morpho-org/morpho-ts';
import {
  type Address,
  decodeFunctionData,
  erc20Abi,
  getAbiItem,
  getAddress,
  type Hex,
  hexToBigInt,
  isAddress,
  isAddressEqual,
  size,
  sliceHex,
  toFunctionSelector,
  zeroAddress,
} from 'viem';

import type {
  LeverageActionSwapFee,
  ValidatedZeroExSwap,
  ValidatedZeroExSwapData,
  ZeroExLeverageSwapKind,
  ZeroExQuote,
  ZeroExQuoteFee,
  ZeroExQuoteMode,
  ZeroExSwapFee,
} from '../types/zeroEx.js';

import {
  zeroExAllowanceHolderAbi,
  zeroExSettlerAbi,
  zeroExSettlerBasicAbi,
  zeroExSettlerOtherEntryPointsAbi,
  zeroExSettlerSelectAbi,
} from '../abis.js';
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
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExQuoteTakerMismatchError,
  ZeroExQuoteTargetMismatchError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteTxOriginMismatchError,
  ZeroExQuoteTypeMismatchError,
  ZeroExQuoteUndeclaredPayoutError,
  ZeroExQuoteUnpaidZeroExFeeError,
  ZeroExQuoteUndecodableCalldataError,
  ZeroExQuoteUnsupportedActionError,
  ZeroExSettlerOperatorTargetMismatchError,
  ZeroExSwapFeePctExceededError,
  ZeroExSwapFeePrecisionError,
  ZeroExSwapFeeRecipientMissingError,
  ZeroExUnknownSwapKindError,
} from '../types/index.js';
import { LEVERAGE_DEADLINE_WINDOW, LEVERAGE_MAX_SWAP_FEE_PCT } from './constant.js';
import { validateDeadline, validateUint256Field } from './validate.js';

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

// One part per million, WAD-scaled: the step of a swap fee, which 0x and Settler count in parts per million.
const WAD_PER_PPM = MathLib.WAD / ZERO_EX_SLIPPAGE_PPM;

/**
 * Validates the optional integrator swap fee of a leverage action and returns it, or `undefined` without a fee. A
 * zero or omitted `swapFeePct` means no fee, whatever `swapFeeRecipient` is.
 *
 * @internal
 * @param params - Fee inputs.
 * @param params.swapFeePct - Optional share of the swap input, WAD-scaled.
 * @param params.swapFeeRecipient - Account the fee is paid to; required with a positive `swapFeePct`.
 * @param bundle - The chain's leverage bundle, refused as recipient; not checked when omitted.
 * @returns The fee, or `undefined` when `swapFeePct` is zero or omitted.
 * @throws {InvalidBigIntInputError} when `swapFeePct` is given and is not a bigint.
 * @throws {ZeroExSwapFeePctExceededError} when `swapFeePct` is negative or above `LEVERAGE_MAX_SWAP_FEE_PCT`.
 * @throws {ZeroExSwapFeePrecisionError} when `swapFeePct` is not a whole number of parts per million.
 * @throws {ZeroExSwapFeeRecipientMissingError} when a positive `swapFeePct` has no recipient, the zero address, the
 *   leverage bundle or a value that is not an address.
 */
export function validateZeroExSwapFee(
  params: {
    readonly swapFeePct?: bigint;
    readonly swapFeeRecipient?: Address;
  },
  bundle?: Address,
): ZeroExSwapFee | undefined {
  const { swapFeePct: pct, swapFeeRecipient: recipient } = params;
  if (pct === undefined) {
    return undefined;
  }
  if (typeof pct !== 'bigint') {
    throw new InvalidBigIntInputError('swapFeePct', pct);
  }
  if (pct < 0n || pct > LEVERAGE_MAX_SWAP_FEE_PCT) {
    throw new ZeroExSwapFeePctExceededError({
      pct,
      max: LEVERAGE_MAX_SWAP_FEE_PCT,
    });
  }
  if (pct === 0n) {
    return undefined;
  }
  if (pct % WAD_PER_PPM !== 0n) {
    throw new ZeroExSwapFeePrecisionError(pct);
  }
  if (
    typeof recipient !== 'string' ||
    !isAddress(recipient, { strict: false }) ||
    isAddressEqual(recipient, zeroAddress) ||
    // A transfer to the bundle reads as a refund, so a fee paid to it could never be matched.
    (bundle !== undefined && isAddressEqual(recipient, bundle))
  ) {
    throw new ZeroExSwapFeeRecipientMissingError(recipient);
  }
  return { pct, recipient };
}

/**
 * Converts a validated WAD-scaled swap fee to the parts per million 0x and Settler charge in. Exact: a validated fee
 * is a whole number of parts per million.
 *
 * @internal
 * @param pct - Swap fee, WAD-scaled, as `validateZeroExSwapFee` returns it.
 * @returns The fee in parts per million.
 */
export const toZeroExSwapFeePpm = (pct: bigint): bigint => pct / WAD_PER_PPM;

/**
 * Returns the most the integrator fee of a leverage swap takes from the swap input, in the token the swap sells:
 * `floor(swapInput * swapFeePct / WAD)`. It is not the recipient's exact payout: Settler transfers its share of the
 * balance it holds at execution minus one unit (Basic.sol:54 at 0x-settler 243fb92), so the recipient can receive one
 * unit less, or more when the Settler already holds the token. `simulate()` in `@morpho-org/evm-simulation` checks
 * the actual payout. The fee is charged on the whole swap input the bundle approves, including the part of an
 * exact-output quote's `maxSellAmount` that the swap gives back, and is part of that input, not on top of it.
 *
 * @param swapInput - Amount of the sell token the bundle approves for the swap: a Lever's `maxSwapIn`, a Delever's
 *   `maxCollateralToSell` or a Close's `maxCollateralIn`.
 * @param swapFeePct - Fee share, WAD-scaled.
 * @returns The most the fee takes from `swapInput`, in sell-token base units, rounded down.
 * @example
 * ```ts
 * import { getZeroExSwapFeeAssets } from "@morpho-org/morpho-sdk";
 *
 * getZeroExSwapFeeAssets(1_487_328_597n, 10_000_000_000_000_000n); // 14_873_285n
 * ```
 */
export const getZeroExSwapFeeAssets = (swapInput: bigint, swapFeePct: bigint): bigint =>
  (swapInput * swapFeePct) / MathLib.WAD;

/**
 * Returns the `swapFee` entry of a leverage action's `args` for a validated swap: empty without a fee.
 *
 * @internal
 * @param swap - Swap `validateZeroExQuote` returned.
 * @returns `{ swapFee }` when the swap pays an integrator fee, else `{}`.
 */
export const leverageActionSwapFee = (
  swap: ValidatedZeroExSwap,
): { readonly swapFee?: LeverageActionSwapFee } =>
  swap.swapFee === undefined
    ? {}
    : {
        swapFee: {
          recipient: getAddress(swap.swapFee.recipient),
          token: getAddress(swap.sellToken),
          assets: swap.swapFeeAssets,
          pct: swap.swapFee.pct,
        },
      };

/** @internal Returns a recognized SDK quote mode, rejecting malformed runtime inputs. */
export function readZeroExQuoteMode(mode: unknown): ZeroExQuoteMode {
  if (mode !== 'exactInput' && mode !== 'exactOutput') {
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
 * @see https://github.com/morpho-org/bundles/blob/9fc07a30ec2b490dcde8e2289e4e11351bba9f82/src/leverage/ZeroExLeverageBundlesV1.sol#L61
 * @see https://github.com/morpho-org/bundles/blob/9fc07a30ec2b490dcde8e2289e4e11351bba9f82/src/leverage/ZeroExLeverageBundlesV1.sol#L129
 * @see https://github.com/morpho-org/bundles/blob/9fc07a30ec2b490dcde8e2289e4e11351bba9f82/src/leverage/ZeroExLeverageBundlesV1.sol#L160-L162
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
  marketParams: Pick<MarketParams, 'loanToken' | 'collateralToken'>,
): ZeroExSwapRoute {
  switch (kind) {
    case 'lever':
      return {
        mode: 'exactOutput',
        sellToken: marketParams.loanToken,
        buyToken: marketParams.collateralToken,
      };
    case 'closeKeepCollateral':
    case 'deleverExactOutput':
      return {
        mode: 'exactOutput',
        sellToken: marketParams.collateralToken,
        buyToken: marketParams.loanToken,
      };
    case 'delever':
      return {
        mode: 'exactInput',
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
      reason: 'noAllowanceHolder',
    });
  }
  const bundle = getChainAddresses(chainId).bundles?.zeroExLeverageBundlesV1;
  if (bundle == null || !isZeroExLeverageChain(chainId)) {
    throw new LeverageUnsupportedChainError({ chainId, reason: 'noBundle' });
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
  if (mode !== 'exactOutput') {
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
  if (typeof txOrigin !== 'string' || !isAddress(txOrigin, { strict: false })) {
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
    readonly ['permit' | 'signedOrder' | 'timeCheck' | 'opaqueCall' | 'select' | 'amm', string]
  >
> = Object.fromEntries(
  (
    [
      ['permit', 'TRANSFER_FROM(address,((address,uint256),uint256,uint256),bytes)'],
      ['permit', 'UNISWAPV3_VIP(address,((address,uint256),uint256,uint256),bytes,bytes,uint256)'],
      [
        'permit',
        'UNISWAPV4_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,bytes,uint256)',
      ],
      [
        'permit',
        'BALANCERV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,bytes,uint256)',
      ],
      [
        'permit',
        'PANCAKE_INFINITY_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,bytes,uint256)',
      ],
      [
        'permit',
        'CURVE_TRICRYPTO_VIP(address,((address,uint256),uint256,uint256),uint80,bytes,uint256)',
      ],
      [
        'permit',
        'EKUBOV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,bytes,uint256)',
      ],
      [
        'signedOrder',
        'RFQ(address,((address,uint256),uint256,uint256),address,bytes,address,uint256)',
      ],
      [
        'signedOrder',
        'RFQ_VIP(address,((address,uint256),uint256,uint256),((address,uint256),uint256,uint256),address,bytes,bytes)',
      ],
      [
        'signedOrder',
        'BEBOP(address,address,(uint256,address,uint256,address,uint256,uint256,uint256),(bytes,uint256),uint256)',
      ],
      ['signedOrder', 'METATXN_TRANSFER_FROM(address,((address,uint256),uint256,uint256))'],
      [
        'signedOrder',
        'METATXN_RFQ_VIP(address,((address,uint256),uint256,uint256),((address,uint256),uint256,uint256),address,bytes)',
      ],
      [
        'signedOrder',
        'METATXN_RFQ_VIP(address,((address,uint256),uint256,uint256),address,bytes,((address,uint256),uint256,uint256))',
      ],
      [
        'signedOrder',
        'METATXN_UNISWAPV4_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_UNISWAPV4_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)',
      ],
      [
        'signedOrder',
        'METATXN_UNISWAPV4_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_BALANCERV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_BALANCERV3_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)',
      ],
      [
        'signedOrder',
        'METATXN_PANCAKE_INFINITY_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_PANCAKE_INFINITY_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)',
      ],
      [
        'signedOrder',
        'METATXN_PANCAKE_INFINITY_VIP(address,((address,uint256),uint256,uint256),uint8,bool,uint256,uint256,bytes,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_UNISWAPV3_VIP(address,((address,uint256),uint256,uint256),bytes,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_UNISWAPV3_VIP(address,bytes,((address,uint256),uint256,uint256),uint256)',
      ],
      [
        'signedOrder',
        'METATXN_CURVE_TRICRYPTO_VIP(address,((address,uint256),uint256,uint256),uint80,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_CURVE_TRICRYPTO_VIP(address,uint80,((address,uint256),uint256,uint256),uint256)',
      ],
      [
        'signedOrder',
        'METATXN_EKUBOV3_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_EKUBOV3_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)',
      ],
      [
        'signedOrder',
        'METATXN_MAVERICKV2_VIP(address,bytes32,bool,((address,uint256),uint256,uint256),int32,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_MAVERICKV2_VIP(address,((address,uint256),uint256,uint256),bytes32,bool,int32,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_MAVERICKV2_VIP(address,bytes32,bool,((address,uint256),uint256,uint256),uint256)',
      ],
      [
        'signedOrder',
        'METATXN_EKUBO_VIP(address,bool,uint256,uint256,bytes,((address,uint256),uint256,uint256),uint256)',
      ],
      [
        'signedOrder',
        'METATXN_EKUBO_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)',
      ],
      [
        'signedOrder',
        'METATXN_TSUNAMI_VIP(address,((address,uint256),uint256,uint256),bool,uint256,uint256,bytes,uint256)',
      ],
      ['timeCheck', 'NATIVE_CHECK(uint256,uint256)'],
      ['timeCheck', 'ATTEST(uint256,bytes32,bytes32)'],
      ['opaqueCall', 'BASIC(address,uint256,address,uint256,bytes)'],
      ['opaqueCall', 'BASIC_PUSH(address,uint256,address,uint256,bytes)'],
      ['select', 'SELECT(uint256,address,uint256[],bytes[][])'],
      ['amm', 'UNISWAPV2(address,address,uint256,address,uint24,uint256)'],
      ['amm', 'UNISWAPV3(address,uint256,bytes,uint256)'],
      ['amm', 'UNISWAPV4(address,address,uint256,uint8,bool,uint256,uint256,bytes,uint256)'],
      ['amm', 'BALANCERV3(address,address,uint256,bool,uint256,uint256,bytes,uint256)'],
      ['amm', 'PANCAKE_INFINITY(address,address,uint256,uint8,bool,uint256,uint256,bytes,uint256)'],
      ['amm', 'EKUBO(address,address,uint256,bool,uint256,uint256,bytes,uint256)'],
      ['amm', 'EKUBOV3(address,address,uint256,bool,uint256,uint256,bytes,uint256)'],
      ['amm', 'MAVERICKV2(address,address,uint256,address,bool,int32,uint256)'],
      ['amm', 'VELODROME(address,uint256,address,uint24,uint256)'],
      ['amm', 'DODOV1(address,uint256,address,bool,uint256)'],
      ['amm', 'DODOV2(address,address,uint256,address,bool,uint256)'],
      ['amm', 'MAKERPSM(address,uint256,bool,uint256,address,address)'],
      ['amm', 'FLUXPOOL(address,uint256,bytes32,bool,uint256)'],
      ['amm', 'HANJI(address,uint256,address,uint256,uint256,bool,uint256,uint256)'],
      ['amm', 'DEEPSTATE(address,uint256,address,uint256,int32,uint256)'],
      ['amm', 'POSITIVE_SLIPPAGE(address,address,uint256,uint256,uint256)'],
      ['amm', 'CHECK_SLIPPAGE(bool)'],
    ] as const
  ).map(([kind, signature]) => [
    toFunctionSelector(signature),
    [kind, signature.slice(0, signature.indexOf('('))] as const,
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
      { reason: 'Settler SELECT does not decode' },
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
    if (kind === 'amm') {
      continue;
    }
    if (kind === 'signedOrder') {
      throw new ZeroExQuoteSignedOrderActionError({ action, path: at });
    }
    if (kind === 'opaqueCall') {
      assertNoShortTimeBound(data, { action, path: at, deadline });
      continue;
    }
    if (kind === 'select') {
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
    if (depth > 0 || (kind === 'permit' && index > 0)) {
      throw new ZeroExQuoteUnsupportedActionError({ selector, path: at });
    }
    const actual = readSettlerWord(data, {
      word: kind === 'permit' ? 4 : 0,
      action,
    });
    if (kind === 'permit' ? actual !== deadline : actual < deadline) {
      throw new ZeroExQuoteDeadlineMismatchError({
        expected: deadline,
        actual,
        action,
      });
    }
  }
}

const ERC20_TRANSFER_SELECTOR = toFunctionSelector(getAbiItem({ abi: erc20Abi, name: 'transfer' }));
// Offset of the amount in `transfer(address,uint256)` calldata, where Settler writes the share of its balance.
const ERC20_TRANSFER_AMOUNT_OFFSET = 36n;

// Returns the account a BASIC or BASIC_PUSH action pays when it is a `transfer` of the sell or the buy token called
// on the token itself, with the action's fields; `undefined` for any other call.
function readSettlerTokenTransfer(
  data: Hex,
  tokens: readonly Address[],
): { token: Address; pool: Address; ppm: bigint; offset: bigint; to: Address } | undefined {
  let decoded: readonly [Address, bigint, Address, bigint, Hex];
  try {
    decoded = decodeFunctionData({ abi: zeroExSettlerBasicAbi, data }).args;
  } catch {
    // assertNoShortTimeBound already refused an action that does not decode.
    return undefined;
  }
  const [token, ppm, pool, offset, call] = decoded;
  if (
    !tokens.some((candidate) => isAddressEqual(candidate, pool)) ||
    call.slice(0, 10).toLowerCase() !== ERC20_TRANSFER_SELECTOR
  ) {
    return undefined;
  }
  let to: Address;
  try {
    [to] = decodeFunctionData({ abi: erc20Abi, data: call }).args as [Address, bigint];
  } catch (cause) {
    throw new ZeroExQuoteMalformedCalldataError(
      { reason: 'Settler BASIC token transfer does not decode' },
      { cause },
    );
  }
  // Settler writes its amount into the call at `offset` unless the action names no sell token (Basic.sol:48-60 at
  // 0x-settler 243fb92): anywhere but the amount argument it would overwrite the selector or the recipient.
  if (!isAddressEqual(token, zeroAddress) && offset !== ERC20_TRANSFER_AMOUNT_OFFSET) {
    throw new ZeroExQuoteMalformedCalldataError({
      reason: `Settler BASIC token transfer writes its amount at offset ${offset}, outside the amount argument`,
    });
  }
  return { token, pool, ppm, offset, to };
}

type ExpectedZeroExFee = Pick<ZeroExQuoteFee, 'token' | 'amount'>;

function pullsWholeSwapInput(
  data: Hex,
  {
    sellToken,
    settler,
    swapInput,
  }: {
    readonly sellToken: Address;
    readonly settler: Address;
    readonly swapInput: bigint;
  },
) {
  const [, action] = SETTLER_ACTIONS[data.slice(0, 10).toLowerCase() as Hex] ?? [];
  const pull = { word: 0, action: 'TRANSFER_FROM' };
  return (
    action === 'TRANSFER_FROM' &&
    readSettlerWord(data, pull) === BigInt(settler) &&
    readSettlerWord(data, { ...pull, word: 1 }) === BigInt(sellToken) &&
    readSettlerWord(data, { ...pull, word: 2 }) === swapInput
  );
}

// Share of a buy-token 0x fee its reported amount may differ by from the calldata rate applied to the quoted output.
// 0x estimates that amount offchain from a gross output that is not the quote's `buyAmount` plus the fee: across
// the quotes recorded in test/fixtures/zeroExSwapFeeQuotes the two differ by at most 0.036% of the fee. 1% leaves
// room for a wider gap between 0x's two estimates while still refusing a calldata rate more than 1% above the
// reported one (15 ppm at 0x's 1,500 ppm). The check adds one base unit for rounding, which exceeds 1% only on a
// fee of under 100 base units.
const ZERO_EX_BUY_FEE_TOLERANCE_DIVISOR = 100n;

// Whether the calldata rate `ppm` is the one the reported 0x fee implies on `assets`, within `tolerance` units.
// What Settler pays is `ppm` of its balance at execution, whatever amount the quote reports.
function matchesZeroExFee(
  fee: ExpectedZeroExFee | undefined,
  {
    token,
    assets,
    ppm,
    tolerance = 1n,
  }: {
    readonly token: Address;
    readonly assets: bigint;
    readonly ppm: bigint;
    readonly tolerance?: bigint;
  },
) {
  if (
    fee == null ||
    typeof fee.amount !== 'bigint' ||
    fee.amount <= 0n ||
    typeof fee.token !== 'string' ||
    !isAddress(fee.token, { strict: false }) ||
    !isAddressEqual(fee.token, token)
  ) {
    return false;
  }
  const nominal = (assets * ppm) / ZERO_EX_SLIPPAGE_PPM;
  return (
    ppm > 0n &&
    ppm <= toZeroExSwapFeePpm(LEVERAGE_MAX_SWAP_FEE_PCT) &&
    fee.amount <= getZeroExSwapFeeAssets(assets, LEVERAGE_MAX_SWAP_FEE_PCT) &&
    nominal <= fee.amount + tolerance &&
    fee.amount <= nominal + tolerance
  );
}

function isBuyTokenFeePosition(
  actions: readonly Hex[],
  {
    index,
    sellToken,
    bundle,
    swapFee,
  }: { index: number; sellToken: Address; bundle: Address; swapFee: ZeroExSwapFee | undefined },
) {
  if (index <= (swapFee === undefined ? 1 : 2)) {
    return false;
  }
  const firstSettlement = actions.findIndex(
    (data) => SETTLER_ACTIONS[data.slice(0, 10).toLowerCase()]?.[1] === 'CHECK_SLIPPAGE',
  );
  if (firstSettlement !== -1) {
    return index + 1 === firstSettlement;
  }
  return actions.slice(index + 1).every((data) => {
    const transfer = readSettlerTokenTransfer(data, [sellToken]);
    return transfer !== undefined && isAddressEqual(transfer.to, bundle);
  });
}

// Refuses third-party payouts at every depth except the declared integrator fee and one matching 0x fee.
// Settler computes the fee as `(balance - 1) * ppm / 1e6` rounded down
// (Basic.sol:54 at 0x-settler 243fb92; `fastSpendableBalance` keeps one unit back), and at index 1 the balance is
// the swap input plus what the Settler held before, usually the one unit it keeps of each token it trades. So the
// fee is `floor(swapInput * pct / WAD)` then, one unit less at most when the Settler held none, and never takes more
// than that from the swap input. Returns `floor(swapInput * pct / WAD)`, or zero without a declared fee, and the rate of
// the matched 0x fee, if any.
function assertSettlerPayouts(
  actions: readonly Hex[],
  context: {
    readonly sellToken: Address;
    readonly buyToken: Address;
    readonly bundle: Address;
    readonly settler: Address;
    readonly swapInput: bigint;
    readonly swapFee: ZeroExSwapFee | undefined;
    readonly zeroExFee: ExpectedZeroExFee | undefined;
    readonly buyFeeNetAmount: bigint | undefined;
  },
): Pick<ValidatedZeroExSwapData, 'swapFeeAssets' | 'zeroExFeePpm'> {
  const { sellToken, buyToken, bundle, settler, swapInput, swapFee, zeroExFee } = context;
  let feePaid = false;
  let zeroExFeePpm: bigint | undefined;
  const walk = (
    list: readonly Hex[],
    { depth, path }: { readonly depth: number; readonly path: string },
  ) => {
    for (const [index, data] of list.entries()) {
      const at = `${path}[${index}]`;
      const [kind, action] = SETTLER_ACTIONS[data.slice(0, 10).toLowerCase() as Hex] ?? [];
      if (kind === 'select') {
        for (const [candidate, candidateActions] of readSettlerSelectCandidates(
          data,
          depth,
        ).entries()) {
          walk(candidateActions, {
            depth: depth + 1,
            path: `${at}.candidates[${candidate}]`,
          });
        }
        continue;
      }
      if (kind !== 'opaqueCall') {
        continue;
      }
      const transfer = readSettlerTokenTransfer(data, [sellToken, buyToken]);
      if (
        transfer === undefined ||
        isAddressEqual(transfer.to, bundle) ||
        isAddressEqual(transfer.to, settler)
      ) {
        continue;
      }
      const isTokenBasic =
        action === 'BASIC' &&
        isAddressEqual(transfer.token, transfer.pool) &&
        transfer.offset === ERC20_TRANSFER_AMOUNT_OFFSET;
      const isSellTokenBasic = isTokenBasic && isAddressEqual(transfer.token, sellToken);
      if (swapFee === undefined || !isAddressEqual(transfer.to, swapFee.recipient)) {
        if (
          depth === 0 &&
          zeroExFeePpm === undefined &&
          ((isSellTokenBasic &&
            (swapFee === undefined ? index === 1 : index === 2 && feePaid) &&
            pullsWholeSwapInput(list[0] as Hex, context) &&
            matchesZeroExFee(zeroExFee, {
              token: sellToken,
              assets: swapInput,
              ppm: transfer.ppm,
            })) ||
            (isTokenBasic &&
              isAddressEqual(transfer.token, buyToken) &&
              context.buyFeeNetAmount !== undefined &&
              typeof zeroExFee?.amount === 'bigint' &&
              isBuyTokenFeePosition(list, { ...context, index }) &&
              matchesZeroExFee(zeroExFee, {
                token: buyToken,
                assets: context.buyFeeNetAmount + zeroExFee.amount,
                ppm: transfer.ppm,
                tolerance: zeroExFee.amount / ZERO_EX_BUY_FEE_TOLERANCE_DIVISOR + 1n,
              })))
        ) {
          zeroExFeePpm = transfer.ppm;
          continue;
        }
        throw new ZeroExQuoteUndeclaredPayoutError({
          token: transfer.pool,
          recipient: transfer.to,
          path: at,
          zeroExFeeReported: zeroExFee !== undefined,
        });
      }
      if (feePaid || depth > 0 || index !== 1) {
        throw new ZeroExQuoteSwapFeeMismatchError({
          field: 'calldata',
          expected: `one BASIC transfer of ${toZeroExSwapFeePpm(swapFee.pct)} ppm of "${sellToken}" to "${swapFee.recipient}" as the second top-level action`,
          actual: `transfer on "${transfer.pool}" to "${transfer.to}" at ${at}`,
        });
      }
      const pullsWholeInput = pullsWholeSwapInput(list[0] as Hex, context);
      const ppm = toZeroExSwapFeePpm(swapFee.pct);
      const expected = `BASIC transfer of ${ppm} ppm of "${sellToken}" to "${swapFee.recipient}" after a TRANSFER_FROM of "${swapInput}" to the Settler`;
      if (!pullsWholeInput || !isSellTokenBasic || transfer.ppm !== ppm) {
        throw new ZeroExQuoteSwapFeeMismatchError({
          field: 'calldata',
          expected,
          actual: `${action} transfer on "${transfer.pool}" of ${transfer.ppm} ppm of "${transfer.token}" to "${transfer.to}" at offset ${transfer.offset}${pullsWholeInput ? '' : ', not after a TRANSFER_FROM of the swap input to the Settler'}`,
        });
      }
      feePaid = true;
    }
  };
  if (swapFee !== undefined && isAddressEqual(swapFee.recipient, settler)) {
    // A transfer to the Settler reads as an internal move, so a fee paid to it could never be matched.
    throw new ZeroExSwapFeeRecipientMissingError(swapFee.recipient);
  }
  walk(actions, { depth: 0, path: '' });
  if (
    typeof zeroExFee?.amount === 'bigint' &&
    zeroExFee.amount > 0n &&
    zeroExFeePpm === undefined
  ) {
    // A reported fee no checked action pays would be taken somewhere this walk does not read.
    throw new ZeroExQuoteUnpaidZeroExFeeError({
      token: zeroExFee.token,
      amount: zeroExFee.amount,
    });
  }
  const zeroExFeeRate = zeroExFeePpm === undefined ? {} : { zeroExFeePpm };
  if (swapFee === undefined) {
    return { swapFeeAssets: 0n, ...zeroExFeeRate };
  }
  if (!feePaid) {
    throw new ZeroExQuoteSwapFeeMismatchError({
      field: 'calldata',
      expected: `BASIC transfer of ${toZeroExSwapFeePpm(swapFee.pct)} ppm of "${sellToken}" to "${swapFee.recipient}"`,
      actual: 'none',
    });
  }
  return { swapFeeAssets: getZeroExSwapFeeAssets(swapInput, swapFee.pct), ...zeroExFeeRate };
}

// Unvalidated quote fields go in an error message only as a string or a bigint: `String()` can throw on anything else.
const printable = (value: unknown) =>
  typeof value === 'string' || typeof value === 'bigint' ? String(value) : 'unknown';

// Refuses a quote requested with another swap fee than the action declares, or with one when it declares none.
function assertQuoteSwapFee(
  quoted: ZeroExSwapFee | undefined,
  declared: ZeroExSwapFee | undefined,
) {
  const declaredPct = declared?.pct ?? 0n;
  // `null`, a primitive or an array is no fee declaration: refused instead of read as a quote without a fee.
  if (
    quoted !== undefined &&
    (typeof quoted !== 'object' || quoted === null || Array.isArray(quoted))
  ) {
    throw new ZeroExQuoteSwapFeeMismatchError({
      field: 'pct',
      expected: declared === undefined ? 'none' : String(declaredPct),
      actual: 'unknown',
    });
  }
  const quotedPct = quoted?.pct ?? 0n;
  if (quotedPct !== declaredPct) {
    throw new ZeroExQuoteSwapFeeMismatchError({
      field: 'pct',
      expected: declared === undefined ? 'none' : String(declaredPct),
      actual: quoted === undefined ? 'none' : printable(quotedPct),
    });
  }
  if (
    declared !== undefined &&
    (typeof quoted?.recipient !== 'string' ||
      !isAddress(quoted.recipient, { strict: false }) ||
      !isAddressEqual(quoted.recipient, declared.recipient))
  ) {
    throw new ZeroExQuoteSwapFeeMismatchError({
      field: 'recipient',
      expected: declared.recipient,
      actual: printable(quoted?.recipient),
    });
  }
}

// Returns the quote's output floor and sell amount (`maxSellAmount` for an exact output), refusing a quote that lacks
// either before any calldata is decoded, so a swap whose calldata does not decode still carries both.
function readZeroExQuoteAmounts(quote: ZeroExQuote) {
  if (typeof quote.buyAmount !== 'bigint') {
    throw new InvalidBigIntInputError('quote.buyAmount', quote.buyAmount);
  }
  const exactOutput = quote.mode === 'exactOutput';
  const quotedMinAmountOut = exactOutput ? quote.buyAmount : quote.minBuyAmount;
  if (typeof quotedMinAmountOut !== 'bigint') {
    throw new InvalidBigIntInputError('quote.minBuyAmount', quotedMinAmountOut);
  }
  const quotedSellAmount = exactOutput ? quote.maxSellAmount : quote.sellAmount;
  if (typeof quotedSellAmount !== 'bigint') {
    throw new InvalidBigIntInputError(
      exactOutput ? 'quote.maxSellAmount' : 'quote.sellAmount',
      quotedSellAmount,
    );
  }
  return { quotedMinAmountOut, quotedSellAmount };
}

// Refuses a malformed swap input cap or deadline before any quote field is read.
function validateZeroExSwapBounds(maxSwapInput: bigint, deadline: bigint) {
  if (typeof maxSwapInput !== 'bigint') {
    throw new InvalidBigIntInputError('maxSwapInput', maxSwapInput);
  }
  if (maxSwapInput <= 0n) {
    throw new NonPositiveInputError('maxSwapInput', maxSwapInput);
  }
  validateUint256Field('maxSwapInput', maxSwapInput);
  if (typeof deadline !== 'bigint') {
    throw new InvalidBigIntInputError('deadline', deadline);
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
 * - Payouts: for `BASIC` or `BASIC_PUSH` transfers of the sell or buy token, only transfers to the declared
 *   integrator fee recipient are checked against the fee terms (`swapFeePct`,
 *   `swapFeeRecipient`): the second top-level action, right after a `TRANSFER_FROM` that pulls the whole swap input
 *   into the Settler, must then be a `BASIC` transfer of exactly that share of the sell token to that recipient. The
 *   fee then takes at most `floor(swapInput * swapFeePct / WAD)` from the swap input, returned as `swapFeeAssets`:
 *   it is charged on the whole input the bundle approves and is part of it. That is a cap on the input, not a
 *   guaranteed payout: the Settler's starting balance is not read here, and it pays its share of its balance minus
 *   one unit, so the recipient can receive one unit less, or more when the Settler already holds the token. A missing
 *   or incorrect declared fee, or an additional transfer to its recipient, is refused. Other direct third-party
 *   transfers are refused except one top-level `BASIC` paying 0x's own fee, which the quote reports as
 *   `fees.zeroExFee`, for any leverage swap, at a rate of at most 10%. Its recipient is not checked: 0x publishes
 *   no record of the account it pays, and the rate and the signed bounds limit what the payout takes whoever
 *   receives it. A sell-token fee follows the full-input pull or the validated
 *   integrator fee, and the reported amount must be that rate of the swap input within one base unit. A buy-token
 *   fee sits just before output settlement, and the reported amount must be that rate of the quoted buy amount plus
 *   the fee within 1% plus one base unit: 0x estimates it offchain from an output the quote does not carry, so it cannot be matched to
 *   the unit. A calldata rate more than 1% above the reported one refuses, except on a fee of a few base units, where the one-unit allowance dominates. What Settler pays is that rate of its
 *   balance when the action runs, whatever amount the quote reports; on an exact-output swap that balance is the
 *   whole output before the excess is swapped back, so the payout is usually above the reported amount. The output
 *   floor remains net of the fee: Settler checks its balance after the fee, and the bundle checks what it actually
 *   receives. A reported fee that no such transfer pays refuses with `ZeroExQuoteUnpaidZeroExFeeError`.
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
 * @param params.swapFeePct - Optional integrator fee the action declares, as a WAD-scaled share of the swap input: a
 *   multiple of `1e12`, at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Zero or omitted declares no fee. The quote must
 *   have been fetched with the same fee.
 * @param params.swapFeeRecipient - Account the fee is paid to; required with a positive `swapFeePct`.
 * @returns The quote with its swap calldata, its Settler, its swap input, its Settler minimum output and the most
 *   its swap fee takes from that input.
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
 * @throws {InvalidBigIntInputError} when `swapFeePct` is given and is not a bigint.
 * @throws {ZeroExSwapFeePctExceededError} when `swapFeePct` is negative or above `LEVERAGE_MAX_SWAP_FEE_PCT`.
 * @throws {ZeroExSwapFeePrecisionError} when `swapFeePct` is not a whole number of parts per million.
 * @throws {ZeroExSwapFeeRecipientMissingError} when a positive `swapFeePct` has no recipient, or its recipient is
 *   the zero address, the leverage bundle, the quote's Settler or a value that is not an address.
 * @throws {ZeroExQuoteSwapFeeMismatchError} when the quote was requested with another fee or recipient than
 *   declared (`pct`, `recipient`), or its calldata does not encode exactly the declared fee (`calldata`).
 * @throws {ZeroExQuoteUndeclaredPayoutError} when a direct third-party Settler transfer matches neither fee.
 * @throws {ZeroExQuoteUnpaidZeroExFeeError} when a reported 0x fee is paid by no checked Settler transfer.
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
 * // Leverage needs a ZeroExLeverageBundlesV1 registered on the chain. Base ships one; on a chain that ships none,
 * // register a verified one with `registerCustomAddresses` first, or the call throws LeverageUnsupportedChainError
 * // before any request.
 * if (!isBlueZeroExLeverageChain(8453)) throw new Error("No leverage bundle is registered on Base.");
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
  readonly marketParams: Pick<MarketParams, 'loanToken' | 'collateralToken'>;
  readonly userAddress: Address;
  readonly txOrigin?: Address;
  readonly maxSwapInput: bigint;
  readonly deadline: bigint;
  readonly swapFeePct?: bigint;
  readonly swapFeeRecipient?: Address;
}): ValidatedZeroExSwap {
  const { quote, chainId, userAddress, maxSwapInput, deadline } = params;
  const bundle = getZeroExLeverageBundle(chainId);
  const txOrigin = resolveZeroExTxOrigin(params.txOrigin, userAddress);
  const swapFee = validateZeroExSwapFee(params, bundle);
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
      field: 'sellToken',
      expected: route.sellToken,
      actual: quote.sellToken,
    });
  }
  if (!isAddressEqual(quote.buyToken, route.buyToken)) {
    throw new ZeroExQuoteTokenMismatchError({
      field: 'buyToken',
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
  assertQuoteSwapFee(quote.swapFee, swapFee);
  // Read once: the bytes returned as `swapData` are the bytes checked, even when the quote exposes them by getter.
  const { to, value, data: swapData } = quote.transaction;
  if (value !== 0n) {
    throw new ZeroExQuoteNonZeroValueError(value);
  }
  if (!isAddressEqual(to, ZERO_EX_ALLOWANCE_HOLDER_ADDRESS)) {
    throw new ZeroExQuoteTargetMismatchError({
      expected: ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
      actual: to,
    });
  }
  // Checked before decoding, so a quote without a floor or a sell amount is refused whether or not it decodes.
  const { quotedMinAmountOut, quotedSellAmount } = readZeroExQuoteAmounts(quote);
  const checked = checkZeroExSwapData({
    swapData,
    bundle,
    route,
    maxSwapInput,
    swapInput: quotedSellAmount,
    minAmountOut: quotedMinAmountOut,
    deadline,
    swapFee,
    zeroExFee: quote.fees?.zeroExFee ?? undefined,
    buyFeeNetAmount: readBuyFeeNetAmount({
      minAmountOut: quotedMinAmountOut,
      buyAmount: quote.buyAmount,
    }),
  });
  return {
    ...quote,
    // The fee and tokens just checked against the calldata, not whatever the spread copied from the caller's object.
    swapFee,
    sellToken: route.sellToken,
    buyToken: route.buyToken,
    transaction: { to, value, data: swapData },
    swapData,
    ...checked,
  } as ValidatedZeroExSwap;
}

// Net buy amount a buy-token 0x fee is measured against: the quote's `buyAmount`, never below the signed floor.
function readBuyFeeNetAmount({
  minAmountOut,
  buyAmount,
}: {
  minAmountOut: bigint;
  buyAmount?: bigint | undefined;
}) {
  return minAmountOut > 0n && typeof buyAmount === 'bigint' && buyAmount >= minAmountOut
    ? buyAmount
    : undefined;
}

// Decodes swapData's AllowanceHolder exec and Settler execute layers and checks them against the action's route,
// swap input cap, exact swap input, output floor and deadline. Shared by validateZeroExQuote and
// validateZeroExSwapData so both refuse the same calldata.
function checkZeroExSwapData(params: {
  readonly swapData: Hex;
  readonly bundle: Address;
  readonly route: ZeroExSwapRoute;
  readonly maxSwapInput: bigint;
  readonly swapInput: bigint;
  readonly minAmountOut: bigint;
  readonly deadline: bigint;
  readonly swapFee: ZeroExSwapFee | undefined;
  readonly zeroExFee: ExpectedZeroExFee | undefined;
  readonly buyFeeNetAmount: bigint | undefined;
}): Omit<ValidatedZeroExSwapData, 'sellToken'> {
  const { bundle, route, maxSwapInput, deadline } = params;
  const exec = tryDecodeAllowanceHolderExec(params.swapData);
  if (exec === undefined) {
    throw new ZeroExQuoteUndecodableCalldataError({
      layer: 'allowanceHolder',
      bundle,
    });
  }
  const [operator, token, amount, target, settlerData] = exec;

  if (!isAddressEqual(target, operator)) {
    throw new ZeroExSettlerOperatorTargetMismatchError({ operator, target });
  }
  if (!isAddressEqual(token, route.sellToken)) {
    throw new ZeroExQuoteTokenMismatchError({
      field: 'sellToken',
      expected: route.sellToken,
      actual: token,
    });
  }
  if (amount > maxSwapInput) {
    throw new ZeroExQuoteAmountExceedsCapError({ amount, cap: maxSwapInput });
  }

  if (amount !== params.swapInput) {
    throw new ZeroExQuoteSellAmountMismatchError({
      expected: params.swapInput,
      actual: amount,
    });
  }

  const execute = tryDecodeSettlerExecute(settlerData);
  if (execute === undefined) {
    throw new ZeroExQuoteUndecodableCalldataError({
      layer: 'settler',
      bundle,
    });
  }
  const [{ recipient, buyToken, minAmountOut }, actions] = execute;
  assertSettlerActions(actions, { deadline, depth: 0, path: '' });
  // Runs last, so an envelope or slippage mismatch is reported before a payout one.
  const checked = () => ({
    settler: operator,
    swapInput: amount,
    settlerMinAmountOut: minAmountOut,
    ...assertSettlerPayouts(actions, {
      sellToken: route.sellToken,
      buyToken: route.buyToken,
      bundle,
      settler: operator,
      swapInput: amount,
      swapFee: params.swapFee,
      zeroExFee: params.zeroExFee,
      buyFeeNetAmount: params.buyFeeNetAmount,
    }),
  });
  if (
    isAddressEqual(recipient, zeroAddress) &&
    isAddressEqual(buyToken, zeroAddress) &&
    minAmountOut === 0n
  ) {
    return checked();
  }
  if (!isAddressEqual(recipient, bundle)) {
    throw new ZeroExQuoteRecipientMismatchError({
      expected: bundle,
      actual: recipient,
    });
  }
  if (!isAddressEqual(buyToken, route.buyToken)) {
    throw new ZeroExQuoteTokenMismatchError({
      field: 'buyToken',
      expected: route.buyToken,
      actual: buyToken,
    });
  }
  if (minAmountOut === 0n || minAmountOut < params.minAmountOut) {
    throw new ZeroExQuoteMinAmountOutMismatchError({
      expected: params.minAmountOut,
      actual: minAmountOut,
    });
  }
  return checked();
}

/**
 * Validates the `swapData` of a signed ZeroExLeverageBundlesV1 call without the 0x quote it came from, with the same
 * calldata checks as {@link validateZeroExQuote}: a verifier that holds only the transaction and the bounds the user
 * agreed to refuses exactly the swaps the builders refuse.
 *
 * Every layer must decode: AllowanceHolder `exec` with the same Settler as operator and target, pulling the route's
 * sell token, exactly `swapInput` and at most `maxSwapInput`; then Settler `execute`, whose actions are walked as
 * {@link validateZeroExQuote} describes (AMM actions only, no signed-order fill, the permit first with `deadline`,
 * every other time bound at or after `deadline`), and whose slippage, unless all zero, pays the registered bundle in
 * the route's buy token at least `minAmountOut`. The quote envelope checks (chain, mode, taker, txOrigin, value and
 * AllowanceHolder target) have no counterpart here: `swapData` is the call the bundle forwards to AllowanceHolder.
 * Pure and synchronous; whether the Settler is 0x's official one, and whether it is paused, is not checked.
 *
 * @param params - Validation parameters.
 * @param params.swapData - The `swapData` argument of the bundle call: AllowanceHolder `exec` calldata.
 * @param params.kind - Swap the action needs: `lever` for a Lever, `delever` for a Delever built from an exact-input
 *   quote, `deleverExactOutput` for a Delever built from an exact-output quote (the kind `blueDelever` picks from the
 *   quote's mode), or `closeKeepCollateral` for a Close.
 * @param params.chainId - Chain of the action, whose registered bundle must receive the swap's output.
 * @param params.marketParams - Market whose tokens the swap trades.
 * @param params.maxSwapInput - Swap input cap the call signs: a Lever's `loanAssets + maxBorrowAssets -
 *   penaltyAssets`, a Delever's `maxCollateralToSell` or a Close's `maxCollateralIn`.
 * @param params.swapInput - Exact amount AllowanceHolder must let Settler pull: the builders sign the quote's sell
 *   amount, which is the cap itself.
 * @param params.minAmountOut - Floor the Settler's minimum output must reach: a Lever's `minCollateralToBuy`, a
 *   Delever's `minRepayAssets` or a Close's `minLoanOut`.
 * @param params.deadline - Deadline the call signs, in seconds.
 * @param params.swapFeePct - Integrator fee the signer agreed to, as `validateZeroExQuote` takes it: WAD-scaled, a
 *   whole number of parts per million, at most `LEVERAGE_MAX_SWAP_FEE_PCT`. Zero or omitted declares no integrator fee.
 * @param params.swapFeeRecipient - Account the fee is paid to; required with a positive `swapFeePct`.
 * @param params.zeroExFee - 0x fee reported by a separately approved quote (token and amount in base units). A
 *   buy-token fee on an exact-input Delever also requires that quote's `buyAmount` and is refused without it: the
 *   default, the signed minimum, is the quoted buy amount only for a Lever, an exact-output Delever and a Close. The swapData must pay this
 *   fee; when omitted, no direct third-party payout other than the declared integrator fee
 *   is allowed.
 * @returns The swap's Settler, input, Settler minimum output and the most its integrator fee takes from that input,
 *   in the sell token.
 * @throws {LeverageUnsupportedChainError} when the chain has no AllowanceHolder at its Cancun address or no registered
 *   leverage bundle.
 * @throws {ZeroExUnknownSwapKindError} when `kind` is not one of the four leverage swap kinds.
 * @throws {ZeroExExactOutputUnsupportedError} when an exact-output action swaps a native and wrapped-native pair.
 * @throws {InvalidBigIntInputError} when `maxSwapInput`, `swapInput`, `minAmountOut` or `deadline` is not a bigint.
 * @throws {NonPositiveInputError} when `maxSwapInput`, `swapInput`, `minAmountOut` or `deadline` is not positive.
 * @throws {InputExceedsMaxError} when `maxSwapInput`, `minAmountOut` or `deadline` exceeds `uint256`.
 * @throws {ZeroExQuoteUndecodableCalldataError} when the AllowanceHolder or Settler layer does not decode.
 * @throws {ZeroExSettlerOperatorTargetMismatchError} when the AllowanceHolder target is not the operator.
 * @throws {ZeroExQuoteTokenMismatchError} when the pulled token or Settler's buy token is not the route's.
 * @throws {ZeroExQuoteAmountExceedsCapError} when AllowanceHolder may pull more than `maxSwapInput`.
 * @throws {ZeroExQuoteSellAmountMismatchError} when AllowanceHolder pulls another amount than `swapInput`.
 * @throws {ZeroExQuoteMalformedCalldataError} when the Settler layer is another entry point than `execute` or an
 *   action is malformed.
 * @throws {ZeroExQuoteSignedOrderActionError} when a Settler action fills a signed order.
 * @throws {ZeroExQuoteUnsupportedActionError} when a Settler action is unknown or misplaced.
 * @throws {ZeroExQuoteShortTimeBoundError} when a `BASIC` or `BASIC_PUSH` word looks like a deadline before `deadline`.
 * @throws {ZeroExQuoteDeadlineMismatchError} when the permit deadline is not `deadline`, or a `NATIVE_CHECK` or
 *   `ATTEST` deadline is below it.
 * @throws {ZeroExQuoteRecipientMismatchError} when the Settler slippage pays anyone but the registered bundle.
 * @throws {ZeroExQuoteMinAmountOutMismatchError} when the Settler minimum output is zero or below `minAmountOut`.
 * @throws {ZeroExSwapFeePctExceededError} when `swapFeePct` is negative or above `LEVERAGE_MAX_SWAP_FEE_PCT`.
 * @throws {ZeroExSwapFeePrecisionError} when `swapFeePct` is not a whole number of parts per million.
 * @throws {ZeroExSwapFeeRecipientMissingError} when a positive `swapFeePct` has no recipient, or its recipient is
 *   the zero address, the leverage bundle, the swap's Settler or a value that is not an address.
 * @throws {ZeroExQuoteSwapFeeMismatchError} when the calldata is missing or misencodes the declared integrator fee.
 * @throws {ZeroExQuoteUndeclaredPayoutError} when a direct third-party Settler transfer matches neither fee.
 * @throws {ZeroExQuoteUnpaidZeroExFeeError} when a reported 0x fee is paid by no checked Settler transfer.
 * @example
 * ```ts
 * import { validateZeroExSwapData } from "@morpho-org/morpho-sdk";
 *
 * declare const marketParams: { loanToken: `0x${string}`; collateralToken: `0x${string}` };
 * // Arguments decoded from a signed zeroExLeverageBundlesV1Delever call.
 * declare const swapData: `0x${string}`;
 * declare const maxCollateralToSell: bigint;
 * declare const minRepayAssets: bigint;
 * declare const deadline: bigint;
 *
 * const swap = validateZeroExSwapData({
 *   swapData,
 *   kind: "delever",
 *   chainId: 8453,
 *   marketParams,
 *   maxSwapInput: maxCollateralToSell,
 *   swapInput: maxCollateralToSell,
 *   minAmountOut: minRepayAssets,
 *   deadline,
 * });
 * console.log(swap.settler);
 * ```
 */
export function validateZeroExSwapData(params: {
  readonly swapData: Hex;
  readonly kind: ZeroExLeverageSwapKind;
  readonly chainId: number;
  readonly marketParams: Pick<MarketParams, 'loanToken' | 'collateralToken'>;
  readonly maxSwapInput: bigint;
  readonly swapInput: bigint;
  readonly minAmountOut: bigint;
  readonly deadline: bigint;
  readonly swapFeePct?: bigint;
  readonly swapFeeRecipient?: Address;
  readonly zeroExFee?: ExpectedZeroExFee & { readonly buyAmount?: bigint };
}): ValidatedZeroExSwapData {
  const { chainId, maxSwapInput, swapInput, minAmountOut, deadline } = params;
  const bundle = getZeroExLeverageBundle(chainId);
  const swapFee = validateZeroExSwapFee(params, bundle);
  validateZeroExSwapBounds(maxSwapInput, deadline);
  if (typeof swapInput !== 'bigint') {
    throw new InvalidBigIntInputError('swapInput', swapInput);
  }
  if (swapInput <= 0n) {
    throw new NonPositiveInputError('swapInput', swapInput);
  }
  if (typeof minAmountOut !== 'bigint') {
    throw new InvalidBigIntInputError('minAmountOut', minAmountOut);
  }
  if (minAmountOut <= 0n) {
    throw new NonPositiveInputError('minAmountOut', minAmountOut);
  }
  validateUint256Field('minAmountOut', minAmountOut);
  const route = getZeroExSwapRoute(params.kind, params.marketParams);
  validateZeroExExactOutputPair({ chainId, ...route });
  return {
    sellToken: route.sellToken,
    ...checkZeroExSwapData({
      swapData: params.swapData,
      bundle,
      route,
      maxSwapInput,
      swapInput,
      minAmountOut,
      deadline,
      swapFee,
      zeroExFee: params.zeroExFee,
      // An exact-input floor is below the quoted buy amount by the slippage, so it cannot stand in for it: without
      // `buyAmount` a buy-token fee is then refused.
      buyFeeNetAmount: readBuyFeeNetAmount({
        minAmountOut,
        buyAmount:
          params.zeroExFee?.buyAmount ?? (route.mode === 'exactOutput' ? minAmountOut : undefined),
      }),
    }),
  };
}
