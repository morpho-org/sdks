import type { Address } from 'viem';

import { addressesRegistry, ChainId } from '@morpho-org/blue-sdk';

export const withSimplePermit: Record<number, Set<Address>> = {
  [ChainId.EthMainnet]: new Set([
    addressesRegistry[ChainId.EthMainnet].wstEth,
    addressesRegistry[ChainId.EthMainnet].sDai,
    addressesRegistry[ChainId.EthMainnet].osEth,
    addressesRegistry[ChainId.EthMainnet].usdc,
  ]),
  [ChainId.BaseMainnet]: new Set([
    addressesRegistry[ChainId.BaseMainnet].usdc,
    addressesRegistry[ChainId.BaseMainnet].verUsdc,
  ]),
};
