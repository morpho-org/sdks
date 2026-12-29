import {
  MarketParams as BlueMarketParams,
  MarketUtils as BlueMarketUtils,
  ORACLE_PRICE_SCALE,
} from '@morpho-org/blue-sdk';
import { blueAbi, blueOracleAbi } from '@morpho-org/blue-sdk-viem';
import {
  AccrualPosition,
  type IMarketParams,
  Market,
  MarketParams,
  MAX_TICK,
  midnightAbi,
  Offer,
} from '@morpho-org/midnight-sdk';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { erc20Abi, type Hex, numberToHex, padHex, zeroAddress, zeroHash } from 'viem';
import { base } from 'viem/chains';

import {
  getMidnightBlueBuyCallbackAddress,
  getMidnightBlueBuyCallbackData,
  getMidnightRollBlueMarketParams,
  midnightBlueFallbackRollingRoll,
  midnightBlueFallbackRollingSetConfig,
  midnightCancelAndMake,
  midnightCancelOffers,
  midnightRedeem,
  midnightRepayWithdrawCollateral,
  midnightSetIsAuthorized,
  midnightSupplyCollateral,
  midnightSupplyCollateralBatch,
  midnightSupplyCollateralTakeBorrow,
  midnightSupplyCollateralWithNative,
  midnightTakeBorrow,
  midnightTakeLend,
  midnightTakeRepayWithdrawCollateral,
  midnightTakeWithdraw,
  midnightWithdrawCollateral,
  midnightWithdrawCollateralBatch,
  morphoViemExtension,
  prepareMidnightCancelOffers,
  prepareMidnightMakeBorrow,
  prepareMidnightMakeLend,
  prepareMidnightMakeRepay,
  prepareMidnightMakeWithdraw,
  prepareMidnightRedeem,
  prepareMidnightRepayWithdrawCollateral,
  prepareMidnightRoll,
  prepareMidnightSetBlueFallbackRolling,
  prepareMidnightSupplyBlueMakeLend,
  prepareMidnightSupplyCollateral,
  prepareMidnightSupplyCollateralBatch,
  prepareMidnightSupplyCollateralMakeBorrow,
  prepareMidnightSupplyCollateralTakeBorrow,
  prepareMidnightSupplyCollateralWithNative,
  prepareMidnightTakeBorrow,
  prepareMidnightTakeLend,
  prepareMidnightTakeRepayWithdrawCollateral,
  prepareMidnightTakeWithdraw,
  prepareMidnightWithdrawCollateral,
  prepareMidnightWithdrawCollateralBatch,
} from '../../../src/index.js';
import {
  midnightAddresses,
  midnightApiTake,
  midnightMarket,
  midnightMarketId,
  midnightTwoCollateralMarket,
} from '../midnight.js';
import { type BuilderFixture, calldataOriginAt, fixtureMetadata, metadataAt } from './types.js';

const now = 1_000n;
const deadline = 1_600n;
const chainId = base.id;
const { maker, taker, loanToken, collateralToken, secondCollateralToken } = midnightAddresses;
const wNative = getChainAddress(chainId, 'wNative');
const midnight = getChainAddress(chainId, 'midnight');
const blue = getChainAddress(chainId, 'blue');
const metadata = metadataAt(now);

/** Blue market that parks a maker's lend assets until an offer fills. */
const parkingMarket = new BlueMarketParams({
  loanToken,
  collateralToken,
  oracle: midnightAddresses.oracle,
  irm: zeroAddress,
  lltv: 770_000_000_000_000_000n,
});

const block = {
  baseFeePerGas: '0x0',
  difficulty: '0x0',
  extraData: '0x',
  gasLimit: '0x1c9c380',
  gasUsed: '0x0',
  hash: `0x${'01'.repeat(32)}`,
  logsBloom: `0x${'00'.repeat(256)}`,
  miner: zeroAddress,
  mixHash: `0x${'02'.repeat(32)}`,
  nonce: '0x0000000000000000',
  number: '0x1',
  parentHash: `0x${'03'.repeat(32)}`,
  receiptsRoot: `0x${'04'.repeat(32)}`,
  sha3Uncles: `0x${'05'.repeat(32)}`,
  stateRoot: `0x${'06'.repeat(32)}`,
  timestamp: numberToHex(now),
  totalDifficulty: '0x0',
  transactions: [],
  transactionsRoot: `0x${'07'.repeat(32)}`,
};

/**
 * A Base client at the block timestamped `now`, whose account has approved and authorized nothing.
 * Every Midnight market is created, and every account holds credit and debt in it, so reduce-only
 * offers can be published.
 */
function client() {
  const handle = createMockClient(base);
  for (const address of [loanToken, collateralToken, secondCollateralToken, wNative]) {
    mockRead(handle, { address, abi: erc20Abi, functionName: 'allowance', result: 0n });
  }
  mockRead(handle, {
    address: midnight,
    abi: midnightAbi,
    functionName: 'isAuthorized',
    result: false,
  });
  mockRead(handle, {
    address: midnight,
    abi: midnightAbi,
    functionName: 'marketState',
    result: [1n, 0n, 0n, 0n, 0, 0, 0, 0, 0, 0, 0, 0, 1],
  });
  for (const [functionName, result] of [
    ['consumed', 0n],
    ['credit', 100n],
    ['debt', 100n],
    ['defaultContinuousFee', 0],
    ['isLltvEnabled', true],
    ['isLiquidationCursorEnabled', true],
  ] as const) {
    mockRead(handle, { address: midnight, abi: midnightAbi, functionName, result });
  }
  mockRead(handle, {
    address: parkingMarket.oracle,
    abi: blueOracleAbi,
    functionName: 'price',
    result: ORACLE_PRICE_SCALE,
  });
  mockRead(handle, { address: blue, abi: blueAbi, functionName: 'isAuthorized', result: false });
  mockRead(handle, {
    address: blue,
    abi: blueAbi,
    functionName: 'idToMarketParams',
    result: [
      parkingMarket.loanToken,
      parkingMarket.collateralToken,
      parkingMarket.oracle,
      parkingMarket.irm,
      parkingMarket.lltv,
    ],
  });
  mockRead(handle, {
    address: blue,
    abi: blueAbi,
    functionName: 'market',
    result: [10n ** 12n, 10n ** 18n, 0n, 0n, now - 600n, 0n],
  });
  mockRead(handle, {
    address: blue,
    abi: blueAbi,
    functionName: 'position',
    result: [10n ** 18n, 0n, 0n],
  });
  const serve = handle.request.getMockImplementation();
  handle.request.mockImplementation(async (call) => {
    if (call.method === 'eth_blockNumber') {
      return block.number;
    }
    return call.method === 'eth_getBlockByNumber' ? block : serve?.(call);
  });
  return handle.client;
}

const entity = () =>
  client()
    .extend(morphoViemExtension({ metadata: fixtureMetadata }))
    .morpho.midnight(chainId);

const planIntent = {
  chainId,
  now,
  expiresAt: Number(deadline),
  calldataOrigin: calldataOriginAt(now),
};
const takerPlan = { ...planIntent, account: taker };
const takerEntity = { accountAddress: taker, now };
const makerPlan = { ...planIntent, account: maker, validation: false } as const;
const makerEntity = { accountAddress: maker, now, deadline, validation: false } as const;

function marketOf(
  params: IMarketParams,
  { totalUnits = 1_000n, withdrawable = 0n }: { totalUnits?: bigint; withdrawable?: bigint } = {},
) {
  return new Market({
    params,
    totalUnits,
    lossFactor: 0n,
    withdrawable,
    continuousFeeCredit: 0n,
    settlementFeeCbps: [0, 0, 0, 0, 0, 0, 0],
    continuousFee: 0,
    tickSpacing: 1,
  });
}

function positionOf(
  marketData: Market,
  {
    debt = 0n,
    credit = 0n,
    collateral = [1_000n],
  }: { debt?: bigint; credit?: bigint; collateral?: bigint[] },
) {
  return new AccrualPosition(
    {
      user: taker,
      debt,
      credit,
      // A pending fee accruing since before `now` makes redeemable credit depend on the time.
      pendingFee: credit === 0n ? 0n : 10n,
      lastAccrual: now - 500n,
      lastLossFactor: 0n,
      collateralBitmap: collateral.reduce(
        (bitmap, assets, index) => (assets > 0n ? bitmap | (1n << BigInt(index)) : bitmap),
        0n,
      ),
      collateral,
    },
    marketData,
  );
}

const lend = {
  marketData: marketOf(midnightMarket),
  target: { type: 'assets', assets: 100n, minUnits: 100n },
  takeableOffers: [midnightApiTake()],
  maxContinuousFee: 0n,
} as const;

const borrowMarket = new MarketParams({
  ...midnightMarket,
  maturity: now + 3n * 3_600n,
  collateralParams: [{ ...midnightMarket.collateralParams[0]!, token: wNative }],
});
const borrow = {
  marketData: marketOf(borrowMarket),
  positionData: positionOf(marketOf(borrowMarket), {}),
  collateralPrices: [ORACLE_PRICE_SCALE],
  takeableOffers: [midnightApiTake({ market: borrowMarket, buy: true, tick: MAX_TICK })],
  target: { type: 'assets', assets: 50n, maxUnits: 55n },
} as const;
const borrowAction = {
  chainId,
  market: borrowMarket,
  target: borrow.target,
  receiver: taker,
  takeableOffers: borrow.takeableOffers,
  deadline,
  metadata,
};
const borrowSupplies = [{ collateralIndex: 0n, assets: 100n }];

const exitMarket = marketOf(midnightMarket, { withdrawable: 300n });
const exit = {
  marketData: exitMarket,
  positionData: positionOf(exitMarket, { credit: 250n, collateral: [0n] }),
  takeableOffers: [midnightApiTake({ buy: true, tick: MAX_TICK })],
  target: { type: 'assets', assets: 50n, maxUnits: 55n },
} as const;

const debtMarket = marketOf(midnightMarket);
const debt = {
  marketData: debtMarket,
  positionData: positionOf(debtMarket, { debt: 100n, collateral: [200n] }),
  collateralPrices: [ORACLE_PRICE_SCALE],
  collateralWithdrawals: [{ collateralIndex: 0n, assets: 10n }],
  collateralReceiver: maker,
};
const takeRepay = {
  takeableOffers: [midnightApiTake({ tick: MAX_TICK })],
  target: { type: 'units', units: 40n, maxBuyerAssets: 44n },
  repayEnabled: true,
  maxContinuousFee: 0n,
} as const;
const repay = { type: 'full', maxBuyerAssets: 110n } as const;

const nativeMarket = new MarketParams({
  ...midnightMarket,
  collateralParams: [{ ...midnightMarket.collateralParams[0]!, token: wNative }],
});
const batchMarket = marketOf(midnightTwoCollateralMarket);
const batchPosition = positionOf(batchMarket, { collateral: [200n, 50n] });
const batch = [
  { collateralIndex: 1n, assets: 5n },
  { collateralIndex: 0n, assets: 10n },
];

const rollingConfig = {
  start: 1_000n,
  end: 2_000n,
  incentiveAtStart: 1n,
  incentiveAtEnd: 2n,
  minRollableAssets: 5n,
};
const blueMarketParams = getMidnightRollBlueMarketParams({
  chainId,
  market: midnightMarket,
  collateralIndex: 0n,
});
const setConfig = {
  midnightMarket: midnightMarketId,
  blueMarket: BlueMarketUtils.getMarketId(blueMarketParams),
  config: rollingConfig,
  enabled: true,
};
const roll = {
  midnightMarket,
  blueMarketParams,
  user: taker,
  config: rollingConfig,
  assets: 1_000n,
};

const groups: Hex[] = [`0x${'aa'.repeat(32)}`, `0x${'bb'.repeat(32)}`];
const cancellations = [{ group: groups[0]!, maxConsumed: 42n }];
/** Maker payloads only accept maturities at 15:00 UTC. */
const makeMarket = new MarketParams({ ...midnightMarket, maturity: 15n * 3_600n });

function offers(terms: Partial<Parameters<typeof Offer.create>[0]>) {
  return {
    type: 'priceV1',
    entries: [
      {
        offer: Offer.create({
          market: makeMarket,
          maker,
          buy: false,
          start: now,
          expiry: 1_800n,
          tick: 5_000n,
          ratifier: getChainAddress(chainId, 'priceRatifierV1'),
          maxUnits: 100n,
          ...terms,
        }),
      },
    ],
  } as const;
}

const makeLend = {
  offers: offers({ buy: true, maxUnits: 0n, maxAssets: 100n }),
  loanToken,
  loanAssets: 100n,
  cancellations,
};
const makeRepay = {
  offers: offers({ buy: true, reduceOnly: true }),
  loanToken,
  loanAssets: 100n,
};
const parkedLend = {
  offers: offers({
    buy: true,
    // The parking flow publishes the first group.
    group: padHex('0x01', { size: 32 }),
    callback: getMidnightBlueBuyCallbackAddress({ chainId, owner: maker, salt: zeroHash }),
    callbackData: getMidnightBlueBuyCallbackData(parkingMarket),
  }),
  blueMarket: parkingMarket,
  assetsToPark: 100n,
  callbackSalt: zeroHash,
};
const collateralBorrow = {
  offers: offers({ group: padHex('0x01', { size: 32 }) }),
  collateral: { market: makeMarket, supplies: borrowSupplies },
};

/** Midnight taker, maker, collateral and rolling operations. */
export const midnightFixtures: readonly BuilderFixture[] = [
  {
    operation: 'Midnight take lend',
    now,
    builders: {
      'MorphoMidnight.takeLend': () => entity().takeLend({ ...takerEntity, ...lend, deadline }),
      prepareMidnightTakeLend: () => prepareMidnightTakeLend(client(), { ...takerPlan, ...lend }),
      midnightTakeLend: () =>
        midnightTakeLend({
          chainId,
          market: midnightMarket,
          target: lend.target,
          takeableOffers: lend.takeableOffers,
          maxContinuousFee: 0n,
          deadline,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight take borrow',
    now,
    builders: {
      'MorphoMidnight.takeBorrow': () =>
        entity().takeBorrow({ ...takerEntity, ...borrow, deadline }),
      prepareMidnightTakeBorrow: () =>
        prepareMidnightTakeBorrow(client(), { ...takerPlan, ...borrow }),
      midnightTakeBorrow: () => midnightTakeBorrow(borrowAction),
    },
  },
  {
    operation: 'Midnight supply collateral and take borrow',
    now,
    builders: {
      'MorphoMidnight.supplyCollateralTakeBorrow': () =>
        entity().supplyCollateralTakeBorrow({
          ...takerEntity,
          ...borrow,
          collateralSupplies: borrowSupplies,
          nativeAmount: 40n,
          deadline,
        }),
      prepareMidnightSupplyCollateralTakeBorrow: () =>
        prepareMidnightSupplyCollateralTakeBorrow(client(), {
          ...takerPlan,
          ...borrow,
          collateralSupplies: borrowSupplies,
          nativeAmount: 40n,
        }),
      midnightSupplyCollateralTakeBorrow: () =>
        midnightSupplyCollateralTakeBorrow({
          ...borrowAction,
          collateralSupplies: borrowSupplies,
          nativeAmount: 40n,
        }),
    },
  },
  {
    operation: 'Midnight take withdraw',
    now,
    builders: {
      'MorphoMidnight.takeWithdraw': () =>
        entity().takeWithdraw({ ...takerEntity, ...exit, deadline }),
      prepareMidnightTakeWithdraw: () =>
        prepareMidnightTakeWithdraw(client(), { ...takerPlan, ...exit }),
      midnightTakeWithdraw: () =>
        midnightTakeWithdraw({
          chainId,
          market: midnightMarket,
          target: exit.target,
          receiver: taker,
          takeableOffers: exit.takeableOffers,
          deadline,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight take repay and withdraw collateral',
    now,
    builders: {
      'MorphoMidnight.takeRepayWithdrawCollateral': () =>
        entity().takeRepayWithdrawCollateral({ ...takerEntity, ...debt, ...takeRepay, deadline }),
      prepareMidnightTakeRepayWithdrawCollateral: () =>
        prepareMidnightTakeRepayWithdrawCollateral(client(), {
          ...takerPlan,
          ...debt,
          ...takeRepay,
        }),
      midnightTakeRepayWithdrawCollateral: () =>
        midnightTakeRepayWithdrawCollateral({
          chainId,
          market: midnightMarket,
          ...takeRepay,
          collateralWithdrawals: debt.collateralWithdrawals,
          collateralReceiver: debt.collateralReceiver,
          deadline,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight full repay and withdraw collateral',
    now,
    builders: {
      'MorphoMidnight.repayWithdrawCollateral': () =>
        entity().repayWithdrawCollateral({ ...takerEntity, ...debt, repay, deadline }),
      prepareMidnightRepayWithdrawCollateral: () =>
        prepareMidnightRepayWithdrawCollateral(client(), { ...takerPlan, ...debt, repay }),
      midnightRepayWithdrawCollateral: () =>
        midnightRepayWithdrawCollateral({
          chainId,
          market: midnightMarket,
          repay,
          collateralWithdrawals: debt.collateralWithdrawals,
          collateralReceiver: debt.collateralReceiver,
          deadline,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight redeem all credit',
    now,
    builders: {
      'MorphoMidnight.redeem': () =>
        entity().redeem({ ...takerEntity, positionData: exit.positionData }),
      prepareMidnightRedeem: () =>
        prepareMidnightRedeem(client(), { ...takerPlan, positionData: exit.positionData }),
      midnightRedeem: () =>
        midnightRedeem({
          chainId,
          market: midnightMarket,
          units: 100n,
          onBehalf: taker,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight supply collateral',
    now,
    builders: {
      'MorphoMidnight.supplyCollateral': () =>
        entity().supplyCollateral({
          ...takerEntity,
          marketData: marketOf(midnightMarket),
          collateralAssets: 100n,
        }),
      prepareMidnightSupplyCollateral: () =>
        prepareMidnightSupplyCollateral(client(), {
          ...takerPlan,
          market: midnightMarket,
          collateralAssets: 100n,
        }),
      midnightSupplyCollateral: () =>
        midnightSupplyCollateral({
          chainId,
          market: midnightMarket,
          assets: 100n,
          onBehalf: taker,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight supply collateral with native',
    now,
    builders: {
      'MorphoMidnight.supplyCollateralWithNative': () =>
        entity().supplyCollateralWithNative({
          ...takerEntity,
          marketData: marketOf(nativeMarket),
          collateralAssets: 100n,
          nativeAmount: 40n,
          deadline,
        }),
      prepareMidnightSupplyCollateralWithNative: () =>
        prepareMidnightSupplyCollateralWithNative(client(), {
          ...takerPlan,
          market: nativeMarket,
          collateralAssets: 100n,
          nativeAmount: 40n,
        }),
      midnightSupplyCollateralWithNative: () =>
        midnightSupplyCollateralWithNative({
          chainId,
          market: nativeMarket,
          assets: 100n,
          accountAddress: taker,
          nativeAmount: 40n,
          deadline,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight supply collateral batch',
    now,
    builders: {
      'MorphoMidnight.supplyCollateralBatch': () =>
        entity().supplyCollateralBatch({
          ...takerEntity,
          marketData: batchMarket,
          collateralSupplies: batch,
        }),
      prepareMidnightSupplyCollateralBatch: () =>
        prepareMidnightSupplyCollateralBatch(client(), {
          ...takerPlan,
          market: midnightTwoCollateralMarket,
          collateralSupplies: batch,
        }),
      midnightSupplyCollateralBatch: () =>
        midnightSupplyCollateralBatch({
          chainId,
          market: midnightTwoCollateralMarket,
          collateralSupplies: batch,
          onBehalf: taker,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight withdraw collateral',
    now,
    builders: {
      'MorphoMidnight.withdrawCollateral': () =>
        entity().withdrawCollateral({
          ...takerEntity,
          marketData: batchMarket,
          positionData: batchPosition,
          collateralPrices: [],
          assets: 10n,
        }),
      prepareMidnightWithdrawCollateral: () =>
        prepareMidnightWithdrawCollateral(client(), {
          ...takerPlan,
          marketData: batchMarket,
          positionData: batchPosition,
          collateralPrices: [],
          assets: 10n,
        }),
      midnightWithdrawCollateral: () =>
        midnightWithdrawCollateral({
          chainId,
          market: midnightTwoCollateralMarket,
          assets: 10n,
          onBehalf: taker,
          receiver: taker,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight withdraw collateral batch',
    now,
    builders: {
      'MorphoMidnight.withdrawCollateralBatch': () =>
        entity().withdrawCollateralBatch({
          ...takerEntity,
          marketData: batchMarket,
          positionData: batchPosition,
          collateralPrices: [],
          collateralWithdrawals: batch,
        }),
      prepareMidnightWithdrawCollateralBatch: () =>
        prepareMidnightWithdrawCollateralBatch(client(), {
          ...takerPlan,
          marketData: batchMarket,
          positionData: batchPosition,
          collateralPrices: [],
          collateralWithdrawals: batch,
        }),
      midnightWithdrawCollateralBatch: () =>
        midnightWithdrawCollateralBatch({
          chainId,
          market: midnightTwoCollateralMarket,
          collateralWithdrawals: batch,
          onBehalf: taker,
          receiver: taker,
          metadata,
        }),
    },
  },
  {
    operation: 'Midnight cancel offers',
    now,
    builders: {
      'MorphoMidnight.cancelOffers': () => entity().cancelOffers({ ...takerEntity, groups }),
      prepareMidnightCancelOffers: () =>
        prepareMidnightCancelOffers(client(), { ...takerPlan, groups }),
      midnightCancelOffers: () =>
        midnightCancelOffers({ chainId, groups, onBehalf: taker, metadata }),
    },
  },
  {
    operation: 'Midnight set Blue fallback rolling',
    now,
    builders: {
      'MorphoMidnight.setBlueFallbackRolling': () =>
        entity().setBlueFallbackRolling({ ...takerEntity, ...setConfig }),
      prepareMidnightSetBlueFallbackRolling: () =>
        prepareMidnightSetBlueFallbackRolling(client(), { ...takerPlan, ...setConfig }),
      midnightBlueFallbackRollingSetConfig: () =>
        midnightBlueFallbackRollingSetConfig({ chainId, user: taker, ...setConfig, metadata }),
    },
  },
  {
    operation: 'Midnight roll to Blue',
    now,
    builders: {
      'MorphoMidnight.roll': () => entity().roll({ ...roll, now }),
      prepareMidnightRoll: () =>
        prepareMidnightRoll(client(), { ...planIntent, account: maker, ...roll }),
      midnightBlueFallbackRollingRoll: () =>
        midnightBlueFallbackRollingRoll({ chainId, ...roll, metadata }),
    },
  },
  {
    operation: 'Midnight make lend',
    now,
    builders: {
      'MorphoMidnight.makeLend': () => entity().makeLend({ ...makerEntity, ...makeLend }),
      prepareMidnightMakeLend: () =>
        prepareMidnightMakeLend(client(), { ...makerPlan, ...makeLend }),
    },
  },
  {
    operation: 'Midnight make repay',
    now,
    builders: {
      'MorphoMidnight.makeRepay': () => entity().makeRepay({ ...makerEntity, ...makeRepay }),
      prepareMidnightMakeRepay: () =>
        prepareMidnightMakeRepay(client(), { ...makerPlan, ...makeRepay }),
    },
  },
  {
    operation: 'Midnight make borrow',
    now,
    builders: {
      'MorphoMidnight.makeBorrow': () =>
        entity().makeBorrow({ ...makerEntity, offers: offers({}) }),
      prepareMidnightMakeBorrow: () =>
        prepareMidnightMakeBorrow(client(), { ...makerPlan, offers: offers({}) }),
    },
  },
  {
    operation: 'Midnight make withdraw',
    now,
    builders: {
      'MorphoMidnight.makeWithdraw': () =>
        entity().makeWithdraw({ ...makerEntity, offers: offers({ reduceOnly: true }) }),
      prepareMidnightMakeWithdraw: () =>
        prepareMidnightMakeWithdraw(client(), {
          ...makerPlan,
          offers: offers({ reduceOnly: true }),
        }),
    },
  },
  {
    operation: 'Midnight supply Blue and make lend',
    now,
    builders: {
      'MorphoMidnight.supplyBlueMakeLend': () =>
        entity().supplyBlueMakeLend({ ...makerEntity, ...parkedLend }),
      prepareMidnightSupplyBlueMakeLend: () =>
        prepareMidnightSupplyBlueMakeLend(client(), { ...makerPlan, ...parkedLend }),
    },
  },
  {
    operation: 'Midnight supply collateral and make borrow',
    now,
    builders: {
      'MorphoMidnight.supplyCollateralMakeBorrow': () =>
        entity().supplyCollateralMakeBorrow({ ...makerEntity, ...collateralBorrow }),
      prepareMidnightSupplyCollateralMakeBorrow: () =>
        prepareMidnightSupplyCollateralMakeBorrow(client(), { ...makerPlan, ...collateralBorrow }),
    },
  },
  {
    operation: 'Midnight cancel and make',
    now,
    sender: maker,
    builders: {
      midnightCancelAndMake: () =>
        midnightCancelAndMake({ chainId, cancellations, deadline, metadata }),
    },
  },
  {
    operation: 'Midnight authorization',
    now,
    sender: taker,
    builders: {
      midnightSetIsAuthorized: () =>
        midnightSetIsAuthorized({
          chainId,
          authorized: getChainAddress(chainId, 'midnightBundlesV2'),
          onBehalf: taker,
          metadata,
        }),
    },
  },
];
