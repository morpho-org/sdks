import { describe, expect, test } from "vitest";
import { findParamNameMismatches, paramTagNames } from "./jsdoc-params.ts";

const doc = (...tags: string[]) =>
  `/**\n * Does something.\n${tags.map((tag) => ` * ${tag}\n`).join("")} */`;

describe("paramTagNames", () => {
  test("default", () => {
    expect(
      paramTagNames(
        "*\n * @param a - A.\n * @param {bigint} b.c - C.\n * @param [d] - D.\n",
      ).map((tag) => tag.name),
    ).toEqual(["a", "b", "d"]);
  });

  test("behavior: skips tags inside fenced examples", () => {
    expect(
      paramTagNames(
        "*\n * @example\n * ```ts\n * // @param x - not a tag\n * @param y\n * ```\n",
      ),
    ).toEqual([]);
  });

  test("behavior: reads names after nested type braces", () => {
    expect(
      paramTagNames("*\n * @param {{ a: bigint }} value - Value.\n").map(
        (tag) => tag.name,
      ),
    ).toEqual(["value"]);
  });
});

describe("findParamNameMismatches", () => {
  test("default", () => {
    const source = `${doc("@param shares - Shares.", "@param rounding - Rounding.")}
export function toSupplyShares(assets: bigint, rounding: string) {}`;
    expect(findParamNameMismatches(source)).toEqual([
      {
        line: 3,
        name: "toSupplyShares",
        tag: "shares",
        params: ["assets", "rounding"],
      },
    ]);
  });

  test("behavior: accepts matching tags and dotted fields", () => {
    const source = `${doc("@param params - Params.", "@param params.owner - Owner.")}
export const run = (params: { owner: string }) => params;`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: checks class methods, constructors and interface methods", () => {
    const source = `export class Entity {
  ${doc("@param client - Client.")}
  constructor(private readonly rpc: string) {}
  ${doc("@param params - Params.")}
  takeLend(raw: string) { return raw; }
}
interface Reader {
  ${doc("@param id - Id.")}
  read(key: string): string;
  ${doc("@param client - Client.")}
  readonly getRequirements: (rpc?: string) => string[];
}
class Cache {
  ${doc("@param id - Id.")}
  readonly get: (key: string) => string = (k) => k;
  ${doc("@param k - K.")}
  readonly peek: (key: string) => string = (k) => k;
}`;
    expect(
      findParamNameMismatches(source).map(({ name, tag }) => `${name}:${tag}`),
    ).toEqual([
      "constructor:client",
      "takeLend:params",
      "read:id",
      "getRequirements:client",
      "get:id",
      "peek:k",
    ]);
  });

  test("behavior: accepts defaults, rest parameters and declared callable types", () => {
    const source = `${doc("@param a - A.", "@param rest - Rest.")}
export function f(a = 1, ...rest: number[]) {}
${doc("@param value - Value.")}
export const g: (value: number) => number = (x) => x;`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: reads JSDoc across line comments such as biome-ignore", () => {
    const source = `${doc("@param shares - Shares.")}
// biome-ignore lint/complexity/useMaxParams: positional protocol inputs
export function supply(assets: bigint) {}`;
    expect(findParamNameMismatches(source).map((m) => m.tag)).toEqual([
      "shares",
    ]);
  });

  test("behavior: checks constants against their declared call signature", () => {
    const source = `${doc("@param value - Value.")}
export const read: { (value: number): number } = (x) => x;
${doc("@param x - X.")}
export const write: ((value: number) => number) = (x) => x;
${doc("@param cached - Cached.")}
export const peek: { (): number } = (cached = 0) => cached;`;
    expect(
      findParamNameMismatches(source).map(({ name, tag }) => `${name}:${tag}`),
    ).toEqual(["write:x", "peek:cached"]);
  });

  test("behavior: resolves callable aliases declared in the same file", () => {
    const source = `type Read = (key: string) => string;
interface Write { (value: number): void }
${doc("@param key - Key.")}
export const read: Read = (id) => id;
${doc("@param id - Id.")}
export const readStale: Read = (id) => id;
${doc("@param x - X.")}
export const write: Write = (x) => {};
interface Store {
  ${doc("@param id - Id.")}
  readonly get: Read;
}`;
    expect(
      findParamNameMismatches(source).map(({ name, tag }) => `${name}:${tag}`),
    ).toEqual(["readStale:id", "write:x", "get:id"]);
  });

  test("behavior: skips aliases declared more than once in the file", () => {
    const source = `export namespace A {
  type Read = (key: string) => string;
  ${doc("@param key - Key.")}
  export const read: Read = (k) => k;
}
export namespace B {
  type Read = (id: string) => string;
  ${doc("@param id - Id.")}
  export const read: Read = (k) => k;
}`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: skips a declared type the lint can't read as callable", () => {
    const source = `interface Base { (key: string): string }
interface Read extends Base {}
type Both = Base & { label: string };
${doc("@param key - Key.")}
export const read: Read = (id) => id;
${doc("@param key - Key.")}
export const both: Both = Object.assign((id: string) => id, { label: "" });`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: skips aliases that share a name with an import or type parameter", () => {
    const source = `import type { Read } from "./read.js";
import Fetch = Signatures.Fetcher;
export namespace Files {
  type Read = (path: string) => string;
  type Fetch = (path: string) => string;
}
${doc("@param key - Key.")}
export const read: Read = (id) => id;
${doc("@param url - Url.")}
export const fetch: Fetch = (id) => id;
type Write = (value: number) => void;
${doc("@param write - Write.")}
export function wrap<Write>(write: Write) {
  ${doc("@param anything - Anything.")}
  const inner: Write = (x) => x;
  return inner;
}`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: checks the asserted type instead of the wrapped function", () => {
    const source = `${doc("@param key - Key.")}
export const read = ((id: string) => id) as (key: string) => string;
${doc("@param id - Id.")}
export const readStale = ((id: string) => id) as (key: string) => string;
${doc("@param id - Id.")}
export const parse = ((id: string) => id) satisfies (key: string) => string;`;
    expect(
      findParamNameMismatches(source).map(({ name, tag }) => `${name}:${tag}`),
    ).toEqual(["readStale:id"]);
  });

  test("behavior: checks class-level tags against the constructor", () => {
    const source = `${doc("@param params - Params.", "@param params.field - Field.")}
export class InvalidParameterError extends Error {
  constructor(details: { field: string }) { super(details.field); }
}
${doc("@param message - Message.")}
export class Wrapped extends Error {}`;
    expect(
      findParamNameMismatches(source).map(({ name, tag }) => `${name}:${tag}`),
    ).toEqual(["InvalidParameterError:params", "InvalidParameterError:params"]);
  });

  test("behavior: checks class-level tags against constructor overloads, not the implementation", () => {
    const source = `${doc("@param spacing - Spacing.", "@param tickOrSpacing - Either.")}
export class InvalidTickSpacingError extends Error {
  constructor(spacing: number);
  constructor(tick: bigint, spacing: number);
  constructor(tickOrSpacing: number | bigint, spacing?: number) { super(String(tickOrSpacing ?? spacing)); }
}`;
    expect(
      findParamNameMismatches(source).map(({ name, tag }) => `${name}:${tag}`),
    ).toEqual(["InvalidTickSpacingError:tickOrSpacing"]);
  });

  test("behavior: checks object-literal arrow properties and method shorthand", () => {
    const source = `export const fault = {
  ${doc("@param status - Status.")}
  status: (statusCode: number) => statusCode,
  ${doc("@param amount - Amount.")}
  setBalance(balance: bigint) { return balance; },
  ${doc("@param value - Value.")}
  ok: (value: number) => value,
};`;
    expect(
      findParamNameMismatches(source).map(({ name, tag }) => `${name}:${tag}`),
    ).toEqual(["status:status", "setBalance:amount"]);
  });

  test("behavior: resolves only aliases declared at the top level", () => {
    const source = `export namespace Private {
  export type Reader = (path: string) => string;
}
${doc("@param key - Key.")}
export const read: Reader = (id) => id;`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: skips self-referencing aliases", () => {
    const source = `type Loop = Loop;
${doc("@param anything - Anything.")}
export const read: Loop = (id) => id;`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: skips declarations typed with an alias from another file", () => {
    const source = `import type { Read } from "./read.js";
${doc("@param anything - Anything.")}
export const read: Read = (id) => id;`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: accepts any name when a parameter is destructured", () => {
    const source = `${doc("@param params - Params.", "@param params.a - A.")}
export function f({ a }: { a: number }) {}`;
    expect(findParamNameMismatches(source)).toEqual([]);
  });

  test("behavior: ignores code without a JSDoc block", () => {
    expect(
      findParamNameMismatches(
        "// @param x - X.\nexport function f(y: number) {}",
      ),
    ).toEqual([]);
  });

  test("error: unparsable source", () => {
    expect(() =>
      findParamNameMismatches("export function (", "bad.ts"),
    ).toThrow(/Cannot check JSDoc @param names in bad.ts/);
  });
});
