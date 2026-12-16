import { test as propTest } from '@fast-check/vitest';
import { MathLib } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { blueFallbackRollingAbi, MarketUtils } from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import fc from 'fast-check';
import { decodeFunctionData, type Hex, maxUint256, zeroAddress } from 'viem';
import { describe, expect, test } from 'vitest';

import {
  midnightAddresses,
  midnightChainId,
  midnightMarket,
  midnightMarketId,
  midnightTwoCollateralMarket,
} from '../../../test/fixtures/midnight.js';
import {
  InvalidBigIntInputError,
  InvalidBlueFallbackRollingConfigError,
  InvalidMidnightHexInputError,
  MidnightRollBlueMarketMismatchError,
  MidnightZeroOnBehalfError,
  NonPositiveInputError,
} from '../../types/index.js';
import {
  encodeBlueFallbackRollingBlueAuthorization,
  getMidnightRollBlueMarketParams,
  midnightBlueFallbackRollingRoll,
  midnightBlueFallbackRollingSetConfig,
} from './blueFallbackRolling.js';

const rolling = getChainAddress(midnightChainId, 'blueFallbackRolling');
const user = midnightAddresses.taker;
const blueMarket = `0x${'ab'.repeat(32)}` as Hex;
const config = {
  start: 880n,
  end: 1_780n,
  incentiveAtStart: 0n,
  incentiveAtEnd: 0n,
  minRollableAssets: maxUint256,
} as const;
const blueMarketParams = getMidnightRollBlueMarketParams({
  chainId: midnightChainId,
  market: midnightMarket,
  collateralIndex: 0n,
});

describe('getMidnightRollBlueMarketParams', () => {
  test('default', () => {
    expect(
      getMidnightRollBlueMarketParams({
        chainId: midnightChainId,
        market: midnightMarket,
        collateralIndex: 0n,
      }),
    ).toEqual({
      loanToken: midnightAddresses.loanToken,
      collateralToken: midnightAddresses.collateralToken,
      oracle: midnightAddresses.oracle,
      irm: getChainAddress(midnightChainId, 'adaptiveCurveIrm'),
      lltv: midnightMarket.collateralParams[0]!.lltv,
    });
  });

  test('behavior: selects the collateral at the index', () => {
    expect(
      getMidnightRollBlueMarketParams({
        chainId: midnightChainId,
        market: midnightTwoCollateralMarket,
        collateralIndex: 1n,
      }).collateralToken,
    ).toBe(midnightAddresses.secondCollateralToken);
  });

  test.each([-1n, 1n])(
    'error: MidnightRollBlueMarketMismatchError for index %s',
    (collateralIndex) => {
      expect(() =>
        getMidnightRollBlueMarketParams({
          chainId: midnightChainId,
          market: midnightMarket,
          collateralIndex,
        }),
      ).toThrow(MidnightRollBlueMarketMismatchError);
    },
  );
});

describe('BlueFallbackRolling config validation', () => {
  test.each([
    { label: 'negative start', patch: { start: -1n }, field: 'start' },
    { label: 'end above uint256', patch: { end: maxUint256 + 1n }, field: 'end' },
    { label: 'end not after start', patch: { end: config.start }, field: 'end' },
    {
      label: 'incentive above WAD',
      patch: { incentiveAtEnd: MathLib.WAD + 1n },
      field: 'incentiveAtEnd',
    },
    {
      label: 'decreasing incentive',
      patch: { incentiveAtStart: 2n, incentiveAtEnd: 1n },
      field: 'incentiveAtStart',
    },
  ])('error: InvalidBlueFallbackRollingConfigError ($label)', ({ patch, field }) => {
    let error: unknown;
    try {
      midnightBlueFallbackRollingSetConfig({
        chainId: midnightChainId,
        user,
        midnightMarket: midnightMarketId,
        blueMarket,
        config: { ...config, ...patch },
        enabled: true,
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidBlueFallbackRollingConfigError);
    expect((error as InvalidBlueFallbackRollingConfigError).field).toBe(field);
  });
});

describe('BlueFallbackRolling config input types', () => {
  const setConfig = (value: unknown) =>
    midnightBlueFallbackRollingSetConfig({
      chainId: midnightChainId,
      user,
      midnightMarket: midnightMarketId,
      blueMarket,
      config: value as typeof config,
      enabled: true,
    });

  test.each([undefined, null, 'config'])('error: InvalidBigIntInputError (config %s)', (value) => {
    expect(() => setConfig(value)).toThrow(new InvalidBigIntInputError('config', value));
  });

  test.each([
    { field: 'start', value: 100 },
    { field: 'end', value: '1000' },
    { field: 'incentiveAtStart', value: undefined },
    { field: 'minRollableAssets', value: 1.5 },
  ] as const)('error: InvalidBigIntInputError (config.$field = $value)', ({ field, value }) => {
    expect(() => setConfig({ ...config, [field]: value })).toThrow(
      new InvalidBigIntInputError(`config.${field}`, value),
    );
  });
});

describe('midnightBlueFallbackRollingSetConfig', () => {
  test('default', () => {
    const tx = midnightBlueFallbackRollingSetConfig({
      chainId: midnightChainId,
      user,
      midnightMarket: midnightMarketId,
      blueMarket,
      config,
      enabled: true,
    });
    expect(tx.to).toBe(rolling);
    expect(tx.value).toBe(0n);
    expect(Object.isFrozen(tx)).toBe(true);
    const decoded = decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data });
    expect(decoded.functionName).toBe('setConfig');
    expect(decoded.args).toEqual([
      user,
      midnightMarketId,
      blueMarket,
      880n,
      1_780n,
      0n,
      0n,
      maxUint256,
      true,
    ]);
    expect(tx.action).toEqual({
      type: 'midnightBlueFallbackRollingSetConfig',
      args: { user, midnightMarket: midnightMarketId, blueMarket, config, enabled: true },
    });
  });

  test('behavior: disables a configuration and appends metadata', () => {
    const tx = midnightBlueFallbackRollingSetConfig({
      chainId: midnightChainId,
      user,
      midnightMarket: midnightMarketId,
      blueMarket,
      config,
      enabled: false,
      metadata: { origin: 'a1b2c3d4' },
    });
    expect(tx.data.endsWith('a1b2c3d4')).toBe(true);
    expect(decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data }).args?.[8]).toBe(
      false,
    );
  });

  test('error: MidnightZeroOnBehalfError', () => {
    expect(() =>
      midnightBlueFallbackRollingSetConfig({
        chainId: midnightChainId,
        user: zeroAddress,
        midnightMarket: midnightMarketId,
        blueMarket,
        config,
        enabled: true,
      }),
    ).toThrow(MidnightZeroOnBehalfError);
  });

  test('error: InvalidMidnightHexInputError', () => {
    expect(() =>
      midnightBlueFallbackRollingSetConfig({
        chainId: midnightChainId,
        user,
        midnightMarket: midnightMarketId,
        blueMarket: '0x1234',
        config,
        enabled: true,
      }),
    ).toThrow(InvalidMidnightHexInputError);
  });

  propTest.prop(
    [
      fc.bigInt({ min: 0n, max: 2n ** 64n }),
      fc.bigInt({ min: 1n, max: 2n ** 32n }),
      fc.bigInt({ min: 0n, max: MathLib.WAD }),
      fc.bigInt({ min: 0n, max: MathLib.WAD }),
      fc.bigInt({ min: 0n, max: maxUint256 }),
      fc.boolean(),
    ],
    { numRuns: 200 },
  )(
    'property: encodes every valid configuration as given',
    (start, length, a, b, minRollableAssets, enabled) => {
      const value = {
        start,
        end: start + length,
        incentiveAtStart: a < b ? a : b,
        incentiveAtEnd: a < b ? b : a,
        minRollableAssets,
      };
      const tx = midnightBlueFallbackRollingSetConfig({
        chainId: midnightChainId,
        user,
        midnightMarket: midnightMarketId,
        blueMarket,
        config: value,
        enabled,
      });
      expect(decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data }).args).toEqual([
        user,
        midnightMarketId,
        blueMarket,
        value.start,
        value.end,
        value.incentiveAtStart,
        value.incentiveAtEnd,
        value.minRollableAssets,
        enabled,
      ]);
    },
  );
});

describe('midnightBlueFallbackRollingRoll', () => {
  test('default', () => {
    const tx = midnightBlueFallbackRollingRoll({
      chainId: midnightChainId,
      midnightMarket: midnightMarket,
      blueMarketParams,
      user,
      config,
      assets: 1_000n,
    });
    expect(tx.to).toBe(rolling);
    expect(Object.isFrozen(tx)).toBe(true);
    const decoded = decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data });
    expect(decoded.functionName).toBe('roll');
    expect(decoded.args?.[0]).toEqual(MarketUtils.toStruct(midnightMarket));
    expect(decoded.args?.[1]).toEqual(blueMarketParams);
    expect(decoded.args?.slice(2)).toEqual([user, 880n, 1_780n, 0n, 0n, maxUint256, 1_000n]);
    expect(tx.action.type).toBe('midnightBlueFallbackRollingRoll');
    expect(tx.action.args).toMatchObject({
      user,
      midnightMarket: midnightMarketId,
      collateralIndex: 0n,
      assets: 1_000n,
    });
  });

  test('behavior: derives the collateral index from the Blue market', () => {
    const tx = midnightBlueFallbackRollingRoll({
      chainId: midnightChainId,
      midnightMarket: midnightTwoCollateralMarket,
      blueMarketParams: getMidnightRollBlueMarketParams({
        chainId: midnightChainId,
        market: midnightTwoCollateralMarket,
        collateralIndex: 1n,
      }),
      user,
      config,
      assets: 1n,
    });
    expect(tx.action.args.collateralIndex).toBe(1n);
  });

  test.each([
    { field: 'loanToken', value: zeroAddress },
    { field: 'collateralToken', value: zeroAddress },
    { field: 'oracle', value: zeroAddress },
    { field: 'lltv', value: 1n },
  ])('error: MidnightRollBlueMarketMismatchError when $field differs', ({ field, value }) => {
    expect(() =>
      midnightBlueFallbackRollingRoll({
        chainId: midnightChainId,
        midnightMarket: midnightMarket,
        blueMarketParams: { ...blueMarketParams, [field]: value },
        user,
        config,
        assets: 1n,
      }),
    ).toThrow(MidnightRollBlueMarketMismatchError);
  });

  test('error: NonPositiveInputError', () => {
    expect(() =>
      midnightBlueFallbackRollingRoll({
        chainId: midnightChainId,
        midnightMarket: midnightMarket,
        blueMarketParams,
        user,
        config,
        assets: 0n,
      }),
    ).toThrow(NonPositiveInputError);
  });

  test('error: InvalidBlueFallbackRollingConfigError', () => {
    expect(() =>
      midnightBlueFallbackRollingRoll({
        chainId: midnightChainId,
        midnightMarket: midnightMarket,
        blueMarketParams,
        user,
        config: { ...config, end: config.start },
        assets: 1n,
      }),
    ).toThrow(InvalidBlueFallbackRollingConfigError);
  });
});

describe('encodeBlueFallbackRollingBlueAuthorization', () => {
  test('default', () => {
    const tx = encodeBlueFallbackRollingBlueAuthorization(midnightChainId);
    expect(tx.to).toBe(getChainAddress(midnightChainId, 'blue'));
    expect(decodeFunctionData({ abi: blueAbi, data: tx.data }).args).toEqual([rolling, true]);
    expect(tx.action).toEqual({
      type: 'blueAuthorization',
      args: { authorized: rolling, isAuthorized: true },
    });
  });
});
