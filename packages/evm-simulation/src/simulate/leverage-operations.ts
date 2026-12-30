import {
  type InputMarketParams,
  type MarketId,
  MarketUtils,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
} from '@morpho-org/blue-sdk';
import {
  getExecutionMaxLtv,
  getSafeLtv,
  LEVERAGE_DELEVER_MAX_LTV_MARGIN,
} from '@morpho-org/morpho-sdk';
import {
  blueAbi,
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
} from '@morpho-org/morpho-sdk/abis';
import {
  type Address,
  decodeEventLog,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  ethAddress,
  getAbiItem,
  type Hex,
  isAddressEqual,
  pad,
  slice,
  toEventSelector,
  toFunctionSelector,
  toHex,
} from 'viem';

import type {
  ApprovalLimit,
  LeverageOperationLimit,
  LeverageOperationType,
  ZeroExLeverageQuote,
} from '../limits.js';
import type { RawLog, Transfer } from '../types.js';
import type { ParsedTransaction } from './request/parse-request.js';
import type { StateRead } from './state/contract.js';
import type { StateValue } from './state/read-state.js';

import {
  type ConsumerLimitCheck,
  type ConsumerLimitEntry,
  type ConsumerLimitField,
  LeverageLimitViolationError,
  LeverageOperationMismatchError,
  type LeverageOperationMismatchReason,
  type SimulationPackageError,
} from '../errors.js';

const ENTRY_POINTS = {
  blueLever: getAbiItem({
    abi: zeroExLeverageBundlesV1Abi,
    name: 'zeroExLeverageBundlesV1Lever',
  }),
  blueDelever: getAbiItem({
    abi: zeroExLeverageBundlesV1Abi,
    name: 'zeroExLeverageBundlesV1Delever',
  }),
  blueLeverageClose: getAbiItem({
    abi: zeroExLeverageBundlesV1Abi,
    name: 'zeroExLeverageBundlesV1Close',
  }),
} as const;

/** Calldata arguments of a leverage entry point, by name. */
type SignedArguments = {
  readonly marketParams: InputMarketParams;
  readonly reallocations?: readonly { readonly marketParams: InputMarketParams }[];
  readonly swapData: Hex;
  readonly [name: string]: unknown;
};

/**
 * The sender call that runs a leverage operation, matched to its limit before execution.
 *
 * @internal
 */
export interface LeverageCall {
  /** The operation limit the call runs. */
  readonly limit: LeverageOperationLimit;
  /** Zero-based index of the call in the caller's transactions. */
  readonly transactionIndex: number;
  /** Transaction sender, whose position and wallet the operation measures. */
  readonly sender: Address;
  /** The chain's registered ZeroExLeverageBundlesV1, the call's target. */
  readonly bundle: Address;
  /** The market's loan token, from calldata market parameters that hash to the limit's market id. */
  readonly loanToken: Address;
  /** The market's collateral token, from the same market parameters. */
  readonly collateralToken: Address;
}

const fail = (
  limit: LeverageOperationLimit,
  details: {
    readonly reason: LeverageOperationMismatchReason;
    readonly message: string;
    readonly transactionIndex?: number;
    readonly field?: string;
  },
) =>
  new LeverageOperationMismatchError(
    `Leverage operation "${limit.type}" on market "${limit.marketId}": ${details.message} Do not sign this request.`,
    {
      operationType: limit.type,
      reason: details.reason,
      ...(details.transactionIndex !== undefined && {
        transactionIndex: details.transactionIndex,
      }),
      ...(details.field !== undefined && { field: details.field }),
    },
  );

/** The amount a quote lets the swap take from the bundle: an exact-output quote's cap, an exact-input quote's input. */
const quoteInput = (quote: ZeroExLeverageQuote) =>
  quote.mode === 'exactOutput' ? quote.maxSellAmount : quote.sellAmount;

/** The amount a quote buys at least: an exact-output quote's output, an exact-input quote's floor. */
const quoteOutput = (quote: ZeroExLeverageQuote) =>
  quote.mode === 'exactOutput' ? quote.buyAmount : quote.minBuyAmount;

function decodeEntryPoint(
  type: LeverageOperationType,
  transaction: ParsedTransaction,
): SignedArguments | undefined {
  const item = ENTRY_POINTS[type];
  // The chain reads hex in any case; viem matches selectors in lowercase only.
  const data = transaction.data.toLowerCase() as Hex;
  if (slice(data, 0, 4, { strict: false }) !== toFunctionSelector(item)) {
    return undefined;
  }
  try {
    const { args } = decodeFunctionData({ abi: [item], data });
    return Object.fromEntries(
      item.inputs.map(({ name }, index) => [name, args[index]]),
    ) as SignedArguments;
  } catch {
    return undefined;
  }
}

/** Each signed amount beside the value the limit implies for it, as `[argument, signed, expected]`. */
function signedAmounts(
  limit: LeverageOperationLimit,
  args: SignedArguments,
): readonly (readonly [string, bigint, bigint])[] {
  const amount = (name: string) => args[name] as bigint;
  const { zeroExQuote: quote } = limit;
  if (limit.type === 'blueLever') {
    return [
      ['collateralAssets', amount('collateralAssets'), limit.inputs.collateralAssets],
      ['loanAssets', amount('loanAssets'), limit.inputs.loanAssets],
      ['penaltyAssets', amount('penaltyAssets'), limit.reallocationPenalty ?? 0n],
      ['minCollateralToBuy', amount('minCollateralToBuy'), quoteOutput(quote)],
      [
        'loanAssets + maxBorrowAssets - penaltyAssets',
        amount('loanAssets') + amount('maxBorrowAssets') - amount('penaltyAssets'),
        quoteInput(quote),
      ],
    ];
  }
  if (limit.type === 'blueDelever') {
    return [
      ['maxCollateralToSell', amount('maxCollateralToSell'), quoteInput(quote)],
      ['minRepayAssets', amount('minRepayAssets'), quoteOutput(quote)],
    ];
  }
  return [
    ['maxCollateralIn', amount('maxCollateralIn'), quoteInput(quote)],
    ['minLoanOut', amount('minLoanOut'), quoteOutput(quote)],
  ];
}

/**
 * Why a call's signed `maxLtv` leaves the position unprotected, when it does. A Lever may sign at most the highest
 * value the SDK builder signs: `getSafeLtv(lltv)` divided by `1 − DEFAULT_EXECUTION_CAP_BUFFER`, rounded up. A Delever
 * may sign at most `LLTV − LEVERAGE_DELEVER_MAX_LTV_MARGIN` (1 wei below the LLTV), the highest value its builder
 * signs, which also refuses `type(uint256).max`; the SDK caps it lower, at the position's LTV accrued to the deadline,
 * for a position below the LLTV, but that depends on onchain state this check does not read.
 */
function unsafeMaxLtv(type: LeverageOperationType, args: SignedArguments): string | undefined {
  if (type === 'blueLeverageClose') {
    return undefined;
  }
  const maxLtv = args.maxLtv as bigint;
  const { lltv } = args.marketParams;
  if (type === 'blueLever') {
    const safeLtv = getSafeLtv(lltv);
    const cap = getExecutionMaxLtv({ ltv: safeLtv, cap: safeLtv });
    return maxLtv > cap
      ? `its signed maxLtv "${maxLtv}" is above "${cap}", the safe LTV of the LLTV "${lltv}" over the execution buffer.`
      : undefined;
  }
  const cap = lltv - LEVERAGE_DELEVER_MAX_LTV_MARGIN;
  return maxLtv > cap
    ? `its signed maxLtv "${maxLtv}" is above "${cap}", the highest value below the LLTV "${lltv}".`
    : undefined;
}

/** The first way a call's AllowanceHolder `exec` disagrees with its quote. */
function swapMismatch(
  quote: ZeroExLeverageQuote,
  swapData: Hex,
): { readonly field: string; readonly message: string } | undefined {
  let exec: readonly [Address, Address, bigint, Address, Hex];
  try {
    ({ args: exec } = decodeFunctionData({
      abi: zeroExAllowanceHolderAbi,
      data: swapData,
    }));
  } catch {
    return {
      field: 'swapData',
      message: 'its swapData is not an AllowanceHolder exec call.',
    };
  }
  const [operator, token, amount, target] = exec;
  for (const [field, signed, quoted] of [
    ['swapData.operator', operator, quote.settler],
    ['swapData.target', target, quote.settler],
    ['swapData.token', token, quote.sellToken],
  ] as const) {
    if (!isAddressEqual(signed, quoted)) {
      return {
        field,
        message: `its ${field} "${signed}" is not the quote's "${quoted}".`,
      };
    }
  }
  if (amount !== quoteInput(quote)) {
    return {
      field: 'swapData.amount',
      message: `its swapData.amount "${amount}" is not the quote's input "${quoteInput(quote)}".`,
    };
  }
  return undefined;
}

/**
 * Requires the limit's `account` to match the sender, then matches a leverage operation to the one sender call
 * that runs its entry point on its market, then checks that call before execution: it targets the chain's registered
 * bundle, each Lever reallocation targets the declared market, the quote's tokens are the market's, its signed amounts
 * are the typed inputs' and the quote's, its signed `maxLtv` is at most `getSafeLtv(lltv)` over the execution buffer for a
 * Lever and not `type(uint256).max` for a Delever, its AllowanceHolder `exec` names the quote's Settler, input token and input
 * amount, and its `msg.value` is a Lever's `nativeAssets`, wrapped by the chain's registered wNative.
 *
 * @internal
 * @param params - The leverage operation and the request it runs in.
 * @param params.limit - The leverage operation limit.
 * @param params.transactions - Parsed caller transactions, in execution order.
 * @param params.owner - Transaction sender the operation measures.
 * @param params.bundle - The chain's registered ZeroExLeverageBundlesV1.
 * @param params.wNative - The chain's registered wNative, when it has one.
 * @returns The matched call.
 * @throws {LeverageOperationMismatchError} when the limit's `account` is not the sender, no single call matches or
 *   the call disagrees with the limit.
 */
export function matchLeverageCall(params: {
  readonly limit: LeverageOperationLimit;
  readonly transactions: readonly ParsedTransaction[];
  readonly owner: Address;
  readonly bundle: Address;
  readonly wNative: Address | undefined;
}): LeverageCall {
  const { limit, owner, bundle, wNative } = params;
  const entryPoint = ENTRY_POINTS[limit.type].name;
  // The bundle acts on its caller's position, so limits built for another account describe the wrong position.
  if (!isAddressEqual(limit.account, owner)) {
    throw fail(limit, {
      reason: 'account',
      field: 'account',
      message: `it was built for account "${limit.account}", but the bundle acts on the sender "${owner}". Build it for the sender.`,
    });
  }
  const marketId = limit.marketId.toLowerCase();
  const candidates = params.transactions.flatMap((sent, index) => {
    const args = isAddressEqual(sent.from, owner) ? decodeEntryPoint(limit.type, sent) : undefined;
    return args !== undefined &&
      MarketUtils.getMarketId(args.marketParams).toLowerCase() === marketId
      ? [{ transaction: sent, index, args }]
      : [];
  });
  const [candidate] = candidates;
  if (candidate === undefined) {
    throw fail(limit, {
      reason: 'missingCall',
      message: `no sender call runs "${entryPoint}" on this market.`,
    });
  }
  if (candidates.length > 1) {
    throw fail(limit, {
      reason: 'ambiguousCall',
      message: `${candidates.length} sender calls run "${entryPoint}" on this market.`,
    });
  }
  const { transaction, index: transactionIndex, args } = candidate;
  const mismatch = (
    reason: LeverageOperationMismatchReason,
    details: { readonly field?: string; readonly message: string },
  ) => fail(limit, { reason, transactionIndex, ...details });
  if (!isAddressEqual(transaction.to, bundle)) {
    throw mismatch('wrongTarget', {
      message: `the call targets "${transaction.to}", not the registered ZeroExLeverageBundlesV1 "${bundle}".`,
    });
  }
  for (const [index, { marketParams }] of args.reallocations?.entries() ?? []) {
    const destination = MarketUtils.getMarketId(marketParams).toLowerCase();
    if (destination !== marketId) {
      const field = `reallocations[${index}].marketParams`;
      throw mismatch('calldata', {
        field,
        message: `its ${field} targets market "${destination}", not the declared market "${marketId}".`,
      });
    }
  }
  const { loanToken, collateralToken } = args.marketParams;
  const { zeroExQuote: quote } = limit;
  const lever = limit.type === 'blueLever';
  // The Settler refunds unspent input to the bundle, which would count as a fee paid to it.
  if (quote.swapFee !== undefined && isAddressEqual(quote.swapFee.recipient, bundle)) {
    throw mismatch('swapFee', {
      field: 'zeroExQuote.swapFee.recipient',
      message: `the quote's fee recipient "${quote.swapFee.recipient}" is the leverage bundle, which the Settler refunds: a refund cannot be told from a fee.`,
    });
  }
  for (const [field, quoted, market] of [
    ['zeroExQuote.sellToken', quote.sellToken, lever ? loanToken : collateralToken],
    ['zeroExQuote.buyToken', quote.buyToken, lever ? collateralToken : loanToken],
  ] as const) {
    if (!isAddressEqual(quoted, market)) {
      throw mismatch('calldata', {
        field,
        message: `the quote's ${field} "${quoted}" is not the market's "${market}".`,
      });
    }
  }
  for (const [field, signed, expected] of signedAmounts(limit, args)) {
    if (signed !== expected) {
      throw mismatch('calldata', {
        field,
        message: `its signed ${field} "${signed}" is not the expected "${expected}".`,
      });
    }
  }
  const ltv = unsafeMaxLtv(limit.type, args);
  if (ltv !== undefined) {
    throw mismatch('unsafeMaxLtv', { field: 'maxLtv', message: ltv });
  }
  const swap = swapMismatch(quote, args.swapData);
  if (swap !== undefined) {
    throw mismatch('calldata', swap);
  }
  const nativeAssets = lever ? (limit.inputs.nativeAssets ?? 0n) : 0n;
  if (transaction.value !== nativeAssets) {
    throw mismatch('calldata', {
      field: 'value',
      message: `its msg.value "${transaction.value}" is not the declared native value "${nativeAssets}".`,
    });
  }
  const wrappedNative = args.wrappedNative as Address | undefined;
  if (
    nativeAssets > 0n &&
    (wNative === undefined || !isAddressEqual(wrappedNative as Address, wNative))
  ) {
    throw mismatch('wrappedNative', {
      field: 'wrappedNative',
      message: `it wraps native value with "${wrappedNative}", not the chain's registered wNative "${wNative ?? 'none'}".`,
    });
  }
  return {
    limit,
    transactionIndex,
    sender: owner,
    bundle,
    loanToken,
    collateralToken,
  };
}

/**
 * Approvals a leverage operation needs from the sender: its Morpho authorization of the bundle and, for a Lever, the
 * token approvals of the collateral and loan token it pulls.
 *
 * @internal
 * @param call - The matched leverage call.
 * @param owner - Transaction sender.
 * @returns Approval limits to union with the request's.
 */
export function leverageApprovals(call: LeverageCall, owner: Address): ApprovalLimit[] {
  const { limit, bundle } = call;
  const approvals: ApprovalLimit[] = [
    { type: 'morphoAuthorization', authorizer: owner, authorized: bundle },
  ];
  if (limit.type !== 'blueLever') {
    return approvals;
  }
  for (const [token, assets] of [
    [call.collateralToken, limit.inputs.collateralAssets],
    [call.loanToken, limit.inputs.loanAssets],
  ] as const) {
    if (assets > 0n) {
      approvals.push({ type: 'token', token, owner, spender: bundle });
    }
  }
  return approvals;
}

/**
 * Native value a Lever sends to the bundle to wrap for the sender, and so the most native value the sender may spend
 * in the request; zero for a Delever or a Close.
 *
 * @internal
 * @param call - The matched leverage call.
 * @returns The Lever's `nativeAssets`, or zero.
 */
export function leverageNativeValue({ limit }: LeverageCall): bigint {
  return limit.type === 'blueLever' ? (limit.inputs.nativeAssets ?? 0n) : 0n;
}

/**
 * Tokens a leverage operation may move out of the sender's wallet: the tokens a Lever pulls. Native ETH is not one of
 * them; the sender's native spend is capped at {@link leverageNativeValue} instead.
 *
 * @internal
 * @param call - The matched leverage call.
 * @returns The tokens; empty for a Delever or a Close.
 */
export function leverageSpendTokens(call: LeverageCall): Address[] {
  return [
    ...leverageApprovals(call, call.bundle).flatMap((approval) =>
      approval.type === 'token' ? [approval.token] : [],
    ),
  ];
}

/**
 * Tokens whose sender balance a leverage operation bounds: the market's collateral and loan tokens and, for a Lever
 * wrapping native value, the registered wNative.
 *
 * @internal
 * @param call - The matched leverage call.
 * @param wNative - The chain's registered wNative, when it has one.
 * @returns The tokens, each once.
 */
export function leverageWalletTokens(call: LeverageCall, wNative: Address | undefined): Address[] {
  const tokens = [call.collateralToken, call.loanToken];
  if (
    leverageNativeValue(call) > 0n &&
    wNative !== undefined &&
    !tokens.some((token) => isAddressEqual(token, wNative))
  ) {
    tokens.push(wNative);
  }
  return tokens;
}

const POSITION_READ_ID = 'leverage:position';
const balanceReadId = (token: Address) => `leverage:balance:${token}`.toLowerCase();

/**
 * State reads a leverage operation is measured with, before and after the bundle: the sender's position on the
 * market and its balance of each {@link leverageWalletTokens} token.
 *
 * @internal
 * @param params - The matched call and the addresses it reads.
 * @param params.call - The matched leverage call.
 * @param params.owner - Transaction sender.
 * @param params.morpho - The chain's Morpho Blue.
 * @param params.wNative - The chain's registered wNative, when it has one.
 * @returns The reads, under ids no other read uses.
 */
export function planLeverageReads(params: {
  readonly call: LeverageCall;
  readonly owner: Address;
  readonly morpho: Address;
  readonly wNative: Address | undefined;
}): StateRead[] {
  const { call, owner, morpho } = params;
  const { marketId } = call.limit;
  return [
    {
      kind: 'morpho.position',
      id: POSITION_READ_ID,
      to: morpho,
      morpho,
      marketId,
      owner,
      data: encodeFunctionData({
        abi: blueAbi,
        functionName: 'position',
        args: [marketId, owner],
      }),
    },
    ...leverageWalletTokens(call, params.wNative).map((token): StateRead => ({
      kind: 'erc20.balance',
      id: balanceReadId(token),
      to: token,
      token,
      account: owner,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [owner],
      }),
    })),
  ];
}

type Position = Exclude<StateValue, bigint>;

const DEBT_EVENT_TOPICS = new Map(
  (['Borrow', 'Repay'] as const).map((name) => [
    toEventSelector(getAbiItem({ abi: blueAbi, name })),
    name,
  ]),
);

/**
 * Net change of the sender's debt on the market in assets: Blue `Borrow` minus `Repay` on its behalf. It is unknown,
 * returned as the missing evidence instead, when a Morpho `Borrow` or `Repay` log does not decode or when those
 * events' shares do not add up to the measured change of the sender's borrow shares.
 *
 * @internal
 * @param params - The bundle's logs, Morpho Blue, the account, the market and its measured borrow-share change.
 * @returns The debt change in assets, or the field and message of the missing evidence.
 */
export function debtChange(params: {
  readonly logs: readonly RawLog[];
  readonly morpho: Address;
  readonly owner: Address;
  readonly marketId: MarketId;
  readonly sharesAdded: bigint;
}): { readonly change: bigint } | { readonly field: string; readonly message: string } {
  let change = 0n;
  let sharesEvidenced = 0n;
  for (const log of params.logs) {
    if (!isAddressEqual(log.address, params.morpho)) {
      continue;
    }
    let event: ReturnType<typeof decodeEventLog<typeof blueAbi>>;
    try {
      event = decodeEventLog({
        abi: blueAbi,
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
      });
    } catch {
      const undecoded = DEBT_EVENT_TOPICS.get((log.topics[0] ?? '0x').toLowerCase() as Hex);
      if (undecoded !== undefined) {
        return {
          field: undecoded,
          message: `a Morpho Blue "${undecoded}" log does not decode, so the debt change cannot be bounded.`,
        };
      }
      continue;
    }
    if (
      (event.eventName === 'Borrow' || event.eventName === 'Repay') &&
      event.args.id.toLowerCase() === params.marketId.toLowerCase() &&
      isAddressEqual(event.args.onBehalf, params.owner)
    ) {
      const sign = event.eventName === 'Borrow' ? 1n : -1n;
      change += sign * event.args.assets;
      sharesEvidenced += sign * event.args.shares;
    }
  }
  if (sharesEvidenced !== params.sharesAdded) {
    const missing = params.sharesAdded > sharesEvidenced ? 'Borrow' : 'Repay';
    return {
      field: missing,
      message: `the sender's borrow shares change by "${params.sharesAdded}" but its Morpho Blue Borrow and Repay logs account for "${sharesEvidenced}", so a "${missing}" log is missing and the debt change cannot be bounded.`,
    };
  }
  return { change };
}

const APPROVAL_TOPIC = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';

const addressTopic = (address: Address) => pad(address).toLowerCase();

/** The swap's input-token approval and transfer, and the native value the bundle sends, against the operation. */
function findExecutionEvidenceFailures({
  call,
  wNative,
  logs,
  transfers,
  discardedTransferLogs,
}: {
  readonly call: LeverageCall;
  readonly wNative: Address | undefined;
  readonly logs: readonly RawLog[];
  readonly transfers: readonly Transfer[];
  readonly discardedTransferLogs: readonly {
    readonly address: Address;
    readonly txIdx: number;
  }[];
}): LeverageOperationMismatchError[] {
  const { limit, transactionIndex, bundle } = call;
  const { zeroExQuote: quote } = limit;
  const failures: LeverageOperationMismatchError[] = [];
  const approved = logs.some(
    (log) =>
      isAddressEqual(log.address, quote.sellToken) &&
      log.topics[0]?.toLowerCase() === APPROVAL_TOPIC &&
      log.topics[1]?.toLowerCase() === addressTopic(bundle) &&
      log.topics[2]?.toLowerCase() === addressTopic(ZERO_EX_ALLOWANCE_HOLDER_ADDRESS) &&
      log.data.toLowerCase() === pad(toHex(quoteInput(quote))),
  );
  const callTransfers = transfers.filter(
    (transfer) => transfer.txIdx === transactionIndex && isAddressEqual(transfer.from, bundle),
  );
  const sold = callTransfers.some(
    (transfer) =>
      isAddressEqual(transfer.token, quote.sellToken) &&
      transfer.amount > 0n &&
      !isAddressEqual(transfer.to, bundle),
  );
  if (!approved || !sold) {
    failures.push(
      fail(limit, {
        reason: 'swapEvidence',
        transactionIndex,
        field: approved ? 'Transfer' : 'Approval',
        message: approved
          ? `no transfer of the input token "${quote.sellToken}" leaves the bundle.`
          : `the bundle does not approve AllowanceHolder for the quote's input "${quoteInput(quote)}" of "${quote.sellToken}".`,
      }),
    );
  }

  const { swapFee } = quote;
  if (swapFee !== undefined) {
    // Only what the Settler pays counts: the bundle may refund the same token to the same account, as a Close does
    // when the owner is the fee recipient.
    const paid = transfers
      .filter(
        (transfer) =>
          transfer.txIdx === transactionIndex &&
          isAddressEqual(transfer.token, quote.sellToken) &&
          isAddressEqual(transfer.from, quote.settler) &&
          isAddressEqual(transfer.to, swapFee.recipient),
      )
      .reduce((total, transfer) => total + transfer.amount, 0n);
    // A dropped Transfer log of the input token could hide a payment to the recipient: the total is then unknown.
    if (
      discardedTransferLogs.some(
        (log) => log.txIdx === transactionIndex && isAddressEqual(log.address, quote.sellToken),
      )
    ) {
      failures.push(
        fail(limit, {
          reason: 'swapFee',
          transactionIndex,
          field: 'Transfer',
          message: `a Transfer log of the input token "${quote.sellToken}" is malformed, so what the fee recipient "${swapFee.recipient}" receives cannot be established.`,
        }),
      );
    }
    // Settler pays its share of its balance minus one unit, so a Settler holding none of the token pays one less.
    if (paid > swapFee.assets || paid + 1n < swapFee.assets) {
      failures.push(
        fail(limit, {
          reason: 'swapFee',
          transactionIndex,
          field: 'zeroExQuote.swapFee.assets',
          message: `the Settler transfers "${paid}" of the input token "${quote.sellToken}" to the fee recipient "${swapFee.recipient}", where the quote declares "${swapFee.assets}".`,
        }),
      );
    }
  }

  const nativeAssets = leverageNativeValue(call);
  const nativeSent = callTransfers.filter((transfer) => isAddressEqual(transfer.token, ethAddress));
  const [wrap] = nativeSent;
  const wrapsOnly =
    nativeSent.length === (nativeAssets > 0n ? 1 : 0) &&
    (wrap === undefined ||
      (wNative !== undefined && isAddressEqual(wrap.to, wNative) && wrap.amount === nativeAssets));
  if (!wrapsOnly) {
    failures.push(
      fail(limit, {
        reason: 'nativeTransfer',
        transactionIndex,
        message: `the bundle sends native value ${nativeSent.map(({ to, amount }) => `"${amount}" to "${to}"`).join(', ') || 'nowhere'}, where it may only wrap "${nativeAssets}" into the registered wNative.`,
      }),
    );
  }
  return failures;
}

/** Records a {@link LeverageLimitViolationError} into `failures` for each bound an observed change breaks. */
const boundChecker =
  (limit: LeverageOperationLimit, failures: SimulationPackageError[]) =>
  (details: {
    readonly field: ConsumerLimitField;
    readonly check: ConsumerLimitCheck;
    readonly observed: bigint;
    readonly bound: bigint;
    readonly minimum: boolean;
    readonly entry?: ConsumerLimitEntry;
  }) => {
    if (details.minimum ? details.observed >= details.bound : details.observed <= details.bound) {
      return;
    }
    failures.push(
      new LeverageLimitViolationError(
        `Limit operation 0 (${limit.type}): ${details.field} change "${details.observed}" is ${details.minimum ? 'below the minimum' : 'above the maximum'} "${details.bound}".`,
        {
          operationType: limit.type,
          field: details.field,
          check: details.check,
          expected: details.bound,
          observed: details.observed,
          bound: details.bound,
          ...(details.entry !== undefined && { entry: details.entry }),
        },
      ),
    );
  };

/**
 * Checks a leverage operation's measured effects after execution. Every operation must leave the sender's supply
 * shares on the market unchanged or higher, cap the sender's wallet debits at what it pulls (net of the native value
 * a Lever wraps for the sender), show the swap's input-token approval to AllowanceHolder and a transfer of that token
 * out of the bundle, and send native value only as a Lever's single wrap of `nativeAssets` into the registered
 * wNative. A Lever must add at least `collateralAssets + buyAmount` collateral and at most
 * `maxSellAmount - loanAssets + reallocationPenalty` debt. A Delever must remove at most its quote's input (`sellAmount`,
 * or `maxSellAmount` for exact output) of collateral and at least its output (`minBuyAmount`, or `buyAmount`) of debt. A Close must find debt at the pinned block, end with no borrow shares and no
 * collateral, and pay the sender at least `buyAmount` minus the debt it repaid, and the collateral the swap may not take.
 *
 * @internal
 * @param params - The matched call, its measurements, and the logs and transfers of the caller's transactions.
 * @param params.call - The matched leverage call.
 * @param params.owner - Transaction sender.
 * @param params.morpho - The chain's Morpho Blue.
 * @param params.wNative - The chain's registered wNative, when it has one.
 * @param params.before - Decoded reads before the bundle, by read id.
 * @param params.after - Decoded reads after the bundle, by read id.
 * @param params.logs - Logs of each caller transaction.
 * @param params.transfers - Parsed transfers of the caller's transactions.
 * @param params.discardedTransferLogs - Transfer logs the parser dropped as malformed, by emitting token and
 *   caller transaction; none when omitted.
 * @returns The failures; empty when the operation's effects are within its limit.
 */
export function verifyLeverageOperation(params: {
  readonly call: LeverageCall;
  readonly owner: Address;
  readonly morpho: Address;
  readonly wNative: Address | undefined;
  readonly before: ReadonlyMap<string, StateValue>;
  readonly after: ReadonlyMap<string, StateValue>;
  readonly logs: readonly (readonly RawLog[])[];
  readonly transfers: readonly Transfer[];
  readonly discardedTransferLogs?: readonly {
    readonly address: Address;
    readonly txIdx: number;
  }[];
}): SimulationPackageError[] {
  const { call, owner, wNative, before, after } = params;
  const { limit, transactionIndex } = call;
  const { zeroExQuote: quote } = limit;
  const positionBefore = before.get(POSITION_READ_ID) as Position | undefined;
  const positionAfter = after.get(POSITION_READ_ID) as Position | undefined;
  // An unreadable position is already reported as unavailable.
  if (positionBefore === undefined || positionAfter === undefined) {
    return [];
  }
  if (limit.type === 'blueLeverageClose' && positionBefore.borrowShares === 0n) {
    return [
      fail(limit, {
        reason: 'noDebt',
        transactionIndex,
        message: 'the position has no debt at the pinned block, and a Close requires debt.',
      }),
    ];
  }
  const failures: SimulationPackageError[] = [];
  const bound = boundChecker(limit, failures);

  const collateralAdded = positionAfter.collateral - positionBefore.collateral;
  const debt = debtChange({
    logs: params.logs.flat(),
    morpho: params.morpho,
    owner,
    marketId: limit.marketId,
    sharesAdded: positionAfter.borrowShares - positionBefore.borrowShares,
  });
  if (!('change' in debt)) {
    return [fail(limit, { reason: 'debtEvidence', transactionIndex, ...debt })];
  }
  const debtAdded = debt.change;
  bound({
    field: 'supplyShares',
    check: 'unchangedState',
    observed: positionAfter.supplyShares - positionBefore.supplyShares,
    bound: 0n,
    minimum: true,
  });
  // The most each wallet token may lose; a negative entry is an amount the sender must gain.
  const debits = new Map<string, bigint>();
  const debit = (token: Address, assets: bigint) =>
    debits.set(token.toLowerCase(), (debits.get(token.toLowerCase()) ?? 0n) + assets);
  if (limit.type === 'blueLever') {
    const { collateralAssets, loanAssets } = limit.inputs;
    bound({
      field: 'collateral',
      check: 'derivedBound',
      observed: collateralAdded,
      bound: collateralAssets + quoteOutput(quote),
      minimum: true,
    });
    bound({
      field: 'debt',
      check: 'derivedBound',
      observed: debtAdded,
      bound: quoteInput(quote) - loanAssets + (limit.reallocationPenalty ?? 0n),
      minimum: false,
    });
    debit(call.collateralToken, collateralAssets);
    debit(call.loanToken, loanAssets);
    if (wNative !== undefined) {
      debit(wNative, -leverageNativeValue(call));
    }
  } else if (limit.type === 'blueDelever') {
    bound({
      field: 'collateral',
      check: 'derivedBound',
      observed: -collateralAdded,
      bound: quoteInput(quote),
      minimum: false,
    });
    bound({
      field: 'debt',
      check: 'derivedBound',
      observed: -debtAdded,
      bound: quoteOutput(quote),
      minimum: true,
    });
  } else {
    bound({
      field: 'borrowShares',
      check: 'positionBound',
      observed: positionAfter.borrowShares,
      bound: 0n,
      minimum: false,
    });
    bound({
      field: 'collateral',
      check: 'positionBound',
      observed: positionAfter.collateral,
      bound: 0n,
      minimum: false,
    });
    debit(call.loanToken, -(quoteOutput(quote) + debtAdded));
    const unsold = positionBefore.collateral - quoteInput(quote);
    debit(call.collateralToken, unsold > 0n ? -unsold : 0n);
  }
  for (const token of leverageWalletTokens(call, wNative)) {
    const balanceBefore = before.get(balanceReadId(token)) as bigint | undefined;
    const balanceAfter = after.get(balanceReadId(token)) as bigint | undefined;
    if (balanceBefore !== undefined && balanceAfter !== undefined) {
      bound({
        field: 'walletBalance',
        check: 'derivedBound',
        observed: balanceAfter - balanceBefore,
        bound: -(debits.get(token.toLowerCase()) ?? 0n),
        minimum: true,
        entry: { token, account: owner },
      });
    }
  }

  failures.push(
    ...findExecutionEvidenceFailures({
      call,
      wNative,
      logs: params.logs[transactionIndex] ?? [],
      transfers: params.transfers,
      discardedTransferLogs: params.discardedTransferLogs ?? [],
    }),
  );
  return failures;
}
