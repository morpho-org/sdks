import { describe, expect, test } from 'vitest';

import { registerCustomAddresses } from './addresses.js';
import { ChainId } from './chain.js';
import { ZERO_ADDRESS } from './utils.js';
import { isZeroExLeverageChain } from './zeroEx.js';

// Registers on the module instances the package exports, never a fresh registry, so the coverage of
// isZeroExLeverageChain is attributed to the shipped module. Vitest isolates this file's registry.
describe('isZeroExLeverageChain on the shared registry', () => {
  test('behavior: an AllowanceHolder chain without a registered bundle is not eligible', () => {
    expect(isZeroExLeverageChain(ChainId.InkMainnet)).toBe(false);
  });

  test('behavior: a registered non-zero bundle is eligible, a zero-address one is not', () => {
    registerCustomAddresses({
      addresses: {
        [ChainId.InkMainnet]: {
          bundles: {
            vaultExitBundlesV1: '0x000000000000000000000000000000000000BE02',
            zeroExLeverageBundlesV1: '0x000000000000000000000000000000000000bE01',
          },
        },
        [ChainId.LineaMainnet]: {
          bundles: {
            vaultExitBundlesV1: '0x000000000000000000000000000000000000BE02',
            zeroExLeverageBundlesV1: ZERO_ADDRESS,
          },
        },
      },
    });

    expect(isZeroExLeverageChain(ChainId.InkMainnet)).toBe(true);
    expect(isZeroExLeverageChain(ChainId.LineaMainnet)).toBe(false);
  });
});
