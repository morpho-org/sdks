import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { base } from 'viem/chains';
import { expect, test, vi } from 'vitest';

import { VaultV2BlueReallocationData } from '../../src/entities/vaultV2BlueReallocationData.js';
import {
  buildTransactions,
  ChainIdMismatchError,
  morphoViemExtension,
  prepareBlueClose,
  ZeroExQuoteRequiredError,
} from '../../src/index.js';
import { makeClosePlanInput } from '../fixtures/zeroExClose.js';
import { registerZeroExFixtureBundle } from '../fixtures/zeroExQuote.js';

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

registerZeroExFixtureBundle();

function setup(authorized: boolean) {
  const { account, chainId, marketParams, leverageData, ...rest } = makeClosePlanInput();
  const handle = createMockClient(base);
  mockRead(handle, {
    address: getChainAddress(chainId, 'blue'),
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: authorized,
  });
  return {
    client: handle.client,
    entity: handle.client.extend(morphoViemExtension()).morpho.blue(marketParams, chainId),
    params: {
      ...rest,
      account,
      chainId,
      marketParams,
      leverageData: {
        ...leverageData,
        reallocationData: new VaultV2BlueReallocationData({ chainId }),
      },
    },
  };
}

test('rejects a wrong-chain RPC with deployed targets before reading permissions', async () => {
  const { client, request } = createMockClient(base);
  const respond = request.getMockImplementation();
  request.mockImplementation(async (call) =>
    call.method === 'eth_chainId' ? '0x1' : respond?.(call),
  );
  await expect(prepareBlueClose(client, makeClosePlanInput())).rejects.toBeInstanceOf(
    ChainIdMismatchError,
  );
  expect(request.mock.calls.map(([call]) => call.method)).not.toContain('eth_call');
});

test.each([false, true])(
  'matches entity calldata and revokes only a new grant (authorized: %s)',
  async (authorized) => {
    const { client, entity, params } = setup(authorized);
    const close = entity.close({ ...params, userAddress: params.account });
    const plan = await prepareBlueClose(client, params);
    const transactions = buildTransactions(plan);
    expect(authorized ? transactions : transactions.slice(0, -1)).toEqual([
      ...(await close.getRequirements()),
      close.buildTx(),
    ]);
    if (!authorized) {
      expect(transactions.at(-1)?.action).toMatchObject({
        type: 'blueAuthorization',
        args: { authorized: close.buildTx().to, isAuthorized: false },
      });
    }
    expect(plan.steps.map((step) => step.action.type)).toEqual(
      authorized
        ? ['blueClose']
        : ['zeroExLeverageAuthorization', 'blueClose', 'zeroExLeverageRevocation'],
    );
  },
);

test('rejects a missing quote with the same typed error as the entity', async () => {
  const { client, entity, params } = setup(false);
  const input = { ...params, quote: undefined };
  expect(() => entity.close({ ...input, userAddress: params.account })).toThrow(
    ZeroExQuoteRequiredError,
  );
  await expect(prepareBlueClose(client, input)).rejects.toThrow(ZeroExQuoteRequiredError);
});
