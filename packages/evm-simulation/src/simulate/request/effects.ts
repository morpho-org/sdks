import { type Address, getAddress, type Hex, isAddress, isHex, maxUint256, zeroHash } from 'viem';

import type { SimulationEffect } from '../../limits.js';

import { SimulationValidationError } from '../../errors.js';

const CONFIG_FIELDS = [
  'start',
  'end',
  'incentiveAtStart',
  'incentiveAtEnd',
  'minRollableAssets',
] as const;

const invalid = (path: string): never => {
  throw new SimulationValidationError(
    `Invalid ${path}. Supply a valid transaction-bound control effect.`,
    [path],
  );
};

/** Validate exact control effects and caller-transaction indices. @internal */
export function parseEffects(
  value: unknown,
  transactionCount: number,
): readonly SimulationEffect[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    return invalid('limits.effects: must be an array');
  }
  return Array.from(value, (raw: unknown, index) =>
    parseEffect(raw, { path: `limits.effects[${index}]`, transactionCount }),
  );
}

function bytes32(value: unknown, path: string): Hex {
  if (typeof value !== 'string' || !isHex(value, { strict: true }) || value.length !== 66) {
    return invalid(`${path}: must contain bytes32 values`);
  }
  return value.toLowerCase() as Hex;
}

function parseEffect(
  raw: unknown,
  { path, transactionCount }: { readonly path: string; readonly transactionCount: number },
): SimulationEffect {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return invalid(path);
  }
  const field = (key: string): unknown => Reflect.get(raw, key);
  const address = (key: string): Address => {
    const value = field(key);
    if (typeof value !== 'string' || !isAddress(value)) {
      return invalid(`${path}.${key}`);
    }
    return getAddress(value);
  };
  const boolean = (): boolean => {
    const value = field('isAuthorized');
    return typeof value === 'boolean' ? value : invalid(`${path}.isAuthorized`);
  };
  const txIdx = field('txIdx');
  if (
    txIdx !== undefined &&
    (typeof txIdx !== 'number' ||
      !Number.isSafeInteger(txIdx) ||
      txIdx < 0 ||
      txIdx >= transactionCount)
  ) {
    return invalid(`${path}.txIdx: must index a caller transaction`);
  }
  const binding = txIdx === undefined ? {} : { txIdx: txIdx as number };
  const type = field('type');
  const keys = (allowed: readonly string[]) => {
    if (Object.keys(raw).some((key) => !['type', 'txIdx', ...allowed].includes(key))) {
      invalid(`${path}: unknown field`);
    }
  };
  switch (type) {
    case 'erc20Approval': {
      keys(['token', 'owner', 'spender', 'amount']);
      const amount = field('amount');
      if (typeof amount !== 'bigint' || amount < 0n || amount > maxUint256) {
        return invalid(`${path}.amount`);
      }
      return {
        ...binding,
        type,
        token: address('token'),
        owner: address('owner'),
        spender: address('spender'),
        amount,
      };
    }
    case 'blueAuthorization':
      keys(['authorizer', 'authorized', 'isAuthorized']);
      return {
        ...binding,
        type,
        authorizer: address('authorizer'),
        authorized: address('authorized'),
        isAuthorized: boolean(),
      };
    case 'midnightAuthorization':
      keys(['onBehalf', 'authorized', 'isAuthorized']);
      return {
        ...binding,
        type,
        onBehalf: address('onBehalf'),
        authorized: address('authorized'),
        isAuthorized: boolean(),
      };
    case 'midnightCancelOffers': {
      keys(['onBehalf', 'groups']);
      const groups = field('groups');
      if (!Array.isArray(groups) || groups.length === 0) {
        return invalid(`${path}.groups: must be non-empty`);
      }
      const parsed = Array.from(groups, (group: unknown) => {
        if (typeof group !== 'string' || !isHex(group, { strict: true }) || group.length !== 66) {
          return invalid(`${path}.groups: must contain bytes32 groups`);
        }
        return group.toLowerCase() as `0x${string}`;
      });
      if (new Set(parsed).size !== parsed.length) {
        return invalid(`${path}.groups: duplicate group`);
      }
      return {
        ...binding,
        type,
        onBehalf: address('onBehalf'),
        groups: parsed,
      };
    }
    case 'midnightPublication': {
      keys(['onBehalf', 'ratifier', 'root', 'cancelledGroups']);
      const root = bytes32(field('root'), `${path}.root`);
      if (root === zeroHash) {
        return invalid(`${path}.root: must be non-zero`);
      }
      const groups = field('cancelledGroups');
      if (!Array.isArray(groups)) {
        return invalid(`${path}.cancelledGroups: must be an array`);
      }
      const cancelledGroups = Array.from(groups, (group: unknown) =>
        bytes32(group, `${path}.cancelledGroups`),
      );
      if (new Set(cancelledGroups).size !== cancelledGroups.length) {
        return invalid(`${path}.cancelledGroups: duplicate group`);
      }
      return {
        ...binding,
        type,
        onBehalf: address('onBehalf'),
        ratifier: address('ratifier'),
        root,
        cancelledGroups,
      };
    }
    case 'midnightBlueFallbackRollingSetConfig': {
      keys(['user', 'midnightMarket', 'blueMarket', 'config', 'enabled']);
      const marketIdField = (key: string): Hex => {
        const value = field(key);
        return typeof value === 'string' && isHex(value, { strict: true }) && value.length === 66
          ? (value.toLowerCase() as Hex)
          : invalid(`${path}.${key}`);
      };
      const enabled = field('enabled');
      if (typeof enabled !== 'boolean') {
        return invalid(`${path}.enabled`);
      }
      const config = field('config');
      if (typeof config !== 'object' || config === null || Array.isArray(config)) {
        return invalid(`${path}.config`);
      }
      if (Object.keys(config).some((key) => !(CONFIG_FIELDS as readonly string[]).includes(key))) {
        return invalid(`${path}.config: unknown field`);
      }
      const [start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets] = CONFIG_FIELDS.map(
        (key) => {
          const value: unknown = Reflect.get(config, key);
          return typeof value === 'bigint' && value >= 0n && value <= maxUint256
            ? value
            : invalid(`${path}.config.${key}`);
        },
      ) as [bigint, bigint, bigint, bigint, bigint];
      return {
        ...binding,
        type,
        user: address('user'),
        midnightMarket: marketIdField('midnightMarket'),
        blueMarket: marketIdField('blueMarket'),
        config: { start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets },
        enabled,
      };
    }
    default:
      return invalid(`${path}.type`);
  }
}
