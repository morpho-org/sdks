import { ChainId, isZeroExLeverageChain } from "@morpho-org/blue-sdk";
import { LEVERAGE_MAX_ORACLE_DEVIATION } from "@morpho-org/morpho-sdk";
import { type Address, getAddress, type Hex, slice } from "viem";
import { beforeAll, describe, expect, test } from "vitest";
import {
  LeverageOracleDeviationError,
  LeverageOraclePriceUnavailableError,
  SimulationValidationError,
} from "../errors.js";
import {
  encodeZeroExExec,
  encodeZeroExLever,
  encodeZeroExLeverageCall,
  registerTestZeroExLeverageBundle,
  TEST_LEVER_ORACLE,
  TEST_LEVER_ORACLE_PRICE,
  TEST_ZERO_EX_LEVERAGE_BUNDLE,
} from "../test-helpers/index.js";
import {
  findLeverOracleBounds,
  type LeverOracleBounds,
  leverOracleFailures,
} from "./leverage-oracle.js";
import type { ParsedTransaction } from "./request/parse-request.js";

const OWNER: Address = "0x1111111111111111111111111111111111111111";
const OTHER_ORACLE: Address = "0x00000000000000000000000000000000000000Bd";
const SWAP = encodeZeroExExec("0x5555555555555555555555555555555555555555");

const tx = (
  data: Hex,
  to: Address = TEST_ZERO_EX_LEVERAGE_BUNDLE,
): ParsedTransaction => ({ from: OWNER, to, data, value: 0n });

const find = (...transactions: ParsedTransaction[]) =>
  findLeverOracleBounds({ chainId: ChainId.BaseMainnet, transactions });

beforeAll(() => {
  registerTestZeroExLeverageBundle(ChainId.BaseMainnet);
});

describe("findLeverOracleBounds", () => {
  test("default: decodes the swap input cap, the collateral to buy and the oracle of each Lever", () => {
    expect(
      find(
        tx(encodeZeroExLeverageCall("delever", SWAP)),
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

  test("behavior: finds a Lever whose calldata is uppercase hex", () => {
    const data = encodeZeroExLever({ swapData: SWAP });
    expect(find(tx(`0x${data.slice(2).toUpperCase()}`))).toHaveLength(1);
  });

  test("behavior: ignores Delever, Close, other contracts and short calldata", () => {
    const lever = encodeZeroExLever({ swapData: SWAP });
    expect(
      find(
        tx(encodeZeroExLeverageCall("delever", SWAP)),
        tx(encodeZeroExLeverageCall("close", SWAP)),
        tx(lever, "0x9999999999999999999999999999999999999999"),
        tx(slice(lever, 0, 3)),
        tx("0x"),
      ),
    ).toEqual([]);
  });

  test("behavior: finds nothing on a chain without the leverage bundle", () => {
    expect(isZeroExLeverageChain(ChainId.EthMainnet)).toBe(false);
    expect(
      findLeverOracleBounds({
        chainId: ChainId.EthMainnet,
        transactions: [tx(encodeZeroExLever({ swapData: SWAP }))],
      }),
    ).toEqual([]);
  });

  test("error: SimulationValidationError when the Lever arguments do not decode", () => {
    const lever = encodeZeroExLever({ swapData: SWAP });
    expect(() => find(tx(slice(lever, 0, 100)))).toThrow(
      SimulationValidationError,
    );
  });

  test.each([
    { minCollateralToBuy: 0n },
    { loanAssets: 1n, maxBorrowAssets: 1n, penaltyAssets: 3n },
  ])(
    "error: SimulationValidationError when the Lever's bounds cannot be priced (%o)",
    (bounds) => {
      expect(() =>
        find(tx(encodeZeroExLever({ swapData: SWAP, ...bounds }))),
      ).toThrow(SimulationValidationError);
    },
  );

  test("behavior: a penalty equal to the loan and borrow it funds gives a zero cap, which still prices", () => {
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
const priced = (price: bigint | null) =>
  new Map([[TEST_LEVER_ORACLE.toLowerCase(), price]]);

describe("leverOracleFailures", () => {
  test("[INV-16] default: a Lever exactly 15% above the oracle passes", () => {
    expect(LEVERAGE_MAX_ORACLE_DEVIATION).toBe(150_000_000_000_000_000n);
    expect(
      leverOracleFailures({
        levers: [lever(115n)],
        prices: priced(TEST_LEVER_ORACLE_PRICE),
      }),
    ).toEqual([]);
  });

  test("behavior: a Lever priced below the oracle passes", () => {
    expect(
      leverOracleFailures({
        levers: [lever(0n), lever(50n)],
        prices: priced(TEST_LEVER_ORACLE_PRICE),
      }),
    ).toEqual([]);
  });

  test("behavior: no Lever gives no failure", () => {
    expect(leverOracleFailures({ levers: [], prices: new Map() })).toEqual([]);
  });

  test("[INV-16] error: LeverageOracleDeviationError when the worst price is more than 15% above the oracle", () => {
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

  test("error: LeverageOracleDeviationError just above 15%, as the builder rounds", () => {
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
    expect(
      (failures[0] as LeverageOracleDeviationError).deviation,
    ).toBeGreaterThan(LEVERAGE_MAX_ORACLE_DEVIATION);
  });

  test.each([
    ["no price", priced(null)],
    ["a zero price", priced(0n)],
    ["an oracle that was not read", new Map<string, bigint | null>()],
  ])("error: LeverageOraclePriceUnavailableError for %s", (_, prices) => {
    const failures = leverOracleFailures({ levers: [lever(1n, 2)], prices });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(LeverageOraclePriceUnavailableError);
    expect(failures[0]).toMatchObject({
      transactionIndex: 2,
      oracle: TEST_LEVER_ORACLE,
    });
  });

  test("behavior: matches the oracle price whatever the address case", () => {
    const upper = TEST_LEVER_ORACLE.toUpperCase().replace(
      "0X",
      "0x",
    ) as Address;
    expect(
      leverOracleFailures({
        levers: [{ ...lever(116n), oracle: upper }],
        prices: priced(TEST_LEVER_ORACLE_PRICE),
      })[0],
    ).toBeInstanceOf(LeverageOracleDeviationError);
  });
});
