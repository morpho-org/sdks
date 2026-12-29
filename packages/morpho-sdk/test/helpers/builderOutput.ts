import { type Address, type Hex, isHex } from 'viem';

import type { TransactionPlan } from '../../src/transactionPlan/index.js';
import type {
  ActionRequirement,
  RequirementSignature,
  Transaction,
} from '../../src/types/index.js';

import { buildTransactions, getPendingSignatureRequests } from '../../src/transactionPlan/index.js';
import { isRequirementSignature } from '../../src/types/index.js';
import { signPlan } from './parity.js';
import { signerAddress, signerWalletClient } from './signer.js';

/** A transaction's call fields. */
interface CapturedCall {
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
}

/**
 * Everything a builder asks the user to send or sign, in order: every call, prerequisites first, and
 * every EIP-712 payload. An entity method and the plan preparer of the same operation capture the
 * same shape, so either can be compared with a stored reference.
 */
export interface BuilderCapture {
  readonly calls: readonly CapturedCall[];
  readonly typedData: readonly unknown[];
}

interface EntityOutput {
  readonly getRequirements?: () => Promise<readonly ActionRequirement[]>;
  readonly buildTx: (signatures?: readonly RequirementSignature[]) => Readonly<Transaction>;
}

function isRecord(output: unknown): output is Readonly<Record<string, unknown>> {
  return typeof output === 'object' && output !== null;
}

function isCall(output: Readonly<Record<string, unknown>>) {
  return 'to' in output && isHex(output.data);
}

async function captureEntityOutput(output: EntityOutput): Promise<BuilderCapture> {
  const requirements = (await output.getRequirements?.()) ?? [];
  const signatures = await Promise.all(
    requirements
      .filter(isRequirementSignature)
      .map((requirement) => requirement.sign(signerWalletClient, signerAddress)),
  );
  const prerequisites = requirements.filter((requirement) => !isRequirementSignature(requirement));
  return captureBuilderOutput([
    ...prerequisites,
    ...requirements.filter(isRequirementSignature).map(({ action }) => action.typedData),
    output.buildTx(signatures),
  ]);
}

/** Captures what a builder returned, signing its signature requests with the fixed test signer. */
export async function captureBuilderOutput(output: unknown): Promise<BuilderCapture> {
  const value = await output;
  if (Array.isArray(value)) {
    const captures = await Promise.all(value.map(captureBuilderOutput));
    return {
      calls: captures.flatMap(({ calls }) => calls),
      typedData: captures.flatMap(({ typedData }) => typedData),
    };
  }
  if (!isRecord(value)) {
    throw new TypeError(`A builder returned no output to capture: ${String(value)}`);
  }
  if ('buildCheckedTx' in value && typeof value.buildCheckedTx === 'function') {
    return captureBuilderOutput(await value.buildCheckedTx());
  }
  if ('buildTx' in value) {
    return captureEntityOutput(value as unknown as EntityOutput);
  }
  if ('steps' in value) {
    const plan = value as unknown as TransactionPlan;
    return captureBuilderOutput([
      ...buildTransactions(await signPlan(plan)),
      ...getPendingSignatureRequests(plan).map(({ typedData }) => typedData),
    ]);
  }
  if ('transactions' in value) {
    return captureBuilderOutput(value.transactions);
  }
  if ('sign' in value) {
    const requirement = value as unknown as ActionRequirement;
    if (!isRequirementSignature(requirement)) {
      throw new TypeError('A signable requirement carries no signature action');
    }
    // Signing may read the clock too, so run it even though the signature is captured in calldata.
    await requirement.sign(signerWalletClient, signerAddress);
    return captureBuilderOutput(requirement.action.typedData);
  }
  if (isCall(value)) {
    const { to, data, value: amount = 0n } = value as unknown as CapturedCall;
    return { calls: [{ to, data, value: amount }], typedData: [] };
  }
  if ('typedData' in value) {
    return captureBuilderOutput(value.typedData);
  }
  if ('primaryType' in value) {
    return { calls: [], typedData: [value] };
  }
  throw new TypeError(`Unknown builder output with fields ${Object.keys(value).join(', ')}`);
}
