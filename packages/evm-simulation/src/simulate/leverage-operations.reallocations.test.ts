import type { LeverageReallocation } from '@morpho-org/morpho-sdk';

import { type MarketId, MarketUtils } from '@morpho-org/blue-sdk';
import { zeroExLeverageBundlesV1Abi } from '@morpho-org/morpho-sdk/abis';
import { encodeFunctionData, type Hex, pad, zeroAddress } from 'viem';
import { expect, test } from 'vitest';

import type { LeverageOperationLimit } from '../limits.js';

import { LeverageOperationMismatchError } from '../errors.js';
import { encodeZeroExExec } from '../test-helpers/zero-ex-leverage.js';
import { matchLeverageCall } from './leverage-operations.js';

const owner = pad('0x01', { size: 20 });
const bundle = pad('0x02', { size: 20 });
const settler = pad('0x03', { size: 20 });
const marketParams = {
  loanToken: zeroAddress,
  collateralToken: pad('0x04', { size: 20 }),
  oracle: pad('0xab', { size: 20 }),
  irm: zeroAddress,
  lltv: 860_000_000_000_000_000n,
};
const marketId = MarketUtils.getMarketId(marketParams);
const sourceMarketParams = { ...marketParams, lltv: 770_000_000_000_000_000n };
const allocation: LeverageReallocation = {
  vault: pad('0x05', { size: 20 }),
  adapter: pad('0x06', { size: 20 }),
  marketParams,
  fromIdle: false,
  sourceAdapter: pad('0x07', { size: 20 }),
  sourceMarketParams,
  assets: 1n,
  penalty: 0n,
};
const limit = {
  type: 'blueLever',
  marketId: `0x${marketId.slice(2).toUpperCase()}` as MarketId,
  account: owner,
  inputs: { collateralAssets: 1n, loanAssets: 0n },
  zeroExQuote: {
    mode: 'exactOutput',
    settler,
    sellToken: marketParams.loanToken,
    buyToken: marketParams.collateralToken,
    maxSellAmount: 1n,
    buyAmount: 1n,
  },
} satisfies LeverageOperationLimit;

const match = (reallocations: readonly LeverageReallocation[], swapData: Hex) =>
  matchLeverageCall({
    limit,
    owner,
    bundle,
    wNative: undefined,
    transactions: [
      {
        from: owner,
        to: bundle,
        value: 0n,
        data: encodeFunctionData({
          abi: zeroExLeverageBundlesV1Abi,
          functionName: 'zeroExLeverageBundlesV1Lever',
          args: [marketParams, 1n, 0n, 1n, 1n, swapData, 0n, reallocations, 0n, 1n, zeroAddress],
        }),
      },
    ],
  });

test('matches allocations into the declared market from a distinct source market', () => {
  expect(match([allocation], encodeZeroExExec(settler)).transactionIndex).toBe(0);
});

test('reports the index of an inconsistent destination before checking swap data', () => {
  expect(() =>
    match([allocation, { ...allocation, marketParams: sourceMarketParams }], '0x'),
  ).toThrow(
    expect.objectContaining({
      name: LeverageOperationMismatchError.name,
      reason: 'calldata',
      transactionIndex: 0,
      field: 'reallocations[1].marketParams',
    }),
  );
});
