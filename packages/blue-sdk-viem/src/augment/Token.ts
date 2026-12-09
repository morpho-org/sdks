import { Token } from '@morpho-org/blue-sdk';

import { fetchToken } from '../fetch/index.js';

declare module '@morpho-org/blue-sdk' {
  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace Token {
    export let fetch: typeof fetchToken;
  }
}

Token.fetch = fetchToken;

export { Token };
