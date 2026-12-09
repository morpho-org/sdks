import { AccrualVault, Vault } from '@morpho-org/blue-sdk';

import { fetchAccrualVault, fetchVault } from '../fetch/index.js';

declare module '@morpho-org/blue-sdk' {
  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace Vault {
    export let fetch: typeof fetchVault;
  }

  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace AccrualVault {
    export let fetch: typeof fetchAccrualVault;
  }
}

Vault.fetch = fetchVault;
AccrualVault.fetch = fetchAccrualVault;

export { AccrualVault, Vault };
