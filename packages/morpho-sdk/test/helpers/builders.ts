import { globSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SyntaxKind } from 'typescript/unstable/ast';
import {
  API,
  type Checker,
  type Project,
  SignatureKind,
  type Symbol as TsSymbol,
  SymbolFlags,
  type Type,
  TypeFlags,
} from 'typescript/unstable/sync';

import packageJson from '../../package.json' with { type: 'json' };

const packageRoot = join(import.meta.dirname, '../..');

/** What a builder returns, told apart by the fields of its return type. */
type BuilderOutputKind =
  | 'transaction'
  | 'transactionBundle'
  | 'entityOutput'
  | 'transactionPlan'
  | 'typedData'
  | 'signatureRequirement'
  | 'signatureRequest';

/** A public function or method that returns something the caller sends or signs. */
export interface PublicBuilder {
  /** First public name, such as `blueSupply`, `MorphoBlue.supply` or `EcrecoverRatifier.typedData`. */
  readonly name: string;
  /** Other public names of the same function. */
  readonly aliases: readonly string[];
  readonly returns: BuilderOutputKind;
}

const outputFields = [
  ['entityOutput', ['buildTx']],
  ['entityOutput', ['buildCheckedTx']],
  ['transactionPlan', ['steps', 'signatureRequests']],
  ['transaction', ['to', 'data']],
  ['typedData', ['domain', 'primaryType', 'message']],
  ['signatureRequirement', ['sign', 'action']],
  ['signatureRequest', ['id', 'typedData']],
] as const satisfies readonly (readonly [BuilderOutputKind, readonly string[]])[];

/** The output kind of `type`, looking through promises, arrays, tuples and unions. */
function outputKindOf(checker: Checker, type: Type | undefined): BuilderOutputKind | undefined {
  if (type === undefined || type.flags & TypeFlags.Any) {
    return undefined;
  }
  if (type.isUnionType()) {
    return firstKind(checker, type.getTypes());
  }
  const properties = new Map(
    checker.getPropertiesOfType(type).map((property) => [property.name, property]),
  );
  if (type.isTypeReference() && (properties.has('then') || checker.isArrayLikeType(type))) {
    return firstKind(checker, checker.getTypeArguments(type));
  }
  const transactions = properties.get('transactions');
  if (
    transactions !== undefined &&
    outputKindOf(checker, checker.getTypeOfSymbol(transactions)) === 'transaction'
  ) {
    return 'transactionBundle';
  }
  return outputFields.find(([, fields]) => fields.every((field) => properties.has(field)))?.[0];
}

function firstKind(checker: Checker, types: readonly Type[]) {
  for (const type of types) {
    const kind = outputKindOf(checker, type);
    if (kind !== undefined) {
      return kind;
    }
  }
  return undefined;
}

/** The output kind of calling `symbol`, or `undefined` when it is no builder. */
function callKindOf(checker: Checker, symbol: TsSymbol) {
  const type = checker.getTypeOfSymbol(symbol);
  return type === undefined
    ? undefined
    : firstKind(
        checker,
        checker
          .getSignaturesOfType(type, SignatureKind.Call)
          .flatMap((signature) => checker.getReturnTypeOfSignature(signature) ?? []),
      );
}

function isPublicMember(project: Project, member: TsSymbol) {
  const declaration = member.valueDeclaration?.resolve(project) as
    | { readonly modifiers?: readonly { readonly kind: SyntaxKind }[] }
    | undefined;
  return !declaration?.modifiers?.some(
    ({ kind }) => kind === SyntaxKind.PrivateKeyword || kind === SyntaxKind.ProtectedKeyword,
  );
}

/** Every callable a public export exposes: itself, its static or namespace members, its instance methods. */
function callablesOf(project: Project, exported: { name: string; symbol: TsSymbol }) {
  const { checker } = project;
  const { name, symbol } = exported;
  const type = checker.getTypeOfSymbol(symbol);
  if (type === undefined || type.flags & TypeFlags.Any) {
    return [];
  }
  const instances = checker
    .getSignaturesOfType(type, SignatureKind.Construct)
    .flatMap((signature) => checker.getReturnTypeOfSignature(signature) ?? []);
  const members = [type, ...instances]
    .filter((owner) => !checker.isArrayLikeType(owner))
    .flatMap((owner) => checker.getPropertiesOfType(owner))
    .filter((member) => isPublicMember(project, member));
  return [
    exported,
    ...members.map((member) => ({
      name: `${name}.${member.name}`,
      symbol: resolveAlias(checker, member),
    })),
  ];
}

function resolveAlias(checker: Checker, symbol: TsSymbol) {
  return symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

function entryPoints() {
  return Object.values(packageJson.exports)
    .flatMap((path) => globSync(path, { cwd: packageRoot }).toSorted())
    .filter((path) => !path.endsWith('.test.ts'));
}

/**
 * Lists every builder the package exports, read from the types of its `package.json` entry points, so
 * a new builder is listed without editing this file. A builder is a function, a namespace or static
 * member, or a public method whose return type is a transaction, a plan, an entity output, EIP-712
 * typed data, a signature requirement or a plan's signature request. Helpers returning bare calldata
 * bytes are not builders.
 */
export function listPublicBuilders(): readonly PublicBuilder[] {
  const api = new API({ cwd: packageRoot });
  try {
    const project = api
      .updateSnapshot({ openProjects: [join(packageRoot, 'tsconfig.build.esm.json')] })
      .getProjects()[0];
    if (project === undefined) {
      throw new Error('TypeScript opened no project for tsconfig.build.esm.json');
    }
    const { checker, program } = project;
    const builders = new Map<number, { names: string[]; returns: BuilderOutputKind }>();
    for (const path of entryPoints()) {
      const file = program.getSourceFile(join(packageRoot, path));
      const module = file && checker.getSymbolAtLocation(file);
      if (module === undefined) {
        throw new Error(`No module at entry point ${relative(packageRoot, path)}`);
      }
      for (const exported of checker.getExportsOfModule(module)) {
        const symbol = resolveAlias(checker, exported);
        if (!(symbol.flags & SymbolFlags.Value)) {
          continue;
        }
        // Compatibility wrappers have the same export names but distinct signatures and fixtures.
        const name =
          path === packageJson.exports['./unaudited'].slice(2)
            ? `unaudited/${exported.name}`
            : exported.name;
        for (const callable of callablesOf(project, { name, symbol })) {
          const known = builders.get(callable.symbol.id);
          if (known !== undefined) {
            if (!known.names.includes(callable.name)) {
              known.names.push(callable.name);
            }
            continue;
          }
          const returns = callKindOf(checker, callable.symbol);
          if (returns !== undefined) {
            builders.set(callable.symbol.id, { names: [callable.name], returns });
          }
        }
      }
    }
    return [...builders.values()].map(({ names: [name = '', ...aliases], returns }) => ({
      name,
      aliases,
      returns,
    }));
  } finally {
    api.close();
  }
}
