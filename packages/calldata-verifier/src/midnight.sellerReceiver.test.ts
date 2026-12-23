import { MarketUtils } from '@morpho-org/midnight-sdk';
import { getChainAddresses } from '@morpho-org/morpho-ts';
import { zeroAddress } from 'viem';
import { describe, expect, test } from 'vitest';

import { CalldataCallError } from './errors.js';
import { checkOfferFills } from './midnight.js';
import { account, chainId, maker, market, takeable } from './test/midnightSdk.js';

describe('checkOfferFills seller receiver', () => {
  test.each([
    ['sell with receiver', false, maker, false],
    ['sell without receiver', false, zeroAddress, true],
    ['buy without receiver', true, zeroAddress, false],
    ['buy with receiver', true, maker, false],
  ] as const)('%s', (_, buy, receiverIfMakerIsSeller, rejected) => {
    const fill = takeable(buy);
    const check = () =>
      checkOfferFills([{ ...fill, offer: { ...fill.offer, receiverIfMakerIsSeller } }], {
        buy,
        intent: { chain_id: chainId },
        chain: getChainAddresses(chainId),
        call: { id: 'fill', kind: 'fill', to: market.midnight, data: '0x', value: '0' },
        id: MarketUtils.toId(market),
        excludedMakers: [account],
        take: { group: fill.offer.group },
      });

    if (rejected) {
      expect(check).toThrow(
        expect.objectContaining({ constructor: CalldataCallError, field: 'offer_fills' }),
      );
    } else {
      expect(check).not.toThrow();
    }
  });
});
