import { midnightBlueFallbackRollingAbi } from '@morpho-org/morpho-sdk/abis';
import {
  type Address,
  decodeEventLog,
  getAbiItem,
  type Hex,
  isAddressEqual,
  toEventSelector,
} from 'viem';

import type {
  MidnightRollConfig,
  MidnightRollOperationLimit,
  SimulationEffect,
} from '../limits.js';
import type { RawLog } from '../types.js';

import { ApprovalCheckUnavailableError, UnexpectedMidnightRollConfigError } from '../errors.js';

const SET_CONFIG_TOPIC = toEventSelector(
  getAbiItem({ abi: midnightBlueFallbackRollingAbi, name: 'SetConfig' }),
).toLowerCase();

const CONFIG_FIELDS = [
  'start',
  'end',
  'incentiveAtStart',
  'incentiveAtEnd',
  'minRollableAssets',
] as const satisfies readonly (keyof MidnightRollConfig)[];

type RollConfigFailure = UnexpectedMidnightRollConfigError | ApprovalCheckUnavailableError;

/** A BlueFallbackRolling configuration the request declares. @internal */
export interface DeclaredRollConfig {
  readonly user: Address;
  readonly midnightMarket: Hex;
  readonly blueMarket: Hex;
  readonly config: MidnightRollConfig;
  /** First zero-based caller transaction allowed to enable it. */
  readonly fromTransactionIndex: number;
  /** Last zero-based caller transaction allowed to enable it. */
  readonly toTransactionIndex: number;
}

/**
 * Configurations the request declares, each bound to the caller transactions allowed to enable it: the roll limit's
 * own configuration for its account, from the first caller transaction up to and including the matched roll (a
 * configuration must exist before the roll), and every enabling `midnightBlueFallbackRollingSetConfig` effect, bound
 * to its `txIdx` (the last caller transaction when omitted).
 *
 * @internal
 * @param params - The parsed request limits and where they bind.
 * @param params.limits - The parsed request limits.
 * @param params.transactionCount - Number of caller transactions.
 * @param params.rollTransactionIndex - The matched roll transaction; without one the roll limit declares nothing.
 * @returns The declared configurations; empty for `"none"`.
 */
export function declaredRollConfigs(params: {
  readonly limits:
    | 'none'
    | {
        readonly roll?: MidnightRollOperationLimit;
        readonly effects?: readonly SimulationEffect[];
      };
  readonly transactionCount: number;
  readonly rollTransactionIndex: number | undefined;
}): DeclaredRollConfig[] {
  const { limits, transactionCount, rollTransactionIndex } = params;
  if (limits === 'none') {
    return [];
  }
  const { roll } = limits;
  return [
    ...(roll === undefined || rollTransactionIndex === undefined
      ? []
      : [
          {
            user: roll.account,
            midnightMarket: roll.marketId,
            blueMarket: roll.blueMarketId,
            config: roll.config,
            fromTransactionIndex: 0,
            toTransactionIndex: rollTransactionIndex,
          },
        ]),
    ...(limits.effects ?? []).flatMap((effect) =>
      effect.type === 'midnightBlueFallbackRollingSetConfig' && effect.enabled
        ? [
            {
              user: effect.user,
              midnightMarket: effect.midnightMarket,
              blueMarket: effect.blueMarket,
              config: effect.config,
              fromTransactionIndex: effect.txIdx ?? transactionCount - 1,
              toTransactionIndex: effect.txIdx ?? transactionCount - 1,
            },
          ]
        : [],
    ),
  ];
}

/**
 * Finds enabling `SetConfig` events from the registered BlueFallbackRolling, set by or for the sender, that no
 * declared configuration matches (same user, markets and every configuration field) in a caller transaction it binds.
 * Preparation calls declare nothing. Disabling events pass.
 *
 * @internal
 * @param params - The simulated calls and what the request declares.
 * @param params.calls - Preparation and caller-transaction logs, with the caller transaction index when it is one.
 * @param params.owner - Transaction sender.
 * @param params.rolling - The chain's registered BlueFallbackRolling; without one nothing is checked.
 * @param params.declared - Configurations the request declares.
 * @returns One failure per undeclared enabling event, or per event that does not decode, in log order.
 */
export function findUnexpectedRollConfigs(params: {
  readonly calls: readonly {
    readonly logs: readonly RawLog[];
    readonly transactionIndex?: number;
  }[];
  readonly owner: Address;
  readonly rolling: Address | undefined;
  readonly declared: readonly DeclaredRollConfig[];
}): RollConfigFailure[] {
  const { rolling, owner, declared } = params;
  if (rolling === undefined) {
    return [];
  }
  return params.calls.flatMap(({ logs, transactionIndex }) =>
    logs.flatMap((log): RollConfigFailure[] => {
      if (
        !isAddressEqual(log.address, rolling) ||
        log.topics[0]?.toLowerCase() !== SET_CONFIG_TOPIC
      ) {
        return [];
      }
      let args;
      try {
        ({ args } = decodeEventLog({
          abi: midnightBlueFallbackRollingAbi,
          eventName: 'SetConfig',
          data: log.data,
          topics: log.topics as [Hex, ...Hex[]],
        }));
      } catch (cause) {
        return [
          new ApprovalCheckUnavailableError(
            `BlueFallbackRolling SetConfig event from "${log.address}" could not be decoded; roll configuration checks cannot run. Remove the call that emits it.`,
            { cause },
          ),
        ];
      }
      if (
        !args.enabled ||
        !(isAddressEqual(args.user, owner) || isAddressEqual(args.caller, owner)) ||
        declared.some(
          (candidate) =>
            transactionIndex !== undefined &&
            candidate.fromTransactionIndex <= transactionIndex &&
            transactionIndex <= candidate.toTransactionIndex &&
            isAddressEqual(candidate.user, args.user) &&
            candidate.midnightMarket.toLowerCase() === args.midnightId.toLowerCase() &&
            candidate.blueMarket.toLowerCase() === args.blueId.toLowerCase() &&
            CONFIG_FIELDS.every((field) => candidate.config[field] === args[field]),
        )
      ) {
        return [];
      }
      return [
        new UnexpectedMidnightRollConfigError({
          user: args.user,
          midnightMarket: args.midnightId,
          blueMarket: args.blueId,
          transactionIndex,
        }),
      ];
    }),
  );
}
