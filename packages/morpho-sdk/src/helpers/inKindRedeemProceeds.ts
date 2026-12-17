import { type Market, type MarketId, MathLib } from '@morpho-org/blue-sdk';

/** @internal A vault's supply position in one Blue market, as an in-kind exit consumes it. */
export interface InKindHolding {
  readonly market: Market;
  readonly supplyShares: bigint;
}

/**
 * @internal Floors on the Blue supply shares an in-kind exit delivers per market. The exit walks
 * `marketIds` in order, taking from each market the least of the vault's position and what is
 * left of `assets`; a repeated market gives nothing more. Interest can only grow earlier
 * positions and so shrink what later markets give, so each market's floor takes its own position
 * at `now` and what is left after every earlier position grows to `deadline`, converted to shares
 * at the market's `deadline` share price, rounding down. Markets with a zero floor are omitted, and
 * the walk stops once earlier positions cover `assets`, so later markets are never accrued.
 */
export function quoteInKindRedeemPositions({
  holdings,
  marketIds,
  assets,
  now,
  deadline,
}: {
  readonly holdings: ReadonlyMap<string, InKindHolding>;
  readonly marketIds: readonly MarketId[];
  readonly assets: bigint;
  readonly now: bigint;
  readonly deadline: bigint;
}): readonly { readonly marketId: MarketId; readonly supplyShares: bigint }[] {
  const consumed = new Set<string>();
  const floors: { marketId: MarketId; supplyShares: bigint }[] = [];
  let earlierMax = 0n;
  for (const marketId of marketIds) {
    const holding = holdings.get(marketId);
    if (consumed.has(marketId) || holding === undefined || holding.supplyShares === 0n) {
      continue;
    }
    consumed.add(marketId);
    if (earlierMax >= assets) {
      // Earlier positions cover the exit even after they grow, so no later market gives anything.
      break;
    }
    const { market, supplyShares } = holding;
    const atNow = market.accrueInterest(MathLib.max(now, market.lastUpdate));
    const atDeadline = market.accrueInterest(MathLib.max(deadline, market.lastUpdate));
    const left = assets > earlierMax ? assets - earlierMax : 0n;
    const chunk = MathLib.min(atNow.toSupplyAssets(supplyShares), left);
    earlierMax += atDeadline.toSupplyAssets(supplyShares);
    const shares = atDeadline.toSupplyShares(chunk, 'Down');
    if (shares > 0n) {
      floors.push({ marketId, supplyShares: shares });
    }
  }
  return floors;
}
