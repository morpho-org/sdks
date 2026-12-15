import { getAddress, zeroAddress } from 'viem';
import { describe, expect, test } from 'vitest';

import type { SimulateParams } from '../../params.js';

import { SimulationValidationError } from '../../errors.js';
import { parseRequest } from './parse-request.js';

const OWNER = getAddress('0x1111111111111111111111111111111111111111');
const BUNDLE = getAddress('0x4444444444444444444444444444444444444444');
const SETTLER = getAddress('0x5555555555555555555555555555555555555555');
const LOAN = getAddress('0x00000000000000000000000000000000000000A1');
const COLLATERAL = getAddress('0x00000000000000000000000000000000000000C1');
const MARKET_ID = '0x00000000000000000000000000000000000000000000000000000000000000aa';

const exactOutput = {
  settler: SETTLER,
  sellToken: LOAN,
  buyToken: COLLATERAL,
  mode: 'exactOutput',
  buyAmount: 1_000n,
  maxSellAmount: 2_000n,
};
const exactInput = {
  settler: SETTLER,
  sellToken: COLLATERAL,
  buyToken: LOAN,
  mode: 'exactInput',
  sellAmount: 500n,
  minBuyAmount: 400n,
};
const lever = {
  type: 'blueLever',
  marketId: MARKET_ID,
  account: OWNER,
  inputs: { collateralAssets: 100n, loanAssets: 0n },
  zeroExQuote: exactOutput,
};

const parse = (operations: readonly unknown[]) =>
  parseRequest(
    {
      transactions: [{ from: OWNER, to: BUNDLE, data: '0x12345678' }],
      limits: { operations },
    } as unknown as SimulateParams,
    8453,
  );

const rejects = (operations: readonly unknown[], message: string) => {
  let error: unknown;
  try {
    parse(operations);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(SimulationValidationError);
  expect(
    (error as SimulationValidationError).fieldErrors?.some((fieldError) =>
      fieldError.startsWith(message),
    ),
  ).toBe(true);
};

describe('leverage operation limits', () => {
  test("default: parses a Lever into the request's leverage operation, dropping zero native value and penalty", () => {
    const request = parse([
      {
        ...lever,
        inputs: { ...lever.inputs, nativeAssets: 0n },
        reallocationPenalty: 0n,
      },
    ]);
    expect(request.limits).toEqual({
      operations: [],
      leverage: {
        type: 'blueLever',
        marketId: MARKET_ID,
        account: OWNER,
        inputs: { collateralAssets: 100n, loanAssets: 0n },
        zeroExQuote: exactOutput,
      },
    });
  });

  test("behavior: keeps a Lever's native value and reallocation penalty", () => {
    const request = parse([
      {
        ...lever,
        inputs: { ...lever.inputs, nativeAssets: 3n },
        reallocationPenalty: 2n,
      },
    ]);
    expect(request.limits === 'none' ? undefined : request.limits.leverage).toEqual({
      ...lever,
      inputs: { ...lever.inputs, nativeAssets: 3n },
      reallocationPenalty: 2n,
    });
  });

  test('behavior: parses a Delever with an exact-output quote, as the SDK builds one sized by its repay', () => {
    const operation = {
      type: 'blueDelever',
      marketId: MARKET_ID,
      account: OWNER,
      zeroExQuote: { ...exactOutput, sellToken: COLLATERAL, buyToken: LOAN },
    };
    const request = parse([operation]);
    expect(request.limits === 'none' ? undefined : request.limits.leverage).toEqual(operation);
  });

  test("behavior: keeps a quote's declared integrator fee, on an exact-output and an exact-input quote", () => {
    const swapFee = { recipient: OWNER, assets: 5n };
    for (const operation of [
      { ...lever, zeroExQuote: { ...exactOutput, swapFee } },
      // The SDK action's `args.swapFee`, passed as is.
      {
        ...lever,
        zeroExQuote: {
          ...exactOutput,
          swapFee: { ...swapFee, token: LOAN, pct: 10n ** 16n },
        },
      },
      // A rate that rounds down to nothing, as the SDK action reports it.
      {
        ...lever,
        zeroExQuote: { ...exactOutput, swapFee: { ...swapFee, assets: 0n } },
      },
      {
        type: 'blueDelever',
        marketId: MARKET_ID,
        account: OWNER,
        zeroExQuote: { ...exactInput, swapFee },
      },
    ]) {
      const request = parse([operation]);
      expect(request.limits === 'none' ? undefined : request.limits.leverage).toEqual(operation);
    }
  });

  test('error: SimulationValidationError on a malformed integrator fee', () => {
    for (const [swapFee, message] of [
      [5n, ': must be an object'],
      [{ assets: 5n }, '.recipient'],
      [{ recipient: zeroAddress, assets: 5n }, '.recipient: must not be the zero address'],
      [{ recipient: SETTLER, assets: 5n }, ".recipient: must not be the quote's settler"],
      [
        { recipient: OWNER, assets: exactOutput.maxSellAmount },
        ".assets: must be below the quote's input",
      ],
      [
        { recipient: OWNER, assets: 5n, token: COLLATERAL },
        ".token: must be the quote's sellToken",
      ],
      [{ recipient: OWNER, assets: 5n, token: '0x01' }, '.token'],
      [{ recipient: OWNER, assets: 5n, pct: -1n }, '.pct'],
      [{ recipient: OWNER, assets: 5n, rate: 1n }, '.rate'],
    ] as const) {
      rejects(
        [{ ...lever, zeroExQuote: { ...exactOutput, swapFee } }],
        `limits.operations[0].zeroExQuote.swapFee${message}`,
      );
    }
  });

  test('behavior: normalizes the account each operation was built for', () => {
    const account = getAddress('0x000000000000000000000000000000000000ABcD');
    for (const operation of [
      lever,
      { type: 'blueDelever', marketId: MARKET_ID, zeroExQuote: exactInput },
      {
        type: 'blueLeverageClose',
        marketId: MARKET_ID,
        zeroExQuote: { ...exactOutput, sellToken: COLLATERAL, buyToken: LOAN },
      },
    ]) {
      const { limits } = parse([{ ...operation, account: account.toLowerCase() }]);
      expect(limits === 'none' ? undefined : limits.leverage?.account).toBe(account);
    }
  });

  test('behavior: parses a Delever and a Close with their quotes and no inputs', () => {
    for (const operation of [
      { type: 'blueDelever', marketId: MARKET_ID, account: OWNER, zeroExQuote: exactInput },
      {
        type: 'blueLeverageClose',
        marketId: MARKET_ID,
        account: OWNER,
        zeroExQuote: { ...exactOutput, sellToken: COLLATERAL, buyToken: LOAN },
      },
    ]) {
      const request = parse([operation]);
      expect(request.limits === 'none' ? undefined : request.limits.leverage).toEqual(operation);
    }
  });

  test.for([
    [
      'a leverage operation beside another operation',
      [lever, { type: 'vaultV2Deposit', vault: BUNDLE, quote: { assetsPaid: 1n } }],
      "limits.operations: a leverage operation must be the request's only operation",
    ],
    [
      'two leverage operations',
      [lever, lever],
      "limits.operations: a leverage operation must be the request's only operation",
    ],
    ['an invalid account', [{ ...lever, account: '0x01' }], 'limits.operations[0].account'],
    ['a receiver', [{ ...lever, receiver: OWNER }], 'limits.operations[0]'],
    [
      'inputs on a Delever',
      [
        {
          type: 'blueDelever',
          marketId: MARKET_ID,
          account: OWNER,
          zeroExQuote: exactInput,
          inputs: {},
        },
      ],
      'limits.operations[0]',
    ],
    ['an invalid market id', [{ ...lever, marketId: '0x01' }], 'limits.operations[0].marketId'],
    [
      'a quote that is not an object',
      [{ ...lever, zeroExQuote: 'quote' }],
      'limits.operations[0].zeroExQuote: must be an object',
    ],
    [
      'a quote in the wrong mode',
      [
        {
          ...lever,
          zeroExQuote: { ...exactInput, sellToken: LOAN, buyToken: COLLATERAL },
        },
      ],
      'limits.operations[0].zeroExQuote.mode: must be "exactOutput" for "blueLever"',
    ],
    [
      'a Delever quote in neither mode',
      [
        {
          type: 'blueDelever',
          marketId: MARKET_ID,
          account: OWNER,
          zeroExQuote: { ...exactInput, mode: 'exactBoth' },
        },
      ],
      'limits.operations[0].zeroExQuote.mode: must be "exactInput" or "exactOutput" for "blueDelever"',
    ],
    [
      'a zero quote amount',
      [{ ...lever, zeroExQuote: { ...exactOutput, buyAmount: 0n } }],
      'limits.operations[0].zeroExQuote.buyAmount: must be positive',
    ],
    [
      'a missing quote amount',
      [{ ...lever, zeroExQuote: { ...exactOutput, maxSellAmount: undefined } }],
      'limits.operations[0].zeroExQuote.maxSellAmount',
    ],
    [
      'a missing Settler',
      [{ ...lever, zeroExQuote: { ...exactOutput, settler: '0x01' } }],
      'limits.operations[0].zeroExQuote.settler',
    ],
    [
      'a quote buying the token it sells',
      [{ ...lever, zeroExQuote: { ...exactOutput, buyToken: LOAN } }],
      'limits.operations[0].zeroExQuote.buyToken: must differ from sellToken',
    ],
    [
      'inputs that are not an object',
      [{ ...lever, inputs: 1n }],
      'limits.operations[0].inputs: must be an object',
    ],
    [
      'an invalid collateral amount',
      [{ ...lever, inputs: { loanAssets: 0n } }],
      'limits.operations[0].inputs.collateralAssets',
    ],
    [
      'an invalid loan amount',
      [{ ...lever, inputs: { collateralAssets: 0n, loanAssets: -1n } }],
      'limits.operations[0].inputs.loanAssets',
    ],
    [
      'an invalid native amount',
      [{ ...lever, inputs: { ...lever.inputs, nativeAssets: '1' } }],
      'limits.operations[0].inputs.nativeAssets',
    ],
    [
      'an invalid reallocation penalty',
      [{ ...lever, reallocationPenalty: -1n }],
      'limits.operations[0].reallocationPenalty',
    ],
  ] as const)('behavior: rejects %s', ([, operations, message]) => {
    rejects(operations, message);
  });
});
