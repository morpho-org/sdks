import { MarketUtils, ZERO_EX_ALLOWANCE_HOLDER_ADDRESS } from '@morpho-org/blue-sdk';
import {
  DEFAULT_LLTV_BUFFER,
  getExecutionMaxLtv,
  getSafeLtv,
  LEVERAGE_DELEVER_MAX_LTV_MARGIN,
} from '@morpho-org/morpho-sdk';
import {
  blueAbi,
  zeroExAllowanceHolderAbi,
  zeroExLeverageBundlesV1Abi,
} from '@morpho-org/morpho-sdk/abis';
import {
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  ethAddress,
  getAbiItem,
  getAddress,
  type Hex,
  maxUint256,
  pad,
  toHex,
  zeroAddress,
} from 'viem';
import { describe, expect, test } from 'vitest';

import type { LeverageOperationLimit } from '../limits.js';
import type { RawLog, Transfer } from '../types.js';
import type { ParsedTransaction } from './request/parse-request.js';
import type { StateValue } from './state/read-state.js';

import { LeverageLimitViolationError, LeverageOperationMismatchError } from '../errors.js';
import {
  type LeverageCall,
  leverageApprovals,
  leverageNativeValue,
  leverageSpendTokens,
  leverageWalletTokens,
  matchLeverageCall,
  planLeverageReads,
  verifyLeverageOperation,
} from './leverage-operations.js';

const OWNER: Address = '0x1111111111111111111111111111111111111111';
const OTHER: Address = '0x2222222222222222222222222222222222222222';
const MIXED_CASE_SENDER: Address = '0xABcdEFABcdEFabcdEfAbCdefabcdeFABcDEFabCD';
const BUNDLE: Address = '0x4444444444444444444444444444444444444444';
const SETTLER: Address = '0x5555555555555555555555555555555555555555';
const MORPHO: Address = '0x6666666666666666666666666666666666666666';
const LOAN = getAddress('0x00000000000000000000000000000000000000A1');
const COLLATERAL = getAddress('0x00000000000000000000000000000000000000C1');
const WNATIVE = getAddress('0x00000000000000000000000000000000000000e1');
const MARKET_PARAMS = {
  loanToken: LOAN,
  collateralToken: COLLATERAL,
  oracle: getAddress('0x00000000000000000000000000000000000000AC'),
  irm: getAddress('0x00000000000000000000000000000000000000Bc'),
  lltv: 860_000_000_000_000_000n,
} as const;
const MARKET_ID = MarketUtils.getMarketId(MARKET_PARAMS);
const OTHER_MARKET_ID = MarketUtils.getMarketId({
  ...MARKET_PARAMS,
  lltv: 1n,
});

const exec = ({
  operator = SETTLER,
  token,
  amount,
  target = SETTLER,
}: {
  readonly operator?: Address;
  readonly token: Address;
  readonly amount: bigint;
  readonly target?: Address;
}): Hex =>
  encodeFunctionData({
    abi: zeroExAllowanceHolderAbi,
    functionName: 'exec',
    args: [operator, token, amount, target, '0x'],
  });

type LeverArgs = {
  readonly marketParams?: Omit<typeof MARKET_PARAMS, 'lltv'> & {
    readonly lltv: bigint;
  };
  readonly collateralAssets?: bigint;
  readonly loanAssets?: bigint;
  readonly minCollateralToBuy?: bigint;
  readonly maxBorrowAssets?: bigint;
  readonly swapData?: Hex;
  readonly maxLtv?: bigint;
  readonly penaltyAssets?: bigint;
  readonly wrappedNative?: Address;
};

const leverData = ({
  marketParams = MARKET_PARAMS,
  collateralAssets = 100n,
  loanAssets = 50n,
  minCollateralToBuy = 1_000n,
  maxBorrowAssets = 1_950n,
  swapData = exec({ token: LOAN, amount: 2_000n }),
  maxLtv = 0n,
  penaltyAssets = 0n,
  wrappedNative = zeroAddress,
}: LeverArgs = {}): Hex =>
  encodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    functionName: 'zeroExLeverageBundlesV1Lever',
    args: [
      marketParams,
      collateralAssets,
      loanAssets,
      minCollateralToBuy,
      maxBorrowAssets,
      swapData,
      maxLtv,
      [],
      penaltyAssets,
      1n,
      wrappedNative,
    ],
  });

const deleverData = ({
  maxCollateralToSell = 500n,
  minRepayAssets = 400n,
  swapData = exec({ token: COLLATERAL, amount: 500n }),
  maxLtv = 0n,
}: {
  readonly maxCollateralToSell?: bigint;
  readonly minRepayAssets?: bigint;
  readonly swapData?: Hex;
  readonly maxLtv?: bigint;
} = {}): Hex =>
  encodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    functionName: 'zeroExLeverageBundlesV1Delever',
    args: [MARKET_PARAMS, maxCollateralToSell, minRepayAssets, swapData, maxLtv, 1n],
  });

const closeData = ({
  maxCollateralIn = 1_500n,
  minLoanOut = 1_100n,
  swapData = exec({ token: COLLATERAL, amount: 1_500n }),
}: {
  readonly maxCollateralIn?: bigint;
  readonly minLoanOut?: bigint;
  readonly swapData?: Hex;
} = {}): Hex =>
  encodeFunctionData({
    abi: zeroExLeverageBundlesV1Abi,
    functionName: 'zeroExLeverageBundlesV1Close',
    args: [MARKET_PARAMS, maxCollateralIn, minLoanOut, swapData, 1n],
  });

const LEVER: Extract<LeverageOperationLimit, { type: 'blueLever' }> = {
  type: 'blueLever',
  marketId: MARKET_ID,
  account: OWNER,
  inputs: { collateralAssets: 100n, loanAssets: 50n },
  zeroExQuote: {
    settler: SETTLER,
    sellToken: LOAN,
    buyToken: COLLATERAL,
    mode: 'exactOutput',
    buyAmount: 1_000n,
    maxSellAmount: 2_000n,
  },
};
const DELEVER: LeverageOperationLimit = {
  type: 'blueDelever',
  marketId: MARKET_ID,
  account: OWNER,
  zeroExQuote: {
    settler: SETTLER,
    sellToken: COLLATERAL,
    buyToken: LOAN,
    mode: 'exactInput',
    sellAmount: 500n,
    minBuyAmount: 400n,
  },
};
/** A Delever as the SDK builds it from an exact-output quote: it signs `maxSellAmount` and `buyAmount` as its bounds. */
const DELEVER_EXACT_OUTPUT: LeverageOperationLimit = {
  type: 'blueDelever',
  marketId: MARKET_ID,
  account: OWNER,
  zeroExQuote: {
    settler: SETTLER,
    sellToken: COLLATERAL,
    buyToken: LOAN,
    mode: 'exactOutput',
    buyAmount: 400n,
    maxSellAmount: 500n,
  },
};
const CLOSE: LeverageOperationLimit = {
  type: 'blueLeverageClose',
  marketId: MARKET_ID,
  account: OWNER,
  zeroExQuote: {
    settler: SETTLER,
    sellToken: COLLATERAL,
    buyToken: LOAN,
    mode: 'exactOutput',
    buyAmount: 1_100n,
    maxSellAmount: 1_500n,
  },
};
const NATIVE_LEVER: LeverageOperationLimit = {
  ...LEVER,
  inputs: { ...LEVER.inputs, nativeAssets: 30n },
};

const tx = (data: Hex, overrides: Partial<ParsedTransaction> = {}): ParsedTransaction => ({
  from: OWNER,
  to: BUNDLE,
  data,
  value: 0n,
  ...overrides,
});

const matchOn =
  (wNative: Address | undefined) =>
  (limit: LeverageOperationLimit, transactions: readonly ParsedTransaction[]) =>
    matchLeverageCall({
      limit,
      transactions,
      owner: OWNER,
      bundle: BUNDLE,
      wNative,
    });
const match = matchOn(WNATIVE);

const mismatchOn =
  (wNative: Address | undefined) =>
  (limit: LeverageOperationLimit, transactions: readonly ParsedTransaction[]) => {
    try {
      matchOn(wNative)(limit, transactions);
    } catch (error) {
      expect(error).toBeInstanceOf(LeverageOperationMismatchError);
      const { reason, field, transactionIndex } = error as LeverageOperationMismatchError;
      return { reason, field, transactionIndex };
    }
    throw new Error('expected a mismatch');
  };
const mismatch = mismatchOn(WNATIVE);

const callFor = (limit: LeverageOperationLimit, transactionIndex = 0): LeverageCall => ({
  limit,
  transactionIndex,
  sender: OWNER,
  bundle: BUNDLE,
  loanToken: LOAN,
  collateralToken: COLLATERAL,
});

describe('matchLeverageCall', () => {
  test("default: matches a Lever, a Delever and a Close to their calls and reads the market's tokens", () => {
    for (const [limit, data] of [
      [LEVER, leverData()],
      [DELEVER, deleverData()],
      [DELEVER_EXACT_OUTPUT, deleverData()],
      [CLOSE, closeData()],
    ] as const) {
      expect(match(limit, [tx('0x', { to: OTHER }), tx(data)])).toEqual(callFor(limit, 1));
    }
  });

  test('behavior: an account that is the sender matches, in any address case', () => {
    for (const [limit, data] of [
      [LEVER, leverData()],
      [DELEVER, deleverData()],
      [CLOSE, closeData()],
    ] as const) {
      const built = { ...limit, account: MIXED_CASE_SENDER.toLowerCase() as Address };
      expect(
        matchLeverageCall({
          limit: built,
          transactions: [tx(data, { from: MIXED_CASE_SENDER })],
          owner: MIXED_CASE_SENDER,
          bundle: BUNDLE,
          wNative: WNATIVE,
        }),
      ).toEqual({ ...callFor(built), sender: MIXED_CASE_SENDER });
    }
  });

  test('behavior: an account other than the sender fails before any call is matched', () => {
    for (const [limit, data] of [
      [LEVER, leverData()],
      [DELEVER, deleverData()],
      [CLOSE, closeData()],
    ] as const) {
      expect(mismatch({ ...limit, account: OTHER }, [tx(data)])).toEqual({
        reason: 'account',
        field: 'account',
        transactionIndex: undefined,
      });
    }
    expect(() => match({ ...CLOSE, account: OTHER }, [tx(closeData())])).toThrow(
      `it was built for account "${OTHER}", but the bundle acts on the sender "${OWNER}". Build it for the sender.`,
    );
  });

  test('behavior: matches entry point selectors in any hex case', () => {
    expect(
      match(LEVER, [tx(leverData().toUpperCase().replace('0X', '0x') as Hex)]).transactionIndex,
    ).toBe(0);
  });

  test("behavior: a call from another sender, to another market or that does not decode is not the operation's", () => {
    expect(
      mismatch(LEVER, [
        tx(leverData(), { from: OTHER }),
        tx(leverData({ marketParams: { ...MARKET_PARAMS, lltv: 1n } })),
        tx(leverData().slice(0, 74) as Hex),
        tx(deleverData()),
      ]),
    ).toEqual({
      reason: 'missingCall',
      field: undefined,
      transactionIndex: undefined,
    });
  });

  test('behavior: two calls running the operation are ambiguous', () => {
    expect(mismatch(CLOSE, [tx(closeData()), tx(closeData())]).reason).toBe('ambiguousCall');
  });

  test('behavior: a fee whose recipient is the bundle fails before execution, since a Settler refund would count as the fee', () => {
    const limit: LeverageOperationLimit = {
      ...DELEVER,
      zeroExQuote: {
        ...DELEVER.zeroExQuote,
        swapFee: { recipient: BUNDLE, assets: 1n },
      },
    };
    expect(mismatch(limit, [tx(deleverData())])).toEqual({
      reason: 'swapFee',
      field: 'zeroExQuote.swapFee.recipient',
      transactionIndex: 0,
    });
  });

  test('behavior: a call to another contract than the registered bundle fails', () => {
    expect(mismatch(DELEVER, [tx(deleverData(), { to: OTHER })])).toEqual({
      reason: 'wrongTarget',
      field: undefined,
      transactionIndex: 0,
    });
  });

  test.each([
    ['zeroExQuote.sellToken', { ...LEVER.zeroExQuote, sellToken: COLLATERAL, buyToken: LOAN }],
    ['zeroExQuote.buyToken', { ...LEVER.zeroExQuote, buyToken: WNATIVE }],
  ] as const)("behavior: a quote whose %s is not the market's fails", (field, zeroExQuote) => {
    expect(mismatch({ ...LEVER, zeroExQuote }, [tx(leverData())]).field).toBe(field);
  });

  test.for([
    ['collateralAssets', LEVER, leverData({ collateralAssets: 99n })],
    ['loanAssets', LEVER, leverData({ loanAssets: 49n, maxBorrowAssets: 1_951n })],
    ['penaltyAssets', LEVER, leverData({ penaltyAssets: 1n, maxBorrowAssets: 1_951n })],
    ['minCollateralToBuy', LEVER, leverData({ minCollateralToBuy: 999n })],
    ['loanAssets + maxBorrowAssets - penaltyAssets', LEVER, leverData({ maxBorrowAssets: 1_951n })],
    ['maxCollateralToSell', DELEVER, deleverData({ maxCollateralToSell: 501n })],
    ['minRepayAssets', DELEVER, deleverData({ minRepayAssets: 399n })],
    ['maxCollateralToSell', DELEVER_EXACT_OUTPUT, deleverData({ maxCollateralToSell: 501n })],
    ['minRepayAssets', DELEVER_EXACT_OUTPUT, deleverData({ minRepayAssets: 399n })],
    ['maxCollateralIn', CLOSE, closeData({ maxCollateralIn: 1_501n })],
    ['minLoanOut', CLOSE, closeData({ minLoanOut: 1_099n })],
  ] as const)("behavior: a signed %s other than the limit's fails", ([field, limit, data]) => {
    expect(mismatch(limit, [tx(data)])).toEqual({
      reason: 'calldata',
      field,
      transactionIndex: 0,
    });
  });

  test('[INV-12] behavior: a Lever may sign maxLtv up to the safe LTV over the execution buffer, never above it or uint256 max', () => {
    const safeLtv = getSafeLtv(MARKET_PARAMS.lltv);
    const cap = getExecutionMaxLtv({ ltv: safeLtv, cap: safeLtv });
    expect(cap).toBeGreaterThan(MARKET_PARAMS.lltv - DEFAULT_LLTV_BUFFER);
    expect(match(LEVER, [tx(leverData({ maxLtv: cap }))]).transactionIndex).toBe(0);
    for (const maxLtv of [cap + 1n, MARKET_PARAMS.lltv, maxUint256]) {
      expect(mismatch(LEVER, [tx(leverData({ maxLtv }))])).toEqual({
        reason: 'unsafeMaxLtv',
        field: 'maxLtv',
        transactionIndex: 0,
      });
    }
  });

  test('[INV-12] behavior: a Lever on a market whose safe LTV rounds to zero may only sign a zero maxLtv', () => {
    const marketParams = { ...MARKET_PARAMS, lltv: 1n };
    const limit = { ...LEVER, marketId: MarketUtils.getMarketId(marketParams) };
    expect(match(limit, [tx(leverData({ marketParams, maxLtv: 0n }))]).transactionIndex).toBe(0);
    expect(mismatch(limit, [tx(leverData({ marketParams, maxLtv: 1n }))]).reason).toBe(
      'unsafeMaxLtv',
    );
  });

  test('[INV-12] behavior: a Delever may sign maxLtv up to 1 wei below the LLTV, never the LLTV, above it or uint256 max', () => {
    const cap = MARKET_PARAMS.lltv - LEVERAGE_DELEVER_MAX_LTV_MARGIN;
    expect(cap).toBe(MARKET_PARAMS.lltv - 1n);
    for (const maxLtv of [0n, MARKET_PARAMS.lltv - DEFAULT_LLTV_BUFFER + 1n, cap]) {
      expect(match(DELEVER, [tx(deleverData({ maxLtv }))]).transactionIndex).toBe(0);
    }
    for (const maxLtv of [
      MARKET_PARAMS.lltv,
      MARKET_PARAMS.lltv + 1n,
      maxUint256 - 1n,
      maxUint256,
    ]) {
      expect(mismatch(DELEVER, [tx(deleverData({ maxLtv }))])).toEqual({
        reason: 'unsafeMaxLtv',
        field: 'maxLtv',
        transactionIndex: 0,
      });
    }
  });

  test('behavior: the unsafe maxLtv error names the signed value and the bound it breaks', () => {
    const safeLtv = getSafeLtv(MARKET_PARAMS.lltv);
    const cap = getExecutionMaxLtv({ ltv: safeLtv, cap: safeLtv });
    expect(() => match(LEVER, [tx(leverData({ maxLtv: maxUint256 }))])).toThrow(
      `Leverage operation "blueLever" on market "${MARKET_ID}": its signed maxLtv "${maxUint256}" is above "${cap}", the safe LTV of the LLTV "${MARKET_PARAMS.lltv}" over the execution buffer. Do not sign this request.`,
    );
    expect(() => match(DELEVER, [tx(deleverData({ maxLtv: maxUint256 }))])).toThrow(
      `Leverage operation "blueDelever" on market "${MARKET_ID}": its signed maxLtv "${maxUint256}" is above "${MARKET_PARAMS.lltv - 1n}", the highest value below the LLTV "${MARKET_PARAMS.lltv}". Do not sign this request.`,
    );
  });

  test('behavior: a Lever signs its declared reallocation penalty into the swap input cap', () => {
    const limit = { ...LEVER, reallocationPenalty: 7n };
    expect(
      match(limit, [tx(leverData({ penaltyAssets: 7n, maxBorrowAssets: 1_957n }))])
        .transactionIndex,
    ).toBe(0);
  });

  test.each([
    ['swapData', '0x12345678' as Hex],
    ['swapData.operator', exec({ operator: OTHER, token: LOAN, amount: 2_000n })],
    ['swapData.target', exec({ target: OTHER, token: LOAN, amount: 2_000n })],
    ['swapData.token', exec({ token: COLLATERAL, amount: 2_000n })],
    ['swapData.amount', exec({ token: LOAN, amount: 1_999n })],
  ] as const)(
    'behavior: an AllowanceHolder exec that disagrees with the quote on %s fails',
    (field, swapData) => {
      expect(mismatch(LEVER, [tx(leverData({ swapData }))])).toEqual({
        reason: 'calldata',
        field,
        transactionIndex: 0,
      });
    },
  );

  test("behavior: msg.value must be the Lever's native value, and zero on a Delever or Close", () => {
    expect(mismatch(LEVER, [tx(leverData(), { value: 1n })]).field).toBe('value');
    expect(mismatch(CLOSE, [tx(closeData(), { value: 1n })]).field).toBe('value');
    expect(mismatch(NATIVE_LEVER, [tx(leverData({ wrappedNative: WNATIVE }))]).field).toBe('value');
  });

  test("behavior: a Lever wrapping native value must name the chain's registered wNative", () => {
    const wrapping = tx(leverData({ wrappedNative: WNATIVE }), { value: 30n });
    expect(match(NATIVE_LEVER, [wrapping]).transactionIndex).toBe(0);
    expect(
      mismatch(NATIVE_LEVER, [tx(leverData({ wrappedNative: OTHER }), { value: 30n })]),
    ).toEqual({
      reason: 'wrappedNative',
      field: 'wrappedNative',
      transactionIndex: 0,
    });
    expect(mismatchOn(undefined)(NATIVE_LEVER, [wrapping]).reason).toBe('wrappedNative');
  });

  test('behavior: the error names the operation, the market and the instruction not to sign', () => {
    expect(() => match(LEVER, [])).toThrow(
      new LeverageOperationMismatchError(
        `Leverage operation "blueLever" on market "${MARKET_ID}": no sender call runs "zeroExLeverageBundlesV1Lever" on this market. Do not sign this request.`,
        { operationType: 'blueLever', reason: 'missingCall' },
      ),
    );
  });
});

describe('approvals and wallet tokens', () => {
  test('default: a Lever may get the Morpho authorization and approvals for the tokens it pulls', () => {
    expect(leverageApprovals(callFor(LEVER), OWNER)).toEqual([
      { type: 'morphoAuthorization', authorizer: OWNER, authorized: BUNDLE },
      { type: 'token', token: COLLATERAL, owner: OWNER, spender: BUNDLE },
      { type: 'token', token: LOAN, owner: OWNER, spender: BUNDLE },
    ]);
    expect(
      leverageApprovals(
        callFor({ ...LEVER, inputs: { collateralAssets: 0n, loanAssets: 0n } }),
        OWNER,
      ),
    ).toEqual([{ type: 'morphoAuthorization', authorizer: OWNER, authorized: BUNDLE }]);
    expect(leverageApprovals(callFor(DELEVER), OWNER)).toEqual([
      { type: 'morphoAuthorization', authorizer: OWNER, authorized: BUNDLE },
    ]);
  });

  test('behavior: a Lever spends the tokens it pulls but never native ETH; a Delever spends nothing', () => {
    expect(leverageSpendTokens(callFor(NATIVE_LEVER))).toEqual([COLLATERAL, LOAN]);
    expect(leverageSpendTokens(callFor(LEVER))).toEqual([COLLATERAL, LOAN]);
    expect(leverageSpendTokens(callFor(DELEVER))).toEqual([]);
  });

  test('behavior: only a wrapping Lever may spend native value, up to its nativeAssets', () => {
    expect(leverageNativeValue(callFor(NATIVE_LEVER))).toBe(30n);
    expect(leverageNativeValue(callFor(LEVER))).toBe(0n);
    expect(leverageNativeValue(callFor(CLOSE))).toBe(0n);
  });

  test('behavior: a wrapping Lever also bounds wNative unless it is a market token', () => {
    expect(leverageWalletTokens(callFor(NATIVE_LEVER), WNATIVE)).toEqual([
      COLLATERAL,
      LOAN,
      WNATIVE,
    ]);
    expect(leverageWalletTokens(callFor(NATIVE_LEVER), COLLATERAL)).toEqual([COLLATERAL, LOAN]);
    expect(leverageWalletTokens(callFor(NATIVE_LEVER), undefined)).toEqual([COLLATERAL, LOAN]);
    expect(leverageWalletTokens(callFor(LEVER), WNATIVE)).toEqual([COLLATERAL, LOAN]);
  });

  test('behavior: plans the position and balance reads under their own ids', () => {
    expect(
      planLeverageReads({
        call: callFor(NATIVE_LEVER),
        owner: OWNER,
        morpho: MORPHO,
        wNative: WNATIVE,
      }).map(({ kind, id, to }) => ({ kind, id, to })),
    ).toEqual([
      { kind: 'morpho.position', id: 'leverage:position', to: MORPHO },
      {
        kind: 'erc20.balance',
        id: `leverage:balance:${COLLATERAL.toLowerCase()}`,
        to: COLLATERAL,
      },
      {
        kind: 'erc20.balance',
        id: `leverage:balance:${LOAN.toLowerCase()}`,
        to: LOAN,
      },
      {
        kind: 'erc20.balance',
        id: `leverage:balance:${WNATIVE.toLowerCase()}`,
        to: WNATIVE,
      },
    ]);
  });
});

const blueLog = (
  eventName: 'Borrow' | 'Repay',
  {
    id = MARKET_ID,
    onBehalf = OWNER,
    assets,
    shares = 1n,
  }: {
    readonly id?: Hex;
    readonly onBehalf?: Address;
    readonly assets: bigint;
    readonly shares?: bigint;
  },
): RawLog => {
  const args = {
    id,
    caller: BUNDLE,
    onBehalf,
    receiver: BUNDLE,
    assets,
    shares,
  };
  const item = getAbiItem({ abi: blueAbi, name: eventName }) as unknown as {
    readonly inputs: readonly {
      readonly name: string;
      readonly type: string;
      readonly indexed?: boolean;
    }[];
  };
  const data = item.inputs.filter((input) => !input.indexed);
  return {
    address: MORPHO,
    topics: encodeEventTopics({ abi: blueAbi, eventName, args }) as Hex[],
    data: encodeAbiParameters(
      data,
      data.map(({ name }) => args[name as keyof typeof args]),
    ),
  };
};

const approval = (
  token: Address,
  {
    amount,
    owner = BUNDLE,
    spender = ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
  }: {
    readonly amount: bigint;
    readonly owner?: Address;
    readonly spender?: Address;
  },
): RawLog => ({
  address: token,
  topics: [
    '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925',
    pad(owner),
    pad(spender),
  ],
  data: pad(toHex(amount)),
});

const transfer = (
  token: Address,
  { from = BUNDLE, to = SETTLER, amount = 1n, txIdx = 0 }: Partial<Transfer> = {},
): Transfer => ({ token, from, to, amount, txIdx });

type Position = {
  supplyShares: bigint;
  borrowShares: bigint;
  collateral: bigint;
};

const verify = ({
  limit,
  positions = [
    { supplyShares: 5n, borrowShares: 0n, collateral: 0n },
    { supplyShares: 5n, borrowShares: 0n, collateral: 0n },
  ],
  balances = {},
  logs = [],
  transfers = [],
  wNative = WNATIVE,
  discardedTransferLogs,
}: {
  readonly discardedTransferLogs?: readonly {
    readonly address: Address;
    readonly txIdx: number;
  }[];
  readonly limit: LeverageOperationLimit;
  readonly positions?: readonly [Position, Position] | readonly [];
  readonly balances?: Readonly<Record<string, readonly [bigint, bigint]>>;
  readonly logs?: readonly (readonly RawLog[])[];
  readonly transfers?: readonly Transfer[];
  readonly wNative?: Address | null;
}) => {
  const phase = (index: 0 | 1) =>
    new Map<string, StateValue>([
      ...(positions[index] === undefined ? [] : [['leverage:position', positions[index]] as const]),
      ...Object.entries(balances).map(
        ([token, values]) => [`leverage:balance:${token.toLowerCase()}`, values[index]] as const,
      ),
    ]);
  return verifyLeverageOperation({
    call: callFor(limit),
    owner: OWNER,
    morpho: MORPHO,
    wNative: wNative ?? undefined,
    before: phase(0),
    after: phase(1),
    logs,
    transfers,
    ...(discardedTransferLogs !== undefined && { discardedTransferLogs }),
  }).map((failure) =>
    failure instanceof LeverageLimitViolationError
      ? {
          field: failure.field,
          check: failure.check,
          observed: failure.observed,
          bound: failure.bound,
          entry: failure.entry,
        }
      : {
          reason: (failure as LeverageOperationMismatchError).reason,
          field: (failure as LeverageOperationMismatchError).field,
        },
  );
};

const leverEvidence = {
  logs: [[approval(LOAN, { amount: 2_000n }), blueLog('Borrow', { assets: 1_950n })]],
  transfers: [transfer(LOAN, { amount: 2_000n })],
};
const LEVER_POSITIONS = [
  { supplyShares: 5n, borrowShares: 0n, collateral: 0n },
  { supplyShares: 5n, borrowShares: 1n, collateral: 1_100n },
] as const;
const LEVER_BALANCES = {
  [COLLATERAL]: [1_000n, 900n],
  [LOAN]: [1_000n, 950n],
} as const;

describe('verifyLeverageOperation', () => {
  test('default: a Lever within its limit passes', () => {
    expect(
      verify({
        limit: LEVER,
        positions: LEVER_POSITIONS,
        balances: LEVER_BALANCES,
        ...leverEvidence,
      }),
    ).toEqual([]);
  });

  test('behavior: an unreadable position is left to the read failure already reported', () => {
    expect(verify({ limit: LEVER, positions: [] })).toEqual([]);
  });

  test('behavior: a Lever adding too little collateral or too much debt, or lowering supply shares, fails', () => {
    expect(
      verify({
        limit: LEVER,
        positions: [
          { supplyShares: 5n, borrowShares: 0n, collateral: 0n },
          { supplyShares: 4n, borrowShares: 1n, collateral: 1_099n },
        ],
        logs: [[approval(LOAN, { amount: 2_000n }), blueLog('Borrow', { assets: 1_951n })]],
        transfers: leverEvidence.transfers,
      }),
    ).toEqual([
      {
        field: 'supplyShares',
        check: 'unchangedState',
        observed: -1n,
        bound: 0n,
        entry: undefined,
      },
      {
        field: 'collateral',
        check: 'derivedBound',
        observed: 1_099n,
        bound: 1_100n,
        entry: undefined,
      },
      {
        field: 'debt',
        check: 'derivedBound',
        observed: 1_951n,
        bound: 1_950n,
        entry: undefined,
      },
    ]);
  });

  test("behavior: debt counts Borrow minus Repay on the sender's behalf on the market, from Morpho only", () => {
    const foreign = {
      ...blueLog('Borrow', { assets: 9_999n }),
      address: OTHER,
    };
    const unknown: RawLog = {
      address: MORPHO,
      topics: [pad('0x01')],
      data: '0x',
    };
    expect(
      verify({
        limit: LEVER,
        positions: LEVER_POSITIONS,
        logs: [
          [
            approval(LOAN, { amount: 2_000n }),
            blueLog('Borrow', { assets: 2_000n, shares: 2n }),
            blueLog('Repay', { assets: 50n }),
            blueLog('Borrow', { assets: 9_999n, id: OTHER_MARKET_ID }),
            blueLog('Borrow', { assets: 9_999n, onBehalf: OTHER }),
            foreign,
            unknown,
          ],
        ],
        transfers: leverEvidence.transfers,
      }),
    ).toEqual([]);
  });

  test("behavior: a Lever's wallet may lose at most what it pulls", () => {
    expect(
      verify({
        limit: LEVER,
        positions: LEVER_POSITIONS,
        balances: { [COLLATERAL]: [1_000n, 899n], [LOAN]: [1_000n, 949n] },
        ...leverEvidence,
      }),
    ).toEqual([
      {
        field: 'walletBalance',
        check: 'derivedBound',
        observed: -101n,
        bound: -100n,
        entry: { token: COLLATERAL, account: OWNER },
      },
      {
        field: 'walletBalance',
        check: 'derivedBound',
        observed: -51n,
        bound: -50n,
        entry: { token: LOAN, account: OWNER },
      },
    ]);
  });

  test("behavior: a Lever's wrap is netted against the wNative it pulls, and a separate wNative must keep the wrap", () => {
    const wrap = transfer(ethAddress, { to: WNATIVE, amount: 30n });
    const evidence = {
      ...leverEvidence,
      transfers: [...leverEvidence.transfers, wrap],
    };
    expect(
      verify({
        limit: NATIVE_LEVER,
        wNative: COLLATERAL,
        positions: LEVER_POSITIONS,
        balances: { [COLLATERAL]: [1_000n, 930n] },
        ...evidence,
        transfers: [...leverEvidence.transfers, { ...wrap, to: COLLATERAL }],
      }),
    ).toEqual([]);
    expect(
      verify({
        limit: NATIVE_LEVER,
        wNative: COLLATERAL,
        positions: LEVER_POSITIONS,
        balances: { [COLLATERAL]: [1_000n, 929n] },
        ...evidence,
        transfers: [...leverEvidence.transfers, { ...wrap, to: COLLATERAL }],
      })[0],
    ).toEqual({
      field: 'walletBalance',
      check: 'derivedBound',
      observed: -71n,
      bound: -70n,
      entry: { token: COLLATERAL, account: OWNER },
    });
    expect(
      verify({
        limit: NATIVE_LEVER,
        positions: LEVER_POSITIONS,
        balances: { [WNATIVE]: [0n, 29n] },
        ...evidence,
      }),
    ).toEqual([
      {
        field: 'walletBalance',
        check: 'derivedBound',
        observed: 29n,
        bound: 30n,
        entry: { token: WNATIVE, account: OWNER },
      },
    ]);
  });

  test("behavior: native value may only leave the bundle as a Lever's single wrap of nativeAssets into wNative", () => {
    const wrap = transfer(ethAddress, { to: WNATIVE, amount: 30n });
    const nativeFailuresOn =
      (wNative: Address | null) => (limit: LeverageOperationLimit, native: readonly Transfer[]) =>
        verify({
          limit,
          wNative,
          positions: LEVER_POSITIONS,
          ...leverEvidence,
          transfers: [...leverEvidence.transfers, ...native],
        }).filter((failure) => 'reason' in failure);
    const nativeFailures = nativeFailuresOn(WNATIVE);
    const failed = [{ reason: 'nativeTransfer', field: undefined }];
    expect(nativeFailures(NATIVE_LEVER, [wrap])).toEqual([]);
    expect(nativeFailures(NATIVE_LEVER, [])).toEqual(failed);
    expect(nativeFailures(NATIVE_LEVER, [wrap, wrap])).toEqual(failed);
    expect(nativeFailures(NATIVE_LEVER, [{ ...wrap, to: OTHER }])).toEqual(failed);
    expect(nativeFailures(NATIVE_LEVER, [{ ...wrap, amount: 29n }])).toEqual(failed);
    expect(nativeFailuresOn(null)(NATIVE_LEVER, [wrap])).toEqual(failed);
    expect(nativeFailures(LEVER, [{ ...wrap, amount: 1n }])).toEqual(failed);
    expect(nativeFailures(LEVER, [{ ...wrap, txIdx: 1 }])).toEqual([]);
  });

  test("behavior: the swap must approve AllowanceHolder for the quote's input and move the input token out of the bundle", () => {
    const swapFailures = (logs: readonly RawLog[], transfers: readonly Transfer[]) =>
      verify({
        limit: LEVER,
        positions: LEVER_POSITIONS,
        logs: [[...logs, blueLog('Borrow', { assets: 1_950n })]],
        transfers,
      });
    const sent = [transfer(LOAN)];
    expect(swapFailures([], sent)).toEqual([{ reason: 'swapEvidence', field: 'Approval' }]);
    for (const log of [
      approval(LOAN, { amount: 1_999n }),
      approval(COLLATERAL, { amount: 2_000n }),
      approval(LOAN, { amount: 2_000n, owner: OTHER }),
      approval(LOAN, { amount: 2_000n, spender: OTHER }),
      { ...approval(LOAN, { amount: 2_000n }), topics: [pad('0x01')] },
    ]) {
      expect(swapFailures([log], sent)).toEqual([{ reason: 'swapEvidence', field: 'Approval' }]);
    }
    expect(
      swapFailures(
        [approval(LOAN, { amount: 2_000n })],
        [transfer(COLLATERAL), transfer(LOAN, { from: OTHER })],
      ),
    ).toEqual([{ reason: 'swapEvidence', field: 'Transfer' }]);
    for (const moved of [transfer(LOAN, { amount: 0n }), transfer(LOAN, { to: BUNDLE })]) {
      expect(swapFailures([approval(LOAN, { amount: 2_000n })], [moved])).toEqual([
        { reason: 'swapEvidence', field: 'Transfer' },
      ]);
    }
    expect(
      verify({
        limit: LEVER,
        positions: LEVER_POSITIONS,
        logs: [[blueLog('Borrow', { assets: 1_950n })]],
        transfers: sent,
      }),
    ).toEqual([{ reason: 'swapEvidence', field: 'Approval' }]);
  });

  test("behavior: a declared integrator fee must reach its recipient to the wei, in the input token, in the operation's call", () => {
    const withFee: LeverageOperationLimit = {
      ...LEVER,
      zeroExQuote: {
        ...LEVER.zeroExQuote,
        swapFee: { recipient: OTHER, assets: 20n },
      },
    };
    const feeFailures = (limit: LeverageOperationLimit, paid: readonly Transfer[]) =>
      verify({
        limit,
        positions: LEVER_POSITIONS,
        ...leverEvidence,
        transfers: [...leverEvidence.transfers, ...paid],
      }).filter((failure) => 'reason' in failure);
    const fee = transfer(LOAN, { from: SETTLER, to: OTHER, amount: 20n });
    const failed = [{ reason: 'swapFee', field: 'zeroExQuote.swapFee.assets' }];
    expect(feeFailures(withFee, [fee])).toEqual([]);
    // A Settler that held none of the token pays one unit less.
    expect(feeFailures(withFee, [{ ...fee, amount: 19n }])).toEqual([]);
    // Only the Settler's payments count: a bundle refund to the same account, as on a Close, is not the fee.
    expect(feeFailures(withFee, [fee, { ...fee, from: BUNDLE, amount: 500n }])).toEqual([]);
    for (const paid of [
      [],
      [{ ...fee, amount: 18n }],
      [{ ...fee, amount: 21n }],
      [{ ...fee, from: BUNDLE }],
      [fee, { ...fee, amount: 1n }],
      [{ ...fee, token: COLLATERAL }],
      [{ ...fee, to: MORPHO }],
      [{ ...fee, txIdx: 1 }],
    ]) {
      expect(feeFailures(withFee, paid)).toEqual(failed);
    }
    // A rate that rounds down to nothing declares a zero fee: the Settler must then pay nothing.
    const zeroFee: LeverageOperationLimit = {
      ...LEVER,
      zeroExQuote: {
        ...LEVER.zeroExQuote,
        swapFee: { recipient: OTHER, assets: 0n },
      },
    };
    expect(feeFailures(zeroFee, [])).toEqual([]);
    expect(feeFailures(zeroFee, [{ ...fee, amount: 1n }])).toEqual(failed);
    // A dropped Transfer log of the input token in the call leaves the payment unknown; elsewhere it does not matter.
    const withDiscarded = (address: Address, txIdx: number) =>
      verify({
        limit: withFee,
        positions: LEVER_POSITIONS,
        ...leverEvidence,
        transfers: [...leverEvidence.transfers, fee],
        discardedTransferLogs: [{ address, txIdx }],
      }).filter((failure) => 'reason' in failure);
    expect(withDiscarded(LOAN, 0)).toEqual([{ reason: 'swapFee', field: 'Transfer' }]);
    expect(withDiscarded(COLLATERAL, 0)).toEqual([]);
    expect(withDiscarded(LOAN, 1)).toEqual([]);
    // Without a declared fee the check does not run: the position and wallet bounds alone bind the swap.
    expect(feeFailures(LEVER, [fee])).toEqual([]);
  });

  test('behavior: borrow shares that change without a matching Borrow or Repay log fail on the debt evidence', () => {
    const withoutDebtLogs = (positions: readonly [Position, Position]) =>
      verify({
        limit: LEVER,
        positions,
        balances: LEVER_BALANCES,
        logs: [[approval(LOAN, { amount: 2_000n })]],
        transfers: leverEvidence.transfers,
      });
    expect(withoutDebtLogs(LEVER_POSITIONS)).toEqual([{ reason: 'debtEvidence', field: 'Borrow' }]);
    expect(
      withoutDebtLogs([
        { supplyShares: 5n, borrowShares: 2n, collateral: 0n },
        { supplyShares: 5n, borrowShares: 1n, collateral: 1_100n },
      ]),
    ).toEqual([{ reason: 'debtEvidence', field: 'Repay' }]);
  });

  test('behavior: a dropped Borrow log fails on the debt evidence even when another matching debt log remains', () => {
    const withDebtLogs = (debtLogs: readonly RawLog[]) =>
      verify({
        limit: LEVER,
        positions: LEVER_POSITIONS,
        balances: LEVER_BALANCES,
        logs: [[approval(LOAN, { amount: 2_000n }), ...debtLogs]],
        transfers: leverEvidence.transfers,
      });
    const borrowLog = blueLog('Borrow', { assets: 2_000n, shares: 2n });
    const repayLog = blueLog('Repay', { assets: 50n });
    expect(withDebtLogs([borrowLog, repayLog])).toEqual([]);
    expect(withDebtLogs([repayLog])).toEqual([{ reason: 'debtEvidence', field: 'Borrow' }]);
    expect(withDebtLogs([borrowLog])).toEqual([{ reason: 'debtEvidence', field: 'Repay' }]);
  });

  test('default: a Delever within its limit passes, and one removing too much collateral or repaying too little fails', () => {
    const evidence = {
      logs: [
        [approval(COLLATERAL, { amount: 500n }), blueLog('Repay', { assets: 420n, shares: 4n })],
      ],
      transfers: [transfer(COLLATERAL, { amount: 500n })],
    };
    expect(
      verify({
        limit: DELEVER,
        positions: [
          { supplyShares: 0n, borrowShares: 9n, collateral: 2_000n },
          { supplyShares: 0n, borrowShares: 5n, collateral: 1_500n },
        ],
        balances: { [COLLATERAL]: [0n, 0n], [LOAN]: [0n, 20n] },
        ...evidence,
      }),
    ).toEqual([]);
    expect(
      verify({
        limit: DELEVER,
        positions: [
          { supplyShares: 0n, borrowShares: 9n, collateral: 2_000n },
          { supplyShares: 0n, borrowShares: 5n, collateral: 1_499n },
        ],
        balances: { [LOAN]: [5n, 4n] },
        logs: [
          [approval(COLLATERAL, { amount: 500n }), blueLog('Repay', { assets: 399n, shares: 4n })],
        ],
        transfers: evidence.transfers,
      }),
    ).toEqual([
      {
        field: 'collateral',
        check: 'derivedBound',
        observed: 501n,
        bound: 500n,
        entry: undefined,
      },
      {
        field: 'debt',
        check: 'derivedBound',
        observed: 399n,
        bound: 400n,
        entry: undefined,
      },
      {
        field: 'walletBalance',
        check: 'derivedBound',
        observed: -1n,
        bound: 0n,
        entry: { token: LOAN, account: OWNER },
      },
    ]);
  });

  test('default: an exact-output Delever selling less than maxSellAmount for exactly buyAmount passes, and one repaying less than buyAmount or selling more than maxSellAmount fails', () => {
    // The bundle withdraws maxSellAmount, the swap sells 450 of it and the unsold 50 is supplied back.
    const evidence = {
      logs: [
        [approval(COLLATERAL, { amount: 500n }), blueLog('Repay', { assets: 400n, shares: 4n })],
      ],
      transfers: [transfer(COLLATERAL, { amount: 450n })],
    };
    expect(
      verify({
        limit: DELEVER_EXACT_OUTPUT,
        positions: [
          { supplyShares: 0n, borrowShares: 9n, collateral: 2_000n },
          { supplyShares: 0n, borrowShares: 5n, collateral: 1_550n },
        ],
        balances: { [COLLATERAL]: [0n, 0n], [LOAN]: [0n, 0n] },
        ...evidence,
      }),
    ).toEqual([]);
    expect(
      verify({
        limit: DELEVER_EXACT_OUTPUT,
        positions: [
          { supplyShares: 0n, borrowShares: 9n, collateral: 2_000n },
          { supplyShares: 0n, borrowShares: 5n, collateral: 1_499n },
        ],
        balances: {},
        logs: [
          [approval(COLLATERAL, { amount: 500n }), blueLog('Repay', { assets: 399n, shares: 4n })],
        ],
        transfers: evidence.transfers,
      }),
    ).toEqual([
      {
        field: 'collateral',
        check: 'derivedBound',
        observed: 501n,
        bound: 500n,
        entry: undefined,
      },
      {
        field: 'debt',
        check: 'derivedBound',
        observed: 399n,
        bound: 400n,
        entry: undefined,
      },
    ]);
  });

  test('default: a Close that repays all debt and returns the surplus passes', () => {
    expect(
      verify({
        limit: CLOSE,
        positions: [
          { supplyShares: 0n, borrowShares: 9n, collateral: 2_000n },
          { supplyShares: 0n, borrowShares: 0n, collateral: 0n },
        ],
        balances: { [COLLATERAL]: [0n, 500n], [LOAN]: [0n, 100n] },
        logs: [
          [
            approval(COLLATERAL, { amount: 1_500n }),
            blueLog('Repay', { assets: 1_000n, shares: 9n }),
          ],
        ],
        transfers: [transfer(COLLATERAL, { amount: 1_500n })],
      }),
    ).toEqual([]);
  });

  test('behavior: a Close leaving debt or collateral, or paying the sender too little, fails', () => {
    expect(
      verify({
        limit: CLOSE,
        positions: [
          { supplyShares: 0n, borrowShares: 9n, collateral: 2_000n },
          { supplyShares: 0n, borrowShares: 1n, collateral: 1n },
        ],
        balances: { [COLLATERAL]: [0n, 499n], [LOAN]: [0n, 99n] },
        logs: [
          [
            approval(COLLATERAL, { amount: 1_500n }),
            blueLog('Repay', { assets: 1_000n, shares: 8n }),
          ],
        ],
        transfers: [transfer(COLLATERAL, { amount: 1_500n })],
      }),
    ).toEqual([
      {
        field: 'borrowShares',
        check: 'positionBound',
        observed: 1n,
        bound: 0n,
        entry: undefined,
      },
      {
        field: 'collateral',
        check: 'positionBound',
        observed: 1n,
        bound: 0n,
        entry: undefined,
      },
      {
        field: 'walletBalance',
        check: 'derivedBound',
        observed: 499n,
        bound: 500n,
        entry: { token: COLLATERAL, account: OWNER },
      },
      {
        field: 'walletBalance',
        check: 'derivedBound',
        observed: 99n,
        bound: 100n,
        entry: { token: LOAN, account: OWNER },
      },
    ]);
  });

  test('behavior: a Close whose swap may take all the collateral only owes the loan surplus', () => {
    expect(
      verify({
        limit: CLOSE,
        positions: [
          { supplyShares: 0n, borrowShares: 9n, collateral: 1_000n },
          { supplyShares: 0n, borrowShares: 0n, collateral: 0n },
        ],
        balances: { [COLLATERAL]: [0n, 0n], [LOAN]: [0n, 100n] },
        logs: [
          [
            approval(COLLATERAL, { amount: 1_500n }),
            blueLog('Repay', { assets: 1_000n, shares: 9n }),
          ],
        ],
        transfers: [transfer(COLLATERAL, { amount: 1_000n })],
      }),
    ).toEqual([]);
  });

  test('behavior: a Close on a position without debt at the pinned block fails before any other check', () => {
    expect(verify({ limit: CLOSE })).toEqual([{ reason: 'noDebt', field: undefined }]);
  });
});
