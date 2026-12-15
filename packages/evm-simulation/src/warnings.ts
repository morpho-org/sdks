import type { Address, Hex } from 'viem';

import { deepFreeze } from '@morpho-org/morpho-ts';

/**
 * Why a ZeroExLeverageBundlesV1 swap's 0x Settler is not verified at the simulation block: its call or `swapData` does
 * not decode as an AllowanceHolder `exec` call (`malformedSwapData`), the Settler payload `exec` forwards does not
 * decode as Settler `execute` (`settlerUndecodable`), the registry's `ownerOf(2)` reverts (`paused`) or a lookup
 * returns no data or data too short to decode (`registryUnreadable`), the operator is neither the current nor the previous Settler
 * (`notOfficial`), or the target is not the operator (`operatorTargetMismatch`).
 */
export type ZeroExSettlerUnverifiedReason =
  | 'malformedSwapData'
  | 'settlerUndecodable'
  | 'paused'
  | 'registryUnreadable'
  | 'notOfficial'
  | 'operatorTargetMismatch';

/** Non-blocking simulation diagnostic. Context uses token base units and transaction indexes. */
export type SimulationWarning = {
  readonly severity: 'warn';
  readonly chainId: number;
  readonly message: string;
} & (
  | {
      readonly code: 'UNEXPECTED_TOKEN_TRANSFER';
      readonly token: Address;
      readonly sender: Address;
      readonly recipients: readonly Address[];
    }
  | {
      readonly code: 'UNEXPECTED_POSITION_CHANGE';
      readonly protocol: 'Blue' | 'Midnight';
      readonly event: string;
      readonly marketId?: Hex;
      readonly owner: Address;
    }
  | {
      readonly code: 'RETENTION_CHECK_SKIPPED';
      readonly reason: 'unsupported-chain' | 'missing-restricted-addresses';
    }
  | {
      readonly code: 'BUNDLES_BALANCE_SWEPT';
      readonly address: Address;
      readonly token: Address;
      readonly netSwept: bigint;
    }
  | {
      readonly code: 'MALFORMED_TRANSFER_LOG';
      readonly address: Address;
      readonly topics: readonly Hex[];
      readonly data: Hex;
      readonly txIdx: number;
      readonly reason: string;
    }
  | {
      readonly code: 'WRAPPED_NATIVE_DEDUP_MISS';
      readonly token: Address;
      readonly kind: 'mint' | 'burn';
      readonly txIdx: number;
      readonly data: Hex;
    }
  | {
      readonly code: 'ZERO_EX_SETTLER_UNVERIFIED';
      /** Why the swap's 0x Settler is not verified. The warning never blocks the run itself; another failure still can. */
      readonly reason: ZeroExSettlerUnverifiedReason;
      readonly txIdx: number;
      /** Settler AllowanceHolder approves, or `null` when `swapData` does not decode. */
      readonly operator: Address | null;
      /** Contract AllowanceHolder calls, or `null` when `swapData` does not decode. */
      readonly target: Address | null;
    }
  | {
      readonly code: 'LEVERAGE_EXIT_ORACLE_DEVIATION';
      /** The ZeroExLeverageBundlesV1 exit the warning is about. The warning never blocks the run itself. */
      readonly operation: 'delever' | 'close';
      readonly txIdx: number;
      /** Oracle of the exit's market, or `null` when the exit's arguments do not decode. */
      readonly oracle: Address | null;
      /**
       * Worst signed swap price, loan token per collateral token scaled by `ORACLE_PRICE_SCALE` and rounded down, or
       * `null` when the deviation cannot be computed.
       */
      readonly worstPrice: bigint | null;
      /** Oracle `price()` at the simulation block, or `null` when the deviation cannot be computed. */
      readonly oraclePrice: bigint | null;
      /**
       * How far the worst price is below the oracle price, WAD-scaled and rounded up, or `null` when it cannot be
       * computed: the arguments do not decode, no collateral is sold, or the oracle gives no price or a zero price.
       */
      readonly deviation: bigint | null;
      /** morpho-sdk's `LEVERAGE_EXIT_ORACLE_DEVIATION_WARNING` (15%, WAD-scaled), the deviation above which the warning is added. */
      readonly threshold: bigint;
    }
  | {
      readonly code: 'WRAPPED_NATIVE_MIRROR_DETECTED';
      readonly token: Address;
      readonly kind: 'mint' | 'burn';
      readonly txIdx: number;
      readonly data: Hex;
    }
);

/**
 * Copy and recursively freeze plain diagnostic data without mutating its source.
 * @param warning - Diagnostic context, never an Error instance.
 * @returns An independently frozen warning.
 * @internal
 */
export function freezeWarning(warning: SimulationWarning): SimulationWarning {
  return deepFreeze(structuredClone(warning));
}
