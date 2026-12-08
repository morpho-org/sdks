import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as viem from "viem";
import { describe, expect, test } from "vitest";
import { compileExample, extractExamples, needsClient } from "./examples.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const packageModule = (pkg: string): Promise<unknown> =>
  import(join(root, "packages", pkg, "src", "index.ts"));
const modules: Record<string, unknown> = {
  "@morpho-org/blue-sdk": await packageModule("blue-sdk"),
  "@morpho-org/morpho-test": await packageModule("morpho-test"),
  "@morpho-org/morpho-ts": await packageModule("morpho-ts"),
  "@morpho-org/morpho-ts/abis": await import(
    "../../packages/morpho-ts/src/abis.js"
  ),
  viem,
};

interface Check {
  readonly actual: unknown;
  readonly expected: unknown;
  readonly documented: string;
}
const AsyncFunction = (async () => {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<void>;

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "test") yield* sourceFiles(path);
    } else if (/(?<!\.test|\.d)\.ts$/.test(entry.name)) yield path;
  }
}

const examples = ["morpho-ts", "blue-sdk"].flatMap((pkg) =>
  [...sourceFiles(join(root, "packages", pkg, "src"))].flatMap((path) =>
    extractExamples(readFileSync(path, "utf8")).map(({ line, code }) => ({
      name: `${relative(root, path)}:${line}`,
      code,
    })),
  ),
);

describe("JSDoc examples", () => {
  test("every @example has a fenced TypeScript block", () => {
    expect(
      examples.filter(({ code }) => code === undefined).map(({ name }) => name),
    ).toEqual([]);
  });

  for (const { name, code } of examples)
    if (code !== undefined && !needsClient(code))
      test(name, async () => {
        const { body, checks } = compileExample(code);
        const run = new AsyncFunction("__modules", "__check", "console", body);
        let ran = 0;
        await run(
          modules,
          ({ actual, expected, documented }: Check) => {
            ran++;
            expect(actual, documented).toEqual(expected);
          },
          { ...console, log: () => {} },
        );
        expect(ran, "every documented value is checked once").toBe(checks);
      });
});
