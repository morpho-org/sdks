import { MarketUtils } from '@morpho-org/midnight-sdk';
import { midnightAdapterAbi, midnightMarketAbi, vaultV2Abi } from '@morpho-org/morpho-ts/abis';
import { encodeAbiParameters, encodeFunctionData, maxUint128, zeroAddress, zeroHash } from 'viem';
import { expect, test } from 'vitest';

import {
  midnightMarket as market,
  midnightChainId as chainId,
  midnightAddresses,
} from '../../../test/fixtures/midnight.js';
import { vaultV2MidnightMakeLend } from '../../entities/vaultV2/midnightLend.js';
import {
  NonBooleanInputError,
  InsufficientMidnightWithdrawableLiquidityError,
  NoMidnightCreditToRedeemError,
} from '../../types/index.js';
import { InvalidVaultV2MidnightInputError, InvalidBigIntInputError } from '../../types/index.js';
import { vaultV2MidnightCancel, vaultV2MidnightRedeem } from './midnight.js';

const context = {
  chainId,
  vault: midnightAddresses.oracle,
  account: midnightAddresses.taker,
  adapter: midnightAddresses.maker,
};
const snapshot = { ...context, market, creditUnits: 10n, withdrawable: 11n };

test('matches the direct vault deallocation and adapter group cancellation encodings', () => {
  const tx = vaultV2MidnightRedeem(snapshot);
  expect(tx.to).toBe(context.vault);
  expect(tx.data).toBe(
    encodeFunctionData({
      abi: vaultV2Abi,
      functionName: 'deallocate',
      args: [
        context.adapter,
        encodeAbiParameters([midnightMarketAbi], [MarketUtils.toStruct(market)]),
        10n,
      ],
    }),
  );
  expect(Object.isFrozen(tx.action.args)).toBe(true);
  const cancel = vaultV2MidnightCancel({ ...context, group: zeroHash });
  expect(cancel.to).toBe(context.adapter);
  expect(cancel.data).toBe(
    encodeFunctionData({
      abi: midnightAdapterAbi,
      functionName: 'setConsumed',
      args: [zeroHash, maxUint128],
    }),
  );
  expect(() =>
    vaultV2MidnightCancel({ ...context, adapter: zeroAddress, group: zeroHash }),
  ).toThrow(InvalidVaultV2MidnightInputError);
});

test('requires credit, liquidity and explicit permission for a partial deallocation', () => {
  expect(() => vaultV2MidnightRedeem({ ...snapshot, creditUnits: 0n })).toThrow(
    NoMidnightCreditToRedeemError,
  );
  expect(() =>
    vaultV2MidnightRedeem({ ...snapshot, withdrawable: 0n, allowPartial: true }),
  ).toThrow(InsufficientMidnightWithdrawableLiquidityError);
  expect(() => vaultV2MidnightRedeem({ ...snapshot, withdrawable: 5n })).toThrow(
    InsufficientMidnightWithdrawableLiquidityError,
  );
  expect(
    vaultV2MidnightRedeem({ ...snapshot, withdrawable: 5n, allowPartial: true }).action.args.units,
  ).toBe(5n);
});

test('binds the rate publication to one vault asset and distinct markets', async () => {
  const leg = {
    market: { ...market, maturity: 1767279600n },
    tickSpacing: 4n,
    start: 1767000000n,
    expiry: 1767200000n,
    rate: 1000000000n,
  };
  const order = {
    ...context,
    asset: market.loanToken,
    maxAssets: 100n,
    legs: [leg],
    funding: { type: 'idle' },
    isSubRatifier: false,
  } as const;
  for (const field of ['start', 'expiry', 'rate', 'tickSpacing']) {
    await expect(
      vaultV2MidnightMakeLend({ ...order, legs: [{ ...leg, [field]: 1 }] }),
    ).rejects.toThrow(InvalidBigIntInputError);
  }
  // @ts-expect-error Runtime input validation.
  await expect(vaultV2MidnightMakeLend({ ...order, isSubRatifier: 'false' })).rejects.toThrow(
    NonBooleanInputError,
  );
  for (const expiry of [leg.market.maturity - 43199n, leg.start + 299n]) {
    await expect(vaultV2MidnightMakeLend({ ...order, legs: [{ ...leg, expiry }] })).rejects.toThrow(
      'legs.expiry',
    );
  }
  for (const invalid of [{ legs: [] }, { legs: [leg, leg] }, { asset: context.adapter }]) {
    await expect(vaultV2MidnightMakeLend({ ...order, ...invalid })).rejects.toThrow(
      InvalidVaultV2MidnightInputError,
    );
  }
  const { transactions } = await vaultV2MidnightMakeLend(order);
  expect(transactions.map((tx) => tx.action.type)).toEqual([
    'vaultV2MidnightEnable',
    'vaultV2MidnightApprove',
    'vaultV2MidnightPost',
  ]);
  expect(Object.isFrozen(transactions)).toBe(true);
});
