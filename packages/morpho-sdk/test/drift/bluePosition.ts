import type { AnvilTestClient } from '@morpho-org/test';

import {
  type AccrualPosition,
  type MarketParams,
  MathLib,
  ORACLE_PRICE_SCALE,
} from '@morpho-org/blue-sdk';
import { parseUnits } from 'viem';
import { mainnet } from 'viem/chains';
import { assert } from 'vitest';

import { morphoViemExtension } from '../../src/index.js';
import { WethUsdsBlue } from '../fixtures/blue.js';
import { borrow, supplyCollateral, supplyLoan } from '../helpers/blue.js';
import { readOraclePrice, setOraclePrice } from './drift.js';

/** Collateral of the positions `openPosition` opens. */
export const collateralAssets = parseUnits('10', 18);

/** Loan-token value of `collateral` at the snapshot's oracle price. */
export const getCollateralValue = (collateral: bigint, positionData: AccrualPosition) => {
  assert(positionData.market.price !== undefined);
  return MathLib.mulDivDown(collateral, positionData.market.price, ORACLE_PRICE_SCALE);
};

/** Collateral that puts `debt` at `ltv`, a billionth above the exact amount so rounding never crosses it. */
export const getCollateralAt = (
  ltv: bigint,
  { debt, positionData }: { readonly debt: bigint; readonly positionData: AccrualPosition },
) => {
  assert(positionData.market.price !== undefined);
  const exact = MathLib.mulDivUp(
    MathLib.wDivUp(debt, ltv),
    ORACLE_PRICE_SCALE,
    positionData.market.price,
  );
  return exact + exact / 1_000_000_000n + 1n;
};

/** Opens a position with `ltv` debt on `params`, freezes the oracle at its price and sets a deadline in `horizon` seconds. */
export const openPosition = async (
  client: AnvilTestClient<typeof mainnet>,
  {
    params = WethUsdsBlue,
    ltv,
    horizon = 3_600n,
  }: { readonly params?: MarketParams; readonly ltv: bigint; readonly horizon?: bigint },
) => {
  const price = await readOraclePrice(client, params.oracle);
  await setOraclePrice(client, { oracle: params.oracle, price });
  await supplyLoan({
    client,
    chainId: mainnet.id,
    market: params,
    supplyAmount: parseUnits('100000', 18),
  });
  await supplyCollateral({
    client,
    chainId: mainnet.id,
    market: params,
    collateralAmount: collateralAssets,
  });
  await borrow({
    client,
    chainId: mainnet.id,
    market: params,
    borrowAmount: MathLib.wMulDown(
      MathLib.mulDivDown(collateralAssets, price, ORACLE_PRICE_SCALE),
      ltv,
    ),
  });
  const blue = client.extend(morphoViemExtension()).morpho.blue(params, mainnet.id);
  const { timestamp: now } = await client.getBlock();
  return {
    blue,
    now,
    deadline: now + horizon,
    userAddress: client.account.address,
    positionData: await blue.getPositionData(client.account.address),
  };
};
