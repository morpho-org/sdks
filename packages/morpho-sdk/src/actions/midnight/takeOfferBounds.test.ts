import { InvalidOfferParameterError, Market } from '@morpho-org/midnight-sdk';
import { describe, expect, test } from 'vitest';

import {
  midnightAddresses,
  midnightApiTake,
  midnightChainId,
  midnightMarket,
} from '../../../test/fixtures/midnight.js';
import { validateMidnightTakeFeasibility } from '../../helpers/validateMidnightTakeFeasibility.js';
import { MidnightCalldataEncodingError } from '../../types/error.js';
import { midnightTakeBorrow } from './takeBorrow.js';

const baseTake = midnightApiTake({ buy: true });
const target = { type: 'units', units: 100n, minSellerAssets: 95n } as const;
const params = {
  chainId: midnightChainId,
  market: midnightMarket,
  target,
  receiver: midnightAddresses.taker,
  deadline: 1_600n,
} as const;
const marketData = new Market({
  params: midnightMarket,
  totalUnits: 0n,
  lossFactor: 0n,
  withdrawable: 0n,
  continuousFeeCredit: 0n,
  settlementFeeCbps: [0, 0, 0, 0, 0, 0, 0],
  continuousFee: 0,
  tickSpacing: 1,
});

describe('Midnight take offer bounds', () => {
  test.each([
    { name: 'both caps zero', offer: { maxUnits: 0n, maxAssets: 0n } },
    { name: 'both caps nonzero', offer: { maxUnits: 100n, maxAssets: 100n } },
    { name: 'expiry before start', offer: { start: 1_400n, expiry: 1_200n } },
  ])('rejects $name at each take boundary', ({ offer }) => {
    const takeableOffers = [{ ...baseTake, offer: { ...baseTake.offer, ...offer } }];
    expect(() =>
      midnightTakeBorrow({
        ...params,
        takeableOffers,
      }),
    ).toThrow(InvalidOfferParameterError);
    expect(() =>
      validateMidnightTakeFeasibility({
        side: 'sell',
        increasesDebt: true,
        takeableOffers,
        accountAddress: midnightAddresses.taker,
        marketData,
        now: 1_000n,
        deadline: 1_600n,
        referralFeePct: 0n,
        fallbackUnits: 0n,
        target,
      }),
    ).toThrow(InvalidOfferParameterError);
  });

  test.each([
    ['maxUnits', 100],
    ['maxAssets', 0],
    ['start', 1_000],
    ['expiry', 1_200],
  ])('rejects a number-typed %s before checking relationships', (field, value) => {
    expect(() =>
      midnightTakeBorrow({
        ...params,
        takeableOffers: [{ ...baseTake, offer: { ...baseTake.offer, [field]: value } }],
      }),
    ).toThrow(
      expect.objectContaining({
        constructor: MidnightCalldataEncodingError,
        input: `takeableOffers[0].offer.${field}`,
      }),
    );
  });
});
