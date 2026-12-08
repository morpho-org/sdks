import type { Address, Hex } from "viem";
import { expectTypeOf } from "vitest";
import {
  BLUE_MARKET_OPERATION_TYPES,
  type BlueMarketOperationType,
  type BluePositionBounds,
  type CheckedOperationLimit,
  type FEELESS_INPUT_TYPES,
  type FeelessInputType,
  type InputOperationLimit,
  type MidnightAdapterBuyFundingWithdrawal,
  type MidnightDebtPositionBounds,
  type MidnightPositionBounds,
  type MidnightRedeemSubject,
  type MidnightRepayWithdrawCollateralSubject,
  type MidnightSellSubject,
  OPERATION_TYPES,
  type OperationLimit,
  type OperationType,
  type REALLOCATION_PENALTY_TYPES,
  type ReallocationPenaltyInputType,
  type SimulationInputLimits,
  type SimulationLimits,
  type SlippageLimits,
  type SlippageQuote,
  VAULT_OPERATION_TYPES,
  type VaultOperationType,
} from "./limits.js";
import type { SimulateInputParams, SimulateParams } from "./params.js";
import type { SimulationInputReport, SimulationReport } from "./result.js";
import { simulate } from "./simulate/simulate.js";
import type { SimulationClient } from "./types.js";

test("fee and penalty input arrays cover their public unions", () => {
  expectTypeOf<
    (typeof REALLOCATION_PENALTY_TYPES)[number]
  >().toEqualTypeOf<ReallocationPenaltyInputType>();
  expectTypeOf<
    (typeof FEELESS_INPUT_TYPES)[number]
  >().toEqualTypeOf<FeelessInputType>();
});

test("allocator rate caps are limited to Blue reallocation operations", () => {
  type WithCap<T> = T extends { readonly type: infer Type }
    ? T extends { readonly maxReallocationPenaltyBps?: infer Cap }
      ? number extends Cap
        ? Type
        : never
      : never
    : never;
  expectTypeOf<WithCap<OperationLimit>>().toEqualTypeOf<
    ReallocationPenaltyInputType | "blueRefinance"
  >();
  expectTypeOf<
    WithCap<InputOperationLimit>
  >().toEqualTypeOf<ReallocationPenaltyInputType>();
});

type MidnightSellLimit = Extract<
  OperationLimit,
  { type: "midnightTakeBorrow" | "midnightTakeWithdraw" }
>;
type MidnightRedeemLimit = Extract<OperationLimit, { type: "midnightRedeem" }>;
type MidnightAdapterSellLimit = Extract<
  OperationLimit,
  { type: "midnightAdapterSell" }
>;
type MidnightAdapterBuyLimit = Extract<
  OperationLimit,
  { type: "midnightAdapterBuy" }
>;
type MidnightRepayWithdrawCollateralLimit = Extract<
  OperationLimit,
  { type: "midnightRepayWithdrawCollateral" }
>;

describe("OPERATION_TYPES", () => {
  test("9.0 returns reports for both overloads and keeps limit readers", () => {
    expectTypeOf<
      Awaited<ReturnType<typeof simulate>>
    >().toEqualTypeOf<SimulationReport>();
    expectTypeOf<
      Parameters<typeof simulate>[1]
    >().toEqualTypeOf<SimulateParams>();
    expectTypeOf<
      SimulationLimits["operations"][number]
    >().toEqualTypeOf<OperationLimit>();
    expectTypeOf<
      CheckedOperationLimit["quote"]
    >().toEqualTypeOf<SlippageQuote>();
    const limits: SimulationLimits = { operations: [] };
    expect(
      limits.operations.map((operation) => operation.quote.assetsPaid),
    ).toEqual([]);
    const quoted = (client: SimulationClient, quoteLimits: SimulationLimits) =>
      simulate(client, { transactions: [], limits: quoteLimits });
    const inputs = (
      client: SimulationClient,
      inputLimits: SimulationInputLimits,
    ) => simulate(client, { transactions: [], limits: inputLimits });
    expectTypeOf<ReturnType<typeof quoted>>().toEqualTypeOf<
      Promise<SimulationReport>
    >();
    expectTypeOf<ReturnType<typeof inputs>>().toEqualTypeOf<
      Promise<SimulationInputReport>
    >();
    const quotedWrapper = (
      client: SimulationClient,
      params: SimulateParams,
    ): Promise<SimulationReport> => simulate(client, params);
    const inputWrapper = (
      client: SimulationClient,
      params: SimulateInputParams,
    ) => simulate(client, params);
    expectTypeOf<ReturnType<typeof quotedWrapper>>().toEqualTypeOf<
      Promise<SimulationReport>
    >();
    expectTypeOf<ReturnType<typeof inputWrapper>>().toEqualTypeOf<
      Promise<SimulationInputReport>
    >();
    expectTypeOf<
      Exclude<SimulateParams["limits"], "none">["operations"][number]["quote"]
    >().toEqualTypeOf<SlippageQuote>();
  });
  test("behavior: operation groups partition OPERATION_TYPES", () => {
    expectTypeOf<SlippageLimits["position"]>().toEqualTypeOf<
      BluePositionBounds | undefined
    >();
    expectTypeOf<MidnightRedeemSubject["marketId"]>().toEqualTypeOf<Hex>();
    expectTypeOf<MidnightRedeemLimit["position"]>().toEqualTypeOf<
      (BluePositionBounds & MidnightPositionBounds) | undefined
    >();
    expectTypeOf<
      MidnightRepayWithdrawCollateralSubject["marketId"]
    >().toEqualTypeOf<Hex>();
    expectTypeOf<
      MidnightRepayWithdrawCollateralLimit["marketId"]
    >().toEqualTypeOf<Hex>();
    expectTypeOf<
      MidnightRepayWithdrawCollateralLimit["position"]
    >().toEqualTypeOf<
      (BluePositionBounds & MidnightDebtPositionBounds) | undefined
    >();
    expectTypeOf<MidnightSellSubject["marketId"]>().toEqualTypeOf<Hex>();
    expectTypeOf<MidnightSellLimit["marketId"]>().toEqualTypeOf<Hex>();
    expectTypeOf<MidnightSellLimit["account"]>().toEqualTypeOf<undefined>();
    expectTypeOf<MidnightSellLimit["position"]>().toEqualTypeOf<undefined>();
    expectTypeOf<
      MidnightAdapterSellLimit["adapter"]
    >().toEqualTypeOf<Address>();
    expectTypeOf<MidnightAdapterSellLimit["marketId"]>().toEqualTypeOf<Hex>();
    expectTypeOf<MidnightAdapterBuyLimit["adapter"]>().toEqualTypeOf<Address>();
    expectTypeOf<MidnightAdapterBuyLimit["fundingWithdrawal"]>().toEqualTypeOf<
      MidnightAdapterBuyFundingWithdrawal | undefined
    >();
    expectTypeOf<
      MidnightAdapterSellLimit[
        | "account"
        | "receiver"
        | "assetPaid"
        | "assetReceived"
        | "sharePrice"
        | "position"]
    >().toEqualTypeOf<undefined>();
    expectTypeOf<
      MidnightRepayWithdrawCollateralLimit["account"]
    >().toEqualTypeOf<undefined>();
    expectTypeOf<
      MidnightRepayWithdrawCollateralLimit["assetPaid"]
    >().toEqualTypeOf<undefined>();
    expectTypeOf<
      MidnightRepayWithdrawCollateralLimit["assetReceived"]
    >().toEqualTypeOf<undefined>();
    expectTypeOf<OperationLimit["type"]>().toEqualTypeOf<
      | BlueMarketOperationType
      | VaultOperationType
      | "blueRefinance"
      | "vaultV1MigrateToV2"
      | "midnightSupplyCollateralBatch"
      | "midnightWithdrawCollateralBatch"
      | "midnightSupplyCollateral"
      | "midnightSupplyCollateralMakeBorrow"
      | "midnightSupplyBlueMakeLend"
      | "midnightRedeem"
      | "midnightTakeLend"
      | "midnightTakeBorrow"
      | "midnightTakeWithdraw"
      | "midnightAdapterSell"
      | "midnightAdapterBuy"
      | "midnightSupplyCollateralTakeBorrow"
      | "midnightRepayWithdrawCollateral"
      | "midnightTakeRepayWithdrawCollateral"
    >();
    expectTypeOf<
      | BlueMarketOperationType
      | VaultOperationType
      | "blueRefinance"
      | "vaultV1MigrateToV2"
      | "midnightSupplyCollateralBatch"
      | "midnightWithdrawCollateralBatch"
      | "midnightSupplyCollateral"
      | "midnightSupplyCollateralMakeBorrow"
      | "midnightSupplyBlueMakeLend"
      | "midnightRedeem"
      | "midnightTakeLend"
      | "midnightTakeBorrow"
      | "midnightTakeWithdraw"
      | "midnightAdapterSell"
      | "midnightAdapterBuy"
      | "midnightSupplyCollateralTakeBorrow"
      | "midnightRepayWithdrawCollateral"
      | "midnightTakeRepayWithdrawCollateral"
    >().toEqualTypeOf<OperationType>();
    expect(
      [
        ...BLUE_MARKET_OPERATION_TYPES,
        "blueRefinance",
        ...VAULT_OPERATION_TYPES,
        "vaultV1MigrateToV2",
        "midnightSupplyCollateral",
        "midnightSupplyCollateralBatch",
        "midnightWithdrawCollateralBatch",
        "midnightSupplyCollateralMakeBorrow",
        "midnightSupplyBlueMakeLend",
        "midnightRedeem",
        "midnightTakeLend",
        "midnightTakeBorrow",
        "midnightTakeWithdraw",
        "midnightAdapterSell",
        "midnightAdapterBuy",
        "midnightSupplyCollateralTakeBorrow",
        "midnightRepayWithdrawCollateral",
        "midnightTakeRepayWithdrawCollateral",
      ].sort(),
    ).toEqual([...OPERATION_TYPES].sort());
    expect([...OPERATION_TYPES]).toEqual([
      "blueSupply",
      "blueWithdraw",
      "blueSupplyCollateral",
      "blueBorrow",
      "blueSupplyCollateralBorrow",
      "blueRepay",
      "blueWithdrawCollateral",
      "blueRepayWithdrawCollateral",
      "blueRefinance",
      "vaultV1Deposit",
      "vaultV2Deposit",
      "vaultV1Withdraw",
      "vaultV2Withdraw",
      "vaultV1Redeem",
      "vaultV2Redeem",
      "vaultV2ForceWithdraw",
      "vaultV2ForceRedeem",
      "vaultV1InKindRedeem",
      "vaultV2InKindRedeem",
      "vaultV1MigrateToV2",
      "midnightSupplyCollateral",
      "midnightSupplyCollateralBatch",
      "midnightWithdrawCollateralBatch",
      "midnightSupplyCollateralMakeBorrow",
      "midnightSupplyBlueMakeLend",
      "midnightRedeem",
      "midnightTakeLend",
      "midnightTakeBorrow",
      "midnightTakeWithdraw",
      "midnightAdapterSell",
      "midnightAdapterBuy",
      "midnightSupplyCollateralTakeBorrow",
      "midnightRepayWithdrawCollateral",
      "midnightTakeRepayWithdrawCollateral",
    ]);
  });
});
