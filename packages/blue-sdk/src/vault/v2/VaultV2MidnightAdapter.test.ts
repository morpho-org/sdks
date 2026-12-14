import { encodeAbiParameters, keccak256 } from 'viem';
import { describe, expect, test } from 'vitest';

import { VaultV2Errors } from '../../errors.js';
import { MathLib } from '../../math/index.js';
import { CapacityLimitReason } from '../../utils.js';
import {
  type IVaultV2MidnightAdapterInput,
  VaultV2MidnightAdapter,
} from './VaultV2MidnightAdapter.js';
import {
  type IVaultV2MidnightAdapterMarket,
  type IVaultV2MidnightAdapterMarketData,
  type IVaultV2MidnightAdapterMarketDataInput,
  type VaultV2MidnightAdapterMarketData,
  VaultV2MidnightAdapterUtils,
} from './VaultV2MidnightAdapterUtils.js';

const ADDRESS = '0x0000000000000000000000000000000000000001' as const;
const OTHER = '0x0000000000000000000000000000000000000002' as const;
const ASSET = '0x0000000000000000000000000000000000000003' as const;
const MIDNIGHT = '0x0000000000000000000000000000000000000004' as const;

function adapterInput(
  overrides: Partial<IVaultV2MidnightAdapterInput> = {},
): IVaultV2MidnightAdapterInput {
  return {
    address: ADDRESS,
    parentVault: OTHER,
    asset: ADDRESS,
    skimRecipient: OTHER,
    midnight: OTHER,
    marketIds: [],
    marketData: {},
    durations: [3600n, 7200n],
    durationAllocations: [0n, 0n],
    maxTtm: 86_400n,
    minNetBuyRate: 0n,
    maxNetSellRate: 0n,
    shortfallAllowance: 0n,
    enterGateFactory: '0x0000000000000000000000000000000000000000',
    ...overrides,
  };
}

function taggedHash({
  tag,
  types,
  values,
}: {
  readonly tag: string;
  readonly types: readonly { type: string; components?: readonly unknown[] }[];
  readonly values: readonly unknown[];
}) {
  return keccak256(encodeAbiParameters([{ type: 'string' }, ...types], [tag, ...values] as never));
}

describe('VaultV2MidnightAdapter', () => {
  test('normalizes state and computes the shared adapter id', () => {
    const adapter = new VaultV2MidnightAdapter(
      adapterInput({
        marketIds: [OTHER],
        marketData: {
          [OTHER]: {
            netCredit: '10',
            netRate: 2,
            maturity: 100,
            index: 0,
            forceSellable: true,
            forceRemoved: true,
            minNetForceSellPrice: '990000000000000000',
          },
        },
        durations: ['3600'],
        durationAllocations: ['10'],
        asset: ASSET,
        midnight: MIDNIGHT,
        maxTtm: '86400',
        minNetBuyRate: 7,
        maxNetSellRate: '8',
        shortfallAllowance: 9n,
        maxMarkets: '250',
        enterGateFactory: ADDRESS,
      }),
    );

    expect(adapter.type).toBe('VaultV2MidnightAdapter');
    expect(adapter.adapterId).toBe(
      taggedHash({
        tag: 'this',
        types: [{ type: 'address' }],
        values: [ADDRESS],
      }),
    );
    expect(adapter.marketData[OTHER]).toStrictEqual({
      netCredit: 10n,
      netRate: 2n,
      maturity: 100n,
      index: 0n,
      forceSellable: true,
      forceRemoved: true,
      minForceSellPrice: 990_000_000_000_000_000n,
    });
    expect(adapter.marketData[OTHER]?.minNetForceSellPrice).toBe(990_000_000_000_000_000n);
    expect(adapter.durations).toStrictEqual([3600n]);
    expect(adapter.durationAllocations).toStrictEqual([10n]);
    expect(adapter.maxTtm).toBe(86_400n);
    expect(adapter.minNetBuyRate).toBe(7n);
    expect(adapter.maxNetSellRate).toBe(8n);
    expect(adapter.shortfallAllowance).toBe(9n);
    expect(adapter.maxMarkets).toBe(250n);
    expect(adapter.enterGateFactory).toBe(ADDRESS);
    expect(adapter.asset).toBe(ASSET);
    expect(adapter.midnight).toBe(MIDNIGHT);
  });

  test('behavior: leaves maxMarkets undefined when the snapshot omits it', () => {
    expect(new VaultV2MidnightAdapter(adapterInput()).maxMarkets).toBeUndefined();
  });

  test('behavior: accepts the deprecated minForceSellPrice input', () => {
    const marketData = {
      netCredit: 1n,
      netRate: 0n,
      maturity: 100n,
      index: 0n,
      forceSellable: false,
      forceRemoved: false,
    };
    const adapter = new VaultV2MidnightAdapter(
      adapterInput({
        marketIds: [OTHER, ASSET],
        marketData: {
          [OTHER]: { ...marketData, minForceSellPrice: 7n },
          [ASSET]: { ...marketData, index: 1n, minForceSellPrice: 7n, minNetForceSellPrice: 8n },
        },
      }),
    );

    expect(adapter.marketData[OTHER]?.minNetForceSellPrice).toBe(7n);
    expect(adapter.marketData[OTHER]?.minForceSellPrice).toBe(7n);
    expect(adapter.marketData[ASSET]?.minNetForceSellPrice).toBe(8n);
    expect(adapter.marketData[ASSET]?.minForceSellPrice).toBe(8n);
  });

  test('behavior: keeps market data typed for earlier releases assignable', () => {
    const legacyInput: IVaultV2MidnightAdapterMarketData = {
      netCredit: 1n,
      netRate: 0n,
      maturity: 100n,
      index: 0n,
      forceSellable: false,
      forceRemoved: false,
      minForceSellPrice: 7n,
    };
    const legacyNormalized: VaultV2MidnightAdapterMarketData = {
      netCredit: 1n,
      netRate: 0n,
      maturity: 100n,
      index: 0n,
      forceSellable: false,
      forceRemoved: false,
      minForceSellPrice: 7n,
    };
    const legacyPrice: bigint = BigInt(legacyInput.minForceSellPrice);
    const adapter = new VaultV2MidnightAdapter(
      adapterInput({ marketIds: [OTHER], marketData: { [OTHER]: legacyInput } }),
    );
    const normalized: VaultV2MidnightAdapterMarketData | undefined = adapter.marketData[OTHER];

    expect(normalized).toStrictEqual(legacyNormalized);
    expect(adapter.marketData[OTHER]?.minNetForceSellPrice).toBe(legacyPrice);
  });

  test('behavior: a copied row takes the override of either price name', () => {
    const adapter = new VaultV2MidnightAdapter(
      adapterInput({
        marketIds: [OTHER],
        marketData: {
          [OTHER]: {
            netCredit: 1n,
            netRate: 0n,
            maturity: 100n,
            index: 0n,
            forceSellable: false,
            forceRemoved: false,
            minNetForceSellPrice: 7n,
          },
        },
      }),
    );
    const row = adapter.marketData[OTHER];
    if (row === undefined) throw new Error('Expected market data');
    const copy: VaultV2MidnightAdapterMarketData = { ...row };
    expect(copy.minNetForceSellPrice ?? copy.minForceSellPrice).toBe(7n);
    expect(copy.minNetForceSellPrice).toBeUndefined();

    for (const override of [{ minForceSellPrice: 9n }, { minNetForceSellPrice: 9n }]) {
      const rebuilt = new VaultV2MidnightAdapter(
        adapterInput({ marketIds: [OTHER], marketData: { [OTHER]: { ...row, ...override } } }),
      );

      expect(rebuilt.marketData[OTHER]?.minNetForceSellPrice).toBe(9n);
      expect(rebuilt.marketData[OTHER]?.minForceSellPrice).toBe(9n);
    }
  });

  test('error: VaultV2Errors.MissingMidnightMinNetForceSellPrice', () => {
    expect(
      () =>
        new VaultV2MidnightAdapter(
          adapterInput({
            marketIds: [OTHER],
            marketData: {
              [OTHER]: {
                netCredit: 1n,
                netRate: 0n,
                maturity: 100n,
                index: 0n,
                forceSellable: false,
                forceRemoved: false,
              } as unknown as IVaultV2MidnightAdapterMarketDataInput,
            },
          }),
        ),
    ).toThrow(VaultV2Errors.MissingMidnightMinNetForceSellPrice);
  });

  test.each([ADDRESS, '0x0000000000000000000000000000000000000000'] as const)(
    'matches current contract family cap-id encoding for enterGate %s',
    (enterGate) => {
      const collateral = {
        token: ADDRESS,
        lltv: 860_000_000_000_000_000n,
        liquidationCursor: 800_000_000_000_000_000n,
        oracle: OTHER,
      };
      const market: IVaultV2MidnightAdapterMarket = {
        collateralParams: [collateral],
        maturity: 100n,
        rcfThreshold: 42n,
        enterGate,
        liquidatorGate: OTHER,
      };
      const adapter = new VaultV2MidnightAdapter(adapterInput());
      const tuple = {
        type: 'tuple',
        components: [
          { name: 'token', type: 'address' },
          { name: 'lltv', type: 'uint256' },
          { name: 'liquidationCursor', type: 'uint256' },
          { name: 'oracle', type: 'address' },
        ],
      } as const;

      expect(VaultV2MidnightAdapter.collateralTokenCapId(ADDRESS)).toBe(
        taggedHash({
          tag: 'collateralToken',
          types: [{ type: 'address' }],
          values: [ADDRESS],
        }),
      );
      expect(VaultV2MidnightAdapter.familyCapId(market)).toBe(
        taggedHash({
          tag: 'collateralParams/rcfThreshold/liquidatorGate/enterGate',
          types: [
            { type: 'tuple[]', components: tuple.components },
            { type: 'uint256' },
            { type: 'address' },
            { type: 'address' },
          ],
          values: [[collateral], 42n, OTHER, enterGate],
        }),
      );
      expect(VaultV2MidnightAdapter.durationCapId(ADDRESS, 3600n)).toBe(
        taggedHash({
          tag: 'this/duration',
          types: [{ type: 'address' }, { type: 'uint256' }],
          values: [ADDRESS, 3600n],
        }),
      );
      expect(adapter.ids(market)).toStrictEqual([
        adapter.adapterId,
        VaultV2MidnightAdapter.familyCapId(market),
        VaultV2MidnightAdapter.collateralTokenCapId(ADDRESS),
      ]);
    },
  );

  test('computes duration allocations as suffix totals', () => {
    const marketData = {
      [ADDRESS]: {
        netCredit: 10n,
        netRate: 0n,
        maturity: 7_000n,
        index: 0n,
        forceSellable: false,
        forceRemoved: false,
        minNetForceSellPrice: 0n,
      },
      [OTHER]: {
        netCredit: 20n,
        netRate: 0n,
        maturity: 4_000n,
        index: 1n,
        forceSellable: true,
        forceRemoved: false,
        minNetForceSellPrice: 0n,
      },
    };

    expect(
      VaultV2MidnightAdapterUtils.durationAllocations({
        marketData,
        durations: [3_000n, 5_000n, 8_000n],
        length: 3,
        timestamp: 1_000n,
      }),
    ).toStrictEqual([30n, 10n, 0n]);
  });

  test('computes duration headroom from absolute and relative caps', () => {
    const result = VaultV2MidnightAdapterUtils.durationHeadroom({
      allocation: 60n,
      absoluteCap: 100n,
      relativeCap: MathLib.WAD / 2n,
      firstTotalAssets: 200n,
    });

    expect(result).toStrictEqual({
      value: 40n,
      limiter: CapacityLimitReason.vaultV2_absoluteCap,
    });
  });

  test('supports the maximum number of markets', () => {
    const marketIds = Array.from(
      { length: 250 },
      (_, index) => `0x${index.toString(16).padStart(64, '0')}` as `0x${string}`,
    );
    const marketData = Object.fromEntries(
      marketIds.map((id, index) => [
        id,
        {
          netCredit: index,
          netRate: 0n,
          maturity: 1n,
          index,
          forceSellable: index % 2 === 0,
          forceRemoved: false,
          minNetForceSellPrice: 0n,
        },
      ]),
    );
    const adapter = new VaultV2MidnightAdapter(adapterInput({ marketIds, marketData }));

    expect(adapter.marketIds).toHaveLength(250);
    expect(Object.keys(adapter.marketData)).toHaveLength(250);
  });
});
