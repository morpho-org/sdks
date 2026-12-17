import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress, getChainAddresses } from '@morpho-org/morpho-ts';
import { readContract } from 'viem/actions';

import type { MorphoClientType } from '../../types/client.js';
import type { ActionRequirement } from '../../types/index.js';
import type {
  MidnightRollOutput,
  MidnightSetBlueFallbackRollingOutput,
  RollParams,
  SetBlueFallbackRollingParams,
} from '../../types/midnightParams.js';

import {
  encodeBlueFallbackRollingBlueAuthorization,
  midnightBlueFallbackRollingRoll,
  midnightBlueFallbackRollingSetConfig,
} from '../../actions/midnight/blueFallbackRolling.js';
import { createChainCheck } from '../../actions/requirements/chainCheck.js';
import {
  getParsedMidnightAuthorizationRequirement,
  parseMidnightAuthorizationRequirement,
} from '../../actions/requirements/midnight/getMidnightAuthorizationRequirement.js';
import { validateChainId } from '../../helpers/index.js';
import { resolveTransactionMetadata } from '../../helpers/metadata.js';
import { parseMidnightAccount } from '../../helpers/parseMidnight.js';

type Context = { readonly client: MorphoClientType; readonly chainId: number };

/**
 * Builds the handle behind `MorphoMidnight.setBlueFallbackRolling`.
 * @internal
 */
export const prepareMidnightSetBlueFallbackRolling = (
  { client, chainId }: Context,
  params: SetBlueFallbackRollingParams,
): MidnightSetBlueFallbackRollingOutput => {
  validateChainId(client.viemClient.chain?.id, chainId);
  const user = parseMidnightAccount('accountAddress', params.accountAddress);
  const setConfig = midnightBlueFallbackRollingSetConfig({
    chainId,
    user,
    midnightMarket: params.midnightMarket,
    blueMarket: params.blueMarket,
    config: params.config,
    enabled: params.enabled,
    metadata: resolveTransactionMetadata(client.options.metadata, params.now),
  });
  const rolling = getChainAddress(chainId, 'blueFallbackRolling');
  const { blue } = getChainAddresses(chainId);

  return {
    getRequirements: async (): Promise<readonly ActionRequirement[]> => {
      // Removing a configuration needs no authorization.
      if (!setConfig.action.args.enabled) {
        return [];
      }
      const chainCheck = createChainCheck(client.viemClient, chainId);
      await chainCheck();
      const [midnightAuthorization, blueAuthorized] = await Promise.all([
        getParsedMidnightAuthorizationRequirement(
          parseMidnightAuthorizationRequirement({
            viemClient: client.viemClient,
            chainId,
            owner: user,
            authorized: rolling,
          }),
          chainCheck,
        ),
        readContract(client.viemClient, {
          address: blue,
          abi: blueAbi,
          functionName: 'isAuthorized',
          args: [user, rolling],
        }),
      ]);
      return [
        ...(midnightAuthorization ? [midnightAuthorization] : []),
        ...(blueAuthorized ? [] : [encodeBlueFallbackRollingBlueAuthorization(chainId)]),
      ];
    },
    buildTx: () => setConfig,
  };
};

/**
 * Builds the handle behind `MorphoMidnight.roll`.
 * @internal
 */
export const prepareMidnightRoll = (
  { client, chainId }: Context,
  params: RollParams,
): MidnightRollOutput => {
  validateChainId(client.viemClient.chain?.id, chainId);
  const roll = midnightBlueFallbackRollingRoll({
    chainId,
    midnightMarket: params.midnightMarket,
    blueMarketParams: params.blueMarketParams,
    user: params.user,
    config: params.config,
    assets: params.assets,
    metadata: resolveTransactionMetadata(client.options.metadata, params.now),
  });
  return {
    getRequirements: async () => [],
    buildTx: () => roll,
  };
};
