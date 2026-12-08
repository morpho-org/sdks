import { addressesRegistry, MathLib } from "@morpho-org/blue-sdk";
import { Time } from "@morpho-org/morpho-ts";
import { type Address, type Hex, maxUint256, zeroAddress } from "viem";
import { mainnet } from "viem/chains";
import { MAX_SLIPPAGE_TOLERANCE } from "../../../src/helpers/constant.js";
import {
  AdapterNotPartOfVaultError,
  ChainIdMismatchError,
  EmptyDeallocationsError,
  EmptyMarketParamsListError,
  ExcessiveSlippageToleranceError,
  ExpiredDeadlineError,
  InKindRedeemCoverageError,
  InKindRedeemMarketNotInAdapterError,
  InKindRedeemZeroDeallocationError,
  InputExceedsMaxError,
  InsufficientBlueBalanceForInKindRedeemError,
  MidnightReferralFeePctExceededError,
  NativeAmountOnNonWNativeVaultError,
  NegativeInputError,
  NonPositiveInputError,
  ReferralFeePctExceededError,
  ReferralFeeRecipientMissingError,
  VaultV2ForceWithdrawFeeSharesExceedBurnError,
  VaultV2ForceWithdrawZeroWithdrawalError,
  VaultV2SingleAdapterRequiredError,
  VaultV2UndecodableLiquidityDataError,
  VaultV2UnsupportedExitAdapterError,
  VaultV2UnsupportedLiquidityAdapterError,
} from "../../../src/types/index.js";
import {
  IN_KIND_ADAPTER,
  IN_KIND_FOREIGN_ADAPTER,
} from "../../fixtures/inKindRedeem.js";
import { signerAddress } from "../../helpers/signer.js";
import {
  type DepositCase,
  FOREIGN_ADDRESS,
  type InKindRedeemCase,
  type MarketTag,
  NOW,
  REFERRAL_RECIPIENT,
  type RedeemCase,
  type Rejection,
  tokenRequirementDepositCases,
  type VaultCase,
  type VaultV2Fixture,
  type WithdrawCase,
  WRONG_CHAIN_ID,
} from "./vault.js";

const { usdt, wNative } = addressesRegistry[mainnet.id];
const referralFee = (bps: number) => ({ bps, recipient: REFERRAL_RECIPIENT });
const TWO_PERCENT = 20_000_000_000_000_000n;

/** A Vault V2 force-withdraw case; `assets` defaults to 51 and `vault` to a 2% penalty. */
export interface ForceWithdrawCase extends VaultCase {
  readonly assets?: bigint;
  readonly vault?: VaultV2Fixture;
  readonly adapter?: Address;
  readonly slippageTolerance?: bigint;
  /** Seconds the vault snapshot predates `NOW`. */
  readonly vaultAge?: bigint;
}

/** A Vault V2 force-redeem case; `shares` defaults to 100. */
export interface ForceRedeemCase {
  readonly name: string;
  readonly shares?: bigint;
  readonly deallocations: readonly {
    readonly assets: bigint;
    readonly market?: MarketTag;
  }[];
  readonly calldataOrigin?: Hex;
  readonly chainId?: number;
}

export const vaultV2DepositCases: readonly DepositCase<VaultV2Fixture>[] = [
  { name: "allowance sufficient", spending: "sufficient" },
  { name: "approval needed", spending: "approval" },
  { name: "ERC-2612 permit", spending: "permit" },
  { name: "referral fee", referralFee: referralFee(250) },
  {
    name: "referral fee, non-round share price",
    referralFee: referralFee(250),
    assets: 10n ** 18n,
    vault: { totalSupply: 733n },
  },
  {
    name: "explicit slippage tolerance",
    slippageTolerance: 23_000_000_000_000_000n,
  },
  { name: "calldata origin", spending: "permit", calldataOrigin: "0xcafe" },
  { name: "calldata origin, approval needed", calldataOrigin: "0xcafe" },
  {
    name: "calldata origin at the entity's 4-byte limit",
    spending: "permit",
    calldataOrigin: "0xdeadbeef",
  },
  {
    name: "USDT allowance reset",
    asset: usdt,
    allowance: 1n,
    expected: ["approval", "approval"],
  },
  {
    name: "USDT allowance reset, calldata origin",
    asset: usdt,
    allowance: 1n,
    calldataOrigin: "0xcafe",
    expected: ["approval", "approval"],
  },
  { name: "native funding", native: true, asset: wNative, expected: [] },
  // vaultV2.inputValidation.test.ts: behavior: deposit builds from a vault snapshot with no dead shares
  {
    name: "vault without dead shares",
    assets: 100n,
    vault: { deadShares: 0n },
  },
  // vaultV2.deadline.test.ts: behavior: deposit forecasts share price through a deadline beyond two hours
  {
    name: "deadline beyond two hours",
    assets: 100n,
    deadline: NOW + 10_800n,
    forecastsDeadline: true,
  },
  // vaultV2.deadline.test.ts: explicit reference time ignores a device skew of %s seconds
  { name: "default deadline", deadline: "default" },
  // src/actions/vaultV2/deposit.test.ts: test.each([0n, MathLib.WAD / 10n, MathLib.WAD / 10n + 1n])
  { name: "maximum referral fee", referralFee: referralFee(1_000) },
  ...tokenRequirementDepositCases,
];

export const vaultV2DepositRejections: readonly Rejection<
  DepositCase<VaultV2Fixture>
>[] = [
  // vaultV2.inputValidation.test.ts: error: NonPositiveInputError for zero total assets
  {
    name: "zero assets",
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    assets: 0n,
  },
  // vaultV2.inputValidation.test.ts: error: InputExceedsMaxError before preparing requirements for oversized %s
  {
    name: "assets above uint256",
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    assets: maxUint256 + 1n,
  },
  // vaultV2.inputValidation.test.ts: error: InputExceedsMaxError before preparing requirements for oversized %s
  {
    name: "native assets above uint256",
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    native: true,
    asset: wNative,
    assets: maxUint256 + 1n,
  },
  // vaultV2.inputValidation.test.ts: error: NativeAmountOnNonWNativeVaultError for a non-WETH vault before any RPC read
  {
    name: "native funding into a non-wNative vault",
    errors: {
      entity: NativeAmountOnNonWNativeVaultError,
      plan: NativeAmountOnNonWNativeVaultError,
    },
    native: true,
    assets: 1n,
  },
  // vaultV2.inputValidation.test.ts: error: $error.name for $label before any RPC read (negative slippage, withdraw table)
  {
    name: "negative slippage tolerance",
    errors: { entity: NegativeInputError, plan: NegativeInputError },
    slippageTolerance: -1n,
  },
  // vaultV2.inputValidation.test.ts: error: $error.name for $label before any RPC read (excessive slippage, withdraw table)
  {
    name: "slippage tolerance above the maximum",
    errors: {
      entity: ExcessiveSlippageToleranceError,
      plan: ExcessiveSlippageToleranceError,
    },
    slippageTolerance: MAX_SLIPPAGE_TOLERANCE + 1n,
  },
  // vaultV2.inputValidation.test.ts: error: $error.name for $label before any RPC read (past deadline, withdraw table)
  {
    name: "past deadline",
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    deadline: NOW - 1n,
  },
  // src/actions/vaultV2/deposit.test.ts: test.each([0n, MathLib.WAD / 10n, MathLib.WAD / 10n + 1n])
  {
    name: "referral fee above the maximum",
    errors: {
      entity: MidnightReferralFeePctExceededError,
      plan: InputExceedsMaxError,
    },
    referralFee: referralFee(1_001),
  },
  // src/actions/vaultV2/deposit.test.ts: error: ReferralFeeRecipientMissingError
  {
    name: "referral fee without a recipient",
    errors: {
      entity: ReferralFeeRecipientMissingError,
      plan: ReferralFeeRecipientMissingError,
    },
    referralFee: { bps: 1, recipient: zeroAddress },
  },
  // vaultV2.test.ts: deposit throws ChainIdMismatchError when client chain differs
  {
    name: "client on another chain",
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    chainId: WRONG_CHAIN_ID,
  },
];

export const vaultV2WithdrawCases: readonly WithdrawCase<VaultV2Fixture>[] = [
  { name: "share allowance sufficient", spending: "sufficient" },
  { name: "share approval needed", spending: "approval" },
  { name: "share permit", spending: "permit" },
  { name: "referral fee", referralFee: referralFee(250) },
  { name: "calldata origin, share approval needed", calldataOrigin: "0xcafe" },
  // vaultV2.requirements.test.ts: behavior: accepts exactly the computed minimum share allowance
  { name: "allowance exactly the minimum", allowance: "minimum", expected: [] },
  // vaultV2.requirements.test.ts: behavior: accepts exactly the computed minimum share allowance
  { name: "allowance one below the minimum", allowance: "belowMinimum" },
  // vaultV2.requirements.test.ts: behavior: reuses a large leftover allowance
  { name: "large leftover allowance", allowance: 1_000n, expected: [] },
  // vaultV2.inputValidation.test.ts: behavior: accepts uint256 and slippage boundaries without RPC reads
  { name: "uint256 assets", assets: maxUint256 },
];

export const vaultV2WithdrawRejections: readonly Rejection<
  WithdrawCase<VaultV2Fixture>
>[] = [
  // vaultV2.inputValidation.test.ts: error: $error.name for $label before any RPC read (zero amount)
  {
    name: "zero assets",
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    assets: 0n,
  },
  // vaultV2.inputValidation.test.ts: error: $error.name for $label before any RPC read (negative amount)
  {
    name: "negative assets",
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    assets: -1n,
  },
  // vaultV2.inputValidation.test.ts: error: $error.name for $label before any RPC read (oversized amount)
  {
    name: "assets above uint256",
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    assets: maxUint256 + 1n,
  },
  // vaultV2.inputValidation.test.ts: error: $error.name for $label before any RPC read (deadline at creation)
  {
    name: "deadline at creation",
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    deadline: NOW,
  },
  // vaultV2.inputValidation.test.ts: error: $error.name for $label before any RPC read (past deadline)
  {
    name: "past deadline",
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    deadline: NOW - 1n,
  },
  // vaultV2.test.ts: withdraw, redeem, forceWithdraw, and forceRedeem throw ChainIdMismatchError when client chain differs
  {
    name: "client on another chain",
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    chainId: WRONG_CHAIN_ID,
  },
];

export const vaultV2RedeemCases: readonly RedeemCase<VaultV2Fixture>[] = [
  { name: "share allowance sufficient", spending: "sufficient" },
  { name: "share approval needed", spending: "approval" },
  { name: "share permit", spending: "permit" },
  { name: "referral fee", referralFee: referralFee(250) },
  // getVaultBundlesSharesRequirements.test.ts: default: no requirement when the allowance meets the required amount
  { name: "allowance exactly the shares", allowance: "minimum", expected: [] },
  // getVaultBundlesSharesRequirements.test.ts: behavior: requests an unlimited approval when the allowance is below the cap
  { name: "allowance one below the shares", allowance: "belowMinimum" },
  // getVaultBundlesSharesRequirements.test.ts: behavior: accepts a larger allowance even with signature support
  {
    name: "allowance above the shares, permits enabled",
    spending: "permit",
    allowance: 101n,
    expected: [],
  },
  // vaultV2.deadline.test.ts: explicit reference time ignores a device skew of %s seconds
  { name: "explicit deadline", deadline: NOW + 1_200n },
  // src/actions/vaultV2/redeem.test.ts: behavior: calldata round-trips across uint256 inputs
  { name: "uint256 shares", shares: maxUint256 },
];

export const vaultV2RedeemRejections: readonly Rejection<
  RedeemCase<VaultV2Fixture>
>[] = [
  // src/actions/vaultV2/redeem.test.ts: error: NonPositiveInputError
  {
    name: "zero shares",
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    shares: 0n,
  },
  // src/actions/vaultV2/redeem.test.ts: error: NonPositiveInputError
  {
    name: "negative shares",
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    shares: -1n,
  },
  // vaultV2.parsed.test.ts: error: static force-redeem and redeem bounds fail before requirements
  {
    name: "shares above uint256",
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    shares: maxUint256 + 1n,
  },
  // vaultV2.deadline.test.ts: explicit reference time ignores a device skew of %s seconds
  {
    name: "deadline at creation",
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    deadline: NOW,
  },
  // vaultV2.test.ts: withdraw, redeem, forceWithdraw, and forceRedeem throw ChainIdMismatchError when client chain differs
  {
    name: "client on another chain",
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    chainId: WRONG_CHAIN_ID,
  },
];

const interestVault = {
  marketTotalAssets: 10n ** 18n,
  marketTotalSupplyShares: 10n ** 18n,
  supplyShares: 10n ** 18n,
} as const;

export const vaultV2InKindRedeemCases: readonly InKindRedeemCase<VaultV2Fixture>[] =
  [
    ...(["sufficient", "approval", "permit"] as const).flatMap((spending) =>
      [undefined, IN_KIND_ADAPTER].map((adapter) => ({
        name: `share spending ${spending} with adapter ${adapter}`,
        spending,
        adapter,
        markets: ["second", "first"] as const,
        vault: { additionalMarket: true },
      })),
    ),
    // vaultV2.inKindRedeem.test.ts: default
    { name: "penalized adapter", vault: { penalty: TWO_PERCENT } },
    // vaultV2.inKindRedeem.test.ts: behavior: subtracts idle assets before validating market coverage
    {
      name: "idle assets cover part of the exit",
      assets: 1_500n,
      vault: { assetBalance: 500n },
    },
    // vaultV2.inKindRedeem.test.ts: behavior: allows an idle-only exit without markets or Blue callbacks
    {
      name: "idle-only exit",
      markets: [],
      vault: { assetBalance: 500n },
      blueBalance: 0n,
    },
    // vaultV2.inKindRedeem.test.ts: behavior: allowance threshold includes separately rounded penalty burns
    {
      name: "penalty burns, allowance at the threshold",
      assets: 3n,
      markets: ["first", "second"],
      vault: {
        additionalMarket: true,
        penalty: TWO_PERCENT,
        supplyShares: 1_000_000n,
        totalAssets: 501n,
      },
      allowance: 6n,
      expected: [],
    },
    // vaultV2.inKindRedeem.test.ts: behavior: allowance threshold includes separately rounded penalty burns
    {
      name: "penalty burns, allowance below the threshold",
      assets: 3n,
      markets: ["first", "second"],
      vault: {
        additionalMarket: true,
        penalty: TWO_PERCENT,
        supplyShares: 1_000_000n,
        totalAssets: 501n,
      },
      allowance: 5n,
    },
    // vaultV2.inKindRedeem.test.ts: behavior: allowance threshold includes separately rounded penalty burns
    {
      name: "penalty burns, permit below the threshold",
      spending: "permit",
      assets: 3n,
      markets: ["first", "second"],
      vault: {
        additionalMarket: true,
        penalty: TWO_PERCENT,
        supplyShares: 1_000_000n,
        totalAssets: 501n,
      },
      allowance: 5n,
    },
    // vaultV2.inKindRedeem.test.ts: behavior: current preview bounds interest-driven share-price growth
    {
      name: "interest-driven share-price growth",
      assets: 5n * 10n ** 17n,
      vault: {
        ...interestVault,
        rateAtTarget: MathLib.WAD / Time.s.from.y(1n),
        maxRate: MathLib.WAD / Time.s.from.y(1n),
      },
      blueBalance: 10n ** 18n,
      deadline: NOW + 7_200n,
    },
    // vaultV2.inKindRedeem.test.ts: behavior: deadline preview bounds management-fee dilution
    {
      name: "management-fee dilution through the deadline",
      assets: 5n * 10n ** 17n,
      vault: {
        ...interestVault,
        managementFee: 50_000_000_000_000_000n / Time.s.from.y(1n),
      },
      blueBalance: 10n ** 18n,
      deadline: NOW + 14_400n,
    },
    // vaultV2.inKindRedeem.test.ts: behavior: Blue balance covers the peak market chunk instead of the total
    {
      name: "Blue balance covers the peak market chunk",
      assets: 1_500n,
      markets: ["first", "second"],
      vault: { additionalMarket: true },
      allowance: 1_502n,
      blueBalance: 1_000n,
      expected: [],
    },
    // vaultV2.inKindRedeem.test.ts: behavior: a sufficient allowance returns no authorization
    { name: "allowance just above the shares", allowance: 501n, expected: [] },
    // vaultV2.inKindRedeem.test.ts: behavior: reuses an allowance above the required shares
    { name: "larger allowance", allowance: 1_000n, expected: [] },
    // vaultV2.inKindRedeem.test.ts: behavior: reuses a larger allowance when signatures are supported
    {
      name: "larger allowance, permits enabled",
      spending: "permit",
      allowance: 1_000n,
      expected: [],
    },
  ];

export const vaultV2InKindRedeemRejections: readonly Rejection<
  InKindRedeemCase<VaultV2Fixture>
>[] = [
  // vaultV2.inKindRedeem.test.ts: error: rejects markets absent from the adapter's marketIds (before a covering market)
  {
    name: "market absent from the adapter",
    errors: {
      entity: InKindRedeemMarketNotInAdapterError,
      plan: InKindRedeemMarketNotInAdapterError,
    },
    markets: ["unknown", "first"],
  },
  // vaultV2.inKindRedeem.test.ts: error: rejects markets absent from the adapter's marketIds (after a covering market)
  {
    name: "market absent from the adapter after a covering market",
    errors: {
      entity: InKindRedeemMarketNotInAdapterError,
      plan: InKindRedeemMarketNotInAdapterError,
    },
    markets: ["first", "unknown"],
  },
  // vaultV2.inKindRedeem.test.ts: error: duplicate markets do not double-count coverage
  {
    name: "duplicate markets",
    errors: {
      entity: InKindRedeemCoverageError,
      plan: InKindRedeemCoverageError,
    },
    assets: 1_500n,
    markets: ["first", "first"],
  },
  // vaultV2.inKindRedeem.test.ts: error: includes idle assets in the maximum exit amount
  {
    name: "assets above market and idle coverage",
    errors: {
      entity: InKindRedeemCoverageError,
      plan: InKindRedeemCoverageError,
    },
    assets: 63n,
    vault: {
      assetBalance: 10n,
      supplyShares: 50_000_000n,
      penalty: TWO_PERCENT,
    },
  },
  // vaultV2.inKindRedeem.test.ts: error: reports the exact max exit for $covered covered assets (1 covered)
  {
    name: "assets above a one-asset coverage",
    errors: {
      entity: InKindRedeemCoverageError,
      plan: InKindRedeemCoverageError,
    },
    assets: 3n,
    vault: { supplyShares: 1_000_000n, penalty: TWO_PERCENT },
  },
  // vaultV2.inKindRedeem.test.ts: error: reports the exact max exit for $covered covered assets (50 covered)
  {
    name: "assets above a fifty-asset coverage",
    errors: {
      entity: InKindRedeemCoverageError,
      plan: InKindRedeemCoverageError,
    },
    assets: 53n,
    vault: { supplyShares: 50_000_000n, penalty: TWO_PERCENT },
  },
  // vaultV2.inKindRedeem.test.ts: error: VaultV2SingleAdapterRequiredError
  {
    name: "vault without an adapter",
    errors: {
      entity: VaultV2SingleAdapterRequiredError,
      plan: VaultV2SingleAdapterRequiredError,
    },
    assets: 1n,
    vault: { adapters: "empty" },
  },
  // vaultV2.inKindRedeem.test.ts: error: validates chain and vault snapshot address
  {
    name: "client on another chain",
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    assets: 1n,
    chainId: WRONG_CHAIN_ID,
  },
  // vaultV2.inKindRedeem.test.ts: error: validates amount, market list, and deadline
  {
    name: "zero assets",
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    assets: 0n,
  },
  // vaultV2.inKindRedeem.test.ts: error: validates amount, market list, and deadline
  {
    name: "empty market list without idle assets",
    errors: {
      entity: EmptyMarketParamsListError,
      plan: EmptyMarketParamsListError,
    },
    assets: 1n,
    markets: [],
  },
  // vaultV2.inKindRedeem.test.ts: error: validates amount, market list, and deadline
  {
    name: "expired deadline",
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    assets: 1n,
    deadline: 1n,
  },
  // vaultV2.inKindRedeem.test.ts: error: NonPositiveInputError for a zero deadline
  {
    name: "zero deadline",
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    assets: 1n,
    deadline: 0n,
  },
  // vaultV2.inKindRedeem.test.ts: error: InKindRedeemZeroDeallocationError
  {
    name: "dust exit through a penalized adapter",
    errors: {
      entity: InKindRedeemZeroDeallocationError,
      plan: InKindRedeemZeroDeallocationError,
    },
    assets: 1n,
    vault: { penalty: TWO_PERCENT },
  },
  // vaultV2.inKindRedeem.test.ts: error: validates the adapter override and implementation
  {
    name: "adapter override outside the vault",
    errors: {
      entity: AdapterNotPartOfVaultError,
      plan: AdapterNotPartOfVaultError,
    },
    assets: 1n,
    adapter: FOREIGN_ADDRESS,
  },
  // vaultV2.inKindRedeem.test.ts: error: validates the adapter override and implementation
  {
    name: "legacy adapter",
    errors: {
      entity: VaultV2UnsupportedExitAdapterError,
      plan: VaultV2UnsupportedExitAdapterError,
    },
    assets: 1n,
    vault: { adapters: "legacy" },
  },
  // vaultV2.inKindRedeem.test.ts: error: InsufficientBlueBalanceForInKindRedeemError
  {
    name: "insufficient Blue balance",
    errors: {
      entity: InsufficientBlueBalanceForInKindRedeemError,
      plan: InsufficientBlueBalanceForInKindRedeemError,
    },
    blueBalance: 499n,
  },
];

const feeRecipientVault = {
  penalty: TWO_PERCENT,
  managementFee: 1_000_000_000n,
  feeRecipient: signerAddress,
} as const;

export const vaultV2ForceWithdrawCases: readonly ForceWithdrawCase[] = [
  { name: "share allowance sufficient", spending: "sufficient" },
  { name: "share approval needed", spending: "approval" },
  { name: "share permit", spending: "permit" },
  { name: "explicit adapter", adapter: IN_KIND_ADAPTER },
  { name: "zero slippage", slippageTolerance: 0n },
  { name: "maximum slippage", slippageTolerance: MAX_SLIPPAGE_TOLERANCE },
  { name: "referral fee", referralFee: referralFee(250) },
  // vaultV2.forceWithdraw.test.ts: behavior: a looser slippage tolerance lowers the bound
  { name: "one percent slippage", slippageTolerance: MathLib.WAD / 100n },
  // vaultV2.forceWithdraw.test.ts: behavior: zero-slippage dust-priced forceWithdraw uses the SDK allowance threshold
  {
    name: "zero slippage on a dust-priced vault",
    spending: "permit",
    slippageTolerance: 0n,
    vault: {
      penalty: TWO_PERCENT,
      assetBalance: 1_000n,
      totalAssets: 1_000n,
      totalSupply: 100_000_000_000_000_000n,
    },
  },
  // vaultV2.forceWithdraw.test.ts: behavior: accepts a liquidity adapter routed through the sole adapter
  {
    name: "liquidity adapter routed through the sole adapter",
    vault: { liquidityAdapter: "sole", penalty: TWO_PERCENT },
  },
  // vaultV2.forceWithdraw.test.ts: behavior: forwards the referral fee split
  {
    name: "referral fee to another recipient",
    referralFee: { bps: 200, recipient: IN_KIND_FOREIGN_ADAPTER },
  },
  // vaultV2.forceWithdraw.test.ts: behavior: defaults the deadline to two hours out
  { name: "default deadline", deadline: "default" },
  // vaultV2.forceWithdraw.test.ts: behavior: a positive floor remains valid when the max-slippage threshold rounds to zero
  {
    name: "share price floor rounding to zero",
    assets: 1n,
    vault: {
      assetBalance: 1n,
      totalAssets: 0n,
      totalSupply: 950_000_000_000_000_000_000_000_000n,
    },
  },
  // vaultV2.forceWithdraw.test.ts: behavior: saturates the derived share allowance at uint256
  {
    name: "uint256 exit, allowance one below the cap",
    assets: maxUint256,
    vault: { assetBalance: maxUint256 * 2n, totalSupply: 2_000n },
    allowance: maxUint256 - 1n,
  },
  // vaultV2.forceWithdraw.test.ts: behavior: saturates the derived share allowance at uint256
  {
    name: "uint256 exit, allowance at the cap",
    assets: maxUint256,
    vault: { assetBalance: maxUint256 * 2n, totalSupply: 2_000n },
    allowance: maxUint256,
    expected: [],
  },
  // vaultV2.forceWithdraw.test.ts: behavior: fee-recipient allowance threshold includes projected management fee shares
  {
    name: "fee recipient, allowance at the fee-adjusted threshold",
    vault: feeRecipientVault,
    vaultAge: Time.s.from.d(30n),
    deadline: NOW + Time.s.from.h(2n),
    allowance: 57n,
    expected: [],
  },
  // vaultV2.forceWithdraw.test.ts: behavior: fee-recipient allowance threshold includes projected management fee shares
  {
    name: "fee recipient, allowance one below the fee-adjusted threshold",
    vault: feeRecipientVault,
    vaultAge: Time.s.from.d(30n),
    deadline: NOW + Time.s.from.h(2n),
    allowance: 56n,
  },
  // vaultV2.forceWithdraw.test.ts: behavior: fee-recipient share authorization is unlimited
  {
    name: "fee recipient with a thirty-day deadline",
    vault: feeRecipientVault,
    deadline: NOW + Time.s.from.d(30n),
  },
  // vaultV2.forceWithdraw.test.ts: error: InputExceedsMaxError for a deadline beyond the fee projection horizon
  {
    name: "fee recipient at the fee projection horizon",
    vault: feeRecipientVault,
    deadline: NOW + Time.s.from.d(365n),
  },
  // vaultV2.forceWithdraw.test.ts: behavior: the floor never exceeds the un-projected price after tolerance
  {
    name: "long-window management-fee vault",
    assets: 3_905_489_130_811n,
    vault: {
      totalAssets: 8_056_178_807_926n,
      totalSupply: 7_971_579_390_105_755_281_093_585n,
      marketTotalAssets: 8_056_178_807_926n,
      marketTotalBorrowAssets: 8_056_178_807_926n / 2n,
      marketTotalSupplyShares: 8_056_178_807_926n * 1_000_000n,
      supplyShares: 8_056_178_807_926n * 1_000_000n,
      rateAtTarget: 1_585_489_599n,
      maxRate: MathLib.WAD,
      managementFee: 126_839_167n,
      feeRecipient: IN_KIND_FOREIGN_ADAPTER,
    },
    vaultAge: Time.s.from.d(10n),
  },
  // vaultV2.forceWithdraw.test.ts: behavior: a zero fee mint never trips the fee guard on a dust exit
  {
    name: "dust exit with a zero fee mint",
    assets: 1n,
    vault: { assetBalance: 1n, totalAssets: 1_000n, totalSupply: 1n },
    vaultAge: 1n,
  },
];

export const vaultV2ForceWithdrawRejections: readonly Rejection<ForceWithdrawCase>[] =
  [
    // vaultV2.forceWithdraw.test.ts: error: NonPositiveInputError for exitAssets %s
    {
      name: "zero assets",
      errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
      assets: 0n,
    },
    // vaultV2.forceWithdraw.test.ts: error: NonPositiveInputError for exitAssets %s
    {
      name: "negative assets",
      errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
      assets: -1n,
    },
    // vaultV2.forceWithdraw.test.ts: error: InputExceedsMaxError for exitAssets above uint256
    {
      name: "assets above uint256",
      errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
      assets: maxUint256 + 1n,
    },
    // vaultV2.forceWithdraw.test.ts: [INV-04] error: ExcessiveSlippageToleranceError above the SDK maximum
    {
      name: "slippage tolerance above the maximum",
      errors: {
        entity: ExcessiveSlippageToleranceError,
        plan: ExcessiveSlippageToleranceError,
      },
      slippageTolerance: MathLib.WAD / 2n,
    },
    // vaultV2.forceWithdraw.test.ts: error: ExpiredDeadlineError for a deadline in the past
    {
      name: "past deadline",
      errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
      deadline: NOW - 1n,
    },
    // vaultV2.forceWithdraw.test.ts: error: ChainIdMismatchError on a client targeting another chain
    {
      name: "client on another chain",
      errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
      chainId: WRONG_CHAIN_ID,
    },
    // vaultV2.forceWithdraw.test.ts: error: VaultV2SingleAdapterRequiredError without exactly one adapter
    {
      name: "vault without an adapter",
      errors: {
        entity: VaultV2SingleAdapterRequiredError,
        plan: VaultV2SingleAdapterRequiredError,
      },
      vault: { adapters: "empty" },
    },
    // vaultV2.forceWithdraw.test.ts: error: AdapterNotPartOfVaultError for a foreign adapter override
    {
      name: "adapter override outside the vault",
      errors: {
        entity: AdapterNotPartOfVaultError,
        plan: AdapterNotPartOfVaultError,
      },
      adapter: IN_KIND_FOREIGN_ADAPTER,
    },
    // vaultV2.forceWithdraw.test.ts: error: VaultV2UnsupportedExitAdapterError for a legacy adapter
    {
      name: "legacy adapter",
      errors: {
        entity: VaultV2UnsupportedExitAdapterError,
        plan: VaultV2UnsupportedExitAdapterError,
      },
      vault: { adapters: "legacy" },
    },
    // vaultV2.forceWithdraw.test.ts: error: VaultV2UnsupportedLiquidityAdapterError for a foreign liquidity adapter
    {
      name: "foreign liquidity adapter",
      errors: {
        entity: VaultV2UnsupportedLiquidityAdapterError,
        plan: VaultV2UnsupportedLiquidityAdapterError,
      },
      vault: { liquidityAdapter: "foreign" },
    },
    // vaultV2.forceWithdraw.test.ts: error: VaultV2UndecodableLiquidityDataError preserves the decode cause
    {
      name: "undecodable liquidity data",
      errors: {
        entity: VaultV2UndecodableLiquidityDataError,
        plan: VaultV2UndecodableLiquidityDataError,
      },
      vault: { liquidityAdapter: "undecodable" },
    },
    // vaultV2.forceWithdraw.test.ts: error: VaultV2ForceWithdrawZeroWithdrawalError on a dust exit
    {
      name: "dust exit through a penalized adapter",
      errors: {
        entity: VaultV2ForceWithdrawZeroWithdrawalError,
        plan: VaultV2ForceWithdrawZeroWithdrawalError,
      },
      assets: 1n,
    },
    // vaultV2.forceWithdraw.test.ts: error: InputExceedsMaxError for a referral fee at or above WAD
    {
      name: "referral fee of 100%",
      errors: {
        entity: ReferralFeePctExceededError,
        plan: InputExceedsMaxError,
      },
      referralFee: { bps: 10_000, recipient: IN_KIND_FOREIGN_ADAPTER },
    },
    // vaultV2.forceWithdraw.test.ts: error: NegativeInputError for a negative referral fee
    {
      name: "negative referral fee",
      errors: { entity: NegativeInputError, plan: NegativeInputError },
      referralFee: referralFee(-1),
    },
    // vaultV2.forceWithdraw.test.ts: error: ReferralFeeRecipientMissingError for a zero-address recipient
    {
      name: "referral fee to the zero address",
      errors: {
        entity: ReferralFeeRecipientMissingError,
        plan: ReferralFeeRecipientMissingError,
      },
      referralFee: { bps: 1, recipient: zeroAddress },
    },
    // vaultV2.forceWithdraw.test.ts: error: InputExceedsMaxError for a deadline beyond the fee projection horizon
    {
      name: "fee recipient past the fee projection horizon",
      errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
      vault: feeRecipientVault,
      deadline: NOW + Time.s.from.d(365n) + 1n,
    },
    // vaultV2.forceWithdraw.test.ts: error: VaultV2ForceWithdrawFeeSharesExceedBurnError when fee mints reach the burn bound
    {
      name: "fee mints reach the burn bound",
      errors: {
        entity: VaultV2ForceWithdrawFeeSharesExceedBurnError,
        plan: VaultV2ForceWithdrawFeeSharesExceedBurnError,
      },
      vault: { managementFee: 40_000_000_000n, feeRecipient: signerAddress },
      vaultAge: Time.s.from.d(30n),
      deadline: "default",
    },
  ];

export const vaultV2ForceRedeemCases: readonly ForceRedeemCase[] = [
  {
    name: "market and idle deallocations",
    deallocations: [{ assets: 60n, market: "first" }, { assets: 40n }],
  },
  {
    name: "calldata origin",
    deallocations: [{ assets: 60n, market: "first" }, { assets: 40n }],
    calldataOrigin: "0xcafe",
  },
  // src/actions/vaultV2/forceRedeem.test.ts: should create force redeem tx with a single deallocation (with marketParams)
  {
    name: "single market deallocation",
    deallocations: [{ assets: 100n, market: "first" }],
  },
  // src/actions/vaultV2/forceRedeem.test.ts: should create force redeem tx with a single deallocation (without marketParams)
  { name: "single idle deallocation", deallocations: [{ assets: 100n }] },
  // src/actions/vaultV2/forceRedeem.test.ts: should create force redeem tx with multiple deallocations
  {
    name: "multiple market deallocations",
    deallocations: [
      { assets: 50n, market: "first" },
      { assets: 30n, market: "second" },
      { assets: 20n },
    ],
  },
];

export const vaultV2ForceRedeemRejections: readonly Rejection<ForceRedeemCase>[] =
  [
    // src/actions/vaultV2/forceRedeem.test.ts: should throw EmptyDeallocationsError when deallocations is empty
    {
      name: "no deallocations",
      errors: {
        entity: EmptyDeallocationsError,
        plan: EmptyDeallocationsError,
      },
      deallocations: [],
    },
    // vaultV2.parsed.test.ts: error: static force-redeem and redeem bounds fail before requirements
    {
      name: "zero-asset deallocation",
      errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
      deallocations: [{ assets: 0n }],
    },
    // src/actions/vaultV2/forceRedeem.test.ts: should throw NonPositiveInputError when redeem shares is zero
    {
      name: "zero shares",
      errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
      shares: 0n,
      deallocations: [{ assets: 100n }],
    },
    // src/actions/vaultV2/forceRedeem.test.ts: should throw NonPositiveInputError when redeem shares is negative
    {
      name: "negative shares",
      errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
      shares: -1n,
      deallocations: [{ assets: 100n }],
    },
    // vaultV2.test.ts: withdraw, redeem, forceWithdraw, and forceRedeem throw ChainIdMismatchError when client chain differs
    {
      name: "client on another chain",
      errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
      deallocations: [{ assets: 100n }],
      chainId: WRONG_CHAIN_ID,
    },
  ];
