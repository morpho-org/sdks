import { readdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { type ESTree, parseSync } from 'vite';

/**
 * One fenced TypeScript block of an `@example` section in a JSDoc comment; a section with several fenced
 * blocks yields one entry per block, and a section without one yields a single entry without code.
 */
export interface JsdocExample {
  /** 1-based line of the `@example` tag in the source file. */
  readonly line: number;
  /** The fenced block's code, or `undefined` when the section has no fenced block. */
  readonly code: string | undefined;
  /** 1-based source line of the fenced block's first code line, or `undefined` without a fenced block. */
  readonly codeLine: number | undefined;
  /** Width of the ` * ` prefix stripped from each code line, to map a code column back to the source. */
  readonly prefixWidths: readonly number[];
  /** Whether the comment is tagged `@internal`, so the published docs leave it out. */
  readonly internal: boolean;
}

/** An example turned into the body of an async function, with the number of documented values it checks. */
export interface CompiledExample {
  readonly body: string;
  readonly checks: number;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const OPENING_FENCE = /^(`{3,}(?=[^`]*$)|~{3,})(.*)$/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const NESTED_FENCE = /^(?:\s|>|[-*+]|\d+[.)])+(?:`{3,}[^`]*|~{3,}.*)$/;
const FENCE_LIKE = /^(?:\s|>|[-*+]|\d+[.)])*(?:`{3,}[^`]*|~{3,}.*)$/;
const TYPESCRIPT_INFO = /^(?:ts|typescript)?$/;
const LEADING_VALUE = /^(?:["'`[{]|-?\d|(?:true|false|null|undefined)\b)/;
const VALUE_TYPES = new Set([
  'Literal',
  'ObjectExpression',
  'ArrayExpression',
  'UnaryExpression',
  'TemplateLiteral',
]);

/**
 * Returns every `@example` section in the source's JSDoc comments, with the code of its fenced TypeScript block.
 *
 * @throws {SyntaxError} when a TypeScript fence in an `@example` section is still open at the end of a comment
 * that isn't `@internal`, or when such a comment has a fence that is indented or inside a block quote or list item,
 * or when such a comment has a fence and a line without a leading `*`, since lint can't tell where that fence ends
 * and which code is an example.
 */
export const extractExamples = (rawSource: string): JsdocExample[] => {
  const source = rawSource.replaceAll('\r\n', '\n');
  const examples: JsdocExample[] = [];
  for (const comment of parseSync('source.ts', source).comments) {
    if (comment.type !== 'Block' || !comment.value.startsWith('*')) continue;
    const firstLine = source.slice(0, comment.start).split('\n').length;
    const rawLines = comment.value.split('\n');
    const prefixWidths = rawLines.map((line) => /^\s*\*? ?/.exec(line)?.[0].length ?? 0);
    const lines = rawLines.map((line, index) => line.slice(prefixWidths[index]));
    // Without a leading `*`, the prefix strip also drops the indentation that nests a fence in a list item.
    const starless = rawLines.findIndex(
      (line, index) => index > 0 && line.trim() !== '' && !/^\s*\*/.test(line),
    );
    const found: Omit<JsdocExample, 'internal'>[] = [];
    let internal = false;
    let fence: { start: number; marker: string; typescript: boolean } | undefined;
    let section: { line: number; fenced: boolean } | undefined;
    let nested: number | undefined;
    const close = () => {
      if (section && !section.fenced)
        found.push({
          line: section.line,
          code: undefined,
          codeLine: undefined,
          prefixWidths: [],
        });
      section = undefined;
    };
    for (const [index, line] of lines.entries()) {
      if (fence) {
        const closing = CLOSING_FENCE.exec(line)?.[1] ?? '';
        if (closing[0] !== fence.marker[0] || closing.length < fence.marker.length) continue;
        const { start, typescript } = fence;
        fence = undefined;
        if (!(section && typescript)) continue;
        found.push({
          line: section.line,
          code: lines.slice(start + 1, index).join('\n'),
          codeLine: firstLine + start + 1,
          prefixWidths: prefixWidths.slice(start + 1, index),
        });
        section.fenced = true;
        continue;
      }
      if (NESTED_FENCE.test(line)) {
        nested ??= firstLine + index;
        continue;
      }
      const opening = OPENING_FENCE.exec(line);
      if (opening) {
        fence = {
          start: index,
          marker: opening[1] ?? '',
          typescript: TYPESCRIPT_INFO.test(opening[2]?.trim().split(/\s+/)[0] ?? ''),
        };
        continue;
      }
      const tag = line.trim();
      if (!/^@\w/.test(tag)) continue;
      close();
      if (/^@internal\b/.test(tag)) internal = true;
      if (tag.startsWith('@example')) section = { line: firstLine + index, fenced: false };
    }
    if (starless !== -1 && !internal && lines.some((line) => FENCE_LIKE.test(line)))
      throw new SyntaxError(
        `Line ${firstLine + starless}: this JSDoc line has no leading \`*\`, so lint can't tell how its fences nest. Start every line of a comment with fences with \` * \`.`,
      );
    if (nested && !internal)
      throw new SyntaxError(
        `Line ${nested}: this fence is indented or inside a block quote or list item, so lint can't tell which code is an example. Start it at the beginning of the line.`,
      );
    if (fence?.typescript && section && !internal)
      throw new SyntaxError(
        `Line ${firstLine + fence.start}: the TypeScript fence in the @example at line ${section.line} is never closed.`,
      );
    close();
    examples.push(...found.map((example) => ({ ...example, internal })));
  }
  return examples;
};

/**
 * Yields every published TypeScript source (`.ts`, `.mts`, `.cts`) under `dir`: no tests,
 * declarations or `test/` directories.
 */
export function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'test') yield* sourceFiles(path);
    } else if (/(?<!\.test|\.d)\.[cm]?ts$/.test(entry.name)) yield path;
  }
}

const hasIdentifier = (node: unknown, name: string): boolean => {
  if (Array.isArray(node)) return node.some((child) => hasIdentifier(child, name));
  if (typeof node !== 'object' || node === null) return false;
  if (!('type' in node)) return Object.values(node).some((child) => hasIdentifier(child, name));
  if (node.type === 'Identifier') return 'name' in node && node.name === name;
  const nonComputed = 'computed' in node && node.computed === false;
  const label = node.type === 'MemberExpression' ? 'property' : 'key';
  return Object.entries(node).some(
    ([field, child]) => !(nonComputed && field === label) && hasIdentifier(child, name),
  );
};

/**
 * Whether the example's code references a network `client` variable, so it can only be
 * typechecked. The word in a comment, a string, an object or class member name, or a `.client`
 * property doesn't count.
 */
export const needsClient = (code: string): boolean =>
  hasIdentifier(parseSync('example.ts', code).program, 'client');

const importBinding = (declaration: ESTree.ImportDeclaration): string => {
  const source = JSON.stringify(declaration.source.value);
  const specifiers = declaration.specifiers.filter(
    (specifier) => specifier.type !== 'ImportSpecifier' || specifier.importKind !== 'type',
  );
  if (declaration.specifiers.length === 0)
    return `if (!(${source} in __modules)) throw new SyntaxError(${JSON.stringify(`Unknown module: ${declaration.source.value}`)});`;
  if (specifiers.length === 0) return '';
  const names: string[] = [];
  const imports: string[] = [];
  let namespace = '';
  for (const specifier of specifiers) {
    if (specifier.type === 'ImportNamespaceSpecifier') {
      namespace = `const ${specifier.local.name} = __modules[${source}];`;
      continue;
    }
    let imported = 'default';
    if (specifier.type === 'ImportSpecifier')
      imported =
        specifier.imported.type === 'Identifier'
          ? specifier.imported.name
          : specifier.imported.value;
    imports.push(imported);
    names.push(
      imported === specifier.local.name
        ? imported
        : `${JSON.stringify(imported)}: ${specifier.local.name}`,
    );
  }
  const missing = JSON.stringify(`${declaration.source.value} has no export `);
  return `${namespace}for (const __name of ${JSON.stringify(imports)}) if (!(__name in __modules[${source}])) throw new SyntaxError(${missing} + __name); const { ${names.join(', ')} } = __modules[${source}];`;
};

const isConsoleLog = (expression: ESTree.Expression): expression is ESTree.CallExpression =>
  expression.type === 'CallExpression' &&
  expression.callee.type === 'MemberExpression' &&
  !expression.callee.computed &&
  expression.callee.object.type === 'Identifier' &&
  expression.callee.object.name === 'console' &&
  expression.callee.property.type === 'Identifier' &&
  expression.callee.property.name === 'log';

/**
 * What a value comment at the end of the statement documents: the argument of `console.log(x)`, the
 * value of an expression statement, or the single identifier a declaration binds. `logged` tells
 * whether the statement is a `console.log`, `actual` is `undefined` for a log that doesn't print
 * exactly one value, and `kept` is the code that must run before the check:
 * the declaration, or nothing for an expression the check evaluates once itself.
 */
const documentedExpression = (
  code: string,
  statement: ESTree.Statement | ESTree.Directive | ESTree.ModuleDeclaration,
): { actual: string | undefined; logged: boolean; kept: string } | undefined => {
  if (statement.type === 'ExpressionStatement') {
    const { expression } = statement;
    if (!isConsoleLog(expression))
      return {
        actual: code.slice(expression.start, expression.end),
        logged: false,
        kept: '',
      };
    const [argument, ...rest] = expression.arguments;
    // The check compares one value, so a log of several values or a spread has no comparable output.
    const single = argument !== undefined && argument.type !== 'SpreadElement' && rest.length === 0;
    return {
      actual: single ? code.slice(argument.start, argument.end) : undefined,
      logged: true,
      kept: '',
    };
  }
  if (statement.type !== 'VariableDeclaration') return undefined;
  const [declarator, ...rest] = statement.declarations;
  if (rest.length > 0 || declarator?.id.type !== 'Identifier') return undefined;
  return {
    actual: declarator.id.name,
    logged: false,
    kept: `${code.slice(statement.start, statement.end)};`,
  };
};

const parseExpression = (text: string): ESTree.Expression | undefined => {
  const { program, errors } = parseSync('value.ts', `(${text});`);
  const [statement] = program.body;
  if (errors.length > 0 || program.body.length !== 1 || statement?.type !== 'ExpressionStatement')
    return undefined;
  return statement.expression.type === 'ParenthesizedExpression'
    ? statement.expression.expression
    : statement.expression;
};

const isValue = (text: string): boolean => {
  const expression = parseExpression(text);
  return (
    VALUE_TYPES.has(expression?.type ?? '') ||
    (expression?.type === 'Identifier' && expression.name === 'undefined')
  );
};

/** Whether a comment reads `label: value`, possibly followed by prose, the form a logged output takes after a label. */
const isLabeledValue = (text: string): boolean => {
  const separator = text.indexOf(':');
  if (separator <= 0) return false;
  const rest = text.slice(separator + 1).trim();
  return isValue(rest) || LEADING_VALUE.test(rest);
};

const check = (actual: string, expected: string) =>
  `__check({ actual: (${actual}), expected: (${expected}), documented: ${JSON.stringify(`${actual.trim()} === ${expected.trim()}`)} });`;

/**
 * Compiles a comment line `a === b; c === d` into one check per top-level comparison, or returns
 * `undefined` when the line isn't only comparisons.
 */
const comparisonChecks = (text: string): string[] | undefined => {
  const { program, errors } = parseSync('comparison.ts', text);
  const pairs = program.body.map((statement) =>
    statement.type === 'ExpressionStatement' &&
    statement.expression.type === 'BinaryExpression' &&
    statement.expression.operator === '==='
      ? statement.expression
      : undefined,
  );
  if (errors.length > 0 || pairs.length === 0 || pairs.includes(undefined)) return undefined;
  return pairs.map((pair) =>
    check(
      text.slice(pair?.left.start, pair?.left.end),
      text.slice(pair?.right.start, pair?.right.end),
    ),
  );
};

/**
 * Turns an example into the body of an async function that receives `__modules` (import specifier to
 * module namespace) and `__check({ actual, expected, documented })`. Imports become reads from
 * `__modules`, and each documented value becomes a `__check` call:
 *
 * - `console.log(expression); // value` checks `expression` against `value`, and so do
 *   `expression; // value` and `const name = expression; // value` (checking `name`); the value
 *   comment may also sit alone on the line right after the statement;
 * - a top-level comment line `// a === b`, or several such comparisons separated by `;`, checks each
 *   `a` against its `b`.
 *
 * Only top-level code is checked, so each check runs exactly once: a value or comparison comment inside
 * a block, a loop, a `try` or a function is rejected.
 *
 * An example that shows an error ends with a top-level `throw`: the error is constructed but not thrown.
 * Comments that document a type, such as `// x satisfies bigint`, on their own line or after a statement,
 * and prose are left to the reader: no check reads them. Any other comment that starts with a value or holds `===`, and a logged value that
 * isn't an expression, make `compileExample` throw a `SyntaxError`, wherever the comment sits, so
 * every documented value is checked.
 *
 * @throws {SyntaxError} listing every documented value that can't be checked.
 */
export const compileExample = (rawCode: string): CompiledExample => {
  const code = rawCode.replaceAll('\r\n', '\n');
  const { program, comments } = parseSync('example.ts', code);
  const edits: Edit[] = [];
  const consumed = new Set<number>();
  const problems: string[] = [];
  let checks = 0;
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      edits.push({
        start: statement.start,
        end: statement.end,
        text: statement.importKind === 'type' ? '' : importBinding(statement),
      });
      continue;
    }
    if (statement.type === 'ThrowStatement') {
      const { argument } = statement;
      edits.push({
        start: statement.start,
        end: statement.end,
        text: `void (${code.slice(argument.start, argument.end)});`,
      });
      continue;
    }
    const documented = documentedExpression(code, statement);
    const comment =
      documented &&
      comments.find(
        (candidate) =>
          candidate.type === 'Line' &&
          candidate.start >= statement.end &&
          /^[ \t]*\n?[ \t]*$/.test(code.slice(statement.end, candidate.start)),
      );
    if (!(documented && comment)) continue;
    const value = comment.value.trim();
    const sameLine = !code.slice(statement.end, comment.start).includes('\n');
    // A type comment is a reader hint, wherever it sits; no check reads it.
    if (parseExpression(value)?.type === 'TSSatisfiesExpression') continue;
    if (
      documented.logged &&
      !sameLine &&
      !isValue(value) &&
      comparisonChecks(value) === undefined &&
      isLabeledValue(value)
    ) {
      consumed.add(comment.start);
      problems.push(
        `Documented output on the line after a console.log isn't checked: ${value}. Drop the label so the comment is a bare value, and log one explicit expression with no spread, such as \`console.log(x)\`.`,
      );
      continue;
    }
    if (!((documented.logged && sameLine) || isValue(value))) continue;
    consumed.add(comment.start);
    if (documented.actual === undefined) {
      problems.push(
        `Documented output of a console.log that doesn't log exactly one value isn't checked: ${value}. Log one explicit expression with no spread per line, such as \`console.log(x)\`.`,
      );
      continue;
    }
    if (!isValue(value)) {
      problems.push(`Documented value isn't a value: ${value}`);
      continue;
    }
    checks++;
    edits.push({
      start: statement.start,
      end: comment.end,
      text: documented.kept + check(documented.actual, value),
    });
  }
  const statementSpans = [...edits, ...program.body];
  for (const comment of comments) {
    if (comment.type !== 'Line' || consumed.has(comment.start)) continue;
    const text = comment.value.trim();
    const inStatement = statementSpans.some(
      (span) => comment.start >= span.start && comment.end <= span.end,
    );
    const ownLine =
      code.slice(code.lastIndexOf('\n', comment.start) + 1, comment.start).trim() === '';
    // A type comment is a reader hint, even when its type holds `===`; no check reads it.
    if (parseExpression(text)?.type === 'TSSatisfiesExpression') continue;
    if (ownLine && text.includes('===') && !inStatement) {
      const compiled = comparisonChecks(text);
      if (compiled === undefined)
        problems.push(`Documented value isn't a list of comparisons: ${text}`);
      else {
        checks += compiled.length;
        edits.push({
          start: comment.start,
          end: comment.end,
          text: compiled.join(' '),
        });
      }
    } else if (text.includes('===') || isValue(text) || LEADING_VALUE.test(text))
      problems.push(
        inStatement
          ? `Documented value inside a statement isn't checked: ${text}. Move it to the top level, after the statement.`
          : `Documented value isn't checked: ${text}. Write \`console.log(x); // value\` or \`// x === value\`.`,
      );
  }
  if (problems.length > 0) throw new SyntaxError(problems.join('\n'));
  let body = code;
  for (const edit of edits.toSorted((a, b) => b.start - a.start))
    body = body.slice(0, edit.start) + edit.text + body.slice(edit.end);
  return { body: `"use strict";\n${stripTypeScriptTypes(body)}`, checks };
};
