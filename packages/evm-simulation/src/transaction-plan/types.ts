import type { TransactionPlan } from '@morpho-org/morpho-sdk';
import type { TransactionPlanIntent } from '@morpho-org/morpho-sdk';
import type { Address, BlockTag, Hex } from 'viem';

import type { SimulationPackageError } from '../errors.js';
import type { StateBlock } from '../params.js';
import type { VerifiedSimulationInputResult } from '../result.js';
import type { AccountAssetChanges, RawLog } from '../types.js';
import type { SimulationWarning } from '../warnings.js';

/**
 * Input to `simulateTransactionPlan`.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanSimulationParams {
  /** The plan to simulate, as prepared by morpho-sdk; it is never modified. */
  readonly plan: TransactionPlan;
  /**
   * The original intent the plan was prepared from: the morpho-sdk prepare function's name without
   * `prepare` and the `params` passed to it, such as
   * `{ type: "vaultV2Deposit", params }` for `prepareVaultV2Deposit(client, params)`, with
   * `params.now` set to the time the plan was prepared at (see `normalizeTransactionPlanIntent`).
   * Required. The plan must hold exactly the terms morpho-sdk rebuilds from it
   * (`"intentMismatch"` otherwise), and the `simulate` limits come from it alone
   * (`toTransactionPlanIntentLimits`), never from the plan's steps.
   */
  readonly intent: TransactionPlanIntent;
  /**
   * Optional constraints added to the intent's: bounds on the account's net token changes and
   * Blue position change, checked against the run's outcome. They only tighten; they never replace
   * or loosen the intent's limits, and `"none"`, `simulate` limits or unknown keys are rejected.
   * To simulate with limits of your own, call `simulate`.
   */
  readonly limits?: TransactionPlanConstraints;
  /**
   * Simulate the plan before it is signed, with `simulate`'s `mode: "preview"`: steps are built
   * without their signature references, and each signature request is passed to `simulate` as an
   * authorization it prepares as a simulated approval or Morpho authorization before the steps.
   * Signatures already attached are still validated, then left out of the simulated calldata.
   * Every preparation runs before the first step, so an approval step on the same allowance as a
   * permit, or two permits on one allowance, can make preview revert where the signed run passes,
   * and a Morpho authorization already set onchain makes its prepared `setAuthorization` revert;
   * simulate the signed plan, or prepare the plan again, in those cases.
   * Defaults to `false`, which requires every request to be signed and runs `mode: "final"`.
   */
  readonly preview?: boolean;
  /**
   * Optional view calls run after the last step, at the simulated state, for app review screens
   * (a Morpho `position` or `market`, say). At most 64; each is `{ to, data }` only. They run
   * through Multicall3 `aggregate3`, so `msg.sender` is Multicall3 and a reverting read reports
   * `success: false` instead of failing the run. A view call takes no part in limits, effects or
   * the approval allowlist. A call that writes state is not prevented: `simulate`'s after-bundle
   * balance, position and retention reads run after it and see what it wrote, so it can change
   * what the limits measure. Pass only trusted view calls.
   */
  readonly reads?: readonly TransactionPlanReadCall[];
  /**
   * Optional view calls run before the first step, after the plan's own reads and, in preview,
   * after `simulate`'s preparations; same shape and rules as `reads`. A call that writes state is
   * seen by the steps and by every check after it, so pass only trusted view calls.
   */
  readonly readsBefore?: readonly TransactionPlanReadCall[];
  /** Optional caller-supplied state block; cannot be combined with `blockNumber`. */
  readonly block?: StateBlock;
  /** Optional pinned block number or tag other than `"pending"`; defaults to `latest`. */
  readonly blockNumber?: bigint | Exclude<BlockTag, 'pending'>;
}

/**
 * A bound on a change, in base units: `min` is a floor and `max` a cap, both inclusive.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanBound {
  readonly min?: bigint;
  readonly max?: bigint;
}

/**
 * Constraints a caller adds to the limits derived from the intent, checked against the outcome of
 * a successful run; a broken one fails as `"constraintViolated"` with the outcome kept.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanConstraints {
  /**
   * Bounds on the plan account's net change of tokens, one entry per token (`ethAddress` for
   * native ETH, as in the outcome): a negative change is a payment.
   */
  readonly tokenDeltas?: readonly (TransactionPlanBound & { readonly token: Address })[];
  /** Bounds on the plan account's position change in a Blue intent's market. */
  readonly bluePosition?: {
    readonly supplyShares?: TransactionPlanBound;
    readonly borrowShares?: TransactionPlanBound;
    readonly collateral?: TransactionPlanBound;
  };
}

/**
 * One caller view call run inside the simulated bundle.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanReadCall {
  /** Contract to call. */
  readonly to: Address;
  /** Encoded calldata. */
  readonly data: Hex;
}

/**
 * Result of one caller read, in input order.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanReadResult {
  /** `false` when the call reverted; `returnData` then holds the revert data. */
  readonly success: boolean;
  readonly returnData: Hex;
}

/**
 * Net change of one account's Blue position in one market over the whole bundle, decoded from
 * Morpho's events. Liquidations are not decoded.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface BluePositionDelta {
  readonly marketId: Hex;
  readonly account: Address;
  readonly supplyShares: bigint;
  readonly borrowShares: bigint;
  readonly collateral: bigint;
}

/**
 * Net change of the signer's Midnight position in one market the plan touches, read before and
 * after the bundle.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface MidnightPositionDelta {
  readonly marketId: Hex;
  readonly account: Address;
  readonly credit: bigint;
  readonly debt: bigint;
  /** One entry per configured collateral index, in index order. */
  readonly collateral: readonly bigint[];
}

/**
 * A grant the plan's steps or signature requests give, read before and after the bundle.
 * `after` is what stays open once the plan has run.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export type TransactionPlanGrant =
  | {
      readonly type: 'midnightRootRatification';
      readonly contract: Address;
      readonly owner: Address;
      readonly root: Hex;
      readonly before: boolean;
      readonly after: boolean;
    }
  | {
      readonly type: 'erc20Allowance';
      readonly token: Address;
      readonly owner: Address;
      readonly spender: Address;
      readonly before: bigint;
      readonly after: bigint;
    }
  | {
      readonly type: 'morphoAuthorization' | 'midnightAuthorization' | 'midnightSubRatifier';
      /** Authorization contract. */
      readonly contract: Address;
      readonly owner: Address;
      readonly authorized: Address;
      readonly before: boolean;
      readonly after: boolean;
    };

/**
 * One plan step as executed, aligned with `plan.steps`.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanCall {
  readonly stepId: string;
  readonly label: string;
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
  readonly gasUsed: bigint;
  readonly logs: readonly RawLog[];
}

/**
 * What a plan did when simulated, decoded from the bundle's transfers, events and reads.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export interface TransactionPlanOutcome {
  /** Net token changes per account, native ETH under viem's `ethAddress`. */
  readonly tokenDeltas: readonly AccountAssetChanges[];
  /** Non-zero Blue position changes per market and account, sorted by market then account. */
  readonly bluePositions: readonly BluePositionDelta[];
  /** Midnight position changes for the adapter on allocator redemption and the signer otherwise. */
  readonly midnightPositions: readonly MidnightPositionDelta[];
  /**
   * Every grant the plan's steps and signature requests give, with its value before and after. In
   * preview, a signature request's grant is read after `simulate` prepares it, so its `before` is
   * the prepared value; `result.verification.authorizations` lists the grants the signatures open.
   */
  readonly grants: readonly TransactionPlanGrant[];
  /** The executed steps, in plan order. */
  readonly calls: readonly TransactionPlanCall[];
}

/**
 * Report returned by `simulateTransactionPlan`. Read `outcome` only after `ok`, or on a failed
 * report when execution produced one.
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 */
export type TransactionPlanSimulationReport =
  | {
      readonly ok: true;
      readonly outcome: TransactionPlanOutcome;
      /** The underlying `simulate` result. */
      readonly result: VerifiedSimulationInputResult;
      /** Frozen non-blocking diagnostics, always present; inspect before signing. */
      readonly warnings: readonly SimulationWarning[];
      /** One result per `reads` call, in input order, when `reads` was passed. */
      readonly reads?: readonly TransactionPlanReadResult[];
      /** One result per `readsBefore` call, in input order, when `readsBefore` was passed. */
      readonly readsBefore?: readonly TransactionPlanReadResult[];
    }
  | {
      readonly ok: false;
      /** Every blocking failure, in pipeline order. */
      readonly failures: readonly SimulationPackageError[];
      readonly warnings: readonly SimulationWarning[];
      /** Present when the bundle executed and its outcome could be decoded. */
      readonly outcome?: TransactionPlanOutcome;
      /** Present when `reads` was passed and the run reached them. */
      readonly reads?: readonly TransactionPlanReadResult[];
      /** Present when `readsBefore` was passed and the run reached them. */
      readonly readsBefore?: readonly TransactionPlanReadResult[];
    };
