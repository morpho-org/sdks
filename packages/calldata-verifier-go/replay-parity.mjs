import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { isDeepStrictEqual } from "node:util";

// Replays the committed fixtures against the TypeScript verifier built from this checkout: the
// `lib/` outputs of @morpho-org/calldata-verifier and of the workspace packages it imports, resolved
// through their publishConfig exports as the published packages would be. Build those packages first.
const root = new URL("../../", import.meta.url);
const workspace = {
  "@morpho-org/blue-sdk": "packages/blue-sdk",
  "@morpho-org/blue-sdk-viem": "packages/blue-sdk-viem",
  "@morpho-org/calldata-verifier": "packages/calldata-verifier",
  "@morpho-org/midnight-sdk": "packages/midnight-sdk",
  "@morpho-org/morpho-sdk": "packages/morpho-sdk",
  "@morpho-org/morpho-ts": "packages/morpho-ts",
};
const manifest = (name) => JSON.parse(readFileSync(new URL(`${workspace[name]}/package.json`, root), "utf8"));

function exportTarget(exports, subpath, condition) {
  const pick = (value) => (typeof value === "string" ? value : value?.[condition]);
  if (subpath in exports) return pick(exports[subpath]);
  for (const [key, value] of Object.entries(exports)) {
    const [prefix, suffix, ...rest] = key.split("*");
    if (suffix === undefined || rest.length > 0) continue;
    if (subpath.length > prefix.length + suffix.length && subpath.startsWith(prefix) && subpath.endsWith(suffix)) {
      return pick(value)?.replace("*", subpath.slice(prefix.length, subpath.length - suffix.length));
    }
  }
  return undefined;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const match = /^(@morpho-org\/[^/]+)(\/.+)?$/.exec(specifier);
    if (!match) return nextResolve(specifier, context);
    if (!(match[1] in workspace)) throw new Error(`${match[1]} is not a workspace package the replay builds`);
    const condition = context.conditions.includes("require") ? "require" : "import";
    const target = exportTarget(manifest(match[1]).publishConfig.exports, `.${match[2] ?? ""}`, condition);
    if (target === undefined) throw new Error(`${specifier} is not exported for ${condition}`);
    return { url: new URL(target, new URL(`${workspace[match[1]]}/`, root)).href, shortCircuit: true };
  },
});

const require = createRequire(import.meta.url);
const testdata = new URL("testdata/", import.meta.url);
const readText = (name) => readFileSync(new URL(name, testdata), "utf8");
const read = (name) => JSON.parse(readText(name));
const families = readdirSync(testdata).flatMap((name) => /^ts-parity-(.+)\.json$/.exec(name)?.[1] ?? []).sort();
// How many cases generate-parity.py says it captured from each TypeScript test.
const inventory = Object.fromEntries(
  [...readText("ts-parity.md").matchAll(/^\| `([^`]+)` \| .* \| Ported: `[^`]+` \((\d+)\) \|$/gm)]
    .map(([, test, count]) => [test, Number(count)]),
);
const staticFamilies = ["vault", "blue", "midnight", "midnight-offers"];
const intentJSONVectors = read("intent-json-vectors.json");
const defaultJWKS = read("action-proof-jwks.json");
const proofVectors = read("action-proof-vectors.json").proof_vectors;
const vaultIntent = {
  action: "vault_v2.deposit",
  chain_id: 8453,
  account: "0x545b6Cc751F0C47C202694cf835db2E3C071400A",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  vault: "0xbeef0e0834849aCC03f0089F01f4F1Eeb06873C9",
  amount: { unit: "assets", value: "1000000" },
  funding: { type: "erc20" },
  slippage_bps: 50,
  max_fee_bps: 0,
};

function normalize(value) {
  if (typeof value === "bigint" || typeof value === "number") return String(value);
  if (typeof value === "string" && value.startsWith("0x")) return value.toLowerCase();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.toLowerCase(), normalize(item)]));
  }
  return value;
}

function callSummary({ call, functionName, args = [], calls = [] }) {
  return { call, functionName, args: normalize(args), calls: calls.map(callSummary) };
}

function base64(value) {
  return typeof value === "string" ? Uint8Array.from(Buffer.from(value, "base64")) : value;
}

function errorSummary(error) {
  return { type: error.constructor.name, field: error.field, ...(error.callId === undefined ? {} : { callID: error.callId }) };
}

function parityCase(raw, strings) {
  const entry = JSON.parse(JSON.stringify(raw), (_, value) => {
    const match = typeof value === "string" && /^\$p(\d+)$/.exec(value);
    if (!match) return value;
    assert.ok(Number(match[1]) < strings.length, "invalid pooled string index");
    return strings[Number(match[1])];
  });
  if (entry.proof != null) {
    for (const side of ["request", "response"]) {
      entry.proof[side].body = base64(entry.proof[side].body);
    }
    if (typeof entry.proof.now === "string") entry.proof.now = Number(entry.proof.now);
  }
  return entry;
}

function sharedProof({ now, jwks, request, response }) {
  const headers = Object.fromEntries(Object.entries(response.headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    header: headers["morpho-action-proof"],
    jwks: jwks ?? defaultJWKS,
    now,
    request: {
      method: request.method,
      path: request.path,
      contentType: request.content_type,
      body: base64(request.body_base64),
    },
    response: {
      status: response.status,
      contentType: headers["content-type"],
      requestId: headers["x-request-id"],
      body: base64(response.body_base64),
    },
  };
}

function replay(label, verifier, registry) {
  const verify = verifier.verifyCalldata;
  assert.equal(typeof verify, "function");
  let staticCount = 0;
  let mismatches = 0;
  function check(matches, file, index) {
    if (matches) return;
    mismatches++;
    console.error(`${label}: mismatch in ${file}, case ${index + 1}`);
  }
  // morpho-ts has no way to undo a registration, so every case on the shipped registry runs
  // first, untouched, the shared vectors included; then each parity case registers only the
  // bundle overrides its spec registered.
  const parityCases = families.flatMap((family) => {
    const { cases, strings } = read(`ts-parity-${family}.json`);
    assert.ok(cases.length > 0);
    return cases.map((raw, index) => ({ family, index, ...parityCase(raw, strings) }));
  });
  const parityCount = parityCases.length;
  const captured = {};
  for (const { name } of parityCases) {
    const test = name.replace(/\/\d+$/, "");
    captured[test] = (captured[test] ?? 0) + 1;
  }
  for (const test of Object.keys({ ...inventory, ...captured })) {
    if (captured[test] === inventory[test]) continue;
    mismatches++;
    console.error(`${label}: ${captured[test] ?? 0} cases replayed for ${test}, ${inventory[test] ?? 0} listed in ts-parity.md`);
  }
  function replayParity(cases) {
    for (const { family, index, intent, calls, proof, decoded, error: expected, hasCause, registry: deployment } of cases) {
      if (deployment) {
        registry.registerCustomAddresses({ addresses: { [intent.chain_id]: { bundles: deployment } } });
      }
      let matches;
      try {
        matches = isDeepStrictEqual(verify(intent, calls, proof == null ? undefined : { proof }).map(callSummary), decoded);
      } catch (error) {
        matches = isDeepStrictEqual(errorSummary(error), expected) && (!hasCause || error.cause !== undefined);
      }
      check(matches, `ts-parity-${family}.json`, index);
    }
  }
  replayParity(parityCases.filter(({ registry: deployment }) => deployment === undefined));
  for (const family of staticFamilies) {
    const vectors = Object.values(read(`${family}-vectors.json`).cases);
    assert.ok(vectors.length > 0);
    staticCount += vectors.length;
    for (const [index, { intent, calls }] of vectors.entries()) {
      let matches;
      try {
        const decoded = verify(intent, calls);
        matches = isDeepStrictEqual(decoded.map(({ call }) => call), calls) &&
          decoded.every(({ functionName, args }) =>
            typeof functionName === "string" && functionName.length > 0 &&
            (family !== "vault" || (Array.isArray(args) && args.length > 0)));
        if (matches && intent.action === "midnight.cancel_offers" &&
            (intent.groups.length > 1 || decoded[0]?.functionName === "multicall")) {
          matches = decoded[0]?.calls?.length === intent.groups.length;
        }
      } catch {
        matches = false;
      }
      check(matches, `${family}-vectors.json`, index);
    }
  }
  for (const [index, vector] of intentJSONVectors.entries()) {
    const { intent, calls } = read(`${vector.family}-vectors.json`).cases[vector.base];
    for (const [key, renamed] of Object.entries(vector.rename ?? {})) {
      intent[renamed] = intent[key];
      delete intent[key];
    }
    Object.assign(intent, vector.set);
    let matches;
    try {
      const decoded = verify(intent, calls);
      matches = vector.error === undefined && isDeepStrictEqual(decoded.map(({ call }) => call), calls);
    } catch (error) {
      matches = isDeepStrictEqual(errorSummary(error), vector.error);
    }
    check(matches, "intent-json-vectors.json", index);
  }
  assert.ok(proofVectors.length > 0);
  for (const [index, vector] of proofVectors.entries()) {
    const proof = sharedProof(vector);
    const { accepted, execute_calls: execute } = vector.expected;
    const calls = accepted ? JSON.parse(Buffer.from(proof.response.body).toString("utf8")).data?.calls ?? [] : [];
    let matches;
    try {
      const result = verify(vaultIntent, calls, { proof });
      matches = execute && isDeepStrictEqual(result.map(({ call }) => call), calls);
    } catch (error) {
      matches = !execute && error.constructor.name === "CalldataProofError" &&
        (accepted ? error.field === "proof.decision" && error.callId === undefined
                  : !["proof.calls", "proof.decision"].includes(error.field));
    }
    check(matches, "action-proof-vectors.json", index);
  }
  replayParity(parityCases.filter(({ registry: deployment }) => deployment !== undefined));
  console.log(`${label}: ${parityCount} parity, ${staticCount} shared static, ${proofVectors.length} shared proof, ${intentJSONVectors.length} shared intent JSON; ${mismatches} mismatches`);
  return mismatches;
}

const verifier = "@morpho-org/calldata-verifier";
console.log(`Workspace build of ${verifier}@${manifest(verifier).version}`);
const registry = "@morpho-org/morpho-ts";
const esm = replay("ESM", await import(verifier), await import(registry));
const cjs = replay("CJS", require(verifier), require(registry));
if (esm + cjs !== 0) process.exitCode = 1;
