import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";

interface AstNode {
  readonly type: string;
  readonly start: number;
  readonly [key: string]: unknown;
}

/** A `@param` tag whose name matches no parameter of the function it documents. */
export interface ParamNameMismatch {
  readonly line: number;
  readonly name: string;
  readonly tag: string;
  readonly params: readonly string[];
}

const isNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value != null &&
  typeof (value as { type?: unknown }).type === "string";

const FUNCTION_WRAPPERS = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "TSNonNullExpression",
  "TSParenthesizedType",
]);

/** Wrappers whose type, not their expression, is what callers see. `satisfies` keeps the inferred type. */
const TYPE_WRAPPERS = new Set([
  "TSAsExpression",
  "TSTypeAssertion",
  "TSParenthesizedType",
]);

const unwrap = (node: unknown): unknown => {
  let current = node;
  while (isNode(current) && FUNCTION_WRAPPERS.has(current.type))
    current = TYPE_WRAPPERS.has(current.type)
      ? current.typeAnnotation
      : current.expression;
  return current;
};

type Aliases = ReadonlyMap<string, unknown>;

/**
 * Returns the parameters of a function or callable type, or `undefined` when the node isn't callable or
 * is a type reference this file doesn't declare once, such as an imported alias.
 */
const functionParams = (
  node: unknown,
  aliases: Aliases,
): unknown[] | undefined => {
  const target = unwrap(node);
  if (!isNode(target)) return undefined;
  switch (target.type) {
    case "ArrowFunctionExpression":
    case "FunctionExpression":
    case "FunctionDeclaration":
    case "TSDeclareFunction":
    case "TSEmptyBodyFunctionExpression":
    case "TSFunctionType":
    case "TSMethodSignature":
    case "TSCallSignatureDeclaration":
    case "TSConstructSignatureDeclaration":
      return target.params as unknown[];
    case "TSTypeLiteral": {
      const signatures = (target.members as AstNode[]).filter(
        (member) => member.type === "TSCallSignatureDeclaration",
      );
      if (signatures.length === 0) return undefined;
      return signatures.flatMap((member) => member.params as unknown[]);
    }
    case "TSTypeReference": {
      const name = isNode(target.typeName) ? target.typeName.name : undefined;
      if (typeof name !== "string" || !aliases.has(name)) return undefined;
      const rest = new Map(aliases);
      rest.delete(name);
      return functionParams(aliases.get(name), rest);
    }
    default:
      return undefined;
  }
};

/** Returns the parameter's name, or `undefined` for a destructured parameter, which JSDoc may name freely. */
const paramName = (param: unknown): string | undefined => {
  if (!isNode(param)) return undefined;
  switch (param.type) {
    case "Identifier":
      return param.name as string;
    case "AssignmentPattern":
      return paramName(param.left);
    case "RestElement":
      return paramName(param.argument);
    case "TSParameterProperty":
      return paramName(param.parameter);
    default:
      return undefined;
  }
};

const declaredType = (node: AstNode): unknown =>
  isNode(node.typeAnnotation) ? node.typeAnnotation.typeAnnotation : undefined;

/** Returns the function a declaration or class member defines, with a label for reports. */
const documentedFunction = (
  node: AstNode,
  aliases: Aliases,
): { name: string; params: unknown[] } | undefined => {
  const declaredOrInitializer = (annotated: AstNode, initializer: unknown) =>
    functionParams(declaredType(annotated) ?? initializer, aliases);
  const key = isNode(node.key) ? (node.key.name ?? node.key.value) : undefined;
  switch (node.type) {
    case "FunctionDeclaration":
    case "TSDeclareFunction": {
      const params = functionParams(node, aliases);
      const id = isNode(node.id) ? (node.id.name as string) : "default";
      return params && { name: id, params };
    }
    case "VariableDeclaration": {
      const [declarator] = node.declarations as AstNode[];
      if (!declarator || !isNode(declarator.id)) return undefined;
      const params = declaredOrInitializer(declarator.id, declarator.init);
      return params && { name: declarator.id.name as string, params };
    }
    case "MethodDefinition":
    case "TSAbstractMethodDefinition": {
      const params = functionParams(node.value, aliases);
      return params && { name: String(key ?? "method"), params };
    }
    case "TSMethodSignature": {
      const params = functionParams(node, aliases);
      return params && { name: String(key ?? "method"), params };
    }
    case "ClassDeclaration":
    case "ClassExpression": {
      const constructors = isNode(node.body)
        ? (node.body.body as AstNode[]).filter(
            (member) =>
              member.type === "MethodDefinition" &&
              member.kind === "constructor",
          )
        : [];
      if (constructors.length === 0) return undefined;
      const overloads = constructors.filter(
        (member) => isNode(member.value) && member.value.body == null,
      );
      const id = isNode(node.id) ? (node.id.name as string) : "class";
      return {
        name: id,
        params: (overloads.length > 0 ? overloads : constructors).flatMap(
          (member) => functionParams(member.value, aliases) ?? [],
        ),
      };
    }
    case "Property": {
      const params = functionParams(node.value, aliases);
      return params && { name: String(key ?? "property"), params };
    }
    case "PropertyDefinition":
    case "TSPropertySignature": {
      const params = declaredOrInitializer(node, node.value);
      return params && { name: String(key ?? "property"), params };
    }
    default:
      return undefined;
  }
};

/**
 * Maps each type alias and interface declared once, at the file's top level, to the type it names, so
 * callable aliases resolve. A top-level declaration is in scope everywhere in the file, so only another
 * binding of the same name can hide it: a name with any other binding in the file (a nested alias or
 * interface, an import, an `import =` alias or a type parameter) is left out, and declarations typed with
 * it are skipped rather than checked against the wrong scope. An interface that extends another type maps
 * to no type, because its inherited call signatures aren't read.
 */
const collectAliases = (body: readonly unknown[]): Aliases => {
  const topLevel = new Set(
    body
      .filter(isNode)
      .map((statement) =>
        statement.type.startsWith("Export") && isNode(statement.declaration)
          ? statement.declaration
          : statement,
      ),
  );
  const declarations = new Map<string, unknown[]>();
  const declare = (name: unknown, type: unknown) => {
    if (typeof name === "string")
      declarations.set(name, [...(declarations.get(name) ?? []), type]);
  };
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (!isNode(node)) return;
    const name = isNode(node.id) ? node.id.name : undefined;
    if (node.type.startsWith("Import") && isNode(node.local))
      declare(node.local.name, undefined);
    if (node.type === "TSImportEqualsDeclaration") declare(name, undefined);
    if (node.type === "TSTypeParameter")
      declare(isNode(node.name) ? node.name.name : node.name, undefined);
    const resolvable = topLevel.has(node);
    if (node.type === "TSTypeAliasDeclaration")
      declare(name, resolvable ? node.typeAnnotation : undefined);
    if (node.type === "TSInterfaceDeclaration" && isNode(node.body))
      declare(
        name,
        resolvable && !(Array.isArray(node.extends) && node.extends.length > 0)
          ? { type: "TSTypeLiteral", start: 0, members: node.body.body }
          : undefined,
      );
    for (const [key, value] of Object.entries(node))
      if (key !== "type" && typeof value === "object") walk(value);
  };
  walk(body);
  return new Map(
    [...declarations]
      .filter(([, types]) => types.length === 1)
      .map(([name, [type]]) => [name, type]),
  );
};

/** Returns the root name of each `@param` tag in a JSDoc comment body, skipping fenced example code. */
export const paramTagNames = (
  comment: string,
): { name: string; offset: number }[] => {
  const tags: { name: string; offset: number }[] = [];
  let inFence = false;
  let offset = 0;
  for (const line of comment.split("\n")) {
    const text = line.replace(/^\s*\*?\s?/, "");
    if (text.trimStart().startsWith("\u0060\u0060\u0060")) inFence = !inFence;
    const match = inFence
      ? null
      : text.match(
          /^@param\s+(?:\{(?:[^{}]|\{[^{}]*\})*\}\s*)?\[?([A-Za-z_$][\w$]*)/,
        );
    if (match?.[1]) tags.push({ name: match[1], offset });
    offset += line.length + 1;
  }
  return tags;
};

/**
 * Lists every `@param` tag in `source` whose root name matches no parameter of the function, method,
 * function-valued constant or signature that the JSDoc block documents. A destructured parameter has no
 * name, so a function with one accepts any tag name.
 */
export const findParamNameMismatches = (
  source: string,
  filePath = "source.ts",
): ParamNameMismatch[] => {
  const { program, comments, errors } = parseSync(filePath, source);
  if (errors.length > 0)
    throw new Error(
      `Cannot check JSDoc @param names in ${filePath}: ${errors[0]?.message}`,
    );
  const docByEnd = new Map(
    comments
      .filter(
        (comment) => comment.type === "Block" && comment.value.startsWith("*"),
      )
      .map((comment) => [comment.end, comment] as const),
  );
  const lineCommentByEnd = new Map(
    comments
      .filter((comment) => comment.type === "Line")
      .map((comment) => [comment.end, comment] as const),
  );
  const docBefore = (start: number) => {
    let end = start;
    for (;;) {
      while (end > 0 && /\s/.test(source[end - 1] ?? "")) end--;
      const lineComment = lineCommentByEnd.get(end);
      if (!lineComment) return docByEnd.get(end);
      end = lineComment.start;
    }
  };
  const lineOf = (offset: number) => source.slice(0, offset).split("\n").length;

  const mismatches: ParamNameMismatch[] = [];
  const aliases = collectAliases(program.body);
  const visit = (node: unknown, anchor?: number): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (!isNode(node)) return;
    if (
      node.type === "ExportNamedDeclaration" ||
      node.type === "ExportDefaultDeclaration"
    ) {
      visit(node.declaration, node.start);
      return;
    }
    const fn = documentedFunction(node, aliases);
    const doc = fn && docBefore(anchor ?? node.start);
    if (fn && doc) {
      const names = fn.params.map(paramName);
      if (!names.includes(undefined)) {
        const params = names.filter(
          (name): name is string => name !== undefined,
        );
        for (const tag of paramTagNames(doc.value))
          if (!params.includes(tag.name))
            mismatches.push({
              line: lineOf(doc.start + 2 + tag.offset),
              name: fn.name,
              tag: tag.name,
              params,
            });
      }
    }
    for (const [key, value] of Object.entries(node))
      if (key !== "type" && typeof value === "object") visit(value);
  };
  visit(program.body);
  return mismatches;
};

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") yield* sourceFiles(path);
    } else if (/(?<!\.test|\.d)\.ts$/.test(entry.name)) yield path;
  }
}

const main = (): void => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const packagesDir = join(root, "packages");
  const reports: string[] = [];
  let files = 0;
  for (const pkg of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue;
    const srcDir = join(packagesDir, pkg.name, "src");
    try {
      readdirSync(srcDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const file of sourceFiles(srcDir)) {
      files++;
      const path = relative(root, file);
      for (const m of findParamNameMismatches(
        readFileSync(file, "utf-8"),
        path,
      ))
        reports.push(
          `${path}:${m.line}: @param "${m.tag}" on ${m.name} matches no parameter (${m.params.join(", ") || "none"}).`,
        );
    }
  }
  if (reports.length > 0) {
    for (const report of reports) console.error(report);
    console.error(
      `${reports.length} JSDoc @param tags name a parameter the code doesn't have. Rename each tag to the real parameter.`,
    );
    process.exit(1);
  }
  console.log(`JSDoc @param names match their parameters in ${files} files.`);
};

if (import.meta.main) main();
