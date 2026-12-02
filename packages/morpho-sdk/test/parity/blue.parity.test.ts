import {
  AccrualPosition,
  Market,
  MarketParams,
  ORACLE_PRICE_SCALE,
} from "@morpho-org/blue-sdk";
import { blueAbi } from "@morpho-org/blue-sdk-viem";
import { getChainAddress } from "@morpho-org/morpho-ts";
import { createMockClient, mockRead } from "@morpho-org/test/mock";
import { type Address, type Client, type Hex, maxUint256 } from "viem";
import { mainnet } from "viem/chains";
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import {
  midnightBlueBuyCallbackAbi,
  midnightBlueBuyCallbackFactoryAbi,
} from "../../src/abis.js";
import { morphoViemExtension } from "../../src/client/index.js";
import type { BlueActions } from "../../src/entities/blue/blue.js";
import { MIN_DEAD_SHARES } from "../../src/helpers/index.js";
import {
  buildTransactions,
  getPendingSignatureRequests,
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
} from "../../src/transactionPlan/index.js";
import type { TransactionPlan } from "../../src/transactionPlan/types.js";
import {
  type ActionRequirement,
  isRequirementSignature,
  type RequirementSignature,
  type Transaction,
  type VaultV2BlueReallocation,
} from "../../src/types/index.js";
import {
  CbbtcUsdcBlue,
  WbtcUsdcSourceMarket,
  WethUsdsBlue,
  WstethWethBlue,
} from "../fixtures/blue.js";
import {
  KeyrockUsdcVaultV2,
  SkyMoneyUsdcRiskCapitalVaultV2,
} from "../fixtures/vaultV2.js";
import {
  type BluePrerequisite,
  type BlueSpentToken,
  blueRequirementLabel,
  mockBlueChain,
  signEntity,
  signPlan,
  summarizeBluePrerequisites,
  summarizeBlueRequirement,
  summarizeBlueTransaction,
} from "../helpers/parity.js";
import { signerAddress } from "../helpers/signer.js";

const now = 1_800_000_000n;
const deadline = now + 3_600n;
const referralRecipient: Address = "0x0000000000000000000000000000000000009999";
const referralBps = 25;

const destinationParams = new MarketParams({
  loanToken: CbbtcUsdcBlue.loanToken,
  collateralToken: CbbtcUsdcBlue.collateralToken,
  oracle: "0x0000000000000000000000000000000000000023",
  irm: CbbtcUsdcBlue.irm,
  lltv: CbbtcUsdcBlue.lltv,
});

const positionOf = (
  params: MarketParams,
  {
    supplyShares = 10n ** 21n,
    borrowShares = 10n ** 18n,
    collateral = 10n ** 24n,
  } = {},
) =>
  new AccrualPosition(
    { user: signerAddress, supplyShares, borrowShares, collateral },
    new Market({
      params,
      totalSupplyAssets: 10n ** 24n,
      totalSupplyShares: 10n ** 24n,
      totalBorrowAssets: 10n ** 24n / 2n,
      totalBorrowShares: 10n ** 24n / 2n,
      lastUpdate: now - 600n,
      fee: 0n,
      price: ORACLE_PRICE_SCALE,
      rateAtTarget: 3_170_979_198n,
      deadSupplyShares: MIN_DEAD_SHARES,
    }),
  );

const usdc = positionOf(CbbtcUsdcBlue);
const wethLoan = positionOf(WstethWethBlue);
const wethCollateral = positionOf(WethUsdsBlue);
const emptyDestination = positionOf(destinationParams, {
  supplyShares: 0n,
  borrowShares: 0n,
  collateral: 0n,
});

const reallocations: readonly VaultV2BlueReallocation[] = [
  {
    vault: KeyrockUsdcVaultV2.address,
    from: {
      type: "market",
      adapter: "0x0000000000000000000000000000000000001001",
      marketParams: WbtcUsdcSourceMarket,
    },
    to: { adapter: "0x0000000000000000000000000000000000001002" },
    assets: 10n ** 6n,
    penalty: 0n,
  },
  {
    vault: SkyMoneyUsdcRiskCapitalVaultV2.address,
    from: { type: "idle" },
    to: { adapter: "0x0000000000000000000000000000000000001003" },
    assets: 10n ** 6n,
    penalty: 10n ** 15n,
  },
];
const maxPenalty = 10n ** 15n;

interface Env {
  readonly allowance: bigint;
  readonly authorized: boolean;
  readonly supportSignature: boolean;
  readonly origin?: Hex;
}

const funded: Env = {
  allowance: maxUint256,
  authorized: true,
  supportSignature: false,
};
const unfunded: Env = {
  allowance: 0n,
  authorized: false,
  supportSignature: false,
};
const signing: Env = {
  allowance: 0n,
  authorized: false,
  supportSignature: true,
};

interface EntityOutput {
  readonly getRequirements: () => Promise<readonly ActionRequirement[]>;
  readonly buildTx: (
    signatures?: readonly RequirementSignature[],
  ) => Readonly<Transaction>;
}

const snapshots = (position: AccrualPosition) => ({
  marketId: position.market.id,
  marketData: { chainId: mainnet.id, market: position.market },
  positionData: { chainId: mainnet.id, position },
});

const planIntent = (env: Env, referral: boolean) => ({
  chainId: mainnet.id,
  account: signerAddress,
  now,
  expiresAt: Number(deadline),
  supportSignature: env.supportSignature,
  deployless: false,
  ...(referral && {
    referralFee: { bps: referralBps, recipient: referralRecipient },
  }),
  ...(env.origin && { calldataOrigin: env.origin }),
});

const entityIntent = (referral: boolean) => ({
  userAddress: signerAddress,
  now,
  deadline,
  ...(referral && {
    referralFeePct: BigInt(referralBps) * 10n ** 14n,
    referralFeeRecipient: referralRecipient,
  }),
});

type PlanIntent = ReturnType<typeof planIntent>;
type EntityIntent = ReturnType<typeof entityIntent>;

interface Variant {
  readonly name: string;
  readonly env: Env;
  readonly expected: readonly BluePrerequisite[];
  readonly position?: AccrualPosition;
  readonly referral?: boolean;
}

interface Case extends Variant {
  readonly position: AccrualPosition;
  readonly spent: readonly BlueSpentToken[];
  readonly plan: (
    client: Client,
    intent: PlanIntent,
  ) => Promise<TransactionPlan>;
  readonly entity: (blue: BlueActions, intent: EntityIntent) => EntityOutput;
}

type Repay =
  | { readonly type: "assets" | "shares"; readonly amount: bigint }
  | { readonly type: "full" }
  | { readonly type: "none" };

const planRepay = (mode: Repay) => {
  switch (mode.type) {
    case "assets":
      return { repayAssets: mode.amount };
    case "shares":
      return { repayShares: mode.amount };
    case "full":
      return { repayShares: maxUint256 };
    case "none":
      return { repayAssets: 0n };
  }
};

const entityRepay = (mode: Exclude<Repay, { type: "none" }>) =>
  mode.type === "assets"
    ? { repayAssets: mode.amount }
    : { repayShares: mode.type === "full" ? maxUint256 : mode.amount };

function entityFor({
  position,
  env,
  spent,
}: Pick<Case, "position" | "env" | "spent">) {
  return mockBlueChain(position.market.params, { ...env, spent })
    .client.extend(
      morphoViemExtension({
        supportSignature: env.supportSignature,
        supportDeployless: false,
        ...(env.origin && { metadata: { origin: env.origin } }),
      }),
    )
    .morpho.blue(position.market.params, mainnet.id);
}

const callbackAddress: Address = "0x00000000000000000000000000000000000000C1";

function mockCallbackChain() {
  const handle = createMockClient(mainnet);
  mockRead(handle, {
    address: getChainAddress(mainnet.id, "midnightBlueBuyCallbackFactory"),
    abi: midnightBlueBuyCallbackFactoryAbi,
    functionName: "isBlueBuyCallback",
    result: true,
  });
  mockRead(handle, {
    address: callbackAddress,
    abi: midnightBlueBuyCallbackAbi,
    functionName: "OWNER",
    result: signerAddress,
  });
  mockRead(handle, {
    address: getChainAddress(mainnet.id, "blue"),
    abi: blueAbi,
    functionName: "isAuthorized",
    result: true,
  });
  return handle;
}

async function prepareBoth({
  position,
  spent,
  env,
  referral = false,
  plan,
  entity,
}: Case) {
  const prepared = await plan(
    mockBlueChain(position.market.params, { ...env, spent }).client,
    planIntent(env, referral),
  );
  const output = entity(
    entityFor({ position, env, spent }),
    entityIntent(referral),
  );
  return { prepared, output, requirements: await output.getRequirements() };
}

async function expectCalldataParity(testCase: Case) {
  const { prepared, output, requirements } = await prepareBoth(testCase);
  expect(requirements.map(blueRequirementLabel)).toEqual(testCase.expected);
  const signatures = await signEntity(requirements);
  const planTransaction = buildTransactions(await signPlan(prepared)).at(-1);
  assert(planTransaction);
  expect(summarizeBlueTransaction(planTransaction)).toEqual(
    summarizeBlueTransaction(output.buildTx(signatures)),
  );
}

async function expectRequirementsParity(testCase: Case) {
  const { prepared, requirements } = await prepareBoth(testCase);
  expect(requirements.map(blueRequirementLabel)).toEqual(testCase.expected);
  expect(summarizeBluePrerequisites(prepared)).toEqual(
    requirements.map(summarizeBlueRequirement),
  );
  expect(
    getPendingSignatureRequests(prepared).map(({ typedData }) => typedData),
  ).toEqual(
    requirements
      .filter(isRequirementSignature)
      .map(({ action }) => action.typedData),
  );
}

const supply = ({
  native = false,
  ...variant
}: Variant & { readonly native?: boolean }): Case => {
  const position = variant.position ?? usdc;
  const assets = 10n ** 18n;
  return {
    ...variant,
    name: `supply: ${variant.name}`,
    position,
    spent: ["loanToken"],
    plan: (client, intent) =>
      prepareBlueSupply(client, {
        ...intent,
        ...snapshots(position),
        assets,
        ...(native && { funding: { type: "native" } }),
      }),
    entity: (blue, intent) =>
      blue.supply({
        ...intent,
        marketData: position.market,
        assets,
        ...(native && { nativeAmount: assets }),
      }),
  };
};

const withdraw = ({
  shares = false,
  reallocate = false,
  ...variant
}: Variant & {
  readonly shares?: boolean;
  readonly reallocate?: boolean;
}): Case => {
  const position = variant.position ?? usdc;
  const amount = shares ? { shares: 10n ** 18n } : { assets: 10n ** 18n };
  const shared = reallocate ? { reallocations, maxPenalty } : {};
  return {
    ...variant,
    name: `withdraw: ${variant.name}`,
    position,
    spent: [],
    plan: (client, intent) =>
      prepareBlueWithdraw(client, {
        ...intent,
        ...snapshots(position),
        ...amount,
        ...shared,
      }),
    entity: (blue, intent) =>
      blue.withdraw({
        ...intent,
        positionData: position,
        ...amount,
        ...shared,
      }),
  };
};

const supplyCollateral = ({
  native = false,
  ...variant
}: Variant & { readonly native?: boolean }): Case => {
  const position = variant.position ?? usdc;
  const collateralAssets = 10n ** 18n;
  return {
    ...variant,
    name: `supplyCollateral: ${variant.name}`,
    position,
    spent: ["collateralToken"],
    plan: (client, intent) =>
      prepareBlueSupplyCollateral(client, {
        ...intent,
        ...snapshots(position),
        collateralAssets,
        ...(native && { funding: { type: "native" } }),
      }),
    entity: (blue, intent) =>
      blue.supplyCollateral({
        ...intent,
        collateralAssets,
        ...(native && { nativeAmount: collateralAssets }),
      }),
  };
};

const withdrawCollateral = (variant: Variant): Case => {
  const position = variant.position ?? usdc;
  const collateralAssets = 10n ** 18n;
  return {
    ...variant,
    name: `withdrawCollateral: ${variant.name}`,
    position,
    spent: [],
    plan: (client, intent) =>
      prepareBlueWithdrawCollateral(client, {
        ...intent,
        ...snapshots(position),
        collateralAssets,
      }),
    entity: (blue, intent) =>
      blue.withdrawCollateral({
        ...intent,
        positionData: position,
        collateralAssets,
      }),
  };
};

const borrow = ({
  reallocate = false,
  ...variant
}: Variant & { readonly reallocate?: boolean }): Case => {
  const position = variant.position ?? usdc;
  const borrowAssets = 10n ** 18n;
  const shared = reallocate ? { reallocations, maxPenalty } : {};
  return {
    ...variant,
    name: `borrow: ${variant.name}`,
    position,
    spent: [],
    plan: (client, intent) =>
      prepareBlueBorrow(client, {
        ...intent,
        ...snapshots(position),
        borrowAssets,
        ...shared,
      }),
    entity: (blue, intent) =>
      blue.borrow({
        ...intent,
        positionData: position,
        borrowAssets,
        ...shared,
      }),
  };
};

const repay = ({
  mode,
  native = false,
  ...variant
}: Variant & {
  readonly mode: Exclude<Repay, { type: "none" }>;
  readonly native?: boolean;
}): Case => {
  const position = variant.position ?? usdc;
  return {
    ...variant,
    name: `repay: ${variant.name}`,
    position,
    spent: ["loanToken"],
    plan: (client, intent) =>
      prepareBlueRepay(client, {
        ...intent,
        ...snapshots(position),
        mode,
        ...(native && { funding: { type: "native" } }),
      }),
    entity: (blue, intent) =>
      blue.repay({
        ...intent,
        positionData: position,
        ...entityRepay(mode),
        ...(native && mode.type === "assets" && { nativeAmount: mode.amount }),
      }),
  };
};

const repayWithdrawCollateral = ({
  repay: repayAmount,
  collateralAssets = 10n ** 18n,
  native = false,
  ...variant
}: Variant & {
  readonly repay: Repay;
  readonly collateralAssets?: bigint;
  readonly native?: boolean;
}): Case => {
  const position = variant.position ?? usdc;
  return {
    ...variant,
    name: `repayWithdrawCollateral: ${variant.name}`,
    position,
    spent: repayAmount.type === "none" ? [] : ["loanToken"],
    plan: (client, intent) =>
      prepareBlueRepayWithdrawCollateral(client, {
        ...intent,
        ...snapshots(position),
        ...planRepay(repayAmount),
        collateralAssets,
        ...(native && { funding: { type: "native" } }),
      }),
    entity: (blue, intent) =>
      blue.repayWithdrawCollateral({
        ...intent,
        positionData: position,
        collateralAssets,
        ...(repayAmount.type === "none" ? {} : entityRepay(repayAmount)),
        ...(native &&
          repayAmount.type === "assets" && {
            nativeAmount: repayAmount.amount,
          }),
      }),
  };
};

const supplyCollateralBorrow = ({
  collateralAssets = 10n ** 18n,
  borrowAssets = 10n ** 18n,
  native = false,
  reallocate = false,
  ...variant
}: Variant & {
  readonly collateralAssets?: bigint;
  readonly borrowAssets?: bigint;
  readonly native?: boolean;
  readonly reallocate?: boolean;
}): Case => {
  const position = variant.position ?? usdc;
  const shared = reallocate ? { reallocations, maxPenalty } : {};
  return {
    ...variant,
    name: `supplyCollateralBorrow: ${variant.name}`,
    position,
    spent: collateralAssets === 0n ? [] : ["collateralToken"],
    plan: (client, intent) =>
      prepareBlueSupplyCollateralBorrow(client, {
        ...intent,
        ...snapshots(position),
        collateralAssets,
        borrowAssets,
        ...shared,
        ...(native && { funding: { type: "native" } }),
      }),
    entity: (blue, intent) =>
      blue.supplyCollateralBorrow({
        ...intent,
        positionData: position,
        collateralAssets,
        borrowAssets,
        ...shared,
        ...(native && { nativeAmount: collateralAssets }),
      }),
  };
};

const refinance = ({
  reallocate = false,
  ...variant
}: Variant & { readonly reallocate?: boolean }): Case => {
  const position = variant.position ?? usdc;
  const shared = reallocate ? { reallocations, maxPenalty } : {};
  return {
    ...variant,
    name: `refinance: ${variant.name}`,
    position,
    spent: [],
    plan: (client, { deployless: _deployless, ...intent }) =>
      prepareBlueRefinance(client, {
        ...intent,
        source: snapshots(position),
        destination: snapshots(emptyDestination),
        ...shared,
      }),
    entity: (blue, intent) =>
      blue.refinance({
        ...intent,
        positionData: position,
        destination: {
          marketParams: destinationParams,
          positionData: emptyDestination,
        },
        ...shared,
      }),
  };
};

const cases: readonly Case[] = [
  supply({ name: "existing allowance", env: funded, expected: [] }),
  supply({ name: "approval", env: unfunded, expected: ["approve"] }),
  supply({ name: "permit", env: signing, expected: ["permit"] }),
  supply({
    name: "referral fee",
    env: unfunded,
    referral: true,
    expected: ["approve"],
  }),
  supply({
    name: "calldata origin, approval",
    env: { ...unfunded, origin: "0xcafe" },
    expected: ["approve"],
  }),
  supply({
    name: "native wNative loan",
    env: unfunded,
    position: wethLoan,
    native: true,
    expected: [],
  }),
  withdraw({ name: "assets, authorized", env: funded, expected: [] }),
  withdraw({
    name: "shares, authorization transaction",
    env: unfunded,
    shares: true,
    expected: ["setAuthorization"],
  }),
  withdraw({
    name: "authorization signature",
    env: signing,
    expected: ["authorization"],
  }),
  withdraw({
    name: "referral fee",
    env: unfunded,
    referral: true,
    expected: ["setAuthorization"],
  }),
  withdraw({
    name: "reallocations",
    env: funded,
    reallocate: true,
    expected: [],
  }),
  supplyCollateral({ name: "existing allowance", env: funded, expected: [] }),
  supplyCollateral({ name: "approval", env: unfunded, expected: ["approve"] }),
  supplyCollateral({ name: "permit", env: signing, expected: ["permit"] }),
  supplyCollateral({
    name: "referral fee",
    env: unfunded,
    referral: true,
    expected: ["approve"],
  }),
  supplyCollateral({
    name: "native wNative collateral",
    env: unfunded,
    position: wethCollateral,
    native: true,
    expected: [],
  }),
  withdrawCollateral({ name: "authorized", env: funded, expected: [] }),
  withdrawCollateral({
    name: "authorization transaction",
    env: unfunded,
    expected: ["setAuthorization"],
  }),
  withdrawCollateral({
    name: "authorization signature",
    env: signing,
    expected: ["authorization"],
  }),
  withdrawCollateral({
    name: "referral fee",
    env: unfunded,
    referral: true,
    expected: ["setAuthorization"],
  }),
  borrow({ name: "authorized", env: funded, expected: [] }),
  borrow({
    name: "authorization transaction",
    env: unfunded,
    expected: ["setAuthorization"],
  }),
  borrow({
    name: "authorization signature",
    env: signing,
    expected: ["authorization"],
  }),
  borrow({
    name: "referral fee",
    env: unfunded,
    referral: true,
    expected: ["setAuthorization"],
  }),
  borrow({
    name: "calldata origin, authorization transaction",
    env: { ...unfunded, origin: "0xcafe" },
    expected: ["setAuthorization"],
  }),
  borrow({
    name: "reallocations",
    env: funded,
    reallocate: true,
    expected: [],
  }),
  repay({
    name: "assets, approval",
    env: unfunded,
    mode: { type: "assets", amount: 10n ** 17n },
    expected: ["approve"],
  }),
  repay({
    name: "assets, existing allowance",
    env: funded,
    mode: { type: "assets", amount: 10n ** 17n },
    expected: [],
  }),
  repay({
    name: "shares, permit",
    env: signing,
    mode: { type: "shares", amount: 10n ** 17n },
    expected: ["permit"],
  }),
  repay({
    name: "full, approval",
    env: unfunded,
    mode: { type: "full" },
    expected: ["approve"],
  }),
  repay({
    name: "full, permit",
    env: signing,
    mode: { type: "full" },
    expected: ["permit"],
  }),
  repay({
    name: "referral fee",
    env: unfunded,
    referral: true,
    mode: { type: "assets", amount: 10n ** 17n },
    expected: ["approve"],
  }),
  repay({
    name: "native wNative loan",
    env: unfunded,
    position: wethLoan,
    native: true,
    mode: { type: "assets", amount: 10n ** 17n },
    expected: [],
  }),
  repayWithdrawCollateral({
    name: "assets, approval and authorization transaction",
    env: unfunded,
    repay: { type: "assets", amount: 10n ** 17n },
    expected: ["approve", "setAuthorization"],
  }),
  repayWithdrawCollateral({
    name: "shares, permit and authorization signature",
    env: signing,
    repay: { type: "shares", amount: 10n ** 17n },
    expected: ["permit", "authorization"],
  }),
  repayWithdrawCollateral({
    name: "full, existing allowance and authorization",
    env: funded,
    repay: { type: "full" },
    expected: [],
  }),
  repayWithdrawCollateral({
    name: "full, permit and authorization signature",
    env: signing,
    repay: { type: "full" },
    expected: ["permit", "authorization"],
  }),
  repayWithdrawCollateral({
    name: "collateral only",
    env: unfunded,
    repay: { type: "none" },
    expected: ["setAuthorization"],
  }),
  repayWithdrawCollateral({
    name: "repay only",
    env: unfunded,
    repay: { type: "assets", amount: 10n ** 17n },
    collateralAssets: 0n,
    expected: ["approve"],
  }),
  repayWithdrawCollateral({
    name: "referral fee",
    env: unfunded,
    referral: true,
    repay: { type: "assets", amount: 10n ** 17n },
    expected: ["approve", "setAuthorization"],
  }),
  repayWithdrawCollateral({
    name: "native wNative loan",
    env: unfunded,
    position: wethLoan,
    native: true,
    repay: { type: "assets", amount: 10n ** 17n },
    expected: ["setAuthorization"],
  }),
  supplyCollateralBorrow({
    name: "approval and authorization transaction",
    env: unfunded,
    expected: ["approve", "setAuthorization"],
  }),
  supplyCollateralBorrow({
    name: "permit and authorization signature",
    env: signing,
    expected: ["permit", "authorization"],
  }),
  supplyCollateralBorrow({
    name: "existing allowance and authorization",
    env: funded,
    expected: [],
  }),
  supplyCollateralBorrow({
    name: "collateral only",
    env: unfunded,
    borrowAssets: 0n,
    expected: ["approve"],
  }),
  supplyCollateralBorrow({
    name: "borrow only",
    env: unfunded,
    collateralAssets: 0n,
    expected: ["setAuthorization"],
  }),
  supplyCollateralBorrow({
    name: "referral fee",
    env: unfunded,
    referral: true,
    expected: ["approve", "setAuthorization"],
  }),
  supplyCollateralBorrow({
    name: "reallocations",
    env: funded,
    reallocate: true,
    expected: [],
  }),
  supplyCollateralBorrow({
    name: "native wNative collateral",
    env: unfunded,
    position: wethCollateral,
    native: true,
    expected: ["setAuthorization"],
  }),
  refinance({ name: "authorized", env: funded, expected: [] }),
  refinance({
    name: "authorization transaction",
    env: unfunded,
    expected: ["setAuthorization"],
  }),
  refinance({
    name: "authorization signature",
    env: signing,
    expected: ["authorization"],
  }),
  refinance({
    name: "referral fee",
    env: unfunded,
    referral: true,
    expected: ["setAuthorization"],
  }),
  refinance({
    name: "reallocations",
    env: funded,
    reallocate: true,
    expected: [],
  }),
];

const tokenPrerequisite = (env: Env): BluePrerequisite =>
  env.supportSignature ? "permit" : "approve";
const morphoPrerequisite = (env: Env): BluePrerequisite =>
  env.supportSignature ? "authorization" : "setAuthorization";

const compositions = [
  ...[unfunded, signing].map((env) => ({
    name: `supplyCollateralBorrow as supplyCollateral then borrow, ${env.supportSignature ? "signatures" : "transactions"}`,
    combined: supplyCollateralBorrow({
      name: "combined",
      env,
      expected: [tokenPrerequisite(env), morphoPrerequisite(env)],
    }),
    parts: [
      supplyCollateral({
        name: "part",
        env,
        expected: [tokenPrerequisite(env)],
      }),
      borrow({ name: "part", env, expected: [morphoPrerequisite(env)] }),
    ],
  })),
  ...[unfunded, signing].flatMap((env) =>
    ([{ type: "assets", amount: 10n ** 17n }, { type: "full" }] as const).map(
      (mode) => ({
        name: `repayWithdrawCollateral as repay then withdrawCollateral, ${mode.type}, ${env.supportSignature ? "signatures" : "transactions"}`,
        combined: repayWithdrawCollateral({
          name: "combined",
          env,
          repay: mode,
          expected: [tokenPrerequisite(env), morphoPrerequisite(env)],
        }),
        parts: [
          repay({
            name: "part",
            env,
            mode,
            expected: [tokenPrerequisite(env)],
          }),
          withdrawCollateral({
            name: "part",
            env,
            expected: [morphoPrerequisite(env)],
          }),
        ],
      }),
    ),
  ),
];

async function entityRequirements({
  position,
  spent,
  env,
  referral,
  entity,
}: Case) {
  return entity(
    entityFor({ position, env, spent }),
    entityIntent(referral ?? false),
  ).getRequirements();
}

describe.sequential("Blue TransactionPlan and entity parity", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Number(now) * 1_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each(cases)("calldata: $name", expectCalldataParity);

  test.each(cases)("requirements: $name", expectRequirementsParity);

  test("calldata and requirements: withdrawBuyCallback", async () => {
    const position = new AccrualPosition(
      {
        user: callbackAddress,
        supplyShares: usdc.market.totalSupplyShares / 1_000n,
        borrowShares: 0n,
        collateral: 0n,
      },
      usdc.market,
    );
    const plan = await prepareBlueWithdrawBuyCallback(
      mockCallbackChain().client,
      {
        chainId: mainnet.id,
        account: signerAddress,
        callbackAddress,
        now,
        expiresAt: Number(deadline),
        ...snapshots(position),
      },
    );
    const output = mockCallbackChain()
      .client.extend(
        morphoViemExtension({
          supportSignature: false,
          supportDeployless: false,
        }),
      )
      .morpho.blue(position.market.params, mainnet.id)
      .withdrawBuyCallback({
        userAddress: signerAddress,
        callbackAddress,
        positionData: position,
        now,
      });
    expect(await output.getRequirements()).toEqual([]);
    expect(plan.signatureRequests).toEqual([]);
    expect(buildTransactions(plan).map(summarizeBlueTransaction)).toEqual([
      summarizeBlueTransaction(output.buildTx()),
    ]);
  });

  test.each(compositions)(
    "requirements: $name",
    async ({ combined, parts }) => {
      const { prepared } = await prepareBoth(combined);
      const perPart = await Promise.all(parts.map(entityRequirements));
      perPart.forEach((partRequirements, index) => {
        expect(partRequirements.map(blueRequirementLabel)).toEqual(
          parts[index]?.expected,
        );
      });
      const requirements = perPart.flat();
      expect(requirements.map(blueRequirementLabel)).toEqual(combined.expected);
      expect(summarizeBluePrerequisites(prepared)).toEqual(
        requirements.map(summarizeBlueRequirement),
      );
    },
  );
});
