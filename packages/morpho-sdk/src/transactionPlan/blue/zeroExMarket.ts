import type { InputMarketParams } from '@morpho-org/blue-sdk';

import { type Address, getAddress, isAddress } from 'viem';

const normalizeAddress = (address: Address): Address =>
  isAddress(address) ? address : getAddress(address);

/** @internal Normalizes market addresses for storage without changing already valid spellings. */
export function normalizeZeroExPlanMarket<T extends InputMarketParams>(market: T): T {
  return {
    ...market,
    loanToken: normalizeAddress(market.loanToken),
    collateralToken: normalizeAddress(market.collateralToken),
    oracle: normalizeAddress(market.oracle),
    irm: normalizeAddress(market.irm),
  };
}
