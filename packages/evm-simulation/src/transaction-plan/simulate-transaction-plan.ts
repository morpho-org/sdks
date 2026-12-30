import type { Address } from 'viem';

import {
  ChainId,
  getChainAddresses,
  type InputMarketParams,
  MarketUtils,
  UnsupportedChainIdError,
} from '@morpho-org/blue-sdk';
import {
  buildTransactions,
  getPendingSignatureRequests,
  quoteBlueParkingShares,
  type SignatureRequest,
  type Transaction,
  type TransactionPlan,
} from '@morpho-org/morpho-sdk';
import { _try } from '@morpho-org/morpho-ts';

import type {
  BlueAuthorizationTypedData,
  Erc2612PermitTypedData,
  SimulationAuthorization,
} from '../authorizations.js';
import type { SimulationEffect } from '../limits.js';
import type { SimulateInputParams, StateBlock } from '../params.js';
import type { SimulationInputReport } from '../result.js';
import type { Assertion, SimulationClient, SimulationOptions } from '../types.js';
import type { SimulationWarning } from '../warnings.js';
import type {
  TransactionPlanConstraints,
  TransactionPlanOutcome,
  TransactionPlanReadCall,
  TransactionPlanReadResult,
  TransactionPlanSimulationParams,
  TransactionPlanSimulationReport,
} from './types.js';

import {
  InvalidSimulationResponseError,
  isSimulationPackageError,
  type SimulationPackageError,
  SimulationValidationError,
  TransactionPlanSimulationError,
  UnexpectedSimulationError,
} from '../errors.js';
import { deriveControlEffect } from '../requirements/effects.js';
import { readBlueMarket } from '../simulate/backends/blue-market.js';
import { resolvePinnedBlock } from '../simulate/backends/resolve-pinned-block.js';
import { validateOptions } from '../simulate/pipeline/validate-options.js';
import { parseStateBlockSelection } from '../simulate/request/parse-request.js';
import { DEFAULT_TIMEOUT_MS, deadlineRunner } from '../simulate/run-simulation.js';
import { simulate, withCcipReadDisabled } from '../simulate/simulate.js';
import { callerReadAssertion, decodeCallerReads, parseCallerReads } from './caller-reads.js';
import { parseConstraints, violatedConstraint } from './constraints.js';
import {
  assertIntentMatchesPlan,
  compileIntentLimits,
  INTENT_LIMIT_KINDS,
  type IntentSimulationLimits,
  type PinnedQuote,
} from './intent-limits.js';
import { decodeBluePositions } from './outcome.js';
import { assertPlanMatchesIntent, assertPublicationPayload } from './plan-match.js';
import {
  decodeGrants,
  decodeMidnightPositions,
  type PlanReads,
  planReads,
  type ReadRecorder,
  toReadAssertions,
} from './plan-reads.js';

/**
 * Simulates every step of a TransactionPlan, in plan order, from `plan.account` as one
 * `eth_simulateV1` bundle, and decodes what it did: net token changes per account, Blue position
 * changes per market and account, the signer's Midnight position changes, the allowances and
 * authorizations the plan grants (before and after) and the calls each step made.
 *
 * The caller passes the original `intent` the plan was prepared from (the morpho-sdk prepare
 * function's name without `prepare`, and its `params` with `params.now` set to the time it ran).
 * The plan must hold exactly the terms morpho-sdk rebuilds from that intent, or it fails as
 * `"intentMismatch"` before any RPC request. The `simulate` limits are derived from the intent with
 * {@link toTransactionPlanIntentLimits}, never from the plan's steps or calldata; an intent whose
 * limits cannot be derived yet fails as `"unsupportedLimits"`. Optional `limits` only add bounds
 * on the decoded outcome, and a broken bound fails as `"constraintViolated"` with the outcome
 * kept; `"none"`, `simulate`'s own limits and unknown keys fail as `SimulationValidationError`.
 * An intent morpho-sdk would refuse to prepare fails as {@link SimulationValidationError} before any
 * RPC request, whatever the simulated block holds. This includes a Blue withdrawal or borrow above the
 * liquidity of the intent's position snapshot plus its reallocations, whose `cause` is morpho-sdk's
 * `InsufficientBlueLiquidityError`, even when an older morpho-sdk prepared the plan.
 *
 * An intent for another chain or account than the plan's fails as `"chainMismatch"` or
 * `"invalidPlan"`, and the `"invalidPlan"` checks of the plan itself (such as a signature request
 * no step uses) run before the intent match.
 *
 * Every signature request of the plan is passed to `simulate` as a {@link SimulationAuthorization}
 * (a permit as `erc2612Permit`, a Morpho authorization as `blueAuthorizationSignature`). In the
 * default final run, `simulate` then requires each signed request to be used by the steps. With
 * `preview: true`, an unsigned plan is simulated with `simulate`'s `mode: "preview"`: every step is
 * built without its signature references, and `simulate` prepares each request as a simulated
 * approval or `setAuthorization` call from the signer before the steps, checks those grants against
 * the limits' approval allowlist, and lists them in `result.verification.authorizations`. Grant
 * reads run after the preparations, so in preview a request's grant reports the prepared value as
 * its `before`. Preparations run before every step, so a step that relies on a grant only a later
 * step's signature opens can pass in preview and revert once signed; simulate the signed plan
 * before sending it. For the same reason an approval step on a permit's allowance, or two permits on
 * one allowance, can make preview revert where the signed run passes, and a Morpho authorization
 * already set onchain makes its prepared `setAuthorization` revert. Preview does not validate a future signature.
 *
 * `reads` and `readsBefore` run caller view calls after the last step and before the first, each
 * list as one Multicall3 `aggregate3` call with `allowFailure`, so a reverting read reports
 * `success: false` instead of failing the run. Malformed reads fail as
 * {@link SimulationValidationError} before any RPC request.
 *
 * Before any RPC request it rejects, as a {@link TransactionPlanSimulationError}, a plan morpho-sdk
 * cannot build or that has no step, a client on another chain, a step referencing a signature
 * request the plan does not hold, and, outside preview, a plan with an unsigned signature request. A plan whose `expiresAt` is earlier than
 * the simulated block fails as `"expired"`; a plan whose steps carry a deadline equal to
 * `expiresAt` usually reverts first, so it fails as a revert instead. A run whose logs or transfer
 * evidence are incomplete fails as {@link InvalidSimulationResponseError}.
 *
 * @experimental TransactionPlan is in beta; breaking changes may ship in minor releases.
 * Vault V2 Midnight cancellation and lending use execution-only limits. Simulation checks the
 * intent, decoded publication items, reverts and retention. It skips the approval allowlist and
 * sender outflow warnings. Set a `tokenDeltas` bound to enforce a specific outflow limit.
 *
 * @param client - viem client with `chain` set to `plan.chainId`; reads run on a copy with
 *   CCIP-Read off, as in `simulate`.
 * @param params - The plan, its intent and optional limits, `preview`, optional caller reads,
 *   and an optional `block` or `blockNumber`.
 * @param params.plan - The TransactionPlan, signed unless `preview` is set; it is never modified.
 * @param params.intent - The intent the plan was prepared from, with `params.now`; see
 *   `TransactionPlanIntent` and {@link normalizeTransactionPlanIntent}.
 * @param params.limits - Optional {@link TransactionPlanConstraints} that tighten the intent's
 *   limits: bounds on the account's net token changes and Blue position change.
 * @param params.preview - `true` to simulate an unsigned plan with `simulate`'s preview mode;
 *   defaults to `false`.
 * @param params.reads - Optional view calls run after the last step at the simulated state; see
 *   {@link TransactionPlanSimulationParams.reads}. Their results are the report's `reads`.
 * @param params.readsBefore - Optional view calls run before the first step; their results are the
 *   report's `readsBefore`.
 * @param params.block - Optional caller-supplied state block; cannot be combined with `blockNumber`.
 * @param params.blockNumber - Optional pinned block number or tag other than `"pending"`.
 * @param options - Same options as `simulate`.
 * @returns A frozen {@link TransactionPlanSimulationReport}: `outcome` when `ok`, `failures` otherwise.
 * @throws {UnexpectedSimulationError} For failures the SDK did not classify; the only rejection.
 * @example
 * ```ts
 * import { normalizeTransactionPlanIntent, simulateTransactionPlan } from "@morpho-org/evm-simulation";
 * import type { TransactionPlan, VaultV2DepositPlanParams } from "@morpho-org/morpho-sdk";
 * import { createPublicClient, http } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * // The user's params, fixed once with the latest block's timestamp before preparing, and the
 * // plan prepareVaultV2Deposit returned for intent.params, signed.
 * declare const params: VaultV2DepositPlanParams;
 * declare const now: bigint;
 * declare const signedPlan: TransactionPlan;
 * const intent = normalizeTransactionPlanIntent({ type: "vaultV2Deposit", params }, now);
 * const client = createPublicClient({ chain: mainnet, transport: http("https://rpc.example") });
 * const report = await simulateTransactionPlan(client, { plan: signedPlan, intent });
 * if (report.ok) console.log(report.outcome.tokenDeltas);
 * else for (const failure of report.failures) console.warn(failure.code, failure.message);
 * ```
 */
// oxlint-disable-next-line eslint/max-params -- Mirrors simulate(client, params, options?).
export async function simulateTransactionPlan(
  client: SimulationClient,
  params: TransactionPlanSimulationParams,
  options?: SimulationOptions,
): Promise<TransactionPlanSimulationReport> {
  let prepared: PreparedPlan;
  let pinned: Pinned | undefined;
  try {
    pinned = await readPinnedQuote(client, { params, options });
    prepared = preparePlan(client, { params, pinned });
    await assertPublicationPayload(prepared.plan, prepared.recipe.plan);
  } catch (cause) {
    return failure([toPackageError(cause)]);
  }
  const report = await simulate(
    client,
    prepared.request,
    pinned === undefined ? options : { ...options, timeoutMs: pinned.timeoutMs },
  );
  if (!report.ok) {
    return failure(report.failures, { warnings: report.warnings, ...observedReads(prepared) });
  }
  if (report.verification === undefined) {
    return failure(
      [
        new InvalidSimulationResponseError(
          "The simulation did not return complete transfer evidence: a step's logs were missing, a transfer log was malformed, or a retention read was incomplete. Retry with an RPC that returns full eth_simulateV1 logs.",
        ),
      ],
      { warnings: report.warnings, ...observedReads(prepared) },
    );
  }
  let outcome: TransactionPlanOutcome;
  let reads: CallerReadResults;
  try {
    outcome = decodeOutcome(prepared, report);
    reads = decodeReads(prepared);
  } catch (cause) {
    return failure(
      [
        isSimulationPackageError(cause)
          ? cause
          : new InvalidSimulationResponseError(
              'Cannot decode the plan outcome from the simulation. Check the RPC response.',
              { cause },
            ),
      ],
      { warnings: report.warnings, ...observedReads(prepared) },
    );
  }
  const { blockTimestamp } = report.result.verification;
  if (blockTimestamp > BigInt(prepared.plan.expiresAt)) {
    return failure(
      [
        new TransactionPlanSimulationError({
          reason: 'expired',
          message: `The plan expired at "${prepared.plan.expiresAt}", before the simulated block's timestamp "${blockTimestamp}". Prepare a new plan.`,
        }),
      ],
      { warnings: report.warnings, outcome, ...reads },
    );
  }
  const violated = violatedConstraint(prepared.constraints, {
    outcome,
    account: prepared.plan.account,
    expected: prepared.recipe.plan,
  });
  if (violated !== undefined) {
    return failure([violated], { warnings: report.warnings, outcome, ...reads });
  }
  return Object.freeze({
    ok: true,
    outcome,
    result: report.result,
    warnings: report.warnings,
    ...reads,
  });
}

/** A checked plan, its built steps, the reads that observe it and the `simulate` request. */
interface PreparedPlan {
  readonly plan: TransactionPlan;
  readonly recipe: IntentSimulationLimits;
  readonly constraints?: TransactionPlanConstraints;
  readonly transactions: readonly Readonly<Transaction>[];
  readonly reads: PlanReads;
  readonly recorder: ReadRecorder;
  readonly callerReads: {
    readonly after: readonly TransactionPlanReadCall[] | undefined;
    readonly before: readonly TransactionPlanReadCall[] | undefined;
  };
  readonly request: SimulateInputParams;
}

/** Recorder key of the caller reads' Multicall3 answer, per phase. */
const CALLER_READS_KEY = 'callerReads';

/** The caller reads' results on a report, each present when that list was passed. */
interface CallerReadResults {
  readonly reads?: readonly TransactionPlanReadResult[];
  readonly readsBefore?: readonly TransactionPlanReadResult[];
}

/**
 * Decodes each caller read list the caller passed. An empty list needs no call; a non-empty list
 * the run did not reach is an SDK bug on a successful run.
 * @throws {InvalidSimulationResponseError} When an answer does not decode.
 */
function decodeReads(prepared: PreparedPlan): CallerReadResults {
  const phase = (key: 'before' | 'after'): readonly TransactionPlanReadResult[] | undefined => {
    const calls = key === 'before' ? prepared.callerReads.before : prepared.callerReads.after;
    if (calls === undefined) {
      return undefined;
    }
    if (calls.length === 0) {
      return Object.freeze([]);
    }
    const data = prepared.recorder.get(`${key}:${CALLER_READS_KEY}`);
    if (data === undefined) {
      throw new UnexpectedSimulationError(
        `The caller ${key === 'before' ? 'readsBefore' : 'reads'} were not observed in a successful simulation. Report this SDK bug.`,
      );
    }
    return decodeCallerReads(data, calls.length);
  };
  const after = phase('after');
  const before = phase('before');
  return {
    ...(after !== undefined && { reads: after }),
    ...(before !== undefined && { readsBefore: before }),
  };
}

/** The caller reads a failed run reached, decoded where they decode; nothing otherwise. */
function observedReads(prepared: PreparedPlan): CallerReadResults {
  const phase = (key: 'before' | 'after'): readonly TransactionPlanReadResult[] | undefined => {
    const calls = key === 'before' ? prepared.callerReads.before : prepared.callerReads.after;
    const data = prepared.recorder.get(`${key}:${CALLER_READS_KEY}`);
    if (calls === undefined || data === undefined) {
      return calls?.length === 0 ? Object.freeze([]) : undefined;
    }
    try {
      return decodeCallerReads(data, calls.length);
    } catch {
      return undefined;
    }
  };
  const after = phase('after');
  const before = phase('before');
  return {
    ...(after !== undefined && { reads: after }),
    ...(before !== undefined && { readsBefore: before }),
  };
}

function preparePlan(
  client: SimulationClient,
  {
    params,
    pinned,
  }: { readonly params: TransactionPlanSimulationParams; readonly pinned?: Pinned | 'termsOnly' },
): PreparedPlan {
  if (typeof params !== 'object' || params === null) {
    throw new SimulationValidationError(
      'params: expected { plan, intent, limits? }. Pass the TransactionPlan and the intent it was prepared from.',
    );
  }
  const { plan, intent, preview = false, block, blockNumber } = params;
  const callerReads = {
    after: parseCallerReads('reads', params.reads),
    before: parseCallerReads('readsBefore', params.readsBefore),
  };
  if (typeof preview !== 'boolean') {
    throw new SimulationValidationError(
      `preview: expected a boolean, got a value of type "${typeof preview}". Pass true to simulate an unsigned plan.`,
    );
  }
  const pending = buildOrReject(() => getPendingSignatureRequests(plan));
  const chainId: unknown = client?.chain?.id;
  if (chainId !== plan.chainId) {
    throw new TransactionPlanSimulationError({
      reason: 'chainMismatch',
      message: `The plan is for chain "${plan.chainId}", but the client is on chain "${String(chainId)}". Simulate with a client on the plan's chain.`,
    });
  }
  if (!preview && pending.length > 0) {
    throw new TransactionPlanSimulationError({
      reason: 'pendingSignatures',
      message: `The plan has ${pending.length} unsigned signature request(s): ${pending.map(({ id }) => `"${id}"`).join(', ')}. Sign them with applySignatures before simulating.`,
    });
  }
  if (preview) {
    assertSignatureReferencesResolve(plan);
  }
  const transactions = buildOrReject(() =>
    buildTransactions(preview ? toUnsignedPlan(plan) : plan),
  );
  if (transactions.length === 0) {
    throw new TransactionPlanSimulationError({
      reason: 'invalidPlan',
      message: 'The TransactionPlan has no steps. Prepare a plan for the operation.',
    });
  }
  const { recipe, constraints } = recipeOf(plan, {
    intent,
    limits: params.limits,
    pinned: pinned === 'termsOnly' ? pinned : pinned?.quote,
  });
  const reads = planReads(plan, transactions);
  const recorder: ReadRecorder = new Map();
  const last = transactions.length - 1;
  const callerAssertion = (phase: 'before' | 'after'): readonly Assertion[] => {
    const calls = phase === 'before' ? callerReads.before : callerReads.after;
    return calls === undefined || calls.length === 0
      ? []
      : [callerReadAssertion(calls, (data) => recorder.set(`${phase}:${CALLER_READS_KEY}`, data))];
  };
  return {
    plan,
    recipe,
    ...(constraints !== undefined && { constraints }),
    transactions,
    reads,
    recorder,
    callerReads,
    request: {
      transactions: transactions.map(({ to, data, value }, index) => ({
        from: plan.account,
        to,
        data,
        value,
        ...(index === 0 && {
          assertBefore: [
            ...toReadAssertions(reads.reads, { recorder, phase: 'before' }),
            ...callerAssertion('before'),
          ],
        }),
        ...(index === last && {
          assertAfter: [
            ...toReadAssertions(reads.reads, { recorder, phase: 'after' }),
            ...callerAssertion('after'),
          ],
        }),
      })),
      limits:
        recipe.plan.action.type === 'vaultV2MidnightCancel' ||
        recipe.plan.action.type === 'vaultV2MidnightPost'
          ? 'none'
          : {
              operations: recipe.operations,
              ...(recipe.effects !== undefined && {
                effects: [...prerequisiteEffects(transactions, plan.account), ...recipe.effects],
              }),
            },
      mode: preview ? 'preview' : 'final',
      ...(plan.signatureRequests.length > 0 && {
        authorizations: plan.signatureRequests.map(toAuthorization),
      }),
      ...(pinned === undefined || pinned === 'termsOnly'
        ? {
            ...(block !== undefined && { block }),
            ...(blockNumber !== undefined && { blockNumber }),
          }
        : { block: pinned.block }),
    },
  };
}

/**
 * A quote read at the simulation's pinned block, with that block and what is left of the caller's
 * `timeoutMs` for the run.
 */
interface Pinned {
  readonly quote: PinnedQuote;
  readonly block: StateBlock;
  readonly timeoutMs: number;
}

/**
 * For an intent whose limits need state at the simulation's pinned block, checks the options, the
 * block selection and the plan against the intent's terms with no RPC read, then pins the block
 * and reads the quote there, as the prepare function does: a Blue-funded lend publication's share
 * floor is the Blue supply shares its parked assets buy at the pinned block's accrued share price,
 * rounding down. The reads run on a copy of the client with CCIP-Read off, pinned by hash with
 * `requireCanonical: true`, under the caller's `timeoutMs`, whose remainder bounds the run, which
 * is simulated on that block.
 */
async function readPinnedQuote(
  client: SimulationClient,
  {
    params,
    options,
  }: {
    readonly params: TransactionPlanSimulationParams;
    readonly options: SimulationOptions | undefined;
  },
): Promise<Pinned | undefined> {
  const type: unknown = (params as { readonly intent?: { readonly type?: unknown } } | null)?.intent
    ?.type;
  if (
    typeof type !== 'string' ||
    !Object.hasOwn(INTENT_LIMIT_KINDS, type) ||
    INTENT_LIMIT_KINDS[type as keyof typeof INTENT_LIMIT_KINDS] !== 'pinned'
  ) {
    return undefined;
  }
  validateOptions(options ?? {});
  const selection = parseStateBlockSelection(params);
  const terms = preparePlan(client, { params, pinned: 'termsOnly' });
  await assertPublicationPayload(terms.plan, terms.recipe.plan);
  const { blueSupply } = terms.recipe.plan.action.inputs as {
    readonly blueSupply: { readonly market: InputMarketParams; readonly assets: bigint };
  };
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const startedAt = Date.now();
  const signal = AbortSignal.timeout(timeoutMs);
  const withinDeadline = deadlineRunner(signal);
  const reader = withCcipReadDisabled(client);
  const { chainId } = terms.plan;
  const block = await withinDeadline(
    resolvePinnedBlock({
      client: reader,
      ...(selection.block !== undefined && { block: selection.block }),
      blockNumber:
        selection.blockNumber ?? (chainId === ChainId.MonadMainnet ? 'finalized' : undefined),
    }),
  );
  const market = await withinDeadline(
    readBlueMarket({
      client: reader,
      chainId,
      marketId: MarketUtils.getMarketId(blueSupply.market),
      blockHash: block.hash,
      signal,
    }),
  );
  let sharesMinted: bigint;
  try {
    sharesMinted = quoteBlueParkingShares(market, {
      assets: blueSupply.assets,
      timestamp: block.timestamp,
    });
  } catch (cause) {
    throw new SimulationValidationError(
      `intent.params.assetsToPark: the parking buys no Blue supply share at block ${block.number}: ${cause instanceof Error ? cause.message : String(cause)}. Prepare the plan again.`,
      undefined,
      { cause },
    );
  }
  return {
    quote: { sharesMinted },
    block: { number: block.number, hash: block.hash, timestamp: block.timestamp },
    timeoutMs: Math.max(1, timeoutMs - (Date.now() - startedAt)),
  };
}

function decodeOutcome(
  prepared: PreparedPlan,
  report: Extract<SimulationInputReport, { readonly ok: true }>,
): TransactionPlanOutcome {
  const { plan, transactions, reads, recorder } = prepared;
  const { calls, assetChanges } = report.result;
  const morpho = _try(() => getChainAddresses(plan.chainId).blue, UnsupportedChainIdError);
  return Object.freeze({
    tokenDeltas: assetChanges,
    bluePositions: Object.freeze(
      decodeBluePositions(
        calls.flatMap(({ logs }) => logs),
        morpho,
      ),
    ),
    midnightPositions: Object.freeze(decodeMidnightPositions(reads.midnight, recorder)),
    grants: Object.freeze(decodeGrants(reads.grants, recorder)),
    calls: Object.freeze(
      plan.steps.map((step, index) => {
        const { to, value, data } = transactions[index] as Readonly<Transaction>;
        const call = calls[index];
        return Object.freeze({
          stepId: step.id,
          label: step.label,
          to,
          value,
          data,
          gasUsed: call?.gasUsed ?? 0n,
          logs: call?.logs ?? [],
        });
      }),
    ),
  });
}

function failure(
  failures: readonly SimulationPackageError[],
  {
    warnings = [],
    outcome,
    reads,
    readsBefore,
  }: CallerReadResults & {
    readonly warnings?: readonly SimulationWarning[];
    readonly outcome?: TransactionPlanOutcome;
  } = {},
): TransactionPlanSimulationReport {
  return Object.freeze({
    ok: false,
    failures: Object.freeze([...failures]),
    warnings: Object.freeze([...warnings]),
    ...(outcome !== undefined && { outcome }),
    ...(reads !== undefined && { reads }),
    ...(readsBefore !== undefined && { readsBefore }),
  });
}

function toPackageError(cause: unknown): SimulationPackageError {
  if (isSimulationPackageError(cause)) {
    return cause;
  }
  throw new UnexpectedSimulationError('Simulation failed unexpectedly.', { cause });
}

/**
 * The intent's recipe and the caller's additive constraints, after checking that the plan holds
 * exactly the intent's terms.
 */
function recipeOf(
  plan: TransactionPlan,
  {
    intent,
    limits,
    pinned,
  }: Pick<TransactionPlanSimulationParams, 'intent' | 'limits'> & {
    readonly pinned?: PinnedQuote | 'termsOnly';
  },
): { readonly recipe: IntentSimulationLimits; readonly constraints?: TransactionPlanConstraints } {
  if (intent === undefined) {
    throw new SimulationValidationError(
      'intent: expected the intent the plan was prepared from: { type, params } as given to the morpho-sdk prepare function. To simulate a plan with limits of your own, call simulate.',
    );
  }
  assertIntentMatchesPlan(intent, plan);
  const recipe = compileIntentLimits(intent, pinned);
  const constraints = parseConstraints(limits, recipe.plan);
  assertPlanMatchesIntent(plan, recipe.plan);
  return { recipe, ...(constraints !== undefined && { constraints }) };
}

/**
 * An effects-only operation binds every transaction to an exact effect, so each approval or
 * authorization step before it, which plan matching already checked against the intent, gets the
 * control effect `toSimulationLimits` derives for its built action.
 */
function prerequisiteEffects(
  transactions: readonly Readonly<Transaction>[],
  owner: Address,
): readonly SimulationEffect[] {
  return transactions.slice(0, -1).flatMap(({ action, to }, txIdx) => {
    const effect = deriveControlEffect(action, { owner, token: to, txIdx });
    return effect === undefined ? [] : [effect];
  });
}

/** The plan with every signature reference stripped, as built before its requests are signed. */
function toUnsignedPlan(plan: TransactionPlan): TransactionPlan {
  return {
    ...plan,
    signatureRequests: [],
    steps: plan.steps.map((step) =>
      'signatureRequestIds' in step.action
        ? { ...step, action: { ...step.action, signatureRequestIds: {} } as typeof step.action }
        : step,
    ),
  };
}

/** Stripping references must not hide a step that names a request the plan does not hold. */
function assertSignatureReferencesResolve(plan: TransactionPlan): void {
  const ids = new Set(plan.signatureRequests.map(({ id }) => id));
  for (const step of plan.steps) {
    const references =
      'signatureRequestIds' in step.action
        ? Object.values(step.action.signatureRequestIds ?? {}).filter((id) => id !== undefined)
        : [];
    const missing = references.filter((id) => typeof id !== 'string' || !ids.has(id));
    if (missing.length > 0) {
      throw new TransactionPlanSimulationError({
        reason: 'invalidPlan',
        message: `Step "${step.id}" references signature request "${String(missing[0])}", which the plan does not hold. Prepare the plan again with morpho-sdk.`,
      });
    }
  }
}

/** A signature request as the authorization `simulate` prepares in preview and checks is used in a final run. */
function toAuthorization(request: SignatureRequest): SimulationAuthorization {
  return request.kind === 'permit'
    ? { type: 'erc2612Permit', typedData: request.typedData as Erc2612PermitTypedData }
    : {
        type: 'blueAuthorizationSignature',
        typedData: request.typedData as BlueAuthorizationTypedData,
      };
}

function buildOrReject<T>(build: () => T): T {
  try {
    return build();
  } catch (cause) {
    throw new TransactionPlanSimulationError(
      {
        reason: 'invalidPlan',
        message: `The TransactionPlan cannot be built: ${cause instanceof Error ? cause.message : String(cause)}. Prepare the plan again with morpho-sdk.`,
      },
      { cause },
    );
  }
}
