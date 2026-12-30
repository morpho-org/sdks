import { type Address, isAddress, maxUint256 } from 'viem';

import type {
  BlueLeverageCalldataIntent,
  BlueLeverageRequestIntent,
  CalldataCall,
} from './types.js';

import { readLimit, sameAddress, uint } from './checks.js';
import { CalldataAmountError, CalldataCallError, CalldataFeeError } from './errors.js';

// 10%, the most the swap checks accept for either fee.
const MAX_SWAP_FEE_BPS = 1_000;
const BPS = 10_000n;

/** Decoded arguments of a leverage call the intent bounds. @internal */
export type LeverageArguments = {
  readonly loanToken: Address;
  readonly collateralToken: Address;
  /** `minCollateralToBuy`, `minRepayAssets` or `minLoanOut`. */
  readonly output: bigint;
  /** Most the swap sells. */
  readonly swapInput: bigint;
  readonly deadline: bigint;
  /** Lever only. */
  readonly collateralAssets?: bigint;
  readonly loanAssets?: bigint;
  readonly maxBorrowAssets?: bigint;
  /** Lever and Delever only. */
  readonly maxLtv?: bigint;
};

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requestedAssets(amount: unknown, { field, call }: { field: string; call: CalldataCall }) {
  if (!isObject(amount) || amount.unit !== 'assets') {
    throw new CalldataAmountError(`${field}.unit`, call.id);
  }
  const value = uint(amount.value as string, { field, call });
  if (value === 0n) {
    throw new CalldataAmountError(field, call.id);
  }
  return value;
}

function requireRequested(
  actual: bigint | undefined,
  { amount, field, call }: { amount: unknown; field: string; call: CalldataCall },
) {
  if (actual !== requestedAssets(amount, { field, call })) {
    throw new CalldataAmountError(field, call.id);
  }
}

function requireAtMost(
  actual: bigint,
  { limit, field, call }: { limit: unknown; field: string; call: CalldataCall },
) {
  const most = uint(limit as string, { field: `limits.${field}`, call });
  if (most === maxUint256 || actual > most) {
    throw new CalldataAmountError(`limits.${field}`, call.id);
  }
}

function requireAtLeast(
  actual: bigint,
  { limit, field, call }: { limit: unknown; field: string; call: CalldataCall },
) {
  if (actual < readLimit(limit as string, { field: `limits.${field}`, call })) {
    throw new CalldataAmountError(`limits.${field}`, call.id);
  }
}

function feeBps(bps: unknown, { field, call }: { field: string; call: CalldataCall }) {
  if (typeof bps !== 'number' || !Number.isInteger(bps) || bps < 0 || bps > MAX_SWAP_FEE_BPS) {
    throw new CalldataFeeError(field, call.id);
  }
  return BigInt(bps);
}

function swapFee(
  fee: unknown,
  { args, sellToken, call }: { args: LeverageArguments; sellToken: Address; call: CalldataCall },
): BlueLeverageCalldataIntent['swap_fee'] {
  if (fee === undefined || fee === null) {
    return undefined;
  }
  if (!isObject(fee)) {
    throw new CalldataFeeError('swap_fee', call.id);
  }
  const bps = feeBps(fee.bps, { field: 'swap_fee.bps', call });
  if (bps === 0n) {
    throw new CalldataFeeError('swap_fee.bps', call.id);
  }
  return {
    ppm: Number(bps * 100n),
    recipient: fee.recipient as Address,
    token: sellToken,
    assets: ((args.swapInput * bps) / BPS).toString(),
  };
}

// The 0x fee is the one term only the quote knows. The response reports it, the swap check requires the calldata to
// pay that reported fee, and the rate the calldata encodes must fit the caller's cap.
function zeroExFee(
  estimatedSwap: unknown,
  { sellToken, call }: { sellToken: Address; call: CalldataCall },
): BlueLeverageCalldataIntent['zero_ex_fee'] {
  const fees = isObject(estimatedSwap) ? estimatedSwap.fees : [];
  if (!Array.isArray(fees) || !fees.every(isObject)) {
    throw new CalldataFeeError('zero_ex_fee', call.id);
  }
  const reported = fees.filter(({ kind }) => kind === 'swap_provider');
  const [fee] = reported;
  if (fee === undefined) {
    return undefined;
  }
  const { token_address: token, amount: assets } = fee;
  if (reported.length > 1 || typeof token !== 'string' || !isAddress(token, { strict: false })) {
    throw new CalldataFeeError('zero_ex_fee', call.id);
  }
  const amount = uint(assets as string, { field: 'zero_ex_fee.amount', call });
  if (amount === 0n) {
    return undefined;
  }
  const bought = uint((estimatedSwap as { buy_assets?: unknown }).buy_assets as string, {
    field: 'zero_ex_fee.buy_amount',
    call,
  });
  return {
    token,
    amount: amount.toString(),
    ...(!sameAddress(token, sellToken) && { buy_amount: bought.toString() }),
  };
}

/**
 * Checks a leverage call against the request and the caller's limits, then returns the exact intent of that call, so
 * the exact rule can check everything else, with the cap on the 0x fee rate.
 *
 * @internal
 */
export function boundLeverageRequest(
  intent: BlueLeverageRequestIntent,
  {
    args,
    call,
    estimatedSwap,
  }: { args: LeverageArguments; call: CalldataCall; estimatedSwap: unknown },
): { readonly intent: BlueLeverageCalldataIntent; readonly maxZeroExFeePpm?: bigint } {
  const limits: unknown = intent.limits;
  if (!isObject(limits)) {
    throw new CalldataCallError('limits', call.id);
  }
  const deadline = readLimit(limits.max_deadline as string, {
    field: 'limits.max_deadline',
    call,
  });
  if (args.deadline > deadline) {
    throw new CalldataCallError('limits.max_deadline', call.id);
  }
  const sellToken = intent.action === 'blue.lever' ? args.loanToken : args.collateralToken;
  const maxZeroExFeePpm =
    feeBps(limits.max_zero_ex_fee_bps, { field: 'limits.max_zero_ex_fee_bps', call }) * 100n;
  const common = {
    chain_id: intent.chain_id,
    account: intent.account,
    max_fee_bps: intent.max_fee_bps,
    ...(intent.calldata_origin !== undefined && { calldata_origin: intent.calldata_origin }),
    market: intent.market,
    deadline: args.deadline.toString(),
    swap_fee: swapFee(intent.swap_fee, { args, sellToken, call }),
    zero_ex_fee: zeroExFee(estimatedSwap, { sellToken, call }),
  };
  switch (intent.action) {
    case 'blue.lever': {
      const { collateralAssets = 0n, loanAssets = 0n, maxBorrowAssets = 0n } = args;
      requireRequested(args.output, {
        amount: intent.collateral_to_buy,
        field: 'collateral_to_buy',
        call,
      });
      for (const [field, actual] of [
        ['collateral_assets', collateralAssets],
        ['loan_assets', loanAssets],
      ] as const) {
        if (intent[field] !== undefined || actual !== 0n) {
          requireRequested(actual, { amount: intent[field], field, call });
        }
      }
      requireAtMost(maxBorrowAssets, {
        limit: limits.max_borrow_assets,
        field: 'max_borrow_assets',
        call,
      });
      if (limits.max_ltv !== undefined) {
        requireAtMost(args.maxLtv ?? maxUint256, { limit: limits.max_ltv, field: 'max_ltv', call });
      }
      return {
        maxZeroExFeePpm,
        intent: {
          ...common,
          action: intent.action,
          collateral_assets: collateralAssets.toString(),
          loan_assets: loanAssets.toString(),
          min_collateral_to_buy: args.output.toString(),
          max_borrow_assets: maxBorrowAssets.toString(),
          funding: intent.funding,
        },
      };
    }
    case 'blue.delever': {
      const { maxLtv = maxUint256 } = args;
      const sells = intent.collateral_to_sell !== undefined;
      if (sells === (intent.loan_assets_to_repay !== undefined)) {
        throw new CalldataAmountError('amount', call.id);
      }
      if (sells) {
        requireRequested(args.swapInput, {
          amount: intent.collateral_to_sell,
          field: 'collateral_to_sell',
          call,
        });
        requireAtLeast(args.output, {
          limit: limits.min_repay_assets,
          field: 'min_repay_assets',
          call,
        });
      } else {
        requireRequested(args.output, {
          amount: intent.loan_assets_to_repay,
          field: 'loan_assets_to_repay',
          call,
        });
        requireAtMost(args.swapInput, {
          limit: limits.max_collateral_to_sell,
          field: 'max_collateral_to_sell',
          call,
        });
      }
      requireAtMost(maxLtv, { limit: limits.max_ltv, field: 'max_ltv', call });
      return {
        maxZeroExFeePpm,
        intent: {
          ...common,
          action: intent.action,
          max_collateral_to_sell: args.swapInput.toString(),
          min_repay_assets: args.output.toString(),
          max_ltv: maxLtv.toString(),
        },
      };
    }
    case 'blue.close':
      requireAtMost(args.swapInput, {
        limit: limits.max_collateral_in,
        field: 'max_collateral_in',
        call,
      });
      requireAtLeast(args.output, { limit: limits.min_loan_out, field: 'min_loan_out', call });
      return {
        maxZeroExFeePpm,
        intent: {
          ...common,
          action: intent.action,
          max_collateral_in: args.swapInput.toString(),
          min_loan_out: args.output.toString(),
        },
      };
  }
}
