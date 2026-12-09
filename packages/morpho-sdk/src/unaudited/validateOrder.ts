import type { MidnightTakeableOffer } from '../actions/midnight/types.js';

import { validatePositiveInput } from '../helpers/validatePositiveInput.js';
import { InvalidBigIntInputError } from '../types/index.js';

/**
 * Rejects a non-bigint value before it reaches a comparison that would coerce it or an encoder that would fail opaquely.
 *
 * **Unaudited:** guards inputs for MidnightAdapterBundlesV1, which has not been audited.
 * @internal
 */
export const requireAdapterBigInt = (field: string, value: unknown): void => {
  if (typeof value !== 'bigint') {
    throw new InvalidBigIntInputError(field, value);
  }
};

/**
 * Rejects a fill that takes zero units or a non-bigint amount, which calldata-verifier refuses. An empty list passes.
 *
 * **Unaudited:** guards inputs for MidnightAdapterBundlesV1, which has not been audited.
 * @internal
 */
export const validateAdapterFillUnits = (
  takeableOffers: readonly Pick<MidnightTakeableOffer, 'units'>[],
): void => {
  for (const [index, { units }] of takeableOffers.entries()) {
    const field = `takeableOffers[${index}].units`;
    requireAdapterBigInt(field, units);
    validatePositiveInput(field, units);
  }
};
