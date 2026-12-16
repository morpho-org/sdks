import { MarketUtils as BlueMarketUtils } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { blueFallbackRollingAbi, MarketUtils, midnightAbi } from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, type MockClientHandle, mockRead } from '@morpho-org/test/mock';
import { type Chain, decodeFunctionData, maxUint256 } from 'viem';
import { describe, expect, test } from 'vitest';

import type { MorphoClientType } from '../../types/client.js';

import {
  midnightAddresses,
  midnightChainId,
  midnightMarket,
  midnightMarketId,
} from '../../../test/fixtures/midnight.js';
import { getMidnightRollBlueMarketParams } from '../../actions/midnight/blueFallbackRolling.js';
import { InvalidBlueFallbackRollingConfigError } from '../../types/index.js';
import { MorphoMidnight } from './midnight.js';

const chain = {
  id: midnightChainId,
  name: 'Midnight Test',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['http://localhost'] } },
} as const satisfies Chain;
type Handle = MockClientHandle<typeof chain>;

const user = midnightAddresses.taker;
const rolling = getChainAddress(midnightChainId, 'blueFallbackRolling');
const blue = getChainAddress(midnightChainId, 'blue');
const blueMarketParams = getMidnightRollBlueMarketParams({
  chainId: midnightChainId,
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

const sdk = (handle: Handle) =>
  new MorphoMidnight(
    { viemClient: handle.client, options: {} } as unknown as MorphoClientType,
    midnightChainId,
  );

const mockAuthorizations = (
  handle: Handle,
  state: { readonly midnight: boolean; readonly blue: boolean },
) => {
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
};

const setBlueFallbackRolling = (handle: Handle, enabled: boolean) =>
  sdk(handle).setBlueFallbackRolling({
    accountAddress: user,
    midnightMarket: midnightMarketId,
    blueMarket,
    config,
    enabled,
  });

describe('MorphoMidnight.setBlueFallbackRolling', () => {
  test('default', async () => {
    const handle = createMockClient(chain);
    mockAuthorizations(handle, { midnight: false, blue: false });
    const output = setBlueFallbackRolling(handle, true);
    const requirements = await output.getRequirements();
    expect(
      requirements.map((requirement) => 'action' in requirement && requirement.action.type),
    ).toEqual(['midnightAuthorization', 'blueAuthorization']);
    const tx = output.buildTx();
    expect(tx.to).toBe(rolling);
    expect(decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data }).args).toEqual([
      user,
      midnightMarketId,
      blueMarket,
      1_000n,
      2_000n,
      1n,
      2n,
      5n,
      true,
    ]);
  });

  test('behavior: returns no requirements once both authorizations are granted', async () => {
    const handle = createMockClient(chain);
    mockAuthorizations(handle, { midnight: true, blue: true });
    expect(await setBlueFallbackRolling(handle, true).getRequirements()).toEqual([]);
  });

  test('behavior: disabling encodes enabled = false and reads nothing', async () => {
    const handle = createMockClient(chain);
    const output = setBlueFallbackRolling(handle, false);
    expect(await output.getRequirements()).toEqual([]);
    expect(handle.request).not.toHaveBeenCalled();
    expect(output.buildTx().action.args).toMatchObject({ config, enabled: false });
  });

  test('error: InvalidBlueFallbackRollingConfigError', () => {
    expect(() =>
      sdk(createMockClient(chain)).setBlueFallbackRolling({
        accountAddress: user,
        midnightMarket: midnightMarketId,
        blueMarket,
        config: { ...config, end: config.start },
        enabled: true,
      }),
    ).toThrow(InvalidBlueFallbackRollingConfigError);
  });
});

describe('MorphoMidnight.roll', () => {
  test('default', async () => {
    const handle = createMockClient(chain);
    const output = sdk(handle).roll({
      midnightMarket,
      blueMarketParams,
      user,
      config,
      assets: 1_000n,
    });
    expect(await output.getRequirements()).toEqual([]);
    expect(handle.request).not.toHaveBeenCalled();
    const tx = output.buildTx();
    expect(tx.to).toBe(rolling);
    const decoded = decodeFunctionData({ abi: blueFallbackRollingAbi, data: tx.data });
    expect(decoded.functionName).toBe('roll');
    expect(decoded.args).toEqual([
      MarketUtils.toStruct(midnightMarket),
      blueMarketParams,
      user,
      1_000n,
      2_000n,
      1n,
      2n,
      5n,
      1_000n,
    ]);
    expect(tx.action.args).toMatchObject({ blueMarket, collateralIndex: 0n, assets: 1_000n });
  });

  test('behavior: encodes a full-debt configuration unchanged', () => {
    const fullDebt = { ...config, minRollableAssets: maxUint256 };
    const tx = sdk(createMockClient(chain))
      .roll({ midnightMarket, blueMarketParams, user, config: fullDebt, assets: 1n })
      .buildTx();
    expect(tx.action.args.config).toEqual(fullDebt);
  });
});
