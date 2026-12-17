import { Market, MarketParams, MarketUtils, UnsupportedMarketIrmError } from '@morpho-org/blue-sdk';
import { describe, expect, test } from 'vitest';

import { type InKindHolding, quoteInKindRedeemPositions } from './inKindRedeemProceeds.js';

const NOW = 1_700_000_000n;
const DEADLINE = NOW + 7_200n;

const marketOf = (salt: number, rateAtTarget = 0n) =>
  new Market({
    params: new MarketParams({
      loanToken: '0x0000000000000000000000000000000000001003',
      collateralToken: `0x${salt.toString(16).padStart(40, '0')}`,
      oracle: '0x0000000000000000000000000000000000001007',
      irm: '0x0000000000000000000000000000000000001008',
      lltv: 860_000_000_000_000_000n,
    }),
    totalSupplyAssets: 10n ** 24n,
    totalBorrowAssets: (10n ** 24n * 9n) / 10n,
    totalSupplyShares: 10n ** 30n,
    totalBorrowShares: 10n ** 30n,
    lastUpdate: NOW,
    fee: 0n,
    rateAtTarget,
  });

const holdingsOf = (...entries: readonly [Market, bigint][]) =>
  new Map<string, InKindHolding>(
    entries.map(([market, supplyShares]) => [market.id, { market, supplyShares }]),
  );

describe('quoteInKindRedeemPositions', () => {
  test('default: one market delivers the exit assets as shares at its deadline price, rounded down', () => {
    const market = marketOf(1);
    const assets = 10n ** 20n;
    expect(
      quoteInKindRedeemPositions({
        holdings: holdingsOf([market, 10n ** 28n]),
        marketIds: [market.id],
        assets,
        now: NOW,
        deadline: DEADLINE,
      }),
    ).toEqual([
      {
        marketId: market.id,
        supplyShares: market.accrueInterest(DEADLINE).toSupplyShares(assets, 'Down'),
      },
    ]);
  });

  test('behavior: interest on an earlier position lowers a later market floor by that growth', () => {
    const earlier = marketOf(1, 10n ** 10n);
    const later = marketOf(2);
    const earlierShares = 10n ** 26n;
    const atNow = earlier.toSupplyAssets(earlierShares);
    const atDeadline = earlier.accrueInterest(DEADLINE).toSupplyAssets(earlierShares);
    expect(atDeadline).toBeGreaterThan(atNow);
    const assets = atNow + 10n ** 20n;
    const [first, second] = quoteInKindRedeemPositions({
      holdings: holdingsOf([earlier, earlierShares], [later, 10n ** 28n]),
      marketIds: [earlier.id, later.id],
      assets,
      now: NOW,
      deadline: DEADLINE,
    });
    expect(first).toEqual({
      marketId: earlier.id,
      supplyShares: earlier.accrueInterest(DEADLINE).toSupplyShares(atNow, 'Down'),
    });
    expect(second).toEqual({
      marketId: later.id,
      supplyShares: later.accrueInterest(DEADLINE).toSupplyShares(assets - atDeadline, 'Down'),
    });
  });

  test('behavior: a repeated, unheld or fully covered market adds no floor', () => {
    const covering = marketOf(1);
    const unheld = marketOf(2);
    const covered = marketOf(3);
    const assets = 10n ** 20n;
    const floors = quoteInKindRedeemPositions({
      holdings: holdingsOf([covering, 10n ** 28n], [unheld, 0n], [covered, 10n ** 28n]),
      marketIds: [covering.id, covering.id, unheld.id, covered.id],
      assets,
      now: NOW,
      deadline: DEADLINE,
    });
    expect(floors.map(({ marketId }) => marketId)).toEqual([covering.id]);
    expect(MarketUtils.getMarketId(covering.params)).toBe(covering.id);
  });

  test('behavior: a market after a fully covered exit is never accrued, even without rate data', () => {
    const covering = marketOf(1);
    const unpriced = new Market({
      ...marketOf(2),
      lastUpdate: NOW - 3_600n,
      rateAtTarget: undefined,
    });
    expect(() => unpriced.accrueInterest(DEADLINE)).toThrow(UnsupportedMarketIrmError);
    const floors = quoteInKindRedeemPositions({
      holdings: holdingsOf([covering, 10n ** 28n], [unpriced, 10n ** 28n]),
      marketIds: [covering.id, unpriced.id],
      assets: 10n ** 20n,
      now: NOW,
      deadline: DEADLINE,
    });
    expect(floors.map(({ marketId }) => marketId)).toEqual([covering.id]);
  });
});
