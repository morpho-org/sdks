import { blueAbi } from '@morpho-org/blue-sdk-viem';
import {
  computeLeveragePenaltyAssets,
  LEVERAGE_MAX_REALLOCATION_PENALTY,
  LeverageUnsupportedChainError,
  validateZeroExSwapData,
  type ZeroExLeverageSwapKind,
  ZeroExQuoteAmountExceedsCapError,
  ZeroExQuoteMalformedCalldataError,
  ZeroExQuoteMinAmountOutMismatchError,
  ZeroExQuoteRecipientMismatchError,
  ZeroExQuoteSellAmountMismatchError,
  ZeroExQuoteSwapFeeMismatchError,
  ZeroExQuoteTokenMismatchError,
  ZeroExQuoteUndeclaredPayoutError,
  ZeroExQuoteUndecodableCalldataError,
  ZeroExQuoteUnpaidZeroExFeeError,
  ZeroExSettlerOperatorTargetMismatchError,
  ZeroExSwapFeePctExceededError,
  ZeroExSwapFeePrecisionError,
  ZeroExSwapFeeRecipientMissingError,
} from '@morpho-org/morpho-sdk';
import { zeroExLeverageBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { type ChainAddresses, isShippedZeroExLeverageBundle } from '@morpho-org/morpho-ts';
import { type Address, type Hex, isAddress, zeroAddress } from 'viem';

import type {
  BlueLeverageCalldataIntent,
  BlueLeverageRequestIntent,
  CalldataCall,
  DecodedCalldataCall,
} from './types.js';

import { checkLtv, requireMarket, requireReallocations, WAD_PER_BASIS_POINT } from './blue.js';
import {
  approval,
  checked,
  decode,
  mainCall,
  requireAmount,
  requireNativeBudget,
  requireRequestTerms,
  requireTarget,
  sameAddress,
  uint,
} from './checks.js';
import {
  CalldataAmountError,
  CalldataCallError,
  CalldataDecodeError,
  CalldataFeeError,
  CalldataRecipientError,
  CalldataTargetError,
} from './errors.js';
import { boundLeverageRequest, type LeverageArguments } from './leverageRequest.js';

type Context = {
  readonly calls: readonly CalldataCall[];
  readonly chain: ChainAddresses;
  /** `estimated_swap` of the authenticated response, when there is one. */
  readonly estimatedSwap?: unknown;
};
type LeverageCall = ReturnType<typeof decode<typeof zeroExLeverageBundlesV1Abi>>;
type MarketParams = Extract<
  LeverageCall,
  { functionName: 'zeroExLeverageBundlesV1Close' }
>['args'][0];
type Pull = { readonly token: Address; readonly amount: bigint };
type Checked = {
  readonly swap: Parameters<typeof checkSwap>[0];
  readonly pulls: readonly Pull[];
  readonly authorize: boolean;
};

const functions = {
  'blue.lever': 'zeroExLeverageBundlesV1Lever',
  'blue.delever': 'zeroExLeverageBundlesV1Delever',
  'blue.close': 'zeroExLeverageBundlesV1Close',
} as const satisfies Record<BlueLeverageCalldataIntent['action'], string>;

// The SDK's LEVERAGE_DELEVER_MAX_LTV_MARGIN: a Delever signs at most 1 wei below the LLTV, WAD-scaled.
const DELEVER_MAX_LTV_MARGIN = 1n;

// The SDK's swap fee cap (LEVERAGE_MAX_SWAP_FEE_PCT, 10%) and step, in the parts per million the Settler charges in.
const MAX_SWAP_FEE_PPM = 100_000;
const WAD_PER_PPM = 10n ** 12n;

// Two token resets and approvals, a grant, the leverage call, and a matching revoke.
const MAX_CALLS = 7;

function positive(value: string, { field, call }: { field: string; call: CalldataCall }) {
  const parsed = uint(value, { field, call });
  if (parsed === 0n) {
    throw new CalldataAmountError(field, call.id);
  }
  return parsed;
}

function requireIntentAmount(
  actual: bigint,
  {
    value,
    field,
    call,
    nonzero = false,
  }: { value: string; field: string; call: CalldataCall; nonzero?: boolean },
) {
  const expected = nonzero ? positive(value, { field, call }) : uint(value, { field, call });
  requireAmount(actual, { expected, call, field });
}

// Maps the morpho-sdk refusal of swapData to the verifier's error categories, keeping it as the cause.
function swapError(cause: unknown, call: CalldataCall) {
  const location = { callId: call.id, cause };
  if (cause instanceof LeverageUnsupportedChainError) {
    return new CalldataTargetError('to', location);
  }
  if (
    cause instanceof ZeroExQuoteUndecodableCalldataError ||
    cause instanceof ZeroExQuoteMalformedCalldataError
  ) {
    return new CalldataDecodeError('swap_data', location);
  }
  if (
    cause instanceof ZeroExQuoteTokenMismatchError ||
    cause instanceof ZeroExSettlerOperatorTargetMismatchError
  ) {
    return new CalldataTargetError('swap_data', location);
  }
  if (
    cause instanceof ZeroExSwapFeePctExceededError ||
    cause instanceof ZeroExSwapFeePrecisionError ||
    cause instanceof ZeroExQuoteSwapFeeMismatchError
  ) {
    return new CalldataFeeError('swap_fee', location);
  }
  if (cause instanceof ZeroExSwapFeeRecipientMissingError) {
    return new CalldataFeeError('swap_fee.recipient', location);
  }
  if (cause instanceof ZeroExQuoteUnpaidZeroExFeeError) {
    return new CalldataFeeError('zero_ex_fee', location);
  }
  if (cause instanceof ZeroExQuoteUndeclaredPayoutError) {
    return new CalldataFeeError('swap_data.payout', location);
  }
  if (cause instanceof ZeroExQuoteRecipientMismatchError) {
    return new CalldataRecipientError('swap_data.recipient', location);
  }
  if (
    cause instanceof ZeroExQuoteAmountExceedsCapError ||
    cause instanceof ZeroExQuoteSellAmountMismatchError
  ) {
    return new CalldataAmountError('swap_data.amount', location);
  }
  if (cause instanceof ZeroExQuoteMinAmountOutMismatchError) {
    return new CalldataAmountError('swap_data.min_amount_out', location);
  }
  return new CalldataCallError('swap_data', location);
}

function checkSwap(
  swap: {
    swapData: Hex;
    kind: ZeroExLeverageSwapKind;
    marketParams: MarketParams;
    maxSwapInput: bigint;
    minAmountOut: bigint;
    deadline: bigint;
  },
  {
    intent,
    call,
    maxZeroExFeePpm,
  }: { intent: BlueLeverageCalldataIntent; call: CalldataCall; maxZeroExFeePpm?: bigint },
) {
  // A JSON intent may write the missing fee as `null`: read it as no fee.
  const fee = intent.swap_fee ?? undefined;
  // Checked here so a malformed fee is a fee error, not a property read or BigInt conversion failure.
  if (fee !== undefined) {
    assertSwapFeeShape(fee, call);
  }
  const zeroExFee = readZeroExFee(intent.zero_ex_fee, call);
  // An exact-input Delever signs a floor below the quoted buy amount, and the intent does not say which mode was
  // approved: a buy-token fee on any Delever cannot be measured without the approved amount.
  if (
    zeroExFee !== undefined &&
    zeroExFee.amount > 0n &&
    zeroExFee.buyAmount === undefined &&
    swap.kind === 'delever' &&
    sameAddress(zeroExFee.token, swap.marketParams.loanToken)
  ) {
    throw new CalldataFeeError('zero_ex_fee.buy_amount', call.id);
  }
  let validated: ReturnType<typeof validateZeroExSwapData>;
  try {
    validated = validateZeroExSwapData({
      ...swap,
      chainId: intent.chain_id,
      swapInput: swap.maxSwapInput,
      ...(zeroExFee !== undefined && { zeroExFee }),
      ...(fee !== undefined && {
        swapFeePct: BigInt(fee.ppm) * WAD_PER_PPM,
        swapFeeRecipient: fee.recipient,
      }),
    });
  } catch (cause) {
    throw swapError(cause, call);
  }
  // The rate the calldata pays, not the one the quote estimated.
  if (
    maxZeroExFeePpm !== undefined &&
    validated.zeroExFeePpm !== undefined &&
    validated.zeroExFeePpm > maxZeroExFeePpm
  ) {
    throw new CalldataFeeError('limits.max_zero_ex_fee_bps', call.id);
  }
  if (fee === undefined) {
    return;
  }
  if (!sameAddress(fee.token, validated.sellToken)) {
    throw new CalldataFeeError('swap_fee.token', call.id);
  }
  if (BigInt(fee.assets) !== validated.swapFeeAssets) {
    throw new CalldataFeeError('swap_fee.assets', call.id);
  }
}

function readZeroExFee(fee: BlueLeverageCalldataIntent['zero_ex_fee'], call: CalldataCall) {
  if (fee == null) {
    return undefined;
  }
  if (typeof fee !== 'object' || Array.isArray(fee)) {
    throw new CalldataFeeError('zero_ex_fee', call.id);
  }
  if (typeof fee.token !== 'string' || !isAddress(fee.token, { strict: false })) {
    throw new CalldataFeeError('zero_ex_fee.token', call.id);
  }
  if (typeof fee.amount !== 'string' || !/^[0-9]{1,78}$/.test(fee.amount)) {
    throw new CalldataFeeError('zero_ex_fee.amount', call.id);
  }
  if (
    fee.buy_amount !== undefined &&
    (typeof fee.buy_amount !== 'string' || !/^[0-9]{1,78}$/.test(fee.buy_amount))
  ) {
    throw new CalldataFeeError('zero_ex_fee.buy_amount', call.id);
  }
  return {
    token: fee.token,
    amount: BigInt(fee.amount),
    ...(fee.buy_amount !== undefined && { buyAmount: BigInt(fee.buy_amount) }),
  };
}

function assertSwapFeeShape(
  fee: NonNullable<BlueLeverageCalldataIntent['swap_fee']>,
  call: CalldataCall,
) {
  if (typeof fee !== 'object' || Array.isArray(fee)) {
    throw new CalldataFeeError('swap_fee', call.id);
  }
  if (!(Number.isInteger(fee.ppm) && fee.ppm > 0 && fee.ppm <= MAX_SWAP_FEE_PPM)) {
    throw new CalldataFeeError('swap_fee.ppm', call.id);
  }
  for (const field of ['recipient', 'token'] as const) {
    if (typeof fee[field] !== 'string' || !isAddress(fee[field], { strict: false })) {
      throw new CalldataFeeError(`swap_fee.${field}`, call.id);
    }
  }
  if (typeof fee.assets !== 'string' || !/^[0-9]{1,78}$/.test(fee.assets)) {
    throw new CalldataFeeError('swap_fee.assets', call.id);
  }
}

function checkLever(
  args: Args<'zeroExLeverageBundlesV1Lever'>,
  {
    intent,
    call,
    chain,
  }: {
    intent: Intent<'blue.lever'>;
    call: CalldataCall;
    chain: ChainAddresses;
  },
): Checked {
  const [
    params,
    collateralAssets,
    loanAssets,
    minCollateralToBuy,
    maxBorrowAssets,
    swapData,
    maxLtv,
    reallocations,
    penaltyAssets,
    deadline,
    wrappedNative,
  ] = args;
  requireIntentAmount(collateralAssets, {
    value: intent.collateral_assets,
    field: 'collateral_assets',
    call,
  });
  requireIntentAmount(loanAssets, {
    value: intent.loan_assets,
    field: 'loan_assets',
    call,
  });
  requireIntentAmount(minCollateralToBuy, {
    value: intent.min_collateral_to_buy,
    field: 'min_collateral_to_buy',
    call,
    nonzero: true,
  });
  requireIntentAmount(maxBorrowAssets, {
    value: intent.max_borrow_assets,
    field: 'max_borrow_assets',
    call,
  });
  checkLtv(maxLtv, { lltv: params.lltv, limit: intent.max_ltv, call });
  // The bundle refuses reallocations without a borrow (InconsistentBorrowInput) and pays every penalty they ask.
  if (maxBorrowAssets === 0n && reallocations.length !== 0) {
    throw new CalldataCallError('reallocations', call.id);
  }
  requireReallocations(reallocations, {
    params,
    call,
    maxPenaltyBps: Number(LEVERAGE_MAX_REALLOCATION_PENALTY / WAD_PER_BASIS_POINT),
  });
  if (reallocations.reduce((total, { assets }) => total + assets, 0n) > maxBorrowAssets) {
    throw new CalldataAmountError('reallocations', call.id);
  }
  // Each penalty is at most 1% of its assets, rounded up, so penaltyAssets never exceeds the reallocated assets.
  requireAmount(penaltyAssets, {
    expected: computeLeveragePenaltyAssets(reallocations),
    call,
    field: 'penalty_assets',
  });

  const value = uint(call.value, { field: 'value', call });
  if (value === 0n) {
    if (!sameAddress(wrappedNative, zeroAddress)) {
      throw new CalldataTargetError('wrapped_native', call.id);
    }
  } else {
    requireNativeBudget(value, { funding: intent.funding, call });
    if (!sameAddress(wrappedNative, chain.wNative)) {
      throw new CalldataTargetError('wrapped_native', call.id);
    }
    const wrappedPull =
      (sameAddress(params.collateralToken, wrappedNative) ? collateralAssets : 0n) +
      (sameAddress(params.loanToken, wrappedNative) ? loanAssets : 0n);
    if (value > wrappedPull) {
      throw new CalldataAmountError('value', call.id);
    }
  }

  return {
    swap: {
      swapData,
      kind: 'lever',
      marketParams: params,
      maxSwapInput: loanAssets + maxBorrowAssets - penaltyAssets,
      minAmountOut: minCollateralToBuy,
      deadline,
    },
    // On a market whose collateral is its loan token, the SDK approves both pulls at once.
    pulls: sameAddress(params.collateralToken, params.loanToken)
      ? [{ token: params.loanToken, amount: collateralAssets + loanAssets }]
      : [
          { token: params.collateralToken, amount: collateralAssets },
          { token: params.loanToken, amount: loanAssets },
        ],
    authorize: maxBorrowAssets > 0n,
  };
}

type Args<F extends LeverageCall['functionName']> = Extract<
  LeverageCall,
  { functionName: F }
>['args'];
type Intent<A extends BlueLeverageCalldataIntent['action']> = Extract<
  BlueLeverageCalldataIntent,
  { action: A }
>;

function checkDelever(
  args: Args<'zeroExLeverageBundlesV1Delever'>,
  { intent, call }: { intent: Intent<'blue.delever'>; call: CalldataCall },
): Checked {
  const [params, maxCollateralToSell, minRepayAssets, swapData, maxLtv, deadline] = args;
  requireIntentAmount(maxCollateralToSell, {
    value: intent.max_collateral_to_sell,
    field: 'max_collateral_to_sell',
    call,
    nonzero: true,
  });
  requireIntentAmount(minRepayAssets, {
    value: intent.min_repay_assets,
    field: 'min_repay_assets',
    call,
    nonzero: true,
  });
  requireIntentAmount(maxLtv, {
    value: intent.max_ltv,
    field: 'max_ltv',
    call,
  });
  // The SDK signs the worst fill's LTV over 1 − ε, capped at the LTV of doing nothing until the deadline and at 1 wei
  // below the LLTV, never the LLTV buffer: a position near or past liquidation may still exit. The position is
  // onchain state, so only the LLTV bound is checked here; it also refuses the unlimited sentinel.
  if (maxLtv > params.lltv - DELEVER_MAX_LTV_MARGIN) {
    throw new CalldataAmountError('max_ltv', call.id);
  }
  return {
    swap: {
      swapData,
      kind: 'delever',
      marketParams: params,
      maxSwapInput: maxCollateralToSell,
      minAmountOut: minRepayAssets,
      deadline,
    },
    pulls: [],
    authorize: true,
  };
}

function checkClose(
  args: Args<'zeroExLeverageBundlesV1Close'>,
  { intent, call }: { intent: Intent<'blue.close'>; call: CalldataCall },
): Checked {
  const [params, maxCollateralIn, minLoanOut, swapData, deadline] = args;
  requireIntentAmount(maxCollateralIn, {
    value: intent.max_collateral_in,
    field: 'max_collateral_in',
    call,
    nonzero: true,
  });
  // A Close buys the debt plus its interest buffer: a zero floor is a Close without debt, which the SDK refuses.
  requireIntentAmount(minLoanOut, {
    value: intent.min_loan_out,
    field: 'min_loan_out',
    call,
    nonzero: true,
  });
  return {
    swap: {
      swapData,
      kind: 'closeKeepCollateral',
      marketParams: params,
      maxSwapInput: maxCollateralIn,
      minAmountOut: minLoanOut,
      deadline,
    },
    pulls: [],
    authorize: true,
  };
}

// The rule already matched the decoded function to the intent's action, so each case reads its own arguments.
function bundleChecks(
  intent: BlueLeverageCalldataIntent,
  { decoded, call, chain }: { decoded: LeverageCall; call: CalldataCall; chain: ChainAddresses },
): Checked {
  switch (intent.action) {
    case 'blue.lever':
      return checkLever(decoded.args as Args<'zeroExLeverageBundlesV1Lever'>, {
        intent,
        call,
        chain,
      });
    case 'blue.delever':
      return checkDelever(decoded.args as Args<'zeroExLeverageBundlesV1Delever'>, { intent, call });
    case 'blue.close':
      return checkClose(decoded.args as Args<'zeroExLeverageBundlesV1Close'>, {
        intent,
        call,
      });
  }
}

function checkPrerequisites(
  { calls: prerequisites, chain }: Context,
  {
    bundle,
    pulls,
    authorize,
    exactApprovals,
  }: {
    bundle: Address;
    pulls: readonly Pull[];
    authorize: boolean;
    exactApprovals: boolean;
  },
) {
  const checkedCalls: DecodedCalldataCall[] = [];
  const approved: Address[] = [];
  let pendingReset: Address | undefined;
  let hasAuthorization = false;
  for (const [index, call] of prerequisites.entries()) {
    if (sameAddress(call.to, chain.blue)) {
      if (!authorize || hasAuthorization) {
        throw new CalldataCallError('authorization', call.id);
      }
      checkedCalls.push(checkAuthorization(call, { bundle, isAuthorized: true }));
      hasAuthorization = true;
      continue;
    }
    const pull = pulls.find(({ token, amount }) => amount > 0n && sameAddress(token, call.to));
    if (
      pull == null ||
      hasAuthorization ||
      approved.some((token) => sameAddress(token, pull.token))
    ) {
      throw new CalldataCallError('approval', call.id);
    }
    const verified = approval(call, {
      spender: bundle,
      token: pull.token,
      minAmount: pull.amount,
      allowReset: pendingReset == null && sameAddress(prerequisites[index + 1]?.to, pull.token),
    });
    // Only the shipped bundle's entity-style sequence may approve more than the pull.
    if (exactApprovals && verified.args[1] !== 0n && verified.args[1] !== pull.amount) {
      throw new CalldataAmountError('approval.amount', call.id);
    }
    if (verified.args[1] === 0n) {
      pendingReset = pull.token;
    } else {
      pendingReset = undefined;
      approved.push(pull.token);
    }
    checkedCalls.push(verified.call);
  }
  return { checkedCalls, hasAuthorization };
}

function checkAuthorization(
  call: CalldataCall,
  { bundle, isAuthorized }: { bundle: Address; isAuthorized: boolean },
) {
  requireAmount(uint(call.value, { field: 'value', call }), { expected: 0n, call, field: 'value' });
  const decoded = decode(call, { abi: blueAbi });
  if (decoded.functionName !== 'setAuthorization' || decoded.args[1] !== isAuthorized) {
    throw new CalldataCallError('authorization', call.id);
  }
  if (!sameAddress(decoded.args[0], bundle)) {
    throw new CalldataTargetError('authorization.spender', call.id);
  }
  return checked(call, decoded);
}

function leverageArguments(decoded: LeverageCall): LeverageArguments {
  switch (decoded.functionName) {
    case 'zeroExLeverageBundlesV1Lever': {
      const [
        params,
        collateralAssets,
        loanAssets,
        output,
        maxBorrowAssets,
        ,
        maxLtv,
        ,
        penalty,
        deadline,
      ] = decoded.args;
      const { loanToken, collateralToken } = params;
      const swapInput = loanAssets + maxBorrowAssets - penalty;
      return {
        loanToken,
        collateralToken,
        output,
        swapInput,
        deadline,
        collateralAssets,
        loanAssets,
        maxBorrowAssets,
        maxLtv,
      };
    }
    case 'zeroExLeverageBundlesV1Delever': {
      const [{ loanToken, collateralToken }, swapInput, output, , maxLtv, deadline] = decoded.args;
      return { loanToken, collateralToken, output, swapInput, deadline, maxLtv };
    }
    default: {
      const [{ loanToken, collateralToken }, swapInput, output, , deadline] = (
        decoded as Extract<LeverageCall, { functionName: 'zeroExLeverageBundlesV1Close' }>
      ).args;
      return { loanToken, collateralToken, output, swapInput, deadline };
    }
  }
}

function verifyLeverage(
  request: BlueLeverageCalldataIntent | BlueLeverageRequestIntent,
  context: Context,
): readonly DecodedCalldataCall[] {
  const { calls, chain } = context;
  const last = mainCall(calls, MAX_CALLS);
  const revoke = sameAddress(last.to, chain.blue) ? last : undefined;
  const operationCalls = revoke === undefined ? calls : calls.slice(0, -1);
  const call = mainCall(operationCalls, MAX_CALLS - 1);
  const bundle = chain.bundles?.zeroExLeverageBundlesV1;
  requireTarget(call, bundle);
  const decoded = decode(call, { abi: zeroExLeverageBundlesV1Abi });
  if (decoded.functionName !== functions[request.action]) {
    throw new CalldataCallError('function', call.id);
  }
  requireRequestTerms(call, { intent: request, abi: zeroExLeverageBundlesV1Abi, decoded });
  requireMarket(decoded.args[0] as MarketParams, {
    selector: request.market,
    call,
  });
  // Bounded against the request first, then checked in full as the exact intent of this call.
  const { intent, maxZeroExFeePpm }: ReturnType<typeof boundLeverageRequest> =
    'limits' in request && request.limits !== undefined
      ? boundLeverageRequest(request, {
          args: leverageArguments(decoded),
          call,
          estimatedSwap: context.estimatedSwap,
        })
      : { intent: request as BlueLeverageCalldataIntent };
  const { swap, pulls, authorize } = bundleChecks(intent, {
    decoded,
    call,
    chain,
  });
  if (intent.action !== 'blue.lever') {
    requireAmount(uint(call.value, { field: 'value', call }), {
      expected: 0n,
      call,
      field: 'value',
    });
  }
  requireIntentAmount(swap.deadline, {
    value: intent.deadline,
    field: 'deadline',
    call,
    nonzero: true,
  });
  checkSwap(swap, { intent, call, maxZeroExFeePpm });
  const { checkedCalls, hasAuthorization } = checkPrerequisites(
    { ...context, calls: operationCalls.slice(0, -1) },
    {
      bundle: call.to,
      pulls,
      authorize,
      exactApprovals:
        revoke !== undefined || !isShippedZeroExLeverageBundle(intent.chain_id, call.to),
    },
  );
  checkedCalls.push(checked(call, decoded));
  if (revoke !== undefined) {
    if (!hasAuthorization) {
      throw new CalldataCallError('authorization', revoke.id);
    }
    checkedCalls.push(checkAuthorization(revoke, { bundle: call.to, isAuthorized: false }));
  }
  return checkedCalls;
}

/** @internal */
export const leverageRules = {
  'blue.lever': verifyLeverage,
  'blue.delever': verifyLeverage,
  'blue.close': verifyLeverage,
};
