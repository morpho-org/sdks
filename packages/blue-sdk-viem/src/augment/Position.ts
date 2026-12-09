import { AccrualPosition, Position, PreLiquidationPosition } from '@morpho-org/blue-sdk';

import {
  fetchAccrualPosition,
  fetchPosition,
  fetchPreLiquidationPosition,
} from '../fetch/index.js';

declare module '@morpho-org/blue-sdk' {
  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace Position {
    export let fetch: typeof fetchPosition;
  }

  // oxlint-disable-next-line eslint/no-shadow -- TODO rename to avoid shadowing
  namespace AccrualPosition {
    export let fetch: typeof fetchAccrualPosition;
    /** @deprecated Pre-liquidation support is deprecated and will be removed in the next major. */
    export let fetchPreLiquidation: typeof fetchPreLiquidationPosition;
  }
}

Position.fetch = fetchPosition;
AccrualPosition.fetch = fetchAccrualPosition;
AccrualPosition.fetchPreLiquidation = fetchPreLiquidationPosition;

export { AccrualPosition, Position, PreLiquidationPosition };
