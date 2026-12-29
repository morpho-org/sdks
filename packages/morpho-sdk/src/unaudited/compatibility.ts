import type {
  ActionOutput,
  MidnightAdapterBuyAction,
  MidnightAdapterOrderOutput,
  MidnightAdapterSellAction,
} from '../types/index.js';

import {
  encodeMidnightAdapterBuy,
  type MidnightAdapterBuyParams as BuyParams,
} from '../actions/vaultV2/midnightAdapterBuy.js';
import {
  encodeMidnightAdapterSell,
  type MidnightAdapterSellParams as SellParams,
} from '../actions/vaultV2/midnightAdapterSell.js';
import { MorphoVaultV2MidnightAdapter as Adapter } from '../entities/vaultV2/midnightAdapter.js';
import {
  requireAdapterBigInt,
  validateAdapterParentVault,
} from '../helpers/validateMidnightAdapterOrder.js';
import { validateMidnightContinuousFeeCeiling } from '../helpers/validateMidnightTakeFeasibility.js';

type LegacyOrder<T extends MidnightAdapterBuyAction | MidnightAdapterSellAction> =
  MidnightAdapterOrderOutput<T> & ActionOutput<T, undefined, undefined>;

/** @deprecated Use the root buy parameters with both snapshots before the next major. */
export type MidnightAdapterBuyParams = Omit<BuyParams, 'parentVault' | 'continuousFee'> &
  Partial<Pick<BuyParams, 'parentVault' | 'continuousFee'>>;

/** @deprecated Use the root sell parameters with the adapter parent before the next major. */
export type MidnightAdapterSellParams = Omit<SellParams, 'parentVault'> &
  Partial<Pick<SellParams, 'parentVault'>>;

/**
 * @deprecated Use the root builder before the next major. Omitted vault or fee snapshots skip their checks.
 * @param params - Buy order with the deployed price target.
 * @returns The encoded transaction. Simulate before signing.
 */
export const midnightAdapterBuy = (params: MidnightAdapterBuyParams) => {
  const tx = encodeMidnightAdapterBuy(params);
  if (params.parentVault !== undefined) {
    validateAdapterParentVault(params, params.parentVault);
  }
  if (params.continuousFee !== undefined) {
    requireAdapterBigInt('continuousFee', params.continuousFee);
    validateMidnightContinuousFeeCeiling({
      continuousFee: params.continuousFee,
      maxContinuousFee: params.maxContinuousFee,
    });
  }
  return tx;
};

/**
 * @deprecated Use the root builder before the next major. Omitting the parent skips the vault check.
 * @param params - Sell order with the deployed price target.
 * @returns The encoded transaction. Simulate before signing.
 */
export const midnightAdapterSell = (params: MidnightAdapterSellParams) => {
  const tx = encodeMidnightAdapterSell(params);
  if (params.parentVault !== undefined) {
    validateAdapterParentVault(params, params.parentVault);
  }
  return tx;
};

/** @deprecated Import the adapter from /entities before the next major and use buildCheckedTx(). */
export class MorphoVaultV2MidnightAdapter extends Adapter {
  /** @deprecated Use buildCheckedTx() on the /entities buy order. buildTx() skips RPC checks. */
  public override buy(
    params: Parameters<Adapter['buy']>[0],
  ): LegacyOrder<MidnightAdapterBuyAction> {
    return this.prepareBuy(params);
  }

  /** @deprecated Use buildCheckedTx() on the /entities sell order. buildTx() skips RPC checks. */
  public override sell(
    params: Parameters<Adapter['sell']>[0],
  ): LegacyOrder<MidnightAdapterSellAction> {
    return this.prepareSell(params);
  }
}
