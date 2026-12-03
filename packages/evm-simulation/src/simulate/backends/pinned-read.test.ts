import {
  AbiDecodingDataSizeTooSmallError,
  ExecutionRevertedError,
  HttpRequestError,
} from "viem";
import { describe, expect, test } from "vitest";
import { readOrNodeAnswer } from "./pinned-read.js";

describe("readOrNodeAnswer", () => {
  test("default: settles with the read's result", async () => {
    await expect(readOrNodeAnswer(Promise.resolve(7n))).resolves.toBe(7n);
  });

  test("behavior: data too short to decode is noData", async () => {
    await expect(
      readOrNodeAnswer(
        Promise.reject(
          new AbiDecodingDataSizeTooSmallError({
            data: "0x01",
            params: [],
            size: 1,
          }),
        ),
      ),
    ).resolves.toBe("noData");
  });

  test("behavior: the node's execution reverted answer is revert", async () => {
    await expect(
      readOrNodeAnswer(Promise.reject(new ExecutionRevertedError())),
    ).resolves.toBe("revert");
  });

  test("error: rethrows a gas-cap rejection unchanged", async () => {
    const error = new ExecutionRevertedError({
      message: "gas required exceeds allowance (30000000)",
    });
    await expect(readOrNodeAnswer(Promise.reject(error))).rejects.toBe(error);
  });

  test("error: rethrows an HTTP error reply unchanged, even one reading execution reverted", async () => {
    const error = new HttpRequestError({
      url: "https://rpc.example",
      status: 502,
      details: "execution reverted",
      cause: new ExecutionRevertedError(),
    });
    await expect(readOrNodeAnswer(Promise.reject(error))).rejects.toBe(error);
  });

  test("error: rethrows a failure that is not a viem error unchanged", async () => {
    const error = new TypeError("fetch failed");
    await expect(readOrNodeAnswer(Promise.reject(error))).rejects.toBe(error);
  });
});
