import type { Action } from '@morpho-org/morpho-sdk';
import type { Address } from 'viem';

import { MarketUtils } from '@morpho-org/blue-sdk';

import type { LeverageOperationLimit } from '../limits.js';

/** A ZeroExLeverageBundlesV1 Lever, Delever or Close action, as a TransactionPlan stores it. */
export type LeveragePlanAction = Extract<
  Action,
  { readonly type: 'blueLever' | 'blueDelever' | 'blueClose' }
>;

/**
 * The `simulate` limit of a Lever, Delever or Close action that morpho-sdk rebuilt from the
 * intent: the swap bounds, Settler and fee the intent's quote and snapshot give, bound to
 * `account`. `simulate` checks the run's swap, position and wallet changes against them. @internal
 */
export function toLeverageOperationLimit(
  action: LeveragePlanAction,
  account: Address,
): LeverageOperationLimit {
  const { inputs } = action;
  const marketId = MarketUtils.getMarketId(inputs.marketParams);
  const { loanToken, collateralToken } = inputs.marketParams;
  const swapFee = inputs.swapFee === undefined ? {} : { swapFee: inputs.swapFee };
  switch (action.type) {
    case 'blueLever':
      return {
        type: 'blueLever',
        marketId,
        account,
        inputs: {
          collateralAssets: action.inputs.collateralAssets,
          loanAssets: action.inputs.loanAssets,
          nativeAssets: action.inputs.nativeAmount,
        },
        reallocationPenalty: action.inputs.penaltyAssets,
        zeroExQuote: {
          settler: inputs.settler,
          sellToken: loanToken,
          buyToken: collateralToken,
          mode: 'exactOutput',
          buyAmount: action.inputs.minCollateralToBuy,
          maxSellAmount: action.inputs.maxSwapIn,
          ...swapFee,
        },
      };
    case 'blueDelever':
      return {
        type: 'blueDelever',
        marketId,
        account,
        zeroExQuote: {
          settler: inputs.settler,
          sellToken: collateralToken,
          buyToken: loanToken,
          ...swapFee,
          ...(action.inputs.swapMode === 'exactInput'
            ? {
                mode: 'exactInput',
                sellAmount: action.inputs.maxCollateralToSell,
                minBuyAmount: action.inputs.minRepayAssets,
              }
            : {
                mode: 'exactOutput',
                maxSellAmount: action.inputs.maxCollateralToSell,
                buyAmount: action.inputs.minRepayAssets,
              }),
        },
      };
    case 'blueClose':
      return {
        type: 'blueLeverageClose',
        marketId,
        account,
        zeroExQuote: {
          settler: inputs.settler,
          sellToken: collateralToken,
          buyToken: loanToken,
          mode: 'exactOutput',
          buyAmount: action.inputs.minLoanOut,
          maxSellAmount: action.inputs.maxCollateralIn,
          ...swapFee,
        },
      };
  }
}
