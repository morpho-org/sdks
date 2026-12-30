import { type AddressLabel, getChainAddress, getChainAddresses } from '@morpho-org/morpho-ts';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  type AbiParameter,
  type Address,
  hashTypedData,
  type Hex,
  isAddressEqual,
  recoverTypedDataAddress,
  serializeSignature,
  type TypedDataDefinition,
  zeroAddress,
} from 'viem';

import { type BuildPath, type CorpusEntry, fileOf } from '../calldataCorpus.js';
import { createReader, decodeFunction, notDecoded, type Reader } from './decode.js';
import {
  type CallContext,
  type CarriedSignature,
  contracts,
  type Effects,
  type Grant,
  mergeEffects,
  publicationEffects,
} from './effects.js';
import {
  createNames,
  formatAllowance,
  formatAmount,
  formatNumber,
  formatTime,
  isUnlimited,
  type Line,
  type Names,
} from './names.js';

const directory = new URL('../../corpus/summaries/', import.meta.url);

/** EIP-712 typed data as the corpus stores it, with integers as decimal strings. */
interface StoredTypedData {
  readonly primaryType: string;
  readonly domain: Readonly<Record<string, unknown>> & { readonly verifyingContract?: Address };
  readonly message: Readonly<Record<string, unknown>>;
  readonly types: Readonly<Record<string, readonly { name: string; type: string }[]>>;
}

interface DescribedCall {
  readonly title: string;
  readonly args: readonly Line[];
  readonly effects: Effects;
}

const isRegistered = (chainId: number, label: AddressLabel, target: Address) => {
  try {
    return isAddressEqual(getChainAddress(chainId, label), target);
  } catch {
    return false;
  }
};

/**
 * The contract whose ABI reads `data`, with the call decoded: the one registered at `target`, else
 * one anyone can deploy, else one registered elsewhere, whose label then doesn't match `target`.
 */
export function findContract(
  data: Hex,
  { chainId, target }: Pick<CallContext, 'chainId' | 'target'>,
) {
  const candidates = contracts.flatMap((contract) => {
    const decoded = decodeFunction(contract.abi, data);
    return decoded ? [{ ...contract, decoded }] : [];
  });
  return (
    candidates.find(({ label }) => label && isRegistered(chainId, label, target)) ??
    candidates.find(({ label }) => label === undefined) ??
    candidates[0]
  );
}

/** Decodes a call with the ABI of its target, or of a contract that has its function. */
function describeCall(data: Hex, context: CallContext, reader: Reader): DescribedCall {
  const { names, chainId, target } = context;
  const to = names.address(target);
  const mempool = getChainAddresses(chainId).midnightMempool;
  if (mempool && isAddressEqual(mempool, target)) {
    const publication = reader.readPayload(data);
    return {
      title: `a publication to ${to}`,
      args: publication ? [publication] : [{ text: `The publication is ${notDecoded(data)}` }],
      effects: publicationEffects(context, data),
    };
  }

  const found = findContract(data, context);
  if (!found) {
    return {
      title: `an unknown function of ${to}`,
      args: [{ text: `The calldata is ${notDecoded(data)}` }],
      effects: { position: ['**CALL NOT DECODED**: its effects are unknown.'] },
    };
  }

  const { decoded, label, effectsOf } = found;
  const unexpected =
    label && !isRegistered(chainId, label, target)
      ? [`**UNEXPECTED TARGET**: ${to} isn't the registered \`${label}\`.`]
      : [];
  if (decoded.name === 'multicall') {
    const calls = (decoded.args[0] as readonly Hex[]).map((nested) =>
      describeCall(nested, context, reader),
    );
    return {
      title: `\`multicall\` on ${to}`,
      args: [
        ...calls.map(({ title, args }, index) => ({ text: `${index + 1}: ${title}`, parts: args })),
        ...(decoded.rest ? [decoded.rest] : []),
      ],
      effects: mergeEffects({ position: unexpected }, ...calls.map(({ effects }) => effects)),
    };
  }
  return {
    title: `\`${decoded.name}\` on ${to}`,
    args: reader.describeFunction(decoded),
    effects: mergeEffects(
      { position: unexpected },
      effectsOf(data, context) ?? {
        position: [`**NO EFFECT RULE** for \`${decoded.name}\`: only its arguments are shown.`],
      },
    ),
  };
}

/** What the contracts hash, written here so that a change to the SDK's own types shows. */
const SIGNED_TYPES = {
  // `AUTHORIZATION_TYPEHASH` of Morpho Blue.
  Authorization: [
    { name: 'authorizer', type: 'address' },
    { name: 'authorized', type: 'address' },
    { name: 'isAuthorized', type: 'bool' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
  // `PERMIT_TYPEHASH` of ERC-2612.
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

/** Whether the account signed `typedData` with `carried`, and it is what the contract checks. */
async function isSignatureOf(
  { primaryType, verifyingContract, message, signature }: CarriedSignature,
  {
    typedData,
    chainId,
    sender,
  }: {
    readonly typedData: StoredTypedData;
    readonly chainId: number;
    readonly sender: Address;
  },
) {
  const checked = {
    primaryType,
    types: { [primaryType]: SIGNED_TYPES[primaryType] },
    domain: {
      // Morpho Blue's domain has no other field. A token's name and version aren't in the calldata.
      ...(primaryType === 'Permit' && typedData.domain),
      chainId,
      verifyingContract: verifyingContract ?? typedData.domain.verifyingContract,
    },
    message: { ...typedData.message, ...message },
  } as unknown as TypedDataDefinition;
  try {
    if (hashTypedData(checked) !== hashTypedData(typedData as unknown as TypedDataDefinition)) {
      return false;
    }
    const signer = await recoverTypedDataAddress({
      ...checked,
      signature: serializeSignature({ ...signature, v: BigInt(signature.v) }),
    });
    return isAddressEqual(signer, sender);
  } catch {
    return false;
  }
}

/** What a matching signature leaves unchecked, because the calldata doesn't hold it. */
function uncheckedOf(
  { primaryType, verifyingContract, message }: CarriedSignature,
  { domain }: StoredTypedData,
  names: Names,
) {
  if (primaryType !== 'Permit') {
    return '';
  }
  const unchecked = `the token's name and version${'nonce' in message ? '' : " and the permit's nonce"}`;
  return verifyingContract
    ? ` (not checked here: ${unchecked})`
    : ` (not checked here: that ${names.address(domain.verifyingContract ?? zeroAddress)}, the token it is signed for, is the vault's asset, ${unchecked})`;
}

/** The typed data's fields as ABI parameters, so its message reads like calldata. */
const parametersOf = (types: StoredTypedData['types'], type: string): readonly AbiParameter[] =>
  (types[type] ?? []).map((field) => {
    const base = field.type.replace(/\[\d*\]$/, '');
    return types[base]
      ? {
          name: field.name,
          type: field.type.replace(base, 'tuple'),
          components: parametersOf(types, base),
        }
      : field;
  });

function describeTypedData(
  { primaryType, domain, message, types }: StoredTypedData,
  { names, reader }: { readonly names: Names; readonly reader: Reader },
) {
  const params = parametersOf(types, primaryType);
  const known = params.map(({ name }) => name);
  return {
    title: `\`${primaryType}\` for ${
      domain.verifyingContract ? names.address(domain.verifyingContract) : 'no contract'
    }`,
    args: [
      {
        text: 'domain',
        parts: Object.entries(domain).map(([name, value]) => ({
          text: `${name}: ${name === 'verifyingContract' ? names.address(value as Address) : `\`${String(value)}\``}`,
        })),
      },
      ...reader.fieldsOf(
        params,
        params.map(({ name }) => message[name ?? '']),
      ),
      ...Object.entries(message)
        .filter(([name]) => !known.includes(name))
        .map(([name, value]) => ({
          text: `${name}: **NOT IN THE SIGNED TYPE**, \`${JSON.stringify(value)}\``,
        })),
    ],
  };
}

function describeGrant(grant: Grant, names: Names) {
  switch (grant.type) {
    case 'allowance': {
      const spender = names.address(grant.spender);
      return grant.amount === 0n
        ? `${spender} may no longer take ${grant.tokenName}`
        : `${spender} may take ${formatAllowance(grant.amount, grant.tokenName)}`;
    }
    case 'operator':
      return `${names.address(grant.operator)} ${
        grant.granted ? '**MAY ACT**' : 'may no longer act'
      } on every ${grant.contract} position of ${names.address(grant.owner)}`;
    default:
      return grant.text;
  }
}

/** Permissions a list of calls leaves open, in the order they were given. */
function permissionsLeft(calls: readonly Effects[], names: Names) {
  const open = new Map<string, string>();
  const allowances = new Map<
    string,
    { grant: Extract<Grant, { type: 'allowance' }>; left: bigint; exact: boolean }
  >();
  for (const { grants = [], pulls = [] } of calls) {
    for (const grant of grants) {
      if (grant.type === 'allowance') {
        allowances.set(`${grant.tokenName}:${grant.spender}`.toLowerCase(), {
          grant,
          left: grant.amount,
          exact: true,
        });
        continue;
      }
      const key =
        grant.type === 'operator'
          ? `${grant.contract}:${grant.owner}:${grant.operator}`.toLowerCase()
          : grant.key;
      open.delete(key);
      if (grant.granted) {
        open.set(key, describeGrant(grant, names));
      }
    }
    for (const { token, spender, amount } of pulls) {
      const allowance = [...allowances.values()].find(
        ({ grant }) =>
          isAddressEqual(grant.spender, spender) &&
          (!token || !grant.token || isAddressEqual(grant.token, token)),
      );
      if (allowance && !isUnlimited(allowance.left)) {
        if (amount === undefined) {
          allowance.exact = false;
        } else {
          allowance.left = amount < allowance.left ? allowance.left - amount : 0n;
        }
      }
    }
  }
  return [
    ...[...allowances.values()]
      .filter(({ left }) => left > 0n)
      .map(({ grant, left, exact }) => {
        const spender = names.address(grant.spender);
        return isUnlimited(left)
          ? `${spender} may still take ${formatAllowance(left, grant.tokenName)}`
          : `${spender} may still take ${exact ? 'exactly' : 'at most'} ${formatAmount(left, grant.tokenName)}`;
      }),
    ...open.values(),
  ].map((text) => ({ text: `${text}.` }));
}

const render = (lines: readonly Line[], indent = ''): readonly string[] =>
  lines.flatMap(({ text, parts = [] }) => [`${indent}- ${text}`, ...render(parts, `${indent}  `)]);

const section = (title: string, lines: readonly Line[]) => [
  `## ${title}`,
  '',
  ...(lines.length > 0 ? render(lines) : ['None.']),
  '',
];

const PATHS = { entity: 'entity method', plan: 'plan' } as const satisfies Record<
  BuildPath,
  string
>;

/** A readable account of what a stored action's calls and typed data ask for. */
export async function summarize(entry: CorpusEntry) {
  const { operation, chainId, sender } = entry;
  const names = createNames({ chainId, sender });
  const reader = createReader(names, chainId);
  const calls = entry.calls.map(({ only, to, value, data }, index) => ({
    ...describeCall(
      data.join('') as Hex,
      { names, chainId, sender, target: to, value: BigInt(value) },
      reader,
    ),
    label: `Call ${index + 1}${only ? ` (${PATHS[only]} only)` : ''}`,
    only,
    value,
  }));
  const typedData = entry.typedData as readonly StoredTypedData[];
  const signatures = typedData.map((data, index) => ({
    ...describeTypedData(data, { names, reader }),
    label: `Signature ${index + 1}`,
  }));

  const usedSignatures = new Set<number>();
  const permissions: Line[] = [];
  for (const { label, effects } of calls) {
    for (const grant of effects.grants ?? []) {
      let how = label;
      if (grant.type !== 'standing' && grant.signature) {
        const { signature } = grant;
        const matches = await Promise.all(
          typedData.map((data) => isSignatureOf(signature, { typedData: data, chainId, sender })),
        );
        const index = matches.indexOf(true);
        usedSignatures.add(index);
        how +=
          index === -1
            ? ', with a signature that **MATCHES NO TYPED DATA** below'
            : `, with signature ${index + 1}, valid until ${formatTime(signature.message.deadline as bigint)}${uncheckedOf(signature, typedData[index]!, names)}`;
      }
      permissions.push({ text: `${how}: ${describeGrant(grant, names)}.` });
    }
  }
  signatures.forEach(({ label, title }, index) => {
    if (!usedSignatures.has(index)) {
      permissions.push({
        text: `${label}: ${title} is **USED BY NO CALL**. Whoever holds it can submit it.`,
      });
    }
  });

  const activated = new Set<string>();
  for (const grant of calls.flatMap(({ effects }) => effects.grants ?? [])) {
    if (grant.type === 'standing') {
      activated[grant.granted ? 'add' : 'delete'](grant.key);
    }
  }
  for (const { label, effects } of calls) {
    for (const { label: offer, root, grantKey } of effects.published ?? []) {
      if (!grantKey || !activated.has(grantKey)) {
        permissions.push({
          text: `${label}: ${offer} is **NOT UNDER AN ACTIVATED ROOT**: ${
            root
              ? `its proof is for root \`${root}\`, which no call here activates for its maker, so takers can't fill it`
              : "its proof can't be read, so nothing shows that takers can fill it"
          }.`,
        });
      }
    }
  }

  const linesOf = (kind: 'tokens' | 'position' | 'limits') =>
    calls.flatMap(({ label, effects }) =>
      (effects[kind] ?? []).map((text) => ({ text: `${label}: ${text}` })),
    );
  const leftBy = (path: BuildPath) =>
    permissionsLeft(
      calls.filter(({ only }) => !only || only === path).map(({ effects }) => effects),
      names,
    );
  const [entity, plan] = [leftBy('entity'), leftBy('plan')];
  const left = calls.some(({ only }) => only)
    ? (['entity', 'plan'] as const).map((path) => {
        const parts = path === 'entity' ? entity : plan;
        return {
          text: `After the ${PATHS[path]}'s calls${parts.length > 0 ? '' : ': none'}`,
          parts,
        };
      })
    : entity;

  const file = fileOf(operation);
  const body = [
    ...section('Permissions given or taken back', permissions),
    ...section('Permissions left open after the action', left),
    ...section('Tokens', linesOf('tokens')),
    ...section('Positions', linesOf('position')),
    ...section('Limits', linesOf('limits')),
    ...section('Every argument', [
      ...calls.map(({ label, title, args, value }) => ({
        text: `${label}: ${title}`,
        parts: [
          ...(value === '0' ? [] : [{ text: `native value: ${formatNumber(BigInt(value))} wei` }]),
          ...args,
        ],
      })),
      ...signatures.map(({ label, title, args }) => ({
        text: `${label}: ${title}`,
        parts: args,
      })),
    ]),
  ];
  const { addresses, markets } = names.legend();
  return [
    `# ${operation}`,
    '',
    `Generated from [\`${file}\`](../calldata/${file}) by \`bun run calldata-corpus:update\`. Don't edit it.`,
    '',
    "It says what the stored calls ask for, not what happens onchain: the state behind them is mocked. An amount that depends on onchain state is given as a limit or as unknown. Permissions given before the action don't show.",
    '',
    `The account \`${sender}\` sends ${entry.calls.length} call(s) and signs ${typedData.length} message(s) on chain ${chainId}.`,
    '',
    ...body,
    ...section('Markets', markets),
    ...section('Addresses', addresses),
  ]
    .join('\n')
    .trimEnd()
    .concat('\n');
}

const summaryFileOf = (operation: string) => fileOf(operation).replace(/\.json$/, '.md');

/** Every stored summary by file name. */
export const readSummaries = (): ReadonlyMap<string, string> =>
  new Map(
    readdirSync(directory).map((file) => [file, readFileSync(new URL(file, directory), 'utf8')]),
  );

/** Replaces the stored summaries with `summaries`. */
export function writeSummaries(summaries: ReadonlyMap<string, string>) {
  if (process.env.CI) {
    throw new Error('CI never rewrites the summaries. Regenerate them locally and commit them.');
  }
  for (const file of readdirSync(directory)) {
    rmSync(new URL(file, directory));
  }
  for (const [file, summary] of summaries) {
    writeFileSync(new URL(file, directory), summary);
  }
}

/** The summary of every entry of `corpus` by file name. */
export const summarizeCorpus = async (corpus: ReadonlyMap<string, CorpusEntry>) =>
  new Map(
    await Promise.all(
      [...corpus.values()].map(
        async (entry) => [summaryFileOf(entry.operation), await summarize(entry)] as const,
      ),
    ),
  );
