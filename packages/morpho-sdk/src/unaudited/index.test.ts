import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as unaudited from "@morpho-org/morpho-sdk/unaudited";
import { describe, expect, test } from "vitest";
import packageJson from "../../package.json" with { type: "json" };

const unauditedDir = dirname(fileURLToPath(import.meta.url));
const packageDir = join(unauditedDir, "..", "..");
const UNAUDITED_NOTE = "**Unaudited:**";

const otherPublicModules = (): string[] =>
  Object.entries(packageJson.exports)
    .filter(([subpath]) => subpath !== "./unaudited")
    .flatMap(([, target]) => {
      if (!target.includes("*")) return [join(packageDir, target)];
      const dir = join(packageDir, dirname(target));
      return readdirSync(dir)
        .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
        .map((file) => join(dir, file));
    });

const unauditedSourceFiles = () =>
  readdirSync(unauditedDir, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );

/**
 * Returns the JSDoc block directly above each top-level export that declares a value or type here, or `""` when it
 * has none. Re-exports (`export * from`, `export { … } from`) are skipped; a local `export { … }` list cannot carry
 * the note, so it is reported without docs.
 */
const exportedDeclarationDocs = (source: string) => {
  const lines = source.split("\n");
  return lines.flatMap((line, index) => {
    if (!line.startsWith("export ") || line.startsWith("export *")) return [];
    if (/^export (type )?\{/.test(line)) {
      const close = lines.findIndex((l, i) => i >= index && l.includes("}"));
      return /\}\s*from\s/.test(lines[close] ?? "")
        ? []
        : [{ line: index + 1, docs: "" }];
    }
    let end = index - 1;
    while (end >= 0 && lines[end]?.trim() === "") end--;
    if (!lines[end]?.trim().endsWith("*/"))
      return [{ line: index + 1, docs: "" }];
    let start = end;
    while (start > 0 && !lines[start]?.trim().startsWith("/**")) start--;
    return [{ line: index + 1, docs: lines.slice(start, end + 1).join("\n") }];
  });
};

describe("@morpho-org/morpho-sdk/unaudited", () => {
  test("default", () => {
    expect(Object.keys(unaudited).length).toBeGreaterThan(0);
  });

  test("behavior: no other public entry point exports an unaudited symbol", async () => {
    const values = new Set<unknown>(Object.values(unaudited));
    const names = new Set(Object.keys(unaudited));

    for (const file of otherPublicModules()) {
      const module: Record<string, unknown> = await import(file);
      for (const [name, value] of Object.entries(module)) {
        expect(names.has(name), `${file} exports ${name}`).toBe(false);
        expect(values.has(value), `${file} exports ${name}`).toBe(false);
      }
    }
  });

  test("behavior: no package.json mapping other than ./unaudited resolves into unaudited/", () => {
    const leaves = (value: unknown): string[] => {
      if (typeof value === "string") return [value];
      if (value !== null && typeof value === "object") {
        return Object.values(value).flatMap(leaves);
      }
      return [];
    };
    const mappings = [
      packageJson.exports,
      packageJson.typesVersions["*"],
      packageJson.publishConfig.exports,
      packageJson.publishConfig.typesVersions["*"],
    ].flatMap((block) => Object.entries(block));

    const leaks = mappings
      .filter(
        ([subpath]) => subpath !== "./unaudited" && subpath !== "unaudited",
      )
      .flatMap(([subpath, target]) =>
        leaves(target)
          .filter((path) => /(?:^|\/)unaudited(?:\/|$)/.test(path))
          .map((path) => `${subpath} -> ${path}`),
      );

    expect(mappings.length).toBeGreaterThan(0);
    expect(leaks).toStrictEqual([]);
  });

  test("behavior: no source outside /unaudited imports it, so no other entry point can re-export its types", () => {
    const srcDir = join(packageDir, "src");
    const importers = readdirSync(srcDir, { recursive: true, encoding: "utf8" })
      .filter(
        (file) =>
          file.endsWith(".ts") &&
          !file.endsWith(".test.ts") &&
          !file.startsWith(`unaudited${sep}`),
      )
      .filter((file) =>
        /(?:from\s*|import\(\s*)["'][^"']*unaudited[^"']*["']/.test(
          readFileSync(join(srcDir, file), "utf8"),
        ),
      );

    expect(importers).toStrictEqual([]);
  });

  test("behavior: every exported declaration states that the bundle is unaudited", () => {
    const missing: string[] = [];

    for (const file of unauditedSourceFiles()) {
      const source = readFileSync(join(unauditedDir, file), "utf8");
      for (const { line, docs } of exportedDeclarationDocs(source)) {
        if (!docs.includes(UNAUDITED_NOTE)) missing.push(`${file}:${line}`);
      }
    }

    expect(missing).toStrictEqual([]);
  });

  test("behavior: the JSDoc scan flags exports without a JSDoc block or the note", () => {
    const source = [
      "/** Documented. **Unaudited:** not audited. */",
      "export const documented = 1;",
      "",
      "/** Documented without the note. */",
      "export function withoutNote() {}",
      "const internal = 2;",
      "export type Undocumented = typeof internal;",
      "export async function undocumentedAsync() {}",
      "/** Documented. **Unaudited:** not audited. */",
      "export let documentedLet = 1;",
      "export { internal };",
      'export { documented as alias } from "./other.js";',
      "export type {",
      "  Undocumented as Alias,",
      '} from "./other.js";',
      'export * from "./other.js";',
    ].join("\n");

    expect(
      exportedDeclarationDocs(source).map(({ line, docs }) => ({
        line,
        hasNote: docs.includes(UNAUDITED_NOTE),
        hasDocs: docs !== "",
      })),
    ).toStrictEqual([
      { line: 2, hasNote: true, hasDocs: true },
      { line: 5, hasNote: false, hasDocs: true },
      { line: 7, hasNote: false, hasDocs: false },
      { line: 8, hasNote: false, hasDocs: false },
      { line: 10, hasNote: true, hasDocs: true },
      { line: 11, hasNote: false, hasDocs: false },
    ]);
  });
});
