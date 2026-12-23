import {
  AccrualPosition,
  AccrualVault,
  AccrualVaultV2,
  AccrualVaultV2MorphoMarketV1Adapter,
  AccrualVaultV2MorphoMarketV1AdapterV2,
  getChainAddress,
  Market,
  MarketParams,
  marketParamsAbi,
  VaultV2MorphoMarketV1Adapter,
  VaultV2MorphoMarketV1AdapterV2,
} from '@morpho-org/blue-sdk';
import { Time, ZERO_ADDRESS } from '@morpho-org/morpho-ts';
import { type Address, encodeAbiParameters, type Hex } from 'viem';
import { mainnet } from 'viem/chains';

import { MIN_DEAD_SHARES, MIN_VAULT_V2_DEAD_ASSETS } from '../../src/index.js';

export const IN_KIND_VAULT = '0x0000000000000000000000000000000000001001' as const;
export const IN_KIND_ADAPTER = '0x0000000000000000000000000000000000001002' as const;
export const IN_KIND_ASSET = '0x0000000000000000000000000000000000001003' as const;
export const IN_KIND_USER = '0x0000000000000000000000000000000000001004' as const;
export const IN_KIND_BUNDLER = getChainAddress(mainnet.id, 'bundles.vaultExitBundlesV1');

export const inKindMarketParams = new MarketParams({
  loanToken: IN_KIND_ASSET,
  collateralToken: '0x0000000000000000000000000000000000001006',
  oracle: '0x0000000000000000000000000000000000001007',
  irm: '0x0000000000000000000000000000000000001008',
  lltv: 860_000_000_000_000_000n,
});

export const secondInKindMarketParams = new MarketParams({
  loanToken: IN_KIND_ASSET,
  collateralToken: '0x0000000000000000000000000000000000001009',
  oracle: '0x0000000000000000000000000000000000001010',
  irm: '0x0000000000000000000000000000000000001011',
  lltv: 860_000_000_000_000_000n,
});

const snapshotTimestamp = () => Time.timestamp();

export const inKindVaultV1Data = (params?: {
  /** Supply shares each market holds at `DEAD_ADDRESS`. Defaults to `MIN_DEAD_SHARES`. */
  readonly deadSupplyShares?: bigint;
  readonly deadShares?: bigint;
  readonly address?: Address;
  readonly supplyShares?: bigint;
  readonly enabled?: boolean;
  readonly additionalMarket?: boolean;
  readonly fee?: bigint;
  readonly lastTotalAssets?: bigint;
  readonly lostAssets?: bigint;
  /** Vault share supply. Defaults to the vault's total assets for a 1:1 share price. */
  readonly totalSupply?: bigint;
  /** Snapshot time of the first market. Defaults to now. */
  readonly lastUpdate?: bigint;
  /** Drops the first market's IRM rate data, as for an IRM other than AdaptiveCurve. */
  readonly withoutRateData?: boolean;
}) => {
  const market = new Market({
    params: inKindMarketParams,
    totalSupplyAssets: 1_000n,
    totalBorrowAssets: 900n,
    totalSupplyShares: 1_000_000_000n,
    totalBorrowShares: 900n,
    lastUpdate: params?.lastUpdate ?? snapshotTimestamp(),
    fee: 0n,
    deadSupplyShares: params?.deadSupplyShares ?? MIN_DEAD_SHARES,
    ...(params?.withoutRateData !== true && { rateAtTarget: 0n }),
  });
  const secondMarket = new Market({
    params: secondInKindMarketParams,
    totalSupplyAssets: 500n,
    totalBorrowAssets: 450n,
    totalSupplyShares: 500_000_000n,
    totalBorrowShares: 450n,
    lastUpdate: snapshotTimestamp(),
    fee: 0n,
    deadSupplyShares: params?.deadSupplyShares ?? MIN_DEAD_SHARES,
    rateAtTarget: 0n,
  });
  const markets = params?.additionalMarket ? [market, secondMarket] : [market];
  const totalAssets = params?.additionalMarket ? 1_500n : 1_000n;
  return new AccrualVault(
    {
      address: params?.address ?? IN_KIND_VAULT,
      name: 'In Kind V1',
      symbol: 'ikV1',
      asset: IN_KIND_ASSET,
      decimalsOffset: 0n,
      curator: IN_KIND_USER,
      owner: IN_KIND_USER,
      guardian: IN_KIND_USER,
      fee: params?.fee ?? 0n,
      feeRecipient: IN_KIND_USER,
      skimRecipient: IN_KIND_USER,
      pendingTimelock: { value: 0n, validAt: 0n },
      pendingGuardian: { value: IN_KIND_USER, validAt: 0n },
      pendingOwner: IN_KIND_USER,
      timelock: 0n,
      supplyQueue: markets.map(({ id }) => id),
      totalSupply: params?.totalSupply ?? totalAssets,
      lastTotalAssets: params?.lastTotalAssets ?? totalAssets,
      lostAssets: params?.lostAssets,
      deadShares: params?.deadShares ?? MIN_DEAD_SHARES,
    },
    [
      {
        config: {
          vault: params?.address ?? IN_KIND_VAULT,
          marketId: market.id,
          cap: 2_000n,
          pendingCap: { value: 0n, validAt: 0n },
          removableAt: 0n,
          enabled: params?.enabled ?? true,
        },
        position: new AccrualPosition(
          {
            user: params?.address ?? IN_KIND_VAULT,
            supplyShares: params?.supplyShares ?? 1_000_000_000n,
            borrowShares: 0n,
            collateral: 0n,
          },
          market,
        ),
      },
      ...(params?.additionalMarket
        ? [
            {
              config: {
                vault: params?.address ?? IN_KIND_VAULT,
                marketId: secondMarket.id,
                cap: 2_000n,
                pendingCap: { value: 0n, validAt: 0n },
                removableAt: 0n,
                enabled: true,
              },
              position: new AccrualPosition(
                {
                  user: params?.address ?? IN_KIND_VAULT,
                  supplyShares: 500_000_000n,
                  borrowShares: 0n,
                  collateral: 0n,
                },
                secondMarket,
              ),
            },
          ]
        : []),
    ],
  );
};

/** Foreign liquidity adapter used to exercise the unresolvable-liquidity-adapter rejection. */
export const IN_KIND_FOREIGN_ADAPTER = '0x0000000000000000000000000000000000001005' as const;

export const inKindVaultV2Data = (params?: {
  /** Supply shares each market holds at `DEAD_ADDRESS`. Defaults to `MIN_DEAD_SHARES`. */
  readonly deadSupplyShares?: bigint;
  readonly deadShares?: bigint;
  readonly address?: Address;
  readonly supplyShares?: bigint;
  readonly penalty?: bigint;
  readonly assetBalance?: bigint;
  readonly totalAssets?: bigint;
  /**
   * Vault share supply. Defaults to `totalAssets` for a ~1:1 share price; raise it so each
   * withdraw leg's `toShares(_, "Up")` rounds up independently.
   */
  readonly totalSupply?: bigint;
  /** Vault V2 virtual shares, `10 ** max(0, 18 - asset decimals)` onchain. Defaults to `1n`. */
  readonly virtualShares?: bigint;
  readonly marketTotalAssets?: bigint;
  readonly marketTotalBorrowAssets?: bigint;
  readonly marketTotalSupplyShares?: bigint;
  readonly secondMarketTotalBorrowAssets?: bigint;
  readonly rateAtTarget?: bigint;
  readonly maxRate?: bigint;
  readonly performanceFee?: bigint;
  readonly managementFee?: bigint;
  readonly feeRecipient?: Address;
  readonly performanceFeeRecipient?: Address;
  readonly managementFeeRecipient?: Address;
  readonly adapters?: 'single' | 'empty' | 'legacy';
  readonly additionalMarket?: boolean;
  /**
   * Liquidity routing: `"none"` leaves it unset, `"sole"` routes through the vault's own adapter
   * and first market, `"foreign"` points at an unrelated adapter, `"undecodable"` keeps the sole
   * adapter but stores `liquidityData` the contract cannot ABI-decode as `MarketParams`.
   */
  readonly liquidityAdapter?: 'none' | 'sole' | 'foreign' | 'undecodable';
  /** Market the `"sole"` liquidity adapter routes through. Defaults to the first market. */
  readonly liquidityMarket?: 'first' | 'second';
}) => {
  const address = params?.address ?? IN_KIND_VAULT;
  const marketTotalAssets = params?.marketTotalAssets ?? 1_000n;
  const marketTotalSupplyShares = params?.marketTotalSupplyShares ?? 1_000_000_000n;
  const market = new Market({
    params: inKindMarketParams,
    totalSupplyAssets: marketTotalAssets,
    totalBorrowAssets: params?.marketTotalBorrowAssets ?? (marketTotalAssets * 9n) / 10n,
    totalSupplyShares: marketTotalSupplyShares,
    totalBorrowShares: 900n,
    lastUpdate: snapshotTimestamp(),
    fee: 0n,
    deadSupplyShares: params?.deadSupplyShares ?? MIN_DEAD_SHARES,
    rateAtTarget: params?.rateAtTarget ?? 0n,
  });
  const secondMarket = new Market({
    params: secondInKindMarketParams,
    totalSupplyAssets: 500n,
    totalBorrowAssets: params?.secondMarketTotalBorrowAssets ?? 450n,
    totalSupplyShares: 500_000_000n,
    totalBorrowShares: 450n,
    lastUpdate: snapshotTimestamp(),
    fee: 0n,
    deadSupplyShares: params?.deadSupplyShares ?? MIN_DEAD_SHARES,
    rateAtTarget: 0n,
  });
  const markets = params?.additionalMarket ? [market, secondMarket] : [market];
  const totalAssets =
    params?.totalAssets ?? (params?.additionalMarket ? 1_500n : marketTotalAssets);
  const adapter = new AccrualVaultV2MorphoMarketV1AdapterV2(
    {
      address: IN_KIND_ADAPTER,
      parentVault: address,
      skimRecipient: IN_KIND_USER,
      marketIds: markets.map(({ id }) => id),
      adaptiveCurveIrm: inKindMarketParams.irm,
      supplyShares: {
        [market.id]: params?.supplyShares ?? 1_000_000_000n,
        ...(params?.additionalMarket ? { [secondMarket.id]: 500_000_000n } : {}),
      },
    },
    markets,
  );
  const legacyAdapter = new AccrualVaultV2MorphoMarketV1Adapter(
    {
      address: IN_KIND_ADAPTER,
      parentVault: address,
      skimRecipient: IN_KIND_USER,
      marketParamsList: [market.params],
    },
    [
      new AccrualPosition(
        {
          user: IN_KIND_ADAPTER,
          supplyShares: params?.supplyShares ?? 1_000_000_000n,
          borrowShares: 0n,
          collateral: 0n,
        },
        market,
      ),
    ],
  );
  const adapters =
    params?.adapters === 'empty' ? [] : [params?.adapters === 'legacy' ? legacyAdapter : adapter];

  const liquidityMarketParams =
    params?.liquidityMarket === 'second' ? secondInKindMarketParams : inKindMarketParams;
  // Encoded the way Vault V2 stores `liquidityData`.
  const liquidityMarketData = encodeAbiParameters([marketParamsAbi], [liquidityMarketParams]);
  const [liquidityAdapter, liquidityData] = ((): [Address, Hex] => {
    switch (params?.liquidityAdapter) {
      case 'sole':
        return [IN_KIND_ADAPTER, liquidityMarketData];
      case 'foreign':
        return [IN_KIND_FOREIGN_ADAPTER, liquidityMarketData];
      case 'undecodable':
        return [IN_KIND_ADAPTER, '0xdead'];
      default:
        return [ZERO_ADDRESS, '0x'];
    }
  })();

  return new AccrualVaultV2(
    {
      address,
      name: 'In Kind V2',
      symbol: 'ikV2',
      decimals: 18,
      asset: IN_KIND_ASSET,
      _totalAssets: totalAssets,
      totalSupply: params?.totalSupply ?? totalAssets,
      virtualShares: params?.virtualShares ?? 1n,
      deadShares: params?.deadShares ?? MIN_DEAD_SHARES,
      deadAssets: MIN_VAULT_V2_DEAD_ASSETS,
      absoluteCaps: Object.fromEntries(
        markets.flatMap(({ params: marketParams }) => [
          [VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(IN_KIND_ADAPTER, marketParams), 1n],
          [VaultV2MorphoMarketV1Adapter.adapterMarketCapId(IN_KIND_ADAPTER, marketParams), 1n],
        ]),
      ),
      maxRate: params?.maxRate ?? 0n,
      lastUpdate: snapshotTimestamp(),
      liquidityAdapter,
      liquidityData,
      liquidityAllocations: undefined,
      performanceFee: params?.performanceFee ?? 0n,
      managementFee: params?.managementFee ?? 0n,
      performanceFeeRecipient:
        params?.performanceFeeRecipient ?? params?.feeRecipient ?? IN_KIND_USER,
      managementFeeRecipient:
        params?.managementFeeRecipient ?? params?.feeRecipient ?? IN_KIND_USER,
    },
    params?.liquidityAdapter === 'sole' ? adapter : undefined,
    adapters,
    params?.assetBalance ?? 0n,
    { [IN_KIND_ADAPTER]: params?.penalty ?? 0n },
  );
};
