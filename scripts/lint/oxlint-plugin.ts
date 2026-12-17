import type { RuleTester } from 'oxlint/plugins-dev';

import { getAddress } from 'viem';

type OxlintRule = Parameters<RuleTester['run']>[1];
type RuleContext = Parameters<NonNullable<OxlintRule['create']>>[0];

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
              message: 'Keep action builders synchronous. Resolve requirements before encoding.',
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
                message: 'Pass data to the action instead of importing a stateful layer.',
              });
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
