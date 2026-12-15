import { MarketParams } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { addressesRegistry, getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { decodeFunctionData, erc20Abi, maxUint256 } from 'viem';
import { base, mainnet } from 'viem/chains';
import { expect, test } from 'vitest';

import { VaultV2BlueReallocationData } from '../../src/entities/vaultV2BlueReallocationData.js';
import {
  buildTransactions,
  ChainIdMismatchError,
  getPendingSignatureRequests,
  morphoViemExtension,
  NegativeInputError,
  parseTransactionPlan,
  prepareBlueLever,
  serializeTransactionPlan,
} from '../../src/index.js';
import { makeLeverData, makeLeverPlanInput } from '../fixtures/lever.js';
import {
  encodeZeroExSwapData,
  registerZeroExFixtureBundle,
  zeroExFixture,
} from '../fixtures/zeroExQuote.js';

registerZeroExFixtureBundle();

test('rejects a wrong-chain RPC with deployed targets before reading permissions', async () => {
  const { client, request } = createMockClient(base);
  const respond = request.getMockImplementation();
  request.mockImplementation(async (call) =>
    call.method === 'eth_chainId' ? '0x1' : respond?.(call),
  );
  await expect(prepareBlueLever(client, makeLeverPlanInput())).rejects.toBeInstanceOf(
    ChainIdMismatchError,
  );
  expect(request.mock.calls.map(([call]) => call.method)).not.toContain('eth_call');
});

test.each([
  { allowance: 0n, authorized: false, borrows: true, approvals: 2 },
  { allowance: maxUint256, authorized: true, borrows: true, approvals: 0 },
  { allowance: 0n, authorized: false, borrows: false, approvals: 2 },
])(
  'matches entity calldata with $approvals exact approvals and borrows=$borrows',
  async ({ allowance, authorized, borrows, approvals }) => {
    const params = makeLeverPlanInput();
    if (!borrows) params.loanAssets = params.quote.maxSellAmount;
    const { account, chainId, marketParams } = params;
    const handle = createMockClient(base);
    mockRead(handle, {
      address: getChainAddress(chainId, 'blue'),
      abi: blueAbi,
      functionName: 'isAuthorized',
      result: authorized,
    });
    for (const address of [marketParams.collateralToken, marketParams.loanToken]) {
      mockRead(handle, { address, abi: erc20Abi, functionName: 'allowance', result: allowance });
    }
    const market = handle.client.extend(morphoViemExtension()).morpho.blue(marketParams, chainId);
    const entity = market.lever({ ...params, userAddress: account });
    const plan = await prepareBlueLever(handle.client, params);
    const transactions = buildTransactions(plan);
    const entityTx = entity.buildTx();
    const { collateralAssets, loanAssets } = entityTx.action.args;
    const entityApprovals = (await entity.getRequirements()).flatMap(({ action }) =>
      action.type === 'erc20Approval' ? [action.args.amount] : [],
    );
    expect(entityApprovals).toEqual(approvals ? [maxUint256, maxUint256] : []);
    expect(
      transactions.flatMap(({ action }) =>
        action.type === 'erc20Approval' ? [action.args.amount] : [],
      ),
    ).toEqual(approvals ? [collateralAssets, loanAssets] : []);
    expect(transactions.find(({ action }) => action.type === 'blueLever')).toEqual(entityTx);
    expect(
      transactions.flatMap(({ action }) =>
        action.type === 'blueAuthorization' ? [action.args] : [],
      ),
    ).toEqual(
      borrows && !authorized
        ? [
            { authorized: entityTx.to, isAuthorized: true },
            { authorized: entityTx.to, isAuthorized: false },
          ]
        : [],
    );
    expect(getPendingSignatureRequests(plan)).toEqual([]);
    expect(plan.steps.map(({ action }) => action.type)).toEqual([
      ...Array.from({ length: approvals }, () => 'erc20Approval'),
      ...(borrows && !authorized ? ['zeroExLeverageAuthorization'] : []),
      'blueLever',
      ...(borrows && !authorized ? ['zeroExLeverageRevocation'] : []),
    ]);
  },
);

test('restores adjacent zero and exact approvals for a short nonzero USDT allowance', async () => {
  const chainId = mainnet.id;
  const { usdt, usdc } = addressesRegistry[chainId];
  const bundle = getChainAddress(chainId, 'bundles.zeroExLeverageBundlesV1');
  const params = makeLeverPlanInput();
  const marketParams = new MarketParams({
    ...params.marketParams,
    collateralToken: usdt,
    loanToken: usdc,
  });
  const leverageData = makeLeverData({ marketParams });
  const handle = createMockClient(mainnet);
  mockRead(handle, {
    address: getChainAddress(chainId, 'blue'),
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: true,
  });
  for (const [address, result] of [
    [usdt, 1n],
    [usdc, params.loanAssets],
  ] as const) {
    mockRead(handle, { address, abi: erc20Abi, functionName: 'allowance', result });
  }
  const plan = await prepareBlueLever(handle.client, {
    ...params,
    chainId,
    marketParams,
    leverageData: {
      ...leverageData,
      chainId,
      bundle,
      market: leverageData.position.market,
      reallocationData: new VaultV2BlueReallocationData({ chainId }),
    },
    quote: {
      ...params.quote,
      chainId,
      taker: bundle,
      sellToken: usdc,
      buyToken: usdt,
      transaction: {
        ...params.quote.transaction,
        data: encodeZeroExSwapData({
          operator: zeroExFixture.settler,
          target: zeroExFixture.settler,
          recipient: bundle,
          token: usdc,
          buyToken: usdt,
          amount: params.quote.maxSellAmount,
          minAmountOut: params.quote.buyAmount,
        }),
      },
    },
  });
  const transactions = buildTransactions(parseTransactionPlan(serializeTransactionPlan(plan)));
  expect(transactions.map(({ action }) => action.type)).toEqual([
    'erc20Approval',
    'erc20Approval',
    'blueLever',
  ]);
  expect(
    transactions.slice(0, 2).map(({ to, data }) => ({
      to,
      ...decodeFunctionData({ abi: erc20Abi, data }),
    })),
  ).toEqual([
    { to: usdt, functionName: 'approve', args: [bundle, 0n] },
    { to: usdt, functionName: 'approve', args: [bundle, params.collateralAssets] },
  ]);
});

test('rejects a negative allocator penalty limit like the entity', async () => {
  const params = { ...makeLeverPlanInput(), reallocationOptions: { maxPenalty: -1n } };
  const { client } = createMockClient(base);
  const market = client.extend(morphoViemExtension()).morpho.blue(params.marketParams, base.id);
  expect(() => market.lever({ ...params, userAddress: params.account })).toThrow(
    NegativeInputError,
  );
  await expect(prepareBlueLever(client, params)).rejects.toThrow(NegativeInputError);
});
