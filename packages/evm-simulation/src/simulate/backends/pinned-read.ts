import {
  AbiDecodingDataSizeTooSmallError,
  BaseError,
  ContractFunctionZeroDataError,
  ExecutionRevertedError,
  HttpRequestError,
} from "viem";

/**
 * Settles a metadata `eth_call` read with the node's own answer when it has one: `"noData"` when the call returns
 * no data or data too short to decode, as from an address without code, and `"revert"` when the node answers
 * "execution reverted". viem also wraps a JSON-RPC -32603 provider failure as a contract revert, and maps an HTTP
 * error reply or a gas-cap rejection to `ExecutionRevertedError`, so only the node's own "execution reverted"
 * answer counts as a revert; a non-2xx reply carrying a JSON-RPC "execution reverted" error counts as one too.
 *
 * @internal
 * @param read - The pending read.
 * @returns The read's result, `"revert"` or `"noData"`.
 * @throws Any other read failure, unchanged, for the caller's transport boundary to wrap.
 */
export const readOrNodeAnswer = <T>(
  read: Promise<T>,
): Promise<T | "revert" | "noData"> =>
  read.catch((error: unknown): "revert" | "noData" => {
    if (!(error instanceof BaseError)) {
      throw error;
    }
    if (
      error.walk(
        (cause) =>
          cause instanceof ContractFunctionZeroDataError ||
          cause instanceof AbiDecodingDataSizeTooSmallError,
      ) !== null
    ) {
      return "noData";
    }
    if (
      error.walk((cause) => cause instanceof HttpRequestError) === null &&
      error.walk(
        (cause) =>
          cause instanceof ExecutionRevertedError &&
          !/gas required exceeds allowance/i.test(
            `${cause.details} ${cause.shortMessage}`,
          ),
      ) !== null
    ) {
      return "revert";
    }
    throw error;
  });
