import { ChainId } from '@morpho-org/morpho-ts';
import { type Address, zeroAddress } from 'viem';
import { describe, expect, test } from 'vitest';

import { midnightAddresses, midnightMarket } from '../../test/fixtures/midnight.js';
import {
  MidnightCalldataEncodingError,
  MidnightContractReceiverError,
  MidnightZeroReceiverError,
  ReferralFeeRecipientMissingError,
} from '../types/index.js';
import { validateMidnightReceiver } from './validateMidnightReceiver.js';

const market = {
  ...midnightMarket,
  enterGate: '0x000000000000000000000000000000000000cafE',
} as const;
const chainId = ChainId.BaseMainnet;

describe('validateMidnightReceiver entry gate policy', () => {
  test.each(['receiver', 'collateralReceiver', 'referralFeeRecipient'] as const)(
    'rejects the configured entry gate for %s regardless of address casing',
    (field) => {
      const receiver = market.enterGate.toLowerCase() as Address;
      const validate = () => validateMidnightReceiver({ chainId, market, field, receiver });

      expect(validate).toThrow(MidnightContractReceiverError);
      expect(validate).toThrow(expect.objectContaining({ contract: 'enterGate', field }));
    },
  );

  test.each([zeroAddress, market.enterGate])('accepts a wallet with entry gate %s', (gate) => {
    expect(() =>
      validateMidnightReceiver({
        chainId,
        market: { ...market, enterGate: gate },
        field: 'receiver',
        receiver: midnightAddresses.taker,
      }),
    ).not.toThrow();
  });

  test.each([
    ['receiver', MidnightZeroReceiverError],
    ['referralFeeRecipient', ReferralFeeRecipientMissingError],
  ] as const)('preserves the zero-address error for %s on an ungated market', (field, error) => {
    expect(() =>
      validateMidnightReceiver({ chainId, market: midnightMarket, field, receiver: zeroAddress }),
    ).toThrow(error);
  });

  test('reports an invalid entry gate as a typed encoding error', () => {
    const validate = () =>
      validateMidnightReceiver({
        chainId,
        market: { ...market, enterGate: '0x123' },
        field: 'receiver',
        receiver: midnightAddresses.taker,
      });

    expect(validate).toThrow(MidnightCalldataEncodingError);
    expect(validate).toThrow(expect.objectContaining({ input: 'market.enterGate' }));
  });
});
