import { type MarketParams, MathLib } from '@morpho-org/blue-sdk';
import { _try } from '@morpho-org/morpho-ts';

import type { BlueLeverParams } from '../../actions/blue/lever.js';
import type {
  VaultV2BluePublicAllocatorOptions,
  VaultV2BlueReallocation,
} from '../../types/index.js';
import type { BlueLeverageData } from './blue.js';

import { getBlueBundlesV1PenaltyAssets } from '../../actions/blue/common.js';
import {
  validateLeverageIntentAmount,
  validateLeverageQuoteSlippage,
  validateLeverSlippage,
} from '../../actions/blue/leverageIntent.js';
import { LEVERAGE_MAX_REALLOCATION_PENALTY } from '../../helpers/constant.js';
import { computeLeverLimits, type LeverLimitsParams } from '../../helpers/leverage/limits.js';
import { validateLeveragePositionMarket } from '../../helpers/leverage/positionMarket.js';
import {
  resolveAllocatorCapHeadroom,
  resolveCapAccrualBuffer,
  resolveMaxWithdrawalUtilization,
} from '../../helpers/utilization.js';
import { validateAccrualPosition } from '../../helpers/validate.js';
import {
  InsufficientSharedLiquidityError,
  InvalidBigIntInputError,
  LeverageReallocationExceedsBorrowError,
  LeverageReallocationOutsideCapsError,
  NegativeInputError,
  ZeroExQuoteRequiredError,
} from '../../types/index.js';
import { VaultV2BlueReallocationData } from '../vaultV2BlueReallocationData.js';

/**
 * Planning rounds of a Lever. A padded plan usually settles in the first round; when the vaults can
 * fund only the unpadded borrow, each round closes the gap to the self-covering borrow at least
 * a hundredfold (the penalty rate is at most 1%), so 32 rounds settle any `uint256` borrow.
 */
const LEVER_REALLOCATION_PLAN_ROUNDS = 32;

/**
 * Keeps the leading legs of a plan until they move `budget` assets, trimming the last kept leg. The
 * planner sizes its free legs toward a 90% utilization target and can move more than the borrow,
 * which the leverage guard refuses; every plan covers the borrow's shortfall, which never exceeds
 * the borrow, so the trimmed plan still covers it, and its later, penalized legs shrink first.
 */
const capLeverReallocations = (
  reallocations: readonly VaultV2BlueReallocation[],
  budget: bigint,
): readonly VaultV2BlueReallocation[] => {
  const capped: VaultV2BlueReallocation[] = [];
  let remaining = budget;
  for (const reallocation of reallocations) {
    if (remaining === 0n) {
      break;
    }
    const assets = MathLib.min(reallocation.assets, remaining);
    capped.push(assets === reallocation.assets ? reallocation : { ...reallocation, assets });
    remaining -= assets;
  }
  return capped;
};

/**
 * Trims a planned Lever to the borrow the market's liquidity leaves uncovered.
 */
const trimLeverReallocations = ({
  planned,
  borrow,
  liquidity,
}: {
  readonly planned: readonly VaultV2BlueReallocation[];
  readonly borrow: bigint;
  readonly liquidity: bigint;
}): readonly VaultV2BlueReallocation[] =>
  capLeverReallocations(planned, MathLib.zeroFloorSub(borrow, liquidity));

/**
 * Base units below the bisected amount that a cap-breaking Lever leg scans for a smaller accepted amount,
 * the window the planner gives its own shared-cap search.
 */
const LEVER_CAP_SEARCH_STEPS = 1_024n;

/**
 * Checks a trimmed Lever plan against the vaults' caps by replaying it at the data block. A leg
 * trimmed below the amount the planner chose can break a shared relative cap that a larger move
 * meets, because the larger move donates a larger penalty and lifts the cap. Each leg that breaks a
 * cap is raised to an amount that keeps it and every earlier leg within the caps: its planned amount
 * must, a bisection between the trimmed and planned amounts narrows it to an accepted amount, and a scan of
 * the `LEVER_CAP_SEARCH_STEPS` amounts below that one takes the smallest the replay accepts, since share
 * rounding can make a cap accept an amount below one it refuses. The raised plan must still move no more
 * than the borrow it needs.
 *
 * @throws {LeverageReallocationOutsideCapsError} when a leg breaks a cap even at its planned amount.
 * @throws {LeverageReallocationExceedsBorrowError} when the raised plan moves more than the borrow it needs.
 */
const fitLeverReallocationCaps = ({
  planned,
  trimmed,
  getBorrow,
  findOutsideCaps,
  findFittingAssets,
}: {
  readonly planned: readonly VaultV2BlueReallocation[];
  readonly trimmed: readonly VaultV2BlueReallocation[];
  readonly getBorrow: (legs: readonly VaultV2BlueReallocation[]) => bigint;
  readonly findOutsideCaps: (
    legs: readonly VaultV2BlueReallocation[],
  ) => VaultV2BlueReallocation | undefined;
  readonly findFittingAssets: (search: {
    readonly reallocations: readonly VaultV2BlueReallocation[];
    readonly reallocation: VaultV2BlueReallocation;
    readonly amounts: Iterable<bigint>;
  }) => bigint | undefined;
}): readonly VaultV2BlueReallocation[] => {
  let legs = trimmed;
  for (let outside = findOutsideCaps(legs); outside != null; outside = findOutsideCaps(legs)) {
    const broken = outside;
    const index = legs.indexOf(broken);
    const earlier = legs.slice(0, index);
    const fits = (amounts: Iterable<bigint>) =>
      findFittingAssets({
        reallocations: earlier,
        reallocation: broken,
        amounts,
      });
    /* v8 ignore next: every leg keeps its planned leg's from and to objects, so the lookup always matches. */
    const plannedAssets =
      planned.find(({ from, to }) => from === broken.from && to === broken.to)?.assets ??
      broken.assets;
    if (plannedAssets <= broken.assets || fits([plannedAssets]) == null) {
      throw new LeverageReallocationOutsideCapsError({
        vault: broken.vault,
        assets: broken.assets,
      });
    }
    let low = broken.assets;
    let high = plannedAssets;
    while (high - low > 1n) {
      const middle = (low + high) / 2n;
      if (fits([middle]) == null) {
        low = middle;
      } else {
        high = middle;
      }
    }
    // Share rounding can make a shared cap accept an amount below one it refuses, so the bisection
    // may skip a smaller fit: scan the window below its result upward, in one replay of the earlier legs.
    const scanFrom = MathLib.max(broken.assets + 1n, high - LEVER_CAP_SEARCH_STEPS);
    const window = function* () {
      for (let assets = scanFrom; assets < high; assets++) {
        yield assets;
      }
    };
    const assets = fits(window()) ?? high;
    legs = legs.map((leg, i) => (i === index ? { ...leg, assets } : leg));
  }
  const total = legs.reduce((sum, { assets }) => sum + assets, 0n);
  const maxBorrowAssets = getBorrow(legs);
  if (total > maxBorrowAssets) {
    throw new LeverageReallocationExceedsBorrowError({
      total,
      maxBorrowAssets,
    });
  }
  return legs;
};

/**
 * Plans the Vault V2 BluePublicAllocator reallocations of a Lever with `VaultV2BlueReallocationData`.
 * The borrow is the penalty-free borrow plus the plan's own penalty. A market whose liquidity covers
 * the penalty-free borrow needs no reallocation. Otherwise each plan is sized for the borrow plus its
 * penalty tail at the `maxPenalty` ceiling, or for the unpadded borrow when the vaults cannot fund
 * that, then trimmed to the part of the borrow the market's liquidity leaves uncovered: trimming
 * lowers the penalty and so the borrow, until the two agree. A plan that needs more than it was sized for is replanned,
 * at most 32 rounds; `blueLever` refuses a last plan that leaves the market short of the borrow and
 * reruns the price and LTV checks on the final plan. The trimmed plan is replayed against the vaults'
 * caps first: a trimmed leg that breaks one is raised toward its planned amount, to the smallest
 * amount the replay accepts.
 */
const planLeverReallocations = ({
  marketParams,
  leverageData,
  options,
  limits,
}: {
  readonly marketParams: MarketParams;
  readonly leverageData: BlueLeverageData;
  readonly options: VaultV2BluePublicAllocatorOptions | undefined;
  readonly limits: Omit<LeverLimitsParams, 'penaltyAssets'>;
}): readonly VaultV2BlueReallocation[] => {
  if (
    options?.enabled === false ||
    Object.keys(leverageData.reallocationData.vaults).length === 0
  ) {
    return [];
  }
  const maxPenalty = MathLib.min(
    options?.maxPenalty ?? LEVERAGE_MAX_REALLOCATION_PENALTY,
    LEVERAGE_MAX_REALLOCATION_PENALTY,
  );
  // Every round replans with the same allowlist, so a one-shot iterable is read once.
  const reallocatableVaults =
    options?.reallocatableVaults == null ? undefined : [...options.reallocatableVaults];
  // The price and LTV checks only tighten as the penalty grows, so they run once here on the
  // penalty-free borrow; `blueLever` reruns them on the final plan. Sizing below is arithmetic: the
  // borrow is the penalty-free borrow plus the plan's penalty.
  const borrowWithoutPenalty = computeLeverLimits({
    ...limits,
    penaltyAssets: 0n,
  }).maxBorrowAssets;
  const getBorrow = (legs: readonly VaultV2BlueReallocation[]) =>
    borrowWithoutPenalty + getBlueBundlesV1PenaltyAssets(legs);
  const { liquidity } = leverageData.position.market;
  const fit = (
    planned: readonly VaultV2BlueReallocation[],
    trimmed: readonly VaultV2BlueReallocation[],
  ) =>
    fitLeverReallocationCaps({
      planned,
      trimmed,
      getBorrow,
      findOutsideCaps: (legs) =>
        leverageData.reallocationData.findVaultV2BlueReallocationOutsideCaps({
          marketId: marketParams.id,
          reallocations: legs,
          timestamp: leverageData.block.timestamp,
          capAccrualBuffer: options?.capAccrualBuffer,
        }),
      findFittingAssets: (search) =>
        leverageData.reallocationData.findVaultV2BlueReallocationFittingAssets({
          ...search,
          marketId: marketParams.id,
          timestamp: leverageData.block.timestamp,
          capAccrualBuffer: options?.capAccrualBuffer,
        }),
    });
  const trim = (planned: readonly VaultV2BlueReallocation[], borrow: bigint) =>
    trimLeverReallocations({
      planned,
      borrow,
      liquidity,
    });
  const plan = (data: VaultV2BlueReallocationData) => {
    if (borrowWithoutPenalty <= liquidity) {
      return [];
    }
    const planBorrow = (amount: bigint) =>
      data.computeVaultV2BlueReallocations(marketParams.id, {
        ...options,
        reallocatableVaults,
        timestamp: leverageData.block.timestamp,
        maxPenalty,
        operation: { type: 'borrow', amount },
      }).reallocations;
    // Each plan is first sized for the borrow plus its whole penalty tail at the `maxPenalty`
    // ceiling, then trimmed back down; when the vaults cannot fund that padding, the unpadded
    // borrow is planned instead.
    const pad = (borrow: bigint, tail: bigint) =>
      borrow + MathLib.mulDivUp(tail, maxPenalty, MathLib.WAD - maxPenalty);
    let unpadded = borrowWithoutPenalty;
    let target = pad(borrowWithoutPenalty, borrowWithoutPenalty);
    let planned: readonly VaultV2BlueReallocation[] = [];
    let reallocations: readonly VaultV2BlueReallocation[] = [];
    for (let round = 0; round < LEVER_REALLOCATION_PLAN_ROUNDS; round++) {
      const padded = _try(() => planBorrow(target), InsufficientSharedLiquidityError);
      const sizedFor = padded === undefined ? unpadded : target;
      planned = padded ?? planBorrow(unpadded);
      // The plan is trimmed for the borrow it was sized for. A smaller borrow lowers the penalty, so
      // the borrow it needs falls until the plan, trimmed for that borrow, needs exactly that borrow.
      let borrow = sizedFor;
      reallocations = trim(planned, borrow);
      let needed = getBorrow(reallocations);
      while (needed < borrow) {
        borrow = needed;
        reallocations = trim(planned, borrow);
        needed = getBorrow(reallocations);
      }
      if (needed === borrow) {
        return fit(planned, reallocations);
      }
      unpadded = needed;
      target = pad(needed, needed - sizedFor);
    }
    return fit(planned, reallocations);
  };

  // Lever plans ignore Blue's loan-token balance by choice, so the planner's flash-loan funding check never
  // refuses a Lever. ZeroExLeverageBundlesV1 still flash-loans `penaltyAssets - loanAssets` from Blue when the
  // penalty exceeds the deposit, so a Lever that pays a penalty can revert onchain when Blue is short of cash.
  const { reallocationData } = leverageData;
  return plan(
    Object.values(reallocationData.blueBalances).every((balance) => balance == null)
      ? reallocationData
      : new VaultV2BlueReallocationData({
          ...reallocationData,
          blueBalances: {},
        }),
  );
};

/** @internal Lever intent with the entity's one-block allocator snapshot and automatic planning options. */
export type PlannedLeverArgs = Omit<BlueLeverParams['args'], 'leverageData' | 'reallocations'> & {
  readonly leverageData: BlueLeverageData;
  readonly reallocationOptions?: Omit<VaultV2BluePublicAllocatorOptions, 'timestamp'>;
};

/** @internal Validates the planning inputs and resolves the allocator legs for a Lever. */
export function resolveLeverArgs(
  marketParams: MarketParams,
  { reallocationOptions, ...args }: PlannedLeverArgs,
): BlueLeverParams['args'] {
  const { collateralAssets, loanAssets, leverageData, quote, slippage, userAddress } = args;
  // The planner computes limits from the snapshot before `blueLever`, so the snapshot's market and
  // user and the intent are checked first to throw the same typed error with planning on or off.
  validateAccrualPosition({
    positionData: leverageData.position,
    expectedMarketId: marketParams.id,
    expectedUser: userAddress,
  });
  validateLeveragePositionMarket(leverageData.position, marketParams);
  validateLeverageIntentAmount('collateralAssets', collateralAssets);
  validateLeverageIntentAmount('loanAssets', loanAssets);
  // Checked before the quote's slippage, so a requote advice never names a slippage the quote fetch refuses.
  validateLeverSlippage(slippage);
  if (quote == null) {
    throw new ZeroExQuoteRequiredError({ operation: 'lever' });
  }
  validateLeverageQuoteSlippage({
    operation: 'lever',
    slippage,
    quoteSlippage: quote.slippage,
  });
  const maxPenalty = reallocationOptions?.maxPenalty;
  if (maxPenalty !== undefined && typeof maxPenalty !== 'bigint') {
    throw new InvalidBigIntInputError('reallocationOptions.maxPenalty', maxPenalty);
  }
  // Refused here so a bad setting fails on a liquid market too, where planning returns early.
  if (maxPenalty !== undefined && maxPenalty < 0n) {
    throw new NegativeInputError('reallocationOptions.maxPenalty', maxPenalty);
  }
  const { capAccrualBuffer, allocatorCapHeadroom, maxWithdrawalUtilization } =
    reallocationOptions ?? {};
  for (const [field, value] of [
    ['reallocationOptions.allocatorCapHeadroom', allocatorCapHeadroom],
    ['reallocationOptions.maxWithdrawalUtilization', maxWithdrawalUtilization],
  ] as const) {
    if (value !== undefined && typeof value !== 'bigint') {
      throw new InvalidBigIntInputError(field, value);
    }
  }
  if (capAccrualBuffer != null) {
    try {
      BigInt(capAccrualBuffer);
    } catch {
      throw new InvalidBigIntInputError('reallocationOptions.capAccrualBuffer', capAccrualBuffer);
    }
  }
  resolveCapAccrualBuffer(reallocationOptions?.capAccrualBuffer);
  resolveAllocatorCapHeadroom(reallocationOptions?.allocatorCapHeadroom);
  resolveMaxWithdrawalUtilization(reallocationOptions?.maxWithdrawalUtilization);
  const reallocations = planLeverReallocations({
    marketParams,
    leverageData,
    options: reallocationOptions,
    limits: {
      intent: { collateralAssets, loanAssets },
      quote,
      slippage,
      leverageData,
    },
  });
  return { ...args, reallocations };
}
