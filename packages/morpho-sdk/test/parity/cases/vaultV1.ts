import { addressesRegistry, MathLib } from '@morpho-org/blue-sdk';
import { maxUint256, zeroAddress } from 'viem';
import { mainnet } from 'viem/chains';

import { MAX_SLIPPAGE_TOLERANCE } from '../../../src/helpers/constant.js';
import {
  ChainIdMismatchError,
  EmptyMarketParamsListError,
  ExcessiveSlippageToleranceError,
  ExpiredDeadlineError,
  InKindRedeemCoverageError,
  InputExceedsMaxError,
  InsufficientBlueBalanceForInKindRedeemError,
  MidnightReferralFeePctExceededError,
  NegativeInputError,
  NonPositiveInputError,
  ReferralFeePctExceededError,
  ReferralFeeRecipientMissingError,
  SameVaultMigrationError,
  VaultIsBlueFeeRecipientError,
  VaultMorphoMismatchError,
} from '../../../src/types/index.js';
import { IN_KIND_VAULT } from '../../fixtures/inKindRedeem.js';
import {
  type DepositCase,
  FOREIGN_ADDRESS,
  type InKindRedeemCase,
  NOW,
  REFERRAL_RECIPIENT,
  type RedeemCase,
  type Rejection,
  slippageWithdrawCases,
  tokenRequirementDepositCases,
  type VaultCase,
  type VaultV1Fixture,
  type VaultV2Fixture,
  type WithdrawCase,
  WRONG_CHAIN_ID,
} from './vault.js';

const { usdt, wNative } = addressesRegistry[mainnet.id];
const referralFee = (bps: number) => ({ bps, recipient: REFERRAL_RECIPIENT });

/** A Vault V1 to V2 migration case; `amount` defaults to 100. */
export interface MigrateToV2Case extends VaultCase {
  readonly mode: 'assets' | 'shares';
  readonly amount?: bigint;
  readonly source?: VaultV1Fixture;
  readonly target?: VaultV2Fixture;
  readonly slippageTolerance?: bigint;
  /** Each side must forecast the target snapshot to the deadline and nowhere else. */
  readonly forecastsDeadline?: true;
}

export const vaultV1DepositCases: readonly DepositCase<VaultV1Fixture>[] = [
  { name: 'allowance sufficient', spending: 'sufficient' },
  { name: 'approval needed', spending: 'approval' },
  { name: 'ERC-2612 permit', spending: 'permit' },
  { name: 'referral fee', referralFee: referralFee(250) },
  {
    name: 'referral fee, non-round share price',
    referralFee: referralFee(250),
    assets: 10n ** 18n,
    vault: { totalSupply: 733n },
  },
  {
    name: 'explicit slippage tolerance',
    slippageTolerance: 23_000_000_000_000_000n,
  },
  { name: 'calldata origin', spending: 'permit', calldataOrigin: '0xcafe' },
  { name: 'calldata origin, approval needed', calldataOrigin: '0xcafe' },
  {
    name: "calldata origin at the entity's 4-byte limit",
    spending: 'permit',
    calldataOrigin: '0xdeadbeef',
  },
  {
    name: 'USDT allowance reset',
    asset: usdt,
    allowance: 1n,
    expected: ['approval', 'approval'],
  },
  {
    name: 'USDT allowance reset, calldata origin',
    asset: usdt,
    allowance: 1n,
    calldataOrigin: '0xcafe',
    expected: ['approval', 'approval'],
  },
  { name: 'native funding', native: true, asset: wNative, expected: [] },
  // vaultV1.test.ts: deposit builds from a vault snapshot with no dead shares
  {
    name: '1 wei into a vault without dead shares',
    assets: 1n,
    vault: { deadShares: 0n },
  },
  // vaultV1.deadline.test.ts: behavior: deposit forecasts share price through a deadline beyond two hours
  {
    name: 'deadline beyond two hours',
    assets: 100n,
    deadline: NOW + 10_800n,
    forecastsDeadline: true,
  },
  // vaultV1.deadline.test.ts: explicit reference time ignores a device skew of %s seconds
  { name: 'default deadline', deadline: 'default' },
  ...tokenRequirementDepositCases,
];

export const vaultV1DepositRejections: readonly Rejection<DepositCase<VaultV1Fixture>>[] = [
  // vaultV1.inputValidation.test.ts: error: NonPositiveInputError for zero total assets
  {
    name: 'zero assets',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    assets: 0n,
  },
  // vaultV1.inputValidation.test.ts: error: InputExceedsMaxError before preparing requirements for oversized %s
  {
    name: 'assets above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    assets: maxUint256 + 1n,
  },
  // vaultV1.inputValidation.test.ts: error: InputExceedsMaxError before preparing requirements for oversized %s
  {
    name: 'native assets above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    native: true,
    asset: wNative,
    assets: maxUint256 + 1n,
  },
  // vaultV1.requirements.test.ts: error: an expired deadline rejects before any RPC request
  {
    name: 'expired deadline',
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    deadline: NOW - 1n,
  },
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (negative slippage, withdraw table)
  {
    name: 'negative slippage tolerance',
    errors: { entity: NegativeInputError, plan: NegativeInputError },
    slippageTolerance: -1n,
  },
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (excessive slippage, withdraw table)
  {
    name: 'slippage tolerance above the maximum',
    errors: {
      entity: ExcessiveSlippageToleranceError,
      plan: ExcessiveSlippageToleranceError,
    },
    slippageTolerance: MAX_SLIPPAGE_TOLERANCE + 1n,
  },
  // src/actions/vaultV1/deposit.test.ts: error: exclusive funding and referral guards
  {
    name: 'referral fee of 100%',
    errors: { entity: ReferralFeePctExceededError, plan: InputExceedsMaxError },
    referralFee: referralFee(10_000),
  },
  // src/actions/vaultV1/deposit.test.ts: error: exclusive funding and referral guards
  {
    name: 'referral fee without a recipient',
    errors: {
      entity: ReferralFeeRecipientMissingError,
      plan: ReferralFeeRecipientMissingError,
    },
    referralFee: { bps: 1, recipient: zeroAddress },
  },
  // vaultV1.test.ts: deposit throws ChainIdMismatchError when client chain differs
  {
    name: 'client on another chain',
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    chainId: WRONG_CHAIN_ID,
  },
];

export const vaultV1WithdrawCases: readonly WithdrawCase<VaultV1Fixture>[] = [
  ...slippageWithdrawCases,
  ...slippageWithdrawCases.map(({ name, ...row }) => ({
    ...row,
    name: `lostAssets: ${name}`,
    vault: { lostAssets: 0n },
  })),
  { name: 'share allowance sufficient', spending: 'sufficient' },
  { name: 'share approval needed', spending: 'approval' },
  { name: 'share permit', spending: 'permit' },
  { name: 'referral fee', referralFee: referralFee(250) },
  // vaultV1.requirements.test.ts: behavior: accepts exactly the computed minimum share allowance
  { name: 'allowance exactly the minimum', allowance: 'minimum', expected: [] },
  // vaultV1.requirements.test.ts: behavior: accepts exactly the computed minimum share allowance
  { name: 'allowance one below the minimum', allowance: 'belowMinimum' },
  // vaultV1.requirements.test.ts: behavior: reuses an allowance above the required share amount
  { name: 'allowance above the minimum', allowance: 1_000n, expected: [] },
  // src/actions/vaultV1/withdraw.test.ts: test.each([0n, MathLib.WAD / 10n, MathLib.WAD / 10n + 1n])
  { name: 'maximum referral fee', referralFee: referralFee(1_000) },
  // vaultV1.inputValidation.test.ts: behavior: accepts uint256 and slippage boundaries without RPC reads
  { name: 'uint256 assets', assets: maxUint256 },
];

export const vaultV1WithdrawRejections: readonly Rejection<WithdrawCase<VaultV1Fixture>>[] = [
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (zero amount)
  {
    name: 'zero assets',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    assets: 0n,
  },
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (negative amount)
  {
    name: 'negative assets',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    assets: -1n,
  },
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (oversized amount)
  {
    name: 'assets above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    assets: maxUint256 + 1n,
  },
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (deadline at creation)
  {
    name: 'deadline at creation',
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    deadline: NOW,
  },
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (past deadline)
  {
    name: 'past deadline',
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    deadline: NOW - 1n,
  },
  // src/actions/vaultV1/withdraw.test.ts: test.each([0n, MathLib.WAD / 10n, MathLib.WAD / 10n + 1n])
  {
    name: 'referral fee above the maximum',
    errors: {
      entity: MidnightReferralFeePctExceededError,
      plan: InputExceedsMaxError,
    },
    referralFee: referralFee(1_001),
  },
  // vaultV1.test.ts: withdraw and redeem throw ChainIdMismatchError when client chain differs
  {
    name: 'client on another chain',
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    chainId: WRONG_CHAIN_ID,
  },
];

export const vaultV1RedeemCases: readonly RedeemCase<VaultV1Fixture>[] = [
  { name: 'share allowance sufficient', spending: 'sufficient' },
  { name: 'share approval needed', spending: 'approval' },
  { name: 'share permit', spending: 'permit' },
  { name: 'referral fee', referralFee: referralFee(250) },
  // getVaultBundlesSharesRequirements.test.ts: default: no requirement when the allowance meets the required amount
  { name: 'allowance exactly the shares', allowance: 'minimum', expected: [] },
  // getVaultBundlesSharesRequirements.test.ts: behavior: requests an unlimited approval when the allowance is below the cap
  { name: 'allowance one below the shares', allowance: 'belowMinimum' },
  // getVaultBundlesSharesRequirements.test.ts: behavior: accepts a larger allowance even with signature support
  {
    name: 'allowance above the shares, permits enabled',
    spending: 'permit',
    allowance: 101n,
    expected: [],
  },
  // vaultV1.deadline.test.ts: explicit reference time ignores a device skew of %s seconds
  { name: 'explicit deadline', deadline: NOW + 1_200n },
  // src/actions/vaultV1/redeem.test.ts: behavior: calldata round-trips across uint256 inputs
  { name: 'uint256 shares', shares: maxUint256 },
];

export const vaultV1RedeemRejections: readonly Rejection<RedeemCase<VaultV1Fixture>>[] = [
  // src/actions/vaultV1/redeem.test.ts: error: NonPositiveInputError
  {
    name: 'zero shares',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    shares: 0n,
  },
  // src/actions/vaultV1/redeem.test.ts: error: NonPositiveInputError
  {
    name: 'negative shares',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    shares: -1n,
  },
  // vaultV1.parsed.test.ts: error: redeem overflow fails at handle creation without RPC
  {
    name: 'shares above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    shares: maxUint256 + 1n,
  },
  // vaultV1.deadline.test.ts: explicit reference time ignores a device skew of %s seconds
  {
    name: 'deadline at creation',
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    deadline: NOW,
  },
  // vaultV1.test.ts: withdraw and redeem throw ChainIdMismatchError when client chain differs
  {
    name: 'client on another chain',
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    chainId: WRONG_CHAIN_ID,
  },
];

export const vaultV1MigrateToV2Cases: readonly MigrateToV2Case[] = [
  ...(['assets', 'shares'] as const).flatMap((mode) =>
    (['sufficient', 'approval', 'permit'] as const).map((spending) => ({
      name: `by ${mode} with ${spending}`,
      mode,
      spending,
    })),
  ),
  {
    name: 'explicit slippage tolerance and referral fee, non-round target share price',
    mode: 'assets',
    slippageTolerance: 23_000_000_000_000_000n,
    referralFee: referralFee(250),
    target: { totalSupply: 733n },
  },
  // vaultV1.deadline.test.ts: behavior: migration forecasts its destination through a deadline beyond two hours
  {
    name: 'deadline beyond two hours',
    mode: 'assets',
    deadline: NOW + 10_800n,
    forecastsDeadline: true,
  },
  // vaultV1.test.ts: migrateToV2 uses the source vault's fee-accrued share price
  {
    name: 'fee-accruing source',
    mode: 'shares',
    amount: 1_000n,
    source: { fee: MathLib.WAD / 5n, lastTotalAssets: 900n },
    target: { totalSupply: 2_000n },
    slippageTolerance: 0n,
  },
  // vaultV1.test.ts: migrateToV2 builds from a target snapshot with no dead shares
  {
    name: 'target without dead shares',
    mode: 'shares',
    amount: 1_000n,
    target: { deadShares: 0n },
  },
  // vaultV1.requirements.test.ts: behavior: assets-mode migration accepts exactly the computed minimum source share allowance
  {
    name: 'assets with allowance exactly the minimum',
    mode: 'assets',
    slippageTolerance: 0n,
    allowance: 'minimum',
    expected: [],
  },
  // vaultV1.requirements.test.ts: behavior: assets-mode migration accepts exactly the computed minimum source share allowance
  {
    name: 'assets with allowance one below the minimum',
    mode: 'assets',
    slippageTolerance: 0n,
    allowance: 'belowMinimum',
  },
  // vaultV1.requirements.test.ts: behavior: shares mode reuses an allowance above the requested shares
  {
    name: 'shares with allowance above the shares',
    mode: 'shares',
    slippageTolerance: 10n ** 16n,
    allowance: 101n,
    expected: [],
  },
];

export const vaultV1MigrateToV2Rejections: readonly Rejection<MigrateToV2Case>[] = [
  // vaultV1.test.ts: migrateToV2 reports $error.name before building an invalid migration
  {
    name: 'negative referral fee',
    errors: { entity: NegativeInputError, plan: NegativeInputError },
    mode: 'shares',
    referralFee: referralFee(-1),
  },
  // vaultV1.test.ts: migrateToV2 reports $error.name before building an invalid migration
  {
    name: 'referral fee of 100%',
    errors: {
      entity: ReferralFeePctExceededError,
      plan: InputExceedsMaxError,
    },
    mode: 'shares',
    referralFee: referralFee(10_000),
  },
  // vaultV1.test.ts: migrateToV2 reports $error.name before building an invalid migration
  {
    name: 'referral fee without a recipient',
    errors: {
      entity: ReferralFeeRecipientMissingError,
      plan: ReferralFeeRecipientMissingError,
    },
    mode: 'shares',
    referralFee: { bps: 1, recipient: zeroAddress },
  },
  // src/actions/vaultV1/migrateToV2.test.ts: error: InputExceedsMaxError for %s above uint256
  {
    name: 'assets above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    mode: 'assets',
    amount: maxUint256 + 1n,
  },
  // src/actions/vaultV1/migrateToV2.test.ts: error: InputExceedsMaxError for %s above uint256
  {
    name: 'shares above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    mode: 'shares',
    amount: maxUint256 + 1n,
  },
  // src/actions/vaultV1/migrateToV2.test.ts: error: SameVaultMigrationError
  {
    name: 'target is the source vault',
    errors: {
      entity: SameVaultMigrationError,
      plan: SameVaultMigrationError,
    },
    mode: 'assets',
    target: { address: IN_KIND_VAULT },
  },
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (negative slippage, withdraw table)
  {
    name: 'negative slippage tolerance',
    errors: { entity: NegativeInputError, plan: NegativeInputError },
    mode: 'assets',
    slippageTolerance: -1n,
  },
  // vaultV1.inputValidation.test.ts: error: $error.name for $label before any RPC read (excessive slippage, withdraw table)
  {
    name: 'slippage tolerance above the maximum',
    errors: {
      entity: ExcessiveSlippageToleranceError,
      plan: ExcessiveSlippageToleranceError,
    },
    mode: 'assets',
    slippageTolerance: MAX_SLIPPAGE_TOLERANCE + 1n,
  },
  // vaultV1.deadline.test.ts: error: migration re-checks the deadline before returning cached requirements
  {
    name: 'deadline at creation',
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    mode: 'assets',
    deadline: NOW,
  },
];

export const vaultV1InKindRedeemCases: readonly InKindRedeemCase<VaultV1Fixture>[] = [
  { name: 'share allowance sufficient', spending: 'sufficient' },
  { name: 'share approval needed', spending: 'approval' },
  { name: 'share permit', spending: 'permit' },
  // vaultV1.inKindRedeem.test.ts: default: builds the V1 action from distinct market coverage
  {
    name: 'two distinct markets',
    assets: 1_500n,
    blueBalance: 1_500n,
    markets: ['first', 'second'],
    vault: { additionalMarket: true },
  },
  // vaultV1.inKindRedeem.test.ts: behavior: allowance threshold includes pending V1 performance fee shares
  {
    name: 'pending performance fee, allowance at the threshold',
    assets: 500n,
    vault: { fee: MathLib.WAD / 10n, lastTotalAssets: 900n },
    allowance: 506n,
    expected: [],
  },
  // vaultV1.inKindRedeem.test.ts: behavior: allowance threshold includes pending V1 performance fee shares
  {
    name: 'pending performance fee, allowance below the threshold',
    assets: 500n,
    vault: { fee: MathLib.WAD / 10n, lastTotalAssets: 900n },
    allowance: 505n,
  },
  // vaultV1.inKindRedeem.test.ts: behavior: allowance threshold includes pending V1 performance fee shares
  {
    name: 'pending performance fee, permit below the threshold',
    spending: 'permit',
    assets: 500n,
    vault: { fee: MathLib.WAD / 10n, lastTotalAssets: 900n },
    allowance: 505n,
  },
  // vaultV1.inKindRedeem.test.ts: behavior: a sufficient allowance needs no authorization
  {
    name: 'allowance just above the shares',
    assets: 500n,
    allowance: 501n,
    expected: [],
  },
  // vaultV1.inKindRedeem.test.ts: behavior: reuses a larger allowance when signatures are supported
  {
    name: 'larger allowance, permits enabled',
    spending: 'permit',
    assets: 500n,
    allowance: 1_000n,
    expected: [],
  },
  // vaultV1.inKindRedeem.test.ts: explicit chain time reaches the share permit after device-clock expiry
  {
    name: 'explicit deadline with a permit',
    spending: 'permit',
    assets: 500n,
    deadline: NOW + 1_200n,
  },
];

export const vaultV1InKindRedeemRejections: readonly Rejection<InKindRedeemCase<VaultV1Fixture>>[] =
  [
    // vaultV1.inKindRedeem.test.ts: error: duplicate markets do not double-count coverage
    {
      name: 'duplicate markets',
      errors: {
        entity: InKindRedeemCoverageError,
        plan: InKindRedeemCoverageError,
      },
      assets: 1_500n,
      markets: ['first', 'first'],
    },
    // vaultV1.inKindRedeem.test.ts: error: preserves raw order when a duplicate precedes distinct coverage
    {
      name: 'duplicate before a distinct market',
      errors: {
        entity: InKindRedeemCoverageError,
        plan: InKindRedeemCoverageError,
      },
      assets: 1_500n,
      markets: ['first', 'first', 'second'],
      vault: { additionalMarket: true },
    },
    // vaultV1.inKindRedeem.test.ts: error: InKindRedeemCoverageError prevents array exhaustion
    {
      name: 'assets above market coverage',
      errors: {
        entity: InKindRedeemCoverageError,
        plan: InKindRedeemCoverageError,
      },
      assets: 1_001n,
    },
    // vaultV1.inKindRedeem.test.ts: error: InKindRedeemCoverageError prevents array exhaustion
    {
      name: 'disabled market',
      errors: {
        entity: InKindRedeemCoverageError,
        plan: InKindRedeemCoverageError,
      },
      assets: 1n,
      vault: { enabled: false },
    },
    // vaultV1.inKindRedeem.test.ts: error: validates amount, market list, and deadline
    {
      name: 'zero assets',
      errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
      assets: 0n,
    },
    // vaultV1.inKindRedeem.test.ts: error: validates amount, market list, and deadline
    {
      name: 'empty market list',
      errors: {
        entity: EmptyMarketParamsListError,
        plan: EmptyMarketParamsListError,
      },
      assets: 1n,
      markets: [],
    },
    // vaultV1.inKindRedeem.test.ts: error: validates amount, market list, and deadline
    {
      name: 'expired deadline',
      errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
      assets: 1n,
      deadline: 1n,
    },
    // vaultV1.inKindRedeem.test.ts: error: NonPositiveInputError for a zero deadline
    {
      name: 'zero deadline',
      errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
      assets: 1n,
      deadline: 0n,
    },
    // vaultV1.inKindRedeem.test.ts: error: validates client chain and vault snapshot address
    {
      name: 'client on another chain',
      errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
      assets: 1n,
      chainId: WRONG_CHAIN_ID,
    },
    // vaultV1.inKindRedeem.test.ts: error: InsufficientBlueBalanceForInKindRedeemError
    {
      name: 'insufficient Blue balance',
      errors: {
        entity: InsufficientBlueBalanceForInKindRedeemError,
        plan: InsufficientBlueBalanceForInKindRedeemError,
      },
      assets: 500n,
      allowance: 500n,
      blueBalance: 499n,
    },
    // vaultV1.inKindRedeem.test.ts: error: VaultMorphoMismatchError
    {
      name: 'vault on another Morpho',
      errors: {
        entity: VaultMorphoMismatchError,
        plan: VaultMorphoMismatchError,
      },
      assets: 500n,
      allowance: 500n,
      morpho: FOREIGN_ADDRESS,
    },
    // vaultV1.inKindRedeem.test.ts: error: VaultIsBlueFeeRecipientError
    {
      name: 'vault is the Blue fee recipient',
      errors: {
        entity: VaultIsBlueFeeRecipientError,
        plan: VaultIsBlueFeeRecipientError,
      },
      assets: 500n,
      allowance: 500n,
      blueFeeRecipient: IN_KIND_VAULT,
    },
  ];
