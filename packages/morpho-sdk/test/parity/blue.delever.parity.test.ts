import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, expectReadCall, mockRead } from '@morpho-org/test/mock';
import { base } from 'viem/chains';
import { expect, test, vi } from 'vitest';

import { VaultV2BlueReallocationData } from '../../src/entities/vaultV2BlueReallocationData.js';
import {
  ChainIdMismatchError,
  encodeLeverageAuthorization,
  MissingContractCodeError,
  morphoViemExtension,
} from '../../src/index.js';
import { buildTransactions, prepareBlueDelever } from '../../src/transactionPlan/index.js';
import {
  BTC,
  DELEVER_SLIPPAGE,
  deleverMarketParams,
  makeDeleverData,
  makeDeleverExactOutputQuote,
  makeDeleverQuote,
  USDC,
} from '../fixtures/zeroExDelever.js';
import { registerZeroExFixtureBundle, zeroExFixture } from '../fixtures/zeroExQuote.js';

vi.mock('@morpho-org/morpho-ts', async (importOriginal) => {
  const { withShippedZeroExLeverageBundles } =
    await import('../helpers/shippedZeroExLeverageBundle.js');
  return withShippedZeroExLeverageBundles(await importOriginal());
});

registerZeroExFixtureBundle();

test.each([
  { chainId: '0x1', missingBundleCode: false, error: ChainIdMismatchError },
  { chainId: '0x1', missingBundleCode: true, error: ChainIdMismatchError },
  { chainId: '0x2105', missingBundleCode: true, error: MissingContractCodeError },
])(
  'checks RPC chain $chainId (missing bundle code: $missingBundleCode)',
  async ({ chainId, missingBundleCode, error }) => {
    const handle = createMockClient(base);
    const { bundle, user: account } = zeroExFixture;
    handle.request.mockImplementation(async ({ method, params }) => {
      if (method === 'eth_chainId') {
        return chainId;
      }
      if (method === 'eth_getCode') {
        return missingBundleCode && params?.[0] === bundle ? '0x' : '0x01';
      }
      throw new Error(`Unexpected RPC: ${method}`);
    });
    const leverageData = makeDeleverData({ collateral: BTC / 10n, debt: 8_000n * USDC });
    await expect(
      prepareBlueDelever(handle.client, {
        chainId: base.id,
        account,
        marketParams: deleverMarketParams,
        leverageData,
        now: leverageData.block.timestamp,
        quote: makeDeleverQuote(),
        slippage: DELEVER_SLIPPAGE,
      }),
    ).rejects.toBeInstanceOf(error);
    expect(handle.request.mock.calls.map(([call]) => call.method)).not.toContain('eth_call');
  },
);

test.each([
  { quote: makeDeleverQuote(), authorized: false },
  { quote: makeDeleverQuote(), authorized: true },
  { quote: makeDeleverExactOutputQuote(), authorized: false },
  { quote: makeDeleverExactOutputQuote(), authorized: true },
])(
  'matches entity calldata and revokes only a new grant for $quote.mode (authorized: $authorized)',
  async ({ quote, authorized }) => {
    const handle = createMockClient(base);
    const { user: account, bundle } = zeroExFixture;
    const blue = getChainAddress(base.id, 'blue');
    mockRead(handle, {
      address: blue,
      abi: blueAbi,
      functionName: 'isAuthorized',
      result: authorized,
    });
    const marketParams = deleverMarketParams;
    const leverageData = {
      ...makeDeleverData({ collateral: BTC / 10n, debt: 8_000n * USDC }),
      reallocationData: new VaultV2BlueReallocationData({ chainId: base.id }),
    };
    const { timestamp: now } = leverageData.block;
    const args = { leverageData, quote, slippage: DELEVER_SLIPPAGE, now };
    const entity = handle.client
      .extend(morphoViemExtension())
      .morpho.blue(marketParams, base.id)
      .delever({ ...args, userAddress: account });
    const plan = await prepareBlueDelever(handle.client, {
      ...args,
      chainId: base.id,
      account,
      marketParams,
    });
    expect(buildTransactions(plan)).toEqual([
      ...(await entity.getRequirements()),
      entity.buildTx(),
      ...(authorized
        ? []
        : [encodeLeverageAuthorization({ chainId: base.id, isAuthorized: false })]),
    ]);
    const authorizationReads = expectReadCall(handle, {
      address: blue,
      abi: blueAbi,
      functionName: 'isAuthorized',
    });
    expect(authorizationReads.map((read) => read.args)).toEqual([
      [account, bundle],
      [account, bundle],
    ]);
    expect(plan.signatureRequests).toEqual([]);
  },
);
