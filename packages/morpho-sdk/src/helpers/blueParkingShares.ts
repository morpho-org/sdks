import { type Market, MathLib, UnsupportedMarketIrmError } from '@morpho-org/blue-sdk';
import { _try } from '@morpho-org/morpho-ts';

import { EmptyBlueParkingMarketError, ZeroBlueParkingSharesError } from '../types/index.js';

/**
 * The Blue supply shares `assets` buy when a Midnight maker parks them on `market` at
 * `timestamp`: the market accrued to `timestamp`, or kept as read when its IRM has no rate model
 * the SDK can project, converted down. A plan's BlueBuyCallback receives at least these shares
 * when the bundle runs at that state, so they are its share floor.
 * @param market - The Blue market read at the pinned block.
 * @param params.assets - Loan assets parked for the callback.
 * @param params.timestamp - Timestamp of the pinned block, in Unix seconds.
 * @returns The supply shares, rounded down.
 * @throws {EmptyBlueParkingMarketError} When the market has no supply shares.
 * @throws {ZeroBlueParkingSharesError} When `assets` buy no supply share.
 */
export function quoteBlueParkingShares(
  market: Market,
  { assets, timestamp }: { readonly assets: bigint; readonly timestamp: bigint },
): bigint {
  const accrued =
    _try(
      () => market.accrueInterest(MathLib.max(timestamp, market.lastUpdate)),
      UnsupportedMarketIrmError,
    ) ?? market;
  if (accrued.totalSupplyShares === 0n) {
    throw new EmptyBlueParkingMarketError({ marketId: market.id });
  }
  const shares = accrued.toSupplyShares(assets, 'Down');
  if (shares === 0n) {
    throw new ZeroBlueParkingSharesError({ marketId: market.id, assets });
  }
  return shares;
}
