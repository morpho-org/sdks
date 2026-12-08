import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { isMain, reportCliError } from "./workflow.ts";

/**
 * The Arc Foundry release whose Anvil emulates Arc's native USDC ledger, and the SHA-256 of each
 * platform archive. CI and local setup both install from here.
 */
export const ARC_FOUNDRY = {
  version: "v0.8.0-4",
  archives: {
    "linux-x64": {
      target: "x86_64-unknown-linux-gnu",
      sha256:
        "78330505af7dc0d2c9b55fc1aed00d9d063581bb57054949d31ef1c1b4bdbc5e",
    },
    "linux-arm64": {
      target: "aarch64-unknown-linux-gnu",
      sha256:
        "ef5bd14879657db3ee36666ce513e0cfca61fce35ffafdbb8cf85aec81d49c14",
    },
    "darwin-arm64": {
      target: "aarch64-apple-darwin",
      sha256:
        "a99228f3403b3547e35c518387f9ad020e4293ac5e8ef4da7899a5495cf2e3e9",
    },
  },
} as const;

/**
 * Returns the download URL and pinned SHA-256 of the Arc Foundry archive for a platform.
 *
 * @param platform - `<process.platform>-<process.arch>`, such as `linux-x64`.
 * @returns The archive URL and its expected SHA-256.
 * @throws {Error} When Arc Foundry publishes no archive for the platform.
 */
export const arcFoundryArchive = (
  platform: string,
): { readonly url: string; readonly sha256: string } => {
  const archives: Readonly<
    Record<string, { readonly target: string; readonly sha256: string }>
  > = ARC_FOUNDRY.archives;
  const archive = Object.hasOwn(archives, platform)
    ? archives[platform]
    : undefined;
  if (archive === undefined)
    throw new Error(
      `Arc Foundry publishes no archive for "${platform}". Build it from https://github.com/circlefin/arc-foundry and set ARC_ANVIL to its anvil.`,
    );
  const { version } = ARC_FOUNDRY;
  return {
    url: `https://github.com/circlefin/arc-foundry/releases/download/${version}/arc-foundry-${version}-${archive.target}.tar.gz`,
    sha256: archive.sha256,
  };
};

/**
 * Checks an Arc Foundry archive against its pinned SHA-256, then installs its `anvil` as
 * `<dir>/arc-anvil`. Nothing is written when the checksum doesn't match.
 *
 * @param args.bytes - The downloaded archive.
 * @param args.sha256 - The archive's pinned SHA-256.
 * @param args.dir - The directory to install `arc-anvil` into, created if missing.
 * @returns The path of the installed binary.
 * @throws {Error} When the archive's SHA-256 differs from the pin.
 */
export const installArcAnvil = ({
  bytes,
  sha256,
  dir,
}: {
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly dir: string;
}): string => {
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256)
    throw new Error(
      `Arc Foundry archive SHA-256 is "${actual}", expected "${sha256}". Don't install it; check the release and the pin.`,
    );
  mkdirSync(dir, { recursive: true });
  // Staging inside the target directory keeps the final rename on one filesystem.
  const work = mkdtempSync(join(dir, ".arc-foundry-"));
  try {
    const archive = join(work, "arc-foundry.tar.gz");
    writeFileSync(archive, bytes);
    execFileSync("tar", ["-xzf", archive, "-C", work, "anvil"]);
    const staged = join(work, "anvil");
    chmodSync(staged, 0o755);
    const target = join(dir, "arc-anvil");
    renameSync(staged, target);
    return target;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

/**
 * Downloads a URL, retrying network errors and 5xx responses so one transient GitHub Releases
 * failure doesn't fail every fork job.
 *
 * @param args.url - The URL to download.
 * @param args.fetch - The fetch implementation.
 * @param args.attempts - How many requests to make before giving up. Defaults to 4.
 * @param args.delayMs - The wait before the first retry, doubled on each later one. Defaults to 1000.
 * @param args.timeoutMs - The deadline of one attempt, headers and body included. Defaults to 120000.
 * @returns The response body.
 * @throws {Error} On a 4xx response, or once every attempt failed.
 */
export const downloadWithRetry = async ({
  url,
  fetch: fetchFn = fetch,
  attempts = 4,
  delayMs = 1_000,
  timeoutMs = 120_000,
}: {
  readonly url: string;
  readonly fetch?: typeof fetch;
  readonly attempts?: number;
  readonly delayMs?: number;
  readonly timeoutMs?: number;
}): Promise<Uint8Array> => {
  let failure: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0)
      await new Promise((resolve) =>
        setTimeout(resolve, delayMs * 2 ** (attempt - 1)),
      );
    let response: Response;
    try {
      response = await fetchFn(url, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      // `fetch` resolves on the headers, so a connection reset mid-body surfaces here.
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      failure = error;
      continue;
    }
    failure = new Error(
      `Downloading ${url} failed with HTTP ${response.status}.`,
    );
    if (response.status < 500) throw failure;
  }
  throw new Error(`Downloading ${url} failed after ${attempts} attempts.`, {
    cause: failure,
  });
};

const main = async (): Promise<void> => {
  const dir = process.argv[2] ?? join(homedir(), ".local", "bin");
  const { url, sha256 } = arcFoundryArchive(
    `${process.platform}-${process.arch}`,
  );
  const bytes = await downloadWithRetry({ url });
  const target = installArcAnvil({ bytes, sha256, dir });
  console.log(
    `Installed Arc Foundry ${ARC_FOUNDRY.version} Anvil at ${target}.`,
  );
};

if (isMain(import.meta.url)) await main().catch(reportCliError);
