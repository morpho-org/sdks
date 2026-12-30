import type { Abi, Address, Hex } from 'viem';

import { deepFreeze } from '@morpho-org/morpho-ts';
import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  isAddress,
  isAddressEqual,
  isHex,
  maxUint256,
  zeroAddress,
} from 'viem';

import type { CalldataCall, CalldataIntent, DecodedCalldataCall } from './types.js';

import {
  CalldataAmountError,
  CalldataCallError,
  CalldataDecodeError,
  CalldataFeeError,
  CalldataRecipientError,
  CalldataTargetError,
  CalldataUnsupportedError,
} from './errors.js';

/** @internal */
export function sameAddress(a: Address | undefined, b: Address | undefined) {
  return (
    typeof a === 'string' &&
    typeof b === 'string' &&
    isAddress(a, { strict: false }) &&
    isAddress(b, { strict: false }) &&
    isAddressEqual(a, b)
  );
}

/** @internal */
export function sameHex(a: Hex | undefined, b: Hex | undefined) {
  return (
    typeof a === 'string' &&
    typeof b === 'string' &&
    isHex(a) &&
    a.toLowerCase() === b.toLowerCase()
  );
}

/** @internal */
export function requireTarget(call: CalldataCall, target: Address | undefined) {
  if (!sameAddress(call.to, target)) {
    throw new CalldataTargetError('to', call.id);
  }
}

/** @internal */
export function uint(value: string, { field, call }: { field: string; call: CalldataCall }) {
  if (typeof value !== 'string' || !/^[0-9]{1,78}$/.test(value)) {
    throw new CalldataAmountError(field, call.id);
  }
  const parsed = BigInt(value);
  if (parsed > maxUint256) {
    throw new CalldataAmountError(field, call.id);
  }
  return parsed;
}

/** @internal */
export function requireAmount(
  actual: bigint,
  { expected, call, field = 'amount' }: { expected: bigint; call: CalldataCall; field?: string },
) {
  if (actual !== expected) {
    throw new CalldataAmountError(field, call.id);
  }
}

/**
 * Reads a caller's limit. uint256-max is refused because it bounds nothing, and zero because it allows nothing, unless
 * allowing nothing is a valid request.
 *
 * @internal
 */
export function readLimit(
  value: string,
  { field, call, allowZero = false }: { field: string; call: CalldataCall; allowZero?: boolean },
) {
  const limit = uint(value, { field, call });
  if ((limit === 0n && !allowZero) || limit === maxUint256) {
    throw new CalldataAmountError(field, call.id);
  }
  return limit;
}

/** The caller's cap on a funding approval, or `undefined` when the intent sets none. @internal */
export function approvalLimit(
  intent: { readonly max_approval_assets?: string },
  call: CalldataCall,
) {
  return intent.max_approval_assets === undefined
    ? undefined
    : readLimit(intent.max_approval_assets, { field: 'max_approval_assets', call });
}

/** Refuses a limit on an action whose calls encode nothing to compare it with, so it is never silently ignored. @internal */
export function requireApplicableLimits(
  intent: {
    readonly action: string;
    readonly amount?: unknown;
    readonly collateral_amount?: unknown;
    readonly limits?: unknown;
  },
  callId: string | undefined,
) {
  const { action } = intent;
  const isDeposit = action === 'vault_v1.deposit' || action === 'vault_v2.deposit';
  const isWithdraw = action === 'vault_v1.withdraw' || action === 'vault_v2.withdraw';
  const isForce = action === 'vault_v2.force_withdraw';
  const isAll = (intent.amount as { readonly unit?: unknown } | null | undefined)?.unit === 'all';
  const hasCollateral = intent.collateral_amount !== undefined;
  const isBorrowing = action === 'blue.borrow' || action === 'blue.refinance';
  const limits: { readonly [field: string]: unknown } = { ...intent };
  for (const [field, applies] of [
    ['max_share_price', isDeposit],
    ['min_share_price', isForce && !isAll],
    ['force_deallocate_penalties', action === 'vault_v2.redeem_in_kind' || (isForce && isAll)],
    ['exit_adapter', isForce && !isAll],
    ['min_shares', (isWithdraw || isForce || action === 'blue.withdraw') && isAll],
    ['min_assets', action === 'blue.withdraw' && isAll],
    [
      'max_approval_assets',
      isDeposit ||
        action === 'blue.supply' ||
        action === 'blue.supply_collateral' ||
        action === 'blue.repay' ||
        (action === 'blue.borrow' && hasCollateral),
    ],
    [
      'max_ltv',
      isBorrowing ||
        action === 'blue.withdraw_collateral' ||
        // A leverage request carries its own cap under `limits` instead.
        ((action === 'blue.lever' || action === 'blue.delever') && intent.limits === undefined) ||
        (action === 'blue.repay' && hasCollateral),
    ],
    ['max_reallocation_assets', isBorrowing || action === 'blue.withdraw'],
    [
      'max_continuous_fee',
      action === 'midnight.lend' ||
        action === 'midnight.take_lend' ||
        action === 'midnight.market_repay' ||
        // An adapter buy requires it; its sell, whose type leaves it out, ignores it as before.
        action === 'vault_v2.midnight_adapter_buy' ||
        action === 'vault_v2.midnight_adapter_sell',
    ],
  ] as const) {
    if (!applies && limits[field] !== undefined) {
      throw new CalldataUnsupportedError(field, callId);
    }
  }
  const requested = intent.limits as { readonly max_ltv?: unknown } | null | undefined;
  if (action === 'blue.close' && requested?.max_ltv !== undefined) {
    throw new CalldataUnsupportedError('limits.max_ltv', callId);
  }
}

/** @internal */
export function requireAccount(
  actual: Address,
  { expected, call, field }: { expected: Address; call: CalldataCall; field: string },
) {
  if (!sameAddress(actual, expected)) {
    throw new CalldataRecipientError(field, call.id);
  }
}

/** @internal */
export function requireFee(
  { pct, recipient }: { pct: bigint; recipient: Address | undefined },
  {
    intent,
    call,
  }: {
    intent: {
      readonly max_fee_bps: number;
      readonly referral_fee?: {
        readonly bps: number;
        readonly recipient: Address;
      };
    };
    call: CalldataCall;
  },
) {
  if (pct >= 10n ** 18n || pct > BigInt(intent.max_fee_bps) * 10n ** 14n) {
    throw new CalldataFeeError('max_fee_bps', call.id);
  }
  if (intent.referral_fee !== undefined) {
    const bps = intent.referral_fee?.bps;
    if (
      typeof bps !== 'number' ||
      !Number.isInteger(bps) ||
      bps < 0 ||
      bps > 10_000 ||
      pct > BigInt(bps) * 10n ** 14n
    ) {
      throw new CalldataFeeError('referral_fee.bps', call.id);
    }
  }
  if (pct > 0n && !sameAddress(recipient, intent.referral_fee?.recipient)) {
    throw new CalldataFeeError('referral_fee.recipient', call.id);
  }
}

/** @internal */
export function requireNativeBudget(
  value: bigint,
  {
    funding,
    call,
  }: {
    funding?: { type: 'erc20' } | { type: 'native' | 'auto'; max_native_assets: string };
    call: CalldataCall;
  },
) {
  if (
    value !== 0n &&
    ((funding?.type !== 'native' && funding?.type !== 'auto') ||
      value > uint(funding.max_native_assets, { field: 'max_native_assets', call }))
  ) {
    throw new CalldataAmountError('value', call.id);
  }
}

/** @internal */
export function decode<const A extends Abi>(
  call: CalldataCall,
  { abi, nested = false }: { abi: A; nested?: boolean },
) {
  try {
    const decoded = decodeFunctionData({ abi, data: call.data });
    const canonical = encodeFunctionData({
      abi: abi as Abi,
      functionName: decoded.functionName,
      args: decoded.args as readonly unknown[] | undefined,
    });
    const data = call.data.toLowerCase();
    if (
      !/^0x(?:[0-9a-f]{2})+$/.test(data) ||
      !data.startsWith(canonical.toLowerCase()) ||
      (nested && data.length !== canonical.length)
    ) {
      throw new CalldataDecodeError('data', call.id);
    }
    return decoded;
  } catch (cause) {
    if (cause instanceof CalldataDecodeError) {
      throw cause;
    }
    throw new CalldataDecodeError('data', { callId: call.id, cause });
  }
}

/**
 * Checks what the request fixes on the action's own call: its last argument, the onchain deadline, is not after
 * `expires_at`, and the bytes behind its arguments carry `calldata_origin` after a 4-byte timestamp.
 *
 * @internal
 */
export function requireRequestTerms(
  call: CalldataCall,
  {
    intent,
    abi,
    decoded,
    deadline,
  }: {
    intent: { readonly calldata_origin?: Hex; readonly expires_at?: number };
    abi: Abi;
    decoded: { readonly functionName: string; readonly args?: readonly unknown[] };
    deadline?: bigint;
  },
) {
  const { expires_at: expiresAt, calldata_origin: origin } = intent;
  if (expiresAt !== undefined && deadline !== undefined) {
    if (!Number.isSafeInteger(expiresAt) || expiresAt < 0) {
      throw new CalldataCallError('expires_at', call.id);
    }
    if (deadline > BigInt(expiresAt)) {
      throw new CalldataCallError('deadline', call.id);
    }
  }
  if (origin === undefined) {
    return;
  }
  // A 4-byte timestamp, the requested origin and, optionally, the API's own 4-byte origin.
  const suffix = call.data.slice(encodeFunctionData({ abi, ...decoded }).length);
  if (
    (suffix.length !== 16 && suffix.length !== 24) ||
    !sameHex(origin, `0x${suffix.slice(8, 16)}`)
  ) {
    throw new CalldataCallError('calldata_origin', call.id);
  }
}

/** @internal */
export function checked(
  call: CalldataCall,
  decoded: {
    readonly functionName: string;
    readonly args?: readonly unknown[];
    readonly calls?: readonly DecodedCalldataCall[];
  },
): DecodedCalldataCall {
  return deepFreeze({
    call: {
      id: call.id,
      kind: call.kind,
      to: call.to,
      data: call.data,
      value: call.value,
    },
    functionName: decoded.functionName,
    args: decoded.args ?? [],
    ...(decoded.calls ? { calls: decoded.calls } : {}),
  });
}

/** @internal */
export function innerCall(
  call: CalldataCall,
  { data, index }: { data: Hex; index: number },
): CalldataCall {
  return { ...call, id: `${call.id}.${index}`, data, value: '0' };
}

/** @internal */
export function mainCall(calls: readonly CalldataCall[], maxCount: number) {
  const call = calls.at(-1);
  if (call == null || calls.length > maxCount) {
    throw new CalldataCallError('calls', calls[0]?.id);
  }
  return call;
}

/** @internal */
export function isCallAddress(value: Address) {
  return typeof value === 'string' && isAddress(value, { strict: false });
}

const VAULT_ACTIONS: ReadonlySet<unknown> = new Set([
  'vault_v1.deposit',
  'vault_v1.withdraw',
  'vault_v2.deposit',
  'vault_v2.withdraw',
  'vault_v2.force_withdraw',
  'vault_v2.redeem_in_kind',
]);

/** @internal */
export function requireIntentVault(intent: CalldataIntent, callId?: string) {
  // Untyped callers can omit `vault`; a Vault V1 or V2 action is refused without it, as Go's
  // VaultCalldataIntent is. Midnight adapter intents reach their own rule.
  if (!('vault' in intent)) {
    if (VAULT_ACTIONS.has(intent.action)) {
      throw new CalldataTargetError('vault', callId);
    }
    return;
  }
  if (!isCallAddress(intent.vault) || sameAddress(intent.vault, zeroAddress)) {
    throw new CalldataTargetError('vault', callId);
  }
}

/** @internal */
export function approval(
  call: CalldataCall,
  {
    spender: expectedSpender,
    token: expectedToken,
    allowReset = false,
    minAmount = 0n,
    maxAmount,
  }: {
    spender: Address;
    token?: Address;
    allowReset?: boolean;
    minAmount?: bigint;
    maxAmount?: bigint;
  },
) {
  if (expectedToken != null && !sameAddress(call.to, expectedToken)) {
    throw new CalldataTargetError('approval.token', call.id);
  }
  requireAmount(uint(call.value, { field: 'value', call }), {
    expected: 0n,
    call,
    field: 'value',
  });
  const decoded = decode(call, { abi: erc20Abi });
  if (decoded.functionName !== 'approve') {
    throw new CalldataCallError('function', call.id);
  }
  const [spender, amount] = decoded.args;
  if (!sameAddress(spender, expectedSpender)) {
    throw new CalldataTargetError('approval.spender', call.id);
  }
  if (amount === 0n && !allowReset) {
    throw new CalldataCallError('approval', call.id);
  }
  if (amount !== 0n && amount < minAmount) {
    throw new CalldataAmountError('approval.amount', call.id);
  }
  if (maxAmount !== undefined && amount > maxAmount) {
    throw new CalldataAmountError('max_approval_assets', call.id);
  }
  return { ...decoded, call: checked(call, decoded) };
}
