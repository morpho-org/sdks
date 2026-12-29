import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { erc20Abi } from 'viem';
import { base } from 'viem/chains';

import { VaultV2BlueReallocationData } from '../../../src/entities/vaultV2BlueReallocationData.js';
import {
  blueClose,
  blueDelever,
  blueLever,
  encodeLeverageAuthorization,
  getLeverageRequirements,
  getLeverageRequirementsApproval,
  morphoViemExtension,
  prepareBlueClose,
  prepareBlueDelever,
  prepareBlueLever,
} from '../../../src/index.js';
import { makeLeverPlanInput } from '../lever.js';
import { makeClosePlanInput } from '../zeroExClose.js';
import {
  BTC,
  DELEVER_SLIPPAGE,
  deleverMarketParams,
  makeDeleverData,
  makeDeleverQuote,
  USDC,
} from '../zeroExDelever.js';
import { registerZeroExFixtureBundle, zeroExFixture } from '../zeroExQuote.js';
import { type BuilderFixture, calldataOriginAt, fixtureMetadata, metadataAt } from './types.js';

registerZeroExFixtureBundle();

const { chainId, user, loanToken, collateralToken } = zeroExFixture;
const reallocationData = new VaultV2BlueReallocationData({ chainId });

/** A Base client whose account has granted nothing to the leverage bundle. */
function client() {
  const handle = createMockClient(base);
  mockRead(handle, {
    address: getChainAddress(chainId, 'blue'),
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: false,
  });
  for (const address of [loanToken, collateralToken]) {
    mockRead(handle, { address, abi: erc20Abi, functionName: 'allowance', result: 0n });
  }
  return handle.client;
}

const entity = (marketParams: typeof deleverMarketParams) =>
  client()
    .extend(morphoViemExtension({ metadata: fixtureMetadata }))
    .morpho.blue(marketParams, chainId);

/** The entity, plan and action inputs of one leverage operation. */
function inputsOf<
  T extends { readonly marketParams: typeof deleverMarketParams; readonly now: bigint },
>({ marketParams, now, ...args }: T) {
  return {
    entity: { ...args, now, userAddress: user },
    plan: {
      ...args,
      now,
      chainId,
      account: user,
      marketParams,
      calldataOrigin: calldataOriginAt(now),
    },
    action: {
      market: { chainId, marketParams },
      args: { ...args, userAddress: user },
      metadata: metadataAt(now),
    },
  };
}

const { chainId: _leverChain, account: _leverAccount, ...leverInput } = makeLeverPlanInput();
const lever = inputsOf(leverInput);

const { chainId: _closeChain, account: _closeAccount, ...closeInput } = makeClosePlanInput();
const close = inputsOf({
  ...closeInput,
  leverageData: { ...closeInput.leverageData, reallocationData },
});

const deleverData = {
  ...makeDeleverData({ collateral: BTC / 10n, debt: 8_000n * USDC }),
  reallocationData,
};
const delever = inputsOf({
  marketParams: deleverMarketParams,
  leverageData: deleverData,
  quote: makeDeleverQuote(),
  slippage: DELEVER_SLIPPAGE,
  now: deleverData.block.timestamp,
});

/** Leverage operations through ZeroExLeverageBundlesV1 and their prerequisites. */
export const leverageFixtures: readonly BuilderFixture[] = [
  {
    operation: 'Blue lever',
    now: leverInput.now,
    builders: {
      'MorphoBlue.lever': () => entity(leverInput.marketParams).lever(lever.entity),
      prepareBlueLever: () => prepareBlueLever(client(), lever.plan),
      blueLever: () => blueLever(lever.action),
    },
  },
  {
    operation: 'Blue delever',
    now: deleverData.block.timestamp,
    builders: {
      'MorphoBlue.delever': () => entity(deleverMarketParams).delever(delever.entity),
      prepareBlueDelever: () => prepareBlueDelever(client(), delever.plan),
      blueDelever: () => blueDelever(delever.action),
    },
  },
  {
    operation: 'Blue close',
    now: closeInput.now,
    builders: {
      'MorphoBlue.close': () => entity(closeInput.marketParams).close(close.entity),
      prepareBlueClose: () => prepareBlueClose(client(), close.plan),
      blueClose: () => blueClose(close.action),
    },
  },
  {
    operation: 'Leverage prerequisites',
    now: leverInput.now,
    builders: {
      encodeLeverageAuthorization: () =>
        encodeLeverageAuthorization({ chainId, isAuthorized: true }),
      getLeverageRequirementsApproval: () =>
        getLeverageRequirementsApproval({
          chainId,
          token: loanToken,
          amount: 5_000_000n,
          allowance: 0n,
        }),
      getLeverageRequirements: () =>
        getLeverageRequirements({
          viemClient: client(),
          chainId,
          userAddress: user,
          marketParams: leverInput.marketParams,
          operation: {
            type: 'lever',
            collateralAssets: 10_000_000n,
            loanAssets: 5_000_000n,
            maxBorrowAssets: 1_000_000n,
          },
        }),
    },
  },
];
