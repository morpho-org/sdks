import type { Address, Chain, Client, Hex, Transport } from 'viem';

// What the caller passes into `simulate()` besides the request.

/**
 * A viem client the caller owns, with `chain` set. Its transport must support
 * `eth_simulateV1`; the simulated chain is `client.chain.id`. The SDK sets no
 * retry policy or per-request timeout; `options.timeoutMs` bounds the whole
 * simulation.
 */
export type SimulationClient = Client<Transport, Chain>;

/** Optional settings for one `simulate()` call. */
export interface SimulationOptions {
  /** @deprecated Ignored. Read `report.warnings` instead; will be removed in a future major after the coexistence minor. */
  readonly logger?: SimulationLogger;
  /**
   * Whole-simulation deadline in milliseconds (default 5000). After it passes,
   * no further read starts and the report fails with `RpcTransportError`. It
   * does not abort a request already sent by the caller's transport, so set the
   * transport's own `timeout` to at most this value.
   */
  readonly timeoutMs?: number;
  /**
   * Block overrides forwarded to `eth_simulateV1` as the simulated block's
   * `blockOverrides`. Omitted fields leave the node's defaults untouched.
   */
  readonly blockOverrides?: {
    /** Gas limit of the simulated block. Omitted: no gas limit override is sent. */
    readonly gasLimit?: bigint;
  };
  /**
   * Gas limit sent as `gas` on every simulated call (state reads, preparations,
   * `assertBefore`/`assertAfter` assertions and user transactions). Omitted:
   * user transactions, preparations and assertions carry no `gas` and the node
   * applies its default (150M per call on Monad, regardless of
   * `blockOverrides.gasLimit`); SDK-inserted balance and position reads carry at
   * most 1,000,000 gas each and, together, 15,000,000 or half the pinned block's gas
   * limit (15,000,000 if the node omits it), whichever is less (none when that
   * gives a read under 100,000) unless
   * `blockOverrides.gasLimit` is set. When set, it is sent on every call,
   * including retention reads, so calls × `callGasLimit` must fit the node's
   * total (on Monad, its 1.6B simulation cap).
   *
   * A call that needs more gas than this runs out of gas and is reported as a
   * revert or a read/assertion failure, not as a configuration error, so set it
   * above the heaviest expected call. On geth-style nodes it must also fit in
   * the gas left in the simulated block (the block gas limit minus the gas used
   * by earlier calls); otherwise the node rejects the whole request.
   */
  readonly callGasLimit?: bigint;
  /**
   * Whether a simulated successor block's `parentHash` must equal the pinned
   * state block hash. Block number and timestamp checks always run.
   * Omitted: on everywhere except Stable (988), whose nodes report a
   * `parentHash` that never matches the pinned block.
   */
  readonly parentHashCheck?: boolean;
}

/**
 * Legacy logger interface for simulation callers.
 *
 * @deprecated Ignored by the SDK. Read `report.warnings` instead; will be removed in a future major after the coexistence minor.
 */
export interface SimulationLogger {
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}

// Shapes the caller passes per-call or receives back.

/**
 * A caller-supplied view call checked on simulated state immediately before or
 * after a transaction, inside the same `eth_simulateV1` call.
 *
 * @example
 * ```ts
 * import { addressesRegistry, ChainId } from "@morpho-org/blue-sdk";
 * import { type Assertion, erc20BalanceAssertion } from "@morpho-org/evm-simulation";
 * import type { Address } from "viem";
 *
 * declare const owner: Address;
 * const assertion: Assertion = erc20BalanceAssertion({
 *   token: addressesRegistry[ChainId.EthMainnet].usdc,
 *   account: owner,
 *   min: 1_000_000n,
 * });
 * ```
 */
export interface Assertion {
  /** Contract to call. Must be a view call: it runs as an ordinary call from the bundle owner, so it acts with the owner's authority and any state it writes is seen by later calls. */
  readonly to: Address;
  /** Encoded call data. */
  readonly data: Hex;
  /** Receives the call's return data; returns a failure message, or `undefined` when the assertion holds. A thrown error becomes `SimulationAssertError` with the error as `cause`. */
  readonly check: (returnData: Hex) => string | undefined;
}

/**
 * A caller-supplied assertion over the logs emitted by one simulated transaction.
 */
export interface LogAssertion {
  /**
   * Receives every log the transaction emitted, in emission order (including
   * the synthetic native-transfer logs `traceTransfers` adds under viem's
   * `ethAddress`), as the same recursively frozen copy shared with that
   * transaction's other log checks. Each address, topic, and data value is
   * lowercase hex. Returns a failure message, or `undefined` when the assertion
   * holds. A thrown error becomes `SimulationLogAssertError` with the error as
   * `cause`.
   */
  readonly check: (logs: readonly RawLog[]) => string | undefined;
}

/**
 * A single EVM call to simulate. `from` must be identical across all transactions
 * in a bundle — the orchestrator rejects mixed senders with `SimulationValidationError`.
 */
export interface SimulationTransaction {
  readonly from: Address;
  readonly to: Address;
  readonly data: Hex;
  readonly value?: bigint;
  /**
   * Caller-supplied assertions checked on simulated state immediately before
   * this transaction, inside the same `eth_simulateV1` call. Nothing is inferred
   * from calldata; failure throws `SimulationAssertError` with the transaction
   * index, phase, assertion index, a copy of the assertion (`to`, `data`, and
   * `check`), and return data.
   */
  readonly assertBefore?: readonly Assertion[];
  /**
   * Caller-supplied assertions checked on simulated state immediately after
   * this transaction, inside the same `eth_simulateV1` call. Nothing is inferred
   * from calldata; failure throws `SimulationAssertError` with the transaction
   * index, phase, assertion index, a copy of the assertion (`to`, `data`, and
   * `check`), and return data.
   */
  readonly assertAfter?: readonly Assertion[];
  /**
   * Caller-supplied assertions checked locally against the logs this
   * transaction emitted in the `eth_simulateV1` response, after it succeeds and
   * before `assertAfter`; they add no call to the simulation. All checks
   * receive one shared, recursively frozen
   * copy with lowercase hex `address`, `topics`, and `data`. Nothing is inferred
   * from calldata; failure throws `SimulationLogAssertError` with the
   * transaction index, assertion index, a copy of the assertion (`check`), and
   * the transaction's logs. If the node omits the transaction's `logs`, parsing
   * throws `InvalidSimulationResponseError`.
   */
  readonly assertLogs?: readonly LogAssertion[];
}

/**
 * Net balance change for a single asset (one token) within an account's entry.
 * Native ETH uses viem's `ethAddress` sentinel as `token`. `symbol`/`decimals`
 * are optional metadata; the log-derived `eth_simulateV1` output omits them.
 */
export interface AssetChange {
  readonly token: Address;
  readonly symbol?: string;
  readonly decimals?: number;
  /** Signed net change of the account's balance, in raw token units. */
  readonly diff: bigint;
}

/**
 * Net per-token balance changes for one account over the whole bundle. Returned
 * for every account that nets a non-zero change, the sender and counterparties
 * alike (the zero address is kept for mints/burns). Accounts and their `changes`
 * are sorted by address for deterministic output.
 *
 * The backend reports the full net native-ETH delta, including ETH moved via
 * internal calls (e.g. a `WETH.withdraw` refund). `traceTransfers` makes the
 * node synthesize native moves as transfer logs under viem's `ethAddress`.
 */
export interface AccountAssetChanges {
  readonly account: Address;
  readonly changes: readonly AssetChange[];
}

/**
 * A parsed ERC20 / WETH9 transfer extracted from simulation logs. Returned in
 * `SimulationResult.transfers`.
 */
export interface Transfer {
  readonly token: Address;
  readonly from: Address;
  readonly to: Address;
  readonly amount: bigint;
  /**
   * Index into `SimulationResult.simulationTxs` of the user transaction that
   * emitted the underlying log. `txIdx` only ever indexes caller-supplied
   * transactions.
   */
  readonly txIdx: number;
}

/**
 * Successful simulation data. Check `report.ok` before reading `report.result`.
 * On failure, the report contains `failures` instead of a result.
 *
 * - `simulationTxs` contain the caller's ordered `from`/`to`/`data`/`value`
 *   fields, normalized (checksummed addresses, `value` defaulted to `0n`);
 *   assertion declarations are not included.
 * - `calls[i]` corresponds 1:1 with `simulationTxs[i]` — read raw logs,
 *   status, returnData/gasUsed.
 * - `assetChanges` is the net per-asset balance change over the whole bundle,
 *   grouped by account (sender and counterparties) — see `AccountAssetChanges`.
 * - `transfers[k].txIdx` indexes into `simulationTxs` to attribute each
 *   transfer to its emitting user transaction.
 */
export interface SimulationResult {
  /** Caller transaction fields in order, normalized; assertion declarations are omitted. */
  readonly simulationTxs: readonly Readonly<
    Pick<SimulationTransaction, 'from' | 'to' | 'data' | 'value'>
  >[];
  /**
   * Per-transaction normalized output. `calls[i]` corresponds 1:1 with
   * `simulationTxs[i]`. Use this to read raw logs, status, return data, gas used.
   */
  readonly calls: readonly SimulationCall[];
  /** Parsed ERC-20 / WETH9 transfers from the simulation. */
  readonly transfers: readonly Transfer[];
  /** Net per-asset balance changes, grouped by account, over the whole bundle. */
  readonly assetChanges: readonly AccountAssetChanges[];
}

/**
 * Normalized EVM log emitted by a single simulated call. The shape is the
 * log shape produced by `eth_simulateV1` via viem. Returned indirectly via
 * `SimulationCall.logs` and consumed by the SDK's transfer parser.
 */
export interface RawLog {
  readonly address: Address;
  readonly topics: readonly Hex[];
  readonly data: Hex;
}

/**
 * Input-side mirror of `SimulationCall` accepted by the transfer parser.
 *
 * @internal
 */
export interface RawCall {
  readonly logs: readonly RawLog[];
  readonly status: boolean;
  readonly returnData: Hex;
  readonly gasUsed: bigint;
}

/**
 * Per-transaction normalized output from the simulation backend.
 *
 * `SimulationResult.calls[i]` corresponds 1:1 with
 * `SimulationResult.simulationTxs[i]`. Use this to read raw logs, status,
 * return data, and gas used. Net asset changes are reported at the bundle
 * level — see `SimulationResult.assetChanges`.
 */
export interface SimulationCall {
  /**
   * Logs emitted by the call. A typed Blue input pre-accrues its market, so
   * this call omits that market's `AccrueInterest` event when it would have
   * been the block's first accrual.
   */
  readonly logs: readonly RawLog[];
  /**
   * True iff the call succeeded. A failed user call throws
   * `SimulationRevertedError`, and a failed assertion throws
   * `SimulationAssertError` before the result is returned, so on a successful
   * `simulate()` every entry is `true` today. Field kept for per-call
   * inspection alongside logs and return data.
   */
  readonly status: boolean;
  /** Return data from the top-level call. */
  readonly returnData: Hex;
  /**
   * Gas consumed by this call's root frame, not a safe gas limit. This is
   * post-refund consumption and does not account for EIP-150's 63/64 rule in
   * nested calls, so consumers deriving a limit must add their own headroom,
   * larger than headroom derived from `eth_estimateGas`. On Monad it reports the
   * call's gas limit (`callGasLimit` when set, otherwise 150M by default)
   * instead of gas consumed.
   *
   * A typed Blue input pre-accrues its market, so this excludes the accrual
   * cost the real transaction would pay.
   */
  readonly gasUsed: bigint;
}
