import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { appendFileSync, globSync } from "node:fs";
import { join } from "node:path";

const { PARITY_SDK_CHECKOUT: root, PARITY_CAPTURE: capture, PARITY_UNSERIALIZABLE: unserializable } = process.env;
if (!root || !capture || !unserializable) throw new Error("Run generate-parity.py to capture verifier cases");
// [file, title] of the JS-only tests whose verifier inputs can't be serialized, from generate-parity.py.
const skipped = JSON.parse(unserializable);
const parsers = globSync("node_modules/.bun/@babel+parser@*/node_modules/@babel/parser", { cwd: root });
if (parsers.length !== 1) throw new Error("Expected one Babel parser in the pinned lockfile install");
const { parse } = createRequire(join(root, "package.json"))(join(root, parsers[0]));

function bindingNames(pattern, names = []) {
  if (pattern == null) return names;
  if (pattern.type === "Identifier") names.push(pattern.name);
  else if (pattern.type === "ObjectPattern") pattern.properties.forEach(p => bindingNames(p.type === "RestElement" ? p.argument : p.value, names));
  else if (pattern.type === "ArrayPattern") pattern.elements.forEach(e => bindingNames(e, names));
  else if (pattern.type === "RestElement") bindingNames(pattern.argument, names);
  else if (pattern.type === "AssignmentPattern") bindingNames(pattern.left, names);
  return names;
}

const isSuite = node => node?.type === "Identifier" && ["it", "test", "describe"].includes(node.name);

// A Vitest declaration: `it(...)`, `test(...)`, `describe(...)` or a table form such as `it.each(...)(...)`.
function isDeclarationCall(node) {
  const c = node?.type === "CallExpression" ? node.callee : undefined;
  return isSuite(c) || (c?.type === "CallExpression" && c.callee.type === "MemberExpression" && isSuite(c.callee.object));
}

// Extends a scope with the statements of a module or describe body: each declared name maps to its
// statement and the bindings visible where it is declared, and statements that declare nothing (vi.mock, hooks, other expressions) apply to every
// declaration in the scope. Imports are excluded, since the source package itself covers them.
function extendScope(statements, outer = { bindings: new Map(), fixed: [] }) {
  const scope = { bindings: new Map(outer.bindings), fixed: [...outer.fixed] };
  const nameless = [];
  for (const item of statements) {
    if (item.type === "ImportDeclaration") continue;
    const statement = item.type === "ExportNamedDeclaration" || item.type === "ExportDefaultDeclaration" ? item.declaration ?? item : item;
    if (statement.type === "VariableDeclaration") {
      for (const d of statement.declarations) for (const name of bindingNames(d.id)) scope.bindings.set(name, { statement, bindings: scope.bindings });
    } else if (["FunctionDeclaration", "ClassDeclaration", "TSTypeAliasDeclaration", "TSInterfaceDeclaration", "TSEnumDeclaration"].includes(statement.type) && statement.id) {
      scope.bindings.set(statement.id.name, { statement, bindings: scope.bindings });
    } else if (!(statement.type === "ExpressionStatement" && isDeclarationCall(statement.expression))) {
      nameless.push(statement);
    }
  }
  // A statement that declares nothing resolves its names where it stands, so a later inner
  // declaration that shadows one of them can't redirect the hash.
  return withFixed(scope, nameless, nameless);
}

// Adds nodes to the scope's fixed set with the statements their names resolve to, transitively.
// The roots resolve in this scope and each statement reached resolves in the scope that declares
// it, so a suite's own declaration can't shadow a name a module-level helper reads. Fixed nodes
// count for every declaration in the scope and below it.
function withFixed(scope, nodes, roots) {
  const seen = new Set(scope.fixed);
  for (const node of nodes) seen.add(node);
  const pending = roots.flatMap(node => [...identifiers(node)].map(name => [name, scope.bindings]));
  while (pending.length > 0) {
    const [name, bindings] = pending.pop();
    const entry = bindings.get(name);
    if (entry == null || seen.has(entry.statement)) continue;
    seen.add(entry.statement);
    pending.push(...[...identifiers(entry.statement)].map(next => [next, entry.bindings]));
  }
  return { ...scope, fixed: [...seen] };
}

function identifiers(node, names = new Set()) {
  if (node == null || typeof node !== "object") return names;
  if (Array.isArray(node)) { node.forEach(child => identifiers(child, names)); return names; }
  if (node.type === "Identifier") names.add(node.name);
  for (const [key, child] of Object.entries(node)) if (key !== "loc" && key !== "extra") identifiers(child, names);
  return names;
}

// Hashes a declaration (title, table, options and callback), every statement of its scope that
// declares nothing, and, transitively, every statement of the module or an enclosing describe body
// that declares a name any of them references. It hashes each statement's token source, so
// whitespace and comments between tokens don't count, while literals and templates stay exact.
function declarationHash(source, tokens, n, scope) {
  const text = node => {
    let low = 0, high = tokens.length;
    while (low < high) { const mid = (low + high) >> 1; if (tokens[mid].start < node.start) low = mid + 1; else high = mid; }
    const out = [];
    for (let i = low; i < tokens.length && tokens[i].end <= node.end; i++) out.push(source.slice(tokens[i].start, tokens[i].end));
    return out;
  };
  const { fixed } = withFixed(scope, [], [n]);
  const parts = [text(n), ...fixed.sort((a, b) => a.start - b.start).map(text)];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 12);
}

// The wrapper only sees verifyCalldata imported by name into a test file, so a call made through
// a test helper, or through a namespace or default import, would never reach the fixtures.
const verifierModule = /^(@morpho-org\/calldata-verifier|(\.\.?\/)+(verifyCalldata|index)(\.[cm]?[jt]s)?)$/;
function rejectIndirectVerifier(ast, id, helper) {
  for (const n of ast.body) {
    if (!["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].includes(n.type) || n.source == null) continue;
    const named = (n.specifiers ?? []).some(spec => (spec.imported ?? spec.local)?.name === "verifyCalldata");
    const whole = n.type === "ExportAllDeclaration" ||
      (n.specifiers ?? []).some(spec => ["ImportNamespaceSpecifier", "ImportDefaultSpecifier", "ExportNamespaceSpecifier"].includes(spec.type));
    if ((helper && named) || (whole && verifierModule.test(n.source.value))) {
      throw Error(`${id}:${n.loc.start.line} reaches verifyCalldata ${helper ? "from a test helper" : "through a namespace or default import"}, ` +
        "which the parity capture can't record. Import verifyCalldata by name in the test file and call it there.");
    }
  }
  // Dynamic loads (import(), require, vi.importActual) bypass the wrapper the same way.
  (function walk(n) {
    if (n == null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    const callee = n.type === "CallExpression" ? n.callee : undefined;
    const dynamic = n.type === "ImportExpression" || callee?.type === "Import" ||
      (callee?.type === "Identifier" && callee.name === "require") ||
      (callee?.type === "MemberExpression" && ["importActual", "importMock"].includes(callee.property?.name));
    const specifier = n.type === "ImportExpression" ? n.source : n.arguments?.[0];
    if (dynamic && (specifier?.type !== "StringLiteral" || verifierModule.test(specifier.value))) {
      throw Error(`${id}:${n.loc.start.line} loads ${specifier?.type === "StringLiteral" ? "verifyCalldata's module" : "a computed module"} ` +
        "dynamically, which the parity capture can't record. Import verifyCalldata by name in the test file and call it there.");
    }
    for (const [key, child] of Object.entries(n)) if (key !== "loc" && key !== "extra") walk(child);
  })(ast.body);
}

function instrument(source, id) {
  if (/\/calldata-verifier\/src\/test\/.+\.[cm]?[jt]s$/.test(id) && !id.endsWith(".test.ts")) {
    rejectIndirectVerifier(parse(source, { sourceType: "module", plugins: ["typescript"] }).program, id, true);
    return;
  }
  if (!/\/calldata-verifier\/src\/.+\.test\.ts$/.test(id)) return;
  if (!/\/calldata-verifier\/src\/[^/]+\.test\.ts$/.test(id)) throw Error("Unhandled nested test file " + id);
  const file = id.split("/").at(-1);
  const parsed = parse(source, { sourceType: "module", plugins: ["typescript"], tokens: true });
  const ast = parsed.program;
  rejectIndirectVerifier(ast, id, false);
  const tokens = parsed.tokens.filter(t => !["CommentLine", "CommentBlock"].includes(t.type) && t.type?.label !== "eof");
  const edits = [];
  const declarations = [];
  let hasVerifier = false;
  let hasRegister = false;
  function walk(n, scope) {
    if (n == null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(child => walk(child, scope));
    if (n.type === "ImportDeclaration") {
      if (n.source.value === "vitest") {
        for (const spec of n.specifiers) {
          const renamed = spec.type !== "ImportSpecifier" || spec.imported.name !== spec.local.name;
          if (renamed && (spec.type !== "ImportSpecifier" || ["it", "test", "describe"].includes(spec.imported.name))) {
            throw Error("Unhandled Vitest import " + id + ":" + spec.loc.start.line);
          }
        }
      }
      for (const spec of n.specifiers) {
        if (spec.imported?.name === "verifyCalldata") {
          hasVerifier = true;
          edits.push([spec.start, spec.end, "verifyCalldata as __realVerify"]);
        }
        if (spec.imported?.name === "registerCustomAddresses") {
          if (n.source.value !== "@morpho-org/morpho-ts" || spec.local.name !== spec.imported.name) {
            throw Error("Unhandled registerCustomAddresses import " + id);
          }
          hasRegister = true;
          edits.push([spec.start, spec.end, "registerCustomAddresses as __realRegister"]);
        }
      }
    }
    // Every Vitest declaration must be one the inventory can account for: fail on any other form.
    const where = () => id + ":" + n.loc.start.line;
    const suite = isSuite;
    if (n.type === "MemberExpression" && (suite(n.object) || (n.object.type === "MemberExpression" && suite(n.object.object)))) {
      const allowed = suite(n.object) && !n.computed &&
        (n.property.name === "each" || (n.property.name === "prop" && n.object.name !== "describe"));
      if (!allowed) throw Error("Unhandled test declaration " + where());
    }
    if (n.type === "TaggedTemplateExpression" && n.tag.type === "MemberExpression" && suite(n.tag.object)) {
      throw Error("Unhandled tagged-template test table " + where());
    }
    const c = n.type === "CallExpression" ? n.callee : undefined;
    const table = c?.type === "CallExpression" && c.callee.type === "MemberExpression" && suite(c.callee.object) ? c.callee : undefined;
    if (suite(c) || table) {
      const name = suite(c) ? c.name : table.object.name;
      if (n.arguments[0]?.type !== "StringLiteral") throw Error("Unhandled test title " + where());
      if (name !== "describe") {
        const callback = n.arguments[1];
        if (callback?.type !== "ArrowFunctionExpression") throw Error("Unhandled test callback " + where());
        const title = n.arguments[0].value;
        const skip = skipped.some(([f, t]) => f === file && t === title);
        edits.push([callback.start, callback.start, "__auditLabel(" + n.loc.start.line + ", " + skip + ", "], [callback.end, callback.end, ")"]);
        declarations.push({ line: n.loc.start.line, title, hash: declarationHash(source, tokens, n, scope) });
        if (table?.property.name === "prop") {
          const options = c.arguments[1];
          if (options?.type !== "ObjectExpression") throw Error("Expected explicit property options " + id);
          edits.push([options.end - 1, options.end - 1, ", seed: 1"]);
        }
      }
    }
    const isDescribe = (suite(c) && c.name === "describe") || table?.object.name === "describe";
    const body = isDescribe ? n.arguments[1]?.body?.body : undefined;
    if (isDescribe && table && !Array.isArray(body)) throw Error("Unhandled describe table callback " + where());
    // A describe.each body runs once per table row: its table, title and callback parameters
    // count for every declaration inside it. The table, title and parameter defaults resolve
    // outside the body.
    const outer = Array.isArray(body) && table
      ? withFixed(scope, [c, n.arguments[0], ...n.arguments[1].params], [c, n.arguments[0], ...n.arguments[1].params])
      : scope;
    const inner = Array.isArray(body) ? extendScope(body, outer) : scope;
    for (const [key, child] of Object.entries(n)) if (key !== "loc" && key !== "extra") walk(child, inner);
  }
  walk(ast.body, extendScope(ast.body));
  for (const [f, title] of skipped) {
    if (f === file && !declarations.some(d => d.title === title)) {
      throw Error(`${file} has no test titled ${JSON.stringify(title)}, which generate-parity.py lists in ` +
        "`unserializable`. If the test was renamed, update the title (and the hash) of its `js_only` entry.");
    }
  }
  appendFileSync(capture, JSON.stringify({ declarations, file: id.split("/").at(-1) }) + "\n");
  if (!hasVerifier) return;
  for (const [start,end,replacement] of edits.sort((a,b) => b[0]-a[0])) source = source.slice(0,start)+replacement+source.slice(end);
  if (id.endsWith("/actionProof.test.ts")) {
    const cryptoImport = "import { createHash, generateKeyPairSync, sign } from 'node:crypto';";
    if (!source.includes(cryptoImport)) throw new Error("Review the proof fixture signing adapter");
    source = source.replace(cryptoImport, `
import { createHash } from "node:crypto";
import { ml_dsa65 as __parityMlDsa65 } from "@noble/post-quantum/ml-dsa.js";
let __parityKeyNumber = 0;
function generateKeyPairSync(type) {
  if (type !== "ml-dsa-65") throw new Error("Expected an ML-DSA-65 test key");
  // These keys are public test fixtures. Never use them outside this capture.
  const seed = createHash("sha256").update("calldata parity ML-DSA-65 test key:" + ++__parityKeyNumber).digest();
  const { publicKey, secretKey } = __parityMlDsa65.keygen(seed);
  return {
    privateKey: { secretKey },
    // Same members, in the same order, as Node.js's AKP public JWK export.
    publicKey: { export: ({ format }) => {
      if (format !== "jwk") throw new Error("Expected a JWK export");
      return { kty: "AKP", alg: "ML-DSA-65", pub: Buffer.from(publicKey).toString("base64url") };
    } },
  };
}
function sign(algorithm, message, key) {
  if (algorithm !== null || !key?.secretKey) throw new Error("Expected an ML-DSA-65 test signature");
  return Buffer.from(__parityMlDsa65.sign(message, key.secretKey, { extraEntropy: false }));
}
`);
  }
  return source + `
import { appendFileSync as __appendAudit } from "node:fs";
${hasRegister ? `import { shippedAddressesRegistry as __shipped } from "@morpho-org/morpho-ts";
// Records only the bundle addresses this spec registers over the shipped registry, so the
// replay registers no default address. var: top-level registrations run before this line.
var __overrides;
function registerCustomAddresses(options) {
  __overrides ??= {};
  for (const [chain, entry] of Object.entries(options?.addresses ?? {})) {
    for (const [key, value] of Object.entries(entry)) {
      if (key === "bundles") continue;
      if (String(value).toLowerCase() !== String(__shipped[chain]?.[key]).toLowerCase()) {
        throw new Error("Unhandled non-bundle override " + key);
      }
    }
    for (const [role, address] of Object.entries(entry.bundles ?? {})) {
      if (address.toLowerCase() === __shipped[chain]?.bundles?.[role]?.toLowerCase()) continue;
      (__overrides[chain] ??= {})[role] = address;
    }
  }
  if (options?.deployments || options?.unwrappedTokens) throw new Error("Unhandled registry option");
  return __realRegister(options);
}` : ""}
let __auditLine = 0;
let __auditSkip = false;
function __auditLabel(line, skip, f) {
  return (...a) => { __auditLine = line; __auditSkip = skip; return f(...a); };
}
function verifyCalldata(...a) {
  let out, error;
  try { out = __realVerify(...a); return out; }
  catch (e) { error = { type: e.constructor.name, field: e.field, callID: e.callId }; throw e; }
  finally {
    // Do not serialize the inputs of JS-only tests generate-parity.py marks unserializable.
    if (!__auditSkip) {
      if (!__auditLine) throw new Error("Unlabelled verifier call");
      const item = { file: ${JSON.stringify(file)}, line: __auditLine, input: a, out, error };
      ${hasRegister ? `const overrides = __overrides?.[a[0]?.chain_id];
      if (overrides) item.registry = { ...overrides };` : ""}
      __appendAudit(${JSON.stringify(capture)}, JSON.stringify(item, (_k, value) =>
        typeof value === "bigint" ? { $bigint: value.toString() } :
        value instanceof Uint8Array ? { $bytes: Array.from(value) } :
        typeof value === "number" && !Number.isFinite(value) ? { $number: String(value) } :
        value) + "\\n");
    }
  }
}
`;
}

export default {
  root,
  plugins: [{name: "capture-calldata-audit", enforce:"pre", transform:instrument}],
  test: {include: ["packages/calldata-verifier/src/**/*.test.ts"], environment:"node", maxWorkers:1},
};
