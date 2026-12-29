import { blueAbi, erc2612Abi, erc5267Abi } from '@morpho-org/blue-sdk-viem';
import { getChainAddress } from '@morpho-org/morpho-ts';
import { createMockClient, type MockClientHandle, mockRead } from '@morpho-org/test/mock';
import {
  type Abi,
  type Address,
  type Chain,
  ContractFunctionRevertedError,
  decodeFunctionData,
  erc20Abi,
  getTypesForEIP712Domain,
  type Hex,
  hashDomain,
  isAddressEqual,
  keccak256,
  maxUint256,
  parseAbi,
  type TypedData,
  toBytes,
  toFunctionSelector,
  zeroAddress,
} from 'viem';
import { signTypedData } from 'viem/actions';
import { mainnet } from 'viem/chains';
import { assert, expect } from 'vitest';

import { blueBundlesV1Abi } from '../../src/abis.js';
import {
  applySignatures,
  buildTransaction,
  buildTransactions,
  getPendingSignatureRequests,
  type TransactionPlan,
} from '../../src/transactionPlan/index.js';
import {
  type ActionRequirement,
  isRequirementApproval,
  isRequirementSignature,
  type RequirementSignature,
  type Transaction,
} from '../../src/types/index.js';
import { signerAddress, signerWalletClient } from './signer.js';

/** Token allowance state a parity case starts from. */
export type Spending = 'sufficient' | 'approval' | 'permit';

/** A prerequisite as both paths order it: an approval transaction or a signature. */
export type RequirementKind = 'approval' | 'signature';

/** Whether `args` are exactly the `expected` addresses, compared by address equality. */
function argsEqual(args: readonly unknown[] | undefined, expected: readonly Address[]) {
  return (
    args?.length === expected.length &&
    expected.every(
      (address, index) =>
        typeof args[index] === 'string' && isAddressEqual(args[index] as Address, address),
    )
  );
}

const spendingAbi = parseAbi([
  'function allowance(address owner, address spender) view returns (uint256)',
  'function nonces(address owner) view returns (uint256)',
]);
const spendingSelectors = new Set(spendingAbi.map((item) => toFunctionSelector(item)));

/**
 * Serves `token`'s allowance and ERC-2612 nonce for `owner` and `spender` only; any other
 * `allowance` or `nonces` read of `token` throws. A `"revert"` nonce makes `nonces` revert.
 */
export function mockSpending(
  handle: MockClientHandle<Chain>,
  {
    token,
    owner,
    spender,
    allowance,
    nonce = 7n,
  }: {
    readonly token: Address;
    readonly owner: Address;
    readonly spender: Address;
    readonly allowance: bigint;
    readonly nonce?: bigint | 'revert';
  },
) {
  mockRead(handle, {
    address: token,
    abi: erc20Abi,
    functionName: 'allowance',
    result: allowance,
  });
  if (nonce !== 'revert') {
    mockRead(handle, {
      address: token,
      abi: erc2612Abi,
      functionName: 'nonces',
      result: nonce,
    });
  }
  // `mockRead` matches on the selector alone, so reject reads for any other owner or spender.
  const serve = handle.request.getMockImplementation();
  assert(serve);
  handle.request.mockImplementation(async (call) => {
    const [request] = (call.params ?? []) as readonly [
      { readonly to?: Address; readonly data?: Hex }?,
    ];
    if (
      call.method === 'eth_call' &&
      request?.to !== undefined &&
      request.data !== undefined &&
      isAddressEqual(request.to, token) &&
      spendingSelectors.has(request.data.slice(0, 10).toLowerCase() as Hex)
    ) {
      const read = decodeFunctionData({ abi: spendingAbi, data: request.data });
      const expected = read.functionName === 'allowance' ? [owner, spender] : [owner];
      if (!argsEqual(read.args, expected)) {
        throw new Error(`Unexpected ${token} read ${read.functionName}(${read.args.join(', ')})`);
      }
      if (read.functionName === 'nonces' && nonce === 'revert') {
        throw new ContractFunctionRevertedError({
          abi: erc2612Abi,
          functionName: 'nonces',
        });
      }
    }
    return serve(call);
  });
}

const noncesSelector = toFunctionSelector('function nonces(address owner)');

/** The calldata of every ERC-2612 `nonces` `eth_call` `handle` received for `token`. */
export function nonceProbes(handle: MockClientHandle<Chain>, token: Address) {
  return handle.request.mock.calls.flatMap(([call]) => {
    const [request] = (call.params ?? []) as readonly [
      { readonly to?: Address; readonly data?: Hex }?,
    ];
    return call.method === 'eth_call' &&
      request?.to !== undefined &&
      request.data?.slice(0, 10).toLowerCase() === noncesSelector &&
      isAddressEqual(request.to, token)
      ? [request.data]
      : [];
  });
}

/**
 * How a token exposes its ERC-2612 domain: `"eip712Domain"` serves a matching ERC-5267 domain and
 * separator; `"separatorOnly"` serves only a matching separator; `"separatorMismatch"` and
 * `"separatorRevert"` serve no ERC-5267 domain and a wrong or reverting separator;
 * `"wrongChain"`, `"wrongToken"` and `"extensions"` serve an ERC-5267 domain with that defect;
 * `"malformed"` serves an undecodable ERC-5267 domain with a matching separator;
 * `"missing"` serves neither a name nor an ERC-5267 domain; `"daiTypehash"` serves a matching domain
 * with the `PERMIT_TYPEHASH` of DAI's permit, which no other case serves.
 */
export type PermitDomain =
  | 'eip712Domain'
  | 'separatorOnly'
  | 'separatorMismatch'
  | 'separatorRevert'
  | 'wrongChain'
  | 'wrongToken'
  | 'extensions'
  | 'malformed'
  | 'missing'
  | 'daiTypehash';

const nameSelector = toFunctionSelector('function name()');
const eip712DomainSelector = toFunctionSelector('function eip712Domain()');
const domainSeparatorSelector = toFunctionSelector('function DOMAIN_SEPARATOR()');
const versionSelector = toFunctionSelector('function version()');
const permitTypehashSelector = toFunctionSelector('function PERMIT_TYPEHASH()');
const daiPermitTypehash = keccak256(
  toBytes('Permit(address holder,address spender,uint256 nonce,uint256 expiry,bool allowed)'),
);

/** Serves `token`'s ERC-20 metadata and the ERC-2612 domain `permitDomain` describes. */
export function mockPermitDomain(
  handle: MockClientHandle<Chain>,
  { token, permitDomain }: { readonly token: Address; readonly permitDomain: PermitDomain },
) {
  const domain = {
    name: 'Token',
    version: '1',
    chainId: mainnet.id,
    verifyingContract: token,
  };
  mockRead(handle, {
    address: token,
    abi: erc20Abi,
    functionName: 'name',
    result: domain.name,
  });
  mockRead(handle, {
    address: token,
    abi: erc20Abi,
    functionName: 'symbol',
    result: 'TKN',
  });
  mockRead(handle, {
    address: token,
    abi: erc20Abi,
    functionName: 'decimals',
    result: 18,
  });
  mockRead(handle, {
    address: token,
    abi: erc5267Abi,
    functionName: 'eip712Domain',
    result: [
      '0x0f',
      domain.name,
      domain.version,
      BigInt(permitDomain === 'wrongChain' ? 8453 : mainnet.id),
      permitDomain === 'wrongToken' ? zeroAddress : token,
      `0x${'00'.repeat(32)}`,
      permitDomain === 'extensions' ? [1n] : [],
    ],
  });
  mockRead(handle, {
    address: token,
    abi: erc2612Abi,
    functionName: 'DOMAIN_SEPARATOR',
    result:
      permitDomain === 'separatorMismatch'
        ? `0x${'00'.repeat(32)}`
        : hashDomain<TypedData>({
            domain,
            types: { EIP712Domain: getTypesForEIP712Domain({ domain }) },
          }),
  });
  const key = (selector: Hex) => `${token.toLowerCase()}|${selector}`;
  handle.dispatch.set(
    key(permitTypehashSelector),
    permitDomain === 'daiTypehash' ? daiPermitTypehash : '0x',
  );
  if (['separatorOnly', 'separatorMismatch', 'separatorRevert', 'missing'].includes(permitDomain)) {
    handle.dispatch.set(key(eip712DomainSelector), '0x');
    handle.dispatch.set(key(versionSelector), '0x');
  }
  if (permitDomain === 'malformed') {
    handle.dispatch.set(key(eip712DomainSelector), '0xdeadbeef');
  }
  if (permitDomain === 'missing') {
    handle.dispatch.set(key(nameSelector), '0x');
  }
  if (permitDomain === 'separatorRevert') {
    const serve = handle.request.getMockImplementation();
    assert(serve);
    handle.request.mockImplementation(async (call) => {
      const [request] = (call.params ?? []) as readonly [
        { readonly to?: Address; readonly data?: Hex }?,
      ];
      if (
        call.method === 'eth_call' &&
        request?.to !== undefined &&
        isAddressEqual(request.to, token) &&
        request.data?.startsWith(domainSeparatorSelector)
      ) {
        throw new ContractFunctionRevertedError({
          abi: erc2612Abi,
          functionName: 'DOMAIN_SEPARATOR',
        });
      }
      return serve(call);
    });
  }
}

/** The allowance that puts a case in `spending`'s state. */
function allowanceFor(spending: Spending) {
  return spending === 'sufficient' ? maxUint256 : 0n;
}

/** The single prerequisite kind `spending` leads to, if any. */
function kindsFor(spending: Spending): RequirementKind[] {
  if (spending === 'sufficient') {
    return [];
  }
  return [spending === 'permit' ? 'signature' : 'approval'];
}

/**
 * The allowance a case starts from: an explicit amount, the action's `minimum` requirement or one
 * below it, or else the one `spending` implies.
 */
export function caseAllowance(
  {
    spending = 'approval',
    allowance,
  }: {
    readonly spending?: Spending;
    readonly allowance?: bigint | 'minimum' | 'belowMinimum';
  },
  minimum: () => bigint,
) {
  switch (allowance) {
    case undefined:
      return allowanceFor(spending);
    case 'minimum':
      return minimum();
    case 'belowMinimum':
      return minimum() - 1n;
    default:
      return allowance;
  }
}

/** The prerequisites a case expects: its explicit list, else the ones `spending` leads to. */
export function caseKinds({
  spending = 'approval',
  expected,
}: {
  readonly spending?: Spending;
  readonly expected?: readonly RequirementKind[];
}) {
  return expected ?? kindsFor(spending);
}

/** Intent inputs a parity case may vary, with the referral fee in plan basis points. */
export interface IntentCase {
  /** Defaults to `"approval"`. */
  readonly spending?: Spending;
  readonly referralFee?: { readonly bps: number; readonly recipient: Address };
  /** Unix seconds, or `"default"` to leave both sides on their two-hour default. */
  readonly deadline?: bigint | 'default';
  readonly calldataOrigin?: Hex;
}

/**
 * The plan intent, entity intent and client options that `intent` maps to at `now`; an absent
 * deadline is `defaultDeadline`.
 */
export function intentsFor(
  intent: IntentCase,
  { now, defaultDeadline }: { readonly now: bigint; readonly defaultDeadline: bigint },
) {
  const supportSignature = (intent.spending ?? 'approval') === 'permit';
  const deadline = intent.deadline === 'default' ? undefined : (intent.deadline ?? defaultDeadline);
  return {
    plan: {
      now,
      supportSignature,
      calldataOrigin: intent.calldataOrigin,
      ...(deadline !== undefined && { expiresAt: Number(deadline) }),
      ...(intent.referralFee && { referralFee: intent.referralFee }),
    },
    entity: {
      now,
      ...(deadline !== undefined && { deadline }),
      ...(intent.referralFee && {
        referralFeePct: BigInt(intent.referralFee.bps) * 10n ** 14n,
        referralFeeRecipient: intent.referralFee.recipient,
      }),
    },
    extension: {
      supportSignature,
      ...(intent.calldataOrigin && {
        metadata: { origin: intent.calldataOrigin },
      }),
    },
  };
}

async function rejectionOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** An SDK error class a rejection row expects one side to throw. */
export type ErrorClass = abstract new (...args: never[]) => Error;

/**
 * Asserts the plan and the entity both reject, each with exactly the expected SDK error class rather
 * than a subclass, a plain `Error` or a viem error from a missing mock. The entity rejects when
 * constructing the handle, resolving requirements or building the signed transaction; the plan when
 * preparing, signing or building.
 */
export async function expectBothReject(
  {
    plan,
    entity,
  }: {
    readonly plan: () => Promise<TransactionPlan>;
    readonly entity: () => {
      readonly getRequirements?: () => Promise<readonly ActionRequirement[]>;
      readonly buildTx: (signatures?: readonly RequirementSignature[]) => Readonly<Transaction>;
    };
  },
  expected: { readonly entity: ErrorClass; readonly plan: ErrorClass },
) {
  const errors = {
    plan: await rejectionOf(async () => buildTransactions(await signPlan(await plan()))),
    entity: await rejectionOf(async () => {
      const output = entity();
      const requirements = (await output.getRequirements?.()) ?? [];
      output.buildTx(await signEntity(requirements));
    }),
  };
  for (const side of ['entity', 'plan'] as const) {
    expect(errors[side]).toBeInstanceOf(expected[side]);
    expect((errors[side] as Error).constructor).toBe(expected[side]);
  }
}

/** A transaction's call fields, without its action metadata. */
export function callOf({ to, data, value }: Readonly<Transaction>) {
  return { to, data, value };
}

/** Every step before the action, then each pending signature request, in the order callers get them. */
function planKinds(plan: TransactionPlan) {
  return [
    ...plan.steps
      .slice(0, -1)
      .map(({ action }) => (action.type === 'erc20Approval' ? 'approval' : action.type)),
    ...getPendingSignatureRequests(plan).map(() => 'signature'),
  ];
}

function entityKinds(requirements: readonly ActionRequirement[]): RequirementKind[] {
  return requirements.map((requirement) => {
    if (isRequirementSignature(requirement)) {
      return 'signature';
    }
    assert(isRequirementApproval(requirement));
    return 'approval';
  });
}

/** Signs every pending request with the test signer and attaches the signatures. */
export async function signPlan(plan: TransactionPlan) {
  const account = signerWalletClient.account;
  assert(account);
  return applySignatures(
    plan,
    await Promise.all(
      getPendingSignatureRequests(plan).map(async ({ id, typedData }) => ({
        id,
        signature: await signTypedData(signerWalletClient, {
          ...typedData,
          account,
        }),
      })),
    ),
  );
}

/** Signs every signature requirement with the test signer. */
export async function signEntity(
  requirements: readonly ActionRequirement[],
): Promise<RequirementSignature[]> {
  return Promise.all(
    requirements
      .filter(isRequirementSignature)
      .map((requirement) => requirement.sign(signerWalletClient, signerAddress)),
  );
}

/**
 * Asserts both paths need the `kinds` prerequisites, that the plan's pending signature requests
 * carry the entity's typed data in order, and that the plan's whole built list, once signed by the
 * test signer, equals the entity's approvals followed by its signed action under `abi`.
 */
export async function expectParity({
  plan,
  entity,
  abi,
  kinds,
}: {
  readonly plan: TransactionPlan;
  readonly entity: {
    readonly getRequirements: () => Promise<readonly ActionRequirement[]>;
    readonly buildTx: (signatures?: readonly RequirementSignature[]) => Readonly<Transaction>;
  };
  readonly abi: Abi;
  readonly kinds: readonly RequirementKind[];
}) {
  const requirements = await entity.getRequirements();
  expect(planKinds(plan)).toEqual(kinds);
  expect(entityKinds(requirements)).toEqual(kinds);
  expect(getPendingSignatureRequests(plan).map(({ typedData }) => typedData)).toEqual(
    requirements.filter(isRequirementSignature).map(({ action }) => action.typedData),
  );
  const planTxs = buildTransactions(await signPlan(plan));
  const entityTxs = [
    ...requirements.filter(isRequirementApproval),
    entity.buildTx(await signEntity(requirements)),
  ];
  expect(plan.steps).toHaveLength(entityTxs.length);
  const planTx = planTxs.at(-1);
  const entityTx = entityTxs.at(-1);
  assert(planTx && entityTx);
  expect(decodeFunctionData({ abi, data: planTx.data })).toEqual(
    decodeFunctionData({ abi, data: entityTx.data }),
  );
  expect(planTxs.map(callOf)).toEqual(entityTxs.map(callOf));
}

const blueBundlesV1 = getChainAddress(mainnet.id, 'bundles.blueBundlesV1');
const morphoBlue = getChainAddress(mainnet.id, 'blue');

/** A Blue prerequisite as the entity labels it: a token or Morpho call, or a token or Morpho signature. */
export type BluePrerequisite = 'approve' | 'setAuthorization' | 'permit' | 'authorization';

/** A market token a Blue operation pulls from the account through BlueBundlesV1. */
export type BlueSpentToken = 'loanToken' | 'collateralToken';

/**
 * A mainnet-registry mock client on `chain` serving the account's Morpho authorization and nonce,
 * and each market token's BlueBundlesV1 allowance, ERC-2612 nonce and metadata. Only the `spent`
 * tokens get `allowance`, nonce 5 and the `permitDomain` domain; the others get a zero allowance,
 * nonce 9 and a matching domain, so reading the wrong token changes the outcome. Reads for any
 * other owner, spender or operator throw. `servedChainId` makes the RPC report another chain.
 */
export function mockBlueChain(
  {
    loanToken,
    collateralToken,
  }: { readonly loanToken: Address; readonly collateralToken: Address },
  {
    allowance,
    authorized,
    spent,
    permitDomain = 'eip712Domain',
    chain = mainnet,
    servedChainId,
  }: {
    readonly allowance: bigint;
    readonly authorized: boolean;
    readonly spent: readonly BlueSpentToken[];
    readonly permitDomain?: PermitDomain;
    readonly chain?: Chain;
    readonly servedChainId?: number;
  },
) {
  const handle = createMockClient(chain);
  for (const [name, token] of [
    ['loanToken', loanToken],
    ['collateralToken', collateralToken],
  ] as const) {
    const isSpent = spent.includes(name);
    mockSpending(handle, {
      token,
      owner: signerAddress,
      spender: blueBundlesV1,
      allowance: isSpent ? allowance : 0n,
      nonce: isSpent ? 5n : 9n,
    });
    mockPermitDomain(handle, {
      token,
      permitDomain: isSpent ? permitDomain : 'eip712Domain',
    });
  }
  mockRead(handle, {
    address: morphoBlue,
    abi: blueAbi,
    functionName: 'isAuthorized',
    result: authorized,
  });
  mockRead(handle, {
    address: morphoBlue,
    abi: blueAbi,
    functionName: 'nonce',
    result: 7n,
  });
  // `mockRead` matches on the selector alone, so reject Morpho reads for any other account or operator.
  const serve = handle.request.getMockImplementation();
  assert(serve);
  handle.request.mockImplementation(async (call) => {
    if (call.method === 'eth_chainId' && servedChainId !== undefined) {
      return `0x${servedChainId.toString(16)}`;
    }
    const [request] = (call.params ?? []) as readonly [
      { readonly to?: Address; readonly data?: Hex }?,
    ];
    if (
      call.method === 'eth_call' &&
      request?.to !== undefined &&
      request.data !== undefined &&
      isAddressEqual(request.to, morphoBlue)
    ) {
      const read = decodeFunctionData({ abi: blueAbi, data: request.data });
      const expected = {
        isAuthorized: [signerAddress, blueBundlesV1],
        nonce: [signerAddress],
      }[read.functionName as 'isAuthorized' | 'nonce'];
      if (expected === undefined || !argsEqual(read.args, expected)) {
        throw new Error(`Unexpected Morpho read ${read.functionName}(${read.args?.join(', ')})`);
      }
    }
    return serve(call);
  });
  return handle;
}

function decodeBlueCall({ to, data }: Readonly<Transaction>) {
  if (isAddressEqual(to, blueBundlesV1)) {
    return decodeFunctionData({ abi: blueBundlesV1Abi, data });
  }
  if (isAddressEqual(to, morphoBlue)) {
    return decodeFunctionData({ abi: blueAbi, data });
  }
  return decodeFunctionData({ abi: erc20Abi, data });
}

/** A Blue transaction's decoded call followed by its raw call fields, so a mismatch reads as arguments. */
export function summarizeBlueTransaction(transaction: Readonly<Transaction>) {
  return {
    decoded: decodeBlueCall(transaction),
    to: transaction.to,
    value: transaction.value,
    data: transaction.data,
  };
}

/** The label of an entity Blue prerequisite. */
export function blueRequirementLabel(requirement: ActionRequirement): BluePrerequisite {
  if (isRequirementSignature(requirement)) {
    return requirement.action.type === 'permit' ? 'permit' : 'authorization';
  }
  return isAddressEqual(requirement.to, morphoBlue) ? 'setAuthorization' : 'approve';
}

/** An entity Blue prerequisite as its typed data or its summarized transaction. */
export function summarizeBlueRequirement(requirement: ActionRequirement) {
  return isRequirementSignature(requirement)
    ? requirement.action.typedData
    : summarizeBlueTransaction(requirement);
}

/** Every plan step before the action, summarized, then each pending request's typed data. */
export function summarizeBluePrerequisites(plan: TransactionPlan) {
  return [
    ...plan.steps
      .slice(0, -1)
      .map((step) => summarizeBlueTransaction(buildTransaction(plan, step))),
    ...getPendingSignatureRequests(plan).map(({ typedData }) => typedData),
  ];
}

/**
 * Asserts the entity needs the `expected` Blue prerequisites, that the plan's prerequisite
 * transactions and pending typed data equal the entity's in order, that the plan has one step per
 * prerequisite transaction plus the action, and that both final transactions, signed by the test
 * signer, are the same call.
 */
export async function expectBlueParity({
  plan,
  entity,
  expected,
}: {
  readonly plan: TransactionPlan;
  readonly entity: {
    readonly getRequirements: () => Promise<readonly ActionRequirement[]>;
    readonly buildTx: (signatures?: readonly RequirementSignature[]) => Readonly<Transaction>;
  };
  readonly expected: readonly BluePrerequisite[];
}) {
  const requirements = await entity.getRequirements();
  expect(requirements.map(blueRequirementLabel)).toEqual(expected);
  expect(summarizeBluePrerequisites(plan)).toEqual(requirements.map(summarizeBlueRequirement));
  expect(getPendingSignatureRequests(plan).map(({ typedData }) => typedData)).toEqual(
    requirements.filter(isRequirementSignature).map(({ action }) => action.typedData),
  );
  expect(plan.steps).toHaveLength(
    requirements.filter((requirement) => !isRequirementSignature(requirement)).length + 1,
  );
  const planTransaction = buildTransactions(await signPlan(plan)).at(-1);
  assert(planTransaction);
  expect(summarizeBlueTransaction(planTransaction)).toEqual(
    summarizeBlueTransaction(entity.buildTx(await signEntity(requirements))),
  );
}
