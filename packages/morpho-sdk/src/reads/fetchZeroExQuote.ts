import type { MarketParams } from "@morpho-org/blue-sdk";
import { _try } from "@morpho-org/morpho-ts";
import {
  type Address,
  type Hex,
  isAddress,
  isAddressEqual,
  isHex,
  maxUint256,
} from "viem";
import {
  validateDeadline,
  validateSlippageTolerance,
  validateUint256Field,
} from "../helpers/validate.js";
import {
  getZeroExLeverageBundle,
  getZeroExSwapFeeAssets,
  getZeroExSwapRoute,
  resolveZeroExTxOrigin,
  toZeroExSlippagePpm,
  toZeroExSwapFeePpm,
  validateZeroExExactOutputPair,
  validateZeroExSwapFee,
} from "../helpers/zeroExQuote.js";
import {
  InvalidBigIntInputError,
  NonPositiveInputError,
  ZeroExQuoteMalformedResponseError,
  ZeroExQuoteNoLiquidityError,
  ZeroExQuoteRequestError,
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteTypeMismatchError,
} from "../types/index.js";
import type {
  ZeroExLeverageSwapKind,
  ZeroExQuote,
  ZeroExQuoteFee,
  ZeroExQuoteFees,
  ZeroExSwapFee,
} from "../types/zeroEx.js";

const ZERO_EX_QUOTE_URL = "https://api.0x.org/swap/allowance-holder/quote";
const ZERO_EX_API_VERSION = "v2";
/**
 * 0x liquidity sources `fetchZeroExQuote` excludes from every leverage quote, on every chain, as the `excludedSources`
 * request parameter. 0x (2026-12-02) confirmed that `0x_RFQ`, `Bebop`, `Swaap_V2` and `Native_V2` are its only
 * request-for-quote or otherwise short-lived sources, and that the `deadline` parameter does not filter them: their
 * fills carry the maker's own expiry. `Kipseli` is not on 0x's list, but recorded quotes through it carry the quote
 * block's timestamp as a time bound that `validateZeroExQuote` refuses, so it is excluded too. `Metric_V2` is excluded
 * on our own fork evidence: it is an oracle-fed venue whose calldata carries no time bound, and a replayed Base quote
 * routed through it reverts with `FeedStalled()` from ten seconds after the quote. A source 0x adds later is not
 * excluded here: `validateZeroExQuote` still refuses any signed-order fill or short time bound the calldata shows, but
 * not a venue that, like `Metric_V2`, goes stale without one.
 *
 * @example
 * ```ts
 * import { ZERO_EX_LEVERAGE_EXCLUDED_SOURCES } from "@morpho-org/morpho-sdk";
 *
 * ZERO_EX_LEVERAGE_EXCLUDED_SOURCES; // "0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2"
 * ```
 */
export const ZERO_EX_LEVERAGE_EXCLUDED_SOURCES =
  "0x_RFQ,Bebop,Swaap_V2,Native_V2,Kipseli,Metric_V2";

type JsonObject = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readObject(body: JsonObject, field: string): JsonObject {
  const value = body[field];
  if (!isObject(value)) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} is not an object`,
    });
  }
  return value;
}

function readString(body: JsonObject, field: string): string {
  const value = body[field];
  if (typeof value !== "string") {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} is not a string`,
    });
  }
  return value;
}

const UINT256_MAX_DIGITS = maxUint256.toString().length;

function readAmount(body: JsonObject, field: string): bigint {
  const value = readString(body, field);
  if (!/^\d+$/.test(value)) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} "${value}" is not a non-negative integer string`,
    });
  }
  if (value.length > UINT256_MAX_DIGITS) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: field + " has more than " + UINT256_MAX_DIGITS + " digits",
    });
  }
  const amount = BigInt(value);
  if (amount > maxUint256) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: field + " exceeds uint256",
    });
  }
  return amount;
}

function readAddress(body: JsonObject, field: string): Address {
  const value = readString(body, field);
  if (!isAddress(value, { strict: false })) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} "${value}" is not an address`,
    });
  }
  return value;
}

function readHex(body: JsonObject, field: string): Hex {
  const value = readString(body, field);
  // isHex accepts an odd number of digits, which is no calldata: it must hold whole bytes.
  if (!isHex(value) || value.length % 2 !== 0) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${field} is not hex data of whole bytes`,
    });
  }
  return value;
}

// Checks the integrator fee 0x reports (`fees.integratorFee`, and `fees.integratorFees` when present) against the
// requested one: none without a request, else one fee in the sell token of `floor(swapInput * pct / WAD)`, which 0x
// reports rounded to the nearest unit, so one unit above the floor is accepted. This reads 0x's own summary;
// `validateZeroExQuote` checks what the calldata pays.
function assertResponseSwapFee(
  body: JsonObject,
  {
    swapFee,
    sellToken,
    swapInput,
  }: {
    readonly swapFee: ZeroExSwapFee | undefined;
    readonly sellToken: Address;
    readonly swapInput: bigint;
  },
) {
  const fees = isObject(body.fees) ? body.fees : {};
  // Omitted or null summaries mean no fee; one that is present in another shape is refused, not read as absent.
  const malformed =
    (body.fees != null && !isObject(body.fees)) ||
    (fees.integratorFees != null && !Array.isArray(fees.integratorFees)) ||
    (fees.integratorFee != null && !isObject(fees.integratorFee));
  if (malformed) {
    throw new ZeroExQuoteSwapFeeMismatchError({
      field: "amount",
      expected:
        swapFee === undefined
          ? "none"
          : String(getZeroExSwapFeeAssets(swapInput, swapFee.pct)),
      actual: "unknown",
    });
  }
  const list = Array.isArray(fees.integratorFees) ? fees.integratorFees : [];
  const reported = fees.integratorFee ?? list[0] ?? null;
  if (swapFee === undefined) {
    if (reported !== null || list.length > 0) {
      throw new ZeroExQuoteSwapFeeMismatchError({
        field: "amount",
        expected: "none",
        actual:
          isObject(reported) && typeof reported.amount === "string"
            ? reported.amount
            : "unknown",
      });
    }
    return;
  }
  const expected = getZeroExSwapFeeAssets(swapInput, swapFee.pct);
  // A list that is present must hold the one fee: not several, and not none beside a reported `integratorFee`.
  const listed = Array.isArray(fees.integratorFees);
  if (!isObject(reported) || list.length > 1 || (listed && list.length === 0)) {
    throw new ZeroExQuoteSwapFeeMismatchError({
      field: "amount",
      expected: String(expected),
      actual: reported === null ? "none" : `${list.length} fees`,
    });
  }
  // 0x reports the fee twice, as `integratorFee` and as the one entry of `integratorFees`: both must match.
  for (const entry of [reported, ...list]) {
    if (!isObject(entry)) {
      throw new ZeroExQuoteSwapFeeMismatchError({
        field: "amount",
        expected: String(expected),
        actual: "unknown",
      });
    }
    const token = readAddress(entry, "token");
    if (!isAddressEqual(token, sellToken)) {
      throw new ZeroExQuoteSwapFeeMismatchError({
        field: "token",
        expected: sellToken,
        actual: token,
      });
    }
    const amount = readAmount(entry, "amount");
    // Both summaries describe the same fee, so they must agree before the rounding tolerance applies.
    const first = readAmount(reported, "amount");
    if (amount < expected || amount > expected + 1n || amount !== first) {
      throw new ZeroExQuoteSwapFeeMismatchError({
        field: "amount",
        expected: String(expected),
        actual:
          amount === first
            ? String(amount)
            : `integratorFee ${first}, integratorFees ${amount}`,
      });
    }
  }
}

// Reads one fee of 0x's summary; null or omitted means none, and any other shape is refused rather than dropped.
function readQuoteFee(value: unknown, field: string): ZeroExQuoteFee | null {
  if (value == null) {
    return null;
  }
  if (!isObject(value)) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `fees.${field} is not an object`,
    });
  }
  return {
    amount: readAmount(value, "amount"),
    token: readAddress(value, "token"),
    type: readString(value, "type"),
  };
}

// Runs after assertResponseSwapFee, which has already checked the integrator fee entries' token and amount and the
// summary's shape. Both integrator fee copies are read, so a `type` they disagree on is refused rather than shown.
function readQuoteFees(body: JsonObject): ZeroExQuoteFees {
  const fees = isObject(body.fees) ? body.fees : {};
  const list = Array.isArray(fees.integratorFees) ? fees.integratorFees : [];
  const integratorFee = readQuoteFee(fees.integratorFee, "integratorFee");
  const listed = readQuoteFee(list[0], "integratorFees[0]");
  if (
    integratorFee !== null &&
    listed !== null &&
    integratorFee.type !== listed.type
  ) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `fees.integratorFee type "${integratorFee.type}" differs from fees.integratorFees[0] type "${listed.type}"`,
    });
  }
  return {
    integratorFee: integratorFee ?? listed,
    zeroExFee: readQuoteFee(fees.zeroExFee, "zeroExFee"),
    gasFee: readQuoteFee(fees.gasFee, "gasFee"),
  };
}

async function readBody(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    throw new ZeroExQuoteRequestError(
      { status: response.ok ? null : response.status, code: null },
      { cause: error },
    );
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ZeroExQuoteMalformedResponseError(
      { reason: "body is not JSON" },
      { cause: error },
    );
  }
}

/**
 * Fetches the 0x allowance-holder quote for the swap of a ZeroExLeverageBundlesV1 action.
 *
 * The request is fixed by the action: taker and recipient the chain's leverage bundle, txOrigin the user unless
 * `txOrigin` names the sender of the outer onchain transaction (a Safe's executing owner, an ERC-4337 bundler), the
 * amount field the kind fixes (`buyAmount` in collateral units for Lever, in loan-token units for the keep-collateral
 * Close, `sellAmount` in collateral units for kind `delever`, and `buyAmount` in loan-token units, the least debt to
 * repay, for kind `deleverExactOutput`), and the caller's
 * slippage passed to 0x (rounded down to 0x's parts-per-million) as the tolerance 0x should quote with: a nonzero
 * slippage below one part per million (under 1e12, WAD-scaled) is sent as `slippagePpm` 0 without an error, so 0x
 * quotes it with no tolerance. It always sends {@link ZERO_EX_LEVERAGE_EXCLUDED_SOURCES} as `excludedSources`, the
 * sources 0x confirmed are request-for-quote or otherwise short-lived, plus Kipseli for its recorded time bound and
 * Metric_V2 for its oracle-fed fork evidence. It sends `deadline`, which 0x writes as the deadline of the permit its
 * Settler actions pull the sell token with, instead of its default of the quote block's timestamp plus 300 seconds,
 * and as the router deadlines of its AMM calls. Neither request parameter is
 * the guarantee on its own: `validateZeroExQuote` refuses a quote whose Settler actions fill a signed order or show a
 * time bound short of `deadline`. A venue whose validity depends on an offchain keeper, with no time bound in the
 * calldata, is kept out only by the excluded sources.
 * The fetch
 * never checks the response's amounts against an action bound: 0x applies that tolerance to its own minimum or
 * sell cap, and the action's swap input cap and output floor are enforced separately.
 * The response is parsed and checked against the request, but it stays untrusted: pass it to
 * `validateZeroExQuote`, which the leverage builders also run. The response's `blockNumber` and `zid` are kept
 * but never checked: the SDK sets no limit on a quote's age, and the only time bound is the leverage deadline the
 * builders sign (the leverage data block plus one hour). This is the one network boundary of the
 * leverage flow; the API key is only sent in the request header and never stored.
 *
 * @param params - Request parameters.
 * @param params.chainId - Chain of the action.
 * @param params.kind - Swap the action needs.
 * @param params.marketParams - Market of the action.
 * @param params.userAddress - Account whose position the action changes; the 0x `txOrigin` unless `txOrigin` is given.
 * @param params.txOrigin - Sender of the outer onchain transaction (its `tx.origin`), when it is not `userAddress`:
 *   the owner EOA that executes a Safe transaction, or the bundler that submits an ERC-4337 UserOperation, not the
 *   wallet's signer. Defaults to `userAddress`; build the action with the same value.
 * @param params.amount - Exact amount: the buy amount for exact-output swaps, the sell amount otherwise.
 * @param params.slippage - Slippage tolerance, WAD-scaled.
 * @param params.deadline - Permit deadline 0x writes into the quote, in seconds: the deadline the builder signs, the
 *   leverage data's block timestamp plus one hour, which `validateZeroExQuote` checks the quote against. 0x does not
 *   document this parameter. If 0x stops honoring it, `validateZeroExQuote` refuses every quote whose permit carries
 *   another deadline with `ZeroExQuoteDeadlineMismatchError`.
 * @param params.swapFeePct - Optional integrator fee, as a WAD-scaled share of the swap input: a multiple of `1e12`
 *   (0x charges whole parts per million), at most `LEVERAGE_MAX_SWAP_FEE_PCT` (10%). Zero or omitted requests no fee.
 *   0x takes it in the sell token (`swapFeeToken`), on the whole amount the bundle approves:
 *   `floor(swapInput * swapFeePct / WAD)`, with `swapInput` the quote's `maxSellAmount` (exact output) or `sellAmount`
 *   (exact input). The quote's bounds already include it. Build the action with the same fee.
 * @param params.swapFeeRecipient - Account 0x pays the fee to; required with a positive `swapFeePct`.
 * @param params.apiKey - 0x API key, sent as the `0x-api-key` header.
 * @param params.fetch - Fetch implementation. Defaults to the global `fetch`.
 * @param params.signal - Optional abort signal for the request. The fetch sets no timeout of its own, so pass one,
 *   e.g. `signal: AbortSignal.timeout(10_000)`.
 * @returns The parsed quote with its request context, and in `fees` the integrator, 0x and gas fees the response
 *   reports, each `null` when it reports none.
 * @throws {LeverageUnsupportedChainError} when the chain has no AllowanceHolder at its Cancun address or no
 *   registered leverage bundle.
 * @throws {InvalidBigIntInputError} when `amount`, `slippage` or `deadline` is missing or not a bigint.
 * @throws {NonPositiveInputError} when `amount` or `deadline` is not positive.
 * @throws {ZeroExInvalidTxOriginError} when `txOrigin` is given and is not a valid address.
 * @throws {InputExceedsMaxError} when `amount` or `deadline` exceeds `uint256`.
 * @throws {NegativeInputError} when `slippage` is negative.
 * @throws {ExcessiveSlippageToleranceError} when `slippage` is above `MAX_SLIPPAGE_TOLERANCE`.
 * @throws {ZeroExExactOutputUnsupportedError} when an exact-output swap trades a native and wrapped-native pair.
 * @throws {ZeroExUnknownSwapKindError} when `kind` is not one of the four leverage swap kinds.
 * @throws {ZeroExQuoteRequestError} when the request fails, or 0x answers with a non-2xx status. A body that
 *   fails to download, with the failure (such as the caller's abort) as `cause`, reports `status: null` on a 2xx
 *   response and keeps the status, with `code: null`, on a non-2xx one.
 * @throws {ZeroExQuoteNoLiquidityError} when 0x reports no liquidity.
 * @throws {ZeroExQuoteMalformedResponseError} when the response does not have the documented shape, does not
 *   echo the requested amount, reports a 0x or gas fee that is not an object with an `amount`, a `token` and a
 *   `type`, or reports an integrator fee copy (`integratorFee` or the `integratorFees` entry) without a `type`, or
 *   two copies whose `type` differs.
 * @throws {ZeroExQuoteTypeMismatchError} when 0x answers in another quote mode.
 * @throws {ZeroExQuoteTokenMismatchError} when 0x answers for other tokens.
 * @throws {ZeroExSwapFeePctExceededError} when `swapFeePct` is negative or above `LEVERAGE_MAX_SWAP_FEE_PCT`.
 * @throws {ZeroExSwapFeePrecisionError} when `swapFeePct` is not a whole number of parts per million.
 * @throws {ZeroExSwapFeeRecipientMissingError} when a positive `swapFeePct` has no recipient, or its recipient is
 *   the zero address, the leverage bundle or a value that is not an address.
 * @throws {ZeroExQuoteSwapFeeMismatchError} when 0x reports an integrator fee in another token (`token`) or of
 *   another amount (`amount`) than requested, several integrator fees, two copies that disagree, an integrator fee
 *   when none was requested, or no integrator fee when one was requested;
 *   also, with `actual: "unknown"`, when `fees` or `integratorFee` is present and not an object, `integratorFees` is
 *   present and not a list, or its entry is not an object.
 * @example
 * ```ts
 * import { fetchZeroExQuote } from "@morpho-org/morpho-sdk";
 * import { isBlueZeroExLeverageChain } from "@morpho-org/morpho-sdk/addresses";
 *
 * declare const marketParams: { loanToken: `0x${string}`; collateralToken: `0x${string}` };
 * declare const userAddress: `0x${string}`;
 * // Deadline the action signs, in seconds: the leverage builders sign the leverage data's block timestamp plus one hour.
 * declare const deadline: bigint;
 *
 * // Leverage needs a ZeroExLeverageBundlesV1 registered on the chain. None ships yet: register a verified
 * // address with `registerCustomAddresses` first, or the call throws LeverageUnsupportedChainError before any request.
 * if (!isBlueZeroExLeverageChain(8453)) throw new Error("No leverage bundle is registered on Base yet.");
 * const quote = await fetchZeroExQuote({
 *   chainId: 8453,
 *   kind: "delever",
 *   marketParams,
 *   userAddress,
 *   amount: 10n ** 18n,
 *   slippage: 5_000_000_000_000_000n,
 *   deadline,
 *   apiKey: process.env.ZEROEX_API_KEY!,
 *   signal: AbortSignal.timeout(10_000), // the fetch sets no timeout of its own
 * });
 * ```
 */
export async function fetchZeroExQuote(params: {
  readonly chainId: number;
  readonly kind: ZeroExLeverageSwapKind;
  readonly marketParams: Pick<MarketParams, "loanToken" | "collateralToken">;
  readonly userAddress: Address;
  readonly txOrigin?: Address;
  readonly amount: bigint;
  readonly slippage: bigint;
  readonly deadline: bigint;
  readonly swapFeePct?: bigint;
  readonly swapFeeRecipient?: Address;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
}): Promise<ZeroExQuote> {
  const { chainId, userAddress, amount, slippage, deadline } = params;
  const taker = getZeroExLeverageBundle(chainId);
  const txOrigin = resolveZeroExTxOrigin(params.txOrigin, userAddress);
  if (typeof amount !== "bigint") {
    throw new InvalidBigIntInputError("amount", amount);
  }
  if (amount <= 0n) {
    throw new NonPositiveInputError("amount", amount);
  }
  validateUint256Field("amount", amount);
  if (typeof slippage !== "bigint") {
    throw new InvalidBigIntInputError("slippage", slippage);
  }
  validateSlippageTolerance(slippage);
  if (typeof deadline !== "bigint") {
    throw new InvalidBigIntInputError("deadline", deadline);
  }
  validateDeadline(deadline);
  const swapFee = validateZeroExSwapFee(params, taker);
  const route = getZeroExSwapRoute(params.kind, params.marketParams);
  validateZeroExExactOutputPair({ chainId, ...route });

  const url = new URL(ZERO_EX_QUOTE_URL);
  url.search = new URLSearchParams({
    chainId: String(chainId),
    sellToken: route.sellToken,
    buyToken: route.buyToken,
    [route.mode === "exactOutput" ? "buyAmount" : "sellAmount"]: String(amount),
    taker,
    recipient: taker,
    txOrigin,
    slippagePpm: String(toZeroExSlippagePpm(slippage)),
    excludedSources: ZERO_EX_LEVERAGE_EXCLUDED_SOURCES,
    deadline: String(deadline),
    // The sell token, so the fee is a fixed share of the amount the bundle approves; see `swapFeePct`.
    ...(swapFee !== undefined && {
      swapFeeRecipient: swapFee.recipient,
      swapFeePpm: String(toZeroExSwapFeePpm(swapFee.pct)),
      swapFeeToken: route.sellToken,
    }),
  }).toString();

  let response: Response;
  try {
    response = await (params.fetch ?? fetch)(url, {
      headers: {
        "0x-api-key": params.apiKey,
        "0x-version": ZERO_EX_API_VERSION,
      },
      redirect: "error",
      signal: params.signal,
    });
  } catch (error) {
    throw new ZeroExQuoteRequestError(
      { status: null, code: null },
      { cause: error },
    );
  }
  if (!response.ok) {
    const text = await readBody(response);
    const body = _try(() => parseJson(text), ZeroExQuoteMalformedResponseError);
    throw new ZeroExQuoteRequestError({
      status: response.status,
      code: isObject(body) && typeof body.name === "string" ? body.name : null,
    });
  }

  const body = parseJson(await readBody(response));
  if (!isObject(body)) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: "body is not an object",
    });
  }
  if (body.liquidityAvailable !== true) {
    if (body.liquidityAvailable === false) {
      throw new ZeroExQuoteNoLiquidityError(route);
    }
    throw new ZeroExQuoteMalformedResponseError({
      reason: "liquidityAvailable is not a boolean",
    });
  }

  const mode = readString(body, "mode");
  if (mode !== "exact-in" && mode !== "exact-out") {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `mode "${mode}" is neither exact-in nor exact-out`,
    });
  }
  const quoteMode = mode === "exact-out" ? "exactOutput" : "exactInput";
  if (quoteMode !== route.mode) {
    throw new ZeroExQuoteTypeMismatchError({
      expected: route.mode,
      actual: quoteMode,
    });
  }
  const sellToken = readAddress(body, "sellToken");
  const buyToken = readAddress(body, "buyToken");
  for (const [field, actual] of [
    ["sellToken", sellToken],
    ["buyToken", buyToken],
  ] as const) {
    if (!isAddressEqual(actual, route[field])) {
      throw new ZeroExQuoteTokenMismatchError({
        field,
        expected: route[field],
        actual,
      });
    }
  }
  const amountField = route.mode === "exactOutput" ? "buyAmount" : "sellAmount";
  const returnedAmount = readAmount(body, amountField);
  if (returnedAmount !== amount) {
    throw new ZeroExQuoteMalformedResponseError({
      reason: `${amountField} "${returnedAmount}" differs from the requested "${amount}"`,
    });
  }

  const transaction = readObject(body, "transaction");
  const base = {
    chainId,
    taker,
    txOrigin,
    slippage,
    sellToken,
    buyToken,
    blockNumber: readAmount(body, "blockNumber"),
    zid: readString(body, "zid"),
    transaction: {
      to: readAddress(transaction, "to"),
      data: readHex(transaction, "data"),
      value: readAmount(transaction, "value"),
    },
    ...(swapFee !== undefined && { swapFee }),
  };
  const quote: ZeroExQuote =
    route.mode === "exactOutput"
      ? {
          ...base,
          mode: "exactOutput",
          buyAmount: amount,
          maxSellAmount: readAmount(body, "maxSellAmount"),
          estimatedNetSellAmount: readAmount(body, "estimatedNetSellAmount"),
        }
      : {
          ...base,
          mode: "exactInput",
          sellAmount: amount,
          buyAmount: readAmount(body, "buyAmount"),
          minBuyAmount: readAmount(body, "minBuyAmount"),
        };
  assertResponseSwapFee(body, {
    swapFee,
    sellToken: route.sellToken,
    swapInput:
      quote.mode === "exactOutput" ? quote.maxSellAmount : quote.sellAmount,
  });
  return { ...quote, fees: readQuoteFees(body) };
}
