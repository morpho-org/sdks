import type { TransactionAction } from '@morpho-org/morpho-sdk';

import { type Address, zeroHash } from 'viem';

import type { SimulationEffect } from '../limits.js';

import { SimulationValidationError } from '../errors.js';

/** Derive exact control-call effects without reading calldata or chain state. @internal */
export function deriveControlEffect(
  action: TransactionAction,
  options: {
    readonly owner: Address;
    readonly token?: Address;
    readonly txIdx?: number;
  },
): SimulationEffect | undefined {
  const binding = options.txIdx === undefined ? {} : { txIdx: options.txIdx };
  switch (action.type) {
    case 'erc20Approval':
      if (options.token === undefined) {
        throw new SimulationValidationError(
          "erc20Approval limits require options.token. Pass the approval transaction's to address as token.",
        );
      }
      return {
        ...binding,
        type: action.type,
        token: options.token,
        owner: options.owner,
        spender: action.args.spender,
        amount: action.args.amount,
      };
    case 'blueAuthorization':
      return {
        ...binding,
        type: action.type,
        authorizer: options.owner,
        authorized: action.args.authorized,
        isAuthorized: action.args.isAuthorized,
      };
    case 'midnightAuthorization':
      return {
        ...binding,
        type: action.type,
        onBehalf: action.args.onBehalf,
        authorized: action.args.authorized,
        isAuthorized: action.args.isAuthorized,
      };
    case 'midnightCancelOffers':
      return {
        ...binding,
        type: action.type,
        onBehalf: action.args.onBehalf,
        groups: [...action.args.groups],
      };
    case 'midnightCancelAndMake': {
      const { root, blueSupply, collateralSupplies } = action.args as Partial<typeof action.args>;
      if (
        root === undefined ||
        root === zeroHash ||
        blueSupply !== undefined ||
        (collateralSupplies?.length ?? 0) > 0
      ) {
        return undefined;
      }
      return {
        ...binding,
        type: 'midnightPublication',
        onBehalf: options.owner,
        ratifier: action.args.ratifier,
        root: action.args.root,
        cancelledGroups: action.args.cancellations.map(({ group }) => group),
      };
    }
    case 'midnightBlueFallbackRollingSetConfig': {
      const { start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets } =
        action.args.config;
      return {
        ...binding,
        type: action.type,
        user: action.args.user,
        midnightMarket: action.args.midnightMarket,
        blueMarket: action.args.blueMarket,
        config: { start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets },
        enabled: action.args.enabled,
      };
    }
    default:
      return undefined;
  }
}
