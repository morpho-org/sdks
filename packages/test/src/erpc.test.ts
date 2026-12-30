import { afterEach, describe, expect, test, vi } from 'vitest';

import { getErpcForkUrl } from './erpc.js';

describe.sequential('getErpcForkUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test.each([undefined, '0'])('behavior: uses production when the CI flag is %s', (flag) => {
    vi.stubEnv('MORPHO_TEST_CI_RPC', flag);
    expect(getErpcForkUrl(8453, 'a b/c')).toBe(
      'https://rpc.morpho.dev/cache/evm/8453?secret=a%20b%2Fc',
    );
  });

  test('behavior: selects only the fixed CI host for fork jobs', () => {
    vi.stubEnv('MORPHO_TEST_CI_RPC', '1');
    expect(getErpcForkUrl(8453, 'a b/c')).toBe(
      'https://ci-rpc.morpho.dev/cache/evm/8453?secret=a%20b%2Fc',
    );
    expect(getErpcForkUrl(8453, undefined)).toBeUndefined();
  });

  test('behavior: returns undefined without a secret', () => {
    expect(getErpcForkUrl(8453, undefined)).toBeUndefined();
  });

  test('behavior: returns undefined for an empty secret', () => {
    expect(getErpcForkUrl(8453, '')).toBeUndefined();
  });
});
