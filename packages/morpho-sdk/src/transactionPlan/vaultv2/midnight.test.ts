import { createMockClient } from '@morpho-org/test/mock';
import { concatHex, zeroHash } from 'viem';
import { base, mainnet } from 'viem/chains';
import { expect, test } from 'vitest';

import { midnightMarket, midnightAddresses } from '../../../test/fixtures/midnight.js';
import {
  buildTransactions,
  parseTransactionPlan,
  serializeTransactionPlan,
  prepareVaultV2MidnightCancel,
  prepareVaultV2MidnightMakeLend,
  prepareVaultV2MidnightRedeem,
  vaultV2MidnightMakeLend,
  vaultV2MidnightCancel,
  vaultV2MidnightRedeem,
  ChainIdMismatchError,
  InvalidTransactionPlanError,
  type TransactionPlan,
} from '../../index.js';
import { ExpiredDeadlineError, InputExceedsMaxError } from '../../types/error.js';

const { client } = createMockClient(base);
const params = {
  chainId: base.id,
  account: midnightAddresses.taker,
  adapter: midnightAddresses.maker,
  vault: midnightAddresses.oracle,
  now: 1767000000n,
  expiresAt: 1767003600,
  calldataOrigin: '0x69000000aabbccdd11223344',
} as const;
const market = { ...midnightMarket, maturity: 1767279600n };
const leg = { market, tickSpacing: 4n, start: params.now, expiry: 1767200000n, rate: 1000000000n };

function restore(plan: TransactionPlan) {
  expect(Object.isFrozen(plan)).toBe(true);
  expect(plan.signatureRequests).toEqual([]);
  expect(plan.expiresAt).toBe(params.expiresAt);
  const restored = parseTransactionPlan(serializeTransactionPlan(plan));
  expect(restored).toEqual(plan);
  return buildTransactions(restored);
}

test('restores exact partial redemption and cancellation with attribution', async () => {
  const redemption = {
    ...params,
    market,
    creditUnits: 123n,
    withdrawable: 12n,
    allowPartial: true,
  };
  const cancellation = { ...params, group: zeroHash };
  const redeem = await prepareVaultV2MidnightRedeem(client, redemption);
  const cancel = await prepareVaultV2MidnightCancel(client, cancellation);
  for (const [plan, tx] of [
    [redeem, vaultV2MidnightRedeem(redemption)],
    [cancel, vaultV2MidnightCancel(cancellation)],
  ] as const) {
    expect(restore(plan)).toEqual([{ ...tx, data: concatHex([tx.data, params.calldataOrigin]) }]);
  }
  await expect(
    prepareVaultV2MidnightCancel(createMockClient(mainnet).client, cancellation),
  ).rejects.toThrow(ChainIdMismatchError);
});

test.each([false, true])(
  'restores lending with isSubRatifier=%s and tags only the post',
  async (isSubRatifier) => {
    const legs = isSubRatifier
      ? [leg, { ...leg, market: { ...market, maturity: market.maturity + 86400n } }]
      : [leg];
    const order = {
      ...params,
      asset: market.loanToken,
      maxAssets: 100n,
      legs,
      funding: { type: 'idle' },
      isSubRatifier,
    } as const;
    const direct = await vaultV2MidnightMakeLend(order);
    const plan = await prepareVaultV2MidnightMakeLend(client, order);
    const post = plan.steps.at(-1)?.action;
    expect(post).toMatchObject({
      type: 'vaultV2MidnightPost',
      inputs: { root: direct.root, group: direct.group, payload: direct.transactions.at(-1)?.data },
    });
    expect(restore(plan)).toEqual(
      direct.transactions.map((tx) =>
        tx.action.type === 'vaultV2MidnightPost'
          ? { ...tx, data: concatHex([tx.data, params.calldataOrigin]) }
          : tx,
      ),
    );
    const saved = serializeTransactionPlan(plan);
    expect(() => parseTransactionPlan(saved.replace(direct.root, '0x42'))).toThrow(
      InvalidTransactionPlanError,
    );
  },
);

test('binds the plan deadline to the earliest active offer', async () => {
  const order = {
    ...params,
    asset: market.loanToken,
    maxAssets: 100n,
    legs: [{ ...leg, start: params.now - 600n, expiry: params.now + 300n }],
    funding: { type: 'idle' },
    isSubRatifier: true,
  } as const;
  await expect(
    prepareVaultV2MidnightMakeLend(client, { ...order, expiresAt: undefined }),
  ).resolves.toMatchObject({ expiresAt: Number(params.now) + 299 });
  await expect(prepareVaultV2MidnightMakeLend(client, order)).rejects.toThrow(InputExceedsMaxError);
  await expect(
    prepareVaultV2MidnightMakeLend(client, { ...order, now: params.now + 300n }),
  ).rejects.toThrow(ExpiredDeadlineError);
});
test('rejects incomplete attribution during preparation and offline builds', async () => {
  const cancel = { ...params, group: zeroHash };
  const calldataOrigin = '0xaabbccdd';
  await expect(prepareVaultV2MidnightCancel(client, { ...cancel, calldataOrigin })).rejects.toThrow(
    InvalidTransactionPlanError,
  );
  const plan = await prepareVaultV2MidnightCancel(client, cancel);
  expect(() => buildTransactions({ ...plan, calldataOrigin })).toThrow(InvalidTransactionPlanError);
});
