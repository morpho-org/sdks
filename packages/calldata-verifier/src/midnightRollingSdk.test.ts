import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { MarketUtils } from '@morpho-org/midnight-sdk';
import {
  getMidnightRollBlueMarketParams,
  midnightBlueFallbackRollingRoll,
  midnightBlueFallbackRollingSetConfig,
  midnightSetIsAuthorized,
} from '@morpho-org/morpho-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { marketParamsAbi } from '@morpho-org/morpho-ts/abis';
import { encodeAbiParameters, encodeFunctionData, type Hex, keccak256, maxUint256 } from 'viem';
import { describe, expect, it } from 'vitest';

import type { CalldataIntent } from './types.js';

import {
  CalldataAmountError,
  CalldataCallError,
  CalldataRecipientError,
  CalldataTargetError,
  verifyCalldata,
} from './index.js';
import { account, chainId, market } from './test/midnightSdk.js';
import { sdkCall } from './test/sdkCall.js';

const rolling = getChainAddress(chainId, 'blueFallbackRolling');
const borrower = '0x4000000000000000000000000000000000000004' as const;
const midnightMarket = MarketUtils.toId(market) as Hex;
const blueMarketParams = getMidnightRollBlueMarketParams({ chainId, market, collateralIndex: 0n });
const blueId = (params: typeof blueMarketParams) =>
  keccak256(encodeAbiParameters([marketParamsAbi], [params]));
const blueMarket = blueId(blueMarketParams);
const config = {
  start: 1_799_999_880n,
  end: 1_800_000_780n,
  incentiveAtStart: 0n,
  incentiveAtEnd: 10n ** 16n,
  minRollableAssets: maxUint256,
};
const trusted = (values: typeof config) => ({
  start: values.start.toString(),
  end: values.end.toString(),
  incentive_at_start: values.incentiveAtStart.toString(),
  incentive_at_end: values.incentiveAtEnd.toString(),
  min_rollable_assets: values.minRollableAssets.toString(),
});
const common = {
  chain_id: chainId,
  account,
  market: midnightMarket,
  blue_market: blueMarket,
  config: trusted(config),
  max_fee_bps: 0,
} as const;
const setBlueFallbackRolling = (enabled: boolean) =>
  ({
    ...common,
    action: 'midnight.set_blue_fallback_rolling',
    enabled,
  }) as const satisfies CalldataIntent;
const rollIntent = {
  ...common,
  account: '0x5000000000000000000000000000000000000005',
  action: 'midnight.roll',
  user: borrower,
  assets: '1000',
} as const satisfies CalldataIntent;

const authorizations = [
  sdkCall(midnightSetIsAuthorized({ chainId, authorized: rolling, onBehalf: account })),
  {
    id: 'sdk',
    kind: 'blueAuthorization',
    to: getChainAddress(chainId, 'blue'),
    data: encodeFunctionData({
      abi: blueAbi,
      functionName: 'setAuthorization',
      args: [rolling, true],
    }),
    value: '0',
  },
];

function setConfig({ enabled, values = config }: { enabled: boolean; values?: typeof config }) {
  return sdkCall(
    midnightBlueFallbackRollingSetConfig({
      chainId,
      user: account,
      midnightMarket,
      blueMarket,
      config: values,
      enabled,
    }),
  );
}

function roll({
  user = borrower,
  values = config,
  blue = blueMarketParams,
  assets = 1_000n,
}: {
  user?: `0x${string}`;
  values?: typeof config;
  blue?: typeof blueMarketParams;
  assets?: bigint;
} = {}) {
  return sdkCall(
    midnightBlueFallbackRollingRoll({
      chainId,
      midnightMarket: market,
      blueMarketParams: blue,
      user,
      config: values,
      assets,
    }),
  );
}

describe('BlueFallbackRolling with morpho-sdk builders', () => {
  it('default: verifies an SDK enabling setConfig with and without authorizations', () => {
    expect(
      verifyCalldata(setBlueFallbackRolling(true), [
        ...authorizations,
        setConfig({ enabled: true }),
      ]),
    ).toHaveLength(3);
    expect(
      verifyCalldata(setBlueFallbackRolling(true), [setConfig({ enabled: true })]),
    ).toHaveLength(1);
  });

  it('default: verifies an SDK disabling setConfig', () => {
    expect(
      verifyCalldata(setBlueFallbackRolling(false), [setConfig({ enabled: false })]),
    ).toHaveLength(1);
  });

  it('default: verifies an SDK roll', () => {
    expect(verifyCalldata(rollIntent, [roll()])).toHaveLength(1);
  });

  it('error: CalldataCallError when a disabling setConfig carries the SDK authorizations', () => {
    expect(() =>
      verifyCalldata(setBlueFallbackRolling(false), [
        ...authorizations,
        setConfig({ enabled: false }),
      ]),
    ).toThrow(expect.objectContaining({ constructor: CalldataCallError, field: 'calls' }));
  });

  it('error: CalldataCallError when enabled is swapped', () => {
    expect(() =>
      verifyCalldata(setBlueFallbackRolling(true), [setConfig({ enabled: false })]),
    ).toThrow(expect.objectContaining({ constructor: CalldataCallError, field: 'enabled' }));
  });

  it('error: CalldataAmountError when the SDK call names another configuration', () => {
    const later = { ...config, start: config.start + 1n };
    expect(() =>
      verifyCalldata(setBlueFallbackRolling(true), [setConfig({ enabled: true, values: later })]),
    ).toThrow(expect.objectContaining({ constructor: CalldataAmountError, field: 'config.start' }));
    expect(() => verifyCalldata(rollIntent, [roll({ values: later })])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'config.start' }),
    );
  });

  it('error: CalldataTargetError when the SDK roll targets another Blue market than trusted', () => {
    const intent = { ...rollIntent, blue_market: blueId({ ...blueMarketParams, lltv: 1n }) };
    expect(() => verifyCalldata(intent, [roll()])).toThrow(
      expect.objectContaining({ constructor: CalldataTargetError, field: 'blue_market' }),
    );
  });

  it('error: rejects an SDK roll for another user or amount', () => {
    expect(() => verifyCalldata(rollIntent, [roll({ user: account })])).toThrow(
      expect.objectContaining({ constructor: CalldataRecipientError, field: 'user' }),
    );
    expect(() => verifyCalldata(rollIntent, [roll({ assets: 999n })])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'assets' }),
    );
  });
});
