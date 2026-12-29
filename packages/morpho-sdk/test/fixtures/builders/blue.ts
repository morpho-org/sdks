import type { Address } from 'viem';

import { AccrualPosition, Market, MarketParams, ORACLE_PRICE_SCALE } from '@morpho-org/blue-sdk';
import { blueAbi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, mockRead } from '@morpho-org/test/mock';
import { mainnet } from 'viem/chains';

import {
  midnightBlueBuyCallbackAbi,
  midnightBlueBuyCallbackFactoryAbi,
} from '../../../src/abis.js';
import {
  blueBorrow,
  blueRefinance,
  blueRepay,
  blueRepayWithdrawCollateral,
  blueSupply,
  blueSupplyCollateral,
  blueSupplyCollateralBorrow,
  blueWithdraw,
  blueWithdrawBuyCallback,
  blueWithdrawCollateral,
  MIN_DEAD_SHARES,
  morphoViemExtension,
  prepareBlueBorrow,
  prepareBlueRefinance,
  prepareBlueRepay,
  prepareBlueRepayWithdrawCollateral,
  prepareBlueSupply,
  prepareBlueSupplyCollateral,
  prepareBlueSupplyCollateralBorrow,
  prepareBlueWithdraw,
  prepareBlueWithdrawBuyCallback,
  prepareBlueWithdrawCollateral,
} from '../../../src/index.js';
import { type BlueSpentToken, mockBlueChain } from '../../helpers/parity.js';
import { signerAddress } from '../../helpers/signer.js';
import { CbbtcUsdcBlue } from '../blue.js';
import { type BuilderFixture, calldataOriginAt, fixtureMetadata, metadataAt } from './types.js';

const now = 1_800_000_000n;
const chainId = mainnet.id;
const marketParams = new MarketParams(CbbtcUsdcBlue);
const destinationParams = new MarketParams({
  ...CbbtcUsdcBlue,
  oracle: '0x0000000000000000000000000000000000000023',
});
const callbackAddress: Address = '0x00000000000000000000000000000000000000C1';

function positionOf({
  params = marketParams,
  user = signerAddress,
  supplyShares = 0n,
  borrowShares = 0n,
  collateral = 0n,
}: {
  readonly params?: MarketParams;
  readonly user?: Address;
  readonly supplyShares?: bigint;
  readonly borrowShares?: bigint;
  readonly collateral?: bigint;
}) {
  return new AccrualPosition(
    { user, supplyShares, borrowShares, collateral },
    new Market({
      params,
      totalSupplyAssets: 10n ** 24n,
      totalSupplyShares: 10n ** 24n,
      totalBorrowAssets: 10n ** 24n / 2n,
      totalBorrowShares: 10n ** 24n / 2n,
      // An accrual gap makes every amount derived from interest depend on the reference time.
      lastUpdate: now - 600n,
      fee: 0n,
      price: ORACLE_PRICE_SCALE,
      rateAtTarget: 3_170_979_198n,
      deadSupplyShares: MIN_DEAD_SHARES,
    }),
  );
}

const position = positionOf({
  supplyShares: 10n ** 21n,
  borrowShares: 10n ** 18n,
  collateral: 10n ** 24n,
});
const emptyDestination = positionOf({ params: destinationParams });
const nearCapPosition = positionOf({ collateral: 10n ** 18n });
// An 85% LTV under the 85.57% cap: near enough for the cap, not the LTV, to set the signed `maxLtv`.
const nearCapBorrowAssets = 85n * 10n ** 16n;
const callbackPosition = positionOf({ user: callbackAddress, supplyShares: 10n ** 21n });

const snapshotsOf = (data: AccrualPosition) => ({
  marketId: data.market.id,
  marketData: { chainId, market: data.market },
  positionData: { chainId, position: data },
});

/** A signed-permit Blue supply plan's input, for the stages that transform an existing plan. */
export const blueSupplyPlanInput = {
  chainId,
  account: signerAddress,
  now,
  supportSignature: true,
  calldataOrigin: calldataOriginAt(now),
  ...snapshotsOf(position),
  assets: 10n ** 18n,
};

function blueOperations(supportSignature: boolean): readonly BuilderFixture[] {
  const clientFor = (spent: readonly BlueSpentToken[]) =>
    mockBlueChain(marketParams, { allowance: 0n, authorized: false, spent }).client;
  const entityFor = (spent: readonly BlueSpentToken[]) =>
    clientFor(spent)
      .extend(
        morphoViemExtension({
          supportSignature,
          metadata: fixtureMetadata,
        }),
      )
      .morpho.blue(marketParams, chainId);

  const entityIntent = { userAddress: signerAddress, now, deadline: now + 7_200n };
  // The plan's omitted expiry defaults to the same deadline, counted from the explicit time.
  const planIntent = {
    chainId,
    account: signerAddress,
    now,
    supportSignature,
    calldataOrigin: calldataOriginAt(now),
  };
  const planPosition = { ...planIntent, ...snapshotsOf(position) };
  const action = { market: { chainId, marketParams }, metadata: metadataAt(now) };
  const actionArgs = { userAddress: signerAddress, deadline: now + 7_200n };
  const maxLtv = 800_000_000_000_000_000n;
  const amount = 10n ** 18n;
  const repay = { repayAssets: 10n ** 17n, repayShares: 0n, maxRepayAssets: 10n ** 17n };
  const name = (operation: string) =>
    `${operation}, prerequisites as ${supportSignature ? 'signatures' : 'transactions'}`;

  return [
    {
      operation: name('Blue supply'),
      now,
      builders: {
        'MorphoBlue.supply': () =>
          entityFor(['loanToken']).supply({
            ...entityIntent,
            marketData: position.market,
            assets: amount,
          }),
        prepareBlueSupply: () =>
          prepareBlueSupply(clientFor(['loanToken']), { ...planPosition, assets: amount }),
        blueSupply: () => blueSupply({ ...action, args: { ...actionArgs, assets: amount } }),
      },
    },
    {
      operation: name('Blue withdraw'),
      now,
      builders: {
        'MorphoBlue.withdraw': () =>
          entityFor([]).withdraw({ ...entityIntent, positionData: position, assets: amount }),
        prepareBlueWithdraw: () =>
          prepareBlueWithdraw(clientFor([]), { ...planPosition, assets: amount }),
        blueWithdraw: () =>
          blueWithdraw({
            ...action,
            args: { ...actionArgs, withdrawAssets: amount, withdrawShares: 0n },
          }),
      },
    },
    {
      operation: name('Blue supply collateral'),
      now,
      builders: {
        'MorphoBlue.supplyCollateral': () =>
          entityFor(['collateralToken']).supplyCollateral({
            ...entityIntent,
            collateralAssets: amount,
          }),
        prepareBlueSupplyCollateral: () =>
          prepareBlueSupplyCollateral(clientFor(['collateralToken']), {
            ...planPosition,
            collateralAssets: amount,
          }),
        blueSupplyCollateral: () =>
          blueSupplyCollateral({ ...action, args: { ...actionArgs, collateralAssets: amount } }),
      },
    },
    {
      operation: name('Blue withdraw collateral'),
      now,
      builders: {
        'MorphoBlue.withdrawCollateral': () =>
          entityFor([]).withdrawCollateral({
            ...entityIntent,
            positionData: position,
            collateralAssets: amount,
          }),
        prepareBlueWithdrawCollateral: () =>
          prepareBlueWithdrawCollateral(clientFor([]), {
            ...planPosition,
            collateralAssets: amount,
          }),
        blueWithdrawCollateral: () =>
          blueWithdrawCollateral({
            ...action,
            args: { ...actionArgs, collateralAssets: amount, maxLtv },
          }),
      },
    },
    {
      operation: name('Blue borrow'),
      now,
      builders: {
        'MorphoBlue.borrow': () =>
          entityFor([]).borrow({ ...entityIntent, positionData: position, borrowAssets: amount }),
        prepareBlueBorrow: () =>
          prepareBlueBorrow(clientFor([]), { ...planPosition, borrowAssets: amount }),
        blueBorrow: () =>
          blueBorrow({ ...action, args: { ...actionArgs, borrowAssets: amount, maxLtv } }),
      },
    },
    {
      operation: name('Blue full repay'),
      now,
      builders: {
        'MorphoBlue.repay': () =>
          entityFor(['loanToken']).repay({
            ...entityIntent,
            positionData: position,
            repayShares: position.borrowShares,
          }),
        prepareBlueRepay: () =>
          prepareBlueRepay(clientFor(['loanToken']), {
            ...planPosition,
            mode: { type: 'shares', amount: position.borrowShares },
          }),
        blueRepay: () => blueRepay({ ...action, args: { ...actionArgs, ...repay } }),
      },
    },
    {
      operation: name('Blue full repay and withdraw collateral'),
      now,
      builders: {
        'MorphoBlue.repayWithdrawCollateral': () =>
          entityFor(['loanToken']).repayWithdrawCollateral({
            ...entityIntent,
            positionData: position,
            repayShares: position.borrowShares,
            collateralAssets: amount,
          }),
        prepareBlueRepayWithdrawCollateral: () =>
          prepareBlueRepayWithdrawCollateral(clientFor(['loanToken']), {
            ...planPosition,
            repayShares: position.borrowShares,
            collateralAssets: amount,
          }),
        blueRepayWithdrawCollateral: () =>
          blueRepayWithdrawCollateral({
            ...action,
            args: { ...actionArgs, ...repay, collateralAssets: amount, maxLtv },
          }),
      },
    },
    {
      operation: name('Blue supply collateral and borrow'),
      now,
      builders: {
        'MorphoBlue.supplyCollateralBorrow': () =>
          entityFor(['collateralToken']).supplyCollateralBorrow({
            ...entityIntent,
            positionData: position,
            collateralAssets: amount,
            borrowAssets: amount,
          }),
        prepareBlueSupplyCollateralBorrow: () =>
          prepareBlueSupplyCollateralBorrow(clientFor(['collateralToken']), {
            ...planPosition,
            collateralAssets: amount,
            borrowAssets: amount,
          }),
        blueSupplyCollateralBorrow: () =>
          blueSupplyCollateralBorrow({
            ...action,
            args: { ...actionArgs, collateralAssets: amount, borrowAssets: amount, maxLtv },
          }),
      },
    },
    {
      operation: name('Blue refinance'),
      now,
      builders: {
        'MorphoBlue.refinance': () =>
          entityFor([]).refinance({
            ...entityIntent,
            positionData: position,
            destination: { marketParams: destinationParams, positionData: emptyDestination },
          }),
        prepareBlueRefinance: () =>
          prepareBlueRefinance(clientFor([]), {
            ...planIntent,
            source: snapshotsOf(position),
            destination: snapshotsOf(emptyDestination),
          }),
        blueRefinance: () =>
          blueRefinance({
            market: {
              chainId,
              sourceMarketParams: marketParams,
              destinationMarketParams: destinationParams,
            },
            args: { ...actionArgs, maxLtv },
            metadata: action.metadata,
          }),
      },
    },
  ];
}

const nearCapClient = () =>
  mockBlueChain(marketParams, { allowance: 0n, authorized: false, spent: [] }).client;

function callbackClient() {
  const handle = createMockClient(mainnet);
  mockRead(handle, {
    address: getChainAddress(chainId, 'midnightBlueBuyCallbackFactory'),
    abi: midnightBlueBuyCallbackFactoryAbi,
    functionName: 'isBlueBuyCallback',
    result: true,
  });
  mockRead(handle, {
    address: callbackAddress,
    abi: midnightBlueBuyCallbackAbi,
    functionName: 'OWNER',
    result: signerAddress,
  });
  mockRead(handle, {
    address: getChainAddress(chainId, 'blue'),
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: true,
  });
  return handle.client;
}

/** Morpho Blue operations through BlueBundlesV1, plus the direct buy-callback withdrawal. */
export const blueFixtures: readonly BuilderFixture[] = [
  ...blueOperations(true),
  ...blueOperations(false),
  {
    operation: 'Blue borrow, close to the LTV cap',
    now,
    builders: {
      'MorphoBlue.borrow': () =>
        nearCapClient()
          .extend(morphoViemExtension({ supportSignature: false, metadata: fixtureMetadata }))
          .morpho.blue(marketParams, chainId)
          .borrow({
            userAddress: signerAddress,
            now,
            deadline: now + 7_200n,
            positionData: nearCapPosition,
            borrowAssets: nearCapBorrowAssets,
          }),
      prepareBlueBorrow: () =>
        prepareBlueBorrow(nearCapClient(), {
          chainId,
          account: signerAddress,
          now,
          supportSignature: false,
          calldataOrigin: calldataOriginAt(now),
          ...snapshotsOf(nearCapPosition),
          borrowAssets: nearCapBorrowAssets,
        }),
    },
  },
  {
    operation: 'Blue withdraw from a buy callback',
    now,
    builders: {
      'MorphoBlue.withdrawBuyCallback': () =>
        callbackClient()
          .extend(morphoViemExtension({ metadata: fixtureMetadata }))
          .morpho.blue(marketParams, chainId)
          .withdrawBuyCallback({
            userAddress: signerAddress,
            callbackAddress,
            positionData: callbackPosition,
            now,
          }),
      prepareBlueWithdrawBuyCallback: () =>
        prepareBlueWithdrawBuyCallback(callbackClient(), {
          chainId,
          account: signerAddress,
          callbackAddress,
          now,
          calldataOrigin: calldataOriginAt(now),
          ...snapshotsOf(callbackPosition),
        }),
      blueWithdrawBuyCallback: () =>
        blueWithdrawBuyCallback({
          market: { chainId, marketParams },
          args: {
            callbackAddress,
            userAddress: signerAddress,
            shares: callbackPosition.supplyShares,
          },
          metadata: metadataAt(now),
        }),
    },
  },
];
