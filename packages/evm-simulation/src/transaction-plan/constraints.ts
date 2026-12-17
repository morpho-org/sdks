import type { TransactionPlanIntentResolution } from '@morpho-org/morpho-sdk';

import { MarketUtils } from '@morpho-org/blue-sdk';
import { type Address, isAddress, isAddressEqual } from 'viem';

import type {
  TransactionPlanBound,
  TransactionPlanConstraints,
  TransactionPlanOutcome,
} from './types.js';

import { SimulationValidationError, TransactionPlanSimulationError } from '../errors.js';

const CONSTRAINT_KEYS = ['tokenDeltas', 'bluePosition'] as const;
const BLUE_POSITION_KEYS = ['supplyShares', 'borrowShares', 'collateral'] as const;

/**
 * Checks the caller's additive constraints before any RPC request: only known keys, one bound per
 * token address (any token, `ethAddress` for native ETH), bounds as bigints with `min <= max`,
 * and a Blue position only for a Blue intent.
 * @internal
 * @throws {SimulationValidationError} For anything else, including `"none"` or `simulate` limits.
 */
export function parseConstraints(
  raw: unknown,
  expected: TransactionPlanIntentResolution,
): TransactionPlanConstraints | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalid(
      'limits: expected additive constraints { tokenDeltas?, bluePosition? }. They only tighten the limits derived from the intent; to replace them, call simulate with your own limits.',
    );
  }
  const unknown = Object.keys(raw).filter(
    (key) => !(CONSTRAINT_KEYS as readonly string[]).includes(key),
  );
  if (unknown.length > 0) {
    throw invalid(
      `limits: unsupported key(s) ${unknown.map((key) => `"${key}"`).join(', ')}. Only tokenDeltas and bluePosition tighten the intent's limits; simulate's own limits cannot replace them here.`,
    );
  }
  const constraints = raw as TransactionPlanConstraints;
  const { tokenDeltas } = constraints;
  if (tokenDeltas !== undefined) {
    if (!Array.isArray(tokenDeltas) || tokenDeltas.length === 0) {
      throw invalid('limits.tokenDeltas: expected a non-empty array of { token, min?, max? }.');
    }
    const seen: Address[] = [];
    for (let index = 0; index < tokenDeltas.length; index++) {
      const entry: unknown = tokenDeltas[index];
      const path = `limits.tokenDeltas[${index}]`;
      if (typeof entry !== 'object' || entry === null) {
        throw invalid(`${path}: expected { token, min?, max? }.`);
      }
      const { token } = entry as { readonly token?: unknown };
      if (typeof token !== 'string' || !isAddress(token, { strict: false })) {
        throw invalid(`${path}.token: expected an address.`);
      }
      if (seen.some((candidate) => isAddressEqual(candidate, token))) {
        throw invalid(`${path}.token: "${token}" is constrained twice.`);
      }
      seen.push(token);
      parseBound(entry, { path, keys: ['token', 'min', 'max'] });
    }
  }
  const { bluePosition } = constraints;
  if (bluePosition !== undefined) {
    if (marketIdOf(expected) === undefined) {
      throw invalid('limits.bluePosition: the intent has no Blue market.');
    }
    if (typeof bluePosition !== 'object' || bluePosition === null) {
      throw invalid('limits.bluePosition: expected { supplyShares?, borrowShares?, collateral? }.');
    }
    const extra = Object.keys(bluePosition).filter(
      (key) => !(BLUE_POSITION_KEYS as readonly string[]).includes(key),
    );
    if (extra.length > 0 || Object.keys(bluePosition).length === 0) {
      throw invalid(
        'limits.bluePosition: expected at least one of supplyShares, borrowShares and collateral, and nothing else.',
      );
    }
    for (const key of BLUE_POSITION_KEYS) {
      const bound: unknown = bluePosition[key];
      if (bound !== undefined) {
        parseBound(bound, { path: `limits.bluePosition.${key}`, keys: ['min', 'max'] });
      }
    }
  }
  return constraints;
}

/**
 * The first additive constraint the run's outcome breaks, as a `"constraintViolated"` error, or
 * `undefined` when all hold. @internal
 */
export function violatedConstraint(
  constraints: TransactionPlanConstraints | undefined,
  {
    outcome,
    account,
    expected,
  }: {
    readonly outcome: TransactionPlanOutcome;
    readonly account: Address;
    readonly expected: TransactionPlanIntentResolution;
  },
): TransactionPlanSimulationError | undefined {
  if (constraints === undefined) {
    return undefined;
  }
  const changes =
    outcome.tokenDeltas.find((delta) => isAddressEqual(delta.account, account))?.changes ?? [];
  for (const [index, { token, min, max }] of (constraints.tokenDeltas ?? []).entries()) {
    const diff = changes
      .filter((change) => isAddressEqual(change.token, token))
      .reduce((sum, change) => sum + change.diff, 0n);
    const broken = outside(diff, { min, max });
    if (broken !== undefined) {
      return violation(`tokenDeltas[${index}].${broken}`, {
        message: `The account's net change of "${token}" is ${diff}, outside the bound ${broken} ${show({ min, max })}`,
      });
    }
  }
  const { bluePosition } = constraints;
  const marketId = marketIdOf(expected);
  if (bluePosition !== undefined && marketId !== undefined) {
    const delta = outcome.bluePositions.find(
      (position) =>
        position.marketId.toLowerCase() === marketId.toLowerCase() &&
        isAddressEqual(position.account, account),
    );
    for (const key of BLUE_POSITION_KEYS) {
      const bound = bluePosition[key];
      if (bound === undefined) {
        continue;
      }
      const value = delta?.[key] ?? 0n;
      const broken = outside(value, bound);
      if (broken !== undefined) {
        return violation(`bluePosition.${key}.${broken}`, {
          message: `The account's Blue ${key} change is ${value}, outside the bound ${broken} ${show(bound)}`,
        });
      }
    }
  }
  return undefined;
}

function parseBound(
  value: unknown,
  { path, keys }: { readonly path: string; readonly keys: readonly string[] },
): void {
  if (typeof value !== 'object' || value === null) {
    throw invalid(`${path}: expected { min?, max? }.`);
  }
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length > 0) {
    throw invalid(`${path}: unsupported key(s) ${extra.join(', ')}.`);
  }
  const { min, max } = value as { readonly min?: unknown; readonly max?: unknown };
  if (min === undefined && max === undefined) {
    throw invalid(`${path}: expected min, max or both.`);
  }
  for (const [name, bound] of [
    ['min', min],
    ['max', max],
  ] as const) {
    if (bound !== undefined && typeof bound !== 'bigint') {
      throw invalid(`${path}.${name}: expected a bigint.`);
    }
  }
  if (typeof min === 'bigint' && typeof max === 'bigint' && min > max) {
    throw invalid(`${path}: min ${min} is above max ${max}, which no outcome meets.`);
  }
}

function outside(value: bigint, { min, max }: TransactionPlanBound): 'min' | 'max' | undefined {
  if (min !== undefined && value < min) {
    return 'min';
  }
  if (max !== undefined && value > max) {
    return 'max';
  }
  return undefined;
}

function show({ min, max }: TransactionPlanBound): string {
  return `[${min ?? '-∞'}, ${max ?? '+∞'}]`;
}

function marketIdOf(expected: TransactionPlanIntentResolution): string | undefined {
  const { marketParams } = expected.action.inputs as {
    readonly marketParams?: Parameters<typeof MarketUtils.getMarketId>[0];
  };
  return marketParams === undefined ? undefined : MarketUtils.getMarketId(marketParams);
}

function invalid(message: string): SimulationValidationError {
  return new SimulationValidationError(message);
}

function violation(
  field: string,
  { message }: { readonly message: string },
): TransactionPlanSimulationError {
  return new TransactionPlanSimulationError({
    reason: 'constraintViolated',
    message: `${message}. The plan does not meet the caller's limits; do not sign it.`,
    field,
  });
}
