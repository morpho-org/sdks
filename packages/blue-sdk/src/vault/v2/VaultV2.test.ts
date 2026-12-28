import { encodeAbiParameters, zeroAddress } from 'viem';
import { describe, expect, test } from 'vitest';

import type { IAccrualVaultV2Adapter, IVaultV2Adapter } from './VaultV2Adapter.js';

import {
  ADAPTER,
  accrualPosition,
  EMPTY_HEX,
  LIQUIDITY_ADAPTER,
  market,
  marketParams,
  RECIPIENT,
  vaultInput,
  vaultMarketConfig,
  vaultV2AdapterInput,
  vaultV2Input,
} from '../../__test__/fixtures.js';
import {
  UnknownMarketAllocationError,
  UnsupportedMarketIrmError,
  VaultV2Errors,
} from '../../errors.js';
import { MarketParams, marketParamsAbi } from '../../market/MarketParams.js';
import { MathLib } from '../../math/MathLib.js';
import { CapacityLimitReason } from '../../utils.js';
import { AccrualVault } from '../Vault.js';
import { AccrualVaultV2, VaultV2 } from './VaultV2.js';
import { VaultV2Adapter } from './VaultV2Adapter.js';
import {
  AccrualVaultV2MorphoMarketV1Adapter,
  VaultV2MorphoMarketV1Adapter,
} from './VaultV2MorphoMarketV1Adapter.js';
import {
  AccrualVaultV2MorphoMarketV1AdapterV2,
  VaultV2MorphoMarketV1AdapterV2,
} from './VaultV2MorphoMarketV1AdapterV2.js';
import {
  AccrualVaultV2MorphoVaultV1Adapter,
  VaultV2MorphoVaultV1Adapter,
} from './VaultV2MorphoVaultV1Adapter.js';

class TestVaultV2Adapter extends VaultV2Adapter {}

const MARKET_V1_ADAPTER_FACTORY = '0x133baC94306B99f6dAD85c381a5be851d8DD717c';

function adapterBaseInput(): Omit<IVaultV2Adapter, 'adapterId' | 'type'> {
  const { adapterId: _adapterId, type: _type, ...adapter } = vaultV2AdapterInput();
  return adapter;
}

function accrualAdapter(overrides: Partial<IAccrualVaultV2Adapter> = {}): IAccrualVaultV2Adapter {
  const adapter: IAccrualVaultV2Adapter = {
    ...vaultV2AdapterInput({ type: 'AccrualAdapter' }),
    realAssets: () => 1_100n,
    accrueInterest: () => adapter,
    maxDeposit: (_data, assets) => ({
      value: BigInt(assets),
      limiter: CapacityLimitReason.balance,
    }),
    maxWithdraw: () => ({
      value: 500n,
      limiter: CapacityLimitReason.balance,
    }),
    ...overrides,
  };
  return adapter;
}

function accrualVaultV2(
  adapter: IAccrualVaultV2Adapter | null | undefined = accrualAdapter(),
  overrides: Partial<ConstructorParameters<typeof AccrualVaultV2>[0]> = {},
) {
  const adapters = adapter == null ? [] : [adapter];
  return new AccrualVaultV2(
    vaultV2Input({ ...overrides }),
    adapter ?? undefined,
    adapters,
    100n,
    {},
  );
}

describe('VaultV2', () => {
  test('constructor stores all v2 fields and derives adapters from input', () => {
    const vault = new VaultV2(vaultV2Input());

    expect(vault.asset).toBe(vaultV2Input().asset);
    expect(vault._totalAssets).toBe(1_000n);
    expect(vault.totalSupply).toBe(1_000n);
    expect(vault.virtualShares).toBe(100n);
    expect(vault.maxRate).toBe(MathLib.WAD / 100_000n);
    expect(vault.lastUpdate).toBe(100n);
    expect(vault.adapters).toStrictEqual([ADAPTER]);
    expect(vault.liquidityAdapter).toBe(LIQUIDITY_ADAPTER);
    expect(vault.liquidityData).toBe(EMPTY_HEX);
    expect(vault.performanceFeeRecipient).toBe(RECIPIENT);
    expect(vault.managementFeeRecipient).toBe(RECIPIENT);
    expect(vault.performanceFeeRecipientCanReceiveShares).toBe(true);
    expect(vault.managementFeeRecipientCanReceiveShares).toBe(true);
  });

  test('toAssets and toShares use pre-accrual totals', () => {
    const vault = new VaultV2(vaultV2Input());

    expect(vault.toAssets(110n)).toBe(100n);
    expect(vault.toShares(100n)).toBe(109n);
    expect(vault.toShares(100n, 'Up')).toBe(110n);
  });
});

describe('AccrualVaultV2.maxDeposit', () => {
  test('zero liquidity adapter is limited only by balance', () => {
    const vault = accrualVaultV2(null, { liquidityAdapter: zeroAddress });

    expect(vault.maxDeposit('42')).toStrictEqual({
      value: 42n,
      limiter: CapacityLimitReason.balance,
    });
  });

  test('throws for unsupported non-zero liquidity adapters', () => {
    const vault = accrualVaultV2(null);

    expect(() => vault.maxDeposit(42n)).toThrow(VaultV2Errors.UnsupportedLiquidityAdapter);
  });

  test('error: UnsupportedLiquidityAdapter names the factory of a first-generation market adapter', () => {
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      {
        ...adapterBaseInput(),
        address: LIQUIDITY_ADAPTER,
        marketParamsList: [marketParams()],
        factory: MARKET_V1_ADAPTER_FACTORY,
      },
      [],
    );
    const vault = accrualVaultV2(adapter, { liquidityAllocations: undefined });

    expect(() => vault.maxDeposit(42n)).toThrow(VaultV2Errors.UnsupportedLiquidityAdapter);
    expect(() => vault.maxDeposit(42n)).toThrow(
      expect.objectContaining({ address: LIQUIDITY_ADAPTER, factory: MARKET_V1_ADAPTER_FACTORY }),
    );
  });

  test('behavior: UnsupportedLiquidityAdapter has no factory when the liquidity adapter carries none', () => {
    const marketV1Adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      { ...adapterBaseInput(), address: LIQUIDITY_ADAPTER, marketParamsList: [marketParams()] },
      [],
    );

    for (const vault of [
      accrualVaultV2(null),
      accrualVaultV2(accrualAdapter(), { liquidityAllocations: undefined }),
      accrualVaultV2(marketV1Adapter, { liquidityAllocations: undefined }),
    ]) {
      expect(() => vault.maxDeposit(42n)).toThrow(
        expect.objectContaining({ address: LIQUIDITY_ADAPTER, factory: undefined }),
      );
    }
  });

  test('applies the liquidity adapter limit', () => {
    const vault = accrualVaultV2(
      accrualAdapter({
        maxDeposit: () => ({
          value: 90n,
          limiter: CapacityLimitReason.balance,
        }),
      }),
    );

    expect(vault.maxDeposit(100n)).toStrictEqual({
      value: 90n,
      limiter: CapacityLimitReason.balance,
    });
  });

  test('absolute caps can be the limiting reason', () => {
    const vault = accrualVaultV2(null, {
      liquidityAllocations: [
        {
          id: '0x1',
          absoluteCap: 550n,
          relativeCap: MathLib.WAD,
          allocation: 500n,
        },
      ],
    });
    vault.accrualLiquidityAdapter = accrualAdapter();

    expect(vault.maxDeposit(1_000n)).toStrictEqual({
      value: 50n,
      limiter: CapacityLimitReason.vaultV2_absoluteCap,
    });
  });

  test('relative caps can be the limiting reason', () => {
    const vault = accrualVaultV2(null, {
      liquidityAllocations: [
        {
          id: '0x1',
          absoluteCap: 10_000n,
          relativeCap: 600_000_000_000_000_000n,
          allocation: 500n,
        },
      ],
    });
    vault.accrualLiquidityAdapter = accrualAdapter();

    expect(vault.maxDeposit(1_000n)).toStrictEqual({
      value: 100n,
      limiter: CapacityLimitReason.vaultV2_relativeCap,
    });
  });

  test('relative caps are ignored when the liquidity limit is already lower', () => {
    const vault = accrualVaultV2(
      accrualAdapter({
        maxDeposit: () => ({
          value: 50n,
          limiter: CapacityLimitReason.balance,
        }),
      }),
      {
        liquidityAllocations: [
          {
            id: '0x1',
            absoluteCap: 10_000n,
            relativeCap: 600_000_000_000_000_000n,
            allocation: 500n,
          },
        ],
      },
    );

    expect(vault.maxDeposit(1_000n)).toStrictEqual({
      value: 50n,
      limiter: CapacityLimitReason.balance,
    });
  });
});

describe('pending liquidity allocation interest', () => {
  test('legacy market adapter includes pending interest in deposit caps', () => {
    const position = accrualPosition(
      { supplyShares: 500_000n },
      { totalSupplyAssets: 1_000n, totalSupplyShares: 1_000_000n },
    );
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      { ...adapterBaseInput(), marketParamsList: [position.market.params] },
      [position],
    );
    const data = encodeAbiParameters([marketParamsAbi], [position.market.params]);
    const allocations = adapter.ids(position.market.params).map((id, index) => ({
      id,
      allocation: position.supplyAssets - 20n,
      absoluteCap: index === 2 ? position.supplyAssets + 100n : 10_000n,
      relativeCap: MathLib.WAD,
    }));
    expect(
      accrualVaultV2(adapter, {
        liquidityData: data,
        liquidityAllocations: allocations,
      }).maxDeposit(1_000n).value,
    ).toBe(100n);
  });

  test.each([false, true])(
    'market adapter caps include pending interest (relative: %s)',
    (relative) => {
      const m = market({
        totalSupplyAssets: 1_000n,
        totalSupplyShares: 1_000_000n,
      });
      const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
        {
          ...adapterBaseInput(),
          marketIds: [m.id],
          adaptiveCurveIrm: ADAPTER,
          supplyShares: { [m.id]: 500_000n },
        },
        [m],
      );
      const data = encodeAbiParameters([marketParamsAbi], [m.params]);
      const assets = m.toSupplyAssets(500_000n);
      const allocations = adapter.ids(m.params).map((id, index) => ({
        id,
        allocation: assets - 20n,
        absoluteCap: index === 1 && !relative ? assets + 100n : 10_000n,
        relativeCap: index === 1 && relative ? MathLib.WAD / 2n : MathLib.WAD,
      }));
      const vault = accrualVaultV2(adapter, {
        liquidityData: data,
        liquidityAllocations: allocations,
      });
      expect(vault.maxDeposit(10n ** 15n)).toStrictEqual({
        value: relative ? 500n - assets : 100n,
        limiter: relative
          ? CapacityLimitReason.vaultV2_relativeCap
          : CapacityLimitReason.vaultV2_absoluteCap,
      });
      expect(allocations[1]?.allocation).toBe(assets - 20n);
      const abovePosition = allocations.map((allocation) => ({
        ...allocation,
        allocation: assets + 10n,
      }));
      const unchanged = accrualVaultV2(adapter, {
        liquidityData: data,
        liquidityAllocations: abovePosition,
      });
      expect(unchanged.maxDeposit(10n ** 15n).value).toBe(relative ? 490n - assets : 90n);
    },
  );

  test('Vault V1 share appreciation reduces liquidity headroom', () => {
    const position = accrualPosition({ supplyShares: 100_000n });
    const nested = new AccrualVault(vaultInput({ supplyQueue: [position.marketId] }), [
      {
        config: vaultMarketConfig(position.marketId, { cap: 10n ** 18n }),
        position,
      },
    ]);
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      { ...adapterBaseInput(), morphoVaultV1: RECIPIENT },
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
    const vault = accrualVaultV2(adapter, {
      liquidityAllocations: [allocation],
    });
    expect(vault.maxDeposit(10n ** 15n)).toStrictEqual({
      value: 50n,
      limiter: CapacityLimitReason.vaultV2_absoluteCap,
    });
  });
});

describe('AccrualVaultV2.maxWithdraw', () => {
  test('returns balance limit when requested assets exceed liquidity', () => {
    const vault = accrualVaultV2(null, { liquidityAdapter: zeroAddress });

    expect(vault.maxWithdraw(1_100n)).toStrictEqual({
      value: 100n,
      limiter: CapacityLimitReason.liquidity,
    });
  });

  test('includes liquidity adapter withdraw capacity', () => {
    const vault = accrualVaultV2(
      accrualAdapter({
        maxWithdraw: () => ({
          value: 1_000n,
          limiter: CapacityLimitReason.balance,
        }),
      }),
    );

    expect(vault.maxWithdraw(110n)).toStrictEqual({
      value: 100n,
      limiter: CapacityLimitReason.balance,
    });
  });
});

describe('AccrualVaultV2.accrueInterest', () => {
  test.each([99n, 100n])(
    'behavior: without losses, preserves vault accounting at timestamp %s',
    (timestamp) => {
      const vault = accrualVaultV2();
      const result = vault.accrueInterest(timestamp);

      expect(result.vault).not.toBe(vault);
      expect(result.vault).toStrictEqual(vault);
      expect(vault.lastUpdate).toBe(100n);
      expect(result.performanceFeeShares).toBe(0n);
      expect(result.managementFeeShares).toBe(0n);
    },
  );

  test.each([99n])(
    'behavior: timestamp before lastUpdate preserves nested adapter instances',
    (timestamp) => {
      const position = accrualPosition({ supplyShares: 100n }, { lastUpdate: 105n });
      const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
        {
          ...adapterBaseInput(),
          marketParamsList: [position.market.params],
        },
        [position],
      );
      const liquidityPosition = accrualPosition({ supplyShares: 100n }, { lastUpdate: 105n });
      const liquidityAdapter = new AccrualVaultV2MorphoMarketV1Adapter(
        {
          ...adapterBaseInput(),
          marketParamsList: [liquidityPosition.market.params],
        },
        [liquidityPosition],
      );
      const vault = new AccrualVaultV2(vaultV2Input(), liquidityAdapter, [adapter], 100n, {});

      const { vault: accrued } = vault.accrueInterest(timestamp);

      expect(accrued).not.toBe(vault);
      expect(accrued.accrualAdapters[0]).toBe(adapter);
      expect(accrued.accrualLiquidityAdapter).toBe(liquidityAdapter);
      expect(adapter.positions[0]?.market.lastUpdate).toBe(105n);
      expect(liquidityAdapter.positions[0]?.market.lastUpdate).toBe(105n);
    },
  );

  test('behavior: realizes adapter losses at lastUpdate without minting fees', () => {
    const vault = accrualVaultV2(accrualAdapter({ realAssets: () => 400n }), {
      performanceFee: MathLib.WAD / 10n,
      managementFee: MathLib.WAD / 10n,
    });

    const {
      vault: accrued,
      performanceFeeShares,
      managementFeeShares,
    } = vault.accrueInterest(vault.lastUpdate);

    expect(accrued._totalAssets).toBe(500n);
    expect(accrued.totalSupply).toBe(vault.totalSupply);
    expect(accrued.lastUpdate).toBe(vault.lastUpdate);
    expect(performanceFeeShares).toBe(0n);
    expect(managementFeeShares).toBe(0n);
    expect(vault._totalAssets).toBe(1_000n);
  });

  test.each([0n, 100n])(
    'behavior: preserves a newer nested market with %s supply shares',
    (supplyShares) => {
      const m = market({
        params: marketParams({ irm: RECIPIENT }),
        rateAtTarget: undefined,
        lastUpdate: 102n,
      });
      const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
        {
          ...adapterBaseInput(),
          marketIds: [m.id],
          adaptiveCurveIrm: ADAPTER,
          supplyShares: { [m.id]: supplyShares },
        },
        [m],
      );
      const vault = accrualVaultV2(adapter, {
        performanceFee: 0n,
        managementFee: 0n,
      });
      const result = vault.accrueInterest(101n);

      expect(result.vault._totalAssets).toBe(vault.assetBalance + m.toSupplyAssets(supplyShares));
      expect(result.vault.lastUpdate).toBe(101n);
      expect(adapter.markets[0]).toBe(m);
      expect(m.lastUpdate).toBe(102n);
      expect(vault.lastUpdate).toBe(100n);
    },
  );

  test('accrues real assets and mints performance and management fee shares', () => {
    const vault = accrualVaultV2(accrualAdapter({ realAssets: () => 1_100n }), {
      maxRate: MathLib.WAD,
      managementFee: 10_000_000_000_000_000n,
    });
    const result = vault.accrueInterest(101n);

    expect(result.vault._totalAssets).toBe(1_200n);
    expect(result.performanceFeeShares).toBeGreaterThan(0n);
    expect(result.managementFeeShares).toBeGreaterThan(0n);
    expect(result.vault.totalSupply).toBe(
      1_000n + result.performanceFeeShares + result.managementFeeShares,
    );
    expect(result.vault.lastUpdate).toBe(101n);
  });

  test('accrual with no interest and no management fee does not mint fee shares', () => {
    const vault = accrualVaultV2(accrualAdapter({ realAssets: () => 100n }), {
      managementFee: 0n,
    });
    const result = vault.accrueInterest(101n);

    expect(result.vault._totalAssets).toBe(200n);
    expect(result.performanceFeeShares).toBe(0n);
    expect(result.managementFeeShares).toBe(0n);
    expect(result.vault.totalSupply).toBe(1_000n);
  });

  test('accrual with interest and no performance fee skips performance fee shares', () => {
    const vault = accrualVaultV2(accrualAdapter({ realAssets: () => 1_100n }), {
      maxRate: MathLib.WAD,
      performanceFee: 0n,
      managementFee: 0n,
    });
    const result = vault.accrueInterest(101n);

    expect(result.vault._totalAssets).toBe(1_200n);
    expect(result.performanceFeeShares).toBe(0n);
    expect(result.managementFeeShares).toBe(0n);
    expect(result.vault.totalSupply).toBe(1_000n);
  });

  test('does not accrue performance fees when the recipient cannot receive shares', () => {
    const vault = accrualVaultV2(accrualAdapter({ realAssets: () => 1_100n }), {
      maxRate: MathLib.WAD,
      managementFee: 500_000_000_000_000_000n,
      performanceFeeRecipientCanReceiveShares: false,
    });
    const result = vault.accrueInterest(101n);
    const expectedManagementFeeShares = MathLib.mulDivDown(600n, 1_100n, 601n);

    expect(result.performanceFeeShares).toBe(0n);
    expect(result.managementFeeShares).toBe(expectedManagementFeeShares);
    expect(result.vault.totalSupply).toBe(1_000n + result.managementFeeShares);
  });

  test('does not accrue management fees when the recipient cannot receive shares', () => {
    const vault = accrualVaultV2(accrualAdapter({ realAssets: () => 1_100n }), {
      maxRate: MathLib.WAD,
      managementFee: 500_000_000_000_000_000n,
      managementFeeRecipientCanReceiveShares: false,
    });
    const result = vault.accrueInterest(101n);
    const expectedPerformanceFeeShares = MathLib.mulDivDown(20n, 1_100n, 1_181n);

    expect(result.performanceFeeShares).toBe(expectedPerformanceFeeShares);
    expect(result.managementFeeShares).toBe(0n);
    expect(result.vault.totalSupply).toBe(1_000n + result.performanceFeeShares);
  });

  test.each([100n, 101n])(
    'behavior: accrues older nested markets and the liquidity adapter at timestamp %s',
    (timestamp) => {
      const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
        {
          ...adapterBaseInput(),
          marketParamsList: [new MarketParams(marketParams())],
        },
        [accrualPosition({ supplyShares: 3_000_001n }, { lastUpdate: 99n })],
      );
      const vault = accrualVaultV2(adapter);

      const { vault: accrued } = vault.accrueInterest(timestamp);

      expect(accrued.lastUpdate).toBe(timestamp);

      const accruedAdapter = accrued.accrualAdapters[0] as AccrualVaultV2MorphoMarketV1Adapter;
      const accruedLiquidity =
        accrued.accrualLiquidityAdapter as AccrualVaultV2MorphoMarketV1Adapter;
      expect(accruedAdapter).not.toBe(adapter);
      expect(accrued.accrualLiquidityAdapter).toBe(
        accrued.accrualAdapters.find((candidate) => candidate.address === accruedAdapter.address),
      );
      expect(accruedAdapter.positions[0]?.market.lastUpdate).toBe(timestamp);
      expect(accruedLiquidity.positions[0]?.market.lastUpdate).toBe(timestamp);
      expect(accruedAdapter.positions[0]?.supplyAssets).toBeGreaterThan(
        adapter.positions[0]!.supplyAssets,
      );
      const baseline = accrualVaultV2(
        accrualAdapter({ realAssets: () => adapter.realAssets(timestamp) }),
      ).accrueInterest(timestamp);
      expect(accrued._totalAssets).toBe(baseline.vault._totalAssets);
      expect(accrued.totalSupply).toBe(baseline.vault.totalSupply);
      expect(accrued.lastUpdate).toBe(baseline.vault.lastUpdate);

      // Accrual is non-mutating: the source adapter keeps its original state.
      expect(adapter.positions[0]?.market.lastUpdate).toBe(99n);
    },
  );

  test('behavior: matches the liquidity adapter case-insensitively by address', () => {
    const adapterAddress = '0xAbCdef0123456789012345678901234567890123' as typeof ADAPTER;
    const adapter = accrualAdapter({ address: adapterAddress });
    const liquidityAdapter = accrualAdapter({
      address: adapterAddress.toLowerCase() as typeof ADAPTER,
    });
    const vault = new AccrualVaultV2(vaultV2Input(), liquidityAdapter, [adapter], 100n, {});

    const { vault: accrued } = vault.accrueInterest(101n);

    expect(accrued.accrualLiquidityAdapter).toBe(
      accrued.accrualAdapters.find((candidate) => candidate.address === adapterAddress),
    );
  });

  test('behavior: accrues adapters without a liquidity adapter', () => {
    const adapter = accrualAdapter({ realAssets: () => 1_100n });
    const vault = new AccrualVaultV2(
      vaultV2Input({ liquidityAdapter: zeroAddress }),
      undefined,
      [adapter],
      100n,
      {},
    );

    const {
      vault: accrued,
      performanceFeeShares,
      managementFeeShares,
    } = vault.accrueInterest(101n);

    expect(accrued.accrualLiquidityAdapter).toBeUndefined();
    expect(accrued.accrualAdapters[0]).toBe(adapter);
    expect(accrued.lastUpdate).toBe(101n);
    expect(accrued._totalAssets).toBeGreaterThanOrEqual(vault._totalAssets);
    expect(performanceFeeShares).toBe(0n);
    expect(managementFeeShares).toBe(0n);
  });

  test('behavior: leaves adapters without accrueInterest at their pre-accrual state', () => {
    // An adapter built before the optional `accrueInterest` method existed.
    const legacyAdapter: IAccrualVaultV2Adapter = {
      ...vaultV2AdapterInput({ type: 'LegacyAdapter' }),
      realAssets: () => 1_100n,
      maxDeposit: (_data, assets) => ({
        value: BigInt(assets),
        limiter: CapacityLimitReason.balance,
      }),
      maxWithdraw: () => ({
        value: 500n,
        limiter: CapacityLimitReason.balance,
      }),
    };
    const vault = accrualVaultV2(legacyAdapter);

    const { vault: accrued } = vault.accrueInterest(101n);

    expect(accrued.lastUpdate).toBe(101n);
    expect(accrued.accrualAdapters[0]).toBe(legacyAdapter);
    expect(accrued.accrualLiquidityAdapter).toBe(legacyAdapter);
  });

  test.each([100n, 105n])(
    'behavior: preserves nested market accounting at or beyond the timestamp (%s)',
    (lastUpdate) => {
      const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
        {
          ...adapterBaseInput(),
          marketParamsList: [new MarketParams(marketParams())],
        },
        [
          accrualPosition(
            { supplyShares: 100n },
            {
              params: marketParams({ irm: RECIPIENT }),
              rateAtTarget: undefined,
              lastUpdate,
            },
          ),
        ],
      );
      const vault = accrualVaultV2(adapter);

      const { vault: accrued } = vault.accrueInterest(100n);

      expect(accrued.lastUpdate).toBe(100n);
      expect(accrued.accrualAdapters[0]).toStrictEqual(adapter);
      expect(accrued.accrualLiquidityAdapter).toBe(accrued.accrualAdapters[0]);
      expect(
        (accrued.accrualAdapters[0] as AccrualVaultV2MorphoMarketV1Adapter).positions[0]?.market
          .lastUpdate,
      ).toBe(lastUpdate);
      expect(adapter.positions[0]?.market.lastUpdate).toBe(lastUpdate);
    },
  );

  test('error: UnknownMarketAllocationError when advancing with a stale nested queue', () => {
    const staleAdapter = accrualAdapter({
      accrueInterest: () => {
        throw new UnknownMarketAllocationError(new MarketParams(marketParams()).id);
      },
    });
    const vault = accrualVaultV2(staleAdapter);

    expect(() => vault.accrueInterest(101n)).toThrow(UnknownMarketAllocationError);
  });

  test('behavior: leaves an unregistered liquidity adapter unchanged', () => {
    const registeredAdapter = accrualAdapter();
    const staleLiquidityAdapter = accrualAdapter({
      address: LIQUIDITY_ADAPTER,
      accrueInterest: () => {
        throw new UnknownMarketAllocationError(new MarketParams(marketParams()).id);
      },
    });
    const vault = accrualVaultV2(registeredAdapter);
    vault.accrualLiquidityAdapter = staleLiquidityAdapter;

    const { vault: accrued } = vault.accrueInterest(101n);

    expect(accrued.accrualLiquidityAdapter).toBe(staleLiquidityAdapter);
  });
});

describe('VaultV2Adapter', () => {
  test('constructor stores adapter fields', () => {
    const adapter = new TestVaultV2Adapter(vaultV2AdapterInput());

    expect(adapter.type).toBe('TestAdapter');
    expect(adapter.address).toBe(ADAPTER);
    expect(adapter.parentVault).toBe(vaultV2AdapterInput().parentVault);
    expect(adapter.skimRecipient).toBe(RECIPIENT);
  });
});

describe('VaultV2MorphoMarketV1Adapter', () => {
  test('static ids and instance ids are deterministic', () => {
    const params = new MarketParams(marketParams());
    const adapter = new VaultV2MorphoMarketV1Adapter({
      ...adapterBaseInput(),
      marketParamsList: [params],
    });

    expect(adapter.type).toBe('VaultV2MorphoMarketV1Adapter');
    expect(adapter.adapterId).toBe(VaultV2MorphoMarketV1Adapter.adapterCapId(adapter.address));
    expect(adapter.marketParamsList[0]).toBeInstanceOf(MarketParams);
    expect(adapter.ids(params)).toStrictEqual([
      adapter.adapterId,
      VaultV2MorphoMarketV1Adapter.collateralCapId(params.collateralToken),
      VaultV2MorphoMarketV1Adapter.adapterMarketCapId(adapter.address, params),
    ]);
  });

  test('behavior: factory is kept through the accrual adapter and accrueInterest', () => {
    const position = accrualPosition({ supplyShares: 100n });
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      {
        ...adapterBaseInput(),
        marketParamsList: [position.market.params],
        factory: MARKET_V1_ADAPTER_FACTORY,
      },
      [position],
    );

    expect(new VaultV2MorphoMarketV1Adapter(adapter).factory).toBe(MARKET_V1_ADAPTER_FACTORY);
    expect(adapter.factory).toBe(MARKET_V1_ADAPTER_FACTORY);
    expect(adapter.accrueInterest(position.market.lastUpdate + 1n).factory).toBe(
      MARKET_V1_ADAPTER_FACTORY,
    );
  });

  test('behavior: an adapter built without a factory has no factory field', () => {
    const adapter = new VaultV2MorphoMarketV1Adapter({
      ...adapterBaseInput(),
      marketParamsList: [marketParams()],
    });

    expect(adapter.factory).toBeUndefined();
    expect(Object.hasOwn(adapter, 'factory')).toBe(false);
  });
});

describe('AccrualVaultV2MorphoMarketV1Adapter', () => {
  test('realAssets sums accrued position supply assets', () => {
    const position = accrualPosition({ supplyShares: 100n });
    const zeroUnsupported = accrualPosition(
      { supplyShares: 0n },
      { params: marketParams({ irm: RECIPIENT }), rateAtTarget: undefined },
    );
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      { ...adapterBaseInput(), marketParamsList: [position.market.params] },
      [position, zeroUnsupported],
    );

    const timestamp = position.market.lastUpdate + 1n;
    expect(adapter.realAssets(timestamp)).toBe(position.accrueInterest(timestamp).supplyAssets);
  });

  test('maxDeposit is limited by balance', () => {
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      { ...adapterBaseInput(), marketParamsList: [marketParams()] },
      [],
    );

    expect(adapter.maxDeposit(EMPTY_HEX, 123n)).toStrictEqual({
      value: 123n,
      limiter: CapacityLimitReason.balance,
    });
  });

  test('maxWithdraw returns the matching position capacity or zero', () => {
    const position = accrualPosition({ supplyShares: 100n });
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      { ...adapterBaseInput(), marketParamsList: [position.market.params] },
      [position],
    );
    const data = encodeAbiParameters([marketParamsAbi], [position.market.params]);
    const missingData = encodeAbiParameters(
      [marketParamsAbi],
      [new MarketParams(marketParams({ collateralToken: RECIPIENT }))],
    );

    expect(adapter.maxWithdraw(data).value).toBe(position.withdrawCapacityLimit.value);
    expect(adapter.maxWithdraw(missingData)).toStrictEqual({
      value: 0n,
      limiter: CapacityLimitReason.position,
    });
  });

  test('accrueInterest accrues underlying positions and preserves realAssets', () => {
    const position = accrualPosition({ supplyShares: 100n });
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      { ...adapterBaseInput(), marketParamsList: [position.market.params] },
      [position],
    );

    const accrued = adapter.accrueInterest(101n);

    expect(accrued).not.toBe(adapter);
    expect(accrued.positions[0]?.market.lastUpdate).toBe(101n);
    expect(adapter.positions[0]?.market.lastUpdate).toBe(100n);
    expect(accrued.realAssets(101n)).toBe(adapter.realAssets(101n));
  });

  test('error: UnsupportedMarketIrmError', () => {
    const position = accrualPosition(
      { supplyShares: 100n },
      {
        params: marketParams({ irm: RECIPIENT }),
        rateAtTarget: undefined,
        totalBorrowAssets: 1n,
        totalBorrowShares: 1n,
      },
    );
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      { ...adapterBaseInput(), marketParamsList: [position.market.params] },
      [position],
    );

    expect(() => adapter.accrueInterest(position.market.lastUpdate + 1n)).toThrow(
      UnsupportedMarketIrmError,
    );
  });

  test('accrueInterest keeps zero-share positions unchanged', () => {
    const position = accrualPosition(
      { supplyShares: 0n },
      { params: marketParams({ irm: RECIPIENT }), rateAtTarget: undefined },
    );
    const adapter = new AccrualVaultV2MorphoMarketV1Adapter(
      { ...adapterBaseInput(), marketParamsList: [position.market.params] },
      [position],
    );

    const accrued = adapter.accrueInterest(position.market.lastUpdate + 1n);

    expect(accrued).not.toBe(adapter);
    expect(accrued.positions[0]).toBe(position);
  });
});

describe('VaultV2MorphoMarketV1AdapterV2', () => {
  test('constructor stores market ids and supply shares', () => {
    const m = market();
    const adapter = new VaultV2MorphoMarketV1AdapterV2({
      ...adapterBaseInput(),
      marketIds: [m.id],
      adaptiveCurveIrm: ADAPTER,
      supplyShares: { [m.id]: 123n },
    });

    expect(adapter.type).toBe('VaultV2MorphoMarketV1AdapterV2');
    expect(adapter.adapterId).toBe(VaultV2MorphoMarketV1AdapterV2.adapterCapId(adapter.address));
    expect(adapter.marketIds).toStrictEqual([m.id]);
    expect(adapter.adaptiveCurveIrm).toBe(ADAPTER);
    expect(adapter.supplyShares[m.id]).toBe(123n);
    expect(adapter.ids(m.params)).toStrictEqual([
      adapter.adapterId,
      VaultV2MorphoMarketV1AdapterV2.collateralCapId(m.params.collateralToken),
      VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(adapter.address, m.params),
    ]);
  });
});

describe('AccrualVaultV2MorphoMarketV1AdapterV2', () => {
  test('realAssets sums market supply assets', () => {
    const m = market();
    const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
      {
        ...adapterBaseInput(),
        marketIds: [m.id],
        adaptiveCurveIrm: ADAPTER,
        supplyShares: { [m.id]: 100n },
      },
      [m],
    );

    expect(adapter.realAssets()).toBe(m.toSupplyAssets(100n));
  });

  test('realAssets treats missing supply shares as zero', () => {
    const m = market({
      params: marketParams({ irm: RECIPIENT }),
      rateAtTarget: undefined,
    });
    const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
      {
        ...adapterBaseInput(),
        marketIds: [m.id],
        adaptiveCurveIrm: ADAPTER,
        supplyShares: {},
      },
      [m],
    );

    expect(adapter.realAssets(m.lastUpdate + 1n)).toBe(0n);
  });

  test('maxDeposit is limited by balance', () => {
    const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
      {
        ...adapterBaseInput(),
        marketIds: [],
        adaptiveCurveIrm: ADAPTER,
        supplyShares: {},
      },
      [],
    );

    expect(adapter.maxDeposit(EMPTY_HEX, '123')).toStrictEqual({
      value: 123n,
      limiter: CapacityLimitReason.balance,
    });
  });

  test('maxWithdraw returns the matching market capacity or zero', () => {
    const m = market();
    const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
      {
        ...adapterBaseInput(),
        marketIds: [m.id],
        adaptiveCurveIrm: ADAPTER,
        supplyShares: { [m.id]: 100n },
      },
      [m],
    );
    const data = encodeAbiParameters([marketParamsAbi], [m.params]);
    const missingData = encodeAbiParameters(
      [marketParamsAbi],
      [new MarketParams(marketParams({ collateralToken: RECIPIENT }))],
    );

    expect(adapter.maxWithdraw(data).value).toBe(
      m.getWithdrawCapacityLimit({ supplyShares: 100n }).value,
    );
    expect(adapter.maxWithdraw(missingData)).toStrictEqual({
      value: 0n,
      limiter: CapacityLimitReason.position,
    });
  });

  test('maxWithdraw treats missing supply shares on a known market as zero', () => {
    const m = market();
    const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
      {
        ...adapterBaseInput(),
        marketIds: [m.id],
        adaptiveCurveIrm: ADAPTER,
        supplyShares: {},
      },
      [m],
    );
    const data = encodeAbiParameters([marketParamsAbi], [m.params]);

    expect(adapter.maxWithdraw(data)).toStrictEqual({
      value: 0n,
      limiter: CapacityLimitReason.position,
    });
  });

  test('accrueInterest accrues underlying markets and preserves realAssets', () => {
    const m = market();
    const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
      {
        ...adapterBaseInput(),
        marketIds: [m.id],
        adaptiveCurveIrm: ADAPTER,
        supplyShares: { [m.id]: 100n },
      },
      [m],
    );

    const accrued = adapter.accrueInterest(101n);

    expect(accrued).not.toBe(adapter);
    expect(accrued.markets[0]?.lastUpdate).toBe(101n);
    expect(adapter.markets[0]?.lastUpdate).toBe(100n);
    expect(accrued.realAssets(101n)).toBe(adapter.realAssets(101n));
  });

  test('accrueInterest keeps zero-share markets unchanged', () => {
    const m = market({
      params: marketParams({ irm: RECIPIENT }),
      rateAtTarget: undefined,
    });
    const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
      {
        ...adapterBaseInput(),
        marketIds: [m.id],
        adaptiveCurveIrm: ADAPTER,
        supplyShares: { [m.id]: 0n },
      },
      [m],
    );

    const accrued = adapter.accrueInterest(m.lastUpdate + 1n);

    expect(accrued).not.toBe(adapter);
    expect(accrued.markets[0]).toBe(m);
  });
});

describe('VaultV2MorphoVaultV1Adapter', () => {
  test('constructor and ids store the Morpho Vault V1 target', () => {
    const adapter = new VaultV2MorphoVaultV1Adapter({
      ...adapterBaseInput(),
      morphoVaultV1: RECIPIENT,
    });

    expect(adapter.type).toBe('VaultV2MorphoVaultV1Adapter');
    expect(adapter.adapterId).toBe(VaultV2MorphoVaultV1Adapter.adapterCapId(adapter.address));
    expect(adapter.morphoVaultV1).toBe(RECIPIENT);
    expect(adapter.ids()).toStrictEqual([adapter.adapterId]);
  });
});

describe('AccrualVaultV2MorphoVaultV1Adapter', () => {
  test('delegates asset, deposit and withdraw calculations to the V1 vault', () => {
    const accrualVaultV1 = {
      accrueInterest: (timestamp?: bigint) => ({
        toAssets: (shares: bigint) => shares + (timestamp ?? 0n),
      }),
      maxDeposit: (assets: bigint) => ({
        value: assets - 1n,
        limiter: CapacityLimitReason.balance,
      }),
      maxWithdraw: (shares: bigint) => ({
        value: shares - 2n,
        limiter: CapacityLimitReason.liquidity,
      }),
    } as AccrualVault;
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      { ...adapterBaseInput(), morphoVaultV1: RECIPIENT },
      accrualVaultV1,
      10n,
    );

    expect(adapter.realAssets(5n)).toBe(15n);
    expect(
      new AccrualVaultV2MorphoVaultV1Adapter(
        { ...adapterBaseInput(), morphoVaultV1: RECIPIENT },
        accrualVaultV1,
        0n,
      ).realAssets(5n),
    ).toBe(0n);
    expect(adapter.maxDeposit(EMPTY_HEX, 10n)).toStrictEqual({
      value: 9n,
      limiter: CapacityLimitReason.balance,
    });
    expect(adapter.maxWithdraw(EMPTY_HEX)).toStrictEqual({
      value: 8n,
      limiter: CapacityLimitReason.liquidity,
    });
  });

  test("accrueInterest delegates to the underlying V1 vault's accrueInterest", () => {
    const accruedVaultV1 = {
      toAssets: (shares: bigint) => shares,
    } as AccrualVault;
    let accruedAt: bigint | undefined;
    const accrualVaultV1 = {
      accrueInterest: (timestamp?: bigint) => {
        accruedAt = timestamp;
        return accruedVaultV1;
      },
    } as AccrualVault;
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      { ...adapterBaseInput(), morphoVaultV1: RECIPIENT },
      accrualVaultV1,
      10n,
    );

    const accrued = adapter.accrueInterest(5n);

    expect(accrued).not.toBe(adapter);
    expect(accruedAt).toBe(5n);
    expect(accrued.accrualVaultV1).toBe(accruedVaultV1);
    expect(accrued.shares).toBe(10n);
  });

  test('error: UnknownMarketAllocationError', () => {
    const position = accrualPosition({ supplyShares: 100n });
    const accrualVaultV1 = new AccrualVault(vaultInput(), []);
    accrualVaultV1.withdrawQueue = [position.marketId];
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...adapterBaseInput(),
        morphoVaultV1: RECIPIENT,
        parentAllocation: 1n,
      },
      accrualVaultV1,
      100n,
    );

    expect(() => adapter.accrueInterest(position.market.lastUpdate + 1n)).toThrow(
      UnknownMarketAllocationError,
    );
  });

  test('accrueInterest leaves a zero-allocation adapter untouched', () => {
    // A zero-allocation adapter contributes no assets, so accrueInterest must
    // not inspect its nested vault — matching `realAssets`, which short-circuits
    // to 0n — and must never throw for its economically inactive markets.
    const accrualVaultV1 = {
      accrueInterest: () => {
        throw new Error('nested vault must not be accrued');
      },
    } as unknown as AccrualVault;
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      { ...adapterBaseInput(), morphoVaultV1: RECIPIENT, parentAllocation: 0n },
      accrualVaultV1,
      10n,
    );

    expect(adapter.accrueInterest(5n)).toBe(adapter);
  });

  test('accrueInterest leaves a zero-share adapter untouched', () => {
    const accrualVaultV1 = {
      accrueInterest: () => {
        throw new Error('nested vault must not be accrued');
      },
    } as unknown as AccrualVault;
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      { ...adapterBaseInput(), morphoVaultV1: RECIPIENT, parentAllocation: 1n },
      accrualVaultV1,
      0n,
    );

    expect(adapter.accrueInterest(5n)).toBe(adapter);
  });

  test('ignores residual shares when the parent allocation is zero', () => {
    const adapter = new AccrualVaultV2MorphoVaultV1Adapter(
      {
        ...adapterBaseInput(),
        morphoVaultV1: RECIPIENT,
        parentAllocation: 0n,
      },
      {} as AccrualVault,
      10n,
    );

    expect(adapter.realAssets()).toBe(0n);
    expect(adapter.maxWithdraw(EMPTY_HEX)).toStrictEqual({
      value: 0n,
      limiter: CapacityLimitReason.position,
    });
  });
});
