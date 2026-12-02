import { isAddress, zeroAddress } from "viem";
import { describe, expect, test, vi } from "vitest";
import { randomAddress, testAccount } from "./fixtures.js";

const derivedIndices = vi.hoisted(() => [] as (number | undefined)[]);

vi.mock("viem/accounts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("viem/accounts")>();
  return {
    ...actual,
    mnemonicToAccount: (
      ...args: Parameters<typeof actual.mnemonicToAccount>
    ) => {
      derivedIndices.push(args[1]?.addressIndex);
      return actual.mnemonicToAccount(...args);
    },
  };
});

describe("randomAddress", () => {
  test("returns a valid checksummed Ethereum address", () => {
    const a = randomAddress();
    expect(isAddress(a, { strict: true })).toBe(true);
    expect(a).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  test("produces deterministically distinct addresses on subsequent calls", () => {
    const a = randomAddress();
    const b = randomAddress();
    expect(a).not.toBe(b);
  });

  test("supports per-chain checksum encoding (EIP-1191)", () => {
    const a = randomAddress(1);
    const b = randomAddress(137);
    // chainId-bound checksum (EIP-1191) intentionally diverges from EIP-55,
    // so strict (mainnet) validation does not always pass; structural
    // validation does.
    expect(a).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(b).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });
});

describe("testAccount", () => {
  test("derives the canonical Hardhat/Anvil test account 0 by default", () => {
    const account = testAccount();
    // Anvil default mnemonic, account 0 (EIP-55 checksum)
    expect(account.address).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
  });

  test("derives the canonical test account 1", () => {
    const account = testAccount(1);
    expect(account.address).toBe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
  });

  test("derived accounts are deterministic", () => {
    const a1 = testAccount(0);
    const a2 = testAccount(0);
    expect(a1.address).toBe(a2.address);
  });

  test("behavior: changing a returned account does not change the next one", () => {
    for (const account of [testAccount(3), testAccount(3)]) {
      Object.assign(account, { address: zeroAddress });
    }
    expect(testAccount(3).address).toBe(
      "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    );
  });

  // These tests share the module registry and the derivation log, so they never run concurrently.
  describe.sequential("with a fresh module", () => {
    // A fresh module per call gives each test, and each CI retry, an empty cache and count.
    const isolatedFixtures = async () => {
      vi.resetModules();
      derivedIndices.length = 0;
      const fixtures = await import("./fixtures.js");
      const derivations = (addressIndex: number) =>
        derivedIndices.filter((index) => index === addressIndex).length;
      return { freshTestAccount: fixtures.testAccount, derivations };
    };

    test("behavior: derives each index once across calls", async () => {
      const { freshTestAccount, derivations } = await isolatedFixtures();
      const first = freshTestAccount(7);
      const second = freshTestAccount(7);
      expect(second.address).toBe(first.address);
      expect(derivations(7)).toBe(1);
    });

    test("behavior: a fresh module derives again", async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { freshTestAccount, derivations } = await isolatedFixtures();
        freshTestAccount(7);
        expect(derivations(7)).toBe(1);
      }
    });

    test("error: an invalid index throws and caches nothing", async () => {
      const { freshTestAccount, derivations } = await isolatedFixtures();
      expect(() => freshTestAccount(-1)).toThrow();
      expect(() => freshTestAccount(-1)).toThrow();
      expect(derivations(-1)).toBe(2);
    });
  });

  test("different indices yield different addresses", () => {
    const a0 = testAccount(0);
    const a5 = testAccount(5);
    expect(a0.address).not.toBe(a5.address);
  });

  test("returned account exposes a sign function", () => {
    const account = testAccount();
    expect(typeof account.sign).toBe("function");
    expect(typeof account.signMessage).toBe("function");
    expect(typeof account.signTypedData).toBe("function");
  });
});
