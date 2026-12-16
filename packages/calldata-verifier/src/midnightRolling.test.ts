import type { Address, Hex } from 'viem';

import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { blueFallbackRollingAbi, MarketUtils, midnightAbi } from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { marketParamsAbi } from '@morpho-org/morpho-ts/abis';
import { encodeAbiParameters, encodeFunctionData, keccak256 } from 'viem';
import { describe, expect, it } from 'vitest';

import type { CalldataCall, CalldataIntent } from './types.js';

import {
  CalldataAmountError,
  CalldataCallError,
  CalldataChainError,
  CalldataDecodeError,
  CalldataRecipientError,
  CalldataTargetError,
  verifyCalldata,
} from './index.js';
import { account, chainId, market } from './test/midnightSdk.js';

const rolling = getChainAddress(chainId, 'blueFallbackRolling');
const other = '0x3000000000000000000000000000000000000003' as const;
const borrower = '0x4000000000000000000000000000000000000004' as const;
const [collateral] = market.collateralParams;
const marketStruct = { ...market, chainId: BigInt(chainId) };
type BlueParams = {
  readonly loanToken: Address;
  readonly collateralToken: Address;
  readonly oracle: Address;
  readonly irm: Address;
  readonly lltv: bigint;
};
const blueParams: BlueParams = {
  loanToken: market.loanToken,
  collateralToken: collateral.token,
  oracle: collateral.oracle,
  irm: getChainAddress(chainId, 'adaptiveCurveIrm'),
  lltv: collateral.lltv,
};
const config = {
  start: 1_000n,
  end: 50_000n,
  incentiveAtStart: 10n ** 15n,
  incentiveAtEnd: 10n ** 16n,
  minRollableAssets: 5_000n,
};
type Config = typeof config;
const blueId = (params: BlueParams) => keccak256(encodeAbiParameters([marketParamsAbi], [params]));

function trustedConfig(values: Partial<Config> = {}) {
  const merged = { ...config, ...values };
  return {
    start: merged.start.toString(),
    end: merged.end.toString(),
    incentive_at_start: merged.incentiveAtStart.toString(),
    incentive_at_end: merged.incentiveAtEnd.toString(),
    min_rollable_assets: merged.minRollableAssets.toString(),
  };
}

const common = {
  chain_id: chainId,
  account,
  market: MarketUtils.toId(market) as Hex,
  blue_market: blueId(blueParams),
  config: trustedConfig(),
  max_fee_bps: 0,
} as const;
const setBlueFallbackRollingIntent = (enabled: boolean, values: Partial<Config> = {}) =>
  ({
    ...common,
    action: 'midnight.set_blue_fallback_rolling',
    enabled,
    config: trustedConfig(values),
  }) as const satisfies CalldataIntent;
const rollIntent = {
  ...common,
  action: 'midnight.roll',
  user: borrower,
  assets: '1000',
} as const satisfies CalldataIntent;

function apiCall(id: string, to: Address, data: Hex, value = '0'): CalldataCall {
  return { id, kind: id, to, data, value };
}

function midnightAuthorization({
  authorized = rolling as Address,
  isAuthorized = true,
  onBehalf = account as Address,
} = {}) {
  return apiCall(
    'midnight_authorization',
    getChainAddress(chainId, 'midnight'),
    encodeFunctionData({
      abi: midnightAbi,
      functionName: 'setIsAuthorized',
      args: [authorized, isAuthorized, onBehalf],
    }),
  );
}

function blueAuthorization({ authorized = rolling as Address, isAuthorized = true } = {}) {
  return apiCall(
    'blue_authorization',
    getChainAddress(chainId, 'blue'),
    encodeFunctionData({
      abi: blueAbi,
      functionName: 'setAuthorization',
      args: [authorized, isAuthorized],
    }),
  );
}

function setConfig({
  enabled,
  user = account as Address,
  midnightId = common.market as Hex,
  blue = common.blue_market as Hex,
  values = {},
  to = rolling as Address,
  value = '0',
}: {
  enabled: boolean;
  user?: Address;
  midnightId?: Hex;
  blue?: Hex;
  values?: Partial<Config>;
  to?: Address;
  value?: string;
}) {
  const { start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets } = {
    ...config,
    ...values,
  };
  return apiCall(
    'set_config',
    to,
    encodeFunctionData({
      abi: blueFallbackRollingAbi,
      functionName: 'setConfig',
      args: [
        user,
        midnightId,
        blue,
        start,
        end,
        incentiveAtStart,
        incentiveAtEnd,
        minRollableAssets,
        enabled,
      ],
    }),
    value,
  );
}

function roll({
  midnightMarket = marketStruct,
  blue = blueParams,
  user = borrower as Address,
  values = {},
  assets = 1_000n,
  to = rolling as Address,
  value = '0',
}: {
  midnightMarket?: typeof marketStruct;
  blue?: BlueParams;
  user?: Address;
  values?: Partial<Config>;
  assets?: bigint;
  to?: Address;
  value?: string;
} = {}) {
  const { start, end, incentiveAtStart, incentiveAtEnd, minRollableAssets } = {
    ...config,
    ...values,
  };
  return apiCall(
    'roll',
    to,
    encodeFunctionData({
      abi: blueFallbackRollingAbi,
      functionName: 'roll',
      args: [
        midnightMarket,
        blue,
        user,
        start,
        end,
        incentiveAtStart,
        incentiveAtEnd,
        minRollableAssets,
        assets,
      ],
    }),
    value,
  );
}

const CONFIG_TAMPERS = [
  ['config.start', { start: config.start + 1n }],
  ['config.end', { end: config.end + 1n }],
  ['config.incentive_at_start', { incentiveAtStart: config.incentiveAtStart - 1n }],
  ['config.incentive_at_end', { incentiveAtEnd: config.incentiveAtEnd + 1n }],
  ['config.min_rollable_assets', { minRollableAssets: config.minRollableAssets + 1n }],
] as const;

describe('midnight.set_blue_fallback_rolling', () => {
  describe.each([true, false])('enabled: %s', (enabled) => {
    const intent = setBlueFallbackRollingIntent(enabled);
    const configure = (options: Omit<Parameters<typeof setConfig>[0], 'enabled'> = {}) =>
      setConfig({ enabled, ...options });

    it('default: verifies a lone setConfig', () => {
      const verified = verifyCalldata(intent, [configure()]);
      expect(verified.map(({ functionName }) => functionName)).toEqual(['setConfig']);
      expect(Object.isFrozen(verified)).toBe(true);
    });

    it('error: CalldataChainError on a chain without BlueFallbackRolling', () => {
      expect(() => verifyCalldata({ ...intent, chain_id: 534352 }, [configure()])).toThrow(
        expect.objectContaining({ constructor: CalldataChainError, field: 'blueFallbackRolling' }),
      );
    });

    it('error: CalldataCallError on no call', () => {
      expect(() => verifyCalldata(intent, [])).toThrow(
        expect.objectContaining({ constructor: CalldataCallError, field: 'calls' }),
      );
    });

    it('error: rejects a second setConfig', () => {
      expect(() => verifyCalldata(intent, [configure(), configure()])).toThrow(
        expect.objectContaining(
          enabled
            ? { constructor: CalldataTargetError, field: 'to' }
            : { constructor: CalldataCallError, field: 'calls' },
        ),
      );
    });

    it('error: CalldataTargetError on another target', () => {
      expect(() => verifyCalldata(intent, [configure({ to: other })])).toThrow(
        expect.objectContaining({ constructor: CalldataTargetError, field: 'to' }),
      );
    });

    it('error: CalldataDecodeError on an unknown selector', () => {
      expect(() => verifyCalldata(intent, [{ ...configure(), data: '0xdeadbeef' }])).toThrow(
        CalldataDecodeError,
      );
    });

    it('error: CalldataCallError on another BlueFallbackRolling function', () => {
      expect(() => verifyCalldata(intent, [roll()])).toThrow(
        expect.objectContaining({ constructor: CalldataCallError, field: 'function' }),
      );
    });

    it('error: CalldataAmountError on native value', () => {
      expect(() => verifyCalldata(intent, [configure({ value: '1' })])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'value' }),
      );
    });

    it('error: CalldataRecipientError on another user', () => {
      expect(() => verifyCalldata(intent, [configure({ user: other })])).toThrow(
        expect.objectContaining({ constructor: CalldataRecipientError, field: 'user' }),
      );
    });

    it('error: CalldataTargetError on another Midnight market', () => {
      expect(() => verifyCalldata(intent, [configure({ midnightId: keccak256('0x01') })])).toThrow(
        expect.objectContaining({ constructor: CalldataTargetError, field: 'market' }),
      );
    });

    it('error: CalldataTargetError on another Blue market', () => {
      expect(() =>
        verifyCalldata(intent, [configure({ blue: blueId({ ...blueParams, lltv: 1n }) })]),
      ).toThrow(
        expect.objectContaining({ constructor: CalldataTargetError, field: 'blue_market' }),
      );
    });

    it('error: CalldataCallError on the opposite enabled flag', () => {
      expect(() => verifyCalldata(setBlueFallbackRollingIntent(!enabled), [configure()])).toThrow(
        expect.objectContaining({ constructor: CalldataCallError, field: 'enabled' }),
      );
    });

    it.each(CONFIG_TAMPERS)(
      'error: CalldataAmountError when setConfig differs from the trusted %s',
      (field, values) => {
        expect(() => verifyCalldata(intent, [configure({ values })])).toThrow(
          expect.objectContaining({ constructor: CalldataAmountError, field }),
        );
      },
    );

    it.each([
      ['config.end', { end: config.start }],
      ['config.incentive_at_start', { incentiveAtStart: config.incentiveAtEnd + 1n }],
      ['config.incentive_at_end', { incentiveAtStart: 0n, incentiveAtEnd: 10n ** 18n + 1n }],
    ] as const)('error: CalldataAmountError on a %s setConfig would revert on', (field, values) => {
      expect(() =>
        verifyCalldata(setBlueFallbackRollingIntent(enabled, values), [configure({ values })]),
      ).toThrow(expect.objectContaining({ constructor: CalldataAmountError, field }));
    });

    it('error: CalldataAmountError on a missing or malformed trusted config', () => {
      const { config: _, ...missing } = intent;
      expect(() =>
        // @ts-expect-error Test an intent without its required config.
        verifyCalldata(missing, [configure()]),
      ).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'config.start' }),
      );
      expect(() =>
        verifyCalldata({ ...intent, config: { ...intent.config, end: '0x10' } }, [configure()]),
      ).toThrow(expect.objectContaining({ constructor: CalldataAmountError, field: 'config.end' }));
    });
  });

  it('behavior: accepts any configuration setConfig accepts', () => {
    const values = { start: 0n, end: 1n, incentiveAtStart: 10n ** 18n, incentiveAtEnd: 10n ** 18n };
    expect(
      verifyCalldata(setBlueFallbackRollingIntent(true, values), [
        setConfig({ enabled: true, values }),
      ]),
    ).toHaveLength(1);
  });

  it('error: CalldataCallError on a non-boolean enabled', () => {
    expect(() =>
      verifyCalldata(
        { ...setBlueFallbackRollingIntent(true), enabled: 'true' as unknown as boolean },
        [setConfig({ enabled: true })],
      ),
    ).toThrow(expect.objectContaining({ constructor: CalldataCallError, field: 'enabled' }));
  });

  describe('authorizations', () => {
    const intent = setBlueFallbackRollingIntent(true);
    const configure = () => setConfig({ enabled: true });

    it.each([
      ['a Midnight authorization', [midnightAuthorization()]],
      ['a Blue authorization', [blueAuthorization()]],
      ['both authorizations', [midnightAuthorization(), blueAuthorization()]],
    ])('default: verifies %s before an enabling setConfig', (_, prerequisites) => {
      expect(
        verifyCalldata(intent, [...prerequisites, configure()]).map(
          ({ functionName }) => functionName,
        ),
      ).toEqual([
        ...prerequisites.map(({ id }) =>
          id === 'blue_authorization' ? 'setAuthorization' : 'setIsAuthorized',
        ),
        'setConfig',
      ]);
    });

    it.each([
      ['a Midnight authorization', midnightAuthorization()],
      ['a Blue authorization', blueAuthorization()],
    ])('error: CalldataCallError on %s before a disabling setConfig', (_, prerequisite) => {
      expect(() =>
        verifyCalldata(setBlueFallbackRollingIntent(false), [
          prerequisite,
          setConfig({ enabled: false }),
        ]),
      ).toThrow(expect.objectContaining({ constructor: CalldataCallError, field: 'calls' }));
    });

    it('error: CalldataCallError on more than two prerequisites', () => {
      expect(() =>
        verifyCalldata(intent, [
          midnightAuthorization(),
          blueAuthorization(),
          blueAuthorization(),
          configure(),
        ]),
      ).toThrow(expect.objectContaining({ constructor: CalldataCallError, field: 'calls' }));
    });

    it.each([
      ['duplicate Midnight authorizations', [midnightAuthorization(), midnightAuthorization()]],
      ['duplicate Blue authorizations', [blueAuthorization(), blueAuthorization()]],
      [
        'a Blue authorization before the Midnight one',
        [blueAuthorization(), midnightAuthorization()],
      ],
      ['a Midnight revocation', [midnightAuthorization({ isAuthorized: false })]],
      ['a Blue revocation', [blueAuthorization({ isAuthorized: false })]],
    ])('error: CalldataCallError on %s', (_, prerequisites) => {
      expect(() => verifyCalldata(intent, [...prerequisites, configure()])).toThrow(
        expect.objectContaining({ constructor: CalldataCallError, field: 'authorization' }),
      );
    });

    it('error: CalldataCallError on another Midnight function', () => {
      const call = {
        ...midnightAuthorization(),
        data: encodeFunctionData({ abi: midnightAbi, functionName: 'multicall', args: [[]] }),
      };
      expect(() => verifyCalldata(intent, [call, configure()])).toThrow(
        expect.objectContaining({ constructor: CalldataCallError, field: 'authorization' }),
      );
    });

    it.each([
      [
        'Midnight',
        midnightAuthorization({ authorized: getChainAddress(chainId, 'midnightBundlesV2') }),
      ],
      ['Blue', blueAuthorization({ authorized: other })],
    ])('error: CalldataTargetError on a %s authorization of another operator', (_, call) => {
      expect(() => verifyCalldata(intent, [call, configure()])).toThrow(
        expect.objectContaining({
          constructor: CalldataTargetError,
          field: 'authorization.spender',
        }),
      );
    });

    it('error: CalldataRecipientError on a Midnight authorization for another owner', () => {
      expect(() =>
        verifyCalldata(intent, [midnightAuthorization({ onBehalf: other }), configure()]),
      ).toThrow(
        expect.objectContaining({ constructor: CalldataRecipientError, field: 'on_behalf' }),
      );
    });

    it('error: CalldataTargetError on an unknown prerequisite target', () => {
      expect(() =>
        verifyCalldata(intent, [{ ...blueAuthorization(), to: other }, configure()]),
      ).toThrow(expect.objectContaining({ constructor: CalldataTargetError, field: 'to' }));
    });

    it.each([
      ['Midnight', midnightAuthorization()],
      ['Blue', blueAuthorization()],
    ])('error: CalldataAmountError on native value in the %s authorization', (_, call) => {
      expect(() => verifyCalldata(intent, [{ ...call, value: '1' }, configure()])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'value' }),
      );
    });
  });
});

describe('midnight.roll', () => {
  it('default: verifies a roll sent by any account for the trusted user', () => {
    const verified = verifyCalldata(rollIntent, [roll()]);
    expect(verified.map(({ functionName }) => functionName)).toEqual(['roll']);
    expect(Object.isFrozen(verified)).toBe(true);
    expect(verifyCalldata({ ...rollIntent, account: borrower }, [roll()])).toHaveLength(1);
  });

  it('error: CalldataChainError on a chain without BlueFallbackRolling', () => {
    expect(() => verifyCalldata({ ...rollIntent, chain_id: 534352 }, [roll()])).toThrow(
      expect.objectContaining({ constructor: CalldataChainError, field: 'blueFallbackRolling' }),
    );
  });

  it.each([
    ['no call', []],
    ['two rolls', [roll(), roll()]],
    ['a setConfig before the roll', [setConfig({ enabled: true }), roll()]],
    ['an authorization before the roll', [midnightAuthorization(), roll()]],
  ])('error: CalldataCallError on %s', (_, calls) => {
    expect(() => verifyCalldata(rollIntent, calls)).toThrow(
      expect.objectContaining({ constructor: CalldataCallError, field: 'calls' }),
    );
  });

  it('error: CalldataTargetError on another target', () => {
    expect(() => verifyCalldata(rollIntent, [roll({ to: other })])).toThrow(
      expect.objectContaining({ constructor: CalldataTargetError, field: 'to' }),
    );
  });

  it('error: CalldataDecodeError on an unknown selector', () => {
    expect(() => verifyCalldata(rollIntent, [{ ...roll(), data: '0xdeadbeef' }])).toThrow(
      CalldataDecodeError,
    );
  });

  it('error: CalldataCallError on another BlueFallbackRolling function', () => {
    expect(() =>
      verifyCalldata(rollIntent, [{ ...setConfig({ enabled: true }), id: 'roll' }]),
    ).toThrow(expect.objectContaining({ constructor: CalldataCallError, field: 'function' }));
  });

  it('error: CalldataAmountError on native value', () => {
    expect(() => verifyCalldata(rollIntent, [roll({ value: '1' })])).toThrow(
      expect.objectContaining({ constructor: CalldataAmountError, field: 'value' }),
    );
  });

  it.each([
    ['another market', { ...marketStruct, maturity: marketStruct.maturity + 1n }],
    ['another Midnight deployment', { ...marketStruct, midnight: other }],
    ['another chain', { ...marketStruct, chainId: 8453n }],
  ])('error: CalldataTargetError on %s', (_, midnightMarket) => {
    expect(() => verifyCalldata(rollIntent, [roll({ midnightMarket })])).toThrow(
      expect.objectContaining({ constructor: CalldataTargetError, field: 'market' }),
    );
  });

  it('error: CalldataTargetError on another trusted Midnight market', () => {
    expect(() => verifyCalldata({ ...rollIntent, market: keccak256('0x01') }, [roll()])).toThrow(
      expect.objectContaining({ constructor: CalldataTargetError, field: 'market' }),
    );
  });

  it.each([
    ['loan token', { ...blueParams, loanToken: other }],
    ['collateral token', { ...blueParams, collateralToken: other }],
    ['oracle', { ...blueParams, oracle: other }],
    ['IRM', { ...blueParams, irm: other }],
    ['LLTV', { ...blueParams, lltv: blueParams.lltv - 1n }],
  ])('error: CalldataTargetError on a Blue market with another %s', (_, blue) => {
    expect(() => verifyCalldata(rollIntent, [roll({ blue })])).toThrow(
      expect.objectContaining({ constructor: CalldataTargetError, field: 'blue_market' }),
    );
  });

  it('error: CalldataRecipientError on another user', () => {
    expect(() => verifyCalldata(rollIntent, [roll({ user: account })])).toThrow(
      expect.objectContaining({ constructor: CalldataRecipientError, field: 'user' }),
    );
  });

  it.each(CONFIG_TAMPERS)(
    'error: CalldataAmountError when roll differs from the trusted %s',
    (field, values) => {
      expect(() => verifyCalldata(rollIntent, [roll({ values })])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field }),
      );
    },
  );

  it.each([['999'], ['1001'], ['0x3e8'], ['']])(
    'error: CalldataAmountError on trusted assets %j',
    (assets) => {
      expect(() => verifyCalldata({ ...rollIntent, assets }, [roll()])).toThrow(
        expect.objectContaining({ constructor: CalldataAmountError, field: 'assets' }),
      );
    },
  );
});
