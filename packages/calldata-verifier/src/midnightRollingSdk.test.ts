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
  CalldataProofError,
  CalldataRecipientError,
  CalldataTargetError,
  verifyActionResponse,
  verifyCalldata,
} from './index.js';
import { account, chainId, market } from './test/midnightSdk.js';
import { rollProof } from './test/rollProof.js';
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
] as const;

function setConfig({
  enabled,
  values = config,
  blue = blueMarket,
}: {
  enabled: boolean;
  values?: typeof config;
  blue?: Hex;
}) {
  return sdkCall(
    midnightBlueFallbackRollingSetConfig({
      chainId,
      user: account,
      midnightMarket,
      blueMarket: blue,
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

describe('midnight.roll_to_blue', () => {
  const intent = {
    action: 'midnight.roll_to_blue',
    chain_id: chainId,
    account,
    market: midnightMarket,
    blue_market: blueMarket,
    max_fee_bps: 0,
    assets: '1000',
    start: '1000',
  } as const satisfies CalldataIntent;
  const values = { ...config, start: 1000n, end: 1900n, incentiveAtEnd: 0n };
  const setup = setConfig({ enabled: true, values });
  const execute = roll({ user: account, values });
  const [midnight, blue] = authorizations;

  it('default: accepts each subset of ordered authorizations', () => {
    for (const grants of [[], [midnight], [blue], authorizations]) {
      const calls = [...grants, setup, execute];
      expect(verifyCalldata(intent, calls).map(({ functionName }) => functionName)).toEqual([
        ...(grants.includes(midnight) ? ['setIsAuthorized'] : []),
        ...(grants.includes(blue) ? ['setAuthorization'] : []),
        'setConfig',
        'roll',
      ]);
    }
  });

  it('default: authenticates one signed response and still checks the trusted amount', () => {
    const calls = [...authorizations, setup, execute].map((call, index) => ({
      ...call,
      id: String(index),
    }));
    const proof = rollProof(intent, calls);
    expect(verifyCalldata(intent, calls, { proof })).toHaveLength(4);
    expect(() => verifyCalldata({ ...intent, assets: '999' }, calls, { proof })).toThrow(
      CalldataAmountError,
    );
    expect(() => verifyCalldata(intent, calls.slice(1), { proof })).toThrow(CalldataProofError);
  });

  it('default: verifyActionResponse returns the ordered calls of a signed roll and its deadline', () => {
    const calls = [...authorizations, setup, execute].map((call, index) => ({
      ...call,
      id: String(index),
    }));
    const expiresAt = Number(intent.start) + 720;
    const proof = rollProof(intent, calls, { account: intent.account, expires_at: expiresAt });
    const result = verifyActionResponse({
      intent,
      request: proof.request,
      response: {
        status: proof.response.status,
        headers: {
          'content-type': proof.response.contentType,
          'x-request-id': proof.response.requestId,
          'morpho-action-proof': proof.header,
        },
        body: proof.response.body,
      },
      jwks: proof.jwks,
      now: proof.now,
    });
    expect(result.decision).toBe('approved');
    if (result.decision !== 'approved') return;
    expect(result.calls.map(({ call }) => call.id)).toEqual(['0', '1', '2', '3']);
    expect(result.calls.map(({ functionName }) => functionName)).toEqual([
      'setIsAuthorized',
      'setAuthorization',
      'setConfig',
      'roll',
    ]);
    expect(result.data.expires_at).toBe(expiresAt);
  });

  it('error: rejects missing, reordered, duplicate and extra calls', () => {
    for (const calls of [
      [setup],
      [execute],
      [execute, setup],
      [blue, midnight, setup, execute],
      [midnight, midnight, setup, execute],
      [setup, blue, execute],
      [setup, execute, execute],
      [...authorizations, setup, execute, execute],
    ]) {
      expect(() => verifyCalldata(intent, calls)).toThrow();
    }
  });

  it('error: requires enabling for the same account, markets and debt', () => {
    expect(() => verifyCalldata(intent, [setConfig({ enabled: false, values }), execute])).toThrow(
      CalldataCallError,
    );
    expect(() => verifyCalldata({ ...intent, account: borrower }, [setup, execute])).toThrow(
      CalldataRecipientError,
    );
    expect(() => verifyCalldata(intent, [setup, roll({ values })])).toThrow(CalldataRecipientError);
    expect(() => verifyCalldata({ ...intent, market: blueMarket }, [setup, execute])).toThrow(
      CalldataTargetError,
    );
    expect(() =>
      verifyCalldata({ ...intent, blue_market: midnightMarket }, [setup, execute]),
    ).toThrow(CalldataTargetError);
    const otherMarket = blueId({ ...blueMarketParams, lltv: 1n });
    const otherSetup = setConfig({ enabled: true, values, blue: otherMarket });
    expect(() =>
      verifyCalldata({ ...intent, blue_market: otherMarket }, [otherSetup, execute]),
    ).toThrow(CalldataTargetError);
    expect(() =>
      verifyCalldata(intent, [setup, roll({ values, user: account, assets: 999n })]),
    ).toThrow(CalldataAmountError);
  });

  it.each([{ start: '-1' }, { start: maxUint256.toString() }, { assets: '0' }, { assets: '1.5' }])(
    'error: rejects invalid terms %o',
    (change) => {
      expect(() => verifyCalldata({ ...intent, ...change }, [setup, execute])).toThrow(
        CalldataAmountError,
      );
    },
  );

  it.each([
    { start: 1001n },
    { end: 1901n },
    { incentiveAtStart: 1n, incentiveAtEnd: 1n },
    { incentiveAtEnd: 1n },
    { minRollableAssets: 1n },
  ])('error: neither call may change the manual terms %o', (change) => {
    const changed = { ...values, ...change };
    const changedSetup = setConfig({ enabled: true, values: changed });
    const changedRoll = roll({ user: account, values: changed });
    expect(() => verifyCalldata(intent, [changedSetup, changedRoll])).toThrow(CalldataAmountError);
    expect(() => verifyCalldata(intent, [setup, changedRoll])).toThrow(CalldataAmountError);
  });
});

it('default: standalone actions ignore an unrelated numeric start', () => {
  const setup = { ...setBlueFallbackRolling(true), start: 42 };
  const execute = { ...rollIntent, start: 42 };
  expect(verifyCalldata(setup, [setConfig({ enabled: true })])).toHaveLength(1);
  expect(verifyCalldata(execute, [roll()])).toHaveLength(1);
});
