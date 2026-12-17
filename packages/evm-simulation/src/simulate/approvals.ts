import { blueAbi, midnightEventsAbi, permit2Abi } from '@morpho-org/morpho-sdk/abis';
import {
  type Abi,
  type Address,
  decodeEventLog,
  erc20Abi,
  erc721Abi,
  getAbiItem,
  isAddressEqual,
  toEventSelector,
  zeroAddress,
} from 'viem';

import type { ApprovalLimit } from '../limits.js';
import type { RawLog } from '../types.js';
import type { ParsedRequest } from './request/parse-request.js';

import {
  ApprovalCheckUnavailableError,
  UnexpectedMidnightAuthorizationError,
  UnexpectedMorphoAuthorizationError,
  UnexpectedTokenApprovalError,
} from '../errors.js';

const ERC20_APPROVAL_TOPIC = toEventSelector(getAbiItem({ abi: erc20Abi, name: 'Approval' }));
const ERC721_APPROVAL_FOR_ALL_TOPIC = toEventSelector(
  getAbiItem({ abi: erc721Abi, name: 'ApprovalForAll' }),
);
const PERMIT2_APPROVAL_TOPIC = toEventSelector(getAbiItem({ abi: permit2Abi, name: 'Approval' }));
const PERMIT2_PERMIT_TOPIC = toEventSelector(getAbiItem({ abi: permit2Abi, name: 'Permit' }));
const MORPHO_AUTHORIZATION_TOPIC = toEventSelector(
  getAbiItem({ abi: blueAbi, name: 'SetAuthorization' }),
);
const MIDNIGHT_AUTHORIZATION_TOPIC = toEventSelector(
  getAbiItem({ abi: midnightEventsAbi, name: 'SetIsAuthorized' }),
);

/** Addresses used to attribute Permit2, Morpho and Midnight events to the chain registry. @internal */
export interface ApprovalEventAddresses {
  readonly permit2?: Address;
  readonly morpho: Address;
  readonly midnight?: Address;
  readonly ecrecoverAuthorizer?: Address;
  readonly midnightBundlesV2?: Address;
  readonly midnightRatifiers?: readonly Address[];
  /** The chain's registered BlueFallbackRolling, emitter of `SetConfig` effects. */
  readonly blueFallbackRolling?: Address;
}

const tokenApprovalAllowed = (params: {
  readonly allowed: readonly ApprovalLimit[];
  readonly token: Address;
  readonly owner: Address;
  readonly spender: Address;
}): boolean =>
  params.allowed.some(
    (limit) =>
      limit.type === 'token' &&
      isAddressEqual(limit.token, params.token) &&
      isAddressEqual(limit.owner, params.owner) &&
      isAddressEqual(limit.spender, params.spender),
  );

const morphoAuthorizationAllowed = (params: {
  readonly allowed: readonly ApprovalLimit[];
  readonly authorizer: Address;
  readonly authorized: Address;
}): boolean =>
  params.allowed.some(
    (limit) =>
      limit.type === 'morphoAuthorization' &&
      isAddressEqual(limit.authorizer, params.authorizer) &&
      isAddressEqual(limit.authorized, params.authorized),
  );

const decode = <TAbi extends Abi>(params: {
  readonly abi: TAbi;
  readonly log: RawLog;
  readonly eventDescription: string;
}) => {
  const { abi, log, eventDescription } = params;
  const [firstTopic, ...remainingTopics] = log.topics;
  if (firstTopic === undefined) {
    return new ApprovalCheckUnavailableError(
      `Event from "${log.address}" has no topics and cannot be decoded as ${eventDescription}. Remove the call that emits it.`,
    );
  }
  try {
    return decodeEventLog({
      abi,
      data: log.data,
      topics: [firstTopic, ...remainingTopics],
      strict: true,
    });
  } catch (cause) {
    return new ApprovalCheckUnavailableError(
      `Event from "${log.address}" could not be decoded as ${eventDescription}. Remove the call that emits it.`,
      { cause },
    );
  }
};

/**
 * Reject pending signatures or approval requests that are not in the allowed set.
 * @param params.authorizations - Parsed wallet requests from preview mode.
 * @param params.allowed - Operation-derived and caller-supplied limits.
 * @param params.addresses - Registered Morpho and optional Permit2 verifying contracts.
 * @internal
 */
export function assertPendingApprovals(params: {
  readonly authorizations: ParsedRequest['authorizations'];
  readonly allowed: readonly ApprovalLimit[];
  readonly addresses: ApprovalEventAddresses;
}): void {
  const { authorizations, allowed, addresses } = params;
  for (const authorization of authorizations) {
    switch (authorization.type) {
      case 'erc20Approval':
        if (
          authorization.amount > 0n &&
          !tokenApprovalAllowed({
            allowed,
            token: authorization.token,
            owner: authorization.owner,
            spender: authorization.spender,
          })
        ) {
          throw new UnexpectedTokenApprovalError({
            token: authorization.token,
            owner: authorization.owner,
            spender: authorization.spender,
            source: 'authorization',
          });
        }
        break;
      case 'erc2612Permit': {
        const { domain, message } = authorization.typedData;
        if (
          message.value > 0n &&
          !tokenApprovalAllowed({
            allowed,
            token: domain.verifyingContract,
            owner: message.owner,
            spender: message.spender,
          })
        ) {
          throw new UnexpectedTokenApprovalError({
            token: domain.verifyingContract,
            owner: message.owner,
            spender: message.spender,
            source: 'authorization',
          });
        }
        break;
      }
      case 'permit2SignatureTransfer': {
        const { owner, typedData } = authorization;
        const { permitted, spender } = typedData.message;
        if (
          addresses.permit2 === undefined ||
          !isAddressEqual(typedData.domain.verifyingContract, addresses.permit2)
        ) {
          throw new UnexpectedTokenApprovalError({
            token: permitted.token,
            owner,
            spender,
            source: 'authorization',
            allowlistable: false,
          });
        }
        if (
          permitted.amount > 0n &&
          !tokenApprovalAllowed({
            allowed,
            token: permitted.token,
            owner,
            spender,
          })
        ) {
          throw new UnexpectedTokenApprovalError({
            token: permitted.token,
            owner,
            spender,
            source: 'authorization',
          });
        }
        break;
      }
      case 'blueAuthorization':
        if (
          authorization.isAuthorized &&
          !morphoAuthorizationAllowed({
            allowed,
            authorizer: authorization.authorizer,
            authorized: authorization.authorized,
          })
        ) {
          throw new UnexpectedMorphoAuthorizationError({
            authorizer: authorization.authorizer,
            authorized: authorization.authorized,
            source: 'authorization',
          });
        }
        break;
      case 'blueAuthorizationSignature': {
        if (!isAddressEqual(authorization.typedData.domain.verifyingContract, addresses.morpho)) {
          throw new UnexpectedMorphoAuthorizationError({
            authorizer: authorization.typedData.message.authorizer,
            authorized: authorization.typedData.message.authorized,
            source: 'authorization',
            allowlistable: false,
          });
        }
        const { authorizer, authorized, isAuthorized } = authorization.typedData.message;
        if (isAuthorized && !morphoAuthorizationAllowed({ allowed, authorizer, authorized })) {
          throw new UnexpectedMorphoAuthorizationError({
            authorizer,
            authorized,
            source: 'authorization',
          });
        }
        break;
      }
      case 'midnightAuthorizationSignature':
        // Reject signatures for an unregistered authorizer or an unlisted grant.
        assertPendingMidnightAuthorization(authorization, params);
        break;
      default: {
        const _exhaustive: never = authorization;
        void _exhaustive;
        throw new ApprovalCheckUnavailableError(
          `Unsupported authorization type "${(authorization as { type: string }).type}"; approval checks cannot run.`,
        );
      }
    }
  }
}

function assertPendingMidnightAuthorization(
  authorization: Extract<
    ParsedRequest['authorizations'][number],
    { type: 'midnightAuthorizationSignature' }
  >,
  { allowed, addresses }: Pick<ApprovalEventParams, 'allowed' | 'addresses'>,
): void {
  const { authorizer, authorized, isAuthorized } = authorization.typedData.message;
  if (
    addresses.ecrecoverAuthorizer === undefined ||
    !isAddressEqual(authorization.typedData.domain.verifyingContract, addresses.ecrecoverAuthorizer)
  ) {
    throw new UnexpectedMidnightAuthorizationError({
      onBehalf: authorizer,
      authorized,
      allowlistable: false,
    });
  }
  if (
    isAuthorized &&
    !allowed.some(
      (limit) =>
        limit.type === 'midnightAuthorization' &&
        isAddressEqual(limit.onBehalf, authorizer) &&
        isAddressEqual(limit.authorized, authorized),
    )
  ) {
    throw new UnexpectedMidnightAuthorizationError({
      onBehalf: authorizer,
      authorized,
    });
  }
}

interface ApprovalEventParams {
  readonly logs: readonly RawLog[];
  readonly owner: Address;
  readonly allowed: readonly ApprovalLimit[];
  readonly directTokenApprovals?: readonly Extract<ApprovalLimit, { type: 'token' }>[];
  readonly addresses: ApprovalEventAddresses;
}

type ApprovalEventFailure =
  | ApprovalCheckUnavailableError
  | UnexpectedTokenApprovalError
  | UnexpectedMorphoAuthorizationError
  | UnexpectedMidnightAuthorizationError;

/**
 * Find disallowed approvals and authorizations in log order.
 * @param params.logs - Logs from every preparation and transaction call.
 * @param params.owner - The simulation sender.
 * @param params.allowed - Operation-derived and caller-supplied limits.
 * @param params.addresses - Registered Permit2 and Morpho contracts for the chain.
 * @internal
 */
export function findApprovalEventFailures(
  params: ApprovalEventParams,
): readonly ApprovalEventFailure[] {
  const failures: ApprovalEventFailure[] = [];
  for (const log of params.logs) {
    const failure = findApprovalEventFailure(log, params);
    if (failure !== undefined) {
      failures.push(failure);
    }
  }
  return failures;
}

function findApprovalEventFailure(
  log: RawLog,
  params: ApprovalEventParams,
): ApprovalEventFailure | undefined {
  const { addresses } = params;
  const topic = log.topics[0]?.toLowerCase();
  if (topic === ERC20_APPROVAL_TOPIC) {
    switch (log.topics.length) {
      case 3:
        return checkErc20Approval(log, params);
      case 4:
        return checkErc721Approval(log, params);
      default:
        return new ApprovalCheckUnavailableError(
          `Approval event from "${log.address}" has ${log.topics.length} topics; approval checks cannot classify it. Remove the call that emits it.`,
        );
    }
  }
  if (topic === ERC721_APPROVAL_FOR_ALL_TOPIC) {
    return checkErc721ApprovalForAll(log, params);
  }
  if (
    (addresses.permit2 === undefined || isAddressEqual(log.address, addresses.permit2)) &&
    (topic === PERMIT2_APPROVAL_TOPIC || topic === PERMIT2_PERMIT_TOPIC)
  ) {
    return checkPermit2Approval(log, params);
  }
  if (isAddressEqual(log.address, addresses.morpho) && topic === MORPHO_AUTHORIZATION_TOPIC) {
    return checkMorphoAuthorization(log, params);
  }
  if (
    addresses.midnight !== undefined &&
    isAddressEqual(log.address, addresses.midnight) &&
    topic === MIDNIGHT_AUTHORIZATION_TOPIC.toLowerCase()
  ) {
    return checkMidnightAuthorization(log, params);
  }
}

function checkErc20Approval(
  log: RawLog,
  { owner, allowed, directTokenApprovals = [] }: ApprovalEventParams,
): ApprovalEventFailure | undefined {
  const decoded = decode({
    abi: erc20Abi,
    log,
    eventDescription: 'ERC-20 Approval event',
  });
  if (decoded instanceof ApprovalCheckUnavailableError) {
    return decoded;
  }
  if (decoded.eventName !== 'Approval') {
    return new ApprovalCheckUnavailableError(
      `Approval event from "${log.address}" could not be identified as ERC-20 Approval. Remove the call that emits it.`,
    );
  }
  const { owner: eventOwner, spender, value } = decoded.args;
  if (
    isAddressEqual(eventOwner, owner) &&
    value > 0n &&
    !tokenApprovalAllowed({
      allowed: [...allowed, ...directTokenApprovals],
      token: log.address,
      owner: eventOwner,
      spender,
    })
  ) {
    return new UnexpectedTokenApprovalError({
      token: log.address,
      owner: eventOwner,
      spender,
      source: 'event',
    });
  }
}

function checkErc721Approval(
  log: RawLog,
  { owner }: ApprovalEventParams,
): ApprovalEventFailure | undefined {
  const decoded = decode({
    abi: erc721Abi,
    log,
    eventDescription: 'ERC-721 Approval event',
  });
  if (decoded instanceof ApprovalCheckUnavailableError) {
    return decoded;
  }
  if (decoded.eventName !== 'Approval') {
    return new ApprovalCheckUnavailableError(
      `Approval event from "${log.address}" could not be identified as ERC-721 Approval. Remove the call that emits it.`,
    );
  }
  const { owner: eventOwner, spender: approved } = decoded.args;
  if (isAddressEqual(eventOwner, owner) && !isAddressEqual(approved, zeroAddress)) {
    return new UnexpectedTokenApprovalError({
      token: log.address,
      owner: eventOwner,
      spender: approved,
      source: 'event',
      allowlistable: false,
    });
  }
}

function checkErc721ApprovalForAll(
  log: RawLog,
  { owner }: ApprovalEventParams,
): ApprovalEventFailure | undefined {
  const decoded = decode({
    abi: erc721Abi,
    log,
    eventDescription: 'ERC-721 ApprovalForAll event',
  });
  if (decoded instanceof ApprovalCheckUnavailableError) {
    return decoded;
  }
  if (decoded.eventName !== 'ApprovalForAll') {
    return new ApprovalCheckUnavailableError(
      `Approval event from "${log.address}" could not be identified as ERC-721 ApprovalForAll. Remove the call that emits it.`,
    );
  }
  const { owner: eventOwner, operator, approved } = decoded.args;
  if (isAddressEqual(eventOwner, owner) && approved) {
    return new UnexpectedTokenApprovalError({
      token: log.address,
      owner: eventOwner,
      spender: operator,
      source: 'event',
      allowlistable: false,
    });
  }
}

function checkPermit2Approval(
  log: RawLog,
  { owner, allowed }: ApprovalEventParams,
): ApprovalEventFailure | undefined {
  const decoded = decode({
    abi: permit2Abi,
    log,
    eventDescription: 'Permit2 approval event',
  });
  if (decoded instanceof ApprovalCheckUnavailableError) {
    return decoded;
  }
  if (decoded.eventName !== 'Approval' && decoded.eventName !== 'Permit') {
    return new ApprovalCheckUnavailableError(
      `Approval event from "${log.address}" could not be identified as a Permit2 approval. Remove the call that emits it.`,
    );
  }
  const { owner: eventOwner, token, spender, amount } = decoded.args;
  if (
    isAddressEqual(eventOwner, owner) &&
    amount > 0n &&
    !tokenApprovalAllowed({
      allowed,
      token,
      owner: eventOwner,
      spender,
    })
  ) {
    return new UnexpectedTokenApprovalError({
      token,
      owner: eventOwner,
      spender,
      source: 'event',
    });
  }
}

// Every grant needs an allowlisted authorizer, not only the sender's: a contract
// the sender controls, such as its BlueBuyCallback, can grant its own position.
function checkMorphoAuthorization(
  log: RawLog,
  { allowed }: ApprovalEventParams,
): ApprovalEventFailure | undefined {
  const decoded = decode({
    abi: blueAbi,
    log,
    eventDescription: 'Morpho SetAuthorization event',
  });
  if (decoded instanceof ApprovalCheckUnavailableError) {
    return decoded;
  }
  if (decoded.eventName !== 'SetAuthorization') {
    return new ApprovalCheckUnavailableError(
      `Morpho authorization event from "${log.address}" could not be identified as SetAuthorization. Remove the call that emits it.`,
    );
  }
  const { authorizer, authorized, newIsAuthorized } = decoded.args;
  if (newIsAuthorized && !morphoAuthorizationAllowed({ allowed, authorizer, authorized })) {
    return new UnexpectedMorphoAuthorizationError({
      authorizer,
      authorized,
      source: 'event',
    });
  }
}

function checkMidnightAuthorization(
  log: RawLog,
  { owner, allowed }: ApprovalEventParams,
): ApprovalEventFailure | undefined {
  const decoded = decode({
    abi: midnightEventsAbi,
    log,
    eventDescription: 'Midnight SetIsAuthorized event',
  });
  if (decoded instanceof ApprovalCheckUnavailableError) {
    return decoded;
  }
  if (decoded.eventName !== 'SetIsAuthorized') {
    return new ApprovalCheckUnavailableError(
      `Midnight authorization event from "${log.address}" could not be identified as SetIsAuthorized. Remove the call that emits it.`,
    );
  }
  const { caller, onBehalf, authorized, newIsAuthorized } = decoded.args;
  if (
    newIsAuthorized &&
    (isAddressEqual(onBehalf, owner) || isAddressEqual(caller, owner)) &&
    !allowed.some(
      (limit) =>
        limit.type === 'midnightAuthorization' &&
        isAddressEqual(limit.onBehalf, onBehalf) &&
        isAddressEqual(limit.authorized, authorized),
    )
  ) {
    return new UnexpectedMidnightAuthorizationError({
      onBehalf,
      authorized,
    });
  }
}

/** Reject the first approval-event failure. @internal */
export function assertApprovalEvents(params: ApprovalEventParams): void {
  const [failure] = findApprovalEventFailures(params);
  if (failure !== undefined) {
    throw failure;
  }
}
