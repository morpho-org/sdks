import { AccrualVaultV2, MathLib, Token } from '@morpho-org/blue-sdk';
import { fetchAccrualVaultV2 } from '@morpho-org/blue-sdk-viem';
import { getChainAddress, Time } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { erc20Abi, maxUint256 } from 'viem';
import { mainnet } from 'viem/chains';
import { expect, test, vi } from 'vitest';

import { midnightAdapterFactoryAbi, vaultV2Abi } from '../../src/abis.js';
import {
  buildTransactions,
  InputExceedsMaxError,
  morphoViemExtension,
  prepareVaultV2Deposit,
  prepareVaultV2Redeem,
  prepareVaultV2Withdraw,
} from '../../src/index.js';
import { IN_KIND_USER, IN_KIND_VAULT, inKindVaultV2Data } from '../fixtures/inKindRedeem.js';
import { withMidnightAdapter } from '../fixtures/vaultV2Midnight.js';

vi.mock(import('@morpho-org/blue-sdk-viem'), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchAccrualVaultV2: vi.fn<typeof fetchAccrualVaultV2>(),
}));

function setup(vaultData: AccrualVaultV2) {
  const handle = createMockClient(mainnet);
  for (const address of [vaultData.address, vaultData.asset]) {
    mockRead(handle, { address, abi: erc20Abi, functionName: 'allowance', result: maxUint256 });
  }
  const entity = handle.client
    .extend(morphoViemExtension())
    .morpho.vaultV2(IN_KIND_VAULT, mainnet.id);
  return { handle, client: handle.client, entity, account: IN_KIND_USER, chainId: mainnet.id };
}

test('address-only redeem rejects insufficient Midnight liquidity like the entity', async () => {
  const vaultData = withMidnightAdapter(inKindVaultV2Data({ assetBalance: 50n }), {
    liquidity: true,
  });
  const { handle, client, entity, account, chainId } = setup(vaultData);
  const factory = getChainAddress(chainId, 'midnightAdapterFactory');
  mockRead(handle, {
    address: vaultData.address,
    abi: vaultV2Abi,
    functionName: 'liquidityAdapter',
    result: vaultData.liquidityAdapter,
  });
  mockRead(handle, {
    address: factory,
    abi: midnightAdapterFactoryAbi,
    functionName: 'isCreated',
    result: true,
  });
  const fetchVault = vi.mocked(fetchAccrualVaultV2);
  fetchVault.mockResolvedValue(vaultData);
  const now = vaultData.lastUpdate;
  const shares = vaultData.toShares(51n, 'Up');
  const stable = entity.redeem({ shares, userAddress: account, now });
  const error = expect.objectContaining({
    constructor: InputExceedsMaxError,
    field: 'shares',
    value: shares,
    max: vaultData.toShares(51n, 'Up') - 1n,
  });
  await expect(stable.getRequirements()).rejects.toThrow(error);
  fetchVault.mockClear();
  await expect(
    prepareVaultV2Redeem(client, {
      chainId,
      account,
      now,
      shareToken: new Token({ address: vaultData.address }),
      shares,
    }),
  ).rejects.toThrow(error);
  expect(fetchVault).toHaveBeenCalledExactlyOnceWith(vaultData.address, client);
});

test.each([
  { liquidity: false, native: false },
  { liquidity: true, native: false },
  { liquidity: true, native: true },
])(
  'Midnight adapter deposit: liquidity=$liquidity native=$native',
  async ({ liquidity, native }) => {
    const snapshot = withMidnightAdapter(inKindVaultV2Data(), { liquidity });
    const vaultData = native
      ? new AccrualVaultV2(
          { ...snapshot, asset: getChainAddress(mainnet.id, 'wNative') },
          snapshot.accrualLiquidityAdapter,
          snapshot.accrualAdapters,
          snapshot.assetBalance,
          snapshot.forceDeallocatePenalties,
        )
      : snapshot;
    const { client, entity, account, chainId } = setup(vaultData);
    const now = vaultData.lastUpdate;
    const input = native ? { nativeAmount: 100n } : { amount: 100n };
    const pending = prepareVaultV2Deposit(client, {
      chainId,
      account,
      now,
      vault: vaultData,
      assets: 100n,
      funding: { type: native ? 'native' : 'erc20' },
    });
    const stable = () => entity.deposit({ ...input, userAddress: account, vaultData, now });
    if (liquidity) {
      const error = expect.objectContaining({
        constructor: InputExceedsMaxError,
        value: 100n,
        max: 0n,
      });
      await expect(pending).rejects.toThrow(error);
      await expect(pending).rejects.toMatchObject({ field: 'assets' });
      expect(stable).toThrow(error);
      return;
    }
    expect(buildTransactions(await pending)).toEqual([stable().buildTx()]);
  },
);

test.each([
  { liquidity: true, assets: 50n, withdrawable: undefined, mismatch: false },
  { liquidity: false, assets: 51n, withdrawable: undefined, mismatch: false },
  { liquidity: true, assets: 51n, withdrawable: undefined, mismatch: false },
  { liquidity: true, assets: 80n, withdrawable: 30n, mismatch: false },
  { liquidity: true, assets: 81n, withdrawable: 30n, mismatch: false },
  { liquidity: true, assets: 51n, withdrawable: 30n, mismatch: true },
])(
  'Midnight adapter withdraw: liquidity=$liquidity assets=$assets credit=$withdrawable mismatch=$mismatch',
  async ({ liquidity, assets, withdrawable, mismatch }) => {
    const snapshot = withMidnightAdapter(
      inKindVaultV2Data({ assetBalance: 50n, liquidityAdapter: 'sole' }),
      { liquidity, credit: 100n, withdrawable },
    );
    const vaultData = mismatch
      ? new AccrualVaultV2(
          { ...snapshot, liquidityData: '0x' },
          snapshot.accrualLiquidityAdapter,
          snapshot.accrualAdapters,
          snapshot.assetBalance,
          snapshot.forceDeallocatePenalties,
        )
      : snapshot;
    const { client, entity, account, chainId } = setup(vaultData);
    const now = vaultData.lastUpdate;
    const pending = prepareVaultV2Withdraw(client, {
      chainId,
      account,
      now,
      vault: vaultData,
      assets,
    });
    const stable = () => entity.withdraw({ amount: assets, userAddress: account, vaultData, now });
    const max = 50n + (mismatch ? 0n : (withdrawable ?? 0n));
    if (liquidity && assets > max) {
      const error = expect.objectContaining({
        constructor: InputExceedsMaxError,
        value: assets,
        max,
      });
      await expect(pending).rejects.toThrow(error);
      await expect(pending).rejects.toMatchObject({ field: 'assets' });
      expect(stable).toThrow(error);
      return;
    }
    expect(buildTransactions(await pending)).toEqual([stable().buildTx()]);
  },
);

test.each([
  { liquidity: false, assets: 51n, withdrawable: undefined, stale: false },
  { liquidity: true, assets: 50n, withdrawable: undefined, stale: false },
  { liquidity: true, assets: 51n, withdrawable: undefined, stale: false },
  { liquidity: true, assets: 80n, withdrawable: 30n, stale: false },
  { liquidity: true, assets: 81n, withdrawable: 30n, stale: false },
  { liquidity: true, assets: 50n, withdrawable: undefined, stale: true },
])(
  'Midnight adapter redeem: liquidity=$liquidity assets=$assets credit=$withdrawable stale=$stale',
  async ({ liquidity, assets, withdrawable, stale }) => {
    const base = inKindVaultV2Data({ assetBalance: 50n, liquidityAdapter: 'sole' });
    const snapshot = stale
      ? new AccrualVaultV2(
          {
            ...base,
            _totalAssets: base._totalAssets / 2n,
            lastUpdate: base.lastUpdate - Time.s.from.y(2n),
            maxRate: MathLib.WAD / Time.s.from.y(1n),
          },
          base.accrualLiquidityAdapter,
          base.accrualAdapters,
          base.assetBalance,
          base.forceDeallocatePenalties,
        )
      : base;
    const vaultData = withMidnightAdapter(snapshot, {
      liquidity,
      credit: withdrawable === undefined ? undefined : 100n,
      withdrawable,
    });
    const { client, entity, account, chainId } = setup(vaultData);
    vi.spyOn(
      entity as unknown as { getDataWithChainCheck: typeof entity.getData },
      'getDataWithChainCheck',
    ).mockResolvedValue(vaultData);
    const now = base.lastUpdate;
    const shares = vaultData.toShares(assets, 'Up');
    const pending = prepareVaultV2Redeem(client, {
      chainId,
      account,
      now,
      shareToken: vaultData,
      shares,
    });
    const stable = entity.redeem({ shares, userAddress: account, now });
    const max = 50n + (withdrawable ?? 0n);
    if (stale || (liquidity && assets > max)) {
      const accrued = vaultData.accrueInterest(now).vault;
      const maxShares = accrued.toShares(max + 1n, 'Up') - 1n;
      expect(accrued.toAssets(maxShares)).toBeLessThanOrEqual(max);
      expect(accrued.toAssets(maxShares + 1n)).toBeGreaterThan(max);
      const error = expect.objectContaining({
        constructor: InputExceedsMaxError,
        field: 'shares',
        value: shares,
        max: maxShares,
      });
      await expect(pending).rejects.toThrow(error);
      await expect(stable.getRequirements()).rejects.toThrow(error);
      return;
    }
    expect(await stable.getRequirements()).toEqual([]);
    expect(buildTransactions(await pending)).toEqual([stable.buildTx()]);
  },
);
