import { MarketParams } from '@morpho-org/blue-sdk';
import { markets } from '@morpho-org/morpho-test';
import { createViemTest } from '@morpho-org/test/vitest';
import { parseUnits } from 'viem';
import { mainnet } from 'viem/chains';

import { leverageFork } from '../helpers/zeroExLeverageFork.js';
import { readZeroExRegistryResponse, zeroExRegistryRecording } from './zeroExRegistryQuotes.js';

/** AMM-only USDC → WETH exact-output response. Both forks replay the recorded route and amounts, rebinding deadline words to the action's data block. */
export const ethereumResponse = readZeroExRegistryResponse('m-weth-usdc-lever-nofee');

/**
 * The deployed WETH-collateral/USDC-loan market whose oracle supplies the reference price for both directions.
 * Source: Ethereum Blue `idToMarketParams(0x94b823e6bd8ea533b4e33fbc307faea0b307301bc48763acc4d4aa4def7636cd)` at block 26544958.
 */
export const ethereumMarket = new MarketParams({
  loanToken: zeroExRegistryRecording[mainnet.id].usdc,
  collateralToken: zeroExRegistryRecording[mainnet.id].weth,
  oracle: '0x0F948CBa8231Db7898ef36A4212581Ad7b1B4580',
  irm: markets[mainnet.id].eth_wstEth.irm,
  lltv: parseUnits('86', 16),
});

/** The Ethereum leverage fork, where the recorded swap replays with no live quote dependency. */
export const ethereumTest: ReturnType<typeof createViemTest<typeof mainnet>> = createViemTest(
  mainnet,
  leverageFork[mainnet.id].options,
);
