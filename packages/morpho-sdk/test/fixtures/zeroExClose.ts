import { computeCloseInterestBuffer } from '../../src/helpers/leverage/limits.js';
import {
  BTC,
  DELEVER_SLIPPAGE,
  deleverMarketParams,
  makeDeleverData,
  makeDeleverExactOutputQuote,
  USDC,
} from './zeroExDelever.js';
import { zeroExFixture } from './zeroExQuote.js';

/** A funded cbBTC position and a quote buying its full debt plus the Close buffer. */
export function makeClosePlanInput() {
  const leverageData = makeDeleverData({ collateral: BTC, debt: 50_000n * USDC });
  const buyAmount = leverageData.position.borrowAssets + computeCloseInterestBuffer(leverageData);
  return {
    chainId: zeroExFixture.chainId,
    account: zeroExFixture.user,
    marketParams: deleverMarketParams,
    leverageData,
    quote: makeDeleverExactOutputQuote({ buyAmount, maxSellAmount: 51_000_000n }),
    slippage: DELEVER_SLIPPAGE,
    now: leverageData.block.timestamp,
  };
}
