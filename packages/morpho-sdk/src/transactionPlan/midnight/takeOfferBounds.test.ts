import { describe, expect, test } from 'vitest';

import { savedTakeRepay } from '../../../test/fixtures/midnightTakeRepayWithdrawCollateral.js';
import { InvalidTransactionPlanError } from '../error.js';
import { parseTransactionPlan } from '../index.js';

function replaceOfferField(json: string, field: string, value: bigint): string {
  return json.replace(new RegExp(`("${field}":\\s*\\{\\s*"\\$bigint":\\s*)"\\d+"`), `$1"${value}"`);
}

describe('restoring Midnight take offer bounds', () => {
  test.each([
    { name: 'both caps zero', field: 'maxUnits', value: 0n, path: '' },
    { name: 'both caps nonzero', field: 'maxAssets', value: 50n, path: '' },
    { name: 'expiry before start', field: 'start', value: 2_200n, path: '.expiry' },
  ])('rejects $name', ({ field, value, path }) => {
    const json = replaceOfferField(savedTakeRepay, field, value);
    expect(() => parseTransactionPlan(json)).toThrow(
      expect.objectContaining({
        constructor: InvalidTransactionPlanError,
        path: `$.steps[0].action.inputs.takeableOffers[0].offer${path}`,
      }),
    );
  });

  test('accepts an asset cap and equal timestamps', () => {
    let json = replaceOfferField(savedTakeRepay, 'maxUnits', 0n);
    json = replaceOfferField(json, 'maxAssets', 50n);
    json = replaceOfferField(json, 'start', 2_100n);
    expect(() => parseTransactionPlan(json)).not.toThrow();
  });
});
