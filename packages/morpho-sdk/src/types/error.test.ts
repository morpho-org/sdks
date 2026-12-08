import { readFileSync } from "node:fs";
import { MathLib } from "@morpho-org/blue-sdk";
import { describe, expect, test } from "vitest";
import * as publicApi from "../index.js";
import {
  ExpiredDeadlineError,
  ExpiredLeverageDeadlineError,
  InputExceedsMaxError,
  InvalidBigIntInputError,
  InvalidLeverageOperationError,
  MidnightReferralFeePctExceededError,
  NegativeInputError,
  NonBooleanInputError,
  NonPositiveInputError,
  ReferralFeePctExceededError,
  VaultAddressMismatchError,
} from "./error.js";

test("VaultAddressMismatchError exposes expected and actual without changing its message", () => {
  const expected = "0x0000000000000000000000000000000000000001";
  const actual = "0x0000000000000000000000000000000000000002";
  const error = new VaultAddressMismatchError(expected, actual);
  expect(error).toBeInstanceOf(Error);
  expect(error.name).toBe("VaultAddressMismatchError");
  expect(error).toMatchObject({ expected, actual });
  expect(error.message).toBe(
    `Vault address mismatch between vault: ${expected} and args: ${actual}`,
  );
});

describe("NegativeInputError", () => {
  test("default", () => {
    const error = new NegativeInputError("nativeAmount", -1n);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("NegativeInputError");
    expect(error.field).toBe("nativeAmount");
    expect(error.value).toBe(-1n);
    expect(error.message).toBe(
      'Input "nativeAmount" must be non-negative, got "-1".',
    );
  });
});
describe("InvalidBigIntInputError", () => {
  test("default: names the field and keeps the value", () => {
    const value = Object.create(null);
    const error = new InvalidBigIntInputError("amount", value);

    expect(error).toMatchObject({ field: "amount", value });
    expect(error.name).toBe("InvalidBigIntInputError");
  });
});

describe("InvalidLeverageOperationError", () => {
  test("behavior: keeps an unknown tag as value and its type as valueType", () => {
    const error = new InvalidLeverageOperationError("operation", "borrow");

    expect(error).toMatchObject({
      field: "operation",
      value: "borrow",
      valueType: "string",
    });
    expect(error.message).toContain('got "borrow"');
  });

  test.each([
    [1, "number"],
    [null, "null"],
    [undefined, "undefined"],
    [Object.create(null), "object"],
  ])(
    "behavior: reports a non-string %s by its type only",
    (input, valueType) => {
      const error = new InvalidLeverageOperationError("type", input);

      expect(error).toMatchObject({
        field: "type",
        value: undefined,
        valueType,
      });
      expect(error.message).toContain(`got a value of type "${valueType}"`);
    },
  );
});

describe("ExpiredDeadlineError", () => {
  test("default: asks for a future deadline", () => {
    expect(new ExpiredDeadlineError(1n, 2n).message).toContain(
      "Choose a future deadline",
    );
  });

  test("behavior: a leverage deadline asks for new leverage data, and a new 0x quote only if the action swaps, and stays an ExpiredDeadlineError", () => {
    const error = new ExpiredLeverageDeadlineError(1n, 2n);

    expect(error).toBeInstanceOf(ExpiredDeadlineError);
    expect(error).toMatchObject({
      name: "ExpiredLeverageDeadlineError",
      deadline: 1n,
      timestamp: 2n,
    });
    expect(error.message).toContain("getLeverageData");
    expect(error.message).toContain(
      "fetching a new 0x quote only if the action swaps",
    );
    expect(error.message).not.toContain("Choose a future deadline");
  });
});

describe("NonBooleanInputError", () => {
  test("default: names the field and keeps the value", () => {
    const error = new NonBooleanInputError("reallocation.fromIdle", "false");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("NonBooleanInputError");
    expect(error).toMatchObject({
      field: "reallocation.fromIdle",
      value: "false",
    });
    expect(error.message).toBe(
      'Input "reallocation.fromIdle" must be a boolean, got a value of type "string". Pass it as a boolean.',
    );
  });
});

describe("NonPositiveInputError", () => {
  test("default", () => {
    const error = new NonPositiveInputError("assets", 0n);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("NonPositiveInputError");
    expect(error.field).toBe("assets");
    expect(error.value).toBe(0n);
    expect(error.message).toBe('Input "assets" must be positive, got "0".');
  });
});
describe("ReferralFeePctExceededError", () => {
  test("default", () => {
    const error = new ReferralFeePctExceededError(MathLib.WAD);

    expect(error.name).toBe("ReferralFeePctExceededError");
    expect(error.referralFeePct).toBe(MathLib.WAD);
    expect(error.message).toBe(
      'Referral fee percentage "1000000000000000000" must be below WAD; the SDK also caps referral fees at 10%. Reduce referralFeePct or disable the referral fee.',
    );
  });

  test("behavior: stays catchable as the generic maximum-bound error", () => {
    const error = new ReferralFeePctExceededError(MathLib.WAD);

    expect(error).toBeInstanceOf(InputExceedsMaxError);
    expect(error.field).toBe("referralFeePct");
    expect(error.value).toBe(MathLib.WAD);
    expect(error.max).toBe(MathLib.WAD / 10n);
  });
});

describe("error classes", () => {
  const sources = ["./error.ts", "./leverageError.ts"].map((file) =>
    readFileSync(new URL(file, import.meta.url), "utf8"),
  );
  const classes = sources.flatMap((source) =>
    [...source.matchAll(/export class (\w+) extends/g)].map(([, name]) => ({
      name: name!,
      source,
    })),
  );

  test("behavior: every class sets its own name and is exported from the package root", () => {
    expect(classes.length).toBeGreaterThan(100);
    for (const { name, source } of classes) {
      expect(source, name).toContain(`this.name = "${name}";`);
      expect(publicApi, name).toHaveProperty(name);
    }
  });
});

describe("MidnightReferralFeePctExceededError", () => {
  const referralFeePct = MathLib.WAD / 10n + 1n;

  test("default", () => {
    const error = new MidnightReferralFeePctExceededError(referralFeePct);

    expect(error.name).toBe("MidnightReferralFeePctExceededError");
    expect(error.referralFeePct).toBe(referralFeePct);
    expect(error.message).toBe(
      `Referral fee "${referralFeePct}" exceeds the SDK's 10% referral-fee cap "${MathLib.WAD / 10n}". Reduce referralFeePct.`,
    );
  });

  test("behavior: stays catchable as the generic maximum-bound error", () => {
    const error = new MidnightReferralFeePctExceededError(referralFeePct);

    expect(error).toBeInstanceOf(InputExceedsMaxError);
    expect(error.field).toBe("referralFeePct");
    expect(error.value).toBe(referralFeePct);
    expect(error.max).toBe(MathLib.WAD / 10n);
  });
});
