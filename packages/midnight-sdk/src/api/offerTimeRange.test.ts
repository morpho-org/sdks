import { zeroAddress, zeroHash } from 'viem';
import { describe, expect, test } from 'vitest';

import type { ApiTakeableOfferResponse } from './types.js';

import { InvalidMidnightApiResponseError } from '../errors.js';
import { MarketUtils } from '../market/index.js';
import { mapBoundTakeableOffers } from './helpers.js';

const collateral = {
  token: '0x0000000000000000000000000000000000000005',
  oracle: '0x0000000000000000000000000000000000000006',
  lltv: 860_000_000_000_000_000n,
  liquidationCursor: 0n,
} as const;
const market = {
  chainId: 8453,
  midnight: '0x0000000000000000000000000000000000000001',
  loanToken: '0x0000000000000000000000000000000000000002',
  collateralParams: [collateral],
  maturity: 2_000,
  rcfThreshold: 0n,
  enterGate: zeroAddress,
  liquidatorGate: zeroAddress,
} as const;

function apiTake(start: number, expiry: number): ApiTakeableOfferResponse {
  return {
    market_id: MarketUtils.toId(market),
    units: '100',
    valid_until: expiry,
    ratifier_data: '0x',
    offer: {
      market: {
        chain_id: market.chainId,
        midnight: market.midnight,
        loan_token: market.loanToken,
        collaterals: [
          {
            token: collateral.token,
            oracle: collateral.oracle,
            lltv: collateral.lltv.toString(),
            liquidation_cursor: collateral.liquidationCursor.toString(),
          },
        ],
        maturity: market.maturity,
        rcf_threshold: '0',
        enter_gate: zeroAddress,
        liquidator_gate: zeroAddress,
      },
      buy: true,
      maker: '0x0000000000000000000000000000000000000003',
      start,
      expiry,
      tick: 500,
      group: zeroHash,
      callback: zeroAddress,
      callback_data: '0x',
      receiver_if_maker_is_seller: zeroAddress,
      ratifier: '0x0000000000000000000000000000000000000004',
      reduce_only: false,
      max_units: '100',
      max_assets: '0',
      continuous_fee_cap: '0',
    },
  };
}

describe('API takeable offer time range', () => {
  test.each([
    [1_000, 1_200],
    [1_200, 1_200],
  ])('maps start %i and expiry %i', (start, expiry) => {
    expect(mapBoundTakeableOffers([apiTake(start, expiry)], {})).toMatchObject([
      { offer: { start: BigInt(start), expiry: BigInt(expiry) } },
    ]);
  });

  test('rejects an expiry before start', () => {
    expect(() => mapBoundTakeableOffers([apiTake(1_200, 1_000)], {})).toThrow(
      InvalidMidnightApiResponseError,
    );
  });
});
