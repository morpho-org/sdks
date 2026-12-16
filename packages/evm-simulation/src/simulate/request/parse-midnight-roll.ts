import type { MarketId } from '@morpho-org/blue-sdk';
import type { Address, Hex } from 'viem';

import type { MidnightRollConfig, MidnightRollOperationLimit } from '../../limits.js';

/** Operation type of a BlueFallbackRolling roll limit. @internal */
export const MIDNIGHT_ROLL_OPERATION_TYPE = 'midnightBlueFallbackRollingRoll';

/** Scalar field checks the roll parser shares with the request parser. @internal */
export interface MidnightRollFieldChecks {
  readonly errors: string[];
  address(value: unknown, path: string): Address | undefined;
  bytes32(value: unknown, path: string): Hex | undefined;
  marketId(value: unknown, path: string): MarketId | undefined;
  uint256(value: unknown, path: string): bigint | undefined;
  keys(value: unknown, args: { readonly allow: readonly string[]; readonly path: string }): void;
}

const CONFIG_FIELDS = [
  'start',
  'end',
  'incentiveAtStart',
  'incentiveAtEnd',
  'minRollableAssets',
] as const satisfies readonly (keyof MidnightRollConfig)[];

/**
 * Whether `type` names a BlueFallbackRolling roll operation.
 *
 * @internal
 * @param type - An operation limit's `type` field.
 * @returns `true` for `midnightBlueFallbackRollingRoll`.
 */
export const isMidnightRollOperationType = (
  type: unknown,
): type is typeof MIDNIGHT_ROLL_OPERATION_TYPE => type === MIDNIGHT_ROLL_OPERATION_TYPE;

/**
 * Parses a BlueFallbackRolling configuration: five uint256 fields, with `start < end`.
 *
 * @internal
 * @param check - Field checks collecting errors.
 * @param args - The raw configuration and its path.
 * @param args.config - Raw configuration.
 * @param args.path - Path used in error messages.
 * @returns The configuration, or `undefined` when a field error was recorded.
 */
function parseMidnightRollConfig(
  check: MidnightRollFieldChecks,
  { config, path }: { readonly config: unknown; readonly path: string },
): MidnightRollConfig | undefined {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    check.errors.push(`${path}: must be an object`);
    return undefined;
  }
  check.keys(config, { allow: CONFIG_FIELDS, path });
  const [start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets] = CONFIG_FIELDS.map(
    (field) => check.uint256(Reflect.get(config, field), `${path}.${field}`),
  );
  if (
    start === undefined ||
    end === undefined ||
    incentiveAtStart === undefined ||
    incentiveAtEnd === undefined ||
    minRollableAssets === undefined
  ) {
    return undefined;
  }
  if (end <= start) {
    check.errors.push(`${path}.end: must be after start`);
    return undefined;
  }
  return { start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets };
}

/**
 * Validates one `midnightBlueFallbackRollingRoll` limit: its account, Midnight and Blue market ids, collateral
 * index, positive `assets` and configuration.
 *
 * @internal
 * @param check - Field checks collecting errors.
 * @param args - The raw operation, already known to carry the roll `type`, and its path.
 * @param args.operation - Raw operation limit.
 * @param args.path - Path used in error messages.
 * @returns The normalized limit, or `undefined` when a field error was recorded.
 */
export function parseMidnightRollLimit(
  check: MidnightRollFieldChecks,
  { operation, path }: { readonly operation: Record<string, unknown>; readonly path: string },
): MidnightRollOperationLimit | undefined {
  const errorsBefore = check.errors.length;
  check.keys(operation, {
    allow: ['type', 'account', 'marketId', 'blueMarketId', 'collateralIndex', 'assets', 'config'],
    path,
  });
  const account = check.address(operation.account, `${path}.account`);
  const marketId = check.bytes32(operation.marketId, `${path}.marketId`);
  const blueMarketId = check.marketId(operation.blueMarketId, `${path}.blueMarketId`);
  const collateralIndex = check.uint256(operation.collateralIndex, `${path}.collateralIndex`);
  const assets = check.uint256(operation.assets, `${path}.assets`);
  if (assets === 0n) {
    check.errors.push(`${path}.assets: must be positive`);
  }
  const config = parseMidnightRollConfig(check, {
    config: operation.config,
    path: `${path}.config`,
  });
  if (
    check.errors.length !== errorsBefore ||
    account === undefined ||
    marketId === undefined ||
    blueMarketId === undefined ||
    collateralIndex === undefined ||
    assets === undefined ||
    config === undefined
  ) {
    return undefined;
  }
  return {
    type: MIDNIGHT_ROLL_OPERATION_TYPE,
    account,
    marketId,
    blueMarketId,
    collateralIndex,
    assets,
    config,
  };
}
