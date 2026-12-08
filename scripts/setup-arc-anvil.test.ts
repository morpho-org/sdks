import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  ARC_FOUNDRY,
  arcFoundryArchive,
  downloadWithRetry,
  installArcAnvil,
} from "./setup-arc-anvil.ts";

describe("arcFoundryArchive", () => {
  test("default", () => {
    expect(arcFoundryArchive("linux-x64")).toEqual({
      url: `https://github.com/circlefin/arc-foundry/releases/download/${ARC_FOUNDRY.version}/arc-foundry-${ARC_FOUNDRY.version}-x86_64-unknown-linux-gnu.tar.gz`,
      sha256: ARC_FOUNDRY.archives["linux-x64"].sha256,
    });
  });

  test("behavior: every pinned checksum is a SHA-256 hex digest", () => {
    for (const { sha256 } of Object.values(ARC_FOUNDRY.archives))
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test("error: a platform without an archive", () => {
    expect(() => arcFoundryArchive("win32-x64")).toThrow(/win32-x64/);
    expect(() => arcFoundryArchive("toString")).toThrow(/toString/);
  });
});

const createArchive = () => {
  const root = mkdtempSync(join(tmpdir(), "arc-anvil-test-"));
  const source = join(root, "source");
  mkdirSync(source);
  writeFileSync(join(source, "anvil"), "#!/bin/sh\necho arc\n");
  execFileSync("tar", ["-czf", join(root, "a.tar.gz"), "-C", source, "anvil"]);
  const bytes = readFileSync(join(root, "a.tar.gz"));
  return {
    root,
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    [Symbol.dispose]: () => rmSync(root, { recursive: true, force: true }),
  };
};

describe("installArcAnvil", () => {
  test("default", () => {
    using archive = createArchive();
    const dir = join(archive.root, "bin");
    const target = installArcAnvil({ ...archive, dir });
    expect(target).toBe(join(dir, "arc-anvil"));
    expect(readFileSync(target, "utf8")).toBe("#!/bin/sh\necho arc\n");
    expect(statSync(target).mode & 0o777).toBe(0o755);
    expect(readdirSync(dir)).toEqual(["arc-anvil"]);
  });

  test("error: a checksum mismatch installs nothing", () => {
    using archive = createArchive();
    const dir = join(archive.root, "bin");
    mkdirSync(dir);
    writeFileSync(join(dir, "arc-anvil"), "previous");
    expect(() =>
      installArcAnvil({ bytes: archive.bytes, sha256: "0".repeat(64), dir }),
    ).toThrow(/expected "0{64}"/);
    expect(readFileSync(join(dir, "arc-anvil"), "utf8")).toBe("previous");
    expect(readdirSync(dir)).toEqual(["arc-anvil"]);
  });
});

describe("downloadWithRetry", () => {
  const url = "https://example.test/arc.tar.gz";
  const sequence = (...steps: readonly (number | Error)[]) => {
    const calls: string[] = [];
    let index = 0;
    const fetch = (async (input: string | URL | Request) => {
      calls.push(String(input));
      const step = steps[Math.min(index++, steps.length - 1)];
      if (step instanceof Error) throw step;
      return new Response(step === 200 ? "ok" : "no", { status: step });
    }) as typeof globalThis.fetch;
    return { calls, fetch };
  };

  test("default", async () => {
    const { calls, fetch } = sequence(200);
    const bytes = await downloadWithRetry({ url, fetch, delayMs: 0 });
    expect(new TextDecoder().decode(bytes)).toBe("ok");
    expect(calls).toEqual([url]);
  });

  test("behavior: retries network errors and 5xx responses", async () => {
    const { calls, fetch } = sequence(new TypeError("reset"), 503, 200);
    const bytes = await downloadWithRetry({ url, fetch, delayMs: 0 });
    expect(new TextDecoder().decode(bytes)).toBe("ok");
    expect(calls).toHaveLength(3);
  });

  test("behavior: retries a body that fails mid-download", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls++;
      if (calls > 1) return new Response("ok");
      return new Response(
        new ReadableStream({
          pull: (controller) => controller.error(new TypeError("reset")),
        }),
      );
    }) as unknown as typeof globalThis.fetch;
    const bytes = await downloadWithRetry({ url, fetch, delayMs: 0 });
    expect(new TextDecoder().decode(bytes)).toBe("ok");
    expect(calls).toBe(2);
  });

  test("behavior: retries an attempt that passes its deadline", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    let abortedOnRetry: boolean | undefined;
    const fetch = (async (
      _input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const signal = init?.signal ?? undefined;
      signals.push(signal);
      if (signals.length > 1) {
        abortedOnRetry = signal?.aborted;
        return new Response("ok");
      }
      return new Response(
        new ReadableStream({
          start: (controller) => {
            signal?.addEventListener("abort", () =>
              controller.error(signal.reason),
            );
          },
        }),
      );
    }) as typeof globalThis.fetch;
    const bytes = await downloadWithRetry({
      url,
      fetch,
      delayMs: 0,
      timeoutMs: 20,
    });
    expect(new TextDecoder().decode(bytes)).toBe("ok");
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]).not.toBe(signals[0]);
    expect(abortedOnRetry).toBe(false);
  });

  test("error: a 4xx response is not retried", async () => {
    const { calls, fetch } = sequence(404, 200);
    await expect(downloadWithRetry({ url, fetch, delayMs: 0 })).rejects.toThrow(
      /HTTP 404/,
    );
    expect(calls).toHaveLength(1);
  });

  test("error: gives up after every attempt fails", async () => {
    const { calls, fetch } = sequence(502);
    await expect(
      downloadWithRetry({ url, fetch, attempts: 3, delayMs: 0 }),
    ).rejects.toThrow(/after 3 attempts/);
    expect(calls).toHaveLength(3);
  });
});
