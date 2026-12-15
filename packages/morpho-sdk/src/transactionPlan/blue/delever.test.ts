import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { base } from 'viem/chains';
import { expect, test, vi } from 'vitest';

import {
  BTC,
  DELEVER_SLIPPAGE,
  deleverMarketParams,
  makeDeleverData,
  makeDeleverQuote,
  USDC,
} from '../../../test/fixtures/zeroExDelever.js';
import { registerZeroExFixtureBundle, zeroExFixture } from '../../../test/fixtures/zeroExQuote.js';
import { leverageDeadline } from '../../helpers/leverage/limits.js';
import { ExpiredLeverageDeadlineError, InputExceedsMaxError } from '../../types/index.js';
import { InvalidTransactionPlanError } from '../error.js';
import { parseTransactionPlan, serializeTransactionPlan } from '../serde.js';
import { prepareBlueDelever } from './delever.js';

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../../../test/helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

registerZeroExFixtureBundle();

const leverageData = makeDeleverData({ collateral: BTC / 10n, debt: 8_000n * USDC });
const deadline = leverageDeadline(leverageData);
const params = {
  chainId: base.id,
  account: zeroExFixture.user,
  marketParams: deleverMarketParams,
  leverageData,
  quote: makeDeleverQuote(),
  slippage: DELEVER_SLIPPAGE,
  now: leverageData.block.timestamp,
};

const authorizedClient = () => {
  const handle = createMockClient(base);
  mockRead(handle, {
    address: getChainAddress(base.id, 'blue'),
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: true,
  });
  return handle.client;
};

test.each([deadline, deadline + 1n])('rejects a snapshot expired at %s', async (now) => {
  const { client, request } = createMockClient(base);
  await expect(prepareBlueDelever(client, { ...params, now })).rejects.toThrow(
    ExpiredLeverageDeadlineError,
  );
  expect(request).not.toHaveBeenCalled();
});

test('rejects a plan expiry later than the onchain deadline', async () => {
  const { client, request } = createMockClient(base);
  await expect(
    prepareBlueDelever(client, { ...params, expiresAt: Number(deadline + 1n) }),
  ).rejects.toThrow(
    new InputExceedsMaxError({ field: 'expiresAt', value: deadline + 1n, max: deadline }),
  );
  expect(request).not.toHaveBeenCalled();
});

test('restores an unmodified delever plan prepared just before the onchain deadline', async () => {
  const plan = await prepareBlueDelever(authorizedClient(), { ...params, now: deadline - 1n });
  expect(plan.expiresAt).toBe(Number(deadline));
  expect(parseTransactionPlan(serializeTransactionPlan(plan))).toEqual(plan);
});

test.each([
  { field: 'deadline', reason: 'expected the snapshot timestamp plus one hour' },
  { field: 'oracleDeviation.status', reason: 'expected measured' },
])('rejects a restored plan with altered $field', async ({ field, reason }) => {
  const plan = structuredClone(await prepareBlueDelever(authorizedClient(), params));
  const action = plan.steps[0]?.action;
  if (action?.type !== 'blueDelever') {
    throw new Error('Expected a delever step');
  }
  if (field === 'deadline') {
    Object.assign(action.inputs, { deadline: deadline + 1n });
  } else {
    Object.assign(action.inputs.oracleDeviation, { status: 'unavailable' });
  }
  expect(() => parseTransactionPlan(serializeTransactionPlan(plan))).toThrow(
    new InvalidTransactionPlanError({ path: `$.steps[0].action.inputs.${field}`, reason }),
  );
});
