import { test as fastCheckTest, fc } from '@fast-check/vitest';
import {
  AccrualPosition,
  ChainId,
  Market,
  type MarketId,
  MarketParams,
  MathLib,
  ORACLE_PRICE_SCALE,
} from '@morpho-org/blue-sdk';
import {
  Market as MidnightMarket,
  MarketParams as MidnightMarketParams,
  UnknownCollateralIndexError,
} from '@morpho-org/midnight-sdk';
import { type Address, getAddress, maxUint128, zeroAddress } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect, test } from 'vitest';

import { CbbtcUsdcBlue, WethUsdsBlue } from '../../test/fixtures/blue.js';
import { midnightChainId, midnightMarket } from '../../test/fixtures/midnight.js';
import {
  AccrualPositionUserMismatchError,
  AddressMismatchError,
  BorrowExceedsSafeLtvError,
  ChainIdMismatchError,
  ChainWNativeMissingError,
  ExcessiveSlippageToleranceError,
  InconsistentReallocationPenaltyError,
  InputExceedsMaxError,
  InsufficientBlueLiquidityError,
  InvalidBigIntInputError,
  InvalidMidnightNativeAmountTypeError,
  InvalidReallocationAddressError,
  InvalidReallocationSourceTypeError,
  InvalidVaultV2BlueReallocationShapeError,
  MarketIdMismatchError,
  MidnightBorrowTooCloseToMaturityError,
  MissingClientPropertyError,
  MissingMarketPriceError,
  NativeAmountOnNonWNativeAssetError,
  NegativeInputError,
  NonPositiveInputError,
  ReallocationWithdrawalOnTargetMarketError,
  RepayExceedsDebtError,
  RepaySharesExceedDebtError,
  type VaultV2BlueReallocation,
  WithdrawExceedsCollateralError,
  WithdrawExceedsSupplyError,
  WithdrawMakesPositionUnhealthyError,
  WithdrawSharesExceedSupplyError,
} from '../types/index.js';
import {
  DEFAULT_LLTV_BUFFER,
  MAX_REALLOCATION_PENALTY,
  MAX_SLIPPAGE_TOLERANCE,
  MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY,
} from './constant.js';
import { getExecutionMaxLtv, getLtv, getSafeLtv } from './ltv.js';
import {
  getMidnightMaxSafeDebt,
  getPositionHealthAfterWithdrawMaxLtv,
  getPositionHealthMaxLtv,
  validateAccrualPosition,
  validateBlueLiquidity,
  validateChainId,
  validateMarketParamsId,
  validateMidnightBorrowHealth,
  validateMidnightBorrowMaturity,
  validateMidnightMarketChainId,
  validateMidnightNativeAmount,
  validateMidnightWithdrawHealth,
  validateNativeAsset,
  validatePositionHealth,
  validatePositionHealthAfterWithdraw,
  validateRepayAmount,
  validateRepayShares,
  validateSlippageTolerance,
  validateUserAddress,
  validateVaultV2BlueReallocations,
  validateWithdrawAmount,
  validateWithdrawShares,
} from './validate.js';

const USER_A: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const USER_B: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const midnightMarketData = (lltv = 770_000_000_000_000_000n) =>
  new MidnightMarket({
    params: new MidnightMarketParams({
      ...midnightMarket,
      collateralParams: midnightMarket.collateralParams.map((collateral) => ({
        ...collateral,
        lltv,
      })),
    }),
    totalUnits: 1_000n,
    lossFactor: 0n,
    withdrawable: 1_000n,
    continuousFeeCredit: 0n,
    settlementFeeCbps: [0, 0, 0, 0, 0, 0, 0],
    continuousFee: 0,
    tickSpacing: 1,
  });

describe('getMidnightMaxSafeDebt', () => {
  test('behavior: sums buffered capacity across collateral indexes', () => {
    const secondCollateral = getAddress('0x0000000000000000000000000000000000007100');
    const market = new MidnightMarket({
      params: new MidnightMarketParams({
        ...midnightMarket,
        collateralParams: [
          {
            ...midnightMarket.collateralParams[0]!,
            lltv: 800_000_000_000_000_000n,
          },
          {
            ...midnightMarket.collateralParams[0]!,
            token: secondCollateral,
            lltv: 700_000_000_000_000_000n,
          },
        ],
      }),
      totalUnits: 1_000n,
      lossFactor: 0n,
      withdrawable: 1_000n,
      continuousFeeCredit: 0n,
      settlementFeeCbps: [0, 0, 0, 0, 0, 0, 0],
      continuousFee: 0,
      tickSpacing: 1,
    });

    expect(
      getMidnightMaxSafeDebt({
        market,
        collateral: [10_000n, 20_000n],
        collateralPrices: [ORACLE_PRICE_SCALE + ORACLE_PRICE_SCALE / 2n, ORACLE_PRICE_SCALE / 2n],
      }),
    ).toBe(18_905n);
  });

  test('behavior: scales the LLTV down by the relative buffer, down to zero', () => {
    const market = midnightMarketData(DEFAULT_LLTV_BUFFER);

    expect(
      getMidnightMaxSafeDebt({
        market,
        collateral: [10_000n],
        collateralPrices: [ORACLE_PRICE_SCALE],
      }),
    ).toBe(49n);
    expect(
      getMidnightMaxSafeDebt({
        market: midnightMarketData(0n),
        collateral: [10_000n],
        collateralPrices: [ORACLE_PRICE_SCALE],
      }),
    ).toBe(0n);
  });

  test('error: requires prices only for positive collateral', () => {
    const market = midnightMarketData();

    expect(() =>
      getMidnightMaxSafeDebt({
        market,
        collateral: [1n],
        collateralPrices: [],
      }),
    ).toThrow(MissingMarketPriceError);
    expect(
      getMidnightMaxSafeDebt({
        market,
        collateral: [0n],
        collateralPrices: [],
      }),
    ).toBe(0n);
  });

  test('error: rejects positive collateral at an unconfigured index before reading its price', () => {
    const market = midnightMarketData();

    expect(() =>
      getMidnightMaxSafeDebt({
        market,
        collateral: [0n, 1n],
        collateralPrices: [],
      }),
    ).toThrow(UnknownCollateralIndexError);
    expect(
      getMidnightMaxSafeDebt({
        market,
        collateral: [0n, 0n],
        collateralPrices: [],
      }),
    ).toBe(0n);
  });

  fastCheckTest.prop(
    [
      fc.record({
        collateral0: fc.bigInt({ min: 0n, max: 10n ** 30n }),
        collateral1: fc.bigInt({ min: 0n, max: 10n ** 30n }),
        price0: fc.bigInt({ min: 0n, max: ORACLE_PRICE_SCALE * 10n }),
        price1: fc.bigInt({ min: 0n, max: ORACLE_PRICE_SCALE * 10n }),
        lltv0: fc.bigInt({
          min: 0n,
          max: 900_000_000_000_000_000n,
        }),
        lltv1: fc.bigInt({
          min: 0n,
          max: 900_000_000_000_000_000n,
        }),
      }),
    ],
    { numRuns: 1_000 },
  )(
    'property: buffered capacity does not exceed the unbuffered contract formula',
    ({ collateral0, collateral1, price0, price1, lltv0, lltv1 }) => {
      const secondCollateral = getAddress('0x0000000000000000000000000000000000007100');
      const market = new MidnightMarket({
        params: new MidnightMarketParams({
          ...midnightMarket,
          collateralParams: [
            { ...midnightMarket.collateralParams[0]!, lltv: lltv0 },
            {
              ...midnightMarket.collateralParams[0]!,
              token: secondCollateral,
              lltv: lltv1,
            },
          ],
        }),
        totalUnits: 1_000n,
        lossFactor: 0n,
        withdrawable: 1_000n,
        continuousFeeCredit: 0n,
        settlementFeeCbps: [0, 0, 0, 0, 0, 0, 0],
        continuousFee: 0,
        tickSpacing: 1,
      });
      const collateral = [collateral0, collateral1] as const;
      const prices = [price0, price1] as const;
      const maxSafeDebt = getMidnightMaxSafeDebt({
        market,
        collateral,
        collateralPrices: prices,
      });
      const unbufferedMaxSafeDebt =
        MathLib.mulDivDown(
          MathLib.mulDivDown(collateral0, price0, ORACLE_PRICE_SCALE),
          lltv0,
          MathLib.WAD,
        ) +
        MathLib.mulDivDown(
          MathLib.mulDivDown(collateral1, price1, ORACLE_PRICE_SCALE),
          lltv1,
          MathLib.WAD,
        );

      expect(maxSafeDebt).toBeLessThanOrEqual(unbufferedMaxSafeDebt);
    },
  );
});

// ---------------------------------------------------------------------------
// validateUserAddress
// ---------------------------------------------------------------------------

describe('validateMidnightBorrowMaturity', () => {
  const marketData = midnightMarketData();
  const { maturity } = marketData.params;
  const latestDeadline = maturity - MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY;
  const base = { marketData, now: latestDeadline - 3_600n } as const;

  test('default', () => {
    expect(() =>
      validateMidnightBorrowMaturity({ ...base, deadline: latestDeadline }),
    ).not.toThrow();
  });

  test('behavior: skips the check once now is past maturity', () => {
    expect(() =>
      validateMidnightBorrowMaturity({
        ...base,
        now: maturity + 1n,
        deadline: maturity + 3_600n,
      }),
    ).not.toThrow();
  });

  test('[INV-11] error: MidnightBorrowTooCloseToMaturityError when now equals maturity', () => {
    expect(() =>
      validateMidnightBorrowMaturity({
        ...base,
        now: maturity,
        deadline: maturity + 3_600n,
      }),
    ).toThrow(MidnightBorrowTooCloseToMaturityError);
  });

  test('[INV-11] error: MidnightBorrowTooCloseToMaturityError', () => {
    const borrow = () =>
      validateMidnightBorrowMaturity({
        ...base,
        deadline: latestDeadline + 1n,
      });

    expect(borrow).toThrow(MidnightBorrowTooCloseToMaturityError);
    expect(borrow).toThrow(
      expect.objectContaining({
        deadline: latestDeadline + 1n,
        maturity,
        latestDeadline,
      }),
    );
  });

  test('error: MidnightBorrowTooCloseToMaturityError one second before maturity', () => {
    expect(() =>
      validateMidnightBorrowMaturity({
        ...base,
        now: maturity - 1n,
        deadline: maturity - 1n,
      }),
    ).toThrow(MidnightBorrowTooCloseToMaturityError);
  });
});

describe('validateMidnightBorrowHealth', () => {
  const base = {
    market: midnightMarketData(),
    collateral: [1_000n],
    collateralPrices: [ORACLE_PRICE_SCALE],
    debt: 700n,
  };

  test('behavior: accepts post-borrow debt exactly at the buffered capacity', () => {
    expect(() => validateMidnightBorrowHealth({ ...base, borrowUnits: 66n })).not.toThrow();
  });

  test('error: rejects post-borrow debt above the buffered capacity with the remaining headroom', () => {
    const borrow = () => validateMidnightBorrowHealth({ ...base, borrowUnits: 67n });

    expect(borrow).toThrow(BorrowExceedsSafeLtvError);
    expect(borrow).toThrow(new BorrowExceedsSafeLtvError(67n, 66n).message);
  });

  test('behavior: skips prices when the post-borrow debt is zero', () => {
    expect(() =>
      validateMidnightBorrowHealth({
        ...base,
        collateralPrices: [],
        debt: 0n,
        borrowUnits: 0n,
      }),
    ).not.toThrow();
  });
});

describe('validateMidnightWithdrawHealth', () => {
  const base = {
    market: midnightMarketData(),
    collateral: [1_000n],
    collateralPrices: [ORACLE_PRICE_SCALE],
    withdrawAmount: 10n,
  };

  test('behavior: accepts post-withdraw debt exactly at the buffered capacity', () => {
    expect(() => validateMidnightWithdrawHealth({ ...base, debt: 766n })).not.toThrow();
  });

  test('error: rejects post-withdraw debt above the buffered capacity', () => {
    const withdraw = () => validateMidnightWithdrawHealth({ ...base, debt: 767n });

    expect(withdraw).toThrow(WithdrawMakesPositionUnhealthyError);
    expect(withdraw).toThrow(
      new WithdrawMakesPositionUnhealthyError({
        withdrawAmount: 10n,
        borrowAssets: 767n,
        maxSafeBorrow: 766n,
      }).message,
    );
  });

  test('behavior: skips prices when the position has no debt', () => {
    expect(() =>
      validateMidnightWithdrawHealth({
        ...base,
        collateralPrices: [],
        debt: 0n,
      }),
    ).not.toThrow();
  });
});

describe('validateUserAddress', () => {
  test('should pass when addresses match', () => {
    expect(() => validateUserAddress(USER_A, USER_A)).not.toThrow();
  });

  test('should throw MissingClientPropertyError when clientAccountAddress is undefined', () => {
    expect(() => validateUserAddress(undefined, USER_A)).toThrow(MissingClientPropertyError);
    expect(() => validateUserAddress(undefined, USER_A)).toThrow(/account/);
  });

  test('should throw AddressMismatchError when addresses differ', () => {
    expect(() => validateUserAddress(USER_A, USER_B)).toThrow(AddressMismatchError);
  });
});

const marketParams = new MarketParams(WethUsdsBlue);

/** Builds a Market with configurable price. */
function makeMarket(overrides?: { price?: bigint }) {
  return new Market({
    params: marketParams,
    totalSupplyAssets: 10n ** 24n,
    totalBorrowAssets: 10n ** 24n / 2n,
    totalSupplyShares: 10n ** 24n,
    totalBorrowShares: 10n ** 24n / 2n,
    lastUpdate: 1_700_000_000n,
    fee: 0n,
    price: overrides?.price,
  });
}

/** Builds an AccrualPosition with configurable fields. */
function makePosition(overrides?: {
  user?: Address;
  collateral?: bigint;
  borrowShares?: bigint;
  market?: Market;
}) {
  const m = overrides?.market ?? makeMarket({ price: ORACLE_PRICE_SCALE });
  return new AccrualPosition(
    {
      user: overrides?.user ?? USER_A,
      supplyShares: 0n,
      borrowShares: overrides?.borrowShares ?? 0n,
      collateral: overrides?.collateral ?? 10n ** 18n,
    },
    m,
  );
}

// ---------------------------------------------------------------------------
// validateAccrualPosition
// ---------------------------------------------------------------------------

describe('validateAccrualPosition', () => {
  test('should pass when position matches market and user', () => {
    const pos = makePosition();
    expect(() =>
      validateAccrualPosition({
        positionData: pos,
        expectedMarketId: marketParams.id,
        expectedUser: USER_A,
      }),
    ).not.toThrow();
  });

  test('should throw MarketIdMismatchError when market IDs differ', () => {
    const pos = makePosition();
    const otherMarketId = new MarketParams(CbbtcUsdcBlue).id;
    expect(() =>
      validateAccrualPosition({
        positionData: pos,
        expectedMarketId: otherMarketId,
        expectedUser: USER_A,
      }),
    ).toThrow(MarketIdMismatchError);
  });

  test('should throw AccrualPositionUserMismatchError when users differ', () => {
    const pos = makePosition({ user: USER_A });
    expect(() =>
      validateAccrualPosition({
        positionData: pos,
        expectedMarketId: marketParams.id,
        expectedUser: USER_B,
      }),
    ).toThrow(AccrualPositionUserMismatchError);
  });
});

// ---------------------------------------------------------------------------
// validatePositionHealth
// ---------------------------------------------------------------------------

describe('validatePositionHealth', () => {
  const lltv = WethUsdsBlue.lltv; // 86%

  test('should pass when borrow is within safe LTV', () => {
    const pos = makePosition({
      collateral: 10n ** 18n,
      borrowShares: 0n,
      market: makeMarket({ price: ORACLE_PRICE_SCALE }),
    });
    // With 1:1 price and 86% LLTV (- 0.5% buffer ≈ 85.5%),
    // borrowing 80% of collateral should be safe.
    const borrowAmount = (8n * 10n ** 17n) / 10n; // 0.08 in 18-dec ≈ 8%
    expect(() =>
      validatePositionHealth({
        positionData: pos,
        additionalCollateral: 0n,
        borrowAmount,
        marketId: marketParams.id,
        lltv,
      }),
    ).not.toThrow();
  });

  test('should throw MissingMarketPriceError when price is undefined', () => {
    const pos = makePosition({
      market: makeMarket({ price: undefined }),
    });
    expect(() =>
      validatePositionHealth({
        positionData: pos,
        additionalCollateral: 0n,
        borrowAmount: 10n ** 18n,
        marketId: marketParams.id,
        lltv,
      }),
    ).toThrow(MissingMarketPriceError);
  });

  test('should throw BorrowExceedsSafeLtvError when borrow exceeds safe LTV', () => {
    const pos = makePosition({
      collateral: 10n ** 18n,
      borrowShares: 0n,
      market: makeMarket({ price: ORACLE_PRICE_SCALE }),
    });
    // With 1:1 price, borrowing 90% of collateral exceeds the 85.5% effective LLTV.
    const borrowAmount = (9n * 10n ** 18n) / 10n;
    expect(() =>
      validatePositionHealth({
        positionData: pos,
        additionalCollateral: 0n,
        borrowAmount,
        marketId: marketParams.id,
        lltv,
      }),
    ).toThrow(BorrowExceedsSafeLtvError);
  });

  test('should account for additional collateral in health check', () => {
    const pos = makePosition({
      collateral: 10n ** 18n,
      borrowShares: 0n,
      market: makeMarket({ price: ORACLE_PRICE_SCALE }),
    });
    // 90% of 1e18 exceeds safe LTV without extra collateral…
    const borrowAmount = (9n * 10n ** 18n) / 10n;
    // …but adding 1e18 more collateral makes total 2e18 → 45% LTV, safe.
    expect(() =>
      validatePositionHealth({
        positionData: pos,
        additionalCollateral: 10n ** 18n,
        borrowAmount,
        marketId: marketParams.id,
        lltv,
      }),
    ).not.toThrow();
  });

  test('should use zero effective LLTV when LLTV is below the buffer', () => {
    const pos = makePosition({
      collateral: 10n ** 18n,
      borrowShares: 0n,
      market: makeMarket({ price: ORACLE_PRICE_SCALE }),
    });

    expect(() =>
      validatePositionHealth({
        positionData: pos,
        additionalCollateral: 0n,
        borrowAmount: 1n,
        marketId: marketParams.id,
        lltv: 1n,
      }),
    ).toThrow(BorrowExceedsSafeLtvError);
  });
});

// ---------------------------------------------------------------------------
// validateChainId
// ---------------------------------------------------------------------------

describe('validateChainId', () => {
  test('should pass when chain IDs match', () => {
    expect(() => validateChainId(mainnet.id, mainnet.id)).not.toThrow();
  });

  test('should throw ChainIdMismatchError when chain IDs differ', () => {
    expect(() => validateChainId(42161, mainnet.id)).toThrow(ChainIdMismatchError);
  });

  test('should throw ChainIdMismatchError when client chain ID is undefined', () => {
    expect(() => validateChainId(undefined, mainnet.id)).toThrow(ChainIdMismatchError);
  });
});

describe('validateMidnightMarketChainId', () => {
  test('default: accepts raw market params on the expected chain', () => {
    expect(() => validateMidnightMarketChainId(midnightMarket, midnightChainId)).not.toThrow();
  });

  test('behavior: accepts hydrated market state on the expected chain', () => {
    expect(() =>
      validateMidnightMarketChainId(
        {
          params: midnightMarket,
          totalUnits: 1_000n,
          lossFactor: 0n,
          withdrawable: 500n,
          continuousFeeCredit: 0n,
          settlementFeeCbps: [0, 0, 0, 0, 0, 0, 0],
          continuousFee: 0,
          tickSpacing: 4,
        },
        midnightChainId,
      ),
    ).not.toThrow();
  });

  test('error: ChainIdMismatchError', () => {
    expect(() =>
      validateMidnightMarketChainId(
        { ...midnightMarket, chainId: BigInt(midnightChainId + 1) },
        midnightChainId,
      ),
    ).toThrow(ChainIdMismatchError);
  });
});

// ---------------------------------------------------------------------------
// validateNativeAsset
// ---------------------------------------------------------------------------

describe('validateNativeAsset', () => {
  // On mainnet, wNative = WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2
  const wNative = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address;
  const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address;

  test('should pass when asset is wNative', () => {
    expect(() => validateNativeAsset(mainnet.id, wNative)).not.toThrow();
  });

  test('should throw NativeAmountOnNonWNativeAssetError when asset is not wNative', () => {
    expect(() => validateNativeAsset(mainnet.id, usdc)).toThrow(NativeAmountOnNonWNativeAssetError);
  });

  test('should throw ChainWNativeMissingError when the chain has no wNative', () => {
    expect(() => validateNativeAsset(ChainId.CeloMainnet, usdc)).toThrow(ChainWNativeMissingError);
  });
});

describe('validateMidnightNativeAmount', () => {
  const wNative = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address;
  const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address;

  test('returns zero funding for undefined and zero amounts', () => {
    expect(
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        pulls: [{ token: wNative, assets: 1_000n }],
      }),
    ).toEqual({ value: 0n, wrappedNative: zeroAddress });
    expect(
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        nativeAmount: 0n,
        pulls: [{ token: wNative, assets: 1_000n }],
      }),
    ).toEqual({ value: 0n, wrappedNative: zeroAddress });
  });

  test.each([0, '1'])('rejects non-bigint amounts %j', (nativeAmount) => {
    expect(() =>
      Reflect.apply(validateMidnightNativeAmount, undefined, [
        { chainId: mainnet.id, nativeAmount, pulls: [] },
      ]),
    ).toThrow(InvalidMidnightNativeAmountTypeError);
  });

  test('rejects negative amounts', () => {
    expect(() =>
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        nativeAmount: -1n,
        pulls: [{ token: wNative, assets: 1_000n }],
      }),
    ).toThrow(NegativeInputError);
  });

  test('rejects positive funding when no wNative is pulled', () => {
    expect(() =>
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        nativeAmount: 1n,
        pulls: [{ token: usdc, assets: 1_000n }],
      }),
    ).toThrow(NativeAmountOnNonWNativeAssetError);
  });

  test('rejects funding when the call has no pulls', () => {
    expect(() =>
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        nativeAmount: 1n,
        pulls: [],
      }),
    ).toThrow(new InputExceedsMaxError({ field: 'nativeAmount', value: 1n, max: 0n }));
  });

  test('rejects funding when a wNative pull is zero', () => {
    expect(() =>
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        nativeAmount: 1n,
        pulls: [{ token: wNative, assets: 0n }],
      }),
    ).toThrow(new InputExceedsMaxError({ field: 'nativeAmount', value: 1n, max: 0n }));
  });

  test('rejects funding above the total wNative pull', () => {
    expect(() =>
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        nativeAmount: 2_001n,
        pulls: [{ token: wNative, assets: 2_000n }],
      }),
    ).toThrow(InputExceedsMaxError);
  });

  test('allows partial funding', () => {
    expect(
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        nativeAmount: 1_000n,
        pulls: [{ token: wNative, assets: 2_000n }],
      }),
    ).toEqual({ value: 1_000n, wrappedNative: wNative });
  });

  test('sums multiple wNative pulls', () => {
    expect(
      validateMidnightNativeAmount({
        chainId: mainnet.id,
        nativeAmount: 2_000n,
        pulls: [
          { token: wNative, assets: 1_000n },
          { token: usdc, assets: 10_000n },
          { token: wNative.toLowerCase() as Address, assets: 1_000n },
        ],
      }),
    ).toEqual({ value: 2_000n, wrappedNative: wNative });
  });

  test('rejects a chain without registered wNative', () => {
    expect(() =>
      validateMidnightNativeAmount({
        chainId: ChainId.CeloMainnet,
        nativeAmount: 1n,
        pulls: [{ token: wNative, assets: 1n }],
      }),
    ).toThrow(ChainWNativeMissingError);
  });
});

// ---------------------------------------------------------------------------
// validatePositionHealthAfterWithdraw
// ---------------------------------------------------------------------------

describe('validatePositionHealthAfterWithdraw', () => {
  const lltv = WethUsdsBlue.lltv;

  test('should return immediately when borrowAssets is zero (no debt)', () => {
    // Position with no debt and no price — would throw MissingMarketPriceError
    // if the early return didn't fire.
    const pos = makePosition({
      borrowShares: 0n,
      market: makeMarket({ price: undefined }),
    });
    expect(() =>
      validatePositionHealthAfterWithdraw({
        positionData: pos,
        withdrawAmount: 10n ** 18n,
        lltv,
        marketId: marketParams.id,
      }),
    ).not.toThrow();
  });

  test('should pass when position stays healthy after withdrawal', () => {
    const market = makeMarket({ price: ORACLE_PRICE_SCALE });
    // Borrow shares that translate to a small debt relative to collateral.
    const pos = makePosition({
      collateral: 10n ** 18n,
      borrowShares: 10n ** 17n, // small debt
      market,
    });
    // Withdraw a small amount — position should remain healthy.
    expect(() =>
      validatePositionHealthAfterWithdraw({
        positionData: pos,
        withdrawAmount: 10n ** 14n,
        lltv,
        marketId: marketParams.id,
      }),
    ).not.toThrow();
  });

  test.each([
    ['uppercase', marketParams.id.slice(2).toUpperCase()],
    ['mixed-case', marketParams.id.slice(2).replace(/[a-f]/, (hex) => hex.toUpperCase())],
  ])('accepts the same market ID in %s hex', (_, hex) => {
    const positionData = makePosition({ borrowShares: 0n });
    const marketId = `0x${hex}` as typeof marketParams.id;
    expect(marketId).not.toBe(positionData.marketId);

    expect(() =>
      validatePositionHealthAfterWithdraw({
        positionData,
        withdrawAmount: 1n,
        lltv,
        marketId,
      }),
    ).not.toThrow();
  });

  test('should throw MissingMarketPriceError when price is undefined and there is debt', () => {
    const market = makeMarket({ price: undefined });
    const pos = makePosition({
      borrowShares: 10n ** 17n,
      market,
    });
    expect(() =>
      validatePositionHealthAfterWithdraw({
        positionData: pos,
        withdrawAmount: 10n ** 14n,
        lltv,
        marketId: marketParams.id,
      }),
    ).toThrow(MissingMarketPriceError);
  });

  test('should throw WithdrawMakesPositionUnhealthyError when unhealthy', () => {
    const market = makeMarket({ price: ORACLE_PRICE_SCALE });
    // Position with significant debt relative to collateral.
    const pos = makePosition({
      collateral: 10n ** 18n,
      borrowShares: (8n * 10n ** 23n) / 10n, // ~80% utilisation
      market,
    });
    // Withdrawing most of the collateral makes position unhealthy.
    expect(() =>
      validatePositionHealthAfterWithdraw({
        positionData: pos,
        withdrawAmount: (9n * 10n ** 17n) / 10n,
        lltv,
        marketId: marketParams.id,
      }),
    ).toThrow(WithdrawMakesPositionUnhealthyError);
  });

  test('should throw MarketIdMismatchError when the position market differs', () => {
    const pos = makePosition();
    const otherMarketId = new MarketParams(CbbtcUsdcBlue).id;

    expect(() =>
      validatePositionHealthAfterWithdraw({
        positionData: pos,
        withdrawAmount: 1n,
        lltv,
        marketId: otherMarketId,
      }),
    ).toThrow(MarketIdMismatchError);
  });

  test('should throw WithdrawExceedsCollateralError when withdrawal exceeds collateral', () => {
    const pos = makePosition({ collateral: 1n });

    expect(() =>
      validatePositionHealthAfterWithdraw({
        positionData: pos,
        withdrawAmount: 2n,
        lltv,
        marketId: marketParams.id,
      }),
    ).toThrow(WithdrawExceedsCollateralError);
  });

  test('should use zero effective LLTV when LLTV is below the buffer', () => {
    const market = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = makePosition({
      collateral: 10n ** 18n,
      borrowShares: 1n,
      market,
    });

    expect(() =>
      validatePositionHealthAfterWithdraw({
        positionData: pos,
        withdrawAmount: 0n,
        lltv: 1n,
        marketId: marketParams.id,
      }),
    ).toThrow(WithdrawMakesPositionUnhealthyError);
  });
});

// ---------------------------------------------------------------------------
// validateRepayAmount
// ---------------------------------------------------------------------------

describe('validateRepayAmount', () => {
  test('should pass when repayAssets does not exceed debt', () => {
    const market = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = makePosition({
      borrowShares: 10n ** 18n,
      market,
    });
    expect(() =>
      validateRepayAmount({
        positionData: pos,
        repayAssets: pos.borrowAssets,
        marketId: marketParams.id,
      }),
    ).not.toThrow();
  });

  test('should throw RepayExceedsDebtError when repayAssets exceeds debt', () => {
    const market = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = makePosition({
      borrowShares: 10n ** 18n,
      market,
    });
    expect(() =>
      validateRepayAmount({
        positionData: pos,
        repayAssets: pos.borrowAssets + 1n,
        marketId: marketParams.id,
      }),
    ).toThrow(RepayExceedsDebtError);
  });
});

// ---------------------------------------------------------------------------
// validateRepayShares
// ---------------------------------------------------------------------------

describe('validateRepayShares', () => {
  test('should pass when repayShares does not exceed borrowShares', () => {
    const market = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = makePosition({
      borrowShares: 10n ** 18n,
      market,
    });
    expect(() =>
      validateRepayShares({
        positionData: pos,
        repayShares: pos.borrowShares,
        marketId: marketParams.id,
      }),
    ).not.toThrow();
  });

  test('should throw RepaySharesExceedDebtError when repayShares exceeds borrowShares', () => {
    const market = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = makePosition({
      borrowShares: 10n ** 18n,
      market,
    });
    expect(() =>
      validateRepayShares({
        positionData: pos,
        repayShares: pos.borrowShares + 1n,
        marketId: marketParams.id,
      }),
    ).toThrow(RepaySharesExceedDebtError);
  });
});

// ---------------------------------------------------------------------------
// validateVaultV2BlueReallocations
// ---------------------------------------------------------------------------

describe('reallocation validation', () => {
  const targetMarketId = marketParams.id;
  const sourceMarketA = new MarketParams(CbbtcUsdcBlue);

  const validBluePublicAllocatorReallocation: VaultV2BlueReallocation = {
    vault: USER_B,
    from: { type: 'idle' },
    to: { adapter: USER_A },
    assets: 1n,
    penalty: 0n,
  };

  test('behavior: accepts a valid Blue Public Allocator idle reallocation', () => {
    expect(() =>
      validateVaultV2BlueReallocations([validBluePublicAllocatorReallocation], {
        targetMarketId,
        maxPenalty: MAX_REALLOCATION_PENALTY,
      }),
    ).not.toThrow();
  });

  test.each([1, '1', null])(
    'rejects a non-bigint maxPenalty %s even without reallocations',
    (value) => {
      const maxPenalty = value as unknown as bigint;
      for (const reallocations of [[], [validBluePublicAllocatorReallocation]]) {
        expect(() =>
          validateVaultV2BlueReallocations(reallocations, {
            targetMarketId,
            maxPenalty,
          }),
        ).toThrow(InvalidBigIntInputError);
      }
    },
  );

  test.each([
    {
      name: 'negative penalty',
      reallocation: {
        ...validBluePublicAllocatorReallocation,
        penalty: -1n,
      },
      ErrorClass: NegativeInputError,
    },
    {
      name: 'penalty above the SDK maximum',
      reallocation: {
        ...validBluePublicAllocatorReallocation,
        penalty: MAX_REALLOCATION_PENALTY + 1n,
      },
      ErrorClass: InputExceedsMaxError,
    },
    {
      name: 'zero assets',
      reallocation: { ...validBluePublicAllocatorReallocation, assets: 0n },
      ErrorClass: NonPositiveInputError,
    },
    {
      name: 'negative assets',
      reallocation: { ...validBluePublicAllocatorReallocation, assets: -1n },
      ErrorClass: NonPositiveInputError,
    },
    {
      name: 'uint128 asset overflow',
      reallocation: {
        ...validBluePublicAllocatorReallocation,
        assets: maxUint128 + 1n,
      },
      ErrorClass: InputExceedsMaxError,
    },
  ])('error: rejects Blue Public Allocator $name', ({ reallocation, ErrorClass }) => {
    expect(() =>
      validateVaultV2BlueReallocations([reallocation], {
        targetMarketId,
        maxPenalty: MAX_REALLOCATION_PENALTY,
      }),
    ).toThrow(ErrorClass);
  });

  test('error: InconsistentReallocationPenaltyError for one vault', () => {
    expect(() =>
      validateVaultV2BlueReallocations(
        [
          { ...validBluePublicAllocatorReallocation, penalty: 5n },
          { ...validBluePublicAllocatorReallocation, penalty: 11n },
        ],
        { targetMarketId, maxPenalty: MAX_REALLOCATION_PENALTY },
      ),
    ).toThrow(InconsistentReallocationPenaltyError);
  });

  test('behavior: accepts the maximum uint128 asset amount', () => {
    expect(() =>
      validateVaultV2BlueReallocations(
        [
          {
            ...validBluePublicAllocatorReallocation,
            assets: maxUint128,
          },
        ],
        { targetMarketId, maxPenalty: MAX_REALLOCATION_PENALTY },
      ),
    ).not.toThrow();
  });

  test('behavior: accepts the maximum reallocation penalty', () => {
    expect(() =>
      validateVaultV2BlueReallocations(
        [
          {
            ...validBluePublicAllocatorReallocation,
            penalty: MAX_REALLOCATION_PENALTY,
          },
        ],
        { targetMarketId, maxPenalty: MAX_REALLOCATION_PENALTY },
      ),
    ).not.toThrow();
  });

  test('behavior: allows different penalties for different vaults', () => {
    expect(() =>
      validateVaultV2BlueReallocations(
        [
          { ...validBluePublicAllocatorReallocation, penalty: 5n },
          {
            ...validBluePublicAllocatorReallocation,
            vault: USER_A,
            penalty: 11n,
          },
        ],
        { targetMarketId, maxPenalty: MAX_REALLOCATION_PENALTY },
      ),
    ).not.toThrow();
  });

  test('error: ReallocationWithdrawalOnTargetMarketError for a Blue Public Allocator target-market source', () => {
    expect(() =>
      validateVaultV2BlueReallocations(
        [
          {
            ...validBluePublicAllocatorReallocation,
            from: {
              type: 'market',
              adapter: USER_A,
              marketParams,
            },
          } satisfies VaultV2BlueReallocation,
        ],
        { targetMarketId, maxPenalty: MAX_REALLOCATION_PENALTY },
      ),
    ).toThrow(ReallocationWithdrawalOnTargetMarketError);
  });

  test('error: target market through a different Vault V2 adapter', () => {
    expect(() =>
      validateVaultV2BlueReallocations(
        [
          {
            ...validBluePublicAllocatorReallocation,
            from: {
              type: 'market',
              adapter: USER_B,
              marketParams,
            },
          } satisfies VaultV2BlueReallocation,
        ],
        { targetMarketId, maxPenalty: MAX_REALLOCATION_PENALTY },
      ),
    ).toThrow(ReallocationWithdrawalOnTargetMarketError);
  });

  test('error: target market supplied as plain market params', () => {
    const plainMarketParams = {
      loanToken: marketParams.loanToken,
      collateralToken: marketParams.collateralToken,
      oracle: marketParams.oracle,
      irm: marketParams.irm,
      lltv: marketParams.lltv,
    };
    const reallocation = {
      ...validBluePublicAllocatorReallocation,
      from: {
        type: 'market',
        adapter: USER_A,
        marketParams: plainMarketParams,
      },
    } as unknown as VaultV2BlueReallocation;

    expect(() =>
      validateVaultV2BlueReallocations([reallocation], {
        targetMarketId,
        maxPenalty: MAX_REALLOCATION_PENALTY,
      }),
    ).toThrow(ReallocationWithdrawalOnTargetMarketError);
  });

  test.each([
    { name: 'invalid vault', overrides: { vault: 'not-an-address' } },
    { name: 'missing target', overrides: { to: undefined } },
    {
      name: 'invalid target adapter',
      overrides: { to: { adapter: 'not-an-address' } },
    },
  ])('error: InvalidReallocationAddressError for $name', ({ overrides }) => {
    const reallocation = {
      ...validBluePublicAllocatorReallocation,
      ...overrides,
    } as unknown as VaultV2BlueReallocation;

    expect(() =>
      validateVaultV2BlueReallocations([reallocation], {
        targetMarketId,
        maxPenalty: MAX_REALLOCATION_PENALTY,
      }),
    ).toThrow(InvalidReallocationAddressError);
  });

  test('error: InvalidReallocationSourceTypeError', () => {
    const reallocation = {
      ...validBluePublicAllocatorReallocation,
      from: { type: 'marketTypo' },
    } as unknown as VaultV2BlueReallocation;

    expect(() =>
      validateVaultV2BlueReallocations([reallocation], {
        targetMarketId,
        maxPenalty: MAX_REALLOCATION_PENALTY,
      }),
    ).toThrow(InvalidReallocationSourceTypeError);
  });

  test.each([
    { name: 'missing source', from: undefined },
    { name: 'null source', from: null },
    {
      name: 'missing market params',
      from: { type: 'market', adapter: USER_A },
    },
  ])('error: InvalidReallocationSourceTypeError for $name', ({ from }) => {
    const reallocation = {
      ...validBluePublicAllocatorReallocation,
      from,
    } as unknown as VaultV2BlueReallocation;

    expect(() =>
      validateVaultV2BlueReallocations([reallocation], {
        targetMarketId,
        maxPenalty: MAX_REALLOCATION_PENALTY,
      }),
    ).toThrow(InvalidReallocationSourceTypeError);
  });

  test('error: InvalidReallocationAddressError for missing source adapter', () => {
    const reallocation = {
      ...validBluePublicAllocatorReallocation,
      from: { type: 'market', marketParams: sourceMarketA },
    } as unknown as VaultV2BlueReallocation;

    expect(() =>
      validateVaultV2BlueReallocations([reallocation], {
        targetMarketId,
        maxPenalty: MAX_REALLOCATION_PENALTY,
      }),
    ).toThrow(InvalidReallocationAddressError);
  });

  test.each([
    {
      name: 'entry matching neither shape',
      reallocation: {
        vault: USER_A,
        fee: 0n,
      } as unknown as VaultV2BlueReallocation,
    },
    {
      name: 'entry matching both shapes',
      reallocation: {
        vault: USER_A,
        fee: 0n,
        withdrawals: [{ marketParams: sourceMarketA, amount: 10n ** 18n }],
        from: { type: 'idle' },
        to: { adapter: USER_A },
        assets: 1n,
        penalty: 0n,
      } as unknown as VaultV2BlueReallocation,
    },
    {
      name: 'null entry',
      reallocation: null as unknown as VaultV2BlueReallocation,
    },
    {
      name: 'primitive entry',
      reallocation: 1 as unknown as VaultV2BlueReallocation,
    },
  ])('error: InvalidVaultV2BlueReallocationShapeError for $name', ({ reallocation }) => {
    expect(() =>
      validateVaultV2BlueReallocations([reallocation], {
        targetMarketId,
        maxPenalty: MAX_REALLOCATION_PENALTY,
      }),
    ).toThrow(InvalidVaultV2BlueReallocationShapeError);
  });
});

// ---------------------------------------------------------------------------
// validateSlippageTolerance
// ---------------------------------------------------------------------------

describe('validateSlippageTolerance', () => {
  test('should pass with zero slippage', () => {
    expect(() => validateSlippageTolerance(0n)).not.toThrow();
  });

  test('should pass with a normal slippage value', () => {
    // 0.3% slippage
    expect(() => validateSlippageTolerance((3n * MathLib.WAD) / 1000n)).not.toThrow();
  });

  test('should pass at the upper boundary (MAX_SLIPPAGE_TOLERANCE)', () => {
    expect(() => validateSlippageTolerance(MAX_SLIPPAGE_TOLERANCE)).not.toThrow();
  });

  test('should throw NegativeInputError when slippage is negative', () => {
    expect(() => validateSlippageTolerance(-1n)).toThrow(NegativeInputError);
  });

  test('should throw ExcessiveSlippageToleranceError just above MAX_SLIPPAGE_TOLERANCE', () => {
    expect(() => validateSlippageTolerance(MAX_SLIPPAGE_TOLERANCE + 1n)).toThrow(
      ExcessiveSlippageToleranceError,
    );
  });
});

// ---------------------------------------------------------------------------
// validateWithdrawAmount / validateWithdrawShares
// ---------------------------------------------------------------------------

describe('validateWithdrawAmount', () => {
  test('should pass when withdraw assets are within supplied assets', () => {
    const m = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = new AccrualPosition(
      {
        user: USER_A,
        supplyShares: 10n ** 24n,
        borrowShares: 0n,
        collateral: 0n,
      },
      m,
    );
    expect(() =>
      validateWithdrawAmount({
        positionData: pos,
        withdrawAssets: 10n ** 18n,
        marketId: marketParams.id,
      }),
    ).not.toThrow();
  });

  test('should throw WithdrawExceedsSupplyError when withdraw assets exceed supplied assets', () => {
    const m = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = new AccrualPosition(
      {
        user: USER_A,
        supplyShares: 10n ** 18n,
        borrowShares: 0n,
        collateral: 0n,
      },
      m,
    );
    expect(() =>
      validateWithdrawAmount({
        positionData: pos,
        withdrawAssets: 10n ** 30n,
        marketId: marketParams.id,
      }),
    ).toThrow(WithdrawExceedsSupplyError);
  });
});

describe('validateBlueLiquidity', () => {
  const market = { id: marketParams.id, liquidity: 100n };

  test('default: accepts exactly the market liquidity', () => {
    expect(() => validateBlueLiquidity({ market, assets: 100n })).not.toThrow();
  });

  test('behavior: counts every reallocated asset', () => {
    expect(() =>
      validateBlueLiquidity({
        market,
        assets: 130n,
        reallocations: [{ assets: 10n }, { assets: 20n }],
      }),
    ).not.toThrow();
  });

  test.each([
    { assets: 101n, reallocations: undefined, liquidity: 100n },
    { assets: 131n, reallocations: [{ assets: 10n }, { assets: 20n }], liquidity: 130n },
  ])(
    'error: InsufficientBlueLiquidityError one unit above $liquidity',
    ({ assets, reallocations, liquidity }) => {
      expect(() => validateBlueLiquidity({ market, assets, reallocations })).toThrow(
        new InsufficientBlueLiquidityError({ market: market.id, assets, liquidity }),
      );
    },
  );
});

describe('validateWithdrawShares', () => {
  test('should pass when withdraw shares are within owned supply shares', () => {
    const m = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = new AccrualPosition(
      {
        user: USER_A,
        supplyShares: 10n ** 24n,
        borrowShares: 0n,
        collateral: 0n,
      },
      m,
    );
    expect(() =>
      validateWithdrawShares({
        positionData: pos,
        withdrawShares: 10n ** 18n,
        marketId: marketParams.id,
      }),
    ).not.toThrow();
  });

  test('should throw WithdrawSharesExceedSupplyError when withdraw shares exceed owned supply shares', () => {
    const m = makeMarket({ price: ORACLE_PRICE_SCALE });
    const pos = new AccrualPosition(
      {
        user: USER_A,
        supplyShares: 10n ** 18n,
        borrowShares: 0n,
        collateral: 0n,
      },
      m,
    );
    expect(() =>
      validateWithdrawShares({
        positionData: pos,
        withdrawShares: 10n ** 30n,
        marketId: marketParams.id,
      }),
    ).toThrow(WithdrawSharesExceedSupplyError);
  });
});

describe('validateMarketParamsId', () => {
  test('accepts market params built by the constructor', () => {
    expect(() => validateMarketParamsId(marketParams)).not.toThrow();
  });

  test('error: rejects an id that does not hash from the tuple', () => {
    const staleId = new MarketParams({
      ...marketParams,
      oracle: '0x0000000000000000000000000000000000000023',
    }).id;
    const forged: MarketParams = Object.assign(
      Object.create(MarketParams.prototype),
      marketParams,
      { id: staleId satisfies MarketId },
    );

    expect(() => validateMarketParamsId(forged)).toThrow(MarketIdMismatchError);
  });
});

describe('getPositionHealthMaxLtv', () => {
  const lltv = WethUsdsBlue.lltv;
  const params = {
    positionData: makePosition({
      collateral: 10n ** 18n,
      market: makeMarket({ price: ORACLE_PRICE_SCALE }),
    }),
    additionalCollateral: 0n,
    borrowAmount: 10n ** 17n,
    marketId: marketParams.id,
    lltv,
  };
  const safeLtv = getSafeLtv(lltv);

  test('default: signs the post-borrow LTV over the execution buffer', () => {
    expect(getPositionHealthMaxLtv(params)).toBe(
      getExecutionMaxLtv({
        ltv: getLtv({
          borrowAssets: 10n ** 17n + 1n,
          collateral: 10n ** 18n,
          price: ORACLE_PRICE_SCALE,
        }),
        cap: safeLtv,
      }),
    );
  });

  test('behavior: an unbounded deadline signs the cap', () => {
    expect(getPositionHealthMaxLtv({ ...params, unboundedDeadline: true })).toBe(
      getExecutionMaxLtv({ ltv: safeLtv, cap: safeLtv }),
    );
  });

  test('error: BorrowExceedsSafeLtvError', () => {
    expect(() =>
      getPositionHealthMaxLtv({
        ...params,
        borrowAmount: 10n ** 18n,
        unboundedDeadline: true,
      }),
    ).toThrow(BorrowExceedsSafeLtvError);
  });
});

describe('getPositionHealthAfterWithdrawMaxLtv', () => {
  const lltv = WethUsdsBlue.lltv;
  const safeLtv = getSafeLtv(lltv);
  const withDebt = makePosition({
    collateral: 10n ** 18n,
    borrowShares: 10n ** 17n,
    market: makeMarket({ price: ORACLE_PRICE_SCALE }),
  });
  const params = {
    positionData: withDebt,
    withdrawAmount: 10n ** 17n,
    marketId: marketParams.id,
    lltv,
  };

  test('default: signs the post-withdrawal LTV over the execution buffer', () => {
    expect(getPositionHealthAfterWithdrawMaxLtv(params)).toBe(
      getExecutionMaxLtv({
        ltv: getLtv({
          borrowAssets: withDebt.borrowAssets,
          collateral: 9n * 10n ** 17n,
          price: ORACLE_PRICE_SCALE,
        }),
        cap: safeLtv,
      }),
    );
  });

  test('behavior: an unbounded deadline signs the cap', () => {
    expect(
      getPositionHealthAfterWithdrawMaxLtv({
        ...params,
        unboundedDeadline: true,
      }),
    ).toBe(getExecutionMaxLtv({ ltv: safeLtv, cap: safeLtv }));
  });

  test('behavior: signs zero without debt, even with an unbounded deadline', () => {
    expect(
      getPositionHealthAfterWithdrawMaxLtv({
        ...params,
        positionData: makePosition({ collateral: 10n ** 18n }),
        unboundedDeadline: true,
      }),
    ).toBe(0n);
  });

  test('error: WithdrawMakesPositionUnhealthyError', () => {
    expect(() =>
      getPositionHealthAfterWithdrawMaxLtv({
        ...params,
        withdrawAmount: 9n * 10n ** 17n,
        unboundedDeadline: true,
      }),
    ).toThrow(WithdrawMakesPositionUnhealthyError);
  });
});
