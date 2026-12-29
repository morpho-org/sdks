import { zeroAddress } from 'viem';
import { describe, expect, test, vi } from 'vitest';

import type { MarketId } from '../../types.js';
import type { IAccrualVaultV2Adapter } from './VaultV2Adapter.js';

import {
  accrualPosition,
  EMPTY_HEX,
  RECIPIENT,
  vaultInput,
  vaultMarketConfig,
  vaultV2AdapterInput,
  vaultV2Input,
} from '../../__test__/fixtures.js';
import { UnsupportedMarketIrmError, VaultV2Errors } from '../../errors.js';
import { MathLib } from '../../math/MathLib.js';
import { CapacityLimitReason } from '../../utils.js';
import { AccrualVault } from '../Vault.js';
import { AccrualVaultV2 } from './VaultV2.js';
import { AccrualVaultV2MorphoVaultV1Adapter } from './VaultV2MorphoVaultV1Adapter.js';

describe('AccrualVaultV2MorphoVaultV1Adapter with a Vault V2 snapshot', () => {
  test('values the adapter at the snapshot without claiming liquidity or a Vault V1 state', () => {
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...vaultV2AdapterInput(),
        type: 'VaultV2MorphoVaultV1Adapter',
        morphoVaultV1: RECIPIENT,
        parentAllocation: 99n,
      },
      100n,
      50n,
    );

    expect(adapter.accrueInterest(10n)).toBe(adapter);
    expect(adapter.realAssets(10n)).toBe(100n);
    expect(
      adapter.pendingAllocationIncrease(EMPTY_HEX, [
        {
          id: adapter.adapterId,
          allocation: 99n,
          absoluteCap: 200n,
          relativeCap: MathLib.WAD,
        },
      ]),
    ).toBe(1n);
    expect(adapter.maxDeposit(EMPTY_HEX, 100n)).toEqual({
      value: 0n,
      limiter: CapacityLimitReason.cap,
    });
    expect(adapter.maxWithdraw(EMPTY_HEX)).toEqual({
      value: 0n,
      limiter: CapacityLimitReason.liquidity,
    });
    expect(() => adapter.accrualVaultV1).toThrow(VaultV2Errors.UnderlyingVaultIsVaultV2);
  });
});

describe('AccrualVaultV2MorphoVaultV1Adapter with a hydrated Vault V2', () => {
  function wrappedVaultV2(assetBalance: bigint) {
    return new AccrualVaultV2(
      vaultV2Input({ adapters: [], liquidityAdapter: zeroAddress, liquidityAllocations: [] }),
      undefined,
      [],
      assetBalance,
      {},
    );
  }

  function wrapper(nested: AccrualVaultV2, parentAllocation = 99n) {
    return new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...vaultV2AdapterInput(),
        type: 'VaultV2MorphoVaultV1Adapter',
        morphoVaultV1: RECIPIENT,
        parentAllocation,
      },
      100n,
      50n,
      nested,
    );
  }

  test('default', () => {
    const nested = wrappedVaultV2(1_000n);
    const adapter = wrapper(nested);

    expect(adapter.accrualVaultV2).toBe(nested);
    expect(adapter.realAssets(10n)).toBe(100n);
    expect(adapter.maxDeposit(EMPTY_HEX, 100n)).toEqual(nested.maxDeposit(100n));
    expect(adapter.maxDeposit(EMPTY_HEX, 100n)).toEqual({
      value: 100n,
      limiter: CapacityLimitReason.balance,
    });
    expect(adapter.maxWithdraw(EMPTY_HEX)).toEqual({
      value: 100n,
      limiter: CapacityLimitReason.balance,
    });
    expect(adapter.accrueInterest(100n).maxWithdraw(EMPTY_HEX)).toEqual({
      value: nested.accrueInterest(100n).vault.toAssets(50n),
      limiter: CapacityLimitReason.balance,
    });
  });

  test('behavior: limits withdrawals to the wrapped vault liquidity', () => {
    const adapter = wrapper(wrappedVaultV2(10n));

    expect(adapter.maxWithdraw(EMPTY_HEX)).toEqual({
      value: 10n,
      limiter: CapacityLimitReason.liquidity,
    });
  });

  test.each([
    { adapterAssets: 80n, value: 90n, limiter: CapacityLimitReason.liquidity },
    { adapterAssets: 90n, value: 100n, limiter: CapacityLimitReason.balance },
  ])(
    'behavior: counts idle and adapter liquidity for a fresh wrapped withdrawal ($adapterAssets)',
    ({ adapterAssets, value, limiter }) => {
      const liquidityData = '0xabcd';
      const maxWithdraw = vi.fn(() => ({
        value: adapterAssets,
        limiter: CapacityLimitReason.balance,
      }));
      const adapter: IAccrualVaultV2Adapter = {
        ...vaultV2AdapterInput(),
        realAssets: () => 100n,
        maxDeposit: () => ({ value: 0n, limiter: CapacityLimitReason.cap }),
        maxWithdraw,
      };
      const nested = new AccrualVaultV2(
        vaultV2Input({ liquidityAdapter: adapter.address, liquidityData }),
        adapter,
        [adapter],
        10n,
        {},
      );

      expect(wrapper(nested).maxWithdraw(EMPTY_HEX)).toEqual({ value, limiter });
      expect(maxWithdraw).toHaveBeenCalledExactlyOnceWith(liquidityData);
    },
  );

  test('behavior: values fresh withdrawals at the onchain redeemable snapshot', () => {
    const nested = wrappedVaultV2(1_000n);
    const adapter = (snapshot: bigint) =>
      new AccrualVaultV2MorphoVaultV1Adapter(
        {
          ...vaultV2AdapterInput(),
          type: 'VaultV2MorphoVaultV1Adapter',
          morphoVaultV1: RECIPIENT,
          parentAllocation: snapshot,
        },
        snapshot,
        50n,
        nested,
      );

    expect(nested.toAssets(50n)).toBeGreaterThan(30n);
    expect(adapter(30n).maxWithdraw(EMPTY_HEX)).toEqual({
      value: 30n,
      limiter: CapacityLimitReason.balance,
    });
    expect(nested.toAssets(50n)).toBeLessThan(60n);
    expect(adapter(60n).maxWithdraw(EMPTY_HEX)).toEqual({
      value: 60n,
      limiter: CapacityLimitReason.balance,
    });
  });

  test('behavior: values a fresh exit above the wrapped stored total', () => {
    const nested = wrappedVaultV2(5_000n);
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...vaultV2AdapterInput(),
        type: 'VaultV2MorphoVaultV1Adapter',
        morphoVaultV1: RECIPIENT,
        parentAllocation: 2_000n,
      },
      2_000n,
      900n,
      nested,
    );

    expect(nested._totalAssets).toBeLessThan(2_000n);
    expect(adapter.maxWithdraw(EMPTY_HEX)).toEqual({
      value: 2_000n,
      limiter: CapacityLimitReason.balance,
    });
  });

  test('behavior: keeps the snapshot bound when accrual precedes the wrapped lastUpdate', () => {
    const nested = wrappedVaultV2(1_000n);
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...vaultV2AdapterInput(),
        type: 'VaultV2MorphoVaultV1Adapter',
        morphoVaultV1: RECIPIENT,
        parentAllocation: 30n,
      },
      30n,
      50n,
      nested,
    );

    expect(nested.lastUpdate).toBe(100n);
    expect(adapter.accrueInterest(50n).maxWithdraw(EMPTY_HEX)).toEqual({
      value: 30n,
      limiter: CapacityLimitReason.balance,
    });
    const projected = {
      value: nested.accrueInterest(100n).vault.toAssets(50n),
      limiter: CapacityLimitReason.balance,
    };
    expect(adapter.accrueInterest(100n).maxWithdraw(EMPTY_HEX)).toEqual(projected);
    expect(adapter.accrueInterest(100n).accrueInterest(50n).maxWithdraw(EMPTY_HEX)).toEqual(
      projected,
    );
  });

  test('behavior: accrues the wrapped capacity state and keeps the zero-allocation guard', () => {
    const nested = wrappedVaultV2(1_000n);

    const accrued = wrapper(nested).accrueInterest(200n);
    expect(accrued.realAssets(200n)).toBe(100n);
    expect(accrued.accrualVaultV2).toEqual(nested.accrueInterest(200n).vault);
    expect(accrued.accrualVaultV2?.lastUpdate).toBe(200n);
    expect(wrapper(nested, 0n).accrueInterest(200n).accrualVaultV2?.lastUpdate).toBe(200n);
    expect(wrapper(nested, 0n).maxWithdraw(EMPTY_HEX)).toEqual({
      value: 0n,
      limiter: CapacityLimitReason.position,
    });
  });

  function growingVaultV2(unsupportedIrm = false) {
    const inner: IAccrualVaultV2Adapter = {
      ...vaultV2AdapterInput({ type: 'GrowingAdapter' }),
      realAssets: (timestamp) => (BigInt(timestamp) >= 200n ? 1_200n : 1_000n),
      accrueInterest: () => {
        if (unsupportedIrm) {
          throw new UnsupportedMarketIrmError(`0x${'01'.repeat(32)}` as MarketId, RECIPIENT);
        }
        return inner;
      },
      maxDeposit: (_data, assets) => ({
        value: BigInt(assets),
        limiter: CapacityLimitReason.balance,
      }),
      maxWithdraw: () => ({ value: 0n, limiter: CapacityLimitReason.liquidity }),
    };
    return new AccrualVaultV2(
      vaultV2Input({
        maxRate: MathLib.WAD,
        liquidityAdapter: zeroAddress,
        liquidityAllocations: [],
      }),
      undefined,
      [inner],
      0n,
      {},
    );
  }

  test('behavior: books the wrapped shares appreciation against the parent caps', () => {
    const nested = growingVaultV2();
    const shares = 500n;
    const snapshot = nested.toAssets(shares);
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...vaultV2AdapterInput(),
        type: 'VaultV2MorphoVaultV1Adapter',
        morphoVaultV1: RECIPIENT,
        parentAllocation: snapshot,
      },
      snapshot,
      shares,
      nested,
    );
    const absoluteCap = snapshot + 1_000n;
    const parentOf = (liquidityAdapter: AccrualVaultV2MorphoVaultV1Adapter) =>
      new AccrualVaultV2(
        vaultV2Input({
          adapters: [liquidityAdapter.address],
          liquidityAdapter: liquidityAdapter.address,
          liquidityAllocations: [
            {
              id: liquidityAdapter.adapterId,
              absoluteCap,
              relativeCap: MathLib.WAD,
              allocation: snapshot,
            },
          ],
        }),
        liquidityAdapter,
        [liquidityAdapter],
        0n,
        {},
      );

    const accrued = adapter.accrueInterest(200n);
    const projected = nested.accrueInterest(200n).vault.toAssets(shares);
    expect(projected).toBeGreaterThan(snapshot);
    expect(accrued.realAssets(200n)).toBe(snapshot);
    expect(
      accrued.pendingAllocationIncrease(EMPTY_HEX, parentOf(accrued).liquidityAllocations ?? []),
    ).toBe(projected - snapshot);
    expect(parentOf(adapter).maxDeposit(2_000n)).toEqual({
      value: 1_000n,
      limiter: CapacityLimitReason.vaultV2_absoluteCap,
    });
    expect(parentOf(accrued).maxDeposit(2_000n)).toEqual({
      value: absoluteCap - projected,
      limiter: CapacityLimitReason.vaultV2_absoluteCap,
    });
  });

  test('behavior: keeps the wrapped state unaccrued when a wrapped IRM cannot be projected', () => {
    const nested = growingVaultV2(true);

    expect(wrapper(nested).accrueInterest(200n).accrualVaultV2).toBe(nested);
  });

  test('behavior: drops the Vault V2 state beside a MetaMorpho vault', () => {
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      { ...vaultV2AdapterInput(), type: 'VaultV2MorphoVaultV1Adapter', morphoVaultV1: RECIPIENT },
      new AccrualVault(vaultInput(), []),
      1n,
      wrappedVaultV2(1_000n),
    );

    expect(adapter.accrualVaultV2).toBeUndefined();
  });

  test('behavior: applies the parent caps on top of the wrapped capacity', () => {
    const adapter = wrapper(wrappedVaultV2(1_000n));
    const parent = new AccrualVaultV2(
      vaultV2Input({
        adapters: [adapter.address],
        liquidityAdapter: adapter.address,
        liquidityAllocations: [
          {
            id: adapter.adapterId,
            absoluteCap: 120n,
            relativeCap: MathLib.WAD,
            allocation: 99n,
          },
        ],
      }),
      adapter,
      [adapter],
      0n,
      {},
    );

    expect(parent.maxDeposit(100n)).toEqual({
      value: 20n,
      limiter: CapacityLimitReason.vaultV2_absoluteCap,
    });
  });
});

describe('AccrualVaultV2MorphoVaultV1Adapter.pendingAllocationIncrease', () => {
  test('retains the wrapped MetaMorpho state when spreading a Vault V1 adapter', () => {
    const nested = new AccrualVault(vaultInput(), []);
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...vaultV2AdapterInput(),
        type: 'VaultV2MorphoVaultV1Adapter',
        morphoVaultV1: RECIPIENT,
      },
      nested,
      1n,
    );

    expect({ ...adapter }.accrualVaultV1).toBe(nested);
  });

  test('values current shares without extra accrual and ignores inactive allocations', () => {
    const position = accrualPosition({ supplyShares: 100_000n });
    const nested = new AccrualVault(vaultInput({ supplyQueue: [position.marketId] }), [
      {
        config: vaultMarketConfig(position.marketId, { cap: 10n ** 18n }),
        position,
      },
    ]);
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...vaultV2AdapterInput(),
        type: 'VaultV2MorphoVaultV1Adapter',
        morphoVaultV1: RECIPIENT,
      },
      nested,
      100n,
    );
    const assets = nested.toAssets(adapter.shares);
    const allocation = {
      id: adapter.adapterId,
      allocation: assets - 1n,
      absoluteCap: assets + 50n,
      relativeCap: MathLib.WAD,
    };
    expect(adapter.pendingAllocationIncrease(EMPTY_HEX, [allocation])).toBe(1n);
    const accrue = vi.spyOn(nested, 'accrueInterest');
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2100-01-01T00:00:00Z'));
      expect(adapter.pendingAllocationIncrease(EMPTY_HEX, [allocation])).toBe(1n);
      expect(accrue).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      accrue.mockRestore();
    }
    expect(adapter.pendingAllocationIncrease(EMPTY_HEX, [])).toBe(0n);
    expect(
      adapter.pendingAllocationIncrease(EMPTY_HEX, [{ ...allocation, allocation: assets + 1n }]),
    ).toBe(0n);
    const inactive = new AccrualVaultV2MorphoVaultV1Adapter(adapter, {} as AccrualVault, 0n);
    expect(inactive.pendingAllocationIncrease(EMPTY_HEX, [allocation])).toBe(0n);
    const unallocated = new AccrualVaultV2MorphoVaultV1Adapter(
      { ...adapter, parentAllocation: 0n },
      nested,
      100n,
    );
    expect(unallocated.pendingAllocationIncrease(EMPTY_HEX, [allocation])).toBe(1n);
  });
});

describe('AccrualVaultV2MorphoVaultV1Adapter.maxDeposit', () => {
  test('behavior: rounds the supplied assets of a wrapped MetaMorpho up', () => {
    const position = accrualPosition(
      { supplyShares: 1_500_000n },
      { totalSupplyAssets: 100n, totalSupplyShares: 99_000_000n, totalBorrowAssets: 0n },
    );
    const vault = new AccrualVault(vaultInput({ supplyQueue: [position.marketId] }), [
      { config: vaultMarketConfig(position.marketId, { cap: 10n }), position },
    ]);
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...vaultV2AdapterInput(),
        type: 'VaultV2MorphoVaultV1Adapter',
        morphoVaultV1: vault.address,
        parentAllocation: 0n,
      },
      vault,
      0n,
    );

    expect(adapter.maxDeposit(EMPTY_HEX, 100n)).toEqual({
      value: 8n,
      limiter: CapacityLimitReason.cap,
    });
  });
});
