import { addressesRegistry } from '@morpho-org/blue-sdk';
import { type Address, maxUint256 } from 'viem';
import { mainnet } from 'viem/chains';

import type { inKindVaultV1Data, inKindVaultV2Data } from '../../fixtures/inKindRedeem.js';
import type {
  ErrorClass,
  IntentCase,
  PermitDomain,
  RequirementKind,
} from '../../helpers/parity.js';

export const NOW = 1_800_000_000n;
export const DEADLINE = NOW + 3_600n;
export const REFERRAL_RECIPIENT = '0x0000000000000000000000000000000000001004' as const;
export const FOREIGN_ADDRESS = '0x0000000000000000000000000000000000001999' as const;
export const WRONG_CHAIN_ID = 8453;

export type VaultV1Fixture = NonNullable<Parameters<typeof inKindVaultV1Data>[0]>;
export type VaultV2Fixture = NonNullable<Parameters<typeof inKindVaultV2Data>[0]>;

/** A market the in-kind fixtures hold, or one they do not. */
export type MarketTag = 'first' | 'second' | 'unknown';

/** Inputs every vault case may vary. */
export interface VaultCase extends IntentCase {
  readonly name: string;
  /** The starting allowance, or the action's minimum requirement, or one below it. */
  readonly allowance?: bigint | 'minimum' | 'belowMinimum';
  /** Prerequisites both sides need; defaults to the ones `spending` leads to. */
  readonly expected?: readonly RequirementKind[];
  readonly chainId?: number;
}

/** A case both sides reject, with the exact error class each side throws. */
export type Rejection<TCase> = TCase & {
  readonly errors: { readonly entity: ErrorClass; readonly plan: ErrorClass };
};

/** A deposit case; `assets` defaults to 1,000 and `asset` to the fixture's. */
export interface DepositCase<TFixture> extends VaultCase {
  readonly assets?: bigint;
  readonly asset?: Address;
  readonly native?: boolean;
  readonly vault?: TFixture;
  readonly slippageTolerance?: bigint;
  readonly permitDomain?: PermitDomain;
  readonly nonce?: 'revert';
  /** Neither side may read the token's ERC-2612 `nonces`. */
  readonly noNonceProbe?: true;
  /** Each side must forecast the vault snapshot to the deadline and nowhere else. */
  readonly forecastsDeadline?: true;
}

/** An asset withdrawal case; `assets` defaults to 100. */
export interface WithdrawCase<TFixture> extends VaultCase {
  readonly assets?: bigint;
  readonly vault?: TFixture;
  readonly slippageTolerance?: bigint;
}

/** Withdrawal allowance boundaries shared by both vault versions. */
export const slippageWithdrawCases: readonly WithdrawCase<never>[] = [
  {
    name: 'omitted tolerance at the minimum',
    assets: 1_000n,
    allowance: 'minimum',
    expected: [],
  },
  {
    name: 'explicit 3 bps at the minimum',
    assets: 1_000n,
    slippageTolerance: 3n * 10n ** 14n,
    allowance: 'minimum',
    expected: [],
  },
  {
    name: 'explicit 3 bps one below the minimum',
    assets: 1_000n,
    slippageTolerance: 3n * 10n ** 14n,
    allowance: 'belowMinimum',
  },
  {
    name: 'explicit 0 bps at the unbuffered minimum',
    slippageTolerance: 0n,
    allowance: 'minimum',
    expected: [],
  },
  {
    name: '50 bps one below the buffered minimum',
    assets: 1_000n,
    slippageTolerance: 50n * 10n ** 14n,
    allowance: 'belowMinimum',
  },
  {
    name: '50 bps at the minimum',
    assets: 1_000n,
    slippageTolerance: 50n * 10n ** 14n,
    allowance: 'minimum',
    expected: [],
  },
];

/** A share redemption case; `shares` defaults to 100. */
export interface RedeemCase<TFixture> extends VaultCase {
  readonly shares?: bigint;
  readonly vault?: TFixture;
}

/** An in-kind redemption case over the listed fixture markets. */
export interface InKindRedeemCase<TFixture> extends VaultCase {
  readonly assets?: bigint;
  readonly markets?: readonly MarketTag[];
  readonly vault?: TFixture;
  readonly adapter?: Address;
  readonly blueBalance?: bigint;
  readonly morpho?: Address;
  readonly blueFeeRecipient?: Address;
}

/** Deposit token-requirement cases that hold for every vault version. */
export const tokenRequirementDepositCases: readonly DepositCase<never>[] = [
  // getBundlesTokenRequirements.test.ts: reuses sufficient allowance $allowance without probing nonces with useSimplePermit=$useSimplePermit
  {
    name: 'allowance exactly the deposit, permits enabled',
    spending: 'permit',
    allowance: 'minimum',
    expected: [],
  },
  // getBundlesTokenRequirements.test.ts: returns an unlimited direct approval when signatures are disabled
  { name: 'allowance one below the deposit', allowance: 'belowMinimum' },
  // getBundlesTokenRequirements.test.ts: DAI uses a direct allowance without probing nonces even when simple permits are enabled
  {
    name: 'DAI with an unlimited allowance and permits enabled',
    spending: 'permit',
    asset: addressesRegistry[mainnet.id].dai,
    noNonceProbe: true,
    allowance: maxUint256,
    expected: [],
  },
  // transactionPlan/requirements.test.ts: enabled signature support excludes DAI without probing its non-standard permit
  {
    name: 'DAI with permits enabled',
    spending: 'permit',
    asset: addressesRegistry[mainnet.id].dai,
    noNonceProbe: true,
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: falls back from a failed ERC-2612 nonce probe to direct approval
  {
    name: 'reverting nonces with permits enabled',
    spending: 'permit',
    nonce: 'revert',
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: behavior: a token without a permit domain falls back to direct approval
  {
    name: 'token without a permit domain',
    spending: 'permit',
    permitDomain: 'missing',
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: checks the token permit domain before selecting ERC-2612: %s (matching)
  {
    name: 'permit domain from its separator alone',
    spending: 'permit',
    permitDomain: 'separatorOnly',
  },
  // getBundlesTokenRequirements.test.ts: checks the token permit domain before selecting ERC-2612: %s (mismatch)
  {
    name: 'mismatched permit domain separator',
    spending: 'permit',
    permitDomain: 'separatorMismatch',
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: checks the token permit domain before selecting ERC-2612: %s (revert)
  {
    name: 'reverting permit domain separator',
    spending: 'permit',
    permitDomain: 'separatorRevert',
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: checks the token permit domain before selecting ERC-2612: %s (wrong chain)
  {
    name: 'permit domain on another chain',
    spending: 'permit',
    permitDomain: 'wrongChain',
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: checks the token permit domain before selecting ERC-2612: %s (wrong token)
  {
    name: 'permit domain for another token',
    spending: 'permit',
    permitDomain: 'wrongToken',
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: checks the token permit domain before selecting ERC-2612: %s (extensions)
  {
    name: 'permit domain with extensions',
    spending: 'permit',
    permitDomain: 'extensions',
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: behavior: a malformed eip712Domain() result falls back to direct approval
  {
    name: 'malformed permit domain',
    spending: 'permit',
    permitDomain: 'malformed',
    expected: ['approval'],
  },
  // getBundlesTokenRequirements.test.ts: behavior: USDD, whose permit is DAI's, falls back to direct approval
  {
    name: "permit in DAI's format",
    spending: 'permit',
    permitDomain: 'daiTypehash',
    expected: ['approval'],
  },
];
