import { checksumAddress } from "viem";
import { type HDAccount, mnemonicToAccount } from "viem/accounts";

let seed = 1;
const seededRandom = () => {
  const x = Math.sin(seed++) * 10000;
  return x - Math.floor(x);
};

export const randomAddress = (chainId?: number) =>
  checksumAddress(
    `0x${new Array(40)
      .fill(0)
      .map(() => Math.floor(seededRandom() * 16).toString(16))
      .join("")}`,
    chainId,
  );

const testAccounts = new Map<number, HDAccount>();

/**
 * Returns the account at `addressIndex` of Anvil's default test mnemonic.
 *
 * Deriving it runs 2,048 PBKDF2 rounds in JavaScript, so each index is derived once per module
 * instance. Every call returns its own shallow copy, so changing one caller's account does not
 * change what the next caller receives.
 *
 * @param addressIndex - BIP-44 address index; account 0 when omitted.
 * @returns A copy of the derived HD account.
 * @example
 * ```ts
 * import { testAccount } from "@morpho-org/test";
 *
 * testAccount(1).address; // "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
 * ```
 */
export const testAccount = (addressIndex = 0): HDAccount => {
  const cached = testAccounts.get(addressIndex);
  if (cached !== undefined) {
    return { ...cached };
  }
  const account = mnemonicToAccount(
    "test test test test test test test test test test test junk",
    { addressIndex },
  );
  testAccounts.set(addressIndex, account);
  return { ...account };
};
