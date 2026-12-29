import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Generates every Go fixture from the TypeScript verifier and SDK sources of this repository.
// --check compares each generated file with the committed one and writes nothing.
const check = process.argv.slice(2).includes("--check");
if (process.argv.slice(2).some((arg) => arg !== "--check")) {
  throw new Error("Usage: bun packages/calldata-verifier-go/generate-snapshot.ts [--check]");
}
const root = resolve(import.meta.dir, "../..");
const sourcePackage = "@morpho-org/calldata-verifier";
const stale: string[] = [];
async function emit(name: string, content: string | Uint8Array) {
  const path = join(import.meta.dir, "testdata", name);
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  if (!check) return void (await Bun.write(path, bytes));
  if (!existsSync(path) || !Buffer.from(readFileSync(path)).equals(Buffer.from(bytes))) stale.push(name);
}

const source = (path: string) => import(pathToFileURL(join(root, path)).href);
const [registry, common, bundles, blue, midnight, { erc20Abi }] = await Promise.all([
  source("packages/morpho-ts/src/addresses.ts"),
  source("packages/morpho-ts/src/abis.ts"),
  source("packages/morpho-sdk/src/abis.ts"),
  source("packages/blue-sdk-viem/src/abis.ts"),
  source("packages/midnight-sdk/src/abis.ts"),
  source("node_modules/viem/_esm/index.js"),
]);
const deployments = Object.fromEntries(
  Object.entries(registry.addressesRegistry).map(([chain, raw]) => {
    const address = raw as (typeof registry.addressesRegistry)[number];
    return [chain, {
      blue: address.blue,
      adaptiveCurveIrm: address.adaptiveCurveIrm,
      wNative: address.wNative,
      vaultBundlesV1: address.bundles?.vaultBundlesV1,
      vaultExitBundlesV1: address.bundles?.vaultExitBundlesV1,
      blueBundlesV1: address.bundles?.blueBundlesV1,
      zeroExLeverageBundlesV1: address.bundles?.zeroExLeverageBundlesV1,
      midnight: address.midnight,
      midnightBundlesV2: address.midnightBundlesV2,
      midnightAdapterBundlesV1: address.bundles?.midnightAdapterBundlesV1,
      midnightMempool: address.midnightMempool,
      midnightAdapterRateRatifierV1: address.midnightAdapterRateRatifierV1,
      midnightAdapterFactory: address.midnightAdapterFactory,
      priceRatifierV1: address.priceRatifierV1,
      rateRatifierV1: address.rateRatifierV1,
      midnightBlueBuyCallbackFactory: address.midnightBlueBuyCallbackFactory,
      blueFallbackRolling: address.blueFallbackRolling,
    }];
  }),
);
const abis = {
  erc20: erc20Abi,
  vault: common.vaultV2Abi,
  vaultBundle: bundles.vaultBundlesV1Abi,
  vaultExit: bundles.vaultExitBundlesV1Abi,
  blue: blue.blueAbi,
  blueBundle: bundles.blueBundlesV1Abi,
  midnight: midnight.midnightAbi,
  midnightBundle: midnight.midnightBundlesV2Abi,
  midnightAdapter: common.midnightAdapterAbi,
  adapterRate: common.midnightAdapterRateRatifierV1Abi,
  midnightAdapterBundle: bundles.midnightAdapterBundlesV1Abi,
  blueFallbackRolling: midnight.blueFallbackRollingAbi,
  zeroExLeverageBundle: bundles.zeroExLeverageBundlesV1Abi,
  zeroExAllowanceHolder: bundles.zeroExAllowanceHolderAbi,
  zeroExSettler: bundles.zeroExSettlerAbi,
  zeroExSettlerBasic: bundles.zeroExSettlerBasicAbi,
  zeroExSettlerSelect: bundles.zeroExSettlerSelectAbi,
};
const snapshot = {
  source: sourcePackage,
  deployments,
  abis: Object.fromEntries(Object.entries(abis).map(([name, abi]) =>
    [name, abi.filter((item: { type: string }) => item.type === "function")],
  )),
  permitParameters: bundles.bundlesPermitParameters,
  marketParameters: [common.marketParamsAbi],
};
await emit("sdk-snapshot.json", JSON.stringify(snapshot) + "\n");

for (const [name, exported, file = name] of [["vault", "vaultCases"], ["blue", "blueCases"], ["midnight", "midnightCases"], ["midnight-offers", "midnightOfferCases", "midnightOffers"]]) {
  const fixtures = await source(`packages/calldata-verifier/src/test/${file}.fixtures.ts`);
  await emit(`${name}-vectors.json`, JSON.stringify({ source: sourcePackage, cases: fixtures[exported] }, null, 2) + "\n");
}
const { corpusSignatureVectors } = await source("packages/calldata-verifier/src/test/calldataCorpus.ts");
await emit("corpus-signature-vectors.json", JSON.stringify({ source: sourcePackage, cases: corpusSignatureVectors }, null, 2) + "\n");
for (const file of ["action-proof-vectors.json", "action-proof-jwks.json"]) {
  await emit(file, readFileSync(join(root, "packages/calldata-verifier/src/test", file)));
}
// The Go package embeds sdk-snapshot.json, so write it before generate-parity.py lists the Go tests.
try {
  execFileSync(
    process.platform === "win32" ? "python" : "python3",
    [join(import.meta.dir, "generate-parity.py"), ...(check ? ["--check"] : [])],
    { stdio: "inherit" },
  );
} catch {
  if (!check) throw new Error("generate-parity.py failed");
  stale.push("ts-parity-*.json or ts-parity.md (see above)");
}
if (stale.length > 0) {
  console.error(
    `Stale Go fixtures: ${stale.join(", ")}. Regenerate them with ` +
      "`bun packages/calldata-verifier-go/generate-snapshot.ts` and commit the result, " +
      "with the matching change to the Go module.",
  );
  process.exit(1);
}
console.log(check ? "Go fixtures match the TypeScript sources." : "Go fixtures regenerated.");
