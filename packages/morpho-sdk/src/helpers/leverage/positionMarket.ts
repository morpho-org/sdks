import type { AccrualPosition, MarketParams } from '@morpho-org/blue-sdk';

import { MarketIdMismatchError } from '../../types/index.js';
import { validateMarketParamsId } from '../validate.js';

/**
 * Refuses leverage data whose position carries another market's tuple: the leverage bounds, LTV and oracle price
 * come from `position.market`, so it must hash to its cached id and be the expected market. Callers check the
 * position's own `marketId` separately.
 *
 * @internal
 * @param position - Position of the one-block leverage data.
 * @param marketParams - Market the action is built for.
 * @throws {MarketIdMismatchError} when the position's market tuple does not hash to its cached id or is another
 *   market than `marketParams`.
 * @example
 * ```ts
 * validateLeveragePositionMarket(leverageData.position, marketParams);
 * ```
 */
export const validateLeveragePositionMarket = (
  position: AccrualPosition,
  marketParams: MarketParams,
): void => {
  const positionMarketParams = position.market.params;
  validateMarketParamsId(positionMarketParams);
  if (positionMarketParams.id !== marketParams.id) {
    throw new MarketIdMismatchError(positionMarketParams.id, marketParams.id);
  }
};
