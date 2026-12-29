import type { AnvilTestClient } from '@morpho-org/test';

import { MathLib, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import {
  DEFAULT_TICK_SPACING,
  MarketUtils,
  MAX_CONTINUOUS_FEE,
  midnightAbi,
  Offer,
  TickLib,
  Tree,
} from '@morpho-org/midnight-sdk';
import {
  createE2eMidnightMarket,
  E2E_MIDNIGHT_WALLETS,
  fundE2eMidnightWallets,
  getE2eTakeableOffers,
  postE2eSetterTree,
} from '@morpho-org/morpho-test/midnight';
import { getChainAddress, Time } from '@morpho-org/morpho-ts';
import { type Address, maxUint128, maxUint256, parseEther, zeroAddress } from 'viem';
import { base } from 'viem/chains';
import { describe, expect } from 'vitest';

import {
  type ActionRequirement,
  getSafeLtv,
  MidnightTakeDeadlineTooFarError,
  MidnightBorrowTooCloseToMaturityError,
  MidnightContinuousFeeCeilingTooLooseError,
  MidnightTakeBoundTooLooseError,
  morphoViemExtension,
} from '../../src/index.js';
import { midnightChaosTest as test } from '../chaos/midnightSetup.js';
import { dropOraclePrice, expectRevert, pct, readOraclePrice, warpTo } from './drift.js';

const midnight = getChainAddress(base.id, 'midnight');
const units = parseEther('0.1');
const lender = E2E_MIDNIGHT_WALLETS.A;
const borrower = E2E_MIDNIGHT_WALLETS.B;
/** Priced at half of par, so an offer can be more than 10% worse on either side. */
const bestTick = 3_372n;

/** The accessible tick priced closest to `target`, within 0.5% of it around the best tick. */
const getTickAt = (target: bigint) => {
  const distance = (tick: bigint) => MathLib.abs(TickLib.tickToPrice(tick) - target);
  let closest = bestTick;
  for (let tick = bestTick - 100n; tick <= bestTick + 100n; tick += DEFAULT_TICK_SPACING) {
    if (distance(tick) < distance(closest)) {
      closest = tick;
    }
  }
  return closest;
};

const setUpMarket = async (baseClient: AnvilTestClient<typeof base>) => {
  const client = baseClient as unknown as AnvilTestClient;
  const { timestamp } = await client.getBlock();
  const maturity = (timestamp / 86_400n + 1n) * 86_400n + 54_000n;
  const { params } = await createE2eMidnightMarket(client, base.id, { maturity });
  const collateral = params.collateralParams[0]!;
  await fundE2eMidnightWallets(client, {
    market: params,
    wallets: {
      A: { loanAssets: parseEther('10'), collateralAssets: parseEther('10') },
      B: { loanAssets: parseEther('1'), collateralAssets: parseEther('10') },
    },
    approve: midnight,
  });
  await client.writeContract({
    account: borrower,
    address: midnight,
    abi: midnightAbi,
    functionName: 'supplyCollateral',
    args: [MarketUtils.toStruct(params), 0n, parseEther('10'), borrower],
  });
  const marketId = MarketUtils.toId(params);
  const userAddress = client.account.address;
  await client.deal({ erc20: params.loanToken, amount: parseEther('10') });
  await client.deal({ erc20: collateral.token, amount: parseEther('10') });
  for (const token of [params.loanToken, collateral.token]) {
    await client.approve({ address: token, args: [midnight, maxUint256] });
  }
  const entity = client.extend(morphoViemExtension()).morpho.midnight(base.id);

  /** Publishes one offer and returns it as a take input, with a call that cancels it. */
  const makeOffer = async (offer: {
    readonly maker: Address;
    readonly buy: boolean;
    readonly tick?: bigint;
    readonly reduceOnly?: boolean;
  }) => {
    const { maker, buy, tick = bestTick, reduceOnly = false } = offer;
    const tree = Tree.create([
      Offer.create({
        market: params,
        maker,
        buy,
        reduceOnly,
        tick,
        expiry: maturity,
        maxUnits: parseEther('20'),
        continuousFeeCap: MAX_CONTINUOUS_FEE,
        ratifier: getChainAddress(base.id, 'setterRatifier'),
      }),
    ]);
    await postE2eSetterTree(client, { chainId: base.id, maker, tree });
    const takeable = getE2eTakeableOffers({ tree, units: parseEther('10') })[0]!;
    return {
      takeable,
      cancel: () =>
        client.writeContract({
          account: maker,
          address: midnight,
          abi: midnightAbi,
          functionName: 'setConsumed',
          args: [takeable.offer.group, maxUint128, maker],
        }),
    };
  };
  const supplyCollateral = (assets: bigint) =>
    client.writeContract({
      address: midnight,
      abi: midnightAbi,
      functionName: 'supplyCollateral',
      args: [MarketUtils.toStruct(params), 0n, assets, userAddress],
    });
  /** Gives the test account credit (buying from the borrower) or debt (selling to the lender). */
  const open = async (side: 'credit' | 'debt', amount: bigint) => {
    const buy = side === 'debt';
    const { takeable, cancel } = await makeOffer({ maker: buy ? lender : borrower, buy });
    await client.writeContract({
      address: midnight,
      abi: midnightAbi,
      functionName: 'take',
      args: [
        takeable.offer,
        takeable.ratifierData,
        amount,
        userAddress,
        buy ? userAddress : zeroAddress,
        zeroAddress,
        '0x',
      ],
    });
    await cancel();
  };
  /** Reads the snapshot every builder takes, with the deadline `horizon` seconds after the latest block. */
  const read = async (horizon = 600n) => {
    const { timestamp: now } = await client.getBlock();
    const positionData = await entity.getPositionData({ marketId, accountAddress: userAddress });
    return {
      now,
      deadline: now + horizon,
      accountAddress: userAddress,
      marketData: positionData.market,
      positionData,
      collateralPrices: [await readOraclePrice(client, collateral.oracle)],
    };
  };
  return {
    client,
    params,
    marketId,
    maturity,
    oracle: collateral.oracle,
    lltv: collateral.lltv,
    entity,
    makeOffer,
    supplyCollateral,
    open,
    read,
  };
};

type Fixture = Awaited<ReturnType<typeof setUpMarket>>;

const prepare = async (
  client: AnvilTestClient,
  action: {
    readonly getRequirements: () => Promise<readonly ActionRequirement[]>;
    readonly buildTx: () => {
      readonly to: Address;
      readonly data: `0x${string}`;
      readonly value: bigint;
    };
  },
) => {
  for (const requirement of await action.getRequirements()) {
    if (!('to' in requirement)) {
      throw new Error('Expected only transactions');
    }
    await client.sendTransaction(requirement);
  }
  return action.buildTx();
};

describe('takes', () => {
  const price = TickLib.tickToPrice(bestTick);
  const { WAD } = MathLib;
  const loose = { up: pct('110'), down: pct('90') } as const;
  const assetsFor = MathLib.wMulDown(units, price);

  /** Each take with its bound at the loosest value the SDK accepts, 10% off the best offer. */
  const flows = {
    'takeLend for assets': {
      buy: true,
      error: 'UnitsTooLow()',
      worsePrice: (drift: bigint) => MathLib.wDivDown(price, WAD - drift),
      build: async ({ entity, read }: Fixture, takeableOffers: Offers) => {
        const target = {
          type: 'assets',
          assets: assetsFor,
          minUnits: MathLib.wMulUp(units, loose.down),
        } as const;
        return entity.takeLend({ ...(await read()), target, takeableOffers, maxContinuousFee: 0n });
      },
    },
    'takeLend for units': {
      buy: true,
      error: 'OutOfOffers()',
      worsePrice: (drift: bigint) => MathLib.wMulDown(price, WAD + drift),
      build: async ({ entity, read }: Fixture, takeableOffers: Offers) => {
        const target = {
          type: 'units',
          units,
          maxBuyerAssets: MathLib.wMulDown(assetsFor, loose.up),
        } as const;
        return entity.takeLend({ ...(await read()), target, takeableOffers, maxContinuousFee: 0n });
      },
    },
    'takeBorrow for units': {
      buy: false,
      error: 'SellerAssetsTooLow()',
      worsePrice: (drift: bigint) => MathLib.wMulDown(price, WAD - drift),
      build: async ({ entity, read, supplyCollateral }: Fixture, takeableOffers: Offers) => {
        await supplyCollateral(parseEther('1'));
        const target = {
          type: 'units',
          units,
          minSellerAssets: MathLib.wMulUp(assetsFor, loose.down),
        } as const;
        return entity.takeBorrow({ ...(await read()), target, takeableOffers });
      },
    },
    'supplyCollateralTakeBorrow for assets': {
      buy: false,
      error: 'UnitsTooHigh()',
      worsePrice: (drift: bigint) => MathLib.wDivDown(price, WAD + drift),
      build: async ({ entity, read }: Fixture, takeableOffers: Offers) => {
        const target = {
          type: 'assets',
          assets: assetsFor,
          maxUnits: MathLib.wMulDown(units, loose.up),
        } as const;
        return entity.supplyCollateralTakeBorrow({
          ...(await read()),
          target,
          takeableOffers,
          collateralSupplies: [{ collateralIndex: 0n, assets: parseEther('1') }],
        });
      },
    },
    'takeWithdraw for units': {
      buy: false,
      error: 'SellerAssetsTooLow()',
      worsePrice: (drift: bigint) => MathLib.wMulDown(price, WAD - drift),
      build: async ({ entity, read, open }: Fixture, takeableOffers: Offers) => {
        await open('credit', units);
        const target = {
          type: 'units',
          units,
          minSellerAssets: MathLib.wMulUp(assetsFor, loose.down),
        } as const;
        return entity.takeWithdraw({ ...(await read()), target, takeableOffers });
      },
    },
    'takeRepayWithdrawCollateral for units': {
      buy: true,
      error: 'OutOfOffers()',
      worsePrice: (drift: bigint) => MathLib.wMulDown(price, WAD + drift),
      build: async ({ entity, read, open, supplyCollateral }: Fixture, takeableOffers: Offers) => {
        await supplyCollateral(parseEther('1'));
        await open('debt', units);
        const target = {
          type: 'units',
          units,
          maxBuyerAssets: MathLib.wMulDown(assetsFor, loose.up),
        } as const;
        return entity.takeRepayWithdrawCollateral({
          ...(await read()),
          target,
          takeableOffers,
          repayEnabled: false,
          maxContinuousFee: 0n,
          collateralWithdrawals: [{ collateralIndex: 0n, assets: parseEther('0.1') }],
        });
      },
    },
  } as const;
  type Offers = readonly ReturnType<typeof getE2eTakeableOffers>[number][];

  for (const [name, { buy, error, worsePrice, build }] of Object.entries(flows)) {
    for (const { drift, lands } of [
      { drift: '9', lands: true },
      { drift: '11', lands: false },
    ] as const) {
      test(`[MIDNIGHT_MAX_TAKE_SLIPPAGE] ${name} ${lands ? 'lands' : `reverts with ${error}`} once the best offer is cancelled and the next one fills ${drift}% worse`, async ({
        client: baseClient,
      }) => {
        const fixture = await setUpMarket(baseClient);
        const { client } = fixture;
        const maker = buy ? borrower : lender;
        const best = await fixture.makeOffer({ maker, buy: !buy });
        const next = await fixture.makeOffer({
          maker,
          buy: !buy,
          tick: getTickAt(worsePrice(pct(drift))),
        });
        const tx = await prepare(client, await build(fixture, [best.takeable, next.takeable]));
        await expect(client.call({ ...tx, account: client.account })).resolves.toBeDefined();

        await best.cancel();
        if (lands) {
          await client.sendTransaction(tx);
        } else {
          await expectRevert(client, { tx, error });
        }
      });
    }
  }

  test('[MIDNIGHT_MAX_TAKE_SLIPPAGE] takeLend is refused with a bound more than 10% off the best offer', async ({
    client: baseClient,
  }) => {
    const { entity, makeOffer, read } = await setUpMarket(baseClient);
    const { takeable } = await makeOffer({ maker: borrower, buy: false });
    const target = {
      type: 'units',
      units,
      maxBuyerAssets: MathLib.wMulDown(assetsFor, pct('110.01')),
    } as const;
    const take = { ...(await read()), target, takeableOffers: [takeable], maxContinuousFee: 0n };
    expect(() => entity.takeLend(take)).toThrow(MidnightTakeBoundTooLooseError);
  });

  test('[MIDNIGHT_MAX_TAKE_SLIPPAGE] takeLend lands after the market continuous fee rises 10%, and reverts with ContinuousFeeAboveMax one unit higher', async ({
    client: baseClient,
  }) => {
    const { client, entity, marketId, makeOffer, read } = await setUpMarket(baseClient);
    const feeSetter = await client.readContract({
      address: midnight,
      abi: midnightAbi,
      functionName: 'feeSetter',
    });
    await client.setBalance({ address: feeSetter, value: parseEther('1') });
    const setFee = (fee: number) =>
      client.writeContract({
        account: feeSetter,
        address: midnight,
        abi: midnightAbi,
        functionName: 'setMarketContinuousFee',
        args: [marketId, fee],
      } as never);
    await setFee(100_000_000);
    const { takeable } = await makeOffer({ maker: borrower, buy: false });
    const take = {
      ...(await read()),
      target: { type: 'units', units, maxBuyerAssets: MathLib.wMulDown(assetsFor, pct('105')) },
      takeableOffers: [takeable],
      maxContinuousFee: 110_000_000n,
    } as const;
    expect(() => entity.takeLend({ ...take, maxContinuousFee: 110_000_001n })).toThrow(
      MidnightContinuousFeeCeilingTooLooseError,
    );
    const tx = await prepare(client, entity.takeLend(take));
    const snapshot = await client.snapshot();

    await setFee(110_000_001);
    await expectRevert(client, { tx, error: 'ContinuousFeeAboveMax()' });

    await client.revert({ id: snapshot });
    await setFee(110_000_000);
    await client.sendTransaction(tx);
  });

  test('[MIDNIGHT_TAKE_MAX_DEADLINE_SECONDS] takeLend lands an hour after the quote, and reverts with DeadlinePassed one second later', async ({
    client: baseClient,
  }) => {
    const { client, entity, makeOffer, read } = await setUpMarket(baseClient);
    const { takeable } = await makeOffer({ maker: borrower, buy: false });
    const common = await read(3_600n);
    const target = {
      type: 'units',
      units,
      maxBuyerAssets: MathLib.wMulDown(assetsFor, pct('105')),
    } as const;
    const take = { ...common, target, takeableOffers: [takeable], maxContinuousFee: 0n };
    expect(() => entity.takeLend({ ...take, deadline: common.deadline + 1n })).toThrow(
      MidnightTakeDeadlineTooFarError,
    );
    const tx = await prepare(client, entity.takeLend(take));
    const snapshot = await client.snapshot();

    await warpTo(client, common.deadline + 1n);
    await expectRevert(client, { tx, error: 'DeadlinePassed()' });

    await client.revert({ id: snapshot });
    await client.setNextBlockTimestamp({ timestamp: common.deadline });
    await client.sendTransaction(tx);
  });

  test('[MIDNIGHT_MIN_BORROW_TIME_TO_MATURITY] takeBorrow lands two hours before maturity, and reverts with DeadlinePassed one second later', async ({
    client: baseClient,
  }) => {
    const { client, entity, maturity, makeOffer, read, supplyCollateral } =
      await setUpMarket(baseClient);
    await supplyCollateral(parseEther('1'));
    const { takeable } = await makeOffer({ maker: lender, buy: true });
    const latest = maturity - Time.s.from.h(2n);
    await warpTo(client, latest - 1_800n);
    const common = await read(1_800n);
    expect(common.deadline).toBe(latest);
    const target = {
      type: 'units',
      units,
      minSellerAssets: MathLib.wMulUp(assetsFor, pct('95')),
    } as const;
    const take = { ...common, target, takeableOffers: [takeable] };
    expect(() => entity.takeBorrow({ ...take, deadline: latest + 1n })).toThrow(
      MidnightBorrowTooCloseToMaturityError,
    );
    const tx = await prepare(client, entity.takeBorrow(take));
    const snapshot = await client.snapshot();

    await warpTo(client, latest + 1n);
    await expectRevert(client, { tx, error: 'DeadlinePassed()' });

    await client.revert({ id: snapshot });
    await client.setNextBlockTimestamp({ timestamp: latest });
    await client.sendTransaction(tx);
  });
});

describe('collateral health', () => {
  const debt = units;
  const collateralAssets = parseEther('1');

  /** The least collateral that keeps `debt` within the safe LTV at the snapshot's price. */
  const getSafeCollateral = ({ lltv }: Fixture, price: bigint) => {
    const value = MathLib.wDivUp(debt, getSafeLtv(lltv));
    const exact = MathLib.mulDivUp(value, ORACLE_PRICE_SCALE, price);
    return exact + exact / 1_000_000_000n + 1n;
  };

  /**
   * Every Midnight action that checks health, prepared so that it ends at the safe LTV if nothing moves.
   * MidnightBundlesV2 skips an offer whose take reverts, so an unhealthy take surfaces as `OutOfOffers()`.
   */
  const flows = {
    takeBorrow: {
      error: 'OutOfOffers()',
      build: async (fixture: Fixture) => {
        const { entity, read, supplyCollateral, makeOffer } = fixture;
        const { takeable } = await makeOffer({ maker: lender, buy: true });
        const { collateralPrices } = await read();
        await supplyCollateral(getSafeCollateral(fixture, collateralPrices[0]!));
        const target = {
          type: 'units',
          units: debt,
          minSellerAssets: parseEther('0.049'),
        } as const;
        return entity.takeBorrow({ ...(await read()), target, takeableOffers: [takeable] });
      },
    },
    supplyCollateralTakeBorrow: {
      error: 'OutOfOffers()',
      build: async (fixture: Fixture) => {
        const { entity, read, makeOffer } = fixture;
        const { takeable } = await makeOffer({ maker: lender, buy: true });
        const common = await read();
        const target = {
          type: 'units',
          units: debt,
          minSellerAssets: parseEther('0.049'),
        } as const;
        const assets = getSafeCollateral(fixture, common.collateralPrices[0]!);
        return entity.supplyCollateralTakeBorrow({
          ...common,
          target,
          takeableOffers: [takeable],
          collateralSupplies: [{ collateralIndex: 0n, assets }],
        });
      },
    },
    withdrawCollateral: {
      error: 'UnhealthyBorrower()',
      build: async (fixture: Fixture) => {
        const { entity, read, supplyCollateral, open } = fixture;
        await supplyCollateral(collateralAssets);
        await open('debt', debt);
        const common = await read();
        const assets = collateralAssets - getSafeCollateral(fixture, common.collateralPrices[0]!);
        return entity.withdrawCollateral({ ...common, assets });
      },
    },
    withdrawCollateralBatch: {
      error: 'UnhealthyBorrower()',
      build: async (fixture: Fixture) => {
        const { entity, read, supplyCollateral, open } = fixture;
        await supplyCollateral(collateralAssets);
        await open('debt', debt);
        const common = await read();
        const assets = collateralAssets - getSafeCollateral(fixture, common.collateralPrices[0]!);
        return entity.withdrawCollateralBatch({
          ...common,
          collateralWithdrawals: [{ collateralIndex: 0n, assets }],
        });
      },
    },
    repayWithdrawCollateral: {
      error: 'UnhealthyBorrower()',
      build: async (fixture: Fixture) => {
        const { entity, read, supplyCollateral, open } = fixture;
        await supplyCollateral(collateralAssets);
        await open('debt', debt * 2n);
        const common = await read();
        const assets = collateralAssets - getSafeCollateral(fixture, common.collateralPrices[0]!);
        return entity.repayWithdrawCollateral({
          ...common,
          repay: { type: 'assets', assets: debt },
          collateralWithdrawals: [{ collateralIndex: 0n, assets }],
        });
      },
    },
  } as const;

  for (const [name, { error, build }] of Object.entries(flows)) {
    test(`[DEFAULT_LLTV_BUFFER] ${name} to the safe LTV lands after a 0.49% oracle drop and reverts with ${error} after 0.51%`, async ({
      client: baseClient,
    }) => {
      const fixture = await setUpMarket(baseClient);
      const { client } = fixture;
      const tx = await prepare(client, await build(fixture));
      const snapshot = await client.snapshot();

      await dropOraclePrice(client, { oracle: fixture.oracle, drop: pct('0.51') });
      await expectRevert(client, { tx, error });

      await client.revert({ id: snapshot });
      await dropOraclePrice(client, { oracle: fixture.oracle, drop: pct('0.49') });
      await client.sendTransaction(tx);
    });
  }
});
