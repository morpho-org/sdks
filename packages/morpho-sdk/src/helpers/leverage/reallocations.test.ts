import { fc, test } from "@fast-check/vitest";
import {
  MarketParams,
  MarketUtils,
  UnknownMarketParamsError,
  VaultV2MorphoMarketV1AdapterV2,
} from "@morpho-org/blue-sdk";
import {
  type Address,
  getAddress,
  type Hash,
  maxUint256,
  zeroAddress,
} from "viem";
import { describe, expect, expectTypeOf } from "vitest";
import type { VaultV2BlueReallocationData } from "../../entities/vaultV2BlueReallocationData.js";
import {
  InconsistentReallocationPenaltyError,
  InputExceedsMaxError,
  InvalidBigIntInputError,
  LeverageReallocationError,
  LeverageReallocationExceedsBorrowError,
  LeverageReallocationMarketMismatchError,
  LeverageReallocationNoFlowError,
  LeverageReallocationPenaltyAboveLimitError,
  NegativeInputError,
  NonBooleanInputError,
  NonPositiveInputError,
  ReallocationLoanTokenMismatchError,
  ReallocationWithdrawalOnTargetMarketError,
} from "../../types/index.js";
import { LEVERAGE_MAX_REALLOCATION_PENALTY } from "../constant.js";
import {
  computeLeveragePenaltyAssets,
  type LeverageAllocatorState,
  type LeverageReallocation,
  validateLeverageReallocations,
} from "./reallocations.js";

const WAD = 10n ** 18n;
const PENALTY = 1_000_000_000_000_000n;
const address = (n: number) =>
  getAddress(`0x${n.toString(16).padStart(40, "0")}`);

const marketParams = new MarketParams({
  loanToken: address(0x10),
  collateralToken: address(0x11),
  oracle: address(0x12),
  irm: address(0x13),
  lltv: 860_000_000_000_000_000n,
});
const sourceMarket = new MarketParams({
  ...marketParams,
  collateralToken: address(0x21),
});
const otherMarket = new MarketParams({
  ...marketParams,
  collateralToken: address(0x99),
});
const vaultA = address(0xa1);
const vaultB = address(0xb1);
const adapterA = address(0xa2);
const adapterB = address(0xb2);
const sourceAdapter = address(0xa3);

interface MarketConfig {
  readonly vault: Address;
  readonly adapter: Address;
  readonly params?: MarketParams;
  readonly absoluteCap?: bigint;
  readonly canPullFromMarket?: boolean;
}

const allocatorOf = ({
  configs,
  active = configs,
  vaults = [vaultA, vaultB],
  canPullFromIdle = true,
}: {
  readonly configs: readonly MarketConfig[];
  readonly active?: readonly Pick<MarketConfig, "vault" | "adapter">[];
  readonly vaults?: readonly Address[];
  readonly canPullFromIdle?: boolean;
}): LeverageAllocatorState => {
  const activeAdapters: Record<Address, Set<Address>> = {};
  for (const { vault, adapter } of active) {
    activeAdapters[vault] ??= new Set();
    activeAdapters[vault].add(adapter);
  }
  const marketPublicAllocatorConfigs: Record<
    Address,
    Record<
      Hash,
      {
        vault: Address;
        adapter: Address;
        absoluteCap: bigint;
        canPullFromMarket: boolean;
      }
    >
  > = {};
  for (const {
    vault,
    adapter,
    params = marketParams,
    absoluteCap = 10n ** 30n,
    canPullFromMarket = false,
  } of configs) {
    marketPublicAllocatorConfigs[vault] = {
      ...marketPublicAllocatorConfigs[vault],
      [VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(adapter, params)]: {
        vault,
        adapter,
        absoluteCap,
        canPullFromMarket,
      },
    };
  }
  return {
    publicAllocatorConfigs: Object.fromEntries(
      vaults.map((vault) => [vault, { canPullFromIdle, penalty: PENALTY }]),
    ),
    activeAdapters,
    marketPublicAllocatorConfigs,
  };
};

const defaultConfigs: readonly MarketConfig[] = [
  { vault: vaultA, adapter: adapterA },
  { vault: vaultB, adapter: adapterB },
  {
    vault: vaultA,
    adapter: sourceAdapter,
    params: sourceMarket,
    canPullFromMarket: true,
  },
];

const reallocation = (
  overrides: Partial<LeverageReallocation> = {},
): LeverageReallocation => ({
  vault: vaultA,
  adapter: adapterA,
  marketParams,
  fromIdle: true,
  sourceAdapter: zeroAddress,
  sourceMarketParams: marketParams,
  assets: 1_000n,
  penalty: PENALTY,
  ...overrides,
});

const fromMarket = (overrides: Partial<LeverageReallocation> = {}) =>
  reallocation({
    fromIdle: false,
    sourceAdapter,
    sourceMarketParams: sourceMarket,
    ...overrides,
  });

const validate = (
  reallocations: readonly LeverageReallocation[],
  overrides: Partial<Parameters<typeof validateLeverageReallocations>[0]> = {},
) =>
  validateLeverageReallocations({
    reallocations,
    marketParams,
    allocator: allocatorOf({ configs: defaultConfigs }),
    maxBorrowAssets: 10_000n,
    ...overrides,
  });

const ceilDiv = (numerator: bigint) => (numerator + WAD - 1n) / WAD;

describe("validateLeverageReallocations", () => {
  test("behavior: the reallocation data entity fits as allocator state", () => {
    expectTypeOf<VaultV2BlueReallocationData>().toExtend<LeverageAllocatorState>();
  });

  test("default: accepts idle and market routes into the action's market from vaults with a flow", () => {
    expect(() =>
      validate([
        reallocation(),
        fromMarket({ assets: 3_000n }),
        reallocation({ vault: vaultB, adapter: adapterB, assets: 2_000n }),
      ]),
    ).not.toThrow();
  });

  test("behavior: accepts no reallocations, even without a borrow", () => {
    expect(() =>
      validate([], {
        maxBorrowAssets: 0n,
        allocator: allocatorOf({ configs: [], vaults: [] }),
      }),
    ).not.toThrow();
  });

  test("behavior: compares addresses case-insensitively", () => {
    expect(() =>
      validate([
        reallocation({
          vault: vaultA.toLowerCase() as Address,
          marketParams: {
            ...marketParams,
            loanToken: marketParams.loanToken.toLowerCase() as Address,
          },
        }),
      ]),
    ).not.toThrow();
  });

  test("behavior: reads vault keys and cap ids whatever their casing", () => {
    const lower = vaultA.toLowerCase() as Address;
    const capId = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
      adapterA,
      marketParams,
    );
    expect(() =>
      validate([reallocation()], {
        allocator: {
          publicAllocatorConfigs: {
            [lower]: { canPullFromIdle: true, penalty: PENALTY },
          },
          activeAdapters: {
            [lower]: new Set([adapterA.toLowerCase() as Address]),
          },
          marketPublicAllocatorConfigs: {
            [lower]: {
              [capId.toUpperCase().replace("0X", "0x") as Hash]: {
                vault: lower,
                adapter: adapterA,
                absoluteCap: 1n,
                canPullFromMarket: false,
              },
            },
          },
        },
      }),
    ).not.toThrow();
  });

  test("behavior: validates repeatedly with the same allocator state", () => {
    const allocator = allocatorOf({ configs: defaultConfigs });
    const reallocations = Object.freeze([
      Object.freeze(reallocation({ assets: 1n })),
      Object.freeze(fromMarket({ assets: 1n })),
    ]);
    expect(() => validate(reallocations, { allocator })).not.toThrow();
    expect(() => validate(reallocations, { allocator })).not.toThrow();
  });

  test("behavior: a refused plan leaves the MarketParams registry untouched", () => {
    const unregistered = {
      loanToken: marketParams.loanToken,
      collateralToken: marketParams.collateralToken,
      oracle: marketParams.oracle,
      irm: marketParams.irm,
      lltv: 123_456_789n,
    };
    const source = { ...unregistered, lltv: 987_654_321n };
    // The target route is allowed, so the guard reads the source market and refuses there, on a source
    // adapter that is not active.
    const allocator = allocatorOf({
      configs: [
        {
          vault: vaultA,
          adapter: adapterA,
          params: unregistered as unknown as MarketParams,
        },
      ],
    });
    expect(() =>
      validate(
        [
          fromMarket({
            marketParams: unregistered,
            sourceMarketParams: source,
          }),
        ],
        { marketParams: unregistered, allocator },
      ),
    ).toThrow(LeverageReallocationNoFlowError);
    for (const params of [unregistered, source]) {
      expect(() => MarketParams.get(MarketUtils.getMarketId(params))).toThrow(
        UnknownMarketParamsError,
      );
    }
  });

  test("error: NonPositiveInputError on zero assets", () => {
    expect(() => validate([reallocation({ assets: 0n })])).toThrow(
      NonPositiveInputError,
    );
  });

  test("error: NegativeInputError on a negative penalty", () => {
    expect(() => validate([reallocation({ penalty: -1n })])).toThrow(
      NegativeInputError,
    );
  });
});

describe("[INV-15] Leverage reallocation guard", () => {
  test("error: LeverageReallocationMarketMismatchError on another market with the same loan token", () => {
    expect(() =>
      validate([reallocation({ marketParams: otherMarket })], {
        allocator: allocatorOf({
          configs: [
            ...defaultConfigs,
            { vault: vaultA, adapter: adapterA, params: otherMarket },
          ],
        }),
      }),
    ).toThrow(LeverageReallocationMarketMismatchError);
  });

  test("error: LeverageReallocationMarketMismatchError when any market field differs", () => {
    for (const field of [
      { loanToken: address(0x98) },
      { collateralToken: address(0x98) },
      { oracle: address(0x98) },
      { irm: address(0x98) },
      { lltv: marketParams.lltv - 1n },
    ]) {
      expect(() =>
        validate([
          reallocation({ marketParams: { ...marketParams, ...field } }),
        ]),
      ).toThrow(LeverageReallocationMarketMismatchError);
    }
  });

  test("behavior: penalty rate exactly at 1% is accepted", () => {
    expect(LEVERAGE_MAX_REALLOCATION_PENALTY).toBe(10_000_000_000_000_000n);
    const allocator = allocatorOf({ configs: defaultConfigs });
    expect(() =>
      validate([reallocation({ penalty: LEVERAGE_MAX_REALLOCATION_PENALTY })], {
        allocator: {
          ...allocator,
          publicAllocatorConfigs: {
            [vaultA]: {
              canPullFromIdle: true,
              penalty: LEVERAGE_MAX_REALLOCATION_PENALTY,
            },
          },
        },
      }),
    ).not.toThrow();
  });

  test("error: LeverageReallocationPenaltyAboveLimitError one wei above 1%", () => {
    expect(() =>
      validate([
        reallocation({ penalty: LEVERAGE_MAX_REALLOCATION_PENALTY + 1n }),
      ]),
    ).toThrow(LeverageReallocationPenaltyAboveLimitError);
  });

  test("error: LeverageReallocationPenaltyAboveLimitError on the review PoC's 90% penalty", () => {
    expect(() =>
      validate([reallocation({ penalty: (WAD * 9n) / 10n })]),
    ).toThrow(LeverageReallocationPenaltyAboveLimitError);
  });

  test("error: InconsistentReallocationPenaltyError when the penalty differs from the vault's", () => {
    const error = (() => {
      try {
        validate([reallocation({ penalty: PENALTY - 1n })]);
      } catch (caught) {
        return caught;
      }
    })();

    expect(error).toBeInstanceOf(InconsistentReallocationPenaltyError);
    // Not a LeverageReallocationError: its JSDoc example catches this class beside the base.
    expect(error).not.toBeInstanceOf(LeverageReallocationError);
  });

  test.each([
    { route: "idle", leg: reallocation(), flag: { canPullFromIdle: "false" } },
    {
      route: "market",
      leg: fromMarket(),
      flag: { canPullFromMarket: "false" },
    },
  ] as const)(
    "[INV-15] error: LeverageReallocationNoFlowError when the $route pull permission is not exactly true",
    ({ leg, flag }) => {
      const allocator = allocatorOf({
        configs: [
          { vault: vaultA, adapter: adapterA },
          {
            vault: vaultA,
            adapter: sourceAdapter,
            params: sourceMarket,
            canPullFromMarket: true,
          },
        ],
        vaults: [vaultA],
      });
      const sourceCapId = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
        sourceAdapter,
        sourceMarket,
      );
      const malformed = {
        ...allocator,
        publicAllocatorConfigs: {
          [vaultA]: {
            ...allocator.publicAllocatorConfigs[vaultA],
            ...("canPullFromIdle" in flag ? flag : {}),
          },
        },
        marketPublicAllocatorConfigs: {
          [vaultA]: {
            ...allocator.marketPublicAllocatorConfigs[vaultA],
            [sourceCapId]: {
              ...allocator.marketPublicAllocatorConfigs[vaultA]![sourceCapId]!,
              ...("canPullFromMarket" in flag ? flag : {}),
            },
          },
        },
      } as unknown as LeverageAllocatorState;

      expect(() => validate([leg], { allocator: malformed })).toThrow(
        LeverageReallocationNoFlowError,
      );
      expect(() => validate([leg], { allocator })).not.toThrow();
    },
  );

  test("error: LeverageReallocationNoFlowError when the vault does not authorize the allocator", () => {
    expect(() =>
      validate([reallocation()], {
        allocator: allocatorOf({ configs: defaultConfigs, vaults: [vaultB] }),
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });

  test("error: InvalidBigIntInputError when the borrow cap is missing, so a plan is never accepted without a cap", () => {
    for (const maxBorrowAssets of [undefined, 10_000]) {
      const run = () =>
        validate([reallocation()], {
          maxBorrowAssets: maxBorrowAssets as unknown as bigint,
        });
      expect(run).toThrow(InvalidBigIntInputError);
      expect(run).toThrow(
        expect.objectContaining({ field: "maxBorrowAssets" }),
      );
    }
  });

  test("error: NonBooleanInputError when fromIdle is not a boolean, before either route is checked", () => {
    for (const fromIdle of [
      "false",
      undefined,
      Object.create(null),
      { toString: null },
    ]) {
      const run = () =>
        validate([
          { ...reallocation(), fromIdle: fromIdle as unknown as boolean },
        ]);
      expect(run).toThrow(NonBooleanInputError);
      expect(run).toThrow(
        expect.objectContaining({ field: "reallocation.fromIdle" }),
      );
    }
  });

  test("error: InvalidBigIntInputError when the leg's penalty is missing, before the vault config is compared", () => {
    const run = () =>
      validate([
        { ...reallocation(), penalty: undefined as unknown as bigint },
      ]);
    expect(run).toThrow(InvalidBigIntInputError);
    expect(run).toThrow(
      expect.objectContaining({ field: "reallocation.penalty" }),
    );
  });

  test("error: InvalidBigIntInputError when a leg's assets are missing or a number, before the positivity check", () => {
    for (const assets of [undefined, 1_000]) {
      const run = () =>
        validate([{ ...reallocation(), assets: assets as unknown as bigint }]);
      expect(run).toThrow(InvalidBigIntInputError);
      expect(run).toThrow(
        expect.objectContaining({ field: "reallocation.assets" }),
      );
    }
  });

  test("error: LeverageReallocationNoFlowError when the target config has no absoluteCap", () => {
    const allocator = allocatorOf({ configs: defaultConfigs });
    const withoutCap = Object.fromEntries(
      Object.entries(allocator.marketPublicAllocatorConfigs).map(
        ([vault, configs]) => [
          vault,
          Object.fromEntries(
            Object.entries(configs ?? {}).map(([capId, config]) => [
              capId,
              { ...config, absoluteCap: undefined },
            ]),
          ),
        ],
      ),
    );
    expect(() =>
      validate([reallocation()], {
        allocator: {
          ...allocator,
          marketPublicAllocatorConfigs:
            withoutCap as unknown as typeof allocator.marketPublicAllocatorConfigs,
        },
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });

  test("error: LeverageReallocationNoFlowError for a vault without a flow", () => {
    expect(() => validate([reallocation({ vault: address(0xc1) })])).toThrow(
      LeverageReallocationNoFlowError,
    );
  });

  test("error: LeverageReallocationNoFlowError when the target cap is zero", () => {
    expect(() =>
      validate([reallocation()], {
        allocator: allocatorOf({
          configs: [{ vault: vaultA, adapter: adapterA, absoluteCap: 0n }],
        }),
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });

  test("behavior: a positive target cap is enough, whatever the current allocation", () => {
    expect(() =>
      validate([reallocation({ assets: 1_000n })], {
        allocator: allocatorOf({
          configs: [{ vault: vaultA, adapter: adapterA, absoluteCap: 1n }],
        }),
      }),
    ).not.toThrow();
  });

  test("error: LeverageReallocationNoFlowError when the vault's flow goes to another market", () => {
    expect(() =>
      validate([reallocation()], {
        allocator: allocatorOf({
          configs: [{ vault: vaultA, adapter: adapterA, params: otherMarket }],
        }),
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });

  test("error: LeverageReallocationNoFlowError when the flow uses another adapter", () => {
    expect(() => validate([reallocation({ adapter: adapterB })])).toThrow(
      LeverageReallocationNoFlowError,
    );
  });

  test("error: LeverageReallocationNoFlowError when the target adapter is not active", () => {
    expect(() =>
      validate([reallocation()], {
        allocator: allocatorOf({
          configs: defaultConfigs,
          active: [{ vault: vaultB, adapter: adapterB }],
        }),
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });

  test("error: LeverageReallocationNoFlowError when the allocator cannot pull idle", () => {
    expect(() =>
      validate([reallocation()], {
        allocator: allocatorOf({
          configs: defaultConfigs,
          canPullFromIdle: false,
        }),
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });

  test("error: LeverageReallocationNoFlowError when the allocator cannot pull from the source market", () => {
    expect(() =>
      validate([fromMarket()], {
        allocator: allocatorOf({
          configs: [
            { vault: vaultA, adapter: adapterA },
            { vault: vaultA, adapter: sourceAdapter, params: sourceMarket },
          ],
        }),
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });

  test("error: LeverageReallocationNoFlowError when the source adapter is not active", () => {
    expect(() =>
      validate([fromMarket()], {
        allocator: allocatorOf({
          configs: defaultConfigs,
          active: [{ vault: vaultA, adapter: adapterA }],
        }),
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });

  test("error: LeverageReallocationNoFlowError when the source market's config names another adapter", () => {
    const allocator = allocatorOf({ configs: defaultConfigs });
    const sourceCapId = VaultV2MorphoMarketV1AdapterV2.adapterMarketCapId(
      sourceAdapter,
      sourceMarket,
    );
    const otherAdapter: LeverageAllocatorState = {
      ...allocator,
      marketPublicAllocatorConfigs: {
        ...allocator.marketPublicAllocatorConfigs,
        [vaultA]: {
          ...allocator.marketPublicAllocatorConfigs[vaultA],
          [sourceCapId]: {
            ...allocator.marketPublicAllocatorConfigs[vaultA]![sourceCapId]!,
            adapter: adapterB,
          },
        },
      },
    };

    expect(() => validate([fromMarket()], { allocator })).not.toThrow();
    expect(() => validate([fromMarket()], { allocator: otherAdapter })).toThrow(
      LeverageReallocationNoFlowError,
    );
  });

  test("error: ReallocationLoanTokenMismatchError when the source market has another loan token", () => {
    expect(() =>
      validate([
        fromMarket({
          sourceMarketParams: { ...sourceMarket, loanToken: address(0x98) },
        }),
      ]),
    ).toThrow(ReallocationLoanTokenMismatchError);
  });

  test("error: ReallocationWithdrawalOnTargetMarketError when the source is the action's market", () => {
    expect(() =>
      validate([fromMarket({ sourceMarketParams: marketParams })]),
    ).toThrow(ReallocationWithdrawalOnTargetMarketError);
  });

  test("behavior: total reallocated exactly equal to the borrow is accepted", () => {
    expect(() =>
      validate(
        [reallocation({ assets: 4_000n }), fromMarket({ assets: 6_000n })],
        { maxBorrowAssets: 10_000n },
      ),
    ).not.toThrow();
  });

  test("error: LeverageReallocationExceedsBorrowError one asset above the borrow", () => {
    expect(() =>
      validate(
        [reallocation({ assets: 4_000n }), fromMarket({ assets: 6_001n })],
        { maxBorrowAssets: 10_000n },
      ),
    ).toThrow(LeverageReallocationExceedsBorrowError);
  });

  test("error: LeverageReallocationExceedsBorrowError when the Lever borrows nothing", () => {
    expect(() =>
      validate([reallocation({ assets: 1n })], { maxBorrowAssets: 0n }),
    ).toThrow(LeverageReallocationExceedsBorrowError);
  });

  test("[S-20] behavior: penaltyAssets rounds up per entry, so Σceil can exceed ceilΣ", () => {
    const penalty = 5_000_000_000_000_000n;
    const reallocations = [
      { assets: 1n, penalty },
      { assets: 1n, penalty },
    ];

    expect(computeLeveragePenaltyAssets(reallocations)).toBe(2n);
    expect(ceilDiv(2n * penalty)).toBe(1n);
  });

  test.prop(
    [
      fc.array(
        fc.record({
          assets: fc.bigInt({ min: 1n, max: (1n << 128n) - 1n }),
          penalty: fc.bigInt({
            min: 0n,
            max: LEVERAGE_MAX_REALLOCATION_PENALTY,
          }),
        }),
        { maxLength: 8 },
      ),
    ],
    {
      numRuns: 1_000,
      examples: [
        [
          [
            { assets: 1n, penalty: 1n },
            { assets: 1n, penalty: 1n },
          ],
        ],
        [
          [
            { assets: 3n, penalty: WAD / 100n },
            { assets: 7n, penalty: WAD / 100n },
          ],
        ],
      ],
    },
  )(
    "[S-20] property: penaltyAssets equals the contract's Σ mulDivUp(assets, penalty, WAD)",
    (reallocations) => {
      const penaltyAssets = computeLeveragePenaltyAssets(reallocations);
      const perEntry = reallocations.reduce(
        (total, { assets, penalty }) => total + ceilDiv(assets * penalty),
        0n,
      );
      const roundedOnce = ceilDiv(
        reallocations.reduce(
          (total, { assets, penalty }) => total + assets * penalty,
          0n,
        ),
      );

      expect(penaltyAssets).toBe(perEntry);
      expect(penaltyAssets).toBeGreaterThanOrEqual(roundedOnce);
      expect(penaltyAssets - roundedOnce).toBeLessThan(
        BigInt(Math.max(reallocations.length, 1)),
      );
    },
  );
});

describe("leverage reallocation guard: repeated legs, shared markets and market params", () => {
  test("behavior: two legs from one vault and source pass the route check together past the cap, and both count towards the borrow", () => {
    const legs = [reallocation(), reallocation()];
    const allocator = allocatorOf({
      configs: [{ vault: vaultA, adapter: adapterA, absoluteCap: 1_500n }],
    });

    expect(() =>
      validate(legs, { allocator, maxBorrowAssets: 2_000n }),
    ).not.toThrow();
    expect(() =>
      validate(legs, { allocator, maxBorrowAssets: 1_999n }),
    ).toThrow(LeverageReallocationExceedsBorrowError);
  });

  test("behavior: two vaults reallocating into the Lever's market are summed against the borrow", () => {
    const legs = [
      reallocation({ assets: 4_000n }),
      reallocation({ vault: vaultB, adapter: adapterB, assets: 6_000n }),
    ];

    expect(() => validate(legs, { maxBorrowAssets: 10_000n })).not.toThrow();
    expect(() => validate(legs, { maxBorrowAssets: 9_999n })).toThrow(
      LeverageReallocationExceedsBorrowError,
    );
  });

  test.each(["0.86", 1.5, undefined])(
    "error: InvalidBigIntInputError, not a raw BigInt error, on the market lltv %s",
    (lltv) => {
      expect(() =>
        validate([reallocation()], {
          marketParams: {
            ...marketParams,
            lltv: lltv as unknown as bigint,
          },
        }),
      ).toThrow(
        expect.objectContaining({
          name: "InvalidBigIntInputError",
          field: "marketParams.lltv",
        }),
      );
    },
  );

  test.each(["0.86", 1.5, undefined])(
    "error: InvalidBigIntInputError on a valid Lever market whose reallocation's target lltv is %s",
    (lltv) => {
      expect(() =>
        validate([
          {
            ...reallocation(),
            marketParams: {
              ...marketParams,
              lltv: lltv as unknown as bigint,
            },
          },
        ]),
      ).toThrow(
        expect.objectContaining({
          constructor: InvalidBigIntInputError,
          field: "reallocation.marketParams.lltv",
        }),
      );
    },
  );

  test.each([
    { lltv: -1n, ErrorClass: NegativeInputError },
    { lltv: maxUint256 + 1n, ErrorClass: InputExceedsMaxError },
  ])(
    "error: $ErrorClass.name, not an untyped hashing error, on a reallocation target lltv of $lltv",
    ({ lltv, ErrorClass }) => {
      expect(() =>
        validate([
          {
            ...reallocation(),
            marketParams: { ...marketParams, lltv },
          },
        ]),
      ).toThrow(
        expect.objectContaining({
          constructor: ErrorClass,
          field: "reallocation.marketParams.lltv",
        }),
      );
    },
  );
});

describe("[MOR-898] leverage reallocation guard coverage edges", () => {
  test("error: LeverageReallocationNoFlowError when the allocator holds no adapter-market configuration for the vault", () => {
    expect(() =>
      validate([reallocation()], {
        allocator: allocatorOf({
          configs: [{ vault: vaultB, adapter: adapterB }],
          active: [
            { vault: vaultA, adapter: adapterA },
            { vault: vaultB, adapter: adapterB },
          ],
        }),
      }),
    ).toThrow(LeverageReallocationNoFlowError);
  });
});
