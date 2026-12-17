import { MarketUtils as BlueMarketUtils } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { blueFallbackRollingAbi, MarketUtils, midnightAbi } from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import {
  createMockClient,
  expectReadCall,
  type MockClientHandle,
  mockRead,
} from '@morpho-org/test/mock';
import {
  type Address,
  decodeFunctionData,
  type Hex,
  maxUint128,
  maxUint256,
  zeroAddress,
} from 'viem';
import { base } from 'viem/chains';
import { assert, describe, expect, test } from 'vitest';

import {
  midnightAddresses,
  midnightChainId,
  midnightMarket,
  midnightMarketId,
  midnightTwoCollateralMarket,
} from '../../../test/fixtures/midnight.js';
import { getMidnightRollBlueMarketParams } from '../../actions/midnight/blueFallbackRolling.js';
import {
  InvalidBigIntInputError,
  InvalidBlueFallbackRollingConfigError,
  InvalidMidnightHexInputError,
  MidnightRollBlueMarketMismatchError,
  MidnightZeroOnBehalfError,
  MissingContractCodeError,
  NonPositiveInputError,
} from '../../types/index.js';
import { InvalidTransactionPlanError, ZeroAccountError } from '../error.js';
import { buildTransaction, buildTransactions } from '../plan.js';
import { parseTransactionPlan, serializeTransactionPlan } from '../serde.js';
import {
  prepareMidnightRoll,
  prepareMidnightSetBlueFallbackRolling,
  resolveMidnightRollPlan,
  resolveMidnightSetBlueFallbackRollingPlan,
  validateMidnightBlueFallbackRollingRollPlanAction,
  validateMidnightBlueFallbackRollingSetConfigPlanAction,
} from './blueFallbackRolling.js';

const chainId = midnightChainId;
const account = midnightAddresses.taker;
const keeper = '0x2222222222222222222222222222222222222222' as Address;
const rolling = getChainAddress(chainId, 'blueFallbackRolling');
const blue = getChainAddress(chainId, 'blue');
const now = 1_700_000_000n;
const blueMarketParams = getMidnightRollBlueMarketParams({
  chainId,
  market: midnightMarket,
  collateralIndex: 0n,
});
const blueMarket = BlueMarketUtils.getMarketId(blueMarketParams);
const config = {
  start: 1_000n,
  end: 2_000n,
  incentiveAtStart: 1n,
  incentiveAtEnd: 2n,
  minRollableAssets: 5n,
};
const setParams = {
  chainId,
  account,
  midnightMarket: midnightMarketId,
  blueMarket,
  config,
  enabled: true,
  now,
};
const rollParams = {
  chainId,
  account,
  midnightMarket,
  blueMarketParams,
  config,
  assets: 1_000n,
  now,
};

const clientWith = (state?: { readonly midnight: boolean; readonly blue: boolean }) => {
  const handle = createMockClient(base);
  if (state) {
    mockRead(handle, {
      address: midnightAddresses.midnight,
      abi: midnightAbi,
      functionName: 'isAuthorized',
      result: state.midnight,
    });
    mockRead(handle, {
      address: blue,
      abi: blueAbi,
      functionName: 'isAuthorized',
      result: state.blue,
    });
  }
  return handle;
};

const codeless = (handle: MockClientHandle<typeof base>) => {
  const defaultRequest = handle.request.getMockImplementation();
  assert(defaultRequest);
  handle.request.mockImplementation(async (args) => {
    if (args.method === 'eth_getCode' && args.params?.[0] === rolling) {
      return '0x';
    }
    return defaultRequest(args);
  });
  return handle;
};

const ethCalls = (handle: MockClientHandle<typeof base>) =>
  handle.request.mock.calls.filter(([args]) => args.method === 'eth_call').length;

describe('prepareMidnightSetBlueFallbackRolling', () => {
  test('default: missing authorizations become prerequisite steps before setConfig', async () => {
    const handle = clientWith({ midnight: false, blue: false });
    const plan = await prepareMidnightSetBlueFallbackRolling(handle.client, setParams);
    expect(
      expectReadCall(handle, {
        address: midnightAddresses.midnight,
        abi: midnightAbi,
        functionName: 'isAuthorized',
      }).map((call) => call.args),
    ).toEqual([[account, rolling]]);
    expect(
      expectReadCall(handle, { address: blue, abi: blueAbi, functionName: 'isAuthorized' }).map(
        (call) => call.args,
      ),
    ).toEqual([[account, rolling]]);

    expect(plan).toEqual({
      version: 2,
      chainId,
      account,
      expiresAt: Number(now + 7_200n),
      steps: [
        {
          id: 'midnightBlueFallbackRollingAuthorization',
          label: 'Authorize rolling on Midnight',
          action: {
            type: 'midnightBlueFallbackRollingAuthorization',
            inputs: { chainId, account },
          },
        },
        {
          id: 'midnightBlueFallbackRollingMorphoAuthorization',
          label: 'Authorize rolling on Morpho Blue',
          action: {
            type: 'midnightBlueFallbackRollingMorphoAuthorization',
            inputs: { chainId, account },
          },
        },
        {
          id: 'midnightBlueFallbackRollingSetConfig',
          label: 'Enable rolling to Morpho Blue',
          action: {
            type: 'midnightBlueFallbackRollingSetConfig',
            inputs: {
              chainId,
              account,
              midnightMarket: midnightMarketId,
              blueMarket,
              config,
              enabled: true,
            },
          },
        },
      ],
      signatureRequests: [],
    });
    expect(Object.isFrozen(plan.steps[2]!.action)).toBe(true);

    const [midnightAuth, blueAuth, setConfig] = buildTransactions(plan);
    assert(midnightAuth && blueAuth && setConfig);
    expect(midnightAuth.to).toBe(midnightAddresses.midnight);
    expect(decodeFunctionData({ abi: midnightAbi, data: midnightAuth.data })).toEqual({
      functionName: 'setIsAuthorized',
      args: [rolling, true, account],
    });
    expect(blueAuth.to).toBe(blue);
    expect(decodeFunctionData({ abi: blueAbi, data: blueAuth.data })).toEqual({
      functionName: 'setAuthorization',
      args: [rolling, true],
    });
    expect(setConfig.to).toBe(rolling);
    expect(setConfig.value).toBe(0n);
    expect(decodeFunctionData({ abi: blueFallbackRollingAbi, data: setConfig.data })).toEqual({
      functionName: 'setConfig',
      args: [account, midnightMarketId, blueMarket, 1_000n, 2_000n, 1n, 2n, 5n, true],
    });
  });

  test('behavior: only the missing authorization is added', async () => {
    const midnightOnly = await prepareMidnightSetBlueFallbackRolling(
      clientWith({ midnight: false, blue: true }).client,
      setParams,
    );
    expect(midnightOnly.steps.map((step) => step.action.type)).toEqual([
      'midnightBlueFallbackRollingAuthorization',
      'midnightBlueFallbackRollingSetConfig',
    ]);
    const blueOnly = await prepareMidnightSetBlueFallbackRolling(
      clientWith({ midnight: true, blue: false }).client,
      setParams,
    );
    expect(blueOnly.steps.map((step) => step.action.type)).toEqual([
      'midnightBlueFallbackRollingMorphoAuthorization',
      'midnightBlueFallbackRollingSetConfig',
    ]);
    const none = await prepareMidnightSetBlueFallbackRolling(
      clientWith({ midnight: true, blue: true }).client,
      setParams,
    );
    expect(none.steps.map((step) => step.action.type)).toEqual([
      'midnightBlueFallbackRollingSetConfig',
    ]);
  });

  test('behavior: disabling reads no authorization and stores enabled false', async () => {
    const handle = clientWith();
    const plan = await prepareMidnightSetBlueFallbackRolling(handle.client, {
      ...setParams,
      enabled: false,
    });
    expect(ethCalls(handle)).toBe(0);
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]!.label).toBe('Disable rolling to Morpho Blue');
    const [tx] = buildTransactions(plan);
    assert(tx);
    expect(decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data }).args.at(-1)).toBe(
      false,
    );
  });

  test('behavior: the calldata origin is appended to setConfig only', async () => {
    const origin = '0xdeadbeef';
    const plan = await prepareMidnightSetBlueFallbackRolling(
      clientWith({ midnight: false, blue: false }).client,
      { ...setParams, calldataOrigin: origin },
    );
    const plain = await prepareMidnightSetBlueFallbackRolling(
      clientWith({ midnight: false, blue: false }).client,
      setParams,
    );
    const [midnightAuth, blueAuth, setConfig] = buildTransactions(plan);
    const [plainMidnight, plainBlue, plainSetConfig] = buildTransactions(plain);
    expect(midnightAuth).toEqual(plainMidnight);
    expect(blueAuth).toEqual(plainBlue);
    expect(setConfig?.data).toBe(`${plainSetConfig?.data}${origin.slice(2)}`);
  });

  test('behavior: a serialized plan restores and builds the same transactions', async () => {
    const plan = await prepareMidnightSetBlueFallbackRolling(
      clientWith({ midnight: false, blue: false }).client,
      setParams,
    );
    const restored = parseTransactionPlan(serializeTransactionPlan(plan));
    expect(restored).toEqual(plan);
    expect(buildTransactions(restored)).toEqual(buildTransactions(plan));
  });

  test.each([
    {
      label: 'non-boolean enabled',
      patch: { enabled: 'true' },
      error: InvalidTransactionPlanError,
    },
    { label: 'missing config', patch: { config: undefined }, error: InvalidBigIntInputError },
    {
      label: 'number config field',
      patch: { config: { ...config, start: 1000 } },
      error: InvalidBigIntInputError,
    },
    {
      label: 'end not after start',
      patch: { config: { ...config, end: 1_000n } },
      error: InvalidBlueFallbackRollingConfigError,
    },
    {
      label: 'config above uint256',
      patch: { config: { ...config, end: maxUint256 + 1n } },
      error: InvalidBlueFallbackRollingConfigError,
    },
    {
      label: 'short market id',
      patch: { midnightMarket: '0x01' },
      error: InvalidMidnightHexInputError,
    },
    { label: 'zero account', patch: { account: zeroAddress }, error: ZeroAccountError },
  ])('error: $label is rejected before any request', async ({ patch, error }) => {
    const handle = clientWith();
    await expect(
      prepareMidnightSetBlueFallbackRolling(handle.client, { ...setParams, ...patch } as never),
    ).rejects.toBeInstanceOf(error);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test('error: MissingContractCodeError when BlueFallbackRolling has no code', async () => {
    await expect(
      prepareMidnightSetBlueFallbackRolling(
        codeless(clientWith({ midnight: true, blue: true })).client,
        setParams,
      ),
    ).rejects.toBeInstanceOf(MissingContractCodeError);
  });
});

describe('prepareMidnightRoll', () => {
  test('default: one roll step for the account, built through the roll builder', async () => {
    const handle = clientWith();
    const plan = await prepareMidnightRoll(handle.client, rollParams);
    expect(ethCalls(handle)).toBe(0);

    expect(plan.steps).toEqual([
      {
        id: 'midnightBlueFallbackRollingRoll',
        label: 'Roll to Morpho Blue',
        action: {
          type: 'midnightBlueFallbackRollingRoll',
          inputs: {
            chainId,
            account,
            market: MarketUtils.toStruct(midnightMarket),
            blueMarketParams: {
              loanToken: blueMarketParams.loanToken,
              collateralToken: blueMarketParams.collateralToken,
              oracle: blueMarketParams.oracle,
              irm: blueMarketParams.irm,
              lltv: blueMarketParams.lltv,
            },
            user: account,
            config,
            assets: 1_000n,
          },
        },
      },
    ]);
    const [tx] = buildTransactions(plan);
    assert(tx);
    expect(tx.to).toBe(rolling);
    expect(tx.value).toBe(0n);
    const decoded = decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data });
    expect(decoded.functionName).toBe('roll');
    expect(decoded.args.slice(1)).toEqual([
      blueMarketParams,
      account,
      1_000n,
      2_000n,
      1n,
      2n,
      5n,
      1_000n,
    ]);
    expect(MarketUtils.toId(decoded.args[0] as never)).toBe(midnightMarketId);
  });

  test('behavior: a third party rolls another borrower', async () => {
    const plan = await prepareMidnightRoll(clientWith().client, {
      ...rollParams,
      account: keeper,
      user: account,
    });
    expect(plan.account).toBe(keeper);
    const [tx] = buildTransactions(plan);
    assert(tx);
    expect(decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data }).args[2]).toBe(
      account,
    );
  });

  test('behavior: a serialized plan restores and builds the same transaction', async () => {
    const plan = await prepareMidnightRoll(clientWith().client, {
      ...rollParams,
      calldataOrigin: '0xdeadbeef',
    });
    const restored = parseTransactionPlan(serializeTransactionPlan(plan));
    expect(restored).toEqual(plan);
    expect(buildTransaction(restored, restored.steps[0]!)).toEqual(buildTransactions(plan)[0]);
    expect(buildTransactions(plan)[0]?.data.endsWith('deadbeef')).toBe(true);
  });

  const otherBlue = { ...blueMarketParams, lltv: blueMarketParams.lltv - 1n };
  test.each([
    { label: 'non-bigint assets', patch: { assets: 1 }, error: InvalidBigIntInputError },
    { label: 'zero assets', patch: { assets: 0n }, error: NonPositiveInputError },
    {
      label: 'non-bigint lltv',
      patch: { blueMarketParams: { ...blueMarketParams, lltv: 1 } },
      error: InvalidBigIntInputError,
    },
    {
      label: 'missing Blue market',
      patch: { blueMarketParams: undefined },
      error: InvalidTransactionPlanError,
    },
    {
      label: 'mismatched Blue market',
      patch: { blueMarketParams: otherBlue },
      error: MidnightRollBlueMarketMismatchError,
    },
    { label: 'zero user', patch: { user: zeroAddress }, error: MidnightZeroOnBehalfError },
    {
      label: 'non-bigint config field',
      patch: { config: { ...config, end: '2000' } },
      error: InvalidBigIntInputError,
    },
    {
      label: 'decreasing incentive',
      patch: { config: { ...config, incentiveAtStart: 3n } },
      error: InvalidBlueFallbackRollingConfigError,
    },
    { label: 'zero account', patch: { account: zeroAddress }, error: ZeroAccountError },
  ])('error: $label is rejected before any request', async ({ patch, error }) => {
    const handle = clientWith();
    await expect(
      prepareMidnightRoll(handle.client, { ...rollParams, ...patch } as never),
    ).rejects.toBeInstanceOf(error);
    expect(handle.request).not.toHaveBeenCalled();
  });

  test('behavior: any collateral of a multi-collateral market can be rolled into its Blue market', async () => {
    const market = midnightTwoCollateralMarket;
    const plan = await prepareMidnightRoll(clientWith().client, {
      ...rollParams,
      midnightMarket: market,
      blueMarketParams: getMidnightRollBlueMarketParams({ chainId, market, collateralIndex: 1n }),
    });
    expect(buildTransactions(plan)).toHaveLength(1);
  });

  test('error: MissingContractCodeError when BlueFallbackRolling has no code', async () => {
    await expect(
      prepareMidnightRoll(codeless(clientWith()).client, rollParams),
    ).rejects.toBeInstanceOf(MissingContractCodeError);
  });
});

describe('resolveMidnightSetBlueFallbackRollingPlan', () => {
  test('default: rebuilds the prepared setConfig action and names BlueFallbackRolling to authorize', async () => {
    const plan = await prepareMidnightSetBlueFallbackRolling(
      clientWith({ midnight: false, blue: false }).client,
      setParams,
    );
    const resolution = resolveMidnightSetBlueFallbackRollingPlan(setParams, now);
    expect(resolution.action).toEqual(plan.steps.at(-1)?.action);
    expect(resolution.rolling).toEqual({ authorized: rolling });
    expect(resolution.intent.expiresAt).toBe(plan.expiresAt);
  });

  test('behavior: disabling needs no authorization', () => {
    expect(
      resolveMidnightSetBlueFallbackRollingPlan({ ...setParams, enabled: false }, now).rolling,
    ).toBeUndefined();
  });

  test.each([
    ['enabled is not a boolean', { enabled: 1 }, InvalidTransactionPlanError],
    ['the account is zero', { account: zeroAddress }, ZeroAccountError],
    ['a market id is not bytes32', { blueMarket: '0x01' }, InvalidMidnightHexInputError],
    [
      'the configuration reverts',
      { config: { ...config, start: 3_000n } },
      InvalidBlueFallbackRollingConfigError,
    ],
  ])('error: rejects like the prepare function when %s', async (_, override, error) => {
    const params = { ...setParams, ...override } as typeof setParams;
    expect(() => resolveMidnightSetBlueFallbackRollingPlan(params, now)).toThrow(error);
    await expect(
      prepareMidnightSetBlueFallbackRolling(
        clientWith({ midnight: true, blue: true }).client,
        params,
      ),
    ).rejects.toBeInstanceOf(error);
  });
});

describe('resolveMidnightRollPlan', () => {
  test('default: rebuilds the prepared roll action with no permission', async () => {
    const plan = await prepareMidnightRoll(clientWith().client, rollParams);
    const resolution = resolveMidnightRollPlan(rollParams, now);
    expect(resolution.action).toEqual(plan.steps[0]?.action);
    expect(resolution).not.toHaveProperty('rolling');
    expect(resolution.intent.expiresAt).toBe(plan.expiresAt);
  });

  test('behavior: a third-party roll stores the borrower as user', () => {
    expect(
      resolveMidnightRollPlan({ ...rollParams, account: keeper, user: account }, now).action.inputs,
    ).toMatchObject({ account: keeper, user: account });
  });

  test.each([
    ['assets is not a bigint', { assets: 1 }, InvalidBigIntInputError],
    ['assets is zero', { assets: 0n }, NonPositiveInputError],
    ['the account is zero', { account: zeroAddress }, ZeroAccountError],
  ])('error: rejects like the prepare function when %s', async (_, override, error) => {
    const params = { ...rollParams, ...override } as typeof rollParams;
    expect(() => resolveMidnightRollPlan(params, now)).toThrow(error);
    await expect(prepareMidnightRoll(clientWith().client, params)).rejects.toBeInstanceOf(error);
  });
});

describe('stored rolling plan validation', () => {
  const setAction = async () =>
    (
      await prepareMidnightSetBlueFallbackRolling(
        clientWith({ midnight: true, blue: true }).client,
        setParams,
      )
    ).steps[0]!.action as unknown as Record<string, unknown> & { inputs: Record<string, unknown> };
  const rollAction = async () =>
    (await prepareMidnightRoll(clientWith().client, rollParams)).steps[0]!
      .action as unknown as Record<string, unknown> & { inputs: Record<string, unknown> };

  test.each([
    { label: 'non-boolean enabled', patch: { enabled: 1 } },
    { label: 'short blue market id', patch: { blueMarket: '0x01' as Hex } },
    { label: 'config field above uint256', patch: { config: { ...config, end: maxUint256 + 1n } } },
    { label: 'missing config', patch: { config: undefined } },
  ])('error: a stored setConfig with $label is rejected', async ({ patch }) => {
    const action = await setAction();
    expect(() =>
      validateMidnightBlueFallbackRollingSetConfigPlanAction(
        { ...action, inputs: { ...action.inputs, ...patch } },
        '$.steps[0].action',
      ),
    ).toThrow(InvalidTransactionPlanError);
  });

  test.each([
    { label: 'assets above uint128', patch: { assets: maxUint128 + 1n } },
    { label: 'malformed user', patch: { user: '0x1234' } },
    {
      label: 'malformed Blue oracle',
      patch: { blueMarketParams: { ...blueMarketParams, oracle: '0x1' } },
    },
    { label: 'non-bigint config field', patch: { config: { ...config, start: 1 } } },
    { label: 'missing market', patch: { market: undefined } },
  ])('error: a stored roll with $label is rejected', async ({ patch }) => {
    const action = await rollAction();
    expect(() =>
      validateMidnightBlueFallbackRollingRollPlanAction(
        { ...action, inputs: { ...action.inputs, ...patch } },
        '$.steps[0].action',
      ),
    ).toThrow(InvalidTransactionPlanError);
  });

  test('error: rolling steps reject signature references', async () => {
    const plan = await prepareMidnightSetBlueFallbackRolling(
      clientWith({ midnight: false, blue: false }).client,
      setParams,
    );
    for (const index of [0, 1, 2]) {
      const steps = plan.steps.map((step, i) =>
        i === index ? { ...step, action: { ...step.action, signatureRequestIds: {} } } : step,
      );
      expect(() =>
        parseTransactionPlan(serializeTransactionPlan({ ...plan, steps } as never)),
      ).toThrow(InvalidTransactionPlanError);
    }
  });
});
