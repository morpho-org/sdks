import { createMockClient } from "@morpho-org/test/mock";
import { zeroAddress } from "viem";
import { getBytecode } from "viem/actions";
import { mainnet } from "viem/chains";
import { describe, expect, test } from "vitest";
import { MissingContractCodeError } from "../types/index.js";
import { assertContractCode } from "./assertContractCode.js";

const TARGET = "0x38B0C12AB81976e9417D4ebfe2A34DB6DF22e6AD";

const createHandle = (bytecode = "0x6000") => {
  const handle = createMockClient(mainnet);
  const request = handle.request.getMockImplementation();
  handle.request.mockImplementation(async ({ method, params }) =>
    method === "eth_getCode" ? bytecode : request!({ method, params }),
  );
  return handle;
};

describe("assertContractCode", () => {
  test("default: resolves when the address holds code", async () => {
    const handle = createHandle();
    await expect(
      assertContractCode(handle.client, {
        address: TARGET,
        chainId: mainnet.id,
        role: "bundles.blueBundlesV1",
      }),
    ).resolves.toBeUndefined();
  });

  test.each(["0x" as const, undefined])(
    "error: MissingContractCodeError when bytecode is %s",
    async (bytecode) => {
      const handle = createMockClient(mainnet);
      handle.request.mockImplementation(async ({ method }) =>
        method === "eth_getCode" ? bytecode : "0x",
      );
      const promise = assertContractCode(handle.client, {
        address: TARGET,
        chainId: mainnet.id,
        role: "bundles.blueBundlesV1",
      });
      await expect(promise).rejects.toBeInstanceOf(MissingContractCodeError);
      const error = await promise.catch((e: unknown) => e);
      expect(error).toMatchObject({
        address: TARGET,
        chainId: mainnet.id,
        role: "bundles.blueBundlesV1",
      });
    },
  );

  test("error: propagates the transport failure unwrapped", async () => {
    const handle = createMockClient(mainnet);
    handle.request.mockRejectedValue(new Error("connection refused"));
    const promise = assertContractCode(handle.client, {
      address: TARGET,
      chainId: mainnet.id,
      role: "bundles.blueBundlesV1",
    });
    await expect(promise).rejects.toThrowError(/connection refused/);
    await expect(promise).rejects.not.toBeInstanceOf(MissingContractCodeError);
    const { classifyError } = await import("@morpho-org/test/chaos");
    await expect(promise).rejects.toSatisfy(
      (error: unknown) => classifyError(error) !== "config",
    );
  });

  test("behavior: reads code at the given address only", async () => {
    const handle = createHandle();
    await assertContractCode(handle.client, {
      address: TARGET,
      chainId: mainnet.id,
      role: "blue",
    });
    const calls = handle.request.mock.calls.filter(
      ([call]) => call.method === "eth_getCode",
    );
    expect(calls).toHaveLength(1);
    const other = await getBytecode(handle.client, { address: zeroAddress });
    expect(other).toBe("0x6000");
    expect(calls[0]?.[0]?.params?.[0]).toBe(TARGET);
  });
});
