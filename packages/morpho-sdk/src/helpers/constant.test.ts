import { MathLib } from '@morpho-org/blue-sdk';
import { describe, expect, test } from 'vitest';

import {
  DEFAULT_ALLOCATOR_CAP_HEADROOM,
  DEFAULT_CAP_ACCRUAL_BUFFER,
  DEFAULT_LLTV_BUFFER,
  DEFAULT_MAX_REALLOCATION_PENALTY,
  MAX_ABSOLUTE_SHARE_PRICE,
  MAX_REALLOCATION_PENALTY,
  MAX_SLIPPAGE_TOLERANCE,
  MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY,
} from './constant.js';

describe('morpho-sdk helper constants', () => {
  test('MAX_SLIPPAGE_TOLERANCE is 10% (WAD/10)', () => {
    expect(MAX_SLIPPAGE_TOLERANCE).toBe(MathLib.WAD / 10n);
    expect(MAX_SLIPPAGE_TOLERANCE).toBe(100_000_000_000_000_000n);
  });

  test('DEFAULT_LLTV_BUFFER is 0.5% (WAD/200)', () => {
    expect(DEFAULT_LLTV_BUFFER).toBe(MathLib.WAD / 200n);
    expect(DEFAULT_LLTV_BUFFER).toBe(5_000_000_000_000_000n);
  });

  test('MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY is two hours', () => {
    expect(MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY).toBe(7_200n);
  });

  test('DEFAULT_CAP_ACCRUAL_BUFFER is two hours', () => {
    expect(DEFAULT_CAP_ACCRUAL_BUFFER).toBe(7_200n);
  });

  test('DEFAULT_ALLOCATOR_CAP_HEADROOM is 1% (WAD/100)', () => {
    expect(DEFAULT_ALLOCATOR_CAP_HEADROOM).toBe(MathLib.WAD / 100n);
    expect(DEFAULT_ALLOCATOR_CAP_HEADROOM).toBe(10_000_000_000_000_000n);
  });

  test('MAX_ABSOLUTE_SHARE_PRICE is 100 RAY', () => {
    expect(MAX_ABSOLUTE_SHARE_PRICE).toBe(100n * MathLib.RAY);
  });

  test('Vault V2 reallocation penalties default to zero and cap at WAD', () => {
    expect(DEFAULT_MAX_REALLOCATION_PENALTY).toBe(0n);
    expect(MAX_REALLOCATION_PENALTY).toBe(MathLib.WAD);
  });

  test('constants are positive bigints', () => {
    expect(typeof MAX_SLIPPAGE_TOLERANCE).toBe('bigint');
    expect(typeof DEFAULT_LLTV_BUFFER).toBe('bigint');
    expect(typeof MAX_ABSOLUTE_SHARE_PRICE).toBe('bigint');
    expect(MAX_SLIPPAGE_TOLERANCE).toBeGreaterThan(0n);
    expect(DEFAULT_LLTV_BUFFER).toBeGreaterThan(0n);
    expect(MAX_ABSOLUTE_SHARE_PRICE).toBeGreaterThan(0n);
  });

  test('DEFAULT_LLTV_BUFFER < MAX_SLIPPAGE_TOLERANCE (smaller safety margin than max slippage)', () => {
    expect(DEFAULT_LLTV_BUFFER).toBeLessThan(MAX_SLIPPAGE_TOLERANCE);
  });
});
