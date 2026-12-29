import { MathLib } from '@morpho-org/blue-sdk';
import { MarketUtils, midnightAbi, TickLib } from '@morpho-org/midnight-sdk';
import { Time } from '@morpho-org/morpho-ts';
import { BASE_FORK_BLOCK, getErpcForkUrl } from '@morpho-org/test';
import { createViemTest } from '@morpho-org/test/vitest';
import { erc20Abi, parseUnits } from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

import { MidnightTakeBoundTooLooseError } from '../../src/index.js';
import {
  entityFor,
  installOracle,
  marketFor,
  midnight,
  prepareOffer,
  prepareTaker,
  supplyTakerCollateral,
  usdc,
} from '../helpers/midnightTake.js';

/**
 * Incident: the Markets app could not reach Review for orders larger than the best offer. `validateMidnightTakeBound`
 * priced the whole take at that offer, so a bound equal to the exact fill was refused as too loose.
 * Fix: #1773 (7050d4db3) walks the offers best price first, each up to its units (ADR-2026-12-17).
 */
const test = createViemTest(base, {
  forkUrl: getErpcForkUrl(base.id, process.env.ERPC_SECRET),
  forkBlockNumber: BASE_FORK_BLOCK,
  stepsTracing: false,
});

const SHALLOW_TICK = 4_000n;
const DEEP_TICK = 3_600n;

describe('Midnight take past a shallow best offer', () => {
  test('behavior: a borrow bounded at its exact fill builds and executes', async ({ client }) => {
    await installOracle(client);
    const market = marketFor();
    const shallowUnits = parseUnits('100', 6);
    const best = await prepareOffer(client, market, {
      buy: true,
      units: shallowUnits,
      tick: SHALLOW_TICK,
    });
    const deep = await prepareOffer(client, market, {
      buy: true,
      units: parseUnits('10000', 6),
      tick: DEEP_TICK,
      offerMaker: '0x9000000000000000000000000000000000000002',
    });
    await prepareTaker(client, 0n);
    await supplyTakerCollateral(client, market);

    const assets = parseUnits('1000', 6);
    const bestPrice = TickLib.tickToPrice(SHALLOW_TICK);
    const deepPrice = TickLib.tickToPrice(DEEP_TICK);
    const exactUnits =
      shallowUnits +
      MathLib.mulDivUp(
        assets - MathLib.mulDivDown(shallowUnits, bestPrice, MathLib.WAD),
        MathLib.WAD,
        deepPrice,
      );
    // The exact fill is more than 10% above the whole order priced at the best offer, the old reference.
    expect(exactUnits * 10n).toBeGreaterThan(
      MathLib.mulDivUp(assets, MathLib.WAD, bestPrice) * 11n,
    );

    const marketId = MarketUtils.toId(market.params);
    const accountAddress = client.account.address;
    const { timestamp } = await client.getBlock();
    const common = {
      marketData: market,
      positionData: await entityFor(client).getPositionData({ marketId, accountAddress }),
      collateralPrices: [10n ** 36n],
      accountAddress,
      takeableOffers: [best, deep],
      deadline: MathLib.max(timestamp, Time.timestamp()) + 600n,
    };
    const tx = entityFor(client)
      .takeBorrow({ ...common, target: { type: 'assets', assets, maxUnits: exactUnits } })
      .buildTx();
    const usdcBalance = () =>
      client.readContract({
        address: usdc,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [accountAddress],
      });
    const before = await usdcBalance();

    await client.sendTransaction({ ...tx, gas: 5_000_000n });

    expect((await usdcBalance()) - before).toBe(assets);
    expect(
      await client.readContract({
        address: midnight,
        abi: midnightAbi,
        functionName: 'debt',
        args: [marketId, accountAddress],
      }),
    ).toBe(exactUnits);

    // The walk still refuses a bound more than 10% past the fill.
    expect(() =>
      entityFor(client).takeBorrow({
        ...common,
        target: { type: 'assets', assets, maxUnits: (exactUnits * 112n) / 100n },
      }),
    ).toThrow(MidnightTakeBoundTooLooseError);
  });
});
