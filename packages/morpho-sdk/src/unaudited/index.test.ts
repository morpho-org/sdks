import * as sdk from '@morpho-org/morpho-sdk';
import * as abis from '@morpho-org/morpho-sdk/abis';
import * as entities from '@morpho-org/morpho-sdk/entities';
import * as deprecated from '@morpho-org/morpho-sdk/unaudited';
import { describe, expect, test } from 'vitest';

describe('@morpho-org/morpho-sdk/unaudited', () => {
  test('default: the old entry point shares the ABI and error constructors and wraps the three order APIs', () => {
    const successors: Record<string, unknown> = { ...entities, ...abis, ...sdk };

    expect(Object.keys(deprecated)).toHaveLength(18);
    const { midnightAdapterBuy, midnightAdapterSell, MorphoVaultV2MidnightAdapter, ...shared } =
      deprecated;
    expect(midnightAdapterBuy).not.toBe(sdk.midnightAdapterBuy);
    expect(midnightAdapterSell).not.toBe(sdk.midnightAdapterSell);
    expect(MorphoVaultV2MidnightAdapter.prototype).toBeInstanceOf(
      entities.MorphoVaultV2MidnightAdapter,
    );
    for (const [name, value] of Object.entries(shared)) {
      expect(value, name).toBe(successors[name]);
    }
  });
});
