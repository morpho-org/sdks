import { getChainAddress } from '@morpho-org/blue-sdk';
import {
  MIDNIGHT_MAX_SETTLEMENT_FEE,
  MidnightTakeBoundTooLooseError,
  validateMidnightTakeBound,
} from '@morpho-org/morpho-sdk';
import { midnightBundlesV2Abi } from '@morpho-org/morpho-sdk/abis';
import {
  decodeFunctionData,
  getAbiItem,
  type Hex,
  isAddressEqual,
  slice,
  toFunctionSelector,
} from 'viem';

import type { ParsedTransaction } from './request/parse-request.js';

import { MidnightTakeBoundTooLooseSimulationError, SimulationValidationError } from '../errors.js';

const TAKE_ABI = [
  getAbiItem({
    abi: midnightBundlesV2Abi,
    name: 'midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral',
  }),
  getAbiItem({
    abi: midnightBundlesV2Abi,
    name: 'midnightBundlesV2BuyWithUnitsTargetAndWithdrawCollateral',
  }),
  getAbiItem({
    abi: midnightBundlesV2Abi,
    name: 'midnightBundlesV2SupplyCollateralAndSellWithAssetsTarget',
  }),
  getAbiItem({
    abi: midnightBundlesV2Abi,
    name: 'midnightBundlesV2SupplyCollateralAndSellWithUnitsTarget',
  }),
] as const;

const TAKE_SELECTORS: ReadonlySet<Hex> = new Set(TAKE_ABI.map((item) => toFunctionSelector(item)));

/**
 * Finds the transactions whose top-level `to` is the chain's registered MidnightBundlesV2 and whose selector, in any
 * hex case, is one of its four take entry points, and fails each whose signed slippage bound is more than
 * `MIDNIGHT_MAX_TAKE_SLIPPAGE` (10%) looser than the outcome of filling it across the offers in its calldata, best price first, with
 * the SDK builders' own check (morpho-sdk's `validateMidnightTakeBound` at `MIDNIGHT_MAX_SETTLEMENT_FEE`). Calls
 * nested in another contract, chains without MidnightBundlesV2 and MidnightAdapterBundlesV1 calls are not checked.
 *
 * @internal
 * @param params - Chain and caller transactions.
 * @param params.chainId - Chain of the request.
 * @param params.transactions - Parsed caller transactions, in execution order.
 * @returns One failure per take whose bound is too loose, in transaction order.
 * @throws {SimulationValidationError} when a take's arguments do not decode, or carry a value the SDK builders refuse such as a referral fee above 10%, so its bound cannot be checked.
 */
export function midnightTakeBoundFailures(params: {
  readonly chainId: number;
  readonly transactions: readonly ParsedTransaction[];
}): MidnightTakeBoundTooLooseSimulationError[] {
  const { chainId, transactions } = params;
  let bundle: ReturnType<typeof getChainAddress>;
  try {
    bundle = getChainAddress(chainId, 'midnightBundlesV2');
  } catch {
    return [];
  }
  return transactions.flatMap((transaction, transactionIndex) => {
    // The chain reads hex in any case; viem matches selectors in lowercase only.
    const data = transaction.data.toLowerCase() as Hex;
    if (
      !isAddressEqual(transaction.to, bundle) ||
      !TAKE_SELECTORS.has(slice(data, 0, 4, { strict: false }))
    ) {
      return [];
    }
    let decoded: ReturnType<typeof decodeFunctionData<typeof TAKE_ABI>>;
    try {
      decoded = decodeFunctionData({ abi: TAKE_ABI, data });
    } catch (cause) {
      throw new SimulationValidationError(
        `Transaction "${transactionIndex}" calls a Midnight bundle take with arguments that do not decode, so its slippage bound cannot be checked against its offers. Rebuild the take.`,
        undefined,
        { cause },
      );
    }
    try {
      switch (decoded.functionName) {
        case 'midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral':
        case 'midnightBundlesV2BuyWithUnitsTargetAndWithdrawCollateral':
          validateMidnightTakeBound({
            side: 'buy',
            target:
              decoded.functionName === 'midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral'
                ? { type: 'assets', assets: decoded.args[1], minUnits: decoded.args[2] }
                : { type: 'units', units: decoded.args[1], maxBuyerAssets: decoded.args[2] },
            repayEnabled: decoded.args[4],
            takeableOffers: decoded.args[5],
            referralFeePct: decoded.args[8],
            settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE,
          });
          break;
        default:
          validateMidnightTakeBound({
            side: 'sell',
            target:
              decoded.functionName === 'midnightBundlesV2SupplyCollateralAndSellWithAssetsTarget'
                ? { type: 'assets', assets: decoded.args[1], maxUnits: decoded.args[2] }
                : { type: 'units', units: decoded.args[1], minSellerAssets: decoded.args[2] },
            takeableOffers: decoded.args[6],
            referralFeePct: decoded.args[7],
            settlementFee: MIDNIGHT_MAX_SETTLEMENT_FEE,
          });
      }
    } catch (error) {
      if (error instanceof MidnightTakeBoundTooLooseError) {
        return [new MidnightTakeBoundTooLooseSimulationError(transactionIndex, error)];
      }
      throw new SimulationValidationError(
        `Transaction "${transactionIndex}" calls a Midnight bundle take whose slippage bound cannot be checked against its offers. Rebuild the take with the SDK.`,
        undefined,
        { cause: error },
      );
    }
    return [];
  });
}
