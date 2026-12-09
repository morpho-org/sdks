import { VaultUser } from '@morpho-org/blue-sdk';

import { fetchVaultUser } from '../fetch/index.js';

declare module '@morpho-org/blue-sdk' {
  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace VaultUser {
    export let fetch: typeof fetchVaultUser;
  }
}

VaultUser.fetch = fetchVaultUser;
