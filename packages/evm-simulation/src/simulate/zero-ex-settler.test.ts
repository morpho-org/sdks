import {
  ChainId,
  ZERO_EX_ALLOWANCE_HOLDER_ADDRESS,
} from "@morpho-org/blue-sdk";
import { zeroExLeverageBundlesV1Abi } from "@morpho-org/morpho-sdk/abis";
import { type Address, encodeFunctionData, type Hex, zeroAddress } from "viem";
import { beforeAll, describe, expect, test } from "vitest";
import {
  encodeZeroExExec,
  encodeZeroExLeverageCall,
  encodeZeroExSettlerExecute,
  registerTestZeroExLeverageBundle,
  TEST_ZERO_EX_LEVERAGE_BUNDLE,
} from "../test-helpers/index.js";
import type { ZeroExSettlerUnverifiedReason } from "../warnings.js";
import type { ParsedTransaction } from "./request/parse-request.js";
import {
  findZeroExLeverageSwaps,
  type ZeroExLeverageSwap,
  type ZeroExSettlerRegistryState,
  zeroExRetentionAddresses,
  zeroExSettlerWarnings,
} from "./zero-ex-settler.js";

const FROM: Address = "0x1111111111111111111111111111111111111111";
const CURRENT: Address = "0x5555555555555555555555555555555555555555";
const PREVIOUS: Address = "0x6666666666666666666666666666666666666666";
const ROGUE: Address = "0x7777777777777777777777777777777777777777";
const BLOCK = 30_000_000n;
const ACTIVE: ZeroExSettlerRegistryState = {
  status: "active",
  current: CURRENT,
  previous: PREVIOUS,
};

const tx = (
  data: Hex,
  to: Address = TEST_ZERO_EX_LEVERAGE_BUNDLE,
): ParsedTransaction => ({ from: FROM, to, data, value: 0n });

const swap = (
  operator: Address,
  {
    target = operator,
    transactionIndex = 0,
    settlerDecoded = true,
  }: {
    readonly target?: Address;
    readonly transactionIndex?: number;
    readonly settlerDecoded?: boolean;
  } = {},
): ZeroExLeverageSwap => ({
  transactionIndex,
  exec: { operator, target, settlerDecoded },
});

const find = (transactions: readonly ParsedTransaction[]) =>
  findZeroExLeverageSwaps({ chainId: ChainId.BaseMainnet, transactions });

const reasons = (
  swaps: readonly ZeroExLeverageSwap[],
  settler: ZeroExSettlerRegistryState | null = ACTIVE,
) =>
  zeroExSettlerWarnings({
    chainId: ChainId.BaseMainnet,
    swaps,
    settler,
    blockNumber: BLOCK,
  }).map((warning) =>
    warning.code === "ZERO_EX_SETTLER_UNVERIFIED"
      ? [warning.txIdx, warning.reason]
      : warning.code,
  );

beforeAll(() => {
  registerTestZeroExLeverageBundle(ChainId.BaseMainnet);
});

describe("findZeroExLeverageSwaps", () => {
  test.each(["lever", "delever", "close"] as const)(
    "default: decodes the Settler of a %s call",
    (entry) => {
      expect(
        find([
          tx("0x"),
          tx(
            encodeZeroExLeverageCall(
              entry,
              encodeZeroExExec(CURRENT, {
                target: ROGUE,
                settlerData: encodeZeroExSettlerExecute(),
              }),
            ),
          ),
        ]),
      ).toEqual([swap(CURRENT, { target: ROGUE, transactionIndex: 1 })]);
    },
  );

  test("behavior: ignores other targets and non-entry calls", () => {
    const swapData = encodeZeroExExec(CURRENT);
    expect(
      find([
        tx(encodeZeroExLeverageCall("lever", swapData), FROM),
        tx("0x12345678"),
        tx(
          encodeFunctionData({
            abi: zeroExLeverageBundlesV1Abi,
            functionName: "onMorphoFlashLoan",
            args: [1n, swapData],
          }),
        ),
      ]),
    ).toEqual([]);
  });

  test("behavior: matches an entry point selector written in uppercase hex", () => {
    const data = encodeZeroExLeverageCall("lever", encodeZeroExExec(CURRENT));
    expect(find([tx(`0x${data.slice(2).toUpperCase()}`)])).toEqual([
      swap(CURRENT, { settlerDecoded: false }),
    ]);
  });

  test("behavior: a chain without a leverage bundle has no swaps", () => {
    expect(
      findZeroExLeverageSwaps({
        chainId: ChainId.EthMainnet,
        transactions: [
          tx(encodeZeroExLeverageCall("lever", encodeZeroExExec(CURRENT))),
        ],
      }),
    ).toEqual([]);
  });

  test("behavior: an entry point call that does not decode has no exec", () => {
    const data = encodeZeroExLeverageCall("lever", encodeZeroExExec(CURRENT));
    expect(find([tx(data.slice(0, 74) as Hex)])).toEqual([
      { transactionIndex: 0, exec: null },
    ]);
  });

  test.each([
    ["lever", "0x"],
    ["delever", "0x"],
    ["delever", "0xdeadbeef"],
  ] as const)(
    "behavior: a %s whose swapData is %s has no exec",
    (entry, swapData) => {
      expect(find([tx(encodeZeroExLeverageCall(entry, swapData))])).toEqual([
        { transactionIndex: 0, exec: null },
      ]);
    },
  );

  test.each([
    ["empty", "0x"],
    ["not a Settler call", "0xdeadbeef"],
  ] as const)(
    "behavior: a Settler payload that is %s is not decoded",
    (_, settlerData) => {
      expect(
        find([
          tx(
            encodeZeroExLeverageCall(
              "close",
              encodeZeroExExec(CURRENT, { settlerData }),
            ),
          ),
        ]),
      ).toEqual([swap(CURRENT, { settlerDecoded: false })]);
    },
  );
});

describe("zeroExSettlerWarnings", () => {
  test("default: no warning for a decoded swap through the current Settler", () => {
    expect(reasons([swap(CURRENT)])).toEqual([]);
  });

  test("behavior: accepts the previous Settler during a rotation", () => {
    expect(
      reasons([swap(CURRENT), swap(PREVIOUS, { transactionIndex: 1 })]),
    ).toEqual([]);
  });

  test("behavior: a frozen warning carries the reason, operator and target", () => {
    const warnings = zeroExSettlerWarnings({
      chainId: ChainId.BaseMainnet,
      swaps: [swap(ROGUE, { transactionIndex: 2 })],
      settler: ACTIVE,
      blockNumber: BLOCK,
    });
    expect(warnings).toEqual([
      {
        severity: "warn",
        chainId: ChainId.BaseMainnet,
        code: "ZERO_EX_SETTLER_UNVERIFIED",
        reason: "notOfficial",
        txIdx: 2,
        operator: ROGUE,
        target: ROGUE,
        message: expect.stringContaining(`simulation block ${BLOCK}`),
      },
    ]);
    expect(Object.isFrozen(warnings[0])).toBe(true);
  });

  test("behavior: without a registry read, only the calldata is checked", () => {
    expect(
      reasons([swap(ROGUE, { target: PREVIOUS, settlerDecoded: false })], null),
    ).toEqual([
      [0, "settlerUndecodable"],
      [0, "operatorTargetMismatch"],
    ]);
  });

  test("behavior: a swap without exec warns malformedSwapData with no operator or target", () => {
    const warnings = zeroExSettlerWarnings({
      chainId: ChainId.BaseMainnet,
      swaps: [{ transactionIndex: 0, exec: null }],
      settler: null,
      blockNumber: BLOCK,
    });
    expect(warnings).toEqual([
      expect.objectContaining({
        reason: "malformedSwapData",
        operator: null,
        target: null,
      }),
    ]);
  });

  const cases: readonly {
    readonly name: string;
    readonly input: ZeroExLeverageSwap;
    readonly settler: ZeroExSettlerRegistryState | null;
    readonly expected: readonly ZeroExSettlerUnverifiedReason[];
  }[] = [
    {
      name: "an undecoded Settler payload",
      input: swap(CURRENT, { settlerDecoded: false }),
      settler: ACTIVE,
      expected: ["settlerUndecodable"],
    },
    {
      name: "a paused registry",
      input: swap(CURRENT),
      settler: { status: "paused" },
      expected: ["paused"],
    },
    {
      name: "an unreadable registry",
      input: swap(CURRENT),
      settler: { status: "unreadable", resolved: [] },
      expected: ["registryUnreadable"],
    },
    {
      name: "a Settler rotated past the swap's",
      input: swap(PREVIOUS),
      settler: { status: "active", current: ROGUE, previous: CURRENT },
      expected: ["notOfficial"],
    },
    {
      name: "a zero current Settler",
      input: swap(PREVIOUS),
      settler: { status: "active", current: zeroAddress, previous: PREVIOUS },
      expected: ["notOfficial"],
    },
    {
      name: "a zero previous Settler",
      input: swap(zeroAddress),
      settler: { status: "active", current: CURRENT, previous: zeroAddress },
      expected: ["notOfficial"],
    },
    {
      name: "a target other than the operator",
      input: swap(CURRENT, { target: PREVIOUS }),
      settler: ACTIVE,
      expected: ["operatorTargetMismatch"],
    },
    {
      name: "every decoded doubt at once",
      input: swap(ROGUE, { target: PREVIOUS, settlerDecoded: false }),
      settler: ACTIVE,
      expected: ["settlerUndecodable", "operatorTargetMismatch", "notOfficial"],
    },
    {
      name: "a paused registry and an undecoded payload",
      input: swap(CURRENT, { settlerDecoded: false }),
      settler: { status: "paused" },
      expected: ["settlerUndecodable", "paused"],
    },
    {
      name: "a target mismatch behind a paused registry",
      input: swap(CURRENT, { target: PREVIOUS }),
      settler: { status: "paused" },
      expected: ["operatorTargetMismatch", "paused"],
    },
    {
      name: "a target mismatch behind an unreadable registry",
      input: swap(CURRENT, { target: PREVIOUS }),
      settler: { status: "unreadable", resolved: [] },
      expected: ["operatorTargetMismatch", "registryUnreadable"],
    },
  ];
  test.each(cases)(
    "behavior: warns on $name",
    ({ input, settler, expected }) => {
      expect(reasons([input], settler)).toEqual(
        expected.map((reason) => [0, reason]),
      );
    },
  );

  test.each<ZeroExSettlerUnverifiedReason>([
    "malformedSwapData",
    "settlerUndecodable",
    "paused",
    "registryUnreadable",
    "notOfficial",
    "operatorTargetMismatch",
  ])("behavior: the %s message names the transaction", (reason) => {
    const settler: ZeroExSettlerRegistryState =
      reason === "paused"
        ? { status: "paused" }
        : reason === "registryUnreadable"
          ? { status: "unreadable", resolved: [] }
          : ACTIVE;
    const input =
      reason === "malformedSwapData"
        ? { transactionIndex: 3, exec: null }
        : swap(reason === "notOfficial" ? ROGUE : CURRENT, {
            transactionIndex: 3,
            target: reason === "operatorTargetMismatch" ? PREVIOUS : undefined,
            settlerDecoded: reason !== "settlerUndecodable",
          });
    const [warning] = zeroExSettlerWarnings({
      chainId: ChainId.BaseMainnet,
      swaps: [input],
      settler,
      blockNumber: BLOCK,
    });
    expect(warning).toMatchObject({ reason });
    expect(warning?.message).toMatch(/[Tt]ransaction 3/);
  });
});

describe("zeroExRetentionAddresses", () => {
  test("default: AllowanceHolder, each swap's target and the registry's current and previous Settlers", () => {
    expect(
      zeroExRetentionAddresses({
        swaps: [swap(CURRENT, { target: ROGUE })],
        settler: ACTIVE,
      }),
    ).toEqual({
      addresses: [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, ROGUE, CURRENT, PREVIOUS],
      complete: true,
    });
  });

  test("behavior: no swap, no intermediary", () => {
    expect(
      zeroExRetentionAddresses({ swaps: [], settler: null }),
    ).toBeUndefined();
  });

  test("behavior: a paused registry approves no Settler, and the set stays complete", () => {
    expect(
      zeroExRetentionAddresses({
        swaps: [swap(CURRENT)],
        settler: { status: "paused" },
      }),
    ).toEqual({
      addresses: [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, CURRENT],
      complete: true,
    });
  });

  test("behavior: zero addresses are not intermediaries", () => {
    expect(
      zeroExRetentionAddresses({
        swaps: [swap(CURRENT, { target: zeroAddress })],
        settler: { status: "active", current: CURRENT, previous: null },
      }),
    ).toEqual({
      addresses: [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, CURRENT],
      complete: true,
    });
  });

  test.each([
    {
      label: "an unreadable registry",
      swaps: [swap(CURRENT)],
      settler: { status: "unreadable", resolved: [] },
      addresses: [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, CURRENT],
    },
    {
      label: "a partly read registry",
      swaps: [swap(ROGUE)],
      settler: { status: "unreadable", resolved: [CURRENT] },
      addresses: [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, ROGUE, CURRENT],
    },
    {
      label: "a swap without exec",
      swaps: [swap(CURRENT), { transactionIndex: 1, exec: null }],
      settler: ACTIVE,
      addresses: [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS, CURRENT, CURRENT, PREVIOUS],
    },
    {
      label: "an unread registry",
      swaps: [{ transactionIndex: 0, exec: null }],
      settler: null,
      addresses: [ZERO_EX_ALLOWANCE_HOLDER_ADDRESS],
    },
  ] as const)(
    "behavior: $label leaves the set incomplete",
    ({ swaps, settler, addresses }) => {
      expect(zeroExRetentionAddresses({ swaps, settler })).toEqual({
        addresses,
        complete: false,
      });
    },
  );
});
