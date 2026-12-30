import { type AddressLabel, shippedAddressesRegistry } from '@morpho-org/morpho-ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { type Address, type Hex, isAddressEqual } from 'viem';

import { type BuildPath, type CorpusEntry, storedOutputOf } from './calldataCorpus.js';
import { contracts } from './calldataSummary/effects.js';
import { findContract } from './calldataSummary/index.js';

const file = new URL('../corpus/routing.json', import.meta.url);

/**
 * Every input that holds `address`, as a path without list positions: `market.collateralParams[].token`.
 * Which element of a list a call targets is a value; which field is not.
 */
function inputPathsOf(value: unknown, address: Address, path = ''): string[] {
  if (typeof value === 'string') {
    return value.toLowerCase() === address.toLowerCase() ? [path] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => inputPathsOf(item, address, `${path}[]`));
  }
  return value instanceof Object
    ? Object.entries(value).flatMap(([key, field]) =>
        inputPathsOf(field, address, path === '' ? key : `${path}.${key}`),
      )
    : [];
}

/**
 * What a step names when the caller chose its target, such as a token, a vault, an adapter or a
 * callback: the input that holds it, so a call that moves from one input to another shows. When
 * several inputs hold the address, the one with the shortest path, then the first alphabetically.
 */
function inputOf(inputs: CorpusEntry['inputs'], address: Address) {
  const depth = (path: string) => path.split('.').length;
  return inputPathsOf(inputs, address).toSorted(
    (a, b) => depth(a) - depth(b) || (a < b ? -1 : Number(a > b)),
  )[0];
}

/** The registry entries a step can name: the contracts the SDK calls, and the mempool it publishes to. */
const LABELS: readonly AddressLabel[] = [
  ...contracts.flatMap(({ label }) => label ?? []),
  'midnightMempool',
];

/**
 * What the account signs, then what it sends, in order. Every signature and call is a step, a
 * repeated one included: two approvals that read the same are for two tokens of one input list, and
 * a release that stops asking for one of them changes the routing.
 */
type Steps = readonly string[];

/**
 * The routing of every stored action: which contracts the account calls and signs for, which
 * functions, and in what order. It holds no amount, deadline, market or account. A change of
 * contract, function, composition or order changes it. So does a stored example given a longer or
 * shorter list, because an action makes a call for each token, collateral or offer group.
 */
export interface RoutingTable {
  /** By operation: its steps, or the steps of each build path where the two differ. */
  readonly actions: Readonly<Record<string, Steps | Readonly<Record<BuildPath, Steps>>>>;
  /** By registry label, then chain id: where each contract a step names is deployed. */
  readonly contracts: Readonly<Record<string, Readonly<Record<string, Address>>>>;
}

/** The address the shipped registry gives `label` on `chainId`, if any. */
function shippedAddress(chainId: number, label: string) {
  let entry: unknown = shippedAddressesRegistry[chainId];
  for (const key of label.split('.')) {
    entry = entry instanceof Object ? (entry as Readonly<Record<string, unknown>>)[key] : undefined;
  }
  return typeof entry === 'string' ? (entry as Address) : undefined;
}

/** The steps of one stored action on each build path, and the registry entries they name. */
function routeOf(entry: CorpusEntry) {
  const { chainId, sender } = entry;
  const named = new Set<AddressLabel>();

  /**
   * A registered contract by its label, a target the caller chose by its input, the account itself
   * as the sender, and any other address by its value, so it is tracked.
   */
  const targetOf = (address: Address) => {
    const label = LABELS.find((known) => {
      const registered = shippedAddress(chainId, known);
      return registered !== undefined && isAddressEqual(registered, address);
    });
    if (label) {
      named.add(label);
      return label;
    }
    const input = inputOf(entry.inputs, address);
    if (input !== undefined) {
      return `input ${input}`;
    }
    return isAddressEqual(address, sender) ? 'the sender' : address;
  };

  /**
   * A function by its name and selector, since two functions of one contract can share a name; a
   * multicall with the function of every call it makes; a function no ABI reads by its selector
   * alone.
   */
  const functionOf = (data: Hex, target: Address): string => {
    const selector = data.slice(0, 10);
    const decoded = findContract(data, { chainId, target })?.decoded;
    if (!decoded) {
      return selector;
    }
    if (decoded.name !== 'multicall') {
      return `${decoded.name} ${selector}`;
    }
    const nested = (decoded.args[0] as readonly Hex[]).map((call) => functionOf(call, target));
    return `multicall ${selector} (${nested.join(', ')})`;
  };

  const signatures = entry.typedData as readonly {
    readonly primaryType: string;
    readonly domain: { readonly verifyingContract?: Address };
  }[];
  const signed = signatures.map(
    ({ primaryType, domain }) =>
      `sign ${primaryType} for ${domain.verifyingContract ? targetOf(domain.verifyingContract) : 'no contract'}`,
  );
  const callStep = ({ to, data }: CorpusEntry['calls'][number]) => {
    const target = targetOf(to);
    // The mempool takes the bytes of a publication, not a function call.
    const call =
      target === 'midnightMempool' ? 'publication' : functionOf(data.join('') as Hex, to);
    return `${call} on ${target}`;
  };

  // Most entries share all calls. Only split the paths for recorded differences.
  if (entry.calls.every((call) => call.only === undefined)) {
    return { steps: [...signed, ...entry.calls.map(callStep)], named };
  }
  const stepsOf = (path: BuildPath) => [
    ...signed,
    ...storedOutputOf(entry, path).calls.map(callStep),
  ];
  const entity = stepsOf('entity');
  const plan = stepsOf('plan');
  return { steps: isDeepStrictEqual(entity, plan) ? entity : { entity, plan }, named };
}

/** The routing table of `corpus`, with every chain the shipped registry deploys a named contract on. */
export function routingTableOf(corpus: ReadonlyMap<string, CorpusEntry>): RoutingTable {
  const named = new Set<AddressLabel>();
  const actions: Record<string, RoutingTable['actions'][string]> = {};
  for (const operation of [...corpus.keys()].toSorted()) {
    const route = routeOf(corpus.get(operation)!);
    actions[operation] = route.steps;
    for (const label of route.named) {
      named.add(label);
    }
  }

  const chainIds = Object.keys(shippedAddressesRegistry);
  const addresses: Record<string, Record<string, Address>> = {};
  for (const label of [...named].toSorted()) {
    const chains: Record<string, Address> = {};
    for (const chainId of chainIds) {
      const address = shippedAddress(Number(chainId), label);
      if (address) {
        chains[chainId] = address;
      }
    }
    addresses[label] = chains;
  }
  return { actions, contracts: addresses };
}

/** The stored routing table. */
export const readRoutingTable = () => JSON.parse(readFileSync(file, 'utf8')) as RoutingTable;

/** Replaces the stored routing table with `table`. */
export function writeRoutingTable(table: RoutingTable) {
  if (process.env.CI) {
    throw new Error('CI never rewrites the routing table. Regenerate it locally and commit it.');
  }
  writeFileSync(file, JSON.stringify(table));
}
