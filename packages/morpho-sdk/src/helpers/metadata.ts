import { Time } from "@morpho-org/morpho-ts";
import { type Address, concatHex, type Hex, isHex, numberToHex } from "viem";
import { InputExceedsMaxError, NegativeInputError } from "../types/error.js";
import type { Metadata } from "../types/index.js";

const MAX_METADATA_TIMESTAMP = (1n << 32n) - 1n;

function validateMetadataTimestamp(timestamp: Metadata["timestamp"]): void {
  if (typeof timestamp !== "bigint") {
    return;
  }
  if (timestamp < 0n) {
    throw new NegativeInputError("metadata.timestamp", timestamp);
  }
  if (timestamp > MAX_METADATA_TIMESTAMP) {
    throw new InputExceedsMaxError({
      field: "metadata.timestamp",
      value: timestamp,
      max: MAX_METADATA_TIMESTAMP,
    });
  }
}

/**
 * Replaces a device-clock metadata timestamp with the flow's explicit reference time.
 * Returns the input unchanged when no replacement is needed; never mutates it.
 * @throws {NegativeInputError} when the resolved bigint timestamp is negative.
 * @throws {InputExceedsMaxError} when the resolved bigint timestamp exceeds uint32 seconds.
 * @internal
 */
export function resolveTransactionMetadata(
  metadata: Metadata | undefined,
  now?: bigint,
): Metadata | undefined {
  const resolved =
    metadata?.timestamp === true && now != null
      ? { ...metadata, timestamp: now }
      : metadata;
  validateMetadataTimestamp(resolved?.timestamp);
  return resolved;
}

/**
 * Adds metadata to a transaction object by concatenating additional
 * hex-encoded data to the transaction's `data` field. The additional
 * data may include a timestamp and an origin identifier derived
 * from the metadata.
 *
 * The function ensures that the transaction data is correctly formatted
 * and includes optional metadata elements if provided.
 *
 * `metadata.origin` accepts either a raw hex string (`"cafe"`) or a
 * 0x-prefixed hex string (`"0xcafe"` / `"0Xcafe"`); both produce the same
 * appended 4-byte origin tag. The 0x/0X prefix is stripped case-insensitively
 * before length-validation, so an origin of `"0xdeadbeef"` (10 chars
 * including prefix, 8 raw hex chars) is accepted while `"0xdeadbeef00"`
 * (10 raw hex chars) is rejected and a warning is logged. Odd-length raw
 * fragments (e.g. `"abc"`, `"0xabc"`) are also rejected — concatenating
 * a non-byte-aligned fragment would corrupt the trailing analytics byte
 * once viem's `concatHex` pads it to a whole byte at broadcast time.
 *
 * @param {Object} tx - The original transaction object.
 * @param {Hex} tx.data - The existing hex-encoded data for the transaction.
 * @param {bigint} tx.value - The value to be sent with the transaction, in wei.
 * @param {Address} tx.to - The recipient address of the transaction.
 * @param {Metadata} metadata - An object containing optional metadata fields
 * such as `timestamp` and `origin`.
 *
 * @returns The same `tx` object when `data` is missing, an empty string, or
 * canonical empty calldata (`"0x"`); otherwise, a new transaction object
 * with `data` containing any appended metadata. The input is never mutated.
 * @throws {NegativeInputError} when an explicit bigint timestamp is negative.
 * @throws {InputExceedsMaxError} when an explicit bigint timestamp exceeds uint32 seconds.
 * @example
 * ```ts
 * import { addTransactionMetadata } from "@morpho-org/morpho-sdk";
 * import { getChainAddresses } from "@morpho-org/morpho-sdk/addresses";
 * import { type Address, createPublicClient, type Hex, http } from "viem";
 * import { mainnet } from "viem/chains";
 *
 * const client = createPublicClient({ chain: mainnet, transport: http() });
 * const { blue } = getChainAddresses(mainnet.id);
 * const tx = { to: blue, value: 0n, data: "0x1234" as Hex };
 * const { timestamp } = await client.getBlock();
 * const result: { to: Address; value: bigint; data: Hex } =
 *   addTransactionMetadata(tx, { origin: "deadbeef", timestamp });
 * // => { to: blue, value: 0n, data: "0x1234" + <4-byte timestamp> + "deadbeef" }
 * ```
 */
export function addTransactionMetadata(
  tx: { data: Hex; value: bigint; to: Address },
  metadata: Metadata,
) {
  validateMetadataTimestamp(metadata.timestamp);
  const { data, ..._tx } = tx;

  if (!data || data === "0x") {
    return tx;
  }

  const concatItems = [data];

  if (metadata.timestamp === true || typeof metadata.timestamp === "bigint") {
    concatItems.push(
      numberToHex(
        metadata.timestamp === true ? Time.timestamp() : metadata.timestamp,
        { size: 4 },
      ),
    );
  }

  try {
    // Strip a leading "0x" / "0X" case-insensitively so callers can pass
    // "cafe", "0xcafe", or "0Xcafe" — all produce the same 4-byte appended
    // origin. The case-insensitive form prevents "0Xcafe" from falling
    // through to `isHex("0x0Xcafe")` and being silently dropped.
    const origin = metadata.origin.replace(/^0x/i, "");

    if (!isHex(`0x${origin}`)) {
      throw Error("Calldata origin must consists of only hex characters");
    }
    if (origin.length > 8) {
      throw Error("Calldata origin must be at most 8 characters long");
    }
    // Reject odd-length raw fragments. viem's `concatHex` would pad the
    // stray nibble to a whole byte at broadcast, corrupting the trailing
    // analytics byte on-chain.
    if (origin.length % 2 !== 0) {
      throw Error("Calldata origin must have an even number of hex characters");
    }
    concatItems.push(`0x${origin}`);
  } catch (error: unknown) {
    // eslint-disable-next-line no-console
    console.warn("Invalid calldata origin:\n", error);
  }

  return { data: concatHex(concatItems), ..._tx };
}
