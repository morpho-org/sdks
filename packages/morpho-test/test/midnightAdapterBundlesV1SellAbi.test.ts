import { encodeErrorResult, getAbiItem, toFunctionSelector } from 'viem';
import { describe, expect, test } from 'vitest';

import { midnightAdapterBundlesV1SellAbi } from './midnightAdapterBundlesV1SellAbi.js';

describe('midnightAdapterBundlesV1SellAbi', () => {
  test('default: matches the pinned bundle selectors', () => {
    expect(
      toFunctionSelector(
        getAbiItem({
          abi: midnightAdapterBundlesV1SellAbi,
          name: 'midnightAdapterBundlesV1SellWithUnitsTarget',
        }),
      ),
    ).toBe('0x76d649b2');
    expect(
      encodeErrorResult({
        abi: midnightAdapterBundlesV1SellAbi,
        errorName: 'Unauthorized',
      }),
    ).toBe('0x82b42900');
  });
});
