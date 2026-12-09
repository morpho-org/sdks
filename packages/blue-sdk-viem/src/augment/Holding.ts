import { Holding } from '@morpho-org/blue-sdk';

import { fetchHolding } from '../fetch/index.js';

declare module '@morpho-org/blue-sdk' {
  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace Holding {
    export let fetch: typeof fetchHolding;
  }
}

Holding.fetch = fetchHolding;

export { Holding };
