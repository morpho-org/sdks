import type { AnvilTestClient } from "@morpho-org/test";
import { describe, expect, test, vi } from "vitest";
import {
  etchZeroExLeverageBundle,
  ZeroExLeverageBundleDeployError,
} from "./zeroExLeverageBundle.js";

vi.mock("@morpho-org/blue-sdk", () => ({
  getChainAddresses: () => ({
    blue: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
  }),
}));

describe("etchZeroExLeverageBundle", () => {
  test("error: ZeroExLeverageBundleDeployError before any RPC call when the registry has no Vault V2 public allocator", async () => {
    const call = vi.fn();
    const setCode = vi.fn();
    const client = {
      chain: { id: 8453 },
      call,
      setCode,
    } as unknown as AnvilTestClient;

    await expect(
      etchZeroExLeverageBundle(
        client,
        "0x1111111111111111111111111111111111111111",
      ),
    ).rejects.toThrow(ZeroExLeverageBundleDeployError);
    expect(call).not.toHaveBeenCalled();
    expect(setCode).not.toHaveBeenCalled();
  });
});
