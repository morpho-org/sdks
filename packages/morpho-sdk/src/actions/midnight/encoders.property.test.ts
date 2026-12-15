import {
  MAX_OFFER_CAP,
  MarketParams,
  MarketUtils,
  midnightAbi,
  midnightBundlesV2Abi,
} from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import fc from 'fast-check';
import { decodeFunctionData, type Hex, maxUint128, maxUint256 } from 'viem';
import { describe, expect, test } from 'vitest';

import {
  midnightAddresses,
  midnightApiTake,
  midnightChainId,
  midnightMarket,
} from '../../../test/fixtures/midnight.js';
import { MidnightMarketAddressMismatchError } from '../../types/index.js';
import { midnightSetIsAuthorized } from './authorization.js';
import { midnightCancelAndMake } from './cancelAndMake.js';
import { midnightRedeem } from './redeem.js';
import { midnightRepayWithdrawCollateral } from './repayWithdrawCollateral.js';
import { midnightSupplyCollateral } from './supplyCollateral.js';
import { midnightSupplyCollateralTakeBorrow } from './supplyCollateralTakeBorrow.js';
import { midnightTakeBorrow } from './takeBorrow.js';
import { midnightTakeLend } from './takeLend.js';
import { midnightTakeRepayWithdrawCollateral } from './takeRepayWithdrawCollateral.js';
import { midnightTakeWithdraw } from './takeWithdraw.js';

const group = '0x1111111111111111111111111111111111111111111111111111111111111111' as const;
const positiveUint128 = fc.bigInt({ min: 1n, max: MAX_OFFER_CAP });
const positiveTakeUint256 = fc.bigInt({
  min: 1n,
  max: maxUint128,
});
const uint128 = fc.bigInt({ min: 0n, max: MAX_OFFER_CAP });
const inputs = fc.record({
  assets: positiveUint128,
  units: positiveUint128,
  flag: fc.boolean(),
});

describe('Midnight calldata encoders', () => {
  test.each([
    [
      'redeem',
      (market: MarketParams) =>
        midnightRedeem({
          chainId: midnightChainId,
          market,
          units: 1n,
          onBehalf: midnightAddresses.taker,
        }),
    ],
    [
      'repayWithdrawCollateral',
      (market: MarketParams) =>
        midnightRepayWithdrawCollateral({
          chainId: midnightChainId,
          market,
          repay: { type: 'assets', assets: 1n },
          collateralWithdrawals: [],
          collateralReceiver: midnightAddresses.taker,
          deadline: 1n,
        }),
    ],
    [
      'supplyCollateral',
      (market: MarketParams) =>
        midnightSupplyCollateral({
          chainId: midnightChainId,
          market,
          assets: 1n,
          onBehalf: midnightAddresses.taker,
        }),
    ],
    [
      'supplyCollateralTakeBorrow',
      (market: MarketParams) =>
        midnightSupplyCollateralTakeBorrow({
          chainId: midnightChainId,
          market,
          target: { type: 'assets', assets: 1n, maxUnits: 1n },
          receiver: midnightAddresses.taker,
          collateralSupplies: [{ collateralIndex: 0n, assets: 1n }],
          takeableOffers: [midnightApiTake({ buy: true })],
          deadline: 1n,
        }),
    ],
    [
      'takeBorrow',
      (market: MarketParams) =>
        midnightTakeBorrow({
          chainId: midnightChainId,
          market,
          target: { type: 'assets', assets: 1n, maxUnits: 1n },
          receiver: midnightAddresses.taker,
          takeableOffers: [midnightApiTake({ buy: true })],
          deadline: 1n,
        }),
    ],
    [
      'takeWithdraw',
      (market: MarketParams) =>
        midnightTakeWithdraw({
          chainId: midnightChainId,
          market,
          target: { type: 'assets', assets: 1n, maxUnits: 1n },
          receiver: midnightAddresses.taker,
          takeableOffers: [midnightApiTake({ buy: true })],
          deadline: 1n,
        }),
    ],
    [
      'takeLend',
      (market: MarketParams) =>
        midnightTakeLend({
          chainId: midnightChainId,
          market,
          target: { type: 'assets', assets: 1n, minUnits: 1n },
          takeableOffers: [midnightApiTake({ buy: false })],
          maxContinuousFee: 0n,
          deadline: 1n,
        }),
    ],
    [
      'takeRepayWithdrawCollateral',
      (market: MarketParams) =>
        midnightTakeRepayWithdrawCollateral({
          chainId: midnightChainId,
          market,
          target: { type: 'units', units: 1n, maxBuyerAssets: 1n },
          takeableOffers: [midnightApiTake({ buy: false })],
          repayEnabled: false,
          collateralWithdrawals: [],
          collateralReceiver: midnightAddresses.taker,
          maxContinuousFee: 0n,
          deadline: 1n,
        }),
    ],
  ] as const)('error: MidnightMarketAddressMismatchError for %s', (_, build) => {
    const foreignMarket = new MarketParams({
      ...midnightMarket,
      midnight: midnightAddresses.taker,
    });

    expect(() => build(foreignMarket)).toThrow(MidnightMarketAddressMismatchError);
  });

  test('property: preserves bounded primitive inputs through ABI encoding', () => {
    fc.assert(
      fc.property(inputs, ({ assets, units, flag }) => {
        const authorization = decodeFunctionData({
          abi: midnightAbi,
          data: midnightSetIsAuthorized({
            chainId: midnightChainId,
            authorized: getChainAddress(midnightChainId, 'midnightBundlesV2'),
            onBehalf: midnightAddresses.taker,
            isAuthorized: flag,
          }).data,
        });
        expect(authorization.args[1]).toBe(flag);

        const redemption = decodeFunctionData({
          abi: midnightAbi,
          data: midnightRedeem({
            chainId: midnightChainId,
            market: midnightMarket,
            units,
            onBehalf: midnightAddresses.taker,
          }).data,
        });
        expect(redemption).toEqual({
          functionName: 'withdraw',
          args: [
            MarketUtils.toStruct(midnightMarket),
            units,
            midnightAddresses.taker,
            midnightAddresses.taker,
          ],
        });

        const repayment = decodeFunctionData({
          abi: midnightBundlesV2Abi,
          data: midnightRepayWithdrawCollateral({
            chainId: midnightChainId,
            market: midnightMarket,
            repay: { type: 'assets', assets },
            collateralWithdrawals: [{ collateralIndex: 0n, assets: units }],
            collateralReceiver: midnightAddresses.taker,
            deadline: assets,
          }).data,
        });
        if (
          repayment.functionName !== 'midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral'
        ) {
          throw new TypeError('unexpected repay function');
        }
        expect(repayment.args.slice(1, 3)).toEqual([assets, assets]);
        expect(repayment.args[6][0]?.assets).toBe(units);
        expect(repayment.args[11]).toBe(assets);

        const collateralSupply = decodeFunctionData({
          abi: midnightAbi,
          data: midnightSupplyCollateral({
            chainId: midnightChainId,
            market: midnightMarket,
            assets,
            onBehalf: midnightAddresses.taker,
          }).data,
        });
        expect(collateralSupply.args[2]).toBe(assets);
      }),
    );
  });

  test('property: encodes a full repay as targetUnits = maxUint256 with the cap', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: maxUint256 - 1n }), (maxBuyerAssets) => {
        const repayment = decodeFunctionData({
          abi: midnightBundlesV2Abi,
          data: midnightRepayWithdrawCollateral({
            chainId: midnightChainId,
            market: midnightMarket,
            repay: { type: 'full', maxBuyerAssets },
            collateralWithdrawals: [],
            collateralReceiver: midnightAddresses.taker,
            deadline: maxUint256,
          }).data,
        });
        expect(repayment.functionName).toBe(
          'midnightBundlesV2BuyWithUnitsTargetAndWithdrawCollateral',
        );
        expect(repayment.args.slice(1, 3)).toEqual([maxUint256, maxBuyerAssets]);
      }),
    );
  });

  test('property: preserves taker targets through ABI encoding', () => {
    const target = fc.record({
      byUnits: fc.boolean(),
      amount: positiveTakeUint256,
      bound: positiveTakeUint256,
      deadline: positiveTakeUint256,
    });
    fc.assert(
      fc.property(target, ({ byUnits, amount, bound, deadline }) => {
        // Bounds differ from the amount so a swapped target and bound cannot pass. A unit trades
        // for at most one asset: a buy bound 5% tighter than the amount and a sell bound 5% looser
        // both stay reachable and within the take slippage tolerance.
        const delta = amount / 20n;
        const below = amount - delta;
        const above = amount + delta > maxUint128 ? amount : amount + delta;
        const buyBound = byUnits ? below : above;
        const sellBound = byUnits ? below : above;
        const lend = decodeFunctionData({
          abi: midnightBundlesV2Abi,
          data: midnightTakeLend({
            chainId: midnightChainId,
            market: midnightMarket,
            target: byUnits
              ? { type: 'units', units: amount, maxBuyerAssets: buyBound }
              : { type: 'assets', assets: amount, minUnits: buyBound },
            takeableOffers: [midnightApiTake({ buy: false })],
            maxContinuousFee: bound,
            deadline,
          }).data,
        });
        expect(lend.functionName).toBe(
          byUnits
            ? 'midnightBundlesV2BuyWithUnitsTargetAndWithdrawCollateral'
            : 'midnightBundlesV2BuyWithAssetsTargetAndWithdrawCollateral',
        );
        expect(lend.args.slice(1, 5)).toEqual([amount, buyBound, false, false]);
        expect(lend.args.slice(10, 12)).toEqual([bound, deadline]);

        const borrow = decodeFunctionData({
          abi: midnightBundlesV2Abi,
          data: midnightSupplyCollateralTakeBorrow({
            chainId: midnightChainId,
            market: midnightMarket,
            target: byUnits
              ? { type: 'units', units: amount, minSellerAssets: sellBound }
              : { type: 'assets', assets: amount, maxUnits: sellBound },
            receiver: midnightAddresses.taker,
            collateralSupplies: [{ collateralIndex: 0n, assets: amount }],
            takeableOffers: [midnightApiTake({ buy: true })],
            deadline,
          }).data,
        });
        expect(borrow.functionName).toBe(
          byUnits
            ? 'midnightBundlesV2SupplyCollateralAndSellWithUnitsTarget'
            : 'midnightBundlesV2SupplyCollateralAndSellWithAssetsTarget',
        );
        expect(borrow.args.slice(1, 4)).toEqual([amount, sellBound, false]);
        expect(borrow.args[5]).toEqual([{ collateralIndex: 0n, assets: amount }]);
        expect(borrow.args[9]).toBe(deadline);

        const takeBorrow = decodeFunctionData({
          abi: midnightBundlesV2Abi,
          data: midnightTakeBorrow({
            chainId: midnightChainId,
            market: midnightMarket,
            target: byUnits
              ? { type: 'units', units: amount, minSellerAssets: sellBound }
              : { type: 'assets', assets: amount, maxUnits: sellBound },
            receiver: midnightAddresses.taker,
            takeableOffers: [midnightApiTake({ buy: true })],
            deadline,
          }).data,
        });
        expect(takeBorrow.functionName).toBe(
          byUnits
            ? 'midnightBundlesV2SupplyCollateralAndSellWithUnitsTarget'
            : 'midnightBundlesV2SupplyCollateralAndSellWithAssetsTarget',
        );
        expect(takeBorrow.args.slice(1, 3)).toEqual([amount, sellBound]);
        expect(takeBorrow.args[5]).toEqual([]);
        expect(takeBorrow.args[9]).toBe(deadline);

        const withdraw = decodeFunctionData({
          abi: midnightBundlesV2Abi,
          data: midnightTakeWithdraw({
            chainId: midnightChainId,
            market: midnightMarket,
            target: byUnits
              ? { type: 'units', units: amount, minSellerAssets: sellBound }
              : { type: 'assets', assets: amount, maxUnits: sellBound },
            receiver: midnightAddresses.taker,
            takeableOffers: [midnightApiTake({ buy: true })],
            deadline,
          }).data,
        });
        expect(withdraw.functionName).toBe(
          byUnits
            ? 'midnightBundlesV2SupplyCollateralAndSellWithUnitsTarget'
            : 'midnightBundlesV2SupplyCollateralAndSellWithAssetsTarget',
        );
        expect(withdraw.args.slice(1, 4)).toEqual([amount, sellBound, true]);

        const repay = decodeFunctionData({
          abi: midnightBundlesV2Abi,
          data: midnightTakeRepayWithdrawCollateral({
            chainId: midnightChainId,
            market: midnightMarket,
            target: byUnits
              ? { type: 'units', units: amount, maxBuyerAssets: buyBound }
              : { type: 'assets', assets: amount, minUnits: buyBound },
            takeableOffers: [midnightApiTake()],
            repayEnabled: byUnits,
            collateralWithdrawals: [{ collateralIndex: 0n, assets: amount }],
            collateralReceiver: midnightAddresses.maker,
            maxContinuousFee: bound,
            deadline,
          }).data,
        });
        expect(repay.args.slice(1, 5)).toEqual([amount, buyBound, true, byUnits]);
        expect(repay.args.slice(6, 8)).toEqual([
          [{ collateralIndex: 0n, assets: amount }],
          midnightAddresses.maker,
        ]);
        expect(repay.args.slice(10, 12)).toEqual([bound, deadline]);
      }),
    );
  });

  test('property: preserves cancelAndMake inputs through ABI encoding', () => {
    const bytes32 = fc
      .uint8Array({ minLength: 32, maxLength: 32 })
      .map((b) => `0x${Buffer.from(b).toString('hex')}` as Hex)
      .filter((h) => BigInt(h) !== 0n);
    fc.assert(
      fc.property(
        fc.record({
          root: bytes32,
          cancelled: bytes32,
          maxConsumed: uint128,
          assets: positiveUint128,
          deadline: fc.bigInt({ min: 1n, max: maxUint256 }),
          withCollateral: fc.boolean(),
        }),
        ({ root, cancelled, maxConsumed, assets, deadline, withCollateral }) => {
          fc.pre(cancelled.toLowerCase() !== group);
          const decoded = decodeFunctionData({
            abi: midnightBundlesV2Abi,
            data: midnightCancelAndMake({
              chainId: midnightChainId,
              cancellations: [{ group: cancelled, maxConsumed }],
              deadline,
              publication: {
                ratifier: getChainAddress(midnightChainId, 'rateRatifierV1'),
                root,
                groups: [group],
                payload: '0x1234',
                ...(withCollateral && {
                  collateral: {
                    market: midnightMarket,
                    supplies: [{ collateralIndex: 0n, assets }],
                  },
                }),
              },
            }).data,
          });
          expect(decoded.args[4]).toEqual(withCollateral ? [{ collateralIndex: 0n, assets }] : []);
          expect(decoded.args[6]).toBe(root);
          expect(decoded.args[13]).toEqual([{ group: cancelled, maxConsumed }]);
          expect(decoded.args[15]).toBe(deadline);
        },
      ),
    );
  });
});
