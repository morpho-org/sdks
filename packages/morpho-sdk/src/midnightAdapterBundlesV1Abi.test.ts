import { type Abi, toFunctionSelector, toFunctionSignature } from 'viem';
import { describe, expect, test } from 'vitest';

import { midnightAdapterBundlesV1Abi } from './abis.js';

describe('midnightAdapterBundlesV1Abi', () => {
  test('default', () => {
    const selectors = Object.fromEntries(
      midnightAdapterBundlesV1Abi
        .filter((item) => item.type === 'function')
        .map((item) => [item.name, toFunctionSelector(toFunctionSignature(item))]),
    );

    expect(selectors).toStrictEqual({
      LOG: '0x1816a5e1',
      MIDNIGHT: '0xdc400c12',
      midnightAdapterBundlesV1BuyWithAssetsTarget: '0x9331ca92',
      midnightAdapterBundlesV1BuyWithUnitsTarget: '0xb21ebefc',
      midnightAdapterBundlesV1CancelAndMake: '0x418f3e9f',
      midnightAdapterBundlesV1SellWithAssetsTarget: '0x4bc2c108',
      midnightAdapterBundlesV1SellWithUnitsTarget: '0x7bf137a9',
    });
  });

  test('behavior: pins the custom error selectors', () => {
    const abi: Abi = midnightAdapterBundlesV1Abi;
    const selectors = Object.fromEntries(
      abi.flatMap((item) =>
        item.type === 'error'
          ? [
              [
                item.name,
                toFunctionSelector(
                  `${item.name}(${item.inputs.map((input) => input.type).join(',')})`,
                ),
              ],
            ]
          : [],
      ),
    );

    expect(selectors).toStrictEqual({
      BuyerPriceTooHigh: '0x62f6000f',
      ConsumedAboveMax: '0xe63d1439',
      ContinuousFeeAboveMax: '0x39ee5d9b',
      DeadlinePassed: '0x70f65caa',
      InconsistentLength: '0x79d383a0',
      InconsistentMarket: '0x8e09c4bb',
      InconsistentMidnight: '0xcd5dd62d',
      InconsistentSide: '0x9902ca08',
      InvalidRatifierResponse: '0x875740a4',
      OutOfOffers: '0x5e71e7fb',
      PriceGreaterThanOne: '0x0fda063a',
      SellerPriceTooLow: '0x303d27ce',
      TickOutOfRange: '0xc7e13a01',
      Unauthorized: '0x82b42900',
    });
  });

  test('behavior: takes the Midnight and log addresses in its constructor', () => {
    expect(midnightAdapterBundlesV1Abi.find((item) => item.type === 'constructor')).toStrictEqual({
      type: 'constructor',
      inputs: [
        { name: '_midnight', type: 'address' },
        { name: '_log', type: 'address' },
      ],
      stateMutability: 'nonpayable',
    });
  });
});
