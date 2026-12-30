import { maxUint256 } from 'viem';
import { expect, test } from 'vitest';

import type { CalldataIntent } from './types.js';

import { CalldataAmountError, CalldataUnsupportedError, verifyCalldata } from './index.js';
import {
  btcMarket,
  chainId,
  closeCall,
  deadline,
  leverCall,
  user,
} from './test/leverage.fixtures.js';

const base = { chain_id: chainId, account: user, market: btcMarket.id, max_fee_bps: 0 } as const;
const terms = { max_deadline: deadline.toString(), max_zero_ex_fee_bps: 0 } as const;
const assets = (value: string) => ({ unit: 'assets', value }) as const;
const lever = {
  ...base,
  action: 'blue.lever',
  collateral_to_buy: assets('1000000'),
  collateral_assets: assets('10000000'),
  loan_assets: assets('5000000'),
  limits: { ...terms, max_borrow_assets: '1000000000' },
} as const satisfies CalldataIntent;
const close = {
  ...base,
  action: 'blue.close',
  limits: { ...terms, max_collateral_in: '51000000', min_loan_out: '50000000000' },
} as const satisfies CalldataIntent;

const exactLever = {
  ...base,
  action: 'blue.lever',
  deadline: deadline.toString(),
  collateral_assets: '10000000',
  loan_assets: '5000000',
  min_collateral_to_buy: '1000000',
  max_borrow_assets: '1000000000',
} as const satisfies CalldataIntent;

test.each([
  [
    'request',
    'limits.max_ltv',
    (max_ltv: unknown) => ({ ...lever, limits: { ...lever.limits, max_ltv } }),
  ],
  ['exact intent', 'max_ltv', (max_ltv: unknown) => ({ ...exactLever, max_ltv })],
] as const)('behavior: max_ltv caps what a Lever %s may sign', (_, field, limited) => {
  const calls = [leverCall()];
  const verify = (max_ltv: unknown) =>
    verifyCalldata(limited(max_ltv) as unknown as CalldataIntent, calls);
  const signed = verify(undefined)[0]?.args[6] as bigint;
  expect(signed).toBeGreaterThan(0n);
  expect(verify(signed.toString())).toHaveLength(1);
  for (const value of [(signed - 1n).toString(), '0', '', 'x', null, maxUint256.toString()]) {
    expect(() => verify(value)).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field }),
    );
  }
});

test('error: a Close request refuses max_ltv under its limits', () => {
  const calls = [closeCall()];
  expect(verifyCalldata(close, calls)).toHaveLength(1);
  for (const max_ltv of ['1', null]) {
    const limited = { ...close, limits: { ...close.limits, max_ltv } };
    expect(() => verifyCalldata(limited as unknown as CalldataIntent, calls)).toThrow(
      expect.objectContaining({ constructor: CalldataUnsupportedError, field: 'limits.max_ltv' }),
    );
  }
});
