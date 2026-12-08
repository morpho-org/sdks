import type { AddressLabel } from "@morpho-org/morpho-ts";
import type { Address, Client } from "viem";
import { getBytecode } from "viem/actions";
import { MissingContractCodeError } from "../types/index.js";

/**
 * Asserts that a configured contract address holds deployed code on the client's chain.
 *
 * A call to a code-less address succeeds on-chain as a no-op, so entity flows check each
 * registered target before returning requirements. The `eth_getCode` read runs at the
 * client's default block; transport failures propagate unwrapped because they are
 * infrastructure failures, not configuration failures.
 *
 * @param client - Connected viem client used for the `eth_getCode` read.
 * @param params - Assertion parameters.
 * @param params.address - Contract address expected to hold code.
 * @param params.chainId - Chain id the flow targets, reported on the error.
 * @param params.role - Registry label naming the address's role in the flow.
 * @returns Nothing when the address holds code.
 * @throws {MissingContractCodeError} when the address has no deployed bytecode.
 * @throws {viem.BaseError} when the `eth_getCode` read itself fails.
 * @internal
 */
export const assertContractCode = async (
  client: Client,
  params: {
    readonly address: Address;
    readonly chainId: number;
    readonly role: AddressLabel;
  },
): Promise<void> => {
  const bytecode = await getBytecode(client, { address: params.address });
  if (bytecode === undefined || bytecode === "0x") {
    throw new MissingContractCodeError(
      params.address,
      params.chainId,
      params.role,
    );
  }
};
