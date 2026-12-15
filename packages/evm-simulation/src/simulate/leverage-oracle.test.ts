import { ChainId, isZeroExLeverageChain } from '@morpho-org/blue-sdk';
import {
  LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING,
  LEVERAGE_MAX_ORACLE_DEVIATION,
} from '@morpho-org/morpho-sdk';
import { type Address, getAddress, type Hex, slice } from 'viem';
import { beforeAll, describe, expect, test } from 'vitest';

import type { ParsedTransaction } from './request/parse-request.js';

import {
  LeverageOracleDeviationError,
  LeverageOraclePriceUnavailableError,
  SimulationValidationError,
} from '../errors.js';
import {
  encodeZeroExExec,
  encodeZeroExLever,
  encodeZeroExLeverageCall,
  encodeZeroExLeverageExit,
  registerTestZeroExLeverageBundle,
  TEST_LEVER_ORACLE,
  TEST_LEVER_ORACLE_PRICE,
  TEST_ZERO_EX_LEVERAGE_BUNDLE,
} from '../test-helpers/index.js';
import {
  findLeverageExitOracleBounds,
  findLeverOracleBounds,
  type LeverageExitOracleBounds,
  leverageExitOracleWarnings,
  type LeverOracleBounds,
  leverOracleFailures,
} from './leverage-oracle.js';

const OWNER: Address = '0x1111111111111111111111111111111111111111';
const OTHER_ORACLE: Address = '0x00000000000000000000000000000000000000Bd';
const SWAP = encodeZeroExExec('0x5555555555555555555555555555555555555555');

const tx = (data: Hex, to: Address = TEST_ZERO_EX_LEVERAGE_BUNDLE): ParsedTransaction => ({
  from: OWNER,
  to,
  data,
  value: 0n,
});

const find = (...transactions: ParsedTransaction[]) =>
  findLeverOracleBounds({ chainId: ChainId.BaseMainnet, transactions });

beforeAll(() => {
  registerTestZeroExLeverageBundle(ChainId.BaseMainnet);
});

describe('findLeverOracleBounds', () => {
  test('default: decodes the swap input cap, the collateral to buy and the oracle of each Lever', () => {
    expect(
      find(
        tx(encodeZeroExLeverageCall('delever', SWAP)),
        tx(
          encodeZeroExLever({
            swapData: SWAP,
            loanAssets: 40n,
            maxBorrowAssets: 70n,
            penaltyAssets: 5n,
            minCollateralToBuy: 100n,
          }),
        ),
        tx(encodeZeroExLever({ swapData: SWAP, oracle: OTHER_ORACLE })),
      ),
    ).toEqual([
      {
        transactionIndex: 1,
        oracle: getAddress(TEST_LEVER_ORACLE),
        maxSwapIn: 105n,
        minCollateralToBuy: 100n,
      },
      {
        transactionIndex: 2,
        oracle: getAddress(OTHER_ORACLE),
        maxSwapIn: 1n,
        minCollateralToBuy: 1n,
      },
    ]);
  });

  test('behavior: finds a Lever whose calldata is uppercase hex', () => {
    const data = encodeZeroExLever({ swapData: SWAP });
    expect(find(tx(`0x${data.slice(2).toUpperCase()}`))).toHaveLength(1);
  });

  test('behavior: ignores Delever, Close, other contracts and short calldata', () => {
    const lever = encodeZeroExLever({ swapData: SWAP });
    expect(
      find(
        tx(encodeZeroExLeverageCall('delever', SWAP)),
        tx(encodeZeroExLeverageCall('close', SWAP)),
        tx(lever, '0x9999999999999999999999999999999999999999'),
        tx(slice(lever, 0, 3)),
        tx('0x'),
      ),
    ).toEqual([]);
  });

  test('behavior: finds nothing on a chain without the leverage bundle', () => {
    expect(isZeroExLeverageChain(ChainId.InkMainnet)).toBe(false);
    expect(
      findLeverOracleBounds({
        chainId: ChainId.InkMainnet,
        transactions: [tx(encodeZeroExLever({ swapData: SWAP }))],
      }),
    ).toEqual([]);
  });

  test('error: SimulationValidationError when the Lever arguments do not decode', () => {
    const lever = encodeZeroExLever({ swapData: SWAP });
    expect(() => find(tx(slice(lever, 0, 100)))).toThrow(SimulationValidationError);
  });

  test.each([
    { minCollateralToBuy: 0n },
    { loanAssets: 1n, maxBorrowAssets: 1n, penaltyAssets: 3n },
  ])("error: SimulationValidationError when the Lever's bounds cannot be priced (%o)", (bounds) => {
    expect(() => find(tx(encodeZeroExLever({ swapData: SWAP, ...bounds })))).toThrow(
      SimulationValidationError,
    );
  });

  test('behavior: a penalty equal to the loan and borrow it funds gives a zero cap, which still prices', () => {
    expect(
      find(
        tx(
          encodeZeroExLever({
            swapData: SWAP,
            loanAssets: 1n,
            maxBorrowAssets: 1n,
            penaltyAssets: 2n,
          }),
        ),
      ),
    ).toMatchObject([{ maxSwapIn: 0n }]);
  });
});

const lever = (maxSwapIn: bigint, transactionIndex = 0): LeverOracleBounds => ({
  transactionIndex,
  oracle: TEST_LEVER_ORACLE,
  maxSwapIn,
  minCollateralToBuy: 100n,
});
const priced = (price: bigint | null) => new Map([[TEST_LEVER_ORACLE.toLowerCase(), price]]);

describe('leverOracleFailures', () => {
  test('[INV-16] default: a Lever exactly 15% above the oracle passes', () => {
    expect(LEVERAGE_MAX_ORACLE_DEVIATION).toBe(150_000_000_000_000_000n);
    expect(
      leverOracleFailures({
        levers: [lever(115n)],
        prices: priced(TEST_LEVER_ORACLE_PRICE),
      }),
    ).toEqual([]);
  });

  test('behavior: a Lever priced below the oracle passes', () => {
    expect(
      leverOracleFailures({
        levers: [lever(0n), lever(50n)],
        prices: priced(TEST_LEVER_ORACLE_PRICE),
      }),
    ).toEqual([]);
  });

  test('behavior: no Lever gives no failure', () => {
    expect(leverOracleFailures({ levers: [], prices: new Map() })).toEqual([]);
  });

  test('[INV-16] error: LeverageOracleDeviationError when the worst price is more than 15% above the oracle', () => {
    const [failure, ...rest] = leverOracleFailures({
      levers: [lever(115n), lever(116n, 3)],
      prices: priced(TEST_LEVER_ORACLE_PRICE),
    });
    expect(rest).toEqual([]);
    expect(failure).toBeInstanceOf(LeverageOracleDeviationError);
    expect(failure).toMatchObject({
      transactionIndex: 3,
      worstPrice: (116n * TEST_LEVER_ORACLE_PRICE) / 100n,
      oraclePrice: TEST_LEVER_ORACLE_PRICE,
      deviation: 160_000_000_000_000_000n,
      max: LEVERAGE_MAX_ORACLE_DEVIATION,
    });
  });

  test('error: LeverageOracleDeviationError just above 15%, as the builder rounds', () => {
    const failures = leverOracleFailures({
      levers: [
        {
          transactionIndex: 0,
          oracle: TEST_LEVER_ORACLE,
          maxSwapIn: 115_000_000_000_000_001n,
          minCollateralToBuy: 100_000_000_000_000_000n,
        },
      ],
      prices: priced(TEST_LEVER_ORACLE_PRICE),
    });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(LeverageOracleDeviationError);
    expect((failures[0] as LeverageOracleDeviationError).deviation).toBeGreaterThan(
      LEVERAGE_MAX_ORACLE_DEVIATION,
    );
  });

  test.each([
    ['no price', priced(null)],
    ['a zero price', priced(0n)],
    ['an oracle that was not read', new Map<string, bigint | null>()],
  ])('error: LeverageOraclePriceUnavailableError for %s', (_, prices) => {
    const failures = leverOracleFailures({ levers: [lever(1n, 2)], prices });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(LeverageOraclePriceUnavailableError);
    expect(failures[0]).toMatchObject({
      transactionIndex: 2,
      oracle: TEST_LEVER_ORACLE,
    });
  });

  test('behavior: matches the oracle price whatever the address case', () => {
    const upper = TEST_LEVER_ORACLE.toUpperCase().replace('0X', '0x') as Address;
    expect(
      leverOracleFailures({
        levers: [{ ...lever(116n), oracle: upper }],
        prices: priced(TEST_LEVER_ORACLE_PRICE),
      })[0],
    ).toBeInstanceOf(LeverageOracleDeviationError);
  });
});

const findExits = (...transactions: ParsedTransaction[]) =>
  findLeverageExitOracleBounds({ chainId: ChainId.BaseMainnet, transactions });

describe('findLeverageExitOracleBounds', () => {
  test('default: decodes the collateral cap, the loan floor and the oracle of each Delever and Close', () => {
    expect(
      findExits(
        tx(encodeZeroExLever({ swapData: SWAP })),
        tx(
          encodeZeroExLeverageExit({
            entry: 'delever',
            swapData: SWAP,
            maxCollateral: 100n,
            minLoan: 90n,
          }),
        ),
        tx(
          encodeZeroExLeverageExit({
            entry: 'close',
            swapData: SWAP,
            oracle: OTHER_ORACLE,
            maxCollateral: 7n,
            minLoan: 3n,
          }),
        ),
      ),
    ).toEqual([
      {
        transactionIndex: 1,
        operation: 'delever',
        oracle: getAddress(TEST_LEVER_ORACLE),
        bounds: { maxCollateral: 100n, minLoan: 90n },
      },
      {
        transactionIndex: 2,
        operation: 'close',
        oracle: getAddress(OTHER_ORACLE),
        bounds: { maxCollateral: 7n, minLoan: 3n },
      },
    ]);
  });

  test('behavior: finds an exit whose calldata is uppercase hex', () => {
    const data = encodeZeroExLeverageCall('close', SWAP);
    expect(findExits(tx(`0x${data.slice(2).toUpperCase()}`))).toHaveLength(1);
  });

  test('behavior: ignores Lever, other contracts and short calldata', () => {
    const delever = encodeZeroExLeverageCall('delever', SWAP);
    expect(
      findExits(
        tx(encodeZeroExLever({ swapData: SWAP })),
        tx(delever, '0x9999999999999999999999999999999999999999'),
        tx(slice(delever, 0, 3)),
        tx('0x'),
      ),
    ).toEqual([]);
  });

  test('behavior: finds nothing on a chain without the leverage bundle', () => {
    expect(
      findLeverageExitOracleBounds({
        chainId: ChainId.InkMainnet,
        transactions: [tx(encodeZeroExLeverageCall('delever', SWAP))],
      }),
    ).toEqual([]);
  });

  test.each(['delever', 'close'] as const)(
    'behavior: a %s whose arguments do not decode is returned without bounds',
    (operation) => {
      expect(findExits(tx(slice(encodeZeroExLeverageCall(operation, SWAP), 0, 100)))).toEqual([
        { transactionIndex: 0, operation, oracle: null, bounds: null },
      ]);
    },
  );
});

const exit = (
  operation: 'delever' | 'close',
  minLoan: bigint,
  transactionIndex = 0,
): LeverageExitOracleBounds => ({
  transactionIndex,
  operation,
  oracle: TEST_LEVER_ORACLE,
  bounds: { maxCollateral: 100n, minLoan },
});

const warn = (exits: LeverageExitOracleBounds[], prices = priced(TEST_LEVER_ORACLE_PRICE)) =>
  leverageExitOracleWarnings({ chainId: ChainId.BaseMainnet, exits, prices });

describe('leverageExitOracleWarnings', () => {
  test('default: an exit exactly 15% below the oracle, at it or above it does not warn', () => {
    expect(LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING).toBe(150_000_000_000_000_000n);
    expect(
      warn([exit('delever', 85n), exit('close', 85n), exit('delever', 100n), exit('close', 500n)]),
    ).toEqual([]);
    expect(warn([])).toEqual([]);
  });

  test.each(['delever', 'close'] as const)(
    'behavior: a %s more than 15% below the oracle warns with its worst price, the oracle price and the deviation',
    (operation) => {
      const warnings = warn([exit(operation, 85n), exit(operation, 84n, 3)]);
      expect(warnings).toEqual([
        {
          severity: 'warn',
          code: 'LEVERAGE_EXIT_ORACLE_DEVIATION',
          chainId: ChainId.BaseMainnet,
          message: expect.stringContaining('Transaction "3"'),
          operation,
          txIdx: 3,
          oracle: TEST_LEVER_ORACLE,
          worstPrice: (84n * TEST_LEVER_ORACLE_PRICE) / 100n,
          oraclePrice: TEST_LEVER_ORACLE_PRICE,
          deviation: 160_000_000_000_000_000n,
          threshold: LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING,
        },
      ]);
      expect(Object.isFrozen(warnings[0])).toBe(true);
    },
  );

  test('behavior: warns just above 15%, as the builder rounds the deviation up', () => {
    const [warning] = warn([
      {
        ...exit('delever', 0n),
        bounds: {
          maxCollateral: 100_000_000_000_000_000_000n,
          minLoan: 84_999_999_999_999_999_999n,
        },
      },
    ]);
    expect(warning).toMatchObject({ deviation: 150_000_000_000_000_001n });
  });

  test('behavior: an exit returning nothing warns with a 100% deviation', () => {
    expect(warn([exit('close', 0n)])).toMatchObject([
      { worstPrice: 0n, deviation: 1_000_000_000_000_000_000n },
    ]);
  });

  test.each([
    ['no price', priced(null)],
    ['a zero price', priced(0n)],
    ['an oracle that was not read', new Map<string, bigint | null>()],
  ])('behavior: an exit whose oracle gives %s warns without a deviation', (_, prices) => {
    expect(warn([exit('delever', 100n, 2)], prices)).toEqual([
      expect.objectContaining({
        code: 'LEVERAGE_EXIT_ORACLE_DEVIATION',
        operation: 'delever',
        txIdx: 2,
        oracle: TEST_LEVER_ORACLE,
        worstPrice: null,
        oraclePrice: null,
        deviation: null,
        threshold: LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING,
      }),
    ]);
  });

  test('behavior: an exit that does not decode, or that sells no collateral, warns without a deviation', () => {
    expect(
      warn([
        { transactionIndex: 0, operation: 'close', oracle: null, bounds: null },
        { ...exit('delever', 1n, 1), bounds: { maxCollateral: 0n, minLoan: 1n } },
      ]),
    ).toMatchObject([
      { txIdx: 0, operation: 'close', oracle: null, deviation: null },
      { txIdx: 1, operation: 'delever', oracle: TEST_LEVER_ORACLE, deviation: null },
    ]);
  });

  test('behavior: matches the oracle price whatever the address case', () => {
    const upper = TEST_LEVER_ORACLE.toUpperCase().replace('0X', '0x') as Address;
    expect(warn([{ ...exit('delever', 50n), oracle: upper }])).toMatchObject([
      { deviation: 500_000_000_000_000_000n },
    ]);
  });
});
