import { MarketUtils } from '@morpho-org/midnight-sdk';
import { midnightTakeLend, midnightTakeRepayWithdrawCollateral } from '@morpho-org/morpho-sdk';
import { maxUint256 } from 'viem';
import { describe, expect, test } from 'vitest';

import { CalldataAmountError, type CalldataIntent, verifyCalldata } from './index.js';
import { account, chainId, deadline, maker, market, takeable } from './test/midnightSdk.js';
import { sdkCall } from './test/sdkCall.js';

const common = {
  chain_id: chainId,
  account,
  max_fee_bps: 0,
  amount: { unit: 'units', value: '10' },
  guard: { type: 'max_assets', value: '10' },
  funding: { type: 'erc20' },
} as const;
const id = MarketUtils.toId(market);
const offer = takeable(false);
const order = {
  chainId,
  market,
  deadline,
  target: { type: 'units', units: 10n, maxBuyerAssets: 10n },
  takeableOffers: [offer],
} as const;
const lend = (maxContinuousFee: bigint) =>
  sdkCall(midnightTakeLend({ ...order, maxContinuousFee }));
const repay = (maxContinuousFee: bigint) =>
  sdkCall(
    midnightTakeRepayWithdrawCollateral({
      ...order,
      maxContinuousFee,
      repayEnabled: false,
      collateralWithdrawals: [],
      collateralReceiver: account,
    }),
  );
const cases = [
  ['midnight.lend', { ...common, action: 'midnight.lend', market: id }, lend],
  [
    'midnight.take_lend',
    { ...common, action: 'midnight.take_lend', market_id: id, group: offer.offer.group, maker },
    lend,
  ],
  [
    'midnight.market_repay',
    { ...common, action: 'midnight.market_repay', type: 'market', market: id },
    repay,
  ],
] as const satisfies readonly (readonly [string, CalldataIntent, typeof lend])[];
const refused = expect.objectContaining({
  constructor: CalldataAmountError,
  field: 'max_continuous_fee',
});

describe('max_continuous_fee on orders that buy credit', () => {
  test.each(cases)('default: %s accepts a fee up to the limit', (_, intent, call) => {
    expect(verifyCalldata(intent, [call(1000n)])).toHaveLength(1);
    expect(verifyCalldata({ ...intent, max_continuous_fee: '5' }, [call(5n)])).toHaveLength(1);
    expect(verifyCalldata({ ...intent, max_continuous_fee: '0' }, [call(0n)])).toHaveLength(1);
  });

  test.each(cases)('error: %s refuses a higher fee or an unusable limit', (_, intent, call) => {
    expect(() => verifyCalldata({ ...intent, max_continuous_fee: '5' }, [call(6n)])).toThrow(
      refused,
    );
    expect(() => verifyCalldata({ ...intent, max_continuous_fee: '0' }, [call(1n)])).toThrow(
      refused,
    );
    for (const max_continuous_fee of [null, '', '-1', 'x', maxUint256.toString()]) {
      const limited = { ...intent, max_continuous_fee } as unknown as CalldataIntent;
      expect(() => verifyCalldata(limited, [call(0n)])).toThrow(refused);
    }
  });
});
