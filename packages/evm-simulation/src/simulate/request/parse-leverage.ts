import type { MarketId } from '@morpho-org/blue-sdk';

import { type Address, isAddressEqual, zeroAddress } from 'viem';

import {
  LEVERAGE_OPERATION_TYPES,
  type LeverageOperationLimit,
  type LeverageOperationType,
  type ZeroExLeverageQuote,
} from '../../limits.js';

/** Scalar field checks the leverage parser shares with the request parser. @internal */
export interface LeverageFieldChecks {
  readonly errors: string[];
  address(value: unknown, path: string): Address | undefined;
  marketId(value: unknown, path: string): MarketId | undefined;
  uint256(value: unknown, path: string): bigint | undefined;
  keys(value: unknown, args: { readonly allow: readonly string[]; readonly path: string }): void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether `type` names a ZeroExLeverageBundlesV1 operation.
 *
 * @internal
 * @param type - An operation limit's `type` field.
 * @returns `true` for `blueLever`, `blueDelever` and `blueLeverageClose`.
 */
export const isLeverageOperationType = (type: unknown): type is LeverageOperationType =>
  LEVERAGE_OPERATION_TYPES.some((candidate) => candidate === type);

const QUOTE_MODE: Record<LeverageOperationType, ZeroExLeverageQuote['mode']> = {
  blueLever: 'exactOutput',
  blueDelever: 'exactInput',
  blueLeverageClose: 'exactOutput',
};

/** The quote's declared integrator fee: `undefined` when it has none, `null` when it is malformed. */
function parseSwapFee(
  check: LeverageFieldChecks,
  {
    swapFee,
    path,
    input,
    sellToken,
    settler,
  }: {
    readonly swapFee: unknown;
    readonly path: string;
    readonly input: bigint | undefined;
    readonly sellToken: Address | undefined;
    readonly settler: Address | undefined;
  },
): NonNullable<ZeroExLeverageQuote['swapFee']> | null | undefined {
  if (swapFee === undefined) {
    return undefined;
  }
  if (!isRecord(swapFee)) {
    check.errors.push(`${path}: must be an object`);
    return null;
  }
  // `token` and `pct` are accepted so the SDK action's `args.swapFee` can be passed as is; only `token` is checked.
  check.keys(swapFee, { allow: ['recipient', 'assets', 'token', 'pct'], path });
  const token =
    swapFee.token === undefined ? undefined : check.address(swapFee.token, `${path}.token`);
  const pct = swapFee.pct === undefined ? undefined : check.uint256(swapFee.pct, `${path}.pct`);
  if (
    (swapFee.token !== undefined && token === undefined) ||
    (swapFee.pct !== undefined && pct === undefined)
  ) {
    return null;
  }
  if (token !== undefined && sellToken !== undefined && !isAddressEqual(token, sellToken)) {
    check.errors.push(`${path}.token: must be the quote's sellToken`);
    return null;
  }
  const recipient = check.address(swapFee.recipient, `${path}.recipient`);
  const assets = check.uint256(swapFee.assets, `${path}.assets`);
  if (recipient !== undefined && isAddressEqual(recipient, zeroAddress)) {
    check.errors.push(`${path}.recipient: must not be the zero address`);
    return null;
  }
  // The check sums what the Settler sends the recipient, so the Settler itself cannot be it.
  if (recipient !== undefined && settler !== undefined && isAddressEqual(recipient, settler)) {
    check.errors.push(`${path}.recipient: must not be the quote's settler`);
    return null;
  }
  if (assets !== undefined && input !== undefined && assets >= input) {
    check.errors.push(`${path}.assets: must be below the quote's input`);
    return null;
  }
  if (recipient === undefined || assets === undefined) {
    return null;
  }
  return {
    recipient,
    assets,
    ...(token !== undefined && { token }),
    ...(pct !== undefined && { pct }),
  };
}

function parseQuote(
  check: LeverageFieldChecks,
  {
    quote,
    path,
    type,
  }: {
    readonly quote: unknown;
    readonly path: string;
    readonly type: LeverageOperationType;
  },
): ZeroExLeverageQuote | undefined {
  if (!isRecord(quote)) {
    check.errors.push(`${path}: must be an object`);
    return undefined;
  }
  // A Delever is sized either by the collateral it sells (exact input) or by the debt it repays (exact output).
  const mode =
    type === 'blueDelever' && quote.mode === 'exactOutput' ? 'exactOutput' : QUOTE_MODE[type];
  const amounts =
    mode === 'exactOutput'
      ? (['buyAmount', 'maxSellAmount'] as const)
      : (['sellAmount', 'minBuyAmount'] as const);
  check.keys(quote, {
    allow: ['settler', 'sellToken', 'buyToken', 'mode', 'swapFee', ...amounts],
    path,
  });
  if (quote.mode !== mode) {
    const expected = type === 'blueDelever' ? '"exactInput" or "exactOutput"' : `"${mode}"`;
    check.errors.push(`${path}.mode: must be ${expected} for "${type}"`);
  }
  const settler = check.address(quote.settler, `${path}.settler`);
  const sellToken = check.address(quote.sellToken, `${path}.sellToken`);
  const buyToken = check.address(quote.buyToken, `${path}.buyToken`);
  const [first, second] = amounts.map((key) => {
    const value = check.uint256(quote[key], `${path}.${key}`);
    if (value === 0n) {
      check.errors.push(`${path}.${key}: must be positive`);
    }
    return value;
  });
  if (sellToken !== undefined && buyToken !== undefined && isAddressEqual(sellToken, buyToken)) {
    check.errors.push(`${path}.buyToken: must differ from sellToken`);
  }
  // The fee comes out of the amount the bundle approves: the cap on an exact-output quote, the sale otherwise.
  const swapFee = parseSwapFee(check, {
    swapFee: quote.swapFee,
    path: `${path}.swapFee`,
    input: mode === 'exactOutput' ? second : first,
    sellToken,
    settler,
  });
  if (
    quote.mode !== mode ||
    settler === undefined ||
    sellToken === undefined ||
    buyToken === undefined ||
    first === undefined ||
    second === undefined ||
    first === 0n ||
    second === 0n ||
    swapFee === null
  ) {
    return undefined;
  }
  const base = {
    settler,
    sellToken,
    buyToken,
    ...(swapFee === undefined ? {} : { swapFee }),
  };
  return mode === 'exactOutput'
    ? { ...base, mode, buyAmount: first, maxSellAmount: second }
    : { ...base, mode, sellAmount: first, minBuyAmount: second };
}

function parseLeverInputs(
  check: LeverageFieldChecks,
  { inputs, path }: { readonly inputs: unknown; readonly path: string },
) {
  if (!isRecord(inputs)) {
    check.errors.push(`${path}: must be an object`);
    return undefined;
  }
  check.keys(inputs, {
    allow: ['collateralAssets', 'loanAssets', 'nativeAssets'],
    path,
  });
  const collateralAssets = check.uint256(inputs.collateralAssets, `${path}.collateralAssets`);
  const loanAssets = check.uint256(inputs.loanAssets, `${path}.loanAssets`);
  const nativeAssets =
    inputs.nativeAssets === undefined
      ? 0n
      : check.uint256(inputs.nativeAssets, `${path}.nativeAssets`);
  if (collateralAssets === undefined || loanAssets === undefined || nativeAssets === undefined) {
    return undefined;
  }
  return {
    collateralAssets,
    loanAssets,
    ...(nativeAssets > 0n && { nativeAssets }),
  };
}

/**
 * Validates one ZeroExLeverageBundlesV1 operation limit: its market, its typed inputs (Lever only), its 0x quote in
 * the mode the operation signs (exact output for Lever and Close, either mode for Delever) and,
 * for a Lever, its reallocation penalty. It requires and normalizes `account` for comparison with the sender
 * before call matching. `receiver` is rejected, since the bundle pays the transaction sender.
 *
 * @internal
 * @param check - Field checks collecting errors.
 * @param args - The raw operation, already known to carry a leverage `type`, and its path.
 * @param args.operation - Raw operation limit.
 * @param args.path - Path used in error messages.
 * @returns The normalized limit, or `undefined` when a field error was recorded.
 */
export function parseLeverageLimit(
  check: LeverageFieldChecks,
  { operation, path }: { readonly operation: Record<string, unknown>; readonly path: string },
): LeverageOperationLimit | undefined {
  const type = operation.type as LeverageOperationType;
  const errorsBefore = check.errors.length;
  check.keys(operation, {
    allow: [
      'type',
      'marketId',
      'account',
      'zeroExQuote',
      ...(type === 'blueLever' ? ['inputs', 'reallocationPenalty'] : []),
    ],
    path,
  });
  const marketId = check.marketId(operation.marketId, `${path}.marketId`);
  const account = check.address(operation.account, `${path}.account`);
  const zeroExQuote = parseQuote(check, {
    quote: operation.zeroExQuote,
    path: `${path}.zeroExQuote`,
    type,
  });
  const inputs =
    type === 'blueLever'
      ? parseLeverInputs(check, {
          inputs: operation.inputs,
          path: `${path}.inputs`,
        })
      : undefined;
  const reallocationPenalty =
    type === 'blueLever' && operation.reallocationPenalty !== undefined
      ? check.uint256(operation.reallocationPenalty, `${path}.reallocationPenalty`)
      : undefined;
  if (check.errors.length !== errorsBefore || marketId === undefined || account === undefined) {
    return undefined;
  }
  if (type === 'blueLever') {
    return {
      type,
      marketId,
      account,
      inputs: inputs as NonNullable<typeof inputs>,
      zeroExQuote: zeroExQuote as ExactOutputQuote,
      ...(reallocationPenalty !== undefined && reallocationPenalty > 0n && { reallocationPenalty }),
    };
  }
  if (type === 'blueDelever') {
    return {
      type,
      marketId,
      account,
      zeroExQuote: zeroExQuote as ZeroExLeverageQuote,
    };
  }
  return {
    type,
    marketId,
    account,
    zeroExQuote: zeroExQuote as ExactOutputQuote,
  };
}

type ExactOutputQuote = Extract<ZeroExLeverageQuote, { mode: 'exactOutput' }>;
