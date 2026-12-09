import { Market } from '@morpho-org/blue-sdk';

import { fetchMarket } from '../fetch/index.js';

declare module '@morpho-org/blue-sdk' {
  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace Market {
    export let fetch: typeof fetchMarket;
  }
}

Market.fetch = fetchMarket;

export { Market };
