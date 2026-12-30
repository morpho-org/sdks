import type {
  SignatureRequest,
  Step,
  TransactionPlan,
  TransactionPlanIntentResolution,
} from '@morpho-org/morpho-sdk';

import { OfferUtils, Payload } from '@morpho-org/morpho-sdk/midnight/utils';
import { isShippedZeroExLeverageBundle } from '@morpho-org/morpho-ts';
import { type Address, type Hex, isAddress, isAddressEqual, isHex } from 'viem';

import { TransactionPlanSimulationError } from '../errors.js';

/**
 * Checks that `plan` holds exactly the terms `expected` rebuilds from the intent: the header, one
 * operation step whose signed inputs are the intent's, and before it only the approval and
 * authorization steps that fund that operation, with every signature request used by it.
 * Addresses compare case-insensitively; step ids and labels are not compared. @internal
 * @throws {TransactionPlanSimulationError} `"intentMismatch"` naming the first differing field
 *   and, for a step, its index.
 */
export function assertPlanMatchesIntent(
  plan: TransactionPlan,
  expected: TransactionPlanIntentResolution,
): void {
  if (plan.expiresAt !== expected.expiresAt) {
    throw mismatch({
      field: 'expiresAt',
      message: `expires at "${plan.expiresAt}", but the intent gives "${expected.expiresAt}"`,
    });
  }
  if ((plan.calldataOrigin ?? '').toLowerCase() !== (expected.calldataOrigin ?? '').toLowerCase()) {
    throw mismatch({
      field: 'calldataOrigin',
      message: `appends calldata origin "${plan.calldataOrigin ?? ''}", but the intent gives "${expected.calldataOrigin ?? ''}"`,
    });
  }
  const operations = plan.steps.flatMap((step, index) =>
    step.action.type === expected.action.type ? [index] : [],
  );
  const [stepIndex] = operations;
  if (operations.length !== 1 || stepIndex === undefined) {
    throw mismatch({
      field: 'steps',
      message: `has ${operations.length} "${expected.action.type}" steps, but the intent gives exactly one`,
    });
  }
  const operation = plan.steps[stepIndex] as Step;
  const requests = usedRequests(plan, { operation, stepIndex });
  if (expected.action.type === 'vaultV2MidnightPost') {
    const types = expected.publication?.isSubRatifier
      ? ['vaultV2MidnightApprove']
      : ['vaultV2MidnightEnable', 'vaultV2MidnightApprove'];
    if (stepIndex !== types.length) {
      throw mismatch({ field: 'steps', message: 'has the wrong number of allocator approvals' });
    }
    const wanted = expected.action.inputs;
    types.forEach((type, index) => {
      const action = plan.steps[index]?.action;
      if (
        action?.type !== type ||
        firstDifference({ actual: action.inputs, wanted }, 'inputs') !== undefined
      ) {
        throw mismatch({
          field: 'steps',
          stepIndex: index,
          message: 'has an allocator approval inconsistent with the intended offer root',
        });
      }
    });
  } else {
    plan.steps.slice(0, stepIndex).forEach((step, index) => {
      assertPrerequisite(step, { index, plan, expected });
    });
  }
  const granted = plan.steps
    .slice(0, stepIndex)
    .some(({ action }) => action.type === 'zeroExLeverageAuthorization');
  assertTrailingSteps(plan, { stepIndex, granted, expected });
  assertRequests(requests, { plan, expected, stepIndex });
  const authorization = requests.morphoAuthorization;
  const inputs: Record<string, unknown> = { ...expected.action.inputs };
  if (authorization?.kind === 'morphoAuthorization') {
    inputs.authorizationNonce = authorization.args.nonce;
  } else if ('authorizationNonce' in inputs) {
    inputs.authorizationNonce = 0n;
  }
  const actual: Record<string, unknown> = { ...operation.action.inputs };
  if (expected.publication !== undefined) {
    delete actual.payload;
  }
  const difference = firstDifference({ actual, wanted: inputs }, 'inputs');
  if (difference !== undefined) {
    throw mismatch({
      field: difference,
      stepIndex,
      message: `signs ${difference} as "${show(read(operation.action.inputs, difference))}", but the intent gives "${show(read(inputs, difference))}"`,
    });
  }
}

/**
 * Checks that a maker publication's payload decodes to the items the intent's offer tree gives, in
 * order: the offer structs and ratifier data. The payload is gzip-compressed, so its bytes are
 * decoded rather than rebuilt; `assertPlanMatchesIntent` checks every other input. @internal
 * @throws {TransactionPlanSimulationError} `"intentMismatch"` at `inputs.payload` when the payload
 *   does not decode or holds other items.
 */
export async function assertPublicationPayload(
  plan: TransactionPlan,
  expected: TransactionPlanIntentResolution,
): Promise<void> {
  const items = expected.publication?.items;
  if (items === undefined) {
    return;
  }
  const stepIndex = plan.steps.findIndex(({ action }) => action.type === expected.action.type);
  const inputs = plan.steps[stepIndex]?.action.inputs as { readonly payload?: unknown } | undefined;
  const payload = inputs?.payload;
  const wanted = items.map(({ offer, ratifierData }) => ({
    offer: OfferUtils.toStruct({ offer }),
    ratifierData,
  }));
  let actual: readonly unknown[];
  try {
    actual = (await Payload.decode(payload as Hex)).map(({ offer, ratifierData }) => ({
      offer: OfferUtils.toStruct({ offer }),
      ratifierData,
    }));
  } catch {
    throw mismatch({
      field: 'inputs.payload',
      stepIndex,
      message: "publishes a payload that does not decode, but the intent's offer tree gives one",
    });
  }
  const difference = firstDifference({ actual, wanted }, 'inputs.payload');
  if (difference !== undefined) {
    throw mismatch({
      field: difference,
      stepIndex,
      message: `publishes ${difference} as "${show(read(actual, difference.replace('inputs.payload', 'x')))}", but the intent's offer tree gives "${show(read(wanted, difference.replace('inputs.payload', 'x')))}"`,
    });
  }
}

/**
 * Nothing follows the operation, except one revocation of a ZeroEx bundle granted before it. A grant
 * to an integrator-registered bundle must be revoked; a grant to the shipped bundle may stay, and
 * plans stored by earlier SDK versions may still revoke it.
 */
function assertTrailingSteps(
  plan: TransactionPlan,
  {
    stepIndex,
    granted,
    expected,
  }: {
    readonly stepIndex: number;
    readonly granted: boolean;
    readonly expected: TransactionPlanIntentResolution;
  },
): void {
  const after = plan.steps.slice(stepIndex + 1);
  const [revocation, extra] = after;
  const bundle = expected.leverage?.bundle;
  if (
    granted &&
    revocation === undefined &&
    (bundle === undefined || !isShippedZeroExLeverageBundle(plan.chainId, bundle))
  ) {
    throw mismatch({
      field: 'steps',
      message: `authorizes a leverage bundle the registry does not ship before its "${expected.action.type}" step, but does not revoke it after`,
    });
  }
  if (revocation === undefined) {
    return;
  }
  if (!granted || revocation.action.type !== 'zeroExLeverageRevocation' || extra !== undefined) {
    const index = !granted || revocation.action.type !== 'zeroExLeverageRevocation' ? 1 : 2;
    throw mismatch({
      field: 'steps',
      stepIndex: stepIndex + index,
      message: `has a "${plan.steps[stepIndex + index]?.action.type}" step after its "${expected.action.type}" step, which the intent does not need`,
    });
  }
  assertBundleGrant(revocation, { index: stepIndex + 1, plan, expected });
}

function assertBundleGrant(
  step: Step,
  {
    index,
    plan,
    expected,
  }: {
    readonly index: number;
    readonly plan: TransactionPlan;
    readonly expected: TransactionPlanIntentResolution;
  },
): void {
  const { leverage } = expected;
  if (leverage === undefined || !leverage.authorization) {
    throw mismatch({
      field: 'steps',
      stepIndex: index,
      message: `has a "${step.action.type}" step, but the intent needs no leverage bundle authorization`,
    });
  }
  const inputs = step.action.inputs as { readonly account?: unknown; readonly bundle?: unknown };
  for (const [field, actual, wanted] of [
    ['bundle', inputs.bundle, leverage.bundle],
    ['account', inputs.account, plan.account],
  ] as const) {
    if (!sameAddress(actual, wanted)) {
      throw mismatch({
        field: `inputs.${field}`,
        stepIndex: index,
        message: `${step.action.type === 'zeroExLeverageRevocation' ? 'revokes' : 'authorizes'} with ${field} "${String(actual)}", but the intent gives "${wanted}"`,
      });
    }
  }
}

/**
 * The pull an approval of `token` funds: the operation's single pull, or the Midnight or leverage
 * pull of the same token (the first one when none matches, so the mismatch names the token).
 */
function approvedPull(
  token: unknown,
  expected: TransactionPlanIntentResolution,
): { readonly token: Address; readonly spender: Address } | undefined {
  if (expected.tokenPull !== undefined) {
    return expected.tokenPull;
  }
  const [firstMidnight] = expected.midnight?.tokenPulls ?? [];
  if (firstMidnight !== undefined) {
    return (
      expected.midnight?.tokenPulls.find((pull) => sameAddress(token, pull.token)) ?? firstMidnight
    );
  }
  const { leverage } = expected;
  const [first] = leverage?.tokenPulls ?? [];
  if (leverage === undefined || first === undefined) {
    return undefined;
  }
  const match = leverage.tokenPulls.find((pull) => sameAddress(token, pull.token)) ?? first;
  return { token: match.token, spender: leverage.bundle };
}

function assertPrerequisite(
  step: Step,
  {
    index,
    plan,
    expected,
  }: {
    readonly index: number;
    readonly plan: TransactionPlan;
    readonly expected: TransactionPlanIntentResolution;
  },
): void {
  const { action } = step;
  if (action.type === 'zeroExLeverageAuthorization') {
    assertBundleGrant(step, { index, plan, expected });
    return;
  }
  if (action.type === 'erc20Approval') {
    const pull = approvedPull(action.inputs.token, expected);
    if (pull === undefined) {
      throw mismatch({
        field: 'steps',
        stepIndex: index,
        message: 'approves a token, but the intent pulls none',
      });
    }
    for (const [field, actual, wanted] of [
      ['token', action.inputs.token, pull.token],
      ['spender', action.inputs.spender, pull.spender],
      ['account', action.inputs.account, plan.account],
    ] as const) {
      if (!sameAddress(actual, wanted)) {
        throw mismatch({
          field: `inputs.${field}`,
          stepIndex: index,
          message: `approves with ${field} "${actual}", but the intent gives "${wanted}"`,
        });
      }
    }
    return;
  }
  if (action.type === 'midnightAuthorization') {
    const authorized = expected.midnight?.authorized;
    if (authorized === undefined) {
      throw mismatch({
        field: 'steps',
        stepIndex: index,
        message: 'authorizes on Midnight, but the intent needs no Midnight authorization',
      });
    }
    if (!sameAddress(action.inputs.account, plan.account)) {
      throw mismatch({
        field: 'inputs.account',
        stepIndex: index,
        message: `authorizes for "${action.inputs.account}", not the plan's account`,
      });
    }
    return;
  }
  if (action.type === 'morphoAuthorization') {
    if (expected.authorization === undefined) {
      throw mismatch({
        field: 'steps',
        stepIndex: index,
        message: 'authorizes on Morpho, but the intent needs no authorization',
      });
    }
    if (!sameAddress(action.inputs.account, plan.account)) {
      throw mismatch({
        field: 'inputs.account',
        stepIndex: index,
        message: `authorizes for "${action.inputs.account}", not the plan's account`,
      });
    }
    return;
  }
  if (
    action.type === 'midnightBlueFallbackRollingAuthorization' ||
    action.type === 'midnightBlueFallbackRollingMorphoAuthorization'
  ) {
    assertRollingGrant(step, { index, plan, expected });
    return;
  }
  throw mismatch({
    field: 'steps',
    stepIndex: index,
    message: `has a "${action.type}" step before its operation, which the intent does not need`,
  });
}

/** A BlueFallbackRolling authorization step is allowed only before a `setConfig` that enables it. */
function assertRollingGrant(
  step: Step,
  {
    index,
    plan,
    expected,
  }: {
    readonly index: number;
    readonly plan: TransactionPlan;
    readonly expected: TransactionPlanIntentResolution;
  },
): void {
  if (expected.rolling === undefined) {
    throw mismatch({
      field: 'steps',
      stepIndex: index,
      message: `has a "${step.action.type}" step, but the intent needs no BlueFallbackRolling authorization`,
    });
  }
  const inputs = step.action.inputs as { readonly account?: unknown; readonly chainId?: unknown };
  if (!sameAddress(inputs.account, plan.account)) {
    throw mismatch({
      field: 'inputs.account',
      stepIndex: index,
      message: `authorizes BlueFallbackRolling for "${String(inputs.account)}", not the plan's account`,
    });
  }
  if (inputs.chainId !== plan.chainId) {
    throw mismatch({
      field: 'inputs.chainId',
      stepIndex: index,
      message: `authorizes BlueFallbackRolling on chain "${String(inputs.chainId)}", but the plan is for chain "${plan.chainId}"`,
    });
  }
}

type UsedRequests = Readonly<Record<string, SignatureRequest>>;

function usedRequests(
  plan: TransactionPlan,
  { operation, stepIndex }: { readonly operation: Step; readonly stepIndex: number },
): UsedRequests {
  const ids: Readonly<Record<string, unknown>> =
    'signatureRequestIds' in operation.action ? (operation.action.signatureRequestIds ?? {}) : {};
  const used: Record<string, SignatureRequest> = {};
  for (const [role, id] of Object.entries(ids)) {
    const request = plan.signatureRequests.find((candidate) => candidate.id === id);
    if (request === undefined) {
      throw mismatch({
        field: `signatureRequestIds.${role}`,
        stepIndex,
        message: `references signature request "${String(id)}", which the plan does not hold`,
      });
    }
    used[role] = request;
  }
  const unused = plan.signatureRequests.find((request) => !Object.values(used).includes(request));
  if (unused !== undefined) {
    throw mismatch({
      field: 'signatureRequests',
      message: `holds signature request "${unused.id}", which its operation does not use`,
    });
  }
  return used;
}

function assertRequests(
  requests: UsedRequests,
  {
    plan,
    expected,
    stepIndex,
  }: {
    readonly plan: TransactionPlan;
    readonly expected: TransactionPlanIntentResolution;
    readonly stepIndex: number;
  },
): void {
  for (const [role, request] of Object.entries(requests)) {
    if (role === 'tokenPermit' && request.kind === 'permit' && expected.tokenPull !== undefined) {
      const { domain, message } = request.typedData as {
        readonly domain?: { readonly verifyingContract?: unknown };
        readonly message?: { readonly owner?: unknown };
      };
      for (const [field, actual, wanted] of [
        ['token', domain?.verifyingContract, expected.tokenPull.token],
        ['spender', request.args.spender, expected.tokenPull.spender],
        ['owner', message?.owner, plan.account],
      ] as const) {
        if (!sameAddress(actual, wanted)) {
          throw mismatch({
            field: `signatureRequests.${request.id}.${field}`,
            stepIndex,
            message: `asks for a permit with ${field} "${String(actual)}", but the intent gives "${wanted}"`,
          });
        }
      }
      continue;
    }
    if (
      role === 'morphoAuthorization' &&
      request.kind === 'morphoAuthorization' &&
      expected.authorization !== undefined
    ) {
      for (const [field, actual, wanted] of [
        ['authorized', request.args.authorized, expected.authorization.authorized],
        ['owner', request.args.owner, plan.account],
      ] as const) {
        if (!sameAddress(actual, wanted)) {
          throw mismatch({
            field: `signatureRequests.${request.id}.${field}`,
            stepIndex,
            message: `asks for a Morpho authorization with ${field} "${actual}", but the intent gives "${wanted}"`,
          });
        }
      }
      continue;
    }
    throw mismatch({
      field: `signatureRequestIds.${role}`,
      stepIndex,
      message: `uses a "${request.kind}" request as "${role}", which the intent does not need`,
    });
  }
}

function sameAddress(actual: unknown, wanted: Address): boolean {
  return (
    typeof actual === 'string' &&
    isAddress(actual, { strict: false }) &&
    isAddressEqual(actual, wanted)
  );
}

function firstDifference(
  { actual, wanted }: { readonly actual: unknown; readonly wanted: unknown },
  path: string,
): string | undefined {
  if (
    typeof actual === 'string' &&
    typeof wanted === 'string' &&
    isAddress(actual, { strict: false }) &&
    isAddress(wanted, { strict: false })
  ) {
    return isAddressEqual(actual, wanted) ? undefined : path;
  }
  if (
    typeof actual === 'string' &&
    typeof wanted === 'string' &&
    isHex(actual, { strict: true }) &&
    isHex(wanted, { strict: true })
  ) {
    return actual.toLowerCase() === wanted.toLowerCase() ? undefined : path;
  }
  if (Array.isArray(wanted)) {
    if (!Array.isArray(actual) || actual.length !== wanted.length) {
      return path;
    }
    for (const [index, item] of wanted.entries()) {
      const difference = firstDifference(
        { actual: actual[index], wanted: item },
        `${path}[${index}]`,
      );
      if (difference !== undefined) {
        return difference;
      }
    }
    return undefined;
  }
  if (typeof wanted === 'object' && wanted !== null) {
    if (typeof actual !== 'object' || actual === null || Array.isArray(actual)) {
      return path;
    }
    const keys = new Set([...Object.keys(wanted), ...Object.keys(actual)]);
    for (const key of [...keys].sort()) {
      const difference = firstDifference(
        {
          actual: (actual as Record<string, unknown>)[key],
          wanted: (wanted as Record<string, unknown>)[key],
        },
        `${path}.${key}`,
      );
      if (difference !== undefined) {
        return difference;
      }
    }
    return undefined;
  }
  return Object.is(actual, wanted) ? undefined : path;
}

function read(value: unknown, path: string): unknown {
  return path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .slice(1)
    .reduce<unknown>(
      (current, key) =>
        typeof current === 'object' && current !== null
          ? (current as Record<string, unknown>)[key]
          : undefined,
      value,
    );
}

function show(value: unknown): string {
  return typeof value === 'bigint' ? value.toString() : String(value);
}

function mismatch({
  field,
  stepIndex,
  message,
}: {
  readonly field: string;
  readonly stepIndex?: number;
  readonly message: string;
}): TransactionPlanSimulationError {
  const where = stepIndex === undefined ? 'The plan' : `Step ${stepIndex} of the plan`;
  return new TransactionPlanSimulationError({
    reason: 'intentMismatch',
    message: `${where} ${message}. It was not prepared from this intent; prepare it again from the intent.`,
    field,
    ...(stepIndex !== undefined && { stepIndex }),
  });
}
