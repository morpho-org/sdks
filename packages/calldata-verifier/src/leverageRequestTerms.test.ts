import { concatHex, type Hex } from 'viem';
import { expect, test } from 'vitest';

import type { CalldataIntent } from './types.js';

import { CalldataCallError, verifyCalldata } from './index.js';
import { btcMarket, chainId, closeCall, deadline, user } from './test/leverage.fixtures.js';

test('behavior: a Close carries the requested origin tag', () => {
  const call = closeCall();
  const intent = {
    action: 'blue.close',
    chain_id: chainId,
    account: user,
    market: btcMarket.id,
    max_fee_bps: 0,
    calldata_origin: '0xaabbccdd',
    deadline: deadline.toString(),
    max_collateral_in: '51000000',
    min_loan_out: '50000000001',
  } as const satisfies CalldataIntent;
  const tagged = (tag: Hex) => [{ ...call, data: concatHex([call.data, tag]) }];
  expect(verifyCalldata(intent, tagged('0x69000000aabbccdd'))).toHaveLength(1);
  expect(verifyCalldata(intent, tagged('0x69000000aabbccdd11223344'))).toHaveLength(1);
  for (const tag of ['0x', '0x6900000011223344'] as const) {
    expect(() => verifyCalldata(intent, tagged(tag))).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'calldata_origin' }),
    );
  }
});
