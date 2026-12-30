import { BlueErrors, MarketParams, MathLib } from '@morpho-org/blue-sdk';
import { type Address, type Hex, maxUint256, zeroAddress } from 'viem';

import type { BluePrerequisite, ErrorClass, PermitDomain } from '../../helpers/parity.js';

import {
  AccrualPositionUserMismatchError,
  BorrowExceedsSafeLtvError,
  ChainIdMismatchError,
  ExpiredDeadlineError,
  InputExceedsMaxError,
  InsufficientBlueLiquidityError,
  MarketIdMismatchError,
  MidnightReferralFeePctExceededError,
  MutuallyExclusiveRepayAmountsError,
  NativeAmountOnNonWNativeAssetError,
  NegativeInputError,
  NonPositiveInputError,
  ReallocationsRequireBorrowError,
  ReferralFeeRecipientMissingError,
  RefinanceSameMarketError,
  RefinanceTokenMismatchError,
  RepayExceedsDebtError,
  RepaySharesExceedDebtError,
  type VaultV2BlueReallocation,
  WithdrawExceedsCollateralError,
  WithdrawExceedsSupplyError,
  WithdrawMakesPositionUnhealthyError,
  WithdrawSharesExceedSupplyError,
} from '../../../src/types/index.js';
import {
  CbbtcUsdcBlue,
  WbtcUsdcSourceMarket,
  WethUsdsBlue,
  WstethWethBlue,
} from '../../fixtures/blue.js';

/** Reference timestamp every Blue combination case is prepared at. */
export const blueParityNow = 1_800_000_000n;

const day = 86_400n;
const maxTotal = (1n << 128n) - 1n;
const uint256Overflow = maxUint256 + 1n;
const recipient: Address = '0x0000000000000000000000000000000000009999';
const otherUser: Address = '0x00000000000000000000000000000000000000A2';

const destination = new MarketParams({
  loanToken: CbbtcUsdcBlue.loanToken,
  collateralToken: CbbtcUsdcBlue.collateralToken,
  oracle: '0x0000000000000000000000000000000000000023',
  irm: CbbtcUsdcBlue.irm,
  lltv: CbbtcUsdcBlue.lltv,
});
const highLltvDestination = new MarketParams({
  loanToken: CbbtcUsdcBlue.loanToken,
  collateralToken: CbbtcUsdcBlue.collateralToken,
  oracle: '0x2222222222222222222222222222222222222222',
  irm: CbbtcUsdcBlue.irm,
  lltv: 915_000_000_000_000_000n,
});
const usdtLoanDestination = new MarketParams({
  loanToken: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
  collateralToken: CbbtcUsdcBlue.collateralToken,
  oracle: '0x0000000000000000000000000000000000000023',
  irm: CbbtcUsdcBlue.irm,
  lltv: CbbtcUsdcBlue.lltv,
});
const otherCollateralDestination = new MarketParams({
  loanToken: CbbtcUsdcBlue.loanToken,
  collateralToken: '0x0000000000000000000000000000000000000099',
  oracle: '0x0000000000000000000000000000000000000023',
  irm: CbbtcUsdcBlue.irm,
  lltv: CbbtcUsdcBlue.lltv,
});

const usdcCollateral = new MarketParams({
  loanToken: WstethWethBlue.loanToken,
  collateralToken: CbbtcUsdcBlue.loanToken,
  oracle: '0x0000000000000000000000000000000000000023',
  irm: CbbtcUsdcBlue.irm,
  lltv: CbbtcUsdcBlue.lltv,
});

const nearOverflowTotals = {
  supplyAssets: maxTotal / 2n,
  supplyShares: maxTotal / 2n,
  borrowAssets: maxTotal / 4n,
  borrowShares: maxTotal / 4n,
};

const idleTenPercent: VaultV2BlueReallocation = {
  vault: '0x2222222222222222222222222222222222222222',
  from: { type: 'idle' },
  to: { adapter: '0x3333333333333333333333333333333333333333' },
  assets: 10n,
  penalty: MathLib.WAD / 10n,
};
const idleOneWeiPenalty: VaultV2BlueReallocation = {
  vault: otherUser,
  from: { type: 'idle' },
  to: { adapter: otherUser },
  assets: 10n,
  penalty: 1n,
};
const idleTwoWeiPenalty: VaultV2BlueReallocation = {
  ...idleOneWeiPenalty,
  penalty: 2n,
};
const idleZeroPenalty: VaultV2BlueReallocation = {
  ...idleOneWeiPenalty,
  penalty: 0n,
};
const marketZeroPenalty: VaultV2BlueReallocation = {
  vault: '0x04422053aDDbc9bB2759b248B574e3FCA76Bc145',
  from: {
    type: 'market',
    adapter: '0x0000000000000000000000000000000000001001',
    marketParams: WbtcUsdcSourceMarket,
  },
  to: { adapter: '0x0000000000000000000000000000000000001002' },
  assets: 10n ** 6n,
  penalty: 0n,
};
const idleFullPenalty: VaultV2BlueReallocation = {
  vault: '0x0000000000000000000000000000000000000031',
  from: { type: 'idle' },
  to: { adapter: '0x0000000000000000000000000000000000000032' },
  assets: 2n * 10n ** 18n,
  penalty: MathLib.WAD,
};

/** Snapshot of the account's position; omitted fields keep the default healthy borrow position. */
export interface BluePositionInput {
  readonly market?: MarketParams;
  readonly user?: Address;
  readonly supplyShares?: bigint;
  readonly borrowShares?: bigint;
  readonly collateral?: bigint;
  /** Seconds between the snapshot's `lastUpdate` and `blueParityNow`. */
  readonly age?: bigint;
  /** `null` leaves the adaptive IRM without a rate at target. */
  readonly rateAtTarget?: bigint | null;
  readonly deadSupplyShares?: bigint;
  readonly totals?: {
    readonly supplyAssets: bigint;
    readonly supplyShares: bigint;
    readonly borrowAssets: bigint;
    readonly borrowShares: bigint;
  };
}

/** Shared intent and RPC state; omitted fields mean no prerequisite, no fee and a one-hour deadline. */
interface BlueIntentInput {
  /** `transactions` starts unapproved and unauthorized; `signatures` also enables signatures. */
  readonly prerequisites?: 'none' | 'transactions' | 'signatures';
  /**
   * Overrides the BlueBundlesV1 allowance the prerequisites imply; `belowMaxRepayAssets` sets it
   * that many wei below the full repay's encoded `maxRepayAssets`.
   */
  readonly allowance?: bigint | { readonly belowMaxRepayAssets: bigint };
  /** ERC-2612 domain of the token the operation spends; a matching domain by default. */
  readonly permitDomain?: PermitDomain;
  readonly referral?: { readonly bps: number; readonly recipient: Address };
  readonly calldataOrigin?: Hex;
  readonly deadline?: bigint;
  /** Prepares against a Polygon client while the operation targets mainnet. */
  readonly wrongClientChain?: boolean;
  /** Chain ID the RPC reports. */
  readonly servedChainId?: number;
}

interface Shared {
  readonly reallocations?: readonly VaultV2BlueReallocation[];
  readonly maxPenalty?: bigint;
}

/** A repayment leg; `shares: maxUint256` is the full-repay sentinel and `{}` repays nothing. */
export interface BlueRepayInput {
  readonly assets?: bigint;
  readonly shares?: bigint;
}

/** A refinance destination market and the account's position in it, empty by default. */
interface BlueDestinationInput {
  readonly market: MarketParams;
  readonly position?: BluePositionInput;
}

/** One Blue entity method and its amounts. */
type BlueOperation =
  | {
      readonly action: 'supply';
      readonly assets: bigint;
      readonly native?: boolean;
    }
  | ({
      readonly action: 'withdraw';
      readonly assets?: bigint;
      readonly shares?: bigint;
    } & Shared)
  | {
      readonly action: 'supplyCollateral';
      readonly collateralAssets: bigint;
      readonly native?: boolean;
    }
  | { readonly action: 'withdrawCollateral'; readonly collateralAssets: bigint }
  | ({ readonly action: 'borrow'; readonly borrowAssets: bigint } & Shared)
  | {
      readonly action: 'repay';
      readonly repay: BlueRepayInput;
      readonly native?: boolean;
    }
  | {
      readonly action: 'repayWithdrawCollateral';
      readonly repay: BlueRepayInput;
      readonly collateralAssets: bigint;
      readonly native?: boolean;
    }
  | ({
      readonly action: 'supplyCollateralBorrow';
      readonly collateralAssets: bigint;
      readonly borrowAssets: bigint;
      readonly native?: boolean;
    } & Shared)
  | ({
      readonly action: 'refinance';
      readonly destination: BlueDestinationInput;
    } & Shared);

/** A Blue input combination; the market defaults to cbBTC/USDC on mainnet. */
export interface BlueCase {
  readonly name: string;
  readonly market?: MarketParams;
  readonly position?: BluePositionInput;
  readonly intent?: BlueIntentInput;
  readonly operation: BlueOperation;
}

/** An accepted combination and the prerequisites the entity returns for it. */
export interface BlueValidCase extends BlueCase {
  readonly expected: readonly BluePrerequisite[];
}

/** A rejected combination and the error class each side throws. */
export interface BlueRejectedCase extends BlueCase {
  readonly errors: { readonly entity: ErrorClass; readonly plan: ErrorClass };
}

const emptyPosition = { supplyShares: 0n, borrowShares: 0n, collateral: 0n };
const emptyDestination: BlueDestinationInput = {
  market: destination,
  position: emptyPosition,
};

const origin: Hex = '0xdeadbeef';
const tenPercent = { bps: 1_000, recipient };

/** A market whose shares are worth exactly 1e-6 assets, with 1e18 assets left to borrow or withdraw. */
const liquidity = 10n ** 18n;
const illiquidPosition: BluePositionInput = {
  supplyShares: 10n ** 26n,
  borrowShares: 0n,
  totals: {
    supplyAssets: 10n ** 21n,
    supplyShares: 10n ** 27n,
    borrowAssets: 10n ** 21n - liquidity,
    borrowShares: (10n ** 21n - liquidity) * 10n ** 6n,
  },
};
const liquidityReallocations = {
  reallocations: [idleTenPercent, marketZeroPenalty],
  maxPenalty: MathLib.WAD / 10n,
};
const reallocatedLiquidity = liquidity + idleTenPercent.assets + marketZeroPenalty.assets;

/** Every operation that takes `assets` out of the target market, with its name. */
const liquidityOperations = (
  assets: bigint,
  shared: Shared = {},
): readonly { readonly name: string; readonly operation: BlueOperation }[] => [
  { name: 'withdraw by assets', operation: { action: 'withdraw', assets, ...shared } },
  {
    name: 'withdraw by shares',
    operation: { action: 'withdraw', shares: assets * 10n ** 6n, ...shared },
  },
  { name: 'borrow', operation: { action: 'borrow', borrowAssets: assets, ...shared } },
  {
    name: 'supplyCollateralBorrow',
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: assets,
      ...shared,
    },
  },
];

/** Accepted entity input combinations, each run through both paths for full parity. */
export const blueValidCases: readonly BlueValidCase[] = [
  ...liquidityOperations(liquidity).map(({ name, operation }) => ({
    name: `${name}: exactly the market liquidity`,
    position: illiquidPosition,
    operation,
    expected: [],
  })),
  ...liquidityOperations(reallocatedLiquidity, liquidityReallocations).map(
    ({ name, operation }) => ({
      name: `${name}: exactly the market liquidity plus the reallocated assets`,
      position: illiquidPosition,
      operation,
      expected: [],
    }),
  ),
  // blue.test.ts: supply uses an unlimited classic approval
  {
    name: 'supply: 1 wei, approval',
    intent: { prerequisites: 'transactions' },
    operation: { action: 'supply', assets: 1n },
    expected: ['approve'],
  },
  // blue.test.ts: behavior: $method signatures prepared on one handle finalize on a fresh handle
  {
    name: 'supply: 1 wei, permit',
    intent: { prerequisites: 'signatures' },
    operation: { action: 'supply', assets: 1n },
    expected: ['permit'],
  },
  // getRequirementsApproval.test.ts: behavior: returns no approval when allowance already covers spend
  {
    name: 'supply: allowance equal to the assets',
    intent: { prerequisites: 'transactions', allowance: 10n ** 18n },
    operation: { action: 'supply', assets: 10n ** 18n },
    expected: [],
  },
  // blue.test.ts: ABI-bound supply errors now occur at handle construction
  {
    name: 'supply: uint256 max assets with an unlimited allowance',
    operation: { action: 'supply', assets: maxUint256 },
    expected: [],
  },
  // supply.test.ts: blueSupply referral test.each (WAD / 10)
  {
    name: 'supply: 10% referral fee',
    intent: { prerequisites: 'transactions', referral: tenPercent },
    operation: { action: 'supply', assets: 10n ** 18n },
    expected: ['approve'],
  },
  // supply.test.ts: blueSupply referral test.each (0)
  {
    name: 'supply: zero referral fee with a recipient',
    intent: { prerequisites: 'transactions', referral: { bps: 0, recipient } },
    operation: { action: 'supply', assets: 10n ** 18n },
    expected: ['approve'],
  },
  // blue.test.ts: builds from a market snapshot with no dead supply shares
  {
    name: 'supply: market snapshot without dead supply shares',
    position: { deadSupplyShares: 0n },
    operation: { action: 'supply', assets: 1n },
    expected: [],
  },
  // blue.test.ts: preserves reference time and metadata across whole-operation constructors
  {
    name: 'supply: calldata origin with permit',
    intent: { prerequisites: 'signatures', calldataOrigin: origin },
    operation: { action: 'supply', assets: 10n ** 18n },
    expected: ['permit'],
  },
  // blue.test.ts: supply funds a wrapped-native market with tx value and no requirements
  {
    name: 'supply: native wNative with 10% referral fee',
    market: WstethWethBlue,
    intent: { referral: tenPercent },
    operation: { action: 'supply', assets: 10n ** 18n, native: true },
    expected: [],
  },
  // blue.test.ts: target BlueBundlesV1 for token approval and Morpho authorization
  {
    name: 'withdraw: 1 wei assets, authorization transaction',
    intent: { prerequisites: 'transactions' },
    operation: { action: 'withdraw', assets: 1n },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: [INV-07] error: supply, debt, and collateral bounds
  {
    name: 'withdraw: all supply shares',
    operation: { action: 'withdraw', shares: 10n ** 21n },
    expected: [],
  },
  // withdraw.test.ts: behavior: supports shares mode and normalizes an omitted referral fee
  {
    name: 'withdraw: 1 wei shares, authorization signature',
    intent: { prerequisites: 'signatures' },
    operation: { action: 'withdraw', shares: 1n },
    expected: ['authorization'],
  },
  // blue.test.ts: behavior: %s rejects unapproved penalties before returning a handle
  {
    name: 'withdraw: idle reallocation at its explicit penalty bound',
    operation: {
      action: 'withdraw',
      assets: 10n,
      reallocations: [idleOneWeiPenalty],
      maxPenalty: 1n,
    },
    expected: [],
  },
  // blue.bluePublicAllocatorRequirements.test.ts: borrow: penalties are deducted from proceeds without a token approval
  {
    name: 'withdraw: market and 10% idle reallocations',
    intent: { prerequisites: 'transactions' },
    operation: {
      action: 'withdraw',
      assets: 10n ** 18n,
      reallocations: [marketZeroPenalty, idleTenPercent],
      maxPenalty: MathLib.WAD / 10n,
    },
    expected: ['setAuthorization'],
  },
  // withdraw.test.ts: behavior: referralFeeAssets is the fee deducted from net proceeds
  {
    name: 'withdraw: 10% referral fee, authorization signature',
    intent: { prerequisites: 'signatures', referral: tenPercent },
    operation: { action: 'withdraw', assets: 10n ** 18n },
    expected: ['authorization'],
  },
  // blue.test.ts: preserves reference time and metadata across whole-operation constructors
  {
    name: 'withdraw: calldata origin',
    intent: { calldataOrigin: origin },
    operation: { action: 'withdraw', assets: 1n },
    expected: [],
  },
  // blue.test.ts: supplyCollateral uses an unlimited classic approval
  {
    name: 'supplyCollateral: 1 wei, approval',
    intent: { prerequisites: 'transactions' },
    operation: { action: 'supplyCollateral', collateralAssets: 1n },
    expected: ['approve'],
  },
  // blue.test.ts: ABI-bound supply errors now occur at handle construction
  {
    name: 'supplyCollateral: uint256 max with an unlimited allowance',
    operation: { action: 'supplyCollateral', collateralAssets: maxUint256 },
    expected: [],
  },
  // getRequirementsApproval.test.ts: behavior: returns no approval when allowance already covers spend
  {
    name: 'supplyCollateral: allowance equal to the collateral',
    intent: { prerequisites: 'transactions', allowance: 10n ** 18n },
    operation: { action: 'supplyCollateral', collateralAssets: 10n ** 18n },
    expected: [],
  },
  // blue.test.ts: behavior: $method signatures prepared on one handle finalize on a fresh handle
  {
    name: 'supplyCollateral: permit with 10% referral fee',
    intent: { prerequisites: 'signatures', referral: tenPercent },
    operation: { action: 'supplyCollateral', collateralAssets: 10n ** 18n },
    expected: ['permit'],
  },
  // blue.test.ts: [INV-05] %s validates the served chain exactly once
  {
    name: 'supplyCollateral: native 1 wei wNative with calldata origin',
    market: WethUsdsBlue,
    intent: { calldataOrigin: origin },
    operation: {
      action: 'supplyCollateral',
      collateralAssets: 1n,
      native: true,
    },
    expected: [],
  },
  // blue.test.ts: disable the LTV cap only for pure collateral supply and pure repay
  {
    name: 'withdrawCollateral: 1 wei, authorization transaction',
    intent: { prerequisites: 'transactions' },
    operation: { action: 'withdrawCollateral', collateralAssets: 1n },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: behavior: debt-free %s skips deadline accrual but validates collateral amounts
  {
    name: 'withdrawCollateral: all collateral of a debt-free position, 7-day deadline',
    position: {
      borrowShares: 0n,
      age: 0n,
      rateAtTarget: 100_000_000_000_000n,
      totals: nearOverflowTotals,
    },
    intent: { deadline: blueParityNow + 7n * day },
    operation: { action: 'withdrawCollateral', collateralAssets: 10n ** 24n },
    expected: [],
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'withdrawCollateral: deadline +30 minutes, authorization signature',
    intent: { prerequisites: 'signatures', deadline: blueParityNow + 1_800n },
    operation: { action: 'withdrawCollateral', collateralAssets: 10n ** 17n },
    expected: ['authorization'],
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'withdrawCollateral: deadline 2^48 - 1',
    intent: { deadline: (1n << 48n) - 1n },
    operation: { action: 'withdrawCollateral', collateralAssets: 10n ** 17n },
    expected: [],
  },
  // blue.test.ts: preserves reference time and metadata across whole-operation constructors
  {
    name: 'withdrawCollateral: 10% referral fee with calldata origin',
    intent: {
      prerequisites: 'signatures',
      referral: tenPercent,
      calldataOrigin: origin,
    },
    operation: { action: 'withdrawCollateral', collateralAssets: 10n ** 18n },
    expected: ['authorization'],
  },
  // blue.test.ts: disable the LTV cap only for pure collateral supply and pure repay
  {
    name: 'borrow: 1 wei, authorization transaction',
    intent: { prerequisites: 'transactions' },
    operation: { action: 'borrow', borrowAssets: 1n },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'borrow: deadline +30 minutes',
    intent: { deadline: blueParityNow + 1_800n },
    operation: { action: 'borrow', borrowAssets: 10n ** 17n },
    expected: [],
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'borrow: deadline +2 hours, authorization signature',
    intent: { prerequisites: 'signatures', deadline: blueParityNow + 7_200n },
    operation: { action: 'borrow', borrowAssets: 10n ** 17n },
    expected: ['authorization'],
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'borrow: deadline 2^48 - 1',
    intent: { deadline: (1n << 48n) - 1n },
    operation: { action: 'borrow', borrowAssets: 10n ** 17n },
    expected: [],
  },
  // blue.bluePublicAllocatorRequirements.test.ts: borrow: penalties are deducted from proceeds without a token approval
  {
    name: 'borrow: 10% idle penalty from a debt-free position',
    position: { borrowShares: 0n },
    intent: { prerequisites: 'transactions' },
    operation: {
      action: 'borrow',
      borrowAssets: 100n,
      reallocations: [idleTenPercent],
      maxPenalty: MathLib.WAD / 10n,
    },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: behavior: %s rejects unapproved penalties before returning a handle
  {
    name: 'borrow: idle reallocation at its explicit penalty bound',
    operation: {
      action: 'borrow',
      borrowAssets: 10n,
      reallocations: [idleOneWeiPenalty],
      maxPenalty: 1n,
    },
    expected: [],
  },
  // blue.test.ts: preserves reference time and metadata across whole-operation constructors
  {
    name: 'borrow: 10% referral fee with calldata origin, authorization signature',
    intent: {
      prerequisites: 'signatures',
      referral: tenPercent,
      calldataOrigin: origin,
    },
    operation: { action: 'borrow', borrowAssets: 10n ** 18n },
    expected: ['authorization'],
  },
  // blue.test.ts: repay uses an unlimited classic approval
  {
    name: 'repay: 1 wei assets, approval',
    intent: { prerequisites: 'transactions' },
    operation: { action: 'repay', repay: { assets: 1n } },
    expected: ['approve'],
  },
  // blue.test.ts: [INV-07] error: supply, debt, and collateral bounds
  {
    name: 'repay: all borrow shares, permit',
    intent: { prerequisites: 'signatures' },
    operation: { action: 'repay', repay: { shares: 10n ** 18n } },
    expected: ['permit'],
  },
  // blue.test.ts: behavior: full-repay sentinel enforces its quote horizon and funding cap
  {
    name: 'repay: full on a 5-day-old snapshot at the 2-hour horizon with 10% referral fee',
    position: { age: 5n * day },
    intent: {
      prerequisites: 'transactions',
      deadline: blueParityNow + 7_200n,
      referral: tenPercent,
    },
    operation: { action: 'repay', repay: { shares: maxUint256 } },
    expected: ['approve'],
  },
  // blue.test.ts: behavior: full-repay sentinel enforces its quote horizon and funding cap
  {
    name: 'repay: full on a 5-day-old snapshot at the 2-hour horizon, permit',
    position: { age: 5n * day },
    intent: { prerequisites: 'signatures', deadline: blueParityNow + 7_200n },
    operation: { action: 'repay', repay: { shares: maxUint256 } },
    expected: ['permit'],
  },
  // blue.test.ts: behavior: full repay allowance threshold uses the encoded maxRepayAssets
  {
    name: 'repay: full with allowance at the encoded maxRepayAssets',
    position: { age: 0n },
    intent: {
      prerequisites: 'transactions',
      allowance: { belowMaxRepayAssets: 0n },
      deadline: blueParityNow + 7_200n,
    },
    operation: { action: 'repay', repay: { shares: maxUint256 } },
    expected: [],
  },
  // blue.test.ts: behavior: full repay allowance threshold uses the encoded maxRepayAssets
  {
    name: 'repay: full with allowance one wei below the encoded maxRepayAssets',
    position: { age: 0n },
    intent: {
      prerequisites: 'transactions',
      allowance: { belowMaxRepayAssets: 1n },
      deadline: blueParityNow + 7_200n,
    },
    operation: { action: 'repay', repay: { shares: maxUint256 } },
    expected: ['approve'],
  },
  // repayWithdrawCollateral.test.ts: behavior: native repayment funds the full refund cap
  {
    name: 'repay: native full repay on a wNative loan market',
    market: WstethWethBlue,
    intent: { prerequisites: 'transactions' },
    operation: { action: 'repay', repay: { shares: maxUint256 }, native: true },
    expected: [],
  },
  // blue.test.ts: behavior: repay-only funding does not accrue to a multi-day health deadline
  {
    name: 'repay: 1 wei assets on near-overflow totals, 7-day deadline',
    position: {
      age: 0n,
      rateAtTarget: 100_000_000_000_000n,
      totals: nearOverflowTotals,
    },
    intent: { deadline: blueParityNow + 7n * day },
    operation: { action: 'repay', repay: { assets: 1n } },
    expected: [],
  },
  // blue.test.ts: [INV-05] %s validates the served chain exactly once
  {
    name: 'repay: native 1 wei wNative with calldata origin',
    market: WstethWethBlue,
    intent: { calldataOrigin: origin },
    operation: { action: 'repay', repay: { assets: 1n }, native: true },
    expected: [],
  },
  // blue.test.ts: behavior: debt-free %s skips deadline accrual but validates collateral amounts
  {
    name: 'repayWithdrawCollateral: all collateral of a debt-free position, 7-day deadline',
    position: {
      borrowShares: 0n,
      age: 0n,
      rateAtTarget: 100_000_000_000_000n,
      totals: nearOverflowTotals,
    },
    intent: {
      prerequisites: 'transactions',
      deadline: blueParityNow + 7n * day,
    },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: {},
      collateralAssets: 10n ** 24n,
    },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'repayWithdrawCollateral: 1 wei repay with collateral at deadline +30 minutes',
    intent: { prerequisites: 'transactions', deadline: blueParityNow + 1_800n },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 1n },
      collateralAssets: 10n ** 17n,
    },
    expected: ['approve', 'setAuthorization'],
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'repayWithdrawCollateral: 1 wei repay with collateral at deadline 2^48 - 1',
    intent: { deadline: (1n << 48n) - 1n },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 1n },
      collateralAssets: 10n ** 17n,
    },
    expected: [],
  },
  // blue.test.ts: behavior: $method signatures prepared on one handle finalize on a fresh handle
  {
    name: 'repayWithdrawCollateral: full with 1 wei collateral, permit and authorization signature',
    position: { age: 3_600n },
    intent: { prerequisites: 'signatures' },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { shares: maxUint256 },
      collateralAssets: 1n,
    },
    expected: ['permit', 'authorization'],
  },
  // blue.test.ts: behavior: full repay allowance threshold uses the encoded maxRepayAssets
  {
    name: 'repayWithdrawCollateral: full with 1 wei collateral and allowance at the encoded maxRepayAssets',
    position: { age: 0n },
    intent: {
      prerequisites: 'transactions',
      allowance: { belowMaxRepayAssets: 0n },
      deadline: blueParityNow + 7_200n,
    },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { shares: maxUint256 },
      collateralAssets: 1n,
    },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: behavior: full repay allowance threshold uses the encoded maxRepayAssets
  {
    name: 'repayWithdrawCollateral: full with 1 wei collateral and allowance one wei below the encoded maxRepayAssets',
    position: { age: 0n },
    intent: {
      prerequisites: 'transactions',
      allowance: { belowMaxRepayAssets: 1n },
      deadline: blueParityNow + 7_200n,
    },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { shares: maxUint256 },
      collateralAssets: 1n,
    },
    expected: ['approve', 'setAuthorization'],
  },
  // repayWithdrawCollateral.test.ts: behavior: native repayment funds the full refund cap
  {
    name: 'repayWithdrawCollateral: native full repay without collateral on a wNative loan market',
    market: WstethWethBlue,
    intent: { prerequisites: 'transactions' },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { shares: maxUint256 },
      collateralAssets: 0n,
      native: true,
    },
    expected: [],
  },
  // getBundlesTokenRequirements.test.ts: behavior: a token without a permit domain falls back to direct approval
  {
    name: 'repayWithdrawCollateral: 1 wei USDC repay without a permit domain, approval and authorization signature',
    intent: { prerequisites: 'signatures', permitDomain: 'missing' },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 1n },
      collateralAssets: 1n,
    },
    expected: ['approve', 'authorization'],
  },
  // blue.test.ts: behavior: repay-only funding does not accrue to a multi-day health deadline
  {
    name: 'repayWithdrawCollateral: 1 wei repay only on near-overflow totals, 7-day deadline',
    position: {
      age: 0n,
      rateAtTarget: 100_000_000_000_000n,
      totals: nearOverflowTotals,
    },
    intent: { deadline: blueParityNow + 7n * day },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 1n },
      collateralAssets: 0n,
    },
    expected: [],
  },
  // blue.test.ts: [INV-05] %s validates the served chain exactly once
  {
    name: 'repayWithdrawCollateral: native 1 wei repay with 1 wei collateral',
    market: WstethWethBlue,
    intent: { prerequisites: 'transactions' },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 1n },
      collateralAssets: 1n,
      native: true,
    },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: preserves reference time and metadata across whole-operation constructors
  {
    name: 'repayWithdrawCollateral: calldata origin with 10% referral fee',
    intent: {
      prerequisites: 'transactions',
      referral: tenPercent,
      calldataOrigin: origin,
    },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 10n ** 17n },
      collateralAssets: 10n ** 18n,
    },
    expected: ['approve', 'setAuthorization'],
  },
  // blue.bluePublicAllocatorRequirements.test.ts: supplyCollateralBorrow: requires collateral funding and Blue authorization only
  {
    name: 'supplyCollateralBorrow: 10% idle penalty, approval and authorization transaction',
    position: { borrowShares: 0n },
    intent: { prerequisites: 'transactions' },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 10n,
      borrowAssets: 100n,
      reallocations: [idleTenPercent],
      maxPenalty: MathLib.WAD / 10n,
    },
    expected: ['approve', 'setAuthorization'],
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'supplyCollateralBorrow: 1 wei collateral with borrow at deadline +30 minutes',
    intent: { prerequisites: 'signatures', deadline: blueParityNow + 1_800n },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: 10n ** 17n,
    },
    expected: ['permit', 'authorization'],
  },
  // blue.test.ts: ABI-bound supply errors now occur at handle construction
  {
    name: 'supplyCollateralBorrow: uint256 max collateral without borrow',
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: maxUint256,
      borrowAssets: 0n,
    },
    expected: [],
  },
  // getBundlesTokenRequirements.test.ts: behavior: a token without a permit domain falls back to direct approval
  {
    name: 'supplyCollateralBorrow: 1 wei USDC collateral without a permit domain, approval and authorization signature',
    market: usdcCollateral,
    intent: { prerequisites: 'signatures', permitDomain: 'missing' },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: 1n,
    },
    expected: ['approve', 'authorization'],
  },
  // blue.test.ts: [INV-05] %s validates the served chain exactly once
  {
    name: 'supplyCollateralBorrow: native 1 wei collateral with 1 wei borrow',
    market: WethUsdsBlue,
    intent: { prerequisites: 'transactions' },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: 1n,
      native: true,
    },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: behavior: %s rejects unapproved penalties before returning a handle
  {
    name: 'supplyCollateralBorrow: idle reallocation at its explicit penalty bound',
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: 10n,
      reallocations: [idleOneWeiPenalty],
      maxPenalty: 1n,
    },
    expected: [],
  },
  // blue.test.ts: preserves reference time and metadata across whole-operation constructors
  {
    name: 'supplyCollateralBorrow: calldata origin with 10% referral fee',
    intent: {
      prerequisites: 'transactions',
      referral: tenPercent,
      calldataOrigin: origin,
    },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 10n ** 18n,
      borrowAssets: 10n ** 18n,
    },
    expected: ['approve', 'setAuthorization'],
  },
  // blue.refinance.test.ts: default: builds a full-position BlueBundlesV1 refinance
  {
    name: 'refinance: into a higher-LLTV destination',
    operation: {
      action: 'refinance',
      destination: { ...emptyDestination, market: highLltvDestination },
    },
    expected: [],
  },
  // blue.test.ts: behavior: migration accepts a penalty above current source debt when healthy
  {
    name: 'refinance: full penalty above the current source debt',
    operation: {
      action: 'refinance',
      destination: emptyDestination,
      reallocations: [idleFullPenalty],
      maxPenalty: MathLib.WAD,
    },
    expected: [],
  },
  // blue.test.ts: behavior: %s rejects unapproved penalties before returning a handle
  {
    name: 'refinance: idle reallocation at its explicit penalty bound',
    intent: { prerequisites: 'transactions' },
    operation: {
      action: 'refinance',
      destination: emptyDestination,
      reallocations: [idleOneWeiPenalty],
      maxPenalty: 1n,
    },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: refinance health uses deadline +$horizon seconds
  {
    name: 'refinance: deadline +30 minutes, authorization signature',
    intent: { prerequisites: 'signatures', deadline: blueParityNow + 1_800n },
    operation: { action: 'refinance', destination: emptyDestination },
    expected: ['authorization'],
  },
  // blue.test.ts: error: migration health accrues source and destination debt
  {
    name: 'refinance: into a destination with existing debt',
    intent: { prerequisites: 'transactions' },
    operation: {
      action: 'refinance',
      destination: {
        market: destination,
        position: { ...emptyPosition, borrowShares: 10n ** 18n },
      },
    },
    expected: ['setAuthorization'],
  },
  // blue.test.ts: [INV-03] error: BorrowExceedsSafeLtvError on borrow and fee-bearing migration
  {
    name: 'refinance: 10% referral fee on ample collateral with calldata origin',
    intent: { referral: tenPercent, calldataOrigin: origin },
    operation: { action: 'refinance', destination: emptyDestination },
    expected: [],
  },
];

const entrypoints: readonly BlueOperation[] = [
  { action: 'supply', assets: 1n },
  { action: 'withdraw', assets: 1n },
  { action: 'supplyCollateralBorrow', collateralAssets: 1n, borrowAssets: 0n },
  {
    action: 'repayWithdrawCollateral',
    repay: { assets: 1n },
    collateralAssets: 0n,
  },
  { action: 'refinance', destination: emptyDestination },
];

const penaltyOperations = (shared: Shared): readonly BlueOperation[] => [
  { action: 'borrow', borrowAssets: 10n, ...shared },
  {
    action: 'supplyCollateralBorrow',
    collateralAssets: 1n,
    borrowAssets: 10n,
    ...shared,
  },
  { action: 'withdraw', assets: 10n, ...shared },
  { action: 'refinance', destination: emptyDestination, ...shared },
];

const otherMarketPosition = { market: destination };
const positionOperations: readonly BlueOperation[] = [
  { action: 'withdraw', assets: 1n },
  { action: 'supplyCollateralBorrow', collateralAssets: 0n, borrowAssets: 1n },
  {
    action: 'repayWithdrawCollateral',
    repay: { assets: 1n },
    collateralAssets: 0n,
  },
  { action: 'refinance', destination: emptyDestination },
];

/** Rejected entity input combinations; both paths must reject each one. */
export const blueRejectedCases: readonly BlueRejectedCase[] = [
  ...liquidityOperations(liquidity + 1n).map(({ name, operation }) => ({
    name: `${name}: one unit above the market liquidity`,
    errors: { entity: InsufficientBlueLiquidityError, plan: InsufficientBlueLiquidityError },
    position: illiquidPosition,
    operation,
  })),
  ...liquidityOperations(reallocatedLiquidity + 1n, liquidityReallocations).map(
    ({ name, operation }) => ({
      name: `${name}: one unit above the market liquidity plus the reallocated assets`,
      errors: { entity: InsufficientBlueLiquidityError, plan: InsufficientBlueLiquidityError },
      position: illiquidPosition,
      operation,
    }),
  ),
  // blue.test.ts: error: ChainIdMismatchError across all direct entrypoint paths
  ...entrypoints.map((operation) => ({
    name: `${operation.action}: client on another chain`,
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    intent: { wrongClientChain: true },
    operation,
  })),
  // blue.test.ts: error: ExpiredDeadlineError across all direct entrypoint paths
  ...entrypoints.map((operation) => ({
    name: `${operation.action}: deadline at the reference time`,
    errors: { entity: ExpiredDeadlineError, plan: ExpiredDeadlineError },
    intent: { deadline: blueParityNow },
    operation,
  })),
  // blue.test.ts: error: referral controls across all direct entrypoint paths
  ...entrypoints.flatMap((operation) => [
    {
      name: `${operation.action}: negative referral fee`,
      errors: { entity: NegativeInputError, plan: NegativeInputError },
      intent: { referral: { bps: -1, recipient } },
      operation,
    },
    {
      name: `${operation.action}: referral fee without a recipient`,
      errors: {
        entity: ReferralFeeRecipientMissingError,
        plan: ReferralFeeRecipientMissingError,
      },
      intent: { referral: { bps: 1, recipient: zeroAddress } },
      operation,
    },
    {
      name: `${operation.action}: referral fee above 10%`,
      errors: {
        entity: MidnightReferralFeePctExceededError,
        plan: InputExceedsMaxError,
      },
      intent: { referral: { bps: 1_001, recipient } },
      operation,
    },
  ]),
  // blue.test.ts: error: a wrong-chain RPC surfaces ChainIdMismatchError, not missing code
  {
    name: 'supply: RPC serving another chain',
    errors: { entity: ChainIdMismatchError, plan: ChainIdMismatchError },
    intent: { prerequisites: 'transactions', servedChainId: 8453 },
    operation: { action: 'supply', assets: 1n },
  },
  // blue.test.ts: behavior: %s rejects unapproved penalties before returning a handle
  ...penaltyOperations({ reallocations: [idleOneWeiPenalty] }).map((operation) => ({
    name: `${operation.action}: penalty without a penalty bound`,
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    operation,
  })),
  // blue.test.ts: behavior: %s rejects unapproved penalties before returning a handle
  ...penaltyOperations({
    reallocations: [idleTwoWeiPenalty],
    maxPenalty: 1n,
  }).map((operation) => ({
    name: `${operation.action}: penalty above its bound`,
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    operation,
  })),
  // blue.test.ts: behavior: %s rejects unapproved penalties before returning a handle
  ...penaltyOperations({
    reallocations: [idleZeroPenalty],
    maxPenalty: -1n,
  }).map((operation) => ({
    name: `${operation.action}: negative penalty bound`,
    errors: { entity: NegativeInputError, plan: NegativeInputError },
    operation,
  })),
  // blue.test.ts: behavior: %s rejects unapproved penalties before returning a handle
  ...penaltyOperations({
    reallocations: [idleZeroPenalty],
    maxPenalty: MathLib.WAD + 1n,
  }).map((operation) => ({
    name: `${operation.action}: penalty bound above 100%`,
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    operation,
  })),
  // blue.test.ts: error: MarketIdMismatchError across position-backed methods
  ...positionOperations.map((operation) => ({
    name: `${operation.action}: position in another market`,
    errors: { entity: MarketIdMismatchError, plan: MarketIdMismatchError },
    position: otherMarketPosition,
    operation,
  })),
  // blue.test.ts: error: AccrualPositionUserMismatchError across position-backed methods
  ...positionOperations.map((operation) => ({
    name: `${operation.action}: position of another user`,
    errors: {
      entity: AccrualPositionUserMismatchError,
      plan: AccrualPositionUserMismatchError,
    },
    position: { user: otherUser },
    operation,
  })),
  // blue.test.ts: error: MarketIdMismatchError across position-backed methods
  {
    name: 'refinance: destination position in the source market',
    errors: { entity: MarketIdMismatchError, plan: MarketIdMismatchError },
    operation: {
      action: 'refinance',
      destination: {
        market: destination,
        position: { ...emptyPosition, market: CbbtcUsdcBlue },
      },
    },
  },
  // blue.test.ts: error: AccrualPositionUserMismatchError across position-backed methods
  {
    name: 'refinance: destination position of another user',
    errors: {
      entity: AccrualPositionUserMismatchError,
      plan: AccrualPositionUserMismatchError,
    },
    operation: {
      action: 'refinance',
      destination: {
        market: destination,
        position: { ...emptyPosition, user: otherUser },
      },
    },
  },
  // supply.test.ts: error: NonPositiveInputError
  {
    name: 'supply: zero assets',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    operation: { action: 'supply', assets: 0n },
  },
  // blue.test.ts: ABI-bound supply errors now occur at handle construction
  {
    name: 'supply: assets above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    operation: { action: 'supply', assets: uint256Overflow },
  },
  // blue.test.ts: error: rejects $name before any RPC request
  {
    name: 'supply: snapshot of another market',
    errors: { entity: MarketIdMismatchError, plan: MarketIdMismatchError },
    position: { market: destination },
    operation: { action: 'supply', assets: 1n },
  },
  // validate.test.ts: should throw NativeAmountOnNonWNativeAssetError when asset is not wNative
  {
    name: 'supply: native funding on a non-wNative loan token',
    errors: {
      entity: NativeAmountOnNonWNativeAssetError,
      plan: NativeAmountOnNonWNativeAssetError,
    },
    operation: { action: 'supply', assets: 1n, native: true },
  },
  // blue.test.ts: [INV-07] error: supply, debt, and collateral bounds
  {
    name: 'withdraw: assets above the supply position',
    errors: {
      entity: WithdrawExceedsSupplyError,
      plan: WithdrawExceedsSupplyError,
    },
    position: { supplyShares: 10n, borrowShares: 0n },
    operation: { action: 'withdraw', assets: 1_000n },
  },
  // blue.test.ts: [INV-07] error: supply, debt, and collateral bounds
  {
    name: 'withdraw: shares above the supply position',
    errors: {
      entity: WithdrawSharesExceedSupplyError,
      plan: WithdrawSharesExceedSupplyError,
    },
    position: { supplyShares: 10n, borrowShares: 0n },
    operation: { action: 'withdraw', shares: 11n },
  },
  // blue.bluePublicAllocatorRequirements.test.ts: error: InputExceedsMaxError when allocator penalty exceeds share withdrawal assets
  {
    name: "withdraw: penalty above the share withdrawal's assets",
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    position: {
      supplyShares: 10n,
      borrowShares: 0n,
      totals: {
        supplyAssets: 1n,
        supplyShares: 10n,
        borrowAssets: 0n,
        borrowShares: 1n,
      },
    },
    operation: {
      action: 'withdraw',
      shares: 1n,
      reallocations: [idleTenPercent],
      maxPenalty: MathLib.WAD / 10n,
    },
  },
  // blue.test.ts: ABI-bound borrow, repay, and withdrawal errors now occur at handle construction
  {
    name: 'withdraw: shares above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    position: { supplyShares: uint256Overflow * 2n },
    operation: { action: 'withdraw', shares: uint256Overflow },
  },
  // blue.inputValidation.test.ts: error: simple wrappers reject non-positive active legs
  {
    name: 'supplyCollateral: zero collateral',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    operation: { action: 'supplyCollateral', collateralAssets: 0n },
  },
  // blue.inputValidation.test.ts: error: NegativeInputError propagates through simple wrappers
  {
    name: 'supplyCollateral: negative collateral',
    errors: { entity: NegativeInputError, plan: NegativeInputError },
    operation: { action: 'supplyCollateral', collateralAssets: -1n },
  },
  // blue.test.ts: ABI-bound supply errors now occur at handle construction
  {
    name: 'supplyCollateral: collateral above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    operation: {
      action: 'supplyCollateral',
      collateralAssets: uint256Overflow,
    },
  },
  // validate.test.ts: should throw NativeAmountOnNonWNativeAssetError when asset is not wNative
  {
    name: 'supplyCollateral: native funding on a non-wNative collateral token',
    errors: {
      entity: NativeAmountOnNonWNativeAssetError,
      plan: NativeAmountOnNonWNativeAssetError,
    },
    operation: {
      action: 'supplyCollateral',
      collateralAssets: 1n,
      native: true,
    },
  },
  // blue.inputValidation.test.ts: error: simple wrappers reject non-positive active legs
  {
    name: 'withdrawCollateral: zero collateral',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    operation: { action: 'withdrawCollateral', collateralAssets: 0n },
  },
  // blue.inputValidation.test.ts: error: NegativeInputError propagates through simple wrappers
  {
    name: 'withdrawCollateral: negative collateral',
    errors: { entity: NegativeInputError, plan: NonPositiveInputError },
    operation: { action: 'withdrawCollateral', collateralAssets: -1n },
  },
  // blue.test.ts: [INV-07] error: supply, debt, and collateral bounds
  {
    name: 'withdrawCollateral: above the collateral',
    errors: {
      entity: WithdrawExceedsCollateralError,
      plan: WithdrawExceedsCollateralError,
    },
    operation: {
      action: 'withdrawCollateral',
      collateralAssets: 10n ** 24n + 1n,
    },
  },
  // blue.test.ts: [INV-03] error: WithdrawMakesPositionUnhealthyError after collateral withdrawal
  {
    name: 'withdrawCollateral: leaves the position unhealthy',
    errors: {
      entity: WithdrawMakesPositionUnhealthyError,
      plan: WithdrawMakesPositionUnhealthyError,
    },
    position: { collateral: 2n * 10n ** 18n },
    operation: { action: 'withdrawCollateral', collateralAssets: 10n ** 18n },
  },
  // blue.test.ts: behavior: debt-free %s skips deadline accrual but validates collateral amounts
  {
    name: 'withdrawCollateral: above the collateral of a debt-free position, 7-day deadline',
    errors: {
      entity: WithdrawExceedsCollateralError,
      plan: WithdrawExceedsCollateralError,
    },
    position: {
      borrowShares: 0n,
      age: 0n,
      rateAtTarget: 100_000_000_000_000n,
      totals: nearOverflowTotals,
    },
    intent: { deadline: blueParityNow + 7n * day },
    operation: {
      action: 'withdrawCollateral',
      collateralAssets: 10n ** 24n + 1n,
    },
  },
  // blue.test.ts: %s health supports finite deadlines and unlimited sentinels
  {
    name: 'withdrawCollateral: unhealthy at a one-day deadline',
    errors: {
      entity: WithdrawMakesPositionUnhealthyError,
      plan: WithdrawMakesPositionUnhealthyError,
    },
    position: {
      age: 0n,
      rateAtTarget: 100_000_000_000_000n,
      collateral: 1_270_000_000_000_000_000n,
    },
    intent: { deadline: blueParityNow + day },
    operation: { action: 'withdrawCollateral', collateralAssets: 10n ** 17n },
  },
  // blue.inputValidation.test.ts: error: simple wrappers reject non-positive active legs
  {
    name: 'borrow: zero assets',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    operation: { action: 'borrow', borrowAssets: 0n },
  },
  // blue.inputValidation.test.ts: error: NegativeInputError propagates through simple wrappers
  {
    name: 'borrow: negative assets',
    errors: { entity: NegativeInputError, plan: NegativeInputError },
    operation: { action: 'borrow', borrowAssets: -1n },
  },
  // blue.test.ts: [INV-03] error: BorrowExceedsSafeLtvError on borrow and fee-bearing migration
  {
    name: 'borrow: above the buffered LLTV',
    errors: {
      entity: BorrowExceedsSafeLtvError,
      plan: BorrowExceedsSafeLtvError,
    },
    operation: { action: 'borrow', borrowAssets: 10n ** 24n },
  },
  // blue.test.ts: ABI-bound borrow, repay, and withdrawal errors now occur at handle construction
  {
    name: 'borrow: assets above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    position: { collateral: uint256Overflow * 100n },
    operation: { action: 'borrow', borrowAssets: uint256Overflow },
  },
  // blue.inputValidation.test.ts: error: simple wrappers reject non-positive active legs
  {
    name: 'repay: zero assets',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    operation: { action: 'repay', repay: { assets: 0n } },
  },
  // blue.inputValidation.test.ts: error: NegativeInputError propagates through simple wrappers
  {
    name: 'repay: negative assets',
    errors: { entity: NegativeInputError, plan: NonPositiveInputError },
    operation: { action: 'repay', repay: { assets: -1n } },
  },
  // blue.test.ts: [INV-07] error: supply, debt, and collateral bounds
  {
    name: 'repay: assets above the debt',
    errors: { entity: RepayExceedsDebtError, plan: RepayExceedsDebtError },
    operation: { action: 'repay', repay: { assets: 2n * 10n ** 18n } },
  },
  // blue.test.ts: [INV-07] error: supply, debt, and collateral bounds
  {
    name: 'repay: shares above the debt',
    errors: {
      entity: RepaySharesExceedDebtError,
      plan: RepaySharesExceedDebtError,
    },
    operation: { action: 'repay', repay: { shares: 10n ** 18n + 1n } },
  },
  // blue.test.ts: full repay with no debt fails in the shared funding stage at construction
  {
    name: 'repay: full with no debt',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    position: { borrowShares: 0n, age: 0n },
    operation: { action: 'repay', repay: { shares: maxUint256 } },
  },
  // blue.test.ts: behavior: full-repay sentinel enforces its quote horizon and funding cap
  {
    name: 'repay: full one second past the 2-hour horizon',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    position: { age: 5n * day },
    intent: { deadline: blueParityNow + 7_201n },
    operation: { action: 'repay', repay: { shares: maxUint256 } },
  },
  // blue.test.ts: behavior: repay-only funding does not accrue to a multi-day health deadline
  {
    name: 'repay: 1 share on near-overflow totals, 7-day deadline',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    position: {
      age: 0n,
      rateAtTarget: 100_000_000_000_000n,
      totals: nearOverflowTotals,
    },
    intent: { deadline: blueParityNow + 7n * day },
    operation: { action: 'repay', repay: { shares: 1n } },
  },
  // blue.test.ts: ABI-bound borrow, repay, and withdrawal errors now occur at handle construction
  {
    name: 'repay: assets above uint256',
    errors: { entity: InputExceedsMaxError, plan: InputExceedsMaxError },
    position: { borrowShares: uint256Overflow * 2n },
    operation: { action: 'repay', repay: { assets: uint256Overflow } },
  },
  // validate.test.ts: should throw NativeAmountOnNonWNativeAssetError when asset is not wNative
  {
    name: 'repay: native funding on a non-wNative loan token',
    errors: {
      entity: NativeAmountOnNonWNativeAssetError,
      plan: NativeAmountOnNonWNativeAssetError,
    },
    operation: { action: 'repay', repay: { assets: 1n }, native: true },
  },
  // blue.inputValidation.test.ts: error: MutuallyExclusiveRepayAmountsError on the combined route
  {
    name: 'repayWithdrawCollateral: both repay assets and shares',
    errors: {
      entity: MutuallyExclusiveRepayAmountsError,
      plan: MutuallyExclusiveRepayAmountsError,
    },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 1n, shares: 1n },
      collateralAssets: 0n,
    },
  },
  // repayWithdrawCollateral.test.ts: behavior: composes either leg independently and normalizes fees
  {
    name: 'repayWithdrawCollateral: no repay and no collateral',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: {},
      collateralAssets: 0n,
    },
  },
  // blue.test.ts: behavior: repay-only funding does not accrue to a multi-day health deadline
  {
    name: 'repayWithdrawCollateral: 1 wei collateral on near-overflow totals, 7-day deadline',
    errors: {
      entity: BlueErrors.TotalOverflow,
      plan: BlueErrors.TotalOverflow,
    },
    position: {
      age: 0n,
      rateAtTarget: 100_000_000_000_000n,
      totals: nearOverflowTotals,
    },
    intent: { deadline: blueParityNow + 7n * day },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 1n },
      collateralAssets: 1n,
    },
  },
  // blue.test.ts: behavior: debt-free %s skips deadline accrual but validates collateral amounts
  {
    name: 'repayWithdrawCollateral: above the collateral of a debt-free position',
    errors: {
      entity: WithdrawExceedsCollateralError,
      plan: WithdrawExceedsCollateralError,
    },
    position: { borrowShares: 0n },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: {},
      collateralAssets: 10n ** 24n + 1n,
    },
  },
  // blue.test.ts: [INV-03] error: WithdrawMakesPositionUnhealthyError after collateral withdrawal
  {
    name: 'repayWithdrawCollateral: 1 wei repay leaves the position unhealthy',
    errors: {
      entity: WithdrawMakesPositionUnhealthyError,
      plan: WithdrawMakesPositionUnhealthyError,
    },
    position: { collateral: 2n * 10n ** 18n },
    operation: {
      action: 'repayWithdrawCollateral',
      repay: { assets: 1n },
      collateralAssets: 10n ** 18n,
    },
  },
  // blue.inputValidation.test.ts: rejects zero legs before reading a throwing reallocation %s
  {
    name: 'supplyCollateralBorrow: no collateral and no borrow',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 0n,
      borrowAssets: 0n,
    },
  },
  // blue.inputValidation.test.ts: error: ReallocationsRequireBorrowError before reallocation mapping
  {
    name: 'supplyCollateralBorrow: reallocations without a borrow',
    errors: {
      entity: ReallocationsRequireBorrowError,
      plan: ReallocationsRequireBorrowError,
    },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: 0n,
      reallocations: [idleZeroPenalty],
    },
  },
  // blue.test.ts: clock and negative amount checks retain entity precedence before eager ABI bounds
  {
    name: 'supplyCollateralBorrow: negative borrow',
    errors: { entity: NegativeInputError, plan: NegativeInputError },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: -1n,
    },
  },
  // blue.test.ts: [INV-03] error: BorrowExceedsSafeLtvError on borrow and fee-bearing migration
  {
    name: 'supplyCollateralBorrow: borrow above the buffered LLTV',
    errors: {
      entity: BorrowExceedsSafeLtvError,
      plan: BorrowExceedsSafeLtvError,
    },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: 10n ** 24n,
    },
  },
  // validate.test.ts: should throw NativeAmountOnNonWNativeAssetError when asset is not wNative
  {
    name: 'supplyCollateralBorrow: native funding on a non-wNative collateral token',
    errors: {
      entity: NativeAmountOnNonWNativeAssetError,
      plan: NativeAmountOnNonWNativeAssetError,
    },
    operation: {
      action: 'supplyCollateralBorrow',
      collateralAssets: 1n,
      borrowAssets: 0n,
      native: true,
    },
  },
  // blue.refinance.test.ts: error: NonPositiveInputError when source borrow shares are $borrowShares
  {
    name: 'refinance: source without debt',
    errors: { entity: NonPositiveInputError, plan: NonPositiveInputError },
    position: { borrowShares: 0n },
    operation: { action: 'refinance', destination: emptyDestination },
  },
  // blue.refinance.test.ts: error: RefinanceSameMarketError
  {
    name: 'refinance: into the source market',
    errors: {
      entity: RefinanceSameMarketError,
      plan: RefinanceSameMarketError,
    },
    operation: {
      action: 'refinance',
      destination: { market: CbbtcUsdcBlue },
    },
  },
  // blue.refinance.test.ts: error: RefinanceTokenMismatchError for $field
  {
    name: 'refinance: destination with another loan token',
    errors: {
      entity: RefinanceTokenMismatchError,
      plan: RefinanceTokenMismatchError,
    },
    operation: {
      action: 'refinance',
      destination: { ...emptyDestination, market: usdtLoanDestination },
    },
  },
  // blue.refinance.test.ts: error: RefinanceTokenMismatchError for $field
  {
    name: 'refinance: destination with another collateral token',
    errors: {
      entity: RefinanceTokenMismatchError,
      plan: RefinanceTokenMismatchError,
    },
    operation: {
      action: 'refinance',
      destination: { ...emptyDestination, market: otherCollateralDestination },
    },
  },
  // blue.test.ts: [INV-03] error: BorrowExceedsSafeLtvError on borrow and fee-bearing migration
  {
    name: 'refinance: 10% referral fee on tight collateral',
    errors: {
      entity: BorrowExceedsSafeLtvError,
      plan: BorrowExceedsSafeLtvError,
    },
    position: { collateral: 1_228_000_000_000_000_000n },
    intent: { referral: tenPercent },
    operation: { action: 'refinance', destination: emptyDestination },
  },
];
