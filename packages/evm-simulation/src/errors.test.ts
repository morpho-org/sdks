import { describe, expect, expectTypeOf, test } from 'vitest';

import {
  AdapterVaultMismatchError,
  AmbiguousExpectedQuoteError,
  ApprovalCheckUnavailableError,
  AuthorizationRequestMismatchError,
  BlacklistViolationError,
  CONSUMER_LIMIT_CHECKS,
  ConsumerLimitViolationError,
  InvalidSimulationResponseError,
  isSimulationPackageError,
  LeverageLimitViolationError,
  LeverageOperationMismatchError,
  MidnightRollMismatchError,
  UnexpectedMidnightRollConfigError,
  LeverageOracleDeviationError,
  LeverageOraclePriceUnavailableError,
  LimitAccountMismatchError,
  MidnightTakeBoundTooLooseSimulationError,
  MissingExpectedQuoteError,
  RpcCapabilityError,
  RpcTransportError,
  SIMULATION_ERROR_CODES,
  SimulationAssertError,
  SimulationEffectError,
  type SimulationErrorCode,
  type SimulationErrorSeverity,
  SimulationExecutionError,
  SimulationInfrastructureError,
  SimulationInvalidRequestError,
  SimulationLogAssertError,
  SimulationPackageError,
  SimulationRevertedError,
  TransactionPlanSimulationError,
  SimulationSafetyError,
  SimulationValidationError,
  SLIPPAGE_CHECK_UNAVAILABLE_REASONS,
  SlippageCheckUnavailableError,
  UnexpectedMidnightAuthorizationError,
  UnexpectedMorphoAuthorizationError,
  UnexpectedPositionChangeError,
  UnexpectedSimulationError,
  UnexpectedTokenApprovalError,
  UnexpectedTokenTransferError,
  UnsupportedChainError,
  UnsupportedLimitActionError,
  UnsupportedOperationError,
  UnusedAuthorizationError,
} from './errors.js';
import * as entryPoint from './index.js';
import {
  AmbiguousExpectedQuoteError as EntryAmbiguousExpectedQuoteError,
  LimitAccountMismatchError as EntryLimitAccountMismatchError,
  MissingExpectedQuoteError as EntryMissingExpectedQuoteError,
  SlippageCheckUnavailableError as EntrySlippageCheckUnavailableError,
  SLIPPAGE_CHECK_UNAVAILABLE_REASONS as EntryUnavailableReasons,
  UnsupportedLimitActionError as EntryUnsupportedLimitActionError,
} from './index.js';

const ERROR_GROUPS = [
  SimulationSafetyError,
  SimulationExecutionError,
  SimulationInvalidRequestError,
  SimulationInfrastructureError,
] as const;
const ERROR_GROUP_BY_CODE = {
  BLACKLIST_ERROR: SimulationSafetyError,
  LEVERAGE_ORACLE_DEVIATION: SimulationSafetyError,
  MIDNIGHT_TAKE_BOUND_TOO_LOOSE: SimulationSafetyError,
  LEVERAGE_ORACLE_PRICE_UNAVAILABLE: SimulationSafetyError,
  LEVERAGE_OPERATION_MISMATCH: SimulationSafetyError,
  LEVERAGE_LIMIT_VIOLATION: SimulationExecutionError,
  ADAPTER_VAULT_MISMATCH: SimulationSafetyError,
  MIDNIGHT_ROLL_MISMATCH: SimulationSafetyError,
  UNEXPECTED_MIDNIGHT_ROLL_CONFIG: SimulationSafetyError,
  SIMULATION_EFFECT_FAILED: SimulationSafetyError,
  UNEXPECTED_TOKEN_APPROVAL: SimulationSafetyError,
  UNEXPECTED_TOKEN_TRANSFER: SimulationSafetyError,
  UNEXPECTED_POSITION_CHANGE: SimulationSafetyError,
  UNEXPECTED_MORPHO_AUTHORIZATION: SimulationSafetyError,
  UNEXPECTED_MIDNIGHT_AUTHORIZATION: SimulationSafetyError,
  CONSUMER_LIMIT_VIOLATION: SimulationExecutionError,
  SIMULATION_ASSERT_FAILED: SimulationExecutionError,
  UNUSED_AUTHORIZATION: SimulationExecutionError,
  SIMULATION_REVERTED: SimulationExecutionError,
  VALIDATION_ERROR: SimulationInvalidRequestError,
  UNSUPPORTED_CHAIN: SimulationInvalidRequestError,
  UNSUPPORTED_OPERATION: SimulationInvalidRequestError,
  AUTHORIZATION_REQUEST_MISMATCH: SimulationInvalidRequestError,
  LIMIT_ACCOUNT_MISMATCH: SimulationInvalidRequestError,
  MISSING_EXPECTED_QUOTE: SimulationInvalidRequestError,
  AMBIGUOUS_EXPECTED_QUOTE: SimulationInvalidRequestError,
  UNSUPPORTED_LIMIT_ACTION: SimulationInvalidRequestError,
  INVALID_TRANSACTION_PLAN: SimulationInvalidRequestError,
  SLIPPAGE_CHECK_UNAVAILABLE: SimulationInfrastructureError,
  APPROVAL_CHECK_UNAVAILABLE: SimulationInfrastructureError,
  RPC_TRANSPORT_ERROR: SimulationInfrastructureError,
  INVALID_SIMULATION_RESPONSE: SimulationInfrastructureError,
  UNEXPECTED_SIMULATION_ERROR: SimulationInfrastructureError,
} satisfies Record<SimulationErrorCode, (typeof ERROR_GROUPS)[number]>;

const SEVERITY_BY_CLASS = {
  BlacklistViolationError: 'fatal',
  LeverageOracleDeviationError: 'fatal',
  LeverageOraclePriceUnavailableError: 'fatal',
  MidnightTakeBoundTooLooseSimulationError: 'fatal',
  LeverageOperationMismatchError: 'fatal',
  AdapterVaultMismatchError: 'fatal',
  MidnightRollMismatchError: 'fatal',
  UnexpectedMidnightRollConfigError: 'fatal',
  SimulationEffectError: 'fatal',
  UnexpectedTokenApprovalError: 'fatal',
  UnexpectedTokenTransferError: 'fatal',
  UnexpectedPositionChangeError: 'fatal',
  UnexpectedMorphoAuthorizationError: 'fatal',
  UnexpectedMidnightAuthorizationError: 'fatal',
  ConsumerLimitViolationError: 'warn',
  LeverageLimitViolationError: 'warn',
  SimulationRevertedError: 'warn',
  SimulationAssertError: 'warn',
  SimulationLogAssertError: 'warn',
  UnusedAuthorizationError: 'error',
  SimulationValidationError: 'error',
  UnsupportedChainError: 'error',
  UnsupportedOperationError: 'error',
  AuthorizationRequestMismatchError: 'error',
  LimitAccountMismatchError: 'error',
  MissingExpectedQuoteError: 'error',
  AmbiguousExpectedQuoteError: 'error',
  UnsupportedLimitActionError: 'error',
  TransactionPlanSimulationError: 'error',
  RpcTransportError: 'error',
  RpcCapabilityError: 'error',
  InvalidSimulationResponseError: 'error',
  SlippageCheckUnavailableError: 'error',
  ApprovalCheckUnavailableError: 'error',
  UnexpectedSimulationError: 'error',
} as const satisfies Record<string, SimulationErrorSeverity>;

const A = '0x0000000000000000000000000000000000000001';
const ASSERTION_FAILURE = {
  transactionIndex: 0,
  phase: 'before',
  assertionIndex: 0,
  assertion: { to: A, data: '0x', check: () => 'failed' },
  returnData: '0x',
} as const;

const errors = [
  new UnusedAuthorizationError(0, {
    type: 'erc2612Permit',
    typedData: {
      domain: { chainId: 1, verifyingContract: A },
      primaryType: 'Permit',
      types: { Permit: [] },
      message: { owner: A, spender: A, value: 1n, nonce: 0n, deadline: 1n },
    },
  }),
  new UnusedAuthorizationError(1, {
    type: 'midnightAuthorizationSignature',
    typedData: {
      domain: { chainId: 1, verifyingContract: A },
      primaryType: 'Authorization',
      types: { Authorization: [] },
      message: {
        authorizer: A,
        authorized: A,
        isAuthorized: true,
        nonce: 1n,
        deadline: 1n,
      },
    },
  }),
  new SimulationRevertedError('reverted'),
  new SimulationAssertError('assertion failed', ASSERTION_FAILURE),
  new SimulationLogAssertError('log assertion failed', {
    transactionIndex: 0,
    assertionIndex: 0,
    assertion: { check: () => 'failed' },
    logs: [],
  }),
  new BlacklistViolationError('retained'),
  new LeverageOracleDeviationError(0, {
    worstPrice: 2n,
    oraclePrice: 1n,
    deviation: 10n ** 18n,
    max: 15n * 10n ** 16n,
  }),
  new LeverageOraclePriceUnavailableError(0, A),
  new MidnightTakeBoundTooLooseSimulationError(0, {
    field: 'target.minSellerAssets',
    value: 1n,
    limit: 9n,
  }),
  new LeverageOperationMismatchError('mismatch', {
    operationType: 'blueLever',
    reason: 'calldata',
  }),
  new MidnightRollMismatchError('mismatch', {
    reason: 'position',
    field: 'debt',
    expected: 2n,
    observed: 1n,
  }),
  new UnexpectedMidnightRollConfigError({
    user: '0x0000000000000000000000000000000000000001',
    midnightMarket: '0x01',
    blueMarket: '0x02',
    transactionIndex: 0,
  }),
  new SimulationEffectError(0, {
    effectType: 'erc20Approval',
    reason: 'expected event missing',
  }),
  new SimulationValidationError('invalid'),
  new UnsupportedChainError(1),
  new RpcTransportError('unavailable'),
  new RpcCapabilityError('unsupported method'),
  new UnsupportedOperationError('unsupported'),
  new InvalidSimulationResponseError('malformed'),
  new SlippageCheckUnavailableError('missing'),
  new ApprovalCheckUnavailableError('unavailable'),
  new UnexpectedMorphoAuthorizationError({
    authorizer: A,
    authorized: A,
    source: 'event',
  }),
  new UnexpectedMidnightAuthorizationError({
    onBehalf: A,
    authorized: A,
  }),
  new UnexpectedTokenApprovalError({
    token: A,
    owner: A,
    spender: A,
    source: 'event',
  }),
  new AuthorizationRequestMismatchError('mismatch'),
  new ConsumerLimitViolationError('limit'),
  new LeverageLimitViolationError('limit', {
    operationType: 'blueLever',
    field: 'collateral',
    check: 'slippageTolerance',
    expected: 2n,
    observed: 1n,
    bound: 2n,
  }),
  new UnexpectedSimulationError('unexpected'),
  new AdapterVaultMismatchError({
    operationIndex: 0,
    adapter: A,
    expected: A,
    actual: A,
  }),
  new LimitAccountMismatchError({ field: 'onBehalf', expected: A, actual: A }),
  new MissingExpectedQuoteError({
    actionType: 'blueSupply',
    field: 'sharesMinted',
    expectedHint: 'hint',
  }),
  new AmbiguousExpectedQuoteError({
    actionType: 'midnightCancelAndMake',
    operations: 2,
  }),
  new UnsupportedLimitActionError('unknownAction'),
  new TransactionPlanSimulationError({ reason: 'invalidPlan', message: 'invalid plan' }),
  new UnexpectedTokenTransferError({ token: A, sender: A, recipients: [A] }),
  new UnexpectedPositionChangeError({
    protocol: 'Blue',
    event: 'Borrow',
    owner: A,
  }),
];

describe('SlippageCheckUnavailableError', () => {
  test('behavior: exposes operation facts without changing message or cause', () => {
    const cause = new Error('original');
    const error = new EntrySlippageCheckUnavailableError('missing', {
      cause,
      operationIndex: 2,
      operationType: 'blueSupply',
      field: 'sharesMinted',
      reason: 'missingRead',
    });
    expect(error).toBeInstanceOf(SlippageCheckUnavailableError);
    expect(error).toMatchObject({
      message: 'missing',
      cause,
      code: 'SLIPPAGE_CHECK_UNAVAILABLE',
      operationIndex: 2,
      operationType: 'blueSupply',
      field: 'sharesMinted',
      reason: 'missingRead',
    });
  });

  test('behavior: legacy constructors keep optional fields', () => {
    const cause = new Error('original');
    const error = new SlippageCheckUnavailableError('missing', { cause });
    expect(error.message).toBe('missing');
    expect(error.cause).toBe(cause);
    expect(error.operationIndex).toBeUndefined();
    expect(error.operationType).toBeUndefined();
    expect(error.field).toBeUndefined();
    expect(error.reason).toBeUndefined();
    expectTypeOf(error.operationIndex).toEqualTypeOf<number | undefined>();
  });

  test('behavior: reasons are a fixed exported set', () => {
    expect(EntryUnavailableReasons).toBe(SLIPPAGE_CHECK_UNAVAILABLE_REASONS);
    expect(SLIPPAGE_CHECK_UNAVAILABLE_REASONS).toEqual([
      'missingRead',
      'emptyData',
      'zeroDerivedAmount',
      'missingEvent',
      'unmatchedEvent',
      'accountMismatch',
      'noRegisteredWrappedNative',
    ]);
  });
});

describe('ConsumerLimitViolationError', () => {
  test('behavior: exposes the structured violation it is given', () => {
    const error = new ConsumerLimitViolationError('limit', {
      operationIndex: 1,
      operationType: 'blueSupply',
      field: 'sharesMinted',
      check: 'slippageTolerance',
      expected: 100n,
      observed: 98n,
      tolerance: 10_000000000000000n,
      bound: 99n,
    });
    expect({ ...error }).toMatchObject({
      code: 'CONSUMER_LIMIT_VIOLATION',
      operationIndex: 1,
      operationType: 'blueSupply',
      field: 'sharesMinted',
      check: 'slippageTolerance',
      expected: 100n,
      observed: 98n,
      tolerance: 10_000000000000000n,
      bound: 99n,
    });
    expect(error.message).toBe('limit');
    expect(error.entry).toBeUndefined();
    expect(
      new ConsumerLimitViolationError('limit', {
        entry: { collateralIndex: 2n },
      }).entry,
    ).toEqual({ collateralIndex: 2n });
  });

  test('behavior: check kinds are a fixed exported set', () => {
    expect(CONSUMER_LIMIT_CHECKS).toMatchInlineSnapshot(`
      [
        "slippageTolerance",
        "derivedBound",
        "exactQuote",
        "inactiveLeg",
        "noMovement",
        "unquotedMarket",
        "positionBound",
        "callbackAlreadyFunded",
        "unchangedState",
        "shareTransfer",
      ]
    `);
  });
});

describe('SimulationPackageError', () => {
  test('the code list and group map cover the stable error surface', () => {
    expect(SIMULATION_ERROR_CODES).toMatchInlineSnapshot(`
      [
        "VALIDATION_ERROR",
        "UNSUPPORTED_CHAIN",
        "RPC_TRANSPORT_ERROR",
        "SIMULATION_REVERTED",
        "SIMULATION_ASSERT_FAILED",
        "BLACKLIST_ERROR",
        "UNSUPPORTED_OPERATION",
        "INVALID_SIMULATION_RESPONSE",
        "SLIPPAGE_CHECK_UNAVAILABLE",
        "AUTHORIZATION_REQUEST_MISMATCH",
        "CONSUMER_LIMIT_VIOLATION",
        "UNEXPECTED_SIMULATION_ERROR",
        "LIMIT_ACCOUNT_MISMATCH",
        "MISSING_EXPECTED_QUOTE",
        "AMBIGUOUS_EXPECTED_QUOTE",
        "UNSUPPORTED_LIMIT_ACTION",
        "UNEXPECTED_TOKEN_APPROVAL",
        "UNEXPECTED_TOKEN_TRANSFER",
        "UNEXPECTED_POSITION_CHANGE",
        "UNEXPECTED_MORPHO_AUTHORIZATION",
        "UNEXPECTED_MIDNIGHT_AUTHORIZATION",
        "APPROVAL_CHECK_UNAVAILABLE",
        "UNUSED_AUTHORIZATION",
        "SIMULATION_EFFECT_FAILED",
        "LEVERAGE_ORACLE_DEVIATION",
        "MIDNIGHT_TAKE_BOUND_TOO_LOOSE",
        "LEVERAGE_ORACLE_PRICE_UNAVAILABLE",
        "LEVERAGE_OPERATION_MISMATCH",
        "LEVERAGE_LIMIT_VIOLATION",
        "ADAPTER_VAULT_MISMATCH",
        "MIDNIGHT_ROLL_MISMATCH",
        "UNEXPECTED_MIDNIGHT_ROLL_CONFIG",
        "INVALID_TRANSACTION_PLAN",
      ]
    `);
    expectTypeOf<keyof typeof ERROR_GROUP_BY_CODE>().toEqualTypeOf<SimulationErrorCode>();
    expectTypeOf<(typeof errors)[number]['code']>().toEqualTypeOf<SimulationErrorCode>();
  });
  test.each(errors)('behavior: $name exposes standard Error fields and code', (error) => {
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(SimulationPackageError);
    expect(error.message).not.toBe('');
    expect(error.stack).toContain(error.name);
    expect(error).not.toHaveProperty('context');
    expect(ERROR_GROUPS.filter((Group) => error instanceof Group)).toEqual([
      ERROR_GROUP_BY_CODE[error.code],
    ]);
    expect(error).not.toHaveProperty('type');
  });

  test('codes are grouped under exactly one public parent class', () => {
    expect(
      Object.fromEntries(
        ERROR_GROUPS.map((Group) => [
          Group.name,
          [
            ...new Set(errors.filter((error) => error instanceof Group).map((error) => error.code)),
          ].sort(),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "SimulationExecutionError": [
          "CONSUMER_LIMIT_VIOLATION",
          "LEVERAGE_LIMIT_VIOLATION",
          "SIMULATION_ASSERT_FAILED",
          "SIMULATION_REVERTED",
          "UNUSED_AUTHORIZATION",
        ],
        "SimulationInfrastructureError": [
          "APPROVAL_CHECK_UNAVAILABLE",
          "INVALID_SIMULATION_RESPONSE",
          "RPC_TRANSPORT_ERROR",
          "SLIPPAGE_CHECK_UNAVAILABLE",
          "UNEXPECTED_SIMULATION_ERROR",
        ],
        "SimulationInvalidRequestError": [
          "AMBIGUOUS_EXPECTED_QUOTE",
          "AUTHORIZATION_REQUEST_MISMATCH",
          "INVALID_TRANSACTION_PLAN",
          "LIMIT_ACCOUNT_MISMATCH",
          "MISSING_EXPECTED_QUOTE",
          "UNSUPPORTED_CHAIN",
          "UNSUPPORTED_LIMIT_ACTION",
          "UNSUPPORTED_OPERATION",
          "VALIDATION_ERROR",
        ],
        "SimulationSafetyError": [
          "ADAPTER_VAULT_MISMATCH",
          "BLACKLIST_ERROR",
          "LEVERAGE_OPERATION_MISMATCH",
          "LEVERAGE_ORACLE_DEVIATION",
          "LEVERAGE_ORACLE_PRICE_UNAVAILABLE",
          "MIDNIGHT_ROLL_MISMATCH",
          "MIDNIGHT_TAKE_BOUND_TOO_LOOSE",
          "SIMULATION_EFFECT_FAILED",
          "UNEXPECTED_MIDNIGHT_AUTHORIZATION",
          "UNEXPECTED_MIDNIGHT_ROLL_CONFIG",
          "UNEXPECTED_MORPHO_AUTHORIZATION",
          "UNEXPECTED_POSITION_CHANGE",
          "UNEXPECTED_TOKEN_APPROVAL",
          "UNEXPECTED_TOKEN_TRANSFER",
        ],
      }
    `);
  });

  test('behavior: codes cover every concrete failure', () => {
    expect(new Set(errors.map((error) => error.code))).toEqual(new Set(SIMULATION_ERROR_CODES));
  });

  test('explains that a native collateral supply must use the simulation owner as its sender', () => {
    const actual = '0x0000000000000000000000000000000000000002';
    const error = new LimitAccountMismatchError({
      field: 'args.accountAddress',
      expected: A,
      actual,
    });
    expect(error.message).toBe(
      `args.accountAddress: action specifies "${actual}", but it must equal the simulation owner "${A}", the account that sends the transaction.`,
    );
  });

  test('behavior: every constructor preserves the original cause', () => {
    const cause = new Error('original');
    const options = { cause };
    const wrapped = [
      new SimulationRevertedError('reverted', undefined, options),
      new SimulationAssertError('assertion failed', ASSERTION_FAILURE, options),
      new BlacklistViolationError('retained', undefined, options),
      new SimulationValidationError('invalid', undefined, options),
      new UnsupportedChainError(1, options),
      ...[
        RpcTransportError,
        RpcCapabilityError,
        UnsupportedOperationError,
        InvalidSimulationResponseError,
        SlippageCheckUnavailableError,
        ApprovalCheckUnavailableError,
        AuthorizationRequestMismatchError,
        ConsumerLimitViolationError,
        UnexpectedSimulationError,
      ].map((Ctor) => new Ctor('failure', options)),
    ];
    for (const error of wrapped) expect(error.cause).toBe(cause);
  });

  test('behavior: specialized fields remain available', () => {
    expect(new SimulationValidationError('invalid', ['transactions']).fieldErrors).toEqual([
      'transactions',
    ]);
    expect(new UnsupportedChainError(123).chainId).toBe(123);
    const assets = [
      {
        address: A,
        token: '0x0000000000000000000000000000000000000002',
        netRetained: 101n,
      },
    ] as const;
    expect(new BlacklistViolationError('retained', assets).assetChanges).toEqual(assets);
    const error = new SimulationAssertError('assertion failed', ASSERTION_FAILURE);
    expect(error).toMatchObject({
      transactionIndex: 0,
      phase: 'before',
      assertionIndex: 0,
      assertion: ASSERTION_FAILURE.assertion,
      returnData: '0x',
    });
  });

  test('behavior: unexpected approval messages instruct consumers not to sign', () => {
    expect(
      new UnexpectedTokenApprovalError({
        token: A,
        owner: A,
        spender: '0x0000000000000000000000000000000000000002',
        source: 'event',
      }).message,
    ).toBe(
      `Token approval for "${A}" from "${A}" to "0x0000000000000000000000000000000000000002" is not part of the requested operation. Do not sign this request; if the approval is intended, add it to limits.approvals.`,
    );
    expect(
      new UnexpectedMorphoAuthorizationError({
        authorizer: A,
        authorized: '0x0000000000000000000000000000000000000002',
        source: 'authorization',
      }).message,
    ).toBe(
      `Morpho authorization from "${A}" to "0x0000000000000000000000000000000000000002" is not part of the requested operation. Do not sign this request; if the authorization is intended, add it to limits.approvals.`,
    );
    expect(
      new UnexpectedMidnightAuthorizationError({
        onBehalf: A,
        authorized: '0x0000000000000000000000000000000000000002',
      }).message,
    ).toBe(
      `Midnight authorization from "${A}" to "0x0000000000000000000000000000000000000002" is not part of the requested operation. Do not sign this request; if the authorization is intended, add it to limits.approvals.`,
    );
    const unexpectedMidnight = new UnexpectedMidnightAuthorizationError({
      onBehalf: A,
      authorized: '0x0000000000000000000000000000000000000002',
      allowlistable: false,
    });
    expect(unexpectedMidnight.allowlistable).toBe(false);
    expect(unexpectedMidnight.message).toBe(
      `Midnight authorization from "${A}" to "0x0000000000000000000000000000000000000002" is not part of any supported operation and cannot be added to limits.approvals. Do not sign this request.`,
    );
    expect(
      new UnexpectedMidnightAuthorizationError({
        onBehalf: A,
        authorized: A,
      }).allowlistable,
    ).toBe(true);
    const nft = new UnexpectedTokenApprovalError({
      token: A,
      owner: A,
      spender: '0x0000000000000000000000000000000000000002',
      source: 'event',
      allowlistable: false,
    });
    expect(nft.allowlistable).toBe(false);
    expect(nft.message).toBe(
      `Approval for "${A}" from "${A}" to "0x0000000000000000000000000000000000000002" is not part of any supported operation and cannot be added to limits.approvals. Do not sign this request.`,
    );
    expect(
      new UnexpectedTokenApprovalError({
        token: A,
        owner: A,
        spender: A,
        source: 'event',
      }).allowlistable,
    ).toBe(true);
    const foreignDomain = new UnexpectedMorphoAuthorizationError({
      authorizer: A,
      authorized: A,
      source: 'authorization',
      allowlistable: false,
    });
    expect(foreignDomain.allowlistable).toBe(false);
    expect(foreignDomain.message).toBe(
      `Morpho authorization from "${A}" to "${A}" is not part of any supported operation and cannot be added to limits.approvals. Do not sign this request.`,
    );
    expect(
      new UnusedAuthorizationError(0, {
        type: 'midnightAuthorizationSignature',
        typedData: {
          domain: { chainId: 1, verifyingContract: A },
          primaryType: 'Authorization',
          types: { Authorization: [] },
          message: {
            authorizer: A,
            authorized: A,
            isAuthorized: true,
            nonce: 1n,
            deadline: 1n,
          },
        },
      }).message,
    ).toContain('SetIsAuthorized');
  });
});

describe('severity', () => {
  test('behavior: every exported concrete error class has a pinned severity', () => {
    const abstractClasses = new Set<unknown>([SimulationPackageError, ...ERROR_GROUPS]);
    const exportedClasses = Object.entries(entryPoint)
      .filter(
        ([, value]) =>
          typeof value === 'function' &&
          value.prototype instanceof SimulationPackageError &&
          !abstractClasses.has(value),
      )
      .map(([name]) => name)
      .sort();
    expect(exportedClasses).toEqual(Object.keys(SEVERITY_BY_CLASS).sort());
    expect([...new Set(errors.map((error) => error.constructor.name))].sort()).toEqual(
      exportedClasses,
    );
    for (const error of errors)
      expect([error.constructor.name, error.severity]).toEqual([
        error.constructor.name,
        SEVERITY_BY_CLASS[error.constructor.name as keyof typeof SEVERITY_BY_CLASS],
      ]);
    const severities: SimulationErrorSeverity[] = Object.values(SEVERITY_BY_CLASS);
    const count = (level: SimulationErrorSeverity) =>
      severities.filter((severity) => severity === level).length;
    expect([count('fatal'), count('error'), count('warn')]).toEqual([14, 16, 5]);
  });

  test('behavior: groups set the default and only UnusedAuthorizationError overrides it', () => {
    const defaults = new Map<unknown, SimulationErrorSeverity>([
      [SimulationSafetyError, 'fatal'],
      [SimulationExecutionError, 'warn'],
      [SimulationInvalidRequestError, 'error'],
      [SimulationInfrastructureError, 'error'],
    ]);
    const overrides = errors
      .filter((error) => {
        const group = ERROR_GROUPS.find((parent) => error instanceof parent);
        return error.severity !== defaults.get(group);
      })
      .map((error) => error.constructor.name);
    expect([...new Set(overrides)]).toEqual(['UnusedAuthorizationError']);
  });

  test('behavior: severity is required on the base type, the groups and the failed report', () => {
    expectTypeOf<
      entryPoint.SimulationPackageError['severity']
    >().toEqualTypeOf<entryPoint.SimulationErrorSeverity>();
    expectTypeOf<
      entryPoint.SimulationFailure['severity']
    >().toEqualTypeOf<entryPoint.SimulationErrorSeverity>();
    expectTypeOf<entryPoint.SimulationErrorSeverity>().toEqualTypeOf<'fatal' | 'error' | 'warn'>();
    expectTypeOf<
      entryPoint.SimulationSafetyError['severity']
    >().toEqualTypeOf<SimulationErrorSeverity>();
    expectTypeOf<
      entryPoint.SimulationExecutionError['severity']
    >().toEqualTypeOf<SimulationErrorSeverity>();
    expectTypeOf<
      entryPoint.SimulationInvalidRequestError['severity']
    >().toEqualTypeOf<SimulationErrorSeverity>();
    expectTypeOf<
      entryPoint.SimulationInfrastructureError['severity']
    >().toEqualTypeOf<SimulationErrorSeverity>();
    expectTypeOf<
      entryPoint.UnusedAuthorizationError['severity']
    >().toEqualTypeOf<SimulationErrorSeverity>();
  });
});

describe('error names match class names', () => {
  test.each([
    {
      error: new SimulationRevertedError('x'),
      expected: 'SimulationRevertedError',
    },
    {
      error: new SimulationAssertError('assertion failed', ASSERTION_FAILURE),
      expected: 'SimulationAssertError',
    },
    {
      error: new SimulationLogAssertError('log assertion failed', {
        transactionIndex: 0,
        assertionIndex: 0,
        assertion: { check: () => 'failed' },
        logs: [],
      }),
      expected: 'SimulationLogAssertError',
    },
    {
      error: new BlacklistViolationError('x'),
      expected: 'BlacklistViolationError',
    },
    { error: new RpcTransportError('x'), expected: 'RpcTransportError' },
    {
      error: new SimulationValidationError('x'),
      expected: 'SimulationValidationError',
    },
    {
      error: new UnsupportedChainError(1),
      expected: 'UnsupportedChainError',
    },
  ])('name: $expected', ({ error, expected }) => {
    expect(error.name).toBe(expected);
  });
});

describe('RpcCapabilityError', () => {
  test('behavior: callers that match RpcTransportError by class, name or code still catch it', () => {
    const error = new RpcCapabilityError('unsupported method');
    expect(error).toBeInstanceOf(RpcTransportError);
    expect(error).toMatchObject({ name: 'RpcTransportError', code: 'RPC_TRANSPORT_ERROR' });
    expect(new RpcTransportError('down')).not.toBeInstanceOf(RpcCapabilityError);
  });
});

describe('SimulationAssertError', () => {
  test('is not a transaction revert', () => {
    expect(new SimulationAssertError('assertion failed', ASSERTION_FAILURE)).not.toBeInstanceOf(
      SimulationRevertedError,
    );
  });
});

describe('SimulationLogAssertError', () => {
  test('copies the assertion and logs while preserving coordinates', () => {
    const assertion = { check: () => 'failed' };
    const logs = [] as const;
    const error = new SimulationLogAssertError('log assertion failed', {
      transactionIndex: 1,
      assertionIndex: 2,
      assertion,
      logs,
    });
    expect(error).toMatchObject({
      name: 'SimulationLogAssertError',
      code: 'SIMULATION_ASSERT_FAILED',
      transactionIndex: 1,
      assertionIndex: 2,
      assertion,
      logs,
    });
    expect(error.assertion).not.toBe(assertion);
    expect(error.logs).not.toBe(logs);
    expect(SIMULATION_ERROR_CODES).not.toContain('SIMULATION_LOG_ASSERT_FAILED');
  });
});

describe('SimulationRevertedError', () => {
  test('default', () => {
    const error = new SimulationRevertedError('Transaction 0 reverted');
    expect(error.message).toBe('Transaction 0 reverted');
    expect(error.revertData).toBeUndefined();
    expect(error.transactionIndex).toBeUndefined();
    expect(error.cause).toBeUndefined();
    expect(error.code).toBe('SIMULATION_REVERTED');
    for (const field of ['context', 'reason', 'details']) {
      expect(error).not.toHaveProperty(field);
    }
    expectTypeOf<SimulationPackageError>().not.toHaveProperty('context');
  });

  test('behavior: preserves transaction index and original cause', () => {
    const cause = { message: 'provider diagnostic' };
    const error = new SimulationRevertedError('reverted', '0x', {
      transactionIndex: 0,
      cause,
    });
    expect(error.transactionIndex).toBe(0);
    expect(error.cause).toBe(cause);
  });

  test.each(['0x', '0xDEADBEEF', '0x1234'] as const)(
    'behavior: preserves exact bytes %s',
    (data) => {
      expect(new SimulationRevertedError('reverted', data).revertData).toBe(data);
    },
  );
});

describe('isSimulationPackageError', () => {
  test.each([undefined, 'info', 1])(
    'behavior: rejects a structural error with severity %s',
    (severity) => {
      expect(
        isSimulationPackageError({
          name: 'SimulationRevertedError',
          code: 'SIMULATION_REVERTED',
          message: 'reverted',
          severity,
        }),
      ).toBe(false);
    },
  );

  test('behavior: narrows legacy objects to assignable package errors', () => {
    const value: unknown = {
      name: 'SimulationRevertedError',
      code: 'SIMULATION_REVERTED',
      message: 'reverted',
      severity: 'warn',
    };
    expect(isSimulationPackageError(value)).toBe(true);
    if (isSimulationPackageError(value)) {
      expectTypeOf(value).toEqualTypeOf<SimulationPackageError>();
      const packageErrors: SimulationPackageError[] = [];
      packageErrors.push(value);
      expect(packageErrors).toEqual([value]);
    }
  });

  test('behavior: unused authorization identity survives a renamed constructor', () => {
    class Renamed extends UnusedAuthorizationError {}
    const error = new Renamed(0, (errors[0] as UnusedAuthorizationError).authorization);
    expect(error.name).toBe('UnusedAuthorizationError');
    expect(
      isSimulationPackageError({
        name: error.name,
        code: error.code,
        message: error.message,
        severity: error.severity,
      }),
    ).toBe(true);
  });

  test.each(errors)('behavior: recognizes $name across bundles', (error) => {
    expect(isSimulationPackageError(error)).toBe(true);
    expect(
      isSimulationPackageError({
        name: error.name,
        code: error.code,
        message: error.message,
        severity: error.severity,
      }),
    ).toBe(true);
    expect(
      isSimulationPackageError({
        name: 'ForeignError',
        code: error.code,
        message: error.message,
        severity: error.severity,
      }),
    ).toBe(false);
  });

  test.each([
    null,
    undefined,
    [],
    'failure',
    1,
    new Error('failure'),
    {},
    { name: 'SimulationRevertedError', code: 'SIMULATION_REVERTED' },
    {
      name: 'SimulationRevertedError',
      code: 'UNKNOWN',
      message: 'failure',
      severity: 'warn',
    },
    {
      name: 'SimulationLogAssertError',
      code: 'SIMULATION_REVERTED',
      message: 'failure',

      severity: 'warn',
    },
    {
      name: 'RpcTransportError',
      code: 'SIMULATION_REVERTED',
      message: 'failure',

      severity: 'warn',
    },
    { code: 'SIMULATION_REVERTED', message: 'failure' },
  ])('behavior: rejects unrelated or malformed values', (value) => {
    expect(isSimulationPackageError(value)).toBe(false);
  });
});

test('the entry point exports the toSimulationLimits errors', () => {
  expect(EntryAmbiguousExpectedQuoteError).toBe(AmbiguousExpectedQuoteError);
  expect(EntryLimitAccountMismatchError).toBe(LimitAccountMismatchError);
  expect(EntryMissingExpectedQuoteError).toBe(MissingExpectedQuoteError);
  expect(EntryUnsupportedLimitActionError).toBe(UnsupportedLimitActionError);
});
