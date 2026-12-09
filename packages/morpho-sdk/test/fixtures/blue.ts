import { Market, MarketParams, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';

import { MIN_DEAD_SHARES } from '../../src/index.js';

export const CbbtcUsdcBlue = new MarketParams({
  collateralToken: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
  loanToken: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  oracle: '0xA6D6950c9F177F1De7f7757FB33539e3Ec60182a',
  irm: '0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC',
  lltv: 860000000000000000n,
});

export const WethUsdsBlue = new MarketParams({
  collateralToken: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  loanToken: '0xdC035D45d973E3EC169d2276DDab16f1e407384F',
  oracle: '0x76b2242ea5BE1FCBBF4206EA09601EA5aB22Af4d',
  irm: '0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC',
  lltv: 860000000000000000n,
});

export const WbtcUsdcSourceMarket = new MarketParams({
  loanToken: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  collateralToken: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599',
  oracle: '0xDddd770BADd886dF3864029e4B377B5F6a2B6b83',
  irm: '0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC',
  lltv: 860000000000000000n,
});

/** wstETH collateral / WETH loan — used to exercise wNative-loan supply paths. */
export const WstethWethBlue = new MarketParams({
  loanToken: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  collateralToken: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0',
  oracle: '0x2a01EB9496094dA03c4E364Def50f5aD1280AD72',
  irm: '0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC',
  lltv: 945000000000000000n,
});

/**
 * Hand-built market snapshot that passes the dead-deposit check, for tests whose subject fails
 * before market state matters (wrong chain, missing code).
 */
export const deadSeededMarketData = (params: MarketParams) =>
  new Market({
    params,
    totalSupplyAssets: 10n ** 12n,
    totalBorrowAssets: 0n,
    totalSupplyShares: 10n ** 18n,
    totalBorrowShares: 0n,
    lastUpdate: 0n,
    fee: 0n,
    price: ORACLE_PRICE_SCALE,
    deadSupplyShares: MIN_DEAD_SHARES,
  });
