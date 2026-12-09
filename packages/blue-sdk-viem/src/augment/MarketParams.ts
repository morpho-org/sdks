import { MarketParams } from '@morpho-org/blue-sdk';

import { fetchMarketParams } from '../fetch/index.js';

declare module '@morpho-org/blue-sdk' {
  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace MarketParams {
    export let fetch: typeof fetchMarketParams;
  }
}

MarketParams.fetch = fetchMarketParams;

export { MarketParams };
