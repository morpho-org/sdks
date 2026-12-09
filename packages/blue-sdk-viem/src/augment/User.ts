import { User } from '@morpho-org/blue-sdk';

import { fetchUser } from '../fetch/index.js';

declare module '@morpho-org/blue-sdk' {
  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace User {
    export let fetch: typeof fetchUser;
  }
}

User.fetch = fetchUser;

export { User };
