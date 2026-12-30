import type { RuleTester } from 'oxlint/plugins-dev';

import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { getAddress } from 'viem';

type OxlintRule = Parameters<RuleTester['run']>[1];
type RuleContext = Parameters<NonNullable<OxlintRule['create']>>[0];
type Scope = ReturnType<RuleContext['sourceCode']['getScope']>;
type Node = Parameters<RuleContext['sourceCode']['getScope']>[0];

interface ClockReads {
  /** Files that may read the clock freely, with the reason. */
  readonly ioFiles: Readonly<Record<string, string>>;
  /** Reads that predate the rule: file, then enclosing function, then number of reads. */
  readonly existingReads: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

const CLOCK_READS = 'scripts/lint/clock-reads.json';

/** Reads the list, rejecting any entry that would switch the check off instead of counting reads. */
const readClockReads = (): ClockReads => {
  const { ioFiles, existingReads } = JSON.parse(readFileSync(CLOCK_READS, 'utf8')) as ClockReads;
  for (const [file, reason] of Object.entries(ioFiles)) {
    if (typeof reason !== 'string' || reason.trim() === '')
      throw new Error(`${CLOCK_READS}: give ioFiles["${file}"] a reason.`);
  }
  for (const [file, functions] of Object.entries(existingReads)) {
    for (const [name, count] of Object.entries(functions)) {
      if (!Number.isInteger(count) || count < 1)
        throw new Error(
          `${CLOCK_READS}: existingReads["${file}"]["${name}"] must be a positive number of reads.`,
        );
    }
  }
  return { ioFiles, existingReads };
};

const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self', 'global']);
const CLOCK_MEMBERS: Readonly<Record<string, ReadonlySet<string>>> = {
  Date: new Set(['now']),
  Temporal: new Set(['Now']),
  Time: new Set(['timestamp']),
  performance: new Set(['now', 'timeOrigin']),
};

const keyName = (key: Node, computed: boolean): string | undefined => {
  if (key.type === 'Identifier' && !computed) return key.name;
  if (key.type === 'PrivateIdentifier') return `#${key.name}`;
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  return undefined;
};

/** Names the function around `node` as a dotted path, such as `MorphoBlue.supply.getRequirements`. */
const enclosingFunction = (node: Node): string => {
  const names: string[] = [];
  let inFunction = false;
  for (let current: Node | null = node; current; current = current.parent) {
    let name: string | undefined;
    switch (current.type) {
      case 'ArrowFunctionExpression':
        inFunction = true;
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
        inFunction = true;
        name = current.id?.name;
        break;
      case 'ClassDeclaration':
      case 'ClassExpression':
        name = current.id?.name;
        break;
      case 'TSModuleDeclaration':
        name = current.id.type === 'Identifier' ? current.id.name : undefined;
        break;
      case 'MethodDefinition':
      case 'PropertyDefinition':
        name = keyName(current.key, current.computed);
        break;
      case 'Property':
        name = inFunction ? keyName(current.key, current.computed) : undefined;
        break;
      case 'VariableDeclarator':
        name = inFunction && current.id.type === 'Identifier' ? current.id.name : undefined;
        break;
      default:
        break;
    }
    if (name === undefined) continue;
    names.unshift(name);
    inFunction = false;
  }
  return names.join('.') || '<module>';
};

export default {
  meta: { name: 'morpho-sdk' },
  rules: {
    'named-error': {
      meta: { type: 'problem' },
      create(context) {
        return {
          ThrowStatement(node) {
            const error = node.argument;
            if (error.type === 'CallExpression') {
              for (
                let ancestor = node.parent;
                ancestor.type !== 'Program';
                ancestor = ancestor.parent
              ) {
                if (
                  ancestor.type === 'TryStatement' &&
                  ancestor.handler &&
                  ancestor.block.range[1] >= node.range[1]
                )
                  return;
                if (
                  ancestor.type === 'FunctionExpression' ||
                  ancestor.type === 'FunctionDeclaration' ||
                  ancestor.type === 'ArrowFunctionExpression'
                )
                  break;
              }
            }
            if (
              (error.type === 'NewExpression' || error.type === 'CallExpression') &&
              error.callee.type === 'Identifier' &&
              error.callee.name === 'Error'
            ) {
              context.report({
                node,
                message: 'Throw a named SDK error that callers can distinguish.',
              });
            }
          },
        };
      },
    } satisfies OxlintRule,
    'pure-action': {
      meta: { type: 'problem' },
      create(context) {
        return {
          ':matches(FunctionDeclaration, FunctionExpression, ArrowFunctionExpression)[async=true], AwaitExpression'(
            node,
          ) {
            context.report({
              node,
              message:
                'Keep action builders and helpers synchronous. Resolve requirements before encoding.',
            });
          },
          ImportDeclaration(node) {
            if (
              node.importKind === 'type' ||
              (node.specifiers.length > 0 &&
                node.specifiers.every(
                  (specifier) =>
                    specifier.type === 'ImportSpecifier' && specifier.importKind === 'type',
                ))
            )
              return;
            const path = node.source.value;
            if (
              path === 'viem/actions' ||
              (path.startsWith('.') && /\/(client|entities|reads|transactionPlan)(\/|$)/.test(path))
            ) {
              context.report({
                node,
                message: 'Pass data to the action or helper instead of importing a stateful layer.',
              });
            }
          },
        };
      },
    } satisfies OxlintRule,
    'no-clock-read': {
      meta: { type: 'problem' },
      create(context) {
        let lists: ClockReads;
        try {
          lists = readClockReads();
        } catch (error) {
          // Reported, not thrown: Oxlint's GitHub Actions output drops the message of a thrown error.
          const message = error instanceof Error ? error.message : String(error);
          return {
            Program: (node) => context.report({ node, message }),
          };
        }
        const { ioFiles, existingReads } = lists;
        const file = relative(context.cwd, context.filename).split(sep).join('/');
        if (Object.hasOwn(ioFiles, file)) return {};

        const { sourceCode } = context;
        const reads = new Map<string, Node[]>();
        const addRead = (node: Node) => {
          const name = enclosingFunction(node);
          reads.set(name, [...(reads.get(name) ?? []), node]);
        };
        /** Finds what declares `name` where `node` uses it. A global has no declaration. */
        const declarationOf = (node: Node, name: string) => {
          for (let scope: Scope | null = sourceCode.getScope(node); scope; scope = scope.upper) {
            const definition = scope.set.get(name)?.defs[0];
            if (definition) return definition.node;
          }
          return undefined;
        };
        /** Resolves `node` to `Date`, `Temporal`, `performance` or the SDK's `Time`. */
        const clockSource = (node: Node): string | undefined => {
          if (node.type === 'Identifier') {
            const declaration = declarationOf(node, node.name);
            if (!declaration) return node.name === 'Time' ? undefined : node.name;
            return declaration.type === 'ImportSpecifier' &&
              keyName(declaration.imported, false) === 'Time'
              ? 'Time'
              : undefined;
          }
          if (node.type !== 'MemberExpression') return undefined;
          const name = keyName(node.property, node.computed);
          if (name === 'Time') return name;
          return node.object.type === 'Identifier' && GLOBAL_OBJECTS.has(node.object.name)
            ? name
            : undefined;
        };
        const readsClock = (source: string | undefined, member: string | undefined) =>
          source !== undefined &&
          member !== undefined &&
          Object.hasOwn(CLOCK_MEMBERS, source) &&
          CLOCK_MEMBERS[source]?.has(member) === true;

        const addDestructuredReads = (pattern: Node, value: Node | null) => {
          if (pattern.type !== 'ObjectPattern' || !value) return;
          const source = clockSource(value);
          for (const property of pattern.properties) {
            if (
              property.type === 'Property' &&
              readsClock(source, keyName(property.key, property.computed))
            )
              addRead(property);
          }
        };

        return {
          MemberExpression(node) {
            if (readsClock(clockSource(node.object), keyName(node.property, node.computed)))
              addRead(node);
          },
          VariableDeclarator: (node) => addDestructuredReads(node.id, node.init),
          AssignmentPattern: (node) => addDestructuredReads(node.left, node.right),
          AssignmentExpression: (node) => addDestructuredReads(node.left, node.right),
          NewExpression(node) {
            if (node.arguments.length === 0 && clockSource(node.callee) === 'Date') addRead(node);
          },
          CallExpression(node) {
            if (clockSource(node.callee) === 'Date') addRead(node);
          },
          'Program:exit'(program) {
            const listed = existingReads[file] ?? {};
            for (const name of new Set([...reads.keys(), ...Object.keys(listed)])) {
              const nodes = reads.get(name) ?? [];
              const allowed = Object.hasOwn(listed, name) ? (listed[name] ?? 0) : 0;
              if (nodes.length > allowed) {
                for (const node of nodes) {
                  context.report({
                    node,
                    message: `Take the time as an argument instead of reading the clock: the same request must give the same calldata. "${name}" reads it ${nodes.length} time(s), ${CLOCK_READS} lists ${allowed}.`,
                  });
                }
              } else if (nodes.length < allowed) {
                context.report({
                  node: program,
                  message: `"${name}" reads the clock ${nodes.length} time(s), but ${CLOCK_READS} lists ${allowed}. Lower or remove its entry.`,
                });
              }
            }
          },
        };
      },
    } satisfies OxlintRule,
    'checksum-address': {
      meta: {
        type: 'problem',
        fixable: 'code',
      },
      create(context: RuleContext) {
        if (!/\.[jt]s$/.test(context.filename)) return {};
        const { sourceCode } = context;

        return {
          Program() {
            // The old address check covered raw source, including comments and templates.
            for (const match of sourceCode.text.matchAll(/0x[0-9a-f]{40}(?![0-9a-f])/gi)) {
              const [address] = match;
              const checksum = getAddress(`0x${address.slice(2)}`);
              if (address === checksum) continue;

              const start = match.index;
              const end = start + address.length;
              context.report({
                loc: {
                  start: sourceCode.getLocFromIndex(start),
                  end: sourceCode.getLocFromIndex(end),
                },
                message: `Use the checksummed address ${checksum}.`,
                fix: (fixer) => fixer.replaceTextRange([start, end], checksum),
              });
            }
          },
        };
      },
    },
  },
};
