import { ChainId, getChainAddress } from '@morpho-org/blue-sdk';
import {
  midnightTakeBorrow,
  midnightTakeLend,
  midnightTakeRepayWithdrawCollateral,
  midnightTakeWithdraw,
} from '@morpho-org/morpho-sdk';
import { midnightBundlesV2Abi } from '@morpho-org/morpho-sdk/abis';
import { MarketParams, Offer } from '@morpho-org/morpho-sdk/midnight/entities';
import { OfferUtils } from '@morpho-org/morpho-sdk/midnight/utils';
import { type Address, decodeFunctionData, encodeFunctionData, getAbiItem, type Hex } from 'viem';
import { describe, expect, test } from 'vitest';

import type { ParsedTransaction } from './request/parse-request.js';

import { MidnightTakeBoundTooLooseSimulationError, SimulationValidationError } from '../errors.js';
import { midnightTakeBoundFailures } from './midnight-take-bound.js';

const chainId = ChainId.BaseMainnet;
const OWNER: Address = '0x1111111111111111111111111111111111111111';
const MAKER: Address = '0x2222222222222222222222222222222222222222';
const BUNDLE = getChainAddress(chainId, 'midnightBundlesV2');

const market = new MarketParams({
  chainId,
  midnight: getChainAddress(chainId, 'midnight'),
  loanToken: '0x3333333333333333333333333333333333333333',
  collateralParams: [
    {
      token: '0x4444444444444444444444444444444444444444',
      lltv: 770000000000000000n,
      liquidationCursor: 0n,
      oracle: '0x5555555555555555555555555555555555555555',
    },
  ],
  maturity: 2_000_000_000n,
  rcfThreshold: 0n,
  enterGate: '0x0000000000000000000000000000000000000000',
  liquidatorGate: '0x0000000000000000000000000000000000000000',
});

const offers = (buy: boolean) => [
  {
    units: 1_000n,
    offer: OfferUtils.toStruct({
      offer: Offer.create({
        market,
        buy,
        maker: MAKER,
        expiry: market.maturity,
        tick: 5_000n,
        ratifier: getChainAddress(chainId, 'setterRatifier'),
        maxUnits: 1_000n,
        continuousFeeCap: 0n,
      }),
    }),
    ratifierData: '0x' as Hex,
  },
];
const common = { chainId, market, deadline: 1_900_000_000n } as const;

const takes = [
  midnightTakeLend({
    ...common,
    takeableOffers: offers(false),
    maxContinuousFee: 0n,
    target: { type: 'units', units: 1_000n, maxBuyerAssets: 1_000n },
  }),
  midnightTakeRepayWithdrawCollateral({
    ...common,
    takeableOffers: offers(false),
    maxContinuousFee: 0n,
    repayEnabled: false,
    collateralWithdrawals: [],
    collateralReceiver: OWNER,
    target: { type: 'assets', assets: 900n, minUnits: 900n },
  }),
  midnightTakeBorrow({
    ...common,
    receiver: OWNER,
    takeableOffers: offers(true),
    target: { type: 'units', units: 1_000n, minSellerAssets: 950n },
  }),
  midnightTakeWithdraw({
    ...common,
    receiver: OWNER,
    takeableOffers: offers(true),
    target: { type: 'assets', assets: 900n, maxUnits: 950n },
  }),
] as const;

const tx = (data: Hex, to: Address = BUNDLE): ParsedTransaction => ({
  from: OWNER,
  to,
  data,
  value: 0n,
});

/** Re-encodes a take with another slippage bound, as a caller bypassing the builders would. */
const withBound = (data: Hex, bound: bigint): Hex => withArg(data, 2, bound);

const withArg = (data: Hex, index: number, value: bigint): Hex => {
  const { functionName, args } = decodeFunctionData({ abi: midnightBundlesV2Abi, data });
  const next = [...(args ?? [])];
  next[index] = value;
  return encodeFunctionData({
    abi: midnightBundlesV2Abi,
    functionName,
    args: next,
  } as Parameters<typeof encodeFunctionData>[0]);
};

const referralFeeIndex = (data: Hex): number => {
  const { functionName } = decodeFunctionData({ abi: midnightBundlesV2Abi, data });
  return getAbiItem({ abi: midnightBundlesV2Abi, name: functionName }).inputs.findIndex(
    ({ name }) => name === 'referralFeePct',
  );
};

const failures = (...transactions: ParsedTransaction[]) =>
  midnightTakeBoundFailures({ chainId, transactions });

describe('[INV-17] midnightTakeBoundFailures', () => {
  test('default: takes built by the SDK pass', () => {
    expect(failures(...takes.map(({ data }) => tx(data)))).toEqual([]);
  });

  test.each([
    { index: 0, bound: 2n ** 127n, field: 'target.maxBuyerAssets' },
    { index: 1, bound: 1n, field: 'target.minUnits' },
    { index: 2, bound: 1n, field: 'target.minSellerAssets' },
    { index: 3, bound: 2n ** 127n, field: 'target.maxUnits' },
  ] as const)('error: $field looser than 10% from the best offer', ({ index, bound, field }) => {
    const [failure, ...rest] = failures(tx(takes[0].data), tx(withBound(takes[index].data, bound)));
    expect(rest).toEqual([]);
    expect(failure).toBeInstanceOf(MidnightTakeBoundTooLooseSimulationError);
    expect(failure).toMatchObject({
      code: 'MIDNIGHT_TAKE_BOUND_TOO_LOOSE',
      severity: 'fatal',
      transactionIndex: 1,
      field,
      value: bound,
    });
    expect(failure?.message).toContain(`Transaction "1" signs a Midnight take whose "${field}"`);
  });

  test('edge: an uppercase selector is still checked', () => {
    const data = withBound(takes[2].data, 1n);
    const upper = `0x${data.slice(2, 10).toUpperCase()}${data.slice(10)}` as Hex;
    expect(failures(tx(upper))).toHaveLength(1);
  });

  test('edge: other targets, other selectors and chains without the bundle are not checked', () => {
    const loose = withBound(takes[2].data, 1n);
    expect(failures(tx(loose, MAKER))).toEqual([]);
    expect(failures(tx('0x12345678'))).toEqual([]);
    expect(failures(tx('0x'))).toEqual([]);
    expect(midnightTakeBoundFailures({ chainId: 999_999_999, transactions: [tx(loose)] })).toEqual(
      [],
    );
  });

  test.each([0, 1, 2, 3] as const)(
    'error: a referral fee the SDK builders refuse on take %i',
    (index) => {
      const run = () =>
        failures(
          tx(withArg(takes[index].data, referralFeeIndex(takes[index].data), 2n * 10n ** 17n)),
        );
      expect(run).toThrow(SimulationValidationError);
      expect(run).toThrow(
        'Transaction "0" calls a Midnight bundle take whose slippage bound cannot be checked',
      );
    },
  );

  test('error: a take whose arguments do not decode', () => {
    const run = () => failures(tx(takes[2].data.slice(0, 74) as Hex));
    expect(run).toThrow(SimulationValidationError);
    expect(run).toThrow(
      'Transaction "0" calls a Midnight bundle take with arguments that do not decode',
    );
  });

  test('behavior: a sell crossing past a shallow best offer is checked against the walked fill', () => {
    const fill = (tick: bigint, units: bigint) => ({
      units,
      offer: OfferUtils.toStruct({
        offer: Offer.create({
          market,
          buy: true,
          maker: MAKER,
          expiry: market.maturity,
          tick,
          ratifier: getChainAddress(chainId, 'setterRatifier'),
          maxUnits: units,
          continuousFeeCap: 0n,
        }),
      }),
      ratifierData: '0x' as Hex,
    });
    // 100 units near 0.958, then deep liquidity near 0.757: 1,000 assets need about 1,304 units.
    const { data } = midnightTakeWithdraw({
      ...common,
      receiver: OWNER,
      takeableOffers: [fill(3_600n, 1_000_000n), fill(4_000n, 100n)],
      target: { type: 'assets', assets: 1_000n, maxUnits: 1_304n },
    });
    expect(failures(tx(data))).toEqual([]);
    expect(failures(tx(withBound(data, 2_000n)))).toEqual([
      expect.objectContaining({ field: 'target.maxUnits', value: 2_000n }),
    ]);
  });
});
