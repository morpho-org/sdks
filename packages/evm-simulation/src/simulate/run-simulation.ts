import {
  ChainId,
  getChainAddress,
  getChainAddresses,
  isZeroExLeverageChain,
  UnsupportedChainIdError,
} from '@morpho-org/blue-sdk';
import { getMidnightBlueBuyCallbackAddress } from '@morpho-org/morpho-sdk';
import { _try } from '@morpho-org/morpho-ts';
import { type Address, type Hex, isAddressEqual, zeroAddress } from 'viem';

import type { CheckedInputOperationLimit, CheckedOperationLimit } from '../limits.js';
import type { StateBlock } from '../params.js';
import type { SimulationInputReport, SimulationReportVerification } from '../result.js';
import type { SimulationClient, SimulationOptions } from '../types.js';
import type { CheckContext } from './context.js';
import type { ParsedRequest } from './request/parse-request.js';

import {
  ApprovalCheckUnavailableError,
  InvalidSimulationResponseError,
  isSimulationPackageError,
  RpcTransportError,
  SimulationPackageError,
  SimulationValidationError,
  SlippageCheckUnavailableError,
  UnsupportedChainError,
} from '../errors.js';
import { freezeWarning, type SimulationWarning } from '../warnings.js';
import { resolveApprovalLimits } from './approval-limits.js';
import { assertPendingApprovals, findApprovalEventFailures } from './approvals.js';
import { groupAssetChanges } from './asset-changes.js';
import { assertTransactionTargetsHaveCode } from './backends/contract-code.js';
import { executePlan } from './backends/index.js';
import { readLeverOraclePrices } from './backends/leverage-oracle.js';
import { resolveAssets } from './backends/resolve-assets.js';
import { resolvePinnedBlock } from './backends/resolve-pinned-block.js';
import { readZeroExSettlerRegistry } from './backends/zero-ex-settler-registry.js';
import { verifyControlCalls, verifyPublicationCalls } from './control-calls.js';
import { decodeDerivationState, planDerivationReads } from './derivation-reads.js';
import { deriveQuote } from './derive-quote.js';
import { effectApprovals, verifyEffects } from './effects.js';
import { toFailureReport } from './failure-report.js';
import {
  type LeverageCall,
  leverageApprovals,
  leverageNativeValue,
  leverageSpendTokens,
  leverageWalletTokens,
  matchLeverageCall,
  planLeverageReads,
  verifyLeverageOperation,
} from './leverage-operations.js';
import {
  findLeverageExitOracleBounds,
  findLeverOracleBounds,
  leverageExitOracleWarnings,
  leverOracleFailures,
} from './leverage-oracle.js';
import {
  matchMidnightRollCall,
  type MidnightRollCall,
  midnightRollApprovals,
  planMidnightRollReads,
  verifyMidnightRoll,
} from './midnight-roll.js';
import { midnightTakeBoundFailures } from './midnight-take-bound.js';
import { parseTransfers } from './parsing/index.js';
import { checkBundlesRetention, planBundlesRetentionReads } from './pipeline/bundles-retention.js';
import { validateOptions } from './pipeline/validate-options.js';
import { planExecution } from './plan/plan-execution.js';
import { findUnexpectedPositionChanges } from './position-changes.js';
import { findPreparationTransferFailures, prepareAuthorizations } from './prepare.js';
import { assembleResult } from './result.js';
import { declaredRollConfigs, findUnexpectedRollConfigs } from './roll-configs.js';
import { findUnexpectedSenderTransfers, resolveSenderSpendTokens } from './sender-transfers.js';
import { findSignedAuthorizationUseFailures } from './signed-authorizations.js';
import { decodeMarketParamsRead, decodeStateRead, planStateReads } from './state/read-state.js';
import { findOperationSlippageFailures } from './verify-slippage.js';
import {
  findZeroExLeverageSwaps,
  type ZeroExSettlerRegistryState,
  zeroExRetentionAddresses,
  zeroExSettlerWarnings,
} from './zero-ex-settler.js';

/**
 * Registered wrapped-native wrappers whose recent on-chain
 * `Deposit`/`Withdrawal` receipts showed no mirror `Transfer`.
 *
 * The map is keyed by chain ID and stores each measured wrapper address. If the
 * registered wNative no longer matches, that chain falls back to one-to-one
 * deduplication. If a listed wrapper starts mirroring, wraps/unwraps are
 * double-counted, which can also hide wrapped-native assets held by a bundles
 * contract in retention.
 * See `packages/evm-simulation/AGENTS.md` for maintenance instructions.
 *
 * @internal
 */
export const NO_WNATIVE_MIRROR_WRAPPERS: ReadonlyMap<number, Address> = new Map<number, Address>([
  [ChainId.EthMainnet, '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'],
  [ChainId.BaseMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.OptimismMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.PolygonMainnet, '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270'],
  [ChainId.BscMainnet, '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'],
  [ChainId.Unichain, '0x4200000000000000000000000000000000000006'],
  [ChainId.SoneiumMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.MonadMainnet, '0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A'],
  [ChainId.PharosMainnet, '0x52C48d4213107b20bC583832b0d951FB9CA8F0B0'],
  [ChainId.HyperliquidMainnet, '0x5555555555555555555555555555555555555555'],
  [ChainId.HemiMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.WorldChainMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.LineaMainnet, '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f'],
  [ChainId.MegaEthMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.CronosMainnet, '0x5C7F8A570d578ED84E63fdFA7b1eE72dEae1AE23'],
  [ChainId.XdcMainnet, '0x951857744785E80e2De051c32EE7b25f9c458C42'],
  [ChainId.LiskMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.KaiaMainnet, '0x19Aac5f612f524B754CA7e7c41cbFa2E981A4432'],
  [ChainId.InkMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.ZeroGMainnet, '0x1Cd0690fF9a693f5EF2dD976660a8dAFc81A109c'],
  [ChainId.BitlayerMainnet, '0xfF204e2681A6fA0e2C3FaDe68a1B28fb90E4Fc5F'],
  [ChainId.ModeMainnet, '0x4200000000000000000000000000000000000006'],
  [ChainId.SeiMainnet, '0xE30feDd158A2e3b13e9badaeABaFc5516e95e8C7'],
  [ChainId.AbstractMainnet, '0x3439153EB7AF838Ad19d56E1571FBD09333C2809'],
  [ChainId.GensynMainnet, '0x4200000000000000000000000000000000000006'],
]);

/**
 * Registered wrapped-native wrappers whose recent on-chain wraps and unwraps
 * emit only a zero-address `Transfer` (no `Deposit`/`Withdrawal`), such as
 * Arbitrum's aeWETH.
 *
 * Keyed by chain ID with each measured wrapper address. On a listed chain the
 * zero-address `Transfer` is the mint/burn and raises no
 * `WRAPPED_NATIVE_DEDUP_MISS`; a `Deposit`/`Withdrawal` the wrapper does emit
 * is still paired one-to-one. If the registered wNative no longer matches, the
 * chain falls back to the default dedup and its warning.
 * See `packages/evm-simulation/AGENTS.md` for maintenance instructions.
 *
 * @internal
 */
export const TRANSFER_ONLY_WNATIVE_WRAPPERS: ReadonlyMap<number, Address> = new Map<
  number,
  Address
>([
  [ChainId.ArbitrumMainnet, '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1'],
  [ChainId.PlumeMainnet, '0xEa237441c92CAe6FC17Caaf9a7acB3f953be4bd1'],
  [ChainId.RobinhoodMainnet, '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73'],
]);

const isMeasuredWrapper = (
  measured: Address | undefined,
  wNative: Address | null | undefined,
): boolean => measured !== undefined && wNative != null && isAddressEqual(wNative, measured);

function transferParsingOptions({
  request,
  environment,
}: Pick<VerificationContext, 'request' | 'environment'>): Parameters<typeof parseTransfers>[1] {
  const { addresses } = environment;
  return {
    chainId: request.chainId,
    wNative: addresses === undefined ? undefined : (addresses.wNative ?? null),
    wNativeEmitsTransfer: !isMeasuredWrapper(
      NO_WNATIVE_MIRROR_WRAPPERS.get(request.chainId),
      addresses?.wNative,
    ),
    wNativeEmitsWrapEvents: !isMeasuredWrapper(
      TRANSFER_ONLY_WNATIVE_WRAPPERS.get(request.chainId),
      addresses?.wNative,
    ),
  };
}

type PublicOperationField<T> = T extends unknown ? keyof T : never;

const PUBLIC_OPERATION_FIELDS = {
  type: true,
  inputs: true,
  referralFee: true,
  reallocationPenalty: true,
  maxReallocationPenaltyBps: true,
  account: true,
  assetPaid: true,
  assetReceived: true,
  receiver: true,
  quote: true,
  slippageTolerance: true,
  sharePrice: true,
  position: true,
  fieldChecks: true,
  marketId: true,
  sourceMarketId: true,
  targetMarketId: true,
  vault: true,
  sourceVault: true,
  targetVault: true,
  market: true,
  collateralIndex: true,
  loanToken: true,
  callbackSalt: true,
  adapter: true,
  fundingWithdrawal: true,
} satisfies Record<PublicOperationField<CheckedInputOperationLimit | CheckedOperationLimit>, true>;

/** `options.timeoutMs` when the caller sets none. @internal */
export const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Run the verified simulation pipeline in a single `eth_simulateV1` call:
 * pin the state block → calldata-target contract-code check and quoted-asset
 * resolution, run concurrently at that block → approval checks and quoted
 * observation planning → execution → slippage comparisons → bundle-retention
 * assertion → result assembly.
 *
 * Planning and `eth_simulateV1` start only after both preflight reads succeed.
 * A contract-code failure is reported as soon as it occurs, over any asset failure.
 *
 * Every RPC step runs on the caller's client. `options.timeoutMs` is one deadline
 * for the whole pipeline: no read starts after it, and a step still pending
 * fails with `RpcTransportError`; the caller's transport keeps owning retries and
 * per-request timeouts.
 *
 * @internal
 * @param params - The caller's client and options, and the parsed caller request.
 * @returns A report holding the deep-frozen {@link VerifiedSimulationInputResult},
 *   or every post-execution failure in pipeline order.
 * @throws {SimulationPackageError} For a failure in block resolution or the
 *   calldata-target code check, which stops the run. A later failure that stops
 *   the run is returned as a failed report carrying the 0x Settler warnings
 *   and the Delever and Close oracle warnings already known.
 */
export async function runSimulation(params: {
  readonly client: SimulationClient;
  readonly options: SimulationOptions;
  readonly request: ParsedRequest;
}): Promise<SimulationInputReport> {
  const { options, request } = params;
  // Reject invalid options before any RPC call.
  validateOptions(options);
  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const withinDeadline = deadlineRunner(signal);

  const environment = resolveEnvironment(request);
  const context = { ...params, signal, withinDeadline, environment };
  const { pinnedBlock, assets } = await pinAndCheckTargets(context);

  // A leverage swap should go through a Settler the 0x registry accepts at the
  // simulation block, not only at the block its leverage data was read at; each
  // doubt is a warning and the simulation still runs.
  const zeroExSwaps = findZeroExLeverageSwaps({
    chainId: request.chainId,
    transactions: request.transactions,
  });
  const settlerWarnings = (state: ZeroExSettlerRegistryState | null) =>
    zeroExSettlerWarnings({
      chainId: request.chainId,
      swaps: zeroExSwaps,
      settler: state,
      blockNumber: pinnedBlock.number,
    });
  // A Delever or a Close is never failed on its price; one whose worst signed
  // price is too far below its market oracle is reported as a warning.
  const exits = findLeverageExitOracleBounds({
    chainId: request.chainId,
    transactions: request.transactions,
  });
  const unpricedExitWarnings = leverageExitOracleWarnings({
    chainId: request.chainId,
    exits: exits.filter(({ bounds }) => bounds === null || bounds.maxCollateral === 0n),
    prices: new Map(),
  });
  // A failure that stops the run keeps the Settler doubts and exit oracle warnings already known.
  const stopWith = (error: unknown, warnings: readonly SimulationWarning[]) => {
    if (!isSimulationPackageError(error)) {
      throw error;
    }
    return toFailureReport([error], { warnings });
  };

  let settler: ZeroExSettlerRegistryState | null = null;
  let signedBoundFailures: SimulationPackageError[];
  // Until the oracle reads resolve, only the exits no price can bound are known.
  let exitWarnings: readonly SimulationWarning[] = unpricedExitWarnings;
  let leverageCall: LeverageCall | undefined;
  let rollCall: MidnightRollCall | undefined;
  try {
    // A roll must run as one sender call to the registered BlueFallbackRolling that signs the limit's values.
    rollCall =
      environment.roll === undefined
        ? undefined
        : matchMidnightRollCall({
            limit: environment.roll,
            transactions: request.transactions,
            owner: environment.owner,
            rolling: getChainAddress(request.chainId, 'blueFallbackRolling'),
          });
    // A leverage operation must run as one call to the registered bundle that signs its inputs and quote.
    leverageCall =
      environment.leverage === undefined
        ? undefined
        : matchLeverageCall({
            limit: environment.leverage,
            transactions: request.transactions,
            owner: environment.owner,
            bundle: getChainAddress(request.chainId, 'bundles.zeroExLeverageBundlesV1'),
            wNative: environment.wNative,
          });
    // A Lever's worst signed swap price must stay within the builder's maximum
    // deviation from its market oracle at the simulation block.
    const levers = findLeverOracleBounds({
      chainId: request.chainId,
      transactions: request.transactions,
    });
    const oracles = [
      ...levers.map(({ oracle }) => oracle),
      ...exits.flatMap(({ oracle }) => (oracle === null ? [] : [oracle])),
    ];
    // Each read saves what it found as soon as it resolves, so a failure or the deadline keeps it.
    const reads = [
      zeroExSwaps.length > 0
        ? readZeroExSettlerRegistry({
            client: params.client,
            signal,
            blockHash: pinnedBlock.hash,
          }).then((state) => {
            settler = state;
            return state;
          })
        : null,
      oracles.length === 0
        ? new Map<string, bigint | null>()
        : readLeverOraclePrices({
            client: params.client,
            signal,
            oracles,
            blockHash: pinnedBlock.hash,
          }).then((read) => {
            exitWarnings = leverageExitOracleWarnings({
              chainId: request.chainId,
              exits,
              prices: read,
            });
            return read;
          }),
    ] as const;
    // With an exit, both reads settle before a failed read is reported, so the other's warnings are kept.
    if (exits.length > 0) {
      await withinDeadline(Promise.allSettled(reads));
    }
    const [, prices] = await withinDeadline(Promise.all(reads));
    // A Midnight take's signed slippage bound must stay within the builders' maximum distance
    // from the outcome across its own offers, best price first.
    signedBoundFailures = [
      ...leverOracleFailures({ levers, prices }),
      ...midnightTakeBoundFailures({
        chainId: request.chainId,
        transactions: request.transactions,
      }),
    ];
  } catch (error) {
    return stopWith(error, [...settlerWarnings(settler), ...exitWarnings]);
  }
  const leverageWarnings = [...settlerWarnings(settler), ...exitWarnings];
  if (signedBoundFailures.length > 0) {
    return toFailureReport(signedBoundFailures, { warnings: leverageWarnings });
  }
  const leverageRetention = zeroExRetentionAddresses({
    swaps: zeroExSwaps,
    settler,
  });

  try {
    const prepared = await planAndExecute(context, {
      pinnedBlock,
      assets,
      leverageRetention,
      leverageCall,
      rollCall,
    });
    return verifyExecution({
      ...params,
      environment,
      ...prepared,
      leverageWarnings,
      leverageRetention,
    });
  } catch (error) {
    return stopWith(error, leverageWarnings);
  }
}

/** Race each pending stage against the single whole-simulation deadline. @internal */
export function deadlineRunner(signal: AbortSignal) {
  const withinDeadline = async <T>(call: Promise<T>): Promise<T> => {
    const timeoutError = () =>
      new RpcTransportError(
        "Simulation timed out. Increase timeoutMs or check the caller's transport.",
        { cause: signal.reason },
      );
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        call.catch((error: unknown) => {
          if (signal.aborted) {
            throw timeoutError();
          }
          throw error;
        }),
        new Promise<never>((_, reject) => {
          onAbort = () => reject(timeoutError());
          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener('abort', onAbort, { once: true });
          }
        }),
      ]);
    } finally {
      if (onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  };

  return withinDeadline;
}

/** Resolve required chain deployments before any RPC call. @internal */
function resolveEnvironment(request: ParsedRequest) {
  const limits = {
    operations: request.limits === 'none' ? [] : request.limits.operations,
  };
  const preview = request.mode === 'preview';
  const owner = request.owner;
  const addresses = _try(() => getChainAddresses(request.chainId), UnsupportedChainIdError);
  const wNative = addresses?.wNative;
  const nativeValue = request.transactions.reduce(
    (total, transaction) =>
      isAddressEqual(transaction.from, owner) ? total + transaction.value : total,
    0n,
  );
  const nativeValueSent = nativeValue > 0n;
  const requiresMorpho =
    limits.operations.length > 0 ||
    (request.limits !== 'none' && request.limits.leverage !== undefined) ||
    (request.limits !== 'none' && request.limits.roll !== undefined) ||
    (request.limits !== 'none' &&
      request.limits.effects?.some(
        (effect) => effect.type === 'blueAuthorization' || effect.type === 'erc20Approval',
      )) ||
    request.authorizations.some(
      (authorization) => authorization.type === 'blueAuthorizationSignature',
    ) ||
    (preview && request.authorizations.length > 0);
  if (requiresMorpho && addresses?.blue == null) {
    throw new UnsupportedChainError(request.chainId);
  }
  const leverage = request.limits === 'none' ? undefined : request.limits.leverage;
  if (leverage !== undefined && !isZeroExLeverageChain(request.chainId)) {
    throw new UnsupportedChainError(request.chainId);
  }
  const morpho = addresses?.blue ?? zeroAddress;
  const requiresBlueBuyCallback = limits.operations.some(
    (operation) => operation.type === 'midnightSupplyBlueMakeLend',
  );
  const roll = request.limits === 'none' ? undefined : request.limits.roll;
  const requiresBlueFallbackRolling =
    roll !== undefined ||
    (request.limits !== 'none' &&
      request.limits.effects?.some(
        (effect) => effect.type === 'midnightBlueFallbackRollingSetConfig',
      ));
  if (requiresBlueFallbackRolling && addresses?.blueFallbackRolling == null) {
    throw new UnsupportedChainError(request.chainId);
  }
  const requiresMidnight =
    roll !== undefined ||
    (request.limits !== 'none' &&
      request.limits.effects?.some(
        (effect) =>
          effect.type === 'midnightAuthorization' ||
          effect.type === 'midnightCancelOffers' ||
          effect.type === 'midnightPublication',
      )) ||
    limits.operations.some(
      (operation) =>
        operation.type === 'midnightSupplyCollateralBatch' ||
        operation.type === 'midnightWithdrawCollateralBatch' ||
        operation.type === 'midnightSupplyCollateral' ||
        operation.type === 'midnightSupplyCollateralMakeBorrow' ||
        operation.type === 'midnightRedeem' ||
        operation.type === 'midnightTakeLend' ||
        operation.type === 'midnightTakeBorrow' ||
        operation.type === 'midnightTakeWithdraw' ||
        operation.type === 'midnightAdapterSell' ||
        operation.type === 'midnightAdapterBuy' ||
        operation.type === 'midnightRepayWithdrawCollateral' ||
        operation.type === 'midnightSupplyCollateralTakeBorrow' ||
        operation.type === 'midnightSupplyBlueMakeLend' ||
        operation.type === 'midnightTakeRepayWithdrawCollateral',
    ) ||
    request.authorizations.some(
      (authorization) => authorization.type === 'midnightAuthorizationSignature',
    );
  if (requiresMidnight && addresses?.midnight == null) {
    throw new UnsupportedChainError(request.chainId);
  }
  const requiresEcrecoverAuthorizer = request.authorizations.some(
    (authorization) => authorization.type === 'midnightAuthorizationSignature',
  );
  if (requiresEcrecoverAuthorizer && addresses?.ecrecoverAuthorizer == null) {
    throw new UnsupportedChainError(request.chainId);
  }
  if (requiresBlueBuyCallback && addresses?.midnightBlueBuyCallbackFactory == null) {
    throw new UnsupportedChainError(request.chainId);
  }
  const midnight = addresses?.midnight ?? zeroAddress;
  const ecrecoverAuthorizer = addresses?.ecrecoverAuthorizer ?? zeroAddress;

  return {
    limits,
    leverage,
    roll,
    preview,
    owner,
    addresses,
    wNative,
    nativeValue,
    nativeValueSent,
    morpho,
    midnight,
    ecrecoverAuthorizer,
  };
}

/** Pin the state block and check every calldata target holds code there. @internal */
async function pinAndCheckTargets(context: PipelineContext) {
  const { client, request, signal, withinDeadline, environment } = context;
  const { limits, wNative, morpho, midnight } = environment;
  // Monad can replace the hash of its latest block before simulation.
  const monad = request.chainId === ChainId.MonadMainnet;
  const pinnedBlock = await withinDeadline(
    resolvePinnedBlock({
      client,
      block: request.block,
      blockNumber: request.blockNumber ?? (monad ? 'finalized' : undefined),
    }),
  );

  // Asset resolution needs only the pinned block. Start it alongside code checks,
  // but retain code-error precedence before planning or executing the request.
  const assets = resolveAssets({
    client,
    signal,
    morpho,
    midnight,
    wNative,
    operations: limits.operations,
    blockHash: pinnedBlock.hash,
  });
  // Observe a rejection even when a code failure ends the run before assets is awaited.
  assets.catch(() => undefined);
  await withinDeadline(
    assertTransactionTargetsHaveCode({
      client,
      signal,
      transactions: request.transactions,
      chainId: request.chainId,
      blockHash: pinnedBlock.hash,
      ...(request.stateOverrides !== undefined && {
        stateOverrides: request.stateOverrides,
      }),
    }),
  );
  return { pinnedBlock, assets };
}

/** Await asset resolution, plan the checks and run `eth_simulateV1` at the pinned block. @internal */
async function planAndExecute(
  context: PipelineContext,
  {
    pinnedBlock,
    assets,
    leverageRetention,
    leverageCall,
    rollCall,
  }: {
    readonly pinnedBlock: StateBlock;
    readonly assets: ReturnType<typeof resolveAssets>;
    readonly leverageRetention: LeverageRetention | undefined;
    readonly leverageCall: LeverageCall | undefined;
    readonly rollCall: MidnightRollCall | undefined;
  },
) {
  const { client, options, request, withinDeadline, environment } = context;
  const { wNative } = environment;
  // With no calldata decoding, the caller's declared `limits.operations`
  // entries are the operations: subjects for state reads and per-operation
  // checks come straight from the limit list.
  const resolved = await withinDeadline(assets);
  const { approvalLimits, observations, retentionReads, plan } = planResolvedExecution(
    { ...context, leverageRetention, leverageCall, rollCall },
    resolved,
  );
  const senderSpendTokens =
    request.limits === 'none'
      ? undefined
      : new Set([
          ...(leverageCall === undefined ? [] : leverageSpendTokens(leverageCall)).map((token) =>
            token.toLowerCase(),
          ),
          ...resolveSenderSpendTokens({
            chainId: request.chainId,
            owner: environment.owner,
            operations: resolved,
            wNative,
            nativeSpendMeasured: new Set(
              observations.operations.flatMap(({ measurements }, index) =>
                measurements.some(
                  (measurement) =>
                    measurement.type === 'native' &&
                    measurement.field === 'assetsPaid' &&
                    isAddressEqual(measurement.account, environment.owner),
                )
                  ? [index]
                  : [],
              ),
            ),
          }),
        ]);
  let senderNativeValueBudget =
    wNative !== undefined &&
    observations.operations.some(({ walletBounds }) =>
      walletBounds?.some(
        (bound) =>
          isAddressEqual(bound.token, wNative) && isAddressEqual(bound.account, environment.owner),
      ),
    )
      ? request.transactions.reduce(
          (value, transaction) =>
            isAddressEqual(transaction.from, environment.owner) &&
            !isAddressEqual(transaction.to, environment.owner)
              ? value + (transaction.value ?? 0n)
              : value,
          0n,
        )
      : undefined;
  if (leverageCall !== undefined) {
    // A leverage request may spend only the native value its Lever wraps.
    senderNativeValueBudget = leverageNativeValue(leverageCall);
  }

  // Execute against the block resolved once above.
  const execution = await withinDeadline(
    executePlan({
      client,
      plan,
      stateBlock: pinnedBlock,
      blockGasLimit: options.blockOverrides?.gasLimit,
      callGasLimit: options.callGasLimit,
      parentHashCheck: options.parentHashCheck ?? request.chainId !== ChainId.StableMainnet,
    }),
  );

  return {
    execution,
    observations,
    retentionReads,
    resolved,
    approvalLimits,
    senderSpendTokens,
    senderNativeValueBudget,
    leverageCall,
    rollCall,
  };
}

/** Collect post-execution failures in pipeline order and assemble success. @internal */
function verifyExecution(context: VerificationContext): SimulationInputReport {
  const { request, environment, execution } = context;
  const warnings: SimulationWarning[] = [...context.leverageWarnings];
  const { preview, owner, morpho } = environment;
  // A revert is terminal: nothing after it is checked.
  if (execution.reverted) {
    return toFailureReport(execution.failures, { warnings });
  }
  const userCalls = execution.calls
    .filter((call) => call.planned.type === 'transaction')
    .map((call) => call.result);
  if (userCalls.length !== request.transactions.length) {
    throw new InvalidSimulationResponseError(
      `Execution returned ${userCalls.length} user call result(s) for ${request.transactions.length} transaction(s)`,
    );
  }

  const failures: SimulationPackageError[] = [...execution.failures];
  const reportedMissingReadIds = new Set(
    failures.flatMap((failure) =>
      failure instanceof SlippageCheckUnavailableError && failure.field !== undefined
        ? [failure.field]
        : [],
    ),
  );
  const collect = <T>(check: () => T): T | undefined => {
    try {
      return check();
    } catch (error) {
      if (!(error instanceof SimulationPackageError)) {
        throw error;
      }
      failures.push(error);
      return undefined;
    }
  };
  const skipTransferChecks = checkEventEvidence({
    context,
    userCalls,
    failures,
  });

  const { transfers, assetChanges, before, after, derivedOperations, skippedOperationIndices } =
    resolveMeasurements({
      context,
      warnings,
      userCalls,
      skipTransferChecks,
      failures,
      reportedMissingReadIds,
      collect,
    });

  const ctx: CheckContext = {
    chainId: request.chainId,
    mode: request.mode,
    block: execution.block,
    owner,
    limits: { operations: derivedOperations.map(({ limit }) => limit) },
  };

  const authorizations = (preview ? request.authorizations : []).map(
    (authorization, authorizationIndex) => ({
      authorizationIndex,
      authorization,
      calls: execution.calls.flatMap(({ planned, result }) =>
        planned.type === 'preparation' && planned.authorizationIndex === authorizationIndex
          ? [{ transaction: planned.transaction, result }]
          : [],
      ),
    }),
  );

  if (skipTransferChecks) {
    return toFailureReport(failures, { warnings });
  }
  const slippage = collect(() =>
    findOperationSlippageFailures({
      ctx,
      operations: derivedOperations,
      before,
      after,
      reportedMissingReadIds,
      skippedOperationIndices,
      transfers,
      logs: userCalls.map((call) => call.logs),
      logsMissing: execution.calls.some(
        (call) => call.planned.type === 'transaction' && call.logsMissing,
      ),
      morpho,
      blueBundles: environment.addresses?.bundles?.blueBundlesV1,
      requestTransactions: request.transactions,
    }),
  );
  if (slippage !== undefined) {
    failures.push(...slippage.failures);
  }
  const measured = { before, after, userCalls, transfers, warnings };
  failures.push(...leverageFailures(context, measured));
  if (context.rollCall !== undefined) {
    failures.push(
      ...verifyMidnightRoll({
        call: context.rollCall,
        owner,
        morpho,
        before,
        after,
        logs: userCalls.map((call) => call.logs),
      }),
    );
  }

  // Retention reads only user-transaction transfers.
  const retention = checkBundlesRetention({
    chainId: request.chainId,
    transfers,
    assetChanges,
    balances: { reads: context.retentionReads, before, after },
    ...(context.leverageRetention !== undefined && {
      leverage: context.leverageRetention,
    }),
  });
  failures.push(...retention.failures);
  warnings.push(...retention.warnings);
  const verification =
    execution.calls.some((call) => call.planned.type === 'transaction' && call.logsMissing) ||
    warnings.some((warning) => warning.code === 'MALFORMED_TRANSFER_LOG') ||
    retention.incomplete
      ? undefined
      : Object.freeze({ retention: retention.status });
  if (failures.length > 0) {
    return toFailureReport(failures, { warnings, verification });
  }
  const checked = slippage?.checked ?? [];

  return assembleSuccess({
    request,
    warnings,
    verification,
    ctx,
    derivedOperations,
    checked,
    leverageCall: context.leverageCall,
    rollCall: context.rollCall,
    authorizations,
    userCalls,
    transfers,
    assetChanges,
  });
}

/** The leverage operation's post-execution failures; none without one. @internal */
function leverageFailures(
  context: VerificationContext,
  measured: Pick<ReturnType<typeof resolveMeasurements>, 'before' | 'after' | 'transfers'> & {
    readonly userCalls: Parameters<typeof assembleResult>[0]['userCalls'];
    readonly warnings: readonly SimulationWarning[];
  },
) {
  const { leverageCall, environment } = context;
  if (leverageCall === undefined) {
    return [];
  }
  return verifyLeverageOperation({
    call: leverageCall,
    owner: environment.owner,
    morpho: environment.morpho,
    wNative: environment.wNative,
    before: measured.before,
    after: measured.after,
    logs: measured.userCalls.map((call) => call.logs),
    transfers: measured.transfers,
    discardedTransferLogs: measured.warnings.filter(
      (warning) => warning.code === 'MALFORMED_TRANSFER_LOG',
    ),
  });
}

/** Inputs shared by pinned execution stages. @internal */
type PipelineContext = Parameters<typeof runSimulation>[0] & {
  readonly signal: AbortSignal;
  readonly withinDeadline: ReturnType<typeof deadlineRunner>;
  readonly environment: ReturnType<typeof resolveEnvironment>;
};
/** Inputs shared by ordered post-execution checks. @internal */
type VerificationContext = Parameters<typeof runSimulation>[0] & {
  readonly environment: ReturnType<typeof resolveEnvironment>;
} & Awaited<ReturnType<typeof planAndExecute>> & {
    /** Settler doubts, then Delever and Close oracle warnings, ahead of every later warning. */
    readonly leverageWarnings: readonly SimulationWarning[];
    /** 0x swap intermediaries the retention check covers, when a leverage call swaps. */
    readonly leverageRetention: LeverageRetention | undefined;
  };

/** 0x swap intermediaries of the request's leverage calls. @internal */
type LeverageRetention = NonNullable<ReturnType<typeof zeroExRetentionAddresses>>;

/** Check pending approvals and plan ordered state, preparation and transaction calls. @internal */
function planResolvedExecution(
  context: PipelineContext & {
    readonly leverageRetention: LeverageRetention | undefined;
    readonly leverageCall: LeverageCall | undefined;
    readonly rollCall: MidnightRollCall | undefined;
  },
  resolved: Awaited<ReturnType<typeof resolveAssets>>,
) {
  const { request, leverageCall, rollCall } = context;
  const { preview, owner, morpho, midnight, wNative, nativeValue, nativeValueSent } =
    context.environment;
  const approvalLimits =
    request.limits === 'none'
      ? undefined
      : resolveApprovalLimits({
          chainId: request.chainId,
          owner,
          operations: resolved,
          explicit: [
            ...(request.limits.approvals ?? []),
            ...(leverageCall === undefined ? [] : leverageApprovals(leverageCall, owner)),
            ...(rollCall === undefined ? [] : midnightRollApprovals(rollCall, owner)),
          ],
        });
  if (preview && approvalLimits !== undefined) {
    assertPendingApprovals({
      authorizations: request.authorizations,
      allowed: approvalLimits.approvals,
      addresses: approvalLimits.eventAddresses,
    });
  }
  const operations = resolved.map((operation) =>
    operation.limit.type === 'midnightSupplyBlueMakeLend'
      ? {
          ...operation,
          blueBuyCallback: getMidnightBlueBuyCallbackAddress({
            chainId: request.chainId,
            owner,
            salt: operation.limit.callbackSalt,
          }),
        }
      : operation,
  );
  const observations = planStateReads({
    operations,
    owner,
    morpho,
    midnight,
    wNative,
    nativeValueSent,
    nativeValue,
  });

  const preparations = preview
    ? prepareAuthorizations({
        authorizations: request.authorizations,
        owner,
        morpho,
        midnight,
      })
    : [];

  const retentionReads = planBundlesRetentionReads({
    chainId: request.chainId,
    tokens: [
      ...observations.reads.flatMap((read) => (read.kind === 'erc20.balance' ? [read.token] : [])),
      // A buy measures assetsPaid from Take events, so no balance read names its loan token.
      ...resolved.flatMap(({ limit, assetsPaid }) =>
        limit.type === 'midnightAdapterBuy' && assetsPaid !== undefined ? [assetsPaid] : [],
      ),
      ...(leverageCall === undefined ? [] : leverageWalletTokens(leverageCall, wNative)),
    ],
    ...(context.leverageRetention !== undefined && {
      leverage: context.leverageRetention,
    }),
  });

  const plan = planExecution({
    request,
    owner,
    preparations,
    reads: [
      ...observations.reads,
      ...retentionReads,
      ...(leverageCall === undefined
        ? []
        : planLeverageReads({ call: leverageCall, owner, morpho, wNative })),
      ...(rollCall === undefined
        ? []
        : planMidnightRollReads({ call: rollCall, owner, morpho, midnight })),
    ],
    afterOnlyReadIds: new Set(
      observations.refinanceMarketParamReads?.flatMap(({ sourceReadId, targetReadId }) => [
        sourceReadId,
        targetReadId,
      ]),
    ),
    derivationReads: planDerivationReads(resolved, { morpho, owner }),
  });

  return { approvalLimits, observations, retentionReads, plan };
}

/** Check approval events, preparation transfers and signature use before transfer derivation. @internal */
function checkEventEvidence({
  context,
  userCalls,
  failures,
}: {
  context: VerificationContext;
  userCalls: Parameters<typeof assembleResult>[0]['userCalls'];
  failures: SimulationPackageError[];
}) {
  const { execution, request, approvalLimits } = context;
  const { owner, preview, morpho, ecrecoverAuthorizer } = context.environment;
  let approvalLogsMissing = false;
  if (approvalLimits !== undefined) {
    const missingLogs = execution.calls.find(
      (call) =>
        (call.planned.type === 'preparation' || call.planned.type === 'transaction') &&
        call.logsMissing,
    )?.planned;
    if (missingLogs?.type === 'preparation' || missingLogs?.type === 'transaction') {
      approvalLogsMissing = true;
      failures.push(
        new ApprovalCheckUnavailableError(
          `Simulation response omitted logs for ${missingLogs.type === 'preparation' ? `authorization ${missingLogs.authorizationIndex}` : `transaction ${missingLogs.transactionIndex}`}; approval checks cannot run. Retry with an RPC that returns eth_simulateV1 logs.`,
        ),
      );
    } else {
      for (const call of execution.calls) {
        const effects = request.limits === 'none' ? [] : (request.limits.effects ?? []);
        const scopedApprovals = effectApprovals(effects, {
          txIdx: call.planned.type === 'transaction' ? call.planned.transactionIndex : -1,
          transactionCount: request.transactions.length,
        });
        failures.push(
          ...findApprovalEventFailures({
            logs: call.result.logs,
            owner,
            allowed: [
              ...approvalLimits.approvals,
              ...scopedApprovals.filter((approval) => approval.type !== 'token'),
            ],
            directTokenApprovals: scopedApprovals.filter((approval) => approval.type === 'token'),
            addresses: approvalLimits.eventAddresses,
          }),
        );
      }
    }
    failures.push(
      ...verifyEffects({
        effects: request.limits === 'none' ? [] : (request.limits.effects ?? []),
        transactions: request.transactions,
        calls: userCalls,
        addresses: approvalLimits.eventAddresses,
        transferOptions: transferParsingOptions(context),
      }),
    );
    if (
      request.limits !== 'none' &&
      request.limits.operations.length === 0 &&
      request.limits.leverage === undefined &&
      request.limits.roll === undefined
    ) {
      failures.push(
        ...verifyControlCalls({
          effects: request.limits.effects ?? [],
          transactions: request.transactions,
          addresses: approvalLimits.eventAddresses,
        }),
      );
    } else if (request.limits !== 'none') {
      failures.push(
        ...verifyPublicationCalls({
          effects: request.limits.effects ?? [],
          transactions: request.transactions,
          addresses: approvalLimits.eventAddresses,
        }),
      );
    }
  }

  // An enabled roll configuration is authority over the sender's position. Like the approval allowlist and
  // outflow checks, it applies only when the request declares limits; "none" checks execution only.
  if (request.limits !== 'none') {
    failures.push(
      ...findUnexpectedRollConfigs({
        calls: execution.calls.flatMap((call) => {
          if (call.planned.type === 'transaction') {
            return [{ logs: call.result.logs, transactionIndex: call.planned.transactionIndex }];
          }
          return call.planned.type === 'preparation' ? [{ logs: call.result.logs }] : [];
        }),
        owner,
        rolling: context.environment.addresses?.blueFallbackRolling ?? undefined,
        declared: declaredRollConfigs({
          limits: request.limits,
          transactionCount: request.transactions.length,
          rollTransactionIndex: context.rollCall?.transactionIndex,
        }),
      }),
    );
  }

  failures.push(...findPreparationTransferFailures(execution.calls));

  // Transfers parsed from partial logs would report slippage that never happened.
  const transactionLogsMissing = execution.calls.some(
    (call) => call.planned.type === 'transaction' && call.logsMissing,
  );
  // An `assertLogs` check already reported the missing logs in `evaluateCalls`.
  let missingLogsReported =
    approvalLogsMissing ||
    (execution.failures.some((failure) => failure instanceof InvalidSimulationResponseError) &&
      execution.calls.some(
        (call) =>
          call.planned.type === 'transaction' &&
          call.logsMissing &&
          (request.transactions[call.planned.transactionIndex]?.assertLogs?.length ?? 0) > 0,
      ));

  // Require final signature-use evidence independently of operation limits;
  // missing logs are already reported once by the approval check.
  if (!preview && !approvalLogsMissing) {
    const signedUseFailures = findSignedAuthorizationUseFailures({
      authorizations: request.authorizations,
      logs: transactionLogsMissing ? undefined : userCalls.flatMap((call) => call.logs),
      morpho,
      ecrecoverAuthorizer,
    });
    if (signedUseFailures.some((failure) => failure instanceof ApprovalCheckUnavailableError)) {
      missingLogsReported = true;
    }
    failures.push(...signedUseFailures);
  }
  // Once missing logs are reported, checks on partial transfers add only noise.
  const skipTransferChecks = transactionLogsMissing && missingLogsReported;

  return skipTransferChecks;
}

/** Derive transfers, decode both state phases and derive operation expectations. @internal */
// oxlint-disable-next-line eslint/max-lines-per-function -- post-simulation checks share one ordered failure pipeline
function resolveMeasurements({
  context,
  warnings,
  userCalls,
  skipTransferChecks,
  failures,
  reportedMissingReadIds,
  collect,
}: {
  context: VerificationContext;
  warnings: SimulationWarning[];
  userCalls: Parameters<typeof assembleResult>[0]['userCalls'];
  skipTransferChecks: boolean;
  failures: SimulationPackageError[];
  reportedMissingReadIds: Set<string>;
  collect: <T>(check: () => T) => T | undefined;
}) {
  const { request, execution, observations } = context;
  const marketParamsFailures = new Map<string, { marketId: Hex; message: string }>();
  const decodePhase = (phase: 'before' | 'after') => {
    const values = new Map<string, ReturnType<typeof decodeStateRead>>();
    for (const read of execution.stateReads) {
      if (
        read.phase !== phase ||
        read.read.kind === 'derivation' ||
        read.read.kind === 'morpho.marketParams'
      ) {
        continue;
      }
      try {
        values.set(read.read.id, decodeStateRead(read.read, read.returnData));
      } catch (error) {
        if (!(error instanceof SimulationPackageError)) {
          throw error;
        }
        // A read already reported unavailable in the other phase is one cause.
        if (!reportedMissingReadIds.has(read.read.id)) {
          failures.push(error);
        }
        reportedMissingReadIds.add(read.read.id);
      }
    }
    return values;
  };
  const decodeMarketParamsPhase = (phase: 'before' | 'after') => {
    const values = new Map<string, ReturnType<typeof decodeMarketParamsRead>>();
    for (const read of execution.stateReads) {
      if (read.phase !== phase || read.read.kind !== 'morpho.marketParams') {
        continue;
      }
      try {
        values.set(read.read.id, decodeMarketParamsRead(read.read, read.returnData));
      } catch (error) {
        if (!(error instanceof SimulationPackageError)) {
          throw error;
        }
        marketParamsFailures.set(read.read.id, {
          marketId: read.read.marketId,
          message: error.message,
        });
      }
    }
    return values;
  };
  const parsed = parseTransfers(userCalls, transferParsingOptions(context));
  const { transfers } = parsed;
  warnings.push(...parsed.warnings);

  const assetChanges = groupAssetChanges(
    transfers.flatMap(({ token, from, to, amount }) => [
      { account: to, token, diff: amount },
      { account: from, token, diff: -amount },
    ]),
  );

  if (!skipTransferChecks && context.senderSpendTokens !== undefined) {
    for (const finding of findUnexpectedSenderTransfers({
      chainId: request.chainId,
      owner: context.environment.owner,
      transfers,
      allowed: context.senderSpendTokens,
      nativeValueBudget: context.senderNativeValueBudget,
    })) {
      warnings.push(
        freezeWarning({
          code: finding.code,
          severity: 'warn',
          message:
            'Undeclared sender token outflow detected; simulation continues without blocking.',
          token: finding.token,
          sender: finding.sender,
          recipients: finding.recipients,
          chainId: request.chainId,
        }),
      );
    }
  }
  const afterMarketParams = decodeMarketParamsPhase('after');
  if (!skipTransferChecks && request.limits !== 'none') {
    const refinanceMarketTokens = observations.refinanceMarketParamReads?.flatMap(
      ({ sourceMarketId, targetMarketId, sourceReadId, targetReadId }) => {
        const source = afterMarketParams.get(sourceReadId);
        const target = afterMarketParams.get(targetReadId);
        if (source === undefined || target === undefined) {
          return [];
        }
        return [
          {
            sourceMarketId,
            targetMarketId,
            sourceToken: source.collateralToken,
            targetToken: target.collateralToken,
          },
        ];
      },
    );
    const { leverageCall, rollCall } = context;
    for (const finding of findUnexpectedPositionChanges({
      owner: context.environment.owner,
      logs: userCalls.flatMap((call) => call.logs),
      operations: request.limits.operations,
      resolvedOperations: context.resolved,
      refinanceMarketTokens,
      morpho: context.environment.morpho,
      midnight: context.environment.midnight,
      leverage:
        leverageCall === undefined
          ? undefined
          : {
              marketId: leverageCall.limit.marketId,
              logs: new Set(userCalls[leverageCall.transactionIndex]?.logs),
            },
      roll:
        rollCall === undefined
          ? undefined
          : {
              marketId: rollCall.limit.marketId,
              blueMarketId: rollCall.limit.blueMarketId,
              logs: new Set(userCalls[rollCall.transactionIndex]?.logs),
            },
    })) {
      warnings.push(
        freezeWarning({
          code: finding.code,
          severity: 'warn',
          message: finding.message,
          protocol: finding.protocol,
          event: finding.event,
          marketId: finding.marketId,
          owner: finding.owner,
          chainId: request.chainId,
        }),
      );
    }
    for (const route of observations.refinanceMarketParamReads ?? []) {
      for (const [readId, marketId] of [
        [route.sourceReadId, route.sourceMarketId],
        [route.targetReadId, route.targetMarketId],
      ] as const) {
        if (!afterMarketParams.has(readId) && !marketParamsFailures.has(readId)) {
          marketParamsFailures.set(readId, {
            marketId,
            message: `Refinance market-parameter read "${readId}" failed during simulation. Check that the endpoint executes view calls in the same block.`,
          });
        }
      }
    }
    for (const { marketId, message } of marketParamsFailures.values()) {
      warnings.push(
        freezeWarning({
          code: 'UNEXPECTED_POSITION_CHANGE',
          severity: 'warn',
          message,
          protocol: 'Blue',
          event: 'MarketParams',
          marketId,
          owner: context.environment.owner,
          chainId: request.chainId,
        }),
      );
    }
  }
  const before = decodePhase('before');
  const after = decodePhase('after');
  const derivationData = new Map(
    execution.stateReads
      .filter((read) => read.phase === 'before' && read.read.kind === 'derivation')
      .map((read) => [read.read.id, read.returnData]),
  );
  const skippedOperationIndices = new Set<number>();
  const derivedOperations = observations.operations.map((operation, index) => {
    const missingDerivation = execution.plan.calls.some(
      (call) =>
        call.type === 'stateRead' &&
        call.read.kind === 'derivation' &&
        call.read.operationIndex === index &&
        reportedMissingReadIds.has(call.read.id),
    );
    const limit = missingDerivation
      ? undefined
      : collect(() =>
          deriveQuote(operation.limit, {
            ...decodeDerivationState(
              { index, operationType: operation.limit.type },
              derivationData,
            ),
            operationIndex: index,
            netWalletAssets: operation.netWalletAssets,
          }),
        );
    if (limit === undefined) {
      skippedOperationIndices.add(index);
    }
    return { ...operation, limit: limit ?? operation.limit };
  });

  return {
    transfers,
    assetChanges,
    before,
    after,
    derivedOperations,
    skippedOperationIndices,
  };
}

/** Strip internal limit fields when assembling the frozen success report. @internal */
function assembleSuccess({
  request,
  warnings,
  verification,
  ctx,
  derivedOperations,
  checked,
  leverageCall,
  rollCall,
  authorizations,
  userCalls,
  transfers,
  assetChanges,
}: {
  request: ParsedRequest;
  warnings: readonly SimulationWarning[];
  verification?: SimulationReportVerification;
  ctx: CheckContext;
  derivedOperations: ReturnType<typeof resolveMeasurements>['derivedOperations'];
  checked: ReturnType<typeof findOperationSlippageFailures>['checked'];
  leverageCall: LeverageCall | undefined;
  rollCall: MidnightRollCall | undefined;
  authorizations: Parameters<typeof assembleResult>[0]['authorizations'];
  userCalls: Parameters<typeof assembleResult>[0]['userCalls'];
  transfers: ReturnType<typeof parseTransfers>['transfers'];
  assetChanges: ReturnType<typeof groupAssetChanges>;
}): SimulationInputReport {
  // A leverage operation is the request's only operation, checked by its own verifier.
  const leverage = leverageCall && {
    limits: {
      operations: [
        {
          ...leverageCall.limit,
          quote: {},
          slippageTolerance: 0n,
          transactionIndex: leverageCall.transactionIndex,
        },
      ],
    },
    operations: [
      {
        checkedLimits: { quote: {}, slippageTolerance: 0n },
        operation: leverageCall.limit.type,
        marketId: leverageCall.limit.marketId,
        account: leverageCall.sender,
        receiver: leverageCall.sender,
      },
    ],
  };
  // A roll is the request's only operation, checked by its own verifier.
  const roll = rollCall && {
    limits: {
      operations: [
        {
          ...rollCall.limit,
          quote: {},
          slippageTolerance: 0n,
          transactionIndex: rollCall.transactionIndex,
        },
      ],
    },
    operations: [
      {
        checkedLimits: { quote: {}, slippageTolerance: 0n },
        operation: rollCall.limit.type,
        marketId: rollCall.limit.marketId,
        blueMarketId: rollCall.limit.blueMarketId,
        collateralIndex: rollCall.limit.collateralIndex,
        account: rollCall.limit.account,
        receiver: rollCall.limit.account,
      },
    ],
  };
  const special = leverage ?? roll;
  const assembled = assembleResult({
    ctx: {
      ...ctx,
      limits: special?.limits ?? {
        operations: derivedOperations.map(
          ({ limit }, index): CheckedInputOperationLimit | CheckedOperationLimit => {
            const publicLimit = { ...limit };
            for (const field of Object.keys(publicLimit)) {
              if (!Object.hasOwn(PUBLIC_OPERATION_FIELDS, field)) {
                Reflect.deleteProperty(publicLimit, field);
              }
            }
            const checkedOperation = checked[index];
            if (checkedOperation === undefined) {
              throw new SimulationValidationError('Missing checked operation limits.');
            }
            const { quote, slippageTolerance, fieldChecks } = checkedOperation.checkedLimits;
            return {
              ...publicLimit,
              quote,
              slippageTolerance,
              ...(fieldChecks === undefined ? {} : { fieldChecks }),
            };
          },
        ),
      },
    },
    request,
    operations: special?.operations ?? checked,
    authorizations,
    userCalls,
    transfers,
    assetChanges,
  });
  return Object.freeze({
    ok: true,
    result: assembled,
    warnings: Object.freeze([...warnings]),
    ...(verification === undefined ? {} : { verification }),
  });
}
